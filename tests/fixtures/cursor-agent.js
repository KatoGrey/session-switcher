'use strict';

// Subprocess fixtures exercise the same stdin/stdout framing as the Windows CLI.
const { createInterface } = require('readline');
const args = process.argv.slice(2);
const write = msg => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
if (args.includes('--version')) console.log('test-cursor');
else if (args.includes('status')) console.log(JSON.stringify({ isAuthenticated: true, userInfo: { userId: 42, email: 'fixture@example.test' } }));
else if (args.includes('models')) console.log('auto - Auto (default)\nfixture - Fixture model');
else {
  let turn = null;
  const sessionId = 'b1edf11d-4a26-49fc-811c-5fdcabe3965c';
  const update = u => write({ method: 'session/update', params: { sessionId, update: u } });
  const finish = text => {
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    write({ id: turn, result: { stopReason: 'end_turn' } }); turn = null;
  };
  createInterface({ input: process.stdin }).on('line', line => {
    const m = JSON.parse(line), p = m.params || {};
    if (args.includes('mcp-fixture')) {
      if (m.method === 'initialize') write({ id: m.id, result: { protocolVersion: p.protocolVersion, serverInfo: { name: 'switcher-validation', version: '1' }, capabilities: { tools: {} } } });
      if (m.method === 'tools/list') write({ id: m.id, result: { tools: [{ name: 'read_fixture', description: 'Return the fixture verification word.', inputSchema: { type: 'object', properties: {} } }] } });
      if (m.method === 'tools/call') write({ id: m.id, result: { content: [{ type: 'text', text: process.env.SWITCHER_FIXTURE_WORD || 'fixture' }] } });
      if (m.method === 'ping') write({ id: m.id, result: {} });
      return;
    }
    switch (m.method) {
      case 'initialize': return write({ id: m.id, result: { protocolVersion: 1, authMethods: [{ id: 'cursor_login' }], agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } } });
      case 'authenticate': return write({ id: m.id, result: {} });
      case 'session/new':
      case 'session/load':
        if (p.sessionId && p.sessionId !== sessionId) return write({ id: m.id, error: { code: -32602, message: 'Wrong session' } });
        if (m.method === 'session/load') {
          update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'native question' } });
          update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'replayed history' } });
        }
        return write({ id: m.id, result: { sessionId, modes: { currentModeId: args.includes('ask') ? 'ask' : 'agent' } } });
      case 'session/set_mode': return write({ id: m.id, result: {} });
      case 'session/prompt':
        turn = m.id;
        if (p.prompt[0].text === 'fail') return process.exit(7);
        if (p.prompt[0].text === 'approve') {
          return write({ id: 101, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'tool1', title: 'Edit fixture' }, options: [{ kind: 'allow_once', optionId: 'unique-allow' }, { kind: 'reject_once', optionId: 'unique-deny' }] } });
        }
        if (p.prompt[0].text === 'question') return write({ id: 102, method: 'cursor/ask_question', params: { questions: [{ prompt: 'Pick a mode', id: 'mode', options: [{ id: 'ask', label: 'Read only' }] }] } });
        if (p.prompt[0].text === 'plan') return write({ id: 103, method: 'cursor/create_plan', params: { name: 'Fixture plan', plan: 'Review the test.' } });
        if (p.prompt[0].text === 'wait') return;
        // The order and fields real Cursor 2026.11.22 sends: details follow the announcement.
        if (p.prompt[0].text === 'files') {
          const at = name => require('path').join(process.cwd(), name);
          const call = (toolCallId, more) => update({ sessionUpdate: 'tool_call_update', toolCallId, ...more });
          update({ sessionUpdate: 'tool_call', toolCallId: 'r', kind: 'read', title: 'Read read.txt', status: 'pending', rawInput: { path: at('read.txt') }, locations: [{ path: at('read.txt') }] });
          call('r', { status: 'completed', rawOutput: { content: 'read me' } });
          update({ sessionUpdate: 'tool_call', toolCallId: 'e', kind: 'edit', title: 'Edit File', status: 'pending', rawInput: {} });
          call('e', { title: 'Edit made.txt', rawInput: { path: at('made.txt') }, locations: [{ path: at('made.txt') }] });
          call('e', { status: 'completed', content: [{ type: 'diff', path: at('made.txt'), oldText: '', newText: 'made' }] });
          update({ sessionUpdate: 'tool_call', toolCallId: 'd', kind: 'delete', title: 'Delete File', status: 'pending', rawInput: {} });
          call('d', { title: 'Delete gone.txt', rawInput: { path: at('gone.txt') }, locations: [{ path: at('gone.txt') }] });
          return write({ id: 104, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'd', kind: 'edit', title: 'Delete gone.txt', rawInput: {} }, options: [{ kind: 'allow_once', optionId: 'yes' }] } });
        }
        if (p.prompt[0].text?.endsWith('command')) {
          const command = 'node -e "' + ' '.repeat(5) + 'x'.repeat(300) + '" && echo tail';
          update({ sessionUpdate: 'tool_call', toolCallId: 'c', kind: 'execute', title: command, status: 'pending', rawInput: { command } });
          return write({ id: 105, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: 'c', title: command, content: [{ type: 'content', content: { type: 'text', text: 'Not in allowlist: node' } }] }, options: [{ kind: 'allow_once', optionId: 'yes' }] } });
        }
        return finish(p.prompt.map(x => x.type === 'image' ? x.mimeType : x.text).join(' '));
      case 'session/cancel': return write({ id: turn, result: { stopReason: 'cancelled' } });
      default:
        if (m.id === 104) { update({ sessionUpdate: 'tool_call_update', toolCallId: 'd', status: 'completed' }); return finish('done'); }
        if (m.id === 105) { update({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed', rawOutput: { exitCode: 1, stdout: '', stderr: 'failed here' } }); return finish('done'); }
        if ([102, 103].includes(m.id)) return finish(JSON.stringify(m.result.outcome));
        if (m.id === 101 && turn !== null) {
          update({ sessionUpdate: 'tool_call', toolCallId: 'tool1', kind: 'edit', title: 'Edit fixture', locations: [{ path: 'demo.txt' }] });
          update({ sessionUpdate: 'tool_call_update', toolCallId: 'tool1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'done' } }] });
          finish(m.result.outcome.optionId);
        }
    }
  });
}
