'use strict';
/* The quiet extras: table sounds (Kenney, CC0: a knock when something needs you, a card on felt
   when a reply lands, cards sliding as you move things), desktop notifications while the window is
   in the background, and the count in the tab title and its icon. */

const SFX = {
  knock: ['knock-1', 'knock-2'], card: ['card-1', 'card-2'], slide: ['slide-1', 'slide-2', 'slide-3'], shove: ['shove'],
  fan: ['fan'], close: ['close'], chip: ['chip-1', 'chip-2'], undo: ['undo'], done: ['done-1', 'done-2'],
};
// Each sound's level, all under one quieter master. "done" (chips stacking) is a chat that finished.
const MASTER = 0.6;
const VOL = { knock: 0.55, card: 0.5, slide: 0.32, shove: 0.35, fan: 0.3, close: 0.25, chip: 0.4, undo: 0.3, done: 0.5 };
// Desktop notifications start on wherever this browser already allows them.
const prefs = { sound: local.get('sound', true), notify: local.get('notify', 'Notification' in window && Notification.permission === 'granted') };
const audioCache = new Map();
let lastSound = 0;
// The two that alert (a knock when something needs you, chips when a chat finished) stay sounds, not
// an alarm, however the chats behave: never twice within 2 s, and no more than 6 in a minute.
const ALERT_SFX = new Set(['knock', 'done']);
let alerted = [];
function mayAlert(now = Date.now()) {
  alerted = alerted.filter(t => now - t < 60000 && t <= now);
  if (alerted.length >= 6 || (alerted.length && now - alerted[alerted.length - 1] < 2000)) return false;
  alerted.push(now);
  return true;
}
function sfx(kind, { force = false } = {}) {
  // A page a program is driving (a test, a script) makes no sound at all.
  if (navigator.webdriver) return;
  if (!prefs.sound && !force) return;
  const list = SFX[kind]; if (!list) return;
  if (!force && ALERT_SFX.has(kind) && !mayAlert()) return;
  const now = performance.now();
  if (!force && now - lastSound < 70) return; // a burst of moves is one sound, not a drumroll
  lastSound = now;
  const name = list[Math.floor(Math.random() * list.length)];
  let a = audioCache.get(name);
  if (!a) { a = new Audio(`/sounds/lite-${name}.mp3`); a.preload = 'auto'; audioCache.set(name, a); }
  const play = a.cloneNode();
  play.volume = Math.min(1, MASTER * (VOL[kind] || 0.4) * (0.85 + Math.random() * 0.3));
  play.playbackRate = 0.94 + Math.random() * 0.12;
  play.preservesPitch = false;
  play.play().catch(() => {});
  if (kind === 'knock') setTimeout(() => { const b = audioCache.get(list[1 - list.indexOf(name)]) || a; const k = b.cloneNode(); k.volume = play.volume * 0.85; k.playbackRate = play.playbackRate * 1.03; k.preservesPitch = false; k.play().catch(() => {}); }, 150);
}

/* ---------- what changed among live chats ---------- */
const keyOfLive = x => x.sessionId || x.key;
// Looking at a chat counts as reading it: no sound or notification for the one on screen.
const viewing = x => S.view === 'chat' && CV.id && x.sessionId && x.sessionId.toLowerCase() === String(CV.id).toLowerCase() && document.hasFocus() && !document.hidden;
// One window alerts for each thing (see ui/setup.js claimAlert, which names things the same way): the one
// you're using asks the app at once, others a moment later; if the app can't be asked, it alerts.
const alertId = (kind, x) => `${kind}:${String(x.sessionId || x.key || '').toLowerCase()}:${kind === 'needs' ? (x.pending || []).map(p => p.requestId).join(',') || `t${x.lastEventAt || ''}` : x.finishedAt || ''}`;
function claimAlert(kind, x) {
  const wait = document.hidden ? 700 : document.hasFocus() ? 0 : 250;
  return new Promise(r => setTimeout(r, wait)).then(() => Promise.race([
    api('/api/alerts/claim', { id: alertId(kind, x) }).then(r => r.ring !== false, () => true),
    new Promise(r => setTimeout(() => r(true), 2000)),
  ]));
}
function onLiveChange(before, after) {
  if (S.view === 'chat' && typeof paintHead === 'function') paintHead();
  if (!S.loaded || !before) { updateBadge(); return; }
  const was = new Map(before.map(x => [keyOfLive(x), x]));
  let need = null, reply = null;
  for (const x of after) {
    const w = was.get(keyOfLive(x));
    if (viewing(x)) { if (replied(x)) markSeen(x.sessionId); continue; }
    const pend = (x.pending || []).map(p => p.requestId).join(','), wpend = w ? (w.pending || []).map(p => p.requestId).join(',') : '';
    if (pend && pend !== wpend) need = x;
    else if (x.finishedAt && w && w.finishedAt !== x.finishedAt && !x.working) reply = x;
  }
  const would = () => prefs.sound || (prefs.notify && 'Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus()));
  if (need && would()) claimAlert('needs', need).then(mine => { if (!mine) return; sfx('knock'); notifyDesktop(`Needs you · ${titleOf(need)}`, need.pending[0].question ? 'Asks you a question.' : `Wants to ${wantsTo(need.pending[0].toolName)}${need.pending[0].detail ? `: ${need.pending[0].detail}` : ''}`, need); });
  else if (reply) {
    // Finished: chips stacking, and a line to open it (or a desktop notification when Lite is in the background).
    const shown = !document.hidden && document.hasFocus();
    if (would()) claimAlert('reply', reply).then(mine => { if (!mine) return; sfx('done'); if (!shown) notifyDesktop(`Finished · ${titleOf(reply)}`, reply.lastText || 'Finished its turn.', reply); });
    if (shown) {
      if (reply.sessionId) toast(`Finished · ${titleOf(reply)}`, () => openChat(reply.sessionId), { label: 'Open' });
      // Once: offer desktop notifications for when Lite is in the background.
      if (!prefs.notify && 'Notification' in window && Notification.permission === 'default' && !local.get('notifyAsked', false)) {
        local.set('notifyAsked', true);
        setTimeout(() => toast('Want a desktop notification when a chat finishes while Lite is in the background?', () => setNotify(true), { label: 'Turn on' }), 6500);
      }
    }
  }
  updateBadge();
}
function notifyDesktop(title, body, x) {
  if (!prefs.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (!document.hidden && document.hasFocus()) return;
  try {
    const n = new Notification(title, { body: String(body).slice(0, 180), tag: keyOfLive(x), silent: true });
    n.onclick = () => { window.focus(); if (x.sessionId) openChat(x.sessionId); n.close(); };
  } catch { /* not available */ }
}
async function setNotify(on) {
  if (on && 'Notification' in window && Notification.permission !== 'granted') {
    const r = await Notification.requestPermission().catch(() => 'denied');
    if (r !== 'granted') { toast('This browser blocked notifications. Allow them in its site settings to turn this on.'); on = false; }
  }
  prefs.notify = on; local.set('notify', on);
}
function setSound(on) { prefs.sound = on; local.set('sound', on); if (on) sfx('chip', { force: true }); paintMute(); }
// The speaker in the sidebar's footer, and m: sounds on or off.
function toggleSound() { setSound(!prefs.sound); toast(prefs.sound ? 'Sounds on' : 'Sounds off. Press m to turn them back on.'); }
function paintMute() {
  const b = $('muteBtn'); if (!b) return;
  b.setAttribute('aria-pressed', String(!prefs.sound)); b.title = prefs.sound ? 'Mute sounds (m)' : 'Sounds are off (m)';
  b.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.3L8 3.3v9.4L4.8 10H2.5Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>${prefs.sound ? '<path d="M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.4 3.9a5.8 5.8 0 0 1 0 8.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' : '<path d="m10.5 6 4 4m0-4-4 4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>'}</svg>`;
}

/* ---------- the tab: its name and icon ---------- */
// Just "Switcher", with the look's icon (icons.js). When a chat needs you, the icon gets a dot in
// the needs colour; it follows the running list, so it goes as soon as nothing does. (No count: it
// went stale in a background tab, and routine reports kept it up.)
const FAV = $('favicon');
let favBase = null;
function updateBadge() {
  const n = S.live.filter(needsLive).length;
  if (document.title !== 'Switcher') document.title = 'Switcher';
  if (!FAV || typeof ICONS === 'undefined') return;
  const key = shownIcon || iconFor(baseSkin(S.lite.look && S.lite.look.skin));   // the one the look put up
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--needs').trim() || '#3b78e7';
  const svg = n ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${ICONS[key].svg.replace('<svg ', '<svg width="64" height="64" ')}<circle cx="51" cy="13" r="11" fill="${accent}" stroke="#fff" stroke-width="3"/></svg>` : ICONS[key].svg;
  const href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  if (FAV.href !== href) FAV.href = href;
}
paintMute();
