#!/usr/bin/env node
// Measures the page's own costs on a realistic list (65 projects, 336 chats, as a real PC has), against a
// throwaway copy of the app with the demo world in front of it. Not a test: numbers to compare before and
// after a change. Run it a few times; the machine's other work shows up in single runs.
//   node tests/perf-ui.js [scenario ...]      scenarios: boot sessions activity idle chat (default: all)
//   SS_TEST_V6=1 node tests/perf-ui.js         in the new design (the default users see)
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const APP = path.join(__dirname, '..');
const RUN_TMP = path.join(os.tmpdir(), `ss-perf-${process.pid}`);
fs.mkdirSync(RUN_TMP, { recursive: true });
Object.assign(process.env, { TEMP: RUN_TMP, TMP: RUN_TMP, TMPDIR: RUN_TMP });
const { launch, sleep } = require('./browser');
const demo = require('./demo');
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const want = process.argv.slice(2);
const on = name => !want.length || want.includes(name);

// A list the size of a real one: 65 projects, 336 chats (Claude, Codex, Gemini), about 260 KB of JSON.
function bigProjects() {
  const out = [], now = Date.now();
  let k = 0;
  for (let i = 0; i < 65; i++) {
    const cwd = `C:\\Projects\\Project ${i}`;
    const n = i < 10 ? 15 : i < 30 ? 6 : 2;
    const sessions = [];
    for (let j = 0; j < n && k < 336; j++, k++) {
      const prov = k % 8 < 4 ? null : k % 8 < 7 ? 'codex' : 'gemini';
      const id = `${(0x10000000 + k).toString(16)}-aaaa-4bbb-8ccc-${String(k).padStart(12, '0')}`;
      const title = `Chat ${k}: ${'tune the balance of the encounter tables and the loot '.slice(0, 20 + (k % 30))}`;
      const s = { id, cwd, autoTitle: title, firstPrompt: `${title} ${'and some more words about what to do '.repeat(4)}`, lastPrompt: `Next: ${'check the numbers again please '.repeat(3)}`, branch: 'main', entrypoint: 'cli', title, renamed: false, updated: now - k * 7 * 60000, active: false, sizeKB: 100 + k, lastOpened: { account: 'studio', accountName: 'Studio', at: now - k * 7 * 60000, mode: 'app' }, partner: null };
      if (prov) Object.assign(s, { provider: prov, model: prov === 'codex' ? 'gpt-6-astra' : 'gemini-3-pro', source: 'appServer', created: now - k * 9 * 60000, running: false });
      sessions.push(s);
    }
    if (sessions.length) out.push({ cwd, name: `Project ${i}`, exists: true, notes: 0, sessions, updated: Math.max(...sessions.map(s => s.updated)) });
  }
  return out;
}
const BIG = bigProjects();
const bigBody = () => ({ doneMarks: {}, projects: BIG, skipped: 0, root: 'C:\\Users\\alex\\.claude\\projects', running: {}, live: {} });

// A long chat: n replies, each a message, a reply with a tool step and text, and a result.
function longHistory(n) {
  const items = [];
  let seq = 0;
  const at = i => new Date(Date.now() - (n - i) * 60000).toISOString();
  for (let i = 0; i < n; i++) {
    items.push({ kind: 'user', text: `Round ${i}: tweak the rally numbers and check \`art/hero.png\``, images: [], at: at(i), seq: ++seq });
    items.push({ kind: 'assistant', mid: `m${i}`, at: at(i), model: 'claude-opus-5-5', seq: ++seq, blocks: [
      { type: 'tool', id: `t${i}`, name: 'Edit', summary: 'scripts/bard/songs.lua', detail: { old: 'a', new: 'b' }, detailKind: 'diff', meta: { path: 'scripts/bard/songs.lua' }, result: { text: 'ok', isError: false, images: [] } },
      { type: 'text', text: `Done with round ${i}. Changed **songs.lua**; see \`art/hero.png\`.\n\n- a next step\n- another one\n\n\`\`\`lua\nlocal rally = ${i}\nreturn rally\n\`\`\`` },
    ] });
    items.push({ kind: 'result', ok: true, seq: ++seq });
  }
  return items;
}

async function main() {
  const port = await freePort();
  const home = path.join(RUN_TMP, 'home'), dataDir = path.join(RUN_TMP, 'data');
  const homeEnv = { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') };
  for (const d of [...Object.values(homeEnv), dataDir]) fs.mkdirSync(d, { recursive: true });
  const server = spawn(process.execPath, ['server.js'], { cwd: APP, stdio: ['pipe', 'ignore', 'ignore'],
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SWITCHER_|CLAUDE_CONFIG_DIR$|CODEX_HOME$)/.test(k))), ...homeEnv, SWITCHER_PORT: String(port), SWITCHER_DATA_DIR: dataDir, SWITCHER_NO_BROWSER: '1', SWITCHER_DRY_RUN: '1', SWITCHER_EXIT_WITH_PARENT: String(process.pid) } });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base)).ok) break; } catch { await sleep(200); } }
  const results = {};
  const history = longHistory(Number(process.env.PERF_REPLIES) || 1500);
  const b = await launch({ width: 1440, height: 900 });
  try {
    await demo.install(b, { respond: async (p, q) => {
      if (p === '/api/sessions') return { body: bigBody() };
      if (p === '/api/chat/history' && q.get('id') === demo.ID['s-save']) return { body: { items: history, start: 0, cursor: null } };
      return null;
    } });
    await b.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await b.send('Performance.getMetrics')).result.metrics.map(m => [m.name, m.value]));
    const diff = (a, z) => ({ script: Math.round((z.ScriptDuration - a.ScriptDuration) * 1000), layout: Math.round((z.LayoutDuration - a.LayoutDuration) * 1000), style: Math.round((z.RecalcStyleDuration - a.RecalcStyleDuration) * 1000), task: Math.round((z.TaskDuration - a.TaskDuration) * 1000), layouts: z.LayoutCount - a.LayoutCount, styles: z.RecalcStyleCount - a.RecalcStyleCount });

    // Boot: from navigation to the hub's lists drawn.
    const t0 = Date.now();
    await b.send('Page.navigate', { url: base });
    let ready = false;
    for (let i = 0; i < 400 && !ready; i++) { await sleep(25); try { ready = await b.eval(`return !!(document.readyState === 'complete' && S.projects && S.projects.length >= 60 && document.querySelector('#nav .nav-i'))`); } catch { /* navigating */ } }
    results.boot = { msToHub: Date.now() - t0, nav: await b.eval(`const n = performance.getEntriesByType('navigation')[0]; return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }`) };
    await sleep(3000);
    results.boot.speedHub = await b.eval(`try { return JSON.parse(localStorage.getItem('speed')).hub.slice(-1)[0][1]; } catch { return null; }`);
    // Again, as every later start is: drawn from last time's list first, then brought up to date.
    const t1 = Date.now();
    await b.send('Page.reload', {});
    ready = false;
    for (let i = 0; i < 400 && !ready; i++) { await sleep(25); try { ready = await b.eval(`return !!(document.readyState === 'complete' && S.projects && S.projects.length >= 60 && document.querySelector('#nav .nav-i'))`); } catch { /* navigating */ } }
    results.boot.msToHubCached = Date.now() - t1;
    await sleep(3000);
    results.boot.speedHubCached = await b.eval(`try { return JSON.parse(localStorage.getItem('speed')).hub.slice(-1)[0][1]; } catch { return null; }`);
    results.boot.domNodes = await b.eval(`return document.getElementsByTagName('*').length`);

    if (on('sessions')) {
      // What a 'sessions' event does in a window on the hub: fetch the list, draw the side list and the hub.
      const run = async label => {
        const m0 = await metrics();
        const r = await b.eval(`const times = [];
          for (let i = 0; i < 8; i++) {
            const t0 = performance.now();
            await loadSessions(); renderNav();
            if (window.ChatUI && ChatUI.sessionsChanged) ChatUI.sessionsChanged();
            if (S.view === 'hub') { if (document.getElementById('recentList') || !S.projects.length) renderHubLists(); else renderHub(); renderLive(); } else renderPage();
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
            times.push(performance.now() - t0);
            await new Promise(r => setTimeout(r, 150));
          }
          times.sort((a, b) => a - b); return { median: Math.round(times[4] * 10) / 10, min: Math.round(times[0] * 10) / 10 }`);
        results[`sessions:${label}`] = { ...r, ...diff(m0, await metrics()) };
      };
      await run('hub');
      await b.eval(`ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} }); return 1`); await sleep(2500);
      await run('chat open');
      await b.eval(`ChatUI.close ? ChatUI.close() : history.back(); return 1`).catch(() => {}); await sleep(1500);
    }

    if (on('activity')) {
      // An 'activity' event: the open chats' states, about every 2 s while something works.
      const run = async label => {
        const m0 = await metrics();
        const prof = process.env.PROFILE === label;
        if (prof) { await b.send('Profiler.enable'); await b.send('Profiler.setSamplingInterval', { interval: 100 }); await b.send('Profiler.start'); }
        const r = await b.eval(`const list = (await api('/api/activity')).list; const times = [];
          for (let i = 0; i < 20; i++) {
            let l = list.map(x => ({ ...x, lastEventAt: Date.now(), steps: (x.steps || 0) + i, detail: 'step ' + i }));
            if (${!!process.env.REORDER} && i % 2) l = l.reverse().map(x => ({ ...x, phase: x.phase === 'idle' ? 'thinking' : x.phase === 'thinking' ? 'idle' : x.phase }));
            const t0 = performance.now();
            applyActivity(l); watchActivity(); renderLiveSoon();
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
            times.push(performance.now() - t0);
            await new Promise(r => setTimeout(r, 100));
          }
          times.sort((a, b) => a - b); return { median: Math.round(times[10] * 10) / 10, min: Math.round(times[0] * 10) / 10 }`);
        results['activity:' + label] = { ...r, ...diff(m0, await metrics()) };
        if (prof) require('./perf-longchat-summary')((await b.send('Profiler.stop')).result.profile);
      };
      await b.eval(`go('hub'); return 1`).catch(() => {}); await sleep(1500);
      await run('hub');
      await b.eval(`ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-bard'])} }); return 1`); await sleep(2500);
      await run('chat open');
      await b.eval(`ChatUI.close(); return 1`).catch(() => {}); await sleep(1500);
    }

    if (on('idle')) {
      // Sitting on the hub for 10 s with nothing changing: what the page spends anyway.
      await b.eval(`go('hub'); return 1`).catch(() => {}); await sleep(1500);
      let m0 = await metrics(); await sleep(10000);
      results['idle:hub 10s'] = diff(m0, await metrics());
      // Hidden (minimized): it should spend next to nothing.
      await b.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await b.eval(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); return 1`);
      m0 = await metrics(); await sleep(10000);
      results['idle:hidden 10s (JS view)'] = diff(m0, await metrics());
      await b.eval(`delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); return 1`);
    }

    if (on('chat')) {
      // A long chat (1500 replies): opening it, then scrolling up through it.
      const m0 = await metrics();
      const open = await b.eval(`const t0 = performance.now(); ChatUI.open({ sessionId: ${JSON.stringify(demo.ID['s-save'])} });
        for (let i = 0; i < 400; i++) { await new Promise(r => setTimeout(r, 10)); if (document.querySelectorAll('#cFeed .msg, #cFeed [data-mid]').length > 5) break; }
        await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
        return { ms: Math.round(performance.now() - t0), nodes: document.querySelectorAll('#cFeed *').length }`);
      results['chat:open 1500'] = { ...open, ...diff(m0, await metrics()) };
      await sleep(3000);
      results['chat:open 1500'].nodesAfter = await b.eval(`return document.querySelectorAll('#cFeed *').length`);
      const m1 = await metrics();
      const scroll = await b.eval(`const sc = document.getElementById('cScroll'); const frames = []; let last = performance.now();
        for (let i = 0; i < 60; i++) { sc.scrollTop = Math.max(0, sc.scrollTop - 400); await new Promise(r => requestAnimationFrame(r)); const now = performance.now(); frames.push(now - last); last = now; }
        frames.sort((a, b) => a - b); return { medianFrame: Math.round(frames[30] * 10) / 10, worstFrame: Math.round(frames[59] * 10) / 10 }`);
      results['chat:scroll up 60 frames'] = { ...scroll, ...diff(m1, await metrics()) };
      const m2 = await metrics(); await sleep(10000);
      results['idle:long chat open 10s'] = diff(m2, await metrics());
    }
    const errors = b.logs.filter(l => /^EXC /.test(l));
    if (errors.length) results.errors = errors.slice(0, 5);
  } finally {
    b.close(); server.kill();
  }
  console.log(`${process.env.SS_TEST_V6 ? 'new design' : 'classic look'}:`);
  for (const [k, v] of Object.entries(results)) console.log(`  ${k.padEnd(28)} ${JSON.stringify(v)}`);
  setTimeout(() => { try { fs.rmSync(RUN_TMP, { recursive: true, force: true }); } catch { /* locked */ } process.exit(0); }, 1500);
}
if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
module.exports = { bigProjects, longHistory };
