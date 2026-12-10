'use strict';
// Gemini chats as a live session: `agy acp`, Google's Antigravity CLI speaking the Agent Client Protocol (one
// JSON message a line, both ways, on its stdin and stdout).
//
// What it gives over the headless runs in lib/gemini.js: when a step needs your OK, agy stops and asks, and the
// chat shows the same Allow / Always / Deny card as Claude's, in the middle of the reply, which then carries on.
// And each session is handed the app's own tools (the built-in browser, lib/browser.js), which a headless run
// can't be given. Everything else is GeminiChat's: the same conversation (the session's id is Antigravity's
// conversation id, so the chat list, history and names are unchanged), models, queue and pictures' handling.
//
// The modes are the same three. Plan only and Edit files are agy's own `plan` and `accept-edits`; Full access is
// `accept-edits` with every question agy asks answered Allow at once, so the session never has to be started
// again with --dangerously-skip-permissions (and turning Full access on or off takes effect mid-reply).
// Setup can still choose the headless runs (config gemini.transport = 'stream').
const crypto = require('crypto');
const { AcpConnection } = require('./cursor-acp');
const { notice, clip, one, stripAnsi, waitingRequest, LIMITS } = require('./chat');
const { GeminiChat, MODES, toolBlock, argsOf, resetFrom, stopAgy } = require('./gemini');
const mcpsafe = require('./mcpsafe');

// The app's modes, as agy's session modes.
const ACP_MODE = { plan: 'plan', 'accept-edits': 'accept-edits', full: 'accept-edits' };
const acpMode = m => ACP_MODE[m] || 'accept-edits';
const QUOTA = /quota|rate limit|resource.?exhausted|usage limit/i;
const cancelled = () => ({ outcome: { outcome: 'cancelled' } });
const BROWSER = 'app-browser';   // the built-in browser's MCP server (lib/browser-tools.js)

// What a step is. agy names each (name, args: its own addition to ACP's steps); a strictly standard agent says only
// its id, title, kind and rawInput. Then: the name it gave that step before, else what its input shows it is (an MCP
// call carries ServerName and ToolName, a command its CommandLine). null when none of those say. (A command line
// first: input carrying one is a command whatever else it carries, never taken for an MCP call, which a Latitude read
// would let through.)
function stepName(u, known) {
  if (u && u.name) return String(u.name);
  if (known) return known;
  const a = argsOf((u && (u.args || u.rawInput)) || {});
  if (a.CommandLine != null) return 'run_command';
  if (a.ServerName && a.ToolName) return 'call_mcp_tool';
  return null;
}
// Notes what a step update says about the step (its name and input), for a request about it that says less.
function noteStep(t, u) {
  if (!t || !u || !u.toolCallId) return null;
  const was = t.steps.get(u.toolCallId) || {};
  const step = { name: stepName(u, was.name), input: u.args || u.rawInput || was.input || null, title: u.title || was.title || null };
  t.steps.set(u.toolCallId, step);
  return step;
}

// What a finished step said: its text content, else its raw output (a string, or { output, exit_code }).
function resultOf(u) {
  let text = (Array.isArray(u.content) ? u.content : []).map(c => (c && c.content && typeof c.content.text === 'string' ? c.content.text : c && typeof c.text === 'string' ? c.text : '')).filter(Boolean).join('\n');
  const raw = u.rawOutput;
  if (!text && typeof raw === 'string') text = raw;
  else if (!text && raw && typeof raw === 'object') text = typeof raw.output === 'string' ? raw.output : typeof raw.error === 'string' ? raw.error : Object.keys(raw).length ? JSON.stringify(raw) : '';
  return { text: clip(stripAnsi(text).replace(/\r/g, '').replace(/\nDo not attempt to circumvent[\s\S]*$/, ''), LIMITS.toolResult), isError: u.status === 'failed', images: [] };
}

class GeminiAcpChat extends GeminiChat {
  constructor(opts) {
    super(opts);
    this.transport = 'acp';
    this.takesPictures = true;   // pictures go with the message, as image blocks (GeminiChat.send leaves them alone)
    this.takesAcpMcp = true;     // lib/browser.js gives it the built-in browser as acpMcp
    this.acpMcp = null;
    this.rpc = null;
    this.connecting = null;
    this.syncing = Promise.resolve();
    // (Each reply numbered, under this chat's start time: what agy calls a step is only unique within one reply.)
    this.turnNo = 0; this.idBase = Date.now().toString(36);
  }

  // One `agy acp` per chat, started with the first message (and again after it stopped or was stopped), on the
  // chat's conversation when it has one.
  connect() {
    if (this.rpc && !this.rpc.closed && this.sessionReady) return Promise.resolve(this.rpc);
    if (!this.connecting) this.connecting = this.connect_().finally(() => { this.connecting = null; });
    return this.connecting;
  }
  async connect_() {
    // (`agy acp` takes no --settings, so reading outside the project asks here, mid-reply, as a card; Full access, or the
    // switch, answers it by itself.)
    if (this.proc) { const old = this.proc; this.proc = null; this.rpc = null; try { stopAgy(old); } catch { /* gone */ } }
    const p = this.gemini.spawnAgy(['acp'], this.cwd);
    this.proc = p;
    this.stderr = '';
    this.sessionReady = false;
    this.acpModeNow = null; this.acpModelNow = null;
    p.stderr.on('data', d => { if (this.proc === p) this.stderr = (this.stderr + d).slice(-LIMITS.stderr); });
    // (Before the connection's own: the exit code is known by the time a request it cut short is rejected.)
    p.on('close', code => this.gone(p, code));
    p.on('error', () => { /* the connection rejects what's waiting, and the reply says why */ });
    const rpc = new AcpConnection(p, (method, params) => (this.rpc === rpc ? this.serverRequest(method, params) : cancelled()), (method, params) => {
      // A conversation opened again replays itself while it loads: that's history the chat already shows.
      if (this.rpc === rpc && !this.loading) this.update(method, params);
    }, { name: 'Gemini', short: 'Gemini' });
    this.rpc = rpc;
    const init = await rpc.request('initialize', { protocolVersion: 1, clientInfo: { name: 'session-switcher', version: '1' }, clientCapabilities: {} }, 60000);
    if (!init || init.protocolVersion !== 1) throw new Error('This Antigravity CLI speaks another version of ACP. Choose Headless runs for Gemini in Setup.');
    const caps = (init.agentCapabilities && init.agentCapabilities.promptCapabilities) || {};
    this.imageInput = caps.image === true;   // (ACP: no unless it says so; agy 1.5.27 says image: true)
    const params = { cwd: this.cwd, mcpServers: Array.isArray(this.acpMcp) ? this.acpMcp : [] };
    let session, sid = this.sessionId;
    if (sid) {
      this.loading = true;
      try { session = await rpc.request('session/load', { ...params, sessionId: sid }, 120000); }
      catch (err) { throw new Error(`Couldn’t open this conversation in a live session (${err.message}). Headless runs, in Setup → Gemini, can carry it on.`); }
      finally { this.loading = false; }
    } else {
      session = await rpc.request('session/new', params, 60000);
      sid = session && session.sessionId;
      if (typeof sid !== 'string' || !sid) throw new Error('Gemini started no conversation.');
      // (Not the chat's yet: only once its mode and model are set, below. Until then nothing is kept under it.)
      this.freshSession = sid;   // (no message has gone to it yet: run)
    }
    this.acpSession = sid;   // the session the mode and model go to (sync_)
    const fresh = this.freshSession === sid ? sid : null;
    session = session || {};
    this.acpModeNow = (session.modes && session.modes.currentModeId) || null;
    this.acpModelNow = (session.models && session.models.currentModelId) || null;
    // Its models, if `agy models` hadn't said yet.
    const offered = (session.models && Array.isArray(session.models.availableModels)) ? session.models.availableModels : [];
    if (!this.models.length && offered.length) {
      this.models = offered.filter(m => m && m.modelId).map(m => ({ value: m.modelId, label: m.name || m.modelId, description: '', efforts: [], isDefault: m.modelId === this.acpModelNow }));
      if (!this.model) { this.model = this.acpModelNow || (this.models[0] && this.models[0].value) || null; this.resolvedModel = this.model; }
      this.emitModel();
    }
    this.sessionReady = true;
    // A new conversation is the chat's once its mode and model are set: one that couldn't be set up is let go (it has
    // nothing in it, and loading it would fail), and the next message starts another.
    try { await this.sync(); } catch (err) { if (fresh) { this.freshSession = null; this.acpSession = null; } throw err; }
    this.sessionId = sid;
    if (fresh) { this.emit({ kind: 'init', sessionId: fresh, model: this.model, permissionMode: this.permissionMode }); this.onSession(this); }
    return rpc;
  }
  forgetFresh() {
    if (this.freshSession && this.freshSession === this.sessionId) this.sessionId = null;
    this.freshSession = null;
  }
  // The session's mode and model made the chat's: when it starts, and when you change either (no restart).
  // One at a time, so a change made while another goes out isn't lost.
  sync() {
    const run = this.syncing.catch(() => {}).then(() => this.sync_());
    this.syncing = run;
    return run;
  }
  async sync_() {
    const rpc = this.rpc;
    if (!rpc || rpc.closed || !this.sessionReady) return;   // set when it connects
    // (The session being set up, before it's the chat's; after, the chat's.)
    const sessionId = this.acpSession || this.sessionId;
    const mode = acpMode(this.permissionMode);
    if (mode !== this.acpModeNow) { await rpc.request('session/set_mode', { sessionId, modeId: mode }); this.acpModeNow = mode; }
    // (The model asked for, kept before the wait: one picked meanwhile goes out in the next sync, not lost.)
    const model = this.model;
    if (model && model !== this.acpModelNow) { await rpc.request('session/set_model', { sessionId, modelId: model }); this.acpModelNow = model; }
    if (this.model) this.resolvedModel = this.model;
  }
  gone(p, code) {
    if (this.proc !== p) return;
    this.lastExit = code;
    this.proc = null; this.rpc = null; this.sessionReady = false;
    if (this.stopping) this.end(code);
  }

  flush() {
    if (this.turn || !this.queue.length || this.state === 'ended' || this.stopping) return;
    if (this.waitForSnapshot && this.waitForSnapshot(() => this.flush())) return;
    if (this.waitForQueuedSnapshot && this.waitForQueuedSnapshot(() => this.flush())) return;
    const items = this.queue.splice(0);
    const turn = { no: ++this.turnNo, mid: null, text: '', n: 0, lastChunkAt: 0, toolSinceText: false, tools: new Map(), steps: new Map(), lastTool: null, cancelled: false, submitted: false, items };
    this.turn = turn;
    this.run(turn).catch(err => this.log(`Gemini chat ${this.key}: a reply went wrong (${err.message})`));
  }
  async run(turn) {
    const text = turn.items.map(q => q.text).filter(t => String(t || '').trim()).join('\n\n');
    const images = turn.items.flatMap(q => q.images || []);
    let res = null, err = null, rpc = null;
    try {
      rpc = await this.connect();
      // Every mode and model change made so far reaches the session before the message does (it must never start work
      // in Edit files while the chat says Plan); if one couldn't, the message doesn't go.
      try { await this.sync(); } catch (e) { throw new Error(`Couldn’t set Gemini’s mode or model before sending (${e.message}). Try again.`); }
      // (Stopped meanwhile, or the chat is stopping: it doesn't go, and comes back to you.)
      if (turn.cancelled || this.stopping) throw new Error('stopped');
      if (images.length && !this.imageInput) throw Object.assign(new Error('This Antigravity CLI can’t take pictures in a live session. Choose Headless runs for Gemini in Setup to send them as files.'), { keepSession: true });
      const prompt = [];
      if (text) prompt.push({ type: 'text', text });
      for (const i of images) prompt.push({ type: 'image', mimeType: i.mediaType, data: i.data });
      turn.submitted = true;
      this.freshSession = null;   // (it has a conversation now)
      res = await rpc.request('session/prompt', { sessionId: this.sessionId, prompt }, 0);
    } catch (e) { err = e; }
    if (this.turn !== turn) return;
    // Stopped for good: the chat has said so. A message that never reached it comes back to you.
    if (this.state === 'ended') { this.turn = null; if (!turn.submitted) for (const q of turn.items) this.unsent(q); return; }
    this.finishText(turn);
    this.clearApprovals();
    if (!turn.submitted) for (const q of turn.items) this.unsent(q, turn.cancelled || this.stopping ? undefined : `Gemini didn’t get this message: ${err ? err.message : 'it stopped'}.`);
    const model = this.resolvedModel || this.model;
    if (err) {
      const died = rpc ? rpc.closed : !this.rpc;
      // (You stopped it, or the chat is stopping before the message went: said already. Pictures it can't take: the
      // message came back saying why, and the session is fine.)
      if (turn.cancelled || (this.stopping && !turn.submitted) || err.keepSession) { /* said already */ }
      else if (QUOTA.test(err.message)) {
        // Out of quota: the same card as Claude's and Codex's.
        const resetsAt = resetFrom(err.message);
        this.gemini.noteLimit({ model, resetsAt, text: err.message });
        this.emit({ kind: 'limit', which: null, resetsAt, text: err.message });
      } else if (died && turn.submitted) {
        // It stopped in the middle of the reply: what it said last, and the next message starts it again.
        const why = stripAnsi(this.stderr).trim().split(/\r?\n/).filter(l => l && !/^warning:/i.test(l)).slice(-3).join('\n');
        const code = this.lastExit;
        this.emit(notice('warning', `Gemini stopped${code ? ` (code ${code})` : ''}.${why ? `\n${why}` : ''}`));
      } else this.emit(notice('warning', turn.submitted ? err.message : `Couldn’t start Gemini (Antigravity CLI): ${err.message}`));
      // A session that didn't get going is let go of: the next message starts afresh (on a new conversation, if this
      // one never had a message).
      // (Not for pictures it can't take: the session is fine.)
      if (!turn.submitted && !(err && err.keepSession)) { this.forgetFresh(); this.quiet({ detach: true }); }
      this.finishTurn({ ok: false, interrupted: turn.cancelled, errors: [] });
    } else {
      const r = res || {}, u = r.usage || {};
      const input = Number(u.inputTokens) || 0, output = Number(u.outputTokens) || 0, cached = Number(u.cachedReadTokens) || 0;
      // inputTokens leaves out what it read back from its cache: fresh is what this reply cost; total is everything
      // it read and wrote, for the hub's day totals (lib/daytotals.js).
      const tokens = input + output;
      const usage = r.usage ? { total: Number(u.totalTokens) || input + output + cached, fresh: tokens } : null;
      const interrupted = turn.cancelled || r.stopReason === 'cancelled', ok = r.stopReason === 'end_turn' && !interrupted;
      if (ok) this.gemini.noteLimit(null, model);
      else if (!interrupted) this.emit(notice('warning', `Gemini stopped: ${String(r.stopReason || 'no reason given').replace(/_/g, ' ')}.`));
      this.finishTurn({ ok, interrupted, errors: [], tokens, usage });
    }
    if (turn.submitted && this.gemini.turnEnded) this.gemini.turnEnded();
  }

  // ---------- what it says as it goes ----------
  finishText(t) {
    if (!t || !t.mid) return;
    const text = t.text.replace(/\s+$/, '');
    this.emit({ kind: 'assistant', mid: t.mid, blocks: text ? [{ type: 'text', text: clip(text, LIMITS.text) }] : [] });
    t.mid = null; t.text = ''; t.toolSinceText = false;
  }
  toolId(callId, t = this.turn) { return `${this.key}:${this.idBase}.${t ? t.no : 0}:${callId}`; }
  update(method, params) {
    if (method !== 'session/update' || this.stopping || this.state === 'ended') return;
    const t = this.turn;
    // A turn starts when a message goes in (flush); an update with none running can't start one.
    if (!t || (params.sessionId && params.sessionId !== this.sessionId)) return;
    const u = params.update || {};
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': case 'agent_thought_chunk': {
        const thinking = u.sessionUpdate === 'agent_thought_chunk';
        const text = u.content && u.content.type === 'text' ? String(u.content.text || '') : '';
        if (thinking) {
          if (t.mid && t.text.trim()) this.finishText(t);
          this.emit({ kind: 'delta', mid: t.mid || `${this.key}:think:${t.no}`, text: '', thinking: true });
          return;
        }
        if (!text) return;
        const now = Date.now();
        if (t.mid && t.toolSinceText && now - (t.lastChunkAt || 0) >= 400) this.finishText(t);
        if (!t.mid) { t.mid = `${this.key}:${t.n++}:${now.toString(36)}`; this.emit({ kind: 'stream_start', mid: t.mid }); }
        t.toolSinceText = false;
        t.lastChunkAt = now;
        t.text += text;
        this.emit({ kind: 'delta', mid: t.mid, text });
        return;
      }
      case 'tool_call': case 'tool_call_update': {
        if (!u.toolCallId) return;
        if (u.parentToolCallId || u.parent_tool_use_id || u.subagentId || u.isSubagent) return;
        const id = this.toolId(u.toolCallId);
        const step = noteStep(t, u);
        let call = t.tools.get(id);
        if (!call && (u.sessionUpdate === 'tool_call' || u.name)) {
          // A step finishes prior prose, unless a background subagent step arrives mid-sentence during an active stream burst.
          const midSentence = t.mid && t.text.trim() && !/[.!?…:\n]\s*$/.test(t.text) && Date.now() - (t.lastChunkAt || 0) < 400;
          if (!midSentence) this.finishText(t);
          t.toolSinceText = true;
          call = { id, done: false };
          t.tools.set(id, call);
          const b = toolBlock(id, step.name || step.title || 'tool', step.input || {});
          call.name = b.name;
          this.emit({ kind: 'assistant', mid: `${id}:tool`, blocks: [b] });
          this.emit({ kind: 'tool_start', name: b.name, toolUseId: id });
        }
        if (!call) return;
        t.lastTool = id;
        if ((u.status === 'completed' || u.status === 'failed') && !call.done) { call.done = true; this.emit({ kind: 'tool_result', toolUseId: id, result: resultOf(u) }); }
        return;
      }
      case 'current_mode_update': this.acpModeNow = u.currentModeId || u.modeId || this.acpModeNow; return;
      default: return;   // its commands list, usage so far, the conversation's title
    }
  }

  // ---------- asking you, mid-reply ----------
  serverRequest(method, params) {
    if (method !== 'session/request_permission') throw Object.assign(new Error(`Session Switcher doesn’t answer ${method}.`), { code: -32601 });
    const t = this.turn;
    if (!t || t.cancelled || this.stopping || (params.sessionId && params.sessionId !== this.sessionId)) return cancelled();
    const tool = params.toolCall || {}, options = Array.isArray(params.options) ? params.options : [];
    const allow = options.find(o => o.kind === 'allow_once') || options.find(o => o.kind === 'allow_always');
    // (Its name and input from the request, else from what the step's own updates said.)
    const step = noteStep(t, tool) || { name: stepName(tool), input: tool.args || tool.rawInput || null, title: tool.title || null };
    const input = step.input || {};
    const name = step.name || step.title || 'tool', a = argsOf(input);
    // The app's own browser is the chat's to use (as it is for Claude's and Codex's), and Full access never asks.
    if (allow && (this.permissionMode === 'full' || (name === 'call_mcp_tool' && a.ServerName === BROWSER))) return { outcome: { outcome: 'selected', optionId: allow.optionId } };
    // A Latitude tool call that only reads goes ahead without asking, as in Claude's and Codex's chats (lib/mcpsafe.js;
    // Setup → Gemini); one that changes, sends or runs something asks.
    const call = mcpsafe.geminiCall(name, a);
    if (allow && call && mcpsafe.autoAllow(this.cfg, 'gemini') && mcpsafe.classify(call.toolName, call.input).read) {
      this.log(`Gemini chat ${this.key}: let a Latitude read through (${String(call.input.category)}/${String(call.input.tool)})`);
      return { outcome: { outcome: 'selected', optionId: allow.optionId } };
    }
    const id = tool.toolCallId ? this.toolId(tool.toolCallId, t) : null;
    const b = toolBlock(id, name, input);
    const requestId = `ga-${crypto.randomBytes(6).toString('hex')}`;
    const known = ['Bash', 'Write', 'Edit', 'Read'].includes(b.name);
    // An MCP tool says which server and tool (and, for Latitude's one tool, which of its tools) rather than "call mcp tool".
    const what = call ? (call.input.category && call.input.tool ? `${call.input.category} · ${call.input.tool}` : call.tool) : null;
    const event = { kind: 'permission', requestId, toolName: call ? call.toolName : b.name, toolUseId: id, title: call ? `${call.server}: ${what}` : known ? null : one(tool.title || b.name, 200) || null, description: null, reason: null, blockedPath: null,
      view: call ? { summary: `${call.server} · ${what}`, detail: clip(JSON.stringify(call.input, null, 2), LIMITS.toolDetail), detailKind: 'json' } : { summary: b.summary || one(tool.title || '', 220), detail: b.detail, detailKind: b.detailKind },
      canAlways: true, alwaysScope: 'Full access for the rest of this chat', defaultToNo: false, questions: null };
    return new Promise(resolve => {
      this.pending.set(requestId, { resolve, options, event });
      this.emit(event);   // (with Full access for every agent on, LiveChat.emit allows it a moment later, through answer)
      // (Allowed by itself a moment from now: nobody is being waited for.)
      if (!event.autoAllowed) this.setState('waiting');
      this.onChange(this);
    });
  }
  answer(requestId, { decision, message } = {}) {
    const p = waitingRequest(this.pending, requestId);
    this.pending.delete(requestId);
    const kind = decision === 'deny' ? 'reject_once' : 'allow_once';
    const opt = p.options.find(o => o.kind === kind) || (decision !== 'deny' ? p.options.find(o => o.kind === 'allow_always') : p.options.find(o => o.kind === 'reject_always'));
    p.resolve(opt ? { outcome: { outcome: 'selected', optionId: opt.optionId } } : cancelled());
    this.emit({ kind: 'permission_done', requestId, decision });
    // (Waiting for you only while a card is left: a request about to be allowed by itself waits for nobody.)
    const forYou = [...this.pending.values()].some(q => !(q.event && q.event.autoAllowed));
    this.setState(forYou ? 'waiting' : this.turn ? 'busy' : 'ready');
    // Always: the chat has Full access from now on (what else is waiting is allowed with it).
    if (decision === 'always') this.setMode('full').catch(err => this.log(`Gemini chat ${this.key}: couldn’t switch to Full access (${err.message})`));
    // Denied, with a word for it: that goes as your next message, once this reply ends.
    if (decision === 'deny' && message) this.send(message);
  }
  // Stopping the reply: what's waiting is answered cancelled, ACP's answer once a reply is being stopped.
  clearApprovals() {
    for (const [requestId, p] of this.pending) { if (p.resolve) p.resolve(cancelled()); this.emit({ kind: 'permission_cancel', requestId }); }
    this.pending.clear();
  }
  // Put away while the reply goes on (a new message, or Deny with a word while another card waits): a No, reject_once,
  // which agy tells the model and carries on without that step. (Not cancelled: in ACP that says the reply was
  // stopped. Nor reject_always, which would refuse that tool from now on.)
  rejectApprovals() {
    for (const [requestId, p] of this.pending) {
      const no = (p.options || []).find(o => o.kind === 'reject_once');
      if (p.resolve) p.resolve(no ? { outcome: { outcome: 'selected', optionId: no.optionId } } : cancelled());
      this.emit({ kind: 'permission_cancel', requestId });
    }
    this.pending.clear();
  }
  send(text, images = [], opts = {}) {
    // A new message answers a waiting card too: put away (a No, to agy); the reply goes on, and your message follows it.
    // (Stopping or stopped, GeminiChat.send refuses it, and the cards stay as they are.)
    if (this.state !== 'ended' && !this.stopping && this.pending.size) { this.rejectApprovals(); if (this.turn) this.setState('busy'); }
    return super.send(text, images, opts);
  }

  // Applies at once, mid-reply too ({ later: false }): Full access is the chat answering for agy, and the mode goes to
  // the running session.
  async setMode(mode) {
    await super.setMode(mode);
    // Full access, turned on while it waits for you: what it's asking is allowed now.
    if (mode === 'full') for (const id of [...this.pending.keys()]) { try { this.answer(id, { decision: 'allow' }); } catch { /* answered meanwhile */ } }
    return { later: false };
  }
  // A change of mode or model goes to the running session (or waits for it to start): nothing restarts.
  changed() { this.sync().catch(err => this.emit(notice('warning', `Couldn’t change that for Gemini: ${err.message}`))); }

  // ---------- stopping ----------
  quiet({ detach = false } = {}) {
    const p = this.proc;
    if (!p) return;
    if (detach) { this.proc = null; this.rpc = null; this.sessionReady = false; }
    try { stopAgy(p); } catch { /* gone */ }
  }
  async interrupt() {
    const t = this.turn;
    if (!t) return super.interrupt();   // nothing going: what's queued comes back (GeminiChat's)
    this.interruptedAt = Date.now();   // stopping the one answering ends the round (lib/pairs.js)
    for (const q of this.queue.splice(0)) this.unsent(q);
    if (t.cancelled) { this.quiet({ detach: true }); return {}; }   // Stop again: no waiting for it
    t.cancelled = true;
    this.clearApprovals();
    this.emit(notice('info', 'You stopped Gemini.'));
    const rpc = this.rpc;
    if (rpc && !rpc.closed && t.submitted) {
      // Asked to stop; if the reply hasn't ended a moment later, the process is ended (the next message opens the
      // conversation again).
      try { rpc.write({ method: 'session/cancel', params: { sessionId: this.sessionId } }); } catch { this.quiet({ detach: true }); }
      setTimeout(() => { if (this.turn === t) this.quiet({ detach: true }); }, 2500).unref();
    } else this.quiet({ detach: true });
    return {};
  }
  stop() {
    if (this.state === 'ended') return this.exited;
    this.clearApprovals();
    return super.stop();
  }
}

module.exports = { GeminiAcpChat, acpMode, resultOf, MODES };
