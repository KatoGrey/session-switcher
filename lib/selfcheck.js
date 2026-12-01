'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');

// What failed in a run of tests/run.js, for the nightly self-check: by suite ("— suite" heads the lines under it), each
// failure once. Node lists a failing test twice, under a heading of its own, and adds how long it took: without that a
// test failing every night was a new problem every night.
function readFailures(out) {
  const failures = new Set();
  let suite = '';
  for (const line of String(out || '').split(/\r?\n/)) {
    const h = line.match(/^— (.+)/);
    if (h) { suite = h[1]; continue; }
    const f = line.match(/^\s*✖\s+(.+)/);
    if (f && !/^failing tests:?\s*$/.test(f[1])) failures.add(`${suite ? `${suite}: ` : ''}${f[1].replace(/\s+\(\d+(?:\.\d+)?ms\)\s*$/, '')}`.slice(0, 400));
    if (/^not ok \d+ - /.test(line.trim())) failures.add(line.trim().replace(/^not ok \d+ - /, 'logic: ').slice(0, 400));
  }
  return [...failures];
}

// Stops a process and everything it started. On a Mac or Linux it has to have been started with
// `detached: true` (a process group of its own), and the whole group is ended: first asked
// (SIGTERM; tests/run.js then closes its browsers and its copy of the app), then, 10 s on, made to.
// Ending only the process itself there left its children running: a self-check stopped at its time
// limit once left three hidden browsers chiming on a Mac for nine days. On Windows, taskkill /T.
// Resolves once they've gone (or been made to), so an app that's quitting can wait for it.
function stopTree(child, { graceMs = 10000 } = {}) {
  if (!child || !child.pid) return Promise.resolve();
  if (process.platform === 'win32') {
    // Detached, so it finishes even when this process is exiting (Node ends its own children with it).
    return new Promise(resolve => {
      try {
        const k = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', detached: true });
        k.on('error', () => resolve()); k.on('exit', () => resolve()); k.unref();
        setTimeout(resolve, 5000).unref();
      } catch { resolve(); }
    });
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  const until = Date.now() + graceMs;
  return new Promise(resolve => {
    const check = () => {
      let left = true; try { process.kill(-child.pid, 0); } catch { left = false; }
      if (!left) { resolve(); return; }
      if (Date.now() >= until) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* all gone */ } resolve(); return; }
      setTimeout(check, 100).unref();
    };
    check();
  });
}

// One run of tests/run.js for the self-check, at low priority, stopped (with all it started) at limitMs.
// Resolves { code, out, timedOut }.
function startRun({ cwd, args = [], env = process.env, limitMs = 40 * 60e3, exec = process.execPath, script = 'tests/run.js', low = true }) {
  let out = '', timedOut = false;
  // Its input is a pipe from this app, held open: if the app goes (a crash, a kill), the run stops too
  // (tests/run.js), rather than going on alone with nothing to stop it at its limit.
  const child = spawn(exec, [script, ...args], { cwd, env: { ...env, SS_EXIT_WITH_INPUT: '1' }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  child.stdin.on('error', () => { /* it has gone */ });
  if (low) try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* not allowed */ }
  child.stdout.on('data', d => { out += d; if (out.length > 4e6) out = out.slice(-2e6); });
  child.stderr.on('data', d => { out += d; });
  const timer = setTimeout(() => { timedOut = true; stopTree(child); }, limitMs);
  const done = new Promise(resolve => {
    child.on('error', err => { clearTimeout(timer); resolve({ code: 1, out: err.message, timedOut }); });
    child.on('exit', code => { clearTimeout(timer); resolve({ code, out, timedOut }); });
  });
  return { child, done, stop: opts => stopTree(child, opts) };
}

const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
// Browsers an earlier test run left behind (a Mac or Linux only: Windows ends a program's children
// with it). Each keeps its profile in <temp>/ss-run-<pid>-…/ss-browser-…, and it's left over once
// that run (pid) has gone. psText: `ps -A -ww -o pid=,ppid=,args=`. Returns their PIDs.
function leftoverBrowsers(psText, alive = pidAlive) {
  const out = [];
  for (const line of String(psText || '').split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    const run = m[3].match(/--user-data-dir=\S*?[\\/]ss-run-(\d+)-[^\\/\s]+[\\/]ss-browser-/);
    if (!run || Number(run[1]) === process.pid || alive(Number(run[1]))) continue;
    // Only the browser itself (its helpers have it as their parent, and go with it).
    if (/\s--type=/.test(m[3])) continue;
    out.push(Number(m[1]));
  }
  return out;
}
// Copies of the app an earlier test run started and left running (a Mac or Linux), known by how they
// were started: server.js, in preview mode, with their data in a run's folder (…/ss-run-<pid>-…/ss-data-…)
// whose run (pid) has gone. procs: [{ pid, args, env }] (env: the environment it started with, as text).
function leftoverServers(procs, alive = pidAlive) {
  const out = [];
  for (const p of procs || []) {
    if (!p || p.pid === process.pid || !/(^|[\\/\s])server\.js(\s|$)/.test(p.args || '')) continue;
    const env = String(p.env || '');
    if (!/(^|\s)SWITCHER_DRY_RUN=1(\s|$)/.test(env)) continue;
    const run = env.match(/(?:^|\s)SWITCHER_DATA_DIR=\S*?[\\/]ss-run-(\d+)-[^\\/\s]+[\\/]ss-data-/);
    if (!run || Number(run[1]) === process.pid || alive(Number(run[1]))) continue;
    out.push(p.pid);
  }
  return out;
}
// Ends any such leftovers, browsers and copies of the app. Resolves the PIDs it ended. (On a Mac, ps -E
// shows each process's environment after its command; on Linux it's read from /proc.)
function sweepLeftovers({ log = () => {} } = {}) {
  if (process.platform === 'win32') return Promise.resolve([]);
  const mac = process.platform === 'darwin';
  return new Promise(resolve => {
    execFile('ps', ['-A', '-ww', ...(mac ? ['-E'] : []), '-o', mac ? 'pid=,ppid=,command=' : 'pid=,ppid=,args='], { maxBuffer: 64 * 1024 * 1024, timeout: 15000 }, (err, stdout) => {
      if (err) { resolve([]); return; }
      const browsers = leftoverBrowsers(stdout);
      const procs = [];
      for (const line of String(stdout).split('\n')) {
        const m = line.match(/^\s*(\d+)\s+\d+\s+(.*)$/);
        if (!m || !/server\.js/.test(m[2])) continue;
        let env = m[2];
        if (!mac) { try { env = fs.readFileSync(`/proc/${m[1]}/environ`, 'utf8').split('\0').join(' '); } catch { continue; } }
        procs.push({ pid: Number(m[1]), args: m[2], env });
      }
      const servers = leftoverServers(procs);
      for (const pid of [...browsers, ...servers]) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
      if (browsers.length) log(`Closed ${browsers.length} hidden browser${browsers.length === 1 ? '' : 's'} an earlier test run left open (${browsers.join(', ')}).`);
      if (servers.length) log(`Stopped ${servers.length} test cop${servers.length === 1 ? 'y' : 'ies'} of the app an earlier test run left running (${servers.join(', ')}).`);
      resolve([...browsers, ...servers]);
    });
  });
}

module.exports = { readFailures, stopTree, startRun, leftoverBrowsers, leftoverServers, sweepLeftovers };
