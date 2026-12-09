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
