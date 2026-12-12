'use strict';
// The Commander on the real server, in a pretend computer (tests/fake-world.js, Windows for now): two Commander sends
// to a chat that isn't running, at the same moment as the window opening it, start one Claude for it (not two writing
// to the same conversation), and two opens of the Commander itself start one Commander.
const test = require('node:test');
const assert = require('node:assert/strict');

test('commander: opens at the same moment start each conversation once', { skip: process.platform !== 'win32', timeout: 240000 }, async t => {
  const { build } = require('./fake-world');
  const w = await build();
  t.after(() => w.done());
  const token = (await (await fetch(w.base)).text()).match(/TOKEN = '([a-f0-9]+)'/)[1];
  const call = async (p, body) => { const r = await fetch(w.base + p.replace(/^\//, ''), { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // (Each assistant's sign-in is checked a moment after start.)
  for (let i = 0; i < 40; i++) { const s = (await call('/api/state')).json; if (s && s.accounts && s.accounts[0] && !/signin/.test(JSON.stringify(s.accounts[0].problem || ''))) break; await sleep(500); }
  const appChats = async id => (await call('/api/activity')).json.list.filter(x => x.source === 'app' && x.sessionId && x.sessionId.toLowerCase() === id.toLowerCase());

  const id = w.ids.art, account = (await call('/api/state')).json.accounts[0].id;
  const [a, b, c] = await Promise.all([
    call('/api/commander/tool/send', { id, text: 'One' }),
    call('/api/commander/tool/send', { id, text: 'Two' }),
    call('/api/chat/open', { mode: 'resume', sessionId: id, account }),
  ]);
  assert.equal(a.status, 200, JSON.stringify(a.json)); assert.equal(b.status, 200, JSON.stringify(b.json)); assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.ok(!(a.json.opened && b.json.opened), 'only one of the sends opened it');
  assert.equal((await appChats(id)).length, 1, 'one chat for the conversation');

  const [x, y] = await Promise.all([call('/api/commander/open', {}), call('/api/commander/open', {})]);
  assert.equal(x.status, 200, JSON.stringify(x.json)); assert.equal(y.status, 200, JSON.stringify(y.json));
  assert.equal(x.json.key, y.json.key, 'one Commander');

  const sendTo = async (key, text) => {
    const sent = await call('/api/chat/send', { key, text });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    for (let i = 0; i < 100; i++) {
      const current = (await call('/api/commander')).json;
      if (current.live?.key === key && current.sessionId && current.live.state === 'ready') return current.sessionId;
      await sleep(100);
    }
    assert.fail('The Commander did not save its new session');
  };
  const firstId = await sendTo(x.json.key, 'First Commander only');
  const fresh = await call('/api/commander/open', { fresh: true });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.json.key, x.json.key, 'fresh replaces the running Commander');
  assert.equal(fresh.json.sessionId, null);
  assert.equal((await call('/api/commander')).json.sessionId, null, 'the old id cannot resume before the first message');
  assert.equal((await call('/api/commander/open', {})).json.key, fresh.json.key);
  const another = await call('/api/commander/open', { fresh: true });
  assert.notEqual(another.json.key, fresh.json.key, 'fresh also works before the first message');
  const secondId = await sendTo(another.json.key, 'Second Commander only');
  assert.notEqual(secondId, firstId);
  assert.equal((await call('/api/commander/open', {})).json.key, another.json.key);
  for (const [id, own, other] of [[firstId, 'First', 'Second'], [secondId, 'Second', 'First']]) {
    const h = await call('/api/chat/history?id=' + id);
    assert.equal(h.status, 200);
    const text = JSON.stringify(h.json.items);
    assert.ok(text.includes(own + ' Commander only') && !text.includes(other + ' Commander only'), text);
  }
});
