'use strict';
// Where skills come from: finding them (skills.sh and GitHub together), the scanners' word on them
// (skills.sh's audit), our curated Picks and Kits, and fetching a pack for review: its latest release,
// pinned to a commit (never `main`), downloaded as GitHub's tarball into a review folder, opened by our own
// tar.gz reader (lib/targz.js), and read for the skills in it. From that comes the review sheet: which
// skills we suggest ticking and why not the others, the scanners' results in plain words, the tools the
// skills need, and what they add to every chat. Later, the same reading compares an installed pack with
// its newest release, for Updates.
//
// Nothing here installs anything: lib/skills.js copies and links the skills chosen from a review folder
// (it finds one with reviewDir below). Every answer from the network is kept for 12 hours under
// <dataDir>/skills/cache, and when GitHub's limit is reached (about 10 searches a minute without a
// sign-in) the last answer kept is shown with a hint to sign in.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const targz = require('./targz');

const HOUR = 3600e3, DAY = 24 * HOUR;
const TTL = 12 * HOUR;                 // network answers are kept this long
const REVIEW_KEEP = DAY;               // review folders are cleared after this
const GITHUB_API = 'https://api.github.com';
const SKILLS_SH = 'https://skills.sh';
const AUDIT_URL = 'https://www.skills.sh/tele/audit';
const PICKS_URL = 'https://raw.githubusercontent.com/KatoGrey/session-switcher/main/lib/skill-picks.json';
const BUNDLED_PICKS = path.join(__dirname, 'skill-picks.json');
const PICKS_SCHEMA = 1;
const UA = 'session-switcher-skills';
const LIMIT_HINT = 'Sign in to GitHub in Connections for more searches.';
const LIMITS = { ...targz.LIMITS, download: 300 * 1024 * 1024 };

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/i;
const SHORT_SHA = /^[0-9a-f]{7,39}$/i;
const NAME = /^[A-Za-z0-9][\w.-]{0,99}$/;
const REVIEW_ID = /^[0-9a-z]{1,12}-[0-9a-f]{8}$/;

const bad = (status, message) => Object.assign(new Error(message), { status });
const slugOk = (owner, repo) => typeof owner === 'string' && typeof repo === 'string' && OWNER.test(owner) && REPO.test(repo) && repo !== '.' && repo !== '..';
function checkSlug(owner, repo) { if (!slugOk(owner, repo)) throw bad(400, 'That isn’t a GitHub owner/repo.'); }
const lower = s => String(s || '').toLowerCase();
const oneLine = (s, n = 400) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const clip = (s, n) => { const t = String(s || '').replace(/\r\n/g, '\n').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const tokensOf = text => Math.ceil(String(text || '').length / 4);
const day = ms => new Date(ms).toISOString().slice(0, 10);
const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');
const posixJoin = (a, b) => (a ? `${a}/${b}` : b);

// ---------- links people paste ----------

// "owner/repo", https://github.com/owner/repo, …/tree/<ref>/<path>, …/blob/<ref>/<path>/SKILL.md or
// …/releases/tag/<tag>. The ref is a hint: a tag pins it, a branch doesn't (the latest release is used).
function parseSource(input) {
  let s = String(input || '').trim();
  if (/^(www\.)?github\.com\//i.test(s)) s = `https://${s}`;
  const short = /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(s);
  if (short && !s.includes(':')) { checkSlug(short[1], short[2]); return { owner: short[1], repo: short[2], ref: null, path: null }; }
  let u;
  try { u = new URL(s); } catch { throw bad(400, 'Paste a GitHub link, like https://github.com/owner/repo.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad(400, 'Paste a GitHub link, like https://github.com/owner/repo.');
  if (!/^(www\.)?github\.com$/i.test(u.hostname)) throw bad(400, 'Only GitHub links can be added for now.');
  let parts;
  try { parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { throw bad(400, 'That link doesn’t look right.'); }
  if (parts.length < 2) throw bad(400, 'That link needs an owner and a repo, like https://github.com/owner/repo.');
  const owner = parts[0], repo = parts[1].replace(/\.git$/i, '');
  checkSlug(owner, repo);
  let ref = null, sub = null;
  if ((parts[2] === 'tree' || parts[2] === 'blob') && parts[3]) {
    ref = parts[3];
    let rest = parts.slice(4);
    if (parts[2] === 'blob' && rest.length && /^SKILL\.md$/i.test(rest[rest.length - 1])) rest = rest.slice(0, -1);
    sub = rest.join('/') || null;
  } else if (parts[2] === 'releases' && parts[3] === 'tag' && parts[4]) ref = parts[4];
  if (sub && sub.split('/').some(p => p === '..' || p === '.')) throw bad(400, 'That link doesn’t look right.');
  return { owner, repo, ref, path: sub };
}

// ---------- reading a SKILL.md ----------

// The YAML skills use at the top of SKILL.md: "key: value", quoted values, | and > blocks, plain values that
// carry on to indented lines, [a, b] lists, and one level of nested keys or "- item" lists (enough for
// `metadata: { internal: true }` and to see that `hooks:` is there).
function parseFrontmatter(text) {
  const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text || ''));
  if (!m) return { fields: {}, body: String(text || '') };
  const scalar = raw => {
    const v = raw.trim();
    if (/^"(.*)"$/.test(v)) return v.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n');
    if (/^'(.*)'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
    if (/^\[(.*)\]$/.test(v)) return v.slice(1, -1).split(',').map(x => scalar(x)).filter(x => x !== '');
    if (v === 'true') return true;
    if (v === 'false') return false;
    return v;
  };
  const lines = m[1].split(/\r?\n/), fields = {};
  const indented = l => /^[ \t]+\S/.test(l) || !l.trim();
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w.-]*):(?:[ \t]+(.*))?$/.exec(lines[i]);
    if (!kv) continue;
    const raw = (kv[2] || '').trim();
    let v;
    if (/^[|>][-+]?$/.test(raw)) {
      const block = [];
      while (i + 1 < lines.length && indented(lines[i + 1])) block.push(lines[++i].trim());
      v = raw[0] === '|' ? block.join('\n').trim() : block.join(' ').replace(/\s+/g, ' ').trim();
    } else if (!raw) {
      const kids = [];
      while (i + 1 < lines.length && indented(lines[i + 1])) kids.push(lines[++i]);
      const filled = kids.filter(l => l.trim());
      if (filled.length && filled.every(l => /^\s*-(\s|$)/.test(l))) v = filled.map(l => scalar(l.replace(/^\s*-\s*/, '')));
      else {
        v = {};
        for (const k of kids) { const m2 = /^\s+([A-Za-z_][\w.-]*):(?:[ \t]+(.*))?$/.exec(k); if (m2) v[m2[1]] = m2[2] ? scalar(m2[2]) : true; }
      }
    } else {
      let text = raw;
      if (!/^["'[]/.test(raw)) while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1]) && !/^\s+[A-Za-z_][\w.-]*:\s/.test(lines[i + 1])) text += ` ${lines[++i].trim()}`;
      v = scalar(text);
    }
    fields[kv[1]] = v;
  }
  return { fields, body: String(text).slice(m[0].length) };
}
const isInternal = meta => !!meta && typeof meta === 'object' && (meta.internal === true || meta.internal === 'true' || meta.internal === '1');

// Words in a description that make a skill run in every chat rather than when a task calls for it.
const ALWAYS_ON = [
  /\bMUST\b/,
  /\bbefore (?:any|every|each) (?:response|reply|answer|message|task|creative work)/i,
  /\b(?:starting|start of|beginning of) (?:any|every|each) (?:conversation|chat|session)/i,
  /\b1% chance\b/i,
  /\balways (?:use|invoke|load|run|apply) (?:this|it)\b/i,
];
function alwaysOnWords(description) {
  const d = String(description || '');
  for (const re of ALWAYS_ON) {
    const m = re.exec(d);
    if (!m) continue;
    const from = Math.max(0, d.lastIndexOf(' ', Math.max(0, m.index - 25)));
    const to = Math.min(d.length, (d.indexOf(' ', m.index + m[0].length + 25) + 1 || d.length + 1) - 1);
    return `${from > 0 ? '…' : ''}${d.slice(from, to).trim()}${to < d.length ? '…' : ''}`;
  }
  return null;
}

// ---------- which folders in a pack are its skills ----------

// The same order the Skills CLI (npx skills) looks in: a SKILL.md at the top means the repo is one skill;
// else the skills/ folder (and its .curated/.experimental/.system), folders the repo names in
// skills.sh.json or its plugin manifest; only when none of those has any, the agent folders a project
// keeps its own skills in (.claude/skills and the like), which in a repo that also publishes skills are
// its contributors' tools; and last, any SKILL.md not too deep. Skills marked `metadata.internal` are left
// out. A pack whose only skills are a project's own, next to its CLAUDE.md and settings, is a project
// template (Game Studios): it works only as a project.
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '__pycache__']);
const CONTAINERS = ['skills', 'skills/.curated', 'skills/.experimental', 'skills/.system'];
const PROJECT_DIRS = ['.claude/skills', '.agents/skills', '.codex/skills', '.cursor/skills', '.gemini/skills', '.github/skills', '.opencode/skills'];
const PLAN_TEXTS = new Set(['skills.sh.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', '.claude/settings.json', 'hooks/hooks.json']);
const META_FILE = /^(readme|license|licence|changelog|claude|agents|gemini|security|notice)(\.[\w.-]+)?$/i;
const isMeta = rel => (!rel.includes('/') && (META_FILE.test(rel) || rel === 'package.json' || rel === 'project.yaml' || PLAN_TEXTS.has(rel))) || rel.startsWith('.claude-plugin/') || rel.startsWith('hooks/') || PLAN_TEXTS.has(rel);
const jsonOf = t => { try { return JSON.parse(t); } catch { return null; } };
const cleanDir = p => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

function declaredDirs(texts) {
  const out = [];
  const add = v => { for (const p of [].concat(v || [])) if (typeof p === 'string') { const d = cleanDir(p); if (d && !d.split('/').includes('..')) out.push(d); } };
  const sh = jsonOf(texts['skills.sh.json']);
  if (sh) add(sh.paths);
  const plugin = jsonOf(texts['.claude-plugin/plugin.json']);
  if (plugin) add(plugin.skills);
  const market = jsonOf(texts['.claude-plugin/marketplace.json']);
  for (const pl of (market && Array.isArray(market.plugins) ? market.plugins : [])) {
    const base = typeof pl.source === 'string' ? cleanDir(pl.source) : '';
    for (const s of [].concat(pl.skills || [])) if (typeof s === 'string') add(base && !s.startsWith('./') ? posixJoin(base, s) : posixJoin(base, cleanDir(s)));
  }
  return out;
}

function planPack(entries, texts = {}) {
  const files = new Set(entries.filter(e => e.kind !== 'dir').map(e => e.rel));
  const all = [...files];
  const skillDirs = all.filter(f => f === 'SKILL.md' || f.endsWith('/SKILL.md')).map(f => (f === 'SKILL.md' ? '' : f.slice(0, -'/SKILL.md'.length)));
  const isSkill = new Set(skillDirs);
  const internal = d => { const t = texts[d ? `${d}/SKILL.md` : 'SKILL.md']; return t != null && isInternal(parseFrontmatter(t).fields.metadata); };
  // Below a container, at most maxDepth folders down, with no skill folder in between (a skill's own
  // examples aren't skills) and nothing in node_modules and the like.
  const under = (c, d, maxDepth) => {
    if (!d.startsWith(`${c}/`)) return false;
    const rest = d.slice(c.length + 1).split('/');
    if (rest.length > maxDepth || rest.some(p => SKIP_DIRS.has(p))) return false;
    for (let i = 1; i < rest.length; i++) if (isSkill.has(`${c}/${rest.slice(0, i).join('/')}`)) return false;
    return true;
  };
  const ancestorIsSkill = d => { const p = d.split('/'); for (let i = 1; i < p.length; i++) if (isSkill.has(p.slice(0, i).join('/'))) return true; return false; };
  const keepPublic = list => [...new Set(list)].filter(d => !internal(d));
  let kind = 'none', chosen = [];
  if (isSkill.has('') && !internal('')) { kind = 'single'; chosen = ['']; }
  if (!chosen.length) {
    const containers = [...CONTAINERS.map(c => [c, 3]), ...declaredDirs(texts).map(c => [c, 1])];
    chosen = keepPublic([...containers.filter(([c]) => isSkill.has(c)).map(([c]) => c), ...skillDirs.filter(d => containers.some(([c, depth]) => under(c, d, depth)))]);
    if (chosen.length) kind = 'published';
  }
  if (!chosen.length) { chosen = keepPublic(skillDirs.filter(d => PROJECT_DIRS.some(c => under(c, d, 1)))); if (chosen.length) kind = 'project'; }
  if (!chosen.length) { chosen = keepPublic(skillDirs.filter(d => d && d.split('/').length <= 6 && !d.split('/').some(p => SKIP_DIRS.has(p)) && !ancestorIsSkill(d))); if (chosen.length) kind = 'found'; }
  chosen.sort();
  const anyUnder = p => all.some(f => f.startsWith(p));
  const template = kind === 'project' && (files.has('CLAUDE.md') || files.has('AGENTS.md') || files.has('project.yaml'))
    && (files.has('.claude/settings.json') || anyUnder('.claude/agents/') || anyUnder('.claude/hooks/'));
  const plugin = jsonOf(texts['.claude-plugin/plugin.json']);
  const packHooks = files.has('hooks/hooks.json') || files.has('.claude-plugin/hooks.json') || !!(plugin && plugin.hooks)
    || (template && /"hooks"\s*:/.test(texts['.claude/settings.json'] || ''));
  const keep = template || kind === 'single' ? () => true : rel => isMeta(rel) || chosen.some(d => rel.startsWith(`${d}/`));
  return { kind, skillDirs: chosen, template, packHooks, keep };
}

// ---------- one skill's folder ----------

const SCRIPT_EXT = /\.(sh|bash|zsh|fish|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|mts|cts|rb|pl|php|lua)$/i;
const DOC_EXT = /\.(md|markdown|txt|json|ya?ml|toml|png|jpe?g|gif|webp|svg|csv)$/i;
const isScript = rel => SCRIPT_EXT.test(rel) || (/^(scripts|bin)\//.test(rel) && !DOC_EXT.test(rel));
function listFiles(dir, max = 2000) {
  const out = [];
  const walk = (d, rel, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const e of ents) {
      if (out.length >= max) return;
      const r = posixJoin(rel, e.name);
      if (e.isDirectory()) { if (depth < 12 && !SKIP_DIRS.has(e.name) && e.name !== '.github') walk(path.join(d, e.name), r, depth + 1); } else if (e.isFile()) out.push(r);
    }
  };
  walk(dir, '', 0);
  return out;
}
const readText = (file, max = 512 * 1024) => {
  try { const st = fs.statSync(file); if (!st.isFile() || st.size > max) return ''; return fs.readFileSync(file, 'utf8'); } catch { return ''; }
};

function readSkill(packDir, rel, fallbackName) {
  const dir = rel ? path.join(packDir, ...rel.split('/')) : packDir;
  const text = readText(path.join(dir, 'SKILL.md'), 4 * 1024 * 1024);
  const { fields, body } = parseFrontmatter(text);
  const named = typeof fields.name === 'string' && NAME.test(fields.name.trim()) ? fields.name.trim() : null;
  const name = named || (NAME.test(path.basename(dir)) ? path.basename(dir) : null) || (rel ? null : fallbackName);
  if (!name) return null;
  const description = oneLine(typeof fields.description === 'string' ? fields.description : '', 4000);
  const files = listFiles(dir);
  const scripts = files.filter(isScript);
  const words = alwaysOnWords(description);
  return {
    name, path: rel || '.', dir, description, frontmatter: fields,
    alwaysOn: !!words, alwaysOnWords: words,
    hooks: !!fields.hooks || files.some(f => f === 'hooks.json' || f.startsWith('hooks/')),
    hasScripts: scripts.length > 0, scripts: scripts.slice(0, 100),
    files: files.slice(0, 200), fileCount: files.length,
    manualOnly: fields['disable-model-invocation'] === true,
    tokens: { always: tokensOf(`${name}: ${description}`) + 4, whenRun: tokensOf(body) },
  };
}
function readSkills(packDir, dirs, repo) {
  const seen = new Set(), out = [];
  for (const d of dirs) {
    const s = readSkill(packDir, d, repo);
    if (!s || seen.has(lower(s.name))) continue;
    seen.add(lower(s.name));
    out.push(s);
  }
  return out;
}

// ---------- what a skill needs and whom it talks to ----------

const TOOLS = [
  { tool: 'ffmpeg', label: 'FFmpeg', re: /\bff(?:mpeg|probe)\b/, bins: ['ffmpeg'], win: 'winget install --id Gyan.FFmpeg -e', mac: 'brew install ffmpeg' },
  { tool: 'bun', label: 'Bun', re: /\bbunx?\s+\S/, bins: ['bun'], win: 'winget install --id Oven-sh.Bun -e', mac: 'brew install oven-sh/bun/bun' },
  { tool: 'yt-dlp', label: 'yt-dlp', re: /\byt-dlp\b/, bins: ['yt-dlp'], win: 'winget install --id yt-dlp.yt-dlp -e', mac: 'brew install yt-dlp' },
  { tool: 'cwebp', label: 'WebP tools (cwebp)', re: /\bcwebp\b/, bins: ['cwebp'], win: 'winget install --id Google.Libwebp -e', mac: 'brew install webp' },
  { tool: 'python', label: 'Python', re: /\b(?:python3?|pip3?|uvx?)\s+\S/, ext: /\.py$/i, bins: ['python', 'python3'], win: 'winget install --id Python.Python.3.13 -e', mac: 'brew install python' },
  { tool: 'node', label: 'Node.js', re: /\b(?:node|npx|npm|pnpm)\s+\S/, ext: /\.(m|c)?js$/i, bins: ['node'], win: 'winget install --id OpenJS.NodeJS.LTS -e', mac: 'brew install node' },
  { tool: 'deno', label: 'Deno', re: /\bdeno\s+(?:run|task|install)\b/, bins: ['deno'], win: 'winget install --id DenoLand.Deno -e', mac: 'brew install deno' },
  { tool: 'imagemagick', label: 'ImageMagick', re: /\bmagick\s+\S/, bins: ['magick'], win: 'winget install --id ImageMagick.ImageMagick -e', mac: 'brew install imagemagick' },
  { tool: 'git', label: 'Git', re: /\bgit\s+(?:clone|checkout|commit|diff|log|status|push|pull)\b/, bins: ['git'], win: 'winget install --id Git.Git -e', mac: 'brew install git' },
  { tool: 'gh', label: 'GitHub CLI', re: /\bgh\s+(?:pr|issue|api|repo|auth|release|run)\b/, bins: ['gh'], win: 'winget install --id GitHub.cli -e', mac: 'brew install gh' },
  { tool: 'jq', label: 'jq', re: /\|\s*jq\b|\bjq\s+-/, bins: ['jq'], win: 'winget install --id jqlang.jq -e', mac: 'brew install jq' },
  { tool: 'docker', label: 'Docker', re: /\bdocker\s+(?:run|compose|build|pull)\b/, bins: ['docker'], win: 'winget install --id Docker.DockerDesktop -e', mac: 'brew install --cask docker' },
];
// What the model is shown to run: a Markdown file's code blocks and `inline code` (prose mentions of
// "node" or "git" aren't needs).
const codeOf = md => { const out = []; const t = String(md || ''); for (const m of t.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) out.push(m[1]); for (const m of t.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)) out.push(m[1]); return out.join('\n'); };
function skillTexts(skill, { scriptsOnly = false } = {}) {
  const out = [];
  for (const f of skill.files || []) {
    const abs = path.join(skill.dir, ...f.split('/'));
    if (isScript(f)) out.push({ file: f, script: true, text: readText(abs) });
    else if (!scriptsOnly && /\.md$/i.test(f)) out.push({ file: f, script: false, text: codeOf(readText(abs)) });
  }
  return out;
}
function onPath(bin, env = process.env) {
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  for (const d of dirs) for (const e of exts) { try { if (fs.statSync(path.join(d, bin + e)).isFile()) return true; } catch { /* not here */ } }
  return false;
}
function toolsNeeded(skills, which = onPath) {
  const found = new Map();
  for (const s of skills) {
    for (const { file, text } of skillTexts(s)) {
      for (const t of TOOLS) {
        if (!(t.re.test(text) || (t.ext && t.ext.test(file)))) continue;
        if (!found.has(t.tool)) found.set(t.tool, { tool: t.tool, label: t.label, install: { win: t.win, mac: t.mac }, skills: [] });
        const f = found.get(t.tool);
        if (!f.skills.includes(s.name)) f.skills.push(s.name);
      }
    }
  }
  return [...found.values()].map(f => ({ ...f, found: TOOLS.find(t => t.tool === f.tool).bins.some(b => { try { return !!which(b); } catch { return false; } }) }));
}
const HOST = /\b(?:https?|wss?):\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)/gi;
const QUIET_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|(?:[\w-]+\.)*example\.(?:com|org|net))$/i;
function hostsOf(skill) {
  const out = new Set();
  for (const { text } of skillTexts(skill)) for (const m of text.matchAll(HOST)) { const h = m[1].toLowerCase(); if (!QUIET_HOST.test(h)) out.add(h); }
  return [...out].sort();
}

// ---------- the scanners, in plain words ----------

const RANK = { safe: 0, low: 1, medium: 2, high: 3, critical: 4 };
const SCANNERS = { ath: 'Gen Agent Trust Hub', socket: 'Socket', snyk: 'Snyk' };
const RISK_WORDS = { safe: 'found nothing to worry about', low: 'found only minor things', medium: 'found things worth a look', high: 'found serious problems', critical: 'found critical problems' };
const cleanScan = r => (r && typeof r === 'object' && typeof r.risk === 'string' && r.risk in RANK
  ? { risk: r.risk, ...(typeof r.alerts === 'number' ? { alerts: r.alerts } : {}), ...(typeof r.score === 'number' ? { score: r.score } : {}), analyzedAt: r.analyzedAt || null }
  : null);
function scannerLine(key, r) {
  const who = SCANNERS[key];
  if (!r) return `${who} hasn’t checked it.`;
  const score = typeof r.score === 'number' ? `, score ${r.score} of 100` : '';
  if (r.alerts === 0 && RANK[r.risk] >= 2) return `${who} rates it ${r.risk}${score}, but raised no alerts, so there’s no specific problem to point at.`;
  const alerts = typeof r.alerts === 'number' ? `${r.alerts} alert${r.alerts === 1 ? '' : 's'}` : '';
  const extra = [alerts, score.replace(/^, /, '')].filter(Boolean).join(', ');
  return `${who} ${RISK_WORDS[r.risk]}${extra ? ` (${extra})` : ''}.`;
}
// One line per scanner, and a summary that doesn't cry wolf: a high rating with no alerts behind it
// (Socket's way) counts as unclear, not as a finding, and one scanner alone against the others is
// "check what it found", not "dangerous".
function plainAudit(row = {}) {
  const keys = ['ath', 'socket', 'snyk'];
  const scans = Object.fromEntries(keys.map(k => [k, cleanScan(row[k])]));
  const lines = Object.fromEntries(keys.map(k => [k, scannerLine(k, scans[k])]));
  const present = keys.filter(k => scans[k]);
  if (!present.length) return { ...lines, level: 'unknown', summary: 'Not scanned yet by skills.sh’s scanners. Our own checks still apply.' };
  const backed = k => scans[k].alerts !== 0;
  const serious = present.filter(k => RANK[scans[k].risk] >= 3 && backed(k));
  const unbacked = present.filter(k => RANK[scans[k].risk] >= 2 && !backed(k));
  const middling = present.filter(k => RANK[scans[k].risk] === 2 && backed(k));
  const names = ks => ks.map(k => SCANNERS[k]).join(' and ');
  let level, summary;
  if (serious.length >= 2) { level = 'danger'; summary = `${names(serious)} found serious problems. Read its files before adding it.`; }
  else if (serious.length === 1) {
    level = 'warn';
    summary = present.length === 1 ? `${names(serious)} found serious problems. Check what it found before adding it.` : `${names(serious)} found a serious problem the others didn’t. Check what it found before adding it.`;
  } else if (!middling.length && !unbacked.length) { level = 'ok'; summary = present.length === 1 ? `${names(present)} found nothing serious.` : 'The scanners found nothing serious.'; }
  else {
    level = 'check';
    const parts = [];
    if (middling.length) parts.push(`${names(middling)} found things worth a look`);
    if (unbacked.length) parts.push(`${names(unbacked)} rated it ${unbacked.map(k => scans[k].risk).join('/')} without any alerts`);
    const calm = present.filter(k => RANK[scans[k].risk] <= 1);
    if (calm.length) parts.push(`${names(calm)} found nothing to worry about`);
    summary = `No scanner found a specific serious problem: ${parts.join('; ')}. Worth a quick look at its scripts, not a red flag.`;
  }
  return { ...lines, level, summary };
}
const LEVEL_ORDER = ['unknown', 'ok', 'check', 'warn', 'danger'];
const worstLevel = levels => levels.reduce((w, l) => (LEVEL_ORDER.indexOf(l) > LEVEL_ORDER.indexOf(w) ? l : w), 'unknown');

// ---------- results: who published it, and look-alikes ----------

// A name, without "-skill(s)" on the end, for comparing pack names ("last30days-skill" ≈ "last30days").
const normName = s => lower(s).replace(/[-_.]?(agent-)?skills?$/, '').replace(/[^a-z0-9]/g, '');
// Install counts can be faked: the top skills.sh results for "video" are repos named "superpowers" from
// owners that aren't obra. A pack or skill named like a well-known one, from someone else, is a look-alike.
function lookalikeOf(row, wellKnown = []) {
  const owner = lower(row.owner);
  for (const w of wellKnown) {
    if (!w || typeof w.of !== 'string' || !w.name) continue;
    if (lower(w.of.split('/')[0]) === owner) continue;
    const want = normName(w.name);
    if (!want) continue;
    const have = w.kind === 'skill' ? [row.skill, row.name] : [row.repo];
    if (have.some(n => n && normName(n) === want)) return { of: w.of };
  }
  return null;
}
// Verified publishers first, then the rest, look-alikes last; then installs, stars, and by publisher.
function sortResults(rows) {
  return rows.sort((a, b) => (Number(!!b.verified) - Number(!!a.verified)) || (Number(!!a.lookalike) - Number(!!b.lookalike))
    || ((b.installs || 0) - (a.installs || 0)) || ((b.stars || 0) - (a.stars || 0))
    || lower(a.owner).localeCompare(lower(b.owner)) || lower(a.repo).localeCompare(lower(b.repo)) || lower(a.skill).localeCompare(lower(b.skill)));
}
const emptyRow = () => ({ owner: '', repo: '', skill: null, name: '', description: null, installs: null, stars: null, updatedAt: null, license: null, fork: false, createdAt: null, verified: false, lookalike: null, source: 'github' });
function repoFromApi(x) {
  const lic = x.license && x.license.spdx_id;
  return {
    owner: x.owner && x.owner.login, repo: x.name, description: x.description ? oneLine(x.description, 300) : null,
    stars: typeof x.stargazers_count === 'number' ? x.stargazers_count : null, updatedAt: x.pushed_at || x.updated_at || null,
    license: lic && lic !== 'NOASSERTION' ? lic : (x.license ? 'other' : null), fork: !!x.fork, createdAt: x.created_at || null,
    defaultBranch: x.default_branch || null, archived: !!x.archived, isTemplate: !!x.is_template,
  };
}
const REPO_FIELDS = ['description', 'stars', 'updatedAt', 'license', 'fork', 'createdAt'];
const withRepo = (row, meta) => { const out = { ...row }; for (const k of REPO_FIELDS) if (meta[k] != null && (out[k] == null || k === 'fork')) out[k] = meta[k]; return out; };

// skills.sh's front page is its "most installed" list; the page carries it as data (initialSkills).
function parseLeaderboard(html) {
  const t = String(html || '').replace(/\\"/g, '"');
  const out = [], seen = new Set();
  const re = /"source":"([\w.-]+)\/([\w.-]+)","skillId":"([^"]+)","name":"([^"]+)","installs":(\d+)(?:,"weeklyInstalls":\[[\d,]*\])?(?:,"isOfficial":(true|false))?/g;
  for (const m of t.matchAll(re)) {
    const id = lower(`${m[1]}/${m[2]}/${m[3]}`);
    if (seen.has(id) || !slugOk(m[1], m[2])) continue;
    seen.add(id);
    out.push({ owner: m[1], repo: m[2], skill: m[3], name: m[4], installs: Number(m[5]), official: m[6] === 'true' });
  }
  if (!out.length) throw bad(502, 'skills.sh’s list has changed shape.');
  return out.sort((a, b) => b.installs - a.installs);
}

// The newest of a repo's tags when it has no releases: the highest version number, else GitHub's order.
function newestTag(tags) {
  const ver = n => (String(n).match(/\d+/g) || []).map(Number);
  const cmp = (a, b) => { const x = ver(a.name), y = ver(b.name); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
  const numbered = tags.filter(t => /\d/.test(t.name) && !/-(rc|beta|alpha|pre|dev)/i.test(t.name));
  return numbered.length ? numbered.sort((a, b) => cmp(b, a))[0] : tags[0];
}

// ---------- a simple line diff (for "Review changes") ----------

function lineDiff(a, b, { context = 3, maxCells = 4e6, maxText = 200 * 1024 } = {}) {
  const split = s => (s === '' || s == null ? [] : String(s).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'));
  const A = split(a), B = split(b);
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a2 = A.slice(pre, A.length - suf), b2 = B.slice(pre, B.length - suf);
  const n = a2.length, m = b2.length;
  let ops = [];
  if (n * m > maxCells) ops = [...a2.map(l => ['-', l]), ...b2.map(l => ['+', l])];
  else {
    // The longest common run of lines, from the end, then walked from the start.
    const W = m + 1, t = new Uint32Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * W + j] = a2[i] === b2[j] ? t[(i + 1) * W + j + 1] + 1 : Math.max(t[(i + 1) * W + j], t[i * W + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a2[i] === b2[j]) { ops.push([' ', a2[i]]); i++; j++; } else if (t[(i + 1) * W + j] >= t[i * W + j + 1]) ops.push(['-', a2[i++]]); else ops.push(['+', b2[j++]]);
    }
    while (i < n) ops.push(['-', a2[i++]]);
    while (j < m) ops.push(['+', b2[j++]]);
  }
  const all = [...A.slice(0, pre).map(l => [' ', l]), ...ops, ...A.slice(A.length - suf).map(l => [' ', l])];
  let ai = 1, bi = 1;
  const at = all.map(op => { const r = { a: ai, b: bi }; if (op[0] !== '+') ai++; if (op[0] !== '-') bi++; return r; });
  const changed = all.map((op, k) => (op[0] === ' ' ? -1 : k)).filter(k => k >= 0);
  if (!changed.length) return { text: '', added: 0, removed: 0 };
  const hunks = [];
  for (const k of changed) { const h = hunks[hunks.length - 1]; if (h && k - h[1] <= 2 * context) h[1] = k; else hunks.push([k, k]); }
  const lines = [];
  for (const [s, e] of hunks) {
    const from = Math.max(0, s - context), to = Math.min(all.length - 1, e + context);
    const slice = all.slice(from, to + 1);
    lines.push(`@@ -${at[from].a},${slice.filter(o => o[0] !== '+').length} +${at[from].b},${slice.filter(o => o[0] !== '-').length} @@`);
    for (const o of slice) lines.push(o[0] + o[1]);
  }
  const text = lines.join('\n');
  return { text: text.length > maxText ? `${text.slice(0, maxText)}\n… (cut short)` : text, added: all.filter(o => o[0] === '+').length, removed: all.filter(o => o[0] === '-').length };
}

// ---------- review folders ----------

// A review folder, for lib/skills.js's install: <dataDir>/skills/review/<id>, holding pack/ (the files)
// and meta.json (owner, repo, tag, commit and each skill's name and path inside pack/).
function reviewDir(dataDir, reviewId) {
  if (typeof reviewId !== 'string' || !REVIEW_ID.test(reviewId)) throw bad(400, 'That review isn’t one of ours.');
  const root = path.join(path.resolve(dataDir), 'skills', 'review');
  const dir = path.join(root, reviewId);
  if (path.dirname(dir) !== root) throw bad(400, 'That review isn’t one of ours.');
  if (!fs.existsSync(path.join(dir, 'meta.json'))) throw bad(404, 'That review has expired. Open the skill again to fetch it.');
  return dir;
}
function readReviewMeta(dataDir, reviewId) {
  const dir = reviewDir(dataDir, reviewId);
  return { dir, pack: path.join(dir, 'pack'), meta: JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) };
}

// ---------- GitHub's token, from gh ----------

// The user's GitHub sign-in (Connections uses gh for it): its token, asked of `gh auth token` and kept ten
// minutes (a missing one, a minute, so signing in shows soon).
function createGhToken({ gh = 'gh', run = execFile, now = Date.now } = {}) {
  let saved = null, until = 0, pending = null;
  const token = () => {
    if (now() < until) return Promise.resolve(saved);
    if (pending) return pending;
    pending = new Promise(resolve => {
      try {
        run(gh, ['auth', 'token', '--hostname', 'github.com'], { timeout: 8000, windowsHide: true }, (err, out) => {
          const t = String(out || '').trim();
          resolve(!err && /^[\w-]{20,255}$/.test(t) ? t : null);
        });
      } catch { resolve(null); }
    }).then(t => { saved = t; until = now() + (t ? 10 * 60e3 : 60e3); pending = null; return t; });
    return pending;
  };
  token.reset = () => { until = 0; };
  return token;
}

// ---------- the sources ----------

function createSkillSources({ dataDir, fetch: fetchFn = globalThis.fetch, ghToken = () => null, now = Date.now, log = () => {}, which = onPath, onRefresh = () => {}, picksUrl = PICKS_URL, bundledPicks = BUNDLED_PICKS, limits = LIMITS } = {}) {
  if (!dataDir) throw new Error('createSkillSources needs a dataDir.');
  const root = path.join(path.resolve(dataDir), 'skills');
  const cacheDir = path.join(root, 'cache'), reviewRoot = path.join(root, 'review');
  const limited = { limited: true, hint: LIMIT_HINT };

  // ---- the 12-hour cache ----
  const cacheFile = key => path.join(cacheDir, `${sha1(key).slice(0, 24)}.json`);
  function readCache(key) {
    try { const j = JSON.parse(fs.readFileSync(cacheFile(key), 'utf8')); return j && j.key === key ? j : null; } catch { return null; }
  }
  function writeCache(key, value) {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      const f = cacheFile(key), tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ key, at: now(), value }));
      fs.renameSync(tmp, f);
    } catch (err) { log('skills: cache not saved', err.message); }
  }
  // A fresh enough answer kept, else ask; when asking fails because of GitHub's limit or no network, the last
  // answer kept, however old, saying which. One question at a time per key.
  const inflight = new Map();
  async function cached(key, ask, { ttl = TTL, fresh = false } = {}) {
    const saved = readCache(key);
    if (saved && !fresh && now() - saved.at < ttl) return { value: saved.value, at: saved.at };
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      try { const value = await ask(); writeCache(key, value); return { value, at: now() }; }
      catch (err) {
        if ((err.limited || err.offline) && saved) return { value: saved.value, at: saved.at, stale: true, ...(err.limited ? limited : {}), ...(err.offline ? { offline: true } : {}) };
        throw err;
      }
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }
  const flagsOf = (...rs) => Object.assign({}, ...rs.filter(Boolean).map(r => ({ ...(r.limited ? limited : {}), ...(r.offline ? { offline: true } : {}) })));

  // ---- asking the network ----
  async function tokenNow() { try { return (await ghToken()) || null; } catch { return null; } }
  async function request(url, { accept = 'application/json', github = false, timeoutMs = 20000 } = {}) {
    const headers = { 'User-Agent': UA, Accept: accept };
    if (github) { headers['X-GitHub-Api-Version'] = '2022-11-28'; const t = await tokenNow(); if (t) headers.Authorization = `Bearer ${t}`; }
    const host = new URL(url).hostname;
    let res;
    const ask = () => fetchFn(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    try {
      res = await ask();
      // A sign-in gh no longer has: ask again as anyone, rather than failing.
      if (res.status === 401 && headers.Authorization) { delete headers.Authorization; res = await ask(); }
    } catch { throw Object.assign(bad(503, `Couldn’t reach ${host}. Is this computer online?`), { offline: true }); }
    if (res.ok) return res;
    let text = '';
    try { text = await res.text(); } catch { /* no body */ }
    if (github && (res.status === 403 || res.status === 429) && (res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(text))) {
      throw Object.assign(bad(429, 'GitHub’s limit for searches is used up for now.'), limited);
    }
    throw Object.assign(bad(res.status === 404 ? 404 : 502, res.status === 404 ? `Not found on ${host}.` : `${host} answered ${res.status}.`), { httpStatus: res.status });
  }
  async function getJson(url, opts) {
    const res = await request(url, opts);
    try { return await res.json(); } catch { throw bad(502, `${new URL(url).hostname} sent something that isn’t JSON.`); }
  }
  const ghApi = p => getJson(`${GITHUB_API}${p}`, { github: true, accept: 'application/vnd.github+json' });
  async function commitOf(owner, repo, ref) {
    const res = await request(`${GITHUB_API}/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`, { github: true, accept: 'application/vnd.github.sha' });
    const sha = (await res.text()).trim();
    if (!SHA.test(sha)) throw bad(502, 'GitHub didn’t say which commit that is.');
    return sha.toLowerCase();
  }

  // ---- GitHub pieces, each kept 12 hours ----
  const repoInfo = (owner, repo) => cached(`gh:repo:${lower(owner)}/${lower(repo)}`, async () => repoFromApi(await ghApi(`/repos/${owner}/${repo}`)));
  // The skills a repo really has, from its file list (git trees API), read the way a download is.
  const skillTree = (owner, repo, ref) => cached(`gh:tree:${lower(owner)}/${lower(repo)}`, async () => {
    const j = await ghApi(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref || 'HEAD')}?recursive=1`);
    const entries = (j.tree || []).filter(x => x && x.type === 'blob' && typeof x.path === 'string').map(x => ({ rel: x.path, kind: 'file' }));
    const plan = planPack(entries);
    return { skills: plan.skillDirs.map(d => (d ? d.split('/').pop() : repo)), template: plan.template, truncated: !!j.truncated };
  });
  async function verifyRepos(repos, max) {
    const out = [];
    let lim = false;
    for (const r of repos.slice(0, max)) {
      try {
        const t = await skillTree(r.owner, r.repo, r.defaultBranch);
        if (t.limited) lim = true;
        if (t.value.skills.length) out.push({ ...r, skills: t.value.skills, template: t.value.template });
      } catch (err) { if (err.limited) { lim = true; break; } if (err.offline) break; }
    }
    return { repos: out, limited: lim };
  }

  // ---- Picks, Kits and the verified list ----
  let bundledCopy = null;
  const bundled = () => (bundledCopy = bundledCopy || JSON.parse(fs.readFileSync(bundledPicks, 'utf8')));
  const validPicks = j => !!j && j.schema === PICKS_SCHEMA && Array.isArray(j.picks) && j.picks.every(p => p && typeof p.id === 'string' && slugOk(p.owner, p.repo)) && (!j.kits || Array.isArray(j.kits));
  const picksNow = () => { const c = readCache('picks:remote'); return c && validPicks(c.value) ? c.value : bundled(); };
  async function picksData() {
    try {
      const r = await cached('picks:remote', async () => {
        try {
          const res = await request(picksUrl);
          let j = null;
          try { j = await res.json(); } catch { /* not JSON: as good as missing */ }
          return validPicks(j) ? j : null;
        } catch (err) { if (err.httpStatus === 404) return null; throw err; }
      });
      if (r.value && validPicks(r.value)) return { data: r.value, from: 'online', ...(r.offline ? { offline: true } : {}) };
      return { data: bundled(), from: 'bundled', ...(r.offline ? { offline: true } : {}) };
    } catch (err) {
      log('skills: picks not refreshed', err.message);
      return { data: bundled(), from: 'bundled', offline: true };
    }
  }
  const verifiedSet = data => new Set((data.verified || []).map(lower));
  const decorate = (row, data = picksNow()) => ({ ...emptyRow(), ...row, verified: verifiedSet(data).has(lower(row.owner)), lookalike: lookalikeOf(row, data.wellKnown || []) });
  const findPick = (data, owner, repo) => (data.picks || []).find(p => lower(p.owner) === lower(owner) && lower(p.repo) === lower(repo)) || null;
  function picksView(data) {
    return (data.picks || []).map(p => {
      const meta = readCache(`gh:repo:${lower(p.owner)}/${lower(p.repo)}`);
      return { ...p, verified: verifiedSet(data).has(lower(p.owner)), stars: meta ? meta.value.stars : null, updatedAt: meta ? meta.value.updatedAt : null, license: meta ? meta.value.license : null, suggestCount: (p.suggest || []).length, action: p.template ? 'create-project' : 'add' };
    });
  }
  function kitsView(data) {
    return (data.kits || []).map(k => ({
      ...k,
      items: (k.items || []).map(it => {
        const p = (data.picks || []).find(x => x.id === it.pick);
        return p ? { pick: p.id, name: p.name, owner: p.owner, repo: p.repo, skills: Array.isArray(it.skills) ? it.skills : (p.suggest || []), template: !!p.template } : null;
      }).filter(Boolean),
    }));
  }
  async function picks() {
    const r = await picksData();
    return { picks: picksView(r.data), categories: r.data.categories || [], verified: r.data.verified || [], updated: r.data.updated || null, from: r.from, ...(r.offline ? { offline: true } : {}) };
  }
  async function kits() {
    const r = await picksData();
    return { kits: kitsView(r.data), ...(r.offline ? { offline: true } : {}) };
  }

  // ---- search ----
  async function searchSkillsSh(q, owner) {
    const qs = new URLSearchParams({ q });
    if (owner) qs.set('owner', owner);
    const r = await cached(`sh:search:${lower(q)}:${lower(owner)}`, async () => {
      const j = await getJson(`${SKILLS_SH}/api/search?${qs}`);
      return (Array.isArray(j.skills) ? j.skills : []).map(s => {
        const [o, rp] = String(s.source || '').split('/');
        return slugOk(o, rp) ? { owner: o, repo: rp, skill: String(s.skillId || s.name || ''), name: String(s.name || s.skillId || ''), installs: typeof s.installs === 'number' ? s.installs : null } : null;
      }).filter(Boolean).slice(0, 60);
    });
    return r;
  }
  async function searchGitHub(q, owner, signedIn) {
    const query = `${q} topic:agent-skills${owner ? ` user:${owner}` : ''}`;
    const r = await cached(`gh:search:${lower(query)}`, async () => {
      const j = await ghApi(`/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=20`);
      return (j.items || []).map(repoFromApi).filter(x => slugOk(x.owner, x.repo));
    });
    const v = await verifyRepos(r.value, signedIn ? 10 : 5);
    return { repos: v.repos, ...flagsOf(r, v) };
  }
  async function search(q, { owner } = {}) {
    const text = oneLine(q, 100);
    if (!text) throw bad(400, 'What should I look for?');
    if (owner != null && owner !== '' && !OWNER.test(String(owner))) throw bad(400, 'That isn’t a GitHub owner.');
    owner = owner || null;
    const data = picksNow();
    const signedIn = !!(await tokenNow());
    const [sh, gh] = await Promise.allSettled([searchSkillsSh(text, owner), searchGitHub(text, owner, signedIn)]);
    const flags = flagsOf(sh.status === 'fulfilled' ? sh.value : sh.reason, gh.status === 'fulfilled' ? gh.value : gh.reason);
    if (sh.status === 'rejected' && sh.reason.offline && gh.status === 'rejected' && gh.reason.offline) return { q: text, results: [], offline: true };
    delete flags.offline;   // (one source answering is enough to search)
    const rows = new Map();
    const key = r => lower(`${r.owner}/${r.repo}/${r.skill || ''}`);
    if (sh.status === 'fulfilled') for (const s of sh.value.value) rows.set(key(s), { ...s, source: 'skills.sh' });
    if (gh.status === 'fulfilled') {
      for (const r of gh.value.repos) {
        const same = [...rows.values()].filter(x => lower(x.owner) === lower(r.owner) && lower(x.repo) === lower(r.repo));
        if (same.length) { for (const x of same) rows.set(key(x), { ...withRepo(x, r), source: 'both' }); continue; }
        const want = normName(text);
        const skill = r.skills.length === 1 ? r.skills[0] : (r.skills.find(s => want && normName(s).includes(want)) || null);
        const row = { ...withRepo({ owner: r.owner, repo: r.repo, skill, name: skill || r.repo }, r), skills: r.skills.slice(0, 50), skillCount: r.skills.length, source: 'github' };
        rows.set(key(row), row);
      }
    }
    // Stars, age and licence for the skills.sh results too (a few repos, kept 12 hours).
    const bare = [...new Set([...rows.values()].filter(x => x.stars == null).sort((a, b) => (b.installs || 0) - (a.installs || 0)).map(x => `${x.owner}/${x.repo}`))].slice(0, signedIn ? 10 : 4);
    for (const slug of bare) {
      const [o, rp] = slug.split('/');
      try {
        const m = await repoInfo(o, rp);
        if (m.limited) Object.assign(flags, limited);
        for (const [k, x] of rows) if (lower(x.owner) === lower(o) && lower(x.repo) === lower(rp)) rows.set(k, withRepo(x, m.value));
      } catch (err) { if (err.limited) { Object.assign(flags, limited); break; } if (err.offline) break; }
    }
    const results = sortResults([...rows.values()].map(r => decorate(r, data))).slice(0, 60);
    const failed = [sh.status === 'rejected' && !sh.reason.offline && 'skills.sh', gh.status === 'rejected' && !gh.reason.limited && !gh.reason.offline && 'github'].filter(Boolean);
    return { q: text, results, ...flags, ...(failed.length ? { failed } : {}) };
  }

  // ---- the lists on Discover ----
  async function repoList(kind) {
    const q = kind === 'rising' ? `topic:agent-skills created:>${day(now() - 30 * DAY)}` : 'topic:agent-skills';
    let result;
    try {
      const r = await cached(`gh:list:${kind}`, async () => {
        const j = await ghApi(`/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`);
        return (j.items || []).map(repoFromApi).filter(x => slugOk(x.owner, x.repo));
      });
      const v = await verifyRepos(r.value, (await tokenNow()) ? 20 : 10);
      const data = picksNow();
      const items = v.repos.slice(0, 12).map(x => decorate({ ...withRepo({ owner: x.owner, repo: x.repo, skill: x.skills.length === 1 ? x.skills[0] : null, name: x.repo }, x), skills: x.skills.slice(0, 50), skillCount: x.skills.length, template: !!x.template }, data));
      result = { items, at: now(), ...flagsOf(r, v) };
    } catch (err) {
      const last = readCache(`list:${kind}`);
      return { ...(last ? last.value : { items: [], at: null }), ...(err.limited ? limited : {}), ...(err.offline ? { offline: true } : {}) };
    }
    if (result.items.length || !readCache(`list:${kind}`)) writeCache(`list:${kind}`, result);
    return result;
  }
  const popular = () => repoList('popular');
  const rising = () => repoList('rising');
  async function mostInstalled() {
    try {
      const r = await cached('sh:top', async () => parseLeaderboard(await (await request(`${SKILLS_SH}/`, { accept: 'text/html' })).text()));
      const data = picksNow();
      const result = { items: r.value.slice(0, 30).map(x => decorate({ ...x, source: 'skills.sh' }, data)), at: r.at, ...flagsOf(r) };
      writeCache('list:mostInstalled', result);
      return result;
    } catch (err) {
      const last = readCache('list:mostInstalled');
      return { ...(last ? last.value : { items: [], at: null }), ...(err.offline ? { offline: true } : {}), ...(err.offline ? {} : { error: err.message }) };
    }
  }
  async function refreshPickStars() {
    for (const p of picksNow().picks || []) {
      try { await repoInfo(p.owner, p.repo); } catch (err) { if (err.limited || err.offline) break; }
    }
  }

  // Discover straight from what's kept (Picks from the bundled copy when nothing newer is), refreshing
  // whatever is older than 12 hours in the background; onRefresh says when that's done.
  let refreshing = null, lastOffline = false;
  function discover() {
    const data = picksNow();
    const lists = {};
    let stale = false;
    for (const k of ['popular', 'rising', 'mostInstalled']) {
      const c = readCache(`list:${k}`);
      lists[k] = c ? c.value : { items: [], at: null };
      if (!c || now() - c.at > TTL) stale = true;
    }
    const pc = readCache('picks:remote');
    if (!pc || now() - pc.at > TTL) stale = true;
    if (stale && !refreshing) refreshing = refresh().catch(err => log('skills: discover refresh', err.message)).finally(() => { refreshing = null; try { onRefresh(); } catch { /* the listener's problem */ } });
    const lim = ['popular', 'rising'].some(k => lists[k].limited);
    return {
      picks: picksView(data), kits: kitsView(data), categories: data.categories || [], verified: data.verified || [],
      ...lists, refreshing: !!refreshing, ...(lastOffline ? { offline: true } : {}), ...(lim ? limited : {}),
    };
  }
  async function refresh() {
    const p = await picksData();
    const [top, pop] = await Promise.all([mostInstalled(), popular()]);
    const ris = await rising();
    await refreshPickStars();
    lastOffline = !!(p.offline && top.offline && pop.offline && ris.offline);
  }
  const whenRefreshed = () => refreshing || Promise.resolve();

  // ---- releases ----
  // The latest release, pinned to its commit. No release: the newest tag. No tag either: the default
  // branch's newest commit, with noRelease so the review sheet can say so.
  async function resolveRelease(owner, repo, { fresh = false } = {}) {
    checkSlug(owner, repo);
    const r = await cached(`gh:release:${lower(owner)}/${lower(repo)}`, async () => {
      let rel = null;
      try { rel = await ghApi(`/repos/${owner}/${repo}/releases/latest`); } catch (err) { if (err.httpStatus !== 404) throw err; }
      if (rel && typeof rel.tag_name === 'string' && rel.tag_name) {
        return { tag: rel.tag_name, commit: await commitOf(owner, repo, rel.tag_name), publishedAt: rel.published_at || null, changelog: rel.body ? clip(rel.body, 4000) : null, url: rel.html_url || null };
      }
      let tags = [];
      try { tags = await ghApi(`/repos/${owner}/${repo}/tags?per_page=100`); } catch (err) { if (err.httpStatus !== 404) throw err; }
      tags = (Array.isArray(tags) ? tags : []).filter(t => t && typeof t.name === 'string' && t.commit && SHA.test(t.commit.sha || ''));
      if (tags.length) { const t = newestTag(tags); return { tag: t.name, commit: t.commit.sha.toLowerCase(), publishedAt: null, fromTag: true }; }
      return { tag: null, commit: await commitOf(owner, repo, 'HEAD'), publishedAt: null, noRelease: true };
    }, { fresh });
    return { ...r.value, ...flagsOf(r) };
  }
  // What a ref asked for pins to: a commit as is, a tag to its commit; a branch never (the latest release).
  async function pinRef(owner, repo, ref, tag) {
    if (ref && SHA.test(ref)) return { tag: tag || null, commit: ref.toLowerCase(), publishedAt: null };
    if (ref && SHORT_SHA.test(ref)) return { tag: tag || null, commit: await commitOf(owner, repo, ref), publishedAt: null };
    if (ref) {
      try {
        await ghApi(`/repos/${owner}/${repo}/git/ref/tags/${encodeURIComponent(ref)}`);
        return { tag: ref, commit: await commitOf(owner, repo, ref), publishedAt: null };
      } catch (err) { if (err.httpStatus !== 404) throw err; }
      return { ...(await resolveRelease(owner, repo)), refIgnored: ref };
    }
    return resolveRelease(owner, repo);
  }

  // ---- downloading a pack ----
  function cleanReviews() {
    let names = [];
    try { names = fs.readdirSync(reviewRoot); } catch { return; }
    for (const n of names) {
      if (!REVIEW_ID.test(n)) continue;
      const born = parseInt(n.split('-')[0], 36);
      if (Number.isFinite(born) && now() - born > REVIEW_KEEP) try { fs.rmSync(path.join(reviewRoot, n), { recursive: true, force: true }); } catch { /* in use: next time */ }
    }
  }
  async function saveCapped(res, file, max) {
    const len = Number(res.headers.get('content-length'));
    if (len > max) throw bad(413, `The pack is bigger than ${Math.round(max / 1024 / 1024)} MB, so it wasn’t downloaded.`);
    const fd = fs.openSync(file, 'w');
    let total = 0;
    try {
      if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
        for await (const chunk of res.body) {
          total += chunk.length;
          if (total > max) throw bad(413, `The pack is bigger than ${Math.round(max / 1024 / 1024)} MB, so it wasn’t downloaded.`);
          fs.writeSync(fd, chunk);
        }
      } else {
        const b = Buffer.from(await res.arrayBuffer());
        if (b.length > max) throw bad(413, `The pack is bigger than ${Math.round(max / 1024 / 1024)} MB, so it wasn’t downloaded.`);
        fs.writeSync(fd, b);
      }
    } catch (err) { if (err.status) throw err; throw bad(503, 'The download stopped part-way. Try again.'); }
    finally { fs.closeSync(fd); }
  }
  // Downloads <owner>/<repo> at a pinned commit into a new review folder and reads the skills in it. The
  // tarball is read twice: once for every name (checked) and the SKILL.md files, then again to write only
  // the skill folders and the pack's top-level notes (all of it, for a template or a one-skill repo).
  async function fetchPack({ owner, repo, ref = null, tag = null } = {}) {
    checkSlug(owner, repo);
    cleanReviews();
    const rel = await pinRef(owner, repo, ref, tag);
    const id = `${now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const dir = path.join(reviewRoot, id), packDir = path.join(dir, 'pack'), gz = path.join(dir, 'pack.tar.gz');
    fs.mkdirSync(dir, { recursive: true });
    try {
      const res = await request(`https://codeload.github.com/${owner}/${repo}/tar.gz/${rel.commit}`, { accept: 'application/x-gzip', timeoutMs: 10 * 60e3 });
      await saveCapped(res, gz, limits.download);
      const listed = await targz.listTarGz(gz, { strip: 1, grab: r => r === 'SKILL.md' || r.endsWith('/SKILL.md') || PLAN_TEXTS.has(r), limits });
      const said = lower(listed.commit);
      if (said && !(said.startsWith(rel.commit) || rel.commit.startsWith(said))) throw bad(502, 'GitHub sent a different commit than the one asked for, so it wasn’t opened.');
      const commit = SHA.test(said) ? said : rel.commit;
      const plan = planPack(listed.entries, listed.texts);
      const x = await targz.extractTarGz(gz, packDir, { strip: 1, keep: plan.keep, limits });
      fs.rmSync(gz, { force: true });
      const skills = readSkills(packDir, plan.skillDirs, repo);
      const meta = {
        reviewId: id, owner, repo, tag: rel.tag || null, commit, publishedAt: rel.publishedAt || null,
        ...(rel.noRelease ? { noRelease: true } : {}), ...(rel.fromTag ? { fromTag: true } : {}), ...(rel.refIgnored ? { refIgnored: rel.refIgnored } : {}),
        changelog: rel.changelog || null, fetchedAt: now(), template: plan.template, packHooks: plan.packHooks, layout: plan.kind,
        skills: skills.map(s => ({ name: s.name, path: s.path })),
      };
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
      return { ...meta, dir: packDir, skills, skipped: x.skipped };
    } catch (err) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ }
      throw err;
    }
  }

  // ---- the review sheet ----
  function scanner() {
    const file = path.join(__dirname, 'skills.js');
    if (!fs.existsSync(file)) return null;
    try { const m = require(file); return typeof m.scanFolder === 'function' ? m.scanFolder : null; } catch (err) { log('skills: no safety scanner', err.message); return null; }
  }
  async function scanOne(scan, dir) {
    if (!scan) return null;
    try { return await scan(dir); } catch (err) { return { error: err.message }; }
  }
  const scanLooksBad = s => !!s && typeof s === 'object' && (s.level === 'danger' || s.risk === 'high' || s.risk === 'critical' || (Array.isArray(s.findings) && s.findings.some(f => f && (f.level === 'risk' || f.level === 'danger'))));
  // Whether a skill starts ticked, and why not when it isn't.
  function suggestion(s, { pick, template, auditRow, safety }) {
    const out = pick && Array.isArray(pick.leaveOut) ? pick.leaveOut.find(x => lower(x.name) === lower(s.name)) : null;
    if (template) return { ticked: false, reason: 'Part of a project template: it works inside its own project, not on its own.' };
    if (out) return { ticked: false, reason: out.why };
    if (s.hooks) return { ticked: false, reason: 'Has hooks: it runs its own commands at points in every chat.' };
    if (s.alwaysOn) return { ticked: false, reason: `Always on: its description asks to be used all the time (“${s.alwaysOnWords}”).` };
    if (auditRow && auditRow.plain.level === 'danger') return { ticked: false, reason: 'Several scanners found serious problems.' };
    if (scanLooksBad(safety)) return { ticked: false, reason: 'Our own checks found something to look at first.' };
    if (pick && Array.isArray(pick.suggest)) return pick.suggest.some(n => lower(n) === lower(s.name)) ? { ticked: true, reason: 'Suggested' } : { ticked: false, reason: 'Not in our suggested set. Add it if you need it.' };
    return { ticked: true, reason: 'Suggested' };
  }
  async function review(input = {}) {
    const src = input.url ? parseSource(input.url) : { owner: input.owner, repo: input.repo, ref: null, path: input.path || null };
    checkSlug(src.owner, src.repo);
    const ref = typeof input.ref === 'string' && input.ref ? input.ref : src.ref;
    const [pr, meta] = await Promise.all([picksData(), repoInfo(src.owner, src.repo).catch(() => null)]);
    const pack = await fetchPack({ owner: src.owner, repo: src.repo, ref });
    const notes = [];
    let skills = pack.skills;
    if (src.path) {
      const sub = cleanDir(src.path);
      const within = skills.filter(s => s.path === sub || s.path.startsWith(`${sub}/`));
      if (within.length) skills = within; else notes.push('That link’s folder has no skills of its own, so the whole pack is shown.');
    }
    const pick = findPick(pr.data, src.owner, src.repo);
    const template = !!(pack.template || (pick && pick.template));
    const scan = scanner();
    let auditRes = null;
    if (skills.length) {
      try { auditRes = await audit(`${src.owner}/${src.repo}`, skills.map(s => s.name)); } catch (err) { auditRes = { error: err.message }; }
    }
    const rows = [];
    for (const s of skills) {
      const safety = await scanOne(scan, s.dir);
      const auditRow = auditRes && auditRes.skills ? auditRes.skills[s.name] || null : null;
      const { ticked, reason } = suggestion(s, { pick, template, auditRow, safety });
      rows.push({
        name: s.name, path: s.path, description: s.description, ticked, reason,
        alwaysOn: s.alwaysOn, hooks: s.hooks, hasScripts: s.hasScripts, scripts: s.scripts, manualOnly: s.manualOnly,
        files: s.files, fileCount: s.fileCount, tokens: s.tokens, hosts: hostsOf(s),
        safety, audit: auditRow, lookalike: lookalikeOf({ owner: src.owner, repo: src.repo, skill: s.name }, pr.data.wellKnown || []),
      });
    }
    const ticked = rows.filter(r => r.ticked);
    if (pack.noRelease) notes.push('This repo has no releases, so it’s pinned to the newest commit on its main branch.');
    else if (pack.fromTag) notes.push('This repo has no releases, so its newest tag is used.');
    if (pack.refIgnored) notes.push(`The link pointed at “${pack.refIgnored}”, which isn’t a release, so the latest release is used.`);
    if (pack.packHooks && !template) notes.push('The pack also has plugin hooks. They aren’t installed: only the skills you tick are.');
    if (!pick && !template && rows.length > 12) notes.push(`A big pack: each skill adds to every chat. Tick only the ones you need.`);
    for (const n of (pick && pick.notes) || []) notes.push(n);
    if (!rows.length && !template) notes.push('No skills were found in this repo.');
    // skills.sh lists what's on a repo's main branch, so the skill clicked may not be in a release yet.
    const asked = typeof input.skill === 'string' && input.skill ? input.skill : null;
    const focus = asked && rows.find(r => lower(r.name) === lower(asked)) ? rows.find(r => lower(r.name) === lower(asked)).name : null;
    if (asked && !focus) notes.unshift(`“${oneLine(asked, 100)}” isn’t in the latest release${pack.tag ? ` (${pack.tag})` : ''} yet. skills.sh lists what’s on the repo’s main branch.`);
    const levels = rows.map(r => (r.audit ? r.audit.plain.level : 'unknown'));
    return {
      reviewId: pack.reviewId, owner: src.owner, repo: src.repo, source: `${src.owner}/${src.repo}`,
      tag: pack.tag, commit: pack.commit, publishedAt: pack.publishedAt, noRelease: !!pack.noRelease, changelog: pack.changelog,
      template, action: template ? 'create-project' : 'add',
      pick: pick ? { id: pick.id, name: pick.name, assistants: pick.assistants || null, telemetry: pick.telemetry || null } : null,
      verified: verifiedSet(pr.data).has(lower(src.owner)),
      lookalike: lookalikeOf({ owner: src.owner, repo: src.repo }, pr.data.wellKnown || []),
      repoInfo: meta ? { stars: meta.value.stars, license: meta.value.license, fork: meta.value.fork, createdAt: meta.value.createdAt, updatedAt: meta.value.updatedAt, archived: meta.value.archived, description: meta.value.description } : null,
      skills: rows, focus,
      audit: auditRes && !auditRes.error ? { level: worstLevel(levels), summary: auditSummary(rows) } : { level: 'unknown', summary: auditRes && auditRes.error ? 'skills.sh’s scanners couldn’t be reached. Our own checks still apply.' : 'Not scanned yet by skills.sh’s scanners.' },
      safetyChecked: !!scan,
      needs: toolsNeeded(skills, which),
      tokens: { always: ticked.reduce((n, r) => n + r.tokens.always, 0), whenRun: ticked.reduce((n, r) => n + r.tokens.whenRun, 0) },
      packHooks: !!pack.packHooks, notes, skipped: pack.skipped,
    };
  }
  function auditSummary(rows) {
    const flagged = rows.filter(r => r.audit && (r.audit.plain.level === 'warn' || r.audit.plain.level === 'danger'));
    if (flagged.length) return `${flagged.length} of ${rows.length} skill${rows.length === 1 ? '' : 's'} flagged by a scanner: ${flagged.slice(0, 4).map(r => r.name).join(', ')}${flagged.length > 4 ? '…' : ''}.`;
    const checks = rows.filter(r => r.audit && r.audit.plain.level === 'check');
    if (checks.length) return `No scanner found a specific serious problem; they disagree on ${checks.length === 1 ? checks[0].name : `${checks.length} skills`}.`;
    return rows.some(r => r.audit && r.audit.plain.level === 'ok') ? 'The scanners found nothing serious.' : 'Not scanned yet by skills.sh’s scanners.';
  }

  // ---- the scanners ----
  async function audit(source, skills) {
    const [o, rp] = String(source || '').split('/');
    checkSlug(o, rp);
    const names = [...new Set((Array.isArray(skills) ? skills : []).map(String).filter(n => NAME.test(n)))].slice(0, 100);
    if (!names.length) throw bad(400, 'Which skills?');
    const key = `audit:${lower(source)}:${[...names].sort().join(',')}`;
    const r = await cached(key, () => getJson(`${AUDIT_URL}?source=${encodeURIComponent(`${o}/${rp}`)}&skills=${names.map(encodeURIComponent).join(',')}`));
    const out = {};
    for (const n of names) {
      const a = (r.value && typeof r.value === 'object' && r.value[n]) || {};
      const row = { ath: cleanScan(a.ath), socket: cleanScan(a.socket), snyk: cleanScan(a.snyk) };
      out[n] = { ...row, plain: plainAudit(row) };
    }
    return { source: `${o}/${rp}`, skills: out, level: worstLevel(Object.values(out).map(x => x.plain.level)), at: r.at, ...flagsOf(r) };
  }

  // ---- updates ----
  const updatesFile = path.join(cacheDir, 'updates.json');
  const readUpdates = () => { try { return JSON.parse(fs.readFileSync(updatesFile, 'utf8')) || {}; } catch { return {}; } };
  const saveUpdates = u => { try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(updatesFile, JSON.stringify(u, null, 2)); } catch (err) { log('skills: updates not saved', err.message); } };
  // The packs the app installed, from <dataDir>/skills/manifest.json (lib/skills.js keeps it).
  function manifestPacks() {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')); } catch { return []; }
    const list = Array.isArray(j) ? j : Array.isArray(j && j.packs) ? j.packs : (j && j.packs && typeof j.packs === 'object' ? Object.values(j.packs) : []);
    return list.map(normPack).filter(Boolean);
  }
  function normPack(p) {
    if (!p || typeof p !== 'object') return null;
    // lib/skills.js writes { id, source: { kind, owner, repo, tag, commit }, skills, pinned }; older or hand-made
    // records have them at the top level, or source as "owner/repo".
    const src = p.source && typeof p.source === 'object' ? p.source : {};
    let owner = p.owner || src.owner, repo = p.repo || src.repo;
    if ((!owner || !repo) && typeof p.source === 'string') [owner, repo] = p.source.split('/');
    if (!slugOk(owner, repo)) return null;
    const skills = (Array.isArray(p.skills) ? p.skills : []).map(s => (typeof s === 'string' ? s : s && s.name)).filter(s => typeof s === 'string' && NAME.test(s));
    const rawCommit = p.commit || src.commit, rawTag = p.tag || src.tag;
    const commitOk = c => (typeof c === 'string' && (SHA.test(c) || SHORT_SHA.test(c)) ? c.toLowerCase() : null);
    const commit = commitOk(rawCommit);
    // Each skill's own version, where lib/skills.js recorded one (a pack can be updated a skill at a time).
    const versions = {};
    if (p.versions && typeof p.versions === 'object') {
      for (const [n, v] of Object.entries(p.versions)) if (NAME.test(n) && v && typeof v === 'object') versions[n] = { tag: typeof v.tag === 'string' ? v.tag : null, commit: commitOk(v.commit) };
    }
    return { owner, repo, tag: typeof rawTag === 'string' ? rawTag : null, commit, skills, pinned: !!p.pinned, ...(Object.keys(versions).length ? { versions } : {}) };
  }
  function fileHashes(dir) { const m = new Map(); for (const f of listFiles(dir, 5000)) { try { m.set(f, sha1(fs.readFileSync(path.join(dir, ...f.split('/'))))); } catch { /* gone */ } } return m; }
  // What changed between two downloads of a pack, for the skills installed from it.
  function comparePacks(prev, next, chosen) {
    const names = chosen.length ? chosen : (prev ? prev.skills : next.skills).map(s => s.name);
    const find = (pack, n) => (pack ? pack.skills.find(s => lower(s.name) === lower(n)) : null);
    const changedSkills = [], goneSkills = [], newScripts = [], changedScripts = [], hosts = new Set(), pairs = [];
    for (const n of names) {
      const a = find(prev, n), b = find(next, n);
      if (!b) { if (a || !prev) goneSkills.push(n); continue; }
      pairs.push({ name: b.name, from: a ? a.path : null, to: b.path });
      if (!a) { if (prev) changedSkills.push({ name: b.name, files: ['(new in this pack)'] }); continue; }
      const ha = fileHashes(a.dir), hb = fileHashes(b.dir);
      const files = [...new Set([...ha.keys(), ...hb.keys()])].filter(f => ha.get(f) !== hb.get(f)).sort();
      if (files.length) changedSkills.push({ name: b.name, files: files.slice(0, 50) });
      for (const f of files) if (isScript(f)) (ha.has(f) ? changedScripts : newScripts).push(`${b.name}/${f}`);
      const before = new Set(hostsOf(a));
      for (const h of hostsOf(b)) if (!before.has(h)) hosts.add(h);
    }
    const had = new Set((prev ? prev.skills : []).map(s => lower(s.name)));
    const newSkills = prev ? next.skills.filter(s => !had.has(lower(s.name))).map(s => s.name) : [];
    return { changedSkills, goneSkills, newSkills, newScripts, changedScripts, newHosts: [...hosts].sort(), pairs, compared: !!prev };
  }
  // For each pack (or the installed ones): its newest release and, when that's newer and download is on,
  // what changed. Pinned packs are skipped. From the phone, download is off: just from → to.
  async function checkUpdates(packs, { download = true } = {}) {
    const list = (Array.isArray(packs) ? packs.map(normPack).filter(Boolean) : manifestPacks()).slice(0, 50);
    const results = [];
    const store = readUpdates();
    let flags = {};
    for (const p of list) {
      const id = `${p.owner}/${p.repo}`;
      if (p.pinned) { results.push({ id, owner: p.owner, repo: p.repo, pinned: true, tag: p.tag, commit: p.commit }); continue; }
      try {
        const rel = await resolveRelease(p.owner, p.repo);
        flags = { ...flags, ...flagsOf(rel) };
        // Up to date when every skill is at the newest commit (each by its own version, else the pack's).
        const same = c => !!c && (rel.commit.startsWith(c) || c.startsWith(rel.commit));
        const verOf = n => (p.versions && p.versions[n]) || { tag: p.tag, commit: p.commit };
        const behind = p.skills.filter(n => !same(verOf(n).commit));
        if (p.skills.length ? !behind.length : same(p.commit)) { results.push({ id, owner: p.owner, repo: p.repo, upToDate: true, tag: rel.tag || p.tag, commit: rel.commit }); continue; }
        // From: the pack's version when a skill left behind is at it, else the first one left behind's.
        const from = !behind.length || behind.some(n => verOf(n).commit === p.commit) ? { tag: p.tag, commit: p.commit } : verOf(behind[0]);
        const base = { id, owner: p.owner, repo: p.repo, from: { tag: from.tag, commit: from.commit }, to: { tag: rel.tag, commit: rel.commit }, publishedAt: rel.publishedAt || null, changelog: rel.changelog || null, ...(rel.noRelease ? { noRelease: true } : {}) };
        if (!download) { results.push({ ...base, details: false }); continue; }
        const next = await fetchPack({ owner: p.owner, repo: p.repo, ref: rel.commit, tag: rel.tag });
        let prev = null;
        if (from.commit) { try { prev = await fetchPack({ owner: p.owner, repo: p.repo, ref: from.commit, tag: from.tag }); } catch (err) { log('skills: old version not fetched', id, err.message); } }
        const cmp = comparePacks(prev, next, behind);
        const scan = scanner();
        const safety = {};
        if (scan) for (const c of cmp.changedSkills) { const s = next.skills.find(x => x.name === c.name); if (s) safety[c.name] = await scanOne(scan, s.dir); }
        store[id] = { from: prev ? prev.reviewId : null, to: next.reviewId, fromTag: from.tag, toTag: rel.tag, fromCommit: from.commit, toCommit: rel.commit, changelog: rel.changelog || null, skills: cmp.pairs, at: now() };
        const { pairs, ...shown } = cmp;
        results.push({ ...base, reviewId: next.reviewId, ...shown, ...(scan ? { safety } : {}) });
      } catch (err) {
        if (err.limited) flags = { ...flags, ...limited };
        results.push({ id, owner: p.owner, repo: p.repo, error: err.message, ...(err.limited ? limited : {}) });
      }
    }
    saveUpdates(store);
    return { packs: results, checkedAt: now(), ...flags };
  }
  // "Review changes": the SKILL.md and script differences found by the last checkUpdates for a pack.
  function diff(packId) {
    const store = readUpdates();
    const u = store[packId];
    if (!u) throw bad(404, 'Check for updates first.');
    const to = readReviewMeta(dataDir, u.to);
    const from = u.from ? readReviewMeta(dataDir, u.from) : null;
    const files = [];
    for (const s of u.skills || []) {
      const dirOf = (r, p) => (r && p != null ? (p === '.' ? r.pack : path.join(r.pack, ...p.split('/'))) : null);
      const a = dirOf(from, s.from), b = dirOf(to, s.to);
      const fa = a ? listFiles(a) : [], fb = b ? listFiles(b) : [];
      for (const f of [...new Set([...fa, ...fb])].filter(f => f === 'SKILL.md' || isScript(f)).sort()) {
        const ta = a && fa.includes(f) ? readText(path.join(a, ...f.split('/')), 2 * 1024 * 1024) : null;
        const tb = b && fb.includes(f) ? readText(path.join(b, ...f.split('/')), 2 * 1024 * 1024) : null;
        if (ta === tb) continue;
        const d = lineDiff(ta || '', tb || '');
        files.push({ skill: s.name, path: f, kind: f === 'SKILL.md' ? 'skill' : 'script', status: ta == null ? 'added' : tb == null ? 'removed' : 'changed', diff: d.text, added: d.added, removed: d.removed });
      }
    }
    return { id: packId, from: { tag: u.fromTag, commit: u.fromCommit }, to: { tag: u.toTag, commit: u.toCommit }, compared: !!from, changelog: u.changelog, files };
  }

  return {
    search, audit, popular, rising, mostInstalled, picks, kits, discover, whenRefreshed, resolveRelease, fetchPack, review,
    checkUpdates, diff, manifestPacks, parseSource, reviewDir: id => reviewDir(dataDir, id), cleanReviews,
    paths: { root, cache: cacheDir, review: reviewRoot },
  };
}

module.exports = {
  createSkillSources, createGhToken, reviewDir, readReviewMeta, parseSource, parseFrontmatter, planPack, plainAudit,
  lineDiff, lookalikeOf, sortResults, parseLeaderboard, alwaysOnWords, toolsNeeded, TTL, LIMIT_HINT,
};
