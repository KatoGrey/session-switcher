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

  // (Accept edits: a Gemini partner follows it as Edit files.)
  await call('/api/chat/mode', { key: claude, mode: 'acceptEdits' });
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
  // A partner brought in while it's on (Gemini in the Claude chat): full access, and back with its chat when it's off.
  const sent = await call('/api/chat/send', { key: claude, text: 'Say hello', to: 'partner', kind: 'gemini' });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const mate = { key: sent.json.key };
  assert.ok(mate.key && mate.key !== claude, 'the Gemini partner started');
  assert.equal(await mode(mate.key), 'full');

  // Off: back to how they were.
  const off = await call('/api/full-access', { on: false });
  assert.equal(off.json.on, false);
  assert.equal(await mode(claude), 'acceptEdits');
  assert.equal(await mode(gemini), 'accept-edits');
  assert.equal(await mode(mate.key), 'accept-edits', 'the partner follows its chat back (Claude’s Accept edits: Gemini’s Edit files)');
  assert.equal(await mode(later), 'plan', 'picked by hand: stays');
  assert.equal(await mode(planned), 'plan');
  assert.equal((await call('/api/state')).json.prefs.fullAccess, false);
  // Saying neither on nor off is refused.
  assert.equal((await call('/api/full-access', { on: 'yes' })).status, 400);
  // A chat that Claude won't move back is counted and named, not called back: it still has full access. Turning it
  // off again (once Claude agrees) brings it back.
  assert.equal((await call('/api/full-access', { on: true })).json.on, true);
  assert.equal(await mode(claude), 'bypassPermissions');
  const refuse = require('path').join(w.home, '.claude', 'refuse-modes');
  require('fs').writeFileSync(refuse, '1');
  const stuck = await call('/api/full-access', { on: false });
  assert.equal(stuck.status, 200);
  assert.equal(stuck.json.failed, 1, JSON.stringify(stuck.json));
  assert.equal(stuck.json.failedTitles.length, 1);
  assert.equal(await mode(claude), 'bypassPermissions', 'still unrestricted, and said so');
  require('fs').rmSync(refuse);
  const again = await call('/api/full-access', { on: false });
  assert.equal(again.json.failed, 0);
  assert.equal(await mode(claude), 'acceptEdits');
  // New Gemini chats can have their own default. (In another project: a mode picked by hand is kept for its project too.)
  assert.equal((await call('/api/prefs', { geminiMode: 'full' })).json.prefs.geminiMode, 'full');
  assert.equal(await mode(await open({ provider: 'gemini', cwd: w.courier })), 'full');
  assert.equal((await call('/api/prefs', { geminiMode: 'nonsense' })).status, 400);
});

test('full access off: a chat mid-reply that keeps it until the reply ends is counted apart, and told so', { skip: process.platform !== 'win32', timeout: 240000 }, async t => {
  const { build } = require('./fake-world');
  const w = await build();
  t.after(() => w.done());
  const token = (await (await fetch(w.base)).text()).match(/TOKEN = '([a-f0-9]+)'/)[1];
  const call = async (p, body) => { const r = await fetch(w.base + p.replace(/^\//, ''), { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const open = async extra => {
    let o = null;
    for (let i = 0; i < 40; i++) { o = await call('/api/chat/open', { mode: 'new', cwd: w.tavern, ...extra }); if ((o.json && o.json.key) || !/signin|install/.test((o.json && o.json.reason) || '')) break; await sleep(500); }
    assert.ok(o.json && o.json.key, `opened: ${JSON.stringify(o.json)}`);
    return o.json.key;
  };
  const attach = async key => (await call('/api/chat/attach', { key })).json;
  // Headless runs: agy is started with --dangerously-skip-permissions for the whole reply.
  assert.equal((await call('/api/gemini/settings', { transport: 'stream' })).status, 200);
  const busy = await open({ provider: 'gemini' });
  const idle = await open({ provider: 'gemini' });
  const on = await call('/api/full-access', { on: true });
  assert.equal(on.json.switched, 2);
  const sent = await call('/api/chat/send', { key: busy, text: 'be slow' });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const off = await call('/api/full-access', { on: false });
  assert.equal(off.json.back, 1, JSON.stringify(off.json));
  assert.equal(off.json.backLater, 1, 'the one mid-reply goes back when its reply ends');
  assert.equal(off.json.failed, 0);
  assert.equal((await attach(idle)).permissionMode, 'accept-edits');
  const b = await attach(busy);
  assert.equal(b.permissionMode, 'accept-edits', 'its mode is back for the next message');
  // What the chat shows (its replay, read to its end).
  const ctl = new AbortController();
  const r = await fetch(`${w.base}api/chat/events?key=${encodeURIComponent(busy)}&token=${token}`, { signal: ctl.signal });
  let text = '';
  for await (const chunk of r.body) { text += Buffer.from(chunk).toString('utf8'); if (text.includes('event: replayed')) break; }
  ctl.abort();
  const shown = text.split('\n').filter(l => l.startsWith('data: ')).map(l => { try { return JSON.parse(l.slice(6)); } catch { return {}; } });
  assert.ok(shown.some(e => e.kind === 'notice' && /keeps it until it ends/.test(e.text || '')), 'the chat says its reply keeps Full access until it ends');
  await call('/api/chat/interrupt', { key: busy });
});
