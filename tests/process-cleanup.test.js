'use strict';
// Nothing the app starts is left running behind it: stopping something stops what it started too, on
// Windows (taskkill /T, which must outlive the app) and on a Mac or Linux (a process group of its own).
// Mac and Linux can't run here, so their side is checked with stand-ins for spawn and process.kill.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const cp = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(fn, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(50); } return fn(); }
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-cleanup-')); t.after(() => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows still holds it a moment after a process in it ends: it's in temp */ } }); return d; };
// A real process this test starts writes its id to this file, kept outside the test's folder (which may be
// removed first), so it's ended at the end whatever happened (only ever our own).
function ours(t) {
  const pidFile = path.join(os.tmpdir(), `ss-cleanup-${process.pid}-${Math.random().toString(36).slice(2, 8)}.pid`);
  t.after(() => { try { const pid = Number(fs.readFileSync(pidFile, 'utf8')); if (alive(pid)) process.kill(pid); } catch { /* never started */ } fs.rmSync(pidFile, { force: true }); });
  return pidFile;
}

// A stand-in child process.
function fakeChild(pid) {
  const c = new EventEmitter();
  Object.assign(c, { pid, exitCode: null, signalCode: null, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kills: [], unref() {} });
  c.kill = sig => { c.kills.push(sig || 'SIGTERM'); return true; };
  return c;
}
// process.kill as a Mac would answer it: a group (negative id) is there until it's ended.
function fakeGroups(t, { endsOnTerm = false } = {}) {
  const g = { alive: true, calls: [] };
  t.mock.method(process, 'kill', (pid, sig) => {
    g.calls.push([pid, sig]);
    if (sig === 0) { if (pid < 0 && g.alive) return true; throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' }); }
    if (pid < 0 && !g.alive) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    if (sig === 'SIGKILL' || (endsOnTerm && sig === 'SIGTERM')) g.alive = false;
    return true;
  });
  return g;
}
// Fresh copies of these files, loaded (and left) as if on another system; put back afterwards.
function load(t, files, platform) {
  const was = Object.getOwnPropertyDescriptor(process, 'platform'), PATH = process.env.PATH;
  const resolved = files.map(f => require.resolve(f)), saved = resolved.map(f => [f, require.cache[f]]);
  for (const f of resolved) delete require.cache[f];
  if (platform) Object.defineProperty(process, 'platform', { ...was, value: platform });
  t.after(() => { Object.defineProperty(process, 'platform', was); for (const [f, m] of saved) { if (m) require.cache[f] = m; else delete require.cache[f]; } });
  try { return resolved.map(f => require(f)); } finally { process.env.PATH = PATH; }
}

/* ---------- lib/system.js: killTree ---------- */

test('Windows: a taskkill started as the app quits still finishes (it is not ended with the app)', { skip: !WIN && 'Windows only' }, async t => {
  const pidFile = ours(t), dir = tmp(t);   // (in this order: its process is ended before its folder goes)
  fs.writeFileSync(path.join(dir, 'grand.js'), "require('fs').writeFileSync(process.env.PIDFILE, String(process.pid)); setInterval(() => {}, 1000);\n");
  // A stand-in for the app: starts a dev server the way the app does (cmd.exe, then what it runs), stops it
  // and quits, as server.js does (exitAfterStop): once taskkill says it's done, at most 3.5 s on, and no sooner
  // than 300 ms. Windows then ends everything the stand-in started itself, cmd.exe included. (Measured: a
  // taskkill inside the app's group lost that race even at 300 ms; quitting at once loses either way: cmd.exe
  // is gone before taskkill can follow it. A busy machine lost it at a bare 300 ms too, hence the wait.)
  fs.writeFileSync(path.join(dir, 'app.js'), [
    "const sys = require(process.env.SYS), fs = require('fs');",
    "const c = require('child_process').spawn('cmd.exe', ['/d', '/s', '/c', 'node grand.js'], { cwd: process.env.DIR, windowsHide: true, stdio: 'ignore' });",
    'const t0 = Date.now();',
    "const wait = ms => new Promise(r => setTimeout(r, ms));",
    "const look = () => { if (fs.existsSync(process.env.PIDFILE)) { Promise.all([Promise.race([sys.killTree(c), wait(3500)]), wait(300)]).then(() => process.exit(0)); return; } if (Date.now() - t0 > 15000) process.exit(3); setTimeout(look, 50); };",
    'look();', ''].join('\n'));
  const r = cp.spawnSync(process.execPath, [path.join(dir, 'app.js')], { env: { ...process.env, SYS: require.resolve('../lib/system'), DIR: dir, PIDFILE: pidFile }, windowsHide: true, timeout: 30000 });
  assert.equal(r.status, 0, String(r.stderr));
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(await until(() => !alive(pid), 5000), 'what cmd.exe started is gone too, though the app quit straight after asking');
});

test('Windows: killTree says when the whole tree has gone', { skip: !WIN && 'Windows only' }, async t => {
  const pidFile = ours(t), dir = tmp(t);   // (in this order: its process is ended before its folder goes)
  fs.writeFileSync(path.join(dir, 'grand.js'), "require('fs').writeFileSync(process.env.PIDFILE, String(process.pid)); setInterval(() => {}, 1000);\n");
  const c = cp.spawn('cmd.exe', ['/d', '/s', '/c', 'node grand.js'], { cwd: dir, windowsHide: true, stdio: 'ignore', env: { ...process.env, PIDFILE: pidFile } });
  assert.ok(await until(() => fs.existsSync(pidFile), 10000));
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  const t0 = Date.now();
  await require('../lib/system').killTree(c);
  assert.ok(Date.now() - t0 < 6000, 'it waits at most about 3 s (more on a busy machine)');
  assert.ok(await until(() => !alive(pid), 5000), 'gone by the time it says so');
});

test('Mac/Linux: killTree ends the group, even after its shell has gone, and outright when it ignores the request', async t => {
  const [sys] = load(t, ['../lib/system'], 'darwin');
  let g = fakeGroups(t);
  // The shell has gone, but something it started is still in the group and ignores SIGTERM.
  const gone = Object.assign(fakeChild(4242), { exitCode: 0 });
  const t0 = Date.now();
  await sys.killTree(gone, { group: true, hardAfterMs: 300 });
  assert.deepEqual(g.calls.filter(c => c[1] !== 0), [[-4242, 'SIGTERM'], [-4242, 'SIGKILL']]);
  assert.ok(Date.now() - t0 >= 300, 'the hard kill waits its turn');
  // A group that goes when asked isn't killed outright.
  t.mock.restoreAll(); g = fakeGroups(t, { endsOnTerm: true });
  await sys.killTree(fakeChild(4343), { group: true, hardAfterMs: 300 });
  assert.deepEqual(g.calls.filter(c => c[1] !== 0), [[-4343, 'SIGTERM']]);
  // Without group, an ended process is left alone (its id may already be someone else's).
  t.mock.restoreAll(); g = fakeGroups(t);
  await sys.killTree(Object.assign(fakeChild(4444), { exitCode: 0 }));
  assert.deepEqual(g.calls, []);
  // Not a group of its own: the process itself is asked.
  t.mock.restoreAll(); g = fakeGroups(t); g.alive = false;
  const lone = fakeChild(4545);
  await sys.killTree(lone);
  assert.deepEqual(lone.kills, ['SIGTERM']);
});

test('Mac/Linux: runCapture runs its shell as a group, and a time-out ends that group', async t => {
  const child = fakeChild(5151), opts = [];
  t.mock.method(cp, 'spawn', (cmd, args, o) => { opts.push(o); return child; });
  const [sys] = load(t, ['../lib/system'], 'darwin');
  const g = fakeGroups(t, { endsOnTerm: true });
  const r = await sys.runCapture('sleep 100', { timeoutMs: 100 });
  assert.equal(r.timedOut, true);
  assert.equal(opts[0].detached, true);
  assert.deepEqual(g.calls.filter(c => c[1] !== 0)[0], [-5151, 'SIGTERM']);
});

/* ---------- lib/runner.js ---------- */

test('Mac/Linux: stopping a run still kills a group that ignores SIGTERM after the shell has gone', async t => {
  const child = fakeChild(6262), opts = [];
  t.mock.method(cp, 'spawn', (cmd, o) => { opts.push(o); return child; });
  const [, { createRunner }] = load(t, ['../lib/system', '../lib/runner'], 'linux');
  const g = fakeGroups(t);
  const dir = tmp(t), run = createRunner({ dataDir: tmp(t) });
  run.setCommand(dir, 'npm run dev');
  run.start(dir);
  assert.equal(opts[0].detached, true, 'a group of its own');
  const stopped = run.stop(dir);
  // The shell ends at once; the dev server under it carries on.
  child.exitCode = 0; child.emit('exit', 0);
  const t0 = Date.now();
  const st = await stopped;
  assert.equal(st.running, false);
  assert.ok(Date.now() - t0 >= 3500, 'it waited for the group');
  assert.deepEqual(g.calls.filter(c => c[1] !== 0), [[-6262, 'SIGTERM'], [-6262, 'SIGKILL']], 'killed outright, though the shell had already exited');
});

test('Mac/Linux: stopAll asks every run to stop and says when they have', async t => {
  const child = fakeChild(6363);
  t.mock.method(cp, 'spawn', () => child);
  const [, { createRunner }] = load(t, ['../lib/system', '../lib/runner'], 'linux');
  const g = fakeGroups(t, { endsOnTerm: true });
  const dir = tmp(t), run = createRunner({ dataDir: tmp(t) });
  run.setCommand(dir, 'npm run dev'); run.start(dir);
  const p = run.stopAll();
  assert.ok(p && typeof p.then === 'function', 'a promise, for a caller that can wait');
  await p;
  assert.deepEqual(g.calls.filter(c => c[1] !== 0), [[-6363, 'SIGTERM']]);
});

test('Windows: stopAll ends a run with what its shell started, and says when', { skip: !WIN && 'Windows only' }, async t => {
  const { createRunner } = require('../lib/runner');
  const pidFile = ours(t), dir = tmp(t);   // (in this order: its process is ended before its folder goes)
  fs.writeFileSync(path.join(dir, 'srv.js'), `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);\n`);
  const run = createRunner({ dataDir: tmp(t) });
  run.setCommand(dir, 'node srv.js'); run.start(dir);
  assert.ok(await until(() => fs.existsSync(pidFile), 10000));
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  await run.stopAll();
  assert.ok(await until(() => !alive(pid), 1000), 'the server under cmd.exe is gone');
});

/* ---------- lib/gemini.js ---------- */

test('Gemini: agy runs as a group of its own on a Mac or Linux (not on Windows)', async t => {
  const opts = [];
  t.mock.method(cp, 'spawn', (cmd, args, o) => { opts.push(o); return fakeChild(1); });
  const [{ spawnAgyBin }] = load(t, ['../lib/gemini']);
  const was = Object.getOwnPropertyDescriptor(process, 'platform');
  for (const platform of ['darwin', 'win32']) {
    Object.defineProperty(process, 'platform', { ...was, value: platform });
    try { spawnAgyBin(path.join(os.tmpdir(), 'agy'), ['--version'], { windowsHide: true }); } finally { Object.defineProperty(process, 'platform', was); }
  }
  assert.equal(opts[0].detached, true);
  assert.equal(opts[1].detached, false);
});

test('Gemini: its list of chats is written whole, and a damaged one is put aside', t => {
  const { createGemini } = require('../lib/gemini');
  const dir = tmp(t), file = path.join(dir, 'gemini-chats.json');
  fs.writeFileSync(file, '{"half": ');
  const g = createGemini({ chats: {}, getConfig: () => ({}), dataDir: dir });
  assert.ok(fs.readdirSync(dir).some(f => f.startsWith('gemini-chats.json.corrupt-')), 'the damaged file is kept aside');
  g.noteChat('abc', { cwd: dir });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).abc.cwd, dir);
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')), [], 'no half-written file left');
});

/* ---------- lib/routines.js ---------- */

test('Windows: a watcher’s command gives up at its time limit even when what it started holds its output', { skip: !WIN && 'Windows only' }, async t => {
  const { runCommand } = require('../lib/routines');
  const pidFile = ours(t), dir = tmp(t);   // (in this order: its process is ended before its folder goes)
  fs.writeFileSync(path.join(dir, 'hang.js'), `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);\n`);
  const t0 = Date.now();
  await assert.rejects(runCommand('node hang.js', dir, 2000), /longer than 2 seconds/);
  assert.ok(Date.now() - t0 < 10000, 'it gave up on time (not held by what it started)');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(await until(() => !alive(pid), 10000), 'and what it started is gone');
});

test('Mac/Linux: quitting ends outright, within the time it gives, a group that ignores being asked to stop', async t => {
  const [sys] = load(t, ['../lib/system'], 'linux');
  const g = fakeGroups(t);   // (it ignores SIGTERM)
  const child = fakeChild(8181);
  const asked = sys.killTree(child, { group: true });   // as a chat's stop does: asked only
  await new Promise(r => setTimeout(r, 150));
  assert.ok(!g.calls.some(c => c[1] === 'SIGKILL'), 'asked only, at first');
  const t0 = Date.now();
  await sys.finishStopping(300);
  assert.ok(g.calls.some(c => c[0] === -8181 && c[1] === 'SIGKILL'), 'ended outright when the app quits');
  assert.ok(Date.now() - t0 < 2000, 'within the time it gives');
  assert.equal(await asked, true, 'and it says it has gone');
  await sys.finishStopping(300);   // nothing left to finish
});

test('Mac/Linux: stopping a group already being stopped joins it, keeping the sooner forced end', async t => {
  const [sys] = load(t, ['../lib/system'], 'linux');
  const g = fakeGroups(t);   // (it ignores SIGTERM)
  const child = fakeChild(8282);
  const first = sys.killTree(child, { group: true });                       // asked only
  const second = sys.killTree(child, { group: true, hardAfterMs: 200 });    // then: ended outright at 0.2 s
  assert.equal(await second, true, 'it says it has gone');
  assert.ok(g.calls.some(c => c[0] === -8282 && c[1] === 'SIGKILL'), 'the sooner forced end held');
  assert.equal(await first, true, 'and the first stop hears it too');
});

test('Mac/Linux: a watcher’s command is a group of its own, ended at the time limit even if the output never closes', async t => {
  const child = fakeChild(7171), opts = [];
  t.mock.method(cp, 'spawn', (file, args, o) => { opts.push(o); return child; });   // its output never closes
  const [, { runCommand }] = load(t, ['../lib/system', '../lib/routines'], 'linux');
  const g = fakeGroups(t, { endsOnTerm: true });
  await assert.rejects(runCommand('tail -f x', tmp(t), 100), /longer than/);
  assert.equal(opts[0].detached, true);
  assert.deepEqual(g.calls.filter(c => c[1] !== 0)[0], [-7171, 'SIGTERM']);
  assert.ok(child.stdout.destroyed, 'its output is let go');
});

/* ---------- lib/subagents.js: the relay ---------- */

test('subagent relay: stopping it stops the Codex run under it', { skip: WIN && 'Windows ends a script without letting it run its own stop' }, async t => {
  const sub = require('../lib/subagents');
  const pidFile = ours(t), dir = tmp(t);   // (in this order: its process is ended before its folder goes)
  const codex = path.join(dir, 'codex');
  fs.writeFileSync(codex, `#!/bin/sh\nsleep 300 &\necho $! > ${JSON.stringify(pidFile)}\nwait\n`, { mode: 0o755 });
  const files = sub.pluginFiles({ defaults: {}, roster: [{ name: 'cx', engine: 'codex', description: 'x', model: '', effort: '', tools: 'read', prompt: '' }] }, { codex: { command: codex } }, dir);
  const plugin = path.join(dir, 'plugin');
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(plugin, name)), { recursive: true }); fs.writeFileSync(path.join(plugin, name), text); }
  fs.writeFileSync(path.join(dir, 'task.txt'), 'x');
  const relay = cp.spawn(process.execPath, [path.join(plugin, 'relay.js'), 'cx', path.join(dir, 'task.txt')], { cwd: dir, stdio: 'ignore' });
  t.after(() => { try { relay.kill('SIGKILL'); } catch { /* gone */ } });
  assert.ok(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim(), 10000));
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  const ended = new Promise(r => relay.once('exit', r));
  relay.kill('SIGTERM');
  await ended;
  assert.ok(await until(() => !alive(pid), 3000), 'what the relay started is gone too');
});

test('subagent relay: a still-valid script that stops its whole tree at the time limit and when it is ended', () => {
  const relay = require('../lib/subagents').pluginFiles({ defaults: {}, roster: [{ name: 'cx', engine: 'codex', description: 'x', model: '', effort: '', tools: 'read', prompt: '' }] }, {}, '/x')['relay.js'];
  const file = path.join(os.tmpdir(), `ss-relay-check-${process.pid}.js`);
  fs.writeFileSync(file, relay);
  try { cp.execFileSync(process.execPath, ['--check', file]); } finally { fs.rmSync(file, { force: true }); }
  assert.match(relay, /spawn\('sh', \['-c', line\], \{ \.\.\.opts, detached: true \}\)/, 'sh is a group of its own');
  assert.match(relay, /'\/T', '\/F'\], \{ windowsHide: true, stdio: 'ignore', detached: true \}/, 'Windows: taskkill /T, outliving the relay');
  assert.match(relay, /for \(const sig of \['SIGTERM', 'SIGHUP', 'SIGINT'\]\)/);
  assert.doesNotMatch(relay, /p\.kill\(\); \} catch \{\} \}, 20 \* 60000/, 'the time limit no longer ends only the shell');
});

/* ---------- lib/lite-signin.js ---------- */

function signinSetup(t, mod) {
  const dir = tmp(t), was = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = dir;   // its link-catching script goes here, not in the real temp folder
  t.after(() => { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const s = mod.createSignin({ config: () => ({ claudeCommand: 'claude', prefs: {} }), acc: { findAccount: () => ({ id: 'a', name: 'A', isDefault: true }), ensureLinks() {} } });
  return s;
}

test('Lite sign-in (Windows): quitting ends a sign-in under way with what it started', { skip: !WIN && 'Windows only' }, async t => {
  const child = fakeChild(8181), kills = [];
  t.mock.method(cp, 'spawn', (cmd, args) => { if (cmd === 'taskkill') { kills.push(args); return new EventEmitter(); } return child; });
  const mod = require('../lib/lite-signin');
  const s = signinSetup(t, mod);
  const started = s.start('a');
  mod.stopAll();
  const v = await started;
  assert.deepEqual(kills, [['/pid', '8181', '/T', '/F']]);
  assert.equal(v.state, 'failed');
  mod.stopAll();
  assert.equal(kills.length, 1, 'once only');
});

test('Lite sign-in (Mac): quitting ends the sign-in’s whole group, not 10 minutes later', async t => {
  const child = fakeChild(8282), opts = [];
  t.mock.method(cp, 'spawn', (cmd, args, o) => { opts.push(o); return child; });
  const [mod] = load(t, ['../lib/lite-signin'], 'darwin');
  const g = fakeGroups(t, { endsOnTerm: true });
  const s = signinSetup(t, mod);
  const started = s.start('a');
  assert.equal(opts[0].detached, true);
  mod.stopAll();
  assert.equal((await started).state, 'failed');
  assert.deepEqual(g.calls, [[-8282, 'SIGTERM']]);
});

/* ---------- desktop/shell/foreground.js ---------- */

// (Desktop app code: not beside the tests in an installed copy, where the nightly self-check runs them.)
const SHELL_HERE = fs.existsSync(path.join(__dirname, '..', 'desktop', 'shell'));
test('Companion’s watcher: an old PowerShell that ends late doesn’t orphan the new one', { skip: (!WIN && 'Windows only') || (!SHELL_HERE && 'not beside the tests in an installed copy') }, async t => {
  const made = [];
  t.mock.method(cp, 'spawn', () => {
    const c = fakeChild(9000 + made.length);
    c.stdin.on('data', d => { if (String(d).includes('now')) c.stdout.write('{"title":"x","path":"C:\\\\Games\\\\game.exe"}\n'); });
    made.push(c);
    return c;
  });
  const [{ createFront }] = load(t, ['../desktop/shell/foreground']);
  const f = createFront();
  f.start(); f.stop(); f.start();
  assert.equal(made.length, 2);
  made[0].emit('exit', 0);   // the first one ends only now
  const v = await f.now(500);
  assert.equal(made.length, 2, 'no third one started: the second is still the one in use');
  assert.equal(v && v.process, 'game', 'and it answers');
  f.stop();
});
