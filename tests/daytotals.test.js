// Day totals (lib/daytotals.js): agent time, replies, the most chats at once, Gemini's tokens and lines changed,
// day by day, kept in a throwaway folder; and the days before filled in from what lib/extras.js already kept. Also how
// a reply's span is found (lib/chat.js turnSpan): from your message, or from its first word when the message was queued.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDayTotals, mostAtOnce, linesOf, byDays } = require('../lib/daytotals');
const { turnSpan } = require('../lib/chat');

const at = (h, m = 0, d = 7) => new Date(2026, 11, d, h, m).getTime();   // 7 December 2026, this computer's time
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ss-daytotals-'));

test('the most at once: overlapping spans, a span ending as another starts is not two at once', () => {
  assert.equal(mostAtOnce([]), 0);
  assert.equal(mostAtOnce([[1, 5], [2, 6], [3, 4]]), 3);
  assert.equal(mostAtOnce([[1, 5], [5, 9]]), 1);
  assert.equal(mostAtOnce([[1, 5], [9, 9]]), 1, 'an empty span is nothing');
});

test('a reply’s lines: what each file gained and lost; not files changed meanwhile, lock files, build output or bulk changes', () => {
  assert.deepEqual(linesOf({ files: [{ add: 10, del: 2 }, { add: 3 }, { add: 50, del: 50, meanwhile: true }] }), { add: 13, del: 2, files: 2 });
  assert.deepEqual(linesOf({ files: [{ path: 'package-lock.json', add: 900 }, { path: 'C:\\p\\dist\\app.js', add: 40 }, { path: 'src/a.ts', add: 5, del: 1 }] }), { add: 5, del: 1, files: 1 });
  // A file rewritten whole counts as 2,000 lines at most, split as it was.
  assert.deepEqual(linesOf({ files: [{ path: 'reports/findings.json', add: 16000, del: 0 }, { path: 'x.md', add: 1500, del: 1500 }] }), { add: 3000, del: 1000, files: 2 });
  // Over 100 files (a branch switch, an install): not counted at all, whether listed or past the first 200.
  assert.equal(linesOf({ files: Array.from({ length: 101 }, () => ({ add: 1 })) }).add, 0);
  assert.equal(linesOf({ files: [{ add: 4 }], more: 150 }).bulk, true);
  assert.deepEqual(linesOf({}), { add: 0, del: 0, files: 0 });
});

test('a span by day: split at each local midnight', () => {
  assert.deepEqual(byDays(at(23, 30, 6), at(0, 30, 7)), [['2026-12-06', 30 * 60e3], ['2026-12-07', 30 * 60e3]]);
  assert.deepEqual(byDays(at(9), at(10)), [['2026-12-07', 3600e3]]);
});

test('a reply’s span: from your message; from its first word when the message waited its turn; none when nothing worked', () => {
  // Sent while idle at 9:00, first word 9:00:05, done 9:20.
  assert.deepEqual(turnSpan({ turnStartedAt: at(9), workAt: at(9) + 5000, lastResultAt: at(8) }, at(9, 20)), { start: at(9), end: at(9, 20) });
  // A second message queued at 9:18 while that reply went on: the first reply still started at its first word...
  assert.deepEqual(turnSpan({ turnStartedAt: at(9, 18), workAt: at(9) + 5000, lastResultAt: at(8) }, at(9, 20)), { start: at(9) + 5000, end: at(9, 20) });
  // ...and the queued one starts at its own first word, after the first ended (not at 9:18).
  assert.deepEqual(turnSpan({ turnStartedAt: at(9, 18), workAt: at(9, 20) + 2000, lastResultAt: at(9, 20) }, at(9, 30)), { start: at(9, 20) + 2000, end: at(9, 30) });
  // A result with no work since the last one (Gemini's Deny closing a card): not a reply.
  assert.equal(turnSpan({ turnStartedAt: at(9), workAt: null, lastResultAt: at(9, 20) }, at(10)), null);
});

test('agent time, replies and the most at once, by day; a reply still going counts toward today', () => {
  const dir = tmp();
  let clock = at(15);
  const t = createDayTotals({ dataDir: dir, now: () => clock });
  t.turn({ start: at(9), end: at(9, 30), provider: 'claude' });
  t.turn({ start: at(9, 10), end: at(9, 40), provider: 'codex' });
  t.turn({ start: at(9, 20), end: at(9, 25), provider: 'claude' });
  t.turn({ start: at(14), end: at(14, 10), provider: 'cursor' });
  t.turn({ start: null, end: at(14, 20), provider: 'claude' });   // no start: a reply, no time
  let v = t.view();
  assert.equal(v.today.turns, 5);
  assert.equal(v.today.ms, (30 + 30 + 5 + 10) * 60e3);
  assert.equal(v.today.peak, 3, 'three at once around 9:20');
  // Two replies going now, one since 14:50: they add their time so far and can raise the most at once.
  v = t.view([{ start: at(14, 50), provider: 'claude' }, { start: at(14, 55), provider: 'codex' }]);
  assert.equal(v.today.ms, (75 + 10 + 5) * 60e3);
  assert.equal(v.today.working, 2);
  assert.equal(v.bestMs.day, '2026-12-07');
  // Kept: a new copy reads the same.
  t.flush();
  const again = createDayTotals({ dataDir: dir, now: () => clock }).view();
  assert.equal(again.today.turns, 5);
  assert.equal(again.today.peak, 3);
  // The next day starts from nothing, and yesterday stays.
  clock = at(10, 0, 8);
  const next = createDayTotals({ dataDir: dir, now: () => clock }).view();
  assert.equal(next.today.turns, 0); assert.equal(next.today.ms, 0); assert.equal(next.today.peak, 0);
  assert.equal(next.days['2026-12-07'].turns, 5);
});

test('a long reply counts six hours at most; one across midnight puts its time on both days', () => {
  const dir = tmp();
  const t = createDayTotals({ dataDir: dir, now: () => at(2, 0, 8) });
  t.turn({ start: at(1, 0, 7), end: at(10, 0, 7), provider: 'claude' });   // nine hours (left waiting for an OK, say)
  t.turn({ start: at(23, 30, 7), end: at(0, 30, 8), provider: 'codex' });
  const v = t.view();
  assert.equal(v.days['2026-12-07'].ms, 6 * 3600e3 + 30 * 60e3);
  assert.equal(v.days['2026-12-08'].ms, 30 * 60e3);
  assert.equal(v.days['2026-12-07'].turns, 1, 'a reply counts on the day it finished');
  assert.equal(v.days['2026-12-08'].turns, 1);
  assert.equal(v.days['2026-12-07'].peak, 1); assert.equal(v.today.peak, 1);
});

test('Gemini’s tokens are added up; lines changed come from each reply’s changes', () => {
  const dir = tmp();
  const t = createDayTotals({ dataDir: dir, now: () => at(12) });
  t.turn({ start: at(11), end: at(11, 5), provider: 'gemini', usage: { total: 1200, fresh: 300 } });
  t.turn({ start: at(11, 6), end: at(11, 8), provider: 'gemini', usage: { total: 800, fresh: 100 } });
  t.changes({ kind: 'changes', at: new Date(at(11, 9)).toISOString(), files: [{ add: 40, del: 4 }, { add: 2, del: 0 }] });
  const v = t.view();
  assert.equal(v.days['2026-12-07'].gemini, 2000);
  assert.deepEqual([v.today.add, v.today.del, v.today.files], [42, 4, 2]);
});

test('the days before are filled in once from what extras kept: up to when counting began, never twice', () => {
  const dir = tmp(), extras = path.join(dir, 'chat-extras');
  fs.mkdirSync(extras);
  let clock = at(12);
  const t = createDayTotals({ dataDir: dir, extrasDir: extras, now: () => clock });
  t.view();   // (counting begins now, at 12:00)
  const rec = (d, h, files, snap) => JSON.stringify({ kind: 'changes', turn: 1, at: new Date(at(h, 0, d)).toISOString(), files, ...(snap ? { snap } : {}) });
  fs.writeFileSync(path.join(extras, 'a.jsonl'), [rec(5, 10, [{ add: 10, del: 1 }]), JSON.stringify({ kind: 'review', at: new Date(at(10, 0, 5)).toISOString() }), rec(6, 9, [{ add: 5, del: 5 }])].join('\n') + '\n');
  // Today's morning, before counting began: filled in, from the reply's whole file list where it was kept.
  fs.writeFileSync(path.join(extras, 'b.jsonl'), [rec(6, 11, [{ add: 1, del: 0 }, { add: 1, del: 0 }]), rec(7, 8, [{ add: 1, del: 1 }], { files: [{ add: 1, del: 1 }, { add: 7, del: 0 }] }), 'not json'].join('\n') + '\n');
  // A change counted live at 12:30, also written to extras: not filled in again, even after midnight.
  clock = at(12, 30);
  t.changes({ kind: 'changes', at: new Date(at(12, 30)).toISOString(), files: [{ add: 4, del: 4 }] });
  fs.appendFileSync(path.join(extras, 'b.jsonl'), rec(7, 12.5, [{ add: 4, del: 4 }]) + '\n');
  clock = at(0, 30, 8);
  t.fill();
  let v = t.view();
  assert.deepEqual([v.days['2026-12-05'].add, v.days['2026-12-05'].del], [10, 1]);
  assert.deepEqual([v.days['2026-12-06'].add, v.days['2026-12-06'].files], [7, 3]);
  assert.deepEqual([v.days['2026-12-07'].add, v.days['2026-12-07'].del], [8 + 4, 1 + 4], 'the morning’s 8 (whole list) and the live 4, once');
  t.fill();   // once only
  v = t.view();
  assert.equal(v.days['2026-12-05'].add, 10);
});

test('who did the work today: time and replies by assistant, replies going count toward theirs; the records before today', () => {
  const dir = tmp();
  let clock = at(15, 0, 6);
  const t = createDayTotals({ dataDir: dir, now: () => clock });
  // Yesterday (the 6th): 2 hours, 300 lines; the 5th: 1 hour, 900 lines.
  t.turn({ start: at(9, 0, 6), end: at(11, 0, 6), provider: 'claude' });
  t.changes({ kind: 'changes', at: new Date(at(11, 0, 6)).toISOString(), files: [{ add: 250, del: 50 }] });
  t.turn({ start: at(9, 0, 5), end: at(10, 0, 5), provider: 'codex' });
  t.changes({ kind: 'changes', at: new Date(at(10, 0, 5)).toISOString(), files: [{ add: 800, del: 100 }] });
  clock = at(15);
  t.turn({ start: at(9), end: at(10), provider: 'claude' });
  t.turn({ start: at(10), end: at(10, 30), provider: 'claude' });
  t.turn({ start: at(11), end: at(11, 20), provider: 'gemini' });
  let v = t.view([{ start: at(14, 50), provider: 'cursor' }, { start: at(14, 30), provider: 'gemini' }]);
  assert.deepEqual(v.today.by, { claude: { turns: 2, ms: 90 * 60e3 }, gemini: { turns: 1, ms: 50 * 60e3 }, cursor: { turns: 0, ms: 10 * 60e3 } });
  assert.equal(Object.values(v.today.by).reduce((n, x) => n + x.ms, 0), v.today.ms, 'the parts add up to the agent time');
  assert.deepEqual(v.before, { ms: { day: '2026-12-06', ms: 2 * 3600e3 }, lines: { day: '2026-12-05', lines: 900 } });
  // Today never counts as its own record before; none at all on the first day.
  t.changes({ kind: 'changes', at: new Date(at(12)).toISOString(), files: [{ add: 2000, del: 0 }] });
  assert.equal(t.view().before.lines.lines, 900);
  const first = createDayTotals({ dataDir: tmp(), now: () => at(15) });
  first.turn({ start: at(9), end: at(10), provider: 'codex' });
  assert.deepEqual(first.view().before, { ms: null, lines: null });
  assert.deepEqual(first.view().today.by, { codex: { turns: 1, ms: 3600e3 } });
});
