'use strict';
// Drafts already live on this device and on the PC. This index keeps their presence visible without
// fetching everyone's text. A pending edit (including a send) wins over an older index response.
window.ChatDrafts = (() => {
  const local = new Map(), remote = new Map(), changes = new Map();
  let revision = 0, acknowledgements = 0, busy = null, checked = 0;
  const idOf = id => String(id || '').toLowerCase();
  let synced = {};
  try { const s = JSON.parse(store('drafts-synced') || '{}'); if (s && typeof s === 'object' && !Array.isArray(s)) synced = s; } catch { /* none */ }
  function readLocal() {
    local.clear();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith('draft:') || k.endsWith(':at') || k.startsWith('draft:new:')) continue;
        if ((localStorage.getItem(k) || '').trim()) local.set(idOf(k.slice(6)), { at: Number(localStorage.getItem(`${k}:at`)) || 0, key: k });
      }
    } catch { /* storage can be unavailable */ }
  }
  function has(id) {
    const k = idOf(id), c = changes.get(k);
    return c ? c.has : local.has(k) || remote.has(k);
  }
  function badge(id) {
    if (!id) return '';
    return `<span class="draft-badge" data-draft-id="${esc(idOf(id))}" title="Unsent message"${has(id) ? '' : ' hidden'}>Draft</span>`;
  }
  function paint() {
    for (const el of document.querySelectorAll('[data-draft-id]')) el.hidden = !has(el.dataset.draftId);
    document.dispatchEvent(new CustomEvent('draftschange'));
  }
  function changed(id, text, at = Date.now()) {
    const k = idOf(id); if (!k) return;
    const yes = !!String(text || '').trim(), was = has(k);
    changes.set(k, { has: yes, at, rev: ++revision, confirmed: false });
    if (yes) local.set(k, { at, key: `draft:${id}` }); else local.delete(k);
    if (was !== yes) paint();
    return revision;
  }
  function acknowledged(id, text, at, rev) {
    const k = idOf(id), c = changes.get(k);
    if (!k || !c || c.at !== at || (rev !== undefined && rev !== c.rev) || c.has !== !!String(text || '').trim()) return;
    c.confirmed = ++acknowledgements;
    if (c.has) remote.set(k, at); else remote.delete(k);
    synced[k] = at;
    const keep = Object.entries(synced).filter(([, n]) => Number.isFinite(n)).sort((a, b) => b[1] - a[1]).slice(0, 300);
    synced = Object.fromEntries(keep); store('drafts-synced', JSON.stringify(synced));
  }
  async function rejected(id, rev) {
    // The server already has a later edit. Drop only the matching optimistic
    // change, then read the index after any older request has finished.
    const k = idOf(id);
    if (changes.get(k)?.rev !== rev) return;
    changes.delete(k);
    readLocal(); paint();
    if (busy) await busy;
    return refresh(true);
  }
  function refresh(force = false) {
    if (busy) return busy;
    if (!force && Date.now() - checked < 15000) return Promise.resolve();
    const start = revision, confirmedThrough = acknowledgements;
    checked = Date.now();
    busy = api('/api/drafts').then(r => {
      if (!r || !Array.isArray(r.drafts)) return; // An older server still has this device's drafts.
      const next = new Map(r.drafts.filter(d => d && typeof d.id === 'string').map(d => [idOf(d.id), Number(d.at) || 0]));
      remote.clear(); for (const [id, at] of next) remote.set(id, at);
      for (const [id, c] of changes) {
        // A request started after the save was acknowledged is authoritative: another device may
        // have sent that draft since. A request already in flight before the save is not.
        if (c.rev <= start && c.confirmed && c.confirmed <= confirmedThrough) changes.delete(id);
      }
      // A confirmed draft sent on another device must not reappear from this device's old cache.
      // Unconfirmed/offline edits stay: absence in the index is not permission to discard them.
      for (const [id, d] of local) {
        if (changes.has(id) || next.has(id) || !(Number(synced[id]) >= d.at)) continue;
        // Another window may have written between this request and its storage event.
        try { if (Number(localStorage.getItem(`${d.key}:at`)) > d.at) continue; } catch { /* unavailable */ }
        local.delete(id);
        try { localStorage.removeItem(d.key); localStorage.removeItem(`${d.key}:at`); } catch { /* unavailable */ }
      }
      paint();
    }).catch(() => {}).finally(() => { busy = null; });
    return busy;
  }
  function items() {
    const seen = new Set(), list = [];
    for (const p of S.projects) {
      for (const [group, chats] of [['', p.sessions], ['Done', p.done], ['Headless', p.headless]]) {
        for (const s of chats || []) {
          const id = idOf(s.id);
          if (seen.has(id) || !has(id)) continue;
          seen.add(id);
          const at = changes.get(id)?.at ?? Math.max(local.get(id)?.at || 0, remote.get(id) || 0);
          const assistant = PROV_NAME[provOf(s)];
          list.push({
            id: `draft:${id}`, glyph: '✎', t: s.title || 'New chat',
            s: [p.name, assistant, group, at ? ago(at) : 'Draft'].filter(Boolean).join(' · '),
            text: `${s.title || ''} ${p.name} ${assistant} ${group} draft unsent`, at,
            run: () => openChatFromNav(s.id, { inWindow: true }),
          });
        }
      }
    }
    // Before a first message there's no session ID. These drafts live on
    // this device and belong to one exact project and assistant.
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith('draft:new:') || key.endsWith(':at')) continue;
        const [, provider, cwd] = /^draft:new:([a-z]+):(.+)$/.exec(key) || [];
        const p = S.projects.find(item => item.cwd === cwd);
        if (!p || !PROV_NAME[provider] || !localStorage.getItem(key)?.trim()) continue;
        const at = Number(localStorage.getItem(`${key}:at`)) || 0;
        list.push({
          id: key, glyph: '✎', t: `New ${PROV_NAME[provider]} chat`,
          s: [p.name, 'On this device', at && ago(at)].filter(Boolean).join(' · '),
          text: `new ${PROV_NAME[provider]} ${p.name} draft unsent`, at,
          run: () => ChatUI.open({ cwd, mode: 'new', provider, separate: true }),
        });
      }
    } catch { /* storage can be unavailable */ }
    return list.sort((a, b) => b.at - a.at);
  }
  readLocal();
  window.addEventListener('storage', e => {
    if (e.key !== null && !e.key.startsWith('draft:')) return;
    // Another window owns the same storage. Its newest write supersedes this window's pending view.
    if (e.key && !e.key.endsWith(':at') && !e.key.startsWith('draft:new:')) changes.delete(idOf(e.key.slice(6)));
    readLocal(); paint(); refresh(true);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
  setTimeout(() => refresh(), 0);
  setInterval(() => { if (!document.hidden) refresh(); }, 30000);
  return { has, badge, changed, acknowledged, rejected, refresh, items };
})();
