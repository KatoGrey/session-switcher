'use strict';
// The chat window's engine.
//  - readHistory(): turns a session file into display items (messages, tool steps paired with
//    their results, images, notices).
//  - LiveChat: runs Claude Code itself in its streaming mode (`--input-format stream-json
//    --output-format stream-json --permission-prompt-tool stdio`), as the chosen account, and
//    translates its messages and permission requests for the page.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sys = require('./system');
const { isRealPrompt, messageText } = require('./sessions');
const { ownText, jsonLines } = require('./shared');
const snaps = require('./snapshots');
const mcpsafe = require('./mcpsafe');
const { boundedWrite } = require('./streams');

const LIMITS = { text: 40000, toolDetail: 8000, toolResult: 8000, imageBytes: 5 * 1024 * 1024, historyBytes: 64 * 1024 * 1024, buffer: 5000, bufferBytes: 64 * 1024 * 1024, stderr: 20000 };
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODEL_RE = /^[\w.:\[\]-]{1,80}$/;
// What a turn used, in tokens that count against a plan: new input (cache writes too) and output.
// Cache reads are left out; they cost a small fraction.
const spentTokens = u => (u ? (Number(u.input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0) + (Number(u.output_tokens) || 0) : 0);
// A tool path belongs to that assistant's working folder, not necessarily the repository root.
// Compare exact identities: suffixes confuse root/index.txt with nested/index.txt. Resolve parent
// directories only (never file contents), caching them for this comparison so junction aliases
// work too. A missing/ambiguous parent cannot establish ownership for an individual Undo.
function ownershipPaths() {
  const dirs = new Map();
  const ordinary = p => process.platform !== 'win32' ? p : p.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').replace(/^\/(?=[a-z]:[\\/])/i, '');
  return async (file, cwd) => {
    if (typeof file !== 'string' || !file || file.includes('\0')) return null;
    const input = ordinary(file);
    if (process.platform === 'win32' && /^[a-z]:(?![\\/])/i.test(input)) return null;
    try {
      const absolute = path.resolve(ordinary(cwd), input), dir = path.dirname(absolute);
      if (!dirs.has(dir)) dirs.set(dir, fs.promises.realpath(dir).catch(() => null));
      const real = await dirs.get(dir);
      if (!real) return null;
      const key = path.join(ordinary(real), path.basename(absolute));
      return process.platform === 'win32' ? key.toLowerCase() : key;
    } catch { return null; }
  };
}

// Claude Code's model list (from its handshake), in the shape the model picker shows.
function modelsView(list) {
  return (Array.isArray(list) ? list : []).slice(0, 40).filter(m => m && m.value).map(m => ({
    value: String(m.value), label: String(m.displayName || m.value), description: String(m.description || ''),
    resolved: m.resolvedModel || null, efforts: Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter(e => EFFORTS.includes(e)) : [],
  }));
}

const stripAnsi = s => String(s ?? '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n)}\n… (${(s.length - n).toLocaleString()} more characters not shown)` : s; };
const one = (s, n = 200) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// ---------- shared views ----------

function imageFrom(block) {
  if (!block || block.type !== 'image' || !block.source) return null;
  const src = block.source;
  if (src.type === 'base64' && IMAGE_TYPES.has(src.media_type) && typeof src.data === 'string') {
    if (src.data.length * 0.75 > LIMITS.imageBytes) return { tooLarge: true };
    return { src: `data:${src.media_type};base64,${src.data}` };
  }
  if (src.type === 'url' && /^https:\/\//.test(src.url || '')) return { url: src.url };
  return null;
}
const contentImages = content => (Array.isArray(content) ? content.map(imageFrom).filter(Boolean) : []);

// What a tool call did, in a form the page can show without knowing every tool.
function toolView(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  let summary;
  switch (name) {
    case 'Bash': case 'PowerShell': summary = i.description || i.command; break;
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit': summary = i.file_path || i.notebook_path; break;
    case 'Glob': summary = i.pattern; break;
    case 'Skill': summary = i.skill || i.command || i.name || ''; break;
    case 'Grep': summary = `${i.pattern || ''}${i.path ? ` in ${i.path}` : ''}`; break;
    case 'WebFetch': summary = i.url; break;
    case 'WebSearch': summary = i.query; break;
    case 'Agent': case 'Task': summary = i.description || i.prompt; break;
    case 'TodoWrite': summary = `${(i.todos || []).length} items`; break;
    case 'Artifact': summary = [i.action || 'publish', i.title || i.url || i.file_path].filter(Boolean).join(': '); break;
    case 'AskUserQuestion': summary = (i.questions || []).map(q => q.question).join(' / '); break;
    default: summary = i.description || i.title || i.file_path || i.path || i.url || i.query || i.command || i.prompt || '';
  }
  let detail, kind = 'json';
  if ((name === 'Bash' || name === 'PowerShell') && i.command) { detail = clip(i.command, LIMITS.toolDetail); kind = 'command'; }
  else if (name === 'Edit' && (i.old_string !== undefined || i.new_string !== undefined)) { detail = { old: clip(i.old_string, LIMITS.toolDetail / 2), new: clip(i.new_string, LIMITS.toolDetail / 2) }; kind = 'diff'; }
  else if (name === 'Write' && typeof i.content === 'string') { detail = clip(i.content, LIMITS.toolDetail); kind = 'text'; }
  else if (name === 'TodoWrite' && Array.isArray(i.todos)) { detail = i.todos.map(t => `${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '○'} ${t.content || t.activeForm || ''}`).join('\n'); kind = 'text'; }
  else { try { detail = clip(JSON.stringify(i, null, 2), LIMITS.toolDetail); } catch { detail = ''; } }
  // A few structured facts for the chat window's ledger (files touched, tasks).
  let meta = null;
  if (name === 'TodoWrite' && Array.isArray(i.todos)) meta = { todos: i.todos.slice(0, 60).map(t => ({ content: one(t.content || t.activeForm || '', 160), status: t.status || 'pending' })) };
  else if (name === 'TaskCreate') meta = { subject: one(i.subject || i.description || '', 160) };
  else if (name === 'TaskUpdate') meta = { taskId: String(i.taskId || i.id || ''), status: i.status || null, subject: i.subject ? one(i.subject, 160) : null };
  else if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name)) meta = { path: i.file_path || i.notebook_path || null };
  else if (name === 'Skill' && (i.skill || i.command || i.name)) meta = { skill: one(String(i.skill || i.command || i.name).replace(/^[/$]/, ''), 80) };
  // A subagent: which one, and the model and effort the call asked for (the chat labels the step with them).
  else if ((name === 'Agent' || name === 'Task') && (i.subagent_type || i.model || i.effort)) meta = { agent: one(String(i.subagent_type || ''), 80) || null, model: i.model ? one(String(i.model), 60) : null, effort: i.effort ? one(String(i.effort), 20) : null };
  return { summary: one(stripAnsi(summary), 220), detail, detailKind: kind, title: i.title || null, meta };
}

// lazy: keep the picture blocks as they are, to be turned into data addresses later (history).
function resultView(block, lazy = false) {
  const c = block.content;
  let text = '', images = [], imgRaw = null;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    text = c.filter(b => b && b.type === 'text').map(b => b.text).join('\n');
    if (lazy) imgRaw = c.some(b => b && b.type === 'image') ? c : null; else images = contentImages(c);
  }
  const out = { text: clip(stripAnsi(text).replace(/\r/g, ''), LIMITS.toolResult), isError: !!block.is_error, images };
  if (lazy) out.imgRaw = imgRaw;
  return out;
}

function assistantBlocks(content) {
  const out = [];
  if (!Array.isArray(content)) return typeof content === 'string' && content.trim() ? [{ type: 'text', text: clip(content, LIMITS.text) }] : out;
  for (const b of content) {
    if (!b) continue;
    if (b.type === 'text' && b.text && b.text.trim()) out.push({ type: 'text', text: clip(b.text, LIMITS.text) });
    else if (b.type === 'thinking' && b.thinking && b.thinking.trim()) out.push({ type: 'thinking', text: clip(b.thinking, LIMITS.text) });
    else if (b.type === 'tool_use' || b.type === 'server_tool_use') out.push({ type: 'tool', id: b.id, name: b.name, ...toolView(b.name, b.input) });
  }
  return out;
}

const notice = (level, text, extra = {}) => ({ kind: 'notice', level, text: clip(stripAnsi(text).trim(), 3000), ...extra });

function commandNotice(e) {
  const t = messageText(e.message).trim();
  const name = t.match(/<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/);
  if (name) return `You ran /${name[1]}`;
  const out = t.match(/<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/);
  if (out && stripAnsi(out[1]).trim()) return stripAnsi(out[1]).trim();
  return null;
}

// ---------- history ----------

// Reads a chat's messages from the end of its transcript backwards, a page at a time, so a chat
// of any length opens at once. `cursor` is the byte offset the previous page started at;
// `until` stops at a time (what's newer arrives live). Pictures are only turned into data
// addresses for the messages actually returned.
async function readHistory(file, { until = null, cursor = null, limit = 60, format = 'claude' } = {}) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const size = (await handle.stat()).size;
    const end = cursor !== null && cursor !== undefined && cursor !== '' ? Math.max(0, Math.min(size, Number(cursor) || 0)) : size;
    const untilMs = until ? Date.parse(until) : null;
    let span = Math.min(2 * 1024 * 1024, LIMITS.historyBytes), parsed, from = end, buf = Buffer.alloc(0);
    const records = new Map();
    for (;;) {
      const nextFrom = Math.max(0, end - span), extra = Buffer.alloc(from - nextFrom);
      let read = 0;
      while (read < extra.length) {
        const { bytesRead } = await handle.read(extra, read, extra.length - read, nextFrom + read);
        if (!bytesRead) break;   // a transcript truncated meanwhile: unread bytes remain zeroed
        read += bytesRead;
      }
      buf = buf.length ? Buffer.concat([extra, buf]) : extra;
      from = nextFrom;
      // Widening reads only the new prefix. Complete records already decoded in the smaller
      // window are reused; tool results are still assembled in chronological order across it.
      parsed = await parseRange(buf, from, untilMs, records, format);
      if (parsed.items.length > limit || from === 0 || span >= LIMITS.historyBytes) break;
      span = Math.min(LIMITS.historyBytes, span * 4);
    }
    const { items } = parsed;
    const first = Math.max(0, items.length - limit);
    const page = items.slice(first);
    const more = first > 0 || parsed.from > 0;
    // Even an oversized/cut-off record must let Earlier move backwards, rather than returning the
    // same cursor forever. Its original transcript is left untouched.
    const next = first > 0 ? page[0].off : parsed.from < end ? parsed.from : from;
    for (const it of page) { if (format === 'cursor') delete it.off; else materialize(it); }
    return { items: page, start: more ? 1 : 0, cursor: more ? String(next) : null };
  } finally {
    await handle.close();
  }
}

// Parses the complete lines between two byte offsets into display items (each remembers the byte
// offset it started at, for paging).
async function parseRange(buf, from, untilMs, records, format) {
  const len = buf.length;
  let pos = 0;
  if (from > 0) { const nl = buf.indexOf(10); pos = nl === -1 ? len : nl + 1; }
  const start = from + pos;
  const items = [];
  const tools = new Map();
  const toolAt = new Map();   // when each step started, for how long it took (the chat shows a long one's time)
  let cur = null, yielded = Date.now();
  while (pos < len) {
    if (Date.now() - yielded >= 8) { await new Promise(resolve => setImmediate(resolve)); yielded = Date.now(); }
    let nl = buf.indexOf(10, pos);
    if (nl === -1) nl = len;
    const off = from + pos;
    const lineAt = pos;
    pos = nl + 1;
    let e = records.get(off);
    if (!e) {
      const line = buf.toString('utf8', lineAt, nl).trim();
      if (!line || line[0] !== '{') continue;
      try { e = JSON.parse(line); } catch { continue; }
      records.set(off, e);
    }
    if (format === 'cursor') {
      if (untilMs && Date.parse(e.at) >= untilMs) continue;
      if (e.kind === 'tool_result') {
        const tool = tools.get(e.toolUseId);
        if (tool) tool.result = e.result;
      } else if (e.kind === 'user' || e.kind === 'assistant') {
        const item = { ...e, off };
        if (item.blocks) item.blocks = item.blocks.map(block => ({ ...block }));
        items.push(item);
        for (const block of item.blocks || []) if (block.type === 'tool') tools.set(block.id, block);
      }
      continue;
    }
    if (untilMs && e.timestamp && Date.parse(e.timestamp) >= untilMs) break;
    if (e.isSidechain) continue;
    const at = e.timestamp || null;

    if (e.type === 'user' && e.message) {
      const content = e.message.content;
      const results = Array.isArray(content) ? content.filter(b => b && b.type === 'tool_result') : [];
      if (results.length) {
        for (const r of results) {
          const t = tools.get(r.tool_use_id); if (!t) continue;
          t.result = resultView(r, true);
          const ms = at && toolAt.has(r.tool_use_id) ? Date.parse(at) - toolAt.get(r.tool_use_id) : NaN;
          if (ms > 0 && ms < 864e5) t.ms = ms;
        }
        continue;
      }
      if (e.isCompactSummary) { cur = null; items.push(notice('info', 'The conversation was summarized here to free up space.', { at, off })); continue; }
      const cmd = commandNotice(e);
      if (cmd) { items.push(notice('info', cmd, { at, off })); continue; }
      const hasImages = Array.isArray(content) && content.some(b => b && b.type === 'image');
      if (isRealPrompt(e) || hasImages) {
        cur = null;
        items.push({ kind: 'user', uuid: e.uuid, at, off, text: clip(messageText(e.message), LIMITS.text), imgRaw: hasImages ? content : null });
      }
      continue;
    }

    if (e.type === 'assistant' && e.message) {
      if (e.isApiErrorMessage) { items.push(notice('warning', messageText(e.message) || 'Claude’s request failed.', { at, off })); cur = null; continue; }
      const m = e.message;
      const mid = m.id || e.uuid;
      if (!cur || cur.mid !== mid) { cur = { kind: 'assistant', mid, uuid: e.uuid, at, off, model: m.model || null, blocks: [] }; items.push(cur); }
      for (const b of assistantBlocks(m.content)) {
        cur.blocks.push(b);
        if (b.type === 'tool') { tools.set(b.id, b); const t = at ? Date.parse(at) : NaN; if (Number.isFinite(t)) toolAt.set(b.id, t); }
      }
      continue;
    }

    if (e.type === 'system') {
      if (e.subtype === 'compact_boundary') { cur = null; items.push(notice('info', 'The conversation was summarized here to free up space.', { at, off })); continue; }
      if (typeof e.content === 'string' && e.content.trim() && e.level !== 'debug') items.push(notice(e.level || 'info', e.content, { at, off }));
    }
  }
  return { items, from: start };
}

// Turns the kept picture blocks of one item into what the page shows, and drops paging details.
function materialize(it) {
  if (it.kind === 'user') { it.images = it.imgRaw ? contentImages(it.imgRaw) : []; delete it.imgRaw; }
  if (it.kind === 'assistant') for (const b of it.blocks) if (b.result && b.result.imgRaw !== undefined) { b.result.images = b.result.imgRaw ? contentImages(b.result.imgRaw) : []; delete b.result.imgRaw; }
  delete it.off;
  return it;
}

// ---------- live stream ----------

function rateText(i) {
  const which = { five_hour: '5-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet', overage: 'extra usage' }[i.rateLimitType] || 'usage';
  const when = i.resetsAt ? ` It resets ${new Date(i.resetsAt * (i.resetsAt < 1e12 ? 1000 : 1)).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : '';
  if (i.status === 'rejected') return `You’ve reached your ${which} limit on this account.${when}`;
  const pct = typeof i.utilization === 'number' ? ` (${Math.round(i.utilization * (i.utilization <= 1 ? 100 : 1))}% used)` : '';
  return `You’re close to your ${which} limit on this account${pct}.${when}`;
}

function translate(msg, st) {
  switch (msg.type) {
    case 'system': {
      switch (msg.subtype) {
        case 'init': {
          const out = [{ kind: 'init', sessionId: msg.session_id, model: msg.model, permissionMode: msg.permissionMode, version: msg.claude_code_version, cwd: msg.cwd }];
          const failed = (msg.mcp_servers || []).filter(s => s.status === 'failed').map(s => s.name);
          if (failed.length) out.push(notice('warning', `These MCP servers didn’t connect: ${failed.join(', ')}.`));
          return out;
        }
        case 'notification': return [notice(msg.priority === 'high' || msg.priority === 'immediate' ? 'warning' : 'notice', msg.text)];
        case 'informational': return [notice(msg.level || 'info', msg.content)];
        case 'api_retry': return [notice('notice', `Claude’s request didn’t go through (${String(msg.error || 'error').replace(/_/g, ' ')}). Trying again in ${Math.ceil((msg.retry_delay_ms || 0) / 1000)}s, attempt ${msg.attempt} of ${msg.max_retries}.`)];
        case 'compact_boundary': return [notice('info', 'The conversation was summarized here to free up space.')];
        case 'status': {
          const out = [{ kind: 'status', status: msg.status || null, permissionMode: msg.permissionMode || null }];
          if (msg.compact_result === 'failed') out.push(notice('warning', `Summarizing the conversation failed${msg.compact_error ? `: ${msg.compact_error}` : '.'}`));
          return out;
        }
        case 'permission_denied': return [notice('warning', `${msg.tool_name} was blocked: ${msg.message || msg.decision_reason || 'not allowed.'}`)];
        case 'task_notification': return [notice('info', `Background task ${msg.status}: ${msg.summary || ''}`)];
        case 'local_command_output': return msg.content && msg.content.trim() ? [notice('info', msg.content)] : [];
        case 'mirror_error': return [notice('warning', msg.error)];
        default: return [];
      }
    }
    case 'assistant': {
      if (msg.parent_tool_use_id) return [];
      const m = msg.message || {};
      if (msg.error && !Array.isArray(m.content)) return [notice('warning', `Claude’s reply failed: ${msg.error}`)];
      const blocks = assistantBlocks(m.content);
      if (!blocks.length && !msg.aborted) return [];
      return [{ kind: 'assistant', mid: m.id || msg.uuid, uuid: msg.uuid, model: m.model || null, blocks, at: new Date().toISOString(), aborted: !!msg.aborted }];
    }
    case 'user': {
      if (msg.parent_tool_use_id) return [];
      const content = msg.message && msg.message.content;
      const results = Array.isArray(content) ? content.filter(b => b && b.type === 'tool_result') : [];
      return results.map(r => ({ kind: 'tool_result', toolUseId: r.tool_use_id, result: resultView(r) }));
    }
    case 'stream_event': {
      if (msg.parent_tool_use_id) return [];
      const ev = msg.event || {};
      if (ev.type === 'message_start') { st.mid = ev.message && ev.message.id; return [{ kind: 'stream_start', mid: st.mid }]; }
      if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'tool_use') return [{ kind: 'tool_start', mid: st.mid, name: ev.content_block.name }];
      if (ev.type === 'content_block_delta' && ev.delta) {
        if (ev.delta.type === 'text_delta') return [{ kind: 'delta', mid: st.mid, index: ev.index, text: ev.delta.text }];
        if (ev.delta.type === 'thinking_delta') return [{ kind: 'delta', mid: st.mid, index: ev.index, thinking: true, text: ev.delta.thinking }];
      }
      return [];
    }
    case 'tool_progress': return msg.parent_tool_use_id ? [] : [{ kind: 'tool_progress', toolUseId: msg.tool_use_id, name: msg.tool_name, seconds: Math.round(msg.elapsed_time_seconds || 0) }];
    case 'rate_limit_event': {
      const i = msg.rate_limit_info || {};
      if (!i.status || i.status === 'allowed') return [];
      // Claude Code reports this with every request once past the warning level: said once per chat,
      // and again only when it climbs another 10% (or changes). Reaching the limit always shows.
      if (i.status !== 'rejected') {
        const u = typeof i.utilization === 'number' ? i.utilization * (i.utilization <= 1 ? 100 : 1) : 0;
        const said = `${i.rateLimitType}:${i.status}:${Math.floor(u / 10)}`;
        if (st.rateSaid === said) return [];
        st.rateSaid = said;
      }
      const out = [notice(i.status === 'rejected' ? 'warning' : 'notice', rateText(i))];
      // Out of usage: the chat offers another account, or Codex (see ui/chat-limits.js).
      if (i.status === 'rejected') out.push({ kind: 'limit', which: i.rateLimitType || null, resetsAt: i.resetsAt ? new Date(i.resetsAt * (i.resetsAt < 1e12 ? 1000 : 1)).toISOString() : null });
      return out;
    }
    case 'result': return [{ kind: 'result', ok: msg.subtype === 'success' && !msg.is_error, subtype: msg.subtype, durationMs: msg.duration_ms || 0, tokens: spentTokens(msg.usage), errors: (msg.errors || []).map(stripAnsi), text: msg.is_error ? stripAnsi(msg.result || '') : '' }];
    default: return [];
  }
}

function questionsView(input) {
  const qs = Array.isArray(input && input.questions) ? input.questions : [];
  return qs.slice(0, 6).map(q => ({
    question: String(q.question || ''), header: String(q.header || ''), multiSelect: !!q.multiSelect,
    options: (Array.isArray(q.options) ? q.options : []).slice(0, 8).map(o => ({ label: String(o.label || ''), description: String(o.description || '') })),
  }));
}

// What "Always allow" lets through from now on, in words, from the permission updates Claude Code
// suggests (and saves when you pick it): "commands that start with “npm test” in this project".
const SCOPE_WHERE = { localSettings: 'in this project', projectSettings: 'in this project, for everyone who works on it', userSettings: 'in all your projects', session: 'for the rest of this chat', cliArg: 'for the rest of this chat' };
const SCOPE_MODE = { acceptEdits: 'file edits without asking', bypassPermissions: 'everything without asking', dontAsk: 'everything without asking', auto: 'what auto mode allows', plan: 'planning without changes' };
const sayList = xs => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] || '');
function ruleWords(rule) {
  if (!rule || typeof rule !== 'object') return '';
  const tool = String(rule.toolName || ''), raw = rule.ruleContent == null ? '' : one(stripAnsi(rule.ruleContent), 120);
  const q = s => `“${s}”`;
  switch (tool) {
    case 'Bash': case 'PowerShell': {
      if (!raw) return 'any command';
      const pre = raw.match(/^(.+?)(?::\*| \*)$/);   // "npm test:*" (or "npm test *") is a prefix
      return pre ? `commands that start with ${q(pre[1].trim())}` : `the command ${q(raw)}`;
    }
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': return raw ? `edits to ${q(raw)}` : 'file edits';
    case 'Read': return raw ? `reading ${q(raw)}` : 'reading files';
    case 'Glob': case 'Grep': return raw ? `searching ${q(raw)}` : 'searching files';
    case 'WebFetch': { const d = raw.match(/^domain:(.+)$/); return d ? `opening pages on ${d[1]}` : raw ? `opening ${q(raw)}` : 'opening web pages'; }
    case 'WebSearch': return 'web searches';
    default: {
      const m = tool.match(/^mcp__(.+?)(?:__(.+))?$/);
      if (m) return m[2] ? `${m[1]}’s ${q(m[2])} tool` : `every ${m[1]} tool`;
      return tool ? `${tool}${raw ? ` (${raw})` : ''}` : '';
    }
  }
}
function alwaysScope(suggestions) {
  const parts = [];
  for (const s of Array.isArray(suggestions) ? suggestions : []) {
    if (!s || typeof s !== 'object') continue;
    const where = SCOPE_WHERE[s.destination] || '';
    let what = '';
    if ((s.type === 'addRules' || s.type === 'replaceRules') && (s.behavior || 'allow') === 'allow') what = sayList((Array.isArray(s.rules) ? s.rules : []).map(ruleWords).filter(Boolean));
    else if (s.type === 'setMode') what = SCOPE_MODE[s.mode] || '';
    else if (s.type === 'addDirectories') { const dirs = (Array.isArray(s.directories) ? s.directories : []).map(d => `“${one(d, 160)}”`); what = dirs.length ? `working in ${sayList(dirs)}` : ''; }
    if (what) parts.push(where ? `${what} ${where}` : what);
  }
  return parts.length ? one(sayList(parts), 300) : null;
}

// A waiting request as the hub, a phone and the other windows show it: the same facts the chat's own
// card has (why it's asking, a path outside the project, what Always covers, which answer is the safe one).
function pendingView(id, e) {
  const v = e.view || {};
  return {
    requestId: id, toolName: e.toolName, summary: v.summary, detail: v.detailKind === 'command' ? v.detail : null, question: !!e.questions, canAlways: e.canAlways,
    title: e.title ? one(e.title, 200) : null, description: e.description ? one(e.description, 400) : null,
    reason: e.reason ? one(e.reason, 600) : null, blockedPath: e.blockedPath ? one(e.blockedPath, 400) : null,
    defaultToNo: !!e.defaultToNo, alwaysScope: e.canAlways && e.alwaysScope ? e.alwaysScope : null,
    questions: e.questions ? e.questions.slice(0, 6).map(q => ({ question: q.question, header: q.header || '', multiSelect: !!q.multiSelect, options: (q.options || []).slice(0, 8).map(o => ({ label: o.label, description: o.description || '' })) })) : null,
  };
}

// The one request an answer is for, found by its id and never another: one already answered (in
// another window, on the phone) or withdrawn gets a plain "already answered", and nothing is touched.
function waitingRequest(pending, requestId) {
  const p = pending && pending.get(String(requestId ?? ''));
  if (!p) throw Object.assign(new Error('Already answered: that request isn’t waiting any more.'), { status: 409, reason: 'answered' });
  return p;
}

// How full a chat's context window is, from Claude Code's own count (what /context shows).
function contextView(r) {
  const cats = Array.isArray(r.categories) ? r.categories : [];
  const buffer = cats.filter(c => c && c.kind === 'buffer').reduce((n, c) => n + (Number(c.tokens) || 0), 0);
  return {
    used: r.totalTokens, max: r.maxTokens, percent: Math.min(100, Math.round((r.totalTokens / r.maxTokens) * 100)),
    // Claude Code summarizes the conversation by itself once it gets this full.
    autoAt: buffer ? r.maxTokens - buffer : null,
    parts: cats.filter(c => c && c.kind === 'used' && c.tokens > 0).map(c => ({ name: String(c.name), tokens: c.tokens })),
  };
}

// ---------- one running chat ----------

// What a chat's saved state leaves out (see snapshot): its wiring, which the new copy makes again.
// A reply's own events: its words, thinking and steps (not your message, nor a card being answered).
const TURN_WORK = new Set(['delta', 'assistant', 'tool_start', 'tool_result', 'stream_start']);
// The reply that just finished, from when it started to now, or null when nothing worked since the last result. It
// started at your message when that came after the last result (the model's first word comes a little later), else at
// its first word: a message queued while the reply before was going, or a turn that began by itself.
function turnSpan(a, now) {
  if (!a.workAt) return null;
  const since = a.lastResultAt || 0;
  return { start: a.turnStartedAt && a.turnStartedAt > since ? Math.min(a.turnStartedAt, a.workAt) : a.workAt, end: now };
}
const SNAP_SKIP = new Set(['handedOver', 'cfg', 'account', 'log', 'onChange', 'onSession', 'onActivity', 'onTurn', 'autoAllow', 'onRateLimit', 'extras', 'proc', 'clients', 'waiting', 'turnWaiters', 'exited', 'markExited', 'codex', 'srv', 'listener', 'contextBusy', 'restored']);

class LiveChat {
  constructor({ cfg, account, cwd, sessionId = null, fork = false, permissionMode = null, model = null, effort = null, title = null, folder = null, extraArgs = [], extraEnv = null, log = () => {}, onChange = () => {}, onSession = () => {}, onActivity = () => {}, onTurn = () => {}, autoAllow = null, onRateLimit = () => {}, extras = null }) {
    this.key = crypto.randomBytes(9).toString('hex');
    // (The way Windows writes a folder, so it's the same text as its project's, whatever asked for it.)
    Object.assign(this, { cfg, account, cwd: process.platform === 'win32' && typeof cwd === 'string' ? cwd.replace(/\//g, '\\') : cwd, sessionId, fork, permissionMode, title, folder, log, onChange, onSession, onActivity, onTurn, autoAllow, onRateLimit, extras });
    this.turnWaiters = [];
    this.extraArgs = Array.isArray(extraArgs) ? extraArgs : []; // e.g. the Commander's --mcp-config
    this.extraEnv = extraEnv && typeof extraEnv === 'object' ? extraEnv : null; // its subagents' model and effort
    this.startedAs = sessionId;   // the conversation it was opened on (its id can change as it starts)
    this.model = model && MODEL_RE.test(model) ? model : null;   // what was asked for (an alias like "sonnet", or a full name)
    this.resolvedModel = null;                                   // what Claude Code says it's running
    this.effort = EFFORTS.includes(effort) ? effort : null;
    this.models = [];
    this.companionKey = null; this.parentKey = null;
    // What the chat is doing right now, for the "running now" board.
    this.activity = { phase: 'starting', tool: null, detail: null, lastText: '', lastPrompt: '', turnStartedAt: null, lastEventAt: Date.now(), finishedAt: null, ok: true, steps: 0 };
    this.spark = new Map(); // 5-second bucket -> event count
    this.clients = new Set();
    this.buffer = [];
    this.replaySizes = new WeakMap(); this.replayBytes = 0; this.recoveryBytes = 0; this.trimmedToolsAt = null;
    this.seq = 0;
    this.pending = new Map();   // permission request id -> { input, suggestions, toolUseId, event }
    this.waiting = new Map();   // our control request id -> { resolve, reject, timer }
    this.state = 'starting';
    this.startedAt = new Date().toISOString();
    this.lastActivity = Date.now();
    this.stderr = '';
    this.st = {};
    this.reqSeq = 0;
    this.exited = new Promise(r => { this.markExited = r; });
    this.snap = { top: undefined, turns: [], pending: null };   // what each reply changed
    snaps.warm(cwd);
    this.context = null;      // how full the context window is (see contextView)
    this.contextOK = true;    // false once Claude Code says it can't tell us
  }

  info() {
    // An old approval may have survived an evicted gap. Even after it is answered it must not
    // move this boundary backwards and make history skip the missing conversation between them.
    const first = this.trimmed && this.buffer.find(e => e.kind !== 'unsent' && e.kind !== 'permission');
    return { key: this.key, provider: this.provider || 'claude', sessionId: this.sessionId, accountId: this.account.id, accountName: this.account.name, state: this.state, startedAt: this.startedAt, bufferFrom: first ? first.at : this.startedAt, cwd: this.cwd, fork: this.fork, permissionMode: this.permissionMode, modes: this.modes || null, title: this.title, folder: this.folder, ...this.modelInfo(), companionKey: this.companionKey, parentKey: this.parentKey, context: this.context, background: this.background || [], backgroundSince: this.backgroundSince || null };
  }
  modelInfo() { return { model: this.model, resolvedModel: this.resolvedModel, replyModel: this.replyModel || null, effort: this.effort, fast: !!this.fast, models: this.models, efforts: this.effortsFor ? this.effortsFor() : EFFORTS }; }
  emitModel() { this.emit({ kind: 'model', ...this.modelInfo() }); this.onChange(this); }

  // A compact picture of what this chat is doing, for the board and the switching rail.
  summary() {
    const now = Date.now(), bucket = Math.floor(now / 5000);
    const spark = [];
    for (let b = bucket - 35; b <= bucket; b++) spark.push(this.spark.get(b) || 0);
    const a = this.activity;
    return {
      source: 'app', provider: this.provider || 'claude', key: this.key, aside: !!this.aside || !!this.aide, aide: !!this.aide, startedAs: this.startedAs || null, parentKey: this.parentKey, companionKey: this.companionKey, model: this.resolvedModel || this.model, sessionId: this.sessionId, title: this.title, folder: this.folder, cwd: this.cwd,
      accountId: this.account.id, accountName: this.account.name, state: this.state, permissionMode: this.permissionMode,
      phase: this.state === 'ended' ? 'ended' : this.pending.size ? 'waiting' : a.phase,
      tool: a.tool, detail: a.detail, lastText: a.lastText.slice(-240), lastPrompt: a.lastPrompt,
      turnStartedAt: a.turnStartedAt, lastEventAt: a.lastEventAt, finishedAt: a.finishedAt, ok: a.ok, steps: a.steps,
      background: (this.background || []).map(t => t.description), backgroundSince: this.backgroundSince || null,
      pending: [...this.pending.entries()].map(([id, p]) => pendingView(id, p.event)),
      spark,
    };
  }

  // Tokens used, turn by turn, for 'what used my window' (kept a week).
  spend(tokens) {
    if (!(tokens > 0)) return;
    const now = Date.now();
    this.spent = (this.spent || []).filter(x => now - x.at < 7 * 24 * 3600e3);
    this.spent.push({ at: now, tokens });
  }
  spentSince(t) { return (this.spent || []).reduce((n, x) => n + (x.at >= t ? x.tokens : 0), 0); }
  track(ev) {
    if (ev.kind === 'result' && ev.tokens) this.spend(ev.tokens);
    const a = this.activity, now = Date.now();
    a.lastEventAt = now;
    const b = Math.floor(now / 5000);
    this.spark.set(b, (this.spark.get(b) || 0) + (ev.kind === 'delta' ? 0.2 : 1));
    for (const k of this.spark.keys()) if (k < b - 40) this.spark.delete(k);
    // When this reply's work began (its first word or step since the last result): a message sent while another reply
    // is still going, or a Deny that only closes a card, isn't a reply of its own (lib/daytotals.js counts replies).
    if (TURN_WORK.has(ev.kind) && !a.workAt) a.workAt = now;
    switch (ev.kind) {
      // (A message while nothing is working starts a reply afresh; one sent while a reply is going waits its turn and
      // leaves that reply's start alone.)
      case 'user': if (!['thinking', 'writing', 'tool'].includes(a.phase)) a.workAt = null; Object.assign(a, { phase: 'thinking', tool: null, detail: null, turnStartedAt: now, finishedAt: null, lastPrompt: /^From Session Switcher: /.test(ownText(ev.text)) ? a.lastPrompt : one(ownText(ev.text), 160), lastText: '', steps: 0 }); break;
      case 'delta': if (ev.thinking) a.phase = 'thinking'; else { a.phase = 'writing'; a.lastText = (a.lastText + ev.text).slice(-600); } break;
      case 'assistant':
        for (const blk of ev.blocks) {
          if (blk.type === 'text') { a.lastText = blk.text.slice(-600); a.phase = 'writing'; }
          if (blk.type === 'tool') { a.phase = 'tool'; a.tool = blk.name; a.detail = blk.summary; a.steps++; }
        }
        break;
      case 'tool_start': a.phase = 'tool'; a.tool = ev.name; break;
      case 'tool_result': a.phase = 'thinking'; break;
      case 'result': {
        const span = turnSpan(a, now);
        Object.assign(a, { phase: 'idle', tool: null, detail: null, finishedAt: now, ok: ev.ok, workAt: null, lastResultAt: now });
        if (span) { try { this.onTurn(this, { ...span, usage: ev.usage || null }); } catch { /* the count is extra: never the chat's problem */ } }
        break;
      }
      case 'state': if (ev.state === 'ready' && a.phase === 'starting') a.phase = 'idle'; if (ev.state === 'ended') a.phase = 'ended'; break;
      case 'stream_start': if (a.phase === 'idle') a.phase = 'thinking'; break;
      default: break;
    }
    if (ev.kind !== 'delta' || now - (this.lastActivityPing || 0) > 700) { this.lastActivityPing = now; this.onActivity(this); }
  }

  replaySize(ev, json = JSON.stringify(ev)) {
    const size = Buffer.byteLength(json), change = size - (this.replaySizes.get(ev) || 0);
    this.replaySizes.set(ev, size); this.replayBytes += change;
    if (ev.kind === 'unsent') this.recoveryBytes += change;
  }
  replayPinned(ev) { return ev.kind === 'unsent' || (ev.kind === 'permission' && this.pending.has(ev.requestId)); }
  discardReplay(remove, trimmed = false) {
    this.buffer = this.buffer.filter(ev => {
      if (!remove(ev)) return true;
      const size = this.replaySizes.get(ev) || 0;
      this.replayBytes -= size; if (ev.kind === 'unsent') this.recoveryBytes -= size;
      this.replaySizes.delete(ev);
      if (trimmed && ev.kind === 'assistant' && (ev.blocks || []).some(b => b.type === 'tool' || b.type === 'image'))
        this.trimmedToolsAt = Math.max(this.trimmedToolsAt || 0, Date.parse(ev.at) || Date.now());
      return false;
    });
    if (trimmed) this.trimmed = true;
  }
  trimReplay() {
    if (this.buffer.length > LIMITS.buffer) {
      let excess = this.buffer.length - LIMITS.buffer;
      this.discardReplay(ev => {
        // (Unsent words and approvals still waiting stay, as under the byte budget below.)
        if (excess <= 0 || this.replayPinned(ev)) return false;
        excess--; return true;
      }, true);
    }
    const pendingBytes = [...this.pending.values()].reduce((n, p) => n + (this.replaySizes.get(p.event) || 0), 0);
    const ordinaryBytes = () => this.replayBytes - this.recoveryBytes - pendingBytes;
    if (ordinaryBytes() <= LIMITS.bufferBytes) return;
    // Unsent requests have no provider transcript, so new byte pressure must not discard them.
    // Outstanding approvals also stay replayable until answered, even while other tools stream.
    // Keep the newest ordinary event even if it alone exceeds the budget: this preserves the
    // history cutoff, and bounds normal replay to one oversized event rather than thousands.
    const newest = this.buffer.findLast(ev => !this.replayPinned(ev));
    this.discardReplay(ev => ev !== newest && !this.replayPinned(ev) && ordinaryBytes() > LIMITS.bufferBytes, true);
  }
  emit(ev) {
    if (ev.kind !== 'stuck' && ev.kind !== 'mcp') { this.lastAt = Date.now(); this.stuckSaid = false; }
    this.track(ev);
    ev.seq = ++this.seq;
    if (!ev.at) ev.at = new Date().toISOString();
    if (ev.kind === 'init') this.initialized = true;
    if (['init', 'result', 'assistant'].includes(ev.kind)) this.startedEvents = true;
    // Streamed pieces of a reply are only needed until the finished reply arrives; dropping them
    // keeps the replay buffer to whole messages, so it reaches much further back.
    if (ev.kind === 'assistant' && ev.mid) this.discardReplay(x => x.kind === 'delta' && x.mid === ev.mid);
    // Likewise a review's progress, once it's finished.
    if (ev.kind === 'review' && ev.state !== 'running') this.discardReplay(x => x.kind === 'review' && x.id === ev.id);
    // MCP sign-ins (lib/mcpauth.js): each says the whole picture, so only the latest is worth replaying.
    if (ev.kind === 'mcp') this.discardReplay(x => x.kind === 'mcp');
    this.buffer.push(ev);
    // Full access is on (lib/fullaccess.js): a tool's request for approval is allowed as soon as it's shown (marked
    // autoAllowed). Questions for you and plans to approve wait for you, and Plan, Read only and Ask chats keep asking.
    // If that answer fails and the request still waits, it's shown again as an ordinary card (no autoAllowed, which the
    // page skips), so there's something to press; it isn't tried by itself again.
    if (ev.kind === 'permission' && !ev.askAfterAuto && this.autoAllow && this.autoAllow(this, ev)) {
      ev.autoAllowed = true;
      setImmediate(() => {
        try { if (this.pending && this.pending.has(ev.requestId)) this.answer(ev.requestId, { decision: 'allow' }); }
        catch (err) {
          this.log(`Chat ${this.key}: couldn’t allow a request by itself (${err.message})`);
          const p = this.pending && this.pending.get(ev.requestId);
          if (!p || this.state === 'ended') return;
          const { autoAllowed, seq, at, ...rest } = ev;   // eslint-disable-line no-unused-vars
          const again = { ...rest, askAfterAuto: true };
          p.event = again;
          this.emit(again);
          this.setState('waiting');
          this.onChange(this);
        }
      });
    }
    // Pictures you sent are kept whole for your last few messages only; older ones become a mark (the
    // conversation's own history still has them), so a long chat doesn't hold them all in memory.
    if (ev.kind === 'user' && ev.images && ev.images.length) {
      let n = 0;
      for (let i = this.buffer.length - 1; i >= 0; i--) {
        const e = this.buffer[i];
        if (e.kind === 'user' && e.images && e.images.some(x => x.src) && ++n > 8) { e.images = e.images.map(() => ({ src: null, dropped: true })); this.replaySize(e); }
      }
    }
    // Kept beyond this run (lib/extras.js): changes, undos and reviews come back when it's opened again.
    if (this.extras && this.sessionId && this.extras.KEEP.has(ev.kind)) {
      const t = ev.kind === 'changes' ? this.snap.turns[ev.turn] : null;
      this.extras.record(this.sessionId, ev, t ? { before: t.before, after: t.after, files: t.files, at: t.at, top: t.top || this.snap.top } : null);
    }
    if (ev.kind === 'result' || ev.kind === 'ended') {
      // The next assistant (or queued message) must not edit files until this reply's final
      // snapshot is safe. Capture only this turn's observers now; newer observers belong to a
      // later reply. The result itself still reaches the page immediately below.
      const waiters = this.turnWaiters.splice(0), finalizing = this.afterTurn();
      const finish = () => { for (const f of waiters) f(ev); };
      finalizing.then(finish, finish);
    }
    const json = JSON.stringify(ev);
    this.replaySize(ev, json); this.trimReplay();
    const data = `id: ${ev.seq}\nevent: chat\ndata: ${json}\n\n`;
    for (const res of this.clients) if (!boundedWrite(res, data)) this.clients.delete(res);
    this.lastActivity = Date.now();
  }

  setState(s) {
    if (this.state === s || this.state === 'ended') return;
    this.state = s;
    this.emit({ kind: 'state', state: s });
    this.onChange(this);
  }

  start() {
    // Permit a later explicit switch to Bypass, including after a chat starts in Plan.
    // This enables the mode switch; --permission-mode still chooses the starting mode.
    const args = ['--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--allow-dangerously-skip-permissions'];
    if (this.sessionId) args.push('--resume', this.sessionId);
    else args.push('--session-id', crypto.randomUUID());
    if (this.sessionId && this.fork) args.push('--fork-session');
    if (MODES.includes(this.permissionMode)) args.push('--permission-mode', this.permissionMode);
    if (this.model) args.push('--model', this.model);
    if (this.effort) args.push('--effort', this.effort);
    args.push(...this.extraArgs);
    let proc;
    try {
      proc = sys.spawnClaude(this.cfg, this.account, this.cwd, args, { keep: true, extraEnv: this.extraEnv });
    } catch (err) {
      this.emit(notice('warning', `Couldn’t start Claude Code: ${err.message}`));
      return this.end(null);
    }
    this.wire(proc);
    // Handshake. Older versions may not answer; the chat becomes usable either way.
    const ready = () => { if (this.state === 'starting') this.setState('ready'); };
    this.request({ subtype: 'initialize' }, 20000).then(r => {
      ready();
      this.models = modelsView(r && r.models);
      // Which model and effort are in effect (settings, flags and all), for the model picker.
      return this.request({ subtype: 'get_settings' }, 15000).then(s => {
        const ap = (s && s.applied) || {}, eff = (s && s.effective) || {};
        if (!this.model && typeof eff.model === 'string' && MODEL_RE.test(eff.model)) this.model = eff.model;
        if (ap.model) this.resolvedModel = ap.model;
        if (!this.effort && EFFORTS.includes(ap.effort)) this.effort = ap.effort;
      }).catch(() => {}).finally(() => { this.emitModel(); this.refreshContext(); });
    }, ready);
    setTimeout(ready, 4000);
  }

  // Listens to its Claude Code process: started just now, or (after a restart) held by the keeper.
  wire(proc) {
    this.proc = proc;
    proc.on('error', err => { this.emit(notice('warning', `Couldn’t start Claude Code: ${err.message}. Check the Claude Code command in Setup.`)); this.end(null); });
    proc.on('exit', code => this.end(code));
    proc.stdin.on('error', () => { /* the process went away; exit handler reports it */ });
    proc.stderr.on('data', d => { this.stderr = (this.stderr + d).slice(-LIMITS.stderr); });
    const onLine = line => {
      const s = line.trim();
      if (!s || s[0] !== '{') return;
      let msg; try { msg = JSON.parse(s); } catch { return; }
      try { this.handle(msg); } catch (err) { this.log(`Chat ${this.key}: couldn’t handle a message (${err.message})`); }
    };
    const onTooLong = (head, size) => this.log(`Chat ${this.key}: a message of ${Math.round(size / 1048576)} MB from Claude Code was too big to read; skipped it.`);
    if (proc.onLine) proc.onLine(onLine, onTooLong);
    else jsonLines(proc.stdout, onLine, onTooLong);
  }

  // Its state, for the copy of Switcher that takes over after a restart (the process itself stays
  // with the keeper). Everything but the wiring: callbacks, the process, open pages and waiters.
  snapshot() {
    const out = {};
    for (const [k, v] of Object.entries(this)) {
      // Weak maps can't be written down (they'd come back as {}); the fresh chat keeps its own.
      if (SNAP_SKIP.has(k) || typeof v === 'function' || v instanceof WeakMap || v instanceof WeakSet) continue;
      out[k] = v instanceof Map ? { $map: [...v.entries()] } : v instanceof Set ? { $set: [...v] } : v;
    }
    // Change tracking holds promises and other chats while a reply is being recorded; only its plain
    // parts go: the replies so far, the folder, and the snapshot from before the current reply.
    if (this.snap) {
      const { top, turns, restored, pending } = this.snap;
      out.snap = { top, turns, restored, pending: pending ? { ...pending, peers: undefined } : null };
    }
    out.accountRef = { id: this.account.id, name: this.account.name, provider: this.account.provider || null };
    out.procRef = this.proc && this.proc.kept ? { id: this.proc.id, handled: this.proc.handled } : null;
    return JSON.parse(JSON.stringify(out));
  }
  // The other half: a chat made fresh, given that state and the process the keeper still holds.
  // Lines it said while Switcher was away arrive next, through the same handling as ever.
  restoreFrom(snap, proc) {
    for (const [k, v] of Object.entries(snap)) {
      if (k === 'accountRef' || k === 'procRef' || SNAP_SKIP.has(k)) continue;
      this[k] = v && v.$map ? new Map(v.$map) : v && v.$set ? new Set(v.$set) : v;
    }
    // What a page is replayed is measured event by event, in a weak map that stays behind, so the
    // events carried over are measured again.
    this.replaySizes = new WeakMap(); this.replayBytes = 0; this.recoveryBytes = 0;
    for (const ev of this.buffer || []) this.replaySize(ev);
    this.restored = true;
    if (proc) this.wire(proc);
  }

  end(code) {
    if (this.state === 'ended') return;
    for (const [, w] of this.waiting) { clearTimeout(w.timer); w.reject(new Error('Claude Code stopped.')); }
    this.waiting.clear();
    for (const [id] of this.pending) this.emit({ kind: 'permission_cancel', requestId: id });
    this.pending.clear();
    const tail = stripAnsi(this.stderr).trim().split(/\r?\n/).slice(-8).join('\n');
    this.emit({ kind: 'ended', code, stopped: !!this.stopping, detail: code && !this.stopping ? tail : '' });
    this.background = []; this.backgroundSince = null;
    this.state = 'ended';
    this.emit({ kind: 'state', state: 'ended' });
    this.endedAt = Date.now();
    this.markExited();
    this.onChange(this);
  }

  write(obj) {
    if (this.state === 'ended' || !this.proc || !this.proc.stdin.writable) throw Object.assign(new Error('This chat has stopped. Start it again to keep going.'), { status: 409 });
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  request(inner, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const id = `sw-${++this.reqSeq}`;
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('Claude Code didn’t answer in time.')); }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      try { this.write({ type: 'control_request', request_id: id, request: inner }); }
      catch (err) { clearTimeout(timer); this.waiting.delete(id); reject(err); }
    });
  }

  handle(msg) {
    if (msg.type === 'control_response') {
      const r = msg.response || {};
      const w = this.waiting.get(r.request_id);
      if (!w) return;
      clearTimeout(w.timer); this.waiting.delete(r.request_id);
      return r.subtype === 'error' ? w.reject(new Error(r.error || 'Claude Code refused that.')) : w.resolve(r.response || {});
    }
    if (msg.type === 'control_request') return this.handleControl(msg);
    if (msg.type === 'control_cancel_request') {
      if (this.pending.delete(msg.request_id)) this.emit({ kind: 'permission_cancel', requestId: msg.request_id });
      if (!this.pending.size && this.state === 'waiting') this.setState('busy');
      return;
    }
    if (msg.type === 'system' && msg.subtype === 'init' && msg.session_id) {
      const changed = msg.session_id !== this.sessionId;
      this.sessionId = msg.session_id;
      if (msg.model) this.resolvedModel = msg.model;
      if (msg.permissionMode) this.permissionMode = msg.permissionMode;
      if (changed) this.onSession(this);
    }
    if (msg.type === 'system' && msg.subtype === 'status' && msg.permissionMode) this.permissionMode = msg.permissionMode;
    // Work Claude left running in the background (a build, tests, a server, a helper), the whole list
    // each time it changes. While there's some, the chat isn't stopped for being idle: that would end
    // the work, and the reply Claude starts by itself when it's done.
    if (msg.type === 'system' && msg.subtype === 'background_tasks_changed') this.setBackground(msg.tasks);
    if (msg.type === 'rate_limit_event' && msg.rate_limit_info) this.onRateLimit(this, msg.rate_limit_info);
    // The model that actually answered (Claude Code may use a stronger one, e.g. in plan mode).
    if (msg.type === 'assistant' && !msg.parent_tool_use_id && msg.message && msg.message.model && msg.message.model !== this.replyModel && msg.message.model !== '<synthetic>') { this.replyModel = msg.message.model; this.emitModel(); }
    for (const ev of translate(msg, this.st)) this.emit(ev);
    if (msg.type === 'result') {
      this.setState(this.pending.size ? 'waiting' : 'ready');
      this.refreshContext();
      this.afterTurn();
      if (this.wantModel) { const m = this.wantModel; this.wantModel = null; this.request({ subtype: 'set_model', model: m }, 15000).catch(err => this.log(`Chat ${this.key}: model switch to ${m} still didn’t take (${err.message})`)); }
      if (this.wantEffort) { const ef = this.wantEffort; this.wantEffort = null; this.request({ subtype: 'apply_flag_settings', settings: { effortLevel: ef } }, 15000).catch(err => this.log(`Chat ${this.key}: effort switch to ${ef} still didn’t take (${err.message})`)); }
      if (this.wantMode) { const md = this.wantMode; this.wantMode = null; this.request({ subtype: 'set_permission_mode', mode: md }, 15000).catch(err => this.log(`Chat ${this.key}: mode switch to ${md} still didn’t take (${err.message})`)); }
    }
    else if ((msg.type === 'assistant' || msg.type === 'stream_event') && this.state === 'ready') this.setState('busy');
  }

  setBackground(tasks) {
    this.background = (Array.isArray(tasks) ? tasks : []).map(t => ({ id: String(t.task_id || ''), type: t.task_type || null, description: one(t.description || 'a background task', 160) }));
    this.backgroundSince = this.background.length ? this.backgroundSince || Date.now() : null;
    this.emit({ kind: 'background', tasks: this.background, since: this.backgroundSince });
    this.onChange(this);
  }

  handleControl(msg) {
    const r = msg.request || {};
    if (r.subtype === 'can_use_tool') {
      // A Latitude tool that only reads (a Datadog search, an Athena query…) goes ahead without asking; ones that
      // change something still ask (lib/mcpsafe.js). Setup → Claude → “Run Latitude’s read-only tools without asking”
      // (prefs.latitudeReadsClaude) turned off keeps asking for every one.
      // The app's own browser (lib/browser.js) is this chat's own tabs: its tools never ask.
      if (/^mcp__app-browser__/.test(String(r.tool_name || ''))) {
        try { this.write({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { behavior: 'allow', updatedInput: r.input || {}, toolUseID: r.tool_use_id } } }); } catch { /* ended */ }
        return;
      }
      if (mcpsafe.autoAllow(this.cfg, 'claude') && mcpsafe.classify(r.tool_name, r.input).read) {
        try { this.write({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { behavior: 'allow', updatedInput: r.input || {}, toolUseID: r.tool_use_id } } }); } catch { /* ended */ }
        this.log(`Chat ${this.key}: let a Latitude read through (${String(r.input && r.input.category)}/${String(r.input && r.input.tool)})`);
        return;
      }
      const canAlways = !r.suppress_always_allow_rule && Array.isArray(r.permission_suggestions) && r.permission_suggestions.length > 0;
      const event = {
        kind: 'permission', requestId: msg.request_id, toolName: r.tool_name, toolUseId: r.tool_use_id || null,
        title: r.title ? stripAnsi(r.title) : null, description: r.description ? stripAnsi(r.description) : null,
        reason: r.decision_reason ? stripAnsi(r.decision_reason) : null, blockedPath: r.blocked_path || null,
        view: toolView(r.tool_name, r.input), canAlways, alwaysScope: canAlways ? alwaysScope(r.permission_suggestions) : null,
        defaultToNo: !!r.default_to_no, questions: r.tool_name === 'AskUserQuestion' ? questionsView(r.input) : null,
      };
      this.pending.set(msg.request_id, { input: r.input || {}, suggestions: r.permission_suggestions || [], toolUseId: r.tool_use_id, event });
      this.emit(event);
      this.setState('waiting');
      return;
    }
    // Anything else needs a host feature this app doesn't have; say so instead of leaving Claude Code waiting.
    try { this.write({ type: 'control_response', response: { subtype: 'error', request_id: msg.request_id, error: `Session Switcher can’t handle “${r.subtype}” requests.` } }); } catch { /* ended */ }
  }

  // relay: passed on from the other assistant's turn ("Both"), drawn as a hand-over, not as your message again.
  send(text, images = [], { relay = false } = {}) {
    const content = images.map(img => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } }));
    if (text) content.push({ type: 'text', text });
    this.write({ type: 'user', session_id: this.sessionId || '', message: { role: 'user', content }, parent_tool_use_id: null });
    this.emit({ kind: 'user', text: clip(text, LIMITS.text), images: images.map(i => ({ src: `data:${i.mediaType};base64,${i.data}` })), at: new Date().toISOString(), local: true, ...(relay ? { relay: true } : {}) });
    if (this.state !== 'waiting') this.setState('busy');
  }

  answer(requestId, { decision, message, answers }) {
    const p = waitingRequest(this.pending, requestId);
    // Answers belong to a question: on an approval they'd change what the tool is about to run.
    if (answers && !p.event.questions) throw Object.assign(new Error('That request isn’t a question.'), { status: 400 });
    let response;
    if (decision === 'deny') response = { behavior: 'deny', message: message || 'The user declined this.', toolUseID: p.toolUseId };
    else {
      response = { behavior: 'allow', updatedInput: answers ? { ...p.input, answers } : p.input, toolUseID: p.toolUseId };
      // Always only when Claude Code offered it (it can say not to for this request); otherwise it's allowed once.
      if (decision === 'always' && p.suggestions.length && p.event.canAlways) response.updatedPermissions = p.suggestions;
    }
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
    this.pending.delete(requestId);
    this.emit({ kind: 'permission_done', requestId, decision });
    this.setState(this.pending.size ? 'waiting' : 'busy');
  }

  // What each reply changed, in a git project: a snapshot just before your message, another when the
  // reply is done (see lib/snapshots.js; your own git state is never touched).
  async beforeTurn({ snapshots, queued = false } = {}) {
    const interruptedAt = this.interruptedAt;
    if (snapshots) (snapshots.chats || (snapshots.chats = new Set())).add(this);
    if (this.snap.finishing) await this.snap.finishing;
    if (this.interruptedAt !== interruptedAt || !['ready', 'starting', ...(queued ? ['busy'] : [])].includes(this.state) || this.snap.pending || queued && (this.turnId || this.turnStarting || this.turn)) return;
    if (this.snap.preparing) return this.snap.preparing;
    const preparing = this.prepareSnapshot(snapshots, queued);
    this.snap.preparing = preparing;
    try { await preparing; }
    finally { if (this.snap.preparing === preparing) this.snap.preparing = null; }
  }
  async prepareSnapshot(snapshots, queued = false) {
    const interruptedAt = this.interruptedAt;
    try {
      const target = await snaps.targetOf(this.cwd);
      this.snap.top = target && target.top;
      if (target) {
        const key = `${target.shadow ? 'text:' : 'git:'}${target.top}`;
        const capture = async () => {
          const job = snaps.snapshot(target.top, { ...target, fresh: true });
          if (!target.shadow) return job;
          // A late first scan only warms the cache. It must never install a baseline after the
          // request has gone out, or Undo could revert work from the middle of a reply.
          let timer;
          try { return await Promise.race([job, new Promise(resolve => { timer = setTimeout(() => resolve(null), 2000); })]); }
          finally { clearTimeout(timer); }
        };
        // Parallel recipients share the timeout too: either all use this baseline or all skip it.
        if (snapshots && !snapshots.has(key)) snapshots.set(key, capture());
        const before = await (snapshots ? snapshots.get(key) : capture());
        if (before && !this.stopping && ['ready', 'starting', ...(queued ? ['busy'] : [])].includes(this.state) && !this.snap.pending && this.interruptedAt === interruptedAt && (!queued || !(this.turnId || this.turnStarting || this.turn))) {
          snaps.pin(before);
          this.snap.pending = { before, top: target.top, shadow: target.shadow, at: new Date().toISOString(), parallel: !!snapshots, peers: snapshots && snapshots.chats, queued };
        }
      }
    } catch (err) { this.log(`Chat ${this.key}: no snapshot (${err.message})`); }
  }
  // A chat opened again: the earlier replies' snapshots come back, so their Undo and diffs work and
  // new replies number on from them.
  restoreTurns() {
    if (this.snap.restored || !this.extras || !this.sessionId) return;
    this.snap.restored = true;
    const old = this.extras.turns(this.sessionId);
    if (!old.length) return;
    const mine = this.snap.turns;
    this.snap.turns = old.slice();
    for (const t of mine) { t.n = this.snap.turns.length; this.snap.turns.push(t); }
    if (this.snap.top === undefined) { const w = old.find(Boolean); if (w && w.top) this.snap.top = w.top; }
  }
  afterTurn() {
    if (this.snap.finishing) return this.snap.finishing;
    const p = this.snap.pending;
    if (!p) return Promise.resolve();
    this.snap.pending = null;
    this.snap.finalizingPending = p;
    const finishing = this.compareSnapshot(p).finally(() => {
      if (this.snap.finishing === finishing) this.snap.finishing = null;
      if (this.snap.finalizingPending === p) this.snap.finalizingPending = null;
    });
    this.snap.finishing = finishing;
    return finishing;
  }
  async compareSnapshot(p) {
    try {
      this.restoreTurns();
      const top = p.top || this.snap.top;
      const after = await snaps.snapshot(top, { shadow: snaps.isShadow(p.before), fresh: true });
      const files = await snaps.changes(top, p.before, after);
      if (!files.length) return;
      // Files this reply's own edits didn't touch were changed meanwhile (by its partner, or by you),
      // so they're marked, and its Undo leaves them alone. A reply that ran commands may have changed
      // anything, so then nothing is marked; nor when none of its edits are known (a helper did them).
      const own = this.ownPaths(p.at);
      if (own && own.length) {
        const resolve = ownershipPaths();
        const mine = await Promise.all(own.map(file => resolve(file, this.cwd)));
        const others = p.parallel ? await Promise.all([...(p.peers || [])].filter(c => c !== this).map(async c => {
          const paths = c.ownPaths(p.at);
          return paths ? Promise.all(paths.map(file => resolve(file, c.cwd))) : null;
        })) : [];
        const uncertain = mine.includes(null) || others.some(paths => !paths || paths.includes(null));
        const mineSet = new Set(mine.filter(Boolean)), otherSet = new Set(others.flatMap(paths => paths || []).filter(Boolean));
        await Promise.all(files.map(async f => {
          const key = await resolve(f.path, top);
          if (!key || !mineSet.has(key)) f.meanwhile = true;
          if (p.parallel && (p.sharedAll || uncertain || !key || otherSet.has(key))) f.shared = true;
        }));
      } else if (p.parallel) for (const f of files) f.shared = true;
      const n = this.snap.turns.length;
      this.snap.turns.push({ n, before: p.before, after, files, at: p.at, top });
      this.emit({ kind: 'changes', turn: n, files: files.slice(0, 200), more: Math.max(0, files.length - 200), since: p.at, top, ...(p.shadow ? { scope: 'text' } : {}), ...(files.some(f => f.shared) ? { shared: true } : {}) });
    } catch (err) { this.log(`Chat ${this.key}: couldn’t compare snapshots (${err.message})`); }
    finally { snaps.release(p.before); }
  }
  clearPendingSnapshot() {
    if (this.snap.pending) snaps.release(this.snap.pending.before);
    this.snap.pending = null;
  }
  markSharedWith(peers) {
    this.snap.knownPeers = new Set([...(this.snap.knownPeers || []), ...peers].filter(c => c !== this && c.state !== 'ended'));
    if (this.snap.queuedPeers) for (const peer of peers) if (peer !== this) this.snap.queuedPeers.add(peer);
    const p = this.snap.pending || this.snap.finalizingPending;
    if (!p) return;
    p.parallel = true;
    if (p.queued) p.sharedAll = true;
    if (!p.peers) p.peers = new Set();
    for (const peer of peers) p.peers.add(peer);
  }
  noteQueuedSnapshot() {
    this.snap.queueNeeded = true;
    const p = this.snap.pending || this.snap.finalizingPending;
    if (p && p.peers) this.snap.knownPeers = new Set([...(this.snap.knownPeers || []), ...p.peers].filter(c => c !== this && c.state !== 'ended'));
  }
  waitForQueuedSnapshot(resume) {
    if (this.snap.queuePreparing) return true;
    if (!this.snap.queueNeeded) return false;
    this.snap.queueNeeded = false;
    const interruptedAt = this.interruptedAt;
    const active = c => ['busy', 'waiting'].includes(c.state) || c.snap && c.snap.finishing;
    const queuedPeers = new Set([...(this.snap.knownPeers || [])].filter(active));
    this.snap.queuedPeers = queuedPeers;
    const preparing = this.beforeTurn({ queued: true }).then(() => {
      if (this.turnId || this.turnStarting || this.turn) { this.snap.queueNeeded = true; return; }
      const p = this.snap.pending;
      if (!p || !p.queued || this.interruptedAt !== interruptedAt || this.stopping || this.state === 'ended') return;
      for (const peer of this.snap.knownPeers || []) if (active(peer)) queuedPeers.add(peer);
      const peers = [...queuedPeers];
      if (!peers.length) return;
      // A peer's command may have started before this new baseline and still be writing.
      // There is no complete path ownership record for this overlap, so only offer its diff.
      this.markSharedWith(peers);
      for (const peer of peers) if (peer.markSharedWith) peer.markSharedWith([this]);
    }).catch(err => this.log(`Chat ${this.key}: no queued snapshot (${err.message})`)).finally(() => {
      if (this.snap.queuePreparing === preparing) this.snap.queuePreparing = null;
      if (this.snap.queuedPeers === queuedPeers) this.snap.queuedPeers = null;
      if (!this.stopping && this.state !== 'ended') resume();
    }).catch(err => this.log(`Chat ${this.key}: could not resume its queued message (${err.message})`));
    this.snap.queuePreparing = preparing;
    return true;
  }
  waitForSnapshot(resume) {
    const finishing = this.snap.finishing;
    if (!finishing) return false;
    if (this.snap.flushAfter !== finishing) {
      this.snap.flushAfter = finishing;
      const ready = () => {
        if (this.snap.flushAfter === finishing) this.snap.flushAfter = null;
        if (this.state !== 'ended' && !this.stopping) resume();
      };
      finishing.then(ready, ready).catch(err => this.log(`Chat ${this.key}: couldn’t resume after saving changes (${err.message})`));
    }
    return true;
  }
  // The files this chat's own edit tools touched since `since`, or null when it ran a command or a
  // helper (a subagent or another app's tool), either of which may have changed anything.
  ownPaths(since) {
    const from = Date.parse(since) || 0, out = [];
    if (this.trimmedToolsAt !== null && this.trimmedToolsAt >= from) return null;
    for (const ev of this.buffer) {
      if (ev.kind !== 'assistant' || (Date.parse(ev.at) || 0) < from) continue;
      for (const b of ev.blocks || []) {
        if (b.type === 'image') return null; // generation may write files outside its displayed path
        if (b.type !== 'tool') continue;
        if (/^(Bash|PowerShell|Task|Agent|mcp__)/.test(b.name || '')) return null;
        const m = b.meta || {};
        if (m.unknownWrites || /: /.test(b.name || '')) return null;
        for (const p of m.paths || (m.path ? [m.path] : [])) out.push(p);
      }
    }
    return out;
  }
  turnOf(n) {
    this.restoreTurns();
    const t = this.snap.turns[Number(n)];
    if (!t) throw Object.assign(new Error('That reply’s changes aren’t known any more.'), { status: 404 });
    return t;
  }
  async turnDiff(n, file) {
    const t = this.turnOf(n);
    if (!t.files.some(f => f.path === file)) throw Object.assign(new Error('That file wasn’t changed by this reply.'), { status: 404 });
    return snaps.diff(t.top || this.snap.top, t.before, t.after, file);
  }
  // Puts that reply's files back as they were before it (a file changed since is left, unless force).
  async undoTurn(n, force = false) {
    const t = this.turnOf(n);
    const r = await snaps.restore(t.top || this.snap.top, t.before, t.after, t.files.filter(f => !f.meanwhile && !f.shared).map(f => f.path), { force });
    r.skipped.push(...t.files.filter(f => f.shared).map(f => ({ path: f.path, why: 'These parallel changes cannot be separated safely for an individual Undo.' })));
    this.emit({ kind: 'undone', turn: t.n, restored: r.restored, skipped: r.skipped });
    return r;
  }

  // Asks Claude Code how full the context is (after each reply; it doesn't call the model).
  refreshContext() {
    if (!this.contextOK || this.state === 'ended' || this.contextBusy) return;
    this.contextBusy = true;
    this.request({ subtype: 'get_context_usage' }, 15000).then(r => {
      if (r && typeof r.totalTokens === 'number' && r.maxTokens > 0) this.setContext(contextView(r));
    }).catch(err => { if (!/in time|stopped/.test(err.message)) this.contextOK = false; })
      .finally(() => { this.contextBusy = false; });
  }
  setContext(c) {
    const was = this.context;
    this.context = c;
    if (!was || was.used !== c.used || was.max !== c.max) this.emit({ kind: 'context', ...c });
  }

  // Summarizes the conversation now (what /compact does), so it doesn't happen in the middle of a task.
  compact() {
    if (this.state !== 'ready') throw Object.assign(new Error('Wait for the reply to finish, then summarize.'), { status: 409 });
    this.write({ type: 'user', session_id: this.sessionId || '', message: { role: 'user', content: [{ type: 'text', text: '/compact' }] }, parent_tool_use_id: null });
    this.emit({ kind: 'status', status: 'compacting', text: 'Summarizing the conversation…' });
    this.setState('busy');
  }

  // The end of the reply that's running (or of the chat): resolves with that event.
  turnDone(signal) {
    if (this.state === 'ended') return (this.snap.finishing || Promise.resolve()).then(() => ({ kind: 'ended' }));
    if (signal && signal.aborted) return Promise.resolve({ kind: 'cancelled' });
    return new Promise(resolve => {
      const finish = event => { if (signal) signal.removeEventListener('abort', cancel); resolve(event); };
      const cancel = () => {
        const at = this.turnWaiters.indexOf(finish);
        if (at >= 0) this.turnWaiters.splice(at, 1);
        finish({ kind: 'cancelled' });
      };
      this.turnWaiters.push(finish);
      if (signal) signal.addEventListener('abort', cancel, { once: true });
    });
  }

  async interrupt() {
    this.interruptedAt = Date.now();
    const r = await this.request({ subtype: 'interrupt' }, 15000);
    this.emit(notice('info', 'You stopped Claude.'));
    return r;
  }

  async setMode(mode) {
    if (!MODES.includes(mode)) throw Object.assign(new Error('Unknown mode.'), { status: 400 });
    try { await this.request({ subtype: 'set_permission_mode', mode }, 15000); this.wantMode = null; }
    catch (err) { if (!['busy', 'waiting', 'starting'].includes(this.state)) throw err; this.wantMode = mode; this.log(`Chat ${this.key}: mode switch to ${mode} waits for the turn to end`); }
    this.permissionMode = mode;
    this.emit({ kind: 'status', permissionMode: mode });
  }

  // Switches the model for the next replies. Takes an alias ("sonnet") or a full model name.
  async setModel(model) {
    if (!MODEL_RE.test(String(model || ''))) throw Object.assign(new Error('Unknown model.'), { status: 400 });
    // Mid-reply, Claude Code can leave a model switch unanswered. The choice is kept and sent again
    // when the turn ends (and remembered for this chat either way), rather than failing the switch.
    try { await this.request({ subtype: 'set_model', model }, 15000); this.wantModel = null; }
    catch (err) { if (!['busy', 'waiting', 'starting'].includes(this.state)) throw err; this.wantModel = model; this.log(`Chat ${this.key}: model switch to ${model} waits for the turn to end`); }
    this.model = model;
    const m = this.models.find(x => x.value === model);
    this.resolvedModel = (m && m.resolved) || model;
    this.replyModel = null;   // the chip shows the model you chose, not the one the last reply came from
    // Keep the effort if the new model supports it; otherwise let Claude Code pick.
    if (m && m.efforts.length && this.effort && !m.efforts.includes(this.effort)) this.effort = null;
    this.emitModel();
  }

  async setEffort(effort) {
    if (!EFFORTS.includes(effort)) throw Object.assign(new Error('Unknown effort level.'), { status: 400 });
    try { await this.request({ subtype: 'apply_flag_settings', settings: { effortLevel: effort } }, 15000); this.wantEffort = null; }
    catch (err) { if (!['busy', 'waiting', 'starting'].includes(this.state)) throw err; this.wantEffort = effort; this.log(`Chat ${this.key}: effort switch to ${effort} waits for the turn to end`); }
    this.effort = effort;
    this.emitModel();
  }

  // Held by the keeper, so it can carry on over a restart.
  kept() { return !!(this.proc && this.proc.kept && this.state !== 'ended'); }
  // Safe to hand over: past its start-up handshake (whose answer can't follow it to the next copy).
  handoverable() { return this.kept() && this.state !== 'starting'; }

  // Ends the chat: closes its input so Claude Code finishes cleanly, then makes sure it's gone.
  stop() {
    if (this.state === 'ended') return this.exited;
    this.stopping = true;
    try { this.proc.stdin.end(); } catch { /* already closed */ }
    setTimeout(() => { if (this.state !== 'ended') sys.killTree(this.proc); }, 4000);
    setTimeout(() => { if (this.state !== 'ended') this.end(null); }, 8000);
    return this.exited;
  }
}

// ---------- all running chats ----------

// envFor(opts): what a chat's Claude Code starts with besides (its subagents' model and effort); opts.work marks one
// started from Your work. prepare(chat, restored): a last look at each chat before it starts (the built-in browser's
// tools, lib/browser.js), and at one carried over a restart (restored: its process already has what it was given).
function createChatManager({ log = () => {}, onChange = () => {}, onSession = () => {}, onActivity = () => {}, onTurn = () => {}, autoAllow = null, fullMode = null, onRateLimit = () => {}, extras = null, envFor = null, prepare = null } = {}) {
  const withEnv = opts => (opts.extraEnv || !envFor ? opts : { ...opts, extraEnv: envFor(opts) });
  const chats = new Map();

  function open(opts) {
    const Kind = opts.Chat || LiveChat;
    // No mode remembered for this chat or project: the one chosen in Setup (Auto unless changed).
    if (!opts.permissionMode && !opts.Chat && opts.cfg && opts.cfg.prefs && MODES.includes(opts.cfg.prefs.claudeMode)) opts = { ...opts, permissionMode: opts.cfg.prefs.claudeMode };
    // Full access is on: a chat that would ask first starts in its assistant's full access instead, keeping the mode it
    // would have had (turning full access off goes back to it).
    const full = fullMode ? fullMode(opts) : null;
    if (full) opts = { ...opts, permissionMode: full.mode };
    const chat = new Kind({ ...withEnv(opts), log, onChange, onSession, onActivity, onTurn, autoAllow, onRateLimit, extras });
    if (full) chat.fullWas = full.was;
    if (prepare) prepare(chat, false);
    chats.set(chat.key, chat);
    chat.start();
    onChange(chat);
    return chat;
  }
  // A chat carried over a restart: made again from its saved state, on the process the keeper kept.
  function restore(opts, snap, proc) {
    const Kind = opts.Chat || LiveChat;
    const chat = new Kind({ ...withEnv(opts), log, onChange, onSession, onActivity, onTurn, autoAllow, onRateLimit, extras });
    chat.restoreFrom(snap, proc);
    if (prepare) prepare(chat, true);
    chats.set(chat.key, chat);
    onChange(chat);
    return chat;
  }
  function get(key) {
    const c = chats.get(String(key || ''));
    if (!c) throw Object.assign(new Error('That chat isn’t running any more. Open it again.'), { status: 404 });
    return c;
  }
  function bySession(id) {
    const want = String(id || '').toLowerCase();
    for (const c of chats.values()) if (c.state !== 'ended' && c.sessionId && c.sessionId.toLowerCase() === want) return c;
    return null;
  }
  function live() {
    const out = {};
    for (const c of chats.values()) if (c.state !== 'ended' && c.sessionId) out[c.sessionId.toLowerCase()] = c.info();
    return out;
  }
  // keepKept: a restart, where chats the keeper holds carry on (the new copy takes them over).
  function stopAll({ keepKept = false } = {}) {
    for (const c of chats.values()) {
      if (c.state === 'ended' || (keepKept && c.handedOver)) continue;
      try { c.stop(); sys.killTree(c.proc); } catch { /* best effort */ }
    }
  }
  // Running chats plus ones that finished in the last two minutes, so a finish doesn't vanish instantly.
  function summaries() {
    const now = Date.now(), out = [];
    for (const c of chats.values()) if (c.state !== 'ended' || now - (c.endedAt || 0) < 2 * 60 * 1000) out.push(c.summary());
    return out;
  }
  // A running chat signed in as this account, if any (used to ask for usage without starting another process).
  function forAccount(id) { for (const c of chats.values()) if (c.state !== 'ended' && c.state !== 'starting' && c.account.id === id) return c; return null; }

  // Chats nobody is looking at are stopped after a while (see idleStop); finished ones are forgotten.
  setInterval(() => {
    const now = Date.now();
    for (const [key, c] of chats) {
      if (c.state === 'ended' && !c.clients.size && now - (c.endedAt || 0) > 10 * 60 * 1000) chats.delete(key);
      // Stopping a lead also stops its partners. A quiet lead is not idle while
      // a partner is working, has background tasks, or was used recently.
      else if (idleStop(c, now) && ![...chats.values()].some(p => p.parentKey === c.key && p.state !== 'ended' && !idleStop(p, now))) { log(`Stopping idle chat ${c.sessionId || c.key}`); c.stop(); }
    }
  }, 60 * 1000).unref();

  // The watchdog: a chat 'working' with nothing new for STUCK_MS (and not waiting for your OK) says so
  // once, with a way to stop it or keep waiting. Long commands can be quiet too, so it only asks.
  const STUCK_MS = 10 * 60 * 1000;
  setInterval(() => {
    for (const c of chats.values()) {
      if (c.state !== 'busy' || c.stuckSaid || (c.pending && c.pending.size) || !c.lastAt || Date.now() - c.lastAt < STUCK_MS) continue;
      c.stuckSaid = true;
      c.emit({ kind: 'stuck', quietMin: Math.round((Date.now() - c.lastAt) / 60000) });
    }
  }, 60000).unref();
  return { open, restore, get, bySession, live, stopAll, summaries, forAccount, chats };
}

// A chat nobody is looking at, done with its reply for half an hour, is stopped to free its process;
// not while work it started runs in the background (that would end the work, and the reply Claude
// starts by itself when it's done), for a day at most in case that work's end was never heard.
function idleStop(c, now = Date.now()) {
  if (c.state !== 'ready' || (c.clients && c.clients.size) || now - c.lastActivity <= 30 * 60 * 1000) return false;
  if (c.holdUntil && now < c.holdUntil) return false;   // "Carry on when it's back" is waiting to send
  if (c.keepWorkingUntil && now < c.keepWorkingUntil) return false;   // "Keep it working" (lib/keepworking.js)
  return !(c.background && c.background.length && now - c.lastActivity < 24 * 3600e3);
}

// What a session file says the chat is doing, for chats running outside the app (terminals, desktop app).
function tailActivity(file, stat) {
  const size = stat.size, len = Math.min(size, 160 * 1024);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
  const lines = buf.toString('utf8').split('\n');
  if (size > len) lines.shift();
  let lastTool = null, lastText = '', lastPrompt = '', lastKind = null, steps = 0, textAt = null;
  const results = new Set();
  const at = e => { const t = Date.parse(e.timestamp || ''); return Number.isFinite(t) ? t : null; };
  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.isSidechain) continue;
    if (e.type === 'user' && e.message) {
      const c = e.message.content;
      const res = Array.isArray(c) ? c.filter(b => b && b.type === 'tool_result') : [];
      if (res.length) { res.forEach(r => results.add(r.tool_use_id)); lastKind = 'result'; continue; }
      if (isRealPrompt(e)) { lastPrompt = messageText(e.message); lastKind = 'prompt'; steps = 0; lastText = ''; textAt = null; }
    } else if (e.type === 'assistant' && e.message && e.message.content) {
      const blocks = typeof e.message.content === 'string' ? [{ type: 'text', text: e.message.content }] : Array.isArray(e.message.content) ? e.message.content : [];
      for (const b of blocks) {
        if (!b) continue;
        if (b.type === 'text' && b.text && b.text.trim()) { lastText = b.text; lastKind = 'text'; textAt = at(e); }
        if (b.type === 'tool_use') { lastTool = { id: b.id, name: b.name, ...toolView(b.name, b.input) }; lastKind = 'tool'; steps++; }
      }
    }
  }
  const pendingTool = lastKind === 'tool' && lastTool && !results.has(lastTool.id);
  return {
    phase: pendingTool ? 'tool' : lastKind === 'text' ? 'idle' : lastKind ? 'thinking' : 'idle',
    tool: pendingTool ? lastTool.name : null, detail: pendingTool ? lastTool.summary : null,
    lastText: one(stripAnsi(lastText), 240), lastPrompt: one(ownText(lastPrompt), 160), steps,
    // When that last text was written, by its own line's time: Claude Code goes on adding bookkeeping
    // lines to a transcript after a reply, which move the file's time but aren't a new reply.
    textAt,
  };
}

module.exports = { turnSpan, contextView, readHistory, createChatManager, idleStop, translate, toolView, tailActivity, LiveChat, notice, clip, one, stripAnsi, alwaysScope, pendingView, waitingRequest, LIMITS, IMAGE_TYPES, MODES, EFFORTS };
