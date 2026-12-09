'use strict';
// Silero only marks speech once it has heard a fifth of a second of it, and its segment starts about there, so a
// command's first word ("Ask…", "Queue…", "Open the…") was cut off. This keeps the recent audio fed to the detector
// and puts half a second back in front of each segment it hands over. Positions are 16 kHz sample counts since the
// detector was made or reset, the same numbering as a segment's `start`.

function createPreroll({ preroll = 8000, keep = 16000 * 40 } = {}) {
  let chunks = []; // { start, samples }
  let fed = 0;

  return {
    reset() { chunks = []; fed = 0; },

    remember(samples) {
      chunks.push({ start: fed, samples });
      fed += samples.length;
      // Longer than the longest segment (30 s) plus the silence that ends it.
      while (chunks.length && chunks[0].start + chunks[0].samples.length < fed - keep) chunks.shift();
    },

    prepend(seg) {
      const start = Number(seg && seg.start);
      if (!seg || !Number.isFinite(start) || start <= 0 || start > fed) return seg ? seg.samples : null;
      const from = Math.max(0, start - preroll);
      const pre = new Float32Array(start - from);
      let filled = 0;
      for (const c of chunks) {
        const a = Math.max(from, c.start), b = Math.min(start, c.start + c.samples.length);
        if (b > a) { pre.set(c.samples.subarray(a - c.start, b - c.start), a - from); filled += b - a; }
      }
      if (!filled) return seg.samples;
      const out = new Float32Array(pre.length + seg.samples.length);
      out.set(pre);
      out.set(seg.samples, pre.length);
      return out;
    },
  };
}

module.exports = { createPreroll };
