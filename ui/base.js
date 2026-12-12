'use strict';
/* Shared helpers, plan usage, what each running chat is doing, the data the hub shows, and keyed patching (live updates that leave hover, focus and typing alone). */

const TOKEN = window.TOKEN;
// A chat popped out into its own window (?chat=<id>&solo=1): just that chat, side by side with the rest.
const PAGE_ARGS = new URLSearchParams(location.search);
const SOLO = PAGE_ARGS.get('solo') === '1';
// One side of a split view (ui/split.js): such a chat, in a frame beside the main one.
const PANE = PAGE_ARGS.get('pane') === '1';
const canPopOut = () => !window.REMOTE && !window.Android && !SOLO;
function popOutChat(id) {
  if (!id) { toast('Send a message first.'); return; }
  const w = window.open(`/?chat=${encodeURIComponent(id)}&solo=1`, `ss-chat-${id}`, 'popup=yes,width=980,height=1040');
  if (!w) toast('The window was blocked. Allow pop-ups for Session Switcher, then try again.', 7000);
}
const RINGS = ['#c98a7c', '#9d8ce0', '#c58a4f', '#b9a3c9', '#d79bb6', '#cfc3a6'];
const CODEX_RING = '#6f97d8';
const GLYPHS = ['❖', '◈', '◆', '☘', '☾', '✥', '⚑', '⚔', '✧', '❝', '➤', '◉'];
const WORKING = new Set(['thinking', 'writing', 'tool', 'starting']);
const $ = id => document.getElementById(id);
const S = {
  accounts: [], projects: [], running: {}, live: {}, acct: null, view: 'hub', folder: null, dryRun: false,
  pins: new Set(), focused: new Map(), prefs: {}, hits: null, q: '', index: null, drawerId: null,
  activity: [], activityNotice: 'Checking chat activity…', usage: {}, connected: false, seen: {}, codex: null, worlds: {}, prompts: [], worldTab: 'chats',
};
const inApp = () => S.prefs.openIn !== 'terminal';
const liveOf = id => S.live[String(id).toLowerCase()] || null;

/* ---------- small helpers ---------- */
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } return null; }
try { S.pins = new Set(JSON.parse(store('pins') || '[]')); } catch { /* none */ }
try { S.seen = JSON.parse(store('seen') || '{}') || {}; } catch { S.seen = {}; }
S.recentProv = store('recentProv') || 'all';
const savePins = () => store('pins', JSON.stringify([...S.pins]));
// Favorite chats (pinned to the top of the sidebar), and sidebar sections you've folded away.
try { S.favs = new Set(JSON.parse(store('favChats') || '[]')); } catch { S.favs = new Set(); }
try { S.navFold = new Set(JSON.parse(store('navFold') || '[]')); } catch { S.navFold = new Set(); }
// Sections of the hub you've folded away, which account cards are open, and which assistant's chats
// the sidebar's project list counts.
try { S.hubFold = new Set(JSON.parse(store('hubFold') || '[]')); } catch { S.hubFold = new Set(); }
try { S.acctOpen = new Set(JSON.parse(store('acctOpen') || '[]')); } catch { S.acctOpen = new Set(); }
S.navProv = store('navProv') || 'all'; S.navQ = ''; S.projQ = '';
function togglePin(cwd) {
  const on = !S.pins.has(cwd);
  if (on) S.pins.add(cwd); else S.pins.delete(cwd);
  savePins(); renderNav();
  if (S.view === 'hub') renderHubLists(); else if (S.view === 'folder') renderPage();
  offerUndo(on ? `Pinned ${S.projects.find(p => p.cwd === cwd)?.name || 'it'} to the sidebar.` : 'Unpinned.', () => togglePin(cwd));
}
/* ---------- undo ---------- */
// Most things you do can be taken back for ten seconds: the toast's Undo, or Ctrl+Z (when you're not
// typing). One at a time: the newest.
const Undo = { run: null, until: 0 };
function offerUndo(msg, run, ms = 10000) {
  Undo.run = run; Undo.until = Date.now() + ms;
  toast(msg, ms, { label: 'Undo', run: () => takeBackLast() }, { id: 'undo' });
}
async function takeBackLast() {
  if (!Undo.run || Date.now() > Undo.until) return false;
  const run = Undo.run; Undo.run = null;
  toast.dismiss('undo');
  await run();
  return true;
}
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
  const el = document.activeElement;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;   // the text's own undo
  if (Undo.run && Date.now() <= Undo.until) { e.preventDefault(); wrap(takeBackLast)(); }
});
// Said to a screen reader, without taking focus or showing anything.
function announce(text) { const el = $('hubLive'); if (el) el.textContent = text; }
function toggleFav(id) {
  const k = String(id).toLowerCase(), on = !S.favs.has(k);
  if (on) S.favs.add(k); else S.favs.delete(k);
  store('favChats', JSON.stringify([...S.favs]));
  renderNav(); if (window.ChatUI && ChatUI.refreshFav) { ChatUI.refreshFav(); ChatUI.renderRail(); }
  offerUndo(on ? 'Pinned the chat to the sidebar.' : 'Unpinned the chat.', () => toggleFav(id));
}
const isFav = id => !!id && S.favs.has(String(id).toLowerCase());
window.toggleFav = toggleFav; window.isFav = isFav;
const isChatFocused = id => !!id && S.focused.has(String(id).toLowerCase());
function readChatFocus(view, cached = false) {
  if (!Array.isArray(view?.ids) || view.revision < S.chatFocus?.revision) return false;
  S.focused = new Map(view.ids.map(id => [id.toLowerCase(), id]));
  if (!cached) S.chatFocus = view;
  return true;
}
function refreshChatFocus(view) {
  if (!readChatFocus(view)) return;
  if (Boot.raw.state) Boot.raw.state.chatFocus = view;
  renderNav();
  window.ChatUI?.refreshFav();
  window.ChatUI?.renderRail();
}
async function setChatFocus(id, on, undo = true) {
  const savedId = S.focused.get(String(id).toLowerCase()) || id;
  const { chatFocus } = await api('/api/lite/chats', { ids: [savedId], patch: { focus: on } });
  if (!chatFocus) throw new Error('The server didn’t confirm the focus change. Reload the app and try again.');
  refreshChatFocus(chatFocus);
  if (undo) offerUndo(on ? 'Chat added to In focus.' : 'Chat removed from In focus.', () => setChatFocus(savedId, !on, false));
}
function openChatFromNav(id, { inWindow = false } = {}) {
  const [s] = sessionById(id), live = liveOf(id);
  if (!s) return live?.key && live.state !== 'ended' ? ChatUI.openKey(live.key) : toast('That chat isn’t in the list any more.');
  if (live) return ChatUI.open({ sessionId: s.id });
  if (isRunning(s.id)) return ChatUI.watch({ sessionId: s.id, source: 'terminal' });
  // A bookmark or draft explicitly asks for a place in the in-app chat.
  // Already running terminal sessions still use the watch view above.
  return inWindow || opensHere(s) ? ChatUI.open({ sessionId: s.id }) : openDrawer(s.id);
}

async function api(p, body, { signal } = {}) {
  let r;
  try {
    r = await fetch(p, { method: body ? 'POST' : 'GET', headers: { 'X-Switcher-Token': TOKEN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal });
  } catch {
    signal?.throwIfAborted();
    throw Object.assign(new Error(window.REMOTE ? 'Can’t reach your PC. Check it’s on with Session Switcher running, and that you’re on your home Wi-Fi (or Tailscale, when you’re away).' : 'Session Switcher isn’t running. Start it again from its shortcut or “Start Claude Switcher.bat”.'), { offline: true });
  }
  const j = await r.json().catch(() => ({ error: 'Unexpected answer from the app.' }));
  if (r.status === 403 && (j.reason === 'stale' || !j.error)) { location.reload(); throw new Error('Reloading…'); }
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { reason: j.reason, status: r.status });
  return j;
}

/* ---------- one live connection per window ---------- */
// A browser keeps at most six connections open to one address, across all its windows, and a stream
// holds one all the time it's open. So a window's chats all come over its one connection (lib/streams.js).
// A ChatStream looks like an EventSource for one chat. If the app on the other end is an older copy, or
// the connection can't be made, each opens its own after all, as they used to.
const Live = { id: `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`, mux: false, direct: false, n: 0, subs: new Map() };
class ChatStream {
  constructor(key, after = 0) {
    Object.assign(this, { key, last: Number(after) || 0, sub: `s${++Live.n}`, on: {}, onerror: null, closed: false, own: null });
    Live.subs.set(this.sub, this);
    this.start();
  }
  addEventListener(name, fn) { (this.on[name] = this.on[name] || []).push(fn); if (this.own) this.own.addEventListener(name, fn); }
  fire(name, data) { for (const fn of this.on[name] || []) fn({ data }); }
  start() {
    if (this.closed || this.own) return;
    if (Live.mux) { api('/api/chat/watch', { stream: Live.id, sub: this.sub, key: this.key, after: this.last }).catch(err => { if (!err.offline && err.status !== 409 && this.onerror) this.onerror(err); }); return; }
    if (!Live.direct) return;   // once the window's connection has said which
    this.own = new EventSource(`/api/chat/events?key=${encodeURIComponent(this.key)}&token=${TOKEN}&after=${this.last}`);
    for (const [name, fns] of Object.entries(this.on)) for (const fn of fns) this.own.addEventListener(name, fn);
    this.own.onerror = e => { if (this.onerror) this.onerror(e); };
  }
  close() {
    if (this.closed) return;
    this.closed = true; Live.subs.delete(this.sub);
    if (this.own) this.own.close();
    else if (Live.mux) api('/api/chat/unwatch', { stream: Live.id, sub: this.sub }).catch(() => {});
  }
}
const liveChat = (key, after) => new ChatStream(key, after);
function liveAttach(es) {
  const route = (name, e) => {
    const nl = e.data.indexOf('\n'), [sub, seq] = e.data.slice(0, nl).split(' '), x = Live.subs.get(sub);
    if (!x) return;
    if (Number(seq)) x.last = Number(seq);
    x.fire(name, e.data.slice(nl + 1));
  };
  es.addEventListener('c', e => route('chat', e));
  es.addEventListener('ch', e => route('hello', e));
  es.addEventListener('cr', e => route('replayed', e));
  // Connected, or back after a drop: every chat asks again, from where it had got to.
  es.addEventListener('mux', () => { Live.mux = true; Live.direct = false; clearTimeout(Live.wait); for (const x of Live.subs.values()) x.start(); });
  const direct = () => { if (Live.mux || Live.direct) return; Live.direct = true; for (const x of Live.subs.values()) x.start(); };
  es.addEventListener('open', () => { clearTimeout(Live.wait); Live.wait = setTimeout(direct, 1500); });
  es.addEventListener('error', () => { if (Live.mux) Live.mux = false; else direct(); });
}

// toast(msg, ms, action, opts): ui/toasts.js. Errors are said at once, and stay a little longer.
function wrap(fn) { return async (...args) => { try { return await fn(...args); } catch (err) { if (err.message !== 'Reloading…') toast(err.message, 9000, null, { tone: 'error' }); if (err.reason) reload().catch(() => {}); } return undefined; }; }

/* ---------- copying ---------- */
// Copies text wherever the app runs. The clipboard API only works on a secure page (the PC's own
// window); phone access is plain http on the home network, where phones refuse it. There the
// browser's older copy command still works, and if even that's refused, a sheet opens with the text
// selected, to copy by hand. Phones only allow copying during a tap, so call this straight from one.
// what: the toast to show (null: none), for ms. Resolves true when it copied.
function copyText(text, what = 'Copied.', ms = 1600) {
  text = String(text ?? '');
  const done = () => { if (what) toast(what, ms); return true; };
  if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(done, () => (legacyCopy(text) ? done() : copySheet(text)));
  }
  return Promise.resolve(legacyCopy(text) ? done() : copySheet(text));
}
function legacyCopy(text) {
  const active = document.activeElement, sel = document.getSelection(), ranges = [];
  for (let i = 0; i < sel.rangeCount; i++) ranges.push(sel.getRangeAt(i));
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  // Out of sight; 16px so an iPhone doesn't zoom in on it.
  ta.style.cssText = 'position:fixed;top:0;left:-9999px;width:2em;height:2em;padding:0;border:0;opacity:0;font-size:16px';
  copyHost().appendChild(ta);
  let ok = false;
  // Only a box that really has focus is copied from; otherwise the command "works" and copies nothing.
  try { ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, text.length); ok = document.activeElement === ta && document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  sel.removeAllRanges(); for (const r of ranges) sel.addRange(r);
  if (active && active !== document.body && active.focus) active.focus({ preventScroll: true });
  return ok;
}
// Where that box goes: inside the window that's open, if one is. An open modal window (the file viewer, a sheet)
// makes everything outside it unreachable, so a box in the page behind it can't take focus.
function copyHost() {
  const a = document.activeElement, mine = a && a.closest ? a.closest('dialog[open]') : null;
  if (mine) return mine;
  // Nothing in one has focus: the open modal window on top, which is the one at the middle of the screen if any is.
  const modal = [...document.querySelectorAll('dialog[open]')].filter(d => { try { return d.matches(':modal'); } catch { return false; } });
  const mid = document.elementFromPoint(innerWidth / 2, innerHeight / 2), atMid = mid && mid.closest('dialog[open]');
  return (atMid && modal.includes(atMid) ? atMid : modal.pop()) || document.body;
}
// The last resort: the text in a sheet, selected. In a text box, a phone's Select all keeps to the box.
function copySheet(text) {
  let d = $('copyDlg');
  if (!d) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="copyDlg" class="copy-dlg" aria-labelledby="copyT"><div class="setup-head"><h3 id="copyT">Copy this</h3><button type="button" class="icon" data-copy-close aria-label="Close">✕</button></div>
      <p class="copy-hint">This device didn’t let the app copy it for you. Press and hold the text, choose Select all, then Copy.</p><textarea id="copyTa" readonly spellcheck="false"></textarea>
      <div class="d-row"><button type="button" class="btn" data-copy-all>Select all</button><button type="button" class="btn prime" data-copy-close>Done</button></div></dialog>`);
    d = $('copyDlg');
    d.addEventListener('click', e => {
      if (e.target === d || e.target.closest('[data-copy-close]')) d.close();
      else if (e.target.closest('[data-copy-all]')) { const ta = $('copyTa'); ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); }
    });
  }
  const ta = $('copyTa');
  ta.value = text;
  if (!d.open) d.showModal();
  ta.scrollTop = 0; ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, text.length);
  return false;
}

// A saga theme's own words for a piece of text (theme.js); other themes keep the text as it is.
const voice = (text, vars) => Look.say(text, vars);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hash = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const glyphFor = name => GLYPHS[hash(name) % GLYPHS.length];
const initial = s => (String(s).trim()[0] || '?').toUpperCase();
const plural = (n, w, many) => `${n} ${n === 1 ? w : (many || `${w}s`)}`;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const nword = (n, cap = true) => { const w = n < WORDS.length ? WORDS[n] : String(n); return cap ? w : w.toLowerCase(); };
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24); if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  return fmtDate(DATE_FMT.day, t);
}
const agoL = t => { const v = ago(t); return /^[A-Z][a-z]{2} \d/.test(v) ? v : v.toLowerCase(); };
// The formats, made once: toLocale…String with options builds a new formatter on every call (about 60 µs each), and the
// clocks and "2 min ago"s are redrawn every second. (The same text as before.)
const DATE_FMT = { day: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }), stamp: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), clock: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }), weekday: new Intl.DateTimeFormat(undefined, { weekday: 'short' }) };
// (A date that isn't one reads as before, "Invalid Date", rather than throwing as a formatter does.)
const fmtDate = (f, t) => { const d = new Date(t); return isNaN(d) ? String(d) : f.format(d); };
const stamp = t => fmtDate(DATE_FMT.stamp, t);
const clock = t => fmtDate(DATE_FMT.clock, t);
function dur(ms, withSeconds) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return withSeconds ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
// "6:12 PM", "tomorrow 9:48 AM", "Sat 9:48 PM" or "Oct 14".
function when(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const now = new Date(), day = 864e5;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= midnight && t < midnight + day) return clock(t);
  if (t >= midnight + day && t < midnight + 2 * day) return `tomorrow ${clock(t)}`;
  if (t > now.getTime() && t < midnight + 7 * day) return `${fmtDate(DATE_FMT.weekday, d)} ${clock(t)}`;
  return fmtDate(DATE_FMT.day, d);
}
const current = () => S.accounts.find(a => a.id === S.acct) || S.accounts[0];
const ringOf = a => RINGS[Math.max(0, S.accounts.indexOf(a)) % RINGS.length];
// Codex accounts: the main one plus any extra ChatGPT or Ollama accounts. S.codex is the active one
// (new Codex chats run as it); S.codex.accounts lists them all. Each keeps a Codex-family color.
const CODEX_RINGS = [CODEX_RING, '#5fc4c9', '#8f7fe0', '#7fb79a', '#c9a24c'];
const codexAccts = () => (S.codex ? (S.codex.accounts && S.codex.accounts.length ? S.codex.accounts : [S.codex]) : []);
const codexAcct = id => codexAccts().find(x => x.id === id) || null;
const codexRing = id => CODEX_RINGS[Math.max(0, codexAccts().findIndex(x => x.id === id)) % CODEX_RINGS.length];
async function setCodexActive(id) {
  if (!S.codex || !id || S.codex.id === id || !codexAcct(id)) return;
  const r = await api('/api/codex/active', { id });
  S.codex = r.codex; renderAll();
}
const GEMINI_RING = '#c38ae0';
const ringById = id => { if (cursorAcct(id)) return 'var(--cursor)'; if (id === 'gemini') return GEMINI_RING; if (codexAcct(id)) return codexRing(id); const a = S.accounts.find(x => x.id === id); return a ? ringOf(a) : 'var(--ash-2)'; };
// A Claude account, or Codex shown as an account (for headers and the usage chip).
const acctById = id => (cursorAcct(id) || (id === 'gemini' && S.gemini ? { id: 'gemini', name: 'Gemini', email: null, plan: 'Google AI plan', signedIn: !!S.gemini.signedIn, gemini: true } : codexAcct(id) ? (x => ({ id: x.id, name: x.name, email: x.email, plan: x.plan, signedIn: x.signedIn, codex: true }))(codexAcct(id)) : S.accounts.find(x => x.id === id) || null));
const codexReady = () => !!(S.codex && S.codex.enabled && S.codex.signedIn);
const isCodex = s => !!(s && s.provider === 'codex');
// Gemini (Google's Antigravity CLI): its own chats, in their projects with the rest.
const isGemini = s => !!(s && s.provider === 'gemini');
const geminiReady = () => !!(S.gemini && S.gemini.enabled && S.gemini.signedIn);
// Gemini's account line: set up or not, how much of the plan is left (its 5-hour and weekly windows,
// as usage under "gemini", from Antigravity's own /usage), and any model that ran out and when it's back.
// An Antigravity CLI too old to say how much is left shows only the models that ran out.
const geminiStatus = () => { const g = S.gemini || {}; return !g.enabled ? 'Turned off in Setup' : g.installed === false ? 'Antigravity CLI not installed' : g.checked && !g.signedIn ? 'Not signed in' : !g.checked ? 'Checking…' : `Google AI plan${g.models ? ` · ${g.models} models` : ''}`; };
const geminiLimits = () => (S.gemini && S.gemini.limits) || [];
const geminiUsage = () => { const u = usageOf('gemini'); return u && u.data && u.data.available ? u.data : null; };
const geminiOut = l => `${l.label} ran out${l.resetsAt ? `, back ${when(l.resetsAt)}` : ''}`;
function geminiQuotaCell() {
  const L = geminiLimits();
  if (!geminiReady()) return `<span class="ac-win"><small>Account</small><b>${esc(geminiStatus())}</b></span>`;
  if (!L.length) return '<span class="ac-win"><small>Quota</small><b>Not run out</b><i>Google AI plan</i></span>';
  return `<span class="ac-win hot"><small>Out of quota</small><b>${esc(L[0].label)}${L.length > 1 ? ` +${L.length - 1}` : ''}</b>${L[0].resetsAt ? `<i>resets ${esc(when(L[0].resetsAt))}</i>` : '<i>reset time not given</i>'}</span>`;
}
// An OpenClaw agent's session (a Discord channel, a cron run…): listed with the rest, read-only here.
const isOpenClaw = s => !!(s && s.provider === 'openclaw');
const cursorReady = () => !!(S.cursor?.enabled && S.cursor.accounts?.some(a => a.signedIn));
const cursorAcct = id => S.cursor?.accounts?.find(a => a.id === id);
const provOf = s => (s?.provider === 'cursor' ? 'cursor' : isCodex(s) ? 'codex' : isGemini(s) ? 'gemini' : isOpenClaw(s) ? 'openclaw' : 'claude');
// The same rule as lib/cursor-chat.js defaultMode.
const cursorDefault = () => S.prefs.cursorMode || (S.prefs.claudeMode === 'bypassPermissions' ? 'full' : 'agent');
// New Gemini chats (lib/fullaccess.js geminiDefault): the mode set for them, else like Claude's.
const geminiDefault = () => (['plan', 'accept-edits', 'full'].includes(S.prefs.geminiMode) ? S.prefs.geminiMode : S.prefs.claudeMode === 'bypassPermissions' || S.prefs.claudeMode === 'dontAsk' ? 'full' : 'accept-edits');
const CURSOR_MODE_NAMES = { full: 'Full access', agent: 'Agent', plan: 'Plan', ask: 'Ask (read only)' };
// Where a chat opens: in this window, unless you chose terminals (Setup). Cursor's always open here.
const opensHere = s => inApp() || s?.provider === 'cursor';
const PROV_TITLE = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor', openclaw: 'OpenClaw' };
const canLaunch = a => !!a && a.signedIn && a.lock.ok;
const isRunning = id => !!S.running[String(id).toLowerCase()];
function highlight(text, q) {
  // Match the original words. Even "amp" or "lt" must never match part of an HTML entity.
  const terms = String(q || '').trim().split(/\s+/).slice(0, 8).filter(t => t.length > 1)
    .sort((a, b) => b.length - a.length).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return esc(text);
  return String(text ?? '').split(new RegExp(`(${terms.join('|')})`, 'gi'))
    .map((s, i) => i % 2 ? `<mark>${esc(s)}</mark>` : esc(s)).join('');
}
// Done chats: ones you marked done (until they're used again), and, with tidy-up on, ones with
// nothing new for a while. They leave every list; each project keeps them under Done.
function isDoneChat(s) {
  if (!s || (S.running && S.running[String(s.id).toLowerCase()]) || (S.live && Object.values(S.live).some(c => c.sessionId && c.sessionId.toLowerCase() === s.id.toLowerCase()))) return false;
  const m = (S.doneMarks || {})[s.id.toLowerCase()] || {};
  if (m.done && (s.updated || 0) <= m.done + 60000) return true;
  const days = (S.prefs && S.prefs.autoDone) || 0;
  return !!days && Date.now() - Math.max(s.updated || 0, m.undone || 0) > days * 864e5;
}
// Headless runs: chats a script or another agent started (`claude -p`, the Agent SDK, `codex exec`; the PC
// marks them, lib/headless.js). Unless Setup says otherwise they're out of every list but their own (the
// sidebar's Headless runs and its page, ui/headless.js) and each project's, where they're folded away. (Imperial and
// Rebel keep their sidebar and pages as they are: there, they stay with your chats.)
const headlessApart = () => !(S.prefs && S.prefs.headlessApart === false) && !(typeof Look === 'object' && Look.theme().family === 'saga');
// A running one that isn't open in this app (it's working or finished somewhere else): not on Active now,
// and never "your turn"; one that needs your OK still shows.
const tucked = x => !!(x && x.headless && x.source !== 'app' && headlessApart());
// Any chats at all, done ones and headless runs included.
const hasChats = p => !!((p.sessions || []).length || (p.done || []).length || (p.headless || []).length);
// Each project's chats in three: yours (sessions), done, and headless runs (empty when they stay with yours).
function sortDone() {
  const apart = headlessApart();
  S.hlApart = apart;   // as the lists are sorted now (ui/headless.js sorts them again when the look changes family)
  for (const p of S.projects) {
    const all = (p.sessions || []).concat(p.done || [], p.headless || []).sort((a, b) => (b.updated || 0) - (a.updated || 0));
    p.done = all.filter(isDoneChat);
    p.headless = apart ? all.filter(x => x.headless && !isDoneChat(x)) : [];
    p.sessions = all.filter(x => !isDoneChat(x) && !(apart && x.headless));
  }
}
// Every headless run that isn't done, newest first, each with its project.
function allHeadless() { const all = []; for (const p of S.projects) for (const s of p.headless || []) all.push([s, p]); return all.sort((a, b) => (b[0].updated || 0) - (a[0].updated || 0)); }
async function setChatDone(id, done, quiet = false) {
  const r = await api('/api/chat/done', { id, done });
  S.doneMarks = r.doneMarks || {};
  if (!done) { const m = S.doneMarks[id.toLowerCase()]; if (m) m.undone = Date.now(); }
  sortDone(); renderAll();
  if (quiet) return;
  offerUndo(done ? 'Done. It’s off the lists; find it under Done in its project, and it comes back if it’s used again.' : 'Back on the lists.', () => setChatDone(id, !done, true));
}
function allSessions() { const all = []; for (const p of S.projects) for (const s of p.sessions) all.push([s, p]); return all; }
// A chat by its id: from an index built once per list (the sidebar and Today ask for one chat after
// another), checked to still be where it was; else, as before, by looking through every project.
let byId = { of: null, map: null };
function sessionById(id) {
  const want = String(id || '').toLowerCase();
  if (byId.of !== S.projects) {
    const map = new Map();
    for (const p of S.projects) for (const s of p.sessions.concat(p.done || [], p.headless || [])) { const k = String(s.id).toLowerCase(); if (!map.has(k)) map.set(k, [s, p]); }
    byId = { of: S.projects, map };
  }
  const hit = byId.map.get(want);
  if (hit && S.projects.includes(hit[1]) && (hit[1].sessions.includes(hit[0]) || (hit[1].done || []).includes(hit[0]) || (hit[1].headless || []).includes(hit[0]))) return hit;
  for (const p of S.projects) { const s = p.sessions.concat(p.done || [], p.headless || []).find(x => x.id.toLowerCase() === want); if (s) return [s, p]; }
  return [null, null];
}
const lastLine = t => { const parts = String(t || '').trim().split(/\n\s*\n/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean); return parts.length ? parts[parts.length - 1] : ''; };
// Markdown as plain text for a one-line preview: emphasis, code marks, headings and links go; an
// asterisk that's part of the words (A*, 2*3) stays.
const plainMd = t => String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/(\*\*|__)(.+?)\1/g, '$2')
  .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2').replace(/^\s{0,3}(#{1,6}|>)\s*/gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();

const ICON = {
  lock: '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.4" fill="currentColor"/><path d="M5.2 7V5.2a2.8 2.8 0 015.6 0V7" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  more: '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="4" cy="9" r="1.5" fill="currentColor"/><circle cx="9" cy="9" r="1.5" fill="currentColor"/><circle cx="14" cy="9" r="1.5" fill="currentColor"/></svg>',
  caret: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5L6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/* ---------- usage ---------- */
const SPAN = { fiveHour: 5 * 3600e3, week: 7 * 864e5 };
const usageOf = id => S.usage[id] || null;
const leftOf = w => (w && typeof w.used === 'number' ? Math.max(0, Math.round(100 - w.used)) : null);
function elapsed(w, span) {
  if (!w || !w.resetsAt) return null;
  const rem = Date.parse(w.resetsAt) - Date.now();
  if (!(rem >= 0)) return null;
  return Math.min(1, Math.max(0, 1 - rem / span));
}
// At the rate this window has been used so far, does it run out before it resets?
function paceOf(w, span) {
  const t = elapsed(w, span);
  if (t === null || t < 0.08 || !(w.used > 2) || w.used >= 100) return null;
  const spent = t * span, rate = w.used / spent, toReset = Date.parse(w.resetsAt) - Date.now();
  const toLimit = (100 - w.used) / rate;
  return toLimit < toReset ? { runsOut: Date.now() + toLimit, early: toReset - toLimit } : { projected: Math.min(100, Math.round(w.used + rate * toReset)) };
}
// The window that limits you first: the one with less left.
function binding(u) {
  if (!u || !u.data || !u.data.available) return null;
  const f = u.data.fiveHour, w = u.data.week;
  const fl = leftOf(f), wl = leftOf(w);
  if (fl === null && wl === null) return null;
  if (wl !== null && (fl === null || wl < fl)) return { key: 'week', label: 'this week', short: 'week', w, left: wl };
  return { key: 'fiveHour', label: 'five-hour window', short: '5 hr', w: f, left: fl };
}
const hot = left => left !== null && left <= 15;

// The dials draw themselves once, the first time the hub shows them.
let dialsDrawn = false;
function arc(r, frac, cls, width, key) {
  const c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac || 0)), k = `arc ${cls}${dialsDrawn ? '' : ' draw'}`;
  return `<circle class="track" cx="100" cy="100" r="${r}" stroke-width="${width}"/>${f > 0 ? `<circle ${key ? Roll.attrs('arc', key, f.toFixed(4), k) : `class="${k}"`} style="--c:${c.toFixed(2)}" cx="100" cy="100" r="${r}" stroke-width="${width}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - f)).toFixed(2)}" transform="rotate(-90 100 100)"/>` : ''}`;
}
function polar(r, frac) { const a = frac * 2 * Math.PI - Math.PI / 2; return [100 + r * Math.cos(a), 100 + r * Math.sin(a)]; }
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
// id: whose it is, so its number rolls and its rings sweep when they change (ui/numbers.js).
function dialSvg(u, id) {
  const d = u && u.data && u.data.available ? u.data : null;
  const f = d && d.fiveHour, w = d && d.week;
  const fl = leftOf(f), wl = leftOf(w);
  let ticks = '';
  for (let i = 0; i < 7; i++) { const [x1, y1] = polar(92.5, i / 7), [x2, y2] = polar(97, i / 7); ticks += `<line class="tick major" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`; }
  for (let i = 0; i < 7; i++) { const [x, y] = polar(106, (i + 0.5) / 7); ticks += `<text class="rn" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${ROMAN[i]}</text>`; }
  for (let i = 0; i < 5; i++) { const [x1, y1] = polar(76.5, i / 5), [x2, y2] = polar(80.5, i / 5); ticks += `<line class="tick" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`; }
  const now = (r, frac) => { if (frac === null) return ''; const [x, y] = polar(r, frac); return `<circle class="now" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4"/>`; };
  const fe = elapsed(f, SPAN.fiveHour), we = elapsed(w, SPAN.week);
  const big = (key, v) => (id ? Roll.count(`${id}:${key}`, v) : v);
  const center = fl !== null
    ? `<text class="lbl" x="100" y="80">five hours</text><text class="big ${hot(fl) ? 'hot' : ''}" x="100" y="113">${big('5h', fl)}%</text><text class="lbl" x="100" y="131">left</text>`
    : wl !== null
    ? `<text class="lbl" x="100" y="80">this week</text><text class="big ${hot(wl) ? 'hot' : ''}" x="100" y="113">${big('wk', wl)}%</text><text class="lbl" x="100" y="131">left</text>`
    : `<text class="lbl" x="100" y="96">usage</text><text class="lbl" x="100" y="112">not known yet</text>`;
  return `<svg class="dial ${d ? '' : 'unknown'}" viewBox="-14 -14 228 228" role="img" aria-label="${d ? [fl !== null ? `Five-hour window ${fl}% left` : '', wl !== null ? `week ${wl}% left` : ''].filter(Boolean).join(', ') : 'Usage not known yet'}">
    ${ticks}
    ${arc(86, w ? w.used / 100 : 0, `week ${hot(wl) ? 'hot' : ''}`, 7, id && `${id}:wk`)}
    ${arc(68, f ? f.used / 100 : 0, `five ${hot(fl) ? 'hot' : ''}`, 10, id && `${id}:5h`)}
    <circle class="face" cx="100" cy="100" r="58"/>
    ${now(86, we)}${now(68, fe)}
    ${center}
  </svg>`;
}
// A small two-ring dial: inner is the five-hour window, outer is the week.
function miniDial(id, size = 22) {
  const u = usageOf(id), d = u && u.data && u.data.available ? u.data : null;
  // Each ring sweeps to a new value when it changes (ui/numbers.js).
  const ring = (r, frac, color, width, key) => { const c = 2 * Math.PI * r; const f = Math.max(0, Math.min(1, frac || 0)); return `<circle cx="20" cy="20" r="${r}" fill="none" style="stroke:rgb(var(--c-2a242e))" stroke-width="${width}"/>${f > 0 ? `<circle${Roll.attrs('arc', `${id}:${key}`, f.toFixed(4))} cx="20" cy="20" r="${r}" fill="none" style="stroke:${color}" stroke-width="${width}" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - f)).toFixed(2)}" transform="rotate(-90 20 20)"/>` : ''}`; };
  return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">${ring(16.5, d && d.week ? d.week.used / 100 : 0, 'rgb(var(--c-7a3530))', 4.5, 'wk')}${ring(9.5, d && d.fiveHour ? d.fiveHour.used / 100 : 0, 'rgb(var(--c-d08072))', 5, '5h')}</svg>`;
}
// One line for headers: "36% left of the five-hour window, resets 6:12 PM".
function usageLine(id, { short = false } = {}) {
  const u = usageOf(id);
  if (!u) return '';
  if (!u.data) return u.error ? 'Usage unavailable' : 'Checking usage…';
  if (!u.data.available) return '';
  const b = binding(u); if (!b) return '';
  if (b.left <= 0) return `Limit reached${b.w.resetsAt ? `, resets ${when(b.w.resetsAt)}` : ''}`;
  return short ? `${b.left}% left · ${b.short}` : `${b.left}% left ${b.key === 'week' ? 'this week' : 'in five hours'}${b.w.resetsAt ? `, resets ${when(b.w.resetsAt)}` : ''}`;
}

/* ---------- what each running chat is doing ---------- */
const seenKey = x => (x.sessionId ? `s:${String(x.sessionId).toLowerCase()}` : `k:${x.key}`);
const isSeen = x => (S.seen[seenKey(x)] || 0) >= (x.finishedAt || 0) - 1500;
function markSeen(x) {
  if (!x) return;
  const k = seenKey(x);
  if ((S.seen[k] || 0) >= (x.finishedAt || Date.now()) - 1500) return;
  S.seen[k] = Date.now();
  const cutoff = Date.now() - 3 * 864e5;
  for (const [key, t] of Object.entries(S.seen)) if (t < cutoff) delete S.seen[key];
  store('seen', JSON.stringify(S.seen));
  renderLive(); renderNav();
}
// approve | question | terminal-wait | reply | working | quiet | ended: a chat on its own.
function ownStatus(x) {
  if (x.phase === 'waiting') return (x.pending || []).some(p => p.question) ? 'question' : 'approve';
  if (x.phase === 'waiting-terminal') return 'terminal-wait';
  if (WORKING.has(x.phase)) return 'working';
  // Its reply is done, but work it started runs on in the background: at work until that's back.
  if (x.background && x.background.length && x.phase !== 'ended') return 'working';
  if (x.phase === 'ended') return 'ended';
  // Being kept at it: between check-ins, nothing's waiting on you.
  if (x.keep) return 'working';
  if (x.finishedAt && (x.source === 'app' || x.lastText) && !isSeen(x)) return 'reply';
  return 'quiet';
}
// A chat with its partner (Codex in it, or Claude): whichever of the two is further along the list
// above, so a chat reads "at work" while its partner works, and "needs your OK" when its partner does.
const STATUS_RANK = { approve: 0, question: 0, 'terminal-wait': 1, working: 2, reply: 3, quiet: 4, ended: 5 };
function statusOf(x) {
  const own = ownStatus(x), p = x.partner ? ownStatus(x.partner) : null;
  return p && STATUS_RANK[p] < STATUS_RANK[own] ? p : own;
}
// Running chats get their partner attached (it stays a row of its own too, for the cards that ask you).
function withPartners(list) {
  for (const x of list) if (!x.parentKey) x.partner = (x.key && list.find(y => y.parentKey === x.key)) || null;
  return list;
}
const NEEDS = new Set(['approve', 'question', 'terminal-wait']);
const waitsOnYou = x => NEEDS.has(ownStatus(x)) || ownStatus(x) === 'reply';
// Waiting on you: each one that asks (a partner too: its card has its question); at work and quiet:
// each chat once, with its partner.
// (A headless run somewhere else is on its own list, ui/headless.js: here only when it needs your OK.)
const awaiting = () => S.activity.filter(x => waitsOnYou(x) && (!tucked(x) || NEEDS.has(ownStatus(x))))
  .sort((a, b) => (NEEDS.has(ownStatus(b)) - NEEDS.has(ownStatus(a))) || ((b.finishedAt || b.lastEventAt || 0) - (a.finishedAt || a.lastEventAt || 0)));
// On the everyday lists of what's open (Active now, the chat window's side list, a project's Now): a headless
// run somewhere else only while it needs you, or while you're looking at it.
const onLists = x => !tucked(x) || NEEDS.has(ownStatus(x)) || !!(window.ChatUI && ChatUI.isOpen() && ChatUI.isViewing && ChatUI.isViewing(x));
const atWork = () => S.activity.filter(x => !x.parentKey && !tucked(x) && !waitsOnYou(x) && statusOf(x) === 'working');
const quietOpen = () => S.activity.filter(x => !x.parentKey && !tucked(x) && !waitsOnYou(x) && (statusOf(x) === 'quiet' || statusOf(x) === 'ended'));
const asked = x => /\?["”’)\]]*\s*$/.test(lastLine(x.lastText));
const VERB_NOW = { Bash: 'Running', PowerShell: 'Running', Read: 'Reading', Write: 'Writing', Edit: 'Editing', MultiEdit: 'Editing', NotebookEdit: 'Editing', Glob: 'Finding', Grep: 'Searching', WebFetch: 'Fetching', WebSearch: 'Searching', Agent: 'Delegating', Task: 'Delegating', TodoWrite: 'Planning', TaskCreate: 'Planning', TaskUpdate: 'Planning', Artifact: 'Publishing', AskUserQuestion: 'Asking' };
function wantsTo(p) {
  if (!p) return 'Wants your OK';
  switch (p.toolName) {
    case 'Bash': case 'PowerShell': return 'Wants to run a command';
    case 'Edit': case 'MultiEdit': return 'Wants to edit a file';
    case 'Write': return 'Wants to write a file';
    case 'WebFetch': return 'Wants to open a web page';
    case 'WebSearch': return 'Wants to search the web';
    default: return window.CMDR_TOOLS && CMDR_TOOLS[p.toolName] ? `Wants to ${CMDR_TOOLS[p.toolName]}` : `Wants to use ${p.toolName}`;
  }
}
function focusPreview(w, state) {
  let text = '';
  if (state === 'question') {
    const p = w.pending?.find(request => request.question);
    text = p?.questions?.[0]?.question || p?.title || '';
  } else if (state === 'approve') {
    const p = w.pending?.[0];
    text = p?.detail || p?.summary || p?.title || '';
  } else if (state === 'working' && w.phase === 'tool' && (w.tool || w.detail)) {
    text = (VERB_NOW[w.tool] || 'Using') + ' ' + (w.detail || w.tool);
  } else if (state === 'reply') {
    text = plainMd(lastLine(w.lastText));
  }
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line ? '<small class="focus-preview">' + esc(line.length > 160 ? line.slice(0, 159) + '…' : line) + '</small>' : '';
}
function whereOf(x) {
  const as = x.accountId ? `<span class="ring" style="--ring:${ringById(x.accountId)}"></span>as ${esc(x.accountName || '')}` : '';
  const place = x.leftover ? 'finishing from before the restart' : x.source === 'terminal' ? 'in a terminal' : x.source === 'elsewhere' ? 'in another app' : '';
  return [x.folder ? esc(x.folder) : '', place, as].filter(Boolean).join(', ');
}
function sparkSvg(spark) {
  if (!spark || !spark.length) return '';
  const max = Math.max(1, ...spark);
  return `<svg class="spark" width="${spark.length * 4}" height="22" viewBox="0 0 ${spark.length * 4} 22" aria-hidden="true">${spark.map((v, i) => { const h = v ? Math.max(2, Math.round(20 * Math.min(1, v / max))) : 1; return `<rect x="${i * 4}" y="${22 - h}" width="2.6" height="${h}" rx="1"/>`; }).join('')}</svg>`;
}
const keyOf = x => x.key || `s:${x.sessionId}`;
// Lists that keep their order: each row gets its place the first time it shows up and keeps it, so
// a list doesn't reshuffle every time a chat in it does something (and you can click what you aimed
// at). New rows join at the end; a row that disappears keeps its place for two minutes, in case it's
// back (a chat restarting, say). idsOf gives a row's names (a running chat: its key and its session).
const PLACES = new Map();
function keepOrder(name, list, idsOf) {
  let places = PLACES.get(name);
  if (!places) PLACES.set(name, places = new Map());
  const now = Date.now(), seen = new Set();
  let next = 0;
  for (const p of places.values()) next = Math.max(next, p.n);
  const placeOf = x => {
    const ids = idsOf(x).filter(Boolean);
    const p = ids.map(id => places.get(id)).find(Boolean) || { n: ++next, gone: 0 };
    p.gone = 0;
    for (const id of ids) { places.set(id, p); seen.add(id); }
    return p.n;
  };
  const out = list.map(x => [placeOf(x), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  for (const [id, p] of places) if (!seen.has(id)) { if (!p.gone) p.gone = now; else if (now - p.gone > 120000) places.delete(id); }
  return out;
}
const activityIds = x => [x.key, x.sessionId && `s:${String(x.sessionId).toLowerCase()}`];
const findActivity = k => S.activity.find(x => keyOf(x) === k) || null;
// Chats you closed stay off the lists: one this app ran for good (that run is over; opening it again
// starts a new one), one in a terminal or another app until it does something new.
S.closed = new Map();
const closedKey = x => x.key || `s:${String(x.sessionId).toLowerCase()}`;
function isClosed(x) {
  if (x.parentKey && S.closed.has(x.parentKey)) return true;
  const t = S.closed.get(closedKey(x));
  return t !== undefined && !(!x.key && (x.lastEventAt || 0) > t);
}
const openOnly = list => list.filter(x => !isClosed(x));
function closeOff(x) {
  const now = Date.now();
  for (const [k, t] of S.closed) if (now - t > 864e5) S.closed.delete(k);
  S.closed.set(closedKey(x), now);
  S.activity = openOnly(S.activity);
  renderLive(); renderNav();
}
function openActivity(x) {
  if (!x) return;
  markSeen(x); if (x.partner) markSeen(x.partner);
  if (window.Split && Split.shows(x)) return splitFocus({ key: x.key, sessionId: x.sessionId });   // it's beside you already
  // A partner opens inside the chat it works in.
  if (x.source === 'app' && x.parentKey) return ChatUI.openKey(x.parentKey);
  if (x.source === 'app') return ChatUI.openKey(x.key);
  return ChatUI.watch({ sessionId: x.sessionId, source: x.source });
}

/* ---------- data ---------- */
// Each loader takes what to show (from the last time, for an instant start) or asks the PC.
const Boot = { raw: {} };
async function loadState(pre) {
  const j = pre || await api('/api/state');
  Boot.raw.state = j;
  if (!readChatFocus(j.chatFocus, !!pre) && S.chatFocus) Boot.raw.state.chatFocus = S.chatFocus;
  S.accounts = j.accounts; S.dryRun = j.dryRun; S.platform = j.platform; S.prefs = j.prefs; S.index = j.index; S.appVersion = j.appVersion; S.shell = j.shell || null; S.firstRun = !!j.firstRun; S.codex = j.codex || null; S.gemini = j.gemini || null; S.cursor = j.cursor || null; S.reopen = j.reopen || []; S.restart = j.restart || { pending: false }; S.update = !!j.update; S.pid = j.pid || null;
  const saved = store('acct');
  if (!S.accounts.some(a => a.id === S.acct)) S.acct = S.accounts.some(a => a.id === saved) ? saved : S.accounts[0].id;
}
async function loadSessions(pre) {
  const { running, live, ...j } = pre || await api('/api/sessions');
  Boot.raw.sessions = j;
  S.projects = j.projects; S.root = j.root;
  // Older startup caches also held the processes and open chats from that launch.
  S.running = pre ? {} : running || {}; S.live = pre ? {} : live || {};
  S.doneMarks = j.doneMarks || {};
  sortDone();
  // A pin, or the page you were on, from when its folder was written another way (C:/x for C:\\x) still finds its project.
  const sameDir = x => String(x).replace(/\//g, '\\').toLowerCase();
  const found = x => S.projects.some(p => p.cwd === x) ? null : S.projects.find(p => sameDir(p.cwd) === sameDir(x));
  for (const pin of [...S.pins]) { const p = found(pin); if (p) { S.pins.delete(pin); S.pins.add(p.cwd); savePins(); } }
  if (S.view === 'folder' && S.folder && found(S.folder)) S.folder = found(S.folder).cwd;
  if (S.view === 'folder' && !S.projects.some(p => p.cwd === S.folder)) S.view = 'hub';
}
function applyActivity(list) {
  S.activity = withPartners(keepOrder('running', openOnly(list), activityIds));
  S.activityNotice = '';
}
async function loadActivity() {
  try { applyActivity((await api('/api/activity')).list); }
  catch (err) {
    if (S.activityNotice) S.activityNotice = 'Chat activity unavailable';
    throw err;
  }
}
async function loadUsage(pre) {
  const [j, sp] = pre || await Promise.all([api('/api/usage'), api('/api/usage/chats').catch(() => null)]);
  Boot.raw.usage = [j, sp];
  S.usage = j.usage || {};
  if (sp) S.spent = sp.byAccount || {};   // what used each account's window, chat by chat
  if (!pre) forecastLimit();
}
// The limit forecast: when the account you're working as will run out within the hour at this pace,
// a heads-up, once per window, with the account that has the most room.
function forecastLimit() {
  const a = current(), u = a && usageOf(a.id), d = u && u.data;
  if (!d || !d.available) return;
  for (const [k, label] of [['fiveHour', 'five-hour window'], ['week', 'week']]) {
    const w = d[k], p = paceOf(w, SPAN[k]);
    if (!p || !p.runsOut || p.runsOut - Date.now() > 3600e3) continue;
    const once = `forecast:${a.id}:${k}:${w.resetsAt}`;
    if (store(once)) return;
    store(once, '1');
    const alt = typeof headroomPick === 'function' ? headroomPick() : null;
    toast(`At this pace, ${a.name}’s ${label} runs out around ${when(new Date(p.runsOut).toISOString())}, ${dur(p.early)} before it resets.${alt ? ` ${alt.a.name} has ${alt.r}% left.` : ''}`, 12000, alt ? { label: `Work as ${alt.a.name}`, run: () => useAccount(alt.a.id) } : null);
    return;
  }
}
// Instant start: the hub as it was last time, drawn at once, then brought up to date (a few seconds
// with many chats). Kept on this device; too big to keep, and it simply isn't.
function saveBootCache() {
  if (!Boot.raw.state || !Boot.raw.sessions) return;
  try { localStorage.setItem('boot-cache', JSON.stringify({ at: Date.now(), v: S.appVersion, ...Boot.raw })); } catch { try { localStorage.removeItem('boot-cache'); } catch { /* no room */ } }
}
async function bootFromCache() {
  let c = null;
  try { c = JSON.parse(localStorage.getItem('boot-cache') || 'null'); } catch { c = null; }
  if (!c || !c.state || !c.sessions || Date.now() - c.at > 7 * 864e5) return false;
  try {
    await loadState(c.state); await loadSessions(c.sessions);
    if (c.usage) await loadUsage(c.usage);
    document.body.classList.add('from-cache');
    renderAll();
    return true;
  } catch { return false; }
}
async function reload() {
  await loadState();
  await Promise.all([loadSessions(), loadActivity().catch(() => {}), loadUsage().catch(() => {}), loadOrganize()]);
  renderAll();
  document.body.classList.remove('from-cache');
  saveBootCache();
  if (S.drawerId) openDrawer(S.drawerId, true);
}

/* ---------- keyed patching, so live updates don't disturb hover, focus or typing ---------- */
function patch(container, items, keyFn, htmlFn, emptyHtml = '') {
  if (!container) return;
  const want = items.map(it => ({ k: keyFn(it), h: htmlFn(it).trim() }));
  const sig = want.map(w => `${w.k}\u0001${w.h}`).join('\u0002') || `empty:${emptyHtml}`;
  if (container._sig === sig) return;
  container._sig = sig;
  if (!want.length) { container.innerHTML = emptyHtml; return; }
  const old = new Map();
  for (const el of [...container.children]) { if (el.dataset && el.dataset.k) old.set(el.dataset.k, el); else el.remove(); }
  const active = document.activeElement;
  let prev = null;
  for (const w of want) {
    let el = old.get(w.k);
    // A card you're typing in stays as it is until you're done (no caret jumps, no lost input).
    const typingIn = el && active && el.contains(active) && active.matches('textarea, input[type="text"]') && !!active.value;
    if (!typingIn && (!el || el._h !== w.h)) {
      const t = document.createElement('template'); t.innerHTML = w.h;
      const n = t.content.firstElementChild; n.dataset.k = w.k; n._h = w.h;
      if (el) {
        // Carry over anything typed into a quick reply, and keep focus where it was. (Words typed for one
        // request on a card, a note for Deny say, never carry over to another one.)
        const oi = el.querySelector('textarea, input[type="text"]'), ni = n.querySelector('textarea, input[type="text"]');
        const hadFocus = active && el.contains(active);
        const focusAttr = hadFocus && active.dataset ? Object.entries(active.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(v)}"]`).join('') : '';
        const sameReq = !!(oi && ni) && (oi.dataset.req || '') === (ni.dataset.req || '');
        if (sameReq) { ni.value = oi.value; }
        el.replaceWith(n);
        if (hadFocus) { const f = (oi && active === oi && sameReq ? ni : null) || (focusAttr && n.querySelector(focusAttr)); if (f) { f.focus({ preventScroll: true }); if (f === ni && typeof ni.setSelectionRange === 'function') ni.setSelectionRange(ni.value.length, ni.value.length); } }
      }
      el = n;
    }
    old.delete(w.k);
    const next = prev ? prev.nextElementSibling : container.firstElementChild;
    if (next !== el) container.insertBefore(el, next);
    prev = el;
  }
  for (const el of old.values()) el.remove();
}
// Animates a change to keyed lists (patch's data-k): what stays glides from where it was to where it is
// now, even into another of the lists; what's new fades in; what's gone fades out where it stood. With
// less motion asked for, the change just happens.
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const FLIPS = new Set();   // the glides still running
function flip(lists, mutate) {
  lists = lists.filter(Boolean);
  if (typeof motionOk !== 'function' || !motionOk() || document.hidden) return mutate();
  const was = new Map();
  for (const l of lists) for (const el of l.children) if (el.dataset && el.dataset.k) was.set(el.dataset.k, { el, r: el.getBoundingClientRect(), list: l });
  mutate();
  // One still gliding from an earlier change starts this one from where it appears to be now. The glides are
  // kept track of here: asking each element for its animations made the browser restyle the page once per element.
  for (const a of FLIPS) { const t = a.effect && a.effect.target; if (!t || !t.isConnected || lists.some(l => l.contains(t))) { a.cancel(); FLIPS.delete(a); } }
  // Everything is measured first, then everything starts moving (measuring between starts laid the page out again each time).
  const now = new Set(), moves = [], ghosts = [], boxes = new Map();
  for (const l of lists) {
    for (const el of l.children) {
      if (!el.dataset || !el.dataset.k || el.classList.contains('flip-ghost')) continue;
      now.add(el.dataset.k);
      moves.push([el, was.get(el.dataset.k), el.getBoundingClientRect()]);
    }
  }
  for (const [k, w] of was) {
    if (now.has(k) || !w.r.height || !w.list.isConnected) continue;
    if (!boxes.has(w.list)) boxes.set(w.list, { box: w.list.getBoundingClientRect(), x: w.list.scrollLeft, y: w.list.scrollTop, still: getComputedStyle(w.list).position === 'static' });
    ghosts.push(w);
  }
  const glide = (el, frames, duration) => { const a = el.animate(frames, { duration, easing: EASE, id: 'flip' }); FLIPS.add(a); const done = () => FLIPS.delete(a); a.finished.then(done, done); };
  for (const [el, w, r] of moves) {
    if (!w) { glide(el, [{ opacity: 0, transform: 'translateY(-6px) scale(.97)' }, { opacity: 1, transform: 'none' }], 240); continue; }
    const dx = w.r.left - r.left, dy = w.r.top - r.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) glide(el, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], 280);
  }
  for (const w of ghosts) {
    // A stand-in where it was, fading out (the real one is gone already).
    const g = w.el.cloneNode(true), { box, x, y, still } = boxes.get(w.list);
    if (still) w.list.style.position = 'relative';
    g.classList.add('flip-ghost'); g.removeAttribute('data-k'); g.setAttribute('aria-hidden', 'true');
    Object.assign(g.style, { position: 'absolute', left: `${w.r.left - box.left + x}px`, top: `${w.r.top - box.top + y}px`, width: `${w.r.width}px`, height: `${w.r.height}px`, margin: '0', pointerEvents: 'none' });
    w.list.appendChild(g);
    g.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], { duration: 200, easing: 'ease-in' }).finished.then(() => g.remove(), () => g.remove());
  }
}

