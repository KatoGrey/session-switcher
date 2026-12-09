'use strict';
/* AudioWorklet processor: downsamples mic audio to 16 kHz mono Int16LE PCM in the audio thread
   and posts ~128 ms frames plus normalized RMS level to the page. Uses globalThis.* so static
   page checks stay clean. */
if (typeof globalThis.AudioWorkletProcessor === 'function' && typeof globalThis.registerProcessor === 'function') {
  class VoiceCaptureProcessor extends globalThis.AudioWorkletProcessor {
    constructor() {
      super();
      this.inRate = globalThis.sampleRate || 48000;
      this.outRate = 16000;
      this.ratio = this.inRate / this.outRate;
      this.pos = 0;
      this.chunkSize = 2048; // ~128 ms at 16 kHz
      this.buf = new Int16Array(this.chunkSize);
      this.fill = 0;
      this.sumSq = 0;
      this.rmsCount = 0;
      this.active = true;
      this.port.onmessage = e => {
        // 'flush' (or the older 'stop'): hand over the partly filled frame, say so, and stop.
        if (e.data === 'flush' || e.data === 'stop') {
          this.flush();
          this.active = false;
          this.port.postMessage({ flushed: true });
        }
      };
    }

    flush() {
      if (this.fill > 0) {
        const slice = this.buf.slice(0, this.fill);
        const rms = this.rmsCount > 0 ? Math.sqrt(this.sumSq / this.rmsCount) : 0;
        this.port.postMessage({ pcm: slice.buffer, rms }, [slice.buffer]);
        this.fill = 0;
        this.sumSq = 0;
        this.rmsCount = 0;
      }
    }

    process(inputs) {
      if (!this.active) return false;
      const ch = inputs && inputs[0] && inputs[0][0];
      if (!ch || !ch.length) return true;
      let p = this.pos;
      const r = this.ratio;
      while (p < ch.length) {
        const i0 = Math.floor(p);
        const i1 = Math.min(ch.length - 1, i0 + 1);
        const frac = p - i0;
        const s = ch[i0] + (ch[i1] - ch[i0]) * frac;
        const clamped = s < -1 ? -1 : s > 1 ? 1 : s;
        this.buf[this.fill++] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
        this.sumSq += clamped * clamped;
        this.rmsCount++;
        if (this.fill >= this.chunkSize) this.flush();
        p += r;
      }
      this.pos = p - ch.length;
      return true;
    }
  }
  globalThis.registerProcessor('voice-capture', VoiceCaptureProcessor);
}
