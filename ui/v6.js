/* The new design, "v6": on by default since 6.19.0, unless it was switched off on this device (Setup → Appearance →
   New design saves 'false').
   It applies to the eight main themes only: html.v6 is set when the switch is on AND the theme is one of them
   (html.look-main, no data-family), so Imperial, Rebel and the other theme families never get it, whatever the
   switch says. It follows theme changes as they happen (theme.js's lookchange event).
   Also here: the glow that follows the pointer over anything marked data-spot, and styled tooltips for the
   buttons that carry a title (the title comes back the moment the pointer leaves). */
const V6 = (() => {
  const root = document.documentElement;
  const on = () => store('design-v6') !== 'false';
  const eligible = () => root.classList.contains('look-main') && !root.dataset.family;
  const active = () => root.classList.contains('v6');
  function sync() {
    const want = on() && eligible();
    if (active() !== want) {
      root.classList.toggle('v6', want);
      canvas();
      document.dispatchEvent(new CustomEvent('designchange', { detail: { v6: want } }));
    }
  }
  // Behind the frame: four soft lights in the theme's colours, grain and a vignette (ui/v6.css draws them).
  function canvas() {
    let c = document.getElementById('v6Canvas');
    if (active() && !c && document.body) {
      c = document.createElement('div'); c.id = 'v6Canvas'; c.className = 'v6-canvas'; c.setAttribute('aria-hidden', 'true');
      c.innerHTML = '<i></i><i></i><i></i><i></i><i class="v6-need"></i>';
      document.body.prepend(c);
    } else if (!active() && c) c.remove();
  }
  // The sidebar's search says just "Search" in the new design (there's room for no more beside Ctrl K); the classic top
  // bar keeps "Search and commands". The button's name for screen readers is the full one either way.
  function labels() {
    const t = document.querySelector('#seek .s-t'); if (!t) return;
    if (!t.dataset.full) t.dataset.full = t.textContent;
    t.textContent = active() ? 'Search' : t.dataset.full;
  }
  document.addEventListener('designchange', labels);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', labels); else labels();
  function set(v) { store('design-v6', String(!!v)); sync(); }
  document.addEventListener('lookchange', sync);
  sync(); canvas();

  // The glow under the pointer, for cards and lists marked data-spot.
  document.addEventListener('pointermove', e => {
    if (!active() || e.pointerType === 'touch') return;
    const el = e.target.closest && e.target.closest('[data-spot], .omen, .dial-card'); if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`); el.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
  }, { passive: true });

  // Tooltips: the browser's own would show too, so the title steps aside while ours is up, and the button keeps its
  // name for screen readers (aria-label) the whole time.
  let tip = null, timer = 0, warmUntil = 0, held = null;
  const give = () => { if (held && held.el.isConnected && !held.el.hasAttribute('title')) held.el.setAttribute('title', held.text); held = null; };
  function hide() { clearTimeout(timer); if (tip) tip.classList.remove('on'); give(); }
  document.addEventListener('mouseover', e => {
    if (!active()) return;
    const el = e.target.closest && e.target.closest('[title]');
    if (!el || el === held?.el) return;
    hide();
    const text = el.getAttribute('title'); if (!text || el.closest('input, textarea, select, .v6-tip, dialog, #menu, [popover], #nav .nav-chat[data-navopen]')) return;
    held = { el, text }; el.removeAttribute('title');
    if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', text);
    timer = setTimeout(() => {
      if (!tip) { tip = document.createElement('div'); tip.className = 'v6-tip'; tip.setAttribute('aria-hidden', 'true'); document.body.appendChild(tip); }
      tip.textContent = text;
      const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, below = r.bottom + h + 12 < innerHeight;
      tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
      tip.style.top = `${below ? r.bottom + 8 : r.top - h - 8}px`;
      tip.classList.add('on'); warmUntil = Date.now() + 600;
    }, Date.now() < warmUntil ? 40 : 450);
  });
  document.addEventListener('mouseout', e => { if (held && (!e.relatedTarget || !held.el.contains(e.relatedTarget))) hide(); });
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('designchange', hide);

  // The room reflects your work: each assistant's light brightens while one of its chats is at work, and a warm light
  // rises when a chat needs your OK (ui/v6.css draws it; only attributes change, and only when the state does).
  function ambient() {
    const c = document.getElementById('v6Canvas'); if (!c || !active()) return;
    const work = typeof atWork === 'function' ? atWork() : [], wait = typeof awaiting === 'function' ? awaiting() : [];
    for (const p of ['claude', 'codex', 'gemini', 'cursor']) c.toggleAttribute(`data-${p}`, work.some(x => (x.provider || 'claude') === p));
    const needs = typeof NEEDS === 'object' && typeof ownStatus === 'function' ? wait.some(x => NEEDS.has(ownStatus(x))) : false;
    c.toggleAttribute('data-need', needs);
    c.toggleAttribute('data-reply', !needs && wait.length > 0);
  }
  setInterval(ambient, 2500);
  document.addEventListener('designchange', () => setTimeout(ambient, 50));
  setTimeout(ambient, 1200);

  // The sidebar's highlight slides to the page you go to. The sidebar redraws itself on every change, so a fresh
  // highlight is put down where the last one was and moved on from there (ui/v6.css animates the move).
  let lastInd = null, indQueued = false;
  function placeInd() {
    indQueued = false;
    const box = document.querySelector('#nav .nav-destinations'); if (!box) return;
    let ind = box.querySelector(':scope > .v6-nav-ind');
    const cur = active() && innerWidth >= 981 ? box.querySelector('.nav-i[aria-current="true"]') : null;
    if (!cur) { if (ind) ind.remove(); box.classList.remove('has-ind'); lastInd = null; return; }
    const at = { x: cur.offsetLeft, y: cur.offsetTop, w: cur.offsetWidth, h: cur.offsetHeight };
    const put = p => { ind.style.transform = `translate(${p.x}px, ${p.y}px)`; ind.style.width = `${p.w}px`; ind.style.height = `${p.h}px`; };
    if (!ind) {
      ind = document.createElement('span'); ind.className = 'v6-nav-ind'; ind.setAttribute('aria-hidden', 'true'); box.prepend(ind);
      if (lastInd) { ind.classList.add('still'); put(lastInd); void ind.offsetWidth; ind.classList.remove('still'); }
    }
    box.classList.add('has-ind');
    put(at); lastInd = at;
  }
  const queueInd = () => { if (!indQueued) { indQueued = true; requestAnimationFrame(placeInd); } };
  const watchNav = () => {
    const nav = document.getElementById('nav'); if (!nav) return setTimeout(watchNav, 300);
    // (Straight away, not next frame: the observer runs before the redrawn sidebar is painted, so there's no flash.)
    new MutationObserver(() => placeInd()).observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current'] });
    queueInd();
  };
  watchNav();
  addEventListener('resize', queueInd);
  document.addEventListener('designchange', queueInd);

  return { on, set, active, sync };
})();

// Where the pages scroll: the window, or, in the new design on a wide screen, the sheet they sit on (#page).
// Going to a page and coming back to one use these, so both work either way.
const v6Wide = matchMedia('(min-width:981px)');
function pageScroller() { return V6.active() && v6Wide.matches ? document.getElementById('page') : window; }
function pageScrollY() { const s = pageScroller(); return s === window ? window.scrollY : s.scrollTop; }
