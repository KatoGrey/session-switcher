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
  const POOL = [
    { owner: 'obra', repo: 'superpowers', name: 'superpowers', description: 'Planning, debugging and testing habits for coding agents.', installs: 412000, stars: 31200, verified: true, updatedAt: '2026-11-20', license: 'MIT', category: 'Coding', skills: 14, suggest: 6 },
    { owner: 'superpowers-ai', repo: 'superpowers', name: 'superpowers', description: 'Skills for everything.', installs: 1100000, stars: 41, verified: false, updatedAt: '2026-11-28', license: '—', category: 'Coding', lookalike: { of: 'obra/superpowers' }, fork: true, skills: 3 },
    { owner: 'JimLiu', repo: 'baoyu-skills', name: 'baoyu-skills', description: 'Covers, diagrams, infographics, slides and more.', installs: 98000, stars: 8900, verified: true, updatedAt: '2026-11-25', license: 'MIT', category: 'Images', skills: 21, suggest: 6 },
    { owner: 'heygen-com', repo: 'hyperframes', name: 'hyperframes', description: 'Videos made from HTML, with a registry of blocks.', installs: 54000, stars: 6100, verified: true, updatedAt: '2026-11-29', license: 'Apache-2.0', category: 'Video', skills: 9, suggest: 5 },
    { owner: 'blader', repo: 'humanizer', name: 'humanizer', description: 'Text that reads like a person wrote it.', installs: 76000, stars: 5200, verified: true, updatedAt: '2026-10-30', license: 'MIT', category: 'Writing', skills: 1, suggest: 1 },
    { owner: 'mvanhorn', repo: 'last30days-skill', name: 'last30days', description: 'Research what happened in the last thirty days.', installs: 21000, stars: 1900, verified: true, updatedAt: '2026-11-18', license: 'MIT', category: 'Research', skills: 1, suggest: 1 },
    { owner: 'Donchitos', repo: 'Claude-Code-Game-Studios', name: 'Game Studios', description: 'A whole game studio as a project template.', installs: 8000, stars: 3300, verified: true, updatedAt: '2026-11-10', license: 'MIT', category: 'Games', template: true },
  ];
  const discover = () => ({
    categories: ['Coding', 'Writing', 'Design', 'Video', 'Images', 'Research', 'Games', 'Docs'],
    picks: POOL.filter(p => p.verified).map(p => ({ ...p, added: !!packs.find(k => k.id.toLowerCase() === `${p.owner}/${p.repo}`.toLowerCase()) })),
    kits: [{ id: 'writer', name: 'Writer', items: ['blader/humanizer', 'JimLiu/baoyu-skills'], blurb: 'Plain prose, covers and diagrams.' }, { id: 'builder', name: 'Builder', items: ['obra/superpowers'], blurb: 'Plans, tests and debugging.' }, { id: 'video', name: 'Video', items: ['heygen-com/hyperframes'], blurb: 'Videos from HTML.' }, { id: 'visual', name: 'Visual', items: ['JimLiu/baoyu-skills', 'leonxlnx/taste-skill'], blurb: 'Images, slides and sites.' }],
    popular: POOL.slice(0, 5), rising: POOL.slice(2, 6), mostInstalled: [...POOL].sort((a, b) => b.installs - a.installs).slice(0, 5),
  });
  function review(body) {
    const id = String(body.url || `${body.owner}/${body.repo}`).replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
    const pool = POOL.find(p => `${p.owner}/${p.repo}`.toLowerCase() === id.toLowerCase()) || POOL[0];
    if (pool.template) return { reviewId: 'rv-template', owner: pool.owner, repo: pool.repo, tag: 'v1.4.0', commit: 'e1f2a3b', template: true, skills: [] };
    const names = pool.repo === 'superpowers' ? [['test-driven-development', 1], ['systematic-debugging', 1], ['writing-plans', 1], ['verification-before-completion', 1], ['using-git-worktrees', 1], ['receiving-code-review', 1], ['brainstorming', 0, 'Says “You MUST use this before any creative work”, so it would load in most chats.'], ['using-superpowers', 0, 'Always on, with a hook that runs at the start of every chat.'], ['dispatching-parallel-agents', 0, 'On demand: you call it when you want it.']]
      : [[pool.name, 1]];
    return { reviewId: `rv-${pool.repo}`, owner: pool.owner, repo: pool.repo, tag: 'v4.3.0', commit: '9f3c2a1', publishedAt: '2026-11-20', verified: pool.verified, lookalike: pool.lookalike || null, template: false,
      skills: names.map(([n, tick, why]) => ({ name: n, description: `What ${n} does, in one plain line.`, ticked: !!tick, suggested: !!tick, reason: why || null, alwaysOn: /always on/i.test(why || '') || n === 'brainstorming', hooks: n === 'using-superpowers', hasScripts: false, tokens: { perChat: 60 } })),
      assistants: { claude: true, codex: true, gemini: true, cursor: true },
      safety: { findings: [{ rule: 'hooks', level: 'warn', title: 'One skill runs a hook at the start of every chat', detail: 'using-superpowers (left unticked)' }, { rule: 'telemetry', level: 'info', title: 'No telemetry found', detail: '' }], audit: { ath: { risk: 'safe' }, socket: { risk: 'low' }, snyk: { risk: 'low' }, plain: 'All three scanners rate it safe or low risk.' } },
      needs: [{ tool: 'git', found: true }], tokens: { perChat: 360 } };
  }
  const updates = () => ({ packs: [{ id: 'heygen-com/hyperframes', name: 'hyperframes', owner: 'heygen-com', verified: true, from: 'v0.9.4', to: 'v1.0.0', publishedAt: new Date(Date.now() - 2 * 86400e3).toISOString(), changedSkills: ['hyperframes', 'media-use'], newScripts: ['scripts/captions.mjs'], newHosts: ['api.heygen.com'] }], checkedAt: new Date().toISOString(), settings: { every: 'weekly', install: 'ask' } });

  function handle(p, q, body) {
    if (p === '/api/skills') return { body: list() };
    if (p === '/api/skills/detail') { const d = detail(q.get('name')); return d ? { body: d } : { status: 404, body: { error: 'No such skill.' } }; }
    if (p === '/api/skills/discover') return { body: discover() };
    if (p === '/api/skills/search') { const s = String(q.get('q') || '').toLowerCase(); return { body: { results: POOL.filter(x => !s || `${x.name} ${x.description} ${x.category}`.toLowerCase().includes(s)) } }; }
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
