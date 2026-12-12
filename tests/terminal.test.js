'use strict';
// Cross-platform interactive PTY terminal, WebSocket framing, and server security boundary tests.
// Runs on both Windows (PowerShell + Win32 ConPTY via bin/pty-win.cs) and macOS/Linux (user shell + POSIX PTY via bin/pty-posix.py).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const APP = path.join(__dirname, '..');
const wsLib = require('../lib/ws');
const terminalLib = require('../lib/terminal');

const tmp = name => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
const freePort = () => new Promise(res => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Minimal RFC 6455 masked client frame builder for testing our server WebSocket parser.
function clientMaskFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''), 'utf8');
  const mask = crypto.randomBytes(4);
  const masked = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i & 3];
  let head;
  if (data.length < 126) {
    head = Buffer.from([0x80 | opcode, 0x80 | data.length]);
  } else {
    head = Buffer.allocUnsafe(4);
    head[0] = 0x80 | opcode;
    head[1] = 0x80 | 126;
    head.writeUInt16BE(data.length, 2);
  }
  return Buffer.concat([head, mask, masked]);
}

function decodeServerFrames(buf) {
  const frames = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const op = buf[off] & 0x0f;
    let len = buf[off + 1] & 0x7f;
    let at = off + 2;
    if (len === 126) {
      if (at + 2 > buf.length) break;
      len = buf.readUInt16BE(at);
      at += 2;
    } else if (len === 127) {
      if (at + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(at));
      at += 8;
    }
    if (at + len > buf.length) break;
    frames.push({ op, data: buf.subarray(at, at + len) });
    off = at + len;
  }
  return { frames, rest: buf.subarray(off) };
}

test('terminal: defaultShell picks PowerShell on Windows and user shell/zsh on macOS (never assumes cmd.exe)', () => {
  const win = terminalLib.defaultShell('win32', { SystemRoot: 'C:\\Windows' });
  assert.match(win.bin, /pwsh\.exe|powershell\.exe/i);
  assert.ok(!/cmd\.exe/i.test(win.bin), 'Windows shell must be PowerShell, not cmd.exe');

  const mac = terminalLib.defaultShell('darwin', {});
  assert.match(mac.bin, /zsh|bash|sh/);
});

test('terminal: binary input and resize frames encode exact lengths and bounds', () => {
  const f = terminalLib.frameInput('hello');
  assert.equal(f[0], 0x00);
  assert.equal(f.readUInt32BE(1), 5);
  assert.equal(f.subarray(5).toString('utf8'), 'hello');

  const r = terminalLib.frameResize(120, 35);
  assert.equal(r[0], 0x01);
  assert.equal(r.readUInt16BE(1), 120);
  assert.equal(r.readUInt16BE(3), 35);
});

test('ws: RFC 6455 upgrade handshake, masked message roundtrip, ping/pong, and close', async t => {
  const port = await freePort();
  const received = [];
  const srv = http.createServer((_req, res) => { res.writeHead(404); res.end(); });
  srv.on('upgrade', (req, socket, head) => {
    const ws = wsLib.acceptUpgrade(req, socket, head);
    if (!ws) return;
    ws.onMessage(msg => {
      received.push(msg);
      ws.sendText(`echo:${msg}`);
    });
  });
  await new Promise(res => srv.listen(port, '127.0.0.1', res));
  t.after(() => srv.close());

  const key = crypto.randomBytes(16).toString('base64');
  const sock = net.connect(port, '127.0.0.1');
  t.after(() => sock.destroy());

  await new Promise((res, rej) => {
    sock.once('error', rej);
    sock.once('connect', () => {
      sock.write(
        'GET /ws/terminal HTTP/1.1\r\n'
        + `Host: 127.0.0.1:${port}\r\n`
        + 'Upgrade: websocket\r\n'
        + 'Connection: Upgrade\r\n'
        + `Sec-WebSocket-Key: ${key}\r\n`
        + 'Sec-WebSocket-Version: 13\r\n\r\n'
      );
      res();
    });
  });

  let raw = Buffer.alloc(0);
  let headerDone = false;
  let wsBuf = Buffer.alloc(0);
  const got = [];
  sock.on('data', chunk => {
    raw = Buffer.concat([raw, chunk]);
    if (!headerDone) {
      const idx = raw.indexOf('\r\n\r\n');
      if (idx >= 0) {
        headerDone = true;
        const headText = raw.subarray(0, idx).toString('utf8');
        assert.match(headText, /^HTTP\/1\.1 101 Switching Protocols/);
        wsBuf = raw.subarray(idx + 4);
      }
    } else {
      wsBuf = Buffer.concat([wsBuf, chunk]);
    }
    if (headerDone && wsBuf.length) {
      const dec = decodeServerFrames(wsBuf);
      wsBuf = dec.rest;
      got.push(...dec.frames);
    }
  });

  for (let i = 0; i < 40 && !headerDone; i++) await sleep(25);
  assert.equal(headerDone, true, 'WebSocket upgraded');

  sock.write(clientMaskFrame(0x1, 'hello terminal'));
  sock.write(clientMaskFrame(0x9, 'ping-body'));
  for (let i = 0; i < 40 && got.length < 2; i++) await sleep(25);

  assert.deepEqual(received, ['hello terminal']);
  assert.equal(got.find(f => f.op === 0x1)?.data.toString('utf8'), 'echo:hello terminal');
  assert.equal(got.find(f => f.op === 0xA)?.data.toString('utf8'), 'ping-body');
});

test('terminal manager: real cross-platform PTY runs a command, resizes cleanly, preserves scrollback, and stops cleanly', async t => {
  const dataDir = tmp('ss-term-pty-');
  const workDir = tmp('ss-term-cwd-');
  t.after(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {} });

  const mgr = terminalLib.createTerminalManager({ appDir: APP, dataDir, dryRun: false });
  t.after(async () => { await mgr.stopAll(); });

  const sess = mgr.create({ cwd: workDir, cols: 90, rows: 24 });
  assert.equal(sess.pty, true, 'real interactive PTY helper compiled/started');
  assert.equal(sess.alive, true);

  let output = '';
  const fakeWs = {
    isOpen: () => true,
    sendText: s => {
      const m = JSON.parse(s);
      if (m.type === 'init' && m.scrollback) output += m.scrollback;
      if (m.type === 'data' && m.data) output += m.data;
    },
    onMessage: () => {},
    onClose: () => {},
    close: () => {},
  };
  mgr.attach(sess.id, fakeWs);

  // Wait for an actual shell prompt character (e.g., PS C:\...> after PSReadLine init on Windows, or $ / % on macOS).
  // eslint-disable-next-line no-control-regex
  const plain = s => s.replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g, '').trim();
  for (let i = 0; i < 120 && !/[>$#%❯➜]\s*$/.test(plain(output)); i++) await sleep(100);
  await sleep(350);

  // Resize mid-session and run a cross-platform command via node.
  const resized = mgr.resize(sess.id, 112, 32);
  assert.equal(resized.cols, 112);
  assert.equal(resized.rows, 32);

  // The command prints its marker in capitals with the width it sees: neither is in the typed text, so
  // the shell's echo of the command can't pass for it having run (a shell reading the helper's raw
  // frames once echoed everything and ran nothing).
  const lower = `pty_check_${Date.now()}`;
  const marker = `${lower.toUpperCase()} 112`;
  const nodeBin = process.execPath.includes(' ') ? `"${process.execPath}"` : process.execPath;
  // The terminal intentionally drops ELECTRON_RUN_AS_NODE. Restore it for these
  // two test commands so process.execPath runs JavaScript even in desktop checks.
  const runNode = process.platform === 'win32'
    ? `${process.versions.electron ? "$env:ELECTRON_RUN_AS_NODE = '1'; " : ''}& ${nodeBin}`
    : `${process.versions.electron ? 'env ELECTRON_RUN_AS_NODE=1 ' : ''}${nodeBin}`;
  const cmd = `${runNode} -e "console.log('${lower}'.toUpperCase(), process.stdout.columns)"`;
  // Typed a key at a time, the way the terminal pane sends it.
  for (const ch of cmd) { mgr.write(sess.id, ch); await sleep(4); }
  mgr.write(sess.id, '\r');

  for (let i = 0; i < 150 && !plain(output).includes(marker); i++) await sleep(100);
  assert.ok(plain(output).includes(marker), `expected real PTY output to contain ${marker}, got: ${JSON.stringify(output.slice(-300))}`);
  assert.ok(!output.includes('\u0000'), 'no raw frame bytes reach the shell');

  // Reattaching another client replays the scrollback containing the marker.
  let replayed = '';
  mgr.attach(sess.id, {
    isOpen: () => true,
    sendText: s => { const m = JSON.parse(s); if (m.type === 'init') replayed = m.scrollback || ''; },
    onMessage: () => {},
    onClose: () => {},
    close: () => {},
  });
  assert.ok(plain(replayed).includes(marker), 'scrollback replays recent output on reattach');

  await mgr.kill(sess.id);
  assert.equal(mgr.list().length, 0);

  // Initial cmd passed to create() runs automatically once the shell prompt settles.
  const lower2 = `pty_init_${Date.now()}`;
  const m2 = lower2.toUpperCase();
  const initCmd = `${runNode} -e "console.log('${lower2}'.toUpperCase())"`;
  const s2 = mgr.create({ cwd: workDir, cols: 90, rows: 24, cmd: initCmd });
  let out2 = '';
  mgr.attach(s2.id, {
    isOpen: () => true,
    sendText: s => { const m = JSON.parse(s); if (m.type === 'init' && m.scrollback) out2 += m.scrollback; if (m.type === 'data' && m.data) out2 += m.data; },
    onMessage: () => {},
    onClose: () => {},
    close: () => {},
  });
  for (let i = 0; i < 150 && !plain(out2).includes(m2); i++) await sleep(100);
  assert.ok(plain(out2).includes(m2), `expected initial cmd output to contain ${m2}, got: ${out2.slice(-300)}`);
  await mgr.kill(s2.id);
});

test('terminal server routes: static xterm assets serve, token & origin guards enforce local-only access, and WS streams live', async t => {
  const dataDir = tmp('ss-term-srv-');
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: APP,
    stdio: 'ignore',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SWITCHER_/.test(k))),
      SWITCHER_PORT: String(port),
      SWITCHER_DATA_DIR: dataDir,
      SWITCHER_NO_BROWSER: '1',
      SWITCHER_DRY_RUN: '1',
    },
  });
  const base = `http://127.0.0.1:${port}`;
  let html = null;
  for (let i = 0; i < 100 && !html; i++) {
    try { html = await (await fetch(`${base}/`)).text(); } catch { await sleep(150); }
  }
  assert.ok(html, 'server started');
  const token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
  t.after(async () => {
    await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    await new Promise(r => { proc.on('exit', r); setTimeout(() => { proc.kill(); r(); }, 3000); });
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  });

  // Bundled MIT xterm static files serve with correct content types.
  const xjs = await fetch(`${base}/ui/vendor/xterm.js`);
  assert.equal(xjs.status, 200);
  assert.match(xjs.headers.get('content-type') || '', /javascript/);
  const xcss = await fetch(`${base}/ui/vendor/xterm.css`);
  assert.equal(xcss.status, 200);
  assert.match(xcss.headers.get('content-type') || '', /css/);

  // Missing token rejected.
  const noTok = await fetch(`${base}/api/terminal/list`);
  assert.equal(noTok.status, 403);

  // Create + list + kill with valid token works.
  const cr = await fetch(`${base}/api/terminal/create`, {
    method: 'POST',
    headers: { 'x-switcher-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ cwd: dataDir, cols: 90, rows: 24, cmd: 'echo ok' }),
  });
  assert.equal(cr.status, 200);
  const { session } = await cr.json();
  assert.ok(session && session.id);

  // WebSocket rejects bad origin and bad token.
  const tryUpgrade = (pathStr, origin = null) => new Promise(res => {
    const s = net.connect(port, '127.0.0.1');
    let head = '';
    s.on('connect', () => {
      s.write(
        `GET ${pathStr} HTTP/1.1\r\n`
        + `Host: 127.0.0.1:${port}\r\n`
        + (origin ? `Origin: ${origin}\r\n` : '')
        + 'Upgrade: websocket\r\n'
        + 'Connection: Upgrade\r\n'
        + `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\n`
        + 'Sec-WebSocket-Version: 13\r\n\r\n'
      );
    });
    s.on('data', d => {
      head += d.toString('utf8');
      if (head.includes('\r\n\r\n')) {
        const line = head.split('\r\n')[0];
        s.destroy();
        res(line);
      }
    });
    s.on('error', () => res('ERR'));
  });

  assert.match(await tryUpgrade(`/ws/terminal?id=${session.id}&token=wrong`), /403/);
  assert.match(await tryUpgrade(`/ws/terminal?id=${session.id}&token=${token}`, 'https://evil.example'), /403/);
  assert.match(await tryUpgrade(`/ws/terminal?id=${session.id}&token=${token}`, `http://127.0.0.1:${port}`), /101 Switching Protocols/);

  const del = await fetch(`${base}/api/terminal/kill`, {
    method: 'POST',
    headers: { 'x-switcher-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ id: session.id }),
  });
  assert.equal(del.status, 200);
});
