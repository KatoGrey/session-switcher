'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readyAccount, validTask, reviseTask, nextCheck } = require('../lib/tasks');

test('queue wakes at the next due time, sleeps when paused and rechecks blocked work at most once per interval', () => {
  const now = Date.now(), at = ms => ({ state: 'queued', when: 'at', at: new Date(now + ms).toISOString() });
  const paused = { ...at(40), paused: true };
  assert.equal(nextCheck([], now), null);
  assert.equal(nextCheck([paused], now), null);
  assert.equal(nextCheck([at(9300), at(1400), at(-1), paused], now), 1400);
  assert.equal(nextCheck([at(-1)], now), 30000);
  assert.equal(nextCheck([{ state: 'queued', when: 'now' }], now), 30000);
  assert.equal(nextCheck([{ state: 'started', doneAt: new Date(now - 6 * 3600e3 + 555).toISOString() }], now), 555);
});

const ctx = { projectAt: cwd => cwd === 'garden' && { name: 'Garden', cwd, exists: true },
  accounts: [], codex: [{ id: 'codex', usable: true }], usage: {} };
const sample = () => validTask({ cwd: 'garden', provider: 'codex', accountId: 'codex', prompt: 'Water the pear tree.',
  model: 'gpt-6-sol', effort: 'high', from: { id: 'garden-123', title: 'Seedlings' } }, ctx);

test('a disabled assistant has no accounts while older callers without an account list still work', () => {
  const t = sample();
  assert.equal(readyAccount(t, { ...ctx, codex: [] }).why, 'account');
  assert.equal(readyAccount(t, { ...ctx, codex: null }).account.id, 'codex');
  assert.equal(readyAccount({ ...t, provider: 'gemini' }, { ...ctx, gemini: false }).why, 'account');
});

test('paused tasks stay queued even with a ready account', () => {
  const t = { ...sample(), paused: true };
  assert.deepEqual(readyAccount(t, ctx), { account: null, why: 'paused' });
  assert.deepEqual(readyAccount({ ...t, when: 'at', at: '2099-02-02T00:00Z' }, ctx), { account: null, why: 'paused' });
});

test('a revision preserves the original chat, project, model and account, even on retry', () => {
  const t = Object.freeze({ ...sample(), paused: true });
  const updated = reviseTask(t, { prompt: '  Check the pears.  ', when: 'at', at: '2099-02-02T01:15Z',
    cwd: 'other', from: null, model: 'different', accountId: 'other', paused: false, repeat: 'daily' });
  assert.deepEqual(updated, { ...t, prompt: 'Check the pears.', when: 'at', at: '2099-02-02T01:15:00.000Z', revision: 1 });
  const failed = { ...t, state: 'failed', error: 'Unavailable', doneAt: '2026-12-12T12:00Z', key: 'expired', recovered: true, sessionId: 'old', paused: false };
  const retry = reviseTask(failed, { prompt: 'Try later.', when: 'now' });
  assert.equal(retry.id, t.id);
  assert.equal(retry.state, 'queued');
  assert.ok(!retry.error && !retry.doneAt && !retry.key && !retry.paused);
  assert.ok(!retry.recovered && !retry.sessionId);
  assert.throws(() => reviseTask(t, { prompt: '  ', when: 'now' }), /write/i);
  assert.throws(() => reviseTask(t, { prompt: 'Go', when: 'at', at: 'yesterday' }), /pick/i);
  assert.throws(() => reviseTask(t, { prompt: 'Go', when: 'unknown' }), /when/i);
});

test('waiting for room includes the earliest known reset that clears all limiting windows', () => {
  const now = Date.parse('2026-12-12T10:00:00Z'), reset = hours => new Date(now + hours * 3600000).toISOString();
  const u = (five, week) => ({ data: { available: true, fiveHour: { used: 99, resetsAt: reset(five) }, week: { used: 98, resetsAt: reset(week) } } });
  const t = { ...sample(), accountId: 'auto' };
  const waiting = { ...ctx, now, codex: [...ctx.codex, { id: 'alt', usable: true }, { id: 'off', usable: false }],
    usage: { codex: u(1, 7), alt: u(3, 4), off: u(1, 1) } };
  assert.deepEqual(readyAccount(t, waiting), { account: null, why: 'room', resetsAt: reset(4) });
  assert.equal(readyAccount(sample(), waiting).resetsAt, reset(7));
  waiting.usage.codex.data.week.resetsAt = null;
  assert.deepEqual(readyAccount(sample(), waiting), { account: null, why: 'room' });
  waiting.usage.codex.data.week.used = 80;
  assert.equal(readyAccount(sample(), waiting).resetsAt, reset(1));
});
