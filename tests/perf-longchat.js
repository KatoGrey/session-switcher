// Measuring tool (not a test): the 'long chat speed' rounds at 100, 400 and 800 replies, then a reply streaming into the
// 800-reply chat, and the conversation map following it. PROFILE=0 skips the CPU profile; TRACE_STREAM=1 / PROFILE_STREAM=1
// trace or profile the streaming.   SS_TEST_V6=1 node tests/perf-longchat.js
//   SS_TEST_V6=1 node tests/perf-longchat.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const APP = path.join(__dirname, '..');
const RUN_TMP = path.join(os.tmpdir(), `ss-lc-${process.pid}`);
fs.mkdirSync(RUN_TMP, { recursive: true });
Object.assign(process.env, { TEMP: RUN_TMP, TMP: RUN_TMP });
const { launch, sleep } = require('./browser');
const demo = require('./demo');
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const ROUND = `
  window.__n = window.__n || 0; window.__seq = window.__seq || 100000;
  const pic = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  window.__round = () => {
    const i = window.__n++, at = new Date().toISOString();
    handle({ kind: 'user', text: 'Round ' + i + ': tweak the rally numbers and check \`art/hero.png\`', images: [], at, local: true, seq: ++window.__seq });
    handle({ kind: 'assistant', mid: 'bench' + i, at, model: 'claude-opus-5-5', seq: ++window.__seq, blocks: [
      { type: 'tool', id: 'bt' + i, name: 'Read', summary: 'shots/round' + i + '.png', detail: '{}', detailKind: 'json', result: { text: '', isError: false, images: [{ src: pic }] } },
      { type: 'tool', id: 'bu' + i, name: 'Edit', summary: 'scripts/bard/songs.lua', detail: { old: 'a', new: 'b' }, detailKind: 'diff', meta: { path: 'scripts/bard/songs.lua' }, result: { text: 'ok', isError: false, images: [] } },
      { type: 'text', text: 'Done with round ' + i + '. Changed **songs.lua**; see \`art/hero.png\`.\\n\\n- a next step\\n- another one' },
    ] });
    handle({ kind: 'changes', turn: 10000 + i, files: [{ path: 'scripts/bard/songs.lua', status: 'changed', add: 1, del: 1 }, { path: 'art/hero' + i + '.png', status: 'added', add: 0, del: 0 }], more: 0, since: at, seq: ++window.__seq });
    handle({ kind: 'result', ok: true, seq: ++window.__seq });
  };
  return 1`;
function traceSummary(events) {
  const ult = events.filter(e => e.name === 'UpdateLayoutTree' && e.ph === 'X');
  const buckets = new Map();
  for (const e of ult) { const n = (e.args && e.args.elementCount) || 0; const k = n < 10 ? '<10' : n < 100 ? '<100' : n < 1000 ? '<1000' : n < 5000 ? '<5000' : '5000+'; const v = buckets.get(k) || { n: 0, ms: 0 }; v.n++; v.ms += e.dur / 1000; buckets.set(k, v); }
  console.log('style recalcs by elements touched:', JSON.stringify([...buckets].map(([k, v]) => [k, v.n, Math.round(v.ms)])));
  // What invalidated style, by reason and node.
  const inv = new Map();
  for (const e of events) if (/StyleInvalidatorInvalidationTracking|ScheduleStyleInvalidationTracking|StyleRecalcInvalidationTracking/.test(e.name)) { const d = e.args && e.args.data || {}; const k = e.name.replace('InvalidationTracking', '') + ' ' + (d.reason || d.invalidationSet || '') + ' ' + (d.nodeName || '') + ' ' + (d.changedClass || d.changedId || d.changedAttribute || d.changedPseudo || '') + ' ' + (d.selectors ? JSON.stringify(d.selectors).slice(0, 80) : ''); inv.set(k, (inv.get(k) || 0) + 1); }
  console.log('invalidations:'); for (const [k, n] of [...inv].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log('  ' + String(n).padStart(5) + '  ' + k);
  const big = ult.filter(e => (e.args && e.args.elementCount) >= 1000).slice(0, 5);
  for (const e of big) console.log('big recalc', e.args.elementCount, Math.round(e.dur / 1000) + ' ms', JSON.stringify((e.args.beginData && e.args.beginData.stackTrace || []).slice(0, 3).map(f => f.functionName + ':' + f.lineNumber)));
}
function summarise(profile) {
  const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
  const dt = profile.timeDeltas; const counts = new Map();
  profile.samples.forEach((id, i) => counts.set(id, (counts.get(id) || 0) + (dt[i] || 0)));
  for (const [id, us] of counts) { const n = byId.get(id), cf = n.callFrame; const k = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + us); }
  // Inclusive time too: each sample counts for every frame on its stack.
  const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const incl = new Map();
  for (const [id, us] of counts) { const seen = new Set(); for (let x = id; x; x = parent.get(x)) { const cf = byId.get(x).callFrame; const k = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`; if (seen.has(k)) continue; seen.add(k); incl.set(k, (incl.get(k) || 0) + us); } }
  console.log('self (ms):'); for (const [k, us] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${(us / 1000).toFixed(1).padStart(7)}  ${k}`);
  console.log('inclusive (ms):'); for (const [k, us] of [...incl].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`  ${(us / 1000).toFixed(1).padStart(7)}  ${k}`);
}
(async () => {
  const port = await freePort();
  const home = path.join(RUN_TMP, 'home'), dataDir = path.join(RUN_TMP, 'data');
  for (const d of [home, dataDir]) fs.mkdirSync(d, { recursive: true });
  const server = spawn(process.execPath, ['server.js'], { cwd: APP, stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'R'), LOCALAPPDATA: path.join(home, 'L'), SWITCHER_PORT: String(port), SWITCHER_DATA_DIR: dataDir, SWITCHER_NO_BROWSER: '1', SWITCHER_DRY_RUN: '1', SWITCHER_EXIT_WITH_PARENT: String(process.pid) } });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base)).ok) break; } catch { await sleep(200); } }
  const b = await launch({});
  await demo.install(b, {});
  await b.nav(base, 1000); await b.settled(3000);
  await b.eval(`ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} }); return 1`); await sleep(2500);
  await b.eval(ROUND);
  const sizes = (process.env.SIZES || '100,400,800').split(',').map(Number);
  for (const size of sizes) {
    await b.eval(`while (window.__n < ${size}) window.__round(); const sc = document.getElementById('cScroll'); sc.scrollTop = sc.scrollHeight; await new Promise(r => setTimeout(r, 2600)); return 1`);
    const prof = size === sizes[sizes.length - 1] && process.env.PROFILE !== '0';
    if (prof) { await b.send('Profiler.enable'); await b.send('Profiler.setSamplingInterval', { interval: 100 }); await b.send('Profiler.start'); }
    const r = await b.eval(`const times = [];
      for (let k = 0; k < (${prof} ? 15 : 7); k++) { const t0 = performance.now(); window.__round(); await new Promise(r => requestAnimationFrame(() => r())); times.push(performance.now() - t0); await new Promise(r => setTimeout(r, 50)); }
      times.sort((a, b) => a - b); return { ms: Math.round(times[times.length >> 1] * 10) / 10, all: times.map(t => Math.round(t)), nodes: document.querySelectorAll('#cFeed *').length }`);
    console.log(size, JSON.stringify(r));
    if (prof) {
      const { profile } = (await b.send('Profiler.stop')).result;
      summarise(profile);
    }
  }
  // Streaming: a reply coming in at 40 deltas a second for 6 s, the chat working (ribbon, aura, dots).
  await b.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await b.send('Performance.getMetrics')).result.metrics.map(m => [m.name, m.value]));
  const diff = (a, z) => ({ task: Math.round((z.TaskDuration - a.TaskDuration) * 1000), script: Math.round((z.ScriptDuration - a.ScriptDuration) * 1000), layout: Math.round((z.LayoutDuration - a.LayoutDuration) * 1000), style: Math.round((z.RecalcStyleDuration - a.RecalcStyleDuration) * 1000), layouts: z.LayoutCount - a.LayoutCount, styles: z.RecalcStyleCount - a.RecalcStyleCount });
  await b.eval(`handle({ kind: 'state', state: 'busy', seq: ++window.__seq }); return 1`); await sleep(1500);
  let m0 = await metrics(); await sleep(6000);
  console.log('busy, nothing arriving, 6 s:', JSON.stringify(diff(m0, await metrics())));
  m0 = await metrics();
  const trace = []; let traceDone = null;
  if (process.env.TRACE_STREAM) { b.on(m => { if (m.method === 'Tracing.dataCollected') trace.push(...m.params.value); if (m.method === 'Tracing.tracingComplete' && traceDone) traceDone(); }); await b.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking', transferMode: 'ReportEvents' }); }
  if (process.env.PROFILE_STREAM) { await b.send('Profiler.enable'); await b.send('Profiler.setSamplingInterval', { interval: 100 }); await b.send('Profiler.start'); }
  const fr = await b.eval(`const mid = 'stream1'; handle({ kind: 'stream_start', mid, seq: ++window.__seq });
    const frames = []; let last = performance.now(), go = true;
    const loop = () => { const now = performance.now(); frames.push(now - last); last = now; if (go) requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    const words = 'The bard’s rally now caps at three stacks, and the lullaby no longer refreshes its own timer. '.split(' ');
    for (let i = 0; i < 240; i++) { handle({ kind: 'delta', mid, text: words[i % words.length] + (i % 37 === 36 ? '\\n\\n' : ' '), seq: ++window.__seq }); await new Promise(r => setTimeout(r, 25)); }
    go = false; frames.sort((a, b) => a - b);
    return { frames: frames.length, medianFrame: Math.round(frames[frames.length >> 1] * 10) / 10, p95: Math.round(frames[Math.floor(frames.length * .95)] * 10) / 10, worst: Math.round(frames[frames.length - 1]) }`);
  console.log('streaming 6 s:', JSON.stringify({ ...fr, ...diff(m0, await metrics()) }));
  if (process.env.TRACE_STREAM) { const done = new Promise(r => { traceDone = r; }); await b.send('Tracing.end'); await done; traceSummary(trace); }
  if (process.env.PROFILE_STREAM) summarise((await b.send('Profiler.stop')).result.profile);
  // The conversation map redrawn while a reply grows (as mapSoon does every 1.2 s while it streams).
  const dm = await b.eval(`const mid = 'stream1', times = [];
    for (let i = 0; i < 12; i++) {
      for (let k = 0; k < 20; k++) handle({ kind: 'delta', mid, text: 'more words ' + (k % 7 === 6 ? '\\n\\n' : ''), seq: ++window.__seq });
      flushLive(); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
      const t0 = performance.now(); drawMap(); void document.getElementById('cMap').offsetHeight; times.push(performance.now() - t0);
      await new Promise(r => setTimeout(r, 60));
    }
    times.sort((a, b) => a - b); return { median: Math.round(times[6] * 10) / 10, min: Math.round(times[0] * 10) / 10, marks: ChatMap.marks.length }`);
  console.log('map redraw as a reply grows:', JSON.stringify(dm));
  b.close(); server.kill(); setTimeout(() => process.exit(0), 1000);
})();
