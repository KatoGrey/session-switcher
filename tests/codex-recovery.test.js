'use strict';
// Codex's app-server going quiet or breaking (lib/codex.js). Once, on Windows, it lost its stdout ("Failed to
// write to stdout: The parameter is incorrect") but stayed running: every request timed out, a chat showed
// "Using Bash…" for a reply Codex had long finished, the messages sent after it never went, and Stop only said
// Codex didn't answer. Here, against a stand-in app-server: it's ended and started afresh, and each chat on it
// carries on, caught up, without doing anything twice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CodexServer, CodexChat } = require('../lib/codex');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(20); } return !!fn(); }

// A stand-in app-server: each process answers what it's sent through answer(message, proc, n) (n: which one
// it is, 0 first; undefined: no answer); proc.quiet stops it answering anything. Ending one (killTree) has
// it exit, after exitMs.
function fakeCodex(t, answer, { exitMs = 0 } = {}) {
  const sys = require('../lib/system'), procs = [], killed = [], spawnedAt = [];
  t.mock.method(sys, 'killTree', p => { killed.push(p); setTimeout(() => { p.exitCode = 1; p.emit('exit', 1); }, exitMs); return Promise.resolve(); });
  t.mock.method(sys, 'spawnCodex', () => {
    const p = new EventEmitter();
    p.stdout = new EventEmitter(); p.stderr = new EventEmitter(); p.stdin = new EventEmitter();
    p.stdin.writable = true; p.sent = []; p.quiet = false; p.exitCode = null; p.signalCode = null;
    p.say = obj => p.stdout.emit('data', Buffer.from(`${JSON.stringify(obj)}\n`));
    p.stdin.write = text => { const m = JSON.parse(text); p.sent.push(m); if (!p.quiet) setImmediate(() => { const r = answer(m, p, procs.indexOf(p)); if (r !== undefined && m.id !== undefined) p.say({ id: m.id, result: r }); }); return true; };
    p.stdin.end = () => { p.stdin.writable = false; };
    procs.push(p); spawnedAt.push(Date.now());
    return p;
  });
  return { procs, killed, spawnedAt };
}
// The usual answers; turns: what thread/turns/list says (the replies as Codex recorded them).
const usual = (turns = []) => m => {
  if (m.method === 'initialize') return { userAgent: 'fake' };
  if (m.method === 'account/read') return { account: null };
  if (m.method === 'thread/loaded/list') return { data: [] };
  if (m.method === 'thread/start' || m.method === 'thread/resume') return { thread: { id: 'th-1' } };
  if (m.method === 'turn/start') return { turn: { id: m.params.input.some(i => /again/.test(i.text || '')) ? 'turn-2' : 'turn-1' } };
  if (m.method === 'thread/turns/list') return { data: typeof turns === 'function' ? turns() : turns, nextCursor: null };
  if (m.method === 'turn/interrupt') return undefined;   // (Stop: never answered)
  return {};
};
function chatOn(t, srv) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-cxr-'));
  const chat = new CodexChat({ cfg: {}, account: { id: 'cx', name: 'Codex', provider: 'codex' }, cwd, codex: { server: () => srv, models: async () => [] } });
  chat.beforeTurn = async () => {};
  const seen = [], emit = chat.emit.bind(chat);
  chat.emit = ev => { seen.push(ev); return emit(ev); };
  t.after(() => { try { chat.stop(); } catch { /* gone */ } srv.listeners.clear(); srv.died(new Error('test over')); fs.rmSync(cwd, { recursive: true, force: true }); });
  return { chat, seen };
}
async function openChat(chat) { chat.start(); assert.ok(await until(() => chat.threadReady && chat.state === 'ready'), 'the chat opened'); }
const cmdItem = (status = 'inProgress') => ({ id: 'it-cmd', type: 'commandExecution', command: 'npm test', status, aggregatedOutput: status === 'completed' ? 'ok' : '', exitCode: status === 'completed' ? 0 : null });
const breakPipe = p => p.stderr.emit('data', Buffer.from('2026-11-30T18:05:58Z ERROR codex_app_server_transport::transport::stdio: Failed to write to stdout: The parameter is incorrect. (os error 87)\n'));

test('codex: an app-server whose connection breaks is started afresh, and its chat catches up and sends what waited', { timeout: 15000 }, async t => {
  const done = [{ id: 'turn-1', status: 'completed', items: [{ id: 'it-u', type: 'userMessage', content: [{ type: 'text', text: 'run the tests' }] }, cmdItem('completed'), { id: 'it-a', type: 'agentMessage', text: 'All 42 tests pass.' }] }];
  const f = fakeCodex(t, usual(done));
  const srv = new CodexServer({});
  const { chat, seen } = chatOn(t, srv);
  await openChat(chat);
  chat.send('run the tests');
  assert.ok(await until(() => chat.turnId === 'turn-1'));
  const p0 = f.procs[0];
  p0.say({ method: 'turn/started', params: { threadId: 'th-1', turn: { id: 'turn-1' } } });
  p0.say({ method: 'item/started', params: { threadId: 'th-1', item: cmdItem() } });
  assert.ok(await until(() => seen.some(e => e.kind === 'tool_start')), 'it shows "Using Bash…"');
  // Its stdout breaks: it says so on stderr, and stays running. A message sent meanwhile waits (never sent yet: safe to send).
  breakPipe(p0);
  chat.send('and again with coverage');
  assert.ok(f.killed.includes(p0), 'the broken app-server is ended');
  assert.ok(await until(() => f.procs.length === 2 && f.procs[1].sent.some(m => m.method === 'thread/resume')), 'a fresh one is started and the chat opens its conversation there');
  assert.ok(await until(() => seen.some(e => e.kind === 'result')), 'the reply it was in is closed');
  const tail = seen.slice(seen.findIndex(e => e.kind === 'notice' && /started it again/.test(e.text)));
  assert.ok(tail.some(e => e.kind === 'tool_result' && e.toolUseId === 'it-cmd' && !e.result.isError), 'the command shows its result (no "Using Bash…" left)');
  assert.ok(tail.some(e => e.kind === 'assistant' && e.blocks.some(b => b.type === 'text' && /42 tests pass/.test(b.text))), 'Codex’s last words, missed, are shown');
  assert.equal(seen.find(e => e.kind === 'result').ok, true, 'as Codex recorded it: finished');
  assert.ok(await until(() => f.procs[1].sent.some(m => m.method === 'turn/start' && m.params.input.some(i => /again with coverage/.test(i.text)))), 'what was waiting goes, on the new one');
  assert.notEqual(chat.state, 'ended');
});

test('codex: the next app-server starts only once the old one has gone', { timeout: 15000 }, async t => {
  const f = fakeCodex(t, usual(), { exitMs: 400 });
  const srv = new CodexServer({});
  const { chat } = chatOn(t, srv);
  await openChat(chat);
  let exitedAt = 0; f.procs[0].once('exit', () => { exitedAt = Date.now(); });
  breakPipe(f.procs[0]);
  assert.ok(await until(() => f.procs.length === 2), 'a fresh one starts');
  assert.ok(exitedAt && f.spawnedAt[1] >= exitedAt, 'after the old one exited');
});

test('codex: what was being sent as it broke isn’t sent again: shown if Codex had it, given back if not', { timeout: 20000 }, async t => {
  for (const had of [false, true]) {
    const later = () => (had ? [{ id: 'turn-9', startedAt: Math.floor(Date.now() / 1000), status: 'completed', items: [{ id: 'u9', type: 'userMessage', content: [{ type: 'text', text: 'deploy it' }] }, { id: 'a9', type: 'agentMessage', text: 'Deployed.' }] }] : []);
    // The first app-server takes turn/start but its answer never comes (its stdout is breaking).
    const f = fakeCodex(t, (m, p, n) => (n === 0 && m.method === 'turn/start' ? undefined : usual(later)(m, p)));
    const srv = new CodexServer({});
    const { chat, seen } = chatOn(t, srv);
    await openChat(chat);
    chat.send('deploy it');
    assert.ok(await until(() => f.procs[0].sent.some(m => m.method === 'turn/start')));
    breakPipe(f.procs[0]);
    assert.ok(await until(() => chat.state === 'ready' && f.procs.length === 2), `back (${had ? 'Codex had it' : 'it didn’t'})`);
    await sleep(100);
    assert.equal(f.procs[1].sent.filter(m => m.method === 'turn/start').length, 0, 'never sent a second time');
    if (had) assert.ok(seen.some(e => e.kind === 'assistant' && e.blocks.some(b => /Deployed/.test(b.text || ''))), 'Codex had it: its reply is shown');
    else assert.ok(seen.some(e => e.kind === 'unsent' && /deploy it/.test(e.text)), 'it didn’t: it comes back to send again');
    chat.stop(); srv.listeners.clear(); srv.died(new Error('next'));
  }
});

test('codex: an app-server that silently stops answering is asked something quick, then started afresh', { timeout: 15000 }, async t => {
  const f = fakeCodex(t, usual());
  const srv = new CodexServer({}); srv.probeMs = 200;
  await srv.start();
  f.procs[0].quiet = true;   // alive, and silent
  await assert.rejects(srv.call('thread/list', {}, 100), /didn’t answer in time/);
  assert.equal(f.killed.length, 0, 'one miss, with it talking a moment ago: not yet');
  await assert.rejects(srv.call('thread/list', {}, 100), /didn’t answer in time/);
  assert.ok(await until(() => f.killed.includes(f.procs[0])), 'two in a row, and no answer to a quick question either: ended');
  assert.equal(f.procs[0].sent.filter(m => m.method === 'thread/loaded/list').length, 1, 'the quick question: what it has open');
  await srv.request('account/read', {}, 2000);
  assert.equal(f.procs.length, 2, 'and the next request starts a fresh one');
  srv.listeners.clear(); srv.died(new Error('test over'));
});

test('codex: an app-server that’s slow, or still talking, is left alone', { timeout: 15000 }, async t => {
  // It answers everything but one slow kind of request.
  const f = fakeCodex(t, (m, p) => (m.method === 'slow/thing' ? undefined : usual()(m, p)));
  const srv = new CodexServer({}); srv.probeMs = 300;
  await srv.start();
  await assert.rejects(srv.call('slow/thing', {}, 80));
  await assert.rejects(srv.call('slow/thing', {}, 80));
  await sleep(500);
  assert.equal(f.killed.length, 0, 'it answered the quick question: not started afresh');
  // It doesn't answer the quick question either, but news keeps coming (a long command's output): still not.
  f.procs[0].quiet = true;
  const talk = setInterval(() => f.procs[0].say({ method: 'item/commandExecution/outputDelta', params: { threadId: 'x', itemId: 'y', delta: '.' } }), 50);
  t.after(() => clearInterval(talk));
  await assert.rejects(srv.call('slow/thing', {}, 80));
  await assert.rejects(srv.call('slow/thing', {}, 80));
  await sleep(600);
  assert.equal(f.killed.length, 0, 'still talking: busy, not stuck');
  clearInterval(talk); srv.listeners.clear(); srv.died(new Error('test over'));
});

test('codex: only its own connection failing counts, not a tool’s output that says the same', { timeout: 10000 }, async t => {
  const f = fakeCodex(t, usual());
  const srv = new CodexServer({});
  await srv.start();
  f.procs[0].stderr.emit('data', Buffer.from('WARN codex_rmcp_client::stdio_server_launcher: [figma] Failed to write to stdout: broken pipe\nERROR some_tool: Failed to write to stdout\n'));
  await sleep(50);
  assert.equal(f.killed.length, 0);
  breakPipe(f.procs[0]);
  assert.equal(f.killed.length, 1);
  srv.listeners.clear(); srv.died(new Error('test over'));
});

test('codex: a timeout says what Codex last wrote that went wrong', { timeout: 15000 }, async t => {
  const f = fakeCodex(t, (m, p) => (m.method === 'slow/thing' ? undefined : usual()(m, p)));
  const srv = new CodexServer({}); srv.probeMs = 300;
  await srv.start();
  f.procs[0].stderr.emit('data', Buffer.from('ERROR codex_core::exec: sandbox denied the write\n'));
  await assert.rejects(srv.call('slow/thing', {}, 80), /It last said: ERROR codex_core::exec: sandbox denied the write/);
  srv.listeners.clear(); srv.died(new Error('test over'));
});

test('codex: Stop that Codex doesn’t answer offers a restart, and a second Stop restarts it; a step it was in shows as stopped', { timeout: 15000 }, async t => {
  const f = fakeCodex(t, usual([{ id: 'turn-1', status: 'interrupted', items: [cmdItem()] }]));
  const srv = new CodexServer({}); srv.probeMs = 2000;
  const { chat, seen } = chatOn(t, srv);
  chat.stopWaitMs = 150;
  await openChat(chat);
  chat.send('run the tests');
  assert.ok(await until(() => chat.turnId === 'turn-1'));
  f.procs[0].say({ method: 'item/started', params: { threadId: 'th-1', item: cmdItem() } });
  await chat.interrupt();
  const offer = seen.find(e => e.kind === 'notice' && e.action === 'restart-codex');
  assert.ok(offer, 'the chat offers to restart Codex');
  assert.match(offer.text, /didn’t answer in time \(turn\/interrupt\)/);
  assert.equal(f.killed.length, 0, 'not yet');
  await chat.interrupt();
  assert.ok(f.killed.includes(f.procs[0]), 'Stop again: Codex is started afresh');
  assert.ok(await until(() => seen.some(e => e.kind === 'result')), 'the reply is closed');
  assert.equal(seen.find(e => e.kind === 'result').interrupted, true, 'as Codex recorded it: stopped');
  const step = seen.find(e => e.kind === 'tool_result' && e.toolUseId === 'it-cmd');
  assert.ok(step && step.result.isError && /whether it finished isn’t known/.test(step.result.text), 'the command it was in: stopped, not shown as a success');
  assert.ok(await until(() => chat.state === 'ready'), 'and the chat is ready for the next message');
});

test('codex: an unanswered Stop for one reply doesn’t make Stop on the next one restart Codex', { timeout: 15000 }, async t => {
  const f = fakeCodex(t, usual());
  const srv = new CodexServer({}); srv.probeMs = 2000;
  const { chat } = chatOn(t, srv);
  chat.stopWaitMs = 120;
  await openChat(chat);
  chat.send('one');
  assert.ok(await until(() => chat.turnId === 'turn-1'));
  await chat.interrupt();   // not answered
  f.procs[0].say({ method: 'turn/completed', params: { threadId: 'th-1', turn: { id: 'turn-1', status: 'completed' } } });
  assert.ok(await until(() => !chat.turnId));
  chat.send('again');
  assert.ok(await until(() => chat.turnId === 'turn-2'));
  await chat.interrupt();
  assert.equal(f.killed.length, 0, 'not restarted');
  assert.equal(f.procs[0].sent.filter(m => m.method === 'turn/interrupt').length, 2, 'Codex was asked to stop that reply');
});

test('codex: a chat closed while it catches up stays closed', { timeout: 15000 }, async t => {
  // The new app-server holds back its record of the reply until the chat has been closed.
  const f = fakeCodex(t, (m, p, n) => (n === 1 && m.method === 'thread/turns/list' ? undefined : usual()(m, p)));
  const srv = new CodexServer({});
  const { chat } = chatOn(t, srv);
  await openChat(chat);
  chat.send('run the tests');
  assert.ok(await until(() => chat.turnId === 'turn-1'));
  breakPipe(f.procs[0]);
  assert.ok(await until(() => f.procs[1] && f.procs[1].sent.some(m => m.method === 'thread/turns/list')));
  chat.stop();
  const ask = f.procs[1].sent.find(m => m.method === 'thread/turns/list');
  f.procs[1].say({ id: ask.id, result: { data: [{ id: 'turn-1', status: 'completed', items: [] }] } });
  await sleep(100);
  assert.equal(chat.state, 'ended');
});

test('codex: an app-server stopped on purpose (settings changed, account gone) ends its chats, giving back what waited', { timeout: 10000 }, async t => {
  const f = fakeCodex(t, (m, p) => (m.method === 'turn/start' ? undefined : usual()(m, p)));
  const srv = new CodexServer({});
  const { chat, seen } = chatOn(t, srv);
  await openChat(chat);
  chat.queue.push([{ type: 'text', text: 'later' }]); chat.queuedRecovery.set(chat.queue[0], { text: 'later', images: [], event: null });
  srv.stop(true);
  assert.ok(await until(() => chat.state === 'ended'), 'it ends, as before');
  assert.equal(f.procs.length, 1, 'no new app-server for it');
  assert.ok(seen.some(e => e.kind === 'unsent' && e.text === 'later'), 'what waited comes back to send again');
});

test('codex: a kept app-server’s age carries over a restart of the app', () => {
  const srv = new CodexServer({});
  const proc = new EventEmitter(); proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter(); proc.stdin = new EventEmitter();
  srv.adopt({ seq: 5, info: {}, stderr: '', startedAt: Date.now() - 30 * 3600e3 }, proc);
  assert.ok(Date.now() - srv.startedAt > 24 * 3600e3);
  srv.listeners.clear(); srv.proc = null;
});

test('codex: a chat’s history whose answer breaks Codex’s connection asks for fewer turns on the fresh one, and that chat remembers', { timeout: 20000 }, async t => {
  // Seen on Windows with chats full of pictures: writing twelve turns broke Codex's stdout every time that chat was opened.
  const turns = [{ id: 'turn-1', status: 'completed', items: [{ id: 'u1', type: 'userMessage', content: [{ type: 'text', text: 'draw a ship' }] }, { id: 'a1', type: 'agentMessage', text: 'Here it is.' }] }];
  const f = fakeCodex(t, (m, p) => {
    if (m.method === 'thread/turns/list' && m.params.limit > 3) { breakPipe(p); return undefined; }
    return usual(turns)(m, p);
  });
  const { createCodex } = require('../lib/codex');
  const codex = createCodex({ getConfig: () => ({ prefs: { cleanEnv: false }, codex: { enabled: true } }), chats: {}, usage: {} });
  t.after(() => { try { codex.dispose(); } catch { /* gone */ } });
  const h = await codex.history('th-1');
  assert.ok(h.items.some(it => it.kind === 'assistant' && it.blocks.some(b => /Here it is/.test(b.text || ''))), 'the history comes back');
  const limits = () => f.procs.flatMap(p => p.sent.filter(m => m.method === 'thread/turns/list').map(m => m.params.limit));
  assert.deepEqual(limits(), [12, 3], 'twelve broke it; three, on the fresh one, worked');
  assert.equal(f.procs.length, 2, 'started afresh once');
  await codex.history('th-1');
  assert.deepEqual(limits(), [12, 3, 3], 'opening it again asks for three straight away');
  assert.equal(f.procs.length, 2, 'and breaks nothing');
});

test('codex: an app-server stopped for good while the old one is still going away isn’t started again', { timeout: 10000 }, async t => {
  // Its chat is waiting to open its conversation on the fresh one when the account is removed (or set up afresh).
  const f = fakeCodex(t, usual(), { exitMs: 400 });
  const srv = new CodexServer({});
  const { chat } = chatOn(t, srv);
  await openChat(chat);
  breakPipe(f.procs[0]);
  assert.ok(await until(() => chat.reopening && !srv.proc), 'the chat waits for the fresh one');
  srv.stop(true);
  await sleep(900);
  assert.equal(f.procs.length, 1, 'no new app-server, untracked, after it was stopped');
  assert.ok(await until(() => chat.state === 'ended'), 'its chat ends, as when it’s stopped while running');
});

test('codex: a review whose app-server is stopped for good doesn’t start another one to tidy up', { timeout: 10000 }, async t => {
  const f = fakeCodex(t, usual());
  const { createCodex } = require('../lib/codex');
  const codex = createCodex({ getConfig: () => ({ prefs: { cleanEnv: false }, codex: { enabled: true } }), chats: {}, usage: {} });
  t.after(() => { try { codex.dispose(); } catch { /* gone */ } });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-cxr-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const review = codex.review({ cwd, target: { type: 'uncommittedChanges' } });
  review.catch(() => {});
  assert.ok(await until(() => f.procs[0] && f.procs[0].sent.some(m => m.method === 'review/start')), 'the review started');
  codex.dispose();
  await assert.rejects(review);
  await sleep(300);
  assert.equal(f.procs.length, 1, 'nothing started afresh for it');
});

test('codex: a message sent while a chat checks what reached Codex waits, and doesn’t hide one that never got there', { timeout: 15000 }, async t => {
  // The first app-server takes turn/start but never answers; on the fresh one, the check (thread/turns/list) is answered
  // only when the test says, listing a turn for the new message if Codex was sent it meanwhile.
  let listAsk = null;
  const f = fakeCodex(t, (m, p, n) => {
    if (n === 0 && m.method === 'turn/start') return undefined;
    if (n === 1 && m.method === 'thread/turns/list') { listAsk = m; return undefined; }
    return usual()(m, p);
  });
  const srv = new CodexServer({});
  const { chat, seen } = chatOn(t, srv);
  await openChat(chat);
  chat.send('deploy it');
  assert.ok(await until(() => f.procs[0].sent.some(m => m.method === 'turn/start')));
  breakPipe(f.procs[0]);
  assert.ok(await until(() => listAsk), 'the fresh one is asked what reached Codex');
  chat.send('and the docs');
  await sleep(150);
  const second = f.procs[1].sent.filter(m => m.method === 'turn/start');
  f.procs[1].say({ id: listAsk.id, result: { data: second.length ? [{ id: 'turn-1', startedAt: Math.floor(Date.now() / 1000), status: 'inProgress', items: [{ id: 'u2', type: 'userMessage', content: [{ type: 'text', text: 'and the docs' }] }] }] : [], nextCursor: null } });
  assert.equal(second.length, 0, 'the new message waited for the check');
  assert.ok(await until(() => seen.some(e => e.kind === 'unsent' && /deploy it/.test(e.text))), 'the one that never reached Codex comes back to send again');
  assert.ok(await until(() => f.procs[1].sent.some(m => m.method === 'turn/start' && m.params.input.some(i => /and the docs/.test(i.text || '')))), 'then the new one goes');
});
