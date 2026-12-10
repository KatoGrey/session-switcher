'use strict';
/* Pictures in the chat. Each reply shows its pictures where you can see them, under the reply (not
   folded away inside its steps): the ones it looked at, the ones it made or changed (a screenshot it
   took, a sprite it drew), and the ones it mentions by path. One picture shows large; several make a
   grid. Clicking any picture in the chat opens the viewer: step through every picture in the chat,
   zoom in, open it, show it in its folder, copy it, or attach it to your next message. */

const PIC_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;
const PIC_HOW = { looked: 'Looked at', made: 'Made', changed: 'Changed', mentioned: '' };
const PIC_MAX = 6;   // shown in a reply's grid; the rest are a "+N" tile

// A reply's pictures: kept on the turn, drawn as one strip.
function picsOf(turn) {
  if (!turn._pics) turn._pics = { list: [], seen: new Set() };
  return turn._pics;
}
const picKey = p => String(p).replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
// im: { path } or { src } (a picture sent inline, as Claude's Read returns it); how: looked | made | changed | mentioned.
function addPic(turn, im, how, label) {
  if (!turn || !im || (!im.path && !im.src)) return;
  // A picture sent inline: known by its length and its end (two screenshots of one size differ there).
  const k = im.path ? picKey(im.path) : `${im.src.length}:${im.src.slice(-160)}`;
  const st = picsOf(turn);
  // The same file by another path ("art/x.png" and its full path) is the same picture.
  const same = x => x === k || x.endsWith(`/${k}`) || k.endsWith(`/${x}`);
  if (st.seen.has(k) || (im.path && [...st.seen].some(same))) {
    // Seen before as "mentioned": what it did with it says more.
    const was = st.list.find(x => same(x.k));
    if (was && was.how === 'mentioned' && how !== 'mentioned') { was.how = how; picStripSoon(turn); }
    return;
  }
  st.seen.add(k);
  st.list.push({ k, path: im.path || null, src: im.path ? imageUrl(im.path) : im.src, how, label: label || (im.path ? base(im.path) : '') });
  picStripSoon(turn);
}
// A picture shown in the reply already (one Codex drew, one written as ![…](…)) isn't repeated.
function picShown(turn, p) { if (turn && p) picsOf(turn).seen.add(picKey(p)); }

const pendingPicStrips = new Set();
let picStripFrame = 0;
function picStripSoon(turn) {
  pendingPicStrips.add(turn);
  if (picStripFrame) return;
  picStripFrame = requestAnimationFrame(() => {
    picStripFrame = 0;
    const turns = [...pendingPicStrips];
    pendingPicStrips.clear();
    // History and replay can add pictures to many replies at once. Keep the scroll position once for the batch.
    const draw = () => { for (const pending of turns) renderPicStrip(pending); };
    const feed = $c('cFeed');
    if (turns.some(pending => feed.contains(pending))) withStick(draw);
    else draw(); // Folded chapters still need their pictures, even though they’re out of the feed.
  });
}
function renderPicStrip(turn) {
  const st = picsOf(turn);
  let el = turn.querySelector(':scope > .pics');
  if (!st.list.length) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.className = 'pics'; turn.appendChild(el); }
  const n = st.list.length, shown = st.list.slice(0, n > PIC_MAX ? PIC_MAX - 1 : PIC_MAX);
  el.className = `pics n${Math.min(n, 4)}`;
  el.setAttribute('aria-label', `${n} picture${n === 1 ? '' : 's'} in this reply`);
  const tile = x => `<figure class="pic" data-how="${x.how}"><button type="button" class="pic-b" data-full="${esc(x.src)}" data-cap="${esc(x.label)}"${x.path ? ` data-path="${esc(x.path)}"` : ''} aria-label="Show ${esc(x.label || 'the picture')} larger"><img src="${esc(x.src)}" alt="${esc(x.label || 'A picture')}" loading="lazy" decoding="async" onerror="picGone(this)"></button><figcaption>${PIC_HOW[x.how] ? `<i>${PIC_HOW[x.how]}</i> ` : ''}${esc(x.label)}</figcaption></figure>`;
  const more = n > shown.length ? `<button type="button" class="pic-more" data-pic-more="${shown.length}">+${n - shown.length}<small>more</small></button>` : '';
  const made = st.list.filter(x => x.path && (x.how === 'made' || x.how === 'changed'));
  const review = made.length >= 2 && picProject() ? `<button type="button" class="linkish pics-board" data-pic-board="${esc(made[made.length - 1].path)}">Review these on the board</button>` : '';
  el.innerHTML = shown.map(tile).join('') + more + review;
}
// A picture that can't load (moved, or never there: a path in a sentence) leaves quietly.
function picGone(img) {
  const fig = img.closest('.pic'), turn = img.closest('.turn');
  if (!fig || !turn) return;
  const st = picsOf(turn), src = img.getAttribute('src');
  st.list = st.list.filter(x => x.src !== src);
  fig.remove();
  if (!st.list.length) turn.querySelector(':scope > .pics')?.remove();
  else picStripSoon(turn);
}

// From a reply's text: pictures it mentions by path (`shots/home.png`, art/hero.webp).
function picsFromText(turn, el) {
  for (const a of el.querySelectorAll('.flink[data-path]')) if (PIC_RE.test(a.dataset.path) && !/^https?:/i.test(a.dataset.path)) addPic(turn, { path: a.dataset.path }, 'mentioned');
  for (const im of el.querySelectorAll('.mdimg [data-path]')) picShown(turn, im.dataset.path);
}
// From a step: what it looked at (a picture it read, or a screenshot a tool returned).
function picsFromTool(turn, b, result) {
  const r = result || b.result; if (!r || !r.images || !r.images.length) return;
  const p = (b.meta && b.meta.path) || (b.name === 'Read' ? b.summary : null);
  r.images.forEach((im, i) => {
    if (im.path) addPic(turn, { path: im.path }, 'looked');
    else if (im.src && p && PIC_RE.test(p) && i === 0) addPic(turn, { path: p }, 'looked');
    else if (im.src) addPic(turn, { src: im.src }, 'looked', b.summary && !/\s/.test(b.summary) ? base(b.summary) : 'A screenshot');
  });
}
// From a reply's changes: pictures it made or changed.
function picsFromChanges(turn, ev) {
  // Their paths are from the top of the git repository, which may be above the project's folder.
  const top = ev.top ? String(ev.top).replace(/[\\/]+$/, '') : '';
  for (const f of ev.files || []) if (PIC_RE.test(f.path) && f.status !== 'deleted' && !f.meanwhile) addPic(turn, { path: top ? `${top}/${f.path}` : f.path }, f.status === 'added' ? 'made' : 'changed', base(f.path));
}

/* ---------- the viewer ---------- */
const Gallery = { list: [], i: 0, zoom: false, drag: null, touch: null };
// Every picture in the chat, in order (each once).
function galleryList() {
  const seen = new Set(), out = [];
  const add = x => { if (x.src && !seen.has(x.src)) { seen.add(x.src); out.push(x); } };
  // In order down the chat; a reply's strip counts all its pictures, the ones behind "+N" too.
  for (const el of $c('cFeed').querySelectorAll('[data-full], .pics')) {
    if (el.classList.contains('pics')) {
      const turn = el.closest('.turn');
      for (const x of (turn && turn._pics ? turn._pics.list : [])) add({ src: x.src, path: x.path, cap: x.label || '' });
      continue;
    }
    if (el.closest('.pics') || el.closest('.gone')) continue;
    const img = el.querySelector('img');
    add({ src: el.dataset.full, path: el.dataset.path || el.closest('.gen')?.querySelector('[data-file]')?.dataset.file || null, cap: el.dataset.cap || (img && img.alt !== 'Image' ? img.alt : '') || '' });
  }
  return out;
}
// list: the pictures to step through, when not the chat's (a file opened in the viewer, a picture
// you're about to send).
// review: going through a project's pictures to mark them (ui/board.js).
function openGallery(src, from, list = null, review = null) {
  Gallery.back = document.activeElement;   // focus goes back there when it closes
  Gallery.review = review;
  $c('cLight').setAttribute('aria-label', review ? 'Review pictures' : 'Pictures in this chat');
  Gallery.list = list || galleryList();
  let i = Gallery.list.findIndex(x => x.src === src);
  if (i < 0) { Gallery.list.unshift({ src, path: (from && from.dataset.path) || null, cap: (from && from.dataset.cap) || '' }); i = 0; }
  Gallery.i = i;
  const lb = $c('cLight');
  lb.hidden = false;
  document.body.classList.add('lightbox-open');
  galleryShow();
  lb.focus();
}
function galleryShow() {
  const lb = $c('cLight'), x = Gallery.list[Gallery.i]; if (!x) return;
  Gallery.zoom = false;
  lb.classList.remove('zoomed');
  const img = lb.querySelector('.lb-stage img');
  img.style.width = img.style.height = '';
  img.onload = () => { img.classList.remove('lb-wait'); galleryReadout(); };
  img.onerror = () => img.classList.remove('lb-wait');
  img.src = x.src; img.alt = x.cap || 'A picture from this chat';
  // Until it's here it's dimmed: what's showing is still the last one.
  img.classList.toggle('lb-wait', !img.complete);
  galleryReadout();
  const n = Gallery.list.length;
  lb.querySelector('.lb-cap').textContent = x.cap || (x.path ? base(x.path) : 'A picture from this chat');
  lb.querySelector('.lb-n').textContent = n > 1 ? `${Gallery.i + 1} of ${n}` : '';
  for (const b of lb.querySelectorAll('.lb-nav')) b.hidden = n < 2;
  for (const b of lb.querySelectorAll('[data-lb="open"], [data-lb="reveal"]')) b.hidden = !x.path || !!window.REMOTE && b.dataset.lb === 'reveal';
  lb.querySelector('[data-lb="attach"]').hidden = !!C.watch || !C.key || !!x.noAttach;
  lb.querySelector('[data-lb="board"]').hidden = !!Gallery.review || !x.path || !picProject();
  if (Gallery.review) Gallery.review.show(x);
}
function galleryStep(d) {
  if (Gallery.list.length < 2) return;
  Gallery.i = (Gallery.i + d + Gallery.list.length) % Gallery.list.length;
  galleryShow();
}
// How big it shows: fitted to the screen (never past its actual size), or zoomed to a scale of its
// own pixels (1 = actual size), to scroll or drag around. The wheel, a pinch, + and - zoom about
// the point under the pointer; 0 fits it again, 1 shows it at actual size.
const ZOOM_MAX = 8;
function galleryFit() {
  const stage = $c('cLight').querySelector('.lb-stage'), img = stage.querySelector('img');
  if (!img.naturalWidth) return 1;
  // Fitted, the stage keeps a margin around the picture (none while zoomed, so allow for it).
  if (!Gallery.zoom) { const cs = getComputedStyle(stage); Gallery.pad = { x: parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), y: parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) }; }
  const pad = Gallery.pad || { x: 128, y: 28 };
  return Math.min(1, (stage.clientWidth - pad.x) / img.naturalWidth, (stage.clientHeight - pad.y) / img.naturalHeight);
}
const galleryScale = () => (Gallery.zoom ? Gallery.scale : galleryFit());
function galleryScaleTo(s, at = null) {
  const lb = $c('cLight'), stage = lb.querySelector('.lb-stage'), img = stage.querySelector('img');
  if (!img.naturalWidth || (Gallery.two !== null && Gallery.two !== undefined)) return;   // two side by side stay fitted
  const fit = galleryFit();
  s = Math.min(ZOOM_MAX, Math.max(fit, s));
  const sr = stage.getBoundingClientRect(), r = img.getBoundingClientRect();
  const p = at || { x: sr.left + sr.width / 2, y: sr.top + sr.height / 2 };
  const fx = r.width ? Math.min(1, Math.max(0, (p.x - r.left) / r.width)) : 0.5, fy = r.height ? Math.min(1, Math.max(0, (p.y - r.top) / r.height)) : 0.5;
  if (s <= fit + 0.001) {
    Gallery.zoom = false; Gallery.scale = fit;
    lb.classList.remove('zoomed'); img.style.width = img.style.height = '';
  } else {
    Gallery.zoom = true; Gallery.scale = s;
    lb.classList.add('zoomed');
    img.style.width = `${Math.round(img.naturalWidth * s)}px`; img.style.height = `${Math.round(img.naturalHeight * s)}px`;
    // The point under the pointer stays where it was.
    const nr = img.getBoundingClientRect();
    stage.scrollLeft += nr.left + fx * nr.width - p.x;
    stage.scrollTop += nr.top + fy * nr.height - p.y;
  }
  galleryReadout();
}
function galleryReadout() {
  const lb = $c('cLight'), img = lb.querySelector('.lb-stage img'), z = lb.querySelector('.lb-z');
  z.textContent = img.naturalWidth ? `${Gallery.zoom ? '' : 'Fit · '}${Math.round(galleryScale() * 100)}%` : '';
  z.title = img.naturalWidth ? `${img.naturalWidth} × ${img.naturalHeight} pixels` : '';
  lb.querySelector('[data-lb="zoom"]').textContent = Gallery.zoom ? 'Fit to screen' : 'Actual size';
}
// Actual size (scroll or drag around it) or fitted to the screen.
function galleryZoom(on = !Gallery.zoom, at = null) {
  if (Gallery.two !== null && Gallery.two !== undefined) return;
  if (on && galleryFit() >= 1) { toast('That’s its actual size. Scroll or press + to zoom in further.', 2200); return; }
  galleryScaleTo(on ? 1 : 0, at);
}
// Saved as a file, through the Save dialog.
function gallerySave(x) {
  const a = document.createElement('a');
  const ext = (String(x.src).match(/^data:image\/(\w+)/) || [])[1];
  a.href = x.src;
  if (/^https?:\/\//i.test(String(x.src || '')) && !String(x.src).startsWith(location.origin)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  a.download = x.path ? base(x.path) : `${(x.cap || 'picture').replace(/[\\/:*?"<>|.]+/g, ' ').trim().slice(0, 60) || 'picture'}.${ext === 'jpeg' ? 'jpg' : ext || 'png'}`;
  document.body.appendChild(a); a.click(); a.remove();
}
function galleryClose() {
  const review = Gallery.review, last = Gallery.list[Gallery.i];
  $c('cLight').hidden = true;
  document.body.classList.remove('lightbox-open');
  if (review) { Gallery.review = null; review.closed(last && last.item); }
  Gallery.list = [];
  const back = Gallery.back; Gallery.back = null;
  if (back && back.isConnected) back.focus({ preventScroll: true });
}
function closeLightbox() { if ($c('cLight').hidden) return false; galleryClose(); return true; }
// The project of the chat you're looking at pictures in, if the app knows it as one.
const picProject = () => { const cwd = C.info && C.info.cwd; return cwd && S.projects.find(p => p.exists && p.cwd.toLowerCase() === cwd.toLowerCase()); };
// The project's picture board, on the folder this picture is in (a picture from anywhere else just opens the board).
function picToBoard(file) {
  const p = picProject(); if (!p) return undefined;
  const full = /^([a-z]:[\\/]|[\\/])/i.test(file) ? file : `${p.cwd}/${file}`;
  const fwd = full.replace(/\\/g, '/'), root = p.cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  const inside = fwd.toLowerCase().startsWith(`${root.toLowerCase()}/`);
  const dir = inside ? fwd.slice(root.length + 1).replace(/\/?[^/]*$/, '') || '.' : null;
  ChatUI.close();
  return openBoard(p.cwd, dir);
}
async function galleryAct(what) {
  const x = Gallery.list[Gallery.i]; if (!x) return;
  if (what === 'board' && x.path) { galleryClose(); return picToBoard(x.path); }
  if (what === 'open' && x.path) { galleryClose(); return x.cwd ? Viewer.open({ path: x.path, cwd: x.cwd }) : openFile(x.path); }
  if (what === 'reveal' && x.path) { const r = await api('/api/reveal', { path: x.path, ...(x.cwd ? { cwd: x.cwd } : { key: C.key, session: C.sessionId }) }); if (r.dryRun) toast(`Would run: ${r.script}`); return; }
  if (what === 'copy') return copyImage(x.src);
  if (what === 'save') return gallerySave(x);
  if (what === 'in' || what === 'out') return galleryScaleTo(galleryScale() * (what === 'in' ? 1.25 : 0.8));
  if (what === 'attach') {
    let blob;
    try { blob = await picBlob(x.src); } catch { toast('That picture couldn’t be read, so it can’t be attached.'); return; }
    if (!/^image\/(png|jpeg|gif|webp)$/.test(blob.type)) { toast('That picture’s format can’t be attached.'); return; }
    if (blob.size > 5 * 1024 * 1024) { toast('That picture is over 5 MB, so it can’t be attached. Mention its path instead.', 6000); return; }
    const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(blob); });
    C.attachments.push({ mediaType: blob.type, data: data.slice(data.indexOf(',') + 1) });
    renderAttachments();
    galleryClose();
    if (x.path) placeText(`(This is \`${x.path}\`.) `, false);
    toast('Attached to your next message.', 2000);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const lb = $c('cLight'); if (!lb) return;
  // Over everything, the top bar too (inside the chat it would sit under it).
  document.body.appendChild(lb);
  const stage = lb.querySelector('.lb-stage');
  lb.addEventListener('click', e => {
    const b = e.target.closest('[data-lb]');
    if (b) { e.stopPropagation(); const w = b.dataset.lb; if (w === 'prev') return galleryStep(-1); if (w === 'next') return galleryStep(1); if (w === 'close') return galleryClose(); if (w === 'zoom') return galleryZoom(); return wrap(galleryAct)(w); }
    if (e.target.tagName === 'IMG') { if (Gallery.dragged) { Gallery.dragged = false; return undefined; } return galleryZoom(undefined, { x: e.clientX, y: e.clientY }); }
    // Anywhere else (the dark around it) closes it.
    if (!e.target.closest('.lb-bar')) galleryClose();
    return undefined;
  });
  lb.addEventListener('keydown', e => {
    if (Gallery.review && e.target.closest('input')) return;
    if (Gallery.review && Gallery.review.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'ArrowLeft') { galleryStep(-1); e.preventDefault(); } else if (e.key === 'ArrowRight') { galleryStep(1); e.preventDefault(); }
    else if (e.key === '+' || e.key === '=') galleryScaleTo(galleryScale() * 1.25); else if (e.key === '-') galleryScaleTo(galleryScale() * 0.8);
    else if (e.key === '0') galleryScaleTo(0); else if (e.key === '1') galleryZoom(true);
    else if ((e.ctrlKey || e.metaKey) && /^[cs]$/i.test(e.key) && !String(getSelection())) { e.preventDefault(); wrap(galleryAct)(e.key.toLowerCase() === 'c' ? 'copy' : 'save'); }
  });
  // The wheel (or a touchpad's pinch) zooms about the pointer.
  stage.addEventListener('wheel', e => {
    if (!Gallery.list.length) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    galleryScaleTo(galleryScale() * Math.exp(-Math.max(-300, Math.min(300, dy)) * (e.ctrlKey ? 0.01 : 0.0018)), { x: e.clientX, y: e.clientY });
  }, { passive: false });
  window.addEventListener('resize', () => { if (!lb.hidden) { if (Gallery.zoom && Gallery.scale <= galleryFit()) galleryScaleTo(0); galleryReadout(); } });
  // Two fingers on a phone: pinch to zoom about the middle of them.
  const mid = ts => ({ x: (ts[0].clientX + ts[1].clientX) / 2, y: (ts[0].clientY + ts[1].clientY) / 2 });
  const gap = ts => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
  stage.addEventListener('touchstart', e => { if (e.touches.length === 2) { Gallery.pinch = { d: gap(e.touches), s: galleryScale() }; Gallery.touch = null; } }, { passive: true });
  stage.addEventListener('touchmove', e => {
    const p = Gallery.pinch; if (!p || e.touches.length !== 2) return;
    e.preventDefault();
    galleryScaleTo(p.s * gap(e.touches) / p.d, mid(e.touches));
  }, { passive: false });
  stage.addEventListener('touchend', e => { if (e.touches.length < 2 && Gallery.pinch) { Gallery.pinch = null; Gallery.dragged = true; setTimeout(() => { Gallery.dragged = false; }, 350); } }, { passive: true });
  // Zoomed in: drag to look around.
  stage.addEventListener('pointerdown', e => { if (!Gallery.zoom || e.pointerType === 'touch') return; Gallery.drag = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop, moved: 0 }; stage.setPointerCapture(e.pointerId); });
  stage.addEventListener('pointermove', e => { const d = Gallery.drag; if (!d) return; d.moved = Math.max(d.moved, Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y)); stage.scrollLeft = d.l - (e.clientX - d.x); stage.scrollTop = d.t - (e.clientY - d.y); });
  stage.addEventListener('pointerup', () => { if (Gallery.drag && Gallery.drag.moved > 4) Gallery.dragged = true; Gallery.drag = null; });
  // On a phone: swipe to the next one; a double tap zooms.
  stage.addEventListener('touchstart', e => { if (e.touches.length === 1) Gallery.touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }; }, { passive: true });
  stage.addEventListener('touchend', e => {
    const s = Gallery.touch; Gallery.touch = null; if (!s || Gallery.zoom) return;
    const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - s.t < 600) { galleryStep(dx < 0 ? 1 : -1); Gallery.dragged = true; setTimeout(() => { Gallery.dragged = false; }, 350); }
  }, { passive: true });
  // The "+N more" tile opens the viewer at the first one not shown.
  $c('cFeed').addEventListener('click', e => {
    const rb = e.target.closest('[data-pic-board]'); if (rb) { picToBoard(rb.dataset.picBoard); return; }
    const m = e.target.closest('[data-pic-more]'); if (!m) return;
    const turn = m.closest('.turn'), x = picsOf(turn).list[Number(m.dataset.picMore)];
    if (x) openGallery(x.src);
  });
});
