'use strict';
// Zero-hook global Push-to-Talk key release watcher (Windows & macOS).
// Electron's globalShortcut emits keydown only (never keyup). When PTT fires:
// - Windows: one tiny persistent PowerShell helper polls GetAsyncKeyState every 20 ms *only while held*.
// - macOS: one tiny persistent osascript JXA helper polls CoreGraphics CGEventSourceKeyState every 20 ms
//   *only while held* (and emits 'fallback' if macOS restricts HID reads so the app seamlessly uses Tap-to-Toggle).
// Both sit blocked on stdin at 0% CPU while idle, are started only when Voice is on, and use zero keyboard hooks.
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

// Standard Apple Carbon / Quartz virtual key codes (HIToolbox/Events.h).
const MAC_MODS = {
  control: [59, 62], ctrl: [59, 62],
  alt: [58, 61], option: [58, 61],
  shift: [56, 60],
  command: [55, 54], cmd: [55, 54], commandorcontrol: [55, 54], cmdorctrl: [55, 54], meta: [55, 54], super: [55, 54],
};
const MAC_KEYS = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15,
  y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, equal: 24, '9': 25,
  '7': 26, '-': 27, minus: 27, '8': 28, '0': 29, ']': 30, bracketright: 30, o: 31, u: 32,
  '[': 33, bracketleft: 33, i: 34, p: 35, l: 37, j: 38, "'": 39, quote: 39, k: 40,
  ';': 41, semicolon: 41, '\\': 42, backslash: 42, ',': 43, comma: 43, '/': 44, slash: 44,
  n: 45, m: 46, '.': 47, period: 47, tab: 48, space: 49, '`': 50, backquote: 50, '~': 50,
  capslock: 57,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100,
  f9: 101, f10: 109, f11: 103, f12: 111,
  home: 115, pageup: 116, end: 119, pagedown: 121,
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

function acceleratorToMacGroups(acc) {
  if (!acc || typeof acc !== 'string') return [];
  const parts = acc.split('+').map(s => s.trim()).filter(Boolean);
  const groups = [];
  const seen = new Set();
  for (const raw of parts) {
    let lo = raw.toLowerCase();
    if (/^key[a-z]$/.test(lo)) lo = lo.slice(3);
    else if (/^digit\d$/.test(lo)) lo = lo.slice(5);
    const mod = MAC_MODS[lo];
    if (mod) {
      const k = mod.join('|');
      if (!seen.has(k)) { seen.add(k); groups.push(mod.slice()); }
      continue;
    }
    if (MAC_KEYS[lo] !== undefined) {
      const k = String(MAC_KEYS[lo]);
      if (!seen.has(k)) { seen.add(k); groups.push([MAC_KEYS[lo]]); }
    }
  }
  return groups;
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

// macOS JXA (JavaScript for Automation) helper using built-in CoreGraphics CGEventSourceKeyState.
// Blocks on stdin at 0% CPU when idle; polls every 20 ms only during an active hold.
const MAC_JXA_SCRIPT = `
ObjC.import('Foundation');
ObjC.import('CoreGraphics');
ObjC.import('stdio');
function out(s) {
  var data = $(s + '\\n').dataUsingEncoding($.NSUTF8StringEncoding);
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(data);
}
function groupDown(g) {
  for (var i = 0; i < g.length; i++) {
    if ($.CGEventSourceKeyState(1, g[i])) return true;
  }
  return false;
}
function allDown(groups) {
  for (var i = 0; i < groups.length; i++) {
    if (!groupDown(groups[i])) return false;
  }
  return groups.length > 0;
}
out('ready');
var stdin = $.NSFileHandle.fileHandleWithStandardInput;
var buf = '';
while (true) {
  var chunk = stdin.availableData;
  if (!chunk || chunk.length === 0) break;
  buf += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(chunk, $.NSUTF8StringEncoding));
  var idx;
  while ((idx = buf.indexOf('\\n')) >= 0) {
    var line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (line === 'bye') $.exit(0);
    if (line.indexOf('wait ') === 0) {
      var groups = line.slice(5).trim().split(/\\s+/).map(function (tok) {
        return tok.split('|').map(function (n) { return parseInt(n, 10); }).filter(function (n) { return !isNaN(n); });
      }).filter(function (g) { return g.length > 0; });
      if (!allDown(groups)) {
        out('fallback');
      } else {
        var waited = 0;
        while (waited < 90000 && allDown(groups)) {
          $.NSThread.sleepForTimeInterval(0.02);
          waited += 20;
        }
        out('up');
      }
    }
  }
}
`;

function createKeyWatcher({ platform = process.platform, log = () => {}, spawnImpl = spawn } = {}) {
  let proc = null, ready = false, holding = false, onUp = null, onFb = null, buf = '', safetyTimer = null;

  function clearHold(kind) {
    clearTimeout(safetyTimer);
    safetyTimer = null;
    const cbUp = onUp, cbFb = onFb;
    holding = false;
    onUp = null;
    onFb = null;
    if (kind === 'up' && typeof cbUp === 'function') {
      try { cbUp(); } catch { /* listener error */ }
    } else if (kind === 'fallback' && typeof cbFb === 'function') {
      try { cbFb(); } catch { /* listener error */ }
    }
  }

  function start() {
    if ((platform !== 'win32' && platform !== 'darwin') || proc) return;
    let child;
    try {
      if (platform === 'win32') {
        child = spawnImpl('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
          '-EncodedCommand', Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64'),
        ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      } else {
        child = spawnImpl('osascript', ['-l', 'JavaScript', '-e', MAC_JXA_SCRIPT], { stdio: ['pipe', 'pipe', 'ignore'] });
      }
    } catch (err) {
      log(`Voice PTT helper could not start: ${err.message}`);
      return;
    }
    proc = child;
    ready = false;
    buf = '';
    child.on('error', () => { if (proc === child) { proc = null; ready = false; clearHold('up'); } });
    child.on('exit', () => { if (proc === child) { proc = null; ready = false; clearHold('up'); } });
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
          if (line === 'up') clearHold('up');
          else if (line === 'fallback') clearHold('fallback');
        }
      });
    }
  }

  function beginHold(acc, onRelease, onFallback = null) {
    if (holding) return false;
    let payload = '';
    if (platform === 'win32') {
      const vks = acceleratorToVks(acc);
      if (!vks.length) return false;
      payload = vks.join(' ');
    } else if (platform === 'darwin') {
      const groups = acceleratorToMacGroups(acc);
      if (!groups.length) return false;
      payload = groups.map(g => g.join('|')).join(' ');
    } else {
      return false;
    }
    if (!proc) start();
    if (!proc || !ready) return false;
    holding = true;
    onUp = onRelease;
    onFb = onFallback;
    safetyTimer = setTimeout(() => clearHold('up'), 92000);
    if (safetyTimer.unref) safetyTimer.unref();
    try {
      proc.stdin.write(`wait ${payload}\n`);
    } catch {
      clearHold(null);
      return false;
    }
    return true;
  }

  function stop() {
    clearHold(null);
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

module.exports = { acceleratorToVks, acceleratorToMacGroups, createKeyWatcher };
