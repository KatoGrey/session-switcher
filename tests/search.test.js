'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { searchPage, searchOthersAsync } = require('../lib/chatsearch');

const projects = [
  { name: 'Atlas', cwd: '/a/Atlas', sessions: [{ id: 'lead', updated: 2 }, { id: 'codex', provider: 'codex', updated: 7 }] },
  { name: 'Atlas', cwd: '/b/Atlas', sessions: [{ id: 'other', provider: 'codex', updated: 1 }, { id: 'recent', provider: 'gemini', updated: 9 }] },
];
const hit = (id, count, inTitle = false) => ({ id, count, inTitle, snippet: id });
const hits = [hit('Hidden', 900, true), hit('LEAD', 3), hit('lead', 1), hit('other', 2, true), hit('recent', 1), hit('codex', 2)];
const ids = result => result.hits.map(h => h.id);

test('a continuation keeps the original ranking while activity changes between pages', () => {
  const sessions = Array.from({ length: 61 }, (_, i) => ({ id: 's' + i, updated: 61 - i }));
  const hits = sessions.map(s => hit(s.id, 1)), times = new Map();
  const page = (offset, ranking = times) => searchPage(hits, [{ name: 'Demo', cwd: '/demo', sessions }], { sort: 'recent', offset }, ranking);
  const first = ids(page(0));
  sessions[60].updated = 999;
  assert.equal(new Set([...first, ...ids(page(60))]).size, 61);
  assert.equal(ids(page(0, new Map()))[0], 's60', 'a fresh search sees the new activity');
  sessions.pop();
  assert.equal(page(0).total, 60, 'a removed chat disappears');
});

test('search reuses a bounded set of completed matches only for an explicit continuation', () => {
  const { createSearchCache } = require('../lib/chatsearch');
  let time = 100;
  const cache = createSearchCache({ now: () => time, ttl: 30000, maxHits: 8, maxEntries: 2 });
  const results = { hits, progress: { ready: true, done: 10, total: 10 } };
  const token = cache.remember('pear', results);
  assert.ok(token);
  assert.equal(cache.get('pear', token), results);
  assert.equal(cache.get('pears', token), null);
  assert.equal(cache.get('pear'), null);
  assert.equal(cache.remember('partial', { ...results, progress: { ready: false } }), null);
  assert.equal(cache.remember('oversize', { ...results, hits: Array(9) }), null);
  cache.remember('first', results);
  const two = cache.remember('second', results);
  assert.equal(cache.get('pear', token), null, 'evicts the oldest query');
  assert.equal(cache.get('second', two), results);
  time += 30001;
  assert.equal(cache.get('second', two), null, 'expires between requests');
});

test('search pages count visible chats once and retain the best excerpt for a shared chat', () => {
  const page = searchPage(hits, projects);
  assert.deepEqual(ids(page), ['other', 'lead', 'codex', 'recent']);
  assert.equal(page.hits[1].snippet, 'LEAD');
  assert.equal(page.hits[1].cwd, '/a/Atlas');
  assert.equal(page.total, 4);
  assert.deepEqual(page.providers, { claude: 1, codex: 2, gemini: 1 });
  assert.deepEqual(page.projects, [
    { name: 'Atlas', cwd: '/a/Atlas', count: 2 }, { name: 'Atlas', cwd: '/b/Atlas', count: 2 },
  ]);
});

test('search filters use the actual project path and the lead assistant, before paging', () => {
  const page = searchPage(hits, projects, { provider: 'codex', cwd: '/b/Atlas' });
  assert.deepEqual(ids(page), ['other']);
  assert.equal(page.total, 1);
  assert.deepEqual(page.providers, { codex: 1, gemini: 1 });
  assert.deepEqual(page.projects.map(p => p.count), [1, 1]);
  assert.deepEqual(ids(searchPage(hits, projects, { sort: 'recent' })), ['recent', 'codex', 'lead', 'other']);
  assert.deepEqual(ids(searchPage(hits, projects, { cwd: '/missing' })), []);
  assert.deepEqual(ids(searchPage(hits, projects, { provider: 'missing' })), []);
});

test('a page that disappears during indexing moves back to the last page', () => {
  const sessions = Array.from({ length: 65 }, (_, i) => ({ id: 's' + i, updated: i }));
  const page = offset => searchPage(sessions.map(s => hit(s.id, 1)), [{ name: 'Tiny', cwd: '/tiny', sessions }], { offset });
  assert.equal(page(-1).hits.length, 60);
  assert.equal(page('not a number').offset, 0);
  assert.equal(page(60).total, 65);
  assert.deepEqual(ids(page(60)), ['s4', 's3', 's2', 's1', 's0']);
  assert.equal(page(120).offset, 60);
  assert.equal(page(120).hits.length, 5);
});

test('an already cancelled search never reads more transcripts, including an empty list', async () => {
  const controller = new AbortController();
  controller.abort(new Error('left search'));
  let reads = 0;
  const search = list => searchOthersAsync(list, 'needle', () => { reads++; }, { signal: controller.signal });
  await assert.rejects(search(projects), /left search/);
  assert.equal(reads, 0);
  await assert.rejects(search([]), /left search/);
});
