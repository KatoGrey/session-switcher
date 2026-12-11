'use strict';
// Live git status (+add / -del diff stats, branch, worktree detection), working-tree unified diff,
// and isolated git worktree creation/cleanup for coder chats.
// Zero external dependencies; uses git CLI via execFile with windowsHide and GIT_TERMINAL_PROMPT=0.

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');

const STATUS_TTL_MS = 8000;
const STATUS_CACHE_MAX = 64;
const DIFF_MAX_BYTES = 240 * 1024;
const UNTRACKED_FILE_MAX = 16 * 1024;

const statusCache = new Map();

const normKey = p => (process.platform === 'win32' ? path.resolve(String(p || '')).toLowerCase() : path.resolve(String(p || '')));
const sameDir = (a, b) => {
  try {
    const ra = fs.realpathSync.native(a);
    const rb = fs.realpathSync.native(b);
    return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
  } catch {
    return normKey(a) === normKey(b);
  }
};

function realSafe(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

function runGit(cwd, args, { timeout = 8000, maxBuffer = 8 * 1024 * 1024 } = {}) {
  return new Promise(resolve => {
    cp.execFile(
      'git',
      ['-C', cwd, ...args],
      {
        encoding: 'utf8',
        timeout,
        maxBuffer,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? (err.code || 1) : 0,
          out: String(stdout || ''),
          err: String(stderr || (err && err.message) || ''),
        });
      }
    );
  });
}

function slugify(raw) {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/[/_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  if (clean) return clean;
  const d = new Date();
  const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `wt-${mmdd}-${crypto.randomBytes(2).toString('hex')}`;
}

function parseNumstat(text) {
  let add = 0;
  let del = 0;
  const perFile = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line) continue;
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (!m) continue;
    const a = m[1] === '-' ? 0 : Number(m[1]) || 0;
    const d = m[2] === '-' ? 0 : Number(m[2]) || 0;
    add += a;
    del += d;
    perFile.set(m[3], { add: a, del: d, binary: m[1] === '-' || m[2] === '-' });
  }
  return { add, del, perFile };
}

function parsePorcelain(text) {
  const lines = String(text || '').split(/\r?\n/).filter(Boolean);
  let branch = '';
  let ahead = 0;
  let behind = 0;
  let unborn = false;
  const files = [];
  let untracked = 0;

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const head = line.slice(3).trim();
      const noCommits = /^No commits yet on (.+)$/.exec(head) || /^Initial commit on (.+)$/.exec(head);
      if (noCommits) {
        branch = noCommits[1].trim();
        unborn = true;
      } else {
        const track = /\[([^\]]+)\]\s*$/.exec(head);
        if (track) {
          const ah = /ahead (\d+)/.exec(track[1]);
          const bh = /behind (\d+)/.exec(track[1]);
          if (ah) ahead = Number(ah[1]) || 0;
          if (bh) behind = Number(bh[1]) || 0;
        }
        const br = head.replace(/\s*\[[^\]]+\]\s*$/, '').split('...')[0].trim();
        branch = br;
      }
      continue;
    }
    if (line.length >= 3) {
      const xy = line.slice(0, 2);
      const filePath = line.slice(3).trim().replace(/^"(.*)"$/, '$1');
      if (xy === '??') untracked++;
      files.push({ xy, path: filePath });
    }
  }
  return { branch, ahead, behind, unborn, files, untracked };
}

function clearCache(cwd) {
  if (!cwd) { statusCache.clear(); return; }
  statusCache.delete(normKey(cwd));
}

async function repoInfo(cwd) {
  if (!cwd || typeof cwd !== 'string' || !fs.existsSync(cwd)) return null;
  let stat;
  try { stat = fs.statSync(cwd); } catch { return null; }
  if (!stat.isDirectory()) return null;

  const r = await runGit(cwd, ['rev-parse', '--show-toplevel', '--git-common-dir', '--git-dir', '--is-inside-work-tree']);
  if (!r.ok) return null;
  const parts = r.out.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (parts.length < 4 || parts[3] !== 'true') return null;

  const root = realSafe(parts[0]);
  const commonDir = realSafe(path.resolve(cwd, parts[1]));
  const gitDir = realSafe(path.resolve(cwd, parts[2]));
  const isWorktree = !sameDir(gitDir, commonDir);
  const mainCwd = path.basename(commonDir).toLowerCase() === '.git' ? realSafe(path.dirname(commonDir)) : root;
  return { root, commonDir, gitDir, isWorktree, mainCwd };
}

async function gitStatus(cwd, { fresh = false } = {}) {
  const key = normKey(cwd);
  const now = Date.now();
  if (!fresh && statusCache.has(key)) {
    const hit = statusCache.get(key);
    if (now - hit.at < STATUS_TTL_MS) return hit.value;
  }

  const info = await repoInfo(cwd);
  if (!info) {
    const val = { isRepo: false, cwd: cwd || '' };
    setCache(key, val);
    return val;
  }

  const st = await runGit(cwd, ['status', '--porcelain=v1', '-b']);
  const parsed = parsePorcelain(st.out);
  let branch = parsed.branch;
  if (!branch || /^HEAD\b/.test(branch)) {
    const sha = await runGit(cwd, ['rev-parse', '--short', 'HEAD']);
    branch = sha.ok && sha.out.trim() ? `HEAD@${sha.out.trim()}` : 'HEAD';
  }

  let add = 0;
  let del = 0;
  if (!parsed.unborn) {
    const ns = await runGit(cwd, ['diff', 'HEAD', '--numstat']);
    if (ns.ok) {
      const s = parseNumstat(ns.out);
      add = s.add;
      del = s.del;
    }
  } else {
    const [cached, unstaged] = await Promise.all([
      runGit(cwd, ['diff', '--cached', '--numstat']),
      runGit(cwd, ['diff', '--numstat']),
    ]);
    const a = parseNumstat(cached.out);
    const b = parseNumstat(unstaged.out);
    add = a.add + b.add;
    del = a.del + b.del;
  }

  const value = {
    isRepo: true,
    cwd: realSafe(cwd),
    root: info.root,
    branch,
    ahead: parsed.ahead,
    behind: parsed.behind,
    add,
    del,
    files: parsed.files.length,
    untracked: parsed.untracked,
    dirty: parsed.files.length > 0,
    isWorktree: info.isWorktree,
    mainCwd: info.mainCwd,
  };
  setCache(key, value);
  return value;
}

function setCache(key, value) {
  if (statusCache.size >= STATUS_CACHE_MAX) {
    const oldest = statusCache.keys().next().value;
    statusCache.delete(oldest);
  }
  statusCache.set(key, { at: Date.now(), value });
}

function splitDiffByFile(rawDiff) {
  const out = [];
  const text = String(rawDiff || '');
  if (!text.trim()) return out;
  const chunks = text.split(/(?=^diff --git )/m).filter(s => s.trim());
  for (const chunk of chunks) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk);
    const filePath = m ? m[2] : 'unknown';
    let add = 0;
    let del = 0;
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+') && !line.startsWith('+++')) add++;
      else if (line.startsWith('-') && !line.startsWith('---')) del++;
    }
    const status = /^new file mode /m.test(chunk) ? 'added' : /^deleted file mode /m.test(chunk) ? 'deleted' : 'modified';
    out.push({ path: filePath, status, add, del, diff: chunk });
  }
  return out;
}

async function gitDiff(cwd) {
  const st = await gitStatus(cwd, { fresh: true });
  if (!st.isRepo) return { isRepo: false, branch: '', add: 0, del: 0, files: [], truncated: false };

  let raw = '';
  const headCheck = await runGit(cwd, ['rev-parse', '--verify', 'HEAD']);
  if (headCheck.ok) {
    const d = await runGit(cwd, ['diff', 'HEAD', '--no-color', '--unified=3'], { timeout: 12000, maxBuffer: 12 * 1024 * 1024 });
    raw = d.out;
  } else {
    const [a, b] = await Promise.all([
      runGit(cwd, ['diff', '--cached', '--no-color', '--unified=3']),
      runGit(cwd, ['diff', '--no-color', '--unified=3']),
    ]);
    raw = `${a.out}\n${b.out}`;
  }

  let truncated = false;
  if (Buffer.byteLength(raw, 'utf8') > DIFF_MAX_BYTES) {
    raw = raw.slice(0, DIFF_MAX_BYTES);
    truncated = true;
  }
  const files = splitDiffByFile(raw);

  // Also include untracked files (read small text files as '+' lines so new files show up in /diff).
  const por = await runGit(cwd, ['status', '--porcelain=v1']);
  const untrackedPaths = parsePorcelain(por.out).files.filter(f => f.xy === '??').map(f => f.path);
  let budget = Math.max(0, DIFF_MAX_BYTES - Buffer.byteLength(raw, 'utf8'));
  for (const rel of untrackedPaths.slice(0, 20)) {
    if (files.some(f => f.path === rel)) continue;
    const full = path.join(st.root, rel);
    let diff = '';
    let add = 0;
    try {
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.size <= UNTRACKED_FILE_MAX && budget > 0) {
        const buf = fs.readFileSync(full);
        if (!buf.includes(0)) {
          const lines = buf.toString('utf8').split(/\r?\n/);
          add = lines.length;
          diff = `@@ -0,0 +1,${lines.length} @@\n${lines.map(l => `+${l}`).join('\n')}`;
          budget -= Buffer.byteLength(diff, 'utf8');
        }
      }
    } catch { /* directory or unreadable */ }
    files.push({ path: rel, status: 'added', add, del: 0, diff });
  }

  const add = files.reduce((n, f) => n + (f.add || 0), 0);
  const del = files.reduce((n, f) => n + (f.del || 0), 0);
  return { isRepo: true, branch: st.branch, isWorktree: st.isWorktree, add, del, files, truncated };
}

async function listWorktrees(cwd) {
  const info = await repoInfo(cwd);
  if (!info) return [];
  const r = await runGit(info.mainCwd, ['worktree', 'list', '--porcelain']);
  if (!r.ok) return [];
  const entries = [];
  for (const block of r.out.split(/\r?\n\r?\n/)) {
    const wt = /^worktree (.+)$/m.exec(block);
    if (!wt) continue;
    const wtPath = realSafe(wt[1].trim());
    const br = /^branch refs\/heads\/(.+)$/m.exec(block);
    const head = /^HEAD ([0-9a-f]+)$/m.exec(block);
    const bare = /^bare$/m.test(block);
    entries.push({
      path: wtPath,
      branch: br ? br[1].trim() : null,
      head: head ? head[1].slice(0, 8) : null,
      bare,
      main: sameDir(wtPath, info.mainCwd),
    });
  }
  return entries;
}

async function ensureExclude(mainCwd, commonDir) {
  const ign = await runGit(mainCwd, ['check-ignore', '-q', '.claude/worktrees']);
  if (ign.ok) return;
  try {
    const exclPath = path.join(commonDir, 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclPath), { recursive: true });
    const existing = fs.existsSync(exclPath) ? fs.readFileSync(exclPath, 'utf8') : '';
    if (!/^\.claude\/worktrees\/?$/m.test(existing)) {
      const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
      fs.writeFileSync(exclPath, `${existing}${prefix}.claude/worktrees/\n`, 'utf8');
    }
  } catch { /* non-fatal */ }
}

async function createWorktree(cwd, { name = '', base = '' } = {}) {
  const info = await repoInfo(cwd);
  if (!info) throw new Error('This folder is not a git repository.');

  const headCheck = await runGit(info.mainCwd, ['rev-parse', '--verify', 'HEAD']);
  if (!headCheck.ok) throw new Error('Make at least one commit before creating a git worktree.');

  const baseSlug = slugify(name);
  const wtRoot = path.join(info.mainCwd, '.claude', 'worktrees');
  fs.mkdirSync(wtRoot, { recursive: true });
  await ensureExclude(info.mainCwd, info.commonDir);

  let slug = baseSlug;
  let branch = `ss/${slug}`;
  let wtPath = path.join(wtRoot, slug);
  for (let i = 2; i <= 15; i++) {
    const brExists = (await runGit(info.mainCwd, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])).ok;
    if (!brExists && !fs.existsSync(wtPath)) break;
    slug = `${baseSlug}-${i}`;
    branch = `ss/${slug}`;
    wtPath = path.join(wtRoot, slug);
  }

  const ref = String(base || '').trim() || 'HEAD';
  // Guard ref against leading hyphen option injection.
  if (ref.startsWith('-')) throw new Error('Invalid base ref.');
  const added = await runGit(info.mainCwd, ['worktree', 'add', '-b', branch, wtPath, ref], { timeout: 30000 });
  if (!added.ok) {
    throw new Error(added.err.trim() || 'Could not create the git worktree.');
  }

  const resolvedWt = realSafe(wtPath);
  clearCache(info.mainCwd);
  clearCache(cwd);
  clearCache(resolvedWt);
  return { ok: true, cwd: resolvedWt, branch, mainCwd: info.mainCwd, slug };
}

async function removeWorktree(cwd, wtPath, { force = false } = {}) {
  if (!wtPath || typeof wtPath !== 'string') throw new Error('Worktree path is required.');
  const info = await repoInfo(cwd || wtPath);
  if (!info) throw new Error('That folder is not inside a git repository.');

  const list = await listWorktrees(info.mainCwd);
  const hit = list.find(e => !e.main && sameDir(e.path, wtPath));
  if (!hit) throw new Error('That folder is not a linked git worktree of this repository.');

  if (!force) {
    const st = await runGit(hit.path, ['status', '--porcelain=v1']);
    if (st.ok && st.out.trim()) {
      const err = new Error('This worktree has uncommitted changes. Commit or stash them first, or choose force remove.');
      err.dirty = true;
      throw err;
    }
  }

  const args = ['worktree', 'remove', ...(force ? ['--force'] : []), hit.path];
  const rm = await runGit(info.mainCwd, args, { timeout: 20000 });
  if (!rm.ok) throw new Error(rm.err.trim() || 'Could not remove the git worktree.');

  clearCache(info.mainCwd);
  clearCache(hit.path);
  return { ok: true, removed: hit.path, branch: hit.branch, mainCwd: info.mainCwd };
}

module.exports = {
  gitStatus,
  gitDiff,
  listWorktrees,
  createWorktree,
  removeWorktree,
  clearCache,
  slugify,
};
