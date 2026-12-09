// Full access for every agent (lib/fullaccess.js): which mode each chat gets, which requests answer themselves, and
// where new Gemini chats start.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FULL, fullFor, allowsItself, geminiDefault } = require('../lib/fullaccess');

test('full access: a mode that asks first becomes the assistant’s own full access; plan, read only and ask stay', () => {
  assert.equal(fullFor('claude', 'default'), 'bypassPermissions');
  assert.equal(fullFor('claude', 'acceptEdits'), 'bypassPermissions');
  assert.equal(fullFor('claude', 'auto'), 'bypassPermissions');
  assert.equal(fullFor(undefined, null), 'bypassPermissions', 'no mode yet: the default, which asks');
  assert.equal(fullFor('claude', 'plan'), null);
  assert.equal(fullFor('claude', 'bypassPermissions'), null, 'already full');
  assert.equal(fullFor('codex', 'agent'), 'full');
  assert.equal(fullFor('codex', 'ask'), 'full');
  assert.equal(fullFor('codex', 'read-only'), null);
  assert.equal(fullFor('gemini', 'accept-edits'), 'full');
  assert.equal(fullFor('gemini', 'plan'), null);
  assert.equal(fullFor('cursor', 'agent'), 'full');
  assert.equal(fullFor('cursor', 'ask'), null);
  assert.equal(fullFor('cursor', 'plan'), null);
  assert.equal(fullFor('gemini', 'accept-edits', { companion: true }), null, 'Companion’s chats only look things up');
  assert.deepEqual(FULL, { claude: 'bypassPermissions', codex: 'full', gemini: 'full', cursor: 'full' });
});

test('full access answers a tool’s request itself, never a question for you or a plan to approve', () => {
  assert.equal(allowsItself({ kind: 'permission', toolName: 'Bash' }), true);
  assert.equal(allowsItself({ kind: 'permission', toolName: 'mcp__latitude__run' }), true);
  assert.equal(allowsItself({ kind: 'permission', toolName: 'AskUserQuestion' }), false);
  assert.equal(allowsItself({ kind: 'permission', toolName: 'ExitPlanMode' }), false);
  assert.equal(allowsItself({ kind: 'permission', toolName: 'Cursor tool', questions: [{}] }), false);
  assert.equal(allowsItself({ kind: 'question' }), false);
});

test('new Gemini chats: the mode set for them, else like Claude’s (Skip all checks: Full access), else Edit files', () => {
  assert.equal(geminiDefault({ geminiMode: 'plan', claudeMode: 'bypassPermissions' }), 'plan');
  assert.equal(geminiDefault({ claudeMode: 'bypassPermissions' }), 'full');
  assert.equal(geminiDefault({ claudeMode: 'auto' }), 'accept-edits');
  assert.equal(geminiDefault({ geminiMode: 'nonsense', claudeMode: 'default' }), 'accept-edits');
  assert.equal(geminiDefault(null), 'accept-edits');
});

test('under full access a tool’s request is allowed as soon as it’s shown; a question waits for you', async () => {
  const { LiveChat } = require('../lib/chat');
  let on = true;
  const chat = new LiveChat({ cfg: {}, account: { id: 'a', name: 'A' }, cwd: process.cwd(), sessionId: 'x', autoAllow: (c, ev) => on && allowsItself(ev) });
  const answered = [];
  chat.answer = (id, a) => { answered.push([id, a.decision]); chat.pending.delete(id); };
  const ask = (id, extra) => { const ev = { kind: 'permission', requestId: id, ...extra }; chat.pending.set(id, { event: ev }); chat.emit(ev); return ev; };
  const tool = ask('r1', { toolName: 'Bash' });
  ask('r2', { toolName: 'AskUserQuestion', questions: [{ question: 'Which?' }] });
  ask('r3', { toolName: 'ExitPlanMode' });
  await new Promise(r => setImmediate(r));
  assert.deepEqual(answered, [['r1', 'allow']]);
  assert.equal(tool.autoAllowed, true, 'the card says it was allowed by full access');
  on = false;
  ask('r4', { toolName: 'Edit' });
  await new Promise(r => setImmediate(r));
  assert.equal(answered.length, 1, 'off: it waits for you');
});

test('under full access, a request whose automatic answer fails is shown again as a card to answer', async () => {
  const { LiveChat } = require('../lib/chat');
  const chat = new LiveChat({ cfg: {}, account: { id: 'a', name: 'A' }, cwd: process.cwd(), sessionId: 'x', autoAllow: (c, ev) => allowsItself(ev) });
  chat.log = () => {};
  const states = [];
  chat.setState = st => states.push(st);
  let tries = 0;
  chat.answer = () => { tries++; throw new Error('the pipe broke'); };
  const ev = { kind: 'permission', requestId: 'r1', toolName: 'Bash' };
  chat.pending.set('r1', { event: ev });
  chat.emit(ev);
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  const shown = chat.buffer.filter(e => e.kind === 'permission' && e.requestId === 'r1');
  assert.equal(shown.length, 2, 'shown again');
  assert.equal(shown[0].autoAllowed, true);
  assert.ok(!shown[1].autoAllowed, 'the second time, as a card (ui/chat-live.js skips autoAllowed ones)');
  assert.equal(shown[1].toolName, 'Bash');
  assert.equal(tries, 1, 'not tried by itself again');
  assert.equal(chat.pending.get('r1').event, shown[1], 'the hub and a reopened chat show the card too');
  assert.equal(states.pop(), 'waiting');
  // Answered meanwhile (nothing pending): nothing shown again.
  const done = { kind: 'permission', requestId: 'r2', toolName: 'Bash' };
  chat.answer = id => { tries++; chat.pending.delete(id); throw new Error('late'); };
  chat.pending.set('r2', { event: done });
  chat.emit(done);
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(chat.buffer.filter(e => e.requestId === 'r2').length, 1);
});

test('a side question shows no Allow for a request allowed by itself, and one request finishing leaves another waiting', () => {
  const vm = require('node:vm');
  const code = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'ui', 'chat-aside.js'), 'utf8');
  const ctx = { $c: () => null, requestAnimationFrame: () => 0, document: {} };
  vm.createContext(ctx);
  vm.runInContext(`${code}\nthis.Aside = Aside; this.asideEvent = asideEvent;`, ctx);
  const { Aside, asideEvent } = ctx;
  asideEvent({ kind: 'permission', requestId: 'auto', toolName: 'Bash', autoAllowed: true });
  assert.equal(Aside.perm, undefined, 'allowed by itself: nothing to press');
  asideEvent({ kind: 'permission', requestId: 'r1', toolName: 'Bash' });
  asideEvent({ kind: 'permission_done', requestId: 'auto', decision: 'allow' });
  assert.equal(Aside.perm && Aside.perm.requestId, 'r1', 'another request finishing leaves this one');
  asideEvent({ kind: 'permission_cancel', requestId: 'other' });
  assert.equal(Aside.perm && Aside.perm.requestId, 'r1');
  asideEvent({ kind: 'permission_done', requestId: 'r1', decision: 'allow' });
  assert.equal(Aside.perm, null);
});

test('full access answers only for chats in a mode it covers: Plan, Read only and Ask keep asking', () => {
  const { answersFor } = require('../lib/fullaccess');
  assert.equal(answersFor('claude', 'bypassPermissions'), true);
  assert.equal(answersFor('claude', 'acceptEdits'), true);
  assert.equal(answersFor('claude', 'plan'), false);
  assert.equal(answersFor('codex', 'read-only'), false);
  assert.equal(answersFor('gemini', 'plan'), false);
  assert.equal(answersFor('cursor', 'ask'), false);
  assert.equal(answersFor('cursor', 'full'), true);
});

test('full access off: the toast says which chats went back and which go back when their current reply ends', async () => {
  const vm = require('node:vm');
  const code = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'ui', 'fullaccess.js'), 'utf8');
  const said = async r => {
    const toasts = [];
    const ctx = { S: { prefs: { fullAccess: true } }, $: () => null, store: () => '1', document: { addEventListener() {} }, plural: (n, w, many) => `${n} ${n === 1 ? w : (many || `${w}s`)}`,
      api: async () => ({ prefs: { fullAccess: false }, failed: 0, ...r }), toast: t => toasts.push(t), appConfirm: async () => true };
    vm.createContext(ctx);
    vm.runInContext(`${code}\nthis.FullAccess = FullAccess;`, ctx);
    await ctx.FullAccess.set(false);
    return toasts[0];
  };
  assert.equal(await said({ back: 3, backLater: 1 }), 'Full access is off. 3 chats went back to how they were; 1 goes back when its current reply ends.');
  assert.equal(await said({ back: 0, backLater: 2 }), 'Full access is off. 2 chats go back when their current replies end.');
  assert.equal(await said({ back: 1, backLater: 0 }), 'Full access is off. 1 chat went back to how it was.');
  assert.equal(await said({ back: 0, backLater: 0 }), 'Full access is off. New chats ask as each assistant’s default says.');
});
