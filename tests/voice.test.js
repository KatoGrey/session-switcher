'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const { Readable } = require('stream');

const APP = path.join(__dirname, '..');
const tmp = name => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
const put = (root, rel, data = '') => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
  return f;
};
const freePort = () => new Promise(res => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

// Tiny fake worker script for deterministic tests without downloading 460 MB models.
function writeFakeWorker(dir) {
  return put(dir, 'fake-worker.js', `'use strict';
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
const loaded = { stt: false, vad: false, kws: false, tts: false };
rl.on('line', line => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
  if (msg.op === 'status') return send({ id: msg.id, ok: true, loaded, rssBytes: 1234567 });
  if (msg.op === 'transcribe') {
    loaded.stt = true;
    const bytes = Buffer.from(msg.pcm16Base64 || '', 'base64').length;
    const hw = Array.isArray(msg.hotwords) ? msg.hotwords.join(',') : '';
    return send({ id: msg.id, ok: true, text: bytes > 0 ? 'hello switcher' : '', ms: 42, bytes, hotwords: hw });
  }
  if (msg.op === 'unload') {
    loaded.stt = loaded.vad = loaded.kws = loaded.tts = false;
    return send({ id: msg.id, ok: true });
  }
  if (msg.op === 'shutdown') {
    send({ id: msg.id, ok: true });
    process.exit(0);
  }
  send({ id: msg.id, ok: false, error: 'unknown op ' + msg.op });
});
process.stdout.write(JSON.stringify({ event: 'ready', pid: process.pid }) + '\\n');
`);
}

test('voice-models: platform addon mapping and install inspection auto-discovers files', () => {
  const vm = require('../lib/voice-models');
  assert.equal(vm.platformAddon('win32', 'x64').pkg, 'sherpa-onnx-win-x64');
  assert.equal(vm.platformAddon('darwin', 'arm64').pkg, 'sherpa-onnx-darwin-arm64');
  assert.equal(vm.platformAddon('linux', 'x64').pkg, 'sherpa-onnx-linux-x64');
  assert.equal(vm.platformAddon('freebsd', 'x64'), null);

  const dataDir = tmp('ss-vm-inspect-');
  const empty = vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' });
  assert.equal(empty.canTranscribe, false);
  assert.equal(empty.canVad, false);
  assert.equal(empty.canWake, false);
  assert.equal(empty.canSpeak, false);
  assert.equal(empty.totalBytes, 0);

  // Populate realistic extracted layout.
  const root = vm.voiceRoot(dataDir);
  put(root, 'runtime/node_modules/sherpa-onnx-node/index.js', 'module.exports = {};');
  put(root, 'runtime/node_modules/sherpa-onnx-win-x64/sherpa-onnx.node', 'fake-binary');
  put(root, 'stt/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/encoder.int8.onnx', 'enc');
  put(root, 'stt/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/decoder.int8.onnx', 'dec');
  put(root, 'stt/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/joiner.int8.onnx', 'joi');
  put(root, 'stt/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/tokens.txt', '<blk> 0\n');
  put(root, 'vad/silero_vad.onnx', 'vad');
  put(root, 'kws/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/encoder-epoch-12.int8.onnx', 'ke');
  put(root, 'kws/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/decoder-epoch-12.int8.onnx', 'kd');
  put(root, 'kws/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/joiner-epoch-12.int8.onnx', 'kj');
  put(root, 'kws/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/tokens.txt', '▁HEY 1\n');
  put(root, 'tts/kokoro-en-v0_19/model.onnx', 'km');
  put(root, 'tts/kokoro-en-v0_19/voices.bin', 'kv');
  put(root, 'tts/kokoro-en-v0_19/tokens.txt', 'kt');
  put(root, 'tts/kokoro-en-v0_19/espeak-ng-data/phontab', 'kp');

  const full = vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' });
  assert.equal(full.canTranscribe, true);
  assert.equal(full.canVad, true);
  assert.equal(full.canWake, true);
  assert.equal(full.canSpeak, true);
  assert.ok(full.paths.stt.encoder.endsWith('encoder.int8.onnx'));
  assert.ok(full.paths.vad.model.endsWith('silero_vad.onnx'));
  assert.ok(full.paths.kws.encoder.endsWith('encoder-epoch-12.int8.onnx'));
  assert.ok(full.paths.tts.dataDir.endsWith('espeak-ng-data'));
  assert.ok(full.totalBytes > 0);
});

test('voice-models: the real engine package (entry from package.json, no index.js) counts as installed, another version does not', () => {
  const vm = require('../lib/voice-models');
  const dataDir = tmp('ss-vm-realpkg-');
  const root = vm.voiceRoot(dataDir);
  const core = 'runtime/node_modules/sherpa-onnx-node';
  const addon = 'runtime/node_modules/sherpa-onnx-win-x64';
  const writePkgs = (coreVer, addonVer) => {
    put(root, `${core}/package.json`, JSON.stringify({ name: 'sherpa-onnx-node', version: coreVer, main: 'sherpa-onnx.js' }));
    put(root, `${addon}/package.json`, JSON.stringify({ name: 'sherpa-onnx-win-x64', version: addonVer, main: 'index.js' }));
  };
  put(root, `${core}/sherpa-onnx.js`, 'module.exports = {};');
  put(root, `${addon}/sherpa-onnx.node`, 'fake-binary');
  writePkgs(vm.SHERPA_VERSION, vm.SHERPA_VERSION);
  const ok = vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' });
  assert.equal(ok.items.runtime.installed, true, 'the downloaded engine is seen');
  assert.ok(ok.paths.runtimeEntry.endsWith('sherpa-onnx.js'));
  assert.equal(ok.items.runtime.stale, undefined);

  // An engine left from another version (6.21.2 downloaded 2.0.3) shows Download again so it gets replaced.
  writePkgs('2.0.3', '2.0.3');
  const old = vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' });
  assert.equal(old.items.runtime.installed, false);
  assert.equal(old.items.runtime.stale, true);
  assert.equal(old.paths.runtimeEntry, null);
  writePkgs(vm.SHERPA_VERSION, '2.0.3');
  assert.equal(vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' }).items.runtime.installed, false, 'a mismatched native part too');
});

test('voice pre-roll: puts the half second before a speech segment back in front of it', () => {
  const { createPreroll } = require('../lib/voice-preroll');
  const pr = createPreroll({ preroll: 5, keep: 100 });
  const ramp = (from, n) => Float32Array.from({ length: n }, (_, i) => from + i);
  pr.remember(ramp(0, 4));
  pr.remember(ramp(4, 4));
  pr.remember(ramp(8, 4)); // samples 0..11 fed, each holding its own position
  // The detector says speech started at 9 and hands over samples 9..11.
  assert.deepEqual([...pr.prepend({ start: 9, samples: ramp(9, 3) })], [4, 5, 6, 7, 8, 9, 10, 11]);
  // Close to the start, only what there is.
  assert.deepEqual([...pr.prepend({ start: 2, samples: ramp(2, 2) })], [0, 1, 2, 3]);
  // No start, or one from before a reset: the segment as it came.
  assert.deepEqual([...pr.prepend({ samples: ramp(9, 3) })], [9, 10, 11]);
  pr.reset();
  assert.deepEqual([...pr.prepend({ start: 9, samples: ramp(9, 3) })], [9, 10, 11]);
  // Old audio is let go once it is further back than `keep`.
  const small = createPreroll({ preroll: 5, keep: 2 });
  for (let i = 0; i < 5; i++) small.remember(ramp(i * 4, 4)); // keeps only the chunk holding 16..19
  assert.deepEqual([...small.prepend({ start: 18, samples: ramp(18, 2) })], [0, 0, 0, 16, 17, 18, 19], 'samples already let go are left as silence');
});

test('voice-models: downloader tracks progress, supports cancel rollback, and deletes cleanly', async () => {
  const vm = require('../lib/voice-models');
  const dataDir = tmp('ss-vm-dl-');
  const events = [];

  // Mock fetch that returns a small ReadableStream with content-length.
  const fakeFetch = async (url, { signal } = {}) => {
    const payload = Buffer.from(`archive-for:${url}`);
    const stream = new ReadableStream({
      start(controller) {
        if (signal && signal.aborted) { controller.error(new Error('aborted')); return; }
        controller.enqueue(payload.subarray(0, 8));
        controller.enqueue(payload.subarray(8));
        controller.close();
      },
    });
    return {
      ok: true,
      status: 200,
      headers: { get: h => (h.toLowerCase() === 'content-length' ? String(payload.length) : null) },
      body: stream,
    };
  };

  // Mock extract writes the expected files into targetDir.
  const fakeExtract = async (archivePath, destDir, spec) => {
    fs.mkdirSync(destDir, { recursive: true });
    if (spec.id === 'runtime-core') put(destDir, 'index.js', 'module.exports = {};');
    else if (spec.id === 'runtime-addon') put(destDir, 'sherpa-onnx.node', 'ok');
    else if (spec.id === 'stt') {
      put(destDir, 'parakeet/encoder.int8.onnx', 'e');
      put(destDir, 'parakeet/decoder.int8.onnx', 'd');
      put(destDir, 'parakeet/joiner.int8.onnx', 'j');
      put(destDir, 'parakeet/tokens.txt', 't');
    }
  };

  const dl = vm.createDownloader({
    dataDir,
    platform: 'win32',
    arch: 'x64',
    fetchImpl: fakeFetch,
    extractImpl: fakeExtract,
    onProgress: p => events.push({ ...p }),
  });

  await dl.download(['runtime', 'stt', 'vad']);
  const st = vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' });
  assert.equal(st.canTranscribe, true);
  assert.equal(st.canVad, true);
  assert.ok(events.some(e => e.item === 'stt' && e.pct === 100));

  // Cancel test: slow fetch aborted mid-stream leaves no partial .tmp directories behind.
  const slowFetch = async (_url, { signal }) => ({
    ok: true,
    status: 200,
    headers: { get: () => '1000' },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from('part'));
        const onAbort = () => controller.error(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
      },
    }),
  });
  const dl2 = vm.createDownloader({ dataDir, platform: 'win32', arch: 'x64', fetchImpl: slowFetch, extractImpl: fakeExtract });
  const p = dl2.download(['tts']);
  await new Promise(r => setTimeout(r, 30));
  dl2.cancel();
  await assert.rejects(p, /cancel|abort/i);
  assert.equal(vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' }).items.tts.installed, false);
  const leftovers = fs.readdirSync(vm.voiceRoot(dataDir)).filter(f => f.startsWith('.tmp-'));
  assert.deepEqual(leftovers, [], 'no temp staging directories left behind after cancel');

  // Remove installed bundles cleanly.
  await vm.removeBundles(dataDir, ['stt', 'vad']);
  const after = vm.inspectInstall(dataDir, { platform: 'win32', arch: 'x64' });
  assert.equal(after.items.stt.installed, false);
  assert.equal(after.items.vad.installed, false);
  assert.equal(after.items.runtime.installed, true);
});

test('voice manager: config persistence, lazy worker spawn, transcribe, idle unload, and stop-before-delete', async () => {
  const voiceLib = require('../lib/voice');
  const vm = require('../lib/voice-models');
  const dataDir = tmp('ss-voice-mgr-');
  const fakeWorker = writeFakeWorker(dataDir);

  // Seed fake installed runtime + stt so manager allows transcribe.
  const root = vm.voiceRoot(dataDir);
  put(root, 'runtime/node_modules/sherpa-onnx-node/index.js', 'module.exports = {};');
  put(root, 'runtime/node_modules/sherpa-onnx-win-x64/sherpa-onnx.node', 'bin');
  put(root, 'stt/p/encoder.int8.onnx', 'e');
  put(root, 'stt/p/decoder.int8.onnx', 'd');
  put(root, 'stt/p/joiner.int8.onnx', 'j');
  put(root, 'stt/p/tokens.txt', 't');

  const events = [];
  const mgr = voiceLib.createVoice({
    dataDir,
    workerScript: fakeWorker,
    platform: 'win32',
    arch: 'x64',
    onEvent: e => events.push(e),
  });

  try {
    // Default config is off and zero worker spawned.
    let st = mgr.status();
    assert.equal(st.config.enabled, false);
    assert.equal(st.config.pttKey, 'Alt+`');
    assert.equal(st.config.talkBack, 'off');
    assert.equal(st.config.pauseSec, 3);
    assert.equal(mgr.setConfig({ pauseSec: 5 }).pauseSec, 5);
    assert.equal(mgr.setConfig({ pauseSec: -1 }).pauseSec, 5);
    assert.equal(mgr.setConfig({ pauseSec: 0 }).pauseSec, 0, 'manual finish survives saving');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'voice.json'))).pauseSec, 0);
    assert.equal(st.worker.running, false);

    // Updating config persists to voice.json and validates values.
    const next = mgr.setConfig({ enabled: true, sendMode: 'instant', countdownSec: 99, ttsSpeed: 5, idleUnloadMin: 0.005 });
    assert.equal(next.enabled, true);
    assert.equal(next.sendMode, 'instant');
    assert.equal(next.countdownSec, 10, 'clamped to max');
    assert.equal(next.ttsSpeed, 2, 'clamped to max');
    assert.ok(fs.existsSync(path.join(dataDir, 'voice.json')));

    // Worker spawns lazily on first transcription.
    const pcm = Buffer.alloc(16000 * 2); // 1 second of 16kHz Int16 PCM
    const r = await mgr.transcribe(pcm, { sampleRate: 16000 });
    assert.equal(r.text, 'hello switcher');
    assert.equal(r.ms, 42);
    assert.equal(mgr.status().worker.running, true);

    // Deleting runtime/stt stops worker first cleanly.
    await mgr.deleteModels(['stt']);
    assert.equal(mgr.status().worker.running, false);
    assert.equal(mgr.status().install.items.stt.installed, false);
  } finally {
    await mgr.stop();
  }
});

test('voice routes: real server serves /api/voice/* endpoints with auth and safe errors', async t => {
  const dataDir = tmp('ss-voice-srv-');
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: APP,
    stdio: 'ignore',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SWITCHER_/.test(k))),
      SWITCHER_PORT: String(port),
      SWITCHER_DATA_DIR: dataDir,
      SWITCHER_NO_BROWSER: '1',
      SWITCHER_DRY_RUN: '1',
    },
  });
  const base = `http://127.0.0.1:${port}`;
  let html = null;
  for (let i = 0; i < 100 && !html; i++) {
    try { html = await (await fetch(`${base}/`)).text(); } catch { await new Promise(r => setTimeout(r, 150)); }
  }
  assert.ok(html, 'server started');
  const token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
  t.after(async () => {
    await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    await new Promise(r => { proc.on('exit', r); setTimeout(() => { proc.kill(); r(); }, 3000); });
  });

  const call = async (p, body) => {
    const r = await fetch(base + p, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: { 'x-switcher-token': token, 'content-type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };

  // Status works without models installed.
  const st = await call('/api/voice/status');
  assert.equal(st.status, 200);
  assert.equal(st.json.config.enabled, false);
  assert.equal(st.json.install.canTranscribe, false);
  assert.ok(Array.isArray(st.json.catalog) && st.json.catalog.length >= 4);

  // Config update works and persists.
  const cfg = await call('/api/voice/config', { enabled: true, wakePhrase: 'hey atlas' });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.config.enabled, true);
  assert.equal(cfg.json.config.wakePhrase, 'hey atlas');

  // Transcribe returns clear 409 when STT models are not downloaded yet.
  const tr = await fetch(`${base}/api/voice/transcribe?rate=16000`, {
    method: 'POST',
    headers: { 'x-switcher-token': token, 'content-type': 'application/octet-stream' },
    body: Buffer.alloc(3200),
  });
  assert.equal(tr.status, 409);
  const trJson = await tr.json();
  assert.match(trJson.error, /download|speech|model/i);

  // Unload succeeds cleanly even when worker isn't running.
  const un = await call('/api/voice/unload', {});
  assert.equal(un.status, 200);
  assert.equal(un.json.ok, true);
});

// ---------- worker lifecycle, caching and downloads (review fixes) ----------

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 3000, what = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await sleep(20); }
  assert.fail(`timed out waiting for ${what}`);
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const WIN = { platform: 'win32', arch: 'x64' };

// Fake files for each voice component (inspectInstall only looks at names and versions).
function seedInstall(dataDir, ids = ['runtime', 'stt', 'vad', 'kws', 'tts'], runtimeVersion = null) {
  const vm = require('../lib/voice-models');
  const root = vm.voiceRoot(dataDir);
  const ver = runtimeVersion || vm.SHERPA_VERSION;
  if (ids.includes('runtime')) {
    put(root, 'runtime/node_modules/sherpa-onnx-node/package.json', JSON.stringify({ version: ver, main: 'sherpa-onnx.js' }));
    put(root, 'runtime/node_modules/sherpa-onnx-node/sherpa-onnx.js', 'module.exports = {};');
    put(root, 'runtime/node_modules/sherpa-onnx-win-x64/package.json', JSON.stringify({ version: ver }));
    put(root, 'runtime/node_modules/sherpa-onnx-win-x64/sherpa-onnx.node', 'bin');
  }
  if (ids.includes('stt')) for (const f of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) put(root, `stt/p/${f}`, f);
  if (ids.includes('vad')) put(root, 'vad/silero_vad.onnx', 'vad');
  if (ids.includes('kws')) {
    for (const f of ['encoder-epoch-12.int8.onnx', 'decoder-epoch-12.int8.onnx', 'joiner-epoch-12.int8.onnx']) put(root, `kws/k/${f}`, f);
    put(root, 'kws/k/tokens.txt', '▁HEY 1\n');
    put(root, 'kws/k/keywords.txt', '▁HE LL O ▁WORLD @HELLO_WORLD\n');
  }
  if (ids.includes('tts')) {
    for (const f of ['model.onnx', 'voices.bin', 'tokens.txt']) put(root, `tts/kokoro/${f}`, f);
    put(root, 'tts/kokoro/espeak-ng-data/phontab', 'p');
  }
  return root;
}

// A fuller fake worker: notes each start, and (FAKE_VOICE_MODE) can stay silent, crash, close its input or
// ignore shutdown. A transcription at 8 kHz never answers (a stuck native call). Answers the per-model unload.
function writeRobustWorker(dir) {
  return put(dir, 'robust-worker.js', `'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const mode = process.env.FAKE_VOICE_MODE || 'normal';
fs.appendFileSync(path.join(__dirname, 'spawns.log'), process.pid + '\\n');
const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
const loaded = { stt: false, vad: false, kws: false, tts: false };
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (mode === 'crash') process.exit(3);
  if (m.op === 'shutdown') { if (mode === 'stubborn') return; send({ id: m.id, ok: true }); process.exit(0); }
  if (m.op === 'transcribe') {
    if (m.sampleRate === 8000) return;
    if (m.sampleRate === 11025) { const end = Date.now() + 400; while (Date.now() < end) { /* a long native call: nothing else is read meanwhile */ } }
    loaded.stt = true;
    return send({ id: m.id, ok: true, text: 'pid ' + process.pid, ms: 1 });
  }
  if (m.op === 'stream_chunk') {
    loaded[m.mode === 'wake' ? 'kws' : 'vad'] = true;
    fs.appendFileSync(path.join(__dirname, 'rates.log'), m.sampleRate + '\\n');
    return send({ id: m.id, ok: true, wake: null });
  }
  if (m.op === 'unload') {
    const which = Array.isArray(m.models) && m.models.length ? m.models : Object.keys(loaded);
    for (const k of which) loaded[k] = false;
    fs.appendFileSync(path.join(__dirname, 'unloads.log'), JSON.stringify(which) + '\\n');
    return send({ id: m.id, ok: true, loaded });
  }
  send({ id: m.id, ok: true });
});
if (mode !== 'stubborn') rl.on('close', () => process.exit(0));
if (mode === 'closestdin') setTimeout(() => process.stdin.destroy(), 10);
if (mode !== 'noready') send({ event: 'ready', pid: process.pid });
if (mode === 'stubborn') setInterval(() => {}, 1000);
`);
}
const linesOf = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
const PCM = Buffer.alloc(3200);
const CHUNK = Buffer.alloc(4096);

function robustVoice(dataDir, opts = {}) {
  const voiceLib = require('../lib/voice');
  const workerScript = writeRobustWorker(dataDir);
  const mgr = voiceLib.createVoice({ dataDir, workerScript, ...WIN, compileKeywords: phrase => `▁HEY :1.50 #0.30 @${phrase.toUpperCase().replace(/\s+/g, '_')}`, ...opts });
  return { mgr, spawns: () => linesOf(path.join(dataDir, 'spawns.log')).map(Number), unloads: () => linesOf(path.join(dataDir, 'unloads.log')).map(l => JSON.parse(l)) };
}

test('voice manager: a run of wake chunks scans the install once and builds the keywords only when the phrase or sensitivity changes', async () => {
  const vm = require('../lib/voice-models');
  const dataDir = tmp('ss-voice-cache-');
  const root = seedInstall(dataDir);
  let scans = 0;
  const orig = vm.inspectInstall;
  vm.inspectInstall = (...a) => { scans++; return orig(...a); };
  let compiles = 0;
  const { mgr } = robustVoice(dataDir, { compileKeywords: phrase => { compiles++; return `▁HEY :1.50 #0.30 @${phrase}`; } });
  try {
    mgr.setConfig({ enabled: true, wakeEnabled: true });
    scans = 0;
    for (let i = 0; i < 20; i++) await mgr.streamChunk(CHUNK, { mode: 'wake' });
    assert.ok(scans <= 1, `install scanned ${scans} times for 20 chunks`);
    assert.equal(compiles, 1, 'keywords built once');
    const kwFile = path.join(root, 'keywords-active.txt');
    assert.match(fs.readFileSync(kwFile, 'utf8'), /@hey switcher/);

    mgr.setConfig({ wakePhrase: 'hey atlas' });
    for (let i = 0; i < 3; i++) await mgr.streamChunk(CHUNK, { mode: 'wake' });
    assert.equal(compiles, 2, 'a new phrase builds once');
    assert.match(fs.readFileSync(kwFile, 'utf8'), /@hey atlas/);
    mgr.setConfig({ wakeSensitivity: 0.5 });
    for (let i = 0; i < 3; i++) await mgr.streamChunk(CHUNK, { mode: 'wake' });
    assert.equal(compiles, 3, 'a new sensitivity builds once');
    mgr.setConfig({ chimes: false });
    await mgr.streamChunk(CHUNK, { mode: 'wake' });
    assert.equal(compiles, 3, 'other settings do not rebuild it');

    // Sizes are still counted for the Setup page.
    const st = mgr.status();
    assert.ok(st.install.items.tts.bytes > 0 && st.install.totalBytes > 0);
    assert.ok(st.catalog.find(c => c.id === 'stt').bytes > 0);
  } finally {
    vm.inspectInstall = orig;
    await mgr.stop();
  }
});

test('voice manager: a wake phrase the model cannot spell is refused instead of falling back to the sample keywords', async () => {
  const voiceLib = require('../lib/voice');
  const dataDir = tmp('ss-voice-phrase-');
  const root = seedInstall(dataDir);
  const { mgr } = robustVoice(dataDir, { compileKeywords: () => '' });
  try {
    mgr.setConfig({ enabled: true, wakeEnabled: true });
    await assert.rejects(mgr.streamChunk(CHUNK, { mode: 'wake' }), e => e.status === 409 && e.reason === 'voice-wake-phrase' && /wake phrase/i.test(e.message));
    assert.equal(fs.existsSync(path.join(root, 'keywords-active.txt')), false, 'the sample keywords.txt is never used');
    assert.throws(() => mgr.setConfig({ wakePhrase: 'hey atlas' }), e => e.status === 400 && e.reason === 'voice-wake-phrase');
    assert.throws(() => mgr.setConfig({ wakePhrase: '1234 56' }), e => e.status === 400 && e.reason === 'voice-wake-phrase');
    assert.equal(mgr.config().wakePhrase, 'hey switcher', 'the old phrase stays');
  } finally {
    await mgr.stop();
  }
  // No letters to spell: dropped by the settings check too.
  assert.equal(voiceLib.sanitizeConfig({ wakePhrase: '42 42' }, voiceLib.defaultConfig('win32')).wakePhrase, 'hey switcher');
  assert.equal(voiceLib.sanitizeConfig({ wakePhrase: 'hey 42' }, voiceLib.defaultConfig('win32')).wakePhrase, 'hey switcher');
  assert.equal(voiceLib.sanitizeConfig({ wakePhrase: 'Hey Atlas' }, voiceLib.defaultConfig('win32')).wakePhrase, 'hey atlas');
});

test('voice manager: a worker that never gets ready is killed, and the next call starts a fresh one', async () => {
  const dataDir = tmp('ss-voice-ready-');
  seedInstall(dataDir);
  const { mgr, spawns } = robustVoice(dataDir, { runAsNode: { FAKE_VOICE_MODE: 'noready' }, timing: { readyMs: 300, backoffMs: 100 } });
  try {
    await assert.rejects(mgr.transcribe(PCM), /did not start in time/);
    const [pid1] = spawns();
    await waitFor(() => !alive(pid1), 3000, 'the slow worker to be killed');
    assert.equal(mgr.status().worker.running, false);
    await sleep(150);
    await assert.rejects(mgr.transcribe(PCM), /did not start in time/);
    assert.equal(spawns().length, 2, 'a new worker was started, not the old rejected promise');
  } finally {
    await mgr.stop();
  }
});

test('voice manager: a call that never answers restarts the worker so later calls work', async () => {
  const dataDir = tmp('ss-voice-stuck-');
  seedInstall(dataDir);
  const { mgr, spawns } = robustVoice(dataDir, { timing: { callMs: 400, backoffMs: 50 } });
  try {
    const a = await mgr.transcribe(PCM);
    const [pid1] = spawns();
    await assert.rejects(mgr.transcribe(PCM, { sampleRate: 8000 }), /timed out/);
    await waitFor(() => !alive(pid1), 3000, 'the stuck worker to be killed');
    await sleep(80);
    const b = await mgr.transcribe(PCM);
    assert.notEqual(b.text, a.text, 'answered by a new worker');
    assert.equal(spawns().length, 2);
  } finally {
    await mgr.stop();
  }
});

test('voice manager: a worker that keeps crashing is not respawned on every chunk', async () => {
  const dataDir = tmp('ss-voice-crash-');
  seedInstall(dataDir);
  const { mgr, spawns } = robustVoice(dataDir, { runAsNode: { FAKE_VOICE_MODE: 'crash' }, timing: { backoffMs: 200, crashLimit: 3, crashCooldownMs: 60000 } });
  try {
    await assert.rejects(mgr.transcribe(PCM), /stopped/);
    await assert.rejects(mgr.transcribe(PCM), e => e.status === 409 && e.reason === 'voice-engine-restarting');
    assert.equal(spawns().length, 1, 'no respawn straight after a crash');
    await sleep(250);
    await assert.rejects(mgr.transcribe(PCM), /stopped/);
    await sleep(250);
    await assert.rejects(mgr.transcribe(PCM), /stopped/);
    assert.equal(spawns().length, 3);
    await sleep(250);
    await assert.rejects(mgr.transcribe(PCM), e => e.status === 409 && e.reason === 'voice-engine-crashing' && /keeps stopping/i.test(e.message));
    assert.equal(spawns().length, 3, 'fails fast after repeated crashes');
    const w = mgr.status().worker;
    assert.equal(w.crashes, 3);
    assert.ok(w.retryAt > Date.now());
    // A settings change lets it try again straight away.
    mgr.setConfig({ threads: 2 });
    await assert.rejects(mgr.transcribe(PCM), /stopped/);
    assert.equal(spawns().length, 4);
  } finally {
    await mgr.stop();
  }
});

test('voice manager: writing to a worker that closed its input does not crash the server', async () => {
  const dataDir = tmp('ss-voice-epipe-');
  seedInstall(dataDir);
  const { mgr } = robustVoice(dataDir, { runAsNode: { FAKE_VOICE_MODE: 'closestdin' }, timing: { callMs: 400, backoffMs: 10 } });
  const crashes = [];
  const onErr = e => crashes.push(e);
  process.on('uncaughtException', onErr);
  try {
    for (let i = 0; i < 3; i++) {
      await mgr.transcribe(PCM).catch(() => {});
      await sleep(60);
    }
    await sleep(200);
    assert.deepEqual(crashes.map(e => e.message), []);
  } finally {
    process.off('uncaughtException', onErr);
    await mgr.stop();
  }
});

test('voice manager: stop waits until the worker has really exited', async () => {
  const dataDir = tmp('ss-voice-stop-');
  seedInstall(dataDir);
  const { mgr, spawns } = robustVoice(dataDir, { runAsNode: { FAKE_VOICE_MODE: 'stubborn' }, timing: { stopMs: 200 } });
  await mgr.transcribe(PCM);
  const [pid] = spawns();
  await mgr.stop();
  assert.equal(alive(pid), false, 'the worker is gone when stop() returns');
  assert.equal(mgr.status().worker.running, false);
});

test('voice manager: wake keeps the worker, lets the speech model go after idle, and the whole worker goes once nothing listens', async () => {
  const dataDir = tmp('ss-voice-idle-');
  seedInstall(dataDir);
  const { mgr, unloads } = robustVoice(dataDir, { timing: { wakeRecentMs: 250 } });
  try {
    mgr.setConfig({ enabled: true, wakeEnabled: true, idleUnloadMin: 0.005 }); // 300 ms
    await mgr.transcribe(PCM);
    assert.equal(mgr.status().worker.loaded.stt, true);
    const end = Date.now() + 1200;
    while (Date.now() < end) { await mgr.streamChunk(CHUNK, { mode: 'wake' }); await sleep(40); }
    let st = mgr.status();
    assert.equal(st.worker.running, true, 'wake keeps the worker running');
    assert.equal(st.worker.loaded.stt, false, 'the idle speech model is let go');
    assert.equal(st.worker.loaded.kws, true);
    assert.ok(unloads().some(u => u.includes('stt') && !u.includes('kws')), JSON.stringify(unloads()));
    // Wake stops sending (muted, quiet hours, window closed): the whole worker goes after idle.
    await waitFor(() => !mgr.status().worker.running, 3000, 'the idle worker to stop');
    st = mgr.status();
    assert.deepEqual(st.worker.loaded, { stt: false, vad: false, kws: false, tts: false });
  } finally {
    await mgr.stop();
  }
});

test('voice manager: worker calls wait while a download is replacing the engine, and the sample rate is kept in range', async () => {
  const dataDir = tmp('ss-voice-dlbusy-');
  seedInstall(dataDir, ['runtime', 'stt', 'vad', 'kws']);
  const slowFetch = async (_url, { signal }) => ({
    ok: true,
    status: 200,
    headers: { get: () => '1000' },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from('part'));
        signal.addEventListener('abort', () => controller.error(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
      },
    }),
  });
  const { mgr } = robustVoice(dataDir, { fetchImpl: slowFetch, extractImpl: async () => {} });
  try {
    mgr.setConfig({ enabled: true, wakeEnabled: true });
    const dl = mgr.downloadModels(['tts']);
    assert.equal(mgr.status().download.active, true, 'busy from the first moment');
    await sleep(40);
    await assert.rejects(mgr.transcribe(PCM), e => e.status === 409 && e.reason === 'voice-downloading');
    await assert.rejects(mgr.streamChunk(CHUNK, { mode: 'wake' }), e => e.status === 409 && e.reason === 'voice-downloading');
    await assert.rejects(mgr.downloadModels(['stt']), e => e.status === 409);
    mgr.cancelDownload();
    await assert.rejects(dl, /cancel/i);
    assert.equal(mgr.status().download.active, false);
    assert.match((await mgr.transcribe(PCM)).text, /^pid /);

    await mgr.streamChunk(CHUNK, { mode: 'wake', sampleRate: 1 });
    await mgr.streamChunk(CHUNK, { mode: 'wake', sampleRate: 900000 });
    assert.deepEqual(linesOf(path.join(dataDir, 'rates.log')).map(Number), [8000, 48000]);
  } finally {
    await mgr.stop();
  }
});

test('voice-models: downloads skip what is installed, swap a new copy in safely, and honour cancel while unpacking', async () => {
  const vm = require('../lib/voice-models');
  const dataDir = tmp('ss-vm-swap-');
  const root = seedInstall(dataDir, ['runtime', 'stt'], '2.0.3'); // an old engine (stale) and a speech model
  const runtimeVer = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'runtime/node_modules/sherpa-onnx-node/package.json'), 'utf8')).version; } catch { return null; } };
  const fetched = [];
  const fetchImpl = async url => {
    fetched.push(url);
    return { ok: true, status: 200, headers: { get: () => '4' }, body: Readable.from([Buffer.from('data')]) };
  };
  let onExtract = () => {};
  const extractImpl = async (_arc, destDir, spec) => {
    await onExtract(spec);
    if (spec.id === 'runtime-core') {
      put(destDir, 'package.json', JSON.stringify({ version: vm.SHERPA_VERSION, main: 'sherpa-onnx.js' }));
      put(destDir, 'sherpa-onnx.js', '');
    } else if (spec.id === 'runtime-addon') {
      put(destDir, 'package.json', JSON.stringify({ version: vm.SHERPA_VERSION }));
      put(destDir, 'sherpa-onnx.node', '');
    } else if (spec.id === 'tts') {
      for (const f of ['model.onnx', 'voices.bin', 'tokens.txt', 'espeak-ng-data/phontab']) put(destDir, `kokoro/${f}`, f);
    } else if (spec.id === 'kws') {
      for (const f of ['encoder-1.onnx', 'decoder-1.onnx', 'joiner-1.onnx', 'tokens.txt']) put(destDir, `k/${f}`, f);
    }
  };
  const dl = vm.createDownloader({ dataDir, ...WIN, fetchImpl, extractImpl });
  const leftovers = () => fs.readdirSync(root).filter(f => f.startsWith('.'));

  // Moving the new engine in fails (Windows holds the folder): the old one is put back.
  const realRename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (path.resolve(to) === path.join(root, 'runtime') && /\.tmp-/.test(from)) throw Object.assign(new Error('busy'), { code: 'EIO' });
    return realRename(from, to);
  };
  try {
    await assert.rejects(dl.download(['runtime']), /busy/);
  } finally {
    fs.renameSync = realRename;
  }
  assert.equal(runtimeVer(), '2.0.3', 'the old engine was rolled back');
  assert.deepEqual(leftovers(), []);

  // Replacing it for real works and leaves nothing behind.
  fetched.length = 0;
  await dl.download(['runtime', 'stt', 'vad']);
  assert.equal(runtimeVer(), vm.SHERPA_VERSION);
  assert.equal(fetched.some(u => /parakeet/.test(u)), false, 'the installed speech model is not downloaded again');
  assert.equal(fetched.some(u => /silero/.test(u)), true);
  assert.deepEqual(leftovers(), []);

  // Cancel pressed while unpacking: nothing is installed and it says cancelled.
  onExtract = spec => { if (spec.id === 'tts') dl.cancel(); };
  await assert.rejects(dl.download(['tts']), /cancel/i);
  assert.equal(vm.inspectInstall(dataDir, WIN).items.tts.installed, false);
  assert.equal(fs.existsSync(path.join(root, 'tts')), false);
  assert.equal(dl.state().phase, 'cancelled');
  assert.deepEqual(leftovers(), []);
  onExtract = () => {};

  // Cancel pressed while Windows still holds the folder being replaced: it stays as it was, and it says cancelled.
  put(root, 'tts/partial.txt', 'x');
  let held = false;
  fs.renameSync = (from, to) => {
    if (path.resolve(from) === path.join(root, 'tts') && !held) { held = true; dl.cancel(); throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }
    return realRename(from, to);
  };
  try {
    await assert.rejects(dl.download(['tts']), /cancel/i);
  } finally {
    fs.renameSync = realRename;
  }
  assert.deepEqual(fs.readdirSync(path.join(root, 'tts')), ['partial.txt']);
  assert.equal(dl.state().phase, 'cancelled');
  assert.deepEqual(leftovers(), []);
  fs.rmSync(path.join(root, 'tts'), { recursive: true, force: true });

  // "Download wake word" sends runtime + vad + kws: only the wake model is fetched now.
  fetched.length = 0;
  await dl.download(['runtime', 'vad', 'kws']);
  assert.deepEqual(fetched.map(u => /kws-models/.test(u)), [true]);
  assert.equal(vm.inspectInstall(dataDir, WIN).items.kws.installed, true);

  // Everything already there: nothing fetched, and it still reports complete.
  fetched.length = 0;
  await dl.download(['runtime', 'stt', 'vad', 'kws']);
  assert.deepEqual(fetched, []);
  assert.equal(dl.state().phase, 'complete');
  assert.equal(dl.state().active, false);
});

test('voice-models: removing a model waits for Windows to let go of a file instead of leaving half a folder', { skip: process.platform !== 'win32' }, async () => {
  const vm = require('../lib/voice-models');
  const dataDir = tmp('ss-vm-lock-');
  const root = seedInstall(dataDir, ['stt']);
  const held = path.join(root, 'stt', 'p', 'encoder.int8.onnx');
  // Another process holds the file open without delete sharing, as a loaded model or DLL would, for ~1 s.
  const ps = spawn('powershell.exe', ['-NoProfile', '-Command', `$s=[IO.File]::Open('${held}','Open','Read','Read'); Write-Output ok; Start-Sleep -Milliseconds 1000; $s.Close()`], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  await new Promise(r => ps.stdout.once('data', r));
  const removed = await vm.removeBundles(dataDir, ['stt']);
  assert.deepEqual(removed, ['stt']);
  assert.equal(fs.existsSync(path.join(root, 'stt')), false);
  assert.deepEqual(fs.readdirSync(root).filter(f => f.startsWith('.')), []);
  await new Promise(r => (ps.exitCode !== null ? r() : ps.on('exit', r)));
});

// 16 kHz Int16 audio from [seconds, loudness] parts; loudness 0 is quiet (see fixtures/fake-sherpa.js for the words).
function pcmOf(parts) {
  const n = parts.reduce((a, [s]) => a + Math.round(s * 16000), 0);
  const buf = Buffer.alloc(n * 2);
  let at = 0;
  for (const [s, amp] of parts) {
    for (let i = 0; i < Math.round(s * 16000); i++, at++) buf.writeInt16LE(Math.round((i % 2 ? -amp : amp) * 32767), at * 2);
  }
  return buf;
}

test('voice worker: speech detection takes a large piece a window at a time, so first words and every phrase in it are kept', async () => {
  const dataDir = tmp('ss-voice-vadwin-');
  const root = seedInstall(dataDir);
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'fake-sherpa.js'), path.join(root, 'runtime', 'node_modules', 'sherpa-onnx-node', 'sherpa-onnx.js'));
  const mgr = require('../lib/voice').createVoice({ dataDir, ...WIN });
  try {
    // The wake word's handover: the phrase and the pause after it arrive in one request.
    await mgr.resetStream();
    let r = await mgr.streamChunk(pcmOf([[0.3, 0], [0.4, 0.25], [0.1, 0], [0.4, 0.45], [1.2, 0]]), { mode: 'vad' });
    assert.equal(r.ended, true, JSON.stringify(r));
    assert.equal(r.text, 'hey switcher');
    // Two phrases with a pause between them in one backlog: both, in order.
    await mgr.resetStream();
    r = await mgr.streamChunk(pcmOf([[0.2, 0], [0.4, 0.45], [1.0, 0], [0.4, 0.65], [1.0, 0]]), { mode: 'vad' });
    assert.equal(r.ended, true, JSON.stringify(r));
    assert.equal(r.text, 'switcher home');
    // A backlog can contain both a finished phrase and the start of the next one.
    await mgr.resetStream();
    r = await mgr.streamChunk(pcmOf([[0.4, 0.45], [1.0, 0], [0.4, 0.65]]), { mode: 'vad' });
    assert.ok(r.ended && r.speech, JSON.stringify(r));
    r = await mgr.streamChunk(pcmOf([[1.0, 0]]), { mode: 'vad' });
    assert.equal(r.text, 'home', 'the rest of the split window is kept for the next chunk');
    assert.ok(r.ended && !r.speech, JSON.stringify(r));
    // Small pieces, as the page sends while listening, still end on the pause with the whole phrase.
    await mgr.resetStream();
    const all = pcmOf([[0.3, 0], [0.4, 0.65], [1.2, 0]]);
    let ended = null;
    for (let i = 0; i < all.length && !ended; i += 4096) {
      const x = await mgr.streamChunk(all.subarray(i, i + 4096), { mode: 'vad' });
      if (x.ended) ended = x;
    }
    assert.equal(ended && ended.text, 'home');
  } finally {
    await mgr.stop();
  }
});

test('voice worker: the wake word hears the phrase again after a wake and after a reset (a new stream, not kws.reset)', async () => {
  const dataDir = tmp('ss-voice-kwsnew-');
  const root = seedInstall(dataDir);
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'fake-sherpa.js'), path.join(root, 'runtime', 'node_modules', 'sherpa-onnx-node', 'sherpa-onnx.js'));
  const mgr = require('../lib/voice').createVoice({ dataDir, ...WIN, compileKeywords: () => '▁HEY :1.50 #0.30 @HEY_SWITCHER' });
  const loud = pcmOf([[0.1, 0.45]]), quiet = pcmOf([[0.3, 0]]);
  try {
    mgr.setConfig({ enabled: true, wakeEnabled: true });
    await mgr.resetStream();
    assert.equal((await mgr.streamChunk(loud, { mode: 'wake' })).wake, 'HEY_SWITCHER');
    assert.equal((await mgr.streamChunk(quiet, { mode: 'wake' })).wake, null);
    assert.equal((await mgr.streamChunk(loud, { mode: 'wake' })).wake, 'HEY_SWITCHER', 'heard again after a wake');
    await mgr.resetStream();
    assert.equal((await mgr.streamChunk(loud, { mode: 'wake' })).wake, 'HEY_SWITCHER', 'heard again after a reset');
  } finally {
    await mgr.stop();
  }
});

test('voice manager: a quick call waiting behind a long one is not taken for a stuck worker', async () => {
  const dataDir = tmp('ss-voice-queue-');
  seedInstall(dataDir);
  const { mgr, spawns } = robustVoice(dataDir, { timing: { callScale: 0.02 } }); // transcription 1.2 s, reset 100 ms
  try {
    await mgr.transcribe(PCM);
    const slow = mgr.transcribe(PCM, { sampleRate: 11025 }); // the worker spends 400 ms on this one
    await sleep(20);
    const [a] = await Promise.all([slow, mgr.resetStream()]);
    assert.match(a.text, /^pid /);
    assert.equal(spawns().length, 1, 'the worker was not restarted');
  } finally {
    await mgr.stop();
  }
});

test('voice-digest & voice-router: spoken briefings and creative deck/grid commands parse cleanly', () => {
  const digest = require('../ui/voice-digest');
  const router = require('../ui/voice-router');

  const quiet = digest.formatBriefing({ awaiting: [], working: [] });
  assert.equal(quiet.headline, 'All quiet');
  assert.match(quiet.spoken, /All quiet/i);

  const awayOnly = digest.formatBriefing({ awaiting: [], working: [], away: { replies: 3 } });
  assert.match(awayOnly.spoken, /3 replies finished/i);

  const busy = digest.formatBriefing({
    awaiting: [
      { title: 'Hydroponics valve', provider: 'claude', phase: 'waiting', pending: [{ toolName: 'Bash' }] },
      { title: 'Tavern brawl', provider: 'gemini', phase: 'idle', lastText: '```lua\nfoo()\n```\nThree beats ready.' },
    ],
    working: [
      { title: 'Build fix', provider: 'codex', phase: 'busy' },
    ],
  });
  assert.match(busy.headline, /1 need your OK/i);
  assert.match(busy.headline, /1 working/i);
  assert.match(busy.spoken, /One chat needs your OK: Hydroponics valve/i);
  assert.match(busy.spoken, /Gemini/i);
  assert.match(busy.spoken, /Three beats ready/i);
  assert.match(busy.spoken, /Codex/i);
  assert.equal(busy.lines.length, 3);

  assert.equal(router.parse('catch me up').type, 'briefing');
  assert.equal(router.parse('give me a morning brief').type, 'briefing');
  assert.equal(router.parse('how are my agents doing').type, 'briefing');
  assert.equal(router.parse('open triage').type, 'triage');
  assert.equal(router.parse('open mission control').type, 'mission');
  assert.equal(router.parse('show live grid').type, 'mission');
  assert.deepEqual(router.parse('skip', { inTriage: true }), { type: 'triage-act', action: 'next' });
  assert.deepEqual(router.parse('mark as read', { inTriage: true }), { type: 'triage-act', action: 'seen' });
});
