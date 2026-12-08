// The hub's day totals on the real server, in a pretend computer (tests/fake-world.js, Windows for now): a Claude, a Codex
// and a Gemini reply each count as a reply with its time, the file Codex writes counts as lines changed, and Gemini's
// usage is added to today's tokens. (tests/demo.js answers for the server in the browser suites, so they can't show it.)
const test = require('node:test');
const assert = require('node:assert/strict');

test('a Claude, a Codex and a Gemini reply count toward today, with Codex’s written lines and Gemini’s tokens', { skip: process.platform !== 'win32', timeout: 240000 }, async t => {
  const { build } = require('./fake-world');
  const w = await build();
  t.after(() => w.done());
  const token = (await (await fetch(w.base)).text()).match(/TOKEN = '([a-f0-9]+)'/)[1];
  const call = async (p, body) => { const r = await fetch(w.base + p.replace(/^\//, ''), { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const days = async () => (await call('/api/lite/days')).json;
  const before = await days();
  assert.equal(before.work.today.turns, 0);
  const acct = (await call('/api/state')).json.accounts[0].id;
  const send = async (open, text) => {
    // (Each assistant's sign-in is checked a moment after start: until then it says to sign in.)
    let o = null;
    for (let i = 0; i < 40; i++) { o = await call('/api/chat/open', { mode: 'new', cwd: w.tavern, ...open }); if ((o.json && o.json.key) || !/signin|install/.test((o.json && o.json.reason) || '')) break; await sleep(500); }
    assert.ok(o.json && o.json.key, `opened: ${JSON.stringify(o.json)}`);
    await sleep(1200);
    assert.equal((await call('/api/chat/send', { key: o.json.key, text })).status, 200);
  };
  await send({ account: acct }, 'Say hello');
  await send({ provider: 'codex' }, 'Please write the notes file');
  await send({ provider: 'gemini' }, 'Say hello');
  let after = null;
  // (Lines changed come once the reply's files are compared, a moment after it ends: on a busy machine, many moments; with
  // every test file running at once, over a minute.)
  for (let i = 0; i < 300; i++) { await sleep(500); after = await days(); if (after.work.today.turns >= 3 && after.work.today.add >= 1 && after.work.today.gemini) break; }
  assert.ok(after.work.today.turns >= 3, `three replies: ${JSON.stringify(after.work.today)}`);
  assert.ok(after.work.today.add >= 1 && after.work.today.files >= 1, 'Codex’s file counts as lines changed');
  assert.equal(after.work.today.gemini, 107, 'Gemini’s usage: 100 in, 7 out');
  assert.equal(after.today.gemini, 107, 'and it’s in today’s tokens');
  assert.ok(after.week, 'last week comes too');
});
