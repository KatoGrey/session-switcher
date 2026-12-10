'use strict';
// Creative upgrades verification suites (Phases 1-5): Triage Deck, Chat Motion & Inline Diff Peeks,
// Multi-Agent Crew & Mission Control Grid, Voice 2.0 Briefings & Inline Wave, and V6 Peeks & Transitions.
const { sleep } = require('./browser');

async function waitFor(b, expr) {
  for (let i = 0; i < 80; i++) {
    if (await b.eval(`return !!(${expr})`)) return;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for: ${expr}`);
}

module.exports = [
  {
    name: 'triage deck',
    async run(t) {
      const calls = [];
      const b = await t.open({
        width: 1440,
        height: 900,
        seen: (p, _u, body) => calls.push([p, body]),
      });
      await waitFor(b, 'window.Triage && document.getElementById("awaitList")');

      // 1. Triage button appears on Awaiting you section (non-saga) & Ctrl+Shift+A opens Triage Deck.
      t.check('Awaiting you header offers a Triage trigger', await b.eval(`return !!document.querySelector('#secAwait [data-triage-open]');`));
      await b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));`);
      await waitFor(b, 'Triage.isOpen() && document.querySelector("#triageDlg .tr-card")');

      const initial = await b.eval(`
        const d = document.getElementById('triageDlg');
        const c = d.querySelector('.tr-card');
        return {
          open: d.open,
          count: document.getElementById('trCount').textContent,
          ghosts: d.querySelectorAll('.tr-ghost').length,
          hasAllow: !!d.querySelector('[data-p="allow"]'),
          hasAlways: !!d.querySelector('[data-p="always"]'),
          hasDeny: !!d.querySelector('[data-p="deny"]'),
          title: c.querySelector('.tr-title')?.textContent || '',
        };
      `);
      t.check('Ctrl+Shift+A opens Triage Deck with stacked depth & Decision controls for the first waiting approval',
        initial.open && initial.count === '1 of 2' && initial.ghosts >= 1 && initial.hasAllow && initial.hasAlways && initial.hasDeny && /Hydroponics/.test(initial.title),
        initial);

      // 2. Pressing D opens Deny note; Esc closes ONLY the note (keeps Triage open).
      await b.eval(`document.getElementById('triageDlg').dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }));`);
      await sleep(80);
      const denyOpen = await b.eval(`const n = document.querySelector('#triageDlg .dec-note'); return n && !n.hidden && document.activeElement?.matches('.dec-why');`);
      t.check('Pressing D opens the Deny note input and focuses it', !!denyOpen);
      await b.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));`);
      await sleep(80);
      t.check('Esc inside Deny note puts the note away without closing Triage', await b.eval(`return Triage.isOpen() && document.querySelector('#triageDlg .dec-note').hidden;`));

      // 3. ArrowRight cycles to the unread reply card; ArrowLeft returns to the approval card.
      await b.eval(`document.getElementById('triageDlg').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));`);
      await sleep(100);
      const second = await b.eval(`return { count: document.getElementById('trCount').textContent, hasReply: !!document.getElementById('trReply'), title: document.querySelector('#triageDlg .tr-title')?.textContent || '' };`);
      t.check('ArrowRight skips forward to the unread reply card with quick reply box',
        second.count === '2 of 2' && second.hasReply && /Tavern brawl/.test(second.title), second);

      // 4. Quick reply sends directly via /api/chat/send and advances to remaining approval card.
      await b.eval(`
        const ta = document.getElementById('trReply');
        ta.value = 'Love the three beats — ship it!';
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      `);
      await sleep(320);
      const afterReply = await b.eval(`return { count: document.getElementById('trCount').textContent, title: document.querySelector('#triageDlg .tr-title')?.textContent || '' };`);
      t.check('Enter in Triage quick reply sends via /api/chat/send and advances smoothly',
        calls.some(([p, x]) => p === '/api/chat/send' && x && x.text === 'Love the three beats — ship it!')
        && /Hydroponics/.test(afterReply.title),
        { afterReply, sent: calls.filter(([p]) => p === '/api/chat/send') });

      // 5. Voice approval while Triage is open targets the active Triage card directly via Decision API.
      await b.eval(`
        S.voice.config.confirmRiskyApproval = false;
        await VoiceRouter.route('allow once', { confirmRisky: false });
      `);
      await sleep(320);
      t.check('Voice "allow once" inside Triage posts /api/chat/permission for the active card and reaches All clear',
        calls.some(([p, x]) => p === '/api/chat/permission' && x && x.key === 'k-nutrient' && x.decision === 'allow')
        && await b.eval(`return /All clear/.test(document.getElementById('trCount').textContent) && !!document.querySelector('#triageDlg .tr-empty');`));

      await b.eval(`Triage.close();`);
      await sleep(120);

      // 6. Command Palette lists "Triage what needs you" and Voice "open triage" opens it.
      await b.eval(`openPalette('triage');`);
      await sleep(180);
      t.check('Command Palette exposes Triage what needs you', await b.eval(`return /Triage what needs you/i.test(document.getElementById('palette').textContent);`));
      await b.eval(`closePalette();`);

      await b.eval(`await VoiceRouter.route('open triage', {});`);
      await waitFor(b, 'Triage.isOpen()');
      t.check('Voice command "open triage" opens the Triage Deck', await b.eval(`return Triage.isOpen();`));
      await b.eval(`Triage.close();`);

      // 7. Reduced motion cleanly disables Triage card animations.
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await b.eval(`Triage.open();`);
      await waitFor(b, 'Triage.isOpen()');
      t.check('Triage respects prefers-reduced-motion', await b.eval(`
        const p = document.getElementById('trProgFill');
        return getComputedStyle(p).transitionDuration === '0s' || getComputedStyle(p).transitionProperty === 'none';
      `));
      await b.eval(`Triage.close();`);
    },
  },
  {
    name: 'chat motion & inline diff peeks',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900, gemini: true });
      await waitFor(b, 'window.ChatUI && S.projects && S.projects.length');
      await b.eval(`await openActivity(S.activity[2]);`);
      await waitFor(b, 'ChatUI.isOpen()');

      // 1. Inject Edit tool blocks (both Claude diff shape and Gemini JSON shape) with no git changes bar,
      //    then verify Peek diff button + Ledger click render real colored diff rows in #cPreview!
      const peekCheck = await b.eval(`
        const feed = document.getElementById('cFeed');
        feed.innerHTML = '';
        PARTS.clear(); BLOCKS.clear();
        if (typeof ledgerReset === 'function') ledgerReset();
        C.changedBy = new Map();
        const ed1 = { type: 'tool', id: 'p2-e1', name: 'Edit', summary: 'scripts/bard/songs.lua', detailKind: 'diff', detail: { old: 'local rally = 2', new: 'local rally = 1\\nlocal cap = 1' }, meta: { path: 'scripts/bard/songs.lua', paths: ['scripts/bard/songs.lua'] } };
        const ed2 = { type: 'tool', id: 'p2-e2', name: 'Edit', summary: 'lore/opening.md', detailKind: 'json', detail: JSON.stringify({ TargetContent: 'Old lantern', ReplacementContent: 'Warm starlight lantern' }), meta: { path: 'lore/opening.md', paths: ['lore/opening.md'] } };
        const rd = { type: 'tool', id: 'p2-r1', name: 'Read', summary: 'README.md', detailKind: 'text', detail: '' };
        handle({ kind: 'assistant', mid: 'p2:m1', blocks: [ed1, ed2, rd] });
        handle({ kind: 'tool_result', toolUseId: 'p2-e1', result: { text: 'ok', isError: false, images: [] } });
        handle({ kind: 'tool_result', toolUseId: 'p2-e2', result: { text: 'ok', isError: false, images: [] } });
        handle({ kind: 'tool_result', toolUseId: 'p2-r1', result: { text: 'ok', isError: false, images: [] } });
        handle({ kind: 'result', ok: true, errors: [], text: '' });
        renderLedger();
        const grp = feed.querySelector('.tools');
        const wasFolded = grp.classList.contains('folded');
        grp.querySelector('.tg-sum').click();
        const hasJustOpened = grp.classList.contains('just-opened');
        const peekBtn = feed.querySelector('.tool[data-tool-id="p2-e1"] .t-peek');
        if (peekBtn) peekBtn.click();
        const pv1 = {
          hasAdd: document.querySelectorAll('#cPreview .pv-r.add').length,
          hasDel: document.querySelectorAll('#cPreview .pv-r.del').length,
          head: document.querySelector('#cPreview .pv-t')?.textContent || '',
        };
        const gemLink = document.querySelector('#cLedgerBody [data-pv="lore/opening.md"]');
        if (gemLink) gemLink.click();
        const pv2 = {
          hasAdd: document.querySelectorAll('#cPreview .pv-r.add').length,
          hasDel: document.querySelectorAll('#cPreview .pv-r.del').length,
          text: document.getElementById('cPreview')?.textContent || '',
        };
        closePreview();
        return { wasFolded, hasJustOpened, hasPeekBtn: !!peekBtn, pv1, pv2, closed: !document.getElementById('cPreview').children.length };
      `);
      t.check('Unfolding a step group sets .just-opened for smooth reveal and Edit steps expose Peek diff',
        peekCheck.wasFolded && peekCheck.hasJustOpened && peekCheck.hasPeekBtn, peekCheck);
      t.check('Inline Diff Peek renders colored +/− rows directly from Claude Edit tool diff without requiring git changes bar',
        peekCheck.pv1.hasAdd === 2 && peekCheck.pv1.hasDel === 1 && /songs\.lua/.test(peekCheck.pv1.head), peekCheck.pv1);
      t.check('Ledger file click falls back cleanly to Gemini JSON TargetContent/ReplacementContent inline diff rows',
        peekCheck.pv2.hasAdd === 1 && peekCheck.pv2.hasDel === 1 && /Warm starlight lantern/.test(peekCheck.pv2.text) && peekCheck.closed, peekCheck.pv2);

      // 2. Imperial (saga family) never gets .tools.just-opened reveal animation.
      await b.eval(`Look.set({ theme: 'imperial', mode: 'dark' });`);
      await sleep(250);
      const sagaAnim = await b.eval(`
        const g = document.querySelector('#cFeed .tools');
        const tool = g.querySelector('.tool');
        tool.classList.remove('fresh');
        g.classList.add('just-opened');
        return tool ? getComputedStyle(tool).animationName : 'none';
      `);
      t.check('Imperial keeps 6.20.0 instant step reveal with zero added animation', sagaAnim === 'none', sagaAnim);
      await b.eval(`Look.reset(); ChatUI.close();`);
    },
  },
];
