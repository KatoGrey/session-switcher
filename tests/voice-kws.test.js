'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = name => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
const put = (root, rel, data = '') => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
  return f;
};

// Realistic subset of GigaSpeech 500-token BPE tokens.txt.
const SAMPLE_TOKENS = [
  '<blk> 0',
  '<sos/eos> 1',
  '<unk> 2',
  '▁ 3',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c, i) => `${c} ${10 + i}`),
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c, i) => `▁${c} ${40 + i}`),
  '▁HEY 100',
  '▁SWITCH 101',
  'ER 102',
  '▁CLAUDE 103',
  '▁OK 104',
  '▁COM 105',
  'PUT 106',
  '▁AT 107',
  'LAS 108',
].join('\n');

test('voice-kws: compiles custom English wake phrases into GigaSpeech BPE keywords.txt lines', () => {
  const kws = require('../lib/voice-kws');
  const vocab = kws.parseTokenVocab(SAMPLE_TOKENS);

  assert.deepEqual(kws.tokenizeWord('hey', vocab), ['▁HEY']);
  assert.deepEqual(kws.tokenizeWord('switcher', vocab), ['▁SWITCH', 'ER']);
  assert.deepEqual(kws.tokenizeWord('computer', vocab), ['▁COM', 'PUT', 'ER']);
  // Rare/unseen word still splits cleanly using single-character fallback tokens!
  assert.deepEqual(kws.tokenizeWord('zyx', vocab), ['▁Z', 'Y', 'X']);

  const line = kws.compileKeywordLine('Hey Switcher!', vocab, { boost: 1.5, threshold: 0.3 });
  assert.equal(line, '▁HEY ▁SWITCH ER :1.50 #0.30 @HEY_SWITCHER');

  // Multiple comma-separated wake phrases compile to multiple lines.
  const multi = kws.compileKeywordsText('hey switcher, ok claude', vocab, { boost: 1.25, threshold: 0.25 });
  assert.equal(multi, [
    '▁HEY ▁SWITCH ER :1.25 #0.25 @HEY_SWITCHER',
    '▁OK ▁CLAUDE :1.25 #0.25 @OK_CLAUDE',
  ].join('\n'));
});

test('voice-kws: voice manager compiles keywords-active.txt and handles wake + VAD streaming chunks', async () => {
  const voiceLib = require('../lib/voice');
  const vm = require('../lib/voice-models');
  const kws = require('../lib/voice-kws');
  const dataDir = tmp('ss-voice-kws-');

  const root = vm.voiceRoot(dataDir);
  put(root, 'runtime/node_modules/sherpa-onnx-node/index.js', 'module.exports = {};');
  put(root, 'runtime/node_modules/sherpa-onnx-win-x64/sherpa-onnx.node', 'bin');
  put(root, 'stt/p/encoder.int8.onnx', 'e');
  put(root, 'stt/p/decoder.int8.onnx', 'd');
  put(root, 'stt/p/joiner.int8.onnx', 'j');
  put(root, 'stt/p/tokens.txt', SAMPLE_TOKENS);
  put(root, 'vad/silero_vad.onnx', 'v');
  put(root, 'kws/g/encoder.int8.onnx', 'ke');
  put(root, 'kws/g/decoder.int8.onnx', 'kd');
  put(root, 'kws/g/joiner.int8.onnx', 'kj');
  put(root, 'kws/g/tokens.txt', SAMPLE_TOKENS);

  const worker = put(dataDir, 'fake-stream-worker.js', `'use strict';
const fs = require('fs');
const readline = require('readline');
let chunks = 0;
readline.createInterface({ input: process.stdin }).on('line', line => {
  let m; try { m = JSON.parse(line); } catch { return; }
  const send = o => process.stdout.write(JSON.stringify(o) + '\\n');
  if (m.op === 'shutdown') { send({ id: m.id, ok: true }); process.exit(0); }
  if (m.op === 'stream_reset') { chunks = 0; return send({ id: m.id, ok: true }); }
  if (m.op === 'stream_chunk' && m.mode === 'wake') {
    const kw = m.kws && m.kws.keywordsFile ? fs.readFileSync(m.kws.keywordsFile, 'utf8').trim() : '';
    return send({ id: m.id, ok: true, wake: kw.includes('@HEY_ATLAS') ? 'HEY_ATLAS' : null });
  }
  if (m.op === 'stream_chunk' && m.mode === 'vad') {
    chunks++;
    if (chunks === 1) return send({ id: m.id, ok: true, speech: true, ended: false });
    return send({ id: m.id, ok: true, speech: false, ended: true, text: 'open my work', ms: 31 });
  }
  send({ id: m.id, ok: true });
});
process.stdout.write(JSON.stringify({ event: 'ready' }) + '\\n');
`);

  const mgr = voiceLib.createVoice({
    dataDir,
    workerScript: worker,
    platform: 'win32',
    arch: 'x64',
    compileKeywords: kws.compileKeywordsFile,
  });

  try {
    mgr.setConfig({ enabled: true, wakeEnabled: true, wakePhrase: 'hey atlas', wakeSensitivity: 0.35 });
    const pcm = Buffer.alloc(4096);

    const w = await mgr.streamChunk(pcm, { mode: 'wake', sampleRate: 16000 });
    assert.equal(w.wake, 'HEY_ATLAS');

    const kwDisk = fs.readFileSync(path.join(root, 'keywords-active.txt'), 'utf8');
    assert.match(kwDisk, /▁HEY ▁AT LAS :1\.50 #0\.35 @HEY_ATLAS/);

    const v1 = await mgr.streamChunk(pcm, { mode: 'vad', sampleRate: 16000 });
    assert.equal(v1.speech, true);
    assert.equal(v1.ended, false);

    const v2 = await mgr.streamChunk(pcm, { mode: 'vad', sampleRate: 16000 });
    assert.equal(v2.ended, true);
    assert.equal(v2.text, 'open my work');
    assert.equal(v2.ms, 31);
  } finally {
    await mgr.stop();
  }
});
