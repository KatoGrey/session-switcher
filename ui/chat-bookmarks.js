'use strict';
// Device-local pointers into the conversation. Only the label the user
// approves is saved. The chat supplies its own current title and messages.
window.ChatBookmarks = (() => {
  const key = 'message-bookmarks';
  const same = (a, b) => a.id === b.id && a.message === b.message;
  const currentId = () => String(C.sessionId || C.watch?.sessionId || '').toLowerCase();
  const here = x => ChatUI.isOpen() && x.id === currentId();
  function read() {
    try {
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(list)) return list.filter(x => x && typeof x.id === 'string' && typeof x.message === 'string'
        && typeof x.label === 'string' && Number.isFinite(x.at));
    } catch { /* storage unavailable */ }
    return [];
  }
  function write(list, error) {
    try {
      if (list.length) localStorage.setItem(key, JSON.stringify(list));
      else localStorage.removeItem(key);
      return true;
    } catch {
      error.textContent = 'Couldn’t save this change. Check storage on this device.';
      return false;
    }
  }

  function items(node) {
    const id = currentId();
    if (!id || !node) return [];
    const user = node.matches('.umsg');
    const el = user || node.matches('.part[data-mid]') ? node
      : [...node.querySelectorAll('.part[data-mid]')].find(x => x.querySelector('.final > .md'));
    const message = el && ChatReading.identity(el);
    if (!message) return [];
    const record = { id, message };
    const live = user && ChatReading.identity(el, true);
    const previous = read().find(x => same(x, record) || (live && x.id === id && x.message === live));
    const label = previous ? 'Edit bookmark…' : user ? 'Bookmark message…' : 'Bookmark reply…';
    return [{ glyph: '⚑', label, hint: 'on this device', run: () => {
      const text = user ? RAW.get(el) || el.querySelector('.utext')?.textContent : el.querySelector('.final > .md')?.textContent;
      const suggestion = plainMd(text).slice(0, 96).trim() || (user ? 'My message' : 'Reply');
      edit(previous || { ...record, label: suggestion });
    } }];
  }
  function dialog(id, title, html) {
    const d = document.createElement('dialog');
    d.id = id; d.className = 'bm-dialog'; d.setAttribute('aria-labelledby', id + 'Title');
    d.innerHTML = `<div class="setup-head"><h3 id="${id}Title">${title}</h3><button type="button" class="icon" aria-label="Close" data-bm-close>✕</button></div>${html}`;
    d.addEventListener('click', e => { if (e.target.closest('[data-bm-close]')) d.close(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    return d;
  }
  function edit(record, changed) {
    if ($('bookmarkEdit')?.open) return;
    const d = dialog('bookmarkEdit', record.at ? 'Edit bookmark' : 'Bookmark message', `<form class="bm-edit">
      <label>Bookmark name<input id="bookmarkName" maxlength="120" autocomplete="off" required autofocus></label>
      <p>The name and the message’s location stay on this device.</p>
      <p role="alert"></p>
      <div class="d-row"><span class="spacer"></span><button type="button" class="btn" data-bm-close>Cancel</button>
      <button type="submit" class="btn prime">Save bookmark</button></div>
    </form>`);
    const input = d.querySelector('input'), error = d.querySelector('[role="alert"]');
    input.value = record.label;
    d.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const label = input.value.trim();
      if (!label) { error.textContent = 'Give the bookmark a name.'; input.focus(); return; }
      const list = read(), other = list.find(x => same(x, record));
      if (other?.at !== record.at) { error.textContent = 'This bookmark changed in another window. Reopen it to edit the latest version.'; return; }
      const updated = { ...record, label, at: Date.now() };
      if (!write([updated, ...list.filter(x => !same(x, record))], error)) return;
      d.close();
      if (changed) changed();
      else toast('Bookmark saved.', 5000, { label: 'View bookmarks', run: show }, { id: 'bookmark' });
    });
    d.showModal(); input.select();
  }

  let navigation = 0;
  async function jump(x) {
    const job = ++navigation;
    if (!here(x)) await openChatFromNav(x.id, { inWindow: true });
    if (job !== navigation || !here(x)) return;
    ChatReading.cancel();
    const gen = C.gen;
    const valid = () => gen === C.gen && job === navigation && here(x) && !C.switching;
    const stop = () => { if (job === navigation) navigation++; };
    const chat = $('chat'), events = ['wheel', 'pointerdown', 'touchstart', 'keydown'];
    for (const name of events) chat.addEventListener(name, stop, { passive: true, capture: true });
    try {
      let el = ChatReading.locate(x.message);
      const deadline = Date.now() + 15000;
      for (let i = 0; !el && valid() && !$('cEarlier').hidden && i < 60 && Date.now() < deadline; i++) {
        const before = `${C.historyStart}:${C.historyCursor}:${$('cFeed').childElementCount}`;
        await loadEarlier();
        if (!valid()) return;
        el = ChatReading.locate(x.message);
        if (before === `${C.historyStart}:${C.historyCursor}:${$('cFeed').childElementCount}`) break;
      }
      if (!valid()) return;
      if (!el) { toast('Couldn’t find this message in the available history. Your bookmark is still saved.', 6000); return; }
      const s = scroller();
      for (const old of $('cFeed').querySelectorAll('.bookmark-target')) old.classList.remove('bookmark-target');
      el.classList.add('bookmark-target');
      el.tabIndex = -1; el.focus({ preventScroll: true });
      const align = () => {
        if (valid() && el.isConnected) s.scrollTop += (el.getBoundingClientRect().top - s.getBoundingClientRect().top) / uiScale() - 54;
      };
      align();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      align();
      if (valid()) { syncJump(); ChatReading.capture(); }
      setTimeout(() => el.classList.remove('bookmark-target'), 3000);
    } finally {
      for (const name of events) chat.removeEventListener(name, stop, true);
    }
  }

  function show() {
    if ($('bookmarks')?.open) return;
    toast.dismiss('bookmark');
    const d = dialog('bookmarks', 'Message bookmarks', `<div class="bm-list">
      <input type="search" id="bookmarkQuery" aria-label="Find a bookmark" placeholder="Filter by name, chat or project" autocomplete="off" autofocus>
      <p role="alert"></p>
      <ul aria-label="Bookmarks on this device"></ul>
      <div class="bm-footer"><p class="bm-status" role="status"></p>
        <button type="button" class="btn sm" data-bm-undo hidden>Undo removal</button>
      </div>
    </div>`);
    const q = d.querySelector('input'), ul = d.querySelector('ul'), error = d.querySelector('[role="alert"]');
    const undo = d.querySelector('[data-bm-undo]');
    let rows = [], removed = null;
    function render() {
      const filter = q.value.trim().toLowerCase();
      const items = read().map(record => {
        const [s, p] = sessionById(record.id);
        const context = here(record) ? 'This chat' : s ? `${p.name} · ${s.title || 'New chat'}` : 'Chat unavailable';
        return { record, context, available: !!s || here(record) };
      });
      rows = items.filter(x => (x.record.label + ' ' + x.context).toLowerCase().includes(filter));
      rows.sort((a, b) => Number(here(b.record)) - Number(here(a.record)) || b.record.at - a.record.at);
      ul.innerHTML = rows.map(({ record, context, available }, i) => `<li>
        <button type="button" data-bm-jump="${i}"${available ? '' : ' disabled'}>
          <span>${esc(record.label)}</span><small>${esc(context)}</small>
        </button>
        <button type="button" class="btn quiet sm" data-bm-edit="${i}" aria-label="Rename ${esc(record.label)}">Rename</button>
        <button type="button" class="icon" data-bm-delete="${i}" title="Remove bookmark" aria-label="Remove ${esc(record.label)}">✕</button>
      </li>`).join('');
      d.querySelector('.bm-status').textContent = !items.length
        ? 'Use the ⋯ menu on a reply or right-click a message to save a bookmark on this device.'
        : !rows.length ? 'No matching bookmarks.' : `${plural(rows.length, 'bookmark')} on this device`;
    }
    q.addEventListener('input', render);
    q.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' || e.key === 'ArrowDown') {
        e.preventDefault();
        const first = ul.querySelector('[data-bm-jump]:enabled');
        if (e.key === 'Enter') first?.click(); else first?.focus();
      }
    });
    ul.addEventListener('click', e => {
      const button = e.target.closest('button');
      if (!button) return;
      const { bmJump, bmEdit, bmDelete } = button.dataset;
      const x = rows[Number(bmJump ?? bmEdit ?? bmDelete)]?.record;
      if (!x) return;
      if (bmJump !== undefined) { d.close(); wrap(jump)(x); }
      if (bmEdit !== undefined) edit(x, () => { render(); q.focus(); });
      if (bmDelete !== undefined) {
        const list = read();
        if (!list.some(r => same(r, x) && r.at === x.at)) { render(); return; }
        if (!write(list.filter(r => !same(r, x)), error)) return;
        removed = x; undo.hidden = false;
        render(); q.focus();
      }
    });
    undo.addEventListener('click', () => {
      if (!removed) return;
      const list = read();
      if (!list.some(r => same(removed, r)) && !write([removed, ...list], error)) return;
      removed = null; undo.hidden = true; render(); q.focus();
    });
    const sync = e => { if (!e.key || e.key === key) render(); };
    window.addEventListener('storage', sync);
    d.addEventListener('close', () => window.removeEventListener('storage', sync));
    render(); d.showModal(); q.focus();
  }
  return { items, show };
})();
