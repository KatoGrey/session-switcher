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
    wakeRunning: false,
    wakeInFlight: false,
    wakeMute: false,
    inPageHold: false,
    speakQueue: [],
    speaking: false,
    lastVoiceChatKey: null,
    lastReplySeen: new Map(),
  };

  const cfg = () => (st.status && st.status.config) || {};
  const inst = () => (st.status && st.status.install) || {};
  const canTranscribe = () => !!inst().canTranscribe;
  const canVad = () => !!inst().canVad;
  const canWake = () => !!inst().canWake;
  const canSpeak = () => !!inst().canSpeak;

  function activeTint() {
    if (window.ChatUI && ChatUI.isOpen && ChatUI.isOpen() && window.C && C.provider) return C.provider;
    if (S && S.navProv && S.navProv !== 'all') return S.navProv;
    return 'claude';
  }

  function ensureHud() {
    let el = $('voiceHud');
    if (el) return el;
    document.body.insertAdjacentHTML('beforeend', `
      <aside id="voiceHud" class="vc-hud" hidden role="status" aria-live="polite" data-state="idle" data-tint="claude">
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

  function renderHud() {
    const el = ensureHud();
    const visible = st.mode !== 'idle';
    el.hidden = !visible;
    el.dataset.state = st.mode;
    el.dataset.tint = st.tint;
    el.classList.toggle('on', visible);
    if ($('vcHudTitle')) $('vcHudTitle').textContent = st.title || '';
    if ($('vcHudSub')) $('vcHudSub').textContent = st.sub || '';

    const acts = $('vcHudActs');
    if (acts) {
      if (st.mode === 'listening') {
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
    const meter = $('vcMeterBar');
    if (meter) meter.style.width = `${Math.round(st.level * 100)}%`;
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

  function startCountdown(text, onSend) {
    clearCountdown();
    const sec = Number(cfg().countdownSec) || 2.5;
    st.countdownTotal = Math.max(500, sec * 1000);
    st.countdownEnd = Date.now() + st.countdownTotal;
    st.pendingSend = onSend;
    st.mode = 'countdown';
    st.title = `Sending in ${Math.ceil(st.countdownTotal / 1000)}s…`;
    st.sub = text.slice(0, 120);
    renderHud();
    const fill = $('vcHudBarFill');
    if (fill) fill.style.width = '100%';
    st.countdownTimer = setInterval(() => {
      const left = st.countdownEnd - Date.now();
      if (left <= 0) { flushCountdown(true).catch(() => {}); return; }
      const pct = Math.max(0, Math.min(100, (left / st.countdownTotal) * 100));
      if (fill) fill.style.width = `${pct}%`;
      if ($('vcHudTitle')) $('vcHudTitle').textContent = `Sending in ${(left / 1000).toFixed(1)}s…`;
    }, 80);
  }

  async function resolvePendingConfirm(yes) {
    const fn = st.pendingConfirm;
    st.pendingConfirm = null;
    if (!fn) { st.mode = 'idle'; renderHud(); return; }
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
    speakFeedback('confirm', `${title}. Say confirm to proceed.`);
  }

  async function cancelAll() {
    clearTimeout(st.hideTimer);
    clearCountdown();
    st.pendingConfirm = null;
    st.vadQueue = [];
    VoiceAudio.stopPlayback();
    if (st.mode === 'listening') {
      await VoiceAudio.stop().catch(() => {});
      if (st.source === 'setup-test') { VoiceSetup.testing = false; renderVoiceBox(); }
    }
    st.mode = 'idle';
    st.source = null;
    st.title = '';
    st.sub = '';
    renderHud();
    maybeResumeWake();
  }

  // Pump PCM chunks into Silero VAD during tap-to-toggle or post-wake listening.
  async function pumpVadQueue() {
    if (st.vadInFlight || st.mode !== 'listening') return;
    const chunk = st.vadQueue.shift();
    if (!chunk) return;
    st.vadInFlight = true;
    try {
      const r = await fetch('/api/voice/chunk?rate=16000&mode=vad', {
        method: 'POST',
        headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/octet-stream' },
        body: chunk,
      });
      if (r.ok && st.mode === 'listening') {
        const j = await r.json();
        if (j.ended) {
          st.vadQueue = [];
          await VoiceAudio.stop().catch(() => {});
          st.mode = 'idle';
          const src = st.source;
          st.source = null;
          renderHud();
          await handleTranscript(j.text || '', j.ms || 0, src);
          return;
        }
      }
    } catch { /* ignore chunk error; manual Done still works */ }
    finally {
      st.vadInFlight = false;
      if (st.vadQueue.length && st.mode === 'listening') pumpVadQueue();
    }
  }

  async function beginListening(source = 'toggle') {
    // Instant barge-in: stop any active Kokoro TTS playback immediately.
    VoiceAudio.stopPlayback();
    clearTimeout(st.hideTimer);
    clearCountdown();

    if (!st.status) await loadVoiceStatus();
    if (!canTranscribe()) {
      toast('Download the local English speech model in Setup → Voice first.', 5000);
      openSetupAt('st-voice');
      return false;
    }

    // Pause background wake word while actively capturing a command.
    if (st.wakeRunning) await stopWakeLoop();

    const useVad = canVad() && (source === 'toggle' || source === 'wake');
    st.source = source;
    st.tint = activeTint();
    st.mode = 'listening';
    st.title = source === 'ptt' ? 'Listening…' : useVad ? 'Listening (auto-stop)…' : 'Listening…';
    st.sub = source === 'ptt' ? 'Release key to transcribe' : 'Speak now · click Done or press Esc';
    st.vadQueue = [];
    renderHud();
    if (cfg().chimes !== false) VoiceAudio.cue(source === 'wake' ? 'wake' : 'start');

    if (useVad) {
      fetch('/api/voice/reset', { method: 'POST', headers: { 'x-switcher-token': TOKEN } }).catch(() => {});
    }

    try {
      await VoiceAudio.start({
        deviceId: cfg().deviceId || '',
        keepBuffer: !useVad,
        onLevel: lvl => {
          updateBars(lvl);
          if (st.mode === 'listening') pushDesktopHud(true);
        },
        onChunk: useVad ? chunk => {
          if (st.vadQueue.length < 30) st.vadQueue.push(chunk);
          pumpVadQueue();
        } : null,
      });
      return true;
    } catch (err) {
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

  async function finishListening() {
    if (st.mode !== 'listening') return;
    const src = st.source;
    const pcm = await VoiceAudio.stop().catch(() => new Uint8Array(0));
    if (src === 'setup-test') { VoiceSetup.testing = false; }

    if (!pcm || pcm.byteLength < 640) {
      st.mode = 'idle';
      st.source = null;
      renderHud();
      if (src === 'setup-test') { VoiceSetup.testResult = { text: '', ms: 0 }; renderVoiceBox(); }
      maybeResumeWake();
      return;
    }

    st.mode = 'transcribing';
    st.title = 'Transcribing locally…';
    st.sub = 'Parakeet CPU';
    renderHud();
    if (cfg().chimes !== false) VoiceAudio.cue('stop');

    try {
      const r = await fetch('/api/voice/transcribe?rate=16000', {
        method: 'POST',
        headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/octet-stream' },
        body: pcm,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Transcription failed (${r.status}).`);
      st.source = null;
      await handleTranscript(j.text || '', j.ms || 0, src);
    } catch (err) {
      st.source = null;
      flashHud('error', 'Voice error', err.message || 'Could not transcribe.', 3500);
      if (cfg().chimes !== false) VoiceAudio.cue('err');
      maybeResumeWake();
    }
  }

  async function handleTranscript(rawText, ms, src) {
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

    if (!text) {
      flashHud('done', 'Didn’t catch that', '', 1300);
      maybeResumeWake();
      return;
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
    }

    // Phase 3 Command Router hook (if loaded and not forced to a single input box).
    if (window.VoiceRouter && typeof window.VoiceRouter.route === 'function') {
      const routed = await window.VoiceRouter.route(text, {
        source: src,
        confirmRisky: cfg().confirmRiskyApproval !== false,
        askConfirm,
        flashHud,
        speakFeedback,
      });
      if (routed && routed.handled) {
        if (cfg().chimes !== false && routed.ok !== false) VoiceAudio.cue('ok');
        maybeResumeWake();
        return;
      }
    }

    // Dictation fallback: insert into active chat or Home launcher.
    await dictateText(text, src);
    maybeResumeWake();
  }

  async function dictateText(text, src) {
    const mode = cfg().sendMode || 'countdown';
    const inChat = !!(window.ChatUI && ChatUI.isOpen && ChatUI.isOpen());
    const taChat = inChat ? $('cText') : null;
    const taHome = !inChat && src !== 'chat' ? $('v6LText') : null;
    const target = taChat || taHome;

    if (!target) {
      flashHud('done', 'Heard', `“${text.slice(0, 90)}” — open a chat or say a command`, 3200);
      return;
    }

    const prev = target.value;
    target.value = prev && prev.trim() ? `${prev.replace(/\s+$/, '')} ${text}` : text;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    if (taChat && typeof grow === 'function') grow();
    target.focus();

    const doSend = async () => {
      if (taChat) {
        if (window.C && C.key) st.lastVoiceChatKey = C.key;
        const form = $('cCompose');
        if (form) form.requestSubmit ? form.requestSubmit() : $('cSend')?.click();
      } else if (taHome && typeof V6Home === 'object' && V6Home.launch) {
        await V6Home.launch();
      }
    };

    if (mode === 'draft') {
      flashHud('done', 'Dictated', `“${text.slice(0, 90)}”`, 1800);
      if (cfg().chimes !== false) VoiceAudio.cue('ok');
    } else if (mode === 'instant') {
      flashHud('done', 'Sent', `“${text.slice(0, 90)}”`, 1400);
      if (cfg().chimes !== false) VoiceAudio.cue('ok');
      await doSend();
    } else {
      startCountdown(text, doSend);
    }
  }

  async function toggleListening(source = 'toggle') {
    if (st.mode === 'listening') return finishListening();
    if (st.mode === 'countdown') return flushCountdown(true);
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
    st.wakeRunning = true;
    syncMicButtons();
    try {
      await VoiceAudio.start({
        deviceId: cfg().deviceId || '',
        keepBuffer: false,
        onChunk: chunk => {
          if (!st.wakeRunning || st.wakeInFlight) return;
          st.wakeInFlight = true;
          fetch('/api/voice/chunk?rate=16000&mode=wake', {
            method: 'POST',
            headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/octet-stream' },
            body: chunk,
          })
            .then(r => (r.ok ? r.json() : null))
            .then(j => {
              if (j && j.wake && st.wakeRunning) {
                beginListening('wake').catch(() => {});
              }
            })
            .catch(() => {})
            .finally(() => { st.wakeInFlight = false; });
        },
      });
    } catch {
      st.wakeRunning = false;
      syncMicButtons();
    }
  }

  async function stopWakeLoop() {
    if (!st.wakeRunning) return;
    st.wakeRunning = false;
    st.wakeInFlight = false;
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
  async function speak(text, { force = false } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (!force && (!cfg().enabled || (cfg().talkBack || 'off') === 'off' || !canSpeak())) return;
    if (!force && typeof inQuietHours === 'function' && inQuietHours()) return;
    if (st.mode === 'listening') return; // never talk over active mic capture
    st.speakQueue.push(clean);
    if (st.speaking) return;
    st.speaking = true;
    try {
      while (st.speakQueue.length) {
        if (st.mode === 'listening') { st.speakQueue = []; break; }
        const next = st.speakQueue.shift();
        const r = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/json' },
          body: JSON.stringify({ text: next }),
        });
        if (!r.ok) continue;
        const buf = await r.arrayBuffer();
        if (st.mode === 'listening') break;
        await VoiceAudio.playWav(buf);
      }
    } catch { /* ignore */ }
    finally { st.speaking = false; }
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
      const viewing = !!(window.ChatUI && ChatUI.isOpen && ChatUI.isOpen() && window.C && C.key && x.key === C.key);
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
        else if (ev.type === 'ptt-end') finishListening().catch(() => {});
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
      finishListening().catch(() => {});
    }
  }, true);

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
    onChatEvent,
    state: () => ({ mode: st.mode, source: st.source, tint: st.tint, wakeRunning: st.wakeRunning, wakeMute: st.wakeMute }),
  };
  window.VoiceUI = apiObj;
  return apiObj;
})();
