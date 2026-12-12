// A made-up world for tests and screenshots: demo accounts, projects, chats and usage, served to the
// real app through the browser. Nothing of anyone’s real data is used. Set ART to a folder of banner
// pictures (starfall-tavern.png, …) to see them; without it the banners are simply missing.
const fs = require('fs'), path = require('path');
const ART = process.env.ART;
const NOW = Date.now();
// Subagents, saved in a throwaway folder (lib/subagents.js), as the server would.
let subagentsSaved = null, subagentsKept = null;
const subagentsStore = () => subagentsKept || (subagentsKept = require('../lib/subagents').createSubagents({ file: path.join(require('os').tmpdir(), `ss-demo-subagents-${process.pid}`, 'subagents.json'), tmp: path.join(require('os').tmpdir(), `ss-demo-subagents-${process.pid}`) }));
const min = n => NOW - n * 60000;
const iso = t => new Date(t).toISOString();
const later = h => new Date(NOW + h * 3600000).toISOString();

const accounts = [
  { id: 'studio', name: 'Studio', configDir: 'C:\\Users\\alex\\.claude', isDefault: true, signedIn: true, authMethod: 'claude.ai', email: 'alex@studio.example', orgName: 'Studio', orgId: 'org-studio', plan: 'Max 20x', kind: 'team', verified: true, verifiedAt: NOW, verifyError: null, expectEmail: 'alex@studio.example', pinnedOrg: { id: 'org-studio', name: 'Studio', plan: 'Max 20x', kind: 'team', email: 'alex@studio.example' }, lock: { ok: true }, lockMessage: null, shared: true, sharing: [] },
  { id: 'personal', name: 'Personal', configDir: 'C:\\Users\\alex\\.claude-personal', isDefault: false, signedIn: true, authMethod: 'claude.ai', email: 'alex@example.com', orgName: 'Personal', orgId: 'org-me', plan: 'Max 5x', kind: 'personal', verified: true, verifiedAt: NOW, verifyError: null, expectEmail: 'alex@example.com', pinnedOrg: { id: 'org-me', name: 'Personal', plan: 'Max 5x', kind: 'personal', email: 'alex@example.com' }, lock: { ok: true }, lockMessage: null, shared: true, sharing: [] },
];
const codex = { id: 'codex', name: 'Codex', provider: 'codex', enabled: true, command: 'codex', home: null, checked: true, installed: true, signedIn: true, authMode: 'chatgpt', email: 'alex@example.com', plan: 'ChatGPT Pro', planType: 'pro', error: null, signingIn: false, checkedAt: NOW };

const P = name => `C:\\Projects\\${name}`;
const projectsSpec = [
  { name: 'Starfall Tavern', art: 'starfall-tavern.png', chats: [
    ['s-bard', 'Balance pass on the bard’s songs', 3, 'studio'],
    ['s-brawl', 'Tavern brawl encounter design', 9, 'studio'],
    ['c-harvest', 'Key art for the Harvest Festival', 14, 'codex'],
    ['s-quests', 'Write the side-quest dialogue', 160, 'studio'],
    ['s-save', 'Fix the save file on Steam Deck', 1500, 'personal'] ] },
  { name: 'Orbital Garden', art: 'orbital-garden.png', chats: [
    ['s-nutrient', 'Hydroponics sim: fix nutrient drift', 2, 'studio'],
    ['s-migrate', 'Plan the save-file migration', 75, 'studio'],
    ['c-shader', 'Glass dome shader', 300, 'codex'] ] },
  { name: 'Neon Courier', art: 'neon-courier.png', chats: [
    ['s-route', 'Route-finding with live traffic', 1, 'personal'],
    ['c-rain', 'Rain shader polish', 45, 'codex'],
    ['s-ui', 'Delivery HUD redesign', 400, 'personal'] ] },
  { name: 'Tidecaller', art: 'tidecaller.png', chats: [
    ['s-notes', 'Write patch notes for 1.4', 30, 'studio'],
    ['s-playtest', 'Playtest feedback review', 220, 'studio'] ] },
  { name: 'Atlas Docs', art: 'atlas-docs.png', chats: [
    ['s-readme', 'Write the README', 55, 'personal'],
    ['s-review', 'Review today’s changes', 130, 'personal'] ] },
  { name: 'Moonlit Bakery', art: null, chats: [['s-bakery', 'Get oriented in the codebase', 2900, 'personal']] },
];
const acctName = id => (id === 'codex' ? 'Codex' : accounts.find(a => a.id === id).name);
const uuid = k => { let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0; const x = h.toString(16).padStart(8, '0'); return `${x}-${x.slice(0, 4)}-4${x.slice(1, 4)}-a${x.slice(2, 5)}-${(x + x).slice(0, 12)}`; };
const ID = {};
const projects = projectsSpec.map(sp => ({
  cwd: P(sp.name), name: sp.name, exists: true, notes: 0, updated: 0, art: sp.art,
  sessions: sp.chats.map(([k, title, ago, acct]) => {
    ID[k] = uuid(k);
    const s = { id: ID[k], cwd: P(sp.name), autoTitle: title, firstPrompt: title, lastPrompt: null, branch: 'main', title, renamed: false, updated: min(ago), active: ago < 3, sizeKB: 400 + ago, lastOpened: acct === 'codex' ? null : { account: acct, accountName: acctName(acct), at: min(ago + 1), mode: 'app' } };
    if (acct === 'codex') Object.assign(s, { provider: 'codex', model: 'gpt-6-astra', source: 'appServer', created: min(ago + 20), running: false });
    return s;
  }),
}));
for (const p of projects) p.updated = Math.max(...p.sessions.map(s => s.updated));
projects.sort((a, b) => b.updated - a.updated);

// OpenClaw agents' sessions (with the openclaw option): one in a project folder, one in the agent's own.
const ocSessions = [
  { id: 'agent:main:discord:channel:42', provider: 'openclaw', sessionId: 'oc-1', agent: 'main', agentName: 'Nova', title: 'Nova · #tavern-dev', autoTitle: 'Nova · #tavern-dev', preview: 'Stored session', updated: min(6), cwd: P('Starfall Tavern'), folderExists: true, status: 'idle', channel: 'discord' },
  { id: 'agent:scout:cron:nightly', provider: 'openclaw', sessionId: 'oc-2', agent: 'scout', agentName: 'Scout', title: 'Scout · Cron run', autoTitle: 'Scout · Cron run', preview: 'Running right now', updated: min(1), cwd: 'C:\\Users\\alex\\clawd', folderExists: true, status: 'running', channel: 'cron' },
];
// Gemini (with the gemini option): set up and signed in, with one chat in Starfall Tavern.
const GEM_ID = 'b158a376-5571-4317-a62a-61b783c0218a';
const GEMINI_STATE = { id: 'gemini', name: 'Gemini', provider: 'gemini', kind: 'gemini', enabled: true, command: 'agy', checked: true, installed: true, signedIn: true, version: '1.3.5', error: null, models: 4, hasArgon: true };
const GEM_MODELS = [['gemini-4-argon-medium', 'Gemini 4 Argon (Medium)', true], ['gemini-4-argon-high', 'Gemini 4 Argon (High)'], ['gemini-4-argon-low', 'Gemini 4 Argon (Low)'], ['gemini-3.8-flash-medium', 'Gemini 3.8 Flash (Medium)']].map(([value, label, d]) => ({ value, label, description: '', efforts: [], isDefault: !!d }));
const withGemini = list => list.map(p => (p.name === 'Starfall Tavern' ? { ...p, sessions: [...p.sessions, { id: GEM_ID, provider: 'gemini', cwd: p.cwd, title: 'The tavern’s lore book', autoTitle: 'The tavern’s lore book', firstPrompt: 'Write the tavern’s lore book', lastPrompt: null, branch: null, updated: min(30), active: false, sizeKB: 12, lastOpened: null }] } : p));
const gemHistory = [
  { kind: 'user', text: 'Write the opening of the tavern’s lore book: one short paragraph, warm and a little mysterious.', images: [], at: iso(NOW - 31 * 60e3) },
  { kind: 'assistant', mid: 'g1', at: iso(NOW - 30 * 60e3), blocks: [{ type: 'tool', id: 'gt1', name: 'Write', summary: 'C:\\Projects\\Starfall Tavern\\lore\\opening.md', detail: '', detailKind: 'text', meta: { path: 'lore/opening.md', paths: ['lore/opening.md'] }, result: { text: '', isError: false, images: [] } }, { type: 'text', text: 'Before the roads had names, there was a lantern in the window of the Starfall, and it has not gone out since. Travellers say the hearth remembers every song sung beside it; the bard says it only remembers the good ones.' }] },
];
// A crew (with the crew option): the bard chat has Codex and Gemini in it; Gemini isn't running now,
// but its earlier reply is in its own conversation.
const CREW = { kinds: ['codex', 'gemini'], running: { codex: 'k-bard-cx' }, threads: { codex: 't-bard-codex', gemini: 't-bard-gemini' } };
const gemPartnerHistory = [
  { kind: 'user', text: 'Give the Rally song one new verse, for the festival.', images: [], at: iso(NOW - 12 * 60e3) },
  { kind: 'assistant', mid: 'gp1', at: iso(NOW - 11.5 * 60e3), blocks: [{ type: 'text', text: 'Lift your mugs to the harvest moon, the lanterns low and the fiddles in tune.' }] },
];
const withOpenClaw = list => {
  const out = list.map(p => ({ ...p, sessions: [...p.sessions, ...ocSessions.filter(x => x.cwd === p.cwd)].sort((a, b) => b.updated - a.updated) }));
  out.push({ cwd: ocSessions[1].cwd, name: 'clawd', exists: true, notes: 0, updated: ocSessions[1].updated, sessions: [ocSessions[1]] });
  return out;
};
// Headless runs (with the headless option): reviews a script ran with `claude -p`, one still working, one just
// finished, the rest from earlier; marked as the server marks them (lib/headless.js).
const hlSpec = [
  ['h-pr41', 'Review PR 41: rally stacking', 'Starfall Tavern', 2],
  ['h-pr42', 'Review PR 42: the queen’s dialogue', 'Starfall Tavern', 6],
  ['h-pr43', 'Review PR 43: save migration', 'Orbital Garden', 25],
  ['h-pr44', 'Review PR 44: rain shader', 'Neon Courier', 90],
  ['h-pr45', 'Review PR 45: HUD spacing', 'Neon Courier', 240],
  ['h-pr46', 'Review PR 46: patch notes', 'Tidecaller', 600],
];
const hlSessions = hlSpec.map(([k, title, proj, ago]) => { ID[k] = uuid(k); return { id: ID[k], cwd: P(proj), autoTitle: title, firstPrompt: `${title}. Read the diff and list what’s wrong.`, lastPrompt: null, branch: 'main', title, renamed: false, updated: min(ago), active: ago < 3, sizeKB: 60, lastOpened: null, entrypoint: 'sdk-cli', headless: true }; });
const hlActivity = [
  { source: 'elsewhere', provider: 'claude', key: null, sessionId: ID['h-pr41'], title: 'Review PR 41: rally stacking', folder: 'Starfall Tavern', cwd: P('Starfall Tavern'), accountId: null, accountName: null, state: 'busy', phase: 'tool', tool: 'Read', detail: 'scripts/bard/songs.lua', lastText: '', lastPrompt: '', steps: 4, turnStartedAt: null, lastEventAt: min(0.2), finishedAt: null, ok: true, pending: [], pids: null, spark: [], headless: true },
  { source: 'elsewhere', provider: 'claude', key: null, sessionId: ID['h-pr42'], title: 'Review PR 42: the queen’s dialogue', folder: 'Starfall Tavern', cwd: P('Starfall Tavern'), accountId: null, accountName: null, state: 'ready', phase: 'idle', tool: null, detail: null, lastText: 'Two findings: a typo, and a missing line.', lastPrompt: '', steps: 6, turnStartedAt: null, lastEventAt: min(6), finishedAt: min(6), ok: true, pending: [], pids: null, spark: [], headless: true },
];
// What you've said about a chat (POST /api/chats/headless): true, false, or nothing.
const hlSaid = new Map();
const withHeadless = list => list.map(p => {
  const runs = hlSessions.filter(x => x.cwd === p.cwd);
  const mark = s => { const said = hlSaid.get(s.id.toLowerCase()); const on = said === undefined ? !!s.entrypoint && hlSessions.includes(s) : said; return on === !!s.headless ? s : { ...s, headless: on || undefined }; };
  return { ...p, sessions: [...p.sessions, ...runs].map(mark).sort((a, b) => b.updated - a.updated) };
});
const ocHistory = [
  { kind: 'user', text: 'Which quests still need dialogue?', at: iso(min(8)) },
  { kind: 'assistant', mid: 'oc:2', blocks: [{ type: 'text', text: 'Three: **The Lost Lute**, **Cellar Rats** and **Harvest Moon**.' }], at: iso(min(7)) },
];

const spark = seed => Array.from({ length: 36 }, (_, i) => Math.max(0, Math.round(3 + 3 * Math.sin(i / 3 + seed) + (i > 26 ? 4 : 0) + (i % 5 === 0 ? 2 : 0))));
const activity = [
  { source: 'app', provider: 'claude', key: 'k-nutrient', sessionId: ID['s-nutrient'], title: 'Hydroponics sim: fix nutrient drift', folder: 'Orbital Garden', cwd: P('Orbital Garden'), accountId: 'studio', accountName: 'Studio', state: 'waiting', permissionMode: 'default', phase: 'waiting', tool: 'Bash', detail: 'Run the nutrient tests', lastText: 'I found the drift: the pH correction runs twice per tick. I’ve patched it and want to run the tests.', lastPrompt: 'The nutrient levels drift after an hour of sim time. Find out why.', turnStartedAt: min(4), lastEventAt: min(0.3), finishedAt: null, ok: true, steps: 11, pending: [{ requestId: 'r1', toolName: 'Bash', summary: 'Run the nutrient tests', detail: 'npm test -- --grep nutrient', question: false, canAlways: true, alwaysScope: 'commands that start with “npm test” in this project', defaultToNo: false, reason: null, blockedPath: null, questions: null }], spark: spark(1) },
  { source: 'app', provider: 'claude', key: 'k-brawl', sessionId: ID['s-brawl'], title: 'Tavern brawl encounter design', folder: 'Starfall Tavern', cwd: P('Starfall Tavern'), accountId: 'studio', accountName: 'Studio', state: 'ready', phase: 'idle', tool: null, detail: null, lastText: 'The brawl now escalates in three beats: shoving, thrown mugs, then the bouncer. Each beat unlocks a new crowd reaction, and the bard can calm the room with a song.', lastPrompt: 'Make the brawl feel like it builds up.', turnStartedAt: min(12), lastEventAt: min(6), finishedAt: min(6), ok: true, steps: 7, pending: [], spark: [] },
  { source: 'app', provider: 'claude', key: 'k-bard', sessionId: ID['s-bard'], title: 'Balance pass on the bard’s songs', folder: 'Starfall Tavern', cwd: P('Starfall Tavern'), accountId: 'studio', accountName: 'Studio', state: 'busy', phase: 'writing', tool: null, detail: null, lastText: 'Rally no longer stacks, and all 14 bard tests pass. Next I’ll look at Lullaby’s sleep duration…', lastPrompt: 'Yes, do it.', turnStartedAt: min(1.6), lastEventAt: min(0.05), finishedAt: null, ok: true, steps: 6, pending: [], spark: spark(2) },
  { source: 'app', provider: 'codex', key: 'k-bard-cx', parentKey: 'k-bard', sessionId: 't-bard-codex', title: 'Codex · Balance pass on the bard’s songs', folder: 'Starfall Tavern', cwd: P('Starfall Tavern'), accountId: 'codex', accountName: 'Codex', state: 'busy', phase: 'tool', tool: 'Image', detail: 'Harvest Festival key art', lastText: '', lastPrompt: 'Make the key art 16:9, no text.', turnStartedAt: min(0.8), lastEventAt: min(0.1), finishedAt: null, ok: true, steps: 1, pending: [], spark: spark(4) },
  { source: 'terminal', provider: 'claude', key: null, sessionId: ID['s-route'], title: 'Route-finding with live traffic', folder: 'Neon Courier', cwd: P('Neon Courier'), accountId: 'personal', accountName: 'Personal', state: 'busy', phase: 'tool', tool: 'Bash', detail: 'npm run build', lastText: 'Building with the new A* heuristic…', lastPrompt: 'Use live traffic in the route-finding.', turnStartedAt: null, lastEventAt: min(0.2), finishedAt: null, ok: true, steps: 9, pending: [], pids: [4120], spark: [] },
];

const usage = {
  studio: { at: NOW, data: { available: true, subscription: 'max', fiveHour: { used: 34, resetsAt: later(2.4) }, week: { used: 46, resetsAt: later(70) }, models: [{ name: 'Fable', used: 18, resetsAt: later(70) }], extra: null }, error: null, checking: false },
  personal: { at: NOW, data: { available: true, subscription: 'max', fiveHour: { used: 8, resetsAt: later(3.8) }, week: { used: 27, resetsAt: later(100) }, models: [], extra: null }, error: null, checking: false },
  codex: { at: NOW, data: { available: true, subscription: 'pro', fiveHour: { used: 15, resetsAt: later(1.2) }, week: { used: 22, resetsAt: later(120) }, models: [], extra: null }, error: null, checking: false },
};

const claudeModels = [
  ['default', 'Default (recommended)', 'Opus 5.5 · Best for everyday, complex tasks', 'claude-opus-5-5'],
  ['opus', 'Opus 5.5', 'For complex work and everyday tasks', 'claude-opus-5-5'],
  ['fable', 'Fable 5.1', 'For your toughest challenges', 'claude-fable-5-1'],
  ['sonnet', 'Sonnet 5.5', 'Most efficient for simpler tasks', 'claude-sonnet-5-5'],
  ['haiku', 'Haiku 5.5', 'Fastest for quick answers', 'claude-haiku-5-5'],
  ['claude-opus-4-8', 'Opus 4.8', 'Best for everyday, complex tasks', 'claude-opus-4-8'],
].map(([value, label, description, resolved]) => ({ value, label, description, resolved, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }));
const codexModels = [
  ['gpt-6-astra', 'GPT-6-Astra', 'Frontier intelligence for the most demanding work.', true],
  ['gpt-6-sol', 'GPT-6-Sol', 'Previous generation workhorse model.', false],
  ['gpt-6-luna', 'GPT-6-Luna', 'Fast and affordable model for easier tasks.', false],
].map(([value, label, description, isDefault]) => ({ value, label, description, isDefault, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' }));

const bard = P('Starfall Tavern');
const chatInfo = {
  key: 'k-bard', provider: 'claude', sessionId: ID['s-bard'], accountId: 'studio', accountName: 'Studio', state: 'ready', startedAt: iso(min(30)), bufferFrom: iso(min(30)), cwd: bard, fork: false,
  permissionMode: 'acceptEdits', modes: null, title: 'Balance pass on the bard’s songs', folder: 'Starfall Tavern',
  model: 'opus', resolvedModel: 'claude-opus-5-5', replyModel: 'claude-opus-5-5', effort: 'high', models: claudeModels, efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  companionKey: 'k-bard-cx', parentKey: null, attached: false, companionThread: 't-bard-codex',
};
const compInfo = { key: 'k-bard-cx', provider: 'codex', sessionId: 't-bard-codex', accountId: 'codex', accountName: 'Codex', state: 'ready', startedAt: iso(min(0.5)), cwd: bard, permissionMode: 'agent', modes: [{ value: 'ask', label: 'Ask before acting' }, { value: 'agent', label: 'Agent' }], title: 'Codex · Balance pass', folder: 'Starfall Tavern', model: 'gpt-6-astra', resolvedModel: 'gpt-6-astra', effort: 'high', models: codexModels, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], companionKey: null, parentKey: 'k-bard' };
const tool = (id, name, summary, detail, detailKind, result, meta = null) => ({ type: 'tool', id, name, summary, detail, detailKind, title: null, meta, result: { text: result, isError: false, images: [] } });
const claudeHistory = [
  { kind: 'user', at: iso(min(28)), text: 'The bard’s Rally song feels way too strong in co-op. Can you check the numbers and suggest a balance pass?', images: [] },
  { kind: 'assistant', mid: 'm1', at: iso(min(27.6)), model: 'claude-opus-5-5', blocks: [
    tool('t1', 'Read', 'scripts/bard/songs.lua', '{ "file_path": "scripts/bard/songs.lua" }', 'json', 'songs.lua (212 lines)'),
    tool('t2', 'Grep', 'rally_bonus in scripts/', '{ "pattern": "rally_bonus" }', 'json', '3 matches'),
    tool('t3', 'Read', 'data/balance/party.json', '{ "file_path": "data/balance/party.json" }', 'json', 'party.json (88 lines)'),
    { type: 'text', text: 'Rally **stacks with itself**, so four bards in co-op give +60% attack. Here’s the balance pass I’d make:\n\n| Song | Now | Proposed |\n|---|---|---|\n| Rally | +15% attack, stacks | +15% attack, no stacking |\n| Lullaby | 4 s sleep | 3 s sleep |\n| Ballad of Embers | 12 fire damage | 14 fire damage |\n\nThe fix is one line:\n\n```lua\nrally.stacks = false  -- one Rally per party\n```\n\nShould I make the change in `scripts/bard/songs.lua`?' },
  ] },
  { kind: 'user', at: iso(min(22)), text: 'Yes, do it. And we need new key art for the Harvest Festival update.', images: [] },
  { kind: 'assistant', mid: 'm2', at: iso(min(21)), model: 'claude-opus-5-5', blocks: [
    tool('t4', 'Edit', 'scripts/bard/songs.lua', { old: 'rally.stacks = true\nrally.bonus = 0.15', new: 'rally.stacks = false  -- one Rally per party\nrally.bonus = 0.15' }, 'diff', 'Updated scripts/bard/songs.lua', { path: 'scripts/bard/songs.lua' }),
    tool('t5', 'Bash', 'Run the bard tests', 'npm test -- --grep bard', 'command', '  14 passing (1.2s)'),
    { type: 'text', text: 'Done. Rally no longer stacks, and all **14 bard tests** pass.\n\nFor the key art, here’s a brief you can hand to Codex:\n\n> A cozy tavern on harvest night: lanterns, a bard by the hearth, warm crimson and gold. Wide 16:9, no text.' },
  ] },
];
const artPath = `${bard}\\art\\harvest-festival.png`;
const codexHistory = [
  { kind: 'user', at: iso(min(19)), text: 'Claude said:\n\n> A cozy tavern on harvest night: lanterns, a bard by the hearth, warm crimson and gold. Wide 16:9, no text.\n\nPaint this for the Harvest Festival update.', images: [] },
  { kind: 'assistant', mid: 'cx1:0', blocks: [
    { type: 'image', id: 'ig1', status: 'done', prompt: 'A cozy fantasy tavern on harvest night, lanterns, a bard by the hearth, warm crimson and gold, wide 16:9', path: artPath, src: null },
    { type: 'text', text: 'Here it is. I saved a copy to `art/harvest-festival.png` in the project.' },
  ] },
];

const projInfo = cwd => {
  const p = projects.find(x => x.cwd === cwd) || {};
  const banner = p.art ? `${cwd}\\art\\cover.png` : null;
  return { cwd, banner, bannerPicked: false, docs: [{ path: `${cwd}\\README.md`, name: 'README.md', rel: 'README.md', size: 4000, mtime: min(80), depth: 0 }, { path: `${cwd}\\PATCH-NOTES.md`, name: 'PATCH-NOTES.md', rel: 'PATCH-NOTES.md', size: 2200, mtime: min(30), depth: 0 }], images: banner ? [{ path: banner, name: 'cover.png', rel: 'art/cover.png', size: 900000, mtime: min(200), depth: 1 }] : [], capped: false, today: { docs: p.name === 'Starfall Tavern' ? 2 : 1, images: p.name === 'Starfall Tavern' ? 1 : 0 } };
};
const artFor = p => {
  if (/harvest-festival/i.test(p)) return 'starfall-tavern.png';
  const proj = projects.find(x => p.startsWith(x.cwd));
  return proj && proj.art;
};
const sse = events => events.map(([ev, data, id]) => `${id ? `id: ${id}\n` : ''}event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`).join('');

// Options: state (the chat's state), seen(path, url, body) for every API call, context (how
// full the chat is), events (more chat events sent after it connects), extras (kept changes and reviews), openclaw (OpenClaw sessions in the list), noHistory (the history
// isn't there yet, as for a brand-new chat).
// Companion, as it would look with a few games in it (aide: true), or turned off.
// Every model each assistant offers, shaped for the picker the way the server does (lib/aide.js).
const aideLib = require('../lib/aide');
const AIDE_RAW = { claude: claudeModels, codex: [{ value: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', description: 'Latest workhorse model for coding and everyday work.', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] }, ...codexModels.map(m => ({ ...m, isDefault: false }))], gemini: GEM_MODELS };
const AIDE_ASSISTANTS = () => Object.keys(AIDE_RAW).map(p => ({ provider: p, name: aideLib.PROV_NAME[p], ok: true, models: aideLib.modelsFor(p, AIDE_RAW[p]) }));
// A Companion chat, as it says which model it's on.
function aideChatModel(provider, model) {
  const ms = AIDE_RAW[provider], m = ms.find(x => x.value === model) || ms.find(x => x.isDefault) || ms.find(x => x.value === 'opus') || ms[0];
  return { model: m.value, resolvedModel: m.resolved || m.value, replyModel: null, models: ms, effort: provider === 'gemini' ? null : 'medium', efforts: provider === 'gemini' ? [] : ['low', 'medium', 'high', 'xhigh', 'max'] };
}
const AIDE_GROUPS = () => [
  { key: 'where-winds-meet', name: 'Where Winds Meet', updated: NOW - 12 * 60e3, chats: [{ id: 'aide-1', title: 'Best early-game inner way for a sword build', provider: 'claude', updated: NOW - 12 * 60e3 }, { id: 'aide-2', title: 'Where to find the Kaifeng merchant', provider: 'claude', updated: NOW - 3 * 3600e3 }, { id: 'aide-3', title: 'What does this boss’s red ring mean?', provider: 'gemini', updated: NOW - 26 * 3600e3 }] },
  { key: 'elden-ring', name: 'Elden Ring', updated: NOW - 2 * 864e5, chats: [{ id: 'aide-4', title: 'Where do I go after Liurnia?', provider: 'claude', updated: NOW - 2 * 864e5 }] },
  { key: 'general', name: 'General', updated: NOW - 4 * 3600e3, chats: [{ id: 'aide-5', title: 'Convert 5 km to miles', provider: 'claude', updated: NOW - 4 * 3600e3 }, { id: 'aide-6', title: 'What does this error mean?', provider: 'codex', updated: NOW - 3 * 864e5 }] },
];
async function install(b, { aide = false, desktopStub = null, live = true, state = 'ready', seen = null, context = null, events = [], noHistory = false, reopen = [], openclaw = false, extras = null, fresh = false, gemini = false, crew = false, headless = false, respond = null } = {}) {
  // Windows Firewall, as a fresh PC has it: nothing let in, the Wi-Fi set as public.
  let firewall = { known: true, program: 'C:\\Program Files\\nodejs\\node.exe', port: 4788, firewallOn: true, allowed: false, blocked: true, network: 'Public' };
  const info = { ...chatInfo, ...(context ? { context } : {}), ...(crew ? { crew: CREW, mate: 'codex' } : {}) };
  let reviews = 0;
  let voiceState = null;
  // Rules and tools: the project's CLAUDE.md and AGENTS.md differ; one tool on each side, and Codex's own.
  const rules = {
    claude: { path: `${bard}\\CLAUDE.md`, exists: true, text: '# Starfall Tavern\n\nRun `npm test` before you finish.\nKeep Lua files under 300 lines.\n' },
    codex: { path: `${bard}\\AGENTS.md`, exists: true, text: '# Old notes\n' },
  };
  const tool = (name, scope, extra) => ({ scope, transport: 'stdio', command: null, args: [], url: null, envNames: [], headerNames: [], tokenVar: null, cwd: null, own: false, ...extra });
  let servers = [
    { name: 'Blender', claude: null, codex: tool('Blender', 'user', { enabled: true, command: 'uvx', args: ['blender-mcp'], envNames: ['BLENDER_PATH'] }) },
    { name: 'codex_app', claude: null, codex: tool('codex_app', 'user', { enabled: true, command: 'codex', args: ['app'], own: true }) },
    { name: 'latitude', claude: tool('latitude', 'user', { transport: 'http', url: 'https://mcp.example.com/mcp' }), codex: null },
  ];
  // Queued tasks: one waiting for room, one for its time.
  let problemList = [{ id: "pb-a", where: "PC", message: "GET /api/usage: Cannot read properties of undefined (reading 'five_hour')", stack: "TypeError: Cannot read properties of undefined\n    at usage.js:42", at: new Date(NOW - 3600e3).toISOString(), count: 3 }];
  const selfCheck = { at: new Date(NOW - 5 * 3600e3).toISOString(), ok: false, ms: 312000, why: "nightly", failures: ["looks: crimson light: faint text readable (≥4.5:1)"] };
  let taskList = [
    { id: 'tk1', cwd: P('Tidecaller'), folder: 'Tidecaller', provider: 'claude', accountId: 'auto', prompt: 'Write patch notes for 1.5', when: 'now', state: 'queued', why: 'room', createdAt: iso(min(20)) },
    { id: 'tk2', cwd: P('Neon Courier'), folder: 'Neon Courier', provider: 'codex', accountId: 'codex', prompt: 'Make a 512px app icon: a courier on a neon bike', when: 'at', at: later(3), state: 'queued', why: 'time', createdAt: iso(min(5)) },
  ];
  // A race under way in Starfall Tavern: Claude has changed two files, Codex is still working on one.
  let raceList = [{ id: 'race1', cwd: bard, folder: 'Starfall Tavern', prompt: 'Make Rally stop stacking, with a test that shows it.', state: 'running', createdAt: iso(min(12)), racers: {
    claude: { key: 'k-race-claude', state: 'ready', files: [{ path: 'scripts/bard/songs.lua', status: 'changed', add: 3, del: 1 }, { path: 'tests/rally_test.lua', status: 'added', add: 18, del: 0 }] },
    codex: { key: 'k-race-codex', state: 'busy', files: [{ path: 'scripts/bard/songs.lua', status: 'changed', add: 1, del: 1 }] },
  } }];
  let keepTries = 0, bothTries = 0, tsServing = false, fullOn = false;
  let homePc = { paired: false, share: false, phoneOn: true, platform: 'win32', pcPlatform: null, use: 'laptop', showing: { on: 'laptop', reason: null }, drives: {}, job: null, lastDown: null, lastUp: null };
  const doneMarks = {}, alertClaims = new Set();
  let runState = { running: false, cmd: 'npm run dev', custom: false, url: null, exit: null, lines: [] };
  const rulesOut = () => ({ gemini: { path: `${bard}\\GEMINI.md`, exists: false, text: '' }, scope: 'project', cwd: bard, ...rules, same: rules.claude.text.trim() === rules.codex.text.trim() });
  if (desktopStub) await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__asked = []; window.__set = []; window.__keys = ${JSON.stringify(desktopStub)}; window.desktop = { platform: 'win32', status() {}, onOpen() {}, onDo() {}, onUpdate() {}, onSeen(f) { window.__seen = f; f(true); }, update: async () => null, checkUpdates: async () => null, settings: async () => ({ aideKey: 'Alt+Q', aideLookKey: 'Alt+Shift+Q', aideOn: true, aideOk: true, aideLookOk: true, hotkey: 'CommandOrControl+Shift+Space', version: 'test', ...window.__keys }), set: async p => { window.__set.push(p); Object.assign(window.__keys, p); const busy = (window.__keys.taken || []).includes(p.aideKey); if (p.aideKey && !busy) window.__keys.aideOk = true; return { ...window.__keys, aideOk: !busy && window.__keys.aideOk !== false }; }, aide: { onShow(f) { window.__show = f; }, onShot(f) { window.__shot = f; }, onHidden() {}, onPinned(f) { window.__pinned = f; }, onMoved(f) { window.__moved = f; }, ask: async (w, v) => { window.__asked.push([w, v]); return w === 'look' ? (window.__lookAnswer || { mediaType: 'image/png', data: 'iVBORw0KGgo=' }) : null; } } };` });
  const aideState = { on: !!aide, who: 'claude:opus', alpha: 100 };
  const aideNotes = new Map(), aideOpened = new Map(), attachedChats = new Map();
  let aideNewId = 0;
  const aideData = () => ({ ...aideState, assistants: AIDE_ASSISTANTS(), groups: (aide === 'empty' ? [{ key: 'general', name: 'General', chats: [], updated: 0 }] : AIDE_GROUPS()).map(g => ({ ...g, hasNotes: !!(aideNotes.get(g.key) || {}).text })) });
  const skillsDemo = require('./demo-skills').createSkillsDemo();
  await b.intercept('*/api/*', async (url, method, postData) => {
    const u = new URL(url), q = u.searchParams, p = u.pathname;
    let body = {}; try { body = JSON.parse(postData || '{}'); } catch { /* not JSON */ }
    if (seen) seen(p, url, body);
    if (respond) { const answer = await respond(p, q, body, method); if (answer) return answer; }
    { const sk = skillsDemo.handle(p, q, body); if (sk) return sk; }
    if (p === '/api/reopen') { const out = { reopened: body.action === 'reopen' ? reopen.map(c => c.sessionId) : [], failed: [] }; reopen = []; return { body: out }; }
    if (p === '/api/state') return { body: { gemini: gemini ? GEMINI_STATE : null, reopen, accounts, prefs: { fullAccess: fullOn, terminal: 'auto', syncSettings: true, syncState: true, cleanEnv: true, appWindow: true, openIn: 'app' }, claudeCommand: 'claude', dryRun: false, appVersion: '6.0.0', platform: 'win32', index: { done: 18, total: 18, ready: true }, codex } };
    if (p === '/api/full-access') { fullOn = body.on === true; return { body: { on: fullOn, switched: fullOn ? 2 : 0, back: fullOn ? 0 : 2, allowed: fullOn ? 1 : 0, prefs: { fullAccess: fullOn, terminal: 'auto', openIn: 'app', claudeMode: 'auto', codexMode: 'full' } } }; }
    if (p === '/api/alerts/claim') { const fresh = !alertClaims.has(body.id); alertClaims.add(body.id); return { body: { ring: fresh } }; }
    if (p === '/api/chat/done') { if (body.done) doneMarks[String(body.id).toLowerCase()] = { done: Date.now(), undone: 0 }; else doneMarks[String(body.id).toLowerCase()] = { done: 0, undone: Date.now() }; return { body: { doneMarks } }; }
    if (p === '/api/chats/done') { for (const id of body.ids || []) doneMarks[String(id).toLowerCase()] = body.done ? { done: Date.now(), undone: 0 } : { done: 0, undone: Date.now() }; return { body: { doneMarks } }; }
    if (p === '/api/chats/headless') { const was = {}; for (const id of body.ids || []) { const k = String(id).toLowerCase(); was[id] = hlSaid.has(k) ? hlSaid.get(k) : null; if (body.on === null) hlSaid.delete(k); else hlSaid.set(k, !!body.on); } return { body: { ok: true, changed: (body.ids || []).length, was } }; }
    if (p === '/api/sessions') return { body: { doneMarks, projects: (l => (headless ? withHeadless(l) : l))((l => (gemini ? withGemini(l) : l))(openclaw ? withOpenClaw(projects) : projects)), skipped: 0, root: 'C:\\Users\\alex\\.claude\\projects', running: { [ID['s-route'].toLowerCase()]: [4120] }, live: { [ID['s-bard'].toLowerCase()]: { key: 'k-bard', accountId: 'studio', accountName: 'Studio' } } } };
    if (p === '/api/activity') return { body: { list: headless ? activity.concat(hlActivity) : activity, at: NOW } };
    // The day at a glance: bursts of messages through the last few hours.
    if (p === '/api/problems' && body.message) { problemList.unshift({ id: `pb${problemList.length}`, where: 'Page', message: body.message, stack: body.stack || '', at: new Date(NOW).toISOString(), count: 1 }); return { body: { ok: true } }; }
    if (p === '/api/problems' && body.clear) { problemList = body.clear === 'all' ? [] : problemList.filter(x => x.id !== body.clear); return { body: { ok: true } }; }
    if (p === '/api/problems') return { body: { problems: problemList, appDir: 'C:\\Apps\\SessionSwitcher', log: '[2026] Error on GET /api/x: boom' } };
    // A co-worker's first start: Claude Code isn't installed, nobody is signed in.
    if (p === '/api/health' && fresh) return { body: { checks: [{ id: 'node', label: 'Node.js', state: 'ok', detail: 'v24' }, { id: 'claude', label: 'Claude Code', state: 'error', detail: 'Couldn’t run “claude”.', fix: { action: 'install-claude', label: 'Install Claude Code' } }, { id: `acct-${accounts[0].id}`, label: accounts[0].name, state: 'warn', detail: 'Not signed in.', fix: { action: 'signin', label: 'Sign in', account: accounts[0].id } }], prefs: { terminal: 'auto', openIn: 'app' }, claudeCommand: 'claude', codex, appVersion: '6.3.0' } };
    if (p === '/api/phone/firewall' && method === 'POST') { firewall = { ...firewall, allowed: true, blocked: false, network: body.alsoPrivate ? 'Private' : firewall.network }; return { body: { ok: true, status: firewall } }; }
    if (p === '/api/phone/firewall') return { body: firewall };
    if (p === '/api/claude/install') return { body: { ok: true, how: 'terminal window' } };
    if (p === '/api/health') return { body: { checks: [{ id: 'node', label: 'Node.js', state: 'ok', detail: 'v24' }, { id: 'claude', label: 'Claude Code', state: 'ok', detail: '2.1' }], prefs: { terminal: 'auto', openIn: 'app' }, claudeCommand: 'claude', codex, appVersion: '5.5.0' } };
    // This PC and connections (Setup, Your work): no clone of Latitude's repo here, and GitHub and Linear as a
    // co-worker's first start has them (not yet) or signed in. A suite answers these itself to say otherwise.
    if (p === '/api/work/setup') return { body: { root: null, checks: [] } };
    if (p === '/api/prs/status') return { body: fresh ? { installed: true, signedIn: false, login: null, accounts: [] } : { installed: true, signedIn: true, login: 'alex-studio', host: 'github.com', accounts: [{ host: 'github.com', login: 'alex-studio', active: true, scopes: ['repo', 'read:org'] }] } };
    if (p === '/api/linear/status') return { body: fresh ? { connected: false, source: null, keyOwner: null, me: null, shared: false, error: null } : { connected: true, source: 'yours', keyOwner: 'Alex', me: { id: 'u-alex', name: 'Alex', displayName: 'alex' }, shared: false, error: null } };
    if (p === '/api/connections/mcp') return { body: { accounts: [], flows: [], codexOn: true } };
    if (p === '/api/selfcheck' && method === 'POST') return { body: { running: true, last: selfCheck } };
    if (p === '/api/selfcheck') return { body: { last: selfCheck, running: false } };
    if (p === '/api/whats-new') return { body: { id: 'wn-1', title: 'Faster, and more out of your way', md: '- **Opens instantly.** It draws at once.\n- **Ctrl+Z takes it back.**' } };
    if (p === '/api/away') return { body: { files: 3, reviews: [{ by: 'codex', findings: 2 }] } };
    // While you were away (lib/away.js): a night's work across the projects, the chat waiting for an OK first.
    if (p === '/api/away/recap') {
      const until = Number(q.get('until')) || NOW, since = Number(q.get('since')) || until - 8 * 3600e3, span = until - since;
      const at = f => Math.round(since + span * f);
      const row = (k, title, folder, provider, state, f, said, key = null) => ({ id: ID[k] || k, key, title, folder, cwd: P(folder), provider, state, at: at(f), said, source: key ? 'app' : null });
      const chats = [
        row('s-nutrient', 'Hydroponics sim: fix nutrient drift', 'Orbital Garden', 'claude', 'approve', 0.92, 'I found the drift: the pH correction runs twice per tick. May I run the nutrient tests?', 'k-nutrient'),
        row('c-rain', 'Rain shader polish', 'Neon Courier', 'codex', 'error', 0.71, 'The build failed: the shader compiler wasn’t found on this PC.'),
        row('s-brawl', 'Tavern brawl encounter design', 'Starfall Tavern', 'claude', 'done', 0.88, 'The brawl now escalates in three beats: shoving, thrown mugs, then the bouncer.', 'k-brawl'),
        row(GEM_ID, 'The tavern’s lore book', 'Starfall Tavern', 'gemini', 'done', 0.64, 'Before the roads had names, there was a lantern in the window of the Starfall.'),
        row('cur-hud', 'Tidy the delivery HUD', 'Neon Courier', 'cursor', 'done', 0.52, 'Moved the timer under the map and gave the route arrow more contrast.'),
        row('c-harvest', 'Key art for the Harvest Festival', 'Starfall Tavern', 'codex', 'done', 0.41, 'Here it is. I saved a copy to art/harvest-festival.png in the project.'),
        row('s-notes', 'Write patch notes for 1.4', 'Tidecaller', 'claude', 'done', 0.27, 'Patch notes are in PATCH-NOTES.md: twelve fixes, three new songs and the save migration.'),
        row('s-readme', 'Write the README', 'Atlas Docs', 'claude', 'done', 0.12, 'The README now covers setup, the build and how to add a page.'),
        row('s-review', 'Review today’s changes', 'Atlas Docs', 'claude', 'done', 0.08, 'Two small things: a typo in the intro, and a link to a page that moved.'),
        row('s-playtest', 'Playtest feedback review', 'Tidecaller', 'claude', 'done', 0.04, 'Most players got stuck at the lighthouse puzzle; I listed three ways to soften it.'),
      ];
      return { body: { since, until, countedFrom: since, replies: 23, ms: (5 * 60 + 12) * 60e3, add: 846, del: 212, files: 19, chats: chats.slice(0, 8), total: chats.length, more: chats.length - 8, counts: { needs: 1, error: 1, done: 8, working: 0 }, empty: false, prs: 2 } };
    }
    if (p === '/api/today') {
      const burst = (k, from, to, n) => Array.from({ length: n }, (_, i) => min(from + ((to - from) * i) / Math.max(1, n - 1)));
      const spec = [['s-bard', 0, 40, 14], ['s-bard', 120, 160, 8], ['s-brawl', 6, 60, 10], ['s-brawl', 200, 260, 12], ['s-quests', 160, 220, 9], ['s-nutrient', 2, 50, 9], ['s-nutrient', 300, 330, 4], ['s-migrate', 75, 110, 6], ['s-route', 1, 90, 16], ['s-notes', 30, 70, 7], ['s-playtest', 220, 280, 5], ['s-readme', 55, 95, 6], ['s-review', 130, 170, 8]];
      const by = {};
      for (const [k, a, b, n] of spec) (by[k] = by[k] || []).push(...burst(k, a, b, n));
      const chats = Object.entries(by).map(([k, times]) => ({ id: ID[k], provider: 'claude', times: times.sort((x, y) => x - y) }));
      for (const [k, ago] of [['c-harvest', 14], ['c-shader', 300], ['c-rain', 45]]) chats.push({ id: ID[k], provider: 'codex', times: [min(ago)] });
      return { body: { at: NOW, since: NOW - 864e5, chats } };
    }
    // Your day in numbers: 26 weeks of days from the chats' records (quiet weekends, a run of 12 days up to today).
    if (p === '/api/lite/days') {
      const now = new Date(NOW), y = now.getFullYear(), mo = now.getMonth(), dd = now.getDate();
      const dk = i => { const x = new Date(y, mo, dd - i); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
      const days = [];
      for (let i = 181; i >= 0; i--) {
        const wd = new Date(y, mo, dd - i).getDay(), r = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
        const on = i < 12 || (wd !== 0 && wd !== 6 && r > 0.18) || r > 0.82;
        const total = on ? Math.round((0.15 + r * r * 2.4) * 1e9) : 0;
        days.push({ day: dk(i), total, fresh: Math.round(total * 0.025), claude: Math.round(total * 0.8), codex: Math.round(total * 0.2), chats: on ? 3 + Math.round(r * 24) : 0 });
      }
      days[181] = { ...days[181], total: 646e6, fresh: 15.9e6, claude: 582e6, codex: 64e6, chats: 21 };
      const best = days.reduce((a, x) => (x.total > a.total ? x : a), days[0]);
      // The app's own day totals (agent time, replies, the most at once, lines changed) for the last two weeks, and last week.
      const wd = (new Date(NOW).getDay() + 6) % 7, wkDays = Array.from({ length: 7 }, (_, i) => dk(wd + 7 - i));
      const work = { since: dk(13), days: {}, bestMs: null };
      for (let i = 13; i >= 0; i--) { const r = Math.abs(Math.sin(i * 7.31) * 9301.17) % 1; work.days[dk(i)] = { turns: 12 + Math.round(r * 40), ms: Math.round((1.5 + r * 7) * 3600e3), peak: 2 + Math.round(r * 5), add: Math.round(200 + r * 900), del: Math.round(40 + r * 260), files: 8 + Math.round(r * 40), gemini: 0 }; }
      work.days[dk(0)] = { turns: 38, ms: (6 * 60 + 20) * 60e3, peak: 5, add: 1240, del: 310, files: 34, gemini: 0 };
      work.bestMs = Object.entries(work.days).reduce((m, [day, v]) => (!m || v.ms > m.ms ? { day, ms: v.ms } : m), null);
      // Today's agent time by assistant (Cursor didn't work today), and the records before today: today's 1,550 lines beat them.
      work.today = { ...work.days[dk(0)], working: 2, by: { claude: { turns: 20, ms: 200 * 60e3 }, codex: { turns: 12, ms: 110 * 60e3 }, gemini: { turns: 6, ms: 70 * 60e3 } } };
      work.before = { ms: null, lines: null };
      for (const [day, v] of Object.entries(work.days)) if (day !== dk(0)) { if (!work.before.ms || v.ms > work.before.ms.ms) work.before.ms = { day, ms: v.ms }; if (!work.before.lines || v.add + v.del > work.before.lines.lines) work.before.lines = { day, lines: v.add + v.del }; }
      const wk = wkDays.map(day => days.find(x => x.day === day) || { day, total: 0 });
      const wTotal = wk.reduce((n, x) => n + x.total, 0), wBest = wk.reduce((m, x) => (x.total > (m ? m.total : 0) ? x : m), null);
      const week = { from: wkDays[0], to: wkDays[6], total: wTotal, fresh: Math.round(wTotal * 0.025), chats: 64, activeDays: wk.filter(x => x.total).length, days: wk.map(x => ({ day: x.day, total: x.total })), best: wBest && { day: wBest.day, total: wBest.total }, projects: [{ name: 'Starfall Tavern', total: wTotal * 0.46, share: 0.46 }, { name: 'Neon Courier', total: wTotal * 0.31, share: 0.31 }, { name: 'Orbital Garden', total: wTotal * 0.12, share: 0.12 }], prev: { total: Math.round(wTotal / 1.12), chats: 58 } };
      return { body: { at: NOW - 6 * 60e3, ready: true, counting: false, today: days[181], days, streak: 12, todayCounts: true, longest: 31, longestBefore: 31, best: { day: best.day, total: best.total }, bestChats: { day: best.day, chats: 27 }, usual: { total: 1.1e9, chats: 14, days: 22 }, since: dk(181), activeDays: days.filter(x => x.total).length, work, week } };
    }
    if (p === '/api/usage') return { body: { usage } };
    if (p === '/api/prompts') return null;
    if (p === '/api/project/info') return { body: projInfo(q.get('cwd')) };
    if (p === '/api/image') { const f = artFor(q.get('path') || ''); return f && fs.existsSync(path.join(ART, f)) ? { type: 'image/png', body: fs.readFileSync(path.join(ART, f)) } : { status: 404, body: {} }; }
    if (p === '/api/events') return { type: 'text/event-stream', body: 'retry: 600000\n\n' };
    if (p === '/api/chat/open' && gemini && (body.provider === 'gemini' || body.sessionId === GEM_ID)) return { body: { ...info, key: 'k-gem', provider: 'gemini', accountId: 'gemini', accountName: 'Gemini', sessionId: body.sessionId || null, permissionMode: 'accept-edits', modes: [{ value: 'plan', label: 'Plan only' }, { value: 'accept-edits', label: 'Edit files' }, { value: 'full', label: 'Full access' }], model: 'gemini-4-argon-medium', resolvedModel: 'gemini-4-argon-medium', models: GEM_MODELS, effort: null, efforts: [], companionKey: null, companionThread: null, title: body.sessionId ? 'The tavern’s lore book' : 'New Gemini chat', context: null } };
    if (p === '/api/chat/open') {
      if (body && body.cwd && /worktrees/i.test(body.cwd)) {
        const wtKey = `k-wt-${++aideNewId}`;
        const wtInfo = { ...info, key: wtKey, sessionId: null, cwd: body.cwd, title: 'New chat', folder: body.cwd.split(/[\\/]/).pop(), companionKey: null, companionThread: null, crew: null, mate: null };
        aideOpened.set(wtKey, wtInfo);
        return { body: wtInfo };
      }
      return { body: info };
    }
    if (p === '/api/chat/attach' && String(body.key).startsWith('k-aide')) return { body: { ...info, key: body.key, sessionId: 'aide-1', title: 'A question', folder: 'companion', ...(aideOpened.get(body.key) || {}), attached: true, companionKey: null, companionThread: null, crew: null, mate: null } };
    if (p === '/api/chat/attach') {
      // As on the server, attach and the stream greeting identify the requested chat.
      const row = activity.find(x => x.key === body.key);
      const attached = row && !row.parentKey
        ? { ...info, ...row, companionKey: null, companionThread: null, crew: null, mate: null, attached: true }
        : { ...compInfo, key: body.key, attached: true };
      attachedChats.set(body.key, attached);
      return { body: attached };
    }
    if (p === '/api/aide') return { body: aideData() };
    if (p === '/api/aide/settings') { Object.assign(aideState, body); return { body: aideData() }; }
    if (p === '/api/voice/status' || p === '/api/voice/config' || p === '/api/voice/unload') {
      if (!voiceState) {
        const vm = require('../lib/voice-models');
        const vl = require('../lib/voice');
        voiceState = {
          config: vl.defaultConfig(),
          install: { supported: true, platform: 'win32-x64', items: { runtime: { installed: true, bytes: 22e6 }, stt: { installed: true, bytes: 460e6 }, vad: { installed: true, bytes: 1e6 }, kws: { installed: true, bytes: 17e6 }, tts: { installed: true, bytes: 305e6 } }, totalBytes: 805e6, canTranscribe: true, canVad: true, canWake: true, canSpeak: true },
          download: { active: false },
          catalog: vm.CATALOG.map(c => ({ id: c.id, label: c.label, modelName: c.modelName || null, detail: c.detail, sizeMB: c.sizeMB, required: c.required, installed: true, bytes: c.sizeMB * 1024 * 1024 })),
          voices: vl.KOKORO_VOICES,
          worker: { running: false, loaded: { stt: false, vad: false, kws: false, tts: false }, rssBytes: 0, lastUsedAt: 0 },
        };
      }
      if (p === '/api/voice/config' && body) Object.assign(voiceState.config, body);
      return { body: p === '/api/voice/unload' ? { ok: true } : voiceState };
    }
    if (p === '/api/voice/transcribe') return { body: { text: 'switch to Starfall Tavern', ms: 38, empty: false } };
    if (p === '/api/voice/chunk') return { body: { wake: null, speech: false, ended: false, text: '', ms: 0 } };
    if (p === '/api/voice/reset') return { body: { ok: true } };
    if (p === '/api/voice/speak') return { type: 'audio/wav', body: Buffer.alloc(44) };
    if (p === '/api/terminal/list') return { body: { sessions: [] } };
    if (p === '/api/terminal/create') return { body: { session: { id: `t-demo-${++aideNewId}`, cwd: (body && body.cwd) || ROOT, title: (body && body.title) || 'PowerShell', shell: 'PowerShell', pty: true, cols: (body && body.cols) || 96, rows: (body && body.rows) || 28, alive: true, exitCode: null } } };
    if (p === '/api/terminal/write' || p === '/api/terminal/resize' || p === '/api/terminal/kill') return { body: { ok: true } };
    if (p === '/api/git/status') {
      const cwd = q.get('cwd') || bard;
      const isWt = /worktrees/i.test(cwd);
      return { body: { isRepo: true, cwd, root: cwd, branch: isWt ? `ss/${cwd.split(/[\\/]/).pop()}` : 'feat/bard-songs', ahead: 1, behind: 0, add: isWt ? 0 : 42, del: isWt ? 0 : 9, files: isWt ? 0 : 2, untracked: 0, dirty: !isWt, isWorktree: isWt, mainCwd: bard } };
    }
    if (p === '/api/git/diff') {
      return { body: { isRepo: true, branch: 'feat/bard-songs', isWorktree: false, add: 42, del: 9, truncated: false, files: [
        { path: 'scripts/bard/encore.lua', status: 'modified', add: 30, del: 6, diff: '@@ -12,4 +12,6 @@\n-  rally.stacks = true\n+  rally.stacks = false\n+  rally.cooldown = 3\n' },
        { path: 'data/balance/party.json', status: 'modified', add: 12, del: 3, diff: '@@ -4,2 +4,3 @@\n-  "encoreBonus": 2\n+  "encoreBonus": 1.5\n' },
      ] } };
    }
    if (p === '/api/git/worktrees') return { body: { worktrees: [{ path: bard, branch: 'feat/bard-songs', head: 'a1b2c3d4', main: true }] } };
    if (p === '/api/git/worktree/create') {
      const slug = String((body && body.name) || 'wt-demo').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'wt-demo';
      const wtPath = `${bard}\\.claude\\worktrees\\${slug}`;
      return { body: { ok: true, cwd: wtPath, branch: `ss/${slug}`, mainCwd: bard, slug } };
    }
    if (p === '/api/git/worktree/remove') return { body: { ok: true, removed: (body && (body.path || body.cwd)) || '', branch: 'ss/demo', mainCwd: bard } };
    if (p === '/api/aide/open') {
      const found = body.sessionId && AIDE_GROUPS().find(g => g.chats.some(c => c.id === body.sessionId));
      const chat = found && found.chats.find(c => c.id === body.sessionId);
      if (body.sessionId && !chat) return { status: 404, body: { error: 'That conversation is no longer available.' } };
      const group = found || AIDE_GROUPS().find(g => g.key === body.group) || (body.app && /steamapps/.test(body.app.path || '') ? AIDE_GROUPS()[0] : AIDE_GROUPS().find(g => g.key === 'general'));
      const asked = aideLib.whoOf(body.who || aideState.who), provider = chat ? chat.provider : asked.provider;
      // Each assistant's chat in the group is its own.
      const own = provider === 'claude' ? '' : `-${provider}`;
      const key = body.sessionId ? `k-aide-${body.sessionId}` : body.fresh ? `k-aide-new-${++aideNewId}` : `k-aide${own}`;
      const on = aideChatModel(provider, chat ? null : asked.model);
      const r = { ...info, ...on, key, sessionId: body.sessionId || (body.fresh ? `aide-new-${aideNewId}` : `aide-1${own}`), title: chat ? chat.title : 'A question', provider, folder: 'companion', group: { key: group.key, name: group.name }, who: `${provider}:${on.model}` };
      aideOpened.set(key, r); return { body: r };
    }
    if (p === '/api/aide/notes') {
      const group = body.group || q.get('group') || 'general', before = aideNotes.get(group) || { text: '', version: 0 };
      if (method === 'POST') {
        if (body.version !== before.version) return { status: 409, body: { error: 'These notes changed in another window. Load the saved version before saving again.' } };
        aideNotes.set(group, { text: body.text, version: before.version + 1 });
      }
      return { body: { group, ...(aideNotes.get(group) || before), limit: 6000 } };
    }
    if (p === '/api/aide/rename' || p === '/api/aide/move' || p === '/api/aide/forget') return { body: aideData() };
    // extras: what the PC kept from the chat's earlier runs (changes, undos, reviews).
    if (p === '/api/chat/extras') return { body: { extras: extras && q.get('id') === ID['s-bard'] ? extras : [] } };
    if (p === '/api/chat/history' && noHistory) return { status: 404, body: { error: 'That chat wasn’t found. It may have been deleted; refresh the list.' } };
    if (p === '/api/chat/history' && crew && q.get('id') === 't-bard-gemini') return { body: { items: gemPartnerHistory, start: 0, cursor: null } };
    if (p === '/api/chat/history' && (q.get('provider') === 'gemini' || q.get('id') === GEM_ID)) return { body: { items: gemHistory, start: 0, cursor: null } };
    if (p === '/api/chat/history' && q.get('provider') === 'openclaw') return { body: { items: ocHistory, start: 0, cursor: null } };
    if (p === '/api/chat/history') return { body: { items: q.get('provider') === 'codex' || q.get('id') === 't-bard-codex' ? codexHistory : claudeHistory, start: 0, cursor: null } };
    // A side question: its own chat, which answers once.
    // Run the project: npm run dev, up on a local address.
    if (p === '/api/run') { if (body.action === 'start' || body.action === 'restart') runState = { running: true, cmd: 'npm run dev', custom: false, url: 'http://localhost:5173/', exit: null, lines: ['> starfall@1.0.0 dev', '> vite', '', '  VITE v6.0.0  ready in 312 ms', '  ➜  Local:   http://localhost:5173/'] }; if (body.action === 'stop') runState = { ...runState, running: false, exit: 0 }; return { body: runState }; }
    if (p === '/api/chat/branch') return { body: { sessionId: ID['s-brawl'] } };
    if (p === '/api/chat/aside') return { body: { key: 'k-aside', provider: 'claude' } };
    if (p === '/api/chat/aside-end') return { body: { ok: true } };
    if (p === '/api/chat/events' && q.get('key') === 'k-aside') {
      const evs = [['hello', { ...info, key: 'k-aside' }], ['chat', { kind: 'assistant', mid: 'as1', at: iso(NOW), blocks: [{ type: 'text', text: 'It sets the **co-op** bonus cap; 0.15 means +15%.' }], seq: 1 }, 1], ['chat', { kind: 'result', ok: true, seq: 2 }, 2], ['replayed', {}]];
      return { type: 'text/event-stream', body: 'retry: 600000\n\n' + sse(evs) };
    }
    // Gemini brought in as a Claude chat's partner (instead of Codex).
    const gemComp = { key: 'k-gem-cx', provider: 'gemini', sessionId: null, accountId: 'gemini', accountName: 'Gemini', state: 'ready', startedAt: iso(NOW), cwd: P('Starfall Tavern'), permissionMode: 'accept-edits', modes: [{ value: 'plan', label: 'Plan only' }, { value: 'accept-edits', label: 'Edit files' }, { value: 'full', label: 'Full access' }], model: 'gemini-4-argon-medium', resolvedModel: 'gemini-4-argon-medium', models: GEM_MODELS, effort: null, efforts: [], parentKey: 'k-bard', companionKey: null, title: 'Gemini · Balance pass' };
    if (p === '/api/chat/companion') return { body: gemini && body.kind === 'gemini' ? gemComp : compInfo };
    if (p === '/api/chat/events' && q.get('key') === 'k-gem-cx') return { type: 'text/event-stream', body: 'retry: 600000\n\n' + sse([['hello', gemComp], ['chat', { kind: 'state', state: 'ready', seq: 1 }, 1], ['replayed', {}]]) };
    if (p === '/api/chat/events' && q.get('key') === 'k-gem') return { type: 'text/event-stream', body: 'retry: 600000\n\n' + sse([['hello', { key: 'k-gem', provider: 'gemini', state: 'ready' }], ['chat', { kind: 'state', state: 'ready', seq: 1 }, 1], ['replayed', {}]]) };
    if (p === '/api/chat/events') {
      const comp = (q.get('key') || '').includes('cx');
      const evs = [['hello', aideOpened.get(q.get('key')) || attachedChats.get(q.get('key')) || (comp ? compInfo : info)]];
      if (live && !comp) evs.push(['chat', { kind: 'state', state, seq: 1 }, 1]);
      if (live && !comp) events.forEach((ev, i) => evs.push(['chat', { ...ev, seq: i + 2 }, i + 2]));
      evs.push(['replayed', {}]);   // as the real server does, after its replay
      return { type: 'text/event-stream', body: 'retry: 600000\n\n' + sse(evs) };
    }
    if (p === '/api/chat/model' && String(body.key).startsWith('k-aide')) {
      const was = aideOpened.get(body.key) || { ...info, ...aideChatModel('claude', 'opus'), key: body.key };
      const next = { ...was, ...(body.model ? aideChatModel(was.provider || 'claude', body.model) : {}), effort: body.effort || was.effort };
      aideOpened.set(body.key, next); return { body: next };
    }
    if (p === '/api/chat/model') return { body: { ...info } };
    if (p === '/api/chat/diff') return { body: { diff: `diff --git a/${q.get('path')} b/${q.get('path')}\nindex 1..2 100644\n--- a/${q.get('path')}\n+++ b/${q.get('path')}\n@@ -12,3 +12,3 @@ function rally(party)\n   local bonus = 0.15\n-  rally.stacks = true\n+  rally.stacks = false  -- one Rally per party\n   return bonus\n` } };
    // Undo: the first time, one file changed since is left alone; forced, it goes too.
    if (p === '/api/chat/undo') return { body: body.force ? { restored: ['data/balance/party.json'], skipped: [] } : { restored: ['scripts/bard/songs.lua'], skipped: [{ path: 'data/balance/party.json', why: 'changed since' }] } };
    // Your home PC: nothing on at first. "This is my home PC" lets a laptop copy from here; pairing makes
    // this computer the laptop, whose first copy warns that the user folders differ, then goes on when told to.
    if (p === '/api/homepc') return { body: homePc };
    if (p === '/api/homepc/share') { homePc = { ...homePc, share: body.on === true }; return { body: homePc }; }
    if (p === '/api/homepc/find') return { body: { found: [{ name: 'tavern-pc', address: '100.101.102.103', port: 4788, version: '6.8.0', tailscale: true }], tailscale: true } };
    if (p === '/api/homepc/pair') { homePc = { ...homePc, paired: true, address: '100.101.102.103', port: 4788, tailscale: true, pcName: 'TAVERN-PC', pcPlatform: 'win32', up: true, stillPaired: true, use: 'pc', relay: 'http://127.0.0.1:4790/' }; return { body: homePc }; }
    if (p === '/api/homepc/copy') {
      const job = { dir: 'down', state: 'blocked', done: 0, doneBytes: 0, same: 0, conflicts: 0, keptHere: 0, bigLater: 0, errors: [], errorCount: 0, warn: { homes: { pc: 'C:\\Users\\alex', here: 'C:\\Users\\al' } } };
      homePc = body.force ? { ...homePc, job: { ...job, state: 'done', warn: null, done: 12, doneBytes: 3400000 }, lastDown: { at: NOW, state: 'done', files: 12 } } : { ...homePc, job };
      return { body: homePc };
    }
    if (p === '/api/homepc/forget') { homePc = { ...homePc, paired: false, job: null, lastDown: null }; return { body: homePc }; }
    // Phone access on, one phone paired; Tailscale installed: first not serving, then serving.
    if (p === '/api/phone') return { body: { enabled: true, listening: true, port: 4788, addresses: [{ address: '192.168.1.20', name: 'Wi-Fi', tailscale: false }], apk: true, pairing: null, devices: [{ id: 'd1', name: 'Pixel', created: NOW - 864e5, lastSeen: NOW - 6e4 }], pushPhones: tsServing ? 1 : 0 } };
    if (p === '/api/phone/tailscale') return { body: { installed: true, running: true, dns: 'tavern-pc.tail1234.ts.net', url: 'https://tavern-pc.tail1234.ts.net', serving: tsServing, port: 4788 } };
    if (p === '/api/phone/tailscale-serve') { tsServing = true; return { body: { installed: true, running: true, dns: 'tavern-pc.tail1234.ts.net', url: 'https://tavern-pc.tail1234.ts.net', serving: true, port: 4788 } }; }
    if (p === '/api/races') return { body: { races: raceList } };
    if (p === '/api/race/diff') return { body: { diff: `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-rally.stacks = true\n+rally.stacks = false\n` } };
    if (p === '/api/race') {
      if (body.action === 'start') { const split = body.split || null; raceList = [{ ...raceList[raceList.length - 1], id: split ? 'race3' : 'race2', state: 'running', kept: null, split, prompt: body.prompt || (split ? `${split.claude} · ${split.codex}` : ''), createdAt: iso(NOW) }, ...raceList]; return { body: { id: raceList[0].id, races: raceList } }; }
      // Keep both: the first try says both changed the same file; the second goes through.
      if (body.action === 'keepboth') {
        if (!bothTries++) return { body: { kept: false, why: 'overlap', clash: ['scripts/party/rally.lua'], races: raceList } };
        raceList = raceList.map(r => (r.id === body.id ? { ...r, state: 'kept', kept: 'both' } : r));
        return { body: { kept: true, files: [...raceList[0].racers.claude.files, ...raceList[0].racers.codex.files], races: raceList } };
      }
      if (body.action === 'judge') { raceList = raceList.map(r => (r.id === body.id ? { ...r, judge: { key: 'k-judge', state: 'busy', sessionId: null } } : r)); return { body: { key: 'k-judge', races: raceList } }; }
      if (body.action === 'keepfiles') { raceList = raceList.map(r => (r.id === body.id ? { ...r, state: 'kept', kept: 'files' } : r)); return { body: { kept: true, files: [...(body.picks.claude || []), ...(body.picks.codex || [])].map(p => ({ path: p })), races: raceList } }; }
      if (body.action === 'discard') { raceList = raceList.map(r => (r.id === body.id ? { ...r, state: 'discarded' } : r)); return { body: { races: raceList } }; }
      // Keep: the first try says the project changed since; the forced one goes through.
      if (body.action === 'keep') {
        if (!body.force && !keepTries++) return { body: { kept: false, why: 'changed', races: raceList } };
        raceList = raceList.map(r => (r.id === body.id ? { ...r, state: 'kept', kept: body.who } : r));
        return { body: { kept: true, files: raceList[0].racers.claude.files, races: raceList } };
      }
    }
    if (p === '/api/tasks' && method === 'GET') return { body: { tasks: taskList } };
    if (p === '/api/tasks') {
      if (body.action === 'add') { const t = { id: `tk${taskList.length + 1}`, ...body.task, folder: projects.find(x => x.cwd === body.task.cwd)?.name, state: 'queued', why: body.task.when === 'at' ? 'time' : 'room', createdAt: iso(NOW) }; taskList.push(t); return { body: { task: t, tasks: taskList } }; }
      if (body.action === 'remove') taskList = taskList.filter(t => t.id !== body.id);
      if (body.action === 'start') taskList = taskList.map(t => (t.id === body.id ? { ...t, state: 'started', key: 'k-started', accountName: 'Personal', why: undefined } : t));
      return { body: { tasks: taskList } };
    }
    if (p === '/api/commands') return { body: { cwd: bard, commands: [
      { name: 'balance-pass', description: 'Rebalance the bard’s songs against the party sheet.', hint: '[song]', kind: 'skill', scope: 'project' },
      { name: 'humanizer', description: 'Rewrite AI-sounding text so it reads naturally.', hint: '', kind: 'skill', scope: 'yours' },
      { name: 'world-feedback', description: 'Gather player feedback for a world from its reports, comments and Discord thread.', hint: '<world name> [last 3 weeks]', kind: 'skill', scope: 'yours' },
    ] } };
    if (p === '/api/files/list') return { body: { cwd: bard, files: ['README.md', 'PATCH-NOTES.md', 'scripts/bard/songs.lua', 'scripts/bard/encore.lua', 'scripts/party/rally.lua', 'data/balance/party.json', 'art/harvest-festival.png', 'docs/Song list.md'] } };
    if (p === '/api/rules' && method === 'GET') return { body: rulesOut() };
    if (p === '/api/rules') { for (const k of body.to || []) rules[k] = { ...rules[k], exists: true, text: body.text.endsWith('\n') ? body.text : `${body.text}\n` }; return { body: rulesOut() }; }
    if (p === '/api/tools') return { body: { servers, codexError: null, codexOn: true, geminiOn: !!gemini } };
    if (p === '/api/tools/copy') {
      servers = servers.map(r => (r.name !== body.name ? r : { ...r, [body.to]: { ...(r.claude || r.codex || r.gemini), scope: 'user', enabled: true } }));
      return { body: { servers, codexError: null, codexOn: true, geminiOn: !!gemini, copied: body.name } };
    }
    if (p === '/api/subagents') {
      if (method === 'POST') subagentsSaved = subagentsStore().save(body);
      const sub = require('../lib/subagents'), v = subagentsSaved || subagentsStore().get();
      return { body: { ...v, models: sub.MODELS.map(m => ({ value: m, label: sub.MODEL_LABEL[m] })), efforts: sub.EFFORTS, starters: sub.STARTERS } };
    }
    // Routines: none yet, with the real starter templates (lib/routines.js), as on a fresh install.
    if (p === '/api/routines' && method === 'GET') return { body: { routines: [], templates: require('../lib/routines').TEMPLATES, secrets: {}, now: Date.now() } };
    if (p === '/api/chat/review') { return { body: { id: `rv${++reviews}`, what: 'your uncommitted changes', base: body.base || null } }; }
    // Restart, pretended: "now" says it's restarting; "idle" waits on one chat; "cancel" calls it off.
    if (p === '/api/restart') return { body: body.when === 'now' ? { pending: false, restarting: true } : body.when === 'idle' ? { pending: true, waitingOn: 1, since: NOW } : { pending: false } };
    return { body: {} };
  });
}

module.exports = { install, ID, projects, accounts, NOW, activityBody: async () => ({ list: activity, at: NOW }) };
