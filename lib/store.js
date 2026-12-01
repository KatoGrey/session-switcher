'use strict';
// Small, crash-safe JSON storage helpers.

const fs = require('fs');
const path = require('path');

function readJson(p, fallback = null) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

// Reads a JSON file the app owns. A corrupt file is set aside (never deleted); the last good
// backup is used if there is one, otherwise the fallback.
function loadOwnJson(p, fallback, log) {
  const st = statOrNull(p);
  if (!st) return fallback;
  if (!st.isFile()) { if (log) log(`${p} isn’t a file; ignoring it.`); return fallback; } // never move a folder aside
  try {
    const value = JSON.parse(fs.readFileSync(p, 'utf8'));
    remember(p, st);
    return value;
  } catch (err) {
    const aside = `${p}.corrupt-${Date.now()}`;
    try { fs.renameSync(p, aside); } catch { /* leave it */ }
    const backup = readJson(`${p}.bak`);
    if (backup) {
      try { fs.copyFileSync(`${p}.bak`, p); } catch { /* use it from memory anyway */ }
      if (log) log(`${path.basename(p)} was damaged (${err.message}); restored the last good copy. The damaged file is ${path.basename(aside)}.`);
      return backup;
    }
    if (log) log(`Could not read ${path.basename(p)} (${err.message}); moved it to ${path.basename(aside)} and started fresh.`);
    return fallback;
  }
}

// Files this copy of the app has read whole or written itself, by their date and size when it did. One that
// still matches is known to be good, so keeping a backup of it needn't read it all again first.
const knownGood = new Map();   // path -> "mtime:size"
const stampOf = st => `${st.mtimeMs}:${st.size}`;
const remember = (p, st) => { knownGood.delete(p); knownGood.set(p, stampOf(st)); if (knownGood.size > 500) knownGood.delete(knownGood.keys().next().value); };

// Writes to a temp file and renames over the target, so a crash never leaves a half-written file. The temp
// file is pushed all the way to the disk before the rename: otherwise, after a power cut, Windows can leave
// the renamed file full of zeros, and everything in it would start empty. A write that fails (a full disk)
// leaves no temp file behind.
// With keepBackup, the previous good version is kept as <file>.bak. That's cheap: a file this copy wrote or
// read itself isn't read again to check it, it's just copied.
// mode: the file's permissions where that means something (0o600: only you). compact: no indenting.
function writeJsonAtomic(p, data, { keepBackup = false, mode, compact = false } = {}) {
  if (keepBackup) {
    const st = statOrNull(p);
    if (st && st.isFile() && (knownGood.get(p) === stampOf(st) || readJson(p))) { try { fs.copyFileSync(p, `${p}.bak`); } catch { /* best effort */ } }
  }
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  const text = compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w', mode);
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = null;
  } catch (err) {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* gone */ } }
    try { fs.unlinkSync(tmp); } catch { /* never made */ }
    throw err;
  }
  // OneDrive (or a virus scanner) can hold the file for a moment: try again for about a second.
  for (let tries = 0; ; tries++) {
    try { fs.renameSync(tmp, p); break; } catch (err) {
      if (tries < 10 && ['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); continue; }
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      throw err;
    }
  }
  const st = statOrNull(p);
  if (st) remember(p, st);
  // On a Mac or Linux the rename itself is only certain once the folder is flushed too (Windows can't, and needn't).
  if (process.platform !== 'win32') { try { const d = fs.openSync(path.dirname(p), 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* best effort */ } }
}

// Temp files a write left behind when the app was killed mid-save (writeJsonAtomic's own <file>.<pid>.<time>.tmp
// names only), once they're over an hour old. Returns how many went.
function cleanTempFiles(dir, olderThanMs = 60 * 60 * 1000, now = Date.now()) {
  let gone = 0, names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    if (!/\.\d+\.\d{10,}\.tmp$/.test(name)) continue;
    const f = path.join(dir, name), st = statOrNull(f);
    if (!st || !st.isFile() || now - st.mtimeMs < olderThanMs) continue;
    try { fs.unlinkSync(f); gone++; } catch { /* in use */ }
  }
  return gone;
}

const statOrNull = p => { try { return fs.statSync(p); } catch { return null; } };
const lstatOrNull = p => { try { return fs.lstatSync(p); } catch { return null; } };
const realOrNull = p => { try { return fs.realpathSync(p); } catch { return null; } };

module.exports = { readJson, loadOwnJson, writeJsonAtomic, cleanTempFiles, statOrNull, lstatOrNull, realOrNull };
