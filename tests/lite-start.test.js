'use strict';
// Lite's Look menu → "Open Lite when the app starts": the desktop window opens on Lite (desktop/shell/lite-start.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!fs.existsSync(path.join(__dirname, '..', 'desktop', 'shell'))) {
  test('Lite at start (desktop app code)', { skip: 'not beside the tests in an installed copy' }, () => {});
  return;
}
const { liteFirst } = require('../desktop/shell/lite-start');

const LOCAL = 'http://127.0.0.1:7777/', RELAY = 'http://127.0.0.1:7778/';
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lite-start-'));

test('the window opens on Lite when Lite says so, and on the full app otherwise', () => {
  const d = dir();
  try {
    assert.equal(liteFirst(LOCAL, { dataDir: d, localUrl: LOCAL }), LOCAL, 'no lite.json: the full app');
    fs.writeFileSync(path.join(d, 'lite.json'), JSON.stringify({ openLite: true, look: {} }));
    assert.equal(liteFirst(LOCAL, { dataDir: d, localUrl: LOCAL }), `${LOCAL}lite`, 'switched on: Lite');
    assert.equal(liteFirst(RELAY, { dataDir: d, localUrl: LOCAL }), RELAY, 'your home PC through the relay stays as it is');
    fs.writeFileSync(path.join(d, 'lite.json'), JSON.stringify({ openLite: false }));
    assert.equal(liteFirst(LOCAL, { dataDir: d, localUrl: LOCAL }), LOCAL, 'switched off: the full app');
    fs.writeFileSync(path.join(d, 'lite.json'), '{ not json');
    assert.equal(liteFirst(LOCAL, { dataDir: d, localUrl: LOCAL }), LOCAL, 'a damaged file: the full app');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
