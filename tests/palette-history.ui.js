'use strict';
const { sleep } = require('./browser');

// Record work rather than pinning a timing threshold to one machine. The same synthetic
// history is also useful for timing a complete render with PALETTE_BENCH=1.
module.exports = [{
  name: 'palette history',
  async run(t) {
    const b = await t.open({ respond: (p, q) => {
      if (p === '/api/search') return { body: { hits: [], progress: { ready: true } } };
    } });
    const result = await b.eval(`const old = S.projects, format = Date.prototype.toLocaleDateString;
      const now = Date.now() - 30 * 864e5;
      let formatted = 0;
      const history = Array.from({ length: 100 }, (_, i) => ({
        name: 'Workshop ' + i, cwd: '/projects/workshop-' + i, exists: true,
        sessions: Array.from({ length: 50 }, (_, j) => ({
          id: i + '-' + j, title: 'Paint the garden ' + i + '-' + j,
          updated: now - 60000 * (i * 50 + j), firstPrompt: j === 49 && i === 99 ? 'Amber harpsichord' : 'one more flower',
        })),
      }));
      try {
        S.projects = history;
        Date.prototype.toLocaleDateString = function(...args) { formatted++; return format.apply(this, args); };
        const ms = [], counts = [], labels = [];
        const measure = fn => { formatted = 0; const t0 = performance.now(); fn(); ms.push(Math.round((performance.now() - t0) * 10) / 10); counts.push(formatted); };
        measure(() => openPalette());
        const input = $('palQ');
        const type = q => { input.value = q; input.dispatchEvent(new Event('input')); };
        const chats = () => Pal.items.filter(x => x.id?.startsWith('chat:'));
        labels.push(...chats().map(x => x.t));
        measure(() => type('paint'));
        const top = chats().map(x => x.t);
        measure(() => type('harpsichord'));
        const subtitle = [...$('palList').querySelectorAll('.pi-s')].find(el => el.textContent.includes('Workshop 99'))?.textContent;
        formatted = 0;
        palItems('paint');
        return { counts, ms, labels, top, oldest: chats().map(x => x.t), subtitle, rankingDates: formatted };
      } finally { closePalette(); S.projects = old; Date.prototype.toLocaleDateString = format; }`);
    if (process.env.PALETTE_BENCH) console.log('  5,000 chats · open / broad match / rare match (ms)', result.ms, 'dates', result.counts);
    t.check('only displayed entries need formatted dates', Math.max(...result.counts) <= 12, result.counts);
    t.check('ranking alone skips dates and the visible result includes its project and date', result.rankingDates === 0 && /Workshop 99 · .+/.test(result.subtitle), [result.rankingDates, result.subtitle]);
    t.check('recent and tied matches keep newest first', result.labels.length === 6 && result.labels[0] === 'Paint the garden 0-0' && result.top.length === 8 && result.top[7] === 'Paint the garden 0-7', result);
    t.check('a first prompt at the bottom of the history still matches', result.oldest.join() === 'Paint the garden 99-49', result.oldest);
    await b.eval(`openPalette('new chat'); return 1`);
    const composition = await b.eval(`const q = $('palQ');
      q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
      return !$('palette').hidden && !document.querySelector('dialog[open]')`);
    t.check('accepting an IME suggestion does not launch a command', composition);
    if (!composition) await b.esc();
    await b.eval(`openPalette('new chat'); return 1`);
    await b.key('Enter', 'Enter', 13, 2);
    for (let i = 0; i < 40 && !(await b.eval(`return !!$('searchQuery')`)); i++) await sleep(50);
    const shortcut = await b.eval(`return [S.view, $('searchQuery')?.value, !!document.querySelector('dialog[open]')]`);
    t.check('Ctrl+Enter searches every message even when an action ranks first', shortcut[0] === 'search' && shortcut[1] === 'new chat' && !shortcut[2], shortcut);
  },
}];
