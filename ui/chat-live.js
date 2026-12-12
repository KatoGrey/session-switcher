'use strict';
/* Find in this chat, live events, permission requests and questions, and the crew (the chat's assistant, its partner, and each one’s model). */

/* ---------- find in this chat (Ctrl+F) ---------- */
const Find = { hits: [], i: -1, looking: false, auto: false, watch: null, soon: null };
// A long chat shows its latest part: there can be more to look through.
const findMore = () => !$c('cEarlier').hidden && $c('cFindQ').value.trim().length >= 2;
const canMark = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
function openFind(q) {
  const bar = $c('cFind'); bar.hidden = false;
  const inp = $c('cFindQ');
  if (q) inp.value = q;
  inp.focus(); inp.select();
  // The chat's messages can still be arriving, and new ones come while it's open.
  if (!Find.watch && typeof MutationObserver !== 'undefined') {
    Find.watch = new MutationObserver(() => { clearTimeout(Find.soon); Find.soon = setTimeout(refreshFind, 200); });
    Find.watch.observe($c('cFeed'), { childList: true, subtree: true, characterData: true });
  }
  runFind();
}
// The feed changed: the matches are counted again, and your place stays where it is.
function refreshFind() {
  if ($c('cFind').hidden || Find.looking) return;
  const had = Find.hits.length, i = Find.i, cur = i >= 0 ? Find.hits[i] : null, node = cur && cur.startContainer, at = cur && cur.startOffset;
  collectFind();
  const n = Find.hits.length;
  // None before: go to the newest, as when you first looked. (From a search, it keeps looking further back.)
  if (!n || !had || !cur) {
    stepFind(1, true);
    if (n) Find.auto = false;
    else if (Find.auto && findMore()) findFurtherBack();
    return;
  }
  const same = Find.hits.findIndex(r => r.startContainer === node && r.startOffset === at);
  Find.i = same >= 0 ? same : Math.max(0, Math.min(n - 1, n - (had - i)));
  if (canMark) CSS.highlights.set('find-cur', new Highlight(Find.hits[Find.i]));
  $c('cFindN').textContent = `${Find.i + 1} of ${n}`;
}
function closeFind() {
  $c('cFind').hidden = true; Find.hits = []; Find.i = -1; Find.auto = Find.looking = false;
  clearTimeout(Find.soon);
  if (Find.watch) { Find.watch.disconnect(); Find.watch = null; }
  if (canMark) { CSS.highlights.delete('find'); CSS.highlights.delete('find-cur'); }
}
function runFind() {
  Find.auto = Find.looking = false;
  collectFind();
  stepFind(1, true);
}
// What it's looking for may be further back than what's showing: earlier messages come in, a page at a time, until it turns up.
async function findFurtherBack() {
  if (Find.looking) return;
  const input = $c('cFindQ'), q = input.value, gen = C.gen, had = Find.hits.length;
  const job = Find.looking = {};
  const current = () => Find.looking === job && gen === C.gen && input.value === q && !$c('cFind').hidden;
  try {
    for (let pages = 0; pages < 80 && !$c('cEarlier').hidden; pages++) {
      $c('cFindN').textContent = 'Looking further back…';
      await loadEarlier();
      if (!current()) return;
      collectFind();
      // Older ones come first: the nearest of them, going back from where it was.
      if (Find.hits.length > had) { Find.auto = false; Find.i = Find.hits.length - had; stepFind(-1); return; }
    }
    if (had) { Find.i = 0; stepFind(0); } else stepFind(1, true);
  } catch (err) {
    if (current()) $c('cFindN').textContent = `Couldn’t look further back: ${err.message}`;
  } finally {
    if (Find.looking === job) Find.looking = false;
  }
}
// Match a paragraph's inline text as one string. Offsets refer to the original
// characters, since lowercasing a character such as İ can change its length.
function findRanges(feed, pattern, hits) {
  const inline = /^(?:STRONG|EM|A|B|I|CODE|DEL|S|SPAN|MARK|U|KBD|SMALL|SUB|SUP)$/;
  const walk = document.createTreeWalker(feed, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const nodes = [];
  let block, text = '';
  function flush() {
    pattern.lastIndex = 0;
    let m, i = 0, at = 0;
    while (hits.length < 2000 && (m = pattern.exec(text))) {
      const end = m.index + m[0].length, r = document.createRange();
      while (at + nodes[i].length <= m.index) at += nodes[i++].length;
      r.setStart(nodes[i], m.index - at);
      while (at + nodes[i].length < end) at += nodes[i++].length;
      r.setEnd(nodes[i], end - at);
      hits.push(r);
    }
    text = ''; nodes.length = 0;
  }
  let n;
  while (hits.length < 2000 && (n = walk.nextNode())) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      if (text && !inline.test(n.tagName)) flush();
      continue;
    }
    let p = n.parentElement;
    if (p.closest('.turn-act, .turn-foot, .code-h, button.c-earlier, .c-welcome')) { if (text) flush(); continue; }
    while (p !== feed && inline.test(p.tagName)) p = p.parentElement;
    if (p !== block && text) flush();
    block = p;
    nodes.push(n); text += n.data;
  }
  if (text) flush();
}
function collectFind() {
  const q = $c('cFindQ').value.trim();
  Find.hits = []; Find.i = -1;
  if (q.length >= 2) {
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    // A shorter query would open nearly every folded chapter while typing.
    if (q.length >= 4) for (const card of $c('cFeed').querySelectorAll(':scope > .chapter-fold')) {
      pattern.lastIndex = 0;
      if (pattern.test(card._nodes.textContent)) openChapter(card);
    }
    findRanges($c('cFeed'), pattern, Find.hits);
  }
  if (canMark) { CSS.highlights.delete('find-cur'); if (Find.hits.length) CSS.highlights.set('find', new Highlight(...Find.hits)); else CSS.highlights.delete('find'); }
}
function stepFind(d, fromStart) {
  const n = Find.hits.length;
  // Going back past the oldest found so far, in a chat with more to show: further back.
  if (!fromStart && d < 0 && findMore() && (!n || Find.i === 0)) return findFurtherBack();
  $c('cFindN').textContent = !$c('cFindQ').value.trim() ? '' : n ? `${(fromStart ? n - 1 : (Find.i + d + n) % n) + 1} of ${n}` : findMore() ? 'Enter looks further back' : 'No matches';
  if (!n) return;
  Find.i = fromStart ? n - 1 : (Find.i + d + n) % n;   // starts at the newest match
  const r = Find.hits[Find.i];
  for (let el = r.startContainer.parentElement; el; el = el.parentElement) {
    if (el.tagName === 'DETAILS' && !el.open) el.open = true;
    if (el.classList.contains('tools') && (el.classList.contains('folded') || !el.classList.contains('open'))) { el.classList.remove('folded'); el.classList.add('open'); el._opened = true; updateGroup(el); }   // the match is in a reply's folded steps
  }
  if (canMark) CSS.highlights.set('find-cur', new Highlight(r));
  const box = r.getBoundingClientRect(), s = scroller(), sb = s.getBoundingClientRect();
  // Client rectangles include interface zoom. Scroll offsets and clientHeight do not.
  if (box.top < sb.top + 60 || box.bottom > sb.bottom - 60) s.scrollTop += (box.top - sb.top) / uiScale() - s.clientHeight / 2;
  $c('cFindN').textContent = `${Find.i + 1} of ${n}`;
}

/* ---------- live events ---------- */
// A streaming reply: paragraphs that are finished render once; only the one being written
// re-renders as it grows, so long replies stay smooth.
function stableCut(text) {
  let fence = false, cut = 0, at = 0;
  for (const line of text.split('\n')) {
    at += line.length + 1;
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence && !line.trim() && at <= text.length) cut = at;
  }
  return cut;
}
function flushLive() {
  C.liveTimer = null;
  for (const [mid, text] of Object.entries(C.liveText)) {
    // The part from the map (no search through the whole feed on every flush), else by a search.
    const feed = $c('cFeed'), known = PARTS.get(mid);
    const p = known && feed.contains(known) ? known.querySelector('.live') : feed.querySelector(`.part[data-mid="${CSS.escape(mid)}"] .live`);
    if (!p) continue;
    let done = p.firstElementChild && p.firstElementChild.classList.contains('live-done') ? p.firstElementChild : null;
    if (!done) { p.innerHTML = '<div class="live-done"></div><div class="live-tail"></div>'; done = p.firstElementChild; done._len = 0; }
    const cut = stableCut(text);
    withStick(() => {
      if (cut !== done._len) {
        // Only the new part is drawn, so what's on the page stays put (pictures, what you've selected).
        // A list running on from the last paragraph has to join up with it: that's drawn whole.
        const added = text.slice(done._len, cut);
        if (cut > done._len && !/^\s*(?:\d+[.)]|[-*+])\s|^[ \t]/.test(added)) done.insertAdjacentHTML('beforeend', md(added));
        else done.innerHTML = md(text.slice(0, cut));
        done._len = cut;
      }
      p.lastElementChild.innerHTML = md(text.slice(cut));
    });
  }
}
// The relay: with both assistants in a chat, a strip under the title shows what each is doing, and the
// hand-over between them: the line flows while the second one is up next, and is lit once it has the
// message. Click either side to write to it.
const RELAY_WORD = { starting: 'Starting', busy: 'Working', waiting: 'Needs your OK', ready: 'Ready', ended: 'Stopped', off: 'Ready when you are' };
function relaySide(src) {
  const prov = provFor(src);
  const st = src === 'comp' ? (C.comp && !C.comp.ended ? C.comp.state : 'off') : C.state;
  const upNext = src === 'comp' && C.handoff && C.handoff === partnerProv() && st !== 'busy';
  const status = (src === 'comp' ? C.comp && C.comp.status : C.status) || '';
  const done = st === 'ready' && C.justDone && C.justDone.src === src && Date.now() < C.justDone.until;
  const bgNow = st === 'ready' && ((src === 'comp' ? C.comp && C.comp.background : C.background) || []).length;
  const word = upNext ? 'Up next' : st === 'busy' && status ? status : done ? 'Done' : bgNow ? 'In the background' : RELAY_WORD[st] || 'Ready';
  const on = groupNow().includes(prov) || (src === 'comp' ? C.target === 'comp' && C.focus === prov : C.target === src);
  return `<button type="button" class="cr-side ${prov}${st === 'busy' || st === 'starting' ? ' busy' : ''}${st === 'waiting' ? ' waiting' : ''}${upNext ? ' next' : ''}${done ? ' done' : ''}${on ? ' on' : ''}" data-relay="${src}"${src === 'comp' ? ` data-kind="${prov}"` : ''} aria-pressed="${on}" title="Write to ${PROV_NAME[prov]}"><span class="cr-dot" aria-hidden="true"></span><b>${PROV_NAME[prov]}</b><span class="cr-w">${esc(word)}</span></button>`;
}
function renderRelay() {
  const box = $c('cRelay'); if (!box) return;
  const show = duo() && !C.watch && !!C.key;
  box.hidden = !show;
  if (!show) { box.innerHTML = ''; return; }
  const compBusy = C.comp && !C.comp.ended && C.comp.state === 'busy';
  const passing = C.passedAt && Date.now() - C.passedAt < 1300;
  const link = C.handoff ? 'flow' : passing ? 'lit pass' : compBusy && C.target === 'both' ? 'lit' : '';
  const h = relaySide('main') + crewKinds({ inChat: true }).map(k => withComp(k, () => `<span class="cr-link ${C.handoff === k ? 'flow' : link === 'flow' ? '' : link}" aria-hidden="true"><i></i></span>${relaySide('comp')}`)).join('');
  if (box._h !== h) { box.innerHTML = h; box._h = h; }
}
// A reply landed: its side of the relay says Done for a moment, and the reply's last part glows once.
function landed(src) {
  if (!liveRender) return;
  C.justDone = { src, until: Date.now() + 2600 };
  renderRelay(); setTimeout(renderRelay, 2700);
  if (!motionOk()) return;
  const prov = provFor(src);
  const turn = lastTurnOf(prov);
  const part = turn && [...turn.querySelectorAll('.part')].filter(el => el.querySelector('.final')?.children.length).pop();
  if (part) { part.classList.remove('landed'); void part.offsetWidth; part.classList.add('landed'); setTimeout(() => part.classList.remove('landed'), 1700); }
}
function setState(s) {
  C.state = s;
  renderRelay();
  const pill = $c('cState');
  // Its reply is done but work it started is still running (a build, tests, a helper): it carries on.
  const bg = s === 'ready' && (C.background || []).length;
  pill.textContent = bg ? 'Working in the background' : STATE_LABELS[s] || s;
  pill.className = `c-state ${s}${bg ? ' bg' : ''}`;
  pill.title = bg ? `Still running: ${C.background.map(t => t.description).join('; ')}. It carries on with the result when that's done; the chat stays open for it.` : '';
  syncSend();
  if (typeof switchWhenIdle === 'function') switchWhenIdle();   // an account switch waiting for this reply (chat-limits.js)
}
// Stop, the typing dots and Send/Queue follow whichever one your next message goes to.
function syncSend() {
  syncSending();
  const ts = targetsNow();
  const busy = ts.some(x => x.state === 'busy' || x.state === 'waiting');
  const name = ts.map(x => x.name).join(' and ');
  $c('cStop').hidden = !busy;
  $c('cStop').title = `Stop ${ts.filter(x => x.state === 'busy' || x.state === 'waiting').map(x => x.name).join(' and ') || name} (Esc twice)`;
  $c('cTyping').hidden = !ts.some(x => x.state === 'busy');
  $c('cTyping').classList.toggle('codex', (C.target === 'comp' && duo()) || C.provider === 'codex');
  const shellOn = typeof isShellMode === 'function' && isShellMode();
  $c('cSend').classList.toggle('shell-go', shellOn);
  $c('cSend').classList.toggle('queue', !shellOn && busy);
  $c('cSend').setAttribute('aria-label', shellOn ? 'Run in Terminal' : busy ? 'Queue' : 'Send');
  $c('cSend').querySelector('.ct').textContent = shellOn ? 'Run' : busy ? 'Queue' : 'Send';
  $c('cSend').title = shellOn ? 'Run command in Terminal (no tokens used)' : busy ? `${name} ${ts.length > 1 ? 'are' : 'is'} working; this will be queued above the box and sent when ready` : `Send to ${name}`;
  $c('chat').classList.toggle('to-codex', C.target === 'comp' && duo() && partnerProv() === 'codex');
  $c('chat').classList.toggle('to-claude', C.target === 'comp' && duo() && partnerProv() === 'claude');
  $c('chat').classList.toggle('to-gemini', C.target === 'comp' && duo() && partnerProv() === 'gemini');
  $c('chat').classList.toggle('to-both', C.target === 'both' && duo());
  // While either of them is writing, a band of light runs along the top of the message box (Codex's
  // color when only Codex is).
  // (Each of the others counts, not only the one in view: with three, any of them may be writing.)
  const writing = [...new Set([C.state === 'busy' && C.provider, C.comp && !C.comp.ended && C.comp.state === 'busy' && partnerProv(), ...Object.entries(C.comps || {}).filter(([, c]) => c && !c.ended && c.state === 'busy').map(([k]) => k)].filter(Boolean))];
  $c('chat').classList.toggle('is-working', writing.length > 0);
  $c('chat').classList.toggle('codex-working', writing.length > 0 && writing.every(p => p === 'codex'));
  $c('chat').classList.toggle('gemini-working', writing.length > 0 && writing.every(p => p === 'gemini'));
  $c('chat').classList.toggle('cursor-working', writing.length > 0 && writing.every(p => p === 'cursor'));
}
function setStatus(src, t) {
  if (src === 'comp') { if (C.comp) { C.comp.status = t; renderCrewSoon(); } return; }
  $c('cStatus').textContent = t; C.status = t; renderCrewSoon();
}
function handle(ev, src = 'main') {
  const box = src === 'comp' ? C.comp : C;
  if (!box) return;
  if (ev.seq) { if (ev.seq <= box.lastSeq) return; box.lastSeq = ev.seq; }
  liveRender = true; curProv = provFor(src);
  try { handleEvent(ev, src); } finally { liveRender = false; curProv = null; }
}
// Is what's being replayed already in the feed, whole? Its deltas come one after another, so it's looked for once.
function itemDone(id) {
  if (!id) return false;
  if (C.lastItem !== id) {
    C.lastItem = id;
    const hit = BLOCKS.get(`bid:${id}`);
    C.lastItemDone = !!(hit && $c('cFeed').contains(hit));
  }
  return C.lastItemDone;
}
function handleEvent(ev, src) {
  const feed = $c('cFeed');
  const comp = src === 'comp';
  switch (ev.kind) {
    case 'state': {
      if (ev.state !== 'busy') cardsOf('.stuck-card', src).forEach(x => x.remove());
      const was = comp ? C.comp.state : C.state;
      if (comp) { C.comp.state = ev.state; if (ev.state !== 'busy') C.comp.status = ''; renderCrew(); syncSend(); }
      else { setState(ev.state); if (ev.state !== 'busy') { $c('cStatus').textContent = ''; C.status = ''; } renderCrew(); }
      if (was === 'busy' && ev.state === 'ready') landed(src);
      if ((was === 'busy' || was === 'waiting') && ev.state === 'ready' && typeof flushChatQueue === 'function') flushChatQueue(C.key);
      break;
    }
    case 'model': {
      C.mi[src] = ev;
      if (!comp) applyStartPreset();
      if (!comp) { C.model = modelLabel(ev); $c('cModel').textContent = C.model; }
      renderCrew(); renderLedgerSoon();
      if (pickShows(src)) renderPick();
      break;
    }
    case 'init':
      if (comp) { C.comp.sessionId = ev.sessionId; break; }
      setTimeout(syncFav, 0);
      if (ev.sessionId && ev.sessionId !== C.sessionId) setTimeout(loadRelated, 0);   // now its issue or PR can be found by it
      C.sessionId = ev.sessionId || C.sessionId;
      if (ev.permissionMode) setMode(ev.permissionMode);
      C.model = modelName(ev.model);
      $c('cModel').textContent = C.model;
      renderLedgerSoon();
      break;
    case 'status': if (ev.permissionMode && !comp) setMode(ev.permissionMode); if (ev.permissionMode && comp && C.comp) { C.comp.mode = ev.permissionMode; renderCrewSoon(); } if (ev.status === 'compacting') setStatus(src, 'Summarizing the conversation…'); if (ev.text) setStatus(src, ev.text); break;
    case 'plan': L.plans[provFor(src)] = ev.steps || []; renderLedgerSoon(); break;
    case 'context': setCtx(src, ev); break;
    case 'review': if (!comp) renderReview(ev); break;
    case 'reviewloop': if (!comp) reviewLoopEvent(ev); break;
    case 'planfirst': if (!comp) renderPlanFirst(ev); break;
    case 'limit': renderLimit(ev, src); break;
    case 'resumeat': renderResumeAt(ev, src); break;
    case 'stuck': renderStuck(ev, src); break;
    case 'mcp': renderMcpCard(ev, src); break;
    case 'changes':
      renderChanges(ev, src);
      if (liveRender && window.GitWorkUI && C.info && C.info.cwd) GitWorkUI.refresh(C.info.cwd, { fresh: true });
      break;
    case 'undone': renderUndone(ev, src); break;
    case 'unsent': if (!comp) restoreUnsent(ev); break;
    case 'user':
      if (feed.firstElementChild?.classList.contains('c-welcome')) feed.firstElementChild.remove();
      else if (feed.firstElementChild?.nextElementSibling?.classList.contains('c-welcome')) feed.firstElementChild.nextElementSibling.remove();
      if (window.ChatReading?.holding()) withStick(() => renderItem(feed, ev, true));
      else { renderItem(feed, ev, true); toBottomSoon(); }
      break;
    // A message that's already showing has been given its turn: a page of history won't show it again.
    case 'user_turn': {
      const d = feed.querySelector(`.umsg[data-sq="${CSS.escape(`${provFor(src)}:${ev.userSeq}`)}"]`);
      if (!d || !ev.userBatch) break;
      const batch = `${provFor(src)}:${ev.userBatch}`;
      // (A page of history may have shown it while this was on its way.)
      if (feed.querySelector(`.umsg[data-item][data-batch="${CSS.escape(batch)}"]:not([data-clipped])`)) d.remove();
      else d.dataset.batch = batch;
      break;
    }
    // "Both": your message went to this one first; the other picks it up when it's done.
    case 'handoff':
      C.handoff = ev.state === 'waiting' ? ev.to : null;
      if (ev.state === 'waiting') markBoth(ev.to);
      if (ev.state === 'sent' && liveRender) { C.passedAt = Date.now(); setTimeout(renderRelay, 1400); }
      renderCrew(); break;
    case 'stream_start': if (!itemDone(ev.itemId)) withStick(() => part(feed, ev.mid)); break;
    case 'delta':
      if (liveRender) speedDone('reply');
      if (ev.thinking) { setStatus(src, 'Thinking…'); if (ev.text && !itemDone(ev.itemId)) thinkDelta(feed, ev.mid, ev.text); break; }
      if (itemDone(ev.itemId)) break;   // a page of history already has this one, finished
      settleThink();
      setStatus(src, comp ? 'Writing…' : '');
      part(feed, ev.mid);
      C.liveText[ev.mid] = (C.liveText[ev.mid] || '') + ev.text;
      if (!C.liveTimer) { const n = C.liveText[ev.mid].length; C.liveTimer = setTimeout(flushLive, n > 60000 ? 900 : n > 8000 ? 250 : 90); }
      break;
    case 'assistant': {
      delete C.liveText[ev.mid];
      withStick(() => {
        renderItem(feed, ev, true);
        const p = ev.mid ? PARTS.get(ev.mid) : null;
        const lv = (p && feed.contains(p) ? p : feed.querySelector(`.part[data-mid="${CSS.escape(ev.mid)}"]`))?.querySelector('.live');
        if (lv) lv.innerHTML = '';
      });
      break;
    }
    case 'tool_start': setStatus(src, `Using ${ev.name}…`); break;
    case 'tool_progress': {
      const tool = lastTool(feed, ev.toolUseId);
      if (tool) stepProgress(tool, ev.seconds);
      setStatus(src, `${ev.name || 'Tool'} running, ${ev.seconds}s`);
      break;
    }
    case 'tool_result': withStick(() => setToolResult(feed, ev.toolUseId, ev.result, ev.at)); break;
    case 'notice': withStick(() => renderItem(feed, ev, true)); break;
    case 'permission': addPermission(ev, src); break;
    case 'permission_cancel': case 'permission_done': removePermission(ev.requestId, src, ev.at); break;
    case 'result':
      // When its last reply finished: what you sent after it hasn't been answered (ui/chat-limits.js unansweredToClaude).
      if (src === 'main') C.lastResult = { key: C.key, at: Date.parse(ev.at) || Date.now() };
      setStatus(src, '');
      settleThink();
      foldSteps(src);
      if (!ev.ok && Date.now() - C.interruptedAt > 8000 && (ev.errors.length || ev.text)) {
        withStick(() => renderItem(feed, { kind: 'notice', level: 'warning', text: ev.text || ev.errors.join('\n') || `${PROV_NAME[provFor(src)]} stopped with an error.` }));
      }
      if (liveRender && window.GitWorkUI && C.info && C.info.cwd) GitWorkUI.refresh(C.info.cwd, { fresh: true });
      break;
    case 'ended': {
      if (comp) {
        // The helper stopping doesn't end the Claude chat; your next message to Codex starts it again.
        C.comp.ended = true; C.comp.state = 'ended'; if (C.comp.es) C.comp.es.close();
        stepsStop(lastTurnOf(provFor(src)));
        for (const card of $c('cPending').querySelectorAll('.perm')) if (card._src === 'comp' && (!card._kind || card._kind === partnerProv())) card.remove();
        if (!ev.stopped) withStick(() => renderItem(feed, { kind: 'notice', level: 'info', text: `${PROV_NAME[partnerProv()]} stopped. Your next message to ${PROV_NAME[partnerProv()]} starts it again.` }));
        renderCrew(); syncSend();
        break;
      }
      setState('ended');
      stepsStop(lastTurnOf(C.provider));   // its steps' clocks stop with it
      // The Codex helper may still be running and waiting on you; keep its cards.
      for (const card of $c('cPending').querySelectorAll('.perm')) if (card._src !== 'comp') card.remove();
      const tool = { codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini' }[C.provider] || 'Claude Code';
      const why = ev.stopped ? 'This chat was stopped.' : ev.code ? `${tool} stopped unexpectedly.` : `${tool} finished and closed this chat.`;
      withStick(() => feed.insertAdjacentHTML('beforeend', `<div class="ended"><p><b>${why}</b> Your conversation is saved; start it again to keep going.</p>${ev.detail ? `<pre class="t-out err">${esc(ev.detail)}</pre>` : ''}<button type="button" class="btn prime" data-c="restart">Start again</button></div>`));
      toBottom();
      break;
    }
    case 'background': { const box = src === 'comp' ? C.comp : C; if (box) box.background = ev.tasks || []; if (src !== 'comp') setState(C.state); renderCrew(); break; }
    default: break;
  }
}

/* ---------- permissions & questions ---------- */
// Each is the one decision control (ui/decision.js), as on the hub: the same words, default and Deny.
function addPermission(p, src = 'main') {
  // Allowed by itself (Full access for every agent, lib/chat.js autoAllowed): no card to flash, nothing to take focus.
  if (p.autoAllowed) return;
  const box = $c('cPending');
  if (box.querySelector(`[data-req="${CSS.escape(`${src}:${p.requestId}`)}"]`)) return;
  const card = document.createElement('div');
  const prov = provFor(src);
  card._src = src; card._kind = compKind(src);
  const d = Decision.shape(p, { provider: prov, key: keyOfCard(card, src) || '' });
  // On a phone it reads as its own screen: whose project, the question, the exact command (with Copy),
  // and the two answers in thumb reach, Always allow kept small beneath them.
  const proj = typeof projectOf === 'function' ? projectOf({ cwd: C.info && C.info.cwd, folder: C.folder }) : null;
  const dec = Decision.parts(d, { density: 'chat', crest: proj ? crestHtml(proj, 22) : '', where: C.folder });
  card.className = `perm ${prov === 'codex' ? 'codex' : ''}${d.question ? ' ask' : ''}${liveRender ? ' arrive' : ''}`;
  card.dataset.req = `${src}:${p.requestId}`;
  card.dataset.dec = d.requestId;
  if (d.key) card.dataset.decKey = d.key;
  card.innerHTML = dec.body + dec.foot;
  card._p = p;
  box.appendChild(card);
  const tool = lastTool($c('cFeed'), p.toolUseId);
  if (tool) { stepWait(tool); tool.querySelector('.t-time').className = 't-time'; tool.querySelector('.t-time').textContent = 'waiting for you'; }
  if (nearBottom()) toBottom(); else noteUnseen();
  // Only when nothing else has the keyboard: a keystroke meant for the message box (or anything else) must
  // never approve a step.
  // (A card that comes back with Deny's note open, as reopening a chat replays it, puts the keyboard in the note,
  // never on the note's own Deny, where one Enter would send it.)
  if (Decision.mayTakeFocus()) (card.querySelector('.dec-note:not([hidden]) .dec-why') || card.querySelector('.dec-b:not([hidden]) .btn.gilt:not([hidden])') || card.querySelector('.dec-b:not([hidden]) button:not([hidden])') || card.querySelector('button:not([hidden])')).focus({ preventScroll: true });
}
function removePermission(id, src = 'main', at = null) {
  const c = $c('cPending').querySelector(`[data-req="${CSS.escape(`${src}:${id}`)}"]`);
  if (!c) return;
  // Answered: that step's clock starts now.
  const tool = c._p && c._p.toolUseId ? lastTool($c('cFeed'), c._p.toolUseId) : null;
  if (tool) stepResume(tool, at);
  c.remove();
}
function clearPermissions() { $c('cPending').innerHTML = ''; }

// What the chat does around a decision on one of its cards: it answers as the card's own assistant (its
// partner's cards go to the partner), and a request answered somewhere else meanwhile just goes.
function permHooks(card) {
  return { key: () => keyOfCard(card, card._src), stale: () => removePermission(card._p.requestId, card._src) };
}
// A press on a card's button (or Enter in its note, as 'deny-send').
function answer(el, as) {
  const card = el.closest('.perm');
  return card ? Decision.press(el, permHooks(card), as) : undefined;
}

/* ---------- context: how full each one's context window is ---------- */
// 0 to 1: how close the chat is to summarizing itself (Claude Code does it at autoAt; Codex when it's full).
const ctxFill = c => (c && c.max ? Math.min(1, c.used / (c.autoAt || c.max)) : null);
const ctxClass = f => (f >= 0.85 ? 'full' : f >= 0.6 ? 'warm' : '');
const kTok = n => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
function ctxLine(src) {
  const c = C.ctx[src]; if (!c) return '';
  return `${Math.round(ctxFill(c) * 100)}% full · ${kTok(c.used)} of ${kTok(c.autoAt || c.max)} tokens`;
}
function setCtx(src, c) {
  C.ctx[src] = c;
  renderCrewSoon(); renderLedgerSoon();
  if (pickShows(src)) renderPick();
  if (ctxFill(c) >= 0.85) ctxWarn(src);
  else $c('cFeed').querySelectorAll(`.ctx-warn[data-src="${src}"]`).forEach(x => x.remove());
}
// Once per chat, as it gets close: summarizing at a good moment beats it happening mid-task.
function ctxWarn(src) {
  if (C.ctxWarned[src] || C.watch) return;
  C.ctxWarned[src] = true;
  const name = PROV_NAME[provFor(src)];
  withStick(() => $c('cFeed').insertAdjacentHTML('beforeend', `<div class="ctx-warn ${provFor(src)}" data-src="${src}" role="status">
    <div class="ctx-warn-copy"><p class="ctx-warn-title"><b>${src === 'comp' ? `${name}’s side of this chat` : 'This chat'} is getting full</b><span>${esc(ctxLine(src))}</span></p>
    <p>${name} will summarize the conversation by itself soon, maybe in the middle of a task. Summarizing now, between tasks, keeps what matters.</p></div>
    <button type="button" class="btn" data-c="compact" data-src="${src}"${src === 'comp' ? ` data-kind="${partnerProv()}"` : ''}>Summarize now</button></div>`));
  if (nearBottom()) toBottom(); else noteUnseen();
}
async function compactNow(src, kind) {
  const them = kind ? C.comps[kind] : src === 'comp' ? C.comp : null;
  const key = them ? them.key : keyFor(src); if (!key) return;
  const st = src === 'comp' ? them && them.state : C.state;
  if (st !== 'ready') { toast(`${PROV_NAME[provFor(src)]} is busy. Summarize once it’s done.`); return; }
  closePick();
  await api('/api/chat/compact', { key });
  $c('cFeed').querySelectorAll(`.ctx-warn[data-src="${src}"]`).forEach(x => x.remove());
  C.ctxWarned[src] = false;
}

/* ---------- the crew: who your next message goes to, what each is doing, and each one's model ---------- */
let crewTimer = null;
function renderCrewSoon() { if (!crewTimer) crewTimer = setTimeout(() => { crewTimer = null; renderCrew(); }, 120); }
function crewPill(src) {
  const prov = provFor(src);
  const mi = C.mi[src];
  const st = src === 'comp' ? (C.comp && !C.comp.ended ? C.comp.state : 'off') : C.state;
  const busy = st === 'busy' || st === 'starting' || st === 'waiting';
  const status = src === 'comp' ? C.comp && C.comp.status : '';
  const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '');
  const label = mi ? `${modelLabel(mi)}${mi.effort ? ` ${cap(mi.effort)}` : ''}` : src === 'comp' && st === 'off' ? '' : '…';
  const on = duo() ? (src === 'comp' ? (C.target === 'comp' && C.focus === prov) : C.target === src) || groupNow().includes(prov) : true;
  const bgList = (src === 'comp' ? C.comp && C.comp.background : C.background) || [];
  const sub = st === 'waiting' ? 'needs your OK' : src === 'comp' && C.handoff === prov ? 'up next…' : busy && status ? status : st === 'ready' && bgList.length ? 'working in the background' : label;
  const mode = src === 'comp' ? compModeLabel() : '';
  // The partner's own account: how much room it has (the lead's is in the header).
  const acct = src === 'comp' && C.comp ? C.comp.accountId : null, room = acct ? usageLine(acct, { short: true }) : '';
  const left = acct ? roomLeft(acct) : null;
  const tip = (on ? `${PROV_NAME[prov]}: choose its model, effort${src === 'comp' && C.comp && C.comp.modes ? ' and what it may do' : ''}` : `Send your next message to ${PROV_NAME[prov]}${duo() ? ' (Ctrl+.)' : ''}`)
    + (st === 'ready' && bgList.length ? `\nIn the background: ${bgList.map(t => t.description).join('; ')}` : '')
    + (mode ? `\nMay: ${mode}` : '')
    + (room ? `\nRoom: ${room}` : '')
    + (C.ctx[src] ? `\nContext: ${ctxLine(src)}` : '');
  const f = ctxFill(C.ctx[src]);
  const ring = f === null ? '' : `<span class="crew-ctx ${ctxClass(f)}" style="--p:${Math.round(f * 100)}" aria-hidden="true"></span>`;
  return `<button type="button" class="crew ${prov}${on ? ' on' : ''}${busy ? ' busy' : ''}${st === 'waiting' ? ' waiting' : ''}" data-crew="${src}"${src === 'comp' ? ` data-kind="${prov}"` : ''} aria-pressed="${on}" title="${esc(tip)}">
      <span class="crew-dot" aria-hidden="true"></span><span class="crew-n">${PROV_NAME[prov]}</span><span class="crew-m">${esc(sub)}</span>${mode && !busy && st !== 'waiting' && !['agent', 'default'].includes(C.comp && C.comp.mode) ? `<span class="crew-mode">${esc(mode)}</span>` : ''}${left !== null && left <= 25 ? `<span class="crew-room${left <= 5 ? ' low' : ''}" title="${esc(room)}">${left}%<span class="cr-l"> left</span></span>` : ''}${ring}${on ? '<span class="crew-caret" aria-hidden="true">▾</span>' : ''}</button>`;
}
// The partner's permission mode, by its own label ("Ask before acting", Codex's "Agent", …).
// Percent left on an account's tightest window, or null when it isn't known.
function roomLeft(id) { const u = usageOf(id); const b = u && u.data && u.data.available ? binding(u) : null; return b ? b.left : null; }
function compModeLabel() {
  const c = C.comp; if (!c || !c.mode) return '';
  return ((c.modes || []).find(m => m.value === c.mode) || {}).label || MODE_LABELS[c.mode] || c.mode;
}
async function setCompMode(mode) {
  const c = C.comp; if (!c || !c.key) return;
  await api('/api/chat/mode', { key: c.key, mode });
  c.mode = mode; renderCrew();
  toast(`${PROV_NAME[partnerProv()]}: ${compModeLabel()}.`, 2000);
}
function renderCrew() {
  const box = $c('cCrew'); if (!box) return;
  if (C.watch || !C.key) { box.innerHTML = ''; box._h = ''; return; }
  const two = duo();
  const many = crewKinds().length > 1;
  // Together: one button for working as a group (who, in what order, and how), always in the row.
  const tg = C.target === 'both' || C.target === 'plan', ks = groupKinds(), plan = C.target === 'plan', at = tg && !plan && groupHow() === 'parallel';
  const who = plan ? ks.slice(0, 2) : ks;
  const word = plan ? 'Plan first' : at ? 'At once' : 'Together';
  const together = `<button type="button" class="crew both together${tg ? ' on' : ''}" data-crew="together" aria-haspopup="dialog" aria-expanded="${!!$c('cTogether') && !$c('cTogether').hidden}" title="${tg ? `${at ? 'At the same time' : word}: ${who.map(k => PROV_NAME[k]).join(at ? ' and ' : ', then ')}. Click to change who, or to write to one again.` : 'Work together: pick which of them take your next message, and whether they take turns, work at the same time or plan first'}"><span class="crew-n">${word}</span>${tg ? `<span class="crew-m">${esc(who.map(k => PROV_NAME[k]).join(at ? ' + ' : ' → '))}</span>` : ''}<span class="crew-caret" aria-hidden="true">▾</span></button>`;
  // Drawn only when something in it changed: while a reply streams this runs several times a second,
  // and redrawing the same pills would also drop a tooltip or hover under the pointer.
  const crewHtml = crewPill('main') + (two ? crewKinds().map(k => withComp(k, () => crewPill('comp'))).join('') + together : '');
  if (box._h !== crewHtml) { box.innerHTML = crewHtml; box._h = crewHtml; }
  box.classList.toggle('duo', two);
  renderRelay();
  // One span per hint, so a narrow chat breaks the line between hints, never inside one.
  const hints = ['Enter sends', 'Shift+Enter new line', '/ prompts', '<b>/model</b>', ...(two ? [`${crewKinds().map(k => `<b>@${k}</b>`).join(', ')} or <b>@${many ? 'all' : 'both'}</b>`, '<b>Ctrl+.</b> switches'] : []), 'Esc twice stops'];
  $c('cHint').innerHTML = hints.map(h => `<span>${h}</span>`).join(' · ');
  if (!two && C.target !== 'main') setTarget('main');
}
function setTarget(t, focus = true) {
  if (!C.focus) C.focus = partnerProv();   // the one of the others in view
  C.target = duo() && (t === 'comp' || t === 'both' || t === 'plan') ? t : 'main';
  const mate = PROV_NAME[partnerProv()];
  const ks = groupKinds(), A = PROV_NAME[ks[0]], B = PROV_NAME[ks[1]];
  const name = C.target === 'both' ? sayAnd(ks) : C.target === 'plan' ? `${A} and ${B}` : PROV_NAME[provFor(C.target)];
  $c('cText').placeholder = C.target === 'comp' ? ({ Codex: 'Ask Codex… an image, a quick test, a second opinion', Cursor: 'Ask Cursor…', Gemini: 'Ask Gemini… a draft, a picture read, a second opinion' }[mate] || 'Ask Claude… a plan, a review, a second opinion')
    : C.target === 'both' && groupHow() === 'parallel' ? `At the same time: say who does what, like “${A}: the code. ${B}: the images.”…`
    : C.target === 'both' ? `Write to ${name}: ${A} answers, then ${ks.slice(1).map(k => PROV_NAME[k]).join(', then ')}, each building on the last…`
    : C.target === 'plan' ? `Plan first: what should be done? ${A} drafts a plan, ${B} checks it, then you pick who builds…` : `Write to ${name}…`;
  $c('cText').setAttribute('aria-label', `Message ${name}`);
  renderCrew(); syncSend(); closePick();
  if (focus) $c('cText').focus();
}

/* ---------- Together: which of them take your next message, in what order, and how ---------- */
// "Claude", "Claude and Codex", "Claude, Codex and Gemini".
const sayAnd = ks => (ks.length > 1 ? `${ks.slice(0, -1).map(k => PROV_NAME[k]).join(', ')} and ${PROV_NAME[ks[ks.length - 1]]}` : PROV_NAME[ks[0]] || '');
// Everyone who can be in it: this chat's own assistant, then the others that are set up.
const togetherAll = () => [C.provider, ...crewKinds()];
// The ones your next message goes to as a group (none when it's to one of them).
const groupNow = () => (C.target === 'plan' ? groupKinds().slice(0, 2) : C.target === 'both' ? groupKinds() : []);
// The last group you picked (any chat), so the next one starts from it.
const savedGroup = () => { try { return JSON.parse(store('together') || 'null'); } catch { return null; } };
// The ones picked, in the order they answer: everyone, the chat's own first, until you choose.
function groupKinds() {
  const all = togetherAll(), g = ((C.group || savedGroup() || {}).kinds || []).filter(k => all.includes(k));
  return g.length >= 2 ? g : all;
}
// How the group works: take turns, at the same time (parallel) or plan first.
const HOWS = ['turns', 'parallel', 'plan'];
const groupHow = () => { const h = (C.group || savedGroup() || {}).how; return HOWS.includes(h) ? h : 'turns'; };
const Tg = { draft: null };
function openTogether() {
  if (!$c('cTogether')) return;
  closePick();
  Tg.draft = { kinds: groupKinds().slice(), how: C.target === 'plan' ? 'plan' : groupHow() };
  renderTogether();
  $c('cTogether').hidden = false;
  renderCrew();
  $c('cTogether').querySelector('[data-tg]')?.focus();
}
function closeTogether(refocus = false) {
  const p = $c('cTogether'); if (!p || p.hidden) return false;
  p.hidden = true; renderCrew();
  if (refocus) $c('[data-crew="together"]')?.focus();
  return true;
}
function renderTogether() {
  const d = Tg.draft, ks = d.kinds, n = ks.length, plan = d.how === 'plan', at = d.how === 'parallel';
  const kept = typeof keepOf === 'function' && C.key ? keepOf(C.key) : null;
  // Each one's part: in turn (first, second…), at once (all on their own part), or in a plan.
  const role = i => (at ? 'works on its own part, at the same time'
    : i === 0 ? (plan ? 'drafts the plan' : 'answers first')
      : plan ? (i === 1 ? 'checks the plan' : 'sits out a plan (only two take part)')
        : `answers ${['', 'second', 'third'][i] || 'next'}, building on ${i === 1 ? PROV_NAME[ks[0]] : 'the ones before'}`);
  const row = k => {
    const i = ks.indexOf(k), on = i >= 0;
    return `<button type="button" role="checkbox" aria-checked="${on}" class="tg-row ${k}" data-tg="${k}" ${on ? `data-n="${at ? '✓' : i + 1}"` : ''}>
      <b>${PROV_NAME[k]}${k === C.provider ? ' <span class="tg-own">this chat’s own</span>' : ''}</b><small>${on ? role(i) : 'not in this one'}</small>${on && i > 0 && !at ? `<span class="tg-up" data-tgup="${k}" role="button" tabindex="0" title="Answer earlier" aria-label="Move ${PROV_NAME[k]} earlier">↑</span>` : ''}</button>`;
  };
  const note = n < 2 ? 'Tick at least two.'
    : plan ? `${PROV_NAME[ks[0]]} drafts a plan (no changes yet), ${PROV_NAME[ks[1]]} checks it, then you pick who builds it.`
      : at ? `${sayAnd(ks)} all start on your message at once, each on its own part. Say who does what, like “${PROV_NAME[ks[0]]}: the save code. ${PROV_NAME[ks[1]]}: the menu icons.” They’re told not to edit each other’s files. Uses room on each one’s account.`
        : `${sayAnd(ks)} take your message in turn: each sees the answers before theirs and builds on them, and they never edit files at the same time. Uses room on each one’s account.`;
  $c('cTogether').innerHTML = `<p class="mp-h">Who works together${at ? '' : ' <i class="tg-hint">· in the order you tick them</i>'}</p>
    <div class="tg-list">${togetherAll().map(row).join('')}</div>
    <p class="mp-h">How</p>
    <div class="mp-eff tg-how" role="radiogroup" aria-label="How they work"><button type="button" role="radio" aria-checked="${d.how === 'turns'}" data-tghow="turns">Take turns</button><button type="button" role="radio" aria-checked="${at}" data-tghow="parallel">At the same time</button><button type="button" role="radio" aria-checked="${plan}" data-tghow="plan">Plan first</button></div>
    <p class="mp-note">${esc(note)}</p>
    <div class="tg-act"><button type="button" class="btn prime sm" data-tgact="use" ${n < 2 ? 'disabled' : ''}>Write to ${n >= 2 ? esc(sayAnd(plan ? ks.slice(0, 2) : ks)) : 'them'}</button><button type="button" class="btn quiet sm" data-tgact="keep">${kept ? `⟳ Working until ${esc(keepClock(kept.until))}` : '⟳ Keep them working…'}</button>${C.target === 'both' || C.target === 'plan' ? `<button type="button" class="btn quiet sm" data-tgact="off">Back to ${PROV_NAME[C.provider]} only</button>` : ''}</div>`;
}
// A click in the Together picker: who's in (in order), how, and Use, Keep working or Off.
function togetherClick(t) {
  const d = Tg.draft; if (!d) return false;
  const up = t.closest('[data-tgup]');
  if (up) { const i = d.kinds.indexOf(up.dataset.tgup); if (i > 0) [d.kinds[i - 1], d.kinds[i]] = [d.kinds[i], d.kinds[i - 1]]; renderTogether(); $c('cTogether').querySelector(`[data-tg="${up.dataset.tgup}"]`)?.focus(); return true; }
  const r = t.closest('[data-tg]');
  if (r) { const k = r.dataset.tg, i = d.kinds.indexOf(k); if (i >= 0) d.kinds.splice(i, 1); else d.kinds.push(k); renderTogether(); $c('cTogether').querySelector(`[data-tg="${k}"]`)?.focus(); return true; }
  const h = t.closest('[data-tghow]');
  if (h) { d.how = h.dataset.tghow; renderTogether(); return true; }
  const a = t.closest('[data-tgact]');
  if (!a) return false;
  if (a.dataset.tgact === 'off') { closeTogether(); setTarget('main'); return true; }
  if (a.dataset.tgact === 'keep') { closeTogether(); openKeepDialog({ how: d.how === 'parallel' ? 'parallel' : 'turns' }); return true; }
  if (d.kinds.length < 2) return true;
  C.group = { kinds: d.kinds.slice(), how: d.how };
  store('together', JSON.stringify(C.group));
  closeTogether();
  setTarget(d.how === 'plan' ? 'plan' : 'both');
  return true;
}

// The model picker: quick picks (a model and an effort in one tap), every model the chat's tool
// offers, and its effort levels. On a phone it's a sheet from the bottom of the screen.
const Pick = { src: null };
const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const PRESETS = {
  claude: [
    { id: 'quick', name: 'Quick', glyph: '➤', note: 'Fast answers, small jobs', want: ['haiku'], effort: 'low' },
    { id: 'balanced', name: 'Balanced', glyph: '◐', note: 'Everyday work', want: ['sonnet'], effort: 'medium' },
    { id: 'deep', name: 'Deep', glyph: '◆', note: 'Hard problems, big changes', want: ['opus', 'default'], effort: 'high' },
    { id: 'max', name: 'Max', glyph: '✦', note: 'The toughest tasks', want: ['fable', 'opus'], effort: 'max' },
  ],
  codex: [
    { id: 'quick', name: 'Quick', glyph: '➤', note: 'Fast answers, quick tests', want: [/luna/], effort: 'low' },
    { id: 'balanced', name: 'Balanced', glyph: '◐', note: 'Everyday work', want: [/sol/], effort: 'medium' },
    { id: 'deep', name: 'Deep', glyph: '◆', note: 'Images, hard problems', want: ['@default'], effort: 'high' },
    { id: 'max', name: 'Max', glyph: '✦', note: 'Everything it has', want: ['@default'], effort: 'max' },
  ],
  gemini: [
    { id: 'quick', name: 'Quick', glyph: '➤', note: 'Fast answers, quick lookups', want: [/flash-lite/, /flash/], effort: 'low' },
    { id: 'balanced', name: 'Balanced', glyph: '◐', note: 'Everyday work', want: [/flash/, '@default'], effort: 'medium' },
    { id: 'deep', name: 'Deep', glyph: '◆', note: 'Hard problems, big changes', want: [/pro.*medium/, /pro/, '@default'], effort: 'high' },
    { id: 'max', name: 'Max', glyph: '✦', note: 'Deepest thinking', want: [/pro.*high/, /pro/, '@default'], effort: 'high' },
  ],
};
// The presets this chat's tool can actually do, each resolved to a model it offers and the
// nearest effort that model supports.
function presetsFor(src) {
  const mi = C.mi[src]; if (!mi || !mi.models) return [];
  const out = [];
  for (const p of PRESETS[provFor(src)] || []) {
    let m = null;
    for (const w of p.want) {
      m = w === '@default' ? mi.models.find(x => x.isDefault) || mi.models[0]
        : w instanceof RegExp ? mi.models.find(x => w.test(x.value)) : mi.models.find(x => x.value === w);
      if (m) break;
    }
    if (!m) continue;
    const efforts = m.efforts && m.efforts.length ? m.efforts : mi.efforts || [];
    let effort = efforts.includes(p.effort) ? p.effort : null;
    if (!effort && efforts.length) {
      const want = EFFORT_ORDER.indexOf(p.effort);
      effort = efforts.slice().sort((a, b) => Math.abs(EFFORT_ORDER.indexOf(a) - want) - Math.abs(EFFORT_ORDER.indexOf(b) - want))[0];
    }
    out.push({ ...p, model: m.value, label: m.label, effort });
  }
  return out;
}
// A model picked in New chat (Quick, Balanced, Deep, Max): put on once the new chat knows its models, once,
// and only in that chat.
function applyStartPreset() {
  const sp = C.startPreset; if (!sp || sp.key !== C.key) return;
  const mi = C.mi.main; if (!mi || !mi.models) return;
  C.startPreset = null;
  const p = presetsFor('main').find(x => x.id === sp.id); if (!p) return;
  if (mi.model === p.model && (!p.effort || mi.effort === p.effort)) return;
  pickModel('main', { model: p.model, ...(p.effort ? { effort: p.effort } : {}) }).catch(err => toast(`Couldn’t switch to ${p.name}: ${err.message}`, 5000));
}
const isPhone = () => matchMedia('(max-width: 760px)').matches;
// News from one of the crew only redraws the picker if it's that one's page that's open.
const pickShows = src => Pick.src === src && !$c('cPick').hidden && (src !== 'comp' || !C.focus || partnerProv() === C.focus);
function closePick() {
  const b = $c('cPick');
  if (b && !b.hidden) {
    const back = b.contains(document.activeElement) ? Pick.from || $c(`[data-crew="${Pick.src}"]`) : null;
    b.hidden = true; Pick.src = null; document.body.classList.remove('sheet-open');
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }
  Pick.from = null;
  const bk = $c('pickBack'); if (bk) bk.hidden = true;
}
async function openPick(src) {
  if (!Pick.from) Pick.from = document.activeElement;
  Pick.src = src;
  if (src === 'comp' && (!C.comp || C.comp.ended)) { renderPick(); try { await ensureCompanion(); } catch (err) { closePick(); throw err; } }
  renderPick();
  // The keyboard goes into the picker: to the choice in use.
  const box = $c('cPick');
  (box.querySelector('.mp-preset[aria-checked="true"], .mp-list [aria-checked="true"]') || box.querySelector('button'))?.focus({ preventScroll: true });
}
function renderPick() {
  const box = $c('cPick'); const src = Pick.src; if (!src) return;
  const mi = C.mi[src]; const name = PROV_NAME[provFor(src)];
  // With partners available, one picker sets any crew member: tabs at the top.
  const pickTab = (prov, on, tmi, tabSrc, kind) => `<button type="button" role="tab" class="${prov}" aria-selected="${on}" data-picksrc="${tabSrc}"${kind ? ` data-kind="${kind}"` : ''}>${PROV_NAME[prov]}<small>${esc(tmi ? `${modelLabel(tmi)}${tmi.effort ? ` · ${tmi.effort}` : ''}` : kind ? 'not started' : '…')}</small></button>`;
  const tabs = duo() ? `<div class="mp-tabs" role="tablist">${pickTab(C.provider, src === 'main', C.mi.main, 'main')}${crewKinds().map(k => pickTab(k, src === 'comp' && partnerProv() === k, withComp(k, () => C.mi.comp), 'comp', k)).join('')}</div>` : '';
  const top = `<div class="mp-top"><span class="mp-grab" aria-hidden="true"></span>${tabs || `<p class="mp-title">${name}’s model</p>`}<button type="button" class="mp-done" data-pickdone>Done</button></div>`;
  const cx = C.ctx[src], cf = ctxFill(cx);
  const busyNow = (src === 'comp' ? C.comp && C.comp.state : C.state) !== 'ready';
  const ctxRow = cx ? `<div class="mp-ctx"><p class="mp-h"><span class="mp-t">Context</span><span>${esc(ctxLine(src))}</span></p>
      <div class="mp-ctxbar ${ctxClass(cf)}" role="meter" aria-label="How full the context is" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(cf * 100)}"><i style="width:${Math.round(cf * 100)}%"></i></div>
      <div class="mp-ctxrow">${cx.parts && cx.parts.length ? `<p class="mp-ctxparts">${cx.parts.map(p => `${esc(p.name)} ${kTok(p.tokens)}`).join(' · ')}</p>` : '<p class="mp-ctxparts">Summarizing keeps the gist and frees room.</p>'}
      <button type="button" class="btn sm" data-c="compact" data-src="${src}" ${busyNow ? 'disabled title="Wait for the reply to finish"' : ''}>Summarize now</button></div></div>` : '';
  if (!mi || !mi.models || !mi.models.length) box.innerHTML = `${top}<p class="mp-load"><span class="gen-spin" aria-hidden="true"></span>Asking ${name} which models it has…</p>${ctxRow}`;
  else {
    // Codex-style: one list of models with a check on the one in use, one row of effort, the
    // context at the bottom. Claude Code's dated and older models fold away.
    const cur = mi.models.find(m => m.value === mi.model);
    const efforts = (cur && cur.efforts && cur.efforts.length ? cur.efforts : mi.efforts) || [];
    const older = m => provFor(src) === 'claude' && /^claude-/.test(m.value);
    const check = '<svg class="mp-check" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7.4 5.8 10 11 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const row = m => `<button type="button" role="radio" aria-checked="${m.value === mi.model}" data-model="${esc(m.value)}"${m.description ? ` title="${esc(m.description)}"` : ''}><b>${esc(m.label)}</b>${m.description ? `<small>${esc(m.description)}</small>` : ''}${check}</button>`;
    const late = mi.models.filter(older);
    const cap = e => e[0].toUpperCase() + e.slice(1);
    box.innerHTML = `${top}
        <div class="mp-list" role="radiogroup" aria-label="${name} model">${mi.models.filter(m => !older(m)).map(row).join('')}
        ${late.length ? `<details class="mp-more" ${late.some(m => m.value === mi.model) ? 'open' : ''}><summary>Earlier models</summary>${late.map(row).join('')}</details>` : ''}</div>
        ${efforts.length ? `<p class="mp-h"><span class="mp-t">${provFor(src) === 'codex' ? 'Reasoning' : 'Effort'}</span></p><div class="mp-eff" role="radiogroup" aria-label="Effort">${efforts.map(e => `<button type="button" role="radio" aria-checked="${e === mi.effort}" data-effort="${esc(e)}">${esc(cap(e))}</button>`).join('')}</div>` : ''}
        ${mi.replyModel && mi.resolvedModel && mi.replyModel !== mi.resolvedModel && provFor(src) === 'claude' ? `<p class="mp-note">The last reply came from <b>${esc(modelName(mi.replyModel))}</b>.</p>` : ''}
        ${ctxRow}`;
  }
  box.classList.toggle('codex', provFor(src) === 'codex');
  const wasHidden = box.hidden;
  box.hidden = false;
  document.body.classList.toggle('sheet-open', isPhone());
  $c('pickBack').hidden = !isPhone();   // on a phone, a tap on the dimmed area closes it (and goes no further)
  if (wasHidden) box.scrollTop = 0;
}
async function pickModel(src, change) {
  const key = keyFor(src); if (!key) return;
  const r = await api('/api/chat/model', { key, ...change });
  C.mi[src] = { ...(C.mi[src] || {}), ...r };
  renderCrew(); renderPick(); renderLedgerSoon();
  if (src === 'main') { C.model = modelLabel(C.mi.main); $c('cModel').textContent = C.model; }
  toast(`${PROV_NAME[provFor(src)]}: ${modelLabel(C.mi[src])}${C.mi[src].effort ? `, ${C.mi[src].effort} effort` : ''}.`, 2200);
}
// "/model sonnet" or "/effort high" in the message box: switches without sending anything.
async function quickSwitch(kind, value) {
  const src = C.target === 'comp' && duo() ? 'comp' : 'main';
  if (src === 'comp') await ensureCompanion();
  const mi = C.mi[src];
  const v = value.toLowerCase();
  if (kind === 'effort') return pickModel(src, { effort: v });
  const list = (mi && mi.models) || [];
  const hit = list.find(m => m.value.toLowerCase() === v) || list.find(m => m.label.toLowerCase() === v)
    || list.find(m => m.label.toLowerCase().replace(/\s+/g, '').includes(v.replace(/\s+/g, ''))) || list.find(m => m.value.toLowerCase().includes(v));
  if (!hit && list.length) { toast(`${PROV_NAME[provFor(src)]} has no model called “${value}”. Click its name under the message box to see them all.`, 6000); return undefined; }
  return pickModel(src, { model: hit ? hit.value : value });
}

// Starts (or reconnects to) the Codex helper for this Claude chat.
function ensureCompanion(kind = partnerProv()) {
  const have = C.comps[kind];
  if (have && !have.ended) return Promise.resolve(have);
  const starting = C.compStarting || (C.compStarting = {});
  if (starting[kind]) return starting[kind];
  const gen = C.gen;
  starting[kind] = api('/api/chat/companion', { key: C.key, account: S.acct, kind })
    .then(info => { if (gen !== C.gen) throw new Error('You switched chats.'); attachComp(info); return C.comps[info.provider || kind]; })
    .finally(() => { delete starting[kind]; });
  return starting[kind];
}
// The others that show as pills: the ones in the chat (running, or from before), then (unless only
// those in the chat are asked for) every other assistant that's set up, ready to join.
function crewKinds({ inChat = false } = {}) {
  const out = [];
  const add = k => { if (k && k !== C.provider && !out.includes(k)) out.push(k); };
  for (const k of Object.keys(C.comps || {})) if (C.comps[k] && !C.comps[k].ended) add(k);
  for (const k of C.crewKinds || []) add(k);
  if (inChat) { if (!out.length && C.comp) add(C.comp.provider); if (!out.length) add(partnerProv()); return out; }
  add(partnerProv());
  for (const k of ['claude', 'codex', 'gemini', 'cursor']) if (kindReady(k)) add(k);
  return out.filter(k => kindReady(k) || (C.comps[k] && !C.comps[k].ended));
}
// Runs f as if `kind` were the partner in view (its pill, its events, its model picker): the partner
// code reads C.comp, C.mi.comp and C.ctx.comp, which point at that one meanwhile.
function withComp(kind, f) {
  const c = (C.comps || {})[kind] || null;
  if (C.mate === kind && C.comp === c) return f();
  if (C.comp) { C.comp.mi = C.mi.comp; C.comp.ctx = C.ctx.comp; }
  const keep = { comp: C.comp, mate: C.mate, mi: C.mi.comp, ctx: C.ctx.comp };
  C.comp = c; C.mate = kind; C.mi.comp = c ? c.mi || null : null; C.ctx.comp = c ? c.ctx || null : null;
  try { return f(); } finally {
    if (c) { c.mi = C.mi.comp; c.ctx = C.ctx.comp; }
    C.comp = keep.comp; C.mate = keep.mate; C.mi.comp = keep.mi; C.ctx.comp = keep.ctx;
  }
}
// Puts one of the others in view: the one you write to with its pill, Ctrl+. or @name.
function focusMate(kind) {
  if (!kind || kind === C.provider) return;
  if (C.comp) { C.comp.mi = C.mi.comp; C.comp.ctx = C.ctx.comp; }
  const c = C.comps[kind] || null;
  C.comp = c; C.mate = kind; C.focus = kind; C.mi.comp = c ? c.mi || null : null; C.ctx.comp = c ? c.ctx || null : null;
}
// Opening a duo chat: both chats replay what they've done so far. The two replays are held until each
// has finished and then played in time order, so the feed reads as one conversation (an event without
// a time of its own keeps its place after the one before it in its own chat).
const Merge = { on: false, q: { main: [] }, done: { main: false }, timer: null };
// kinds: the crew members whose replays are coming (true, for one partner of unknown kind).
function mergeStart(kinds) {
  clearTimeout(Merge.timer);
  const list = kinds === true ? ['comp'] : Array.isArray(kinds) ? kinds : [];
  Object.assign(Merge, { on: list.length > 0, q: { main: [] }, done: { main: false } });
  for (const k of list) { Merge.q[k] = []; Merge.done[k] = false; }
  if (list.length) Merge.timer = setTimeout(mergeFlush, 5000);   // a replay that never finishes doesn't hold the feed
}
// src 'main' for the chat's own; a crew member's events come with its kind.
function feedIn(ev, src, kind = null) {
  const q = kind && Merge.q[kind] ? kind : kind && Merge.q.comp ? 'comp' : src;
  if (Merge.on && Merge.q[q]) { Merge.q[q].push({ ev, kind }); return; }
  if (kind) withComp(kind, () => handle(ev, 'comp')); else handle(ev, src);
}
function replayed(src) { if (!Merge.on) return; Merge.done[src] = true; if (Object.values(Merge.done).every(Boolean)) mergeFlush(); }
function mergeFlush() {
  if (!Merge.on) return;
  Merge.on = false; clearTimeout(Merge.timer);
  const stamp = (list, src) => { let t = 0; return list.map((x, n) => { t = (x.ev.at && Date.parse(x.ev.at)) || t; return { ev: x.ev, kind: x.kind, t, n, src }; }); };
  // Each list keeps its own order; across them, the earliest next one goes first (a tie: the chat's own).
  const lists = Object.entries(Merge.q).map(([k, l]) => stamp(l, k === 'main' ? 'main' : 'comp'));
  const at = lists.map(() => 0), out = [];
  for (;;) {
    let best = -1;
    lists.forEach((l, i) => { if (at[i] < l.length && (best < 0 || l[at[i]].t < lists[best][at[best]].t)) best = i; });
    if (best < 0) break;
    out.push(lists[best][at[best]++]);
  }
  Merge.q = { main: [] };
  for (const x of out) { try { if (x.kind) withComp(x.kind, () => handle(x.ev, 'comp')); else handle(x.ev, x.src); } catch (err) { console.error(err); } }
}
function attachComp(info) {
  const kind = info.provider || partnerProv();
  const old = C.comps[kind];
  if (old && old.es) old.es.close();
  const slot = { background: info.background || [], provider: kind, mi: info.models && info.models.length ? info : null, ctx: info.context || null, key: info.key, state: info.state, startedAt: info.startedAt, bufferFrom: info.bufferFrom || null, sessionId: info.sessionId, lastSeq: 0, status: '', es: null, ended: info.state === 'ended', mode: info.permissionMode || null, modes: info.modes || null, accountId: info.accountId || null };
  C.comps[kind] = slot;
  // In view if it's the one you're working with (or the only one).
  if (!C.comp || C.comp.provider === kind || C.mate === kind || C.comp.ended) focusMate(kind);
  const key = info.key;
  const es = liveChat(key, 0);
  es.addEventListener('chat', e => { const c = C.comps[kind]; if (!c || c.key !== key) return; try { feedIn(JSON.parse(e.data), 'comp', kind); } catch (err) { console.error(err); } });
  es.addEventListener('replayed', () => { const c = C.comps[kind]; if (c && c.key === key) replayed(Merge.q[kind] ? kind : 'comp'); });
  es.onerror = () => { const c = C.comps[kind]; if (c && c.key === key && c.ended) es.close(); };
  slot.es = es;
  renderCrew(); renderLedgerSoon();
}

// Quotes a reply to the other one: Claude's plan to Codex for an image, Codex's answer back to Claude.
function relay(turn) {
  const from = turn.dataset.prov || C.provider;
  const text = turnMarkdown(turn).slice(0, 6000);
  if (!text) { toast('There’s no text in that reply to pass on.'); return; }
  setTarget(from === C.provider ? 'comp' : 'main', false);
  placeText(`${PROV_NAME[from]} said:\n\n${text.split('\n').map(l => `> ${l}`).join('\n')}\n\n`, false);
}
async function giveImage(p) {
  const blob = await (await fetch(imageUrl(p))).blob();
  if (!/^image\/(png|jpeg|gif|webp)$/.test(blob.type)) { toast('That picture’s format can’t be attached.'); return; }
  if (blob.size > 5 * 1024 * 1024) { toast('That picture is over 5 MB, so it can’t be attached. Point Claude to its path instead.', 7000); return; }
  const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(blob); });
  C.attachments.push({ mediaType: blob.type, data: data.slice(data.indexOf(',') + 1) });
  renderAttachments();
  setTarget(C.provider === 'claude' ? 'main' : 'comp', false);
  placeText(`Here’s the picture Codex made (saved at \`${p}\`). `, false);
}

// The first Esc while a reply is coming only asks; a second one within a moment stops it.
let escTimer = null;
function armEsc(name) {
  C.escArmed = Date.now();
  disarmEsc(true);
  // It takes the place of the keyboard tips under the message box, clear of toasts and the reply.
  $c('cHint').insertAdjacentHTML('afterend', `<p class="c-escarm" id="cEscArm" role="status"><kbd>Esc</kbd> again stops ${esc(name)}</p>`);
  escTimer = setTimeout(disarmEsc, 1600);
}
function disarmEsc(keepArm) { clearTimeout(escTimer); $c('cEscArm')?.remove(); if (!keepArm) C.escArmed = 0; }

// The watchdog (lib/chat.js): one of them has been working a long time without a word. Long commands
// can be quiet, so it asks rather than stopping anything.
function renderStuck(ev, src) {
  if (C.watch) return;
  const feed = $c('cFeed'), name = PROV_NAME[provFor(src)];
  cardsOf('.stuck-card', src).forEach(x => x.remove());
  const card = document.createElement('div');
  card.className = `stuck-card${liveRender ? ' fresh' : ''}`; card.dataset.src = src; card._kind = compKind(src); card.setAttribute('role', 'status');
  card.innerHTML = `<p><b>${name} has been working for ${ev.quietMin || 10} minutes without a word.</b> A long command can be quiet; if it seems stuck, stop it and ask again.</p><div class="lm-b"><button type="button" class="btn" data-c="stuckstop">Stop ${name}</button><button type="button" class="btn quiet" data-c="stuckwait">Keep waiting</button></div>`;
  withStick(() => feed.appendChild(card));
}
