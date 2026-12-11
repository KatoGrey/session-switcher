'use strict';
/* Numbers on the chats you can see while voice listens, so "open 3" or "send to 2 saying …" names one without its
   title, and the pulse on the chat voice just went to (flash). The numbers sit in one fixed overlay over the chats in the sidebar, the chat rail and Home's "Awaiting you"
   and "At work" cards; those aren't touched. What a number means is fixed when they show (list), so a list that redraws while you speak doesn't
   change which chat "3" is. */

const VoiceHints = (() => {
  const MAX = 9;
  const ROWS = '#nav .nav-chat[data-navopen], #nav .nav-chat[data-navchat], #cRailList > li[data-k] > .ri, #awaitList > [data-k], #board > [data-k]';
  let snap = [];      // [{ key } | { sessionId }], number 1 first
  let shown = false;
  let raf = 0;
  let watch = null;
  let tick = 0;

  const sameId = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

  // The chat a row opens: an open chat's key, or a chat's session id.
  function targetOf(el) {
    if (el.dataset.navchat) return { sessionId: el.dataset.navchat };
    const k = el.dataset.navopen || el.dataset.k || (el.closest('li[data-k]') || {}).dataset?.k || '';
    if (!k || k.startsWith('pin:')) return null;
    return k.startsWith('s:') ? { sessionId: k.slice(2) } : { key: k };
  }
  const idOf = t => (t.key ? `k:${t.key}` : `s:${String(t.sessionId).toLowerCase()}`);

  // Where you can see it: on screen, and not scrolled out of its list or under another panel.
  function onScreen(el) {
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 4 || r.height <= 4 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    const hit = document.elementFromPoint(r.left + Math.min(24, r.width / 2), r.top + Math.min(20, r.height / 2));
    return !!hit && (hit === el || el.contains(hit));
  }

  // The row showing a chat now (the lists may have redrawn since the numbers were taken).
  const visibleRows = () => [...document.querySelectorAll(ROWS)].filter(onScreen);
  function rowFor(t, rows = visibleRows()) {
    if (!t) return null;
    return rows.find(el => { const x = targetOf(el); return x && (t.key ? x.key === t.key : sameId(x.sessionId, t.sessionId)); }) || null;
  }

  function place() {
    raf = 0;
    const box = document.getElementById('vcHints');
    if (!box) return;
    const rows = visibleRows();
    box.querySelectorAll('.vh-badge').forEach((b, i) => {
      const row = rowFor(snap[i], rows);
      if (!row) { b.hidden = true; return; }
      const r = row.getBoundingClientRect();
      b.hidden = false;
      b.style.left = `${Math.max(2, Math.round(r.left - 9))}px`;
      // On a row's middle; on a card, by its title.
      b.style.top = `${Math.round(r.height > 64 ? r.top + 10 : r.top + r.height / 2 - 9)}px`;
    });
  }
  const queue = () => { if (!raf) raf = requestAnimationFrame(place); };

  // Numbers the chats on screen, top to bottom; returns how many. Not over a dialog (the rows are behind it).
  function show() {
    // Showing already (a new capture straight after the last): the same numbers, while each one's chat is still there.
    if (shown && snap.length) {
      const rows = visibleRows();
      if (snap.every(t => rowFor(t, rows))) { place(); return snap.length; }
    }
    hide();
    if (document.querySelector('dialog:modal')) return 0;
    const seen = new Set();
    for (const el of document.querySelectorAll(ROWS)) {
      if (snap.length >= MAX) break;
      if (!onScreen(el)) continue;
      const t = targetOf(el);
      if (!t || seen.has(idOf(t))) continue;
      seen.add(idOf(t));
      snap.push(t);
    }
    if (!snap.length) return 0;
    document.body.insertAdjacentHTML('beforeend', `<div id="vcHints" class="vc-hints" aria-hidden="true">${snap.map((_, i) => `<b class="vh-badge" style="--i:${i}">${i + 1}</b>`).join('')}</div>`);
    shown = true;
    place();
    addEventListener('scroll', queue, true);
    addEventListener('resize', queue);
    watch = new MutationObserver(queue);
    for (const id of ['nav', 'cRailList']) { const el = document.getElementById(id); if (el) watch.observe(el, { childList: true, subtree: true }); }
    // Cards also move without any of that (one arriving above, a section folding, the lists' own motion): a few times
    // a second while the numbers show, they're put back on their chats.
    tick = setInterval(queue, 150);
    return snap.length;
  }

  function hide() {
    const box = document.getElementById('vcHints');
    if (box) box.remove();
    if (watch) { watch.disconnect(); watch = null; }
    clearInterval(tick); tick = 0;
    removeEventListener('scroll', queue, true);
    removeEventListener('resize', queue);
    snap = [];
    shown = false;
  }

  // The numbers as they were shown (empty when none are showing).
  const list = () => (shown ? snap.map(t => ({ ...t })) : []);

  // The chat voice just opened, sent to or answered for: a ring pulses once over its row, where you can see it. Drawn
  // over the row (the lists swap a row out when it changes, as on a switch) and following it if the list moves.
  function flash(t) {
    if (!t || (!t.key && !t.sessionId)) return;
    if (document.documentElement.dataset.family === 'saga') return;
    const old = document.getElementById('vcLanded');
    if (old) old.remove();
    const ring = document.createElement('div');
    ring.id = 'vcLanded';
    ring.className = 'vc-landed';
    ring.setAttribute('aria-hidden', 'true');
    ring.hidden = true;
    document.body.append(ring);
    const until = performance.now() + 900;
    const follow = () => {
      if (!ring.isConnected) return;
      if (performance.now() >= until) { ring.remove(); return; }
      const row = rowFor(t);
      if (row) {
        const r = row.getBoundingClientRect();
        Object.assign(ring.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
        ring.hidden = false;
      } else ring.hidden = true;
      requestAnimationFrame(follow);
    };
    follow();
    setTimeout(() => ring.remove(), 950); // a window in the background draws no frames
  }

  document.addEventListener('keydown', e => { if (e.key === 'Escape' && shown) hide(); });

  const api = { show, hide, list, flash, shown: () => shown, rowFor };
  if (typeof window === 'object') window.VoiceHints = api;
  return api;
})();
