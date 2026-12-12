// The Skills page (ui/skills.js) against the demo world's skills (tests/demo-skills.js): finding it, switching a skill
// per assistant and back with Undo, modes, the keyboard, the details drawer, the review sheet's safe defaults, Remove
// with Undo, Discover and its look-alike warning, and reaching it from a saga theme.
const { sleep } = require('./browser');

const key = async (b, k, code, vk) => { await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };

module.exports = [
  {
    name: 'scaled skills',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await b.eval(`V6.set(true); await go('skills'); return 1`);
      await sleep(1500);
      for (const [width, ui] of [[1440, 140], [1100, 120], [1100, 140], [390, 120], [390, 140], [320, 140]]) {
        await b.send('Emulation.setDeviceMetricsOverride', { width, height: 844, mobile: width < 600, deviceScaleFactor: 1 });
        await b.eval(`Look.set({theme:'studio-dark',ui:${ui},text:120}); await document.fonts.ready; return 1`);
        await sleep(400);
        const dims = await b.eval(`
          const sk = document.querySelector('.sk'), box = sk.querySelector('.sk-table'), r = box.getBoundingClientRect();
          const row = sk.querySelector('[data-row]'), menu = row.querySelector('.sk-dots');
          const cut = [...sk.querySelectorAll('.sk-hd-r button, .sk-row[data-row] button, .sk-gh button')].filter(el => {
            const b = el.getBoundingClientRect(), outer = el.closest('.sk-table') ? r : sk.getBoundingClientRect();
            return b.width && (b.left < Math.max(0,outer.left) - 1 || b.right > Math.min(innerWidth,outer.right) + 1);
          });
          return { width: box.clientWidth, content: box.scrollWidth, cut: cut.slice(0,5).map(el => el.className || el.textContent), menu: menu.getBoundingClientRect().width, name: row.querySelector('.sk-name').clientWidth };
        `);
        t.check(`${width}px skills at ${ui}% keep menus and assistant controls in reach`, dims.menu > 0 && !dims.cut.length && dims.name >= 84 && dims.content <= dims.width + 1, dims);
        if (width <= 390) {
          const top = await b.eval(`
            const r = sel => document.querySelector(sel).getBoundingClientRect();
            const tab = r('.sk-seg button[aria-selected=true]'), ind = r('.sk-seg-ind');
            const edge = r('#seek').left, over = ['#shellContext','#shellContext span','#brand','#brand .wordmark'].filter(sel => {
              const box = r(sel); return box.width && box.right > edge + 1;
            });
            return { over, delta: Math.abs(tab.left - ind.left) + Math.abs(tab.width - ind.width) };`);
          t.check(`${width}px at ${ui}% keeps the command button clear and the active tab aligned`, !top.over.length && top.delta < 3, top);
        }
        if (ui === 140 && (width === 1100 || width === 390)) await t.shot(b, String(width));
        if (width === 390 && ui === 140) {
          await b.eval(`document.querySelector('[data-row]').scrollIntoView({block:'center'}); return 1`);
          await sleep(350); await t.shot(b, 'rows');
        }
      }
      await b.eval(`await go('hub'); return 1`); await sleep(900);
      const links = await b.eval(`return [...document.querySelectorAll('.dy-links button')].map(el => el.getBoundingClientRect().right);`);
      t.check('daily activity links fit on a scaled phone', links.length === 2 && Math.max(...links) <= 321, links);
    },
  },
  {
    name: 'skills',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900 });
      await sleep(700);
      const order = await b.eval(`return [...document.querySelectorAll('#nav .nav-destinations .nav-i')].map(x => x.textContent.trim().replace(/\\s+/g, ' '))`);
      const i = order.findIndex(x => /Skills$/.test(x));
      t.check('the sidebar has Skills between Connections and Subagents', i > 0 && /Connections/.test(order[i - 1]) && /Subagents/.test(order[i + 1]), order);
      await b.eval(`document.querySelector('#nav .nav-skills').click(); return 1`);
      // The list arrives from the server: wait for it (a busy PC can take a few seconds) rather than a fixed time.
      await b.eval(`const t0 = performance.now(); while (performance.now() - t0 < 6000 && !document.querySelector('.sk-row[data-row]')) await new Promise(r => setTimeout(r, 100)); return 1`);
      if (!(await b.eval(`return !!document.querySelector('.sk-row[data-row]')`))) console.log('    skills page said:', await b.eval(`return (document.querySelector('.sk-body') || document.getElementById('page')).textContent.trim().slice(0, 300)`));
      const page = await b.eval(`return { view: S.view, title: document.querySelector('.sk-hd h1')?.textContent, rows: document.querySelectorAll('.sk-row[data-row]').length, packs: document.querySelectorAll('.sk-gh').length, on: document.querySelector('.sk-sum')?.textContent.replace(/\\s+/g, ' ') }`);
      t.check('it opens the Skills page with its skills grouped by pack', page.view === 'skills' && page.title === 'Skills' && page.rows >= 10 && page.packs >= 5, page);
      t.check('the summary says how many are on', /Skills on\s*14\s*of 15/.test(page.on), page.on);

      // A switch per assistant: at once, with Undo.
      const tog = `document.querySelector('.sk-row[data-row="humanizer"] [data-sk-tog="codex"]')`;
      t.check('humanizer starts on for Codex', await b.eval(`return ${tog}.getAttribute('aria-checked') === 'true'`));
      await b.eval(`${tog}.click(); return 1`); await sleep(500);
      const off = await b.eval(`return { state: ${tog}.getAttribute('aria-checked'), label: ${tog}.getAttribute('aria-label'), toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join(' | ') }`);
      t.check('switching it off happens at once, and its label says so', off.state === 'false' && /for Codex, off/.test(off.label), off);
      t.check('with an Undo', /humanizer off for Codex/.test(off.toast) && /Undo/.test(off.toast), off.toast);
      await b.eval(`[...document.querySelectorAll('.toast button')].find(x => x.textContent === 'Undo').click(); return 1`); await sleep(800);
      t.check('Undo puts it back', await b.eval(`return ${tog}.getAttribute('aria-checked') === 'true'`));
      t.check('Gemini has no Manual, and says so where it matters', await b.eval(`return /stays Auto/.test(document.querySelector('.sk-row[data-row="humanizer"] [data-sk-mode="manual"]').title)`));
      await b.eval(`document.querySelector('.sk-row[data-row="humanizer"] [data-sk-mode="manual"]').click(); return 1`); await sleep(500);
      t.check('a skill can be made Manual', await b.eval(`return document.querySelector('.sk-row[data-row="humanizer"] [data-sk-mode="manual"]').getAttribute('aria-checked') === 'true'`));

      // The keyboard: / filters, the arrows move, Enter opens, Esc closes.
      await b.eval(`document.activeElement.blur(); document.body.focus(); return 1`);
      await key(b, '/', 'Slash', 191); await sleep(150);
      t.check('/ goes to the filter', await b.eval(`return document.activeElement.id === 'skQ'`));
      await b.send('Input.insertText', { text: 'baoyu' }); await sleep(300);
      const filtered = await b.eval(`return [...document.querySelectorAll('.sk-row[data-row]')].map(r => r.dataset.row)`);
      t.check('the filter narrows the list', filtered.length === 3 && filtered.every(n => n.startsWith('baoyu')), filtered);
      await b.eval(`const q = document.getElementById('skQ'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); q.blur(); return 1`); await sleep(200);
      await key(b, 'ArrowDown', 'ArrowDown', 40); await sleep(80); await key(b, 'ArrowDown', 'ArrowDown', 40); await sleep(120);
      const focused = await b.eval(`return document.activeElement.dataset.row || null`);
      t.check('the arrow keys move between skills', focused === 'systematic-debugging', focused);
      await key(b, 'Enter', 'Enter', 13); await sleep(1300);
      const dw = await b.eval(`const d = document.getElementById('skDrawer'); return d ? { on: d.classList.contains('on'), name: d.querySelector('h2')?.textContent, secs: [...d.querySelectorAll('.sk-dsec h3')].map(h => h.textContent) } : null`);
      t.check('Enter opens its details', dw && dw.on && dw.name === 'systematic-debugging', dw);
      t.check('the details cover what it does, when, assistants, cost, use, safety and files', dw && ['What it does', 'When it switches on', 'Assistants', 'Cost', 'Used', 'Safety', 'Files'].every(s => dw.secs.includes(s)), dw && dw.secs);
      await key(b, 'Escape', 'Escape', 27); await sleep(500);
      t.check('Esc closes them', await b.eval(`return !document.getElementById('skDrawer').classList.contains('on')`));
      await b.eval(`Skills.openDrawer('media-use'); return 1`); await sleep(1300);
      t.check('where a skill isn’t added, the drawer offers it', await b.eval(`return /Not added for Gemini/.test(document.getElementById('skDrawer').textContent) && !!document.querySelector('#skDrawer .sk-tog.absent[data-sk-tog="gemini"]')`));
      t.check('and lists what our own checks found, with the file and line', await b.eval(`const d = document.getElementById('skDrawer'); return /Contacts 2 websites/.test(d.textContent) && [...d.querySelectorAll('.sk-find-r code')].some(c => c.textContent === 'scripts/fetch.mjs:14')`));
      t.check('and the tool it needs, with its install command', await b.eval(`return !!document.querySelector('#skDrawer [data-sk-copy*="Oven-sh.Bun"], #skDrawer [data-sk-copy*="oven-sh/bun"]')`));
      await key(b, 'Escape', 'Escape', 27); await sleep(400);

      // The review sheet: safe defaults, one click to add.
      await b.eval(`Skills.review('obra/superpowers'); return 1`); await sleep(3200);
      const rv = await b.eval(`const d = document.getElementById('skReview'); const picks = [...d.querySelectorAll('[data-sk-pick]')].map(x => ({ n: x.dataset.skPick, on: x.checked, why: x.closest('.sk-pick').querySelector('small')?.textContent || '' })); return { open: d.open, picks, add: d.querySelector('[data-sk="add-go"]')?.textContent }`);
      const ticked = rv.picks.filter(p => p.on), left = rv.picks.filter(p => !p.on);
      t.check('the review sheet opens with the suggested skills ticked', rv.open && ticked.length >= 3, rv);
      t.check('the ones left out start unticked, each with its reason', left.length >= 1 && left.every(p => p.why.length > 10), left);
      t.check('and the button counts what it will add', rv.add === `Add ${ticked.length} skills`, rv.add);
      await b.eval(`document.querySelector('[data-sk-pick="${ticked[0].n}"]').click(); return 1`); await sleep(150);
      t.check('unticking one updates the count', await b.eval(`return document.querySelector('[data-sk="add-go"]').textContent === 'Add ${ticked.length - 1} skills'`));
      await b.eval(`document.querySelector('[data-sk="add-go"]').click(); return 1`); await sleep(1800);
      const added = await b.eval(`return { open: document.getElementById('skReview').open, toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join(' | '), has: !!document.querySelector('.sk-row[data-row="${ticked[1].n}"]') }`);
      t.check('Add adds them, closes the sheet and says new chats will use them', !added.open && /New chats will use them/.test(added.toast) && added.has, added);

      // Remove goes to the trash, with Undo.
      await b.eval(`document.querySelector('.sk-row[data-row="humanizer"] [data-sk-menu]').click(); return 1`); await sleep(300);
      await b.eval(`[...document.querySelectorAll('#menu button')].find(x => /Remove/.test(x.textContent)).click(); return 1`); await sleep(900);
      t.check('Remove takes it off the list', await b.eval(`return !document.querySelector('.sk-row[data-row="humanizer"]') && /moved to the trash/.test([...document.querySelectorAll('.toast')].map(x => x.textContent).join(' '))`));
      await b.eval(`[...document.querySelectorAll('.toast button')].reverse().find(x => x.textContent === 'Undo').click(); return 1`); await sleep(1000);
      t.check('and Undo brings it back', await b.eval(`return !!document.querySelector('.sk-row[data-row="humanizer"]')`));

      // Health: the notice leads with a problem and the server's own fix; the summary lists the rest.
      const note = await b.eval(`const n = document.querySelector('.sk-notice'); return n ? { cls: n.className, text: n.textContent.replace(/\\s+/g, ' '), fix: !!n.querySelector('[data-sk-fixit]') } : null`);
      t.check('a broken link leads the notice, with Fix it', note && /warn/.test(note.cls) && /leads nowhere/.test(note.text) && note.fix, note);
      await b.eval(`document.querySelector('.sk-notice [data-sk-fixit]').click(); return 1`); await sleep(900);
      const after = await b.eval(`const n = document.querySelector('.sk-notice'); return { text: n ? n.textContent.replace(/\\s+/g, ' ') : '', details: !!(n && n.querySelector('[data-sk-open="media-use"]')), toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join(' | '), health: document.querySelector('.sk-sum').textContent.replace(/\\s+/g, ' ') }`);
      t.check('Fix it fixes it, and the next problem takes its place, with its details', /Fixed/.test(after.toast) && /needs Bun/.test(after.text) && after.details && /1 to check/.test(after.health), after);
      await b.eval(`document.querySelector('.sk-sum [data-sk="fix"]').click(); return 1`); await sleep(300);
      const hm = await b.eval(`return [...document.querySelectorAll('#menu button')].map(x => x.textContent.replace(/\\s+/g, ' ').trim())`);
      t.check('Review lists everything there is to check', hm.length === 2 && /needs Bun/.test(hm[0]) && /long description/.test(hm[1]), hm);
      await key(b, 'Escape', 'Escape', 27); await sleep(200);

      // Pin: a pack added here can be held at its version.
      await b.eval(`document.querySelector('[data-sk-pack="obra/superpowers"]').click(); return 1`); await sleep(300);
      const pm = await b.eval(`return [...document.querySelectorAll('#menu button')].map(x => x.textContent.replace(/\\s+/g, ' ').trim())`);
      t.check('a pack’s menu offers GitHub, Pin and an update check', /Open on GitHub/.test(pm[0]) && pm.some(x => /Pin this version/.test(x)) && pm.some(x => /Check for an update/.test(x)), pm);
      await b.eval(`[...document.querySelectorAll('#menu button')].find(x => /Pin this version/.test(x.textContent)).click(); return 1`); await sleep(900);
      t.check('Pin pins it, and the pack says so', await b.eval(`return /pinned/.test(document.querySelector('.sk-group[data-group="pack:obra/superpowers"] .sk-gv').textContent) && /Pinned/.test([...document.querySelectorAll('.toast')].map(x => x.textContent).join(' '))`));
      await b.eval(`document.querySelector('[data-sk-pack="leonxlnx/taste-skill"]').click(); return 1`); await sleep(300);
      t.check('a pack added with npx skills says to update it there, without Pin', await b.eval(`const m = [...document.querySelectorAll('#menu button')]; return m.some(x => /npx skills/.test(x.textContent) && x.disabled) && !m.some(x => /Pin/.test(x.textContent))`));
      await key(b, 'Escape', 'Escape', 27); await sleep(200);

      // A menu over the drawer has the keys: Escape closes the menu, then the drawer.
      await b.eval(`Skills.openDrawer('humanizer'); return 1`); await sleep(1200);
      await b.eval(`document.querySelector('#skDrawer [data-sk-menu]').click(); return 1`); await sleep(300);
      await key(b, 'Escape', 'Escape', 27); await sleep(300);
      t.check('Escape closes a menu over the drawer first', await b.eval(`return document.getElementById('menu').hidden && document.getElementById('skDrawer').classList.contains('on')`));
      await key(b, 'Escape', 'Escape', 27); await sleep(400);
      t.check('and then the drawer', await b.eval(`return !document.getElementById('skDrawer').classList.contains('on')`));
      // A chip for a skill that's gone says so instead of an empty drawer.
      await b.eval(`Skills.openDrawer('no-such-skill'); return 1`); await sleep(1200);
      t.check('a skill that isn’t installed any more says so', await b.eval(`return /isn’t installed any more/.test(document.getElementById('skDrawer').textContent)`));
      await key(b, 'Escape', 'Escape', 27); await sleep(400);

      // In a chat: a reply that used a skill says which, and the chip opens it.
      const chip = await b.eval(`return skillChip({ name: 'Skill', meta: { skill: 'humanizer' } })`);
      t.check('a reply that used a skill gets a “Used …” chip', /Used humanizer/.test(chip) && /data-skill="humanizer"/.test(chip), chip);
      t.check('other steps get no chip', await b.eval(`return skillChip({ name: 'Bash', summary: 'npm test' }) === ''`));
      await b.eval(`document.body.insertAdjacentHTML('beforeend', '<div id="chipProbe">' + skillChip({ name: 'Skill', summary: '/humanizer' }) + '</div>'); document.querySelector('#chipProbe .sk-usedchip').click(); return 1`); await sleep(1300);
      t.check('and the chip opens that skill’s details', await b.eval(`const d = document.getElementById('skDrawer'); return !!d && d.classList.contains('on') && d.querySelector('h2')?.textContent === 'humanizer'`));
      await key(b, 'Escape', 'Escape', 27); await sleep(400);
      await b.eval(`document.getElementById('chipProbe').remove(); return 1`);

      // Discover: picks, and a look-alike flagged.
      await b.eval(`document.querySelector('[data-sk-tab="discover"]').click(); return 1`); await sleep(1500);
      t.check('Discover shows Picks and Kits', await b.eval(`return document.querySelectorAll('.sk-card').length >= 4 && document.querySelectorAll('.sk-kit').length === 4`));
      // The app redraws the current page whenever a chat's state changes elsewhere: Skills stays as it is (it used to be
      // redrawn and read again each time, "continually refreshing").
      const kept = await b.eval(`const sk = document.querySelector('#page > .sk'); sk.dataset.mark = 'still-here';
        const was = window.fetch; let reads = 0; window.fetch = (u, ...r) => { if (/\\/api\\/skills(\\?|$)/.test(String(u))) reads++; return was(u, ...r); };
        for (let i = 0; i < 4; i++) renderPage(); await new Promise(r => setTimeout(r, 600)); window.fetch = was;
        return { same: document.querySelector('#page > .sk')?.dataset.mark === 'still-here', reads }`);
      t.check('the app’s redraws leave the Skills page alone, and don’t read its list again', kept.same && kept.reads === 0, kept);
      // The server says it refreshed what it keeps for Discover: the lists are read again.
      const fresh = await b.eval(`const was = window.fetch; let reads = 0; window.fetch = (u, ...r) => { if (/\\/api\\/skills\\/discover/.test(String(u))) reads++; return was(u, ...r); };
        document.querySelector('.sk').dataset.mark = 'before'; Skills.changed({ discover: true }); await new Promise(r => setTimeout(r, 800)); window.fetch = was;
        return { reads, redrawn: document.querySelector('.sk')?.dataset.mark !== 'before', cards: document.querySelectorAll('.sk-card').length }`);
      t.check('when the server refreshes Discover’s lists, the page reads them again', fresh.reads === 1 && fresh.redrawn && fresh.cards >= 4, fresh);
      const typing = await b.eval(`const f = document.getElementById('skFind'); f.focus(); f.value = 'half a wo'; document.querySelector('.sk').dataset.mark = 'typing';
        Skills.changed({ discover: true }); await new Promise(r => setTimeout(r, 800));
        const now = document.getElementById('skFind'); const out = { kept: document.querySelector('.sk')?.dataset.mark === 'typing', value: now.value, focused: document.activeElement === now };
        now.value = ''; now.blur(); return out`);
      t.check('but not while you type a search', typing.kept && typing.value === 'half a wo' && typing.focused, typing);
      await b.eval(`const f = document.getElementById('skFind'); f.value = 'superpowers'; f.focus(); return 1`);
      await key(b, 'Enter', 'Enter', 13); await sleep(1200);
      t.check('a search flags the look-alike', await b.eval(`return [...document.querySelectorAll('.sk-res')].some(r => /101-skills/.test(r.textContent) && /Look-alike/.test(r.textContent))`));
      await t.shot(b, 'discover');

      // Opened from a project's page, the project's own skills come with it, and you can go back to just yours.
      await b.eval(`go('folder', S.projects[0].cwd); return 1`); await sleep(800);
      await b.eval(`document.querySelector('#nav .nav-skills').click(); return 1`); await sleep(1200);
      const scope = await b.eval(`return document.querySelector('.sk-scope')?.textContent || ''`);
      t.check('opened from a project, the page says its own skills are in the list', scope.includes(await b.eval(`return S.projects[0].name`)), scope);
      await b.eval(`document.querySelector('[data-sk="unscope"]').click(); return 1`); await sleep(600);
      t.check('and Just yours goes back to every project', await b.eval(`return !document.querySelector('.sk-scope')`));

      // Ctrl+K reaches it, also from Imperial (whose sidebar stays as it is).
      await b.eval(`Look.set({ theme: 'imperial' }); go('hub'); return 1`); await sleep(900);
      const kinds = await b.eval(`return palItems('').filter(c => c.t).map(c => c.t).filter(x => /skill/i.test(x))`);
      t.check('Ctrl+K has Skills, Add a skill, Find a skill and Check skill updates', ['Skills', 'Add a skill…', 'Find a skill for…', 'Check skill updates'].every(x => kinds.includes(x)), kinds);
      await b.eval(`Skills.open(); return 1`); await sleep(900); await b.eval(`document.querySelector('[data-sk-tab="installed"]').click(); return 1`); await sleep(500);
      t.check('and the page works in Imperial too', await b.eval(`return S.view === 'skills' && document.querySelectorAll('.sk-row[data-row]').length >= 10`));
    },
  },
];
