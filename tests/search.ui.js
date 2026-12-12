'use strict';
const { sleep } = require('./browser');
const { projects, ID } = require('./demo');
const { searchPage } = require('../lib/chatsearch');

const until = async (b, condition) => {
  for (let i = 0; i < 100; i++) {
    if (await b.eval('return !!(' + condition + ')')) return true;
    await sleep(60);
  }
  return false;
};
const show = q => `await runSearch(${JSON.stringify(q)}); return 1`;
const rows = `[...document.querySelectorAll('#page [data-row]')].map(el => el.dataset.row)`;
const choose = (b, id, value) => b.eval(`const el = $(${JSON.stringify(id)}); el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); return 1`);

function answers() {
  let partial = true, failed = false;
  return async (route, params) => {
    if (route !== '/api/search') return;
    const q = params.get('q');
    if (q === 'fail once' && !failed) { failed = true; return { status: 503, body: { error: 'History unavailable' } }; }
    const ready = !(q === 'reading' && partial);
    if (!ready) partial = false;
    const examples = [
      ['s-bard', 'The band starts playing as soon as the bard steps inside.'],
      ['c-harvest', 'Keep the festival lanterns lit through the last song.'],
      ['c-shader', 'The lanterns reflect twice in the dome glass.'],
      ['s-route', 'The lanterns at each stop turn green when the road is clear.'],
    ];
    const items = q === 'absent' ? [] : q === 'reading' ? Object.keys(ID).map(k => [k, 'Reading the conversation']) : examples;
    const hits = items.map(([key, snippet], i) => ({ id: ID[key], count: 100 - i, snippet, inTitle: false }));
    const page = searchPage(hits, projects, Object.fromEntries(params));
    if (q === 'paged') {
      page.offset = Number(params.get('offset')) || 0;
      page.pageSize = 2;
      page.hits = page.hits.slice(page.offset, page.offset + page.pageSize);
    }
    return { body: { ...page, searchId: ready ? 'demo-page' : null, progress: { ready, done: ready ? 16 : 7, total: 16 } } };
  };
}

module.exports = [{
  name: 'recent workspace',
  async run(t) {
    const calls = [], b = await t.open({ width: 1220, height: 800, respond(p, q) {
      if (p === '/api/search') { calls.push(Object.fromEntries(q)); return { body: { hits: [], total: 0, pageSize: 60 } }; }
    } });
    await b.eval(`
      const p = S.projects[0], s = p.sessions[0];
      const sessions = Array.from({ length: 124 }, (_, i) => ({ ...s, id: 'history-' + i, updated: Date.now() - (i + 1) * 6e4,
        provider: i === 123 ? 'cursor' : i % 3 ? 'codex' : 'claude', title: i === 123 ? 'Orchard lanterns' : 'Map revision ' + (124 - i) }));
      S.projects = [{ ...p, name: 'Festival', sessions }];
      await go('recent'); return 1`);
    const all = () => b.eval(`return ${rows}`);
    const start = await all();
    t.check('the list renders a bounded page with a route to older chats', start.length === 60 &&
      await b.eval(`return !!document.querySelector('[data-recent-step="1"]:not(:disabled)')`), start.length);
    t.check('Cursor appears with the other providers', await b.eval(`return !!document.querySelector('[data-recent="cursor"]')`));
    if (!await b.eval(`return !!document.getElementById('recentQuery')`)) return;
    await sleep(600);
    await t.shot(b, 'desktop');
    const page = () => b.eval(`document.querySelector('[data-recent-step="1"]').click(); return 1`);
    await page();
    const second = await all();
    await page();
    const last = await all();
    t.check('every chat appears exactly once across the three pages', new Set([...start, ...second, ...last]).size === 124 && last.length === 4 && last.includes('history-123'));
    t.check('paging brings keyboard focus to the results summary', await b.eval(`return document.activeElement.id === 'recentCount'`));
    await b.eval(`const box = $('recentQuery'); box.focus(); box.value = 'festival lantern'; box.dispatchEvent(new Event('input')); return 1`);
    await until(b, `${rows}.length === 1`);
    t.check('typing finds a title and a project together beyond the first 60 without scanning transcripts', (await all()).join() === 'history-123' && !calls.length);
    t.check('refreshing the list preserves a selection in the filter', await b.eval(`
      const input = $('recentQuery'); input.setSelectionRange(3, 7); renderRecent();
      return input === document.activeElement && input.value === 'festival lantern' && input.selectionStart === 3 && input.selectionEnd === 7`));
    await b.eval(`document.querySelector('[data-recent="cursor"]').click(); return 1`);
    t.check('a filter can be combined with a provider', (await all()).join() === 'history-123');
    await b.eval(`$('recentQuery').focus(); return 1`);
    // Include the character so Chromium performs the form's native submit.
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(b, `S.view === 'search' && S.hits`);
    t.check('Enter searches message text and keeps the selected provider', calls.length === 1 && calls[0].q === 'festival lantern' && calls[0].provider === 'cursor', calls);
    await b.eval(`document.getElementById('searchBack').click(); return 1`);
    t.check('Back returns to the same filtered list', await until(b, `S.view === 'recent' && $('recentQuery')?.value === 'festival lantern' && ${rows}.length === 1`));
    await b.eval(`$('recentQuery').focus(); return 1`);
    await b.key('Escape', 'Escape', 27);
    t.check('Escape clears the title filter', await until(b, `!$('recentQuery').value`));
    await b.eval(`document.querySelector('[data-recent="all"]').click(); $('recentSaved').click(); return 1`);
    t.check('saved searches are available without knowing a command', await b.eval(`return palPage()?.title === 'Saved searches'`));
    await b.eval(`closePalette(); return 1`);
    for (const width of [390, 320]) {
      await b.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      t.check(`${width}px reconnecting notice leaves the title readable`, await b.eval(`
        window.scrollTo({ top: 0, behavior: 'instant' });
        const alert = $('livepill'); alert.classList.add('off');
        const rect = alert.getBoundingClientRect();
        return rect.height > 0 && rect.bottom <= $('recentTitle').getBoundingClientRect().top`));
      t.check(`${width}px message search fits beside the filter`, await b.eval(`
        return Math.abs($('recentFull').getBoundingClientRect().top - $('recentQuery').getBoundingClientRect().top) < 4`));
      t.check(`${width}px filter, provider tabs and navigation fit`, await b.eval(`return document.documentElement.scrollWidth <= innerWidth + 1 &&
        [...document.querySelectorAll('#recentForm button, #recentQuery, [data-recent], [data-recent-step]')].every(el => el.getBoundingClientRect().right <= innerWidth + 1)`));
      if (width === 390) await t.shot(b, 'phone');
    }
  },
}, {
  name: 'search list refresh',
  async run(t) {
    let searches = 0;
    const search = answers();
    const b = await t.open({ respond(p, q) { if (p === '/api/search') searches++; return search(p, q); } });
    // A cached window can still have yesterday's chat list when a search
    // already includes newly created sessions from another device.
    await b.eval(`S.projects = []; ${show('lanterns')}`);
    const message = await b.eval(`return $('page').innerText`);
    t.check('the page distinguishes unavailable chat rows from no results', !/No matches/.test(message) && /Refresh results/.test(message), message.slice(0, 200));
    await b.eval(`const box = $('searchQuery'); box.focus(); box.value = 'next thought'; box.setSelectionRange(2, 5); es.dispatchEvent(new Event('sessions')); return 1`);
    t.check('a live list update fills in the results', await until(b, `${rows}.length === 4`));
    t.check('it preserves the unfinished query and avoids another transcript scan', searches === 1 && await b.eval(`
      const box = $('searchQuery'); return document.activeElement === box && box.value === 'next thought' &&
        box.selectionStart === 2 && box.selectionEnd === 5`), searches);
    await b.eval(`S.projects = []; ChatSearch.render(); $('searchRefresh')?.click(); return 1`);
    t.check('the explicit refresh also works when disconnected from events', await until(b, `${rows}.length === 4 && !$('searchRefresh')?.offsetWidth`));
  },
}, {
  name: 'saved searches',
  async run(t) {
    const calls = [], search = answers();
    const b = await t.open({ width: 1120, height: 740, respond: async (route, params) => {
      if (route === '/api/search') calls.push(Object.fromEntries(params));
      return search(route, params);
    } });
    await b.eval(show('lanterns'));
    await choose(b, 'searchProvider', 'codex');
    await until(b, `S.hits && $('searchProvider').value === 'codex'`);
    await choose(b, 'searchSort', 'recent');
    await until(b, `S.hits && $('searchSort').value === 'recent'`);
    t.check('filters and sorting reuse completed matches', calls.length === 3 && calls.slice(1).every(x => x.searchId === 'demo-page'), calls);
    const pin = await b.eval(`return !!$('searchSave')`);
    t.check('a search can be saved explicitly', pin);
    if (!pin) return;
    t.check('searches stay out of storage until saved', await b.eval(`return !localStorage.getItem('saved-searches')`));
    await b.clickOn('#searchSave');
    const saved = await b.eval(`return JSON.parse(localStorage.getItem('saved-searches'))`);
    t.check('only the query and its filters are saved', saved?.length === 1 && saved[0].q === 'lanterns' && saved[0].provider === 'codex' && saved[0].sort === 'recent' && !Object.hasOwn(saved[0], 'hits') && !Object.hasOwn(saved[0], 'searchId'), saved);
    await b.eval(show('other'));
    await b.eval(`openPalette('Saved searches'); return 1`);
    await b.key('Enter', 'Enter', 13);
    t.check('the command menu lists saved searches', await until(b, `Pal.items.some(x => x.t === 'lanterns')`));
    await b.key('Enter', 'Enter', 13);
    const restored = await until(b, `S.q === 'lanterns' && S.hits && $('searchProvider')?.value === 'codex' && $('searchSort')?.value === 'recent'`);
    t.check('choosing one reapplies filters and requests fresh data', restored && !calls.at(-1).searchId, calls);
    await t.shot(b, 'restored');
    await b.eval(`$('searchQuery').value = 'not submitted'; $('searchQuery').dispatchEvent(new Event('input')); return 1`);
    t.check('the save control cannot pin an unsubmitted edit under the old query', await b.eval(`return $('searchSave').disabled`));
    await b.eval(`$('searchQuery').value = 'lanterns'; $('searchQuery').dispatchEvent(new Event('input')); return 1`);
    await b.clickOn('#searchSave');
    t.check('removing the last saved search removes the words from storage', await b.eval(`return !localStorage.getItem('saved-searches')`));
    await b.eval(`$('searchForm').requestSubmit(); return 1`);
    await until(b, `S.hits && !$('searchSave').disabled`);
    t.check('explicitly submitting the same query always scans again', !calls.at(-1).searchId, calls);
  },
}, {
  name: 'search workspace',
  async run(t) {
    const b = await t.open({ width: 1280, height: 760, respond: answers() });
    await b.eval(show('reading'));
    await until(b, rows + '.length > 6');
    const before = await b.eval(`const q = $('searchQuery'); if (q) { q.focus(); q.value = 'still typing'; q.setSelectionRange(2, 5); }
      window.scrollTo({ top: 430, behavior: 'instant' }); return scrollY`);
    const settled = await until(b, 'S.hits?.progress?.ready');
    const after = await b.eval(`return [scrollY, document.activeElement.id, $('searchQuery')?.value, $('searchQuery')?.selectionEnd]`);
    t.check('indexing finishes without moving the page', settled && before > 100 && Math.abs(before - after[0]) < 3, [before, after]);
    t.check('refresh keeps focus, unfinished edits and selection', after[1] === 'searchQuery' && after[2] === 'still typing' && after[3] === 5, after);

    await b.eval(show('lanterns'));
    await sleep(500);
    await t.shot(b, 'desktop');
    const highlights = await b.eval(`const box = document.createElement('div');
      box.innerHTML = highlight('Milk & tea <mug> & AMP', 'amp mug');
      return { plain: box.textContent, marks: [...box.querySelectorAll('mark')].map(x => x.textContent) }`);
    t.check('matching letters in HTML entities never changes the words on screen', highlights.plain === 'Milk & tea <mug> & AMP' && highlights.marks.join() === 'mug,AMP', highlights);
    const form = await b.eval(`return !!document.querySelector('form[role="search"] #searchQuery') && !!$('searchProvider') && !!$('searchProject') && !!$('searchSort')`);
    t.check('edit the search, filter by project and assistant or change the order', form);
    if (!form) return;
    await choose(b, 'searchProvider', 'codex');
    t.check('assistant filter reaches matches across projects', await until(b, rows + '.length === 2') && (await b.eval('return ' + rows)).join() === [ID['c-harvest'], ID['c-shader']].join());
    await choose(b, 'searchProject', projects[1].cwd);
    t.check('combine both filters', await until(b, rows + '.length === 1') && (await b.eval('return ' + rows))[0] === ID['c-shader']);
    await b.clickOn('#searchClear');
    t.check('clear filters restores all matches', await until(b, rows + '.length === 4'));
    await choose(b, 'searchSort', 'recent');
    t.check('newest puts the most recently updated first', await until(b, rows + `[0] === '${ID['s-route']}'`));
    await b.eval(`$('searchQuery').focus(); $('searchQuery').value = 'absent'; return 1`);
    // Native form submission needs the character too, unlike keydown-only shortcuts.
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    t.check('Enter searches directly and empty results offer a next step', await until(b, `S.q === 'absent' && ${rows}.length === 0 && /fewer words/i.test($('page').textContent)`), await b.eval(`return [S.q, $('searchResults').textContent.slice(0, 140)]`));
    await b.eval(show('paged'));
    const focus = await b.eval(`
      const raw = api; let resume;
      try {
        api = async (p, ...rest) => {
          if (p.startsWith('/api/search?')) await new Promise(resolve => { resume = resolve; });
          return raw(p, ...rest);
        };
        document.querySelector('[data-search-step="1"]').click();
        const q = $('searchQuery'); q.focus(); q.value = 'Still typing';
        resume();
        for (let i = 0; i < 70 && S.hits?.offset !== 2; i++) await new Promise(r => setTimeout(r, 30));
        return { active: document.activeElement.id, query: q.value, offset: S.hits?.offset };
      } finally { api = raw; }`);
    t.check('finishing a page request respects the next query in progress', focus.active === 'searchQuery' && focus.query === 'Still typing' && focus.offset === 2, focus);
    await b.eval(show('paged'));
    await b.clickOn('[data-search-step="1"]');
    t.check('next page shows different chats and announces its range', await until(b, `${rows}[0] === '${ID['c-shader']}' && /3.4 of 4/.test($('searchCount').textContent)`));
    await b.clickOn('[data-search-step="-1"]');
    t.check('previous page returns to the first result', await until(b, rows + `[0] === '${ID['s-bard']}'`));
    await b.eval(show('fail once'));
    t.check('request failure explains what went wrong and offers a retry', await until(b, `$('searchRetry') && !$('searchRetry').hidden && /History unavailable/.test($('page').textContent)`));
    await b.clickOn('#searchRetry');
    t.check('retry uses the same words and clears the error', await until(b, `${rows}.length === 4 && $('searchQuery').value === 'fail once' && !/History unavailable/.test($('page').textContent)`));

    const late = await b.eval(`const real = window.fetch; let finish, signal;
      window.fetch = (url, options) => String(url).includes('/api/search?q=slow') ? new Promise(resolve => { signal = options.signal; finish = () => resolve(new Response(JSON.stringify({ hits: [], progress: { ready: true } }))); }) : real(url, options);
      try {
        const first = runSearch('slow');
        for (let i = 0; i < 100 && !finish; i++) await new Promise(r => setTimeout(r, 20));
        if (!finish) throw Error('The first search never started');
        await runSearch('lanterns'); finish(); await first;
        return { cancelled: signal?.aborted, q: S.q, results: ${rows}.length };
      } finally { window.fetch = real; }`);
    t.check('replacing a search cancels its request and a late response stays out', late.cancelled && late.q === 'lanterns' && late.results === 4, late);
    await b.eval(`await go('recent'); goBackPage(); return 1`);
    t.check('going back restores the search and its results', await until(b, `$('searchQuery')?.value === 'lanterns' && ${rows}.length === 4`));
    await b.eval(`Look.set({ mode: 'light' }); return 1`); await sleep(500);
    await t.shot(b, 'light');

    const phone = await t.open({ width: 375, height: 770, mobile: true, respond: answers() });
    await phone.eval(show('lanterns'));
    await sleep(500);
    const fits = await phone.eval(`return document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#page input, #page select, #page button')].every(el => el.getBoundingClientRect().right <= innerWidth + 1)`);
    t.check('controls and results fit a phone', fits);
    await t.shot(phone, 'phone');
  },
}];
