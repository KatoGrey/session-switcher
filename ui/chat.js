'use strict';
/* Opening and closing chats, the header and the rail, keyboard and mouse, right-click inside a chat, and ChatUI (what the hub calls). */

/* ---------- header, rail ---------- */
function headerAccount(id, fallbackName) {
  const a = id && acctById(id);
  const u = id ? usageOf(id) : null, d = u && u.data && u.data.available ? u.data : null;
  // The numbers roll when usage changes (ui/numbers.js).
  const pct = (label, w, k) => { if (!w) return ''; const l = leftOf(w); return `<span class="cu ${hot(l) ? 'hot' : ''}" title="${label}: ${l}% left${w.resetsAt ? `, resets ${esc(when(w.resetsAt))}` : ''}">${label} ${Roll.num(`${id}:${k}`, l)}%</span>`; };
  $c('cAcct').hidden = !a && !fallbackName;
  $c('cAcct').innerHTML = `${id ? miniDial(id, 22) : ''}<span class="ca-n">${esc(a ? a.name : fallbackName || '')}</span>${d ? `${pct('5h', d.fiveHour, '5h')}${pct('wk', d.week, 'wk')}${(d.models || []).filter(m => m.used !== null).map(m => pct(esc(m.name), m, `m:${m.name}`)).join('')}` : ''}`;
  $c('cAcct').title = a ? `This chat runs as ${a.name}${a.email ? ` (${a.email})` : ''}. Switch the account this chat runs as` : '';
  if (typeof showSwitchNote === 'function') showSwitchNote();
  const ring = a ? ringById(id) : 'var(--seam-2)';
  $c('chat').style.setProperty('--acct', ring);
  if (typeof renderBar === 'function') renderBar();
}
function refreshChatUsage() { if (!$c('chat').hidden) { headerAccount(C.info ? C.info.accountId : null, C.info ? C.info.accountName : ''); renderLedgerSoon(); } }
function isViewing(x) {
  if (!x || $c('chat').hidden) return false;
  if (C.key && x.key) return x.key === C.key || Object.values(C.comps).some(c => c && c.key === x.key);
  const sid = C.watch ? C.watch.sessionId : C.sessionId;
  return !!(sid && x.sessionId && x.sessionId.toLowerCase() === String(sid).toLowerCase());
}
function railItem(x) {
  const draft = window.ChatDrafts?.badge(x.sessionId || x.startedAs) || '';
  // A pinned chat that isn't running: it stays listed, and a click opens it again.
  if (x.pinnedOnly) return `<li><button type="button" class="ri closed" data-navchat="${esc(x.sessionId)}" aria-current="${isViewing(x)}">${crestHtml(projectOf(x), 28, 'ri-crest')}<span class="ash-dot ri-dot" aria-hidden="true"></span><span class="ri-t"><span class="ri-n">${draft}${esc(x.title || 'New chat')}</span><span class="ri-s">${esc(x.statusLabel || 'Closed')}${x.folder ? ` · ${esc(x.folder)}` : ''}</span></span></button></li>`;
  const st = statusOf(x), w = x.partner && st !== ownStatus(x) ? x.partner : x;   // w: the one the status is about
  const dot = NEEDS.has(st) ? 'gilt-dot' : st === 'working' ? (w.source === 'app' ? 'ember-dot' : 'violet-dot') : st === 'reply' ? 'reply-dot' : st === 'ended' ? 'ash-dot' : x.source === 'app' ? 'ready-dot' : 'violet-dot';
  const doing = x.keep && !WORKING.has(w.phase) ? 'Keeps working' : w.phase === 'tool' && (w.detail || w.tool) ? `${VERB_NOW[w.tool] || 'Using'} ${w.detail || w.tool}` : w.phase === 'writing' ? 'Writing…' : w.phase === 'starting' ? 'Starting…' : 'Thinking…';
  let sub = { approve: 'Needs your OK', question: 'Has a question', 'terminal-wait': 'Waiting in its terminal', reply: 'Your turn', working: doing, quiet: x.source === 'terminal' ? 'In a terminal, outside this app' : x.source === 'elsewhere' ? 'In another app' : 'Ready', ended: 'Stopped' }[st];
  if (w !== x) sub = `${PROV_NAME[w.provider || 'claude']}: ${sub}`;
  else if (x.partner && (st === 'quiet' || st === 'reply')) sub += ` · with ${PROV_NAME[x.partner.provider || 'claude']}`;
  const pin = railPinned(x) ? '<span class="ri-pin" title="Pinned" aria-label="Pinned">★</span>' : '';
  const outside = x.source !== 'app' ? ` title="${x.source === 'terminal' ? 'Running in a terminal window, not in this app: click to watch it here' : 'Used in another app (like the desktop app) in the last few minutes'}"` : '';
  const preview = isChatFocused(x.sessionId) && st !== 'working' ? focusPreview(w, st) : '';
  const gitStat = window.GitWorkUI ? GitWorkUI.badgeHtml(x.cwd) : '';
  return `<li><button type="button" class="ri ${NEEDS.has(st) ? 'needs' : st === 'reply' ? 'replied' : ''}${x.source !== 'app' ? ' outside' : ''}${window.Split && Split.shows(x) ? ' beside' : ''}" aria-current="${isViewing(x)}"${outside}>${crestHtml(projectOf(x), 28, 'ri-crest')}<span class="${dot} ri-dot" aria-hidden="true"></span><span class="ri-t"><span class="ri-n">${draft}${pin}${esc(x.title || 'New chat')}</span><span class="ri-s">${esc(sub)}${x.folder ? ` · ${esc(x.folder)}` : ''}${gitStat}</span>${preview}</span></button></li>`;
}
// The rail: chats you pinned (they stay, running or not), then the rest of what's open, each list in
// the order you dragged it into. Chats it hasn't placed yet keep their places after those.
let railOrder = []; try { railOrder = JSON.parse(store('railOrder') || '[]'); } catch { /* none yet */ }
const railId = x => (x.sessionId ? `s:${String(x.sessionId).toLowerCase()}` : x.key);
const railKey = x => (x.pinnedOnly ? `pin:${railId(x)}` : keyOf(x));
function inRailOrder(list) {
  const pos = new Map(railOrder.map((id, i) => [id, i]));
  const at = x => { for (const id of activityIds(x)) if (id && pos.has(id)) return pos.get(id); return Infinity; };
  return list.map((x, i) => [at(x), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(r => r[2]);
}
// One list of what's open: pinned chats first (★), then the rest. Pinned chats that aren't open wait
// below it, one click from opening again. A chat's pin follows it if its id changes as it starts.
const railPinned = x => isFav(x.sessionId) || isFav(x.startedAs);
function followPins(open) {
  let moved = false;
  for (const x of open) {
    if (!x.startedAs || !x.sessionId || x.startedAs.toLowerCase() === String(x.sessionId).toLowerCase()) continue;
    if (isFav(x.startedAs) && !isFav(x.sessionId)) { S.favs.delete(x.startedAs.toLowerCase()); S.favs.add(String(x.sessionId).toLowerCase()); moved = true; }
  }
  if (moved) store('favChats', JSON.stringify([...S.favs]));
}
function railRows() {
  const open = S.activity.filter(x => !x.parentKey && onLists(x));
  followPins(open);
  const focused = [];
  for (const [key, id] of S.focused) {
    const live = S.activity.find(x => lowId(x.sessionId) === key);
    if (live) { focused.push(live); continue; }
    const [s, p] = sessionById(id);
    const local = liveOf(id);
    const statusLabel = local && local.state !== 'ended' && !S.closed.has(local.key) ? 'Open in the app' : isRunning(id) ? 'In a terminal' : s ? 'Closed' : 'History unavailable';
    focused.push({ pinnedOnly: true, sessionId: s?.id || id, title: s?.title || local?.title || `Chat ${id.slice(0, 8)}`,
      provider: s?.provider, folder: p?.name, cwd: p?.cwd,
      statusLabel });
  }
  const others = open.filter(x => !isChatFocused(x.sessionId));
  const pinnedOpen = others.filter(railPinned), rest = others.filter(x => !railPinned(x));
  const closed = [];
  for (const id of S.favs) {
    if (isChatFocused(id)) continue;
    if (open.some(x => [x.sessionId, x.startedAs].some(v => v && String(v).toLowerCase() === id))) continue;
    const [s, p] = sessionById(id);
    if (s) closed.push({ pinnedOnly: true, sessionId: s.id, title: s.title, folder: p.name });
  }
  const focus = inRailOrder(focused);
  return { focused: focus, pinned: inRailOrder(closed), active: [...focus.filter(x => !x.pinnedOnly), ...inRailOrder(pinnedOpen), ...inRailOrder(rest)] };
}
const railOpen = () => railRows().active;
function renderRail() {
  if ($c('chat').hidden || (Rail.drag && Rail.drag.on)) return;
  const { focused, pinned, active } = railRows();
  const others = active.filter(x => !isChatFocused(x.sessionId));
  $c('cFocusSection').hidden = !focused.length;
  $c('cFocusCount').textContent = focused.length;
  $c('cPinH').hidden = !pinned.length;
  $c('cPinCount').textContent = pinned.length ? String(pinned.length) : '';
  $c('cActH').hidden = !!focused.length && !others.length;
  $c('cRailCount').textContent = others.length ? String(others.length) : '';
  // Changes glide: a pinned chat rises into Pinned, a closed one fades where it stood, a new one fades in.
  flip([$c('cFocusList'), $c('cPinList'), $c('cRailList')], () => {
    patch($c('cFocusList'), focused, railKey, railItem);
    patch($c('cPinList'), pinned, railKey, railItem);
    patch($c('cRailList'), others, railKey, railItem, focused.length ? '' : '<li class="ri-empty">Nothing is open right now.</li>');
  });
}
function switchRail(step) {
  const list = railOpen(); if (!list.length) return;
  const i = list.findIndex(isViewing);
  // (A chat already showing beside this one is skipped: it's in view.)
  for (let n = 1; n <= list.length; n++) {
    const next = list[(i + step * n + list.length * n) % list.length];
    if (next && !isViewing(next) && !(window.Split && Split.shows(next))) return openActivity(next);
  }
}
// Where to go when the chat you're in is closed: the next open one down the list, else the one above.
function railNeighbor(x) {
  const list = railOpen(), i = list.findIndex(y => keyOf(y) === keyOf(x));
  return list[i + 1] || list[i - 1] || null;
}
// Remembers the order the lists are in now, after a drag or Alt+Shift+↑/↓.
function saveRailOrder() {
  const ids = [...$c('cRail').querySelectorAll('.rail-list > li')].map(li => li.dataset.k).filter(Boolean)
    .map(k => { if (k.startsWith('pin:')) return k.slice(4); const x = findActivity(k); return x ? railId(x) : null; }).filter(Boolean);
  railOrder = [...ids, ...railOrder.filter(id => !ids.includes(id))].slice(0, 200);
  store('railOrder', JSON.stringify(railOrder));
  for (const list of $c('cRail').querySelectorAll('.rail-list')) list._sig = '';
  renderRail();
  if (typeof renderNav === 'function') renderNav();
}
// Alt+Shift+↑/↓: the chat you're in trades places with its neighbor, both gliding.
function moveInRail(step) {
  const li = $c('cRail').querySelector('.ri[aria-current="true"]')?.closest('li');
  const sib = li && (step < 0 ? li.previousElementSibling : li.nextElementSibling);
  if (!sib || !sib.dataset.k) return;
  flip([li.parentElement], () => { if (step < 0) sib.before(li); else sib.after(li); });
  saveRailOrder();
}
// Drag a chat up or down its list (with a mouse or pen; on a touch screen a drag scrolls). Nothing in
// the list moves until you let go: the chat lifts and follows the pointer, the others slide aside to
// open its new place, and on release it settles into it. Esc puts it back. Near the list's top or
// bottom edge, the list scrolls.
const Rail = { drag: null, dropped: 0 };
function railDown(e) {
  const ri = e.target.closest('.rail-list .ri');
  if (!ri || e.button !== 0 || e.pointerType === 'touch' || Rail.drag) return;
  const li = ri.closest('li');
  Rail.drag = { li, list: li.parentElement, x0: e.clientX, y0: e.clientY, y: e.clientY, id: e.pointerId, on: false };
}
function railStart(d) {
  d.items = [...d.list.children].filter(el => el.dataset.k && !el.classList.contains('flip-ghost'));
  for (const el of d.items) for (const a of el.getAnimations()) a.finish();
  d.from = d.to = d.items.indexOf(d.li);
  d.scroller = d.list.closest('.rail-scroll, .focus-rows');
  d.s0 = d.scroller ? d.scroller.scrollTop : 0;
  // Where each chat sits in the list (these don't change as the list scrolls).
  d.tops = d.items.map(el => el.offsetTop); d.hs = d.items.map(el => el.offsetHeight);
  const n = d.items.length;
  d.step = n < 2 ? d.hs[d.from] : d.from < n - 1 ? d.tops[d.from + 1] - d.tops[d.from] : d.tops[d.from] - d.tops[d.from - 1];
  d.on = true;
  d.li.classList.add('dragging');
  for (const el of d.items) if (el !== d.li) el.classList.add('making-room');
  document.body.classList.add('rail-dragging');
  try { d.li.setPointerCapture(d.id); } catch { /* fine without */ }
  d.raf = requestAnimationFrame(() => railScroll(d));
}
function railPlace(d) {
  const scrolled = d.scroller ? d.scroller.scrollTop - d.s0 : 0, last = d.tops.length - 1;
  // It follows the pointer, though not far past either end of its list.
  const dy = Math.max(d.tops[0] - d.tops[d.from] - 10, Math.min(d.tops[last] - d.tops[d.from] + 10, d.y - d.y0 + scrolled));
  d.li.style.transform = `translateY(${dy}px) scale(1.02)`;
  // Its new place: past the middle of each chat it has crossed.
  const mid = d.tops[d.from] + dy + d.hs[d.from] / 2;
  let to = 0;
  d.items.forEach((el, i) => { if (i !== d.from && d.tops[i] + d.hs[i] / 2 < mid) to++; });
  if (to === d.to) return;
  d.to = to;
  d.items.forEach((el, i) => {
    if (i === d.from) return;
    const shift = d.from < to && i > d.from && i <= to ? -d.step : to < d.from && i >= to && i < d.from ? d.step : 0;
    el.style.transform = shift ? `translateY(${shift}px)` : '';
  });
}
function railMove(e) {
  const d = Rail.drag; if (!d || e.pointerId !== d.id || d.settling) return;
  d.y = e.clientY;
  if (!d.on) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return; railStart(d); }
  e.preventDefault();
  railPlace(d);
}
function railScroll(d) {
  if (Rail.drag !== d || d.settling) return;
  const s = d.scroller;
  if (s && s.scrollHeight > s.clientHeight) {
    const r = s.getBoundingClientRect(), edge = 40;
    const v = d.y < r.top + edge ? -Math.ceil((r.top + edge - d.y) / 5) : d.y > r.bottom - edge ? Math.ceil((d.y - r.bottom + edge) / 5) : 0;
    if (v) { const was = s.scrollTop; s.scrollTop += v; if (s.scrollTop !== was) railPlace(d); }
  }
  d.raf = requestAnimationFrame(() => railScroll(d));
}
function railUp(e) {
  const d = Rail.drag; if (!d || e.pointerId !== d.id || d.settling) return;
  if (!d.on) { Rail.drag = null; return; }
  Rail.dropped = Date.now();
  railSettle(d, e.type === 'pointerup');
}
// Letting go: the chat settles into its new place (or back into its old one), and only then does the
// list really change, to just where everything already appears to be.
function railSettle(d, keep) {
  d.settling = true;
  cancelAnimationFrame(d.raf);
  try { d.li.releasePointerCapture(d.id); } catch { /* not captured */ }
  const to = keep ? d.to : d.from, li = d.li;
  const end = to > d.from ? d.tops[to] + d.hs[to] - d.tops[d.from] - d.hs[d.from] : d.tops[to] - d.tops[d.from];
  li.classList.add('settling');
  li.style.transform = `translateY(${end}px)`;
  if (!keep) for (const el of d.items) if (el !== li) el.style.transform = '';
  const done = () => {
    if (d.finished) return;
    d.finished = true;
    for (const el of d.items) { el.classList.remove('making-room', 'dragging', 'settling'); el.style.transform = ''; }
    const moved = keep && to !== d.from;
    if (moved) { const others = d.items.filter(el => el !== li); if (to < others.length) others[to].before(li); else others[others.length - 1].after(li); }
    document.body.classList.remove('rail-dragging');
    Rail.drag = null;
    if (moved) saveRailOrder(); else { d.list._sig = ''; renderRail(); }
  };
  li.addEventListener('transitionend', e => { if (e.target === li && e.propertyName === 'transform') done(); });
  setTimeout(done, 380);
}

/* ---------- open / close ---------- */
function findSession(id) { const want = String(id || '').toLowerCase(); for (const p of S.projects) { const s = p.sessions.concat(p.done || [], p.headless || []).find(x => x.id.toLowerCase() === want); if (s) return [s, p]; } return [null, null]; }

// A chat's latest page, fetched a moment early (you hovered it, or pressed Alt to switch with Alt+↑/↓),
// so opening it is instant. Kept for twenty seconds; consumed once so fresh fetches stay honest.
const HistAhead = new Map();
function prefetchHistory(sessionId, provider, until = null) {
  if (!sessionId) return;
  const params = new URLSearchParams({ id: sessionId, provider: provider || 'claude' });
  if (until) params.set('until', until);
  const q = params.toString();
  const was = HistAhead.get(q);
  if (was && Date.now() - was.at < 20000) return;
  const p = api(`/api/chat/history?${q}`); p.catch(() => {});
  HistAhead.set(q, { at: Date.now(), p });
  if (HistAhead.size > 16) HistAhead.delete(HistAhead.keys().next().value);
}
function prefetchActivity(x) {
  if (!x || !x.sessionId || isViewing(x)) return;
  const prov = ['codex', 'gemini', 'cursor'].includes(x.provider) ? x.provider : 'claude';
  prefetchHistory(x.sessionId, prov, x.bufferFrom || x.startedAt || null);
}
// Pointing at a chat (hub/project row, Active Now in sidebar/rail, or hub card) fetches it ahead after a brief pause.
let aheadTimer = 0;
document.addEventListener('pointerover', e => {
  const el = e.target.closest && e.target.closest('[data-chat], [data-navchat], [data-navopen], .ri, [data-a="open"]');
  clearTimeout(aheadTimer);
  if (!el || e.pointerType === 'touch') return;
  aheadTimer = setTimeout(() => {
    const navOpen = el.dataset.navopen || (el.classList.contains('ri') ? el.closest('li')?.dataset.k : null) || (el.dataset.a === 'open' ? el.closest('[data-k]')?.dataset.k : null);
    if (navOpen) { const act = findActivity(navOpen); if (act) prefetchActivity(act); return; }
    const id = el.dataset.chat || el.dataset.navchat;
    if (!id) return;
    const live = liveOf(id);
    if (live) { prefetchActivity(live); return; }
    const [s] = sessionById(id);
    if (s) prefetchHistory(id, ['codex', 'gemini', 'cursor'].includes(s.provider) ? s.provider : 'claude');
  }, 140);
});
// Holding Alt while viewing a chat warms the previous and next open chats for instant Alt+↑ / Alt+↓ switching.
document.addEventListener('keydown', e => {
  if (e.key !== 'Alt' || e.repeat || $c('chat').hidden || $c('chat').classList.contains('closing')) return;
  const list = railOpen(); if (list.length < 2) return;
  const i = list.findIndex(isViewing);
  if (i < 0) return;
  for (const step of [-1, 1]) {
    const next = list[(i + step + list.length) % list.length];
    if (next && !isViewing(next)) prefetchActivity(next);
  }
});
function historyPage(params) {
  const q = params.toString(), was = HistAhead.get(q);
  HistAhead.delete(q);
  if (was && Date.now() - was.at < 20000) return was.p.catch(() => api(`/api/chat/history?${q}`));
  return api(`/api/chat/history?${q}`);
}
async function loadHistory(before) {
  if (!C.sessionId) return null;
  const gen = C.gen;
  const params = new URLSearchParams({ id: C.sessionId, provider: C.provider });
  // Up to where the open chat's live replay begins, so nothing shows twice or goes missing.
  const until = C.info && !C.watch ? C.info.bufferFrom || C.info.startedAt : null;
  if (until) params.set('until', until);
  if (before !== undefined && C.historyCursor) params.set('cursor', C.historyCursor);
  // The chat's own history may run out before its partner's does; then only the partner's is paged.
  const ownDone = before !== undefined && C.historyStart <= 0;
  const h = ownDone ? { items: [], start: 0, cursor: null } : await historyPage(params);
  if (gen !== C.gen) return null;   // you've moved on to another chat
  C.historyStart = h.start;
  C.historyCursor = h.cursor || null;
  let rows = h.items.map(it => ({ it, prov: C.provider }));
  // Each partner's earlier messages (Codex or Gemini in a Claude chat, Claude in a Codex chat…) slot in
  // by time, paged back as far as this page of the chat's own reaches.
  const first = rows.find(r => r.it.at), since = h.start > 0 && first ? Date.parse(first.it.at) : -Infinity;
  for (const kind of Object.keys(C.compHist)) {
    const theirs = await partnerBack(kind, since, gen, before === undefined);
    if (theirs === null) return null;
    rows = mergeHelper(rows, theirs, kind);
  }
  const tmp = document.createElement('div');
  for (const r of rows) { curProv = r.prov; try { renderItem(tmp, r.it, false); } finally { curProv = null; } }
  const feed = $c('cFeed');
  // A long turn can straddle where the live replay begins: what's already showing isn't shown twice. Blocks with ids of
  // their own were left out as they were drawn; what's left may be the turn's earlier blocks. (The same message with
  // different words stays: a reply's earlier blocks can be here and its later ones there.)
  const shown = new Map([...feed.querySelectorAll('.part[data-mid]')].map(p => [p.dataset.mid, p]));
  for (const p of tmp.querySelectorAll('.part[data-mid]')) {
    const there = shown.get(p.dataset.mid);
    if (!there) continue;
    PARTS.set(p.dataset.mid, there);   // (the page's copy mustn't take over from the one being streamed into)
    const empty = !p.querySelector('.final').children.length;
    if (!empty && (p.textContent !== there.textContent || p.querySelectorAll('img').length !== there.querySelectorAll('img').length)) continue;
    const turn = p.closest('.turn');
    p.remove();
    if (turn && !turn.querySelector('.part')) turn.remove();
  }
  for (const p of tmp.querySelectorAll('.part')) if (!p.querySelector('.final').children.length && !p.querySelector('.live').children.length && !p.querySelector('.live').textContent) { const turn = p.closest('.turn'); p.remove(); if (turn && !turn.querySelector('.part') && !turn.querySelector('.tools, .md')) turn.remove(); }
  if (before === undefined) { feed.prepend(...tmp.childNodes); feed.prepend($c('cEarlier')); speedDone('chat'); }
  else {
    const s = scroller(), oldH = s.scrollHeight;
    $c('cEarlier').after(...tmp.childNodes);
    s.scrollTop += s.scrollHeight - oldH;
  }
  $c('cEarlier').hidden = h.start <= 0 && !Object.values(C.compHist).some(x => x.pending.length || x.more);
  $c('cEarlier').textContent = 'Show earlier messages';
  // The changes, undos and reviews that go with it (kept by the PC).
  if (before === undefined) loadExtras(gen, until).catch(() => {}); else applyExtras();
  laterMarks();
  return h;
}
// "Show earlier messages": one page at a time, however many times it's clicked while it loads.
async function loadEarlier() {
  if (C.loadingEarlier) return;
  const gen = C.gen, b = $c('cEarlier');
  C.loadingEarlier = true; b.textContent = 'Loading…';
  try { await loadHistory(C.historyStart); } finally {
    if (gen === C.gen) { C.loadingEarlier = false; b.textContent = 'Show earlier messages'; }
  }
}
// A partner's history, page by page, back to `since` (a time; -Infinity for all of it). Its turns
// older than that wait for the next "Show earlier messages", so they always read in order.
const partnerReached = (x, since) => { const o = x.pending.find(it => it.at); return !!o && Date.parse(o.at) <= since; };
async function partnerBack(kind, since, gen, fresh) {
  const x = C.compHist[kind];
  if (fresh) Object.assign(x, { pending: [], cursor: null, more: true });
  try {
    for (let pages = 0; x.more && pages < 8 && !partnerReached(x, since); pages++) {
      const q = new URLSearchParams({ id: x.thread, provider: kind });
      if (x.cursor) q.set('cursor', x.cursor);
      const h = await api(`/api/chat/history?${q}`);
      if (gen !== C.gen) return null;
      x.pending = h.items.concat(x.pending);
      x.cursor = h.cursor || null;
      x.more = !!h.cursor && h.start > 0;
    }
  } catch { x.more = false; /* shown without the rest */ }
  let k = since === -Infinity ? 0 : x.pending.length;
  if (k) for (let j = 0; j < x.pending.length; j++) { const it = x.pending[j]; if (it.kind === 'user' && it.at && Date.parse(it.at) >= since) { k = j; break; } }
  const out = x.pending.slice(k);
  x.pending = x.pending.slice(0, k);
  return out;
}
// Waits (briefly) for the last pictures to size themselves, so "the bottom" is really the bottom.
async function settle() {
  const imgs = [...$c('cFeed').querySelectorAll('img')].slice(-6).filter(i => !i.complete);
  if (imgs.length) await Promise.race([Promise.all(imgs.map(i => (i.decode ? i.decode().catch(() => {}) : null))), new Promise(r => setTimeout(r, 1500))]);
}

function mergeHelper(rows, items, kind = partnerProv()) {
  // A partner's turns, each starting at your message; ones from a partner still running come live.
  // Codex keeps a turn's time to the second, so its turn counts from the end of that second (a turn
  // handed over within a second of the other's reply still comes after it).
  // (That's only where it goes. Whether it's in at all goes by its real time and where the live part really begins: a
  // chat that's been open a long time has let go of its earliest events, and what was before those comes from here.)
  const live = C.comps[kind];
  const from = live && (live.bufferFrom || live.startedAt);
  const cutoff = from ? Date.parse(from) : Infinity;
  const late = kind === 'codex' ? 999 : 0;
  const groups = [];
  for (const it of items) {
    if (it.kind === 'user' || !groups.length) groups.push({ at: it.at ? Date.parse(it.at) : -Infinity, t: it.at ? Date.parse(it.at) + late : -Infinity, items: [] });
    groups[groups.length - 1].items.push(it);
  }
  const keep = groups.filter(g => !(g.at >= cutoff));
  const out = [];
  let gi = 0, last = -Infinity;
  for (const r of rows) {
    const t = r.it.at ? Date.parse(r.it.at) : last; last = t;
    while (gi < keep.length && keep[gi].t <= t) out.push(...keep[gi++].items.map(it => ({ it, prov: kind })));
    out.push(r);
  }
  while (gi < keep.length) out.push(...keep[gi++].items.map(it => ({ it, prov: kind })));
  return out;
}

function connect() {
  if (C.es) C.es.close();
  const key = C.key;
  C.es = liveChat(key, C.lastSeq);
  C.es.addEventListener('hello', e => {
    try {
      const info = JSON.parse(e.data);
      C.info = { ...C.info, ...info };
      if (info.sessionId && info.sessionId !== C.sessionId) { C.sessionId = info.sessionId; syncFav(); }
      headerAccount(info.accountId, info.accountName);
      if (info.permissionMode) setMode(info.permissionMode);
      if (info.context) setCtx('main', info.context);
    } catch { /* ignore */ }
  });
  C.es.addEventListener('chat', e => { if (C.key !== key) return; try { feedIn(JSON.parse(e.data), 'main'); } catch (err) { console.error(err); } });
  C.es.addEventListener('replayed', () => { if (C.key === key) { replayed('main'); window.ChatReading?.replayed(); } });
  C.es.onerror = () => { if (C.state === 'ended' && C.es) { C.es.close(); C.es = null; } };
}

function reset() {
  window.ChatReading?.leave();
  mergeStart(false);
  C.compHist = {}; C.extras = []; C.chatRefs = new Map();
  // Nothing from the chat you were in carries over: its side question ends, its run panel and the
  // picture viewer close.
  closeAside(); closeLightbox(); closeTogether(); resetRun();
  Recent.main = []; Recent.comp = [];
  PARTS.clear();
  BLOCKS.clear();
  C.planCard = null;
  Preview.comments = [];
  if (C.es) { C.es.close(); C.es = null; }
  clearTimeout(C.liveTimer);
  for (const c of Object.values(C.comps)) if (c && c.es) c.es.close();
  // Each chat has its own message box: what you typed stays with the chat it was for (as a draft).
  if (draftTimer) { clearTimeout(draftTimer); writeDraft(); }   // what you typed in the last moment too
  clearInterval(C.watchTimer);
  parkAttachments();
  $c('cText').value = ''; C.attachments = []; C.files = []; C.converting = 0; renderAttachments(); grow();
  closeFind(); unseen = 0; $c('cJump').hidden = true;
  C.gen = (C.gen || 0) + 1;   // anything still loading for the previous chat is ignored
  $c('chat').classList.remove('openclaw');
  $c('chat').querySelector('.c-head')?.classList.remove('scrolled');
  Object.assign(C, { loadingEarlier: false, group: null, sentGroup: null, background: [], comps: {}, crewKinds: [], focus: null, compHist: {}, compStarting: null, mate: null, watchPending: false, key: null, info: null, sessionId: null, lastSeq: 0, state: null, liveText: {}, liveTimer: null, historyStart: 0, historyCursor: null, watch: null, watchSig: '', model: '', provider: 'claude', comp: null, compThread: null, target: 'main', mi: { main: null, comp: null } });
  C.ctx = { main: null, comp: null }; C.ctxWarned = {}; C.handoff = null; C.status = ''; C.changedBy = new Map();
  C.ready = false;   // (until begin has finished opening the next chat)
  closePreview();
  Review.loop = null;
  closePick();
  $c('cFeed').classList.remove('feed-switching');
  $c('cFeed').innerHTML = '<button type="button" class="c-earlier" id="cEarlier" hidden></button>';
  clearPermissions();
  ledgerReset();
  $c('cStatus').textContent = ''; $c('cModel').textContent = '';
  const sel = $c('cMode'); sel.innerHTML = ['default', 'acceptEdits', 'plan', 'auto'].map(m => `<option value="${m}">${MODE_LABELS[m]}</option>`).join('');
  sel.hidden = false;
  $c('cCompose').hidden = false; $c('cWatch').hidden = true; $c('cWatch').innerHTML = '';
  closeSlash(); Slash.dismissed = null;
  if (typeof syncShellMode === 'function') syncShellMode();
  if (typeof renderQueueBar === 'function') renderQueueBar();
  if (window.GitWorkUI) GitWorkUI.clearHeader();
}
// Opening a chat: GPU-composited transform + opacity reveal (no main-thread clip-path paint work).
let launchFrom = null;
document.addEventListener('pointerdown', e => {
  const el = e.target instanceof Element && e.target.closest('.omen, .qchip, .row, .wb-chip, .welcome, .dial-card, .pal-i, .nav-chat, .ri');
  launchFrom = el ? { rect: el.getBoundingClientRect(), at: Date.now() } : null;
}, true);
function cancelCloseAnim() {
  const chat = $c('chat');
  if (C.closeAnim) { try { C.closeAnim.cancel(); } catch { /* gone */ } C.closeAnim = null; }
  clearTimeout(C.closeTimer); C.closeTimer = 0;
  chat.classList.remove('closing');
  document.body.classList.remove('chat-closing');
  chat.style.pointerEvents = '';
}
// Imperial and Rebel (sagaLook): 6.20.0's opening, the window growing out of what you clicked, and no other motion.
function growFromSaga(chat) {
  const p = launchFrom; launchFrom = null;
  if (!p || Date.now() - p.at > 1500 || !motionOk()) return;
  const r = chat.getBoundingClientRect(), s = p.rect;
  if (!r.width || !r.height) return;
  const px = n => `${Math.max(0, Math.round(n))}px`;
  const from = `inset(${px(s.top - r.top)} ${px(r.right - s.right)} ${px(r.bottom - s.bottom)} ${px(s.left - r.left)} round 14px)`;
  chat.animate([{ clipPath: from, opacity: 0.4 }, { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 }], { duration: 440, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
function growFrom(chat) {
  if (sagaLook()) { growFromSaga(chat); return; }
  const p = launchFrom; launchFrom = null;
  if (!motionOk() || document.hidden) return;
  const r = chat.getBoundingClientRect();
  if (!r.width || !r.height) return;
  let dx = 0, dy = 18, scale = 0.975, ox = '50%', oy = '50%';
  if (p && Date.now() - p.at <= 1500) {
    const s = p.rect;
    const cx = s.left + s.width / 2, cy = s.top + s.height / 2;
    const rx = r.left + r.width / 2, ry = r.top + r.height / 2;
    dx = Math.max(-42, Math.min(42, Math.round((cx - rx) * 0.16)));
    dy = Math.max(-38, Math.min(38, Math.round((cy - ry) * 0.16)));
    scale = 0.972;
    ox = `${Math.max(8, Math.min(92, Math.round(((cx - r.left) / r.width) * 100)))}%`;
    oy = `${Math.max(8, Math.min(92, Math.round(((cy - r.top) / r.height) * 100)))}%`;
  }
  chat.style.transformOrigin = `${ox} ${oy}`;
  const anim = chat.animate(
    [{ opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` }, { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }],
    { duration: 200, easing: 'cubic-bezier(.16, 1, .3, 1)' },
  );
  anim.finished.catch(() => {}).finally(() => { if (chat.style.transformOrigin) chat.style.transformOrigin = ''; });
  // Layered settle cascade for header + composer + background #page Z-depth recede.
  const head = chat.querySelector('.c-head'), dock = chat.querySelector('.c-dock'), pg = $('page');
  if (head && head.animate) head.animate([{ opacity: 0.35, transform: 'translate3d(0, -8px, 0)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  if (dock && dock.animate) dock.animate([{ opacity: 0.35, transform: 'translate3d(0, 12px, 0)' }, { opacity: 1, transform: 'none' }], { duration: 210, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  if (pg && pg.animate && !PANE && !SOLO) {
    pg.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.972)', opacity: 0.55 }], { duration: 220, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  }
}
let pendingChatDir = null, pendingGhost = null, ghostTimer = 0, ghostSince = 0;
// A switch to another chat shows that chat's header at once, before it has opened. Until it opens, this keeps what the
// header showed before (so a switch that fails or is overtaken can put it back exactly), and the message box and the
// header's controls are locked, so nothing is sent to or done in the chat that is still open underneath.
let pendingSwitch = null, switchSeq = 0;   // (switchSeq: counts switches begun, so an open still loading knows it's been overtaken)
function lockSwitch(on) {
  const chat = $c('chat');
  C.switching = on;
  for (const el of chat.querySelectorAll('.c-dock, .c-head .c-meta, .c-head .c-icons')) el.inert = on;
  $c('cScroll').inert = on || chat.classList.contains('chat-swapping');
}
function endSwitch() {
  pendingSwitch = null;
  lockSwitch(false);
}
function headerSnap() {
  const chat = $c('chat'), acct = $c('cAcct');
  return { key: C.key, ready: !!C.ready, title: $c('cTitle').textContent, folder: $c('cFolder').textContent, crest: $c('cCrest').innerHTML,
    acct: { hidden: acct.hidden, html: acct.innerHTML, title: acct.title, ring: chat.style.getPropertyValue('--acct') },
    prov: ['codex', 'cursor', 'gemini'].filter(k => chat.classList.contains(k)) };
}
// The sidebar's rows are drawn again from what is really open (the switch marked the next chat's row by hand, and the
// sidebar only redraws a part whose content changed, so it would keep that mark).
function refreshNavMarks() {
  const nav = $('nav'); if (!nav) return;
  for (const sec of nav.querySelectorAll('.nav-sec')) sec._h = null;
  nav._focusH = null; nav._h = null;
  if (typeof renderNav === 'function') renderNav();
}
// A switch that failed, or was overtaken by anything other than another switch: everything it changed goes back.
function undoPreview(seq) {
  const p = pendingSwitch;
  if (!p || p.seq !== seq) return;   // a newer switch has taken over, and puts things back itself if it fails
  endSwitch(); pendingChatDir = null;
  clearChatGhost();
  $c('cFeed').classList.remove('feed-switching');
  if (p.wasClosed) {
    // (Closing properly cancels anything still opening; an open that has been overtaken leaves that to the newer one.)
    if (seq === openSeq) closeChatView(true);
    else { cancelCloseAnim(); $c('chat').hidden = true; document.body.classList.remove('chat-open'); updateTitle(); renderBar(); }
    refreshNavMarks();
    return;
  }
  refreshNavMarks();
  const s = p.snap, chat = $c('chat'), acct = $c('cAcct');
  $c('cTitle').textContent = s.title; $c('cFolder').textContent = s.folder; $c('cCrest').innerHTML = s.crest;
  for (const k of ['codex', 'cursor', 'gemini']) chat.classList.toggle(k, s.prov.includes(k));
  acct.hidden = s.acct.hidden; acct.innerHTML = s.acct.html; acct.title = s.acct.title;
  if (s.acct.ring) chat.style.setProperty('--acct', s.acct.ring); else chat.style.removeProperty('--acct');
  if (typeof showSwitchNote === 'function') showSwitchNote();
  renderBar();
  if (p.focus) $c('cText').focus({ preventScroll: true });
  // The chat underneath was itself still opening when the switch began (its opening stopped then): it opens again.
  // (Once: if it can't be opened again either, the hub shows rather than half a chat.)
  if (!s.ready && s.key && seq === openSeq) {
    if (p.again) { closeChatView(true); refreshNavMarks(); return; }
    openKey(s.key, { again: true }).catch(() => { if (C.key === s.key && !C.ready && !C.watch && !pendingSwitch) { closeChatView(true); refreshNavMarks(); } });
    return;
  }
  if (window.ChatReading) { ChatReading.start(); ChatReading.restore(); }
}
// The ghost holds the last chat in view for a moment. If the next chat is still opening after that, the ghost turns into
// the loading skeleton instead of showing the last chat again under the next one's header (it gives up after 20 s).
function ghostWait() {
  ghostTimer = 0;
  const ghost = $c('cScroll')?.parentElement?.querySelector(':scope > .c-ghost');
  const opening = pendingSwitch || (C.key && !C.ready && !C.watch);
  if (!ghost || !opening || (!pendingSwitch && Date.now() - ghostSince > 20000)) { clearChatGhost(); return; }
  const inner = ghost.querySelector('.c-ghost-feed');
  if (inner && !inner.querySelector('.c-skel')) {
    // (Where the chat's own skeleton would be: within the conversation's column, in the ghost's zoomed units.)
    const f = $c('cFeed'), fr = f.getBoundingClientRect(), sr = $c('cScroll').getBoundingClientRect(), cs = getComputedStyle(f), z = f.currentCSSZoom || 1;
    const padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
    inner.innerHTML = `<div class="c-skel" aria-hidden="true" style="position:absolute;top:${(parseFloat(cs.paddingTop) || 0) + 10}px;left:${(fr.left - sr.left) / z + padL}px;width:${Math.max(0, fr.width / z - padL - padR)}px"><i class="u"></i><i></i><i class="s"></i><i class="u"></i><i></i></div>`;
  }
  ghostTimer = setTimeout(ghostWait, 1400);
}
function clearChatGhost() {
  clearTimeout(ghostTimer); ghostTimer = 0;
  pendingGhost = null;
  const chat = $c('chat');
  if (chat) chat.classList.remove('chat-swapping');
  if ($c('cScroll')) $c('cScroll').inert = !!pendingSwitch;
  const main = $c('cScroll')?.parentElement;
  if (main) main.querySelectorAll(':scope > .c-ghost').forEach(x => x.remove());
}
function createChatGhost(dir) {
  const sc = $c('cScroll'), feed = $c('cFeed'), main = sc?.parentElement;
  if (!main || !sc || !feed || !motionOk() || document.hidden) return null;
  clearChatGhost();
  const scRect = sc.getBoundingClientRect();
  if (!scRect.width || !scRect.height) return null;
  const kids = feed.children;
  if (!kids.length) return null;
  const visible = [];
  const fromEnd = sc.scrollTop > Math.max(0, sc.scrollHeight - sc.clientHeight) / 2;
  if (fromEnd) {
    for (let i = kids.length - 1; i >= 0; i--) {
      const child = kids[i];
      if (child.hidden || child.id === 'cEarlier') continue;
      const r = child.getBoundingClientRect();
      if (!r.height) continue;
      if (r.bottom < scRect.top - 40) break;
      if (r.top > scRect.bottom + 40) continue;
      visible.push({ child, top: r.top - scRect.top, left: r.left - scRect.left, width: r.width });
      if (visible.length >= 14) break;
    }
    visible.reverse();
  } else {
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i];
      if (child.hidden || child.id === 'cEarlier') continue;
      const r = child.getBoundingClientRect();
      if (!r.height) continue;
      if (r.top > scRect.bottom + 40) break;
      if (r.bottom < scRect.top - 40) continue;
      visible.push({ child, top: r.top - scRect.top, left: r.left - scRect.left, width: r.width });
      if (visible.length >= 14) break;
    }
  }
  if (!visible.length) return null;
  // The copies sit in a zoomed conversation column (text size, interface size), but were measured on screen: their
  // places are given in that column's own units, or they'd be zoomed twice.
  const z = feed.currentCSSZoom || 1;
  for (const v of visible) { v.top /= z; v.left /= z; v.width /= z; }
  const ghost = document.createElement('div');
  ghost.className = 'c-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;   // (copies of buttons and links, which mustn't be reached with Tab)
  ghost.style.top = `${sc.offsetTop}px`;
  ghost.style.left = `${sc.offsetLeft}px`;
  ghost.style.width = `${sc.clientWidth}px`;
  ghost.style.height = `${sc.clientHeight}px`;
  const inner = document.createElement('div');
  inner.className = 'c-feed c-ghost-feed';
  for (const v of visible) {
    const clone = v.child.cloneNode(true);
    for (const n of [clone, ...clone.querySelectorAll('[id],[data-mid],[data-item]')]) {
      n.removeAttribute('id'); n.removeAttribute('data-mid'); n.removeAttribute('data-item');
    }
    clone.style.position = 'absolute';
    clone.style.top = `${v.top}px`;
    clone.style.left = `${v.left}px`;
    clone.style.width = `${v.width}px`;
    clone.style.margin = '0';
    clone.style.contentVisibility = 'visible';
    inner.appendChild(clone);
  }
  ghost.appendChild(inner);
  main.appendChild(ghost);
  ghostSince = Date.now();
  ghostTimer = setTimeout(ghostWait, 1400);
  return { el: ghost, dir };
}
function playChatSwap(ghost, dir) {
  clearTimeout(ghostTimer); ghostTimer = 0;
  const chat = $c('chat'), sc = $c('cScroll'), feed = $c('cFeed');
  if (chat) chat.classList.remove('chat-swapping');
  if (sc) sc.inert = !!pendingSwitch;
  if (feed) feed.classList.remove('feed-switching');
  const d = dir || (ghost && ghost.dir) || 'down';
  if (!motionOk() || document.hidden) {
    if (ghost && ghost.el) ghost.el.remove();
    return;
  }
  const dy = d === 'up' ? -28 : 28;
  if (ghost && ghost.el && ghost.el.isConnected) {
    const gEl = ghost.el;
    const outAnim = gEl.animate
      ? gEl.animate(
        [{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)', filter: 'blur(0px)' }, { opacity: 0, transform: `translate3d(0, ${-dy}px, 0) scale(.985)`, filter: 'blur(2px)' }],
        { duration: 230, easing: 'cubic-bezier(.32, 0, .67, 0)', fill: 'forwards' },
      )
      : null;
    const drop = () => { if (gEl.isConnected) gEl.remove(); };
    if (outAnim) { outAnim.finished.catch(() => {}).finally(drop); setTimeout(drop, 320); }
    else drop();
  }
  // Animate #cScroll (pure translate3d + opacity, no scale) so el.top - sc.top stays exact for ChatReading mid-flight.
  if (feed) feed.dataset.chatDir = d;
  if (sc && sc.animate) {
    const inAnim = sc.animate(
      [{ opacity: 0, transform: `translate3d(0, ${dy}px, 0)` }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
      { duration: 260, easing: 'cubic-bezier(.16, 1, .3, 1)' },
    );
    inAnim.finished.catch(() => {}).finally(() => { if (feed && feed.dataset.chatDir === d) delete feed.dataset.chatDir; });
  } else if (feed) {
    pulseChatDir(d);
  }
  const tt = chat?.querySelector('.c-tt'), crest = $c('cCrest');
  const hdy = d === 'up' ? -10 : 10;
  if (tt && tt.animate) tt.animate([{ opacity: 0, transform: `translate3d(0, ${hdy}px, 0)` }, { opacity: 1, transform: 'none' }], { duration: 230, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  if (crest && crest.animate) crest.animate([{ opacity: 0.35, transform: 'scale(.88)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 230, easing: 'cubic-bezier(.16, 1, .3, 1)' });
}
function computeSwitchDir(targetKey, targetSid) {
  const list = railOpen();
  const curIdx = list.findIndex(isViewing);
  const nextIdx = list.findIndex(x => (targetKey && keyOf(x) === targetKey) || (targetSid && x.sessionId && x.sessionId.toLowerCase() === String(targetSid).toLowerCase()));
  if (curIdx >= 0 && nextIdx >= 0 && curIdx !== nextIdx) return nextIdx > curIdx ? 'down' : 'up';
  return 'down';
}
function pulseChatDir(dir) {
  const feed = $c('cFeed'); if (!feed || !dir || !motionOk()) return;
  delete feed.dataset.chatDir;
  feed.dataset.chatDir = dir;
  if (!feed._chatDirBound) {
    feed._chatDirBound = true;
    feed.addEventListener('animationend', e => { if (e.target === feed) delete feed.dataset.chatDir; });
  }
}
function markNavTargetOptimistic(key, sessionId) {
  const nav = $('nav'); if (!nav) return;
  const target = (key && nav.querySelector(`.nav-chat[data-navopen="${CSS.escape(key)}"]`))
    || (sessionId && nav.querySelector(`.nav-chat[data-navchat="${CSS.escape(sessionId)}"]`));
  if (!target) return;
  // (Every chat row, "In focus" too, so only one is ever marked.)
  for (const el of nav.querySelectorAll('.nav-scroll .nav-i[aria-current="true"], .nav-chat[aria-current="true"]')) el.setAttribute('aria-current', 'false');
  target.setAttribute('aria-current', 'true');
  if (typeof V6 === 'object' && V6.placeInd) V6.placeInd();
}
function previewChatShell({ key = null, sessionId = null, cwd = null, mode = 'resume', provider = 'claude', title = null, folder = null, accountId = null, accountName = '', seq = openSeq, again = false } = {}) {
  // Imperial and Rebel switch chats as in 6.20.0: the header changes when the chat does, with no ghost or fade.
  if (sagaLook()) return { wasClosed: false };
  const chat = $c('chat');
  const closed = chat.hidden || chat.classList.contains('closing');
  // A switch made while another is still waiting keeps where the first one started from (the chat really open, or none).
  const wasClosed = pendingSwitch ? pendingSwitch.wasClosed : closed;
  if (!pendingSwitch) pendingSwitch = { wasClosed, snap: closed ? null : headerSnap(), focus: document.activeElement === $c('cText') };
  pendingSwitch.seq = seq; pendingSwitch.again = again; switchSeq++;
  lockSwitch(true);
  // Capture the current conversation's exact reading place BEFORE mutating header/classes for the next chat.
  if (!wasClosed) window.ChatReading?.leave();
  cancelCloseAnim();
  pendingChatDir = wasClosed ? null : computeSwitchDir(key, sessionId);
  if (!wasClosed) {
    pendingGhost = createChatGhost(pendingChatDir);
  } else {
    clearChatGhost();
  }
  markNavTargetOptimistic(key, sessionId);
  const [s, p] = sessionId ? findSession(sessionId) : [null, null];
  const prov = provider || (s && s.provider) || 'claude';
  chat.classList.toggle('codex', prov === 'codex');
  chat.classList.toggle('cursor', prov === 'cursor');
  chat.classList.toggle('gemini', prov === 'gemini');
  const proj = p || (cwd ? S.projects.find(x => x.cwd.toLowerCase() === String(cwd).toLowerCase()) : null);
  const resolvedTitle = title || (mode === 'new' ? 'New chat' : mode === 'fork' ? `${s ? s.title : 'Chat'} (copy)` : (s ? s.title : 'Chat'));
  const resolvedFolder = folder || (proj ? proj.name : (cwd ? String(cwd).split(/[\\/]/).filter(Boolean).pop() : ''));
  $c('cCrest').innerHTML = crestHtml(proj || (resolvedFolder ? { name: resolvedFolder, cwd } : null), 40);
  $c('cTitle').textContent = resolvedTitle;
  $c('cFolder').textContent = resolvedFolder;
  if (accountId || accountName) headerAccount(accountId, accountName);
  if (wasClosed) {
    $c('cFeed').innerHTML = '<button type="button" class="c-earlier" id="cEarlier" hidden></button>' + (mode !== 'new' && sessionId ? '<div class="c-skel" aria-hidden="true"><i class="u"></i><i></i><i class="s"></i><i class="u"></i><i></i></div>' : '');
    show(closed);
  } else if (pendingGhost) {
    chat.classList.add('chat-swapping');
  } else {
    $c('cFeed').classList.add('feed-switching');
  }
  return { wasClosed };
}
// (opening: the chat was closed, or closing, before this. A caller that has already stopped the close animation says so.)
function show(opening = false) {
  const chat = $c('chat');
  opening = opening || chat.hidden || chat.classList.contains('closing');
  cancelCloseAnim();
  if (opening && !PANE && !SOLO) Shell.captureReturn();
  chat.hidden = false;
  chat.classList.remove('show-rail', 'show-ledger');
  let noLedger = false; try { noLedger = localStorage.getItem('ledger') === 'off'; } catch { /* default */ }
  chat.classList.toggle('no-ledger', noLedger);
  document.body.classList.add('chat-open');
  if (typeof toast === 'function' && toast.dismiss) toast.dismiss('day-record');
  setNavOpen(false);
  if (!$c('drawer').hidden) $c('drawer').hidden = true;
  renderRail();
  if (typeof renderKeep === 'function') renderKeep();   // the line over the chat is this chat's
  if (opening) { growFrom(chat); if (typeof noteStep === 'function') noteStep(); }
  if (window.Split && Split.restore) Split.restore();
}

async function begin(info, { mode = 'resume', sessionId = null, cwd = null, parent = null } = {}) {
  const switchDir = pendingChatDir, ghost = pendingGhost;
  pendingChatDir = null; pendingGhost = null;
  endSwitch();   // the message box is this chat's from here
  reset();
  const gen = C.gen, sw = switchSeq;
  // Stopped by leaving this chat, or by a switch to another begun while this one is still opening. (Not by an open
  // that is still asking something first: if that's called off, this one carries on.)
  const stale = () => gen !== C.gen || sw !== switchSeq;
  C.key = info.key; C.info = info; C.sessionId = info.sessionId || sessionId;
  C.related = null; setTimeout(loadRelated, 0);
  C.background = info.background || [];
  C.provider = info.provider || 'claude';
  window.ChatReading?.start();
  C.mate = info.mate && info.mate !== C.provider ? info.mate : null;
  if (C.provider === 'claude' && !cmdsFresh()) loadCommands();   // so the first "/" already lists them
  if (info.modes) modeOptions(info.modes);
  if (info.permissionMode) setMode(info.permissionMode);
  if (info.models && info.models.length) C.mi.main = info;
  const crew = info.crew || {};
  C.crewKinds = (crew.kinds || []).filter(k => k !== C.provider);
  C.focus = C.mate;
  C.compThread = (C.mate && crew.threads && crew.threads[C.mate]) || info.companionThread || null;
  const threads = { ...(crew.threads || {}) };
  if (!Object.keys(threads).length && info.companionThread) threads[C.mate || partnerProv()] = info.companionThread;
  delete threads[C.provider];
  C.compHist = Object.fromEntries(Object.entries(threads).filter(([, id]) => id).map(([k, id]) => [k, { thread: id, pending: [], cursor: null, more: false }]));
  // The running ones: each by its kind (an older server says just the one companion).
  const running = Object.entries(crew.running || {}).filter(([k]) => k !== C.provider);
  if (!running.length && info.companionKey) running.push([null, info.companionKey]);
  const order = running.sort(([a]) => (a === C.mate ? 1 : -1));   // the one in view attaches last
  mergeStart(running.length ? (running.every(([k]) => k) ? running.map(([k]) => k) : true) : false);
  await Promise.all(order.map(async ([k, key]) => {
    try { const ci = await api('/api/chat/attach', { key }); if (stale()) return; attachComp(ci); } catch { replayed(k || 'comp'); /* it has stopped */ }
  }));
  if (C.mate) focusMate(C.mate); else C.focus = partnerProv();
  if (stale()) return;
  setTarget('main', false);
  $c('chat').classList.toggle('codex', C.provider === 'codex');
  $c('chat').classList.toggle('cursor', C.provider === 'cursor');
  $c('chat').classList.toggle('gemini', C.provider === 'gemini');
  const [s, p] = findSession(C.sessionId);
  noteLastChat(C.sessionId, (s && s.title) || info.title, p && p.name);
  C.title = info.title && info.title !== 'New chat' ? info.title : mode === 'new' ? 'New chat' : mode === 'fork' ? `${s ? s.title : 'Chat'} (copy)` : (s ? s.title : info.title || 'Chat');
  C.folder = info.folder || (p ? p.name : (cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() : ''));
  $c('cCrest').innerHTML = crestHtml(p || (C.folder ? { name: C.folder, cwd: info.cwd || cwd } : null), 40);
  $c('cTitle').textContent = C.title;
  $c('cFolder').textContent = C.folder;
  C.parent = parent; refreshCrumb();
  headerAccount(info.accountId, info.accountName);
  setState(info.state || 'starting');
  show();
  if (mode !== 'new' && C.sessionId) {
    // Show skeleton only when there's no ghost snapshot holding the previous chat smoothly in view.
    if (!ghost) $c('cFeed').insertAdjacentHTML('beforeend', '<div class="c-skel" aria-hidden="true"><i class="u"></i><i></i><i class="s"></i><i class="u"></i><i></i></div>');
    try { await loadHistory(); } catch (err) {
      // A chat that's running but hasn't saved any history yet (a new one) simply has nothing earlier.
      if (!(err.status === 404 && C.key && C.state !== 'ended')) toast(`Couldn’t load earlier messages: ${err.message}`, 8000, null, { tone: 'error' });
    }
    if (stale()) return;
    $c('cFeed').querySelector('.c-skel')?.remove();
  }
  if (mode === 'new' && !(S.org && S.org.commander && (info.cwd || cwd) === S.org.commander.cwd)) welcome(info.cwd || cwd);
  restoreDraft();
  if (typeof syncShellMode === 'function') syncShellMode();
  if (typeof renderQueueBar === 'function') renderQueueBar();
  if (window.GitWorkUI && (info.cwd || cwd)) GitWorkUI.refresh(info.cwd || cwd);
  connect();
  if (window.ChatReading) await ChatReading.restore();
  else { toBottom(); settle().then(() => { if (gen === C.gen && !unseen) toBottom(); }); }
  if (stale()) return;
  C.ready = true;
  if (ghost || switchDir) playChatSwap(ghost, switchDir);
  else if (motionOk() && !document.hidden && !sagaLook() && mode !== 'new' && $c('cScroll').animate) {
    $c('cScroll').animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  }
  markSeen(findActivity(info.key) || { key: info.key, sessionId: C.sessionId, finishedAt: Date.now() });
  renderRail(); if (typeof renderSide === 'function') renderSide(); renderLedgerSoon(); syncFav();
  $c('cText').focus();
}

// (Not "open"/"close": as page-wide names those would replace the browser's window.open and window.close.)
// Opening takes a moment, and the replies can come back in any order: the chat you clicked last is the
// one that opens, and you're not moved away from what you've started in the meantime.
let openSeq = 0;
async function openChatView({ sessionId = null, cwd = null, mode = 'resume', force = false, accountId = null, provider = null, initialText = '', separate = false, parent = null, model = null, effort = null } = {}) {
  const seq = ++openSeq;
  const a = (accountId && S.accounts.find(x => x.id === accountId)) || current();
  if (sessionId) speedMark('chat');
  const [known] = sessionId ? findSession(sessionId) : [null];
  // A copy is a second chat: said plainly first, so it isn't made by accident (they piled up, each
  // carrying on the same work, with no telling which was the one).
  if (mode === 'fork' && !(await window.appConfirm(`Make a copy of “${(known && known.title) || 'this chat'}”?\n\nA copy is a second chat with the same history so far, separate from now on, named “(copy)”. Both can work at the same time, in the same files.\n\nTo keep to one chat, wait for it to finish where it is (or close it there and choose Continue it here) instead.`, { ok: 'Make a copy' }))) return undefined;
  // An OpenClaw agent's session is read here; it carries on in OpenClaw.
  if (known && known.provider === 'openclaw') return watch({ sessionId: known.id, source: 'openclaw' });
  const prov = provider || (known && known.provider) || 'claude';
  // One chat per project: a new Codex chat where a Claude chat is open (or the other way round) adds
  // that one to the open chat instead, unless you'd rather have a separate chat. Esc does neither.
  if (mode === 'new' && cwd && !separate && !['cursor', 'gemini'].includes(prov)) {
    const same = d => String(d || '').replace(/[\\/]+$/, '').toLowerCase();
    const here = S.activity.find(x => x.source === 'app' && !x.parentKey && x.phase !== 'ended' && same(x.cwd) === same(cwd) && (x.provider || 'claude') !== prov && !['cursor', 'gemini'].includes(x.provider));
    if (here) {
      const name = PROV_NAME[prov];
      const join = await window.appConfirm(`Add ${name} to “${here.title || 'the open chat'}”?\n\nThat chat is already open in this project. ${name} joins it and reads everything in it, so the work stays in one place.`, { ok: `Add ${name} to it`, cancel: `Start a separate ${name} chat`, escape: null });
      if (join === null) return undefined;
      if (!join) return openChatView({ sessionId, cwd, mode, force, accountId, provider, initialText, separate: true });
      await openKey(here.key);
      setTarget('comp');
      if (initialText) placeText(initialText, true);
      return undefined;
    }
  }
  // A new Claude chat about to open as an account that's out of usage: offer the one with room.
  if (mode === 'new' && prov === 'claude' && !accountId && a) {
    const alt = await roomierAccount(a);
    if (alt) return openChatView({ sessionId, cwd, mode, force, accountId: alt.id, provider, initialText });
  }
  previewChatShell({ sessionId, cwd, mode, provider: prov, accountId: a ? a.id : null, accountName: a ? a.name : '', seq });
  let info;
  try {
    // A Codex chat asked for as one of your Codex accounts (its account menu) runs as that one.
    info = await api('/api/chat/open', { account: prov === 'cursor' ? (cursorAcct(accountId) ? accountId : null) : prov === 'codex' && accountId && codexAcct(accountId) ? accountId : a.id, sessionId, cwd, mode, force, provider: prov, parent: mode === 'new' ? parent : null, ...(mode === 'new' && model ? { model } : {}), ...(mode === 'new' && effort ? { effort } : {}) });
  } catch (err) {
    // (Whether this is still the open you asked for is settled first: putting the preview back can close the chat, or
    // open the one underneath again, and either moves the count on.)
    const current = seq === openSeq;
    undoPreview(seq);   // (only if no newer switch has taken over)
    if (!current) return undefined;
    if (['codex-signin', 'codex-missing', 'gemini-signin', 'gemini-missing'].includes(err.reason)) { toast(err.message, 9000); return undefined; }
    if (err.reason === 'running') {
      if (await window.appConfirm(`${err.message}\n\nOpen it here anyway, or watch it live without touching it?`, { ok: 'Open it here anyway', cancel: 'Watch it live' })) return openChatView({ sessionId, cwd, mode, force: true, accountId: a.id, provider, initialText, parent });
      return watch({ sessionId, source: 'terminal' });
    }
    throw err;
  }
  if (prov !== 'codex' && info.attached && info.accountId !== a.id) toast(`This chat was already open here as ${info.accountName}, so it continues as ${info.accountName}.`, 7000);
  else if (info.remembered && info.permissionMode) {
    const label = ((info.modes || []).find(m => m.value === info.permissionMode) || {}).label || MODE_LABELS[info.permissionMode] || info.permissionMode;
    toast(`Opened in “${label}”, as you left it${mode === 'new' ? ' in this project' : ''}.`, 3500);
  }
  if (seq !== openSeq) { undoPreview(seq); return undefined; }   // you've gone to another chat since (it stays open, on the hub)
  await begin(info, { mode, sessionId, cwd, parent: mode === 'new' ? parent : null });
  // Started from a prompt: it waits in the message box so you can adjust it before sending.
  // (Not into another chat's box: one switched to while this was opening.)
  if (initialText && !pendingSwitch && C.key === info.key) placeText(initialText, true);
  return undefined;
}

async function openKey(key, { initialText = '', again = false } = {}) {
  const seq = ++openSeq;
  const act = findActivity(key);
  if (act) previewChatShell({ key, sessionId: act.sessionId, cwd: act.cwd, mode: act.sessionId ? 'resume' : 'new', provider: act.provider || 'claude', title: act.title, folder: act.folder, accountId: act.accountId, accountName: act.accountName, seq, again });
  let info;
  try {
    info = await api('/api/chat/attach', { key });
  } catch (err) {
    const current = seq === openSeq;   // (settled first, as in openChatView)
    undoPreview(seq);   // (only if no newer switch has taken over)
    if (!current) return;   // a newer open has taken over: its ghost and header stay
    throw err;
  }
  if (seq !== openSeq) { undoPreview(seq); return; }
  await begin(info, { mode: info.sessionId ? 'resume' : 'new', sessionId: info.sessionId, cwd: info.cwd });
  if (initialText && !pendingSwitch && C.key === info.key && !$c('cText').value.trim()) placeText(initialText, true);
}

// Read-only, live view of a chat running somewhere else (a terminal, the desktop app).
async function watch({ sessionId, source = 'terminal' }) {
  ++openSeq;
  // Nothing of a switch still waiting carries over: its ghost, its lock, its direction or its mark in the sidebar.
  const switching = !!pendingSwitch;
  endSwitch(); pendingChatDir = null; clearChatGhost();
  if (switching) refreshNavMarks();
  reset();
  C.watch = { sessionId, source }; C.sessionId = sessionId;
  const [s, p] = findSession(sessionId);
  C.provider = s && ['codex', 'gemini', 'cursor', 'openclaw'].includes(s.provider) ? s.provider : 'claude';
  window.ChatReading?.start();
  const oc = C.provider === 'openclaw';
  if (oc) PROV_NAME.openclaw = String(s.agentName || 'OpenClaw').replace(/[<>&"']/g, '');   // it's shown as HTML
  $c('chat').classList.toggle('openclaw', oc);
  C.title = s ? s.title : 'Chat'; C.folder = p ? p.name : '';
  C.info = { cwd: p ? p.cwd : null, accountId: s && s.lastOpened ? s.lastOpened.account : null, accountName: s && s.lastOpened ? s.lastOpened.accountName : '' };
  $c('cTitle').textContent = C.title; $c('cFolder').textContent = C.folder; C.parent = null; refreshCrumb();
  $c('cCrest').innerHTML = crestHtml(p, 40);
  headerAccount(C.info.accountId, C.info.accountId ? C.info.accountName : (oc ? `OpenClaw · ${PROV_NAME.openclaw}` : source === 'terminal' ? 'In a terminal' : 'In another app'));
  setState(source === 'terminal' || source === 'openclaw' ? 'watching' : 'readonly');
  $c('cMode').hidden = true;
  // An OpenClaw session is live AND writable: what you send becomes a follow-up turn in it.
  $c('cCompose').hidden = !oc;
  if (oc) { $c('cText').placeholder = `Write to ${PROV_NAME[C.provider]}…`; $c('cText').rows = 1; }
  $c('cWatch').hidden = false;
  // Left running by the app before it restarted: it opens here again by itself, so no copy is offered.
  const leftover = !oc && S.activity.some(x => x.leftover && x.sessionId && x.sessionId.toLowerCase() === String(sessionId).toLowerCase());
  C.watch.leftover = leftover;
  $c('cWatch').innerHTML = leftover ? '<p><b>Finishing from before the restart.</b> The app was closed while this chat was working, so it carried on by itself. Read along here: once it has finished, it opens here again by itself, as this chat. No need to make a copy.</p>'
    : oc ? '<p><b>Live.</b> This OpenClaw agent’s session carries on in OpenClaw; new messages appear here by themselves, and what you send becomes your next turn in it.</p>'
    : source === 'terminal'
    ? '<p><b>Watching live.</b> This chat is running in a terminal, so you can read along here and reply in its terminal window. New messages appear by themselves.</p><button type="button" class="btn" data-c="fork">Open a copy here</button>'
    : '<p><b>Read-only.</b> This chat was last used in another app, like the desktop app. Continue it here if it’s closed there.</p><button type="button" class="btn prime" data-c="takeover">Continue it here</button><button type="button" class="btn quiet" data-c="fork">Open a copy</button>';
  show();
  const gen = C.gen;
  try { const h = await loadHistory(); if (gen !== C.gen) return; C.watchSig = sigOf(h); } catch (err) { toast(`Couldn’t read this chat: ${err.message}`, 8000, null, { tone: 'error' }); }
  if (gen !== C.gen) return;
  syncFav();
  if (window.ChatReading) await ChatReading.restore(); else toBottom();
  if (gen !== C.gen) return;
  markSeen(findActivity(`s:${sessionId}`) || { sessionId, finishedAt: Date.now() });
  renderRail(); renderLedgerSoon();
  if (window.GitWorkUI && C.info && C.info.cwd) GitWorkUI.refresh(C.info.cwd);
  clearInterval(C.watchTimer);
  C.watchTimer = setInterval(() => { if (C.watch && !document.hidden) refreshWatch(); }, 4000);
}
const sigOf = h => (h ? `${h.start}:${h.items.length}:${JSON.stringify(h.items[h.items.length - 1] || '').length}` : '');
let watchBusy = false;
async function refreshWatch() {
  if (!C.watch || watchBusy) return;
  const id = C.watch.sessionId, gen = C.gen;
  // A chat left running from before the restart, now open here again: the window becomes that chat.
  if (C.watch.leftover && liveOf(id)) return openChatView({ sessionId: id });
  watchBusy = true;
  try {
    const h = await api(`/api/chat/history?${new URLSearchParams({ id, provider: C.provider })}`);
    if (gen !== C.gen || !C.watch || C.watch.sessionId !== id || sigOf(h) === C.watchSig) return;
    // Reading further up? Don't move the page; count it, and catch up when you come back down.
    if (!nearBottom()) { C.watchPending = true; if (!unseen) { unseen = 1; syncJump(); } return; }
    C.watchSig = sigOf(h); C.watchPending = false;
    const open = new Set([...$c('cFeed').querySelectorAll('details[open][data-tool-id]')].map(d => d.dataset.toolId));
    ledgerReset();
    PARTS.clear();
    BLOCKS.clear();
    $c('cFeed').classList.remove('feed-switching');
  $c('cFeed').innerHTML = '<button type="button" class="c-earlier" id="cEarlier" hidden></button>';
    for (const it of h.items) renderItem($c('cFeed'), it, false);
    for (const d of $c('cFeed').querySelectorAll('details[data-tool-id]')) if (open.has(d.dataset.toolId)) d.open = true;
    // The rebuilt feed gets its kept changes, reviews and "queued for later" marks again.
    for (const x of C.extras || []) x.done = false;
    applyExtras(); laterMarks();
    C.historyStart = h.start; C.historyCursor = h.cursor || null;
    $c('cEarlier').hidden = h.start <= 0;
    $c('cEarlier').textContent = 'Show earlier messages';
    toBottom();
  } catch { /* try again next time */ } finally { watchBusy = false; }
}

function patchCurrentAfterChat() {
  if (S.view === 'hub' && $('awaitList')) {
    // Patched in place (the page isn't drawn again), but every part the full drawing has: Recent chats when they
    // first appear (that does need the whole hub), the notes at the top, the launch box, the jump bar and Companion.
    if ($('secRecent') && !$('recentList') && allSessions().length) { renderHub(); return; }
    renderHubLists(); renderLive(); renderQueue(); renderRaces(); renderPrHub();
    for (const [id, html] of [['reopenSlot', reopenHtml()], ['guardSlot', guardHtml()]]) {
      const el = $(id), t = document.createElement('template'); t.innerHTML = html;
      if (el && el.innerHTML !== t.innerHTML) el.innerHTML = html;
    }
    if (typeof V6Home === 'object' && typeof V6 === 'object' && V6.active()) V6Home.mount();
    renderAideHub(); renderJump();
  } else if (S.view === 'folder' && $('wpHero')) {
    renderFolder();
  } else {
    const y = pageScrollY();
    renderMain();
    pageScroller().scrollTo({ top: y, behavior: 'instant' });
  }
}
function closeChatView(silent) {
  window.ChatReading?.leave();
  ++openSeq; C.gen = (C.gen || 0) + 1;   // anything still opening or loading is for a chat you've left
  const gen = C.gen;
  if (C.es) { C.es.close(); C.es = null; }
  for (const c of Object.values(C.comps)) if (c && c.es) { c.es.close(); c.es = null; }
  closePick();
  closeAside(); closeLightbox(); closeTogether(); resetRun();
  clearInterval(C.watchTimer);
  const chat = $c('chat');
  const switching = !!pendingSwitch;
  endSwitch(); pendingChatDir = null;
  clearChatGhost();
  $c('cFeed').classList.remove('feed-switching');
  const animateOut = !silent && !chat.hidden && !chat.classList.contains('closing') && motionOk() && !document.hidden && !sagaLook();
  cancelCloseAnim();
  document.body.classList.remove('chat-open');
  C.key = null; C.watch = null;
  if (animateOut) {
    chat.classList.add('closing');
    // (The page is free at once, but the chat keeps its layout while it fades: full screen on a phone, focus mode.)
    document.body.classList.add('chat-closing');
    chat.style.pointerEvents = 'none';
    const finish = () => {
      if (C.gen !== gen || !chat.classList.contains('closing')) return;
      cancelCloseAnim();
      chat.hidden = true;
    };
    C.closeAnim = chat.animate(
      [{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }, { opacity: 0, transform: 'translate3d(0, 22px, 0) scale(.955)' }],
      { duration: 210, easing: 'cubic-bezier(.32, 0, .67, 0)', fill: 'forwards' },
    );
    const pg = $('page');
    if (pg && pg.animate && !PANE && !SOLO) {
      pg.animate([{ transform: 'scale(.972)', opacity: 0.55 }, { transform: 'scale(1)', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    }
    C.closeAnim.finished.then(finish, finish);
    C.closeTimer = setTimeout(finish, 260);
  } else {
    chat.hidden = true;
  }
  hubCatchUp();   // what the hub missed while the chat covered it
  updateTitle(); renderBar();
  if (switching) refreshNavMarks();   // (the switch marked the next chat's row by hand)
  // Imperial and Rebel: the page behind is drawn again whole, then your place on it comes back (as in 6.20.0).
  if (!silent && sagaLook()) { loadSessions().then(() => { renderSide(); renderMain(); Shell.restoreReturn(); }).catch(() => { Shell.restoreReturn(); }); return; }
  if (!silent) {
    Shell.restoreReturn();
    loadSessions().then(() => { if (!ChatUI.isOpen()) { renderSide(); patchCurrentAfterChat(); } }).catch(() => {});
  }
}

/* ---------- selecting ---------- */
// Select all (a phone's, or Ctrl+A) takes the whole page: the header, every button, the message box.
// In a chat it keeps to what you were in instead: the code block, else the message. Once that's all
// selected, Select all again takes the whole conversation (still not the page around it).
const Sel = { in: null, whole: false };
const selHost = n => { const el = n && (n.nodeType === 1 ? n : n.parentElement); return el ? el.closest('#cFeed pre, #cFeed .md, #cFeed .ububble') : null; };
const flat = s => s.replace(/\s+/g, ' ').trim();
function onSelection() {
  if ($c('chat').hidden) return;
  const sel = document.getSelection();
  if (!sel || !sel.rangeCount) return;
  const r = sel.getRangeAt(0), a = selHost(r.startContainer);
  if (a && a === selHost(r.endContainer)) { Sel.in = a; Sel.whole = !r.collapsed && flat(r.toString()) === flat(a.textContent); return; }
  if (r.collapsed) { Sel.in = null; return; }
  // A selection that runs from the chat's header to its message box is Select all.
  const head = $c('chat').querySelector('.c-head'), foot = $c('cCompose');
  if (!Sel.in || !Sel.in.isConnected || !r.intersectsNode(head) || !r.intersectsNode(foot)) return;
  sel.selectAllChildren(Sel.whole ? $c('cFeed') : Sel.in);
}
document.addEventListener('selectionchange', onSelection);

// Focus mode: just the conversation (and its partner); the side list and panel step aside. Ctrl+\
// toggles it; it's remembered on this device.
function toggleFocus(on = !$c('chat').classList.contains('focus')) {
  $c('chat').classList.toggle('focus', on);
  document.body.classList.toggle('chat-focus', on);   // for styles outside the chat (a :has() on the page would slow every chat down)
  Shell.sync();
  store('chat-focus', on ? '1' : '');
  toast(on ? 'Focus mode: just the conversation. Ctrl+\\ brings the rest back.' : 'The side list and panel are back.', 2500);
}
if (store('chat-focus') === '1') document.addEventListener('DOMContentLoaded', () => { $c('chat').classList.add('focus'); document.body.classList.add('chat-focus'); });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === '\\' && !$c('chat').hidden) { e.preventDefault(); toggleFocus(); }
});
// The side panel is a pull-out drawer when the window, at its interface size, is 1320px or narrower.
const ledgerDrawer = () => PANE || window.innerWidth / uiScale() <= 1320 || $c('chat').classList.contains('split');
function syncNarrow() { document.documentElement.classList.toggle('ui-narrow', uiScale() > 1 && ledgerDrawer()); }
window.addEventListener('resize', syncNarrow);
document.addEventListener('lookchange', syncNarrow);
syncNarrow();
/* ---------- events ---------- */
function lightbox(src, from) { openGallery(src, from); }
// Branch: a new chat with everything up to the end of this reply. Rewind: that, and the files the
// later replies changed put back as they were (each reply's Undo, newest first).
async function branchFrom(turn) {
  const mid = [...turn.querySelectorAll('.part[data-mid]')].map(p => p.dataset.mid).pop();
  if (!mid || !C.sessionId) { toast('This reply can’t be branched from yet.', 3000); return; }
  const later = [...$c('cFeed').querySelectorAll('.chg[data-src="main"]:not(.undone)')].filter(b => !turn.contains(b) && (turn.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && b._ev && ownFiles(b._ev).length);
  const pick = await appChoice(`Start a new chat from the end of this reply?\n\nIt has everything up to here, and none of what came after. This chat stays as it is.${later.length && C.key ? `\n\n${later.length} later repl${later.length === 1 ? 'y' : 'ies'} changed files. Rewind puts those back as they were here, too.` : ''}`, [
    { v: 'branch', label: 'Branch from here', kind: 'prime' },
    ...(later.length && C.key ? [{ v: 'rewind', label: 'Branch and rewind the files' }] : []),
    { v: '', label: 'Cancel', kind: 'quiet' },
  ]);
  if (!pick) return;
  const r = await api('/api/chat/branch', { sessionId: C.sessionId, mid });
  let kept = 0;
  if (pick === 'rewind') {
    for (const b of later.reverse()) {
      const u = await api('/api/chat/undo', { key: C.key, turn: b._ev.turn }).catch(() => null);
      if (u) kept += (u.skipped || []).filter(x => x.why === 'changed since').length;
    }
  }
  await loadSessions().catch(() => {});
  await openChatView({ sessionId: r.sessionId });
  toast(pick === 'rewind' ? `Branched, and the files are back as they were${kept ? ` (${kept} changed since were left as they are)` : ''}.` : 'Branched. The original chat is as it was.', 5000);
}
// The folders this chat has pointed to, nearest the link first: where a file it only names is likely to be.
function foldersNear(el) {
  const links = [...$c('cFeed').querySelectorAll('.flink[data-path]')];
  const at = Math.max(0, links.indexOf(el));
  const out = [];
  for (const x of links.map((l, i) => [l, Math.abs(i - at)]).sort((a, b) => a[1] - b[1]).map(([l]) => l)) {
    if (x === el) continue;
    const p = x.dataset.path;
    const dir = /\.\w{1,8}$/.test(p) ? (DRIVE_PATH.test(p) ? p.replace(/[\\/][^\\/]*$/, '') : null) : p.replace(/[\\/]+$/, '');
    if (dir && !out.includes(dir)) out.push(dir);
    if (out.length >= 12) break;
  }
  return out;
}
function openFile(p, el = null) { return Viewer.open({ path: p, key: C.key, session: C.sessionId || (C.watch && C.watch.sessionId), cwd: C.info && C.info.cwd, near: el ? foldersNear(el) : [] }); }

document.addEventListener('DOMContentLoaded', () => {
  const chat = $c('chat');
  $c('cRail').addEventListener('pointerdown', railDown);
  document.addEventListener('pointermove', railMove);
  document.addEventListener('pointerup', railUp);
  document.addEventListener('pointercancel', railUp);
  // The click at the end of a drag doesn't open the chat that was dragged.
  $c('cRail').addEventListener('click', e => { if (Date.now() - Rail.dropped < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
  chat.addEventListener('click', wrap(async e => {
    const t = e.target;
    const pv = t.closest('[data-pv]');
    if (pv) { const at = pv.dataset.turn ? { turn: +pv.dataset.turn, src: pv.dataset.src || 'main', path: pv.dataset.pv } : null; if (at) { const ev = (pv.closest('.chg') || {})._ev; const f = ev && ev.files.find(x => x.path === at.path); if (f) Object.assign(at, { add: f.add, del: f.del, status: f.status }); at.key = keyOfCard(pv.closest('.chg'), at.src); } return showPreview(pv.dataset.pv, pv.dataset.kind, at); }
    const po = t.closest('[data-pvopen]'); if (po) return openFile(po.dataset.pvopen);
    if (t.closest('[data-pvclose]')) return closePreview();
    const fl = t.closest('.flink[data-path], [data-file]');
    if (fl) { e.preventDefault(); return openFile(fl.dataset.path || fl.dataset.file, fl); }
    const rv = t.closest('[data-reveal]');
    if (rv) { const r = await api('/api/reveal', { path: rv.dataset.reveal, key: C.key, session: C.sessionId }); if (r.dryRun) toast(`Would run: ${r.script}`); return; }
    const cp = t.closest('[data-copy]');
    if (cp) return copyText(cp.dataset.copy);
    const relB = t.closest('[data-rel]'); if (relB) return relatedAction(relB);
    const ri = t.closest('.ri');
    // Ctrl+click: beside this chat, not instead of it.
    if (ri && (e.ctrlKey || e.metaKey) && Split.can()) {
      if (ri.dataset.navchat) return openBeside({ sessionId: ri.dataset.navchat });
      const x0 = findActivity(ri.closest('li')?.dataset.k);
      return x0 ? openBeside({ key: x0.key, sessionId: x0.sessionId, title: x0.title }) : undefined;
    }
    if (ri && ri.dataset.navchat) {
      // A pinned chat that's closed: open it again, in this window (or watch it, if it's in a terminal).
      const id = ri.dataset.navchat;
      chat.classList.remove('show-rail'); S.closed.delete(`s:${id.toLowerCase()}`);
      if (isViewing({ sessionId: id })) return;
      return isRunning(id) ? watch({ sessionId: id, source: 'terminal' }) : openChatView({ sessionId: id });
    }
    if (ri) { const li = ri.closest('li'); const x = li && findActivity(li.dataset.k); chat.classList.remove('show-rail'); if (x && !isViewing(x)) return openActivity(x); return; }
    const thumb = t.closest('.thumb, .pic-b'); if (thumb) return lightbox(thumb.dataset.full, thumb);
    const cc = t.closest('.code-copy');
    if (cc) return copyText(cc.closest('.code').querySelector('code').textContent, null).then(ok => { if (ok) copiedButton(cc); });
    const codeRun = t.closest('.code-run');
    if (codeRun && window.TermUI) {
      const raw = codeRun.closest('.code').querySelector('code').textContent;
      const cmd = window.TermSafety ? TermSafety.extractCommand(raw) : raw.trim();
      return TermUI.run(cmd, { cwd: C.info && C.info.cwd });
    }
    const codePaste = t.closest('.code-paste');
    if (codePaste && window.TermUI) {
      const raw = codePaste.closest('.code').querySelector('code').textContent;
      return TermUI.paste(raw, { execute: false, cwd: C.info && C.info.cwd }).then(tab => {
        if (!tab) return;
        const lbl = codePaste.querySelector('span');
        const was = lbl ? lbl.textContent : '';
        if (lbl) lbl.textContent = 'Sent ✓';
        codePaste.classList.add('copied');
        setTimeout(() => { if (lbl) lbl.textContent = was; codePaste.classList.remove('copied'); }, 1500);
      });
    }
    if (t.closest('#cShellExit')) { if (typeof exitShellMode === 'function') exitShellMode(); return; }
    const qEdit = t.closest('[data-q-edit]');
    if (qEdit && typeof editQueuedItem === 'function') return editQueuedItem(qEdit.dataset.qEdit);
    const qNow = t.closest('[data-q-now]');
    if (qNow && typeof dispatchQueuedItem === 'function') return dispatchQueuedItem(C.key, qNow.dataset.qNow, { force: true });
    const qDrop = t.closest('[data-q-drop]');
    if (qDrop && typeof dropQueuedItem === 'function') return dropQueuedItem(qDrop.dataset.qDrop);
    const more = t.closest('.tg-more'); if (more) { const g = more.closest('.tools'); g.classList.toggle('open'); updateGroup(g); return; }
    const rm = t.closest('[data-rm]'); if (rm) { const [a] = C.attachments.splice(+rm.dataset.rm, 1); if (a && a.url) URL.revokeObjectURL(a.url); renderAttachments(); return; }
    // A picture you're about to send: full size, to check it (and copy or save it).
    const att = t.closest('.att:not(.file):not(.pending) img');
    if (att) { const list = [...$c('cAtt').querySelectorAll('.att:not(.file):not(.pending) img')].map((im, i) => ({ src: im.src, path: null, cap: `Picture ${i + 1} you’re sending`, noAttach: true })); return openGallery(att.src, null, list); }
    const rmf = t.closest('[data-rmf]'); if (rmf) { const f = C.files.splice(+rmf.dataset.rmf, 1)[0]; if (f && f.xhr && !f.rel) f.xhr.abort(); renderAttachments(); return; }
    if (t.closest('#cEarlier')) return loadEarlier();
    const pb = t.closest('.perm [data-p]'); if (pb) return answer(pb);
    const rl = t.closest('[data-relay]'); if (rl) { if (rl.dataset.kind) focusMate(rl.dataset.kind); return setTarget(rl.dataset.relay); }
    const bp = t.closest('[data-build]');
    if (bp) return buildPlan(bp).catch(err => toast(err.message));
    const crew = t.closest('[data-crew]');
    if (t.closest('#cTogether')) { togetherClick(t); return; }
    if (crew) { const src = crew.dataset.crew; if (src === 'together') return closeTogether() || openTogether(); closeTogether(); if (src === 'comp' && crew.dataset.kind && crew.dataset.kind !== C.mate) { focusMate(crew.dataset.kind); if (Pick.src === 'comp') closePick(); return setTarget('comp'); } if (duo() && C.target !== src) return setTarget(src); return !$c('cPick').hidden && Pick.src === src ? closePick() : openPick(src); }
    const pm = t.closest('#cPick [data-model]'); if (pm) return pickModel(Pick.src, { model: pm.dataset.model });
    const pp = t.closest('#cPick [data-preset]');
    if (pp) { const p = presetsFor(Pick.src).find(x => x.id === pp.dataset.preset); if (p) return pickModel(Pick.src, { model: p.model, ...(p.effort ? { effort: p.effort } : {}) }); return undefined; }
    const ps = t.closest('#cPick [data-picksrc]');
    if (ps) {
      // Another of the crew's tab puts that one in view, as its pill does.
      if (ps.dataset.kind && ps.dataset.kind !== C.mate) {
        const from = Pick.from;
        focusMate(ps.dataset.kind);
        if (C.target === 'comp') setTarget('comp', false); else renderCrew();
        Pick.from = from;
      }
      return openPick(ps.dataset.picksrc);
    }
    if (t.closest('#cPick [data-pickdone]')) return closePick();
    const pe = t.closest('#cPick [data-effort]'); if (pe) return pickModel(Pick.src, { effort: pe.dataset.effort });
    const ts = t.closest('.tg-sum');
    if (ts) {
      const g = ts.closest('.tools');
      const unfolding = g.classList.contains('folded');
      g.classList.toggle('folded');
      g._opened = !g.classList.contains('folded');
      if (unfolding) {
        g.classList.add('just-opened');
        clearTimeout(g._openT);
        g._openT = setTimeout(() => g.classList.remove('just-opened'), 260);
      }
      return updateGroup(g);
    }
    const gi = t.closest('[data-giveimg]'); if (gi) return giveImage(gi.dataset.giveimg);
    const gitEl = t.closest('[data-git]');
    if (gitEl && window.GitWorkUI) return GitWorkUI.handleClick(gitEl);
    const c = t.closest('[data-c]'); if (!c) return;
    switch (c.dataset.c) {
      case 'back': if (PANE) return parent.splitFromPane(window, 'close'); if (SOLO) { window.close(); return undefined; } return closeChatView();
      case 'split': return c.getAttribute('aria-expanded') === 'true' ? closeMenu() : splitMenu(c);
      case 'terminal': return window.TermUI ? TermUI.toggle() : undefined;
      case 'acct': return c.getAttribute('aria-expanded') === 'true' ? closeMenu() : acctMenu(c);
      case 'acctcancel': return cancelSwitch();
      case 'paneclose': return parent.splitFromPane(window, 'close');
      case 'paneswap': return parent.splitFromPane(window, 'swap');
      case 'rail': return chat.classList.toggle('show-rail');
      case 'ledger': {
        if (ledgerDrawer()) return chat.classList.toggle('show-ledger');
        const off = !chat.classList.contains('no-ledger');
        chat.classList.toggle('no-ledger', off);
        try { localStorage.setItem('ledger', off ? 'off' : 'on'); } catch { /* fine */ }
        return renderLedgerSoon();
      }
      case 'attach': return attachMenu(c);
      case 'prompts': return c.getAttribute('aria-expanded') === 'true' ? closeMenu() : promptsMenu(c);
      case 'chip': { const pr = S.prompts.find(x => x.id === c.dataset.pid); if (pr) insertPrompt(pr, true); return undefined; }
      case 'stop': if (C.provider === 'openclaw') return; C.interruptedAt = Date.now(); return Promise.all(activeTargets().map(x => api('/api/chat/interrupt', { key: x.key })));
      case 'compact': return compactNow(c.dataset.src || 'main', c.dataset.kind);
      // The model line in the side panel: the same picker as the model in the message box.
      case 'model-pick': if (ledgerDrawer()) chat.classList.remove('show-ledger'); return openPick('main');
      case 'chgview': return viewChanges(c.closest('.chg'));
      case 'allchg': return viewAllChanges();
      // Its project's page; the chat carries on, and it's a click away in the sidebar.
      case 'project': {
        const cwd = C.info && C.info.cwd, p = cwd && S.projects.find(x => x.cwd.toLowerCase() === cwd.toLowerCase());
        if (!p || SOLO) return undefined;
        ChatUI.close();
        return go('folder', p.cwd);
      }
      case 'chgundo': return undoChanges(c.closest('.chg'));
      case 'review': return startReview(c.dataset.base || null, c.dataset.by || 'codex');
      case 'limitas': { const card = c.closest('.limit-card'); if (card && card._auto) { clearTimeout(card._auto); card._auto = 0; } return continueAs(c.dataset.acct); }
      case 'limitnoauto': { const card = c.closest('.limit-card'); if (card) { clearTimeout(card._auto); card._auto = 0; c.closest('.lm-auto').remove(); } return undefined; }
      case 'limithand': { noAutopilot(c); return handOver(c.dataset.to); }
      case 'mcpsign': case 'mcpall': case 'mcpcopy': case 'mcpcancel': case 'mcppaste': case 'mcpskip': return mcpCardAction(c.dataset.c, c);
      case 'stuckwait': return c.closest('.stuck-card').remove();
      // Codex didn't take a Stop: start it afresh (its chats carry on, on the new one).
      case 'codexrestart': { c.disabled = true; return api('/api/chat/codex-restart', { key: C.key }).then(r => toast(r.restarted ? 'Starting Codex afresh…' : r.running ? 'Codex was just started afresh.' : 'Codex isn’t running now: it starts afresh with your next message.', 3000)).catch(err => { c.disabled = false; toast(err.message, 6000); }); }
      case 'stuckstop': { const card = c.closest('.stuck-card'); C.interruptedAt = Date.now(); card.remove(); return api('/api/chat/interrupt', { key: keyOfCard(card, card.dataset.src) }); }
      case 'limitwait': case 'limitnowait': { const card = c.closest('.limit-card'); noAutopilot(c); return card && card._ev ? waitForReset(card._ev, card.dataset.src || 'main', c.dataset.c === 'limitnowait', keyOfCard(card, card.dataset.src || 'main')) : undefined; }
      case 'rvfix': case 'rvfixall': case 'rvloop': case 'rvstop': return reviewAction(c.dataset.c, c.closest('.review'), Number(c.dataset.i));
      case 'relay': return relay(c.closest('.turn'));
      case 'fav': { const id = C.sessionId || (C.watch && C.watch.sessionId); if (id) window.toggleFav(id); return undefined; }
      case 'focus': { const id = C.sessionId || C.watch?.sessionId; if (id) await setChatFocus(id, !isChatFocused(id)); return; }
      case 'branch': return branchFrom(c.closest('.turn'));
      case 'turnmore': {
        // The rest of what a reply offers, in one small menu (the row keeps Copy, review and hand-off).
        const turn = c.closest('.turn'), claudeReply = (turn.dataset.prov || C.provider) === 'claude' && C.provider === 'claude';
        return showMenu(c, [
          { glyph: '⏳', label: 'Do this later', hint: 'its next steps, each its own chat later', run: () => openLaterDialog(turn) },
          ...(claudeReply ? [{ glyph: '⑂', label: 'Branch from here', hint: 'a new chat up to this reply; this one stays', run: () => branchFrom(turn) }] : []),
          '-',
          { glyph: '⧉', label: 'Copy as Markdown', run: () => { const text = turnMarkdown(turn); if (text) copyText(text); } },
        ]);
      }
      case 'followup': return openLaterDialog(c.closest('.turn'));
      case 'laterhub': { closeChatView(); go('hub'); setTimeout(() => $('secQueue')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 300); return undefined; }
      case 'copyturn': {
        // The reply as written (Markdown), not as shown: headings, lists and code fences come along.
        const text = turnMarkdown(c.closest('.turn'));
        if (!text) { toast('This reply has no text to copy yet.', 2500); return undefined; }
        return copyText(text, null).then(ok => { if (ok) copiedButton(c); });
      }
      case 'restart': { const id = C.sessionId, accountId = C.info && C.info.accountId, provider = C.provider; return openChatView({ sessionId: id, mode: 'resume', accountId: provider === 'claude' ? accountId : null, provider }); }
      case 'fork': { const id = C.watch && C.watch.sessionId; return openChatView({ sessionId: id, mode: 'fork' }); }
      case 'takeover': { const id = C.watch && C.watch.sessionId; return openChatView({ sessionId: id, mode: 'resume' }); }
      case 'more': return showMenu(c, tidyChatMenu(c, C.watch && C.provider === 'openclaw' ? chatHeadItems() : C.watch ? [
        { glyph: '⧉', label: 'Open a copy here', hint: 'keeps the original', run: () => openChatView({ sessionId: C.watch.sessionId, mode: 'fork' }) },
        '-',
        ...chatHeadItems(),
        ...(C.provider === 'cursor' ? [] : [{ label: 'Copy terminal command', run: async () => { const r = await api('/api/command', { account: S.acct, sessionId: C.watch.sessionId }); return copyText(r.command, 'Copied the command.'); } }]),
      ] : [
        ...chatHeadItems().filter(x => x === '-' || !/^Stop this chat/.test(x.label)),
        '-',
        ...(C.provider === 'cursor' ? [] : [{ glyph: '➤', label: 'Move to a terminal', hint: 'same account', disabled: !C.sessionId, why: 'Send a message first', run: async () => {
          if (!(await window.appConfirm('Continue this chat in a terminal?\n\nIt stops here and resumes in a terminal window as the same account.', { ok: 'Move it' }))) return;
          const key = C.key; const r = await api('/api/chat/to-terminal', { key });
          if (C.key === key) closeChatView();
          toast(r.dryRun ? `Would open a ${r.how}:\n${r.script}` : `Continuing in a ${r.how}.`, 7000);
        } },
        { label: 'Copy terminal command', disabled: !C.sessionId, run: async () => { const r = await api('/api/command', { account: C.info.accountId, sessionId: C.sessionId }); return copyText(r.command, 'Copied the command.'); } },
        '-']),
        stopItem(),
      ]));
      default: return undefined;
    }
  }));
  chat.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('code.flink')) { e.preventDefault(); wrap(openFile)(e.target.dataset.path); return; }
    if (e.key === 'Escape' && !e.defaultPrevented && !Slash.open && $c('cFind').hidden && $c('cPick').hidden && (!$c('cTogether') || $c('cTogether').hidden) && $c('cLight').hidden && !document.querySelector('dialog[open]') && (typeof $ !== 'function' || (($('palette')?.hidden ?? true) && ($('menu')?.hidden ?? true)))) {
      const working = activeTargets();
      if (!working.length) return;
      e.preventDefault();
      if (Date.now() - (C.escArmed || 0) > 1600) { armEsc(working.map(x => x.name).join(' and ')); return; }
      disarmEsc();
      C.interruptedAt = Date.now();
      for (const x of working) wrap(() => api('/api/chat/interrupt', { key: x.key }))();
    }
  });
  $c('cMode').addEventListener('change', wrap(async e => { await api('/api/chat/mode', { key: C.key, mode: e.target.value }); toast(`Mode: ${(e.target.selectedOptions[0] || {}).textContent || e.target.value}. Remembered for this chat and new ones in ${C.folder || 'this project'}.`, 3000); renderLedgerSoon(); }));
  $c('cCompose').addEventListener('submit', e => { e.preventDefault(); wrap(sendMessage)(); });
  $c('cText').addEventListener('input', () => { recallReset(); grow(); syncShellMode(); Slash.moved = false; renderSlash(); saveDraft(); });
  $c('cText').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $c('cText')) closeSlash(); }, 120));
  $c('cSlash').addEventListener('mousedown', e => { const li = e.target.closest('[data-si]'); if (!li) return; e.preventDefault(); pickSlash(+li.dataset.si); });
  // A card's note (ui/decision.js): Enter sends the denial, Esc goes back to the choices.
  $c('cPending').addEventListener('keydown', e => {
    const card = e.target instanceof Element && e.target.closest('.perm');
    if (card) Decision.key(e, permHooks(card));
  });
  $c('cText').addEventListener('keydown', e => {
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !Slash.open && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing && recallStep(e.key === 'ArrowUp' ? -1 : 1)) { e.preventDefault(); return; }
    if (Slash.open && !e.isComposing) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); Slash.moved = true; Slash.sel = (Slash.sel + (e.key === 'ArrowDown' ? 1 : -1) + Slash.items.length) % Slash.items.length; return renderSlash(); }
      if (e.key === 'Tab' || (e.key === 'Enter' && (Slash.moved || Slash.kind === 'file') && !e.shiftKey)) { e.preventDefault(); return pickSlash(Slash.sel); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); Slash.dismissed = $c('cText').value; return closeSlash(); }
      if (e.key === 'Enter') closeSlash();
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); wrap(sendMessage)(); }
    if (e.key === '.' && e.ctrlKey && duo()) {
      e.preventDefault();
      const ks = crewKinds(), i = C.target === 'comp' ? ks.indexOf(C.mate) : -1;
      if (C.target === 'main') { focusMate(ks[0]); setTarget('comp'); } else if (C.target === 'comp' && i >= 0 && i < ks.length - 1) { focusMate(ks[i + 1]); setTarget('comp'); } else setTarget(C.target === 'comp' ? 'both' : 'main');
      return;
    }
    if (e.key === 'Escape' && !Slash.open && typeof isShellMode === 'function' && isShellMode()) { e.preventDefault(); e.stopPropagation(); exitShellMode(); return; }
    if (e.key === 'Escape' && !$c('cPick').hidden) { e.preventDefault(); closePick(); return; }
  });
  $c('cText').addEventListener('paste', e => {
    const files = [...(e.clipboardData && e.clipboardData.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  for (const id of ['cFile', 'cMedia', 'cCam', 'cVid']) $c(id).addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
  chat.addEventListener('dragover', e => { if (!C.watch && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); chat.classList.add('drop'); } });
  chat.addEventListener('dragleave', e => { if (e.target === chat || !chat.contains(e.relatedTarget)) chat.classList.remove('drop'); });
  chat.addEventListener('drop', e => { e.preventDefault(); chat.classList.remove('drop'); if (!C.watch) addFiles([...e.dataTransfer.files]); });
  if ('ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--dock-h', `${Math.round(document.querySelector('.c-dock').getBoundingClientRect().height)}px`)).observe(document.querySelector('.c-dock'));
  $c('cScroll').addEventListener('scroll', () => { if (!jumpRaf) jumpRaf = requestAnimationFrame(() => { jumpRaf = 0; syncJump(); }); }, { passive: true });
  $c('cJump').addEventListener('click', jumpLatest);
  $c('cFindQ').addEventListener('input', runFind);
  $c('cFindQ').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? 1 : -1); }   // Enter goes up, to older matches
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); $c('cText').focus(); }
  });
  $c('cFind').addEventListener('click', e => { const b = e.target.closest('[data-find]'); if (!b) return; if (b.dataset.find === 'close') closeFind(); else stepFind(b.dataset.find === 'up' ? -1 : 1); });
  document.addEventListener('keydown', e => {
    if ($c('chat').hidden || document.querySelector('dialog[open]')) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); openFind(String(window.getSelection() || '').trim().slice(0, 80)); return; }
    const typing = e.target instanceof Element && e.target.closest('input, textarea, select');
    if (!typing && e.key === 'End') { e.preventDefault(); jumpLatest(); }
  });
  document.addEventListener('keydown', e => {
    if ($c('cPick').hidden) return;
    if (e.key === 'Escape') {
      if ((typeof $ === 'function' && $('palette') && !$('palette').hidden) || document.querySelector('dialog[open]')) return;
      e.preventDefault(); e.stopPropagation(); closePick(); return;
    }
    if (!$c('cPick').contains(document.activeElement) || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const all = [...$c('cPick').querySelectorAll('button:not([hidden]), summary')].filter(x => x.offsetParent);
    const i = all.indexOf(document.activeElement);
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    all[(i + d + all.length) % all.length]?.focus({ preventScroll: true });
    e.preventDefault();
  }, true);
  document.addEventListener('mousedown', e => { if (!$c('cPick').hidden && !(e.target.closest && e.target.closest('#cPick, [data-crew]'))) closePick(); });
  document.addEventListener('mousedown', e => { const tp = $c('cTogether'); if (tp && !tp.hidden && !(e.target.closest && e.target.closest('#cTogether, [data-crew="together"]'))) closeTogether(); });
  $c('pickBack').addEventListener('pointerdown', e => e.preventDefault());
  $c('pickBack').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); closePick(); });
  document.addEventListener('keydown', e => {
    const blocked = (typeof $ === 'function' && $('palette') && !$('palette').hidden) || document.querySelector('dialog[open]');
    if (e.key === 'Escape' && Rail.drag && Rail.drag.on && !Rail.drag.settling) { e.preventDefault(); e.stopPropagation(); Rail.dropped = Date.now(); railSettle(Rail.drag, false); return; }
    if (e.key === 'Escape' && !blocked && closeLightbox()) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'Escape' && !blocked && closeTogether(true)) { e.preventDefault(); e.stopPropagation(); return; }
    // Together's ↑ (answer earlier) by keyboard: it sits inside its row, so Enter would tick the row.
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('#cTogether [data-tgup]')) { e.preventDefault(); e.stopPropagation(); togetherClick(e.target); return; }
    if ($c('chat').hidden || blocked || (typeof $ === 'function' && $('menu') && !$('menu').hidden)) return;
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); (e.shiftKey ? moveInRail : switchRail)(e.key === 'ArrowDown' ? 1 : -1); }
  }, true);
});

/* ---------- right-click inside the chat ---------- */
const copyOut = (text, what = 'Copied.') => copyText(text, what);
// A Copy button says so for a moment once it has copied.
function copiedButton(b) {
  clearTimeout(b._copied);
  if (b.querySelector('svg') && !b.textContent.trim()) {
    if (!b._origHtml) b._origHtml = b.innerHTML;
    b.textContent = '✓'; b.classList.add('copied');
    b._copied = setTimeout(() => { b.innerHTML = b._origHtml; b.classList.remove('copied'); }, 1600);
    return;
  }
  if (!b.dataset.label) b.dataset.label = b.textContent;
  b.textContent = 'Copied ✓'; b.classList.add('copied');
  b._copied = setTimeout(() => { b.textContent = b.dataset.label; b.classList.remove('copied'); }, 1600);
}
const quote = text => text.trim().split('\n').map(l => `> ${l}`).join('\n');
// Copy picture, wherever a picture is shown: on the clipboard as a PNG, the one kind every clipboard takes.
async function copyImage(src) {
  const cant = () => toast(window.REMOTE || !window.isSecureContext ? 'Press and hold the picture to copy or save it.' : 'This picture can’t be copied here. Use “Show in folder” instead.');
  if (!(navigator.clipboard && navigator.clipboard.write && window.ClipboardItem)) return cant();
  try {
    // Written at once, with the picture still on its way: Safari lets a tap copy only while it's still that tap.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picBlob(src).then(pngOf) })]);
    toast('Picture copied.', 1500);
  } catch { cant(); }
  return undefined;
}
// A picture's bytes. The page may fetch only from the PC (its rules say connect-src 'self'), so a data: address (a
// picture opened as a file) is read here, and a blob: one (a picture about to be sent) is drawn.
async function picBlob(src) {
  src = String(src || '');
  if (/^data:/i.test(src)) {
    const comma = src.indexOf(','), head = src.slice(5, comma), body = src.slice(comma + 1).split('#')[0];
    const bytes = /;base64$/i.test(head) ? Uint8Array.from(atob(body), ch => ch.charCodeAt(0)) : percentBytes(body);
    return new Blob([bytes], { type: head.split(';')[0] || 'application/octet-stream' });
  }
  if (/^blob:/i.test(src)) { const img = await loadedImg(src); return canvasPng(img, img.naturalWidth, img.naturalHeight); }
  const r = await fetch(src);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.blob();
}
// As a PNG. A drawing (SVG) can't be read by createImageBitmap, so it goes through a picture element, at least
// 1024 px on its long side (it's sharp at any size), in its own shape even when it gives only a viewBox.
async function pngOf(blob) {
  if (blob.type === 'image/png') return blob;
  if (!/svg/i.test(blob.type)) {
    const bmp = await createImageBitmap(blob);
    try { return await canvasPng(bmp, bmp.width, bmp.height); } finally { bmp.close(); }
  }
  const text = await blob.text(), url = URL.createObjectURL(blob);
  try {
    const img = await loadedImg(url);
    let w = img.naturalWidth, h = img.naturalHeight;
    const box = /viewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(text);
    // Its own size only when it gives one in numbers (a width of 100% leaves the browser guessing).
    if (box && Number(box[1]) > 0 && Number(box[2]) > 0 && (!w || !h || !/<svg[^>]*\swidth\s*=\s*["']?\s*[\d.]+(px)?\s*["'\s/>]/i.test(text))) { w = Number(box[1]); h = Number(box[2]); }
    if (!w || !h) { w = 1024; h = 768; }
    const up = Math.max(1, 1024 / Math.max(w, h));
    return await canvasPng(img, Math.round(w * up), Math.round(h * up));
  } finally { URL.revokeObjectURL(url); }
}
// A data: address's words, as a browser reads them: %XX is that byte, anything else its UTF-8.
function percentBytes(s) {
  const b = new TextEncoder().encode(s), out = [];
  for (let i = 0; i < b.length; i++) {
    const hex = i + 2 < b.length ? String.fromCharCode(b[i + 1], b[i + 2]) : '';
    if (b[i] === 37 && /^[0-9a-f]{2}$/i.test(hex)) { out.push(parseInt(hex, 16)); i += 2; } else out.push(b[i]);
  }
  return new Uint8Array(out);
}
async function loadedImg(url) { const img = new Image(); img.src = url; await img.decode(); return img; }
// Drawn as a PNG, at most 8192 px on its long side (a canvas much bigger than that can't be made).
async function canvasPng(pic, w, h) {
  if (!w || !h) throw new Error('no size');
  const k = Math.min(1, 8192 / Math.max(w, h)); w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(pic, 0, 0, w, h);
  const png = await new Promise(r => c.toBlob(r, 'image/png'));
  if (!png) throw new Error('too big to copy');
  return png;
}
function modelItems(src) {
  const name = PROV_NAME[provFor(src)];
  return [
    { glyph: '◈', label: `Choose ${name}’s model…`, run: () => openPick(src) },
    ...presetsFor(src).map(p => ({ glyph: p.glyph, label: `${p.name}: ${p.label}${p.effort ? ` · ${p.effort}` : ''}`, hint: p.note, checked: C.mi[src] && C.mi[src].model === p.model && C.mi[src].effort === p.effort, run: () => pickModel(src, { model: p.model, ...(p.effort ? { effort: p.effort } : {}) }) })),
    // The partner's permission mode, changed from its pill (the lead's is in the header).
    ...(src === 'comp' && C.comp && C.comp.modes && C.comp.modes.length && !C.comp.ended ? ['-', ...C.comp.modes.map(m => ({ glyph: C.comp.mode === m.value ? '●' : '○', label: `May: ${m.label}`, checked: C.comp.mode === m.value, run: () => setCompMode(m.value) }))] : []),
  ];
}
// Writing to another of the assistants (@gemini, say): it comes into view, and joins the chat (caught
// up on it) with your next message to it. The others stay.
async function switchPartner(kind, quiet = false) {
  if (!kindReady(kind) || kind === C.provider) return;
  focusMate(kind);
  renderCrew(); setTarget(C.target === 'main' ? 'comp' : C.target, false);
  if (!quiet) toast(`Writing to ${PROV_NAME[kind]}: it joins this chat with your next message, caught up on it.`, 4000);
}
// ★ in the header pins this chat to the top of the sidebar.
// Group › the chat it came from › …, and how many sub-sessions it has.
function refreshCrumb() {
  const el = $c('cCrumb'); if (!el || !window.crumbHtml) return;
  const h = window.crumbHtml(C.sessionId || (C.watch && C.watch.sessionId), C.parent);
  if (el._h !== h) { el.innerHTML = h; el._h = h; }
  el.hidden = !h;
}
function syncFav() {
  const b = $c('cFav'); if (!b) return;
  const id = C.sessionId || (C.watch && C.watch.sessionId);
  const on = !!(id && window.isFav && window.isFav(id));
  const f = $c('cFocus');
  f.hidden = !id;
  f.setAttribute('aria-pressed', String(isChatFocused(id)));
  f.title = isChatFocused(id) ? 'Remove chat from focus' : 'Keep chat in focus';
  b.hidden = !id; b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Unpin from the sidebar' : 'Pin to the sidebar';
  b.innerHTML = on ? '★' : '☆';
}
function chatHeadItems() {
  const id = C.sessionId;
  return [
    ...(id || C.watch?.sessionId ? [focusItem(id || C.watch.sessionId), favItem(id || C.watch.sessionId)] : []),
    // How loudly this chat may alert, on this device.
    ...(id ? Object.entries(ALERT_LEVELS).map(([lv, label]) => ({ glyph: alertLevelOf(id) === lv ? '●' : '○', label: `Alerts: ${label}`, run: () => setAlertLevel(id, lv) })) : []),
    ...(id ? ['-'] : []),
    ...(reviewAvailable() ? [{ glyph: '◆', label: 'Have Codex review the changes', hint: 'read-only', disabled: C.state === 'ended', why: 'Start the chat again first', run: () => startReview() }] : []),
    ...(claudeReviewOK() ? [{ glyph: '◇', label: 'Have Claude review the changes', hint: 'asked not to change anything', disabled: C.state === 'ended', why: 'Start the chat again first', run: () => startReview(null, 'claude') }] : []),
    ...(claudeReviewOK() && codexOK() ? [{ glyph: '◈', label: 'Have both review the changes', hint: 'one card, where they agree first', disabled: C.state === 'ended', why: 'Start the chat again first', run: () => startReview(null, 'both') }] : []),
    ...(reviewAvailable() || claudeReviewOK() ? ['-'] : []),
    ...(canPopOut() && !C.watch ? [{ glyph: '⧉', label: 'Open in a new window', hint: 'side by side', disabled: !id, why: 'Send a message first', run: () => { const sid = id; closeChatView(); popOutChat(sid); } }] : []),
    ...(C.info && C.info.cwd && !C.watch ? [{ glyph: '▶', label: 'Run the project', hint: 'its dev server or start script, with its output', run: () => openRun() }] : []),
    // Playtest a Voyage world (ui/playtest.js): in this chat (as its next message) or a new one.
    ...(C.info && C.info.cwd && !C.watch && window.openPlaytest ? [{ glyph: '▶', label: 'Playtest…', hint: 'a Voyage world, in the browser, with a report', run: () => openPlaytest({ cwd: C.info.cwd, key: C.key && C.state !== 'ended' && !C.aide ? C.key : null }) }] : []),
    ...(C.key && !C.watch ? [{ glyph: '❦', label: 'Ask a side question', hint: '/btw · doesn’t derail this chat', run: () => openAside() }] : []),
    // The same conversation on your other account, the one with more left, before it runs out.
    ...(C.key && !C.watch && id && C.provider === 'claude' && !isCommander(id) ? roomyAccounts(C.info && C.info.accountId).slice(0, 3).map(x => ({ glyph: '⇄', label: `Carry on as ${x.a.name}`, hint: x.left !== null ? `the same conversation · ${x.left}% left` : 'the same conversation', disabled: C.state !== 'ready', why: 'Wait for the reply to finish', run: () => continueAs(x.a.id, { outOfUsage: false }) })) : []),
    ...(C.key && !C.watch && id && window.continueFresh ? [{ glyph: '⇢', label: 'Continue in a fresh chat…', hint: 'it writes a handoff; a new chat starts with it', disabled: C.state !== 'ready', why: C.state === 'ended' ? 'Start the chat again first' : 'Wait for the reply to finish', run: () => window.continueFresh() }] : []),
    ...(C.key && !C.watch && id && !isCommander(id) && window.openKeepDialog ? [{ glyph: '⟳', label: keepOf(C.key) ? 'Keep working: change or turn off…' : 'Keep it working until…', hint: 'told to carry on when it goes quiet', disabled: C.state === 'ended', why: 'Start the chat again first', run: () => openKeepDialog() }] : []),
    ...(id && !C.watch ? [{ glyph: '✓', label: 'Mark done', hint: 'off the lists until it’s used again', run: () => { const sid = id; closeChatView(); return setChatDone(sid, true); } }] : []),
    { glyph: '◻', label: document.getElementById('chat').classList.contains('focus') ? 'Leave focus mode' : 'Focus mode', hint: 'just the conversation', keys: 'Ctrl \\', run: () => toggleFocus() },
    { glyph: '⌕', label: 'Find in this chat', keys: 'Ctrl F', run: () => openFind() },
    { glyph: '↓', label: 'Jump to the latest message', keys: 'End', run: jumpLatest },
    '-',
    { glyph: '❧', label: 'Export as Markdown', hint: window.Android ? 'copies it' : 'saves a .md file', run: exportChat },
    { label: 'Copy the whole chat as Markdown', run: () => copyOut(chatMarkdown(), 'Copied the chat as Markdown.') },
    ...(window.Android ? [] : [{ glyph: '❦', label: 'Save as a web page', hint: 'to read or send anywhere', run: savePage }]),
    ...(C.ctx.main && !C.watch && C.state !== 'ended' ? [{ glyph: '⇲', label: 'Summarize the conversation now', hint: ctxLine('main'), disabled: C.state !== 'ready', why: 'Wait for the reply to finish', run: () => compactNow('main') }] : []),
    ...(id && !C.watch ? [{ label: 'Rename chat', run: async () => { await renameChat(id); const [s] = findSession(id); if (s) { C.title = s.title; $c('cTitle').textContent = s.title; } } }] : []),
    ...(id ? [{ label: 'Copy chat ID', run: () => copyOut(id) }] : []),
    ...(id && window.orgItems ? ['-', ...window.orgItems(id)] : []),
    { label: 'Browse this chat’s folder', run: () => openFile('.') },
    ...(C.info && C.info.cwd ? [{ glyph: '§', label: 'Rules and tools…', hint: 'one set for all of them', run: () => openRules(C.info.cwd) }] : []),
    ...(!C.watch && C.provider === 'cursor' ? [{ glyph: '⚿', label: 'Cursor MCP tools…', run: () => openRules(C.info?.cwd || null, 'tools') }] : []),
    ...(!C.watch && C.state !== 'ended' && (C.provider === 'claude' || C.provider === 'codex') ? [{ glyph: '⚿', label: 'Tools and sign-ins…', hint: '/mcp: this chat’s MCP servers', run: () => openChatMcp('main') }, { glyph: '⇄', label: 'Make a pull request…', hint: '/pr: push this work and open the PR', run: () => makePrFromChat('main') }] : []),
    ...(!C.watch && C.state !== 'ended' ? ['-', stopItem()] : []),
  ];
}
// The ⋯ menu, short enough to see all of it: what's used most, the rest one click in. (Ctrl+K still finds them all;
// Imperial and Rebel keep their long one.)
function tidyChatMenu(anchor, all) {
  if (sagaLook()) return all;
  const rest = all.filter(x => x !== '-');
  const take = re => { const got = rest.filter(x => re.test(x.label || '')); for (const x of got) rest.splice(rest.indexOf(x), 1); return got; };
  let main = [];
  const sub = (glyph, label, hint, list) => (list.length < 2 ? list : [{ glyph, label, hint, more: true, run: () => showMenu(anchor, [{ glyph: '‹', label: 'Back', run: () => showMenu(anchor, main) }, '-', ...list]) }]);
  const id = C.sessionId || (C.watch && C.watch.sessionId);
  const find = take(/^Find in this chat/), name = take(/^Rename chat/), pin = take(/^(Pin to|Unpin from) the sidebar/i), alerts = take(/^Alerts: /);
  const inFocus = take(/^(Keep in focus|Remove from focus)$/);
  const keep = take(/^Keep (it working|working:)/), carry = take(/^Carry on as /), fresh = take(/^Continue in a fresh/), aside = take(/^Ask a side/), reviews = take(/^Have .+ review/), run = take(/^Run the project/);
  const copy = take(/^Open a copy here/), win = take(/^Open in a new window/), focus = take(/focus mode$/i);
  const org = take(/sub-session|group|the chat it came from|^Unlink|^Commander settings/i), save = take(/^(Export as Markdown|Copy the whole chat|Save as a web page)/);
  const done = take(/^(Mark done|Not done)/), stop = take(/^Stop this chat/);
  main = [
    ...copy, ...find, ...name, ...inFocus, ...pin, ...sub('●', 'Alerts', id ? ALERT_LEVELS[alertLevelOf(id)] : '', alerts),
    '-',
    ...keep, ...carry, ...fresh, ...aside, ...sub('◆', 'Review the changes', 'read-only', reviews), ...run,
    '-',
    ...win, ...focus, ...sub('↳', 'Groups and sub-sessions', '', org), ...sub('❧', 'Save or copy the chat', '', save), ...sub('⋯', 'More', C.provider === 'cursor' ? 'its folder, rules…' : 'summarize, its folder, rules, a terminal…', rest), ...done,
    '-',
    ...stop,
  ];
  return main;
}
function stopItem() {
  return { label: 'Stop this chat', danger: true, disabled: C.state === 'ended', run: async () => {
    if ((C.state === 'busy' || C.state === 'waiting') && !(await window.appConfirm(`Stop this chat?\n\n${PROV_NAME[C.provider]} is working on a reply; it stops now. The conversation is kept, and you can start it again.`, { ok: 'Stop it', danger: true }))) return;
    await api('/api/chat/stop', { key: C.key });
  } };
}
// Returns menu items for what was right-clicked, or undefined to let the app decide.
function chatContextItems(t, at) {
  if (C.watch && !t.closest('#cFeed')) return undefined;
  const sel = window.getSelection();
  const picked = sel && !sel.isCollapsed ? String(sel).trim() : '';
  if (picked && sel.anchorNode && $c('cFeed').contains(sel.anchorNode) && t.closest('#cFeed')) {
    const short = picked.length > 40 ? `${picked.slice(0, 39)}…` : picked;
    return [
      { glyph: '⧉', label: 'Copy', keys: 'Ctrl C', run: () => copyOut(picked) },
      ...(!C.watch ? [{ glyph: '❝', label: 'Quote in my message', run: () => placeText(`${quote(picked)}\n\n`, false) }] : []),
      ...(duo() ? [{ glyph: '◆', label: `Ask ${PROV_NAME[C.target === 'comp' ? C.provider : partnerProv()]} about this`, run: () => { setTarget(C.target === 'comp' ? 'main' : 'comp', false); placeText(`${quote(picked)}\n\n`, false); } }] : []),
      { glyph: '⌕', label: `Find “${short}” in this chat`, run: () => openFind(picked) },
      { glyph: '✦', label: `Search every chat for “${short}”`, run: () => openPalette(picked) },
    ];
  }
  const gen = t.closest('.gen, .thumb, .af-media');
  if (gen) {
    const img = gen.querySelector('img'), vid = gen.querySelector('video');
    const p = gen.querySelector('[data-file]')?.dataset.file || gen.querySelector('[data-reveal]')?.dataset.reveal || null;
    const inProject = p && C.info && C.info.cwd && p.toLowerCase().startsWith(C.info.cwd.toLowerCase());
    return [
      ...(img ? [{ glyph: '⤢', label: 'View full size', run: () => lightbox((gen.querySelector('[data-full]') || gen).dataset.full || img.src) }, { glyph: '⧉', label: 'Copy picture', run: () => copyImage(img.src) }] : []),
      ...(vid ? [{ glyph: '▶', label: vid.paused ? 'Play' : 'Pause', run: () => (vid.paused ? vid.play() : vid.pause()) }] : []),
      ...(p && C.provider === 'claude' && img ? [{ glyph: '✦', label: 'Give to Claude', run: () => giveImage(p) }] : []),
      ...(p ? ['-', { label: 'Open in the viewer', run: () => openFile(p) }, { label: 'Show in folder', disabled: !!window.REMOTE, why: 'Only on the PC', run: () => api('/api/reveal', { path: p, key: C.key, session: C.sessionId }) }, { label: 'Copy path', run: () => copyOut(p) }] : []),
      ...(inProject && img ? [{ label: 'Use as the project’s banner', run: async () => { await api('/api/project/banner', { cwd: C.info.cwd, path: p }); toast('Banner set.', 1800); } }] : []),
    ];
  }
  const code = t.closest('.code');
  if (code) {
    const text = code.querySelector('code').textContent, lang = code.querySelector('.code-h span').textContent;
    return [
      { glyph: '⧉', label: 'Copy code', run: () => copyOut(text) },
      { label: 'Copy as Markdown', run: () => copyOut(`\`\`\`${lang === 'code' ? '' : lang}\n${text}\n\`\`\``) },
      ...(!C.watch ? [{ glyph: '❝', label: 'Put it in my message', run: () => placeText(`\`\`\`${lang === 'code' ? '' : lang}\n${text}\n\`\`\`\n\n`, false) }] : []),
    ];
  }
  const fl = t.closest('.flink[data-path], [data-file]');
  if (fl) {
    const p = fl.dataset.path || fl.dataset.file;
    return [
      { glyph: '❧', label: 'Open', run: () => openFile(p) },
      ...(/\.html?$/i.test(p) && !window.REMOTE && window.Split && Split.can() ? [{ glyph: '◫', label: 'See it beside the chat', run: async () => { const r = await api('/api/file/preview', { path: p, key: C.key, session: C.sessionId, cwd: C.info && C.info.cwd }); return openSiteBeside(r.url); } }] : []),
      { label: 'Show in folder', disabled: !!window.REMOTE, why: 'Only on the PC', run: () => api('/api/reveal', { path: p, key: C.key, session: C.sessionId }) },
      { label: 'Copy path', run: () => copyOut(p) },
      ...(!C.watch ? [{ label: 'Mention it in my message', run: () => placeText(`\`${p}\` `, false) }] : []),
    ];
  }
  if (t.closest('a[href^="http"]')) return undefined;
  const tool = t.closest('.tool');
  if (tool) {
    const v = tool._view || {}, out = tool.querySelector('.t-out');
    const input = typeof v.detail === 'string' ? v.detail : v.detail && v.detail.new ? v.detail.new : '';
    const path = (v.meta && v.meta.path) || (v.name === 'Read' ? v.summary : null);
    return [
      { glyph: tool.open ? '▴' : '▾', label: tool.open ? 'Collapse' : 'Show details', run: () => { tool.open = !tool.open; } },
      ...(input ? [{ glyph: '⧉', label: v.detailKind === 'command' ? 'Copy command' : 'Copy input', run: () => copyOut(input) }] : []),
      ...(out && out.textContent ? [{ label: 'Copy output', run: () => copyOut(out.textContent) }] : []),
      ...(path ? [{ label: `Open ${base(path)}`, run: () => openFile(path) }] : []),
    ];
  }
  const um = t.closest('.umsg');
  if (um) {
    const text = RAW.get(um) || um.innerText;
    return [
      { glyph: '⧉', label: 'Copy message', run: () => copyOut(text) },
      ...(!C.watch ? [{ glyph: '↺', label: 'Edit and send again', hint: 'puts it back in the message box', run: () => { if (um.classList.contains('to-partner')) setTarget('comp', false); placeText(text, true); } },
        { glyph: '❝', label: 'Quote it', run: () => placeText(`${quote(text)}\n\n`, false) }] : []),
    ];
  }
  const turn = t.closest('.turn');
  if (turn) {
    const text = turnMarkdown(turn), prov = turn.dataset.prov || C.provider;
    return [
      ...(text ? [{ glyph: '⧉', label: 'Copy reply', run: () => copyOut(turn.querySelector('.final > .md') ? [...turn.querySelectorAll('.final > .md')].map(x => x.innerText.trim()).join('\n\n') : text) },
        { label: 'Copy as Markdown', run: () => copyOut(text) }] : []),
      ...(text && !C.watch ? [{ glyph: '❝', label: 'Quote in my message', run: () => placeText(`${quote(text)}\n\n`, false) }] : []),
      ...(text && duo() ? [{ glyph: prov === 'codex' ? '✦' : '◆', label: prov === C.provider ? `Ask ${PROV_NAME[partnerProv()]} about this` : `Send to ${PROV_NAME[C.provider]}`, run: () => relay(turn) }] : []),
      '-',
      ...chatHeadItems().filter(x => x !== '-' && /^(Find|Jump)/.test(x.label)),
    ];
  }
  const crew = t.closest('[data-crew]');
  if (crew && crew.dataset.crew === 'together') return [{ glyph: '⇄', label: 'Choose who works together…', run: openTogether }, ...(C.target === 'both' || C.target === 'plan' ? [{ glyph: '✕', label: `Write to ${PROV_NAME[C.provider]} only`, keys: 'Ctrl .', run: () => setTarget('main') }] : [{ glyph: '✦', label: `Write to all of them, in turn`, run: () => { C.group = { kinds: togetherAll(), how: 'turns' }; setTarget('both'); } }])];
  if (crew && crew.dataset.kind) focusMate(crew.dataset.kind);
  if (crew) {
    const src = crew.dataset.crew, name = PROV_NAME[provFor(src)];
    return [
      ...(duo() && C.target !== src ? [{ glyph: '➤', label: `Write to ${name}`, keys: 'Ctrl .', run: () => setTarget(src) }] : []),
      ...modelItems(src),
      ...(src === 'comp' && C.comp && !C.comp.ended ? ['-', { label: `Stop ${PROV_NAME[partnerProv()]} in this chat`, hint: `your next message to ${PROV_NAME[partnerProv()]} starts it again`, danger: true, run: () => api('/api/chat/stop', { key: C.comp.key }) }] : []),
    ];
  }
  if (t.closest('.c-head, #cFeed, .c-scroll')) return tidyChatMenu(Ctx.at, chatHeadItems());
  return undefined;
}

window.ChatUI = {
  open: openChatView, openKey, watch, close: closeChatView, md, mdIn, renderRail, refreshUsage: refreshChatUsage, isViewing, neighbor: railNeighbor,
  accountId: () => (!$c('chat').hidden && C.info ? C.info.accountId || null : null),
  showLedger: () => { const chat = $c('chat'); if (ledgerDrawer()) chat.classList.add('show-ledger'); else { chat.classList.remove('no-ledger'); try { localStorage.setItem('ledger', 'on'); } catch { /* fine */ } } renderLedgerSoon(); },
  sessionsChanged: () => { if (C.watch) refreshWatch(); if (!$c('chat').hidden) refreshCrumb(); },
  refreshCrumb: () => { if (!$c('chat').hidden) refreshCrumb(); },
  refreshCrew: () => { if (!$c('chat').hidden) renderCrew(); },
  refreshFav: () => syncFav(),
  sessionId: () => C.sessionId || (C.watch && C.watch.sessionId) || null,
  contextItems: chatContextItems, modelName,
  // (From a search: it's in there somewhere, so it goes and looks.)
  find: q => {
    window.ChatReading?.cancel();
    openFind(q); Find.auto = !Find.hits.length;
    if (!Find.auto) return undefined;
    if (findMore()) return findFurtherBack();
    // Its messages may still be on their way: it doesn't say "No matches" until they've had a moment.
    $c('cFindN').textContent = 'Looking…';
    setTimeout(() => { if (Find.auto && !Find.looking && !Find.hits.length && !$c('cFind').hidden) stepFind(1, true); }, 2500);
    return undefined;
  },
  exportChat, jumpLatest,
  // Ctrl+K: "Sonnet 5.5", "GPT-6-Luna"… for the chat you're in.
  modelItems: () => {
    if ($c('chat').hidden || C.watch) return [];
    const out = [];
    if (reviewAvailable() && C.state !== 'ended') out.push({ glyph: '◆', t: 'Have Codex review this chat’s changes', s: 'in a read-only sandbox', run: () => startReview(), text: 'review code codex check changes second opinion bugs' });
    if (claudeReviewOK() && C.state !== 'ended') out.push({ glyph: '◇', t: 'Have Claude review this chat’s changes', s: 'in its own chat', run: () => startReview(null, 'claude'), text: 'review code claude check changes second opinion bugs' });
    if (claudeReviewOK() && codexOK() && C.state !== 'ended') out.push({ glyph: '◈', t: 'Have both review this chat’s changes', s: 'where they agree comes first', run: () => startReview(null, 'both'), text: 'review both dual code check changes agree' });
    for (const src of duo() ? ['main', 'comp'] : ['main']) {
      const mi = C.mi[src]; const name = PROV_NAME[provFor(src)];
      if (src === 'comp' && (!mi || !mi.models)) { out.push({ glyph: '◆', t: `Choose ${name}’s model…`, s: `${name}, in this chat`, run: () => openPick('comp'), text: `${name.toLowerCase()} model switch effort` }); continue; }
      if (C.ctx[src]) out.push({ glyph: '⇲', t: `${name}: summarize the conversation now`, s: ctxLine(src), run: () => compactNow(src), text: `${name} summarize compact context full memory` });
      for (const m of (mi && mi.models) || []) if (m.value !== mi.model) out.push({ glyph: src === 'comp' ? '◆' : '✦', t: `${name}: ${m.label}`, s: m.description, run: () => pickModel(src, { model: m.value }), text: `model switch ${name} ${m.label} ${m.value}` });
      for (const e of (mi && (((mi.models || []).find(x => x.value === mi.model) || {}).efforts || mi.efforts)) || []) if (e !== mi.effort) out.push({ glyph: '◈', t: `${name}: ${e} effort`, run: () => pickModel(src, { effort: e }), text: `effort ${name} ${e} think` });
    }
    return out;
  },
  // For the phone's Back button: closes the picker, then the chat. True if it did something.
  back: () => { if (closeLightbox()) return true; if (closeTogether()) return true; if (!$c('cPick').hidden) { closePick(); return true; } if ($c('chat').classList.contains('show-rail') || $c('chat').classList.contains('show-ledger')) { $c('chat').classList.remove('show-rail', 'show-ledger'); return true; } if (!$c('chat').hidden) { closeChatView(); return true; } return false; },
  isOpen: () => !$c('chat').hidden && !$c('chat').classList.contains('closing'), key: () => C.key,
};
