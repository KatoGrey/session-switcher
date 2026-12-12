'use strict';
// Plain-text messages waiting for this device to reconnect. A receipt
// identifies one deliberate send, including the first attempt online.
function outboxId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
}
function readOutbox() {
  const rows = JSON.parse(localStorage.getItem('outbox') || '[]');
  if (!Array.isArray(rows) || rows.some(m => !m?.key || typeof m.text !== 'string')) throw Error('Unreadable outbox');
  for (const m of rows) {
    // Old entries have no ID. All open windows must agree on one before retrying.
    if (m.clientMessageId) continue;
    let hash = 0;
    for (const c of m.key + '\n' + m.text) hash = (Math.imul(hash, 31) + c.codePointAt(0)) >>> 0;
    m.clientMessageId = `legacy-send-${m.at}-${hash.toString(36)}`;
  }
  return rows;
}
function outboxAll() { try { return readOutbox(); } catch { return []; } }
let outboxTimer, outboxBusy = false, outboxSending = null;
const outboxReady = m => !m.paused && !m.error;
function outboxLock(name, fn, ifAvailable = false) {
  // Local network pages without Web Locks still have server-side receipts.
  if (!navigator.locks?.request) return fn();
  return navigator.locks.request('switcher-outbox-' + name, { ifAvailable }, lock => lock ? fn() : false);
}
async function updateOutbox(edit) {
  await outboxLock('storage', () => {
    let rows;
    try { rows = readOutbox(); } catch { throw Error('The outbox could not be read. Your text is still in the composer.'); }
    if (edit(rows) === false) return;
    try { localStorage.setItem('outbox', JSON.stringify(rows)); }
    catch { throw Error('Couldn’t update the outbox on this device. Check the available storage.'); }
  });
  refreshOutbox();
}
function outboxBadge() {
  const btn = $('recentOutbox');
  if (!btn) return;
  const n = outboxAll().length;
  btn.hidden = !n;
  btn.textContent = n ? `Outbox (${n})` : 'Outbox';
}
function refreshOutbox() {
  if (window.ChatUI?.isOpen()) renderOutbox();
  outboxBadge(); paintOutbox(); outboxSoon();
}
async function outboxAdd(m) {
  await updateOutbox(rows => {
    if (rows.length >= 30) throw Error('The outbox is full. Your text is still in the composer. Review waiting messages in Outbox.');
    rows.push({ ...m, at: Date.now() });
  });
  toast('No connection to your PC. This message will send when you reconnect.', 6000);
  if (m.key === C.key) $c('cFeed').querySelector('.outbox-msg:last-child')?.scrollIntoView({ block: 'center' });
}
function outboxLabel(m) {
  if (m.clientMessageId === outboxSending) return 'Sending…';
  if (m.error) return 'Needs review';
  return m.paused ? 'Paused' : 'Waiting for a connection';
}
function renderOutbox() {
  const feed = $c('cFeed'); if (!feed) return;
  for (const el of feed.querySelectorAll('.outbox-msg')) el.remove();
  for (const m of outboxAll().filter(x => x.key === C.key || (x.sessionId && x.sessionId === C.sessionId))) {
    feed.insertAdjacentHTML('beforeend', `<div class="outbox-msg"><div class="ob-text">${esc(m.text)}</div><div class="ob-foot"><span class="ob-note">${outboxLabel(m)}</span><button type="button" data-outbox-open class="btn sm quiet">Outbox</button></div></div>`);
    feed.lastElementChild.querySelector('[data-outbox-open]').onclick = showOutbox;
  }
}
function outboxSoon(ms = 15000) {
  clearTimeout(outboxTimer);
  if (outboxAll().some(outboxReady)) outboxTimer = setTimeout(outboxFlush, ms);
}
async function outboxFlush() {
  if (outboxBusy || !outboxAll().some(outboxReady)) return;
  outboxBusy = true;
  try {
    await outboxLock('delivery', async () => {
      let sent = 0;
      for (const row of outboxAll().filter(outboxReady)) {
        const id = row.clientMessageId;
        // The list might have changed while the previous message was in flight.
        const m = outboxAll().find(x => x.clientMessageId === id);
        if (!m || !outboxReady(m)) continue;
        outboxSending = id; paintOutbox();
        let failed;
        try {
          await api('/api/chat/send', { key: m.key, text: m.text, clientMessageId: id, draftId: m.sessionId, draftAt: m.draftAt });
          if (m.sessionId && m.draftAt) {
            window.ChatDrafts?.acknowledged(m.sessionId, '', m.draftAt);
            window.ChatDrafts?.refresh(true);
          }
        }
        catch (err) {
          if (err.offline) break;
          failed = String(err.message || 'The chat didn’t accept this message.').slice(0, 300);
        } finally { outboxSending = null; }
        await updateOutbox(rows => {
          const i = rows.findIndex(x => x.clientMessageId === id);
          if (i < 0) return false;
          if (failed) rows[i].error = failed;
          else rows.splice(i, 1);
        });
        if (failed) toast('A message needs review. Open Outbox to copy it or try again.', 7000);
        else sent++;
      }
      if (sent) toast(sent === 1 ? 'Sent a waiting message.' : `Sent ${sent} waiting messages.`, 3000);
    }, true);
  } catch (err) { toast(err.message, 6000); }
  finally { outboxBusy = false; outboxSending = null; paintOutbox(); outboxSoon(); }
}
function showOutbox() {
  if ($('chatOutbox')?.open) return;
  const d = document.createElement('dialog');
  d.id = 'chatOutbox'; d.className = 'bm-dialog'; d.setAttribute('aria-labelledby', 'outboxTitle');
  d.innerHTML = `<div class="setup-head"><h3 id="outboxTitle">Outbox</h3><button type="button" class="icon" aria-label="Close" data-ob-close>✕</button></div>
    <div class="ob-body"><p role="status"></p><ul></ul></div>`;
  d.querySelector('[data-ob-close]').onclick = () => d.close();
  d.querySelector('ul').onclick = wrap(async e => {
    const button = e.target.closest('[data-ob-action]');
    if (!button) return;
    const id = button.closest('[data-ob-id]').dataset.obId, action = button.dataset.obAction;
    const row = outboxAll().find(m => m.clientMessageId === id);
    if (!row) return paintOutbox();
    if (action === 'copy') return copyText(row.text);
    if (action === 'remove' && !(await appConfirm('Remove this message from the outbox on this device?', { ok: 'Remove', danger: true }))) return;
    // Never promise to stop a request already on the wire in this or another window.
    const done = !outboxBusy && await outboxLock('delivery', async () => {
      await updateOutbox(rows => {
        const i = rows.findIndex(x => x.clientMessageId === id);
        if (i < 0) return false;
        if (action === 'remove') rows.splice(i, 1);
        else { rows[i].paused = action === 'pause'; delete rows[i].error; }
      });
      return true;
    }, true);
    if (!done) return toast('Sending is in progress. Check the outbox again in a moment.');
    if (action === 'resume') outboxSoon(0);
  });
  d.addEventListener('close', () => d.remove());
  document.body.append(d); paintOutbox(); d.showModal();
}
function paintOutbox() {
  const d = $('chatOutbox'); if (!d) return;
  const items = outboxAll(), list = d.querySelector('ul');
  const focused = document.activeElement.closest('[data-ob-id]');
  const index = focused ? [...list.children].indexOf(focused) : -1;
  const previous = document.activeElement.dataset.obAction;
  const waiting = items.filter(outboxReady).length;
  d.querySelector('p').textContent = !items.length ? 'No offline messages on this device.' : waiting
    ? 'Waiting messages send automatically when this device reconnects.' : 'Messages stay on this device until you resume or retry them.';
  list.innerHTML = items.map(m => `<li data-ob-id="${esc(m.clientMessageId)}">
    <div class="ob-line"><strong>${esc(m.title || 'New chat')}</strong><span>${esc(ago(m.at))}</span></div>
    <div class="ob-text">${esc(m.text)}</div>
    <div class="ob-state${m.error ? ' ob-error' : ''}">${outboxLabel(m)}${m.error ? ' · ' + esc(m.error) : ''}</div>
    <div class="ob-actions">
      <button type="button" class="btn sm" data-ob-action="${outboxReady(m) ? 'pause' : 'resume'}"${outboxSending ? ' disabled' : ''}>${m.error ? 'Try again' : m.paused ? 'Resume' : 'Pause'}</button>
      <button type="button" class="btn sm quiet" data-ob-action="copy">Copy</button>
      <button type="button" class="btn sm quiet" data-ob-action="remove"${outboxSending ? ' disabled' : ''}>Remove</button>
    </div></li>`).join('');
  if (index >= 0) {
    const next = list.children[Math.min(index, list.children.length - 1)];
    const same = next && [...next.querySelectorAll('button:enabled')].find(b => b.dataset.obAction === previous);
    (same || next?.querySelector('button:enabled') || d.querySelector('[data-ob-close]')).focus({ preventScroll: true });
  }
}
window.addEventListener('storage', e => { if (e.key === 'outbox' || e.key === null) refreshOutbox(); });
window.addEventListener('online', () => outboxSoon(500));
document.addEventListener('visibilitychange', () => { if (!document.hidden) outboxSoon(1000); });
outboxSoon(3000);
