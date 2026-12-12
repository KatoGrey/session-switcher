'use strict';
/* The conversation map: a slim strip beside a long chat, with a mark for each of your messages, each
   hand-over between Claude and Codex, each picture made, warnings, and the replies themselves (faint, in
   each one's color), plus the part you're looking at. Click a mark to go to it, or anywhere on the strip
   to jump to that point; drag it like a scroll bar, or use the wheel over it. While it shows, it is the chat's
   scroll bar (the browser's own is hidden). It shows only when the chat is long enough to need it, and not on a phone. */

const ChatMap = { timer: 0, marks: [], view: null, raf: 0, last: null };
// Use RAW / textContent instead of innerText so offscreen content-visibility:auto messages stay readable without forcing layout.
const firstLine = el => {
  const raw = typeof RAW !== 'undefined' && RAW.get(el);
  const src = raw !== undefined ? raw : (el.querySelector?.('.utext')?.textContent || el.textContent || '');
  return String(src).trim().split('\n').find(Boolean) || '';
};
function relOffsetY(el, feed, zoom) {
  let y = 0, cur = el;
  while (cur && cur !== feed) {
    y += cur.offsetTop;
    cur = cur.offsetParent;
  }
  return cur === feed ? y * zoom : null;
}
function mapMarks() {
  const out = [];
  for (const el of $c('cFeed').children) {
    if (el.classList.contains('chapter') || el.classList.contains('chapter-fold')) out.push({ el, kind: 'chap', tip: (el.querySelector('.ch-n')?.textContent || 'Chapter') + ': ' + (el.querySelector('.ch-t')?.textContent || '') });
    else if (el.classList.contains('umsg')) out.push({ el, kind: `you${el.classList.contains('to-partner') ? ' to-partner' : ''}`, tip: `You: ${firstLine(el).slice(0, 90)}` });
    else if (el.classList.contains('handover')) out.push({ el, kind: `hand ${el.dataset.prov || ''}`, tip: firstLine(el) });
    else if (el.classList.contains('turn')) {
      out.push({ el, kind: `turn ${el.dataset.prov || C.provider}`, tip: '' });
      for (const g of el.querySelectorAll('.gen')) out.push({ el: g, kind: 'pic', tip: 'A picture' });
    } else if (el.classList.contains('cnotice') && /\b(warning|error)\b/.test(el.className)) out.push({ el, kind: 'warn', tip: firstLine(el).slice(0, 90) });
  }
  return out;
}
function drawMap() {
  const map = $c('cMap'), sc = $c('cScroll'); if (!map || !sc) return;
  const H = sc.scrollHeight, h = sc.clientHeight;
  const show = !$c('chat').hidden && H > h * 1.6 && sc.clientWidth > 620;
  map.hidden = !show;
  sc.classList.toggle('mapped', show);
  if (!show) { ChatMap.marks = []; ChatMap.view = null; ChatMap.last = null; return; }
  const feed = $c('cFeed'), len = h - 24, top = sc.offsetTop + 12;
  const zoom = parseFloat(getComputedStyle(feed).zoom) || 1;
  let base = null;
  const topOf = el => {
    const y = relOffsetY(el, feed, zoom);
    if (y !== null) return y;
    if (base === null) base = sc.getBoundingClientRect().top - sc.scrollTop;
    return el.getBoundingClientRect().top - base;
  };
  map.style.top = `${top}px`; map.style.height = `${len}px`;
  const marks = mapMarks(), was = ChatMap.marks;
  const ys = marks.map(m => ((topOf(m.el) / H) * len).toFixed(1));
  ChatMap.marks = marks;
  ChatMap.last = null;
  // Each mark is placed by a transform, not its top: moving several hundred marks by their top laid out every one of
  // them, a frame's worth of time or more, each time the map followed a growing reply. The same marks (a reply growing,
  // the chat resized) just move; a mark more or less, and they're drawn again.
  const same = map.childElementCount === marks.length + 1 && was.length === marks.length && marks.every((m, i) => was[i].el === m.el && was[i].kind === m.kind && was[i].tip === m.tip);
  if (same) {
    for (let i = 0, el = map.firstElementChild.nextElementSibling; el; i++, el = el.nextElementSibling) if (el._y !== ys[i]) { el._y = ys[i]; el.style.transform = `translateY(${ys[i]}px)`; }
  } else {
    map.innerHTML = `<span class="cm-view"></span>${marks.map((m, i) => `<i class="cm ${m.kind}" data-i="${i}" style="top:0;transform:translateY(${ys[i]}px)"${m.tip ? ` title="${esc(m.tip)}"` : ''}></i>`).join('')}`;
    for (let i = 0, el = map.firstElementChild.nextElementSibling; el; i++, el = el.nextElementSibling) el._y = ys[i];
  }
  ChatMap.view = map.firstElementChild;
  viewMap();
}
function syncHeadScroll(sc) {
  const head = $c('chat')?.querySelector('.c-head'); if (!head) return;
  const scrolled = sc.scrollTop > 12;
  if (head.classList.contains('scrolled') !== scrolled) head.classList.toggle('scrolled', scrolled);
}
function viewMap() {
  const sc = $c('cScroll'); if (!sc) return;
  syncHeadScroll(sc);
  const map = $c('cMap'), v = ChatMap.view || (map && !map.hidden && map.querySelector('.cm-view')); if (!v || map.hidden) return;
  // Latest can show or hide before the next map redraw. Keep the thumb
  // inside the track that's on screen until its marks resize with it.
  const len = parseFloat(map.style.height) || sc.clientHeight - 24, H = sc.scrollHeight, max = Math.max(0, H - sc.clientHeight);
  const thumb = Math.min(len, Math.max(16, (sc.clientHeight / H) * len));
  const fraction = max ? Math.max(0, Math.min(1, sc.scrollTop / max)) : 0;
  const ty = (fraction * (len - thumb)).toFixed(1), th = thumb.toFixed(1), val = Math.round(sc.scrollTop), pct = Math.round(fraction * 100);
  const prev = ChatMap.last;
  if (!prev || prev.ty !== ty) v.style.transform = `translate3d(0, ${ty}px, 0)`;
  if (!prev || prev.th !== th) v.style.height = `${th}px`;
  if (!prev || prev.max !== max) map.setAttribute('aria-valuemax', String(max));
  if (!prev || prev.val !== val) map.setAttribute('aria-valuenow', String(val));
  if (!prev || prev.pct !== pct) map.setAttribute('aria-valuetext', `${pct}% through the conversation`);
  ChatMap.last = { ty, th, max, val, pct };
}
// Redrawn a moment after the chat changes (not on every streamed word).
// While a reply streams in, less often still: it only nudges the marks.
function mapSoon() { if (ChatMap.timer) return; ChatMap.timer = setTimeout(() => { ChatMap.timer = 0; requestAnimationFrame(drawMap); }, C.state === 'busy' ? 1200 : 450); }
(function startMap() {
  const sc = $c('cScroll');
  sc.parentElement.insertAdjacentHTML('beforeend', '<div class="c-map" id="cMap" role="scrollbar" aria-label="Conversation map" aria-controls="cScroll" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" tabindex="0" hidden></div>');
  new MutationObserver(mapSoon).observe($c('cFeed'), { childList: true, subtree: true });
  const resized = new ResizeObserver(mapSoon);
  resized.observe(sc);
  // Images and fonts can change message heights without a DOM mutation or resizing the scroller.
  resized.observe($c('cFeed'));
  sc.addEventListener('scroll', () => {
    if (ChatMap.raf) return;
    ChatMap.raf = requestAnimationFrame(() => { ChatMap.raf = 0; viewMap(); });
  }, { passive: true });
  $c('cMap').addEventListener('keydown', e => {
    const steps = { ArrowUp: -48, ArrowDown: 48, PageUp: -sc.clientHeight * .8, PageDown: sc.clientHeight * .8 };
    if (e.key !== 'Home' && e.key !== 'End' && !(e.key in steps)) return;
    e.preventDefault(); e.stopPropagation();
    sc.scrollTo({ top: e.key === 'Home' ? 0 : e.key === 'End' ? sc.scrollHeight : sc.scrollTop + steps[e.key], behavior: motionOk() ? 'smooth' : 'auto' });
  });
  // Dragged like a scroll bar: the part you're looking at follows the pointer, held where you grabbed it (or centred
  // under the pointer). The pointer is captured only once it moves, so a press that doesn't is still a click on the mark
  // under it.
  const map = $c('cMap');
  let drag = null, dragged = false;
  map.addEventListener('pointerdown', e => {
    if (e.button !== 0 || map.hidden) return;
    const r = map.getBoundingClientRect(), v = map.querySelector('.cm-view'), vr = v && v.getBoundingClientRect();
    const thumb = vr ? vr.height : 16;
    const grab = vr && e.clientY >= vr.top && e.clientY <= vr.bottom ? e.clientY - vr.top : thumb / 2;
    drag = { id: e.pointerId, y0: e.clientY, grab, top: r.top, len: r.height, thumb, moved: false };
    dragged = false;
  });
  map.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) {
      if (Math.abs(e.clientY - drag.y0) < 3) return;
      drag.moved = true; map.classList.add('dragging');
      try { map.setPointerCapture(e.pointerId); } catch { /* the pointer has gone */ }
    }
    const room = Math.max(1, drag.len - drag.thumb), max = Math.max(0, sc.scrollHeight - sc.clientHeight);
    sc.scrollTop = Math.max(0, Math.min(1, (e.clientY - drag.top - drag.grab) / room)) * max;
  });
  const endDrag = e => {
    if (!drag || e.pointerId !== drag.id) return;
    dragged = drag.moved; drag = null; map.classList.remove('dragging');
    try { map.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
  };
  map.addEventListener('pointerup', endDrag);
  map.addEventListener('pointercancel', endDrag);
  // The wheel over the strip scrolls the chat, as it did over the browser's own scroll bar.
  map.addEventListener('wheel', e => { sc.scrollBy({ top: e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * sc.clientHeight : e.deltaY }); }, { passive: true });
  map.addEventListener('click', e => {
    if (dragged) { dragged = false; return; }   // the end of a drag, not a click
    const m = e.target.dataset && e.target.dataset.i !== undefined ? ChatMap.marks[+e.target.dataset.i] : null;
    const smooth = motionOk() ? 'smooth' : 'auto';
    if (m && m.el.isConnected) {
      m.el.scrollIntoView({ block: m.kind === 'pic' ? 'center' : 'start', behavior: smooth });
      m.el.classList.remove('cm-flash'); void m.el.offsetWidth; m.el.classList.add('cm-flash');
      setTimeout(() => m.el.classList.remove('cm-flash'), 1200);
      return;
    }
    const r = $c('cMap').getBoundingClientRect();
    sc.scrollTo({ top: ((e.clientY - r.top) / r.height) * sc.scrollHeight - sc.clientHeight / 2, behavior: smooth });
  });
})();
