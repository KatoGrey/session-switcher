'use strict';
// A chat outside the app (a terminal, the desktop app) has replied once, not every time its transcript is
// written to. Claude Code goes on adding lines after a reply (what was used, who has it open); each one
// used to count as a new reply, so the chime rang and the chat came back unread every few seconds.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { tailActivity } = require('../lib/chat');

const APP = path.join(__dirname, '..');
const enc = cwd => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
// A whole throwaway home for a test copy of the app (on Windows its AppData too: without one, a PowerShell
// the app runs writes its cache into the folder it runs in).
function homeEnv(dir) {
  const env = { HOME: dir, USERPROFILE: dir, APPDATA: path.join(dir, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(dir, 'AppData', 'Local'), HOMEDRIVE: dir.slice(0, 2), HOMEPATH: dir.slice(2), CODEX_HOME: path.join(dir, '.codex'), CLAUDE_CONFIG_DIR: '' };
  if (process.platform !== 'win32') { delete env.HOMEDRIVE; delete env.HOMEPATH; }
  fs.mkdirSync(env.APPDATA, { recursive: true }); fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });
  return env;
}

// A transcript: a question, a reply written at replyAt, then Claude Code's own bookkeeping lines.
function writeTranscript(file, id, cwd, replyAt) {
  const line = o => JSON.stringify({ sessionId: id, cwd, version: '2.1.99', uuid: crypto.randomUUID(), ...o });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    line({ type: 'user', message: { role: 'user', content: 'Tidy the notes' }, timestamp: new Date(replyAt - 20000).toISOString() }),
    line({ type: 'assistant', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'text', text: 'Tidied them.' }] }, timestamp: new Date(replyAt).toISOString() }),
    line({ type: 'last-prompt', lastPrompt: 'Tidy the notes', timestamp: new Date(replyAt + 500).toISOString() }),
  ].join('\n') + '\n');
}
const bookkeeping = (file, id) => fs.appendFileSync(file, `${JSON.stringify({ type: 'session-owner', sessionId: id, timestamp: new Date().toISOString() })}\n`);

test('a transcript’s last reply keeps its own time, whatever is added after it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-replies-'));
  try {
    const file = path.join(dir, 'a.jsonl'), at = Date.now() - 60000;
    writeTranscript(file, 'a', dir, at);
    const first = tailActivity(file, fs.statSync(file));
    assert.equal(first.phase, 'idle');
    assert.equal(first.textAt, at);
    bookkeeping(file, 'a'); bookkeeping(file, 'a');
    assert.equal(tailActivity(file, fs.statSync(file)).textAt, at, 'lines that aren’t a reply don’t move it');
    fs.appendFileSync(file, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'And one more thing.' }] }, timestamp: new Date(at + 30000).toISOString() })}\n`);
    assert.equal(tailActivity(file, fs.statSync(file)).textAt, at + 30000, 'a new reply does');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the app lists a chat elsewhere as finished when it replied, not when its file last changed', { timeout: 60000 }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-replies-home-'));
  const cwd = path.join(home, 'Notes'); fs.mkdirSync(cwd, { recursive: true });
  const id = crypto.randomUUID(), file = path.join(home, '.claude', 'projects', enc(cwd), `${id}.jsonl`), at = Date.now() - 60000;
  writeTranscript(file, id, cwd, at);
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: APP, stdio: 'ignore',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SWITCHER_/.test(k))), ...homeEnv(home), SWITCHER_PORT: String(port), SWITCHER_DATA_DIR: path.join(home, 'data'), SWITCHER_NO_BROWSER: '1', SWITCHER_DRY_RUN: '1' },
  });
  t.after(async () => { proc.kill(); await sleep(500); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const base = `http://127.0.0.1:${port}`;
  let html = null;
  for (let i = 0; i < 100 && !html; i++) { try { html = await (await fetch(`${base}/`)).text(); } catch { await sleep(150); } }
  const token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
  const row = async () => {
    const r = await (await fetch(`${base}/api/activity`, { headers: { 'x-switcher-token': token } })).json();
    return (r.list || []).find(x => String(x.sessionId).toLowerCase() === id.toLowerCase());
  };
  let first = null;
  for (let i = 0; i < 40 && !first; i++) { first = await row(); if (!first) await sleep(250); }
  assert.ok(first, 'the chat is listed');
  assert.equal(first.finishedAt, at);
  await sleep(1100);
  bookkeeping(file, id);
  await sleep(1500);
  const after = await row();
  assert.equal(after.finishedAt, at, 'still the same reply after more lines');
});
