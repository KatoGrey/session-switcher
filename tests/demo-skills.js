// The Skills page's answers in the demo world (tests/demo.js): a made-up but realistic set of packs, your own skills
// and a plugin's, kept in memory so switching, Undo, Remove and Restore behave as they do against the real server
// (lib/skills.js and lib/skill-sources.js). Nothing here touches any real folder.
'use strict';

const WHO = ['claude', 'codex', 'gemini', 'cursor'];
const days = seed => Array.from({ length: 30 }, (_, i) => Math.max(0, Math.round(Math.sin((i + seed) / 3) * 2 + (i % 7 === seed % 7 ? 3 : 0))));
const sk = (name, pack, description, o = {}) => ({
  name, pack, description, origin: o.origin || 'pack', editable: o.origin === 'yours', path: `C:\\Users\\alex\\.agents\\skills\\${name}`,
  per: { claude: 'on', codex: 'on', gemini: 'on', cursor: 'on', ...(o.per || {}) }, mode: o.mode || 'auto',
  modeSupport: { claude: ['auto', 'manual', 'off'], codex: ['auto', 'manual', 'off'], gemini: ['auto', 'off'], cursor: ['auto', 'off'] },
  invoke: { claude: `/${name}`, codex: `$${name}`, gemini: `/${name}` }, tokens: { perChat: o.perChat || 60, listed: o.perChat || 60, whenRun: o.whenRun || 1800 },
  hasScripts: !!o.scripts, hooks: o.hooks || [], alwaysOn: !!o.alwaysOn, flags: o.flags || [], checked: true, claudeOverride: null,
  linkedFrom: Object.fromEntries(WHO.map(w => [w, (o.per || {})[w] === 'absent' ? null : { at: `C:\\Users\\alex\\.${w}\\skills\\${name}`, link: true, copy: false, where: w }])),
  used: (d => ({ count30: d.reduce((a, b) => a + b, 0), days: d, lastAt: d.some(Boolean) ? new Date(Date.now() - 3600e3).toISOString() : null }))(days(o.seed || 1)),
});

// A pack added in the app (lib/skills.js lists these as kind 'app', with where it came from under source).
const pack = (id, owner, repo, tag, commit, o = {}) => ({ id, name: repo, kind: 'app', publisher: owner, verified: !!o.verified, version: tag, source: { kind: 'github', owner, repo, tag, commit, url: `https://github.com/${owner}/${repo}` }, skills: [], installedAt: '2026-11-20T00:00:00.000Z', pinned: !!o.pinned });

function createSkillsDemo() {
  const packs = [
    pack('obra/superpowers', 'obra', 'superpowers', 'v4.3.0', '9f3c2a1', { verified: true }),
    pack('jimliu/baoyu-skills', 'JimLiu', 'baoyu-skills', 'v1.2.0', '3b7e910', { verified: true }),
    pack('blader/humanizer', 'blader', 'humanizer', 'v2.1.0', 'aa01c4f', { verified: true, pinned: true }),
    pack('heygen-com/hyperframes', 'heygen-com', 'hyperframes', 'v0.9.4', '51d2e0b', { verified: true }),
    { id: 'leonxlnx/taste-skill', name: 'taste-skill', kind: 'skills-cli', publisher: 'Leonxlnx', verified: false, version: null, source: { kind: 'github', owner: 'Leonxlnx', repo: 'taste-skill', url: 'https://github.com/Leonxlnx/taste-skill' }, skills: [], installedAt: null, updatedAt: null, pinned: false },
  ];
  let skills = [
    sk('test-driven-development', 'obra/superpowers', 'Write the test first, watch it fail, then make it pass.', { seed: 2, perChat: 70 }),
    sk('systematic-debugging', 'obra/superpowers', 'Find the cause of a bug before proposing a fix.', { seed: 4 }),
    sk('writing-plans', 'obra/superpowers', 'Turn a request into a step-by-step plan before touching code.', { mode: 'manual', seed: 5, per: { gemini: 'on', cursor: 'off' } }),
    sk('brainstorming', 'obra/superpowers', 'You MUST use this before any creative work.', { mode: 'off', alwaysOn: true, per: { claude: 'off', codex: 'off', gemini: 'off', cursor: 'off' }, flags: ['always-on'], seed: 0 }),
    sk('verification-before-completion', 'obra/superpowers', 'Run the checks and show the output before saying it works.', { seed: 3, per: { cursor: 'absent' } }),
    sk('baoyu-cover-image', 'jimliu/baoyu-skills', 'Cover images for articles in eleven palettes and seven styles.', { scripts: true, seed: 6, per: { gemini: 'absent', cursor: 'absent' } }),
    sk('baoyu-diagram', 'jimliu/baoyu-skills', 'Clean dark SVG diagrams: architecture, flows, timelines.', { seed: 1, per: { cursor: 'on' } }),
    sk('baoyu-infographic', 'jimliu/baoyu-skills', 'Infographics with 21 layouts and 22 visual styles.', { scripts: true, seed: 8, per: { gemini: 'absent', cursor: 'absent' } }),
    sk('humanizer', 'blader/humanizer', 'Rewrite AI-sounding text so it reads naturally.', { seed: 9, perChat: 80 }),
    sk('hyperframes', 'heygen-com/hyperframes', 'Make, edit and render videos from HTML.', { scripts: true, seed: 2, perChat: 140, whenRun: 4200, per: { gemini: 'absent' } }),
    sk('media-use', 'heygen-com/hyperframes', 'Get or make music, images, voiceover and footage for a video.', { scripts: true, seed: 7, per: { gemini: 'absent', cursor: 'absent' }, flags: ['scripts', 'missing-tool'] }),
    sk('design-taste-frontend', 'leonxlnx/taste-skill', 'Professional company websites without the generic look.', { seed: 3, perChat: 190, flags: ['long-description'] }),
    sk('kato-dashboard', null, 'Refresh the contribution report as a print-ready page and a PDF.', { origin: 'yours', seed: 4, per: { codex: 'off', gemini: 'off', cursor: 'off' } }),
    sk('world-feedback', null, 'Gather player feedback for a Voyage world into one sorted report.', { origin: 'yours', seed: 5, per: { gemini: 'off', cursor: 'off' } }),
    sk('slack-post', null, 'A short, human Slack post about a pull request.', { origin: 'plugin', seed: 6, per: { codex: 'absent', gemini: 'absent', cursor: 'absent' } }),
  ];
  let trash = [], undos = new Map(), seq = 0, brokenLink = true;
  const find = name => skills.find(s => s.name === name);
  const remember = (before) => { const id = `u${++seq}`; undos.set(id, before); return id; };
  const snapshot = () => JSON.parse(JSON.stringify({ skills, trash }));
  const restoreSnap = s => { skills = s.skills; trash = s.trash; };

  function list() {
    const on = skills.filter(s => s.mode !== 'off' && WHO.some(w => s.per[w] === 'on'));
    const link = `C:\\Users\\alex\\.cursor\\skills\\baoyu-diagram`;
    const health = [
      ...(brokenLink ? [{ id: 'broken-link:baoyu-diagram', kind: 'broken-link', level: 'warn', name: 'baoyu-diagram', title: 'A link to “baoyu-diagram” leads nowhere', detail: 'The link in Cursor’s skills folder points to a folder that’s gone. Removing the link fixes it.', path: link, fix: { action: 'remove-link', path: link } }] : []),
      { id: 'missing-tool:media-use', kind: 'missing-tool', level: 'warn', name: 'media-use', title: '“media-use” needs Bun', detail: 'It uses Bun, which isn’t installed on this computer.', tools: ['Bun'] },
      { id: 'long-description:design-taste-frontend', kind: 'long-description', level: 'info', name: 'design-taste-frontend', title: '“design-taste-frontend” has a long description', detail: 'It adds about 190 tokens to every chat.' },
    ];
    for (const p of packs) p.skills = skills.filter(s => s.pack === p.id).map(s => s.name);
    return {
      assistants: { claude: { installed: true, folder: 'C:\\Users\\alex\\.claude\\skills' }, codex: { installed: true, folder: 'C:\\Users\\alex\\.agents\\skills' }, gemini: { installed: true, folder: 'C:\\Users\\alex\\.gemini\\config\\skills' }, cursor: { installed: true, folder: 'C:\\Users\\alex\\.cursor\\skills' } },
      skills, packs: packs.filter(p => p.skills.length),
      summary: { on: on.length, total: skills.length, tokensPerChat: on.reduce((n, s) => n + s.tokens.perChat, 0), tokensByAssistant: Object.fromEntries(WHO.map(w => [w, skills.filter(s => s.per[w] === 'on' && s.mode !== 'off').reduce((n, s) => n + s.tokens.perChat, 0)])), usedThisWeek: 18, chatsThisWeek: 9, health: health.filter(h => h.level === 'warn').length, usage: { scanning: false, scannedAt: Date.now() }, checking: 0 },
      health, trash,
    };
  }
  function detail(name) {
    const s = find(name); if (!s) return null;
    return { ...s, files: ['SKILL.md', 'references/patterns.md', ...(s.hasScripts ? ['scripts/render.mjs', 'scripts/fetch.mjs'] : [])],
      skillMd: `---\nname: ${s.name}\ndescription: ${s.description}\n---\n\n# ${s.name}\n\nUse this skill when the task calls for it. It explains the steps, the checks to run and what to hand back.\n`,
      filesTruncated: false,
      safety: { findings: s.hasScripts ? [{ rule: 'network', level: 'warn', title: 'Contacts 2 websites on the internet', detail: 'api.example.com, cdn.example.com', file: 'scripts/fetch.mjs', line: 14 }, { rule: 'scripts', level: 'info', title: 'Comes with 2 scripts it can run', detail: 'scripts/render.mjs, scripts/fetch.mjs', file: 'scripts/render.mjs', line: null }] : [],
        scripts: s.hasScripts ? ['scripts/render.mjs', 'scripts/fetch.mjs'] : [], hosts: s.hasScripts ? ['api.example.com', 'cdn.example.com'] : [], hooks: [], alwaysOn: s.alwaysOn, needs: s.hasScripts ? ['FFmpeg', 'Bun'] : [], platforms: { windows: [], mac: [] }, telemetry: null, binaries: [], linksOut: [], description: s.description, descriptionChars: s.description.length, files: s.hasScripts ? 4 : 2, truncated: false },
      needs: s.hasScripts ? [{ tool: 'FFmpeg', found: true, path: 'C:/ffmpeg/bin/ffmpeg.exe', afterRestart: false, install: { win: 'winget install --id Gyan.FFmpeg -e', mac: 'brew install ffmpeg' } }, { tool: 'Bun', found: false, path: null, afterRestart: false, install: { win: 'winget install --id Oven-sh.Bun -e', mac: 'brew install oven-sh/bun/bun' } }] : [],
      usage: { days: s.used.days, total: s.used.count30, last: [{ sessionId: 's-bard', title: 'Balance pass on the bard’s songs', at: new Date(Date.now() - 3600e3).toISOString() }, { sessionId: 's-brawl', title: 'Tavern brawl encounter design', at: new Date(Date.now() - 86400e3).toISOString() }] } };
  }
  // Discovery, search, review, updates and diffs in the shapes lib/skill-sources.js answers with (picks from the real
  // bundled lib/skill-picks.json; results, audits and releases made up).
  const PICKS = require('../lib/skill-picks.json');
  const row = (owner, repo, o = {}) => ({ owner, repo, skill: o.skill || null, name: o.name || repo, description: o.description || '', installs: o.installs || 0, stars: o.stars || 0, updatedAt: o.updatedAt || '2026-11-20T00:00:00Z',
    license: o.license || 'MIT', fork: !!o.fork, createdAt: o.createdAt || '2025-06-01T00:00:00Z', verified: !!o.verified, lookalike: o.lookalike || null, source: o.source || 'both' });
  const POOL = [
    row('obra', 'superpowers', { description: 'Plan, test first, debug and review, for coding agents.', installs: 412000, stars: 31200, verified: true }),
    row('101-skills', 'superpowers', { description: 'Skills for everything.', installs: 1100000, stars: 41, fork: true, lookalike: { of: 'obra/superpowers' }, source: 'skills.sh' }),
    row('jimliu', 'baoyu-skills', { description: 'Covers, diagrams, infographics, slides and more.', installs: 98000, stars: 8900, verified: true }),
    row('heygen-com', 'hyperframes', { description: 'Videos made from HTML, with a registry of blocks.', installs: 54000, stars: 6100, verified: true }),
    row('blader', 'humanizer', { description: 'Text that reads like a person wrote it.', installs: 76000, stars: 5200, verified: true }),
    row('mvanhorn', 'last30days-skill', { name: 'last30days', description: 'Research what happened in the last thirty days.', installs: 21000, stars: 1900, verified: true }),
  ];
  const added = p => packs.some(k => k.id.toLowerCase() === `${p.owner}/${p.repo}`.toLowerCase());
  const discover = () => ({
    picks: PICKS.picks.map(p => ({ ...p, verified: true, stars: { superpowers: 31200, humanizer: 5200, hyperframes: 6100 }[p.id] || 2400, suggestCount: (p.suggest || []).length, action: p.template ? 'create-project' : 'add' })),
    kits: PICKS.kits, categories: PICKS.categories,
    popular: { items: POOL.slice(0, 5), at: Date.now() }, rising: { items: POOL.slice(2, 6), at: Date.now() }, mostInstalled: { items: [...POOL].sort((a, b) => b.installs - a.installs).slice(0, 5), at: Date.now() },
  });
  const auditOf = level => level === 'check'
    ? { ath: { risk: 'safe' }, socket: { risk: 'critical', alerts: 0, score: 36 }, snyk: { risk: 'medium' }, plain: { ath: 'ATH found nothing to worry about.', socket: 'Socket rates it critical but lists no specific alerts.', snyk: 'Snyk calls it medium.', level: 'check', summary: 'The scanners disagree, and no scanner found a specific serious problem. Not a red flag.' } }
    : { ath: { risk: 'safe' }, socket: { risk: 'low', alerts: 0 }, snyk: { risk: 'low' }, plain: { ath: 'Safe.', socket: 'Low risk.', snyk: 'Low risk.', level: 'ok', summary: 'All three scanners rate it safe or low risk.' } };
  function review(body) {
    const src = String(body.url || `${body.owner}/${body.repo}`).replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '').toLowerCase();
    const pick = PICKS.picks.find(p => `${p.owner}/${p.repo}`.toLowerCase() === src) || PICKS.picks[0];
    const source = `${pick.owner}/${pick.repo}`;
    if (pick.template) return { reviewId: 'rv-template', source, tag: 'v1.4.0', commit: 'e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4', publishedAt: '2026-11-10T00:00:00Z', noRelease: false, template: true, action: 'create-project', pick: { id: pick.id, name: pick.name }, verified: true, lookalike: null, skills: [], audit: { level: 'ok', summary: '' }, needs: [], tokens: { always: 0, whenRun: 0 }, notes: ['A project template: it works as a whole project, not as skills.'], skipped: [] };
    const leave = new Map((pick.leaveOut || []).map(x => [x.name, x.why]));
    const names = [...(pick.suggest || []).slice(0, 6), ...(pick.leaveOut || []).map(x => x.name)];
    const skills = (names.length ? names : [pick.repo]).map((n, i) => ({ name: n, path: `skills/${n}`, description: `What ${n} does, in one plain line.`, ticked: !leave.has(n), reason: leave.get(n) || null,
      alwaysOn: /must|always|every/i.test(leave.get(n) || ''), hooks: /hook/i.test(leave.get(n) || ''), hasScripts: i === 1, scripts: i === 1 ? ['scripts/run.mjs'] : [], manualOnly: false, files: ['SKILL.md'], fileCount: 1,
      tokens: { always: 40 + i * 5, whenRun: 900 }, hosts: i === 1 ? ['api.example.com'] : [], safety: null, lookalike: null, audit: auditOf(pick.id === 'hyperframes' && i === 1 ? 'check' : 'ok') }));
    return { reviewId: `rv-${pick.id}`, source, tag: (pick.tested && pick.tested.tag) || 'v1.0.0', commit: '9f3c2a1b2c3d4e5f60718293a4b5c6d7e8f90a1b', publishedAt: '2026-11-20T00:00:00Z', noRelease: false, changelog: 'Fixes and a new skill.',
      template: false, action: 'add', pick: { id: pick.id, name: pick.name, assistants: null, telemetry: null }, verified: true, lookalike: null, repoInfo: { stars: 31200, license: 'MIT', fork: false, createdAt: '2025-03-01T00:00:00Z', updatedAt: '2026-11-20T00:00:00Z', archived: false },
      focus: null, skills, audit: { level: skills.some(s => s.audit.plain.level === 'check') ? 'check' : 'ok', summary: skills.some(s => s.audit.plain.level === 'check') ? 'One skill has disagreeing scanner ratings; none found a specific serious problem.' : 'All three scanners rate these safe or low risk.' },
      safetyChecked: true, needs: [{ tool: 'ffmpeg', label: 'FFmpeg', found: true, skills: [names[0]], install: { win: 'winget install --id Gyan.FFmpeg -e', mac: 'brew install ffmpeg' } }],
      tokens: { always: skills.filter(s => s.ticked).reduce((n, s) => n + s.tokens.always, 0), whenRun: 4000 }, packHooks: skills.some(s => s.hooks), notes: skills.some(s => s.hooks) ? ['Plugin hooks aren’t installed: only the skills are.'] : [], skipped: [] };
  }
  const updates = () => ({ packs: [
    { id: 'heygen-com/hyperframes', from: { tag: 'v0.9.4', commit: '51d2e0b' }, to: { tag: 'v1.0.0', commit: '7c1d9ee' }, publishedAt: new Date(Date.now() - 2 * 86400e3).toISOString(), changelog: 'Captions, and a faster renderer.', reviewId: 'rv-hf-up',
      changedSkills: [{ name: 'hyperframes', files: ['SKILL.md'] }, { name: 'media-use', files: ['scripts/fetch.mjs'] }], newSkills: [], goneSkills: [], newScripts: ['skills/hyperframes/scripts/captions.mjs'], changedScripts: ['skills/media-use/scripts/fetch.mjs'], newHosts: ['api.heygen.com'], compared: true },
    { id: 'blader/humanizer', pinned: true }, { id: 'obra/superpowers', upToDate: true },
  ] });
  const diff = () => ({ files: [{ skill: 'hyperframes', path: 'skills/hyperframes/SKILL.md', kind: 'skill', status: 'changed', added: 3, removed: 1, diff: '@@ -12,4 +12,6 @@\n ## Rendering\n-Render with the default preset.\n+Render with the default preset, or pass --captions\n+to burn in captions from a transcript.\n+\n ## Output' }, { skill: 'hyperframes', path: 'skills/hyperframes/scripts/captions.mjs', kind: 'script', status: 'added', added: 42, removed: 0, diff: '+// Burns captions into a rendered video.\n+import { spawn } from \'node:child_process\';' }] });

  function handle(p, q, body) {
    if (p === '/api/skills') return { body: list() };
    if (p === '/api/skills/detail') { const d = detail(q.get('name')); return d ? { body: d } : { status: 404, body: { error: 'No such skill.' } }; }
    if (p === '/api/skills/discover') return { body: discover() };
    if (p === '/api/skills/search') { const s = String(q.get('q') || '').toLowerCase(); return { body: { q: s, results: POOL.filter(x => !s || `${x.owner} ${x.repo} ${x.name} ${x.description}`.toLowerCase().includes(s)) } }; }
    if (p === '/api/skills/diff') return { body: diff() };
    if (p === '/api/skills/review') return { body: review(body) };
    if (p === '/api/skills/updates') return { body: updates() };
    if (p === '/api/skills/toggle') { const s = find(body.name); if (!s) return { status: 404, body: { error: 'No such skill.' } }; const undo = remember(snapshot()); s.per[body.assistant] = body.on ? 'on' : 'off'; return { body: { undo, skill: s } }; }
    if (p === '/api/skills/mode') { const s = find(body.name); if (!s) return { status: 404, body: { error: 'No such skill.' } }; const undo = remember(snapshot()); s.mode = body.mode; return { body: { undo, skill: s } }; }
    if (p === '/api/skills/undo') { const before = undos.get(body.id); if (!before) return { status: 404, body: { error: 'That change can’t be undone any more.' } }; restoreSnap(before); undos.delete(body.id); return { body: { undone: true, name: null } }; }
    if (p === '/api/skills/remove') { const s = find(body.name); if (!s) return { status: 404, body: { error: 'No such skill.' } }; const undo = remember(snapshot()); const trashId = `t${++seq}`; trash.push({ id: trashId, name: s.name, removedAt: Date.now(), expiresAt: Date.now() + 30 * 864e5, from: s.path, skill: s }); skills = skills.filter(x => x !== s); return { body: { trashId, undo } }; }
    if (p === '/api/skills/restore') { const t = trash.find(x => x.id === body.id); if (!t) return { status: 404, body: { error: 'It isn’t in the Trash any more.' } }; skills.push(t.skill); trash = trash.filter(x => x !== t); return { body: { restored: t.name, undo: remember(snapshot()) } }; }
    if (p === '/api/skills/trash/empty') { const emptied = trash.length; trash = []; return { body: { emptied } }; }
    if (p === '/api/skills/fix') {
      if (body.action === 'remove-link') { brokenLink = false; return { body: { fixed: true, undo: null } }; }
      if (body.action === 'mode') { const s = find(body.name); if (s) { const undo = remember(snapshot()); s.mode = body.mode; return { body: { fixed: true, undo } }; } }
      return { body: { fixed: false, undo: null } };
    }
    if (p === '/api/skills/pin') { const k = packs.find(x => x.id === body.id); if (!k || k.kind !== 'app') return { status: 404, body: { error: 'Only packs added in this app can be pinned.' } }; k.pinned = body.pinned === true; return { body: { id: k.id, pinned: k.pinned } }; }
    if (p === '/api/skills/reveal') return find(body.name) ? { body: { ok: true } } : { status: 404, body: { error: 'That skill isn’t installed.' } };
    if (p === '/api/skills/install') { const undo = remember(snapshot()); const names = body.skills || []; for (const n of names) if (!find(n)) skills.push(sk(n, body.source && body.source.repo ? `${body.source.owner}/${body.source.repo}`.toLowerCase() : null, `What ${n} does, in one plain line.`, { seed: 2 })); return { body: { installed: names, undo } }; }
    return null;
  }
  return { handle };
}
module.exports = { createSkillsDemo };
