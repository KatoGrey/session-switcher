// Checks of the app's own logic that need no browser: privacy, security and history paging.
// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ss-unit-'));
const put = (dir, rel, text = 'x') => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

/* ---------- "Make a copy to share" never takes anything personal ---------- */
const { appFiles, zip } = require('../lib/sharecopy');
const PERSONAL = ['accounts.json', 'push.json', 'drafts.json', 'problems.json', 'selfcheck.json', 'accounts.json.bak', 'history.json', 'chat-names.json', 'projects.json', 'banners.json', 'prompts.json',
  'chat-prefs.json', 'devices.json', 'tasks.json', 'races.json', 'open-chats.json', 'reopen.json', 'switcher.log', 'attachments/2026-10-09/clip.mp4', 'mobile/android/debug.keystore', '.claude/settings.local.json'];

test('share copy: personal files stay out', () => {
  const dir = tmp();
  for (const f of ['server.js', 'app.js', 'index.html', 'styles.css', 'README.md', 'lib/chat.js', 'Session Switcher.command', 'macos/icon.icns', 'sounds/rebel-reply.mp3', 'fonts/michroma.woff2']) put(dir, f);
  for (const f of PERSONAL) put(dir, f);
  put(dir, 'tests/unit.test.js');
  const names = appFiles(dir).map(f => f.name);
  for (const f of PERSONAL) assert.ok(!names.includes(f), `${f} must not be shared`);
  assert.ok(!names.some(n => n.startsWith('tests/')), 'the tests aren’t needed to run the app');
  for (const f of ['server.js', 'lib/chat.js', 'Session Switcher.command', 'macos/icon.icns', 'sounds/rebel-reply.mp3', 'fonts/michroma.woff2']) assert.ok(names.includes(f), `${f} should be shared`);
});

test('share copy: this repo’s own files are all safe to share', () => {
  const names = appFiles(APP).map(f => f.name);
  assert.ok(names.includes('server.js') && names.includes('index.html'));
  for (const n of names) assert.match(n, /\.(js|html|css|md|vbs|bat|command|ico|icns|woff2|mp3|txt)$|^art\/[a-z0-9-]+\.webp$/i, `${n} has an unexpected type`);
  assert.ok(!names.some(n => n.startsWith('art/src/')), 'originals and local previews stay out');
  assert.ok(!names.some(n => /\.json$|\.log$|\.bak$|keystore/i.test(n)), 'no settings, logs or keys');
});

test('share copy: theme paintings are included, originals and local concepts stay out', () => {
  const dir = tmp();
  for (const f of ['art/isekai-dark.webp', 'art/src/isekai-dark.png', 'art/src/preview.html', 'art/src/concepts/script.js', 'attachments/personal.webp', 'personal.webp']) put(dir, f);
  assert.deepEqual(appFiles(dir).map(f => f.name), ['art/isekai-dark.webp']);
});

test('share copy: the Mac launcher unzips as runnable', () => {
  const buf = zip([{ name: 'Session Switcher.command', data: Buffer.from('#!/bin/sh\n') }, { name: 'app.js', data: Buffer.from('x') }]);
  const modes = {};
  for (let i = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); i !== -1; i = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), i + 4)) {
    const nameLen = buf.readUInt16LE(i + 28);
    modes[buf.toString('utf8', i + 46, i + 46 + nameLen)] = (buf.readUInt32LE(i + 38) >>> 16) & 0o777;
  }
  assert.equal(modes['Session Switcher.command'], 0o755);
  assert.equal(modes['app.js'], 0o644);
});

/* ---------- the file viewer never opens sign-in files or private folders ---------- */
const files = require('../lib/files');

test('file viewer: sign-in files and keys are refused everywhere', () => {
  const home = os.homedir();
  const project = path.join(home, 'Projects', 'Demo');
  for (const p of [
    path.join(home, '.codex', 'auth.json'),
    path.join(home, '.codex-work', 'auth.json'),
    path.join(home, '.claude', '.credentials.json'),
    path.join(home, '.claude-personal', '.credentials.json'),
    path.join(project, 'deploy.pem'),
    path.join(project, 'auth.json'),
    path.join(home, '.ssh', 'id_ed25519'),
  ]) assert.equal(files.allowed(p, project), false, p);
});

test('file viewer: the project, the user folder and Claude/Codex folders open', () => {
  const home = os.homedir();
  const project = path.join(home, 'Projects', 'Demo');
  for (const p of [path.join(project, 'README.md'), path.join(home, 'Documents', 'notes.md'), path.join(home, '.claude', 'CLAUDE.md'), path.join(home, '.codex', 'AGENTS.md')]) {
    assert.equal(files.allowed(p, project), true, p);
  }
  for (const p of [path.join(home, '.ssh', 'config'), path.join(home, '.aws', 'credentials'), path.join(home, 'Documents', '.hidden', 'x.txt')]) {
    assert.equal(files.allowed(p, project), false, `${p} is a private folder`);
  }
});

test('file viewer: folders anywhere on the computer open, but not other people’s or key folders', () => {
  const home = os.homedir(), users = path.dirname(home);
  const project = path.join(home, 'Projects', 'Demo');
  const win = process.platform === 'win32';
  for (const p of [win ? 'C:\\Sites\\my-site\\index.html' : '/opt/sites/my-site/index.html', win ? 'D:\\Games\\Tavern' : '/srv/games/tavern', win ? 'C:\\Windows\\win.ini' : '/etc/hosts', path.join(users, win ? 'Public' : 'Shared', 'notes.txt')]) {
    assert.equal(files.allowed(p, project), true, `${p} is elsewhere on the computer`);
  }
  for (const p of [path.join(users, 'someone-else', 'Documents', 'diary.md'), path.join(users, 'someone-else'), win ? 'D:\\Backup\\.ssh\\config' : '/srv/backup/.ssh/config', path.join(project, '.aws', 'config'), win ? 'D:\\Backup\\auth.json' : '/srv/backup/auth.json']) {
    assert.equal(files.allowed(p, project), false, `${p} is private`);
  }
  // A chat in the user folder itself doesn't open its private places.
  assert.equal(files.allowed(path.join(home, 'AppData', 'Roaming', 'x', 'Cookies'), home), false, 'AppData, from a chat in the user folder');
  assert.equal(files.allowed(path.join(home, '.config', 'gh', 'hosts.yml'), home), false, 'a hidden folder, from a chat in the user folder');
  assert.equal(files.allowed(path.join(home, 'Documents', 'notes.md'), home), true);
});

test('file viewer: a network path never opens, and isn’t even looked up (that would hand the server your sign-in)', () => {
  const project = path.join(os.homedir(), 'Projects', 'Demo');
  const t0 = Date.now();
  for (const p of ['\\\\attacker.example\\share\\pic.png', '//attacker.example/share/pic.png', '\\\\?\\C:\\Windows\\win.ini', '\\\\.\\PhysicalDrive0', '\\\\attacker.example\\share']) {
    assert.equal(files.allowed(p, project), false, p);
  }
  assert.ok(Date.now() - t0 < 500, 'answered at once, without reaching for the network');
  // Refused on Windows. On a Mac or Linux neither is a network path (a backslash is part of a name, and
  // //host/share is just /host/share), so there each is a file that isn't there.
  const refused = e => e.status === 403 || (process.platform !== 'win32' && e.status === 404);
  assert.throws(() => files.readEntry(project, '\\\\attacker.example\\share\\pic.png'), refused);
  assert.throws(() => files.readEntry(project, '//attacker.example/share/pic.png'), refused, 'the forward-slash way');
  assert.throws(() => files.locate(project, 'file://attacker.example/share/pic.png'), e => e.status === 403 || e.status === 404, 'a file:// link to a server either');
});

test('file viewer: a link written /C:/Users/… (Codex’s way) means C:\\Users\\…, not C:\\C:\\Users\\…', () => {
  const zip = 'C:/Users/me/OneDrive/Documents/Rebirth World/site.zip';
  for (const raw of [`/${zip}`, `</${zip}>`, `\\${zip.replace(/\//g, '\\')}`, `//${zip}`, `file:///${zip}`, `/${zip.replace(/ /g, '%20')}`, `/${zip.replace(':', '%3A')}`, `/${zip}#L12C3`, `/${zip}:12`]) {
    assert.match(files.clean(raw, 'win32'), /^C:[\\/]Users[\\/]me[\\/]OneDrive[\\/]Documents[\\/]Rebirth World[\\/]site\.zip$/, raw);
  }
  assert.equal(files.clean('/C:/Users/me/a.md', 'darwin'), '/C:/Users/me/a.md', 'on a Mac it could be a real folder');
  for (const kept of ['\\\\server\\share\\a.md', '//server/share/a.md', '\\\\?\\C:\\a.md', '/Users/me/a.md', 'src/a.md']) assert.equal(files.clean(kept, 'win32'), kept, kept);
  if (process.platform !== 'win32') return;
  assert.equal(files.resolve('D:\\chat', '/C:/Users/me/a.md'), 'C:\\Users\\me\\a.md');
  // Written this way it's the same place, so the same rules apply: this is not a way round them.
  const home = os.homedir().replace(/\\/g, '/');
  assert.throws(() => files.readEntry('D:\\chat', `/${home}/.ssh/id_rsa`), e => e.status === 403, 'keys stay closed');
  assert.throws(() => files.locate('D:\\chat', `/${home}/AppData/Roaming/x/Cookies`), e => e.status === 403, 'AppData stays closed');
});

/* ---------- phone pairing ---------- */
const { createRemote } = require('../lib/remote');
const remote = () => createRemote({ dataDir: tmp(), appDir: tmp(), version: 'test', getPrefs: () => ({}), handle: () => {} });
const reqWith = cookie => ({ headers: { cookie: `sw_device=${cookie}` }, socket: { remoteAddress: '127.0.0.1' } });

test('pairing: a code works once, and only for the phone that used it', () => {
  const r = remote();
  const { code } = r.startPairing();
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.ok(r.pair('WRONGCDE', 'Phone').error, 'a wrong code is refused');
  const ok = r.pair(code.toLowerCase(), 'Pixel', '10.0.0.5');
  assert.ok(ok.cookie && !ok.error, 'the right code pairs (in any case)');
  assert.ok(r.pair(code, 'Another').error, 'the code can’t be used twice');
  assert.equal(r.deviceFor(reqWith(ok.cookie)).name, 'Pixel');
  const [id, secret] = ok.cookie.split('.');
  assert.equal(r.deviceFor(reqWith(`${id}.${secret.slice(0, -2)}xx`)), null, 'a changed secret is refused');
  r.forget(id);
  assert.equal(r.deviceFor(reqWith(ok.cookie)), null, 'a removed phone can’t connect');
});

test('pairing: too many wrong codes cancel the code', () => {
  const r = remote();
  const { code } = r.startPairing();
  for (let i = 0; i < 8; i++) r.pair('AAAAAAAA', 'Phone');
  assert.ok(r.pair(code, 'Phone').error, 'after 8 wrong tries even the right code is refused');
});

test('pairing: phone names are cleaned', () => {
  const r = remote();
  const { code } = r.startPairing();
  const ok = r.pair(code, '<img src=x onerror=alert(1)>');
  assert.doesNotMatch(ok.device.name, /[<>=]/);
});

/* ---------- long chats page back without gaps or repeats ---------- */
const { readHistory } = require('../lib/chat');

test('history: paging back through a long chat returns every message once, in order', async () => {
  const file = path.join(tmp(), 'chat.jsonl');
  const lines = [];
  const t0 = Date.parse('2026-10-01T10:00:00Z');
  for (let i = 0; i < 150; i++) {
    lines.push(JSON.stringify({ type: 'user', uuid: `u${i}`, timestamp: new Date(t0 + i * 60000).toISOString(), message: { role: 'user', content: `question ${i}` } }));
    lines.push(JSON.stringify({ type: 'assistant', uuid: `a${i}`, timestamp: new Date(t0 + i * 60000 + 30000).toISOString(), message: { id: `msg_${i}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: `answer ${i}` }] } }));
  }
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const seen = [];
  let cursor = null, pages = 0;
  do {
    const r = await readHistory(file, { cursor, limit: 40 });
    seen.unshift(...r.items);
    cursor = r.cursor; pages++;
    assert.ok(pages < 20, 'paging must end');
  } while (cursor);
  const texts = seen.map(it => (it.kind === 'user' ? it.text : it.blocks.map(b => b.text).join('')));
  assert.equal(texts.length, 300);
  assert.deepEqual(texts.slice(0, 4), ['question 0', 'answer 0', 'question 1', 'answer 1']);
  assert.equal(new Set(texts).size, 300, 'no message twice');
  assert.equal(texts.at(-1), 'answer 149');
});

/* ---------- the page's scripts share one scope: no name may be declared twice ---------- */
test('page scripts: every ui/ file is loaded, and no top-level name is declared twice', () => {
  const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  const loaded = [...html.matchAll(/<script src="\/(ui\/[a-z0-9-]+\.js)"><\/script>/g)].map(m => m[1]);
  // (An audio worklet, *-worklet.js, runs in the audio thread: it's loaded with audioWorklet.addModule, never as a
  // page script.)
  const present = fs.readdirSync(path.join(APP, 'ui')).filter(f => f.endsWith('.js') && !f.endsWith('-worklet.js')).map(f => `ui/${f}`);
  assert.deepEqual([...loaded].sort(), [...present].sort(), 'index.html loads exactly the files in ui/');
  const seen = new Map();
  const decl = /^(?:async\s+)?function\s*\*?\s*([\w$]+)|^(?:const|let|var|class)\s+([\w$]+)/;
  for (const f of ['theme.js', ...loaded]) {
    fs.readFileSync(path.join(APP, f), 'utf8').split('\n').forEach((line, i) => {
      const m = line.match(decl);
      if (!m) return;
      const name = m[1] || m[2];
      assert.ok(!seen.has(name), `${name} is declared in both ${seen.get(name)} and ${f}:${i + 1}; the later one would silently replace the earlier`);
      seen.set(name, `${f}:${i + 1}`);
    });
  }
});

// Text goes to the clipboard through copyText (ui/base.js), which falls back where the clipboard is refused (a phone
// on plain http, a desktop app that refuses the permission) and says so honestly. A direct
// navigator.clipboard.writeText throws on a phone, and its "Copied." toast can come when nothing was copied.
// Lite's pages do the same through liteCopy (ui-lite/core.js).
test('page scripts: text is copied through copyText (Lite: liteCopy), never navigator.clipboard.writeText directly', () => {
  const direct = [];
  for (const [dir, helper] of [['ui', 'base.js'], ['ui-lite', 'core.js']]) {
    for (const f of fs.readdirSync(path.join(APP, dir)).filter(x => x.endsWith('.js') && x !== helper)) {
      fs.readFileSync(path.join(APP, dir, f), 'utf8').split('\n').forEach((line, i) => { if (/clipboard\s*\.\s*writeText\b/.test(line)) direct.push(`${dir}/${f}:${i + 1}`); });
    }
  }
  assert.deepEqual(direct, [], 'use copyText(text, message) (Lite: liteCopy(text)) instead');
});

/* ---------- Codex's code review, read into findings ---------- */
const { parseReview } = require('../lib/codex');

test('review: Codex’s real review text becomes a summary and findings', () => {
  // Exactly what Codex returned for a cart total that skipped its last item.
  const text = 'The loop introduces an off-by-one error that drops the last cart item. Direct execution confirmed incorrect totals and averages for single-item and multi-item carts.\n\nReview comment:\n\n- [P1] Include the last item when calculating the total — C:\\Users\\demo\\AppData\\Local\\Temp\\review-demo\\cart.js:4-4\n  For any nonempty cart, the new loop bound skips the last item, undercounting both `total()` and `average()`. Restore `i < items.length` so every item contributes before applying the discount.\n';
  const r = parseReview(text);
  assert.match(r.overall, /^The loop introduces an off-by-one error/);
  assert.equal(r.findings.length, 1);
  const f = r.findings[0];
  assert.equal(f.priority, 'P1');
  assert.equal(f.title, 'Include the last item when calculating the total');
  assert.equal(f.file, 'C:\\Users\\demo\\AppData\\Local\\Temp\\review-demo\\cart.js');
  assert.deepEqual([f.start, f.end], [4, 4]);
  assert.match(f.body, /^For any nonempty cart/);
});

test('review: several findings, ranges, and findings without a place', () => {
  const r = parseReview('Two problems.\n\nFull review comments:\n\n- [P0] Guard against a missing token — /srv/app/auth.js:10-18\n  The handler reads `req.token.id`\n  before checking it exists.\n\n- [P3] Prefer a named constant\n  Magic number 86400.\n');
  assert.equal(r.overall, 'Two problems.');
  assert.equal(r.findings.length, 2);
  assert.deepEqual([r.findings[0].priority, r.findings[0].file, r.findings[0].start, r.findings[0].end], ['P0', '/srv/app/auth.js', 10, 18]);
  assert.equal(r.findings[0].body, 'The handler reads `req.token.id`\nbefore checking it exists.');
  assert.deepEqual([r.findings[1].priority, r.findings[1].title, r.findings[1].file], ['P3', 'Prefer a named constant', null]);
});

/* ---------- one conversation, two assistants: titles show what you wrote ---------- */
const { ownText } = require('../lib/shared');
const { readMeta } = require('../lib/sessions');

test('shared context: titles, previews and the board show only what you wrote', () => {
  const shared = '<shared-context items="2">\nYou and Codex share this chat; the user sees you both. Since your last message:\n\nCodex:\nHere it is.\n</shared-context>\n\n';
  assert.equal(ownText(`${shared}Use that art in the patch notes.`), 'Use that art in the patch notes.');
  assert.equal(ownText('<shared-context items="3">\nClaude:\nA preview cut off in the mid'), '', 'a cut-off preview has nothing of yours');
  assert.equal(ownText('Plain message, <shared-context> mentioned later.'), 'Plain message, <shared-context> mentioned later.');
  const file = path.join(tmp(), 'chat.jsonl');
  const line = (text, i) => JSON.stringify({ type: 'user', uuid: `u${i}`, cwd: 'C:\\Projects\\Demo', timestamp: new Date(Date.UTC(2026, 9, 9, 10, i)).toISOString(), message: { role: 'user', content: text } });
  fs.writeFileSync(file, [line(`${shared}Plan the 1.4 release.`, 0), line(`${shared}Now write the notes.`, 1)].join('\n') + '\n');
  const meta = readMeta(file, fs.statSync(file));
  assert.equal(meta.firstPrompt, 'Plan the 1.4 release.');
  assert.equal(meta.autoTitle, 'Plan the 1.4 release.');
  assert.equal(meta.lastPrompt, 'Now write the notes.');
});

/* ---------- out of usage ---------- */
const { translate } = require('../lib/chat');

test('limits: running out becomes a notice and an offer to carry on; nearly out is just a notice', () => {
  const resets = Math.floor(Date.parse('2026-10-09T15:36:00Z') / 1000);
  const out = translate({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: resets } }, {});
  assert.equal(out.length, 2);
  assert.equal(out[0].kind, 'notice');
  assert.match(out[0].text, /reached your 5-hour limit/);
  assert.deepEqual(out[1], { kind: 'limit', which: 'five_hour', resetsAt: '2026-10-09T15:36:00.000Z' });
  const warn = translate({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.91 } }, {});
  assert.deepEqual(warn.map(x => x.kind), ['notice']);
  assert.match(warn[0].text, /close to your weekly limit on this account \(91% used\)/);
  assert.deepEqual(translate({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }, {}), []);
  // The warning comes with every request: shown once, then again only 10% further on.
  const st = {}, w = u => translate({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: u } }, st).length;
  assert.deepEqual([w(0.64), w(0.65), w(0.66), w(0.71), w(0.72)], [1, 0, 0, 1, 0]);
  assert.ok(translate({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day' } }, st).length >= 1, 'reaching the limit always shows');
});

/* ---------- rules and tools for both ---------- */
const rules = require('../lib/rules');

test('deleting a folder with read-only files in it, the way the installed app has to', { skip: process.platform !== 'win32' ? 'a Windows matter' : false }, () => {
  require('../lib/electron-node');
  const dir = tmp();
  const f = put(dir, 'objects/ab/cd', 'x');
  fs.chmodSync(f, 0o444);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(fs.existsSync(dir), false);
  // What it's refused for other reasons is still refused, and a link's target isn't touched.
  const target = tmp(), kept = put(target, 'keep.txt', 'keep');
  fs.chmodSync(kept, 0o444);
  const outer = tmp();
  fs.symlinkSync(target, path.join(outer, 'link'), 'junction');
  put(outer, 'ro.txt', 'x'); fs.chmodSync(path.join(outer, 'ro.txt'), 0o444);
  assert.equal(fs.statSync(kept).mode & 0o200, 0, 'what a link points at stays read-only');
  fs.chmodSync(kept, 0o666);
  fs.rmSync(outer, { recursive: true, force: true });
  assert.ok(fs.existsSync(kept), 'and it’s still there');
});

test('a Gemini chat in a terminal: its own program, its folder, its conversation', () => {
  const sys = require('../lib/system');
  const s = sys.agyLaunchScript('C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe', 'C:\\My Projects\\Rebirth', 'abc-123', 'Gemini - Lore book');
  if (process.platform === 'win32') {
    assert.match(s, /cd \/d "C:\\My Projects\\Rebirth"/);
    assert.match(s, /agy\.exe"? --conversation abc-123/);
    assert.match(sys.agyManualCommand('C:\\Program Files\\agy\\agy.exe', 'C:\\My Projects\\Rebirth', 'abc-123'), /^Set-Location 'C:\\My Projects\\Rebirth'; & 'C:\\Program Files\\agy\\agy\.exe' --conversation abc-123$/);
  } else assert.match(s, /--conversation abc-123/);
});

test('search: Codex’s and Gemini’s chats are found too', () => {
  const { searchOthers, mergeHits } = require('../lib/chatsearch');
  const projects = [
    { name: 'Rebirth', cwd: 'C:\\Rebirth', sessions: [
      { id: 'c1', title: 'Portrait redo', firstPrompt: 'Redo all of our portraits', lastPrompt: 'The elf again', provider: 'codex', updated: 5 },
      { id: 'g1', title: 'Lore book', firstPrompt: 'Write the lore', provider: 'gemini', updated: 4 },
      { id: 'm1', title: 'Portrait notes', firstPrompt: 'Portrait', updated: 3 },
    ] },
    { name: 'Vampire', cwd: 'C:\\Vampire', sessions: [{ id: 'c2', title: 'Night scene', firstPrompt: 'portraits at night', provider: 'codex', updated: 9 }] },
  ];
  const ids = q => searchOthers(projects, q).map(h => h.id);
  assert.deepEqual(ids('portrait').sort(), ['c1', 'c2'], 'not Claude’s own: those are found already');
  assert.deepEqual(ids('lore'), ['g1']);
  assert.deepEqual(ids('rebirth elf'), ['c1'], 'all the words, anywhere in what’s known of it');
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids('nothing like this'), []);
  const hit = searchOthers(projects, 'elf')[0];
  assert.equal(hit.folder, 'Rebirth');
  assert.equal(hit.cwd, 'C:\\Rebirth');
  assert.match(hit.snippet, /The elf again/);
  assert.equal(searchOthers(projects, 'portrait redo')[0].inTitle, true);
  // Mixed in with the others, those matching in their names first.
  const merged = mergeHits([{ id: 'x', inTitle: false, count: 7 }, { id: 'y', inTitle: true, count: 1 }], [{ id: 'c1', inTitle: true, count: 3 }, { id: 'y', inTitle: true, count: 9 }], 3);
  assert.deepEqual(merged.map(h => h.id), ['c1', 'y', 'x'], 'each once, and within the limit');
  // In what they said, once it's been read.
  const textOf = id => (id === 'c1' ? { full: 'We painted the elf with a silver lantern at dusk.' } : id === 'c2' ? { head: 'a start', tail: 'the very end of a silver thing' } : null);
  assert.deepEqual(searchOthers(projects, 'lantern', textOf).map(h => h.id), ['c1']);
  assert.match(searchOthers(projects, 'lantern', textOf)[0].snippet, /silver lantern at dusk/);
  assert.deepEqual(searchOthers(projects, 'silver', textOf).map(h => h.id).sort(), ['c1', 'c2'], 'the end of a long one too');
  assert.equal(searchOthers(projects, 'silver rebirth', textOf)[0].id, 'c1', 'words in its text and in its folder');
  // A partner's words are found under the chat it belongs to.
  const { underLeads, bothProgress } = require('../lib/chatsearch');
  assert.deepEqual(underLeads([{ id: 'PARTNER-1', inTitle: true, count: 2 }, { id: 'other', inTitle: true, count: 1 }], new Map([['partner-1', 'lead-1']])), [{ id: 'lead-1', inTitle: false, count: 2 }, { id: 'other', inTitle: true, count: 1 }]);
  assert.deepEqual(bothProgress({ done: 3, total: 4, ready: false }, { done: 2, total: 2, ready: true }), { done: 5, total: 6, ready: false });
  assert.equal(bothProgress({ done: 1, total: 1, ready: true }, { done: 0, total: 0, ready: true }).ready, true);
});

test('self-check: a failure is itself, the same each night, once', () => {
  const { readFailures } = require('../lib/selfcheck');
  const out = [
    '— logic and server checks',
    '✔ fine (1.2ms)',
    '✖ a test that fails (3.0122ms)',
    '✖ failing tests:',
    'test at tests\\x.test.js:1:1',
    '✖ a test that fails (3.0122ms)',
    '— chat',
    '  ✔ fine',
    '  ✖ a check  (some detail (with brackets))',
    'not ok 3 - another way of saying it',
  ].join('\r\n');
  assert.deepEqual(readFailures(out), ['logic and server checks: a test that fails', 'chat: a check  (some detail (with brackets))', 'logic: another way of saying it']);
  assert.deepEqual(readFailures('— logic and server checks\n✖ a test that fails (9.5ms)'), ['logic and server checks: a test that fails'], 'the same next time, however long it took');
  assert.deepEqual(readFailures(''), []);
});

test('an .asar file in a project is a file, as it is outside the installed app', () => {
  require('../lib/electron-node');
  assert.equal(process.noAsar, true);
  const dir = tmp(), f = put(dir, 'dist/app.asar', 'not really one');
  assert.equal(fs.statSync(f).isFile(), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rules: Gemini’s own file for every project, and its tools', () => {
  const dir = tmp();
  const user = rules.rulesPaths({ claudeDir: path.join(dir, '.claude'), codexHome: path.join(dir, '.codex'), geminiHome: path.join(dir, '.gemini') });
  assert.equal(user.gemini, path.join(dir, '.gemini', 'GEMINI.md'));
  rules.writeRules(user, 'Be brief.', ['gemini']);
  assert.equal(rules.readRules(user).gemini.text, 'Be brief.\n');
  assert.equal(rules.readRules(rules.rulesPaths({ claudeDir: path.join(dir, '.claude'), codexHome: path.join(dir, '.codex') })).gemini, null, 'no folder of its own known, no file');
  assert.equal(path.basename(rules.rulesPaths({ cwd: dir }).gemini), 'GEMINI.md', 'and a project’s, read but not written by Save');
  // As `agy mcp add` writes them.
  const file = path.join(dir, 'mcp_config.json');
  assert.deepEqual(rules.geminiServers(file), [], 'none yet');
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { Studio: { command: 'cmd.exe', args: ['/c', 'x.bat'], disabled: false, env: { A: 'b' } }, Web: { serverUrl: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc' }, disabled: true } } }));
  const list = rules.geminiServers(file);
  assert.deepEqual(list.map(x => [x.name, x.enabled]), [['Studio', true], ['Web', false]]);
  assert.equal(rules.view(list[1].spec).url, 'https://x.example/mcp');
  assert.deepEqual(rules.view(list[1].spec).headerNames, ['Authorization'], 'names, never values');
  assert.equal(list[0].spec.disabled, undefined);
  const rows = rules.merged([{ name: 'Studio', scope: 'user', spec: { command: 'x' } }], [], list);
  assert.deepEqual(rows.map(r => [r.name, !!r.claude, !!r.codex, !!r.gemini]), [['Studio', true, false, true], ['Web', false, false, true]]);
  // To Gemini: flags first, and -- keeps a command's own flags its own.
  assert.deepEqual(rules.forGemini({ command: 'uvx', args: ['-y', 'blender-mcp'], env: { PORT: '9876' } }, 'Blender').args, ['mcp', 'add', '--env', 'PORT=9876', 'Blender', '--', 'uvx', '-y', 'blender-mcp']);
  assert.deepEqual(rules.forGemini({ type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc' } }, 'Web').args, ['mcp', 'add', '--header', 'Authorization: Bearer abc', 'Web', 'https://x.example/mcp']);
  assert.match(rules.forGemini({ command: 'node', args: ['repl.js'], env: { CODEX_HOME: 'C:\\x' } }, 'Own').why, /part of Codex/);
  assert.match(rules.forGemini({ command: 'node', cwd: 'C:\\tools' }, 'There').why, /folder of its own/);
  assert.match(rules.forGemini({ url: 'https://x.example/mcp', bearer_token_env_var: 'X' }, 'Tok').why, /setting Gemini can’t read/);
  assert.match(rules.forGemini({ command: 'x' }, '-oops').why, /dash/);
  // And from Gemini to the others.
  assert.deepEqual(rules.forClaude(list[0].spec), { value: { type: 'stdio', command: 'cmd.exe', args: ['/c', 'x.bat'], env: { A: 'b' } } });
  assert.deepEqual(rules.forCodex(list[0].spec), { value: { command: 'cmd.exe', args: ['/c', 'x.bat'], env: { A: 'b' } } });
});

test('rules: one text saved to CLAUDE.md and AGENTS.md; the two compared', () => {
  const dir = tmp();
  const paths = rules.rulesPaths({ cwd: dir });
  assert.deepEqual([path.basename(paths.claude), path.basename(paths.codex)], ['CLAUDE.md', 'AGENTS.md']);
  let r = rules.readRules(paths);
  assert.equal(r.claude.exists || r.codex.exists, false);
  put(dir, 'CLAUDE.md', '# Rules\n\nRun the tests.\n');
  r = rules.readRules(paths);
  assert.equal(r.same, false, 'only one exists');
  rules.writeRules(paths, '# Rules\r\n\r\nRun the tests.');
  r = rules.readRules(paths);
  assert.equal(r.same, true);
  assert.equal(fs.readFileSync(paths.codex, 'utf8'), '# Rules\r\n\r\nRun the tests.\n', 'written as typed, with a final newline');
  rules.writeRules(paths, 'Only Claude', ['claude']);
  assert.equal(rules.readRules(paths).same, false);
  assert.throws(() => rules.writeRules(paths, 'x'.repeat(300 * 1024)), /256 KB/);
  const user = rules.rulesPaths({ claudeDir: path.join(dir, '.claude'), codexHome: path.join(dir, '.codex') });
  assert.equal(user.claude, path.join(dir, '.claude', 'CLAUDE.md'));
  assert.equal(user.codex, path.join(dir, '.codex', 'AGENTS.md'));
});

test('tools: both lists side by side, settings by name only (never their values)', () => {
  const dir = tmp(), proj = path.join(dir, 'proj');
  fs.mkdirSync(proj);
  const claudeJson = put(dir, '.claude.json', JSON.stringify({
    mcpServers: { latitude: { type: 'http', url: 'https://mcp.example.com/mcp' } },
    projects: { [proj]: { mcpServers: { local1: { command: 'npx', args: ['local-mcp'], env: { SECRET_TOKEN: 'hunter2' } } } } },
  }));
  put(proj, '.mcp.json', JSON.stringify({ mcpServers: { shared: { command: 'uvx', args: ['shared-mcp'] } } }));
  const claude = rules.claudeServers(claudeJson, proj);
  assert.deepEqual(claude.map(x => `${x.name}:${x.scope}`), ['latitude:user', 'local1:local', 'shared:project']);
  const codex = rules.codexServers([{ name: 'Blender', enabled: true, transport: { type: 'stdio', command: 'uvx', args: ['blender-mcp'], env: { BLENDER_PATH: 'C:\\Blender' } } }, { name: 'latitude', enabled: false, transport: { type: 'streamable_http', url: 'https://mcp.example.com/mcp' } }]);
  const rows = rules.merged(claude, codex);
  assert.deepEqual(rows.map(r => `${r.name}:${!!r.claude}:${!!r.codex}`), ['Blender:false:true', 'latitude:true:true', 'local1:true:false', 'shared:true:false']);
  const shown = JSON.stringify(rows);
  assert.ok(!shown.includes('hunter2') && !shown.includes('C:\\\\Blender'), 'no setting values');
  assert.deepEqual(rows.find(r => r.name === 'local1').claude.envNames, ['SECRET_TOKEN']);
  assert.equal(rows.find(r => r.name === 'latitude').codex.enabled, false);
});

test('tools: what can be copied across, and why not', () => {
  assert.deepEqual(rules.forCodex({ command: 'uvx', args: ['blender-mcp'], env: { PORT: '9876' } }), { value: { command: 'uvx', args: ['blender-mcp'], env: { PORT: '9876' } } });
  assert.deepEqual(rules.forCodex({ type: 'http', url: 'https://x.example/mcp' }), { value: { url: 'https://x.example/mcp' } });
  assert.match(rules.forCodex({ type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc' } }).why, /headers/);
  assert.deepEqual(rules.forClaude({ type: 'stdio', command: 'uvx', args: ['roblox-mcp'] }), { value: { type: 'stdio', command: 'uvx', args: ['roblox-mcp'] } });
  assert.deepEqual(rules.forClaude({ type: 'streamable_http', url: 'https://x.example/mcp', bearer_token_env_var: 'X_TOKEN' }), { value: { type: 'http', url: 'https://x.example/mcp', headers: { Authorization: 'Bearer ${X_TOKEN}' } } });
  assert.match(rules.forClaude({ command: 'node', args: ['repl.js'], env: { CODEX_HOME: 'C:\\x' } }).why, /part of Codex/);
  assert.match(rules.forClaude({ command: 'node', args: ['x.js'], cwd: 'C:\\tools' }).why, /folder of its own/);
  assert.ok(rules.NAME.test('Roblox_Studio') && !rules.NAME.test('bad.name') && !rules.NAME.test('a b'));
  assert.equal(rules.runnable(process.platform === 'win32' ? 'C:\\x\\claude.exe' : '/usr/local/bin/claude'), true);
  if (process.platform === 'win32') assert.equal(rules.runnable('C:\\x\\claude.cmd'), false, 'a .cmd needs a shell');
});

/* ---------- @ mentions: a project's files ---------- */
const { listFiles } = require('../lib/filelist');

test('mentions: a git project lists what git knows about, new files too, never ignored ones', async () => {
  const dir = repo();
  put(dir, '.gitignore', 'secret.env\nbuild/\n');
  put(dir, 'src/app.js'); put(dir, 'README.md'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  put(dir, 'src/new file.js'); put(dir, 'secret.env'); put(dir, 'build/out.js');
  const files = await listFiles(dir);
  assert.deepEqual([...files].sort(), ['.gitignore', 'README.md', 'src/app.js', 'src/new file.js']);
});

test('mentions: without git, a walk that skips package and build folders', async () => {
  const dir = tmp();
  put(dir, 'index.html'); put(dir, 'js/main.js'); put(dir, 'node_modules/x/index.js'); put(dir, 'dist/bundle.js'); put(dir, '.cache/x');
  assert.deepEqual([...(await listFiles(dir))].sort(), ['index.html', 'js/main.js']);
});

test('mentions: lists are kept for the last few folders only, the one used longest ago going first', async () => {
  const { cached } = require('../lib/filelist');
  const dirs = Array.from({ length: 10 }, (_, i) => { const d = tmp(); put(d, `f${i}.txt`); return d; });
  for (const d of dirs) await listFiles(d);
  await listFiles(dirs[2]);   // used again: kept
  await listFiles(dirs[9]);
  const kept = cached();
  assert.equal(kept.length, 8);
  assert.ok(kept.includes(dirs[2]) && kept.includes(dirs[9]));
  assert.ok(!kept.includes(dirs[0]) && !kept.includes(dirs[1]), 'the ones used longest ago went');
  assert.deepEqual(await listFiles(dirs[0]), ['f0.txt'], 'and are listed again when asked for');
});

/* ---------- what a reply changed, and undoing it ---------- */
const snaps = require('../lib/snapshots');

test('snapshots: see what changed between two moments, without touching git’s own state', async () => {
  const dir = repo();
  put(dir, '.gitignore', 'secret.env\n');
  put(dir, 'a.js', 'one\n'); put(dir, 'b.js', 'keep\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  put(dir, 'staged.js', 'mine\n'); gitIn(dir, 'add', 'staged.js');           // you've staged something
  const top = await snaps.topOf(dir);
  // By real names: a temp folder can have two (/var is /private/var on a Mac; Windows has 8.3 names).
  assert.equal(fs.realpathSync.native(top).toLowerCase(), fs.realpathSync.native(dir).toLowerCase());
  const headBefore = gitIn(dir, 'rev-parse', 'HEAD'), indexBefore = gitIn(dir, 'diff', '--cached', '--name-only');
  const before = await snaps.snapshot(top);
  // "The reply": edits a.js, adds c.js, deletes b.js, writes an ignored file.
  put(dir, 'a.js', 'one\ntwo\n'); put(dir, 'c.js', 'new\n'); fs.rmSync(path.join(dir, 'b.js')); put(dir, 'secret.env', 'TOKEN=x');
  const after = await snaps.snapshot(top);
  const ch = await snaps.changes(top, before, after);
  assert.deepEqual(ch.map(c => `${c.status}:${c.path}:${c.add}:${c.del}`).sort(), ['added:c.js:1:0', 'changed:a.js:1:0', 'deleted:b.js:0:1']);
  assert.match(await snaps.diff(top, before, after, 'a.js'), /^\+two$/m);
  assert.equal(gitIn(dir, 'rev-parse', 'HEAD'), headBefore, 'no commits made');
  assert.equal(gitIn(dir, 'diff', '--cached', '--name-only'), indexBefore, 'what you staged is as it was');
  assert.equal(await snaps.topOf(tmp()), null, 'not a git project');
});

test('snapshots: an edit that keeps a file’s size, in the same second git last wrote its index, is still seen', async () => {
  // Git can only tell such an edit by reading the file, and it knows to read it by comparing the file's
  // time with the index's. A race copy's files are written right after the copy's index, so this is
  // how a quick same-size change ("0.15" to "0.10") could go missing (seen on a Mac).
  const dir = repo();
  const f = put(dir, 'rally.lua', 'bonus = 0.15\n');
  const T = new Date(Math.floor(Date.now() / 1000) * 1000 - 5000);
  fs.utimesSync(f, T, T);
  gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  fs.utimesSync(path.join(dir, '.git', 'index'), T, T);     // the index written in that same second
  const before = await snaps.snapshot(dir);
  fs.writeFileSync(f, 'bonus = 0.10\n'); fs.utimesSync(f, T, T);   // same size, same time
  await new Promise(r => setTimeout(r, 1100));             // and the snapshot a second or more later
  const after = await snaps.snapshot(dir);
  assert.deepEqual((await snaps.changes(dir, before, after)).map(c => c.path), ['rally.lua']);
});

// (Compared without line endings: a restored file comes back the way git checks files out on this
// machine, which with core.autocrlf on Windows means CRLF.)
const readLF = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
test('snapshots: undo puts back exactly what the reply changed; later edits are kept unless you insist', async () => {
  const dir = repo();
  put(dir, 'a.js', 'one\n'); put(dir, 'b.js', 'keep\n'); put(dir, 'd.js', 'd\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  const top = await snaps.topOf(dir);
  const before = await snaps.snapshot(top);
  put(dir, 'a.js', 'one\ntwo\n'); put(dir, 'c.js', 'new\n'); fs.rmSync(path.join(dir, 'b.js')); put(dir, 'd.js', 'd2\n');
  const after = await snaps.snapshot(top);
  put(dir, 'd.js', 'd3 (you edited it after)\n');
  const files = (await snaps.changes(top, before, after)).map(c => c.path);
  const r = await snaps.restore(top, before, after, files);
  assert.deepEqual(r.restored.sort(), ['a.js', 'b.js', 'c.js']);
  assert.deepEqual(r.skipped, [{ path: 'd.js', why: 'changed since' }]);
  assert.equal(readLF(path.join(dir, 'a.js')), 'one\n');
  assert.equal(readLF(path.join(dir, 'b.js')), 'keep\n', 'a deleted file comes back');
  assert.ok(!fs.existsSync(path.join(dir, 'c.js')), 'an added file goes');
  assert.equal(readLF(path.join(dir, 'd.js')), 'd3 (you edited it after)\n');
  const forced = await snaps.restore(top, before, after, ['d.js'], { force: true });
  assert.deepEqual(forced.restored, ['d.js']);
  assert.equal(readLF(path.join(dir, 'd.js')), 'd\n');
  assert.deepEqual((await snaps.restore(top, before, after, ['../outside.js'])).skipped, [{ path: '../outside.js', why: 'outside the project' }]);
});

test('a chat: snapshot before your message, its changes when the reply ends, and undo', async () => {
  const { LiveChat } = require('../lib/chat');
  const dir = repo();
  put(dir, 'game.lua', 'rally = 0.15\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  // A chat that never starts Claude Code: just its bookkeeping.
  const chat = new LiveChat({ cfg: {}, account: { id: 'main', name: 'Main' }, cwd: dir, log: () => {} });
  chat.state = 'ready';
  await chat.beforeTurn();
  assert.ok(chat.snap.pending && chat.snap.top, 'a snapshot is taken');
  put(dir, 'game.lua', 'rally = 0.10\n'); put(dir, 'notes.md', 'Rally no longer stacks.\n');
  await chat.afterTurn();
  const ev = chat.buffer.find(e => e.kind === 'changes');
  assert.deepEqual(ev.files.map(f => `${f.status}:${f.path}`).sort(), ['added:notes.md', 'changed:game.lua']);
  assert.match(await chat.turnDiff(ev.turn, 'game.lua'), /^-rally = 0\.15$/m);
  await assert.rejects(chat.turnDiff(ev.turn, 'other.lua'), /wasn’t changed by this reply/);
  const r = await chat.undoTurn(ev.turn);
  assert.deepEqual(r.restored.sort(), ['game.lua', 'notes.md']);
  assert.equal(readLF(path.join(dir, 'game.lua')), 'rally = 0.15\n');
  assert.ok(!fs.existsSync(path.join(dir, 'notes.md')));
  assert.ok(chat.buffer.some(e => e.kind === 'undone' && e.turn === ev.turn));
  // A reply that changes nothing says nothing; a chat outside git never snapshots.
  await chat.beforeTurn(); await chat.afterTurn();
  assert.equal(chat.buffer.filter(e => e.kind === 'changes').length, 1);
  const plain = new LiveChat({ cfg: {}, account: { id: 'main', name: 'Main' }, cwd: tmp(), log: () => {} });
  plain.state = 'ready';
  await plain.beforeTurn();
  assert.equal(plain.snap.pending, null);
});

/* ---------- queued tasks ---------- */
const tasks = require('../lib/tasks');

test('tasks: checked when queued; started on the account with the most room, and only when it has some', () => {
  const projectAt = cwd => (cwd === 'C:\\Proj' ? { cwd: 'C:\\Proj', name: 'Proj', exists: true } : null);
  const accounts = [{ id: 'main', usable: true }, { id: 'work', usable: true }, { id: 'locked', usable: false }];
  const t = tasks.validTask({ cwd: 'C:\\Proj', provider: 'claude', accountId: 'auto', prompt: '  Write the tests  ', when: 'now' }, { projectAt, accounts });
  assert.equal(t.prompt, 'Write the tests');
  assert.equal(t.state, 'queued');
  assert.throws(() => tasks.validTask({ cwd: 'C:\\Elsewhere', prompt: 'x' }, { projectAt, accounts }), /Pick one of your projects/);
  assert.throws(() => tasks.validTask({ cwd: 'C:\\Proj', prompt: '   ' }, { projectAt, accounts }), /Write what the task should do/);
  assert.throws(() => tasks.validTask({ cwd: 'C:\\Proj', prompt: 'x', when: 'at', at: 'soon' }, { projectAt, accounts }), /Pick when/);
  const u = (five, week) => ({ data: { available: true, fiveHour: { used: five }, week: { used: week } } });
  // Auto: the one with the most room (main has 3% left of its week; work has 40%).
  let r = tasks.readyAccount(t, { accounts, usage: { main: u(10, 97), work: u(60, 20) } });
  assert.equal(r.account.id, 'work');
  // Nobody has room: it waits.
  r = tasks.readyAccount(t, { accounts, usage: { main: u(100, 50), work: u(10, 99) } });
  assert.deepEqual(r, { account: null, why: 'room' });
  // A set account waits for that account.
  const onMain = { ...t, accountId: 'main' };
  assert.equal(tasks.readyAccount(onMain, { accounts, usage: { main: u(100, 10), work: u(0, 0) } }).why, 'room');
  // Not before its time.
  const later = { ...t, when: 'at', at: new Date(Date.now() + 3600e3).toISOString() };
  assert.equal(tasks.readyAccount(later, { accounts, usage: {} }).why, 'time');
  // Codex: its own usage.
  const cx = { ...t, provider: 'codex', accountId: 'codex' };
  assert.equal(tasks.readyAccount(cx, { accounts, usage: { codex: u(50, 50) } }).account.id, 'codex');
  assert.equal(tasks.readyAccount(cx, { accounts, usage: { codex: u(99, 10) } }).why, 'room');
  // Finished tasks drop off after a while.
  const old = { ...t, state: 'started', doneAt: new Date(Date.now() - 7 * 3600e3).toISOString() };
  assert.deepEqual(tasks.tidy([t, old]).map(x => x.state), ['queued']);
});

/* ---------- race: two copies, keep one ---------- */
const race = require('../lib/race');

test('race: two copies from where the project is now; keep one, and both copies go', async () => {
  const dir = repo();
  put(dir, 'game/rally.lua', 'bonus = 0.15\nstacks = true\n'); put(dir, 'README.md', 'Game\n');
  gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  put(dir, 'game/wip.lua', 'unfinished\n');                 // uncommitted work comes along
  put(dir, 'staged.txt', 'mine\n'); gitIn(dir, 'add', 'staged.txt');
  const head = gitIn(dir, 'rev-parse', 'HEAD'), branches = gitIn(dir, 'branch', '--list'), staged = gitIn(dir, 'diff', '--cached', '--name-only');
  const r = await race.makeRace(path.join(dir, 'game'));
  assert.ok(race.isRaceDir(r.copies.claude.cwd) && race.isRaceDir(r.copies.codex.cwd));
  assert.equal(path.basename(r.copies.claude.cwd), 'game', 'each copy opens at the same place in the project');
  assert.equal(readLF(path.join(r.copies.codex.path, 'game', 'wip.lua')), 'unfinished\n');
  // Each one works.
  put(r.copies.claude.path, 'game/rally.lua', 'bonus = 0.15\nstacks = false\n');
  put(r.copies.codex.path, 'game/rally.lua', 'bonus = 0.10\nstacks = true\n'); put(r.copies.codex.path, 'game/notes.md', 'why\n');
  const c = await race.copyChanges(r, 'claude'), x = await race.copyChanges(r, 'codex');
  assert.deepEqual(c.files.map(f => f.path), ['game/rally.lua']);
  assert.deepEqual(x.files.map(f => f.path).sort(), ['game/notes.md', 'game/rally.lua']);
  assert.match(await race.copyDiff(r, 'claude', 'game/rally.lua'), /^\+stacks = false$/m);
  assert.equal(readLF(path.join(dir, 'game', 'rally.lua')), 'bonus = 0.15\nstacks = true\n', 'your folder untouched while they work');
  // Keep Claude's.
  const k = await race.keepCopy(r, 'claude');
  assert.equal(k.applied, true);
  assert.equal(readLF(path.join(dir, 'game', 'rally.lua')), 'bonus = 0.15\nstacks = false\n');
  assert.ok(!fs.existsSync(path.join(dir, 'game', 'notes.md')), 'only the kept one’s changes');
  await race.dropRace(r);
  assert.ok(!fs.existsSync(r.dir), 'the copies are gone');
  assert.equal(gitIn(dir, 'worktree', 'list').split('\n').length, 1, 'git forgets them');
  assert.equal(gitIn(dir, 'rev-parse', 'HEAD'), head, 'no commits on your branch');
  assert.equal(gitIn(dir, 'branch', '--list'), branches, 'no branches made');
  assert.equal(gitIn(dir, 'diff', '--cached', '--name-only'), staged, 'what you staged is as it was');
});

test('race: a project reached through another name for its folder still gets its copies right', async () => {
  // Like a Mac's /var (really /private/var) or a Windows short name: a link to the project.
  const dir = repo();
  put(dir, 'game/rally.lua', 'stacks = true\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  const link = path.join(tmp(), 'linked');
  fs.symlinkSync(dir, link, 'junction');
  const r = await race.makeRace(path.join(link, 'game'));
  try {
    assert.ok(race.isRaceDir(r.copies.claude.cwd) && race.isRaceDir(r.copies.codex.cwd), r.copies.claude.cwd);
    assert.equal(path.basename(r.copies.claude.cwd), 'game');
    assert.equal(readLF(path.join(r.copies.claude.cwd, 'rally.lua')), 'stacks = true\n');
  } finally { await race.dropRace(r); }
});

test('race: keeping waits if the project changed since the race began', async () => {
  const dir = repo();
  put(dir, 'a.txt', 'one\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  const r = await race.makeRace(dir);
  put(r.copies.codex.path, 'a.txt', 'codex\n');
  put(dir, 'a.txt', 'you changed it meanwhile\n');
  assert.deepEqual(await race.keepCopy(r, 'codex'), { applied: false, why: 'changed' });
  const forced = await race.keepCopy(r, 'codex', { force: true });
  assert.equal(forced.applied, false);
  assert.equal(forced.why, 'conflict', 'git says what it couldn’t apply, and leaves your edit alone');
  assert.equal(readLF(path.join(dir, 'a.txt')), 'you changed it meanwhile\n');
  assert.ok(!fs.existsSync(path.join(dir, 'a.txt.rej')), 'all or nothing: no leftovers');
  await race.dropRace(r);
  await assert.rejects(race.makeRace(tmp()), /needs a git project/);
});

test('race: split the work keeps both parts at once, or nothing if they touched the same file', async () => {
  const dir = repo();
  put(dir, 'a.txt', 'one\n'); put(dir, 'b.txt', 'two\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  const r = await race.makeRace(dir);
  put(r.copies.claude.path, 'a.txt', 'claude\n');
  put(r.copies.codex.path, 'b.txt', 'codex\n'); put(r.copies.codex.path, 'new.txt', 'added\n');
  const k = await race.keepBoth(r);
  assert.equal(k.applied, true);
  assert.deepEqual(k.files.map(f => `${f.by}:${f.path}`).sort(), ['claude:a.txt', 'codex:b.txt', 'codex:new.txt']);
  assert.equal(readLF(path.join(dir, 'a.txt')), 'claude\n');
  assert.equal(readLF(path.join(dir, 'b.txt')), 'codex\n');
  assert.equal(readLF(path.join(dir, 'new.txt')), 'added\n');
  await race.dropRace(r);
  // Both touched a.txt: nothing changes, and it says which file.
  gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'both');
  const r2 = await race.makeRace(dir);
  put(r2.copies.claude.path, 'a.txt', 'mine\n'); put(r2.copies.codex.path, 'a.txt', 'theirs\n'); put(r2.copies.codex.path, 'b.txt', 'x\n');
  const k2 = await race.keepBoth(r2);
  assert.equal(k2.applied, false);
  assert.equal(k2.why, 'overlap');
  assert.deepEqual(k2.clash, ['a.txt']);
  assert.equal(readLF(path.join(dir, 'b.txt')), 'codex\n', 'nothing half-applied');
  await race.dropRace(r2);
});

/* ---------- what a review looks at ---------- */
const { reviewTarget, EMPTY_TREE } = require('../lib/review');
const { execFileSync } = require('child_process');
const gitIn = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' }).toString().trim();
function repo() {
  const dir = tmp();
  gitIn(dir, 'init', '-q'); gitIn(dir, 'config', 'user.email', 'demo@example.com'); gitIn(dir, 'config', 'user.name', 'Demo');
  return dir;
}

test('review target: uncommitted changes, rechecked from where they started', async () => {
  const dir = repo();
  put(dir, 'a.js', 'one'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'one');
  const head = gitIn(dir, 'rev-parse', 'HEAD');
  put(dir, 'a.js', 'two');
  const t = await reviewTarget(dir, []);
  assert.deepEqual(t.target, { type: 'uncommittedChanges' });
  assert.equal(t.base, head, 'a recheck starts from the commit the changes sit on');
  // Claude commits its fixes meanwhile: the recheck still covers everything since then.
  gitIn(dir, 'commit', '-qam', 'fix');
  const again = await reviewTarget(dir, [], t.base);
  assert.equal(again.target.type, 'custom');
  assert.match(again.target.instructions, new RegExp(`git diff ${head}`));
  assert.equal(again.base, head);
});

test('review target: a clean project reviews its last commit; a first commit reviews everything', async () => {
  const dir = repo();
  put(dir, 'a.js', 'one'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'one');
  const first = await reviewTarget(dir, []);
  assert.equal(first.target.type, 'commit');
  assert.equal(first.base, EMPTY_TREE, 'the first commit has no parent');
  put(dir, 'a.js', 'two'); gitIn(dir, 'commit', '-qam', 'two');
  const second = await reviewTarget(dir, []);
  assert.equal(second.target.sha, gitIn(dir, 'rev-parse', 'HEAD'));
  assert.equal(second.base, gitIn(dir, 'rev-parse', 'HEAD^'));
  assert.match(second.what, /^the last commit \([0-9a-f]{7}\)$/);
});

test('review target: without git, the files the chat changed; nothing changed is said plainly', async () => {
  const dir = tmp();
  const t = await reviewTarget(dir, [path.join(dir, 'songs.lua'), path.join(dir, 'party.json')]);
  assert.equal(t.target.type, 'custom');
  assert.match(t.target.instructions, /songs\.lua[\s\S]*party\.json/);
  assert.equal(t.what, '2 changed files');
  assert.equal(t.base, null);
  await assert.rejects(reviewTarget(dir, []), /nothing to review yet/);
  await assert.rejects(reviewTarget(dir, [], 'not-a-sha'), /nothing to review yet/, 'a bad starting point is ignored');
});

test('review: a clean review has no findings', () => {
  const r = parseReview('I didn’t find any issues in these changes. The new loop bound and discount handling look correct.');
  assert.equal(r.findings.length, 0);
  assert.match(r.overall, /didn’t find any issues/);
});

/* ---------- starting while another copy runs: never an old server behind new pages ---------- */
const handover = require('../lib/handover');
const http = require('http');
// A stand-in for whatever is on the port. `answer` decides what /api/version returns.
function fakeServer(answer) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      if (req.url === '/api/quit' && req.method === 'POST') {
        const ok = srv.token && req.headers['x-switcher-token'] === srv.token;
        res.writeHead(ok ? 200 : 403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok }));
        if (ok) srv.close();
        return;
      }
      const [status, body] = answer();
      res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
const base = { version: '6.0.0', build: 'aaaa', appDir: path.join(os.tmpdir(), 'ss-app'), sys: {} };

test('handover: the same build just brings its window up', async () => {
  const srv = await fakeServer(() => [200, { app: 'session-switcher', version: '6.0.0', build: 'aaaa', pid: 1 }]);
  const r = await handover.takeOver({ ...base, port: srv.address().port, owner: async () => assert.fail('nothing to stop') });
  assert.equal(r, 'open'); srv.close();
});

test('handover: a copy started before an update asks it to quit, then starts', async () => {
  const srv = await fakeServer(() => [200, { app: 'session-switcher', version: '6.0.0', build: 'old-build', pid: 4242 }]);
  const port = srv.address().port;
  srv.token = 'secret-token';
  handover.writeLock(port, { pid: 4242, version: '6.0.0', build: 'old-build', token: 'secret-token' });
  const r = await handover.takeOver({ ...base, port, owner: async () => assert.fail('it should be asked, not stopped') });
  assert.equal(r, 'start');
  try { fs.unlinkSync(handover.lockFile(port)); } catch { /* gone */ }
});

test('handover: an older copy without the check is stopped by its process', async () => {
  const srv = await fakeServer(() => [403, { error: 'This page is out of date. Reload it.', reason: 'stale' }]);
  let killed = null;
  const r = await handover.takeOver({ ...base, port: srv.address().port, owner: async () => ({ pid: 777, name: 'node.exe', cmd: '"node" "C:\\Apps\\claude-switcher\\server.js"' }), kill: pid => { killed = pid; srv.close(); } });
  assert.equal(killed, 777); assert.equal(r, 'start');
});

test('handover: a newer version running is left alone', async () => {
  const srv = await fakeServer(() => [200, { app: 'session-switcher', version: '9.0.0', build: 'zzzz', pid: 1 }]);
  const r = await handover.takeOver({ ...base, port: srv.address().port, owner: async () => assert.fail('never stop a newer copy') });
  assert.equal(r, 'open'); srv.close();
});

test('handover: another program on the port is never stopped', async () => {
  const srv = await fakeServer(() => [200, '<html>someone else</html>']);
  let killed = false;
  const r = await handover.takeOver({ ...base, port: srv.address().port, owner: async () => ({ pid: 5, name: 'python.exe', cmd: 'python -m http.server' }), kill: () => { killed = true; } });
  assert.equal(r, 'busy'); assert.equal(killed, false); srv.close();
});

// Something on the port that takes the connection and hangs up without answering.
const silentServer = () => new Promise(resolve => { const srv = require('net').createServer(s => s.destroy()); srv.listen(0, '127.0.0.1', () => resolve(srv)); });

test('handover: a hung copy started as plain `node server.js` is known by its lock file', async () => {
  const srv = await silentServer();
  const port = srv.address().port;
  handover.writeLock(port, { pid: 888, version: '6.0.0', build: 'old-build', dir: base.appDir, token: 't' });
  let killed = null;
  const r = await handover.takeOver({ ...base, port, owner: async () => ({ pid: 888, name: 'node', cmd: 'node server.js' }), kill: pid => { killed = pid; srv.close(); } });
  assert.equal(killed, 888); assert.equal(r, 'start');
  try { fs.unlinkSync(handover.lockFile(port)); } catch { /* gone */ }
});

test('handover: the same code that is only slow to answer is left running', async () => {
  const srv = await silentServer();
  const port = srv.address().port;
  handover.writeLock(port, { pid: 889, version: '6.0.0', build: 'aaaa', dir: base.appDir, token: 't' });
  const r = await handover.takeOver({ ...base, port, owner: async () => ({ pid: 889, name: 'node', cmd: 'node server.js' }), kill: () => assert.fail('never stop the same code') });
  assert.equal(r, 'open'); srv.close();
  try { fs.unlinkSync(handover.lockFile(port)); } catch { /* gone */ }
});

test('handover: a hung copy from another folder is not stopped', async () => {
  const srv = await silentServer();
  const port = srv.address().port;
  handover.writeLock(port, { pid: 890, version: '6.0.0', build: 'old-build', dir: path.join(os.tmpdir(), 'elsewhere'), token: 't' });
  const r = await handover.takeOver({ ...base, port, owner: async () => ({ pid: 890, name: 'node', cmd: 'node server.js' }), kill: () => assert.fail('not this folder’s copy') });
  assert.equal(r, 'busy'); srv.close();
  try { fs.unlinkSync(handover.lockFile(port)); } catch { /* gone */ }
});

test('handover: the build fingerprint follows the code, not file dates', () => {
  const dir = tmp();
  put(dir, 'server.js', 'a'); put(dir, 'ui/base.js', 'b');
  const one = handover.buildId(dir);
  fs.utimesSync(path.join(dir, 'ui/base.js'), new Date(2000, 1, 1), new Date(2000, 1, 1));
  assert.equal(handover.buildId(dir), one);
  put(dir, 'ui/base.js', 'b2');
  assert.notEqual(handover.buildId(dir), one);
});

/* ---------- the font pack ---------- */
test('font pack: every face has its file, every set uses pack families, and fonts/ holds nothing extra', () => {
  const { FAMILIES, FONT_SETS, setFonts } = require('../theme');
  assert.equal(FAMILIES.filter(f => f.cat !== 'theme').length, 42);
  const files = FAMILIES.flatMap(f => f.faces.map(fc => `${fc[0]}.woff2`));
  for (const f of files) assert.ok(fs.existsSync(path.join(APP, 'fonts', f)), `fonts/${f} is missing`);
  const extra = fs.readdirSync(path.join(APP, 'fonts')).filter(n => n.endsWith('.woff2') && !files.includes(n));
  assert.deepEqual(extra, [], 'every font file belongs to a family');
  const ids = new Set(FAMILIES.map(f => f.id));
  for (const s of FONT_SETS) for (const k of ['head', 'body', 'code', 'caps']) if (s[k]) assert.ok(ids.has(s[k]), `${s.id}.${k} is ${s[k]}`);
  // Theme Studio's saved worlds keep these keys.
  for (const k of ['clear', 'storybook', 'rounded']) assert.ok(setFonts(k), k);
  for (const f of FAMILIES.filter(x => ['sans', 'serif', 'code', 'easy'].includes(x.cat))) assert.ok(f.x > 0.3 && f.x < 0.7, `${f.name} has a measured x-height`);
});

/* ---------- what a reply changed: its own edits, or changed meanwhile ---------- */
test('changes: a reply’s own edits are told apart from files changed meanwhile; commands mark nothing', () => {
  const { LiveChat } = require('../lib/chat');
  const at = s => new Date(Date.parse('2026-10-11T10:00:00Z') + s * 1000).toISOString();
  const tool = (name, meta) => ({ kind: 'assistant', at: at(5), blocks: [{ type: 'tool', name, meta }] });
  const own = LiveChat.prototype.ownPaths.call({ buffer: [tool('Edit', { path: 'C:\Proj\scripts\songs.lua' }), tool('Edit', { path: 'x', paths: ['C:/Proj/a.js', 'C:/Proj/b.js'] })] }, at(0));
  assert.deepEqual(own, ['C:\Proj\scripts\songs.lua', 'C:/Proj/a.js', 'C:/Proj/b.js'], 'every path of a multi-file change counts');
  assert.equal(LiveChat.prototype.ownPaths.call({ buffer: [tool('Edit', { path: 'a' }), tool('Bash', null)] }, at(0)), null, 'a command may have changed anything');
  assert.deepEqual(LiveChat.prototype.ownPaths.call({ buffer: [tool('Edit', { path: 'old.js' })] }, at(9)), [], 'edits from before the reply don’t count');
});

/* ---------- what used my window ---------- */
test('usage per chat: each turn’s tokens are tallied, cache reads left out', () => {
  const { LiveChat, translate } = require('../lib/chat');
  const out = translate({ type: 'result', subtype: 'success', usage: { input_tokens: 1200, cache_creation_input_tokens: 300, cache_read_input_tokens: 90000, output_tokens: 500 } });
  assert.equal(out[0].tokens, 2000);
  const fake = { spent: [] };
  LiveChat.prototype.spend.call(fake, 2000);
  LiveChat.prototype.spend.call(fake, 0);
  fake.spent.push({ at: Date.now() - 6 * 3600e3, tokens: 999 });
  assert.equal(LiveChat.prototype.spentSince.call(fake, Date.now() - 5 * 3600e3), 2000, 'only the last five hours');
});

/* ---------- a chat's changes, undos and reviews outlive its run ---------- */
test('extras: a chat opened again shows its earlier changes, and their Undo still works', async () => {
  const { LiveChat } = require('../lib/chat');
  const { createExtras } = require('../lib/extras');
  const dir = repo(), keep = tmp();
  put(dir, 'game.lua', 'rally = 0.15\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  const extras = createExtras({ dir: keep });
  const first = new LiveChat({ cfg: {}, account: { id: 'main', name: 'Main' }, cwd: dir, sessionId: 'S-1', extras, log: () => {} });
  first.state = 'ready';
  await first.beforeTurn();
  put(dir, 'game.lua', 'rally = 0.10\n');
  await first.afterTurn();
  first.emit({ kind: 'review', id: 'rv1', state: 'running' });
  first.emit({ kind: 'review', id: 'rv1', state: 'done', findings: [{ title: 'x' }] });
  // A later run (a restart): a new chat, as the same conversation, and a fresh reader of the files.
  const again = createExtras({ dir: keep });
  assert.deepEqual(again.list('s-1').map(e => `${e.kind}:${e.state || e.turn}`), ['changes:0', 'review:done'], 'what ran is kept, a review as it ended');
  assert.ok(!('snap' in again.list('S-1')[0]), 'the snapshots stay on the PC');
  const second = new LiveChat({ cfg: {}, account: { id: 'main', name: 'Main' }, cwd: dir, sessionId: 'S-1', extras: again, log: () => {} });
  second.state = 'ready';
  assert.match(await second.turnDiff(0, 'game.lua'), /^\+rally = 0\.10$/m, 'its diff');
  // A new reply numbers on from the old ones.
  await second.beforeTurn();
  put(dir, 'notes.md', 'why\n');
  await second.afterTurn();
  assert.equal(second.buffer.filter(e => e.kind === 'changes').pop().turn, 1);
  const r = await second.undoTurn(0);
  assert.deepEqual(r.restored, ['game.lua']);
  assert.equal(readLF(path.join(dir, 'game.lua')), 'rally = 0.15\n', 'Undo from before the restart works');
  assert.deepEqual(again.list('S-1', new Date(Date.now() + 1000).toISOString()).map(e => e.kind), ['changes', 'review', 'changes', 'undone']);
});

/* ---------- branch a chat from one of its replies ---------- */
test('branch: a new chat with everything up to the end of that reply; the original stays as it is', () => {
  const { branchSession } = require('../lib/branch');
  const dir = tmp(), file = path.join(dir, 'old-id.jsonl');
  const L = o => JSON.stringify({ sessionId: 'old-id', timestamp: '2026-10-12T10:00:00Z', ...o });
  const lines = [
    L({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Balance the bard' } }),
    L({ type: 'assistant', uuid: 'a1', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] } }),
    L({ type: 'user', uuid: 'r1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    L({ type: 'assistant', uuid: 'a2', message: { id: 'msg_2', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } }),
    L({ type: 'user', uuid: 'u2', message: { role: 'user', content: 'Now the art' } }),
    L({ type: 'assistant', uuid: 'a3', message: { id: 'msg_3', role: 'assistant', content: [{ type: 'text', text: 'Painting.' }] } }),
  ];
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const r = branchSession(file, 'msg_1', 'new-id');
  const kept = fs.readFileSync(r.file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(kept.map(e => e.uuid), ['u1', 'a1', 'r1', 'a2'], 'the whole reply (its steps too), and nothing after your next message');
  assert.ok(kept.every(e => e.sessionId === 'new-id'), 'under its new id');
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 6, 'the original is untouched');
  assert.equal(branchSession(file, 'msg_3', 'other-id').lines, 6, 'from the last reply: all of it');
  assert.throws(() => branchSession(file, 'msg_9', 'x-id'), /isn’t in the chat’s file/);
});

test('tasks: a routine queues its next run, at the same time on its next day', () => {
  const at = new Date(2026, 9, 9, 9, 0).toISOString();   // a Friday, 9:00
  const fri = new Date(2026, 9, 9, 9, 30).getTime();
  assert.equal(new Date(tasks.nextRun(at, 'daily', fri)).getDate(), 10);
  assert.equal(new Date(tasks.nextRun(at, 'weekdays', fri)).getDay(), 1, 'Friday → Monday');
  assert.equal(new Date(tasks.nextRun(at, 'weekly', fri)).getDate(), 16);
  // Missed while the PC was off: the next one still to come, not a pile of old ones.
  assert.ok(Date.parse(tasks.nextRun(at, 'daily', fri + 5 * 864e5)) > fri + 5 * 864e5);
  const n = tasks.nextOf({ id: 'a', repeat: 'daily', at, state: 'started', key: 'k', prompt: 'x' }, fri);
  assert.ok(n.id !== 'a' && n.state === 'queued' && n.key === null && n.repeat === 'daily');
  assert.equal(tasks.nextOf({ id: 'b', at, state: 'started' }), null, 'a one-off has no next');
});

test('race: keep file by file, from either copy; the same file from both is refused', async () => {
  const dir = repo();
  put(dir, 'a.txt', 'one\n'); put(dir, 'b.txt', 'two\n'); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-qm', 'start');
  const r = await race.makeRace(dir);
  put(r.copies.claude.path, 'a.txt', 'claude a\n'); put(r.copies.claude.path, 'b.txt', 'claude b\n');
  put(r.copies.codex.path, 'b.txt', 'codex b\n'); put(r.copies.codex.path, 'c.txt', 'codex c\n');
  assert.deepEqual(await race.keepFiles(r, { claude: ['b.txt'], codex: ['b.txt'] }), { applied: false, why: 'overlap', clash: ['b.txt'] });
  const d = await race.bothDiffs(r);
  assert.match(d.claude, /claude a/); assert.match(d.codex, /codex c/);
  const k = await race.keepFiles(r, { claude: ['a.txt'], codex: ['b.txt', 'c.txt'] });
  assert.equal(k.applied, true);
  assert.equal(readLF(path.join(dir, 'a.txt')), 'claude a\n');
  assert.equal(readLF(path.join(dir, 'b.txt')), 'codex b\n', 'b from Codex, not Claude');
  assert.equal(readLF(path.join(dir, 'c.txt')), 'codex c\n');
  await race.dropRace(r);
});

/* ---------- run the project ---------- */
test('run: starts the project’s dev script, finds its address, keeps its output, and stops it', async () => {
  const { createRunner, guessCommand } = require('../lib/runner');
  const dir = tmp(), data = tmp();
  put(dir, 'srv.js', "console.log('\u001b[32m  VITE ready\u001b[0m'); console.log('  ➜  Local:   http://localhost:51734/'); console.log('  ➜  Network: http://192.168.1.20:51734/'); setInterval(() => {}, 1000);\n");
  put(dir, 'package.json', JSON.stringify({ scripts: { dev: 'node srv.js', build: 'x' } }));
  assert.equal(guessCommand(dir), 'npm run dev');
  assert.equal(guessCommand(tmp()), null, 'nothing to go on');
  const changes = [];
  const run = createRunner({ dataDir: data, onChange: c => changes.push(c) });
  run.setCommand(dir, 'node srv.js');   // npm isn't needed for the test
  run.start(dir);
  const t0 = Date.now();
  while (!run.status(dir).url && Date.now() - t0 < 10000) await new Promise(r => setTimeout(r, 100));
  const st = run.status(dir);
  assert.equal(st.running, true);
  assert.equal(st.url, 'http://localhost:51734/');
  assert.equal(st.lanUrl, 'http://192.168.1.20:51734/', 'the address the phone can use');
  assert.ok(st.lines.some(l => /VITE ready/.test(l) && !/\u001b/.test(l)), 'its output, without colour codes');
  assert.ok(changes.length > 0);
  const stopped = await run.stop(dir);
  const t1 = Date.now();
  while (run.status(dir).running && Date.now() - t1 < 5000) await new Promise(r => setTimeout(r, 100));
  assert.equal(run.status(dir).running, false, stopped);
  // Restart: stop waits until it's gone, so starting again really starts it.
  run.start(dir);
  const t2 = Date.now();
  while (!run.status(dir).url && Date.now() - t2 < 10000) await new Promise(r => setTimeout(r, 100));
  await run.stop(dir);
  const again = run.start(dir);
  assert.equal(again.running, true, 'a new run, not the old one’s status');
  assert.deepEqual(again.lines, [], 'with fresh output');
  await run.stop(dir);
  // A progress bar's \r redraws are lines of their own.
  put(dir, 'bar.js', "process.stdout.write('10%\\r50%\\r100%\\ndone\\n');\n");
  run.setCommand(dir, 'node bar.js'); run.start(dir);
  const t3 = Date.now();
  while (run.status(dir).running && Date.now() - t3 < 5000) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(run.status(dir).lines.filter(l => l.trim()), ['10%', '50%', '100%', 'done']);
  // The command you set is remembered for the project.
  assert.equal(createRunner({ dataDir: data }).status(dir).cmd, 'node bar.js');
});

test('tasks: one from "Do this later" remembers the chat and reply it came from', () => {
  const ctx = { projectAt: () => ({ cwd: 'C:\\p', name: 'P', exists: true }), accounts: [] };
  const t = tasks.validTask({ cwd: 'C:\\p', prompt: 'Add a co-op test', from: { id: 'c6e577cb-c6e5-46e5-ae57-c6e577cbc6e5', title: 'Balance pass', mid: 'msg_1' } }, ctx);
  assert.deepEqual(t.from, { id: 'c6e577cb-c6e5-46e5-ae57-c6e577cbc6e5', title: 'Balance pass', mid: 'msg_1' });
  assert.equal(tasks.validTask({ cwd: 'C:\\p', prompt: 'x', from: { id: '../../etc' } }, ctx).from, null, 'only a real chat id');
});

test('tasks: one carries the model and effort it starts on, and who: an account it names, or the roomiest as it starts', () => {
  const ctx = { projectAt: () => ({ cwd: 'C:\\p', name: 'P', exists: true }), accounts: [{ id: 'main' }], codex: [{ id: 'codex' }, { id: 'codex-second' }], codexActive: 'codex-second' };
  const t = tasks.validTask({ cwd: 'C:\\p', prompt: 'Tidy the save code', provider: 'claude', accountId: 'auto', model: ' sonnet ', effort: 'high' }, ctx);
  assert.equal(t.accountId, 'auto', 'most room stays “auto”: decided as it starts');
  assert.deepEqual([t.model, t.effort], ['sonnet', 'high']);
  const junk = tasks.validTask({ cwd: 'C:\\p', prompt: 'x', model: 'opus; rm -rf /', effort: 'extreme' }, ctx);
  assert.deepEqual([junk.model, junk.effort], [null, null], 'only names that look like a model and an effort');
  assert.deepEqual((({ model, effort }) => [model, effort])(tasks.validTask({ cwd: 'C:\\p', prompt: 'x' }, ctx)), [null, null], 'none picked: what it used last');
  // Codex: the account it names (the first one too), whichever has the most room, or (none named) the one in use.
  const cx = extra => tasks.validTask({ cwd: 'C:\\p', prompt: 'x', provider: 'codex', ...extra }, ctx).accountId;
  assert.deepEqual([cx({ accountId: 'codex' }), cx({ accountId: 'auto' }), cx({})], ['codex', 'auto', 'codex-second']);
  assert.throws(() => cx({ accountId: 'codex-gone' }), /Codex account isn’t in the switcher/);
  assert.equal(tasks.validTask({ cwd: 'C:\\p', prompt: 'x', provider: 'gemini', accountId: 'main', model: 'gemini-3-pro' }, ctx).accountId, 'gemini');
  // A routine's next run keeps them.
  const n = tasks.nextOf({ ...t, repeat: 'daily', at: new Date(Date.now() - 3600e3).toISOString(), state: 'started' });
  assert.deepEqual([n.model, n.effort], ['sonnet', 'high']);
  // Starting: the Codex account it names, or the one with the most room (the one in use, listed first, when they're level).
  const u = (five, week) => ({ data: { available: true, fiveHour: { used: five }, week: { used: week } } });
  const codex = [{ id: 'codex-second', usable: true }, { id: 'codex', usable: true }];
  const task = { ...t, provider: 'codex', accountId: 'auto', model: 'gpt-6-sol' };
  assert.equal(tasks.readyAccount(task, { accounts: [], codex, usage: {} }).account.id, 'codex-second', 'level: the one in use');
  assert.equal(tasks.readyAccount(task, { accounts: [], codex, usage: { codex: u(10, 10), 'codex-second': u(80, 20) } }).account.id, 'codex', 'else the one with the most left');
  assert.equal(tasks.readyAccount({ ...task, accountId: 'codex' }, { accounts: [], codex, usage: { codex: u(99, 10), 'codex-second': u(0, 0) } }).why, 'room', 'one it names waits for its own room');
  assert.equal(tasks.readyAccount(task, { accounts: [], codex: codex.map(a => ({ ...a, usable: false })), usage: {} }).why, 'account', 'nobody signed in: it waits');
  // Most room keeps to one kind of Codex account: an Ollama one (usage unknown) isn't taken for a ChatGPT one that's low.
  const mixed = [{ id: 'codex', usable: true }, { id: 'codex-ollama', kind: 'ollama', usable: true }];
  assert.equal(tasks.readyAccount({ ...task, model: null }, { accounts: [], codex: mixed, usage: { codex: u(80, 30) } }).account.id, 'codex', 'the kind in use');
  assert.equal(tasks.readyAccount({ ...task, model: 'qwen3:32b' }, { accounts: [], codex: mixed, usage: {} }).account.id, 'codex-ollama', 'the kind its model is for');
});

test('background work keeps a chat from being stopped for idling; it shows, and goes when done', () => {
  const { LiveChat, idleStop } = require('../lib/chat');
  const chat = new LiveChat({ cfg: {}, account: { id: 'main', name: 'Main' }, cwd: tmp(), log: () => {} });
  const seen = [];
  chat.emit = ev => seen.push(ev);
  chat.state = 'ready';
  const H = 3600e3, now = Date.now();
  chat.lastActivity = now - H;
  assert.equal(idleStop(chat, now), true, 'an hour idle with nothing running: stopped');
  chat.handle({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'Run the full test suite' }] });
  assert.deepEqual(chat.background.map(t => t.description), ['Run the full test suite']);
  assert.ok(seen.some(e => e.kind === 'background' && e.tasks.length === 1), 'the window hears');
  assert.deepEqual(chat.info().background.map(t => t.id), ['b1']);
  assert.deepEqual(chat.summary().background, ['Run the full test suite'], 'and the hub');
  chat.lastActivity = now - 3 * H;
  assert.equal(idleStop(chat, now), false, 'work running in the background: kept going');
  chat.lastActivity = now - 25 * H;
  assert.equal(idleStop(chat, now), true, 'but not past a day without a word (its end was never heard)');
  chat.handle({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
  assert.deepEqual(chat.background, []);
  chat.lastActivity = now - H;
  assert.equal(idleStop(chat, now), true, 'done: idle as usual');
  chat.clients = new Set(['window']);
  assert.equal(idleStop(chat, now), false, 'someone looking: never');
});

/* ---------- each route once ---------- */
test('server: no two routes share a name (the second would silently never run)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const names = [...src.matchAll(/case '(\/api\/[^']+)':/g)].map(m => m[1]);
  assert.ok(names.length > 50);
  assert.deepEqual(names.filter((x, i) => names.indexOf(x) !== i), []);
});

/* ---------- long chats stay listed ---------- */
test('a long chat whose first words are out of reach stays listed; an empty small file doesn’t', () => {
  const dir = tmp();
  const write = (name, lines) => { const f = path.join(dir, name); fs.writeFileSync(f, `${lines.map(l => JSON.stringify(l)).join('\n')}\n`); return f; };
  const entry = (text, i) => ({ type: 'user', uuid: `u${i}`, cwd: 'C:\\Projects\\Demo', timestamp: new Date(Date.UTC(2026, 9, 9, 10, i)).toISOString(), message: { role: 'user', content: [{ type: 'text', text }] } });
  // A first message (a big paste or picture) longer than the part read of a file: it's read to its
  // end, so the chat keeps the opening words as its name.
  const big = write('big.jsonl', [entry('x'.repeat(600 * 1024), 0), ...Array.from({ length: 40 }, (_, i) => entry(`Later message ${i}`, i + 1))]);
  const meta = readMeta(big, fs.statSync(big));
  assert.ok(meta, 'it’s a real chat');
  assert.equal(meta.id, 'big');
  assert.match(meta.autoTitle, /^x+…$/);
  // A chat continued from a summary, with what you said further on than the part read.
  const pad = { type: 'assistant', uuid: 'a', cwd: 'C:\\Projects\\Demo', message: { role: 'assistant', content: [{ type: 'text', text: 'y'.repeat(600 * 1024) }] } };
  const cont = write('cont.jsonl', [entry('This session is being continued from a previous conversation that ran out of context.', 0), pad]);
  const c = readMeta(cont, fs.statSync(cont));
  assert.ok(c, 'it stays listed');
  assert.equal(c.autoTitle, 'A long chat');
  // Small, with nothing you said: an empty or stub file, as before.
  const stub = write('stub.jsonl', [entry('This session is being continued from a previous conversation that ran out of context.', 0)]);
  assert.equal(readMeta(stub, fs.statSync(stub)), null);
});

test('“carry on when it’s back” keeps a chat from being stopped as idle until then', () => {
  const { idleStop } = require('../lib/chat');
  const now = Date.now();
  const chat = { state: 'ready', clients: new Set(), lastActivity: now - 2 * 3600e3, background: [] };
  assert.equal(idleStop(chat, now), true);
  chat.holdUntil = now + 3600e3;
  assert.equal(idleStop(chat, now), false, 'waiting to carry on');
  assert.equal(idleStop(chat, now + 2 * 3600e3), true, 'and idle as usual after');
});

test('tasks: an effort belongs to a model, as for routines and races (none alone, none for Gemini)', () => {
  const projectAt = cwd => (cwd === 'C:\Proj' ? { cwd: 'C:\Proj', name: 'Proj', exists: true } : null);
  const ctx = { projectAt, accounts: [{ id: 'main', usable: true }] };
  assert.equal(tasks.validTask({ cwd: 'C:\Proj', provider: 'claude', accountId: 'auto', prompt: 'x', effort: 'high' }, ctx).effort, null, 'no model: no effort');
  const both = tasks.validTask({ cwd: 'C:\Proj', provider: 'claude', accountId: 'auto', prompt: 'x', model: 'opus', effort: 'high' }, ctx);
  assert.equal(both.model, 'opus'); assert.equal(both.effort, 'high');
  assert.equal(tasks.validTask({ cwd: 'C:\Proj', provider: 'claude', accountId: 'auto', prompt: 'x', model: 'opus', effort: 'loud' }, ctx).effort, null, 'only a known effort');
  assert.equal(tasks.validTask({ cwd: 'C:\Proj', provider: 'gemini', prompt: 'x', model: 'gemini-3-pro', effort: 'high' }, ctx).effort, null, 'Gemini: none');
});
