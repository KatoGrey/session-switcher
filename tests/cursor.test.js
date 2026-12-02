'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createCursor } = require('../lib/cursor');
const { createChatManager } = require('../lib/chat');
const rules = require('../lib/rules');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switcher-cursor-test-'));
  const cfg = { cursor: { enabled: true } }, chats = createChatManager(), kids = new Set();
  const run = (args, cwd) => { const c = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'cursor-agent.js'), ...args], { cwd, windowsHide: true }); kids.add(c); c.once('exit', () => kids.delete(c)); return c; };
  const manager = () => createCursor({ getConfig: () => cfg, dataDir: dir, chats, spawn: run });
  // A stand-in still running in the folder keeps Windows from removing it (a slow runner's are slow to go): each one
  // is asked to stop and waited for (5 s at most), then the folder goes.
  t.after(async () => {
    chats.stopAll();
    await Promise.all([...kids].map(c => new Promise(done => { if (c.exitCode !== null || c.signalCode) return done(); const timer = setTimeout(done, 5000); c.once('exit', () => { clearTimeout(timer); done(); }); try { c.kill(); } catch { clearTimeout(timer); done(); } })));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  return { dir, cfg, chats, manager };
}
const delay = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn) {
  for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await delay(25); }
  assert.fail('Timed out waiting for Cursor');
}
test('Cursor authenticates, routes an approval by its offered ID, and resumes durable tool history', async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager();
  assert.equal((await cursor.refreshAccount()).email, 'fixture@example.test');
  assert.deepEqual((await cursor.refreshModels()).map(m => m.value), ['auto', 'fixture']);
  const chat = await cursor.open({ cfg, cwd: dir });
  const done = chat.turnDone();
  chat.send('approve');
  const id = await waitFor(() => [...chat.pending.keys()][0]);
  assert.throws(() => chat.answer(id, { decision: 'always' }), /did not offer/);
  chat.answer(id, { decision: 'allow' });
  assert.throws(() => chat.answer(id, { decision: 'deny' }), /Already answered/);
  assert.equal((await done).ok, true);
  const saved = cursor.history(chat.sessionId).items;
  assert.equal(saved[1].blocks[0].result.text, 'done');
  assert.equal(saved.at(-1).blocks[0].text, 'unique-allow');
  await chat.stop();
  const reopened = manager();
  const next = await reopened.open({ cfg, cwd: dir, sessionId: chat.sessionId, mode: 'ask', model: 'fixture' });
  const reply = next.turnDone();
  next.send('follow-up', [{ mediaType: 'image/png', data: 'AA==' }]);
  const second = await reply;
  assert.equal(second.ok, true, JSON.stringify(second));
  const text = reopened.history(chat.sessionId).items.flatMap(i => i.blocks || []).map(b => b.text).filter(Boolean);
  assert.deepEqual(text, ['unique-allow', 'image/png follow-up']);
  await waitFor(() => next.models.some(m => m.value === 'fixture'));
  assert.equal(reopened.list()[0].accountId, 'cursor');
  assert.equal(reopened.list()[0].remoteId, undefined);
  await assert.rejects(reopened.open({ cfg, cwd: dir, sessionId: chat.sessionId, accountId: 'cursor-other' }), /original Cursor account/);
  await next.stop();
});
test('Cursor restores unsent messages on cancellation and can continue after a child exits', async t => {
  const { cfg, dir, manager } = setup(t), c = await manager().open({ cfg, cwd: dir });
  const waiting = c.turnDone();
  c.send('wait'); await waitFor(() => c.record.remoteId);
  c.send('queued'); c.interrupt();
  assert.equal((await waiting).interrupted, true);
  assert.ok(c.buffer.some(e => e.kind === 'unsent' && e.text === 'queued'));
  const fail = c.turnDone(); c.send('fail'); assert.equal((await fail).ok, false);
  const recover = c.turnDone(); c.send('back'); assert.equal((await recover).ok, true);
  await c.stop();
});
test('Cursor maps question and plan decisions', async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager();
  const chat = await cursor.open({ cfg, cwd: dir });
  const id = chat.sessionId;
  for (const [prompt, decision, expected] of [
    ['question', { decision: 'allow', answers: { 'Pick a mode': 'Read only' } }, { outcome: 'answered', answers: [{ questionId: 'mode', selectedOptionIds: ['ask'] }] }],
    ['plan', { decision: 'deny', message: 'Revise it' }, { outcome: 'rejected', reason: 'Revise it' }],
  ]) {
    const done = chat.turnDone();
    chat.send(prompt);
    const request = await waitFor(() => [...chat.pending.keys()][0]);
    chat.answer(request, decision);
    assert.equal((await done).ok, true);
    assert.deepEqual(JSON.parse(cursor.history(id).items.at(-1).blocks[0].text), expected);
  }
  await chat.stop();
});
test('Cursor named profiles verify their own key and refuse a conversation after its identity changes', async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager();
  cfg.cursor.accounts = [{ id: 'cursor-fixture', name: 'Fixture' }];
  const env = 'SWITCHER_CURSOR_FIXTURE_KEY', previous = process.env[env];
  t.after(() => { if (previous === undefined) delete process.env[env]; else process.env[env] = previous; });
  delete process.env[env];
  assert.equal((await cursor.refreshAccount('cursor-fixture')).signedIn, false);
  process.env[env] = 'fixture-token';
  let identity = 'owner-one';
  t.mock.method(global, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.cursor.com/v1/me');
    assert.equal(init.headers.Authorization, 'Bearer fixture-token');
    return { ok: true, json: async () => ({ userId: identity, userEmail: 'fixture@example.test' }) };
  });
  assert.equal((await cursor.refreshAccount('cursor-fixture')).signedIn, true);
  const chat = await cursor.open({ cfg, cwd: dir, accountId: 'cursor-fixture' });
  const first = chat.turnDone(); chat.send('with the original account'); assert.equal((await first).ok, true);
  assert.equal(require('../lib/system').agentEnv()[env], undefined);
  assert.ok(!JSON.stringify(cursor.publicState()).includes('fixture-token'));
  await cursor.refreshAccount('cursor-fixture');   // (joins the check made as the reply ended)
  identity = 'owner-two';
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + 31000);   // the last check is too old to reuse
  const changed = chat.turnDone(); chat.send('draft for the original account'); assert.equal((await changed).ok, false);
  assert.ok(chat.buffer.some(e => e.kind === 'unsent' && e.text === 'draft for the original account'));
  await chat.stop();
  await assert.rejects(cursor.open({ cfg, cwd: dir, sessionId: chat.sessionId }), /account that owns/);
});
test('Cursor history pages retain attachments and tool results, and search indexes only conversation text', async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager(), chat = await cursor.open({ cfg, cwd: dir });
  const img = { src: 'data:image/png;base64,AA==' };
  for (let i = 0; i < 62; i++) cursor.append(chat.record, { kind: 'user', at: new Date().toISOString(), text: 'message ' + i, images: [img] });
  cursor.append(chat.record, { kind: 'assistant', blocks: [{ type: 'tool', id: 't' }], at: new Date().toISOString() });
  cursor.append(chat.record, { kind: 'tool_result', toolUseId: 't', result: { text: 'private tool output' }, at: new Date().toISOString() });
  const latest = await cursor.page(chat.sessionId);
  assert.equal(latest.items.length, 60);
  assert.deepEqual(latest.items[0].images, [img]);
  assert.equal(latest.items.at(-1).blocks[0].result.text, 'private tool output');
  const previous = await cursor.page(chat.sessionId, null, latest.cursor);
  assert.deepEqual(previous.items.map(i => i.text), ['message 0', 'message 1', 'message 2']);
  const index = require('../lib/agent-index').createAgentIndex({ dataDir: dir, getRoots: () => ({}) });
  try {
    index.request(cursor.list());
    const words = await waitFor(() => index.textOf(chat.sessionId));
    assert.ok(words.full.includes('message 40'));
    assert.ok(!words.full.includes('private tool output') && !words.full.includes('base64'));
  } finally { index.stop(); await chat.stop(); }
});
test('disabling Cursor protects the next message on an already connected chat', async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager();
  const chat = await cursor.open({ cfg, cwd: dir });
  try {
    const first = chat.turnDone(); chat.send('before'); assert.equal((await first).ok, true);
    cfg.cursor.enabled = false;
    const second = chat.turnDone(); chat.send('keep my draft'); assert.equal((await second).ok, false);
    assert.ok(chat.buffer.some(e => e.kind === 'unsent' && e.text === 'keep my draft'));
    assert.deepEqual(cursor.history(chat.sessionId).items.filter(x => x.kind === 'user').map(x => x.text), ['before']);
    cfg.cursor.enabled = true;
    const resumed = chat.turnDone(); chat.send('after'); assert.equal((await resumed).ok, true);
  } finally { await chat.stop(); }
});
test('Cursor tool configuration copies preserve transport and flag settings needing manual setup', () => {
  assert.equal(rules.forClaude({ type: 'sse', url: 'https://fixture.test/events' }).value.type, 'sse');
  assert.ok(rules.forCodex({ command: 'test', envFile: '.env' }).why);
  assert.ok(rules.forGemini({ url: 'https://fixture.test', auth: { CLIENT_ID: 'fixture' } }, 'demo').why);
});
test('queued Cursor tasks wait for the selected profile and reject an unknown profile', () => {
  const tasks = require('../lib/tasks');
  const ctx = { accounts: [], usage: {}, cursor: [{ id: 'cursor', usable: true }, { id: 'cursor-work', usable: false }], projectAt: () => ({ cwd: '/project', exists: true }) };
  const input = { cwd: '/project', prompt: 'prompt', provider: 'cursor', accountId: 'cursor-work' };
  assert.throws(() => tasks.validTask({ ...input, accountId: 'cursor-missing' }, ctx), /Cursor account/);
  assert.deepEqual(tasks.readyAccount({ ...input, state: 'queued' }, ctx), { account: null, why: 'account' });
  ctx.cursor[1].usable = true;
  assert.equal(tasks.readyAccount({ ...input, state: 'queued' }, ctx).account.id, 'cursor-work');
});
test('a failed transcript write finishes the turn, reports the error and permits the next message', { timeout: 15000 }, async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager(), chat = await cursor.open({ cfg, cwd: dir });
  const append = cursor.append;
  try {
    t.mock.method(cursor, 'append', (r, e) => { if (e.kind === 'assistant') throw new Error('fixture disk full'); return append(r, e); });
    const done = chat.turnDone(); chat.send('first message');
    const result = await done;
    assert.equal(result.ok, false); assert.match(result.errors.join(' '), /fixture disk full/);
    assert.equal(chat.state, 'ready');
    cursor.append.mock.restore();
    const next = chat.turnDone(); chat.send('next message'); assert.equal((await next).ok, true);
  } finally { await chat.stop(); }
});
test('Cursor MCP preserves other settings and secrets, respects the project override, and rejects damaged config', t => {
  const { dir } = setup(t);
  const project = path.join(dir, 'project'), file = path.join(dir, '.cursor', 'mcp.json');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{"custom":"preserved"}');
  rules.addCursorServer(dir, 'work', { url: 'https://tools.example.test/private?token=private', headers: { Authorization: 'private' } });
  const listed = rules.merged([], [], [], rules.cursorServers(dir, project));
  assert.equal(listed[0].cursor.url, 'https://tools.example.test');
  assert.ok(!JSON.stringify(listed).includes('private'));
  assert.equal(JSON.parse(fs.readFileSync(file)).custom, 'preserved');
  assert.throws(() => rules.addCursorServer(dir, 'work', {}));
  rules.addCursorServer(project, 'work', { command: 'node', args: ['local'] });
  assert.equal(rules.cursorServers(dir, project)[0].scope, 'project');
  fs.writeFileSync(file, '{bad');
  assert.throws(() => rules.addCursorServer(dir, 'another', { command: 'node' }));
  assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
});
test('Cursor file work keeps the paths that arrive after a tool is announced', async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager();
  const chat = await cursor.open({ cfg, cwd: dir });
  const done = chat.turnDone();
  chat.send('files');
  const id = await waitFor(() => [...chat.pending.keys()][0]);
  const ask = chat.pending.get(id).event;
  assert.equal(ask.toolName, 'Delete', 'a delete is never shown as an edit');
  assert.ok(ask.view.summary.endsWith('gone.txt'), 'the approval names the file');
  chat.answer(id, { decision: 'allow' });
  assert.equal((await done).ok, true);
  const at = p => path.join(dir, p);
  const tools = cursor.history(chat.sessionId).items.flatMap(i => i.blocks || []).filter(b => b.type === 'tool');
  assert.deepEqual(tools.map(b => [b.name, path.basename(b.summary)]), [['Read', 'read.txt'], ['Edit', 'made.txt'], ['Edit', 'gone.txt']]);
  assert.deepEqual(chat.ownPaths(new Date(0).toISOString()).map(p => path.basename(p)), ['made.txt', 'gone.txt'], 'Undo owns what it changed, never what it only read');
  assert.deepEqual([...require('../lib/duo').entries(cursor.history(chat.sessionId).items, 'cursor').at(-1).files].map(p => path.basename(p)), ['made.txt', 'gone.txt']);
  assert.equal(tools[0].result.text, 'read me');
  // The same file, whichever way its folder is written (a Mac's /var is /private/var; Windows may give a short name).
  const real = p => path.join(fs.realpathSync.native(path.dirname(p)), path.basename(p)).toLowerCase();
  assert.equal(real(tools[1].meta.path), real(at('made.txt')));
  await chat.stop();
});
test('a Cursor command is shown whole before it is allowed, and a failing one is marked', async t => {
  const { dir, cfg, manager } = setup(t), cursor = manager();
  const chat = await cursor.open({ cfg, cwd: dir });
  const done = chat.turnDone();
  chat.send('command');
  const id = await waitFor(() => [...chat.pending.keys()][0]);
  const ask = chat.pending.get(id).event;
  assert.equal(ask.toolName, 'Bash');
  assert.equal(ask.view.detailKind, 'command');
  assert.ok(ask.view.detail.length > 300 && ask.view.detail.endsWith('&& echo tail'), 'nothing at the end is hidden');
  assert.equal(ask.reason, 'Not in allowlist: node');
  chat.answer(id, { decision: 'allow' });
  await done;
  const tool = cursor.history(chat.sessionId).items.flatMap(i => i.blocks || []).find(b => b.type === 'tool');
  assert.equal(tool.detailKind, 'command');
  assert.equal(tool.result.isError, true);
  assert.equal(tool.result.text, 'failed here');
  await chat.stop();
});
function spied(dir, cfg, chats) {
  const calls = [];
  const cursor = createCursor({ getConfig: () => cfg, dataDir: dir, chats, spawn: (args, cwd) => { calls.push(args); return spawn(process.execPath, [path.join(__dirname, 'fixtures', 'cursor-agent.js'), ...args], { cwd, windowsHide: true }); } });
  return { calls, cursor, starts: () => calls.filter(a => a.includes('acp')), checks: () => calls.filter(a => a.includes('status')).length };
}
test('new Cursor chats follow Skip all checks, and a choice in Setup wins', () => {
  const { defaultMode } = require('../lib/cursor');
  assert.equal(defaultMode({ claudeMode: 'bypassPermissions' }), 'full');
  assert.equal(defaultMode({ claudeMode: 'auto' }), 'agent');
  assert.equal(defaultMode(undefined), 'agent');
  assert.equal(defaultMode({ claudeMode: 'auto', cursorMode: 'full' }), 'full');
  assert.equal(defaultMode({ claudeMode: 'bypassPermissions', cursorMode: 'agent' }), 'agent');
  assert.equal(defaultMode({ claudeMode: 'auto', cursorMode: 'nonsense' }), 'agent');
});
test('Full access never asks, and switching it off brings the questions back', async t => {
  const { dir, cfg, chats } = setup(t);
  cfg.prefs = { claudeMode: 'bypassPermissions' };
  const { cursor, starts } = spied(dir, cfg, chats);
  const chat = await cursor.open({ cfg, cwd: dir });
  assert.equal(chat.permissionMode, 'full');
  const free = chat.turnDone();
  chat.send('approve');
  assert.equal((await free).ok, true);
  assert.ok(!chat.buffer.some(e => e.kind === 'permission'), 'no card, even if Cursor still asks');
  assert.ok(starts()[0].includes('--force') && !starts()[0].includes('--mode'));

  chat.setMode('agent');
  const asks = chat.turnDone();
  chat.send('approve');
  const id = await waitFor(() => [...chat.pending.keys()][0]);
  assert.equal(starts().length, 2, 'restarted for the new setting');
  assert.ok(!starts()[1].includes('--force'));
  chat.setMode('full');
  assert.equal((await asks).ok, true, 'switching it on answers what was waiting');
  assert.ok(chat.buffer.some(e => e.kind === 'permission_done' && e.requestId === id && e.decision === 'allow'));

  chat.setMode('ask');
  const read = chat.turnDone();
  chat.send('hello');
  assert.equal((await read).ok, true);
  assert.deepEqual([starts()[2].includes('--force'), starts()[2].includes('ask')], [false, true], 'Ask is never forced');
  await chat.stop();
});
test('Full access still asks you its questions, and says when a change waits for the next message', async t => {
  const { dir, cfg, chats } = setup(t);
  const { cursor } = spied(dir, cfg, chats);
  const chat = await cursor.open({ cfg, cwd: dir, mode: 'full' });
  const done = chat.turnDone();
  chat.send('question');
  const id = await waitFor(() => [...chat.pending.keys()][0]);
  chat.setMode('agent');
  assert.ok(chat.buffer.some(e => /started with Full access/.test(e.text || '')), 'it says this reply keeps it');
  chat.answer(id, { decision: 'allow', answers: { 'Pick a mode': 'Read only' } });
  assert.equal((await done).ok, true);
  await chat.stop();
});
test('a sign-in check that passed covers the next 30 seconds, and a failed one is never reused', async t => {
  const { dir, cfg, chats } = setup(t);
  const { cursor, checks } = spied(dir, cfg, chats);
  const chat = await cursor.open({ cfg, cwd: dir });
  assert.equal(checks(), 1);
  // Counted as each message goes out, however slow this machine is just then.
  const atSend = [], record = chat.recordEvent.bind(chat);
  chat.recordEvent = ev => { if (ev.kind === 'user') atSend.push(checks()); record(ev); };
  for (const text of ['one', 'two', 'three']) {
    const checkedAt = cursor.publicAccount('cursor').checkedAt, done = chat.turnDone();
    chat.send(text);
    assert.equal((await done).ok, true);
    // The check made as the reply ended, which nothing waited for.
    for (const until = Date.now() + 60000; cursor.publicAccount('cursor').checkedAt === checkedAt && Date.now() < until;) await delay(25);
  }
  assert.deepEqual(atSend, [1, 2, 3], 'no message waited for a check of its own');
  const real = Date.now, later = real() + 31000;
  t.mock.method(Date, 'now', () => later);
  await cursor.ready();
  assert.equal(checks(), 5, 'the open, one after each reply, and one once 30 seconds have passed');
  Date.now.mock.restore();
  await chat.stop();

  let signedIn = false;
  const other = createCursor({ getConfig: () => cfg, dataDir: dir, chats: createChatManager(), spawn: (args, cwd) => spawn(process.execPath, ['-e', 'console.log(JSON.stringify({ isAuthenticated: ' + signedIn + ', userInfo: { userId: 42 } }))'], { cwd, windowsHide: true }) });
  await assert.rejects(other.ready(), /Sign in/);
  signedIn = true;
  assert.equal((await other.ready()).signedIn, true, 'signing in works at once');
});
test('the model list marks Cursor\'s own default however the CLI words it', () => {
  const { parseModels } = require('../lib/cursor');
  const list = parseModels('Available models\n\nauto - Auto (current, default)\ngpt-5.3-codex-low - Codex 5.3 Low\nopus-thinking - Opus (Thinking)\nsonnet - Sonnet (current)\n');
  assert.deepEqual(list.map(m => [m.value, m.label, m.isDefault]), [['auto', 'Auto', true], ['gpt-5.3-codex-low', 'Codex 5.3 Low', false], ['opus-thinking', 'Opus (Thinking)', false], ['sonnet', 'Sonnet', false]]);
});
test('a Cursor subagent runs headless in the chat\'s folder without stopping at workspace trust', t => {
  const { dir } = setup(t);
  const sub = require('../lib/subagents');
  const stub = path.join(dir, 'stub-cursor.js');
  fs.writeFileSync(stub, "exports.spawnAgent = null; exports.run = async (spawn, args, cwd, account, timeout, input) => ({ code: 0, out: JSON.stringify({ args, account, input }), err: '' });\n");
  const files = sub.pluginFiles({ defaults: {}, roster: [{ name: 'cu', engine: 'cursor', description: 'x', model: 'auto', effort: '', tools: 'read', prompt: 'Be brief.' }] }, { cursor: { module: stub } }, dir.replace(/\\/g, '/'));
  const plugin = path.join(dir, 'plugin');
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(plugin, name)), { recursive: true }); fs.writeFileSync(path.join(plugin, name), text); }
  fs.writeFileSync(path.join(dir, 'task.txt'), 'Look at the code.');
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(plugin, 'relay.js'), 'cu', path.join(dir, 'task.txt')], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout);
  assert.ok(got.args.includes('--print') && got.args.includes('--trust'));
  assert.ok(got.args.includes('--force'), 'nobody is there to approve its commands and searches');
  assert.deepEqual(got.args.slice(got.args.indexOf('--mode'), got.args.indexOf('--mode') + 2), ['--mode', 'ask']);
  assert.equal(got.account, 'cursor');
  assert.equal(got.input, 'Be brief.\n\nLook at the code.');
});
