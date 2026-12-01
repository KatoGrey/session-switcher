/* The new design, "v6" (Setup → Appearance → Try the new design), saved on this device and built in stages.
   It applies to the eight main themes only: html.v6 is set when the switch is on AND the theme is one of them
   (html.look-main, no data-family), so Imperial, Rebel and the other theme families never get it, whatever the
   switch says. It follows theme changes as they happen (theme.js's lookchange event).
   Also here: the glow that follows the pointer over anything marked data-spot, and styled tooltips for the
   buttons that carry a title (the title comes back the moment the pointer leaves). */
const V6 = (() => {
  const root = document.documentElement;
  const on = () => store('design-v6') === 'true';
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
      c.innerHTML = '<i></i><i></i><i></i><i></i>';
      document.body.prepend(c);
    } else if (!active() && c) c.remove();
  }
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
    const text = el.getAttribute('title'); if (!text || el.closest('input, textarea, select, .v6-tip')) return;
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

  return { on, set, active, sync };
})();

// Where the pages scroll: the window, or, in the new design on a wide screen, the sheet they sit on (#page).
// Going to a page and coming back to one use these, so both work either way.
const v6Wide = matchMedia('(min-width:981px)');
function pageScroller() { return V6.active() && v6Wide.matches ? document.getElementById('page') : window; }
function pageScrollY() { const s = pageScroller(); return s === window ? window.scrollY : s.scrollTop; }
