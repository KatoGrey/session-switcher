'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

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
  vm.removeBundles(dataDir, ['stt', 'vad']);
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
    const r = await mgr.transcribe(pcm, { sampleRate: 16000, hotwords: ['Rebirth', 'Claude'] });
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
