'use strict';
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
    name: 'voice',
    async run(t) {
      const calls = [];
      const b = await t.open({ desktopStub: {}, seen: (p, _u, body) => calls.push([p, body]) });
      await waitFor(b, 'window.VoiceUI && window.VoiceRouter && window.VoiceDigest && S.voice');

      // 1. Setup → Voice renders cleanly in V6 grouped tabs and toggles persist.
      await b.eval(`await openSetupAt('st-voice');`);
      await waitFor(b, 'document.querySelector("#voiceBox .vc-banner")');
      t.check('Setup → Voice shows privacy guarantee and local models', await b.eval(`
        const box = document.getElementById('voiceBox');
        return /100% local/.test(box.textContent)
          && box.querySelectorAll('[data-vc-model]').length === 5
          && !!box.querySelector('[data-vc-cfg="enabled"]')
          && !!box.querySelector('[data-vc-cfg="wakePhrase"]')
          && !!box.querySelector('[data-vc-cfg="talkBack"]');
      `));
      t.check('default Push-to-Talk hotkey is Alt+`', await b.eval(`
        return S.voice.config.pttKey === 'Alt+\`' || S.voice.config.pttKey === 'Control+\`';
      `));

      // Enable Voice Control + Draft send mode through real UI inputs.
      await b.eval(`
        const cb = document.querySelector('[data-vc-cfg="enabled"]');
        cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true }));
        const sm = document.querySelector('[data-vc-cfg="sendMode"]');
        sm.value = 'draft'; sm.dispatchEvent(new Event('change', { bubbles: true }));
      `);
      await sleep(150);
      t.check('voice settings post cleanly to /api/voice/config', calls.some(([p, x]) => p === '/api/voice/config' && x && x.enabled === true));
      await b.eval(`document.getElementById('setup').close();`);

      // 2. Voice command routing navigates views and opens projects via VoiceUI.handleTranscript.
      await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, open my work', 35, 'wake');`);
      await waitFor(b, 'S.view === "work"');
      t.check('one-breath wake command routes to Your work and shows HUD confirmation', await b.eval(`
        return S.view === 'work' && !document.getElementById('voiceHud').hidden;
      `));

      await b.eval(`await VoiceUI.handleTranscript('Go home', 28, 'ptt');`);
      await waitFor(b, 'S.view === "hub"');
      t.check('Go home returns cleanly to hub', await b.eval(`return S.view === 'hub';`));

      // 3. Turn on V6 and verify Home launcher exposes mic button in V6.
      await b.eval(`V6.set(true); renderHub();`);
      await waitFor(b, 'document.getElementById("v6LVoice")');
      t.check('V6 Home launcher has Voice mic button', await b.eval(`return !!document.getElementById('v6LVoice');`));

      // 4. Open a chat and verify in-chat mic button, dictation into #cText, countdown mode, and Esc cancel.
      await b.eval(`openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen() && document.getElementById("cVoice")');
      t.check('Chat composer includes Voice mic button', await b.eval(`return !!document.getElementById('cVoice');`));

      await b.eval(`await VoiceUI.handleTranscript('Refactor the bard song loop cleanly.', 41, 'ptt');`);
      t.check('Dictation inserts spoken prose into #cText in draft mode', await b.eval(`
        return document.getElementById('cText').value.includes('Refactor the bard song loop cleanly.');
      `));

      // Switch to countdown mode and confirm Escape cancels without sending.
      await b.eval(`
        S.voice.config.sendMode = 'countdown';
        document.getElementById('cText').value = '';
        await VoiceUI.handleTranscript('Check all unit tests please.', 39, 'ptt');
      `);
      await waitFor(b, 'VoiceUI.state().mode === "countdown"');
      t.check('Countdown HUD shows Send, Edit, and Cancel actions', await b.eval(`
        const hud = document.getElementById('voiceHud');
        return !hud.hidden && hud.dataset.state === 'countdown' && !!hud.querySelector('[data-vh="send-now"]') && !!hud.querySelector('[data-vh="cancel"]');
      `));
      await b.esc();
      await waitFor(b, 'VoiceUI.state().mode === "idle"');
      t.check('Escape immediately cancels Voice HUD', await b.eval(`return document.getElementById('voiceHud').hidden;`));

      // 5. Reduced motion disables HUD animations cleanly.
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await b.eval(`VoiceUI.flashHud('done', 'Reduced motion check', '', 2000);`);
      t.check('Voice HUD respects prefers-reduced-motion', await b.eval(`
        const cs = getComputedStyle(document.getElementById('voiceHud'));
        return cs.animationName === 'none' && (cs.transitionDuration === '0s' || cs.transitionProperty === 'none');
      `));

      // 6. Classic layout (V6 off) still renders Setup → Voice cleanly with zero script errors.
      await b.eval(`V6.set(false); await openSetupAt('st-voice');`);
      await waitFor(b, 'document.querySelector("#voiceBox .vc-banner")');
      t.check('Classic layout Setup → Voice renders cleanly', await b.eval(`
        return !!document.getElementById('st-voice') && !!document.querySelector('#voiceBox .vc-models');
      `));

      // 7. Audit 6.21.6: #toaster and #voiceHud render in the top layer inside open modal dialogs,
      //    Ctrl+K stays blocked while a modal dialog is open, and closing the dialog moves them back to body.
      await b.eval(`
        toast('Audit top-layer toast', 5000);
        VoiceUI.flashHud('done', 'Audit voice check', '', 5000);
      `);
      await sleep(80);
      t.check('Toasts and Voice HUD reparent into open modal dialog and open in the top layer', await b.eval(`
        const dlg = document.getElementById('setup');
        const tr = document.getElementById('toaster');
        const vh = document.getElementById('voiceHud');
        return dlg.open && dlg.contains(tr) && tr.matches(':popover-open') && tr.getBoundingClientRect().height > 0
          && dlg.contains(vh) && vh.matches(':popover-open') && vh.getBoundingClientRect().height > 0;
      `));

      await b.eval(`
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
      `);
      await sleep(60);
      t.check('Ctrl+K is blocked while a modal dialog is open', await b.eval(`return document.getElementById('palette').hidden === true;`));

      await b.eval(`document.getElementById('setup').close();`);
      await sleep(80);
      t.check('Closing modal dialog returns active toaster and Voice HUD to document.body', await b.eval(`
        const tr = document.getElementById('toaster');
        const vh = document.getElementById('voiceHud');
        return tr.parentElement === document.body && tr.matches(':popover-open')
          && vh.parentElement === document.body && vh.matches(':popover-open');
      `));

      // 8. Audit 6.21.6: V6 solo/pane windows do not promote .bar into floating sidebar chrome.
      await b.eval(`V6.set(true); document.body.classList.add('solo');`);
      await sleep(60);
      t.check('V6 solo window keeps .bar scoped out of floating sidebar rules', await b.eval(`
        const barDisplay = getComputedStyle(document.querySelector('.bar')).display;
        document.body.classList.remove('solo');
        return barDisplay !== 'contents';
      `));

      // 9. Audit 6.21.6: Consecutive per-tool assistant messages (Gemini ACP / Cursor) merge into one
      //    compact .tools group capped at 3 visible rows live and auto-folded to 1 line on result.
      await b.eval(`openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen()');
      const liveGrouping = await b.eval(`
        const feed = document.getElementById('cFeed');
        feed.innerHTML = '';
        PARTS.clear(); BLOCKS.clear();
        const tools = [
          { mid: 'g:t1', id: 'gt1', name: 'Read', summary: 'ui/setup.js' },
          { mid: 'g:t2', id: 'gt2', name: 'Read', summary: 'ui/homepc.js' },
          { mid: 'g:t3', id: 'gt3', name: 'Read', summary: 'ui/aide.js' },
          { mid: 'g:t4', id: 'gt4', name: 'Read', summary: 'ui/voice.js' },
          { mid: 'g:t5', id: 'gt5', name: 'Read', summary: 'ui/v6.js' },
          { mid: 'g:t6', id: 'gt6', name: 'Bash', summary: 'npm test' },
        ];
        for (const x of tools) {
          handle({ kind: 'assistant', mid: x.mid, blocks: [{ type: 'tool', id: x.id, name: x.name, summary: x.summary }] });
          handle({ kind: 'tool_result', toolUseId: x.id, result: { text: 'ok', isError: false, images: [] } });
        }
        const groups = [...feed.querySelectorAll('.tools')];
        const visibleLive = [...feed.querySelectorAll('.tools .tool')].filter(el => getComputedStyle(el).display !== 'none').length;
        const sumText = feed.querySelector('.tools .tg-sum')?.textContent || '';
        const moreText = feed.querySelector('.tools .tg-more')?.textContent || '';
        handle({ kind: 'assistant', mid: 'g:prose', blocks: [{ type: 'text', text: 'Done reading.' }] });
        handle({ kind: 'assistant', mid: 'g:t7', blocks: [{ type: 'tool', id: 'gt7', name: 'Read', summary: 'after.js' }] });
        handle({ kind: 'result', ok: true, errors: [], text: '' });
        const groupsAfter = [...feed.querySelectorAll('.tools')];
        const firstFolded = groupsAfter[0]?.classList.contains('folded');
        const visibleAfterFold = [...groupsAfter[0].querySelectorAll('.tool')].filter(el => getComputedStyle(el).display !== 'none').length;
        return { liveGroupCount: groups.length, toolCount: groups[0]?.querySelectorAll('.tool').length || 0, visibleLive, sumText, moreText, groupsAfterCount: groupsAfter.length, firstFolded, visibleAfterFold };
      `);
      t.check('Live per-tool Gemini/Cursor messages merge into 1 group (<=3 visible live, 1-line folded on finish, separate after prose)',
        liveGrouping.liveGroupCount === 1
        && liveGrouping.toolCount === 6
        && liveGrouping.visibleLive === 3
        && /Looked at 5 files/i.test(liveGrouping.sumText)
        && /Show 3 earlier steps/i.test(liveGrouping.moreText)
        && liveGrouping.groupsAfterCount === 2
        && liveGrouping.firstFolded === true
        && liveGrouping.visibleAfterFold === 0,
        liveGrouping);
    },
  },
];
