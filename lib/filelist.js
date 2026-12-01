'use strict';
// A project's files, for @ mentions in the message box: what git knows about (tracked, plus new
// files it isn't told to ignore), or, without git, a walk that skips the usual build and package
// folders. Paths are relative, with forward slashes. Kept for 30 seconds per folder, for the last few folders
// only (each list can be 20,000 paths, and a new worktree per PR is a new folder): the one used longest ago
// goes first, and none is kept once it's out of date.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const MAX = 20000;
const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', '.venv', 'venv', '__pycache__', '.cache', 'target', 'bin', 'obj', '.idea', '.vs', 'coverage']);
const FRESH_MS = 30000, FOLDERS = 8;
const cache = new Map();   // folder -> { at, files }, the one used longest ago first
let sweep = null;

function gitFiles(cwd) {
  return new Promise(resolve => execFile('git', ['-C', cwd, 'ls-files', '-co', '--exclude-standard', '-z'], { timeout: 15000, windowsHide: true, maxBuffer: 64 << 20 }, (err, out) => {
    if (err) return resolve(null);
    resolve(String(out).split('\0').filter(Boolean).slice(0, MAX));
  }));
}
// Folder by folder without holding the app up meanwhile (a big folder of pictures took it a while).
async function walk(cwd) {
  const out = [];
  const go = async (dir, rel, depth) => {
    if (out.length >= MAX || depth > 8) return;
    let ents = [];
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= MAX) return;
      if (e.name.startsWith('.') && e.name !== '.github') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) await go(path.join(dir, e.name), r, depth + 1); } else if (e.isFile()) out.push(r);
    }
  };
  await go(cwd, '', 0);
  return out;
}
// Lets go of lists that are out of date (they'd be listed again anyway), every so often while any are kept.
// The timer never keeps the app running.
function forgetOld(now = Date.now()) {
  for (const [k, e] of cache) if (now - e.at >= FRESH_MS) cache.delete(k);
  clearTimeout(sweep); sweep = null;
  if (cache.size) { sweep = setTimeout(forgetOld, FRESH_MS); sweep.unref?.(); }
}
async function listFiles(cwd) {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < FRESH_MS) { cache.delete(cwd); cache.set(cwd, hit); return hit.files; }
  const files = (await gitFiles(cwd)) || await walk(cwd);
  cache.delete(cwd);
  cache.set(cwd, { at: Date.now(), files });
  while (cache.size > FOLDERS) cache.delete(cache.keys().next().value);
  if (!sweep) forgetOld();
  return files;
}

module.exports = { listFiles, cached: () => [...cache.keys()] };
