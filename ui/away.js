'use strict';
/* While you were away: back after two hours or more (a night, a day out, the app started again after one), the new
   design's hub opens with a card of what happened meanwhile: the window, the replies that finished, how long the
   assistants worked and the lines they changed, and the chats that did something, the ones waiting for you first.
   It stays until Got it, or until a newer time away takes its place.

   When you were last here is kept on this device (a phone and a PC each have their own): about once a minute while
   the window is in front of you and you've used it lately, and whenever you touch, type or scroll. A window left
   open and in front all night isn't looking at you, so it stops counting a few minutes after the last touch.
   The card's numbers come from GET /api/away/recap (lib/away.js). */

const AWAY_GAP = 2 * 3600e3;        // away this long counts
const AWAY_IDLE = 10 * 60e3;        // in front of you, untouched this long: not looked at any more
const AWAY_ROWS = 8;
const AWAY_WHO = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor' };
const AWAY_WORD = { approve: 'Needs your OK', question: 'Has a question', terminal: 'Waiting in its terminal', error: 'Stopped with an error', done: 'Finished', working: 'Still working' };
const AWAY_NEEDS = new Set(['approve', 'question', 'terminal']);
const Away = { win: null, data: null, at: 0, loading: false, shown: 0 };
const awayKept = () => { try { const w = JSON.parse(store('away-win') || 'null'); return w && w.since < w.until ? w : null; } catch { return null; } };
Away.win = awayKept();
// Another window of the app (a chat popped out, say) may have started a newer time away, or put it away: this one follows.
function awaySync() {
  const w = awayKept();
  if ((w && w.until) === (Away.win && Away.win.until)) return;
  Away.win = w; Away.data = null; Away.at = 0;
  if (w) loadAway(); else renderAway();
}
window.addEventListener('storage', e => { if (e.key === 'away-win') awaySync(); });

// In front of you: shown, focused, and (in the desktop app) not tucked away in the tray.
const awayLooking = () => document.visibilityState === 'visible' && document.hasFocus() && !(typeof outOfSight !== 'undefined' && outOfSight);
// You're here. After a long enough gap since you were last seen, that time away is the card's (in place of any before).
function awayBack() {
  awaySync();
  const now = Date.now(), was = Number(store('away-seen')) || 0;
  if (was && now - was >= AWAY_GAP) {
    Away.win = { since: was, until: now }; Away.data = null; Away.at = 0;
    store('away-win', JSON.stringify(Away.win));
  }
  store('away-seen', String(now));
  if (Away.win) { loadAway(); renderAway(); }
}
let awayTouched = Date.now(), awayNoted = 0;
function awayInput() {
  awayTouched = Date.now();
  if (awayTouched - awayNoted < 20e3 || document.visibilityState !== 'visible') return;
  awayNoted = awayTouched;
  awayBack();
}
for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, awayInput, { passive: true, capture: true });
setInterval(() => { if (awayLooking() && Date.now() - awayTouched < AWAY_IDLE) store('away-seen', String(Date.now())); }, 60e3);
document.addEventListener('visibilitychange', () => { if (awayLooking()) awayBack(); });
window.addEventListener('focus', () => { if (awayLooking()) awayBack(); });
// Opening the app counts as coming back, once it's in front of you (one started hidden at sign-in waits until it is).
setTimeout(() => { if (awayLooking()) awayBack(); else if (Away.win) loadAway(); }, 600);

function loadAway(force = false) {
  const w = Away.win;
  // (Asked again a minute on, so a chat answered meanwhile reads as it is; after a failure, a little sooner.)
  if (!w || !$('awaySlot') || Away.loading || (!force && Date.now() - Away.at < (Away.data ? 60e3 : 15e3))) return;
  Away.loading = true;
  api(`/api/away/recap?since=${w.since}&until=${w.until}`)
    .then(d => {
      if (Away.win !== w) return;
      // Nothing happened: no card, and nothing to ask again.
      if (d && d.empty) { Away.win = null; Away.data = null; store('away-win', ''); return; }
      Away.data = d; Away.at = Date.now(); renderAway();
    })
    .catch(() => { Away.at = Date.now(); })
    .finally(() => { Away.loading = false; });
}
const awayShowing = () => !!(Away.win && Away.data && !Away.data.empty && $('awaySlot'));

const awayFmts = new Map();
function awayTime(t, withDay) {
  const k = withDay ? 'd' : 't';
  if (!awayFmts.has(k)) awayFmts.set(k, new Intl.DateTimeFormat([], withDay ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' }));
  return awayFmts.get(k).format(new Date(t));
}
// A chat that asked for you then may not any more (answered from the phone, say): it reads as it is now.
function awayState(c) {
  if (!AWAY_NEEDS.has(c.state)) return c.state;
  const x = (c.key && findActivity(c.key)) || (c.id && (S.activity || []).find(y => y.sessionId && String(y.sessionId).toLowerCase() === String(c.id).toLowerCase()));
  if (!x) return c.state;
  const now = ownStatus(x);
  return NEEDS.has(now) ? c.state : now === 'working' ? 'working' : 'done';
}
function awayRow(c, long) {
  const st = awayState(c), who = AWAY_WHO[c.provider] ? c.provider : 'claude';
  const when = c.at ? `<time datetime="${new Date(c.at).toISOString()}" title="${esc(new Date(c.at).toLocaleString())}">${esc(awayTime(c.at, long))}</time>` : '';
  return `<li><button type="button" class="aw-row s-${st}" data-away-open data-sid="${esc(c.id || '')}" data-k="${esc(c.key || '')}" style="--who-c:var(--${who})">
    <span class="aw-orb" aria-hidden="true"></span>
    <span class="aw-main"><span class="aw-n">${esc(c.title)}</span>${c.said ? `<span class="aw-said">${esc(c.said)}</span>` : ''}</span>
    <span class="aw-meta"><span class="aw-st">${esc(AWAY_WORD[st] || '')}</span><span class="aw-wh"><span class="aw-who">${esc(AWAY_WHO[who])}</span>${c.folder ? `<span class="aw-p">${esc(c.folder)}</span>` : ''}${when}</span></span>
  </button></li>`;
}
function awayHtml() {
  const w = Away.win, d = Away.data;
  if (!w || !d || d.empty) return '';
  const long = w.until - w.since > 864e5;
  const range = `${awayTime(w.since, long)} – ${awayTime(w.until, long)}`;
  const c = d.counts || {};
  const said = [];
  if (c.needs) said.push(`<b>${c.needs}</b> ${c.needs === 1 ? 'needs' : 'need'} you`);
  if (c.error) said.push(`<b>${c.error}</b> stopped with an error`);
  const head = d.total ? `<b>${esc(plural(d.total, 'chat'))}</b> did something.` : 'The assistants kept working.';
  const tiles = [];
  if (d.replies) tiles.push(dayTile('Replies finished', esc(dayNum(d.replies)), d.total ? `in ${esc(plural(d.total, 'chat'))}` : ''));
  if (d.ms) tiles.push(dayTile('Agent time', esc(dayDur(d.ms)), 'added up across chats', { tip: 'How long the assistants worked while you were away, each reply from its start to its last word, added up.' }));
  if (d.add + d.del) tiles.push(dayTile('Lines changed', esc(dayTok(d.add + d.del)), `+${dayNum(d.add)} −${dayNum(d.del)}`, { tip: d.files ? `In ${plural(d.files, 'file')}.` : '' }));
  const foot = [];
  if (d.more) foot.push(`<button type="button" class="linkish" data-view="recent">and ${d.more} more</button>`);
  if (d.prs) foot.push(`<button type="button" class="linkish" data-view="work">${esc(plural(d.prs, 'update'))} on your pull requests</button>`);
  if (d.countedFrom > w.since) foot.push(`<span>Replies and time counted from ${esc(awayTime(d.countedFrom, long))}.</span>`);
  return `<section class="away" id="secAway" aria-labelledby="awayK">
    <div class="rc-h"><p class="rc-k" id="awayK">While you were away · <span class="aw-win">${esc(range)}</span></p><button type="button" class="btn quiet sm" data-away="done">Got it</button></div>
    <p class="rc-say">${head}${said.length ? ` ${said.join(', ')}.` : ''}</p>
    ${tiles.length ? `<div class="dy-tiles">${tiles.join('')}</div>` : ''}
    ${d.chats.length ? `<ul class="aw-list" aria-label="Chats that did something">${d.chats.map(x => awayRow(x, long)).join('')}</ul>` : ''}
    ${foot.length ? `<div class="aw-foot">${foot.join('')}</div>` : ''}
  </section>`;
}
function renderAway() {
  const slot = $('awaySlot'); if (!slot) return;
  const h = awayHtml();
  if (slot._h === h) return;
  // (The hub draws its slots afresh when you come back to it: the card rises in once per time away, not each visit.)
  const fresh = !slot._h && h && Away.shown !== Away.win.until;
  if (h) Away.shown = Away.win.until;
  slot.innerHTML = h; slot._h = h;
  // The welcome-back card steps aside while this one shows (ui/welcome.js), so they don't say it twice.
  if (typeof renderWelcome === 'function') renderWelcome();
  // It arrives once, as the hub's other cards rise in; a redraw with new numbers doesn't replay it.
  if (fresh && motionOk() && slot.firstElementChild?.animate) {
    slot.firstElementChild.animate([{ opacity: 0, transform: 'translate3d(0, 10px, 0)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    [...slot.querySelectorAll('.aw-row')].slice(0, AWAY_ROWS).forEach((el, i) => el.animate([{ opacity: 0, transform: 'translate3d(0, 8px, 0)' }, { opacity: 1, transform: 'none' }], { duration: 280, delay: 120 + i * 30, easing: 'cubic-bezier(.16, 1, .3, 1)', fill: 'backwards' }));
  }
}
function dropAway() {
  Away.win = null; Away.data = null;
  store('away-win', '');
  const slot = $('awaySlot'); if (!slot) return;
  const el = slot.firstElementChild;
  const done = () => { if (slot.firstElementChild === el && !Away.win) { slot.innerHTML = ''; slot._h = ''; if (typeof renderWelcome === 'function') renderWelcome(); } };
  if (!el || !motionOk() || !el.animate) return done();
  el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translate3d(0, -6px, 0)' }], { duration: 200, easing: 'ease-in' }).finished.then(done, done);
}
document.addEventListener('click', wrap(async e => {
  if (e.target.closest('[data-away="done"]')) return dropAway();
  const b = e.target.closest('[data-away-open]'); if (!b) return undefined;
  // As the hub's other chat rows open it: a running one where it runs, a closed one opened here (one running in a
  // terminal, watched).
  const sid = b.dataset.sid, k = b.dataset.k;
  const x = (k && findActivity(k)) || (sid && (S.activity || []).find(y => y.sessionId && String(y.sessionId).toLowerCase() === sid.toLowerCase()));
  if (x) return openActivity(x);
  if (!sid) return undefined;
  const [cs] = sessionById(sid);
  if (cs && isRunning(cs.id) && !liveOf(cs.id)) return ChatUI.watch({ sessionId: cs.id, source: 'terminal' });
  return ChatUI.open({ sessionId: sid });
}));
