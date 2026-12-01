'use strict';
/* Dragging a chat in the sidebar's Active now into a new place, as the chat window's own list does (ui/chat.js): with
   a mouse or pen, once the pointer has moved a few pixels (so a click still opens it), the chat follows the pointer,
   the others make room, letting go settles it there and Esc puts it back. The order is the same one that list keeps
   (railOrder), so the two always agree. It matters most in the new layout and the new design, where the sidebar stays
   beside a chat instead of that list. Imperial and Rebel keep their sidebar as it is. */
const NavChatDrag = { d: null, holds: () => !!NavChatDrag.d && (NavChatDrag.d.on || Date.now() - NavChatDrag.d.t0 < 1500) };
(() => {
  const ROW = '.nav-sec[data-navsec="active"] > .nav-chat[data-navopen]';
  $('nav').addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.pointerType === 'touch' || NavChatDrag.d || NavDrag.d || (typeof sagaLook === 'function' && sagaLook())) return;
    const row = e.target instanceof Element && e.target.closest(ROW); if (!row) return;
    NavChatDrag.d = { row, x0: e.clientX, y0: e.clientY, y: e.clientY, id: e.pointerId, on: false, t0: Date.now() };
  });
  function start(d) {
    d.items = [...d.row.parentElement.querySelectorAll(':scope > .nav-chat[data-navopen]')];
    if (d.items.length < 2 || !d.row.isConnected) { NavChatDrag.d = null; return false; }
    for (const el of d.items) for (const a of el.getAnimations()) a.finish();
    d.from = d.to = d.items.indexOf(d.row);
    d.tops = d.items.map(el => el.offsetTop); d.hs = d.items.map(el => el.offsetHeight);
    const n = d.items.length;
    d.step = d.from < n - 1 ? d.tops[d.from + 1] - d.tops[d.from] : d.tops[d.from] - d.tops[d.from - 1];
    d.scroller = [d.row.closest('.nav-scroll'), $('nav')].find(el => el && /auto|scroll/.test(getComputedStyle(el).overflowY)) || null;
    d.s0 = d.scroller ? d.scroller.scrollTop : 0;
    d.on = true;
    d.row.classList.add('nav-chat-dragging');
    for (const el of d.items) if (el !== d.row) el.classList.add('nav-chat-room');
    document.body.classList.add('nav-dragging');
    try { d.row.setPointerCapture(d.id); } catch { /* fine without */ }
    d.raf = requestAnimationFrame(() => scroll(d));
    return true;
  }
  function place(d) {
    const scrolled = d.scroller ? d.scroller.scrollTop - d.s0 : 0, last = d.tops.length - 1;
    const dy = Math.max(d.tops[0] - d.tops[d.from] - 8, Math.min(d.tops[last] - d.tops[d.from] + 8, d.y - d.y0 + scrolled));
    d.row.style.transform = `translateY(${dy}px) scale(1.02)`;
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
  function scroll(d) {
    if (NavChatDrag.d !== d || d.settling) return;
    const s = d.scroller;
    if (s && s.scrollHeight > s.clientHeight) {
      const r = s.getBoundingClientRect(), edge = 40;
      const v = d.y < r.top + edge ? -Math.ceil((r.top + edge - d.y) / 5) : d.y > r.bottom - edge ? Math.ceil((d.y - r.bottom + edge) / 5) : 0;
      if (v) { const was = s.scrollTop; s.scrollTop += v; if (s.scrollTop !== was) place(d); }
    }
    d.raf = requestAnimationFrame(() => scroll(d));
  }
  document.addEventListener('pointermove', e => {
    const d = NavChatDrag.d; if (!d || e.pointerId !== d.id || d.settling) return;
    d.y = e.clientY;
    if (!d.on) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return; if (!start(d)) return; }
    e.preventDefault();
    place(d);
  }, { passive: false });
  const end = e => {
    const d = NavChatDrag.d; if (!d || e.pointerId !== d.id || d.settling) return;
    if (!d.on) { NavChatDrag.d = null; if (NavDrag.held) { NavDrag.held = false; renderNav(); } return; }
    NavDrag.dropped = Date.now();   // (the click that ends a drag doesn't also open the chat: ui/nav-order.js)
    settle(d, e.type === 'pointerup');
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  document.addEventListener('keydown', e => {
    const d = NavChatDrag.d;
    if (e.key === 'Escape' && d && d.on && !d.settling) { e.preventDefault(); e.stopPropagation(); NavDrag.dropped = Date.now(); NavDrag.escaped = d.id; settle(d, false); }
  }, true);
  function settle(d, keep) {
    d.settling = true;
    cancelAnimationFrame(d.raf);
    try { d.row.releasePointerCapture(d.id); } catch { /* not captured */ }
    const to = keep ? d.to : d.from, row = d.row;
    const endY = to > d.from ? d.tops[to] + d.hs[to] - d.tops[d.from] - d.hs[d.from] : d.tops[to] - d.tops[d.from];
    row.classList.add('nav-chat-settling');
    row.style.transform = endY ? `translateY(${endY}px)` : '';
    if (!keep) for (const el of d.items) if (el !== row) el.style.transform = '';
    const done = () => {
      if (d.finished) return;
      d.finished = true;
      for (const el of d.items) { el.classList.remove('nav-chat-room', 'nav-chat-dragging', 'nav-chat-settling'); el.style.transform = ''; }
      document.body.classList.remove('nav-dragging');
      NavChatDrag.d = null;
      if (keep && to !== d.from) {
        const order = d.items.slice(); order.splice(to, 0, order.splice(d.from, 1)[0]);
        save(order);
      } else if (NavDrag.held) renderNav();
      NavDrag.held = false;
    };
    row.addEventListener('transitionend', e => { if (e.target === row && e.propertyName === 'transform') done(); });
    setTimeout(done, motionOk() ? 300 : 0);
  }
  // The order as it now stands goes first in railOrder; chats not in the sidebar keep their places after it.
  function save(rows) {
    const ids = rows.map(el => { const x = findActivity(el.dataset.navopen); return x ? railId(x) : null; }).filter(Boolean);
    railOrder = [...ids, ...railOrder.filter(id => !ids.includes(id))].slice(0, 200);
    store('railOrder', JSON.stringify(railOrder));
    const rail = document.getElementById('cRail');
    if (rail) for (const list of rail.querySelectorAll('.rail-list')) list._sig = '';
    if (typeof renderRail === 'function') renderRail();
    renderNav();
  }
})();
