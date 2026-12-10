'use strict';
/* Your day, in numbers (the new design's hub, under the box to start something): chats today against a usual day, how
   long the assistants worked (and the most at once), tokens against a usual day, lines changed, the run of days in a
   row you've worked, your best day; who did today's work (the agent time split between the assistants); a note the
   first time a day beats a personal record; the last 14 days as bars and the last 26 weeks as squares, one a day,
   darker the more was done. On Mondays (and whenever you press Last week) a card sums up the week before.

   From GET /api/lite/days: tokens and chats from the chats' own records (lib/lite-tokens.js: Claude's and Codex's,
   wherever they ran, counted in the background every 15 minutes, plus Gemini's from the app's own chats), and the day
   totals the app keeps itself (lib/daytotals.js: agent time, replies, the most at once, lines changed, for chats run
   here). A figure with nothing counted yet says so instead of showing a zero. */

const Day = { data: null, at: 0, loading: false, recap: false, told: null };
function loadDay(force = false) {
  if (!$('daySlot')) return;   // only where the band is: the new design's hub (so the classic look never starts a count)
  const d = Day.data, wait = d && d.counting ? 60e3 : 5 * 60e3;   // a count that failed waits like a finished one
  if (Day.loading || (!force && Date.now() - Day.at < wait)) return;
  Day.loading = true;
  api('/api/lite/days')
    .then(x => { Day.data = x; Day.at = Date.now(); renderDay(); })
    .catch(() => { Day.at = Date.now(); })
    .finally(() => { Day.loading = false; });
}

// 1,234 / 12.3K / 4.5M / 1.23B
function dayTok(n) {
  const a = Math.abs(n || 0);
  const f = (x, u) => `${x >= 100 ? Math.round(x) : x >= 10 ? x.toFixed(1).replace(/\.0$/, '') : x.toFixed(2).replace(/0$/, '').replace(/\.0$/, '')}${u}`;
  for (const [v, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= v * 0.9995) return f(a / v, u);   // (999,500 is 1M, not 1000K)
  return String(Math.round(a));
}
// 45m / 6h 20m / 12h
function dayDur(ms) {
  const m = Math.round((ms || 0) / 60e3);
  if (m < 1) return ms > 0 ? '<1m' : '0m';
  const h = Math.floor(m / 60), r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
}
const dayNum = n => Number(n || 0).toLocaleString();
const dayFmts = new Map();
function dayDate(day, o = { weekday: 'short', month: 'short', day: 'numeric' }) {
  const k = JSON.stringify(o);
  if (!dayFmts.has(k)) dayFmts.set(k, new Intl.DateTimeFormat([], o));   // kept: a new one per square cost ~15 ms a redraw
  const [y, m, d] = day.split('-').map(Number);
  return dayFmts.get(k).format(new Date(y, m - 1, d));
}

function dayTile(k, v, s, { cls = '', tip = '' } = {}) {
  return `<div class="dy-t${cls ? ` ${cls}` : ''}"${tip ? ` title="${esc(tip)}"` : ''}><span class="dy-k">${esc(k)}</span><b class="dy-v">${v}</b><span class="dy-s">${s}</span></div>`;
}

// The calendar: 26 weeks, a column a week (Monday at the top), the newest on the right.
function dayCalendar(days) {
  if (!days || !days.length) return '';
  const vals = days.map(x => x.total).filter(Boolean).sort((a, b) => a - b);
  const q = p => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] || 0;
  const cut = [q(0.25), q(0.5), q(0.75), q(0.92)];
  const level = t => (!t ? 0 : t <= cut[0] ? 1 : t <= cut[1] ? 2 : t <= cut[2] ? 3 : t <= cut[3] ? 4 : 5);
  // Pad the front so the first column starts on a Monday.
  const first = days[0].day.split('-').map(Number), lead = (new Date(first[0], first[1] - 1, first[2]).getDay() + 6) % 7;
  const cells = [...Array(lead).fill('<i class="dy-c pad" aria-hidden="true"></i>')];
  const today = days[days.length - 1].day;
  for (const x of days) {
    const tip = x.total ? `${dayDate(x.day)}: ${dayTok(x.total)} tokens${x.chats ? ` in ${plural(x.chats, 'chat')}` : ''}` : `${dayDate(x.day)}: nothing`;
    cells.push(`<i class="dy-c l${level(x.total)}${x.day === today ? ' now' : ''}" title="${esc(tip)}"></i>`);
  }
  // Month names over the week that holds each month's 1st.
  const cols = Math.ceil(cells.length / 7);
  const months = days.map((x, i) => (x.day.endsWith('-01') ? `<span style="grid-column:${Math.floor((lead + i) / 7) + 1}">${esc(dayDate(x.day, { month: 'short' }))}</span>` : '')).filter(Boolean);
  const active = days.filter(x => x.total).length;
  return `<div class="dy-cal">
    <div class="dy-months" style="--cols:${cols}" aria-hidden="true">${months.join('')}</div>
    <div class="dy-grid" style="--cols:${cols}" role="img" aria-label="${esc(`The last 26 weeks: work on ${active} of ${days.length} days`)}">${cells.join('')}</div>
    <div class="dy-foot"><span>Last 26 weeks</span><span class="dy-links"><button type="button" class="linkish" data-day="recap">Last week</button><button type="button" class="linkish" data-day="every" title="Every day, project and chat in Switcher Lite">Every day →</button></span></div>
  </div>`;
}

// The last 14 days as bars (today's in full colour), with a hairline where a usual day comes to. Shown where the
// page is wide enough to spare the room (ui/v6.css).
function dayBars(days, usual) {
  const list = (days || []).slice(-14);
  if (!list.length) return '';
  const top = Math.max(1, ...list.map(x => x.total), usual ? usual.total : 0);
  const today = list[list.length - 1].day;
  const cols = list.map(x => {
    const h = x.total ? Math.max(4, Math.round((x.total / top) * 100)) : 0;
    const tip = x.total ? `${dayDate(x.day)}: ${dayTok(x.total)} tokens${x.chats ? ` in ${plural(x.chats, 'chat')}` : ''}` : `${dayDate(x.day)}: nothing`;
    return `<span class="dy-col${x.day === today ? ' now' : ''}" title="${esc(tip)}"><i style="height:${h}%"></i><b>${esc(dayDate(x.day, { weekday: 'narrow' }))}</b></span>`;
  }).join('');
  const line = usual && usual.total ? `<span class="dy-usual" style="bottom:calc(16px + ${((usual.total / top) * 100 * 88 / 104).toFixed(1)}%)" title="A usual day: ${esc(dayTok(usual.total))} tokens"></span>` : '';
  return `<div class="dy-bars" role="img" aria-label="${esc(`The last 14 days of tokens; today ${dayTok(list[list.length - 1].total)}`)}">${cols}${line}</div>`;
}

// Who did the work today: today's agent time split between the assistants, as one slim bar in their colours with each
// one's time beside it. Only the ones that worked today; nothing on a day with no agent time.
const DAY_WHO = [['claude', 'Claude'], ['codex', 'Codex'], ['gemini', 'Gemini'], ['cursor', 'Cursor']];
function dayWho(wt) {
  const by = (wt && wt.by) || {};
  const list = DAY_WHO.map(([k, name]) => ({ k, name, ms: (by[k] && by[k].ms) || 0, turns: (by[k] && by[k].turns) || 0 })).filter(x => x.ms > 0).sort((a, b) => b.ms - a.ms);
  const total = list.reduce((n, x) => n + x.ms, 0);
  if (!total) return '';
  const tip = x => `${x.name}: ${dayDur(x.ms)} (${Math.round((x.ms / total) * 100)}%), ${plural(x.turns, 'reply', 'replies')}`;
  const segs = list.map(x => `<i class="p-${x.k}" style="flex-grow:${Math.round((x.ms / total) * 1000)}" title="${esc(tip(x))}"></i>`).join('');
  const names = list.map(x => `<span class="dy-w p-${x.k}" title="${esc(tip(x))}">${esc(x.name)} <b>${esc(dayDur(x.ms))}</b></span>`).join('');
  return `<div class="dy-who" role="group" aria-label="${esc(`Who did the work today: ${list.map(tip).join('; ')}`)}"><span class="dy-k">Who worked today</span><span class="dy-split" aria-hidden="true">${segs}</span><span class="dy-ws">${names}</span></div>`;
}

// Personal records: today beating the most agent time, lines changed or tokens in a day, or the longest streak. Only
// with days before to beat (never on the first day of counting).
function dayRecords(d) {
  const t = d.today || {}, w = d.work, wt = w && w.today, b = w && w.before, out = [];
  if (wt && b && w.since && w.since !== t.day) {
    // (Agent time is only counted as it happens, from the first day of counting: a week of it first, or each of the first
    // few days would be a record. Lines changed reaches back further, from the replies' kept changes.)
    const counted = Math.round((Date.parse(t.day) - Date.parse(w.since)) / 864e5);
    if (b.ms && counted >= 7 && wt.ms > b.ms.ms) out.push({ k: 'ms', tile: 'Agent time', v: `${dayDur(wt.ms)} of agent time`, more: 'the most in a day' });
    const n = (wt.add || 0) + (wt.del || 0);
    if (b.lines && n > b.lines.lines) out.push({ k: 'lines', tile: 'Lines changed', v: `${dayNum(n)} lines changed`, more: 'the most in a day' });
  }
  if (d.todayCounts && d.longestBefore > 0 && d.streak > d.longestBefore && d.streak > 2) out.push({ k: 'streak', tile: 'Streak', v: `${d.streak} days in a row`, more: 'your longest streak yet' });
  if (d.best && d.best.day === t.day && t.total > 0 && d.activeDays > 1 && d.since !== t.day) out.push({ k: 'tokens', tile: 'Best day', v: `${dayTok(t.total)} tokens`, more: 'the most in a day' });
  return out;
}
// Each record is said once a day: a note, and its figure lights up for a moment. Kept in localStorage, so a reload or
// coming back to Home doesn't say it again. (With the window hidden, it waits until it's seen.)
function dayAnnounce(d) {
  const recs = dayRecords(d);
  if (!recs.length) return;
  let seen = null;
  try { seen = JSON.parse(store('day-records') || 'null'); } catch { /* none yet */ }
  if (!seen || seen.day !== d.today.day || !Array.isArray(seen.said)) seen = { day: d.today.day, said: [] };
  const fresh = recs.filter(r => !seen.said.includes(r.k));
  if (!fresh.length) return;
  if (document.visibilityState === 'hidden') {
    if (!Day.waiting) { Day.waiting = true; document.addEventListener('visibilitychange', () => { Day.waiting = false; Day.told = null; renderDay(); }, { once: true }); }
    return;
  }
  if ((typeof S === 'object' && S.view && S.view !== 'hub') || (typeof ChatUI === 'object' && ChatUI.isOpen && ChatUI.isOpen()) || document.documentElement.classList.contains('dlg-open')) {
    Day.told = null;
    return;
  }
  seen.said.push(...fresh.map(r => r.k));
  store('day-records', JSON.stringify(seen));
  // "A new personal record today: 1,550 lines changed, the most in a day." / "New personal records today: 6h 20m of agent
  // time, 1,550 lines changed and 13 days in a row."
  const vs = fresh.map(r => r.v);
  toast(fresh.length === 1 ? `A new personal record today: ${vs[0]}, ${fresh[0].more}.` : `New personal records today: ${vs.slice(0, -1).join(', ')} and ${vs[vs.length - 1]}.`, 8000, null, { id: 'day-record', tone: 'success' });
  const tiles = [...document.querySelectorAll('#secDay .dy-t')];
  for (const r of fresh) tiles.find(x => x.querySelector('.dy-k')?.textContent === r.tile)?.classList.add('dy-new');
}

// The bars and the squares, drawn once per answer from the server (the band redraws more often than that).
let dayDrawn = { d: null, h: '' };
function dayCharts(d) {
  if (dayDrawn.d !== d) dayDrawn = { d, h: `${dayBars(d.days, d.usual)}\n    ${dayCalendar(d.days)}` };
  return dayDrawn.h;
}

// Last week, summed up: on a Monday until you've seen it, or whenever Last week is pressed.
function recapHtml(d) {
  const w = d.week;
  const monday = new Date().getDay() === 1;
  if (!Day.recap && !(w && w.total && monday && store('day-recap-seen') !== w.from)) return '';
  if (!w || !w.total) return `<section class="v6-recap" id="secRecap" aria-label="Last week"><div class="rc-h"><p class="rc-k">Last week</p><button type="button" class="btn quiet sm" data-day="recap-done">Got it</button></div><p class="rc-say">Nothing was counted last week.</p></section>`;
  const work = (d.work && d.work.days) || {};
  let ms = 0, add = 0, del = 0, turns = 0, peak = 0;
  for (const x of w.days) { const v = work[x.day]; if (v) { ms += v.ms || 0; add += v.add || 0; del += v.del || 0; turns += v.turns || 0; peak = Math.max(peak, v.peak || 0); } }
  const range = `${dayDate(w.from, { month: 'short', day: 'numeric' })} – ${dayDate(w.to, { month: 'short', day: 'numeric' })}`;
  const cmp = w.prev && w.prev.total ? Math.round(((w.total - w.prev.total) / w.prev.total) * 100) : null;
  const cmpTxt = cmp === null ? '' : cmp === 0 ? 'the same as the week before' : `${Math.abs(cmp)}% ${cmp > 0 ? 'more' : 'less'} than the week before`;
  const figs = [];
  if (ms) figs.push(dayTile('Agent time', esc(dayDur(ms)), `${dayNum(turns)} replies${peak > 1 ? ` · ${peak} at once at most` : ''}`));
  if (add + del) figs.push(dayTile('Lines changed', esc(dayTok(add + del)), `+${dayNum(add)} −${dayNum(del)}`));
  if (w.best) figs.push(dayTile('Best day', esc(dayDate(w.best.day, { weekday: 'long' })), `${esc(dayTok(w.best.total))} tokens`));
  const top = Math.max(1, ...w.days.map(x => x.total));
  const bars = w.days.map(x => `<span class="dy-col${w.best && x.day === w.best.day ? ' now' : ''}" title="${esc(`${dayDate(x.day)}: ${x.total ? `${dayTok(x.total)} tokens` : 'nothing'}`)}"><i style="height:${x.total ? Math.max(4, Math.round((x.total / top) * 100)) : 0}%"></i><b>${esc(dayDate(x.day, { weekday: 'narrow' }))}</b></span>`).join('');
  const projects = w.projects.length ? `<ol class="rc-proj" aria-label="The projects that used most">${w.projects.map(p => `<li><span class="rc-pn">${esc(p.name)}</span><i class="dy-bar" aria-hidden="true"><i style="width:${Math.max(3, Math.round(p.share * 100))}%"></i></i><span class="rc-ps">${Math.round(p.share * 100)}%</span></li>`).join('')}</ol>` : '';
  return `<section class="v6-recap" id="secRecap" aria-label="Last week">
    <div class="rc-h"><p class="rc-k">Last week · ${esc(range)}</p><button type="button" class="btn quiet sm" data-day="recap-done">Got it</button></div>
    <p class="rc-say"><b>${esc(dayTok(w.total))} tokens</b>${w.chats ? ` across <b>${esc(plural(w.chats, 'chat'))}</b>` : ''}, on <b>${w.activeDays} of 7 days</b>.${cmpTxt ? ` <span class="rc-cmp">${esc(cmpTxt)}.</span>` : ''}</p>
    <div class="rc-row"><div class="dy-tiles">${figs.join('')}</div><div class="dy-bars rc-bars" role="img" aria-label="${esc(`Last week day by day; the best was ${w.best ? dayDate(w.best.day, { weekday: 'long' }) : 'none'}`)}">${bars}</div>${projects}</div>
  </section>`;
}

function dayHtml() {
  const d = Day.data;
  if (!d) return '';
  if (!d.ready) return `<section class="sec v6-day" id="secDay" data-sec="day" aria-label="Your day"><p class="dy-wait">Counting your chats’ records for your day in numbers. The first count reads every chat once, so it can take a few minutes; after that it keeps up every 15 minutes.</p></section>`;
  const t = d.today || { total: 0, chats: 0 }, u = d.usual, w = d.work, wt = w && w.today;
  const tiles = [];
  // Chats today, against a usual day.
  tiles.push(dayTile('Chats today', String(t.chats), u ? `a usual day: ${u.chats}` : 'no usual day yet', { tip: 'Every Claude and Codex chat with a reply today, here or in a terminal, helpers’ chats too.' }));
  // How long the assistants worked today, added up across chats, and the most at work at once.
  if (wt) {
    const fresh = w.since === t.day && !wt.ms && !wt.turns;
    const most = w.bestMs && w.bestMs.day === t.day && Object.keys(w.days).length > 1 && wt.ms > 0;
    tiles.push(dayTile('Agent time', wt.ms ? esc(dayDur(wt.ms)) : '—', fresh ? 'counting from today' : most ? 'your most yet' : wt.peak > 1 ? `${wt.peak} at once at most` : wt.working ? `${wt.working} working now` : `${plural(wt.turns, 'reply', 'replies')}`, { cls: most ? 'rec' : '', tip: `How long the assistants worked today in the app’s chats, each reply from your message to its last word, added up (three chats working for an hour make three hours). ${plural(wt.turns, 'reply', 'replies')}${wt.peak ? `; most at once: ${wt.peak}` : ''}.` }));
  }
  // Tokens today, with a bar to a usual day (it runs past the end on a big day).
  const pct = u && u.total ? Math.round((t.total / u.total) * 100) : null;
  tiles.push(dayTile('Tokens today', t.total ? dayTok(t.total) : '—', pct === null ? (t.total ? '' : 'none counted yet') : `<i class="dy-bar" aria-hidden="true"><i style="width:${Math.min(100, pct)}%"></i></i>${pct}% of usual`, { tip: `Everything the models read and wrote today, most of it read back from their cache. New input and output: ${dayTok(t.fresh || 0)}. Claude and Codex wherever they ran; Gemini in the app’s chats${t.gemini ? ` (${dayTok(t.gemini)} today)` : ''}. Cursor doesn’t say. Counted every 15 minutes.` }));
  // Lines changed today: what replies added and removed.
  const linesRec = dayRecords(d).some(r => r.k === 'lines');
  if (wt) tiles.push(dayTile('Lines changed', wt.add + wt.del ? esc(dayTok(wt.add + wt.del)) : '—', wt.add + wt.del ? `<span>+${dayNum(wt.add)} −${dayNum(wt.del)}</span>${linesRec ? '<span>your most yet</span>' : ''}` : 'none yet today', { cls: linesRec ? 'rec' : '', tip: `What replies in the app’s chats added and removed today${wt.files ? `, in ${plural(wt.files, 'file')}` : ''} (each reply’s “Changed N files”). A reply that changed over 100 files (a branch switch, an install) isn’t counted, nor lock files and build output, and a file counts for 2,000 lines at most.` }));
  // The streak: days in a row. Today joins it once there's work today.
  const best = d.todayCounts && d.longest && d.streak >= d.longest && d.streak > 2;
  tiles.push(dayTile('Streak', `${d.streak}<small> day${d.streak === 1 ? '' : 's'}</small>`, !d.streak ? 'start one today' : !d.todayCounts ? 'keep it going today' : best ? 'your longest yet' : `longest ${d.longest}`, { cls: `streak${best ? ' rec' : ''}`, tip: 'Days in a row with work in any chat.' }));
  // The best day, or today when it beats it.
  const record = d.best && d.best.day === t.day && t.total > 0 && d.activeDays > 1;
  tiles.push(record ? dayTile('Best day', dayTok(t.total), 'today, a new record', { cls: 'rec' }) : d.best ? dayTile('Best day', dayTok(d.best.total), esc(dayDate(d.best.day, { month: 'short', day: 'numeric', year: 'numeric' })), { tip: `Your most tokens in a day since ${d.since ? dayDate(d.since, { month: 'short', day: 'numeric', year: 'numeric' }) : 'the records start'}.${d.bestChats ? ` Most chats in a day: ${d.bestChats.chats}, ${dayDate(d.bestChats.day)}.` : ''}` }) : '');
  return `${recapHtml(d)}<section class="sec v6-day" id="secDay" data-sec="day" aria-label="Your day in numbers">
    <div class="dy-now"><div class="dy-tiles">${tiles.filter(Boolean).join('')}</div>${dayWho(wt)}</div>
    ${dayCharts(d)}
  </section>`;
}
function renderDay() {
  const slot = $('daySlot'); if (!slot) return;
  const h = dayHtml();
  if (slot._h !== h) { slot.innerHTML = h; slot._h = h; }
  if (Day.data && Day.data.ready && Day.told !== Day.data) { Day.told = Day.data; dayAnnounce(Day.data); }   // (once per answer from the server)
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-day]'); if (!b) return;
  if (b.dataset.day === 'every') return window.open(new URL('/lite?view=tokens', location.href).href, 'ss-lite');
  if (b.dataset.day === 'recap') { Day.recap = true; renderDay(); $('secRecap')?.scrollIntoView({ behavior: motionOk() ? 'smooth' : 'auto', block: 'nearest' }); return $('secRecap')?.querySelector('[data-day="recap-done"]')?.focus({ preventScroll: true }); }
  if (b.dataset.day === 'recap-done') { const w = Day.data && Day.data.week; if (w) store('day-recap-seen', w.from); Day.recap = false; renderDay(); }
});
