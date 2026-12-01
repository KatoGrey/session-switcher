'use strict';
const { CURSOR_MODEL_ID } = require('./shared');
// What you chose for a chat, remembered: its mode (what it may do without asking), its model and
// effort, and the Codex helper paired with a Claude chat. Model picks also become the default
// across projects, separately for each provider.
//
//   chat-prefs.json  { projects: { <folder>: { claude: {...}, codex: {...} } },
//                      chats: { <chat id>: { mode, model, effort, companion } } }

const path = require('path');
const store = require('./store');

const KEYS = ['mode', 'model', 'effort', 'fast'];   // fast: 'on' (Codex's priority tier)
const MAX_CHATS = 4000;
const normCwd = p => { const x = String(p || '').replace(/[\\/]+$/, ''); return process.platform === 'win32' ? x.toLowerCase() : x; };
const clean = v => (typeof v === 'string' && v.length <= 120 && /^[\w.:\[\]-]+$/.test(v) ? v : null);

const cleanChoice = (value, provider, key) => provider === 'cursor' && key === 'model' && typeof value === 'string' && CURSOR_MODEL_ID.test(value) ? value : clean(value);

function createChatPrefs({ dataDir, log = () => {} }) {
  const file = path.join(dataDir, 'chat-prefs.json');
  let data = store.loadOwnJson(file, null, log) || {};
  // Kept by id: a map with no prototype, so an id like __proto__ is only ever a key of its own.
  const own = o => Object.assign(Object.create(null), o && typeof o === 'object' ? o : {});
  data = { projects: own(data.projects), chats: own(data.chats), modelDefaults: data.modelDefaults || {} };
  let timer = null;
  function save() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Forget the oldest chats once the list gets long; project defaults are kept.
      const ids = Object.keys(data.chats);
      if (ids.length > MAX_CHATS) ids.sort((a, b) => (data.chats[a].at || 0) - (data.chats[b].at || 0)).slice(0, ids.length - MAX_CHATS).forEach(id => delete data.chats[id]);
      try { store.writeJsonAtomic(file, data); } catch (err) { log(`Couldn’t save chat-prefs.json: ${err.message}`); }
    }, 250);
  }

  const chatOf = id => (id ? data.chats[String(id).toLowerCase()] || null : null);
  const projectOf = (cwd, provider) => ((data.projects[normCwd(cwd)] || {})[(['codex', 'ollama', 'gemini', 'cursor'].includes(provider) ? (provider === 'ollama' ? 'codex' : provider) : 'claude')]) || null;

  // A chat keeps its own choice; models then use your last explicit pick across projects.
  function get({ sessionId = null, cwd = null, provider = 'claude' } = {}) {
    const c = chatOf(sessionId) || {}, p = projectOf(cwd, provider) || {};
    const out = {};
    for (const k of KEYS) out[k] = c[k] || (k === 'model' && defaultModel(provider)) || p[k] || null;
    return out;
  }

  const defaultModel = provider => data.modelDefaults[provider] || null;
  function chooseModel(provider, model) {
    if (!['claude', 'codex', 'ollama', 'gemini', 'cursor'].includes(provider) || !cleanChoice(model, provider, 'model')) throw Object.assign(new Error('Choose a valid model.'), { status: 400 });
    data.modelDefaults[provider] = model;
    save();
    return model;
  }

  // Remembers a choice for the chat (if it has an id yet) and as the project's default.
  function set({ sessionId = null, cwd = null, provider = 'claude' } = {}, changes = {}) {
    const vals = {};
    for (const k of KEYS) if (k in changes) vals[k] = changes[k] === null ? null : cleanChoice(changes[k], provider, k);
    if (!Object.keys(vals).length) return;
    if (sessionId) {
      const id = String(sessionId).toLowerCase();
      const c = data.chats[id] || (data.chats[id] = {});
      for (const [k, v] of Object.entries(vals)) { if (v) c[k] = v; else delete c[k]; }
      c.at = Date.now();
    }
    if (cwd) {
      const key = normCwd(cwd);
      const p = data.projects[key] || (data.projects[key] = {});
      const prov = (['codex', 'ollama', 'gemini', 'cursor'].includes(provider) ? (provider === 'ollama' ? 'codex' : provider) : 'claude');
      const d = p[prov] || (p[prov] = {});
      for (const [k, v] of Object.entries(vals)) { if (v) d[k] = v; else delete d[k]; }
    }
    save();
  }

  // Done: a chat you've finished leaves the lists (it's under Done in its project) until it's used
  // again. Not done: one you brought back stays out of the automatic tidy-up for a while.
  function setDone(sessionId, on) {
    if (!sessionId) return;
    const id = String(sessionId).toLowerCase();
    const c = data.chats[id] || (data.chats[id] = {});
    if (on) { c.done = Date.now(); delete c.undone; } else { delete c.done; c.undone = Date.now(); }
    c.at = Date.now();
    save();
  }
  function doneMarks() {
    const out = Object.create(null);
    for (const [id, c] of Object.entries(data.chats)) if (c.done || c.undone) out[id] = { done: c.done || 0, undone: c.undone || 0 };
    return out;
  }
  // Headless or not, as you've said (lib/headless.js goes by how a chat began, and can be wrong: a script's
  // run you've taken over, or one of yours you'd rather keep with the runs). null: back to how it began.
  function setHeadless(sessionId, on) {
    if (!sessionId) return;
    const id = String(sessionId).toLowerCase();
    const c = data.chats[id] || (data.chats[id] = {});
    if (on === true || on === false) c.headless = on; else delete c.headless;
    c.at = Date.now();
    save();
  }
  // What you'd said about each (true, false, or null for nothing), so a change can be taken back exactly.
  const headlessSaid = ids => Object.fromEntries(ids.map(id => { const c = data.chats[String(id).toLowerCase()]; return [id, c && (c.headless === true || c.headless === false) ? c.headless : null]; }));
  function headlessMarks() {
    const out = new Map();
    for (const [id, c] of Object.entries(data.chats)) if (c.headless === true || c.headless === false) out.set(id, c.headless);
    return out;
  }
  // A chat and its partner (Codex in a Claude chat, or Claude in a Codex chat), both ways.
  function companionOf(sessionId) { const c = chatOf(sessionId); return c && c.companion ? c.companion : null; }
  // A chat's crew: its partner of each kind ({ codex: id, gemini: id }; a chat from before crews has
  // just its one companion, of the kind `kindOf` says).
  function crewOf(sessionId) { const c = chatOf(sessionId); return (c && c.crew) || {}; }
  // A partner is one of the chat's current ones; one it had before (it started a new conversation
  // since) is a chat of its own again.
  function parentOf(threadId) {
    const c = chatOf(threadId), lead = c && c.parent ? chatOf(c.parent) : null;
    const id = String(threadId).toLowerCase();
    const current = lead && (String(lead.companion || '').toLowerCase() === id || Object.values(lead.crew || {}).some(x => String(x).toLowerCase() === id));
    return current ? c.parent : null;
  }
  // kind: which assistant the partner is (a crew keeps one of each).
  function link(leadId, partnerId, kind = null) {
    if (!leadId || !partnerId) return;
    const a = String(leadId).toLowerCase(), b = String(partnerId).toLowerCase();
    (data.chats[a] || (data.chats[a] = {})).companion = partnerId;
    if (kind) data.chats[a].crew = { ...(data.chats[a].crew || {}), [kind]: partnerId };
    (data.chats[b] || (data.chats[b] = {})).parent = leadId;
    data.chats[a].at = data.chats[b].at = Date.now();
    save();
  }
  // Every chat that's another chat's partner (it lives inside that chat, not in the lists), by id.
  function partners() { const out = new Map(); for (const [id, c] of Object.entries(data.chats)) if (c.parent && parentOf(id)) out.set(id, c.parent); return out; }
  // When a chat last caught up on its partner (see lib/duo.js).
  function heard(sessionId) { const c = chatOf(sessionId); return c && c.heard ? c.heard : null; }
  function setHeard(sessionId, at) {
    if (!sessionId || !at) return;
    const id = String(sessionId).toLowerCase(), c = data.chats[id] || (data.chats[id] = {});
    c.heard = at; c.at = Date.now();
    save();
  }

  return { get, set, defaultModel, chooseModel, setDone, doneMarks, setHeadless, headlessSaid, headlessMarks, companionOf, crewOf, parentOf, link, partners, heard, setHeard, flush: () => { if (timer) { clearTimeout(timer); timer = null; store.writeJsonAtomic(file, data); } } };
}

module.exports = { createChatPrefs };
