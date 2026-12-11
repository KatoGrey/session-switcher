'use strict';
// Cross-platform interactive PTY terminal manager for Session Switcher.
// Uses zero C++ native addons so Windows x64 and macOS (arm64 + x64) installers build cleanly
// across both Node.js and Electron 44 without ABI mismatches:
//   - Windows 10/11: compiles bin/pty-win.cs once into dataDir/bin/ via built-in .NET csc.exe (real Win32 ConPTY)
//   - macOS & Linux: runs bin/pty-posix.py via built-in python3 (real POSIX pty.openpty + TIOCSWINSZ)
//   - Fallback: piped interactive shell if neither helper runtime is available.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const sys = require('./system');

const MAX_SESSIONS = 12;
const SCROLLBACK_MAX = 128 * 1024; // 128 KB UTF-8 scrollback per terminal tab
const OSC_TITLE_RE = /\x1b\](?:0|2);([^\x07\x1b]{1,120})(?:\x07|\x1b\\)/g;
// eslint-disable-next-line no-control-regex
const ANSI_STRIP_RE = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g;

function frameInput(buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf || ''), 'utf8');
  const out = Buffer.allocUnsafe(5 + data.length);
  out[0] = 0x00;
  out.writeUInt32BE(data.length, 1);
  data.copy(out, 5);
  return out;
}

function frameResize(cols, rows) {
  const out = Buffer.allocUnsafe(5);
  out[0] = 0x01;
  out.writeUInt16BE(Math.max(2, Math.min(500, cols | 0)), 1);
  out.writeUInt16BE(Math.max(1, Math.min(500, rows | 0)), 3);
  return out;
}

function findOnPath(exe) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, exe);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* next */ }
  }
  return null;
}

function defaultShell(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const pwsh = findOnPath('pwsh.exe');
    if (pwsh) return { bin: pwsh, args: ['-NoLogo'], label: 'PowerShell 7', cmdLine: `"${pwsh}" -NoLogo` };
    const ps = findOnPath('powershell.exe') || path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return { bin: ps, args: ['-NoLogo'], label: 'PowerShell', cmdLine: `"${ps}" -NoLogo` };
  }
  const userShell = env.SHELL && fs.existsSync(env.SHELL) ? env.SHELL : null;
  const bin = userShell || (platform === 'darwin' && fs.existsSync('/bin/zsh') ? '/bin/zsh' : fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh');
  const name = path.basename(bin);
  const args = name === 'zsh' || name === 'bash' ? ['-l'] : [];
  return { bin, args, label: name, cmdLine: bin };
}

function findCsc(env = process.env) {
  const root = env.WINDIR || env.SystemRoot || 'C:\\Windows';
  const cands = [
    path.join(root, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(root, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  return cands.find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

function findPython3(platform = process.platform) {
  // On macOS, check Homebrew/official Python before /usr/bin/python3 because /usr/bin/python3 is an
  // Apple shim that triggers an Xcode Command Line Tools GUI prompt when CLT is not installed.
  const hasAppleClt = platform !== 'darwin' || (() => {
    try { return spawnSync('xcode-select', ['-p'], { timeout: 2000, stdio: 'ignore' }).status === 0; } catch { return false; }
  })();
  const cands = platform === 'darwin'
    ? ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/Library/Frameworks/Python.framework/Versions/Current/bin/python3', ...(hasAppleClt ? ['/usr/bin/python3'] : []), 'python3']
    : ['/usr/bin/python3', '/usr/local/bin/python3', 'python3'];
  for (const cand of cands) {
    if (cand === 'python3' && platform === 'darwin' && !hasAppleClt) {
      const resolved = findOnPath('python3');
      if (!resolved || resolved === '/usr/bin/python3') continue;
    }
    if (cand.includes('/') && !fs.existsSync(cand)) continue;
    try {
      const r = spawnSync(cand, ['--version'], { timeout: 3000, stdio: 'ignore', windowsHide: true });
      if (r.status === 0) return cand;
    } catch { /* try next */ }
  }
  return null;
}

function cleanEnv(extra = null) {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^SWITCHER_/i.test(k)) continue;
    if (k === 'ELECTRON_RUN_AS_NODE') continue;
    if (v !== undefined) out[k] = v;
  }
  out.TERM = 'xterm-256color';
  out.COLORTERM = 'truecolor';
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) {
      if (v === null || v === undefined) delete out[k];
      else out[k] = String(v);
    }
  }
  return out;
}

function createTerminalManager({ appDir, dataDir, log = () => {}, dryRun = false } = {}) {
  const sessions = new Map();
  let winExePath = null;
  let winCompileAttempted = false;
  let posixPython = undefined;

  function ensureWinHelper() {
    if (winExePath && fs.existsSync(winExePath)) return winExePath;
    if (winCompileAttempted) return null;
    winCompileAttempted = true;
    const src = path.join(appDir, 'bin', 'pty-win.cs');
    const csc = findCsc();
    if (!csc || !fs.existsSync(src)) return null;
    try {
      const code = fs.readFileSync(src, 'utf8');
      const hash = crypto.createHash('sha1').update(code).digest('hex').slice(0, 10);
      const binDir = path.join(dataDir, 'bin');
      fs.mkdirSync(binDir, { recursive: true });
      const target = path.join(binDir, `pty-win-${hash}.exe`);
      if (fs.existsSync(target)) { winExePath = target; return target; }
      // Compile into a unique temp file then rename atomically so parallel calls never collide.
      const tmpOut = path.join(binDir, `.pty-win-${process.pid}-${Date.now().toString(36)}.exe`);
      const r = spawnSync(csc, ['/nologo', '/optimize+', '/target:exe', `/out:${tmpOut}`, src], {
        timeout: 20000,
        windowsHide: true,
        encoding: 'utf8',
      });
      if (r.status !== 0 || !fs.existsSync(tmpOut)) {
        log(`ConPTY helper compile skipped: ${(r.stdout || r.stderr || '').trim().slice(0, 200)}`);
        try { fs.unlinkSync(tmpOut); } catch { /* ignore */ }
        return null;
      }
      try {
        fs.renameSync(tmpOut, target);
      } catch {
        // Another process finished renaming the exact same hash at the same moment.
        try { fs.unlinkSync(tmpOut); } catch { /* ignore */ }
        if (!fs.existsSync(target)) return null;
      }
      // Clean stale versions quietly.
      try {
        for (const f of fs.readdirSync(binDir)) {
          if (/^pty-win-[0-9a-f]+\.exe$/i.test(f) && f !== path.basename(target)) {
            try { fs.unlinkSync(path.join(binDir, f)); } catch { /* locked */ }
          }
        }
      } catch { /* ignore */ }
      winExePath = target;
      return target;
    } catch (err) {
      log(`ConPTY helper error: ${err.message}`);
      return null;
    }
  }

  function ensurePosixPython() {
    if (posixPython !== undefined) return posixPython;
    const script = path.join(appDir, 'bin', 'pty-posix.py');
    posixPython = fs.existsSync(script) ? findPython3() : null;
    return posixPython;
  }

  function summary(s) {
    return {
      id: s.id,
      cwd: s.cwd,
      title: s.title,
      shell: s.shellLabel,
      pty: s.pty,
      cols: s.cols,
      rows: s.rows,
      alive: s.alive,
      exitCode: s.exitCode,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
    };
  }

  function broadcast(s, obj) {
    const str = JSON.stringify(obj);
    for (const ws of s.clients) {
      if (ws.isOpen()) ws.sendText(str);
      else s.clients.delete(ws);
    }
  }

  function appendScrollback(s, text) {
    if (!text) return;
    s.scrollback += text;
    if (s.scrollback.length > SCROLLBACK_MAX * 1.35) {
      s.scrollback = s.scrollback.slice(-SCROLLBACK_MAX);
    }
    // Extract OSC terminal window titles (e.g., Claude Code, vim, npm, zsh).
    let m;
    OSC_TITLE_RE.lastIndex = 0;
    let nextTitle = null;
    while ((m = OSC_TITLE_RE.exec(text)) !== null) {
      const clean = m[1].trim().slice(0, 60);
      if (clean) nextTitle = clean;
    }
    if (nextTitle && nextTitle !== s.title) {
      s.title = nextTitle;
      broadcast(s, { type: 'title', title: s.title });
    }
  }

  function writeTo(s, data) {
    if (!s || !s.alive || !s.proc || !s.proc.stdin || !s.proc.stdin.writable) return false;
    s.lastActiveAt = Date.now();
    try {
      if (s.framed) s.proc.stdin.write(frameInput(data));
      else s.proc.stdin.write(data);
      return true;
    } catch { return false; }
  }

  function create({ cwd = '', cols = 100, rows = 28, title = '', cmd = '', env = null } = {}) {
    const aliveList = [...sessions.values()].filter(x => x.alive);
    if (aliveList.length >= MAX_SESSIONS) {
      throw Object.assign(new Error(`You already have ${MAX_SESSIONS} open terminals. Close one before starting another.`), { status: 429 });
    }
    let dir = String(cwd || '').trim();
    if (!dir || !fs.existsSync(dir)) dir = os.homedir();
    else {
      try { if (!fs.statSync(dir).isDirectory()) dir = path.dirname(dir); } catch { dir = os.homedir(); }
    }

    const c = Math.max(20, Math.min(400, Number(cols) || 100));
    const r = Math.max(5, Math.min(200, Number(rows) || 28));
    const sh = defaultShell();
    const id = `t-${crypto.randomBytes(5).toString('hex')}`;
    const childEnv = cleanEnv(env);

    const s = {
      id,
      cwd: dir,
      title: String(title || '').trim() || sh.label,
      shellLabel: sh.label,
      pty: false,
      framed: false,
      cols: c,
      rows: r,
      alive: true,
      exitCode: null,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      scrollback: '',
      clients: new Set(),
      proc: null,
      cmdSent: false,
      cmdTimer: null,
    };

    if (dryRun) {
      s.pty = true;
      s.scrollback = `[dry-run terminal in ${dir}]\r\n$ `;
      if (cmd) s.scrollback += `${cmd}\r\n`;
      sessions.set(id, s);
      return summary(s);
    }

    let proc = null;
    if (process.platform === 'win32') {
      const helper = ensureWinHelper();
      if (helper) {
        s.pty = true;
        s.framed = true;
        proc = spawn(helper, [String(c), String(r), sh.cmdLine], {
          cwd: dir,
          env: childEnv,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      }
    } else {
      const py = ensurePosixPython();
      if (py) {
        s.pty = true;
        s.framed = true;
        const script = path.join(appDir, 'bin', 'pty-posix.py');
        proc = spawn(py, ['-u', script, String(c), String(r), sh.bin, ...sh.args], {
          cwd: dir,
          env: childEnv,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      }
    }

    if (!proc) {
      // Graceful non-PTY fallback.
      s.pty = false;
      s.framed = false;
      proc = spawn(sh.bin, sh.args, {
        cwd: dir,
        env: childEnv,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    }

    s.proc = proc;
    sessions.set(id, s);

    const runInitialCmd = () => {
      if (s.cmdSent || !cmd) return;
      s.cmdSent = true;
      clearTimeout(s.cmdTimer);
      s.cmdTimer = null;
      const line = String(cmd).replace(/\r?\n+$/, '');
      if (line) writeTo(s, `${line}\r`);
    };

    const onChunk = buf => {
      const text = buf.toString('utf8');
      s.lastActiveAt = Date.now();
      appendScrollback(s, text);
      broadcast(s, { type: 'data', data: text });
      if (cmd && !s.cmdSent) {
        // Wait for an actual shell prompt ending (e.g. PS C:\...> or $ / %) before typing cmd so
        // PowerShell's startup banner / PSReadLine init cannot swallow early input under heavy load.
        const visible = s.scrollback.replace(ANSI_STRIP_RE, '').trim();
        if (/[>$#%❯➜]\s*$/.test(visible)) {
          clearTimeout(s.cmdTimer);
          s.cmdTimer = setTimeout(runInitialCmd, 260);
        } else if (visible.length >= 2 && !s.cmdTimer) {
          s.cmdTimer = setTimeout(runInitialCmd, 1400);
        }
      }
    };

    proc.stdout.on('data', onChunk);
    proc.stderr.on('data', onChunk);
    proc.stdin.on('error', () => { /* child exited */ });

    const finish = code => {
      if (!s.alive) return;
      s.alive = false;
      s.exitCode = code == null ? 0 : code;
      clearTimeout(s.cmdTimer);
      s.cmdTimer = null;
      broadcast(s, { type: 'exit', code: s.exitCode });
    };

    proc.on('error', err => {
      const msg = `\r\n[Terminal error: ${err.message}]\r\n`;
      appendScrollback(s, msg);
      broadcast(s, { type: 'data', data: msg });
      finish(-1);
    });
    proc.on('exit', code => finish(code));

    if (cmd) {
      // Fallback timer in case a custom shell emits no prompt before accepting input.
      s.cmdTimer = setTimeout(runInitialCmd, 2800);
    }

    // Evict oldest exited sessions if map grows large.
    if (sessions.size > MAX_SESSIONS * 2) {
      for (const [k, v] of sessions) {
        if (!v.alive && !v.clients.size) sessions.delete(k);
        if (sessions.size <= MAX_SESSIONS) break;
      }
    }

    log(`Terminal ${id}: started ${s.shellLabel} (${s.pty ? 'PTY' : 'pipe'}) in ${dir}`);
    return summary(s);
  }

  function get(id) {
    const s = sessions.get(String(id || ''));
    if (!s) throw Object.assign(new Error('Terminal session not found.'), { status: 404 });
    return s;
  }

  function list(cwd = null) {
    const norm = p => (process.platform === 'win32' ? String(p || '').toLowerCase() : String(p || ''));
    const want = cwd ? norm(cwd) : null;
    return [...sessions.values()]
      .filter(s => !want || norm(s.cwd) === want)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(summary);
  }

  function write(id, data) {
    const s = get(id);
    if (dryRun) {
      const txt = String(data || '');
      appendScrollback(s, txt);
      broadcast(s, { type: 'data', data: txt });
      return true;
    }
    return writeTo(s, data);
  }

  function resize(id, cols, rows) {
    const s = get(id);
    const c = Math.max(20, Math.min(400, Number(cols) || s.cols));
    const r = Math.max(5, Math.min(200, Number(rows) || s.rows));
    s.cols = c;
    s.rows = r;
    if (!s.alive || !s.proc || !s.framed || !s.proc.stdin || !s.proc.stdin.writable) return summary(s);
    try { s.proc.stdin.write(frameResize(c, r)); } catch { /* ignore */ }
    return summary(s);
  }

  function attach(id, ws) {
    const s = sessions.get(String(id || ''));
    if (!s) {
      ws.sendText(JSON.stringify({ type: 'error', error: 'Terminal session not found.' }));
      ws.close(1008, 'Not found');
      return;
    }
    s.clients.add(ws);
    ws.sendText(JSON.stringify({
      type: 'init',
      ...summary(s),
      scrollback: s.scrollback,
    }));
    ws.onMessage(raw => {
      let msg;
      try { msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'input' && typeof msg.data === 'string') {
        if (dryRun) {
          appendScrollback(s, msg.data);
          broadcast(s, { type: 'data', data: msg.data });
        } else {
          writeTo(s, msg.data);
        }
      } else if (msg.type === 'resize') {
        resize(id, msg.cols, msg.rows);
      }
    });
    ws.onClose(() => { s.clients.delete(ws); });
  }

  async function kill(id) {
    const s = sessions.get(String(id || ''));
    if (!s) return { ok: true };
    clearTimeout(s.cmdTimer);
    s.cmdTimer = null;
    if (s.alive && s.proc) {
      try { s.proc.stdin.end(); } catch { /* ignore */ }
      try { await sys.killTree(s.proc, { hardAfterMs: 1500 }); } catch { try { s.proc.kill(); } catch { /* ignore */ } }
    }
    s.alive = false;
    broadcast(s, { type: 'exit', code: s.exitCode ?? 0 });
    for (const ws of [...s.clients]) { try { ws.close(1000, 'Terminal closed'); } catch { /* ignore */ } }
    s.clients.clear();
    sessions.delete(s.id);
    return { ok: true };
  }

  async function stopAll() {
    await Promise.all([...sessions.keys()].map(id => kill(id).catch(() => {})));
  }

  return { create, list, write, resize, attach, kill, stopAll, defaultShell, frameInput, frameResize };
}

module.exports = { createTerminalManager, defaultShell, frameInput, frameResize };
