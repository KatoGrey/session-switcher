'use strict';
// Latitude's agent tools (the `latitude` MCP server: one tool, run(category, tool, params)) run with Latitude's
// shared agent credentials. The Latitude clone asks before every one of them (an `ask` rule on mcp__latitude__*),
// which is right for a tool that changes something and slow for the many that only read: a PR review can make
// dozens of Datadog, Athena and Sentry look-ups. This says which calls only read, so a chat can let those through
// and still ask you about the rest.
//
// A call only reads when its tool's name starts with a reading word (list, get, search, query…) and no part of it
// is a changing word (create, update, trigger, send, clear…) or a joining one (get-and-…), and its category isn't one
// that always asks; any SQL it carries must be a plain SELECT (or WITH … SELECT, EXPLAIN, SHOW). Anything that isn't plainly a read asks: when
// a word could mean a change, it's taken to.

// MCP tools this applies to: Latitude's server, by either of the names it's added under.
const LATITUDE_TOOL = /^mcp__latitude(?:-remote)?__run$/;
// (Not resolve or ping: resolve-incident and ping-user change things. tail-and-truncate asks for its "and".)
const READ_FIRST = new Set(['list', 'get', 'search', 'query', 'read', 'find', 'check', 'analyze', 'analyse', 'describe', 'count', 'fetch', 'lookup', 'view', 'show', 'explain', 'inspect', 'summarize', 'summarise', 'compare', 'status', 'stats', 'top', 'recent', 'browse', 'diff', 'validate', 'whoami', 'health', 'schema', 'tail', 'trace', 'traces', 'logs', 'metrics']);
const CHANGES = new Set(['create', 'update', 'upsert', 'delete', 'remove', 'trigger', 'retrigger', 'rerun', 'retry', 'push', 'send', 'post', 'nudge', 'triage', 'reminder', 'reminders', 'set', 'add', 'write', 'commit', 'publish', 'approve', 'reject', 'merge', 'deploy', 'redeploy', 'rollback', 'rollout', 'release', 'promote', 'execute', 'exec', 'upload', 'submit', 'cancel', 'restart', 'rotate', 'grant', 'revoke', 'insert', 'edit', 'patch', 'move', 'rename', 'archive', 'close', 'reopen', 'assign', 'unassign', 'dispatch', 'invite', 'ban', 'unban', 'kick', 'reply', 'notify', 'ping', 'escalate', 'page', 'purge', 'flush', 'reset', 'seed', 'migrate', 'sync', 'start', 'stop', 'kill', 'terminate', 'pause', 'resume', 'suspend', 'scale', 'enable', 'disable', 'mute', 'unmute', 'silence', 'snooze', 'acknowledge', 'ack', 'resolve', 'fix', 'clear', 'replace', 'drop', 'truncate', 'apply', 'revert', 'mark', 'tag', 'untag', 'label', 'unlabel', 'pin', 'unpin', 'flag', 'subscribe', 'unsubscribe', 'follow', 'unfollow', 'block', 'unblock', 'link', 'unlink', 'attach', 'detach', 'register', 'unregister', 'remember', 'forget', 'relate', 'spawn', 'complete', 'comment', 'run', 'generate', 'eval', 'banish', 'summon', 'provision', 'destroy', 'wipe', 'erase', 'prune', 'cleanup', 'checkout', 'rebase', 'import', 'export', 'download', 'save', 'claim', 'lock', 'unlock', 'transfer', 'pay', 'refund', 'charge']);
// Words that are a change only as the verb, the first word (release-build, label-issue, run-job ask; the first word
// of a read is a reading word, so they never are), and otherwise name a thing: get-run, get-page, get-release,
// get-feature-flag, get-block-children, get-checkout-session, get-follow-ups only read.
const VERB_ONLY = new Set(['run', 'page', 'tag', 'comment', 'release', 'label', 'block', 'flag', 'rollout', 'link', 'checkout', 'silence', 'pin', 'retry', 'fix', 'drop', 'follow', 'complete', 'eval', 'start']);
// A name that joins two things (get-and-re-run, find-and-auto-tag, get-and-email, list-or-create) asks, whatever the
// second one is: no list of changing words can cover every verb that might follow.
const JOINS = new Set(['and', 'then', 'or', 'plus', 'also']);
// Changes said in two words, matched as neighbours: resolve-incident, check-in, check-out-branch.
const CHANGE_PAIRS = new Set(['resolve incident', 'check in', 'check out', 'sign off', 'sign out', 'log out', 'opt in', 'opt out', 'roll back', 'roll out', 'clean up', 'tear down', 'spin up', 'set up', 'shut down', 'turn on', 'turn off', 'kick off']);
// Categories whose queries are SQL (Postgres, Athena), so their params.query is SQL whatever it looks like. Any other
// category's sql or statement is SQL too, and its query is when it looks like SQL (sqlLike).
const SQL_CATEGORIES = new Set(['postgres', 'athena', 'tala']);
// A tool whose first word is one of these runs a query, so in a SQL category it must carry SQL to check. (Not
// get-query-results or list-query-executions: there "query" is the thing looked up.)
const RUNS_SQL = new Set(['query', 'sql', 'execute', 'run', 'explain']);
// Categories that always ask, whatever the tool's called: admin database access, a browser that acts, this PC,
// and the ones that start or schedule work.
const ALWAYS_ASK = new Set(['postgres-admin', 'agent-browser', 'local', 'orchestrator', 'schedule', 'familiar']);

// "get-pr-failed-logs", "searchPRs", "list_open_prs" -> its words, lower case.
const words = name => String(name || '').replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// A capital that doesn't start an ordinary camelCase word (BrowseR-login, getPRAndRun, searchPRs) leaves it unclear
// where its words are, so the name isn't plainly a read. (Latitude's tools are named with hyphens.)
const oddCaps = name => /[a-z0-9][A-Z](?![a-z])/.test(String(name || ''));
// The first word in it that means a change, or null.
function changeIn(w) {
  for (let i = 0; i < w.length; i++) {
    if (JOINS.has(w[i])) return w[i];
    if (i + 1 < w.length && CHANGE_PAIRS.has(`${w[i]} ${w[i + 1]}`)) return `${w[i]} ${w[i + 1]}`;
    if (CHANGES.has(w[i]) && (!VERB_ONLY.has(w[i]) || i === 0)) return w[i];
  }
  return null;
}

// Does this SQL only read? One statement, starting SELECT, WITH, EXPLAIN or SHOW, with nothing in it that writes,
// locks or runs something (a data-changing WITH, EXPLAIN ANALYZE of a write, SELECT INTO, FOR UPDATE, a function
// with side effects). Strings and quoted names are looked past; anything it can't read plainly (dollar quoting or a
// parameter outside a string, a backslash escape, an unclosed quote or comment, a quoted name called as a function)
// isn't a read.
const SQL_READ_FIRST = new Set(['select', 'with', 'explain', 'show']);
// (Statements that only come first, SET, VACUUM, LOCK…, are already out: these are the ones that can sit inside.)
// (Bounded by letters, not \b: Postgres 14 reads 1into as 1 INTO.)
const SQL_WRITES = /(?<![a-z_$])(insert|update|delete|merge|upsert|drop|alter|truncate|grant|revoke|create|into|copy|call|execute|exec|unload)(?![a-z0-9_$])|(?<![a-z_$])for\s+(no\s+key\s+)?(update|share|key\s+share)(?![a-z0-9_$])/;
// Built-in functions that change, signal, lock or wait. A function someone defined (SELECT my_cleanup()) can do
// anything and can't be listed here: a SELECT calling one still passes as a read. Postgres' read-only database role
// is what stops those.
const SQL_SIDE_EFFECTS = /(?<![a-z_$])(pg_terminate_backend|pg_stat_\w*reset\w*|aws_s3\.\w+|aws_lambda\.\w+|aws_ml\.\w+|aws_commons\.\w+|http\w*|net\.http_\w+|pg_logical_slot_\w+|pg_copy_\w+_replication_slot|brin_\w*summarize\w*|gin_clean_pending_list|pg_ls_\w+|pg_stat_file|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_promote|pg_create_\w+|pg_drop_\w+|pg_advisory\w*|pg_try_advisory\w*|pg_notify|pg_stat_reset\w*|pg_sleep\w*|pg_file_\w+|pg_write_\w+|pg_read_\w*file|pg_logical_emit_message|pg_replication_\w+|pg_wal_replay_\w+|pg_backup_\w+|pg_start_backup|pg_stop_backup|pg_import_\w+|pg_log_backend_memory_contexts|set_config|setval|nextval|lo_\w+|dblink\w*|txid_\w+)\s*\(/;
// SQL with its strings, quoted names and comments put aside, read once left to right so each is taken in the order it
// comes ('/*' inside a string starts no comment; a quote inside a comment starts no string). Strings become '' and
// quoted names "". null when it can't be read plainly.
// athena: Trino's strings take no backslash escapes, so a backslash in one is plain (regexp_like(msg, '\d+')).
// postgres: #> #>> #- are its JSON operators, not MySQL's # comments.
function sqlScan(sql, { athena = false, postgres = false } = {}) {
  // A carriage return on its own ends a -- comment for Postgres and not for some checks that read it after us
  // (Latitude's own): one read two ways isn't plain.
  if (/\r(?!\n)/.test(sql)) return null;
  let out = '', i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i], d = sql[i + 1];
    if (c === '\'') {
      // E'…' takes backslash escapes; the string's end can't be found plainly. (A backslash in any string: not plain
      // either, whatever the server's standard_conforming_strings says.)
      if (/[eE]/.test(sql[i - 1] || '') && !/[A-Za-z0-9_$]/.test(sql[i - 2] || '')) return null;
      let j = i + 1;
      for (;;) {
        if (j >= n) return null;   // unclosed
        if (sql[j] === '\\' && !athena) return null;
        if (sql[j] === '\'') { if (sql[j + 1] === '\'') { j += 2; continue; } break; }
        j++;
      }
      out += '\'\''; i = j + 1;
    } else if (c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) return null;
        if (sql[j] === '"') { if (sql[j + 1] === '"') { j += 2; continue; } break; }
        j++;
      }
      out += '""'; i = j + 1;
    } else if (c === '-' && d === '-') {
      while (i < n && sql[i] !== '\n' && sql[i] !== '\r') i++;
      out += ' ';
    } else if (c === '/' && d === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end < 0) return null;   // unclosed
      // Postgres nests comments and Athena doesn't: one inside another can't be read the same way by both.
      // (end + 1: in /* /*/ the * of the closing */ also opens a nested one.)
      if (sql.slice(i + 2, end + 1).includes('/*')) return null;
      out += ' '; i = end + 2;
    } else if (postgres && c === '#' && (d === '>' || d === '-')) {
      out += c; i++;
    } else if (c === '$' || c === '`' || c === '#') {
      // Dollar quoting ($$…$$, $tag$…$tag$) and parameters ($1); MySQL's backquoted names and # comments.
      return null;
    } else { out += c; i++; }
  }
  // A quoted name called as a function ("pg_terminate_backend"(1), pg_catalog."setval"(…)) hides which one it is.
  if (/""\s*\(/.test(out)) return null;
  return out;
}
function sqlReads(sql, category = '') {
  if (typeof sql !== 'string') return false;
  const scanned = sqlScan(sql, { athena: category === 'athena', postgres: category === 'postgres' || category === 'tala' });
  if (scanned == null) return false;
  const t = scanned.toLowerCase();
  const parts = t.split(';').map(x => x.trim()).filter(Boolean);
  if (parts.length !== 1) return false;
  const first = (parts[0].match(/^[a-z]+/) || [''])[0];
  if (!SQL_READ_FIRST.has(first)) return false;
  return !SQL_WRITES.test(parts[0]) && !SQL_SIDE_EFFECTS.test(parts[0]);
}
// Does this text look like SQL: after spaces, comments and opening brackets, a statement's first keyword? (A search
// string, "error in checkout", doesn't.)
const SQL_START = /^(select|with|insert|update|delete|merge|upsert|replace|comment|create|drop|alter|truncate|grant|revoke|copy|call|do|explain|show|set|reset|vacuum|analyze|analyse|refresh|lock|begin|commit|rollback|execute|prepare|notify|unload)\b/i;
function sqlLike(s) {
  if (typeof s !== 'string') return false;
  // A comment opener or a statement break: no search string needs one, so it's read as SQL (and has to be a read).
  if (/\/\*|;/.test(s)) return true;
  let t = s;
  for (let was = null; was !== t;) { was = t; t = t.replace(/^(?:\s+|\(|--[^\n\r]*|\/\*[\s\S]*?(?:\*\/|$))/, ''); }
  return SQL_START.test(t);
}
// The SQL a call carries: every one of params.sql, .statement and .query that's there. sql and statement are SQL in
// any category; query is in a SQL category, and elsewhere when it looks like SQL.
// sql and statement are SQL in any category, and query in a SQL category; other keys that name SQL (sql_query, q,
// queryText) when what they hold looks like SQL (an id like queryExecutionId: 'abc-123' doesn't). A list counts item by
// item; in a SQL category, SQL tucked inside an object isn't a plain read.
function sqlOf(category, params) {
  const p = params && typeof params === 'object' ? params : {};
  const found = [];
  const sqlCat = SQL_CATEGORIES.has(category);
  for (const [k, v] of Object.entries(p)) {
    if (v == null) continue;
    const key = k.toLowerCase();
    const exact = key === 'sql' || key === 'statement' || (sqlCat && key === 'query');
    const named = /sql|statement|query|^q$/.test(key);
    for (const one of Array.isArray(v) ? v : [v]) {
      if (exact) found.push(one);
      else if (named && typeof one === 'string' && sqlLike(one)) found.push(one);
      else if (named && sqlCat && one && typeof one === 'object') found.push(one);
    }
  }
  return found;
}

// Does this tool call only read? { read: true } or { read: false, why }.
function classify(toolName, input) {
  if (!LATITUDE_TOOL.test(String(toolName || ''))) return { read: false, why: 'not a Latitude tool' };
  const category = String(input && input.category || '').toLowerCase().trim();
  const tool = String(input && input.tool || '').trim();
  if (!category || !tool) return { read: false, why: 'no category or tool' };
  if (ALWAYS_ASK.has(category)) return { read: false, why: `${category} always asks` };
  if (oddCaps(tool)) return { read: false, why: `${tool} isn’t plainly named` };
  const w = words(tool);
  if (!w.length || !READ_FIRST.has(w[0])) return { read: false, why: `${tool} doesn’t start with a reading word` };
  const changing = changeIn(w);
  if (changing) return { read: false, why: `${tool} has “${changing}” in it` };
  // A query: all its SQL has to be a plain read too (a Postgres or Athena tool that runs a query and has none to look
  // at asks).
  const params = input && input.params;
  const sqls = sqlOf(category, params);
  if (sqls.some(s => !sqlReads(s, category))) return { read: false, why: `${tool}’s SQL isn’t a plain SELECT` };
  if (!sqls.length && SQL_CATEGORIES.has(category) && RUNS_SQL.has(w[0])) return { read: false, why: `${tool} has no SQL to check` };
  return { read: true };
}

// Is letting reads through turned on for this assistant's chats? (Setup: on unless turned off.)
const PREF = { claude: 'latitudeReadsClaude', codex: 'latitudeReadsCodex', gemini: 'latitudeReadsGemini' };
const autoAllow = (cfg, who) => !(cfg && cfg.prefs && cfg.prefs[PREF[who]] === false);
// Codex asks before an MCP tool call with an elicitation (codex_approval_kind mcp_tool_call): the same call, in
// Claude Code's naming, so one classification covers both.
function codexCall(p) {
  const m = (p && p._meta) || {};
  if (m.codex_approval_kind !== 'mcp_tool_call') return null;
  return { toolName: `mcp__${String(p.serverName || '')}__${String(m.tool_name || '')}`, input: m.tool_params || {} };
}
// Gemini (agy) calls an MCP tool through its own call_mcp_tool step: { ServerName, ToolName, Arguments }, the
// arguments sometimes as JSON in a string. The same call in Claude Code's naming, or null for any other step.
function geminiCall(name, args) {
  if (name !== 'call_mcp_tool' || !args || typeof args !== 'object') return null;
  const pick = (...keys) => { for (const k of keys) if (args[k] != null) return args[k]; return undefined; };
  const server = String(pick('ServerName', 'serverName', 'server_name', 'server') || '');
  const tool = String(pick('ToolName', 'toolName', 'tool_name', 'name') || '');
  let input = pick('Arguments', 'arguments', 'args', 'input');
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = {}; } }
  if (!server || !tool) return null;
  return { server, tool, toolName: `mcp__${server}__${tool}`, input: input && typeof input === 'object' ? input : {} };
}

module.exports = { classify, words, sqlReads, autoAllow, codexCall, geminiCall, PREF, LATITUDE_TOOL, ALWAYS_ASK };
