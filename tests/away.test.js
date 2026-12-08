// While you were away (lib/away.js): the window's numbers and the chats that did something in it, the most important
// first, from the day totals' kept spans and lines, the running chats and the chat lists. And the day totals keeping
// what it needs (lib/daytotals.js recent()).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { buildAway, lastWords } = require('../lib/away');

const H = 3600e3;
const T0 = Date.UTC(2026, 11, 8, 23, 40);          // left at 11:40 PM
const since = T0, until = T0 + 7.5 * H;             // back at 7:10 AM
const at = h => T0 + h * H;

const rows = [
  { id: 'aaa', title: 'Balance pass', folder: 'Starfall Tavern', cwd: 'C:\\P\\Starfall', provider: 'claude', updated: at(2) },
  { id: 'bbb', title: 'Rain shader', folder: 'Neon Courier', cwd: 'C:\\P\\Neon', provider: 'codex', updated: at(5) },
  { id: 'ccc', title: 'Lore book', folder: 'Starfall Tavern', cwd: 'C:\\P\\Starfall', provider: 'gemini', updated: at(6) },
  { id: 'ddd', title: 'Before you left', folder: 'Tidecaller', cwd: 'C:\\P\\Tide', provider: 'claude', updated: at(-1) },
  { id: 'eee', title: 'A script’s review', folder: 'Tidecaller', cwd: 'C:\\P\\Tide', provider: 'claude', updated: at(3), headless: true },
  { id: 'fff', title: 'Nova', folder: 'clawd', cwd: 'C:\\clawd', provider: 'openclaw', updated: at(3) },
  { id: 'ggg', title: 'Cursor tidy', folder: 'Neon Courier', cwd: 'C:\\P\\Neon', provider: 'cursor', updated: at(4) },
];

test('the numbers: replies that finished in the window, the time worked inside it, lines changed', () => {
  const r = buildAway({
    since, until, rows,
    spans: [[at(-0.5), at(0.5), 'aaa', 0], [at(1), at(2), 'aaa', 0], [at(4), at(5), 'bbb', 1], [at(-3), at(-2), 'ddd', 0], [at(7), at(8), 'ccc', 0]],
    lines: [[at(1.5), 40, 10, 2], [at(-2), 999, 999, 9], [at(4.5), 5, 1, 1]],
    going: [{ start: at(7) }],
  });
  // Ends inside: 0.5h, 2h and 5h (the one ending at 8h is after the window; the one at -2h before it).
  assert.equal(r.replies, 3);
  // Inside the window: 0.5 + 1 + 1 + 0.5 (the reply running past the end) + 0.5 (still going, from 7h to 7.5h).
  assert.equal(r.ms, 3.5 * H);
  assert.deepEqual([r.add, r.del, r.files], [45, 11, 3]);
});

test('the chats: waiting for you first, then stopped with an error, then finished, the latest first', () => {
  const live = [
    // Waiting for an OK since 3 AM.
    { source: 'app', key: 'k1', sessionId: 'hhh', provider: 'claude', title: 'Save migration', folder: 'Orbital Garden', phase: 'waiting', pending: [{ toolName: 'Bash' }], lastEventAt: at(3.3), finishedAt: null, lastText: 'I need to run the migration.' },
    // A question.
    { source: 'app', key: 'k2', sessionId: 'iii', provider: 'cursor', title: 'HUD spacing', folder: 'Neon Courier', phase: 'waiting', pending: [{ question: true }], lastEventAt: at(1), finishedAt: null, lastText: '' },
    // Finished in the window, with its last words.
    { source: 'app', key: 'k3', sessionId: 'aaa', provider: 'claude', title: 'Balance pass on the bard', folder: 'Starfall Tavern', phase: 'idle', lastEventAt: at(2), finishedAt: at(2), ok: true, lastText: 'Looked at it.\n\nRally no longer **stacks**, and all `14` tests pass.' },
    // Finished before you left: not in it.
    { source: 'app', key: 'k4', sessionId: 'ddd', provider: 'claude', title: 'Before you left', phase: 'idle', lastEventAt: at(-1), finishedAt: at(-1), ok: true },
    // A partner that isn't asking anything, and Companion: never.
    { source: 'app', key: 'k5', parentKey: 'k3', sessionId: 'jjj', provider: 'codex', title: 'Codex · Balance pass', phase: 'idle', lastEventAt: at(2), finishedAt: at(2), ok: true },
    { source: 'app', key: 'k6', aide: true, aside: true, sessionId: 'kkk', provider: 'claude', title: 'A question', phase: 'idle', lastEventAt: at(2), finishedAt: at(2), ok: true },
    // Working right now, started in the window.
    { source: 'app', key: 'k7', sessionId: null, provider: 'gemini', title: 'New Gemini chat', folder: 'Starfall Tavern', phase: 'writing', turnStartedAt: at(7), lastEventAt: at(7.4), finishedAt: null },
  ];
  const r = buildAway({ since, until, rows, live, spans: [[at(4), at(5), 'bbb', 1]], limit: 5 });
  assert.deepEqual(r.chats.map(c => [c.title, c.state]), [
    ['Save migration', 'approve'],
    ['HUD spacing', 'question'],
    ['Rain shader', 'error'],
    ['Lore book', 'done'],
    ['Cursor tidy', 'done'],
  ]);
  assert.equal(r.total, 7, 'and the bard’s chat and the working one besides');
  assert.equal(r.more, 2);
  assert.deepEqual(r.counts, { needs: 2, error: 1, done: 3, working: 1 });
  const all = buildAway({ since, until, rows, live, spans: [[at(4), at(5), 'bbb', 1]], limit: 20 }).chats;
  const bard = all.find(c => c.id === 'aaa');
  assert.equal(bard.title, 'Balance pass on the bard', 'the running chat’s own title');
  assert.equal(bard.said, 'Rally no longer stacks, and all 14 tests pass.', 'its last paragraph, plain');
  assert.equal(bard.key, 'k3');
  assert.equal(bard.at, at(2));
  const shader = all.find(c => c.id === 'bbb');
  assert.deepEqual([shader.provider, shader.folder, shader.at], ['codex', 'Neon Courier', at(5)], 'named from the lists');
  assert.ok(!all.some(c => ['ddd', 'eee', 'fff', 'jjj', 'kkk'].includes(c.id)), 'none from before, no headless run, OpenClaw, partner or Companion');
  assert.ok(all.some(c => c.key === 'k7' && c.state === 'working'), 'still working, with no conversation yet');
});

test('a later reply that went well clears an earlier error; a waiting partner or headless run is listed', () => {
  const r = buildAway({ since, until, rows, spans: [[at(1), at(2), 'aaa', 1], [at(3), at(4), 'aaa', 0]], live: [
    { source: 'app', key: 'p1', parentKey: 'k3', sessionId: 'jjj', provider: 'codex', title: 'Codex · Balance pass', phase: 'waiting', pending: [{ toolName: 'Edit' }], lastEventAt: at(6) },
    { source: 'elsewhere', key: null, headless: true, sessionId: 'eee', provider: 'claude', title: 'A script’s review', phase: 'waiting-terminal', lastEventAt: at(6.5) },
  ] });
  const by = Object.fromEntries(r.chats.map(c => [c.id, c.state]));
  assert.equal(by.aaa, 'done');
  assert.equal(by.jjj, 'approve');
  assert.equal(by.eee, 'terminal');
});

test('a span for a chat no list knows (Companion’s, say) counts in the numbers but isn’t listed', () => {
  const r = buildAway({ since, until, rows: [], spans: [[at(1), at(2), 'zzz', 0]] });
  assert.equal(r.replies, 1);
  assert.equal(r.chats.length, 0);
  assert.equal(r.empty, false);
});

test('nothing happened: empty', () => {
  const r = buildAway({ since, until, rows: rows.map(x => ({ ...x, updated: at(-5) })), spans: [[at(-3), at(-2), 'aaa', 0]], live: [] });
  assert.equal(r.empty, true);
  assert.equal(r.chats.length, 0);
});

test('a window that starts before the kept spans says where the count starts', () => {
  assert.equal(buildAway({ since, until, keptFrom: at(1) }).countedFrom, at(1));
  assert.equal(buildAway({ since, until, keptFrom: at(-10) }).countedFrom, since);
});

test('last words: the last paragraph, plain and short', () => {
  assert.equal(lastWords('First.\n\nSee [the file](a.md) and ```js\nx\n``` done'), 'See the file and done');
  assert.equal(lastWords('## Done\n- **all** good'), 'Done all good');
  assert.equal(lastWords('x'.repeat(300)).length, 160);
  assert.equal(lastWords(''), '');
});

test('the day totals keep each reply’s conversation and whether it failed, and lines changed, for two days', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-away-'));
  try {
    let t = Date.UTC(2026, 11, 8, 12);
    const { createDayTotals } = require('../lib/daytotals');
    const d = createDayTotals({ dataDir: dir, now: () => t });
    d.turn({ start: t - 60e3, end: t, provider: 'claude', id: 'abc', ok: true });
    d.turn({ start: t - 30e3, end: t, provider: 'codex', id: 'def', ok: false });
    d.turn({ start: t - 30e3, end: t, provider: 'claude' });
    d.changes({ at: new Date(t).toISOString(), files: [{ path: 'a.js', add: 7, del: 2 }] });
    d.changes({ at: new Date(t).toISOString(), files: [] });
    let r = d.recent();
    assert.deepEqual(r.spans, [[t - 60e3, t, 'abc', 0], [t - 30e3, t, 'def', 1], [t - 30e3, t]]);
    assert.deepEqual(r.lines, [[t, 7, 2, 1]], 'a reply that changed no lines isn’t kept');
    assert.equal(r.keptFrom, t, 'counted from when this was first kept');
    assert.equal(d.view().today.turns, 3, 'the band counts as before');
    // Three days on, the old ones are gone.
    t += 3 * 864e5;
    d.changes({ at: new Date(t).toISOString(), files: [{ path: 'b.js', add: 1, del: 0 }] });
    d.turn({ start: t - 10e3, end: t, id: 'ghi' });
    r = d.recent();
    assert.deepEqual(r.lines, [[t, 1, 0, 1]]);
    assert.deepEqual(r.spans, [[t - 10e3, t, 'ghi', 0]]);
    assert.equal(r.keptFrom, t - 2 * 864e5);
    d.flush();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a chat that finished a reply and is at work again is still working, not finished', () => {
  const live = [{ source: 'app', key: 'k8', sessionId: 'bbb', provider: 'codex', title: 'Rain shader', folder: 'Neon Courier', phase: 'tool', turnStartedAt: at(6), lastEventAt: at(7.2), finishedAt: null }];
  const r = buildAway({ since, until, rows, live, spans: [[at(4), at(5), 'bbb', 0]], limit: 20 });
  const shader = r.chats.find(c => c.id === 'bbb');
  assert.equal(shader.state, 'working', 'its newer reply is still going');
  assert.equal(r.replies, 1, 'the reply that finished still counts');
});
