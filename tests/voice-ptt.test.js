'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('voice-ptt: acceleratorToVks maps Electron accelerators to Win32 virtual keys', () => {
  const ptt = require('../desktop/shell/voice-ptt');
  assert.deepEqual(ptt.acceleratorToVks('Alt+`'), [0x12, 0xC0]);
  assert.deepEqual(ptt.acceleratorToVks('Alt+Shift+`'), [0x12, 0x10, 0xC0]);
  assert.deepEqual(ptt.acceleratorToVks('Control+Space'), [0x11, 0x20]);
  assert.deepEqual(ptt.acceleratorToVks('CommandOrControl+Shift+V'), [0x11, 0x10, 0x56]);
  assert.deepEqual(ptt.acceleratorToVks('F9'), [0x78]);
  assert.deepEqual(ptt.acceleratorToVks('F12'), [0x7B]);
  assert.deepEqual(ptt.acceleratorToVks('Alt+Digit5'), [0x12, 0x35]);
  assert.deepEqual(ptt.acceleratorToVks('Alt+5'), [0x12, 0x35]);
  assert.deepEqual(ptt.acceleratorToVks(''), []);
});

test('voice-ptt: createKeyWatcher with mock spawn detects release without overlapping holds', async () => {
  const { EventEmitter } = require('events');
  const ptt = require('../desktop/shell/voice-ptt');

  // Fake child process speaking the same ready / wait -> up / bye stdin/stdout protocol.
  const written = [];
  let fakeChild;
  const mockSpawn = () => {
    fakeChild = new EventEmitter();
    fakeChild.stdout = new EventEmitter();
    fakeChild.stdout.setEncoding = () => {};
    fakeChild.stdin = new EventEmitter();
    fakeChild.stdin.write = s => {
      written.push(s.trim());
      if (s.startsWith('wait ')) setTimeout(() => fakeChild.stdout.emit('data', 'up\n'), 15);
    };
    fakeChild.stdin.end = () => {};
    fakeChild.kill = () => fakeChild.emit('exit', 0);
    setTimeout(() => fakeChild.stdout.emit('data', 'ready\n'), 5);
    return fakeChild;
  };

  const w = ptt.createKeyWatcher({ platform: 'win32', spawnImpl: mockSpawn });
  w.start();
  await new Promise(r => setTimeout(r, 25));
  assert.equal(w.isReady(), true);

  let releases = 0;
  const started1 = w.beginHold('Alt+`', () => { releases++; });
  assert.equal(started1, true);
  // Key repeat while still held must be ignored!
  const started2 = w.beginHold('Alt+`', () => { releases++; });
  assert.equal(started2, false);

  await new Promise(r => setTimeout(r, 45));
  assert.equal(releases, 1);
  assert.equal(w.isHolding(), false);
  assert.ok(written.includes('wait 18 192'));

  w.stop();
  assert.ok(written.includes('bye'));
});

test('voice-ptt: acceleratorToMacGroups maps Electron accelerators to macOS CGKeyCode groups', () => {
  const ptt = require('../desktop/shell/voice-ptt');
  assert.deepEqual(ptt.acceleratorToMacGroups('Control+`'), [[59, 62], [50]]);
  assert.deepEqual(ptt.acceleratorToMacGroups('Control+Shift+`'), [[59, 62], [56, 60], [50]]);
  assert.deepEqual(ptt.acceleratorToMacGroups('CommandOrControl+Space'), [[55, 54], [49]]);
  assert.deepEqual(ptt.acceleratorToMacGroups('Alt+X'), [[58, 61], [7]]);
  assert.deepEqual(ptt.acceleratorToMacGroups('F9'), [[101]]);
  assert.deepEqual(ptt.acceleratorToMacGroups(''), []);
});

test('voice-ptt: macOS key watcher uses osascript JXA and handles release + unreadable fallback', async () => {
  const { EventEmitter } = require('events');
  const ptt = require('../desktop/shell/voice-ptt');

  let spawnedCmd = null;
  let spawnedArgs = null;
  const written = [];
  let replyMode = 'up';
  let fakeChild;
  const mockSpawn = (cmd, args) => {
    spawnedCmd = cmd;
    spawnedArgs = args;
    fakeChild = new EventEmitter();
    fakeChild.stdout = new EventEmitter();
    fakeChild.stdout.setEncoding = () => {};
    fakeChild.stdin = new EventEmitter();
    fakeChild.stdin.write = s => {
      written.push(s.trim());
      if (s.startsWith('wait ')) setTimeout(() => fakeChild.stdout.emit('data', `${replyMode}\n`), 15);
    };
    fakeChild.stdin.end = () => {};
    fakeChild.kill = () => fakeChild.emit('exit', 0);
    setTimeout(() => fakeChild.stdout.emit('data', 'ready\n'), 5);
    return fakeChild;
  };

  const w = ptt.createKeyWatcher({ platform: 'darwin', spawnImpl: mockSpawn });
  w.start();
  await new Promise(r => setTimeout(r, 25));
  assert.equal(spawnedCmd, 'osascript');
  assert.equal(spawnedArgs[0], '-l');
  assert.equal(spawnedArgs[1], 'JavaScript');
  assert.equal(w.isReady(), true);

  let releases = 0, fallbacks = 0;
  assert.equal(w.beginHold('Control+`', () => { releases++; }, () => { fallbacks++; }), true);
  await new Promise(r => setTimeout(r, 45));
  assert.equal(releases, 1);
  assert.equal(fallbacks, 0);
  assert.ok(written.includes('wait 59|62 50'));

  // If macOS HID key state isn't readable, watcher invokes onFallback instead of cutting off audio.
  replyMode = 'fallback';
  assert.equal(w.beginHold('Control+`', () => { releases++; }, () => { fallbacks++; }), true);
  await new Promise(r => setTimeout(r, 45));
  assert.equal(releases, 1);
  assert.equal(fallbacks, 1);

  w.stop();
  assert.ok(written.includes('bye'));
});

test('desktop package.json declares macOS NSMicrophoneUsageDescription for local Voice Control', () => {
  const pkg = require('../desktop/package.json');
  const desc = pkg.build && pkg.build.mac && pkg.build.mac.extendInfo && pkg.build.mac.extendInfo.NSMicrophoneUsageDescription;
  assert.equal(typeof desc, 'string');
  assert.match(desc, /microphone/i);
  assert.match(desc, /local|Mac|device/i);
});

