'use strict';
// Zero-hook global Push-to-Talk key release watcher.
// Electron's globalShortcut emits keydown only (never keyup). When PTT fires on Windows,
// one tiny persistent PowerShell helper (started only when Voice is on) polls GetAsyncKeyState
// every 20 ms *only while the key is held*, then blocks on stdin at 0% CPU. Zero WH_KEYBOARD_LL hooks.
const { spawn } = require('child_process');

const SPECIAL_VK = {
  alt: 0x12, option: 0x12,
  control: 0x11, ctrl: 0x11, commandorcontrol: 0x11, cmdorctrl: 0x11,
  shift: 0x10,
  super: 0x5B, meta: 0x5B, command: 0x5B, cmd: 0x5B,
  '`': 0xC0, backquote: 0xC0, '~': 0xC0,
  space: 0x20, tab: 0x09,
  '-': 0xBD, minus: 0xBD,
  '=': 0xBB, equal: 0xBB,
  '[': 0xDB, bracketleft: 0xDB,
  ']': 0xDD, bracketright: 0xDD,
  '\\': 0xDC, backslash: 0xDC,
  ';': 0xBA, semicolon: 0xBA,
  "'": 0xDE, quote: 0xDE,
  ',': 0xBC, comma: 0xBC,
  '.': 0xBE, period: 0xBE,
  '/': 0xBF, slash: 0xBF,
  insert: 0x2D, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  capslock: 0x14,
};

function acceleratorToVks(acc) {
  if (!acc || typeof acc !== 'string') return [];
  const parts = acc.split('+').map(s => s.trim()).filter(Boolean);
  const vks = [];
  for (const raw of parts) {
    const lo = raw.toLowerCase();
    if (SPECIAL_VK[lo] !== undefined) { vks.push(SPECIAL_VK[lo]); continue; }
    if (/^[a-z]$/i.test(raw)) { vks.push(raw.toUpperCase().charCodeAt(0)); continue; }
    if (/^key[a-z]$/i.test(raw)) { vks.push(raw.slice(3).toUpperCase().charCodeAt(0)); continue; }
    if (/^\d$/.test(raw)) { vks.push(0x30 + Number(raw)); continue; }
    if (/^digit\d$/i.test(raw)) { vks.push(0x30 + Number(raw.slice(5))); continue; }
    const fm = /^f(\d{1,2})$/i.exec(raw);
    if (fm) { const n = Number(fm[1]); if (n >= 1 && n <= 24) { vks.push(0x6F + n); continue; } }
  }
  return [...new Set(vks)];
}

const WIN_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Threading;
using System.Runtime.InteropServices;
public static class SsKeyHold {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  public static bool AllDown(int[] vks) {
    for (int i = 0; i < vks.Length; i++) {
      if ((GetAsyncKeyState(vks[i]) & 0x8000) == 0) return false;
    }
    return vks.Length > 0;
  }
  public static void WaitUp(int[] vks, int maxMs) {
    int waited = 0;
    while (waited < maxMs && AllDown(vks)) {
      Thread.Sleep(20);
      waited += 20;
    }
  }
}
'@
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ($line -eq 'bye') { break }
  if ($line -match '^wait\s+(.+)$') {
    $nums = @($Matches[1].Trim().Split(' ') | ForEach-Object { [int]$_ })
    [SsKeyHold]::WaitUp($nums, 90000)
    [Console]::Out.WriteLine('up')
    [Console]::Out.Flush()
  }
}
`;

function createKeyWatcher({ platform = process.platform, log = () => {}, spawnImpl = spawn } = {}) {
  let proc = null, ready = false, holding = false, onUp = null, buf = '', safetyTimer = null;

  function clearHold(notify) {
    clearTimeout(safetyTimer);
    safetyTimer = null;
    const cb = onUp;
    holding = false;
    onUp = null;
    if (notify && typeof cb === 'function') {
      try { cb(); } catch { /* listener error */ }
    }
  }

  function start() {
    if (platform !== 'win32' || proc) return;
    let child;
    try {
      child = spawnImpl('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-EncodedCommand', Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64'),
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch (err) {
      log(`Voice PTT helper could not start: ${err.message}`);
      return;
    }
    proc = child;
    ready = false;
    buf = '';
    child.on('error', () => { if (proc === child) { proc = null; ready = false; clearHold(true); } });
    child.on('exit', () => { if (proc === child) { proc = null; ready = false; clearHold(true); } });
    if (child.stdin && child.stdin.on) child.stdin.on('error', () => {});
    if (child.stdout) {
      if (child.stdout.setEncoding) child.stdout.setEncoding('utf8');
      child.stdout.on('data', d => {
        if (proc !== child) return;
        buf += String(d);
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line === 'ready') { ready = true; continue; }
          if (line === 'up') clearHold(true);
        }
      });
    }
  }

  function beginHold(acc, onRelease) {
    if (holding) return false;
    const vks = acceleratorToVks(acc);
    if (platform !== 'win32' || !vks.length) return false;
    if (!proc) start();
    if (!proc || !ready) return false;
    holding = true;
    onUp = onRelease;
    safetyTimer = setTimeout(() => clearHold(true), 92000);
    if (safetyTimer.unref) safetyTimer.unref();
    try {
      proc.stdin.write(`wait ${vks.join(' ')}\n`);
    } catch {
      clearHold(false);
      return false;
    }
    return true;
  }

  function stop() {
    clearHold(false);
    if (!proc) return;
    const p = proc;
    proc = null;
    ready = false;
    try { p.stdin.write('bye\n'); p.stdin.end(); } catch { /* gone */ }
    setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 400).unref();
  }

  return {
    start,
    stop,
    beginHold,
    isReady: () => ready,
    isHolding: () => holding,
  };
}

module.exports = { acceleratorToVks, createKeyWatcher };
