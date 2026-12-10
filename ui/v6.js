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

  // The glow under the pointer, for cards and lists marked data-spot: cached rect + rAF batched to avoid layout thrash.
  let spotEl = null, spotRect = null, spotX = 0, spotY = 0, spotRaf = 0;
  const clearSpot = () => { spotEl = null; spotRect = null; };
  addEventListener('scroll', clearSpot, { passive: true, capture: true });
  addEventListener('resize', clearSpot, { passive: true });
  document.addEventListener('pointermove', e => {
    if (!active() || e.pointerType === 'touch') return;
    const el = e.target.closest && e.target.closest('[data-spot], .omen, .dial-card');
    if (!el) { clearSpot(); return; }
    if (el !== spotEl) { spotEl = el; spotRect = null; }
    spotX = e.clientX; spotY = e.clientY;
    if (spotRaf) return;
    spotRaf = requestAnimationFrame(() => {
      spotRaf = 0;
      if (!spotEl || !spotEl.isConnected) { clearSpot(); return; }
      if (!spotRect) spotRect = spotEl.getBoundingClientRect();
      spotEl.style.setProperty('--mx', `${Math.round(spotX - spotRect.left)}px`);
      spotEl.style.setProperty('--my', `${Math.round(spotY - spotRect.top)}px`);
    });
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
    const text = el.getAttribute('title'); if (!text || el.closest('input, textarea, select, .v6-tip, dialog, #menu, [popover], #nav .nav-chat[data-navopen]') || (innerWidth >= 981 && el.closest('#nav .nav-chat[data-navchat], #nav .nav-i[data-view="folder"][data-cwd]'))) return;
    held = { el, text }; el.removeAttribute('title');
    if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', text);
    timer = setTimeout(() => {
      if (!tip) { tip = document.createElement('div'); tip.className = 'v6-tip'; tip.setAttribute('aria-hidden', 'true'); document.body.appendChild(tip); }
      tip.textContent = text;
      const z = typeof uiScale === 'function' ? uiScale() : 1;
      const r = el.getBoundingClientRect(), vw = innerWidth / z, vh = innerHeight / z;
      const left = r.left / z, top = r.top / z, right = r.right / z, bottom = r.bottom / z, rw = r.width / z;
      const w = tip.offsetWidth, h = tip.offsetHeight, below = bottom + h + 12 < vh;
      tip.style.left = `${Math.max(8, Math.min(vw - w - 8, left + rw / 2 - w / 2))}px`;
      tip.style.top = `${below ? bottom + 8 : top - h - 8}px`;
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
  // Event-driven ambient updates (called from renderLive / designchange) instead of a permanent 2.5s polling timer.
  document.addEventListener('designchange', () => requestAnimationFrame(ambient));
  setTimeout(ambient, 600);

  // The sidebar's highlight slides to the page or Active Now chat you go to using GPU transform only.
  // renderNav() patches regions in place so indicators stay mounted without sync reflows or MutationObserver loops.
  let lastInd = null, lastSecInd = null, indQueued = false, placingInd = false;
  function placeInd() {
    indQueued = false;
    if (placingInd) return;
    placingInd = true;
    try {
      // 1. Workspace destinations pill (.nav-destinations > .v6-nav-ind)
      const box = document.querySelector('#nav .nav-destinations');
      if (box) {
        let ind = box.querySelector(':scope > .v6-nav-ind');
        const cur = active() && innerWidth >= 981 ? box.querySelector('.nav-i[aria-current="true"]') : null;
        if (!cur) {
          if (ind) ind.remove();
          box.classList.remove('has-ind');
          lastInd = null;
        } else {
          const at = { x: cur.offsetLeft, y: cur.offsetTop, w: cur.offsetWidth, h: cur.offsetHeight };
          const created = !ind;
          if (!ind) {
            ind = document.createElement('span'); ind.className = 'v6-nav-ind still'; ind.setAttribute('aria-hidden', 'true');
            box.prepend(ind);
          }
          box.classList.add('has-ind');
          if (created || !lastInd || lastInd.w !== at.w) ind.style.width = `${at.w}px`;
          if (created || !lastInd || lastInd.h !== at.h) ind.style.height = `${at.h}px`;
          if (created || !lastInd || lastInd.x !== at.x || lastInd.y !== at.y) ind.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
          if (created) requestAnimationFrame(() => { if (ind.isConnected) ind.classList.remove('still'); });
          lastInd = at;
        }
      }
      // 2. Scrollable sidebar lists pill (.nav-scroll > .v6-sec-ind: Active Now chats, Pinned, Projects, Recent)
      const scroll = document.querySelector('#nav .nav-scroll');
      if (scroll && !(typeof navDragHolds === 'function' && navDragHolds())) {
        let sind = scroll.querySelector(':scope > .v6-sec-ind');
        const scur = active() && innerWidth >= 981 ? scroll.querySelector('.nav-i[aria-current="true"]') : null;
        if (!scur) {
          if (sind) sind.remove();
          scroll.classList.remove('has-ind');
          lastSecInd = null;
        } else {
          const z = typeof uiScale === 'function' ? uiScale() : 1;
          const sr = scroll.getBoundingClientRect(), cr = scur.getBoundingClientRect();
          const at = {
            x: Math.round((cr.left - sr.left) / z + scroll.scrollLeft),
            y: Math.round((cr.top - sr.top) / z + scroll.scrollTop),
            w: Math.round(cr.width / z),
            h: Math.round(cr.height / z),
          };
          if (at.w > 0 && at.h > 0) {
            const created = !sind;
            if (!sind) {
              sind = document.createElement('span'); sind.className = 'v6-sec-ind still'; sind.setAttribute('aria-hidden', 'true');
              scroll.appendChild(sind);
            }
            scroll.classList.add('has-ind');
            if (created || !lastSecInd || lastSecInd.w !== at.w) sind.style.width = `${at.w}px`;
            if (created || !lastSecInd || lastSecInd.h !== at.h) sind.style.height = `${at.h}px`;
            if (created || !lastSecInd || lastSecInd.x !== at.x || lastSecInd.y !== at.y) sind.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
            if (created) requestAnimationFrame(() => { if (sind.isConnected) sind.classList.remove('still'); });
            lastSecInd = at;
          }
        }
      }
    } finally { placingInd = false; }
  }
  const queueInd = () => { if (!indQueued) { indQueued = true; requestAnimationFrame(placeInd); } };
  const watchNav = () => {
    const nav = document.getElementById('nav'); if (!nav) return setTimeout(watchNav, 300);
    new MutationObserver(muts => {
      if (placingInd) return;
      for (const m of muts) {
        if (m.type === 'attributes' || m.target === nav || m.target.classList?.contains('nav-destinations') || m.target.classList?.contains('nav-sec') || m.target.classList?.contains('nav-scroll')) { queueInd(); return; }
      }
    }).observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current'] });
    queueInd();
  };
  watchNav();
  addEventListener('resize', queueInd);
  document.addEventListener('designchange', queueInd);

  return { on, set, active, sync, ambient, placeInd };
})();

// Where the pages scroll: the window, or, in the new design on a wide screen, the sheet they sit on (#page).
// Going to a page and coming back to one use these, so both work either way.
const v6Wide = matchMedia('(min-width:981px)');
function pageScroller() { return V6.active() && v6Wide.matches ? document.getElementById('page') : window; }
function pageScrollY() { const s = pageScroller(); return s === window ? window.scrollY : s.scrollTop; }
