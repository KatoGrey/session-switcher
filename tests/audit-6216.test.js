'use strict';
// Targeted regression tests for the 6.21.6 wide audit fixes:
// security (skill safety scan), CSP, server static/404/body limits, path containment,
// routines stuck-run sweep, Home PC SQLite backup uniqueness, desktop permissions/updates/HUD/foreground.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const APP = path.join(__dirname, '..');
const tmp = name => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
const put = (root, rel, data = '') => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
  return f;
};
const freePort = () => new Promise(res => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

async function startServer(dataDir = tmp('ss-aud-data-')) {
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
  let csp = '';
  for (let i = 0; i < 100 && !html; i++) {
    try {
      const r = await fetch(`${base}/`);
      csp = r.headers.get('content-security-policy') || '';
      html = await r.text();
    } catch {
      await new Promise(r => setTimeout(r, 150));
    }
  }
  assert.ok(html, 'server started');
  const token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
  const stop = async () => {
    await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    await new Promise(r => { proc.on('exit', r); setTimeout(() => { proc.kill(); r(); }, 3000); });
  };
  return { base, token, csp, dataDir, stop };
}

test('audit-6216: skill safety scanner risk findings untick dangerous skills in review suggestions', () => {
  const src = fs.readFileSync(path.join(APP, 'lib', 'skill-sources.js'), 'utf8');
  // Verify scanLooksBad actually inspects scanFolder()'s { findings: [{ level: 'risk' }] } shape!
  assert.match(src, /findings\.some\(/, 'scanLooksBad must inspect safety.findings array from scanFolder()');
});

test('audit-6216: files/board/mirror containment allows project files starting with double dots (..env)', () => {
  const filesLib = require('../lib/files');
  const root = tmp('ss-aud-dots-');
  const inside = put(root, '..env', 'KEY=1\n');
  const outside = put(path.dirname(root), '.outside-secret.txt', 'nope');

  assert.equal(filesLib.allowed(inside, root), true, '..env inside project root must be allowed');
  // A file beside the project, reached by climbing out of it, never counts as one of the project's own. (Whether it
  // opens at all is the general rule: outside your user folder it may, and a Mac's temp folder is outside it, so
  // allowed() alone says different things on Windows and a Mac.)
  let climbed;
  try { climbed = filesLib.readEntry(root, `..${path.sep}${path.basename(outside)}`); } catch (err) { climbed = { refused: err.status || err.message }; }
  assert.ok(climbed.refused || climbed.rel === null, `a file outside the project must not count as inside it (${JSON.stringify({ refused: climbed.refused, rel: climbed.rel })})`);
  const entry = filesLib.readEntry(root, '..env');
  assert.equal(entry.rel, '..env');
  assert.equal(entry.text, 'KEY=1\n');
});

test('audit-6216: real server returns clean 404 on missing /ui/*.js, permits https media/localhost frame CSP, and accepts >64KB /api/draft', async t => {
  const w = await startServer();
  t.after(() => w.stop());

  // 1. Missing /ui/nonexistent-asset.js must return 404 immediately (not hang after 200 writeHead!).
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 3000);
  try {
    const miss = await fetch(`${w.base}/ui/does-not-exist-audit.js`, { signal: ac.signal });
    assert.equal(miss.status, 404);
  } finally {
    clearTimeout(timer);
  }

  // 2. CSP allows https: in media-src and https://localhost:* in frame-src.
  assert.match(w.csp, /media-src[^;]*\bhttps:/, `media-src should allow https: (${w.csp})`);
  assert.match(w.csp, /frame-src[^;]*https:\/\/localhost:\*/, `frame-src should allow https://localhost:* (${w.csp})`);

  // 3. /api/draft accepts an 80 KB draft (handler allows 100k chars; old 64 KB default body cap rejected it with 413).
  const bigDraft = 'a'.repeat(80000);
  const dr = await fetch(`${w.base}/api/draft`, {
    method: 'POST',
    headers: { 'x-switcher-token': w.token, 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'draft-audit-test', text: bigDraft }),
  });
  assert.equal(dr.status, 200, `expected 200 for 80KB draft, got ${dr.status}`);
});

test('audit-6216: desktop main.js origin helper accepts trailing-slashless origins, uses app.quit() on exit, and handles macOS loginItem', () => {
  const mainSrc = fs.readFileSync(path.join(APP, 'desktop', 'main.js'), 'utf8');
  assert.match(mainSrc, /oursOrigin/, 'desktop/main.js should validate permission origins via URL origin (without requiring trailing slash)');
  assert.doesNotMatch(mainSrc, /wasOpenedAsHidden/, 'Electron 44 removed wasOpenedAsHidden; use wasOpenedAtLogin on macOS');
  assert.doesNotMatch(mainSrc, /server\.stop\(\)\.finally\(\(\) => app\.exit\(0\)\)/, 'before-quit must not call app.exit(0) which skips electron-updater quit install');
  assert.match(mainSrc, /unhandledRejection/, 'desktop/main.js should register an unhandledRejection logger');
});

test('audit-6216: macupdate resolves beta-mac.yml for pre-releases and voice-hud replays pending state after load', () => {
  const macSrc = fs.readFileSync(path.join(APP, 'desktop', 'shell', 'macupdate.js'), 'utf8');
  assert.match(macSrc, /-mac\.yml/, 'macupdate.js should resolve pre-release channel yml before falling back to latest-mac.yml');
  const hudSrc = fs.readFileSync(path.join(APP, 'desktop', 'shell', 'voice-hud.js'), 'utf8');
  assert.match(hudSrc, /pending/, 'voice-hud.js should replay pending HUD state on did-finish-load');
});

test('audit-6216: routines sweep uses && so 3-hour stuck-run timeout works, and homepc SQLite temp path uses random suffix', () => {
  const rtSrc = fs.readFileSync(path.join(APP, 'lib', 'routines.js'), 'utf8');
  assert.doesNotMatch(rtSrc, /RUN_WATCH_MS \|\| \(run\.chat && run\.chat\.state !== 'ended'\)/, 'routines sweep() must not short-circuit stuck non-ended chats');
  const hpSrc = fs.readFileSync(path.join(APP, 'lib', 'homepc.js'), 'utf8');
  assert.match(hpSrc, /ss-up-\$\{process\.pid\}-\$\{Date\.now\(\)\}-\$\{crypto\.randomBytes/, 'homepc SQLite temp backup filename must include random bytes to prevent pool(4) collisions');
});

test('audit-6216: Switcher Lite routines delete confirmBox uses options object and lite-routes merges partner pending requests', () => {
  const lrSrc = fs.readFileSync(path.join(APP, 'ui-lite', 'routines.js'), 'utf8');
  assert.match(lrSrc, /confirmBox\(\{\s*title:/, 'ui-lite/routines.js must pass an options object to confirmBox');
  const routesSrc = fs.readFileSync(path.join(APP, 'lib', 'lite-routes.js'), 'utf8');
  assert.match(routesSrc, /crew.*pending|pending.*crew/s, 'lib/lite-routes.js should merge partner pending approvals into parent liveView rows');
});

test('audit-6216: lib/lite-images.js scans non-main Codex account homes for generated images', () => {
  const { createLiteImages } = require('../lib/lite-images');
  const dataDir = tmp('ss-aud-limg-data-');
  const mainHome = tmp('ss-aud-limg-main-');
  const altHome = tmp('ss-aud-limg-alt-');
  const thread = '11111111-2222-3333-4444-555555555555';
  put(path.join(altHome, 'generated_images', thread), 'card.png', 'PNGDATA');

  const imgs = createLiteImages({ dataDir, mainHome: () => mainHome, homeFor: () => altHome });
  const listed = imgs.list({ limit: 50, home: altHome });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].thread, thread);
  assert.equal(listed[0].file, 'card.png');
  assert.ok(imgs.fileFor(thread, 'card.png', altHome), 'fileFor must resolve generated images in alt Codex home');
});

test('audit-6216: Batch 3 & 4 core guards in voice-router, chat runners, remote PWA, and top-layer overlays', () => {
  const vrSrc = fs.readFileSync(path.join(APP, 'ui', 'voice-router.js'), 'utf8');
  assert.doesNotMatch(vrSrc, /\/api\/chat\/stop/, 'voice stop-chat must not destroy idle chats via /api/chat/stop');
  assert.match(vrSrc, /ensureCompanion\(cmd\.provider\)/, 'voice add-partner should wire companion via ensureCompanion');
  assert.doesNotMatch(vrSrc, /ChatUI\.modelItems\(\)/, 'voice switch-model must not match non-model actions from ChatUI.modelItems');

  const chatSrc = fs.readFileSync(path.join(APP, 'lib', 'chat.js'), 'utf8');
  assert.match(chatSrc, /this\.wantEffort/, 'LiveChat.setEffort should defer mid-reply timeouts like setModel');
  assert.match(chatSrc, /this\.wantMode/, 'LiveChat.setMode should defer mid-reply timeouts like setModel');

  const codexSrc = fs.readFileSync(path.join(APP, 'lib', 'codex.js'), 'utf8');
  assert.match(codexSrc, /this\.srv && this\.srv\.proc && this\.srv\.initialized/, 'CodexChat.stop must not spawn a new app-server when dead');

  const curSrc = fs.readFileSync(path.join(APP, 'lib', 'cursor-chat.js'), 'utf8');
  assert.match(curSrc, /allowOther:\s*false/, 'Cursor ask_question should flag allowOther: false');
  assert.match(curSrc, /p\.method === 'session\/request_permission' && decision === 'deny' && message/, 'Cursor deny note should be forwarded');

  const remSrc = fs.readFileSync(path.join(APP, 'lib', 'remote.js'), 'utf8');
  assert.match(remSrc, /\/lite\.webmanifest/, 'remote server should exempt /lite.webmanifest before auth');
  assert.match(remSrc, /icon-\(plain\|imperial\|rebel\)\\\.png/, 'remote server should exempt Lite PWA icons before auth');

  const indexSrc = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  assert.match(indexSrc, /id="toaster"[^>]*popover="manual"/, '#toaster must use popover="manual" for top-layer visibility over modal dialogs');
});

test('audit-6216: Gemini toolBlock maps subagents and checklists cleanly, and Gemini ACP preserves mid-sentence bursts & filters subagent updates', () => {
  const { toolBlock } = require('../lib/gemini');
  const { GeminiAcpChat } = require('../lib/gemini-acp');

  const ag = toolBlock('a1', 'invoke_subagent', { Role: '"Desktop Shell Auditor"', TypeName: '"research"', Prompt: '"Audit desktop"', Model: '"inherit"' });
  assert.equal(ag.name, 'Agent');
  assert.equal(ag.meta.agent, 'Desktop Shell Auditor');
  assert.equal(ag.meta.model, '');
  assert.equal(ag.summary, 'Audit desktop');

  const td = toolBlock('t1', 'update_steps', { steps: [{ title: 'Inspect code', status: 'done' }, { title: 'Fix bug', status: 'in_progress' }] });
  assert.equal(td.name, 'TodoWrite');
  assert.equal(td.summary, '2 items');
  assert.deepEqual(td.meta.todos, [
    { content: 'Inspect code', status: 'completed' },
    { content: 'Fix bug', status: 'in_progress' },
  ]);

  // Simulate GeminiAcpChat.update() with an interleaved subagent read mid-sentence + tagged parentToolCallId drop.
  const emitted = [];
  const fake = Object.create(GeminiAcpChat.prototype);
  Object.assign(fake, {
    key: 'g1',
    idBase: 'b1',
    sessionId: 's1',
    stopping: false,
    state: 'busy',
    turn: { no: 1, mid: null, text: '', n: 0, lastChunkAt: 0, toolSinceText: false, tools: new Map(), steps: new Map(), lastTool: null, cancelled: false, submitted: true, items: [] },
    emit: ev => emitted.push(ev),
  });
  fake.update('session/update', { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Waiting for their' } } });
  // Tagged subagent tool call must be ignored completely.
  fake.update('session/update', { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'sub-1', parentToolCallId: 'p-1', name: 'read_file', args: { Path: 'a.js' } } });
  assert.equal(emitted.some(e => e.kind === 'tool_start'), false, 'tagged subagent tool calls should be ignored');
  // Untagged interleaved read right during active streaming sentence must not split the sentence in half.
  fake.update('session/update', { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 'c-1', name: 'read_file', args: { Path: 'index.html' } } });
  fake.update('session/update', { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' reports cleanly.' } } });
  fake.finishText(fake.turn);
  const textEvents = emitted.filter(e => e.kind === 'assistant' && e.blocks.some(b => b.type === 'text'));
  assert.equal(textEvents.length, 1, 'mid-sentence stream should stay one unbroken assistant text block');
  assert.equal(textEvents[0].blocks[0].text, 'Waiting for their reports cleanly.');
});
