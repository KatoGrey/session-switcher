'use strict';
const { CURSOR_MODEL_ID } = require('./shared');
// Race: Claude and Codex take the same task, each in its own copy of the project (a git worktree made
// from a snapshot of the project, uncommitted changes included). You compare, and keep one: its changes
// are applied to your project and both copies go. No branches are made; your own folder isn't touched
// until you keep one.

const fs = require('fs');
require('./electron-node');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const snaps = require('./snapshots');

// A folder by its real name. The same folder can have two (on a Mac /var is /private/var; Windows
// has short 8.3 names like RUNNER~1), and git and Codex report the real one.
const realOf = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const RACE_ROOT = path.join(realOf(os.tmpdir()), 'ss-race');
const RACE_ROOTS = [...new Set([RACE_ROOT, path.join(os.tmpdir(), 'ss-race')].map(r => (r + path.sep).toLowerCase()))];

function git(cwd, args, { input, maxBuffer = 256 << 20 } = {}) {
  return new Promise(resolve => {
    const child = execFile('git', ['-C', cwd, ...args], { timeout: 120000, windowsHide: true, maxBuffer, encoding: 'buffer' }, (err, out, errOut) => resolve({ ok: !err, out: out || Buffer.alloc(0), err: String(errOut || (err && err.message) || '') }));
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input); }
  });
}
const text = r => r.out.toString('utf8').trim();
const isRaceDir = p => !!p && RACE_ROOTS.some(r => path.resolve(p).toLowerCase().startsWith(r));

// Makes the two copies. cwd: the project's folder (it may be inside a bigger repository).
async function makeRace(cwd, who = ['claude', 'codex']) {
  const top = await snaps.topOf(cwd);
  if (!top) throw Object.assign(new Error('A race needs a git project: its two copies are git worktrees.'), { status: 400 });
  // Where the project sits in the repository, by real names on both sides (else it could point outside).
  let rel = path.relative(realOf(top), realOf(cwd));
  if (rel.startsWith('..') || path.isAbsolute(rel)) rel = '';
  const baseTree = await snaps.snapshot(top);
  const head = text(await git(top, ['rev-parse', '--verify', '--quiet', 'HEAD']));
  // (It works on a PC where git hasn't been told who you are: this commit is the app's own, and never leaves.)
  const c = await git(top, ['-c', 'user.name=Session Switcher', '-c', 'user.email=session-switcher@localhost', 'commit-tree', baseTree, ...(head ? ['-p', head] : []), '-m', 'Session Switcher race: the starting point'], { input: '' });
  if (!c.ok) throw new Error(`git couldn’t record the starting point: ${c.err.trim()}`);
  const base = text(c);
  const id = crypto.randomBytes(5).toString('hex');
  const dir = path.join(RACE_ROOT, `${path.basename(top).replace(/[^\w.-]+/g, '-').slice(0, 30)}-${id}`);
  fs.mkdirSync(dir, { recursive: true });
  const copies = {};
  for (const w of who) {
    const p = path.join(dir, w);
    const r = await git(top, ['worktree', 'add', '--detach', p, base]);
    if (!r.ok) { await dropRace({ top, dir, copies }); throw new Error(`git couldn’t make a copy for ${w}: ${r.err.trim()}`); }
    copies[w] = { path: p, cwd: rel ? path.join(p, rel) : p };
  }
  return { id, top, rel, base, baseTree, dir, copies };
}

// What one side's chat opens with: its own copy, the account for Claude, and the model and effort picked for that
// side in the race dialog. Nothing picked: it starts as it did last time. An effort belongs to a model, so it's
// left out without one, and Gemini has none (its effort is in its model's name). run: { claude: { model, effort },
// codex: { … }, … }.
const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
function racerOpen(race, who, { account = null, run = null } = {}) {
  const want = (run && typeof run === 'object' && run[who]) || {};
  const model = typeof want.model === 'string' && (who === 'cursor' ? CURSOR_MODEL_ID : /^[\w.:\[\]-]{1,80}$/).test(want.model) ? want.model : null;
  const effort = model && !['cursor', 'gemini'].includes(who) && EFFORTS.includes(want.effort) ? want.effort : null;
  return { account: who === 'claude' ? account : who === 'cursor' && /^cursor(?:-[a-z0-9]{1,32})?$/.test(want.account) ? want.account : null, cwd: race.copies[who].cwd, mode: 'new', provider: who, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

// What each copy changed: [{ path, status, add, del }], and its snapshot.
async function copyChanges(race, who) {
  const copy = race && race.copies && race.copies[who];
  if (!copy || !fs.existsSync(copy.path)) throw new Error(`The race copy for ${who} is no longer on disk.`);
  const tree = await snaps.snapshot(copy.path);
  return { tree, files: await snaps.changes(copy.path, race.baseTree, tree) };
}
async function copyDiff(race, who, file) {
  const copy = race && race.copies && race.copies[who];
  if (!copy || !fs.existsSync(copy.path)) throw new Error(`The race copy for ${who} is no longer on disk.`);
  const tree = await snaps.snapshot(copy.path);
  return snaps.diff(copy.path, race.baseTree, tree, file);
}

// Applies one copy's changes to the project, all or nothing. If the project changed since the race
// began, it stops; with force it tries anyway, and if anything clashes nothing is applied.
async function keepCopy(race, who, { force = false } = {}) {
  const now = await snaps.snapshot(race.top);
  if (now !== race.baseTree && !force) return { applied: false, why: 'changed' };
  const { tree, files } = await copyChanges(race, who);
  if (!files.length) return { applied: true, files: [] };
  const patch = await git(race.copies[who].path, ['diff', '--binary', '--no-renames', '--full-index', race.baseTree, tree]);
  if (!patch.ok) throw new Error(`git couldn’t read the changes: ${patch.err.trim()}`);
  const r = await git(race.top, ['apply', '--binary', '--whitespace=nowarn', '-'], { input: patch.out });
  return r.ok ? { applied: true, files } : { applied: false, why: 'conflict', detail: r.err.trim().split(/\r?\n/).slice(-6).join('\n'), files };
}

// Split the work: each did its own part, and both come in together, all or nothing. If both touched
// the same file it stops before changing anything and says which (you pick, or keep one).
async function keepBoth(race, { force = false } = {}) {
  const now = await snaps.snapshot(race.top);
  if (now !== race.baseTree && !force) return { applied: false, why: 'changed' };
  const parts = [];
  for (const who of Object.keys(race.copies)) {
    const { tree, files } = await copyChanges(race, who);
    if (!files.length) continue;
    const patch = await git(race.copies[who].path, ['diff', '--binary', '--no-renames', '--full-index', race.baseTree, tree]);
    if (!patch.ok) throw new Error(`git couldn’t read the changes: ${patch.err.trim()}`);
    parts.push({ who, files, patch: patch.out });
  }
  const files = parts.flatMap(p => p.files.map(f => ({ ...f, by: p.who })));
  const seen = new Map(), clash = [];
  for (const f of files) { const k = f.path.toLowerCase(); if (seen.has(k) && seen.get(k) !== f.by && !clash.includes(f.path)) clash.push(f.path); seen.set(k, f.by); }
  if (clash.length) return { applied: false, why: 'overlap', clash, files };
  if (!parts.length) return { applied: true, files: [] };
  const r = await git(race.top, ['apply', '--binary', '--whitespace=nowarn', '-'], { input: Buffer.concat(parts.map(p => p.patch)) });
  return r.ok ? { applied: true, files } : { applied: false, why: 'conflict', detail: r.err.trim().split(/\r?\n/).slice(-6).join('\n'), files };
}

// File by file: the files you picked from each copy come in together, all or nothing. picks:
// { claude: [paths], codex: [paths] }; a file can come from one copy only.
async function keepFiles(race, picks, { force = false } = {}) {
  const now = await snaps.snapshot(race.top);
  if (now !== race.baseTree && !force) return { applied: false, why: 'changed' };
  const seen = new Map(), clash = [];
  for (const [who, list] of Object.entries(picks || {})) for (const p of list || []) { const k = String(p).toLowerCase(); if (seen.has(k) && seen.get(k) !== who) clash.push(p); seen.set(k, who); }
  if (clash.length) return { applied: false, why: 'overlap', clash };
  const parts = [], files = [];
  for (const who of Object.keys(race.copies)) {
    const want = (picks && picks[who]) || [];
    if (!want.length) continue;
    const wantSet = new Set(want.map(p => String(p).toLowerCase()));
    const { tree, files: changed } = await copyChanges(race, who);
    const mine = changed.filter(x => wantSet.has(x.path.toLowerCase()));
    if (!mine.length) continue;
    const patch = await git(race.copies[who].path, ['diff', '--binary', '--no-renames', '--full-index', race.baseTree, tree, '--', ...mine.map(x => x.path)]);
    if (!patch.ok) throw new Error(`git couldn’t read the changes: ${patch.err.trim()}`);
    parts.push(patch.out);
    files.push(...mine.map(x => ({ ...x, by: who })));
  }
  if (!parts.length) return { applied: false, why: 'none' };
  const r = await git(race.top, ['apply', '--binary', '--whitespace=nowarn', '-'], { input: Buffer.concat(parts) });
  return r.ok ? { applied: true, files } : { applied: false, why: 'conflict', detail: r.err.trim().split(/\r?\n/).slice(-6).join('\n'), files };
}

// Both copies' changes as one text, for a judge to compare (each cut to a size it can read).
async function bothDiffs(race, max = 40000) {
  const out = {};
  for (const who of Object.keys(race.copies)) {
    const { tree } = await copyChanges(race, who);
    const d = await git(race.copies[who].path, ['diff', '--no-renames', '--stat', '--patch', race.baseTree, tree]);
    const t = d.ok ? d.out.toString('utf8') : '';
    out[who] = t.length > max ? `${t.slice(0, max)}\n… (cut here; ${t.length - max} more characters)` : t;
  }
  return out;
}

// Removes both copies (and git's record of them).
async function dropRace(race) {
  for (const c of Object.values(race.copies || {})) await git(race.top, ['worktree', 'remove', '--force', c.path]);
  await git(race.top, ['worktree', 'prune']);
  try { fs.rmSync(race.dir, { recursive: true, force: true }); } catch { /* a file still open: it goes with the temp folder */ }
}

module.exports = { makeRace, racerOpen, copyChanges, copyDiff, keepCopy, keepBoth, keepFiles, bothDiffs, dropRace, isRaceDir, RACE_ROOT };
