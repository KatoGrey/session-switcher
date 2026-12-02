'use strict';
// Skills: the know-how folders (a SKILL.md, sometimes scripts) that Claude, Codex, Gemini (agy) and Cursor pick up
// when a task calls for one. This is the Skills page's back end: what's installed and for which assistant, switching
// a skill on, off or to Manual for each one, Remove (to a Trash kept for 30 days), Undo for every change, adding
// skills from a folder, how often each was used, and anything that needs fixing.
//
// Where skills live (the same on Windows and a Mac, under the home folder; checked on a real PC on 2026-12-01):
//  - ~/.agents/skills holds the real copies. Codex reads it (and $CODEX_HOME/skills).
//  - Claude Code reads ~/.claude/skills (each extra account's skills folder is a link to it, lib/accounts.js), and
//    switches one off with settings.json "skillOverrides": "off", or Manual with "user-invocable-only".
//  - Codex switches one off with a [[skills.config]] block (its SKILL.md path, enabled = false) in config.toml, and
//    Manual is allow_implicit_invocation: false in the skill's own agents/openai.yaml.
//  - Gemini reads ~/.gemini/config/skills and Cursor ~/.cursor/skills. Neither has a setting, so a skill is switched
//    off for them by taking its link away, and on by linking it again. Neither has Manual.
//  - Claude plugins bring skills of their own (read-only here), and so does claude.ai (skills/synced).
//  - A project can have its own, in .claude, .codex, .agents or .cursor /skills.
// The real copy stays in one place and the assistants' folders link to it: a junction on Windows (no admin rights
// needed), a symlink elsewhere, or a copy where neither can be made (lib/skill-files.js).
//
// The app's own records are in <data>/skills: manifest.json (packs added here, where from, pinned), state.json
// (what was switched off by taking a link away, Manual choices, copies made instead of links), undo.json, the
// usage cache, and trash/.

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const { frontmatter } = require('./commands');
const scan = require('./skill-scan');
const F = require('./skill-files');

const { scanFolder, estimateTokens, TOOLS, LONG_DESCRIPTION } = scan;
const IS_WIN = process.platform === 'win32';
const ASSISTANTS = ['claude', 'codex', 'gemini', 'cursor'];
const LABEL = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor' };
const MODES = ['auto', 'manual', 'off'];
const MODE_SUPPORT = { claude: ['auto', 'manual', 'off'], codex: ['auto', 'manual', 'off'], gemini: ['auto', 'off'], cursor: ['auto', 'off'] };
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;   // a folder name this may create or move
const MAX_PER_FOLDER = 400;
const DAY = 24 * 60 * 60 * 1000;
const TRASH_DAYS = 30;
const USAGE_DAYS = 30;
const UNDO_KEEP = 60;
const SKILL_MD_PREVIEW = 16 * 1024;
const MAX_DETAIL_FILES = 300;

// What a skill whose safety checks haven’t run yet shows meanwhile.
const NOT_CHECKED = Object.freeze({ findings: [], scripts: [], hosts: [], hooks: [], alwaysOn: false, needs: [], platforms: { windows: [], mac: [] }, pending: true });
const fail = (status, message, reason) => Object.assign(new Error(message), { status, reason });
const newId = () => `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
const exists = p => !!F.lstatOrNull(p);
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const keyOf = p => { const r = path.resolve(String(p)); return IS_WIN ? r.toLowerCase() : r; };
const lower = s => String(s || '').toLowerCase();
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function readHead(file, bytes) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString('utf8').replace(/^﻿/, '');
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}

// Moves a folder; across disks (or where a rename isn't allowed) it's copied and then removed.
function moveDir(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(src, dest); } catch (err) {
    if (!['EXDEV', 'EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
    fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

// Two skill folders with the same files and contents (a re-install of the same version needs no copy).
function treeHash(dir) {
  const h = crypto.createHash('sha1');
  const go = (d, rel, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const e of ents) {
      if (e.isSymbolicLink() || e.name === '.git' || e.name === 'node_modules') continue;
      const p = path.join(d, e.name), r = `${rel}/${e.name}`;
      if (e.isDirectory()) { if (depth < 8) go(p, r, depth + 1); continue; }
      if (!e.isFile()) continue;
      h.update(r); h.update('\0');
      try { h.update(fs.readFileSync(p)); } catch { /* unreadable */ }
      h.update('\0');
    }
  };
  go(dir, '', 0);
  return h.digest('hex');
}

function createSkills({ home = os.homedir(), dataDir, claudeDirs = () => [], codexHomes = () => [], log = () => {}, now = Date.now, findTool = null } = {}) {
  if (!dataDir) throw new Error('createSkills needs a dataDir');
  // The home folder as it really is (a short 8.3 name like C:\Users\RUNNER~1 written out in full): the scan reads each
  // skill's real path, so what's built from home has to be written the same way to match it.
  home = F.realOrNull(home) || home;
  const AGENTS = path.join(home, '.agents', 'skills');
  const LOCK = path.join(home, '.agents', '.skill-lock.json');
  const GEMINI = path.join(home, '.gemini', 'config', 'skills');
  const CURSOR = path.join(home, '.cursor', 'skills');
  const DATA = path.join(dataDir, 'skills');
  const MANIFEST = path.join(DATA, 'manifest.json');
  const STATE = path.join(DATA, 'state.json');
  const UNDO = path.join(DATA, 'undo.json');
  const USAGE = path.join(DATA, 'usage-cache.json');
  const TRASH = path.join(DATA, 'trash');

  // ---------- where things are ----------

  const claudeAll = () => { const l = (claudeDirs() || []).filter(Boolean).map(String); return l.length ? l : [path.join(home, '.claude')]; };
  const claudeMain = () => claudeAll()[0];
  const claudeSkills = () => path.join(claudeMain(), 'skills');
  // Codex homes with a config.toml of their own (an extra account's is usually a link to the main one's, so it
  // counts once). The first is the main home.
  const codexAll = () => {
    const given = (codexHomes() || []).filter(Boolean).map(String);
    const seen = new Set(), out = [];
    for (const h of given.length ? given : [path.join(home, '.codex')]) {
      const k = keyOf(F.realOrNull(h) || h);
      if (seen.has(k)) continue;
      seen.add(k); out.push(h);
    }
    return out;
  };
  const codexMain = () => codexAll()[0];
  const codexSkills = () => path.join(codexMain(), 'skills');
  const codexConfigs = () => {
    const seen = new Set(), out = [];
    for (const h of codexAll()) {
      if (!isDir(h)) continue;
      const f = path.join(h, 'config.toml');
      const k = keyOf(F.realOrNull(f) || f);
      if (seen.has(k)) continue;
      seen.add(k); out.push(f);
    }
    return out;
  };
  // Claude's settings files to write a skill's setting to: every account's (one file once, where an account links
  // to the main one's), the main one last. An extra account without a settings.json of its own is left alone:
  // lib/accounts.js copies the main one there (SYNCED_FILES) when the main one is newer, setting and all.
  const claudeSettingsFiles = () => {
    const dirs = claudeAll();
    const mainFile = path.join(dirs[0], 'settings.json');
    const seen = new Set([keyOf(F.realOrNull(mainFile) || mainFile)]), extras = [];
    for (const d of dirs.slice(1)) {
      const f = path.join(d, 'settings.json');
      if (!exists(f)) continue;
      const k = keyOf(F.realOrNull(f) || f);
      if (seen.has(k)) continue;
      seen.add(k); extras.push(f);
    }
    return [...extras, mainFile];
  };
  const projectSettings = cwd => path.join(cwd, '.claude', 'settings.local.json');
  // Where an assistant's link to a skill goes (user-wide, or in a project).
  const spot = (assistant, name, project = null) => {
    if (project) return { claude: path.join(project, '.claude', 'skills', name), codex: null, gemini: null, cursor: null }[assistant];
    return { claude: path.join(claudeSkills(), name), codex: path.join(codexSkills(), name), gemini: path.join(GEMINI, name), cursor: path.join(CURSOR, name) }[assistant];
  };
  const validCwd = cwd => (typeof cwd === 'string' && cwd && path.isAbsolute(cwd) && isDir(cwd) ? path.resolve(cwd) : null);

  // ---------- the app's own records ----------

  const loadManifest = () => { const m = store.loadOwnJson(MANIFEST, null, log); return m && Array.isArray(m.packs) ? m : { version: 1, packs: [] }; };
  const saveManifest = m => { fs.mkdirSync(DATA, { recursive: true }); store.writeJsonAtomic(MANIFEST, m, { keepBackup: true }); };
  let state = null;
  const loadState = () => {
    if (state) return state;
    const s = store.loadOwnJson(STATE, {}, log) || {};
    state = { off: { gemini: { ...(s.off && s.off.gemini) }, cursor: { ...(s.off && s.off.cursor) } }, modes: { ...(s.modes || {}) }, copies: { ...(s.copies || {}) } };
    return state;
  };
  const saveState = () => { fs.mkdirSync(DATA, { recursive: true }); store.writeJsonAtomic(STATE, loadState()); };
  const isCopy = at => !!loadState().copies[keyOf(at)];
  // The folder a copy (made where no link could be) was copied from.
  const copySource = at => loadState().copies[keyOf(at)] || null;
  // Whether what's at a link's place (an F.entryAt) leads to the folder p: a link to it, or a copy made of it.
  const pointsAt = (cur, p) => {
    if (!cur || !p) return false;
    const r = F.realOrNull(p) || p;
    if (cur.link) return !!cur.target && (F.samePath(cur.target, r) || F.samePath(cur.target, p));
    const src = isCopy(cur.at) ? copySource(cur.at) : null;
    return !!src && (F.samePath(src, r) || F.samePath(src, p));
  };

  let undos = null;
  const loadUndos = () => { if (!undos) { const u = store.loadOwnJson(UNDO, [], log); undos = Array.isArray(u) ? u : []; } return undos; };
  const saveUndos = () => { fs.mkdirSync(DATA, { recursive: true }); store.writeJsonAtomic(UNDO, undos, { compact: true }); };
  // The exact text a change's files had before it is kept in memory only (settings.json and config.toml can hold
  // tokens, so no copy of them is written anywhere). On disk an Undo keeps each setting it changed, which is enough
  // to put things back after a restart; until then a file nobody else has touched goes back byte for byte.
  const exactFiles = new Map();   // undo or trash id -> { file: { before, after } }
  function pushUndo({ files, ...rec }) {
    const id = newId();
    if (files && Object.keys(files).length) exactFiles.set(id, files);
    const list = loadUndos();
    list.push({ id, at: now(), ...rec });
    const cutoff = now() - 7 * DAY;
    undos = list.filter(u => u.at >= cutoff).slice(-UNDO_KEEP);
    for (const k of exactFiles.keys()) if (!undos.some(u => u.id === k) && !k.startsWith('trash:')) exactFiles.delete(k);
    saveUndos();
    return id;
  }

  // ---------- tools on this computer ----------

  const toolCache = new Map();
  // Each folder's file names, read once (a stat per name, folder and extension is thousands of calls on Windows).
  const dirNames = new Map();   // folder -> { at, names: Set (lower case on Windows) }
  const namesIn = d => {
    const hit = dirNames.get(d);
    if (hit && now() - hit.at < 5 * 60 * 1000) return hit.names;
    let names = new Set();
    try { names = new Set(fs.readdirSync(d).map(n => (IS_WIN ? n.toLowerCase() : n))); } catch { /* not a folder */ }
    dirNames.set(d, { at: now(), names });
    return names;
  };
  function whichTool(bins, extraDirs = []) {
    const key = `${bins.join(',')}|${extraDirs.join(',')}`;
    const hit = toolCache.get(key);
    if (hit && now() - hit.at < 5 * 60 * 1000) return hit.value;
    let value = null;
    if (findTool) { for (const b of bins) { const p = findTool(b); if (p) { value = { path: p, afterRestart: false }; break; } } } else {
      const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
      // Tools winget installs land here; a program started before that doesn't have it on its PATH yet.
      const later = IS_WIN ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')].filter(Boolean) : ['/opt/homebrew/bin', '/usr/local/bin'];
      const own = [path.join(home, '.bun', 'bin'), path.join(home, '.local', 'bin'), ...extraDirs];
      const exts = IS_WIN ? ['.exe', '.cmd', '.bat', '.ps1', ''] : [''];
      const look = dirs => { for (const b of bins) for (const d of dirs) for (const e of exts) { const n = b + e; if (!namesIn(d).has(IS_WIN ? n.toLowerCase() : n)) continue; const f = path.join(d, n); try { if (fs.statSync(f).isFile()) return f; } catch { /* an app alias, or gone */ } } return null; };
      let onPath = look([...pathDirs, ...own]);
      // Python from the Microsoft Store or the Python Manager is an "app alias" in WindowsApps, which Node can't
      // see. The Store's own "get Python" stub looks just the same, so it counts only beside a real install.
      if (!onPath && IS_WIN && bins.some(b => /^python3?$/.test(b)) && process.env.LOCALAPPDATA) {
        const la = process.env.LOCALAPPDATA, apps = path.join(la, 'Microsoft', 'WindowsApps');
        const names = [...namesIn(apps)].map(lower);
        const real = names.includes('py.exe') || exists(path.join(la, 'Programs', 'Python')) || exists(path.join(la, 'Python'));
        if (real && bins.some(b => names.includes(`${b}.exe`))) onPath = path.join(apps, 'python.exe');
      }
      if (onPath) value = { path: onPath, afterRestart: false };
      else { const p = look(later); if (p) value = { path: p, afterRestart: IS_WIN }; }
    }
    toolCache.set(key, { at: now(), value });
    return value;
  }
  function assistants() {
    const la = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return {
      claude: { installed: isDir(claudeMain()) || !!whichTool(['claude']), folder: claudeSkills() },
      codex: { installed: !!whichTool(['codex']) || isDir(codexMain()), folder: AGENTS },
      gemini: { installed: !!whichTool(['agy'], [path.join(la, 'agy', 'bin')]) || isDir(path.dirname(GEMINI)), folder: GEMINI },
      cursor: { installed: !!whichTool(['cursor-agent', 'agent'], [path.join(la, 'cursor-agent')]) || isDir(path.join(home, '.cursor')), folder: CURSOR },
    };
  }

  // ---------- reading the folders ----------

  const infoCache = new Map();   // SKILL.md path -> { stamp, info }
  function skillInfo(folder) {
    const file = path.join(folder, 'SKILL.md');
    const st = store.statOrNull(file);
    if (!st) return null;
    const stamp = `${st.mtimeMs}:${st.size}`;
    const hit = infoCache.get(file);
    if (hit && hit.stamp === stamp) return hit.info;
    const text = readHead(file, Math.min(st.size, 1024 * 1024)) || '';
    const { fields, body } = frontmatter(text);
    const info = {
      name: fields.name || '', description: String(fields.description || '').replace(/\s+/g, ' ').trim(), hasHeader: body.length !== text.length,
      userInvocable: !/^(false|no|off|0)$/i.test(String(fields['user-invocable'] || '').trim()),
      whenRun: st.size > 1024 * 1024 ? Math.ceil(st.size / 4) : estimateTokens(text),
    };
    infoCache.set(file, { stamp, info });
    return info;
  }

  // Safety checks read every file of a skill, which for a big one on a cold disk takes seconds. So the list only
  // uses results already worked out (kept in scan-cache.json, by the folder's and SKILL.md's dates), and folders
  // not checked yet are read on a worker thread in the background; the list says so until they're done.
  const SCAN_CACHE = path.join(DATA, 'scan-cache.json');
  let scanStore = null, scanDirty = false, scanRun = null;
  const scanQueue = new Set();
  const loadScans = () => {
    if (!scanStore) { const c = store.loadOwnJson(SCAN_CACHE, null, log); scanStore = c && c.version === 1 && c.folders ? c : { version: 1, folders: {} }; }
    return scanStore;
  };
  const saveScans = () => { if (!scanDirty) return; scanDirty = false; try { fs.mkdirSync(DATA, { recursive: true }); store.writeJsonAtomic(SCAN_CACHE, scanStore, { compact: true }); } catch (err) { log(`Skills: couldn’t save the safety-check cache: ${err.message}`); } };
  const stampOf = folder => {
    const md = store.statOrNull(path.join(folder, 'SKILL.md')), dir = store.statOrNull(folder);
    return `${md ? `${md.mtimeMs}:${md.size}` : 0}:${dir ? dir.mtimeMs : 0}`;
  };
  // The checks for a folder if they're known; otherwise null, and it's queued.
  function scanOf(folder) {
    const hit = loadScans().folders[folder];
    if (hit && hit.stamp === stampOf(folder)) return hit.result;
    scanQueue.add(folder);
    return null;
  }
  const keepScan = (folder, result) => { loadScans().folders[folder] = { stamp: stampOf(folder), result }; scanDirty = true; };
  // Works through the queue on a worker thread (or, where one can't start, a folder at a time between other work).
  function runScans() {
    if (scanRun) return scanRun;
    if (!scanQueue.size) return Promise.resolve();
    const folders = [...scanQueue];
    scanQueue.clear();
    scanRun = new Promise(resolve => {
      const finish = () => { saveScans(); scanRun = null; resolve(); };
      let worker;
      try {
        const { Worker } = require('worker_threads');
        worker = new Worker(require.resolve('./skill-scan'), { workerData: { skillScan: true, folders } });
      } catch (err) {
        log(`Skills: safety checks run in the app itself (${err.message}).`);
        const next = () => { const f = folders.shift(); if (!f) return finish(); try { keepScan(f, scanFolder(f)); } catch { /* skipped */ } setImmediate(next); };
        return next();
      }
      const got = new Set();
      worker.on('message', m => { if (m && m.folder) { keepScan(m.folder, m.result); got.add(m.folder); } });
      worker.on('error', err => log(`Skills: a safety check failed: ${err.message}`));
      worker.on('exit', () => { for (const f of folders) if (!got.has(f)) loadScans().folders[f] = { stamp: stampOf(f), result: { findings: [], scripts: [], hosts: [], hooks: [], alwaysOn: false, needs: [], platforms: { windows: [], mac: [] }, error: 'not checked' } }; finish(); });
    }).then(() => (scanQueue.size ? runScans() : undefined));
    return scanRun;
  }
  // Resolves once every queued safety check is done (and, with usage, the usage count too).
  async function ready({ usage = false } = {}) {
    while (scanRun || scanQueue.size) await runScans();
    if (usage) await refreshUsage();
  }

  function sources(cwd) {
    const list = [
      { where: 'agents', dir: AGENTS, gives: ['codex'] },
      { where: 'claude', dir: claudeSkills(), gives: ['claude'] },
      { where: 'codex', dir: codexSkills(), gives: ['codex'] },
      { where: 'gemini', dir: GEMINI, gives: ['gemini'] },
      { where: 'cursor', dir: CURSOR, gives: ['cursor'] },
    ];
    if (cwd) {
      // Cursor reads all four in a project; Claude its .claude, Codex .codex and .agents.
      list.push(
        { where: 'project-agents', dir: path.join(cwd, '.agents', 'skills'), gives: ['codex', 'cursor'], project: true },
        { where: 'project-claude', dir: path.join(cwd, '.claude', 'skills'), gives: ['claude', 'cursor'], project: true },
        { where: 'project-codex', dir: path.join(cwd, '.codex', 'skills'), gives: ['codex', 'cursor'], project: true },
        { where: 'project-cursor', dir: path.join(cwd, '.cursor', 'skills'), gives: ['cursor'], project: true },
      );
    }
    const seen = new Set();
    return list.filter(s => { const k = keyOf(s.dir); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  // A skills folder's entries, kept while the folder's date is unchanged (adding or taking away a link changes
  // it) for up to 30 seconds, and dropped after any change made here.
  const entryCache = new Map();   // folder -> { stamp, at, list }
  const touched = () => entryCache.clear();
  function entriesIn(src) {
    const st = store.statOrNull(src.dir);
    if (!st) return [];
    const hit = entryCache.get(src.dir);
    if (hit && hit.stamp === st.mtimeMs && now() - hit.at < 30 * 1000) return hit.list.map(e => ({ ...e, ...src, copy: !e.broken && isCopy(e.at) }));
    const list = readEntries(src.dir);
    entryCache.set(src.dir, { stamp: st.mtimeMs, at: now(), list });
    return list.map(e => ({ ...e, ...src, copy: !e.broken && isCopy(e.at) }));
  }
  function readEntries(dir) {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return []; }
    const out = [];
    for (const d of ents) {
      if (out.length >= MAX_PER_FOLDER) break;
      if (d.name.startsWith('.') || !(d.isDirectory() || d.isSymbolicLink())) continue;
      const at = path.join(dir, d.name);
      const link = d.isSymbolicLink();
      const real = F.realOrNull(at);
      if (link && !real) { out.push({ dirName: d.name, at, link, real: null, broken: true }); continue; }
      if (!real || !exists(path.join(real, 'SKILL.md'))) continue;
      out.push({ dirName: d.name, at, link, real, broken: false });
    }
    return out;
  }

  // Claude plugins' skills (read-only here), and claude.ai's own (skills/synced/<account>/<name>).
  function pluginSkills() {
    const out = [], packs = [];
    const settings = store.readJson(path.join(claudeMain(), 'settings.json')) || {};
    const enabled = settings.enabledPlugins && typeof settings.enabledPlugins === 'object' ? settings.enabledPlugins : {};
    const inst = store.readJson(path.join(claudeMain(), 'plugins', 'installed_plugins.json'));
    const plugins = inst && inst.plugins && typeof inst.plugins === 'object' ? inst.plugins : {};
    for (const [key, val] of Object.entries(plugins)) {
      const e = (Array.isArray(val) ? val : [val]).find(x => x && typeof x.installPath === 'string');
      if (!e) continue;
      const [plugin, marketplace = ''] = key.split('@');
      const on = Object.prototype.hasOwnProperty.call(enabled, key) ? !!enabled[key] : true;
      const hooks = exists(path.join(e.installPath, 'hooks', 'hooks.json'));
      const names = [];
      for (const ent of entriesIn({ dir: path.join(e.installPath, 'skills'), where: 'plugin', gives: ['claude'] })) {
        if (ent.broken) continue;
        const info = skillInfo(ent.real) || {};
        const name = `${plugin}:${info.name || ent.dirName}`;
        names.push(name);
        out.push({ ...ent, name, plugin: { id: key, name: plugin, marketplace, version: e.version || null, enabled: on, hooks } });
      }
      if (names.length) packs.push({ id: key, name: plugin, kind: 'plugin', publisher: marketplace || null, verified: marketplace === 'claude-plugins-official', version: e.version || null, source: { kind: 'plugin', marketplace }, skills: names, installedAt: e.installedAt || null, pinned: false, enabled: on, hooks });
    }
    const synced = path.join(claudeSkills(), 'synced');
    const seen = new Set(), names = [];
    let buckets = [];
    try { buckets = fs.readdirSync(synced, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).sort(); } catch { /* none */ }
    for (const b of buckets) {
      for (const ent of entriesIn({ dir: path.join(synced, b), where: 'plugin', gives: ['claude'] })) {
        if (ent.broken) continue;
        const info = skillInfo(ent.real) || {};
        const name = `anthropic-skills:${info.name || ent.dirName}`;
        if (seen.has(name)) continue;
        seen.add(name); names.push(name);
        out.push({ ...ent, name, plugin: { id: 'anthropic-skills', name: 'anthropic-skills', marketplace: 'claude.ai', version: null, enabled: true, hooks: false } });
      }
    }
    if (names.length) packs.push({ id: 'anthropic-skills', name: 'Anthropic skills (claude.ai)', kind: 'claude.ai', publisher: 'Anthropic', verified: true, version: null, source: { kind: 'claude.ai' }, skills: names, installedAt: null, pinned: false, enabled: true });
    return { skills: out, packs };
  }

  // Packs from `npx skills` (its lock file, one entry per skill): grouped by where they came from.
  function lockPacks() {
    const lock = store.readJson(LOCK);
    const skills = lock && lock.skills && typeof lock.skills === 'object' ? lock.skills : {};
    const byId = new Map();
    for (const [name, e] of Object.entries(skills)) {
      if (!e || typeof e !== 'object') continue;
      const src = String(e.source || e.sourceUrl || '');
      const gh = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#@].*)?$/.exec(src);
      const github = /github/i.test(String(e.sourceType || '')) || (gh && !/^[A-Za-z]:|^[/\\~.]/.test(src));
      const id = github && gh ? `${gh[1]}/${gh[2]}` : (src ? path.basename(src.replace(/[\\/]+$/, '')) : (e.pluginName || name));
      const p = byId.get(id) || { id, name: github && gh ? gh[2] : id, kind: 'skills-cli', publisher: github && gh ? gh[1] : null, verified: false, version: null,
        source: github && gh ? { kind: 'github', owner: gh[1], repo: gh[2], url: `https://github.com/${gh[1]}/${gh[2]}` } : { kind: 'folder', path: src || null }, skills: [], installedAt: null, updatedAt: null, pinned: false };
      p.skills.push(name);
      if (e.installedAt && (!p.installedAt || e.installedAt < p.installedAt)) p.installedAt = e.installedAt;
      if (e.updatedAt && (!p.updatedAt || e.updatedAt > p.updatedAt)) p.updatedAt = e.updatedAt;
      byId.set(id, p);
    }
    return [...byId.values()];
  }

  const ORDER = ['agents', 'claude', 'codex', 'gemini', 'cursor', 'project-agents', 'project-claude', 'project-codex', 'project-cursor', 'plugin'];

  // Everything, read fresh: one record per skill name with every place it's in.
  function gather(cwd) {
    const recs = new Map(), broken = [];
    for (const src of sources(cwd)) {
      for (const ent of entriesIn(src)) {
        if (ent.broken) { broken.push(ent); continue; }
        const info = skillInfo(ent.real) || {};
        const name = SAFE_NAME.test(info.name || '') ? info.name : ent.dirName;
        const k = lower(name);
        const rec = recs.get(k) || { name, entries: [], plugin: null };
        rec.entries.push(ent);
        recs.set(k, rec);
      }
    }
    const plugins = pluginSkills();
    for (const ent of plugins.skills) {
      const k = lower(ent.name);
      if (recs.has(k)) continue;
      recs.set(k, { name: ent.name, entries: [ent], plugin: ent.plugin });
    }
    for (const rec of recs.values()) {
      rec.entries.sort((a, b) => ORDER.indexOf(a.where) - ORDER.indexOf(b.where) || (a.link ? 1 : 0) - (b.link ? 1 : 0));
      const realOnes = [];
      for (const e of rec.entries) if (!realOnes.some(r => F.samePath(r, e.real))) realOnes.push(e.real);
      rec.reals = realOnes;
      const primary = rec.entries.find(e => !e.link && !e.copy) || rec.entries[0];
      rec.real = primary.real;
      rec.project = rec.entries.every(e => e.project);
    }
    return { recs, broken, pluginPacks: plugins.packs };
  }

  // The SKILL.md paths Codex may list a skill under (its link's path and the real one).
  function codexPaths(rec) {
    const out = [];
    const add = p => { if (p && !out.some(x => F.samePath(x, p))) out.push(p); };
    for (const e of rec.entries) if (e.gives.includes('codex')) add(path.join(e.at, 'SKILL.md'));
    if (rec.real) add(path.join(rec.real, 'SKILL.md'));
    return out;
  }
  const claudeFilesFor = (rec, cwd) => (rec.project && cwd ? [projectSettings(cwd)] : claudeSettingsFiles());

  // ---------- what each skill looks like on the page ----------

  function build(g, cwd) {
    const st = loadState();
    const mainSettingsText = F.readText(path.join(claudeMain(), 'settings.json'));
    let userOverrides = {}, settingsBroken = false;
    if (mainSettingsText && mainSettingsText.trim()) { try { userOverrides = (JSON.parse(mainSettingsText).skillOverrides) || {}; } catch { settingsBroken = true; } }
    let projectOverrides = {};
    if (cwd) { try { projectOverrides = (JSON.parse(F.readText(projectSettings(cwd)) || '{}').skillOverrides) || {}; } catch { /* none */ } }
    const mainToml = codexConfigs()[0];
    const tomlText = mainToml ? F.readText(mainToml) : null;
    const disabled = F.tomlDisabled(tomlText);
    const disabledNames = new Set(disabled.names.map(lower));
    const disabledReal = disabled.paths.map(p => F.realOrNull(p)).filter(Boolean);
    const manifest = loadManifest();
    const lock = lockPacks();
    const packOf = new Map();
    for (const p of lock) for (const n of p.skills) packOf.set(lower(n), p.id);
    for (const p of manifest.packs) for (const n of p.skills || []) packOf.set(lower(n), p.id);
    for (const p of g.pluginPacks) for (const n of p.skills) packOf.set(lower(n), p.id);
    const usage = usageIndex();
    const tools = new Map();
    const toolState = t => { if (!tools.has(t.tool)) tools.set(t.tool, whichTool(t.bins)); return tools.get(t.tool); };

    const skills = [], health = [];
    const issue = (kind, level, name, title, detail, extra = {}) => health.push({ id: `${kind}:${name || extra.path || health.length}`, kind, level, name: name || null, title, detail, ...extra });
    for (const b of g.broken) issue('broken-link', 'warn', b.dirName, `A link to “${b.dirName}” leads nowhere`, `The link in ${b.dir} points to a folder that's gone. Removing the link fixes it.`, { path: b.at, fix: { action: 'remove-link', path: b.at } });
    if (settingsBroken) issue('settings', 'warn', null, 'Claude’s settings.json can’t be read', 'Switching skills on and off for Claude needs it to be valid JSON.', { path: path.join(claudeMain(), 'settings.json') });

    for (const rec of g.recs.values()) {
      const name = rec.name;
      const info = skillInfo(rec.real) || { description: '', whenRun: 0 };
      const has = a => rec.entries.some(e => e.gives.includes(a));
      const ov = (rec.project && cwd && typeof projectOverrides[name] === 'string') ? projectOverrides[name] : (typeof userOverrides[name] === 'string' ? userOverrides[name] : null);
      const cpaths = codexPaths(rec);
      const codexOff = disabledNames.has(lower(name)) || disabled.paths.some(p => cpaths.some(c => F.samePath(c, p))) || disabledReal.some(p => F.samePath(p, path.join(rec.real, 'SKILL.md')));
      const per = {};
      if (rec.plugin) {
        per.claude = !rec.plugin.enabled || ov === 'off' ? 'off' : 'on';
        per.codex = per.gemini = per.cursor = 'absent';
      } else {
        per.claude = has('claude') ? (ov === 'off' ? 'off' : 'on') : 'absent';
        per.codex = has('codex') ? (codexOff ? 'off' : 'on') : 'absent';
        for (const a of ['gemini', 'cursor']) per[a] = has(a) ? 'on' : (st.off[a][name] ? 'off' : 'absent');
      }
      const yamlText = rec.plugin ? null : F.readText(path.join(rec.real, 'agents', 'openai.yaml'));
      const codexManual = F.yamlImplicit(yamlText) === false;
      const present = ASSISTANTS.filter(a => per[a] !== 'absent'), ons = present.filter(a => per[a] === 'on');
      const mode = present.length && !ons.length ? 'off' : (ov === 'user-invocable-only' || (codexManual && per.codex === 'on')) ? 'manual' : 'auto';
      const sc = scanOf(rec.real) || NOT_CHECKED;
      const pack = packOf.get(lower(name)) || null;
      const origin = rec.plugin ? 'plugin' : rec.project ? 'project' : pack ? 'pack' : 'yours';
      const listed = estimateTokens(`- ${name}: ${info.description}`) + 4;
      const perChat = mode === 'auto' && ons.length ? (ov === 'name-only' ? estimateTokens(name) + 4 : listed) : 0;
      const linkedFrom = {};
      for (const a of ASSISTANTS) {
        const e = rec.entries.find(x => x.gives.includes(a));
        linkedFrom[a] = e ? { at: e.at, link: !!e.link, copy: !!e.copy, where: e.where } : null;
      }
      const hooks = [...(sc.hooks || []), ...(rec.plugin && rec.plugin.hooks ? ['plugin hooks'] : [])];
      const flags = [];
      if (sc.alwaysOn) flags.push('always-on');
      if ((sc.scripts || []).length) flags.push('scripts');
      if (hooks.length) flags.push('hooks');
      if (info.description.length > LONG_DESCRIPTION) flags.push('long-description');
      if (rec.entries.some(e => e.copy)) flags.push('copy');
      if (rec.reals.length > 1) flags.push('duplicate');
      if (rec.plugin && !rec.plugin.enabled) flags.push('plugin-off');
      const missing = (sc.needs || []).map(t => TOOLS.find(x => x.tool === t)).filter(Boolean).filter(t => !toolState(t));
      if (missing.length) flags.push('missing-tool');
      const u = usage.get(lower(name));
      const entry = {
        name, description: info.description, pack, origin, editable: origin === 'yours' || origin === 'project',
        path: rec.real, linkedFrom, per, mode,
        modeSupport: rec.plugin ? { claude: ['auto', 'manual', 'off'], codex: [], gemini: [], cursor: [] } : MODE_SUPPORT,
        invoke: { claude: `/${name}`, codex: rec.plugin ? null : `$${name}`, gemini: rec.plugin ? null : `/${name}` },
        tokens: { perChat, listed, whenRun: info.whenRun },
        hasScripts: (sc.scripts || []).length > 0, hooks, alwaysOn: !!sc.alwaysOn, flags, checked: sc !== NOT_CHECKED,
        used: { count30: u ? u.total : 0, days: u ? u.days : new Array(USAGE_DAYS).fill(0), lastAt: u && u.last[0] ? u.last[0].at : null },
        claudeOverride: ov,
      };
      skills.push(entry);

      // Things worth fixing or knowing.
      const isOn = mode !== 'off';
      if (rec.reals.length > 1) issue('duplicate', 'warn', name, `“${name}” is installed twice`, `There are different copies in ${rec.reals.join(' and ')}. Each assistant may pick a different one.`, { paths: rec.reals });
      if (isOn && missing.length) issue('missing-tool', 'warn', name, `“${name}” needs ${missing.map(t => t.tool).join(', ')}`, `It uses ${missing.map(t => t.tool).join(', ')}, which isn't installed on this computer.`, { tools: missing.map(t => t.tool) });
      if (isOn && sc.alwaysOn) issue('always-on', 'warn', name, `“${name}” tries to switch on in every chat`, 'Its wording tells the assistant to use it whatever you ask. Set it to Manual to call it only when you want it.', { fix: { action: 'mode', mode: 'manual', name } });
      if (isOn && info.description.length > LONG_DESCRIPTION) issue('long-description', 'info', name, `“${name}” has a long description`, `About ${listed} tokens in every chat, even when it isn't used.`);
      if (!info.description && !rec.plugin) issue('no-description', 'warn', name, `“${name}” has no description`, 'Assistants decide when to use a skill from its description, so this one may never be picked.');
      if (rec.entries.some(e => e.copy)) issue('copy', 'info', name, `“${name}” was copied, not linked`, 'A link couldn’t be made here, so changes to the skill won’t reach that copy.');
      const folderName = path.basename(rec.real);
      if (!rec.plugin && info.name && lower(info.name) !== lower(folderName)) issue('name-mismatch', 'info', name, `“${name}” is in a folder called “${folderName}”`, 'Some assistants go by the folder name and others by the name inside, so they may call it differently.');
    }
    // Codex settings for skills that are gone.
    for (const p of disabled.paths) if (!exists(p)) issue('stale-codex', 'info', null, 'Codex’s settings mention a skill that’s gone', p, { path: p, fix: { action: 'forget-codex', path: p } });
    skills.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const packs = [
      ...manifest.packs.map(p => ({ id: p.id, name: p.name || (p.source && p.source.repo) || p.id, kind: 'app', publisher: (p.source && p.source.owner) || null, verified: !!p.verified, version: (p.source && p.source.tag) || null, source: p.source || null, skills: (p.skills || []).filter(n => skills.some(s => lower(s.name) === lower(n))), installedAt: p.installedAt || null, pinned: !!p.pinned, scope: p.scope || 'all' })),
      ...lock.filter(p => !manifest.packs.some(m => m.id === p.id)).map(p => ({ ...p, skills: p.skills.filter(n => skills.some(s => lower(s.name) === lower(n) && s.pack === p.id)) })),
      ...g.pluginPacks,
    ].filter(p => p.skills.length);
    if (scanQueue.size) runScans();
    return { skills, packs, health, settingsBroken };
  }

  function summaryOf(skills, health) {
    const byAssistant = {};
    for (const a of ASSISTANTS) byAssistant[a] = skills.filter(s => s.per[a] === 'on' && s.mode === 'auto').reduce((n, s) => n + s.tokens.perChat, 0);
    const week = weekUsage(skills.map(s => s.name));
    const problems = health.filter(h => h.level !== 'info').length;
    return {
      on: skills.filter(s => s.mode !== 'off' && ASSISTANTS.some(a => s.per[a] === 'on')).length,
      total: skills.length,
      tokensPerChat: Math.max(0, ...Object.values(byAssistant)),
      tokensByAssistant: byAssistant,
      usedThisWeek: week.uses, chatsThisWeek: week.chats,
      health: problems,
      usage: { scanning: !!usageRun, scannedAt: usageAt || null },
      checking: skills.filter(s => !s.checked).length,
    };
  }

  function find(name, cwd) {
    const g = gather(cwd);
    const rec = g.recs.get(lower(name));
    if (!rec) throw fail(404, `There’s no skill called “${name}” here any more. Refresh the list.`);
    const view = build(g, cwd).skills.find(s => lower(s.name) === lower(name));
    return { g, rec, view };
  }

  // purge: false for a phone's request, which only reads: old Trash is cleared on the PC's own requests.
  function list({ cwd, purge = true } = {}) {
    const dir = validCwd(cwd);
    if (purge) try { purgeTrash(); } catch (err) { log(`Skills: couldn’t clear old trash: ${err.message}`); }
    kickUsage();
    const g = gather(dir);
    const { skills, packs, health } = build(g, dir);
    return { assistants: assistants(), skills, packs, summary: summaryOf(skills, health), health, trash: trashList() };
  }

  async function detail(name, { cwd } = {}) {
    const dir = validCwd(cwd);
    kickUsage();
    let { rec, view } = find(String(name || ''), dir);
    // Its safety checks, worked out now if they weren't yet (then the row is read again with them).
    let safety = scanOf(rec.real);
    if (!safety) { await ready(); safety = scanOf(rec.real) || NOT_CHECKED; ({ rec, view } = find(rec.name, dir)); }
    const files = [];
    let truncated = false;
    const walk = (d, rel, depth) => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
      for (const e of ents) {
        if (files.length >= MAX_DETAIL_FILES) { truncated = true; return; }
        if (e.name === '.git' || e.name === 'node_modules') continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory() && depth < 6) walk(path.join(d, e.name), r, depth + 1); else if (e.isFile() || e.isSymbolicLink()) files.push(r);
      }
    };
    walk(rec.real, '', 0);
    const needs = (safety.needs || []).map(t => TOOLS.find(x => x.tool === t)).filter(Boolean).map(t => {
      const w = whichTool(t.bins);
      return { tool: t.tool, found: !!w, path: w ? w.path : null, afterRestart: !!(w && w.afterRestart), install: { win: t.win, mac: t.mac } };
    });
    return { ...view, files, filesTruncated: truncated, skillMd: readHead(path.join(rec.real, 'SKILL.md'), SKILL_MD_PREVIEW) || '', safety, needs, usage: usageFor(view.name) };
  }

  // ---------- changes: the pieces ----------

  // A change in progress: every file it writes, with the text before and after, so Undo can put a file back as
  // it was when nothing else has changed it since.
  const newTx = () => {
    const files = {};
    return {
      files,
      write(file, next) {
        const before = F.readText(file);
        if (before === next) return;
        if (!(file in files)) files[file] = { before };
        if (next == null) { try { fs.unlinkSync(file); } catch { /* already gone */ } } else F.writeTextAtomic(file, next);
        files[file].after = next;
      },
    };
  };

  function setOverride(file, name, value, tx) {
    const text = F.readText(file);
    if (text == null && value == null) return;
    tx.write(file, F.setOverrideText(text, name, value));
  }
  function setCodex(rec, value, tx, paths = codexPaths(rec)) {
    for (const file of codexConfigs()) {
      const text = F.readText(file);
      if (text == null && value == null) continue;
      tx.write(file, F.tomlSetSkill(text, paths, value));
    }
  }
  function setYaml(folder, allow, tx) {
    const file = path.join(folder, 'agents', 'openai.yaml');
    tx.write(file, F.yamlSetImplicit(F.readText(file), allow));
  }
  function link(target, at) {
    touched();
    const how = F.makeLink(target, at);
    if (how === 'copy') { loadState().copies[keyOf(at)] = target; saveState(); }
    return how;
  }
  // Takes away an assistant's link (or the copy made in place of one). A real folder is never deleted here.
  function unlink(at, what) {
    touched();
    const e = F.entryAt(at);
    if (!e) return;
    if (e.link) { F.removeLink(at); return; }
    if (isCopy(at)) { fs.rmSync(at, { recursive: true, force: true }); delete loadState().copies[keyOf(at)]; saveState(); return; }
    throw fail(409, `${what} has its own copy of this skill in ${path.dirname(at)}, not a link, so it can’t be switched off from here. Remove the skill instead.`);
  }

  // Everything about a skill a change can touch, to put it back on Undo.
  function snapshot(rec, cwd) {
    const name = rec.name, project = rec.project && cwd ? cwd : null;
    const snap = { name, cwd: cwd || null, project, real: rec.real, claude: {}, codex: {}, codexPaths: codexPaths(rec), links: {}, yaml: null, state: null };
    for (const f of claudeFilesFor(rec, cwd)) snap.claude[f] = F.overrideIn(F.readText(f), name);
    for (const f of codexConfigs()) snap.codex[f] = F.tomlSkillState(F.readText(f), snap.codexPaths);
    for (const a of ASSISTANTS) {
      const at = spot(a, name, project);
      if (!at) continue;
      const e = F.entryAt(at);
      // A copy's target is the folder it was copied from (the copy itself is deleted when it's switched off).
      const copy = !!e && isCopy(at);
      snap.links[a] = e ? { at, link: e.link, target: (copy && copySource(at)) || e.target, copy } : { at, none: true };
    }
    if (rec.real && !rec.plugin) { const y = path.join(rec.real, 'agents', 'openai.yaml'); snap.yaml = { file: y, text: F.readText(y) }; }
    const st = loadState();
    snap.state = { gemini: !!st.off.gemini[name], cursor: !!st.off.cursor[name], mode: st.modes[name] || null };
    return snap;
  }

  // Files a change wrote go back to their old text if nobody has changed them since; returns those it did.
  function revertFiles(files) {
    const done = new Set();
    for (const [file, { before, after }] of Object.entries(files || {})) {
      if (F.readText(file) !== (after === undefined ? null : after)) continue;
      if (before == null) { try { fs.unlinkSync(file); } catch { /* gone */ } } else F.writeTextAtomic(file, before);
      done.add(file);
    }
    return done;
  }

  // Puts a skill's settings and links back as a snapshot found them (files already reverted are skipped).
  function restoreSnapshot(snap, skip = new Set()) {
    const tx = newTx();
    for (const [file, value] of Object.entries(snap.claude || {})) if (!skip.has(file)) setOverride(file, snap.name, value, tx);
    for (const [file, value] of Object.entries(snap.codex || {})) {
      if (skip.has(file)) continue;
      const text = F.readText(file);
      if (text == null && value == null) continue;
      tx.write(file, F.tomlSetSkill(text, snap.codexPaths, value));
    }
    // A link or copy is taken away only when it leads to this skill (the change being undone made it). Anything
    // else at that place was put there since, so it's newer and stays.
    const mine = cur => !!cur && (cur.link || isCopy(cur.at)) && pointsAt(cur, snap.real);
    for (const [a, l] of Object.entries(snap.links || {})) {
      const cur = F.entryAt(l.at);
      if (l.none) { if (mine(cur)) unlink(l.at, LABEL[a]); continue; }
      if (!l.link && !l.copy) continue;   // a real folder: never touched by a change
      if (cur && l.target && pointsAt(cur, l.target)) continue;
      if (cur) { if (mine(cur)) unlink(l.at, LABEL[a]); else continue; }
      if (l.target && exists(l.target)) link(l.target, l.at);
    }
    // agents/openai.yaml: put back only if this change wrote it, byte for byte if nobody has changed it since,
    // otherwise only its Manual line (later edits stay). An older record without the text after the change gets
    // only the Manual line too.
    const y = snap.yaml;
    if (y && !skip.has(y.file) && exists(path.dirname(path.dirname(y.file))) && !('after' in y && y.after === y.text)) {
      const cur = F.readText(y.file);
      if ('after' in y && cur === y.after) tx.write(y.file, y.text);
      else if (F.yamlImplicit(cur) !== F.yamlImplicit(y.text)) tx.write(y.file, F.yamlSetImplicit(cur, F.yamlImplicit(y.text)));
    }
    if (snap.state) {
      const st = loadState();
      for (const a of ['gemini', 'cursor']) { if (snap.state[a]) st.off[a][snap.name] = true; else delete st.off[a][snap.name]; }
      if (snap.state.mode) st.modes[snap.name] = snap.state.mode; else delete st.modes[snap.name];
      saveState();
    }
  }

  // One assistant on or off, for a skill as it is now (rec + its view).
  function applyEnabled(rec, view, assistant, on, tx, cwd) {
    const name = rec.name, project = rec.project && cwd ? cwd : null;
    const st = loadState();
    if (rec.plugin && assistant !== 'claude') throw fail(400, `“${name}” comes with a Claude plugin, so it’s Claude’s only.`);
    if (assistant === 'claude') {
      const files = claudeFilesFor(rec, cwd);
      if (on) {
        if (view.per.claude === 'absent') {
          const at = spot('claude', name, project);
          if (exists(at)) throw fail(409, `Something else called “${name}” is already in Claude’s skills folder.`);
          link(rec.real, at);
        }
        const manual = st.modes[name] === 'manual' || view.claudeOverride === 'user-invocable-only';
        const next = view.claudeOverride === 'name-only' ? 'name-only' : manual ? 'user-invocable-only' : null;
        for (const f of files) setOverride(f, name, next, tx);
      } else for (const f of files) setOverride(f, name, 'off', tx);
      return;
    }
    if (assistant === 'codex') {
      if (on) {
        if (view.per.codex === 'absent') {
          if (project) throw fail(400, 'Codex reads this project’s .agents/skills folder; add the skill there to give it to Codex.');
          const at = spot('codex', name);
          if (exists(at)) throw fail(409, `Something else called “${name}” is already in Codex’s skills folder.`);
          link(rec.real, at);
          return;
        }
        setCodex(rec, null, tx);
      } else {
        if (view.per.codex === 'absent') return;
        if (!codexConfigs().length) throw fail(409, 'Codex isn’t set up on this computer yet.');
        setCodex(rec, false, tx);
      }
      return;
    }
    // Gemini and Cursor: by link.
    if (project) throw fail(400, `${LABEL[assistant]} reads this project’s skills folders by itself, so it can’t be switched there. Remove the skill to take it away.`);
    const at = spot(assistant, name);
    if (on) {
      if (view.per[assistant] !== 'on') {
        const cur = F.entryAt(at);
        if (cur && !(cur.link && cur.broken)) throw fail(409, `Something else called “${name}” is already in ${LABEL[assistant]}’s skills folder.`);
        if (cur) F.removeLink(at);
        link(rec.real, at);
      }
      delete st.off[assistant][name];
    } else {
      if (view.per[assistant] === 'on') unlink(at, LABEL[assistant]);
      if (view.per[assistant] !== 'absent') st.off[assistant][name] = true;
    }
    saveState();
  }

  // Runs a change; anything that fails half way is put back before the error goes on.
  function change(name, cwd, fn) {
    const dir = validCwd(cwd);
    const { rec, view } = find(String(name || ''), dir);
    const snap = snapshot(rec, dir);
    const tx = newTx();
    try { fn(rec, view, tx, dir); } catch (err) {
      try { restoreSnapshot(snap, revertFiles(tx.files)); } catch (e2) { log(`Skills: couldn’t put ${rec.name} back after a failed change: ${e2.message}`); }
      throw err;
    }
    touched();
    if (snap.yaml) snap.yaml.after = F.readText(snap.yaml.file);   // so Undo knows whether this change wrote it
    const undo = pushUndo({ kind: 'change', name: rec.name, snap, files: tx.files });
    const after = (() => { try { return find(rec.name, dir).view; } catch { return null; } })();
    return { undo, skill: after };
  }

  // ---------- changes: the API ----------

  function setEnabled({ name, assistant, on, cwd } = {}) {
    if (!ASSISTANTS.includes(assistant)) throw fail(400, 'Which assistant: Claude, Codex, Gemini or Cursor?');
    return change(name, cwd, (rec, view, tx, dir) => applyEnabled(rec, view, assistant, !!on, tx, dir));
  }

  function setMode({ name, mode, cwd } = {}) {
    if (!MODES.includes(mode)) throw fail(400, 'Auto, Manual or Off?');
    return change(name, cwd, (rec, view, tx, dir) => {
      const st = loadState();
      const n = rec.name;
      const claudeFiles = claudeFilesFor(rec, dir);
      if (mode === 'off') {
        for (const a of ASSISTANTS) if (view.per[a] === 'on') applyEnabled(rec, view, a, false, tx, dir);
        return;
      }
      if (mode === 'manual') {
        if (view.per.claude !== 'absent') for (const f of claudeFiles) setOverride(f, n, 'user-invocable-only', tx);
        if (view.per.codex !== 'absent') { setCodex(rec, null, tx); setYaml(rec.real, false, tx); }
        st.modes[n] = 'manual';
        saveState();
        return;
      }
      // Auto: on wherever it was there, and picked up by itself again.
      if (view.per.claude !== 'absent') for (const f of claudeFiles) setOverride(f, n, null, tx);
      if (view.per.codex !== 'absent') { setCodex(rec, null, tx); if (!rec.plugin) setYaml(rec.real, null, tx); }
      delete st.modes[n];
      saveState();
      for (const a of ['gemini', 'cursor']) if (view.per[a] === 'off') applyEnabled(rec, view, a, true, tx, dir);
    });
  }

  // The Fix button on a health notice: take away a link that leads nowhere (only in a skills folder), forget a Codex
  // setting for a skill that's gone, or set a skill's mode.
  function fix({ action, path: target, name, mode, cwd } = {}) {
    if (action === 'mode') return setMode({ name, mode, cwd });
    if (typeof target !== 'string' || !path.isAbsolute(target)) throw fail(400, 'Fix what?');
    if (action === 'remove-link') {
      const inFolder = sources(validCwd(cwd)).some(s => F.samePath(path.dirname(target), s.dir));
      const e = F.entryAt(target);
      if (!inFolder || !e || !e.link || !e.broken) throw fail(409, 'That isn’t a broken link in a skills folder any more. Refresh the list.');
      touched();
      F.removeLink(target);
      return { fixed: true, undo: null };
    }
    if (action === 'forget-codex') {
      if (exists(target)) throw fail(409, 'That skill is there after all. Refresh the list.');
      const snap = { name: '', codex: {}, codexPaths: [target], claude: {}, links: {}, yaml: null, state: null };
      const tx = newTx();
      for (const file of codexConfigs()) { const text = F.readText(file); snap.codex[file] = F.tomlSkillState(text, [target]); if (text != null) tx.write(file, F.tomlSetSkill(text, [target], null)); }
      return { fixed: true, undo: pushUndo({ kind: 'change', name: path.basename(path.dirname(target)), snap, files: tx.files }) };
    }
    throw fail(400, 'That can’t be fixed from here.');
  }

  // ---------- Trash ----------

  const trashDir = id => { if (!/^[a-z0-9]+-[a-f0-9]{8}$/.test(String(id || ''))) throw fail(400, 'That isn’t in the Trash.'); return path.join(TRASH, id); };

  // Moves a skill to the Trash: its real folders (those in the skill folders; a link to a folder elsewhere, such
  // as a clone of its repo, only loses the link), its links, and its settings for each assistant.
  function removeInternal(rec, cwd) {
    touched();
    if (rec.plugin) throw fail(400, `“${rec.name}” comes with a Claude plugin. Manage it with the plugin instead.`);
    const snap = snapshot(rec, cwd);
    const id = newId(), dir = path.join(TRASH, id);
    const own = sources(cwd).map(s => s.dir);
    const inOwn = p => own.some(d => F.samePath(path.dirname(p), d) || F.samePath(path.dirname(p), F.realOrNull(d) || d));
    // A copy is deleted, so Restore makes it again from the folder it was copied from.
    const links = rec.entries.filter(e => e.link || e.copy).map(e => ({ at: e.at, target: (e.copy && copySource(e.at)) || e.real, copy: !!e.copy }));
    const reals = [];
    for (const e of rec.entries) if (!e.link && !e.copy && inOwn(e.at) && !reals.some(r => F.samePath(r, e.at))) reals.push(e.at);
    const tx = newTx();
    const done = { links: [], copies: [] };
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const f of claudeFilesFor(rec, cwd)) setOverride(f, rec.name, null, tx);
      setCodex(rec, null, tx);
      for (const l of links) { unlink(l.at, 'This assistant'); done.links.push(l); }
      reals.forEach((r, i) => { const stored = path.join(dir, 'copies', String(i)); moveDir(r, stored); done.copies.push({ from: r, stored }); });
      const st = loadState();
      delete st.off.gemini[rec.name]; delete st.off.cursor[rec.name]; delete st.modes[rec.name];
      saveState();
      const meta = { id, name: rec.name, removedAt: now(), copies: done.copies, links, snap, cwd: cwd || null };
      exactFiles.set('trash:' + id, tx.files);
      store.writeJsonAtomic(path.join(dir, 'meta.json'), meta);
      return meta;
    } catch (err) {
      for (const c of done.copies.reverse()) { try { moveDir(c.stored, c.from); } catch { /* left in the trash folder */ } }
      for (const l of done.links) { try { if (!exists(l.at) && exists(l.target)) link(l.target, l.at); } catch { /* best effort */ } }
      try { restoreSnapshot(snap, revertFiles(tx.files)); } catch { /* best effort */ }
      if (!done.copies.length) fs.rmSync(dir, { recursive: true, force: true });
      throw err;
    }
  }

  function remove({ name, cwd } = {}) {
    const dir = validCwd(cwd);
    const { rec } = find(String(name || ''), dir);
    const meta = removeInternal(rec, dir);
    const undo = pushUndo({ kind: 'remove', name: rec.name, trashId: meta.id });
    return { trashId: meta.id, undo };
  }

  function restoreInternal(trashId) {
    touched();
    const dir = trashDir(trashId);
    const meta = store.readJson(path.join(dir, 'meta.json'));
    if (!meta) throw fail(404, 'That isn’t in the Trash any more.');
    for (const c of meta.copies) if (exists(c.from)) throw fail(409, `Something is already at ${c.from}. Move or remove it, then restore again.`);
    const back = [];
    try { for (const c of meta.copies) { moveDir(c.stored, c.from); back.push(c); } } catch (err) {
      for (const c of back.reverse()) { try { moveDir(c.from, c.stored); } catch { /* best effort */ } }
      throw err;
    }
    for (const l of meta.links) { try { if (!exists(l.at) && l.target && exists(l.target)) link(l.target, l.at); } catch (err) { log(`Skills: couldn’t relink ${l.at}: ${err.message}`); } }
    restoreSnapshot(meta.snap, revertFiles(exactFiles.get('trash:' + trashId)));
    exactFiles.delete('trash:' + trashId);
    fs.rmSync(dir, { recursive: true, force: true });
    return meta;
  }

  function restore(trashId) {
    const meta = restoreInternal(trashId);
    const undo = pushUndo({ kind: 'remove-again', name: meta.name, cwd: meta.cwd || null });
    return { restored: meta.name, undo };
  }

  function trashList() {
    let ids = [];
    try { ids = fs.readdirSync(TRASH); } catch { return []; }
    const out = [];
    for (const id of ids) {
      const meta = store.readJson(path.join(TRASH, id, 'meta.json'));
      if (!meta) continue;
      out.push({ id, name: meta.name, removedAt: meta.removedAt, expiresAt: meta.removedAt + TRASH_DAYS * DAY, from: (meta.copies[0] && meta.copies[0].from) || (meta.links[0] && meta.links[0].at) || null });
    }
    return out.sort((a, b) => b.removedAt - a.removedAt);
  }

  function purgeTrash() {
    const cutoff = now() - TRASH_DAYS * DAY;
    for (const t of trashList()) if (t.removedAt < cutoff) { fs.rmSync(path.join(TRASH, t.id), { recursive: true, force: true }); exactFiles.delete('trash:' + t.id); }
  }

  function emptyTrash() {
    const items = trashList();
    for (const t of items) { fs.rmSync(path.join(TRASH, t.id), { recursive: true, force: true }); exactFiles.delete('trash:' + t.id); }
    return { emptied: items.length };
  }

  // ---------- adding skills ----------

  // The folder of a skill called `name` in a downloaded or chosen folder: <dir>/<name>, <dir>/skills/<name>, the
  // folder itself (a single-skill repo), or any folder a few levels down whose SKILL.md has that name.
  function findInFolder(dir, name) {
    const ok = d => exists(path.join(d, 'SKILL.md')) && !F.lstatOrNull(d).isSymbolicLink();
    for (const d of [path.join(dir, name), path.join(dir, 'skills', name)]) if (isDir(d) && ok(d)) return d;
    const nameOf = d => { const i = skillInfo(d); return i ? (i.name || path.basename(d)) : null; };
    if (ok(dir) && lower(nameOf(dir)) === lower(name)) return dir;
    const queue = [[dir, 0]];
    while (queue.length) {
      const [d, depth] = queue.shift();
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
      for (const e of ents) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
        const p = path.join(d, e.name);
        if (ok(p) && lower(nameOf(p)) === lower(name)) return p;
        if (depth < 4) queue.push([p, depth + 1]);
      }
    }
    return null;
  }
  // A skill's folder at the path a review recorded (relative to the downloaded pack, dot-folders and all), or null
  // if that path leaves the pack or holds no skill.
  function atPath(dir, rel) {
    if (typeof rel !== 'string' || !rel) return null;
    const parts = rel.split(/[\\/]+/).filter(p => p && p !== '.');
    if (parts.includes('..') || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return null;
    const d = path.join(dir, ...parts);
    const root = F.realOrNull(dir), r = F.realOrNull(d);
    if (!root || !r || !(F.samePath(r, root) || keyOf(r).startsWith(keyOf(root) + path.sep))) return null;
    const st = F.lstatOrNull(d);
    return st && st.isDirectory() && !st.isSymbolicLink() && exists(path.join(d, 'SKILL.md')) ? d : null;
  }

  function copyTree(src, dest) {
    touched();
    const tmp = `${dest}.installing-${crypto.randomBytes(3).toString('hex')}`;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
      // Links inside a downloaded skill are left out: they could lead anywhere on this computer.
      fs.cpSync(src, tmp, { recursive: true, filter: s => { const st = F.lstatOrNull(s); return !(st && st.isSymbolicLink()) && path.basename(s) !== '.git'; } });
      fs.renameSync(tmp, dest);
    } catch (err) { fs.rmSync(tmp, { recursive: true, force: true }); throw err; }
  }

  const packIdOf = (source, fromDir) => {
    if (source && source.kind === 'github' && source.owner && source.repo) return `${source.owner}/${source.repo}`;
    return `folder:${path.basename((source && (source.path || source.url)) || fromDir)}`;
  };

  // paths: { name: path inside fromDir } from a review's meta.json, used before searching the folder.
  function install({ fromDir, skills: names, assistants: chosen = [], scope = 'all', cwd, source = null, replace = false, paths = null } = {}) {
    if (typeof fromDir !== 'string' || !isDir(fromDir)) throw fail(400, 'That folder isn’t there.');
    const want = [...new Set((Array.isArray(names) ? names : []).map(String))];
    if (!want.length) throw fail(400, 'Choose at least one skill to add.');
    for (const n of want) if (!SAFE_NAME.test(n)) throw fail(400, `“${n}” can’t be a skill’s folder name.`);
    const picks = ASSISTANTS.filter(a => (Array.isArray(chosen) ? chosen : []).includes(a));
    const project = scope === 'project' ? validCwd(cwd) : null;
    if (scope === 'project' && !project) throw fail(400, 'Choose the project folder to add it to.');
    const destRoot = project ? path.join(project, '.agents', 'skills') : AGENTS;
    const given = paths && typeof paths === 'object' ? paths : {};
    const pathOf = n => (Object.prototype.hasOwnProperty.call(given, n) ? given[n] : (Object.entries(given).find(([k]) => lower(k) === lower(n)) || [])[1]);
    const found = want.map(n => ({ name: n, src: atPath(path.resolve(fromDir), pathOf(n)) || findInFolder(path.resolve(fromDir), n) }));
    const missingOnes = found.filter(f => !f.src).map(f => f.name);
    if (missingOnes.length) throw fail(400, `Not in that folder: ${missingOnes.join(', ')}.`);

    // Something different with the same name is only swapped out when asked to (it goes to the Trash).
    // In a project only the project's own copy counts: a skill of yours with the same name is left alone.
    const g = project ? null : gather(null);
    const conflicts = [];
    for (const f of found) {
      f.dest = path.join(destRoot, f.name);
      f.hash = treeHash(f.src);
      let rec = null;
      if (project) {
        const cur = F.entryAt(f.dest);
        if (cur) {
          const real = cur.target || f.dest;
          const entries = [{ at: f.dest, real, link: cur.link, copy: false, where: 'project-agents', gives: ['codex', 'cursor'], project: true }];
          // The project's Claude link to it, so a Replace keeps Claude's choice for it too.
          const cl = F.entryAt(spot('claude', f.name, project));
          if (cl && cl.link && cl.target && F.samePath(cl.target, real)) entries.push({ at: cl.at, real, link: true, copy: false, where: 'project-claude', gives: ['claude', 'cursor'], project: true });
          rec = { name: f.name, real, reals: [real], project: true, plugin: null, entries };
        }
      } else rec = g.recs.get(lower(f.name)) || null;
      f.existing = rec && !rec.plugin ? rec : null;
      f.same = !!(f.existing && rec.reals.length === 1 && F.samePath(rec.real, f.dest) && treeHash(rec.real) === f.hash);
      if (f.existing && !f.same) conflicts.push(f.name);
    }
    if (conflicts.length && !replace) throw fail(409, `Already installed, and different: ${conflicts.join(', ')}. Choose Replace to swap ${conflicts.length === 1 ? 'it' : 'them'} (the old copy goes to the Trash).`, 'exists');
    // A Replace (how a pack update works) keeps what was chosen for the old one: each assistant on or off, and its
    // mode. An assistant it wasn't added for is added only when asked for.
    for (const f of found) {
      if (!f.existing || f.same) continue;
      f.keep = build({ recs: new Map([[lower(f.existing.name), f.existing]]), broken: [], pluginPacks: [] }, project).skills[0] || null;
    }

    const tx = newTx();
    const items = [];
    const manifest = loadManifest();
    const packId = packIdOf(source, fromDir);
    const before = clone(manifest.packs.find(p => p.id === packId)) || null;
    const skipped = [];
    try {
      for (const f of found) {
        let trashId = null;
        if (f.existing && !f.same) trashId = removeInternal(f.existing, project).id;
        const pseudo = { name: f.name, real: f.dest, project: !!project, plugin: null, entries: [{ at: f.dest, real: f.dest, gives: project ? ['codex', 'cursor'] : ['codex'], link: false }] };
        const snap = snapshot(pseudo, project);
        // Recorded before the copy, so a copy that fails still puts the old one back from the Trash.
        const item = { name: f.name, dest: f.dest, created: false, trashId, snap };
        items.push(item);
        if (!exists(f.dest)) { copyTree(f.src, f.dest); item.created = true; }
        const st = loadState();
        const keep = f.keep;
        if (keep && keep.mode === 'manual') st.modes[f.name] = 'manual';   // the Trash took it with the old one
        // 'on', 'off' (there, but switched off) or 'none' (not added).
        const wantFor = a => { const was = keep && keep.per[a]; return was === 'on' || was === 'off' ? was : picks.includes(a) ? 'on' : 'none'; };
        for (const a of ASSISTANTS) {
          const want = wantFor(a), on = want === 'on';
          if (a === 'claude') {
            if (want === 'none') continue;
            const at = spot('claude', f.name, project);
            const cur = F.entryAt(at);
            if (!cur || (cur.link && cur.broken)) { if (cur) F.removeLink(at); link(f.dest, at); } else if (!(cur.target && F.samePath(cur.target, f.dest))) throw fail(409, `Something else called “${f.name}” is in Claude’s skills folder.`);
            const value = want === 'off' ? 'off' : keep && keep.claudeOverride === 'name-only' ? 'name-only' : st.modes[f.name] === 'manual' ? 'user-invocable-only' : null;
            for (const file of claudeFilesFor(pseudo, project)) setOverride(file, f.name, value, tx);
          } else if (a === 'codex') {
            // Codex reads the folder by itself, so it's switched off for Codex unless chosen.
            if (on) setCodex(pseudo, null, tx); else if (codexConfigs().length) setCodex(pseudo, false, tx);
          } else {
            if (project) { if (on && a === 'gemini') skipped.push({ name: f.name, assistant: a, why: 'Gemini’s project skills aren’t supported yet.' }); if (!on && a === 'cursor') skipped.push({ name: f.name, assistant: a, why: 'Cursor reads the project’s skills folder by itself.' }); continue; }
            const at = spot(a, f.name);
            if (on) {
              const cur = F.entryAt(at);
              if (!cur || (cur.link && cur.broken)) { if (cur) F.removeLink(at); link(f.dest, at); } else if (!(cur.target && F.samePath(cur.target, f.dest))) throw fail(409, `Something else called “${f.name}” is in ${LABEL[a]}’s skills folder.`);
              delete st.off[a][f.name];
            } else if (want === 'off') st.off[a][f.name] = true;
          }
        }
        saveState();
        // Codex's Manual lives in the skill's own folder, so a fresh copy needs it again.
        if (st.modes[f.name] === 'manual') setYaml(f.dest, false, tx);
      }
      const pack = before ? { ...before } : { id: packId, source: null, skills: [], installedAt: null, pinned: false };
      pack.source = source && typeof source === 'object' ? { kind: source.kind === 'github' ? 'github' : 'folder', owner: source.owner || null, repo: source.repo || null, tag: source.tag || null, commit: source.commit || null, url: source.url || null, path: source.path || (source.kind === 'github' ? null : path.resolve(fromDir)) } : { kind: 'folder', owner: null, repo: null, tag: null, commit: null, url: null, path: path.resolve(fromDir) };
      pack.skills = [...new Set([...(pack.skills || []), ...want])];
      pack.installedAt = new Date(now()).toISOString();
      // Each skill's own version (a pack can be updated one skill at a time). An older record without them gets
      // its pack's version for the skills it had.
      const versions = { ...(before && before.versions && typeof before.versions === 'object' ? before.versions : {}) };
      const was = (before && before.source) || {};
      for (const s of (before && before.skills) || []) if (!versions[s]) versions[s] = { tag: was.tag || null, commit: was.commit || null, at: (before && before.installedAt) || null };
      for (const s of want) versions[s] = { tag: pack.source.tag, commit: pack.source.commit, at: pack.installedAt };
      pack.versions = versions;
      // The pack says the version of its oldest skill still here, so an update check still offers the others'.
      const here = s => want.includes(s) || exists(path.join(destRoot, s)) || !!(g && g.recs.has(lower(s)));
      const oldest = pack.skills.filter(here).filter(s => versions[s])
        .sort((a, b) => String(versions[a].at || '').localeCompare(String(versions[b].at || '')) || (want.includes(a) ? 1 : 0) - (want.includes(b) ? 1 : 0))
        .map(s => versions[s])[0];
      if (oldest) pack.source = { ...pack.source, tag: oldest.tag || null, commit: oldest.commit || null };
      pack.scope = project ? 'project' : 'all';
      if (project) pack.cwd = project;
      // What each new folder holds, so Undo deletes it only while it's still just as it was added.
      for (const it of items) {
        if (it.created) it.hash = treeHash(it.dest);
        if (it.snap.yaml) it.snap.yaml.after = F.readText(it.snap.yaml.file);
      }
      manifest.packs = [...manifest.packs.filter(p => p.id !== packId), pack];
      saveManifest(manifest);
    } catch (err) {
      try { undoInstall({ items, files: tx.files, packId, manifestBefore: before, manifestTouched: false }, { rollback: true }); } catch (e2) { log(`Skills: couldn’t roll back a failed install: ${e2.message}`); }
      throw err;
    }
    touched();
    const undo = pushUndo({ kind: 'install', items, files: tx.files, packId, manifestBefore: before, manifestTouched: true });
    return { installed: want, skipped, packId, undo };
  }

  // rollback: a failed install putting itself back (its folders are certainly its own).
  function undoInstall({ items, files, packId, manifestBefore, manifestTouched }, { rollback = false } = {}) {
    touched();
    // A folder it added is deleted only while it holds just what was added; anything changed since (or put there
    // instead) refuses the whole Undo before anything is touched.
    if (!rollback) {
      for (const it of items) {
        const st = it.created ? F.lstatOrNull(it.dest) : null;
        if (!st || st.isSymbolicLink()) continue;
        if (!it.hash) throw fail(409, `“${it.name}” was added before this app could tell whether it changed since, so Undo won’t delete ${it.dest}. Remove the skill instead.`, 'changed');
        if (treeHash(it.dest) !== it.hash) throw fail(409, `“${it.name}” has changed since it was added (${it.dest}), so Undo won’t delete it. Remove the skill instead if you don’t want it.`, 'changed');
      }
    }
    const skip = revertFiles(files);
    for (const it of [...items].reverse()) {
      restoreSnapshot(it.snap, skip);
      if (it.created && exists(it.dest) && !F.lstatOrNull(it.dest).isSymbolicLink()) fs.rmSync(it.dest, { recursive: true, force: true });
      if (it.trashId) { try { restoreInternal(it.trashId); } catch (err) { log(`Skills: couldn’t restore ${it.name} from the Trash: ${err.message}`); } }
    }
    if (manifestTouched) {
      const m = loadManifest();
      m.packs = m.packs.filter(p => p.id !== packId);
      if (manifestBefore) m.packs.push(manifestBefore);
      saveManifest(m);
    }
  }

  // ---------- Undo ----------

  function undo(id) {
    const list = loadUndos();
    const rec = list.find(u => u.id === id);
    if (!rec) throw fail(404, 'That can’t be undone any more.');
    const files = exactFiles.get(id) || null;
    if (rec.kind === 'change') restoreSnapshot(rec.snap, revertFiles(files));
    else if (rec.kind === 'remove') restoreInternal(rec.trashId);
    else if (rec.kind === 'remove-again') { const { rec: r } = find(rec.name, validCwd(rec.cwd)); removeInternal(r, validCwd(rec.cwd)); } else if (rec.kind === 'install') undoInstall({ ...rec, files });
    // Only once it has worked: a failed Undo can be tried again.
    undos = loadUndos().filter(u => u.id !== id);
    saveUndos();
    exactFiles.delete(id);
    touched();
    return { undone: true, name: rec.name || (rec.items && rec.items.map(i => i.name).join(', ')) || null };
  }

  // ---------- usage, from Claude's transcripts ----------
  // A skill shows in a transcript as a Skill tool call ({"type":"tool_use","name":"Skill","input":{"skill":"x"}}) or
  // as a slash command the user typed (<command-name>/x</command-name>). Transcripts only grow, so each file is
  // read once and afterwards only from where the last read stopped. Codex's logs list every skill's path in each
  // prompt, which says nothing about use, so Codex isn't counted.

  let usageCache = null, usageRun = null, usageAt = 0, usageIdx = null;
  const loadUsage = () => {
    if (!usageCache) { const c = store.loadOwnJson(USAGE, null, log); usageCache = c && c.version === 1 && c.files ? c : { version: 1, files: {} }; }
    return usageCache;
  };
  const saveUsage = () => { try { fs.mkdirSync(DATA, { recursive: true }); store.writeJsonAtomic(USAGE, usageCache, { compact: true }); } catch (err) { log(`Skills: couldn’t save the usage cache: ${err.message}`); } };

  async function transcripts() {
    const cutoff = now() - USAGE_DAYS * DAY, out = [], seen = new Set();
    const walk = async (d, depth) => {
      let ents = [];
      try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (depth < 4) await walk(p, depth + 1); continue; }
        if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
        try { const st = await fsp.stat(p); if (st.mtimeMs >= cutoff) out.push({ file: p, size: st.size, mtimeMs: st.mtimeMs }); } catch { /* gone */ }
      }
    };
    for (const d of claudeAll()) {
      const root = path.join(d, 'projects');
      const k = keyOf(F.realOrNull(root) || root);
      if (seen.has(k)) continue;
      seen.add(k);
      await walk(root, 0);
    }
    return out;
  }

  const MARKERS = ['"name":"Skill"', '<command-name>', '"customTitle"'].map(s => Buffer.from(s));
  const CWD_MARK = Buffer.from('"cwd":"');
  function readLines(buf, rec) {
    const done = new Set();
    const lineAt = idx => { const s = buf.lastIndexOf(10, idx) + 1; let e = buf.indexOf(10, idx); if (e < 0) e = buf.length; return [s, e]; };
    const parse = (s, e) => { try { return JSON.parse(buf.toString('utf8', s, e)); } catch { return null; } };
    if (!rec.cwd) {
      const i = buf.indexOf(CWD_MARK);
      if (i >= 0) { const [s, e] = lineAt(i); const o = parse(s, e); if (o) { rec.cwd = typeof o.cwd === 'string' ? o.cwd : null; rec.sessionId = rec.sessionId || o.sessionId || null; } }
    }
    for (const m of MARKERS) {
      let i = buf.indexOf(m);
      while (i >= 0) {
        const [s, e] = lineAt(i);
        i = buf.indexOf(m, e);   // the next line with this marker
        if (done.has(s)) continue;
        done.add(s);
        const o = parse(s, e);
        if (!o || typeof o !== 'object') continue;
        const at = Date.parse(o.timestamp) || null;
        if (o.type === 'custom-title' && typeof o.customTitle === 'string') { rec.title = o.customTitle.slice(0, 200); continue; }
        if (!rec.sessionId && o.sessionId) rec.sessionId = o.sessionId;
        const content = o.message && o.message.content;
        if (o.type === 'assistant' && Array.isArray(content)) {
          for (const b of content) if (b && b.type === 'tool_use' && b.name === 'Skill' && b.input && typeof b.input.skill === 'string') rec.uses.push([b.input.skill.replace(/^\//, ''), at]);
        } else if (o.type === 'user') {
          const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : '';
          const mm = /<command-name>\/?([^<\s]+)<\/command-name>/.exec(text);
          if (mm) rec.uses.push([mm[1], at]);
        }
      }
    }
  }

  async function readTranscript(file, rec, size) {
    const fh = await fsp.open(file, 'r');
    try {
      let pos = rec.offset, carry = Buffer.alloc(0);
      const CHUNK = 1024 * 1024;
      while (pos < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - pos));
        const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const all = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
        const last = all.lastIndexOf(10);
        if (last < 0) { carry = all; continue; }
        readLines(all.subarray(0, last + 1), rec);
        carry = Buffer.from(all.subarray(last + 1));
        rec.offset = pos - carry.length;
      }
    } finally { await fh.close(); }
  }

  function refreshUsage() {
    if (usageRun) return usageRun;
    usageRun = (async () => {
      const c = loadUsage();
      const list = await transcripts();
      const seen = new Set();
      let changed = 0;
      for (const f of list) {
        seen.add(f.file);
        let rec = c.files[f.file];
        if (rec && rec.size === f.size && rec.mtimeMs === f.mtimeMs) continue;
        if (!rec || f.size < rec.offset) rec = { offset: 0, uses: [], sessionId: null, cwd: null, title: null };
        if (!rec.sessionId && !/[\\/]subagents[\\/]/.test(f.file)) rec.sessionId = path.basename(f.file, '.jsonl');
        try { await readTranscript(f.file, rec, f.size); } catch (err) { log(`Skills: couldn’t read ${f.file}: ${err.message}`); continue; }
        rec.size = f.size; rec.mtimeMs = f.mtimeMs;
        c.files[f.file] = rec;
        if (++changed % 200 === 0) saveUsage();
      }
      const cutoff = now() - USAGE_DAYS * DAY;
      for (const k of Object.keys(c.files)) {
        if (!seen.has(k)) { delete c.files[k]; continue; }
        c.files[k].uses = c.files[k].uses.filter(u => u[1] && u[1] >= cutoff);
      }
      saveUsage();
      usageIdx = null;
      usageAt = now();
    })().catch(err => log(`Skills: usage count failed: ${err.message}`)).finally(() => { usageRun = null; });
    return usageRun;
  }
  const kickUsage = () => { if (!usageRun && now() - usageAt > 60 * 1000) refreshUsage(); };

  function usageIndex() {
    if (usageIdx) return usageIdx;
    const c = loadUsage();
    const idx = new Map(), titles = new Map();
    for (const r of Object.values(c.files)) if (r.title && r.sessionId) titles.set(r.sessionId, r.title);
    const today = new Date(now()); today.setHours(0, 0, 0, 0);
    const end = today.getTime() + DAY;
    for (const r of Object.values(c.files)) {
      for (const [skill, at] of r.uses) {
        if (!at) continue;
        const ago = Math.floor((end - at) / DAY);
        if (ago < 0 || ago >= USAGE_DAYS) continue;
        const k = lower(skill);
        const u = idx.get(k) || { days: new Array(USAGE_DAYS).fill(0), total: 0, last: [], week: 0, weekChats: new Set() };
        u.days[USAGE_DAYS - 1 - ago]++;
        u.total++;
        if (ago < 7) { u.week++; if (r.sessionId) u.weekChats.add(r.sessionId); }
        u.last.push({ sessionId: r.sessionId || null, cwd: r.cwd || null, title: titles.get(r.sessionId) || r.title || null, at });
        idx.set(k, u);
      }
    }
    for (const u of idx.values()) {
      u.last.sort((a, b) => b.at - a.at);
      const seen = new Set();
      u.last = u.last.filter(x => { const k = x.sessionId || x.at; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
    }
    usageIdx = idx;
    return idx;
  }
  function usageFor(name) {
    const u = usageIndex().get(lower(name));
    return { days: u ? u.days : new Array(USAGE_DAYS).fill(0), total: u ? u.total : 0, last: u ? u.last : [] };
  }
  // Pin a pack added here: update checks leave it at the version it has (lib/skill-sources.js skips pinned packs).
  function setPinned(packId, on) {
    const m = loadManifest(), p = m.packs.find(x => x.id === packId);
    if (!p) throw fail(404, 'Only packs added in this app can be pinned.');
    p.pinned = !!on; saveManifest(m);
    return { id: p.id, pinned: p.pinned };
  }
  // This week's uses of the skills in the list (a transcript's /model or /compact isn't a skill).
  function weekUsage(names) {
    let uses = 0; const chats = new Set();
    for (const n of names) { const u = usageIndex().get(lower(n)); if (!u) continue; uses += u.week; for (const c of u.weekChats) chats.add(c); }
    return { uses, chats: chats.size };
  }

  return {
    list, detail, setEnabled, setMode, fix, undo, remove, restore, emptyTrash, trashList, install, setPinned,
    refreshUsage, usageFor, ready,
    paths: { agents: AGENTS, gemini: GEMINI, cursor: CURSOR, data: DATA, manifest: MANIFEST, trash: TRASH, claudeSkills, codexSkills, codexConfigs, claudeSettingsFiles },
  };
}

module.exports = { createSkills, scanFolder, estimateTokens, ASSISTANTS, MODE_SUPPORT, ...F };
