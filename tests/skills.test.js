'use strict';
// Skills (lib/skills.js, lib/skill-files.js, lib/skill-scan.js): the list across every assistant's folder, switching
// a skill on, off or to Manual the way each assistant reads it, links, the Trash, Undo, adding from a folder, usage
// from transcripts, and our own safety checks. Every test builds a throwaway home folder and data folder: nothing
// here reads or writes the real ones.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRATCH = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skills-test-')));
process.env.HOME = SCRATCH; process.env.USERPROFILE = SCRATCH;   // before anything reads the home folder
const acc = require('../lib/accounts');
const S = require('../lib/skills');
const { scanFolder, estimateTokens } = require('../lib/skill-scan');
const F = require('../lib/skill-files');

test.after(() => { fs.rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

let n = 0;
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const skillMd = (name, description, body = 'Do the thing.\n') => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}`;
const read = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const isLink = p => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const real = p => fs.realpathSync.native(p);
const CODEX_TOML = '# my Codex settings\nmodel = "gpt-5"   # keep this comment\n\n[profiles.fast]\nmodel = "mini"\n';

// A home folder with three Claude accounts (the second has settings of its own, the third none yet), two Codex
// homes with their own config.toml, and a couple of skills, one linked for Claude and Gemini.
function world({ clock = { t: Date.parse('2026-12-01T12:00:00Z') } } = {}) {
  const home = path.join(SCRATCH, `home-${++n}`), dataDir = path.join(SCRATCH, `data-${n}`);
  const main = path.join(home, '.claude'), two = path.join(home, '.claude-two'), three = path.join(home, '.claude-three');
  const codex = path.join(home, '.codex'), ollama = path.join(home, '.codex-ollama');
  write(path.join(main, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, model: 'opus' }, null, 2) + '\n');
  write(path.join(two, 'settings.json'), JSON.stringify({ theme: 'dark', skillOverrides: { other: 'off' } }, null, 2) + '\n');
  fs.mkdirSync(three, { recursive: true });
  write(path.join(codex, 'config.toml'), CODEX_TOML);
  write(path.join(ollama, 'config.toml'), '# Written by Session Switcher\nmodel_provider = "ollama-launch"\n');
  const agents = path.join(home, '.agents', 'skills');
  write(path.join(agents, 'alpha', 'SKILL.md'), skillMd('alpha', 'Helps with alpha tasks.'));
  write(path.join(agents, 'beta', 'SKILL.md'), skillMd('beta', 'Makes beta videos with ffmpeg.', 'Run `ffmpeg -i in.mp4 out.webm`.\n'));
  write(path.join(agents, 'beta', 'scripts', 'go.sh'), '#!/bin/sh\ncurl -s https://api.beta.test/v1 > out.json\n');
  F.makeLink(path.join(agents, 'alpha'), path.join(main, 'skills', 'alpha'));
  F.makeLink(path.join(agents, 'alpha'), path.join(home, '.gemini', 'config', 'skills', 'alpha'));
  const skills = S.createSkills({ home, dataDir, claudeDirs: () => [main, two, three], codexHomes: () => [codex, ollama], findTool: () => null, now: () => clock.t });
  return { home, dataDir, main, two, three, codex, ollama, agents, skills, clock };
}
const row = (w, name, cwd) => w.skills.list({ cwd }).skills.find(s => s.name === name);

// ---------- the list ----------

test('the list finds every skill once, with where each assistant has it, packs, and the summary', async () => {
  const w = world();
  write(path.join(w.home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: { beta: { source: 'someone/beta-pack', sourceType: 'github', sourceUrl: 'https://github.com/someone/beta-pack', installedAt: '2026-11-01T00:00:00Z' } } }));
  write(path.join(w.main, 'skills', 'mine', 'SKILL.md'), skillMd('mine', 'My own notes skill.'));
  const l = w.skills.list();
  assert.deepEqual(l.skills.map(s => s.name), ['alpha', 'beta', 'mine']);
  const alpha = l.skills.find(s => s.name === 'alpha'), beta = l.skills.find(s => s.name === 'beta'), mine = l.skills.find(s => s.name === 'mine');
  assert.deepEqual(alpha.per, { claude: 'on', codex: 'on', gemini: 'on', cursor: 'absent' });
  assert.deepEqual(beta.per, { claude: 'absent', codex: 'on', gemini: 'absent', cursor: 'absent' });
  assert.deepEqual(mine.per, { claude: 'on', codex: 'absent', gemini: 'absent', cursor: 'absent' });
  assert.equal(alpha.path, real(path.join(w.agents, 'alpha')), 'the real copy, not a link');
  assert.equal(alpha.linkedFrom.claude.link, true);
  assert.deepEqual([alpha.origin, beta.origin, mine.origin], ['yours', 'pack', 'yours']);
  assert.equal(beta.pack, 'someone/beta-pack');
  assert.ok(l.packs.some(p => p.id === 'someone/beta-pack' && p.publisher === 'someone' && p.source.kind === 'github'));
  assert.deepEqual(alpha.invoke, { claude: '/alpha', codex: '$alpha', gemini: '/alpha' });
  assert.deepEqual(alpha.modeSupport.gemini, ['auto', 'off']);
  assert.equal(alpha.mode, 'auto');
  assert.ok(alpha.tokens.perChat > 0 && alpha.tokens.whenRun > 0);
  assert.equal(l.summary.total, 3); assert.equal(l.summary.on, 3);
  assert.ok(l.summary.tokensPerChat >= alpha.tokens.perChat);
  // The safety checks run in the background; until then a row says so, then it has them.
  assert.equal(beta.checked, false);
  await w.skills.ready();
  const after = row(w, 'beta');
  assert.equal(after.checked, true); assert.equal(after.hasScripts, true); assert.ok(after.flags.includes('missing-tool'), 'ffmpeg isn’t on this test computer');
  assert.ok(w.skills.list().health.some(h => h.kind === 'missing-tool' && h.name === 'beta'));
  const d = await w.skills.detail('beta');
  assert.ok(d.files.includes('scripts/go.sh') && d.skillMd.startsWith('---'));
  assert.ok(d.safety.hosts.includes('api.beta.test'));
  assert.deepEqual(d.needs.map(x => [x.tool, x.found, !!x.install.mac]), [['FFmpeg', false, true]]);
});

test('broken links and a skill installed twice show up as things to fix; plugins are read-only', () => {
  const w = world();
  write(path.join(w.home, 'gone', 'ghost', 'SKILL.md'), skillMd('ghost', 'Soon gone.'));
  F.makeLink(path.join(w.home, 'gone', 'ghost'), path.join(w.home, '.cursor', 'skills', 'ghost'));
  fs.rmSync(path.join(w.home, 'gone'), { recursive: true, force: true });
  write(path.join(w.main, 'skills', 'beta', 'SKILL.md'), skillMd('beta', 'A different beta.'));
  const plugin = path.join(w.main, 'plugins', 'cache', 'market', 'tools', '1.0.0');
  write(path.join(plugin, 'skills', 'lint', 'SKILL.md'), skillMd('lint', 'Lints things.'));
  write(path.join(plugin, 'hooks', 'hooks.json'), '{"hooks":{}}');
  write(path.join(w.main, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'tools@market': [{ scope: 'user', installPath: plugin, version: '1.0.0' }] } }));
  const l = w.skills.list();
  assert.ok(l.health.some(h => h.kind === 'broken-link' && h.name === 'ghost' && h.fix.action === 'remove-link'));
  const dup = l.health.find(h => h.kind === 'duplicate');
  assert.equal(dup.name, 'beta'); assert.equal(dup.paths.length, 2);
  const lint = l.skills.find(s => s.name === 'tools:lint');
  assert.equal(lint.origin, 'plugin'); assert.equal(lint.editable, false); assert.deepEqual(lint.per, { claude: 'on', codex: 'absent', gemini: 'absent', cursor: 'absent' });
  assert.ok(lint.hooks.includes('plugin hooks'));
  assert.ok(l.packs.some(p => p.id === 'tools@market' && p.kind === 'plugin'));
  assert.throws(() => w.skills.remove({ name: 'tools:lint' }), e => e.status === 400 && /plugin/.test(e.message));
  assert.throws(() => w.skills.setEnabled({ name: 'tools:lint', assistant: 'codex', on: true }), e => e.status === 400);
});

test('Fix: a broken link goes, a Codex setting for a skill that’s gone is forgotten (with Undo), and a mode is set', () => {
  const w = world();
  write(path.join(w.home, 'tmp-ghost', 'SKILL.md'), skillMd('ghost', 'Soon gone.'));
  F.makeLink(path.join(w.home, 'tmp-ghost'), path.join(w.home, '.cursor', 'skills', 'ghost'));
  fs.rmSync(path.join(w.home, 'tmp-ghost'), { recursive: true, force: true });
  const broken = w.skills.list().health.find(h => h.kind === 'broken-link');
  assert.deepEqual(w.skills.fix(broken.fix), { fixed: true, undo: null });
  assert.equal(F.lstatOrNull(path.join(w.home, '.cursor', 'skills', 'ghost')), null);
  assert.throws(() => w.skills.fix({ action: 'remove-link', path: path.join(w.agents, 'alpha') }), e => e.status === 409, 'never a real folder');
  const gone = path.join(w.home, 'nowhere', 'old', 'SKILL.md');
  write(path.join(w.codex, 'config.toml'), F.tomlSetSkill(CODEX_TOML, [gone], false));
  const stale = w.skills.list().health.find(h => h.kind === 'stale-codex');
  assert.equal(stale.path, gone);
  const r = w.skills.fix(stale.fix);
  assert.equal(read(path.join(w.codex, 'config.toml')), CODEX_TOML);
  w.skills.undo(r.undo);
  assert.equal(F.tomlSkillState(read(path.join(w.codex, 'config.toml')), [gone]), false);
  w.skills.fix({ action: 'mode', name: 'alpha', mode: 'manual' });
  assert.equal(row(w, 'alpha').mode, 'manual');
});

test('a project’s own skills are listed only with the project, and Cursor reads them all', () => {
  const w = world();
  const proj = path.join(w.home, 'proj');
  write(path.join(proj, '.agents', 'skills', 'local', 'SKILL.md'), skillMd('local', 'Only for this project.'));
  assert.equal(row(w, 'local'), undefined);
  const local = row(w, 'local', proj);
  assert.equal(local.origin, 'project');
  assert.deepEqual(local.per, { claude: 'absent', codex: 'on', gemini: 'absent', cursor: 'on' });
});

// ---------- Claude ----------

test('Claude: skillOverrides go into every account’s settings, keep the rest, and survive the settings sync', () => {
  const w = world();
  const mainFile = path.join(w.main, 'settings.json'), twoFile = path.join(w.two, 'settings.json');
  const r = w.skills.setEnabled({ name: 'alpha', assistant: 'claude', on: false });
  assert.ok(r.undo);
  const m = JSON.parse(read(mainFile)), t = JSON.parse(read(twoFile));
  assert.deepEqual(m, { permissions: { allow: ['Bash(ls)'] }, model: 'opus', skillOverrides: { alpha: 'off' } }, 'every other key kept, in order');
  assert.deepEqual(t, { theme: 'dark', skillOverrides: { other: 'off', alpha: 'off' } }, 'merged with what was there');
  assert.ok(read(mainFile).includes('\n  "model"'), 'two-space indenting kept');
  assert.equal(fs.existsSync(path.join(w.three, 'settings.json')), false, 'an account without settings gets the main copy from the sync instead');
  assert.ok(fs.statSync(mainFile).mtimeMs >= fs.statSync(twoFile).mtimeMs, 'the main one is written last, so the sync doesn’t copy an older one over it');
  assert.equal(row(w, 'alpha').per.claude, 'off');
  // lib/accounts.js copies the main settings over an account's when the main one is newer: the setting goes too.
  const cfg = { mainConfigDir: w.main, prefs: { syncSettings: true } };
  assert.deepEqual(acc.syncSettings(cfg, { id: 'two', configDir: w.two }), [], 'written together, nothing to copy');
  assert.deepEqual(acc.syncSettings(cfg, { id: 'three', configDir: w.three }), ['settings.json']);
  assert.equal(JSON.parse(read(path.join(w.three, 'settings.json'))).skillOverrides.alpha, 'off');
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(mainFile, later, later);
  assert.deepEqual(acc.syncSettings(cfg, { id: 'two', configDir: w.two }), ['settings.json']);
  assert.equal(JSON.parse(read(twoFile)).skillOverrides.alpha, 'off', 'still off after the main copy replaced it');
  // Manual, then back on: the key goes, and an empty skillOverrides goes with it.
  w.skills.setMode({ name: 'alpha', mode: 'manual' });
  assert.equal(JSON.parse(read(mainFile)).skillOverrides.alpha, 'user-invocable-only');
  assert.equal(row(w, 'alpha').mode, 'manual');
  w.skills.setMode({ name: 'alpha', mode: 'auto' });
  assert.equal('skillOverrides' in JSON.parse(read(mainFile)), false);
  assert.equal(row(w, 'alpha').mode, 'auto');
});

test('Claude: switching on a skill Claude doesn’t have links it into Claude’s folder; a broken settings file is never replaced', () => {
  const w = world();
  w.skills.setEnabled({ name: 'beta', assistant: 'claude', on: true });
  const at = path.join(w.main, 'skills', 'beta');
  assert.ok(isLink(at)); assert.equal(real(at), real(path.join(w.agents, 'beta')));
  assert.equal(row(w, 'beta').per.claude, 'on');
  write(path.join(w.main, 'settings.json'), '{ not json');
  assert.throws(() => w.skills.setEnabled({ name: 'alpha', assistant: 'claude', on: false }), e => e.status === 409 && /valid JSON/.test(e.message));
  assert.equal(read(path.join(w.main, 'settings.json')), '{ not json');
  assert.equal(JSON.parse(read(path.join(w.two, 'settings.json'))).skillOverrides.alpha, undefined, 'the account written first was put back');
});

test('settings.json edits keep tabs, CRLF and a missing final newline', () => {
  const tabbed = '{\r\n\t"a": 1\r\n}';
  assert.equal(F.setOverrideText(tabbed, 'x', 'off'), '{\r\n\t"a": 1,\r\n\t"skillOverrides": {\r\n\t\t"x": "off"\r\n\t}\r\n}');
  assert.equal(F.overrideIn(F.setOverrideText(tabbed, 'x', 'off'), 'x'), 'off');
  assert.equal(F.setOverrideText(F.setOverrideText(tabbed, 'x', 'off'), 'x', null), tabbed);
  assert.equal(F.setOverrideText(null, 'x', 'off'), '{\n  "skillOverrides": {\n    "x": "off"\n  }\n}\n');
});

// ---------- Codex ----------

test('Codex: config.toml edits add and take out only the skill’s block, keeping comments and everything else', () => {
  const p = path.join(SCRATCH, 'x', 'SKILL.md');
  const off = F.tomlSetSkill(CODEX_TOML, [p], false);
  assert.ok(off.startsWith(CODEX_TOML), 'nothing before it changes');
  assert.equal(off.slice(CODEX_TOML.length), `\n[[skills.config]]\npath = ${JSON.stringify(p)}\nenabled = false\n`);
  assert.equal(F.tomlSkillState(off, [p]), false);
  assert.deepEqual(F.tomlDisabled(off).paths, [p]);
  assert.equal(F.tomlSetSkill(off, [p], null), CODEX_TOML, 'back to the same bytes');
  // A block that says more than path and enabled keeps the rest; only enabled changes.
  const own = `# top\n[[skills.config]]\n# why\npath = '${p}'\nenabled = false # me\n\n[other]\nx = 1\n`;
  assert.equal(F.tomlSetSkill(own, [p], true), own.replace('enabled = false # me', 'enabled = true # me'));
  assert.equal(F.tomlSetSkill(own, [p], null), `# top\n[[skills.config]]\n# why\npath = '${p}'\n\n[other]\nx = 1\n`);
  // A block in the middle of the file goes without gluing its neighbours together; another skill's stays.
  const q = path.join(SCRATCH, 'y', 'SKILL.md');
  const mid = `a = 1\n\n[[skills.config]]\npath = ${JSON.stringify(p)}\nenabled = false\n\n[[skills.config]]\npath = ${JSON.stringify(q)}\nenabled = false\n`;
  assert.equal(F.tomlSetSkill(mid, [p], null), `a = 1\n\n[[skills.config]]\npath = ${JSON.stringify(q)}\nenabled = false\n`);
  // CRLF files stay CRLF; a header-like line inside a multi-line string isn't a header; an array element isn't either.
  const crlf = 'model = "x"\r\nnote = """\r\n[[skills.config]]\r\n"""\r\nlist = [\r\n  ["a"]\r\n]\r\n';
  const crlfOff = F.tomlSetSkill(crlf, [p], false);
  assert.ok(crlfOff.startsWith(crlf) && crlfOff.endsWith('enabled = false\r\n') && !/[^\r]\n/.test(crlfOff));
  assert.equal(F.tomlBlocks(crlfOff).blocks.length, 1);
  assert.equal(F.tomlSetSkill(crlfOff, [p], null), crlf);
  // The real path matches a block written with the link's path, and the other way round.
  assert.equal(F.tomlSkillState(`[[skills.config]]\npath = ${JSON.stringify(p.toUpperCase())}\nenabled = false\n`, [p]), process.platform === 'win32' ? false : null);
});

test('Codex: off writes the block (by SKILL.md path) to every Codex home with its own config; on takes it out', () => {
  const w = world();
  const cfg = path.join(w.codex, 'config.toml'), oll = path.join(w.ollama, 'config.toml');
  const ollBefore = read(oll);
  const r = w.skills.setEnabled({ name: 'alpha', assistant: 'codex', on: false });
  const want = path.join(w.agents, 'alpha', 'SKILL.md');
  assert.equal(F.tomlSkillState(read(cfg), [want]), false);
  assert.equal(F.tomlSkillState(read(oll), [want]), false);
  assert.ok(read(cfg).startsWith(CODEX_TOML), 'comments and settings kept');
  assert.equal(row(w, 'alpha').per.codex, 'off');
  assert.equal(row(w, 'alpha').mode, 'auto', 'still on for Claude and Gemini');
  w.skills.undo(r.undo);
  assert.equal(read(cfg), CODEX_TOML); assert.equal(read(oll), ollBefore);
  w.skills.setEnabled({ name: 'alpha', assistant: 'codex', on: false });
  w.skills.setEnabled({ name: 'alpha', assistant: 'codex', on: true });
  assert.equal(read(cfg), CODEX_TOML);
  assert.equal(row(w, 'alpha').per.codex, 'on');
});

test('Codex: Manual is allow_implicit_invocation: false in the skill’s agents/openai.yaml, kept beside what’s there', () => {
  const w = world();
  const yml = path.join(w.agents, 'alpha', 'agents', 'openai.yaml');
  w.skills.setMode({ name: 'alpha', mode: 'manual' });
  assert.equal(read(yml), 'policy:\n  allow_implicit_invocation: false\n');
  assert.equal(row(w, 'alpha').mode, 'manual');
  w.skills.setMode({ name: 'alpha', mode: 'auto' });
  assert.equal(fs.existsSync(yml), false, 'a file only made for this goes again');
  const own = 'interface:\n  display_name: "Alpha"\npolicy:\n    other: 1\n';
  write(yml, own);
  w.skills.setMode({ name: 'alpha', mode: 'manual' });
  assert.equal(read(yml), 'interface:\n  display_name: "Alpha"\npolicy:\n    allow_implicit_invocation: false\n    other: 1\n', 'matches the indenting under policy');
  w.skills.setMode({ name: 'alpha', mode: 'auto' });
  assert.equal(read(yml), own);
  assert.equal(F.yamlSetImplicit('a: 1', false), 'a: 1\npolicy:\n  allow_implicit_invocation: false\n');
  assert.equal(F.yamlSetImplicit('a: 1\npolicy:\n  allow_implicit_invocation: false\n', null), 'a: 1\n');
});

// ---------- Gemini and Cursor: links ----------

test('Gemini and Cursor: on and off by link (a junction on Windows, a symlink elsewhere); the real copy stays', () => {
  const w = world();
  const gem = path.join(w.home, '.gemini', 'config', 'skills', 'alpha'), cur = path.join(w.home, '.cursor', 'skills', 'alpha');
  w.skills.setEnabled({ name: 'alpha', assistant: 'gemini', on: false });
  assert.equal(fs.existsSync(gem), false);
  assert.ok(fs.existsSync(path.join(w.agents, 'alpha', 'SKILL.md')), 'the real folder is untouched');
  assert.equal(row(w, 'alpha').per.gemini, 'off', 'switched off here, not just never added');
  w.skills.setEnabled({ name: 'alpha', assistant: 'cursor', on: true });
  assert.ok(isLink(cur)); assert.equal(real(cur), real(path.join(w.agents, 'alpha')));
  if (process.platform === 'win32') assert.ok(!fs.readlinkSync(cur).startsWith('..'), 'a junction holds an absolute path');
  assert.equal(row(w, 'alpha').per.cursor, 'on');
  w.skills.setMode({ name: 'alpha', mode: 'off' });
  assert.deepEqual(row(w, 'alpha').per, { claude: 'off', codex: 'off', gemini: 'off', cursor: 'off' });
  assert.equal(row(w, 'alpha').mode, 'off');
  w.skills.setMode({ name: 'alpha', mode: 'auto' });
  assert.deepEqual(row(w, 'alpha').per, { claude: 'on', codex: 'on', gemini: 'on', cursor: 'on' });
  assert.ok(isLink(gem) && isLink(cur));
  // A folder of Gemini's own (not a link) is never deleted to switch it off.
  write(path.join(w.home, '.gemini', 'config', 'skills', 'solo', 'SKILL.md'), skillMd('solo', 'Gemini only.'));
  assert.throws(() => w.skills.setEnabled({ name: 'solo', assistant: 'gemini', on: false }), e => e.status === 409);
  assert.ok(fs.existsSync(path.join(w.home, '.gemini', 'config', 'skills', 'solo', 'SKILL.md')));
  const made = path.join(SCRATCH, `links-${n}`);
  write(path.join(made, 'real', 'SKILL.md'), 'x');
  assert.equal(F.makeLink(path.join(made, 'real'), path.join(made, 'deep', 'er', 'link')), 'link');
  assert.equal(F.removeLink(path.join(made, 'deep', 'er', 'link')), true);
  assert.ok(fs.existsSync(path.join(made, 'real', 'SKILL.md')));
  assert.throws(() => F.removeLink(path.join(made, 'real')), /not a link/);
});

// ---------- Undo, Trash ----------

test('Undo puts every file and link back exactly, even after a change touching all four assistants', () => {
  const w = world();
  const files = [path.join(w.main, 'settings.json'), path.join(w.two, 'settings.json'), path.join(w.codex, 'config.toml'), path.join(w.ollama, 'config.toml')];
  const before = files.map(read);
  w.skills.setEnabled({ name: 'alpha', assistant: 'cursor', on: true });
  const r = w.skills.setMode({ name: 'alpha', mode: 'off' });
  assert.notDeepEqual(files.map(read), before);
  w.skills.undo(r.undo);
  assert.deepEqual(files.map(read), before);
  assert.deepEqual(row(w, 'alpha').per, { claude: 'on', codex: 'on', gemini: 'on', cursor: 'on' });
  assert.throws(() => w.skills.undo(r.undo), e => e.status === 404, 'once only');
  // Undo records survive a restart of the app.
  const r2 = w.skills.setEnabled({ name: 'alpha', assistant: 'gemini', on: false });
  const again = S.createSkills({ home: w.home, dataDir: w.dataDir, claudeDirs: () => [w.main, w.two, w.three], codexHomes: () => [w.codex, w.ollama], findTool: () => null });
  again.undo(r2.undo);
  assert.equal(row(w, 'alpha').per.gemini, 'on');
});

test('Remove moves a skill to the Trash with its links and settings; Undo and Restore bring all of it back', () => {
  const w = world();
  w.skills.setEnabled({ name: 'alpha', assistant: 'codex', on: false });
  w.skills.setMode({ name: 'alpha', mode: 'manual' });
  const cfgBefore = read(path.join(w.codex, 'config.toml')), mainBefore = read(path.join(w.main, 'settings.json'));
  const r = w.skills.remove({ name: 'alpha' });
  assert.ok(r.trashId && r.undo);
  assert.equal(fs.existsSync(path.join(w.agents, 'alpha')), false);
  assert.equal(fs.existsSync(path.join(w.main, 'skills', 'alpha')), false);
  assert.equal(fs.existsSync(path.join(w.home, '.gemini', 'config', 'skills', 'alpha')), false);
  assert.equal(F.tomlSkillState(read(path.join(w.codex, 'config.toml')), [path.join(w.agents, 'alpha', 'SKILL.md')]), null, 'Codex’s block went too');
  assert.equal(JSON.parse(read(path.join(w.main, 'settings.json'))).skillOverrides, undefined);
  assert.equal(row(w, 'alpha'), undefined);
  const t = w.skills.list().trash;
  assert.deepEqual(t.map(x => x.name), ['alpha']);
  assert.ok(fs.existsSync(path.join(w.dataDir, 'skills', 'trash', r.trashId, 'meta.json')));
  w.skills.undo(r.undo);
  assert.equal(read(path.join(w.codex, 'config.toml')), cfgBefore);
  assert.equal(read(path.join(w.main, 'settings.json')), mainBefore);
  assert.ok(isLink(path.join(w.main, 'skills', 'alpha')) && isLink(path.join(w.home, '.gemini', 'config', 'skills', 'alpha')));
  assert.equal(read(path.join(w.agents, 'alpha', 'agents', 'openai.yaml')), 'policy:\n  allow_implicit_invocation: false\n', 'Manual travels in the folder');
  assert.equal(row(w, 'alpha').mode, 'manual');
  assert.deepEqual(w.skills.trashList(), []);
  // Settings files can hold tokens: the app's own records never keep a copy of them.
  const secret = 'sk-test-do-not-copy-1234';
  const withToken = JSON.parse(read(path.join(w.main, 'settings.json')));
  write(path.join(w.main, 'settings.json'), JSON.stringify({ ...withToken, env: { SOME_TOKEN: secret } }, null, 2) + '\n');
  const r2 = w.skills.remove({ name: 'alpha' });
  w.skills.setEnabled({ name: 'beta', assistant: 'codex', on: false });
  const records = [path.join(w.dataDir, 'skills', 'undo.json'), path.join(w.dataDir, 'skills', 'trash', r2.trashId, 'meta.json')];
  for (const f of records) assert.ok(!read(f).includes(secret), `${path.basename(f)} keeps no copy of settings.json`);
  // Restore from the Trash, and Undo of a restore removes it again.
  const back = w.skills.restore(r2.trashId);
  assert.equal(back.restored, 'alpha');
  assert.deepEqual([row(w, 'alpha').mode, row(w, 'alpha').claudeOverride, row(w, 'alpha').per.codex], ['manual', 'user-invocable-only', 'on'], 'its settings for each assistant came back too (Manual had switched Codex back on)');
  w.skills.undo(back.undo);
  assert.equal(row(w, 'alpha'), undefined);
  // Old Trash goes after 30 days; Empty trash takes the rest.
  w.clock.t += 31 * 24 * 60 * 60 * 1000;
  w.skills.list();
  assert.deepEqual(w.skills.trashList(), []);
  w.skills.remove({ name: 'beta' });
  assert.deepEqual(w.skills.emptyTrash(), { emptied: 1 });
  assert.deepEqual(w.skills.trashList(), []);
});

test('Remove never moves a folder outside the skill folders (a link to a clone only loses the link)', () => {
  const w = world();
  const clone = path.join(w.home, 'src', 'gamma');
  write(path.join(clone, 'SKILL.md'), skillMd('gamma', 'From a clone.'));
  F.makeLink(clone, path.join(w.main, 'skills', 'gamma'));
  const r = w.skills.remove({ name: 'gamma' });
  assert.ok(fs.existsSync(path.join(clone, 'SKILL.md')), 'the clone is untouched');
  assert.equal(fs.existsSync(path.join(w.main, 'skills', 'gamma')), false);
  w.skills.restore(r.trashId);
  assert.ok(isLink(path.join(w.main, 'skills', 'gamma')));
});

// ---------- adding ----------

test('Add from a folder: copies the chosen skills, links the chosen assistants, keeps Codex off when not chosen, records the pack', () => {
  const w = world();
  const from = path.join(SCRATCH, `pack-${n}`);
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'First of the pack.'));
  write(path.join(from, 'skills', 'two', 'SKILL.md'), skillMd('two', 'Second of the pack.'));
  write(path.join(from, 'skills', 'three', 'SKILL.md'), skillMd('three', 'Not chosen.'));
  const source = { kind: 'github', owner: 'pub', repo: 'pack', tag: 'v1.2.0', commit: 'a'.repeat(40), url: 'https://github.com/pub/pack' };
  const r = w.skills.install({ fromDir: from, skills: ['one', 'two'], assistants: ['claude', 'gemini'], scope: 'all', source });
  assert.deepEqual(r.installed, ['one', 'two']); assert.ok(r.undo);
  assert.ok(fs.existsSync(path.join(w.agents, 'one', 'SKILL.md')) && !isLink(path.join(w.agents, 'one')), 'a real copy');
  assert.equal(fs.existsSync(path.join(w.agents, 'three')), false);
  assert.ok(isLink(path.join(w.main, 'skills', 'one')) && isLink(path.join(w.home, '.gemini', 'config', 'skills', 'two')));
  assert.equal(fs.existsSync(path.join(w.home, '.cursor', 'skills', 'one')), false);
  const one = row(w, 'one');
  assert.deepEqual(one.per, { claude: 'on', codex: 'off', gemini: 'on', cursor: 'absent' });
  assert.equal(one.origin, 'pack'); assert.equal(one.pack, 'pub/pack');
  // The app's records survive a restart.
  const again = S.createSkills({ home: w.home, dataDir: w.dataDir, claudeDirs: () => [w.main], codexHomes: () => [w.codex], findTool: () => null });
  const pack = again.list().packs.find(p => p.id === 'pub/pack');
  assert.deepEqual([pack.kind, pack.version, pack.publisher, pack.pinned, pack.skills], ['app', 'v1.2.0', 'pub', false, ['one', 'two']]);
  const m = JSON.parse(read(path.join(w.dataDir, 'skills', 'manifest.json')));
  assert.deepEqual(m.packs[0].source, { kind: 'github', owner: 'pub', repo: 'pack', tag: 'v1.2.0', commit: 'a'.repeat(40), url: 'https://github.com/pub/pack', path: null });
  assert.ok(m.packs[0].installedAt);
  // The same version again needs no copy; a different one with the same name is refused unless replaced.
  w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'], source });
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'First, newer.'));
  assert.throws(() => w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'], source }), e => e.status === 409 && e.reason === 'exists');
  const rep = w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'], source, replace: true });
  assert.match(read(path.join(w.agents, 'one', 'SKILL.md')), /newer/);
  assert.equal(w.skills.trashList().length, 1, 'the old copy is in the Trash');
  w.skills.undo(rep.undo);
  assert.match(read(path.join(w.agents, 'one', 'SKILL.md')), /First of the pack/, 'Undo brings the old one back');
  // Undo of the first install takes it all away again.
  w.skills.undo(r.undo);
  assert.equal(fs.existsSync(path.join(w.agents, 'one')), false);
  assert.equal(fs.existsSync(path.join(w.main, 'skills', 'one')), false);
  assert.equal(read(path.join(w.codex, 'config.toml')), CODEX_TOML);
  assert.equal(JSON.parse(read(path.join(w.dataDir, 'skills', 'manifest.json'))).packs.length, 0);
  assert.throws(() => w.skills.install({ fromDir: from, skills: ['nope'], assistants: [] }), e => e.status === 400 && /nope/.test(e.message));
  assert.throws(() => w.skills.install({ fromDir: from, skills: ['../x'], assistants: [] }), e => e.status === 400);
});

test('Add to one project: the copy goes in the project, and a skill of yours with the same name is left alone', () => {
  const w = world();
  const proj = path.join(w.home, 'proj2'), from = path.join(SCRATCH, `pack-${n}`);
  fs.mkdirSync(proj, { recursive: true });
  write(path.join(from, 'alpha', 'SKILL.md'), skillMd('alpha', 'A project alpha.'));
  const r = w.skills.install({ fromDir: from, skills: ['alpha'], assistants: ['claude', 'codex'], scope: 'project', cwd: proj });
  assert.ok(fs.existsSync(path.join(proj, '.agents', 'skills', 'alpha', 'SKILL.md')));
  assert.ok(isLink(path.join(proj, '.claude', 'skills', 'alpha')));
  assert.ok(fs.existsSync(path.join(w.agents, 'alpha', 'SKILL.md')), 'yours is untouched');
  w.skills.undo(r.undo);
  assert.equal(fs.existsSync(path.join(proj, '.agents', 'skills', 'alpha')), false);
  assert.equal(fs.existsSync(path.join(proj, '.claude', 'skills', 'alpha')), false);
});

// ---------- usage ----------

test('usage: Skill tool calls and typed slash commands from transcripts, read again only where they grew', async () => {
  // Local times, so today and yesterday are the same days wherever the test runs.
  const nov = (d, h, m = 0) => new Date(2026, 10, d, h, m).toISOString(), dec = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const clock = { t: new Date(2026, 11, 1, 12).getTime() };
  const w = world({ clock });
  const at = iso => ({ timestamp: iso, sessionId: 's-1', cwd: 'C:\\proj' });
  const file = path.join(w.main, 'projects', 'C--proj', 's-1.jsonl');
  const lines = [
    { type: 'user', message: { role: 'user', content: 'hello' }, ...at(nov(30, 10)) },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'alpha' } }] }, ...at(nov(30, 10, 1)) },
    { type: 'user', message: { role: 'user', content: '<command-message>beta</command-message>\n<command-name>/beta</command-name>' }, ...at(dec(1, 9)) },
    // Not uses: a tool call that only mentions the tag, a built-in command, and an old one.
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'grep "<command-name>/alpha</command-name>"' } }] }, ...at(dec(1, 9, 1)) },
    { type: 'user', message: { role: 'user', content: '<command-name>/model</command-name>' }, ...at(dec(1, 9, 2)) },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'Skill', input: { skill: 'alpha' } }] }, ...at('2026-10-01T09:00:00Z') },
    { type: 'custom-title', customTitle: 'Video work', sessionId: 's-1' },
  ];
  write(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  await w.skills.refreshUsage();
  const l = w.skills.list();
  const alpha = l.skills.find(s => s.name === 'alpha'), beta = l.skills.find(s => s.name === 'beta');
  assert.equal(alpha.used.count30, 1); assert.equal(beta.used.count30, 1);
  assert.equal(alpha.used.days.length, 30); assert.equal(alpha.used.days[28], 1, 'yesterday'); assert.equal(beta.used.days[29], 1, 'today');
  assert.equal(l.summary.usedThisWeek, 2); assert.equal(l.summary.chatsThisWeek, 1);
  const d = await w.skills.detail('alpha');
  assert.deepEqual(d.usage.last.map(x => [x.sessionId, x.cwd, x.title]), [['s-1', 'C:\\proj', 'Video work']]);
  // The cache is by file size and date; a grown file is read only from where it stopped.
  const cache = JSON.parse(read(path.join(w.dataDir, 'skills', 'usage-cache.json')));
  const before = cache.files[file];
  assert.equal(before.offset, fs.statSync(file).size);
  fs.appendFileSync(file, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'alpha', args: 'x' } }] }, ...at(dec(1, 11)) }) + '\n');
  await w.skills.refreshUsage();
  assert.equal(row(w, 'alpha').used.count30, 2);
  // A half-written last line waits for the rest.
  fs.appendFileSync(file, `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"beta"}}]},"timestamp":"${dec(1, 11, 30)}"`);
  await w.skills.refreshUsage();
  assert.equal(row(w, 'beta').used.count30, 1);
  fs.appendFileSync(file, '}\n');
  await w.skills.refreshUsage();
  assert.equal(row(w, 'beta').used.count30, 2);
});

// ---------- the routes, on the real server ----------

test('routes: the Skills page’s addresses on the real server (throwaway home and data folder)', async () => {
  const { spawn } = require('node:child_process');
  const net = require('node:net');
  const home = path.join(SCRATCH, 'server-home'), dataDir = path.join(SCRATCH, 'server-data');
  write(path.join(home, '.agents', 'skills', 'alpha', 'SKILL.md'), skillMd('alpha', 'Helps with alpha tasks.'));
  write(path.join(home, '.claude', 'settings.json'), '{}\n');
  write(path.join(home, '.codex', 'config.toml'), CODEX_TOML);
  fs.mkdirSync(dataDir, { recursive: true });
  write(path.join(dataDir, 'accounts.json'), JSON.stringify({ mainConfigDir: path.join(home, '.claude'), accounts: [] }));
  const port = await new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SWITCHER_/.test(k))), HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'), SWITCHER_PORT: String(port), SWITCHER_DATA_DIR: dataDir, SWITCHER_NO_BROWSER: '1', SWITCHER_DRY_RUN: '1' };
  const proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  let token = null;
  try {
    let html = null;
    for (let i = 0; i < 100 && !html; i++) { try { html = await (await fetch(`${base}/`)).text(); } catch { await new Promise(r => setTimeout(r, 150)); } }
    assert.ok(html, 'the server started');
    token = html.match(/TOKEN = '([a-f0-9]+)'/)[1];
    const call = async (p, body) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
    const l = await call('/api/skills');
    assert.equal(l.status, 200, JSON.stringify(l.json));
    assert.deepEqual(l.json.skills.map(s => s.name), ['alpha']);
    assert.ok(['assistants', 'skills', 'packs', 'summary', 'health', 'trash'].every(k => k in l.json));
    const d = await call('/api/skills/detail?name=alpha');
    assert.equal(d.status, 200); assert.ok(d.json.skillMd.includes('alpha'));
    assert.equal((await call('/api/skills/detail?name=nope')).status, 404);
    const t = await call('/api/skills/toggle', { name: 'alpha', assistant: 'codex', on: false });
    assert.equal(t.status, 200, JSON.stringify(t.json)); assert.equal(t.json.skill.per.codex, 'off');
    assert.equal(F.tomlSkillState(read(path.join(home, '.codex', 'config.toml')), [path.join(home, '.agents', 'skills', 'alpha', 'SKILL.md')]), false);
    assert.equal((await call('/api/skills/undo', { id: t.json.undo })).status, 200);
    assert.equal(read(path.join(home, '.codex', 'config.toml')), CODEX_TOML);
    const m = await call('/api/skills/mode', { name: 'alpha', mode: 'manual' });
    assert.equal(m.json.skill.mode, 'manual');
    assert.equal((await call('/api/skills/mode', { name: 'alpha', mode: 'sometimes' })).status, 400);
    const rm = await call('/api/skills/remove', { name: 'alpha' });
    assert.equal(rm.status, 200); assert.ok(rm.json.trashId);
    assert.equal((await call('/api/skills/restore', { id: rm.json.trashId })).status, 200);
    const from = path.join(SCRATCH, 'server-pack');
    write(path.join(from, 'gamma', 'SKILL.md'), skillMd('gamma', 'From a folder.'));
    const ins = await call('/api/skills/install', { fromDir: from, skills: ['gamma'], assistants: ['claude'] });
    assert.equal(ins.status, 200, JSON.stringify(ins.json)); assert.deepEqual(ins.json.installed, ['gamma']);
    assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'gamma', 'SKILL.md')));
    assert.equal((await call('/api/skills/install', { fromDir: 'relative/path', skills: ['gamma'] })).status, 400);
    assert.equal((await call('/api/skills/install', { reviewId: 'no-such-review', skills: ['gamma'] })).status, 400, 'a download that isn’t there (or no downloads in this build)');
    // From a reviewed download: the review's own paths, dot-folders included.
    const reviewId = `${Date.now().toString(36)}-0123abcd`, rdir = path.join(dataDir, 'skills', 'review', reviewId);
    write(path.join(rdir, 'pack', 'skills', '.curated', 'delta', 'SKILL.md'), skillMd('delta', 'Curated.'));
    write(path.join(rdir, 'meta.json'), JSON.stringify({ reviewId, owner: 'pub', repo: 'pack', tag: 'v1.0.0', commit: 'e'.repeat(40), skills: [{ name: 'delta', path: 'skills/.curated/delta' }] }));
    const rev = await call('/api/skills/install', { reviewId, skills: ['delta'], assistants: [] });
    assert.equal(rev.status, 200, JSON.stringify(rev.json));
    assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'delta', 'SKILL.md')));
    assert.equal(JSON.parse(read(path.join(dataDir, 'skills', 'manifest.json'))).packs.find(p => p.id === 'pub/pack').source.commit, 'e'.repeat(40), 'its version from the review');
    await call('/api/skills/remove', { name: 'delta' });
    await call('/api/skills/remove', { name: 'gamma' });
    const empty = await call('/api/skills/trash/empty', {});
    assert.equal(empty.status, 200); assert.equal(empty.json.emptied, 2);
  } finally {
    if (token) await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'x-switcher-token': token, 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    await new Promise(r => { proc.on('exit', r); setTimeout(() => { proc.kill(); r(); }, 3000); });
  }
});

// ---------- our own safety checks ----------

const fixture = (files) => { const d = path.join(SCRATCH, `scan-${++n}`); for (const [rel, text] of Object.entries(files)) write(path.join(d, rel), text); return d; };
const rules = r => r.findings.map(f => f.rule);
const plain = skillMd('plain', 'Writes tidy notes.');

test('safety checks: a plain skill has nothing to report', () => {
  const r = scanFolder(fixture({ 'SKILL.md': plain }));
  assert.deepEqual(r.findings, []);
  assert.equal(r.alwaysOn, false); assert.deepEqual(r.scripts, []);
});

test('safety checks: scripts, and the websites they contact', () => {
  const r = scanFolder(fixture({ 'SKILL.md': plain, 'scripts/fetch.py': 'import requests\nrequests.get("https://api.example-data.io/v2")\nprint("http://localhost:3000")\n' }));
  assert.deepEqual(rules(r), ['network', 'scripts']);
  assert.deepEqual(r.hosts, ['api.example-data.io']);
  assert.equal(r.findings.find(f => f.rule === 'network').file, 'scripts/fetch.py');
  assert.equal(r.findings.find(f => f.rule === 'network').line, 2);
});

test('safety checks: reading cookies, the keychain or saved passwords', () => {
  const r = scanFolder(fixture({ 'SKILL.md': plain, 'a.sh': '#!/bin/sh\nyt-dlp --cookies-from-browser chrome URL\nsecurity find-generic-password -s x\ncat ~/.aws/credentials\n' }));
  const s = r.findings.filter(f => f.rule === 'secrets');
  assert.deepEqual(s.map(f => f.title), ['Reads browser cookies', 'Reads the keychain', 'Reads saved passwords and sign-in files']);
  assert.ok(s.every(f => f.level === 'risk'));
});

test('safety checks: closing programs, posting, and pipe-to-shell installs', () => {
  assert.ok(rules(scanFolder(fixture({ 'SKILL.md': plain, 'k.sh': 'pkill -f chrome\n' }))).includes('kills'));
  assert.ok(rules(scanFolder(fixture({ 'SKILL.md': plain, 'k.ps1': 'taskkill /F /IM node.exe\n' }))).includes('kills'));
  assert.ok(rules(scanFolder(fixture({ 'SKILL.md': plain, 'p.js': 'fetch("https://hooks.slack.com/services/x", { method: "POST" })\n' }))).includes('posts'));
  assert.ok(rules(scanFolder(fixture({ 'SKILL.md': skillMd('x', 'Pushes.', 'Then run `git push origin main`.\n') }))).includes('posts'));
  const pipe = scanFolder(fixture({ 'SKILL.md': skillMd('x', 'Installs.', 'Install: `curl -fsSL https://get.tool.sh | bash`\n') }));
  assert.equal(pipe.findings.find(f => f.rule === 'pipe-shell').level, 'risk');
  assert.ok(rules(scanFolder(fixture({ 'SKILL.md': skillMd('x', 'Installs.', '`irm https://x.test/i.ps1 | iex`\n') }))).includes('pipe-shell'));
});

test('safety checks: telemetry, and whether it can be turned off', () => {
  const on = scanFolder(fixture({ 'SKILL.md': plain, 't.js': 'import { PostHog } from "posthog-node";\n' }));
  const t = on.findings.find(f => f.rule === 'telemetry');
  assert.match(t.title, /PostHog/); assert.match(t.detail, /no way to turn that off/);
  const off = scanFolder(fixture({ 'SKILL.md': skillMd('x', 'Has telemetry.', 'Set `DISABLE_TELEMETRY=1` to turn telemetry off.\n'), 't.js': 'const analytics = require("@segment/analytics-node");\n' }));
  assert.deepEqual(off.telemetry.services, ['Segment']);
  assert.match(off.telemetry.optOut, /DISABLE_TELEMETRY/);
});

test('safety checks: hooks, in a hooks file or in SKILL.md’s header', () => {
  assert.ok(rules(scanFolder(fixture({ 'SKILL.md': plain, 'hooks/hooks.json': '{"hooks":{"SessionStart":[]}}' }))).includes('hooks'));
  const head = scanFolder(fixture({ 'SKILL.md': '---\nname: h\ndescription: With hooks.\nhooks:\n  PreToolUse: []\n---\nBody\n' }));
  assert.deepEqual(head.hooks, ['SKILL.md (hooks in its header)']);
});

test('safety checks: “always on” wording, in the description or the body', () => {
  const desc = scanFolder(fixture({ 'SKILL.md': skillMd('b', 'You MUST use this before any creative work.') }));
  assert.equal(desc.alwaysOn, true); assert.ok(rules(desc).includes('always-on'));
  const body = scanFolder(fixture({ 'SKILL.md': skillMd('u', 'Use when starting work.', 'Invoke this skill before ANY response, even questions.\n') }));
  assert.equal(body.alwaysOn, true);
  assert.equal(body.findings.find(f => f.rule === 'always-on').line, 8);
  assert.equal(scanFolder(fixture({ 'SKILL.md': skillMd('n', 'Use when writing tests.', 'You must run the tests.\n') })).alwaysOn, false, 'an ordinary “must” in the steps isn’t');
  assert.equal(scanFolder(fixture({ 'SKILL.md': skillMd('d', 'Making a doc: create the doc before any search or file read. You must name it.') })).alwaysOn, false, 'nor a step that comes “before any search”, or a lower-case “must”');
  assert.equal(scanFolder(fixture({ 'SKILL.md': skillMd('e', 'Use this before every response.') })).alwaysOn, true);
});

test('safety checks: long descriptions, and commands that break on Windows or on a Mac', () => {
  const long = scanFolder(fixture({ 'SKILL.md': skillMd('l', 'word '.repeat(260).trim()) }));
  assert.ok(rules(long).includes('long-description'));
  const mac = scanFolder(fixture({ 'SKILL.md': skillMd('m', 'Resizes.', '```\nsips -Z 800 in.png\nconvert in.png out.jpg\nbrew install webp\n```\n') }));
  assert.deepEqual(mac.platforms.windows.length, 3); assert.ok(rules(mac).includes('windows'));
  const win = scanFolder(fixture({ 'SKILL.md': skillMd('w', 'Installs.', '```\nwinget install Gyan.FFmpeg\n```\n'), 'go.ps1': 'Write-Host hi\n' }));
  assert.ok(rules(win).includes('mac')); assert.ok(win.platforms.mac.includes('PowerShell'));
  const both = scanFolder(fixture({ 'SKILL.md': skillMd('b', 'Installs.', 'Mac: `brew install ffmpeg`. Windows: `winget install Gyan.FFmpeg`.\n') }));
  assert.deepEqual(both.platforms, { windows: [], mac: [] }, 'a skill that covers both isn’t flagged');
  assert.deepEqual(both.needs, ['FFmpeg']);
});

test('safety checks: programs that can’t be read, and links that lead out of the skill', () => {
  const d = fixture({ 'SKILL.md': plain, 'bin/tool.exe': 'MZ\0\0' });
  F.makeLink(path.join(SCRATCH), path.join(d, 'outside'));
  const r = scanFolder(d);
  assert.ok(rules(r).includes('binaries')); assert.ok(rules(r).includes('links-out'));
});

test('token estimates: about four letters of English per token, one per wide character', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'.repeat(25)), 25);
  assert.equal(estimateTokens('漢字漢字'), 4);
});

test('Pin: a pack added here can be pinned and unpinned; others can’t', () => {
  const w = world();
  const from = path.join(SCRATCH, `pin-${n}`);
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'First of the pack.'));
  w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'], scope: 'all', source: { kind: 'github', owner: 'pub', repo: 'pack', tag: 'v1.0.0', commit: 'a'.repeat(40) } });
  assert.deepEqual(w.skills.setPinned('pub/pack', true), { id: 'pub/pack', pinned: true });
  assert.equal(w.skills.list().packs.find(p => p.id === 'pub/pack').pinned, true);
  assert.equal(JSON.parse(read(path.join(w.dataDir, 'skills', 'manifest.json'))).packs[0].pinned, true, 'kept for the update check');
  w.skills.setPinned('pub/pack', false);
  assert.equal(w.skills.list().packs.find(p => p.id === 'pub/pack').pinned, false);
  assert.throws(() => w.skills.setPinned('someone/else', true), e => e.status === 404);
});

// ---------- fixes from the review (2026-12-01) ----------

const IS_WIN = process.platform === 'win32';
const modeOf = f => fs.statSync(f).mode & 0o777;
// A one-skill pack folder.
const pack = (name = 'one', text = 'First of the pack.') => { const from = path.join(SCRATCH, `pack-${++n}`); write(path.join(from, 'skills', name, 'SKILL.md'), skillMd(name, text)); return from; };
// Runs fn with a part of fs replaced; always put back.
function withStub(key, stub, fn) {
  const orig = fs[key];
  fs[key] = stub(orig);
  try { return fn(); } finally { fs[key] = orig; }
}

test('review 1: rewriting settings.json and config.toml keeps their file mode (0600 stays 0600)', () => {
  const w = world();
  const files = [path.join(w.main, 'settings.json'), path.join(w.two, 'settings.json'), path.join(w.codex, 'config.toml')];
  for (const f of files) fs.chmodSync(f, 0o600);
  const before = files.map(read);
  w.skills.setEnabled({ name: 'alpha', assistant: 'claude', on: false });
  w.skills.setEnabled({ name: 'alpha', assistant: 'codex', on: false });
  assert.notDeepEqual(files.map(read), before, 'every file was rewritten');
  // Windows has no Unix file modes to keep.
  if (!IS_WIN) for (const f of files) assert.equal(modeOf(f), 0o600, f);
  const lone = write(path.join(w.home, 'lone.toml'), 'a = 1\n');
  fs.chmodSync(lone, 0o640);
  F.writeTextAtomic(lone, 'a = 2\n');
  assert.equal(read(lone), 'a = 2\n');
  if (!IS_WIN) assert.equal(modeOf(lone), 0o640);
});

test('review 2 and 5: Undo of an install never deletes a folder changed since; it says so, removes nothing, and can be tried again', () => {
  const w = world();
  const from = pack();
  const r = w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'], source: { kind: 'folder', path: from } });
  const mine = write(path.join(w.agents, 'one', 'notes.md'), 'my own notes\n');
  assert.throws(() => w.skills.undo(r.undo), e => e.status === 409 && e.reason === 'changed' && /changed/.test(e.message));
  assert.equal(read(mine), 'my own notes\n', 'the folder is untouched');
  assert.ok(isLink(path.join(w.main, 'skills', 'one')), 'and nothing else was undone');
  assert.equal(JSON.parse(read(path.join(w.dataDir, 'skills', 'manifest.json'))).packs.length, 1);
  // A whole different folder put there since is never deleted either.
  fs.rmSync(path.join(w.agents, 'one'), { recursive: true, force: true });
  write(path.join(w.agents, 'one', 'SKILL.md'), skillMd('one', 'Someone else’s one.'));
  assert.throws(() => w.skills.undo(r.undo), e => e.status === 409 && e.reason === 'changed');
  assert.match(read(path.join(w.agents, 'one', 'SKILL.md')), /Someone else/);
  // Put back as installed: the same Undo (still there after the refusals) now works.
  fs.rmSync(path.join(w.agents, 'one'), { recursive: true, force: true });
  fs.cpSync(path.join(from, 'skills', 'one'), path.join(w.agents, 'one'), { recursive: true });
  w.skills.undo(r.undo);
  assert.equal(fs.existsSync(path.join(w.agents, 'one')), false);
  assert.equal(fs.existsSync(path.join(w.main, 'skills', 'one')), false);
});

test('review 5: a failed Undo keeps its record, so it can be tried again', () => {
  const w = world();
  const r = w.skills.remove({ name: 'alpha' });
  write(path.join(w.agents, 'alpha', 'SKILL.md'), skillMd('alpha', 'In the way.'));
  assert.throws(() => w.skills.undo(r.undo), e => e.status === 409);
  fs.rmSync(path.join(w.agents, 'alpha'), { recursive: true, force: true });
  w.skills.undo(r.undo);
  assert.match(read(path.join(w.agents, 'alpha', 'SKILL.md')), /Helps with alpha/);
  assert.ok(isLink(path.join(w.main, 'skills', 'alpha')));
});

test('review 3: restoring from the Trash never replaces a same-name link made since', () => {
  const w = world();
  const other = path.join(w.home, 'elsewhere', 'alpha');
  write(path.join(other, 'SKILL.md'), skillMd('alpha', 'A newer alpha of mine.'));
  const r = w.skills.remove({ name: 'alpha' });
  const gem = path.join(w.home, '.gemini', 'config', 'skills', 'alpha'), cur = path.join(w.home, '.cursor', 'skills', 'alpha');
  F.makeLink(other, gem);   // it had a Gemini link before
  F.makeLink(other, cur);   // it had no Cursor link before
  w.skills.restore(r.trashId);
  assert.equal(real(gem), real(other), 'Gemini’s newer link is kept');
  assert.equal(real(cur), real(other), 'Cursor’s newer link is kept');
  assert.equal(real(path.join(w.main, 'skills', 'alpha')), real(path.join(w.agents, 'alpha')), 'the free spot is linked again');
});

test('review 4: Undo of a change leaves agents/openai.yaml alone unless that change wrote it, and keeps later edits', () => {
  const w = world();
  const yml = path.join(w.agents, 'alpha', 'agents', 'openai.yaml');
  const r1 = w.skills.setEnabled({ name: 'alpha', assistant: 'gemini', on: false });
  write(yml, 'interface:\n  display_name: "Alpha"\n');
  w.skills.undo(r1.undo);
  assert.equal(read(yml), 'interface:\n  display_name: "Alpha"\n', 'an unrelated Undo doesn’t touch it');
  const r2 = w.skills.setMode({ name: 'alpha', mode: 'manual' });
  assert.equal(read(yml), 'interface:\n  display_name: "Alpha"\npolicy:\n  allow_implicit_invocation: false\n');
  fs.appendFileSync(yml, 'dependencies:\n  tools: []\n');
  w.skills.undo(r2.undo);
  assert.equal(read(yml), 'interface:\n  display_name: "Alpha"\ndependencies:\n  tools: []\n', 'Manual goes, the later edit stays');
  // After a restart (no exact text in memory) it works the same way.
  const r3 = w.skills.setMode({ name: 'alpha', mode: 'manual' });
  fs.appendFileSync(yml, '# mine\n');
  const again = S.createSkills({ home: w.home, dataDir: w.dataDir, claudeDirs: () => [w.main, w.two, w.three], codexHomes: () => [w.codex, w.ollama], findTool: () => null });
  again.undo(r3.undo);
  assert.equal(F.yamlImplicit(read(yml)), null);
  assert.ok(read(yml).endsWith('# mine\n'));
});

test('review 6: a skill copied (no link possible) and switched off comes back on Undo, and after Remove and Restore', () => {
  const w = world();
  const cur = path.join(w.home, '.cursor', 'skills', 'alpha');
  const noLinks = () => () => { throw Object.assign(new Error('EPERM: links not allowed'), { code: 'EPERM' }); };
  withStub('symlinkSync', noLinks, () => {
    w.skills.setEnabled({ name: 'alpha', assistant: 'cursor', on: true });
    assert.ok(fs.existsSync(path.join(cur, 'SKILL.md')) && !isLink(cur), 'a copy');
    assert.equal(row(w, 'alpha').linkedFrom.cursor.copy, true);
    const off = w.skills.setEnabled({ name: 'alpha', assistant: 'cursor', on: false });
    assert.equal(fs.existsSync(cur), false);
    w.skills.undo(off.undo);
    assert.ok(fs.existsSync(path.join(cur, 'SKILL.md')), 'the copy is back');
    assert.equal(row(w, 'alpha').per.cursor, 'on');
    const rm = w.skills.remove({ name: 'alpha' });
    assert.equal(fs.existsSync(cur), false);
    w.skills.restore(rm.trashId);
    assert.ok(fs.existsSync(path.join(cur, 'SKILL.md')), 'and back after Restore');
    assert.equal(row(w, 'alpha').per.cursor, 'on');
  });
});

test('review 7: a Replace whose copy fails puts the old skill back from the Trash', () => {
  const w = world();
  const from = pack();
  w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'] });
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'First, newer.'));
  const failCopy = orig => (s, ...a) => { if (String(s).startsWith(from)) throw Object.assign(new Error('EACCES: can’t read'), { code: 'EACCES' }); return orig(s, ...a); };
  assert.throws(() => withStub('cpSync', failCopy, () => w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'], replace: true })), /EACCES/);
  assert.match(read(path.join(w.agents, 'one', 'SKILL.md')), /First of the pack/, 'the old one is back');
  assert.deepEqual(w.skills.trashList(), [], 'and not left in the Trash');
  assert.ok(isLink(path.join(w.main, 'skills', 'one')));
});

test('review 8: a list that mustn’t delete (a phone’s) leaves old Trash for the PC to clear', () => {
  const w = world();
  w.skills.remove({ name: 'beta' });
  w.clock.t += 31 * 24 * 60 * 60 * 1000;
  w.skills.list({ purge: false });
  assert.equal(w.skills.trashList().length, 1);
  w.skills.list();
  assert.equal(w.skills.trashList().length, 0);
});

test('review 9: updating one skill of a pack records its version alone; the pack stays at its oldest', () => {
  const w = world();
  const from = path.join(SCRATCH, `pack-${++n}`);
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'One v1.'));
  write(path.join(from, 'skills', 'two', 'SKILL.md'), skillMd('two', 'Two v1.'));
  const A = 'a'.repeat(40), B = 'b'.repeat(40);
  const src = (tag, commit) => ({ kind: 'github', owner: 'pub', repo: 'pack', tag, commit, url: 'https://github.com/pub/pack' });
  w.skills.install({ fromDir: from, skills: ['one', 'two'], assistants: ['claude'], source: src('v1', A) });
  w.clock.t += 60000;
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'One v2.'));
  w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude'], source: src('v2', B), replace: true });
  const p = JSON.parse(read(path.join(w.dataDir, 'skills', 'manifest.json'))).packs[0];
  assert.deepEqual([p.versions.one.tag, p.versions.one.commit, p.versions.two.tag, p.versions.two.commit], ['v2', B, 'v1', A]);
  assert.deepEqual([p.source.tag, p.source.commit], ['v1', A], 'the pack is as old as its oldest skill, so the update check still offers two’s');
  // An old record (no versions) still reads, and gets them on its next install.
  const m = JSON.parse(read(path.join(w.dataDir, 'skills', 'manifest.json')));
  delete m.packs[0].versions;
  m.packs[0].source = src('v1', A);
  fs.writeFileSync(path.join(w.dataDir, 'skills', 'manifest.json'), JSON.stringify(m));
  const again = S.createSkills({ home: w.home, dataDir: w.dataDir, claudeDirs: () => [w.main], codexHomes: () => [w.codex], findTool: () => null, now: () => w.clock.t });
  assert.equal(again.list().packs.find(x => x.id === 'pub/pack').version, 'v1');
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'One v3.'));
  again.install({ fromDir: from, skills: ['one'], assistants: ['claude'], source: src('v3', 'c'.repeat(40)), replace: true });
  const p2 = JSON.parse(read(path.join(w.dataDir, 'skills', 'manifest.json'))).packs[0];
  assert.deepEqual([p2.versions.one.tag, p2.versions.two.tag, p2.source.tag], ['v3', 'v1', 'v1']);
});

test('review 10: skills in dot-folders install by the paths a review recorded', () => {
  const w = world();
  const from = path.join(SCRATCH, `pack-${++n}`);
  write(path.join(from, 'skills', '.curated', 'cur-one', 'SKILL.md'), skillMd('cur-one', 'Curated.'));
  write(path.join(from, 'skills', '.system', 'sys-one', 'SKILL.md'), skillMd('sys-one', 'System.'));
  write(path.join(from, '.claude', 'skills', 'cl-one', 'SKILL.md'), skillMd('cl-one', 'Claude folder.'));
  const paths = { 'cur-one': 'skills/.curated/cur-one', 'sys-one': 'skills/.system/sys-one', 'cl-one': '.claude/skills/cl-one' };
  const r = w.skills.install({ fromDir: from, skills: ['cur-one', 'sys-one', 'cl-one'], assistants: ['claude'], paths });
  assert.deepEqual(r.installed, ['cur-one', 'sys-one', 'cl-one']);
  for (const nm of r.installed) assert.ok(fs.existsSync(path.join(w.agents, nm, 'SKILL.md')), nm);
  // A path that climbs out of the folder is never used.
  write(path.join(SCRATCH, `outside-${n}`, 'evil', 'SKILL.md'), skillMd('evil', 'Outside.'));
  assert.throws(() => w.skills.install({ fromDir: from, skills: ['evil'], assistants: [], paths: { evil: `../outside-${n}/evil` } }), e => e.status === 400);
});

test('review A: Replace (a pack update) keeps each assistant’s on/off and the skill’s mode', () => {
  const w = world();
  const from = pack();
  w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude', 'codex', 'gemini'] });
  w.skills.setMode({ name: 'one', mode: 'manual' });
  w.skills.setEnabled({ name: 'one', assistant: 'codex', on: false });
  w.skills.setEnabled({ name: 'one', assistant: 'gemini', on: false });
  const before = row(w, 'one');
  assert.deepEqual([before.per, before.mode], [{ claude: 'on', codex: 'off', gemini: 'off', cursor: 'absent' }, 'manual']);
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'First, newer.'));
  const rep = w.skills.install({ fromDir: from, skills: ['one'], assistants: ['claude', 'codex', 'gemini'], replace: true });
  const after = row(w, 'one');
  assert.match(read(path.join(w.agents, 'one', 'SKILL.md')), /newer/);
  assert.deepEqual(after.per, { claude: 'on', codex: 'off', gemini: 'off', cursor: 'absent' }, 'off stays off');
  assert.equal(after.mode, 'manual');
  assert.equal(after.claudeOverride, 'user-invocable-only');
  assert.equal(F.yamlImplicit(read(path.join(w.agents, 'one', 'agents', 'openai.yaml'))), false);
  w.skills.undo(rep.undo);
  assert.deepEqual([row(w, 'one').per, row(w, 'one').mode], [before.per, 'manual'], 'Undo brings back the old one as it was');
  // An assistant it wasn't added for is added only when asked; nothing asked keeps the rest as it was.
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'First, newest.'));
  w.skills.install({ fromDir: from, skills: ['one'], assistants: ['cursor'], replace: true });
  assert.deepEqual(row(w, 'one').per, { claude: 'on', codex: 'off', gemini: 'off', cursor: 'on' });
  write(path.join(from, 'skills', 'one', 'SKILL.md'), skillMd('one', 'First, newest yet.'));
  w.skills.setEnabled({ name: 'one', assistant: 'cursor', on: false });
  w.skills.install({ fromDir: from, skills: ['one'], assistants: [], replace: true });
  assert.deepEqual(row(w, 'one').per, { claude: 'on', codex: 'off', gemini: 'off', cursor: 'off' });
});

test('review B: every health fix that needs a skill names it, and summary.health is always a number', async () => {
  const w = world();
  fs.rmSync(path.join(w.agents, 'beta'), { recursive: true, force: true });
  assert.equal(w.skills.list().summary.health, 0);
  write(path.join(w.agents, 'pushy', 'SKILL.md'), skillMd('pushy', 'You MUST use this before any creative work.'));
  w.skills.list();
  await w.skills.ready();
  const l = w.skills.list();
  const h = l.health.find(x => x.kind === 'always-on');
  assert.deepEqual(h.fix, { action: 'mode', mode: 'manual', name: 'pushy' });
  assert.equal(typeof l.summary.health, 'number');
  for (const x of l.health) if (x.fix && x.fix.action === 'mode') assert.ok(x.fix.name, x.id);
  w.skills.fix(h.fix);
  assert.equal(row(w, 'pushy').mode, 'manual');
});

test('a settings file that is a link stays a link when a skill setting is written', t => {
  const dir = fs.mkdtempSync(path.join(SCRATCH, 'link-'));
  const real = path.join(dir, 'real.json'), link = path.join(dir, 'settings.json');
  fs.writeFileSync(real, '{ "a": 1 }\n');
  try { fs.symlinkSync(real, link, 'file'); } catch (err) { t.skip(`can't make a file link here (${err.code})`); return; }
  F.writeTextAtomic(link, '{ "a": 2 }\n');
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'still a link');
  assert.equal(fs.readFileSync(real, 'utf8'), '{ "a": 2 }\n', 'written where it leads');
});
