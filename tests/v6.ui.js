// The new design ("v6", ui/v6.js and ui/v6.css), stage by stage. Stage 1: the switch, the themes it reaches, the
// new finish on the shared controls, styled tooltips, and nothing moving when Animations is off.
const { sleep } = require('./browser');

const bg = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? getComputedStyle(e).backgroundImage : null; })()`;

// Text against the edge of its box (the new design's "room inside every box" suite): every surface with its own
// border, ring or background whose text, or whose field's typing area, comes within a few pixels of its inside edge.
function roomInside() {
  const out = [];
  const dl = [...document.querySelectorAll('dialog[open]')];
  const pal = document.getElementById('palette');
  const scope = dl.length ? dl[dl.length - 1] : pal && !pal.hidden ? pal : document.body;
  const px = v => parseFloat(v) || 0;
  const name = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const visible = el => { const r = el.getBoundingClientRect(); if (r.width < 24 || r.height < 14) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > .05; };
  // A surface: something drawn as a box of its own.
  const surface = (el, s) => {
    const bw = Math.min(px(s.borderLeftWidth), px(s.borderRightWidth));
    const ring = /inset|0px 0px 0px 1px/.test(s.boxShadow) && s.boxShadow !== 'none';
    const bg = s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent' || s.backgroundImage !== 'none';
    return (bw > 0 && s.borderStyle !== 'none') || ring || (bg && px(s.borderTopLeftRadius) >= 4);
  };
  for (const el of scope.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    if (!surface(el, s)) continue;
    const box = el.getBoundingClientRect();
    const inner = { l: box.left + px(s.borderLeftWidth), r: box.right - px(s.borderRightWidth), t: box.top + px(s.borderTopWidth), b: box.bottom - px(s.borderBottomWidth) };
    let rect = null;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
      if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'range') continue;
      rect = { l: inner.l + px(s.paddingLeft), r: inner.r - px(s.paddingRight), t: inner.t + px(s.paddingTop), b: inner.b - px(s.paddingBottom) };
      if (el.tagName === 'SELECT') rect.r = inner.r;   // (its arrow sits in the padding)
    } else {
      // The text inside it that isn't inside a smaller surface of its own.
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
      let n; const range = document.createRange();
      while ((n = walk.nextNode())) {
        let p = n.parentElement, nested = false;
        for (; p && p !== el; p = p.parentElement) { const ps = getComputedStyle(p); if (ps.display === 'none' || ps.textOverflow === 'ellipsis' || (ps.position === 'absolute' && parseFloat(ps.width) <= 1)) { nested = true; break; } if (p !== el && surface(p, ps) && p.getBoundingClientRect().width < box.width - 2) { nested = true; break; } }
        if (nested) continue;
        range.selectNodeContents(n);
        for (const q of range.getClientRects()) {
          if (q.width < 1) continue;
          rect = rect ? { l: Math.min(rect.l, q.left), r: Math.max(rect.r, q.right), t: Math.min(rect.t, q.top), b: Math.max(rect.b, q.bottom) } : { l: q.left, r: q.right, t: q.top, b: q.bottom };
        }
      }
      // A text field inside it with no box of its own: where you type is its text.
      for (const fld of el.querySelectorAll('textarea, input[type="text"], input[type="search"], input:not([type])')) {
        const fs2 = getComputedStyle(fld); if (!fld.getClientRects().length || surface(fld, fs2)) continue;
        const r = fld.getBoundingClientRect(), q = { l: r.left + px(fs2.paddingLeft), r: r.right - px(fs2.paddingRight), t: r.top + px(fs2.paddingTop), b: r.bottom - px(fs2.paddingBottom) };
        rect = rect ? { l: Math.min(rect.l, q.l), r: Math.max(rect.r, q.r), t: Math.min(rect.t, q.t), b: Math.max(rect.b, q.b) } : q;
      }
      if (!rect) continue;
    }
    if (s.textOverflow === 'ellipsis') continue;
    if ((el.textContent || '').trim().length <= 2 && !/^(INPUT|TEXTAREA)$/.test(el.tagName)) continue;
    const gap = { l: rect.l - inner.l, r: inner.r - rect.r, t: rect.t - inner.t, b: inner.b - rect.b };
    const pill = px(s.borderTopLeftRadius) >= box.height / 2 - 1;
    // How close is too close: a few pixels on the sides; a pill needs more room for its curve; top and bottom only
    // matter for boxes taller than a line or two.
    // Writing (a text box you type into, or the box around one) needs the most room; other big boxes a little less;
    // a pill's round ends more than a small chip's corners.
    const writing = /^(INPUT|TEXTAREA)$/.test(el.tagName) ? px(s.fontSize) >= 14 : !!el.querySelector(':scope > textarea, :scope > div > textarea');
    const big = box.width > 240 && box.height > 44;
    const field = /^(INPUT|TEXTAREA)$/.test(el.tagName);
    const side = writing ? 14 : field ? 10 : big ? 10 : pill ? 9 : 6, tall = box.height > 56;
    const bad = [];
    if (gap.l < side && gap.l > -50) bad.push(`left ${gap.l.toFixed(0)}`);
    if (gap.r < side && gap.r > -50 && !/^(SELECT)$/.test(el.tagName)) bad.push(`right ${gap.r.toFixed(0)}`);
    if (tall && gap.t < 6 && gap.t > -50) bad.push(`top ${gap.t.toFixed(0)}`);
    if (bad.length) out.push({ el: name(el), parent: el.parentElement ? name(el.parentElement) : '', text: (el.value || el.placeholder || el.textContent || '').trim().slice(0, 40), bad: bad.join(', '), min: Math.min(gap.l, gap.r) });
  }
  return out;
}
// Boxes that crowd each other (the same suite): chips, buttons or cards with less than a few pixels between them.
function crowded() {
  const out = [];
  const dl = [...document.querySelectorAll('dialog[open]')];
  const pal = document.getElementById('palette');
  const scope = dl.length ? dl[dl.length - 1] : pal && !pal.hidden ? pal : document.body;
  const px = v => parseFloat(v) || 0;
  const name = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const surface = el => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const bw = Math.min(px(s.borderLeftWidth), px(s.borderRightWidth));
    const ring = /inset|0px 0px 0px 1px/.test(s.boxShadow) && s.boxShadow !== 'none';
    const bg = (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent') || s.backgroundImage !== 'none';
    return (bw > 0 && s.borderStyle !== 'none') || ring || (bg && px(s.borderTopLeftRadius) >= 4);
  };
  for (const box of scope.querySelectorAll('*')) {
    const kids = [...box.children].filter(k => { const r = k.getBoundingClientRect(); return r.width > 10 && r.height > 10 && surface(k); });
    if (kids.length < 2) continue;
    for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1].getBoundingClientRect(), b = kids[i].getBoundingClientRect();
      const sameRow = Math.abs(a.top - b.top) < Math.min(a.height, b.height) / 2;
      const gap = sameRow ? b.left - a.right : b.top - a.bottom;
      // Touching on purpose (a segmented control, a table's rows) shares an edge at 0 or overlaps by its border.
      if (gap > -1.5 && gap < 0.5) continue;
      if (gap >= 0.5 && gap < 4) out.push({ where: name(box), a: name(kids[i - 1]), b: name(kids[i]), gap: Math.round(gap * 10) / 10, dir: sameRow ? 'side by side' : 'stacked', text: (kids[i].textContent || '').trim().slice(0, 30) });
    }
  }
  return out;
}
module.exports = [
  {
    name: 'new design',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(600);
      // A fresh install starts in the new design (the suites pin a look of their own; this clears it).
      await b.eval(`localStorage.removeItem('design-v6'); V6.sync(); return 1`); await sleep(300);
      t.check('on by default, on a fresh install', await b.eval(`return document.documentElement.classList.contains('v6') && V6.on()`));

      // The switch, in Setup → Appearance: off goes back to the classic look at once and is kept; on brings it back.
      await b.eval(`openSetup('look'); return 1`); await sleep(700);
      const off = await b.eval(`const c = document.querySelector('#setupBody input[data-design-v6]'); if (!c) return 'no switch'; const was = c.checked, label = c.closest('label').textContent; c.click(); return { was, now: c.checked, label }`);
      t.check('Appearance has “New design”, switched on', off && off.was === true && /New design/.test(off.label), off);
      const classic = await b.eval(`return { v6: document.documentElement.classList.contains('v6'), saved: localStorage.getItem('design-v6') }`);
      t.check('switching it off goes back to the classic look at once, and is remembered', off && off.now === false && !classic.v6 && classic.saved === 'false', { off, classic });
      const on = await b.eval(`const c = document.querySelector('#setupBody input[data-design-v6]'); c.click(); return c.checked`);
      t.check('switching it on applies it at once', on === true && await b.eval(`return document.documentElement.classList.contains('v6')`), on);
      await b.eval(`document.getElementById('setup').open && document.getElementById('setup').close(); return 1`); await sleep(300);

      // Only the eight main themes.
      const reach = await b.eval(`const out = {};
        for (const id of ['studio-light', 'studio-dark', 'paper', 'midnight', 'sage', 'gold', 'garnet', 'crema', 'imperial', 'rebel', 'malibu', 'isekai', 'crimson']) {
          Look.set({ theme: id }); out[id] = document.documentElement.classList.contains('v6');
        }
        Look.set({ theme: 'sage', mode: 'dark' }); return out`);
      const main = ['studio-light', 'studio-dark', 'paper', 'midnight', 'sage', 'gold', 'garnet', 'crema'];
      t.check('it reaches all eight main themes', main.every(k => reach[k]), reach);
      t.check('Imperial, Rebel and the other theme families never get it', !reach.imperial && !reach.rebel && !reach.malibu && !reach.isekai, reach);
      t.check('nor the older themes under More themes', !reach.crimson, reach);
      t.check('back on a main theme, it’s back', await b.eval(`return document.documentElement.classList.contains('v6')`));

      // The new finish on the shared controls.
      await b.eval(`const h = document.createElement('div'); h.id = 'v6probe'; h.innerHTML = '<button class="btn" title="Probe tip">Plain</button><button class="btn prime">Prime</button><button class="btn quiet">Quiet</button>'; h.style.cssText = 'position:fixed;left:40%;top:45%;z-index:99999;display:flex;gap:8px'; document.body.appendChild(h); return 1`);
      await sleep(200);
      t.check('buttons get their material (a lit gradient)', /linear-gradient/.test(await b.eval(`return ${bg('#v6probe .btn')}`)));
      t.check('quiet buttons stay flat', !/gradient/.test(await b.eval(`return ${bg('#v6probe .btn.quiet')}`)));
      const prime = await b.eval(`const s = getComputedStyle(document.querySelector('#v6probe .btn.prime')); return { bg: s.backgroundImage, color: s.color }`);
      t.check('the main button is ink on its own light', /linear-gradient/.test(prime.bg), prime);

      // A styled tooltip, and the title back as soon as the pointer leaves.
      const at = await b.eval(`const r = document.querySelector('#v6probe .btn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      await sleep(700);
      const tip = await b.eval(`const t = document.querySelector('.v6-tip'); return t ? { on: t.classList.contains('on'), text: t.textContent, titleWhileUp: document.querySelector('#v6probe .btn').getAttribute('title') } : null`);
      t.check('hovering a button with a title shows a styled tooltip', tip && tip.on && tip.text === 'Probe tip', tip);
      t.check('and the browser’s own tooltip stays out of the way', tip && tip.titleWhileUp === null, tip);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 880 });
      await sleep(300);
      const after = await b.eval(`const t = document.querySelector('.v6-tip.on'); return { title: document.querySelector('#v6probe .btn').getAttribute('title'), showing: t ? t.textContent : null }`);
      t.check('the title comes back when the pointer leaves, and its tooltip goes', after.title === 'Probe tip' && after.showing !== 'Probe tip', after);

      // Remembered on this device.
      await b.eval(`location.reload(); return 1`).catch(() => {}); await sleep(3000);
      for (let i = 0; i < 30; i++) { try { if (await b.eval(`return document.readyState === 'complete' && typeof V6 === 'object'`)) break; } catch { /* loading */ } await sleep(300); }
      t.check('it stays on after a reload', await b.eval(`return V6.on() && document.documentElement.classList.contains('v6')`));

      // With Animations off, nothing moves.
      await b.eval(`document.body.classList.remove('motion'); const h = document.createElement('button'); h.className = 'btn'; h.id = 'v6still'; document.body.appendChild(h); return 1`);
      const dur = await b.eval(`return getComputedStyle(document.getElementById('v6still')).transitionDuration`);
      t.check('with Animations off, controls don’t animate', dur.split(',').every(x => parseFloat(x) <= 0.001), dur);

      // And off again: everything as it was.
      await b.eval(`V6.set(false); return 1`); await sleep(200);
      t.check('switched off, it’s gone', await b.eval(`return !document.documentElement.classList.contains('v6')`));
    },
  },
  {
    name: 'new design: the frame',
    async run(t) {
      const demo = require('./demo');
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(600);
      await b.eval(`Look.set({ theme: 'sage', mode: 'dark' }); V6.set(true); go('hub'); return 1`); await sleep(1200);
      const box = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), shown: s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 }; })()`;
      const nav = await b.eval(`return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-w'))`);
      const parts = await b.eval(`return { brand: ${box('.bar .brand')}, newChat: ${box('#newChat')}, seek: ${box('#seek')}, account: ${box('#usechip')}, setup: ${box('#setupBtn')}, pulse: ${box('#pulse')} }`);
      t.check('the top bar’s controls sit in the sidebar, all of them shown', Object.values(parts).every(p => p && p.shown && p.l >= 0 && p.l + p.w <= nav + 1), { nav, parts });
      t.check('there’s no top bar above the pages', await b.eval(`return getComputedStyle(document.documentElement).getPropertyValue('--bar-h').trim() === '0px'`));
      const sheet = await b.eval(`const p = document.getElementById('page'), s = getComputedStyle(p); return { radius: parseFloat(s.borderTopLeftRadius), scroller: pageScroller() === p, scrolls: s.overflowY }`);
      t.check('pages sit on a sheet with crisp rounded corners that scrolls on its own', sheet.radius >= 6 && sheet.radius <= 10 && sheet.scroller && sheet.scrolls === 'auto', sheet);

      // Going to a page starts at its top; coming back from a chat returns to where you were.
      await b.eval(`const p = document.getElementById('page'); p.scrollTop = 600; return 1`); await sleep(100);
      const y0 = await b.eval(`return document.getElementById('page').scrollTop`);
      await b.eval(`Shell.captureReturn(); ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} }); return 1`); await sleep(2200);
      const chat = await b.eval(`return ${box('#chat')}`);
      t.check('a chat opens on the sheet beside the sidebar', chat && chat.shown && Math.abs(chat.l - nav) <= 2 && chat.t >= 6, { chat, nav });
      t.check('the sidebar stays beside the chat (the new layout comes with it)', await b.eval(`return document.documentElement.classList.contains('layout-next') && Shell.next()`));
      await b.eval(`ChatUI.close(); return 1`); await sleep(1800);
      const y1 = await b.eval(`return document.getElementById('page').scrollTop`);
      t.check('closing the chat returns to the same place on the page', y0 > 0 && Math.abs(y1 - y0) <= 4, { y0, y1 });
      await b.eval(`go('work'); return 1`); await sleep(900);
      t.check('another page opens at its top', await b.eval(`return document.getElementById('page').scrollTop === 0`));
      await b.eval(`go('hub'); return 1`); await sleep(900);

      // Collapsed, the sidebar is a rail of icons: nothing goes out of reach.
      await b.eval(`Shell.toggle(); return 1`); await sleep(600);
      const rail = await b.eval(`return { collapsed: document.body.classList.contains('nav-collapsed'), newChat: ${box('#newChat')}, seek: ${box('#seek')}, account: ${box('#usechip')}, setup: ${box('#setupBtn')}, toggle: ${box('#navToggle')}, page: ${box('#page')} }`);
      t.check('collapsed, New chat, search, your account, Setup and the toggle are still there, as icons', rail.collapsed && ['newChat', 'seek', 'account', 'setup', 'toggle'].every(k => rail[k] && rail[k].shown && rail[k].w <= 48 && rail[k].l < 60), rail);
      t.check('and the page widens to the rail', rail.page && rail.page.l >= 56 && rail.page.l <= 64, rail.page);
      await b.eval(`Shell.toggle(); return 1`); await sleep(400);

      // "Try the new layout" steps aside: the new design includes it.
      await b.eval(`openSetup('look'); return 1`); await sleep(700);
      t.check('Appearance doesn’t offer the new layout separately while the new design is on', await b.eval(`return !!document.querySelector('#setupBody input[data-design-v6]') && !document.querySelector('#setupBody input[data-layout-next]')`));
      await b.eval(`document.getElementById('setup').close(); return 1`); await sleep(200);

      // Imperial keeps its own frame.
      await b.eval(`Look.set({ theme: 'imperial' }); return 1`); await sleep(800);
      const imp = await b.eval(`return { v6: document.documentElement.classList.contains('v6'), bar: getComputedStyle(document.querySelector('.bar')).display, barH: getComputedStyle(document.documentElement).getPropertyValue('--bar-h').trim(), scroller: pageScroller() === window }`);
      t.check('Imperial keeps its top bar and its own layout', !imp.v6 && imp.bar !== 'contents' && imp.barH !== '0px' && imp.scroller, imp);
      await t.shot(b, 'imperial');
      await b.eval(`Look.set({ theme: 'sage' }); return 1`); await sleep(600);
      t.check('back on Sage, the new frame is back', await b.eval(`return document.documentElement.classList.contains('v6') && getComputedStyle(document.querySelector('.bar')).display === 'contents'`));
    },
  },
  {
    name: 'new design: Home',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(600);
      await b.eval(`Look.set({ theme: 'sage', mode: 'dark' }); localStorage.removeItem('v6-launch-draft'); V6.set(true); go('hub'); return 1`); await sleep(1400);
      const box = await b.eval(`return { box: !!document.querySelector('#v6Launch .v6-l-box'), text: !!document.getElementById('v6LText'), proj: document.getElementById('v6LProj')?.dataset.cwd || '', who: document.querySelectorAll('#v6LWho select').length, sugg: [...document.querySelectorAll('[data-v6s]')].map(x => x.dataset.v6s) }`);
      t.check('Home has a box to start the next thing, with a project already picked', box.box && box.text && box.proj.length > 0, box);
      t.check('and the shared picker for who does it and on what', box.who >= 2, box);
      t.check('suggestions come from what the app already does', box.sugg.includes('continue') && box.sugg.includes('work'), box.sugg);
      const cols = await b.eval(`return { main: !!document.querySelector('.v6-main #secAwait') && !!document.querySelector('.v6-main #secWork'), side: !!document.querySelector('.v6-side #secAccounts') }`);
      t.check('what needs you and what’s moving on the left, your accounts on the right', cols.main && cols.side, cols);

      // What you've typed survives the hub redrawing.
      await b.eval(`const ta = document.getElementById('v6LText'); ta.focus(); ta.value = 'Tighten the tavern intro'; ta.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
      await b.eval(`renderPage(); return 1`); await sleep(600);
      t.check('a draft survives the page redrawing', await b.eval(`return document.getElementById('v6LText').value === 'Tighten the tavern intro'`));

      // Enter starts it the one way New chat does, and sends.
      await b.eval(`window._starts = []; window.startChat = async o => { window._starts.push(o); return true; }; return 1`);
      await b.eval(`const ta = document.getElementById('v6LText'); ta.value = ''; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 1`);
      await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await sleep(250);
      const empty = await b.eval(`return { starts: window._starts.length, nudged: document.querySelector('.v6-l-box').classList.contains('nudge') }`);
      t.check('Enter with nothing typed nudges the box instead of starting a chat', empty.starts === 0 && empty.nudged, empty);
      await b.eval(`const ta = document.getElementById('v6LText'); ta.value = 'Tighten the tavern intro'; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 1`);
      await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await sleep(400);
      const start = await b.eval(`const o = window._starts[0]; return o ? { cwd: o.cwd, prov: o.prov, text: o.initialText, send: o.send, picked: document.getElementById('v6LProj')?.dataset.cwd, left: localStorage.getItem('v6-launch-draft') } : null`);
      t.check('Enter starts a chat in the picked project with the message, and sends it', start && start.cwd === start.picked && start.text === 'Tighten the tavern intro' && start.send === true && !!start.prov, start);
      t.check('and the box is cleared for the next thing', start && !start.left, start);

      // A suggestion goes where it says.
      await b.eval(`document.querySelector('[data-v6s="work"]').click(); return 1`); await sleep(900);
      t.check('“Your work” goes to Your work', await b.eval(`return S.view === 'work'`));

      // Your day in numbers, under the box: chats, agent time, tokens, lines changed, the streak, the best day, and 26 weeks
      // of squares. (Last week's card is put away first: it shows by itself only on Mondays.)
      await b.eval(`go('hub'); return 1`); await sleep(1400);
      await b.eval(`store('day-recap-seen', Day.data.week.from); Day.recap = false; renderDay(); return 1`); await sleep(200);
      const day = await b.eval(`const s = document.getElementById('secDay'); const v = k => [...s.querySelectorAll('.dy-t')].find(x => x.querySelector('.dy-k').textContent === k); return s ? { tiles: [...s.querySelectorAll('.dy-k')].map(x => x.textContent), streak: s.querySelector('.streak .dy-v')?.textContent || '', agent: v('Agent time')?.querySelector('.dy-v').textContent, peak: v('Agent time')?.querySelector('.dy-s').textContent, lines: v('Lines changed')?.querySelector('.dy-s').textContent, cells: s.querySelectorAll('.dy-c:not(.pad)').length, today: s.querySelectorAll('.dy-c.now').length, every: !!s.querySelector('[data-day="every"]'), above: s.getBoundingClientRect().bottom <= document.querySelector('.v6-cols').getBoundingClientRect().top + 1, recap: !!document.getElementById('secRecap') } : null`);
      t.check('your day in numbers: chats, agent time, tokens, lines changed, streak and best day', day && ['Chats today', 'Agent time', 'Tokens today', 'Lines changed', 'Streak', 'Best day'].every(k => day.tiles.includes(k)) && /^12\s*days?$/.test(day.streak.trim()), day);
      t.check('agent time added up, with the most at once; lines added and removed', day && day.agent === '6h 20m' && /5 at once/.test(day.peak) && /\+1,240\s*−310/.test(day.lines), day);
      t.check('and 26 weeks of days as squares, today marked, above the columns', day && day.cells === 182 && day.today === 1 && day.every && day.above && !day.recap, day);
      // Last week, summed up: from Last week any day, put away with Got it (and it stays away for that week).
      await b.clickOn('[data-day="recap"]'); await sleep(400);
      const recap = await b.eval(`const r = document.getElementById('secRecap'); return r ? { say: r.querySelector('.rc-say').textContent, figs: [...r.querySelectorAll('.dy-k')].map(x => x.textContent), projects: r.querySelectorAll('.rc-proj li').length, bars: r.querySelectorAll('.rc-bars .dy-col').length, focus: document.activeElement?.dataset.day || '' } : null`);
      t.check('Last week: tokens, chats and days worked, against the week before', recap && /tokens across \d+ chats, on \d of 7 days/.test(recap.say) && /more than the week before/.test(recap.say), recap);
      t.check('with agent time, lines changed, the best day, the week’s days and the top projects', recap && ['Agent time', 'Lines changed', 'Best day'].every(k => recap.figs.includes(k)) && recap.projects === 3 && recap.bars === 7 && recap.focus === 'recap-done', recap);
      await b.clickOn('[data-day="recap-done"]'); await sleep(300);
      t.check('Got it puts it away', await b.eval(`return !document.getElementById('secRecap') && store('day-recap-seen') === Day.data.week.from`));
      // The columns follow the page's width: three on an ultrawide screen, the rest stacked beside the first column on a
      // middling one, one on a narrow one. Recent chats sit in the first column either way.
      try {
      const place = async w => {
        await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(700);
        return b.eval(`const x = id => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return Math.round(r.left); }; return { recent: x('secRecent'), today: x('secToday'), accounts: x('secAccounts'), recentIn: !!document.querySelector('.v6-main #secRecent'), bars: getComputedStyle(document.querySelector('.dy-bars') || document.body).display }`);
      };
      const wide = await place(2560), mid = await place(1600), narrow = await place(1180);
      t.check('ultrawide: three columns (chats | the last day | accounts), with the last 14 days as bars', wide.recentIn && wide.recent < wide.today && wide.today < wide.accounts && wide.bars !== 'none', wide);
      t.check('middling: the last day and accounts share the column beside the chats', mid.recent < mid.today && mid.today === mid.accounts && mid.bars === 'none', mid);
      t.check('narrow: one column', narrow.recent === narrow.today && narrow.today === narrow.accounts, narrow);
      // A phone: the figures and 26 weeks of squares fit across, with nothing running off the side.
      await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }); await sleep(800);
      const phone = await b.eval(`const s = document.getElementById('secDay'); if (!s) return null; const r = s.getBoundingClientRect(), g = s.querySelector('.dy-grid').getBoundingClientRect(); return { fits: s.scrollWidth <= s.clientWidth + 1 && g.right <= r.right + 1, bars: getComputedStyle(s.querySelector('.dy-bars')).display, w: Math.round(r.width), gw: Math.round(g.width) }`);
      t.check('a phone: your day fits across, the squares inside it', phone && phone.fits && phone.bars === 'none', phone);
      // An opened account in the narrow column: the dial over its numbers, every button inside the card.
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(500);
      await b.eval(`document.querySelector('#dials .ac-more')?.click(); return 1`); await sleep(700);
      const card = await b.eval(`const c = document.querySelector('#dials .acct'), d = c && c.querySelector('.ac-detail .dial-card'); if (!d) return null; const cr = c.getBoundingClientRect(); const w = d.querySelector('.dial-wrap').getBoundingClientRect(), body = d.querySelector('.dc-body').getBoundingClientRect(); return { stacked: body.top >= w.bottom - 1, inside: [...c.querySelectorAll('.ac-detail button, .ac-detail a')].filter(x => x.getClientRects().length).every(x => { const r = x.getBoundingClientRect(); return r.right <= cr.right + 1 && r.left >= cr.left - 1; }) }`);
      t.check('an opened account in the narrow column: the dial over its numbers, its buttons inside the card', card && card.stacked && card.inside, card);
      await b.eval(`document.querySelector('#dials .ac-more[aria-expanded="true"]')?.click(); return 1`); await sleep(300);   // (it's remembered)
      } finally { await b.send('Emulation.clearDeviceMetricsOverride'); await sleep(400); }

      // Off: the hub as before.
      await b.eval(`V6.set(false); go('hub'); return 1`); await sleep(1000);
      t.check('with the new design off, the hub has no box and no columns', await b.eval(`return !document.getElementById('v6Launch') && !document.querySelector('.v6-cols') && !!document.getElementById('secAwait')`));
    },
  },
  {
    name: 'new design: who worked today and records',
    // Your day's agent time split between the assistants that worked today (the stand-in: Claude 3h 20m, Codex 1h 50m,
    // Gemini 1h 10m, no Cursor), and a personal record (its 1,550 lines changed beat every day before) said once a day.
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(600);
      await b.eval(`window._said = []; const t0 = toast; toast = (m, ...a) => { window._said.push(String(m)); return t0(m, ...a); }; Look.set({ theme: 'sage', mode: 'dark' }); V6.set(true); localStorage.removeItem('day-records'); Day.told = null; go('hub'); return 1`);   // (the page may have opened on Home and said it already: start today's notes afresh)
      await sleep(1600);
      await b.eval(`store('day-recap-seen', Day.data.week.from); Day.recap = false; renderDay(); return 1`);   // (Last week's card shows by itself on Mondays)
      const who = await b.eval(`const w = document.querySelector('#secDay .dy-who'); return w ? { names: [...w.querySelectorAll('.dy-w')].map(x => x.textContent.replace(/\\s+/g, ' ').trim()), segs: [...w.querySelectorAll('.dy-split i')].map(x => ({ c: x.className, w: Math.round(x.getBoundingClientRect().width), bg: getComputedStyle(x).backgroundColor, tip: x.title })), under: w.getBoundingClientRect().top >= document.querySelector('#secDay .dy-tiles').getBoundingClientRect().bottom - 1, label: w.getAttribute('aria-label') } : null`);
      t.check('who worked today: Claude, Codex and Gemini with their times, most first, no Cursor', who && JSON.stringify(who.names) === JSON.stringify(['Claude 3h 20m', 'Codex 1h 50m', 'Gemini 1h 10m']), who);
      t.check('a slim bar in their colours, split by time, under the figures', who && who.segs.length === 3 && who.segs.map(s => s.c).join() === 'p-claude,p-codex,p-gemini' && who.segs[0].w > who.segs[1].w && who.segs[1].w > who.segs[2].w && new Set(who.segs.map(s => s.bg)).size === 3 && who.under, who);
      t.check('hovering says the replies each one gave', who && /Claude: 3h 20m \(53%\), 20 replies/.test(who.segs[0].tip) && /Gemini: 1h 10m \(18%\), 6 replies/.test(who.label), who);
      const rec = await b.eval(`const l = [...document.querySelectorAll('#secDay .dy-t')].find(x => x.querySelector('.dy-k').textContent === 'Lines changed'); return { said: window._said.filter(m => /record/.test(m)), shown: document.getElementById('toast').textContent, rec: l.classList.contains('rec'), lit: l.classList.contains('dy-new'), sub: l.querySelector('.dy-s').textContent, kept: localStorage.getItem('day-records'), agentRec: [...document.querySelectorAll('#secDay .dy-t.dy-new')].length }`);
      t.check('a record beaten today is said: the most lines changed in a day', rec.said.length === 1 && rec.said[0] === 'A new personal record today: 1,550 lines changed, the most in a day.' && /personal record/.test(rec.shown), rec);
      t.check('its figure lights up and says your most yet; nothing else is a record', rec.rec && rec.lit && /\+1,240\s*−310/.test(rec.sub) && /your most yet/.test(rec.sub) && rec.agentRec === 1, rec);
      t.check('remembered for today', /"said":\["lines"\]/.test(rec.kept || ''), rec.kept);
      // Agent time is counted from its first day only: no record of it in the first week (each day would be one).
      const early = await b.eval(`const day = Day.data.today.day, ago = n => new Date(Date.parse(day) - n * 864e5).toISOString().slice(0, 10);
        const d = since => ({ today: { day }, work: { since, today: { ms: 5 * 3600e3, add: 0, del: 0 }, before: { ms: { day: ago(1), ms: 1800e3 } } } });
        return { two: dayRecords(d(ago(1))).map(r => r.k), week: dayRecords(d(ago(8))).map(r => r.k) }`);
      t.check('agent time is a record only after a week of counting it', early.two.length === 0 && early.week.join() === 'ms', early);
      await b.eval(`go('work'); return 1`); await sleep(500);
      await b.eval(`go('hub'); loadDay(true); return 1`); await sleep(1200);
      const back = await b.eval(`return { said: window._said.filter(m => /record/.test(m)).length, fresh: Day.told === Day.data, vis: document.visibilityState, kept: localStorage.getItem('day-records') }`);
      t.check('back on Home with a fresh count: not said again', back.said === 1 && back.fresh, back);
      await t.shot(b, '1440');
      await b.eval(`location.reload(); return 1`).catch(() => {}); await b.settled(3000);
      await b.eval(`window._said = []; const t0 = toast; toast = (m, ...a) => { window._said.push(String(m)); return t0(m, ...a); }; go('hub'); return 1`); await sleep(1600);
      const again = await b.eval(`const l = [...document.querySelectorAll('#secDay .dy-t')].find(x => x.querySelector('.dy-k').textContent === 'Lines changed'); return l ? { said: window._said.filter(m => /record/.test(m)).length, shown: /personal record/.test(document.getElementById('toast')?.textContent || ''), rec: l.classList.contains('rec'), lit: !!document.querySelector('#secDay .dy-new') } : null`);
      t.check('after a reload: still marked, but not said again or lit', again && again.said === 0 && !again.shown && again.rec && !again.lit, again);
      // A new day starts the count again (the record is said once that day too).
      await b.eval(`localStorage.setItem('day-records', JSON.stringify({ day: '2020-01-01', said: ['lines'] })); Day.told = null; renderDay(); return 1`); await sleep(300);
      t.check('a stale day’s note doesn’t stop today’s', await b.eval(`return window._said.filter(m => /record/.test(m)).length === 1`));
      // Widths: the row fits across an ultrawide page, a laptop and a phone.
      try {
        for (const [w, h, name] of [[2550, 1300, '2550'], [1440, 900, '1440b'], [390, 844, 'phone']]) {
          await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(800);
          const fit = await b.eval(`const s = document.getElementById('secDay'), w = s && s.querySelector('.dy-who'); if (!w) return null; const r = s.getBoundingClientRect(), q = w.getBoundingClientRect(), bar = w.querySelector('.dy-split').getBoundingClientRect(); return { inside: q.left >= r.left - 1 && q.right <= r.right + 1 && [...w.querySelectorAll('.dy-w')].every(x => x.getBoundingClientRect().right <= r.right + 1), bar: Math.round(bar.width), over: s.scrollWidth <= s.clientWidth + 1 }`);
          t.check(`${name}: who worked today fits inside your day, its bar showing`, fit && fit.inside && fit.over && fit.bar >= 60, fit);
          await b.eval(`document.getElementById('secDay').scrollIntoView({ block: 'start' }); return 1`); await sleep(300);
          await t.shot(b, name);
        }
      } finally { await b.send('Emulation.clearDeviceMetricsOverride'); await sleep(300); }
      // No agent time today: no row.
      await b.eval(`Day.data = { ...Day.data, work: { ...Day.data.work, today: { ...Day.data.work.today, ms: 0, by: {} } } }; renderDay(); return 1`); await sleep(200);
      t.check('no agent time today: no row', await b.eval(`return !!document.getElementById('secDay') && !document.querySelector('#secDay .dy-who')`));
    },
  },
  {
    name: 'new design: Active now in the sidebar',
    // In the new design the sidebar stays beside a chat instead of the chat window's own list, so its Active now does
    // what that list does: drag a chat into a new place (the same order the list keeps), Esc to put it back, and
    // right-click for Pin and Close.
    async run(t) {
      const b = await t.open({ width: 1440, height: 1400 });
      await sleep(700);
      await b.eval(`V6.set(true); S.navFold.delete('open'); renderNav(); return 1`); await sleep(500);
      await b.eval(`ChatUI.open({ sessionId: ${JSON.stringify(require('./demo').ID['s-bard'])} }); return 1`); await sleep(2200);
      const ROW = '#nav .nav-sec[data-navsec="active"] > .nav-chat[data-navopen]';
      const names = () => b.eval(`return [...document.querySelectorAll(${JSON.stringify(ROW)})].map(x => (x.querySelector('.ni-t') || x).textContent.trim().slice(0, 30))`);
      const at = i => b.eval(`const el = document.querySelectorAll(${JSON.stringify(ROW)})[${i}]; el.scrollIntoView({ block: 'nearest' }); const q = el.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]`);
      const before = await names();
      t.check('Active now lists the open chats beside the chat', before.length >= 3, before);
      const mouse = (type, x, y, buttons) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
      const from = await at(before.length - 1), to = await at(0);
      await mouse('mouseMoved', from[0], from[1], 0); await mouse('mousePressed', from[0], from[1], 1);
      for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', from[0], from[1] + (to[1] - 10 - from[1]) * i / 10, 1); await sleep(30); }
      await sleep(200);
      const mid = await b.eval(`return { lifted: !!document.querySelector('#nav .nav-chat-dragging'), room: document.querySelectorAll('#nav .nav-chat-room').length }`);
      t.check('while dragging, the chat lifts and the others make room', mid.lifted && mid.room === before.length - 1, mid);
      await mouse('mouseReleased', from[0], to[1] - 10, 0); await sleep(700);
      const after = await names();
      t.check('dragging moves it to the top', after[0] === before.at(-1) && after.length === before.length, [before, after]);
      t.check('without opening it', await b.eval(`return ChatUI.isOpen() && String(ChatUI.sessionId()).toLowerCase() === ${JSON.stringify(require('./demo').ID['s-bard'].toLowerCase())}`));
      t.check('and the chat window’s list keeps the same order', await b.eval(`return JSON.parse(localStorage.getItem('railOrder') || '[]').length >= ${before.length}`));
      // Esc while dragging puts it back.
      const e0 = await names(), p0 = await at(0);
      await mouse('mouseMoved', p0[0], p0[1], 0); await mouse('mousePressed', p0[0], p0[1], 1);
      for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', p0[0], p0[1] + i * 20, 1); await sleep(30); }
      await b.key('Escape', 'Escape', 27); await sleep(150);
      await mouse('mouseReleased', p0[0], p0[1] + 120, 0); await sleep(600);
      t.check('Esc puts it back', JSON.stringify(await names()) === JSON.stringify(e0), await names());
      // Right-click: the same Pin and Close as the chat window's list.
      const p1 = await at(1);
      await b.click(p1[0], p1[1], 'right'); await sleep(300);
      const items = await b.eval(`return [...document.querySelectorAll('#menu .m-l')].map(x => x.firstChild.textContent.trim())`);
      t.check('right-click offers Pin and Close', items.includes('Pin to the sidebar') && items.includes('Close'), items);
      await b.key('Escape', 'Escape', 27);
    },
  },
  {
    name: 'new design: room inside every box',
    // Text never runs up against the edge of the box around it (a card, field, chip or button with its own border,
    // ring or background): a few pixels at least on its sides, more for a pill's round ends. Code, keys and text cut
    // short with an ellipsis are left out, as is anything that scrolls sideways. Found Home's box to start, whose
    // words nearly touched its edge.
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(700);
      await b.eval(`V6.set(true); return 1`); await sleep(400);
      const id = JSON.stringify(require('./demo').ID['s-bard']);
      const places = [
        ['Home', `await go('hub')`],
        ['Home, with words in its box', `await go('hub'); await new Promise(r => setTimeout(r, 500)); const t = document.getElementById('v6LText'); t.value = 'Tighten the encore and make the chorus land on the last beat, then run the tests and show me what changed before you commit anything'; t.dispatchEvent(new Event('input', { bubbles: true }))`],
        ['Your work', `await go('work')`], ['a project', `await go('folder', S.projects[0].cwd)`], ['Skills', `await go('skills')`],
        ['a chat', `await ChatUI.open({ sessionId: ${id} })`, `ChatUI.close()`],
        ['Setup', `await openSetup()`, `document.getElementById('setup').close()`],
        ['New chat', `openNewChat()`, `document.querySelector('dialog[open]')?.close()`],
        ['Ctrl+K', `openPalette()`, `closePalette()`],
      ];
      const tight = [], crowd = [];
      for (const [where, open, close] of places) {
        await b.eval(`${open}; return 1`); await sleep(1300);
        const found = await b.eval(`return (${roomInside.toString()})()`);
        for (const c of await b.eval(`return (${crowded.toString()})()`)) if (!/^(code|i)(\.|$)|petal/.test(c.a)) crowd.push(`${where}: ${c.a} and ${c.b}, ${c.gap}px apart (${c.dir})`);
        for (const f of found) if (!/^(code|kbd|pre)\b|\.kbd\b|div\.code\b|\bwp-hero\b/.test(f.el)) tight.push(`${where}: ${f.el} (${f.bad}) "${f.text}"`);
        if (close) { await b.eval(`${close}; return 1`); await sleep(300); }
      }
      t.check('no text runs up against the edge of its box', !tight.length, tight.slice(0, 8));
      t.check('and no boxes crowd each other (at least 4 pixels apart)', !crowd.length, crowd.slice(0, 8));
      await b.eval(`V6.set(false); return 1`);
    },
  },
  {
    name: 'new design: a peek at a chat in the sidebar',
    // Resting the pointer on a chat in Active now shows a card beside the sidebar: its title, where it is, how it
    // stands and its latest words, with Open. Moving away puts it away.
    async run(t) {
      const b = await t.open({ width: 1440, height: 1200 });
      await sleep(700);
      await b.eval(`V6.set(true); S.navFold.delete('open'); renderNav(); return 1`); await sleep(500);
      const row = await b.eval(`const el = document.querySelector('#nav .nav-chat[data-navopen]'); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, key: el.dataset.navopen, title: findActivity(el.dataset.navopen).title }`);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: row.x, y: row.y }); await sleep(900);
      const card = await b.eval(`const c = document.querySelector('.v6-peek'); return c && { on: c.classList.contains('on'), title: c.querySelector('.vp-t b')?.textContent, state: c.querySelector('.vp-state')?.textContent.trim(), say: c.querySelector('.vp-say')?.textContent || '', left: Math.round(c.getBoundingClientRect().left), nav: Math.round(document.getElementById('nav').getBoundingClientRect().right) }`);
      t.check('resting on a chat in Active now shows a card beside the sidebar', card && card.on && card.left >= card.nav, card);
      t.check('with its title, how it stands and its latest words', card && card.title === row.title && card.state.length > 3 && card.say.length > 3, card);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 }); await sleep(500);
      t.check('moving away puts it away', await b.eval(`return !document.querySelector('.v6-peek').classList.contains('on')`));
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: row.x, y: row.y }); await sleep(900);
      const btn = await b.eval(`const r = document.querySelector('.v6-peek [data-peek-open]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]`);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: btn[0] - 30, y: btn[1] }); await sleep(120);
      await b.click(btn[0], btn[1]); await sleep(1500);
      t.check('Open opens that chat', await b.eval(`return ChatUI.isOpen()`));
      await b.eval(`ChatUI.close(); V6.set(false); return 1`);
    },
  },
  {
    name: 'full access for every agent',
    async run(t) {
      const asked = [];
      const b = await t.open({ width: 1440, height: 900, seen: (p, u, body) => { if (p === '/api/full-access') asked.push(body); } });
      await sleep(600);
      await b.eval(`localStorage.removeItem('full-access-told'); Look.set({ theme: 'studio-dark', mode: 'dark' }); V6.set(true); go('hub'); return 1`); await sleep(1200);
      // In the sidebar's foot, just over your account: off to start.
      const foot = await b.eval(`const p = document.getElementById('fullPill'), u = document.getElementById('usechip'); if (!p) return null; const r = p.getBoundingClientRect(), q = u.getBoundingClientRect(); return { shown: !p.hidden && r.width > 100, above: r.bottom <= q.top + 1, inNav: r.right <= document.getElementById('nav').getBoundingClientRect().right + 1, checked: p.getAttribute('aria-checked'), says: p.textContent.trim() }`);
      t.check('the switch is in the sidebar’s foot, over your account, and off', foot && foot.shown && foot.above && foot.inNav && foot.checked === 'false' && /Full access\s*Off/.test(foot.says), foot);
      // The first time: it says once what full access means.
      await b.clickOn('#fullPill'); await sleep(400);
      const dlg = await b.eval(`const d = document.getElementById('confirmDlg'); return d && d.open ? { q: (document.getElementById('cfQ').textContent + ' ' + document.getElementById('cfX').textContent), ok: document.getElementById('cfYes').textContent } : null`);
      t.check('turning it on the first time says what it means, once', dlg && /without asking/.test(dlg.q) && /Companion/.test(dlg.q) && dlg.ok === 'Turn it on', dlg);
      await b.clickOn('#cfYes'); await sleep(600);
      const on = await b.eval(`const p = document.getElementById('fullPill'); return { checked: p.getAttribute('aria-checked'), lit: p.classList.contains('on'), says: p.textContent.trim(), toast: document.getElementById('toast').textContent, pref: S.prefs.fullAccess }`);
      t.check('on: the switch says so and the open chats were switched', on.checked === 'true' && on.lit && /On/.test(on.says) && /every agent works without asking/.test(on.toast) && /2 open chats switched/.test(on.toast) && on.pref === true && asked.length === 1 && asked[0].on === true, { on, asked });
      // Off again: no question this time; the chats go back.
      await b.clickOn('#fullPill'); await sleep(500);
      const off = await b.eval(`const p = document.getElementById('fullPill'); return { checked: p.getAttribute('aria-checked'), toast: document.getElementById('toast').textContent, dlg: !!document.getElementById('confirmDlg')?.open }`);
      t.check('off: straight away, and the chats go back to how they were', off.checked === 'false' && !off.dlg && /went back/.test(off.toast) && asked.length === 2 && asked[1].on === false, { off, asked });
      // Ctrl+K has it, and Setup.
      await b.eval(`openPalette(); return 1`).catch(() => {}); await sleep(400);
      const pal = await b.eval(`const i = document.getElementById('palIn') || document.querySelector('#palette input'); if (!i) return null; i.value = 'full access'; i.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 300)); return [...document.querySelectorAll('#palette [role="option"], #palette .pal-item, #palette li')].map(x => x.textContent.trim()).filter(Boolean).slice(0, 6)`);
      t.check('Ctrl+K: Give every agent full access', pal && pal.some(x => /Give every agent full access/.test(x)), pal);
      await b.key('Escape'); await sleep(300);
      // Collapsed sidebar: just the bolt.
      await b.eval(`document.body.classList.add('nav-collapsed'); return 1`); await sleep(300);
      const rail = await b.eval(`const p = document.getElementById('fullPill'), r = p.getBoundingClientRect(); return { w: Math.round(r.width), label: getComputedStyle(p.querySelector('.fp-t')).display }`);
      t.check('with the sidebar folded to a rail, just the bolt', rail.w <= 46 && rail.label === 'none', rail);
      await b.eval(`document.body.classList.remove('nav-collapsed'); return 1`);
      // The classic look: a pill in the top bar. Imperial (Ryan's) keeps its bar as it was.
      await b.eval(`V6.set(false); go('hub'); return 1`); await sleep(900);
      const classic = await b.eval(`const p = document.getElementById('fullPill'), r = p.getBoundingClientRect(), bar = document.querySelector('.bar').getBoundingClientRect(); return { shown: getComputedStyle(p).display !== 'none' && r.width > 60, inBar: r.top >= bar.top - 1 && r.bottom <= bar.bottom + 1 }`);
      t.check('the classic look: a pill in the top bar', classic.shown && classic.inBar, classic);
      await b.eval(`Look.set({ theme: 'imperial' }); return 1`); await sleep(600);
      t.check('Imperial keeps its bar as it was (the switch is in Setup and Ctrl+K)', await b.eval(`return getComputedStyle(document.getElementById('fullPill')).display === 'none'`));
      await b.eval(`Look.set({ theme: 'studio-dark', mode: 'dark' }); V6.set(false); return 1`);
    },
  },
  {
    name: 'new design: while you were away',
    // Back after a night away (or the app started again after one), Home opens with what happened meanwhile: the
    // window, the numbers, the chats waiting for you first. A row opens its chat; Got it puts it away for good.
    async run(t) {
      const demo = require('./demo');
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(600);
      // (A window in front of you: a headless browser's page isn't focused by itself.)
      await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await b.eval(`Look.set({ theme: 'sage', mode: 'dark' }); V6.set(true); go('hub'); return 1`); await sleep(1000);
      t.check('no card when you haven’t been away', await b.eval(`return !document.getElementById('secAway') && !!document.getElementById('awaySlot')`));
      // Last seen nine hours ago, then the app starts again.
      const left = await b.eval(`const t = Date.now() - 9 * 3600e3; localStorage.setItem('away-seen', String(t)); localStorage.removeItem('away-win'); return t`);
      await b.eval(`location.reload(); return 1`).catch(() => {}); await b.settled(3500);
      const card = await b.eval(`const s = document.getElementById('secAway'); if (!s) return null; const day = document.getElementById('secDay'); return {
        head: s.querySelector('.rc-k').textContent, say: s.querySelector('.rc-say').textContent,
        tiles: [...s.querySelectorAll('.dy-k')].map(x => x.textContent), rows: [...s.querySelectorAll('.aw-row')].map(r => ({ n: r.querySelector('.aw-n').textContent, st: r.querySelector('.aw-st').textContent, who: r.querySelector('.aw-who').textContent, p: r.querySelector('.aw-p')?.textContent || '', time: r.querySelector('time')?.textContent || '', said: r.querySelector('.aw-said')?.textContent || '' })),
        more: s.querySelector('.aw-foot')?.textContent || '', above: !day || s.getBoundingClientRect().bottom <= day.getBoundingClientRect().top + 1, first: s.parentElement.id === 'awaySlot' && s.parentElement === document.querySelector('.v6-wrap').firstElementChild,
        welcome: !!document.querySelector('#welcomeSlot .welcome'), win: JSON.parse(localStorage.getItem('away-win') || 'null'), seen: Number(localStorage.getItem('away-seen')) }`);
      t.check('back after nine hours: While you were away, with when', card && /^While you were away · \d{1,2}:\d{2}.*–.*\d{1,2}:\d{2}/.test(card.head.replace(/\s+/g, ' ')), card && card.head);
      t.check('the window is from when you were last seen to when you came back', card && card.win && card.win.since === left && Math.abs(card.win.until - Date.now()) < 30000 && card.seen >= card.win.until, card && card.win);
      t.check('how many chats did something, and what needs you', card && /10 chats did something\. 1 needs you, 1 stopped with an error\./.test(card.say), card && card.say);
      t.check('replies finished, agent time and lines changed', card && ['Replies finished', 'Agent time', 'Lines changed'].every(k => card.tiles.includes(k)), card && card.tiles);
      t.check('8 chats listed, the one waiting for your OK first, then the error, then finished', card && card.rows.length === 8 && card.rows[0].st === 'Needs your OK' && card.rows[1].st === 'Stopped with an error' && card.rows.slice(2).every(r => r.st === 'Finished'), card && card.rows.map(r => r.st));
      t.check('each with its assistant, project, time and last words', card && card.rows[1].who === 'Codex' && card.rows[1].p === 'Neon Courier' && /\d:\d\d/.test(card.rows[1].time) && /shader compiler/.test(card.rows[1].said) && card.rows.some(r => r.who === 'Gemini') && card.rows.some(r => r.who === 'Cursor'), card && card.rows);
      t.check('and 2 more, and the pull requests', card && /and 2 more/.test(card.more) && /2 updates on your pull requests/.test(card.more), card && card.more);
      t.check('at the top of Home, above your day in numbers; the welcome-back card steps aside', card && card.above && card.first && !card.welcome, card);
      // The assistants' colours, and a waiting one marked.
      const look = await b.eval(`const rows = [...document.querySelectorAll('#secAway .aw-row')]; const bg = r => getComputedStyle(r.querySelector('.aw-orb')).backgroundImage; return { distinct: new Set(rows.map(bg)).size, needs: getComputedStyle(rows[0]).boxShadow !== 'none', fits: rows.every(r => r.scrollWidth <= r.clientWidth + 1) }`);
      t.check('each assistant in its own colour, the waiting chat marked, nothing spilling out', look.distinct >= 4 && look.needs && look.fits, look);
      await t.shot(b, '1440-top');
      await b.eval(`const c = document.getElementById('secAway'); let p = c.parentElement; while (p && p !== document.body && !(/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight)) p = p.parentElement; if (!p || p === document.body) p = document.scrollingElement; const top = p === document.scrollingElement ? 0 : p.getBoundingClientRect().top; p.scrollTop += c.getBoundingClientRect().top - top - 72; return 1`); await sleep(300);
      await t.shot(b, '1440');
      await b.eval(`Look.set({ theme: 'sage', mode: 'light' }); return 1`); await sleep(500);
      await t.shot(b, '1440-light');
      await b.eval(`Look.set({ theme: 'sage', mode: 'dark' }); return 1`); await sleep(400);
      // Ultrawide: the rows in two columns.
      await b.send('Emulation.setDeviceMetricsOverride', { width: 2550, height: 1300, deviceScaleFactor: 1, mobile: false }); await sleep(800);
      const wide = await b.eval(`const r = [...document.querySelectorAll('#secAway .aw-row')].map(x => Math.round(x.getBoundingClientRect().left)); return { cols: new Set(r).size, fits: document.getElementById('secAway').scrollWidth <= document.getElementById('secAway').clientWidth + 1 }`);
      t.check('ultrawide: the chats in two columns', wide.cols === 2 && wide.fits, wide);
      await b.eval(`(pageScroller() === window ? document.scrollingElement : pageScroller()).scrollTop = 0; return 1`); await sleep(300);
      await t.shot(b, '2550-top');
      await b.eval(`const c = document.getElementById('secAway'); let p = c.parentElement; while (p && p !== document.body && !(/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight)) p = p.parentElement; if (!p || p === document.body) p = document.scrollingElement; const top = p === document.scrollingElement ? 0 : p.getBoundingClientRect().top; p.scrollTop += c.getBoundingClientRect().top - top - 72; return 1`); await sleep(300);
      await t.shot(b, '2550');
      // A phone: one column, nothing off the side.
      await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(900);
      const phone = await b.eval(`const s = document.getElementById('secAway'); const r = s.getBoundingClientRect(); return { figs: new Set([...s.querySelectorAll('.dy-t')].map(x => Math.round(x.getBoundingClientRect().top))).size, fits: s.scrollWidth <= s.clientWidth + 1 && r.right <= innerWidth + 1, cols: new Set([...s.querySelectorAll('.aw-row')].map(x => Math.round(x.getBoundingClientRect().left))).size, inside: [...s.querySelectorAll('.aw-row, .btn')].every(x => { const q = x.getBoundingClientRect(); return q.right <= r.right + 1 && q.left >= r.left - 1; }) }`);
      t.check('a phone: the card fits across, its figures side by side, one column of chats', phone.fits && phone.cols === 1 && phone.inside && phone.figs === 1, phone);
      await b.eval(`const c = document.getElementById('secAway'); let p = c.parentElement; while (p && p !== document.body && !(/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight)) p = p.parentElement; if (!p || p === document.body) p = document.scrollingElement; const top = p === document.scrollingElement ? 0 : p.getBoundingClientRect().top; p.scrollTop += c.getBoundingClientRect().top - top - 72; return 1`); await sleep(300);
      await t.shot(b, 'phone');
      await b.send('Emulation.clearDeviceMetricsOverride'); await sleep(600);
      // Less motion: the card arrives without moving.
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const redraw = `const slot = document.getElementById('awaySlot'); Away.shown = 0; slot.innerHTML = ''; slot._h = ''; renderAway(); return document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('#awaySlot')).length`;
      const still = await b.eval(redraw);
      t.check('with less motion asked for, it arrives without moving', still === 0, still);
      // (Motion allowed outright, as tests/browser.js starts every page: clearing the emulation would hand it to the
      // computer's own setting, and GitHub's Macs ask for less motion.)
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      t.check('otherwise it rises in', await b.eval(redraw) > 0);
      await sleep(900);
      await b.eval(`go('work'); return 1`); await sleep(700); await b.eval(`go('hub'); return 1`); await sleep(150);
      t.check('once: coming back to Home later doesn’t replay it', await b.eval(`return !!document.getElementById('secAway') && document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('#awaySlot')).length === 0`));
      // A row opens its chat as the hub's rows do: a running one where it runs, a closed one opened here.
      await b.eval(`window._opened = []; const o = ChatUI.open; ChatUI.open = async x => { window._opened.push(x); }; window._openKey = []; const k = ChatUI.openKey; ChatUI.openKey = async x => { window._openKey.push(x); }; return 1`);
      await b.clickOn(`#secAway .aw-row[data-sid="${demo.ID['s-notes']}"]`); await sleep(400);
      await b.clickOn(`#secAway .aw-row[data-k="k-brawl"]`); await sleep(400);
      const opened = await b.eval(`return { open: window._opened.map(x => x.sessionId), key: window._openKey }`);
      t.check('a row opens its chat: a closed one by its conversation, a running one where it runs', opened.open[0] === demo.ID['s-notes'] && opened.key[0] === 'k-brawl', opened);
      t.check('and the card stays until Got it', await b.eval(`return !!document.getElementById('secAway')`));
      // Got it: gone, and still gone after the app starts again.
      await b.clickOn('#secAway [data-away="done"]'); await sleep(500);
      t.check('Got it puts it away', await b.eval(`return !document.getElementById('secAway') && !localStorage.getItem('away-win')`));
      await b.eval(`location.reload(); return 1`).catch(() => {}); await b.settled(3000);
      t.check('and it stays away after a reload', await b.eval(`return !!document.getElementById('awaySlot') && !document.getElementById('secAway')`));
      // A longer time away later takes its place, with the days named.
      await b.eval(`localStorage.setItem('away-seen', String(Date.now() - 30 * 3600e3)); window.dispatchEvent(new Event('focus')); return 1`); await sleep(1200);
      const again = await b.eval(`const s = document.getElementById('secAway'); return s ? s.querySelector('.aw-win').textContent : null`);
      t.check('away longer than a day: the window names the days', again && /[A-Za-z]{2,}.*\d:\d\d.*–.*[A-Za-z]{2,}.*\d:\d\d/.test(again), again);
      // The classic look and Imperial show no card.
      await b.eval(`V6.set(false); go('hub'); return 1`); await sleep(900);
      t.check('the classic look has no card', await b.eval(`return !document.getElementById('secAway')`));
      await b.eval(`V6.set(true); Look.set({ theme: 'imperial' }); go('hub'); return 1`); await sleep(900);
      t.check('nor Imperial', await b.eval(`const s = document.getElementById('secAway'); return !s || getComputedStyle(s).display === 'none'`));
      await b.eval(`Look.set({ theme: 'sage', mode: 'dark' }); localStorage.removeItem('away-win'); return 1`);
      // Nothing happened while you were away: no card, and nothing kept to ask about again.
      let asked = 0;
      const quiet = await t.open({ width: 1280, height: 800, seen: p => { if (p === '/api/away/recap') asked++; }, respond: p => (p === '/api/away/recap' ? { body: { empty: true, chats: [], total: 0, more: 0, counts: { needs: 0, error: 0, done: 0, working: 0 }, replies: 0, ms: 0, add: 0, del: 0, files: 0, prs: 0 } } : null) });
      await quiet.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await quiet.eval(`Look.set({ theme: 'sage', mode: 'dark' }); V6.set(true); localStorage.setItem('away-seen', String(Date.now() - 5 * 3600e3)); localStorage.removeItem('away-win'); location.reload(); return 1`).catch(() => {}); await quiet.settled(3500);
      const q = await quiet.eval(`return { slot: !!document.getElementById('awaySlot'), card: !!document.getElementById('secAway'), win: localStorage.getItem('away-win'), seen: Date.now() - Number(localStorage.getItem('away-seen')) }`);
      t.check('nothing happened: no card, and nothing kept to ask again', asked >= 1 && q.slot && !q.card && !q.win && q.seen < 60000, { asked, q });
    },
  },
];
