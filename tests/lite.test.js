// Switcher Lite's pure parts: the use-next order, the pace forecast, the Free space filter, stage
// guesses, monorepo splits, and lite.json changes in a throwaway folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lite = require('../lib/lite');

const NOW = Date.parse('2026-10-10T12:00:00-06:00');
const H = 3600e3, D = 24 * H;
const at = ms => new Date(ms).toISOString();

test('use-next order: per family, soonest reset first, plans at or below the floor drop out', () => {
  const plans = [
    { id: 'cx-aid', family: 'chatgpt', left: 100, resetsAt: at(NOW + 7 * D) },
    { id: 'cx-lat', family: 'chatgpt', left: 47, resetsAt: at(NOW + 3 * D) },
    { id: 'cx-per', family: 'chatgpt', left: 100, resetsAt: at(NOW + 4 * D) },
    { id: 'cl-lat', family: 'claude', left: 65, resetsAt: at(NOW + 4 * D) },
    { id: 'cl-low', family: 'claude', left: 15, resetsAt: at(NOW + 1 * D) },
    { id: 'cl-per', family: 'claude', broken: 'Signed in as the wrong account', left: null },
    { id: 'ollama', family: 'ollama', unlimited: true },
  ];
  const o = lite.useNextOrder(plans, 15);
  assert.deepEqual(o.chatgpt, ['cx-lat', 'cx-per', 'cx-aid']);
  assert.deepEqual(o.claude, ['cl-lat'], 'at the floor (15%) is skipped, broken is skipped');
  assert.deepEqual(lite.useNextOrder(plans, 10).claude, ['cl-low', 'cl-lat'], 'a lower floor brings it back, first since it resets soonest');
  assert.deepEqual(lite.useNextOrder(plans, 50).chatgpt, ['cx-per', 'cx-aid'], 'below a 50% floor it drops out');
});

test('use-next order: a cancelled plan goes first until it ends, then drops out', () => {
  const plans = [
    { id: 'cx-lat', family: 'chatgpt', left: 97, resetsAt: at(NOW + 3 * D) },
    { id: 'cx-per', family: 'chatgpt', left: 99, resetsAt: at(NOW + 4 * D) },
    { id: 'cx-aid', family: 'chatgpt', left: 99, resetsAt: at(NOW + 4 * D), endsAt: at(NOW + 16 * D) },
  ];
  assert.deepEqual(lite.useNextOrder(plans, 15, NOW).chatgpt, ['cx-aid', 'cx-lat', 'cx-per'], 'ending: its whole remaining time is lost, so it goes first');
  assert.deepEqual(lite.useNextOrder(plans, 15, NOW + 17 * D).chatgpt, ['cx-lat', 'cx-per'], 'after it ends it is out');
  assert.deepEqual(lite.useNextOrder([{ ...plans[2], left: 10 }, plans[0]], 15, NOW).chatgpt, ['cx-lat'], 'still kept above the floor');
});

test('use-next order: a week that hasn’t started goes last; ties go to the one with less left', () => {
  const plans = [
    { id: 'fresh', family: 'chatgpt', left: 100, resetsAt: null },
    { id: 'b', family: 'chatgpt', left: 80, resetsAt: at(NOW + 2 * D) },
    { id: 'a', family: 'chatgpt', left: 40, resetsAt: at(NOW + 2 * D) },
  ];
  assert.deepEqual(lite.useNextOrder(plans, 15).chatgpt, ['a', 'b', 'fresh']);
});

test('forecast: uses the last day of samples, so a heavy day shows straight away', () => {
  const plan = { id: 'p', left: 40, resetsAt: at(NOW + 3 * D), startedAt: at(NOW - 4 * D) };
  // Steady 10% a day for the week so far would leave 10%; today it went 70 → 40 (30% in a day).
  const samples = [{ t: NOW - 24 * H, left: 70 }, { t: NOW - 12 * H, left: 55 }, { t: NOW - H, left: 41 }];
  const f = lite.forecast(plan, samples, NOW, 15);
  assert.equal(f.source, 'day');
  assert.ok(f.rate > 28 && f.rate < 32, `rate ${f.rate}`);
  assert.equal(f.kind, 'dry');
  assert.ok(f.dryAt > NOW && f.dryAt < NOW + 2 * D);
});

test('forecast: a reset inside the day starts the measurement again', () => {
  const plan = { id: 'p', left: 90, resetsAt: at(NOW + 7 * D - 6 * H) };
  const samples = [{ t: NOW - 20 * H, left: 30 }, { t: NOW - 10 * H, left: 20 }, { t: NOW - 6 * H, left: 100 }, { t: NOW - H, left: 92 }];
  const f = lite.forecast(plan, samples, NOW, 15);
  assert.equal(f.source, 'day');
  // 100 → 90 over 6 hours: 40% a day, not the jump from 20 to 90.
  assert.ok(f.rate > 38 && f.rate < 42, `rate ${f.rate}`);
});

test('forecast: without a day of history it falls back to this week’s average', () => {
  const plan = { id: 'p', left: 64, resetsAt: at(NOW + 4 * D), startedAt: at(NOW - 3 * D) };
  const f = lite.forecast(plan, [], NOW, 15);
  assert.equal(f.source, 'week');
  assert.equal(f.rate, 12);           // 36% over 3 days
  assert.equal(f.atReset, 16);        // 64 − 12 × 4
  assert.equal(f.kind, 'room');
  assert.equal(f.moreToUse, 1);
  // Codex: no start time, so the window length before the reset is used.
  const g = lite.forecast({ left: 100, resetsAt: at(NOW + 5 * D), windowMins: 7 * 24 * 60 }, [], NOW, 15);
  assert.equal(g.kind, 'untouched');
  // Lands at the floor right as it resets.
  const h = lite.forecast({ left: 30, resetsAt: at(NOW + 2 * D), startedAt: at(NOW - 5 * D) }, [], NOW, 15);
  assert.equal(h.kind, 'onTarget');
});

test('Free space: only dependencies, build output and caches inside the worktree', () => {
  const root = '/tmp/wt/feature-x';
  assert.ok(lite.isRemovable(root, 'node_modules'));
  assert.ok(lite.isRemovable(root, 'apps/web/.next'));
  assert.ok(lite.isRemovable(root, 'packages/ui/dist'));
  assert.ok(lite.isRemovable(root, path.join(root, 'build')));
  assert.ok(lite.isRemovable(root, '.turbo'));
  assert.ok(!lite.isRemovable(root, 'src'), 'code stays');
  assert.ok(!lite.isRemovable(root, ''), 'never the worktree itself');
  assert.ok(!lite.isRemovable(root, '.'), 'never the worktree itself');
  assert.ok(!lite.isRemovable(root, '../other/node_modules'), 'never outside it');
  assert.ok(!lite.isRemovable(root, '/tmp/wt/node_modules'), 'never a sibling');
  assert.ok(!lite.isRemovable(root, '.git/node_modules'), 'never inside .git');
  assert.ok(!lite.isRemovable(root, 'node_modules/foo/dist'), 'inside node_modules it goes with node_modules');
  assert.ok(!lite.isRemovable(root, 'src/build.ts'), 'a file named like it isn’t it');
  assert.deepEqual(lite.cleanupTargets(root, ['node_modules', 'src', 'dist', '../x/dist']), ['node_modules', 'dist']);
});

test('kind and status guesses, and monorepo splits', () => {
  assert.equal(lite.guessKind('Fix discover spacing'), 'bug');
  assert.equal(lite.guessKind('Prototype a 3D island'), 'prototype');
  assert.equal(lite.guessKind('AI Dungeon 2D jukebox and tavern interactions'), null, 'no tag unless it says so');
  assert.equal(lite.guessStatus('Investigate Voyage Spanish language'), 'exploring');
  assert.equal(lite.guessStatus('AI Dungeon 2D jukebox and tavern interactions'), 'building');
  assert.equal(lite.guessStatus('Write release notes for 1.4'), 'finishing');
  const rules = [{ project: 'voyage', match: 'voyage|character forge' }, { project: 'aid', match: 'ai dungeon|alchemy' }, { project: 'latitude', default: true }];
  assert.equal(lite.splitKey('/r/latitude', 'Explore Voyage daily challenges', rules), '/r/latitude#voyage');
  assert.equal(lite.splitKey('/r/latitude', 'Alchemy release retro', rules), '/r/latitude#aid');
  assert.equal(lite.splitKey('/r/latitude', 'Churn research', rules), '/r/latitude#latitude');
  assert.equal(lite.splitKey('/r/other', 'Anything', null), '/r/other');
  assert.ok(lite.isQuiet(NOW - 5 * D, NOW, 4));
  assert.ok(!lite.isQuiet(NOW - 3 * D, NOW, 4));
});

test('Focus is shared with Lite, survives reload and follows a resumed chat to its new id', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-focus-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const events = [];
  const s = lite.createLite({ dataDir, onFocusChange: view => events.push(view.ids) });
  s.setChats(['old'], { focus: true, kind: 'bug' });
  s.setChats(['old'], { status: 'done' });
  s.setChats(['new'], { waiting: true });
  s.moveFocus('old', 'new');
  assert.deepEqual(events, [['old'], ['new']]);
  assert.equal(s.get().chats.old.kind, 'bug');
  assert.equal(s.get().chats.new.waiting, true);
  const reloaded = lite.createLite({ dataDir });
  assert.deepEqual(reloaded.focusView(), s.focusView(), 'another window can compare revisions after a restart');
  assert.equal(reloaded.get().used, false);
  reloaded.setChats(['new'], { focus: false });
  assert.deepEqual(lite.createLite({ dataDir }).focusView().ids, []);
});

test('lite.json: kind, status, Focus, Waiting with a reminder, buckets, archive records, usage samples', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-'));
  const s = lite.createLite({ dataDir: dir });
  assert.deepEqual(s.get().buckets, [], 'starts with nothing personal');
  s.setBuckets([{ name: 'Voyage' }, { id: 'aid', name: 'AI Dungeon' }, { name: 'Voyage' }]);
  assert.deepEqual(s.get().buckets.map(b => b.id), ['voyage', 'aid']);
  s.setProject('/r/latitude#voyage', { bucket: 'voyage' });
  assert.throws(() => s.setProject('/r/x', { bucket: 'nope' }), /doesn’t exist/);
  s.setChats(['c1'], { status: 'building', kind: 'bug' });
  const [w] = s.setChats(['c1'], { waiting: true, waitingOn: 'CQA' });
  assert.equal(w.waitingOn, 'CQA');
  assert.equal(w.status, 'building', 'waiting keeps where the work is');
  assert.ok(Date.parse(w.remindAt) > Date.now() + 47 * H, 'reminds after two days');
  s.setChats(['c1'], { focus: true });
  assert.equal(s.get().chats.c1.focus, true);
  assert.equal(s.get().chats.c1.waiting, true, 'Focus and Waiting sit together');
  s.setChats(['c1'], { waiting: false });
  assert.equal(s.get().chats.c1.remindAt, undefined, 'no reminder once it isn’t waiting');
  assert.throws(() => s.setChats(['c1'], { status: 'someday' }), /Unknown status/);
  s.setChats(['c1'], { status: 'later' });
  assert.equal(s.get().chats.c1.status, 'later', 'Later is the backlog');
  assert.throws(() => s.setChats(['c1'], { kind: 'epic' }), /Unknown kind/);
  s.setChats(['c2'], { stage: 'final' });
  assert.equal(s.get().chats.c2.status, 'finishing', 'an old page sending a stage still lands right');
  s.archive({ chats: ['c1'], records: { c1: { title: 'A chat', branch: 'feat/x', worktree: '/r/wt', status: 'building', kind: 'bug' } } });
  assert.equal(s.get().archived.chats.c1.branch, 'feat/x');
  assert.equal(s.get().archived.chats.c1.kind, 'bug');
  s.archive({ chats: ['c1'] }, false);
  assert.equal(s.get().archived.chats.c1, undefined);
  assert.deepEqual(s.get().permissions, { claude: null, codex: null, gemini: null }, 'follows the full app until set');
  s.setLook({ permissions: { claude: 'bypassPermissions', codex: 'full' } });
  assert.deepEqual(s.get().permissions, { claude: 'bypassPermissions', codex: 'full', gemini: null });
  s.setLook({ permissions: { codex: 'yolo' } });
  assert.equal(s.get().permissions.codex, null, 'an unknown mode goes back to following the app');
  s.setLook({ skin: 'rebel', floor: 20, quietDays: 7, mode: 'nope' });
  assert.equal(s.get().look.skin, 'rebel'); assert.equal(s.get().look.mode, 'system'); assert.equal(s.get().plans.floor, 20);
  s.sample([{ id: 'p', left: 50 }], NOW);
  s.sample([{ id: 'p', left: 49 }], NOW + 5 * 60e3);
  assert.equal(s.samplesFor('p').length, 1, 'a sample within 15 minutes updates the last one');
  s.sample([{ id: 'p', left: 45 }], NOW + H);
  assert.equal(s.samplesFor('p').length, 2);
  const again = lite.createLite({ dataDir: dir });
  assert.equal(again.get().look.skin, 'rebel', 'kept on disk');
  assert.equal(again.samplesFor('p').length, 2);
});

test('guesses: the model’s JSON is read even inside prose, and bad kinds or statuses are dropped', () => {
  const { parseGuesses, looksLikePrompt } = require('../lib/lite-guess');
  const g = parseGuesses('Sure! ```json\n[{"id":"a","kind":"bug","status":"building","title":"Fix discover spacing."},{"id":"b","kind":"epic","status":"later","title":"x"},{"id":"","kind":"bug"}]\n```');
  assert.deepEqual(g, [{ id: 'a', kind: 'bug', status: 'building', quick: null, title: 'Fix discover spacing' }, { id: 'b', kind: null, status: null, quick: null, title: 'x' }]);
  assert.deepEqual(parseGuesses('[{"id":"a","size":"quick"},{"id":"b","size":"project"},{"id":"c","size":"huge"}]').map(x => x.quick), [true, false]);
  assert.deepEqual(parseGuesses('no json here'), []);
  assert.ok(looksLikePrompt('You are reviewer "astra-6". Read the file and…'));
  assert.ok(looksLikePrompt('Reply with just the word ready.'));
  assert.ok(!looksLikePrompt('Alchemy release retro'));
});

test('naming: waits until a chat has settled, one unreadable chat holds up nothing, and it looks again as work grows', async () => {
  const { createGuesser } = require('../lib/lite-guess');
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lite-name-'));
  try {
    const st = lite.createLite({ dataDir: dir });
    const store = { ...st, get: () => ({ ...st.get(), guessModel: 'fake' }) };
    const row = id => ({ id, title: `${id} first words`, firstPrompt: 'hi', autoTitle: true, updated: Date.now() });
    const rows = [row('gone'), row('done'), row('fresh'), row('busy'), row('yours')];
    rows[4].autoTitle = false;
    const asked = [];
    const g = createGuesser({
      store, chats: () => rows, working: () => new Set(['busy']),
      context: async id => { if (id === 'gone') throw new Error('That chat can’t be read.'); return `about ${id}`; },
      ask: async (m, text) => { const ids = rows.map(r => r.id).filter(id => text.includes(`id: ${id}\n`)); asked.push(ids); return { message: { content: JSON.stringify(ids.map(id => ({ id, kind: 'bug', status: 'building', size: 'quick', title: `Named ${id}` }))) } }; },
    });
    for (const id of ['gone', 'done', 'busy']) { g.replyFinished(id); store.setGuess(id, { lastReplyAt: Date.now() - 3 * 60e3, keep: true }); }
    g.replyFinished('fresh');   // just finished: not settled yet
    await g.run();
    const G = () => st.get().guess;
    assert.equal(G().done.title, 'Named done');
    assert.equal(G().done.replyNamed, true);
    assert.equal(G().done.quick, true, 'it was sized too');
    assert.equal(G().done.namedTurns, 1);
    assert.equal(G().gone.readFails, 1, 'the unreadable one is noted');
    assert.ok(!G().fresh.replyNamed, 'a chat that just replied waits');
    assert.ok(!G().busy.replyNamed, 'a chat still working waits');
    // Unreadable three times: let be.
    await g.run(); await g.run();
    assert.equal(G().gone.replyNamed, true);
    // Another reply isn't enough to rename; the third (once settled) is.
    asked.length = 0;
    g.replyFinished('done'); store.setGuess('done', { lastReplyAt: Date.now() - 3 * 60e3, keep: true });
    await g.run();
    assert.ok(!asked.flat().includes('done'), 'after 2 replies it isn’t asked about again');
    g.replyFinished('done'); store.setGuess('done', { lastReplyAt: Date.now() - 3 * 60e3, keep: true });
    await g.run();
    assert.ok(asked.flat().includes('done'), 'after 3 replies it is');
    assert.equal(G().done.namedTurns, 3);
    // And then it's left alone, however long the chat runs.
    asked.length = 0;
    for (let i = 0; i < 6; i++) g.replyFinished('done');
    store.setGuess('done', { lastReplyAt: Date.now() - 3 * 60e3, keep: true });
    await g.run();
    assert.ok(!asked.flat().includes('done'), 'not renamed from its latest task later on');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('chat sizes: only a chat that really is small can be quick; a long one is ongoing', () => {
  const { chatSizes, isSmallChat, isOngoingChat } = require('../lib/lite-tokens');
  const day = (d, t) => [`2026-10-${d}`, [0, t, 0, 0]];
  const files = { a: { sid: 'FIX', days: Object.fromEntries([day(30, 10e6)]) }, b: { sid: 'long', days: Object.fromEntries([day(10, 1e6), day(11, 1e6), day(12, 1e6), day(13, 1e6)]) }, c: { sid: 'big', days: Object.fromEntries([day(30, 536e6)]) }, d: { sid: 'mid', days: Object.fromEntries([day(28, 10e6), day(29, 10e6), day(30, 8e6)]) } };
  const s = chatSizes({ files });
  assert.ok(isSmallChat(s.get('fix')) && !isOngoingChat(s.get('fix')), 'a day and 10M: an odd job');
  assert.ok(!isSmallChat(s.get('mid')) && !isOngoingChat(s.get('mid')), 'three days: not quick, not yet ongoing');
  assert.ok(!isSmallChat(s.get('long')) && isOngoingChat(s.get('long')), 'four days: ongoing, however few tokens');
  assert.ok(!isSmallChat(s.get('big')) && isOngoingChat(s.get('big')), '536M in a day: ongoing');
  assert.ok(isSmallChat(undefined) && !isOngoingChat(undefined), 'not counted yet: the model’s call stands');
});

test('seen and guesses are kept in lite.json; yours still wins', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-'));
  const s = lite.createLite({ dataDir: dir });
  s.setGuess('c1', { kind: 'bug', status: 'building', title: 'Fix the thing', by: 'm' });
  s.setGuess('c2', { kind: 'nope', by: 'm' });
  assert.equal(s.get().guess.c1.kind, 'bug');
  assert.equal(s.get().guess.c2.kind, undefined, 'unknown kinds aren’t kept');
  s.setGuess('c1', { status: 'finishing', by: 'git', keep: true });
  assert.deepEqual([s.get().guess.c1.kind, s.get().guess.c1.status, s.get().guess.c1.title], ['bug', 'finishing', 'Fix the thing'], 'a pushed branch only moves the status');
  s.setSeen(['c1'], 1000); s.setSeen(['c1'], 500);
  assert.equal(s.get().seen.c1, undefined, 'older than two weeks is dropped');
  s.setSeen(['c3']);
  assert.ok(s.get().seen.c3 > Date.now() - 5000);
  s.setLook({ routinesFollow: true });
  assert.equal(s.get().routinesFollow, true);
  await new Promise(r => setTimeout(r, 600));
  const again = lite.createLite({ dataDir: dir });
  assert.equal(again.get().guess.c1.title, 'Fix the thing');
  assert.ok(again.get().seen.c3);
});

test('old stages move onto kind, status, Focus and Waiting when lite.json loads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-'));
  fs.writeFileSync(path.join(dir, 'lite.json'), JSON.stringify({
    chats: { a: { stage: 'priority' }, b: { stage: 'bug' }, c: { stage: 'waiting', waitingOn: 'CQA', remindAt: '2026-10-12T00:00:00.000Z' }, d: { stage: 'final' }, e: { stage: 'explore', project: '/r/x' }, f: { stage: 'done' }, g: { stage: 'feature' } },
    guess: { h: { stage: 'bug', title: 'Fix it', by: 'm' }, i: { stage: 'final', by: 'git' } },
    archived: { chats: { j: { at: null, stage: 'bug', title: 'Old' } }, projects: [] },
  }));
  const s = lite.createLite({ dataDir: dir });
  const c = s.get().chats;
  assert.deepEqual(c.a, { focus: true });
  assert.deepEqual(c.b, { kind: 'bug', status: 'building' });
  assert.deepEqual(c.c, { waiting: true, waitingOn: 'CQA', remindAt: '2026-10-12T00:00:00.000Z' });
  assert.deepEqual(c.d, { status: 'finishing' });
  assert.deepEqual(c.e, { status: 'exploring', project: '/r/x' });
  assert.deepEqual(c.f, { status: 'done' });
  assert.deepEqual(c.g, { kind: 'feature', status: 'building' });
  assert.deepEqual(s.get().guess.h, { kind: 'bug', status: 'building', title: 'Fix it', by: 'm' });
  assert.equal(s.get().guess.i.status, 'finishing');
  assert.equal(s.get().archived.chats.j.kind, 'bug');
  assert.ok(Object.values(c).every(r => !('stage' in r)), 'the old key is gone');
});

test('Ollama: the week runs Monday to Monday UTC, and the estimate follows the last reading', () => {
  const now = Date.parse('2026-10-10T22:30:00Z'); // a Saturday
  const byDay = [['2026-10-04', 900], ['2026-10-05', 600], ['2026-10-06', 2400], ['2026-10-07', 1600], ['2026-10-08', 1600], ['2026-10-09', 2100], ['2026-10-10', 1700]].map(([d, n]) => ({ from: `${d}T00:00:00Z`, n }));
  const none = lite.ollamaWeek(byDay, [], now);
  assert.equal(none.startedAt, '2026-10-05T00:00:00.000Z');
  assert.equal(none.resetsAt, '2026-10-12T00:00:00.000Z');
  assert.equal(none.requests, 10000, 'Sunday’s requests belong to last week');
  assert.equal(none.used, null, 'no estimate without a reading');
  const reading = { at: '2026-10-10T20:00:00Z', pct: 20, requests: 8000, resetsAt: '2026-10-12T00:00:00Z' };
  assert.equal(lite.ollamaWeek(byDay, [reading], now).used, 25, '2,000 more requests at 0.0025% each');
  const nextWeek = lite.ollamaWeek([{ from: '2026-10-12T00:00:00Z', n: 4000 }], [reading], Date.parse('2026-10-12T12:00:00Z'));
  assert.equal(nextWeek.used, 10, 'a new week starts from zero at the same rate');
});

test('Lite page: data-open and data-chat mean "open this chat" and nothing else', () => {
  // A folder's fold state once used data-open="true"; every click inside it then tried to open a
  // chat called "true" and nothing happened.
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'ui-lite')).filter(n => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'ui-lite', f), 'utf8');
    assert.ok(!/data-open="\$\{!*open\}"/.test(src), `${f} uses data-open for something other than a chat id`);
    // The same clash once came from the main area keeping data-chat for the chat it shows: every
    // click in a conversation re-opened it (and text couldn't be selected).
    assert.ok(!/\bm\.dataset\.chat\b/.test(src), `${f} puts data-chat on the main area`);
  }
});

test('Claude Desktop renames wait until the app is closed, and change only the title fields', async () => {
  const { createDesktopNames, renamed } = require('../lib/lite-desktop-names');
  const r = renamed({ title: 'Old', completedTurns: 3, previousTitles: ['Older'], other: { a: 1 } }, 'New');
  assert.deepEqual(r, { title: 'New', completedTurns: 3, previousTitles: ['Older', 'Old'], titleTurn: 3, other: { a: 1 } });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-desk-'));
  fs.mkdirSync(path.join(root, 'org', 'acct'), { recursive: true });
  const file = path.join(root, 'org', 'acct', 'local_abc.json');
  fs.writeFileSync(file, JSON.stringify({ sessionId: 'local_abc', cliSessionId: 'c1', title: 'Old', completedTurns: 2, keep: 'me' }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-'));
  const store = lite.createLite({ dataDir: dir });
  let running = true;
  const desktop = { get: id => (id === 'c1' ? { desktopId: 'local_abc', cli: 'c1' } : null), ROOT: root };
  const names = createDesktopNames({ store, desktop, isRunning: () => running, root });
  assert.deepEqual(await names.queue('C1', 'Voyage Lab pages'), { queued: true, desktopOpen: true });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).title, 'Old', 'nothing written while the app runs');
  assert.ok(store.get().desktopRenames.c1);
  running = false;
  assert.deepEqual((await names.apply()).done, ['c1']);
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([j.title, j.previousTitles, j.titleTurn, j.keep], ['Voyage Lab pages', ['Old'], 2, 'me']);
  assert.equal(store.get().desktopRenames.c1, undefined, 'done, so no longer waiting');
  assert.throws(() => names.queue('nope', 'x'), /didn’t come from the Claude desktop app/);
  // ps runs alongside the server now: the check is a promise, and an unsure answer still counts as running.
  const { desktopRunning } = require('../lib/lite-desktop-names');
  const r2 = desktopRunning();
  assert.ok(r2 instanceof Promise);
  if (process.platform !== 'darwin') assert.equal(await r2, true, 'off macOS it always counts as running, so nothing is written');
  else assert.equal(typeof await r2, 'boolean');
});

test('families: sub-chats join their parent’s project and status unless you set your own', () => {
  const g = { status: true, kind: true };
  const chats = [
    { id: 'P', parent: null, project: '/r/latitude#voyage', status: 'building', guessed: { status: false } },
    { id: 'k1', parent: 'p', project: '~loose', status: 'exploring', guessed: g },
    { id: 'k2', parent: 'P', project: '/r/other', status: 'exploring', guessed: { status: false } },
    { id: 'g1', parent: 'k1', project: '~loose', status: 'finishing', guessed: g },
    { id: 'orphan', parent: 'gone', project: '/r/x', status: 'building', guessed: g },
    { id: 'a', parent: 'b', project: '/r/a', status: 'building', guessed: g },
    { id: 'b', parent: 'a', project: '/r/b', status: 'building', guessed: g },
  ];
  chats.push({ id: 'k3', parent: 'P', project: '/r/bujo-app', status: 'building', guessed: g });
  chats.push({ id: 'D', parent: null, project: '/r/d', status: 'done', guessed: { status: false } }, { id: 'dk', parent: 'D', project: '/r/d', status: 'building', guessed: { status: false } });
  lite.families(chats, { k2: { project: '/r/other' } }, key => key === '~loose');
  const by = Object.fromEntries(chats.map(c => [c.id, c]));
  assert.deepEqual([by.k1.root, by.k1.depth, by.k1.project, by.k1.homeProject, by.k1.status], ['P', 1, '/r/latitude#voyage', '~loose', 'building']);
  assert.deepEqual([by.g1.root, by.g1.depth, by.g1.project, by.g1.status], ['P', 2, '/r/latitude#voyage', 'building'], 'grandchildren follow too');
  assert.deepEqual([by.k2.project, by.k2.status], ['/r/other', 'exploring'], 'a project or status you set stays');
  assert.deepEqual([by.orphan.depth, by.orphan.project], [0, '/r/x'], 'a parent that isn’t listed leaves it alone');
  assert.deepEqual([by.k3.project, by.k3.status, by.k3.root], ['/r/bujo-app', 'building', 'P'], 'work in a real repo stays in that project, still in the family');
  assert.equal(by.dk.status, 'building', 'a status you set on a sub-chat stays, even under a Done parent');
  assert.ok(by.a.depth <= 1 && by.b.depth <= 1, 'a loop doesn’t run away');
});

test('routines: verdicts, first-start seeding, escalation with its limits', async () => {
  const { createLiteRoutines, verdictOf, withSuffix, stripSuffix } = require('../lib/lite-routines');
  assert.deepEqual(verdictOf('Checked #bugs.\n\nALL CLEAR: nothing new since 9am'), { kind: 'clear', title: 'nothing new since 9am', details: 'Checked #bugs.' });
  const e = verdictOf('Looked at Discord.\n\n**ESCALATE:** Login loops on iOS 18\nThree players in #help since 8:10, link: https://x/1');
  assert.deepEqual([e.kind, e.title], ['escalate', 'Login loops on iOS 18']);
  assert.match(e.details, /Three players/);
  assert.equal(verdictOf('just chatting').kind, 'none');
  assert.equal(stripSuffix(withSuffix(withSuffix('Check #bugs'))), 'Check #bugs', 'the suffix is added once and comes off cleanly');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-'));
  const store = lite.createLite({ dataDir: dir });
  store.setRoutineFlow('r1', { triage: true, notify: 'important', escalate: { on: true } });
  const r = { id: 'r1', name: 'Daily check', cwd: '/r/x', provider: 'codex', history: [{ id: 'old', status: 'done', sessionId: 's0', line: 'ESCALATE: old thing' }] };
  const replies = { s1: 'Looked.\n\nESCALATE: Crash on save\nDetails here', s2: 'ALL CLEAR: quiet', s3: 'ESCALATE: crash on save\nAgain', s4: 'ESCALATE: B\nx', s5: 'ESCALATE: C\nx', s6: 'ESCALATE: D\nx' };
  const started = [], pushed = [];
  const lr = createLiteRoutines({ store, routinesList: () => [r], lastReply: async id => replies[id], escalationAccount: () => 'main',
    startEscalation: async o => { started.push(o); return { key: `k${started.length}`, sessionId: `esc${started.length}` }; }, notify: async (k, p) => { pushed.push(p.title); return 1; } });
  await lr.tick();
  assert.equal(store.get().routineEvents.length, 0, 'runs from before Lite looked are never handled');
  const run = (id, status = 'done') => r.history.unshift({ id, status, sessionId: `s${id.slice(1)}`, line: '' });
  run('h1'); await lr.tick();
  assert.equal(started.length, 1); assert.match(started[0].prompt, /Crash on save/); assert.equal(started[0].cwd, '/r/x');
  run('h2'); await lr.tick();
  assert.equal(started.length, 1, 'all clear starts nothing');
  run('h3'); await lr.tick();
  assert.equal(started.length, 1, 'the same title within a week joins the earlier chat');
  assert.match(store.get().routineEvents[0].note, /Same as/);
  run('h4'); await lr.tick(); run('h5'); await lr.tick(); run('h6'); await lr.tick();
  assert.equal(started.length, 3, 'at most three bug chats a routine a day');
  assert.match(store.get().routineEvents[0].note, /Already started 3/);
  r.history.unshift({ id: 'h7', status: 'failed', line: 'Start the Ollama app first.' }); await lr.tick();
  assert.equal(store.get().routineEvents[0].kind, 'failed');
  assert.ok(pushed.some(t => /didn’t finish/.test(t)));
  await lr.tick();
  assert.equal(store.get().routineEvents.filter(x => x.run === 'h7').length, 1, 'each run is handled once');
});

test('routines: one sweep can escalate several things, each with its own details', () => {
  const { escalationsOf } = require('../lib/lite-routines');
  const e = escalationsOf('Read 12 posts.\n\nESCALATE: Story cards vanish on refresh\nThree reports in #bugs, repro below.\n\nESCALATE: **Voice cuts out on iOS 18**\nTwo testers, links.\n\nALL CLEAR: the rest are known or not bugs');
  assert.deepEqual(e.map(x => x.title), ['Story cards vanish on refresh', 'Voice cuts out on iOS 18']);
  assert.match(e[0].details, /Three reports/); assert.doesNotMatch(e[0].details, /Voice/);
  assert.match(e[1].details, /Two testers/); assert.doesNotMatch(e[1].details, /ALL CLEAR/);
});

test('pipeline: a PR’s column comes from its labels; checks fold to one word', () => {
  const { stageOf, ciOf } = require('../lib/lite-pipeline');
  const L = (...n) => n.map(name => ({ name }));
  const LAT = 'latitudegames/latitude';
  assert.equal(stageOf(null), 'working');
  assert.equal(stageOf({ state: 'OPEN', labels: L('voyage-bug') }, NOW, LAT), 'pr');
  assert.equal(stageOf({ state: 'OPEN', labels: L('voyage-bug', 'preview') }, NOW, LAT), 'preview');
  assert.equal(stageOf({ state: 'OPEN', labels: L('preview', 'community-qa') }, NOW, LAT), 'testers');
  // The labels work the same in any repo (as they always have); only the preview link is Latitude's.
  assert.equal(stageOf({ state: 'OPEN', labels: L('preview', 'community-qa') }, NOW, 'someone/else'), 'testers');
  assert.equal(stageOf({ state: 'OPEN', labels: L('preview') }), 'preview', 'no repo: the same labels');
  assert.equal(stageOf({ state: 'MERGED', mergedAt: at(NOW - 2 * D) }, NOW), 'merged');
  assert.equal(stageOf({ state: 'MERGED', mergedAt: at(NOW - 9 * D) }, NOW), null, 'old merges drop off');
  assert.equal(stageOf({ state: 'CLOSED', labels: [] }), null);
  assert.deepEqual(ciOf([]), { state: 'none', failing: [], pending: 0 });
  assert.equal(ciOf([{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'skip', status: 'COMPLETED', conclusion: 'SKIPPED' }]).state, 'passing');
  assert.equal(ciOf([{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'deploy', status: 'IN_PROGRESS' }]).state, 'pending');
  assert.deepEqual(ciOf([{ name: 'lint', status: 'COMPLETED', conclusion: 'FAILURE' }, { context: 'ci/x', state: 'PENDING' }]), { state: 'failing', failing: ['lint'], pending: 1 });
  // gh pr checks rows
  assert.equal(ciOf([{ name: 'a', bucket: 'pass' }, { name: 'b', bucket: 'skipping' }]).state, 'passing');
  assert.equal(ciOf([{ name: 'a', bucket: 'pass' }, { name: 'pr-policy', bucket: 'pending' }]).state, 'pending', 'a policy check remains pending until GitHub reports a conclusion');
  assert.equal(ciOf([{ name: 'cancelled', bucket: 'cancel' }]).state, 'cancelled');
  assert.equal(ciOf([{ name: 'skipped', bucket: 'skipping' }]).state, 'skipped');
  assert.equal(ciOf(null).state, 'unknown');
  assert.deepEqual(ciOf([{ name: 'a', bucket: 'pass' }, { name: 'build', bucket: 'pending' }]), { state: 'pending', failing: [], pending: 1 });
  assert.deepEqual(ciOf([{ name: 'e2e', bucket: 'fail' }, { name: 'b', bucket: 'pending' }]), { state: 'failing', failing: ['e2e'], pending: 1 });
});

test('read-only guard: Latitude read tools and plain read commands pass; writes don’t', () => {
  const { check } = require('../bin/readonly-guard');
  const run = (category, tool) => check('mcp__latitude__run', { category, tool, params: {} }).ok;
  assert.ok(run('slack', 'get-thread-replies')); assert.ok(run('discord', 'get-channel-messages')); assert.ok(run('linear', 'search-issues')); assert.ok(run('github', 'list-open-prs'));
  assert.ok(!run('slack', 'reply-to-thread')); assert.ok(!run('slack', 'post-message')); assert.ok(!run('discord', 'send-message'));
  assert.ok(!run('linear', 'create-issue')); assert.ok(!run('github', 'community-qa-create-pr')); assert.ok(!run('github', 'update-pr')); assert.ok(!run('nope', 'get-x'));
  const sh = cmd => check('Bash', { command: cmd }).ok;
  assert.ok(sh('gh pr list --repo latitudegames/latitude --search "head:community-qa/" --json number,title'));
  assert.ok(sh('gh pr list --json number | jq length'));
  assert.ok(sh('node /x/bin/switcher-glm.js --cd /y "Read #community-qa; don\'t post; report $ costs"'));
  assert.ok(sh('node "C:\\Users\\me\\My Project\\bin\\switcher-glm.js" --cd . "Read issues" 2>nul'));
  assert.ok(sh('git branch --show-current'));
  assert.ok(sh('git branch -a --list "feat/*"'));
  assert.ok(!sh('gh pr edit 1 --add-label preview')); assert.ok(!sh('gh pr list; gh pr merge 1')); assert.ok(!sh('curl -X POST https://slack.com'));
  assert.ok(!sh('echo hi > /tmp/x')); assert.ok(!sh('node x.js $(cat secret)'));
  assert.ok(!sh('git status | head > /tmp/x'), 'redirect after an allowed pipe is still blocked');
  assert.ok(!sh('git log --format="$(touch /tmp/x)"'), 'command substitution inside double quotes is blocked');
  assert.ok(!sh('git branch -D feature'), 'destructive git branch flags are blocked');
  assert.ok(!sh('git branch new-branch'), 'creating a branch is blocked');
  assert.ok(!sh('git branch --create-reflog new-branch'), 'branch creation with flags is blocked');
  assert.ok(!sh('git branch --edit-description'), 'editing branch description is blocked');
  assert.ok(!sh('git diff --output=/tmp/x'), 'git diff --output file write is blocked');
  assert.ok(!check('Write', { file_path: '/tmp/x' }).ok); assert.ok(!check('mcp__slack__slack_post_message', {}).ok);
  assert.ok(check('Read', { file_path: '/tmp/x' }).ok);
});

test('routines: a flow keeps a long escalation prompt and the bug chat’s provider, model and effort', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lite-flow-'));
  const store = lite.createLite({ dataDir: dir });
  const long = 'x'.repeat(9000);
  const f = store.setRoutineFlow('r1', { triage: true, notify: 'important', escalate: { on: true, prompt: long, provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium', permissionMode: 'full' }, maxPerDay: 8 });
  assert.equal(f.escalate.prompt.length, 9000);
  assert.deepEqual([f.escalate.provider, f.escalate.model, f.escalate.effort, f.escalate.permissionMode], ['codex', 'gpt-6.1-sol', 'medium', 'full']);
  const g = store.setRoutineFlow('r2', { escalate: { on: true, prompt: 'p', provider: 'nope', effort: 'huge' } });
  assert.equal(g.escalate.provider, undefined); assert.equal(g.escalate.effort, undefined);
});

test('routines: a weekly routine runs on its day at its time', () => {
  const { nextRun, describeSchedule } = require('../lib/routines');
  const wed = new Date(2026, 9, 14, 12, 0).getTime(); // a Wednesday, noon
  const next = new Date(nextRun({ kind: 'weekly', time: '09:30', day: 1 }, wed));
  assert.equal(next.getDay(), 1); assert.equal(next.getHours(), 9); assert.equal(next.getMinutes(), 30);
  assert.ok(next.getTime() > wed && next.getTime() - wed < 7 * 864e5);
  assert.equal(describeSchedule({ kind: 'weekly', time: '09:30', day: 1 }), 'Every Monday at 9:30 AM');
});

test('waiting chats: only PR moves that matter are news; bots aren’t', () => {
  const { prChange, snapOf, prLinks, standing } = require('../lib/lite-waits');
  const pr = (o = {}) => snapOf({ state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', author: { login: 'ryan' }, latestReviews: [], ...o });
  const bot = { author: { login: 'latitude-pr-reviewer' }, state: 'COMMENTED' };
  assert.equal(prChange(null, pr(), 1), null, 'the first look only learns');
  assert.equal(prChange(pr(), pr({ latestReviews: [bot] }), 1), null);
  assert.equal(prChange(pr({ isDraft: true }), pr(), 7), 'PR #7 is out of draft');
  assert.equal(prChange(pr(), pr({ reviewDecision: 'APPROVED', latestReviews: [{ author: { login: 'sean' }, state: 'APPROVED' }] }), 7), 'PR #7 was approved by sean');
  assert.equal(prChange(pr(), pr({ state: 'MERGED' }), 7), 'PR #7 was merged');
  assert.equal(prChange(pr(), pr({ latestReviews: [{ author: { login: 'sean' }, state: 'COMMENTED' }] }), 7), 'sean reviewed PR #7');
  assert.equal(standing(pr({ isDraft: true })), 'Still a draft');
  assert.equal(standing(pr({ reviewDecision: null })), 'Open');
  assert.equal(standing(pr({ reviewDecision: 'REVIEW_REQUIRED' })), 'Review required');
  assert.equal(prChange({ unavailable: true }, pr(), 7), null, 'first successful read after an outage is a baseline');
  assert.deepEqual(prLinks('see https://github.com/a/b/pull/1 then https://github.com/a/b/pull/2.'), ['https://github.com/a/b/pull/2', 'https://github.com/a/b/pull/1']);
  assert.deepEqual(prLinks('https://github.com/A/B/pull/1 and HTTPS://GITHUB.COM/a/b/pull/1/files'), ['https://github.com/a/b/pull/1']);
  assert.equal(prChange(pr(), { ...pr(), state: 'UNKNOWN' }, 7), null);
});

test('waiting PRs keep checking known URLs even if the transcript cannot be read', async t => {
  const { createWaits } = require('../lib/lite-waits');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-wait-pr-'));
  t.after(() => fs.rmSync(dataDir, { force: true, recursive: true }));
  const c = { id: 'waiting', title: 'Waiting for merge', waiting: true };
  const url = 'https://github.com/acme/tool/pull/7';
  fs.writeFileSync(path.join(dataDir, 'lite-waits.json'), JSON.stringify({ waiting: { prs: { 'https://github.com/ACME/Tool/pull/7': { state: 'OPEN', draft: false, decision: '', reviews: {} } } } }));
  const reads = [], notes = [];
  const waits = createWaits({ dataDir, chats: () => [c], recentReplies: async () => { throw new Error('offline'); },
    view: async href => { reads.push(href); return { state: 'MERGED' }; }, notify: async (kind, notice) => notes.push(notice.title) });
  await waits.check();
  waits.decorate([c]);
  assert.deepEqual(reads, [url]);
  assert.deepEqual(notes, ['PR #7 was merged']);
  assert.deepEqual(c.waitPrs.map(p => [p.url, p.standing]), [[url, 'Merged']]);
});

test('Lite counts as used once it has been opened here; idle weeks are left alone unless switched on', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-used-'));
  const st = lite.createLite({ dataDir: dir });
  assert.ok(!st.get().used, 'a new install: not used, so no background checks');
  assert.equal(st.setLook({}).autoStartWeeks, false, 'the week-starter is off to begin with');
  assert.equal(st.markUsed(), true, 'the first opening');
  assert.equal(st.markUsed(), false, 'and only the first');
  assert.equal(lite.createLite({ dataDir: dir }).get().used, true, 'remembered');
  assert.equal(st.setLook({ autoStartWeeks: true }).autoStartWeeks, true, 'switched on');
  // A lite.json from before "used" was noted means Lite was in use there.
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-lite-old-'));
  fs.writeFileSync(path.join(old, 'lite.json'), JSON.stringify({ buckets: [] }));
  assert.equal(lite.createLite({ dataDir: old }).get().used, true);
});

test('pipeline: a folder’s GitHub repo comes from its remotes, the one gh would use', () => {
  const { githubRepoOf, pickRemote } = require('../lib/lite-pipeline');
  for (const u of ['https://github.com/latitudegames/latitude.git', 'https://github.com/latitudegames/latitude', 'https://github.com/latitudegames/latitude/',
    'git@github.com:latitudegames/latitude.git', 'git@github.com:latitudegames/latitude', 'ssh://git@github.com/latitudegames/latitude.git',
    'ssh://git@github.com:22/latitudegames/latitude.git', 'https://ryan:tok@github.com/latitudegames/latitude.git', '  https://www.github.com/latitudegames/latitude.git\n']) {
    assert.equal(githubRepoOf(u), 'latitudegames/latitude', u);
  }
  assert.equal(githubRepoOf('git@github.com:me/my.site.git'), 'me/my.site', 'dots in the name stay; only .git comes off');
  assert.equal(githubRepoOf('git@github.com-work:me/tool.git'), 'me/tool', 'an ssh host alias for GitHub');
  for (const u of ['https://gitlab.com/me/tool.git', 'git@gitlab.com:me/tool.git', 'https://bitbucket.org/me/tool', 'https://github.example.com/me/tool.git', '/srv/git/tool.git', '', null, 'https://github.com/me']) {
    assert.equal(githubRepoOf(u), null, String(u));
  }
  // `git config --get-regexp ^remote\.` lines: upstream beats origin (as gh picks), a default set with gh wins.
  const cfg = 'remote.origin.url git@github.com:ryan/latitude.git\nremote.origin.fetch +refs/heads/*:refs/remotes/origin/*\nremote.upstream.url https://github.com/latitudegames/latitude.git\n';
  assert.equal(pickRemote(cfg), 'latitudegames/latitude');
  assert.equal(pickRemote(`${cfg}remote.origin.gh-resolved base\n`), 'ryan/latitude', 'gh repo set-default');
  assert.equal(pickRemote('remote.origin.url https://gitlab.com/me/tool.git\nremote.mirror.url git@github.com:me/tool.git\n'), 'me/tool', 'the first remote that is on GitHub');
  assert.equal(pickRemote('remote.origin.url https://gitlab.com/me/tool.git\n'), null, 'not on GitHub: no pull requests');
  assert.equal(pickRemote(''), null);
  // A Host in ~/.ssh/config that is GitHub under another name counts, as it does for gh.
  const { sshAliases } = require('../lib/lite-pipeline');
  const sshCfg = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-ssh-')), 'config');
  fs.writeFileSync(sshCfg, 'Host work-gh\n  HostName github.com\n  User git\nHost *.corp\n  HostName github.com\nHost lab\n  HostName gitlab.com\n');
  const aliases = sshAliases(sshCfg);
  assert.deepEqual(aliases, ['work-gh']);
  assert.equal(githubRepoOf('git@work-gh:latitudegames/latitude.git', aliases), 'latitudegames/latitude');
  assert.equal(githubRepoOf('git@work-gh:latitudegames/latitude.git'), null, 'not without the ssh config');
  assert.equal(githubRepoOf('https://work-gh/latitudegames/latitude', aliases), null, 'ssh names are for ssh only');
  assert.equal(pickRemote('remote.origin.url git@work-gh:me/tool.git\n', aliases), 'me/tool');
  assert.deepEqual(sshAliases(path.join(os.tmpdir(), 'no-such-ssh-config')), []);
});

test('pipeline keeps GitHub check output on failure and scopes PR numbers to their repository', async () => {
  const { createPipeline } = require('../lib/lite-pipeline');
  const cwd = __dirname;
  const reports = { a: 'See https://github.com/other/tool/pull/7', b: 'See https://github.com/acme/tool/pull/7' };
  let checks = { out: '[{"name":"build","bucket":"fail"}]', error: 'exit code 1' };
  const run = async args => {
    if (args[1] === 'rev-parse') return { out: path.join(cwd, '.git') };
    if (args[1] === 'config') return { out: 'remote.origin.url https://github.com/acme/tool.git' };
    if (args[2] === 'checks') return checks;
    const list = args.includes('open') ? [{ number: 7, headRefName: 'fix/crash', isCrossRepository: true, state: 'OPEN', labels: [], updatedAt: at(NOW) }] : [];
    return { out: JSON.stringify(list) };
  };
  const pipe = createPipeline({ run, recentReplies: async id => reports[id] || '' });
  const chats = ['a', 'b', 'fork'].map(id => ({ id, cwd, title: id, branch: 'fix/crash', updated: NOW, runIsWorktree: id === 'fork' }));
  const first = await pipe.view(chats, [], NOW);
  assert.deepEqual(first.items.map(x => x.chat), ['b']);
  assert.deepEqual(first.items[0].pr.ci, { state: 'failing', failing: ['build'], pending: 0 });
  checks = { out: '', error: 'HTTP 403' };
  pipe.refresh();
  assert.equal((await pipe.view(chats, [], NOW)).items[0].pr.ci.state, 'unknown');
});

test('pipeline: manual refresh finds a newly available checkout and does not label checks with the wrong head', async () => {
  const { createPipeline } = require('../lib/lite-pipeline');
  let hasRepo = false, head = 'a'.repeat(40), statusHead = 'b'.repeat(40), labels = [];
  const root = path.join(__dirname, '..'), c = { id: 'shared', cwd: __dirname, title: 'Fix bug', branch: 'main', kind: 'bug', updated: NOW };
  const calls = [];
  const run = async (args, cwd) => {
    calls.push([args, cwd]);
    if (args[1] === 'rev-parse') return hasRepo ? { out: root } : { out: '', error: 'not a git repository' };
    if (args[1] === 'config') return { out: 'remote.origin.url https://github.com/LatitudeGames/Latitude.git' };
    if (args[2] === 'checks') return { out: '[{"name":"build","bucket":"pass"}]' };
    if (args[2] === 'view') return { out: JSON.stringify({ headRefOid: statusHead }) };
    return { out: JSON.stringify(args.includes('open') ? [{ number: 7, state: 'OPEN', headRefOid: head, labels }] : []) };
  };
  const pipe = createPipeline({ run, recentReplies: async () => 'Opened PR #7.' });
  assert.deepEqual((await pipe.view([c], [], NOW)).items, []);
  hasRepo = true;
  pipe.refresh();
  const moved = (await pipe.view([c], [], NOW)).items[0].pr;
  assert.deepEqual([moved.ci.state, moved.preview], ['unknown', null]);
  statusHead = head;
  labels = [{ name: 'preview' }];
  pipe.refresh();
  const current = (await pipe.view([c], [], NOW)).items[0];
  assert.deepEqual([current.stage, current.pr.ci.state, current.pr.preview], ['preview', 'passing', 'https://pr-7.preview.voyage.io/']);
  for (const [args, cwd] of calls.filter(([args]) => args[0] === 'gh')) {
    assert.equal(args[args.indexOf('-R') + 1], 'github.com/latitudegames/latitude');
    assert.equal(cwd, root);
  }
});

test('pipeline: Latitude keeps its preview links; every repo keeps the labels', () => {
  const { repoProfile, REPOS } = require('../lib/lite-pipeline');
  const lat = repoProfile('latitudegames/latitude');
  assert.equal(lat.preview, REPOS['latitudegames/latitude'].preview);
  assert.equal(lat.preview(17012), 'https://pr-17012.preview.voyage.io/', 'the same link the Bugs page always used');
  assert.equal(repoProfile('LatitudeGames/Latitude').preview, lat.preview, 'GitHub names ignore case');
  assert.deepEqual(Object.entries(lat.labels), [['community-qa', 'testers'], ['preview', 'preview']], 'testers win over preview');
  assert.deepEqual(lat.hide, ['agent-generated', 'community-qa-notified']);
  for (const other of ['me/tool', 'ryan/latitude', null]) {
    const p = repoProfile(other);
    assert.equal(p.preview, null, `${other}: no preview link without a known pattern`);
    assert.deepEqual([p.labels, p.hide], [lat.labels, lat.hide], `${other}: the same labels`);
  }
  // The UI takes the server's link rather than guessing one from the URL.
  const pages = fs.readFileSync(path.join(__dirname, '..', 'ui-lite', 'pages.js'), 'utf8');
  assert.match(pages, /const previewUrl = pr => \(pr && pr\.preview\) \|\| null;/);
});

test('pipeline: chats in a repo that isn’t on GitHub show without a pull request, and nothing asks gh', async () => {
  const cp = require('child_process');
  const { createPipeline, pickRemote } = require('../lib/lite-pipeline');
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-pipe-')));
  const git = (...a) => cp.execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' }).toString();
  git('init', '-q', '-b', 'fix/thing');
  git('remote', 'add', 'origin', 'https://gitlab.com/me/tool.git');
  git('remote', 'add', 'upstream', 'git@github.com:me/tool.git');
  assert.equal(pickRemote(git('config', '--get-regexp', '^remote\\.')), 'me/tool', 'real git config output reads the same');
  git('remote', 'remove', 'upstream');
  const logs = [];
  const p = createPipeline({ log: m => logs.push(m) });
  const chat = { id: 'c1', title: 'Fix the thing (from Daily sweep)', branch: 'fix/thing', runDir: repo, cwd: repo, runIsWorktree: false, fromRoutine: 'r1', kind: 'bug', updated: Date.now() };
  const v = await p.view([chat], []);
  assert.deepEqual(v.items.map(i => [i.chat, i.stage, i.repo, i.pr]), [['c1', 'working', null, null]]);
  assert.deepEqual([v.errors, logs], [[], []], 'no gh call, so no gh errors');
});

test('ui-lite readability & accessibility: no text under 11px, opaque muted placeholders, and named routine controls', () => {
  for (const file of ['lite.css', 'themes-pro.css']) {
    const css = fs.readFileSync(path.join(__dirname, '..', 'ui-lite', file), 'utf8');
    const pxSizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map(m => Number(m[1]));
    const shortSizes = [...css.matchAll(/font:\s*(?:[a-z0-9]+\s+)*([\d.]+)px\b/gi)].map(m => Number(m[1]));
    for (const s of [...pxSizes, ...shortSizes]) {
      assert.ok(s >= 11, `${file} has font size ${s}px (< 11px)`);
    }
  }
  const liteCss = fs.readFileSync(path.join(__dirname, '..', 'ui-lite', 'lite.css'), 'utf8');
  assert.match(liteCss, /input::placeholder,\s*textarea::placeholder\s*\{\s*color:\s*var\(--muted\);\s*opacity:\s*1;\s*\}/);
  const rtSrc = fs.readFileSync(path.join(__dirname, '..', 'ui-lite', 'routines.js'), 'utf8');
  for (const name of ['kind', 'time', 'every', 'cron', 'command', 'srcEvery', 'filter', 'channel', 'account', 'model', 'perm', 'chatTo', 'stopHours', 'escPrompt', 'notify']) {
    const re = new RegExp(`name="${name}"[^>]*aria-label="[^"]+"`);
    assert.match(rtSrc, re, `routineEditorView control "${name}" has an aria-label`);
  }
});

test('Your days: each day’s tokens and chats, the streak (today counts once it has work), the longest run and the best day', () => {
  const { daysView } = require('../lib/lite-tokens');
  const now = new Date(2026, 11, 7, 15, 0);   // Monday 7 December, 3 PM, this computer's time
  const ledger = { at: 1, files: {
    a: { provider: 'claude', sid: 'S1', days: { '2026-12-06': [10, 100, 0, 5], '2026-12-05': [1, 1, 1, 1], '2026-12-04': [1, 0, 0, 0] } },
    b: { provider: 'codex', sid: 'S2', days: { '2026-12-06': [0, 0, 0, 1000], '2026-12-01': [3, 0, 0, 0] } },
    c: { provider: 'claude', sid: 's1', days: { '2026-12-06': [1, 0, 0, 0] } },   // the same chat (a helper's file), counted once that day
    d: { provider: 'claude', days: { '2026-11-20': [1, 0, 0, 0], '2026-11-21': [1, 0, 0, 0], '2026-11-22': [1, 0, 0, 0], '2026-11-23': [1, 0, 0, 0], '2026-11-24': [0, 0, 0, 0] } },
  } };
  const v = daysView(ledger, now, 30);
  assert.equal(v.days.length, 30);
  assert.equal(v.days[29].day, '2026-12-07');
  const dec6 = v.days.find(x => x.day === '2026-12-06');
  assert.deepEqual(dec6, { day: '2026-12-06', total: 1116, fresh: 1016, claude: 116, codex: 1000, gemini: 0, chats: 2 });
  assert.equal(v.todayCounts, false, 'nothing yet today');
  assert.equal(v.streak, 3, 'the 4th, 5th and 6th: still standing from yesterday');
  assert.equal(v.longest, 4, '20–23 November (a day of zeros is no work)');
  assert.equal(v.longestBefore, 4, 'the longest before the run going now (the 4th to the 6th)');
  assert.deepEqual(v.best, { day: '2026-12-06', total: 1116 });
  assert.equal(v.bestChats.chats, 2);
  assert.equal(v.since, '2026-11-20');
  assert.equal(v.usual.days, 8, 'the days with work in the 30 before today (the 24th had only zeros)');
  // Some work today: today joins the run.
  ledger.files.a.days['2026-12-07'] = [5, 0, 0, 0];
  const w = daysView(ledger, now, 30);
  assert.equal(w.todayCounts, true);
  assert.equal(w.streak, 4);
  assert.equal(w.today.total, 5);
  assert.equal(w.longestBefore, 4, 'four days in a row: level with the record, not past it');
  ledger.files.a.days['2026-12-03'] = [1, 0, 0, 0];
  const x = daysView(ledger, now, 30);
  assert.equal(x.streak, 5); assert.equal(x.longestBefore, 4, 'five days in a row beats it'); assert.equal(x.longest, 5);
  delete ledger.files.a.days['2026-12-03'];
  // A gap yesterday: the run starts again.
  delete ledger.files.a.days['2026-12-06']; delete ledger.files.b.days['2026-12-06']; delete ledger.files.c.days['2026-12-06'];
  assert.equal(daysView(ledger, now, 30).streak, 1);
  // No ledger yet.
  const none = daysView(null, now, 7);
  assert.equal(none.days.length, 7); assert.equal(none.streak, 0); assert.equal(none.best, null); assert.equal(none.usual, null);
});

test('Last week: Monday to Sunday before this week, its best day, top projects, and the week before', () => {
  const { weekView } = require('../lib/lite-tokens');
  const now = new Date(2026, 11, 9, 10, 0);   // Wednesday 9 December: last week is 30 November to 6 December
  const ledger = { files: {
    a: { provider: 'claude', sid: 'A', cwd: 'C:/p/Rebirth', days: { '2026-11-30': [10, 0, 0, 0], '2026-12-02': [100, 0, 0, 0], '2026-12-07': [999, 0, 0, 0] } },
    b: { provider: 'codex', sid: 'B', cwd: 'C:/p/Heavens', days: { '2026-12-06': [5, 5, 0, 0], '2026-11-25': [40, 0, 0, 0] } },
    c: { provider: 'claude', sid: 'C', cwd: 'C:/p/Rebirth', days: { '2026-11-29': [1, 0, 0, 0] } },
  } };
  const place = (sid, cwd) => ({ key: cwd, name: cwd.split('/').pop() });
  const w = weekView(ledger, place, now);
  assert.equal(w.from, '2026-11-30'); assert.equal(w.to, '2026-12-06');
  assert.equal(w.total, 120); assert.equal(w.fresh, 115); assert.equal(w.chats, 2); assert.equal(w.activeDays, 3);
  assert.deepEqual(w.best, { day: '2026-12-02', total: 100 });
  assert.deepEqual(w.projects.map(p => [p.name, p.total]), [['Rebirth', 110], ['Heavens', 10]]);
  assert.deepEqual(w.prev, { total: 41, chats: 2 });
  // On a Monday, last week is the seven days just ended.
  assert.equal(weekView(ledger, place, new Date(2026, 11, 7, 9)).from, '2026-11-30');
});

test('Your days and last week take in a day’s tokens counted elsewhere (Gemini’s)', () => {
  const { daysView, weekView } = require('../lib/lite-tokens');
  const now = new Date(2026, 11, 7, 15, 0);
  const ledger = { files: { a: { provider: 'claude', sid: 'A', days: { '2026-12-05': [10, 0, 0, 0] } } } };
  const v = daysView(ledger, now, 7, { '2026-12-06': 50, '2026-12-07': 5 });
  assert.equal(v.streak, 3, 'Gemini’s days count toward the streak');
  assert.deepEqual(v.best, { day: '2026-12-06', total: 50 });
  assert.equal(v.today.gemini, 5); assert.equal(v.today.chats, 0);
  const w = weekView(ledger, () => ({ key: 'x', name: 'x' }), now, { '2026-12-06': 50, '2026-11-29': 7 });
  assert.equal(w.total, 60); assert.equal(w.prev.total, 7);
});
