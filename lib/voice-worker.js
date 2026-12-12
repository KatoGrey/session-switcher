'use strict';
// Isolated local voice worker process: runs sherpa-onnx-node (Parakeet STT, Silero VAD,
// GigaSpeech Wake Word, Kokoro TTS) strictly on CPU in its own child process so neither
// Session Switcher's server loop nor Electron's renderer ever blocks or leaks native memory.
const os = require('os');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { createPreroll } = require('./voice-preroll');

let sherpa = null;
let runtimeEntryLoaded = null;

// Lazily instantiated native handles.
let sttRec = null, sttSig = '';
let vadInst = null, vadSig = '';
let kwsInst = null, kwsStreams = null, kwsSig = '';
// The spotter hears the same phrase or not depending on where it falls against its own chunks: about one time in
// ten, one stream misses it. A second stream running 200 ms behind the first catches what the first misses.
const KWS_LAG = 3200;
function newKwsStreams(kws) {
  const late = kws.createStream();
  late.acceptWaveform({ samples: new Float32Array(KWS_LAG), sampleRate: 16000 });
  return [kws.createStream(), late];
}
let ttsInst = null, ttsSig = '';
// Recent audio fed to the speech detector, so a command's first word is not cut off (see voice-preroll.js).
const vadAudio = createPreroll();
// Silero's window at 16 kHz (ensureVad's windowSize).
const VAD_WINDOW = 512;
let vadTail = new Float32Array(0);
function resetVadAudio() {
  vadTail = new Float32Array(0);
  vadAudio.reset();
}

// A way to collect garbage on request, so an unloaded model's native memory goes now (best effort).
let gc = null;
try {
  require('v8').setFlagsFromString('--expose-gc');
  gc = require('vm').runInNewContext('gc');
} catch { /* not available: freed at the next ordinary collection */ }

const DEFAULT_THREADS =() => Math.min(4, Math.max(2, Math.floor(os.cpus().length / 4) || 2));

function send(obj) {
  try { process.stdout.write(`${JSON.stringify(obj)}\n`); } catch { /* parent closed */ }
}

function loadRuntime(entry) {
  if (!entry) throw new Error('Speech engine is not installed.');
  if (sherpa && runtimeEntryLoaded === entry) return sherpa;
  // eslint-disable-next-line global-require, import/no-dynamic-require
  sherpa = require(entry);
  runtimeEntryLoaded = entry;
  return sherpa;
}

function pcm16ToFloat32(buf) {
  const count = Math.floor(buf.length / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  return out;
}

// sherpa-onnx-node 1.13.8: new LinearResampler(inRate, outRate); resample(samples) keeps a tail buffered
// for the next chunk, flush(samples) emits everything. A recording is one piece, so it is flushed; a live
// stream keeps one resampler per stream so the tail carries over between chunks (reset with the stream).
const streamResamplers = { wake: null, vad: null };

function resampleTo16k(samples, inRate, stream) {
  if (!inRate || inRate === 16000) return samples;
  if (sherpa && typeof sherpa.LinearResampler === 'function') {
    let a;
    if (stream) {
      let rs = streamResamplers[stream];
      if (!rs || rs.rate !== inRate) rs = streamResamplers[stream] = { rate: inRate, r: new sherpa.LinearResampler(inRate, 16000) };
      a = rs.r.resample(samples);
    } else {
      a = new sherpa.LinearResampler(inRate, 16000).flush(samples);
    }
    return a instanceof Float32Array ? a : new Float32Array(a);
  }
  // Simple linear interpolation fallback.
  const ratio = inRate / 16000;
  const len = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const pos = i * ratio;
    const i0 = Math.min(samples.length - 1, Math.floor(pos));
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * frac;
  }
  return out;
}

function encodeWavPcm16(samples, sampleRate) {
  const n = samples.length;
  const dataBytes = n * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

async function ensureStt(paths, threads) {
  const api = loadRuntime(paths.runtimeEntry);
  const stt = paths.stt;
  if (!stt) throw new Error('Speech recognition model is not installed.');
  const numThreads = Number(threads) > 0 ? Number(threads) : DEFAULT_THREADS();
  const sig = JSON.stringify([stt.encoder, stt.decoder, stt.joiner, stt.tokens, numThreads]);
  if (sttRec && sttSig === sig) return sttRec;
  const config = {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: stt.encoder, decoder: stt.decoder, joiner: stt.joiner },
      tokens: stt.tokens,
      numThreads,
      provider: 'cpu',
      debug: 0,
      modelType: 'nemo_transducer',
    },
  };
  sttRec = typeof api.OfflineRecognizer.createAsync === 'function'
    ? await api.OfflineRecognizer.createAsync(config)
    : new api.OfflineRecognizer(config);
  sttSig = sig;
  return sttRec;
}

function ensureVad(paths, vadCfg = {}) {
  const api = loadRuntime(paths.runtimeEntry);
  if (!paths.vad || !paths.vad.model) throw new Error('Silero VAD model is not installed.');
  const threshold = Number.isFinite(vadCfg.threshold) ? vadCfg.threshold : 0.45;
  const minSilenceDuration = Number.isFinite(vadCfg.minSilenceDuration) ? vadCfg.minSilenceDuration : 0.7;
  const minSpeechDuration = Number.isFinite(vadCfg.minSpeechDuration) ? vadCfg.minSpeechDuration : 0.2;
  const maxSpeechDuration = Number.isFinite(vadCfg.maxSpeechDuration) ? vadCfg.maxSpeechDuration : 30;
  const sig = JSON.stringify([paths.vad.model, threshold, minSilenceDuration, minSpeechDuration, maxSpeechDuration]);
  if (vadInst && vadSig === sig) return vadInst;
  vadInst = new api.Vad({
    sileroVad: {
      model: paths.vad.model,
      threshold,
      minSilenceDuration,
      minSpeechDuration,
      windowSize: 512,
      maxSpeechDuration,
    },
    sampleRate: 16000,
    numThreads: 1,
    provider: 'cpu',
    debug: 0,
  }, 45);
  vadSig = sig;
  resetVadAudio();
  return vadInst;
}

function ensureKws(paths, { keywordsFile, threshold = 0.25, score = 1.5, sig: extraSig = '' } = {}) {
  const api = loadRuntime(paths.runtimeEntry);
  if (!paths.kws) throw new Error('Wake word model is not installed.');
  const kwFile = keywordsFile || paths.kws.keywordsDefault;
  if (!kwFile || !fs.existsSync(kwFile)) throw new Error('Wake word keywords file is missing.');
  const sig = JSON.stringify([paths.kws.encoder, kwFile, threshold, score, extraSig]);
  if (kwsInst && kwsSig === sig) return kwsInst;
  kwsInst = new api.KeywordSpotter({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: paths.kws.encoder, decoder: paths.kws.decoder, joiner: paths.kws.joiner },
      tokens: paths.kws.tokens,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    keywordsFile: kwFile,
    keywordsThreshold: threshold,
    keywordsScore: score,
  });
  kwsStreams = newKwsStreams(kwsInst);
  kwsSig = sig;
  return kwsInst;
}

async function ensureTts(paths, threads) {
  const api = loadRuntime(paths.runtimeEntry);
  if (!paths.tts) throw new Error('Kokoro voice model is not installed.');
  const numThreads = Number(threads) > 0 ? Number(threads) : Math.min(2, DEFAULT_THREADS());
  const sig = JSON.stringify([paths.tts.model, paths.tts.voices, paths.tts.dataDir, numThreads]);
  if (ttsInst && ttsSig === sig) return ttsInst;
  const config = {
    model: {
      kokoro: {
        model: paths.tts.model,
        voices: paths.tts.voices,
        tokens: paths.tts.tokens,
        dataDir: paths.tts.dataDir,
        lengthScale: 1.0,
      },
      numThreads,
      debug: 0,
      provider: 'cpu',
    },
  };
  ttsInst = typeof api.OfflineTts.createAsync === 'function'
    ? await api.OfflineTts.createAsync(config)
    : new api.OfflineTts(config);
  ttsSig = sig;
  return ttsInst;
}

async function runTranscribe(samples, paths, threads) {
  const t0 = Date.now();
  const rec = await ensureStt(paths, threads);
  const stream = rec.createStream();
  stream.acceptWaveform({ samples, sampleRate: 16000 });
  if (typeof rec.decodeAsync === 'function') await rec.decodeAsync(stream);
  else rec.decode(stream);
  const res = rec.getResult(stream);
  const text = String((res && res.text) || '').trim();
  return { text, ms: Date.now() - t0 };
}

async function handle(msg) {
  const { id, op } = msg;
  try {
    if (op === 'status') {
      return send({
        id,
        ok: true,
        loaded: { stt: !!sttRec, vad: !!vadInst, kws: !!kwsInst, tts: !!ttsInst },
        rssBytes: process.memoryUsage().rss,
      });
    }
    if (op === 'unload') {
      // models: some of ['stt', 'vad', 'kws', 'tts'] (the idle ones while the wake word keeps listening); none: all.
      const which = Array.isArray(msg.models) && msg.models.length ? msg.models : ['stt', 'vad', 'kws', 'tts'];
      if (which.includes('stt')) { sttRec = null; sttSig = ''; }
      if (which.includes('vad')) { vadInst = null; vadSig = ''; resetVadAudio(); streamResamplers.vad = null; }
      if (which.includes('kws')) { kwsInst = null; kwsStreams = null; kwsSig = ''; streamResamplers.wake = null; }
      if (which.includes('tts')) { ttsInst = null; ttsSig = ''; }
      // The native models are freed when their handles are collected; collect now rather than whenever.
      if (gc) try { gc(); } catch { /* not available */ }
      return send({ id, ok: true, loaded: { stt: !!sttRec, vad: !!vadInst, kws: !!kwsInst, tts: !!ttsInst }, rssBytes: process.memoryUsage().rss });
    }
    if (op === 'shutdown') {
      send({ id, ok: true });
      process.exit(0);
    }
    if (op === 'transcribe') {
      const raw = Buffer.from(msg.pcm16Base64 || '', 'base64');
      if (raw.length < 320) return send({ id, ok: true, text: '', ms: 0 });
      loadRuntime(msg.paths && msg.paths.runtimeEntry); // first, so the engine's resampler is there
      const samples = resampleTo16k(pcm16ToFloat32(raw), Number(msg.sampleRate) || 16000);
      const out = await runTranscribe(samples, msg.paths, msg.threads);
      return send({ id, ok: true, ...out });
    }
    if (op === 'stream_reset') {
      if (vadInst) { vadInst.reset(); vadInst.clear(); }
      resetVadAudio();
      // A new stream rather than kws.reset: after a reset the spotter missed the next phrase about 4 times in 10.
      if (kwsInst && kwsStreams) kwsStreams = newKwsStreams(kwsInst);
      for (const k of Object.keys(streamResamplers)) if (streamResamplers[k]) streamResamplers[k].r.reset();
      return send({ id, ok: true });
    }
    if (op === 'stream_chunk') {
      const raw = Buffer.from(msg.pcm16Base64 || '', 'base64');
      const mode = msg.mode || 'vad'; // 'wake' | 'vad'
      loadRuntime(msg.paths && msg.paths.runtimeEntry);
      const samples = resampleTo16k(pcm16ToFloat32(raw), Number(msg.sampleRate) || 16000, mode === 'wake' ? 'wake' : 'vad');
      if (mode === 'wake') {
        const kws = ensureKws(msg.paths, msg.kws || {});
        let detected = '';
        for (const stream of kwsStreams) {
          stream.acceptWaveform({ samples, sampleRate: 16000 });
          while (!detected && kws.isReady(stream)) {
            kws.decode(stream);
            const r = kws.getResult(stream);
            if (r && r.keyword) detected = String(r.keyword).trim();
          }
          if (detected) break;
        }
        // New streams rather than kws.reset: after a reset the spotter missed the next phrase about 4 times in 10.
        if (detected) kwsStreams = newKwsStreams(kws);
        return send({ id, ok: true, wake: detected || null });
      }
      // VAD speech capture -> auto-endpoint -> transcribe when segment finishes.
      // Fed one window at a time. Silero decides speech or not for each call as a whole and dates a segment's
      // start from the end of the call, so a large piece (the wake word's carried audio, a backlog) lost its first
      // words or a whole phrase: "Hey Switcher, go home" sent at once came back as "which or go home".
      const vad = ensureVad(msg.paths, msg.vad || {});
      // Resampling and the fallback microphone can split a detector window. A
      // partial window isn't silence. Complete it from the next packet.
      let frames = samples;
      if (vadTail.length) {
        frames = new Float32Array(vadTail.length + samples.length);
        frames.set(vadTail);
        frames.set(samples, vadTail.length);
      }
      const whole = frames.length - frames.length % VAD_WINDOW;
      vadTail = frames.slice(whole);
      let speech = false;
      const segs = [];
      for (let i = 0; i < whole; i += VAD_WINDOW) {
        const part = frames.slice(i, i + VAD_WINDOW);
        vadAudio.remember(part);
        vad.acceptWaveform(part);
        if (vad.isDetected()) speech = true;
        while (!vad.isEmpty()) {
          const seg = vad.front(false);
          vad.pop();
          speech = false; // only later windows can belong to the next phrase
          if (seg && seg.samples && seg.samples.length >= 1600) segs.push(vadAudio.prepend(seg));
        }
      }
      if (!segs.length) return send({ id, ok: true, speech, ended: false });
      // More than one ended in this piece (a pause inside a backlog): all of them, in order, not just the first.
      let text = '', ms = 0;
      for (const seg of segs) {
        const out = await runTranscribe(seg, msg.paths, msg.threads);
        if (out.text) text = text ? `${text} ${out.text}` : out.text;
        ms += out.ms || 0;
      }
      // A queued batch can end one phrase and already contain speech from the next.
      return send({ id, ok: true, speech, ended: true, text, ms });
    }
    if (op === 'tts') {
      const text = String(msg.text || '').trim();
      if (!text) return send({ id, ok: false, error: 'Nothing to speak.' });
      const t0 = Date.now();
      const tts = await ensureTts(msg.paths, msg.threads);
      const sid = Math.max(0, Math.min((tts.numSpeakers || 11) - 1, Number(msg.sid) || 0));
      const speed = Math.max(0.5, Math.min(2.0, Number(msg.speed) || 1.0));
      const req = { text, sid, speed, enableExternalBuffer: false };
      const audio = typeof tts.generateAsync === 'function' ? await tts.generateAsync(req) : tts.generate(req);
      const wav = encodeWavPcm16(audio.samples, audio.sampleRate || tts.sampleRate || 24000);
      return send({ id, ok: true, wavBase64: wav.toString('base64'), sampleRate: audio.sampleRate || 24000, ms: Date.now() - t0 });
    }
    return send({ id, ok: false, error: `Unknown voice worker op: ${op}` });
  } catch (err) {
    return send({ id, ok: false, error: err.message || String(err) });
  }
}

// Serialize operations so native ONNX streams never race on shared handles.
let queue = Promise.resolve();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  queue = queue.then(() => handle(msg)).catch(() => {});
});
rl.on('close', () => process.exit(0));

// Signal parent that worker process is ready.
send({ event: 'ready', pid: process.pid, cwd: path.basename(process.cwd()) });
