'use strict';
/* The message box: attachments, Esc to stop, and saved prompts (the Prompts button, and / in an empty box). */

/* ---------- composer ---------- */
const sizeText = n => (n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(1)} GB` : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const kindOf = f => (/^video\//.test(f.type) || VIDEO_RE.test(f.name) ? 'video' : /^audio\//.test(f.type) || AUDIO_RE.test(f.name) ? 'audio' : /pdf$/.test(f.type) || /\.pdf$/i.test(f.name) ? 'PDF' : 'file');
function renderAttachments() {
  const imgs = C.attachments.map((a, i) => `<span class="att"><img src="${a.url ? esc(a.url) : `data:${esc(a.mediaType)};base64,${a.data}`}" alt="" title="Click to see it full size"><button type="button" data-rm="${i}" aria-label="Remove image">✕</button></span>`);
  if (C.converting) imgs.push(`<span class="att pending" title="Preparing ${C.converting === 1 ? 'a picture' : `${C.converting} pictures`}"><span class="gen-spin" aria-hidden="true"></span></span>`);
  const files = (C.files || []).map((f, i) => `<span class="att file ${f.error ? 'err' : f.rel ? 'done' : 'up'}" data-fid="${i}" title="${esc(f.error || f.rel || 'Uploading…')}">
      <span class="af-ico" aria-hidden="true">${esc(fileGlyph(f.name))}</span><span class="af-t"><b>${esc(f.name)}</b><small>${esc(f.error ? 'Couldn’t attach' : f.rel ? `${f.kind}, ${sizeText(f.size)}` : `Uploading ${Math.round((f.progress || 0) * 100)}%`)}</small></span>
      ${!f.rel && !f.error ? `<i class="af-bar" style="width:${Math.round((f.progress || 0) * 100)}%"></i>` : ''}<button type="button" data-rmf="${i}" aria-label="Remove file">✕</button></span>`);
  $c('cAtt').innerHTML = imgs.join('') + files.join('');
  $c('cAtt').hidden = !imgs.length && !files.length;
}
// Pictures go to the chat itself; anything else (videos, PDFs, sound, documents) is saved in the
// project's attachments folder and the message says where, so Claude or Codex can open it.
const readData = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => { const s = String(r.result); res(s.slice(s.indexOf(',') + 1)); }; r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
// Phone photos are often over 5 MB: shrink them to a sharp JPEG (longest side 2048 px) so they
// still go to the chat as a picture it can see. Anything that can't be decoded is uploaded as a file.
async function shrinkPhoto(f) {
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close && bmp.close();
    for (const q of [0.88, 0.8, 0.7]) {
      const out = await new Promise(res => c.toBlob(res, 'image/jpeg', q));
      if (out && out.size <= 5 * 1024 * 1024) return out;
    }
  } catch { /* not decodable here (e.g. HEIC) */ }
  return null;
}
async function addImage(f) {
  const gen = C.gen;
  C.converting = (C.converting || 0) + 1; renderAttachments();
  try {
    let blob = f;
    if (f.size > 5 * 1024 * 1024 || !/^image\/(png|jpeg|gif|webp)$/.test(f.type)) blob = await shrinkPhoto(f);
    if (gen !== C.gen) return true;   // you switched chats meanwhile
    if (!blob) return false;
    const data = await readData(blob);
    if (gen !== C.gen) return true;   // you switched chats meanwhile
    C.attachments.push({ mediaType: blob.type || f.type, data, url: URL.createObjectURL(blob) });
    return true;
  } finally {
    if (gen === C.gen) { C.converting = Math.max(0, (C.converting || 1) - 1); renderAttachments(); }
  }
}
function addFiles(files) {
  const gen = C.gen;
  for (const f of files) {
    if (/^image\//.test(f.type) && !/svg/.test(f.type) && C.attachments.length + (C.converting || 0) < 10) {
      addImage(f).then(ok => { if (!ok && gen === C.gen) uploadFile(f); }).catch(() => { if (gen === C.gen) uploadFile(f); });
      continue;
    }
    uploadFile(f);
  }
}
// An upload's progress updates its own card, not the whole row (pictures stay put).
function fileProgress(item) {
  const i = (C.files || []).indexOf(item);
  const el = i >= 0 && $c('cAtt').querySelector(`[data-fid="${i}"]`);
  if (!el) return renderAttachments();
  const pct = Math.round((item.progress || 0) * 100);
  const bar = el.querySelector('.af-bar'); if (bar) bar.style.width = `${pct}%`;
  const sm = el.querySelector('small'); if (sm) sm.textContent = `Uploading ${pct}%`;
  return undefined;
}
// Each chat keeps its own pictures and files, like its text, while you look at another.
const Parked = new Map();
function parkAttachments() {
  const k = draftKey(), files = (C.files || []).filter(f => !f.error);
  if (!k || (!(C.attachments || []).length && !files.length)) return dropAttachments();
  Parked.delete(k); Parked.set(k, { attachments: C.attachments || [], files });
  if (Parked.size > 12) { const [old] = Parked.keys(); const was = Parked.get(old); Parked.delete(old); dropAttachments(was); }
  return undefined;
}
function unparkAttachments() {
  const k = draftKey(), p = k && Parked.get(k);
  if (!p) return;
  Parked.delete(k);
  C.attachments = [...p.attachments, ...(C.attachments || [])]; C.files = [...p.files, ...(C.files || [])]; renderAttachments();
}
const dropAttachments = (box = C) => { for (const a of box.attachments || []) if (a.url) URL.revokeObjectURL(a.url); for (const f of box.files || []) if (f.xhr && !f.rel && !f.error) f.xhr.abort(); };
// Uploads a file into the project’s attachments folder, with progress.
function uploadFile(f) {
  if (!C.key) { toast('Start the chat first, then attach files.'); return; }
  if (f.size > 2 * 1024 * 1024 * 1024) { toast(`${f.name} is over 2 GB.`); return; }
  const item = { name: f.name || 'file', size: f.size, type: f.type, kind: kindOf(f), progress: 0, rel: null, error: null };
  (C.files || (C.files = [])).push(item);
  const x = new XMLHttpRequest();
  item.xhr = x;
  x.open('POST', `/api/chat/upload?${new URLSearchParams({ key: C.key, name: item.name })}`);
  x.setRequestHeader('X-Switcher-Token', TOKEN);
  x.upload.onprogress = e => { if (e.lengthComputable) { item.progress = e.loaded / e.total; fileProgress(item); } };
  x.onload = () => {
    let j = {}; try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
    if (x.status === 200) { item.rel = j.rel; item.path = j.path; item.size = j.size; } else item.error = j.error || `Upload failed (${x.status}).`;
    if (item.error) toast(`${item.name}: ${item.error}`, 7000);
    renderAttachments();
  };
  x.onerror = () => { item.error = 'The upload was interrupted.'; renderAttachments(); };
  x.send(f);
  renderAttachments();
}
// Attach: on a phone, choose photos, the camera, or files; on a PC, straight to the file window.
function attachMenu(anchor) {
  if (!matchMedia('(pointer: coarse)').matches) return $c('cFile').click();
  return showMenu(anchor, [
    { label: 'Photos & videos', hint: 'from your gallery', run: () => $c('cMedia').click() },
    { label: 'Take a photo', run: () => $c('cCam').click() },
    { label: 'Record a video', run: () => $c('cVid').click() },
    { label: 'Files', hint: 'PDFs, documents, anything', run: () => $c('cFile').click() },
  ]);
}
function grow() {
  const t = $c('cText');
  // While the chat window is hidden there's nothing to measure: go back to the natural height.
  if (!t.offsetParent) { t.style.height = ''; return; }
  t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, window.innerHeight * 0.4)}px`;
}

/* ---------- prompts: the Prompts button, and / in an empty box ---------- */
// Puts text in the message box and selects the first {blank} left to fill in, if any.
function placeText(text, replace) {
  const ta = $c('cText');
  ta.value = replace || !ta.value.trim() ? text : `${ta.value.replace(/\s+$/, '')}\n\n${text}`;
  grow(); ta.focus();
  const m = ta.value.match(/\{[^{}\n]{1,40}\}/);
  if (m) ta.setSelectionRange(m.index, m.index + m[0].length);
  else { ta.setSelectionRange(ta.value.length, ta.value.length); ta.scrollTop = ta.scrollHeight; }
}
const insertPrompt = (pr, replace) => placeText(fillPrompt(pr.text, C.folder), replace);
// ↑ in an empty box brings back what you last sent here, ↑ again the one before, ↓ forward again; typing
// keeps it as yours to change. As in a terminal.
const Recall = { i: -1, list: [], text: '' };
const recallReset = () => { Recall.i = -1; };
function recallStep(d) {
  const ta = $c('cText');
  if (Recall.i < 0) {
    if (d > 0 || ta.value) return false;
    Recall.list = [...$c('cFeed').querySelectorAll('.umsg')].map(el => RAW.get(el) || '').filter(s => s.trim()).reverse();
    if (!Recall.list.length) return false;
  } else if (ta.value !== Recall.text) { recallReset(); return false; }
  const j = Recall.i + (d < 0 ? 1 : -1);
  if (j >= Recall.list.length) return true;
  Recall.i = j;
  Recall.text = j < 0 ? '' : Recall.list[j];
  ta.value = Recall.text;
  grow();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  return true;
}
// A message that couldn't go out (it was waiting on a reply that was stopped, say), handed back whole by
// the PC: in the box again, with its pictures and who it was for. If you've started a newer draft in the
// meantime, a restore card and toast let you put the held message back without losing or retargeting the newer draft.
function restoreUnsent(ev) {
  const chatKey = C.key, chatGen = C.gen;
  const id = `${chatKey}:${ev.seq}`;
  const isSeen = () => {
    try { return (JSON.parse(store('unsent-seen') || '[]') || []).includes(id); } catch { return false; }
  };
  if (isSeen()) return;
  const markSeen = () => {
    let seen = [];
    try { seen = JSON.parse(store('unsent-seen') || '[]') || []; } catch { seen = []; }
    if (!seen.includes(id)) store('unsent-seen', JSON.stringify([...seen, id].slice(-30)));
  };
  const imgSig = list => (list || []).map(x => `${(x && x.mediaType) || ''}:${(x && x.data) || ''}`).join('|');
  const curRouteSig = (t = C.target || 'main', f = C.focus || C.mate || null, g = C.group) => {
    if (t === 'both' && g && Array.isArray(g.kinds)) return `group:${g.how || 'turns'}:${g.kinds.join(',')}`;
    if (t === 'plan' && g && Array.isArray(g.kinds)) return `plan:${g.kinds.join(',')}`;
    if (t === 'comp') return `other:${f || ''}`;
    return 'me';
  };
  const reqRouteSig = r => {
    if (!r || !r.to) return curRouteSig();
    if (r.to === 'group' && Array.isArray(r.kinds) && r.kinds.length >= 2) return `group:${r.how || 'turns'}:${r.kinds.join(',')}`;
    if (r.to === 'plan' && r.by && r.kind) return `plan:${r.by},${r.kind}`;
    if (r.to === 'other') return `other:${r.kind || C.focus || C.mate || ''}`;
    if (r.to === 'me') return 'me';
    return curRouteSig();
  };
  const applyTarget = r => {
    if (!r) return;
    if (r.to === 'group' && Array.isArray(r.kinds) && r.kinds.length >= 2) { C.group = { kinds: r.kinds.slice(), how: r.how || 'turns' }; setTarget('both', false); }
    else if (r.to === 'plan' && r.by && r.kind) { C.group = { kinds: [r.by, r.kind], how: 'plan' }; setTarget('plan', false); }
    else if (r.to === 'other') { if (r.kind && typeof focusMate === 'function') focusMate(r.kind); setTarget('comp', false); }
    else if (r.to === 'me') setTarget('main', false);
  };
  const dropCard = (seenToo = false) => {
    if (seenToo) markSeen();
    const el = document.getElementById('cUnsentCard');
    if (el) el.remove();
  };
  const putHeld = () => {
    if (C.gen !== chatGen || C.key !== chatKey) return;
    markSeen();
    const ta = $c('cText');
    const newer = (ta && ta.value.trim()) || (C.attachments && C.attachments.length) || (C.files && C.files.length)
      ? { text: ta ? ta.value : '', attachments: (C.attachments || []).slice(), files: (C.files || []).slice(), target: C.target || 'main', focus: C.focus || null, group: C.group ? { kinds: (C.group.kinds || []).slice(), how: C.group.how } : null }
      : null;
    if (String(ev.text || '').trim()) placeText(String(ev.text), true);
    else if (ta) { ta.value = ''; grow(); }
    C.attachments = [];
    C.files = [];
    for (const im of ev.images || []) if (im && im.data) C.attachments.push({ mediaType: im.mediaType, data: im.data });
    renderAttachments();
    applyTarget(ev.request || {});
    dropCard(false);
    const newerDiffers = newer && (newer.text.trim() !== String(ev.text || '').trim() || imgSig(newer.attachments) !== imgSig(ev.images) || (newer.files && newer.files.length > 0) || curRouteSig(newer.target, newer.focus, newer.group) !== reqRouteSig(ev.request));
    if (newerDiffers) {
      toast('Held message restored.', 10000, {
        label: 'Back to newer draft',
        run: () => {
          if (C.gen !== chatGen || C.key !== chatKey) return;
          if (String(newer.text || '').trim()) placeText(newer.text, true);
          else if ($c('cText')) { $c('cText').value = ''; grow(); }
          C.attachments = newer.attachments;
          C.files = newer.files;
          renderAttachments();
          if (newer.group) C.group = newer.group;
          if (newer.focus && typeof focusMate === 'function') focusMate(newer.focus);
          setTarget(newer.target || 'main', false);
        },
      });
    }
  };
  const cur = $c('cText') ? $c('cText').value.trim() : '';
  const hasAnyDraft = Boolean(cur || (C.attachments && C.attachments.length) || (C.files && C.files.length));
  const sameAsHeld = cur === String(ev.text || '').trim() && imgSig(C.attachments) === imgSig(ev.images) && !(C.files && C.files.length) && curRouteSig() === reqRouteSig(ev.request);
  const hasNewer = hasAnyDraft && !sameAsHeld;
  if (hasNewer) {
    dropCard(false);
    const att = $c('cAtt');
    if (att && att.parentElement) {
      const card = document.createElement('div');
      card.id = 'cUnsentCard';
      card.dataset.gen = String(chatGen);
      card.className = 'c-bar';
      card.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--line,rgba(128,128,128,.2));font-size:12px';
      const snip = String(ev.text || '').trim().replace(/\s+/g, ' ').slice(0, 70);
      card.innerHTML = `<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>Held message saved:</b> ${esc(snip || 'attached pictures')}</span>` +
        `<button type="button" class="btn sm" data-unsent-put="1">Put in box</button>` +
        `<button type="button" class="btn sm ghost" data-unsent-drop="1" aria-label="Dismiss">✕</button>`;
      card.querySelector('[data-unsent-put]').onclick = putHeld;
      card.querySelector('[data-unsent-drop]').onclick = () => dropCard(true);
      att.parentElement.insertBefore(card, att);
    }
    toast(`${ev.reason ? `${ev.reason} ` : ''}Your held message was saved.`, 10000, { label: 'Put it in the box', run: putHeld });
    return;
  }
  putHeld();
  toast(`${ev.reason ? `${ev.reason} ` : ''}Your message is back in the box.`, 8000);
}
function promptsMenu(anchor) {
  if (!S.prompts.length) return openPromptEditor();
  return showMenu(anchor, [
    ...S.prompts.map(pr => ({ label: pr.title, hint: ['codex', 'gemini', 'cursor'].includes(pr.provider) && C.provider !== pr.provider ? `written for ${PROV_NAME[pr.provider]}` : '', run: () => insertPrompt(pr) })),
    '-',
    { label: 'Edit prompts…', run: openPromptEditor },
  ]);
}
const Slash = { open: false, items: [], sel: 0, moved: false, dismissed: null, kind: 'prompt', at: null };
const slashQuery = () => { const v = $c('cText').value; return /^\/[^\n]{0,40}$/.test(v) ? v.slice(1).trim().toLowerCase() : null; };
function closeSlash() {
  Slash.open = false; Slash.moved = false; Slash.kind = 'prompt'; Slash.at = null; $c('cSlash').hidden = true;
  const uc = document.getElementById('cUnsentCard');
  if (uc && uc.dataset.gen && uc.dataset.gen !== String(C.gen)) uc.remove();
}
// Claude Code's own commands for the / menu: your skills and commands, and the chat folder's own
// (/api/commands reads their descriptions). Only when the message goes to Claude itself; Claude Code runs
// "/name what you typed after it" when it arrives.
const Cmds = { cwd: null, listCwd: null, list: [], at: 0, loading: null };
const cmdsApply = () => C.provider === 'claude' && !C.watch && (C.target || 'main') === 'main';
const cmdsCwd = () => (C.info && C.info.cwd) || '';
function loadCommands() {
  const cwd = cmdsCwd();
  if (Cmds.loading && Cmds.cwd === cwd) return Cmds.loading;
  Cmds.cwd = cwd;
  const q = C.key ? `key=${encodeURIComponent(C.key)}` : C.sessionId ? `session=${encodeURIComponent(C.sessionId)}` : cwd ? `cwd=${encodeURIComponent(cwd)}` : '';
  const p = api(`/api/commands${q ? `?${q}` : ''}`).then(r => r.commands || []).catch(() => []).then(list => {
    if (Cmds.loading === p) { Cmds.list = list; Cmds.listCwd = cwd; Cmds.at = Date.now(); Cmds.loading = null; }
    return list;
  });
  Cmds.loading = p;
  return p;
}
// Fresh for this chat's folder (a skill added a minute ago shows up), without asking on every letter.
const cmdsFresh = () => Cmds.listCwd === cmdsCwd() && Date.now() - Cmds.at < 30000;
function renderSlash() {
  // "@" and a few letters: the project's files (unless it's @codex, @claude or @both).
  const men = mentionAt();
  if (men && $c('cText').value !== Slash.dismissed) return renderMention(men);
  if (Slash.kind === 'file') { Slash.kind = 'prompt'; Slash.at = null; Slash.sel = 0; }
  const q = slashQuery();
  if (q === null || C.watch || $c('cText').value === Slash.dismissed) return closeSlash();
  const cmdsOn = cmdsApply();
  if (cmdsOn && !cmdsFresh() && !Cmds.loading) loadCommands().then(() => { if (slashQuery() !== null && Slash.kind !== 'file' && cmdsApply()) renderSlash(); });
  const words = t => String(t || '').toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const cmds = cmdsOn && Cmds.listCwd === cmdsCwd()
    ? Cmds.list.filter(c => { const n = c.name.toLowerCase(); return !q || n.includes(q) || words(c.description).some(w => w.startsWith(q)); })
      .sort((a, b) => (q ? Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) : 0))
    : [];
  const prompts = S.prompts.filter(pr => !q || pr.id.startsWith(q) || words(pr.title).some(w => w.startsWith(q)) || pr.title.toLowerCase().startsWith(q));
  // The app's own, after Claude's: /mcp opens the chat's tools and sign-ins, /pr makes a pull request.
  const ownOk = !C.watch && (C.target || 'main') === 'main' && ['claude', 'codex', 'cursor'].includes(C.provider);
  const own = ownOk ? [
    ...(!q || 'mcp'.startsWith(q) || ['tools', 'sign', 'login', 'connect'].some(w => w.startsWith(q)) ? [{ name: 'mcp', description: 'This chat’s tools (MCP servers): sign in, connect again', kind: 'app' }] : []),
    ...(!q || 'pr'.startsWith(q) || ['pull', 'push', 'request'].some(w => w.startsWith(q)) ? [{ name: 'pr', hint: '[ticket, draft…]', description: 'Make a pull request of this chat’s work, the way the repo asks', kind: 'app' }] : []),
    ...(!q || 'cross-model-pr-review'.startsWith(q) || 'cross-review'.startsWith(q) || ['cross', 'review', 'opus', 'fable'].some(w => w.startsWith(q)) ? [{ name: 'cross-model-pr-review', hint: '[PR URL]', description: 'Claude reviews; Codex adjudicates and fixes, in one persistent review', kind: 'app' }] : []),
    ...(!q || 'work'.startsWith(q) ? [{ name: 'work', description: 'Your Linear issues and PR workspace', kind: 'app' }] : []),
    ...(!q || 'slack'.startsWith(q) || ['post', 'share', 'announce', 'tell'].some(w => w.startsWith(q)) ? [{ name: 'slack', hint: '[what to say]', description: 'A Slack post about this chat’s pull request: ask for a review or let people know', kind: 'app' }] : []),
  ] : [];
  cmds.push(...own.filter(o => (C.provider !== 'cursor' || o.name === 'mcp') && !cmds.some(c => c.name === o.name)));
  // Native coder slash commands across all live agents (Claude skills of the same name still take precedence).
  const coderList = !C.watch ? coderSlashItems(q) : [];
  cmds.push(...coderList.filter(o => !cmds.some(c => c.name === o.name)));
  Slash.items = [...cmds.map(c => ({ cmd: c })), ...prompts];
  if (!Slash.items.length) return closeSlash();
  Slash.sel = Math.min(Slash.sel, Slash.items.length - 1);
  Slash.open = true;
  const box = $c('cSlash'); box.hidden = false;
  const promptsHead = `Prompts${C.folder ? ` for ${esc(C.folder)}` : ''}`;
  const cmdRow = (c, i) => `<li role="option" data-si="${i}" aria-selected="${i === Slash.sel}" class="cs-cmd"><b>/${esc(c.name)}${c.hint ? ` <span class="cs-arg">${esc(c.hint)}</span>` : ''}${c.kind === 'skill' && typeof Skills === 'object' ? Skills.whoDots(c.name) : ''}</b>${c.scope === 'project' ? '<span class="tag">This folder</span>' : ''}<span class="cs-x">${esc(c.description || (c.kind === 'skill' ? 'A skill' : 'A command'))}</span></li>`;
  const promptRow = (pr, i) => `<li role="option" data-si="${i}" aria-selected="${i === Slash.sel}"><b>${esc(pr.title)}</b>${pr.provider === 'codex' && C.provider !== 'codex' ? '<span class="tag codex">Codex</span>' : ''}<span class="cs-x">${esc(fillPrompt(pr.text, C.folder))}</span></li>`;
  box.innerHTML = `<p class="cs-h">${cmds.length ? 'Commands' : promptsHead}</p><ul>${cmds.map(cmdRow).join('')}${cmds.length && prompts.length ? `<li class="cs-sep" role="presentation">${promptsHead}</li>` : ''}${prompts.map((pr, j) => promptRow(pr, cmds.length + j)).join('')}</ul>
      <p class="cs-f">${Slash.moved ? '<kbd class="kbd">Enter</kbd> or <kbd class="kbd">Tab</kbd> inserts it' : '<kbd class="kbd">Tab</kbd> inserts · <kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> choose · <kbd class="kbd">Enter</kbd> sends what you typed'}${cmds.some(c => c.kind === 'skill') && typeof Skills === 'object' ? '<button type="button" class="cs-skills" data-cs-skills>Manage skills</button>' : ''}</p>`;
  box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function pickSlash(i) {
  if (Slash.kind === 'file') { const f = Slash.items[i], at = Slash.at; closeSlash(); if (f && at) { if (typeof f === 'string') insertMention(f, at); else insertChatRef(f, at); } return; }
  const it = Slash.items[i]; closeSlash();
  if (it && it.cmd && it.cmd.kind === 'app') { $c('cText').value = ''; grow(); return it.cmd.name === 'cross-model-pr-review' ? openCrossReview() : it.cmd.name === 'work' ? go('work') : it.cmd.name === 'slack' ? slackFromChat() : it.cmd.name === 'pr' ? makePrFromChat('main') : openChatMcp('main'); }
  if (it && it.cmd && it.cmd.kind === 'coder') { $c('cText').value = ''; grow(); syncShellMode(); return runCoderSlash(it.cmd.name, ''); }
  if (it && it.cmd) return placeText(`/${it.cmd.name} `, true);
  if (it) insertPrompt(it, true);
}

/* ---------- ! instant shell mode, native coder slash commands & editable follow-up queue ---------- */
function isShellMode() {
  if (window.REMOTE || C.watch || C.provider === 'openclaw') return false;
  const ta = $c('cText');
  return !!(ta && /^!/.test(ta.value));
}
function syncShellMode() {
  const on = isShellMode();
  const box = $c('cCompose') && $c('cCompose').querySelector('.c-box');
  const bar = $c('cShellBar');
  const btn = $c('cSend');
  if (box) box.classList.toggle('shell-mode', on);
  if (bar) bar.hidden = !on;
  if (btn) {
    if (on) {
      btn.classList.add('shell-go');
      btn.classList.remove('queue');
      btn.setAttribute('aria-label', 'Run in Terminal');
      const ct = btn.querySelector('.ct'); if (ct) ct.textContent = 'Run';
      btn.title = 'Run command in Terminal (no tokens used)';
    } else if (btn.classList.contains('shell-go')) {
      btn.classList.remove('shell-go');
      if (typeof syncSend === 'function') syncSend();
    }
  }
  return on;
}
function exitShellMode() {
  const ta = $c('cText'); if (!ta) return;
  if (/^!/.test(ta.value)) ta.value = ta.value.replace(/^! ?/, '');
  syncShellMode(); grow(); saveDraft(); ta.focus();
}
function coderSlashItems(q) {
  const all = [
    ...(!window.REMOTE ? [{ name: 'terminal', hint: '[command]', words: ['shell', 'term', 'bash', 'ps', 'powershell', 'run'], description: 'Open the docked terminal beside this chat, or run a command', kind: 'coder' }] : []),
    ...(!window.REMOTE ? [{ name: 'worktree', hint: '[branch name]', words: ['git', 'branch', 'isolated', 'isolate'], description: 'Start a fresh chat in an isolated git worktree', kind: 'coder' }] : []),
    { name: 'diff', words: ['changes', 'git', 'patch'], description: 'Review working-tree git diff or this chat’s edits', kind: 'coder' },
    { name: 'compact', words: ['summarize', 'shrink', 'context'], description: 'Summarize this conversation to free up context room', kind: 'coder' },
    { name: 'clear', words: ['fresh', 'reset', 'new'], description: 'Start a fresh chat in this same project folder', kind: 'coder' },
    { name: 'cost', words: ['usage', 'tokens', 'context', 'stats'], description: 'Show current model, context room, and session stats', kind: 'coder' },
    { name: 'copy', words: ['markdown', 'reply', 'clipboard'], description: 'Copy the latest reply as Markdown', kind: 'coder' },
  ];
  return all.filter(it => !q || it.name.startsWith(q) || it.words.some(w => w.startsWith(q)));
}
async function openCoderDiff() {
  if (window.GitWorkUI && typeof window.GitWorkUI.openDiff === 'function') return window.GitWorkUI.openDiff();
  return viewAllChanges();
}
function showChatCost() {
  const prov = PROV_NAME[C.provider] || 'Chat';
  const model = C.model || (C.mi.main && modelLabel(C.mi.main)) || '';
  const ctx = typeof ctxLine === 'function' ? ctxLine('main') : '';
  const acct = C.info && C.info.accountId && typeof usageLine === 'function' ? usageLine(C.info.accountId, { short: true }) : '';
  const msgs = $c('cFeed').querySelectorAll('.umsg, .turn').length;
  const parts = [prov, model && model !== prov ? model : '', ctx ? `Context: ${ctx}` : '', acct, msgs ? `${msgs} message${msgs === 1 ? '' : 's'}` : 'New chat'].filter(Boolean);
  toast(parts.join(' · '), 6500);
}
function copyLatestReply() {
  const turns = [...$c('cFeed').querySelectorAll('.turn')];
  for (let i = turns.length - 1; i >= 0; i--) {
    const text = turnMarkdown(turns[i]);
    if (text && text.trim()) return copyText(text, 'Copied the latest reply as Markdown.');
  }
  toast('No reply to copy yet.', 2500);
  return undefined;
}
function clearToFreshChat() {
  const cwd = C.info && C.info.cwd;
  if (!cwd) { toast('No project folder to start a fresh chat in.', 3000); return undefined; }
  return openChatView({ cwd, mode: 'new', provider: C.provider, separate: true });
}
async function runCoderSlash(name, arg) {
  switch (name) {
    case 'terminal':
      if (window.REMOTE) { toast('Terminal is only available on the PC.', 3000); return undefined; }
      if (!window.TermUI) return undefined;
      return arg ? TermUI.run(arg, { cwd: C.info && C.info.cwd }) : TermUI.open({ cwd: C.info && C.info.cwd });
    case 'worktree':
      if (window.REMOTE) { toast('Git worktrees can only be created on the PC.', 3500); return undefined; }
      if (!window.GitWorkUI) return undefined;
      return arg ? GitWorkUI.startWorktreeChat({ cwd: C.info && C.info.cwd, name: arg }) : GitWorkUI.promptNewWorktree(C.info && C.info.cwd);
    case 'diff': return openCoderDiff();
    case 'compact':
      if (C.state === 'ended') { toast('This chat has stopped. Click “Start again” first.', 3000); return undefined; }
      return compactNow('main');
    case 'clear': return clearToFreshChat();
    case 'cost': showChatCost(); return undefined;
    case 'copy': return copyLatestReply();
    default: return undefined;
  }
}

const QueuedByChat = new Map();
let queueSeq = 0;
function chatQueue(key = C.key) { return (key && QueuedByChat.get(key)) || []; }
function renderQueueBar() {
  const bar = $c('cQueueBar'); if (!bar) return;
  const items = !C.watch && C.key ? chatQueue(C.key) : [];
  bar.hidden = !items.length;
  if (!items.length) { bar.innerHTML = ''; return; }
  bar.innerHTML = items.map((it, idx) => {
    const snip = String(it.text || '').trim().replace(/\s+/g, ' ');
    const imgNote = it.images && it.images.length ? ` (${it.images.length} image${it.images.length === 1 ? '' : 's'})` : '';
    const preview = (snip ? snip.slice(0, 120) : 'Attached images') + (snip.length > 120 ? '…' : '') + (snip ? imgNote : '');
    const lbl = items.length > 1 ? `Queued ${idx + 1}/${items.length}` : 'Queued';
    return `<div class="cq-item" data-qid="${esc(it.id)}">
      <span class="cq-dot" aria-hidden="true"></span>
      <span class="cq-label">${esc(lbl)}</span>
      <span class="cq-text" title="${esc(it.text || '')}">${esc(preview)}</span>
      <span class="cq-acts">
        <button type="button" class="cq-btn" data-q-edit="${esc(it.id)}" title="Pull back into the message box to edit">Edit</button>
        <button type="button" class="cq-btn prime" data-q-now="${esc(it.id)}" title="Send to the agent right now">Send now</button>
        <button type="button" class="cq-btn icon" data-q-drop="${esc(it.id)}" aria-label="Remove queued message" title="Cancel queued message">✕</button>
      </span>
    </div>`;
  }).join('');
}
function enqueueFollowUp(key, item) {
  const list = QueuedByChat.get(key) || [];
  list.push(item);
  QueuedByChat.set(key, list);
  renderQueueBar();
}
function editQueuedItem(id) {
  if (!C.key) return;
  const list = QueuedByChat.get(C.key); if (!list) return;
  const i = list.findIndex(x => x.id === id); if (i < 0) return;
  const [it] = list.splice(i, 1);
  if (!list.length) QueuedByChat.delete(C.key);
  renderQueueBar();
  const ta = $c('cText');
  if (it.text) placeText(it.text, !(ta && ta.value.trim()));
  if (it.images && it.images.length) {
    C.attachments.push(...it.images.map(a => ({ mediaType: a.mediaType, data: a.data })));
    renderAttachments();
  }
  syncShellMode();
  saveDraft();
  if (ta) ta.focus();
}
function dropQueuedItem(id) {
  if (!C.key) return;
  const list = QueuedByChat.get(C.key); if (!list) return;
  const next = list.filter(x => x.id !== id);
  if (next.length) QueuedByChat.set(C.key, next); else QueuedByChat.delete(C.key);
  renderQueueBar();
}
async function dispatchQueuedItem(key, id, { force = false } = {}) {
  const list = QueuedByChat.get(key); if (!list || !list.length) return;
  const idx = id ? list.findIndex(x => x.id === id) : 0;
  if (idx < 0) return;
  if (C.key === key && C.state === 'ended' && list[idx].target !== 'comp') {
    toast('This chat has stopped. Click “Start again” first.', 3000);
    return;
  }
  const [it] = list.splice(idx, 1);
  if (!list.length) QueuedByChat.delete(key);
  if (C.key === key) renderQueueBar();
  const to = it.target === 'main' ? {}
    : it.target === 'both' ? { to: 'group', kinds: it.group, how: it.how || 'turns', account: S.acct }
    : it.target === 'plan' ? { to: 'plan', by: it.group && it.group[0], kind: it.group && it.group[1], account: S.acct }
    : { to: 'partner', account: S.acct, kind: it.mate };
  try {
    speedMark('reply');
    const r = await api('/api/chat/send', { key, text: it.text, images: it.images || [], ...(it.refs && it.refs.length ? { refs: it.refs } : {}), ...to });
    if (C.key !== key) return;
    if (it.group) for (const k of it.group) { if (k !== C.provider) ensureCompanion(k).catch(() => {}); }
    else if (it.target !== 'main' && !(C.comp && !C.comp.ended && (!r || !r.key || C.comp.key === r.key))) ensureCompanion().catch(() => {});
  } catch (err) {
    // Restore at front so a failed dispatch never drops the user's queued follow-up.
    const back = QueuedByChat.get(key) || [];
    back.unshift(it);
    QueuedByChat.set(key, back);
    if (C.key === key) renderQueueBar();
    toast(`Couldn’t send queued message: ${err.message}`, 6000);
  }
}
function flushChatQueue(key = C.key) {
  if (!key || C.key !== key || C.watch || C._drainingQueue) return;
  // Never auto-fire queued follow-ups right after the user stopped/interrupted the agent.
  if (Date.now() - (C.interruptedAt || 0) < 4000) return;
  const list = QueuedByChat.get(key);
  if (!list || !list.length) return;
  const next = list[0];
  const needMain = next.target === 'main' || (next.group && next.group.includes(C.provider));
  const needComp = next.target === 'comp' || (next.group && next.group.some(k => k !== C.provider));
  if (needMain && C.state !== 'ready') return;
  if (needComp && C.comp && !C.comp.ended && (C.comp.state === 'busy' || C.comp.state === 'waiting')) return;
  C._drainingQueue = true;
  setTimeout(() => {
    dispatchQueuedItem(key, next.id).finally(() => { if (C.key === key) C._drainingQueue = false; else C._drainingQueue = false; });
  }, 40);
}

/* ---------- @ mentions: a project's files ---------- */
const Mention = { cwd: null, files: null, loading: null };
// The "@word" being typed at the cursor, if any.
function mentionAt() {
  const ta = $c('cText');
  if (C.watch || ta.selectionStart !== ta.selectionEnd) return null;
  const before = ta.value.slice(0, ta.selectionStart);
  const m = before.match(/(^|[\s(“"'[])@([^\s@"]{0,80})$/);
  if (!m || /^(codex|claude|gemini|cursor|both|all)$/i.test(m[2])) return null;
  return { q: m[2], start: before.length - m[2].length - 1, end: before.length };
}
function mentionFiles() {
  const cwd = C.info && C.info.cwd;
  if (!cwd) return Promise.resolve([]);
  if (Mention.cwd !== cwd) { Mention.cwd = cwd; Mention.files = null; Mention.loading = null; }
  if (Mention.files) return Promise.resolve(Mention.files);
  if (!Mention.loading) {
    const q = C.key ? `key=${encodeURIComponent(C.key)}` : C.sessionId ? `session=${encodeURIComponent(C.sessionId)}` : `cwd=${encodeURIComponent(cwd)}`;
    Mention.loading = api(`/api/files/list?${q}`).then(r => (Mention.files = r.files || [])).catch(() => (Mention.files = []));
  }
  return Mention.loading;
}
// Every typed letter in order; a file's name beats its folders, the start of a name beats the middle,
// and then the shorter name (the closer match) comes first.
function rankFiles(files, q) {
  const ql = q.toLowerCase().replace(/\\/g, '/');
  const scored = [];
  for (const f of files) {
    const fl = f.toLowerCase(), name = fl.slice(fl.lastIndexOf('/') + 1);
    let score;
    if (!ql) score = fl.split('/').length;
    else if (name.startsWith(ql)) score = 0;
    else if (name.includes(ql)) score = 1;
    else if (fl.includes(ql)) score = 2;
    else { let i = 0; for (const ch of fl) if (ch === ql[i]) i++; if (i < ql.length) continue; score = 3; }
    scored.push([score, name.length, f.length, f]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).slice(0, 8).map(x => x[3]);
}
async function renderMention(men) {
  const files = await mentionFiles();
  const now = mentionAt();
  if (!now || now.q !== men.q || now.start !== men.start) return undefined;   // typed on meanwhile
  const items = [...rankFiles(files, men.q).slice(0, men.q ? 6 : 5), ...rankChats(men.q)];
  if (!items.length) return closeSlash();
  if (Slash.kind !== 'file' || Slash.at?.start !== men.start) Slash.sel = 0;
  Object.assign(Slash, { kind: 'file', items, at: men, open: true, sel: Math.min(Slash.sel, items.length - 1) });
  const box = $c('cSlash'); box.hidden = false;
  const firstChat = items.findIndex(x => typeof x !== 'string');
  box.innerHTML = `<p class="cs-h">${firstChat === 0 ? 'Your other chats' : `Files in ${esc(C.folder || 'this project')}`}</p><ul>${items.map((f, i) => typeof f !== 'string' ? `${i === firstChat && i ? '<li class="cs-sep" role="presentation">Your other chats</li>' : ''}<li role="option" data-si="${i}" aria-selected="${i === Slash.sel}" class="cs-chat"><b>${esc(f.title)}</b><span class="cs-x">${esc(f.folder || '')}${f.provider === 'codex' ? ' · Codex' : f.provider === 'gemini' ? ' · Gemini' : ''} · brings its latest messages in</span></li>` : `<li role="option" data-si="${i}" aria-selected="${i === Slash.sel}"><b>${esc(f.split('/').pop())}</b><span class="cs-x">${esc(f)}</span></li>`).join('')}</ul>
    <p class="cs-f"><kbd class="kbd">Tab</kbd> or <kbd class="kbd">Enter</kbd> puts it in · <kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> choose · <kbd class="kbd">Esc</kbd> closes</p>`;
  return undefined;
}
// Your other chats matching what's typed after "@" (by title or project), newest first.
function rankChats(q) {
  const ql = q.toLowerCase();
  const mine = String(C.sessionId || '').toLowerCase();
  return allSessions().filter(([x]) => x.id.toLowerCase() !== mine && (x.title || '').trim())
    .filter(([x, p]) => !ql || (x.title || '').toLowerCase().includes(ql) || (p.name || '').toLowerCase().startsWith(ql))
    .sort((a, b) => (b[0].updated || 0) - (a[0].updated || 0)).slice(0, ql ? 4 : 3)
    .map(([x, p]) => ({ chat: true, id: x.id, provider: x.provider || 'claude', title: x.title, folder: p.name }));
}
// "@chat[Title] ": that chat's latest messages go along with this message (the PC adds them).
function insertChatRef(c, at) {
  const ta = $c('cText');
  const label = c.title.replace(/[[\]\n]/g, ' ').trim().slice(0, 80);
  if (!C.chatRefs) C.chatRefs = new Map();
  C.chatRefs.set(label, { id: c.id, provider: c.provider });
  const text = `@chat[${label}] `;
  ta.value = ta.value.slice(0, at.start) + text + ta.value.slice(at.end);
  const pos = at.start + text.length;
  ta.focus(); ta.setSelectionRange(pos, pos);
  grow(); saveDraft();
}
// The chats a message brings in: each "@chat[…]" still in it that was picked from the list.
function chatRefsIn(text) {
  const out = [];
  for (const m of String(text).matchAll(/@chat\[([^\]\n]+)\]/g)) { const r = C.chatRefs && C.chatRefs.get(m[1]); if (r && !out.some(x => x.id === r.id)) out.push(r); }
  return out;
}
// Replaces "@wor" with "@path/to/file " (in quotes if the path has spaces).
function insertMention(f, at) {
  const ta = $c('cText');
  const text = /\s/.test(f) ? `@"${f}" ` : `@${f} `;
  ta.value = ta.value.slice(0, at.start) + text + ta.value.slice(at.end);
  const pos = at.start + text.length;
  ta.focus(); ta.setSelectionRange(pos, pos);
  grow(); saveDraft();
}
// A new chat opens on its project: the banner, and your prompts one click away.
function welcome(cwd) {
  const p = cwd && S.projects.find(x => x.cwd === cwd);
  const w = cwd && S.worlds[cwd];
  const art = w && w.banner ? `<img src="${esc(imageSrc(w.banner, cwd))}" alt="" onerror="this.closest('.c-welcome')?.classList.remove('has-art'); this.parentElement.remove()">` : '';   // a banner that won't load leaves the plain welcome
  const chips = S.prompts.filter(pr => !['codex', 'gemini', 'cursor'].includes(pr.provider) || C.provider === pr.provider).slice(0, 8)
    .map(pr => `<button type="button" class="chip" data-c="chip" data-pid="${esc(pr.id)}">${esc(pr.title)}</button>`).join('');
  $c('cFeed').insertAdjacentHTML('beforeend', `<div class="c-welcome ${art ? 'has-art' : ''}">${art ? `<div class="cw-art">${art}</div>` : ''}
      <div class="cw-in"><p class="cw-k">A new ${PROV_NAME[C.provider] || 'Claude'} chat in</p><h2>${esc(p ? p.name : C.folder || 'this folder')}</h2>
      ${chips ? `<p class="cw-h">Start from a prompt, or just write. Type <kbd class="kbd">/</kbd> to search them.</p><div class="chips">${chips}</div>` : ''}</div></div>`);
}
// What you were typing stays with each chat, even if you switch away or close the window.
// A fresh Commander has its own draft even before the first message gives it a session ID.
const draftKey = () => (C.sessionId ? `draft:${C.sessionId}` : C.info?.commander && C.key ? `draft:commander:${C.key}` : C.info && C.info.cwd ? `draft:new:${C.provider}:${C.info.cwd}` : null);
let draftTimer = null, draftEdits = 0, draftStamp = null;
// Some assistants announce the permanent session ID while you type.
// Remember exactly which provisional draft this composer used.
let provisional = null;
const currentProvisional = () => provisional?.gen === C.gen ? provisional : null;
function retireProvisional(p) {
  if (!p) return;
  try {
    if (Number(localStorage.getItem(`${p.key}:at`)) === p.at && localStorage.getItem(p.key) === p.text) {
      localStorage.removeItem(p.key); localStorage.removeItem(`${p.key}:at`);
    }
  } catch { /* unavailable */ }
  if (p === provisional) provisional = null;
}
// The edit owns its timestamp. A delayed save or send response must never
// be newer than the next message someone started in another window.
const draftTime = () => draftStamp && draftStamp.gen === C.gen ? draftStamp.at : 0;
function rememberDraftTime(at) { draftStamp = { gen: C.gen, at }; }
function newerDraft(k, at) {
  try { return Number(localStorage.getItem(`${k}:at`)) > at; } catch { return false; }
}
function syncDraft(id, text, at = Date.now()) {
  if (!id) return;
  const revision = window.ChatDrafts?.changed(id, text, at);
  api('/api/draft', { id, text, at }).then(r => {
    if (r?.saved === false) return window.ChatDrafts?.rejected(id, revision);
    window.ChatDrafts?.acknowledged(id, text, at, revision);
  }).catch(() => {});
}
function writeDraft() {
    draftTimer = null;
    const k = draftKey(); if (!k) return;
    const v = $c('cText').value, at = draftTime() || Date.now();
    if (newerDraft(k, at)) return;
    try {
      if (v.trim()) { localStorage.setItem(k, v); localStorage.setItem(`${k}:at`, String(at)); }
      else { localStorage.removeItem(k); localStorage.removeItem(`${k}:at`); }
      if (C.sessionId) retireProvisional(currentProvisional());
      else provisional = v.trim() ? { gen: C.gen, key: k, text: v, at } : null;
    } catch { /* full or private */ }
    // The PC keeps it too, for your other devices.
    syncDraft(C.sessionId, v, at);
}
function saveDraft() {
  draftEdits++;
  rememberDraftTime(Math.max(Date.now(), draftTime() + 1));
  clearTimeout(draftTimer);
  draftTimer = setTimeout(writeDraft, 400);
}
function flushDraft() {
  if (draftTimer) { clearTimeout(draftTimer); writeDraft(); }
}
window.addEventListener('pagehide', flushDraft);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDraft(); });
function restoreDraft() {
  unparkAttachments();
  const k = draftKey(); if (!k || $c('cText').value) return;
  let mine = 0;
  try { const v = localStorage.getItem(k); if (v) { $c('cText').value = v; grow(); } mine = Number(localStorage.getItem(`${k}:at`)) || 0; } catch { /* none */ }
  rememberDraftTime(mine);
  provisional = !C.sessionId && $c('cText').value ? { gen: C.gen, key: k, text: $c('cText').value, at: mine } : null;
  // Written later on your other device (the phone, the PC): that one, if you haven't started typing here.
  const id = C.sessionId, gen = C.gen, edits = draftEdits, had = $c('cText').value;
  if (id) api(`/api/draft?id=${encodeURIComponent(id)}`).then(d => {
    if (gen !== C.gen || draftEdits !== edits || !d || !d.text || d.at <= mine || $c('cText').value !== had) return;
    if (newerDraft(k, d.at)) return;
    rememberDraftTime(d.at);
    const changed = d.text !== had;
    $c('cText').value = d.text; grow();
    try { localStorage.setItem(k, d.text); localStorage.setItem(`${k}:at`, String(d.at)); } catch { /* fine */ }
    window.ChatDrafts?.changed(id, d.text, d.at);
    window.ChatDrafts?.acknowledged(id, d.text, d.at);
    if (changed) toast('Picked up what you were writing on your other device.', 3500);
  }).catch(() => {});
}
function clearDraft(sentKey, sentText, sentAt = draftTime() || Date.now()) {
  draftEdits++;
  clearTimeout(draftTimer); draftTimer = null;
  const k = draftKey(); syncDraft(C.sessionId, '', sentAt);
  try {
    const forget = key => {
      if (newerDraft(key, sentAt)) return;
      localStorage.removeItem(key); localStorage.removeItem(`${key}:at`);
    };
    if (k) forget(k);
    // The first send can assign an ID while the request is in flight.
    if (sentKey && sentKey !== k && localStorage.getItem(sentKey) === sentText) forget(sentKey);
  } catch { /* unavailable */ }
}

// The composer is shared across chats. A pending request belongs only to
// its own conversation, including when you switch away and back.
const pendingSends = new Set();
const sendKey = () => C.key || (C.watch?.sessionId && `watch:${C.watch.sessionId}`);
function syncSending() { $c('cSend').disabled = pendingSends.has(sendKey()); }
function beginSend() {
  const key = sendKey(), gen = C.gen;
  pendingSends.add(key); syncSending();
  return () => {
    pendingSends.delete(key);
    if (key !== sendKey()) return;
    syncSending();
    if (gen === C.gen && [document.body, $c('cSend')].includes(document.activeElement)) $c('cText').focus();
  };
}

async function sendMessage() {
  // The selected chat, live connection and draft must agree before even a keyboard shortcut can send.
  if (pendingSends.has(sendKey())) return; // Enter also runs when the button is disabled.
  if (C.switching || (!C.key && !(C.watch && C.provider === 'openclaw'))) return;
  // An OpenClaw session: the message becomes a follow-up turn in that session (through
  // the agent's own CLI; it carries on in OpenClaw). One at a time.
  if (C.provider === 'openclaw' && C.watch && C.watch.sessionId) {
    const text = $c('cText').value.trim();
    if (!text) return;
    $c('cText').value = ''; clearDraft();
    const sid = C.watch.sessionId, gen = C.gen, id = C.watch.sessionId;
    renderItem($c('cFeed'), { kind: 'user', text, at: new Date().toISOString(), images: [] }, true);
    toBottom();
    const finishSend = beginSend();
    setStatus('main', `Sending to ${PROV_NAME[C.provider]}…`);
    setState('busy'); $c('cStop').hidden = true;
    try {
      const r = await api('/api/openclaw/send', { id: sid, text });
      if (gen === C.gen && r.reply) { setStatus('main', ''); }
    } catch (err) {
      if (gen === C.gen) { toast(`OpenClaw couldn’t send that: ${err.message}`, 6000); }
    } finally {
      finishSend();
      if (gen === C.gen) {
        setState('watching'); setStatus('main', '');
        // Give the CLI turn a beat to reach the transcript, then reconcile the feed.
        setTimeout(() => { if (gen === C.gen && C.watch) refreshWatch(); }, 1800);
      }
    }
    return;
  }
  const typed = $c('cText').value;
  let text = typed;
  if (!text.trim() && !C.attachments.length && !(C.files || []).length) return;
  if (C.converting) { toast('Still preparing your pictures; send again in a moment.'); return; }
  const gen0 = C.gen, key0 = C.key, title0 = C.info && C.info.title, draft0 = draftKey(), id0 = C.sessionId, prov0 = C.provider, sentImgs = C.attachments.slice(), sentFiles = (C.files || []).filter(f => f.rel);
  const sentAt = draftTime() || Date.now(), provisional0 = currentProvisional();
  // Clears only what was sent, and only in the same chat: anything typed meanwhile stays.
  const clear = () => {
    retireProvisional(provisional0);
    if (C.key !== key0) {
      // You've moved to another chat since: what was sent mustn't come back as that chat's draft.
      try { if (draft0 && !newerDraft(draft0, sentAt) && localStorage.getItem(draft0) === typed) { localStorage.removeItem(draft0); localStorage.removeItem(`${draft0}:at`); syncDraft(id0, '', sentAt); } } catch { /* fine */ }
      const p = Parked.get(draft0);
      if (p) {
        for (const a of sentImgs) if (a.url) URL.revokeObjectURL(a.url);
        p.attachments = p.attachments.filter(a => !sentImgs.includes(a)); p.files = p.files.filter(f => !sentFiles.includes(f));
        if (!p.attachments.length && !p.files.length) Parked.delete(draft0);
      }
      return;
    }
    if ($c('cText').value === typed && draftTime() <= sentAt) { $c('cText').value = ''; clearDraft(draft0, typed, sentAt); }
    for (const a of sentImgs) if (a.url) URL.revokeObjectURL(a.url);
    C.attachments = C.attachments.filter(a => !sentImgs.includes(a));
    C.files = (C.files || []).filter(f => !sentFiles.includes(f));
    renderAttachments(); grow(); syncShellMode();
  };
  // ! <cmd>: run a local shell command directly in the docked Terminal (0 agent tokens).
  if (isShellMode() && !C.attachments.length && !(C.files || []).length) {
    const rawCmd = typed.slice(1).trim();
    if (!rawCmd) { toast('Type a command after ! to run it in Terminal (for example, !git status).', 3200); return; }
    if (!window.TermUI) return;
    const tab = await TermUI.run(rawCmd, { cwd: C.info && C.info.cwd });
    if (tab) clear();
    return;
  }
  const files = C.files || [];
  if (files.some(f => !f.rel && !f.error)) { toast('Still uploading. It sends once your files are attached; try again in a moment.'); return; }
  const ready = files.filter(f => f.rel);
  if (!text.trim() && !C.attachments.length && !ready.length) return;
  if (ready.length) text = `${text.replace(/\s+$/, '')}${text.trim() ? '\n\n' : ''}${ready.map(f => `Attached file: \`${f.rel}\` (${f.kind}, ${sizeText(f.size)})`).join('\n')}`;
  // /model and /effort switch without sending.
  const ownCmd = n => (C.provider === 'claude' || C.provider === 'codex' || (C.provider === 'cursor' && n === 'mcp')) && !(C.provider === 'claude' && Cmds.list.some(c => c.name === n));
  const coderCmd = n => !C.watch && !(C.provider === 'claude' && Cmds.list.some(c => c.name === n));
  if (/^\/mcp\s*$/i.test(text.trim()) && !C.attachments.length && ownCmd('mcp')) { clear(); await openChatMcp('main'); return; }
  if (/^\/work\s*$/i.test(text.trim()) && !C.attachments.length && ownCmd('work')) { clear(); go('work'); return; }
  const crossReview = text.trim().match(/^\/(?:cross-review|cross-model-pr-review)(?:\s+(\S+))?$/i);
  if (crossReview && !C.attachments.length && ownCmd(text.trim().split(/\s/)[0].slice(1).toLowerCase())) { clear(); openCrossReview({ url: crossReview[1] || '', cwd: C.info?.cwd }); return; }
  // "/slack" (and what it should say, if anything): a Slack post about this chat's pull request.
  const slack = text.trim().match(/^\/slack(?:\s+([\s\S]{1,600}))?$/i);
  if (slack && !C.attachments.length && ownCmd('slack')) { clear(); slackFromChat(slack[1] || ''); return; }
  // "/pr" (and what to add, if anything): this chat makes a pull request of its work.
  const pr = text.trim().match(/^\/pr(?:\s+([\s\S]{1,1500}))?$/i);
  if (pr && !C.attachments.length && ownCmd('pr') && C.state !== 'ended') { clear(); if (pr[1]) await api('/api/chat/make-pr', { key: C.key, note: pr[1] }); else await makePrFromChat('main'); return; }
  // Native coder slash commands: /terminal [cmd], /worktree [name], /diff, /compact, /clear, /cost, /copy.
  const termSlash = !window.REMOTE && text.trim().match(/^\/terminal(?:\s+([\s\S]{1,1000}))?$/i);
  if (termSlash && !C.attachments.length && coderCmd('terminal')) { const arg = (termSlash[1] || '').trim(); clear(); await runCoderSlash('terminal', arg); return; }
  const wtSlash = !window.REMOTE && text.trim().match(/^\/worktree(?:\s+([\s\S]{1,80}))?$/i);
  if (wtSlash && !C.attachments.length && coderCmd('worktree')) { const arg = (wtSlash[1] || '').trim(); clear(); await runCoderSlash('worktree', arg); return; }
  const coderM = text.trim().match(/^\/(diff|compact|clear|cost|copy)\s*$/i);
  if (coderM && !C.attachments.length && coderCmd(coderM[1].toLowerCase())) { clear(); await runCoderSlash(coderM[1].toLowerCase(), ''); return; }
  const sw = text.trim().match(/^\/(model|effort)\s+(.{1,160})$/i);
  if (sw && !C.attachments.length) { clear(); await quickSwitch(sw[1].toLowerCase(), sw[2].trim()); return; }
  // "@codex …", "@gemini …", "@claude …" sends just this message to that one; "@both" or "@all" to all of them.
  let target = duo() && (C.target === 'comp' || C.target === 'both' || C.target === 'plan') ? C.target : 'main';
  // "/btw …": a side question, beside the chat (ui/chat-aside.js).
  const btw = text.match(/^\s*\/btw\s+/i);
  if (btw && !C.attachments.length) { const q = text.slice(btw[0].length); clear(); await openAside(q); return; }
  // "/plan …": plan first (one drafts, the other checks, you pick who builds).
  const pl = duo() && text.match(/^\s*\/plan\s+/i);
  if (pl) { target = 'plan'; text = text.slice(pl[0].length); }
  const at = duo() && text.match(/^\s*@(codex|claude|gemini|cursor|both|all)\b[:,]?\s*/i);
  if (at) {
    const w = at[1].toLowerCase(), all = w === 'both' || w === 'all';
    // @ another of the assistants: it's the one you write to (it joins, if it isn't in yet).
    if (!all && w !== C.provider && kindReady(w)) focusMate(w);
    target = all ? 'both' : w === C.provider ? 'main' : 'comp'; text = text.slice(at[0].length);
  }
  // Together: the ones you picked, in order ("@all" is everyone, this once); plan first takes two.
  const mate0 = partnerProv();
  const group = target === 'both' ? (at ? togetherAll() : groupKinds()) : target === 'plan' ? groupKinds().slice(0, 2) : null;
  if ((group ? group.includes(prov0) : target !== 'comp') && C.state === 'ended') { toast('This chat has stopped. Click “Start again” first.'); return; }
  // Writing to one while the other is mid-reply: both would work at once, maybe on the same files.
  let after = false;
  if (duo() && target !== 'both' && target !== 'plan') {
    // Every other one in the chat that's mid-reply (with three, not only the one in view).
    const me = target === 'main' ? prov0 : mate0;
    const states = new Map([[prov0, C.state]]);
    for (const [k, c] of Object.entries(C.comps || {})) if (c && !c.ended) states.set(k, c.state);
    if (C.comp && !C.comp.ended && !states.has(mate0)) states.set(mate0, C.comp.state);
    const busy = [...states].filter(([k, st]) => k !== me && (st === 'busy' || st === 'waiting')).map(([k]) => k);
    if (busy.length) {
      const other = busy.map(k => PROV_NAME[k]).join(' and '), is = busy.length > 1 ? 'are' : 'is', to = PROV_NAME[me];
      const pick = await appChoice(`${other} ${is} still working.\n\nSend it to ${to} when ${busy.length > 1 ? 'they’re' : `${other} is`} done, so they don't edit the same files at once, or send it now and let ${busy.length > 1 ? 'them all' : 'both'} work?`,
        [{ v: 'after', label: `When ${other} ${is} done`, kind: 'prime' }, { v: 'now', label: 'Send now' }, { v: '', label: 'Cancel', kind: 'quiet' }]);
      if (!pick || C.switching || gen0 !== C.gen || key0 !== C.key) return;
      after = pick === 'after';
    }
  }
  const images = sentImgs;
  // If the chosen target is already working, hold this follow-up in the visible editable queue bar above the composer
  // so you can edit, cancel, or force-send it before the agent finishes its current reply.
  const targetBusy = !after && targetsNow().some(x => x.state === 'busy' || x.state === 'waiting');
  if (targetBusy && !C.watch && key0) {
    const refs = chatRefsIn(text);
    const lost = [...String(text).matchAll(/@chat\[([^\]\n]+)\]/g)].map(m => m[1]).filter(l => !(C.chatRefs && C.chatRefs.get(l)));
    if (lost.length) { toast(`“${lost[0]}” isn’t linked any more. Type @ and pick it again, so its messages come along.`, 6000); return; }
    const how = target === 'both' && !at && groupHow() === 'parallel' ? 'parallel' : 'turns';
    enqueueFollowUp(key0, {
      id: `q${++queueSeq}`,
      text,
      images: images.map(a => ({ mediaType: a.mediaType, data: a.data })),
      target,
      mate: mate0,
      group,
      how,
      refs,
      at: Date.now(),
    });
    clear();
    $c('cText').focus();
    return;
  }
  if (pendingSends.has(key0)) return; // Another send could start during a choice above.
  const finishSend = beginSend();
  try {
    // The app catches each one up on what it missed (lib/pairs.js); with Both they take turns.
    const refs = chatRefsIn(text);
    // "@chat[…]" that isn't linked (a draft from before a reload, say): it would go without that chat.
    const lost = [...String(text).matchAll(/@chat\[([^\]\n]+)\]/g)].map(m => m[1]).filter(l => !(C.chatRefs && C.chatRefs.get(l)));
    if (lost.length) { toast(`“${lost[0]}” isn’t linked any more. Type @ and pick it again, so its messages come along.`, 6000); return; }
    speedMark('reply');
    let r;
    // In turn, or (picked in Together) all at the same time.
    const how = target === 'both' && !at && groupHow() === 'parallel' ? 'parallel' : 'turns';
    const to = target === 'main' ? {} : target === 'both' ? { to: 'group', kinds: group, how, account: S.acct }
      : target === 'plan' ? { to: 'plan', by: group[0], kind: group[1], account: S.acct } : { to: 'partner', account: S.acct, kind: mate0 };
    C.sentGroup = group; C.sentHow = target === 'both' ? how : null;
    // A retry must send exactly the same request. Keep linked messages,
    // attachments and special delivery modes in the composer on failure.
    const clientMessageId = key0 && target === 'main' && !images.length && !refs.length && !ready.length && !after ? outboxId() : null;
    try { r = await api('/api/chat/send', { key: key0, text, images, ...(clientMessageId ? { clientMessageId } : {}), ...(refs.length ? { refs } : {}), ...to, ...(after ? { after: true } : {}) }); } catch (err) {
      // No connection (the phone left the Wi-Fi): a plain message waits here and goes when it's back.
      if (!err.offline || !clientMessageId) throw err;
      await outboxAdd({ key: key0, sessionId: id0, title: title0, text, clientMessageId, draftAt: sentAt });
      clear();
      return;
    }
    clear();
    if (C.key !== key0) return;   // you've moved to another chat: its partners are its own
    // Follow the partner's replies here (it may only just have started).
    if (group) for (const k of group) { if (k !== C.provider) ensureCompanion(k).catch(() => {}); }
    else if (target !== 'main' && !(C.comp && !C.comp.ended && (!r || !r.key || C.comp.key === r.key))) ensureCompanion().catch(() => {});
  } finally { finishSend(); }
}
function modeOptions(list) {
  const sel = $c('cMode');
  sel.innerHTML = list.map(m => `<option value="${esc(m.value)}">${esc(m.label)}</option>`).join('');
  const what = `What ${PROV_NAME[C.provider] || 'it'} may do without asking`;   // Claude, or Codex in a Codex chat
  sel.title = what; const l = $c('cModeL'); if (l) l.textContent = what;
}
function setMode(m) {
  const sel = $c('cMode');
  if (!sel.querySelector(`option[value="${CSS.escape(m)}"]`)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(m)}">${esc(MODE_LABELS[m] || m)}</option>`);
  sel.value = m;
  if (C.info) C.info.permissionMode = m;
  renderLedgerSoon();
}
