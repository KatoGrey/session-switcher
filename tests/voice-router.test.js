'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const sampleCtx = () => ({
  inChat: true,
  chatBusy: true,
  hasDraft: true,
  projects: [
    { name: 'Starfall Tavern', cwd: 'C:\\Dev\\starfall-tavern', exists: true },
    { name: 'Neon Courier', cwd: 'C:\\Dev\\neon-courier', exists: true },
    { name: 'Rebirth', cwd: 'C:\\Dev\\rebirth', exists: true },
    { name: 'claude-switcher', cwd: 'C:\\Dev\\claude-switcher', exists: true },
  ],
  activity: [
    { key: 'k1', title: 'Fix bard rally bug', folder: 'Starfall Tavern', provider: 'claude', pending: [{ requestId: 'r1', toolName: 'Bash', detail: 'npm test' }] },
    { key: 'k2', title: 'Neon rain shader', folder: 'Neon Courier', provider: 'codex', pending: [] },
    { key: 'k3', title: 'Dialogue rewrite', folder: 'Rebirth', provider: 'gemini', pending: [{ requestId: 'r2', question: true, questions: [{ question: 'Style?', options: [{ label: 'Warm' }, { label: 'Crisp' }, { label: 'Playful' }] }] }] },
  ],
});

test('voice-router: strips wake phrase prefix cleanly for one-breath commands', () => {
  const vr = require('../ui/voice-router');
  assert.equal(vr.stripWakePrefix('Hey Switcher, switch to Rebirth', 'hey switcher'), 'switch to Rebirth');
  assert.equal(vr.stripWakePrefix('hey switcher please open my work', 'hey switcher'), 'open my work');
  assert.equal(vr.stripWakePrefix('Hey switcher.', 'hey switcher'), '');
  assert.equal(vr.stripWakePrefix('Switch to Rebirth', 'hey switcher'), 'Switch to Rebirth');
});

test('voice-router: afterWake keeps the words after the first wake phrase, waits on the phrase alone, and refuses a false wake', () => {
  const { afterWake } = require('../ui/voice-router');
  assert.equal(afterWake('Hey Switcher, open my work.', 'hey switcher'), 'open my work.');
  assert.equal(afterWake('Hey, switcher. Please go home', 'hey switcher'), 'go home');
  assert.equal(afterWake('Hey Switcher.', 'hey switcher'), '');
  // The first time it's said: a later "switcher" belongs to the command.
  assert.equal(afterWake('Hey Switcher, open Session Switcher', 'hey switcher'), 'open Session Switcher');
  assert.equal(afterWake('Hey Switcher, fix the switcher bug', 'hey switcher'), 'fix the switcher bug');
  // Heard a letter off at the start, or only its last word.
  assert.equal(afterWake('Hey switch her, go home.', 'hey switcher'), 'go home.');
  assert.equal(afterWake('Switcher, open my work', 'hey switcher'), 'open my work');
  // Ordinary talk the spotter mistook: nothing to act on.
  assert.equal(afterWake('Hey, switch it off for a second.', 'hey switcher'), null);
  assert.equal(afterWake('The switch in the hallway is broken.', 'hey switcher'), null);
  // A short last word is matched as a whole word, not inside another.
  assert.equal(afterWake('Set the maximum to ten', 'hey max'), null);
  assert.equal(afterWake('Hey Max, go home', 'hey max'), 'go home');
});

test('voice-router: parses new chat, race, split, and queue commands with fuzzy projects & assistants', () => {
  const vr = require('../ui/voice-router');
  const ctx = sampleCtx();

  let cmd = vr.parse('New Claude chat in Starfall about fixing the bard rally bug', ctx);
  assert.equal(cmd.type, 'new-chat');
  assert.equal(cmd.provider, 'claude');
  assert.equal(cmd.project.name, 'Starfall Tavern');
  assert.equal(cmd.prompt, 'fixing the bard rally bug');

  cmd = vr.parse('Ask Codex in Neon Courier to write unit tests', ctx);
  assert.equal(cmd.type, 'new-chat');
  assert.equal(cmd.provider, 'codex');
  assert.equal(cmd.project.name, 'Neon Courier');
  assert.equal(cmd.prompt, 'write unit tests');

  cmd = vr.parse('New Gemini chat in Rebirth', ctx);
  assert.equal(cmd.type, 'new-chat');
  assert.equal(cmd.provider, 'gemini');
  assert.equal(cmd.project.name, 'Rebirth');

  cmd = vr.parse('Start a new chat', ctx);
  assert.equal(cmd.type, 'new-chat');
  assert.equal(cmd.project, null);

  cmd = vr.parse('Race optimize the lighting pass in Neon Courier', ctx);
  assert.equal(cmd.type, 'race');
  assert.equal(cmd.project.name, 'Neon Courier');
  assert.match(cmd.prompt, /optimize the lighting pass/i);

  cmd = vr.parse('Split UI and tests in Starfall', ctx);
  assert.equal(cmd.type, 'split');
  assert.equal(cmd.project.name, 'Starfall Tavern');

  cmd = vr.parse('Queue write patch notes in Rebirth', ctx);
  assert.equal(cmd.type, 'queue');
  assert.equal(cmd.project.name, 'Rebirth');
  assert.equal(cmd.prompt, 'write patch notes');
});

test('voice-router: parses navigation, chat switching, Companion, and Commander commands', () => {
  const vr = require('../ui/voice-router');
  const ctx = sampleCtx();

  assert.equal(vr.parse('Go home', ctx).view, 'hub');
  assert.equal(vr.parse('Open my work', ctx).view, 'work');
  assert.equal(vr.parse('Show pull requests', ctx).view, 'work');
  assert.equal(vr.parse('Open skills', ctx).view, 'skills');
  assert.equal(vr.parse('Recent chats', ctx).view, 'recent');
  assert.equal(vr.parse('Open routines', ctx).view, 'routines');
  assert.equal(vr.parse('Voice settings', ctx).section, 'st-voice');
  assert.equal(vr.parse('Open search', ctx).type, 'palette');

  const sw = vr.parse('Switch to Neon rain shader', ctx);
  assert.equal(sw.type, 'switch-chat');
  assert.equal(sw.activity.key, 'k2');

  const swProj = vr.parse('Switch to claude switcher', ctx);
  assert.equal(swProj.type, 'open-project');
  assert.equal(swProj.project.name, 'claude-switcher');

  assert.equal(vr.parse('Next chat', ctx).type, 'next-chat');
  assert.equal(vr.parse('Previous chat', ctx).type, 'prev-chat');

  const comp = vr.parse('Ask Companion how to beat the first boss', ctx);
  assert.equal(comp.type, 'companion');
  assert.equal(comp.prompt, 'how to beat the first boss');

  const cmdr = vr.parse('Ask Commander what changed today', ctx);
  assert.equal(cmdr.type, 'commander');
  assert.equal(cmdr.prompt, 'what changed today');
});

test('voice-router: parses active chat controls, model switching, and crew targeting', () => {
  const vr = require('../ui/voice-router');
  const ctx = sampleCtx();

  assert.equal(vr.parse('Stop', ctx).type, 'stop-chat');
  assert.equal(vr.parse('Pin this chat', ctx).type, 'pin-chat');
  assert.equal(vr.parse('Close this chat', ctx).type, 'close-chat');
  assert.equal(vr.parse('Send', ctx).type, 'send-draft');
  assert.equal(vr.parse('Clear draft', ctx).type, 'clear-draft');

  const add = vr.parse('Bring in Codex', ctx);
  assert.equal(add.type, 'add-partner');
  assert.equal(add.provider, 'codex');

  const both = vr.parse('Send to both', ctx);
  assert.equal(both.type, 'target-crew');
  assert.equal(both.target, 'both');

  const mod = vr.parse('Switch model to Sonnet', ctx);
  assert.equal(mod.type, 'switch-model');
  assert.equal(mod.model, 'sonnet');

  const cont = vr.parse('Continuous mode on', ctx);
  assert.equal(cont.type, 'continuous');
  assert.equal(cont.enabled, true);
});

test('voice-router: parses approvals, safety risk detection, deny notes, and multiple-choice options', () => {
  const vr = require('../ui/voice-router');
  const ctx = sampleCtx();

  assert.equal(vr.parse('What needs me?', ctx).type, 'what-needs-me');
  assert.equal(vr.parse('Allow', ctx).type, 'approve');
  assert.equal(vr.parse('Approve', ctx).type, 'approve');
  assert.equal(vr.parse('Always allow', ctx).type, 'always-allow');

  const deny = vr.parse('Deny and tell it to run only the unit tests', ctx);
  assert.equal(deny.type, 'deny');
  assert.match(deny.note, /run only the unit tests/i);

  const opt1 = vr.parse('Option 2', ctx);
  assert.equal(opt1.type, 'pick-option');
  assert.equal(opt1.index, 1);

  const optWord = vr.parse('Choose the third option', ctx);
  assert.equal(optWord.type, 'pick-option');
  assert.equal(optWord.index, 2);

  assert.equal(vr.isRiskyPending({ toolName: 'Bash', detail: 'rm -rf dist' }), true);
  assert.equal(vr.isRiskyPending({ toolName: 'Write' }), true);
  assert.equal(vr.isRiskyPending({ toolName: 'WebSearch' }), false);
  assert.equal(vr.isRiskyPending({ toolName: 'Read' }), false);
  // Anything that isn't a plain read asks for a spoken confirm: Codex asking for more access, Gemini, MCP, Cursor.
  assert.equal(vr.isRiskyPending({ toolName: 'Permissions' }), true);
  assert.equal(vr.isRiskyPending({ toolName: 'Gemini' }), true);
  assert.equal(vr.isRiskyPending({ toolName: 'mcp__latitude__run' }), true);
  assert.equal(vr.isRiskyPending({ toolName: 'Cursor tool' }), true);
  assert.equal(vr.isRiskyPending({ toolName: 'WebFetch' }), true);
  assert.equal(vr.isRiskyPending({}), true);
  assert.equal(vr.isRiskyPending({ toolName: 'AskUserQuestion', question: true }), false);
});

// The open chats plus older ones only in a project's history, as the app has them.
const withHistory = () => {
  const ctx = sampleCtx();
  ctx.activity[2].sessionId = 's-k3';
  ctx.projects[0].sessions = [{ id: 's-old', title: 'Tavern menu music pass', updated: 1000 }];
  ctx.projects[2].sessions = [{ id: 's-k3', title: 'Dialogue rewrite', updated: 3000 }, { id: 's-old2', title: 'Rebirth boss intro cutscene', updated: 2000 }];
  return ctx;
};

test('voice-router: switching chats the way people say it (articles, "chat", a pause, a polite start, older chats)', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  const to = (said, extra = {}) => vr.parse(said, { ...ctx, ...extra });
  for (const said of ['Open the Neon rain shader chat.', 'Open, the neon rain shader chat', 'Take me to my neon rain chat', 'Can you open the neon rain chat?', 'Switch chats to the neon rain shader', 'Go back to the neon rain shader conversation']) {
    const r = to(said);
    assert.equal(r.type, 'switch-chat', said);
    assert.equal(r.activity && r.activity.key, 'k2', said);
  }
  // Not open now, only in history: opened from there.
  const old = to('Open the tavern menu music chat');
  assert.equal(old.type, 'switch-chat');
  assert.equal(old.activity, undefined);
  assert.equal(old.session.id, 's-old');
  // A chat that's open and in history is the open one.
  assert.equal(to('Switch to the dialogue rewrite chat').activity.key, 'k3');
  // A project by its name still opens the project.
  assert.equal(to('Switch to claude switcher').type, 'open-project');
});

test('voice-router: sending a message to another chat, open or older', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  const cases = [
    ['Send a message to the neon rain shader chat saying make the drops bigger.', 'k2', 'make the drops bigger'],
    ['Tell the bard rally chat to run the tests again', 'k1', 'run the tests again'],
    ['Message the dialogue rewrite chat, keep it under 200 words.', 'k3', 'keep it under 200 words'],
    ['Send to the neon rain chat: use a darker blue', 'k2', 'use a darker blue'],
    ['Ask the bard rally chat whether the fix is pushed', 'k1', 'whether the fix is pushed'],
  ];
  for (const [said, key, message] of cases) {
    const r = vr.parse(said, ctx);
    assert.equal(r.type, 'send-to-chat', said);
    assert.equal(r.activity && r.activity.key, key, said);
    assert.equal(r.message, message, said);
  }
  // A title with a colon of its own: the whole title is the name, not the part before the colon.
  const colon = withHistory();
  colon.activity.push({ key: 'k4', title: 'Hydroponics sim: fix nutrient drift', folder: 'Orbital Garden', provider: 'claude', pending: [] });
  const hydro = vr.parse('Send a message to the Hydroponics sim: fix nutrient drift chat saying the spawn point moved.', colon);
  assert.deepEqual([hydro.type, hydro.activity && hydro.activity.key, hydro.message], ['send-to-chat', 'k4', 'the spawn point moved']);
  const old = vr.parse('Send a message to the boss intro cutscene chat saying add a camera shake', ctx);
  assert.equal(old.type, 'send-to-chat');
  assert.equal(old.session.id, 's-old2');
  assert.equal(old.message, 'add a camera shake');
  // "This chat" is the open one.
  const here = vr.parse('Send a message to this chat saying looks good', ctx);
  assert.equal(here.type, 'send-to-chat');
  assert.equal(here.current, true);
  assert.equal(here.message, 'looks good');
});

test('voice-router: new chats, with or without a project, and with what to send', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  const nc = said => vr.parse(said, ctx);
  for (const said of ['Open a new chat', 'Open up a new chat.', 'Create a new chat', 'New chat']) {
    const r = nc(said);
    assert.equal(r.type, 'new-chat', said);
    assert.equal(r.prompt, '', said);
    assert.equal(r.project, null, said);
  }
  assert.equal(nc('Open up a new Codex chat').provider, 'codex');
  let r = nc('New chat about the weather this week.');
  assert.deepEqual([r.type, r.project, r.prompt], ['new-chat', null, 'the weather this week']);
  r = nc('New Claude chat to research Roblox monetization');
  assert.deepEqual([r.type, r.provider, r.project, r.prompt], ['new-chat', 'claude', null, 'research Roblox monetization']);
  r = nc('Start a new chat and ask it what the weather is');
  assert.deepEqual([r.type, r.project, r.prompt], ['new-chat', null, 'what the weather is']);
  r = nc('Open a new chat in Neon Courier and ask it to fix the tests.');
  assert.deepEqual([r.type, r.project && r.project.name, r.prompt], ['new-chat', 'Neon Courier', 'fix the tests']);
  r = nc('Start a new Gemini chat in Rebirth saying draft three boss names');
  assert.deepEqual([r.type, r.provider, r.project && r.project.name, r.prompt], ['new-chat', 'gemini', 'Rebirth', 'draft three boss names']);
});

test('voice-router: an open or switch said to Switcher that names no chat says so, instead of typing it into the open chat', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  const woke = vr.parse('Open the purple elephant chat', { ...ctx, source: 'wake' });
  assert.equal(woke.type, 'not-found');
  assert.match(woke.target, /purple elephant/);
  assert.equal(vr.parse('Send a message to the purple elephant chat saying hi', { ...ctx, source: 'wake' }).type, 'not-found');
  // The same words from the chat's own mic are still dictation.
  assert.equal(vr.parse('Open the purple elephant chat', { ...ctx, source: 'chat' }).type, 'dictate');
});

test('voice-router: prose that starts like a command but names no chat stays dictation', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  for (const said of [
    'Open the settings file and change the port to 8080.',
    'Tell me how the save system works.',
    'Send the logs to the server when it crashes.',
    'Switch to a struct for the player data.',
    'Message passing between workers is slow.',
    'Ask the user for their name before saving.',
    'New chat bubbles should fade in.',
    'Open a pull request when the tests pass.',
    'Tell the bard to sing louder in the second verse.',
  ]) assert.equal(vr.parse(said, ctx).type, 'dictate', said);
});

test('voice-router: two chats that fit as well as each other ask which one', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  ctx.activity.push({ key: 'k5', title: 'Neon rain particles', folder: 'Neon Courier', provider: 'claude', pending: [] });
  const open = vr.parse('Open the neon rain chat', ctx);
  assert.equal(open.type, 'pick-chat');
  const keys = open.choices.map(c => c.activity && c.activity.key);
  assert.ok(keys.includes('k2') && keys.includes('k5'), keys.join());
  assert.equal(open.then.type, 'switch-chat');
  const send = vr.parse('Send to the neon rain chat saying darker', ctx);
  assert.equal(send.type, 'pick-chat');
  assert.equal(send.then.type, 'send-to-chat');
  assert.equal(send.then.message, 'darker');
  // The whole title said: no question.
  assert.equal(vr.parse('Open the neon rain shader chat', ctx).activity.key, 'k2');
  // Older chats with the same title are one name: the newest, not a choice.
  ctx.projects[0].sessions.push({ id: 's-old-b', title: 'Tavern menu music pass', updated: 900 });
  const dup = vr.parse('Open the tavern menu music chat', ctx);
  assert.deepEqual([dup.type, dup.session && dup.session.id], ['switch-chat', 's-old']);
  // The answer: a number, or words only one of them has.
  assert.equal(vr.pickChoice('two', open.choices), 1);
  assert.equal(vr.pickChoice('The second one.', open.choices), 1);
  const shaderAt = open.choices.findIndex(c => c.activity.key === 'k2');
  assert.equal(vr.pickChoice('the shader one', open.choices), shaderAt);
  assert.equal(vr.pickChoice('neon rain', open.choices), -1);
  assert.equal(vr.pickChoice('four', open.choices), -1);
});

test('voice-router: numbers pick the chats as they were numbered', () => {
  const vr = require('../ui/voice-router');
  const ctx = { ...withHistory(), hints: [{ key: 'k3' }, { sessionId: 's-old' }, { key: 'k1' }] };
  const two = vr.parse('Open 2', ctx);
  assert.equal(two.type, 'switch-chat');
  assert.equal(two.session && two.session.id, 's-old');
  assert.equal(vr.parse('open number three', ctx).activity.key, 'k1');
  assert.equal(vr.parse('Switch to the first one', ctx).activity.key, 'k3');
  const send = vr.parse('Send to 1 saying shorter please', ctx);
  assert.deepEqual([send.type, send.activity && send.activity.key, send.message], ['send-to-chat', 'k3', 'shorter please']);
  const allow = vr.parse('Allow 3', ctx);
  assert.deepEqual([allow.type, allow.chat && allow.chat.key], ['approve', 'k1']);
  // No numbers showing: a number isn't a chat.
  const bare = vr.parse('Open 2', withHistory());
  assert.ok(!(bare.type === 'switch-chat' && bare.session), JSON.stringify(bare.type));
  // A number nobody was shown.
  assert.equal(vr.parse('Open 7', { ...ctx, source: 'wake' }).type, 'not-found');
});

test('voice-router: approvals, stop and close by chat name', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  const p = said => vr.parse(said, ctx);
  assert.deepEqual([p('Allow the bard rally chat').type, p('Allow the bard rally chat').chat.key], ['approve', 'k1']);
  assert.deepEqual([p('Deny the bard rally chat').type, p('Deny the bard rally chat').chat.key], ['deny', 'k1']);
  const note = p('Deny the bard rally chat and tell it to use npm ci');
  assert.deepEqual([note.type, note.chat.key, note.note], ['deny', 'k1', 'use npm ci']);
  assert.deepEqual([p('Always allow the bard rally chat').type, p('Always allow the bard rally chat').chat.key], ['always-allow', 'k1']);
  assert.deepEqual([p('Stop the neon rain shader chat').type, p('Stop the neon rain shader chat').chat.key], ['stop-chat', 'k2']);
  assert.deepEqual([p('Close the dialogue rewrite chat').type, p('Close the dialogue rewrite chat').chat.key], ['close-chat', 'k3']);
  assert.deepEqual([p('Pin the bard rally chat').type, p('Pin the bard rally chat').chat.key], ['pin-chat', 'k1']);
  // The short forms still mean the open chat, and prose stays prose.
  assert.equal(p('Allow').chat, undefined);
  assert.equal(p('Close this chat').type, 'close-chat');
  for (const said of [
    'Allow users to upload PNG files up to ten megabytes.',
    'Stop the music when the boss dies.',
    'Close the modal when someone clicks outside it.',
    'Deny access to the admin panel for guests.',
    'Pin the version of the shader compiler.',
  ]) assert.equal(p(said).type, 'dictate', said);
});

test('voice-router: go back and undo', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  for (const said of ['Go back', 'Take me back.', 'Go back to where I was', 'Back to the last chat']) assert.equal(vr.parse(said, ctx).type, 'go-back', said);
  assert.equal(vr.parse('Undo that', { ...ctx, source: 'wake' }).type, 'undo');
  assert.equal(vr.parse('Never mind.', { ...ctx, canUndo: true }).type, 'undo');
  // Said into a chat with nothing of voice's to undo, it's for the assistant ("undo that change").
  assert.equal(vr.parse('Undo that', { ...ctx, source: 'chat' }).type, 'dictate');
  // In triage, "go back" is its previous card.
  assert.deepEqual(vr.parse('Go back', { ...ctx, inTriage: true }), { type: 'triage-act', action: 'prev' });
});

test('voice-router: natural prose falls through cleanly to dictation without false command hijacks', () => {
  const vr = require('../ui/voice-router');
  const ctx = sampleCtx();

  const d1 = vr.parse('Can you refactor the inventory parser so it handles empty arrays cleanly?', ctx);
  assert.equal(d1.type, 'dictate');
  assert.equal(d1.text, 'Can you refactor the inventory parser so it handles empty arrays cleanly?');

  const d2 = vr.parse('Stop using global variables inside the physics loop and switch to a struct.', ctx);
  assert.equal(d2.type, 'dictate');

  const d3 = vr.parse('Allow users to upload PNG files up to ten megabytes.', ctx);
  assert.equal(d3.type, 'dictate');
});

test('voice-router: review fixes — a sentence about the work stays a sentence', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  ctx.activity.push(
    { key: 'k6', title: 'Login page tests', folder: 'Neon Courier', provider: 'claude', pending: [] },
    { key: 'k7', title: 'Fix the build', folder: 'Rebirth', provider: 'codex', pending: [] },
    { key: 'k8', title: 'Plan the release', folder: 'Rebirth', provider: 'claude', pending: [{ requestId: 'r8', toolName: 'Bash', detail: 'git tag' }] },
  );
  // Actions on another chat need "chat", a number, or the wake word: these are things said to the assistant.
  for (const said of ['Close the dialog', 'Stop the build', 'Approve the plan', 'Close this.', 'Stop here', 'Pin the neon rain shader colours',
    'Close the neon rain shader window', 'Stop the neon rain shader animation', 'Close the neon rain shader']) {
    assert.equal(vr.parse(said, ctx).type, 'dictate', said);
  }
  assert.equal(vr.parse('Close the neon rain shader chat', ctx).chat.key, 'k2');
  assert.equal(vr.parse('Stop the build', { ...ctx, source: 'wake' }).chat.key, 'k7');
  assert.equal(vr.parse('Close this chat', ctx).type, 'close-chat');
  // Switching: the new ways of saying it ("show me", "pull up", …) need "chat" or the wake word; the old ones match
  // a chat only on most of its name.
  for (const said of ['Show me the tests', 'Open the tests', 'Jump to the tests', 'Show me the bug', 'Pull up the build']) {
    assert.equal(vr.parse(said, ctx).type, 'dictate', said);
  }
  assert.equal(vr.parse('Show me the login page tests chat', ctx).activity.key, 'k6');
  assert.equal(vr.parse('Show me the login page tests', { ...ctx, source: 'wake' }).activity.key, 'k6');
  assert.equal(vr.parse('Open the login page tests', ctx).activity.key, 'k6');
  // "Go back" is a command when it's all that was said, or said to Switcher; "can you go back?" is for the assistant.
  for (const said of ['Can you go back?', "Let's go back", 'Please go back to the previous one']) assert.equal(vr.parse(said, ctx).type, 'dictate', said);
  assert.equal(vr.parse('Can you go back?', { ...ctx, source: 'wake' }).type, 'go-back');
});

test('voice-router: review fixes — messages, "this chat", and answers to which one', () => {
  const vr = require('../ui/voice-router');
  const ctx = withHistory();
  // After "saying", a short courtesy is the message; without it, it's only politeness.
  const thanks = vr.parse('Send to the neon rain shader chat saying thanks!', ctx);
  assert.deepEqual([thanks.type, thanks.message], ['send-to-chat', 'thanks!']);
  assert.equal(vr.parse('Send to the neon rain shader chat saying please', ctx).message, 'please');
  assert.equal(vr.parse('Send a message to the neon rain shader chat please', ctx).message, '');
  // "This chat" is the open one, marked so a request waiting somewhere else isn't answered in its place.
  assert.deepEqual(vr.parse('Allow this chat', ctx), { type: 'approve', here: true });
  // "Which one?" answers: a no, a sentence about one of them, or another command isn't a pick.
  ctx.activity.push({ key: 'k5', title: 'Neon rain particles', folder: 'Neon Courier', provider: 'claude', pending: [] });
  const open = vr.parse('Open the neon rain chat', ctx);
  const shaderAt = open.choices.findIndex(c => c.activity.key === 'k2');
  for (const said of ['No, not the shader one', 'Do not send that to the shader chat', "Don't pick the shader one", 'Stop the neon rain shader chat', 'Close the shader chat']) {
    assert.equal(vr.pickChoice(said, open.choices), -1, said);
  }
  assert.equal(vr.pickChoice('the shader one', open.choices), shaderAt);
  assert.equal(vr.pickChoice('Open the shader one', open.choices), shaderAt);
  // Two open chats with the same title (Claude and Codex on the same task): a question, each labelled, not the first.
  ctx.activity.push(
    { key: 'k9', title: 'Optimize the lighting pass', folder: 'Rebirth', provider: 'claude', pending: [{ requestId: 'r9', toolName: 'Bash', detail: 'npm run bake' }] },
    { key: 'k10', title: 'Optimize the lighting pass', folder: 'Rebirth', provider: 'codex', pending: [{ requestId: 'r10', toolName: 'Bash', detail: 'npm run bake' }] },
  );
  const both = vr.parse('Allow the lighting pass chat', ctx);
  assert.equal(both.type, 'pick-chat');
  assert.deepEqual(both.choices.map(c => c.activity.key).sort(), ['k10', 'k9']);
  // Older chats with the same title as each other still count once (the newest).
  ctx.projects[0].sessions.push({ id: 's-old-b', title: 'Tavern menu music pass', updated: 900 });
  assert.equal(vr.parse('Open the tavern menu music chat', ctx).session.id, 's-old');
});
