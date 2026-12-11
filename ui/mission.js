'use strict';
/* Live Mission Control Grid (ui/mission.css): 2x2 live flight deck showing active, waiting,
   and ready agents simultaneously with inline Decision approvals, Stop, and quick replies. */
const Mission = (() => {
  const st = {
    open: false,
    filter: 'all',   // 'all' | 'needs' | 'working' | 'claude' | 'codex' | 'gemini' | 'cursor'
  };

  function ensureDlg() {
    let d = $('missionDlg');
    if (d) return d;
    document.body.insertAdjacentHTML('beforeend', `
      <dialog id="missionDlg" class="mc-dlg" aria-labelledby="mcTitle">
        <div class="mc-head">
          <h3 id="mcTitle">Mission control</h3>
          <span class="mc-summary" id="mcSummary"></span>
          <div class="mc-filters" id="mcFilters" role="group" aria-label="Filter live agents"></div>
          <button type="button" class="icon" data-mc="close" aria-label="Close mission control" title="Close (Esc)">✕</button>
        </div>
        <div class="mc-body" id="mcBody"></div>
      </dialog>
    `);
    d = $('missionDlg');
    d.addEventListener('close', () => { st.open = false; });
    d.addEventListener('click', wrap(onClick));
    d.addEventListener('submit', e => {
      const f = e.target.closest('form.mc-qr');
      if (!f) return;
      e.preventDefault();
      wrap(sendQuick)(f);
    });
    d.addEventListener('keydown', e => {
      if (e.target.matches('[data-dec] .dec-why')) {
        const tile = e.target.closest('.mc-tile');
        const x = tile && findActivity(tile.dataset.mcKey);
        if (Decision.key(e, tileHooks(x))) return;
      }
    });
    return d;
  }

  function allChats() {
    const A = typeof awaiting === 'function' ? awaiting() : [];
    const W = typeof atWork === 'function' ? atWork() : [];
    const Q = typeof quietOpen === 'function' ? quietOpen().filter(x => x.source === 'app' && x.phase !== 'ended') : [];
    const seen = new Set(), out = [];
    for (const x of [...A, ...W, ...Q]) {
      const k = keyOf(x);
      if (seen.has(k) || isCommander(x.sessionId)) continue;
      seen.add(k);
      out.push(x);
    }
    return out;
  }

  function filteredChats(all = allChats()) {
    if (st.filter === 'needs') return all.filter(x => NEEDS.has(ownStatus(x)) || ownStatus(x) === 'reply');
    if (st.filter === 'working') return all.filter(x => statusOf(x) === 'working');
    if (['claude', 'codex', 'gemini', 'cursor'].includes(st.filter)) return all.filter(x => (x.provider || 'claude') === st.filter);
    return all;
  }

  function tileHooks(x) {
    const who = (x && x.title) || 'The chat';
    return {
      done: (decision, how) => {
        toast(how === 'answer' ? `Answered. ${who} carries on.` : decision === 'deny' ? `Denied. ${who} will try something else.` : `Allowed. ${who} carries on.`, 2200);
        loadActivity().then(() => { renderLive(); renderNav(); sync(true); }).catch(() => {});
      },
      stale: () => loadActivity().then(() => { renderLive(); renderNav(); sync(true); }).catch(() => {}),
    };
  }

  function tileHtml(x) {
    const stOwn = ownStatus(x), stAll = statusOf(x), k = keyOf(x);
    const prov = x.provider || 'claude';
    const provLabel = PROV_NAME[prov] || prov;
    const waiting = x.pending || [], p = waiting[0];
    const app = x.source === 'app' && !!x.key;
    const d = (stOwn === 'approve' || stOwn === 'question') && p && p.requestId
      ? Decision.shape(p, { provider: prov, key: app ? x.key : '' }) : null;
    const dec = d ? Decision.parts(d, { density: 'hub', more: waiting.length - 1, answerable: app }) : null;
    const isWorking = stAll === 'working';
    const isNeeds = NEEDS.has(stOwn);
    const isReply = stOwn === 'reply';
    const tileCls = isNeeds ? 'needs' : isWorking ? 'working' : isReply ? 'reply' : 'quiet';
    const dotCls = isNeeds ? 'gilt-dot' : isWorking ? 'ember-dot' : isReply ? 'reply-dot' : 'ready-dot';
    const stateLabel = isNeeds ? (stOwn === 'question' ? 'Has a question' : 'Needs your OK')
      : isWorking ? (x.phase === 'tool' && x.tool ? (VERB_NOW[x.tool] || 'Working') : x.phase === 'thinking' ? 'Thinking' : x.phase === 'writing' ? 'Writing' : 'Working')
      : isReply ? 'Your turn' : 'Ready';

    let mid = '', foot = '';
    if (dec) {
      mid = dec.body + dec.note;
      foot = dec.acts ? dec.acts : '<button type="button" class="btn gilt sm" data-mc="open">Answer in chat</button>';
    } else if (isWorking) {
      const w = x.partner && ownStatus(x) !== 'working' && ownStatus(x.partner) === 'working' ? x.partner : x;
      const step = w.phase === 'tool' && (w.tool || w.detail)
        ? `<div class="o-step"><span class="v">${esc(VERB_NOW[w.tool] || 'Using')}</span><code>${esc(w.detail || w.tool || '')}</code></div>` : '';
      const said = plainMd(lastLine(w.lastText));
      const quote = said ? `<p class="mc-t-quote">${esc(said)}</p>` : (w.lastPrompt ? `<p class="mc-t-quote">You asked: ${esc(w.lastPrompt)}</p>` : '<p class="o-ask">Working…</p>');
      mid = step + quote;
      const sp = sparkSvg(x.spark);
      foot = sp || app
        ? `${sp}<span class="spacer"></span>${app ? '<button type="button" class="btn quiet sm" data-mc="stop" title="Stop current reply">Stop</button>' : ''}`
        : '<span class="mc-t-note">Running in terminal</span>';
    } else {
      const said = plainMd(lastLine(x.lastText));
      mid = said ? `<p class="mc-t-quote">${esc(said)}</p>` : `<p class="o-ask">${esc(provLabel)} is ready for your next message.</p>`;
      foot = app
        ? `<form class="mc-qr"><input type="text" placeholder="Message ${esc(provLabel)}…" aria-label="Quick message to ${esc(x.title || provLabel)}" autocomplete="off"><button type="submit" class="btn prime sm">Send</button></form>`
        : '<span class="mc-t-note">Open in terminal</span>';
    }

    return `<article class="mc-tile ${tileCls}" data-mc-key="${esc(k)}"${dec ? ` ${dec.attrs}` : ''}>
      <div class="mc-t-top">
        <span class="mc-t-state"><span class="${dotCls}" aria-hidden="true"></span>${esc(stateLabel)}</span>
        <span class="mc-t-prov ${esc(prov)}"><i aria-hidden="true"></i>${esc(provLabel)}</span>
        <div class="mc-t-acts">
          ${isReply ? `<button type="button" class="btn quiet sm" data-mc="seen" title="Mark as read" aria-label="Mark as read">${ICON.check}</button>` : ''}
          <button type="button" class="btn quiet sm" data-mc="open" title="Open full chat">Open</button>
        </div>
      </div>
      <h4 class="mc-t-title"><button type="button" data-mc="open">${esc(x.title || 'New chat')}</button></h4>
      <p class="mc-t-where">${crestHtml(projectOf(x), 16, 'o-crest')}${whereOf(x)}</p>
      <div class="mc-t-mid">${mid}</div>
      <div class="mc-t-foot">${foot}</div>
    </article>`;
  }

  function render() {
    ensureDlg();
    const all = allChats();
    const needsN = all.filter(x => NEEDS.has(ownStatus(x)) || ownStatus(x) === 'reply').length;
    const workN = all.filter(x => statusOf(x) === 'working').length;
    const sum = $('mcSummary');
    if (sum) sum.textContent = all.length ? `${all.length} active · ${needsN} awaiting · ${workN} working` : 'All quiet';

    const provs = [...new Set(all.map(x => x.provider || 'claude'))];
    const known = provs.filter(p => ['claude', 'codex', 'gemini', 'cursor'].includes(p));
    const saga = document.documentElement.dataset.family === 'saga';
    const filters = [
      ['all', `All (${all.length})`],
      ...(needsN ? [['needs', `Awaiting (${needsN})`]] : []),
      ...(workN ? [['working', `Working (${workN})`]] : []),
      // One assistant chip would only repeat All, so they show when there are two or more to tell apart, with counts.
      // Imperial and Rebel keep theirs as they were.
      ...(saga ? known.map(p => [p, PROV_NAME[p] || p]) : known.length > 1 ? known.map(p => [p, `${PROV_NAME[p] || p} (${all.filter(x => (x.provider || 'claude') === p).length})`]) : []),
    ];
    if (!filters.some(([k]) => k === st.filter)) st.filter = 'all';
    const fEl = $('mcFilters');
    if (fEl) {
      fEl.innerHTML = filters.map(([k, label]) => `<button type="button" class="mc-chip" data-mc-filter="${esc(k)}" aria-pressed="${st.filter === k}">${esc(label)}</button>`).join('');
    }

    const list = filteredChats(all).slice(0, 6);
    const body = $('mcBody');
    if (!body) return;
    if (!list.length) {
      body.innerHTML = `<div class="mc-empty"><h4>No matching live chats</h4><p>Start a chat with Claude, Codex, Gemini, or Cursor and watch them work side-by-side here.</p><button type="button" class="btn prime" data-mc="new">New chat</button></div>`;
      return;
    }
    body.innerHTML = `<div class="mc-grid${list.length === 1 ? ' n1' : ''}">${list.map(tileHtml).join('')}</div>`;
  }

  function sync(force = false) {
    if (!isOpen()) return;
    const d = $('missionDlg');
    if (!force && d.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return;
    render();
  }

  function isOpen() {
    const d = $('missionDlg');
    return !!(d && d.open && st.open);
  }

  function open(filter = 'all') {
    const d = ensureDlg();
    st.filter = filter || 'all';
    render();
    st.open = true;
    if (!d.open) d.showModal();
    return true;
  }

  function close() {
    const d = $('missionDlg');
    if (d && d.open) d.close();
  }

  async function sendQuick(form) {
    const tile = form.closest('.mc-tile');
    const x = tile && findActivity(tile.dataset.mcKey);
    const inp = form.querySelector('input');
    const text = (inp ? inp.value : '').trim();
    if (!x || !x.key || !text) return;
    form.querySelectorAll('input, button').forEach(el => { el.disabled = true; });
    try {
      await api('/api/chat/send', { key: x.key, text });
      inp.value = '';
      markSeen(x);
      toast(`Sent to ${x.title || 'the chat'}.`, 2000);
      loadActivity().then(() => { renderLive(); renderNav(); sync(true); }).catch(() => {});
    } finally {
      if (form.isConnected) form.querySelectorAll('input, button').forEach(el => { el.disabled = false; });
    }
  }

  async function onClick(e) {
    const d = $('missionDlg');
    if (e.target === d) { close(); return; }
    const flt = e.target.closest('[data-mc-filter]');
    if (flt) { st.filter = flt.dataset.mcFilter; render(); return; }
    const pb = e.target.closest('[data-p]');
    if (pb && pb.tagName === 'BUTTON') {
      const tile = pb.closest('.mc-tile');
      const x = tile && findActivity(tile.dataset.mcKey);
      return Decision.press(pb, tileHooks(x));
    }
    const b = e.target.closest('[data-mc]');
    if (!b) return;
    const act = b.dataset.mc;
    if (act === 'close') return close();
    if (act === 'new') { close(); return openNewChat(); }
    const tile = b.closest('.mc-tile');
    const x = tile && findActivity(tile.dataset.mcKey);
    if (!x) return;
    if (act === 'open') { close(); return openActivity(x); }
    if (act === 'seen') { markSeen(x); sync(true); return; }
    if (act === 'stop' && x.key) {
      await api('/api/chat/interrupt', { key: x.key });
      toast(`Stopped ${x.title || 'chat'}.`, 1800);
      loadActivity().then(() => { renderLive(); renderNav(); sync(true); }).catch(() => {});
    }
  }

  return { open, close, sync, isOpen };
})();
window.Mission = Mission;
