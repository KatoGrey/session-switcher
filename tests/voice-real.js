'use strict';
// Voice with the real engine, end to end, by hand (not part of `npm test`: it needs the ~800 MB of models).
// A real copy of the app (its own data folder and home) with the models linked in from a voice folder, a real
// browser page, and a virtual microphone that plays spoken clips in real time, the way a mic would: it keeps
// running between the page's opens and closes, so a gap while the page restarts its capture loses words as it
// would for a person. Clips are spoken by the app's own talk-back voices (Kokoro) and, on Windows, by SAPI.
//
// Usage: node tests/voice-real.js [voiceFolder] [scenario names...]
//   voiceFolder: one with stt/, vad/, kws/ and tts/ in it. Default: the installed app's (Session Switcher/voice).
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, execFileSync } = require('child_process');
const { launch, sleep } = require('./browser');
const models = require('../lib/voice-models');

const APP = path.join(__dirname, '..');
const argv = process.argv.slice(2);
const defaultVoiceDir = process.platform === 'win32'
  ? path.join(process.env.APPDATA || '', 'Session Switcher', 'voice')
  : path.join(os.homedir(), 'Library', 'Application Support', 'Session Switcher', 'voice');
const voiceDir = argv[0] && fs.existsSync(argv[0]) ? argv.shift() : defaultVoiceDir;
const only = argv;

const results = [];
const report = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`  ${ok ? '✔' : '✖'} ${name}${detail ? `  (${detail})` : ''}`); };

// ---------- the copy of the app ----------

// Hard links where it can (same drive, nothing copied, and removing one never touches the original), copies otherwise.
function linkTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) linkTree(a, b);
    else if (e.isFile()) { try { fs.linkSync(a, b); } catch { fs.copyFileSync(a, b); } }
  }
}

async function freePort() {
  return new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
}

async function startApp() {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const run = fs.mkdtempSync(path.join(tmp, 'ss-voice-real-'));
  const dataDir = path.join(run, 'data');
  const home = path.join(run, 'home');
  const voice = path.join(dataDir, 'voice');
  for (const id of ['stt', 'vad', 'kws', 'tts']) {
    if (!fs.existsSync(path.join(voiceDir, id))) throw new Error(`No ${id} model in ${voiceDir}: download Voice Essentials and talk-back in the app first.`);
    linkTree(path.join(voiceDir, id), path.join(voice, id));
  }
  const have = models.inspectInstall(path.dirname(voiceDir));
  if (have.items.runtime.installed) linkTree(path.join(voiceDir, 'runtime'), path.join(voice, 'runtime'));
  else {
    console.log(`  (downloading the speech engine ${models.SHERPA_VERSION} into the test copy)`);
    await models.createDownloader({ dataDir }).download(['runtime']);
  }
  const inst = models.inspectInstall(dataDir);
  if (!inst.canTranscribe || !inst.canWake || !inst.canSpeak) throw new Error(`The test copy's voice isn't complete: ${JSON.stringify(inst.items)}`);

  const homeEnv = process.platform === 'win32'
    ? { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2) }
    : { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') };
  for (const d of Object.values(homeEnv)) if (path.isAbsolute(d) && d.startsWith(home)) fs.mkdirSync(d, { recursive: true });
  const port = await freePort();
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SWITCHER_|CLAUDE_CONFIG_DIR$|CODEX_HOME$)/.test(k))), ...homeEnv, SWITCHER_PORT: String(port), SWITCHER_DATA_DIR: dataDir, SWITCHER_NO_BROWSER: '1', SWITCHER_DRY_RUN: '1', SWITCHER_EXIT_WITH_PARENT: String(process.pid) };
  const server = spawn(process.execPath, ['server.js'], { cwd: APP, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', d => { log += d; });
  server.stderr.on('data', d => { log += d; });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base)).ok) break; } catch { /* not yet */ } await sleep(200); }
  const token = fs.readFileSync(path.join(dataDir, 'app-token'), 'utf8').trim();
  const api = async (p, body, raw = false) => {
    const r = await fetch(base + p.replace(/^\//, ''), { method: body === undefined ? 'GET' : 'POST', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(`${p}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
  };
  return { base, api, run, server, log: () => log, stop: () => { try { server.kill(); } catch { /* gone */ } } };
}

// ---------- clips ----------

function readWav(buf) {
  let rate = 0, bits = 16, ch = 1, data = null;
  for (let i = 12; i < buf.length - 8;) {
    const id = buf.toString('ascii', i, i + 4), size = buf.readUInt32LE(i + 4);
    if (id === 'fmt ') { ch = buf.readUInt16LE(i + 10); rate = buf.readUInt32LE(i + 12); bits = buf.readUInt16LE(i + 22); }
    if (id === 'data') { data = buf.subarray(i + 8, Math.min(buf.length, i + 8 + size)); break; }
    i += 8 + size + (size % 2);
  }
  if (bits !== 16 || !data) throw new Error('expected 16-bit PCM');
  const n = Math.floor(data.length / 2 / ch), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = data.readInt16LE(i * 2 * ch) / 32768;
  return { rate, samples: out };
}

const RATE = 48000;
function toRate({ rate, samples }) {
  if (rate === RATE) return samples;
  const ratio = rate / RATE, n = Math.floor(samples.length / ratio), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = i * ratio, a = Math.floor(p), b = Math.min(samples.length - 1, a + 1); out[i] = samples[a] + (samples[b] - samples[a]) * (p - a); }
  return out;
}

// Parts: a Float32Array at 48 kHz, or a number of seconds of quiet. A soft noise floor runs under it all, like a room.
function compose(parts) {
  const pieces = parts.map(p => typeof p === 'number' ? new Float32Array(Math.round(p * RATE)) : p);
  const out = new Float32Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) { out.set(p, at); at += p.length; }
  let seed = 7;
  for (let i = 0; i < out.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; out[i] += ((seed / 0x7fffffff) - 0.5) * 0.004; }
  const buf = Buffer.alloc(44 + out.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + out.length * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(out.length * 2, 40);
  for (let i = 0; i < out.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(out[i] * 32767))), 44 + i * 2);
  return { wav: buf, seconds: out.length / RATE };
}

function makeSpeakers(app, run) {
  const cache = new Map();
  const kokoro = (voiceSid) => async text => {
    const k = `k${voiceSid}:${text}`;
    if (!cache.has(k)) cache.set(k, toRate(readWav(await app.api('/api/voice/speak', { text, voice: voiceSid }, true))));
    return cache.get(k);
  };
  const sapi = async text => {
    const k = `sapi:${text}`;
    if (cache.has(k)) return cache.get(k);
    const f = path.join(run, `sapi-${cache.size}.wav`);
    const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile($env:SS_WAV, $fmt); $s.Speak($env:SS_TEXT); $s.Dispose()`;
    execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { env: { ...process.env, SS_WAV: f, SS_TEXT: text }, windowsHide: true });
    cache.set(k, toRate(readWav(fs.readFileSync(f))));
    return cache.get(k);
  };
  const list = [{ name: 'Kokoro Sarah', say: kokoro(3) }, { name: 'Kokoro Adam', say: kokoro(6) }];
  if (process.platform === 'win32') list.push({ name: 'Windows voice', say: sapi });
  return list;
}

// ---------- the page ----------

// Runs before the page's own scripts: the virtual microphone, and a record of what Voice showed and asked for.
const PAGE_SETUP = `(() => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
  const mic = window.__mic = { ctx: null, dest: null, opens: 0, tracks: [] };
  const ready = () => { if (!mic.ctx) { mic.ctx = new AudioContext({ sampleRate: 48000 }); mic.dest = mic.ctx.createMediaStreamDestination(); } return mic.ctx.resume(); };
  window.__micPlay = async b64 => {
    await ready();
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const buf = await mic.ctx.decodeAudioData(bytes.buffer);
    const s = mic.ctx.createBufferSource(); s.buffer = buf; s.connect(mic.dest); s.start();
    return buf.duration;
  };
  window.__micLive = () => mic.tracks.filter(t => t.readyState === 'live').length;
  navigator.mediaDevices.getUserMedia = async () => {
    await ready();
    mic.opens++;
    await new Promise(r => setTimeout(r, 120)); // a real device takes a moment to open
    const s = mic.dest.stream.clone();
    mic.tracks.push(...s.getAudioTracks());
    return s;
  };
  window.__hud = [];
  window.__vf = [];
  const of = window.fetch;
  window.__wake = [];
  window.fetch = function (u, o) {
    const url = String(u);
    if (!url.includes('/api/voice/')) return of.apply(this, arguments);
    const rec = { url: url.replace(/^.*\\/api\\/voice\\//, ''), at: Math.round(performance.now()), bytes: o && o.body && o.body.byteLength || 0 };
    window.__vf.push(rec);
    if (rec.url.includes('mode=wake') && o && o.body) { (window.__wb = window.__wb || []).push({ at: rec.at, body: new Uint8Array(o.body) }); if (window.__wb.length > 400) window.__wb.shift(); }
    const p = of.apply(this, arguments);
    if (rec.url.includes('mode=wake')) p.then(r => r.clone().json()).then(j => { rec.ms = Math.round(performance.now()) - rec.at; if (j.wake) window.__wake.push(rec.at); }).catch(e => { rec.err = String(e); });
    if (rec.url.includes('mode=vad') || rec.url.startsWith('transcribe')) p.then(r => r.clone().json()).then(j => { if (j.ended || j.text) (window.__said = window.__said || []).push((j.ended ? 'ended: ' : '') + JSON.stringify(j.text || '')); }).catch(() => {});
    return p;
  };
  document.addEventListener('DOMContentLoaded', () => {
    const seen = () => { const t = document.getElementById('vcHudTitle'), s = document.getElementById('vcHudSub'); if (t) { const line = (t.textContent + ' | ' + (s ? s.textContent : '')).trim(); if (line !== ' |' && window.__hud[window.__hud.length - 1] !== line) window.__hud.push(line); } };
    new MutationObserver(seen).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
})();`;

async function openPage(app) {
  const b = await launch({ width: 1440, height: 900, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream'] });
  await b.send('Page.enable');
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_SETUP });
  await b.nav(app.base, 5000);
  for (let i = 0; i < 100; i++) { if (await b.eval(`return !!(window.VoiceUI && window.S && S.voice)`).catch(() => false)) break; await sleep(150); }
  return b;
}

const play = async (b, clip) => b.eval(`return await window.__micPlay(${JSON.stringify(clip.wav.toString('base64'))})`);
const until = async (b, expr, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await b.eval(`return !!(${expr})`).catch(() => false)) return true; await sleep(100); } return false; };
// With SS_VOICE_DUMP=<folder>, a missed wake saves what the page sent the wake word since `since` as a 16 kHz WAV.
async function dumpWake(b, name, since) {
  const dir = process.env.SS_VOICE_DUMP;
  if (!dir) return '';
  const b64 = await b.eval(`const parts = (window.__wb || []).filter(x => x.at >= ${since}).map(x => x.body); const n = parts.reduce((a, p) => a + p.length, 0), all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } let s = ''; for (let i = 0; i < all.length; i += 8192) s += String.fromCharCode.apply(null, all.subarray(i, i + 8192)); return btoa(s);`);
  const pcm = Buffer.from(b64, 'base64');
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16000, 24); head.writeUInt32LE(32000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${name.replace(/[^a-z0-9]+/gi, '-')}.wav`);
  fs.writeFileSync(f, Buffer.concat([head, pcm]));
  return ` | saved ${f}`;
}
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// What Voice wrote: Home's box when there is one, otherwise what its HUD said it heard ("Dictated | “…”" or "Heard | “…” — …").
const heard = b => b.eval(`const ta = document.getElementById('v6LText'); if (ta && ta.value) return ta.value; const l = [...window.__hud].reverse().find(x => /^(Dictated|Heard) [|] /.test(x)); return l ? (l.match(/“([^”]*)”/) || [])[1] || '' : '';`);
const clearBox = b => b.eval(`const ta = document.getElementById('v6LText'); if (ta) ta.value = ''; window.__hud.length = 0; return !!ta`);
const key = (b, type) => b.send('Input.dispatchKeyEvent', { type, modifiers: 1, key: '`', code: 'Backquote', windowsVirtualKeyCode: 192, nativeVirtualKeyCode: 192 });

// ---------- scenarios ----------

const DICTATION = [
  'Please summarize the latest changes in the readme file.',
  'Add a short note about the new voice settings to the release notes.',
];
const COMMANDS = [{ say: 'Open my work.', hud: /Opened work/ }, { say: 'Go home.', hud: /Opened hub/ }];

const scenarios = {
  async 'pause inside one task'(app, speakers) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, sendMode: 'instant', talkBack: 'off', chimes: false });
    for (const sp of speakers) {
      const clip = compose([0.4, await sp.say('Start a new chat to summarize the changes.'), 1.5, await sp.say('And list the open questions.'), 4]);
      const b = await openPage(app);
      try {
        // Intercept at the command boundary. Nothing in this test should actually launch a task.
        await b.eval(`window.routed = []; VoiceRouter.route = async text => { window.routed.push(text); return { handled: true }; };
          await VoiceUI.beginListening('toggle'); return 1`);
        const ready = await until(b, 'window.__micLive() > 0', 3000);
        await play(b, clip);
        await until(b, 'window.routed.length && !window.__micLive()', (clip.seconds + 8) * 1000);
        const got = await b.eval('return { calls: window.routed, off: !window.__micLive(), heard: window.__said }');
        report(`${sp.name}: one task across a thinking pause`, ready && got.off && got.calls.length === 1 && /changes.*questions/i.test(got.calls[0]), JSON.stringify(got));
      } finally { b.close(); }
    }
  },
  async 'manual finish after a long pause'(app, speakers) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, sendMode: 'instant', pauseSec: 0, talkBack: 'off', chimes: false });
    const b = await openPage(app);
    try {
      const sp = speakers[0];
      const clip = compose([0.4, await sp.say('Review the changes.'), 5, await sp.say('List the questions.'), 0.5]);
      await b.eval(`window.routed = []; VoiceRouter.route = async text => { window.routed.push(text); return { handled: true }; };
        await VoiceUI.beginListening('toggle'); return 1`);
      await play(b, clip);
      await sleep(clip.seconds * 1000);
      const waiting = await b.eval(`return window.__micLive() > 0 && !window.routed.length`);
      await b.eval(`await VoiceUI.finishListening(); return 1`);
      const got = await b.eval(`return { calls: window.routed, off: !window.__micLive() }`);
      report('Done keeps both halves after five quiet seconds', waiting && got.off && got.calls.length === 1 && /changes.*questions/i.test(got.calls[0]), JSON.stringify(got));
    } finally {
      b.close();
      await app.api('/api/voice/config', { pauseSec: 3 });
    }
  },

  async 'tap and talk: the words land in the box'(app, speakers) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, sendMode: 'draft', talkBack: 'off', chimes: true });
    for (const sp of speakers) for (const line of DICTATION) {
      const b = await openPage(app);
      try {
        await clearBox(b);
        await b.eval(`VoiceUI.toggleListening('toggle'); return 1`);
        await until(b, `window.__micLive() > 0`, 3000);
        const clip = compose([0.4, await sp.say(line), 2.5]);
        await play(b, clip);
        const done = await until(b, `(document.getElementById('v6LText') || {}).value || window.__hud.some(l => /^(Dictated|Heard) [|] /.test(l))`, (clip.seconds + 8) * 1000);
        const got = await heard(b);
        const micOff = await until(b, `window.__micLive() === 0`, 2000);
        report(`${sp.name}: "${line.slice(0, 40)}…" in the box, mic off after`, done && norm(got) === norm(line) && micOff, `got "${got}"${micOff ? '' : ', mic still on'}`);
      } finally { b.close(); }
    }
  },

  async 'push to talk: hold the key, talk, let go'(app, speakers) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, sendMode: 'draft', talkBack: 'off' });
    for (const sp of speakers) {
      const line = DICTATION[0];
      const b = await openPage(app);
      try {
        await clearBox(b);
        await key(b, 'rawKeyDown');
        await until(b, `window.__micLive() > 0`, 3000);
        const clip = compose([0.3, await sp.say(line), 0.6]);
        await play(b, clip);
        await sleep(clip.seconds * 1000);
        await key(b, 'keyUp');
        const done = await until(b, `(document.getElementById('v6LText') || {}).value || window.__hud.some(l => /^(Dictated|Heard) [|] /.test(l))`, 10000);
        const got = await heard(b);
        const micOff = await until(b, `window.__micLive() === 0`, 2000);
        report(`${sp.name}: push to talk gets every word, mic off after`, done && norm(got) === norm(line) && micOff, `got "${got}"${micOff ? '' : ', mic still on'}`);
      } finally { b.close(); }
    }
  },

  async 'a quick tap never leaves the mic on'(app) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, sendMode: 'draft' });
    const b = await openPage(app);
    try {
      for (let i = 0; i < 3; i++) {
        await key(b, 'rawKeyDown');
        await sleep(30);
        await key(b, 'keyUp');
        await sleep(1500);
      }
      const live = await b.eval(`return window.__micLive()`);
      const mode = await b.eval(`return VoiceUI.state().mode`);
      report('three quick taps of push to talk: mic off and Voice idle', live === 0 && mode === 'idle', `live tracks ${live}, mode ${mode}`);
    } finally { b.close(); }
  },

  async 'losing the window mid-hold stops listening'(app) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, sendMode: 'draft' });
    const b = await openPage(app);
    try {
      await key(b, 'rawKeyDown');
      await until(b, `window.__micLive() > 0`, 3000);
      await b.eval(`window.dispatchEvent(new Event('blur')); return 1`);
      await sleep(2500);
      const live = await b.eval(`return window.__micLive()`);
      report('the window losing focus while the key is held ends the capture', live === 0, `live tracks ${live}, mode ${await b.eval(`return VoiceUI.state().mode`)}`);
    } finally { b.close(); }
  },

  async 'Escape while listening turns the mic off'(app) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, sendMode: 'draft' });
    const b = await openPage(app);
    try {
      await b.eval(`VoiceUI.toggleListening('toggle'); return 1`);
      await until(b, `window.__micLive() > 0`, 3000);
      await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      const off = await until(b, `window.__micLive() === 0 && VoiceUI.state().mode === 'idle'`, 3000);
      report('Escape cancels: mic off, Voice idle', off);
    } finally { b.close(); }
  },

  async 'wake word, a pause, then a command'(app, speakers) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: true, muteWake: false, sendMode: 'draft', talkBack: 'off' });
    for (const sp of speakers) for (const cmd of COMMANDS) {
      const b = await openPage(app);
      try {
        const listening = await until(b, `VoiceUI.state().wakeRunning && window.__vf.filter(x => x.url.startsWith('chunk?rate=16000&mode=wake')).length > 3`, 15000);
        const clip = compose([0.5, await sp.say('Hey Switcher.'), 1.0, await sp.say(cmd.say), 3]);
        await play(b, clip);
        const playedAt = await b.eval(`return Math.round(performance.now())`);
        const ok = await until(b, `window.__hud.some(l => ${cmd.hud}.test(l))`, (clip.seconds + 6) * 1000);
        const hud = await b.eval(`return window.__hud.join(' / ')`);
        const wakeLog = ok ? '' : await b.eval(`const w = window.__vf.filter(x => x.url.includes('mode=wake') && x.at >= ${playedAt} - 3000); return ' | wake requests after play: ' + w.length + ', slow ' + w.filter(x => x.ms > 300).length + ', errors ' + w.filter(x => x.err).length + ', wakes ' + window.__wake.length + ', heard ' + (window.__said || []).join(' / ')`);
        const dump = !ok && !(await b.eval('return window.__wake.length')) ? await dumpWake(b, `pause ${sp.name} ${cmd.say}`, 0) : '';
        report(`${sp.name}: "Hey Switcher" … "${cmd.say}"`, listening && ok, listening ? (hud + wakeLog).slice(0, 600) + dump : 'wake listening never started');
      } finally { b.close(); }
    }
  },

  async 'wake word and command in one breath'(app, speakers) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: true, muteWake: false, sendMode: 'draft', talkBack: 'off' });
    for (const sp of speakers) for (const cmd of COMMANDS) {
      const b = await openPage(app);
      try {
        await until(b, `VoiceUI.state().wakeRunning && window.__vf.filter(x => x.url.startsWith('chunk?rate=16000&mode=wake')).length > 3`, 15000);
        const clip = compose([0.5, await sp.say(`Hey Switcher, ${cmd.say.toLowerCase()}`), 3]);
        const playedAt = await b.eval(`return Math.round(performance.now())`);
        await play(b, clip);
        const ok = await until(b, `window.__hud.some(l => ${cmd.hud}.test(l))`, (clip.seconds + 6) * 1000);
        const dump = !ok && !(await b.eval('return window.__wake.length')) ? await dumpWake(b, `breath ${sp.name} ${cmd.say}`, 0) : '';
        report(`${sp.name}: "Hey Switcher, ${cmd.say.toLowerCase()}"`, ok, (await b.eval(`return window.__hud.join(' / ') + ' | wakes ' + window.__wake.length + ', heard ' + (window.__said || []).join(' / ')`)).slice(0, 400) + dump);
      } finally { b.close(); }
    }
  },

  async 'ordinary talk never wakes it'(app, speakers) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: true, muteWake: false, sendMode: 'draft', talkBack: 'off' });
    const b = await openPage(app);
    try {
      await until(b, `VoiceUI.state().wakeRunning`, 15000);
      // The last two sound most like the phrase: the spotter itself fires on "switch it off" now and then, and the
      // check after it (what the speech model heard) has to let that go.
      const lines = ['The switch in the hallway is broken again.', 'Hey, can you check the stitches on this one?', 'She was sweeter than the witch in the story.', 'Which version did we ship last night?', 'Hey, switch it off for a second.', 'Hey there, switch her over to the other line.'];
      const parts = [0.5];
      for (const sp of speakers) for (const l of lines) parts.push(await sp.say(l), 0.6);
      const clip = compose(parts);
      await play(b, clip);
      await sleep(clip.seconds * 1000 + 1500);
      // (Not the HUD's resting title, "Listening…": only what a wake leads to.)
      const woke = await b.eval(`return window.__hud.filter(l => /auto-stop|for your command|Didn.t (catch|hear)/.test(l)).length`);
      const hits = await b.eval('return window.__wake.length');
      report(`${Math.round(clip.seconds)} s of ordinary talk: no false wake`, woke === 0, `${woke} wake${woke === 1 ? '' : 's'}; the spotter fired ${hits} time${hits === 1 ? '' : 's'}`);
    } finally { b.close(); }
  },

  async 'talk-back speaks'(app) {
    await app.api('/api/voice/config', { enabled: true, wakeEnabled: false, talkBack: 'confirm' });
    const b = await openPage(app);
    try {
      await b.eval(`window.__played = 0; const p = VoiceAudio.playWav; VoiceAudio.playWav = async buf => { window.__played = buf.byteLength; return p(buf); }; return 1`);
      const t0 = Date.now();
      await b.eval(`await VoiceUI.speak('Your chat finished replying.', { force: true }); return 1`);
      const bytes = await b.eval(`return window.__played`);
      report('talk-back makes and plays a clip', bytes > 10000, `${bytes} bytes, ${Date.now() - t0} ms`);
    } finally { b.close(); }
  },
};

(async () => {
  console.log(`Voice with the real engine, models from ${voiceDir}`);
  const app = await startApp();
  let code = 0;
  try {
    const speakers = makeSpeakers(app, app.run);
    for (const [name, fn] of Object.entries(scenarios)) {
      if (only.length && !only.some(o => name.includes(o))) continue;
      console.log(`— ${name}`);
      try { await fn(app, speakers); } catch (err) { report('finished without an error', false, err.stack.split('\n').slice(0, 3).join(' ')); }
    }
    const status = await app.api('/api/voice/status');
    console.log(`  (voice worker: ${JSON.stringify(status.worker)})`);
    const bad = results.filter(r => !r.ok).length;
    console.log(bad ? `\n${bad} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed.`);
    code = bad ? 1 : 0;
  } catch (err) {
    console.log('FAILED to run:', err.message);
    code = 2;
  } finally {
    app.stop();
    await sleep(800);
    try { fs.rmSync(app.run, { recursive: true, force: true }); } catch { /* a file still held; the temp folder cleans it later */ }
  }
  process.exit(code);
})();
