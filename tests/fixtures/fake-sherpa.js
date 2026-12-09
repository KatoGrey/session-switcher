'use strict';
// A stand-in for sherpa-onnx-node's speech detector and recogniser, enough to test how the real voice worker feeds
// them without the 460 MB models. The detector copies the real one where it matters: it decides "speech or not"
// for each acceptWaveform call as a whole, and dates a new segment's start from the end of that call. Loudness
// stands in for words: a burst near 0.25 is "hey", near 0.45 "switcher", near 0.65 "home".

const W = 512;
const WORDS = [[0.25, 'hey'], [0.45, 'switcher'], [0.65, 'home']];
const peak = arr => { let m = 0; for (const x of arr) m = Math.max(m, Math.abs(x)); return m; };

class Vad {
  constructor(cfg) {
    const v = (cfg && cfg.sileroVad) || {};
    this.minSilence = Math.round((v.minSilenceDuration || 0.5) * 16000);
    this.minSpeech = Math.round((v.minSpeechDuration || 0.25) * 16000);
    this.reset();
  }

  reset() { this.buf = []; this.last = []; this.start = -1; this.quiet = 0; this.on = false; this.detected = false; this.segs = []; }

  clear() { this.segs = []; }

  acceptWaveform(samples) {
    for (const x of samples) this.last.push(x);
    let speech = false;
    while (this.last.length >= W) {
      const win = this.last.splice(0, W);
      for (const x of win) this.buf.push(x);
      if (peak(win) > 0.1) { this.on = true; this.quiet = 0; } else if (this.on) { this.quiet += W; if (this.quiet >= this.minSilence) this.on = false; }
      speech = speech || this.on;
    }
    if (speech) {
      if (this.start < 0) this.start = Math.max(this.buf.length - 2 * W - this.minSpeech, 0);
    } else if (this.start >= 0) {
      this.segs.push({ start: this.start, samples: Float32Array.from(this.buf.slice(this.start)) });
      this.start = -1;
    }
    this.detected = speech;
  }

  isDetected() { return this.detected; }

  isEmpty() { return this.segs.length === 0; }

  front() { return this.segs[0]; }

  pop() { this.segs.shift(); }

  flush() {}
}

class OfflineRecognizer {
  createStream() {
    return { samples: [], acceptWaveform({ samples }) { for (const x of samples) this.samples.push(x); } };
  }

  decode() {}

  // One word per loud run of windows, named by how loud it is.
  getResult(stream) {
    const words = [];
    let run = 0;
    const s = stream.samples;
    for (let i = 0; i <= s.length; i += W) {
      const p = i < s.length ? peak(s.slice(i, i + W)) : 0;
      if (p > 0.1) { run = Math.max(run, p); continue; }
      if (run) {
        let best = WORDS[0];
        for (const w of WORDS) if (Math.abs(w[0] - run) < Math.abs(best[0] - run)) best = w;
        words.push(best[1]);
        run = 0;
      }
    }
    return { text: words.join(' ') };
  }
}

// Wakes on any loud window. Like the real one, a stream that has been reset can miss the next phrase: here it
// always does, so only a new stream hears it again.
class KeywordSpotter {
  createStream() {
    return { buf: [], last: 0, dull: false, acceptWaveform({ samples }) { for (const x of samples) this.buf.push(x); } };
  }

  isReady(s) { return s.buf.length >= W; }

  decode(s) { s.last = peak(s.buf.splice(0, W)); }

  getResult(s) { return { keyword: !s.dull && s.last > 0.1 ? 'HEY_SWITCHER' : '' }; }

  reset(s) { s.dull = true; }
}

module.exports = { Vad, OfflineRecognizer, KeywordSpotter };
