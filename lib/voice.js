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

const defaultConfig = (platform = process.platform) => ({
  enabled: false,
  pttKey: platform === 'darwin' ? 'Control+`' : 'Alt+`',
  toggleKey: platform === 'darwin' ? 'Control+Shift+`' : 'Alt+Shift+`',
  sendMode: 'countdown',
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
  if (TALK_BACK_MODES.includes(raw.talkBack)) out.talkBack = raw.talkBack;
  if (raw.countdownSec !== undefined) out.countdownSec = Math.round(clamp(raw.countdownSec, 0.5, 10, out.countdownSec) * 10) / 10;
  if (typeof raw.deviceId === 'string') out.deviceId = raw.deviceId.slice(0, 200);
  if (typeof raw.wakePhrase === 'string') {
    const clean = raw.wakePhrase.replace(/[^a-zA-Z0-9\s'-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48).toLowerCase();
    if (clean.length >= 2) out.wakePhrase = clean;
  }
  if (raw.wakeSensitivity !== undefined) out.wakeSensitivity = Math.round(clamp(raw.wakeSensitivity, 0.05, 0.95, out.wakeSensitivity) * 100) / 100;
  if (raw.ttsVoice !== undefined) out.ttsVoice = Math.round(clamp(raw.ttsVoice, 0, KOKORO_VOICES.length - 1, out.ttsVoice));
  if (raw.ttsSpeed !== undefined) out.ttsSpeed = Math.round(clamp(raw.ttsSpeed, 0.6, 2.0, out.ttsSpeed) * 100) / 100;
  if (raw.idleUnloadMin !== undefined) out.idleUnloadMin = clamp(raw.idleUnloadMin, 0, 120, out.idleUnloadMin);
  if (raw.threads !== undefined) out.threads = Math.round(clamp(raw.threads, 0, 16, out.threads));
  return out;
}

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
} = {}) {
  const file = path.join(dataDir, 'voice.json');
  const base = defaultConfig(platform);
  let cfg = sanitizeConfig(store.loadOwnJson(file, null, log), base);

  let proc = null;
  let procReady = null;
  let reqSeq = 0;
  const pending = new Map();
  let idleTimer = null;
  let lastUsedAt = 0;
  let workerLoaded = { stt: false, vad: false, kws: false, tts: false };
  let workerRss = 0;
  let streamBusy = false;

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

  function install() {
    return models.inspectInstall(dataDir, { platform, arch });
  }

  function scheduleIdleUnload() {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (!proc || !cfg.idleUnloadMin || cfg.idleUnloadMin <= 0) return;
    // Do not kill worker while always-on wake word is actively streaming.
    if (cfg.enabled && cfg.wakeEnabled && !cfg.muteWake) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (proc && pending.size === 0 && !streamBusy) {
        log(`Voice: unloading idle worker after ${cfg.idleUnloadMin} min.`);
        stopWorker().catch(() => {});
      }
    }, cfg.idleUnloadMin * 60e3);
    if (idleTimer.unref) idleTimer.unref();
  }

  function rejectAll(reason) {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    pending.clear();
  }

  function spawnWorker() {
    if (proc && procReady) return procReady;
    const env = { ...process.env, ...runAsNode };
    const child = spawn(process.execPath, [workerScript], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    });
    proc = child;
    let buf = '';
    let settledReady = false;

    procReady = new Promise((resolve, reject) => {
      const readyTimer = setTimeout(() => {
        if (!settledReady) { settledReady = true; reject(new Error('Voice worker did not start in time.')); }
      }, 15000);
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
          const req = pending.get(msg.id);
          if (!req) continue;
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
        if (proc === child) { proc = null; procReady = null; }
        rejectAll(`Voice worker failed: ${err.message}`);
      });

      child.on('exit', () => {
        clearTimeout(readyTimer);
        if (!settledReady) { settledReady = true; reject(new Error('Voice worker exited before becoming ready.')); }
        if (proc === child) {
          proc = null;
          procReady = null;
          workerLoaded = { stt: false, vad: false, kws: false, tts: false };
          workerRss = 0;
          emit({ kind: 'worker', running: false });
        }
        rejectAll('Voice worker stopped.');
      });
    });

    emit({ kind: 'worker', running: true });
    return procReady;
  }

  async function callWorker(op, payload = {}, timeoutMs = 45000) {
    const child = await spawnWorker();
    lastUsedAt = Date.now();
    const id = ++reqSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Voice ${op} timed out.`));
      }, timeoutMs);
      if (timer.unref) timer.unref();
      pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(`${JSON.stringify({ id, op, ...payload })}\n`);
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    }).finally(() => {
      scheduleIdleUnload();
    });
  }

  async function stopWorker() {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (!proc) return;
    const child = proc;
    const exited = new Promise(resolve => {
      if (child.exitCode !== null || child.killed) return resolve();
      child.once('exit', () => resolve());
      setTimeout(() => {
        try { child.kill(); } catch { /* gone */ }
        resolve();
      }, 1500).unref();
      return undefined;
    });
    try {
      child.stdin.write(`${JSON.stringify({ id: ++reqSeq, op: 'shutdown' })}\n`);
      child.stdin.end();
    } catch {
      try { child.kill(); } catch { /* gone */ }
    }
    await exited;
    if (proc === child) { proc = null; procReady = null; }
    workerLoaded = { stt: false, vad: false, kws: false, tts: false };
    workerRss = 0;
  }

  function status() {
    const inst = install();
    return {
      config: { ...cfg },
      install: inst,
      download: downloader.state(),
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
      },
    };
  }

  function setConfig(patch) {
    cfg = sanitizeConfig(patch, cfg);
    saveConfig();
    if (!cfg.enabled && proc) stopWorker().catch(() => {});
    else scheduleIdleUnload();
    emit({ kind: 'config', config: { ...cfg } });
    return { ...cfg };
  }

  async function downloadModels(ids) {
    // Replacing the engine or a model: stop the worker first so Windows does not hold its files open.
    if (!downloader.state().active) { await stopWorker(); ttsCache.clear(); }
    const result = await downloader.download(ids);
    emit({ kind: 'install', install: result });
    return status();
  }

  async function deleteModels(ids) {
    // Always stop the worker first so Windows does not hold a lock on .node DLLs or ONNX files.
    await stopWorker();
    ttsCache.clear();
    models.removeBundles(dataDir, ids);
    const st = status();
    emit({ kind: 'install', install: st.install });
    return st;
  }

  async function transcribe(pcmBuf, { sampleRate = 16000, hotwords = [] } = {}) {
    const inst = install();
    if (!inst.canTranscribe) {
      throw Object.assign(new Error('Speech recognition model is not downloaded yet. Open Setup → Voice to download it.'), { status: 409, reason: 'voice-models-missing' });
    }
    if (!Buffer.isBuffer(pcmBuf) || pcmBuf.length < 320) return { text: '', ms: 0, empty: true };
    // Max 120 seconds at 48kHz Int16 = ~11.5 MB.
    if (pcmBuf.length > 12 * 1024 * 1024) throw Object.assign(new Error('Recording is too long (over 2 minutes).'), { status: 413 });
    const res = await callWorker('transcribe', {
      pcm16Base64: pcmBuf.toString('base64'),
      sampleRate: Number(sampleRate) || 16000,
      paths: inst.paths,
      hotwords: Array.isArray(hotwords) ? hotwords.slice(0, 64) : [],
      threads: cfg.threads,
    }, 60000);
    workerLoaded.stt = true;
    return { text: String(res.text || '').trim(), ms: Number(res.ms) || 0, empty: !String(res.text || '').trim() };
  }

  function resolveKeywordsFile(inst) {
    if (!inst.paths.kws) return null;
    if (typeof compileKeywords === 'function') {
      const target = path.join(models.voiceRoot(dataDir), 'keywords-active.txt');
      const compiled = compileKeywords(cfg.wakePhrase, inst.paths.kws.tokens, { threshold: cfg.wakeSensitivity, score: 1.5 });
      if (compiled) {
        fs.writeFileSync(target, `${compiled}\n`, 'utf8');
        return target;
      }
    }
    return inst.paths.kws.keywordsDefault;
  }

  async function streamChunk(pcmBuf, { sampleRate = 16000, mode = 'vad' } = {}) {
    const inst = install();
    if (mode === 'wake' && !inst.canWake) throw Object.assign(new Error('Wake word model is not downloaded yet.'), { status: 409 });
    if (mode === 'vad' && (!inst.canVad || !inst.canTranscribe)) throw Object.assign(new Error('Voice activity detection or speech model is not downloaded yet.'), { status: 409 });
    if (!Buffer.isBuffer(pcmBuf) || pcmBuf.length < 64) return { ok: true, speech: false, ended: false, wake: null };
    streamBusy = true;
    try {
      const kwsOpts = mode === 'wake'
        ? { keywordsFile: resolveKeywordsFile(inst), threshold: cfg.wakeSensitivity, score: 1.5, sig: `${cfg.wakePhrase}|${cfg.wakeSensitivity}` }
        : undefined;
      const res = await callWorker('stream_chunk', {
        mode,
        pcm16Base64: pcmBuf.toString('base64'),
        sampleRate: Number(sampleRate) || 16000,
        paths: inst.paths,
        kws: kwsOpts,
        threads: cfg.threads,
      }, 30000);
      if (mode === 'wake') workerLoaded.kws = true;
      else workerLoaded.vad = true;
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
    if (!proc) return { ok: true };
    await callWorker('stream_reset', {}, 5000).catch(() => {});
    return { ok: true };
  }

  async function speak(text, { voice, speed } = {}) {
    const inst = install();
    if (!inst.canSpeak) throw Object.assign(new Error('Kokoro talk-back voice is not downloaded yet. Open Setup → Voice to download it.'), { status: 409, reason: 'voice-tts-missing' });
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!clean) throw Object.assign(new Error('Nothing to speak.'), { status: 400 });
    const sid = voice !== undefined ? clamp(voice, 0, KOKORO_VOICES.length - 1, cfg.ttsVoice) : cfg.ttsVoice;
    const spd = speed !== undefined ? clamp(speed, 0.6, 2.0, cfg.ttsSpeed) : cfg.ttsSpeed;
    const cacheKey = `${sid}|${spd}|${clean}`;
    if (ttsCache.has(cacheKey)) {
      const cached = ttsCache.get(cacheKey);
      ttsCache.delete(cacheKey);
      ttsCache.set(cacheKey, cached);
      return { wav: cached, cached: true, ms: 0 };
    }
    const res = await callWorker('tts', { text: clean, sid, speed: spd, paths: inst.paths, threads: cfg.threads }, 45000);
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
    config: () => ({ ...cfg }),
    setConfig,
    downloadModels,
    cancelDownload: () => downloader.cancel(),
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
