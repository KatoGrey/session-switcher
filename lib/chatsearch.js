'use strict';
// "Search every chat", past Claude's own transcripts (lib/sessions.js has those): Codex's, Gemini's and OpenClaw's chats,
// by what's known of each without reading it, and by what's in it if textOf has it. textOf(id) answers like the index in
// lib/sessions.js: { full } or { head, tail }, or nothing while it hasn't been read.

const isClaude = s => !s.provider || s.provider === 'claude';
const escapeRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function snippetAt(text, pos) {
  let a = Math.max(0, pos - 90);
  if (a > 0) { const sp = text.indexOf(' ', a); if (sp !== -1 && sp < pos) a = sp + 1; }
  let b = Math.min(text.length, pos + 160);
  if (b < text.length) { const sp = text.lastIndexOf(' ', b); if (sp > pos + 40) b = sp; }
  return (a > 0 ? '…' : '') + text.slice(a, b).replace(/\s+/g, ' ').trim() + (b < text.length ? '…' : '');
}

// One answer per chat: a hit, or null. (Matched without lowering the whole text: it can be megabytes per chat, on every search.)
function* matches(projects, q, textOf) {
  const terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!terms.length) return;
  const res = terms.map(t => new RegExp(escapeRe(t), 'i')), resG = terms.map(t => new RegExp(escapeRe(t), 'gi'));
  for (const p of projects || []) {
    for (const s of p.sessions || []) {
      if (isClaude(s)) continue;
      const known = [s.title, s.firstPrompt, s.lastPrompt, p.name].filter(Boolean).join('\n');
      const ix = textOf(s.id);
      const spans = [known, ...(ix ? (ix.full !== undefined ? [ix.full] : [ix.head, ix.tail]) : [])].filter(Boolean);
      if (!res.every(re => spans.some(text => re.test(text)))) { yield null; continue; }
      // The words themselves, where they were found.
      let snippet = '', count = 0;
      for (const text of spans) {
        for (const re of resG) {
          re.lastIndex = 0;
          for (let m = re.exec(text); m && count < 999; m = re.exec(text)) {
            count++;
            if (!snippet) snippet = snippetAt(text, m.index);
          }
        }
      }
      const name = `${s.title || ''} ${p.name || ''}`.toLowerCase();
      yield { id: s.id, folder: p.name, cwd: p.cwd, count, snippet, inTitle: terms.every(t => name.includes(t)) };
    }
  }
}
const searchOthers = (projects, q, textOf = () => null) => [...matches(projects, q, textOf)].filter(Boolean);
// The same, letting everything else get a turn.
async function searchOthersAsync(projects, q, textOf = () => null, { signal } = {}) {
  signal?.throwIfAborted();
  const hits = [];
  let yielded = Date.now();
  for (const hit of matches(projects, q, textOf)) {
    if (hit) hits.push(hit);
    if (Date.now() - yielded >= 8) {
      await new Promise(resolve => setImmediate(resolve));
      signal?.throwIfAborted();
      yielded = Date.now();
    }
  }
  return hits;
}

// Everything found, each once, those matching in their names first, then those that say it most.
const relevance = (x, y) => (y.inTitle - x.inTitle) || (y.count - x.count);
function mergeHits(a, b, limit = 60) {
  const seen = new Set(), out = [];
  for (const h of [...a, ...b]) {
    const k = String(h.id).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
  }
  return out.sort(relevance).slice(0, limit);
}

// One short-lived set of excerpts per search, shared by its pages and
// filters. A new submission always scans again. No index text or project
// objects are retained. An expired or evicted id just costs another scan.
function createSearchCache({ now = Date.now, ttl = 90000, maxHits = 8000, maxEntries = 3 } = {}) {
  const entries = new Map();
  function forget(id) {
    clearTimeout(entries.get(id)?.timer);
    entries.delete(id);
  }
  function get(q, id) {
    const entry = entries.get(id);
    if (!entry || entry.q !== q) return null;
    if (now() >= entry.expires) { forget(id); return null; }
    return entry.results;
  }
  function remember(q, results) {
    if (!q || !results.progress.ready || results.hits.length > maxHits || maxEntries < 1) return null;
    while (entries.size >= maxEntries) forget(entries.keys().next().value);
    const id = require('node:crypto').randomUUID();
    const timer = setTimeout(() => entries.delete(id), ttl).unref();
    entries.set(id, { q, results, expires: now() + ttl, timer });
    return id;
  }
  return { get, remember };
}

// A page is made from the same chats the user can open. A shared chat may match in several
// transcripts. Keep its best excerpt and use the visible chat for its name, folder and activity.
function searchPage(hits, projects, { provider, cwd, sort, offset } = {}, activity = new Map()) {
  const best = new Map();
  for (const hit of hits) {
    const key = hit.id.toLowerCase(), prev = best.get(key);
    if (!prev || relevance(hit, prev) < 0) best.set(key, hit);
  }
  const rows = [], folders = [], counts = new Map();
  for (const project of projects) {
    let count = 0;
    const inFolder = !cwd || cwd === project.cwd;
    for (const s of project.sessions) {
      const key = s.id.toLowerCase(), hit = best.get(key);
      if (!hit) continue;
      best.delete(key);
      // A background reply between pages must not move a result past the
      // cursor. Only timestamps are retained. Visibility stays live.
      if (!activity.has(key)) activity.set(key, s.updated || 0);
      // Each menu counts what would match with just the other menu applied.
      const kind = s.provider || 'claude';
      if (inFolder) counts.set(kind, (counts.get(kind) || 0) + 1);
      if (provider && kind !== provider) continue;
      count++;
      if (inFolder) rows.push({ hit, s, project, updated: activity.get(key) });
    }
    if (count) folders.push({ name: project.name, cwd: project.cwd, count });
  }
  const total = rows.length, pageSize = 60;
  rows.sort((a, b) => (sort === 'recent' ? 0 : relevance(a.hit, b.hit))
    || b.updated - a.updated || a.s.id.localeCompare(b.s.id));
  const start = Number(offset);
  const last = Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize;
  const from = Number.isSafeInteger(start) && start > 0 ? Math.min(start, last) : 0;
  return {
    hits: rows.slice(from, from + pageSize).map(({ hit, s, project }) => ({
      ...hit, id: s.id, folder: project.name, cwd: project.cwd,
    })),
    total, offset: from, pageSize, projects: folders, providers: Object.fromEntries(counts),
  };
}

// A partner's conversation lives inside the chat it belongs to, which is what's in the lists: found there. (partners: a
// partner's id, in lower case, to its chat's id.)
function underLeads(hits, partners) {
  if (!partners || !partners.size) return hits;
  return hits.map(h => { const lead = partners.get(String(h.id).toLowerCase()); return lead ? { ...h, id: lead, inTitle: false } : h; });
}
// Reading Claude's chats and reading the others', as one.
function bothProgress(a, b) {
  const x = a || { done: 0, total: 0, ready: true }, y = b || { done: 0, total: 0, ready: true };
  return { done: x.done + y.done, total: x.total + y.total, ready: !!x.ready && !!y.ready };
}

module.exports = { searchOthers, searchOthersAsync, mergeHits, searchPage, createSearchCache, underLeads, bothProgress };
