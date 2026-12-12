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
      // The account ring beside "as <account>" is drawn (it used to be an empty gap).
      const ringT = await b.eval(`const r = document.querySelector('#triageDlg .tr-where .ring'); if (!r) return null; return { w: r.getBoundingClientRect().width, shadow: getComputedStyle(r).boxShadow };`);
      t.check('Triage card draws the account ring beside "as <account>"', !!ringT && ringT.w >= 6 && ringT.shadow !== 'none', ringT);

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
      const reopened = await b.eval(`
        const dialog = document.getElementById('triageDlg');
        const closed = new Promise(resolve => dialog.addEventListener('close', () => resolve(true), { once: true }));
        Triage.close();
        Triage.open();
        const delivered = await Promise.race([closed, new Promise(resolve => setTimeout(() => resolve(false), 2000))]);
        return { delivered, visible: dialog.open, active: Triage.isOpen() };`);
      t.check('a late close event leaves a reopened Triage Deck active', reopened.delivered && reopened.visible && reopened.active, reopened);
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
  {
    name: 'crew polish & mission control grid',
    async run(t) {
      const calls = [];
      const b = await t.open({
        width: 1440,
        height: 900,
        gemini: true,
        crew: true,
        seen: (p, _u, body) => calls.push([p, body]),
      });
      await waitFor(b, 'window.Mission && document.getElementById("board")');

      // 1. Live grid button in At work header + Ctrl+Shift+G opens Mission Control Grid.
      t.check('At work header offers Live grid trigger', await b.eval(`return !!document.querySelector('#secWork [data-mission-open]');`));
      await b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'G', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));`);
      await waitFor(b, 'Mission.isOpen() && document.querySelectorAll("#missionDlg .mc-tile").length >= 3');

      const gridState = await b.eval(`
        const d = document.getElementById('missionDlg');
        const tiles = [...d.querySelectorAll('.mc-tile')];
        return {
          open: d.open,
          count: tiles.length,
          hasNeeds: tiles.some(x => x.classList.contains('needs')),
          hasWorking: tiles.some(x => x.classList.contains('working')),
          hasReply: tiles.some(x => x.classList.contains('reply')),
          filters: [...d.querySelectorAll('[data-mc-filter]')].map(x => x.dataset.mcFilter),
        };
      `);
      t.check('Mission Control Grid renders waiting, working, and ready agent tiles side by side with filters',
        gridState.open && gridState.count >= 3 && gridState.hasNeeds && gridState.hasWorking && gridState.hasReply && gridState.filters.includes('needs') && gridState.filters.includes('working'),
        gridState);
      const mcPolish = await b.eval(`
        const d = document.getElementById('missionDlg');
        const r = d.querySelector('.mc-t-where .ring');
        const seen = d.querySelector('[data-mc="seen"]');
        const chips = [...d.querySelectorAll('[data-mc-filter]')].map(x => ({ k: x.dataset.mcFilter, t: x.textContent }));
        return { ring: r ? { w: r.getBoundingClientRect().width, shadow: getComputedStyle(r).boxShadow } : null, seen: seen && seen.getAttribute('aria-label'), chips };
      `);
      t.check('Mission Control tiles draw the account ring beside "as <account>"', !!mcPolish.ring && mcPolish.ring.w >= 6 && mcPolish.ring.shadow !== 'none', mcPolish.ring);
      t.check('Mission Control "Mark as read" icon button has an accessible name', mcPolish.seen === 'Mark as read', mcPolish.seen);
      const provChips = mcPolish.chips.filter(c => ['claude', 'codex', 'gemini', 'cursor'].includes(c.k));
      t.check('Mission Control offers assistant chips only to tell two or more apart, each with its count',
        (provChips.length === 0 || provChips.length >= 2) && provChips.every(c => /\\(\\d+\\)$/.test(c.t)), mcPolish.chips);

      // 2. Filter chip narrows grid cleanly; inline Allow, Stop, and quick reply work directly inside tiles.
      await b.eval(`document.querySelector('#missionDlg [data-mc-filter="working"]').click();`);
      await sleep(80);
      t.check('Working filter shows only active working tiles', await b.eval(`
        const tiles = [...document.querySelectorAll('#missionDlg .mc-tile')];
        return tiles.length >= 1 && tiles.every(x => x.classList.contains('working'));
      `));
      await b.eval(`document.querySelector('#missionDlg [data-mc="stop"]')?.click();`);
      await sleep(140);
      t.check('Stop inside a Mission Control working tile posts /api/chat/interrupt', calls.some(([p]) => p === '/api/chat/interrupt'));

      await b.eval(`document.querySelector('#missionDlg [data-mc-filter="all"]').click();`);
      await sleep(80);
      await b.eval(`
        const f = document.querySelector('#missionDlg form.mc-qr');
        if (f) { f.querySelector('input').value = 'Ship the brawl tweaks'; f.requestSubmit(); }
      `);
      await sleep(160);
      t.check('Inline quick message in a Mission Control tile posts /api/chat/send',
        calls.some(([p, x]) => p === '/api/chat/send' && x && x.text === 'Ship the brawl tweaks'));

      await b.eval(`document.querySelector('#missionDlg [data-p="allow"]')?.click();`);
      await sleep(160);
      t.check('Inline Allow inside Mission Control posts /api/chat/permission',
        calls.some(([p, x]) => p === '/api/chat/permission' && x && x.decision === 'allow'));

      const sagaChips = await b.eval(`Look.set({ theme: 'imperial' }); Mission.close(); Mission.open('all'); await new Promise(r => setTimeout(r, 200));
        const chips = [...document.querySelectorAll('#missionDlg [data-mc-filter]')].map(x => ({ k: x.dataset.mcFilter, t: x.textContent }));
        Mission.close(); Look.reset(); await new Promise(r => setTimeout(r, 200)); Mission.open('all'); return chips;`);
      t.check('Imperial keeps Mission control’s assistant chips as they were', sagaChips.some(c => c.k === 'claude' && c.t === 'Claude'), sagaChips);
      await b.eval(`Mission.close();`);
      await sleep(100);

      // 3. Command Palette & Voice open Mission Control.
      await b.eval(`openPalette('mission control');`);
      await sleep(150);
      t.check('Command Palette exposes Mission control grid', await b.eval(`return /Mission control grid/i.test(document.getElementById('palette').textContent);`));
      await b.eval(`closePalette();`);
      await b.eval(`await VoiceRouter.route('open mission control', {});`);
      await waitFor(b, 'Mission.isOpen()');
      t.check('Voice command "open mission control" opens the Live Grid', await b.eval(`return Mission.isOpen();`));
      await b.eval(`Mission.close();`);

      // 4. Gemini chat cross-review buttons + visual crew handoff divider between providers.
      await b.eval(`
        const p = S.projects.find(x => x.name === 'Starfall Tavern');
        const g = p.sessions.find(s => s.provider === 'gemini');
        await ChatUI.open(g);
      `);
      await waitFor(b, 'ChatUI.isOpen()');
      const crewUi = await b.eval(`
        const feed = document.getElementById('cFeed');
        feed.innerHTML = '';
        PARTS.clear(); BLOCKS.clear();
        C.provider = 'gemini';
        C.key = C.key || 'k-gem-demo';
        handle({ kind: 'assistant', mid: 'p3:g1', blocks: [{ type: 'tool', id: 'p3-e1', name: 'Edit', summary: 'lore/opening.md', meta: { path: 'lore/opening.md', paths: ['lore/opening.md'] } }, { type: 'text', text: 'Updated opening.' }] });
        handle({ kind: 'assistant', mid: 'p3:c1', blocks: [{ type: 'text', text: 'Reviewed opening.' }] }, 'comp');
        const gemTurn = feed.querySelector('.turn[data-prov="gemini"]');
        const handoff = feed.querySelector('.crew-handoff');
        return {
          hasReviewCodex: !!(gemTurn && gemTurn.querySelector('[data-c="review"]:not([data-by])')),
          hasReviewClaude: !!(gemTurn && gemTurn.querySelector('[data-c="review"][data-by="claude"]')),
          handoffFrom: handoff ? handoff.dataset.from : null,
          handoffTo: handoff ? handoff.dataset.to : null,
          fixer: typeof fixerOf === 'function' ? fixerOf({ by: 'codex' }) : null,
        };
      `);
      t.check('Gemini replies offer Review with Codex & Review with Claude, fix hands back to Gemini, and crew handoffs show a visual divider',
        crewUi.hasReviewCodex && crewUi.hasReviewClaude && crewUi.fixer === 'gemini' && crewUi.handoffFrom === 'gemini' && crewUi.handoffTo && crewUi.handoffTo !== 'gemini',
        crewUi);
      await b.eval(`ChatUI.close();`);
    },
  },
  {
    name: 'voice 2.0 briefings & inline wave',
    async run(t) {
      const b = await t.open({ width: 1440, height: 900, desktopStub: {} });
      await waitFor(b, 'window.VoiceUI && window.VoiceRouter && window.VoiceDigest && S.voice');

      // 1. Voice "catch me up" speaks + flashes briefing headline and raises toast with "Open triage".
      await b.eval(`await VoiceUI.handleTranscript('Catch me up', 25, 'ptt');`);
      await waitFor(b, '!document.getElementById("voiceHud").hidden');
      const briefState = await b.eval(`
        const hudT = document.getElementById('vcHudTitle')?.textContent || '';
        const hudS = document.getElementById('vcHudSub')?.textContent || '';
        const toastEl = document.getElementById('toast');
        const toastAct = toastEl ? toastEl.querySelector('.toast-act')?.textContent : '';
        return { hudT, hudS, toastText: toastEl?.textContent || '', toastAct };
      `);
      t.check('Voice "Catch me up" flashes status briefing HUD and offers Open triage toast action',
        /need your OK/i.test(briefState.hudT) && /working/i.test(briefState.hudT) && briefState.toastAct === 'Open triage',
        briefState);

      // Command Palette exposes "Catch me up (status briefing)".
      await b.eval(`openPalette('catch me up');`);
      await sleep(140);
      t.check('Command Palette lists Catch me up (status briefing)', await b.eval(`return /Catch me up/i.test(document.getElementById('palette').textContent);`));
      await b.eval(`closePalette();`);

      // 2. Inline reactive voice waveform inside V6 Home launcher (.v6-l-box) AND chat composer (.c-box).
      await b.eval(`
        V6.set(true); renderHub();
        window.__origStart = VoiceAudio.start;
        window.__origStop = VoiceAudio.stop;
        window.__onLvl = null;
        VoiceAudio.start = async opts => { window.__onLvl = opts && opts.onLevel; return true; };
        VoiceAudio.stop = async () => new Uint8Array(0);
      `);
      await waitFor(b, 'document.querySelector(".v6-l-box")');

      try {
        await b.eval(`await VoiceUI.beginListening('home');`);
        await waitFor(b, 'document.querySelector(".v6-l-box > .vc-inline-wave:not([hidden])")');
        const homeWave = await b.eval(`
          if (window.__onLvl) window.__onLvl(0.85);
          const box = document.querySelector('.v6-l-box');
          const strip = box.querySelector(':scope > .vc-inline-wave');
          const heights = [...strip.querySelectorAll('.vc-iw-bars i')].map(el => parseInt(el.style.height || '0', 10));
          return { listeningCls: box.classList.contains('vc-listening'), state: strip.dataset.state, maxH: Math.max(...heights), hasCancel: !!strip.querySelector('[data-vc-iw="cancel"]'), hudHidden: document.getElementById('voiceHud').hidden };
        `);
        t.check('Active listening on V6 Home mounts reactive inline waveform inside .v6-l-box without a duplicate floating HUD',
          homeWave.listeningCls && homeWave.state === 'listening' && homeWave.maxH >= 10 && homeWave.hasCancel && homeWave.hudHidden, homeWave);

        await b.eval(`document.querySelector('.v6-l-box .vc-inline-wave [data-vc-iw="cancel"]').click();`);
        await waitFor(b, 'VoiceUI.state().mode === "idle"');
        t.check('Cancel inside Home inline waveform hides strip and clears .vc-listening', await b.eval(`
          const box = document.querySelector('.v6-l-box');
          const strip = box.querySelector(':scope > .vc-inline-wave');
          return !box.classList.contains('vc-listening') && (!strip || strip.hidden);
        `));

        // Now inside an open chat (.c-box).
        await b.eval(`await openActivity(S.activity[0]);`);
        await waitFor(b, 'ChatUI.isOpen() && document.querySelector("#cCompose .c-box")');
        await b.eval(`await VoiceUI.beginListening('chat');`);
        await waitFor(b, 'document.querySelector("#cCompose .c-box > .vc-inline-wave:not([hidden])")');
        const chatWave = await b.eval(`
          if (window.__onLvl) window.__onLvl(0.9);
          const box = document.querySelector('#cCompose .c-box');
          const strip = box.querySelector(':scope > .vc-inline-wave');
          const heights = [...strip.querySelectorAll('.vc-iw-bars i')].map(el => parseInt(el.style.height || '0', 10));
          return { listeningCls: box.classList.contains('vc-listening'), state: strip.dataset.state, maxH: Math.max(...heights), hasDone: !strip.querySelector('[data-vc-iw="stop"]').hidden };
        `);
        t.check('Active listening in a chat mounts reactive inline waveform inside #cCompose .c-box with Done & Cancel',
          chatWave.listeningCls && chatWave.state === 'listening' && chatWave.maxH >= 10 && chatWave.hasDone, chatWave);

        // Reduced motion stops inline wave dot animation cleanly.
        await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        t.check('Inline waveform respects prefers-reduced-motion', await b.eval(`
          const dot = document.querySelector('#cCompose .vc-iw-dot');
          return dot && getComputedStyle(dot).animationName === 'none';
        `));
        await b.eval(`await VoiceUI.cancelAll(); ChatUI.close();`);
      } finally {
        await b.eval(`
          if (window.__origStart) VoiceAudio.start = window.__origStart;
          if (window.__origStop) VoiceAudio.stop = window.__origStop;
        `).catch(() => {});
      }
    },
  },
  {
    name: 'v6 peeks & fluid transitions',
    async run(t) {
      const b = await t.open({ width: 1440, height: 1100 });
      await waitFor(b, 'typeof V6 === "object" && typeof V6Peek === "object" && document.getElementById("nav")');
      await b.eval(`V6.set(true); S.navFold.delete('projects'); S.navFold.delete('recent'); renderNav();`);
      await sleep(300);

      // 1. Hovering a Project row in V6 sidebar shows project peek with recent chats & Open project / New chat buttons.
      const projRow = await b.eval(`
        const el = document.querySelector('#nav .nav-i[data-view="folder"][data-cwd]');
        el.scrollIntoView({ block: 'center' });
        return { cwd: el.dataset.cwd, name: S.projects.find(p => p.cwd === el.dataset.cwd)?.name || '' };
      `);
      await sleep(100);
      const projPos = await b.eval(`
        const el = document.querySelector('#nav .nav-i[data-view="folder"][data-cwd]');
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      `);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: projPos.x, y: projPos.y });
      await sleep(600);
      const projPeek = await b.eval(`
        const c = document.querySelector('.v6-peek');
        const tipOn = !!document.querySelector('.v6-tip.on');
        return c && {
          on: c.classList.contains('on'),
          title: c.querySelector('.vp-t b')?.textContent || '',
          rows: c.querySelectorAll('.vp-row').length,
          hasOpen: !!c.querySelector('.vp-act [data-peek-proj]'),
          hasNew: !!c.querySelector('.vp-act [data-peek-new]'),
          tipOn,
        };
      `);
      t.check('Hovering a Project row in V6 shows rich project peek without overlapping a native v6-tip',
        projPeek && projPeek.on && projPeek.title === projRow.name && projPeek.rows >= 1 && projPeek.hasOpen && projPeek.hasNew && !projPeek.tipOn,
        projPeek);

      // 2. Hovering a Recent chat row in V6 shows chat details & Continue button.
      const recMeta = await b.eval(`
        const el = document.querySelector('#nav .nav-chat[data-navchat]');
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        return { id: el.dataset.navchat, title: sessionById(el.dataset.navchat)[0]?.title || '' };
      `);
      if (recMeta) {
        await sleep(160);
        const recPos = await b.eval(`
          const el = document.querySelector('#nav .nav-chat[data-navchat]');
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        `);
        await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: recPos.x, y: recPos.y });
        await sleep(600);
        const recPeek = await b.eval(`
          const c = document.querySelector('.v6-peek');
          return c && {
            on: c.classList.contains('on'),
            title: c.querySelector('.vp-t b')?.textContent || '',
            hasContinue: !!c.querySelector('.vp-act [data-peek-chat]'),
          };
        `);
        t.check('Hovering a Recent chat row in V6 shows chat details & Continue button',
          recPeek && recPeek.on && recPeek.title === recMeta.title && recPeek.hasContinue, recPeek);
      }

      // Moving pointer away hides the peek cleanly.
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 });
      await sleep(350);
      t.check('Moving away hides the expanded peek card cleanly', await b.eval(`return !document.querySelector('.v6-peek')?.classList.contains('on');`));

      // Re-hover Project row (re-measuring after any scroll) and click "Open project" inside peek.
      await b.eval(`document.querySelector('#nav .nav-i[data-view="folder"][data-cwd]').scrollIntoView({ block: 'center' });`);
      await sleep(120);
      const projPos2 = await b.eval(`
        const el = document.querySelector('#nav .nav-i[data-view="folder"][data-cwd]');
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      `);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: projPos2.x, y: projPos2.y });
      await sleep(600);
      await b.eval(`document.querySelector('.v6-peek .vp-act [data-peek-proj]').click();`);
      await waitFor(b, 'S.view === "folder" && !!document.querySelector("#wpHero")');
      t.check('Open project inside project peek navigates to that project cleanly', await b.eval(`return S.view === 'folder' && S.folder === ${JSON.stringify(projRow.cwd)};`));

      // 3. Split View divider & pane entrance work cleanly in V6 and stay zero-motion in Imperial (saga).
      await b.eval(`await openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen()');
      await b.eval(`openBeside({ key: S.activity[1].key, sessionId: S.activity[1].sessionId, title: S.activity[1].title });`);
      await waitFor(b, 'Split.panes.length === 1 && !document.getElementById("cSplit").hidden');
      const splitV6 = await b.eval(`
        const bar = document.getElementById('cSplitBar');
        const frame = document.querySelector('#cSplit iframe');
        return {
          splitCls: document.getElementById('chat').classList.contains('split'),
          barVisible: !bar.hidden,
          paneAnim: frame ? getComputedStyle(frame).animationName : 'none',
        };
      `);
      t.check('V6 Split View renders side-by-side pane with smooth GPU entrance animation',
        splitV6.splitCls && splitV6.barVisible && splitV6.paneAnim === 'split-pane-in', splitV6);

      // Imperial keeps zero added Split View entrance animation.
      await b.eval(`Look.set({ theme: 'imperial', mode: 'dark' });`);
      await sleep(200);
      const splitSaga = await b.eval(`
        const frame = document.querySelector('#cSplit iframe');
        return frame ? getComputedStyle(frame).animationName : 'none';
      `);
      t.check('Imperial keeps Split View free of added entrance animation', splitSaga === 'none', splitSaga);

      await b.eval(`closeSplit(); Look.reset(); ChatUI.close();`);
    },
  },
];
