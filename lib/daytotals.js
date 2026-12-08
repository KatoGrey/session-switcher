'use strict';
/* Day totals: what the chats' own records don't keep, counted here day by day for the hub's Your day band.

   - How long the assistants worked: each reply, from the message that started it to its last word, added up
     ("agent time": three chats working for an hour make three hours, which is the point).
   - How many replies, and the most chats at work at once (from the replies' spans, today's and the last two
     weeks' kept for that).
   - Lines changed: each reply's "Changed N files" (lib/extras.js keeps those per conversation), added and
     removed. The first time, the days before are filled in from what extras already kept, so the count doesn't
     start at zero.
   - Tokens for Gemini chats run here: Claude's and Codex's come from their own records (lib/lite-tokens.js), but
     the Antigravity CLI keeps its conversations where that count can't read them, so each reply's usage is
     added as it finishes. Cursor doesn't say what it used, so it has time and replies here, no tokens.

   Every Claude, Codex, Gemini and Cursor chat run in the app counts; chats run in a terminal can't be seen. */

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('./store');

const V = 1;
const SPAN_KEEP = 2 * 864e5;       // replies' spans kept this long: enough for today's most at once
const MAX_TURN = 6 * 3600e3;       // a reply counts as at most this long (one left waiting for an OK overnight, say)

function dayOf(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const blank = () => ({ turns: 0, ms: 0, peak: 0, add: 0, del: 0, files: 0, by: {}, gemini: null });

// The most spans open at once: [[start, end], ...], ends before starts at the same moment.
function mostAtOnce(spans) {
  const ev = [];
  for (const [s, e] of spans) if (e > s) { ev.push([s, 1], [e, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let n = 0, most = 0;
  for (const [, d] of ev) { n += d; if (n > most) most = n; }
  return most;
}

// A "changes" record's lines: what each file gained and lost, as the work of the reply. So not:
// - files changed meanwhile (by a partner working in the same folder, or by you): counted where that work was done;
// - a bulk change: a reply that changed more than BULK files switched a branch, installed something or ran a
//   generator (on real records, a few such replies "changed" 4,000-6,000 files and 600,000 lines each);
// - lock files and build output, which programs write;
// and a file counts for at most PER_FILE lines (a generated report rewritten whole is one big edit, not its size).
const BULK = 100, PER_FILE = 2000;
const MADE = /(^|[\\/])(node_modules|dist|build|out|\.next|coverage|vendor|__pycache__)[\\/]|(\.lock|package-lock\.json|pnpm-lock\.yaml|\.min\.(js|css)|\.map)$/i;
function linesOf(rec) {
  const list = rec.files || [];
  if (list.length + (Number(rec.more) || 0) > BULK) return { add: 0, del: 0, files: 0, bulk: true };
  let add = 0, del = 0, files = 0;
  for (const f of list) {
    if (f.meanwhile || MADE.test(String(f.path || ''))) continue;
    const a = Number(f.add) || 0, d = Number(f.del) || 0, k = a + d > PER_FILE ? PER_FILE / (a + d) : 1;
    add += Math.round(a * k); del += Math.round(d * k); files++;
  }
  return { add, del, files };
}

// [day, ms] for each day a span touches, split at local midnights.
function byDays(start, end) {
  const out = [];
  for (let s = start; s < end;) {
    const d = new Date(s); d.setHours(24, 0, 0, 0);   // the next midnight here (setHours keeps to the calendar across a clock change)
    const e = Math.min(end, d.getTime());
    out.push([dayOf(s), e - s]); s = e;
  }
  return out;
}

function createDayTotals({ dataDir, extrasDir = null, log = () => {}, now = () => Date.now() }) {
  const file = path.join(dataDir, 'day-totals.json');
  let data = null, timer = null;
  function load() {
    if (data) return data;
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && j.v === V && j.days) data = j; } catch { /* first time */ }
    // liveFrom: changes from here on are counted as they come; the first fill counts the ones before it, so none twice.
    if (!data) data = { v: V, since: dayOf(now()), liveFrom: now(), days: {}, spans: [], filled: false };
    if (!data.liveFrom) data.liveFrom = now();
    if (!Array.isArray(data.spans)) data.spans = [];
    // Lines changed reply by reply, for the last two days (While you were away), from when this was first kept.
    if (!Array.isArray(data.lines)) { data.lines = []; data.linesFrom = now(); }
    return data;
  }
  function save(soon = true) {
    clearTimeout(timer);
    const write = () => { try { writeJsonAtomic(file, data, { compact: true }); } catch (err) { log(`Day totals: couldn’t save (${err.message})`); } };
    if (!soon) return write();
    timer = setTimeout(write, 2000); if (timer.unref) timer.unref();
  }
  const day = d => { const x = load().days; return x[d] || (x[d] = blank()); };

  // A reply finished. start/end in ms; provider: claude, codex, gemini or cursor; usage (Gemini): its tokens; id: its
  // conversation and ok: false when it stopped with an error, kept with its span (While you were away lists the chats).
  function turn({ start, end = now(), provider = 'claude', usage = null, id = null, ok = true }) {
    const d = dayOf(end); if (!d) return;
    const x = day(d), p = x.by[provider] || (x.by[provider] = { turns: 0, ms: 0 });
    x.turns++; p.turns++;
    if (start && end > start) {
      const from = Math.max(start, end - MAX_TURN), all = load();
      // Its time goes to each day it ran on (a reply from 23:30 to 00:30 is half an hour on each).
      for (const [dd, ms] of byDays(from, end)) {
        const y = day(dd), q = y.by[provider] || (y.by[provider] = { turns: 0, ms: 0 });
        y.ms += ms; q.ms += ms;
      }
      all.spans.push(id ? [from, end, String(id), ok === false ? 1 : 0] : [from, end]);
      all.spans = all.spans.filter(sp => sp[1] >= end - SPAN_KEEP);
      for (const [dd] of byDays(from, end)) {
        const [yy, mm, ddd] = dd.split('-').map(Number), m0 = new Date(yy, mm - 1, ddd).getTime(), m1 = new Date(yy, mm - 1, ddd + 1).getTime();
        const y = day(dd);
        y.peak = Math.max(y.peak, mostAtOnce(all.spans.filter(sp => sp[1] > m0 && sp[0] < m1).map(([a, b]) => [Math.max(a, m0), Math.min(b, m1)])));
      }
    }
    if (provider === 'gemini' && usage) {
      const g = x.gemini || (x.gemini = { total: 0, fresh: 0 });
      g.total += Math.max(0, Number(usage.total) || 0); g.fresh += Math.max(0, Number(usage.fresh) || 0);
    }
    save();
  }
  // A reply's "Changed N files" was kept.
  function changes(rec) {
    const at = Date.parse(rec && rec.at) || now();
    const d = dayOf(at); if (!d) return;
    const l = linesOf(rec), x = day(d);
    x.add += l.add; x.del += l.del; x.files += l.files;
    if (l.add + l.del) { const all = load(); all.lines.push([at, l.add, l.del, l.files]); all.lines = all.lines.filter(y => y[0] >= now() - SPAN_KEEP); }
    save();
  }
  // Once: the days before, from every conversation's kept "changes" (lib/extras.js). Today's own count starts with them.
  function fill() {
    const all = load();
    if (all.filled || !extrasDir) return;
    all.filled = true;
    let names = [];
    try { names = fs.readdirSync(extrasDir).filter(n => n.endsWith('.jsonl')); } catch { /* none yet */ }
    const before = all.liveFrom || now();
    for (const n of names) {
      let text = ''; try { text = fs.readFileSync(path.join(extrasDir, n), 'utf8'); } catch { continue; }
      for (const line of text.split('\n')) {
        if (line.indexOf('"changes"') < 0) continue;
        let r; try { r = JSON.parse(line); } catch { continue; }
        if (!r || r.kind !== 'changes') continue;
        const at = Date.parse(r.at), d = dayOf(at); if (!d || !(at < before)) continue;   // (from liveFrom on, they're counted as they come)
        const l = linesOf(r.snap && Array.isArray(r.snap.files) ? { ...r, files: r.snap.files, more: 0 } : r), x = day(d);
        x.add += l.add; x.del += l.del; x.files += l.files;
      }
    }
    save(false);
  }

  // What the band shows: today (with replies still going, from `live`: [{ start, provider }]) and every day kept.
  function view(live = []) {
    const all = load(), t = now(), today = dayOf(t);
    const x = { ...blank(), ...(all.days[today] || {}) };
    const mid = new Date(t); mid.setHours(0, 0, 0, 0);
    const going = live.filter(l => l && l.start && l.start < t).map(l => [Math.max(l.start, t - MAX_TURN, mid.getTime()), t]);
    const ms = x.ms + going.reduce((n, [s, e]) => n + (e - s), 0);
    const spans = all.spans.filter(s => s[1] >= mid.getTime()).map(([s, e]) => [Math.max(s, mid.getTime()), e]);
    const peak = Math.max(x.peak, mostAtOnce([...spans, ...going]));
    const days = {};
    for (const [d, v] of Object.entries(all.days)) days[d] = { turns: v.turns, ms: v.ms, peak: v.peak, add: v.add, del: v.del, files: v.files, gemini: v.gemini ? v.gemini.total : 0 };
    days[today] = { ...(days[today] || { turns: 0, add: 0, del: 0, files: 0, gemini: 0 }), ms, peak };
    let bestMs = null;
    for (const [d, v] of Object.entries(days)) if (v.ms && (!bestMs || v.ms > bestMs.ms)) bestMs = { day: d, ms: v.ms };
    // Today's time and replies by assistant (replies still going count toward theirs), for who did the work today.
    const by = {};
    for (const [p, v] of Object.entries(x.by || {})) by[p] = { turns: v.turns || 0, ms: v.ms || 0 };
    for (const l of live) {
      if (!l || !l.start || l.start >= t) continue;
      const p = l.provider || 'claude', q = by[p] || (by[p] = { turns: 0, ms: 0 });
      q.ms += t - Math.max(l.start, t - MAX_TURN, mid.getTime());
    }
    // The records before today, so the band can say when today beats one: the most agent time and lines changed in a day.
    const before = { ms: null, lines: null };
    for (const [d, v] of Object.entries(days)) {
      if (d >= today) continue;
      if (v.ms && (!before.ms || v.ms > before.ms.ms)) before.ms = { day: d, ms: v.ms };
      const n = (v.add || 0) + (v.del || 0);
      if (n && (!before.lines || n > before.lines.lines)) before.lines = { day: d, lines: n };
    }
    return { since: all.since, today: { ...days[today], working: going.length, by }, days, bestMs, before };
  }
  // The last two days' replies and lines changed, as kept (lib/away.js sums a window of them), and from when.
  function recent() {
    const all = load(), t = now();
    return { spans: all.spans, lines: all.lines, keptFrom: Math.max(t - SPAN_KEEP, all.linesFrom || 0) };
  }
  return { turn, changes, fill, view, recent, flush: () => { if (data) save(false); } };
}

module.exports = { createDayTotals, mostAtOnce, linesOf, byDays, dayOf };
