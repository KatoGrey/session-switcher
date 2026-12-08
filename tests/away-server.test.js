// While you were away on the real server, in a pretend computer (tests/fake-world.js, Windows for now): after a Claude, a
// Codex and a Gemini reply, GET /api/away/recap counts them with their time and Codex's written lines, and lists each chat
// with its assistant, project and last words, along with the chats written to in the window. (tests/demo.js answers for
// the server in the browser suites, so they can't show the route exists, or that what it reads is there.)
const test = require('node:test');
const assert = require('node:assert/strict');

test('the replies, their time and lines, and the chats that did something, between two times', { skip: process.platform !== 'win32', timeout: 240000 }, async t => {
  const { build } = require('./fake-world');
  const w = await build();
  t.after(() => w.done());
  const token = (await (await fetch(w.base)).text()).match(/TOKEN = '([a-f0-9]+)'/)[1];
  const call = async (p, body) => { const r = await fetch(w.base + p.replace(/^\//, ''), { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const since = Date.now() - 3600e3;
  const recap = async (from = since, until = Date.now()) => call(`/api/away/recap?since=${from}&until=${until}`);

  // Before anything ran here: the fake world's chats written in the last hour (in a terminal, say), and no replies.
  const first = await recap();
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.replies, 0);
  // (Their files were all written just now: when the last reply was written is what counts.)
  const listed = id => first.json.chats.some(c => c.id === id);
  assert.ok(listed(w.ids.quest) && listed(w.ids.route), `the chats with a reply 30 and 45 minutes ago: ${JSON.stringify(first.json.chats.map(c => c.title))}`);
  assert.ok(!listed(w.ids.art) && !listed(w.ids.save), 'not the ones whose last reply was hours or days ago');
  assert.ok(Array.isArray(first.json.chats) && typeof first.json.total === 'number' && first.json.counts, 'the shape the card reads');
  // An empty window long ago: nothing.
  const old = await recap(Date.now() - 10 * 864e5, Date.now() - 9 * 864e5);
  assert.equal(old.json.empty, true, JSON.stringify(old.json));
  assert.equal((await recap(Date.now(), Date.now() - 1000)).status, 400, 'a window that ends before it starts');

  const acct = (await call('/api/state')).json.accounts[0].id;
  const keys = {};
  const send = async (name, open, text) => {
    let o = null;
    for (let i = 0; i < 40; i++) { o = await call('/api/chat/open', { mode: 'new', cwd: w.tavern, ...open }); if ((o.json && o.json.key) || !/signin|install/.test((o.json && o.json.reason) || '')) break; await sleep(500); }
    assert.ok(o.json && o.json.key, `opened: ${JSON.stringify(o.json)}`);
    keys[name] = o.json.key;
    await sleep(1200);
    assert.equal((await call('/api/chat/send', { key: o.json.key, text })).status, 200);
  };
  await send('claude', { account: acct }, 'Say hello');
  await send('codex', { provider: 'codex' }, 'Please write the notes file');
  await send('gemini', { provider: 'gemini' }, 'Say hello');
  let r = null;
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    r = (await recap()).json;
    const provs = new Set(r.chats.filter(c => c.state === 'done' && c.source === 'app').map(c => c.provider));
    if (r.replies >= 3 && r.add >= 1 && ['claude', 'codex', 'gemini'].every(p => provs.has(p))) break;
  }
  assert.ok(r.replies >= 3, `three replies: ${JSON.stringify(r)}`);
  assert.ok(r.ms > 0, 'with their time');
  assert.ok(r.add >= 1 && r.files >= 1, `Codex’s file counts as lines changed: ${JSON.stringify(r)}`);
  const mine = r.chats.filter(c => c.source === 'app');
  for (const p of ['claude', 'codex', 'gemini']) {
    const c = mine.find(x => x.provider === p);
    assert.ok(c, `the ${p} chat is listed: ${JSON.stringify(r.chats)}`);
    assert.equal(c.state, 'done');
    assert.equal(c.folder, 'Starfall Tavern');
    assert.ok(c.at > since && c.at <= Date.now(), 'when it finished');
    assert.ok(c.title, 'with a title');
  }
  assert.ok(mine.some(c => c.said), `with their last words: ${JSON.stringify(mine)}`);
  assert.ok(r.chats.every(c => ['claude', 'codex', 'gemini', 'cursor'].includes(c.provider)), 'only the four assistants');
  assert.equal(r.total, r.chats.length + r.more);
  // The day totals kept each reply's conversation (so a chat that's closed by morning is still listed): they're on disk.
  const fs = require('fs'), path = require('path');
  await sleep(2500);   // (saved a moment after the reply)
  const kept = JSON.parse(fs.readFileSync(path.join(w.W, 'data', 'day-totals.json'), 'utf8'));
  assert.ok(kept.spans.filter(s => typeof s[2] === 'string').length >= 3, `spans with their conversations: ${JSON.stringify(kept.spans)}`);
  assert.ok(kept.lines.length >= 1, 'and lines changed, reply by reply');
});
