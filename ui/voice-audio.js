'use strict';
/* Local browser/Electron microphone capture (16 kHz mono Int16LE PCM in memory, zero disk writes),
   subtle Web Audio cues, and local Kokoro WAV playback with instant barge-in cancellation. */

const VoiceAudio = (() => {
  // The live capture, or null: { stream, ctx, nodes, node, keepBuffer, chunks, bytes, onChunk, onLevel, onFlushed }.
  let cur = null;
  // Bumped by every start and stop. A start still opening the mic when a newer start or a stop comes gives back
  // what it opened instead of leaving the microphone on with nothing listening (a quick tap of push-to-talk).
  let gen = 0;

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

  function pushFrame(cap, u8, rms) {
    if (cap !== cur) return;
    const norm = Math.min(1, Math.pow(Math.max(0, rms) * 4.5, 0.75));
    if (cap.keepBuffer) {
      cap.chunks.push(u8);
      cap.bytes += u8.byteLength;
    }
    if (typeof cap.onLevel === 'function') cap.onLevel(norm);
    if (typeof cap.onChunk === 'function') cap.onChunk(u8, norm);
  }

  function release(cap) {
    for (const n of cap.nodes) { try { n.disconnect(); } catch { /* ignore */ } }
    if (cap.stream) for (const t of cap.stream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
    if (cap.ctx) cap.ctx.close().catch(() => {});
    cap.nodes = []; cap.stream = null; cap.ctx = null; cap.node = null;
  }

  // A context at 16 kHz, so the browser does the resampling with a proper filter. Without one, cutting 48 kHz
  // down to 16 kHz folds everything above 8 kHz back into the speech band, which blurs it for the recogniser.
  function contextFor(stream) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    try {
      const ctx = new AudioCtx({ sampleRate: 16000 });
      try { return { ctx, src: ctx.createMediaStreamSource(stream) }; } catch { ctx.close().catch(() => {}); }
    } catch { /* this browser can't make one at 16 kHz */ }
    const ctx = new AudioCtx();
    return { ctx, src: ctx.createMediaStreamSource(stream) };
  }

  async function start({ deviceId = '', onLevel = null, onChunk = null, keepBuffer = true } = {}) {
    // This start's number is taken before the old capture closes, so a stop() meanwhile cancels it too.
    const my = ++gen;
    const gone = () => Object.assign(new Error('Voice capture was stopped before the microphone opened.'), { name: 'AbortError', cancelled: true });
    await closeCurrent();
    if (my !== gen) throw gone();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone capture is not available in this browser.');
    }
    const cap = { stream: null, ctx: null, nodes: [], node: null, keepBuffer, chunks: [], bytes: 0, onChunk, onLevel, onFlushed: null };
    try {
      cap.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(deviceId ? { deviceId: { ideal: deviceId } } : {}) },
        video: false,
      });
      if (my !== gen) throw gone();
      const { ctx, src } = contextFor(cap.stream);
      cap.ctx = ctx;
      cap.nodes.push(src);
      if (ctx.state === 'suspended') await ctx.resume();
      if (my !== gen) throw gone();
      let input = src;
      if (ctx.sampleRate > 16000) {
        // The context runs faster than 16 kHz after all: take off what can't survive the cut first.
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 7200;
        lp.Q.value = 0.707;
        src.connect(lp);
        cap.nodes.push(lp);
        input = lp;
      }
      const muteGain = ctx.createGain();
      muteGain.gain.value = 0;
      cap.nodes.push(muteGain);
      if (ctx.audioWorklet && typeof globalThis.AudioWorkletNode === 'function') {
        try {
          await ctx.audioWorklet.addModule('/ui/voice-worklet.js');
          if (my !== gen) throw gone();
          const worklet = new globalThis.AudioWorkletNode(ctx, 'voice-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
          worklet.port.onmessage = e => {
            if (!e.data) return;
            if (e.data.pcm) pushFrame(cap, new Uint8Array(e.data.pcm), e.data.rms || 0);
            if (e.data.flushed && cap.onFlushed) cap.onFlushed();
          };
          input.connect(worklet);
          worklet.connect(muteGain);
          cap.nodes.push(worklet);
          cap.node = worklet;
        } catch (err) { if (err && err.cancelled) throw err; /* fall back below */ }
      }
      if (!cap.node) {
        const sp = ctx.createScriptProcessor(4096, 1, 1);
        const inRate = ctx.sampleRate || 48000;
        sp.onaudioprocess = ev => {
          const { pcm, rms } = downsampleFloatToInt16(ev.inputBuffer.getChannelData(0), inRate, 16000);
          pushFrame(cap, pcm, rms);
        };
        input.connect(sp);
        sp.connect(muteGain);
        cap.nodes.push(sp);
        cap.node = sp;
      }
      muteGain.connect(ctx.destination);
      if (my !== gen) throw gone();
      cur = cap;
    } catch (err) {
      release(cap);
      if (my !== gen && !(err && err.cancelled)) throw gone();
      throw err;
    }
    // Refresh device labels now that mic permission is granted.
    if (typeof loadVoiceDevices === 'function') loadVoiceDevices().catch(() => {});
    return { sampleRate: 16000 };
  }

  // Ends the capture (or a start still opening the mic) and gives back everything it kept, including the last
  // partly filled frame: the worklet is asked to hand it over before anything is closed.
  async function stop() {
    gen++;
    return closeCurrent();
  }

  // Two at once (a stop while a start closes the old capture) share the one close.
  function closeCurrent() {
    const cap = cur;
    if (!cap) return Promise.resolve(new Uint8Array(0));
    if (!cap.closing) {
      cap.closing = (async () => {
        if (cap.node && cap.node.port) {
          await new Promise(resolve => {
            const t = setTimeout(resolve, 250);
            cap.onFlushed = () => { clearTimeout(t); resolve(); };
            try { cap.node.port.postMessage('flush'); } catch { clearTimeout(t); resolve(); }
          });
        }
        if (cur === cap) cur = null;
        release(cap);
        const out = new Uint8Array(cap.bytes);
        let off = 0;
        for (const c of cap.chunks) { out.set(c, off); off += c.byteLength; }
        return out;
      })();
    }
    return cap.closing;
  }

  // Hands the running capture to new listeners without closing the mic (wake word → the command after it), so
  // words said in the same breath aren't lost while a new capture opens.
  // seed: audio from before the handover that belongs to what follows (the wake phrase and what came after it),
  // so stop() gives back the whole command.
  function retarget({ onLevel = null, onChunk = null, keepBuffer = true, seed = [] } = {}) {
    if (!cur || cur.closing) return false;
    cur.onLevel = onLevel;
    cur.onChunk = onChunk;
    cur.keepBuffer = keepBuffer;
    cur.chunks = keepBuffer ? seed.slice() : [];
    cur.bytes = cur.chunks.reduce((n, c) => n + c.byteLength, 0);
    return true;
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
    retarget,
    cue,
    playWav,
    stopPlayback,
    isActive: () => !!cur,
    isPlaying: () => playing,
  };
})();
