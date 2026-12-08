'use strict';
/* Welcome back: after a while away (or a night off), the hub opens with what happened meanwhile:
   replies that came in, chats waiting for your OK, ones still at work, and one click back to the chat
   you were last in. It goes once you've acted on it or closed it. */

const AWAY_MS = 20 * 60 * 1000;
const Welcome = { card: null };
// When this window was last looked at, kept on this device (a phone and a PC each have their own).
const seenAt = () => Number(store('seen-at')) || 0;
const noteSeen = () => { if (!document.hidden && document.hasFocus()) store('seen-at', String(Date.now())); };
// The chat you were last in, for "pick up where you left off".
function noteLastChat(sessionId, title, folder) { if (sessionId) store('last-chat', JSON.stringify({ sessionId, title: title || '', folder: folder || '', at: Date.now() })); }
const lastChat = () => { try { return JSON.parse(store('last-chat') || 'null'); } catch { return null; } };

// Back after a while: the card is worked out from when you were last here.
function checkAway() {
  const was = seenAt(), now = Date.now();
  if (was && now - was >= AWAY_MS && !Welcome.card) {
    // The first visit of a new day also offers the chats you were in on the last day you worked.
    const card = Welcome.card = { since: was, at: now, away: null, morning: new Date(was).toDateString() !== new Date(now).toDateString() };
    // What the chats did meanwhile: files changed and reviews that came back (from the PC).
    api(`/api/away?since=${was}`).then(r => { if (Welcome.card === card) { card.away = r; renderWelcome(); } }).catch(() => {});
  }
  noteSeen();
  if (Welcome.card && S.view === 'hub' && !(window.ChatUI && ChatUI.isOpen())) renderWelcome();
}
setInterval(noteSeen, 30000);
document.addEventListener('visibilitychange', () => { if (document.hidden) return; checkAway(); });
window.addEventListener('focus', checkAway);
window.addEventListener('blur', noteSeen);
window.addEventListener('pagehide', noteSeen);

function welcomeHtml() {
  const w = Welcome.card; if (!w) return '';
  // After a long time away the new design's While you were away card says it (ui/away.js).
  if (typeof awayShowing === 'function' && awayShowing()) return '';
  const since = w.since;
  const replies = S.activity.filter(x => ownStatus(x) === 'reply' && !tucked(x) && (x.finishedAt || 0) >= since);
  const needs = S.activity.filter(x => NEEDS.has(ownStatus(x)));
  const approvals = needs.filter(x => ownStatus(x) === 'approve');
  const attention = needs.length - approvals.length;
  const working = atWork();
  const last = lastChat();
  const lastOk = last && allSessions().some(([s]) => s.id === last.sessionId);
  const away = w.away || { files: 0, reviews: [] };
  // Chats you left being kept at it (ui/keepworking.js) that have ended, and how.
  const kept = (away.kept || []).map(e => { const [s, p] = sessionById(e.id); return { ...e, s, p }; }).filter(e => e.s);
  const keptIn = [...new Map(kept.filter(e => e.p && e.p.cwd).map(e => [e.p.cwd, e.p])).values()].slice(0, 3);
  // Resume my day: the chats from the last day you worked (not done), newest first.
  const dayOf = new Date(since).toDateString();
  const yday = w.morning ? allSessions().filter(([s]) => new Date(s.updated).toDateString() === dayOf && !isDoneChat(s) && !(last && s.id === last.sessionId) && ![...needs, ...replies].some(x => x.sessionId === s.id)).sort((a, b) => b[0].updated - a[0].updated).slice(0, 4) : [];
  const prs = (away.prs || []).slice(0, 12);
  if (!replies.length && !needs.length && !working.length && !lastOk && !away.files && !away.reviews.length && !yday.length && !kept.length && !prs.length) return '';
  const bits = [];
  if (away.files) bits.push(`<b>${away.files}</b> ${away.files === 1 ? 'file was changed' : 'files were changed'}`);
  if (away.reviews.length) {
    const found = away.reviews.reduce((n, r) => n + r.findings, 0);
    bits.push(away.reviews.length === 1 ? `a review came back ${found ? `with <b>${found}</b> finding${found === 1 ? '' : 's'}` : 'clean'}` : `<b>${away.reviews.length}</b> reviews came back${found ? ` with <b>${found}</b> findings` : ', all clean'}`);
  }
  if (prs.length) bits.push(`<b>${prs.length}</b> ${prs.length === 1 ? 'thing happened' : 'things happened'} on your pull requests`);
  if (replies.length) bits.push(`<b>${replies.length}</b> ${replies.length === 1 ? 'reply came in' : 'replies came in'}`);
  if (approvals.length) bits.push(`<b>${approvals.length}</b> ${approvals.length === 1 ? 'needs your OK' : 'need your OK'}`);
  if (attention) bits.push(`<b>${attention}</b> ${attention === 1 ? 'needs your attention' : 'need your attention'}`);
  if (working.length) bits.push(`<b>${working.length}</b> still at work`);
  const chips = [...needs, ...replies].slice(0, 4).map(x => `<button class="wb-chip ${NEEDS.has(ownStatus(x)) ? 'needs' : ''}" data-welcome="open" data-k="${esc(keyOf(x))}" title="${esc(x.folder || '')}"><span class="${NEEDS.has(ownStatus(x)) ? 'gilt-dot' : 'reply-dot'}" aria-hidden="true"></span>${esc(x.title || 'Untitled chat')}</button>`).join('');
  return `<section class="welcome" aria-label="Welcome back">
    <div class="wb-in">
      <p class="eyebrow">${esc(voice(w.morning ? (new Date().getHours() < 12 ? 'Good morning' : 'Welcome back') : 'Welcome back'))} · away ${esc(dur(w.at - since))}</p>
      <p class="wb-h">${bits.length ? `While you were away, ${bits.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : 'Nothing changed while you were away.'}</p>
      ${chips ? `<div class="wb-chips">${chips}</div>` : ''}
      ${prs.length ? `<p class="wb-sub">On your pull requests:</p><div class="wb-chips">${prs.slice(0, 4).map(e => `<button class="wb-chip ${/failed|changes/.test(e.kind) ? 'needs' : ''}" data-welcome="pr" data-url="${esc(e.url)}" title="${esc(e.body)}">${esc(e.title)}</button>`).join('')}</div>` : ''}
      ${kept.length ? `<p class="wb-sub">Kept at it while you were away:</p><div class="wb-chips">${kept.slice(-4).map(e => `<button class="wb-chip" data-welcome="continue" data-sid="${esc(e.s.id)}" title="${esc(`${e.nudges} check-in${e.nudges === 1 ? '' : 's'}${e.detail ? `. ${e.detail}` : ''}`)}">${esc(e.s.title || 'Untitled chat')} <small>${esc({ time: 'its time came', done: 'says it’s finished', nothing: 'ran out of things to do', trouble: 'stopped by trouble' }[e.why] || 'stopped')}</small></button>`).join('')}${keptIn.map(p => `<button class="wb-chip" data-welcome="changes" data-cwd="${esc(p.cwd)}">What changed in ${esc(p.name)}</button>`).join('')}</div>` : ''}
      ${yday.length ? `<p class="wb-sub">Also from ${new Date(since).toDateString() === new Date(Date.now() - 864e5).toDateString() ? 'yesterday' : esc(new Date(since).toLocaleDateString(undefined, { weekday: 'long' }))}:</p><div class="wb-chips">${yday.map(([s, p]) => `<button class="wb-chip" data-welcome="continue" data-sid="${esc(s.id)}" title="${esc(p.name)}">${esc(s.title || 'Untitled chat')}</button>`).join('')}</div>` : ''}
    </div>
    <div class="wb-act">
      ${lastOk ? `<button class="btn prime" data-welcome="continue" data-sid="${esc(last.sessionId)}" title="${esc(last.folder || '')}">${w.morning ? 'Resume my day: ' : 'Back to '}“${esc(last.title.length > 38 ? `${last.title.slice(0, 37)}…` : last.title || 'your last chat')}”</button>` : ''}
      <button class="icon wb-x" data-welcome="dismiss" aria-label="Close" title="Close">✕</button>
    </div>
  </section>`;
}
function renderWelcome() {
  const slot = $('welcomeSlot'); if (!slot) return;
  const h = welcomeHtml();
  if (slot._h === h) return;
  const fresh = !slot._h && h;
  slot.innerHTML = h; slot._h = h;
  if (fresh && motionOk()) slot.firstElementChild?.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
function dropWelcome() {
  Welcome.card = null;
  const slot = $('welcomeSlot'); if (!slot || !slot.firstElementChild) return;
  // Only the card it fades out: a new card shown meanwhile (back again after a while) stays.
  const el = slot.firstElementChild;
  const done = () => { if (slot.firstElementChild === el && !Welcome.card) { slot.innerHTML = ''; slot._h = ''; } };
  if (!motionOk()) return done();
  slot.firstElementChild.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 200, easing: 'ease-in' }).finished.then(done, done);
  return undefined;
}
document.addEventListener('click', wrap(async e => {
  const b = e.target.closest('[data-welcome]'); if (!b) return;
  const what = b.dataset.welcome;
  if (what === 'dismiss') return dropWelcome();
  if (what === 'pr') { dropWelcome(); return openWorkPr(b.dataset.url); }
  if (what === 'continue') { dropWelcome(); return ChatUI.open({ sessionId: b.dataset.sid }); }
  if (what === 'changes') { dropWelcome(); S.worldTab = 'changes'; await go('folder', b.dataset.cwd); S.worldTab = 'changes'; return renderFolder(); }
  if (what === 'open') {
    const x = S.activity.find(y => keyOf(y) === b.dataset.k);
    dropWelcome();
    if (x) return openActivity(x);
  }
  return undefined;
}));

/* ---------- your pull requests changed (lib/prwatch.js, from the PC) ---------- */
// A notice for each (several at once become one), with a button to the PR in Your work; a notification while this
// window's in the background (as your alert settings and quiet hours say); the welcome-back card keeps them too.
function prEventsArrived(events) {
  if (SOLO || !Array.isArray(events) || !events.length) return;
  if (events.length === 1) { const e = events[0]; toast(`${e.title}: ${e.body}`, 9000, { label: e.action || 'Open it', run: () => openWorkPr(e.url) }); }
  else toast(`${events.length} changes on your pull requests: ${events.slice(0, 3).map(e => e.title).join('; ')}${events.length > 3 ? '…' : ''}`, 9000, { label: 'Your work', run: () => go('work') });
  if (!Local.notify || inQuietHours() || !('Notification' in window) || Notification.permission !== 'granted' || !(document.hidden || !document.hasFocus())) return;
  for (const e of events.slice(0, 3)) {
    try {
      const n = new Notification(e.title, { body: e.body, tag: `pr:${e.repo}#${e.number}`, silent: true });
      n.onclick = () => { if (window.desktop) desktop.show(); else window.focus(); openWorkPr(e.url); n.close(); };
    } catch { /* notifications unavailable */ }
  }
}
