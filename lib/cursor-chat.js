'use strict';

const crypto = require('crypto');
const { AcpConnection } = require('./cursor-acp');
const { LiveChat, waitingRequest, clip, one, notice, stripAnsi, LIMITS } = require('./chat');
const { ownText, CURSOR_MODEL_ID } = require('./shared');
const { killTree } = require('./system');

const MODES = [{ value: 'full', label: 'Full access' }, { value: 'agent', label: 'Agent' }, { value: 'plan', label: 'Plan' }, { value: 'ask', label: 'Ask (read only)' }];
// What new Cursor chats start in: your choice in Setup, or until you make one, Full access if you run Claude
// with Skip all checks and Agent if you don't.
function defaultMode(prefs) {
  const p = prefs || {};
  if (MODES.some(m => m.value === p.cursorMode)) return p.cursorMode;
  return p.claudeMode === 'bypassPermissions' ? 'full' : 'agent';
}
// Full access is Cursor's agent started with --force (its "Run everything"): to Cursor it isn't a mode of its own.
const acpMode = mode => (mode === 'full' ? 'agent' : mode);
const invalid = message => Object.assign(new Error(message), { status: 400 });
const stringContent = list => (list || []).map(c => c.type === 'diff' ? `${c.path}\n${c.newText ?? ''}` : c.content?.text || c.text || '').filter(Boolean).join('\n');
const cancelled = () => ({ outcome: { outcome: 'cancelled' } });

// Cursor announces a tool before it knows what the tool is for ("Edit File", {}); the path or command comes
// in a later update or with the approval. What's known so far is kept, call by call.
function learnTool(call, u) {
  // The approval for a delete calls it an edit, so what the announcement said stands.
  if (u.kind && (!call.kind || call.kind === 'other')) call.kind = u.kind;
  if (u.title) call.title = u.title;
  if (u.rawInput && Object.keys(u.rawInput).length) call.input = u.rawInput;
  const found = [...(u.locations || []), ...(u.content || []).filter(c => c.type === 'diff')].map(x => x.path).filter(Boolean);
  if (found.length) call.paths = [...new Set(found)];
  else if (!call.paths.length && ['read', 'edit', 'delete'].includes(call.kind) && typeof call.input.path === 'string' && call.input.path) call.paths = [call.input.path];
}
const changesFiles = call => call.kind === 'edit' || call.kind === 'delete';
function toolReady(call, status) {
  if (status === 'completed' || status === 'failed') return true;
  if (changesFiles(call)) return call.paths.length > 0;
  return status === 'in_progress' || Object.keys(call.input).length > 0 || call.paths.length > 0;
}
// The same shapes Claude's and Codex's tools have: Undo, "changed files", overlaps and shared chats read them.
function toolView(call) {
  const { kind, input, paths } = call, files = one(paths.join(', '), 220);
  if (kind === 'execute') {
    const command = typeof input.command === 'string' ? input.command : call.title || '';
    return { name: 'Bash', summary: one(command, 220), detail: clip(command, LIMITS.toolDetail), detailKind: 'command', meta: null };
  }
  // A file it only read is never counted as its change: Undo would put that file back too.
  if (kind === 'read') return { name: 'Read', summary: files, detail: '', detailKind: 'text', meta: null };
  if (changesFiles(call)) {
    const detail = paths.map(p => (kind === 'delete' ? 'Delete ' : '') + p).join('\n');
    return { name: 'Edit', summary: files, detail: clip(detail, LIMITS.toolDetail), detailKind: 'text', meta: paths.length ? { path: paths[0], paths } : { unknownWrites: true } };
  }
  const name = kind === 'search' ? 'Grep' : call.title || 'Cursor tool';
  const detail = Object.keys(input).length ? JSON.stringify(input, null, 2) : '';
  return { name, summary: one(call.title || name, 220), detail: clip(detail, LIMITS.toolDetail), detailKind: 'text', meta: kind === 'search' ? null : { unknownWrites: true } };
}
function toolResult(u) {
  const raw = u.rawOutput, code = raw?.exitCode;
  let text = stringContent(u.content);
  if (!text && typeof raw === 'string') text = raw;
  else if (!text && raw && typeof raw === 'object') {
    if (typeof raw.content === 'string') text = raw.content;
    else if (typeof raw.stdout === 'string' || typeof raw.stderr === 'string') text = [raw.stdout, raw.stderr].filter(Boolean).join('\n');
    else if (Object.keys(raw).length) text = JSON.stringify(raw);
  }
  const isError = u.status === 'failed' || (typeof code === 'number' && code !== 0);
  if (!text && isError && typeof code === 'number') text = 'Exited with code ' + code;
  return { text: clip(stripAnsi(text || ''), LIMITS.toolResult), isError, images: [] };
}

class CursorChat extends LiveChat {
  constructor(opts) {
    super(opts);
    this.provider = 'cursor';
    this.model = opts.model || null;
    this.cursor = opts.cursor;
    this.companion = !!opts.companion;
    this.permissionMode = opts.permissionMode || defaultMode(opts.cfg?.prefs);
    this.modes = MODES;
    this.queue = [];
    this.record = opts.record;
    this.sessionId = this.record.id;
    this.models = this.cursor.models(this.account.id);
  }
  start() {
    this.emit({ kind: 'init', sessionId: this.sessionId, model: this.model, permissionMode: this.permissionMode });
    this.emitModel();
    this.setState('ready');
    if (!this.models.length) this.cursor.refreshModels(this.account.id).then(list => {
      if (this.stopping || this.state === 'ended' || this.models.length || !list.length) return;
      this.models = list;
      this.emitModel();
    }).catch(() => {}); // Model discovery can be retried independently of sending a message.
  }
  effortsFor() { return []; }
  refreshContext() {}
  compact() { throw invalid('Cursor manages its context window automatically.'); }
  setEffort() { throw invalid('Choose the Cursor model variant in the model picker.'); }
  setMode(mode) {
    if (!MODES.some(m => m.value === mode)) throw invalid('Unknown Cursor mode.');
    this.permissionMode = mode;
    this.emit({ kind: 'status', permissionMode: mode });
    // (Says whether it applies now: { later: true } when the reply under way keeps Full access until it ends.)
    if (!this.turn) return { later: false };
    // Turned on while it waits for you: what it's asking is allowed now, and what it asks after.
    if (mode === 'full') {
      for (const [id, p] of this.pending) {
        if (p.method === 'session/request_permission' && p.params.options?.some(o => o.kind === 'allow_once')) this.answer(id, { decision: 'allow' });
      }
    } else if (this.activeMode === 'full') {
      this.emit(notice('info', 'This reply started with Full access and keeps it until it ends. Press Stop to end it now. The new setting applies from your next message.'));
      return { later: true };
    }
    return { later: false };
  }
  setModel(model) {
    if (!CURSOR_MODEL_ID.test(model) || (this.models.length && !this.models.some(m => m.value === model))) throw invalid('Choose a model offered by Cursor.');
    this.model = model;
    this.resolvedModel = model;
    this.emitModel();
  }
  recordEvent(ev) {
    ev.at = new Date().toISOString();
    this.cursor.append(this.record, ev);
    this.emit(ev);
  }
  send(text, images = [], { relay = false, onUnsent = null } = {}) {
    if (this.stopping || this.state === 'ended') throw invalid('Open the Cursor chat again to continue.');
    if (!String(text || '').trim() && !images.length) return;
    if (this.turn || this.snap.finishing || this.snap.queuePreparing) this.noteQueuedSnapshot();
    this.queue.push({ text, images, relay, onUnsent });
    if (!this.pending.size) this.setState('busy');
    this.flush();
  }
  steer(text) { this.send(text); }
  async connect() {
    const st = await this.cursor.ready(this.account.id);
    if (this.record.identity && this.record.identity !== st.identity) throw new Error('This chat belongs to a different Cursor account.');
    if (this.turn?.cancelled || this.stopping) throw new Error('Cursor stopped.');
    if (this.rpc && !this.rpc.closed && this.activeModel === this.model && this.activeMode === this.permissionMode) return;
    await this.disconnect();
    if (this.turn?.cancelled || this.stopping) throw new Error('Cursor stopped.');
    const args = [];
    if (this.model) args.push('--model', this.model);
    if (this.permissionMode === 'full') args.push('--force');
    else if (this.permissionMode !== 'agent') args.push('--mode', this.permissionMode);
    const p = this.cursor.spawn([...args, 'acp'], this.cwd, this.account.id);
    this.proc = p;
    const rpc = new AcpConnection(p, (method, params) => this.rpc === rpc ? this.serverRequest(method, params) : cancelled(), (method, params) => {
      if (this.rpc === rpc && !this.loading) this.update(method, params);
    });
    this.rpc = rpc;
    this.activeModel = this.model;
    this.activeMode = this.permissionMode;
    const init = await rpc.request('initialize', { protocolVersion: 1, clientInfo: { name: 'session-switcher', version: '1' }, clientCapabilities: {} });
    if (init.authMethods?.some(a => a.id === 'cursor_login')) await rpc.request('authenticate', { methodId: 'cursor_login' });
    if (init.protocolVersion !== 1) throw new Error('Cursor Agent reported an incompatible ACP version.');
    this.imageInput = !!init.agentCapabilities?.promptCapabilities?.image;
    const rawId = this.record.remoteId;
    const params = { cwd: this.cwd, mcpServers: this.cursorMcp || [] };
    this.loading = true;
    let session;
    try {
      session = rawId ? await rpc.request('session/load', { ...params, sessionId: rawId }) : await rpc.request('session/new', params);
      if (!rawId) {
        if (typeof session.sessionId !== 'string' || !session.sessionId) throw new Error('Cursor returned no session ID.');
        this.cursor.attach(this.record, session.sessionId);
      }
      if (session.modes && session.modes.currentModeId !== acpMode(this.activeMode)) {
        await rpc.request('session/set_mode', { sessionId: this.record.remoteId, modeId: acpMode(this.activeMode) });
      }
      if (session.models?.availableModels?.length) {
        this.models = session.models.availableModels.map(m => ({ value: m.modelId, label: m.name || m.modelId, description: m.description || '', efforts: [] }));
        this.resolvedModel = session.models.currentModelId;
        if (this.activeModel && this.activeModel !== this.resolvedModel) {
          await rpc.request('session/set_model', { sessionId: this.record.remoteId, modelId: this.activeModel });
          this.resolvedModel = this.activeModel;
        }
        this.emitModel();
      }
    } finally { this.loading = false; }
  }
  async flush() {
    if (this.turn || !this.queue.length || this.stopping || this.state === 'ended') return;
    if (this.waitForSnapshot(() => this.flush()) || this.waitForQueuedSnapshot(() => this.flush())) return;
    const q = this.queue.shift();
    const turn = { tools: new Map(), text: '', mid: null, cancelled: false };
    this.turn = turn;
    this.setState('busy');
    let ok = false, submitted = false, why = '';
    try {
      await this.connect();
      if (turn.cancelled) return;
      if (q.images.length && !this.imageInput) throw new Error('This Cursor Agent version cannot accept attached images over ACP.');
      const prompt = q.images.map(i => ({ type: 'image', mimeType: i.mediaType, data: i.data }));
      if (q.text) prompt.push({ type: 'text', text: q.text });
      this.recordEvent({ kind: 'user', text: clip(q.text || '', LIMITS.text), images: q.images.map(i => ({ src: `data:${i.mediaType};base64,${i.data}` })), local: true, ...(q.relay ? { relay: true } : {}) });
      if (!this.sessionAnnounced) { this.sessionAnnounced = true; this.onSession(this); }
      submitted = true;
      const result = await this.rpc.request('session/prompt', { sessionId: this.record.remoteId, prompt }, 0);
      turn.cancelled ||= result.stopReason === 'cancelled';
      ok = result.stopReason === 'end_turn';
      if (!ok && !turn.cancelled) why = `Cursor stopped: ${result.stopReason || 'unknown reason'}.`;
    } catch (err) {
      why = turn.cancelled ? '' : err.message;
      this.disconnect();
    } finally {
      try {
        this.finishText();
        this.finishTools();
        if (submitted) this.cursor.finishTurn();
        // Checked again as the reply ends, without waiting: a long reply doesn't make the next message wait for it.
        if (submitted && !this.stopping) this.cursor.ready(this.account.id, true).catch(() => {});
      } catch (err) {
        ok = false;
        why = [why, 'Could not save the Cursor conversation: ' + err.message].filter(Boolean).join('\n');
      }
      this.clearApprovals();
      if (!submitted) this.unsent(q, why || 'Cursor stopped before receiving this message.');
      if (why) this.emit(/quota|rate limit|usage limit/i.test(why) ? { kind: 'limit', text: why, resetsAt: null } : notice('warning', why));
      this.turn = null;
      this.emit({ kind: 'result', ok, interrupted: turn.cancelled, errors: why ? [why] : [], text: '' });
      if (!this.stopping) { this.setState(this.queue.length ? 'busy' : 'ready'); this.flush(); }
    }
  }
  finishText() {
    const t = this.turn;
    if (!t?.mid) return;
    const event = { kind: 'assistant', mid: t.mid, blocks: t.text ? [{ type: 'text', text: t.text }] : [] };
    t.mid = null; t.text = '';
    this.recordEvent(event);
  }
  update(method, params) {
    if (!this.turn || (params.sessionId && params.sessionId !== this.record.remoteId)) return;
    if (method === 'cursor/update_todos' || method === 'cursor/task' || method === 'cursor/generate_image') {
      const detail = params.filePath || params.description || (params.todos || []).map(t => `[${t.status}] ${t.content}`).join('\n');
      if (detail) this.emit(notice('info', clip(detail, LIMITS.text)));
      return;
    }
    if (method !== 'session/update') return;
    const u = params.update || {}, t = this.turn;
    if (u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk') {
      if (!t.mid) { t.mid = crypto.randomUUID(); this.emit({ kind: 'stream_start', mid: t.mid }); }
      const thinking = u.sessionUpdate === 'agent_thought_chunk';
      const text = u.content?.type === 'text' ? u.content.text : '';
      if (!thinking) t.text = clip(t.text + text, LIMITS.text);
      this.emit({ kind: 'delta', mid: t.mid, text: thinking ? '' : text, thinking });
    } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
      this.finishText();
      const id = u.toolCallId;
      const call = this.toolOf(id);
      learnTool(call, u);
      if (toolReady(call, u.status)) this.recordTool(call);
      if (u.status === 'completed' || u.status === 'failed') this.recordEvent({ kind: 'tool_result', toolUseId: id, result: toolResult(u) });
    }
  }
  toolOf(id) {
    const tools = this.turn.tools;
    if (!tools.has(id)) tools.set(id, { id, kind: '', title: '', input: {}, paths: [], recorded: false });
    return tools.get(id);
  }
  recordTool(call) {
    if (call.recorded) return;
    call.recorded = true;
    const block = { type: 'tool', id: call.id, ...toolView(call) };
    this.recordEvent({ kind: 'assistant', mid: crypto.randomUUID(), blocks: [block] });
    this.emit({ kind: 'tool_start', name: block.name, toolUseId: call.id });
  }
  // A turn that ended (stopped, crashed) before a tool's details arrived still shows that it was started.
  finishTools() {
    for (const call of this.turn?.tools.values() || []) if (call.kind || call.title) this.recordTool(call);
  }
  serverRequest(method, params) {
    if (!['session/request_permission', 'cursor/ask_question', 'cursor/create_plan'].includes(method)) throw Object.assign(new Error(`Unsupported Cursor request: ${method}`), { code: -32601 });
    if (!this.turn || this.turn.cancelled || this.stopping || (params.sessionId && params.sessionId !== this.record.remoteId)) return cancelled();
    const options = params.options || [], tool = params.toolCall || {};
    const req = crypto.randomUUID();
    const questions = method === 'cursor/ask_question' ? (params.questions || []).map(q => ({ question: q.prompt, header: params.title || '', multiSelect: !!q.allowMultiple, allowOther: false, options: q.options.map(o => ({ label: o.label, description: '' })) })) : null;
    const title = params.name || params.title || tool.title || 'Cursor requests permission';
    const asks = method === 'session/request_permission';
    let call = null;
    if (asks && tool.toolCallId) { call = this.toolOf(tool.toolCallId); learnTool(call, tool); }
    // (Full access switched on partway through a reply, or something --force still asks about.)
    const once = asks && this.permissionMode === 'full' ? options.find(o => o.kind === 'allow_once') : null;
    if (once) return { outcome: { outcome: 'selected', optionId: once.optionId } };
    const known = call && (call.kind === 'execute' || (changesFiles(call) && call.paths.length)) ? toolView(call) : null;
    const event = { kind: 'permission', requestId: req, toolName: questions ? 'AskUserQuestion' : method === 'cursor/create_plan' ? 'ExitPlanMode' : tool.title || 'Cursor tool', toolUseId: params.toolCallId || tool.toolCallId, title, view: { summary: one(title, 220), detail: clip(params.plan || stringContent(tool.content) || JSON.stringify(tool.rawInput || {}), LIMITS.toolDetail), detailKind: 'text' }, questions, canAlways: options.some(o => o.kind === 'allow_always'), defaultToNo: true };
    if (known) {
      Object.assign(event, { toolName: call.kind === 'delete' ? 'Delete' : known.name, title: null, reason: one(stringContent(tool.content), 300) || null, view: { summary: known.summary, detail: known.detail, detailKind: known.detailKind } });
    }
    if (event.canAlways) event.alwaysScope = 'saved in Cursor’s own allowlist, which can apply to other chats and projects too';
    return new Promise(resolve => {
      this.pending.set(req, { resolve, method, params, event });
      this.emit(event);
      if (this.pending.has(req)) { this.setState('waiting'); this.onChange(this); }
    });
  }
  answer(requestId, { decision, answers, message }) {
    const p = waitingRequest(this.pending, requestId);
    let outcome;
    if (p.method === 'cursor/create_plan') outcome = decision === 'deny' ? { outcome: 'rejected', reason: message || 'Declined' } : { outcome: 'accepted' };
    else if (p.method === 'cursor/ask_question') {
      const selections = (p.params.questions || []).map(q => {
        const value = answers?.[q.prompt], selected = Array.isArray(value) ? value : typeof value === 'string' && q.allowMultiple ? value.split(', ') : [value];
        return { questionId: q.id, selectedOptionIds: q.options.filter(o => selected.includes(o.label) || selected.includes(o.id)).map(o => o.id) };
      });
      if (decision !== 'deny' && selections.some(q => !q.selectedOptionIds.length)) throw invalid('Choose one of the options Cursor supplied for each question.');
      outcome = decision === 'deny' ? { outcome: 'skipped' } : { outcome: 'answered', answers: selections };
    } else {
      const kind = { allow: 'allow_once', always: 'allow_always', deny: 'reject_once' }[decision];
      const selected = p.params.options?.find(o => o.kind === kind);
      if (!selected && decision !== 'deny') throw invalid('Cursor did not offer that permission choice.');
      outcome = selected ? { outcome: 'selected', optionId: selected.optionId } : { outcome: 'cancelled' };
    }
    p.resolve({ outcome }); this.pending.delete(requestId);
    this.emit({ kind: 'permission_done', requestId, decision });
    this.setState(this.pending.size ? 'waiting' : 'busy');
    if (p.method === 'session/request_permission' && decision === 'deny' && message && String(message).trim()) {
      this.send(String(message).trim());
    }
  }
  clearApprovals() {
    for (const [requestId, p] of this.pending) { p.resolve(cancelled()); this.emit({ kind: 'permission_cancel', requestId }); }
    this.pending.clear();
  }
  unsent(q, reason) {
    if (q.onUnsent) q.onUnsent(reason);
    else this.emit({ kind: 'unsent', text: ownText(q.text), images: q.images, reason, request: { to: this.parentKey ? 'other' : 'me', kind: 'cursor' } });
  }
  disconnect() {
    const proc = this.proc;
    this.proc = null; this.rpc = null;
    if (!proc || proc.exitCode !== null || proc.signalCode) return Promise.resolve();
    const closed = new Promise(resolve => proc.once('close', resolve));
    killTree(proc);
    return closed;
  }
  interrupt() {
    this.interruptedAt = Date.now();
    for (const q of this.queue.splice(0)) this.unsent(q, 'You stopped Cursor before this message was sent.');
    this.clearApprovals();
    const t = this.turn;
    if (t) {
      t.cancelled = true;
      if (this.rpc && this.record.remoteId && !this.loading) {
        try { this.rpc.write({ method: 'session/cancel', params: { sessionId: this.record.remoteId } }); } catch { this.disconnect(); }
        setTimeout(() => { if (this.turn === t) this.disconnect(); }, 2000).unref();
      } else this.disconnect();
    } else this.setState('ready');
    return {};
  }
  stop() {
    if (this.state === 'ended') return this.exited;
    this.stopping = true;
    this.interrupt();
    Promise.resolve(this.disconnect()).finally(() => this.end(null));
    return this.exited;
  }
}
module.exports = { CursorChat, MODES, defaultMode };
