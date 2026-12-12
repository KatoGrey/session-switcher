'use strict';
/* Rapid-Fire Triage Deck (ui/triage.css): review every waiting approval, question, and unread
   reply from one focused stack using keyboard shortcuts (A/S/D/R/M/O/←/→/Esc) or voice.
   Uses the shared Decision control (ui/decision.js) so every approval has identical wording,
   scope disclosure, Deny note handling, and stale-request safety. */
const Triage = (() => {
  const st = {
    open: false,
    curKey: null,
    curReqId: null,
    handled: 0,
    skipped: new Set(),
    anim: '',
    busy: false,
  };

  function ensureDlg() {
    let d = $('triageDlg');
    if (d) return d;
    document.body.insertAdjacentHTML('beforeend', `
      <dialog id="triageDlg" class="tr-dlg" aria-labelledby="trTitle">
        <div class="tr-head">
          <h3 id="trTitle">Triage</h3>
          <span class="tr-count" id="trCount"></span>
          <div class="tr-nav">
            <button type="button" class="icon" id="trPrev" data-tr="prev" aria-label="Previous waiting item" title="Previous (←)">‹</button>
            <button type="button" class="icon" id="trNext" data-tr="next" aria-label="Next waiting item" title="Next (→)">›</button>
            <button type="button" class="icon" id="trClose" data-tr="close" aria-label="Close triage" title="Close (Esc)">✕</button>
          </div>
        </div>
        <div class="tr-prog" aria-hidden="true"><i id="trProgFill"></i></div>
        <div class="tr-stage" id="trStage"></div>
        <div class="tr-foot" id="trFoot" aria-hidden="true"></div>
      </dialog>
    `);
    d = $('triageDlg');
    d.addEventListener('close', () => {
      // The browser queues close, so the deck may already be open again.
      if (d.open) return;
      st.open = false;
      st.anim = '';
      st.busy = false;
    });
    d.addEventListener('click', wrap(onClick));
    d.addEventListener('input', onInput);
    d.addEventListener('submit', e => {
      const f = e.target.closest('form.tr-qr');
      if (!f) return;
      e.preventDefault();
      wrap(sendReply)(f);
    });
    d.addEventListener('keydown', onKeydown);
    return d;
  }

  function queue() {
    return typeof awaiting === 'function' ? awaiting() : [];
  }

  function activeItem(list = queue()) {
    if (!list.length) return { item: null, idx: -1, list };
    let idx = st.curKey ? list.findIndex(x => keyOf(x) === st.curKey) : 0;
    if (idx < 0) idx = 0;
    const item = list[idx];
    st.curKey = keyOf(item);
    st.curReqId = ((item.pending || [])[0] || {}).requestId || null;
    return { item, idx, list };
  }

  function currentPending() {
    if (!isOpen()) return null;
    const { item } = activeItem();
    if (!item || item.source !== 'app' || !item.key) return null;
    const p = (item.pending || [])[0];
    if (!p || !p.requestId) return null;
    return { chat: item, pending: p };
  }

  function onVoiceAnswered(chat, decision) {
    if (!isOpen()) return;
    st.handled++;
    advanceWithAnim(decision === 'deny' ? 'tr-out-no' : 'tr-out-ok', chat);
  }

  function isOpen() {
    const d = $('triageDlg');
    return !!(d && d.open && st.open);
  }

  function isTypingIn(el) {
    return el instanceof Element && !!el.closest('input, textarea, select, [contenteditable]');
  }

  function decisionHooks(item, dir) {
    const who = (item && item.title) || 'The chat';
    return {
      done: (decision, how) => {
        st.handled++;
        const msg = how === 'answer' ? `Answered. ${who} carries on.`
          : how === 'skip' ? `Skipped. ${who} carries on.`
          : decision === 'deny' ? `Denied. ${who} will try something else.`
          : `Allowed. ${who} carries on.`;
        toast(msg, 2200);
        advanceWithAnim(dir || (decision === 'deny' ? 'tr-out-no' : 'tr-out-ok'), item);
      },
      stale: () => {
        loadActivity().then(() => { renderLive(); renderNav(); sync(true); }).catch(() => {});
      },
    };
  }

  function advanceWithAnim(cls, doneItem) {
    const card = $('trStage') && $('trStage').querySelector('.tr-card');
    const doneKey = doneItem ? keyOf(doneItem) : st.curKey;
    st.skipped.delete(doneKey);
    const moveOn = () => {
      // Pick the next waiting item that isn't the one we just resolved (in case SSE hasn't arrived yet).
      const list = queue().filter(x => keyOf(x) !== doneKey);
      st.curKey = list.length ? keyOf(list[0]) : null;
      st.anim = 'tr-in';
      render(list);
      st.anim = '';
    };
    const motionOn = document.body.classList.contains('motion')
      && !document.documentElement.matches('[data-family="saga"]')
      && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (card && cls && motionOn) {
      st.busy = true;
      card.classList.add(cls);
      setTimeout(() => { st.busy = false; moveOn(); }, 185);
    } else {
      moveOn();
    }
  }

  async function sendReply(form) {
    const { item } = activeItem();
    if (!item || !item.key) return;
    const ta = form.querySelector('textarea');
    const text = (ta ? ta.value : '').trim();
    if (!text) return;
    form.querySelectorAll('button, textarea').forEach(el => { el.disabled = true; });
    try {
      await api('/api/chat/send', { key: item.key, text });
      markSeen(item);
      st.handled++;
      toast(`Sent to ${item.title || 'the chat'}.`, 2200);
      advanceWithAnim('tr-out-ok', item);
    } finally {
      if (form.isConnected) form.querySelectorAll('button, textarea').forEach(el => { el.disabled = false; });
    }
  }

  function markCurrentRead() {
    const { item } = activeItem();
    if (!item) return;
    markSeen(item);
    st.handled++;
    toast(`Marked ${item.title || 'chat'} as read.`, 1800);
    advanceWithAnim('tr-out-ok', item);
  }

  function step(delta) {
    const list = queue();
    if (list.length <= 1) return;
    const { idx } = activeItem(list);
    const nextIdx = (idx + delta + list.length) % list.length;
    st.curKey = keyOf(list[nextIdx]);
    st.anim = 'tr-in';
    render();
    st.anim = '';
  }

  function cardHtml(x, remaining) {
    const stName = ownStatus(x);
    const waiting = x.pending || [], p = waiting[0];
    const app = x.source === 'app' && !!x.key;
    const d = (stName === 'approve' || stName === 'question') && p && p.requestId
      ? Decision.shape(p, { provider: x.provider || 'claude', key: app ? x.key : '' }) : null;
    const dec = d ? Decision.parts(d, { density: 'hub', more: waiting.length - 1, answerable: app }) : null;
    const label = d ? (d.question ? 'Has a question' : 'Needs your OK')
      : { approve: 'Needs your OK', question: 'Has a question', 'terminal-wait': 'Waiting in its terminal', reply: asked(x) ? 'Your turn · asked you something' : x.ok === false ? 'Your turn · stopped early' : 'Your turn' }[stName] || 'Waiting';
    const since = stName === 'reply' && x.finishedAt ? ago(x.finishedAt) : (x.lastEventAt ? `waiting ${sinceText(x.lastEventAt)}` : '');
    const who = Decision.who(x.provider || 'claude');
    let body = '', acts = '';
    if (dec) {
      body = dec.body + dec.note;
      if (dec.acts) acts = `${dec.acts}<span class="spacer"></span><button type="button" class="btn quiet sm" data-tr="open">Open chat</button>`;
      else acts = '<button type="button" class="btn gilt sm" data-tr="open">Answer in chat</button>';
    } else if (stName === 'approve') {
      body = `<p class="o-ask">${esc(wantsTo(p))}${p && (p.detail || p.summary) ? `:</p><p class="o-cmd"><code>${esc(p.detail || p.summary)}</code></p>` : '.</p>'}`;
      acts = '<button type="button" class="btn sm" data-tr="open">Open chat</button>';
    } else if (stName === 'question') {
      body = `<p class="o-ask">${esc(who)} asked a question with choices. Open the chat to answer it.</p>`;
      acts = '<button type="button" class="btn gilt sm" data-tr="open">Answer in chat</button>';
    } else if (stName === 'terminal-wait') {
      body = `<p class="o-ask">Waiting for you in its terminal${x.tool ? ` (${esc(x.tool)}${x.detail ? `: <code>${esc(x.detail)}</code>` : ''})` : ''}.</p>`;
      acts = '<button type="button" class="btn sm" data-tr="open">Watch it here</button>';
    } else {
      const said = plainMd(lastLine(x.lastText));
      body = said
        ? `<blockquote class="o-quote">${esc(said.length > 600 ? `${said.slice(0, 599)}…` : said)}</blockquote>`
        : `<p class="o-ask">${esc(who)} finished its turn.</p>`;
      if (app) {
        acts = `<form class="tr-qr"><textarea rows="1" id="trReply" placeholder="Reply to ${esc(who)}…" aria-label="Quick reply to ${esc(x.title || 'this chat')}"></textarea><button class="btn prime sm" type="submit">Send</button></form>
          <div class="tr-qr-row"><button type="button" class="btn quiet sm" data-tr="open">Open chat</button><span class="spacer"></span><button type="button" class="btn quiet sm" data-tr="seen">${ICON.check} Mark as read</button></div>`;
      } else {
        acts = `<button type="button" class="btn sm" data-tr="open">Read it here</button><span class="spacer"></span><button type="button" class="btn quiet sm" data-tr="seen">${ICON.check} Mark as read</button>`;
      }
    }
    const ghosts = (remaining > 2 ? '<div class="tr-ghost tr-ghost-2" aria-hidden="true"></div>' : '')
      + (remaining > 1 ? '<div class="tr-ghost tr-ghost-1" aria-hidden="true"></div>' : '');
    const cls = `tr-card ${NEEDS.has(stName) ? 'needs' : 'reply'}${st.anim ? ` ${st.anim}` : ''}`;
    return `<div class="tr-stack">${ghosts}<article class="${cls}" data-tr-key="${esc(keyOf(x))}"${dec ? ` ${dec.attrs}` : ''}>
      <div class="tr-meta"><span class="${NEEDS.has(stName) ? 'gilt-dot' : 'reply-dot'}" aria-hidden="true"></span><span>${esc(label)}</span>${since ? `<span class="tr-when">${esc(since)}</span>` : ''}</div>
      <h4 class="tr-title"><button type="button" data-tr="open">${esc(x.title || 'New chat')}</button></h4>
      <p class="tr-where">${crestHtml(projectOf(x), 18, 'o-crest')}${whereOf(x)}</p>
      <div class="tr-body">${body}</div>
      <div class="tr-acts">${acts}</div>
    </article></div>`;
  }

  function sinceText(ts) {
    const s = Math.max(0, Math.round((Date.now() - Number(ts || 0)) / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
  }

  function footHtml(item) {
    if (!item) return '<span class="tr-k"><kbd>Esc</kbd> Close</span>';
    const stName = ownStatus(item);
    const p = (item.pending || [])[0];
    const app = item.source === 'app' && !!item.key;
    const keys = [];
    if (stName === 'approve' && app && p && p.requestId) {
      keys.push('<span class="tr-k"><kbd>A</kbd> Allow</span>');
      if (p.canAlways) keys.push('<span class="tr-k"><kbd>S</kbd> Always</span>');
      keys.push('<span class="tr-k"><kbd>D</kbd> Deny</span>');
    } else if (stName === 'reply') {
      if (app) keys.push('<span class="tr-k"><kbd>R</kbd> Reply</span>');
      keys.push('<span class="tr-k"><kbd>M</kbd> Mark read</span>');
    }
    keys.push('<span class="tr-k"><kbd>O</kbd> Open</span>');
    keys.push('<span class="tr-k"><kbd>←</kbd><kbd>→</kbd> Skip</span>');
    keys.push('<span class="tr-k"><kbd>Esc</kbd> Close</span>');
    return keys.join('');
  }

  function render(overrideList = null) {
    const d = ensureDlg();
    const list = overrideList || queue();
    const total = st.handled + list.length;
    const pct = total ? Math.round((st.handled / total) * 100) : 100;
    const fill = $('trProgFill');
    if (fill) fill.style.width = `${list.length ? pct : 100}%`;
    const prev = $('trPrev'), next = $('trNext');
    if (prev) prev.disabled = list.length <= 1;
    if (next) next.disabled = list.length <= 1;

    const countEl = $('trCount'), stage = $('trStage'), foot = $('trFoot');
    if (!list.length) {
      st.curKey = null; st.curReqId = null;
      if (countEl) { countEl.textContent = 'All clear'; countEl.className = 'tr-count clear'; }
      if (stage) {
        stage.innerHTML = `<div class="tr-empty">
          <span class="tr-empty-ic" aria-hidden="true">✓</span>
          <h4>${st.handled ? `All ${st.handled === 1 ? 'set' : `${st.handled} handled`}` : 'Nothing waiting on you'}</h4>
          <p>${st.handled ? 'Every waiting chat has been answered and is carrying on.' : 'Your agents are either working quietly or ready for a new task.'}</p>
          <button type="button" class="btn prime" data-tr="close">Done</button>
        </div>`;
      }
      if (foot) foot.innerHTML = footHtml(null);
      if (d.open) stage.querySelector('[data-tr="close"]')?.focus({ preventScroll: true });
      return;
    }

    const { item, idx } = activeItem(list);
    if (countEl) {
      countEl.textContent = `${idx + 1} of ${list.length}`;
      countEl.className = 'tr-count';
    }
    if (stage) stage.innerHTML = cardHtml(item, list.length);
    if (foot) foot.innerHTML = footHtml(item);
  }

  function sync(force = false) {
    if (!isOpen() || st.busy) return;
    const d = $('triageDlg');
    const list = queue();
    const cur = list.find(x => keyOf(x) === st.curKey);
    const reqId = cur ? (((cur.pending || [])[0] || {}).requestId || null) : null;
    // Preserve in-progress typing in Deny note or quick reply if the same card & request is still active.
    if (!force && cur && reqId === st.curReqId && d.contains(document.activeElement) && isTypingIn(document.activeElement)) {
      const idx = list.indexOf(cur);
      const countEl = $('trCount');
      if (countEl) countEl.textContent = `${idx + 1} of ${list.length}`;
      return;
    }
    render(list);
  }

  function open({ speak = false } = {}) {
    const d = ensureDlg();
    st.handled = 0;
    st.skipped.clear();
    st.curKey = null;
    st.curReqId = null;
    st.anim = 'tr-in';
    render();
    st.anim = '';
    st.open = true;
    if (!d.open) d.showModal();
    const first = d.querySelector('[data-p="allow"], [data-p="answer"], #trReply, [data-tr="open"], [data-tr="close"]');
    if (first && first.tagName !== 'TEXTAREA') first.focus({ preventScroll: true });
    if (speak && typeof VoiceUI === 'object' && VoiceUI.speak) {
      const { item, list } = activeItem();
      if (!item) VoiceUI.speak('Nothing is waiting on you right now.');
      else {
        const p = (item.pending || [])[0];
        const detail = p ? (p.question ? 'has a question' : `wants to ${p.toolName || 'use a tool'}`) : 'has a reply for you';
        VoiceUI.speak(`${list.length} waiting. First: ${item.title || item.folder || 'a chat'} ${detail}.`);
      }
    }
    return true;
  }

  function close() {
    const d = $('triageDlg');
    if (d && d.open) d.close();
  }

  async function onClick(e) {
    const d = $('triageDlg');
    if (e.target === d) { close(); return; }
    const pb = e.target.closest('[data-p]');
    if (pb && pb.tagName === 'BUTTON') {
      const { item } = activeItem();
      return Decision.press(pb, decisionHooks(item));
    }
    const tb = e.target.closest('[data-tr]');
    if (!tb) return;
    const act = tb.dataset.tr;
    if (act === 'close') return close();
    if (act === 'next') return step(1);
    if (act === 'prev') return step(-1);
    if (act === 'seen') return markCurrentRead();
    if (act === 'open') {
      const { item } = activeItem();
      close();
      if (item) return openActivity(item);
    }
    return undefined;
  }

  function onInput(e) {
    if (e.target.matches('form.tr-qr textarea')) {
      e.target.style.height = 'auto';
      e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
    }
  }

  function onKeydown(e) {
    if (e.defaultPrevented) return;
    const { item } = activeItem();
    if (e.target.matches('[data-dec] .dec-why')) {
      if (Decision.key(e, decisionHooks(item, 'tr-out-no'))) return;
    }
    if (e.target.matches('form.tr-qr textarea')) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        wrap(sendReply)(e.target.closest('form'));
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.blur(); return; }
      return;
    }
    if (isTypingIn(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const d = $('triageDlg');
    const k = e.key.toLowerCase();
    if (e.key === 'ArrowRight' || k === 'j') { e.preventDefault(); step(1); return; }
    if (e.key === 'ArrowLeft' || k === 'k') { e.preventDefault(); step(-1); return; }
    if (!item) return;
    if (k === 'a') {
      const btn = d.querySelector('[data-p="allow"]');
      if (btn && !btn.hidden && !btn.disabled) { e.preventDefault(); wrap(() => Decision.press(btn, decisionHooks(item, 'tr-out-ok')))(); }
    } else if (k === 's') {
      const btn = d.querySelector('[data-p="always"]');
      if (btn && !btn.hidden && !btn.disabled) { e.preventDefault(); wrap(() => Decision.press(btn, decisionHooks(item, 'tr-out-ok')))(); }
    } else if (k === 'd') {
      const btn = d.querySelector('[data-p="deny"]');
      if (btn && !btn.hidden && !btn.disabled) { e.preventDefault(); Decision.press(btn, decisionHooks(item, 'tr-out-no')); }
    } else if (k === 'r') {
      const ta = $('trReply');
      if (ta) { e.preventDefault(); ta.focus(); }
    } else if (k === 'm') {
      const btn = d.querySelector('[data-tr="seen"]');
      if (btn) { e.preventDefault(); markCurrentRead(); }
    } else if (k === 'o') {
      e.preventDefault();
      close();
      openActivity(item);
    }
  }

  function voiceAction(action) {
    if (!isOpen()) return false;
    if (action === 'next' || action === 'skip') { step(1); return true; }
    if (action === 'prev') { step(-1); return true; }
    if (action === 'seen') { markCurrentRead(); return true; }
    if (action === 'open') {
      const { item } = activeItem();
      close();
      if (item) openActivity(item);
      return true;
    }
    if (action === 'close') { close(); return true; }
    return false;
  }

  return { open, close, sync, isOpen, currentPending, onVoiceAnswered, voiceAction, step };
})();
window.Triage = Triage;
