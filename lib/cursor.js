'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const { CursorChat, MODES, defaultMode } = require('./cursor-chat');
const { stripAnsi, clip, one, readHistory } = require('./chat');
const { loadOwnJson, writeJsonAtomic } = require('./store');
const sys = require('./system');

const ACCOUNT = { id: 'cursor', provider: 'cursor', name: 'Cursor' };
const notReady = msg => Object.assign(new Error(msg), { status: 409 });
const { CURSOR_MODEL_ID: modelId } = require('./shared');
function binary() {
  const dirs = sys.IS_WIN ? [path.join(process.env.LOCALAPPDATA || os.homedir(), 'cursor-agent')] : [path.join(os.homedir(), '.local', 'bin')];
  dirs.push(...String(process.env.PATH || '').split(path.delimiter).filter(Boolean));
  for (const name of sys.IS_WIN ? ['cursor-agent.exe', 'cursor-agent.ps1', 'agent.exe', 'agent.ps1'] : ['cursor-agent', 'agent']) {
    for (const dir of dirs) {
      const file = path.resolve(dir, name);
      try { if (fs.statSync(file).isFile()) return file; } catch { /* Keep looking in PATH. */ }
    }
  }
  return null;
}
function spawnAgent(args, cwd, accountId = 'cursor', { interactive = false } = {}) {
  const file = binary();
  if (!file) throw notReady('Install Cursor Agent in Setup → Assistants.');
  const env = sys.agentEnv();
  // The browser login belongs to the primary account. A named account always
  // requires its own credential and cannot fall back to the shared CLI login.
  for (const name of Object.keys(env)) if (/^CURSOR_(API_KEY|AUTH_TOKEN)$/i.test(name)) delete env[name];
  const key = accountId === 'cursor' ? null : process.env[variableFor(accountId)];
  if (accountId !== 'cursor') {
    if (!key) throw notReady(`Set ${variableFor(accountId)} to this account’s Cursor user API key and restart Switcher.`);
    env.CURSOR_API_KEY = key;
  }
  delete env.ELECTRON_RUN_AS_NODE;
  const opts = { cwd, env, stdio: interactive ? 'inherit' : 'pipe', detached: !interactive && !sys.IS_WIN, windowsHide: !interactive, shell: false };
  if (file.endsWith('.ps1')) return cp.spawn('powershell.exe', ['-NoProfile', ...(interactive ? [] : ['-NonInteractive']), '-ExecutionPolicy', 'Bypass', '-File', file, ...args], opts);
  return cp.spawn(file, args, opts);
}
function variableFor(id) {
  if (!/^cursor-[a-z0-9]{1,32}$/.test(id)) throw notReady('Unknown Cursor account.');
  return `SWITCHER_CURSOR_${id.slice(7).toUpperCase()}_KEY`;
}
function run(spawn, args, cwd, account, timeout = 25000, input = null) {
  return new Promise((resolve, reject) => {
    const p = spawn(args, cwd, account);
    let stdout = '', stderr = '';
    const t = setTimeout(() => { sys.killTree(p); reject(notReady('Cursor Agent did not respond in time.')); }, timeout);
    p.stdin.on('error', () => {});
    p.stdin.end(input);
    p.stdout.on('data', d => { stdout = (stdout + d).slice(-1000000); });
    p.stderr.on('data', d => { stderr = (stderr + d).slice(-16000); });
    p.on('error', err => { clearTimeout(t); reject(err); });
    p.on('close', code => { clearTimeout(t); resolve({ code, out: stripAnsi(stdout), err: stripAnsi(stderr) }); });
  });
}
function parseModels(text) {
  return text.split(/\r?\n/).flatMap(line => {
    // The CLI marks its choice as "(default)", "(current)" or both: "auto - Auto (current, default)".
    const m = line.trim().match(/^(\S+)\s+-\s+(.+?)(?:\s+\(((?:current|default)(?:,\s*(?:current|default))*)\))?$/i);
    return m && modelId.test(m[1]) ? [{ value: m[1], label: m[2], isDefault: /default/i.test(m[3] || ''), description: '', efforts: [] }] : [];
  });
}
function createCursor({ chats, getConfig, dataDir, spawn = spawnAgent, log = () => {}, onChange = () => {} }) {
  const dir = path.join(dataDir, 'cursor-chats'), index = path.join(dir, 'index.json');
  const rows = loadOwnJson(index, {}, log);
  const supplied = () => getConfig().cursor || {};
  const accounts = () => [ACCOUNT, ...(supplied().accounts || []).map(a => ({ ...a, provider: 'cursor' }))];
  const account = id => {
    const a = accounts().find(a => a.id === id);
    if (!a) throw notReady('This Cursor account is not configured.');
    return a;
  };
  const logins = new Map();
  const states = new Map(), checks = new Map(), catalogs = new Map(), modelChecks = new Map();
  function publicAccount(id) { return { ...account(id), signedIn: false, installed: null, checked: false, ...(states.get(id) || {}) }; }
  const defaultAccount = () => accounts().find(a => states.get(a.id)?.signedIn)?.id || ACCOUNT.id;
  function publicState() {
    const all = accounts().map(a => { const { identity, ...view } = publicAccount(a.id); return view; });
    return { ...all[0], login: [...logins.values()].map(x => ({ account: x.id, tool: x.tool, status: x.status })), enabled: !!supplied().enabled, accounts: all };
  }
  async function refreshAccount(id = 'cursor', { checkVersion = true } = {}) {
    account(id);
    if (checks.has(id)) return checks.get(id);
    const task = (async () => {
      const st = { installed: false, signedIn: false, checked: true, email: null, error: null, version: null };
      try {
        if (checkVersion || !states.get(id)?.installed) {
          const v = await run(spawn, ['--version'], os.homedir(), 'cursor');
          if (v.code !== 0) throw notReady('Cursor Agent version check failed.');
          st.version = one(v.out.trim(), 100);
        } else st.version = states.get(id).version;
        st.installed = true;
        if (id !== 'cursor') {
          const key = process.env[variableFor(id)];
          if (!key) throw notReady('Set ' + variableFor(id) + ' and restart Switcher.');
          const info = await fetch('https://api.cursor.com/v1/me', { headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(15000) });
          if (!info.ok) throw notReady('Cursor could not verify the user API key for ' + account(id).name + ' (HTTP ' + info.status + ').');
          const me = await info.json();
          if (!me.userId || !me.userEmail) throw notReady('Use a personal Cursor API key for this account.');
          st.identity = String(me.userId); st.email = me.userEmail; st.signedIn = true;
        } else {
          const r = await run(spawn, ['status', '--format', 'json'], os.homedir(), id);
          const data = JSON.parse(r.out);
          st.signedIn = data.isAuthenticated === true;
          st.email = st.signedIn && data.userInfo?.email || null;
          st.identity = st.signedIn ? String(data.userInfo?.userId || st.email || '') : '';
          if (st.signedIn && !st.identity) throw notReady('Cursor could not identify the signed-in account. Sign in again.');
        }
      } catch (err) { st.signedIn = false; st.error = err instanceof SyntaxError ? 'Cursor Agent returned an unreadable sign-in status. Update the CLI and check again.' : err.message; }
      if (st.identity !== states.get(id)?.identity || !st.signedIn) catalogs.delete(id);
      states.set(id, { ...st, checkedAt: Date.now() }); onChange();
      return publicAccount(id);
    })().finally(() => checks.delete(id));
    checks.set(id, task); return task;
  }
  async function ready(id = 'cursor', fresh = false) {
    if (!supplied().enabled) throw notReady('Turn on Cursor in Setup → Assistants.');
    const st = publicAccount(id);
    // Only a check that passed is reused: signing in works at once.
    const checked = !fresh && st.signedIn && Date.now() - st.checkedAt < 30000 ? st : await refreshAccount(id, { checkVersion: false });
    if (!supplied().enabled) throw notReady('Turn on Cursor in Setup → Assistants.');
    account(id);
    if (!checked.signedIn) throw notReady(checked.error || 'Sign in to Cursor from Setup → Assistants.');
    return checked;
  }
  function save() { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); writeJsonAtomic(index, rows, { keepBackup: true }); }
  const row = id => typeof id === 'string' && /^cursor-[\da-f-]{36}$/.test(id) ? rows[id] || null : null;
  function list() { return supplied().enabled ? Object.values(rows).map(({ remoteId, identity, ...r }) => ({ ...r, provider: 'cursor', autoTitle: r.title, active: false })) : []; }
  const transcript = id => path.join(dir, `${id}.jsonl`);
  function append(r, event) {
    if (!row(r.id)) return;
    const { seq, local, ...item } = event;
    fs.appendFileSync(transcript(r.id), JSON.stringify(item) + '\n', { mode: 0o600 });
    r.updated = Date.now();
    if (event.kind === 'user' && !event.relay) {
      r.lastPrompt = one(event.text, 180);
      if (!r.firstPrompt) { r.firstPrompt = r.lastPrompt; if (!r.renamed && r.title === 'New Cursor chat') r.title = one(r.firstPrompt, 90) || r.title; }
    }
    // The prompt is durable here. A failed index refresh must not offer it as an unsent draft.
    if (event.kind === 'user') {
      try { save(); } catch (err) { log('Could not update the Cursor chat index: ' + err.message); }
    }
  }
  function history(id, until = null) {
    const items = [], tools = new Map();
    if (row(id) && fs.existsSync(transcript(id))) {
      const cutoff = until ? Date.parse(until) : Infinity;
      for (const line of fs.readFileSync(transcript(id), 'utf8').split('\n')) {
        if (!line) continue;
        let item; try { item = JSON.parse(line); } catch { continue; }
        if (Date.parse(item.at) >= cutoff) continue;
        if (item.kind === 'tool_result') { const block = tools.get(item.toolUseId); if (block) block.result = item.result; }
        else {
          items.push(item);
          for (const b of item.blocks || []) if (b.type === 'tool') tools.set(b.id, b);
        }
      }
    }
    return { items, start: 0, cursor: null };
  }
  const api = {
    async page(id, until, cursor) {
      if (!row(id)) return { items: [], start: 0, cursor: null };
      try { return await readHistory(transcript(id), { until, cursor, format: 'cursor' }); }
      catch (err) { if (err.code === 'ENOENT') return { items: [], start: 0, cursor: null }; throw err; }
    },
    account, accounts, defaultAccount, ready, publicState, publicAccount, refreshAccount, list, row, history, append, spawn,
    known: id => !!row(id), models: (id = 'cursor') => catalogs.get(id)?.list || [],
    async refreshModels(id = 'cursor') {
      const st = await ready(id), cached = catalogs.get(id);
      if (cached && Date.now() - cached.at < 300000 && cached.identity === st.identity) return cached.list;
      const key = JSON.stringify([id, st.identity]);
      if (modelChecks.has(key)) return modelChecks.get(key);
      const job = (async () => {
        const r = await run(spawn, ['models'], os.homedir(), id);
        if (r.code) throw notReady('Cursor could not list models for this account.');
        const list = parseModels(r.out);
        if (states.get(id)?.identity !== st.identity) throw notReady('The Cursor account changed while listing models.');
        catalogs.set(id, { at: Date.now(), list, identity: st.identity });
        return list;
      })().finally(() => modelChecks.delete(key));
      modelChecks.set(key, job);
      return job;
    },
    beginLogin(args, cwd, id) {
      const tool = args[0] === 'mcp' ? args[2] : null;
      const key = JSON.stringify([id, cwd, tool]);
      if (logins.get(key)?.status === 'waiting') return;
      const entry = { id, tool, status: 'waiting' };
      logins.set(key, entry);
      run(spawn, args, cwd, id, 5 * 60000).then(r => { entry.status = r.code === 0 ? 'complete' : 'failed'; }, () => { entry.status = 'failed'; }).finally(() => {
        refreshAccount(id).catch(() => {}); onChange();
      });
      onChange();
    },
    finishTurn() { save(); },
    attach(r, remoteId) { r.remoteId = remoteId; save(); },
    rename(id, title) { const r = row(id); if (!r) throw notReady('Cursor chat not found.'); r.title = one(title, 120) || r.firstPrompt || 'New Cursor chat'; r.renamed = true; save(); return r.title; },
    preview(id) { return history(id).items.slice(-24).map(i => ({ role: i.kind === 'user' ? 'you' : 'cursor', text: clip(i.text || i.blocks?.map(b => b.text || '').filter(Boolean).join('\n') || '', 900), at: i.at })).filter(i => i.text).slice(-12); },
    async open({ cfg, cwd, sessionId = null, accountId, mode, model, title, folder, companion }) {
      let record = row(sessionId);
      if (sessionId && !record) throw notReady('This Cursor chat is no longer in the list.');
      const id = record?.accountId || accountId || defaultAccount();
      if (record && accountId && accountId !== id) throw notReady('Resume this chat with its original Cursor account.');
      const st = await ready(id);
      if (record && record.identity && st.identity !== record.identity) throw notReady('Sign back in to the Cursor account that owns this chat.');
      if (record && chats.bySession(record.id)) return chats.bySession(record.id);
      if (!MODES.some(m => m.value === (mode || 'agent'))) throw notReady('Unknown Cursor permission mode.');
      if (model && !modelId.test(model)) throw notReady('Invalid Cursor model ID.');
      if (!record) {
        record = { id: `cursor-${crypto.randomUUID()}`, cwd, accountId: id, identity: st.identity, updated: Date.now(), title: title || 'New Cursor chat' };
        rows[record.id] = record; save();
      }
      return chats.open({ Chat: CursorChat, cursor: api, cfg, cwd: record.cwd, account: account(id), record, sessionId, permissionMode: mode, model, title: record.title, folder, companion });
    },
  };
  return api;
}
module.exports = { createCursor, binary, spawnAgent, parseModels, run, variableFor, MODES, defaultMode, ACCOUNT, modelId };
