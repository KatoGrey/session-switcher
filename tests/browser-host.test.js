'use strict';
// The built-in browser's tabs (desktop/shell/browser.js), against a stand-in for Electron: when frames go to the app's
// pages (not to a window hidden in the tray or minimized), what counts as a chat using a tab, and which tabs the idle
// sweep and a chat's end close. Real drawing, input and the DevTools protocol need Electron itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const { EventEmitter } = require('events');

// In an installed copy (the nightly self-check runs these there) the desktop app's own code is inside
// the app, not beside its tests: nothing here to check.
if (!require('node:fs').existsSync(require('node:path').join(__dirname, '..', 'desktop', 'shell'))) {
  test('built-in browser: its tabs (desktop app code)', { skip: 'not beside the tests in an installed copy' }, () => {});
  return;
}

// ---------- Electron, pretend ----------
let wcSeq = 0;
const byWc = new Map();   // webContents -> its window
const made = [];          // every window, in order (a tab's is the last one made when it opens)
const image = () => ({ getSize: () => ({ width: 100, height: 50 }), toJPEG: () => Buffer.from('jpeg'), crop() { return this; }, resize() { return this; } });
class FakeWC extends EventEmitter {
  constructor() {
    super();
    this.id = ++wcSeq; this.dead = false; this.rates = []; this.sent = []; this.captures = 0;
    this.debugger = Object.assign(new EventEmitter(), { attached: false, isAttached() { return this.attached; }, attach() { this.attached = true; }, sendCommand: async () => ({}) });
    this.navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  }
  isDestroyed() { return this.dead; }
  setFrameRate(n) { this.rates.push(n); }
  get rate() { return this.rates[this.rates.length - 1]; }
  send(ch, v) { this.sent.push([ch, v]); }
  frames() { return this.sent.filter(([ch]) => ch === 'browser:frame').map(([, v]) => v); }
  getUserAgent() { return 'Mozilla/5.0 Chrome/150.0.0.0 Electron/44.0.0'; }
  setUserAgent() {}
  loadURL() { return Promise.resolve(); }
  setWindowOpenHandler() {}
  capturePage() { this.captures++; return Promise.resolve(image()); }
  executeJavaScriptInIsolatedWorld() { return Promise.resolve('read'); }
  getURL() { return 'about:blank'; }
  getTitle() { return ''; }
  isAudioMuted() { return false; }
  isCurrentlyAudible() { return false; }
  setAudioMuted() {}
}
class FakeWindow extends EventEmitter {
  constructor() { super(); this.webContents = new FakeWC(); this.visible = true; this.minimized = false; this.dead = false; byWc.set(this.webContents, this); made.push(this); }
  static fromWebContents(wc) { return byWc.get(wc) || null; }
  isDestroyed() { return this.dead; }
  isVisible() { return this.visible; }
  isMinimized() { return this.minimized; }
  getContentSize() { return [1280, 800]; }
  setContentSize() {}
  destroy() { if (this.dead) return; this.dead = true; this.webContents.dead = true; this.webContents.emit('destroyed'); }
  hide() { this.visible = false; this.emit('hide'); }
  show() { this.visible = true; this.emit('show'); }
  minimize() { this.minimized = true; this.emit('minimize'); }
  restore() { this.minimized = false; this.emit('restore'); }
}
const fakeSession = { getUserAgent: () => 'Mozilla/5.0 Chrome/150.0.0.0', setUserAgent() {}, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onBeforeRequest() {} }, on() {} };
const electron = { BrowserWindow: FakeWindow, Menu: class {}, MenuItem: class {}, app: { getPath: () => require('os').tmpdir() }, clipboard: { writeText() {} }, session: { fromPartition: () => fakeSession } };
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? electron : load.call(this, req, ...rest); };
const { createBrowserHost } = require('../desktop/shell/browser');
Module._load = load;

const settle = () => new Promise(r => setImmediate(r));
function makeHost(t) {
  const host = createBrowserHost();
  t.after(() => host.stop());
  return host;
}
const paint = (wc, x = 0) => wc.emit('paint', {}, { x, y: 0, width: 10, height: 10 }, image());

test('browser host: no frames go to a window hidden in the tray or minimized; back on screen it gets a whole one', async t => {
  const host = makeHost(t);
  const tab = await host.forServer('create', { owner: 's-1' });
  const twc = made[made.length - 1].webContents;   // the tab's own page
  const app = new FakeWindow(), page = app.webContents;
  await host.forPage(page, 'view', { id: tab.id });
  assert.equal(twc.rate, 30, 'watched: drawn often');
  assert.equal(page.frames().length, 1, 'starting to watch: a whole frame');
  assert.equal(page.frames()[0].full, true);
  paint(twc); await new Promise(r => setTimeout(r, 60));
  assert.equal(page.frames().length, 2, 'what changes is sent');

  // Closed to the tray: nothing more is sent or drawn often, though the page still "watches".
  app.hide();
  assert.equal(twc.rate, 5, 'hidden: drawn slowly');
  for (let i = 0; i < 5; i++) paint(twc, i);
  await new Promise(r => setTimeout(r, 80));
  assert.equal(page.frames().length, 2, 'no frames to a hidden window');

  // Back: drawn often again, with a whole fresh frame first.
  app.show(); await settle(); await settle();
  assert.equal(twc.rate, 30);
  assert.equal(page.frames().length, 3);
  assert.equal(page.frames()[2].full, true, 'a whole frame when it comes back');

  // Minimized is the same.
  app.minimize();
  assert.equal(twc.rate, 5);
  paint(twc); await new Promise(r => setTimeout(r, 60));
  assert.equal(page.frames().length, 3);
  app.restore(); await settle(); await settle();
  assert.equal(twc.rate, 30);
  assert.equal(page.frames().length, 4);
  assert.equal(page.frames()[3].full, true);

  // A second window watching the same tab still gets frames while the first is hidden.
  const pop = new FakeWindow();
  await host.forPage(pop.webContents, 'view', { id: tab.id });
  app.hide();
  const had = page.frames().length;
  assert.equal(twc.rate, 30, 'still seen in the other window');
  paint(twc); await new Promise(r => setTimeout(r, 60));
  assert.equal(page.frames().length, had, 'not to the hidden one');
  assert.ok(pop.webContents.frames().length >= 2, 'to the one on screen');
});

test('browser host: the idle sweep counts every use by a chat, and keeps a tab shown in a window hidden for now', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.now() });
  const host = makeHost(t);
  const min = 60e3;
  const used = await host.forServer('create', { owner: 's-used' });
  const seen = await host.forServer('create', { owner: 's-seen' });
  const hidden = await host.forServer('create', { owner: 's-hidden' });
  const idle = await host.forServer('create', { owner: 's-idle' });
  const onScreen = new FakeWindow(), inTray = new FakeWindow();
  const view = async (win, id) => { const p = host.forPage(win.webContents, 'view', { id }); t.mock.timers.tick(1); await p; };
  await view(onScreen, seen.id);
  await view(inTray, hidden.id);
  inTray.hide();
  // A chat that only reads and looks (screenshots, page reads, logs) every ten minutes is using its tab.
  for (let m = 0; m < 60; m += 10) {
    t.mock.timers.tick(10 * min);
    if (m % 20 === 0) { const p = host.forServer('capture', { id: used.id }); t.mock.timers.tick(1); await p; } else await host.forServer('isolated', { id: used.id, code: '1' });
    await host.forServer('logs', { id: used.id, kind: 'console' });
  }
  const open = host.list().map(x => x.owner).sort();
  assert.deepEqual(open, ['s-hidden', 's-seen', 's-used'], 'only the tab nobody used or showed closed (one beside a chat in the tray stays, without frames)');
  assert.ok(host.list().find(x => x.owner === 's-used').lastAgent > Date.now() - 11 * min, 'reads count as use');
  void idle;
});

test('browser host: a chat’s end closes its tabs, but not one you’re looking at', async t => {
  const host = makeHost(t);
  const a = await host.forServer('create', { owner: 's-end' });
  await host.forServer('create', { owner: 's-end' });
  await host.forServer('create', { owner: 's-other' });
  const app = new FakeWindow();
  await host.forPage(app.webContents, 'view', { id: a.id });
  assert.equal(await host.forServer('closeOwner', { owner: 's-end', keepWatched: true }), 1, 'the one on screen stays');
  assert.deepEqual(host.list().map(x => x.id), [a.id, host.list()[1].id]);
  app.hide();
  assert.equal(await host.forServer('closeOwner', { owner: 's-end', keepWatched: true }), 1, 'in a hidden window it isn’t being looked at');
  assert.deepEqual(host.list().map(x => x.owner), ['s-other']);
});
