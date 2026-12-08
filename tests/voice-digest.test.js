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

test('voice-digest: strips fenced code, tables, URLs, markdown syntax, and trims cleanly for speech', () => {
  const vd = require('../ui/voice-digest');

  const raw = [
    '## Summary',
    'I fixed the **rally stacking** bug in [songs.lua](file:///C:/Dev/starfall/songs.lua#L10-L25) and ran the test suite.',
    '',
    '```lua',
    'function rally(stack)',
    '  return math.min(stack, 1)',
    'end',
    '```',
    '',
    '| Check | Result |',
    '| --- | --- |',
    '| Unit | Pass |',
    '',
    'All 14 tests pass now. See https://github.com/example/repo/pull/42 for details.',
  ].join('\n');

  const spoken = vd.stripForSpeech(raw);
  assert.doesNotMatch(spoken, /```|function rally|\| Check \||https?:\/\//);
  assert.match(spoken, /fixed the rally stacking bug in songs\.lua/i);
  assert.match(spoken, /All 14 tests pass now/i);
  assert.ok(spoken.length <= 240);

  // Code-only reply gets a clean fallback rather than silence or raw code.
  const codeOnly = '```js\nconsole.log(123);\n```';
  const sumCode = vd.summarizeReply({ provider: 'codex', folder: 'Neon Courier', lastText: codeOnly });
  assert.match(sumCode, /Codex.*Neon Courier.*finished/i);
  assert.doesNotMatch(sumCode, /console\.log/);

  // Long multi-paragraph prose is capped cleanly to 1-2 natural sentences.
  const longProse = 'First sentence explains the fix clearly. Second sentence confirms all checks passed. Third sentence goes into deep implementation internals that nobody wants read aloud in their headset. Fourth sentence has even more detail.';
  const sumLong = vd.summarizeReply({ provider: 'claude', folder: 'Starfall Tavern', lastText: longProse });
  assert.ok(sumLong.length <= 240);
  assert.match(sumLong, /First sentence explains the fix clearly/);
  assert.doesNotMatch(sumLong, /Fourth sentence/);
});

test('voice-digest: formatNeeds produces crisp, calm approval and question alerts', () => {
  const vd = require('../ui/voice-digest');

  const q = vd.formatNeeds(
    { provider: 'gemini', folder: 'Rebirth', title: 'Dialogue rewrite' },
    { question: true, questions: [{ question: 'Which tone should I use for chapter two?' }] }
  );
  assert.match(q, /Gemini.*Rebirth.*question.*Which tone should I use/i);

  const cmd = vd.formatNeeds(
    { provider: 'claude', folder: 'Starfall Tavern', title: 'Fix rally' },
    { toolName: 'Bash', detail: 'npm test -- --watch=false && echo done && rm -rf /tmp/huge/command/line/with/many/flags' }
  );
  assert.match(cmd, /Claude.*Starfall Tavern.*run a command/i);
  assert.ok(cmd.length <= 160);

  const edit = vd.formatNeeds(
    { provider: 'codex', folder: 'Neon Courier', title: 'Rain shader' },
    { toolName: 'Edit', summary: 'shaders/rain.hlsl' }
  );
  assert.match(edit, /Codex.*Neon Courier.*edit.*rain\.hlsl/i);
});

test('voice manager: Kokoro TTS returns valid WAV and caches short confirmations', async () => {
  const voiceLib = require('../lib/voice');
  const vm = require('../lib/voice-models');
  const dataDir = tmp('ss-voice-tts-');

  const root = vm.voiceRoot(dataDir);
  put(root, 'runtime/node_modules/sherpa-onnx-node/index.js', 'module.exports = {};');
  put(root, 'runtime/node_modules/sherpa-onnx-win-x64/sherpa-onnx.node', 'bin');
  put(root, 'tts/kokoro-en-v0_19/model.onnx', 'm');
  put(root, 'tts/kokoro-en-v0_19/voices.bin', 'v');
  put(root, 'tts/kokoro-en-v0_19/tokens.txt', 't');
  put(root, 'tts/kokoro-en-v0_19/espeak-ng-data/phontab', 'p');

  let ttsCalls = 0;
  const worker = put(dataDir, 'fake-tts-worker.js', `'use strict';
const readline = require('readline');
let count = 0;
readline.createInterface({ input: process.stdin }).on('line', line => {
  let m; try { m = JSON.parse(line); } catch { return; }
  const send = o => process.stdout.write(JSON.stringify(o) + '\\n');
  if (m.op === 'shutdown') { send({ id: m.id, ok: true }); process.exit(0); }
  if (m.op === 'tts') {
    count++;
    const wav = Buffer.alloc(44 + 8);
    wav.write('RIFF', 0);
    wav.write('WAVE', 8);
    wav.writeUInt32LE(count, 44);
    return send({ id: m.id, ok: true, wavBase64: wav.toString('base64'), sampleRate: 24000, ms: 28 });
  }
  send({ id: m.id, ok: true });
});
process.stdout.write(JSON.stringify({ event: 'ready' }) + '\\n');
`);

  const mgr = voiceLib.createVoice({ dataDir, workerScript: worker, platform: 'win32', arch: 'x64' });
  try {
    const first = await mgr.speak('Allowed.');
    assert.equal(first.cached, false);
    assert.equal(first.wav.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(first.wav.subarray(8, 12).toString('ascii'), 'WAVE');
    assert.equal(first.wav.readUInt32LE(44), 1);

    const second = await mgr.speak('Allowed.');
    assert.equal(second.cached, true);
    assert.equal(second.wav.readUInt32LE(44), 1, 'served from LRU cache without second synthesis');
    ttsCalls = second.wav.readUInt32LE(44);
    assert.equal(ttsCalls, 1);

    // Different voice bypasses cache cleanly.
    const third = await mgr.speak('Allowed.', { voice: 5 });
    assert.equal(third.cached, false);
    assert.equal(third.wav.readUInt32LE(44), 2);
  } finally {
    await mgr.stop();
  }
});
