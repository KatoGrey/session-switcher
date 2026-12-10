'use strict';
// Codex (OpenAI's coding agent) support, through `codex app-server`.
//
// The app server speaks newline-delimited JSON over stdio: requests {id, method, params}, responses
// {id, result | error}, notifications {method, params}, and requests from Codex (approvals,
// questions) that we answer with {id, result}. One app-server process serves everything: the chat
// list, ChatGPT sign-in, usage, and every Codex chat open in the app window (each one is a
// "thread"; notifications carry its threadId).
//
// Codex keeps its sign-in and chats in CODEX_HOME (~/.codex by default), so chats started with the
// Codex CLI in a terminal show up here, and chats started here can be resumed with `codex resume`.

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const sys = require('./system');
const homes = require('./codexhomes');
const { LiveChat, notice, clip, one, stripAnsi, waitingRequest, LIMITS } = require('./chat');

const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const MODEL_RE = /^[\w.:\/-]{1,80}$/;
const { ownText, jsonLines } = require('./shared');
// What a Codex partner in a Claude chat is told about its place (lib/duo.js).
const COMPANION_NOTE = require('./duo').NOTE.codex;

const CLIENT = { name: 'session_switcher', title: 'Session Switcher', version: '4.1.0' };
const SOURCES = ['cli', 'vscode', 'exec', 'appServer'];
const ACCOUNT = { id: 'codex', name: 'Codex', provider: 'codex' };
const MODES = [
  { value: 'ask', label: 'Ask before acting', approval: 'untrusted', sandbox: 'workspace-write' },
  { value: 'agent', label: 'Agent', approval: 'on-request', sandbox: 'workspace-write' },
  { value: 'read-only', label: 'Read only', approval: 'on-request', sandbox: 'read-only' },
  { value: 'full', label: 'Full access', approval: 'never', sandbox: 'danger-full-access' },
];
const modeOf = v => MODES.find(m => m.value === v) || MODES[1];
// A partner follows the chat it works in: what Claude may do without asking, said in Codex's terms
// (and back, for Claude in a Codex chat).
const FROM_CLAUDE = { plan: 'read-only', acceptEdits: 'agent', auto: 'full', dontAsk: 'full', bypassPermissions: 'full' };
const TO_CLAUDE = { 'read-only': 'plan', agent: 'acceptEdits', full: 'auto' };
const sandboxPolicy = m => (m.sandbox === 'read-only' ? { type: 'readOnly', networkAccess: false }
  : m.sandbox === 'danger-full-access' ? { type: 'dangerFullAccess' }
  : { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false });
const PLAN_LABELS = { free: 'ChatGPT Free', go: 'ChatGPT Go', plus: 'ChatGPT Plus', pro: 'ChatGPT Pro', prolite: 'ChatGPT Pro Lite', promax: 'ChatGPT Pro Max', team: 'ChatGPT Team', business: 'ChatGPT Business', enterprise: 'ChatGPT Enterprise', edu: 'ChatGPT Edu' };
const planLabel = p => (p ? PLAN_LABELS[p] || `ChatGPT ${String(p).replace(/_/g, ' ')}` : null);
const pct = v => (typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(100, v)) : null);

// ---------- the app-server connection ----------

// Codex's messages come one JSON message a line, read by jsonLines (lib/shared.js): a chat's history
// with every picture inline can run past half a gigabyte, more than one string can hold.

// The app-server's own connection to us failing (its transport, not a tool's output it passes on; seen on
// Windows: "codex_app_server_transport::transport::stdio: Failed to write to stdout: The parameter is
// incorrect"): it stays running, but nothing it says will arrive, or nothing we say.
const BROKEN_PIPE = /(codex_app_server_transport|transport::stdio)\b.*\b(Failed to write to stdout|Failed reading stdin|stdout writer exited|broken pipe|parameter is incorrect)/i;
// Asked to see whether an app-server that missed answers still answers anything: what it has open, which
// it knows without reading files or asking the network.
const PROBE = ['thread/loaded/list', { limit: 1 }];

class CodexServer {
  constructor(cfg, log = () => {}) {
    Object.assign(this, { cfg, log, proc: null, seq: 0, waiting: new Map(), listeners: new Set(), ready: null, stderr: '', info: null });
    // How it's been answering: when it last said anything, how many requests in a row went unanswered,
    // and the last error it wrote (for a chat to show instead of only "didn't answer in time").
    Object.assign(this, { startedAt: 0, lastMessageAt: 0, timeouts: 0, probing: null, probeMs: 10000, lastError: '', lastErrorAt: 0, restartedAt: 0 });
  }

  start() {
    // Stopped for good (its account removed or set up afresh, its settings changed): never started again, even by a start
    // that was waiting for the one before to go. Its chats end, as they do when it's stopped while running.
    if (this.disposed) return Promise.reject(Object.assign(new Error('Codex stopped.'), { stopped: true }));
    if (this.ready) return this.ready;
    // The one it replaces still going (just restarted): not until it's gone (a few seconds at most), so the
    // two never work on the same conversations at once.
    if (this.ending) {
      const ready = this.ending.then(() => { if (this.ready === ready) this.ready = null; return this.start(); });
      this.ready = ready;
      ready.catch(() => { if (this.ready === ready) this.ready = null; });
      return ready;
    }
    this.ready = new Promise((resolve, reject) => {
      let proc;
      try { proc = sys.spawnCodex(this.cfg, os.homedir(), ['app-server'], { keep: true }); } catch (err) { return reject(err); }
      this.stderr = ''; this.lastError = ''; this.timeouts = 0; this.closing = false;
      this.startedAt = this.lastMessageAt = Date.now();
      this.wire(proc, reject);
      this.call('initialize', { clientInfo: CLIENT, capabilities: { experimentalApi: true } }, 45000)
        .then(r => { if (this.proc !== proc) throw new Error('Codex was replaced while starting.'); this.info = r; this.write({ method: 'initialized' }); this.initialized = true; resolve(r); })
        .catch(err => { reject(err); if (this.proc === proc) this.stop(false, false); });
    });
    const ready = this.ready;
    ready.catch(() => { if (this.ready === ready) this.ready = null; });
    return this.ready;
  }

  // Listens to the app-server process: started just now, or (after a restart) held by the keeper.
  wire(proc, reject = () => {}) {
    this.proc = proc;
    // An old process ending (one replaced after a timeout) mustn't take its replacement down with it.
    proc.on('error', err => { reject(err); if (this.proc === proc) this.died(err); });
    proc.on('exit', code => {
      if (this.proc !== proc) { reject(new Error('Codex stopped.')); return; }
      const last = stripAnsi(this.stderr).trim().split(/\r?\n/).filter(l => !/bubblewrap|PATH aliases/i.test(l)).pop() || '';
      const err = new Error(code ? (last || `Codex stopped (code ${code}).`) : 'Codex stopped.');
      if (code === 9009 || /not recognized|not found/i.test(last)) err.missing = true;
      if (this.closing) err.stopped = true;   // stopped on purpose (its settings changed, its account went): its chats end
      reject(err); this.died(err);
    });
    proc.stdin.on('error', () => { /* exit reports it */ });
    // What it writes to stderr, a line at a time: its last error is kept, and a broken connection to this
    // app ends it at once (it would stay running, silent, with every chat on it waiting for ever).
    let partial = '';
    proc.stderr.on('data', d => {
      if (this.proc !== proc) return;
      const text = String(d);
      this.stderr = (this.stderr + text).slice(-6000);
      const lines = (partial + text).split(/\r?\n/);
      partial = lines.pop().slice(-4000);
      for (const raw of lines) {
        const line = stripAnsi(raw).trim();
        if (!line) continue;
        if (/\bERROR\b/.test(line)) { this.lastError = one(line, 300); this.lastErrorAt = Date.now(); }
        if (BROKEN_PIPE.test(line) && !this.closing) {
          // Writing an answer is what broke it, seen every time on a chat's history full of pictures (opening that chat
          // broke it again each time): a history read waiting then is told its answer was too big, so it asks for fewer
          // turns at a time on the next one, as when an answer is too big for us to read.
          this.restart(`Codex’s connection to Session Switcher broke (${one(line, 200)})`, { tooBigFor: /Failed to write to stdout/i.test(line) ? 'thread/turns/list' : null });
          return;
        }
      }
    });
    const onLine = line => {
      if (this.proc !== proc) return;
      const s = line.trim();
      if (!s || s[0] !== '{') return;
      let m; try { m = JSON.parse(s); } catch { return; }
      this.lastMessageAt = Date.now();
      try { this.handle(m); } catch (err) { this.log(`Codex: couldn’t handle a message (${err.message})`); }
    };
    const onTooLong = (head, size) => { if (this.proc === proc) this.tooLong(head, size); };
    if (proc.onLine) proc.onLine(onLine, onTooLong);
    else jsonLines(proc.stdout, onLine, onTooLong);
  }
  // For a restart: what the next copy needs to carry on talking to this process (the keeper holds
  // it). It was introduced to Codex already, and request ids carry on from here so none repeat.
  snapshot() { return this.proc && this.proc.kept && this.initialized ? { procRef: { id: this.proc.id, handled: this.proc.handled }, seq: this.seq, info: this.info, stderr: this.stderr, startedAt: this.startedAt } : null; }
  adopt(snap, proc) {
    this.seq = Number(snap.seq) || 0; this.info = snap.info || null; this.stderr = snap.stderr || '';
    // (How long it's been running counts from when it was first started, over the app's restarts.)
    this.startedAt = Number(snap.startedAt) || Date.now(); this.lastMessageAt = Date.now(); this.timeouts = 0;
    this.wire(proc);
    this.initialized = true;
    this.ready = Promise.resolve(this.info);
  }

  // Ends this app-server and tells everything using it (its chats carry on, on the next one: see
  // CodexChat.serverDied); the next request starts a fresh one. Chats' history is in Codex's own files.
  // unlessRecent: not if it was started afresh in the last half minute (a Restart pressed just after).
  restart(why, { unlessRecent = false, tooBigFor = null } = {}) {
    const p = this.proc;
    if (!p || (unlessRecent && Date.now() - this.restartedAt < 30000)) return false;
    this.restartedAt = Date.now();
    this.log(`Codex: ${why}; starting it afresh.`);
    try { p.stdin.end(); } catch { /* closed */ }
    // Gone (seen to exit, and its tree ended), or 6 s on, before the next one starts (see start).
    const exited = new Promise(r => { if (p.exitCode != null || p.signalCode) r(); else { p.once('exit', r); setTimeout(r, 6000).unref?.(); } });
    let killed = null; try { killed = sys.killTree(p); } catch { /* gone */ }
    const ending = Promise.race([Promise.all([exited, Promise.resolve(killed).catch(() => {})]), new Promise(r => setTimeout(r, 6000).unref?.())]).then(() => { if (this.ending === ending) this.ending = null; });
    this.ending = ending;
    this.died(Object.assign(new Error(`${why}.`), { restarted: true }), tooBigFor);
    return true;
  }

  // tooBigFor: requests of that kind waiting then are told their answer was too big (see the stderr reader).
  died(err, tooBigFor = null) {
    if (!this.proc) return;
    this.proc = null; this.ready = null;
    for (const [, w] of this.waiting) { clearTimeout(w.timer); w.reject(tooBigFor && w.method === tooBigFor ? Object.assign(new Error(err.message), { restarted: true, tooBig: true }) : err); }
    this.waiting.clear();
    for (const l of [...this.listeners]) if (l.onDied) l.onDied(err);
  }

  write(obj) {
    if (!this.proc || !this.proc.stdin.writable) throw Object.assign(new Error('Codex isn’t running.'), { status: 409 });
    this.proc.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  call(method, params, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        // With what it last said that went wrong, if that was lately: the real reason, often.
        const said = this.lastError && Date.now() - this.lastErrorAt < 10 * 60e3 ? ` It last said: ${this.lastError}` : '';
        reject(Object.assign(new Error(`Codex didn’t answer in time (${method}).${said}`), { timedOut: true }));
        this.missed(method);
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer, method });
      try { this.write({ id, method, params }); } catch (err) { clearTimeout(timer); this.waiting.delete(id); reject(err); }
    });
  }

  async request(method, params = {}, timeoutMs) { await this.start(); return this.call(method, params, timeoutMs); }

  // A request went unanswered. Two in a row, or one with nothing at all from it for a minute, and it's
  // asked something quick; no answer to that within 10 s, and it's started afresh. (A long command can
  // keep a chat quiet, but the app-server still answers, and while it's still talking it isn't stuck.)
  missed(method) {
    if (method === PROBE[0] && this.probing) return;
    this.timeouts++;
    if (this.timeouts >= 2 || Date.now() - this.lastMessageAt > 60000) this.probe();
  }
  probe() {
    if (this.probing || !this.proc) return this.probing;
    const proc = this.proc, asked = Date.now();
    this.probing = this.call(PROBE[0], PROBE[1], this.probeMs)
      .then(() => { this.timeouts = 0; }, err => {
        if (!err.timedOut || this.proc !== proc) { this.timeouts = 0; return; }   // it answered, if only to refuse
        // Only if it said nothing at all meanwhile: one still talking is busy, not stuck.
        if (this.lastMessageAt >= asked) { this.timeouts = 0; return; }
        this.restart('Codex stopped answering');
      })
      .finally(() => { this.probing = null; });
    return this.probing;
  }
  respond(id, result) { try { this.write({ id, result }); } catch { /* gone */ } }
  respondError(id, message) { try { this.write({ id, error: { code: -32601, message } }); } catch { /* gone */ } }

  // An answer too big to read: the request it answers fails at once (it says why, so a chat's history
  // can ask for fewer turns at a time) instead of waiting out its time; anything else is only noted.
  tooLong(head, size) {
    const id = (head.match(/"id"\s*:\s*(\d+)/) || [])[1], w = id ? this.waiting.get(Number(id)) : null;
    this.log(`Codex: a message of ${Math.round(size / 1048576)} MB was too big to read${w ? ` (the answer to ${w.method})` : ''}; skipped it.`);
    if (!w) return;
    clearTimeout(w.timer); this.waiting.delete(Number(id));
    w.reject(Object.assign(new Error('Codex’s answer was too big to read at once.'), { tooBig: true }));
  }

  handle(m) {
    if (m.id !== undefined && m.id !== null && m.method) {
      for (const l of this.listeners) if (l.onRequest && l.onRequest(m)) return;
      this.respondError(m.id, `Session Switcher can’t answer “${m.method}”.`);
      return;
    }
    if (m.id !== undefined && m.id !== null) {
      const w = this.waiting.get(m.id);
      if (!w) return;
      clearTimeout(w.timer); this.waiting.delete(m.id); this.timeouts = 0;
      if (m.error) w.reject(Object.assign(new Error(m.error.message || 'Codex refused that.'), { code: m.error.code }));
      else w.resolve(m.result);
      return;
    }
    if (m.method) for (const l of [...this.listeners]) if (l.onNotify) l.onNotify(m.method, m.params || {});
  }

  // now: when the app is quitting, it goes at once, so its conversations are free for whatever opens them
  // next (a copy of the app started right after this one, say) instead of "already in use".
  // final: for good (see start); only a start that failed stops it to be started again by the next request.
  stop(now = false, final = true) {
    if (final) this.disposed = true;
    const p = this.proc;
    if (!p) return;
    this.closing = true;
    try { p.stdin.end(); } catch { /* closed */ }
    if (now) sys.killTree(p); else setTimeout(() => sys.killTree(p), 1500);
  }
}

// ---------- turning Codex items into what the chat window shows ----------

// Codex runs commands through a shell; show the command itself.
function shortCmd(cmd) {
  const s = String(cmd || '').trim();
  const m = s.match(/^(?:\/bin\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/) || s.match(/^(?:pwsh|powershell)(?:\.exe)?\s+(?:-NoProfile\s+)?-Command\s+(['"])([\s\S]*)\1$/i);
  return m ? m[2] : s;
}
const userView = content => {
  const list = Array.isArray(content) ? content : [];
  const text = list.filter(c => c && c.type === 'text').map(c => c.text).join('\n');
  return {
    text: clip(text, LIMITS.text),
    ...(text.length > LIMITS.text ? { truncated: true } : {}),
    images: list.filter(c => c && (c.type === 'image' || c.type === 'localImage')).map(c => (c.type === 'localImage' ? { path: c.path } : /^(data:image|https:)/.test(c.url || '') ? { src: c.url } : {})),
  };
};
function imageBlock(item) {
  const result = String(item.result || '');
  let src = null;
  if (/^data:image\//.test(result) || /^https:\/\//.test(result)) src = result;
  else if (!item.savedPath && result.length > 64 && result.length < 12 * 1024 * 1024 && /^[A-Za-z0-9+/=\s]+$/.test(result.slice(0, 256))) src = `data:image/png;base64,${result.replace(/\s+/g, '')}`;
  const failed = !!item.failure || /fail/i.test(item.status || '');
  return {
    type: 'image', id: item.id, status: failed ? 'failed' : (item.savedPath || src) ? 'done' : 'generating',
    prompt: item.revisedPrompt ? one(item.revisedPrompt, 600) : null, path: item.savedPath || null, src,
    failure: item.failure ? (item.failure.type === 'usageLimitExceeded' ? 'Image generation hit its usage limit.' : 'The image couldn’t be made.') : null,
  };
}
function toolBlock(item) {
  switch (item.type) {
    case 'commandExecution': { const c = shortCmd(item.command); return { type: 'tool', id: item.id, name: 'Bash', summary: one(c, 220), detail: clip(c, LIMITS.toolDetail), detailKind: 'command', meta: null }; }
    case 'fileChange': {
      const changes = item.changes || [];
      const first = changes[0] || {};
      const adding = changes.length === 1 && first.kind && first.kind.type === 'add';
      return { type: 'tool', id: item.id, name: adding ? 'Write' : 'Edit', summary: one(changes.map(c => c.path).join(', '), 220), detail: clip(changes.map(c => `${c.path}\n${c.diff || ''}`).join('\n\n'), LIMITS.toolDetail), detailKind: 'text', meta: { path: first.path || null, paths: changes.map(x => x.path).filter(Boolean) } };
    }
    case 'mcpToolCall': return { type: 'tool', id: item.id, name: `${item.server}: ${item.tool}`, summary: one(JSON.stringify(item.arguments || {}), 200), detail: clip(JSON.stringify(item.arguments || {}, null, 2), LIMITS.toolDetail), detailKind: 'json', meta: { unknownWrites: true } };
    case 'dynamicToolCall': return { type: 'tool', id: item.id, name: item.tool, summary: one(JSON.stringify(item.arguments || {}), 200), detail: clip(JSON.stringify(item.arguments || {}, null, 2), LIMITS.toolDetail), detailKind: 'json', meta: { unknownWrites: true } };
    case 'webSearch': return { type: 'tool', id: item.id, name: 'WebSearch', summary: one(item.query || '', 200), detail: '', detailKind: 'text', meta: null };
    case 'imageView': return { type: 'tool', id: item.id, name: 'Read', summary: one(item.path || '', 220), detail: '', detailKind: 'text', meta: null, viewPath: item.path || null };
    case 'collabAgentToolCall': return { type: 'tool', id: item.id, name: 'Agent', summary: one(item.prompt || item.tool || 'Helper agent', 200), detail: clip(item.prompt || '', LIMITS.toolDetail), detailKind: 'text', meta: null };
    default: return null;
  }
}
function resultOf(item) {
  switch (item.type) {
    case 'commandExecution': {
      const failed = item.status === 'failed' || item.status === 'declined' || (typeof item.exitCode === 'number' && item.exitCode !== 0);
      const text = item.status === 'declined' ? 'You declined this command.' : clip(stripAnsi(item.aggregatedOutput || '').replace(/\r/g, ''), LIMITS.toolResult);
      return { text: text || (failed ? `Exited with code ${item.exitCode}` : ''), isError: failed, images: [] };
    }
    case 'fileChange': return { text: item.status === 'completed' ? `Changed ${(item.changes || []).length} file${(item.changes || []).length === 1 ? '' : 's'}.` : item.status === 'declined' ? 'You declined this change.' : 'The change wasn’t applied.', isError: item.status !== 'completed', images: [] };
    case 'mcpToolCall': {
      const parts = item.result && Array.isArray(item.result.content) ? item.result.content : [];
      const text = parts.filter(p => p && p.type === 'text').map(p => p.text).join('\n');
      return { text: clip(item.error ? (item.error.message || 'The tool failed.') : text, LIMITS.toolResult), isError: !!item.error, images: [] };
    }
    case 'dynamicToolCall': return { text: clip((item.contentItems || []).map(c => c.text || '').join('\n'), LIMITS.toolResult), isError: item.success === false, images: [] };
    case 'webSearch': return { text: item.query ? `Searched for “${item.query}”.` : 'Searched the web.', isError: false, images: [] };
    case 'imageView': return { text: '', isError: false, images: item.path ? [{ path: item.path }] : [] };
    case 'collabAgentToolCall': return { text: '', isError: /fail/i.test(item.status || ''), images: [] };
    default: return null;
  }
}
function blocksOf(item) {
  const identity = item.id ? { id: item.id } : {};
  if (item.type === 'agentMessage') return item.text && item.text.trim() ? [{ type: 'text', ...identity, text: clip(item.text, LIMITS.text) }] : [];
  if (item.type === 'reasoning') { const t = [...(item.summary || [])].join('\n\n').trim(); return t ? [{ type: 'thinking', ...identity, text: clip(t, LIMITS.text) }] : []; }
  if (item.type === 'plan') return item.text ? [{ type: 'text', ...identity, text: clip(item.text, LIMITS.text) }] : [];
  if (item.type === 'imageGeneration') return [imageBlock(item)];
  const b = toolBlock(item);
  if (!b) return [];
  b.result = resultOf(item);
  return [b];
}
const segmentId = (turnId, itemId, fallback) => `${turnId || 'turn'}:item:${itemId || `segment-${fallback}`}`;
// A list of turns (oldest first) as chat-window items.
function historyItems(turns) {
  const out = [];
  for (const t of turns) {
    let cur = null, n = 0, textItem = null, firstUser = true;
    // A reply's time: when its turn finished (or, if that isn't known, started).
    const done = t.completedAt || t.updatedAt || t.startedAt, when = done ? new Date(done * 1000).toISOString() : null;
    const flush = () => { if (cur && cur.blocks.length) out.push(cur); cur = null; textItem = null; };
    for (const it of t.items || []) {
      if (!it) continue;
      if (it.type === 'userMessage') {
        flush();
        out.push({ kind: 'user', turnId: t.id, ...(firstUser && t.id ? { userBatch: `${t.id}:start` } : {}), ...(it.id ? { itemId: it.id } : {}), ...userView(it.content), at: t.startedAt ? new Date(t.startedAt * 1000).toISOString() : null });
        firstUser = false; continue;
      }
      if (it.type === 'contextCompaction') { flush(); out.push(notice('info', 'Codex summarized the conversation to save space.')); continue; }
      const blocks = blocksOf(it);
      if (it.type === 'agentMessage' && cur && textItem !== null && textItem !== it.id) flush();
      // Anchor to the provider's first item, including empty reasoning: live sees that before its
      // content is known. Positions drift when older replay events have been discarded.
      if (!cur) cur = { kind: 'assistant', turnId: t.id, mid: segmentId(t.id, it.id, ++n), blocks: [], ...(when ? { at: when } : {}) };
      if (it.type === 'agentMessage') textItem = it.id || true;
      cur.blocks.push(...blocks);
    }
    if (cur && t.status === 'interrupted') cur.aborted = true;
    flush();
    if (t.status === 'failed' && t.error) out.push(notice('warning', t.error.message || 'Codex stopped with an error.'));
  }
  return out;
}

// ---------- code review ----------

// Codex's review text: a summary, then "Review comment:" (or "Full review comments:") and one
// "- [P1] Title — path:start-end" line per finding, its explanation indented under it.
function parseReview(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const overall = [], findings = [];
  let cur = null, inList = false;
  for (const line of lines) {
    if (/^\s*(full\s+)?review comments?:\s*$/i.test(line)) { inList = true; continue; }
    const m = line.match(/^-\s+(?:\[(P\d)\]\s*)?(.+?)\s*$/);
    if (m && (inList || m[1])) {
      inList = true;
      let title = m[2], file = null, start = null, end = null;
      const loc = title.match(/^(.*?)\s+[—–-]\s+(.+?):(\d+)(?:-(\d+))?$/);
      if (loc) { title = loc[1]; file = loc[2]; start = Number(loc[3]); end = loc[4] ? Number(loc[4]) : start; }
      cur = { priority: m[1] || null, title: title.trim(), file, start, end, body: [] };
      findings.push(cur);
      continue;
    }
    if (cur && (/^\s{2,}\S/.test(line) || !line.trim())) { cur.body.push(line.replace(/^\s{2}/, '')); continue; }
    if (!inList) overall.push(line);
    else if (cur && line.trim()) cur.body.push(line.trim());
  }
  for (const f of findings) f.body = f.body.join('\n').trim();
  return { overall: overall.join('\n').trim(), findings };
}

// ---------- usage ----------

function windowFrom(w) { return w ? { used: pct(w.usedPercent), resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null, mins: w.windowDurationMins || null } : null; }
// Codex's manual reset credits: how many, and each one's expiry (seconds in, ISO out).
function resetCreditsOf(x) {
  if (!x || typeof x !== 'object') return null;
  const list = Array.isArray(x.credits) ? x.credits.filter(c => c && (!c.status || c.status === 'available')).map(c => ({ id: String(c.id), expiresAt: c.expiresAt ? new Date(c.expiresAt * 1000).toISOString() : null, title: c.title || null })) : null;
  return { count: Number(x.availableCount) || (list ? list.length : 0), credits: list };
}

function normalizeRate(snap, byId) {
  if (!snap) return null;
  const wins = [snap.primary, snap.secondary].map(windowFrom).filter(w => w && w.used !== null);
  let five = wins.find(w => w.mins && w.mins <= 6 * 60) || null;
  let week = wins.find(w => w.mins && w.mins >= 24 * 60) || null;
  if (!five && !week) { five = wins[0] || null; week = wins[1] || null; }
  const strip = w => (w ? { used: w.used, resetsAt: w.resetsAt, ...(w.mins ? { mins: w.mins } : {}) } : null);
  const models = [];
  for (const [k, s] of Object.entries(byId || {})) {
    if (!s || k === (snap.limitId || 'codex')) continue;
    const w = windowFrom(s.secondary || s.primary);
    if (w && w.used !== null) models.push({ name: s.limitName || k, used: w.used, resetsAt: w.resetsAt });
  }
  return {
    available: !!(five || week), subscription: snap.planType || null, fiveHour: strip(five), week: strip(week), models,
    extra: snap.credits && snap.credits.hasCredits ? { used: null, credits: snap.credits.balance, unlimited: !!snap.credits.unlimited } : null,
  };
}

// ---------- a Codex chat in the app window ----------

class CodexChat extends LiveChat {
  limitResetsAt() { try { return this.codex.backAt ? this.codex.backAt() : null; } catch { return null; } }
  constructor(opts) {
    super(opts);
    this.provider = 'codex';
    this.codex = opts.codex;
    this.modes = MODES.map(({ value, label }) => ({ value, label }));
    this.permissionMode = MODES.some(m => m.value === opts.permissionMode) ? opts.permissionMode : 'agent';
    this.model = opts.model && MODEL_RE.test(opts.model) ? opts.model : null;
    this.effort = EFFORTS.includes(opts.effort) ? opts.effort : null;
    // Fast: Codex's priority tier (about 2x speed, more of the plan's usage), turn by turn.
    this.fast = opts.fast === true || opts.fast === 'on';
    this.companion = !!opts.companion;
    Object.assign(this, { turnId: null, turnStarting: false, queue: [], seg: null, segN: 0, segHasText: false, segTextItem: null, items: new Map(), itemMids: new Map(), uploads: [], lastProgress: 0 });
    // The reply's items already shown in full (this turn), and its words (older Codex history names them
    // differently from the live news), and what of each was coming in: so catching up after a restart shows
    // only the rest, in the same places.
    Object.assign(this, { doneItems: new Set(), doneTexts: new Set(), streamed: new Map(), uncertain: [], revival: 0 });
    this.queuedRecovery = new WeakMap();
    this.completedTurns = new Set();
  }

  // Hears its thread's news from the account's app-server (shared by all its chats).
  listen() {
    this.srv = this.codex.server();
    this.listener = {
      onNotify: (method, p) => { if (p && p.threadId && p.threadId === this.sessionId && this.state !== 'ended') this.onNotify(method, p); },
      onRequest: msg => {
        const p = msg.params || {};
        if (!p.threadId || p.threadId !== this.sessionId || this.state === 'ended') return false;
        this.onRequest(msg);
        return true;
      },
      onDied: err => this.serverDied(err),
      // Doing something its app-server is needed for (so it isn't started afresh only for being old).
      busy: () => !!(this.turnId || this.turnStarting || this.pending.size || this.queue.length || this.reopening),
    };
    this.srv.listeners.add(this.listener);
  }
  kept() { return !!(this.srv && this.srv.proc && this.srv.proc.kept && this.state !== 'ended'); }
  // Safe to hand over: its thread is open and no turn is mid-start (their answers can't follow it).
  handoverable() { return this.kept() && this.state !== 'starting' && !this.turnStarting && !!this.sessionId && !!this.srv.initialized; }
  // After a restart: its saved state, on the app-server the keeper kept (see CodexServer.adopt).
  // Only a chat past starting is handed over, so its thread is going (a copy from before 6.6 doesn't
  // say so, and without it nothing queued would be sent).
  restoreFrom(snap) { super.restoreFrom(snap, null); this.threadReady = true; this.listen(); }

  start() {
    this.listen();
    const common = this.threadParams();
    // The model list: asked again a few times if Codex wasn't ready to say (still starting, say).
    const ask = (n = 0) => this.codex.models().then(list => { if (!list.length) throw new Error('none'); this.models = list; this.emitModel(); })
      .catch(() => { if (n < 3 && this.state !== 'ended') setTimeout(() => ask(n + 1), [3000, 10000, 30000][n]).unref?.(); });
    ask();
    const go = !this.sessionId ? this.srv.request('thread/start', common, 60000)
      : this.fork ? this.srv.request('thread/fork', { threadId: this.sessionId, ...common, excludeTurns: true }, 60000)
      : this.srv.request('thread/resume', { threadId: this.sessionId, ...common, excludeTurns: true }, 60000);
    this.opened(go);
  }

  // What its thread is opened with (started, copied, or opened again after a restart).
  threadParams() {
    const m = modeOf(this.permissionMode);
    const common = { cwd: this.cwd, approvalPolicy: m.approval, sandbox: m.sandbox, ...(this.model ? { model: this.model } : {}) };
    if (this.companion && !this.sessionId) common.developerInstructions = COMPANION_NOTE;
    // Latitude's repo on Windows: what differs there (lib/winrepo.js).
    const winNote = !this.companion && require('./winrepo').noteFor(this.cwd);
    // Its subagents: the Codex ones as agent roles, and what Codex is told about them (lib/subagents.js).
    let extra = null;
    if (!this.companion && this.codex && typeof this.codex.threadExtras === 'function') { try { extra = this.codex.threadExtras(); } catch (err) { this.log?.(`Codex chat: no subagents (${err.message})`); } }
    const notes = [winNote, extra && extra.note].filter(Boolean);
    if (notes.length) common.developerInstructions = notes.join('\n\n');
    if (extra && extra.config && Object.keys(extra.config).length) common.config = extra.config;
    // The built-in browser's tools for this chat (lib/browser.js prepare): an MCP server in the thread's config.
    if (this.threadConfig && Object.keys(this.threadConfig).length) common.config = { ...(common.config || {}), ...this.threadConfig };
    return common;
  }

  opened(go) {
    go.then(r => {
      const t = r.thread;
      if (this.state === 'ended') { this.srv.request('thread/unsubscribe', { threadId: t.id }, 5000).catch(() => {}); return; }
      const changed = t.id !== this.sessionId;
      this.sessionId = t.id;
      this.threadReady = true;
      this.resolvedModel = r.model || t.model || null;
      if (!this.model) this.model = this.resolvedModel;
      if (!this.effort && EFFORTS.includes(r.reasoningEffort)) this.effort = r.reasoningEffort;
      if (t.name) this.title = t.name;
      this.emit({ kind: 'init', sessionId: t.id, model: this.resolvedModel, permissionMode: this.permissionMode });
      this.emitModel();
      if (changed) this.onSession(this);
      this.setState(this.queue.length ? 'busy' : 'ready');
      this.flush();
    }).catch(err => {
      this.emit(notice('warning', `Couldn’t start Codex: ${err.message}${err.missing ? ' Install it from Setup.' : ''}`));
      this.end(null);
    });
  }

  // Its app-server went: it crashed, or it stopped answering (or its connection broke) and was started
  // afresh (CodexServer.restart). A chat whose conversation is open carries on, on the new one: it opens
  // its thread again, shows what it missed of the reply it was in (Codex may well have finished it: only
  // the news was lost), or says it was cut off, and then sends what you wrote meanwhile, oldest first.
  // One being stopped, or that never got its conversation going, or whose app-server keeps going (three
  // times in five minutes), stops, as before.
  serverDied(err) {
    if (this.state === 'ended') return;
    const now = Date.now();
    this.revivals = (this.revivals || []).filter(t => now - t < 5 * 60e3);
    // Stopped on purpose (its settings changed, its account went), being stopped, never got going, or its
    // app-server keeps going (three times in five minutes): it stops, as before, giving back what it held.
    if (err.stopped || this.stopping || !this.sessionId || (!this.threadReady && !this.reopening) || this.revivals.length >= 3) { this.endLosing(err.message); return; }
    this.revivals.push(now);
    const gen = ++this.revival;
    const turn = this.turnId, wasBusy = !!(turn || this.turnStarting || this.queue.length || this.uncertain.length);
    this.threadReady = false; this.reopening = true; this.stopOnceStarted = false; this.stopUnanswered = null;
    // Its questions to you went with the old app-server: an answer couldn't reach Codex now.
    for (const id of [...this.pending.keys()]) this.emit({ kind: 'permission_cancel', requestId: id });
    this.pending.clear();
    if (wasBusy) this.emit(notice('warning', `${err.restarted ? err.message : `Codex stopped (${one(err.message, 200)}).`} Session Switcher started it again. Your chat and its history are as they were.`));
    this.setState('starting');
    // On whichever app-server its account has now (the same one, started afresh, unless its settings changed).
    if (this.srv && this.listener) this.srv.listeners.delete(this.listener);
    this.listen();
    const current = () => gen === this.revival && this.state !== 'ended' && !this.stopping;
    this.srv.request('thread/resume', { threadId: this.sessionId, ...this.threadParams(), excludeTurns: true }, 60000)
      .then(async () => {
        if (!current()) return;
        this.threadReady = true;
        if (turn && this.turnId === turn) await this.catchUp(turn);
        if (!current()) return;
        await this.settleUncertain();
        if (!current()) return;
        this.reopening = false;
        this.setState(this.pending.size ? 'waiting' : this.turnId || this.turnStarting || this.queue.length ? 'busy' : 'ready');
        this.flush();
      })
      .catch(e => {
        if (!current()) return;
        this.reopening = false;
        this.emit(notice('warning', `Couldn’t open this chat again in Codex: ${e.message}`));
        this.endLosing(e.message);
      });
  }
  // Ends it, giving back what you'd written that hadn't reached Codex (to send again).
  endLosing(why) {
    for (const input of this.queue.splice(0)) this.recoverInput(input, 'Codex stopped before this message reached it.');
    for (const u of this.uncertain.splice(0)) this.recoverInput(u.input, 'Codex stopped just as this was being sent, so it may not have reached it.');
    this.stderr = why; this.end(1);
  }
  // Its last few replies as Codex recorded them, in fewer at a time if they're too big to read at once (a
  // chat full of pictures); null if they can't be read.
  async readTurns() {
    for (const page of [{ limit: 3, itemsView: 'full' }, { limit: 1, itemsView: 'full' }, { limit: 1, itemsView: 'summary' }]) {
      try { const r = await this.srv.request('thread/turns/list', { threadId: this.sessionId, ...page, sortDirection: 'desc' }, 45000); return (r && r.data) || []; } catch (err) { if (!err.tooBig) { this.log?.(`Codex chat: couldn’t read back its replies (${err.message})`); return null; } }
    }
    return null;
  }
  // The reply it was in when its app-server went, read back from Codex: what's left of it shown (a step's
  // result, the final words), and the reply closed as Codex recorded it. A step it was still in is shown
  // as stopped, not as done: whether it finished isn't known. (Codex records a reply whose app-server went
  // as interrupted.) If it can't be read back, it's closed, saying so.
  async catchUp(turn, known = null) {
    const turns = known ? [known] : await this.readTurns();
    if (this.state === 'ended' || this.turnId !== turn) return;
    const t = turns ? turns.find(x => x && x.id === turn) || null : null;
    for (const item of (t && t.items) || []) {
      if (!item || item.type === 'userMessage' || item.type === 'contextCompaction' || item.type === 'reasoning' || this.doneItems.has(item.id)) continue;
      if (item.type === 'agentMessage') {
        const text = String(item.text || '').trim();
        if (!text || this.doneTexts.has(text)) continue;
        // Words that were coming in when it stopped: finished in the same place.
        const was = [...this.streamed].find(([, s]) => s.trim() && text.startsWith(s.trim().slice(0, 400)));
        this.itemCompleted(was ? { ...item, id: was[0] } : item);
        continue;
      }
      if (['completed', 'failed', 'declined'].includes(item.status) || !this.items.has(item.id)) { this.itemCompleted(item); continue; }
      this.cutOff(item.id);
    }
    // Steps shown as under way that the record doesn't finish (or couldn't be read): stopped.
    for (const [id, it] of this.items) if (it && it._started && !this.doneItems.has(id)) this.cutOff(id);
    const finished = t && ['completed', 'failed', 'interrupted'].includes(t.status);
    if (!turns) this.emit(notice('info', 'Codex’s record of that reply couldn’t be read back, so this may not show all of it. Open the chat again later to see its history.'));
    else if (!finished) this.emit(notice('info', 'That reply was cut off when Codex was started again. Send it again to carry on.'));
    this.onNotify('turn/completed', { threadId: this.sessionId, turn: { id: turn, status: finished ? t.status : 'interrupted', error: (t && t.error) || null } });
  }
  cutOff(id) {
    this.doneItems.add(id);
    this.emit({ kind: 'tool_result', toolUseId: id, result: { text: 'Stopped when Codex was started again: whether it finished isn’t known.', isError: true, images: [] } });
    this.items.set(id, { id, status: 'interrupted' });
  }
  // What it was sending when its app-server went (a new reply, or words into the one under way): Codex may
  // have had it, with only its answer lost. If Codex's record has a reply begun since, that's the one: it's
  // shown, and nothing is sent again (it could do the same work twice). Otherwise it comes back to you as
  // not sent, to send again yourself.
  async settleUncertain() {
    const list = this.uncertain.splice(0);
    if (!list.length) return;
    const since = Math.min(...list.map(u => u.at)) - 5000;
    const turns = await this.readTurns();
    if (this.state === 'ended') return;
    const fresh = (turns || []).find(t => t && t.id && !this.completedTurns.has(t.id) && (Number(t.startedAt) || 0) * 1000 >= since);
    if (fresh) {
      for (const u of list) { this.queuedRecovery.delete(u.input); }
      if (!this.turnId) { this.beginTurn(fresh.id); await this.catchUp(fresh.id, fresh); }
      return;
    }
    for (const u of list) this.recoverInput(u.input, 'Codex stopped just as this was being sent, so it may not have reached it. Send it again if no reply to it shows.');
  }

  end(code) {
    if (this.state === 'ended') return;
    if (this.srv && this.listener) this.srv.listeners.delete(this.listener);
    this.items.clear(); this.itemMids.clear();
    super.end(code);
    for (const f of this.uploads) fs.unlink(f, () => {});
  }

  write() { throw Object.assign(new Error('This chat has stopped. Start it again to keep going.'), { status: 409 }); }
  request() { return Promise.reject(new Error('Not supported for Codex chats.')); }
  refreshContext() { /* Codex tells us as it goes (thread/tokenUsage/updated) */ }
  async compact() {
    if (this.state !== 'ready') throw Object.assign(new Error('Wait for the reply to finish, then summarize.'), { status: 409 });
    await this.srv.request('thread/compact/start', { threadId: this.sessionId }, 30000);
    this.emit({ kind: 'status', status: 'compacting', text: 'Codex is summarizing the conversation…' });
  }

  resetSeg() { this.seg = null; this.segHasText = false; this.segTextItem = null; }
  beginTurn(id) {
    if (this.turnId === id) return;
    this.turnId = id; this.segN = 0; this.resetSeg(); this.itemMids.clear(); this.doneItems.clear(); this.doneTexts.clear(); this.streamed.clear();
    this.stopUnanswered = null;
  }
  acceptUsers(users, turnId, start = false) {
    if (!turnId) return;
    for (const event of users || []) {
      if (!event || event.turnId) continue;
      // The prompt is shown before Codex acknowledges it. Give that same event its
      // accepted turn, so history and replay can join it without guessing from time.
      event.turnId = turnId;
      // Queued sends become the first provider userMessage together. Steers have no
      // equivalent batch identity: matching their words could hide a repeated request.
      if (start) event.userBatch = `${turnId}:start`;
      if (this.replaySizes.has(event)) this.replaySize(event);
      if (this.state !== 'ended') this.emit({ kind: 'user_turn', userSeq: event.seq, turnId, ...(event.userBatch ? { userBatch: event.userBatch } : {}) });
    }
    this.trimReplay();
  }
  newSeg(itemId) { this.segN++; this.seg = segmentId(this.turnId, itemId, this.segN); this.segHasText = false; this.segTextItem = null; }
  textSeg(itemId) {
    if (!this.seg) this.newSeg(itemId);
    if (this.segTextItem === itemId) return;
    if (this.segHasText || this.segTextItem) this.newSeg(itemId);
    this.segTextItem = itemId;
  }
  itemMid(item) {
    const known = item.id && this.itemMids.get(item.id);
    if (known) return known;
    if (item.type === 'agentMessage') this.textSeg(item.id);
    else if (!this.seg) this.newSeg(item.id);
    if (item.id) this.itemMids.set(item.id, this.seg);
    return this.seg;
  }

  onNotify(method, p) {
    switch (method) {
      case 'turn/started':
        if (this.completedTurns.has(p.turn.id)) break;
        this.acceptUsers(this.startingUsers, p.turn.id, true);
        this.beginTurn(p.turn.id); this.setState(this.pending.size ? 'waiting' : 'busy'); break;
      case 'item/started': this.itemStarted(p.item); break;
      case 'item/agentMessage/delta':
        if (p.itemId) { const so = this.streamed.get(p.itemId) || ''; if (so.length < 4000) this.streamed.set(p.itemId, so + (p.delta || '')); }
        this.emit({ kind: 'delta', turnId: this.turnId, itemId: p.itemId, mid: this.itemMid({ type: 'agentMessage', id: p.itemId }), text: p.delta || '' }); break;
      case 'item/reasoning/summaryTextDelta': case 'item/reasoning/textDelta': this.emit({ kind: 'delta', turnId: this.turnId, itemId: p.itemId, mid: this.itemMid({ type: 'reasoning', id: p.itemId }), text: '', thinking: true }); break;
      case 'item/completed': this.itemCompleted(p.item); break;
      case 'item/commandExecution/outputDelta': {
        const now = Date.now();
        if (now - this.lastProgress < 1000) break;
        this.lastProgress = now;
        const it = this.items.get(p.itemId);
        this.emit({ kind: 'tool_progress', toolUseId: p.itemId, name: 'Command', seconds: it && it._started ? Math.round((now - it._started) / 1000) : 0 });
        break;
      }
      case 'turn/plan/updated': this.emit({ kind: 'plan', steps: (p.plan || []).map(s => ({ content: one(s.step, 200), status: s.status === 'inProgress' ? 'in_progress' : s.status })) }); break;
      case 'turn/completed': {
        const t = p.turn || {};
        if (t.id && this.completedTurns.has(t.id)) break;
        if (t.id && this.turnId && t.id !== this.turnId) break;
        if (t.id) {
          this.completedTurns.add(t.id);
          if (this.completedTurns.size > 32) this.completedTurns.delete(this.completedTurns.values().next().value);
        }
        this.turnId = null;
        this.items.clear();
        this.itemMids.clear();
        this.doneItems.clear(); this.doneTexts.clear(); this.streamed.clear(); this.stopUnanswered = null;
        this.emit({ kind: 'result', ok: t.status === 'completed', errors: t.error ? [t.error.message] : [], text: '', interrupted: t.status === 'interrupted' });
        this.afterTurn();
        this.setState(this.pending.size ? 'waiting' : this.queue.length ? 'busy' : 'ready');
        this.flush();
        break;
      }
      case 'error': {
        const e = p.error || {};
        if (p.willRetry) this.emit({ kind: 'status', text: `Reconnecting to Codex… ${one(e.message || '', 60)}` });
        // Out of usage: the same limit card as Claude's (hand it over, or carry on when it's back).
        else if (e.codexErrorInfo === 'usageLimitExceeded' || /usage limit|rate limit/i.test(e.message || '')) this.emit({ kind: 'limit', which: null, resetsAt: this.limitResetsAt(), text: e.message || '' });
        else this.emit(notice('warning', (e.message && (e.message + (e.additionalDetails ? `\n${e.additionalDetails}` : ''))) || 'Codex hit an error.'));
        break;
      }
      case 'warning': if (p.message || p.summary) this.emit(notice('info', p.message || p.summary)); break;
      case 'thread/name/updated': if (p.threadName) { this.title = p.threadName; this.onChange(this); } break;
      case 'thread/compacted': this.emit(notice('info', 'Codex summarized the conversation to save space.')); break;
      case 'thread/tokenUsage/updated': {
        // How full the context window is: the last request's tokens (its reasoning isn't kept).
        const u = p.tokenUsage || {}, last = u.last || {}, max = Number(u.modelContextWindow) || 0;
        // What it used since the last update (new input and output; cached input costs a fraction).
        const tot = u.total || {}, sum = (Number(tot.inputTokens) || 0) - (Number(tot.cachedInputTokens) || 0) + (Number(tot.outputTokens) || 0);
        if (this.spentTotal !== undefined && sum > this.spentTotal) this.spend(sum - this.spentTotal);
        this.spentTotal = sum;
        if (!max) break;
        const used = Math.max(0, (Number(last.totalTokens) || 0) - (Number(last.reasoningOutputTokens) || 0));
        this.setContext({ used, max, percent: Math.min(100, Math.round((used / max) * 100)), autoAt: null, parts: [] });
        break;
      }
      case 'serverRequest/resolved': {
        const id = String(p.requestId);
        if (this.pending.delete(id)) { this.emit({ kind: 'permission_cancel', requestId: id }); this.setState(this.pending.size ? 'waiting' : this.turnId ? 'busy' : 'ready'); }
        break;
      }
      case 'thread/closed': if (!this.stopping) this.end(null); break;
      default: break;
    }
  }

  itemStarted(item) {
    if (!item) return;
    if (item.type === 'userMessage' || item.type === 'contextCompaction') { this.resetSeg(); return; } // user was shown when sent
    const mid = this.itemMid(item), identity = { mid, turnId: this.turnId, itemId: item.id };
    if (item.type === 'agentMessage') { this.emit({ kind: 'stream_start', ...identity }); return; }
    if (item.type === 'reasoning') { this.emit({ kind: 'delta', ...identity, text: '', thinking: true }); return; }
    if (item.type === 'imageGeneration') { this.items.set(item.id, item); this.emit({ kind: 'assistant', ...identity, blocks: [{ type: 'image', id: item.id, status: 'generating', prompt: item.revisedPrompt ? one(item.revisedPrompt, 600) : null }] }); return; }
    const b = toolBlock(item);
    if (!b) return;
    item._started = Date.now();
    this.items.set(item.id, item);
    this.emit({ kind: 'assistant', ...identity, blocks: [b] });
    this.emit({ kind: 'tool_start', name: b.name, toolUseId: item.id });
  }

  itemCompleted(item) {
    if (!item || item.type === 'userMessage' || item.type === 'contextCompaction') return;
    if (item.id) this.doneItems.add(item.id);
    const mid = this.itemMid(item), identity = { mid, turnId: this.turnId, itemId: item.id };
    if (item.type === 'agentMessage') {
      const blocks = blocksOf(item);
      if (item.text && String(item.text).trim()) this.doneTexts.add(String(item.text).trim());
      if (blocks.length) this.emit({ kind: 'assistant', ...identity, blocks });
      if (mid === this.seg) this.segHasText = true;
      return;
    }
    if (item.type === 'reasoning' || item.type === 'plan' || item.type === 'imageGeneration') {
      const blocks = blocksOf(item);
      if (blocks.length) this.emit({ kind: 'assistant', ...identity, blocks });
      if (this.items.has(item.id)) this.items.set(item.id, { id: item.id, type: item.type, status: item.status });
      return;
    }
    const r = resultOf(item);
    if (!r) return;
    if (this.items.has(item.id)) this.emit({ kind: 'tool_result', toolUseId: item.id, result: r });
    else { const blocks = blocksOf(item); if (blocks.length) this.emit({ kind: 'assistant', ...identity, blocks }); }
    // Active items keep their inputs for approval cards. Once finished, only their identity is
    // needed to recognise later notifications: raw outputs/diffs can be hundreds of MB in a long
    // turn, while the replay already has the bounded result shown to the user.
    this.items.set(item.id, { id: item.id, type: item.type, status: item.status });
  }

  onRequest(msg) {
    const p = msg.params || {};
    const id = String(msg.id);
    let event;
    switch (msg.method) {
      case 'item/commandExecution/requestApproval': {
        const cmd = shortCmd(p.command || (this.items.get(p.itemId) || {}).command || '');
        event = { kind: 'permission', requestId: id, toolName: 'Bash', toolUseId: p.itemId || null, title: p.networkApprovalContext ? 'Network access' : null, description: null, reason: p.reason ? stripAnsi(p.reason) : null, blockedPath: null, view: { summary: one(cmd, 220), detail: clip(cmd, LIMITS.toolDetail), detailKind: 'command' }, canAlways: true, alwaysScope: 'this same command for the rest of this chat', defaultToNo: false, questions: null };
        break;
      }
      case 'item/fileChange/requestApproval': {
        const changes = ((this.items.get(p.itemId) || {}).changes) || [];
        event = { kind: 'permission', requestId: id, toolName: 'Edit', toolUseId: p.itemId || null, title: null, description: null, reason: p.reason || (p.grantRoot ? `It wants to write inside ${p.grantRoot}.` : null), blockedPath: null, view: { summary: one(changes.map(c => c.path).join(', '), 220), detail: clip(changes.map(c => `${c.path}\n${c.diff || ''}`).join('\n\n'), 6000), detailKind: 'text' }, canAlways: true, alwaysScope: p.grantRoot ? `writing inside ${p.grantRoot} for the rest of this chat` : 'changes to these files for the rest of this chat', defaultToNo: false, questions: null };
        break;
      }
      case 'item/tool/requestUserInput':
        event = { kind: 'permission', requestId: id, toolName: 'AskUserQuestion', toolUseId: p.itemId || null, view: {}, canAlways: false, defaultToNo: false,
          questions: (p.questions || []).map(q => ({ id: q.id, header: q.header || '', question: q.question || '', multiSelect: false, options: (q.options || []).map(o => ({ label: o.label, description: o.description || '' })) })) };
        break;
      case 'mcpServer/elicitation/request': {
        // Codex asking before an MCP tool call. A Latitude read goes ahead by itself (lib/mcpsafe.js; Setup → Codex);
        // anything else gets the usual card. Other elicitations (a server's own forms) aren't something to answer here.
        const call = require('./mcpsafe').codexCall(p);
        if (!call) { this.srv.respondError(msg.id, 'Session Switcher can’t answer an MCP server’s own questions yet.'); return; }
        const safe = require('./mcpsafe');
        // The app's own browser is this chat's own tabs: its tools never ask.
        if (p.serverName === 'app-browser') { this.srv.respond(msg.id, { action: 'accept', content: {} }); return; }
        if (safe.autoAllow(this.cfg, 'codex') && safe.classify(call.toolName, call.input).read) {
          this.srv.respond(msg.id, { action: 'accept', content: {} });
          this.log?.(`Codex chat ${this.key}: let a Latitude read through (${String(call.input.category)}/${String(call.input.tool)})`);
          return;
        }
        const what = call.input && call.input.category ? `${call.input.category} · ${call.input.tool}` : String((p._meta || {}).tool_name || 'a tool');
        event = { kind: 'permission', requestId: id, toolName: call.toolName, toolUseId: null, title: `${p.serverName || 'An MCP server'}: ${what}`, description: null, reason: p.message ? stripAnsi(String(p.message)) : null, blockedPath: null,
          view: { summary: `${p.serverName || 'MCP'} · ${what}`, detail: clip(JSON.stringify(call.input, null, 2), 4000) }, canAlways: false, defaultToNo: false, questions: null };
        break;
      }
      case 'item/permissions/requestApproval':
        event = { kind: 'permission', requestId: id, toolName: 'Permissions', toolUseId: p.itemId || null, title: 'More access', description: null, reason: p.reason || null, blockedPath: null, view: { summary: 'more access', detail: clip(JSON.stringify(p.permissions || {}, null, 2), 4000), detailKind: 'json' }, canAlways: true, alwaysScope: 'this access for the rest of this chat', defaultToNo: false, questions: null };
        break;
      default:
        this.srv.respondError(msg.id, `Session Switcher can’t answer “${msg.method}” yet.`);
        return;
    }
    this.pending.set(id, { method: msg.method, rawId: msg.id, params: p, event });
    this.emit(event);
    this.setState('waiting');
  }

  answer(requestId, { decision, message, answers }) {
    const p = waitingRequest(this.pending, requestId);
    let result;
    switch (p.method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval':
        result = { decision: decision === 'deny' ? 'decline' : decision === 'always' ? 'acceptForSession' : 'accept' };
        break;
      case 'item/tool/requestUserInput': {
        const out = {};
        for (const q of p.event.questions) {
          const a = answers && answers[q.question];
          out[q.id] = { answers: decision === 'deny' || !a ? [] : String(a).split(', ').filter(Boolean) };
        }
        result = { answers: out };
        break;
      }
      case 'mcpServer/elicitation/request':
        result = { action: decision === 'deny' ? 'decline' : 'accept', ...(decision === 'deny' ? {} : { content: {} }) };
        break;
      case 'item/permissions/requestApproval':
        result = decision === 'deny' ? { permissions: {}, scope: 'turn' } : { permissions: { ...(p.params.permissions && p.params.permissions.network ? { network: p.params.permissions.network } : {}), ...(p.params.permissions && p.params.permissions.fileSystem ? { fileSystem: p.params.permissions.fileSystem } : {}) }, scope: decision === 'always' ? 'session' : 'turn' };
        break;
      default: result = {};
    }
    this.srv.respond(p.rawId, result);
    this.pending.delete(requestId);
    this.emit({ kind: 'permission_done', requestId, decision });
    this.setState(this.pending.size ? 'waiting' : 'busy');
    if (decision === 'deny' && message) Promise.resolve(this.steer(message)).catch(err => this.emit(notice('warning', `Your steering message was not sent: ${err.message}`)));
  }

  // Adds a message to the turn that's running (used for "tell Codex what to do instead").
  steer(text, images = []) {
    return this.send(text, images, { steer: true });
  }

  send(text, images = [], { relay = false, onUnsent = null, steer = false } = {}) {
    if (this.state === 'ended') throw Object.assign(new Error('This chat has stopped. Start it again to keep going.'), { status: 409 });
    const input = [];
    if (text) input.push({ type: 'text', text, text_elements: [] });
    for (const img of images) {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[img.mediaType] || 'png';
      const dir = path.join(os.tmpdir(), 'claude-switcher');
      fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, `codex-${crypto.randomBytes(6).toString('hex')}.${ext}`);
      fs.writeFileSync(f, Buffer.from(img.data, 'base64'));
      this.uploads.push(f);
      input.push({ type: 'localImage', path: f });
    }
    const event = { kind: 'user', text: clip(text, LIMITS.text), images: images.map(i => ({ src: `data:${i.mediaType};base64,${i.data}` })), at: new Date().toISOString(), local: true, ...(relay ? { relay: true } : {}) };
    this.emit(event);
    this.queuedRecovery.set(input, { text: ownText(text), images, onUnsent, event });
    if (steer && this.turnId) {
      // Into the running turn. If Codex won't take it there, it waits for the next turn instead, or
      // comes back to the box if the chat stopped meanwhile.
      const interruptedAt = this.interruptedAt, turnId = this.turnId;
      return this.srv.request('turn/steer', { threadId: this.sessionId, input, expectedTurnId: turnId }).then(() => this.acceptUsers([event], turnId)).catch(() => {
        if (this.interruptedAt !== interruptedAt || this.stopping || this.state === 'ended') { this.recoverInput(input, 'Codex could not take this message before it stopped.'); return; }
        // Its app-server went before it answered: Codex may have had it, inside the reply being caught up.
        if (this.reopening) { this.recoverInput(input, 'Codex stopped just as this was being sent, so it may not have reached it. Send it again if no reply to it shows.'); return; }
        this.noteQueuedSnapshot(); this.queue.push(input); this.flush();
      });
    }
    if (this.turnId || this.turnStarting || this.snap.finishing || this.snap.queuePreparing) this.noteQueuedSnapshot();
    this.queue.push(input);
    if (this.state !== 'waiting') this.setState('busy');
    this.flush();
  }

  flush() {
    // Not until its conversation has answered: a copy's id is the original's until then, so a message
    // sent sooner would go to the original (and sending has already moved it on from "starting").
    // Nor while it opens its conversation again on a fresh app-server (serverDied): a new turn then would look like
    // the one a message sent as the old one went had started, and that message would be lost instead of given back.
    if (this.turnId || this.turnStarting || !this.queue.length || !this.threadReady || this.reopening || this.state === 'ended') return;
    if (this.waitForSnapshot(() => this.flush())) return;
    if (this.waitForQueuedSnapshot && this.waitForQueuedSnapshot(() => this.flush())) return;
    const batches = this.queue.splice(0), input = batches.flat();
    const users = batches.map(batch => this.queuedRecovery?.get(batch)?.event).filter(Boolean);
    this.startingUsers = users;
    const sentAt = Date.now();
    const m = modeOf(this.permissionMode);
    this.turnStarting = true;
    this.turnMode = m.value;   // (what this reply runs with until it ends: setMode)
    this.srv.request('turn/start', { threadId: this.sessionId, input, approvalPolicy: m.approval, sandboxPolicy: sandboxPolicy(m), ...(this.model ? { model: this.model } : {}), ...(this.effort ? { effort: this.effort } : {}), ...(this.fast ? { serviceTier: 'priority' } : {}) }, 60000)
      .then(r => {
        this.turnStarting = false;
        if (this.startingUsers === users) this.startingUsers = null;
        this.acceptUsers(users, r && r.turn && r.turn.id, true);
        if (this.state === 'ended') {
          const id = r && r.turn && r.turn.id;
          if (id) this.srv.request('turn/interrupt', { threadId: this.sessionId, turnId: id }, 5000).catch(() => {});
          return;
        }
        // A response and a complete short reply can arrive in the same stdout chunk. The
        // notification runs before this promise callback, so never revive its finished turn.
        if (r && r.turn && !this.completedTurns.has(r.turn.id) && !this.turnId) this.beginTurn(r.turn.id);
        // You pressed Stop while it was starting: now there's something to stop.
        if (this.stopOnceStarted) { this.stopOnceStarted = false; if (this.turnId) this.interrupt().catch(() => {}); }
        this.flush();
      })
      .catch(err => {
        this.turnStarting = false; this.stopOnceStarted = false;
        if (this.startingUsers === users) this.startingUsers = null;
        if (this.state === 'ended') return;
        // Its app-server went before it answered: Codex may have had it (see settleUncertain). (If its reply
        // had begun, it's being caught up already.)
        if (this.reopening) { if (!this.turnId) for (const b of batches) this.uncertain.push({ input: b, at: sentAt }); return; }
        this.clearPendingSnapshot(); // turn/start failed: no model work belongs to this baseline
        this.emit(notice('warning', `Codex couldn’t start that: ${err.message}`));
        this.emit({ kind: 'result', ok: false, errors: [], text: '' });
        this.setState(this.queue.length ? 'busy' : 'ready');
        this.flush();   // what you sent meanwhile still goes
      });
  }

  recoverInput(input, reason) {
    const pending = this.queuedRecovery && this.queuedRecovery.get(input);
    if (!pending) return;
    this.queuedRecovery.delete(input);
    if (pending.onUnsent) pending.onUnsent(reason);
    else this.emit({ kind: 'unsent', text: pending.text, images: pending.images, reason, request: { to: this.parentKey ? 'other' : 'me', kind: 'codex' } });
  }
  async interrupt() {
    this.interruptedAt = Date.now();
    const queued = this.queue.splice(0);
    for (const input of queued) if (this.recoverInput) this.recoverInput(input, 'You stopped Codex before this message reached it.');
    if (!this.turnId) {
      if (this.turnStarting) this.stopOnceStarted = true;
      else if (queued.length) {
        this.clearPendingSnapshot();
        this.setState(this.threadReady ? 'ready' : 'starting');
        this.emit({ kind: 'result', ok: false, interrupted: true, cancelled: true, errors: [], text: '' });
      }
      return {};
    }
    // Codex not taking the Stop (stuck, or not answering at all): the chat offers to start Codex afresh,
    // and a second Stop does it. (It may already be doing so, if it isn't answering anything.)
    // (Being opened again on a new app-server: the reply it was in went with the old one, and is closed as soon as it's caught up.)
    if (this.reopening) return {};
    const turn = this.turnId, earlier = this.stopUnanswered;
    if (earlier && earlier.turn === turn && Date.now() - earlier.at < 5 * 60e3 && this.srv.restart) {
      this.stopUnanswered = null;
      if (this.srv.restart('You stopped Codex and it didn’t answer', { unlessRecent: true })) return {};
    }
    try {
      const r = await this.srv.request('turn/interrupt', { threadId: this.sessionId, turnId: turn }, this.stopWaitMs || 15000);
      this.stopUnanswered = null;
      this.emit(notice('info', 'You stopped Codex.'));
      return r;
    } catch (err) {
      if (!err.timedOut || this.state === 'ended') throw err;
      if (this.turnId !== turn) return {};   // that reply has ended meanwhile
      this.stopUnanswered = { at: Date.now(), turn };
      this.emit(notice('warning', `${err.message} Restart Codex to stop it (or press Stop again). Your chats and their history are kept, but any Codex chat at work right now stops too.`, { action: 'restart-codex' }));
      return {};
    }
  }

  // A reply takes its approval policy and sandbox when it starts (turn/start), so a change reaches the next one. Says
  // which: { later: true } when the reply under way started with Full access and this takes it away (it keeps it
  // until it ends, and the chat says so; Stop ends it now).
  async setMode(mode) {
    if (!MODES.some(m => m.value === mode)) throw Object.assign(new Error('Unknown mode.'), { status: 400 });
    this.permissionMode = mode;
    this.emit({ kind: 'status', permissionMode: mode });
    const later = !!(this.turnId || this.turnStarting) && this.turnMode === 'full' && mode !== 'full';
    if (later) this.emit(notice('info', 'This reply started with Full access and keeps it until it ends. Press Stop to end it now. The new setting applies from your next message.'));
    return { later };
  }

  // Codex takes the model and effort with each turn, so a switch applies from the next message.
  effortsFor() {
    const m = (this.models || []).find(x => x.value === this.model) || (this.models || []).find(x => x.isDefault);
    return m && m.efforts.length ? m.efforts : EFFORTS.slice(1, 4);
  }
  async setModel(model) {
    if (!MODEL_RE.test(String(model || ''))) throw Object.assign(new Error('Unknown model.'), { status: 400 });
    const m = (this.models || []).find(x => x.value === model);
    if (this.models && this.models.length && !m) throw Object.assign(new Error('Codex doesn’t offer that model.'), { status: 400 });
    this.model = model; this.resolvedModel = model;
    if (m && this.effort && !m.efforts.includes(this.effort)) this.effort = m.defaultEffort || null;
    this.emitModel();
  }
  async setEffort(effort) {
    if (!EFFORTS.includes(effort)) throw Object.assign(new Error('Unknown effort level.'), { status: 400 });
    this.effort = effort;
    this.emitModel();
  }
  setFast(on) { this.fast = !!on; this.emitModel(); }

  stop() {
    if (this.state === 'ended') return this.exited;
    this.stopping = true;
    for (const input of this.queue.splice(0)) if (this.recoverInput) this.recoverInput(input, 'Codex stopped before this message reached it.');
    const srvUp = !!(this.srv && this.srv.proc && this.srv.initialized);
    if (srvUp && this.turnId) this.srv.request('turn/interrupt', { threadId: this.sessionId, turnId: this.turnId }, 5000).catch(() => {});
    if (srvUp && this.sessionId) this.srv.request('thread/unsubscribe', { threadId: this.sessionId }, 5000).catch(() => {});
    this.end(null);
    return this.exited;
  }
}

// ---------- the Codex manager ----------

// One per Codex account. The main one (ACCOUNT) uses the Codex home from Setup (~/.codex by
// default); extra ones ({ id, name, home, kind }) use their own home (see codexhomes.js).
// threadExtras(): what every Codex chat's thread also gets: { config, note } (its subagents, lib/subagents.js).
function createCodex({ getConfig, log = () => {}, onChange = () => {}, usage, chats, account = ACCOUNT, threadExtras = () => null }) {
  const acct = { ...ACCOUNT, ...account };
  const isOllama = acct.kind === 'ollama';
  let server = null, serverSig = '';
  const state = { checked: false, installed: null, signedIn: false, authMode: null, email: null, plan: null, planType: null, error: null, at: 0, signingIn: false };
  let threads = { at: 0, list: [], error: null };
  let listing = null;

  const enabled = () => (getConfig().codex || {}).enabled !== false;
  const changed = () => { try { onChange(); } catch { /* ignore */ } };
  const listener = {
    onNotify(method, p) {
      if (method === 'account/rateLimits/updated' && p.rateLimits) setUsage(p.rateLimits, null, true);
      else if (method === 'account/login/completed') {
        state.signingIn = false; pendingLogin = null;
        state.error = p.success ? null : (p.error || 'Sign-in didn’t finish.');
        refreshAccount().then(() => refreshUsage()).catch(() => {});
        changed();
      } else if (method === 'account/updated') refreshAccount().catch(() => {});
      else if (method === 'thread/started' || method === 'thread/name/updated' || method === 'turn/completed') threads.at = 0;
    },
    onDied(err) { if (!state.error && err && !err.restarted && err.message !== 'Codex stopped.') state.error = err.message; },
  };
  // An app-server the keeper holds carries on over the app's restarts. One more than a day old is started
  // afresh the next time nothing is using it (one held for days once stopped answering). Its chats open
  // their conversations again on the new one, without a word if they weren't doing anything.
  const AGE_LIMIT = 24 * 3600e3;
  const ageCheck = setInterval(() => {
    const s = server;
    if (!s || !s.proc || !s.startedAt || Date.now() - s.startedAt < AGE_LIMIT || s.waiting.size || s.probing || state.signingIn || pendingLogin) return;
    if ([...s.listeners].some(l => l !== listener && (!l.busy || l.busy()))) return;
    s.restart('Codex had been running for over a day');
  }, 10 * 60e3);
  if (ageCheck.unref) ageCheck.unref();

  // The config this account's Codex runs with: the shared settings, with its own home.
  function acctConfig() {
    const cfg = getConfig();
    return acct.home ? { ...cfg, codex: { ...(cfg.codex || {}), home: acct.home } } : cfg;
  }
  function srv() {
    const cfg = acctConfig();
    const sig = JSON.stringify({ c: cfg.codex || {}, e: cfg.prefs.cleanEnv });
    if (server && sig !== serverSig) { server.stop(); server = null; }
    if (!server) {
      if (acct.home) {
        const r = homes.ensureHome(acct, (getConfig().codex || {}).home || homes.MAIN_HOME());
        state.links = r;
        if (r.done.length) log(`${acct.name}: linked ${r.done.join(', ')}`);
        if (r.errors.length) log(`${acct.name}: couldn’t link ${r.errors.join('; ')}`);
      }
      server = new CodexServer(cfg, log); serverSig = sig; server.listeners.add(listener);
    }
    return server;
  }

  function failed(err) {
    state.checked = true;
    if (err.missing || err.code === 'ENOENT') { state.installed = false; state.error = 'Codex isn’t installed on this PC yet. Install it from Setup.'; }
    else state.error = err.message;
    changed();
  }

  async function refreshAccount() {
    if (!enabled()) return state;
    if (isOllama) return refreshOllama();
    if (acct.authFile) { try { homes.syncAuth(acct, log); } catch (err) { log(`${acct.name}: couldn’t check its sign-in link (${err.message})`); } }
    try {
      let r;
      try { r = await srv().request('account/read', { refreshToken: false }, 30000); }
      catch (err) {
        // A Codex that failed a check when it started (say, at login before the network was up) keeps
        // failing for as long as it runs. With no chat on it, it's started afresh and asked again.
        if (!server || [...server.listeners].some(l => l !== listener) || err.missing || err.code === 'ENOENT') throw err;
        log(`${acct.name}: Codex said “${err.message}”; starting it afresh.`);
        stop(true);
        r = await srv().request('account/read', { refreshToken: false }, 30000);
      }
      const a = r && r.account;
      Object.assign(state, {
        checked: true, installed: true, at: Date.now(), error: null,
        signedIn: !!a, authMode: a ? a.type : null, email: a && a.email ? a.email : null, planType: a && a.planType ? a.planType : null,
        plan: a ? (a.type === 'chatgpt' ? planLabel(a.planType) : a.type === 'apiKey' ? 'API key' : a.type) : null,
      });
      changed();
    } catch (err) { failed(err); }
    return state;
  }

  // Ollama: "signed in" means the Ollama app is running and signed in to ollama.com. Codex itself
  // needs no ChatGPT sign-in for it.
  async function refreshOllama() {
    const st = await homes.ollamaStatus();
    Object.assign(state, {
      checked: true, installed: true, at: Date.now(), signingIn: false,
      signedIn: st.running, authMode: 'ollama', email: st.email || (st.running ? 'Ollama app running' : null),
      plan: st.running ? (st.signedIn ? `Ollama ${st.plan ? st.plan[0].toUpperCase() + st.plan.slice(1) : 'Cloud'}` : 'Ollama (local)') : null, planType: 'ollama',
      error: st.running ? (st.signedIn ? null : 'The Ollama app is running but not signed in to ollama.com, so cloud models won’t work. Run “ollama signin”.') : st.error,
      cloudModels: st.cloudModels || [],
    });
    changed();
    return state;
  }

  function setUsage(snapshot, byId, live, resetCredits) {
    const data = normalizeRate(snapshot, byId);
    if (!data) return;
    const prev = usage.get(acct.id);
    if (live && prev && prev.data && !byId) data.models = prev.data.models || [];
    // Manual "full reset" credits: only the full read reports them; a live update keeps the last ones.
    const rc = resetCredits !== undefined ? resetCreditsOf(resetCredits) : prev && prev.data ? prev.data.resetCredits : undefined;
    if (rc) data.resetCredits = rc;
    usage.set(acct.id, data);
  }

  async function refreshUsage() {
    if (!enabled() || !state.signedIn || isOllama) return null; // ollama.com shows its own usage; there's no API for it
    usage.mark(acct.id, true);
    try {
      const r = await srv().request('account/rateLimits/read', {}, 30000);
      setUsage(r.rateLimits, r.rateLimitsByLimitId, false, r.rateLimitResetCredits || null);
    } catch (err) { usage.fail(acct.id, err.message); }
    return usage.get(acct.id);
  }
  // Spends one manual reset credit (the given one, or whichever the backend picks), then re-reads usage.
  async function consumeResetCredit(creditId = null) {
    if (!enabled() || !state.signedIn || isOllama) throw new Error('That account isn’t signed in to ChatGPT.');
    const r = await srv().request('account/rateLimitResetCredit/consume', { idempotencyKey: crypto.randomUUID(), ...(creditId ? { creditId } : {}) }, 30000);
    await refreshUsage();
    return { outcome: r && r.outcome ? r.outcome : 'unknown' };
  }

  const toSession = (t, lastOpened) => {
    const updated = (t.updatedAt || t.createdAt || 0) * 1000;
    return {
      id: t.id, provider: 'codex', title: t.name || one(ownText(t.preview || ''), 90) || 'Codex chat', autoTitle: one(ownText(t.preview || ''), 90) || 'Codex chat',
      firstPrompt: one(ownText(t.preview || ''), 240), lastPrompt: null, cwd: t.cwd, updated, created: (t.createdAt || 0) * 1000,
      active: Date.now() - updated < 3 * 60 * 1000, sizeKB: 0, branch: t.gitInfo && t.gitInfo.branch ? t.gitInfo.branch : null,
      model: t.model || null, renamed: !!t.name, lastOpened: lastOpened(t.id), source: typeof t.source === 'string' ? t.source : 'other',
      running: t.status && t.status.type === 'active',
    };
  };

  // Codex chats on this PC, newest first. Cached for a few seconds; refreshes in the background.
  async function list({ maxAgeMs = 15000, lastOpened = () => null } = {}) {
    if (!enabled() || state.installed === false) return [];
    if (Date.now() - threads.at < maxAgeMs) return threads.list.map(t => toSession(t, lastOpened));
    if (!listing) {
      listing = (async () => {
        const all = [];
        let cursor = null;
        for (let page = 0; page < 5; page++) {
          const r = await srv().request('thread/list', { limit: 100, sortKey: 'updated_at', sourceKinds: SOURCES, ...(cursor ? { cursor } : {}) }, 45000);
          all.push(...(r.data || []).filter(t => !t.ephemeral && !t.parentThreadId));
          cursor = r.nextCursor;
          if (!cursor) break;
        }
        threads = { at: Date.now(), list: all, error: null };
        state.installed = true; state.checked = true;
      })().catch(err => { threads = { ...threads, at: Date.now(), error: err.message }; failed(err); })
        .finally(() => { listing = null; });
    }
    await listing;
    return threads.list.map(t => toSession(t, lastOpened));
  }
  const known = id => threads.list.find(t => t.id === id) || null;

  // How much of a chat's history to ask for at once: twelve turns with every step, unless that was
  // too big to read (a chat full of pictures); then three, then one (the rest come with Earlier), and
  // only as a last resort one turn's summary. What worked is kept for that chat.
  const PAGES = [{ limit: 12, itemsView: 'full' }, { limit: 3, itemsView: 'full' }, { limit: 1, itemsView: 'full' }, { limit: 1, itemsView: 'summary' }];
  const pageOf = new Map();   // thread id -> index in PAGES
  async function history(threadId, cursor, until = null) {
    let r;
    for (let i = pageOf.get(threadId) || 0; ; i++) {
      try {
        r = await srv().request('thread/turns/list', { threadId, ...PAGES[i], sortDirection: 'desc', ...(cursor ? { cursor } : {}) }, 45000);
        if (i) pageOf.set(threadId, i);
        break;
      } catch (err) {
        // A thread that was started but never sent a message (like a Codex helper you opened and
        // didn't use) has no history yet.
        if (/not materialized|thread not loaded/i.test(err.message)) return { items: [], start: 0, cursor: null };
        if (!err.tooBig || i >= PAGES.length - 1) throw err;
        log(`Codex: that chat's history was too big to read ${PAGES[i].limit} turn${PAGES[i].limit === 1 ? '' : 's'} at a time; asking for fewer.`);
      }
    }
    // Turns from after `until` are shown live by the open chat, so they're left out here.
    const untilS = until ? Date.parse(until) / 1000 : null;
    const turns = (r.data || []).slice().reverse().filter(t => !untilS || !t.startedAt || t.startedAt < untilS);
    return { items: historyItems(turns), start: r.nextCursor ? 1 : 0, cursor: r.nextCursor || null };
  }

  async function preview(threadId) {
    const h = await history(threadId);
    const messages = [];
    for (const it of h.items) {
      if (it.kind === 'user' && it.text) messages.push({ role: 'you', text: clip(it.text, 900), at: it.at });
      else if (it.kind === 'assistant') { const t = it.blocks.filter(b => b.type === 'text').map(b => b.text).join('\n\n'); if (t) messages.push({ role: 'claude', text: clip(t, 900), at: null, who: 'Codex' }); }
    }
    return messages.slice(-12);
  }

  // ChatGPT sign-in. "browser" gives a link to OpenAI's sign-in page (Codex listens for the reply on
  // this PC); "code" gives a short code to enter on OpenAI's site, which works from any browser.
  let pendingLogin = null;
  const OPENAI_HOST = /(^|\.)(openai\.com|chatgpt\.com)$/i;
  async function login(method = 'browser') {
    if (isOllama) throw Object.assign(new Error('Ollama doesn’t use a ChatGPT sign-in. Start the Ollama app and run “ollama signin” to use cloud models.'), { status: 400 });
    if (pendingLogin) { await srv().request('account/login/cancel', { loginId: pendingLogin }, 10000).catch(() => {}); pendingLogin = null; }
    const r = await srv().request('account/login/start', { type: method === 'code' ? 'chatgptDeviceCode' : 'chatgpt' }, 30000);
    const link = r.authUrl || r.verificationUrl || '';
    let host = '';
    try { host = new URL(link).hostname; } catch { /* checked below */ }
    log(`Codex sign-in started (${method}) on ${host || 'an unknown address'}`);
    if (!OPENAI_HOST.test(host)) {
      if (r.loginId) srv().request('account/login/cancel', { loginId: r.loginId }, 10000).catch(() => {});
      throw Object.assign(new Error(`The Codex command answered with a sign-in page on “${host || link || 'nothing'}”, which isn’t OpenAI’s. Check the Codex command in Setup: it should be OpenAI’s Codex (npm package @openai/codex).`), { status: 502 });
    }
    pendingLogin = r.loginId || null;
    state.signingIn = true; state.error = null; changed();
    return { type: r.type, loginId: r.loginId, authUrl: r.authUrl || null, verificationUrl: r.verificationUrl || null, userCode: r.userCode || null, host };
  }
  async function cancelLogin() {
    if (pendingLogin) await srv().request('account/login/cancel', { loginId: pendingLogin }, 10000).catch(() => {});
    pendingLogin = null; state.signingIn = false; changed();
  }
  async function logout() {
    await srv().request('account/logout', {}, 30000);
    usage.forget(acct.id);
    await refreshAccount();
  }
  async function rename(threadId, name) {
    await srv().request('thread/name/set', { threadId, name: String(name || '').slice(0, 120) }, 30000);
    threads.at = 0;
  }

  function open({ cfg, cwd, threadId = null, fork = false, mode = null, model = null, effort = null, fast = false, companion = false, title = null, folder = null }) {
    // A Claude mode passed by a launcher must not bypass the user's Codex default.
    const permissionMode = modeOf(MODES.some(m => m.value === mode) ? mode : (getConfig().prefs || {}).codexMode).value;
    return chats.open({ Chat: CodexChat, codex: api, cfg: acctConfig(), account: { id: acct.id, name: acct.name, provider: 'codex' }, cwd, sessionId: threadId, fork, permissionMode, model, effort, fast, companion, title, folder });
  }

  // The models Codex offers on this plan, for the model picker. Cached for ten minutes.
  let modelList = { at: 0, list: [] }, modelLoading = null;
  async function models() {
    if (Date.now() - modelList.at < 10 * 60 * 1000 && modelList.list.length) return modelList.list;
    if (!modelLoading) {
      modelLoading = srv().request('model/list', {}, 30000).then(r => {
        const list = ((r && r.data) || []).filter(m => m && !m.hidden).slice(0, 40).map(m => ({
          value: m.id || m.model, label: m.displayName || m.id, description: m.description || '', isDefault: !!m.isDefault,
          efforts: (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort || e).filter(e => EFFORTS.includes(e)), defaultEffort: m.defaultReasoningEffort || null,
        }));
        modelList = { at: Date.now(), list };
        return list;
      }).finally(() => { modelLoading = null; });
    }
    return modelLoading;
  }

  function publicState() {
    const cfg = getConfig();
    return { id: acct.id, name: acct.name, provider: 'codex', kind: acct.kind || 'chatgpt', main: !acct.home, cloudModels: state.cloudModels || null, links: state.links || null,
      enabled: enabled(), command: (cfg.codex && cfg.codex.command) || 'codex', home: acct.home || (cfg.codex && cfg.codex.home) || null, checked: state.checked, installed: state.installed, signedIn: state.signedIn, authMode: state.authMode, email: state.email, plan: state.plan, planType: state.planType, error: state.error, signingIn: state.signingIn, checkedAt: state.at || null };
  }

  function stop(now = false) { if (server) server.stop(now); server = null; }
  // An account removed (or set up afresh): its app-server stops and nothing of it is kept running.
  function dispose() { clearInterval(ageCheck); stop(true); }
  // A restart: the app-server (held by the keeper) and its chats carry over to the next copy.
  function serverSnapshot() { return server ? server.snapshot() : null; }
  async function hasLoadedThread(id) {
    if (!server || !server.initialized || !server.proc) return false;
    try {
      const r = await server.request('thread/loaded/list', {}, 5000);
      return (r.data || []).includes(id);
    } catch { return null; }   // couldn't say (falsy, but a Codex account handover in server.js waits on it)
  }
  function adoptServer(snap, proc) {
    const cfg = acctConfig();
    if (server) server.stop(true);
    server = new CodexServer(cfg, log); serverSig = JSON.stringify({ c: cfg.codex || {}, e: cfg.prefs.cleanEnv }); server.listeners.add(listener);
    server.adopt(snap, proc);
    return server;
  }
  function restoreChat(snap) {
    return chats.restore({ Chat: CodexChat, codex: api, cfg: acctConfig(), account: { id: acct.id, name: acct.name, provider: 'codex' }, cwd: snap.cwd }, snap, null);
  }

  const cached = lastOpened => threads.list.map(t => toSession(t, lastOpened || (() => null)));
  // Codex's built-in code review, in a throwaway read-only conversation: it can read files and run
  // commands to check its findings, but changes nothing, and the review doesn't join your Codex chats.
  // target: { type: 'uncommittedChanges' } | { type: 'commit', sha } | { type: 'custom', instructions }.
  async function review({ cwd, target, onProgress = () => {} }) {
    const s = srv();
    const r = await s.request('thread/start', { cwd, approvalPolicy: 'never', sandbox: 'read-only', ephemeral: true }, 60000);
    const threadId = r.thread.id, proc = s.proc;
    // Tidying up is said only to the app-server the review ran on, while it's still going: never one started for it.
    const tidy = (method, params) => (s.proc && s.proc === proc ? s.call(method, params, 15000) : Promise.resolve());
    return new Promise((resolve, reject) => {
      let text = null, settled = false, turnId = null;
      const done = (err, v, stop) => {
        if (settled) return; settled = true;
        s.listeners.delete(l); clearTimeout(timer);
        // Stopped early: stop it in Codex too (it would keep running, and using the plan). Either way,
        // let go of the throwaway thread.
        (stop && turnId ? tidy('turn/interrupt', { threadId, turnId }) : Promise.resolve()).catch(() => {})
          .finally(() => tidy('thread/unsubscribe', { threadId }).catch(() => {}));
        if (err) reject(err); else resolve(v);
      };
      const l = {
        onNotify(method, p) {
          if (!p || p.threadId !== threadId) return;
          if (method === 'turn/started' && p.turn) turnId = p.turn.id;
          const it = p.item || {};
          if (method === 'item/started' && it.type === 'commandExecution') onProgress(`Running ${one(shortCmd(it.command), 80)}`);
          else if (method === 'item/started' && it.type === 'reasoning') onProgress('Thinking it through…');
          else if (method === 'item/completed' && it.type === 'exitedReviewMode') text = it.review || '';
          else if (method === 'turn/completed') {
            const t = p.turn || {};
            if (t.status === 'completed' && text !== null) done(null, { text, ...parseReview(text) });
            else done(new Error((t.error && t.error.message) || (t.status === 'interrupted' ? 'The review was stopped.' : 'Codex couldn’t finish the review.')));
          }
        },
        // Read-only and never asking: anything it does ask for is declined.
        onRequest(msg) { const p = msg.params || {}; if (p.threadId !== threadId) return false; s.respond(msg.id, { decision: 'decline' }); return true; },
        onDied(err) { done(err); },
      };
      s.listeners.add(l);
      const timer = setTimeout(() => done(new Error('The review took over 15 minutes, so it was stopped.'), null, true), 15 * 60000);
      s.request('review/start', { threadId, target, delivery: 'inline' }, 60000)
        .then(rv => { if (rv && rv.turn && rv.turn.id) turnId = turnId || rv.turn.id; })
        .catch(err => done(err, null, true));
    });
  }

  // When this account's usage is back: the reset of the window that's full (else the soonest one).
  function backAt() {
    const d = (usage.get(acct.id) || {}).data; if (!d) return null;
    const wins = [d.fiveHour, d.week, ...(d.models || [])].filter(w => w && w.resetsAt);
    const full = wins.filter(w => w.used >= 99).sort((a, b) => Date.parse(b.resetsAt) - Date.parse(a.resetsAt))[0];
    return (full || wins.sort((a, b) => Date.parse(a.resetsAt) - Date.parse(b.resetsAt))[0] || {}).resetsAt || null;
  }
  const api = { threadExtras, server: srv, config: acctConfig, review, refreshAccount, refreshUsage, consumeResetCredit, backAt, list, cached, known, history, preview, login, cancelLogin, logout, rename, open, models, publicState, stop, dispose, serverSnapshot, hasLoadedThread, adoptServer, restoreChat, ACCOUNT: acct, MODES };
  return api;
}

module.exports = { FROM_CLAUDE, TO_CLAUDE, parseReview, createCodex, CodexServer, CodexChat, jsonLines, historyItems, normalizeRate, shortCmd, MODES, ACCOUNT, EFFORTS };
