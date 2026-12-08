// Full access for every agent on the real server, in a pretend computer (tests/fake-world.js, Windows for now): new
// chats start where each assistant's default says (Gemini's now its own), the switch moves the open ones to full access
// and back, chats opened while it's on start in full access, a mode picked by hand stays, and Plan stays Plan.
const test = require('node:test');
const assert = require('node:assert/strict');

test('full access: open chats switch and come back; new ones start in it; Plan and a hand-picked mode stay', { skip: process.platform !== 'win32', timeout: 240000 }, async t => {
  const { build } = require('./fake-world');
  const w = await build();
  t.after(() => w.done());
  const token = (await (await fetch(w.base)).text()).match(/TOKEN = '([a-f0-9]+)'/)[1];
  const call = async (p, body) => { const r = await fetch(w.base + p.replace(/^\//, ''), { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const acct = (await call('/api/state')).json.accounts[0].id;
  // (Each assistant's sign-in is checked a moment after start: until then it says to sign in.)
  const open = async extra => {
    let o = null;
    for (let i = 0; i < 40; i++) { o = await call('/api/chat/open', { mode: 'new', cwd: w.tavern, ...extra }); if ((o.json && o.json.key) || !/signin|install/.test((o.json && o.json.reason) || '')) break; await sleep(500); }
    assert.ok(o.json && o.json.key, `opened: ${JSON.stringify(o.json)}`);
    return o.json.key;
  };
  const mode = async key => (await call('/api/chat/attach', { key })).json.permissionMode;

  const claude = await open({ account: acct });
  const gemini = await open({ provider: 'gemini' });
  const planned = await open({ account: acct, permissionMode: 'plan' });
  assert.equal(await mode(claude), 'auto', 'Claude: the app’s default');
  assert.equal(await mode(gemini), 'accept-edits', 'Gemini: like Claude’s (not Skip all checks), so Edit files');

  // On: the open chats that ask first switch; Plan stays.
  const on = await call('/api/full-access', { on: true });
  assert.equal(on.status, 200);
  assert.equal(on.json.on, true); assert.equal(on.json.switched, 2);
  assert.equal(on.json.prefs.fullAccess, true);
  assert.equal(await mode(claude), 'bypassPermissions');
  assert.equal(await mode(gemini), 'full');
  assert.equal(await mode(planned), 'plan', 'Plan is what a chat is for, not asking: it stays');
  // Opened while it's on: in full access from the start.
  const later = await open({ provider: 'gemini' });
  const codex = await open({ provider: 'codex' });
  assert.equal(await mode(later), 'full');
  assert.equal(await mode(codex), 'full');
  // A mode picked by hand is yours: off leaves it.
  await call('/api/chat/mode', { key: later, mode: 'plan' });

  // Off: back to how they were.
  const off = await call('/api/full-access', { on: false });
  assert.equal(off.json.on, false);
  assert.equal(await mode(claude), 'auto');
  assert.equal(await mode(gemini), 'accept-edits');
  assert.equal(await mode(later), 'plan', 'picked by hand: stays');
  assert.equal(await mode(planned), 'plan');
  assert.equal((await call('/api/state')).json.prefs.fullAccess, false);
  // Saying neither on nor off is refused.
  assert.equal((await call('/api/full-access', { on: 'yes' })).status, 400);
  // New Gemini chats can have their own default. (In another project: a mode picked by hand is kept for its project too.)
  assert.equal((await call('/api/prefs', { geminiMode: 'full' })).json.prefs.geminiMode, 'full');
  assert.equal(await mode(await open({ provider: 'gemini', cwd: w.courier })), 'full');
  assert.equal((await call('/api/prefs', { geminiMode: 'nonsense' })).status, 400);
});
