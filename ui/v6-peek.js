'use strict';
/* The new design's hover peek: rest the pointer on an Active now chat, a Recent/Pinned chat, or a Project
   in the sidebar and a card slides out beside the sidebar with live status, latest words or recent threads,
   and quick actions (Open / Continue / New chat). A look without leaving the page you're on. Only with a
   mouse on a wide screen; rows keep working as before and titles stay for screen readers. */
const V6Peek = (() => {
  let card = null, timer = 0, hideTimer = 0, row = null;
  const PEEK_SEL = '#nav .nav-chat[data-navopen], #nav .nav-chat[data-navchat], #nav .nav-i[data-view="folder"][data-cwd]';
  const on = () => typeof V6 === 'object' && V6.active() && innerWidth >= 981 && !(typeof NavChatDrag === 'object' && NavChatDrag.d);
  const clip = (s, max = 260) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  };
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
    return clip(say, 280);
  }
  function activeBody(x, navKey) {
    const s = typeof chatState === 'function' ? chatState(x) : { word: '', dot: '' };
    const p = typeof projectOf === 'function' ? projectOf(x) : null;
    const say = words(x);
    return `<div class="vp-top">${p && typeof crestHtml === 'function' ? crestHtml(p, 22, 'vp-crest') : ''}<div class="vp-t"><b>${esc(x.title || 'New chat')}</b><small>${whereOf(x)}</small></div></div>
      <p class="vp-state"><span class="${esc(s.dot || '')}" aria-hidden="true"></span>${esc(s.word || '')}</p>
      ${say ? `<p class="vp-say${s.st === 'approve' ? ' vp-cmd' : ''}">${esc(say)}</p>` : ''}
      <div class="vp-act"><button type="button" class="btn sm" data-peek-open="${esc(navKey)}">Open</button></div>`;
  }
  function recentBody(id) {
    const [c, p] = typeof sessionById === 'function' ? sessionById(id) : [null, null];
    if (!c || !p) return '';
    // If this session also has a live activity card, show the live peek directly.
    const liveAct = (S.activity || []).find(a => a && a.sessionId && lowId(a.sessionId) === lowId(c.id));
    if (liveAct) return activeBody(liveAct, keyOf(liveAct));
    const prov = typeof provOf === 'function' ? provOf(c) : 'claude';
    const who = (typeof PROV_TITLE === 'object' && PROV_TITLE[prov]) || 'Claude Code';
    const withWho = c.partner && typeof PROV_NAME === 'object' && PROV_NAME[c.partner.provider] ? ` + ${PROV_NAME[c.partner.provider]}` : '';
    const hasDraft = !!(window.ChatDrafts && ChatDrafts.has && ChatDrafts.has(c.id));
    const snippet = clip(c.lastPrompt ? `Last asked: ${plainMd(c.lastPrompt)}` : (c.preview ? plainMd(c.preview) : (c.firstPrompt ? plainMd(c.firstPrompt) : '')), 240);
    return `<div class="vp-top">${typeof crestHtml === 'function' ? crestHtml(p, 22, 'vp-crest') : ''}<div class="vp-t"><b>${esc(c.title || 'Untitled chat')}</b><small>${esc(p.name)} · ${esc(who)}${esc(withWho)}</small></div></div>
      <p class="vp-state"><span class="ash-dot" aria-hidden="true"></span>${c.updated ? `Updated ${esc(agoL(c.updated))}` : 'Saved chat'}${hasDraft ? ' · Draft saved' : ''}</p>
      ${snippet ? `<p class="vp-say">${esc(snippet)}</p>` : ''}
      <div class="vp-act"><button type="button" class="btn sm" data-peek-chat="${esc(c.id)}">Continue</button></div>`;
  }
  function projectBody(cwd) {
    const p = (S.projects || []).find(x => x.cwd === cwd);
    if (!p) return '';
    const here = (S.activity || []).filter(x => x && !x.parentKey && x.cwd && x.cwd.toLowerCase() === p.cwd.toLowerCase());
    const waitN = here.filter(x => (x.pending && x.pending.length) || (typeof ownStatus === 'function' && NEEDS.has(ownStatus(x)))).length;
    const workN = here.filter(x => typeof ownStatus === 'function' && ownStatus(x) === 'working').length;
    const dot = waitN ? 'gilt-dot' : workN ? 'ember-dot' : 'ash-dot';
    const stateTxt = waitN
      ? `${waitN} awaiting you${workN ? ` · ${workN} working` : ''}`
      : workN
        ? `${workN} at work right now`
        : p.sessions.length ? `Last active ${agoL(projLast(p))}` : 'No chats yet';
    const par = typeof parentName === 'function' ? parentName(p.cwd) : '';
    const countTxt = `${p.sessions.length} ${p.sessions.length === 1 ? 'chat' : 'chats'}`;
    const latest = [...p.sessions].sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 2);
    const listHtml = latest.length ? `<div class="vp-list">${latest.map(c => {
      const la = here.find(a => a.sessionId && lowId(a.sessionId) === lowId(c.id));
      const attr = la ? `data-peek-open="${esc(keyOf(la))}"` : `data-peek-chat="${esc(c.id)}"`;
      return `<button type="button" class="vp-row" ${attr}><span>${esc(c.title || 'New chat')}</span><small>${esc(c.updated ? agoL(c.updated) : '')}</small></button>`;
    }).join('')}</div>` : '';
    return `<div class="vp-top">${typeof crestHtml === 'function' ? crestHtml(p, 24, 'vp-crest') : ''}<div class="vp-t"><b>${esc(p.name)}</b><small>${par ? `in ${esc(par)} · ` : ''}${esc(countTxt)}</small></div></div>
      <p class="vp-state"><span class="${dot}" aria-hidden="true"></span>${esc(stateTxt)}</p>
      ${listHtml}
      <div class="vp-act">${p.exists !== false ? `<button type="button" class="btn quiet sm" data-peek-new="${esc(p.cwd)}">New chat</button>` : ''}<button type="button" class="btn sm" data-peek-proj="${esc(p.cwd)}">Open project</button></div>`;
  }
  function buildHtml(el) {
    if (el.dataset.navopen) {
      const x = findActivity(el.dataset.navopen);
      return x ? activeBody(x, el.dataset.navopen) : '';
    }
    if (el.dataset.navchat) return recentBody(el.dataset.navchat);
    if (el.dataset.cwd) return projectBody(el.dataset.cwd);
    return '';
  }
  function show(el) {
    if (!on()) return;
    const inner = buildHtml(el);
    if (!inner) return;
    if (!card) {
      card = document.createElement('div'); card.className = 'v6-peek'; card.setAttribute('role', 'tooltip');
      card.addEventListener('mouseenter', () => clearTimeout(hideTimer));
      card.addEventListener('mouseleave', hideSoon);
      card.addEventListener('click', e => {
        const b = e.target.closest('[data-peek-open], [data-peek-chat], [data-peek-proj], [data-peek-new]');
        if (!b) return;
        hide();
        if (b.dataset.peekOpen) { const y = findActivity(b.dataset.peekOpen); if (y) openActivity(y); }
        else if (b.dataset.peekChat && typeof openChatFromNav === 'function') openChatFromNav(b.dataset.peekChat);
        else if (b.dataset.peekProj && typeof openWorld === 'function') openWorld(b.dataset.peekProj);
        else if (b.dataset.peekNew && typeof openNewChat === 'function') openNewChat({ cwd: b.dataset.peekNew });
      });
      document.body.appendChild(card);
    }
    const wasOn = card.classList.contains('on');
    card.innerHTML = `<div class="vp-body${wasOn ? ' vp-swap' : ''}">${inner}</div>`;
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
    const el = e.target instanceof Element && e.target.closest(PEEK_SEL);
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
