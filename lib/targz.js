'use strict';
// A small tar.gz reader for the skill packs downloaded from GitHub (codeload's tarballs): gunzip, then the
// ustar headers, with pax and GNU long names. It reads as it goes, so a 140 MB monorepo never sits in memory,
// and it trusts nothing in the archive: names that climb out of the folder, absolute names and links that
// point outside the pack make it refuse the whole download, and past the size and file-count limits it stops.
//
// Two ways to read one: listTarGz (every name, checked, plus the text of the few small files asked for) and
// extractTarGz (writes the files kept into a folder). Links are never made on disk: a link inside the pack
// becomes a copy of what it points at.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Readable, pipeline } = require('stream');

const BLOCK = 512;
const LIMITS = {
  tar: 2 * 1024 * 1024 * 1024,   // the archive unpacked, read as a stream (a gzip bomb stops here)
  entries: 200000,               // names in the archive, kept or not
  files: 20000,                  // files written
  bytes: 300 * 1024 * 1024,      // bytes written
  file: 64 * 1024 * 1024,        // one file
  meta: 1024 * 1024,             // one pax or long-name record
};
const bad = (status, message) => Object.assign(new Error(message), { status });
const clip = (s, n = 120) => { const t = String(s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const mb = n => `${Math.round(n / 1024 / 1024)} MB`;
const UNREADABLE = 'The download isn’t a readable tar.gz archive.';

// A number field: octal text, or base-256 when its top bit is set (for sizes over 8 GB).
function num(h, at, len) {
  if (h[at] & 0x80) { let n = h[at] & 0x7f; for (let i = at + 1; i < at + len; i++) n = n * 256 + h[i]; return n; }
  const end = h.indexOf(0, at);
  const s = h.toString('latin1', at, end >= at && end < at + len ? end : at + len).trim();
  if (!s) return 0;
  if (!/^[0-7]+$/.test(s)) throw bad(422, UNREADABLE);
  return parseInt(s, 8);
}
const str = (h, at, len) => { const end = h.indexOf(0, at); return h.toString('utf8', at, end >= at && end < at + len ? end : at + len); };
// The header's checksum: every byte summed, with the checksum field itself counted as spaces.
function checksumOk(h) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
  return sum === num(h, 148, 8);
}
// pax records: "<length> <key>=<value>\n", one after another.
function paxRecords(buf) {
  const out = {};
  let i = 0;
  while (i < buf.length) {
    const sp = buf.indexOf(0x20, i);
    if (sp < 0) break;
    const len = parseInt(buf.toString('latin1', i, sp), 10);
    if (!(len > 0) || i + len > buf.length) break;
    const rec = buf.toString('utf8', sp + 1, i + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

// Reads a tar stream piece by piece and calls visit(entry) for each real entry ({ name, kind, size,
// linkname, mode }, kind being file, dir, symlink, hardlink or other). visit returns a sink
// ({ write(buf), end() }) for the files whose contents it wants, or nothing to skip them.
function createTarParser(visit, limits) {
  let pending = Buffer.alloc(0), state = 'header', left = 0, pad = 0, sink = null;
  let metaKind = null, meta = null, local = {}, longName = null, longLink = null, count = 0, zeros = 0;
  const p = { done: false, globals: {} };

  function finishMeta() {
    const buf = Buffer.concat(meta || []);
    if (metaKind === 'x') local = paxRecords(buf);
    else if (metaKind === 'g') Object.assign(p.globals, paxRecords(buf));
    else if (metaKind === 'L') longName = buf.toString('utf8').replace(/\0+$/, '');
    else if (metaKind === 'K') longLink = buf.toString('utf8').replace(/\0+$/, '');
    metaKind = null; meta = null;
  }
  function afterData() { state = pad ? 'pad' : 'header'; }

  function startEntry(h) {
    const type = h[156] ? String.fromCharCode(h[156]) : '0';
    const size = num(h, 124, 12);
    pad = (BLOCK - (size % BLOCK)) % BLOCK;
    if (type === 'x' || type === 'g' || type === 'L' || type === 'K') {
      if (size > limits.meta) throw bad(413, 'The download has an oversized header in it, so it wasn’t opened.');
      metaKind = type; meta = []; left = size;
      if (!left) { finishMeta(); afterData(); } else state = 'data';
      return;
    }
    if (++count > limits.entries) throw bad(413, `The download has more than ${limits.entries} entries, so it wasn’t opened.`);
    let name = str(h, 0, 100);
    const prefix = h.toString('latin1', 257, 262) === 'ustar' ? str(h, 345, 155) : '';
    if (prefix) name = `${prefix}/${name}`;
    if (longName != null) name = longName;
    if (local.path != null) name = local.path;
    let linkname = str(h, 157, 100);
    if (longLink != null) linkname = longLink;
    if (local.linkpath != null) linkname = local.linkpath;
    const realSize = local.size != null && /^\d+$/.test(local.size) ? Number(local.size) : size;
    if (realSize !== size) pad = (BLOCK - (realSize % BLOCK)) % BLOCK;
    local = {}; longName = null; longLink = null;
    const kind = type === '0' || type === '7' ? 'file' : type === '5' ? 'dir' : type === '2' ? 'symlink' : type === '1' ? 'hardlink' : 'other';
    sink = visit({ name, kind, size: realSize, linkname, mode: num(h, 100, 8) }) || null;
    left = realSize;
    if (!left) { if (sink) { sink.end(); sink = null; } afterData(); } else state = 'data';
  }

  p.push = chunk => {
    if (p.done) return;
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    let off = 0;
    while (off < pending.length && !p.done) {
      if (state === 'header') {
        if (pending.length - off < BLOCK) break;
        const h = pending.subarray(off, off + BLOCK);
        off += BLOCK;
        if (h.every(b => b === 0)) { if (++zeros >= 2) p.done = true; continue; }
        zeros = 0;
        if (!checksumOk(h)) throw bad(422, 'The download is damaged (a tar header doesn’t add up).');
        startEntry(h);
      } else if (state === 'data') {
        const n = Math.min(left, pending.length - off);
        const piece = pending.subarray(off, off + n);
        off += n; left -= n;
        if (metaKind) meta.push(Buffer.from(piece)); else if (sink) sink.write(piece);
        if (!left) {
          if (metaKind) finishMeta(); else if (sink) { sink.end(); sink = null; }
          afterData();
        }
      } else {
        const n = Math.min(pad, pending.length - off);
        off += n; pad -= n;
        if (!pad) state = 'header';
      }
    }
    pending = off < pending.length ? Buffer.from(pending.subarray(off)) : Buffer.alloc(0);
  };
  p.finish = () => { if (state === 'data' && left > 0) throw bad(422, 'The download was cut short.'); };
  return p;
}

// Streams a .tar.gz (a file's path, or a Buffer) through the parser.
async function readTarGz(input, visit, limits = LIMITS) {
  const source = Buffer.isBuffer(input) ? Readable.from([input]) : fs.createReadStream(input);
  const gunzip = zlib.createGunzip();
  const out = pipeline(source, gunzip, () => { /* errors reach the loop below */ });
  const parser = createTarParser(visit, limits);
  let total = 0;
  try {
    for await (const chunk of out) {
      total += chunk.length;
      if (total > limits.tar) throw bad(413, `The download unpacks to more than ${mb(limits.tar)}, so it wasn’t opened.`);
      parser.push(chunk);
      if (parser.done) break;
    }
  } catch (err) {
    if (err.status) throw err;
    throw bad(422, UNREADABLE);
  } finally {
    gunzip.destroy();
    // (The file is closed before this returns: destroy() closes it a moment later, and on Windows a file still open
    // can't be deleted, so a failed download's folder, tarball and all, was left behind.)
    if (!source.closed) await new Promise(done => { const t = setTimeout(done, 2000); source.once('close', () => { clearTimeout(t); done(); }); source.destroy(); });
  }
  parser.finish();
  return { globals: parser.globals };
}

// ---------- names ----------

// An entry's name inside the pack, with the first `strip` folders taken off (codeload puts everything in
// "<owner>-<repo>-<sha>/"). '' is that top folder itself. Absolute names and ones that climb out refuse
// the whole download: GitHub never makes those, so the archive isn't what it claims to be.
function safeRel(name, strip = 0) {
  const n = String(name || '');
  if (n.includes('\0') || n.includes('\\')) throw bad(422, `The download has an odd name in it (${clip(n)}), so it wasn’t opened.`);
  if (n.startsWith('/') || /^[A-Za-z]:/.test(n)) throw bad(422, `The download has an absolute path in it (${clip(n)}), so it wasn’t opened.`);
  const parts = n.split('/').filter(x => x && x !== '.');
  if (parts.includes('..')) throw bad(422, `The download has a path that climbs out of its folder (${clip(n)}), so it wasn’t opened.`);
  return parts.slice(strip).join('/');
}
// Where a link inside the pack points, as a name inside the pack; null when it points outside it.
function linkTarget(rel, target) {
  const t = String(target || '');
  if (!t || t.includes('\0') || t.includes('\\') || t.startsWith('/') || /^[A-Za-z]:/.test(t)) return null;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), t));
  if (resolved === '..' || resolved.startsWith('../') || resolved === '.' || resolved.startsWith('/')) return null;
  return resolved;
}
// Names Windows can't save (CON, NUL, COM1…, a colon, a trailing dot or space): skipped, not refused.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const unwritable = rel => rel.split('/').some(p => RESERVED.test(p) || /[:<>"|?*]/.test(p) || /[. ]$/.test(p));
function inside(root, rel) {
  const abs = path.join(root, ...rel.split('/'));
  if (abs !== root && !abs.startsWith(root + path.sep)) throw bad(422, `The download has a path that climbs out of its folder (${clip(rel)}), so it wasn’t opened.`);
  return abs;
}

// ---------- the two readers ----------

// Every name in the archive, checked (an unsafe one refuses the download), and the text of the small
// files grab(rel) asks for. commit is GitHub's own note of the commit the archive was made from.
async function listTarGz(input, { strip = 1, grab = () => false, limits = LIMITS, maxText = 256 * 1024 } = {}) {
  const entries = [], texts = {};
  const visit = e => {
    const rel = safeRel(e.name, strip);
    if (!rel) return null;
    if (e.kind === 'symlink') {
      const target = linkTarget(rel, e.linkname);
      if (target == null) throw bad(422, `The download has a link (${clip(rel)}) pointing outside its folder, so it wasn’t opened.`);
      entries.push({ rel, kind: 'symlink', target });
      return null;
    }
    if (e.kind === 'hardlink') { entries.push({ rel, kind: 'hardlink', target: safeRel(e.linkname, strip) }); return null; }
    if (e.kind !== 'file' && e.kind !== 'dir') return null;
    entries.push({ rel, kind: e.kind, size: e.size });
    if (e.kind !== 'file' || e.size > maxText || !grab(rel)) return null;
    const parts = [];
    return { write: b => parts.push(Buffer.from(b)), end: () => { texts[rel] = Buffer.concat(parts).toString('utf8').replace(/^﻿/, ''); } };
  };
  const { globals } = await readTarGz(input, visit, limits);
  return { entries, texts, commit: globals.comment || null };
}

// Writes the files keep(rel) wants into dest. Links inside the pack become copies of what they point at;
// ones pointing outside refuse the download, as in listTarGz.
async function extractTarGz(input, dest, { strip = 1, keep = () => true, limits = LIMITS } = {}) {
  fs.mkdirSync(dest, { recursive: true });
  const root = path.resolve(dest);
  let files = 0, bytes = 0, fd = null;
  const links = [], skipped = [];
  const count = size => {
    if (size > limits.file) throw bad(413, `A file in the pack is too big (${mb(size)}).`);
    if (++files > limits.files) throw bad(413, `The pack has more than ${limits.files} files, so it wasn’t opened.`);
    bytes += size;
    if (bytes > limits.bytes) throw bad(413, `The pack is bigger than ${mb(limits.bytes)}, so it wasn’t opened.`);
  };
  const visit = e => {
    const rel = safeRel(e.name, strip);
    if (!rel || e.kind === 'dir') return null;
    if (e.kind === 'symlink') {
      const target = linkTarget(rel, e.linkname);
      if (target == null) throw bad(422, `The download has a link (${clip(rel)}) pointing outside its folder, so it wasn’t opened.`);
      if (keep(rel)) links.push({ rel, target });
      return null;
    }
    if (e.kind === 'hardlink') { const target = safeRel(e.linkname, strip); if (keep(rel)) links.push({ rel, target }); return null; }
    if (e.kind !== 'file' || !keep(rel)) return null;
    if (unwritable(rel)) { skipped.push({ path: rel, why: 'Its name can’t be saved on this computer.' }); return null; }
    count(e.size);
    const abs = inside(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fd = fs.openSync(abs, 'w');
    // A script marked runnable stays runnable on a Mac (Windows has no such mark).
    if (process.platform !== 'win32' && (e.mode & 0o111)) try { fs.fchmodSync(fd, 0o755); } catch { /* left as is */ }
    return { write: b => fs.writeSync(fd, b), end: () => { fs.closeSync(fd); fd = null; } };
  };
  let globals;
  try { ({ globals } = await readTarGz(input, visit, limits)); }
  finally { if (fd != null) try { fs.closeSync(fd); } catch { /* closed */ } }
  // Links last, once what they point at is there. A link to a folder that holds the link itself is skipped.
  for (const l of links) {
    try {
      if (unwritable(l.rel)) throw new Error('name');
      const src = inside(root, l.target), dst = inside(root, l.rel);
      const st = fs.statSync(src);
      if (st.isFile()) {
        count(st.size);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      } else if (st.isDirectory() && !`${l.rel}/`.startsWith(`${l.target}/`)) {
        const walk = d => { for (const ent of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, ent.name); if (ent.isDirectory()) walk(p); else if (ent.isFile()) count(fs.statSync(p).size); } };
        walk(src);
        fs.cpSync(src, dst, { recursive: true });
      } else throw new Error('loop');
    } catch (err) {
      if (err.status) throw err;
      skipped.push({ path: l.rel, why: 'It’s a link to something not in the pack.' });
    }
  }
  return { files, bytes, skipped, commit: (globals && globals.comment) || null };
}

module.exports = { listTarGz, extractTarGz, readTarGz, safeRel, linkTarget, LIMITS };
