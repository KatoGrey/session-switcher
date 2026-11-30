'use strict';
// Nothing a test run starts outlives it. On a Mac, the nightly self-check's time limit once ended only
// tests/run.js: the hidden browsers it had open, and the copy of the app they talked to, ran on for nine
// days, chiming several times a second. Each check here kills the way that did (no code of its own runs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { startRun, leftoverBrowsers } = require('../lib/selfcheck');

const APP = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms) { for (const end = Date.now() + ms; Date.now() < end;) { if (await fn()) return true; await sleep(200); } return !!(await fn()); }
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
// The first JSON line a child prints.
function said(child, ms) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error(`nothing said within ${ms} ms: ${buf}`)), ms);
    child.stdout.on('data', d => {
      buf += d;
      const line = buf.split(/\r?\n/).find(l => l.trim().startsWith('{'));
      if (line && buf.includes('\n')) { clearTimeout(t); resolve(JSON.parse(line)); }
    });
    child.on('exit', () => { clearTimeout(t); reject(new Error(`it stopped first: ${buf}`)); });
  });
}
const kill = pid => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
// A whole throwaway home for a test copy of the app (on Windows its AppData too: without one, a PowerShell
// the app runs writes its cache into the folder it runs in).
function homeEnv(dir) {
  const env = { HOME: dir, USERPROFILE: dir, APPDATA: path.join(dir, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(dir, 'AppData', 'Local'), HOMEDRIVE: dir.slice(0, 2), HOMEPATH: dir.slice(2), CODEX_HOME: path.join(dir, '.codex'), CLAUDE_CONFIG_DIR: '' };
  if (process.platform !== 'win32') { delete env.HOMEDRIVE; delete env.HOMEPATH; }
  fs.mkdirSync(env.APPDATA, { recursive: true }); fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });
  return env;
}
let browser = null;
try { browser = require('./browser').findBrowser(); } catch { /* none here */ }

test('a test browser closes by itself as soon as the run driving it is killed', { skip: !browser && 'no Edge or Chrome here', timeout: 90000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-left-b-'));
  const run = spawn(process.execPath, [path.join(FIX, 'drive-browser.js')], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp } });
  let pid = null;
  try {
    const r = await said(run, 60000);
    assert.ok(r.pid, r.error);
    pid = r.pid;
    assert.ok(alive(pid), 'the browser is running');
    run.kill('SIGKILL');
    assert.ok(await until(() => !alive(pid), 15000), 'and gone within 15 s of its run');
  } finally {
    kill(run.pid); if (pid) kill(pid);
    await sleep(800); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* still locked */ }
  }
});

test('a test browser closed by its run is gone, and anything still waiting on it gets an answer', { skip: !browser && 'no Edge or Chrome here', timeout: 90000 }, async () => {
  const { launch } = require('./browser');
  const b = await launch({ width: 400, height: 300 });
  try {
    assert.equal(await b.eval('return 1 + 1'), 2);
    const waiting = b.eval('await new Promise(r => setTimeout(r, 60000)); return 1').then(() => 'answered', err => err.message);
    await sleep(300);
    b.close();
    assert.match(await waiting, /closed/);
    assert.ok(b.closed);
    assert.ok(await until(() => !alive(b.pid), 15000), 'the browser has gone');
  } finally { b.close(); kill(b.pid); }
});

test('a self-check run stopped at its time limit takes everything it started with it', { timeout: 60000 }, async () => {
  // (8 s, at normal priority: a busy machine, running every test at once, can take a few to start it, and
  // the self-check's own low priority could starve it then.)
  const run = startRun({ cwd: APP, script: path.join(FIX, 'selfcheck-run.js'), limitMs: 8000, env: process.env, low: false });
  const r = await run.done;
  assert.equal(r.timedOut, true);
  const line = r.out.split(/\r?\n/).find(l => l.startsWith('{'));
  assert.ok(line, `the stand-in started its process before the limit: ${r.out.slice(0, 300)}`);
  const { pid } = JSON.parse(line);
  try { assert.ok(await until(() => !alive(pid), 20000), 'what the run started has ended too'); } finally { kill(pid); }
});

test('a test copy of the app stops when the run that started it is killed', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-left-s-'));
  const port = await freePort();
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SWITCHER_/.test(k))), ...homeEnv(dir), SWITCHER_PORT: String(port), SWITCHER_DATA_DIR: path.join(dir, 'data'), SWITCHER_NO_BROWSER: '1', SWITCHER_DRY_RUN: '1' };
  const run = spawn(process.execPath, [path.join(FIX, 'start-server.js')], { stdio: ['ignore', 'pipe', 'ignore'], env });
  let pid = null;
  try {
    pid = (await said(run, 30000)).pid;
    assert.ok(await until(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/version`)).ok; } catch { return false; } }, 30000), 'the copy started');
    run.kill('SIGKILL');
    assert.ok(await until(() => !alive(pid), 15000), 'and stopped within 15 s of its run');
  } finally {
    kill(run.pid); if (pid) kill(pid);
    await sleep(800); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still locked */ }
  }
});

test('leftover test browsers: only those whose run has gone, never anyone else’s', () => {
  const ps = [
    '  101     1 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --remote-debugging-port=0 --user-data-dir=/var/folders/ab/T/ss-run-999999-mk2x/ss-browser-XyZ12 --window-size=1440,900 about:blank',
    '  102   101 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer) --type=renderer --user-data-dir=/var/folders/ab/T/ss-run-999999-mk2x/ss-browser-XyZ12',
    `  103     1 /usr/bin/google-chrome --remote-debugging-pipe --user-data-dir=/tmp/ss-run-${process.pid}-a1/ss-browser-1 about:blank`,
    '  104     1 /usr/bin/google-chrome --user-data-dir=/tmp/ss-run-555-a1/ss-browser-2 about:blank',
    '  105     1 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/Users/me/Library/Application Support/Google/Chrome',
    '  106     1 /usr/bin/google-chrome --user-data-dir=/tmp/ss-browser-3 about:blank',
    'garbage',
  ].join('\n');
  // 999999 has gone, 555 is still running; this process's own run is never touched.
  assert.deepEqual(leftoverBrowsers(ps, pid => pid === 555), [101]);
  assert.deepEqual(leftoverBrowsers(''), []);
});

test('leftover test copies of the app: only a test run’s own, once that run has gone', () => {
  const T = '/var/folders/ab/T';
  const procs = [
    // A copy an old run left (as a Mac's ps -E shows it: the environment after the command).
    { pid: 201, args: `/Applications/Session Switcher.app/Contents/MacOS/Session Switcher server.js HOME=/Users/me SWITCHER_PORT=51234 SWITCHER_DATA_DIR=${T}/ss-run-999999-mk2x/ss-data-AbC SWITCHER_DRY_RUN=1` },
    // The real app: its own data folder, not in preview mode.
    { pid: 202, args: '/Applications/Session Switcher.app/Contents/MacOS/Session Switcher server.js SWITCHER_DATA_DIR=/Users/me/Library/Application Support/Session Switcher SWITCHER_SHELL=electron' },
    // A run still going (555) and this process's own run.
    { pid: 203, args: `node server.js SWITCHER_DATA_DIR=${T}/ss-run-555-a1/ss-data-x SWITCHER_DRY_RUN=1` },
    { pid: 204, args: `node server.js SWITCHER_DATA_DIR=${T}/ss-run-${process.pid}-a1/ss-data-x SWITCHER_DRY_RUN=1` },
    // In preview mode with a data folder elsewhere (someone's own test), or a different program.
    { pid: 205, args: 'node server.js SWITCHER_DATA_DIR=/tmp/mine SWITCHER_DRY_RUN=1' },
    { pid: 206, args: `node other-server.js SWITCHER_DATA_DIR=${T}/ss-run-999999-mk2x/ss-data-AbC SWITCHER_DRY_RUN=1` },
    // Linux: the environment read on its own.
    { pid: 207, args: '/usr/bin/node server.js', env: `PATH=/usr/bin SWITCHER_DATA_DIR=/tmp/ss-run-999998-zz/ss-data-q SWITCHER_DRY_RUN=1 SWITCHER_PORT=4001` },
  ].map(p => ({ ...p, env: p.env || p.args }));
  assert.deepEqual(require('../lib/selfcheck').leftoverServers(procs, pid => pid === 555), [201, 207]);
});
