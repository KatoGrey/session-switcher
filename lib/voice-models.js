'use strict';
// Local voice model & runtime catalog, atomic downloader, extractor, and disk inspector.
// Keeps zero binaries or weights in git: everything downloads on demand into DATA_DIR/voice/.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

// 1.13.x, not 2.x: sherpa-onnx 2.x drops Kokoro's espeak-ng data and wants a lexicon,
// which kokoro-en-v0_19 does not ship, so talk-back fails there. Checked for real on 1.13.8.
const SHERPA_VERSION = '1.13.8';
const NPM_BASE = 'https://registry.npmjs.org';
const GH_ASR = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const GH_KWS = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models';
const GH_TTS = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models';

const ADDON_MAP = {
  'win32-x64': 'sherpa-onnx-win-x64',
  'win32-arm64': 'sherpa-onnx-win-arm64',
  'darwin-arm64': 'sherpa-onnx-darwin-arm64',
  'darwin-x64': 'sherpa-onnx-darwin-x64',
  'linux-x64': 'sherpa-onnx-linux-x64',
  'linux-arm64': 'sherpa-onnx-linux-arm64',
};

const BUNDLE_IDS = ['runtime', 'stt', 'vad', 'kws', 'tts'];

const CATALOG = [
  {
    id: 'runtime',
    label: 'Speech engine',
    detail: 'Local ONNX runtime (runs on CPU so your GPU VRAM stays free).',
    sizeMB: 22,
    required: true,
    coreUrl: `${NPM_BASE}/sherpa-onnx-node/-/sherpa-onnx-node-${SHERPA_VERSION}.tgz`,
  },
  {
    id: 'stt',
    label: 'English speech recognition',
    modelName: 'NVIDIA Parakeet TDT 0.6B v2 (int8)',
    detail: 'Fast, high-accuracy local English dictation and commands.',
    sizeMB: 460,
    required: true,
    url: `${GH_ASR}/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2`,
    archiveExt: '.tar.bz2',
  },
  {
    id: 'vad',
    label: 'Voice activity detection',
    modelName: 'Silero VAD',
    detail: 'Detects when you start and finish speaking automatically.',
    sizeMB: 1,
    required: false,
    url: `${GH_ASR}/silero_vad.onnx`,
    singleFile: 'silero_vad.onnx',
  },
  {
    id: 'kws',
    label: 'Wake word detection',
    modelName: 'Zipformer GigaSpeech 3.3M',
    detail: 'Always-on local wake phrase (“Hey Switcher” or your own).',
    sizeMB: 17,
    required: false,
    url: `${GH_KWS}/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2`,
    archiveExt: '.tar.bz2',
  },
  {
    id: 'tts',
    label: 'Local talk-back voice',
    modelName: 'Kokoro English v0.19',
    detail: '11 natural English voices for optional spoken confirmations and summaries.',
    sizeMB: 305,
    required: false,
    url: `${GH_TTS}/kokoro-en-v0_19.tar.bz2`,
    archiveExt: '.tar.bz2',
  },
];

const catalogById = id => CATALOG.find(x => x.id === id) || null;

function platformAddon(platform = process.platform, arch = process.arch) {
  const pkg = ADDON_MAP[`${platform}-${arch}`];
  if (!pkg) return null;
  return { pkg, url: `${NPM_BASE}/${pkg}/-/${pkg}-${SHERPA_VERSION}.tgz` };
}

const voiceRoot = dataDir => path.join(dataDir, 'voice');

function walkFiles(dir, maxDepth = 4, withSize = false) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const step = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        out.push({ path: full, name: e.name, isDir: true, size: 0 });
        if (depth < maxDepth) step(full, depth + 1);
      } else if (e.isFile()) {
        let size = 0;
        if (withSize) try { size = fs.statSync(full).size; } catch { /* gone */ }
        out.push({ path: full, name: e.name, isDir: false, size });
      }
    }
  };
  step(dir, 0);
  return out;
}

function pickOnnx(files, prefix) {
  const reInt8 = new RegExp(`^${prefix}.*\\.int8\\.onnx$`, 'i');
  const reAny = new RegExp(`^${prefix}.*\\.onnx$`, 'i');
  return (files.find(f => !f.isDir && reInt8.test(f.name)) || files.find(f => !f.isDir && reAny.test(f.name)) || null)?.path || null;
}

// countBytes: false skips adding up folder sizes (Kokoro's espeak-ng-data alone is hundreds of files), for
// the checks made on every audio chunk; only the Setup page's status needs the sizes.
function inspectInstall(dataDir, { platform = process.platform, arch = process.arch, countBytes = true } = {}) {
  const dirBytes = dir => (countBytes ? walkFiles(dir, 6, true).reduce((n, f) => n + (f.size || 0), 0) : 0);
  const root = voiceRoot(dataDir);
  const addon = platformAddon(platform, arch);

  // Runtime: sherpa-onnx-node + matching platform native addon.
  const rtDir = path.join(root, 'runtime');
  // The package's own entry (its package.json "main": sherpa-onnx.js in sherpa-onnx-node 2.x), not a guessed index.js.
  const coreDir = path.join(rtDir, 'node_modules', 'sherpa-onnx-node');
  let coreMain = 'sherpa-onnx.js';
  let coreVersion = null;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(coreDir, 'package.json'), 'utf8'));
    coreMain = pkg.main || coreMain;
    coreVersion = pkg.version || null;
  } catch { /* no package.json */ }
  let coreEntry = path.join(coreDir, coreMain);
  if (!fs.existsSync(coreEntry) && fs.existsSync(path.join(coreDir, 'index.js'))) coreEntry = path.join(coreDir, 'index.js');
  const addonDir = addon ? path.join(rtDir, 'node_modules', addon.pkg) : null;
  const addonFiles = addonDir ? walkFiles(addonDir, 2) : [];
  const hasAddon = !!(addonDir && addonFiles.some(f => !f.isDir && /\.node$/i.test(f.name)));
  let addonVersion = null;
  try { addonVersion = JSON.parse(fs.readFileSync(path.join(addonDir, 'package.json'), 'utf8')).version || null; } catch { /* no package.json */ }
  // An engine from another version (an older download) counts as missing, so Download replaces it.
  const stale = [coreVersion, addonVersion].some(v => v && v !== SHERPA_VERSION);
  const runtimeOk = fs.existsSync(coreEntry) && hasAddon && !stale;

  // STT (Parakeet TDT transducer).
  const sttDir = path.join(root, 'stt');
  const sttFiles = walkFiles(sttDir, 3);
  const sttPaths = {
    encoder: pickOnnx(sttFiles, 'encoder'),
    decoder: pickOnnx(sttFiles, 'decoder'),
    joiner: pickOnnx(sttFiles, 'joiner'),
    tokens: (sttFiles.find(f => !f.isDir && /^tokens\.txt$/i.test(f.name)) || null)?.path || null,
  };
  const sttOk = !!(sttPaths.encoder && sttPaths.decoder && sttPaths.joiner && sttPaths.tokens);

  // VAD (Silero VAD).
  const vadDir = path.join(root, 'vad');
  const vadFiles = walkFiles(vadDir, 2);
  const vadModel = (vadFiles.find(f => !f.isDir && /silero.*vad.*\.onnx$/i.test(f.name)) || vadFiles.find(f => !f.isDir && /\.onnx$/i.test(f.name)) || null)?.path || null;
  const vadOk = !!vadModel;

  // KWS (Zipformer GigaSpeech).
  const kwsDir = path.join(root, 'kws');
  const kwsFiles = walkFiles(kwsDir, 3);
  const kwsPaths = {
    encoder: pickOnnx(kwsFiles, 'encoder'),
    decoder: pickOnnx(kwsFiles, 'decoder'),
    joiner: pickOnnx(kwsFiles, 'joiner'),
    tokens: (kwsFiles.find(f => !f.isDir && /^tokens\.txt$/i.test(f.name)) || null)?.path || null,
    keywordsDefault: (kwsFiles.find(f => !f.isDir && /^keywords\.txt$/i.test(f.name)) || null)?.path || null,
  };
  const kwsOk = !!(kwsPaths.encoder && kwsPaths.decoder && kwsPaths.joiner && kwsPaths.tokens);

  // TTS (Kokoro English v0.19).
  const ttsDir = path.join(root, 'tts');
  const ttsFiles = walkFiles(ttsDir, 3);
  const ttsPaths = {
    model: pickOnnx(ttsFiles, 'model'),
    voices: (ttsFiles.find(f => !f.isDir && /^voices\.bin$/i.test(f.name)) || null)?.path || null,
    tokens: (ttsFiles.find(f => !f.isDir && /^tokens\.txt$/i.test(f.name)) || null)?.path || null,
    dataDir: (ttsFiles.find(f => f.isDir && /^espeak-ng-data$/i.test(f.name)) || null)?.path || null,
  };
  const ttsOk = !!(ttsPaths.model && ttsPaths.voices && ttsPaths.tokens && ttsPaths.dataDir);

  const items = {
    runtime: { installed: runtimeOk, bytes: runtimeOk ? dirBytes(rtDir) : 0, supported: !!addon, ...(stale ? { stale: true } : {}) },
    stt: { installed: sttOk, bytes: sttOk ? dirBytes(sttDir) : 0 },
    vad: { installed: vadOk, bytes: vadOk ? dirBytes(vadDir) : 0 },
    kws: { installed: kwsOk, bytes: kwsOk ? dirBytes(kwsDir) : 0 },
    tts: { installed: ttsOk, bytes: ttsOk ? dirBytes(ttsDir) : 0 },
  };
  const totalBytes = Object.values(items).reduce((n, x) => n + x.bytes, 0);

  return {
    supported: !!addon,
    platform: `${platform}-${arch}`,
    items,
    totalBytes,
    canTranscribe: runtimeOk && sttOk,
    canVad: runtimeOk && vadOk,
    canWake: runtimeOk && kwsOk && vadOk && sttOk,
    canSpeak: runtimeOk && ttsOk,
    paths: {
      runtimeEntry: runtimeOk ? coreEntry : null,
      stt: sttOk ? sttPaths : null,
      vad: vadOk ? { model: vadModel } : null,
      kws: kwsOk ? kwsPaths : null,
      tts: ttsOk ? ttsPaths : null,
    },
  };
}

// Windows' own tar (bsdtar). A Git for Windows tar earlier on PATH reads "C:\..." as a remote host and fails.
function tarCommand(platform = process.platform, env = process.env) {
  if (platform !== 'win32') return 'tar';
  const own = path.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'tar.exe');
  return fs.existsSync(own) ? own : 'tar';
}

function defaultExtract(archivePath, destDir, spec) {
  fs.mkdirSync(destDir, { recursive: true });
  if (spec.singleFile) {
    fs.copyFileSync(archivePath, path.join(destDir, spec.singleFile));
    return Promise.resolve();
  }
  const args = spec.stripTop
    ? ['-xzf', archivePath, '--strip-components=1', '-C', destDir]
    : spec.archiveExt === '.tar.bz2'
      ? ['-xjf', archivePath, '-C', destDir]
      : ['-xzf', archivePath, '-C', destDir];
  return new Promise((resolve, reject) => {
    execFile(tarCommand(), args, { windowsHide: true, timeout: 10 * 60e3, maxBuffer: 4 * 1024 * 1024 }, (err, _out, errOut) => {
      if (err) return reject(new Error(`Could not unpack ${spec.label || spec.id}: ${String(errOut || err.message).trim().slice(0, 200)}`));
      return resolve();
    });
  });
}

// Windows keeps a file locked for a moment after the process that had it open (the voice worker, an
// antivirus scan) lets go, so removing and renaming try again for a couple of seconds.
const RM_RETRY = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const wait = ms => new Promise(r => setTimeout(r, ms));

function cleanRm(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* best effort */ }
}

async function cleanRmRetry(p) {
  try { await fs.promises.rm(p, RM_RETRY); } catch { /* best effort; swept next time */ }
}

const cancelledError = () => Object.assign(new Error('Download cancelled.'), { name: 'AbortError' });

// signal: a download's cancel, which stops the waiting too.
async function renameRetry(from, to, tries = 10, signal = null) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (err) {
      if (i >= tries - 1 || !LOCKED.has(err.code)) throw err;
      await wait(200);
      if (signal && signal.aborted) throw cancelledError();
    }
  }
}

// A folder set aside to be deleted (".del-…"), or an unfinished download (".tmp-…"), left by a run that
// was stopped or a file Windows wouldn't let go of. Only called when no download is running.
async function sweepLeftovers(root) {
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  for (const n of names) if (/^\.(del|tmp)-/.test(n)) await cleanRmRetry(path.join(root, n));
}

// Moves the model folder aside first (all or nothing: Windows refuses the move while a file in it is open),
// then deletes it, so a locked file never leaves half a model behind.
async function removeBundles(dataDir, ids) {
  const root = voiceRoot(dataDir);
  const removed = [];
  for (const id of ids || []) {
    if (!BUNDLE_IDS.includes(id)) continue;
    const target = path.join(root, id);
    if (!fs.existsSync(target)) continue;
    const aside = path.join(root, `.del-${id}-${crypto.randomBytes(4).toString('hex')}`);
    try {
      await renameRetry(target, aside);
    } catch (err) {
      throw Object.assign(new Error(`Couldn’t remove ${catalogById(id).label}: Windows is still using its files. Try again in a moment. (${err.code || err.message})`), { status: 409, reason: 'voice-files-busy' });
    }
    removed.push(id);
    await cleanRmRetry(aside);
  }
  await sweepLeftovers(root);
  return removed;
}

// Puts a freshly unpacked folder in place of the installed one: the old copy is moved aside, the new one
// moved in, and only then is the old one deleted. If moving the new one in fails, the old one goes back.
async function swapIn(newDir, finalDir, signal) {
  if (signal && signal.aborted) throw cancelledError();
  const aside = fs.existsSync(finalDir) ? path.join(path.dirname(finalDir), `.del-${path.basename(finalDir)}-${crypto.randomBytes(4).toString('hex')}`) : null;
  if (aside) await renameRetry(finalDir, aside, 10, signal);
  try {
    // Cancel counts until the new copy is in place (waiting on Windows to let go of the old one included).
    if (signal && signal.aborted) throw cancelledError();
    await renameRetry(newDir, finalDir, 10, signal);
  } catch (err) {
    if (aside) { try { await renameRetry(aside, finalDir); } catch { /* left as .del-…; a new download replaces it */ } }
    throw err;
  }
  if (aside) await cleanRmRetry(aside);
}

function createDownloader({ dataDir, platform = process.platform, arch = process.arch, fetchImpl = global.fetch, extractImpl = defaultExtract, log = () => {}, onProgress = () => {} }) {
  let controller = null;
  let current = { active: false, item: null, label: '', phase: '', pct: 0, bytes: 0, total: 0, queue: [], error: null };

  const emit = patch => {
    current = { ...current, ...patch };
    try { onProgress({ ...current }); } catch { /* listener error */ }
  };

  async function fetchToFile(url, destFile, itemMeta, signal) {
    const res = await fetchImpl(url, { signal, redirect: 'follow' });
    if (!res || !res.ok || !res.body) throw new Error(`Download failed (${res ? res.status : 'no response'}) for ${itemMeta.label}.`);
    const total = Number(res.headers && res.headers.get('content-length')) || 0;
    let bytes = 0, lastAt = 0;
    const src = typeof res.body.getReader === 'function' ? Readable.fromWeb(res.body) : res.body;
    const out = fs.createWriteStream(destFile);
    src.on('data', chunk => {
      bytes += chunk.length;
      const now = Date.now();
      if (now - lastAt >= 120 || (total && bytes >= total)) {
        lastAt = now;
        const pct = total > 0 ? Math.min(95, Math.round((bytes / total) * 95)) : 0;
        emit({ phase: 'downloading', bytes, total, pct });
      }
    });
    try {
      await pipeline(src, out, { signal });
    } catch (err) {
      cleanRm(destFile);
      throw err;
    }
    return { bytes, total: total || bytes };
  }

  async function installOne(id, signal) {
    const spec = catalogById(id);
    if (!spec) throw new Error(`Unknown voice component: ${id}`);
    const root = voiceRoot(dataDir);
    fs.mkdirSync(root, { recursive: true });
    const tag = `${id}-${crypto.randomBytes(4).toString('hex')}`;
    const stage = path.join(root, `.tmp-${tag}`);
    const finalDir = path.join(root, id);
    fs.mkdirSync(stage, { recursive: true });

    try {
      emit({ item: id, label: spec.label, phase: 'downloading', pct: 0, bytes: 0, total: 0, error: null });
      if (id === 'runtime') {
        const addon = platformAddon(platform, arch);
        if (!addon) throw new Error(`Local voice engine is not available for ${platform}-${arch} yet.`);
        const coreArc = path.join(stage, 'core.tgz');
        const addonArc = path.join(stage, 'addon.tgz');
        const outDir = path.join(stage, 'out');
        await fetchToFile(spec.coreUrl, coreArc, { label: 'Speech engine (JS)' }, signal);
        emit({ phase: 'extracting', pct: 45 });
        await extractImpl(coreArc, path.join(outDir, 'node_modules', 'sherpa-onnx-node'), { id: 'runtime-core', label: 'Speech engine', stripTop: true });
        await fetchToFile(addon.url, addonArc, { label: `Speech engine (${addon.pkg})` }, signal);
        emit({ phase: 'extracting', pct: 95 });
        await extractImpl(addonArc, path.join(outDir, 'node_modules', addon.pkg), { id: 'runtime-addon', label: addon.pkg, stripTop: true });
        await swapIn(outDir, finalDir, signal);
      } else {
        const arcName = spec.singleFile ? spec.singleFile : `archive${spec.archiveExt || '.tar.bz2'}`;
        const arcFile = path.join(stage, arcName);
        const outDir = path.join(stage, 'out');
        await fetchToFile(spec.url, arcFile, spec, signal);
        emit({ phase: 'extracting', pct: 96 });
        if (spec.singleFile) {
          fs.mkdirSync(outDir, { recursive: true });
          fs.renameSync(arcFile, path.join(outDir, spec.singleFile));
        } else {
          await extractImpl(arcFile, outDir, spec);
        }
        await swapIn(outDir, finalDir, signal);
      }
      emit({ phase: 'done', pct: 100 });
      log(`Voice: installed ${spec.label}.`);
    } catch (err) {
      if (signal.aborted || err.name === 'AbortError') {
        const e = new Error('Download cancelled.');
        e.cancelled = true;
        throw e;
      }
      throw err;
    } finally {
      await cleanRmRetry(stage);
    }
  }

  // What a download of `ids` would fetch: the engine first when it's missing or another version, and
  // nothing that is already installed (Download wake word sends runtime + vad + kws every time).
  function plan(ids) {
    const asked = [...new Set((ids || []).filter(id => BUNDLE_IDS.includes(id)))];
    if (!asked.length) throw Object.assign(new Error('Choose at least one voice component to download.'), { status: 400 });
    const cur = inspectInstall(dataDir, { platform, arch, countBytes: false });
    const wanted = asked.filter(id => id !== 'runtime' && !cur.items[id].installed);
    if (!cur.items.runtime.installed) wanted.unshift('runtime');
    return wanted;
  }

  async function download(ids) {
    if (current.active) throw Object.assign(new Error('A voice download is already in progress.'), { status: 409 });
    const wanted = plan(ids);
    if (!wanted.length) {
      emit({ active: false, item: null, phase: 'complete', pct: 100, queue: [], error: null });
      return inspectInstall(dataDir, { platform, arch });
    }
    controller = new AbortController();
    emit({ active: true, queue: wanted.slice(), item: wanted[0], phase: 'starting', pct: 0, bytes: 0, total: 0, error: null });
    try {
      await sweepLeftovers(voiceRoot(dataDir));
      for (let i = 0; i < wanted.length; i++) {
        emit({ queue: wanted.slice(i) });
        await installOne(wanted[i], controller.signal);
      }
      emit({ active: false, item: null, phase: 'complete', pct: 100, queue: [], error: null });
      return inspectInstall(dataDir, { platform, arch });
    } catch (err) {
      const msg = err.cancelled ? 'Download cancelled.' : err.message;
      emit({ active: false, item: null, phase: err.cancelled ? 'cancelled' : 'error', queue: [], error: err.cancelled ? null : msg });
      throw err;
    } finally {
      controller = null;
    }
  }

  function cancel() {
    if (controller) {
      controller.abort();
      return true;
    }
    return false;
  }

  return { download, plan, cancel, state: () => ({ ...current }) };
}

module.exports = {
  SHERPA_VERSION,
  BUNDLE_IDS,
  CATALOG,
  platformAddon,
  voiceRoot,
  inspectInstall,
  removeBundles,
  createDownloader,
};
