'use strict';

// Incoming activity can change a row while the user is working through
// its buttons with Tab. Keep the same control or return to the count.
function patchChatRows(results, html, fallback) {
  if (results._html === html) return;
  const active = document.activeElement, row = active.closest('[data-row]');
  const focus = row && results.contains(row) && active.closest('button');
  const index = focus && [...row.querySelectorAll('button')].indexOf(focus);
  results.innerHTML = html;
  results._html = html;
  if (focus) {
    const match = results.querySelector(`[data-row="${CSS.escape(row.dataset.row)}"]`);
    (match?.querySelectorAll('button')[index] || fallback).focus({ preventScroll: true });
  }
}

function chatSearchField(id, label, placeholder) {
  return `<label><span class="sr">${esc(label)}</span>
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="m12.5 12.5 5 5" stroke-linecap="round"/></svg>
    <input type="search" id="${id}" required autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}" enterkeyhint="search">
  </label>`;
}

// One search owns the page, its request and the next indexing check. A refresh updates only
// the results, so typing, keyboard focus and the reader's place survive a slow first index.
const ChatSearch = (() => {
  const defaults = () => ({ provider: '', cwd: '', sort: 'relevance', offset: 0 });
  let filters = defaults(), pending = null, timer = null, error = '', resume = false;
  const storageKey = 'saved-searches';

  // Opt-in only. A saved query remembers how to look, with no message
  // excerpts, result identifiers or automatic history on this device.
  function saved() {
    try {
      const list = JSON.parse(store(storageKey) || '[]');
      if (Array.isArray(list)) return list.filter(x => x && typeof x.q === 'string' && x.q.trim()
        && typeof x.cwd === 'string' && typeof x.provider === 'string' && ['recent', 'relevance'].includes(x.sort));
    } catch { /* start with an empty list */ }
    return [];
  }
  const matches = x => x.q === S.q && x.cwd === filters.cwd && x.provider === filters.provider && x.sort === filters.sort;
  function savedItems() {
    const items = saved().map(x => {
      const folder = x.cwd && (S.projects.find(p => p.cwd === x.cwd)?.name || x.cwd);
      const hint = [folder, PROV_NAME[x.provider], x.sort === 'recent' ? 'Newest first' : 'Best match'].filter(Boolean).join(' · ');
      return { glyph: '★', t: x.q, s: hint, text: `${x.q} ${hint}`, frec: false, run: () => start(x.q, x) };
    });
    return items.length ? items : [{ note: 'Search messages and choose “Save search” to keep a shortcut on this device.' }];
  }
  function showSave() {
    const button = $('searchSave');
    if (!button) return;
    const pinned = saved().some(matches);
    button.disabled = !S.q || $('searchQuery').value.trim() !== S.q || !!(pending && !S.hits);
    button.setAttribute('aria-pressed', String(pinned));
    button.title = pinned ? 'Remove this saved search' : 'Save this search and its filters on this device';
    button.setAttribute('aria-label', button.title);
    button.querySelector('span').textContent = pinned ? 'Saved' : 'Save search';
  }
  function toggleSaved() {
    const list = saved(), remove = list.some(matches);
    if (remove) list.splice(list.findIndex(matches), 1);
    else {
      const { cwd, provider, sort } = filters;
      list.unshift({ q: S.q, cwd, provider, sort });
    }
    try {
      if (list.length) localStorage.setItem(storageKey, JSON.stringify(list));
      else localStorage.removeItem(storageKey);
    } catch { toast('Couldn’t change saved searches. Check storage on this device.', 6000); return; }
    showSave();
    toast(remove ? 'Removed from saved searches.' : 'Saved on this device. Find it in Saved searches in the command menu.');
  }
  window.addEventListener('storage', e => { if (!e.key || e.key === storageKey) showSave(); });

  function cancel() {
    clearTimeout(timer);
    timer = null;
    pending?.abort();
    pending = null;
  }
  function leave() {
    resume = !!(pending || timer);
    cancel();
  }

  async function request({ refresh = false, page = false, navigation, reuse = false, sync = false } = {}) {
    cancel();
    const controller = pending = new AbortController();
    const params = new URLSearchParams({ q: S.q });
    if ((page || reuse) && S.hits?.searchId) params.set('searchId', S.hits.searchId);
    for (const [key, value] of Object.entries(filters)) {
      if (value && !(key === 'sort' && value === 'relevance')) params.set(key, value);
    }
    error = '';
    if (!refresh) S.hits = null;
    try {
      // Let the navigation's own focus and scroll changes finish before the form is interactive.
      if (navigation) await navigation;
      if (pending !== controller || S.view !== 'search') return;
      render();
      if (page && $('searchCount')) {
        $('searchCount').focus({ preventScroll: true });
        $('searchCount').scrollIntoView({ block: 'start', behavior: 'instant' });
      }
      if (sync) {
        await loadSessions();
        if (pending !== controller || S.view !== 'search') return;
        renderNav();
      }
      const data = await api('/api/search?' + params, null, { signal: controller.signal });
      if (pending !== controller || S.view !== 'search') return;
      if (!Array.isArray(data?.hits)) throw new Error('The app couldn’t read these results.');
      S.hits = data;
      filters.offset = data.offset || 0;
      if (data.progress && !data.progress.ready) {
        timer = setTimeout(() => {
          if (S.view === 'search') request({ refresh: true });
        }, 1500);
      }
    } catch (err) {
      if (pending !== controller || S.view !== 'search') return;
      error = err.message || 'Couldn’t search chats.';
    } finally {
      if (pending === controller) {
        pending = null;
        render();
      }
    }
  }

  function start(q, preset) {
    q = String(q || '').trim();
    if (!q) return;
    filters = preset ? { provider: preset.provider, cwd: preset.cwd, sort: preset.sort, offset: 0 } : defaults();
    resume = false;
    S.q = q;
    S.hits = null;
    if ($('searchQuery')) $('searchQuery').value = q;
    return request({ navigation: go('search') });
  }

  function mount() {
    const recent = Trail[Trail.length - 1]?.view === 'recent';
    $('page').innerHTML = `<section class="search-page" aria-labelledby="searchTitle">
      <header class="f-head"><h1 id="searchTitle">Search chats</h1>
        <button type="button" class="btn quiet sm" id="searchBack">${recent ? 'Back to recent chats' : 'Back to the hub'}</button>
      </header>
      <form role="search" id="searchForm">
        <div class="search-line">
          ${chatSearchField('searchQuery', 'Search names, folders and messages', 'Names, folders and messages')}
          <button type="submit" class="btn prime">Search</button>
        </div>
        <div class="search-tools">
          <select id="searchProject" aria-label="Filter by project"></select>
          <select id="searchProvider" aria-label="Filter by assistant"></select>
          <button type="button" id="searchClear" class="btn quiet sm" hidden>Clear filters</button>
          <button type="button" id="searchSave" class="btn quiet sm">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" fill="none" stroke-width="1.65" stroke-linejoin="round"><path d="M5 3q0-1 1-1h8q1 0 1 1v15l-5-4-5 4z"/></svg><span>Save search</span>
          </button>
          <select id="searchSort" aria-label="Sort results"><option value="relevance">Best match</option><option value="recent">Newest first</option></select>
        </div>
      </form>
      <div class="search-status">
        <span id="searchCount" tabindex="-1" role="status"></span>
        <span id="searchProgress"></span>
      </div>
      <div class="search-error" id="searchError" hidden><span role="alert"></span><button class="btn sm" id="searchRetry">Try again</button></div>
      <div class="search-error" id="searchMissing" hidden><span role="status"></span><button class="btn sm" id="searchRefresh">Refresh results</button></div>
      <div id="searchResults"></div>
      <nav id="searchPages" aria-label="Search results pages" hidden>
        <button class="btn" data-search-step="-1">← Previous</button>
        <span></span>
        <button class="btn" data-search-step="1">Next →</button>
      </nav>
    </section>`;
    $('searchBack').onclick = () => { if (!recent || !goBackPage()) go('hub'); };
    $('searchQuery').value = S.q;
    $('searchQuery').addEventListener('input', showSave);
    $('searchSave').onclick = toggleSaved;
    $('searchForm').addEventListener('submit', e => {
      e.preventDefault();
      const q = $('searchQuery').value.trim();
      if (!q) { $('searchQuery').focus(); return; }
      S.q = q;
      filters.offset = 0;
      request();
    });
    for (const [id, key] of [['searchProvider', 'provider'], ['searchProject', 'cwd'], ['searchSort', 'sort']]) {
      $(id).addEventListener('change', e => {
        filters[key] = e.target.value;
        filters.offset = 0;
        request({ reuse: true });
      });
    }
    $('searchClear').onclick = () => {
      filters = { ...defaults(), sort: filters.sort };
      $('searchProject').focus();
      request({ reuse: true });
    };
    $('searchRefresh').onclick = () => {
      $('searchCount').focus({ preventScroll: true });
      request({ refresh: true, sync: true });
    };
    $('searchRetry').onclick = () => {
      $('searchQuery').focus();
      request({ refresh: !!S.hits, sync: !!S.hits?.hits.some(x => !sessionById(x.id)[0]) });
    };
    $('searchPages').onclick = e => {
      const step = e.target.closest('[data-search-step]');
      if (!step || !S.hits) return;
      filters.offset += Number(step.dataset.searchStep) * S.hits.pageSize;
      request({ page: true });
    };
  }

  // A selected filter can have zero matches under the other filter. Keep it visible and removable.
  function options(el, first, items, value, fallback) {
    if (value && !items.some(item => item[0] === value)) items.push([value, fallback, 0]);
    const html = `<option value="">${first}</option>` + items.map(([id, label, count]) =>
      `<option value="${esc(id)}">${esc(label)} (${count})</option>`).join('');
    if (el._options !== html) { el.innerHTML = html; el._options = html; }
    el.value = value;
  }

  function render() {
    if (S.view !== 'search') return;
    if (!$('searchForm')) mount();
    if (resume) { resume = false; return request({ refresh: true }); }
    const h = S.hits, progress = h?.progress, reading = progress && !progress.ready && !error;
    const folders = h?.projects || [];
    const names = new Set(), repeated = new Set();
    for (const p of folders) { if (names.has(p.name)) repeated.add(p.name); names.add(p.name); }
    const projects = folders.map(p => [p.cwd, repeated.has(p.name) ? p.cwd : p.name, p.count]);
    const providers = Object.entries(h?.providers || {}).map(([id, count]) => [id, PROV_NAME[id] || id, count]);
    if (h || !$('searchProject').options.length || error) {
      options($('searchProject'), 'All projects', projects.sort(byLabel), filters.cwd, filters.cwd);
      options($('searchProvider'), 'All assistants', providers.sort(byLabel), filters.provider, PROV_NAME[filters.provider]);
    }
    $('searchProject').value = filters.cwd;
    $('searchProvider').value = filters.provider;
    $('searchSort').value = filters.sort;
    $('searchClear').hidden = !filters.provider && !filters.cwd;
    showSave();
    $('searchError').hidden = !error;
    $('searchError').querySelector('span').textContent = error;
    $('searchProgress').textContent = reading ? `Reading chats · ${progress.done} of ${progress.total}` : '';
    const visible = [];
    for (const hit of h?.hits || []) {
      const [s, p] = sessionById(hit.id);
      if (s) visible.push(rowHtml(s, p.name, hit));
    }
    const total = h?.total ?? visible.length, from = h?.offset || 0, size = h?.pageSize || 60;
    const range = total > size ? `${from + 1}–${from + h.hits.length} of ` : '';
    const summary = h ? `${range}${total} ${total === 1 ? 'chat' : 'chats'}` : error ? '' : 'Searching…';
    if ($('searchCount').textContent !== summary) $('searchCount').textContent = summary;
    const results = $('searchResults');
    results.setAttribute('aria-busy', String(!!pending));
    const missing = (h?.hits.length || 0) - visible.length;
    $('searchMissing').hidden = !missing || !!error || !!pending;
    if (missing) $('searchMissing').querySelector('span').textContent = missing === 1
      ? 'One matching chat is missing from this window’s chat list.'
      : `${missing} matching chats are missing from this window’s chat list.`;
    const empty = visible.length || missing || !h || reading || error ? '' : emptyArt('search', filters.provider || filters.cwd
      ? 'No chats match these filters. Clear filters or try fewer words.'
      : 'No matches. Try fewer words or a project name. Very long chats include only their earliest and latest messages.');
    const html = visible.length ? `<ul class="rows">${visible.join('')}</ul>` : empty;
    patchChatRows(results, html, $('searchCount'));
    const pages = $('searchPages');
    pages.hidden = total <= size;
    if (!pages.hidden) {
      pages.querySelector('span').textContent = `Page ${1 + Math.floor(from / size)} of ${Math.ceil(total / size)}`;
      pages.querySelector('[data-search-step="-1"]').disabled = from === 0;
      pages.querySelector('[data-search-step="1"]').disabled = from + size >= total;
    }
  }
  const byLabel = (a, b) => a[1].localeCompare(b[1]);
  const savedAction = () => ({ glyph: '★', t: 'Saved searches', s: 'search messages again on this device', alias: 'saved pinned searches filters', pageTitle: 'Saved searches', placeholder: 'Find a saved search…', page: savedItems });
  return { start, render, leave, savedAction };
})();

function runSearch(q) { return ChatSearch.start(q); }
