'use strict';
// A stand-in for Google's `agy` in its streaming mode (and, further down, its live session: `agy acp`), for tests: it reads one message per line and
// answers the way the real one does (recorded from agy 1.3.5). A message containing "write" makes it
// write a file; "run" makes it try a command, refused unless it was started with full access.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const args = process.argv.slice(2);
// Its other two answers: who it is, and which models it has (how the app knows it's signed in).
if (args[0] === '--version') { console.log('1.3.5'); process.exit(0); }
// Its own answer to /usage in print mode (recorded from agy 1.5.2): no turn, no conversation.
if (args[0] === '-p' && args[1] === '/usage') {
  const at = h => new Date(Date.now() + h * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
  const bucket = (id, name, window, left, h) => ({ id, name, window, remaining_fraction: left, reset_time: at(h) });
  console.log(JSON.stringify({ conversation_id: '', status: 'SUCCESS', response: 'Gemini Models\tWeekly Limit Remaining\t90%\n', duration_seconds: 0, num_turns: 0, usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
    command: { name: 'usage', data: { description: 'Within each group, models share a weekly limit and a 5-hour limit.', groups: [
      { name: 'Gemini Models', description: 'Models within this group: Gemini Flash, Gemini Pro', buckets: [bucket('gemini-weekly', 'Weekly Limit Remaining', 'weekly', 0.9, 140), bucket('gemini-5h', 'Five Hour Limit Remaining', '5h', 0.62, 3)] },
      { name: 'Claude and GPT models', description: 'Models within this group: Claude Opus, Claude Sonnet, GPT-OSS', buckets: [bucket('3p-weekly', 'Weekly Limit Remaining', 'weekly', 1, 160), bucket('3p-5h', 'Five Hour Limit Remaining', '5h', 1, 5)] },
    ] } } }));
  process.exit(0);
}
// Its look for a newer version of itself (the app takes it, hidden: quietUpdate in lib/gemini.js), noted for tests.
if (args[0] === 'update') {
  if (process.env.FAKE_AGY_UPDATES) fs.appendFileSync(process.env.FAKE_AGY_UPDATES, `${process.pid}\n`);
  console.log('⟳ Checking for updates... (current version 1.3.5)\n✓ You are already on the latest version.');
  process.exit(0);
}
if (args[0] === 'models') { console.log('gemini-4-argon-medium\tGemini 4 Argon (Medium)\ngemini-4-argon-high\tGemini 4 Argon (High)'); process.exit(0); }
if (args[0] === 'mcp' && args[1] === 'add') {
  const file = path.join(require('os').homedir(), '.gemini', 'config', 'mcp_config.json');
  let j = { mcpServers: {} };
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const rest = args.slice(2), spec = { disabled: false };
  while (rest[0] === '--env' || rest[0] === '--header') {
    const flag = rest.shift(), v = rest.shift();
    if (flag === '--env') (spec.env = spec.env || {})[v.slice(0, v.indexOf('='))] = v.slice(v.indexOf('=') + 1);
    else (spec.headers = spec.headers || {})[v.slice(0, v.indexOf(':'))] = v.slice(v.indexOf(':') + 1).trim();
  }
  const name = rest.shift();
  if (rest[0] === '--') rest.shift();
  if (/^https?:/.test(rest[0])) spec.serverUrl = rest[0]; else { spec.command = rest[0]; spec.args = rest.slice(1); }
  j.mcpServers[name] = spec;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(j, null, 2));
  console.log(`Added MCP server "${name}" (${spec.serverUrl ? 'http' : 'stdio'})`);
  process.exit(0);
}
// (Real agy 1.5.26's acp takes no --settings: it stops with this, so a test notices if the app passes one.)
if (args[0] === 'acp' && args.includes('--settings')) { process.stderr.write('Error: flags provided but not defined: -settings\n'); process.exit(1); }
if (args[0] === 'acp') acp(); else streamJson();

// Its streaming mode (`agy --input-format stream-json --output-format stream-json -p=`): the headless runs.
function streamJson() {
  // In the pretend computer (tests/fake-world.js) each new chat is its own conversation, kept where the real one keeps it.
  const inWorld = !!process.env.FAKE_AGY_WORLD;
  const conv = (args[args.indexOf('--conversation') + 1] && args.includes('--conversation')) ? args[args.indexOf('--conversation') + 1] : inWorld ? require('crypto').randomUUID() : 'conv-1234-5678';
  const keep = o => {
    if (!inWorld) return;
    const dir = path.join(require('os').homedir(), '.gemini', 'antigravity-cli', 'brain', conv, '.system_generated', 'logs');
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, 'transcript.jsonl'), `${JSON.stringify({ created_at: new Date().toISOString(), ...o })}\n`); } catch { /* it's only a record */ }
  };
  const full = args.includes('--dangerously-skip-permissions');
  const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : 'gemini-4-argon-medium';
  const out = o => process.stdout.write(`${JSON.stringify(o)}\n`);
  let step = 0;
  out({ event: 'init', conversation_id: conv, init: { model, cwd: process.cwd(), tools: ['run_command', 'write_to_file'], permission_mode: full ? 'always-proceed' : 'request-review' } });
  const su = o => out({ event: 'step_update', step_update: { conversation_id: conv, ...o } });
  readline.createInterface({ input: process.stdin }).on('line', line => {
    const msg = JSON.parse(line);
    const text = typeof msg.message.content === 'string' ? msg.message.content : msg.message.content.map(c => c.text).join('');
    su({ step_index: step++, state: 'DONE', step_type: 'user_input' });
    keep({ type: 'USER_INPUT', content: text });
    if (/slow/.test(text)) { su({ step_index: step++, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Working on it' }); return; }   // never finishes (for Stop)
    if (/quota/.test(text)) { out({ event: 'result', result: { conversation_id: conv, status: 'ERROR', error: 'RESOURCE_EXHAUSTED: You have exhausted your capacity on this model. Your quota will reset after 2h30m0s.', num_turns: 1 } }); return; }
    // "peek outside": a read outside the project. Real agy in Edit files can't ask, refuses it, says so on stderr and ends
    // the reply with nothing; with full access it reads.
    if (/peek outside/.test(text)) {
      const i = step++, p = { AbsolutePath: 'C:\\Users\\someone\\AppData\\Roaming\\notes.txt' };
      su({ step_index: i, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: p } });
      if (!full) {
        su({ step_index: i, state: 'ERROR', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: p } });
        process.stderr.write('jetski: no output produced — a tool required the "read_file" permission that headless mode cannot prompt for, so it was auto-denied. Add an allow-rule under permissions.allow in settings.json (e.g. read_file(<target>)).\n');
        out({ event: 'result', result: { conversation_id: conv, status: 'SUCCESS', response: '', num_turns: 1 } });
        return;
      }
      su({ step_index: i, state: 'DONE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: p, output: 'notes' } });
    }
    if (/write/.test(text)) {
      const i = step++;
      const target = path.join(process.cwd(), 'note.txt');
      su({ step_index: i, state: 'ACTIVE', step_type: 'tool', tool_name: 'write_to_file', tool_info: { name: 'write_to_file', parameters: { TargetFile: target } } });
      fs.writeFileSync(target, 'written by argon\n');
      su({ step_index: i, state: 'DONE', step_type: 'tool', tool_name: 'write_to_file', tool_info: { name: 'write_to_file', parameters: { TargetFile: target } } });
    }
    if (/run/.test(text)) {
      const i = step++;
      const p = { CommandLine: 'node --version' };
      su({ step_index: i, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: p } });
      if (full) su({ step_index: i, state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: p, output: 'v24.0.0\r\n' } });
      else {
        su({ step_index: i, state: 'ERROR', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: p, error: { type: 'TOOL_ERROR', message: 'permission check failed for command "node --version": user denied permission to run command:\nnode --version\nDo not attempt to circumvent this denial.' } } });
        process.stderr.write('jetski: no output produced — a tool required the "command" permission that headless mode cannot prompt for, so it was auto-denied.\n');
      }
    }
    const r = step++;
    su({ step_index: r, state: 'ACTIVE', step_type: 'agent_response', text_delta: `Echo: ${text}` });
    su({ step_index: r, state: 'DONE', step_type: 'agent_response', text_delta: '\n', usage: { input_tokens: 100, output_tokens: 7, cache_read_tokens: 20, total_tokens: 107 } });
    out({ event: 'result', result: { conversation_id: conv, status: 'SUCCESS', response: `Echo: ${text}\n`, num_turns: 1, usage: { input_tokens: 100, output_tokens: 7, cache_read_tokens: 20, total_tokens: 107 } } });
  });
}

// `agy acp`: the live session, Agent Client Protocol (JSON-RPC 2.0, one message a line), the way agy 1.5.27
// answers it (its steps and permission requests recorded from the real one, 2026-12-09). A prompt containing "run"
// asks permission for a command (v24.0.0 if allowed), "twice" asks for two commands at once, "browse" asks for the
// app’s own browser tool, "write" writes note.txt, "quota" fails out of quota, "crash" ends the process, and "slow"
// never ends until session/cancel. FAKE_AGY_ACP_LOG, when set, is a file each request it gets, and each answer to its
// own permission requests (method "answer"), is added to (one JSON a line). FAKE_AGY_ACP_STANDARD leaves out what agy
// adds to ACP's steps (their name and args), as a strictly standard agent would; FAKE_AGY_NO_IMAGE says it takes no pictures.
function acp() {
  const inWorld = !!process.env.FAKE_AGY_WORLD;
  const standard = !!process.env.FAKE_AGY_ACP_STANDARD;
  const send = o => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  const note = (method, params) => { if (process.env.FAKE_AGY_ACP_LOG) fs.appendFileSync(process.env.FAKE_AGY_ACP_LOG, `${JSON.stringify({ method, params, args })}\n`); };
  const keep = (conv, o) => {
    if (!inWorld) return;
    const dir = path.join(require('os').homedir(), '.gemini', 'antigravity-cli', 'brain', conv, '.system_generated', 'logs');
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, 'transcript.jsonl'), `${JSON.stringify({ created_at: new Date().toISOString(), ...o })}\n`); } catch { /* it's only a record */ }
  };
  const MODELS = { availableModels: [{ modelId: 'gemini-4-argon-medium', name: 'Gemini 4 Argon (Medium)' }, { modelId: 'gemini-4-argon-high', name: 'Gemini 4 Argon (High)' }], currentModelId: 'gemini-4-argon-medium' };
  const modes = id => ({ currentModeId: id, availableModes: [{ id: 'default' }, { id: 'accept-edits' }, { id: 'auto' }, { id: 'plan' }] });
  const sessions = new Map();   // id -> { mode, model }
  const asked = new Map();      // our request id -> resolve
  let nextAsk = 0, slow = null, calls = 0;
  const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
  // What it sends of a step: ACP's own fields, and (unless strictly standard) agy's name and args for it.
  const step = (c, extra = {}) => ({ toolCallId: c.toolCallId, ...(standard ? {} : { name: c.name, args: c.args }), ...extra, kind: c.kind, title: c.title, rawInput: c.args });
  const review = { antigravity: { autoReview: { decision: 'escalated', mode: 'accept-edits', trigger: { type: 'default_fallback' } } } };
  const ask = (sessionId, c) => new Promise(resolve => {
    const id = `perm-${++nextAsk}`;
    asked.set(id, resolve);
    send({ id, method: 'session/request_permission', params: { sessionId, toolCall: { sessionUpdate: 'tool_call', ...step(c, { status: 'pending' }) }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }], _meta: review } });
  });
  async function prompt(id, { sessionId, prompt: blocks }) {
    const text = (blocks || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const pics = (blocks || []).filter(b => b.type === 'image' && b.data && b.mimeType).length;
    keep(sessionId, { type: 'USER_INPUT', content: text });
    if (/quota/.test(text)) return send({ id, error: { code: -32603, message: 'RESOURCE_EXHAUSTED: You have exhausted your capacity on this model. Your quota will reset after 2h30m0s.' } });
    if (/crash/.test(text)) { update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Starting' } }); process.stderr.write('panic: something broke\n'); setTimeout(() => process.exit(3), 50); return undefined; }
    if (/slow/.test(text)) { update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Working on it' } }); slow = () => send({ id, result: { stopReason: 'cancelled' } }); return undefined; }
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking it over' } });
    if (/write/.test(text)) {
      const c = { toolCallId: `call-${++calls}`, name: 'write_to_file', args: { TargetFile: path.join(process.cwd(), 'note.txt'), CodeContent: 'written by argon\n' }, kind: 'edit', title: 'note.txt' };
      update(sessionId, { sessionUpdate: 'tool_call', ...step(c, { status: 'in_progress' }) });
      fs.writeFileSync(c.args.TargetFile, c.args.CodeContent);
      update(sessionId, { sessionUpdate: 'tool_call_update', ...step(c, { status: 'completed' }), rawOutput: 'Created file note.txt.', content: [{ type: 'content', content: { type: 'text', text: 'Created file note.txt.' } }] });
    }
    // A step that needs your OK, as real agy goes about it: the step, its "pending" update, the request; then (allowed
    // or not) "in_progress" and how it ended. Denied, it says so; answered "cancelled", it fails with no output and the
    // reply still goes on (both seen from agy 1.5.27).
    const asking = async (name, a, kind, title, output) => {
      const c = { toolCallId: `call-${++calls}`, name, args: a, kind, title };
      const done = (status, rawOutput, said) => update(sessionId, { sessionUpdate: 'tool_call_update', ...step(c, { status }), rawOutput, content: [{ type: 'content', content: { type: 'text', text: said } }] });
      update(sessionId, { sessionUpdate: 'tool_call', ...step(c, { status: 'in_progress' }) });
      update(sessionId, { sessionUpdate: 'tool_call_update', ...step(c, { status: 'pending' }), _meta: review });
      const answer = await ask(sessionId, c);
      const o = (answer && answer.outcome) || {};
      const ok = o.outcome === 'selected' && o.optionId === 'allow';
      if (ok) { update(sessionId, { sessionUpdate: 'tool_call_update', ...step(c, { status: 'in_progress' }) }); done('completed', { output, exit_code: 0 }, output); }
      else if (o.outcome === 'cancelled') done('failed', { output: '' }, '');
      else {
        update(sessionId, { sessionUpdate: 'tool_call_update', ...step(c, { status: 'in_progress' }) });
        const why = name === 'call_mcp_tool' ? `permission check failed for mcp "${a.ServerName}/${a.ToolName}": user denied permission for mcp(${a.ServerName}/${a.ToolName})` : `permission check failed for unsandboxed "${a.CommandLine}": user denied permission to run command:\n${a.CommandLine}`;
        const said = `${why}\nDo not attempt to circumvent this denial by rephrasing the command, using alternative tools/scripts (e.g. python, sh, curl), or accessing the same target resource. Proceed without performing this action.`;
        done('failed', said, said);
      }
      return ok;
    };
    const command = c => ({ CommandLine: c, WaitMsBeforeAsync: 5000, toolSummary: `Run ${c}` });
    if (/twice/.test(text)) await Promise.all([asking('run_command', command('node --version'), 'execute', 'node --version', 'v24.0.0\r\n'), asking('run_command', command('npm --version'), 'execute', 'npm --version', '11.0.0\r\n')]);
    else if (/run/.test(text)) await asking('run_command', command('node --version'), 'execute', 'node --version', 'v24.0.0\r\n');
    if (/browse/.test(text)) await asking('call_mcp_tool', { ServerName: 'app-browser', ToolName: 'tabs', Arguments: {} }, 'execute', 'MCP Tool tabs', '[]');
    // Latitude's one tool: a read (its arguments as JSON in a string, as agy sometimes sends them) and a post.
    if (/latread/.test(text)) await asking('call_mcp_tool', { ServerName: 'latitude', ToolName: 'run', Arguments: JSON.stringify({ category: 'postgres', tool: 'query', params: { sql: 'select 1' } }) }, 'execute', 'MCP Tool run', 'one row');
    if (/latpost/.test(text)) await asking('call_mcp_tool', { ServerName: 'latitude', ToolName: 'run', Arguments: { category: 'discord', tool: 'send-message', params: { text: 'hi' } } }, 'execute', 'MCP Tool run', 'sent');
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Echo: ${text}` } });
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: pics ? ` [${pics} picture${pics === 1 ? '' : 's'}]\n` : '\n' } });
    keep(sessionId, { type: 'PLANNER_RESPONSE', content: `Echo: ${text}` });
    // The same reply's count as the headless runs' (100 in, 20 of them from its cache, 7 out), the way ACP says it:
    // inputTokens leaves the cache reads out, and totalTokens counts them.
    update(sessionId, { sessionUpdate: 'usage_update', used: 107, size: 1000000 });
    return send({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 80, outputTokens: 7, cachedReadTokens: 20, cachedWriteTokens: 0, thoughtTokens: 3, totalTokens: 107 } } });
  }
  readline.createInterface({ input: process.stdin }).on('line', line => {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (!msg.method) { const r = asked.get(msg.id); if (r) { asked.delete(msg.id); note('answer', { id: msg.id, result: msg.result }); r(msg.result); } return; }
    note(msg.method, msg.params);
    const { id, method, params = {} } = msg;
    switch (method) {
      case 'initialize': return send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { ...(process.env.FAKE_AGY_NO_IMAGE ? {} : { image: true }), audio: true, embeddedContext: true }, mcpCapabilities: { http: true } }, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.27' }, authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }] } });
      case 'session/new': {
        const sid = inWorld ? require('crypto').randomUUID() : 'conv-1234-5678';
        sessions.set(sid, { mode: 'default', model: MODELS.currentModelId });
        return send({ id, result: { sessionId: sid, models: MODELS, modes: modes('default') } });
      }
      case 'session/load': {
        sessions.set(params.sessionId, { mode: 'default', model: MODELS.currentModelId });
        // It replays the conversation first (the chat already shows it).
        update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Old question' } });
        update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Old reply' } });
        return send({ id, result: { models: MODELS, modes: modes('default') } });
      }
      case 'session/set_mode': { const s = sessions.get(params.sessionId); if (s) s.mode = params.modeId; update(params.sessionId, { sessionUpdate: 'current_mode_update', currentModeId: params.modeId }); return send({ id, result: {} }); }
      case 'session/set_model': { const s = sessions.get(params.sessionId); if (s) s.model = params.modelId; return send({ id, result: {} }); }
      case 'session/prompt': return prompt(id, params).catch(err => send({ id, error: { code: -32603, message: err.message } }));
      case 'session/cancel': { const s = slow; slow = null; if (s) s(); return undefined; }
      default: return id !== undefined ? send({ id, error: { code: -32601, message: `Method not found: ${method}` } }) : undefined;
    }
  });
}
