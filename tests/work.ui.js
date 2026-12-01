'use strict';
const { sleep } = require('./browser');
const { textAudit } = require('./hub.ui');
async function waitUntil(check, timeout = 10000) {
  const deadline = Date.now() + timeout;
  do {
    if (await check()) return true;
    await sleep(50);
  } while (Date.now() < deadline);
  return false;
}

const offeredWorkModel = (b, prov, value) => b.eval(`return !!document.querySelector('[data-wkm="${prov}-model"] option[value="${value}"]')`);
async function openWorkWithModels(b, extra = []) {
  await b.eval(`await go('work')`);
  const options = [['claude', 'haiku'], ['codex', 'gpt-6'], ...extra];
  for (const [prov, value] of options) {
    if (!await waitUntil(() => offeredWorkModel(b, prov, value))) throw new Error(`Work did not load ${prov} model ${value}.`);
  }
}
async function reloadWork(b) {
  const before = await b.eval(`return performance.timeOrigin`);
  await b.send('Page.reload');
  if (!await waitUntil(() => b.eval(`return performance.timeOrigin !== ${before} && document.readyState === 'complete'`).catch(() => false))) {
    throw new Error('The page did not finish reloading.');
  }
}

// Synthetic Latitude work for repeatable interaction and layout checks.
const repo = 'latitudegames/latitude', now = new Date().toISOString();
const check = (name, state, required) => ({ name, state, required, url: `https://github.com/${repo}/actions/runs/1` });
const checks = items => ({ state: items.some(c => c.state === 'failed') ? 'FAILURE' : items.some(c => c.state === 'pending') ? 'PENDING' : 'SUCCESS',
  items, complete: true, requirementsKnown: true, passed: items.filter(c => c.state === 'passed').length,
  pending: items.filter(c => c.state === 'pending').length, failed: items.filter(c => c.state === 'failed'), cancelled: 0,
  required: { passed: items.filter(c => c.required && c.state === 'passed').length, pending: items.filter(c => c.required && c.state === 'pending').length, failed: items.filter(c => c.required && c.state === 'failed').length } });
const goodChecks = checks([check('ci', 'passed', true), check('pr-policy', 'passed', true), check('size-gate', 'passed', true), check('arc-helper-installed', 'passed', true), check('Typecheck', 'passed', false), ...['Lint', 'Unit tests', 'Build client', 'Build server'].map(name => check(name, 'passed', false))]);
const issue = (n, title, extra = {}) => ({ identifier: `VOY-${n}`, title, url: `https://linear.app/latitudegames/issue/VOY-${n}`, priority: 2, priorityLabel: 'High', state: { name: 'Backlog', type: 'backlog' }, team: { name: 'Voyage' }, updatedAt: now, prs: [], ...extra });
const pr = (number, title, extra = {}) => ({ repo, number, title, url: `https://github.com/${repo}/pull/${number}`, state: 'OPEN', mine: true, roles: ['authored'], author: 'KatoGrey', head: 'tyler/improve-story-flow', headSha: number.toString(16).padEnd(40, 'a'), base: 'internal', checks: goodChecks, open: 0, mergeState: 'BLOCKED', reviewers: ['teammate'], updatedAt: now, ...extra });
const fixture = {
  gh: { installed: true, signedIn: true, login: 'KatoGrey' }, linear: { connected: true, me: { id: 'tyler', name: 'Tyler' } }, at: Date.now(),
  issues: [issue(3012, 'Keep story context when switching characters'), issue(3008, 'Make the adventure summary easier to scan', { priority: 3, priorityLabel: 'Normal' }), issue(2997, 'Remember the selected voice between sessions', { state: { name: 'In progress', type: 'started' } }), issue(2985, 'Allies should defend the correct character', { prs: [{ repo, number: 19009 }] })],
  prs: [pr(18982, 'Preserve voice intent when normalizing characters', { open: 2, issue: 'VOY-2989', checks: checks(goodChecks.items.map(c => c.name === 'Typecheck' ? { ...c, state: 'failed' } : c)) }), pr(19014, 'Keep adventure settings in sync', { checks: checks(goodChecks.items.map(c => c.name === 'pr-policy' ? { ...c, state: 'failed' } : c)) }), pr(19009, 'Correct ally targeting during combat', { mine: false, author: 'teammate', roles: ['linked'], issue: 'VOY-2985', reviewDecision: 'APPROVED', checks: checks(goodChecks.items.map(c => c.name === 'size-gate' ? { ...c, state: 'pending' } : c)) }), pr(19021, 'Simplify the story creation flow', { mine: false, author: 'reviewer', roles: ['review'], checks: checks(goodChecks.items.map(c => c.name === 'ci' ? { ...c, state: 'pending' } : c)) }), pr(18964, 'Restore the last selected adventure', { state: 'MERGED', mergedAt: now })],
};
function responder(seen = [], controls = {}) {
  const records = [{ id: 'current-review', head: fixture.prs[0].headSha, kind: 'review', outcome: 'notes', notes: 'The shared voice helper is the right place for this change. Two call sites still need follow-up; keep the fix inside character normalization.', at: Date.now() - 1200000, chat: null },
    { id: 'current-validation', head: fixture.prs[0].headSha, kind: 'validate', outcome: 'started', notes: '', at: Date.now() - 600000, chat: { key: 'validation-chat', provider: 'codex', sessionId: 'validation-session' } },
    { id: 'earlier-validation', head: 'b'.repeat(40), kind: 'validate', outcome: 'passed', notes: 'Focused voice tests passed. The subsequent commit changes the fallback call site and needs checking again.', at: Date.now() - 86400000, chat: null }];
  return (p, q, body) => {
    if (p === '/api/work') return { body: fixture };
    if (p === '/api/prs/detail') { const x = fixture.prs.find(x => x.number === Number(q.get('n'))) || fixture.prs[0]; return { body: { ...x, headSha: controls.head || x.headSha, record: x.number === 18982 ? records : [], clones: ['C:\\Latitude'], additions: 42, deletions: 17, changedFiles: 3, reviews: [], body: 'Keep character intent intact through normalization.\n\nThis change follows the existing shared helper and keeps the PR focused on the reported issue.', threadsComplete: true, threads: [{ path: 'packages/shared/voices/src/normalize.ts', line: 42, resolved: false, comments: [{ author: 'teammate', body: 'The fallback drops the requested voice. Can this preserve the existing intent?', url: x.url }] }, { path: 'packages/server/voyage/src/actors.ts', line: 18, resolved: false, comments: [{ author: 'teammate', body: 'Use the same shared helper at this call site.', url: x.url }] }].slice(0, x.open) } }; }
    if (p === '/api/prs/record') {
      if (!body) return { body: { entries: records } };
      seen.push({ p, body });
      if (controls.staleRecord) return { status: 409, body: { error: 'This PR has new commits. Refresh it before recording a result for the current revision.' } };
      const entry = { id: body.id || 'saved-result', at: Date.now(), ...body }, index = records.findIndex(e => e.id === entry.id);
      if (index >= 0) records[index] = { ...records[index], ...entry }; else records.unshift(entry);
      return { body: { entry } };
    }
    if (p === '/api/prs/record-remove') { const index = records.findIndex(e => e.id === body.id); if (index >= 0) records.splice(index, 1); return { body: { ok: true } }; }
    if (p === '/api/prs/files') {
      seen.push({ p, query: Object.fromEntries(q) });
      if (controls.staleFiles) return { status: 409, body: { error: 'This PR has new commits. Refresh it before reviewing the changed files.' } };
      return { body: { head: q.get('head'), page: 1, total: 3, hasMore: false, files: [
        { path: 'packages/shared/voices/src/normalize.ts', status: 'modified', additions: 18, deletions: 9, patch: '@@ -38,6 +38,8 @@ export function normalizeCharacter(character) {\n   const requestedVoice = character.voice;\n-  return pickDefaultVoice(character);\n+  return resolveVoice({\n+    requested: requestedVoice,\n+    fallback: character.defaultVoice,\n+  });\n }' },
        { path: 'packages/server/voyage/src/actors.ts', status: 'modified', additions: 12, deletions: 6, patch: '@@ -16,3 +16,4 @@\n-const voice = actor.defaultVoice;\n+const voice = normalizeCharacter(actor).voice;\n+// <script>window.patchExecuted = true</script>' },
        { path: 'docs/voices.md', status: 'added', additions: 12, deletions: 2, patch: '@@ -0,0 +1,2 @@\n+# Voice selection\n+Preserve explicit voice intent before applying a fallback.' },
      ] } };
    }
    if (p === '/api/linear/issue') return { body: { ...(fixture.issues.find(i => i.identifier === q.get('id')) || issue(2989, 'Preserve voice intent')), description: 'Switching characters should preserve the story context and the current selection.', comments: [] } };
    if (p === '/api/prs/act' || p === '/api/work/start') { seen.push({ p, body }); return { status: 409, body: { error: 'Test launch captured. No model was started.' } }; }
    return null;
  };
}
module.exports = [{
  name: 'work: the shared picker in its menus',
  // Your work's and a pull request's who-menus offer the shared picker's choices: each account, whichever has the
  // most room, Codex and Gemini; and a PR's menu runs on Your work's default model for each.
  async run(t) {
    const seen = [], base = responder(seen);
    const b = await t.open({ gemini: true, respond: (p, q, body) => { if (p === '/api/prs/act') { seen.push({ p, body }); return { body: { key: 'k-pr' } }; } return base(p, q, body); } });
    await sleep(600);
    await b.eval(`go('work'); return 1`); await sleep(1800);
    await b.eval(`await Work.openIssue(${JSON.stringify(fixture.issues[0].identifier)}); return 1`); await sleep(700);
    await b.eval(`document.querySelector('.wk-detail-actions [data-wk="start"]').click(); return 1`); await sleep(400);
    const labels = await b.eval(`return [...document.querySelectorAll('#menu [role="menuitem"]')].map(x => x.querySelector('.m-l')?.firstChild?.textContent.trim() || x.textContent.trim())`);
    t.check('Your work’s menu offers the shared choices: most room, each account, Codex and Gemini', labels.some(x => /^Claude · whichever has the most room/.test(x)) && labels.filter(x => /^Claude · /.test(x)).length >= 3 && labels.includes('Codex') && labels.includes('Gemini'), labels);
    await b.eval(`closeMenu(); return 1`);
    const pr = await b.eval(`const items = prWhoItems({ repo: 'o/r', number: 7, chat: null, clones: ['C:\\\\Repos\\\\r'] }, 'review'); return items.map(i => i.label)`);
    t.check('a pull request’s menu offers the same, Gemini too', pr.some(x => /^Claude · whichever has the most room/.test(x)) && pr.includes('Codex') && pr.includes('Gemini'), pr);
    await b.eval(`window.ChatUI.openKey = () => Promise.resolve(); const items = prWhoItems({ repo: 'o/r', number: 7, chat: null, clones: ['C:\\\\Repos\\\\r'] }, 'review'); await items.find(i => i.label === 'Gemini').run(); return 1`); await sleep(300);
    const sent = seen.filter(x => x.p === '/api/prs/act').pop();
    t.check('and starts with the one picked', !!sent && sent.body.provider === 'gemini' && sent.body.fresh === true, sent && sent.body);
    // An Ollama Codex account gets its own models (no ChatGPT ones, no presets); a failed list isn't kept.
    const ol = await b.eval(`const was = S.codex, wasApi = api; let asks = 0;
      S.codex = { ...(S.codex || {}), enabled: true, installed: true, signedIn: true, id: 'cx1', accounts: [{ id: 'cx1', name: 'ChatGPT', signedIn: true }, { id: 'ol1', name: 'Ollama', kind: 'ollama', signedIn: true }] };
      api = async (u, body) => { if (u.startsWith('/api/work/models')) { asks++; if (asks === 1) throw new Error('not yet'); return { claude: { defaultModel: 'Opus', efforts: [], models: [{ value: 'opus', label: 'Opus', efforts: [] }] }, codex: { defaultModel: 'GPT-6', efforts: ['low', 'high'], models: [{ value: 'gpt-6', label: 'GPT-6', efforts: ['low', 'high'] }] }, ollama: { defaultModel: 'qwen', efforts: [], models: [{ value: 'qwen3:cloud', label: 'qwen3', efforts: [] }] } }; } return wasApi(u, body); };
      await Who.loadModels(true).catch(() => {});
      const afterFail = !!Who.listOf('codex');
      await Who.loadModels();
      const retried = !!Who.listOf('codex');
      const box = document.createElement('div'); box.id = 'olTest'; document.body.append(box);
      Who.mount(box, { value: { who: 'codex:ol1' } }); await new Promise(r => setTimeout(r, 50));
      const onOllama = [...box.querySelectorAll('[data-who="model"] option')].map(o => o.value);
      box.querySelector('[data-who="who"]').value = 'codex:cx1'; box.querySelector('[data-who="who"]').dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 50));
      const onChatGpt = [...box.querySelectorAll('[data-who="model"] option')].map(o => o.value);
      box.remove(); S.codex = was; api = wasApi;
      return { afterFail, retried, onOllama, onChatGpt, asks }`);
    t.check('a failed model list isn’t kept: the next ask gets it', !ol.afterFail && ol.retried && ol.asks >= 2, ol);
    t.check('an Ollama Codex account is offered its own models, not ChatGPT’s or the presets', ol.onOllama.join() === ',qwen3:cloud', ol.onOllama);
    t.check('a ChatGPT Codex account gets the presets and its models', ol.onChatGpt.includes('preset:deep') && ol.onChatGpt.includes('gpt-6') && !ol.onChatGpt.includes('qwen3:cloud'), ol.onChatGpt);
  },
}, {
  name: 'work: every chat on an issue',
  // An issue keeps every chat started for it (planning, the work, a review), and its view lists them.
  async run(t) {
    const runs = [{ key: 'k-work', sessionId: 's-work', at: Date.now() - 60e3, role: 'start', provider: 'codex' }, { key: null, sessionId: 's-plan', at: Date.now() - 7200e3, role: 'plan', provider: 'claude' }];
    const base = responder();
    const b = await t.open({ respond: (p, q, body) => (p === '/api/work' ? { body: { ...fixture, issues: fixture.issues.map((i, n) => (n === 0 ? { ...i, chat: { key: 'k-work', sessionId: 's-work', at: runs[0].at }, runs } : i)) } } : base(p, q, body)) });
    await sleep(600);
    await b.eval(`go('work'); return 1`); await sleep(1800);
    await b.eval(`window._opened = []; ChatUI.openKey = k => { _opened.push(['key', k]); return Promise.resolve(); }; ChatUI.open = o => { _opened.push(['id', o.sessionId]); return Promise.resolve(); }; return 1`);
    await b.eval(`await Work.openIssue(${JSON.stringify(fixture.issues[0].identifier)}); return 1`); await sleep(900);
    const list = await b.eval(`const box = document.querySelector('.wk-runs'); return box ? [...box.querySelectorAll('li')].map(li => li.textContent.replace(/\\s+/g, ' ').trim()) : null`);
    t.check('the issue lists every chat on it, by its part', !!list && list.length === 2 && /^Work · Codex/.test(list[0]) && /open now/.test(list[0]) && /^Plan · Claude/.test(list[1]), list);
    await b.eval(`[...document.querySelectorAll('.wk-runs button')][1].click(); return 1`); await sleep(300);
    t.check('and the planning chat opens from there', (await b.eval(`return _opened`)).some(x => x[0] === 'id' && x[1] === 's-plan'));
  },
}, {
  name: 'work workspace',
  async run(t) {
    const seen = [], controls = {}, b = await t.open({ respond: responder(seen, controls), width: 1512, height: 1000 });
    await t.shot(b, 'hub');
    await b.eval(`go('work'); return 1`); await sleep(1400);
    const audit = async mode => { const rows = await b.eval(textAudit); const bad = rows.filter(r => r.size < 11 || (!r.disabled && r.ratio < r.needed)); t.check(`${mode}: workspace text is readable`, !bad.length, bad.slice(0, 8)); };
    await audit('dark');
    // (Who you are on each comes from the server: wait for it rather than a set time; a busy PC can take longer.)
    t.check('shows Tyler’s Linear identity separately from GitHub', await b.eval(`const t0 = performance.now(); const ok = () => { const el = document.querySelector('.wk-identities'); return !!el && el.textContent.includes('Tyler') && el.textContent.includes('KatoGrey'); }; while (!ok() && performance.now() - t0 < 6000) await new Promise(r => setTimeout(r, 100)); return ok()`));
    t.check('linked colleague PR appears and its Linear issue is not duplicated', await b.eval(`return !!document.querySelector('.wk-row[data-key="latitudegames/latitude#19009"]') && !document.querySelector('.wk-row[data-key="VOY-2985"]')`));
    await t.shot(b, 'overview-dark');
    await b.eval(`document.querySelector('.wk-row').focus(); return 1`);
    await b.key('/', 'Slash', 191);
    t.check('slash focuses work search without opening the command menu', await b.eval(`return document.activeElement.id === 'wkSearch' && document.getElementById('palette').hidden`));
    await b.eval(`document.querySelector('.wk-row').focus(); return 1`);
    await b.key('ArrowDown', 'ArrowDown', 40);
    t.check('arrow keys move through the work queue', await b.eval(`return document.activeElement.dataset.key === 'latitudegames/latitude#19014'`));
    await b.key('Home', 'Home', 36);
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(500);
    t.check('Enter opens the focused item and detail loading preserves focus', await b.eval(`return document.querySelector('.wk-row.selected')?.dataset.key === 'latitudegames/latitude#18982' && document.activeElement.id === 'wkDetailTitle'`));
    t.check('patches are not fetched before Files is opened', !seen.some(x => x.p === '/api/prs/files'));
    t.check('overview has readiness, linked issue, and validation tools', await b.eval(`return document.querySelectorAll('.wk-gate').length === 4 && !!document.querySelector('[data-wk="issue-link"]') && !!document.querySelector('[data-wk="validate"]') && !!document.querySelector('[data-wk="handoff"]')`));
    await t.shot(b, 'readiness');
    await b.clickOn('.wk-detail-tabs [data-value="record"]');
    t.check('journal distinguishes a launched chat from recorded evidence', await b.eval(`return document.querySelectorAll('.wk-journal > .wk-record-timeline .wk-record-entry').length >= 2 && document.querySelector('[data-record-id="current-validation"]').textContent.includes('Chat started') && document.querySelector('[data-record-id="current-review"]').textContent.includes('Notes only')`));
    t.check('earlier evidence is folded under its original revision', await b.eval(`return !document.querySelector('.wk-record-earlier').open && document.querySelector('.wk-record-earlier').textContent.includes('bbbbbbb')`));
    await t.shot(b, 'journal-dark');
    await b.clickOn('[data-wk="record-add"]');
    await b.eval(`document.querySelector('#wrForm [name=notes]').value = 'yarn test voices — 18 passed. Build not run. <script>window.recordExecuted = true</script>'; document.querySelector('#wrForm [name=outcome]').value = 'passed'; return 1`);
    controls.staleRecord = true;
    await b.eval(`document.getElementById('wrForm').requestSubmit(); return 1`); await sleep(250);
    t.check('a stale revision keeps the evidence draft and displays the error', await b.eval(`return document.getElementById('workRecordDlg').open && document.querySelector('.wr-error').textContent.includes('new commits') && document.querySelector('#wrForm [name=notes]').value.includes('18 passed')`));
    controls.staleRecord = false;
    await b.eval(`document.getElementById('wrForm').requestSubmit(); return 1`); await sleep(250);
    t.check('a saved result keeps its revision and escapes untrusted notes', await b.eval(`return !document.getElementById('workRecordDlg').open && document.querySelector('[data-record-id="saved-result"]').textContent.includes('Build not run') && !window.recordExecuted`));
    await b.clickOn('[data-wk="record-edit"][data-id="saved-result"]');
    const evidenceNote = 'yarn test voices — 18 passed.\nChecked explicit voice intent and fallback selection.\n\nBuild not run. The server call site still needs review.';
    await b.eval(`document.querySelector('#wrForm [name=notes]').value = ${JSON.stringify(evidenceNote)}; return 1`);
    await t.shot(b, 'record-result');
    await b.eval(`document.getElementById('wrForm').requestSubmit(); return 1`); await sleep(250);
    t.check('editing a result updates the same entry and retains its revision', seen.some(x => x.p === '/api/prs/record' && x.body.id === 'saved-result' && x.body.head === fixture.prs[0].headSha && x.body.notes.includes('server call site')));
    controls.head = 'c'.repeat(40);
    await b.clickOn('[data-wk="refresh-detail"]'); await sleep(250);
    t.check('a new commit cannot inherit a passing result from an older revision', await b.eval(`return document.querySelector('.wk-record-empty').textContent.includes('No results for this revision') && document.querySelector('.wk-record-revision').textContent.includes('ccccccc') && document.querySelector('.wk-record-earlier').textContent.includes('18 passed')`));
    delete controls.head;
    await b.clickOn('[data-wk="refresh-detail"]'); await sleep(250);
    await b.clickOn('.wk-detail-tabs [data-value="overview"]');
    await b.clickOn('[data-wk="issue-link"]'); await sleep(250);
    await b.clickOn('[data-wk="back-detail"]'); await sleep(250);
    t.check('linked issue returns to its PR without losing the queue', await b.eval(`return document.querySelector('.wk-row.selected')?.dataset.key === 'latitudegames/latitude#18982'`));
    await b.clickOn('.wk-detail-tabs [data-value="checks"]');
    t.check('checks distinguish required and optional failures', await b.eval(`const groups = [...document.querySelectorAll('.wk-check-group')]; return groups.some(x => x.textContent.includes('Required') && x.textContent.includes('pr-policy')) && groups.some(x => x.textContent.includes('Optional') && x.textContent.includes('Typecheck') && x.textContent.includes('failed'))`));
    t.check('successful optional checks fold away while failures stay visible', await b.eval(`const fold = document.querySelector('.wk-check-settled'); return fold && !fold.open && fold.querySelectorAll('.wk-check-row').length === 4 && [...document.querySelectorAll('.wk-check-row')].some(row => row.textContent.includes('Typecheck') && !row.closest('details'))`));
    const savedScroll = await b.eval(`document.querySelector('.wk-check-settled').open = true; document.getElementById('wkInspector').scrollTop = 250; const scroll = document.getElementById('wkInspector').scrollTop; await Work.load(false); return scroll`); await sleep(200);
    t.check('background updates preserve expanded checks and reading position', await b.eval(`return document.querySelector('.wk-check-settled').open && document.getElementById('wkInspector').scrollTop === ${savedScroll}`));
    await b.eval(`document.querySelector('.wk-check-settled').open = false; document.getElementById('wkInspector').scrollTop = 380; return 1`);
    await t.shot(b, 'checks');
    await b.clickOn('.wk-detail-tabs [data-value="files"]'); await sleep(350);
    t.check('Files opens a wide review desk with package groups and a patch', await b.eval(`return !!document.querySelector('.wk-content.detail-focus') && document.querySelectorAll('.wk-file').length === 3 && document.querySelector('.wk-patch').textContent.includes('resolveVoice')`));
    await audit('diff'); await t.shot(b, 'files');
    await b.clickOn('[data-wk="file"][data-path="packages/server/voyage/src/actors.ts"]');
    t.check('file content is escaped instead of executing markup', await b.eval(`return !window.patchExecuted && document.querySelector('.wk-patch').textContent.includes('<script>')`));
    controls.staleFiles = true;
    await b.clickOn('[data-wk="refresh-detail"]'); await sleep(350);
    t.check('a changed PR revision offers refresh rather than stale patches', await b.eval(`return document.querySelector('.wk-error')?.textContent.includes('new commits') && !document.querySelector('.wk-patch')`));
    controls.staleFiles = false;
    await b.clickOn('.wk-error [data-wk="refresh-detail"]'); await sleep(350);
    t.check('refresh recovers the file review after a changed revision', await b.eval(`return !!document.querySelector('.wk-patch')`));
    await b.clickOn('[data-wk="expand-detail"]');
    await b.clickOn('[data-wk="detail-tab"][data-value="threads"]');
    t.check('review feedback is readable in the workspace', await b.eval(`return document.getElementById('wkInspector').textContent.includes('fallback drops the requested voice')`));
    await t.shot(b, 'review-threads');
    await b.clickOn('[data-wk="close-detail"]');
    t.check('closing details returns keyboard focus to the selected row', await b.eval(`return document.activeElement.dataset.key === 'latitudegames/latitude#18982'`));
    await b.eval(`const q = document.getElementById('wkSearch'); q.value = '3008'; q.dispatchEvent(new Event('input', {bubbles:true})); return 1`);
    t.check('search finds a Linear issue by its number', await b.eval(`return document.querySelectorAll('.wk-row').length === 1 && document.querySelector('.wk-row').dataset.key === 'VOY-3008'`));
    await b.eval(`const q = document.getElementById('wkSearch'); q.value = ''; q.dispatchEvent(new Event('input', {bubbles:true})); return 1`);
    await b.clickOn('[data-wk="filter"][data-value="attention"]');
    t.check('attention filter excludes PRs still awaiting CI and merged PRs', await b.eval(`return document.querySelectorAll('.wk-row').length === 3 && !document.querySelector('.wk-row[data-key="latitudegames/latitude#19009"]')`));
    await b.clickOn('.wk-row'); await sleep(200);
    t.check('previous navigation stops at the first item', await b.eval(`return document.querySelector('[data-wk="previous"]').disabled`));
    await b.clickOn('[data-wk="next"]'); await sleep(200);
    await b.clickOn('[data-wk="next"]'); await sleep(200);
    t.check('detail navigation follows the filtered queue and stops at its end', await b.eval(`return document.querySelector('.wk-row.selected').dataset.key === 'latitudegames/latitude#19021' && document.querySelector('[data-wk="next"]').disabled && document.querySelector('.wk-detail-nav').textContent.includes('3 / 3')`));
    await b.clickOn('[data-wk="previous"]'); await sleep(200);
    t.check('previous item returns through the same queue', await b.eval(`return document.querySelector('.wk-row.selected').dataset.key === 'latitudegames/latitude#19014'`));
    await b.clickOn('[data-wk="close-detail"]');
    await b.clickOn('[data-wk="filter"][data-value="all"]');
    await b.clickOn('[data-wk="layout"][data-value="board"]');
    t.check('board view keeps all items available', await b.eval(`return !!document.querySelector('.wk-results.as-board') && document.querySelectorAll('.wk-row').length === 7`));
    await t.shot(b, 'board');
    await b.clickOn('[data-wk="layout"][data-value="list"]');
    await b.eval(`Look.set({mode:'light'}); return 1`); await sleep(400); await t.shot(b, 'overview-light');
    await audit('light');
    t.check('pasted PR URLs and issue IDs have direct command-palette actions', await b.eval(`return sayItems('https://github.com/latitudegames/latitude/pull/18982').length === 2 && sayItems('VOY-3012').some(x => x.t.includes('VOY-3012'))`));
    await b.clickOn('[data-wk="select"][data-key="latitudegames/latitude#18982"]'); await sleep(300);
    await b.clickOn('.wk-detail-tabs [data-value="record"]'); await t.shot(b, 'journal-light'); await audit('journal light');
    for (const [word, action] of [['Validate changes', 'validate'], ['Prepare handoff', 'handoff']]) {
      await b.eval(`const entry = palItems(${JSON.stringify(word)}).find(x => x.t?.includes('#18982')); if (!entry) throw new Error('Missing contextual command'); entry.run(); return 1`);
      await b.eval(`const choice = [...document.querySelectorAll('#menu button')].find(b => b.textContent.includes('Codex')); if (!choice) throw new Error('Missing provider choice'); choice.click(); return 1`); await sleep(250);
      t.check(`${word} keeps the selected PR and provider`, seen.some(x => x.p === '/api/prs/act' && x.body.action === action && x.body.n === 18982 && x.body.provider === 'codex' && x.body.fresh));
    }
    await b.clickOn('#wkInspector [data-wk="cross-review"]');
    t.check('review launcher carries the selected PR and preserves CLI defaults', await b.eval(`return document.querySelector('#xrForm [name=url]').value.endsWith('/18982') && document.querySelector('#xrForm [name=model]').value === '' && document.querySelector('#xrForm [name=effort]').value === ''`));
    await t.shot(b, 'cross-review');
    await b.eval(`document.querySelector('#xrForm [name=instructions]').value = 'Keep the scope small.'; document.querySelector('#xrForm').requestSubmit(); return 1`); await sleep(400);
    const launched = seen.find(x => x.p === '/api/prs/act' && x.body.action === 'cross-review');
    t.check('review launch submits the PR and user instructions', launched?.body.action === 'cross-review' && launched?.body.instructions === 'Keep the scope small.', seen);
    t.check('launch failure keeps the instructions and shows the server error', await b.eval(`return !document.querySelector('.xr-error').hidden && document.querySelector('.xr-error').textContent.includes('Test launch captured') && document.querySelector('#xrForm [name=instructions]').value === 'Keep the scope small.'`));
    await b.esc();
    await b.eval(`openPrs(); return 1`); await sleep(250);
    t.check('global Pull requests opens the workspace instead of a second PR window', await b.eval(`return S.view === 'work' && !document.getElementById('prDlg')?.open && document.querySelector('[data-wk="filter"][data-value="prs"]').getAttribute('aria-pressed') === 'true'`));
    await b.eval(`Look.set({theme:'malibu',mode:'dark'}); return 1`); await sleep(350); await t.shot(b, 'illustrated');
    const phone = await t.open({ respond: responder(), width: 390, height: 844, mobile: true });
    await phone.eval(`go('work'); return 1`); await sleep(900);
    t.check('phone page has no horizontal overflow', await phone.eval(`return document.documentElement.scrollWidth <= window.innerWidth`));
    await t.shot(phone, 'phone');
    await phone.clickOn('[data-wk="select"][data-key="latitudegames/latitude#18982"]'); await sleep(500);
    t.check('phone details are visible and in view', await phone.eval(`const r = document.getElementById('wkInspector').getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.top < innerHeight`));
    await phone.clickOn('#navToggle'); await phone.esc();
    t.check('Escape closes phone navigation while preserving the selected PR', await phone.eval(`return !document.body.classList.contains('nav-open') && document.querySelector('.wk-row.selected')?.dataset.key === 'latitudegames/latitude#18982' && document.activeElement.id === 'navToggle'`));
    await t.shot(phone, 'phone-detail');
    await phone.clickOn('.wk-detail-tabs [data-value="files"]'); await sleep(350);
    t.check('phone file review stays inside the screen', await phone.eval(`return !!document.querySelector('.wk-patch') && document.documentElement.scrollWidth <= innerWidth`));
    await phone.eval(`const picker = document.getElementById('wkFileSelect'); picker.value = 'docs/voices.md'; picker.dispatchEvent(new Event('change', {bubbles:true})); return 1`);
    t.check('phone file picker switches the patch without opening another page', await phone.eval(`return document.querySelector('.wk-patch').textContent.includes('# Voice selection') && document.getElementById('wkFileSelect').getBoundingClientRect().width > 0`));
    await phone.eval(`document.querySelector('.wk-detail-tabs').scrollIntoView({block:'start'}); return 1`);
    await t.shot(phone, 'phone-files');
    await phone.clickOn('.wk-detail-tabs [data-value="record"]'); await sleep(200);
    t.check('phone journal has no horizontal overflow', await phone.eval(`return !!document.querySelector('.wk-journal') && document.documentElement.scrollWidth <= innerWidth`));
    await phone.eval(`document.querySelector('.wk-detail-tabs').scrollIntoView({block:'start'}); return 1`); await t.shot(phone, 'phone-journal');
    await phone.clickOn('[data-wk="record-add"]');
    t.check('phone result entry fits the viewport', await phone.eval(`const d = document.getElementById('workRecordDlg').getBoundingClientRect(); return d.left >= 0 && d.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth`));
    await t.shot(phone, 'phone-record-result'); await phone.esc();
    const large = await t.open({ respond: responder(), width: 1280, height: 900 });
    await large.eval(`Look.set({text:130,ui:125,contrast:true}); go('work'); return 1`); await sleep(700);
    t.check('larger interface and contrast keep the page inside the window', await large.eval(`return document.documentElement.scrollWidth <= innerWidth + 1`));
    await t.shot(large, 'large-interface');
    // The start-page preference is opt-in, and the same control undoes it.
    await b.eval(`Look.set({theme:'crimson',mode:'dark'}); document.querySelector('[data-wk="home"]').click(); location.reload(); return 1`); await sleep(800);
    // (Up to 15 s for the reload to finish: GitHub's Macs can take longer than a fixed wait.)
    let home = false;
    for (let i = 0; i < 50 && !home; i++) { try { home = await b.eval(`return document.readyState === 'complete' && typeof S !== 'undefined' && S.view === 'work' && !!document.querySelector('[data-wk="home"]')`); } catch { /* still loading */ } if (!home) await sleep(300); }
    t.check('the chosen start page opens after a reload', await b.eval(`return S.view === 'work' && store('start-page') === 'work'`));
    await b.eval(`document.querySelector('[data-wk="home"]').click(); return 1`);
    t.check('the start-page preference can be undone', await b.eval(`return store('start-page') === 'hub'`));
  },
}, {
  name: 'work: GitHub PR details',
  async run(t) {
    const original = fixture.prs[0], headRepo = 'fork/latitude', mergeSha = 'e'.repeat(40);
    const mergeCandidate = fixture.prs[1];
    const items = [check('policy', 'cancelled', true), check('Typecheck', 'failed', false), { ...check('Deploy', 'pending', null), result: 'WAITING', workflow: 'Preview', event: 'pull_request' }];
    const checkData = { ...checks(items), complete: false, requirementsKnown: false, cancelled: 1, required: { passed: 0, failed: 1, pending: 0 }, source: 'merge', sha: mergeSha };
    const p = { ...original, open: 0, headRepo, threadsComplete: false, mergeQueue: true, checks: checkData, comments: [{ author: 'teammate', body: 'Please confirm this covers forks.', url: original.url + '#issuecomment-1' }], commentsComplete: false,
      reviews: [{ author: 'reviewer', state: 'CHANGES_REQUESTED', body: 'Keep the branch source visible.', url: original.url + '#pullrequestreview-2' }] };
    const base = responder();
    let mergeRequest = null;
    const b = await t.open({ respond: (url, q, body) => {
      if (url === '/api/prs/detail' && Number(q.get('n')) === original.number) return { body: { ...p, body: 'A change from a fork.', threads: [], reviewers: [], reviewersComplete: false } };
      if (url === '/api/prs/detail' && Number(q.get('n')) === mergeCandidate.number) return { body: { ...mergeCandidate, checks: goodChecks, mergeState: 'CLEAN', mergeQueueEnabled: true, mergeQueue: !!mergeRequest } };
      if (url === '/api/prs/merge') { mergeRequest = body; return { body: { ok: true, outcome: 'queued' } }; }
      return base(url, q, body);
    }, width: 1360, height: 900 });
    await b.eval(`go('work'); return 1`); await sleep(1100);
    await b.clickOn('[data-wk="select"][data-key="latitudegames/latitude#18982"]'); await sleep(350);
    t.check('the list and inspector show the same new queue state and revision link', await b.eval(`const a = document.querySelector('.wk-row.selected .wk-status'), h = document.querySelector('#wkInspector .wk-status'), ref = document.querySelector('.wk-revision a'); return a.textContent === 'In merge queue' && h.textContent === a.textContent && ref.href.includes('/${headRepo}/commit/') && !document.querySelector('#wkInspector [data-wk="merge"]')`));
    t.check('partial reviewers and feedback are not presented as absent', await b.eval(`const text = document.getElementById('wkInspector').textContent; return /Requested reviewersUnavailable/.test(text) && text.includes('Partial list') && !text.includes('None requested')`));
    await b.clickOn('.wk-detail-tabs [data-value="checks"]');
    t.check('checks show their tested revision, specific result, and unknown requirement', await b.eval(`const s = document.querySelector('.wk-tab-body'); return s.textContent.includes('GitHub test merge commit') && s.querySelector('a').href.endsWith('/${mergeSha}') && s.textContent.includes('1 cancelled') && s.textContent.includes('Requirement unknown') && s.textContent.includes('Preview · pull request') && s.textContent.includes('waiting') && s.textContent.includes('Some check results are unavailable')`));
    await b.clickOn('.wk-detail-tabs [data-value="threads"]');
    t.check('conversation, review rationale, and incomplete thread reads are visible', await b.eval(`const s = document.querySelector('.wk-tab-body'); return s.textContent.includes('Please confirm this covers forks.') && s.textContent.includes('Partial comment list') && s.textContent.includes('Partial thread list') && s.textContent.includes('Keep the branch source visible.') && !!s.querySelector('a[href$="#issuecomment-1"]') && !!s.querySelector('a[href$="#pullrequestreview-2"]')`));
    await b.clickOn('#wkInspector [data-wk="next"]'); await sleep(350);
    await b.clickOn('#wkInspector [data-wk="merge"]');
    t.check('a required merge queue has a queue-specific confirmation', await b.eval(`return document.querySelector('.choice-dlg[open] button[value="now"]').textContent === 'Submit to merge queue'`));
    await b.clickOn('.choice-dlg[open] button[value="now"]'); await sleep(550);
    t.check('merge uses the inspected head and reports GitHub’s confirmed queue outcome', mergeRequest?.head === mergeCandidate.headSha && mergeRequest.n === mergeCandidate.number && await b.eval(`return /Added #19014 to the merge queue/.test(document.getElementById('toaster').textContent) && document.querySelector('#wkInspector .wk-status').textContent === 'In merge queue'`), mergeRequest);
  },
}, {
  name: 'work: PR keyboard focus after refresh',
  async run(t) {
    const base = responder(), external = pr(19100, 'PR opened by URL');
    let hidePolicy = false;
    const b = await t.open({ respond: (p, q, body) => {
      if (p === '/api/prs/detail' && Number(q.get('n')) === external.number) return { body: external };
      const response = base(p, q, body);
      if (p === '/api/prs/detail' && hidePolicy) {
        const result = response.body;
        return { body: { ...result, checks: checks(result.checks.items.filter(c => c.name !== 'pr-policy')) } };
      }
      return response;
    }, width: 1360, height: 900 });
    await b.eval(`go('work'); return 1`); await sleep(900);
    await b.clickOn('[data-wk="select"][data-key="latitudegames/latitude#18982"]'); await sleep(350);
    await b.clickOn('.wk-detail-tabs [data-value="checks"]');
    const retained = selector => b.eval(`const s = ${JSON.stringify(selector)}; document.querySelector(s).focus(); await Work.load(false); return document.activeElement.matches(s)`);
    const focusPolicy = () => b.eval(`const link = [...document.querySelectorAll('.wk-check-row')].find(e => e.textContent.includes('pr-policy')); link.focus(); return true`);
    await focusPolicy();
    t.check('refresh preserves focus on the same check, even when other checks share its link', await b.eval(`await Work.load(false); return document.activeElement.classList.contains('wk-check-row') && document.activeElement.textContent.includes('pr-policy')`));
    t.check('refresh preserves focus on the optional checks disclosure', await retained('.wk-check-settled summary'));
    await focusPolicy(); hidePolicy = true;
    t.check('when a check disappears, focus returns to the current detail tab', await b.eval(`await Work.load(false); return document.activeElement.matches('.wk-detail-tabs [data-value="checks"]')`));
    await b.clickOn('.wk-detail-tabs [data-value="files"]'); await sleep(350);
    t.check('refresh preserves focus in the patch reader', await retained('.wk-patch'));
    await b.eval(`await openWorkPr(${JSON.stringify(external.url)}); return true`);
    await b.esc();
    t.check('closing a PR opened by URL returns focus to Open a PR', await b.eval(`return document.activeElement.matches('.wk-header-actions [data-wk="open-pr"]')`));
    const phone = await t.open({ respond: responder(), width: 320, height: 720, mobile: true });
    await phone.eval(`await openWorkPr(${JSON.stringify(fixture.prs[0].url)}); return true`);
    t.check('refresh preserves the scrolled detail tab strip on a narrow phone', await phone.eval(`const tabs = document.querySelector('.wk-detail-tabs'); tabs.scrollLeft = tabs.scrollWidth; const at = tabs.scrollLeft; await Work.load(false); return at > 0 && document.querySelector('.wk-detail-tabs').scrollLeft === at`));
  },
}, {
  name: 'work model refresh recovers a missing list',
  async run(t) {
    const base = responder();
    const model = (value, label) => ({ defaultModel: label, efforts: [], models: [{ value, label, efforts: [] }] });
    const claude = model('opus', 'Opus'), codex = model('gpt-6', 'GPT-6');
    let freshReads = 0, release;
    const ready = new Promise(resolve => { release = resolve; });
    const b = await t.open({ respond: async (p, q, body) => {
      if (p !== '/api/work/models') return base(p, q, body);
      if (q.get('fresh') !== '1') return { body: { claude, codex: null } };
      freshReads++;
      await ready;
      return { body: { claude, codex } };
    } });
    const offered = (prov, value) => offeredWorkModel(b, prov, value);
    await b.eval(`go('work'); return 1`);
    const initial = await waitUntil(() => offered('claude', 'opus'));
    t.check('the partial list shows its available model', initial && !await offered('codex', 'gpt-6'));
    if (!await waitUntil(() => b.eval(`return !!document.querySelector('button[data-wk="refresh"]:not(:disabled)')`))) throw new Error('Work did not finish loading.');
    await b.clickOn('button[data-wk="refresh"]');
    const requested = await waitUntil(() => freshReads > 0, 4000);
    t.check('Refresh rechecks the model list while keeping known models', requested && await offered('claude', 'opus') && !await offered('codex', 'gpt-6'), { freshReads });
    release();
    t.check('the recovered model becomes available without reloading', requested && await waitUntil(() => offered('codex', 'gpt-6')));
  },
}, {
  name: 'work runs with',
  // The model and effort each assistant runs with, chosen on Your work, go with every chat started there.
  async run(t) {
    const seen = [], base = responder(seen);
    const all = ['low', 'medium', 'high', 'xhigh', 'max'];
    const models = {
      claude: { defaultModel: 'Opus 5.5', defaultEffort: 'high', efforts: all, models: [{ value: 'opus', label: 'Opus', note: '', efforts: all }, { value: 'sonnet', label: 'Sonnet', note: '', efforts: ['low', 'medium', 'high'] }, { value: 'haiku', label: 'Haiku', note: '', efforts: [] }] },
      codex: { defaultModel: 'GPT-6', defaultEffort: 'medium', efforts: ['low', 'medium', 'high'], models: [{ value: 'gpt-6', label: 'GPT-6', note: '', efforts: ['low', 'medium', 'high', 'xhigh'] }, { value: 'gpt-6-mini', label: 'GPT-6 mini', note: '', efforts: ['low', 'medium'] }] },
    };
    const b = await t.open({ respond: (p, q, body) => (p === '/api/work/models' ? { body: models } : base(p, q, body)), width: 1512, height: 1000 });
    await b.eval(`localStorage.removeItem('work-run')`);
    await openWorkWithModels(b);
    const row = () => b.eval(`const r = document.querySelector('.wk-runwith'); return r && { text: r.textContent.replace(/\\s+/g, ' '), cm: r.querySelector('[data-wkm="claude-model"]').value, ce: r.querySelector('[data-wkm="claude-effort"]').value, xm: r.querySelector('[data-wkm="codex-model"]')?.value, efforts: [...r.querySelectorAll('[data-wkm="claude-effort"] option')].map(o => o.value) }`);
    let r = await row();
    t.check('Runs with shows each assistant with its own defaults', r && /Default \(Opus 5\.5\)/.test(r.text) && /Default \(GPT-6\)/.test(r.text) && r.cm === '' && r.ce === '', r);
    const pick = (sel, v) => b.eval(`const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change', { bubbles: true })); return 1`);
    await pick('[data-wkm="claude-model"]', 'opus'); await pick('[data-wkm="claude-effort"]', 'max'); await sleep(200);
    await pick('[data-wkm="claude-model"]', 'sonnet'); await sleep(200);
    r = await row();
    t.check('a model that doesn’t offer the chosen effort goes back to its default effort', r.cm === 'sonnet' && r.ce === '' && !r.efforts.includes('max'), r);
    await pick('[data-wkm="claude-effort"]', 'high'); await pick('[data-wkm="codex-model"]', 'gpt-6-mini'); await sleep(200);
    await reloadWork(b);
    await openWorkWithModels(b);
    r = await row();
    t.check('the choice is kept on this device', r && r.cm === 'sonnet' && r.ce === 'high' && r.xm === 'gpt-6-mini', r);
    await t.shot(b, 'row');
    await b.clickOn('[data-wk="select"][data-key="latitudegames/latitude#18982"]'); await sleep(400);
    await b.eval(`const entry = palItems('Validate changes').find(x => x.t?.includes('#18982')); if (!entry) throw new Error('Missing contextual command'); entry.run(); return 1`); await sleep(250);
    const menu = await b.eval(`return [...document.querySelectorAll('#menu button')].map(x => x.textContent.replace(/\\s+/g, ' ').trim())`);
    t.check('the account menu says what each will run with', menu.some(x => /Claude/.test(x) && /Sonnet, high effort/.test(x)) && menu.some(x => /Codex/.test(x) && /GPT-6 mini/.test(x)), menu);
    await b.eval(`const choice = [...document.querySelectorAll('#menu button')].find(x => /Claude/.test(x.textContent)); choice.click(); return 1`); await sleep(300);
    const claude = seen.filter(x => x.p === '/api/prs/act' && x.body.action === 'validate').pop();
    t.check('a Claude chat starts with the chosen model and effort', claude && claude.body.provider === 'claude' && claude.body.model === 'sonnet' && claude.body.effort === 'high', claude && claude.body);
    await b.eval(`const entry = palItems('Prepare handoff').find(x => x.t?.includes('#18982')); entry.run(); return 1`); await sleep(250);
    await b.eval(`const choice = [...document.querySelectorAll('#menu button')].find(x => /Codex/.test(x.textContent)); choice.click(); return 1`); await sleep(300);
    const codex = seen.filter(x => x.p === '/api/prs/act' && x.body.action === 'handoff').pop();
    t.check('a Codex chat starts with Codex’s choice, not Claude’s', codex && codex.body.provider === 'codex' && codex.body.model === 'gpt-6-mini' && !codex.body.effort, codex && codex.body);
    await b.clickOn('#wkInspector [data-wk="cross-review"]'); await sleep(300);
    const xr = await b.eval(`const f = document.querySelector('#xrForm'); return { model: f.model.value, effort: f.effort.value, cx: f.codexModel.value, open: f.querySelector('.xr-options').open }`);
    t.check('cross-model review starts with the same choices', xr.model === 'sonnet' && xr.effort === 'high' && xr.cx === 'gpt-6-mini' && xr.open, xr);
    await t.shot(b, 'runs-with');
    await b.esc();
    const phone = await t.open({ respond: (p, q, body) => (p === '/api/work/models' ? { body: models } : base(p, q, body)), width: 390, height: 844, mobile: true });
    await openWorkWithModels(phone);
    t.check('on a phone the row fits the screen', await phone.eval(`return !!document.querySelector('.wk-runwith') && document.documentElement.scrollWidth <= innerWidth + 1`));
    await t.shot(phone, 'runs-with-phone');
  },
}, {
  name: 'work defaults and a fresh chat',
  // Gemini's default beside Claude's and Codex's, picked from what it offers; a free-form chat about a PR; This PC's
  // setup check with its fixes; and cross-model review's dropdowns.
  async run(t) {
    const seen = [], base = responder(seen);
    const all = ['low', 'medium', 'high', 'xhigh', 'max'];
    const models = {
      claude: { defaultModel: 'Opus 5.5', defaultEffort: 'high', efforts: all, models: [{ value: 'opus', label: 'Opus', note: '', efforts: all }, { value: 'sonnet', label: 'Sonnet', note: '', efforts: ['low', 'medium', 'high'] }, { value: 'haiku', label: 'Haiku', note: '', efforts: [] }] },
      codex: { defaultModel: 'GPT-6', defaultEffort: 'medium', efforts: ['low', 'medium', 'high'], models: [{ value: 'gpt-6', label: 'GPT-6', note: '', efforts: ['low', 'medium', 'high', 'xhigh'] }, { value: 'gpt-6-mini', label: 'GPT-6 mini', note: '', efforts: ['low', 'medium'] }] },
      gemini: { defaultModel: 'Gemini 4 Argon (Medium)', defaultEffort: null, efforts: [], models: [{ value: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)', note: '', efforts: [] }, { value: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)', note: '', efforts: [] }] },
    };
    const setup = { root: 'C:\\Latitude', windows: true, checks: [
      { id: 'node', label: 'Node', state: 'fix', detail: '24.16.0 here; the repo uses 24.22.1 (.nvmrc).', fix: 'chat' },
      { id: 'longpaths', label: 'Long file paths', state: 'fix', detail: 'Off: some files in this repo have paths longer than Windows allows by default.', fix: 'here' },
      { id: 'env', label: 'Secrets to run the app here', state: 'info', detail: 'Only needed to run the app on this PC (yarn api, yarn web).', fix: 'open' },
      { id: 'hooks', label: 'Git hooks', state: 'ok', detail: 'Installed (yarn prepare).', fix: null },
    ] };
    const captured = { status: 409, body: { error: 'Test launch captured. No model was started.' } };
    const respond = (p, q, body) => {
      if (p === '/api/work/models') return { body: models };
      if (p === '/api/work/setup') { seen.push({ p, query: Object.fromEntries(q) }); return { body: setup }; }
      if (p === '/api/work/setup-fix') {
        seen.push({ p, body });
        if (body.id !== 'longpaths') return captured;
        setup.checks[1] = { ...setup.checks[1], state: 'ok', detail: 'On (git core.longpaths).', fix: null };
        return { body: { done: 'Long file paths are on.' } };
      }
      if (p === '/api/prs/open-chat') { seen.push({ p, body }); return captured; }
      return base(p, q, body);
    };
    const b = await t.open({ respond, gemini: true, width: 1512, height: 1000 });
    await b.eval(`localStorage.removeItem('work-run')`);
    await openWorkWithModels(b, [['gemini', 'gemini-4-argon-high']]);
    const g = await b.eval(`const r = document.querySelector('.wk-runwith'); return r && { label: r.querySelector('.wk-run-label').textContent, gem: !!r.querySelector('[data-wkm="gemini-model"]'), gemEffort: !!r.querySelector('[data-wkm="gemini-effort"]'), opts: [...r.querySelectorAll('[data-wkm="gemini-model"] option')].map(o => o.textContent) }`);
    t.check('Defaults has Gemini too, picked from its models (its effort is in their names)', g && g.label === 'Defaults' && g.gem && !g.gemEffort && g.opts[0] === 'Default (Gemini 4 Argon (Medium))' && g.opts.includes('Gemini 4 Argon (High)'), g);
    const pick = (sel, v) => b.eval(`const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('change', { bubbles: true })); return 1`);
    await pick('[data-wkm="gemini-model"]', 'gemini-4-argon-high'); await pick('[data-wkm="codex-model"]', 'gpt-6-mini'); await sleep(250);
    t.check('the Gemini default is kept on this device', await b.eval(`return JSON.parse(localStorage.getItem('work-run')).gemini.model === 'gemini-4-argon-high'`));

    // A new chat about a PR: free-form, with the assistant's default.
    await b.clickOn('[data-wk="select"][data-key="latitudegames/latitude#18982"]'); await sleep(500);
    await b.clickOn('#wkInspector [data-wk="prchat"]'); await sleep(250);
    const menu = await b.eval(`return [...document.querySelectorAll('#menu button')].map(x => x.textContent.replace(/\\s+/g, ' ').trim())`);
    t.check('a new chat about a PR can go to Claude, Codex or Gemini, each with its default', menu.some(x => /Claude/.test(x)) && menu.some(x => /Codex/.test(x) && /GPT-6 mini/.test(x)) && menu.some(x => /Gemini/.test(x) && /Gemini 4 Argon \(High\)/.test(x)), menu);
    await t.shot(b, 'fresh-chat-menu');
    await b.eval(`[...document.querySelectorAll('#menu button')].find(x => /Gemini/.test(x.textContent)).click(); return 1`); await sleep(400);
    const fresh = seen.filter(x => x.p === '/api/prs/open-chat').pop();
    t.check('it asks for a chat about that PR with nothing sent, on Gemini’s default', fresh && fresh.body.provider === 'gemini' && fresh.body.model === 'gemini-4-argon-high' && fresh.body.repo === 'latitudegames/latitude' && fresh.body.n === 18982 && !fresh.body.action && !fresh.body.text, fresh && fresh.body);
    t.check('it’s in More… and Ctrl+K too', await b.eval(`return !!palItems('New chat about').find(x => x.t?.includes('#18982'))`));
    await b.eval(`palItems('New chat about').find(x => x.t?.includes('#18982')).run(); return 1`); await sleep(250);
    await b.eval(`[...document.querySelectorAll('#menu button')].find(x => /Claude/.test(x.textContent)).click(); return 1`); await sleep(400);
    const viaClaude = seen.filter(x => x.p === '/api/prs/open-chat').pop();
    t.check('with Claude it carries Claude’s default, not Gemini’s', viaClaude && viaClaude.body.provider === 'claude' && !viaClaude.body.model, viaClaude && viaClaude.body);

    // This PC: one closed line, the list when opened, fixes here and through a chat.
    const pc = () => b.eval(`const d = document.querySelector('.wk-setup-box'); return d && { sum: d.querySelector('summary').textContent.replace(/\\s+/g, ' '), open: d.open, rows: d.querySelectorAll('.wk-setup-row').length, first: d.querySelector('.wk-setup-row b')?.textContent }`);
    let st = await pc();
    t.check('This PC sums up the clone’s setup in one closed line', st && /2 things to fix/.test(st.sum) && /1 note/.test(st.sum) && !st.open && st.rows === 4 && st.first === 'Node', st);
    await b.clickOn('.wk-setup-box summary'); await sleep(250);
    await t.shot(b, 'this-pc');
    await b.clickOn('[data-wk="setup-fix"][data-id="longpaths"]'); await sleep(700);
    const here = seen.filter(x => x.p === '/api/work/setup-fix').pop();
    st = await pc();
    t.check('a fix done here asks the PC, checks again and stays open', here && here.body.id === 'longpaths' && !here.body.provider && seen.some(x => x.p === '/api/work/setup' && x.query.fresh === '1') && st.open && /1 thing to fix/.test(st.sum), { body: here && here.body, st });
    await b.clickOn('[data-wk="setup-fix"][data-id="node"]'); await sleep(250);
    await b.eval(`[...document.querySelectorAll('#menu button')].find(x => /Codex/.test(x.textContent)).click(); return 1`); await sleep(400);
    const viaChat = seen.filter(x => x.p === '/api/work/setup-fix' && x.body.id === 'node').pop();
    t.check('a fix through a chat goes to the assistant chosen, with its default', viaChat && viaChat.body.provider === 'codex' && viaChat.body.model === 'gpt-6-mini', viaChat && viaChat.body);
    const audit = await b.eval(textAudit); const bad = audit.filter(r => r.size < 11 || (!r.disabled && r.ratio < r.needed));
    t.check('the new pieces are readable', !bad.length, bad.slice(0, 8));

    // Cross-model review: dropdowns of what each assistant offers.
    await b.eval(`localStorage.setItem('work-run', JSON.stringify({ claude: { model: 'opus', effort: 'max' }, codex: { model: 'gpt-6-mini', effort: '' }, gemini: { model: '', effort: '' } }))`);
    await reloadWork(b);
    await openWorkWithModels(b, [['gemini', 'gemini-4-argon-high']]);
    await b.clickOn('[data-wk="select"][data-key="latitudegames/latitude#18982"]'); await sleep(500);
    await b.clickOn('#wkInspector [data-wk="cross-review"]'); await sleep(400);
    let xr = await b.eval(`const f = document.querySelector('#xrForm'); return { kinds: [f.model, f.effort, f.codexModel, f.codexEffort].map(x => x.tagName), model: f.model.value, effort: f.effort.value, cx: f.codexModel.value, models: [...f.model.options].map(o => o.value), open: f.querySelector('.xr-options').open }`);
    t.check('cross-model review picks from dropdowns, starting on Your work’s defaults', xr.kinds.every(k => k === 'SELECT') && xr.model === 'opus' && xr.effort === 'max' && xr.cx === 'gpt-6-mini' && xr.models.join() === ',opus,sonnet,haiku' && xr.open, xr);
    await b.eval(`const e = document.querySelector('#xrForm').model; e.value = 'sonnet'; e.dispatchEvent(new Event('change', { bubbles: true })); return 1`); await sleep(150);
    xr = await b.eval(`const f = document.querySelector('#xrForm'); return { model: f.model.value, effort: f.effort.value, efforts: [...f.effort.options].map(o => o.value) }`);
    t.check('a model without the chosen effort goes back to its default effort', xr.model === 'sonnet' && xr.effort === '' && !xr.efforts.includes('max'), xr);
    await t.shot(b, 'cross-review-picks');
    await b.esc();

    const phone = await t.open({ respond, gemini: true, width: 390, height: 844, mobile: true });
    await openWorkWithModels(phone, [['gemini', 'gemini-4-argon-high']]);
    await phone.eval(`document.querySelector('.wk-setup-box').open = true; return 1`); await sleep(150);
    t.check('on a phone Defaults and This PC fit the screen', await phone.eval(`return !!document.querySelector('[data-wkm="gemini-model"]') && !!document.querySelector('.wk-setup-box') && document.documentElement.scrollWidth <= innerWidth + 1`));
    await t.shot(phone, 'defaults-phone');
  },
}, {
  name: 'work: nothing to start with',
  // No dead ends: an empty board offers to connect what fills it, and a menu of who starts something, when nobody
  // can, says so, with where to sign in.
  async run(t) {
    const base = responder(), state = { empty: true };
    const respond = (p, q, body) => (p === '/api/work' && state.empty ? { body: { gh: { installed: true, signedIn: false }, linear: { connected: false }, at: Date.now(), issues: [], prs: [] } } : base(p, q, body));
    const b = await t.open({ respond, width: 1440, height: 900 });
    await b.eval(`go('work'); return 1`);
    // (The board comes from the server: wait for it, up to a few seconds on a busy PC, and say how long it took.)
    await b.eval(`const t0 = performance.now(); while (!document.querySelector('.wk-no-results') && performance.now() - t0 < 6000) await new Promise(r => setTimeout(r, 50)); return Math.round(performance.now() - t0)`);
    const empty = await b.eval(`const e = document.querySelector('.wk-no-results'); return e && { text: e.textContent.replace(/\\s+/g, ' '), btn: (e.querySelector('[data-wk="connections"]') || {}).textContent }`);
    t.check('an empty board offers to connect GitHub and Linear', !!empty && /Nothing here yet/.test(empty.text) && empty.btn === 'Connect GitHub and Linear', empty);
    await b.eval(`document.querySelector('.wk-no-results').scrollIntoView({ block: 'center' }); return 1`); await sleep(200);
    await t.shot(b, 'empty-board');
    await b.clickOn('.wk-no-results [data-wk="connections"]'); await sleep(500);
    t.check('which opens Connections', await b.eval(`return !!(document.getElementById('connDlg') || {}).open`));
    await b.eval(`document.getElementById('connDlg').close(); return 1`);
    // Work to do, and nobody signed in to start a chat on it.
    state.empty = false;
    await b.eval(`await Work.load(true); S.accounts.forEach(a => { a.signedIn = false; }); S.codex.signedIn = false; return 1`); await sleep(400);
    await b.clickOn('[data-wk="select"][data-key="VOY-3012"]'); await sleep(400);
    await b.clickOn('#wkInspector [data-wk="plan"]'); await sleep(300);
    const menu = await b.eval(`const m = document.getElementById('menu'); return { open: !m.hidden, say: (m.querySelector('.m-empty') || {}).textContent, btn: (m.querySelector('button') || { textContent: '' }).textContent.replace(/\\s+/g, ' ').trim(), focus: document.activeElement.classList.contains('m-next') }`);
    t.check('a menu of who starts it, when nobody can, says so, with where to sign in', menu.open && menu.say === 'No signed-in account can start this.' && /Sign in to an account/.test(menu.btn) && menu.focus, menu);
    await t.shot(b, 'nobody-can-start');
    await b.clickOn('#menu .m-next'); await sleep(900);
    t.check('which opens Setup at the sign-ins', await b.eval(`return document.getElementById('setup').open && !!document.getElementById('st-health')`));
  },
}, {
  name: 'work: slack post',
  // A pull request's Slack post (ui/slack-post.js): Your work's button, a chat's side panel and /slack
  // open it. It drafts at once (asking for a review while the PR waits for one), again for the other kind or with a
  // note, keeps what you changed until you ask for a new one, and Copy copies it and closes.
  async run(t) {
    const demo = require('./demo');
    const seen = [], base = responder(seen);
    let n = 0;
    const b = await t.open({ respond: (p, q, body) => {
      if (p === '/api/prs/slack-post') { seen.push({ p, body }); n++; return { body: { text: `Draft ${n} (${body.kind}${body.note ? `, ${body.note}` : ''})\nhttps://github.com/${body.repo}/pull/${body.n}`, url: `https://github.com/${body.repo}/pull/${body.n}`, withChat: !!body.sessionId } }; }
      return base(p, q, body);
    } });
    await sleep(600);
    const posts = () => seen.filter(x => x.p === '/api/prs/slack-post');
    const st = () => b.eval(`const d = document.getElementById('spDlg'); return d ? { open: d.open, text: document.getElementById('spText').value, kind: (d.querySelector('input[name="spKind"]:checked') || {}).value, status: document.getElementById('spStatus').textContent, note: document.getElementById('spNote').value } : { open: false }`);
    await b.eval(`await openWorkPr(${JSON.stringify(fixture.prs[0].url)}); return 1`); await sleep(1200);
    await t.shot(b, 'slack-post-button');
    await b.clickOn('.wk-detail-actions [data-wk="slack"]'); await sleep(700);
    let s = await st();
    let last = posts().pop();
    await t.shot(b, 'slack-post');
    t.check('Your work: Slack post… opens it and drafts at once, asking for a review', s.open && /^Draft 1 \(review\)/.test(s.text) && s.kind === 'review', s);
    t.check('for that pull request, as yours, with no chat it doesn’t have', last && last.body.repo === fixture.prs[0].repo && last.body.n === fixture.prs[0].number && last.body.mine === true && last.body.kind === 'review', last && last.body);
    await b.clickOn('#spDlg input[name="spKind"][value="fyi"]'); await sleep(600);
    s = await st();
    t.check('Let people know drafts a new one of that kind', /^Draft 2 \(fyi\)/.test(s.text) && posts().pop().body.kind === 'fyi', s);
    await b.eval(`const i = document.getElementById('spNote'); i.focus(); i.value = 'ask Sam to look'; return 1`);
    await b.key('Enter', 'Enter', 13); await sleep(600);
    s = await st();
    t.check('Enter in the note drafts again with it (not Copy)', s.open && /^Draft 3 \(fyi, ask Sam to look\)/.test(s.text) && posts().pop().body.note === 'ask Sam to look', s);
    await b.eval(`const x = document.getElementById('spText'); x.value = 'My own words https://example.test'; x.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
    const before = posts().length;
    await b.clickOn('#spDlg input[name="spKind"][value="review"]'); await sleep(500);
    s = await st();
    t.check('what you changed stays when you switch kinds, and it says how to get a new one', s.text === 'My own words https://example.test' && posts().length === before && /Write it again/.test(s.status), s);
    await b.clickOn('#spAgain'); await sleep(600);
    s = await st();
    t.check('Write it again makes a new one', /^Draft 4 \(review, ask Sam to look\)/.test(s.text), s);
    await b.eval(`window._copied = null; window.copyText = async text => { window._copied = text; return true; }; return 1`);
    await b.clickOn('#spCopy'); await sleep(400);
    t.check('Copy copies the post and closes', await b.eval(`return !document.getElementById('spDlg').open && /^Draft 4/.test(window._copied || '')`));

    // From a chat: its side panel's pull request, and /slack (with what to say).
    const id = demo.ID['s-bard'];
    await b.eval(`await ChatUI.open({ sessionId: ${JSON.stringify(id)} }); return 1`); await sleep(1200);
    await b.eval(`if (document.getElementById('chat').classList.contains('no-ledger')) document.querySelector('[data-c="ledger"]').click(); C.related = { pr: { repo: 'latitudegames/latitude', number: 19014, title: 'Keep adventure settings', url: 'https://github.com/latitudegames/latitude/pull/19014', state: 'OPEN', draft: false, review: 'REVIEW_REQUIRED' } }; renderLedger(); return 1`); await sleep(400);
    await b.eval(`document.querySelector('#cLedgerBody [data-rel="slack"]').click(); return 1`); await sleep(700);
    s = await st(); last = posts().pop();
    await b.eval(`document.getElementById('spDlg').close(); return 1`); await sleep(300); await t.shot(b, 'slack-post-side-panel'); await b.eval(`document.getElementById('spDlg').showModal(); return 1`);
    t.check('a chat’s side panel: Slack post… drafts from its pull request and its chat', s.open && /pull\/19014/.test(s.text) && last.body.n === 19014 && last.body.sessionId === (await b.eval(`return C.sessionId`)) && last.body.mine === null, last && last.body);
    await b.eval(`document.getElementById('spDlg').close(); document.getElementById('cText').value = '/slack the settings migration needs a look'; await sendMessage(); return 1`); await sleep(700);
    s = await st(); last = posts().pop();
    t.check('/slack with words opens it with them as the note', s.open && s.note === 'the settings migration needs a look' && last.body.note === 'the settings migration needs a look' && await b.eval(`return document.getElementById('cText').value === ''`), s);
    await b.eval(`document.getElementById('spDlg').close(); C.related = null; slackFromChat(); return 1`); await sleep(400);
    t.check('a chat with no pull request says so, and opens nothing', !(await st()).open && /no pull request yet/i.test(await b.eval(`return document.getElementById('toast').textContent`)));
  },
}, {
  name: 'work PR refresh ordering',
  async run(t) {
    const b = await t.open({ respond: responder() });
    const result = await b.eval(`
      await go('work'); await Work.load();
      const base = api, current = await base('/api/work');
      let releaseBoard, startedBoard, freshReads = 0;
      const boardStarted = new Promise(resolve => { startedBoard = resolve; });
      const board = title => ({ ...current, prs: [{ ...current.prs[0], title }, ...current.prs.slice(1)] });
      api = async (url, body) => {
        if (url === '/api/work') return new Promise(resolve => { releaseBoard = resolve; startedBoard(); });
        if (url === '/api/work?fresh=1') { freshReads++; return board('Current board'); }
        return base(url, body);
      };
      const old = Work.load(); await boardStarted;
      const fresh = Work.load(true); releaseBoard(board('Older board'));
      await Promise.all([old, fresh]);
      const boardIsCurrent = document.querySelector('.wk-row[data-key="latitudegames/latitude#18982"]').textContent.includes('Current board');
      await Work.openPr(current.prs[0].url);
      const detailUrl = '/api/prs/detail?repo=latitudegames%2Flatitude&n=18982&fresh=1';
      const details = await base(detailUrl);
      let releaseDetail, startedDetail, detailReads = 0;
      const detailStarted = new Promise(resolve => { startedDetail = resolve; });
      api = async (url, body) => {
        if (url !== detailUrl) return base(url, body);
        if (++detailReads === 1) return new Promise(resolve => { releaseDetail = resolve; startedDetail(); });
        return { ...details, title: 'New details', headSha: 'd'.repeat(40) };
      };
      document.querySelector('[data-wk="refresh-detail"]').click(); await detailStarted;
      document.querySelector('[data-wk="refresh-detail"]').click();
      for (let i = 0; i < 20 && document.getElementById('wkDetailTitle').textContent !== 'New details'; i++) await new Promise(resolve => setTimeout(resolve, 10));
      releaseDetail({ ...details, title: 'Old details' });
      await new Promise(resolve => setTimeout(resolve, 50));
      const title = document.getElementById('wkDetailTitle').textContent;
      document.querySelector('[data-wk="close-detail"]').click();
      const empty = { ...current, prs: [] };
      api = async (url, body) => url === '/api/work?fresh=1' ? { ...empty, prsError: 'Temporary GitHub error' } : base(url, body);
      await Work.load(true);
      const keepsLastGood = document.querySelector('.wk-error').textContent.includes('Showing saved PRs') && !!document.querySelector('.wk-row[data-key="latitudegames/latitude#18982"]');
      api = async (url, body) => url === '/api/work?fresh=1' ? { ...empty, gh: { ...current.gh, login: 'OtherAccount' } } : base(url, body);
      await Work.changed(true);
      const accountIsolated = document.querySelector('.wk-identities').textContent.includes('OtherAccount') && !document.querySelector('.wk-row[data-key="latitudegames/latitude#18982"]');
      return { freshReads, boardIsCurrent, detailReads, title, keepsLastGood, accountIsolated };
    `);
    t.check('a fresh board refresh follows an older in-flight read', result.freshReads === 1 && result.boardIsCurrent, result);
    t.check('a late detail response cannot overwrite a newer revision', result.detailReads === 2 && result.title === 'New details', result);
    t.check('a failed refresh labels the last successful list and switching accounts discards it', result.keepsLastGood && result.accountIsolated, result);
  },
}];
module.exports.fixture = fixture;
module.exports.responder = responder;
