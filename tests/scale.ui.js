'use strict';
const { sleep } = require('./browser');
const { ID } = require('./demo');

// A CSS zoom setting can take a column down to phone width without triggering
// the phone's media queries. Check actual button and input bounds in that case.
module.exports = [{
  name: 'scaled dialogs',
  async run(t) {
    const b = await t.open({ state: 'busy', mobile: true, width: 390, height: 844 });
    await b.eval(`Look.set({ theme: 'studio-light', text: 130, ui: 140, contrast: true }); await document.fonts.ready; return 1`);
    for (const width of [390, 320]) {
      await b.send('Emulation.setDeviceMetricsOverride', { width, height: 844, mobile: true, deviceScaleFactor: 1 });
      for (const kind of ['setup', 'new-chat', 'rules']) {
        await b.eval(kind === 'setup' ? 'await openSetup(); return 1' : kind === 'rules' ? 'await openRules(); return 1' : 'openNewChat(); return 1');
        await sleep(850);
        const dims = await b.eval(`
          const dialog = document.querySelector('dialog[open]'), rect = dialog.getBoundingClientRect();
          const limit = Math.min(innerWidth, rect.right), body = dialog.querySelector('#setupBody, #ncForm');
          const cut = [...dialog.querySelectorAll('.setup-head button, .nc-head button, .nc-foot button, .nc-dlg input, .nc-dlg select, .nc-seg button')].filter(b => {
            const r = b.getBoundingClientRect(); return r.width && (r.left < rect.left - 1 || r.right > limit + 1);
          }).map(b => b.id || b.textContent.slice(0, 15));
          if (body && body.scrollWidth > body.clientWidth + 1) cut.push(body.id);
          if ([...dialog.querySelectorAll('.nc-p small')].some(el => el.scrollWidth > el.clientWidth + 1)) cut.push('project date');
          return { cut, width: dialog.clientWidth, content: dialog.scrollWidth, edge: rect.right, screen: innerWidth, overflow: [...dialog.querySelectorAll('*')].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible').slice(0, 6).map(el => [el.id || el.className, el.clientWidth, el.scrollWidth]) };`);
        t.check(`${width}px ${kind} fits with the largest interface and high contrast`, !dims.cut.length && dims.content <= dims.width + 1 && dims.edge <= dims.screen + 1, dims);
        if (width === 390) await t.shot(b, kind);
        await b.eval("document.querySelector('dialog[open]').close(); return 1");
      }
    }
  },
}, {
  name: 'project picker',
  async run(t) {
    const b = await t.open({ width: 1152, height: 780 });
    const initial = await b.eval(`
      const now = Date.now(), projects = Array.from({ length: 1200 }, (_, i) => ({
        name: 'Project ' + i, cwd: '/groups/studio-' + i + '/project-' + i, updated: now - (i + 1) * 86400000, sessions: []
      }));
      S.projects = projects;
      const then = performance.now();
      openNewChat({ cwd: projects[1100].cwd, text: 'Unsent first message' });
      const list = $('ncList'), sel = list.querySelector('[aria-selected=true]');
      const r = sel.getBoundingClientRect(), l = list.getBoundingClientRect();
      const count = list.children.length, opened = performance.now() - then;
      const start = performance.now();
      $('ncQ').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const current = list.querySelector('[aria-selected=true]');
      current.getBoundingClientRect();
      return { opened, move: performance.now() - start, count, visible: r.top >= l.top - 1 && r.bottom <= l.bottom + 1, kept: sel.isConnected, active: current?.dataset.ncP, ref: $('ncQ').getAttribute('aria-activedescendant') === current.id, size: +current.getAttribute('aria-setsize'), pos: +current.getAttribute('aria-posinset') };`);
    if (process.env.PALETTE_BENCH) console.log('  1,200 projects', JSON.stringify(initial));
    t.check('opening far down a project list draws a bounded group with the current selection in view', initial.count <= 100 && initial.visible, initial);
    t.check('arrows keep the same rows and expose the full list to assistive technology', initial.kept && initial.active.endsWith('project-1101') && initial.ref && initial.size === 1200 && initial.pos === 1102, initial);
    const result = await b.eval(`
      const list = $('ncList'), q = $('ncQ');
      const filter = s => { q.value = s; q.dispatchEvent(new Event('input', { bubbles: true })); };
      const active = () => document.getElementById(q.getAttribute('aria-activedescendant'))?.dataset.ncP;
      list.scrollTop = 0; list.dispatchEvent(new Event('scroll'));
      const earlier = !!list.querySelector('[data-nc-p$="project-1080"]');
      list.scrollTop = list.scrollHeight; list.dispatchEvent(new Event('scroll'));
      const later = !!list.querySelector('[data-nc-p$="project-1165"]');
      filter('never-matches-this'); const empty = !active() && $('ncGo').disabled;
      filter('studio-1199'); const only = active()?.endsWith('project-1199') && list.querySelectorAll('li').length === 1;
      filter('Project 1'); const before = active();
      q.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', isComposing: true, bubbles: true, cancelable: true }));
      const ime = before === active();
      const row = list.querySelector('li[data-nc-p]'); row.click();
      const stable = row.isConnected && row.getAttribute('aria-selected') === 'true';
      return { earlier, later, empty, only, ime, stable, draft: $('ncText').value };`);
    t.check('scrolling in either direction brings in the neighboring projects', result.earlier && result.later, result);
    t.check('filtering searches every path and disables Start when there are no matches', result.empty && result.only, result);
    t.check('composition and clicks preserve the active option and first message', result.ime && result.stable && result.draft === 'Unsent first message', result);
    const keyRepeat = await b.eval(`
      const q = $('ncQ'), list = $('ncList');
      q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true }));
      const arrow = key => q.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      const pos = () => +document.getElementById(q.getAttribute('aria-activedescendant'))?.getAttribute('aria-posinset');
      const last = +list.lastElementChild.getAttribute('aria-posinset');
      for (let i = 0; i < 100 && pos() && pos() < last; i++) arrow('ArrowDown');
      list.scrollTop = 0; arrow('ArrowDown');
      const down = pos() === last + 1;
      for (let i = 0; i < 55; i++) arrow('ArrowUp');
      return { down, up: pos() === Math.max(1, last + 1 - 55), selected: list.querySelectorAll('[aria-selected=true]').length };
    `);
    t.check('key repeat crosses page boundaries even if the list just scrolled away', keyRepeat.down && keyRepeat.up && keyRepeat.selected === 1, keyRepeat);
  },
}, {
  name: 'large interface',
  async run(t) {
    const b = await t.open({ state: 'busy', width: 1440, height: 900 });
    const size = async (width, height, ui = 120) => {
      await b.send('Emulation.setDeviceMetricsOverride', { width, height, mobile: width < 600, deviceScaleFactor: 1 });
      await b.eval(`Look.set({ theme: 'studio-dark', text: 120, ui: ${ui} }); Shell.setNext(true); await document.fonts.ready; return 1`);
      await sleep(600);
    };
    for (const width of [390, 320]) {
      await size(width, 844);
      const overlap = await b.eval(`const el = document.querySelector('#shellContext span'), r = document.createRange();
        r.selectNodeContents(el);
        return getComputedStyle(el).overflowX === 'visible' && r.getBoundingClientRect().right > $('seek').getBoundingClientRect().left + 1;`);
      t.check(`${width}px app title stays clear of the search button`, !overlap);
      const outside = await b.eval(`return [...document.querySelectorAll('article.acct .ac-do button')].filter(x => x.getBoundingClientRect().right > innerWidth + 1).map(x => x.outerHTML.slice(0, 60))`);
      t.check(`${width}px account actions stay on screen`, !outside.length, outside);
      t.check(`${width}px account heading gets enough space`, await b.eval(`
        const h = document.querySelector('#secAccounts h2');
        return h && h.getBoundingClientRect().height < 2.6 * parseFloat(getComputedStyle(h).lineHeight)`));
      if (width === 390) {
        await b.eval(`document.querySelector('article.acct')?.scrollIntoView({block: 'center'}); return 1`);
        await sleep(300);
        await t.shot(b, 'accounts');
      }
      await b.eval(`openPalette(); openPage(ChatSearch.savedAction()); return 1`);
      await sleep(400);
      const input = await b.eval(`
        const c = document.querySelector('.pal-crumb').getBoundingClientRect();
        const r = $('palQ').getBoundingClientRect(), box = document.querySelector('.pal-box').getBoundingClientRect();
        return { left: r.left, right: r.right, limit: Math.min(innerWidth, box.right), width: r.width, clear: c.right <= r.left + 1 || c.bottom <= r.top + 1 }`);
      t.check(`${width}px command subpage keeps a usable field`, input.width > 114 && input.clear && input.right <= input.limit + 1, input);
      if (width === 390) await t.shot(b, 'saved');
      await b.eval(`closePalette(); return 1`);
    }
    await size(1440, 900);
    await b.eval(`await ChatUI.open({ sessionId: ${JSON.stringify(ID['s-bard'])} }); return 1`);
    await sleep(1200);
    for (const [width, large] of [[1440,120],[1440,140],[1100,120],[1280,100],[390,120]]) {
      await size(width, 900, large);
      const header = await b.eval(`
        const f = $('cFolder'), r = f.getBoundingClientRect(), a = $('cAcct');
        const front = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const column = document.querySelector('.c-main').getBoundingClientRect();
        return { gap: Math.round(innerWidth - column.right), folder: !r.width || f.contains(front), under: front?.id || front?.className,
          width: a.clientWidth, content: a.scrollWidth, title: Math.round(r.width), icons: Math.round(document.querySelector('.c-icons').getBoundingClientRect().left) }`);
      t.check(`${width}px at ${large}% keeps the project clickable`, header.folder, header);
      t.check(`${width}px at ${large}% the chat uses the space left by the closed side panel`, Math.abs(header.gap) <= 2, header);
      t.check(`${width}px at ${large}% account status fits`, header.content <= header.width + 1, header);
      if (width === 1440 && large === 120) await t.shot(b, 'chat');
    }
    await b.eval('Shell.setNext(false); return 1');
    await sleep(300);
    t.check('a scaled phone uses the full chat width in either layout', await b.eval(`
      const r = document.querySelector('.c-main').getBoundingClientRect();
      return Math.abs(r.width - innerWidth) <= 2`));
    await size(1100, 800, 75);
    await b.eval(`$('chat').classList.remove('no-ledger', 'show-ledger'); document.querySelector('[data-c="ledger"]').click(); return 1`);
    await sleep(400);
    t.check('at a smaller interface size the panel button opens the hidden panel in one click', await b.eval(`
      return document.querySelector('#chat .ledger').getBoundingClientRect().width > 0`));
  },
}];
