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
