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
