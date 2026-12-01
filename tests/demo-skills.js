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
  invoke: { claude: `/${name}`, codex: `$${name}`, gemini: `/${name}` }, tokens: { perChat: o.perChat || 60, whenRun: o.whenRun || 1800 },
  hasScripts: !!o.scripts, hooks: !!o.hooks, alwaysOn: !!o.alwaysOn, flags: o.flags || [], usage: { days: days(o.seed || 1), total: 0 },
});

function createSkillsDemo() {
  const packs = [
    { id: 'obra/superpowers', name: 'superpowers', owner: 'obra', verified: true, version: 'v4.3.0', commit: '9f3c2a1', pinned: false },
    { id: 'jimliu/baoyu-skills', name: 'baoyu-skills', owner: 'JimLiu', verified: true, version: 'v1.2.0', commit: '3b7e910', pinned: false },
    { id: 'blader/humanizer', name: 'humanizer', owner: 'blader', verified: true, version: 'v2.1.0', commit: 'aa01c4f', pinned: true },
    { id: 'heygen-com/hyperframes', name: 'hyperframes', owner: 'heygen-com', verified: true, version: 'v0.9.4', commit: '51d2e0b', pinned: false, update: 'v1.0.0' },
    { id: 'leonxlnx/taste-skill', name: 'taste-skill', owner: 'Leonxlnx', verified: false, version: 'v2.5.1', commit: 'c0ffee1', pinned: false },
  ];
  let skills = [
    sk('test-driven-development', 'obra/superpowers', 'Write the test first, watch it fail, then make it pass.', { seed: 2, perChat: 70 }),
    sk('systematic-debugging', 'obra/superpowers', 'Find the cause of a bug before proposing a fix.', { seed: 4 }),
    sk('writing-plans', 'obra/superpowers', 'Turn a request into a step-by-step plan before touching code.', { mode: 'manual', seed: 5, per: { gemini: 'on', cursor: 'off' } }),
    sk('brainstorming', 'obra/superpowers', 'You MUST use this before any creative work.', { mode: 'off', alwaysOn: true, per: { claude: 'off', codex: 'off', gemini: 'off', cursor: 'off' }, flags: ['alwaysOn'], seed: 0 }),
    sk('verification-before-completion', 'obra/superpowers', 'Run the checks and show the output before saying it works.', { seed: 3, per: { cursor: 'absent' } }),
    sk('baoyu-cover-image', 'jimliu/baoyu-skills', 'Cover images for articles in eleven palettes and seven styles.', { scripts: true, seed: 6, per: { gemini: 'absent', cursor: 'absent' } }),
    sk('baoyu-diagram', 'jimliu/baoyu-skills', 'Clean dark SVG diagrams: architecture, flows, timelines.', { seed: 1, per: { cursor: 'on' }, flags: ['brokenLink'] }),
    sk('baoyu-infographic', 'jimliu/baoyu-skills', 'Infographics with 21 layouts and 22 visual styles.', { scripts: true, seed: 8, per: { gemini: 'absent', cursor: 'absent' } }),
    sk('humanizer', 'blader/humanizer', 'Rewrite AI-sounding text so it reads naturally.', { seed: 9, perChat: 80 }),
    sk('hyperframes', 'heygen-com/hyperframes', 'Make, edit and render videos from HTML.', { scripts: true, seed: 2, perChat: 140, whenRun: 4200, per: { gemini: 'absent' } }),
    sk('media-use', 'heygen-com/hyperframes', 'Get or make music, images, voiceover and footage for a video.', { scripts: true, seed: 7, per: { gemini: 'absent', cursor: 'absent' }, flags: ['network'] }),
    sk('design-taste-frontend', 'leonxlnx/taste-skill', 'Professional company websites without the generic look.', { seed: 3, perChat: 190, flags: ['longDescription'] }),
    sk('kato-dashboard', null, 'Refresh the contribution report as a print-ready page and a PDF.', { origin: 'yours', seed: 4, per: { codex: 'off', gemini: 'off', cursor: 'off' } }),
    sk('world-feedback', null, 'Gather player feedback for a Voyage world into one sorted report.', { origin: 'yours', seed: 5, per: { gemini: 'off', cursor: 'off' } }),
    sk('slack-post', null, 'A short, human Slack post about a pull request.', { origin: 'plugin', seed: 6, per: { codex: 'absent', gemini: 'absent', cursor: 'absent' } }),
  ];
  let trash = [], undos = new Map(), seq = 0;
  const find = name => skills.find(s => s.name === name);
  const remember = (before) => { const id = `u${++seq}`; undos.set(id, before); return id; };
  const snapshot = () => JSON.parse(JSON.stringify({ skills, trash }));
  const restoreSnap = s => { skills = s.skills; trash = s.trash; };

  function list() {
    for (const s of skills) s.usage.total = s.usage.days.slice(-7).reduce((a, b) => a + b, 0);
    const on = skills.filter(s => s.mode !== 'off' && WHO.some(w => s.per[w] === 'on'));
    const health = [
      { id: 'update', level: 'info', title: 'An update is ready for hyperframes', detail: 'v0.9.4 → v1.0.0, released 2 days ago.', action: 'updates' },
      { id: 'brokenLink', level: 'warn', title: 'baoyu-diagram’s link for Cursor is broken', detail: 'The folder it pointed to moved.', action: 'fix', name: 'baoyu-diagram' },
    ];
    return {
      assistants: { claude: { installed: true, folder: 'C:\\Users\\alex\\.claude\\skills' }, codex: { installed: true, folder: 'C:\\Users\\alex\\.agents\\skills' }, gemini: { installed: true, folder: 'C:\\Users\\alex\\.gemini\\config\\skills' }, cursor: { installed: true, folder: 'C:\\Users\\alex\\.cursor\\skills' } },
      skills, packs,
      summary: { on: on.length, total: skills.length, tokensPerChat: on.reduce((n, s) => n + s.tokens.perChat, 0), tokenBudget: 4000, usedThisWeek: 18, chatsThisWeek: 9, health: health.filter(h => h.level !== 'info').length },
      health, trash,
    };
  }
  function detail(name) {
    const s = find(name); if (!s) return null;
    return { ...s, files: ['SKILL.md', 'references/patterns.md', ...(s.hasScripts ? ['scripts/render.mjs', 'scripts/fetch.mjs'] : [])],
      skillMd: `---\nname: ${s.name}\ndescription: ${s.description}\n---\n\n# ${s.name}\n\nUse this skill when the task calls for it. It explains the steps, the checks to run and what to hand back.\n`,
      safety: { findings: s.hasScripts ? [{ rule: 'network', level: 'info', title: 'Its scripts reach two websites', detail: 'api.example.com, cdn.example.com' }] : [], audit: s.name === 'media-use' ? { ath: { risk: 'safe' }, socket: { risk: 'critical', score: 36, alerts: 0 }, snyk: { risk: 'medium' }, plain: 'The scanners disagree: Socket rates it critical but found no specific alerts; Snyk calls it medium; ATH found nothing. Its scripts download media, which is what it’s for.' } : { ath: { risk: 'safe' }, socket: { risk: 'low' }, snyk: { risk: 'low' }, plain: 'All three scanners rate it safe or low risk.' } },
      needs: s.hasScripts ? [{ tool: 'ffmpeg', found: true }, { tool: 'bun', found: false, install: { win: 'winget install Oven-sh.Bun', mac: 'brew install oven-sh/bun/bun' } }] : [],
      usage: { days: s.usage.days, last: [{ sessionId: 's-bard', title: 'Balance pass on the bard’s songs', at: new Date(Date.now() - 3600e3).toISOString() }, { sessionId: 's-brawl', title: 'Tavern brawl encounter design', at: new Date(Date.now() - 86400e3).toISOString() }] } };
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
    if (p === '/api/skills/toggle') { const s = find(body.name); if (!s) return { status: 404, body: { error: 'No such skill.' } }; const undo = remember(snapshot()); s.per[body.assistant] = body.on ? 'on' : 'off'; return { body: { undo } }; }
    if (p === '/api/skills/mode') { const s = find(body.name); if (!s) return { status: 404, body: { error: 'No such skill.' } }; const undo = remember(snapshot()); s.mode = body.mode; return { body: { undo } }; }
    if (p === '/api/skills/undo') { const before = undos.get(body.id); if (before) { restoreSnap(before); undos.delete(body.id); } return { body: { ok: !!before } }; }
    if (p === '/api/skills/remove') { const s = find(body.name); if (!s) return { status: 404, body: { error: 'No such skill.' } }; const undo = remember(snapshot()); const trashId = `t${++seq}`; trash.push({ id: trashId, name: s.name, at: new Date().toISOString(), skill: s }); skills = skills.filter(x => x !== s); return { body: { trashId, undo } }; }
    if (p === '/api/skills/restore') { const t = trash.find(x => x.id === body.id); if (t) { skills.push(t.skill); trash = trash.filter(x => x !== t); } return { body: { ok: !!t } }; }
    if (p === '/api/skills/trash/empty') { trash = []; return { body: { ok: true } }; }
    if (p === '/api/skills/install') { const undo = remember(snapshot()); const names = body.skills || []; for (const n of names) if (!find(n)) skills.push(sk(n, body.source && body.source.repo ? `${body.source.owner}/${body.source.repo}`.toLowerCase() : null, `What ${n} does, in one plain line.`, { seed: 2 })); return { body: { installed: names, undo } }; }
    return null;
  }
  return { handle };
}
module.exports = { createSkillsDemo };
