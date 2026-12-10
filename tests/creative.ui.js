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
];
