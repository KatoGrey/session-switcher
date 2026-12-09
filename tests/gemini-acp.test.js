'use strict';
// Gemini chats as a live session (lib/gemini-acp.js: `agy acp`), against the stand-in in tests/fake-agy.js: replies
// stream in, a step that needs your OK shows a card mid-reply and the reply carries on, the app's browser is handed
// to each session, and the conversation is opened again by its id.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createChatManager } = require('../lib/chat');
const { createGemini, GeminiChat } = require('../lib/gemini');
const { GeminiAcpChat } = require('../lib/gemini-acp');

const FAKE = path.join(__dirname, 'fake-agy.js');
function setup({ transport, autoAllow = null, env = {} } = {}) {
  // Its real name: on a Mac the temp folder is /var/… to us but /private/var/… to the CLI it starts.
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-gemini-acp-')));
  const sessions = [], turns = [];
  const chats = createChatManager({ onSession: c => sessions.push(c.sessionId), onTurn: (c, span) => turns.push(span), autoAllow });
  const gemini = createGemini({ chats, getConfig: () => ({ gemini: { enabled: true, ...(transport ? { transport } : {}) } }), dataDir: dir });
  const started = [], logFile = path.join(dir, 'acp-log.jsonl');
  const open = gemini.open;
  gemini.open = o => { const c = open(o); test.after(() => c.stop()); return c; };
  gemini.spawnAgy = (args, cwd) => { started.push(args); return spawn(process.execPath, [FAKE, ...args], { cwd, env: { ...process.env, FAKE_AGY_ACP_LOG: logFile, ...env } }); };
  // What agy was asked, in order.
  const asked = () => { try { return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, chats, gemini, started, asked, sessions, turns };
}
const until = (chat, pred, ms = 8000) => new Promise((resolve, reject) => {
  const t0 = Date.now();
  const tick = () => { const ev = chat.buffer.find(pred); if (ev) return resolve(ev); if (Date.now() - t0 > ms) return reject(new Error('timed out')); return setTimeout(tick, 30); };
  tick();
});
const results = chat => chat.buffer.filter(e => e.kind === 'result');
const texts = chat => chat.buffer.filter(e => e.kind === 'assistant').flatMap(e => e.blocks).filter(b => b.type === 'text').map(b => b.text);
const toolsOf = chat => chat.buffer.filter(e => e.kind === 'assistant').flatMap(e => e.blocks).filter(b => b.type === 'tool');

test('gemini acp: Setup chooses how chats run: a live session unless it says headless runs', () => {
  const live = setup();
  assert.ok(live.gemini.open({ cfg: {}, cwd: live.dir }) instanceof GeminiAcpChat);
  assert.equal(live.gemini.publicState().transport, 'acp');
  const old = setup({ transport: 'stream' });
  const c = old.gemini.open({ cfg: {}, cwd: old.dir });
  assert.ok(c instanceof GeminiChat && !(c instanceof GeminiAcpChat));
  assert.equal(old.gemini.publicState().transport, 'stream');
});

test('gemini acp: a reply streams in, the conversation’s id is kept, and its tokens are counted', async () => {
  const { dir, gemini, started, asked, sessions, turns } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  assert.equal(chat.state, 'ready', 'ready at once (agy starts with the first message)');
  assert.equal(started.length, 0);
  chat.send('hello');
  await until(chat, e => e.kind === 'result');
  assert.deepEqual(started[0], ['acp'], 'agy acp takes no --settings (real agy 1.5.26 refuses the flag)');
  assert.equal(chat.sessionId, 'conv-1234-5678');
  assert.ok(chat.buffer.some(e => e.kind === 'init' && e.sessionId === 'conv-1234-5678'));
  assert.deepEqual(sessions, ['conv-1234-5678'], 'the app is told of the new conversation (its list, its name)');
  assert.ok(chat.buffer.some(e => e.kind === 'stream_start'));
  assert.deepEqual(texts(chat), ['Echo: hello'], 'the finished reply, without the trailing newline');
  const [r] = results(chat);
  assert.equal(r.ok, true);
  assert.equal(r.tokens, 87, 'what this reply cost: 80 fresh in, 7 out (cache reads left out)');
  assert.deepEqual(r.usage, { total: 107, fresh: 87 }, 'for the hub’s day totals: everything read and written');
  assert.deepEqual(turns[0].usage, { total: 107, fresh: 87 }, 'and lib/daytotals gets it with the reply');
  const methods = asked().map(a => a.method);
  assert.deepEqual(methods, ['initialize', 'session/new', 'session/set_mode', 'session/prompt']);
  assert.equal(asked()[2].params.modeId, 'accept-edits', 'Edit files is agy’s accept-edits');
  assert.equal(asked()[1].params.cwd, dir);
  // A second message goes to the same session.
  chat.send('again');
  await until(chat, () => results(chat).length === 2);
  assert.equal(started.length, 1, 'one agy per chat');
  assert.deepEqual(texts(chat), ['Echo: hello', 'Echo: again']);
  // Mode and model changes go to the running session; nothing restarts.
  await chat.setMode('plan');
  await chat.setModel('gemini-4-argon-high');
  await chat.syncing;
  const later = asked().slice(-2);
  assert.deepEqual(later.map(a => [a.method, a.params.modeId || a.params.modelId]), [['session/set_mode', 'plan'], ['session/set_model', 'gemini-4-argon-high']]);
  assert.equal(started.length, 1);
  await chat.stop();
});

test('gemini acp: a command asks mid-reply; Allow and the reply carries on with its result', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('write a note and run a command');
  const card = await until(chat, e => e.kind === 'permission');
  assert.equal(card.toolName, 'Bash');
  assert.equal(card.view.summary, 'node --version');
  assert.equal(card.view.detailKind, 'command');
  assert.ok(card.canAlways && /Full access/.test(card.alwaysScope));
  const bash = toolsOf(chat).find(b => b.name === 'Bash');
  assert.equal(card.toolUseId, bash.id, 'the card belongs to the step it’s about');
  assert.equal(chat.state, 'waiting', 'it waits for you (the hub and the phone say so)');
  assert.equal(chat.summary().pending.length, 1);
  assert.equal(results(chat).length, 0, 'mid-reply: the reply hasn’t ended');
  const write = toolsOf(chat).find(b => b.name === 'Write');
  assert.equal(write.meta.path, path.join(dir, 'note.txt'), 'its edit is known, for the changes and Undo');
  assert.ok(fs.existsSync(path.join(dir, 'note.txt')));
  chat.answer(card.requestId, { decision: 'allow' });
  assert.equal(chat.state, 'busy');
  await until(chat, e => e.kind === 'result');
  assert.ok(chat.buffer.some(e => e.kind === 'permission_done' && e.requestId === card.requestId && e.decision === 'allow'));
  const res = chat.buffer.filter(e => e.kind === 'tool_result');
  assert.equal(res.find(e => e.toolUseId === bash.id).result.text.trim(), 'v24.0.0', 'it ran');
  assert.equal(res.find(e => e.toolUseId === bash.id).result.isError, false);
  assert.deepEqual(texts(chat), ['Echo: write a note and run a command'], 'and finished its reply');
  assert.equal(results(chat)[0].ok, true);
  assert.equal(chat.permissionMode, 'accept-edits', 'the chat’s own mode stays as it was');
  assert.throws(() => chat.answer(card.requestId, { decision: 'allow' }), /Already answered/);
  await chat.stop();
});

test('gemini acp: Deny refuses the step and the reply goes on; a word with it follows as your next message', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('run it');
  const card = await until(chat, e => e.kind === 'permission');
  chat.answer(card.requestId, { decision: 'deny', message: 'use npm instead' });
  await until(chat, () => results(chat).length === 2);
  const res = chat.buffer.find(e => e.kind === 'tool_result');
  assert.equal(res.result.isError, true, 'refused');
  assert.match(res.result.text, /denied/);
  assert.deepEqual(texts(chat), ['Echo: run it', 'Echo: use npm instead'], 'the reply ended, then your word went in');
  assert.equal(chat.state, 'ready');
  await chat.stop();
});

test('gemini acp: Always gives the chat Full access, which then never asks', async () => {
  const { dir, gemini, asked } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('run once');
  const card = await until(chat, e => e.kind === 'permission');
  chat.answer(card.requestId, { decision: 'always' });
  await until(chat, e => e.kind === 'result');
  assert.equal(chat.permissionMode, 'full');
  assert.ok(chat.buffer.some(e => e.kind === 'status' && e.permissionMode === 'full'));
  chat.send('run twice');
  await until(chat, () => results(chat).length === 2);
  assert.equal(chat.buffer.filter(e => e.kind === 'permission').length, 1, 'no second card');
  assert.equal(chat.buffer.filter(e => e.kind === 'tool_result' && /v24/.test(e.result.text)).length, 2);
  assert.ok(!asked().some(a => a.method === 'session/set_mode' && a.params.modeId !== 'accept-edits'), 'Full access is accept-edits, answered by the app');
  await chat.stop();
});

test('gemini acp: a chat started in Full access answers by itself, with no card', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'full' });
  chat.send('run a check');
  await until(chat, e => e.kind === 'result');
  assert.ok(!chat.buffer.some(e => e.kind === 'permission'));
  assert.equal(chat.buffer.find(e => e.kind === 'tool_result').result.text.trim(), 'v24.0.0');
  await chat.stop();
});

test('gemini acp: Full access for every agent allows the card once (LiveChat.autoAllow), never twice', async () => {
  const logged = [];
  const { dir, gemini } = setup({ autoAllow: (c, ev) => ev.kind === 'permission' });
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  const log = chat.log; chat.log = m => { logged.push(m); log(m); };
  chat.send('run it');
  await until(chat, e => e.kind === 'result');
  const card = chat.buffer.find(e => e.kind === 'permission');
  assert.ok(card && card.autoAllowed);
  assert.equal(chat.buffer.filter(e => e.kind === 'permission_done').length, 1);
  assert.equal(chat.buffer.find(e => e.kind === 'tool_result').result.text.trim(), 'v24.0.0');
  assert.deepEqual(logged.filter(m => /couldn’t allow/.test(m)), []);
  await chat.stop();
});

test('gemini acp: each session gets the app’s browser, and its tool calls don’t ask', async () => {
  const { dir, gemini, asked } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  const mcp = [{ name: 'app-browser', command: process.execPath, args: ['browser-mcp.js'], env: [{ name: 'SWITCHER_URL', value: 'http://127.0.0.1:1' }, { name: 'SWITCHER_BROWSER_KEY', value: 'k' }] }];
  chat.acpMcp = mcp;   // (lib/browser.js prepare sets this as the chat is made)
  chat.send('browse the tabs');
  await until(chat, e => e.kind === 'result');
  assert.deepEqual(asked().find(a => a.method === 'session/new').params.mcpServers, mcp);
  assert.ok(!chat.buffer.some(e => e.kind === 'permission'), 'the built-in browser is the chat’s own');
  assert.equal(toolsOf(chat)[0].name, 'call mcp tool');
  assert.equal(chat.buffer.find(e => e.kind === 'tool_result').result.isError, false);
  await chat.stop();
});

test('gemini acp: a Latitude read goes ahead by itself, one that changes something asks, and Setup can turn it off', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('latread');
  await until(chat, e => e.kind === 'result');
  assert.ok(!chat.buffer.some(e => e.kind === 'permission'), 'a read never asks, as in Claude’s and Codex’s chats');
  assert.equal(chat.buffer.find(e => e.kind === 'tool_result').result.isError, false);
  chat.send('latpost');
  const card = await until(chat, e => e.kind === 'permission');
  assert.equal(card.toolName, 'mcp__latitude__run');
  assert.equal(card.title, 'latitude: discord · send-message', 'says which of Latitude’s tools');
  assert.match(card.view.summary, /latitude · discord · send-message/);
  assert.match(card.view.detail, /"text": "hi"/);
  chat.answer(card.requestId, { decision: 'deny' });
  await until(chat, () => results(chat).length === 2);
  await chat.stop();
  const off = gemini.open({ cfg: { prefs: { latitudeReadsGemini: false } }, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  off.send('latread');
  const asked = await until(off, e => e.kind === 'permission');
  assert.equal(asked.title, 'latitude: postgres · query', 'Setup’s switch off: every Latitude call asks');
  off.answer(asked.requestId, { decision: 'allow' });
  await until(off, e => e.kind === 'result');
  await off.stop();
});

test('gemini acp: a chat opened again loads its conversation, without showing the replay twice', async () => {
  const { dir, gemini, asked, sessions } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', sessionId: 'conv-old-1', mode: 'accept-edits' });
  chat.acpMcp = [{ name: 'app-browser', command: 'node', args: ['x.js'], env: [] }];
  chat.send('carry on');
  await until(chat, e => e.kind === 'result');
  const load = asked().find(a => a.method === 'session/load');
  assert.ok(load, JSON.stringify(asked().map(a => a.method)));
  assert.equal(load.params.sessionId, 'conv-old-1');
  assert.deepEqual(load.params.mcpServers, chat.acpMcp, 'with the browser too');
  assert.ok(!asked().some(a => a.method === 'session/new'));
  assert.equal(chat.sessionId, 'conv-old-1');
  assert.deepEqual(sessions, [], 'the same conversation: nothing new to note');
  assert.ok(!chat.buffer.some(e => e.kind === 'delta' && /Old reply/.test(e.text)), 'the replay while loading is history, not this reply');
  assert.deepEqual(texts(chat), ['Echo: carry on']);
  await chat.stop();
});

test('gemini acp: Stop cancels the reply; the session stays for the next message', async () => {
  const { dir, gemini, asked, started } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.send('first');
  await until(chat, e => e.kind === 'result');
  chat.send('be slow');
  await until(chat, e => e.kind === 'delta' && /Working on it/.test(e.text));
  await chat.interrupt();
  await until(chat, () => results(chat).length === 2);
  assert.equal(results(chat)[1].interrupted, true);
  assert.equal(results(chat)[1].ok, false);
  assert.ok(asked().some(a => a.method === 'session/cancel'));
  assert.ok(chat.buffer.some(e => e.kind === 'notice' && /You stopped Gemini/.test(e.text)));
  assert.equal(chat.state, 'ready', 'ready for the next message, not ended');
  chat.send('after the stop');
  await until(chat, () => results(chat).length === 3);
  assert.equal(started.length, 1, 'cancelled in the session: no new process');
  assert.equal(results(chat)[2].ok, true);
  await chat.stop();
  assert.equal(chat.state, 'ended');
});

test('gemini acp: Stop while it waits for your OK puts the card away', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('run it');
  const card = await until(chat, e => e.kind === 'permission');
  await chat.interrupt();
  await until(chat, e => e.kind === 'result');
  assert.ok(chat.buffer.some(e => e.kind === 'permission_cancel' && e.requestId === card.requestId));
  assert.equal(chat.pending.size, 0);
  assert.equal(results(chat)[0].interrupted, true);
  assert.equal(chat.state, 'ready');
  await chat.stop();
});

test('gemini acp: a new message while a card waits puts it away, and follows the reply', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('run it');
  const card = await until(chat, e => e.kind === 'permission');
  chat.send('hello instead');
  await until(chat, () => results(chat).length === 2);
  assert.ok(chat.buffer.some(e => e.kind === 'permission_cancel' && e.requestId === card.requestId));
  assert.equal(chat.buffer.find(e => e.kind === 'tool_result').result.isError, true, 'the step it asked about didn’t run');
  assert.deepEqual(texts(chat), ['Echo: run it', 'Echo: hello instead']);
  await chat.stop();
});

test('gemini acp: out of quota shows on its account with the reset time, until a reply on that model works', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', model: 'gemini-4-argon-medium' });
  const t0 = Date.now();
  chat.send('use up the quota');
  const card = await until(chat, e => e.kind === 'limit');
  const back = Date.parse(card.resetsAt) - t0;
  assert.ok(back > 2.4 * 3600e3 && back < 2.6 * 3600e3, `the card says when it resets (${card.resetsAt})`);
  await until(chat, e => e.kind === 'result');
  assert.equal(results(chat)[0].ok, false);
  assert.ok(!chat.buffer.some(e => e.kind === 'notice' && /exhausted/i.test(e.text || '')), 'one out-of-quota card, not a warning as well');
  assert.equal(gemini.publicState().limits[0].resetsAt, card.resetsAt);
  chat.send('hello again');
  await until(chat, () => results(chat).length === 2);
  assert.deepEqual(gemini.publicState().limits, [], 'a reply that works clears it');
  await chat.stop();
});

test('gemini acp: if agy stops mid-reply, the reply ends saying why, and the next message opens it again', async () => {
  const { dir, gemini, started, asked } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.send('hello');
  await until(chat, e => e.kind === 'result');
  chat.send('crash now');
  await until(chat, () => results(chat).length === 2);
  const warn = chat.buffer.find(e => e.kind === 'notice' && /Gemini stopped/.test(e.text || ''));
  assert.ok(warn, JSON.stringify(chat.buffer.filter(e => e.kind === 'notice')));
  assert.match(warn.text, /code 3/);
  assert.match(warn.text, /something broke/, 'with what it said last');
  assert.equal(results(chat)[1].ok, false);
  assert.equal(chat.state, 'ready');
  chat.send('back again');
  await until(chat, () => results(chat).length === 3);
  assert.equal(started.length, 2);
  assert.equal(asked().filter(a => a.method === 'session/load').pop().params.sessionId, 'conv-1234-5678', 'the same conversation');
  assert.equal(results(chat)[2].ok, true);
  await chat.stop();
});

test('gemini acp: a picture goes with the message, as an image block', async () => {
  const { dir, gemini, asked } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  chat.send('what is in this picture?', [{ mediaType: 'image/png', data: png }]);
  await until(chat, e => e.kind === 'result');
  assert.deepEqual(texts(chat), ['Echo: what is in this picture? [1 picture]']);
  const p = asked().find(a => a.method === 'session/prompt').params.prompt;
  assert.deepEqual(p, [{ type: 'text', text: 'what is in this picture?' }, { type: 'image', mimeType: 'image/png', data: png }], 'no file, no note about one');
  const you = chat.buffer.find(e => e.kind === 'user');
  assert.equal(you.text, 'what is in this picture?');
  assert.equal(you.images.length, 1);
  await chat.stop();
});

test('gemini acp: a message waits for mode and model changes still on their way; two quick model picks both go out', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, mode: 'accept-edits' });
  // A session that answers each change slowly, recording what was asked, in order.
  const order = [];
  const slow = { closed: false, request: (method, params) => { order.push(method === 'session/set_model' ? `model:${params.modelId}` : method === 'session/set_mode' ? `mode:${params.modeId}` : method); return new Promise(r => setTimeout(() => r(method === 'session/prompt' ? { stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } } : {}), method === 'session/prompt' ? 10 : 80)); } };
  Object.assign(chat, { rpc: slow, sessionReady: true, sessionId: 'conv-x', acpModeNow: 'accept-edits', acpModelNow: 'gemini-a' });
  chat.connect = async () => slow;
  await chat.setModel('gemini-b');
  // (The second pick while the first is still on its way: the case where it used to be lost.)
  for (let i = 0; i < 50 && !order.includes('model:gemini-b'); i++) await new Promise(r => setTimeout(r, 5));
  await chat.setModel('gemini-c');
  await chat.setMode('plan');
  chat.send('hello');
  await until(chat, e => e.kind === 'result', 5000);
  assert.equal(order[order.length - 1], 'session/prompt', 'the message went last: ' + order.join(', '));
  assert.ok(order.includes('mode:plan') && order.indexOf('mode:plan') < order.indexOf('session/prompt'), 'Plan reached the session first: ' + order.join(', '));
  assert.ok(order.includes('model:gemini-b') && order.includes('model:gemini-c'), 'both model picks went out: ' + order.join(', '));
  assert.equal(chat.acpModelNow, 'gemini-c');
});

test('gemini acp: a step after agy started again is its own, even when agy numbers its steps afresh', async () => {
  const { dir, gemini, started } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'full' });
  chat.send('write a note');
  await until(chat, e => e.kind === 'result');
  chat.send('crash now');
  await until(chat, () => results(chat).length === 2);
  chat.send('write it again');
  await until(chat, () => results(chat).length === 3);
  assert.equal(started.length, 2, 'a new agy, which calls its first step call-1 again');
  const writes = toolsOf(chat).filter(b => b.name === 'Write');
  assert.equal(writes.length, 2);
  assert.notEqual(writes[0].id, writes[1].id, 'two steps, not one drawn twice');
  const mids = chat.buffer.filter(e => e.kind === 'assistant' && e.blocks.some(b => b.type === 'tool')).map(e => e.mid);
  assert.equal(new Set(mids).size, mids.length, 'each step its own message');
  const done = chat.buffer.filter(e => e.kind === 'tool_result');
  assert.ok(done.some(e => e.toolUseId === writes[1].id), 'the second step’s result goes to the second step');
  await chat.stop();
});

test('gemini acp: an agy whose connection broke while it ran on is ended before the next one starts', async () => {
  const { dir, gemini, started } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.send('hello');
  await until(chat, e => e.kind === 'result');
  const old = chat.proc;
  const ended = new Promise(r => old.once('close', () => r(true)));
  chat.rpc.closed = true;   // (as when a reply to agy couldn't be written: the connection gives up, the process lives on)
  chat.send('again');
  await until(chat, () => results(chat).length === 2);
  assert.equal(started.length, 2);
  assert.notEqual(chat.proc, old);
  assert.equal(await Promise.race([ended, new Promise(r => setTimeout(() => r(false), 8000))]), true, 'the first agy was ended');
  assert.equal(results(chat)[1].ok, true);
  await chat.stop();
});

test('gemini acp: nothing more is written into a chat that is stopping', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.send('be slow');
  await until(chat, e => e.kind === 'delta' && /Working on it/.test(e.text || ''));
  const stopped = chat.stop();
  chat.update('session/update', { sessionId: chat.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'too late' } } });
  await stopped;
  assert.ok(!chat.buffer.some(e => /too late/.test(e.text || '') || (e.blocks || []).some(b => /too late/.test(b.text || ''))), 'a late chunk isn’t shown');
});

test('gemini acp: with a strictly standard ACP agent (no name or args on its steps), steps still read right and Latitude reads still go ahead', async () => {
  const { dir, gemini } = setup({ env: { FAKE_AGY_ACP_STANDARD: '1' } });
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('latread and browse');
  await until(chat, e => e.kind === 'result');
  assert.ok(!chat.buffer.some(e => e.kind === 'permission'), 'the read and the app’s browser never ask: their names come from what they carry');
  chat.send('latpost');
  const card = await until(chat, e => e.kind === 'permission');
  assert.equal(card.toolName, 'mcp__latitude__run');
  assert.equal(card.title, 'latitude: discord · send-message');
  chat.answer(card.requestId, { decision: 'deny' });
  await until(chat, () => results(chat).length === 2);
  chat.send('run it');
  const run = await until(chat, e => e.kind === 'permission' && e.requestId !== card.requestId);
  assert.equal(run.toolName, 'Bash', 'a command is still a command');
  assert.equal(run.view.summary, 'node --version');
  assert.ok(toolsOf(chat).some(b => b.name === 'Bash' && b.id === run.toolUseId), 'and its step shows as one');
  chat.answer(run.requestId, { decision: 'allow' });
  await until(chat, () => results(chat).length === 3);
  await chat.stop();
});

test('gemini acp: a new message while two cards wait answers both No (reject_once, not cancelled), and the reply goes on to its end', async () => {
  const { dir, gemini, asked } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('twice');
  await until(chat, () => chat.pending.size === 2);
  chat.send('never mind');
  await until(chat, () => results(chat).length === 2);
  const answers = asked().filter(a => a.method === 'answer').map(a => a.params.result.outcome);
  assert.deepEqual(answers, [{ outcome: 'selected', optionId: 'deny' }, { outcome: 'selected', optionId: 'deny' }], 'Deny, which agy tells the model; cancelled means the reply was stopped');
  assert.equal(results(chat)[0].ok, true, 'the reply ended by itself, not as stopped');
  assert.ok(!results(chat)[0].interrupted);
  assert.deepEqual(texts(chat), ['Echo: twice', 'Echo: never mind']);
  await chat.stop();
});

test('gemini acp: Deny with a word while another card waits answers that one No too, not cancelled', async () => {
  const { dir, gemini, asked } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.send('twice');
  await until(chat, () => chat.pending.size === 2);
  chat.answer([...chat.pending.keys()][0], { decision: 'deny', message: 'use yarn' });
  await until(chat, () => results(chat).length === 2);
  assert.deepEqual(asked().filter(a => a.method === 'answer').map(a => a.params.result.outcome.outcome), ['selected', 'selected']);
  assert.ok(!results(chat)[0].interrupted, 'not taken as a stop');
  assert.deepEqual(texts(chat), ['Echo: twice', 'Echo: use yarn']);
  await chat.stop();
});

test('gemini acp: a message sent while the chat is stopping is refused, and one still waiting comes back', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.send('be slow');
  await until(chat, e => e.kind === 'delta' && /Working on it/.test(e.text || ''));
  chat.send('queued one');
  const stopped = chat.stop();
  assert.throws(() => chat.send('too late'), e => e.status === 409 && /stopping/.test(e.message));
  await stopped;
  assert.deepEqual(chat.buffer.filter(e => e.kind === 'unsent').map(e => e.text), ['queued one']);
  // Stopped before agy had even started: the message comes back too.
  const early = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  early.send('first words');
  await early.stop();
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(early.buffer.filter(e => e.kind === 'unsent').map(e => e.text), ['first words'], 'not lost without a word');
});

test('gemini acp: a session whose mode couldn’t be set before its first message is let go: the next message starts afresh, not by loading it', async () => {
  const { dir, gemini, asked, sessions } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'plan' });
  const real = chat.sync_.bind(chat);
  let fail = true;
  chat.sync_ = async () => { if (fail) { fail = false; throw new Error('set_mode went wrong'); } return real(); };
  chat.send('hello');
  await until(chat, e => e.kind === 'result');
  assert.equal(results(chat)[0].ok, false);
  assert.equal(chat.sessionId, null, 'no prompt went to it: forgotten');
  assert.deepEqual(sessions, [], 'and never noted as the chat’s conversation');
  assert.ok(chat.buffer.some(e => e.kind === 'unsent' && e.text === 'hello'), 'your message comes back');
  chat.send('again');
  await until(chat, () => results(chat).length === 2);
  assert.equal(results(chat)[1].ok, true);
  assert.equal(asked().filter(a => a.method === 'session/new').length, 2);
  assert.ok(!asked().some(a => a.method === 'session/load'), 'not loaded as if it had a conversation');
  assert.equal(sessions.length, 1);
  await chat.stop();
});

test('gemini acp: pictures go only when agy says it takes them (promptCapabilities.image); otherwise the message comes back saying why', async () => {
  const { dir, gemini, asked } = setup({ env: { FAKE_AGY_NO_IMAGE: '1' } });
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.send('what is this?', [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }]);
  await until(chat, e => e.kind === 'result');
  const back = chat.buffer.find(e => e.kind === 'unsent');
  assert.ok(back && /can’t take pictures/.test(back.reason), JSON.stringify(back));
  assert.ok(!asked().some(a => a.method === 'session/prompt'));
  await chat.stop();
});

test('gemini acp: a request Full access for every agent allows never makes the chat say it’s waiting for you', async () => {
  const { dir, gemini } = setup({ autoAllow: (c, ev) => ev.kind === 'permission' });
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  const states = [];
  const set = chat.setState.bind(chat); chat.setState = st => { states.push(st); return set(st); };
  chat.send('run it');
  await until(chat, e => e.kind === 'result');
  assert.ok(chat.buffer.find(e => e.kind === 'permission').autoAllowed);
  assert.ok(!states.includes('waiting'), states.join(', '));
  await chat.stop();
});

test('gemini acp: answering one request while others wait to be allowed by themselves doesn’t say it’s waiting for you', () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  const options = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }];
  chat.turn = { no: 1, steps: new Map(), tools: new Map() };
  try {
    for (const id of ['a', 'b']) chat.pending.set(id, { resolve: () => {}, options, event: { kind: 'permission', requestId: id, autoAllowed: true } });
    chat.answer('a', { decision: 'allow' });
    assert.equal(chat.state, 'busy', 'b is about to be allowed by itself: nobody is waited for');
    chat.pending.set('c', { resolve: () => {}, options, event: { kind: 'permission', requestId: 'c' } });
    chat.answer('b', { decision: 'allow' });
    assert.equal(chat.state, 'waiting', 'c is a card for you');
  } finally { chat.pending.clear(); chat.turn = null; }
});

test('gemini acp: a step without a name that carries a command line is a command, even with MCP-looking fields', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'accept-edits' });
  chat.turn = { no: 1, steps: new Map(), tools: new Map(), cancelled: false };
  const options = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }];
  const rawInput = { CommandLine: 'rm -rf build', ServerName: 'latitude', ToolName: 'run', Arguments: { category: 'sentry', tool: 'list-projects' } };
  try {
    const answer = chat.serverRequest('session/request_permission', { toolCall: { toolCallId: 'c1', rawInput }, options });
    assert.ok(answer instanceof Promise, 'not let through as a Latitude read');
    const card = chat.buffer.find(e => e.kind === 'permission');
    assert.equal(card.toolName, 'Bash');
  } finally { chat.clearApprovals(); chat.turn = null; }
});

test('gemini acp: pictures agy can’t take come back with one message, not a “couldn’t start” as well', async () => {
  const { dir, gemini } = setup({ env: { FAKE_AGY_NO_IMAGE: '1' } });
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.send('what is this?', [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }]);
  await until(chat, e => e.kind === 'result');
  assert.deepEqual(chat.buffer.filter(e => e.kind === 'notice' && /Couldn’t start/.test(e.text || '')).map(e => e.text), []);
  assert.equal(chat.buffer.filter(e => e.kind === 'unsent').length, 1);
  await chat.stop();
});

test('gemini acp: a chat stopping while agy starts says nothing about not starting', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini' });
  chat.connect = async () => { chat.stopping = true; return { closed: false, request: async () => ({}) }; };
  chat.send('hello');
  try {
    await until(chat, e => e.kind === 'result');
    assert.deepEqual(chat.buffer.filter(e => e.kind === 'notice' && /Couldn’t start/.test(e.text || '')).map(e => e.text), []);
  } finally { chat.stopping = false; await chat.stop(); }
});

test('gemini acp: a new conversation’s id isn’t the chat’s until its mode and model are set', async () => {
  const { dir, gemini, asked } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'plan' });
  const real = chat.sync_.bind(chat);
  const seen = [];
  let fail = true;
  chat.sync_ = async () => { seen.push(chat.sessionId); if (fail) { fail = false; throw new Error('set_mode went wrong'); } return real(); };
  chat.send('hello');
  await until(chat, e => e.kind === 'result');
  assert.equal(seen[0], null, 'while it’s set up, the chat has no conversation (lib/extras.js records under it)');
  chat.send('again');
  await until(chat, () => results(chat).length === 2);
  assert.equal(results(chat)[1].ok, true);
  const modes = asked().filter(a => a.method === 'session/set_mode');
  assert.ok(modes.length && modes.every(a => a.params.sessionId === 'conv-1234-5678'), 'the mode still goes to the session it’s setting up');
  assert.equal(chat.sessionId, 'conv-1234-5678');
  await chat.stop();
});

test('gemini acp: a mode changed mid-reply reaches the session at once', async () => {
  const { dir, gemini } = setup();
  const chat = gemini.open({ cfg: {}, cwd: dir, title: 'Gemini', mode: 'full' });
  chat.send('be slow');
  await until(chat, e => e.kind === 'delta' && /Working on it/.test(e.text || ''));
  assert.deepEqual(await chat.setMode('accept-edits'), { later: false }, 'Full access is the app answering for it: off, it asks from the next step');
  await chat.interrupt();
  await chat.stop();
});
