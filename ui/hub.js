'use strict';
/* The top bar, the sidebar, the hub and each project’s page. */

/* ---------- top bar ---------- */
function renderBar() {
  Shell.sync();
  if (typeof FullAccess === 'object') FullAccess.pill();
  $('updPill').hidden = !S.update || !!window.REMOTE;
  renderRestartBar();
  const A = awaiting(), W = atWork();
  document.body.classList.toggle('working', W.length > 0);
  const p = $('pulse');
  p.classList.toggle('needs', A.length > 0);
  const parts = [];
  if (W.length) parts.push(`<span class="ember-dot" aria-hidden="true"></span><span><b>${W.length}</b> <span class="p-label">at work</span></span>`);
  if (A.length) parts.push(`${parts.length ? '<span class="sep" aria-hidden="true"></span>' : ''}<span class="gilt-dot" aria-hidden="true"></span><span class="p-need"><b>${A.length}</b> <span class="p-label">${A.length === 1 ? 'awaits you' : 'await you'}</span></span>`);
  if (!parts.length) parts.push(`<span class="ash-dot" aria-hidden="true"></span><span class="p-label">${esc(S.activityNotice || 'All quiet')}</span>`);
  const pulseHtml = parts.join('');
  const pulseLabel = S.activityNotice || `${W.length} at work, ${A.length} awaiting you`;
  if (p._h !== pulseHtml) { p.innerHTML = pulseHtml; p._h = pulseHtml; }
  if (p.getAttribute('aria-label') !== pulseLabel) p.setAttribute('aria-label', pulseLabel);

  // Which account this is about: the open chat's, otherwise the one new chats open as.
  const chatAcct = window.ChatUI && ChatUI.isOpen() && ChatUI.accountId ? ChatUI.accountId() : null;
  const inChat = !!(window.ChatUI && ChatUI.isOpen());
  const a = (chatAcct && acctById(chatAcct)) || (inChat ? null : current());
  const chip = $('usechip');
  if (!a) {
    chip.hidden = !inChat;
    const emptyH = inChat ? '<span class="ac-who"><small>This chat runs</small><b>Outside the app</b></span>' : '';
    if (chip._h !== emptyH) { chip.innerHTML = emptyH; chip._h = emptyH; }
    chip.style.removeProperty('--ring');
    chip._ring = null;
    chip.removeAttribute('aria-label');
    chip.removeAttribute('title');
    return;
  }
  const signedIn = a.gemini ? geminiReady() : a.signedIn;
  const u = usageOf(a.id), d = signedIn && u && u.data && u.data.available ? u.data : null;
  // The numbers roll when usage changes (ui/numbers.js), keyed by account and window.
  const left = (k, w) => `${Roll.num(`${a.id}:${k}`, leftOf(w))}% left`;
  const cell = (label, w, k) => {
    if (!w) return '';
    const l = leftOf(w);
    return `<span class="ac-win ${hot(l) ? 'hot' : ''}"><small>${label}</small><b>${left(k, w)}</b>${w.resetsAt ? `<i>resets ${esc(when(w.resetsAt))}</i>` : ''}</span>`;
  };
  chip.hidden = false;
  const ring = ringById(a.id);
  if (chip._ring !== ring) { chip.style.setProperty('--ring', ring); chip._ring = ring; }
  const windows = d ? [['5-hour window', d.fiveHour, '5h'], ['This week', d.week, 'wk']].filter(([, w]) => w).sort((a, b) => leftOf(a[1]) - leftOf(b[1])) : [];
  const limiting = windows[0];
  const unavailable = a.gemini ? (!geminiReady() && geminiStatus()) : !a.signedIn && 'Not signed in';
  const modelLimits = a.gemini ? geminiLimits() : [];
  const rolls = !unavailable && !modelLimits.length && limiting;
  const summary = unavailable || (modelLimits.length ? `${plural(modelLimits.length, 'model')} out of quota` : limiting ? `${leftOf(limiting[1])}% left` : a.gemini ? 'Usage details' : u && (u.error || (u.data && !u.checking)) ? 'Usage unavailable' : 'Checking usage…');
  const chipHtml = `<span class="ac-ring">${miniDial(a.id, 30)}</span>
    <span class="ac-who"><small>${inChat ? 'This chat runs as' : 'New chats open as'}</small><b>${esc(a.name)}</b></span>
    ${d ? `<span class="ac-sep" aria-hidden="true"></span>${cell('5-hour window', d.fiveHour, '5h')}${cell('This week', d.week, 'wk')}${(d.models || []).filter(m => m.used !== null).map(m => cell(`${esc(m.name)} this week`, m, `m:${m.name}`)).join('')}`
      : a.gemini ? `<span class="ac-sep" aria-hidden="true"></span>${geminiQuotaCell()}`
      : a.signedIn ? `<span class="ac-sep" aria-hidden="true"></span><span class="ac-win"><small>Usage</small><b>${u && (u.error || (u.data && !u.checking)) ? 'Unavailable' : 'Checking…'}</b></span>` : '<span class="ac-sep" aria-hidden="true"></span><span class="ac-win"><small>Account</small><b>Not signed in</b></span>'}<span class="ac-caret" aria-hidden="true">▾</span><span class="ac-summary${unavailable || modelLimits.length || (limiting && hot(leftOf(limiting[1]))) ? ' hot' : ''}"${limiting ? ` title="${esc(limiting[0])}${limiting[1].resetsAt ? ` · resets ${esc(when(limiting[1].resetsAt))}` : ''}"` : ''}>${rolls ? left(limiting[2], limiting[1]) : esc(summary)}</span>`;
  if (chip._h !== chipHtml) { chip.innerHTML = chipHtml; chip._h = chipHtml; }
  const status = rolls ? usageLine(a.id) || summary : summary;
  const label = `${inChat ? 'This chat runs as' : 'New chats open as'} ${a.name}. ${status}. View accounts`;
  if (chip.getAttribute('aria-label') !== label) chip.setAttribute('aria-label', label);
  const chipTitle = `${inChat ? 'This chat runs as' : 'New chats open as'} ${a.name}${a.email ? ` (${a.email})` : ''}. ${status}. Click to see all your accounts.`;
  if (chip.title !== chipTitle) chip.title = chipTitle;
}
function updateTitle() {
  const n = awaiting().length;
  document.title = n ? `(${n}) Session Switcher` : 'Session Switcher';
  deskStatus();
}

/* ---------- nav ---------- */
// Ryan's space saga themes keep the sidebar and hub as he made them; every other theme has the compact
// ones (ui/hub.css).
const sagaLook = () => Look.theme().family === 'saga';
// When a project was last used: its newest chat, or when it was added.
const projLast = p => Math.max((p.sessions[0] && p.sessions[0].updated) || 0, p.updated || 0);
const parentName = cwd => String(cwd || '').split(/[\\/]+/).filter(Boolean).slice(-2, -1)[0] || '';
function navFocusSelector(el) {
  if (!el) return null;
  const d = el.dataset || {};
  return d.cwd ? `[data-cwd="${CSS.escape(d.cwd)}"][data-view="${d.view || ''}"]`
    : d.view ? `[data-view="${d.view}"]`
    : d.navchat ? `[data-navchat="${CSS.escape(d.navchat)}"]`
    : d.navopen ? `[data-navopen="${CSS.escape(d.navopen)}"]`
    : d.navprov ? `[data-navprov="${d.navprov}"]`
    : d.fold ? `[data-fold="${d.fold}"]`
    : d.group ? `[data-group="${CSS.escape(d.group)}"]`
    : d.cmdr ? '[data-cmdr]'
    : el.id ? `#${el.id}` : null;
}
function patchNavDest(destEl, destHtml) {
  if (destEl._h === destHtml) return false;
  destEl._h = destHtml;
  const tmp = document.createElement('div');
  tmp.innerHTML = destHtml;
  const freshBtns = [...tmp.children];
  const curBtns = [...destEl.children].filter(el => !el.classList.contains('v6-nav-ind'));
  const keyOfBtn = b => b.dataset.view || (b.hasAttribute('data-newchat') ? 'newchat' : b.hasAttribute('data-shell-connections') ? 'connections' : b.hasAttribute('data-shell-subagents') ? 'subagents' : b.className);
  if (curBtns.length === freshBtns.length && curBtns.every((b, i) => keyOfBtn(b) === keyOfBtn(freshBtns[i]))) {
    for (let i = 0; i < curBtns.length; i++) {
      const cur = curBtns[i], nxt = freshBtns[i];
      const keepPip = cur.classList.contains('pip');
      const ac = nxt.getAttribute('aria-current');
      if (ac === null) cur.removeAttribute('aria-current');
      else if (cur.getAttribute('aria-current') !== ac) cur.setAttribute('aria-current', ac);
      const t = nxt.getAttribute('title');
      if (t !== null && cur.getAttribute('title') !== t) cur.setAttribute('title', t);
      if (cur.innerHTML !== nxt.innerHTML) cur.innerHTML = nxt.innerHTML;
      if (keepPip) cur.classList.add('pip');
    }
    return true;
  }
  const ind = destEl.querySelector(':scope > .v6-nav-ind');
  const hadPip = !!destEl.querySelector('.nav-skills.pip');
  for (const b of curBtns) b.remove();
  for (const b of freshBtns) destEl.appendChild(b);
  if (ind && ind.parentElement !== destEl) destEl.prepend(ind);
  if (hadPip) destEl.querySelector('.nav-skills')?.classList.add('pip');
  return true;
}
function renderNav() {
  // Not while a section is being dragged into a new place (ui/nav-order.js): it's drawn once it's let go.
  if (navDragHolds()) { NavDrag.held = true; return; }
  const nav = $('nav');
  if (sagaLook()) {
    const html = navSagaHtml();
    if (nav._mode === 'saga' && nav._h === html) return;
    nav._mode = 'saga'; nav._h = html;
    const focused = document.activeElement && nav.contains(document.activeElement) ? document.activeElement : null;
    const keep = navFocusSelector(focused);
    const scroll = nav.querySelector('.nav-scroll')?.scrollTop || 0;
    const focusScroll = nav.querySelector('.focus-rows')?.scrollTop || 0;
    nav.innerHTML = html;
    const scroller = nav.querySelector('.nav-scroll'); if (scroller) scroller.scrollTop = scroll;
    const focusRows = nav.querySelector('.focus-rows'); if (focusRows) focusRows.scrollTop = focusScroll;
    const el = keep && nav.querySelector(keep);
    if (el) el.focus({ preventScroll: true });
    return;
  }
  const parts = navParts();
  const destEl = nav.querySelector(':scope > .nav-destinations');
  const scrollEl = nav.querySelector(':scope > .nav-scroll');
  if (nav._mode !== 'std' || !destEl || !scrollEl) {
    nav._mode = 'std';
    nav._h = null;
    const focused = document.activeElement && nav.contains(document.activeElement) ? document.activeElement : null;
    const keep = navFocusSelector(focused);
    const caret = focused && focused.id === 'navQ' ? focused.selectionStart : null;
    const scroll = scrollEl?.scrollTop || 0;
    const focusScroll = nav.querySelector('.focus-rows')?.scrollTop || 0;
    nav.innerHTML = `<div class="nav-destinations" aria-label="Workspace">${parts.dest}</div>${parts.focus}<div class="nav-scroll">${parts.secs.map(s => `<div class="nav-sec" data-navsec="${s.k}">${s.html}</div>`).join('')}${parts.foot}</div>`;
    const newDest = nav.querySelector(':scope > .nav-destinations');
    if (newDest) newDest._h = parts.dest;
    nav._focusH = parts.focus;
    const newScroll = nav.querySelector(':scope > .nav-scroll');
    if (newScroll) {
      parts.secs.forEach(s => { const sec = newScroll.querySelector(`:scope > .nav-sec[data-navsec="${s.k}"]`); if (sec) sec._h = s.html; });
      const foot = newScroll.querySelector(':scope > .nav-foot'); if (foot) foot._h = parts.foot;
      newScroll.scrollTop = scroll;
    }
    const focusRows = nav.querySelector('.focus-rows'); if (focusRows) focusRows.scrollTop = focusScroll;
    const el = keep && nav.querySelector(keep);
    if (el) { el.focus({ preventScroll: true }); if (caret !== null) el.setSelectionRange(caret, caret); }
    if (typeof V6 === 'object' && V6.placeInd) V6.placeInd();
    return;
  }
  // Patch each region independently so live status/title updates never tear down nav-destinations, .v6-nav-ind, or #navQ.
  const destChanged = patchNavDest(destEl, parts.dest);
  if (nav._focusH !== parts.focus) {
    nav._focusH = parts.focus;
    const curFocus = nav.querySelector(':scope > .chat-focus-section');
    const focusScroll = curFocus?.querySelector('.focus-rows')?.scrollTop || 0;
    const focused = curFocus && document.activeElement && curFocus.contains(document.activeElement) ? document.activeElement : null;
    const keep = navFocusSelector(focused);
    if (parts.focus) {
      const tmp = document.createElement('div'); tmp.innerHTML = parts.focus;
      const fresh = tmp.firstElementChild;
      if (curFocus) curFocus.replaceWith(fresh);
      else destEl.after(fresh);
      const rows = fresh.querySelector('.focus-rows'); if (rows) rows.scrollTop = focusScroll;
      const el = keep && fresh.querySelector(keep); if (el) el.focus({ preventScroll: true });
    } else if (curFocus) curFocus.remove();
  }
  const existing = new Map();
  for (const sec of scrollEl.querySelectorAll(':scope > .nav-sec')) existing.set(sec.dataset.navsec, sec);
  const want = new Set(parts.secs.map(s => s.k));
  for (const [k, sec] of existing) if (!want.has(k)) { sec.remove(); existing.delete(k); }
  let foot = scrollEl.querySelector(':scope > .nav-foot');
  if (!foot) { scrollEl.insertAdjacentHTML('beforeend', parts.foot); foot = scrollEl.querySelector(':scope > .nav-foot'); if (foot) foot._h = parts.foot; }
  else if (foot._h !== parts.foot) { const tmp = document.createElement('div'); tmp.innerHTML = parts.foot; foot.replaceWith(tmp.firstElementChild); foot = scrollEl.querySelector(':scope > .nav-foot'); if (foot) foot._h = parts.foot; }
  let cursor = scrollEl.querySelector(':scope > .nav-sec');
  let secChanged = false;
  for (const { k, html } of parts.secs) {
    let sec = existing.get(k);
    if (!sec) {
      sec = document.createElement('div'); sec.className = 'nav-sec'; sec.dataset.navsec = k;
      sec.innerHTML = html; sec._h = html;
      scrollEl.insertBefore(sec, cursor || foot);
      secChanged = true;
      continue;
    }
    if (sec._h !== html) {
      const focused = document.activeElement && sec.contains(document.activeElement) ? document.activeElement : null;
      const keep = navFocusSelector(focused);
      const caret = focused && focused.id === 'navQ' ? focused.selectionStart : null;
      sec.innerHTML = html; sec._h = html;
      secChanged = true;
      const el = keep && sec.querySelector(keep);
      if (el) { el.focus({ preventScroll: true }); if (caret !== null) el.setSelectionRange(caret, caret); }
    }
    if (sec !== cursor) {
      const movedFocus = document.activeElement && sec.contains(document.activeElement) ? document.activeElement : null;
      const movedCaret = movedFocus && movedFocus.id === 'navQ' ? movedFocus.selectionStart : null;
      scrollEl.insertBefore(sec, cursor || foot);
      secChanged = true;
      if (movedFocus && document.activeElement !== movedFocus) {
        movedFocus.focus({ preventScroll: true });
        if (movedCaret !== null) movedFocus.setSelectionRange(movedCaret, movedCaret);
      }
    } else cursor = cursor.nextElementSibling && cursor.nextElementSibling.classList.contains('nav-sec') ? cursor.nextElementSibling : null;
  }
  if ((destChanged || secChanged) && typeof V6 === 'object' && V6.placeInd) V6.placeInd();
}
// What's open and what's pinned, in the order the chat window's side list has them. (At the very start
// the chat window's script may not have loaded yet: then what's open, in the order it came.)
const navLists = () => (typeof railRows === 'function' ? railRows() : { focused: [], pinned: [], active: S.activity.filter(x => !x.parentKey && onLists(x)) });
// One open chat's state: a dot, and the same in words (so it isn't said by color alone).
function chatState(x) {
  const st = statusOf(x), w = x.partner && st !== ownStatus(x) ? x.partner : x;
  const dot = NEEDS.has(st) ? 'gilt-dot' : st === 'working' ? (w.source === 'app' ? 'ember-dot' : 'violet-dot') : st === 'reply' ? 'reply-dot' : st === 'ended' ? 'ash-dot' : x.source === 'app' ? 'ready-dot' : 'violet-dot';
  const word = { approve: 'Needs your OK', question: 'Has a question', 'terminal-wait': 'Waiting in its terminal', reply: 'Your turn', working: x.leftover ? 'Finishing' : w.source === 'terminal' ? 'Working in a terminal' : x.keep && !WORKING.has(x.phase) ? 'Keeps working' : 'Working', quiet: x.source === 'terminal' ? 'In a terminal' : x.source === 'elsewhere' ? 'In another app' : 'Ready', ended: 'Stopped' }[st] || '';
  return { st, dot, word: w !== x ? `${PROV_TITLE[w.provider || 'claude']}: ${word}` : word };
}
// A chat's Draft label (ui/chat-drafts.js shows or hides it as its unsent message comes and goes).
const draftTag = id => (window.ChatDrafts && id ? ChatDrafts.badge(id) : '');
function navActivityRow(x, focused = false) {
  const state = x.pinnedOnly ? { dot: 'ash-dot', word: x.statusLabel || 'Closed' } : chatState(x);
  const preview = focused && !x.pinnedOnly ? focusPreview(x.partner && state.st !== ownStatus(x) ? x.partner : x, state.st) : '';
  const title = x.title || 'New chat';
  const attr = x.pinnedOnly ? `data-navchat="${esc(x.sessionId)}"` : `data-navopen="${esc(keyOf(x))}"`;
  return `<button class="nav-i nav-chat ${esc(x.provider || '')}" ${attr} title="${esc(title)}${x.folder ? ` · ${esc(x.folder)}` : ''}" aria-current="${!!(window.ChatUI && ChatUI.isOpen() && ChatUI.isSelected(x))}">${crestHtml(projectOf(x), 20, 'ni-crest')}<span class="ni-t">${draftTag(x.sessionId)}<span class="nc-t">${esc(title)}</span><small>${esc(state.word)}${x.folder ? ` · ${esc(x.folder)}` : ''}</small>${preview}</span><span class="${state.dot} nav-dot" aria-hidden="true"></span></button>`;
}
function navFocusHtml(focused) {
  if (!focused.length) return '';
  const expanded = !S.navFold.has('focus');
  return `<section class="chat-focus-section" aria-label="In focus"><button class="nav-h fold" data-fold="focus" aria-expanded="${expanded}">In focus<span class="count">${focused.length}</span><span class="fold-c" aria-hidden="true">▾</span></button>${expanded ? `<div class="focus-rows">${focused.map(x => navActivityRow(x, true)).join('')}</div>` : ''}</section>`;
}
function navParts() {
  const A = awaiting().length, W = atWork().length;
  const total = S.projects.reduce((n, p) => n + p.sessions.length, 0);
  const { focused, pinned: closedPins, active: open } = navLists();
  const active = open.filter(x => !isCommander(x.sessionId) && !isChatFocused(x.sessionId));
  const viewing = window.ChatUI && ChatUI.isOpen() ? lowId(ChatUI.selectedSessionId()) : null;
  const provWord = c => ({ codex: ' · Codex', cursor: ' · Cursor', gemini: ' · Gemini', openclaw: ' · OpenClaw' })[provOf(c)] || '';
  const fold = (id, label, count, cls = '') => `<button class="nav-h prov ${cls} fold" data-fold="${id}" aria-expanded="${!S.navFold.has(id)}"><span class="pmark" aria-hidden="true"></span>${esc(label)}<span class="count">${count}</span><span class="fold-c" aria-hidden="true">▾</span></button>`;
  const provCls = c => (provOf(c) === 'claude' ? '' : provOf(c));
  // Open now: what each is doing, in words, one click from opening.
  const activeHtml = active.length ? `${fold('open', voice('Active now'), active.length, 'open')}
    ${S.navFold.has('open') ? '' : active.map(x => navActivityRow(x)).join('')}` : '';
  // Pinned: projects, and chats that aren't open just now (open ones are in the list above).
  const pinnedP = [...S.pins].map(cwd => S.projects.find(p => p.cwd === cwd)).filter(Boolean);
  const pinnedC = closedPins.map(x => sessionById(x.sessionId)).filter(([c]) => c);
  const pinnedHtml = pinnedP.length || pinnedC.length ? `${fold('pinned', 'Pinned', pinnedP.length + pinnedC.length, 'pinned')}
    ${S.navFold.has('pinned') ? '' : pinnedP.map(p => `<button class="nav-i pin" data-view="folder" data-cwd="${esc(p.cwd)}" aria-current="${S.view === 'folder' && S.folder === p.cwd && !S.prov}" title="${esc(p.cwd)}">${crestHtml(p, 20, 'ni-crest')}<span class="ni-t">${esc(p.name)}</span>${p.sessions.some(c => isRunning(c.id) || liveOf(c.id)) ? '<span class="live-dot" title="A chat here is open right now"></span>' : ''}<span class="count">${p.sessions.length}</span></button>`).join('')
      + pinnedC.map(([c, p]) => `<button class="nav-i nav-chat one ${provCls(c)}" data-navchat="${esc(c.id)}" title="${esc(c.title)} · ${esc(p.name)}" aria-current="${!!(viewing && lowId(c.id) === viewing)}">${crestHtml(p, 20, 'ni-crest')}<span class="ni-t">${draftTag(c.id)}<span class="nc-t">${esc(c.title)}</span><span class="sr"> in ${esc(p.name)}${provWord(c)}</span></span></button>`).join('')}` : '';
  // Recent: the latest chats that aren't listed above; every one on the Recent chats page.
  const listed = new Set([...focused, ...active].flatMap(x => [x.sessionId, x.startedAs]).concat(pinnedC.map(([c]) => c.id)).filter(Boolean).map(lowId));
  const recentC = allSessions().filter(([c, p]) => p.cwd !== cmdrSet().cwd && !listed.has(lowId(c.id))).sort((x, y) => y[0].updated - x[0].updated).slice(0, 6);
  const recentHtml = total ? `${fold('recent', voice('Recent'), recentC.length, 'recent')}
    ${S.navFold.has('recent') ? '' : recentC.map(([c, p]) => `<button class="nav-i nav-chat ${provCls(c)}" data-navchat="${esc(c.id)}" title="${esc(c.title)} · ${esc(p.name)}" aria-current="${!!(viewing && lowId(c.id) === viewing)}">${crestHtml(p, 20, 'ni-crest')}<span class="ni-t">${draftTag(c.id)}<span class="nc-t">${esc(c.title)}</span><small>${esc(p.name)} · ${esc(agoL(c.updated))}${provWord(c)}</small></span></button>`).join('')}` : '';
  const dest = `
    <button type="button" class="nav-i nav-newchat" data-newchat><span class="glyph" aria-hidden="true">+</span><span class="ni-t">New chat</span></button>
    <button class="nav-i" data-view="hub" aria-current="${S.view === 'hub'}"><span class="glyph" aria-hidden="true">✦</span><span class="ni-t">${esc(voice('The hub'))}</span>${A ? `<span class="tag gilt">${A}<span class="sr"> awaiting you</span></span>` : W ? `<span class="tag">${W}<span class="sr"> at work</span></span>` : ''}</button>
    ${workNav()}
    <button type="button" class="nav-i" data-view="recent" aria-current="${S.view === 'recent'}"><span class="glyph" aria-hidden="true">✧</span><span class="ni-t">${esc(voice('Recent chats'))}</span><span class="count">${total}</span></button>
    <button type="button" class="nav-i nav-connections" data-shell-connections><span class="glyph" aria-hidden="true">⚿</span><span class="ni-t">Connections</span></button>
    <button type="button" class="nav-i nav-skills" data-view="skills" aria-current="${S.view === 'skills'}" title="Skills: know-how your assistants pick up when a task calls for it"><span class="glyph" aria-hidden="true">✣</span><span class="ni-t">Skills</span><span class="pipdot" aria-hidden="true"></span></button>
    <button type="button" class="nav-i nav-subagents" data-shell-subagents><span class="glyph" aria-hidden="true">⋔</span><span class="ni-t">Subagents</span></button>`;
  const secs = navSectionList({ tools: `<div class="nav-tools">${navCommanderHtml()}${routinesNav()}${aideNav()}</div>`, pinned: pinnedHtml, projects: navProjectsHtml(), active: activeHtml, recent: recentHtml, headless: typeof navHeadlessHtml === 'function' ? navHeadlessHtml(viewing) : '', groups: navGroupsHtml(), subs: navFamiliesHtml() });
  const foot = `<p class="nav-foot">${S.appVersion ? `Session Switcher ${esc(S.appVersion)}. ` : ''}Your chats never leave this PC.</p>`;
  return { dest, focus: navFocusHtml(focused), secs, foot };
}
function navHtml() {
  const parts = navParts();
  return `<div class="nav-destinations" aria-label="Workspace">${parts.dest}</div>${parts.focus}<div class="nav-scroll">${parts.secs.map(s => `<div class="nav-sec" data-navsec="${s.k}">${s.html}</div>`).join('')}${parts.foot}</div>`;
}
// Projects: one list, whichever assistant their chats are with. The ones in use lately, then the rest
// a click away, with a box to filter them. A row of buttons narrows it to one assistant's chats.
function navProjectsHtml() {
  const all = S.projects.filter(p => p.cwd !== cmdrSet().cwd);
  const n = { claude: 0, codex: 0, gemini: 0, cursor: 0, openclaw: 0 };
  for (const p of all) for (const c of p.sessions) n[provOf(c)]++;
  const kinds = Object.keys(n).filter(k => n[k]);
  const f = kinds.includes(S.navProv) ? S.navProv : 'all';
  const inKind = p => (f === 'all' ? p.sessions.length : p.sessions.filter(c => provOf(c) === f).length);
  const sorted = keepOrder('nav-projects', [...all].sort((a, b) => projLast(b) - projLast(a)), p => [p.cwd.toLowerCase()]);
  const q = S.navQ.trim().toLowerCase();
  const wide = S.navFold.has('projects-all') || !!q;
  const matches = sorted.filter(p => (f === 'all' || inKind(p)) && (!q || `${p.name} ${p.cwd}`.toLowerCase().includes(q)));
  let rows = matches;
  if (!wide) {
    const live = p => p.exists !== false && !S.pins.has(p.cwd);
    const lately = matches.filter(p => live(p) && Date.now() - projLast(p) < 14 * 864e5);
    const pick = new Set((lately.length >= 5 ? lately : [...lately, ...[...matches].sort((a, b) => projLast(b) - projLast(a)).filter(p => live(p) && !lately.includes(p))]).slice(0, Math.max(5, Math.min(8, lately.length))));
    rows = matches.filter(p => pick.has(p));
  }
  const here = rows.filter(p => p.exists !== false), gone = rows.filter(p => p.exists === false);
  const twin = name => all.filter(x => x.name === name).length > 1;
  const row = p => {
    const live = p.sessions.some(c => isRunning(c.id) || liveOf(c.id));
    const count = inKind(p);
    return `<button class="nav-i nav-proj ${f === 'all' ? '' : f}" data-view="folder" data-cwd="${esc(p.cwd)}"${f === 'all' ? '' : ` data-prov="${f}"`} aria-current="${S.view === 'folder' && S.folder === p.cwd}" title="${esc(p.cwd)}${p.exists === false ? ' (this folder no longer exists)' : ''}">${crestHtml(p, 20, 'ni-crest')}<span class="ni-t">${esc(p.name)}${twin(p.name) && parentName(p.cwd) ? `<small>in ${esc(parentName(p.cwd))}</small>` : ''}</span>${live ? '<span class="live-dot" title="A chat here is open right now"></span>' : ''}${hasChats(p) ? `<span class="count">${count}<span class="sr"> chat${count === 1 ? '' : 's'}</span></span>` : '<span class="tag ghost">New</span>'}</button>`;
  };
  const seg = kinds.length > 1 ? `<div class="nav-seg" role="group" aria-label="Show the projects with chats from">${[['all', 'All'], ...kinds.map(k => [k, { claude: 'Claude', codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini', openclaw: 'OpenClaw' }[k]])].map(([v, l]) => `<button type="button" class="${v}" data-navprov="${v}" aria-pressed="${f === v}">${l}</button>`).join('')}</div>` : '';
  const head = `<div class="nav-hrow">${`<button class="nav-h prov projects fold" data-fold="projects" aria-expanded="${!S.navFold.has('projects')}"><span class="pmark" aria-hidden="true"></span>${esc(voice('Your projects'))}<span class="count">${all.length}</span><span class="fold-c" aria-hidden="true">▾</span></button>`}<button class="nav-add" data-view="newproject" title="New project" aria-label="New project">+</button></div>`;
  if (S.navFold.has('projects')) return head;
  const box = wide && all.length > 8 ? `<label class="nav-q"><span class="sr">Filter projects</span><input type="search" id="navQ" placeholder="Filter projects" autocomplete="off" spellcheck="false" value="${esc(S.navQ)}"></label>` : '';
  const hidden = matches.length - rows.length;
  const more = q ? '' : hidden || wide ? `<button class="nav-i nav-more" data-fold="projects-all" aria-expanded="${wide}"><span class="glyph" aria-hidden="true">${wide ? '−' : '+'}</span><span class="ni-t">${wide ? 'Fewer projects' : `All ${matches.length} projects`}</span></button>` : '';
  return `${head}${seg}${box}${here.map(row).join('')}${gone.length ? `<p class="nav-sub-h">Folders no longer there</p>${gone.map(row).join('')}` : ''}${!rows.length ? `<p class="nav-empty">${q ? 'No project has that in its name.' : 'No projects yet.'}</p>` : ''}${more}`;
}
function navSagaHtml() {
  const a = current();
  const A = awaiting().length, W = atWork().length;
  const total = S.projects.reduce((n, p) => n + p.sessions.length, 0);
  // Folders, split by which assistant the chats belong to. Pinned folders come first in each.
  // In the order they first appeared this session (most recent first, then), not reshuffled as chats work.
  const group = prov => keepOrder(`nav-${prov}`, S.projects.filter(p => p.cwd !== cmdrSet().cwd).map(p => ({ p, list: p.sessions.filter(x => provOf(x) === prov) })).filter(x => x.list.length), x => [x.p.cwd.toLowerCase()]);
  const item = (x, prov) => {
    const live = x.list.some(c => isRunning(c.id) || liveOf(c.id));
    const here = S.projects.find(q => q.cwd === x.p.cwd)?.sessions || [];
    const firstProv = ['claude', 'codex', 'gemini', 'cursor', 'openclaw'].find(v => here.some(c => provOf(c) === v)) || 'claude';
    const cur = S.view === 'folder' && S.folder === x.p.cwd && (S.prov ? S.prov === prov : !S.pins.has(x.p.cwd) && prov === firstProv);
    return `<button class="nav-i ${prov}" data-view="folder" data-cwd="${esc(x.p.cwd)}" data-prov="${prov}" aria-current="${cur}">
      ${crestHtml(x.p, 20, 'ni-crest')}<span class="ni-t">${esc(x.p.name)}</span>
      ${live ? '<span class="live-dot" title="A chat here is open right now"></span>' : ''}<span class="count">${x.list.length}</span></button>`;
  };
  const claude = group('claude'), codexF = group('codex'), gemF = group('gemini'), cuF = group('cursor'), ocF = group('openclaw');
  // Pinned: projects and favorite chats, at the top.
  const pinnedP = [...S.pins].map(cwd => S.projects.find(p => p.cwd === cwd)).filter(Boolean);
  const pinnedC = [...S.favs].filter(id => !isChatFocused(id)).map(id => sessionById(id)).filter(([s2]) => s2);
  const chatDot = id => { const x = S.activity.find(y => y.sessionId && y.sessionId.toLowerCase() === id.toLowerCase()); if (!x) return ''; const st = statusOf(x); return NEEDS.has(st) || st === 'reply' ? '<span class="gilt-dot nav-dot" title="Waiting for you"></span>' : st === 'working' ? '<span class="ember-dot nav-dot" title="At work"></span>' : ''; };
  const fold = (id, label, count, cls = '') => `<button class="nav-h prov ${cls} fold" data-fold="${id}" aria-expanded="${!S.navFold.has(id)}"><span class="pmark" aria-hidden="true"></span>${label}<span class="count">${count}</span><span class="fold-c" aria-hidden="true">▾</span></button>`;
  const pinnedHtml = pinnedP.length || pinnedC.length ? `${fold('pinned', 'Pinned', pinnedP.length + pinnedC.length, 'pinned')}
    ${S.navFold.has('pinned') ? '' : pinnedP.map(p => `<button class="nav-i pin" data-view="folder" data-cwd="${esc(p.cwd)}" aria-current="${S.view === 'folder' && S.folder === p.cwd && !S.prov}"><span class="glyph" aria-hidden="true">★</span><span class="ni-t">${esc(p.name)}</span>${p.sessions.some(c => isRunning(c.id) || liveOf(c.id)) ? '<span class="live-dot"></span>' : ''}<span class="count">${p.sessions.length}</span></button>`).join('')
      + pinnedC.map(([c, p]) => `<button class="nav-i nav-chat ${provOf(c) === 'claude' ? '' : provOf(c)}" data-navchat="${esc(c.id)}" title="${esc(c.title)} · ${esc(p.name)}" aria-current="${!!(window.ChatUI && ChatUI.isOpen() && ChatUI.sessionId && ChatUI.sessionId() === c.id)}"><span class="glyph" aria-hidden="true">❝</span><span class="ni-t"><span class="nc-t">${esc(c.title)}</span><small>${esc(p.name)}${isCodex(c) ? ' · Codex' : isOpenClaw(c) ? ' · OpenClaw' : ''}</small></span>${chatDot(c.id)}</button>`).join('')}` : '';
  // Recent: your latest chats, any assistant, a click away (every one on the Recent chats page).
  const provName = c => ({ codex: ' · Codex', cursor: ' · Cursor', gemini: ' · Gemini', openclaw: ' · OpenClaw' })[provOf(c)] || '';
  const recentC = allSessions().filter(([c, p]) => !isChatFocused(c.id) && p.cwd !== cmdrSet().cwd).sort((x, y) => y[0].updated - x[0].updated).slice(0, 6);
  const recentHtml = recentC.length ? `${fold('recent', 'Recent', recentC.length, 'recent')}
    ${S.navFold.has('recent') ? '' : recentC.map(([c, p]) => `<button class="nav-i nav-chat ${provOf(c) === 'claude' ? '' : provOf(c)}" data-navchat="${esc(c.id)}" title="${esc(c.title)} · ${esc(p.name)}" aria-current="${!!(window.ChatUI && ChatUI.isOpen() && ChatUI.sessionId && ChatUI.sessionId() === c.id)}"><span class="glyph" aria-hidden="true">❝</span><span class="ni-t"><span class="nc-t">${esc(c.title)}</span><small>${esc(p.name)} · ${esc(agoL(c.updated))}${provName(c)}</small></span>${chatDot(c.id)}</button>`).join('')
      + `<button class="nav-i nav-more" data-view="recent"><span class="glyph" aria-hidden="true">✧</span><span class="ni-t">All recent chats</span><span class="count">${total}</span></button>`}` : '';
  const nClaude = claude.reduce((n, x) => n + x.list.length, 0), nCodex = codexF.reduce((n, x) => n + x.list.length, 0), nOc = ocF.reduce((n, x) => n + x.list.length, 0), nGem = gemF.reduce((n, x) => n + x.list.length, 0);
  const showGemini = S.gemini && S.gemini.enabled;
  const showCodex = S.codex && S.codex.enabled;
  const fresh = S.projects.filter(p => !hasChats(p) && p.cwd !== cmdrSet().cwd);
  const blocked = a && (a.pinnedOrg || a.expectEmail) && !a.lock.ok;
  const html = `
    <button class="seal ${blocked ? 'blocked' : ''}" id="seal" aria-haspopup="menu" aria-expanded="false" title="Choose which account new chats open as">
      <span class="seal-mark" style="--ring:${a ? ringOf(a) : 'var(--ash)'}">${a ? miniDial(a.id, 44) : ''}<b>${esc(a ? initial(a.name) : '?')}</b></span>
      <span class="seal-t"><span class="seal-k">${blocked ? 'Blocked' : 'Working as'}</span><span class="seal-n">${esc(a ? a.name : 'No account')}</span><span class="seal-e">${esc(a && a.signedIn ? (a.email || 'Signed in') : 'Not signed in')}</span></span>
      <span class="seal-caret">${ICON.caret}</span>
    </button>
    ${navFocusHtml(navLists().focused)}
    <div class="nav-h">${esc(voice('Begin'))}</div>
    <button class="nav-i" data-view="hub" aria-current="${S.view === 'hub'}"><span class="glyph" aria-hidden="true">✦</span><span class="ni-t">${esc(voice('The hub'))}</span>${A ? `<span class="tag gilt">${A}</span>` : W ? `<span class="tag">${W}</span>` : ''}</button>
    ${navCommanderHtml()}
    <button class="nav-i" data-view="recent" aria-current="${S.view === 'recent'}"><span class="glyph" aria-hidden="true">✧</span><span class="ni-t">${esc(voice('Recent chats'))}</span><span class="count">${total}</span></button>
    <button class="nav-i" data-view="palette" aria-current="${S.view === 'search'}"><span class="glyph" aria-hidden="true">❝</span><span class="ni-t">${esc(voice('Search every chat'))}</span><span class="count">Ctrl K</span></button>
    ${routinesNav()}
    <button class="nav-i nav-new" data-view="newproject"><span class="glyph" aria-hidden="true">+</span><span class="ni-t">New project</span></button>
    ${fresh.length ? `<div class="nav-h prov fresh"><span class="pmark" aria-hidden="true"></span>No chats yet<span class="count">${fresh.length}</span></div>${fresh.map(p => `<button class="nav-i" data-view="folder" data-cwd="${esc(p.cwd)}" aria-current="${S.view === 'folder' && S.folder === p.cwd}">${crestHtml(p, 20, 'ni-crest')}<span class="ni-t">${esc(p.name)}</span><span class="tag ghost">New</span></button>`).join('')}` : ''}
    ${pinnedHtml}
    ${recentHtml}
    ${navGroupsHtml()}
    ${navFamiliesHtml()}
    ${fold('claude', 'Claude Code', nClaude, 'claude')}
    ${S.navFold.has('claude') ? '' : claude.length ? claude.map(x => item(x, 'claude')).join('') : '<p class="nav-empty">No Claude Code chats yet.</p>'}
    ${showCodex ? `${fold('codex', 'Codex', nCodex, 'codex')}
    ${S.navFold.has('codex') ? '' : codexF.length ? codexF.map(x => item(x, 'codex')).join('') : `<p class="nav-empty">${codexReady() ? 'No Codex chats yet. Start one with “New Codex chat” on the Codex card.' : 'Sign in on the Codex card to use Codex here.'}</p>`}` : ''}
    ${S.cursor?.enabled ? `${fold('cursor', 'Cursor', cuF.reduce((n, x) => n + x.list.length, 0), 'cursor')}${S.navFold.has('cursor') ? '' : cuF.map(x => item(x, 'cursor')).join('')}` : ''}
    ${showGemini ? `${fold('gemini', 'Gemini', nGem, 'gemini')}
    ${S.navFold.has('gemini') ? '' : gemF.length ? gemF.map(x => item(x, 'gemini')).join('') : `<p class="nav-empty">${geminiReady() ? 'No Gemini chats yet. Start one with “New Gemini chat” on a project.' : 'Finish setting up Gemini in Setup → Gemini.'}</p>`}` : ''}
    ${ocF.length ? `${fold('openclaw', 'OpenClaw', nOc, 'openclaw')}
    ${S.navFold.has('openclaw') ? '' : ocF.map(x => item(x, 'openclaw')).join('')}` : ''}
    <p class="nav-foot">${S.appVersion ? `Session Switcher ${esc(S.appVersion)}. ` : ''}Your chats never leave this PC.</p>`;
  return html;
}

// Routines (ui/routines.js): chats that start on their own.
function routinesNav() {
  const r = window.Routines ? Routines.navInfo() : null;
  const badge = r && r.needs ? '<span class="tag gilt">!</span>' : r && r.any ? `<span class="count">${r.on}</span>` : '';
  return `<button class="nav-i" data-view="routines" aria-current="${S.view === 'routines'}"><span class="glyph" aria-hidden="true">⟳</span><span class="ni-t">${esc(voice('Routines'))}</span>${badge}</button>`;
}

/* ---------- the hub ---------- */
function heroHtml() {
  const a = current();
  const A = awaiting(), W = atWork().length;
  const N = A.filter(x => NEEDS.has(ownStatus(x))).length, R = A.length - N;
  const Q = quietOpen().filter(x => x.source === 'app' && x.phase !== 'ended').length;
  let h, em;
  if (S.activityNotice) { h = S.activityNotice; em = ''; }
  else if (A.length) {
    h = voice(A.length === 1 ? '{n} chat awaits you.' : '{n} chats await you.', { n: nword(A.length) });
    const parts = [];
    if (N) parts.push(N === 1 ? 'one needs your OK' : `${nword(N, false)} need your OK`);
    if (R) parts.push(R === 1 ? 'one has replied' : `${nword(R, false)} have replied`);
    if (W) parts.push(W === 1 ? 'one is still at work' : `${nword(W, false)} are still at work`);
    em = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}.` : `${parts[0]}.`;
    em = em[0].toUpperCase() + em.slice(1);
  } else if (W) { h = voice(W === 1 ? '{n} chat at work.' : '{n} chats at work.', { n: nword(W) }); em = voice('Nothing needs you yet.'); }
  else { h = voice('All quiet.'); em = Q ? (Q === 1 ? 'One chat is open and ready.' : `${nword(Q)} chats are open and ready.`) : voice('Pick up any chat below.'); }

  let say = '', warn = !a || !a.signedIn;
  if (a) {
    say = a.signedIn ? `New chats open as <b>${esc(a.name)}</b>${a.plan ? ` (${esc(a.plan)})` : ''}. ` : `<b>${esc(a.name)}</b> isn’t signed in yet. `;
    const u = usageOf(a.id), d = u && u.data && u.data.available ? u.data : null;
    if (d) {
      const fl = leftOf(d.fiveHour), wl = leftOf(d.week);
      if (fl === 0) { warn = true; say += `It has reached its five-hour limit, which resets <b>${esc(when(d.fiveHour.resetsAt))}</b>.`; }
      else if (wl === 0) { warn = true; say += `It has reached its weekly limit, which resets <b>${esc(when(d.week.resetsAt))}</b>.`; }
      else if (fl !== null) {
        say += `It has <b>${fl}%</b> of its five-hour window left${d.fiveHour.resetsAt ? ` (resets ${esc(when(d.fiveHour.resetsAt))})` : ''}${wl !== null ? ` and <b>${wl}%</b> of the week` : ''}.`;
        const pf = paceOf(d.fiveHour, SPAN.fiveHour), pw = paceOf(d.week, SPAN.week);
        const run = [pf && pf.runsOut ? ['five-hour window', pf.runsOut] : null, pw && pw.runsOut ? ['week', pw.runsOut] : null].filter(Boolean).sort((x, y) => x[1] - y[1])[0];
        if (run) { warn = true; say += ` At this pace the ${run[0]} runs out around <b>${esc(when(new Date(run[1]).toISOString()))}</b>.`; }
      }
    } else if (a.signedIn && u && (u.error || (u.data && !u.checking))) say += 'Its usage isn’t available right now.';
    else if (a.signedIn) say += 'Checking its usage…';
  }
  const first = A[0];
  const latest = allSessions().filter(([x]) => !isOpenClaw(x)).sort((x, y) => y[0].updated - x[0].updated)[0];
  const better = headroomPick();
  const acts = [];
  if (first) acts.push(`<button class="btn gilt" data-hero="first">${NEEDS.has(ownStatus(first)) ? 'Answer the first one' : 'Read the latest reply'}</button>`);
  if (better) acts.push(`<button class="btn" data-hero="switch" data-acct="${esc(better.a.id)}">Work as ${esc(better.a.name)}</button>`);
  if (cmdrReady() && (A.length || W)) acts.push('<button class="btn" data-cmdr="open" title="Ask the Commander to look over your chats">Ask the Commander</button>');
  if (!first && latest && canLaunch(a)) acts.push(`<button class="btn" data-hero="latest" data-sid="${esc(latest[0].id)}" title="${esc(latest[0].title)}">Continue “${esc(latest[0].title.length > 34 ? `${latest[0].title.slice(0, 33)}…` : latest[0].title)}”</button>`);
  if (!sagaLook()) acts.push('<button class="btn quiet" data-act="task-new">Queue a task</button>');
  const today = new Date();
  return `<section class="hero" aria-label="Right now">
    <svg class="hero-sigil" aria-hidden="true"><use href="#sigil"/></svg>${heroArt({ N, R, W, Q })}
    <div class="hero-in">
      <div>
        <p class="eyebrow">${voice('@where') !== '@where' ? `${esc(voice('@where'))} · ` : ''}${esc(today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))} · <span data-clock>${esc(clock(today))}</span></p>
        <h1>${heroWord(esc(h), A.length ? 'need' : W ? 'work' : 'calm')}${em ? `<em>${esc(em)}</em>` : ''}</h1>
        ${say ? `<p class="hero-say${warn ? ' warn' : ''}">${say}</p>` : ''}
        ${acts.length ? `<div class="hero-act">${acts.join('')}</div>` : ''}
      </div>
      ${a ? `<div class="stamp">${esc(voice('Working as'))}<b>${esc(a.name)}</b>${a.plan ? esc(a.plan) : ''}</div>` : ''}
    </div>
  </section>`;
}

// In the new design, the headline's word for how things stand ("await", "at work", "quiet") is set apart, in the
// colour of that state (ui/v6.css). Any other look, or other wording, keeps the headline as it is.
function heroWord(h, tone) {
  if (!(typeof V6 === 'object' && V6.active())) return h;
  return h.replace(/\b(awaits?|at work|quiet)\b/, m => `<span class="h-word" data-tone="${tone}">${m}</span>`);
}

// A saga theme's display in the hero, drawn from the same counts as the headline.
function heroArt({ N, R, W, Q }) {
  const art = Look.theme().art;
  if (art === 'painting' && window.ThemeStudio) return ThemeStudio.scene({ N, R, W, Q });
  const pad = n => String(n).padStart(2, '0');
  if (art === 'console') {
    // A bridge console: a wall of light panels, three readouts and a row of signal lamps (red: needs
    // your OK, white: replied, green: at work).
    const lamps = Array.from({ length: 18 }, (_, i) => `<i class="${i < N ? 'red' : i < N + R ? 'white' : i < N + R + W ? 'green' : ''}"></i>`).join('');
    return `<div class="hero-art console" aria-hidden="true"><div class="ha-wall"></div>
      <div class="ha-read"><span class="${N ? 'hot' : ''}"><b>${pad(N)}</b>Orders</span><span><b>${pad(R)}</b>Reports</span><span><b>${pad(W)}</b>Engaged</span></div>
      <div class="ha-lamps">${lamps}</div></div>`;
  }
  if (art === 'trench') {
    // A targeting computer: the run down the trench, with the board's counts as its readout.
    return `<div class="hero-art trench" aria-hidden="true"><div class="ha-view"><div class="ha-floor"></div><div class="ha-wall l"></div><div class="ha-wall r"></div><i class="ha-reticle"></i></div>
      <div class="ha-read"><span class="${N + R ? 'hot' : ''}">Waiting<b>${pad(N + R)}</b></span><span>In flight<b>${pad(W)}</b></span><span>Standing by<b>${pad(Q)}</b></span></div></div>`;
  }
  if (art === 'sunset') {
    // Malibu: a striped sun setting into the sea between two palms. Hearts in the sky are chats
    // waiting on you (gold: it needs your OK), twinkles are chats at work, pool floats are ones lounging.
    const HEARTS = [[132, 58, 15], [176, 30, 12], [238, 44, 14], [284, 74, 11], [98, 92, 12], [212, 18, 10], [158, 88, 10]];
    const TWINKLES = [[86, 40], [254, 100], [190, 66], [302, 30], [112, 22], [226, 122]];
    const FLOATS = [[148, 204], [252, 216], [104, 224]];
    const heart = (x, y, s, cls, i) => `<g transform="translate(${x} ${y}) scale(${(s / 24).toFixed(3)})"><path class="mb-float ${cls}" style="--d:${(i * 0.45).toFixed(2)}s" d="M12 21.5C5 16.6 1 12.7 1 7.6 1 4 3.8 1.2 7.2 1.2c2 0 3.8 1 4.8 2.6 1-1.6 2.8-2.6 4.8-2.6C20.2 1.2 23 4 23 7.6c0 5.1-4 9-11 13.9z"/></g>`;
    const twinkle = ([x, y], i) => `<path class="mb-twinkle" style="--d:${(i * 0.6).toFixed(2)}s;transform-origin:${x}px ${y}px" d="M${x} ${y - 7}l1.8 5.2 5.2 1.8-5.2 1.8-1.8 5.2-1.8-5.2-5.2-1.8 5.2-1.8z"/>`;
    const float = ([x, y], i) => `<g class="mb-bob" style="--d:${(i * 0.8).toFixed(2)}s"><ellipse cx="${x}" cy="${y}" rx="14" ry="4.6" class="mb-ring"/><ellipse cx="${x}" cy="${y}" rx="14" ry="4.6" class="mb-ring-s"/></g>`;
    const hearts = Array.from({ length: Math.min(N + R, HEARTS.length) }, (_, i) => heart(...HEARTS[i], i < N ? 'gold' : 'pink', i)).join('');
    return `<div class="hero-art sunset" aria-hidden="true"><svg class="mb-scene" viewBox="0 0 400 240" preserveAspectRatio="xMidYMax slice">
      <defs>
        <linearGradient id="mbSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="mb-sky1"/><stop offset=".62" class="mb-sky2"/><stop offset="1" class="mb-sky3"/></linearGradient>
        <linearGradient id="mbSun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="mb-sun1"/><stop offset="1" class="mb-sun2"/></linearGradient>
        <linearGradient id="mbSea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="mb-sea1"/><stop offset="1" class="mb-sea2"/></linearGradient>
        <mask id="mbStripes"><rect width="400" height="240" fill="#fff"/><rect x="0" y="122" width="400" height="2.5" fill="#000"/><rect x="0" y="134" width="400" height="3.5" fill="#000"/><rect x="0" y="146" width="400" height="4.5" fill="#000"/><rect x="0" y="158" width="400" height="5.5" fill="#000"/></mask>
        <clipPath id="mbAbove"><rect width="400" height="168"/></clipPath>
        <g id="mbPalm"><path d="M346 240C344 190 336 130 326 76l6-1c11 53 20 113 26 165z"/><path d="M329 74c-29-14-54-8-71 12 24-12 46-14 71-8zM329 74c27-16 53-10 69 12-24-12-46-14-69-8zM329 74c-15-26-33-34-53-32 22 8 38 18 51 34zM329 74c13-28 31-36 51-34-20 10-36 20-49 36zM329 76c-17 6-29 22-33 40 10-16 20-28 35-37zM329 76c19 8 31 24 33 44-10-18-20-30-34-40z"/><circle cx="326" cy="81" r="3.6"/><circle cx="333.5" cy="82" r="3.6"/></g>
      </defs>
      <rect width="400" height="240" fill="url(#mbSky)"/>
      <g class="mb-sparkles">${TWINKLES.slice(0, Math.min(W, TWINKLES.length)).map(twinkle).join('')}</g>
      <circle cx="200" cy="150" r="62" fill="url(#mbSun)" mask="url(#mbStripes)" clip-path="url(#mbAbove)"/>
      <rect y="168" width="400" height="72" fill="url(#mbSea)"/>
      <g class="mb-glint"><rect x="152" y="174" width="96" height="3" rx="1.5"/><rect x="166" y="184" width="68" height="3" rx="1.5"/><rect x="178" y="194" width="44" height="3" rx="1.5"/><rect x="190" y="204" width="20" height="3" rx="1.5"/></g>
      <path class="mb-wave" d="M-40 180q10-4 20 0t20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0M-40 214q10-4 20 0t20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0"/>
      ${FLOATS.slice(0, Math.min(Q, FLOATS.length)).map(float).join('')}
      <g class="mb-palms"><use href="#mbPalm" transform="translate(-30 0)"/><use href="#mbPalm" transform="translate(50 62) scale(-.72 .74) translate(-400 0)"/></g>
      <g class="mb-hearts">${hearts}</g>
    </svg>
      <div class="ha-read"><span class="${N + R ? 'hot' : ''}"><b>${pad(N + R)}</b>For you</span><span><b>${pad(W)}</b>On it</span><span><b>${pad(Q)}</b>Chilling</span></div></div>`;
  }
  if (art === 'status') return isekaiArt({ N, R, W, Q });
  if (art === 'citadel') return citadelArt({ N, R, W, Q });
  if (art === 'delve') return delveArt({ N, R, W, Q });
  return '';
}

/* ---------- the anime themes' scenes ----------
   Each is an SVG (400 × 240, cropped to fit) that reads the same counts as the headline: N need your
   OK, R have replied, W are at work, Q are open and idle. A theme can bring paintings (art/<name>.webp,
   one per mode; made by Codex; their prompts are in art/painting-prompts.json): a painting takes the
   place of the drawn scenery inside the same SVG, so it scales and crops exactly as the live parts on
   top of it do. A painting is 3:2, so it spans y -13.3 to 253.3 in the same units, and the whole of it
   is in view. Where the live parts sit on each painting is in PAINT_SPOTS. Until a painting has
   loaded, or without one, the scenery is drawn. Anything that moves only moves when motion is on. */
const sparks = (seed, n, box) => { const r = seeded(seed); return Array.from({ length: n }, () => [Math.round(box[0] + r() * (box[2] - box[0])), Math.round(box[1] + r() * (box[3] - box[1])), +(0.5 + r() * 1.1).toFixed(2), +(r() * 4).toFixed(2)]); };
// Stars in three groups that twinkle in turn (three animations, not one per star).
const starsSvg = (seed, n, box, cls = 'an-star') => {
  const g = [[], [], []];
  sparks(seed, n, box).forEach(([x, y, s], i) => g[i % 3].push(`<circle class="${cls}" cx="${x}" cy="${y}" r="${s}"/>`));
  return g.map((list, i) => `<g class="an-stars-g" style="--d:${(i * 1.2).toFixed(1)}s">${list.join('')}</g>`).join('');
};
const pad2 = n => String(n).padStart(2, '0');

// Where the live parts sit on each painting, in the scene's units (measured by Codex on the paintings).
const PAINT_ISEKAI = { circle: [249.7, 119.2, 52.1, 0.16], crystals: [[209.6, 96.3], [227.3, 89.5], [245.8, 95.5], [197.7, 103.3], [263.8, 103.6], [236.5, 77]] };
const PAINT_CITADEL = {
    // windows as boxes [x, y, width, height]: the keep's middle one first, then the towers'
    windows: [[258.3, 79.4, 1.6, 13], [217.4, 94.7, 3.6, 7.3], [318.2, 97.1, 3.6, 7], [254.9, 81.7, 1.6, 11.2], [261.7, 81.7, 1.6, 11.2], [217.4, 107.5, 3.6, 7.6], [318.2, 109.6, 3.6, 7.3], [217.4, 120.5, 3.6, 7.6], [318.2, 122.1, 3.6, 7.3]],
    // beacons [x, rim y, size]: the terrace braziers first, then the outposts down the valley
    beacons: [[238.3, 131.5, 1.39], [274.2, 131.5, 1.39], [193.5, 130.4, 1.11], [282.6, 156.2, 1.56], [320.3, 159.3, 1.25], [157, 153.6, 1.42]],
    dragon: [154.2, 47.2, 0.4],
  };
const PAINT_SPOTS = {
  'isekai-dark': PAINT_ISEKAI, 'isekai-light': PAINT_ISEKAI,
  'highfantasy-dark': PAINT_CITADEL, 'highfantasy-light': PAINT_CITADEL,
  'dungeon-dark': {
    torches: [[157.6, 97.5, 1.05], [326.3, 97.5, 1.05], [209.4, 122.8, 0.48], [270.6, 122.8, 0.48]],
    eyes: [[234.4, 111.7], [249, 119.7], [239.3, 131.7], [251.8, 143.4], [229.4, 149.7], [245.3, 155.4]],
    chests: [[144.5, 197.6, 0.85], [165.1, 200.7, 0.68]],
  },
};
const Paint = { ready: new Set(), asked: new Set(), fresh: null };
// The theme's painting for this mode, once it has loaded (it's fetched the first time it's wanted, and
// the hero redraws with it then).
function paintFor() {
  const p = Look.theme().paint; if (!p) return null;
  const name = (Look.isLight() && p.light) || p.dark; if (!name) return null;
  const url = `/art/${name}.webp`;
  if (Paint.ready.has(url)) return { name, url, spots: PAINT_SPOTS[name] || {} };
  if (!Paint.asked.has(url)) {
    Paint.asked.add(url);
    const im = new Image();
    im.onload = () => { Paint.ready.add(url); Paint.fresh = url; if (S.view === 'hub') renderLive(true); };
    im.src = url;
  }
  return null;
}
// The painting itself; it fades in the first time it appears.
function paintSvg(P) {
  const fresh = Paint.fresh === P.url; if (fresh) Paint.fresh = null;
  return `<image class="an-paint${fresh ? ' fresh' : ''}" href="${P.url}" y="-13.333" width="400" height="266.667"/>`;
}
// The scene's SVG: a painting is shown whole (it's a little taller than the drawn scenery).
const sceneSvg = (P, anchor = 'xMidYMid') => `<svg class="an-scene" viewBox="${P ? '0 -13.333 400 266.667' : '0 0 400 240'}" preserveAspectRatio="${P ? 'xMidYMid' : anchor} slice">`;
// A scene's three counts, each with a plain word for what it counts.
function sceneRead([need, work, idle], { N, R, W, Q }) {
  return `<div class="ha-read">${[[N + R, need, 'need you', 'hot'], [W, work, 'working', 'on'], [Q, idle, 'idle', '']].map(([n, l, s, c]) => `<span class="${n ? c : ''}"><b>${pad2(n)}</b><i>${l}<small>${s}</small></i></span>`).join('')}</div>`;
}

// Isekai: another world at twilight, two moons and floating islands over a sea of clouds. The magic
// circle on the island turns while chats are at work (mana rises from it); a crystal floats up for each
// chat waiting on you (gold: it needs your OK). The status window reads the account you work as: HP is
// what's left of its five-hour window, MP what's left of its week, its level every chat you've had.
function isekaiArt({ N, R, W, Q }) {
  const a = current(), u = a && usageOf(a.id), d = u && u.data && u.data.available ? u.data : null;
  const hp = d ? leftOf(d.fiveHour) : null, mp = d ? leftOf(d.week) : null;
  const plan = (a && a.plan) || '';
  const role = !a ? 'Wanderer' : /max/i.test(plan) ? 'Archmage' : /pro/i.test(plan) ? 'Mage' : /team|enterprise/i.test(plan) ? 'Guild mage' : 'Adventurer';
  const P = paintFor(), sp = P ? P.spots : {};
  const CRYSTALS = sp.crystals || [[96, 98], [146, 92], [72, 112], [170, 108], [120, 84], [52, 96]];
  const [cx, cy, cr, flat = 0.3] = sp.circle || [120, 136, 60], k = cr / 60;
  const crystal = ([x, y], i) => `<g class="ie-bob" style="--d:${(i * 0.7).toFixed(1)}s"><path class="ie-crystal${i < N ? ' gold' : ''}" d="M${x} ${y - 9}l5 9-5 9-5-9z"/><path class="ie-facet" d="M${x} ${y - 9}l2 9-2 9z"/></g>`;
  const motes = Array.from({ length: Math.min(W * 3, 12) }, (_, i) => `<circle class="ie-mote" cx="${(cx - 42 * k + ((i * 29) % 90) * k).toFixed(1)}" cy="${cy + 2 - (i % 3) * 3}" r="${(1.1 + (i % 3) * 0.45).toFixed(2)}" style="--d:${(i * 0.53).toFixed(2)}s"/>`).join('');
  const bar = (key, v) => `<div class="ie-bar ${key}${v !== null && v <= 20 ? ' low' : ''}"><span>${key.toUpperCase()}</span><i><b style="width:${v ?? 0}%"></b></i><em>${v === null ? '–' : `${v}%`}</em></div>`;
  const drawn = `<rect width="400" height="240" fill="url(#ieSky)"/>
    <g class="ie-stars">${starsSvg('ie-sky', 30, [8, 4, 396, 120])}</g>
    <circle cx="104" cy="54" r="64" fill="url(#ieHalo)"/>
    <circle cx="104" cy="54" r="25" fill="url(#ieMoon)"/>
    <g class="ie-crater"><circle cx="96" cy="47" r="4.2"/><circle cx="113" cy="62" r="3"/><circle cx="110" cy="44" r="1.8"/><circle cx="94" cy="62" r="2.2"/></g>
    <circle cx="172" cy="26" r="8.5" class="ie-moon-s"/>
    <path class="ie-cloud far" d="M0 176q16-10 34-4 12-12 30-6 16-12 34-2 14-10 30-2 16-12 36-4 14-8 30 0 16-12 34-4 16-10 32 0 18-10 36-2 16-10 34-2 20-8 40 0V240H0z"/>
    <g class="ie-isle"><path fill="url(#ieRock)" d="M232 54c8-4 34-4 42 0-3 5-8 7-11 14-3 6-6 12-9 22-3-9-6-15-10-20-5-6-10-10-12-16z"/><path class="ie-grass" d="M230 54c8-6 38-6 46 0-8 3-38 3-46 0z"/><path class="ie-tree" d="M262 52v-7m-4 0a4 4 0 1 1 8 0 4 4 0 1 1-8 0z"/></g>
    <g class="ie-isle"><path fill="url(#ieRock)" d="M62 148c18-7 100-7 118 0-6 7-12 10-18 20-8 14-18 30-34 58-8-20-18-34-30-46-12-12-28-20-36-32z"/><path class="ie-strata" d="M74 160c30 4 70 4 96-2M92 176c20 3 44 3 62-1"/><path class="ie-grass" d="M58 148c20-9 104-9 124 0-20 5-104 5-124 0z"/>
      <path class="ie-tower" d="M150 146v-26h9v26zM148 120l6.5-11 6.5 11z"/><rect class="ie-lamp" x="153" y="126" width="3" height="4" rx="1"/><path class="ie-tree" d="M80 146v-8"/><circle class="ie-tree-c" cx="80" cy="134" r="6"/><circle class="ie-tree-c" cx="88" cy="138" r="4.5"/></g>
    <path class="ie-fall" stroke="url(#ieFall)" d="M175 150c3 18 3 50 1 90"/><path class="ie-fall-s" d="M175 150c3 18 3 50 1 90"/>`;
  return `<div class="hero-art status${P ? ' painted' : ''}" aria-hidden="true">${sceneSvg(P)}
    <defs>
      <linearGradient id="ieSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ie-sky1"/><stop offset=".58" class="ie-sky2"/><stop offset="1" class="ie-sky3"/></linearGradient>
      <radialGradient id="ieMoon" cx=".38" cy=".34" r=".75"><stop offset="0" class="ie-moon1"/><stop offset="1" class="ie-moon2"/></radialGradient>
      <radialGradient id="ieHalo"><stop offset="0" class="ie-halo"/><stop offset="1" class="ie-halo0"/></radialGradient>
      <linearGradient id="ieFall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ie-fall1"/><stop offset="1" class="ie-fall0"/></linearGradient>
      <linearGradient id="ieRock" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ie-rock1"/><stop offset="1" class="ie-rock2"/></linearGradient>
    </defs>
    ${P ? paintSvg(P) : drawn}
    <g transform="translate(${cx} ${cy}) scale(${k.toFixed(3)} ${(flat * k).toFixed(3)})"><g class="ie-circle${W ? ' on' : ''}">
      <circle r="60" vector-effect="non-scaling-stroke"/><circle r="52" class="thin" vector-effect="non-scaling-stroke"/><g class="ie-runes"><circle r="56" class="runes"/></g>
      <path vector-effect="non-scaling-stroke" d="M0-46L39.8 23H-39.8ZM0 46L39.8-23H-39.8Z"/></g></g>
    <g class="ie-motes">${motes}</g>
    <g class="ie-crystals">${CRYSTALS.slice(0, Math.min(N + R, CRYSTALS.length)).map(crystal).join('')}</g>
    ${P ? '' : '<path class="ie-cloud" d="M-10 214q18-14 38-4 14-14 34-4 18-12 38 0 16-10 32 0 20-14 40-2 16-10 34 0 18-12 36-2 18-10 36 2 18-12 36-2 20-10 40 2V240H-10z"/>'}
  </svg>
  <div class="ie-win"><div class="ie-h"><b>Status</b><span>${esc(a ? a.name : '')}</span></div>
    <div class="ie-lv"><span>Lv.</span><b>${levelOf(allSessions().length)}</b><em>${role}</em></div>
    ${bar('hp', hp)}${bar('mp', mp)}
    <div class="ie-sk">${[['Summons', N + R, 'need you', 'hot'], ['Casting', W, 'working', 'on'], ['Resting', Q, 'idle', '']].map(([l, n, s, c]) => `<span class="${n ? c : ''}"><em>${l}</em><b>${pad2(n)}</b><small>${s}</small></span>`).join('')}</div></div></div>`;
}
const levelOf = chats => Math.min(999, Math.max(1, chats));

// High Fantasy: a citadel on a cliff under a great moon, a dragon crossing it, beacons on the peaks. A
// window lights for each chat at work; a beacon burns for each chat waiting on you (gold: it needs your
// OK), the castle's own braziers first.
function citadelArt({ N, R, W, Q }) {
  const P = paintFor(), sp = P ? P.spots : {};
  const WINDOWS = sp.windows || [[258, 120], [252, 104], [264, 104], [228, 124], [292, 128], [252, 136], [264, 136], [228, 142], [292, 146]];
  const BEACONS = sp.beacons || [[240, 141], [278, 141], [198, 116], [330, 114], [86, 104], [142, 113]];
  const [dx, dy, ds] = sp.dragon || [112, 38, 0.62];
  // On a painting its windows are painted dark, so only the lit ones are drawn.
  // A window is [x, y] (drawn) or a box [x, y, width, height] (on a painting): an arch either way.
  const arch = (x, y, w, h) => `M${x} ${y + h}V${(y + w / 2).toFixed(2)}a${w / 2} ${w / 2} 0 0 1 ${w} 0V${y + h}z`;
  const win = ([x, y, w, h], i) => (P && i >= W ? '' : `<path class="hf-win${i < W ? ' lit' : ''}" style="--d:${(i * 0.9).toFixed(1)}s" d="${w ? arch(x, y, w, h) : arch(x - 1.8, y, 3.6, 7)}"/>`);
  // A beacon is [x, y] or [x, rim y, size]; its flame stands on the bowl's rim.
  const beacon = ([x, y, k = 1], i) => `<g class="hf-beacon${i < N ? ' gold' : ''}" style="--d:${(i * 0.37).toFixed(2)}s" transform="translate(${x} ${y + (P ? 0 : -2)}) scale(${k})"><circle cy="-3" r="13" class="hf-bglow"/><path class="hf-flame" d="M0-8c3 3 3.6 5.6 1.6 8.2-.5-1.6-1.2-2.2-1.6-2.4-.4.2-1.1.8-1.6 2.4-2-2.6-1.4-5.2 1.6-8.2z"/>${P ? '' : '<path class="hf-brazier" d="M-3 0h6l-1.6 3h-2.8z"/>'}</g>`;
  const flies = sparks('hf-flies', 9, [36, 176, 200, 232]).map(([x, y, s, d]) => `<circle class="hf-fly" cx="${x}" cy="${y}" r="${(s * 0.9).toFixed(2)}" style="--d:${d}s"/>`).join('');
  const sky = `<rect width="400" height="240" fill="url(#hfSky)"/>
    <g class="hf-stars">${starsSvg('hf-sky', 34, [6, 4, 396, 110])}</g>
    <circle cx="150" cy="66" r="96" fill="url(#hfHalo)"/>
    <circle cx="150" cy="66" r="36" fill="url(#hfMoon)"/>
    <g class="hf-maria"><circle cx="140" cy="56" r="7"/><circle cx="160" cy="76" r="5"/><circle cx="156" cy="52" r="3"/><circle cx="136" cy="78" r="3.4"/></g>`;
  const land = `<path class="hf-mt farthest" d="M0 136L22 122 48 128 70 112 104 124 124 104 156 120 184 106 216 124 246 98 276 118 312 102 344 120 372 108 400 116V240H0z"/>
    <path class="hf-mt far" d="M0 150L30 130 52 140 86 106 112 130 142 115 170 136 198 118 232 140 262 112 298 134 330 116 362 138 400 124V240H0z"/>
    <path class="hf-snow" d="${[[86, 106], [142, 115], [198, 118], [262, 112], [330, 116]].map(([x, y]) => `M${x - 9} ${y + 8.6}L${x} ${y}L${x + 8.6} ${y + 7.6}L${x + 4.6} ${y + 6}L${x + 1.4} ${y + 9}L${x - 2.6} ${y + 6.2}Z`).join('')}"/>
    <path class="hf-mt mid" d="M0 182C34 164 66 172 98 160 128 150 158 172 188 164 200 162 206 168 212 172V240H0zM320 182C340 168 370 170 400 160V240H320z"/>
    <path class="hf-cliff" d="M196 240L204 198 212 180 220 168H304L312 178 318 198 326 240z"/>
    <path class="hf-crack" d="M232 178l-6 22 4 18M290 180l6 18-3 20M262 190l-2 30"/>
    <g class="hf-castle">
      <path d="M218 168v-22h4v-4h4v4h4v-4h4v4h4v-4h4v4h4v4h40v-4h4v4h4v-4h4v4h4v-4h4v4h2v22z"/>
      <path d="M220 168v-56h16v56zM216 112l12-20 12 20zM284 168v-52h16v52zM280 116l12-20 12 20zM246 168v-72h24v72zM242 96l16-30 16 30z"/>
      <path class="hf-roof" d="M216 112l12-20 12 20zM280 116l12-20 12 20zM242 96l16-30 16 30z"/>
      <path class="hf-gate" d="M253 168v-9a5 5 0 0 1 10 0v9z"/>
      <path class="hf-pole" d="M258 66V52"/><path class="hf-banner" d="M258 52.5l13 3.2-13 3.4z"/>
    </g>`;
  const dragon = `<g class="hf-dragon"><g transform="translate(${dx} ${dy}) scale(${ds})">
      <path class="far" d="M36 18L39 4 18 6Q22 10 24 12 27 11 29 14 32 13 34 17Z"/>
      <path d="M0 27C10 27 18 22 28 21 32 20 36 18 40 18L46 3 22 0Q26 6 28 9 31 7 33 11 36 9 38 14L44 17C50 16 54 12 60 10L62 5 64 10 72 11 76 14 68 16C62 17 58 20 54 22L52 26 49 23C44 25 38 25 32 24L30 28 28 24C20 26 10 29 0 27Z"/></g></g>`;
  return `<div class="hero-art citadel${P ? ' painted' : ''}" aria-hidden="true">${sceneSvg(P, 'xMidYMax')}
    <defs>
      <linearGradient id="hfSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hf-sky1"/><stop offset=".6" class="hf-sky2"/><stop offset="1" class="hf-sky3"/></linearGradient>
      <radialGradient id="hfHalo"><stop offset="0" class="hf-halo"/><stop offset=".5" class="hf-halo5"/><stop offset="1" class="hf-halo0"/></radialGradient>
      <radialGradient id="hfMoon" cx=".42" cy=".38" r=".7"><stop offset="0" class="hf-moon1"/><stop offset="1" class="hf-moon2"/></radialGradient>
      <linearGradient id="hfMist" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hf-mist0"/><stop offset="1" class="hf-mist1"/></linearGradient>
      <radialGradient id="hfGlow"><stop offset="0" class="hf-glow1"/><stop offset="1" class="hf-glow0"/></radialGradient>
      <radialGradient id="hfGlowG"><stop offset="0" class="hf-glowg1"/><stop offset="1" class="hf-glowg0"/></radialGradient>
      <linearGradient id="hfFlame" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hf-fl1"/><stop offset=".55" class="hf-fl2"/><stop offset="1" class="hf-fl3"/></linearGradient>
      <linearGradient id="hfFlameG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hf-flg1"/><stop offset=".55" class="hf-flg2"/><stop offset="1" class="hf-flg3"/></linearGradient>
    </defs>
    ${P ? paintSvg(P) + dragon : sky + dragon + land}
    <g class="hf-wins">${WINDOWS.map(win).join('')}</g>
    <g class="hf-beacons">${BEACONS.slice(0, Math.min(N + R, BEACONS.length)).map(beacon).join('')}</g>
    ${P ? '' : '<path class="hf-fall" d="M316 192c2 14 2 30 3 48"/><path class="hf-fall s" d="M316 192c2 14 2 30 3 48"/><rect y="186" width="400" height="54" fill="url(#hfMist)"/>'}
    <g class="hf-flies">${flies}</g>
  </svg>
  ${sceneRead(['Heralds', 'Quests', 'At rest'], { N, R, W, Q })}</div>`;
}

// Dungeon: a torchlit archway into the dark. A torch burns for each chat at work, eyes open in the
// dark for each chat waiting on you (gold: it needs your OK), and a chest sits ready for each one
// open and idle.
function delveArt({ N, R, W, Q }) {
  const P = paintFor(), sp = P ? P.spots : {};
  const TORCHES = sp.torches || [[116, 122, 1], [284, 122, 1], [176, 156, 0.6], [224, 156, 0.6]];
  const EYES = sp.eyes || [[188, 186], [212, 170], [200, 200], [222, 192], [180, 166], [206, 150]];
  const CHESTS = sp.chests || [[100, 218, 1], [124, 224, 0.8]];
  // On a painting the torches are painted (unlit), so only the fire is drawn, where each one's tip is.
  const torch = ([x, y, s], i) => {
    const lit = i < W;
    if (P && !lit) return '';
    return `<g class="dg-torch${lit ? ' lit' : ''}" transform="translate(${x} ${y}) scale(${s})" style="--d:${(i * 0.31).toFixed(2)}s">
      ${lit ? '<circle class="dg-pool" r="58" cy="-22"/>' : ''}${P ? '' : '<path class="dg-sconce" d="M-6 6h12l-3 6h-6zM-1.5 6v-4"/><path class="dg-stick" d="M-2.4-14h4.8l-1 20h-2.8z"/>'}
      ${lit ? `<path class="dg-flame" d="M0-36C7-27 8-20 3.5-15 2-13.5-2-13.5-3.5-15-8-20-7-27 0-36z"/><path class="dg-core" d="M0-27c3 4 3.4 7 1.4 9.4-.8.8-2 .8-2.8 0-2-2.4-1.6-5.4 1.4-9.4z"/>${[0, 1, 2].map(j => `<circle class="dg-ember" cx="${j * 3 - 3}" cy="-34" r="${(0.9 + j * 0.25).toFixed(2)}" style="--d:${(i * 0.4 + j * 0.6).toFixed(2)}s"/>`).join('')}` : ''}</g>`;
  };
  const eyes = ([x, y], i) => `<g class="dg-eyes${i < N ? ' gold' : ''}" style="--d:${(i * 1.3).toFixed(1)}s"><ellipse cx="${x - 3.6}" cy="${y}" rx="2.2" ry="1.3"/><ellipse cx="${x + 3.6}" cy="${y}" rx="2.2" ry="1.3"/></g>`;
  const chest = ([x, y, k]) => `<g class="dg-chest" transform="translate(${x} ${y}) scale(${k})"><path class="dg-wood" d="M-14 0h28v-12h-28zM-14-12c0-8 28-8 28 0z"/><path class="dg-band" d="M-14-12h28M-8-17v17M8-17v17"/><rect class="dg-lock" x="-2.2" y="-14" width="4.4" height="5" rx="1"/><path class="dg-glint" d="M10-19l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1z"/></g>`;
  const back = `<rect width="400" height="240" fill="url(#dgBrick)"/>
    <path class="dg-chain" d="M40 0v58M360 0v46"/>
    <path fill="url(#dgDeep)" d="M146 240V122a54 54 0 0 1 108 0v118z"/>
    <path class="dg-inner" d="M164 240v-108a36 36 0 0 1 72 0v108M178 240v-96a22 22 0 0 1 44 0v96"/>
    <path class="dg-floorline" d="M146 240l38-58M254 240l-38-58M150 222h100M160 206h80"/>`;
  const front = `<path class="dg-arch" d="M140 122a60 60 0 0 1 120 0"/><path class="dg-jamb" d="M140 122v118M260 122v118"/>
    <path class="dg-key" d="M193 56h14l-2 14h-10z"/>
    <rect y="226" width="400" height="14" class="dg-floor"/>`;
  return `<div class="hero-art delve${P ? ' painted' : ''}" aria-hidden="true">${sceneSvg(P, 'xMidYMax')}
    <defs>
      <pattern id="dgBrick" width="36" height="18" patternUnits="userSpaceOnUse"><rect width="36" height="18" class="dg-mortar"/><rect x="1" y="1" width="34" height="7.6" rx="1.2" class="dg-brick"/><rect x="-17" y="10" width="34" height="7.6" rx="1.2" class="dg-brick b"/><rect x="19" y="10" width="34" height="7.6" rx="1.2" class="dg-brick c"/></pattern>
      <radialGradient id="dgDeep" cx=".5" cy=".62" r=".6"><stop offset="0" class="dg-deep0"/><stop offset="1" class="dg-deep1"/></radialGradient>
      <radialGradient id="dgPool"><stop offset="0" class="dg-pool1"/><stop offset="1" class="dg-pool0"/></radialGradient>
      <radialGradient id="dgVig" cx=".5" cy=".55" r=".75"><stop offset=".45" class="dg-vig0"/><stop offset="1" class="dg-vig1"/></radialGradient>
      <linearGradient id="dgFlame" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="dg-f1"/><stop offset="1" class="dg-f2"/></linearGradient>
    </defs>
    ${P ? paintSvg(P) : back}
    <g class="dg-eyes-all">${EYES.slice(0, Math.min(N + R, EYES.length)).map(eyes).join('')}</g>
    ${P ? '' : front}
    ${TORCHES.map(torch).join('')}
    ${CHESTS.slice(0, Math.min(Q, CHESTS.length)).map(chest).join('')}
    ${P ? '' : '<rect width="400" height="240" fill="url(#dgVig)"/>'}
  </svg>
  ${sceneRead(['Stirring', 'Torches', 'Camped'], { N, R, W, Q })}</div>`;
}

function guardHtml() {
  const a = current(); if (!a) return '';
  const locked = !!(a.pinnedOrg || a.expectEmail);
  let out = '';
  const signBtn = a.expectEmail ? `<button class="btn prime" data-act="signin-direct" data-acct="${esc(a.id)}">Sign in as ${esc(a.expectEmail)}</button>` : `<button class="btn prime" data-act="signin" data-acct="${esc(a.id)}">Sign in</button>`;
  if (locked && !a.lock.ok) out += `<div class="guard" role="alert"><p><b>${esc(a.name)} is blocked.</b> ${esc(a.lockMessage)} Chats won’t open with it until then.</p>${signBtn}</div>`;
  else if (!a.signedIn) out += `<div class="guard"><p><b>${esc(a.name)} isn’t signed in.</b> If the sign-in page asks which organization to use, choose the one whose plan this account should use, then lock the account to it.</p>${signBtn}</div>`;
  return out;
}

function awaitCard(x) {
  const st = ownStatus(x), k = keyOf(x);
  const waiting = x.pending || [], p = waiting[0];
  // What it asks, as the one decision control (ui/decision.js): the first request waiting, answered for exactly
  // that request, with how many more wait behind it.
  const app = x.source === 'app' && !!x.key;
  const d = (st === 'approve' || st === 'question') && p && p.requestId ? Decision.shape(p, { provider: x.provider || 'claude', key: app ? x.key : '' }) : null;
  const dec = d ? Decision.parts(d, { density: 'hub', more: waiting.length - 1, answerable: app }) : null;
  const label = d ? (d.question ? 'Has a question' : 'Needs your OK') : { approve: 'Needs your OK', question: 'Has a question', 'terminal-wait': 'Waiting in its terminal', reply: asked(x) ? 'Your turn · asked you something' : x.ok === false ? 'Your turn · stopped early' : 'Your turn' }[st];
  const since = st === 'reply' ? `<span class="o-time" data-ago="${x.finishedAt}"></span>` : `<span class="o-time">waiting <span data-since="${x.lastEventAt || Date.now()}"></span></span>`;
  let body = '';
  if (dec) body = dec.body + dec.note;
  else if (st === 'approve') body = `<p class="o-ask">${esc(wantsTo(p))}${p && (p.detail || p.summary) ? `:</p><p class="o-cmd"><code>${esc(p.detail || p.summary)}</code></p>` : '.</p>'}`;
  else if (st === 'question') body = `<p class="o-ask">${esc(Decision.who(x.provider))} asked a question with choices. Open the chat to answer it.</p>`;
  else if (st === 'terminal-wait') body = `<p class="o-ask">It looks like it’s waiting for you in its terminal${x.tool ? ` (${esc(x.tool)}${x.detail ? `: <code>${esc(x.detail)}</code>` : ''})` : ''}. Switch to that window to answer.</p>`;
  else {
    const said = plainMd(lastLine(x.lastText));
    body = said ? `<blockquote class="o-quote">${esc(said.length > 320 ? `${said.slice(0, 319)}…` : said)}</blockquote>` : '<p class="o-ask">Claude finished its turn.</p>';
  }
  let acts = '';
  if (dec && dec.acts) acts = `${dec.acts}<span class="spacer"></span><button class="btn quiet sm" data-a="open">Open chat</button>`;
  else if (st === 'question' || (dec && dec.complex)) acts = '<button class="btn gilt sm" data-a="open">Answer it</button>';
  else if (st === 'approve') acts = '<button class="btn sm" data-a="open">Open chat</button>';
  else if (st === 'terminal-wait') acts = '<button class="btn sm" data-a="open">Watch it here</button>';
  else if (x.source === 'app') {
    acts = `<form class="qr" data-a="reply"><textarea rows="1" placeholder="Reply to Claude…" aria-label="Reply to ${esc(x.title || 'this chat')}" data-qr="1"></textarea><button class="btn prime sm" type="submit">Send</button></form>
      <div class="qr-row"><button class="btn quiet sm" data-a="open">Open chat</button><button class="btn quiet sm" data-a="seen" title="Move it out of “Awaiting you”">${ICON.check} Mark as read</button></div>`;
  } else {
    acts = `<button class="btn sm" data-a="open">Read it here</button>${x.source === 'elsewhere' ? '<button class="btn quiet sm" data-a="resume">Continue it here</button>' : ''}<span class="spacer"></span><button class="btn quiet sm" data-a="seen">${ICON.check} Mark as read</button>`;
  }
  return `<article class="omen summons ${NEEDS.has(st) ? 'needs' : 'reply'}"${dec ? ` ${dec.attrs}` : ''}><div class="omen-in">
    <header class="o-top"><span class="${NEEDS.has(st) ? 'gilt-dot' : 'reply-dot'}" aria-hidden="true"></span>${esc(label)}${since}</header>
    <h3 class="o-title"><button data-a="open">${esc(x.title || 'New chat')}</button></h3>
    <p class="o-where">${crestHtml(projectOf(x), 18, 'o-crest')}${whereOf(x)}</p>
    ${body}
    <footer class="o-foot ${x.source === 'app' && st === 'reply' ? 'stack' : ''}">${acts}</footer>
  </div></article>`;
}

function workCard(x) {
  const st = statusOf(x);
  // At work because its partner is: the card tells what the partner is doing.
  const w = x.partner && ownStatus(x) !== 'working' && ownStatus(x.partner) === 'working' ? x.partner : x;
  const who = w !== x ? `${PROV_NAME[w.provider || 'claude']}: ` : '';
  const behind = !WORKING.has(w.phase) && w.background && w.background.length ? w.background : null;
  const between = x.keep && !WORKING.has(w.phase) && !behind;   // being kept at it, and between check-ins
  const label = who + (between ? `Keeps working until ${keepClock(x.keep.until)}` : behind ? 'Working in the background' : w.phase === 'starting' ? 'Starting' : w.phase === 'thinking' ? 'Thinking' : w.phase === 'writing' ? 'Writing' : w.source === 'terminal' ? 'Working in a terminal' : 'Working');
  const since = between ? w.finishedAt : behind ? w.backgroundSince || w.finishedAt : w.turnStartedAt || w.lastEventAt;
  const step = behind ? `<div class="o-step"><span class="v">Running</span><code>${esc(behind.join(' · '))}</code></div>`
    : w.phase === 'tool' && (w.tool || w.detail) ? `<div class="o-step"><span class="v">${esc(VERB_NOW[w.tool] || 'Using')}</span><code>${esc(w.detail || w.tool || '')}</code></div>` : '';
  const said = plainMd(lastLine(w.lastText));
  const line = said ? `<p class="o-line">${esc(said)}</p>` : w.lastPrompt ? `<p class="o-line dim">You asked: ${esc(w.lastPrompt)}</p>` : '';
  return `<article class="omen ${st === 'working' ? 'working' : st}"><div class="omen-in">
    <header class="o-top"><span class="${x.source === 'app' ? 'ember-dot' : 'violet-dot'}" aria-hidden="true"></span>${esc(label)}<span class="o-time" data-since="${since || ''}"></span></header>
    <h3 class="o-title"><button data-a="open">${esc(x.title || 'New chat')}</button></h3>
    <p class="o-where">${crestHtml(projectOf(x), 18, 'o-crest')}${whereOf(x)}</p>
    ${step}${line}
    <footer class="o-foot">${sparkSvg(x.spark)}<button class="btn quiet sm" data-a="open">${x.source === 'app' ? 'Open' : 'Watch'}</button></footer>
  </div></article>`;
}

function quietChip(x) {
  const st = statusOf(x);
  return `<button class="qchip" data-a="open" title="${esc(x.title || '')}"><span class="${st === 'ended' ? 'ash-dot' : x.source === 'app' ? 'ready-dot' : 'violet-dot'}" aria-hidden="true"></span><span class="qc-t">${esc(x.title || 'New chat')}</span><span class="qc-s">${st === 'ended' ? 'stopped' : x.source === 'terminal' ? 'terminal' : x.source === 'elsewhere' ? 'other app' : 'ready'}</span></button>`;
}

function headroomPick() {
  const a = current(); if (!a) return null;
  const room = acct => { const b = binding(usageOf(acct.id)); return b ? b.left : null; };
  const mine = room(a);
  let best = null;
  for (const o of S.accounts) {
    if (o.id === a.id || !canLaunch(o)) continue;
    const r = room(o); if (r === null) continue;
    if (!best || r > best.r) best = { a: o, r };
  }
  if (!best || mine === null) return null;
  return mine < 40 && best.r - mine >= 25 ? best : null;
}

// "Someone's Organization" is how a personal plan is named; call it that.
const orgLabel = a => (a.orgName ? (/['’]s Organi[sz]ation$/i.test(a.orgName) ? 'Personal' : a.orgName) : '');
function dialCard(a) {
  const u = usageOf(a.id);
  const cur = a.id === S.acct;
  const locked = !!(a.pinnedOrg || a.expectEmail);
  const blocked = locked && !a.lock.ok;
  return dialShell(a, u, cur, blocked, locked, usageDetail(u, a.signedIn, 'Sign in to see this account’s usage and reset times.', a.id));
}
const fmtCredits = v => { const n = Number(v); return v === null || v === undefined || v === '' ? 'on' : isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(v); };
// id: whose usage it is, so its numbers roll and its bars move when they change (ui/numbers.js).
function usageDetail(u, signedIn, signedOutText, id) {
  const d = u && u.data && u.data.available ? u.data : null;
  const win = (name, w, k) => {
    if (!w) return '';
    const l = leftOf(w), used = Math.min(100, Math.max(0, w.used));
    return `<li><span class="w-n">${name}</span><span class="w-v ${hot(l) ? 'hot' : ''}">${id ? Roll.num(`${id}:${k}`, l) : l}% left</span>
      <span class="w-bar"><i ${id ? Roll.attrs('width', `${id}:${k}:used`, used, hot(l) ? 'hot' : '') : `class="${hot(l) ? 'hot' : ''}"`} style="width:${used}%"></i></span>
      <span class="w-r">${Math.round(w.used)}% used${w.resetsAt ? ` · resets <b>${esc(when(w.resetsAt))}</b>, <span data-until="${Date.parse(w.resetsAt)}">in ${esc(dur(Date.parse(w.resetsAt) - Date.now()))}</span>` : ''}</span></li>`;
  };
  let detail = '';
  if (d) {
    // A model with a weekly limit of its own (Fable, say) gets a row like the week's, with its bar and reset.
    const own = d.models.filter(m => m.used !== null);
    detail = `<ul class="win">${win('Five-hour window', d.fiveHour, '5h')}${win('This week', d.week, 'wk')}${own.map(m => win(`${esc(m.name)} this week`, m, `m:${m.name}`)).join('')}</ul>`;
    const chips = [];
    if (d.extra) chips.push(`<span class="model" title="Extra usage beyond your plan">${d.extra.credits !== undefined && d.extra.used === null ? `Credits <b>${esc(d.extra.unlimited ? 'unlimited' : fmtCredits(d.extra.credits))}</b>` : `Extra usage <b>${d.extra.used !== null ? `${Math.round(d.extra.used)}% of monthly cap` : 'on'}</b>`}</span>`);
    if (chips.length) detail += `<div class="models">${chips.join('')}</div>`;
    const pf = paceOf(d.fiveHour, SPAN.fiveHour), pw = paceOf(d.week, SPAN.week);
    const runs = [pf && pf.runsOut ? ['five-hour window', pf] : null, pw && pw.runsOut ? ['week', pw] : null].filter(Boolean).sort((x, y) => x[1].runsOut - y[1].runsOut)[0];
    if (runs) detail += `<p class="pace"><span class="glyph" aria-hidden="true">✦</span><span>At this pace the ${runs[0]} runs out around <b>${esc(when(new Date(runs[1].runsOut).toISOString()))}</b>, ${esc(dur(runs[1].early))} before it resets.</span></p>`;
    else if (pf && pf.projected !== undefined) detail += `<p class="pace calm"><span class="glyph" aria-hidden="true">✧</span><span>On pace: about ${pf.projected}% of this five-hour window used by the time it resets.</span></p>`;
  } else if (!signedIn) detail = `<p class="dc-msg">${esc(signedOutText)}</p>`;
  else if (u && u.data && !u.data.available) detail = `<p class="dc-msg">This sign-in doesn’t have plan limits to show (for example, an API key).</p>`;
  else if (u && u.error) detail = `<p class="dc-msg">${esc(u.error)}</p>`;
  else detail = `<p class="dc-msg">Checking usage…</p>`;
  return detail;
}
function dialShell(a, u, cur, blocked, locked, detail) {
  const acts = [];
  if (!cur) acts.push(`<button class="btn ${canLaunch(a) ? 'prime' : ''} sm" data-act="use" data-acct="${esc(a.id)}">Work as ${esc(a.name)}</button>`);
  acts.push(`<button class="btn sm ${a.signedIn ? '' : 'prime'}" data-act="${a.expectEmail && !a.lock.ok ? 'signin-direct' : 'signin'}" data-acct="${esc(a.id)}">${a.signedIn ? 'Switch sign-in' : 'Sign in'}</button>`);
  if (a.signedIn && a.lock.ok && !a.pinnedOrg) acts.push(`<button class="btn sm" data-act="lock" data-acct="${esc(a.id)}" title="Only open chats while it’s signed in to ${esc(orgLabel(a) || 'this plan')}">Lock to this plan</button>`);
  acts.push(`<button class="btn quiet sm" data-act="web" data-acct="${esc(a.id)}" title="Regular Claude chats for this account, in their own window">claude.ai</button>`);
  acts.push(`<span class="spacer"></span><button class="icon" data-act="acct-more" data-acct="${esc(a.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${esc(a.name)}">${ICON.more}</button>`);

  const plan = a.signedIn && a.plan ? `<span class="tag ${a.kind === 'team' ? 'ghost' : ''}">${esc(a.plan)}</span>` : '';
  const org = a.signedIn && orgLabel(a) ? `<span class="eyebrow">${esc(orgLabel(a))}</span>` : '';
  const lockTitle = locked ? `Locked to ${[a.expectEmail, a.pinnedOrg && a.pinnedOrg.name].filter(Boolean).join(', ')}` : '';
  const checked = [u && u.at ? `Usage checked ${agoL(u.at)}` : '', a.verified ? `sign-in confirmed ${agoL(a.verifiedAt)}` : a.verifyError ? 'couldn’t confirm the sign-in' : ''].filter(Boolean).join(' · ');
  return `<article class="dial-card ${cur ? 'current' : ''} ${blocked ? 'blocked' : ''}" data-acct-card="${esc(a.id)}" style="--ring:${ringOf(a)}">
    <div class="dial-wrap">${dialSvg(u, a.id)}<div class="legend"><span><i class="l5"></i>5 hours</span><span><i class="lw"></i>week</span><span><i class="ln"></i>time passed</span></div></div>
    <div class="dc-body">
      <div class="dc-k">${plan}${org}</div>
      <h3 class="dc-name">${esc(a.name)}${locked ? `<span class="lock ${blocked ? 'bad' : ''}" title="${esc(lockTitle)}">${ICON.lock}<span class="sr">${esc(lockTitle)}</span></span>` : ''}</h3>
      <p class="dc-who">${a.signedIn ? esc(a.email || 'Signed in') : 'Not signed in'}${blocked ? ` · <span style="color:var(--ember)">${esc(a.lockMessage || 'blocked')}</span>` : ''}${!a.shared ? ' · some data isn’t shared yet (see Setup)' : ''}</p>
      ${detail}
      ${usedBy(a.id)}
      ${checked ? `<p class="dc-checked">${esc(checked)}</p>` : ''}
      <div class="dc-act">${acts.join('')}</div>
    </div>
  </article>`;
}

// Accounts, compact: each one's windows at a glance, with everything else (its dial, sign-in, what used
// it) a click away on the same card.
// key: the account and window, so the number rolls and the bar moves when it changes (ui/numbers.js).
function acctWin(label, long, w, key) {
  if (!w) return '';
  const l = leftOf(w), reset = w.resetsAt ? `resets ${when(w.resetsAt)}` : '', fill = Math.max(0, Math.min(100, l));
  return `<div class="aw ${hot(l) ? 'hot' : ''}"><div class="aw-top"><span class="aw-n">${esc(label)}</span><span class="aw-v">${key ? Roll.num(key, l) : l}% left</span></div><div class="aw-bar" role="img" aria-label="${esc(long)}: ${l}% left${reset ? `, ${esc(reset)}` : ''}"><i${key ? Roll.attrs('width', `${key}:left`, fill) : ''} style="width:${fill}%"></i></div>${reset ? `<div class="aw-r">${esc(reset)}</div>` : ''}</div>`;
}
function acctWins(id, none) {
  const u = usageOf(id), d = u && u.data && u.data.available ? u.data : null;
  if (d && (d.fiveHour || d.week)) return `<div class="aw-wins">${acctWin('5 hours', 'Five-hour window', d.fiveHour, `${id}:5h`)}${acctWin('This week', 'This week', d.week, `${id}:wk`)}</div>`;
  return `<p class="aw-none">${esc(none || (u && u.error) || (u && u.data && !u.data.available ? 'No plan limits to show (an API key, say).' : 'Checking usage…'))}</p>`;
}
function acctCard({ key, id, name, sub, on, tag = '', blocked, action = '', body, more, cardAttr = '' }) {
  const open = S.acctOpen.has(key), panel = `acd-${hash(key)}`;
  return `<article class="acct${on ? ' current' : ''}${blocked ? ' blocked' : ''}" ${cardAttr} style="--ring:${ringById(id)}">
    <div class="ac-head">
      <span class="ac-dial" aria-hidden="true">${miniDial(id, 36)}</span>
      <div class="ac-name"><h3>${esc(name)}${tag}</h3><p title="${esc(sub)}">${esc(sub)}</p></div>
      <div class="ac-do">${action}<button type="button" class="icon ac-more" data-acct-open="${esc(key)}" aria-expanded="${open}" aria-controls="${panel}" aria-label="${open ? 'Hide' : 'Show'} the details for ${esc(name)}" title="${open ? 'Hide the details' : 'Details: the dial, sign-in and what used it'}">${ICON.caret}</button></div>
    </div>
    ${body}
    <div class="ac-detail" id="${panel}" ${open ? '' : 'hidden'}>${open ? more() : ''}</div>
  </article>`;
}
function claudeAcct(a) {
  const u = usageOf(a.id), on = a.id === S.acct, locked = !!(a.pinnedOrg || a.expectEmail), blocked = locked && !a.lock.ok;
  const sub = !a.signedIn ? 'Not signed in' : blocked ? (a.lockMessage || 'Blocked') : [a.plan, a.email].filter(Boolean).join(' · ') || 'Signed in';
  const action = !a.signedIn || blocked ? `<button class="btn sm prime" data-act="${a.expectEmail && !a.lock.ok ? 'signin-direct' : 'signin'}" data-acct="${esc(a.id)}">Sign in</button>` : on ? '' : `<button class="btn sm" data-act="use" data-acct="${esc(a.id)}" aria-label="Work as ${esc(a.name)}" title="New chats open as ${esc(a.name)}">Use this</button>`;
  return acctCard({ key: a.id, id: a.id, name: a.name, sub, on, blocked, action, tag: on ? `<span class="tag">${esc(voice('Working as'))}</span>` : '', cardAttr: `data-acct-card="${esc(a.id)}"`, body: acctWins(a.id, a.signedIn ? null : 'Sign in to see its usage and reset times.'), more: () => dialCard(a) });
}
// What a second Codex account couldn't share with the main one, by name; the details are in its title.
function codexLinkTrouble(c) {
  const errs = (c.links && c.links.errors) || [];
  if (!errs.length) return '';
  const names = [...new Set(errs.map(e => String(e).split(':')[0]))].slice(0, 4).join(', ');
  return `<ul class="aw-out"><li title="${esc(errs.join('\n'))}">Not shared with your main Codex: ${esc(names)}${errs.length > 4 ? ' and more' : ''}</li></ul>`;
}
function codexAcctCard(c) {
  const ollama = c.kind === 'ollama', on = codexAccts().length > 1 && S.codex && S.codex.id === c.id, da = `data-acct="${esc(c.id)}"`;
  const sub = c.installed === false ? 'Not installed' : !c.signedIn ? 'Not signed in' : [c.plan, c.email].filter(Boolean).join(' · ') || 'Signed in';
  const action = c.installed === false ? '<button class="btn sm prime" data-act="codex-install">Install Codex</button>'
    : !c.signedIn ? `<button class="btn sm prime" data-act="${ollama ? 'codex-check' : 'codex-signin'}" ${da}>${ollama ? 'Check again' : 'Sign in with ChatGPT'}</button>`
    : `<button class="btn sm" data-act="codex-new" ${da} aria-haspopup="menu" aria-expanded="false">New ${ollama ? 'Ollama' : 'Codex'} chat</button>`;
  return acctCard({ key: `cx:${c.id}`, id: c.id, name: c.name || 'Codex', sub, on, action, tag: on ? '<span class="tag gold">new Codex chats</span>' : '', body: `${acctWins(c.id, ollama ? 'Through Ollama, on this computer.' : c.signedIn ? null : 'Sign in to see its usage and reset times.')}${codexLinkTrouble(c)}`, more: () => codexCard(c) });
}
function cursorAccountCard(a) {
  const sub = a.email || (a.signedIn ? 'Signed in' : 'Sign in to Cursor');
  const action = '<button type="button" class="btn sm" data-act="cursor-setup">Cursor settings</button>';
  const body = '<p class="aw-none"><a href="https://cursor.com/dashboard" target="_blank" rel="noopener noreferrer">View usage in Cursor</a></p>';
  return acctCard({ key: a.id, id: a.id, name: a.name, sub, action, body, more: () => `<p>${esc(a.error || a.version || sub)}</p>` });
}
function geminiAcct() {
  const L = geminiLimits(), ready = geminiReady(), d = ready ? geminiUsage() : null;
  const out = L.length ? `<ul class="aw-out">${L.map(l => `<li>${esc(geminiOut(l))}</li>`).join('')}</ul>` : '';
  // Its plan's 5-hour and weekly windows, like Claude's and Codex's; an older Antigravity CLI can't say.
  const body = !ready ? '<p class="aw-none">Finish setting it up in Setup.</p>'
    : d ? `${acctWins('gemini')}${out}`
    : S.gemini.usage ? `${acctWins('gemini', 'Checking how much is left…')}${out}`
    : out || '<p class="aw-none">No model has run out of quota.</p>';
  const action = ready ? '' : '<button class="btn sm prime" data-act="gemini-setup">Set it up</button>';
  const groups = d && Array.isArray(d.groups) ? d.groups : [];
  const main = groups.find(g => g.name === d.main) || groups[0];
  const others = groups.filter(g => g !== main && (g.fiveHour || g.week));
  const about = d
    ? `<p class="dc-msg">${main && main.models ? `${esc(main.models)} share these limits.` : ''} Antigravity counts each reply by what its tokens cost, so shorter jobs and lighter models make it last longer. The weekly limit is your plan’s; the 5-hour one evens out demand.</p>${others.map(g => `<p class="dc-msg"><b>${esc(g.name.replace(/ models$/i, ''))} in Antigravity</b>${g.models ? ` (${esc(g.models)})` : ''} have their own:</p><div class="aw-wins">${acctWin('5 hours', `${g.name}, five-hour window`, g.fiveHour)}${acctWin('This week', `${g.name}, this week`, g.week)}</div>`).join('')}`
    : S.gemini.usage ? '<p class="dc-msg">Checking how much of your plan is left…</p>'
    : '<p class="dc-msg">This Antigravity CLI can’t say how much of your plan is left, only when a model runs out and when it’s back. Update it (Setup → Update Gemini) to see your 5-hour and weekly limits here.</p>';
  return acctCard({ key: 'gemini', id: 'gemini', name: 'Gemini', sub: geminiStatus(), action, body, more: () => `${about}<div class="dc-act">${d ? '<button class="btn sm" data-act="gemini-usage">Check usage</button>' : ''}<button class="btn sm" data-act="gemini-check">Check the sign-in</button><button class="btn quiet sm" data-act="gemini-setup">Gemini in Setup</button></div>` });
}
// What used this account's last five hours, chat by chat (counted while the app runs).
function usedBy(id) {
  const list = ((S.spent || {})[id] || []).filter(x => x.five > 0);
  const total = list.reduce((n, x) => n + x.five, 0);
  if (!total) return '';
  const name = x => x.title || (findSession(x.sessionId)[0] || {}).title || 'A chat';
  return `<p class="dc-used"><span>Used most, last 5 hours</span>${list.slice(0, 3).map(x => `<button type="button" class="linkish" data-navchat="${esc(x.sessionId || '')}" title="${esc(name(x))}">${esc(name(x))}</button> <b>${Math.round((x.five / total) * 100)}%</b>`).join(' · ')}</p>`;
}
// Codex, shown beside the Claude accounts.
function codexCard(c = S.codex) {
  const u = usageOf(c.id);
  const ollama = c.kind === 'ollama', many = codexAccts().length > 1, on = many && S.codex && S.codex.id === c.id;
  const da = `data-acct="${esc(c.id)}"`;
  let detail, acts = [];
  if (c.installed === false) {
    detail = '<p class="dc-msg">Codex is OpenAI’s coding agent. Install it to work on these folders with your ChatGPT plan too, with pictures shown as Codex makes them.</p>';
    acts.push('<button class="btn prime sm" data-act="codex-install">Install Codex</button>');
  } else if (ollama && !c.signedIn) {
    detail = `<p class="dc-msg">${esc(c.error || 'Codex runs through the Ollama app on this computer, with cloud models from your ollama.com account.')}</p>`;
    acts.push(`<button class="btn prime sm" data-act="codex-check" ${da}>Check again</button>`);
    acts.push(`<button class="btn quiet sm" data-act="codex-signin" ${da}>ollama signin</button>`);
  } else if (!c.signedIn) {
    detail = c.signingIn ? '<p class="dc-msg">Finish signing in to ChatGPT (on OpenAI’s site) in your browser. This card updates by itself when you’re done.</p>'
      : `<p class="dc-msg">${c.error ? esc(c.error) : 'Codex uses your ChatGPT account (OpenAI), separate from your Claude accounts. Sign in to use its plan here.'}</p>`;
    acts.push(`<button class="btn prime sm" data-act="codex-signin" ${da}>${c.signingIn ? 'Open the sign-in page again' : 'Sign in with ChatGPT'}</button>`);
  } else if (ollama) {
    const models = (c.cloudModels || []).slice(0, 6);
    detail = `${c.error ? `<p class="dc-msg">${esc(c.error)}</p>` : ''}<p class="dc-msg">${models.length ? `Cloud models: ${models.map(m => `<code>${esc(m)}</code>`).join(' ')}` : 'No cloud models pulled yet. Pick one in the model picker, or run <code>ollama pull &lt;model&gt;:cloud</code>.'}</p><p class="dc-msg"><small>ollama.com shows its own usage limits; there’s no way to read them here.</small></p>`;
    acts.push(`<button class="btn prime sm" data-act="codex-new" ${da} aria-haspopup="menu" aria-expanded="false">New Ollama chat</button>`);
    acts.push(`<button class="btn quiet sm" data-act="web" ${da} title="Your ollama.com usage and settings">ollama.com</button>`);
  } else {
    detail = usageDetail(u, true, '', c.id);
    acts.push(`<button class="btn prime sm" data-act="codex-new" ${da} aria-haspopup="menu" aria-expanded="false">New Codex chat</button>`);
    acts.push(`<button class="btn quiet sm" data-act="usage" ${da} ${u && u.checking ? 'disabled' : ''}>${u && u.checking ? 'Checking…' : 'Check usage'}</button>`);
    acts.push(`<button class="btn quiet sm" data-act="web" ${da} title="Regular ChatGPT, in its own window">chatgpt.com</button>`);
  }
  acts.push(`<span class="spacer"></span><button class="icon" data-act="codex-more" ${da} aria-haspopup="menu" aria-expanded="false" aria-label="More for ${esc(c.name)}">` + ICON.more + '</button>');
  const checked = [u && u.at ? `Usage checked ${agoL(u.at)}` : '', c.checkedAt ? `sign-in checked ${agoL(c.checkedAt)}` : ''].filter(Boolean).join(' · ');
  return `<article class="dial-card codex-card${on ? ' on' : ''}" style="--ring:${codexRing(c.id)}">
    <div class="dial-wrap">${dialSvg(c.signedIn && !ollama ? u : null, c.id)}<div class="legend"><span><i class="l5"></i>5 hours</span><span><i class="lw"></i>week</span><span><i class="ln"></i>time passed</span></div></div>
    <div class="dc-body">
      <div class="dc-k">${c.plan ? `<span class="tag codex">${esc(c.plan)}</span>` : ''}${on ? '<span class="tag gold">new Codex chats</span>' : ''}<span class="eyebrow">${ollama ? 'Ollama · through Codex' : 'OpenAI'}</span></div>
      <h3 class="dc-name">${esc(c.name || 'Codex')}</h3>
      <p class="dc-who">${c.signedIn ? esc(c.email || 'Signed in') : c.installed === false ? 'Not installed' : 'Not signed in'}</p>
      ${detail}
      ${usedBy(c.id)}
      ${checked ? `<p class="dc-checked">${esc(checked)}</p>` : ''}
      <div class="dc-act">${acts.join('')}</div>
    </div>
  </article>`;
}
// Signing Codex in to ChatGPT, in a small window that shows exactly where the sign-in happens.
async function codexSignIn(method = 'browser') {
  if (!$('cxdlg')) {
    document.body.insertAdjacentHTML('beforeend', '<dialog id="cxdlg" class="cxdlg" aria-labelledby="cxTitle"><div id="cxBody"></div></dialog>');
    $('cxdlg').addEventListener('click', wrap(async e => {
      const b = e.target.closest('[data-cx]');
      if (!b) { if (e.target === $('cxdlg')) $('cxdlg').close(); return; }
      if (b.dataset.cx === 'close') return $('cxdlg').close();
      if (b.dataset.cx === 'copy') { copyText(b.dataset.text, null).then(ok => { if (ok) { b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = b.dataset.label; }, 1500); } }); return; }
      if (b.dataset.cx === 'code') return codexSignIn('code');
      if (b.dataset.cx === 'browser') return codexSignIn('browser');
    }));
    $('cxdlg').addEventListener('close', () => { if (S.codex && S.codex.signingIn && !S.codex.signedIn) api('/api/codex/login-cancel', { account: S.codex.id }).catch(() => {}); });
  }
  const who = esc((S.codex && S.codex.name) || 'Codex');
  $('cxBody').innerHTML = `<h3 id="cxTitle">Sign in to ${who}</h3><p class="loading">Asking Codex for the ChatGPT sign-in page…</p>`;
  if (!$('cxdlg').open) $('cxdlg').showModal();
  let r;
  try { r = await api('/api/codex/login', { method, account: S.codex && S.codex.id }); }
  catch (err) { $('cxBody').innerHTML = `<h3 id="cxTitle">Sign in to ${who}</h3><p class="cx-err">${esc(err.message)}</p><div class="d-row"><button class="btn" data-cx="close">Close</button></div>`; return; }
  if (r.ollama) { $('cxBody').innerHTML = `<h3 id="cxTitle">Sign in to Ollama</h3><p>Finish <code>ollama signin</code> in the ${esc(r.how || 'terminal')} that just opened, then click <b>Check again</b> on the ${who} card.</p><div class="d-row"><button class="btn" data-cx="close">Close</button></div>`; return; }
  S.codexAuthUrl = r.authUrl || r.verificationUrl;
  const head = `<h3 id="cxTitle">Sign in to ${who}</h3><p>Codex uses your <b>ChatGPT</b> account, not Claude. The sign-in happens on OpenAI’s site${codexAccts().length > 1 ? `. Sign in with the ChatGPT account <b>${who}</b> should use; with an account switcher in your browser, switch to it first, or copy the link into a private window` : ''}:</p>`;
  if (r.type === 'chatgptDeviceCode') {
    $('cxBody').innerHTML = `${head}
      <p class="cx-host"><span class="glyph" aria-hidden="true">✦</span>${esc(r.host)}</p>
      <ol class="cx-steps"><li>Open the page below and sign in to ChatGPT.</li><li>Enter this code:</li></ol>
      <p class="cx-code">${esc(r.userCode)}</p>
      <div class="d-row cx-row"><a class="btn prime" href="${esc(r.verificationUrl)}" target="_blank" rel="noopener noreferrer">Open ${esc(r.host)}</a><button class="btn" data-cx="copy" data-text="${esc(r.userCode)}" data-label="Copy code">Copy code</button></div>
      <p class="cx-wait" id="cxWait"><span class="gen-spin" aria-hidden="true"></span>Waiting for you to finish. This closes by itself.</p>
      <p class="cx-alt"><button class="linkish" data-cx="browser">Sign in with a link instead</button></p>`;
  } else {
    $('cxBody').innerHTML = `${head}
      <p class="cx-host"><span class="glyph" aria-hidden="true">✦</span>${esc(r.host)}</p>
      <div class="d-row cx-row"><a class="btn prime" href="${esc(r.authUrl)}" target="_blank" rel="noopener noreferrer">Open the ChatGPT sign-in page</a><button class="btn" data-cx="copy" data-text="${esc(r.authUrl)}" data-label="Copy link">Copy link</button></div>
      <p class="cx-note">If your browser is already signed in to a different ChatGPT account, copy the link into a private window instead.</p>
      <p class="cx-wait" id="cxWait"><span class="gen-spin" aria-hidden="true"></span>Waiting for you to finish. This closes by itself.</p>
      <p class="cx-alt"><button class="linkish" data-cx="code">Use a code instead</button> (works from any browser or device)</p>`;
  }
  await loadState(); renderLive();
}
// Called when the sign-in state changes, to close the sign-in window once Codex is signed in.
function codexLoginProgress() {
  const d = $('cxdlg');
  if (!d || !d.open || !S.codex) return;
  if (S.codex.signedIn) {
    $('cxBody').innerHTML = `<h3 id="cxTitle">Codex is signed in</h3><p>Signed in${S.codex.email ? ` as <b>${esc(S.codex.email)}</b>` : ''}${S.codex.plan ? ` (${esc(S.codex.plan)})` : ''}. Your Codex chats and usage are on the hub now.</p><div class="d-row"><button class="btn prime" data-cx="close">Done</button></div>`;
    setTimeout(() => { if (d.open && S.codex.signedIn) d.close(); }, 4000);
  } else if (!S.codex.signingIn && S.codex.error && $('cxWait')) {
    $('cxWait').innerHTML = `<span class="cx-err">${esc(S.codex.error)}</span> <button class="linkish" data-cx="browser">Try again</button>`;
  }
}
async function codexInstall() {
  const r = await api('/api/codex/install', {});
  if (r.dryRun) return toast(`Would open a terminal:\n${r.script}`, 9000);
  return toast(`Installing Codex in a ${r.how}. When it finishes, click ⋯ → Check again on the Codex card.`, 10000);
}
// Pick the folder a new Codex chat works in.
function codexNewMenu(anchor) {
  const folders = S.projects.filter(p => p.exists).slice(0, 14);
  showMenu(anchor, folders.map(p => ({ label: p.name, hint: p.cwd, run: () => ChatUI.open({ cwd: p.cwd, mode: 'new', provider: 'codex' }) })),
    { empty: 'No projects yet. Open a folder in Claude Code or Codex once and it appears here, or make one.', action: { label: 'New project', run: openNewProject } });
}
async function addCodexAccount(kind) {
  const name = ((await ask(kind === 'ollama' ? 'Add an Ollama account' : 'Add a Codex account', kind === 'ollama' ? 'A name for it, as it shows on its card.' : 'A name for it, as it shows on its card, for example “Work” or “Personal”.', kind === 'ollama' ? 'Ollama' : '', 'Add account')) || '').trim();
  if (!name) return;
  const r = await api('/api/codex/accounts', { name, kind });
  S.codex = r.codex; renderAll();
  if (kind === 'ollama') toast(S.codex.signedIn ? `Added ${name}. New Codex chats now run through Ollama.` : `Added ${name}. Start the Ollama app, then click Check again on its card.`, 6000);
  else codexSignIn();
}
function codexMenu(anchor) {
  const c = S.codex || {};
  const extra = !c.main && c.id !== 'codex';
  showMenu(anchor, [
    { label: 'Check again', hint: 'sign-in, usage and chats', run: async () => { const r = await api('/api/codex/check', {}); S.codex = r.codex; S.usage = r.usage || S.usage; renderAll(); toast('Checked Codex.', 2000); } },
    ...(S.codexAuthUrl && !c.signedIn ? [{ label: 'Copy the sign-in link', hint: 'for a private browser window', run: () => copyText(S.codexAuthUrl, 'Copied the link.') }] : []),
    ...(c.signedIn && c.kind !== 'ollama' ? [{ label: 'Open chatgpt.com', hint: 'regular ChatGPT, in its own window', run: () => openWeb(c.id) }, { label: `Sign out of ${c.name || 'Codex'}`, run: async () => { if (!(await appConfirm(`Sign ${c.name || 'Codex'} out of its ChatGPT account?\n\nYour Codex chats stay on this computer.`, { ok: 'Sign out', danger: true }))) return; await api('/api/codex/logout', { account: c.id }); await reload(); toast(`${c.name || 'Codex'} is signed out.`); } }] : []),
    '-',
    { label: 'Add another Codex account', hint: 'a second ChatGPT sign-in; chats stay shared', run: () => addCodexAccount('chatgpt') },
    ...(codexAccts().some(x => x.kind === 'ollama') ? [] : [{ label: 'Add Ollama', hint: 'Codex with ollama.com cloud models', run: () => addCodexAccount('ollama') }]),
    ...(extra ? [
      { label: 'Rename…', run: async () => { const n = ((await ask('Rename this account', 'Only changes the name shown here.', c.name, 'Rename')) || '').trim(); if (!n || n === c.name) return; const r = await api('/api/codex/accounts/rename', { id: c.id, name: n }); S.codex = r.codex; renderAll(); } },
      { label: 'Remove from the list', hint: 'its sign-in folder stays', run: async () => { if (!(await appConfirm(`Remove ${c.name} from Session Switcher?\n\nIts chats stay. Its sign-in stays in ~/.${c.id} if you add it again.`, { ok: 'Remove', danger: true }))) return; const r = await api('/api/codex/accounts/remove', { id: c.id }); S.codex = r.codex; renderAll(); } },
    ] : []),
    '-',
    { label: 'Turn Codex off', hint: 'hides it everywhere; turn it back on in Setup', run: async () => { await api('/api/codex/settings', { enabled: false }); await reload(); toast('Codex is off. Turn it back on in Setup.'); } },
  ]);
}

// opts.pick: a tick to select it (true or false: ticked or not), opts.state: { k, word } what it's doing (ui/headless.js).
function rowHtml(s, folderName, hit, opts = {}) {
  const a = current(); const cx = isCodex(s), oc = isOpenClaw(s), gm = isGemini(s);
  const ok = oc || (s.provider === 'cursor' ? !!cursorAcct(s.accountId)?.signedIn : cx ? codexReady() : gm ? geminiReady() : canLaunch(a));
  const why = s.provider === 'cursor' ? 'Sign in to Cursor in Setup' : gm ? 'Sign in to Gemini first (Setup → Gemini)' : cx ? (S.codex && S.codex.installed === false ? 'Install Codex first (Setup)' : 'Sign in to Codex first') : !a.signedIn ? `Sign in to ${a.name} first` : !a.lock.ok ? (a.lockMessage || 'Not on its locked account') : '';
  const sub = oc ? s.preview || '' : s.lastPrompt ? `You last asked: ${s.lastPrompt}` : (s.title !== s.firstPrompt ? `Started with: ${s.firstPrompt}` : '');
  const live = liveOf(s.id);
  const run = !live && isRunning(s.id);
  const ocLive = oc && s.status === 'running' && !live;
  const flags = (isFav(s.id) ? '<span class="r-fav" title="Pinned to the sidebar">★</span>' : '') + (s.desktop && s.desktop.archived ? '<span class="tag ghost" title="Archived in the Claude desktop app">Archived</span>' : '') + (parentOfChat(s.id) ? '<span class="tag ghost" title="Started from another chat">Sub-session</span>' : '') + (cx ? '<span class="tag codex">Codex</span>' : s.provider === 'cursor' ? '<span class="tag cursor">Cursor</span>' : '')
    + (s.partner ? `<span class="tag line pair" title="${PROV_NAME[s.partner.provider]} works in this chat too">with ${PROV_NAME[s.partner.provider]}</span>` : '')
    + (live && window.keepTag ? keepTag(s.id) : '')
    + (oc ? `<span class="tag openclaw" title="An OpenClaw agent’s session, readable and writable here">OpenClaw · ${esc(s.agentName || 'Agent')}</span>` : '')
    + (live ? `<span class="tag line" title="Open in this window${!cx ? ` as ${esc(live.accountName)}` : ''}">${sagaLook() ? `In the window${!cx && live.accountId !== a.id ? ` as ${esc(live.accountName)}` : ''}` : 'Open'}</span>`
    : ocLive ? '<span class="tag line" title="This session is active in OpenClaw right now">Live now</span>'
    : run ? '<span class="tag violet">In a terminal</span>' : (s.active && sagaLook() ? '<span class="tag ghost">Just updated</span>' : ''));
  const primary = oc ? `<button class="btn sm" data-chat="${esc(s.id)}" title="Read this session here; it carries on in OpenClaw">Read</button>`
    : live ? `<button class="btn sm" data-chat="${esc(s.id)}" title="Back to this chat (it’s open)">Open</button>`
    : run ? `<button class="btn sm" data-watch="${esc(s.id)}" title="Read it live here while it runs in its terminal">Watch</button>`
    : opensHere(s) ? `<button class="btn sm" data-chat="${esc(s.id)}" ${ok ? '' : `disabled title="${esc(why)}"`}>Open</button>`
    : `<button class="btn sm" data-open="${esc(s.id)}" ${ok ? '' : `disabled title="${esc(why)}"`}>Resume</button>`;
  const opened = s.lastOpened ? `<span class="r-as" style="--ring:${ringById(s.lastOpened.account)}" title="Last opened from here as ${esc(s.lastOpened.accountName)}, ${esc(agoL(s.lastOpened.at))}"><i></i>as ${esc(s.lastOpened.accountName)}</span>` : '';
  const tick = typeof opts.pick === 'boolean' ? `<label class="r-pick"><input type="checkbox" data-hpick="${esc(s.id)}" ${opts.pick ? 'checked' : ''}><span class="sr">Select ${esc(s.title)}</span></label>` : '';
  const doing = opts.state && opts.state.word ? `<span class="tag ${opts.state.k === 'needs' ? 'gilt' : opts.state.k === 'working' ? 'violet' : 'line'}">${esc(opts.state.word)}</span>` : '';
  return `<li class="row ${S.drawerId === s.id ? 'current' : ''}${tick ? ' picking' : ''}${opts.pick ? ' picked' : ''}" data-row="${esc(s.id)}" draggable="true">${tick}
    <div class="r-when"><span class="r-ago">${esc(ago(s.updated))}</span><span class="r-date">${esc(stamp(s.updated))}</span>${opened}</div>
    <div class="r-what">
      <div class="r-top"><button class="r-title" data-preview="${esc(s.id)}" title="${esc(s.title)}. Details and latest messages">${hit ? highlight(s.title, S.q) : esc(s.title)}</button>${draftTag(s.id)}${flags || doing ? `<span class="r-flags">${doing}${flags}</span>` : ''}</div>
      ${hit && hit.snippet ? `<p class="r-snip">${highlight(hit.snippet, S.q)}</p>` : (sub ? `<p class="r-sub">${esc(sub)}</p>` : '')}
      ${folderName ? `<span class="r-chip">${esc(folderName)}</span>` : ''}
    </div>
    <div class="r-go"><button class="icon" data-more="${esc(s.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${esc(s.title)}">${ICON.more}</button>${primary}</div>
  </li>`;
}

// fold: the name it's folded away by (a click on its title), and its count shows beside the title.
function secHead(eyebrow, title, extra = '', fold = null) {
  const h = fold && !sagaLook()
    ? `<h2 id="h-${fold}"><button type="button" class="sec-fold" data-secfold="${fold}" aria-expanded="${!S.hubFold.has(fold)}"><span class="sf-c" aria-hidden="true">${ICON.caret}</span><span>${esc(voice(title))}</span><span class="sec-n" id="n-${fold}" hidden></span></button></h2>`
    : `<h2>${esc(voice(title))}</h2>`;
  return `<div class="sec-h"><p class="eyebrow">${esc(voice('✦'))} ${esc(voice(eyebrow))}</p>${h}${extra ? `<div class="sec-x">${extra}</div>` : ''}</div>`;
}
const secFold = id => (S.hubFold.has(id) && !sagaLook() ? ' folded' : '');
function toggleSec(id, open = S.hubFold.has(id)) {
  if (open) S.hubFold.delete(id); else S.hubFold.add(id);
  store('hubFold', JSON.stringify([...S.hubFold]));
  const sec = document.querySelector(`.sec[data-sec="${CSS.escape(id)}"]`);
  if (sec) sec.classList.toggle('folded', !open);
  document.querySelector(`[data-secfold="${CSS.escape(id)}"]`)?.setAttribute('aria-expanded', String(open));
}
const setSecCount = (id, n) => { const el = $(`n-${id}`); if (!el) return; el.hidden = !n; el.textContent = n ? String(n) : ''; };
// The bar under the hero: every section with something in it, a click away, however long the page is.
function renderJump() {
  const box = $('hubJump'); if (!box) return;
  const chip = (id, label, n) => { const el = $(id); return el && !el.hidden ? `<button type="button" class="hj" data-jump="${id}"><span>${esc(voice(label))}</span>${n ? `<span class="count">${n}</span>` : ''}</button>` : ''; };
  const nProjects = S.projects.filter(p => p.cwd !== cmdrSet().cwd).length;
  const live = [chip('secAwait', 'Awaiting you', awaiting().length), chip('secWork', atWork().length ? 'At work' : 'Open chats', atWork().length || quietOpen().length), chip('secQueue', 'Queued', (S.tasks || []).length), chip('secRaces', 'Races', (S.races || []).length), chip('secPrs', 'Pull requests', prHubCount()), chip('secGroups', 'Your groups', S.org.groups.length)];
  // The new design: just what has something in it and Your projects (the page is wide enough to show the rest at
  // once), and More for every other section, so none is out of reach. The classic look keeps every section on the bar.
  const slim = typeof V6 === 'object' && V6.active() && !sagaLook();
  const h = slim
    ? [...live, chip('secWorlds', 'Your projects', nProjects), `<button type="button" class="hj hj-more" data-jumpmore aria-haspopup="menu" aria-expanded="false"><span>${esc(voice('More'))}</span><span aria-hidden="true">▾</span></button>`].join('')
    : [...live, chip('secRecent', 'Recent chats'), chip('secAccounts', 'Accounts and usage'), chip('secCompanion', 'Companion'), chip('secWorlds', 'Your projects', nProjects), chip('secToday', 'Your day at a glance')].join('');
  if (box._h === h) return;
  box.innerHTML = `<span class="hj-ind" aria-hidden="true"></span>${h}`; box._h = h;
  watchJump();
  syncJumpInd(false);
}
// Gliding liquid pill inside #hubJump using FLIP GPU transform so rounded pill corners stay crisp.
function syncJumpInd(animate = true) {
  const box = $('hubJump'); if (!box) return;
  const on = box.querySelector('.hj[aria-current="true"]');
  let ind = box.querySelector(':scope > .hj-ind');
  if (!on) {
    box.classList.remove('has-ind');
    if (ind) { ind.style.opacity = '0'; ind._placed = false; }
    return;
  }
  if (!ind) {
    ind = document.createElement('span');
    ind.className = 'hj-ind';
    ind.setAttribute('aria-hidden', 'true');
    box.prepend(ind);
  }
  const left = on.offsetLeft, top = on.offsetTop, width = on.offsetWidth, height = on.offsetHeight;
  if (!width || !height) return;
  const prev = animate && ind._placed ? ind.getBoundingClientRect() : null;
  box.classList.add('has-ind');
  ind.style.left = `${left}px`;
  ind.style.top = `${top}px`;
  ind.style.width = `${width}px`;
  ind.style.height = `${height}px`;
  ind.style.opacity = '1';
  ind._placed = true;
  if (prev && prev.width > 0 && motionOk()) {
    const next = ind.getBoundingClientRect();
    const dx = prev.left - next.left, dy = prev.top - next.top, sx = next.width ? prev.width / next.width : 1;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || Math.abs(sx - 1) > 0.01) {
      ind.animate(
        [{ transform: `translate3d(${dx}px, ${dy}px, 0) scaleX(${sx})` }, { transform: 'translate3d(0, 0, 0) scaleX(1)' }],
        { duration: 200, easing: 'cubic-bezier(.16, 1, .3, 1)' },
      );
    }
  }
}
// Lights the section you're looking at, in the bar.
let jumpSpy = null;
function watchJump() {
  if (jumpSpy) { jumpSpy.disconnect(); jumpSpy = null; }
  const secs = [...document.querySelectorAll('#page .sec')];
  if (!$('hubJump') || !window.IntersectionObserver || !secs.length) return;
  const inView = new Set();
  jumpSpy = new IntersectionObserver(es => {
    for (const e of es) { if (e.isIntersecting) inView.add(e.target.id); else inView.delete(e.target.id); }
    const at = secs.find(x => inView.has(x.id));
    let changed = false;
    for (const b of document.querySelectorAll('#hubJump [data-jump]')) {
      const on = !!at && b.dataset.jump === at.id;
      const was = b.getAttribute('aria-current') === 'true';
      if (on !== was) { changed = true; if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
    }
    if (changed) syncJumpInd(true);
  }, { rootMargin: '-130px 0px -60% 0px' });
  for (const x of secs) jumpSpy.observe(x);
}
// More, on the new design's slimmer bar: every section that's on the page and not already on the bar.
function jumpMore(anchor) {
  const names = { secDay: 'Your day in numbers', secRecap: 'Last week', secRecent: 'Recent chats', secAccounts: 'Accounts and usage', secToday: 'Your day at a glance', secCompanion: 'Companion', secQueue: 'Queued', secRaces: 'Races', secPrs: 'Pull requests', secGroups: 'Your groups', secAwait: 'Awaiting you', secWork: atWork().length ? 'At work' : 'Open chats' };
  const onBar = new Set([...document.querySelectorAll('#hubJump [data-jump]')].map(b => b.dataset.jump));
  const items = Object.entries(names).filter(([id]) => { const el = $(id); return el && !el.hidden && !onBar.has(id); }).map(([id, label]) => ({ label: voice(label), run: () => jumpTo(id) }));
  showMenu(anchor, items, { empty: 'Every section is on the bar already.' });
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-jumpmore]'); if (b) jumpMore(b); });
function jumpTo(id) {
  const sec = $(id); if (!sec) return;
  if (sec.classList.contains('folded')) toggleSec(sec.dataset.sec, true);
  sec.scrollIntoView({ behavior: motionOk() ? 'smooth' : 'auto', block: 'start' });
  sec.querySelector('h2 button, h2')?.focus({ preventScroll: true });
}

// The chats that were open in the app window when it last closed: reopen them in one click.
function reopenHtml() {
  const list = S.reopen || [];
  if (!list.length) return '';
  const n = list.length;
  return `<section class="reopen" aria-label="Chats from last time"><span class="glyph" aria-hidden="true">↻</span><div class="ro-in">
    <p><b>Pick up where you left off.</b> When Session Switcher closed, ${n === 1 ? 'this chat was' : `these ${n} chats were`} open in its window:</p>
    <ul>${list.slice(0, 8).map(c => `<li>${esc(c.title || 'A chat')}<small>${esc([c.folder, { codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini' }[c.provider] || c.accountName].filter(Boolean).join(' · '))}</small></li>`).join('')}${n > 8 ? `<li><small>and ${n - 8} more</small></li>` : ''}</ul>
    <div class="ro-b"><button class="btn prime" data-act="reopen">Reopen ${n === 1 ? 'it' : 'them'}</button><button class="btn quiet" data-act="reopen-no">Not now</button></div></div></section>`;
}
async function reopenChats(yes) {
  const r = await api('/api/reopen', { action: yes ? 'reopen' : 'dismiss' });
  S.reopen = [];
  if ($('reopenSlot')) $('reopenSlot').innerHTML = '';
  if (!yes) return;
  await loadSessions().catch(() => {});
  const n = r.reopened.length;
  toast(`${n ? `Reopened ${n} chat${n === 1 ? '' : 's'}; ${n === 1 ? 'it’s' : 'they’re'} in Active now.` : ''}${r.failed.length ? ` ${r.failed.length} couldn’t open: ${r.failed.map(f => `${f.title || 'a chat'} (${f.error})`).join('; ')}` : ''}`.trim(), r.failed.length ? 10000 : 5000);
}

// The hub scene holds still while it's scrolled out of view.
let heroSeen = null;
function watchHero() {
  const el = $('heroSlot'); if (!el || !window.IntersectionObserver) return;
  if (heroSeen) heroSeen.disconnect();
  heroSeen = new IntersectionObserver(([e]) => el.classList.toggle('hero-off', !e.isIntersecting));
  heroSeen.observe(el);
}
function renderHub() {
  const better = headroomPick(), saga = sagaLook();
  const recent = allSessions().slice(0, 1);
  const sections = {
    await: `<section class="sec${secFold('await')}" id="secAwait" data-sec="await">
      ${secHead('Your move', 'Awaiting you', saga ? '' : '<button type="button" class="btn quiet sm" data-triage-open title="Review waiting items one by one (Ctrl+Shift+A)">Triage</button>', 'await')}
      <div class="summons-grid" id="awaitList"></div>
    </section>`,
    work: `<section class="sec${secFold('work')}" id="secWork" data-sec="work">
      ${secHead('Right now', 'At work', saga ? '<button class="btn sm" data-act="task-new">Queue a task</button>' : '<button type="button" class="btn quiet sm" data-mission-open title="Watch active agents side by side (Ctrl+Shift+G)">Live grid</button>', 'work')}
      <div class="board" id="board"></div>
      <div class="quietrow" id="quietList"></div>
    </section>`,
    today: '<div id="todaySlot"></div>',
    races: `<section class="sec${secFold('races')}" id="secRaces" data-sec="races" hidden>
      ${secHead('Head to head', 'Races', '', 'races')}
      <ul class="races" id="raceList"></ul>
    </section>`,
    queue: `<section class="sec${secFold('queue')}" id="secQueue" data-sec="queue" hidden>
      ${secHead('Coming up', 'Queued', '', 'queue')}
      <ul class="queue" id="queueList"></ul>
    </section>`,
    prs: `<section class="sec${secFold('prs')}" id="secPrs" data-sec="prs" hidden>
      ${secHead('On GitHub', 'Pull requests', '<button class="btn sm" data-view="work">Your work board</button><button class="btn quiet sm" data-act="prs">All of them</button>', 'prs')}
      <ul class="rows pr-hub" id="prHubList"></ul>
    </section>`,
    groups: `<section class="sec${secFold('groups')}" id="secGroups" data-sec="groups" ${S.org.groups.length ? '' : 'hidden'}>
      ${secHead('Together', 'Your groups', '<button class="btn quiet sm" data-gact="new">New group</button>', 'groups')}
      <div class="gcards" id="gcards"></div>
    </section>`,
    worlds: `<section class="sec${secFold('projects')}" id="secWorlds" data-sec="projects">${secHead('By folder', 'Your projects', '<button class="btn sm" data-act="project-new">New project</button>', 'projects')}<div class="atlas ${S.atlasEntered ? '' : 'enter'}" id="atlas"></div>${saga ? '' : '<div class="proj-all" id="projAll"></div>'}</section>`,
    recent: `<section class="sec${secFold('recent')}" id="secRecent" data-sec="recent">
      ${secHead('Pick up where you left off', 'Recent chats', `<button class="btn quiet sm" data-view="recent">All recent chats</button>`, 'recent')}
      ${recent.length ? '<ul class="rows" id="recentList"></ul>' : emptyArt('chats', 'No chats yet. Start one with <button class="linkish" data-act="project-new">New project</button>, or open a folder in Claude Code once and its chats appear here.')}
    </section>`,
    accounts: `<section class="sec${secFold('accounts')}" id="secAccounts" data-sec="accounts">
      ${secHead('Your plans', 'Accounts and usage', `${saga ? '' : '<button class="btn quiet sm" data-act="add">Add an account</button>'}<button class="btn quiet sm" data-act="usage-all">Check all</button>`, 'accounts')}
      ${better ? `<div class="headroom"><span><b>${esc(better.a.name)}</b> has the most room right now: ${better.r}% left. ${esc(current().name)} has ${binding(usageOf(current().id)).left}%.</span><button class="btn sm" data-act="use" data-acct="${esc(better.a.id)}">Work as ${esc(better.a.name)}</button></div>` : ''}
      <div class="${saga ? 'dials' : 'accts'}" id="dials"></div>
    </section>`,
  };
  const slots = '<div id="welcomeSlot"></div>';
  const hero = '<div id="heroSlot">' + heroHtml() + '</div>';
  const notes = `<div id="reopenSlot">${reopenHtml()}</div><div id="guardSlot">${guardHtml()}</div><div id="clashSlot"></div><div id="backSlot"></div>`;
  const dry = S.dryRun ? '<p class="note">Preview mode: terminal buttons show what would run instead of opening one.</p>' : '';
  // Most used first: what needs you, what's moving, then where to pick up, your plans and your projects.
  // The new layout (Shell.next): the sidebar stays everywhere and already holds Your work, recent chats and your
  // projects, so the hub keeps to what needs you and what's running, then your plans and your day. No jump bar.
  const next = !saga && typeof Shell === 'object' && typeof Shell.next === 'function' && Shell.next();
  $('page').innerHTML = saga
    ? `${slots}${hero}${notes}${sections.await}${sections.work}${sections.today}${sections.races}${sections.queue}${sections.groups}${sections.worlds}${sections.recent}${sections.accounts}${dry}`
    : next && typeof V6 === 'object' && V6.active()
      // The new design: a box to start the next thing under the hero, what happened while you were away (ui/away.js, after a
      // long time away), your day in numbers, then the columns (ui/v6.css
      // places them by the page's width): what needs you, what's moving and the chats to pick up first; the last day
      // and Companion; your accounts. Every section keeps its id.
      ? `${hero}<div id="v6Launch"></div><nav class="hub-jump" id="hubJump" aria-label="On this page"></nav>${slots}${notes}<div class="v6-wrap"><div id="awaySlot"></div><div id="daySlot"></div><div class="v6-cols"><div class="v6-main">${sections.await}${sections.work}${sections.queue}${sections.races}${sections.prs}${sections.groups}${sections.recent}</div><div class="v6-rail"><div class="v6-mid">${sections.today}${aideHubSection()}</div><div class="v6-side">${sections.accounts}</div></div></div></div>${sections.worlds}${dry}`
    : next ? `${hero}${slots}${notes}${sections.await}${sections.work}${sections.queue}${sections.races}${sections.groups}${aideHubSection()}${sections.accounts}${sections.today}${dry}`
    : `${hero}<nav class="hub-jump" id="hubJump" aria-label="On this page"></nav>${slots}${notes}<div class="wk-hub-entry"><span class="wk-hub-mark" aria-hidden="true">↗</span><div><p>YOUR WORKSPACE</p><h2>Issues, reviews, and the next step.</h2><span>Linear and GitHub, together in one place.</span></div><button class="btn" data-view="work">Open your work <span aria-hidden="true">↗</span></button></div>${sections.await}${sections.work}${sections.queue}${sections.races}${sections.prs}${sections.groups}<div class="hub-cw"><div class="hub-cols">${sections.recent}${sections.accounts}</div></div>${aideHubSection()}${sections.worlds}${sections.today}${dry}`;
  if (typeof V6Home === 'object' && typeof V6 === 'object' && V6.active()) V6Home.mount();
  renderHubLists();
  renderAideHub();
  renderLive(true);
  watchHero();
  if (!dialsDrawn && !renderHub.timer) renderHub.timer = setTimeout(() => { dialsDrawn = true; }, 2600);
  renderQueue(); renderRaces(); renderPrHub();
  renderJump();
}
// Recent chats and the index, patched in place when transcripts change.
function renderHubLists() {
  const list = $('recentList');
  if (list) patch(list, allSessions().sort((x, y) => y[0].updated - x[0].updated).slice(0, 8), ([s]) => s.id, ([s, p]) => rowHtml(s, p.name));
  const atlas = $('atlas');
  if (atlas) {
    patch(atlas, atlasItems(), x => (x.add ? '+new' : x.p.cwd), x => (x.add ? newProjectTile(x.i) : worldCard(x.p, x.i)));
    renderProjAll();
    // The projects rise in, once, the first time the atlas scrolls into view. (Any part of it:
    // on a phone the single column is many screens tall, so a share of it can never be visible.)
    if (!S.atlasEntered && !atlas._io) {
      const done = () => { S.atlasEntered = true; atlas.classList.remove('enter', 'go'); };
      if (!motionOk() || !('IntersectionObserver' in window)) done();
      else {
        atlas._io = new IntersectionObserver(es => {
          if (!es.some(x => x.isIntersecting)) return;
          atlas._io.disconnect(); atlas.classList.add('go'); setTimeout(done, 1900);
        }, { threshold: 0, rootMargin: '0px 0px -8% 0px' });
        atlas._io.observe(atlas);
      }
    }
    ensureWorlds();
  }
}

/* ---------- projects: each folder, with its art, documents and pictures ---------- */
const imageSrc = (p, cwd) => `/api/image?${new URLSearchParams({ token: TOKEN, path: p, ...(cwd ? { cwd } : {}) })}`;
const midnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
let worldsLoading = null;
const worldFetch = {};
function loadWorld(cwd, fresh) {
  if (worldFetch[cwd] && !fresh) return worldFetch[cwd];
  const pr = api(`/api/project/info?${new URLSearchParams({ cwd, ...(fresh ? { fresh: '1' } : {}) })}`)
    .then(w => { S.worlds[cwd] = { ...w, at: Date.now() }; return S.worlds[cwd]; })
    .finally(() => { if (worldFetch[cwd] === pr) delete worldFetch[cwd]; });
  worldFetch[cwd] = pr;
  return pr;
}
const worldStale = cwd => !S.worlds[cwd] || Date.now() - S.worlds[cwd].at > 5 * 60 * 1000;
// Fetches project details a few at a time, then refreshes whatever shows them.
function ensureWorlds() {
  if (worldsLoading) return;
  const want = S.projects.filter(p => p.exists !== false && worldStale(p.cwd)).map(p => p.cwd);
  if (!want.length) return;
  worldsLoading = (async () => {
    for (let i = 0; i < want.length; i += 3) await Promise.all(want.slice(i, i + 3).map(c => loadWorld(c).catch(() => null)));
  })().finally(() => { worldsLoading = null; if (S.view === 'hub' && $('atlas')) patch($('atlas'), atlasItems(), x => (x.add ? '+new' : x.p.cwd), x => (x.add ? newProjectTile(x.i) : worldCard(x.p, x.i))); });
}
const HUB_TILES = 6;
// The tiles on the hub: the projects in use most lately (every project is listed under them).
const tileProjects = () => S.projects.filter(p => p.cwd !== cmdrSet().cwd && p.exists !== false).sort((a, b) => projLast(b) - projLast(a)).slice(0, HUB_TILES);
const atlasItems = () => {
  if (!sagaLook()) return tileProjects().map((p, i) => ({ p, i }));
  const list = S.projects.filter(p => p.cwd !== cmdrSet().cwd);
  return [...list.map((p, i) => ({ p, i })), { add: true, i: list.length }];
};
// Every project, as a list you can filter: the tiles above are the ones in use most lately.
function projRow(p) {
  const n = p.sessions.length, resumable = p.sessions.find(x => !isOpenClaw(x)), last = projLast(p);
  return `<li class="pa-row${p.exists === false ? ' gone' : ''}" data-cwd="${esc(p.cwd)}">
    <button class="pa-open" data-view="folder" data-cwd="${esc(p.cwd)}" title="Open ${esc(p.name)}">${crestHtml(p, 22)}<span class="pa-t"><span class="pa-n">${esc(p.name)}</span><span class="pa-p">${esc(p.cwd)}${p.exists === false ? ' (this folder no longer exists)' : ''}</span></span></button>
    <span class="pa-s">${esc(plural(n, 'chat'))}${last ? ` · ${esc(agoL(last))}` : ''}</span>
    <span class="pa-go">${resumable && p.exists ? `<button class="btn quiet sm" data-continue="${esc(resumable.id)}" title="${esc(resumable.title)}">Continue</button>` : ''}<button class="btn quiet sm" data-act="world-new" data-cwd="${esc(p.cwd)}" aria-haspopup="menu" aria-expanded="false" ${p.exists ? '' : 'disabled'}>New chat</button></span>
  </li>`;
}
function renderProjAll() {
  const box = $('projAll'); if (!box) return;
  const all = S.projects.filter(p => p.cwd !== cmdrSet().cwd).sort((a, b) => projLast(b) - projLast(a));
  const open = S.hubFold.has('projects-all');
  const rest = all.length - tileProjects().length;
  if (rest <= 0) { box.innerHTML = ''; box._h = ''; return; }
  const head = `<button type="button" class="btn quiet sm pa-toggle" data-proj-all aria-expanded="${open}" aria-controls="projList">${open ? 'Fewer projects' : `All ${all.length} projects`}</button>${open ? `<label class="pa-q"><span class="sr">Filter projects</span><input type="search" id="projQ" placeholder="Filter projects" autocomplete="off" spellcheck="false"></label>` : ''}`;
  if (box._h !== head) {
    box._h = head; box.innerHTML = `<div class="pa-top">${head}</div>${open ? '<ul class="pa-list" id="projList"></ul>' : ''}`;
    if (open) $('projQ').value = S.projQ;
  }
  if (!open) return;
  const q = S.projQ.trim().toLowerCase();
  const hit = all.filter(p => !q || `${p.name} ${p.cwd}`.toLowerCase().includes(q));
  // Folders that are gone last: their chats can still be read.
  const list = [...hit.filter(p => p.exists !== false), ...hit.filter(p => p.exists === false)];
  patch($('projList'), list, p => p.cwd, projRow, '<li class="pa-none">No project has that in its name.</li>');
}
function newProjectTile(i) {
  return `<button class="world world-new" data-act="project-new" style="--i:${Math.min(i, 12)}"><span class="wn-plus" aria-hidden="true"></span><b>New project</b><span>Make a folder and start a chat in it, as any of your accounts.</span></button>`;
}
// A project without cover art gets a soft gradient of its own, drawn from its name.
const TINTS = ['#a5463f', '#d9bf74', '#a58be8', '#cf8274', '#8f7f6a'];
function worldArt(p, w, cls = '', lazy = true) {
  const banner = w && w.banner;
  const h = hash(p.name), a = TINTS[h % TINTS.length], b = TINTS[(h >>> 5) % TINTS.length === h % TINTS.length ? (h + 1) % TINTS.length : (h >>> 5) % TINTS.length];
  const glyph = `<span class="w-glyph ${cls}" style="--a:${a};--b:${b};--x:${18 + (h >>> 9) % 50}%;--y:${10 + (h >>> 13) % 50}%" aria-hidden="true"><b>${esc(initial(p.name))}</b></span>`;
  // The banner sits over the drawn tile; if it can't load (moved or deleted), it steps aside for it.
  if (banner) return `${glyph}<img class="${cls}" src="${esc(imageSrc(banner, p.cwd))}" alt="" ${lazy ? 'loading="lazy" ' : ''}decoding="async" onerror="this.closest('.wp-hero')?.classList.remove('has-art'); this.remove()">`;
  return glyph;
}
// A project's crest, the same wherever the project appears: a picture of its own named crest, emblem,
// icon or logo (Codex can make one), else its banner, else an emblem drawn from its name (its colors
// and glyph). size is in pixels.
const CREST_TINTS = ['a5463f', 'd9bf74', 'a58be8', 'cf8274', '6f97d8', '7fb79a'];
const CREST_RE = /(^|[\\/])(crest|emblem|icon|logo)\.(png|webp|jpe?g)$/i;
function crestHtml(p, size = 22, cls = '') {
  if (!p || !p.name) return '';
  const w = p.cwd ? S.worlds[p.cwd] : null;
  const own = w && w.images ? w.images.find(im => CREST_RE.test(im.rel || im.name || '')) : null;
  const pic = (w && w.crest) || (own ? own.path : w && w.banner);
  // Its two colors follow the theme (each is one of the theme's own color variables).
  const h = hash(p.name), n = CREST_TINTS.length, i = h % n, j = (h >>> 5) % n === i ? (i + 1) % n : (h >>> 5) % n;
  const style = `--s:${size}px;--a:rgb(var(--c-${CREST_TINTS[i]}));--b:rgb(var(--c-${CREST_TINTS[j]}))`;
  // A picture that won't load (moved, deleted) leaves the drawn emblem underneath.
  const meta = pic && w && w.images && w.images.find(im => im.path === pic);
  const src = pic ? imageSrc(pic, p.cwd) + (meta ? `&v=${meta.mtime}-${meta.size}` : '') : '';
  const img = pic ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" onerror="this.parentNode.classList.remove('pic');this.remove()">` : '';
  return `<span class="crest${pic ? ' pic' : ''} ${cls}" style="${style}" aria-hidden="true"><b>${glyphFor(p.name)}</b>${img}</span>`;
}
// The project a chat belongs to (or a stand-in with its folder's name, for the crest).
const projectOf = x => (x && x.cwd && S.projects.find(p => p.cwd.toLowerCase() === String(x.cwd).toLowerCase())) || (x && x.folder ? { name: x.folder, cwd: x.cwd || null } : null);
function worldCard(p, i) {
  const w = S.worlds[p.cwd];
  const nClaude = p.sessions.filter(x => provOf(x) === 'claude').length, nCodex = p.sessions.filter(isCodex).length, nOc = p.sessions.filter(isOpenClaw).length;
  const latest = p.sessions[0], resumable = p.sessions.find(x => !isOpenClaw(x));
  const today = midnight();
  const chatsToday = p.sessions.filter(x => x.updated >= today).length;
  const live = p.sessions.some(x => isRunning(x.id) || liveOf(x.id));
  const bits = [chatsToday ? plural(chatsToday, 'chat') : '', w && w.today.docs ? plural(w.today.docs, 'doc') : '', w && w.today.images ? plural(w.today.images, 'image') : ''].filter(Boolean);
  return `<article class="world ${live ? 'is-live' : ''}" style="--i:${Math.min(i, 12)}">
    <button class="w-art" data-world="${esc(p.cwd)}" aria-label="Open ${esc(p.name)}">${worldArt(p, w)}<span class="w-shade" aria-hidden="true"></span>
      <span class="w-title">${crestHtml(p, 30)}<span class="w-name">${esc(p.name)}</span>${!sagaLook() && parentName(p.cwd) && S.projects.filter(x => x.name === p.name).length > 1 ? `<small class="w-in">in ${esc(parentName(p.cwd))}</small>` : ''}${live ? '<span class="live-dot" title="A chat here is open right now"></span>' : ''}</span></button>
    <div class="w-body">
      <p class="w-today ${bits.length ? 'on' : ''}">${bits.length ? `<span class="glyph" aria-hidden="true">✦</span>Today: ${esc(bits.join(', '))}` : hasChats(p) ? 'Quiet today' : 'New project'}</p>
      ${latest ? `<p class="w-last"><button class="linkish" data-preview="${esc(latest.id)}" title="${esc(latest.title)}">${esc(latest.title)}</button><span>${esc(agoL(latest.updated))}</span></p>` : `<p class="w-last quiet">No chats yet${p.added && p.updated ? `. Added ${esc(agoL(p.updated))}` : ''}.</p>`}
      <div class="w-act">
        ${resumable && p.exists ? `<button class="btn sm" data-continue="${esc(resumable.id)}" title="${esc(resumable.title)}">Continue</button>` : ''}
        <button class="btn quiet sm" data-act="world-new" data-cwd="${esc(p.cwd)}" aria-haspopup="menu" aria-expanded="false" ${p.exists ? '' : 'disabled'}>New chat</button>
        ${p.sessions.length ? `<span class="w-counts" title="${plural(nClaude, 'Claude Code chat')}${nCodex ? `, ${plural(nCodex, 'Codex chat')}` : ''}${nOc ? `, ${nOc} OpenClaw sessions` : ''}">${nClaude ? `<span class="pc claude">${nClaude}</span>` : ''}${nCodex ? `<span class="pc codex">${nCodex}</span>` : ''}${nOc ? `<span class="pc openclaw">${nOc}</span>` : ''}</span>` : ''}
      </div>
    </div>
  </article>`;
}
// New chat in a project: straight in with Claude, Codex or Gemini, the full New chat on this project, or a saved prompt.
function worldNewItems(cwd) {
  const p = S.projects.find(x => x.cwd === cwd); if (!p) return [];
  const a = current();
  return [
    { label: `New Claude chat`, hint: `as ${a.name}`, disabled: !canLaunch(a), why: a.lockMessage || 'Sign in first', run: () => ChatUI.open({ cwd, mode: 'new' }) },
    ...(S.codex && S.codex.enabled ? [{ label: 'New Codex chat', hint: 'ChatGPT', disabled: !codexReady(), why: 'Sign in to Codex first', run: () => ChatUI.open({ cwd, mode: 'new', provider: 'codex' }) }] : []),
    ...(S.gemini && S.gemini.enabled ? [{ label: 'New Gemini chat', hint: 'Antigravity', disabled: !geminiReady(), why: 'Sign in to Gemini first (Setup → Gemini)', run: () => ChatUI.open({ cwd, mode: 'new', provider: 'gemini' }) }] : []),
    // Everything the main New chat has (account, model, Together), already on this project.
    { label: 'New chat…', hint: 'choose who, model, together', run: () => openNewChat({ cwd }) },
    '-',
    ...S.prompts.slice(0, 10).map(pr => ({ label: `Start with: ${pr.title}`, hint: promptRuns(pr).hint, disabled: !promptRuns(pr).ok, run: () => startWithPrompt(cwd, pr) })),
    { label: 'Edit prompts…', run: openPromptEditor },
  ];
}
function worldNewMenu(anchor, cwd) { const items = worldNewItems(cwd); if (items && items.length) showMenu(anchor, items); }
