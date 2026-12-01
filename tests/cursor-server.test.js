'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { build } = require('./fake-world');

test('Cursor works through Setup, normal and Lite chat routes, history, and project MCP', {
  skip: process.platform !== 'win32' || !!process.versions.electron, timeout: 60000,
}, async () => {
  const w = await build();
  try {
    const bin = path.join(w.home, 'AppData', 'Local', 'cursor-agent');
    fs.mkdirSync(bin, { recursive: true });
    const psQuote = s => "'" + s.replaceAll("'", "''") + "'";
    fs.writeFileSync(path.join(bin, 'cursor-agent.ps1'), `& ${psQuote(process.execPath)} ${psQuote(path.join(__dirname, 'fixtures', 'cursor-agent.js'))} @args\nexit $LASTEXITCODE\n`);
    const token = (await (await fetch(w.base)).text()).match(/TOKEN = '([a-f0-9]+)'/)[1];
    const api = async (route, body) => {
      const resp = await fetch(new URL(route, w.base), { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const json = await resp.json(); assert.equal(resp.status, 200, JSON.stringify(json)); return json;
    };
    const until = async fn => {
      for (let i = 0; i < 150; i++) { const val = await fn(); if (val) return val; await new Promise(r => setTimeout(r, 100)); }
      assert.fail('Cursor server operation did not finish');
    };
    assert.equal((await api('/api/state')).cursor.enabled, false);
    const setup = await api('/api/cursor/settings', { enabled: true });
    assert.equal(setup.cursor.signedIn, true);
    assert.equal((await api('/api/cursor/login', {})).dryRun, true);
    assert.equal((await api('/api/lite/state')).cursor, true);
    const info = await api('/api/chat/open', { cwd: w.tavern, mode: 'new', provider: 'cursor' });
    assert.equal(info.provider, 'cursor'); assert.equal(info.accountId, 'cursor');
    await api('/api/chat/send', { key: info.key, text: 'server fixture' });
    await until(async () => (await api('/api/chat/attach', { key: info.key })).state === 'ready');
    const history = await api(`/api/chat/history?id=${info.sessionId}&provider=cursor&lite=1`);
    assert.ok(history.items.some(x => x.blocks?.some(b => b.text === 'server fixture')));
    assert.ok((await api('/api/lite/state')).chats.some(c => c.id === info.sessionId && c.provider === 'cursor'));
    const tools = await api(`/api/tools?cwd=${encodeURIComponent(w.tavern)}`);
    assert.equal(tools.cursorOn, true);
    const slug = 'audit' + Date.now(), accountId = 'cursor-' + slug;
    const auth = await api('/api/cursor/settings', { addAccount: slug, name: 'Audit' });
    assert.equal(auth.cursor.accounts.find(a => a.id === accountId).signedIn, false);
    const task = await api('/api/tasks', { action: 'add', task: { provider: 'cursor', cwd: w.tavern, accountId, prompt: 'Wait for this account' } });
    const queued = (await api('/api/tasks')).tasks.find(t => t.id === task.task.id);
    assert.equal(queued.state, 'queued'); assert.equal(queued.why, 'account');
    assert.equal((await api('/api/lite/state')).appPermissions.cursor, 'agent');
    await api('/api/prefs', { claudeMode: 'bypassPermissions' });
    assert.equal((await api('/api/lite/state')).appPermissions.cursor, 'full', 'follows Skip all checks');
    const free = await api('/api/chat/open', { cwd: w.tavern, mode: 'new', provider: 'cursor' });
    assert.equal(free.permissionMode, 'full');
    assert.equal(free.modes[0].value, 'full');
    const mate = await api('/api/chat/open', { cwd: w.courier, mode: 'new', provider: 'claude', account: 'two', permissionMode: 'bypassPermissions' });
    assert.equal((await api('/api/chat/companion', { key: mate.key, kind: 'cursor' })).permissionMode, 'full', 'a partner follows the chat');
    await api('/api/chat/stop', { key: mate.key });
    await api('/api/chat/stop', { key: free.key });
    await api('/api/prefs', { cursorMode: 'plan' });
    const chosen = await api('/api/chat/open', { cwd: w.tavern, mode: 'new', provider: 'cursor' });
    assert.equal(chosen.permissionMode, 'plan', 'the choice in Setup wins');
    await api('/api/chat/stop', { key: chosen.key });
    const refused = async (route, body) => {
      const resp = await fetch(new URL(route, w.base), { method: 'POST', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: resp.status, text: await resp.text() };
    };
    for (const [route, body] of [['/api/open', { sessionId: info.sessionId }], ['/api/command', { sessionId: info.sessionId }], ['/api/chat/to-terminal', { key: info.key }], ['/api/new', { provider: 'cursor', cwd: w.tavern }]]) {
      const r = await refused(route, body);
      assert.equal(r.status, 400, route + ': ' + r.text); assert.match(r.text, /inside Session Switcher/);
    }
    assert.notEqual((await api('/api/chat/attach', { key: info.key })).state, 'ended', 'a refused move leaves the chat running');
    assert.equal((await refused('/api/cursor/import', { cwd: w.tavern, id: 'x' })).status, 404);
    await api('/api/chat/stop', { key: info.key });
    const resumed = await api('/api/chat/open', { sessionId: info.sessionId, mode: 'resume' });
    assert.equal(resumed.sessionId, info.sessionId);
  } finally { await w.done(); }
});
