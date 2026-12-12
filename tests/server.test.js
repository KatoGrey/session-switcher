// The server itself, started on a free port with a throwaway data folder (your own app is never touched).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const APP = path.join(__dirname, '..');
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

// home: a throwaway home folder, for tests that write where Claude Code and Codex keep their own files.
async function startServer(dataDir, { home = null, preload = null } = {}) {
  const port = await freePort();
  const homeEnv = home ? { HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'), CLAUDE_CONFIG_DIR: '' } : {};
  const proc = spawn(process.execPath, [...(preload ? ['--require', preload] : []), 'server.js'], {
    cwd: APP, stdio: 'ignore',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SWITCHER_/.test(k))), ...homeEnv, SWITCHER_PORT: String(port), SWITCHER_DATA_DIR: dataDir, SWITCHER_NO_BROWSER: '1', SWITCHER_DRY_RUN: '1' },
  });
  const base = `http://127.0.0.1:${port}`;
  let html = null;
  for (let i = 0; i < 100 && !html; i++) { try { html = await (await fetch(`${base}/`)).text(); } catch { await new Promise(r => setTimeout(r, 150)); } }
  if (!html) { proc.kill(); throw new Error('The server didn’t start.'); }
  const token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
  const call = async (p, body) => {
    const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const stop = async () => { await call('/api/quit', {}).catch(() => {}); await new Promise(r => { proc.on('exit', r); setTimeout(() => { proc.kill(); r(); }, 3000); }); };
  return { call, stop, base, token };
}

test('Focus changes in Lite reach connected full-app windows and reconnecting clients', { timeout: 20000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-focus-stream-'));
  const s = await startServer(dir, { home: dir });
  const stopReading = new AbortController();
  t.after(async () => { stopReading.abort(); await s.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  async function stream() {
    const res = await fetch(`${s.base}/api/events?token=${s.token}`, { signal: stopReading.signal });
    assert.equal(res.status, 200);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    return async () => {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end < 0) {
          const { value, done } = await reader.read();
          if (done) throw new Error('Event stream closed');
          buffer += value; continue;
        }
        const event = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (event.startsWith('event: chat-focus\n')) return JSON.parse(event.split('\ndata: ')[1]);
      }
    };
  }
  const next = await stream();
  assert.deepEqual((await next()).ids, []);
  const id = 'test-chat';
  const write = await s.call('/api/lite/chats', { ids: [id], patch: { focus: true } });
  assert.equal(write.status, 200);
  assert.deepEqual(write.json.chatFocus.ids, [id]);
  assert.deepEqual(await next(), write.json.chatFocus);
  assert.deepEqual((await s.call('/api/state')).json.chatFocus, write.json.chatFocus);
  const reconnected = await stream();
  assert.deepEqual(await reconnected(), write.json.chatFocus);
  await s.call('/api/lite/chats', { ids: [id], patch: { focus: false } });
  assert.deepEqual((await reconnected()).ids, []);
});

test('a home folder written with a Windows short name doesn’t bring the server down', { skip: process.platform !== 'win32' }, async t => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const long = path.join(dir, 'a home with a long name'), dataDir = path.join(dir, 'data'), projects = path.join(long, '.claude', 'projects', 'work');
  fs.mkdirSync(projects, { recursive: true }); fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dir, 'no-claude-here') }));
  const short = require('child_process').execFileSync('cmd', ['/d', '/s', '/c', `for %I in ("${long}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true, windowsHide: true }).trim();
  if (!short || short.toLowerCase() === long.toLowerCase()) { t.skip('this drive has no short names'); return; }
  const s = await startServer(dataDir, { home: short });
  try {
    fs.writeFileSync(path.join(projects, 'aaaaaaaa-1111-4222-8333-444444444445.jsonl'), `${JSON.stringify({ type: 'user', cwd: dir, timestamp: new Date().toISOString(), message: { content: 'A new chat' } })}\n`);
    await new Promise(r => setTimeout(r, 1500));
    assert.equal((await s.call('/api/state')).status, 200);
  } finally { await s.stop(); }
});

test('reopen: last time’s open chats are offered once, and set aside when answered', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  fs.writeFileSync(path.join(dataDir, 'open-chats.json'), JSON.stringify({ at: Date.now(), chats: [
    { sessionId: '00000000-1111-4222-8333-444444444444', provider: 'claude', accountId: 'main', accountName: 'Main', cwd: 'C:\\Nowhere', title: 'A chat that’s gone', folder: 'Nowhere' },
  ] }));
  const s = await startServer(dataDir);
  try {
    const st = await s.call('/api/state');
    assert.equal(st.status, 200);
    assert.deepEqual(st.json.reopen.map(c => c.title), ['A chat that’s gone']);
    assert.ok(fs.existsSync(path.join(dataDir, 'reopen.json')) && !fs.existsSync(path.join(dataDir, 'open-chats.json')), 'set aside at start');
    const r = await s.call('/api/reopen', { action: 'reopen' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.reopened, []);
    assert.equal(r.json.failed.length, 1, 'a chat that can’t be found is reported, not thrown');
    assert.equal(r.json.failed[0].title, 'A chat that’s gone');
    assert.deepEqual((await s.call('/api/state')).json.reopen, [], 'offered once');
  } finally { await s.stop(); }
});

test('reopen: “Not now” sets them aside without opening anything', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  fs.writeFileSync(path.join(dataDir, 'open-chats.json'), JSON.stringify({ at: Date.now(), chats: [{ sessionId: '00000000-1111-4222-8333-555555555555', provider: 'claude', accountId: 'main', title: 'Later' }] }));
  const s = await startServer(dataDir);
  try {
    assert.equal((await s.call('/api/state')).json.reopen.length, 1);
    const r = await s.call('/api/reopen', { action: 'dismiss' });
    assert.deepEqual(r.json, { reopened: [], failed: [] });
    assert.deepEqual((await s.call('/api/state')).json.reopen, []);
  } finally { await s.stop(); }
});

test('reopen: restarting with no open chats preserves older offers instead of starting them', async () => {
  for (const emptySavedList of [false, true]) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-restart-empty-'));
    const home = path.join(dataDir, 'home'); fs.mkdirSync(home);
    const old = { sessionId: '00000000-1111-4222-8333-555555555555', provider: 'claude', accountId: 'main', title: 'An older offer' };
    fs.writeFileSync(path.join(dataDir, 'reopen.json'), JSON.stringify({ at: Date.now() - 3600000, chats: [old] }));
    fs.writeFileSync(path.join(dataDir, 'restart.json'), JSON.stringify({ at: Date.now() }));
    if (emptySavedList) fs.writeFileSync(path.join(dataDir, 'open-chats.json'), JSON.stringify({ at: Date.now(), chats: [] }));
    const s = await startServer(dataDir, { home });
    try {
      const state = await s.call('/api/state');
      assert.deepEqual(state.json.reopen.map(c => c.title), ['An older offer'], emptySavedList ? 'an explicitly empty open list stays empty' : 'a missing open list does not imply reopening every offer');
      assert.equal(Object.keys((await s.call('/api/chat/live')).json.live).length, 0);
    } finally { await s.stop(); }
  }
});

test('reopen: after an update, the open chats come back by themselves even when the installer took minutes', async () => {
  for (const forUpdate of [true, false]) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-update-reopen-'));
    const home = path.join(dataDir, 'home'); fs.mkdirSync(home);
    // (no Claude Code to start: reopening it fails quietly, which doesn't matter here)
    fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dataDir, 'no-claude-here') }));
    fs.writeFileSync(path.join(dataDir, 'open-chats.json'), JSON.stringify({ at: Date.now(), chats: [{ sessionId: '00000000-1111-4222-8333-555555555555', provider: 'claude', accountId: 'main', title: 'Open before the update' }] }));
    fs.writeFileSync(path.join(dataDir, 'restart.json'), JSON.stringify({ at: Date.now() - 5 * 60000, forUpdate }));
    const s = await startServer(dataDir, { home });
    try {
      const offered = (await s.call('/api/state')).json.reopen.map(c => c.title);
      if (forUpdate) assert.deepEqual(offered, [], 'an update five minutes ago: reopened, not offered');
      else assert.deepEqual(offered, ['Open before the update'], 'a restart five minutes ago is too old: offered instead');
    } finally { await s.stop(); }
  }
});

test('pr watch: the first look says nothing, the next says what changed, kept for the welcome-back card; off in Setup, nothing', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-prwatch-'));
  const home = path.join(dataDir, 'home'); fs.mkdirSync(home);
  fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dataDir, 'no-claude-here') }));
  const pr = extra => ({ repo: 'o/r', number: 7, title: 'Faster lists', url: 'https://github.com/o/r/pull/7', mine: true, roles: ['authored'], state: 'OPEN', reviews: [], open: 0, checks: { failed: [], pending: 1, passed: 3 }, ...extra });
  const s = await startServer(dataDir, { home });
  try {
    const since = Date.now() - 1000;
    assert.deepEqual((await s.call('/api/prs/watch', { prs: [pr()] })).json.events, [], 'the first look only remembers');
    const second = (await s.call('/api/prs/watch', { prs: [pr({ checks: { failed: [{ name: 'Lint' }], pending: 0, passed: 3 } })] })).json.events;
    assert.deepEqual(second.map(e => e.kind), ['checks-failed']);
    assert.equal(second[0].title, 'Checks failed on #7');
    const away = (await s.call(`/api/away?since=${since}`)).json;
    assert.deepEqual(away.prs.map(e => [e.kind, e.action]), [['checks-failed', 'See what failed']], 'the welcome-back card has it, with its button');
    assert.deepEqual((await s.call('/api/prs/watch', { login: 'another-user', prs: [pr({ reviewDecision: 'APPROVED' })] })).json.events, [], 'a different account starts with its own baseline');
    assert.deepEqual((await s.call(`/api/away?since=${since}`)).json.prs, [], 'the account does not inherit alerts from the previous snapshot');
    const third = (await s.call('/api/prs/watch', { login: 'Another-User', prs: [pr({ reviewDecision: 'CHANGES_REQUESTED' })] })).json.events;
    assert.deepEqual(third.map(e => e.kind), ['changes'], 'capitalization does not change accounts');
    await s.call('/api/prefs', { prNotices: false });
    assert.deepEqual((await s.call('/api/prs/watch', { prs: [pr({ reviewDecision: 'APPROVED' })] })).json.events, [], 'turned off in Setup: nothing');
  } finally { await s.stop(); }
});

test('drafts: the list says which chats have an unsent message and since when, never its words', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-drafts-'));
  const home = path.join(dataDir, 'home'); fs.mkdirSync(home);
  fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dataDir, 'no-claude-here') }));
  const s = await startServer(dataDir, { home });
  try {
    const id = '00000000-1111-4222-8333-555555555555';
    assert.deepEqual((await s.call('/api/drafts')).json, { drafts: [] });
    await s.call('/api/draft', { id, text: 'A secret half-written message', at: 1000 });
    const listed = (await s.call('/api/drafts')).json;
    assert.deepEqual(listed, { drafts: [{ id, at: 1000 }] });
    assert.ok(!JSON.stringify(listed).includes('secret'), 'the words stay out of the list');
    await s.call('/api/draft', { id, text: '   ', at: 2000 });
    assert.deepEqual((await s.call('/api/drafts')).json, { drafts: [] }, 'sent (or emptied): gone from the list');
  } finally { await s.stop(); }
});

test('Codex routing: default new chats, queued tasks and sign-in actions use the active account', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-codex-routing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work'), projects = path.join(home, '.claude', 'projects', 'work');
  fs.mkdirSync(projects, { recursive: true }); fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(projects, 'aaaaaaaa-1111-4222-8333-444444444444.jsonl'), JSON.stringify({ type: 'user', cwd, timestamp: new Date().toISOString(), message: { content: 'A routing test project' } }) + '\n');
  // (no Claude Code to start: its sign-in check, writing in the pretend home, could still be going as the folder's removed)
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dir, 'no-claude-here'), codexActive: 'codex-second', codexAccounts: [{ id: 'codex-second', name: 'Second' }] }));
  const calls = path.join(dir, 'calls.jsonl'), preload = path.join(dir, 'fake-codex.cjs');
  fs.writeFileSync(preload, `
const fs = require('fs'), cx = require(${JSON.stringify(path.join(APP, 'lib/codex.js'))});
const { LiveChat } = require(${JSON.stringify(path.join(APP, 'lib/chat.js'))});
require(${JSON.stringify(path.join(APP, 'lib/snapshots.js'))}).warm = () => {};   // (Git in the background could outlive this short test, and hold its folder)
const note = (method, id) => fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({method, id}) + '\\n');
class TestChat extends LiveChat {
  start() { this.provider = 'codex'; this.sessionId = require('crypto').randomUUID(); this.setState('ready'); }
  async beforeTurn() {}   // (it changes no files, and this is about which account it runs as, not its snapshots)
  send(text, images) { this.emit({kind:'user', text, images}); this.emit({kind:'result', ok:true}); }
  stop() { this.end(0); return this.exited; }
}
cx.createCodex = ({account, chats, getConfig}) => {
  const state = () => ({id:account.id, name:account.name, provider:'codex', enabled:true, checked:true, installed:true, signedIn:true});
  return { ACCOUNT:account, publicState:state, refreshAccount:async()=>state(), refreshUsage:async()=>{},
    list:async()=>[], cached:()=>[], known:()=>null, models:async()=>[], stop:()=>{}, config:getConfig,
    login:async()=>{note('login',account.id); return {accountId:account.id};},
    cancelLogin:async()=>note('cancel',account.id), logout:async()=>note('logout',account.id),
    open:opts=>{note('open',account.id); return chats.open({...opts, account, Chat:TestChat});}
  };
};`);
  const s = await startServer(dir, { home, preload });
  try {
    assert.equal((await s.call('/api/codex/login', {})).json.accountId, 'codex-second');
    assert.equal((await s.call('/api/codex/login', { account: 'codex' })).json.accountId, 'codex');
    assert.equal((await s.call('/api/codex/login-cancel', {})).status, 200);
    assert.equal((await s.call('/api/codex/logout', {})).status, 200);
    const first = await s.call('/api/chat/open', { mode: 'new', provider: 'codex', cwd });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.accountId, 'codex-second');
    // A chat that's running opens as itself, even before the lists have heard of it.
    for (const asked of [{}, { provider: 'codex' }, { provider: 'claude', account: 'main' }]) {
      const again = await s.call('/api/chat/open', { sessionId: first.json.sessionId, mode: 'resume', ...asked });
      assert.equal(again.status, 200, JSON.stringify(again.json));
      assert.equal(again.json.key, first.json.key);
      assert.equal(again.json.attached, true);
    }
    const main = await s.call('/api/chat/open', { mode: 'new', provider: 'codex', cwd, account: 'codex' });
    assert.equal(main.json.accountId, 'codex');
    const queued = await s.call('/api/tasks', { action: 'add', task: { cwd, provider: 'codex', prompt: 'A safe fake task', when: 'now' } });
    assert.equal(queued.status, 200);
    let finished;
    for (let i = 0; i < 40; i++) {
      finished = (await s.call('/api/tasks')).json.tasks.find(x => x.id === queued.json.task.id);
      if (finished && finished.state !== 'queued') break;
      await new Promise(r => setTimeout(r, 50));
    }
    assert.equal(finished.state, 'started', JSON.stringify(finished));
    const seen = fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(seen.filter(x => x.method === 'open').map(x => x.id), ['codex-second', 'codex', 'codex-second']);
    assert.deepEqual(seen.filter(x => ['cancel', 'logout'].includes(x.method)).map(x => x.id), ['codex-second', 'codex-second']);
  } finally { await s.stop(); }
});

test('tasks: a queued task’s chat starts on its model and effort, as the account it names, and keeps them for that chat', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-task-model-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work'), projects = path.join(home, '.claude', 'projects', 'work');
  fs.mkdirSync(projects, { recursive: true }); fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(projects, 'aaaaaaaa-1111-4222-8333-444444444446.jsonl'), JSON.stringify({ type: 'user', cwd, timestamp: new Date().toISOString(), message: { content: 'A model test project' } }) + '\n');
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dir, 'no-claude-here'), codexActive: 'codex-second', codexAccounts: [{ id: 'codex-second', name: 'Second' }] }));
  // Queued before a task could name its Codex account: its 'codex' meant the one in use. One since names the first.
  const later = new Date(Date.now() + 3600e3).toISOString(), old = { cwd, folder: 'work', provider: 'codex', accountId: 'codex', prompt: 'Queued a while ago', when: 'at', at: later, state: 'queued', createdAt: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ ...old, id: 'old1' }, { ...old, id: 'new1', model: null, effort: null }] }));
  // A pretend Codex that notes which account each chat opens as, on what model and effort.
  const calls = path.join(dir, 'calls.jsonl'), preload = path.join(dir, 'fake-codex.cjs');
  fs.writeFileSync(preload, `
const fs = require('fs'), cx = require(${JSON.stringify(path.join(APP, 'lib/codex.js'))});
const { LiveChat } = require(${JSON.stringify(path.join(APP, 'lib/chat.js'))});
require(${JSON.stringify(path.join(APP, 'lib/snapshots.js'))}).warm = () => {};
class TestChat extends LiveChat {
  start() { this.provider = 'codex'; this.sessionId = require('crypto').randomUUID(); this.setState('ready'); }
  async beforeTurn() {}
  send(text, images) { this.emit({kind:'user', text, images}); this.emit({kind:'result', ok:true}); }
  stop() { this.end(0); return this.exited; }
}
cx.createCodex = ({account, chats, getConfig}) => {
  const state = () => ({id:account.id, name:account.name, provider:'codex', enabled:true, checked:true, installed:true, signedIn:true});
  return { ACCOUNT:account, publicState:state, refreshAccount:async()=>state(), refreshUsage:async()=>{},
    list:async()=>[], cached:()=>[], known:()=>null, models:async()=>[], stop:()=>{}, config:getConfig,
    open:opts=>{ const chat = chats.open({...opts, account, Chat:TestChat}); fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({id:account.id, model:opts.model || null, effort:opts.effort || null, session:chat.sessionId}) + '\\n'); return chat; }
  };
};`);
  const s = await startServer(dir, { home, preload });
  const startedAs = async id => {
    let task;
    for (let i = 0; i < 60; i++) { task = (await s.call('/api/tasks')).json.tasks.find(x => x.id === id); if (task && task.state !== 'queued') break; await new Promise(r => setTimeout(r, 50)); }
    return task;
  };
  const opened = () => fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
  try {
    const before = (await s.call('/api/tasks')).json.tasks;
    assert.deepEqual(before.map(x => [x.id, x.accountId]), [['old1', 'codex-second'], ['new1', 'codex']], 'an older Codex task still runs as the one in use');
    for (const x of before) await s.call('/api/tasks', { action: 'remove', id: x.id });
    const add = await s.call('/api/tasks', { action: 'add', task: { cwd, provider: 'codex', accountId: 'codex', model: 'gpt-6-sol', effort: 'high', prompt: 'A safe fake task', when: 'now' } });
    assert.equal(add.status, 200, JSON.stringify(add.json));
    assert.deepEqual([add.json.task.accountId, add.json.task.model, add.json.task.effort], ['codex', 'gpt-6-sol', 'high'], 'stored as sent');
    assert.equal((await startedAs(add.json.task.id)).state, 'started');
    const first = opened()[0];
    assert.deepEqual([first.id, first.model, first.effort], ['codex', 'gpt-6-sol', 'high'], 'as the account it names (not the one in use), on its model and effort');
    // Kept for that chat (it resumes on them), not as the project's default for new chats.
    await new Promise(r => setTimeout(r, 700));
    const prefs = JSON.parse(fs.readFileSync(path.join(dir, 'chat-prefs.json'), 'utf8'));
    const mine = prefs.chats[first.session.toLowerCase()] || {};
    assert.deepEqual([mine.model, mine.effort], ['gpt-6-sol', 'high'], JSON.stringify(prefs));
    assert.ok(!Object.values(prefs.projects || {}).some(p => p.codex && (p.codex.model || p.codex.effort)), 'not the project’s default');
    // "Whichever has the most room" is decided as it starts: with nothing to tell them apart, the one in use.
    const auto = await s.call('/api/tasks', { action: 'add', task: { cwd, provider: 'codex', accountId: 'auto', prompt: 'Another safe fake task', when: 'now' } });
    assert.equal(auto.json.task.accountId, 'auto');
    assert.equal((await startedAs(auto.json.task.id)).state, 'started');
    assert.deepEqual(opened().slice(1).map(x => [x.id, x.model]), [['codex-second', null]], 'the one in use, on what it used last');
    // A model its account doesn't have (an Ollama one, on ChatGPT) isn't used, nor kept for the chat.
    const odd = await s.call('/api/tasks', { action: 'add', task: { cwd, provider: 'codex', accountId: 'codex', model: 'qwen3:32b', prompt: 'A third safe fake task', when: 'now' } });
    assert.equal((await startedAs(odd.json.task.id)).state, 'started');
    const third = opened()[2];
    await new Promise(r => setTimeout(r, 700));
    assert.deepEqual([third.id, third.model, (JSON.parse(fs.readFileSync(path.join(dir, 'chat-prefs.json'), 'utf8')).chats[third.session.toLowerCase()] || {}).model], ['codex', null, undefined]);
    assert.equal((await s.call('/api/tasks', { action: 'add', task: { cwd, provider: 'codex', accountId: 'codex-gone', prompt: 'x' } })).status, 400, 'a Codex account that isn’t there');
  } finally { await s.stop(); }
});

test('tasks: one removed while its chat is still starting is never sent, and its chat is closed', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-task-cancel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work'), projects = path.join(home, '.claude', 'projects', 'work');
  fs.mkdirSync(projects, { recursive: true }); fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(projects, 'aaaaaaaa-1111-4222-8333-444444444447.jsonl'), JSON.stringify({ type: 'user', cwd, timestamp: new Date().toISOString(), message: { content: 'A cancel test project' } }) + '\n');
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dir, 'no-claude-here') }));
  // A pretend Codex whose chats take a second and a half to start, noting what they're sent and when they're stopped.
  const calls = path.join(dir, 'calls.jsonl'), preload = path.join(dir, 'fake-codex.cjs');
  fs.writeFileSync(preload, `
const fs = require('fs'), cx = require(${JSON.stringify(path.join(APP, 'lib/codex.js'))});
const { LiveChat } = require(${JSON.stringify(path.join(APP, 'lib/chat.js'))});
require(${JSON.stringify(path.join(APP, 'lib/snapshots.js'))}).warm = () => {};
const note = o => fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(o) + '\\n');
class TestChat extends LiveChat {
  start() { this.provider = 'codex'; this.sessionId = require('crypto').randomUUID(); setTimeout(() => { if (this.state !== 'ended') this.setState('ready'); }, 1500); }
  async beforeTurn() {}
  send(text) { note({ sent: text }); this.emit({kind:'result', ok:true}); }
  stop() { note({ stopped: true }); this.end(0); return this.exited; }
}
cx.createCodex = ({account, chats, getConfig}) => {
  const state = () => ({id:account.id, name:account.name, provider:'codex', enabled:true, checked:true, installed:true, signedIn:true});
  return { ACCOUNT:account, publicState:state, refreshAccount:async()=>state(), refreshUsage:async()=>{},
    list:async()=>[], cached:()=>[], known:()=>null, models:async()=>[], stop:()=>{}, config:getConfig,
    open:opts=>chats.open({...opts, account, Chat:TestChat}) };
};`);
  const s = await startServer(dir, { home, preload });
  const noted = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
  try {
    const add = await s.call('/api/tasks', { action: 'add', task: { cwd, provider: 'codex', prompt: 'Never send this', when: 'now' } });
    assert.equal(add.status, 200, JSON.stringify(add.json));
    await new Promise(r => setTimeout(r, 400));
    assert.equal((await s.call('/api/tasks', { action: 'remove', id: add.json.task.id })).status, 200);
    await new Promise(r => setTimeout(r, 2500));
    assert.ok(!noted().some(x => x.sent), `not sent: ${JSON.stringify(noted())}`);
    assert.ok(noted().some(x => x.stopped), 'its chat was closed');
    assert.ok(!(await s.call('/api/tasks')).json.tasks.some(x => x.id === add.json.task.id), 'and it stays removed');
  } finally { await s.stop(); }
});

test('restart when idle: a new chat still starting (no conversation id yet) counts as working', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-idle-new-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work'), projects = path.join(home, '.claude', 'projects', 'work');
  fs.mkdirSync(projects, { recursive: true }); fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(projects, 'aaaaaaaa-1111-4222-8333-444444444448.jsonl'), JSON.stringify({ type: 'user', cwd, timestamp: new Date().toISOString(), message: { content: 'An idle test project' } }) + '\n');
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dir, 'no-claude-here') }));
  // A pretend Codex whose new chats stay starting, with no thread yet, until the test is over.
  const preload = path.join(dir, 'fake-codex.cjs');
  fs.writeFileSync(preload, `
const cx = require(${JSON.stringify(path.join(APP, 'lib/codex.js'))});
const { LiveChat } = require(${JSON.stringify(path.join(APP, 'lib/chat.js'))});
require(${JSON.stringify(path.join(APP, 'lib/snapshots.js'))}).warm = () => {};
class TestChat extends LiveChat {
  start() { this.provider = 'codex'; }
  async beforeTurn() {}
  send() {}
  stop() { this.end(0); return this.exited; }
}
cx.createCodex = ({account, chats, getConfig}) => {
  const state = () => ({id:account.id, name:account.name, provider:'codex', enabled:true, checked:true, installed:true, signedIn:true});
  return { ACCOUNT:account, publicState:state, refreshAccount:async()=>state(), refreshUsage:async()=>{},
    list:async()=>[], cached:()=>[], known:()=>null, models:async()=>[], stop:()=>{}, config:getConfig,
    open:opts=>chats.open({...opts, account, Chat:TestChat}) };
};`);
  const s = await startServer(dir, { home, preload });
  try {
    const opened = await s.call('/api/chat/open', { mode: 'new', provider: 'codex', cwd });
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    const r = await s.call('/api/restart', { when: 'idle' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.pending, true, `it waits for the new chat: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.waitingOn, 1);
    assert.equal((await s.call('/api/restart', { when: 'cancel' })).json.pending, false);
  } finally { await s.stop(); }
});

test('quit: a chat opened just before quitting is in the list the next start offers', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-quit-open-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work'), projects = path.join(home, '.claude', 'projects', 'work');
  fs.mkdirSync(projects, { recursive: true }); fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(projects, 'aaaaaaaa-1111-4222-8333-444444444449.jsonl'), JSON.stringify({ type: 'user', cwd, timestamp: new Date().toISOString(), message: { content: 'A quit test project' } }) + '\n');
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dir, 'no-claude-here') }));
  const preload = path.join(dir, 'fake-codex.cjs');
  fs.writeFileSync(preload, `
const cx = require(${JSON.stringify(path.join(APP, 'lib/codex.js'))});
const { LiveChat } = require(${JSON.stringify(path.join(APP, 'lib/chat.js'))});
require(${JSON.stringify(path.join(APP, 'lib/snapshots.js'))}).warm = () => {};
class TestChat extends LiveChat {
  start() { this.provider = 'codex'; this.sessionId = 'bbbbbbbb-1111-4222-8333-000000000009'; this.setState('ready'); }
  async beforeTurn() {}
  send() {}
  stop() { this.end(0); return this.exited; }
}
cx.createCodex = ({account, chats, getConfig}) => {
  const state = () => ({id:account.id, name:account.name, provider:'codex', enabled:true, checked:true, installed:true, signedIn:true});
  return { ACCOUNT:account, publicState:state, refreshAccount:async()=>state(), refreshUsage:async()=>{},
    list:async()=>[], cached:()=>[], known:()=>null, models:async()=>[], stop:()=>{}, config:getConfig,
    open:opts=>chats.open({...opts, account, Chat:TestChat}) };
};`);
  const s = await startServer(dir, { home, preload });
  try {
    const opened = await s.call('/api/chat/open', { mode: 'new', provider: 'codex', cwd });
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
  } finally { await s.stop(); }
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'open-chats.json'), 'utf8'));
  assert.deepEqual(saved.chats.map(c => c.sessionId), ['bbbbbbbb-1111-4222-8333-000000000009'], 'saved as it quit, not left to a timer it cancelled');
});

test('chat window: a partner opened twice at once opens inside its lead both times', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work'), preload = path.join(dir, 'fake-codex.cjs');
  fs.mkdirSync(home); fs.mkdirSync(cwd);
  const lead = 'aaaaaaaa-1111-4222-8333-000000000001', partner = 'aaaaaaaa-1111-4222-8333-000000000002';
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ claudeCommand: path.join(dir, 'no-claude-here') }));
  fs.writeFileSync(path.join(dir, 'chat-prefs.json'), JSON.stringify({ chats: { [lead]: { companion: partner }, [partner]: { parent: lead } } }));
  fs.writeFileSync(preload, `
const cx = require(${JSON.stringify(path.join(APP, 'lib/codex.js'))});
const { LiveChat } = require(${JSON.stringify(path.join(APP, 'lib/chat.js'))});
require(${JSON.stringify(path.join(APP, 'lib/snapshots.js'))}).warm = () => {};   // (Git in the background could outlive this short test, and hold its folder)
cx.createCodex = ({account, chats, getConfig}) => {
  const state = () => ({id:account.id, name:account.name, provider:'codex', enabled:true, checked:false, installed:true, signedIn:true});
  return { ACCOUNT:account, publicState:state, refreshUsage:async()=>{}, list:async()=>[], cached:()=>[], models:async()=>[], stop:()=>{}, config:getConfig, hasLoadedThread:async()=>false,
    refreshAccount:()=>new Promise(r => setTimeout(() => r(state()), 300)),   // (long enough for both opens to arrive while the first waits)
    known:id=>[${JSON.stringify(lead)},${JSON.stringify(partner)}].includes(id) ? {id, cwd:${JSON.stringify(cwd)}} : null,
    open:opts=>chats.open({...opts, account, Chat:class extends LiveChat {
      start() { this.provider = 'codex'; this.sessionId = opts.threadId; this.setState('ready'); }
      stop() { this.end(0); return this.exited; }
    }})
  };
};`);
  const s = await startServer(dir, { home, preload });
  try {
    const alone = await s.call('/api/chat/open', { sessionId: partner, provider: 'codex', alone: true });
    assert.equal(alone.json.sessionId, partner, JSON.stringify(alone.json));
    const both = await Promise.all([1, 2].map(() => s.call('/api/chat/open', { sessionId: partner, provider: 'codex' })));
    assert.deepEqual(both.map(x => x.json.sessionId), [lead, lead]);
  } finally { await s.stop(); }
});

test('history: a chat that isn’t anywhere is still “not found” (only running chats get an empty history)', async () => {
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')));
  try {
    const r = await s.call('/api/chat/history?id=00000000-1111-4222-8333-666666666666&provider=claude');
    assert.equal(r.status, 404);
    assert.match(r.json.error, /wasn’t found/);
  } finally { await s.stop(); }
});

test('openclaw: without OpenClaw the list still loads, and an unknown session reads as empty', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-home-'));
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')), { home });
  try {
    const list = await s.call('/api/sessions');
    assert.equal(list.status, 200);
    assert.ok(!list.json.projects.some(p => p.sessions.some(x => x.provider === 'openclaw')));
    const r = await s.call('/api/chat/history?id=agent%3Amain%3Adirect%3Ax&provider=openclaw');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.items, []);
    assert.equal(r.json.error, 'unknown-session');
  } finally { await s.stop(); }
});

test('rules: saved to CLAUDE.md and AGENTS.md for every project (in a throwaway home)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-home-'));
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')), { home });
  try {
    const before = await s.call('/api/rules');
    assert.equal(before.status, 200);
    assert.ok(before.json.claude.path.startsWith(home) && before.json.codex.path.startsWith(home), 'only the throwaway home is used');
    const saved = await s.call('/api/rules', { text: '# Mine\n\nBe brief.', to: ['claude', 'codex'] });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.same, true);
    assert.equal(fs.readFileSync(path.join(home, '.codex', 'AGENTS.md'), 'utf8'), '# Mine\n\nBe brief.\n');
    assert.equal((await s.call('/api/rules', { text: 'x', to: [] })).status, 400, 'nowhere to save');
    assert.equal((await s.call('/api/rules?cwd=C%3A%5CNot%5CA%5CProject')).status, 404, 'only known projects');
  } finally { await s.stop(); }
});

test('updates: Codex to the newest from npm and Gemini by its own updater, each in a terminal; versions for Setup', async () => {
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')));
  try {
    const v = await s.call('/api/tools/versions');
    assert.equal(v.status, 200);
    assert.ok('codex' in v.json && 'gemini' in v.json, 'says what it knows (null for one that’s off)');
    const cx = await s.call('/api/codex/update', {});
    assert.equal(cx.status, 200); assert.equal(cx.json.dryRun, true); assert.equal(cx.json.running, 0);
    if (cx.json.script) assert.match(cx.json.script, /npm install -g @openai\/codex@latest/);
    const gm = await s.call('/api/gemini/update', {});
    assert.equal(gm.status, 200); assert.equal(gm.json.dryRun, true);
    if (gm.json.script) assert.match(gm.json.script, /" update/);
    // Continue in a fresh chat asks a running chat; one that isn't says so.
    const h = await s.call('/api/chat/handoff', { key: 'not-a-chat' });
    assert.equal(h.status, 404); assert.match(h.json.error, /isn’t running any more/);
  } finally { await s.stop(); }
});

test('tools: listed (each side may be missing), and copying checks the name first', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-home-'));
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')), { home });
  try {
    const t = await s.call('/api/tools');
    assert.equal(t.status, 200);
    assert.ok(Array.isArray(t.json.servers));
    assert.equal((await s.call('/api/tools/copy', { name: 'bad name', to: 'codex' })).status, 400);
    assert.equal((await s.call('/api/tools/copy', { name: 'Nope', to: 'codex' })).status, 404);
  } finally { await s.stop(); }
});

test('tasks: a replacement loads the queue only after the previous owner finishes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-queue-owner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const file = path.join(dir, 'tasks.json'), before = path.join(dir, 'before'), preload = path.join(dir, 'owner.cjs');
  const task = { id: 'waiting', provider: 'claude', prompt: 'A later task', cwd: dir, state: 'queued',
    createdAt: new Date().toISOString(), when: 'at', at: new Date(Date.now() + 3600000).toISOString() };
  fs.writeFileSync(file, JSON.stringify({ tasks: [task, { ...task, id: 'in-flight', state: 'dispatching' }] }));
  // Model the old process finishing while the new one is starting. Calling
  // listen is the earliest the replacement can possibly own this queue.
  fs.writeFileSync(preload, `
    const fs = require('fs'), net = require('net'), original = net.Server.prototype.listen, port = process.env.SWITCHER_PORT;
    net.Server.prototype.listen = function (...args) {
      if (String(args[0]) === port) {
        const file = ${JSON.stringify(file)}, before = JSON.parse(fs.readFileSync(file));
        fs.writeFileSync(${JSON.stringify(before)}, JSON.stringify(before));
        const tasks = before.tasks.map(t => ({ ...t, state: 'started', key: 'old-' + t.id, doneAt: new Date().toISOString() }));
        fs.writeFileSync(file, JSON.stringify({ tasks }));
      }
      return original.apply(this, args);
    };`);
  const server = await startServer(dir, { home: dir, preload });
  try {
    const rows = (await server.call('/api/tasks')).json.tasks;
    assert.ok(fs.existsSync(before), 'the previous owner wrote its final state');
    assert.deepEqual(rows.map(t => t.key).sort(), ['old-in-flight', 'old-waiting'], 'the replacement reads the final queue');
    assert.equal(JSON.parse(fs.readFileSync(before)).tasks[1].state, 'dispatching', 'no premature recovery by a second launch');
  } finally { await server.stop(); }
});

test('tasks: competing starts are serialized, cancellation stops delivery, and failures are reported', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-queue-race-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work');
  fs.mkdirSync(home); fs.mkdirSync(cwd);
  const at = new Date(Date.now() + 864e5).toISOString(), createdAt = new Date().toISOString();
  const ids = ['one', 'two', 'three', 'four', 'failed'];
  const file = path.join(dir, 'tasks.json');
  fs.writeFileSync(file, JSON.stringify({ tasks: ids.map(id => ({ id, provider: 'codex', accountId: 'codex',
    prompt: id, when: 'at', at, cwd, folder: 'Work', model: null, state: 'queued', createdAt })) }));
  const calls = path.join(dir, 'calls.jsonl'), preload = path.join(dir, 'fake-codex.cjs'), hold = path.join(dir, 'hold');
  fs.writeFileSync(hold, 'hold');
  fs.writeFileSync(preload, `
const fs = require('fs'), cx = require(${JSON.stringify(path.join(APP, 'lib/codex.js'))});
const { LiveChat } = require(${JSON.stringify(path.join(APP, 'lib/chat.js'))});
require(${JSON.stringify(path.join(APP, 'lib/snapshots.js'))}).warm = () => {};
const note = o => fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(o) + '\\n');
class TestChat extends LiveChat {
  start() { this.provider = 'codex'; this.sessionId = require('crypto').randomUUID(); this.setState('ready'); }
  async beforeTurn() {
    note({ preparing: true });
    for (let i=0; i < 200 && fs.existsSync(${JSON.stringify(hold)}); i++) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 80));
  }
  send(text) {
    if (text === 'failed') throw Error('Pretend failure');
    const disk = JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'));
    const row = disk.tasks.find(t => t.id === text);
    note({ sent: text, state: row?.state, recoverable: row?.sessionId === this.sessionId });
    this.emit({kind:'result', ok:true});
  }
  stop() { note({ stopped: true }); this.end(0); return this.exited; }
}
cx.createCodex = ({account, chats, getConfig}) => {
  const state = () => ({ id:account.id, name:account.name, provider:'codex', enabled:true, checked:true, installed:true, signedIn:true });
  return { ACCOUNT: account, publicState: state, refreshAccount: async()=>state(), refreshUsage:async()=>{},
    list:async()=>[], cached:()=>[], known:()=>null, models:async()=>[], stop:()=>{}, config:getConfig,
    open: opts => chats.open({ ...opts, account, Chat: TestChat }) };
};`);
  const s = await startServer(dir, { home, preload });
  const noted = () => fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  const post = (id, action = 'start') => s.call('/api/tasks', { id, action, revision: 0 });
  try {
    assert.equal((await s.call('/api/project/create', { existing: cwd, useExisting: true })).status, 200);
    const first = post('one');
    for (let i = 0; i < 80 && !noted().length; i++) await new Promise(r => setTimeout(r, 50));
    if (!noted()[0]?.preparing) assert.fail('Did not reach the fake assistant. ' + JSON.stringify((await first).json));
    const others = ['two', 'three', 'four'].map(id => post(id));
    await new Promise(r => setTimeout(r, 150));
    const cancel = await post('one', 'remove');
    fs.unlinkSync(hold);
    const [removed, ...rest] = await Promise.all([first, ...others]);
    assert.equal(cancel.status, 200);
    assert.deepEqual(rest.map(x => x.status), [200, 200, 200], JSON.stringify(rest.map(x => x.json.error)));
    assert.equal(removed.status, 409);
    assert.ok(noted().some(x => x.stopped));
    assert.deepEqual(noted().filter(x => x.sent).map(x => x.sent).sort(), ['four', 'three', 'two']);
    assert.ok(noted().filter(x => x.sent).every(x => x.state === 'dispatching'), 'a restart during delivery cannot silently send twice');
    const failed = await post('failed');
    assert.equal(failed.json.task.state, 'failed');
    assert.match(failed.json.task.error, /Pretend failure/);

    // A disconnect can happen after accepting the message, before the
    // browser receives the reply. Two open windows can retry together.
    const message = { key: rest[0].json.task.key, text: 'Only one delivery', clientMessageId: 'device-once-0123456789' };
    const draftId = (await s.call('/api/chat/attach', { key: message.key })).json.sessionId;
    assert.ok(draftId);
    await s.call('/api/draft', { id: draftId, text: message.text, at: 100 });
    const deliver = patch => s.call('/api/chat/send', { ...message, ...patch });
    const retries = await Promise.all([deliver(), deliver(), deliver()]);
    assert.deepEqual(retries.map(x => x.status), [200, 200, 200], JSON.stringify(retries.map(x => x.json)));
    assert.equal((await deliver()).status, 200);
    const delivered = () => noted().filter(x => x.sent === message.text).length;
    assert.equal(delivered(), 1, 'an offline retry repeats the response without another assistant turn');
    assert.equal((await deliver({ text: 'A different message' })).status, 409, 'reused ID for different text is a conflict');
    assert.equal((await deliver({ key: rest[1].json.task.key })).status, 200, 'each chat has its own delivery IDs');
    assert.equal((await deliver({ clientMessageId: 'device-twice-01234567' })).status, 200, 'a second deliberate send is allowed');
    assert.equal(delivered(), 3);
    const draft = async () => (await s.call('/api/draft?id=' + draftId)).json.text;
    assert.equal((await deliver({ draftId, draftAt: 100 })).status, 200);
    assert.equal(await draft(), '', 'a retry also finishes the clear lost while offline');
    await s.call('/api/draft', { id: draftId, text: 'Started later', at: 200 });
    assert.equal((await deliver({ draftId, draftAt: 100 })).status, 200);
    assert.equal(await draft(), 'Started later', 'the next draft survives');
    assert.equal(delivered(), 3);
    assert.ok(noted().filter(x => x.state === 'dispatching').every(x => x.recoverable), 'persist the session ID before delivery');
  } finally { await s.stop(); }
});

test('tasks: edits and pauses survive restart, stale actions fail, and retry reuses the same job', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-task-revise-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const home = path.join(dir, 'home'), cwd = path.join(dir, 'work');
  fs.mkdirSync(home); fs.mkdirSync(cwd);
  const at = new Date(Date.now() + 864e5).toISOString(), createdAt = new Date().toISOString();
  const original = { id: 'queued-one', provider: 'claude', accountId: 'auto', prompt: 'Original', when: 'at', at, cwd, folder: 'Work',
    model: 'opus', effort: 'high', state: 'queued', from: { id: 'source-chat', mid: 'line', title: 'Source' }, createdAt };
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [
    original, { ...original, id: 'failed-one', state: 'failed', error: 'Unavailable', doneAt: createdAt },
    { ...original, id: 'dispatching', state: 'dispatching', key: 'existing-chat' },
  ] }));
  let s = await startServer(dir, { home });
  const post = (action, revision, task, id = original.id) => s.call('/api/tasks', { action, id, revision, task });
  try {
    const initial = (await s.call('/api/tasks')).json;
    const recovering = initial.tasks.find(x => x.id === 'dispatching');
    assert.equal(recovering?.state, 'failed', 'an interrupted send must be reviewed before retrying');
    assert.match(recovering.error, /check/i);
    assert.equal(recovering.key, 'existing-chat');
    const file = JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8'));
    assert.equal(file.tasks.find(x => x.id === 'dispatching').doneAt, recovering.doneAt, 'restart must not renew a failed delivery forever');
    const paused = (await post('pause', 0)).json;
    assert.equal(paused.task.paused, true);
    assert.ok(initial.queueRun && paused.queueRun === initial.queueRun && paused.queueSeq > initial.queueSeq);
    assert.equal((await post('start', 1)).status, 409);
    const task = { when: 'now', prompt: 'Edited while paused', cwd: 'other', from: null };
    assert.equal((await post('edit', 0, task)).status, 409);
    assert.equal((await post('edit', 1, { ...task, prompt: '' })).status, 400);
    const saved = await post('edit', 1, task);
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual(saved.json.task, { ...original, prompt: task.prompt, when: 'now', at: null, revision: 2, paused: true });
    assert.equal((await post('remove', 1)).status, 409);
  } finally { await s.stop(); }
  s = await startServer(dir, { home });
  try {
    const tasks = (await s.call('/api/tasks')).json.tasks;
    assert.equal(tasks.find(x => x.id === original.id).why, 'paused');
    assert.equal((await post('resume', 2)).json.tasks.find(x => x.id === original.id).why, 'account');
    const retry = await post('retry', 0, { prompt: 'Retry once', when: 'at', at }, 'failed-one');
    assert.equal(retry.json.tasks.filter(x => x.id === 'failed-one' && x.state === 'queued').length, 1);
    assert.equal((await post('retry', 0, { prompt: 'Retry once', when: 'at', at }, 'failed-one')).status, 409);
    assert.equal((await post('remove', 3)).status, 200);
  } finally { await s.stop(); }
});

test('tasks: both connected windows see a due task change from scheduled to waiting for sign-in', { timeout: 20000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-queue-clock-'));
  const at = new Date(Date.now() + 864e5).toISOString();
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ id: 'later', provider: 'claude',
    accountId: 'no-such-account', prompt: 'List the planned stops', state: 'queued', when: 'at', at, cwd: dir, folder: 'Trip' }] }));
  const s = await startServer(dir, { home: dir }), stop = new AbortController();
  t.after(async () => { stop.abort(); await s.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  async function listen() {
    const res = await fetch(`${s.base}/api/events?token=${s.token}`, { signal: stop.signal });
    assert.equal(res.status, 200);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    return async () => {
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) throw Error('Queue stream closed');
        buffer += value;
        const events = buffer.split('\n\n');
        buffer = events.pop();
        for (const event of events) if (event.startsWith('event: tasks\n')) {
          const data = JSON.parse(event.split('\ndata: ')[1]);
          if (data.tasks[0]?.why === 'account') return { data, received: Date.now() };
        }
      }
    };
  }
  const windows = await Promise.all([listen(), listen()]);
  const due = Date.now() + 1500;
  const change = await s.call('/api/tasks', { action: 'edit', id: 'later', revision: 0,
    task: { prompt: 'List the planned stops', when: 'at', at: new Date(due).toISOString() } });
  assert.equal(change.json.tasks[0].why, 'time');
  let timer;
  try {
    const messages = await Promise.race([Promise.all(windows.map(next => next())),
      new Promise((_, fail) => { timer = setTimeout(() => fail(Error('No live update at the scheduled time')), 8000); })]);
    for (const m of messages) {
      assert.ok(m.received >= due);
      assert.equal(m.data.queueRun, change.json.queueRun);
      assert.ok(m.data.queueSeq > change.json.queueSeq);
    }
    assert.deepEqual(messages[0].data, messages[1].data);
    const next = await listen();
    let deadline;
    try {
      const resumed = await Promise.race([next(), new Promise((_, fail) => { deadline = setTimeout(() => fail(Error('Missing queue after reconnect')), 1800); })]);
      assert.deepEqual(resumed.data.tasks, messages[0].data.tasks);
    } finally { clearTimeout(deadline); }
  } finally { clearTimeout(timer); }
});

test('tasks: a failed disk write never confirms an edit or drops the previous task', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-queue-write-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const home = path.join(dir, 'home'), file = path.join(dir, 'tasks.json');
  fs.mkdirSync(home);
  const original = { id: 'disk', state: 'queued', prompt: 'Keep this', provider: 'claude', accountId: 'auto',
    when: 'at', at: new Date(Date.now() + 864e5).toISOString(), cwd: dir, folder: 'Test' };
  fs.writeFileSync(file, JSON.stringify({ tasks: [original] }));
  const s = await startServer(dir, { home });
  try {
    fs.renameSync(file, file + '.before');
    fs.mkdirSync(file); // make atomic replacement fail, even with full permissions
    const r = await s.call('/api/tasks', { action: 'remove', id: original.id, revision: 0 });
    assert.ok(r.status >= 500, JSON.stringify(r.json));
    assert.equal((await s.call('/api/tasks')).json.tasks[0].prompt, original.prompt);
  } finally { await s.stop(); }
});

test('tasks: queued for a project, waiting while no account can start them, and removed', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-home-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-proj-'));
  const s = await startServer(dataDir, { home });
  try {
    assert.equal((await s.call('/api/project/create', { existing: proj, useExisting: true })).status, 200);
    const bad = await s.call('/api/tasks', { action: 'add', task: { cwd: proj, prompt: '   ' } });
    assert.equal(bad.status, 400);
    const r = await s.call('/api/tasks', { action: 'add', task: { cwd: proj, provider: 'claude', accountId: 'auto', prompt: 'Write the README.', when: 'now' } });
    assert.equal(r.status, 200);
    const id = r.json.task.id;
    let list = (await s.call('/api/tasks')).json.tasks;
    assert.equal(list.length, 1);
    assert.equal(list[0].state, 'queued');
    assert.equal(list[0].why, 'account', 'nobody is signed in in this throwaway home, so it waits');
    const start = await s.call('/api/tasks', { action: 'start', id });
    assert.equal(start.status, 409);
    assert.match(start.json.error, /sign in first/);
    assert.ok(JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8')).tasks.length === 1, 'kept on disk');
    // Repeating, with Gemini: it becomes a routine that runs on Gemini, at that time (Gemini off: it says so).
    const at = new Date(Date.now() + 3600e3).toISOString();
    const gTask = { cwd: proj, provider: 'gemini', prompt: 'Draft the lore.', when: 'at', at, repeat: 'daily' };
    const off = await s.call('/api/tasks', { action: 'add', task: gTask });
    assert.equal(off.status, 400, 'Gemini is off in this throwaway copy');
    assert.equal((await s.call('/api/gemini/settings', { enabled: true })).status, 200);
    const g = await s.call('/api/tasks', { action: 'add', task: gTask });
    assert.equal(g.status, 200, JSON.stringify(g.json));
    assert.ok(g.json.routine && g.json.routine.account === 'gemini' && g.json.routine.trigger.schedule.kind === 'daily', JSON.stringify(g.json));
    assert.ok(['accept-edits', 'plan', 'full'].includes(g.json.routine.permissionMode), 'with one of Gemini’s own modes');
    assert.equal((await s.call('/api/routines/remove', { id: g.json.routine.id })).status, 200);
    // Repeating on a model and effort: its routine runs on them too.
    const c = await s.call('/api/tasks', { action: 'add', task: { cwd: proj, provider: 'claude', accountId: 'auto', model: 'opus', effort: 'max', prompt: 'Tidy the notes.', when: 'at', at, repeat: 'weekdays' } });
    assert.equal(c.status, 200, JSON.stringify(c.json));
    assert.deepEqual([c.json.routine.account, c.json.routine.model, c.json.routine.effort], ['main', 'opus', 'max'], JSON.stringify(c.json.routine));
    assert.equal((await s.call('/api/routines/remove', { id: c.json.routine.id })).status, 200);
    assert.equal((await s.call('/api/gemini/settings', { enabled: false })).status, 200);
    assert.equal((await s.call('/api/tasks', { action: 'remove', id })).status, 200);
    list = (await s.call('/api/tasks')).json.tasks;
    assert.equal(list.length, 0);
  } finally { await s.stop(); }
});

test('races: one can’t start without Codex, and nothing is left behind', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-home-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-proj-'));
  const { execFileSync } = require('child_process');
  execFileSync('git', ['-C', proj, 'init', '-q']);
  fs.writeFileSync(path.join(proj, 'a.txt'), 'one\n');
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')), { home });
  try {
    await s.call('/api/project/create', { existing: proj, useExisting: true });
    const r = await s.call('/api/race', { action: 'start', cwd: proj, prompt: 'Fix it', accountId: 'auto' });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /Codex/);
    assert.equal(execFileSync('git', ['-C', proj, 'worktree', 'list']).toString().trim().split('\n').length, 1, 'no copies made');
    assert.deepEqual((await s.call('/api/races')).json.races, []);
    assert.equal((await s.call('/api/race', { action: 'keep', id: 'nope', who: 'claude' })).status, 404);
  } finally { await s.stop(); }
});

// (Not under the desktop app's own Node, as the nightly self-check runs: there the desktop app starts the
// new copy itself, so a copy on its own never restarts that way.)
test('restart: a new copy takes over (same port, new process, same build), the old one exits, and the old page is told to reload', { skip: process.versions.electron ? 'the desktop app restarts itself' : false }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  const s = await startServer(dir);
  let next = null;
  try {
    const before = (await s.call('/api/version')).json;
    const st = (await s.call('/api/state')).json;
    assert.equal(st.restart.pending, false);
    assert.equal(typeof st.update, 'boolean');
    assert.equal((await s.call('/api/restart', { when: 'typo' })).status, 400, 'an invalid request does not stop the app');
    assert.equal((await s.call('/api/version')).json.pid, before.pid);
    // "When replies finish" with nothing working restarts at once.
    const r = await s.call('/api/restart', { when: 'idle' });
    assert.equal(r.json.restarting, true);
    for (let i = 0; i < 120 && !next; i++) {
      await new Promise(res => setTimeout(res, 250));
      try { const v = await (await fetch(`${s.base}/api/version`)).json(); if (v.pid !== before.pid) next = v; } catch { /* between copies */ }
    }
    assert.ok(next, 'a new copy answered on the same port');
    assert.equal(next.build, before.build);
    assert.ok(!fs.existsSync(path.join(dir, 'restart.json')), 'the restart note is used up');
    let oldAlive = true; try { process.kill(before.pid, 0); } catch { oldAlive = false; }
    assert.equal(oldAlive, false, 'the old copy has exited');
    // The page from before is out of date now (new token); a reload picks the new copy up.
    assert.equal((await s.call('/api/state')).status, 403);
  } finally {
    if (next) {
      const html = await (await fetch(`${s.base}/`)).text();
      const token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
      await fetch(`${s.base}/api/quit`, { method: 'POST', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
      for (let i = 0; i < 40; i++) { try { process.kill(next.pid, 0); await new Promise(res => setTimeout(res, 100)); } catch { break; } }
    } else await s.stop();
  }
});

test('restart: a replacement initialization failure leaves the current app usable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  const preload = path.join(dir, 'fail-replacement.cjs');
  fs.writeFileSync(preload, `require(${JSON.stringify(path.join(APP, 'lib', 'restart.js'))}).startReplacement = async () => { throw new Error('Replacement failed to initialize (test)'); };`);
  const s = await startServer(dir, { preload });
  try {
    const before = (await s.call('/api/version')).json;
    const r = await s.call('/api/restart', { when: 'now' });
    assert.equal(r.status, 503);
    assert.match(r.json.error, /Replacement failed to initialize/);
    assert.equal((await s.call('/api/version')).json.pid, before.pid, 'the old process is still serving');
    assert.equal((await s.call('/api/state')).status, 200, 'the existing window token still works');
    assert.equal(fs.existsSync(path.join(dir, 'restart.json')), false, 'no stale restart marker');
    assert.equal((await s.call('/api/state')).json.restart.pending, false);
  } finally { await s.stop(); }
});

test('the themes’ paintings are served from art/ (WebP only), and nothing else there is', async () => {
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')));
  try {
    const dir = path.join(__dirname, '..', 'art');
    const one = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).find(f => /^[a-z0-9-]+\.webp$/.test(f));
    if (one) {
      const ok = await fetch(`${s.base}/art/${one}`);
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get('content-type'), 'image/webp');
    }
    for (const bad of ['/art/none-such.webp', '/art/src/isekai-dark.png', '/art/../server.js', '/art/..%2fserver.js', '/art/x.png', '/art/spots.json']) {
      const r = await fetch(`${s.base}${bad}`);
      assert.notEqual(r.status, 200, `${bad} must not be served`);
    }
  } finally { await s.stop(); }
});

test('the font pack and its licence are served from fonts/, and nothing else there is', async () => {
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')));
  try {
    const { FAMILIES } = require('../theme');
    for (const f of FAMILIES.flatMap(x => x.faces.map(fc => fc[0]))) {
      const r = await fetch(`${s.base}/fonts/${f}.woff2`);
      assert.equal(r.status, 200, `${f}.woff2`);
      assert.equal(r.headers.get('content-type'), 'font/woff2');
      assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString('latin1'), 'wOF2', `${f}.woff2 is a WOFF2 file`);
    }
    const ofl = await fetch(`${s.base}/fonts/OFL.txt`);
    assert.equal(ofl.status, 200);
    assert.match(ofl.headers.get('content-type'), /^text\/plain/);
    const text = await ofl.text();
    const notices = text.split('SIL OPEN FONT LICENSE')[0];
    // Each family is named on a notice line, alone ("Inter: Copyright …") or with its relatives ("Alegreya and Alegreya SC: …").
    const named = notices.split('\n').filter(l => /: Copyright/.test(l)).map(l => l.split(': Copyright')[0].split(/, | and /));
    for (const f of FAMILIES) assert.ok(named.some(n => n.includes(f.name)), `OFL.txt has ${f.name}'s notice`);
    for (const bad of ['/fonts/none-such.woff2', '/fonts/../server.js', '/fonts/..%2fserver.js', '/fonts/OFL.md', '/fonts/inter.ttf']) {
      const r = await fetch(`${s.base}${bad}`);
      assert.notEqual(r.status, 200, `${bad} must not be served`);
    }
  } finally { await s.stop(); }
});

test('page scripts are served from ui/, and nothing else is', async () => {
  const s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-')));
  try {
    const ok = await fetch(`${s.base}/ui/chat.js`);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type'), /javascript/);
    for (const bad of ['/ui/../server.js', '/ui/..%2fserver.js', '/ui/x.json', '/lib/chat.js', '/accounts.json']) {
      const r = await fetch(`${s.base}${bad}`);
      assert.notEqual(r.status, 200, `${bad} must not be served`);
    }
  } finally { await s.stop(); }
});

test('push: a paired phone signs up for notifications; Allow/Deny needs its one-time token; removing the phone stops them', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  const s = await startServer(dataDir);
  try {
    const port = await freePort();
    assert.equal((await s.call('/api/phone', { enabled: true, port })).status, 200);
    const phone = `http://127.0.0.1:${port}`;
    // Before pairing: the worker and the manifest (nothing private), and nothing else.
    const sw = await fetch(`${phone}/sw.js`);
    assert.equal(sw.status, 200); assert.match(await sw.text(), /notificationclick/);
    assert.equal((await (await fetch(`${phone}/manifest.webmanifest`)).json()).display, 'standalone');
    assert.equal((await fetch(`${phone}/api/push`)).status, 401);
    // Pair, as the phone does.
    const { code } = (await s.call('/api/phone/pair', {})).json;
    const p = await fetch(`${phone}/pair?code=${code}&name=Test`, { redirect: 'manual' });
    const cookie = p.headers.get('set-cookie').split(';')[0];
    const html = await (await fetch(`${phone}/`, { headers: { cookie } })).text();
    const token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
    const call = async (q, body, { tok = true } = {}) => {
      const r = await fetch(phone + q, { method: body ? 'POST' : 'GET', headers: { cookie, ...(tok ? { 'x-switcher-token': token } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, json: await r.json().catch(() => null) };
    };
    const st = (await call('/api/push')).json;
    assert.equal(st.phone, true); assert.equal(st.subscribed, false); assert.match(st.key, /^B[\w-]{80,}$/);
    const ua = require('crypto').createECDH('prime256v1'); ua.generateKeys();
    const subscription = { endpoint: 'https://push.example.invalid/sub/1', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: require('crypto').randomBytes(16).toString('base64url') } };
    assert.equal((await call('/api/push/subscribe', { subscription, prefs: { levels: {}, tz: 'Europe/London' } })).status, 200);
    assert.equal((await call('/api/push')).json.subscribed, true);
    assert.equal((await s.call('/api/phone')).json.pushPhones, 1, 'the PC sees it');
    assert.equal((await s.call('/api/push/subscribe', { subscription })).status, 403, 'only a phone signs itself up');
    // The notification's buttons send no page token; a wrong or used one-time token is refused.
    assert.equal((await call('/api/push/act', { token: 'nope', decision: 'allow' }, { tok: false })).status, 410);
    assert.equal((await call('/api/push/reply', { token: 'nope', text: 'hi' }, { tok: false })).status, 410, 'a reply from a notification needs its one-time token');
    assert.equal((await call('/api/push/subscribe', { subscription }, { tok: false })).status, 403, 'everything else still needs the page’s token');
    // The Android app's connection: the phone's pairing lets it in (no page token), and it hears tests.
    assert.equal((await fetch(`${phone}/api/notify/stream`)).status, 401, 'not without pairing');
    const ac = new AbortController();
    const stream = await fetch(`${phone}/api/notify/stream?since=0`, { headers: { cookie }, signal: ac.signal });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    const reader = stream.body.getReader(), dec = new TextDecoder();
    let got = '';
    const until = async re => { const t0 = Date.now(); while (!re.test(got) && Date.now() - t0 < 5000) { const { value, done } = await reader.read(); if (done) break; got += dec.decode(value); } return re.test(got); };
    assert.ok(await until(/"kind":"hello"/), got);
    assert.equal((await call('/api/notify/prefs', { prefs: { levels: { abc: 'off' }, quiet: { on: true, from: '22:00', to: '07:00' }, tz: 'Europe/London' } })).status, 200);
    assert.deepEqual((await s.call('/api/phone')).json.appsListening.length, 1, 'the PC sees the app listening');
    assert.equal((await call('/api/notify/test', {})).json.ok, true);
    assert.ok(await until(/"kind":"test"/), got);
    ac.abort();
    // The app can tell when the PC has a newer version of it.
    const hello = await (await fetch(`${phone}/hello`)).json();
    assert.ok(hello.apk === null || Number.isInteger(hello.apk.code), JSON.stringify(hello));
    // Removing the phone stops its notifications.
    const id = (await s.call('/api/phone')).json.devices[0].id;
    assert.equal((await s.call('/api/phone/forget', { id })).json.pushPhones, 0);
    assert.equal((await call('/api/push')).status, 401);
    // Tailscale's status reads either way (installed or not).
    assert.equal((await s.call('/api/phone/tailscale')).status, 200);
    assert.equal((await call('/api/phone/tailscale')).status, 401);
  } finally { await s.stop(); }
});

test('drafts: what you were writing in a chat is kept for your other devices, the newest wins', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  const s = await startServer(dataDir);
  try {
    const id = 'c6e577cb-c6e5-46e5-ae57-c6e577cbc6e5';
    assert.equal((await s.call('/api/draft', { id, text: 'Half a thought', at: 2000 })).status, 200);
    assert.deepEqual((await s.call(`/api/draft?id=${id}`)).json, { text: 'Half a thought', at: 2000 });
    await s.call('/api/draft', { id, text: 'An older one', at: 1000 });
    assert.equal((await s.call(`/api/draft?id=${id}`)).json.text, 'Half a thought', 'an older draft doesn’t replace a newer one');
    await s.call('/api/draft', { id, text: '', at: 3000 });
    assert.equal((await s.call(`/api/draft?id=${id}`)).json.text, '', 'sent (or emptied): gone');
    await s.call('/api/draft', { id, text: 'Half a thought, saved late', at: 2500 });
    assert.equal((await s.call(`/api/draft?id=${id}`)).json.text, '', 'a save from before it was sent, arriving after, doesn’t bring it back');
    assert.deepEqual((await s.call('/api/drafts')).json, { drafts: [] });
    assert.equal((await s.call('/api/draft', { id: '../x', text: 'x' })).status, 400);
  } finally { await s.stop(); }
});

test('alerts: one window rings for each thing, the first to ask', { timeout: 30000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-claims-'));
  const s = await startServer(dir, { home: dir });
  t.after(async () => { await s.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const claim = async id => (await s.call('/api/alerts/claim', { id })).json;
  assert.deepEqual(await claim('needs:abc:r1'), { ring: true }, 'the first window to ask rings');
  assert.deepEqual(await claim('needs:abc:r1'), { ring: false }, 'the next doesn’t');
  assert.deepEqual(await claim('needs:abc:r2'), { ring: true }, 'something new rings again');
  assert.equal((await s.call('/api/alerts/claim', {})).status, 400);
});

test('its own settings stay with it: what it starts doesn’t inherit its data folder or port', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-srv-'));
  // Every program the app starts is noted, with whether it was handed the app's own settings.
  const seen = path.join(dir, 'spawned.txt');
  const preload = path.join(dir, 'watch-spawn.cjs');
  fs.writeFileSync(preload, `const cp = require('child_process'), fs = require('fs');
for (const f of ['spawn', 'execFile', 'exec']) { const real = cp[f]; cp[f] = function (...a) { const o = a.find(x => x && typeof x === 'object' && !Array.isArray(x)) || {}; const env = o.env || process.env; fs.appendFileSync(${JSON.stringify(seen)}, Object.keys(env).filter(k => /^SWITCHER_/.test(k)).join(',') + '\\n'); return real.apply(this, a); }; }`);
  const s = await startServer(dir, { preload });
  try {
    await s.call('/api/health');   // runs claude --version, among others
    const lines = fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').split('\n').filter(l => l !== '') : [];
    assert.ok(fs.existsSync(seen), 'it started something');
    assert.deepEqual(lines, [], 'nothing it started was given SWITCHER_ settings');
  } finally { await s.stop(); }
});
