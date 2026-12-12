'use strict';

// Filter the list the app already has. Only submitting the form searches
// transcripts. Keep the current page in this window for the trip back.
const ChatRecent = (() => {
  const size = 60;
  let query = '', offset = 0, provider = 'all';

  function clear() { query = ''; offset = 0; }
  function mount() {
    const step = dir => `<button type="button" class="btn sm" data-recent-step="${dir}">${dir < 0 ? '← Previous' : 'Next →'}</button>`;
    $('page').innerHTML = `<div id="guardSlot"></div>
      <section class="search-page recent-page" aria-labelledby="recentTitle">
        <header class="f-head">
          <h1 id="recentTitle">Recent chats</h1>
          <div class="recent-links">
            <button type="button" id="recentBookmarks" class="btn quiet sm">Message bookmarks</button>
            <button type="button" id="recentSaved" class="btn quiet sm">Saved searches</button>
            <button type="button" id="recentOutbox" class="btn quiet sm" hidden>Outbox</button>
          </div>
        </header>
        <form id="recentForm" role="search" class="search-line">
          ${chatSearchField('recentQuery', 'Filter by chat title or project', 'Chat or project')}
          <button class="btn" type="submit" id="recentFull">Search messages</button>
        </form>
        <div class="recent-assistants" id="recentProviders" role="group" aria-label="Filter by assistant"></div>
        <div class="search-status">
          <span tabindex="-1" role="status" id="recentCount"></span>
          <nav id="recentPages" aria-label="Recent chat pages" hidden>${step(-1)}${step(1)}</nav>
        </div>
        <div id="recentRows"></div>
        <nav id="recentFoot" aria-label="More recent chat pages" hidden>${step(-1)}<span></span>${step(1)}</nav>
      </section>`;
    const input = $('recentQuery');
    input.value = query;
    input.addEventListener('input', () => {
      query = input.value;
      offset = 0;
      paint();
    });
    $('recentBookmarks').onclick = () => ChatBookmarks.show();
    $('recentOutbox').onclick = showOutbox;
    outboxBadge();
    $('recentSaved').onclick = () => { openPalette(); openPage(ChatSearch.savedAction()); };
    $('recentForm').onsubmit = e => {
      e.preventDefault();
      const q = input.value.trim();
      if (q) ChatSearch.start(q, { provider: provider === 'all' ? '' : provider, cwd: '', sort: 'relevance' });
    };
    for (const nav of [$('recentPages'), $('recentFoot')]) nav.onclick = e => {
      const step = e.target.closest('[data-recent-step]');
      if (!step || step.disabled) return;
      offset += size * Number(step.dataset.recentStep);
      paint();
      $('recentCount').focus({ preventScroll: true });
      $('recentCount').scrollIntoView({ block: 'start', behavior: 'instant' });
    };
  }
  function render() {
    if (S.view !== 'recent') return;
    if (!$('recentForm')) mount();
    $('guardSlot').innerHTML = guardHtml();
    const counts = {};
    const list = allSessions().sort(([a], [b]) => b.updated - a.updated);
    for (const [s] of list) {
      const kind = provOf(s);
      counts[kind] = (counts[kind] || 0) + 1;
    }
    const kinds = Object.keys(PROV_TITLE).filter(k => counts[k]);
    const selected = kinds.length > 1 && kinds.includes(S.recentProv) ? S.recentProv : 'all';
    if (selected !== provider) { provider = selected; offset = 0; }
    const tabs = $('recentProviders');
    const html = ['all', ...kinds].map(k => `<button type="button" data-recent="${k}" aria-pressed="${k === provider}">${k === 'all' ? 'All' : PROV_TITLE[k]} <span>${k === 'all' ? list.length : counts[k]}</span></button>`).join('');
    tabs.hidden = kinds.length < 2;
    if (tabs._html !== html) {
      const active = tabs.contains(document.activeElement) && document.activeElement.dataset.recent;
      tabs.innerHTML = html; tabs._html = html;
      if (active) (tabs.querySelector(`[data-recent="${active}"]`) || $('recentQuery')).focus({ preventScroll: true });
    }
    // Keep the index with the page so navigating away releases all session
    // references, even when a new list arrives in the background.
    $('recentRows').list = list.filter(([s]) => provider === 'all' || provOf(s) === provider);
    paint();
  }
  function paint() {
    const list = $('recentRows').list;
    const q = query.trim().toLowerCase(), words = q.split(/\s+/);
    const filtered = !q ? list : list.filter(([s, p]) => {
      const text = `${s.title || ''} ${p.name || ''}`.toLowerCase();
      return words.every(word => text.includes(word));
    });
    const total = filtered.length;
    offset = Math.max(0, Math.min(offset, Math.floor((total - 1) / size) * size));
    const end = Math.min(total, offset + size);
    const count = `${total > size ? `${offset + 1}–${end} of ` : ''}${total} ${total === 1 ? 'chat' : 'chats'}`;
    if ($('recentCount').textContent !== count) $('recentCount').textContent = count;
    $('recentFull').disabled = !q;
    const empty = q ? 'No matching titles or projects. Press Enter to look inside messages.'
      : 'No chats yet. Start one with <button class="linkish" data-act="project-new">New project</button>, or open a folder in Claude Code once and its chats appear here.';
    patchChatRows($('recentRows'), total ? `<ul class="rows">${filtered.slice(offset, end).map(([s, p]) => rowHtml(s, p.name)).join('')}</ul>` : emptyArt('chats', empty), $('recentCount'));
    for (const nav of [$('recentPages'), $('recentFoot')]) {
      nav.hidden = total <= size;
      nav.firstElementChild.disabled = offset === 0;
      nav.lastElementChild.disabled = end >= total;
    }
    $('recentFoot').querySelector('span').textContent = `Page ${1 + offset / size} of ${Math.ceil(total / size)}`;
  }
  return { clear, render };
})();
