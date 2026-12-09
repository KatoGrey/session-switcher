// A small headless-browser driver over the Chrome DevTools protocol. No packages: it finds Edge or
// Chrome on this machine (or the one in $BROWSER) and talks to it over a pipe.
//
// A pipe, not a port: the browser closes itself as soon as the pipe does. So however a run ends
// (Ctrl+C, a closed terminal, a timeout's kill, a crash), no browser it started is left behind.
// Started on a port, a browser outlived a run that was killed on a Mac or Linux: three copies of the
// app's page once sat chiming in the background of a colleague's Mac for nine days. (Windows ends a
// program's children with it, which is why it never happened here.) The browsers are muted too.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function findBrowser() {
  if (process.env.BROWSER) return process.env.BROWSER;
  const pf = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = process.platform === 'win32'
    ? pf.flatMap(d => [path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')])
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error('No Edge or Chrome found. Set BROWSER to the browser’s full path.');
  return found;
}

// Every browser this process started that's still open. They close when it exits, whichever way it
// does (the pipe closing covers the ways that run no code, like a kill).
const open = new Set();
process.on('exit', () => { for (const b of [...open]) b.close(); });

// args: extra browser flags, for a check that needs them (the real-voice check's audio flags).
async function launchOnce({ width = 1440, height = 900, mobile = false, scale = null, args = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-browser-'));
  const proc = spawn(findBrowser(), [
    '--remote-debugging-pipe', '--headless=new', `--user-data-dir=${dir}`, `--window-size=${width},${height}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio',
    // Keep the page "visible": extensions and sync pages in a fresh profile would push it into the
    // background, where timers, animation frames and resize observers slow down or stop.
    '--disable-extensions', '--disable-sync', '--disable-features=msEdgeSyncConsent,EdgeSync',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    ...args,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  // The protocol's own pipe: messages are JSON, each ended by a NUL.
  const toBrowser = proc.stdio[3], fromBrowser = proc.stdio[4];

  let id = 0, sessionId = null, gone = false, b = null;
  const wait = new Map(), logs = [], hooks = [];
  // Closed (by close(), or it crashed): whatever is still waiting for an answer gets an error instead of hanging.
  const ended = () => {
    if (gone) return;
    gone = true;
    for (const r of wait.values()) r({ error: { message: 'The browser has closed.' } });
    wait.clear();
    if (b) open.delete(b);
    open.delete(starting);
  };
  proc.on('error', ended); proc.on('exit', ended); fromBrowser.on('close', ended);
  toBrowser.on('error', () => { /* it closed */ }); fromBrowser.on('error', () => { /* it closed */ });

  const handle = text => {
    let m; try { m = JSON.parse(text); } catch { return; }
    if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); return; }
    // Only the page's own events (not the browser's, nor another target's).
    if (!m.method || !sessionId || m.sessionId !== sessionId) return;
    for (const h of hooks) h(m);
    if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    else if (m.method === 'Runtime.exceptionThrown') logs.push(`EXC ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
  };
  let parts = [];
  fromBrowser.on('data', d => {
    let from = 0;
    for (let at = d.indexOf(0); at >= 0; at = d.indexOf(0, from)) {
      parts.push(d.subarray(from, at));
      const text = Buffer.concat(parts).toString('utf8');
      parts = [];
      from = at + 1;
      handle(text);
    }
    if (from < d.length) parts.push(d.subarray(from));
  });
  // page: false sends to the browser itself (before the page is attached, or for Target.* and Browser.*).
  const raw = (method, params = {}, page = true) => new Promise(r => {
    if (gone) { r({ error: { message: 'The browser has closed.' } }); return; }
    const i = ++id;
    wait.set(i, r);
    toBrowser.write(`${JSON.stringify({ id: i, method, params, ...(page && sessionId ? { sessionId } : {}) })}\0`);
  });
  const send = (method, params = {}) => raw(method, params);
  const shut = () => { try { toBrowser.end(); } catch { /* gone */ } if (proc.exitCode === null && proc.signalCode === null) try { proc.kill(); } catch { /* gone */ } ended(); };
  // Closed with this process from the moment it starts, not only once it's ready.
  const starting = { close: shut };
  open.add(starting);

  const setup = async () => {
    // Up to 30 s: a busy PC starts a browser slowly. (It answers once it's up; what's sent before waits in the pipe.)
    const startBy = Date.now() + 30000;
    let page = null;
    while (!page && !gone && Date.now() < startBy) {
      let wait = null;
      const r = await Promise.race([raw('Target.getTargets', {}, false), new Promise(res => { wait = setTimeout(() => res(null), Math.max(0, startBy - Date.now())); })]);
      clearTimeout(wait);
      page = ((r && r.result && r.result.targetInfos) || []).find(x => x.type === 'page');
      if (!page && r) await sleep(200);
    }
    if (!page) throw new Error('The browser didn’t start.');
    const att = await raw('Target.attachToTarget', { targetId: page.targetId, flatten: true }, false);
    if (!att.result || !att.result.sessionId) throw new Error(`Couldn’t reach the browser’s page${att.error ? `: ${att.error.message}` : ''}.`);
    sessionId = att.result.sessionId;

    await send('Runtime.enable'); await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: "try { if (!sessionStorage.getItem('tour-test')) localStorage.setItem('toured', '1'); if (!sessionStorage.getItem('tips-test')) { localStorage.setItem('tips', 'off'); localStorage.setItem('whats-new-seen', 'test'); } } catch (e) {}" });
    // The new design is the app's default. Suites run in the classic look unless SS_TEST_V6=1, which starts every page in
    // the new design, so both looks stay covered. A test that switches the design keeps its choice.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (localStorage.getItem('design-v6') === null) localStorage.setItem('design-v6', '${process.env.SS_TEST_V6 ? 'true' : 'false'}'); } catch (e) {}` });
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale || (mobile ? 2.6 : 1), mobile });
    // The same on every machine: some (GitHub's, Windows Server) have the system's "reduce motion" on,
    // which the app rightly follows, and then its animations couldn't be checked. A test that wants
    // reduced motion asks for it itself.
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    if (gone) throw new Error('The browser closed while starting.');
  };
  // All of it within a minute: a browser that stops answering partway is closed, not left waiting.
  const ready = setup();
  ready.catch(() => { /* given up on: what's left of it fails quietly */ });
  let limit = null;
  try {
    const inTime = await Promise.race([ready.then(() => true), new Promise(r => { limit = setTimeout(() => r(false), 60000); })]);
    if (!inTime) throw new Error('The browser didn’t get ready within a minute.');
  } catch (err) { open.delete(starting); shut(); throw err; } finally { clearTimeout(limit); }

  const fetchHandlers = [];
  const answer = r => { if (r.error) throw new Error(r.error.message); return r.result; };
  b = {
    logs, send, pid: proc.pid,
    on: fn => hooks.push(fn),
    // Answers matching requests itself. Every handler sees every request (pass null to let it through);
    // the first one to answer wins.
    intercept: async (pattern, handler) => {
      fetchHandlers.push({ pattern, handler });
      await send('Fetch.enable', { patterns: fetchHandlers.map(h => ({ urlPattern: h.pattern })) });
      if (fetchHandlers.length > 1) return;
      hooks.push(async m => {
        if (m.method !== 'Fetch.requestPaused') return;
        const { requestId, request } = m.params;
        let r = null;
        for (const h of fetchHandlers) {
          try { r = await h.handler(request.url, request.method, request.postData); } catch (err) { r = { status: 500, body: { error: err.message } }; }
          if (r) break;
        }
        if (!r) return send('Fetch.continueRequest', { requestId });
        const body = Buffer.isBuffer(r.body) ? r.body : Buffer.from(typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
        return send('Fetch.fulfillRequest', { requestId, responseCode: r.status || 200, responseHeaders: [{ name: 'Content-Type', value: r.type || 'application/json' }, { name: 'Cache-Control', value: 'no-store' }, ...(r.headers || [])], body: body.toString('base64') });
      });
    },
    nav: async (url, settle = 2500) => { await send('Page.navigate', { url }); await sleep(settle); },
    // After a reload: waits until the page has finished loading, then gives it the time it would have had. A headless
    // browser drawing without a graphics card can stall for several seconds once, early on (in any look); a fixed wait
    // then ran out before the page was there.
    settled: async (ms = 3000) => {
      const t0 = Date.now(); await sleep(60);
      for (;;) { let ok = false; try { ok = (await send('Runtime.evaluate', { expression: "document.readyState === 'complete'", returnByValue: true })).result?.result?.value === true; } catch { /* still navigating */ } if (ok || Date.now() - t0 > 20000) break; await sleep(60); }
      await sleep(Math.max(ms - (Date.now() - t0), 1500));
    },
    // Runs code in the page (inside an async function, so it can await) and returns its JSON result.
    eval: async expr => {
      const r = answer(await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }));
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    shotData: async () => answer(await send('Page.captureScreenshot', { format: 'png' })).data,
    shot: async file => { fs.writeFileSync(file, Buffer.from(answer(await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); },
    // Real input, as a person would give it.
    key: async (key, code = key, vk = 0, modifiers = 0) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
      await sleep(120);
    },
    click: async (x, y, button = 'left') => {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
      await sleep(250);
    },
    // Clicks the middle of the first element matching sel. If it's off-screen or something covers it
    // (a docked message box, say), it's scrolled into view first; if something still covers it (a
    // notice that fades, on a slow machine), it waits for that to go, up to 3 s. Returns what covered
    // it if it never cleared (the click still happens), for a failing check to say.
    clickOn: async sel => {
      // Like a person: if it isn't there yet (a slow machine), wait a moment for it, up to 5 s.
      const r = await b.eval(`let el = document.querySelector(${JSON.stringify(sel)});
        for (let i = 0; i < 50 && !el; i++) { await new Promise(r => setTimeout(r, 100)); el = document.querySelector(${JSON.stringify(sel)}); }
        if (!el) return null;
        const mid = () => { const q = el.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; };
        const reachable = ([x, y]) => { const at = document.elementFromPoint(x, y); return !!at && (at === el || el.contains(at)); };
        let p = mid();
        if (!reachable(p)) { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); await new Promise(r => setTimeout(r, 150)); p = mid(); }
        for (let i = 0; i < 30 && !reachable(p); i++) { await new Promise(r => setTimeout(r, 100)); p = mid(); }
        const at = reachable(p) ? null : document.elementFromPoint(p[0], p[1]);
        const covered = at ? \`\${at.tagName.toLowerCase()}\${at.id ? '#' + at.id : ''}\${typeof at.className === 'string' && at.className ? '.' + at.className.trim().split(/\\s+/).join('.') : ''}\` : null;
        return { p, covered }`);
      if (!r) throw new Error(`Nothing to click: ${sel}`);
      await b.click(r.p[0], r.p[1]);
      return r.covered;
    },
    // Safe to call more than once, and after the browser has gone by itself.
    close: () => {
      open.delete(b);
      try { toBrowser.end(); } catch { /* gone */ }
      if (proc.exitCode === null && proc.signalCode === null) try { proc.kill(); } catch { /* gone */ }
      ended();
      setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still locked */ } }, 1500);
    },
    get closed() { return gone; },
  };
  b.esc = () => b.key('Escape', 'Escape', 27);
  b.down = () => b.key('ArrowDown', 'ArrowDown', 40);
  open.delete(starting);
  if (gone) { shut(); throw new Error('The browser closed while starting.'); }
  open.add(b);
  return b;
}

// A browser that doesn't start (now and then one doesn't answer at all on a busy machine) is closed, and
// one more is started in its place before the test is told.
async function launch(opts) {
  try { return await launchOnce(opts); } catch (err) {
    if (!/didn’t start|didn’t get ready|closed while starting/.test(err.message)) throw err;
    return launchOnce(opts);
  }
}

module.exports = { launch, sleep, findBrowser, openBrowsers: () => open.size };
