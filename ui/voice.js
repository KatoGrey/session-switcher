'use strict';
/* Local Voice Control UI: floating glassmorphic Voice HUD pill, reactive waveform,
   global Push-to-Talk & Toggle lifecycle, in-chat / Home mic controls, countdown send,
   wake word streaming loop, and Kokoro talk-back with instant barge-in. */

const VoiceUI = (() => {
  const st = {
    status: null,
    mode: 'idle',      // 'idle' | 'listening' | 'transcribing' | 'countdown' | 'confirm' | 'done' | 'error'
    source: null,      // 'ptt' | 'toggle' | 'chat' | 'home' | 'wake' | 'setup-test'
    tint: 'claude',
    level: 0,
    title: '',
    sub: '',
    transcript: '',
    countdownTimer: null,
    countdownEnd: 0,
    countdownTotal: 2500,
    pendingSend: null,
    pendingConfirm: null,
    hideTimer: null,
    vadInFlight: false,
    vadQueue: [],
    command: null,     // one hands-free command can span several speech segments
    wakeRunning: false,
    wakeInFlight: false,
    wakeMute: false,
    inPageHold: false,
    speakQueue: [],
    speaking: false,
    lastVoiceChatKey: null,
    lastReplySeen: new Map(),
    // Bumped whenever a capture starts, finishes or is cancelled: an answer that comes back for an older one
    // (a transcription after Escape, a voice-activity result after Done) is dropped instead of acted on.
    gen: 0,
    target: null,      // where the capture began: { chatKey } (a chat) or { chatKey: null } (Home)
    abort: null,       // the transcription request in flight
    maxTimer: null,
    wakeQueue: [],     // wake-word audio not sent yet; after a wake, the words that followed it
    wakeSent: [],      // the last ~2.5 s sent to the wake word: a wake hands it on with the phrase in it
    wakeHeard: false,
    wakeChecking: false, // a wake being checked by the speech model before it counts (checkWake)
    quietTimer: null,
    heardSpeech: false,
    vadReady: null,    // the voice-activity reset, which the first chunk waits for
    routingSource: null,
    confirmTimer: null,
    pendingChoice: null, // "Which one?" asked: { cmd } (a pick-chat command) until it's answered or lapses
    choiceTimer: null,
    cutSend: 0,          // when talking last cut a countdown short (the words stayed in the box, unsent)
    hintTimer: null,
    fromWake: false,     // this listening began with the wake word (the window's edges glow until it's done)
    awakeWant: false,
    captureAt: 0,        // when the capture being transcribed began (a "which one?" answer counts if it began in time)
  };

  // The open chat's state. `C` is a top-level const in chat-feed.js, so it is never on window.
  const openChat = () => (window.ChatUI && ChatUI.isOpen && ChatUI.isOpen() && typeof C === 'object' && C) ? C : null;
  const cfg = () => (st.status && st.status.config) || {};
  const inst = () => (st.status && st.status.install) || {};
  const canTranscribe = () => !!inst().canTranscribe;
  const canVad = () => !window.REMOTE && !!inst().canVad;
  const canWake = () => !window.REMOTE && !!inst().canWake;
  const canSpeak = () => !!inst().canSpeak;

  function activeTint() {
    const c = openChat();
    if (c && c.provider) return c.provider;
    if (S && S.navProv && S.navProv !== 'all') return S.navProv;
    return 'claude';
  }

  function ensureHud() {
    let el = $('voiceHud');
    if (el) return el;
    document.body.insertAdjacentHTML('beforeend', `
      <aside id="voiceHud" class="vc-hud" popover="manual" hidden role="status" aria-live="polite" data-state="idle" data-tint="claude">
        <div class="vc-hud-row">
          <span class="vc-hud-dot" aria-hidden="true"></span>
          <div class="vc-hud-bars" id="vcHudBars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
          <div class="vc-hud-txt">
            <div class="vc-hud-t" id="vcHudTitle">Listening…</div>
            <div class="vc-hud-s" id="vcHudSub"></div>
          </div>
          <div class="vc-hud-acts" id="vcHudActs"></div>
        </div>
        <div class="vc-hud-bar" id="vcHudBar" hidden><i id="vcHudBarFill"></i></div>
      </aside>
    `);
    el = $('voiceHud');
    if (typeof Dialogs === 'object' && Dialogs.onChange) Dialogs.onChange(() => syncHudLayer(true, !el.hidden));
    el.addEventListener('click', wrap(async e => {
      const b = e.target.closest('[data-vh]');
      if (!b) return;
      const a = b.dataset.vh;
      if (a === 'cancel') return cancelAll();
      if (a === 'stop') return finishListening();
      if (a === 'send-now') return flushCountdown(true);
      if (a === 'edit') return flushCountdown(false);
      if (a === 'confirm-yes') return resolvePendingConfirm(true);
      if (a === 'confirm-no') return resolvePendingConfirm(false);
      if (a === 'pick-none') {
        const answering = st.mode === 'listening' && st.source === 'choice';
        dropChoice();
        if (answering) { cancelAll().then(() => flashHud('done', 'Cancelled', '', 1200)); return; }
        return flashHud('done', 'Cancelled', '', 1200);
      }
      if (a.startsWith('pick-')) return resolveChoice(Number(a.slice(5)));
    }));
    return el;
  }

  function pushDesktopHud(visible) {
    if (!window.desktop || !window.desktop.voice || !window.desktop.voice.hud) return;
    try {
      window.desktop.voice.hud({
        visible: !!visible,
        state: st.mode,
        tint: st.tint,
        title: st.title,
        sub: st.sub || st.transcript,
        level: st.level,
      });
    } catch { /* closing */ }
  }

  function syncHudLayer(forceRaise = false, visible = st.mode !== 'idle') {
    const el = $('voiceHud');
    if (!el) return;
    if (!visible) {
      try { if (el.matches(':popover-open')) el.hidePopover(); } catch { /* ignore */ }
      if (el.parentElement !== document.body) document.body.append(el);
      return;
    }
    const host = (typeof Dialogs === 'object' && Dialogs.topHost) ? Dialogs.topHost() : document.body;
    const moved = el.parentElement !== host;
    if (moved) host.append(el);
    try {
      const open = el.matches(':popover-open');
      if (!open || moved || forceRaise) {
        if (open) el.hidePopover();
        el.showPopover();
      }
    } catch { /* older browser without popover */ }
  }

  function renderHud() {
    const el = ensureHud();
    const hasInline = syncInlineWave();
    const suppressHud = hasInline && (st.mode === 'listening' || st.mode === 'transcribing') && (st.source === 'chat' || st.source === 'home');
    const visible = st.mode !== 'idle' && !suppressHud;
    el.hidden = !visible;
    el.dataset.state = st.mode;
    el.dataset.tint = st.tint;
    el.classList.toggle('on', visible);
    // "Which one?": the choices one per line.
    el.classList.toggle('vc-choosing', !!st.pendingChoice && (st.mode === 'choose' || (st.mode === 'listening' && st.source === 'choice')));
    document.body.classList.toggle('voice-hud-on', visible);
    syncHudLayer(false, visible);
    if ($('vcHudTitle')) $('vcHudTitle').textContent = st.title || '';
    renderSub();
    const awakeNow = st.fromWake && ['listening', 'transcribing', 'choose'].includes(st.mode);
    if (!awakeNow) st.fromWake = false;
    if (awakeNow !== st.awakeWant) { st.awakeWant = awakeNow; awake(awakeNow); }

    const acts = $('vcHudActs');
    if (acts) {
      if (st.mode === 'listening' && st.source === 'confirm') {
        acts.innerHTML = '<button type="button" class="btn prime sm" data-vh="confirm-yes">Confirm</button><button type="button" class="btn quiet sm" data-vh="confirm-no">Cancel</button>';
      } else if (st.pendingChoice && (st.mode === 'choose' || (st.mode === 'listening' && st.source === 'choice'))) {
        acts.innerHTML = st.pendingChoice.cmd.choices.map((c, i) => `<button type="button" class="btn quiet sm vc-pick" data-vh="pick-${i}" title="${esc(choiceLabel(c, st.pendingChoice.cmd.choices))}" aria-label="${i + 1}: ${esc(choiceLabel(c, st.pendingChoice.cmd.choices))}">${i + 1}</button>`).join('')
          + '<button type="button" class="btn quiet sm" data-vh="pick-none">Cancel</button>';
      } else if (st.mode === 'listening') {
        acts.innerHTML = st.source === 'ptt'
          ? '<button type="button" class="btn quiet sm" data-vh="cancel">Cancel</button>'
          : '<button type="button" class="btn prime sm" data-vh="stop">Done</button><button type="button" class="btn quiet sm" data-vh="cancel">Cancel</button>';
      } else if (st.mode === 'countdown') {
        acts.innerHTML = '<button type="button" class="btn prime sm" data-vh="send-now">Send</button><button type="button" class="btn quiet sm" data-vh="edit">Edit</button><button type="button" class="btn quiet sm" data-vh="cancel">Cancel</button>';
      } else if (st.mode === 'confirm') {
        acts.innerHTML = '<button type="button" class="btn prime sm" data-vh="confirm-yes">Confirm</button><button type="button" class="btn quiet sm" data-vh="confirm-no">Cancel</button>';
      } else {
        acts.innerHTML = '';
      }
    }
    const bar = $('vcHudBar');
    if (bar) bar.hidden = st.mode !== 'countdown';
    updateBars(st.level);
    syncMicButtons();
    pushDesktopHud(visible);
    syncHints();
  }

  // What it heard, a word at a time (when it's the words heard: about to be sent, or just dictated or sent). The same
  // line drawn again isn't started over.
  function renderSub() {
    const el = $('vcHudSub');
    if (!el) return;
    const sub = st.sub || '';
    const heard = sub && (st.mode === 'countdown' || (st.mode === 'done' && /^“[^”]*”$/.test(sub)));
    if (heard && el._heard === sub) return;
    el._heard = heard ? sub : null;
    if (!heard) { el.textContent = sub; return; }
    const words = sub.split(/\s+/).filter(Boolean);
    const step = Math.min(28, 600 / Math.max(1, words.length));
    el.replaceChildren(...words.flatMap((w, i) => {
      const span = document.createElement('span');
      span.className = 'vh-w';
      span.style.setProperty('--d', `${Math.round(i * step)}ms`);
      span.textContent = w;
      return i ? [' ', span] : [span];
    }));
  }

  // The window's edges glow while voice is awake after the wake word, so you can see it's listening to you.
  function awake(on) {
    if (!$('vcGlow')) document.body.insertAdjacentHTML('beforeend', '<div id="vcGlow" class="vc-glow" aria-hidden="true"></div>');
    document.documentElement.classList.toggle('vc-awake', !!on);
  }

  // The numbers on the chats stay while voice listens, works it out or asks which one, and go a few seconds after.
  function syncHints() {
    if (typeof VoiceHints !== 'object') return;
    clearTimeout(st.hintTimer);
    if (['listening', 'transcribing', 'choose'].includes(st.mode) || !VoiceHints.shown()) return;
    st.hintTimer = setTimeout(() => { if (!['listening', 'transcribing', 'choose'].includes(st.mode)) VoiceHints.hide(); }, 4000);
  }

  // Inline reactive voice waveform inside the chat composer (.c-box) or V6 Home box (.v6-l-box)
  // while actively listening/transcribing inside the app. Returns true when a strip is visible.
  function syncInlineWave() {
    const active = st.mode === 'listening' || st.mode === 'transcribing';
    const inChat = !!openChat();
    const chatBox = document.querySelector('#cCompose .c-box');
    const homeBox = document.querySelector('.v6-l-box');
    const targets = [
      { box: chatBox, on: active && inChat },
      { box: homeBox, on: active && !inChat },
    ];
    let shown = false;
    for (const { box, on } of targets) {
      if (!box) continue;
      box.classList.toggle('vc-listening', on);
      let strip = box.querySelector(':scope > .vc-inline-wave');
      if (!on) {
        if (strip) strip.hidden = true;
        continue;
      }
      if (!strip) {
        box.insertAdjacentHTML('afterbegin', `
          <div class="vc-inline-wave" role="status" aria-live="polite">
            <span class="vc-iw-dot" aria-hidden="true"></span>
            <span class="vc-iw-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
            <span class="vc-iw-txt">Listening…</span>
            <button type="button" class="btn prime sm" data-vc-iw="stop">Done</button>
            <button type="button" class="btn quiet sm" data-vc-iw="cancel">Cancel</button>
          </div>
        `);
        strip = box.querySelector(':scope > .vc-inline-wave');
        strip.addEventListener('click', wrap(async e => {
          const b = e.target.closest('[data-vc-iw]');
          if (!b) return;
          if (b.dataset.vcIw === 'stop') return finishListening();
          if (b.dataset.vcIw === 'cancel') return cancelAll();
        }));
      }
      strip.hidden = false;
      strip.dataset.state = st.mode;
      const lbl = strip.querySelector('.vc-iw-txt');
      if (lbl) lbl.textContent = st.mode === 'transcribing' ? 'Transcribing…' : (st.title || 'Listening…');
      const doneBtn = strip.querySelector('[data-vc-iw="stop"]');
      if (doneBtn) doneBtn.hidden = st.mode !== 'listening' || st.source === 'ptt';
      shown = true;
    }
    return shown;
  }

  const BAR_SHAPE = [0.35, 0.62, 0.88, 1.0, 0.92, 1.0, 0.82, 0.58, 0.34];
  function updateBars(level) {
    st.level = Math.max(0, Math.min(1, Number(level) || 0));
    const wrapEl = $('vcHudBars');
    if (wrapEl) {
      const items = wrapEl.children;
      for (let i = 0; i < items.length; i++) {
        const h = st.mode === 'listening'
          ? Math.max(4, Math.round(4 + st.level * 22 * (BAR_SHAPE[i] || 0.5)))
          : st.mode === 'transcribing' ? 8 : 5;
        items[i].style.height = `${h}px`;
      }
    }
    for (const iw of document.querySelectorAll('.vc-inline-wave:not([hidden]) .vc-iw-bars')) {
      const items = iw.children;
      for (let i = 0; i < items.length; i++) {
        const h = st.mode === 'listening'
          ? Math.max(3, Math.round(3 + st.level * 15 * (BAR_SHAPE[i + 1] || 0.5)))
          : st.mode === 'transcribing' ? 7 : 4;
        items[i].style.height = `${h}px`;
      }
    }
    const meter = $('vcMeterBar');
    if (meter) meter.style.width = `${Math.round(st.level * 100)}%`;
    // The mic button's ring follows how loud you are while it listens.
    for (const id of ['cVoice', 'v6LVoice']) {
      const b = $(id);
      if (!b) continue;
      if (st.mode === 'listening') b.style.setProperty('--vc-level', st.level.toFixed(2));
      else b.style.removeProperty('--vc-level');
    }
  }

  function syncMicButtons() {
    const on = st.mode === 'listening';
    const busy = st.mode === 'transcribing';
    for (const id of ['cVoice', 'v6LVoice']) {
      const b = $(id);
      if (!b) continue;
      b.classList.toggle('listening', on);
      b.classList.toggle('busy', busy);
      b.setAttribute('aria-pressed', String(on));
      b.title = on ? 'Stop voice capture (Esc cancels)' : canTranscribe() ? `Voice input (${cfg().pttKey || 'Alt+`'})` : 'Set up local Voice Control in Setup → Voice';
    }
    // Sidebar wake-word pill (Phase 4).
    const pill = $('vcWakePill');
    if (pill) {
      const show = !!(cfg().enabled && cfg().wakeEnabled && canWake());
      pill.hidden = !show;
      const muted = !!(cfg().muteWake || st.wakeMute || (typeof inQuietHours === 'function' && inQuietHours()));
      pill.classList.toggle('muted', muted);
      pill.setAttribute('aria-pressed', String(!muted));
      const label = pill.querySelector('span');
      if (label) label.textContent = muted ? 'Wake muted' : `“${cfg().wakePhrase || 'hey switcher'}”`;
    }
  }

  function scheduleHide(ms = 1800) {
    clearTimeout(st.hideTimer);
    st.hideTimer = setTimeout(() => {
      if (['done', 'error'].includes(st.mode)) {
        st.mode = 'idle';
        st.title = '';
        st.sub = '';
        renderHud();
        // Everything that finishes shows a moment of HUD first, so this is when listening for the wake word resumes.
        maybeResumeWake();
      }
    }, ms);
  }

  function flashHud(kind, title, sub = '', ms = 2200) {
    clearTimeout(st.hideTimer);
    st.mode = kind;
    st.title = title;
    st.sub = sub;
    renderHud();
    scheduleHide(ms);
  }

  function clearCountdown() {
    clearInterval(st.countdownTimer);
    st.countdownTimer = null;
    st.pendingSend = null;
  }

  async function flushCountdown(doSend) {
    const fn = st.pendingSend;
    clearCountdown();
    if (!fn) { st.mode = 'idle'; renderHud(); return; }
    if (doSend) {
      st.mode = 'done';
      st.title = 'Sent';
      st.sub = '';
      renderHud();
      scheduleHide(1100);
      if (cfg().chimes !== false) VoiceAudio.cue('ok');
      await fn();
    } else {
      st.mode = 'idle';
      renderHud();
      toast('Kept in the message box.', 1600);
    }
  }

  // "Sending to “Neon rain shader” in 2.4s…": the chat it goes to, so a send to the wrong one can be stopped.
  function sendingTitle(dest, ms) {
    const secs = (Math.max(0, ms) / 1000).toFixed(1);
    if (!dest) return `Sending in ${secs}s…`;
    const name = dest.length > 28 ? `${dest.slice(0, 27).trimEnd()}…` : dest;
    return `Sending to “${name}” in ${secs}s…`;
  }

  function startCountdown(text, onSend, dest = '') {
    clearCountdown();
    const sec = Number(cfg().countdownSec) || 2.5;
    st.countdownTotal = Math.max(500, sec * 1000);
    st.countdownEnd = Date.now() + st.countdownTotal;
    st.pendingSend = onSend;
    st.mode = 'countdown';
    st.title = sendingTitle(dest, st.countdownTotal);
    st.sub = text.slice(0, 120);
    renderHud();
    const fill = $('vcHudBarFill');
    if (fill) fill.style.width = '100%';
    st.countdownTimer = setInterval(() => {
      const left = st.countdownEnd - Date.now();
      if (left <= 0) { flushCountdown(true).catch(() => {}); return; }
      const pct = Math.max(0, Math.min(100, (left / st.countdownTotal) * 100));
      if (fill) fill.style.width = `${pct}%`;
      if ($('vcHudTitle')) $('vcHudTitle').textContent = sendingTitle(dest, left);
    }, 80);
  }

  async function resolvePendingConfirm(yes) {
    const fn = st.pendingConfirm;
    st.pendingConfirm = null;
    clearTimeout(st.confirmTimer);
    // Answered with a button while listening for "confirm": that capture is done with.
    if (st.mode === 'listening' && st.source === 'confirm') {
      st.gen++;
      clearTimeout(st.maxTimer);
      clearTimeout(st.quietTimer);
      st.vadQueue = [];
      await VoiceAudio.stop().catch(() => {});
      st.source = null;
    }
    if (!fn) { st.mode = 'idle'; renderHud(); maybeResumeWake(); return; }
    if (yes) {
      await fn();
      flashHud('done', 'Confirmed', '', 1400);
      if (cfg().chimes !== false) VoiceAudio.cue('ok');
      speakFeedback('confirm', 'Confirmed.');
    } else {
      flashHud('done', 'Cancelled', '', 1200);
    }
  }

  function askConfirm(title, sub, onConfirm) {
    st.pendingConfirm = onConfirm;
    st.mode = 'confirm';
    st.title = title;
    st.sub = sub;
    renderHud();
    // Unanswered, it lapses: a "yes" said minutes later must not approve something.
    clearTimeout(st.confirmTimer);
    st.confirmTimer = setTimeout(() => {
      if (st.pendingConfirm === onConfirm) resolvePendingConfirm(false).catch(() => {});
    }, 30000);
    // Asked hands-free (wake word or tap-and-talk): listen for the answer straight away, after the spoken prompt.
    const handsFree = ['wake', 'toggle', 'confirm'].includes(st.routingSource) && canVad();
    const prompt = speak(`${title}. Say confirm to proceed.`).catch(() => {});
    if (handsFree) {
      prompt.then(() => {
        if (st.pendingConfirm === onConfirm && st.mode === 'confirm') beginListening('confirm').catch(() => {});
      });
    }
  }

  // "Undo that" while a send counts down: it stays in the box, unsent. True when there was one to stop.
  function cancelCountdown() {
    if (!st.pendingSend) return false;
    clearCountdown();
    st.mode = 'idle';
    renderHud();
    return true;
  }

  // Two chats fit what was said about as well: ask which, by number (said or clicked), until it lapses.
  function askChoice(cmd, src) {
    clearTimeout(st.choiceTimer);
    st.pendingChoice = { cmd, until: Date.now() + 12000 };
    st.mode = 'choose';
    st.title = 'Which one?';
    st.sub = cmd.choices.map((c, i) => `${i + 1}  ${choiceLabel(c, cmd.choices).slice(0, 48)}`).join('\n');
    renderHud();
    if (cfg().chimes !== false) VoiceAudio.cue('start');
    // 12 s from when it was (last) asked. A capture under way then may still answer, if it began in time.
    const lapse = () => {
      clearTimeout(st.choiceTimer);
      if (st.pendingChoice && st.pendingChoice.cmd === cmd) st.pendingChoice.until = Date.now() + 12000;
      st.choiceTimer = setTimeout(() => {
        if (!st.pendingChoice || st.pendingChoice.cmd !== cmd) return;
        if (st.mode === 'choose') { dropChoice(); flashHud('done', 'No chat picked', '', 1200); } else if (st.mode !== 'listening' && st.mode !== 'transcribing') dropChoice();
      }, 12000);
    };
    lapse();
    // Asked hands-free (wake word or tap-and-talk): listen for the answer straight away, after the spoken question.
    const handsFree = ['wake', 'toggle', 'choice'].includes(src) && canVad();
    speak(`Which one? ${cmd.choices.map((c, i) => `${i + 1}: ${choiceLabel(c, cmd.choices)}`).join('. ')}.`).catch(() => {}).then(() => {
      if (!st.pendingChoice || st.pendingChoice.cmd !== cmd || st.mode !== 'choose') return;
      lapse();
      if (handsFree) beginListening('choice').catch(() => {});
    });
  }

  // A choice's title, with its assistant when another choice has the same title.
  function choiceLabel(c, all) {
    const t = String(c.title || 'Untitled');
    const who = c.activity && (c.activity.provider || 'claude');
    return who && all.filter(x => String(x.title || '') === String(c.title || '')).length > 1 ? `${t} (${who[0].toUpperCase()}${who.slice(1)})` : t;
  }

  function dropChoice() {
    clearTimeout(st.choiceTimer);
    st.pendingChoice = null;
    if (st.mode === 'choose') { st.mode = 'idle'; renderHud(); maybeResumeWake(); }
  }

  async function resolveChoice(i, src = 'choice') {
    const p = st.pendingChoice;
    const cmd = p && VoiceRouter.chosen(p.cmd, i);
    if (!cmd) return false;
    clearTimeout(st.choiceTimer);
    st.pendingChoice = null;
    // Picked with a click while listening for the answer: that capture is done with.
    if (st.mode === 'listening' && st.source === 'choice') {
      st.gen++;
      clearTimeout(st.maxTimer);
      clearTimeout(st.quietTimer);
      st.vadQueue = [];
      await VoiceAudio.stop().catch(() => {});
      st.source = null;
    }
    st.mode = 'idle';
    let routed;
    try {
      routed = await VoiceRouter.run(cmd, routeOpts(src));
    } catch (err) {
      flashHud('error', 'Couldn’t do that', (err && err.message) || '', 3200);
      return true;
    }
    if (!(await actOn(routed, src))) { renderHud(); maybeResumeWake(); }
    return true;
  }

  // What the router is told: where it was said, and how to ask, show and say things back.
  function routeOpts(src, cut = false) {
    let held = !!cut;
    return {
      source: src,
      confirmRisky: cfg().confirmRiskyApproval !== false,
      askConfirm,
      flashHud,
      speakFeedback,
      canUndo: !!st.pendingSend || held,
      // A send counting down, or one this capture cut short (talking stops a countdown): either way, not sent.
      cancelSend: () => { if (cancelCountdown()) return true; const was = held; held = false; return was; },
    };
  }

  // After a command: true when it's dealt with (done, asked which one, or its words typed into the chat it named).
  async function actOn(routed, src) {
    if (!routed) return false;
    if (routed.choose) { askChoice(routed.choose, src); return true; }
    if (routed.handled) {
      if (cfg().chimes !== false && routed.ok !== false) VoiceAudio.cue('ok');
      maybeResumeWake();
      return true;
    }
    // A message for another chat: that chat is open now, and the words go there, not where they were said.
    if (routed.dictate) {
      await dictateText(routed.dictate, src, null);
      maybeResumeWake();
      return true;
    }
    return false;
  }

  async function cancelAll() {
    st.gen++; // whatever is still on its way back (a transcription, a voice-activity result) is dropped
    clearTimeout(st.choiceTimer);
    st.pendingChoice = null;
    clearTimeout(st.hintTimer);
    if (typeof VoiceHints === 'object') VoiceHints.hide();
    if (st.abort) { try { st.abort.abort(); } catch { /* done */ } st.abort = null; }
    clearTimeout(st.hideTimer);
    clearTimeout(st.maxTimer);
    clearTimeout(st.quietTimer);
    clearTimeout(st.confirmTimer);
    clearCountdown();
    st.pendingConfirm = null;
    st.vadQueue = [];
    st.command = null;
    st.inPageHold = false;
    VoiceAudio.stopPlayback();
    if (!st.wakeRunning) await VoiceAudio.stop().catch(() => {});
    if (st.source === 'setup-test' && typeof VoiceSetup === 'object') { VoiceSetup.testing = false; renderVoiceBox(); }
    st.mode = 'idle';
    st.source = null;
    st.title = '';
    st.sub = '';
    renderHud();
    maybeResumeWake();
  }

  // Change the hint in place so the focused Done/Cancel button survives a pause.
  function listeningHint(title, sub) {
    st.title = title;
    st.sub = sub;
    if ($('vcHudTitle')) $('vcHudTitle').textContent = title;
    renderSub();
    pushDesktopHud(true);
  }

  // A lost chunk could contain "don't" or the rest of a task. Keep recording locally
  // and let Done transcribe the complete buffer instead of routing a partial result.
  function waitForDone(gen) {
    if (gen !== st.gen || st.mode !== 'listening' || !st.command) return;
    st.command.manual = true;
    st.command.text = '';
    st.vadQueue = [];
    clearTimeout(st.quietTimer);
    listeningHint('Still listening…', 'Choose Done to finish · Esc cancels');
  }

  // Silero ends a segment after ~700 ms or when it hits its segment length limit.
  // A segment is not necessarily a complete command. Count only *processed* quiet
  // audio after it, never time spent waiting for the recognizer or a busy browser.
  function commandReady(j, bytes) {
    const cmd = st.command;
    if (!cmd) return !!j.ended; // short answers to "confirm?" and "which one?"
    if (cmd.manual) return false;
    if (j.ended) {
      const words = String(j.text || '').trim();
      if (!words) { waitForDone(st.gen); return false; }
      cmd.text = cmd.text ? `${cmd.text} ${words}` : words;
      cmd.ms += j.ms || 0;
      cmd.remaining = cmd.pause * 1000 - 700;
      cmd.talking = !!j.speech;
      listeningHint(cmd.talking ? 'Listening…' : 'Keep talking or choose Done', cmd.text.slice(-110));
      return false;
    }
    if (j.speech) {
      if (!cmd.talking && cmd.text) listeningHint('Listening…', cmd.text.slice(-110));
      cmd.talking = true;
      return false;
    }
    if (cmd.talking || !cmd.text) return false;
    cmd.remaining -= bytes / 32; // mono 16-bit PCM at 16 kHz
    if (cmd.remaining > 0 || st.vadQueue.length) return false;
    j.text = cmd.text;
    j.ms = cmd.ms;
    return true;
  }

  // Voice-activity detection: chunks go to the server one at a time, in order, after its reset.
  async function pumpVadQueue() {
    if (st.vadInFlight || st.mode !== 'listening' || !st.vadQueue.length) return;
    const gen = st.gen;
    st.vadInFlight = true;
    try {
      if (st.vadReady && !await st.vadReady) { waitForDone(gen); return; }
      if (gen !== st.gen || st.mode !== 'listening') return;
      if (st.command?.manual || !st.vadQueue.length) return;
      // Send in bounded batches so wake carry-over never hits the server chunk size cap.
      const parts = st.vadQueue.splice(0, 100);
      const body = parts.length === 1 ? parts[0] : concatBytes(parts);
      const r = await fetch('/api/voice/chunk?rate=16000&mode=vad', {
        method: 'POST',
        headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/octet-stream' },
        body,
      });
      if (!r.ok) { waitForDone(gen); return; }
      if (gen !== st.gen || st.mode !== 'listening') return;
      const j = await r.json();
      if (gen !== st.gen || st.mode !== 'listening' || st.command?.manual) return;
      if (j.speech || j.ended) st.heardSpeech = true;
      if (j.ended && st.source === 'wake' && !st.wakeHeard) {
        const rest = VoiceRouter.afterWake(j.text || '', cfg().wakePhrase);
        if (rest === '') {
          // Only the wake phrase so far ("Hey Switcher." … pause): keep listening; what comes next is the command.
          st.wakeHeard = true;
          st.heardSpeech = false;
          st.title = 'Listening for your command…';
          renderHud();
          armQuiet(gen, 8000);
          return;
        }
        // A wake with no wake phrase in what it heard was a false one: nothing is done with someone else's words.
        if (rest === null) {
          st.gen++;
          st.command = null;
          clearTimeout(st.maxTimer);
          clearTimeout(st.quietTimer);
          st.vadQueue = [];
          st.source = null;
          await VoiceAudio.stop().catch(() => {});
          flashHud('done', 'Didn’t catch that', '', 1200);
          return;
        }
        st.wakeHeard = true;
        j.text = rest;
      }
      if (commandReady(j, body.byteLength)) {
        st.gen++;
        st.command = null;
        clearTimeout(st.quietTimer);
        clearTimeout(st.maxTimer);
        st.vadQueue = [];
        st.mode = 'idle';
        const src = st.source, target = st.target;
        st.source = null;
        renderHud();
        const ended = st.gen;
        await VoiceAudio.stop().catch(() => {});
        // Esc or a new capture while the microphone closed: what was said is dropped, not acted on.
        if (ended !== st.gen) return;
        await handleTranscript(j.text || '', j.ms || 0, src, target);
      }
    } catch { waitForDone(gen); }
    finally {
      st.vadInFlight = false;
      if (st.vadQueue.length && st.mode === 'listening') pumpVadQueue();
    }
  }

  // Hands-free listening that hears nobody ends quietly, rather than holding the mic for two minutes after a
  // false wake or a tap nobody followed up.
  function armQuiet(gen, ms, retries = 0) {
    clearTimeout(st.quietTimer);
    st.heardSpeech = false;
    st.quietTimer = setTimeout(async () => {
      if (gen !== st.gen || st.mode !== 'listening' || st.heardSpeech) return;
      if (st.command && (st.vadInFlight || st.vadQueue.length)) {
        if (retries < 8) armQuiet(gen, 250, retries + 1);
        else waitForDone(gen);
        return;
      }
      const src = st.source;
      st.command = null;
      st.gen++;
      clearTimeout(st.maxTimer);
      st.vadQueue = [];
      st.source = null;
      await VoiceAudio.stop().catch(() => {});
      if (src === 'confirm' && st.pendingConfirm) { await resolvePendingConfirm(false); return; }
      if (src === 'choice') dropChoice();
      flashHud('done', 'Didn’t hear anything', '', 1200);
    }, ms);
  }

  function concatBytes(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.byteLength; }
    return out;
  }

  async function beginListening(source = 'toggle') {
    // Instant barge-in: stop any active Kokoro TTS playback immediately.
    VoiceAudio.stopPlayback();
    clearTimeout(st.hideTimer);
    // Talking stops a send that's counting down (its words stay in the box); "undo that" then says it wasn't sent.
    if (st.pendingSend) st.cutSend = Date.now();
    clearCountdown();
    st.captureAt = Date.now();
    // One capture at a time.
    if (st.mode === 'listening' || st.mode === 'transcribing') return false;

    if (!st.status) await loadVoiceStatus();
    if (!canTranscribe()) {
      toast('Download the local English speech model in Setup → Voice first.', 5000);
      openSetupAt('st-voice');
      return false;
    }

    const gen = ++st.gen;
    // From the wake word, the microphone stays open and the command capture starts from the last ~2.3 s the wake
    // word heard, the phrase itself included, plus everything since. The spotter only fires a moment after the
    // phrase, by when "Hey Switcher, open my work" said in one breath is already into "open"; the words that
    // count are the ones after the phrase in the transcript (afterWake).
    const fromWake = source === 'wake' && st.wakeRunning && VoiceAudio.isActive();
    const carry = fromWake ? [...st.wakeSent.slice(-18), ...st.wakeQueue] : [];
    if (st.wakeRunning) {
      // Not awaited: Listening must show at once, so a key let go straight away finds it and ends it.
      // VoiceAudio.start below closes the wake word's capture first.
      st.wakeRunning = false;
      st.wakeInFlight = false;
      syncMicButtons();
    }
    st.wakeQueue = [];
    st.wakeSent = [];
    st.wakeHeard = false; // the wake phrase on its own has been heard, so the next words are the command

    const handsFree = source === 'toggle' || source === 'wake';
    const pause = cfg().pauseSec ?? 3;
    const useVad = canVad() && (source === 'confirm' || source === 'choice' || (handsFree && pause > 0));
    st.command = useVad && handsFree ? { pause, text: '', ms: 0, talking: false, manual: false } : null;
    const c = openChat();
    st.fromWake = source === 'wake' || (source === 'choice' && st.fromWake);
    st.source = source;
    st.target = { chatKey: c ? c.key : null };
    st.tint = activeTint();
    st.mode = 'listening';
    st.title = source === 'confirm' ? 'Say “confirm” or “cancel”' : source === 'choice' ? 'Which one? Say its number' : source === 'ptt' ? 'Listening…' : useVad ? 'Listening (auto-stop)…' : 'Listening…';
    st.sub = source === 'confirm' || source === 'choice' ? st.sub : source === 'ptt' ? 'Release key to transcribe' : 'Speak now · click Done or press Esc';
    if (st.command) st.sub = `Waits for a ${pause}s pause · Done to finish now`;
    st.vadQueue = useVad ? carry : [];
    renderHud();
    // Numbers on the chats you can see, for "open 3": said to Switcher or by its keys, not into one chat's own mic.
    if (['wake', 'toggle', 'ptt'].includes(source) && typeof VoiceHints === 'object') VoiceHints.show();
    if (cfg().chimes !== false) VoiceAudio.cue(source === 'wake' ? 'wake' : 'start');

    st.vadReady = useVad
      ? fetch('/api/voice/reset', { method: 'POST', headers: { 'x-switcher-token': TOKEN } }).then(r => r.ok).catch(() => false)
      : null;

    const listeners = {
      // Kept for Done: what was said is transcribed whole even before the pause that ends it on its own.
      keepBuffer: true,
      onLevel: lvl => {
        if (gen !== st.gen) return;
        updateBars(lvl);
        if (st.mode === 'listening') pushDesktopHud(true);
      },
      onChunk: useVad ? chunk => {
        if (gen !== st.gen || st.command?.manual) return;
        if (st.command && st.vadQueue.length >= 60) { waitForDone(gen); return; }
        if (st.vadQueue.length < 60) st.vadQueue.push(chunk);
        pumpVadQueue();
      } : null,
    };
    try {
      // Done transcribes the kept audio, so it starts with the carried phrase too (afterWake takes it off).
      if (!(fromWake && VoiceAudio.retarget({ ...listeners, seed: carry }))) await VoiceAudio.start({ deviceId: cfg().deviceId || '', ...listeners });
      if (gen !== st.gen) return false;
      // Long enough for any command; a capture nobody ends doesn't run on.
      st.maxTimer = setTimeout(() => { if (gen === st.gen && st.mode === 'listening') finishListening({ review: true }).catch(() => {}); }, 110000);
      if (useVad) armQuiet(gen, source === 'toggle' ? 12000 : 8000);
      if (useVad && st.vadQueue.length) pumpVadQueue();
      return true;
    } catch (err) {
      if ((err && err.cancelled) || gen !== st.gen) return false;
      // Couldn't listen for the answer to "which one?": the question and its buttons stay, to click or say later
      // (or, already answered another way, nothing more is shown).
      if (source === 'choice') {
        if (st.mode === 'listening' && st.source === 'choice') {
          st.source = null;
          st.mode = st.pendingChoice ? 'choose' : 'idle';
          st.title = st.pendingChoice ? 'Which one?' : '';
          renderHud();
        }
        return false;
      }
      st.mode = 'error';
      st.title = 'Microphone unavailable';
      const macDenied = S && S.platform === 'darwin' && (err.name === 'NotAllowedError' || /denied|permission/i.test(err.message || ''));
      st.sub = macDenied ? 'Allow Microphone in System Settings → Privacy & Security → Microphone.' : (err.message || 'Check microphone permissions.');
      renderHud();
      if (cfg().chimes !== false) VoiceAudio.cue('err');
      scheduleHide(3500);
      maybeResumeWake();
      return false;
    }
  }

  async function finishListening({ review = false } = {}) {
    if (st.mode !== 'listening') return;
    const gen = ++st.gen; // a voice-activity answer still on its way is for this capture: everything heard goes below instead
    clearTimeout(st.maxTimer);
    clearTimeout(st.quietTimer);
    const src = st.source, target = st.target;
    st.command = null;
    st.vadQueue = [];
    st.mode = 'transcribing';
    st.title = 'Transcribing locally…';
    st.sub = 'Parakeet CPU';
    renderHud();
    const pcm = await VoiceAudio.stop().catch(() => new Uint8Array(0));
    if (gen !== st.gen) return;
    if (src === 'setup-test' && typeof VoiceSetup === 'object') VoiceSetup.testing = false;

    if (!pcm || pcm.byteLength < 640) {
      st.mode = 'idle';
      st.source = null;
      renderHud();
      if (src === 'setup-test') { VoiceSetup.testResult = { text: '', ms: 0 }; renderVoiceBox(); }
      if (src === 'confirm' && st.pendingConfirm) await resolvePendingConfirm(false);
      if (src === 'choice') dropChoice();
      maybeResumeWake();
      return;
    }

    if (cfg().chimes !== false) VoiceAudio.cue('stop');
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    st.abort = ctl;
    try {
      const r = await fetch('/api/voice/transcribe?rate=16000', {
        method: 'POST',
        headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/octet-stream' },
        body: pcm,
        ...(ctl ? { signal: ctl.signal } : {}),
      });
      const j = await r.json().catch(() => ({}));
      if (gen !== st.gen) return; // cancelled while it was transcribing
      if (!r.ok) throw new Error(j.error || `Transcription failed (${r.status}).`);
      st.source = null;
      let text = j.text || '';
      // Done after a wake: what was kept starts with the wake phrase.
      if (src === 'wake') { const rest = VoiceRouter.afterWake(text, cfg().wakePhrase); if (rest !== null) text = rest; }
      // A time limit or lost key-up is never permission to run a partial command.
      if (review && text.trim() && ['toggle', 'wake', 'chat', 'home', 'ptt'].includes(src)) {
        await dictateText(text.trim(), src, target, true);
      } else await handleTranscript(text, j.ms || 0, src, target);
      // A command that showed nothing of its own still clears the HUD.
      if (st.mode === 'transcribing') { st.mode = 'idle'; renderHud(); maybeResumeWake(); }
    } catch (err) {
      if (gen !== st.gen) return;
      st.source = null;
      flashHud('error', 'Voice error', err.message || 'Could not transcribe.', 3500);
      if (cfg().chimes !== false) VoiceAudio.cue('err');
    } finally {
      if (st.abort === ctl) st.abort = null;
    }
  }

  async function handleTranscript(rawText, ms, src, target = null) {
    let text = String(rawText || '').trim();
    if (src === 'setup-test') {
      VoiceSetup.testResult = { text, ms };
      renderVoiceBox();
      flashHud('done', text ? 'Heard you clearly' : 'No speech detected', text ? `“${text}” (${ms} ms)` : '', 2200);
      maybeResumeWake();
      return;
    }

    // Strip leading wake phrase if spoken in one breath (e.g. "Hey Switcher, switch to Rebirth").
    if (window.VoiceRouter && typeof window.VoiceRouter.stripWakePrefix === 'function') {
      text = window.VoiceRouter.stripWakePrefix(text, cfg().wakePhrase || 'hey switcher');
    }

    // A countdown this capture cut short, for "undo that" (only right after; anything else said moves on).
    const cut = !!st.cutSend && Date.now() - st.cutSend < 30000;
    st.cutSend = 0;

    if (!text) {
      if (src === 'choice') dropChoice();
      flashHud('done', 'Didn’t catch that', '', 1300);
      maybeResumeWake();
      return;
    }

    // "Which one?" was asked: a number (or, said as the answer, words only one of them has) picks it.
    let answerOnly = false;
    const began = st.mode === 'transcribing' && st.captureAt ? st.captureAt : Date.now();
    st.captureAt = 0;
    if (st.pendingChoice) {
      const lo = text.toLowerCase().replace(/[.!?,]+$/g, '').trim();
      if (began > st.pendingChoice.until) dropChoice();   // asked too long ago: it has lapsed
      else if (/^(?:no\b[\s,]*)?(?:cancel|no|never\s*mind|stop|neither|none(?: of them)?)$/.test(lo)) {
        dropChoice();
        flashHud('done', 'Cancelled', '', 1200);
        return;
      } else {
        const i = VoiceRouter.pickChoice(text, st.pendingChoice.cmd.choices, { words: src === 'choice' || /\b(?:one|chat)$/.test(lo) });
        if (i >= 0) { await resolveChoice(i, src); return; }
        // Said as something new, the question lapses.
        dropChoice();
      }
      // Said as the answer and it isn't one: a command still runs, but nothing is typed anywhere.
      answerOnly = src === 'choice';
    }

    // If awaiting voice confirmation on a risky approval, check confirm/cancel first.
    if (st.pendingConfirm) {
      const lo = text.toLowerCase().replace(/[.!?,]+$/g, '').trim();
      if (/^(confirm|yes|yes please|do it|proceed|go ahead|allow|approve)$/.test(lo)) {
        await resolvePendingConfirm(true);
        maybeResumeWake();
        return;
      }
      if (/^(cancel|no|never mind|stop|abort|deny)$/.test(lo)) {
        await resolvePendingConfirm(false);
        maybeResumeWake();
        return;
      }
      // Anything else isn't a yes. Said as the answer, it cancels; said as a new command, the old question lapses.
      if (src === 'confirm') {
        await resolvePendingConfirm(false);
        flashHud('done', 'Not confirmed', `Heard “${text.slice(0, 60)}”`, 2200);
        return;
      }
      st.pendingConfirm = null;
      clearTimeout(st.confirmTimer);
    }

    // Phase 3 Command Router hook (if loaded and not forced to a single input box).
    if (window.VoiceRouter && typeof window.VoiceRouter.route === 'function') {
      st.routingSource = src;
      let routed;
      try {
        routed = await window.VoiceRouter.route(text, routeOpts(src, cut));
      } catch (err) {
        flashHud('error', 'Couldn’t do that', (err && err.message) || '', 3200);
        if (cfg().chimes !== false) VoiceAudio.cue('err');
        return;
      } finally {
        st.routingSource = null;
      }
      if (await actOn(routed, src)) return;
    }

    if (answerOnly) {
      flashHud('done', 'Didn’t catch which one', `Heard “${text.slice(0, 60)}”`, 2200);
      maybeResumeWake();
      return;
    }
    // Dictation fallback: insert into active chat or Home launcher.
    await dictateText(text, src, target);
    maybeResumeWake();
  }

  async function dictateText(text, src, from = null, review = false) {
    const mode = review ? 'draft' : cfg().sendMode || 'countdown';
    const c = openChat();
    const taChat = c ? $('cText') : null;
    const taHome = !c && src !== 'chat' ? $('v6LText') : null;
    const target = taChat || taHome;
    const moved = from && (from.chatKey || null) !== (c ? c.key : null);
    if (review && (!target || moved)) {
      // A forced stop may happen outside a chat. Keep the full note available
      // without sending it to a different chat or writing to the clipboard unasked.
      const d = document.createElement('dialog');
      d.className = 'copy-dlg';
      d.setAttribute('aria-label', 'Unsent voice note');
      d.innerHTML = `<h3>Recording stopped</h3><p class="copy-hint">Your note hasn’t been sent. Copy it before closing.</p>
        <textarea readonly aria-label="Unsent voice note"></textarea>
        <div class="d-row"><button type="button" class="btn">Close</button><button type="button" class="btn prime">Copy note</button></div>`;
      d.querySelector('textarea').value = text;
      d.querySelector('button').onclick = () => d.close();
      d.querySelector('.prime').onclick = () => copyText(text);
      d.addEventListener('close', () => d.remove(), { once: true });
      document.body.append(d);
      d.showModal();
      return;
    }
    // Only where the capture began: switching chats (or between Home and a chat) while it was being transcribed
    // mustn't put the words, or send them, somewhere else.
    if (moved) {
      flashHud('done', 'Not added: you moved on', `“${text.slice(0, 90)}”`, 3600);
      return;
    }
    if (!target) {
      flashHud('done', 'Heard', `“${text.slice(0, 90)}” — open a chat or say a command`, 3200);
      return;
    }

    const prev = target.value;
    target.value = prev && prev.trim() ? `${prev.replace(/\s+$/, '')} ${text}` : text;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    if (taChat && typeof grow === 'function') grow();
    target.focus();

    const chatKey = c ? c.key : null;
    const dictated = target.value;
    const doSend = async () => {
      // Sent only if it's still the same chat (or Home) with the words still there.
      const now = openChat();
      const box = chatKey ? $('cText') : $('v6LText');
      if ((now ? now.key : null) !== chatKey || !box || box.value !== dictated) {
        toast('Not sent: the chat or the message changed. It’s still in its box.', 3000);
        return;
      }
      if (chatKey) {
        st.lastVoiceChatKey = chatKey;
        const form = $('cCompose');
        if (form) form.requestSubmit ? form.requestSubmit() : $('cSend')?.click();
      } else if (typeof V6Home === 'object' && V6Home.launch) {
        await V6Home.launch();
      }
    };

    if (mode === 'draft') {
      flashHud('done', review ? 'Recording stopped · Check draft before sending' : 'Dictated', `“${text.slice(0, 90)}”`, review ? 4200 : 1800);
      if (cfg().chimes !== false) VoiceAudio.cue('ok');
    } else if (mode === 'instant') {
      flashHud('done', 'Sent', `“${text.slice(0, 90)}”`, 1400);
      if (cfg().chimes !== false) VoiceAudio.cue('ok');
      await doSend();
    } else {
      startCountdown(text, doSend, c ? (c.title || c.folder || '') : '');
    }
  }

  async function toggleListening(source = 'toggle') {
    if (st.mode === 'listening') return finishListening();
    return beginListening(source);
  }

  async function toggleSetupTest() {
    if (VoiceSetup.testing || (st.mode === 'listening' && st.source === 'setup-test')) {
      VoiceSetup.testing = false;
      renderVoiceBox();
      return finishListening();
    }
    VoiceSetup.testing = true;
    VoiceSetup.testResult = null;
    renderVoiceBox();
    const ok = await beginListening('setup-test');
    if (!ok) { VoiceSetup.testing = false; renderVoiceBox(); }
  }

  /* ---------- Always-on Wake Word loop (Phase 4) ---------- */
  async function startWakeLoop() {
    if (st.wakeRunning || st.mode !== 'idle') return;
    if (!cfg().enabled || !cfg().wakeEnabled || !canWake()) return;
    if (cfg().muteWake || st.wakeMute) return;
    if (typeof inQuietHours === 'function' && inQuietHours()) return;
    if (navigator.webdriver) return;
    // Only at the PC: the wake word listens on this computer's microphone, not a phone's or another PC's view.
    if (window.REMOTE) return;
    st.wakeRunning = true;
    st.wakeQueue = [];
    syncMicButtons();
    try {
      await VoiceAudio.start({
        deviceId: cfg().deviceId || '',
        keepBuffer: false,
        onChunk: chunk => {
          if (!st.wakeRunning) return;
          // Talk-back playing: its own words aren't listened to.
          if (VoiceAudio.isPlaying()) { st.wakeQueue = []; return; }
          st.wakeQueue.push(chunk);
          // Audio that waits while the server is busy is kept (up to ~3 s) and sent together, not dropped:
          // a phrase with a hole in it isn't recognised.
          const cap = st.wakeChecking ? 120 : 24;
          if (st.wakeQueue.length > cap) st.wakeQueue.splice(0, st.wakeQueue.length - cap);
          sendWakeAudio();
        },
      });
      // (Stopped while the mic was opening: VoiceAudio.stop cancelled the start, which threw into the catch.)
    } catch {
      st.wakeRunning = false;
      syncMicButtons();
    }
  }

  function sendWakeAudio() {
    if (st.wakeInFlight || st.wakeChecking || !st.wakeRunning || !st.wakeQueue.length) return;
    const parts = st.wakeQueue.splice(0);
    st.wakeSent.push(...parts);
    if (st.wakeSent.length > 20) st.wakeSent.splice(0, st.wakeSent.length - 20);
    st.wakeInFlight = true;
    fetch('/api/voice/chunk?rate=16000&mode=wake', {
      method: 'POST',
      headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/octet-stream' },
      body: parts.length === 1 ? parts[0] : concatBytes(parts),
    })
      .then(async r => {
        if (r.ok) return r.json();
        // Not allowed here, the models being replaced, or an engine that keeps failing: stop instead of asking eight
        // times a second. The minute check starts it again once it can. What needs you is said, once.
        if ([403, 409, 503].includes(r.status)) {
          stopWakeLoop().catch(() => {});
          const j = await r.json().catch(() => ({}));
          const say = { 'voice-wake-phrase': 'The wake phrase can’t be listened for. Pick another in Setup → Voice.', 'voice-engine-crashing': 'The speech engine keeps stopping, so the wake word is paused for a few minutes.' }[j.reason];
          if (say && st.wakeWarned !== j.reason) { st.wakeWarned = j.reason; toast(say, 6000); }
        }
        return null;
      })
      .then(j => {
        if (j && j.wake && st.wakeRunning) checkWake().catch(() => {});
      })
      .catch(() => {})
      .finally(() => {
        st.wakeInFlight = false;
        if (st.wakeRunning) sendWakeAudio();
      });
  }

  // The spotter now and then fires on a look-alike ("Hey, can you check the stitches…"). Before it chimes, the
  // speech model checks the last couple of seconds really hold the wake phrase; ordinary talk goes by without a
  // sound. Meanwhile nothing more is sent to the spotter: what's said next waits in st.wakeQueue, and
  // beginListening carries it, with the phrase, into the command.
  async function checkWake() {
    if (st.wakeChecking) return;
    const heard = st.wakeSent.slice(-18);
    if (!heard.length) return;
    const queue = st.wakeQueue; // a new array once the loop stops or listening starts: then this wake is old news
    st.wakeChecking = true;
    let go = true;
    try {
      const r = await fetch('/api/voice/transcribe?rate=16000', {
        method: 'POST',
        headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/octet-stream' },
        body: concatBytes(heard),
      });
      // Couldn't check: the spotter is trusted.
      if (r.ok) {
        const j = await r.json().catch(() => ({}));
        go = VoiceRouter.afterWake(j.text || '', cfg().wakePhrase) !== null;
      }
    } catch { /* trusted, as above */ }
    finally { st.wakeChecking = false; }
    if (!st.wakeRunning || st.mode !== 'idle' || st.wakeQueue !== queue) return;
    if (go) await beginListening('wake');
    else sendWakeAudio();
  }

  async function stopWakeLoop() {
    if (!st.wakeRunning) return;
    st.wakeRunning = false;
    st.wakeInFlight = false;
    st.wakeQueue = [];
    await VoiceAudio.stop().catch(() => {});
    syncMicButtons();
  }

  function maybeResumeWake() {
    if (st.mode !== 'idle') return;
    if (cfg().enabled && cfg().wakeEnabled && canWake() && !cfg().muteWake && !st.wakeMute) {
      if (typeof inQuietHours === 'function' && inQuietHours()) return;
      startWakeLoop().catch(() => {});
    }
  }

  async function toggleWakeMute() {
    st.wakeMute = !st.wakeMute;
    if (st.wakeMute) {
      await stopWakeLoop();
      toast('Wake word muted.', 1800);
    } else {
      toast('Wake word listening again.', 1800);
      maybeResumeWake();
    }
    syncMicButtons();
  }

  /* ---------- Optional Local Kokoro Talk-Back (Phase 5) ---------- */
  function speak(text, { force = false } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return Promise.resolve();
    if (!force && (!cfg().enabled || (cfg().talkBack || 'off') === 'off' || !canSpeak())) return Promise.resolve();
    if (!force && typeof inQuietHours === 'function' && inQuietHours()) return Promise.resolve();
    if (st.mode === 'listening') return Promise.resolve(); // never talk over active mic capture
    return new Promise(resolve => {
      st.speakQueue.push({ text: clean, resolve });
      if (st.speaking) return;
      drainSpeakQueue();
    });
  }
  async function drainSpeakQueue() {
    if (st.speaking) return;
    st.speaking = true;
    try {
      while (st.speakQueue.length) {
        if (st.mode === 'listening') {
          for (const it of st.speakQueue.splice(0)) it.resolve();
          break;
        }
        const next = st.speakQueue.shift();
        try {
          const r = await fetch('/api/voice/speak', {
            method: 'POST',
            headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/json' },
            body: JSON.stringify({ text: next.text }),
          });
          if (r.ok && st.mode !== 'listening') {
            const buf = await r.arrayBuffer();
            if (st.mode !== 'listening') await VoiceAudio.playWav(buf);
          }
        } catch { /* ignore */ }
        finally { next.resolve(); }
      }
    } finally {
      for (const it of st.speakQueue.splice(0)) it.resolve();
      st.speaking = false;
    }
  }

  function speakFeedback(tier, text) {
    const mode = cfg().talkBack || 'off';
    if (mode === 'off' || !cfg().enabled || !canSpeak()) return;
    const rank = { confirm: 1, needs: 2, summaries: 3 };
    if ((rank[mode] || 0) >= (rank[tier] || 99)) speak(text).catch(() => {});
  }

  function onChatEvent(kind, x) {
    if (!cfg().enabled || !x) return;
    const k = x.key || x.sessionId || '';
    const sig = kind === 'needs'
      ? `needs:${(x.pending || []).map(p => p.requestId).join(',')}`
      : `reply:${x.finishedAt || ''}`;
    if (st.lastReplySeen.get(k) === sig) return;
    st.lastReplySeen.set(k, sig);
    if (st.lastReplySeen.size > 60) st.lastReplySeen.delete(st.lastReplySeen.keys().next().value);

    // Phase 5 talk-back hook (uses VoiceDigest when loaded).
    if (kind === 'needs') {
      const p = (x.pending || [])[0];
      const msg = window.VoiceDigest && typeof window.VoiceDigest.formatNeeds === 'function'
        ? window.VoiceDigest.formatNeeds(x, p)
        : `${x.title || 'A chat'} needs your approval.`;
      speakFeedback('needs', msg);
      return;
    }
    if (kind === 'reply') {
      const msg = window.VoiceDigest && typeof window.VoiceDigest.summarizeReply === 'function'
        ? window.VoiceDigest.summarizeReply(x)
        : `${x.title || 'Your chat'} finished replying.`;
      const oc = openChat();
      const viewing = !!(oc && oc.key && x.key === oc.key);
      const rearm = !!(cfg().continuousMode && viewing && st.lastVoiceChatKey === x.key && st.mode === 'idle' && canVad());
      if (cfg().talkBack === 'summaries' && canSpeak()) {
        speak(msg).then(() => { if (rearm && st.mode === 'idle') beginListening('toggle').catch(() => {}); }).catch(() => {});
      } else if (rearm) {
        setTimeout(() => { if (st.mode === 'idle') beginListening('toggle').catch(() => {}); }, 350);
      }
    }
  }

  function onStatus(next) {
    st.status = next;
    // Voice turned off: everything stops, the capture under way and a countdown too, not only the wake word.
    if (!cfg().enabled && st.mode !== 'idle') cancelAll().catch(() => {});
    syncMicButtons();
    if (cfg().enabled && cfg().wakeEnabled && canWake() && !cfg().muteWake && !st.wakeMute) {
      if (st.mode === 'idle' && !st.wakeRunning) startWakeLoop().catch(() => {});
    } else if (st.wakeRunning) {
      stopWakeLoop().catch(() => {});
    }
  }

  function boot(initial) {
    st.status = initial;
    ensureHud();
    syncMicButtons();
    if (window.desktop && window.desktop.voice && window.desktop.voice.onEvent) {
      window.desktop.voice.onEvent(ev => {
        if (!ev || !ev.type) return;
        if (ev.type === 'ptt-start') beginListening('ptt').catch(() => {});
        else if (ev.type === 'ptt-end' && st.source === 'ptt') {
          // The desktop key watcher also releases a stuck hold after 90 seconds.
          finishListening({ review: Date.now() - st.captureAt >= 89000 }).catch(() => {});
        }
        else if (ev.type === 'ptt-fallback') {
          if (st.mode === 'listening' && st.source === 'ptt') {
            st.source = 'toggle';
            st.title = 'Listening…';
            st.sub = 'Press key again or click Done to transcribe';
            renderHud();
          }
        }
        else if (ev.type === 'toggle') toggleListening('toggle').catch(() => {});
        else if (ev.type === 'mute-wake-toggle') toggleWakeMute().catch(() => {});
      });
    }
    maybeResumeWake();
    // Auto-reconnect wake loop if mic/headset changes, and auto-pause/resume across Quiet Hours boundaries.
    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        if (typeof loadVoiceDevices === 'function') loadVoiceDevices().catch(() => {});
        if (st.wakeRunning) {
          stopWakeLoop().then(() => setTimeout(maybeResumeWake, 400)).catch(() => {});
        }
      });
    }
    setInterval(() => {
      if (!cfg().enabled || !cfg().wakeEnabled || !canWake()) return;
      const quiet = typeof inQuietHours === 'function' && inQuietHours();
      if (quiet && st.wakeRunning) stopWakeLoop().catch(() => {});
      else if (!quiet && !st.wakeRunning && st.mode === 'idle' && !cfg().muteWake && !st.wakeMute) maybeResumeWake();
      syncMicButtons();
    }, 60000);
  }

  // Any edit means the speaker is still composing. Leave the text for an explicit send.
  document.addEventListener('input', e => {
    if (st.mode !== 'countdown' || !['cText', 'v6LText'].includes(e.target.id)) return;
    if (cancelCountdown()) {
      toast('Voice send cancelled. Your edit is in the draft.', 2000);
      maybeResumeWake();
    }
  });

  // Click handlers for chat mic, home mic, and wake pill.
  document.addEventListener('click', wrap(async e => {
    if (e.target.closest('#cVoice')) return toggleListening('chat');
    if (e.target.closest('#v6LVoice')) return toggleListening('home');
    if (e.target.closest('#vcWakePill')) return toggleWakeMute();
    return undefined;
  }));

  // In-window keyboard shortcuts: Esc cancels voice; Alt+` works inside browser mode too!
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && st.mode !== 'idle') {
      e.preventDefault();
      e.stopPropagation();
      cancelAll().catch(() => {});
      return;
    }
    // Browser fallback when desktop globalShortcut isn't present: hold Alt+` to push-to-talk.
    if (!window.desktop && cfg().enabled && e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'Backquote' && !e.repeat) {
      e.preventDefault();
      if (e.shiftKey) { toggleListening('toggle').catch(() => {}); return; }
      st.inPageHold = true;
      beginListening('ptt').catch(() => {});
    }
  }, true);

  document.addEventListener('keyup', e => {
    if (!st.inPageHold) return;
    if (e.code === 'Backquote' || e.key === 'Alt') {
      st.inPageHold = false;
      if (st.source === 'ptt') finishListening().catch(() => {});
    }
  }, true);
  // The window losing focus mid-hold never gets the key-up: treat it as letting go.
  const letGo = () => {
    if (!st.inPageHold) return;
    st.inPageHold = false;
    if (st.source === 'ptt') finishListening({ review: true }).catch(() => {});
  };
  window.addEventListener('blur', letGo);
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });

  // Cleanly stop TTS playback if user starts typing into a chat box.
  document.addEventListener('keydown', e => {
    if (VoiceAudio.isPlaying() && e.target && e.target.id === 'cText' && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1) {
      VoiceAudio.stopPlayback();
    }
  });

  // Expose globally for Setup, Palette, Router, and UI tests.
  const apiObj = {
    boot,
    onStatus,
    beginListening,
    finishListening,
    toggleListening,
    toggleSetupTest,
    toggleWakeMute,
    cancelAll,
    speak,
    speakFeedback,
    handleTranscript,
    flashHud,
    askConfirm,
    cancelCountdown,
    awake,
    onChatEvent,
    state: () => ({ mode: st.mode, source: st.source, tint: st.tint, wakeRunning: st.wakeRunning, wakeMute: st.wakeMute, choosing: st.pendingChoice ? st.pendingChoice.cmd.choices.map(c => c.title) : null }),
  };
  window.VoiceUI = apiObj;
  return apiObj;
})();
