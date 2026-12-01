'use strict';
// The app's own files (lib/store.js): saved whole or not at all, pushed to the disk before they replace the
// last copy, a damaged one set aside, and nothing left behind when a save fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../lib/store');

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-store-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const temps = dir => fs.readdirSync(dir).filter(f => f.endsWith('.tmp'));

test('store: a save is pushed to the disk before it replaces the file', t => {
  const dir = tmp(t), file = path.join(dir, 'groups.json');
  const realSync = fs.fsyncSync, realRename = fs.renameSync, order = [];
  fs.fsyncSync = fd => { order.push('flush'); return realSync(fd); };
  fs.renameSync = (a, b) => { order.push('rename'); return realRename(a, b); };
  try { store.writeJsonAtomic(file, { a: 1 }); } finally { fs.fsyncSync = realSync; fs.renameSync = realRename; }
  assert.deepEqual(order.slice(0, 2), ['flush', 'rename']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 1 });
  assert.deepEqual(temps(dir), []);
});

test('store: a save that fails part way (a full disk) leaves the old file and no temp file', t => {
  const dir = tmp(t), file = path.join(dir, 'chat-prefs.json');
  store.writeJsonAtomic(file, { keep: true });
  const realSync = fs.fsyncSync;
  fs.fsyncSync = () => { throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); };
  try { assert.throws(() => store.writeJsonAtomic(file, { keep: false }), /no space left/); } finally { fs.fsyncSync = realSync; }
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { keep: true });
  assert.deepEqual(temps(dir), [], 'the temp file went too');
});

test('store: a file left all zeros is set aside and the backup is used', t => {
  const dir = tmp(t), file = path.join(dir, 'names.json'), said = [];
  store.writeJsonAtomic(file, { v: 1 }, { keepBackup: true });
  store.writeJsonAtomic(file, { v: 2 }, { keepBackup: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { v: 1 });
  fs.writeFileSync(file, Buffer.alloc(32));   // what NTFS can leave after a power cut
  assert.deepEqual(store.loadOwnJson(file, {}, m => said.push(m)), { v: 1 });
  assert.equal(fs.readdirSync(dir).filter(f => f.startsWith('names.json.corrupt-')).length, 1);
  assert.match(said.join(' '), /restored the last good copy/);
});

test('store: keeping a backup doesn’t read the file again when this copy wrote it, and never backs up a damaged one', t => {
  const dir = tmp(t), file = path.join(dir, 'history.json');
  store.writeJsonAtomic(file, { v: 1 });
  const realRead = fs.readFileSync; let reads = 0;
  fs.readFileSync = (...a) => { if (a[0] === file) reads++; return realRead(...a); };
  try { store.writeJsonAtomic(file, { v: 2 }, { keepBackup: true }); } finally { fs.readFileSync = realRead; }
  assert.equal(reads, 0, 'copied, not read and checked');
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { v: 1 });
  // Changed by something else since: it's checked before it's trusted, and a bad one isn't kept.
  fs.writeFileSync(file, '{"v": 3, broken');
  store.writeJsonAtomic(file, { v: 4 }, { keepBackup: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { v: 1 }, 'the good backup stays');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 4 });
});

test('store: compact and private saves, as before otherwise', t => {
  const dir = tmp(t), file = path.join(dir, 'linear.json');
  store.writeJsonAtomic(file, { a: [1] }, { compact: true, mode: 0o600 });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":[1]}');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'readable only by you');
  store.writeJsonAtomic(file, { a: [1] });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "a": [\n    1\n  ]\n}');
});

test('store: temp files left by a save the app was killed in the middle of are cleared once they’re old', t => {
  const dir = tmp(t), old = Date.now() - 2 * 60 * 60 * 1000;
  const stale = path.join(dir, 'groups.json.1234.1764500000000.tmp'), fresh = path.join(dir, 'groups.json.1234.1764590000000.tmp');
  const other = path.join(dir, 'someone-else.tmp'), mine = path.join(dir, 'groups.json');
  for (const f of [stale, fresh, other, mine]) fs.writeFileSync(f, '{}');
  for (const f of [stale, other, mine]) fs.utimesSync(f, old / 1000, old / 1000);
  assert.equal(store.cleanTempFiles(dir), 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['groups.json', 'groups.json.1234.1764590000000.tmp', 'someone-else.tmp'], 'only the app’s own, and only old ones');
  assert.equal(store.cleanTempFiles(path.join(dir, 'missing')), 0);
});
