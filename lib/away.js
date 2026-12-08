'use strict';
/* While you were away: what the chats did between two times (the hub's card, ui/away.js), worked out from what the
   app keeps already, with nothing read from disk here.

   - Replies finished and agent time: the replies' spans the day totals keep for two days (lib/daytotals.js), each
     [start, end, conversation, failed], plus the replies still going (their time so far, up to the end of the window).
   - Lines changed: each reply's "Changed N files", kept beside the spans for as long, as [at, added, removed, files].
   - The chats: the ones running here (their live state says what's waiting for you, or stopped with an error), the
     replies' spans (a chat that finished and has since closed), and the chat lists (a chat in a terminal or another
     app whose record was written to meanwhile). Each chat once, the most important first: waiting for you, then
     stopped with an error, then finished, then still working; the latest first within each.

   A pure function, so it can be tested directly (tests/away.test.js). */

const PROVIDERS = new Set(['claude', 'codex', 'gemini', 'cursor']);
const WORKING = new Set(['thinking', 'writing', 'tool', 'starting']);
const RANK = { approve: 0, question: 0, terminal: 0, error: 1, done: 2, working: 3 };
const NEEDS = new Set(['approve', 'question', 'terminal']);

// A reply's last words, as one short line: its last paragraph, without Markdown's marks.
function lastWords(text, max = 160) {
  const parts = String(text || '').split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
  let t = parts.length ? parts[parts.length - 1] : '';
  t = t.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]+?)\1/g, '$2').replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

// How long two spans share.
const overlap = (s, e, a, b) => Math.max(0, Math.min(e, b) - Math.max(s, a));

/**
 * @param {object} o
 * @param {number} o.since, o.until   the window, in ms
 * @param {Array} o.spans   [[start, end, id?, failed?]] replies' spans (lib/daytotals.js recent())
 * @param {Array} o.lines   [[at, add, del, files]] lines changed, reply by reply
 * @param {number} o.keptFrom   when those start (a window that begins earlier is counted from there)
 * @param {Array} o.going   [{ start }] replies still going
 * @param {Array} o.live    the running chats, as the activity list gives them (server.js activityList)
 * @param {Array} o.rows    the chat lists' rows: [{ id, title, folder, cwd, provider, updated, headless }]
 * @param {number} o.limit  how many chats to list (the rest are counted in `more`)
 */
function buildAway({ since, until, spans = [], lines = [], keptFrom = 0, going = [], live = [], rows = [], limit = 8 }) {
  since = Number(since) || 0; until = Number(until) || 0;
  const inWin = t => t > since && t <= until;
  const lc = x => String(x || '').toLowerCase();

  // The numbers.
  let replies = 0, ms = 0, add = 0, del = 0, files = 0;
  for (const sp of spans) {
    if (!Array.isArray(sp)) continue;
    const [s, e] = sp;
    if (inWin(e)) replies++;
    ms += overlap(s, e, since, until);
  }
  for (const g of going) if (g && g.start && g.start < until) ms += overlap(g.start, until, since, until);
  for (const l of lines) {
    if (!Array.isArray(l) || !inWin(l[0])) continue;
    add += Number(l[1]) || 0; del += Number(l[2]) || 0; files += Number(l[3]) || 0;
  }

  // The chats, each once (by conversation, or by its key while it has none yet).
  const byId = new Map();
  const entry = (id, key) => {
    const k = id ? `i:${lc(id)}` : `k:${key}`;
    if (!byId.has(k)) byId.set(k, { id: id || null, key: key || null, title: null, folder: null, cwd: null, provider: null, needs: null, needAt: 0, fin: null, working: 0, said: '', source: null });
    return byId.get(k);
  };
  const finish = (x, at, bad) => { if (!x.fin || at > x.fin.at) x.fin = { at, bad: !!bad }; };
  const rowById = new Map();
  for (const r of rows) if (r && r.id) rowById.set(lc(r.id), r);

  // Replies that finished in the window, from their spans: kept beyond the chat's run.
  for (const sp of spans) {
    if (!Array.isArray(sp) || !sp[2] || !inWin(sp[1])) continue;
    finish(entry(sp[2]), sp[1], sp[3] === 1);
  }
  // The running chats: what each is doing now. A partner chat or a headless run only while it asks for you (as the
  // hub's Awaiting you has them); Companion's chats never.
  for (const c of live) {
    if (!c || c.aside || c.aide) continue;
    const id = c.sessionId || null, key = c.key || null;
    if (!id && !key) continue;
    const waiting = c.phase === 'waiting' ? ((c.pending || []).some(p => p && p.question) ? 'question' : 'approve') : c.phase === 'waiting-terminal' ? 'terminal' : null;
    if ((c.parentKey || c.headless) && !waiting) continue;
    const touched = Math.max(Number(c.lastEventAt) || 0, Number(c.finishedAt) || 0);
    const fin = Number(c.finishedAt) || 0;
    const working = WORKING.has(c.phase) && (Number(c.turnStartedAt) || touched) < until && touched > since;
    if (!(waiting && touched > since) && !inWin(fin) && !working) continue;
    const x = entry(id, key);
    if (key) x.key = key;
    if (c.title) x.title = c.title;
    if (c.folder) x.folder = c.folder;
    if (c.cwd) x.cwd = c.cwd;
    x.provider = c.provider || x.provider || 'claude';
    x.source = c.source || null;
    if (waiting) { x.needs = waiting; x.needAt = touched; }
    if (inWin(fin)) finish(x, fin, c.ok === false);
    if (working) x.working = touched;
    const words = lastWords(c.lastText);
    if (words) x.said = words;
  }
  // The chat lists: a chat written to in the window (in a terminal, another app, or here before a restart).
  for (const r of rows) {
    if (!r || !r.id || r.headless || !PROVIDERS.has(r.provider || 'claude')) continue;
    if (inWin(r.updated)) { const x = entry(r.id); if (!x.fin && !x.needs && !x.working) finish(x, r.updated, false); }
  }

  // Named from the lists where the running chat didn't say; one the lists don't have (Companion's, say) is left out.
  const out = [];
  for (const x of byId.values()) {
    const r = x.id ? rowById.get(lc(x.id)) : null;
    if (r) {
      x.title = x.title || r.title; x.folder = x.folder || r.folder; x.cwd = x.cwd || r.cwd;
      x.provider = x.provider || r.provider || 'claude';
    }
    if (!x.title) continue;
    if (x.provider && !PROVIDERS.has(x.provider)) continue;
    // A chat at work again after a reply that finished is still working, not finished.
    const again = !!x.working && (!x.fin || x.working >= x.fin.at);
    const state = x.needs || (again ? 'working' : x.fin ? (x.fin.bad ? 'error' : 'done') : null);
    if (!state) continue;
    const at = NEEDS.has(state) ? x.needAt : state === 'working' ? x.working : x.fin.at;
    out.push({ id: x.id, key: x.key, title: x.title || 'Untitled chat', folder: x.folder || null, cwd: x.cwd || null, provider: x.provider || 'claude', state, at, said: x.said || '', source: x.source });
  }
  out.sort((a, b) => RANK[a.state] - RANK[b.state] || b.at - a.at);
  const count = s => out.filter(x => (s === 'needs' ? NEEDS.has(x.state) : x.state === s)).length;
  const shown = out.slice(0, Math.max(0, limit));
  return {
    since, until,
    // The numbers start where the kept spans do: a longer window is counted from there.
    countedFrom: keptFrom && keptFrom > since ? keptFrom : since,
    replies, ms, add, del, files,
    chats: shown, total: out.length, more: out.length - shown.length,
    counts: { needs: count('needs'), error: count('error'), done: count('done'), working: count('working') },
    empty: !out.length && !replies && !ms && !(add + del),
  };
}

module.exports = { buildAway, lastWords };
