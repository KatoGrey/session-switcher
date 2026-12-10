'use strict';
/* One conversation, two assistants: Claude and Codex in one chat, either way round. The app on the PC
   catches each one up on what the other said and did before each message (lib/pairs.js); a message
   carries that in a <shared-context> block, shown here as a small fold-out, not as text you wrote.
   "Both" has them take turns: the chat's own assistant answers, then the other picks it up. */

// "<shared-context items="2">…</shared-context>" at the start of a message, and what follows it.
const SHARED_TAG = /^\s*<shared-context(?:\s+items="(\d+)")?[^>]*>\n?([\s\S]*?)(?:\n?<\/shared-context>\s*|$)/;
// "<other-chat title=… items=…>…</other-chat>": another chat you brought in with "@chat[…]".
const OTHER_TAG = /^\s*<other-chat([^>]*)>\n?([\s\S]*?)(?:\n?<\/other-chat>\s*|$)/;
function splitAideNotes(text) {
  const own = String(text || ''), m = own.match(/^<companion-notes>\n([^\n]+)\n<\/companion-notes>\s*/);
  if (m) try {
    const n = JSON.parse(m[1]);
    if (typeof n.group === 'string' && typeof n.notes === 'string') return { own: own.slice(m[0].length), notes: n };
  } catch { /* ordinary text, or incomplete history */ }
  return { own, notes: null };
}
const aideNotesHtml = n => n && n.notes ? `<details class="shared aide-notes"><summary>${esc(n.group)} · saved notes</summary><div class="sh-body">${plain(n.notes)}</div></details>` : '';
function splitOther(text) {
  let s = String(text || '');
  const chats = [];
  for (let m; (m = s.match(OTHER_TAG));) {
    const a = k => ((m[1].match(new RegExp(`${k}="([^"]*)"`)) || [])[1] || '');
    chats.push({ title: a('title'), folder: a('folder'), items: Number(a('items')) || 0, body: m[2].trim() });
    s = s.slice(m[0].length);
  }
  return { chats, own: s };
}
const otherChatsHtml = list => list.map(c => `<details class="shared other"><summary>Brought in “${esc(c.title || 'another chat')}”${c.items ? `: its last ${c.items} message${c.items === 1 ? '' : 's'}` : ''}</summary><div class="sh-body">${plain(c.body)}</div></details>`).join('');
function splitShared(text) {
  const s = String(text || '');
  const m = /^\s*<shared-context/.test(s) && s.match(SHARED_TAG);
  return m ? { items: Number(m[1]) || 0, context: m[2].trim(), own: s.slice(m[0].length) } : { items: 0, context: '', own: s };
}
// "Both": the line where the second one picks your message up, after the first one's answer.
function handoverHtml(prov, sh) {
  const caught = sh.items ? `<details class="shared"><summary>caught up on ${sh.items} message${sh.items === 1 ? '' : 's'}</summary><div class="sh-body">${plain(sh.context)}</div></details>` : '';
  return `<div class="handover${liveRender ? ' fresh' : ''}" data-prov="${prov}" role="note"><span class="ho-arrow" aria-hidden="true">↳</span><span class="ho-t"><b>${PROV_NAME[prov]}</b> takes it from here</span>${caught}</div>`;
}
// "Both" or Together: your latest message says who it went to, in turn.
function markBoth(to) {
  // The round you sent it to, when that's the one this hand-over is part of.
  const g = C.sentGroup && C.sentGroup.includes(to) ? C.sentGroup : [C.provider, to];
  const u = [...$c('cFeed').querySelectorAll(g[0] === C.provider ? '.umsg:not(.to-partner)' : '.umsg')].pop();
  if (!u) return;
  u.classList.add('to-both');
  const label = `to ${g.map(k => PROV_NAME[k]).join(', then ')}`, tag = u.querySelector('.to-tag');
  if (tag) tag.textContent = label; else u.insertAdjacentHTML('afterbegin', `<span class="to-tag">${label}</span>`);
}

// The ones your next message goes to (Codex counts even before its helper has started).
function targetsNow() {
  const main = { key: C.key, state: C.state, name: PROV_NAME[C.provider] };
  const comp = { key: C.comp && !C.comp.ended ? C.comp.key : null, state: C.comp && !C.comp.ended ? C.comp.state : 'ready', name: PROV_NAME[partnerProv()] };
  if (!duo() || C.target === 'main') return [main];
  if (C.target === 'comp') return [comp];
  // Together: each one in the group (the chat's own one only if it's among them).
  const out = groupNow().map(k => (k === C.provider ? main : (c => ({ key: c && !c.ended ? c.key : null, state: c && !c.ended ? c.state : 'ready', name: PROV_NAME[k] }))((C.comps || {})[k] || (k === partnerProv() ? C.comp : null))));
  return out.length ? out : [main, comp];
}
// Who is actually working right now: targetsNow() first, falling back to any busy crew member (e.g. a one-off @codex / @gemini / /plan reply).
function activeTargets() {
  const isBusy = x => x.key && (x.state === 'busy' || x.state === 'waiting');
  const direct = targetsNow().filter(isBusy);
  if (direct.length) return direct;
  const all = [{ key: C.key, state: C.state, name: PROV_NAME[C.provider] }];
  const seen = new Set([C.key].filter(Boolean));
  for (const [k, c] of Object.entries(C.comps || {})) {
    if (c && !c.ended && c.key && !seen.has(c.key)) { seen.add(c.key); all.push({ key: c.key, state: c.state, name: PROV_NAME[k] || k }); }
  }
  if (C.comp && !C.comp.ended && C.comp.key && !seen.has(C.comp.key)) {
    all.push({ key: C.comp.key, state: C.comp.state, name: PROV_NAME[partnerProv()] });
  }
  return all.filter(isBusy);
}

// A message sent to several at once (At the same time, or before they took turns) arrives once from
// each; the later ones join the first, which then reads "to Claude & Codex". True if it joined (so it
// isn't drawn again).
function joinBoth(root, toPartner, own, at) {
  const me = toPartner ? provNow() : C.provider;
  const kindOfMsg = el => (el.classList.contains('to-partner') ? ['codex', 'claude', 'gemini', 'cursor'].find(k => el.classList.contains(`to-${k}`)) || partnerProv() : C.provider);
  for (let prev = root.lastElementChild, n = 0; prev && n < 8; prev = prev.previousElementSibling, n++) {
    // (One marked for turns, "to Claude, then Codex", is a single message, not one to join.)
    if (!prev.classList.contains('umsg') || (prev.classList.contains('to-both') && !prev._to)) continue;
    const to = prev._to || new Set([kindOfMsg(prev)]);
    if (to.has(me)) continue;
    if ((RAW.get(prev) || '').trim() !== own.trim() || Math.abs((prev._at || 0) - at) > 120000) continue;
    to.add(me); prev._to = to;
    prev.classList.remove('to-partner', 'to-codex', 'to-claude', 'to-gemini'); prev.classList.add('to-both');
    const order = C.sentGroup && [...to].every(k => C.sentGroup.includes(k)) ? C.sentGroup.filter(k => to.has(k)) : [C.provider, ...['claude', 'codex', 'gemini', 'cursor'].filter(k => k !== C.provider)].filter(k => to.has(k));
    const label = `to ${order.map(k => PROV_NAME[k]).join(' & ')}${C.sentHow === 'parallel' ? ' · at the same time' : ''}`, tag = prev.querySelector('.to-tag');
    if (tag) tag.textContent = label;
    else prev.insertAdjacentHTML('afterbegin', `<span class="to-tag">${label}</span>`);
    return true;
  }
  return false;
}
