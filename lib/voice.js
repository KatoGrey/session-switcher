'use strict';
// Local Voice Control manager: persists DATA_DIR/voice.json, coordinates model downloads,
// lazily spawns the isolated worker process (0 MB RAM / 0% CPU when unused), and handles
// transcription, streaming VAD/wake-word chunks, and Kokoro TTS synthesis.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const store = require('./store');
const models = require('./voice-models');
const voiceKws = require('./voice-kws');

const KOKORO_VOICES = [
  { sid: 0, id: 'af', label: 'Default (US Female)' },
  { sid: 1, id: 'af_bella', label: 'Bella (US Female)' },
  { sid: 2, id: 'af_nicole', label: 'Nicole (US Female)' },
  { sid: 3, id: 'af_sarah', label: 'Sarah (US Female)' },
  { sid: 4, id: 'af_sky', label: 'Sky (US Female)' },
  { sid: 5, id: 'am_adam', label: 'Adam (US Male)' },
  { sid: 6, id: 'am_michael', label: 'Michael (US Male)' },
  { sid: 7, id: 'bf_emma', label: 'Emma (UK Female)' },
  { sid: 8, id: 'bf_isabella', label: 'Isabella (UK Female)' },
  { sid: 9, id: 'bm_george', label: 'George (UK Male)' },
  { sid: 10, id: 'bm_lewis', label: 'Lewis (UK Male)' },
];

const SEND_MODES = ['draft', 'countdown', 'instant'];
const TALK_BACK_MODES = ['off', 'confirm', 'needs', 'summaries'];
const KEY_RE = /^[\w+`;',./[\]\\=-]{2,40}$/;

// How long things may take, and how the worker is kept in check. Tests pass shorter ones (`timing`).
const DEFAULT_TIMING = {
  readyMs: 15000,          // the worker has this long to start
  callMs: 0,               // 0: each call's own limit (chunks 30 s, transcription 60 s, speech 45 s)
  callScale: 1,            // each call's own limit times this (tests shorten them all alike)
  stopMs: 1500,            // a polite shutdown, then it is killed
  exitWaitMs: 5000,        // the most stop() waits for a killed worker to be gone
  wakeRecentMs: 30000,     // a wake chunk this recent means the wake word is listening
  backoffMs: 3000,         // no new worker this soon after one crashed
  crashLimit: 3,           // after this many crashes in a row, refuse quickly...
  crashCooldownMs: 180000, // ...for this long (or until a setting changes or models are downloaded)
  installTtlMs: 30000,     // look at the model folders again at most this often
};

const defaultConfig = (platform = process.platform) => ({
  enabled: false,
  pttKey: platform === 'darwin' ? 'Control+`' : 'Alt+`',
  toggleKey: platform === 'darwin' ? 'Control+Shift+`' : 'Alt+Shift+`',
  sendMode: 'countdown',
  pauseSec: 3,             // hands-free commands only, 0 waits for Done
  countdownSec: 2.5,
  confirmRiskyApproval: true,
  deviceId: '',
  wakeEnabled: false,
  wakePhrase: 'hey switcher',
  wakeSensitivity: 0.3,
  muteWake: false,
  continuousMode: false,
  talkBack: 'off',
  ttsVoice: 3,
  ttsSpeed: 1.05,
  idleUnloadMin: 5,
  chimes: true,
  floatingHud: true,
  threads: 0,
});

const clamp = (n, lo, hi, fallback) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
};

// The page records at 16 kHz; anything outside what a microphone gives is pulled into range.
const clampRate = r => Math.round(clamp(Number(r) || 16000, 8000, 48000, 16000));

const cleanWakePhrase = s => String(s || '').replace(/[^a-zA-Z0-9\s'-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48).toLowerCase();
// The wake word model spells words with letters; a word with none ("42") can't be heard at all.
const wakeWordsSpellable = clean => clean.split(' ').every(w => /[a-z]/.test(w));

function sanitizeConfig(raw, base) {
  const out = { ...base };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of ['enabled', 'confirmRiskyApproval', 'wakeEnabled', 'muteWake', 'continuousMode', 'chimes', 'floatingHud']) {
    if (typeof raw[k] === 'boolean') out[k] = raw[k];
  }
  for (const k of ['pttKey', 'toggleKey']) {
    if (typeof raw[k] === 'string') {
      const s = raw[k].trim();
      if (s === '' || KEY_RE.test(s)) out[k] = s;
    }
  }
  if (SEND_MODES.includes(raw.sendMode)) out.sendMode = raw.sendMode;
  if ([0, 1.5, 3, 5, 8].includes(raw.pauseSec)) out.pauseSec = raw.pauseSec;
  if (TALK_BACK_MODES.includes(raw.talkBack)) out.talkBack = raw.talkBack;
  if (raw.countdownSec !== undefined) out.countdownSec = Math.round(clamp(raw.countdownSec, 0.5, 10, out.countdownSec) * 10) / 10;
  if (typeof raw.deviceId === 'string') out.deviceId = raw.deviceId.slice(0, 200);
  if (typeof raw.wakePhrase === 'string') {
    const clean = cleanWakePhrase(raw.wakePhrase);
    if (clean.length >= 2 && wakeWordsSpellable(clean)) out.wakePhrase = clean;
  }
  if (raw.wakeSensitivity !== undefined) out.wakeSensitivity = Math.round(clamp(raw.wakeSensitivity, 0.05, 0.95, out.wakeSensitivity) * 100) / 100;
  if (raw.ttsVoice !== undefined) out.ttsVoice = Math.round(clamp(raw.ttsVoice, 0, KOKORO_VOICES.length - 1, out.ttsVoice));
  if (raw.ttsSpeed !== undefined) out.ttsSpeed = Math.round(clamp(raw.ttsSpeed, 0.6, 2.0, out.ttsSpeed) * 100) / 100;
  if (raw.idleUnloadMin !== undefined) out.idleUnloadMin = clamp(raw.idleUnloadMin, 0, 120, out.idleUnloadMin);
  if (raw.threads !== undefined) out.threads = Math.round(clamp(raw.threads, 0, 16, out.threads));
  return out;
}

const voiceError = (message, status, reason) => Object.assign(new Error(message), { status, ...(reason ? { reason } : {}) });

function createVoice({
  dataDir,
  workerScript = path.join(__dirname, 'voice-worker.js'),
  runAsNode = {},
  platform = process.platform,
  arch = process.arch,
  log = () => {},
  onEvent = () => {},
  fetchImpl,
  extractImpl,
  compileKeywords = voiceKws.compileKeywordsFile,
  timing = {},
} = {}) {
  const T = { ...DEFAULT_TIMING, ...timing };
  const file = path.join(dataDir, 'voice.json');
  const base = defaultConfig(platform);
  let cfg = sanitizeConfig(store.loadOwnJson(file, null, log), base);

  const NONE_LOADED = () => ({ stt: false, vad: false, kws: false, tts: false });
  let proc = null;
  let procReady = null;
  let reqSeq = 0;
  const pending = new Map();      // id -> { child, resolve, reject, timer }
  const children = new Set();     // every worker process not yet exited (one killed a moment ago may still be going)
  const settled = new WeakSet();  // workers stopped on purpose or already counted as failed
  let idleTimer = null;
  let lastUsedAt = 0;
  const modelUsedAt = { stt: 0, vad: 0, kws: 0, tts: 0 };
  let workerLoaded = NONE_LOADED();
  let workerRss = 0;
  let streamBusy = false;
  // 'download' or 'delete' while model files are being replaced or removed: no worker may load them meanwhile.
  let busy = null;
  let cancelPending = false;
  // Crashes in a row (reset by any answer from a worker, a settings change or a download).
  let crashes = 0;
  let crashAt = 0;
  let crashWhy = '';

  // Short in-memory LRU cache for repeated TTS confirmations ("Allowed", "Sent").
  const ttsCache = new Map();
  const TTS_CACHE_MAX = 24;

  const emit = ev => {
    try { onEvent(ev); } catch { /* listener error */ }
  };

  const downloader = models.createDownloader({
    dataDir,
    platform,
    arch,
    ...(fetchImpl ? { fetchImpl } : {}),
    ...(extractImpl ? { extractImpl } : {}),
    log,
    onProgress: p => emit({ kind: 'download', download: p }),
  });

  function saveConfig() {
    try { store.writeJsonAtomic(file, cfg); } catch (err) { log(`Voice: couldn’t save voice.json: ${err.message}`); }
  }

  // ---------- what is installed (cached: every wake chunk asks) ----------

  let instCache = null;
  let instAt = 0;
  function install() {
    const now = Date.now();
    if (!instCache || now - instAt > T.installTtlMs) {
      instCache = models.inspectInstall(dataDir, { platform, arch, countBytes: false });
      instAt = now;
    }
    return instCache;
  }
  // The Setup page's view, with folder sizes; it refreshes the cache too.
  function freshInstall() {
    instCache = models.inspectInstall(dataDir, { platform, arch });
    instAt = Date.now();
    return instCache;
  }

  // ---------- the wake phrase, compiled once per phrase and sensitivity ----------

  let kwsEntry = null; // { sig, text, written }
  function keywordsFor(phrase, sensitivity, inst) {
    const tokens = inst.paths.kws && inst.paths.kws.tokens;
    const sig = JSON.stringify([phrase, sensitivity, tokens]);
    if (kwsEntry && kwsEntry.sig === sig) return kwsEntry;
    let text = '';
    if (typeof compileKeywords === 'function' && tokens) {
      try { text = compileKeywords(phrase, tokens, { threshold: sensitivity, score: 1.5 }) || ''; } catch (err) { log(`Voice: couldn’t build the wake phrase: ${err.message}`); }
    }
    kwsEntry = { sig, text, written: false };
    return kwsEntry;
  }

  // The keywords file for the current phrase. Never the model's sample keywords.txt: those are other
  // phrases ("HELLO WORLD", "HI GOOGLE"…), so falling back to it would wake on words you never chose.
  function resolveKeywordsFile(inst) {
    const entry = keywordsFor(cfg.wakePhrase, cfg.wakeSensitivity, inst);
    if (!entry.text) {
      throw voiceError(`The wake phrase “${cfg.wakePhrase}” can’t be spelled by the wake word model. Choose another phrase in Setup → Voice.`, 409, 'voice-wake-phrase');
    }
    const target = path.join(models.voiceRoot(dataDir), 'keywords-active.txt');
    if (!entry.written) {
      fs.writeFileSync(target, `${entry.text}\n`, 'utf8');
      entry.written = true;
    }
    return target;
  }

  // Why a new wake phrase can't be used, or '' when it can.
  function wakePhraseProblem(clean) {
    if (clean.length < 2) return '';
    if (!wakeWordsSpellable(clean)) return `“${clean}” can’t be a wake phrase: the wake word model only hears words spelled with letters (write “one”, not “1”).`;
    const inst = install();
    if (inst.paths.kws && !keywordsFor(clean, cfg.wakeSensitivity, inst).text) return `The wake word model can’t spell “${clean}”. Try other English words.`;
    return '';
  }

  // Settings changed, models downloaded or removed: look again, and let a crashing engine try again.
  function invalidate({ keywords = false } = {}) {
    instCache = null;
    if (keywords) kwsEntry = null;
    crashes = 0;
    crashAt = 0;
    crashWhy = '';
  }

  // ---------- crashes and backoff ----------

  function noteCrash(why) {
    crashes++;
    crashAt = Date.now();
    crashWhy = why;
    log(`Voice: ${why}.`);
  }

  function retryAt() {
    if (!crashes) return 0;
    return crashAt + (crashes >= T.crashLimit ? T.crashCooldownMs : T.backoffMs);
  }

  function checkBackoff() {
    const at = retryAt();
    if (!at || Date.now() >= at) return;
    if (crashes >= T.crashLimit) {
      throw voiceError(`The local voice engine keeps stopping on this PC (${crashWhy}). It will try again in a few minutes, or straight away after you change a voice setting or download the models again.`, 409, 'voice-engine-crashing');
    }
    throw voiceError('The local voice engine is restarting. Try again in a moment.', 409, 'voice-engine-restarting');
  }

  function checkNotBusy() {
    if (busy === 'download') throw voiceError('Voice is downloading. Try again when the download finishes.', 409, 'voice-downloading');
    if (busy === 'delete') throw voiceError('Voice models are being removed.', 409, 'voice-busy');
  }

  // ---------- the worker process ----------

  function armIdleTimer(delay) {
    if (!proc || !(cfg.idleUnloadMin > 0)) {
      clearTimeout(idleTimer);
      idleTimer = null;
      return;
    }
    if (idleTimer && delay === undefined) return;
    clearTimeout(idleTimer);
    const now = Date.now();
    const idleMs = cfg.idleUnloadMin * 60e3;
    const d = delay !== undefined ? delay : wakeListening(now) ? T.wakeRecentMs : Math.max(50, lastUsedAt + idleMs - now);
    idleTimer = setTimeout(idleCheck, d);
    if (idleTimer.unref) idleTimer.unref();
  }

  function rearmIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = null;
    armIdleTimer();
  }

  // Wake word chunks arrived lately. Only then does the worker stay: wake turned on in settings but not
  // listening (tray mute, quiet hours, window closed, no microphone) sends nothing, so it unloads as usual.
  const wakeListening = (now = Date.now()) => now - modelUsedAt.kws < T.wakeRecentMs;

  function idleCheck() {
    idleTimer = null;
    if (!proc || !(cfg.idleUnloadMin > 0)) return;
    const now = Date.now();
    const idleMs = cfg.idleUnloadMin * 60e3;
    if (!wakeListening(now)) {
      if (now - lastUsedAt >= idleMs) {
        if (pending.size === 0 && !streamBusy) {
          log(`Voice: unloading idle worker after ${cfg.idleUnloadMin} min.`);
          stopWorker().catch(() => {});
          return;
        }
        armIdleTimer(1000);
        return;
      }
    } else {
      // The wake word keeps listening; the big models it isn't using go on their own.
      const idle = ['stt', 'vad', 'tts'].filter(m => workerLoaded[m] && now - modelUsedAt[m] >= idleMs);
      if (idle.length) unloadModels(idle);
    }
    armIdleTimer();
  }

  async function unloadModels(list) {
    try {
      await callWorker('unload', { models: list }, 10000, { touch: false });
      for (const m of list) workerLoaded[m] = false;
      log(`Voice: let go of the idle ${list.join(', ')} model${list.length > 1 ? 's' : ''}; the wake word keeps listening.`);
    } catch { /* the worker went away; nothing left to unload */ }
  }

  function rejectAll(child, err) {
    for (const [id, p] of pending) {
      if (p.child !== child) continue;
      pending.delete(id);
      clearTimeout(p.timer);
      p.reject(err);
    }
  }

  // Forgets a worker (when it is the current one) and fails the calls waiting on it.
  function forget(child, err) {
    if (proc === child) {
      proc = null;
      procReady = null;
      workerLoaded = NONE_LOADED();
      workerRss = 0;
      clearTimeout(idleTimer);
      idleTimer = null;
      emit({ kind: 'worker', running: false });
    }
    rejectAll(child, err);
  }

  // A worker that didn't start in time or got stuck: counted as a crash, forgotten and killed, so the
  // next call starts a fresh one (after the backoff).
  function failWorker(child, why) {
    if (settled.has(child)) return;
    settled.add(child);
    noteCrash(why);
    forget(child, voiceError(`The voice engine stopped: ${why}.`, 503));
    try { child.kill(); } catch { /* gone */ }
  }

  function spawnWorker() {
    if (proc && procReady) return procReady;
    checkBackoff();
    const env = { ...process.env, ...runAsNode };
    const child = spawn(process.execPath, [workerScript], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    });
    proc = child;
    children.add(child);
    // A write after the worker died (EPIPE) must not become an uncaught error; its exit handler reports it.
    child.stdin.on('error', () => {});
    let buf = '';
    let settledReady = false;

    const ready = new Promise((resolve, reject) => {
      const readyTimer = setTimeout(() => {
        if (settledReady) return;
        settledReady = true;
        reject(new Error('Voice worker did not start in time.'));
        failWorker(child, 'the voice worker did not start in time');
      }, T.readyMs);
      if (readyTimer.unref) readyTimer.unref();

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.event === 'ready') {
            if (!settledReady) { settledReady = true; clearTimeout(readyTimer); resolve(child); }
            continue;
          }
          child.voiceRepliedAt = Date.now();
          if (proc === child && crashes) { crashes = 0; crashAt = 0; crashWhy = ''; }
          const req = pending.get(msg.id);
          if (!req || req.child !== child) continue;
          pending.delete(msg.id);
          clearTimeout(req.timer);
          if (msg.ok) req.resolve(msg);
          else req.reject(new Error(msg.error || 'Voice worker error.'));
        }
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', d => {
        const s = d.trim();
        if (s) log(`Voice worker: ${s.slice(0, 300)}`);
      });

      child.on('error', err => {
        if (!settledReady) { settledReady = true; clearTimeout(readyTimer); reject(err); }
        failWorker(child, `the voice worker failed (${err.message})`);
      });

      child.on('exit', (code, signal) => {
        clearTimeout(readyTimer);
        children.delete(child);
        if (!settledReady) { settledReady = true; reject(new Error('Voice worker exited before becoming ready.')); }
        if (!settled.has(child)) {
          settled.add(child);
          noteCrash(`the voice worker stopped unexpectedly (${signal || `exit code ${code}`})`);
          forget(child, voiceError('The voice engine stopped unexpectedly.', 503));
        } else {
          forget(child, voiceError('The voice engine was stopped.', 409, 'voice-stopped'));
        }
      });
    });
    ready.catch(() => {}); // a caller always awaits it; this keeps a late rejection from going unhandled
    procReady = ready;

    emit({ kind: 'worker', running: true });
    return ready;
  }

  // touch: false for housekeeping (per-model unload, stream reset) that shouldn't count as use.
  async function callWorker(op, payload = {}, timeoutMs = 45000, { touch = true } = {}) {
    checkNotBusy();
    const child = await spawnWorker();
    if (proc !== child) throw voiceError('The voice engine was stopped.', 409, 'voice-stopped');
    if (touch) lastUsedAt = Date.now();
    const id = ++reqSeq;
    const limit = T.callMs || Math.round(timeoutMs * T.callScale);
    return new Promise((resolve, reject) => {
      const sentAt = Date.now();
      let extensions = 0;
      const entry = { child, resolve, reject, timer: null };
      const onTimeout = () => {
        if (pending.get(id) !== entry) return;
        // Still behind an earlier call (the worker does one at a time): that call's own timer decides whether the
        // worker is stuck, so a quick reset waiting on a long transcription doesn't restart it.
        for (const [k, other] of pending) {
          if (k < id && other.child === child) {
            entry.timer = setTimeout(onTimeout, limit);
            if (entry.timer.unref) entry.timer.unref();
            return;
          }
        }
        // It answered something since this call was sent, so it is working through earlier calls (the worker
        // does one at a time), not stuck: give it a little longer.
        if ((child.voiceRepliedAt || 0) > sentAt && extensions < 2) {
          extensions++;
          entry.timer = setTimeout(onTimeout, limit);
          if (entry.timer.unref) entry.timer.unref();
          return;
        }
        pending.delete(id);
        reject(new Error(`Voice ${op} timed out.`));
        // A native call that never returns blocks every later one (the worker is single-file): restart it.
        failWorker(child, `a voice ${op} call got stuck`);
      };
      entry.timer = setTimeout(onTimeout, limit);
      if (entry.timer.unref) entry.timer.unref();
      pending.set(id, entry);
      try {
        child.stdin.write(`${JSON.stringify({ id, op, ...payload })}\n`);
      } catch (err) {
        clearTimeout(entry.timer);
        pending.delete(id);
        reject(err);
      }
    }).finally(() => {
      if (touch) lastUsedAt = Date.now();
      armIdleTimer();
    });
  }

  // Resolves once the process is really gone (Windows keeps its model files and DLLs locked until then),
  // or after a cap if it can't be confirmed.
  function waitExit(child, politeMs) {
    return new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
      const killTimer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, politeMs);
      const capTimer = setTimeout(done, politeMs + T.exitWaitMs);
      function done() { clearTimeout(killTimer); clearTimeout(capTimer); resolve(); }
      child.once('exit', done);
    });
  }

  async function stopWorker() {
    clearTimeout(idleTimer);
    idleTimer = null;
    const child = proc;
    if (child) {
      settled.add(child);
      forget(child, voiceError('The voice engine was stopped.', 409, 'voice-stopped'));
      try {
        child.stdin.write(`${JSON.stringify({ id: ++reqSeq, op: 'shutdown' })}\n`);
        child.stdin.end();
      } catch {
        try { child.kill(); } catch { /* gone */ }
      }
    }
    // Every worker, including one killed a moment ago after getting stuck, so its files are free.
    await Promise.all([...children].map(c => waitExit(c, c === child ? T.stopMs : 0)));
    workerLoaded = NONE_LOADED();
    workerRss = 0;
  }

  // ---------- the public side ----------

  function status() {
    const inst = freshInstall();
    const dl = downloader.state();
    return {
      config: { ...cfg },
      install: inst,
      // Busy from the moment a download is asked for (the worker is stopped first), not only once fetching starts.
      download: !dl.active && busy === 'download' ? { ...dl, active: true, phase: 'starting', pct: 0, error: null } : dl,
      catalog: models.CATALOG.map(c => ({
        id: c.id,
        label: c.label,
        modelName: c.modelName || null,
        detail: c.detail,
        sizeMB: c.sizeMB,
        required: c.required,
        installed: !!(inst.items[c.id] && inst.items[c.id].installed),
        stale: !!(inst.items[c.id] && inst.items[c.id].stale),
        bytes: (inst.items[c.id] && inst.items[c.id].bytes) || 0,
      })),
      voices: KOKORO_VOICES,
      worker: {
        running: !!proc,
        loaded: { ...workerLoaded },
        rssBytes: workerRss,
        lastUsedAt,
        // Crashes in a row, and when it may start again (0: any time). error says why it last stopped.
        crashes,
        retryAt: retryAt(),
        error: crashes ? crashWhy : null,
      },
    };
  }

  function setConfig(patch) {
    if (patch && typeof patch.wakePhrase === 'string') {
      const clean = cleanWakePhrase(patch.wakePhrase);
      if (clean !== cfg.wakePhrase) {
        const problem = wakePhraseProblem(clean);
        if (problem) throw voiceError(problem, 400, 'voice-wake-phrase');
      }
    }
    cfg = sanitizeConfig(patch, cfg);
    saveConfig();
    invalidate();
    if (!cfg.enabled && proc) stopWorker().catch(() => {});
    else rearmIdleTimer();
    emit({ kind: 'config', config: { ...cfg } });
    return { ...cfg };
  }

  async function downloadModels(ids) {
    if (busy === 'download' || downloader.state().active) throw voiceError('A voice download is already in progress.', 409);
    checkNotBusy();
    const todo = downloader.plan(ids);
    busy = 'download';
    cancelPending = false;
    try {
      // Replacing the engine or a model: stop the worker first so Windows does not hold its files open.
      if (todo.length) { await stopWorker(); ttsCache.clear(); }
      if (cancelPending) {
        emit({ kind: 'download', download: { ...downloader.state(), active: false, phase: 'cancelled', error: null } });
        throw Object.assign(new Error('Download cancelled.'), { cancelled: true });
      }
      const result = await downloader.download(ids);
      emit({ kind: 'install', install: result });
    } finally {
      busy = null;
      cancelPending = false;
      invalidate({ keywords: true });
    }
    return status();
  }

  function cancelDownload() {
    if (busy === 'download' && !downloader.state().active) { cancelPending = true; return true; }
    return downloader.cancel();
  }

  async function deleteModels(ids) {
    checkNotBusy();
    busy = 'delete';
    try {
      // Always stop the worker first so Windows does not hold a lock on .node DLLs or ONNX files.
      await stopWorker();
      ttsCache.clear();
      await models.removeBundles(dataDir, ids);
    } finally {
      busy = null;
      invalidate({ keywords: true });
    }
    const st = status();
    emit({ kind: 'install', install: st.install });
    return st;
  }

  const markUsed = (...list) => { const now = Date.now(); for (const m of list) modelUsedAt[m] = now; };

  async function transcribe(pcmBuf, { sampleRate = 16000 } = {}) {
    const inst = install();
    if (!inst.canTranscribe) {
      throw voiceError('Speech recognition model is not downloaded yet. Open Setup → Voice to download it.', 409, 'voice-models-missing');
    }
    if (!Buffer.isBuffer(pcmBuf) || pcmBuf.length < 320) return { text: '', ms: 0, empty: true };
    // Max 120 seconds at 48kHz Int16 = ~11.5 MB.
    if (pcmBuf.length > 12 * 1024 * 1024) throw voiceError('Recording is too long (over 2 minutes).', 413);
    markUsed('stt');
    const res = await callWorker('transcribe', {
      pcm16Base64: pcmBuf.toString('base64'),
      sampleRate: clampRate(sampleRate),
      paths: inst.paths,
      threads: cfg.threads,
    }, 60000);
    markUsed('stt');
    workerLoaded.stt = true;
    return { text: String(res.text || '').trim(), ms: Number(res.ms) || 0, empty: !String(res.text || '').trim() };
  }

  async function streamChunk(pcmBuf, { sampleRate = 16000, mode = 'vad' } = {}) {
    const inst = install();
    if (mode === 'wake' && !inst.canWake) throw voiceError('Wake word model is not downloaded yet.', 409);
    if (mode === 'vad' && (!inst.canVad || !inst.canTranscribe)) throw voiceError('Voice activity detection or speech model is not downloaded yet.', 409);
    if (!Buffer.isBuffer(pcmBuf) || pcmBuf.length < 64) return { ok: true, speech: false, ended: false, wake: null };
    checkNotBusy();
    const kwsOpts = mode === 'wake'
      ? { keywordsFile: resolveKeywordsFile(inst), threshold: cfg.wakeSensitivity, score: 1.5, sig: `${cfg.wakePhrase}|${cfg.wakeSensitivity}` }
      : undefined;
    const used = mode === 'wake' ? ['kws'] : ['vad', 'stt'];
    markUsed(...used);
    streamBusy = true;
    try {
      const res = await callWorker('stream_chunk', {
        mode,
        pcm16Base64: pcmBuf.toString('base64'),
        sampleRate: clampRate(sampleRate),
        paths: inst.paths,
        kws: kwsOpts,
        threads: cfg.threads,
      }, 30000);
      markUsed(...used);
      if (mode === 'wake') workerLoaded.kws = true;
      else {
        workerLoaded.vad = true;
        if (res.ended) workerLoaded.stt = true;
      }
      return {
        wake: res.wake || null,
        speech: !!res.speech,
        ended: !!res.ended,
        text: res.text ? String(res.text).trim() : '',
        ms: Number(res.ms) || 0,
      };
    } finally {
      streamBusy = false;
    }
  }

  async function resetStream() {
    if (!proc || busy) return { ok: true };
    await callWorker('stream_reset', {}, 5000, { touch: false }).catch(() => {});
    return { ok: true };
  }

  async function speak(text, { voice, speed } = {}) {
    const inst = install();
    if (!inst.canSpeak) throw voiceError('Kokoro talk-back voice is not downloaded yet. Open Setup → Voice to download it.', 409, 'voice-tts-missing');
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!clean) throw voiceError('Nothing to speak.', 400);
    const sid = voice !== undefined ? clamp(voice, 0, KOKORO_VOICES.length - 1, cfg.ttsVoice) : cfg.ttsVoice;
    const spd = speed !== undefined ? clamp(speed, 0.6, 2.0, cfg.ttsSpeed) : cfg.ttsSpeed;
    const cacheKey = `${sid}|${spd}|${clean}`;
    if (ttsCache.has(cacheKey)) {
      const cached = ttsCache.get(cacheKey);
      ttsCache.delete(cacheKey);
      ttsCache.set(cacheKey, cached);
      return { wav: cached, cached: true, ms: 0 };
    }
    markUsed('tts');
    const res = await callWorker('tts', { text: clean, sid, speed: spd, paths: inst.paths, threads: cfg.threads }, 45000);
    markUsed('tts');
    workerLoaded.tts = true;
    const wav = Buffer.from(res.wavBase64 || '', 'base64');
    if (clean.length <= 160) {
      ttsCache.set(cacheKey, wav);
      if (ttsCache.size > TTS_CACHE_MAX) ttsCache.delete(ttsCache.keys().next().value);
    }
    return { wav, cached: false, ms: Number(res.ms) || 0 };
  }

  async function unload() {
    await stopWorker();
    return { ok: true };
  }

  return {
    status,
    isBusy: () => !!busy || downloader.state().active,
    config: () => ({ ...cfg }),
    setConfig,
    downloadModels,
    cancelDownload,
    deleteModels,
    transcribe,
    streamChunk,
    resetStream,
    speak,
    unload,
    stop: stopWorker,
  };
}

module.exports = {
  KOKORO_VOICES,
  SEND_MODES,
  TALK_BACK_MODES,
  defaultConfig,
  sanitizeConfig,
  createVoice,
};
