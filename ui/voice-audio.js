'use strict';
/* Local browser/Electron microphone capture (16 kHz mono Int16LE PCM in memory, zero disk writes),
   subtle Web Audio cues, and local Kokoro WAV playback with instant barge-in cancellation. */

const VoiceAudio = (() => {
  let stream = null;
  let ctx = null;
  let src = null;
  let node = null;
  let muteGain = null;
  let chunks = [];
  let totalBytes = 0;
  let active = false;
  let onChunkCb = null;
  let onLevelCb = null;

  // TTS playback state (supports instant barge-in stop).
  let playCtx = null;
  let playSrc = null;
  let playing = false;
  let playResolve = null;

  function downsampleFloatToInt16(input, inRate, outRate = 16000) {
    const ratio = inRate / outRate;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    const out = new Int16Array(outLen);
    let sumSq = 0;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.min(input.length - 1, Math.floor(pos));
      const i1 = Math.min(input.length - 1, i0 + 1);
      const s = input[i0] + (input[i1] - input[i0]) * (pos - i0);
      const c = s < -1 ? -1 : s > 1 ? 1 : s;
      out[i] = c < 0 ? Math.round(c * 32768) : Math.round(c * 32767);
      sumSq += c * c;
    }
    return { pcm: new Uint8Array(out.buffer), rms: Math.sqrt(sumSq / outLen) };
  }

  function pushFrame(u8, rms, keepBuffer) {
    if (!active) return;
    const norm = Math.min(1, Math.pow(Math.max(0, rms) * 4.5, 0.75));
    if (keepBuffer) {
      chunks.push(u8);
      totalBytes += u8.byteLength;
    }
    if (typeof onLevelCb === 'function') onLevelCb(norm);
    if (typeof onChunkCb === 'function') onChunkCb(u8, norm);
  }

  async function start({ deviceId = '', onLevel = null, onChunk = null, keepBuffer = true } = {}) {
    if (active) await stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone capture is not available in this browser.');
    }
    const audioConstraint = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
    };
    stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    ctx = new AudioCtx();
    if (ctx.state === 'suspended') await ctx.resume();
    src = ctx.createMediaStreamSource(stream);
    muteGain = ctx.createGain();
    muteGain.gain.value = 0;
    chunks = [];
    totalBytes = 0;
    onLevelCb = onLevel;
    onChunkCb = onChunk;
    active = true;

    let usedWorklet = false;
    if (ctx.audioWorklet && typeof globalThis.AudioWorkletNode === 'function') {
      try {
        await ctx.audioWorklet.addModule('/ui/voice-worklet.js');
        const worklet = new globalThis.AudioWorkletNode(ctx, 'voice-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
        worklet.port.onmessage = e => {
          if (e.data && e.data.pcm) pushFrame(new Uint8Array(e.data.pcm), e.data.rms || 0, keepBuffer);
        };
        src.connect(worklet);
        worklet.connect(muteGain);
        muteGain.connect(ctx.destination);
        node = worklet;
        usedWorklet = true;
      } catch { /* fall back below */ }
    }
    if (!usedWorklet) {
      const sp = ctx.createScriptProcessor(4096, 1, 1);
      const inRate = ctx.sampleRate || 48000;
      sp.onaudioprocess = ev => {
        if (!active) return;
        const input = ev.inputBuffer.getChannelData(0);
        const { pcm, rms } = downsampleFloatToInt16(input, inRate, 16000);
        pushFrame(pcm, rms, keepBuffer);
      };
      src.connect(sp);
      sp.connect(muteGain);
      muteGain.connect(ctx.destination);
      node = sp;
    }
    // Refresh device labels now that mic permission is granted.
    if (typeof loadVoiceDevices === 'function') loadVoiceDevices().catch(() => {});
    return { sampleRate: 16000 };
  }

  async function stop() {
    if (!active && !stream && !ctx) return new Uint8Array(0);
    active = false;
    try {
      if (node && node.port) node.port.postMessage('stop');
    } catch { /* ignore */ }
    try { if (node) node.disconnect(); } catch { /* ignore */ }
    try { if (src) src.disconnect(); } catch { /* ignore */ }
    try { if (muteGain) muteGain.disconnect(); } catch { /* ignore */ }
    if (stream) {
      for (const t of stream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
    }
    if (ctx) {
      try { await ctx.close(); } catch { /* ignore */ }
    }
    stream = null; ctx = null; src = null; node = null; muteGain = null;
    onChunkCb = null; onLevelCb = null;

    const out = new Uint8Array(totalBytes);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.byteLength; }
    chunks = [];
    totalBytes = 0;
    return out;
  }

  function cue(kind) {
    if (navigator.webdriver) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ac = playCtx && playCtx.state !== 'closed' ? playCtx : (playCtx = new AudioCtx());
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime + 0.01;
      const spec = {
        start: [[587.3, 0, 0.055, 0.06], [880, 0.045, 0.065, 0.045]],
        stop: [[740, 0, 0.05, 0.04], [523.3, 0.04, 0.07, 0.035]],
        ok: [[659.3, 0, 0.06, 0.04], [987.8, 0.055, 0.09, 0.045]],
        wake: [[523.3, 0, 0.05, 0.05], [784, 0.05, 0.07, 0.055], [1046.5, 0.1, 0.09, 0.04]],
        err: [[330, 0, 0.09, 0.055], [277.2, 0.08, 0.11, 0.05]],
      }[kind];
      if (!spec) return;
      for (const [freq, dt, dur, vol] of spec) {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = 'sine';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t0 + dt);
        g.gain.exponentialRampToValueAtTime(vol, t0 + dt + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + dur);
        o.connect(g);
        g.connect(ac.destination);
        o.start(t0 + dt);
        o.stop(t0 + dt + dur + 0.02);
      }
    } catch { /* audio unavailable */ }
  }

  function stopPlayback() {
    if (playSrc) {
      try { playSrc.stop(); } catch { /* ended */ }
      try { playSrc.disconnect(); } catch { /* ignore */ }
      playSrc = null;
    }
    playing = false;
    if (playResolve) { const r = playResolve; playResolve = null; r(false); }
  }

  async function playWav(arrayBuffer) {
    stopPlayback();
    if (navigator.webdriver || !arrayBuffer || !arrayBuffer.byteLength) return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!playCtx || playCtx.state === 'closed') playCtx = new AudioCtx();
    if (playCtx.state === 'suspended') await playCtx.resume();
    const audioBuf = await playCtx.decodeAudioData(arrayBuffer.slice(0));
    return new Promise(resolve => {
      const s = playCtx.createBufferSource();
      s.buffer = audioBuf;
      s.connect(playCtx.destination);
      playSrc = s;
      playing = true;
      playResolve = resolve;
      s.onended = () => {
        if (playSrc === s) { playSrc = null; playing = false; }
        if (playResolve === resolve) { playResolve = null; resolve(true); }
      };
      s.start();
    });
  }

  return {
    start,
    stop,
    cue,
    playWav,
    stopPlayback,
    isActive: () => active,
    isPlaying: () => playing,
  };
})();
