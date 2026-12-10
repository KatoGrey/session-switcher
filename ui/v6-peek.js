'use strict';
/* The new design's hover peek: rest the pointer on a chat in the sidebar's Active now and a card slides out beside
   the sidebar with how it stands, where it is, and its latest words (what it's asking, what it's doing, or the end
   of its last reply), with Open. A look without leaving the page you're on. Only with a mouse on a wide screen; the
   row itself works as before, and its title stays for screen readers. */
const V6Peek = (() => {
  let card = null, timer = 0, hideTimer = 0, row = null;
  const on = () => typeof V6 === 'object' && V6.active() && innerWidth >= 981 && !(typeof NavChatDrag === 'object' && NavChatDrag.d);
  // The words worth seeing: a question or a request waits first; a working chat says what it's doing; otherwise the
  // end of its last reply.
  function words(x) {
    const st = typeof chatState === 'function' ? chatState(x).st : '';
    const w = x.partner && st !== (typeof ownStatus === 'function' ? ownStatus(x) : st) ? x.partner : x;
    let say = '';
    if (st === 'question') { const p = (w.pending || []).find(r => r.question); say = (p && p.questions && p.questions[0] && p.questions[0].question) || (p && p.title) || ''; }
    else if (st === 'approve') { const p = (w.pending || [])[0]; say = p ? [p.title, p.detail || p.summary].filter(Boolean).join(': ') : ''; }
    else if (st === 'working' && (w.tool || w.detail)) say = `${(typeof VERB_NOW === 'object' && VERB_NOW[w.tool]) || 'Using'} ${w.detail || w.tool}`;
    if (!say && w.lastText) say = plainMd(lastLine(w.lastText));
    say = String(say).replace(/\s+/g, ' ').trim();
    return say.length > 280 ? `${say.slice(0, 279)}…` : say;
  }
  function show(el) {
    const x = findActivity(el.dataset.navopen); if (!x || !on()) return;
    const s = typeof chatState === 'function' ? chatState(x) : { word: '', dot: '' };
    const p = typeof projectOf === 'function' ? projectOf(x) : null;
    if (!card) {
      card = document.createElement('div'); card.className = 'v6-peek'; card.setAttribute('role', 'tooltip');
      card.addEventListener('mouseenter', () => clearTimeout(hideTimer));
      card.addEventListener('mouseleave', hideSoon);
      card.addEventListener('click', e => { const b = e.target.closest('[data-peek-open]'); if (!b) return; const y = findActivity(b.dataset.peekOpen); hide(); if (y) openActivity(y); });
      document.body.appendChild(card);
    }
    const wasOn = card.classList.contains('on');
    const say = words(x);
    card.innerHTML = `<div class="vp-body${wasOn ? ' vp-swap' : ''}"><div class="vp-top">${p && typeof crestHtml === 'function' ? crestHtml(p, 22, 'vp-crest') : ''}<div class="vp-t"><b>${esc(x.title || 'New chat')}</b><small>${whereOf(x)}</small></div></div>
      <p class="vp-state"><span class="${esc(s.dot || '')}" aria-hidden="true"></span>${esc(s.word || '')}</p>
      ${say ? `<p class="vp-say${s.st === 'approve' ? ' vp-cmd' : ''}">${esc(say)}</p>` : ''}
      <div class="vp-act"><button type="button" class="btn sm" data-peek-open="${esc(el.dataset.navopen)}">Open</button></div></div>`;
    const z = typeof uiScale === 'function' ? uiScale() : 1;
    const r = el.getBoundingClientRect(), nav = document.getElementById('nav').getBoundingClientRect();
    card.style.left = `${Math.round(nav.right / z + 10)}px`;
    const h = card.offsetHeight;
    const y = Math.round(Math.max(10, Math.min(innerHeight / z - h - 10, (r.top + r.height / 2) / z - h / 2)));
    if (!wasOn) {
      card.classList.add('still');
      card.style.setProperty('--py', `${y}px`);
      void card.offsetHeight;
      card.classList.remove('still');
      card.classList.add('on');
    } else {
      card.style.setProperty('--py', `${y}px`);
    }
  }
  function hide() { clearTimeout(timer); clearTimeout(hideTimer); row = null; if (card) card.classList.remove('on'); }
  function hideSoon() { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 160); }
  document.addEventListener('mouseover', e => {
    const el = e.target instanceof Element && e.target.closest('#nav .nav-chat[data-navopen]');
    if (!el) { if (row && !(e.target instanceof Element && e.target.closest('.v6-peek'))) hideSoon(); return; }
    if (el === row) { clearTimeout(hideTimer); return; }
    row = el; clearTimeout(timer); clearTimeout(hideTimer);
    if (!on()) return;
    timer = setTimeout(() => { if (row === el && el.isConnected && el.matches(':hover')) show(el); }, card && card.classList.contains('on') ? 60 : 380);
  });
  // A press or a key puts it away; a scroll only puts away a card that's showing (one about to show checks the pointer
  // is still on its row first).
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, e => { if (!(ev === 'pointerdown' && e.target instanceof Element && e.target.closest('.v6-peek'))) hide(); }, true);
  document.addEventListener('scroll', () => { if (card && card.classList.contains('on')) hide(); }, true);
  addEventListener('blur', hide);
  return { hide };
})();
