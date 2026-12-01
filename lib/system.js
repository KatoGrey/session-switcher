'use strict';
// Everything that touches the operating system: running `claude`, opening terminals,
// finding running sessions, opening windows and shortcuts.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const DRY_RUN = !(IS_WIN || IS_MAC) || process.env.SWITCHER_DRY_RUN === '1';
// Read once, at start: the app keeps its own settings out of what it starts (see server.js).
const NO_BROWSER = process.env.SWITCHER_NO_BROWSER === '1';
const LAUNCH_DIR = path.join(os.tmpdir(), 'claude-switcher');

// Started from the Finder, the Dock or the Start menu, the app may get a PATH without where claude
// (~/.local/bin), codex and node (Homebrew, npm) live. Add the usual places, and look again later
// (Claude Code installed while the app runs is found without a restart).
function refreshPath() {
  const sep = IS_WIN ? ';' : ':';
  const have = (process.env.PATH || '').split(sep);
  const home = os.homedir();
  const places = IS_WIN
    ? [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), process.env.APPDATA && path.join(process.env.APPDATA, 'npm'), path.join(home, '.bun', 'bin'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'nodejs')]
    : [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.npm-global', 'bin'), path.join(home, '.bun', 'bin')];
  const low = have.map(d => d.toLowerCase());
  const extra = places.filter(d => d && !(IS_WIN ? low.includes(d.toLowerCase()) : have.includes(d)) && fs.existsSync(d));
  if (extra.length) process.env.PATH = [...have.filter(Boolean), ...extra].join(sep);
  return extra;
}
refreshPath();

// Variables that would make Claude Code ignore the account you picked.
const OVERRIDE_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];

// ---------- running commands ----------

// Runs a command line through the platform shell and captures its output. On a Mac or Linux the shell
// runs as a group of its own (detached), so a time-out ends what it started too, not only the shell.
function runCapture(cmdline, { env = process.env, cwd, timeoutMs = 15000 } = {}) {
  return new Promise(resolve => {
    let child;
    try {
      child = IS_WIN
        ? spawn('cmd.exe', [`/d /s /c "${cmdline}"`], { env, cwd, windowsVerbatimArguments: true, windowsHide: true })
        : spawn('sh', ['-c', cmdline], { env, cwd, detached: true });
    } catch (err) {
      return resolve({ code: -1, stdout: '', stderr: err.message });
    }
    let stdout = '', stderr = '', done = false, stopped = false, truncated = false;
    const finish = r => {
      if (done) return;
      done = true; clearTimeout(timer);
      const why = '\n(output exceeded the 2,000,000-character limit)';
      resolve(truncated ? { ...r, code: -1, stderr: String(r.stderr || '').slice(0, 2e6 - why.length) + why, truncated: true } : r);
    };
    const stop = () => { if (!stopped) { stopped = true; killTree(child, { group: true, hardAfterMs: 3000 }); } };
    const append = (before, data) => {
      const room = 2e6 - before.length;
      if (data.length > room) { truncated = true; stop(); }
      return before + data.slice(0, room);
    };
    // Timed out: the whole tree goes (cmd.exe and what it started), not just cmd.exe.
    const timer = setTimeout(() => { stop(); finish({ code: -1, stdout, stderr: stderr + '\n(timed out)', timedOut: true }); }, timeoutMs);
    // A UTF-8 character may cross pipe chunks. Decode continuously, and stop collecting at
    // the limit even while Windows is still stopping the child; later chunks don't launch
    // another taskkill for every piece of output.
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { stdout = append(stdout, d); });
    child.stderr.on('data', d => { stderr = append(stderr, d); });
    child.on('error', err => finish({ code: -1, stdout, stderr: err.message }));
    child.on('close', code => finish({ code, stdout, stderr }));
  });
}

const quoteForShell = s => (/[\s&()^|<>]/.test(s) ? `"${s}"` : s);
// A POSIX shell single-quoted string, safe whatever it contains.
const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

// PowerShell via -EncodedCommand: no quoting rules to get wrong, whatever the paths contain.
function runPowerShell(script, opts = {}) {
  const b64 = Buffer.from(script, 'utf16le').toString('base64');
  return runCapture(`powershell.exe -NoProfile -NonInteractive ${opts.sta ? '-STA ' : ''}-ExecutionPolicy Bypass -EncodedCommand ${b64}`, opts);
}
// For what's asked every few seconds: one PowerShell that stays running (lib/pswork.js), started the
// first time it's needed, instead of a new one each time (which spends 2-3 s starting for a 0.4 s
// question). If it can't, the call is made by runPowerShell. One-off jobs keep using runPowerShell.
const psWorker = require('./pswork').createPsWorker({ fallback: (script, opts) => runPowerShell(script, opts) });

// GUI launches do not read shell startup files. Resolve the configured agent token
// per launch so rotations also reach new chats without restarting the desktop app.
function agentEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^SWITCHER_CURSOR_.*_KEY$/i.test(k)) delete env[k];
  // Latitude's GraphQL push check can't run on Windows: it starts its tools (ts-node, biome) the way only a Mac or
  // Linux can, and Windows lists the schema's files in another order, so every push from a chat stopped there. This
  // is the check's own documented skip; GitHub runs the real check on Linux, and it blocks merging. Only that check
  // reads it, and a value you've set yourself (GRAPHQL_FRESHNESS_SKIP=0 keeps the check) is left alone.
  if (process.platform === 'win32' && env.GRAPHQL_FRESHNESS_SKIP === undefined) env.GRAPHQL_FRESHNESS_SKIP = '1';
  try {
    const token = fs.readFileSync(path.join(os.homedir(), '.config', 'op', 'agent-service-token'), 'utf8').trim();
    if (token) env.OP_SERVICE_ACCOUNT_TOKEN = token;
  } catch { /* No local agent token configured; preserve the inherited environment. */ }
  return env;
}

function claudeEnv(account) {
  const env = agentEnv();
  if (account.isDefault) delete env.CLAUDE_CONFIG_DIR;
  else env.CLAUDE_CONFIG_DIR = account.configDir;
  return env;
}

function cleanEnv(env) {
  const e = { ...env };
  for (const v of OVERRIDE_VARS) delete e[v];
  return e;
}

// ---------- Codex (OpenAI) ----------
// Codex keeps its sign-in and chats in CODEX_HOME (default ~/.codex), like CLAUDE_CONFIG_DIR for Claude.
const CODEX_OVERRIDE_VARS = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'];
function codexEnv(cfg) {
  const env = agentEnv();
  const c = cfg.codex || {};
  if (c.home) env.CODEX_HOME = c.home; else delete env.CODEX_HOME;
  if (cfg.prefs.cleanEnv) for (const v of CODEX_OVERRIDE_VARS) delete env[v];
  return env;
}
const codexCommand = cfg => (cfg.codex && cfg.codex.command) || 'codex';
// Flags, ids and model names: a model can have brackets ("opus[1m]", a Claude setting). cmd.exe takes
// them as they are; a Mac's or Linux's shell would read them as a file pattern, so there they're quoted.
const SAFE_ARG = /^[\w.:=\/\[\]-]+$/;
const shellArgs = args => args.map(a => { if (!SAFE_ARG.test(a)) throw new Error(`Unsafe argument: ${a}`); return !IS_WIN && /[[\]]/.test(a) ? `'${a}'` : a; }).join(' ');
// keep: a chat's long-running process, held by the keeper (lib/keeper.js) when there is one, so a
// restart of Switcher doesn't end it. Short commands always run here directly.
let keeper = null;
function setKeeper(k) { keeper = k; }
const keptSpawn = (cmdline, env, cwd, what) => keeper.spawnKept({ file: 'sh', args: ['-c', `exec ${cmdline}`], env, cwd, meta: { what } });
function spawnCodex(cfg, cwd, args, { keep = false } = {}) {
  const cmdline = `${quoteForShell(codexCommand(cfg))} ${shellArgs(args)}`;
  const env = codexEnv(cfg);
  if (keep && !IS_WIN && keeper && keeper.usable()) return keptSpawn(cmdline, env, cwd, `codex ${args.join(' ')}`);
  return IS_WIN
    ? spawn('cmd.exe', [`/d /s /c "${cmdline}"`], { env, cwd, windowsVerbatimArguments: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn('sh', ['-c', `exec ${cmdline}`], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
}
function codexLaunchScript(cfg, cwd, codexArgs, title) {
  const c = cfg.codex || {};
  const lines = IS_WIN
    ? ['@echo off', 'chcp 65001 >nul', `title ${titleSafe(title)}`,
        c.home ? `set "CODEX_HOME=${cmdValue(c.home)}"` : 'set "CODEX_HOME="',
        ...(cfg.prefs.cleanEnv ? CODEX_OVERRIDE_VARS.map(v => `set "${v}="`) : []),
        `cd /d "${cmdValue(cwd)}"`,
        `call ${quoteForShell(codexCommand(cfg))} ${codexArgs}`.trim()]
    : ['#!/bin/sh', c.home ? `export CODEX_HOME=${shq(c.home)}` : 'unset CODEX_HOME',
        ...(cfg.prefs.cleanEnv ? CODEX_OVERRIDE_VARS.map(v => `unset ${v}`) : []),
        `cd ${shq(cwd)}`, `${shq(codexCommand(cfg))} ${codexArgs}`.trim()];
  return lines.join(IS_WIN ? '\r\n' : '\n') + (IS_WIN ? '\r\n' : '\n');
}
function codexManualCommand(cfg, cwd, codexArgs) {
  if (!IS_WIN) {
    const c = cfg.codex || {};
    return [`cd ${shq(cwd)}`, c.home ? `CODEX_HOME=${shq(c.home)} ${shq(codexCommand(cfg))} ${codexArgs}`.trim() : `${shq(codexCommand(cfg))} ${codexArgs}`.trim()].join(' && ');
  }
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  const c = cfg.codex || {};
  const parts = [`Set-Location ${q(cwd)}`];
  parts.push(c.home ? `$env:CODEX_HOME = ${q(c.home)}` : 'Remove-Item Env:CODEX_HOME -ErrorAction SilentlyContinue');
  const cmd = codexCommand(cfg);
  parts.push(`${/\s/.test(cmd) ? `& ${q(cmd)}` : cmd} ${codexArgs}`.trim());
  return parts.join('; ');
}

// A Gemini conversation in a terminal: Antigravity's own, carrying on with the same id.
function agyLaunchScript(bin, cwd, id, title) {
  const lines = IS_WIN
    ? ['@echo off', 'chcp 65001 >nul', `title ${titleSafe(title)}`, `cd /d "${cmdValue(cwd)}"`, `call ${quoteForShell(bin)} --conversation ${id}`]
    : ['#!/bin/sh', `cd ${shq(cwd)}`, `${shq(bin)} --conversation ${id}`];
  return lines.join(IS_WIN ? '\r\n' : '\n') + (IS_WIN ? '\r\n' : '\n');
}
function agyManualCommand(bin, cwd, id) {
  if (!IS_WIN) return `cd ${shq(cwd)} && ${shq(bin)} --conversation ${id}`;
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  return `Set-Location ${q(cwd)}; ${/\s/.test(bin) ? `& ${q(bin)}` : bin} --conversation ${id}`;
}

// Runs `claude <args>` as the given account and captures the output.
function runClaude(cfg, account, args, opts = {}) {
  const env = cfg.prefs.cleanEnv ? cleanEnv(claudeEnv(account)) : claudeEnv(account);
  return runCapture(`${quoteForShell(cfg.claudeCommand)} ${args}`, { env, ...opts });
}

// Starts `claude <args>` as the account with pipes for the chat window. Arguments are only
// flags, ids and mode names (messages travel over stdin), so quoting stays simple.
// extraEnv: more for this one chat (its subagents' model and effort, lib/subagents.js).
function spawnClaude(cfg, account, cwd, args, { keep = false, extraEnv = null } = {}) {
  const cmdline = `${quoteForShell(cfg.claudeCommand)} ${shellArgs(args)}`;
  const env = { ...(cfg.prefs.cleanEnv ? cleanEnv(claudeEnv(account)) : claudeEnv(account)), ...(extraEnv || {}) };
  if (keep && !IS_WIN && keeper && keeper.usable()) return keptSpawn(cmdline, env, cwd, `claude (${account.name || account.id})`);
  return IS_WIN
    ? spawn('cmd.exe', [`/d /s /c "${cmdline}"`], { env, cwd, windowsVerbatimArguments: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn('sh', ['-c', `exec ${cmdline}`], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
}

// Windows: taskkill ends a process and everything under it (/T). Windows ends whatever this app started
// the moment the app closes, taskkill included, so a taskkill started as the app quits could go before it
// has done its job (and leave a project's dev server running). Started on its own (detached), it finishes
// whatever happens to the app. Says when it's done, or after 3 s at most, for whoever can wait.
function taskkillTree(pid) {
  return new Promise(resolve => {
    let k;
    try { k = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', detached: true }); } catch { return resolve(); }
    const cap = setTimeout(resolve, 3000);
    const done = () => { clearTimeout(cap); resolve(); };
    k.on('error', done); k.on('exit', done);
    if (k.unref) k.unref();   // the app needn't stay open for it
  });
}
// Mac and Linux: is anything in this process group still running?
const groupAlive = pid => { try { process.kill(-pid, 0); return true; } catch { return false; } };
// Mac and Linux: groups being stopped right now (pid -> how it's going), so an app that's quitting can see
// each one gone, or end it outright, before it exits (finishStopping): the timers that would have ended one
// that ignores being asked go with the app. One stays listed for as long as its group is there (so its id
// can't have been taken by another group meanwhile) and goes as soon as it's gone.
const stopping = new Map();
// Mac and Linux: waits (looking every 0.1 s) until nothing in the group is left, at most capMs. With
// hardAfterMs, what's still there by then is ended outright (SIGKILL, which can't be ignored). Past capMs
// it's still watched, every 2 s, until it's gone.
function untilGroupGone(pid, { hardAfterMs = 0, capMs = 3000 } = {}) {
  const t0 = Date.now();
  // Already being stopped: this joins it (keeping the sooner forced end), rather than starting over.
  const was = stopping.get(pid);
  if (was) { if (hardAfterMs) was.hardAt = Math.min(was.hardAt, t0 + hardAfterMs); return was.done; }
  const e = { hardAt: hardAfterMs ? t0 + hardAfterMs : Infinity, hard: false, timer: null, waiters: [], look: null, done: null };
  stopping.set(pid, e);
  let said = false, say = () => {};
  const done = new Promise(resolve => { say = v => { if (!said) { said = true; resolve(v); } }; });
  const tell = () => { for (const w of e.waiters.splice(0)) w(); };
  e.look = () => {
    clearTimeout(e.timer);
    if (!groupAlive(pid)) { if (stopping.get(pid) === e) stopping.delete(pid); tell(); say(true); return; }
    const now = Date.now();
    if (!e.hard && now >= e.hardAt) { e.hard = true; try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } tell(); }
    const capAt = Math.max(t0 + capMs, e.hardAt === Infinity ? 0 : e.hardAt + 300);
    if (now >= capAt) say(false);
    e.timer = setTimeout(e.look, now >= capAt ? 2000 : 100);
    if (now >= capAt && e.timer.unref) e.timer.unref();
  };
  e.done = done;
  e.look();
  return done;
}
// Quitting (Mac and Linux): every group still being stopped is ended outright if it's still there withinMs
// from now. Resolves when each is gone or has been.
function finishStopping(withinMs = 2500) {
  if (IS_WIN) return Promise.resolve();
  const by = Date.now() + withinMs, all = [...stopping.values()];
  return Promise.all(all.map(e => new Promise(resolve => {
    if (e.hard) return resolve();
    e.waiters.push(resolve);
    if (e.hardAt > by) e.hardAt = by;
    clearTimeout(e.timer); e.timer = setTimeout(e.look, 100);
    return undefined;
  })));
}
// Stops a process and everything it started (on Windows, cmd.exe sits between us and claude). Says when
// that's done (at most a few seconds); most callers don't need to wait.
// Mac and Linux only (Windows' taskkill /F is already final):
//  - group: it was started as a group of its own (detached), so the group is ended even when its first
//    process (the shell) has already gone and something it started is still running;
//  - hardAfterMs: whatever in the group is still there that long after is ended outright.
function killTree(child, { group = false, hardAfterMs = 0 } = {}) {
  if (!child) return Promise.resolve();
  const running = child.exitCode === null && !child.signalCode;
  if (child.kept) { if (running) child.kill('SIGTERM'); return Promise.resolve(); }   // the keeper ends its whole process group
  if (IS_WIN) return running ? taskkillTree(child.pid) : Promise.resolve();
  if (!running && !(group && child.pid)) return Promise.resolve();
  try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  return untilGroupGone(child.pid, { hardAfterMs, capMs: hardAfterMs ? hardAfterMs + 1000 : 3000 });
}
// The same for a process this app didn't start this time (one left from before), by its id only.
function killPid(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (IS_WIN) { taskkillTree(pid); return; }
  try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
}

// ---------- facts about this computer (cached) ----------

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  if (hit && hit.pending) return hit.pending;
  const pending = fn().then(value => { cache.set(key, { at: Date.now(), value }); return value; })
    .catch(err => { cache.delete(key); throw err; });
  cache.set(key, { at: 0, pending, value: hit && hit.value });
  return pending;
}
const forget = key => cache.delete(key);

function parseVersion(s) {
  const m = String(s || '').match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1).map(Number) : null;
}
function versionAtLeast(v, min) {
  const a = Array.isArray(v) ? v : parseVersion(v), b = parseVersion(min);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
  return true;
}

async function claudeVersion(cfg) {
  return cached(`version:${cfg.claudeCommand}`, 5 * 60 * 1000, async () => {
    const r = await runCapture(`${quoteForShell(cfg.claudeCommand)} --version`, { timeoutMs: 20000 });
    const v = parseVersion(r.stdout);
    return { found: r.code === 0 && !!v, version: v ? v.join('.') : null, raw: (r.stdout || r.stderr).trim().slice(0, 200) };
  });
}
// The Codex this app runs ("codex-cli 0.155.1"), the same way.
async function codexVersion(cfg) {
  const cmd = codexCommand(cfg);
  return cached(`version:codex:${cmd}`, 5 * 60 * 1000, async () => {
    const r = await runCapture(`${quoteForShell(cmd)} --version`, { timeoutMs: 20000 });
    const v = parseVersion(r.stdout);
    return { found: r.code === 0 && !!v, version: v ? v.join('.') : null };
  });
}
// The newest version of an npm package (Codex is @openai/codex), from npm's public registry, at most
// every six hours; null when it can't be reached.
function newestOnNpm(pkg) {
  return cached(`npm:${pkg}`, 6 * 3600e3, () => new Promise(resolve => {
    const req = require('https').get(`https://registry.npmjs.org/${pkg.replace('/', '%2f')}/latest`, { headers: { accept: 'application/json' }, timeout: 8000 }, res => {
      let body = '';
      res.on('data', d => { body += d; if (body.length > 2e6) req.destroy(); });
      res.on('end', () => { try { resolve(res.statusCode === 200 ? JSON.parse(body).version || null : null); } catch { resolve(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  }));
}

async function whereIs(name) {
  const r = await runCapture(IS_WIN ? `where ${name}` : `command -v ${name}`, { timeoutMs: 8000 });
  return r.code === 0 ? r.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
}

async function hasWindowsTerminal() {
  if (!IS_WIN) return false;
  return cached('wt', 10 * 60 * 1000, async () => (await whereIs('wt')).length > 0);
}

// Finds Claude conversations by either a resumed or a preassigned new session id.
async function runningSessions() {
  return cached('running', 9000, async () => {
    // Windows filters the processes itself, so PowerShell never loads the whole list. It's asked every
    // 10 s while a window is open, so it goes to the PowerShell that stays running.
    const r = IS_WIN
      ? await psWorker.run("Get-CimInstance Win32_Process -ErrorAction Stop -Filter \"CommandLine LIKE '%--resume%' OR CommandLine LIKE '%--session-id%' OR CommandLine LIKE '% -r %'\" | ForEach-Object { [string]$_.ProcessId + '|' + $_.CommandLine }; 'ok'", { timeoutMs: 12000 })
      : await runCapture('ps -eo pid=,args=', { timeoutMs: 5000 });
    // A check that failed (a busy PC, Windows' process list not answering) says nothing: what was
    // running a moment ago still is, or a chat could be opened twice on one conversation.
    if (!scanOk(r)) return lastRunning;
    return (lastRunning = parseProcessList(r.stdout, IS_WIN));
  });
}
let lastRunning = {};
// Did a look at the running processes get to the end? (On Windows the script's last line says so.)
const scanOk = r => (IS_WIN ? /^ok\s*$/m.test(r.stdout || '') : r.code === 0);

// Lines are "pid|command line" on Windows and "pid command line" elsewhere.
function parseProcessList(text, win) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = win ? line.match(/^(\d+)\|(.*)$/) : line.trim().match(/^(\d+)\s+(.*)$/);
    if (!m || !/claude/i.test(m[2]) || /--fork-session/.test(m[2])) continue; // a copy writes to a new chat, not this one
    // "--resume <id>" (terminals, this app) or "--resume=<id>" (the Claude desktop app).
    const id = processSessionId(m[2]);
    if (id) (out[id.toLowerCase()] = out[id.toLowerCase()] || []).push(Number(m[1]));
  }
  return out;
}

// Claude Code started the way this app starts its chats (streaming, permission prompts to the app),
// whose app is gone: closed without stopping its chats (an installer, a crash, Task Manager). Nothing
// can reach such a chat any more, yet it holds its conversation. [{ pid, sessionId }], never one of
// `serverPid`'s own. On Windows the chain is followed through the cmd.exe each chat starts in, and a
// parent that started after its child is a reused process id, so a gone one.
async function leftoverChats(serverPid) {
  const r = IS_WIN
    ? await psWorker.run([
      '$all = Get-CimInstance Win32_Process -ErrorAction Stop -Property ProcessId,ParentProcessId,Name,CommandLine,CreationDate',
      '$by = @{}; foreach ($x in $all) { $by[[int]$x.ProcessId] = $x }',
      'foreach ($p in $all) {',
      '  $isClaude = $p.Name -eq "claude.exe" -or ($p.Name -eq "node.exe" -and $p.CommandLine -match "[\\\\/]@anthropic-ai[\\\\/]claude-code[\\\\/]cli\\.js")',
      '  if (-not $isClaude -or $p.CommandLine -notmatch "--input-format[= ]stream-json" -or $p.CommandLine -notmatch "--permission-prompt-tool[= ]stdio") { continue }',
      '  $chain = @(); $cur = $p; $gone = $false',
      '  for ($i = 0; $i -lt 4; $i++) { $par = $by[[int]$cur.ParentProcessId]; if (-not $par -or $par.CreationDate -gt $cur.CreationDate) { $gone = $true; break }; $chain += [int]$par.ProcessId; if ($par.Name -ne "cmd.exe") { break }; $cur = $par }',
      '  [string]$p.ProcessId + "|" + $(if ($gone) { "1" } else { "0" }) + "|" + ($chain -join ",") + "|" + $p.CommandLine',
      '}',
      "'ok'",
    ].join('\n'), { timeoutMs: 15000 })
    : await runCapture('ps -eo pid=,ppid=,args=', { timeoutMs: 5000 });
  if (!scanOk(r)) throw new Error('the look at running processes didn’t finish');
  return parseLeftovers(r.stdout, IS_WIN, serverPid);
}
// Has a chat left running finished what it was doing? Quiet means finished only if its last word was a
// finished reply. In the middle of a step (a long command writes nothing until it's done) it gets much
// longer. Counted from when it was found, at the least, and an unknown last write isn't quiet.
const LEFTOVER_QUIET = 90e3, LEFTOVER_QUIET_MIDWAY = 30 * 60e3;
function leftoverFinished({ written, since, phase, now = Date.now() }) {
  const quiet = now - Math.max(written || 0, since);
  return { quiet, done: quiet >= (phase === 'idle' ? LEFTOVER_QUIET : LEFTOVER_QUIET_MIDWAY) };
}
// Windows: "pid|gone|ancestors|command line". Elsewhere "pid ppid command line": a chat whose parent
// (or the shell it started in) was taken over by the system (parent 1) is one whose app is gone.
const processSessionId = cmd => ((cmd.match(/(?:^|\s)(?:--resume|--session-id|-r)[=\s]+"?([0-9a-fA-F-]{8,64})(?=["\s]|$)/) || [])[1] || '').toLowerCase();

function parseLeftovers(text, win, serverPid) {
  const out = [], lines = String(text).split(/\r?\n/);
  const ours = cmd => /claude/i.test(cmd) && /--input-format[= ]stream-json/.test(cmd) && /--permission-prompt-tool[= ]stdio/.test(cmd) && !/--fork-session/.test(cmd);
  const idOf = processSessionId;
  if (win) {
    for (const line of lines) {
      const m = line.match(/^(\d+)\|([01])\|([\d,]*)\|(.*)$/);
      if (!m || m[2] !== '1' || !ours(m[4])) continue;
      if (m[3].split(',').filter(Boolean).map(Number).includes(Number(serverPid))) continue;
      const sessionId = idOf(m[4]); if (sessionId) out.push({ pid: Number(m[1]), sessionId });
    }
    return out;
  }
  const procs = new Map();
  for (const line of lines) { const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/); if (m) procs.set(Number(m[1]), { ppid: Number(m[2]), cmd: m[3] }); }
  for (const [pid, p] of procs) {
    if (!ours(p.cmd)) continue;
    const par = procs.get(p.ppid);
    const gone = p.ppid === 1 || !par || (/^(\/bin\/)?(ba|z)?sh\b/.test(par.cmd) && par.ppid === 1);
    if (!gone || p.ppid === Number(serverPid) || (par && par.ppid === Number(serverPid))) continue;
    const sessionId = idOf(p.cmd); if (sessionId) out.push({ pid, sessionId });
  }
  return out;
}

// ---------- launching terminals ----------

const cmdValue = s => String(s).replace(/%/g, '%%');
const titleSafe = s => String(s).replace(/["&|<>^%;]/g, '').slice(0, 60);

// Builds a launcher script that sets everything explicitly, so it behaves the same
// however the terminal is opened (a new Windows Terminal tab doesn't inherit our environment).
function launchScript(cfg, account, cwd, claudeArgs, title) {
  const lines = IS_WIN
    ? ['@echo off', 'chcp 65001 >nul', `title ${titleSafe(title)}`,
        account.isDefault ? 'set "CLAUDE_CONFIG_DIR="' : `set "CLAUDE_CONFIG_DIR=${cmdValue(account.configDir)}"`,
        ...(cfg.prefs.cleanEnv ? OVERRIDE_VARS.map(v => `set "${v}="`) : []),
        `cd /d "${cmdValue(cwd)}"`,
        `call ${quoteForShell(cfg.claudeCommand)} ${claudeArgs}`.trim()]
    : ['#!/bin/sh', account.isDefault ? 'unset CLAUDE_CONFIG_DIR' : `export CLAUDE_CONFIG_DIR=${shq(account.configDir)}`,
        ...(cfg.prefs.cleanEnv ? OVERRIDE_VARS.map(v => `unset ${v}`) : []),
        ...(IS_MAC ? [`printf '\\033]0;%s\\007' ${shq(titleSafe(title))}`, 'clear'] : []),
        `cd ${shq(cwd)}`, `${shq(cfg.claudeCommand)} ${claudeArgs}`.trim()];
  return lines.join(IS_WIN ? '\r\n' : '\n') + (IS_WIN ? '\r\n' : '\n');
}

function cleanupLaunchScripts() {
  try {
    for (const f of fs.readdirSync(LAUNCH_DIR)) {
      // Only its own launch scripts and the pictures sent to Codex: the chats' pictures note (Claude Code
      // won't start without it) and the Commander's settings live here too.
      if (!/^(launch|codex)-/.test(f)) continue;
      const p = path.join(LAUNCH_DIR, f);
      const st = fs.statSync(p);
      if (Date.now() - st.mtimeMs > 2 * 24 * 3600 * 1000) fs.unlinkSync(p);
    }
  } catch { /* nothing to clean */ }
}

function spawnDetached(cmd, args, opts = {}) {
  return new Promise(resolve => {
    let child;
    try { child = spawn(cmd, args, { detached: true, stdio: 'ignore', ...opts }); }
    catch (err) { return resolve({ ok: false, error: err.message }); }
    let settled = false;
    child.on('error', err => { if (!settled) { settled = true; resolve({ ok: false, error: err.message }); } });
    child.on('spawn', () => { if (!settled) { settled = true; child.unref(); resolve({ ok: true }); } });
  });
}

// Opens a terminal running `claude <claudeArgs>` in `cwd` as `account`.
async function openTerminal(cfg, account, cwd, claudeArgs, label) {
  const title = `Claude - ${account.name}${label ? ` - ${label}` : ''}`;
  return runInTerminal(cfg, cwd, title, launchScript(cfg, account, cwd, claudeArgs, title));
}
// Opens a terminal running `codex <codexArgs>` in `cwd`.
async function openCodexTerminal(cfg, cwd, codexArgs, label) {
  const title = `Codex${label ? ` - ${label}` : ''}`;
  return runInTerminal(cfg, cwd, title, codexLaunchScript(cfg, cwd, codexArgs, title));
}
async function openAgyTerminal(cfg, bin, cwd, id, label) {
  const title = `Gemini${label ? ` - ${label}` : ''}`;
  return runInTerminal(cfg, cwd, title, agyLaunchScript(bin, cwd, id, title));
}
async function runInTerminal(cfg, cwd, title, script) {
  if (IS_MAC) return runInMacTerminal(cfg, title, script);
  const wantWT = cfg.prefs.terminal === 'auto' || cfg.prefs.terminal.startsWith('wt');
  const wt = wantWT && await hasWindowsTerminal();
  const how = wt ? (cfg.prefs.terminal === 'wt-window' ? 'Windows Terminal window' : 'Windows Terminal tab') : 'console window';

  if (DRY_RUN) return { dryRun: true, how, script };

  fs.mkdirSync(LAUNCH_DIR, { recursive: true });
  const file = path.join(LAUNCH_DIR, `launch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.cmd`);
  fs.writeFileSync(file, script);

  if (wt) {
    // Windows Terminal treats ";" as a command separator, so escape it in paths.
    const wtPath = p => p.replace(/;/g, '\\;');
    const r = await spawnDetached('wt.exe', ['-w', cfg.prefs.terminal === 'wt-window' ? 'new' : '0', 'new-tab', '--title', titleSafe(title), '-d', wtPath(cwd), 'cmd.exe', '/k', wtPath(file)], { cwd });
    if (r.ok) return { ok: true, how };
  }
  const r = await spawnDetached('cmd.exe', [`/d /c start "${titleSafe(title)}" cmd.exe /k "${file}"`], { cwd, windowsVerbatimArguments: true });
  return r.ok ? { ok: true, how: 'console window' } : { ok: false, error: r.error };
}

// macOS: a .command file opens in Terminal (or iTerm) and runs there.
const ITERM = '/Applications/iTerm.app';
async function runInMacTerminal(cfg, title, script) {
  const app = cfg.prefs.terminal === 'iterm' && fs.existsSync(ITERM) ? 'iTerm' : 'Terminal';
  const how = `${app} window`;
  if (DRY_RUN) return { dryRun: true, how, script };
  fs.mkdirSync(LAUNCH_DIR, { recursive: true });
  const file = path.join(LAUNCH_DIR, `launch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.command`);
  fs.writeFileSync(file, script, { mode: 0o700 });
  const r = await spawnDetached('open', ['-a', app, file]);
  return r.ok ? { ok: true, how } : { ok: false, error: r.error };
}

// Runs `claude <args>` without a window (used for "open in desktop app").
async function runHidden(cfg, account, cwd, claudeArgs) {
  if (DRY_RUN) return { dryRun: true, how: 'background', script: launchScript(cfg, account, cwd, claudeArgs, 'hidden') };
  const r = await runClaude(cfg, account, claudeArgs, { cwd, timeoutMs: 30000 });
  if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).trim().split(/\r?\n/).slice(-3).join(' ') || 'Claude Code reported an error.' };
  return { ok: true };
}

// A PowerShell line that does the same thing by hand.
function manualCommand(cfg, account, cwd, claudeArgs) {
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  const parts = [`Set-Location ${q(cwd)}`];
  parts.push(account.isDefault ? 'Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue' : `$env:CLAUDE_CONFIG_DIR = ${q(account.configDir)}`);
  if (!IS_WIN) {
    const env = account.isDefault ? '' : `CLAUDE_CONFIG_DIR=${shq(account.configDir)} `;
    return `cd ${shq(cwd)} && ${env}${shq(cfg.claudeCommand)} ${claudeArgs}`.trim();
  }
  const claude = /\s/.test(cfg.claudeCommand) ? `& ${q(cfg.claudeCommand)}` : cfg.claudeCommand;
  parts.push(`${claude} ${claudeArgs}`.trim());
  return parts.join('; ');
}

// ---------- windows, explorer, shortcuts ----------

// Chromium browsers on a Mac that can show a page as its own window (--app).
const MAC_BROWSERS = [
  ['Chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  ['Edge', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  ['Brave', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
  ['Chromium', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
];
const browserName = p => (IS_MAC ? (MAC_BROWSERS.find(([, x]) => x === p) || ['Chrome'])[0] : path.basename(p, '.exe') === 'chrome' ? 'Chrome' : 'Edge');

function findAppBrowser() {
  if (IS_MAC) { const hit = MAC_BROWSERS.find(([, p]) => fs.existsSync(p)); return hit ? hit[1] : null; }
  if (!IS_WIN) return null;
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}

async function openAppWindow(url, prefs) {
  if (NO_BROWSER || !(IS_WIN || IS_MAC)) return { ok: false };
  const browser = prefs.appWindow ? findAppBrowser() : null;
  if (browser) {
    // On a Mac, a profile of its own makes it a separate Chrome process, so the window opens even
    // while Chrome is already running, and gets its own Dock icon.
    const args = IS_MAC ? [`--app=${url}`, `--user-data-dir=${webProfileDir('app')}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,860'] : [`--app=${url}`, '--window-size=1280,860'];
    const r = await spawnDetached(browser, args);
    if (r.ok) return r;
  }
  if (IS_MAC) return spawnDetached('open', [url]);
  return spawnDetached('cmd.exe', [`/d /c start "" "${url}"`], { windowsVerbatimArguments: true });
}

// Opens a link in the default browser (used for the ChatGPT sign-in page).
async function openUrl(url) {
  if (!/^https:\/\//.test(url)) return { ok: false, error: 'Only https links can be opened.' };
  if (DRY_RUN || NO_BROWSER) return { dryRun: true, how: 'browser', script: url };
  if (IS_MAC) return spawnDetached('open', [url]);
  // rundll32 hands the link to the default browser without going through a shell.
  return spawnDetached('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
}

// claude.ai in its own browser profile per account, so each account stays signed in on the web too.
function webProfileDir(accountId) {
  const base = IS_WIN ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : IS_MAC ? path.join(os.homedir(), 'Library', 'Application Support') : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'SessionSwitcher', 'web', String(accountId).replace(/[^\w-]/g, '_'));
}
async function openWebProfile(url, accountId) {
  const dir = webProfileDir(accountId);
  if (DRY_RUN) return { dryRun: true, how: 'browser window', script: `chrome --app=${url} --user-data-dir="${dir}"` };
  const browser = findAppBrowser();
  if (!browser) return { ok: false, error: `${IS_MAC ? 'Google Chrome' : 'Chrome or Microsoft Edge'} is needed to keep each account signed in to claude.ai separately.` };
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* the browser will create it */ }
  return spawnDetached(browser, [`--app=${url}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--window-size=1320,920']);
}

async function revealInExplorer(target, selectFile) {
  if (IS_MAC && !DRY_RUN) return spawnDetached('open', selectFile ? ['-R', target] : [target]);
  if (DRY_RUN) return { dryRun: true, how: 'Explorer', script: `explorer.exe ${selectFile ? '/select,' : ''}"${target}"` };
  return spawnDetached('explorer.exe', [selectFile ? `/select,"${target}"` : `"${target}"`], { windowsVerbatimArguments: true });
}

// Windows' own "choose a folder" window, on top of everything, starting at `start`.
async function pickFolder(start, title) {
  if (DRY_RUN) return { dryRun: true };
  if (IS_MAC) return pickFolderMac(start, title);
  const q = s => `'${String(s || '').replace(/'/g, "''")}'`;
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$f = New-Object System.Windows.Forms.FolderBrowserDialog',
    `$f.Description = ${q(title || 'Choose a folder')}`,
    '$f.ShowNewFolderButton = $true',
    `$p = ${q(start)}`,
    'if ($p -and (Test-Path -LiteralPath $p)) { $f.SelectedPath = $p }',
    '$o = New-Object System.Windows.Forms.Form',
    "$o.TopMost = $true; $o.ShowInTaskbar = $false; $o.StartPosition = 'CenterScreen'; $o.Size = New-Object System.Drawing.Size(1,1); $o.Opacity = 0",
    '$o.Show(); $o.Activate()',
    '$r = $f.ShowDialog($o)',
    '$o.Close()',
    'if ($r -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.SelectedPath) }',
  ].join('; ');
  const r = await runPowerShell(ps, { sta: true, timeoutMs: 10 * 60 * 1000 });
  if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).trim().slice(0, 300) || 'The folder window couldn’t open.' };
  const picked = r.stdout.trim();
  return picked ? { ok: true, path: picked } : { cancelled: true };
}

// The Finder's own "choose a folder" window. AppleScript strings only need \\ and " escaped.
async function pickFolderMac(start, title) {
  const as = s => `"${String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const at = start && fs.existsSync(start) ? ` default location (POSIX file ${as(start)})` : '';
  const script = `activate\nPOSIX path of (choose folder with prompt ${as(title || 'Choose a folder')}${at})`;
  const r = await new Promise(resolve => {
    const child = spawn('osascript', ['-e', script]);
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => resolve({ code: -1, out, err: e.message }));
    child.on('close', code => resolve({ code, out, err }));
  });
  if (r.code !== 0) return /-128|cancel/i.test(r.err) ? { cancelled: true } : { ok: false, error: r.err.trim().slice(0, 300) || 'The folder window couldn’t open.' };
  const picked = r.out.trim().replace(/(.)\/$/, '$1');
  return picked ? { ok: true, path: picked } : { cancelled: true };
}

// macOS: a small app in ~/Applications that starts Session Switcher, so it's in Launchpad and Spotlight.
async function createMacApp(appDir) {
  if (DRY_RUN) return { dryRun: true, how: 'app', script: 'Session Switcher.app in ~/Applications' };
  const launcher = path.join(appDir, 'Session Switcher.command');
  const bundle = path.join(os.homedir(), 'Applications', 'Session Switcher.app');
  const script = `do shell script "/bin/sh " & quoted form of ${JSON.stringify(launcher)} & " --background > /dev/null 2>&1 &"`;
  try { fs.mkdirSync(path.dirname(bundle), { recursive: true }); } catch { /* exists */ }
  const r = await new Promise(resolve => {
    const child = spawn('osacompile', ['-o', bundle, '-e', script]);
    let err = '';
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => resolve({ code: -1, err: e.message }));
    child.on('close', code => resolve({ code, err }));
  });
  if (r.code !== 0) return { ok: false, error: r.err.trim().slice(0, 300) || 'Couldn’t create the app.' };
  const icns = path.join(appDir, 'macos', 'icon.icns');
  if (fs.existsSync(icns)) {
    try {
      fs.copyFileSync(icns, path.join(bundle, 'Contents', 'Resources', 'applet.icns'));
      fs.rmSync(path.join(bundle, 'Contents', 'Resources', 'Assets.car'), { force: true }); // it would win over applet.icns
      fs.utimesSync(bundle, new Date(), new Date()); // so the Finder notices the new icon
    } catch { /* keep the default icon */ }
  }
  return { ok: true, where: bundle };
}

async function createDesktopShortcut(appDir) {
  if (IS_MAC && !DRY_RUN) return createMacApp(appDir);
  const vbs = path.join(appDir, 'Claude Switcher.vbs');
  const icon = path.join(appDir, 'icon.ico');
  if (DRY_RUN) return { dryRun: true, how: 'shortcut', script: `Shortcut to ${vbs}` };
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  const ps = [
    `$d=[Environment]::GetFolderPath('Desktop')`,
    `$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'Claude Session Switcher.lnk'))`,
    `$s.TargetPath='wscript.exe'`,
    `$s.Arguments='"' + ${q(vbs)} + '"'`,
    `$s.WorkingDirectory=${q(appDir)}`,
    fs.existsSync(icon) ? `$s.IconLocation=${q(icon)}` : '',
    `$s.Description='Resume Claude Code chats as any of your accounts'`,
    `$s.Save()`,
  ].filter(Boolean).join('; ');
  const r = await runPowerShell(ps, { timeoutMs: 20000 });
  return r.code === 0 ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().slice(0, 300) || 'PowerShell could not create the shortcut.' };
}

module.exports = { finishStopping, agentEnv, spawnDetached, refreshPath, openAgyTerminal, agyManualCommand, agyLaunchScript,
  IS_WIN, IS_MAC, DRY_RUN, OVERRIDE_VARS, browserName,
  spawnClaude, killTree, killPid, setKeeper, groupAlive,
  runCapture, runPowerShell, runClaude, claudeVersion, codexVersion, newestOnNpm, whereIs, hasWindowsTerminal, runningSessions, parseProcessList, leftoverChats, parseLeftovers, leftoverFinished, shellArgs, forget,
  parseVersion, versionAtLeast,
  launchScript, cleanupLaunchScripts, openTerminal, runHidden, manualCommand,
  spawnCodex, codexEnv, codexCommand, codexLaunchScript, codexManualCommand, openCodexTerminal, openUrl, runInTerminal,
  openAppWindow, revealInExplorer, pickFolder, createDesktopShortcut, findAppBrowser, openWebProfile, webProfileDir,
};
