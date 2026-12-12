'use strict';
const { sleep } = require('./browser');
const demo = require('./demo');

async function waitFor(b, expr) {
  for (let i = 0; i < 80; i++) {
    if (await b.eval(`return !!(${expr})`)) return;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for: ${expr}`);
}

// Home with its chat cards in view (in a chat, the new look's sidebar keeps its chats below the fold at test size).
async function homeCards(b) {
  await b.eval(`if (ChatUI.isOpen()) ChatUI.close(); go('hub'); renderHub();`);
  await waitFor(b, '!ChatUI.isOpen() && document.querySelector("#awaitList > [data-k]")');
  await b.eval(`document.getElementById('awaitList').scrollIntoView({ block: 'start' })`);
  await sleep(600);
}

module.exports = [
  {
    name: 'voice pauses',
    async run(t) {
      const b = await t.open({ desktopStub: {} });
      await waitFor(b, 'window.VoiceUI && window.VoiceRouter && S.voice');
      await b.eval(`await openSetupAt('st-voice')`);
      await waitFor(b, 'document.querySelector("#voiceBox .vc-banner")');
      await sleep(550);
      await b.eval(`document.querySelector('[data-vc-cfg="pauseSec"]')?.scrollIntoView({ block: 'center', behavior: 'instant' });`);
      await sleep(150);
      await t.shot(b, 'setup');
      const pref = await b.eval(`
        const sel = document.querySelector('[data-vc-cfg="pauseSec"]');
        if (!sel) return false;
        const def = sel.value;
        sel.value = '0'; sel.dispatchEvent(new Event('change', { bubbles: true }));
        for (let i = 0; i < 30 && S.voice.config.pauseSec !== 0; i++) await new Promise(r => setTimeout(r, 50));
        return def === '3' && S.voice.config.pauseSec === 0;`);
      t.check('Voice defaults to a three-second pause and can wait for Done', pref);
      await b.eval(`document.getElementById('setup').close(); V6.set(true); renderHub()`);
      await waitFor(b, 'document.getElementById("v6LText")');
      await sleep(250);
      // A fake mic and recognizer. Silence is measured in captured samples so a
      // slow response cannot advance a deadline while speech is waiting in the queue.
      await b.eval(`
        const v = window.testVoice = { calls: [], reply: {}, full: '', sent: 0 };
        v.mode = () => VoiceUI.state().mode;
        v.begin = async (pauseSec = 3, src = 'toggle') => {
          await VoiceUI.cancelAll();
          v.calls.length = 0;
          Object.assign(S.voice.config, { enabled: true, pauseSec, chimes: false, sendMode: 'instant' });
          S.voice.install.canTranscribe = S.voice.install.canVad = true;
          VoiceUI.onStatus(S.voice);
          return VoiceUI.beginListening(src);
        };
        VoiceAudio.start = async o => { v.chunk = o.onChunk; };
        VoiceAudio.stop = async () => new Uint8Array(8000);
        VoiceRouter.route = async text => { v.calls.push(text); return { handled: true }; };
        const real = window.fetch;
        window.fetch = async (url, opt) => {
          if (!String(url).startsWith('/api/voice/')) return real(url, opt);
          if (url.includes('/chunk')) return v.reply === 'lost' ? Response.error() : Response.json(await v.reply);
          if (url.includes('/transcribe')) return Response.json({ text: v.full });
          return Response.json({ ok: true });
        };
        v.feed = async (response, ms = 128) => {
          v.reply = response;
          v.chunk?.(new Uint8Array(ms * 32));
          await new Promise(r => setTimeout(r, 8));
        };
        v.end = text => v.feed({ ended: true, text });
        v.silent = ms => v.feed({ ended: false, speech: false }, ms);
      `);
      const inspect = code => b.eval(`const v = testVoice; ${code}`);
      const resumed = await inspect(`
        await v.begin(); await v.end('new chat to fix');
        await v.silent(1800);
        const held = v.mode() === 'listening' && !v.calls.length;
        await v.feed({ speech: true }); await v.end('the project list');
        await v.silent(700);
        const reset = v.mode() === 'listening' && !v.calls.length;
        await v.silent(1750);
        return { held, reset, calls: v.calls };`);
      t.check('a pause in a command waits for the rest and routes once after fresh silence', resumed.held && resumed.reset && resumed.calls.join('|') === 'new chat to fix the project list', resumed);
      const delayed = await inspect(`
        await v.begin(5, 'wake'); await v.end('Hey Switcher, start a task');
        await v.silent(3000);
        let release;
        await v.feed(new Promise(r => { release = r; }), 1800);
        await v.feed({speech: true});
        release({ speech: false });
        await new Promise(r => setTimeout(r, 40));
        const held = !v.calls.length && v.mode() === 'listening';
        await v.end('after lunch'); await v.silent(4500);
        return { held, calls: v.calls };`);
      t.check('a delayed response cannot submit over queued speech after the wake word', delayed.held && delayed.calls.join('|') === 'start a task after lunch', delayed);
      t.check('a separate wake phrase does not become part of the command', await inspect(`
        await v.begin(3, 'wake'); await v.end('hey switcher'); await v.silent(4000);
        if (v.calls.length || v.mode() !== 'listening') return false;
        await v.end('show my work'); await v.silent(2400);
        return v.calls.join('|') === 'show my work';`));
      t.check('Done uses the whole recording once, even during a pause', await inspect(`
        await v.begin(); await v.end('partial'); v.full = 'whole command';
        await VoiceUI.finishListening(); return v.calls.join('|') === v.full;`));
      t.check('manual mode never routes a fragment on silence', await inspect(`
        await v.begin(0); await v.end('partial'); await v.silent(10000);
        if (v.mode() !== 'listening' || v.calls.length) return false;
        v.full = 'manual command'; await VoiceUI.toggleListening(); return v.calls.join('|') === v.full;`));
      t.check('cancel discards an unfinished command before the next recording', await inspect(`
        await v.begin(); await v.end('old command'); await VoiceUI.cancelAll();
        if (v.calls.length) return false;
        await v.begin(); await v.end('new command'); await v.silent(2400);
        return v.calls.join('|') === 'new command';`));
      t.check('a failed chunk requires Done and re-transcribes the entire recording', await inspect(`
        await v.begin(); await v.end('send'); await v.feed('lost');
        await v.silent(5000);
        if (v.calls.length || v.mode() !== 'listening') return false;
        v.full = 'send it tomorrow'; await VoiceUI.finishListening();
        return v.calls.join('|') === v.full;`));
      t.check('a stale decoder reply cannot run a command after Escape', await inspect(`
        await v.begin(); let reply;
        await v.feed(new Promise(r => { reply = r; })); await VoiceUI.cancelAll();
        reply({ ended: true, text: 'discard me' }); await new Promise(r => setTimeout(r, 40));
        return v.mode() === 'idle' && !v.calls.length;`));
      t.check('a recording time limit keeps the text for review without running a task', await inspect(`
        const timer = window.setTimeout;
        let stop;
        window.setTimeout = (fn, ms, ...args) => ms === 110000 ? (stop = fn, 0) : timer(fn, ms, ...args);
        try { await v.begin(0); } finally { window.setTimeout = timer; }
        v.full = 'new chat to do this later';
        stop(); await new Promise(r => setTimeout(r, 60));
        return !v.calls.length && document.getElementById('v6LText')?.value.includes(v.full);`));
      t.check('pressing the mic during a countdown continues dictation instead of sending', await inspect(`
        await v.begin(); await VoiceUI.cancelAll();
        S.voice.config.sendMode = 'countdown';
        VoiceRouter.route = async () => ({ handled: false });
        V6Home.launch = async () => { v.sent++; };
        await VoiceUI.handleTranscript('need to add another detail', 10, 'toggle');
        const before = v.mode(); await VoiceUI.toggleListening('toggle');
        const after = v.mode(); await VoiceUI.cancelAll();
        return before === 'countdown' && after === 'listening' && !v.sent;`));
      t.check('correcting dictated text stops the send countdown and leaves the edit in place', await inspect(`
        await VoiceUI.handleTranscript('send this tomorrow', 10, 'toggle');
        const box = document.getElementById('v6LText');
        box.value += ' afternoon'; box.dispatchEvent(new Event('input', {bubbles: true}));
        const mode = v.mode(); await VoiceUI.cancelAll();
        return mode !== 'countdown' && !v.sent && box.value.endsWith('tomorrow afternoon');`));
      t.check('with no composer at the time limit, the entire note remains available for copying', await inspect(`
        V6.set(false); renderHub();
        const timer = window.setTimeout;
        let stop;
        window.setTimeout = (fn, ms, ...args) => ms === 110000 ? (stop = fn, 0) : timer(fn, ms, ...args);
        try { await v.begin(0); } finally { window.setTimeout = timer; }
        v.full = 'Keep this entire voice note. '.repeat(12);
        stop(); await new Promise(r => setTimeout(r, 100));
        const note = document.querySelector('dialog[open] textarea[readonly]');
        const ok = !v.sent && note?.value === v.full.trim();
        note?.closest('dialog').close();
        return !!ok;`));
    },
  },
  {
    name: 'voice',
    async run(t) {
      const calls = [];
      // The stand-in attaches every open chat as the same one: here each attaches as itself, so voice can move between them.
      const open = (await demo.activityBody()).list;
      const attachAs = key => { const x = open.find(y => y.key === key && y.source === 'app' && !y.parentKey && y.key !== 'k-bard'); return x && { body: { key: x.key, provider: x.provider || 'claude', sessionId: x.sessionId, cwd: x.cwd, title: x.title, folder: x.folder, accountId: x.accountId, accountName: x.accountName, state: 'ready', startedAt: new Date().toISOString(), permissionMode: 'default', modes: null, model: 'opus', resolvedModel: 'claude-opus-5-5', effort: 'high', models: [], efforts: [], companionKey: null, parentKey: null } }; };
      const b = await t.open({ desktopStub: {}, seen: (p, _u, body) => calls.push([p, body]), respond: (p, _q, body) => (p === '/api/chat/attach' && body ? attachAs(body.key) : null) });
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
      await b.eval(`await openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen() && document.getElementById("cVoice")');
      t.check('Chat composer includes Voice mic button', await b.eval(`return !!document.getElementById('cVoice');`));

      await b.eval(`await VoiceUI.handleTranscript('Refactor the bard song loop cleanly.', 41, 'ptt');`);
      t.check('Dictation inserts spoken prose into #cText in draft mode', await b.eval(`
        return document.getElementById('cText').value.includes('Refactor the bard song loop cleanly.');
      `));

      // Commands said to Switcher from inside a chat act on other chats; nothing lands in the one it was said in.
      const here = await b.eval(`const o = S.activity.find(x => x.key === C.key); const other = S.activity.find(x => x.key !== C.key && x.source === 'app' && !x.parentKey && x.title); document.getElementById('cText').value = ''; return { key: C.key, cwd: C.info && C.info.cwd, other: other && { key: other.key, title: other.title } }`);
      t.check('the demo has a second chat to talk to', !!(here.other && here.key), here);
      await b.eval(`await VoiceUI.handleTranscript(${JSON.stringify(`Hey Switcher, send a message to the ${here.other.title} chat saying the spawn point moved.`)}, 40, 'wake');`);
      await waitFor(b, `ChatUI.isOpen() && C.key === ${JSON.stringify(here.other.key)} && /the spawn point moved/.test(document.getElementById('cText').value)`);
      t.check('“send a message to <chat> saying …” opens that chat and puts the words there', await b.eval(`return C.key === ${JSON.stringify(here.other.key)} && document.getElementById('cText').value.includes('the spawn point moved')`));
      await b.eval(`document.getElementById('cText').value = ''; await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `ChatUI.isOpen() && C.key === ${JSON.stringify(here.key)}`);
      t.check('and the chat it was said in got none of it', await b.eval(`return !document.getElementById('cText').value.includes('spawn point')`));

      await b.eval(`await VoiceUI.handleTranscript(${JSON.stringify(`Hey Switcher, open the ${here.other.title} chat.`)}, 30, 'wake');`);
      await waitFor(b, `ChatUI.isOpen() && C.key === ${JSON.stringify(here.other.key)}`);
      t.check('“open the <title> chat” switches to it', await b.eval(`return C.key === ${JSON.stringify(here.other.key)} && !document.getElementById('cText').value.trim()`));

      const before = await b.eval(`document.getElementById('cText').value = ''; return { key: C.key, cwd: C.info && C.info.cwd }`);
      await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, open the purple elephant chat.', 30, 'wake');`);
      t.check('a chat that isn’t there is said so, and nothing is typed', await b.eval(`const hud = document.getElementById('voiceHud'); return C.key === ${JSON.stringify(before.key)} && !document.getElementById('cText').value.trim() && /No chat called/.test(hud.textContent)`));

      const sentBefore = calls.length;
      await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, new chat about the weather this week.', 30, 'wake');`);
      await waitFor(b, `ChatUI.isOpen() && C.key !== ${JSON.stringify(before.key)}`);
      const started = await b.eval(`return { key: C.key, cwd: C.info && C.info.cwd }`);
      const said = calls.slice(sentBefore).some(([, x]) => x && JSON.stringify(x).includes('the weather this week'));
      t.check('“new chat about …” from a chat starts one in the same project and sends it', started.key !== before.key && started.cwd === before.cwd && said, { before, started, said });
      await b.eval(`await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `ChatUI.isOpen() && C.key === ${JSON.stringify(here.key)}`);

      // Go back and undo: to the chat voice moved you from, and only when it did.
      await b.eval(`VoiceRouter.lastSwitch = null; document.getElementById('cText').value = ''; await VoiceUI.handleTranscript('Hey Switcher, go back.', 20, 'wake');`);
      t.check('“go back” with no voice switch says so and stays put', await b.eval(`return C.key === ${JSON.stringify(here.key)} && /Nothing to go back to/.test(document.getElementById('voiceHud').textContent) && !document.getElementById('cText').value.trim()`));
      await b.eval(`await VoiceUI.handleTranscript(${JSON.stringify(`Hey Switcher, open the ${here.other.title} chat.`)}, 30, 'wake');`);
      await waitFor(b, `C.key === ${JSON.stringify(here.other.key)}`);
      await b.eval(`await VoiceUI.handleTranscript('Go back', 20, 'ptt');`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);
      t.check('“go back” returns to the chat it switched from', await b.eval(`return C.key === ${JSON.stringify(here.key)} && /Back to/.test(document.getElementById('voiceHud').textContent)`));
      await b.eval(`await VoiceUI.handleTranscript(${JSON.stringify(`Hey Switcher, open the ${here.other.title} chat.`)}, 30, 'wake');`);
      await waitFor(b, `C.key === ${JSON.stringify(here.other.key)}`);
      await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, undo that.', 20, 'wake');`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);
      t.check('“undo that” right after a voice switch goes back', await b.eval(`return C.key === ${JSON.stringify(here.key)} && !document.getElementById('cText').value.trim()`));
      // Said into the chat (not to Switcher) after a switch, "undo that" is for the assistant.
      await b.eval(`await VoiceUI.handleTranscript(${JSON.stringify(`Hey Switcher, open the ${here.other.title} chat.`)}, 30, 'wake');`);
      await waitFor(b, `C.key === ${JSON.stringify(here.other.key)}`);
      await b.eval(`document.getElementById('cText').value = ''; await VoiceUI.handleTranscript('Undo that.', 20, 'ptt'); VoiceUI.cancelCountdown();`);
      t.check('“undo that” said into a chat after a voice switch goes to the assistant, not back', await b.eval(`return C.key === ${JSON.stringify(here.other.key)} && /Undo that/.test(document.getElementById('cText').value)`));
      await b.eval(`document.getElementById('cText').value = ''; await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);

      // Which one: two open chats (this one and another) that fit what was said about as well. The one with nothing
      // waiting is the "shader" one, for the approval check below.
      const pair = await b.eval(`
        const two = [S.activity.find(x => x.key === C.key), S.activity.find(x => x.key === ${JSON.stringify(here.other.key)})].filter(Boolean);
        window.__titles = two.map(x => [x.key, x.title]);
        if ((two[0].pending || []).length) two.reverse();
        two[0].title = 'Lantern quest shader'; two[1].title = 'Lantern quest particles';
        return two.map(x => x.key);
      `);
      t.check('the demo has two chats to choose between', pair.length === 2, pair);
      await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, open the lantern quest chat.', 30, 'wake');`);
      if (process.env.SHOTS) await b.shot(require('path').join(process.env.SHOTS, `voice-choose${process.env.SS_TEST_V6 ? '-v6' : ''}.png`));
      await sleep(500);   // listening for the answer has started, or (no microphone here) failed back to the question
      const asked = await b.eval(`const hud = document.getElementById('voiceHud'); return { choosing: VoiceUI.state().choosing, state: hud.dataset.state, picks: hud.querySelectorAll('.vc-pick').length, text: hud.textContent, key: C.key }`);
      t.check('two chats that fit as well ask “Which one?” with a numbered button each (and listen for the answer, hands-free), and nothing moves yet',
        (asked.state === 'choose' || asked.state === 'listening') && asked.picks === 2 && /Which one/.test(asked.text) && asked.key === here.key && (asked.choosing || []).length === 2, asked);
      // The answer is the number of the other chat.
      const wantKey = here.other.key;
      const answer = await b.eval(`const i = VoiceUI.state().choosing.findIndex(t => S.activity.find(x => x.title === t).key === ${JSON.stringify(wantKey)}); return ['One.', 'Two.'][i]`);
      await b.eval(`await VoiceUI.handleTranscript(${JSON.stringify(answer)}, 10, 'ptt');`);
      await waitFor(b, `C.key === ${JSON.stringify(wantKey)}`);
      t.check('answering with its number opens that one', await b.eval(`return C.key === ${JSON.stringify(wantKey)} && !VoiceUI.state().choosing`), answer);
      await b.eval(`await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);
      await b.eval(`document.getElementById('cText').value = ''; await VoiceUI.handleTranscript('Hey Switcher, open the lantern quest chat.', 30, 'wake');`);
      await b.eval(`await VoiceUI.handleTranscript('Refactor the lantern loader next.', 30, 'ptt');`);
      t.check('an ordinary sentence instead of an answer: the question lapses and the words are typed as usual',
        await b.eval(`return !VoiceUI.state().choosing && C.key === ${JSON.stringify(here.key)} && document.getElementById('cText').value.includes('Refactor the lantern loader next.')`));

      // Actions on a chat by its name.
      const permBefore = calls.filter(([p]) => p === '/api/chat/permission').length;
      await b.eval(`document.getElementById('cText').value = ''; await VoiceUI.handleTranscript('Hey Switcher, allow the lantern quest shader chat.', 30, 'wake');`);
      t.check('“allow the <chat> chat” with nothing waiting there says so and answers nothing',
        await b.eval(`return /Nothing waiting in/.test(document.getElementById('voiceHud').textContent) && C.key === ${JSON.stringify(here.key)} && !document.getElementById('cText').value.trim()`)
        && calls.filter(([p]) => p === '/api/chat/permission').length === permBefore);
      // Review fixes: the question's Cancel, "no, cancel", a "no" about one of them, a command instead of an answer,
      // and an answer that comes after the question lapsed.
      const ask = async () => { await b.eval(`document.getElementById('cText').value = ''; await VoiceUI.handleTranscript('Hey Switcher, open the lantern quest chat.', 30, 'wake');`); await sleep(500); };
      const stayed = () => b.eval(`return C.key === ${JSON.stringify(here.key)} && !VoiceUI.state().choosing`);
      await ask();
      await b.eval(`document.querySelector('#voiceHud [data-vh="pick-none"]').click();`); await sleep(150);
      t.check('Cancel on “Which one?” puts the question away and stays put', await stayed() && await b.eval(`return /Cancelled/.test(document.getElementById('voiceHud').textContent)`));
      await ask();
      await b.eval(`await VoiceUI.handleTranscript('No, cancel.', 10, 'choice');`);
      t.check('“no, cancel” as the answer cancels', await stayed() && await b.eval(`return /Cancelled/.test(document.getElementById('voiceHud').textContent)`));
      const otherWord = pair[0] === here.other.key ? 'shader' : 'particles';
      await ask();
      await b.eval(`await VoiceUI.handleTranscript('No, not the ${otherWord} one.', 10, 'choice');`); await sleep(300);
      t.check('“no, not the <one> one” doesn’t pick that one', await stayed());
      await ask();
      await b.eval(`await VoiceUI.handleTranscript('Open mission control.', 10, 'choice');`); await sleep(300);
      const ran = await b.eval(`const on = !!(window.Mission && Mission.isOpen()); if (on) Mission.close(); return on`);
      t.check('a command said instead of an answer drops the question and does the command', ran && await stayed());
      await ask();
      await b.eval(`window.__realNow = Date.now; Date.now = () => window.__realNow() + 13000; try { await VoiceUI.handleTranscript('Two.', 10, 'ptt'); } finally { Date.now = window.__realNow; } VoiceUI.cancelCountdown();`);
      t.check('an answer after the question lapsed picks nothing', await stayed());
      await b.eval(`document.getElementById('cText').value = '';`);

      // "Allow this chat" in a chat with nothing waiting: says so, and nothing waiting elsewhere is answered.
      const quiet = pair[0];
      await b.eval(`await openActivity(S.activity.find(x => x.key === ${JSON.stringify(quiet)}));`);
      await waitFor(b, `C.key === ${JSON.stringify(quiet)}`);
      const permAt = calls.filter(([p]) => p === '/api/chat/permission').length;
      const waitingElsewhere = await b.eval(`return S.activity.some(x => x.key !== C.key && (x.pending || []).length)`);
      await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, allow this chat.', 20, 'wake');`);
      t.check('“allow this chat” with nothing waiting in it says so, and answers nothing elsewhere',
        waitingElsewhere && await b.eval(`return /Nothing waiting in/.test(document.getElementById('voiceHud').textContent)`) && calls.filter(([p]) => p === '/api/chat/permission').length === permAt, { waitingElsewhere });
      await b.eval(`await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);

      // A message for one chat, while another chat is clicked as it opens: it goes nowhere, rather than into that one.
      const third = await b.eval(`const x = S.activity.find(x => !x.parentKey && x.key !== 'k-bard' && !${JSON.stringify(pair)}.includes(x.key) && x.key !== C.key); return x ? (x.key || 's:' + x.sessionId) : null`);
      await b.eval(`window.__oa = openActivity; window.openActivity = () => window.__oa(S.activity.find(y => (y.key || 's:' + y.sessionId) === ${JSON.stringify(third)}));`);
      try {
        await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, send a message to the lantern quest ${otherWord} chat saying ship the lantern fix.', 30, 'wake'); VoiceUI.cancelCountdown();`);
      } finally { await b.eval(`window.openActivity = window.__oa;`); }
      t.check('a message never lands in a chat other than the one named (clicked while it opened)',
        !!third && await b.eval(`return !document.getElementById('cText').value.includes('ship the lantern fix')`) && !calls.some(([, x]) => x && JSON.stringify(x).includes('ship the lantern fix')),
        { third, box: await b.eval(`return { key: C.key, text: document.getElementById('cText').value, hud: document.getElementById('voiceHud').textContent }`), sent: calls.filter(([, x]) => x && JSON.stringify(x).includes('ship the lantern fix')).map(([p]) => p) });
      await b.eval(`document.getElementById('cText').value = ''; await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);
      await b.eval(`for (const [k, t] of window.__titles) { const x = S.activity.find(y => y.key === k); if (x) x.title = t; }`);

      // Numbers on the chats you can see while listening: "open 2" means the second as numbered. In a chat (classic
      // look) they go on the open-chats rail; on Home (new look) on the "Awaiting you" and "At work" cards.
      const numbered = () => b.eval(`
        const n = VoiceHints.show();
        const list = VoiceHints.list();
        const badges = [...document.querySelectorAll('#vcHints .vh-badge')];
        const placed = badges.map((el, i) => {
          const r = el.getBoundingClientRect(), row = VoiceHints.rowFor(list[i]), rr = row && row.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          return { n: el.textContent, ok: !!rr && cy >= rr.top && cy <= rr.bottom && Math.abs(cx - Math.max(rr.left, 0)) <= 14 };
        });
        return { n, count: list.length, badges: badges.length, numbers: placed.map(p => p.n).join(','), placed: placed.every(p => p.ok), list };
      `);
      const goodNumbers = h => h.n >= 2 && h.n <= 9 && h.badges === h.n && h.count === h.n && h.numbers === Array.from({ length: h.n }, (_, i) => i + 1).join(',') && h.placed;
      await b.eval(`V6.set(false); renderHub(); if (ChatUI.renderRail) ChatUI.renderRail();`);
      await waitFor(b, 'ChatUI.isOpen() && document.querySelector("#cRailList .ri")');
      await sleep(600);   // the rail has slid in
      const railHints = await numbered();
      t.check('in a chat, the open chats on the rail get numbers from 1, each on its row', goodNumbers(railHints), railHints);
      if (process.env.SHOTS) await b.shot(require('path').join(process.env.SHOTS, 'voice-hints-rail.png'));
      await b.eval(`VoiceHints.hide(); V6.set(true);`);
      await homeCards(b);
      const hints = await numbered();
      t.check('on Home, the chat cards you can see get numbers from 1, each by its title', goodNumbers(hints), hints);
      if (process.env.SHOTS) await b.shot(require('path').join(process.env.SHOTS, 'voice-hints-home.png'));
      t.check('the numbers stay as shown when the lists redraw', await b.eval(`const before = JSON.stringify(VoiceHints.list()); renderNav(); renderHub(); return JSON.stringify(VoiceHints.list()) === before`));
      // A number past the first, said as a word, for a chat the stand-in opens as itself (it opens k-bard as its partner).
      const at = Math.max(1, hints.list.findIndex((h, i) => i >= 1 && (h.key ? h.key !== 'k-bard' : !!h.sessionId)));
      const word = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][at];
      const target = hints.list[at];
      await b.eval(`await VoiceUI.handleTranscript('Hey Switcher, open ${word}.', 20, 'wake');`);
      await waitFor(b, target.key ? `C.key === ${JSON.stringify(target.key)}` : `ChatUI.isOpen() && String((C.watch && C.watch.sessionId) || C.sessionId || '').toLowerCase() === ${JSON.stringify(String(target.sessionId || '').toLowerCase())}`);
      t.check(`“open ${word}” opens the chat numbered ${at + 1}`, true, target);
      await b.eval(`VoiceHints.hide();`);
      t.check('and the numbers go away', await b.eval(`return !document.getElementById('vcHints') && !VoiceHints.shown() && VoiceHints.list().length === 0`));
      await homeCards(b);
      // The numbers follow Home's cards when they move (nothing else on the page changing), and a new capture while
      // they show keeps them as they are.
      const follows = await b.eval(`
        VoiceHints.hide(); VoiceHints.show();
        const list = VoiceHints.list();
        const tops = list.map(t => { const r = VoiceHints.rowFor(t); return r ? r.getBoundingClientRect().top : null; });
        const pad = document.createElement('style'); pad.textContent = '* { overflow-anchor: none !important; } #secAwait, #secWork { margin-top: 140px !important; }';
        document.head.append(pad);
        await new Promise(r => setTimeout(r, 300));
        const moved = list.filter((t, i) => { const r = VoiceHints.rowFor(t); return r && tops[i] != null && Math.abs(r.getBoundingClientRect().top - tops[i]) > 60; }).length;
        const bad = [...document.querySelectorAll('#vcHints .vh-badge')].map((el, i) => {
          if (el.hidden) return null;
          const row = VoiceHints.rowFor(list[i]), rr = row && row.getBoundingClientRect(), r = el.getBoundingClientRect();
          const cy = r.top + r.height / 2;
          return rr && rr.height > 0 && cy >= rr.top && cy <= rr.bottom ? null : el.textContent;
        }).filter(Boolean);
        pad.remove(); await new Promise(r => setTimeout(r, 300));
        return { bad, moved, shown: list.length, tops: tops.map(x => x == null ? null : Math.round(x)) };`);
      t.check('when Home’s cards move, each number moves with its card', follows.moved > 0 && follows.bad.length === 0, follows);
      const kept = await b.eval(`
        const before = JSON.stringify(VoiceHints.list());
        const box = document.getElementById('awaitList').children.length > 1 ? document.getElementById('awaitList') : document.getElementById('board');
        box.insertBefore(box.children[1], box.children[0]);
        VoiceHints.show();
        const same = JSON.stringify(VoiceHints.list()) === before;
        VoiceHints.hide(); renderHub();
        return same;`);
      t.check('a new capture while numbers show keeps the same numbers', kept);
      await homeCards(b);
      const fromPtt = await b.eval(`const ok = await VoiceUI.beginListening('ptt'); const on = VoiceHints.shown(); await VoiceUI.cancelAll(); return { ok, on, after: VoiceHints.shown() }`);
      t.check('push-to-talk shows the numbers while listening, and Esc/Cancel takes them away', fromPtt.on && !fromPtt.after, fromPtt);   // (the test browser has no microphone, so ok is false there)
      await b.eval(`await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);

      // See what voice did: the chat it went to pulses where you can see it, the window's edges glow while it listens
      // after the wake word, the mic button's ring follows your voice, and the words it heard appear in turn.
      await b.eval(`V6.set(false); renderHub(); if (ChatUI.renderRail) ChatUI.renderRail();`);
      await waitFor(b, 'ChatUI.isOpen() && document.querySelector("#cRailList .ri")');
      await sleep(600);
      await b.eval(`await VoiceUI.handleTranscript(${JSON.stringify(`Hey Switcher, open the ${here.other.title} chat.`)}, 30, 'wake');`);
      await waitFor(b, `C.key === ${JSON.stringify(here.other.key)}`);
      await sleep(150);
      if (process.env.SHOTS) await b.shot(require('path').join(process.env.SHOTS, `voice-landed${process.env.SS_TEST_V6 ? '-v6' : ''}.png`));
      const landed = await b.eval(`
        const ring = document.getElementById('vcLanded'), row = VoiceHints.rowFor({ key: ${JSON.stringify(here.other.key)} });
        if (!ring || !row) return { ring: !!ring, row: !!row };
        const a = ring.getBoundingClientRect(), r = row.getBoundingClientRect();
        return { ring: true, row: true, over: Math.abs(a.top - r.top) < 6 && Math.abs(a.left - r.left) < 6 && Math.abs(a.width - r.width) < 8, anim: getComputedStyle(ring).animationName };
      `);
      t.check('the chat voice switched to pulses on its row', landed.ring && landed.row && landed.over && landed.anim !== 'none', landed);
      await sleep(1100);
      t.check('and the pulse is gone a moment later', await b.eval(`return !document.getElementById('vcLanded')`));

      await b.eval(`VoiceUI.awake(true); VoiceUI.flashHud('done', 'Dictated', '“make the drops bigger and a little slower”', 3000);`);
      await sleep(350);
      if (process.env.SHOTS) await b.shot(require('path').join(process.env.SHOTS, `voice-glow${process.env.SS_TEST_V6 ? '-v6' : ''}.png`));
      const glow = await b.eval(`
        const g = document.getElementById('vcGlow');
        const on = { cls: document.documentElement.classList.contains('vc-awake'), op: g ? Number(getComputedStyle(g).opacity) : 0 };
        VoiceUI.awake(false);
        await new Promise(r => setTimeout(r, 350));
        return { on, off: g ? Number(getComputedStyle(g).opacity) : -1, cls: document.documentElement.classList.contains('vc-awake') };
      `);
      t.check('the window’s edges glow while voice is awake, and stop after', glow.on.cls && glow.on.op > 0.5 && glow.off === 0 && !glow.cls, glow);

      // A stand-in microphone that reports how loud it is (the test browser has none).
      const fakeMic = `
        window.__mic = { real: VoiceAudio.start, realStop: VoiceAudio.stop, feed: null };
        VoiceAudio.start = async o => { window.__mic.feed = o.onLevel; };
        VoiceAudio.stop = async () => new Uint8Array(0);
      `;
      const realMic = `VoiceAudio.start = window.__mic.real; VoiceAudio.stop = window.__mic.realStop;`;
      const mic = await b.eval(`
        ${fakeMic}
        try {
          await VoiceUI.beginListening('chat');
          const settle = () => new Promise(r => setTimeout(r, 200));   // the ring eases between levels
          window.__mic.feed(0.05); await settle(); const quiet = getComputedStyle(document.getElementById('cVoice')).boxShadow;
          window.__mic.feed(0.9); await settle(); const loud = getComputedStyle(document.getElementById('cVoice')).boxShadow;
          const level = document.getElementById('cVoice').style.getPropertyValue('--vc-level');
          await VoiceUI.cancelAll();
          await VoiceUI.beginListening('wake');
          const awake = document.documentElement.classList.contains('vc-awake');
          await VoiceUI.cancelAll();
          return { quiet, loud, level, awake, after: document.documentElement.classList.contains('vc-awake') };
        } finally { ${realMic} }
      `);
      const spread = sh => Number((String(sh).match(/0px 0px 0px (\d+(?:\.\d+)?)px/) || [])[1] || 0);
      t.check('the mic button’s ring grows as you speak louder', !!mic.level && spread(mic.loud) > spread(mic.quiet) + 2, mic);
      t.check('listening after the wake word turns the glow on, and cancelling turns it off', mic.awake && !mic.after, mic);

      const words = await b.eval(`
        VoiceUI.flashHud('done', 'Dictated', '“one two three”', 3000);
        const ws = [...document.querySelectorAll('#vcHudSub .vh-w')];
        return { n: ws.length, text: document.getElementById('vcHudSub').textContent, anim: ws.map(w => getComputedStyle(w).animationName), delays: ws.map(w => getComputedStyle(w).animationDelay) };
      `);
      t.check('what it heard appears word by word', words.n === 3 && words.text === '“one two three”' && words.anim.every(a => a !== 'none') && new Set(words.delays).size === 3, words);

      // Ryan's Imperial and Rebel looks keep their own feel: none of this moves or glows there.
      const saga = await b.eval(`
        const prev = Look.get();
        Look.set({ theme: 'imperial', mode: 'dark' });
        await new Promise(r => setTimeout(r, 300));
        VoiceUI.awake(true);
        await new Promise(r => setTimeout(r, 300));
        const g = document.getElementById('vcGlow');
        const glowOp = g ? Number(getComputedStyle(g).opacity) : 0;
        VoiceUI.awake(false);
        ${fakeMic}
        let quiet = '', loud = '';
        try {
          await VoiceUI.beginListening('chat');
          await new Promise(r => setTimeout(r, 600));   // its own listening glow has eased in
          window.__mic.feed(0.05); await new Promise(r => setTimeout(r, 200)); quiet = getComputedStyle(document.getElementById('cVoice')).boxShadow;
          window.__mic.feed(0.9); await new Promise(r => setTimeout(r, 200)); loud = getComputedStyle(document.getElementById('cVoice')).boxShadow;
          await VoiceUI.cancelAll();
        } finally { ${realMic} }
        VoiceHints.flash({ key: C.key });
        await new Promise(r => setTimeout(r, 60));
        const pulse = !!document.getElementById('vcLanded');
        Look.set(prev);
        await new Promise(r => setTimeout(r, 300));
        return { glowOp, ringSame: quiet === loud, quiet, loud, pulse };
      `);
      t.check('in Ryan’s Imperial look there is no glow, no growing ring and no pulse', saga.glowOp === 0 && saga.ringSame && !saga.pulse, saga);
      await b.eval(`V6.set(true); await openActivity(S.activity.find(x => x.key === ${JSON.stringify(here.key)}));`);
      await waitFor(b, `C.key === ${JSON.stringify(here.key)}`);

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

      // The countdown names the chat it's sending to, and "undo that" stops it with the words kept.
      const sendsBefore = calls.length;
      await b.eval(`document.getElementById('cText').value = ''; await VoiceUI.handleTranscript(${JSON.stringify(`Hey Switcher, send a message to the ${here.other.title} chat saying ping`)}, 30, 'wake');`);
      await waitFor(b, 'VoiceUI.state().mode === "countdown"');
      const cd = await b.eval(`return { title: document.getElementById('vcHudTitle').textContent, key: C.key }`);
      t.check('the countdown says which chat it’s sending to', /^Sending to “/.test(cd.title) && cd.title.includes(here.other.title.slice(0, 12)) && cd.key === here.other.key, cd);
      await sleep(250);
      const ticked = await b.eval(`return document.getElementById('vcHudTitle').textContent`);
      t.check('and still says it as it counts down', /^Sending to “.+” in \d\.\ds…$/.test(ticked), ticked);
      await b.eval(`await VoiceUI.handleTranscript('Undo that', 20, 'ptt');`);
      await sleep(3000);
      const undone = await b.eval(`return { mode: VoiceUI.state().mode, box: document.getElementById('cText').value, hud: document.getElementById('voiceHud').textContent }`);
      t.check('“undo that” during the countdown stops it: not sent, still in the box',
        undone.mode !== 'countdown' && undone.box.includes('ping') && !calls.slice(sendsBefore).some(([p, x]) => /send/.test(p) && x && JSON.stringify(x).includes('ping')), { ...undone, hud: undone.hud.trim().slice(0, 80) });
      await b.eval(`document.getElementById('cText').value = ''; VoiceUI.cancelAll();`);

      // 5. Reduced motion disables HUD animations cleanly.
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await b.eval(`VoiceUI.flashHud('done', 'Reduced motion check', '', 2000);`);
      t.check('Voice HUD respects prefers-reduced-motion', await b.eval(`
        const cs = getComputedStyle(document.getElementById('voiceHud'));
        return cs.animationName === 'none' && (cs.transitionDuration === '0s' || cs.transitionProperty === 'none');
      `));
      await homeCards(b);
      t.check('chat numbers appear without moving under reduced motion', await b.eval(`
        VoiceHints.show();
        const bs = [...document.querySelectorAll('#vcHints .vh-badge')];
        const still = bs.length > 0 && bs.every(el => getComputedStyle(el).animationName === 'none');
        VoiceHints.hide();
        return still;
      `));
      const still = await b.eval(`
        VoiceUI.flashHud('done', 'Dictated', '“one two three”', 3000);
        const ws = [...document.querySelectorAll('#vcHudSub .vh-w')];
        VoiceUI.awake(true);
        const g = document.getElementById('vcGlow');
        const glowStill = !!g && getComputedStyle(g).animationName === 'none' && parseFloat(getComputedStyle(g).transitionDuration) < 0.01;   // (the app's reduced-motion rule makes it 0.01 ms)
        VoiceUI.awake(false);
        VoiceHints.flash(VoiceHints.list()[0] || {});
        const row = document.querySelector('#awaitList > [data-k]');
        if (row) VoiceHints.flash({ key: row.dataset.k });
        const ring = document.getElementById('vcLanded');
        return { words: ws.length, wordsStill: ws.every(w => getComputedStyle(w).animationName === 'none'), glowStill, glow: !!g && [getComputedStyle(g).animationName, getComputedStyle(g).transitionDuration], ring: !!ring, ringStill: !ring || getComputedStyle(ring).animationName === 'none' };
      `);
      t.check('under reduced motion the heard words, the pulse and the glow don’t move', still.words === 3 && still.wordsStill && still.glowStill && still.ringStill, still);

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
      await b.eval(`await openActivity(S.activity[0]);`);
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

      // 10. Audit 6.21.6 UX polish: Voice HUD sits cleanly above chat composer, toast stacks above
      //     Voice HUD without overlapping, Light mode keeps crisp contrast, and Gemini TodoWrite
      //     renders in the right-hand ledger without duplicating subagent names in .t-sum.
      const polish = await b.eval(`
        Look.set({ theme: 'studio-light', mode: 'light' });
        V6.set(true);
        VoiceUI.flashHud('done', 'Light contrast check', 'No overlap', 10000);
        toast('Stacked above voice HUD', 10000);
        handle({ kind: 'assistant', mid: 'g:todo', blocks: [
          { type: 'tool', id: 'gt-ag', name: 'Agent', summary: 'Scout · inspect routes', meta: { agent: 'Scout', model: 'gemini-4-argon-medium' } },
          { type: 'tool', id: 'gt-td', name: 'TodoWrite', summary: '2 items', meta: { todos: [{ content: 'Check voice HUD contrast', status: 'completed' }, { content: 'Verify sidebar tasks', status: 'in_progress' }] } },
        ] });
        if (typeof renderLedger === 'function') renderLedger();
        const hud = document.getElementById('voiceHud');
        const box = document.querySelector('.c-box');
        const toaster = document.getElementById('toaster');
        const hr = hud.getBoundingClientRect(), br = box.getBoundingClientRect(), tr = toaster.getBoundingClientRect();
        const agSum = document.querySelector('.tool[data-tool-id="gt-ag"] .t-sum')?.textContent || '';
        const agMod = document.querySelector('.tool[data-tool-id="gt-ag"] .t-am')?.textContent || '';
        const ledgerTxt = document.getElementById('cLedgerBody')?.textContent || '';
        const hudOn = document.body.classList.contains('voice-hud-on');
        const hudBg = getComputedStyle(hud).backgroundColor;
        VoiceUI.cancelAll();
        return {
          hudOn,
          noComposerOverlap: hr.bottom <= br.top + 2,
          noToastOverlap: tr.bottom <= hr.top + 2,
          lightSurface: !/rgba?\\(20,\\s*17,\\s*24/.test(hudBg),
          agSum,
          agMod,
          hasLedgerTasks: /Check voice HUD contrast/.test(ledgerTxt) && /Verify sidebar tasks/.test(ledgerTxt),
        };
      `);
      t.check('Voice HUD avoids chat composer/toast overlaps, adapts to Light mode, and Ledger shows Gemini tasks cleanly',
        polish.hudOn && polish.noComposerOverlap && polish.noToastOverlap && polish.lightSurface
        && polish.agSum === 'inspect routes' && /Gemini 4 Argon Medium/.test(polish.agMod) && polish.hasLedgerTasks,
        polish);
    },
  },
];
