'use strict';
// Gemini chats, through Google's Antigravity CLI (`agy`), on your Google AI plan's sign-in.
//
// Each chat runs `agy` in its streaming mode: messages go in one per line, and it reports what it
// does as it goes (text as it's written, each tool step, one result per reply). The conversation is
// Antigravity's own (~/.gemini/antigravity-cli), so a chat opened again continues it by its id.
//
// What `agy` can't do from here: stop and ask before a command (it has no way to ask another app),
// so a chat runs in a set mode: plan only, edit files, or full access. What it was refused (a command,
// or anything else agy wanted to ask about and couldn't) becomes a
// card after the reply (the same Allow / Always / Deny as Claude's): Allow lets it do that in its next
// reply, Always gives the chat full access. (Full access for every agent, lib/fullaccess.js, starts
// every Gemini chat in Full access, where it's never refused.) Pictures go as files it
// opens with its own viewer. To stop a reply, the process is ended; the next message carries on.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { LiveChat, notice, clip, one, stripAnsi, waitingRequest, LIMITS } = require('./chat');
const { ownText, jsonLines } = require('./shared');
const sys = require('./system');
const store = require('./store');

const ACCOUNT = { id: 'gemini', name: 'Gemini', provider: 'gemini' };
// Reading is never what it has to ask about: in Plan and Edit files it may read any file and web page (agy's own default
// does the same; without this, agy 1.5.26 refused reading another agent's files or AppData, and as it can't ask from
// here, its reply just ended). Commands and writes outside the project still need Full access or your OK.
const READS = JSON.stringify({ permissions: { allow: ['read_file(*)', 'read_url(*)'] } });
const MODES = [
  { value: 'plan', label: 'Plan only', args: ['--mode', 'plan', '--settings', READS] },
  { value: 'accept-edits', label: 'Edit files', args: ['--mode', 'accept-edits', '--settings', READS] },
  { value: 'full', label: 'Full access', args: ['--dangerously-skip-permissions'] },
];
const modeOf = v => MODES.find(m => m.value === v) || MODES[1];
// agy's permission names, in words (the card after a refusal says what it wanted to do).
const TOOL_WORDS = { read_file: 'read files outside this project', write_file: 'write files outside this project', edit_file: 'edit files outside this project', list_dir: 'look in folders outside this project', web_fetch: 'open web pages', mcp: 'use a tool' };
const toolWords = t => TOOL_WORDS[t] || `use ${String(t).replace(/_/g, ' ')}`;
// A partner follows the chat it works in (lib/codex.js has the same for Codex).
const FROM_CLAUDE = { plan: 'plan', acceptEdits: 'accept-edits', auto: 'full', dontAsk: 'full', bypassPermissions: 'full' };
const MODEL_RE = /^[\w.-]{2,80}$/;
const HOME = () => path.join(os.homedir(), '.gemini', 'antigravity-cli');
// Pictures you attach: files in a folder of their own that Gemini may read (kept a day).
const picDir = () => { const d = path.join(os.tmpdir(), 'claude-switcher', 'gemini-pictures'); fs.mkdirSync(d, { recursive: true }); return d; };
function savePic(img) {
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[img && img.mediaType];
  if (!ext || !img.data) return null;
  const dir = picDir();
  try { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (Date.now() - fs.statSync(p).mtimeMs > 864e5) fs.unlinkSync(p); } } catch { /* tidy later */ }
  const f = path.join(dir, `pic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`);
  try { fs.writeFileSync(f, Buffer.from(img.data, 'base64')); return f; } catch { return null; }
}

// Where `agy` is: the command in Setup, else on the PATH, else where Google's installer puts it.
function agyPath(command) {
  const c = String(command || 'agy').trim() || 'agy';
  if (/[\\/]/.test(c)) return c;
  const places = sys.IS_WIN
    ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')]
    : [path.join(os.homedir(), '.local', 'bin', 'agy')];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    for (const ext of sys.IS_WIN ? ['.exe', '', '.cmd'] : ['']) { const f = path.join(dir, c + ext); try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ } }
  }
  return places.find(p => p && fs.existsSync(p)) || c;
}
// On a Mac or Linux agy runs as a group of its own (detached), so stopping it also stops the commands it
// started (a dev server, tests); otherwise they'd carry on alone and pile up. (On Windows taskkill /T
// reaches them, and detached would give them a console window of their own.)
function spawnAgyBin(bin, args, opts) {
  if (sys.IS_WIN && /\.(cmd|bat)$/i.test(bin)) {
    const q = s => (/[\s"&|<>^()]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : s);
    return spawn('cmd.exe', [`/d /s /c "${[q(bin), ...args.map(q)].join(' ')}"`], { ...opts, windowsVerbatimArguments: true, windowsHide: true });
  }
  return spawn(bin, args, { ...opts, detached: process.platform !== 'win32' });
}
// Stops agy and what it started; on a Mac or Linux, anything still there 5 s later is ended outright.
const stopAgy = p => sys.killTree(p, { group: true, hardAfterMs: 5000 });

// agy looks for a newer version of itself whenever it starts 15 minutes or more after its last look
// (the time on last_check.timestamp in its folder), from a copy of itself started with no console. On
// Windows that copy's own `agy --version` then gets a console of its own: a visible terminal window
// (Windows Terminal, where it's the default terminal) that windowsHide here can't reach, every 15 to
// 20 minutes while Gemini's usage is asked every 5. agy has no setting that turns its look off. So
// before the app starts agy, it takes that look itself when one is due: `agy update`, hidden (its own
// `agy --version` shares the hidden console), and marks it taken, so the agy it starts skips its own.
// lib/subagents.js's relay does the same for a Gemini subagent.
const UPDATE_EVERY = 14 * 60e3;   // a little under agy's 15 minutes, so agy never finds one due first
let updating = null, lastSaid = '';
function quietUpdate(bin, log = () => {}) {
  if (!sys.IS_WIN || !fs.existsSync(HOME())) return null;   // (before agy's first run it doesn't look either)
  const stamp = path.join(HOME(), 'last_check.timestamp');
  try { if (Date.now() - fs.statSync(stamp).mtimeMs < UPDATE_EVERY) return null; } catch { /* never looked */ }
  try { fs.closeSync(fs.openSync(stamp, 'a')); const now = new Date(); fs.utimesSync(stamp, now, now); } catch (err) { log(`Gemini: couldn’t mark agy’s update check: ${err.message}`); return null; }
  if (updating) return updating;   // (still downloading a new agy: marked again, but the same look)
  updating = new Promise(resolve => {
    let out = '', p;
    try { p = spawnAgyBin(bin, ['update'], { windowsHide: true, env: sys.agentEnv(), stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) { resolve({ code: -1, out: err.message, missing: true }); return; }
    const t = setTimeout(() => { try { stopAgy(p); } catch { /* gone */ } }, 15 * 60e3);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.once('error', err => { clearTimeout(t); resolve({ code: -1, out: err.message, missing: err.code === 'ENOENT' }); });
    p.once('close', code => { clearTimeout(t); resolve({ code, out }); });
  }).then(r => {
    updating = null;
    // (Said once: offline, or with agy's folder not writable, it'd say the same every 14 minutes.)
    const said = r.missing || /latest version/i.test(r.out) ? '' : one(stripAnsi(r.out), 200) || `agy update ended with ${r.code}.`;
    if (said && said !== lastSaid) log(`Gemini: agy’s update check: ${said}`);
    lastSaid = said;
    return r;
  });
  return updating;
}

// A tool step as the chat window shows it. Antigravity's tool arguments are JSON in strings.
const arg = v => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
function argsOf(params) { const out = {}; for (const [k, v] of Object.entries(params || {})) out[k] = arg(v); return out; }
function toolBlock(id, name, params) {
  const a = argsOf(params);
  const file = a.TargetFile || a.AbsolutePath || a.FilePath || a.Path || null;
  switch (name) {
    case 'run_command': { const c = String(a.CommandLine || ''); return { type: 'tool', id, name: 'Bash', summary: one(c, 220), detail: clip(c, LIMITS.toolDetail), detailKind: 'command', meta: null }; }
    case 'write_to_file': case 'write_file': return { type: 'tool', id, name: 'Write', summary: one(file || '', 220), detail: clip(String(a.CodeContent ?? a.Content ?? ''), LIMITS.toolDetail), detailKind: 'text', meta: { path: file, paths: file ? [file] : [] } };
    case 'replace_file_content': case 'multi_replace_file_content': case 'edit_file':
      return { type: 'tool', id, name: 'Edit', summary: one(file || '', 220), detail: clip(JSON.stringify(a, null, 2), LIMITS.toolDetail), detailKind: 'json', meta: { path: file, paths: file ? [file] : [] } };
    case 'view_file': case 'read_file': case 'view_file_outline': case 'view_code_item': return { type: 'tool', id, name: 'Read', summary: one(file || '', 220), detail: '', detailKind: 'text', meta: null };
    case 'grep_search': case 'find_by_name': case 'list_dir': return { type: 'tool', id, name: name === 'list_dir' ? 'LS' : 'Grep', summary: one(String(a.Query || a.Pattern || a.SearchPath || a.DirectoryPath || ''), 200), detail: clip(JSON.stringify(a, null, 2), LIMITS.toolDetail), detailKind: 'json', meta: null };
    case 'search_web': case 'read_url_content': return { type: 'tool', id, name: name === 'search_web' ? 'WebSearch' : 'WebFetch', summary: one(String(a.query || a.Query || a.Url || ''), 200), detail: '', detailKind: 'text', meta: null };
    case 'invoke_subagent': {
      const role = String(a.Role || a.TypeName || 'subagent');
      const model = a.Model && a.Model !== 'inherit' ? String(a.Model) : '';
      const desc = a.Prompt ? one(String(a.Prompt), 200) : (a.TypeName && a.TypeName !== role ? String(a.TypeName) : '');
      return { type: 'tool', id, name: 'Agent', summary: desc, detail: clip(String(a.Prompt || JSON.stringify(a, null, 2)), LIMITS.toolDetail), detailKind: 'text', meta: { agent: role, model } };
    }
    case 'send_message': return { type: 'tool', id, name: 'Agent', summary: one(String(a.Message || 'Message subagent'), 180), detail: clip(String(a.Message || ''), LIMITS.toolDetail), detailKind: 'text', meta: { agent: 'subagent' } };
    case 'update_steps': {
      const steps = Array.isArray(a.steps) ? a.steps : [];
      const todos = steps.slice(0, 60).map(s => ({ content: one(String((s && s.title) || ''), 160), status: s && s.status === 'done' ? 'completed' : (s && s.status) || 'pending' }));
      const detail = todos.map(t => `${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '○'} ${t.content}`).join('\n');
      return { type: 'tool', id, name: 'TodoWrite', summary: `${todos.length} items`, detail, detailKind: 'text', meta: { todos } };
    }
    case 'manage_task': case 'manage_subagents': return { type: 'tool', id, name: name.replace(/_/g, ' '), summary: one([a.Action, a.TaskId].filter(Boolean).join(' ') || name, 160), detail: clip(JSON.stringify(a, null, 2), LIMITS.toolDetail), detailKind: 'json', meta: null };
    default: return { type: 'tool', id, name: name.replace(/_/g, ' '), summary: one(JSON.stringify(a), 200), detail: clip(JSON.stringify(a, null, 2), LIMITS.toolDetail), detailKind: 'json', meta: { unknownWrites: true } };
  }
}
const resultOf = (info, status) => {
  const err = info && info.error;
  const text = err ? `${err.message || 'The step failed.'}` : String((info && info.output) || '');
  return { text: clip(stripAnsi(text).replace(/\r/g, '').replace(/\nDo not attempt to circumvent[\s\S]*$/, ''), LIMITS.toolResult), isError: !!err || status === 'ERROR', images: [] };
};
// Your words, without the wrapping Antigravity adds around them in its own record.
// How much of your Google AI plan is left, from `agy -p /usage --output-format json`: Antigravity
// answers it itself (agy 1.1.11 and newer), with no turn, no quota spent and no conversation left.
// Its models come in groups that share a 5-hour and a weekly limit: Gemini (Flash, Pro), and Claude
// and GPT. The Gemini group's windows are shown like Claude's and Codex's; every group is kept too.
// null when the answer isn't that (an older agy sends "/usage" to the model, as a question).
function parseUsage(text) {
  const s = String(text || '');
  let j;
  try { j = JSON.parse(s.slice(s.indexOf('{'))); } catch { return null; }
  if (!j || j.conversation_id || Number(j.num_turns) > 0) return null;
  const groups = j.command && j.command.name === 'usage' && j.command.data && Array.isArray(j.command.data.groups) ? j.command.data.groups : null;
  if (!groups || !groups.length) return null;
  const win = b => {
    const left = b ? Number(b.remaining_fraction) : NaN;
    return isFinite(left) ? { used: Math.max(0, Math.min(100, (1 - left) * 100)), resetsAt: b.reset_time || null } : null;
  };
  const list = groups.map(g => {
    const bs = Array.isArray(g.buckets) ? g.buckets : [];
    return {
      name: String(g.name || 'Models'),
      models: String(g.description || '').replace(/^Models within this group:\s*/i, ''),
      fiveHour: win(bs.find(b => b.window === '5h')),
      week: win(bs.find(b => /week/i.test(String(b.window || '')))),
    };
  });
  const main = list.find(g => /gemini/i.test(g.name)) || list[0];
  return { available: true, subscription: null, fiveHour: main.fiveHour, week: main.week, models: [], extra: null, groups: list, main: main.name };
}
const atLeast = (v, min) => { const a = String(v || '').split('.').map(Number), b = min.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i]; } return true; };

// When an out-of-quota message says the quota comes back ("Your quota will reset after 2h31m5s.",
// "resets in 3 hours", "resets at 2026-10-14T18:00:00Z"), as an ISO time; null when it doesn't say.
function resetFrom(text, now = Date.now()) {
  const s = String(text || '');
  const after = s.match(/resets?\s+(?:after|in)\s+((?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,and]*)+)/i)
    || s.match(/resets?\s+(?:after|in)\s+(\d+h(?:\d+m)?(?:\d+(?:\.\d+)?s)?|\d+m(?:\d+(?:\.\d+)?s)?)/i);
  if (after) {
    const unit = { h: 3600e3, m: 60e3, s: 1e3 };
    let ms = 0;
    for (const [, n, u] of after[1].matchAll(/(\d+(?:\.\d+)?)\s*([hms])/gi)) ms += Number(n) * unit[u.toLowerCase()];
    if (ms > 0) return new Date(now + ms).toISOString();
  }
  const at = s.match(/resets?\s+(?:at|on)\s+([^;\n]*?\d[^;\n]*?)(?:\.\s|[;\n]|\.?$)/i);
  const t = at ? Date.parse(at[1].trim()) : NaN;
  return isFinite(t) && t > now ? new Date(t).toISOString() : null;
}
const ownWords = s => { const m = String(s || '').match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/); return (m ? m[1] : String(s || '')).trim(); };

class GeminiChat extends LiveChat {
  constructor(opts) {
    super(opts);
    this.provider = 'gemini';
    this.gemini = opts.gemini;
    this.modes = MODES.map(({ value, label }) => ({ value, label }));
    this.permissionMode = MODES.some(m => m.value === opts.permissionMode) ? opts.permissionMode : 'accept-edits';
    this.companion = !!opts.companion;
    this.queue = [];
    this.turn = null;            // the reply being written: { steps: Map(step -> mid/tool id), text: Map }
  }
  effortsFor() { return []; }   // Antigravity's models carry their effort in their name

  start() {
    const known = this.gemini.models();
    if (known.length) { this.models = known; if (!this.model) this.model = (known.find(m => m.isDefault) || known[0]).value; }
    this.resolvedModel = this.model;
    if (this.sessionId) this.emit({ kind: 'init', sessionId: this.sessionId, model: this.model, permissionMode: this.permissionMode });
    this.emitModel();
    this.setState('ready');
    // The list of models, if it wasn't known yet.
    if (!known.length) this.gemini.refreshModels().then(list => { if (list.length) { this.models = list; if (!this.model) { this.model = (list.find(m => m.isDefault) || list[0]).value; this.resolvedModel = this.model; } this.emitModel(); } }).catch(() => {});
  }

  // One running `agy` per chat, started on the first message (and again after a stop, or a change of
  // model or mode), continuing the conversation by its id.
  proc_() {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return this.proc;
    const mode = this.fullOnce ? modeOf('full') : modeOf(this.permissionMode);
    const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', ...mode.args, '--add-dir', picDir()];
    this.procFull = !!this.fullOnce;
    this.procMode = mode.value;   // (what it runs with until it's started again: setMode)
    if (this.model) args.push('--model', this.model);
    if (this.sessionId) args.push('--conversation', this.sessionId);
    args.push('-p=');
    const p = this.gemini.spawnAgy(args, this.cwd);
    this.proc = p;
    this.stderr = '';
    p.on('error', err => { if (this.proc !== p) return; this.emit(notice('warning', `Couldn’t start Gemini (Antigravity CLI): ${err.message}. Check it in Setup.`)); this.procGone(p, null); });
    p.on('exit', code => this.procGone(p, code));
    p.stdin.on('error', () => { /* it went away; the exit handler says so */ });
    p.stderr.on('data', d => {
      if (this.proc !== p) return;
      this.stderr = (this.stderr + d).slice(-LIMITS.stderr);
      // Refused something it had no way to ask about: the reply ends with nothing; this says what (the card after it).
      // Read from whole lines (a line can come in two pieces), and it may come after the reply's end has been read:
      // then the card comes a moment later.
      this.errTail = (this.errTail || '') + d;
      const re = /a tool required the "([\w-]+)" permission that headless mode cannot prompt for/g, tools = [];
      let m, cut = 0;
      while ((m = re.exec(this.errTail))) { if (m[1] !== 'command') tools.push(m[1]); cut = re.lastIndex; }
      this.errTail = this.errTail.slice(cut).slice(-600);
      if (!tools.length) return;
      const t = this.turn, late = this.justFinished;
      if (t) { t.refused = t.refused || []; for (const tool of tools) if (!t.refused.some(r => r.tool === tool)) t.refused.push({ tool, toolUseId: t.lastTool || null }); }
      else if (late && Date.now() - late.at < 5000 && this.state === 'ready' && !this.queue.length && !this.pending.size) { this.justFinished = null; this.askAfter([...new Set(tools)].map(tool => ({ tool, toolUseId: late.tool }))); }
    });
    jsonLines(p.stdout, line => {
      if (this.proc !== p) return;   // the last of one that's gone: its reply has ended
      const s = line.trim();
      if (!s || s[0] !== '{') return;
      let msg; try { msg = JSON.parse(s); } catch { return; }
      try { this.handle(msg); } catch (err) { this.log(`Gemini chat ${this.key}: couldn’t handle a message (${err.message})`); }
    }, (head, size) => this.log(`Gemini chat ${this.key}: a message of ${Math.round(size / 1048576)} MB was too big to read; skipped it.`));
    return p;
  }
  procGone(p, code) {
    if (this.proc !== p) return;
    this.proc = null;
    if (this.state === 'ended') return;
    // It stopped in the middle of a reply (stopped by you, or it failed): the reply ends here; the
    // next message starts it again on the same conversation.
    if (this.turn) {
      const why = this.stopped ? '' : stripAnsi(this.stderr).trim().split(/\r?\n/).filter(l => l && !/^warning:/i.test(l)).slice(-3).join('\n');
      if (!this.stopped) this.emit(notice('warning', `Gemini stopped${code ? ` (code ${code})` : ''}.${why ? `\n${why}` : ''}`));
      this.finishTurn({ ok: false, interrupted: !!this.stopped, errors: [] });
    }
    this.stopped = false;
    if (this.stopping) this.end(code);
  }

  handle(msg) {
    if (msg.event === 'init') {
      const id = msg.conversation_id;
      if (id && id !== this.sessionId) { this.sessionId = id; this.emit({ kind: 'init', sessionId: id, model: this.model, permissionMode: this.permissionMode }); this.onSession(this); }
      if (msg.init && msg.init.model) this.resolvedModel = msg.init.model;
      return;
    }
    if (msg.event === 'step_update') return this.step(msg.step_update || {});
    if (msg.event === 'result') {
      const r = msg.result || {};
      const tokens = r.usage ? (Number(r.usage.input_tokens) || 0) - (Number(r.usage.cache_read_tokens) || 0) + (Number(r.usage.output_tokens) || 0) : 0;
      // Everything it read and wrote (input includes what it read back from its cache), for the hub's day totals.
      const usage = r.usage ? { total: (Number(r.usage.input_tokens) || 0) + (Number(r.usage.output_tokens) || 0), fresh: Math.max(0, tokens) } : null;
      // Out of quota: the same card as Claude's and Codex's.
      if (r.status === 'ERROR' && /quota|rate limit|resource.?exhausted|usage limit/i.test(String(r.error || ''))) {
        const resetsAt = resetFrom(r.error);
        this.gemini.noteLimit({ model: this.resolvedModel || this.model, resetsAt, text: String(r.error) });
        this.emit({ kind: 'limit', which: null, resetsAt, text: String(r.error) });
      } else if (r.status === 'SUCCESS') this.gemini.noteLimit(null, this.resolvedModel || this.model);
      if (r.status === 'ERROR' && r.error && !/quota|rate limit|resource.?exhausted|usage limit/i.test(String(r.error))) this.emit(notice('warning', String(r.error)));
      this.finishTurn({ ok: r.status === 'SUCCESS', errors: [], tokens, usage, interrupted: r.status === 'CANCELED' || r.status === 'INTERRUPTED' });
      if (this.gemini.turnEnded) this.gemini.turnEnded();
    }
    return undefined;
  }

  step(s) {
    // A turn starts when a message goes in (flush). A late step must not start one: with nothing
    // running to end it, the chat would say Working for good, and hold back your next message.
    const t = this.turn;
    if (!t) return;
    const idx = s.step_index;
    if (s.step_type === 'user_input' || s.step_type === 'checkpoint') return;
    if (s.step_type === 'agent_response') {
      let mid = t.mids.get(idx);
      if (!mid) { mid = `${this.key}:${idx}:${Date.now().toString(36)}`; t.mids.set(idx, mid); this.emit({ kind: 'stream_start', mid }); }
      if (s.thinking_delta || s.thought_delta) this.emit({ kind: 'delta', mid, text: '', thinking: true });
      if (s.text_delta) { t.text.set(idx, (t.text.get(idx) || '') + s.text_delta); if (s.state !== 'DONE' || s.text_delta.trim()) this.emit({ kind: 'delta', mid, text: s.text_delta }); }
      if (s.state === 'DONE') { const text = (t.text.get(idx) || '').replace(/\s+$/, ''); this.emit({ kind: 'assistant', mid, blocks: text ? [{ type: 'text', text: clip(text, LIMITS.text) }] : [] }); }
      return;
    }
    if (s.step_type === 'tool' || s.tool_name || s.tool_info) {
      const info = s.tool_info || {};
      const id = `${this.key}:t${idx}`;
      if (!t.mids.has(idx)) {
        t.mids.set(idx, id);
        const b = toolBlock(id, info.name || s.tool_name || 'tool', info.parameters);
        this.emit({ kind: 'assistant', mid: `${this.key}:${idx}:tool`, blocks: [b] });
        this.emit({ kind: 'tool_start', name: b.name, toolUseId: id });
      }
      t.lastTool = id;
      if (s.state === 'DONE' || s.state === 'ERROR') this.emit({ kind: 'tool_result', toolUseId: id, result: resultOf(info, s.state) });
      const denied = s.state === 'ERROR' && info.error && String(info.error.message || '').match(/permission check failed for command "([\s\S]*?)": user denied/);
      if (denied) { t.refused = t.refused || []; if (!t.refused.some(r => r.cmd === denied[1])) t.refused.push({ cmd: denied[1], toolUseId: id }); }
    }
    return undefined;
  }

  finishTurn({ ok, errors, tokens = 0, usage = null, interrupted = false }) {
    const refused = (this.turn && this.turn.refused) || [];
    // (A refusal read after this, a moment late, still gets its card: see the stderr reader.)
    this.justFinished = !refused.length && !interrupted ? { at: Date.now(), tool: (this.turn && this.turn.lastTool) || null } : null;
    this.turn = null;
    this.emit({ kind: 'result', ok, errors, text: '', interrupted, ...(tokens > 0 ? { tokens } : {}), ...(usage ? { usage } : {}) });
    this.afterTurn();
    // Full access for one reply (a command you allowed) ends with it.
    if (this.procFull) { this.fullOnce = false; this.restartAfter = true; }
    // A change of model or mode waits for the reply to finish: the next message starts it fresh.
    if (this.restartAfter && this.proc) { this.restartAfter = false; this.quiet({ detach: true }); }
    if (refused.length && !interrupted && !this.stopping && !this.queue.length) return this.askAfter(refused);
    this.setState(this.queue.length ? 'busy' : 'ready');
    this.flush();
  }

  // What it was refused, as the same card Claude's and Codex's approvals use, after the reply.
  askAfter(refused) {
    const cmds = refused.filter(r => r.cmd).map(r => r.cmd), tools = refused.filter(r => r.tool).map(r => r.tool);
    const what = [cmds.length ? `run ${cmds.map(c => '`' + c + '`').join(', ')}` : '', ...tools.map(toolWords)].filter(Boolean);
    const cmd = [...cmds, ...tools.map(toolWords)].join('\n');
    const id = `gr-${Date.now().toString(36)}`;
    const event = { kind: 'permission', requestId: id, toolName: cmds.length && !tools.length ? 'Bash' : 'Gemini', toolUseId: refused[refused.length - 1].toolUseId, title: !cmds.length ? `Gemini wasn’t allowed to ${what.join(' or ')}` : refused.length > 1 ? `${refused.length} things` : null, description: null,
      reason: `Gemini can’t stop and ask you mid-reply, so in “${modeOf(this.permissionMode).label}” it was refused${cmds.length ? '' : ' and its reply ended there'}. Allow lets it in its next reply; Always gives this chat Full access. (Full access for every agent, in the sidebar, means it’s never refused.)`,
      blockedPath: null, view: { summary: one(cmd.replace(/\n/g, ' · '), 220), detail: clip(cmd, LIMITS.toolDetail), detailKind: cmds.length && !tools.length ? 'command' : 'text' }, canAlways: true, alwaysScope: 'Full access for the rest of this chat', defaultToNo: false, questions: null };
    this.pending.set(id, { event, cmds, what });
    this.emit(event);
    this.setState('waiting');
    this.onChange(this);
  }
  answer(requestId, { decision, message }) {
    const p = waitingRequest(this.pending, requestId);
    this.pending.delete(requestId);
    this.emit({ kind: 'permission_done', requestId, decision });
    this.setState('ready');
    // Denied with nothing further: that's the end of its turn, for anything waiting on it ("When Gemini is done").
    if (decision === 'deny') { if (message) this.send(message); else this.emit({ kind: 'result', ok: true, errors: [], text: '' }); return; }
    if (decision === 'always') this.setMode('full'); else this.fullOnce = true;
    this.quiet({ detach: true });   // it starts again with the access just given
    const list = (p.what || [`run ${p.cmds.map(c => '`' + c + '`').join(', ')}`]).join(' and ');
    this.send(`Allowed: you may ${list} now. Go ahead with what you were doing.${message ? `\n\n${message}` : ''}`, [], { approval: true });
  }

  send(text, images = [], { relay = false, approval = false, onUnsent = null } = {}) {
    if (this.state === 'ended') throw Object.assign(new Error('This chat has stopped. Start it again to keep going.'), { status: 409 });
    // (Stopping: nothing more would reach it, and the message would be lost without a word.)
    if (this.stopping) throw Object.assign(new Error('This chat is stopping, so that wasn’t sent. Open it again to keep going.'), { status: 409 });
    // A new message answers a waiting card too: it's put away (Deny, in effect).
    for (const [id] of this.pending) { this.pending.delete(id); this.emit({ kind: 'permission_cancel', requestId: id }); }
    this.emit({ kind: 'user', text: clip(text, LIMITS.text), images: images.map(i => ({ src: `data:${i.mediaType};base64,${i.data}` })), at: new Date().toISOString(), local: true, ...(relay ? { relay: true } : {}), ...(approval ? { approval: true } : {}) });
    const rawText = ownText(text);
    // Pictures: saved as files Gemini opens with its own viewer (it takes words only). A live session
    // (lib/gemini-acp.js) sends them with the message itself instead.
    const inline = !!this.takesPictures;
    const pics = inline ? [] : images.map(img => savePic(img)).filter(Boolean);
    if (pics.length) text = `${String(text || '').trim()}\n\n[${pics.length === 1 ? 'A picture is' : `${pics.length} pictures are`} attached. Open ${pics.length === 1 ? 'it' : 'each'} with your file viewing tool before answering: ${pics.join(', ')}]`;
    if (!String(text || '').trim() && !(inline && images.length)) { if (this.state !== 'busy') this.setState(this.turn ? 'busy' : 'ready'); return; }
    if ((this.turn || (this.snap && (this.snap.finishing || this.snap.queuePreparing))) && this.noteQueuedSnapshot) this.noteQueuedSnapshot();
    this.queue.push({ text: String(text), rawText, images, onUnsent });
    this.setState('busy');
    this.flush();
  }
  flush() {
    if (this.turn || !this.queue.length || this.state === 'ended' || this.stopping) return;
    if (this.waitForSnapshot && this.waitForSnapshot(() => this.flush())) return;
    if (this.waitForQueuedSnapshot && this.waitForQueuedSnapshot(() => this.flush())) return;
    const text = this.queue.splice(0).map(q => (typeof q === 'string' ? q : q.text)).join('\n\n');
    this.turn = { mids: new Map(), text: new Map() };
    try { this.proc_().stdin.write(`${JSON.stringify({ event: 'user', message: { content: text } })}\n`); } catch (err) {
      if (this.clearPendingSnapshot) this.clearPendingSnapshot();
      this.emit(notice('warning', `Couldn’t send that to Gemini: ${err.message}`));
      this.finishTurn({ ok: false, errors: [] });
    }
  }
  steer(text) { this.send(text); }

  // Stopping a reply ends the process; the conversation is Antigravity's and picks up from there.
  // detach: between replies, let go of it at once (the next message starts a new one, even before
  // the old one has finished closing).
  quiet({ detach = false } = {}) { const p = this.proc; if (!p) return; if (detach) this.proc = null; try { stopAgy(p); } catch { /* gone */ } }
  // Messages still waiting to go when you press Stop come back to you (to send again, or not).
  unsent(q, reason = 'You stopped Gemini before this message reached it.') {
    if (!q || typeof q !== 'object') return;
    if (q.onUnsent) q.onUnsent(reason);
    else this.emit({ kind: 'unsent', text: q.rawText, images: q.images, reason, request: { to: this.parentKey ? 'other' : 'me', kind: 'gemini' } });
  }
  async interrupt() {
    this.interruptedAt = Date.now();   // stopping the one answering ends the round (lib/pairs.js)
    const queued = this.queue ? this.queue.splice(0) : [];
    for (const q of queued) this.unsent(q);
    if (!this.turn) {
      if (queued.length) {
        if (this.clearPendingSnapshot) this.clearPendingSnapshot();
        this.setState('ready');
        this.emit({ kind: 'result', ok: false, interrupted: true, cancelled: true, errors: [], text: '' });
      }
      return {};
    }
    this.stopped = true;
    this.emit(notice('info', 'You stopped Gemini.'));
    this.quiet();
    return {};
  }

  // Says whether it applies now: { later: true } when the reply under way runs with Full access
  // (--dangerously-skip-permissions) and this takes it away. agy keeps it until the reply ends (the chat says so;
  // Stop ends it now), and the next message starts it with the new mode.
  async setMode(mode) {
    if (!MODES.some(m => m.value === mode)) throw Object.assign(new Error('Unknown mode.'), { status: 400 });
    this.permissionMode = mode;
    this.emit({ kind: 'status', permissionMode: mode });
    const later = !!(this.turn && this.proc) && this.procMode === 'full' && mode !== 'full';
    this.changed();
    if (later) this.emit(notice('info', 'This reply started with Full access and keeps it until it ends. Press Stop to end it now. The new setting applies from your next message.'));
    return { later };
  }
  async setModel(model) {
    if (!MODEL_RE.test(String(model || ''))) throw Object.assign(new Error('Unknown model.'), { status: 400 });
    model = this.gemini.modelFor(model);
    if (this.models.length && !this.models.some(m => m.value === model)) throw Object.assign(new Error('Gemini doesn’t offer that model on this plan.'), { status: 400 });
    this.model = model; this.resolvedModel = model;
    this.emitModel();
    this.changed();
  }
  async setEffort() { throw Object.assign(new Error('Pick the effort with the model (Low, Medium or High).'), { status: 400 }); }
  // Mode and model are set when `agy` starts: from the next message (now, if nothing's running).
  changed() { if (this.turn) this.restartAfter = true; else this.quiet({ detach: true }); }
  refreshContext() {}
  compact() { throw Object.assign(new Error('Gemini summarizes by itself when it needs to.'), { status: 400 }); }

  stop() {
    if (this.state === 'ended') return this.exited;
    this.stopping = true;
    this.interruptedAt = Date.now();
    // Messages still waiting to go won't reach it now: they come back to you.
    for (const q of this.queue.splice(0)) this.unsent(q);
    if (this.proc) this.quiet(); else this.end(null);
    setTimeout(() => this.end(null), 3000).unref();
    return this.exited;
  }
}

// ---------- the Gemini manager ----------

function createGemini({ chats, getConfig, dataDir, log = () => {}, onChange = () => {}, onTurn = () => {} }) {
  const cfg = () => (getConfig() || {}).gemini || {};
  const command = () => cfg().command || 'agy';
  // How its chats run: a live session over ACP (lib/gemini-acp.js: asks mid-reply, gets the app's browser), unless
  // Setup says headless runs (GeminiChat here, the older way).
  // (With an API key, agy needs --settings, which `agy acp` doesn't take: those chats keep to the headless runs.)
  const transport = () => (cfg().transport === 'stream' || cfg().apiKeyFile ? 'stream' : 'acp');
  // API credentials stay in a private local file, never command arguments or chat records.
  // Session-only settings leave the user's normal Antigravity sign-in untouched.
  function launchOptions(args) {
    // (The same environment Claude's and Codex's chats get: Latitude's push check skip on Windows, for one.)
    const c = cfg(), env = sys.agentEnv();
    if (!c.apiKeyFile) return { args, env };
    let key;
    try { key = fs.readFileSync(c.apiKeyFile, 'utf8').trim(); } catch { throw new Error('Gemini API key file is missing or unreadable.'); }
    if (!key) throw new Error('Gemini API key file is empty.');
    env.GEMINI_API_KEY = key;
    delete env.GOOGLE_GEMINI_BASE_URL;
    const settings = { modelProvider: 'gemini' };
    if (c.apiModel) settings.customModelsConfig = { customModels: { [c.apiModel]: { modelName: `gemini-api://${c.apiModel}`, label: c.apiModelLabel || c.apiModel } } };
    // (A subcommand, `agy acp`, stays first, with the settings after it.)
    const sub = args[0] === 'acp' ? [args[0]] : [];
    return { args: [...sub, '--settings', JSON.stringify(settings), ...args.slice(sub.length)], env };
  }
  function modelFor(model) {
    const required = cfg().apiKeyFile && cfg().apiModel;
    if (required && model && model !== required) throw Object.assign(new Error(`This Gemini key is configured only for ${required}. Choose that model.`), { status: 400 });
    return required || model;
  }
  const RECORD = path.join(dataDir, 'gemini-chats.json');
  const firstWords = new Map();   // transcript -> { size, mtime, first }
  // Read and written the way the app's other files are: a damaged one is put aside, and a write cut short
  // (a crash, a full disk) never leaves half a file.
  const record = store.loadOwnJson(RECORD, {}, log) || {};
  const saveRecord = () => { try { store.writeJsonAtomic(RECORD, record); } catch (err) { log(`Couldn’t save gemini-chats.json: ${err.message}`); } };
  let st = { checked: false, installed: null, signedIn: false, version: null, error: null, checkedAt: 0 };
  let modelList = [];

  function run(args, timeoutMs = 60000) {
    return new Promise(resolve => {
      let out = '', err = '';
      let p, launch;
      try { launch = launchOptions(args); } catch (e) { resolve({ code: -1, out, err: e.message, missing: false }); return; }
      const bin = agyPath(command());
      quietUpdate(bin, log);
      try { p = spawnAgyBin(bin, launch.args, { windowsHide: true, env: launch.env }); } catch (e) { resolve({ code: -1, out, err: e.message, missing: true }); return; }
      const t = setTimeout(() => { try { stopAgy(p); } catch { /* gone */ } }, timeoutMs);
      p.stdout.on('data', d => { out += d; });
      p.stderr.on('data', d => { err += d; });
      p.on('error', e => { clearTimeout(t); resolve({ code: -1, out, err: e.message, missing: e.code === 'ENOENT' }); });
      p.once('close', code => { clearTimeout(t); resolve({ code, out, err }); });
    });
  }
  // "gemini-4-argon-high<TAB>Gemini 4 Argon (High)", one a line. Argon (Medium) first, if it's there.
  function parseModels(text) {
    const list = String(text).split(/\r?\n/).map(l => l.split('\t')).filter(p => p.length >= 2 && MODEL_RE.test(p[0].trim())).map(([v, l]) => ({ value: v.trim(), label: l.trim(), description: '', efforts: [], isDefault: false }));
    const def = list.find(m => /argon-medium/.test(m.value)) || list.find(m => /argon/.test(m.value)) || list[0];
    if (def) def.isDefault = true;
    return list;
  }
  async function refreshModels() {
    const c = cfg();
    if (c.apiKeyFile && c.apiModel) {
      // `agy models` omits custom models even though --model can run them. Verify the
      // dedicated model with Google instead of treating CLI installation as API access.
      modelList = [];
      const { env } = launchOptions([]);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(c.apiModel)}`, { headers: { 'x-goog-api-key': env.GEMINI_API_KEY }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`Gemini API model check failed (HTTP ${r.status}). Check the key’s access to ${c.apiModel}.`);
      const info = await r.json();
      if (!info.supportedGenerationMethods?.includes('generateContent')) throw new Error('The configured Gemini model does not support chat generation.');
      modelList = [{ value: c.apiModel, label: c.apiModelLabel || info.displayName || c.apiModel, description: 'Gemini API', efforts: [], isDefault: true }];
      return modelList;
    }
    const r = await run(['models']);
    const list = parseModels(r.out);
    if (list.length) modelList = list;
    return modelList;
  }
  // Installed, and signed in: listing the models needs both.
  async function refreshAccount() {
    if (!cfg().enabled) { st = { ...st, checked: true }; return publicState(); }
    const v = await run(['--version'], 20000);
    if (v.missing || v.code !== 0) { st = { checked: true, installed: !v.missing, signedIn: false, version: null, error: one(v.err, 200) || null, checkedAt: Date.now() }; return publicState(); }
    const version = String(v.out).trim().split(/\s+/)[0] || null;
    if (cfg().apiKeyFile && cfg().apiModel) {
      try { await refreshModels(); st = { checked: true, installed: true, signedIn: true, version, error: null, checkedAt: Date.now() }; }
      catch (err) { st = { checked: true, installed: true, signedIn: false, version, error: one(err.message, 200), checkedAt: Date.now() }; }
      return publicState();
    }
    const r = await run(['models']);
    const list = parseModels(r.out);
    if (list.length) modelList = list;
    const why = stripAnsi(`${r.err}\n${r.out}`).trim();
    st = { checked: true, installed: true, signedIn: list.length > 0, version, error: list.length ? null : (/auth|sign.?in|log.?in|credential/i.test(why) ? 'Not signed in.' : one(why, 200) || 'It didn’t list any models.'), checkedAt: Date.now() };
    return publicState();
  }
  // How much of the plan is left (parseUsage). Only asked of an agy that answers it itself; one that
  // ever answers with a turn instead isn't asked again.
  let usageOff = false;
  // A plan's limits; with an API key (Setup's gemini.apiKeyFile) there's no plan to ask about.
  const canUsage = () => !usageOff && !cfg().apiKeyFile && !!st.signedIn && atLeast(st.version, '1.1.11');
  async function usage() {
    if (!canUsage()) return null;
    const r = await run(['-p', '/usage', '--output-format', 'json'], 30000);
    const data = parseUsage(r.out);
    if (!data) {
      if (/"num_turns":\s*[1-9]|"conversation_id":\s*"[^"]/.test(r.out)) { usageOff = true; log('Gemini: this Antigravity CLI answered /usage with a turn, so its usage isn’t asked again.'); }
      throw new Error(r.code === 0 ? 'Antigravity didn’t say how much is left.' : (one(stripAnsi(r.err || r.out), 200) || 'Antigravity couldn’t report usage.'));
    }
    return data;
  }
  // Out of quota, per model: from a reply that hit it until it resets, a later reply on that model
  // works, or (when it didn't say when) five hours on. Shown beside the plan's usage (usage()).
  const limits = new Map(); // model -> { at, resetsAt, text }
  function noteLimit(info, model) {
    const key = (info ? info.model : model) || 'any';
    if (info) limits.set(key, { at: Date.now(), resetsAt: info.resetsAt || null, text: one(info.text || '', 240) });
    else if (!limits.delete(key)) return;
    onChange();
  }
  function limitList() {
    const now = Date.now();
    for (const [k, l] of limits) if (l.resetsAt ? Date.parse(l.resetsAt) <= now : now - l.at > 5 * 3600e3) limits.delete(k);
    const label = v => (modelList.find(m => m.value === v) || {}).label || (v === 'any' ? 'Gemini' : v);
    return [...limits].map(([model, l]) => ({ model, label: label(model), ...l })).sort((a, b) => b.at - a.at);
  }
  function publicState() {
    return { ...ACCOUNT, kind: 'gemini', authMode: cfg().apiKeyFile ? 'apiKey' : 'google', enabled: !!cfg().enabled, command: command(), checked: st.checked, installed: st.installed, signedIn: st.signedIn, version: st.version, error: st.error, models: modelList.length, hasArgon: modelList.some(m => /argon/.test(m.value)), limits: limitList(), usage: canUsage(), transport: transport() };
  }

  // The conversations it knows about: the ones started here (with their folder), and Antigravity's own
  // note of the latest conversation in each folder.
  function noteChat(id, info) {
    if (!id) return;
    const keep = record[id] && record[id].renamed && !info.renamed ? { title: record[id].title } : {};
    record[id] = { ...(record[id] || {}), ...info, ...keep, at: Date.now() }; saveRecord();
  }
  // Renamed here: that name is the chat's from now on.
  function rename(id, name) {
    const title = one(String(name || ''), 120);
    if (!id || !title) throw Object.assign(new Error('Give it a name.'), { status: 400 });
    noteChat(id, { title, renamed: true });
    return title;
  }
  function brainDir(id) { return path.join(HOME(), 'brain', id, '.system_generated', 'logs'); }
  function titleOf(id) {
    try { const m = fs.readFileSync(path.join(HOME(), 'annotations', `${id}.pbtxt`), 'utf8').match(/title:"((?:[^"\\]|\\.)*)"/); if (m) return JSON.parse(`"${m[1]}"`); } catch { /* no title yet */ }
    return null;
  }
  function list() {
    const out = new Map();
    let latest = {};
    try { latest = JSON.parse(fs.readFileSync(path.join(HOME(), 'cache', 'last_conversations.json'), 'utf8')) || {}; } catch { /* none */ }
    for (const [cwd, id] of Object.entries(latest)) if (id && !record[id]) out.set(id, { id, cwd });
    for (const [id, r] of Object.entries(record)) out.set(id, { id, cwd: r.cwd, title: r.title });
    const rows = [];
    for (const x of out.values()) {
      const f = path.join(brainDir(x.id), 'transcript.jsonl');
      let stat; try { stat = fs.statSync(f); } catch { continue; }
      // Its first words, from the start of the file only; a file already read stays read until it changes.
      let first = '';
      const was = firstWords.get(f);
      if (was && was.size === stat.size && was.mtime === stat.mtimeMs) first = was.first;
      else {
        try {
          const buf = Buffer.alloc(Math.min(stat.size, 8192));
          const fd = fs.openSync(f, 'r');
          try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
          for (const l of buf.toString('utf8').split('\n')) { if (!l) continue; const j = JSON.parse(l); if (j.type === 'USER_INPUT') { first = ownWords(j.content); break; } }
        } catch { /* unreadable, or the first message runs past what's read */ }
        firstWords.set(f, { size: stat.size, mtime: stat.mtimeMs, first });
      }
      const mine = record[x.id] && record[x.id].renamed ? record[x.id].title : null;
      rows.push({ id: x.id, provider: 'gemini', cwd: x.cwd || null, title: mine || titleOf(x.id) || x.title || one(first, 80) || 'Gemini chat', renamed: !!mine, firstPrompt: one(first, 200), updated: stat.mtimeMs, sizeKB: Math.round(stat.size / 1024) });
    }
    return rows.sort((a, b) => b.updated - a.updated);
  }
  const known = id => !!id && (!!record[id] || fs.existsSync(path.join(brainDir(id), 'transcript.jsonl')));

  // A conversation's earlier messages, from Antigravity's own record of it.
  function history(id, until = null) {
    let lines = [];
    // transcript.jsonl is Google's abbreviated log: even assistant prose can be cut
    // in the middle. Use the complete transcript, retaining older CLI compatibility.
    const full = path.join(brainDir(id), 'transcript_full.jsonl');
    const file = fs.existsSync(full) ? full : path.join(brainDir(id), 'transcript.jsonl');
    try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { return { items: [], start: 0, cursor: null }; }
    const untilMs = until ? Date.parse(until) : null;
    const items = [];
    let cur = null, pendingTools = [];
    const flush = () => { if (cur && cur.blocks.length) items.push(cur); cur = null; };
    for (const l of lines) {
      let j; try { j = JSON.parse(l); } catch { continue; }
      const at = j.created_at || null;
      if (untilMs && at && Date.parse(at) >= untilMs) break;
      if (j.type === 'USER_INPUT') { flush(); pendingTools = []; items.push({ kind: 'user', text: clip(ownWords(j.content), LIMITS.text), images: [], at }); continue; }
      if (j.type === 'PLANNER_RESPONSE') {
        if (!cur) cur = { kind: 'assistant', mid: `${id}:${j.step_index}`, blocks: [], at };
        else if (at) cur.at = at;
        if (j.content && String(j.content).trim()) cur.blocks.push({ type: 'text', text: clip(String(j.content).trim(), LIMITS.text) });
        for (const [i, tc] of (j.tool_calls || []).entries()) { const b = toolBlock(`${id}:${j.step_index}:${i}`, tc.name, tc.args); cur.blocks.push(b); pendingTools.push(b); }
        continue;
      }
      if (j.type === 'GENERIC' && pendingTools.length) {
        const b = pendingTools.shift();
        b.result = { text: clip(String(j.error || j.content || '').replace(/^Created At:.*\nCompleted At:.*\n/, ''), LIMITS.toolResult), isError: j.status === 'ERROR', images: [] };
      }
    }
    flush();
    return { items, start: 0, cursor: null };
  }

  // Its latest messages, short: yours and Gemini's words (for the Commander and the side chat).
  function preview(id) {
    const messages = [];
    for (const it of history(id).items) {
      if (it.kind === 'user' && it.text) messages.push({ role: 'you', text: clip(it.text, 900), at: it.at });
      else if (it.kind === 'assistant') { const t = it.blocks.filter(b => b.type === 'text').map(b => b.text).join('\n\n'); if (t) messages.push({ role: 'gemini', text: t.length > 900 ? `…${t.slice(-900)}` : t, at: it.at }); }
    }
    return messages.slice(-12);
  }

  // Signing in: Antigravity's own sign-in, in a terminal window (it opens your browser).
  async function login(c) {
    quietUpdate(agyPath(command()), log);
    return sys.runInTerminal(c, os.homedir(), 'Sign in to Gemini', sys.IS_WIN
      ? `@echo off\r\ntitle Sign in to Gemini\r\necho Sign in with the Google account that has your Google AI plan, in the browser that opens.\r\necho When it says you're signed in, type /quit (or close this window) and click Check again in Session Switcher.\r\necho.\r\n"${agyPath(command())}"\r\n`
      : `#!/bin/sh\necho "Sign in with the Google account that has your Google AI plan, in the browser that opens."\necho "When it says you're signed in, type /quit and click Check again in Session Switcher."\n"${agyPath(command())}"\n`);
  }

  // Starting `agy` (tests start a stand-in that replays what the real one says).
  const spawnAgy = (args, cwd) => {
    const launch = launchOptions(args), bin = agyPath(command());
    quietUpdate(bin, log);
    return spawnAgyBin(bin, launch.args, { cwd, env: launch.env, windowsHide: true });
  };
  const api = {
    ACCOUNT, MODES, command, transport, spawnAgy, modelFor, models: () => modelList, refreshModels, refreshAccount, publicState, list, known, history, preview, rename, noteChat, noteLimit, login, usage,
    turnEnded: () => { try { onTurn(); } catch { /* only a refresh */ } },
    open({ cfg: c, cwd, sessionId = null, mode, model, title, folder, companion = false }) {
      model = modelFor(model);
      // No mode asked for: Setup's choice for new Gemini chats, else like Claude's (lib/fullaccess.js geminiDefault).
      if (!MODES.some(m => m.value === mode)) mode = require('./fullaccess').geminiDefault(c && c.prefs);
      // (Required here, not at the top: lib/gemini-acp.js builds on this file.)
      const Chat = transport() === 'stream' ? GeminiChat : require('./gemini-acp').GeminiAcpChat;
      return chats.open({ Chat, gemini: api, cfg: c, account: ACCOUNT, cwd, sessionId, permissionMode: mode, model, title, folder, companion });
    },
  };
  return api;
}

module.exports = { createGemini, GeminiChat, MODES, READS, FROM_CLAUDE, ACCOUNT, agyPath, quietUpdate, spawnAgyBin, stopAgy, toolBlock, argsOf, ownWords, resetFrom, parseUsage };
