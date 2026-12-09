'use strict';
// Latitude tool calls that only read go ahead without asking; anything else still asks (lib/mcpsafe.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../lib/mcpsafe');

// (SQL only for a tool that runs a query, its first word query: get-query-results and the like carry none.)
const read = (category, tool, name = 'mcp__latitude__run', params = /^(postgres|athena)$/.test(category) && m.words(tool)[0] === 'query' ? { sql: 'SELECT 1' } : {}) => m.classify(name, { category, tool, params }).read;
const sql = (q, category = 'postgres') => m.classify('mcp__latitude__run', { category, tool: 'query', params: { sql: q } });

test('a tool named for a change asks, wherever the change word is and however the name is written', () => {
  for (const t of ['resolve-incident', 'resolveIncident', 'resolve_incident', 'get-resolve-incident', 'ping-user', 'check-and-fix', 'get-and-clear', 'find-and-replace', 'trace-and-kill', 'tail-and-truncate',
    'get-and-drop', 'list-and-truncate', 'check-and-apply', 'get-then-revert', 'search-and-mark', 'find-and-tag', 'get-and-page', 'check-and-escalate', 'get-and-assign', 'get-and-ack', 'check-and-acknowledge',
    'list-and-snooze', 'list-and-mute', 'get-and-silence', 'check-and-trigger', 'get-and-run', 'check-and-execute', 'check-and-restart', 'check-and-deploy', 'check-and-merge', 'get-and-close', 'get-and-reopen',
    'check-and-approve', 'check-and-reject', 'get-and-comment', 'get-and-reply', 'get-and-send', 'check-and-notify', 'find-and-invite', 'find-and-kick', 'find-and-ban', 'searchAndReplace', 'getAndClear']) assert.equal(read('sentry', t), false, t);
  for (const t of ['resolve-issue', 'resolve', 'ping']) assert.equal(read('sentry', t), false, `${t}: not a reading word any more`);
  assert.equal(read('incident', 'check-in'), false, 'a change named in two words (check in) asks too');
  assert.equal(read('github', 'check-out-branch'), false);
  assert.match(m.classify('mcp__latitude__run', { category: 'pager', tool: 'resolve-incident' }).why, /resolve-incident/);
});

test('reads whose last words are nouns still go ahead: get-*, list-*, search-*, query-* on read-only categories', () => {
  for (const [c, t] of [['github', 'get-run'], ['github', 'list-workflow-runs'], ['notion', 'get-page'], ['notion', 'get-page-markdown'], ['slack', 'get-thread-replies'], ['github', 'list-tags'], ['linear', 'list-comments'],
    ['datadog', 'query-metrics'], ['datadog', 'list-monitors'], ['sentry', 'search-issues'], ['grafana', 'get-dashboard'], ['github', 'get-pr-checks'], ['datadog', 'search-traces'], ['github', 'list-deployments'], ['community', 'check-seen'], ['helpdesk', 'get-ticket-history']]) assert.equal(read(c, t), true, `${c}/${t}`);
});

test('a query that writes asks: only plain SELECT, WITH … SELECT, EXPLAIN and SHOW go ahead', () => {
  for (const q of ['SELECT 1', 'select id, email from accounts.users where email = \'a@b.c\'', '  -- who signed up\n SELECT COUNT(*) FROM accounts.users;', 'WITH x AS (SELECT 1 AS n) SELECT n FROM x', 'EXPLAIN SELECT * FROM t',
    'SHOW search_path', 'SELECT \'please delete me\' AS note', 'SELECT "update" FROM t', 'SELECT replace(name, \'a\', \'b\') FROM t', '/* a; b */ SELECT 1']) assert.equal(sql(q).read, true, q);
  for (const q of ['DELETE FROM accounts.users', 'UPDATE accounts.users SET email = null', 'INSERT INTO t VALUES (1)', 'DROP TABLE t', 'ALTER TABLE t ADD c int', 'TRUNCATE t', 'GRANT ALL ON t TO x', 'REVOKE ALL ON t FROM x',
    'select 1; delete from t', 'SELECT 1; DROP TABLE t;', 'WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d', 'EXPLAIN ANALYZE DELETE FROM t', 'SELECT * INTO backup FROM t', 'SELECT * FROM t FOR UPDATE', 'CREATE TABLE x AS SELECT 1',
    'COPY t TO \'/tmp/x\'', 'SET ROLE admin', 'VACUUM t', 'CALL do_things()', 'SELECT pg_terminate_backend(123)', 'SELECT setval(\'s\', 1)', 'SELECT 1 $$; DROP TABLE t; $$', 'MERGE INTO t USING s ON true WHEN MATCHED THEN DELETE', 'UNLOAD (SELECT 1) TO \'s3://x\'', '']) assert.equal(sql(q).read, false, JSON.stringify(q));
  assert.equal(sql('DELETE FROM t', 'athena').read, false, 'Athena too');
  assert.equal(sql('SELECT 1', 'athena').read, true);
  assert.equal(m.classify('mcp__latitude__run', { category: 'postgres', tool: 'query', params: {} }).read, false, 'a query with no SQL to look at asks');
  assert.equal(m.classify('mcp__latitude__run', { category: 'postgres', tool: 'query', params: { query: 'DELETE FROM t' } }).read, false, 'under either key');
  assert.equal(m.classify('mcp__latitude__run', { category: 'datadog', tool: 'search-logs', params: { query: 'service:web status:error' } }).read, true, 'a log search’s query isn’t SQL');
  assert.equal(m.classify('mcp__latitude__run', { category: 'grafana', tool: 'query-database', params: { sql: 'DROP TABLE t' } }).read, false, 'SQL anywhere is checked');
  assert.match(sql('DELETE FROM t').why, /SQL/);
});

test('SQL is read left to right: comment marks inside strings, and quotes inside comments, hide nothing', () => {
  for (const q of ['WITH x AS (SELECT \'/*\'), d AS (DELETE FROM t RETURNING 1) SELECT \'*/\' FROM d', 'SELECT \'/*\', 1; DELETE FROM t; SELECT \'*/\'', 'SELECT "/*", pg_terminate_backend(1), "*/" FROM t',
    'SELECT \'--\', 1; DELETE FROM t', 'SELECT 1 /* \' */ ; DELETE FROM t; -- \'', 'SELECT 1 -- \'\n; DELETE FROM t; -- \'', 'SELECT 1 /* /* */ \' */ ; DELETE FROM t; -- \'', 'SELECT 1 /* unclosed',
    'SELECT \'it\'\'s\'; DELETE FROM t']) assert.equal(sql(q).read, false, q);
  for (const q of ['SELECT \'/*\' AS a, \'*/\' AS b', 'SELECT \'--\' AS a', 'SELECT "a/*b" FROM t', 'SELECT 1 /* it\'s */', 'SELECT \'it\'\'s; delete\' AS a', 'SELECT 1 -- it\'s; delete\n']) assert.equal(sql(q).read, true, q);
});

test('SQL strings with backslash escapes, and quoted function names, aren’t plain reads', () => {
  for (const q of ['SELECT E\'\\\'\' ; DELETE FROM t ; SELECT E\'\\\'\'', 'SELECT e\'a\\nb\'', 'SELECT \'a\\\'; DELETE FROM t; --\'', 'SELECT "pg_terminate_backend"(123)', 'SELECT pg_catalog."setval"(\'s\',1)',
    'SELECT "setval" (\'s\', 1)', 'SELECT pg_terminate_backend/**/(1)']) assert.equal(sql(q).read, false, q);
  assert.equal(sql('SELECT "count" FROM t').read, true, 'a quoted column is still fine');
});

test('every SQL a call carries must read, under sql, statement or query', () => {
  const run = params => m.classify('mcp__latitude__run', { category: 'postgres', tool: 'query', params }).read;
  assert.equal(run({ sql: 'SELECT 1', query: 'DELETE FROM t' }), false);
  assert.equal(run({ sql: 'SELECT 1', statement: 'DROP TABLE t' }), false);
  assert.equal(run({ statement: 'SELECT 1', query: 'SELECT 2' }), true);
});

test('side-effect functions ask: notify, stats resets, try-advisory locks, sleeps', () => {
  for (const q of ['SELECT pg_notify(\'c\', \'x\')', 'SELECT pg_stat_reset()', 'SELECT pg_stat_reset_shared(\'bgwriter\')', 'SELECT pg_try_advisory_lock(1)', 'SELECT pg_try_advisory_xact_lock(1)', 'SELECT pg_sleep(100)', 'SELECT pg_sleep_for(\'1 hour\')']) assert.equal(sql(q).read, false, q);
});

test('SQL in any category is checked when it looks like SQL; a free-text query isn’t SQL', () => {
  const c = (category, params, tool = 'search-logs') => m.classify('mcp__latitude__run', { category, tool, params }).read;
  assert.equal(c('metabase', { query: 'DELETE FROM t' }, 'query-card'), false);
  assert.equal(c('grafana', { query: '  /* x */ ( UPDATE t SET a = 1 )' }, 'query-database'), false);
  assert.equal(c('bigquery', { statement: 'INSERT INTO t VALUES (1)' }, 'query'), false);
  assert.equal(c('metabase', { query: 'SELECT 1' }, 'query-card'), true);
  assert.equal(c('sentry', { query: 'error in checkout' }, 'search-issues'), true, 'a search string');
  assert.equal(c('datadog', { query: 'service:web status:error' }), true);
  assert.equal(c('linear', { query: 'deleted accounts' }, 'search-issues'), true, 'a word that starts like a keyword isn’t one');
});

test('a tool name that joins two things asks, whatever the second is', () => {
  for (const t of ['get-and-re-run', 'getAndReRun', 'check-and-auto-run', 'get-and-force-run', 'find-and-auto-tag', 'get-and-modify', 'get-and-email', 'get-and-store', 'get-and-invoke', 'get-and-restore', 'get-and-unpublish',
    'get-then-archive-old', 'list-or-create', 'get-plus-notify']) assert.equal(read('sentry', t), false, t);
});

test('reads that only name things go ahead: Athena query results, JSON paths, nouns that are verbs elsewhere, tail and trace', () => {
  for (const t of ['get-query-results', 'get-query-execution', 'list-query-executions']) assert.equal(read('athena', t), true, `athena/${t}`);
  for (const q of ['SELECT json_extract_scalar(payload, \'$.user.id\') FROM events', 'SELECT jsonb_path_query(doc,\'$.a\') FROM t', 'SELECT * FROM t WHERE a LIKE \'%$%\'', 'SELECT "$x" FROM t']) assert.equal(sql(q).read, true, q);
  for (const q of ['SELECT $1', 'SELECT $tag$ x $tag$', 'SELECT 1 $$; DROP TABLE t; $$']) assert.equal(sql(q).read, false, `${q}: outside a string`);
  for (const [c, t] of [['github', 'get-release'], ['github', 'get-latest-release'], ['sentry', 'get-release-health'], ['sentry', 'list-release-commits'], ['github', 'get-label'], ['notion', 'get-block'], ['notion', 'get-block-children'],
    ['launchdarkly', 'get-feature-flag'], ['launchdarkly', 'get-flag'], ['deploys', 'get-rollout-status'], ['linear', 'get-link'], ['jira', 'get-issue-link'], ['stripe', 'get-checkout-session'], ['alerts', 'get-silence'], ['slack', 'get-pin'],
    ['queue', 'get-retry-count'], ['jira', 'get-fix-version'], ['datadog', 'get-drop-rate'], ['linear', 'get-follow-ups'], ['jira', 'get-complete-issues'], ['datadog', 'tail-logs'], ['datadog', 'trace-request'], ['sentry', 'trace'], ['datadog', 'tail']]) assert.equal(read(c, t), true, `${c}/${t}`);
  for (const t of ['release-build', 'label-issue', 'flag-user', 'rollout-feature', 'link-issues', 'pin-message', 'retry-job', 'fix-issue', 'drop-table', 'complete-task', 'block-user', 'checkout-branch', 'silence-alert', 'follow-issue']) assert.equal(read('github', t), false, t);
});

test('the look-ups chats really make go ahead: Athena, Postgres (read-only), Datadog, Sentry, GitHub reads', () => {
  for (const [c, t] of [['athena', 'query'], ['postgres', 'query'], ['datadog', 'search-logs'], ['datadog', 'search-traces'], ['sentry', 'list-projects'], ['sentry', 'get-event'], ['sentry', 'list-replays'], ['github', 'list-open-prs'], ['github', 'get-run'], ['github', 'get-pr-failed-logs'], ['github', 'check-pr-readiness'], ['linear', 'getIssue']]) assert.equal(read(c, t), true, `${c}/${t}`);
  assert.equal(read('datadog', 'search-logs', 'mcp__latitude-remote__run'), true, 'under either server name');
});

test('anything that changes, sends, runs or costs still asks, and so do the categories that always ask', () => {
  for (const [c, t] of [['github', 'trigger-workflow'], ['github', 'rerun-pr-checks'], ['github', 'create-pr'], ['github', 'create-commit-and-push'], ['github', 'nudge-reviewers'], ['github', 'pr-author-reminders'], ['github', 'review_comment'], ['github', 'update-pr'], ['datadog', 'submit-metric'], ['slack', 'send-message'], ['ai-eval', 'action-eval'], ['image', 'generate-image'], ['github', 'get-and-delete'], ['postgres-admin', 'query'], ['agent-browser', 'get-page'], ['local', 'list-files'], ['schedule', 'list-jobs']]) assert.equal(read(c, t), false, `${c}/${t}`);
});

test('only Latitude’s tool, and only a call that says what it is', () => {
  assert.equal(read('datadog', 'search-logs', 'mcp__other__run'), false);
  assert.equal(read('datadog', 'search-logs', 'Bash'), false);
  assert.equal(m.classify('mcp__latitude__run', null).read, false);
  assert.equal(m.classify('mcp__latitude__run', { category: 'datadog' }).read, false);
  assert.match(m.classify('mcp__latitude__run', { category: 'github', tool: 'create-pr' }).why, /create-pr/);
  assert.deepEqual(m.words('get-pr_failedLogs'), ['get', 'pr', 'failed', 'logs']);
});

test('a chat answers a Latitude read itself and shows you a card for one that changes something', () => {
  const { LiveChat } = require('../lib/chat');
  const run = prefs => {
    const chat = new LiveChat({ cfg: { prefs }, account: { id: 'a' }, cwd: process.cwd() });
    const wrote = [], shown = [];
    chat.write = o => wrote.push(o);
    chat.emit = e => shown.push(e);
    chat.setState = () => {};
    const ask = (id, tool) => chat.handleControl({ request_id: id, request: { subtype: 'can_use_tool', tool_name: 'mcp__latitude__run', tool_use_id: `t${id}`, input: { category: 'github', tool } } });
    ask('1', 'list-open-prs'); ask('2', 'create-pr');
    return { wrote, shown };
  };
  const on = run({});
  assert.equal(on.wrote.length, 1);
  assert.deepEqual(on.wrote[0].response, { subtype: 'success', request_id: '1', response: { behavior: 'allow', updatedInput: { category: 'github', tool: 'list-open-prs' }, toolUseID: 't1' } });
  assert.deepEqual(on.shown.filter(e => e.kind === 'permission').map(e => e.requestId), ['2'], 'only the one that changes something asks');
  const off = run({ latitudeReadsClaude: false });
  assert.equal(off.wrote.length, 0, 'Setup’s switch off keeps every one asking');
  assert.deepEqual(off.shown.filter(e => e.kind === 'permission').map(e => e.requestId), ['1', '2']);
});

test('a Codex chat answers Codex’s approval for a Latitude read itself, shows a card for the rest, and Setup can turn it off', () => {
  const { CodexChat } = require('../lib/codex');
  const ask = (prefs, tool, server = 'latitude') => {
    const responded = [], shown = [];
    const srv = { listeners: new Set(), respond: (rid, r) => responded.push([rid, r]), respondError: (rid, e) => responded.push([rid, { error: e }]), request: () => new Promise(() => {}) };
    const chat = new CodexChat({ cfg: { prefs }, account: { id: 't', name: 'T' }, cwd: process.cwd(), codex: { server: () => srv, models: async () => [] } });
    chat.srv = srv; chat.emit = e => shown.push(e); chat.setState = () => {};
    chat.onRequest({ id: 0, method: 'mcpServer/elicitation/request', params: { threadId: 'x', serverName: server, mode: 'form', message: `Allow the ${server} MCP server to run tool "run"?`, requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'run', tool_params: { category: 'sentry', tool } } } });
    return { chat, responded, cards: shown.filter(e => e.kind === 'permission') };
  };
  const read = ask({}, 'list-projects');
  assert.deepEqual(read.responded, [[0, { action: 'accept', content: {} }]], 'id 0 is answered too');
  assert.equal(read.cards.length, 0);
  const write = ask({}, 'create-issue');
  assert.equal(write.responded.length, 0);
  assert.equal(write.cards.length, 1);
  assert.equal(write.cards[0].toolName, 'mcp__latitude__run');
  assert.match(write.cards[0].view.summary, /sentry · create-issue/);
  write.chat.answer('0', { decision: 'allow' });
  assert.deepEqual(write.responded, [[0, { action: 'accept', content: {} }]]);
  const off = ask({ latitudeReadsCodex: false }, 'list-projects');
  assert.equal(off.cards.length, 1, 'Setup’s switch off: it asks');
  off.chat.answer('0', { decision: 'deny' });
  assert.deepEqual(off.responded, [[0, { action: 'decline' }]]);
  assert.equal(ask({}, 'list-projects', 'other').cards.length, 1, 'another server’s tools always ask');
});

test('Gemini’s call_mcp_tool step reads as the same call in Claude Code’s naming', () => {
  const c = m.geminiCall('call_mcp_tool', { ServerName: 'latitude', ToolName: 'run', Arguments: '{"category":"postgres","tool":"query","params":{"sql":"SELECT 1"}}' });
  assert.equal(c.toolName, 'mcp__latitude__run');
  assert.equal(c.server, 'latitude');
  assert.deepEqual(c.input, { category: 'postgres', tool: 'query', params: { sql: 'SELECT 1' } }, 'its arguments, from JSON in a string too');
  assert.equal(m.classify(c.toolName, c.input).read, true);
  assert.equal(m.classify(m.geminiCall('call_mcp_tool', { ServerName: 'latitude', ToolName: 'run', Arguments: { category: 'discord', tool: 'send-message' } }).toolName, { category: 'discord', tool: 'send-message' }).read, false);
  assert.equal(m.geminiCall('run_command', { CommandLine: 'x' }), null, 'only MCP steps');
  assert.equal(m.geminiCall('call_mcp_tool', { ServerName: 'latitude' }), null, 'no tool, no call');
  assert.equal(m.autoAllow({ prefs: { latitudeReadsGemini: false } }, 'gemini'), false);
  assert.equal(m.autoAllow({ prefs: {} }, 'gemini'), true, 'on unless Setup turns it off');
});

test('second review: overlapping comments, a lone carriage return, more side effects and SQL in other places ask; common reads still read', () => {
  const c = (category, tool, params) => m.classify('mcp__latitude__run', { category, tool, params }).read;
  // A comment whose closing * also opens a nested one hides what follows from a scan that closes it there.
  assert.equal(c('postgres', 'query', { sql: "SELECT 1 /* /*/ ' */ */ ; DELETE FROM t; -- '" }), false);
  // A -- comment ended by a lone \r (Postgres ends it there; Latitude's own check doesn't): COMMIT, then a write.
  assert.equal(c('postgres', 'query', { sql: "SELECT 1 /* /*/ ' */ */ --x\r; COMMIT; DELETE FROM t; -- '\n" }), false);
  for (const q of ['SELECT pg_stat_statements_reset()', "SELECT aws_s3.query_export_to_s3('SELECT 1', aws_commons.create_s3_uri('b','k','r'))", "SELECT aws_lambda.invoke('f','{}')", "SELECT http_post('u','x','t')", "SELECT net.http_post('u')", "SELECT pg_logical_slot_get_changes('s', NULL, NULL)", 'SELECT gin_clean_pending_list(1)', "SELECT pg_ls_dir('.')"]) assert.equal(c('postgres', 'query', { sql: q }), false, q);
  // A keyword straight after a number (Postgres 14 reads 1into as 1 INTO).
  assert.equal(c('postgres', 'query', { sql: 'SELECT 1into backup FROM t' }), false);
  assert.equal(c('postgres', 'query', { sql: 'SELECT * FROM t LIMIT 1for share' }), false);
  assert.equal(c('tala', 'query', {}), false, 'tala runs SQL too');
  // SQL elsewhere in the call.
  assert.equal(c('sentry', 'search', { query: ';DELETE FROM t' }), false);
  assert.equal(c('sentry', 'search', { query: '/* /* */ */ DELETE FROM t' }), false);
  assert.equal(c('sentry', 'search', { query: 'REPLACE INTO t VALUES (1)' }), false);
  assert.equal(c('sentry', 'search', { query: ['DELETE FROM t'] }), false);
  assert.equal(c('sentry', 'search', { sql_query: 'DELETE FROM t' }), false);
  assert.equal(c('postgres', 'explain', { sql_query: 'DELETE FROM t' }), false);
  // Names whose capitals hide where the words are.
  assert.equal(c('aidungeon', 'BrowseR-login', {}), false);
  assert.equal(c('sentry', 'getPRAndRun', {}), false);
  // Reads that must still read.
  assert.equal(c('postgres', 'query', { sql: "SELECT data #>> '{a,b}' FROM t" }), true, 'Postgres JSON operator');
  assert.equal(c('athena', 'query', { sql: "SELECT * FROM t WHERE regexp_like(msg, '\\d+')" }), true, 'Athena strings take no escapes');
  assert.equal(c('postgres', 'query', { sql: "SELECT * FROM t WHERE msg ~ '\\d+'" }), false, 'a Postgres string with a backslash still asks');
  assert.equal(c('ai-eval', 'get-eval-runs', {}), true);
  assert.equal(c('growthbook', 'get-experiment-start-checklist', {}), true);
  assert.equal(c('athena', 'get-query-results', { queryExecutionId: 'abc-123' }), true);
  assert.equal(c('linear', 'getIssue', {}), true);
  assert.equal(c('sentry', 'search-issues', { query: 'error in checkout' }), true);
});
