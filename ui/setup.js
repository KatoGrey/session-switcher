'use strict';
/* Setup: health checks, phone access, Appearance, this PC’s settings, alerts and the live pill. */

/* ---------- setup ---------- */
async function loadHealth(showIn) {
  const j = await api('/api/health');
  if (!j || !Array.isArray(j.checks)) throw new Error('The health checks didn’t answer properly. Close Setup and open it again in a moment.');
  Places.health = j; setupDot();
  // This PC's checks count for the dot too: asked once, once the app's own start-up work is done (at once with Setup
  // open); Your work keeps them current after that.
  if (S.platform === 'win32' && !SOLO && typeof Work !== 'undefined' && !Work.setupState()) setTimeout(() => { if (!Work.setupState()) Work.loadSetup().catch(() => {}); }, showIn ? 0 : 15000);
  if (showIn) { renderSetup(j); loadSetupBoxes(); }
  return j;
}
function loadSetupBoxes() {
  loadPlaces(); loadPhone(); loadHomeBox(); renderPushBox(); loadProblems(); loadDeskBox(); loadAideBox(); loadVoiceBox(); loadToolVersions();
}
function renderSetup(j) {
  const p = j.prefs, R = window.REMOTE;
  const t = (k, label, text, local) => `<label class="toggle"><input type="checkbox" ${local ? `data-local="${k}"` : `data-pref="${k}"`} ${(local ? Local[k] : p[k]) ? 'checked' : ''}><span><b>${label}</b><span>${text}</span></span></label>`;
  $('setupBody').innerHTML = `
    <nav class="setup-toc" aria-label="Sections"><a href="#st-health">Health</a><a href="#st-places">${S.platform === 'win32' ? 'This PC and connections' : 'Connections'}</a><a href="#st-alerts">Alerts</a><a href="#st-prefs">Preferences</a>${R ? '' : '<a href="#st-voice">Voice</a><a href="#st-companion">Companion</a>'}<a href="#st-codex">Codex</a>${R ? '' : '<a href="#st-gemini">Gemini</a><a href="#st-cursor">Cursor</a><a href="#st-home">Home PC</a>'}<a href="#st-phone">Phone</a>${window.desktop ? '<a href="#st-desktop">Desktop app</a>' : ''}${R ? '' : '<a href="#st-pccheck">PC check-up</a><a href="#st-problems">Problems</a>'}<a href="#st-app">App</a></nav>
    ${R ? `<p class="ph-note st-pc-only">Some setup can only be done on the PC itself: ${S.platform === 'win32' ? 'Gemini, Your home PC, Companion, Problems and speed, and most of This PC’s fixes' : 'Gemini, Your home PC, Companion, and Problems and speed'}. Open Setup there for those.</p>` : ''}
    ${startHtml(j)}
    <ul class="checks" id="st-health">${j.checks.map(c => `<li class="check ${c.state}"><span class="st" aria-label="${c.state}"></span><span><b>${esc(c.label)}</b><span class="dt">${esc(c.detail)}</span></span>
      ${c.fix ? `<button class="btn sm" data-fix="${esc(c.fix.action)}" data-account="${esc(c.fix.account || '')}">${esc(c.fix.label)}</button>` : '<span></span>'}</li>`).join('')}</ul>
    ${placesHtml()}
    <p class="d-h" id="st-alerts">Alerts and looks</p>
    <div class="prefs">
      ${t('sound', 'Chime when a chat needs you or replies', 'A soft bell. It doesn’t play for the chat you’re looking at.', true)}
      ${t('notify', 'Desktop notifications', `Shows a ${S.platform === 'darwin' ? 'macOS' : 'Windows'} notification when a chat needs you or replies while this window is in the background.`, true)}
      <label class="toggle"><input type="checkbox" data-pref="prNotices" ${p.prNotices !== false ? 'checked' : ''}><span><b>Tell me when my pull requests change</b><span>Every few minutes, Session Switcher checks GitHub for failing or passing checks, review decisions, increases in unresolved threads, merges after auto-merge or queueing, and requests for your review. Updates appear here, on the welcome-back card, and on your paired phone.</span></span></label>
      ${(q => `<label class="toggle"><input type="checkbox" data-quiet="on" ${q.on ? 'checked' : ''}><span><b>Quiet hours</b><span>No chimes or notifications from <input type="time" data-quiet="from" value="${esc(q.from)}" aria-label="Quiet from"> to <input type="time" data-quiet="to" value="${esc(q.to)}" aria-label="Quiet until">; the hub still shows everything. Each chat’s ⋯ menu can also quiet just that chat.</span></span></label>`)({ from: '22:00', to: '08:00', on: false, ...(quietHours() || {}) })}
      ${t('petals', esc(voice('Drifting petals')), `${esc(voice('A few slow petals behind the hub.'))} ${esc(voice('Turned off automatically if Windows is set to reduce motion.'))}`, true)}
      ${t('motion', 'Animations', 'World banners that open into their pages, cards that rise in, dials that draw themselves. Turned off automatically if Windows is set to reduce motion.', true)}
      ${t('stayLive', 'Keep chats live in the background', 'While this window is open but you’re working somewhere else (on another monitor, say), replies, steps and spinners keep moving as they happen. Off: it holds still after 15 seconds to save power and catches up when you come back. It always rests while minimized.', true)}
    </div>
    <p class="d-h" id="st-prefs">Preferences</p>
    <div class="prefs">
      <div class="field"><label for="prefOpenIn">When you click Open on a chat</label>
        <select id="prefOpenIn" data-pref="openIn">
          <option value="app" ${p.openIn !== 'terminal' ? 'selected' : ''}>Open it in Session Switcher’s chat window</option>
          <option value="terminal" ${p.openIn === 'terminal' ? 'selected' : ''}>Resume it in a terminal</option>
        </select></div>
      <label class="toggle st-full"><input type="checkbox" id="prefFullAccess" data-fullaccess ${p.fullAccess ? 'checked' : ''}><span><b>Full access for every agent</b><span>Claude, Codex, Gemini and Cursor read, change and run anything without asking, in every open chat and every new one, subagents too. Plan, Read only and Companion’s chats stay as they are, and questions for you still wait. Also in the sidebar and Ctrl+K; turning it off puts the chats back how they were.</span></span></label>
      <div class="field"><label for="prefClaudeMode">New Claude chats start in</label>
        <select id="prefClaudeMode" data-pref="claudeMode">
          ${[['auto', 'Auto: asks only before risky or destructive steps'], ['bypassPermissions', 'Skip all checks: never asks'], ['acceptEdits', 'Accept edits: asks before commands'], ['default', 'Ask before acting'], ['plan', 'Plan only']].map(([v, l]) => `<option value="${v}" ${(p.claudeMode || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select><small>A chat or project you set a mode for keeps its own.</small></div>
      <div class="field"><label for="prefCodexMode">New Codex chats start in</label>
        <select id="prefCodexMode" data-pref="codexMode">
          ${[['full', 'Full access: never asks'], ['agent', 'Agent: asks before going outside the project'], ['ask', 'Ask before acting'], ['read-only', 'Read only']].map(([v, l]) => `<option value="${v}" ${(p.codexMode || 'full') === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></div>
      ${S.gemini?.enabled ? `<div class="field"><label for="prefGeminiMode">New Gemini chats start in</label>
        <select id="prefGeminiMode" data-pref="geminiMode">
          ${[['full', 'Full access: never asks'], ['accept-edits', 'Edit files: reads anywhere; a command waits for your OK'], ['plan', 'Plan only']].map(([v, l]) => `<option value="${v}" ${geminiDefault() === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select><small>Until you choose, it’s Full access when Claude’s is Skip all checks. ${S.gemini.transport === 'stream' ? 'In headless runs Gemini can’t stop and ask mid-reply, so in Edit files a command it wasn’t allowed comes as a card after its reply.' : 'In Edit files it stops and asks before a command, and carries on once you answer.'}</small></div>` : ''}
      ${S.cursor?.enabled ? `<div class="field"><label for="prefCursorMode">New Cursor chats start in</label>
        <select id="prefCursorMode" data-pref="cursorMode">
          ${[['full', 'Full access: never asks'], ['agent', 'Agent: edits freely, asks before deletes and commands'], ['plan', 'Plan only'], ['ask', 'Ask: read only']].map(([v, l]) => `<option value="${v}" ${cursorDefault() === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select><small>Until you choose, it’s Full access when Claude’s is Skip all checks.</small></div>` : ''}
      <div class="field"><label for="prefBrowser">The browser chats use</label>
        <select id="prefBrowser" data-pref="browser">
          ${(S.shell ? [['both', 'Both: the one built into this app, and your Chrome'], ['app', 'The browser built into this app, beside the chat (Claude and Codex)'], ['chrome', 'Your Chrome, through the Claude extension (Claude only)'], ['off', 'None']] : [['chrome', 'Your Chrome, through the Claude extension'], ['off', 'None']]).map(([v, l]) => `<option value="${v}" ${(['app', 'chrome', 'both', 'off'].includes(p.browser) && (S.shell || !['app', 'both'].includes(p.browser)) ? p.browser : S.shell ? (p.chromeInChats === false ? 'app' : 'both') : p.chromeInChats === false ? 'off' : 'chrome') === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select><small>${S.shell ? 'The built-in one needs no extension or matching sign-in: any chat on any account can use it, and you watch it beside the chat. Sign-ins you make in it are kept, apart from your Chrome. ' : 'The built-in browser comes with the desktop app. '}Your Chrome works when its Claude extension is signed in to claude.ai as the same account the chat runs as. New and reopened chats get the choice.</small></div>
      <div class="field"><label for="prefAutoDone">Tidy up: chats with nothing new count as done after</label>
        <select id="prefAutoDone" data-pref="autoDone">${[[0, 'Never (only the ones I mark done)'], [3, '3 days'], [7, 'A week'], [14, 'Two weeks'], [30, 'A month']].map(([v, l]) => `<option value="${v}" ${(p.autoDone || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <label class="toggle" id="prefHeadless"><input type="checkbox" data-pref="headlessApart" ${p.headlessApart !== false ? 'checked' : ''}><span><b>Keep headless runs on their own list</b><span>Chats a script or another agent started (<code>claude -p</code>, the Agent SDK, <code>codex exec</code>) stay out of Recent, Active now and your projects’ lists, and don’t count as waiting on you. They’re under Headless runs in the sidebar, and folded away in each project.</span></span></label>
      <div class="field"><label for="prefTerminal">Terminal chats open in</label>
        <select id="prefTerminal" data-pref="terminal">
          ${(S.platform === 'darwin' ? [['auto', 'Terminal'], ['iterm', 'iTerm']] : [['auto', 'Windows Terminal tab when available, otherwise a console window'], ['wt-tab', 'Windows Terminal, new tab'], ['wt-window', 'Windows Terminal, new window'], ['console', 'Classic console window']]).map(([v, l]) => `<option value="${v}" ${p.terminal === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></div>
      ${t('syncSettings', 'Keep extra accounts’ settings in step', 'Copies your main settings.json and keybindings to extra accounts whenever the main copy is newer, and points their CLAUDE.md at your main one.')}
      ${t('syncState', 'Carry over MCP servers and folder trust', 'Before a chat opens with an extra account, adds any MCP servers, approved tools and trusted folders from your main account that it doesn’t have yet.')}
      <label class="toggle"><input type="checkbox" data-pref="autoName" ${p.autoName !== false ? 'checked' : ''}><span><b>Name new chats by themselves</b><span>After a chat’s first reply, Claude’s smallest model gives it a short name, so your lists say what each is about. One small question each, with nothing kept. A name you’ve given a chat is never changed.</span></span></label>
      ${window.REMOTE ? '' : '<div class="field"><label>Your older chats</label><div class="row2"><span class="rd-hint">Those that still go by their first words can have a short name too, the latest forty at a time.</span><button class="btn" data-fix="name-older">Name them</button></div></div>'}
      <label class="toggle"><input type="checkbox" data-pref="autoSwitch" ${p.autoSwitch !== false ? 'checked' : ''}><span><b>Carry on when an account runs out</b><span>A chat that runs out of room mid-reply carries on as the account with the most room, by itself (you get a moment to say no).</span></span></label>
      <label class="toggle"><input type="checkbox" data-tips ${store('tips') !== 'off' ? 'checked' : ''}><span><b>Show tips</b><span>A one-line tip the first time something new appears, once each (on this device).</span></span></label>
      <label class="toggle"><input type="checkbox" data-pref="latitudeReadsClaude" ${p.latitudeReadsClaude !== false ? 'checked' : ''}><span><b>Run Latitude’s read-only tools without asking</b><span>Claude chats run Latitude’s tool calls that only read (Datadog, Athena, Sentry, GitHub look-ups) without asking you each time. Ones that change, send or run something still ask.</span></span></label>
      ${t('cleanEnv', 'Use only account sign-ins', 'Ignores ANTHROPIC_API_KEY and similar settings on this PC, so the account you pick is always the one used.')}
      ${S.shell ? '' : t('appWindow', 'Open as its own window', `Uses ${S.platform === 'darwin' ? 'Chrome (or Edge or Brave)' : 'Chrome or Edge'} to show Session Switcher without browser tabs or an address bar.`)}
      <div class="field"><label for="prefClaude">Claude Code command</label>
        <div class="row2"><input id="prefClaude" value="${esc(j.claudeCommand)}" spellcheck="false"><button class="btn" id="saveClaude">Save</button></div>
        <small>Leave as “claude” unless Setup can’t find Claude Code; then paste the full path to ${S.platform === 'darwin' ? 'claude (try <code>which claude</code> in Terminal)' : 'claude.exe'}.</small></div>
    </div>
    <p class="d-h" id="st-codex">Codex</p>
    <div class="prefs">
      <label class="toggle"><input type="checkbox" data-codex="enabled" ${j.codex && j.codex.enabled ? 'checked' : ''}><span><b>Use Codex too</b><span>Shows your Codex (OpenAI) chats next to Claude’s, with its own sign-in and usage.</span></span></label>
      <div class="field"><label for="prefCodex">Codex command</label>
        <div class="row2"><input id="prefCodex" value="${esc(j.codex ? j.codex.command : 'codex')}" spellcheck="false"><button class="btn" id="saveCodex">Save</button></div>
        <small>Leave as “codex” unless Setup can’t find it; then paste the full path to codex.cmd.</small></div>
      ${window.REMOTE || !(j.codex && j.codex.enabled) ? '' : '<div id="cxVer"></div>'}
      <label class="toggle"><input type="checkbox" data-pref="latitudeReadsCodex" ${p.latitudeReadsCodex !== false ? 'checked' : ''}><span><b>Run Latitude’s read-only tools without asking</b><span>The same for Codex chats. Off: Codex asks you before every Latitude tool call.</span></span></label>
      <label class="toggle"><input type="checkbox" data-pref="autoReview" ${p.autoReview ? 'checked' : ''}><span><b>Review big changes by itself</b><span>After Claude changes forty lines or more in one reply, Codex reviews them and the findings appear in the chat.</span></span></label>
      <div class="field"><label>Rules and tools</label><div class="row2"><span class="rd-hint">Write rules once for all of them (CLAUDE.md and AGENTS.md), and give each one the other’s MCP tools.</span><button class="btn" data-fix="rules">Rules and tools…</button></div></div>
    </div>
    ${geminiHtml()}
    ${cursorSetupHtml()}
    ${window.REMOTE ? '' : `<p class="d-h" id="st-helpers">Subagents</p><div class="prefs"><div class="field"><label>Helpers a chat hands work to</label><div class="row2"><span class="rd-hint">Which assistant, model and effort each subagent runs on (a fast scout for look-ups, a careful reviewer, Codex for a second opinion).</span><button class="btn" data-fix="subagents">Subagents…</button></div></div></div>`}
    ${homeSetupHtml()}
    ${window.REMOTE ? `<p class="d-h" id="st-phone">This phone</p><div class="prefs"><p class="ph-note">You’re using Session Switcher on your PC from this phone.</p><div id="pushBox"></div>
      ${window.Android ? '<button class="btn" data-fix="phone-disconnect">Disconnect this phone</button>' : ''}</div>` : `<p class="d-h" id="st-phone">Phone access</p><div class="prefs" id="phoneBox"><p class="loading">Checking…</p></div>`}
    ${window.REMOTE ? '' : aideSetupHtml()}
    ${window.REMOTE ? '' : voiceSetupHtml()}
    ${window.desktop ? '<p class="d-h" id="st-desktop">Desktop app</p><div class="prefs" id="deskBox"><p class="loading">Checking…</p></div>' : ''}
    ${window.REMOTE ? '' : '<p class="d-h" id="st-lite">Switcher Lite</p><div class="prefs"><div class="field"><label>A lighter Session Switcher</label><div class="row2"><span class="rd-hint">Buckets, stages and plans for your chats, made for a phone or a small window. It shares your chats and accounts with this app.</span><button class="btn" data-fix="lite">Open Switcher Lite</button></div></div></div>'}
    ${window.REMOTE ? '' : '<p class="d-h" id="st-pccheck">PC check-up</p><div class="prefs"><div class="field"><label>What’s running and taking space</label><div class="row2"><span class="rd-hint">Programs using the most memory or CPU, any that have stopped responding, and space you can free, with Claude’s word on each. Tick what to close or clear: nothing happens until you confirm.</span><button class="btn" data-fix="pccheck">Check my PC…</button></div></div></div>'}
    ${window.REMOTE ? '<p class="d-h" id="st-problems">Problems</p><div class="prefs" id="problemsBox"></div>' : '<p class="d-h" id="st-problems">Problems and speed</p><div class="prefs" id="problemsBox"><p class="loading">Checking…</p></div>'}
    <p class="d-h" id="st-app">App</p>
    <div class="app-actions">
      ${S.shell ? '' : `<button class="btn" data-fix="shortcut">${S.platform === 'darwin' ? 'Add to Applications' : 'Create desktop shortcut'}</button>`}
      <button class="btn" data-fix="share-copy" title="A zip of the app for someone else, without your accounts, chats or settings">Make a copy to share</button>
      <button class="btn" data-fix="update-claude">Update Claude Code</button>
      ${!window.REMOTE && S.codex && S.codex.enabled && S.codex.installed !== false ? '<button class="btn" data-fix="update-codex">Update Codex</button>' : ''}
      ${!window.REMOTE && S.gemini && S.gemini.enabled && S.gemini.installed !== false ? '<button class="btn" data-fix="update-gemini">Update Gemini</button>' : ''}
      <button class="btn" data-fix="tour">Take the tour</button>
      <button class="btn" data-fix="restart">Restart</button><button class="btn danger" data-fix="quit">Quit Session Switcher</button>
    </div>
    <p class="ver">Session Switcher ${esc(j.appVersion)}. Your chats are read from your own .claude folder and never leave this PC.</p>`;
  groupSetup();
}
/* ---------- Setup in groups (the new layout) ---------- */
// With the new layout on, Options shows one group at a time instead of one long sheet with a jump list. Each section
// (its st-… heading and everything after it, up to the next one) belongs to a group; a link to a section (Ctrl+K,
// the Setup dot, Try again) opens its group first. Off, the sheet is as it was.
const SETUP_GROUPS = [
  ['health', 'Health', ['st-health', 'st-pccheck', 'st-problems']],
  ['general', 'General', ['st-alerts', 'st-prefs']],
  ['assistants', 'Assistants', ['st-codex', 'st-gemini', 'st-cursor', 'st-helpers']],
  ['connections', 'Connections', ['st-places']],
  ['devices', 'Devices', ['st-phone', 'st-home', 'st-desktop', 'st-lite']],
  ['voice', 'Voice', ['st-voice']],
  ['companion', 'Companion', ['st-companion']],
  ['about', 'About', ['st-app']],
];
const setupGrouped = () => typeof Shell === 'object' && typeof Shell.next === 'function' && Shell.next() && document.documentElement.matches('.hub2:not([data-family])');
const setupGroupOf = id => (SETUP_GROUPS.find(g => g[2].includes(id)) || [])[0] || null;
function groupSetup() {
  const body = $('setupBody'); if (!body || !setupGrouped()) return;
  let g = 'health';   // what comes before the first heading (Getting started, a phone's note) is Health's
  for (const el of [...body.children]) {
    if (el.matches('.setup-toc')) continue;
    const own = el.id && setupGroupOf(el.id) ? el.id : null;
    if (own) g = setupGroupOf(own);
    el.dataset.sg = g;
  }
  const toc = body.querySelector('.setup-toc');
  const tabs = SETUP_GROUPS.filter(([k]) => body.querySelector(`[data-sg="${k}"]`));
  if (toc) toc.outerHTML = `<div class="st-groups" role="tablist" aria-label="Setup groups">${tabs.map(([k, label]) => `<button type="button" role="tab" data-sg-tab="${k}" aria-selected="false">${esc(label)}</button>`).join('')}</div>`;
  showSetupGroup(store('setup-group') || 'health', false);
}
function showSetupGroup(k, remember = true) {
  const body = $('setupBody'); if (!body) return;
  if (!body.querySelector(`[data-sg="${k}"]`)) k = 'health';
  if (remember) store('setup-group', k);
  for (const el of body.querySelectorAll('[data-sg]')) el.classList.toggle('sg-off', el.dataset.sg !== k);
  for (const b of body.querySelectorAll('[data-sg-tab]')) { const on = b.dataset.sgTab === k; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
}
// A link to one section: its group first (then the caller scrolls to it).
function setupShowSection(id) {
  if (!setupGrouped()) return;
  const el = document.getElementById(id), g = el && el.closest('[data-sg]');
  if (g) showSetupGroup(g.dataset.sg);
}
$('setupBody').addEventListener('click', e => {
  const t = e.target.closest('[data-sg-tab]'); if (!t) return;
  showSetupGroup(t.dataset.sgTab);
  $('setupBody').scrollTop = 0;
});
// The tabs: arrow keys move between them, as tabs do.
$('setupBody').addEventListener('keydown', e => {
  const t = e.target.closest('[data-sg-tab]'); if (!t || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const all = [...$('setupBody').querySelectorAll('[data-sg-tab]')], i = all.indexOf(t);
  const n = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : -1) + all.length) % all.length;
  e.preventDefault(); all[n].focus(); showSetupGroup(all[n].dataset.sgTab);
});
/* ---------- Gemini (Google's Antigravity CLI) ---------- */
function cursorSetupHtml() {
  if (window.REMOTE) return '';
  const c = S.cursor || {};
  const rows = (c.accounts || []).map(a => `<div class="gm-st"><b>${esc(a.name)}</b> · ${esc(a.signedIn ? a.email || 'Signed in' : a.error || (a.checked ? 'Signed out' : 'Checking sign-in…'))}
    ${a.id !== 'cursor' ? `<small>Key from <code>SWITCHER_CURSOR_${esc(a.id.slice(7).toUpperCase())}_KEY</code></small>` : ''}
    <button class="btn quiet sm" data-cu="check" data-account="${esc(a.id)}">Check</button>
    ${a.id !== 'cursor' ? `<button class="btn quiet sm" data-cu="remove" data-account="${esc(a.id)}">Remove</button>` : a.signedIn ? '<button class="btn quiet sm" data-cu="logout">Sign out</button>' : ''}</div>`).join('');
  const flow = (c.login || []).filter(x => !x.tool).slice(-1)[0];
  return `<p class="d-h" id="st-cursor">Cursor</p><div class="st-body">
    <label class="toggle"><input type="checkbox" data-cu-enable ${c.enabled ? 'checked' : ''}><span><b>Use Cursor Agent</b><span>Run Cursor in your projects using your Cursor subscription.</span></span></label>
    ${c.enabled ? `${rows}<div class="pb-actions">
    ${c.installed === false ? '<button class="btn" data-cu="install">Install Cursor Agent</button>' : '<button class="btn" data-cu="login">Sign in with Cursor</button>'}
    <label>Account ID <input id="cuAccountId" maxlength="32" placeholder="work" autocomplete="off"></label><button class="btn quiet" data-cu="add">Add account using an API key</button>
    <button class="btn quiet" data-cu="tools">MCP tools</button></div>
    ${flow ? `<p role="status">${esc({ waiting: 'Waiting for Cursor browser sign-in…', failed: 'Sign-in did not finish. Try again.', complete: 'Cursor sign-in finished.' }[flow.status])}</p>` : ''}` : ''}</div>`;
}
document.addEventListener('change', wrap(async e => {
  if (!e.target.matches('[data-cu-enable]')) return;
  await api('/api/cursor/settings', { enabled: e.target.checked });
  await reload(); await loadHealth(true);
}));
document.addEventListener('click', wrap(async e => {
  const b = e.target.closest('[data-cu]'); if (!b) return;
  const action = b.dataset.cu;
  if (action === 'tools') return openRules(null, 'tools');
  if (action === 'logout' && !await appConfirm('Sign the primary Cursor account out of Cursor Agent on this computer?', { ok: 'Sign out', cancel: 'Cancel' })) return;
  if (action === 'remove') {
    if (!await appConfirm('Remove this Cursor profile from Switcher? Re-add the same ID and account to resume its saved chats.', { ok: 'Remove profile', cancel: 'Cancel' })) return;
    await api('/api/cursor/settings', { removeAccount: b.dataset.account });
  } else if (action === 'add') {
    const slug = $('cuAccountId').value.trim();
    if (!slug) return;
    await api('/api/cursor/settings', { addAccount: slug.trim(), name: slug.trim() });
  } else {
    b.disabled = true;
    try {
      const result = await api('/api/cursor/' + action, { account: b.dataset.account || 'cursor' });
      if (result.dryRun) return reportLaunch(result);
      if (action === 'login') toast('Finish sign-in in your browser, then click Check.');
      if (action === 'install') toast('After installation, click Check.');
    } finally { b.disabled = false; }
  }
  await reload(); await loadHealth(true);
}));
function geminiHtml() {
  if (window.REMOTE) return '';
  const g = S.gemini || { enabled: false };
  const status = !g.enabled ? '' : g.installed === false ? '<p class="gm-st bad">The Antigravity CLI (<code>agy</code>) isn’t installed on this PC yet.</p>'
    : !g.checked ? '<p class="gm-st">Checking…</p>'
    : g.signedIn ? `<p class="gm-st ok">✓ Signed in. Antigravity CLI ${esc(g.version || '')}, ${g.models} models${g.hasArgon ? ', including <b>Gemini 4 Argon</b>' : ' (Gemini 4 Argon isn’t offered on this account’s plan yet)'}.</p>`
    : `<p class="gm-st bad">Not signed in${g.error && g.error !== 'Not signed in.' ? `: ${esc(g.error)}` : '.'}</p>`;
  const btns = !g.enabled ? '' : `<p class="pb-act">${g.installed === false ? '<button class="btn prime sm" data-gm="install">Install the Antigravity CLI</button>' : ''}${g.installed !== false && g.checked && !g.signedIn ? '<button class="btn prime sm" data-gm="login">Sign in</button>' : ''}<button class="btn quiet sm" data-gm="check">Check again</button></p>`;
  return `<p class="d-h" id="st-gemini">Gemini</p>
    <div class="prefs">
      <label class="toggle"><input type="checkbox" data-gemini="enabled" ${g.enabled ? 'checked' : ''}><span><b>Use Gemini too</b><span>Gemini chats (Google’s Gemini 4 Argon and the rest your Google AI plan offers) next to Claude and Codex, through Google’s Antigravity CLI, signed in with your Google account.</span></span></label>
      ${status}${btns}
      ${g.enabled ? `<div class="field"><label for="gmTransport">How Gemini runs</label>
        <select id="gmTransport" data-gm-transport>
          ${[['acp', 'Live session (asks mid-reply, uses the app’s browser)'], ['stream', 'Headless runs (the older way)']].map(([v, l]) => `<option value="${v}" ${(g.transport || 'acp') === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></div>
      <label class="toggle"><input type="checkbox" data-pref="latitudeReadsGemini" ${(S.prefs || {}).latitudeReadsGemini !== false ? 'checked' : ''}><span><b>Run Latitude’s read-only tools without asking</b><span>The same as Claude’s and Codex’s, for Gemini’s live chats. Off: Gemini asks you before every Latitude tool call.</span></span></label>
      <p class="pb-none">${(g.transport || 'acp') === 'stream'
        ? 'A Gemini chat runs in a set mode: <b>Plan only</b>, <b>Edit files</b> (it can change files, not run commands), or <b>Full access</b>. In headless runs it can’t stop and ask you first; what it was refused becomes a card after the reply. Pictures go as files it opens.'
        : 'In <b>Plan only</b> and <b>Edit files</b> a Gemini chat stops and asks before a command (the same Allow / Always / Deny as Claude’s), and the reply carries on once you answer; <b>Full access</b> never asks. It has the app’s own browser, and takes pictures. New and reopened chats run this way.'}</p>` : ''}
    </div>`;
}
document.addEventListener('change', wrap(async e => {
  const t = e.target.closest('[data-gemini]'); if (!t) return;
  toast(t.checked ? 'Turning Gemini on, and checking it…' : 'Gemini is off.', 2500);
  const r = await api('/api/gemini/settings', { enabled: t.checked });
  S.gemini = r.gemini; await reload(); await loadHealth(true);
}));
document.addEventListener('change', wrap(async e => {
  const t = e.target.closest('[data-gm-transport]'); if (!t) return;
  const r = await api('/api/gemini/settings', { transport: t.value });
  S.gemini = r.gemini; toast(t.value === 'stream' ? 'New and reopened Gemini chats run headless, the older way.' : 'New and reopened Gemini chats run as a live session.', 3500);
  await reload();
}));
document.addEventListener('click', wrap(async e => {
  const b = e.target.closest('[data-gm]'); if (!b) return;
  const what = b.dataset.gm;
  if (what === 'install') { const r = await api('/api/gemini/install', {}); return r.dryRun ? reportLaunch(r) : toast(`Installing the Antigravity CLI in a ${r.how}. When it says Done, click Check again.`, 9000); }
  if (what === 'login') { const r = await api('/api/gemini/login', {}); return r.dryRun ? reportLaunch(r) : toast('A terminal opened: sign in with your Google account in the browser, then type /quit there and click Check again.', 10000); }
  b.disabled = true; b.textContent = 'Checking…';
  const r = await api('/api/gemini/check', {});
  S.gemini = r.gemini; await reload(); return loadHealth(true);
}));

/* ---------- Getting started (the first time, until it's done or put away) ---------- */
// Shown from a first start until it's put away (across restarts), never to someone already set up.
const startShown = () => { if (S.firstRun && !store('getting-started')) store('getting-started', 'on'); return store('getting-started') === 'on'; };
function startHtml(j) {
  if (!startShown() || window.REMOTE) return '';
  const chk = id => j.checks.find(c => c.id === id) || null;
  const cl = chk('claude'), main = S.accounts.find(a => a.isDefault) || S.accounts[0];
  const acct = main ? chk(`acct-${main.id}`) : null;
  const done = c => !!c && c.state !== 'error' && !(c.fix && /signin|install/.test(c.fix.action));
  const step = (n, ok, title, text, act) => `<li class="gs-step ${ok ? 'ok' : ''}"><span class="gs-n" aria-hidden="true">${ok ? '✓' : n}</span><div><b>${title}</b><p>${text}</p></div>${ok ? '' : act || ''}</li>`;
  const fixBtn = c => (c && c.fix ? `<button class="btn prime sm" data-fix="${esc(c.fix.action)}" data-account="${esc(c.fix.account || '')}">${esc(c.fix.label)}</button>` : '');
  const essentials = done(cl) && done(acct);
  // GitHub, Linear and (with a clone of Latitude's repo here) 1Password, as Setup's This PC and connections has them.
  const gh = PRS.gh, lin = Places.linear, pc = pcSetup(), op = pc && pc.root ? pc.checks.find(c => c.id === 'onepass') : null;
  const link = (place, label) => `<button type="button" class="btn quiet sm" data-place="${place}">${label}</button>`;
  const steps = [
    [done(cl), 'Claude Code', done(cl) ? esc(cl.detail) : 'Session Switcher works with Anthropic’s Claude Code. Install it here; a terminal window shows it working.', fixBtn(cl)],
    [done(acct), 'Your Claude account', done(acct) ? esc(acct.detail) : 'Sign in with the Claude account (Pro or Max) you use. More accounts can be added later, under Accounts on the hub.', fixBtn(acct)],
    [!!(S.codex && S.codex.enabled && S.codex.signedIn), 'Codex too (optional)', 'Use OpenAI’s Codex next to Claude, even in the same chat.', '<a class="btn quiet sm" href="#st-codex">Codex settings</a>'],
    [!!(S.gemini && S.gemini.enabled && S.gemini.signedIn), 'Gemini too (optional)', 'Use Google’s Gemini (Gemini 4 Argon on a Google AI plan) beside Claude and Codex, even in the same chat.', '<a class="btn quiet sm" href="#st-gemini">Gemini settings</a>'],
    [!!(gh && gh.signedIn), 'GitHub (optional)', gh && gh.signedIn ? `Signed in as ${esc(gh.login)}.` : gh && gh.installed === false ? 'GitHub’s gh isn’t installed on this PC yet. Once it is and you’re signed in, Your work shows your pull requests.' : 'Sign in, and Your work shows your pull requests; Claude and Codex can push and open them too.', link('github', gh && gh.installed === false ? 'Install gh' : 'GitHub sign-in')],
    [!!(lin && lin.connected && lin.me), 'Linear (optional)', lin && lin.connected && lin.me ? `You’re ${esc(lin.me.name || lin.me.displayName)} in Linear.` : lin && lin.connected ? 'Connected through a shared key: say which Linear person you are.' : 'A Linear API key of your own, and Your work shows the issues assigned to you.', link('linear', 'Linear key')],
    ...(op ? [[op.state !== 'fix', '1Password for Latitude’s repo', op.state !== 'fix' ? 'Latitude’s tokens are in .env.local.' : 'Latitude’s local tools reach AWS (feedback saves) through tokens from your 1Password, filled into .env.local.', link('pc:onepass', '1Password on This PC')]] : []),
    [false, 'Your phone (optional)', 'Answer chats and approve steps from your phone, over your Wi-Fi.', '<a class="btn quiet sm" href="#st-phone">Phone access</a>'],
    [!!store('toured'), 'A two-minute tour', 'Where everything is: the hub, projects, chats, Ctrl+K.', '<button class="btn quiet sm" data-fix="tour">Take the tour</button>'],
  ];
  return `<section class="gs" aria-label="Getting started"><div class="gs-h"><p class="eyebrow">Getting started</p><b>${essentials ? 'You’re set up. A few extras, if you like:' : 'Two things and you’re ready.'}</b><button type="button" class="icon" data-gs="done" aria-label="Put this away" title="Put this away">✕</button></div>
    <ol class="gs-list">
      ${steps.map(([ok, title, text, act], i) => step(i + 1, ok, title, text, act)).join('')}
    </ol>
    <p class="gs-b"><button class="btn quiet sm" data-gs="check">Check again</button>${essentials ? '<button class="btn sm" data-gs="done">Done</button>' : ''}</p></section>`;
}
// What the keyboard is on inside a part that's drawn again, found again after (null: nothing to keep).
function focusKey(box) {
  const el = box.contains(document.activeElement) ? document.activeElement : null; if (!el) return null;
  for (const k of ['place', 'fix', 'gs']) if (el.dataset[k]) return `[data-${k}="${CSS.escape(el.dataset[k])}"]`;
  return el.getAttribute('href') ? `[href="${CSS.escape(el.getAttribute('href'))}"]` : el.matches('summary') ? 'summary' : null;
}
// Getting started's list again, once GitHub, Linear or This PC have answered (the rest of Setup stays as it is).
function renderStart() {
  const list = document.querySelector('#setupBody .gs-list'); if (!list || !Places.health) return;
  const t = document.createElement('div'); t.innerHTML = startHtml(Places.health);
  const fresh = t.querySelector('.gs-list'); if (!fresh || fresh.innerHTML === list.innerHTML) return;
  const at = focusKey(list);
  list.replaceWith(fresh);
  if (at) fresh.querySelector(at)?.focus({ preventScroll: true });
}
document.addEventListener('click', wrap(async e => {
  const b = e.target.closest('[data-gs]'); if (!b) return;
  if (b.dataset.gs === 'done') { store('getting-started', 'done'); return loadHealth(true); }
  b.disabled = true;
  await reload().catch(() => {});
  await loadHealth(true);
  return loadPlaces(true);
}));

/* ---------- Setup → This PC and connections ---------- */
// GitHub and Linear as Connections has them, and This PC's checks for a clone of Latitude's repo (Your work → This
// PC, lib/winrepo.js), one line each with a button to where it's set up. They read the answers those places use,
// so nothing is checked twice. The Setup button's dot counts Health's problems and This PC's fixes.
const Places = { health: null, linear: null, loading: null };
const pcSetup = () => (typeof Work !== 'undefined' && Work.setupState ? Work.setupState() : null);
function placesHtml() {
  return `<p class="d-h" id="st-places">${S.platform === 'win32' ? 'This PC and connections' : 'Connections'}</p><ul class="checks places" id="placesBox">${placesRows()}</ul>`;
}
function placesRows() {
  const gh = PRS.gh, lin = Places.linear, pc = pcSetup();
  // Each line's state in words too, for a screen reader (none while it's still being asked).
  const word = { ok: 'set up', warn: 'needs a fix', info: 'a note', '': 'not set up yet', unknown: '' };
  const row = (state, label, detail, btn = '') => `<li class="check ${state}"><span class="st" aria-hidden="true"></span><span><b>${label}${word[state] ? `<span class="sr"> (${word[state]})</span>` : ''}</b><span class="dt">${detail}</span></span>${btn || '<span></span>'}</li>`;
  // (A fix stands out as Health's fixes do; the rest are quiet.)
  const link = (place, text, name, fix = false) => `<button type="button" class="btn ${fix ? '' : 'quiet '}sm" data-place="${esc(place)}" aria-label="${esc(name)}">${text}</button>`;
  const out = [];
  out.push(!gh ? row('unknown', 'GitHub', 'Checking…')
    : gh.error && gh.installed === undefined ? row('unknown', 'GitHub', esc(gh.error), link('github', 'Show', 'Show GitHub in Connections'))
    : gh.signedIn ? row('ok', 'GitHub', `Signed in as ${esc(gh.login)}.`, link('github', 'Show', 'Show GitHub in Connections'))
    : gh.installed === false ? row('', 'GitHub', 'GitHub’s gh isn’t installed on this PC. Connections says where to get it.', link('github', 'Install gh…', 'Install gh: Connections says how'))
    : row('', 'GitHub', 'Not signed in. Once you are, Your work shows your pull requests and chats can open them.', link('github', 'Sign in…', 'Sign in to GitHub, in Connections')));
  out.push(!lin ? row('unknown', 'Linear', 'Checking…')
    : lin.connected && lin.me ? row('ok', 'Linear', `You’re ${esc(lin.me.name || lin.me.displayName)} in Linear.`, link('linear', 'Show', 'Show Linear in Connections'))
    : lin.connected ? row('', 'Linear', 'Connected, but it doesn’t know which Linear person you are yet.', link('linear', 'Say who…', 'Say who you are in Linear, on Your work'))
    : row('', 'Linear', `Not connected${lin.error ? ` (${esc(lin.error)})` : ''}. A Linear API key of your own shows your issues in Your work.`, link('linear', 'Add a key…', 'Add a key for Linear, on Your work')));
  if (S.platform === 'win32') {
    if (!pc) out.push(row('unknown', 'This PC', 'Checking Latitude’s repo on this computer…'));
    else if (!pc.root) out.push(row('', 'This PC', 'No clone of Latitude’s repo on this computer. Start a chat in the folder you cloned it into, and its setup shows here.'));
    else {
      const fix = pc.checks.filter(c => c.state === 'fix'), info = pc.checks.filter(c => c.state === 'info'), ok = pc.checks.filter(c => c.state === 'ok');
      // (On a phone only the fixes done through a chat can be done from here, as on Your work.)
      const canFix = c => c.state === 'fix' && !(window.REMOTE && c.fix !== 'chat');
      const check = c => row(c.state === 'fix' ? 'warn' : c.state, esc(c.label), esc(c.detail), link(`pc:${c.id}`, canFix(c) ? 'Fix…' : 'Show', `${canFix(c) ? 'Fix' : 'Show'} ${c.label}, on This PC`, canFix(c)));
      out.push(row(fix.length ? 'warn' : 'ok', 'This PC', `Latitude’s repo in ${esc(pc.root)}: ${fix.length ? `${plural(fix.length, 'thing')} to fix` : 'set up'}.`, link('pc', 'Show', 'Show This PC on Your work')), ...fix.map(check), ...info.map(check));
      if (ok.length) out.push(`<li class="places-more"><details><summary>${ok.length} more ${ok.length === 1 ? 'is' : 'are'} set up</summary><ul class="checks places">${ok.map(check).join('')}</ul></details></li>`);
    }
  }
  return out.join('');
}
function renderPlaces() {
  const box = $('placesBox'); if (!box) return;
  const open = !!box.querySelector('.places-more details[open]');
  const at = focusKey(box);
  box.innerHTML = placesRows();
  if (open) box.querySelector('.places-more details')?.setAttribute('open', '');
  if (at) box.querySelector(at)?.focus({ preventScroll: true });
}
// Asked each time Setup opens (GitHub's and Linear's answers are kept a while on the PC; This PC's too). A fresh ask
// while another is under way follows it, so Check again always gets a new answer.
function loadPlaces(fresh = false) {
  if (Places.loading) return fresh ? Places.loading.then(() => loadPlaces(true)) : Places.loading;
  const jobs = [ghLoad(fresh), api(`/api/linear/status${fresh ? '?fresh=1' : ''}`).then(st => { Places.linear = st; }, err => { Places.linear = { connected: false, error: err.message }; })];
  if (S.platform === 'win32' && typeof Work !== 'undefined') jobs.push(Work.loadSetup(fresh));
  Places.loading = Promise.all(jobs).catch(() => {}).finally(() => { Places.loading = null; renderPlaces(); renderStart(); });
  return Places.loading;
}
// The Setup button: a dot when Health or This PC has something to fix, and its name says how many.
function setupDot() {
  const btn = $('setupBtn'), dot = $('hdot'); if (!btn || !dot) return;
  const health = ((Places.health && Places.health.checks) || []).filter(c => c.state === 'warn' || c.state === 'error');
  const pc = pcSetup(), fix = pc && pc.root ? pc.checks.filter(c => c.state === 'fix') : [];
  const n = health.length + fix.length, what = `${plural(n, 'thing')} ${n === 1 ? 'needs' : 'need'} attention`;
  dot.className = `hdot ${health.some(c => c.state === 'error') ? 'error' : n ? 'warn' : 'ok'}`;
  btn.setAttribute('aria-label', n ? `Setup, ${what}` : 'Setup and health');
  btn.title = n ? `Setup: ${what}` : 'Setup: everything looks good';
}
document.addEventListener('work-setup', () => { setupDot(); renderPlaces(); renderStart(); });

/* ---------- going to where something is set up (Setup's buttons, Ctrl+K) ---------- */
// Where a jump lands: lit once, the way a jump from the chat map is (.cm-flash); flashPlace also brings it into view
// and puts the keyboard on what's there to press.
function lightUp(el) { el.classList.remove('cm-flash'); void el.offsetWidth; el.classList.add('cm-flash'); }
function flashPlace(el, focusEl = null) {
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: motionOk() ? 'smooth' : 'auto' });
  lightUp(el);
  if (focusEl) focusEl.focus({ preventScroll: true });
}
// (Off once it has played, so it doesn't play again when a dialog or page shows it next time.)
document.addEventListener('animationend', e => { if (e.animationName === 'cm-flash' && e.target.classList) e.target.classList.remove('cm-flash'); });
// Something drawn a moment from now (a page that's loading): it, or null after a while.
async function waitFor(find, ms = 8000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise(r => setTimeout(r, 120))) { const x = find(); if (x) return x; }
  return null;
}
// This PC on Your work, at one of its rows; or, when there's none to show, why and what to do (Setup stays open when
// that's known before going).
async function openThisPc(id = null) {
  const none = () => toast(S.platform !== 'win32' ? 'This PC’s checks follow Latitude’s Windows guide, so they’re only on Windows.' : 'No clone of Latitude’s repo was found on this computer, so This PC has nothing to show. Start a chat in the folder you cloned it into, then try again.', 9000);
  const st = pcSetup();
  if (S.platform !== 'win32' || (st && !st.root)) return none();
  if ($('setup').open) $('setup').close();
  if (!(await Work.showSetup(id))) none();
  return undefined;
}
// Connections, at GitHub or Linear (both there at once; the tools that sign in come after). The keyboard goes to the
// box itself, which stays put while its answer fills it in; Tab goes on to its buttons.
async function openConnectionsAt(part) {
  if ($('setup').open) $('setup').close();
  openConnections(null).catch(() => {});
  const el = await waitFor(() => $(part === 'linear' ? 'cnLinear' : 'cnGitHub'), 3000);
  if (el) flashPlace(el, el);
}
// Linear: Your work's box for a key of your own, or for who you are there; Connections when it needs neither. Asked
// first when it isn't known yet, so it doesn't wait on Your work for nothing.
async function openLinearSetup() {
  if (!Places.linear) Places.linear = await api('/api/linear/status').catch(err => ({ connected: false, error: err.message }));
  if (Places.linear.connected && Places.linear.me) return openConnectionsAt('linear');
  if ($('setup').open) $('setup').close();
  await go('work');
  // (Your work shows that it's loading meanwhile.)
  const el = await waitFor(() => $('wkKey') || $('wkWho') || (document.querySelector('#page .wk-overview, #page .wk-error') ? 'none' : null), 20000);
  if (el && el !== 'none') return flashPlace(el.closest('.wk-setup') || el, el);
  if (el === 'none') return openConnectionsAt('linear');
  return toast('Your work is still loading. Its Linear box shows near the top once it’s in.', 6000);
}
async function goPlace(place) {
  if (place === 'github') return openConnectionsAt('github');
  if (place === 'linear') return openLinearSetup();
  if (place === 'pc' || place.startsWith('pc:')) return openThisPc(place.slice(3) || null);
  return undefined;
}
$('setupBody').addEventListener('click', wrap(async e => {
  const b = e.target.closest('[data-place]'); if (b) await goPlace(b.dataset.place);
}));

/* ---------- Windows Firewall: can the phone get in? ---------- */
async function loadFirewall(fresh) {
  const box = $('fwBox'); if (!box) return;
  let f;
  try { f = await api(`/api/phone/firewall${fresh ? '?fresh=1' : ''}`); } catch { return; }
  renderFirewall(f);
}
function renderFirewall(f) {
  const box = $('fwBox'); if (!box || !f || !f.known) return;
  const name = S.shell ? 'Session Switcher' : 'Node.js';
  const pub = f.network === 'Public';
  if (!f.firewallOn || (f.allowed && !f.blocked && !pub)) { box.innerHTML = `<p class="fw-ok">✓ Windows Firewall lets your phone in.</p>`; return; }
  const why = f.blocked ? `Windows Firewall is <b>blocking</b> ${name} (the “allow” question was answered Cancel at some point).`
    : !f.allowed ? `Windows Firewall hasn’t been told to let ${name} in, so your phone may not reach this PC.` : '';
  const net = pub ? 'This Wi-Fi is set as a <b>public</b> network, where Windows lets nothing in. At home, set it as private.' : '';
  box.innerHTML = `<div class="fw-warn"><p>${[why, net].filter(Boolean).join(' ')}</p>
    ${pub ? '<label class="fw-also"><input type="checkbox" id="fwPrivate" checked><span>Also set this Wi-Fi as a private network (only do this at home)</span></label>' : ''}
    <p><button class="btn prime sm" data-fw="fix">Let my phone in</button> <button class="btn quiet sm" data-fw="check">Check again</button></p>
    <small>Windows asks for an administrator’s OK. It adds one rule: ${name} on port ${f.port}, private networks only.</small></div>`;
}
document.addEventListener('click', wrap(async e => {
  const b = e.target.closest('[data-fw]'); if (!b) return;
  if (b.dataset.fw === 'check') return loadFirewall(true);
  b.disabled = true; b.textContent = 'Waiting for Windows…';
  try {
    const r = await api('/api/phone/firewall', { alsoPrivate: !!($('fwPrivate') && $('fwPrivate').checked) });
    renderFirewall(r.status);
    toast(r.status && r.status.allowed ? 'Done: your phone can reach this PC on your Wi-Fi.' : 'Windows didn’t change it. Try again, or check Windows Security → Firewall.', 5000);
  } catch (err) { toast(err.message, 5000); loadFirewall(true); }
  return undefined;
}));

/* ---------- Codex's version: a newer one lists newer models (Update Codex is under App) ---------- */
async function loadToolVersions() {
  const box = $('cxVer'); if (!box) return;
  let v;
  try { v = await api('/api/tools/versions'); } catch { return; }
  const cx = v && v.codex;
  if (!cx || !$('cxVer')) return;
  $('cxVer').innerHTML = cx.newer
    ? `<p class="gm-st">Codex ${esc(cx.version)} here; ${esc(cx.latest)} is out. New models (and their names in the model picker) come with a newer Codex.</p><p class="pb-act"><button class="btn prime sm" data-fix="update-codex">Update Codex</button></p>`
    : `<p class="gm-st ok">Codex ${esc(cx.version)}${cx.latest ? ', the newest' : ''}.</p>`;
}

/* ---------- phone access: use this PC's Session Switcher from the Android app ---------- */
let phoneTimer = null;
async function loadPhone() {
  if (window.REMOTE || !$('phoneBox')) return;
  try { renderPhone(await api('/api/phone')); } catch (err) { $('phoneBox').innerHTML = `<p class="loading">${esc(err.message)}</p>`; }
}
function renderPhone(st) {
  const box = $('phoneBox'); if (!box) return;
  clearInterval(phoneTimer);
  const host = a => `${a.address}:${st.port}`;
  const lan = st.addresses.filter(a => !a.tailscale), ts = st.addresses.filter(a => a.tailscale);
  const left = st.pairing ? Math.max(0, Math.round((st.pairing.expiresAt - Date.now()) / 1000)) : 0;
  box.innerHTML = `
    <label class="toggle"><input type="checkbox" data-phone="enabled" ${st.enabled ? 'checked' : ''}><span><b>Let my phone use Session Switcher</b><span>Your phone (iPhone or Android) can see your chats, answer Claude and Codex, approve steps and switch models, over your Wi-Fi. Only phones you pair can connect. ${st.error ? `<b class="warn">${esc(st.error)}</b>` : ''}</span></span></label>
    ${st.enabled ? `
    <div class="ph-grid">
      <div class="ph-step"><span class="ph-n">1</span><div><b>Get the app</b><p><b>iPhone:</b> in Safari, open <code>http://${esc(lan[0] ? host(lan[0]) : `this-pc:${st.port}`)}/</code>, tap Share → <b>Add to Home Screen</b>, then open it from the Home Screen.<br><b>Android:</b> ${st.apk ? `open <code>http://${esc(lan[0] ? host(lan[0]) : `this-pc:${st.port}`)}/get</code> and install it.` : 'build it first with <code>mobile/android/build.cmd</code>.'}</p></div></div>
      <div class="ph-step"><span class="ph-n">2</span><div><b>This computer’s address</b><p>${lan.map(a => `<code class="ph-addr">${esc(host(a))}</code>`).join(' ') || '<i>No network found.</i>'}${ts.length ? `<br><small>Away from home with Tailscale: ${ts.map(a => `<code class="ph-addr">${esc(host(a))}</code>`).join(' ')}</small>` : ''}</p></div></div>
      <div class="ph-step"><span class="ph-n">3</span><div><b>Pair it</b>${st.pairing ? `<p class="ph-code" aria-label="Pairing code">${esc(st.pairing.code.slice(0, 4))}<span>·</span>${esc(st.pairing.code.slice(4))}</p><p><small id="phLeft">Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.</small> <button class="btn quiet sm" data-phone="cancel">Cancel</button></p>` : '<p><button class="btn prime sm" data-phone="pair">Show a pairing code</button></p>'}</div></div>
    </div>
    ${S.platform === 'win32' ? '<div class="ph-fw" id="fwBox"></div>' : ''}
    <div class="ph-ts" id="tsBox"></div>
    <details class="ph-port" ${st.error ? 'open' : ''}><summary>Use a different port</summary><p>${st.error ? `<b>${esc(st.error)}</b> ` : ''}Only if another program needs this one. Phones already paired will need the new address.</p><label>Port <input type="number" id="phPort" min="1024" max="65535" value="${esc(String(st.port))}"></label> <button class="btn sm" data-phone="port">Use this port</button></details>
    ${st.devices.length ? `<p class="ph-h">Paired phones</p><ul class="ph-dev">${st.devices.map(d => `<li><span class="glyph" aria-hidden="true">◈</span><span><b>${esc(d.name)}</b><small>paired ${esc(agoL(d.created))}${d.lastSeen ? ` · last used ${esc(agoL(d.lastSeen))}` : ''}</small></span><button class="btn quiet sm" data-phone="forget" data-id="${esc(d.id)}">Remove</button></li>`).join('')}</ul>` : ''}
    <p class="ph-warn">A paired phone can do anything you can do here, including letting Claude run commands on this PC. Pair only your own phones, and remove one you lose. ${S.platform === 'darwin' ? `macOS may ask to let ${S.shell ? 'Session Switcher' : 'Node'} accept incoming connections; allow it.` : ''}</p>` : ''}`;
  Push.phones = st.pushPhones || 0; Push.apps = (st.appsListening || []).length;
  if (st.enabled) { loadTailscale(); loadFirewall(); }
  if (st.pairing) phoneTimer = setInterval(() => {
    const l = Math.max(0, Math.round((st.pairing.expiresAt - Date.now()) / 1000));
    const el = $('phLeft'); if (!el || !$('setup').open) { clearInterval(phoneTimer); return; }
    if (!l) { clearInterval(phoneTimer); loadPhone(); return; }
    el.textContent = `Works once, for ${Math.floor(l / 60)}:${String(l % 60).padStart(2, '0')}.`;
    if (l % 5 === 0) api('/api/phone').then(n => { if (!n.pairing && $('setup').open) renderPhone(n); }).catch(() => {});
  }, 1000);
}
async function openSetup(tab = 'health') {
  setupTab(tab);
  if (!$('setup').open) $('setup').showModal();
  if (tab === 'look') return renderLook();
  $('setupBody').innerHTML = '<p class="loading">Checking Claude Code, your accounts and shared data…</p>';
  try { await loadHealth(true); } catch (err) {
    // A slip in the page itself shouldn't show as programmer's text.
    const msg = err instanceof TypeError || err instanceof ReferenceError ? 'Setup couldn’t finish loading. Close it and open it again; if it keeps happening, restart Session Switcher.' : err.message;
    $('setupBody').innerHTML = `<p class="loading">${esc(msg)}</p>`;
  }
  return undefined;
}
function setupTab(tab) {
  S.setupTab = tab;
  for (const b of document.querySelectorAll('[data-stab]')) b.setAttribute('aria-selected', String(b.dataset.stab === tab));
  $('setup').classList.toggle('look-tab', tab === 'look');
}
document.querySelector('.stabs').addEventListener('click', e => { const b = e.target.closest('[data-stab]'); if (b && b.dataset.stab !== S.setupTab) openSetup(b.dataset.stab); });

/* ---------- Appearance: themes, light/dark, text and interface size, font ---------- */
function renderLook() {
  const o = Look.get(), light = Look.isLight();
  const seg = (k, opts) => `<div class="lk-seg" role="radiogroup">${opts.map(([v, l, sub]) => `<button type="button" role="radio" aria-checked="${String(o[k]) === String(v)}" data-look="${k}" data-v="${v}">${l}${sub ? `<small>${sub}</small>` : ''}</button>`).join('')}</div>`;
  // The five main themes: each is the pick for light or for dark (the app follows the device unless set to one).
  const mainOn = o.theme === 'auto';
  const picked = t => mainOn && (t.light ? o.lightTheme : o.darkTheme) === t.id;
  const mainCard = t => {
    const c = Look.swatch(t.id, t.light), on = picked(t), now = on && Look.theme().id === t.id;
    return `<button type="button" class="lk-theme lk-main-card" role="radio" aria-checked="${on}" data-look="theme" data-v="${t.id}" style="--sw-bg:${c.bg};--sw-card:${c.card};--sw-line:${c.line};--sw-ink:${c.ink};--sw-ash:${c.ash};--sw-acc:${c.focus};--sw-emb:${c.claude};--sw-gold:${c.gold};--sw-cx:${c.codex}">
      <span class="sw" aria-hidden="true"><span class="sw-bar"><i></i><i></i><i></i></span><span class="sw-card"><b></b><em></em><em class="s"></em><span class="sw-btn"></span></span>
        <span class="sw-models"><i style="background:${c.claude}"></i><i style="background:${c.codex}"></i><i style="background:${c.gemini}"></i></span></span>
      <span class="lk-tn"><b>${esc(t.name)}${now ? ' <small class="lk-now">showing now</small>' : ''}</b><small>${esc(t.note)}</small></span></button>`;
  };
  const card = t => {
    const c = Look.swatch(t.id, light);
    return `<button type="button" class="lk-theme${t.family ? ` lk-${t.family}` : ''}" role="radio" aria-checked="${o.theme === t.id}" data-look="theme" data-v="${t.id}" style="--sw-bg:${c.bg};--sw-card:${c.card};--sw-line:${c.line};--sw-ink:${c.ink};--sw-ash:${c.ash};--sw-acc:${c.accent};--sw-emb:${c.ember};--sw-gold:${c.gold};--sw-cx:${c.codex}${t.fonts ? `;--sw-font:${esc(t.fonts.display)}` : ''}">
      <span class="sw" aria-hidden="true"${t.sky ? ` data-sky="${t.sky}"` : ''}><span class="sw-bar"><i></i><i></i><i></i></span><span class="sw-card"><b></b><em></em><em class="s"></em><span class="sw-btn"></span><span class="sw-dot"></span></span></span>
      <span class="lk-tn"><b>${esc(t.name)}</b><small>${esc(t.note)}</small></span></button>`;
  };
  const main = Look.MAIN || [];
  $('setupBody').innerHTML = `
    <p class="d-h">Light or dark</p>
    ${seg('mode', [['system', '◐ Match device'], ['light', '☀ Light'], ['dark', '☾ Dark']])}
    <p class="d-h">Theme</p>
    <p class="lk-saga-note">One theme for light and one for dark. Claude, Codex and Gemini keep their colours in every one.</p>
    <p class="lk-slot">☀ Light uses</p>
    <div class="lk-themes lk-main" role="radiogroup" aria-label="Theme for light">${main.filter(t => t.light).map(mainCard).join('')}</div>
    <p class="lk-slot">☾ Dark uses</p>
    <div class="lk-themes lk-main" role="radiogroup" aria-label="Theme for dark">${main.filter(t => !t.light && !t.sig).map(mainCard).join('')}</div>
    <p class="lk-slot lk-sig">☾ Signature darks</p>
    <div class="lk-themes lk-main" role="radiogroup" aria-label="Signature themes for dark">${main.filter(t => !t.light && t.sig).map(mainCard).join('')}</div>
    <details class="lk-more" data-preserve="lk-more"${mainOn ? '' : ' open'}><summary>More themes</summary>
    <p class="d-h">Colours</p>
    <div class="lk-themes" role="radiogroup" aria-label="More themes">${Look.THEMES.filter(t => !t.family && !t.main).map(card).join('')}</div>
    <p class="d-h">Space saga</p>
    <p class="lk-saga-note">Command your chats like a fleet. These bring their own lettering, a sky behind the hub, short sound cues and a few words of their own.</p>
    <div class="lk-themes" role="radiogroup" aria-label="Space saga themes">${Look.THEMES.filter(t => t.family === 'saga').map(card).join('')}</div>
    <p class="d-h">Glam</p>
    <p class="lk-saga-note">Sunshine, sparkles and a little pink. Brings its own lettering, sparkles behind the hub, sweet chimes and a few words of its own.</p>
    <div class="lk-themes" role="radiogroup" aria-label="Glam themes">${Look.THEMES.filter(t => t.family === 'glam').map(card).join('')}</div>
    <p class="d-h">Anime</p>
    <p class="lk-saga-note">Step into another world. Made for dark mode: each brings a painted scene in the hub that lights up with your chats, its own lettering, a living sky behind the hub, chimes and a few words of its own.</p>
    <div class="lk-themes" role="radiogroup" aria-label="Anime themes">${Look.THEMES.filter(t => t.family === 'anime').map(card).join('')}</div>
    </details>
    <div class="studio-entry"><div><b>Your worlds</b><p>Describe a place. Paint it with Codex. Make it your workspace.</p></div><button class="btn prime" data-studio-open>Theme Studio</button></div>
    <div class="lk-themes" role="radiogroup" aria-label="Your themes">${Look.THEMES.filter(t => t.family === 'custom').map(card).join('')}</div>
    <p class="d-h">Reading</p>
    <div class="lk-row"><label for="lkText"><b>Text size</b><small>Messages, documents and the message box</small></label>
      <div class="lk-range"><span class="a-sm" aria-hidden="true">A</span><input type="range" id="lkText" min="80" max="150" step="5" value="${o.text}" data-look="text"><span class="a-lg" aria-hidden="true">A</span><output id="lkTextV">${o.text}%</output></div></div>
    <label class="toggle"><input type="checkbox" data-look="bold" ${o.bold ? 'checked' : ''}><span><b>Bold text</b><span>Heavier letters everywhere, easier to read at a glance.</span></span></label>
    <label class="toggle"><input type="checkbox" data-look="contrast" ${o.contrast ? 'checked' : ''}><span><b>Higher contrast</b><span>Brighter text and stronger accents.</span></span></label>
    ${fontsHtml(o)}
    <p class="d-h">Interface</p>
    <div class="lk-row"><label for="lkUi"><b>Interface size</b><small>Scales everything: bars, buttons, cards and text</small></label>
      <div class="lk-range"><span class="a-sm" aria-hidden="true">▢</span><input type="range" id="lkUi" min="80" max="130" step="5" value="${o.ui}" data-look="ui"><span class="a-lg" aria-hidden="true">▢</span><output id="lkUiV">${o.ui}%</output></div></div>
    <label class="toggle"><input type="checkbox" data-design-v6 ${V6.on() ? 'checked' : ''}><span><b>New design</b><span>Crisp materials, light and motion, and the sidebar beside your chats. Turn it off for the classic look. For the main themes; Imperial, Rebel and the other theme families keep theirs.</span></span></label>
    ${V6.on() ? '' : `<label class="toggle"><input type="checkbox" data-layout-next ${Shell.next() ? 'checked' : ''}><span><b>Try the new layout</b><span>The sidebar stays beside a chat, so the hub, Your work and your projects are one click away. For the main themes; Imperial, Rebel and the other theme families keep theirs.</span></span></label>`}
    <div class="lk-preview" aria-hidden="true">
      <div class="turn" data-prov="claude"><div class="who"><span class="who-n">Claude</span><span class="who-m">Preview</span></div><div class="part"><div class="final"><div class="md"><p>This is how replies read. <strong>Bold words</strong>, <code>code</code> and <a href="#">links</a> follow your theme.</p></div></div></div></div>
      <div class="umsg"><div class="ububble"><div class="utext">And this is how your messages look.</div></div></div>
    </div>
    <div class="app-actions"><button class="btn" data-look-reset>Back to the original look</button></div>
    <p class="ver">Appearance is saved on this device, so your phone and your PC can each look their own way.</p>`;
}
// Fonts: ready-made sets first (each card drawn in its own fonts), then a pick per role.
const FONT_GROUPS = { sans: 'Sans', serif: 'Serif', code: 'Code', display: 'Display', hand: 'Handwritten', easy: 'Easy reading' };
const firstFont = s => (String(s || '').match(/^\s*"?([^",]+)"?/) || [, ''])[1].replace(/^Fit /, '');
function fontsHtml(o) {
  const tf = Look.theme().fonts || {};
  const own = { display: tf.display || '"Playfair", Georgia, serif', body: tf.body || '"Spectral", Georgia, serif', mono: tf.mono || '"JetBrains Mono", monospace' };
  const base = Look.setFonts(o.fontSet) || own;
  const sets = [{ id: '', name: 'Your theme’s own', f: own }, ...Look.FONT_SETS.map(s => ({ ...s, f: Look.setFonts(s.id) }))];
  const card = s => `<button type="button" class="lk-set" role="radio" aria-checked="${o.fontSet === s.id}" data-look="fontSet" data-v="${s.id}" style="--fs-h:${esc(s.f.display)};--fs-b:${esc(s.f.body)};--fs-c:${esc(s.f.mono)}">
      <b>${esc(s.name)}</b><span>The bard tuned her lute; one more song.</span><code>if (ok !== false) =&gt; 0.15</code>
      <small>${esc([...new Set([s.f.display, s.f.body, s.f.mono].map(firstFont))].join(' · '))}</small></button>`;
  const opts = (k, cats, from) => `<option value=""${o[k] ? '' : ' selected'}>${esc(from)}</option><option value="system"${o[k] === 'system' ? ' selected' : ''}>This device’s own font</option>
    ${cats.map(c => `<optgroup label="${FONT_GROUPS[c]}">${Look.FAMILIES.filter(f => f.cat === c).map(f => `<option value="${f.id}"${o[k] === f.id ? ' selected' : ''}>${esc(f.name)} · ${esc(f.role)}</option>`).join('')}</optgroup>`).join('')}`;
  const from = o.fontSet ? `From the ${Look.FONT_SETS.find(s => s.id === o.fontSet)?.name || ''} set` : 'From your theme';
  const pick = (k, label, hint, cats, slot) => `<div class="lk-row"><label for="lk-${k}"><b>${label}</b><small>${hint}</small></label><select id="lk-${k}" data-look="${k}">${opts(k, cats, `${from} (${firstFont(base[slot])})`)}</select></div>`;
  return `<div class="lk-fonts"><p class="d-h">Fonts</p>
    <p class="lk-saga-note">Pick a ready-made set, or choose each font yourself. All of them come with the app, free under the SIL Open Font License.</p>
    ${Look.theme().family === 'saga' ? `<p class="lk-saga-note lk-keep">${esc(Look.theme().name)} keeps its own lettering. What you choose here applies in the other themes.</p>` : ''}
    <div class="lk-sets" role="radiogroup" aria-label="Font sets">${sets.map(card).join('')}</div>
    <div class="lk-picks">
      ${pick('fBody', 'Replies and documents', 'What you read most; sized to match each other', ['sans', 'serif', 'easy'], 'body')}
      ${pick('fHead', 'Headings and names', 'Titles, project and chat names', ['display', 'serif', 'sans', 'hand', 'easy'], 'display')}
      ${pick('fCode', 'Code', 'Code, diffs and commands', ['code'], 'mono')}
    </div>
    <label class="toggle"><input type="checkbox" data-look="liga" ${o.liga ? 'checked' : ''}><span><b>Code ligatures</b><span>Draw pairs like =&gt; and != as single symbols, in the code fonts that have them.</span></span></label>
    <p class="lk-credits"><button type="button" class="linkish" data-font-credits>Fonts and licences</button></p></div>`;
}
// Every family with its role, and the licence with each family's copyright line (fonts/OFL.txt).
async function fontCredits() {
  let d = $('fontsDlg');
  if (!d) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="fontsDlg" class="fonts-dlg" aria-labelledby="fontsT"><div class="setup-head"><h3 id="fontsT">Fonts and licences</h3><button type="button" class="icon" data-fonts-close aria-label="Close">✕</button></div><div class="fonts-body"></div></dialog>`);
    d = $('fontsDlg');
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-fonts-close]')) d.close(); });
  }
  const groups = { ...FONT_GROUPS, theme: 'Used by themes' };
  d.querySelector('.fonts-body').innerHTML = `<p>Every font here comes with the app and is free software under the SIL Open Font License 1.1. Fonts with a Reserved Font Name ship exactly as their authors made them. Each font downloads only when something you're looking at uses it.</p>
    ${Object.entries(groups).map(([c, label]) => `<h4>${label}</h4><ul class="fonts-list">${Look.FAMILIES.filter(f => f.cat === c).map(f => `<li>${esc(f.name)}${f.role ? `<small>${esc(f.role)}</small>` : ''}</li>`).join('')}</ul>`).join('')}
    <h4>Copyright notices and the licence</h4><pre class="fonts-ofl">Loading…</pre>`;
  if (!d.open) d.showModal();
  let text;
  try { const r = await fetch('/fonts/OFL.txt'); if (!r.ok) throw new Error(); text = await r.text(); } catch { text = 'The licence and every copyright notice are in fonts/OFL.txt in the app’s folder.'; }
  const pre = d.querySelector('.fonts-ofl'); if (pre) pre.textContent = text;
}
$('setupBody').addEventListener('click', e => { if (e.target.closest('[data-font-credits]')) fontCredits(); });
$('setupBody').addEventListener('input', e => {
  const r = e.target.closest('input[type="range"][data-look]'); if (!r) return;
  Look.set({ [r.dataset.look]: Number(r.value) });
  const out = $(r.id === 'lkText' ? 'lkTextV' : 'lkUiV'); if (out) out.textContent = `${r.value}%`;
});
$('setupBody').addEventListener('click', e => {
  const b = e.target.closest('button[data-look]');
  if (b) {
    const engage = b.dataset.look === 'theme' && b.dataset.v !== Look.get().theme;
    // A font set replaces any single picks, so choosing one always shows that set.
    const change = () => { Look.set(b.dataset.look === 'fontSet' ? { fontSet: b.dataset.v, fBody: '', fHead: '', fCode: '' } : { [b.dataset.look]: b.dataset.v }); renderLook(); };
    // A new theme, or light and dark, fades in over the old look instead of snapping.
    if ((b.dataset.look === 'theme' || b.dataset.look === 'mode') && b.dataset.v !== String(Look.get()[b.dataset.look]) && document.startViewTransition && motionOk()) {
      const root = document.documentElement;
      // Where it comes from: the new design reveals the new look in a circle from the button you pressed (ui/v6.css).
      const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : (r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))(b.getBoundingClientRect());
      root.style.setProperty('--look-x', `${Math.round(at.x)}px`); root.style.setProperty('--look-y', `${Math.round(at.y)}px`);
      root.classList.add('look-fade');
      const t = document.startViewTransition(change);
      t.ready.catch(() => {});
      t.finished.catch(() => {}).finally(() => root.classList.remove('look-fade'));
    } else change();
    if (engage && Local.sound) chime('engage');
    return;
  }
  if (e.target.closest('[data-look-reset]')) { Look.reset(); renderLook(); toast('Back to the original look.', 2000); }
});
$('setupBody').addEventListener('change', e => {
  const ln = e.target.closest('input[data-layout-next]');
  if (ln) { Shell.setNext(ln.checked); e.stopImmediatePropagation(); return; }
  const dv = e.target.closest('input[data-design-v6]');
  if (dv) { V6.set(dv.checked); if (typeof renderLook === 'function') renderLook(); e.stopImmediatePropagation(); return; }
  const c = e.target.closest('input[type="checkbox"][data-look]');
  if (c) { Look.set({ [c.dataset.look]: c.checked }); e.stopImmediatePropagation(); }
  // Font picks apply at once; the list keeps focus, so arrow keys can try one font after another.
  const s = e.target.closest('select[data-look]');
  if (s) { Look.set({ [s.dataset.look]: s.value }); e.stopImmediatePropagation(); }
}, true);
$('setupClose').addEventListener('click', () => $('setup').close());
$('setupBody').addEventListener('click', e => {
  const a = e.target.closest('.setup-toc a, a[href^="#st-"]'); if (!a) return;
  const href = a.getAttribute('href') || '';
  if (!href.startsWith('#')) return;
  e.preventDefault();
  setupShowSection(href.slice(1));
  document.querySelector(href)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}, true);
$('setupBody').addEventListener('change', wrap(async e => {
  // The command boxes save when you leave them, like the switches do.
  if (e.target.id === 'prefClaude') { await api('/api/prefs', { claudeCommand: e.target.value }); toast('Saved. Checking again…', 2000); return loadHealth(true); }
  if (e.target.id === 'prefCodex') { await api('/api/codex/settings', { command: e.target.value }); toast('Saved. Checking again…', 2000); return loadHealth(true); }
  const ph = e.target.closest('[data-phone="enabled"]');
  if (ph) { renderPhone(await api('/api/phone', { enabled: ph.checked })); toast(ph.checked ? 'Phone access is on.' : 'Phone access is off. Paired phones can’t connect until you turn it on again.', 3500); return; }
  const qh = e.target.closest('[data-quiet]');
  if (qh) {
    const q = { from: '22:00', to: '08:00', on: false, ...(quietHours() || {}) };
    if (qh.dataset.quiet === 'on') q.on = qh.checked; else if (qh.value) q[qh.dataset.quiet] = qh.value;
    store('quiet-hours', JSON.stringify(q));
    pushSyncPrefs();
    if (qh.dataset.quiet === 'on') toast(q.on ? `Quiet from ${clockOf(q.from)} to ${clockOf(q.to)}.` : 'Quiet hours are off.', 2500);
    return;
  }
  const loc = e.target.closest('[data-local]');
  if (loc) return setLocal(loc.dataset.local, loc.checked);
  const fa = e.target.closest('[data-fullaccess]');
  if (fa) { let ok = false; try { ok = await FullAccess.set(fa.checked); } finally { if (!ok) fa.checked = !fa.checked; } return undefined; }
  const cxp = e.target.closest('[data-codex]');
  if (cxp) { await api('/api/codex/settings', { enabled: cxp.checked }); toast(cxp.checked ? 'Codex is on.' : 'Codex is off.', 2000); await reload(); return loadHealth(true); }
  const el = e.target.closest('[data-pref]'); if (!el) return;
  const k = el.dataset.pref;
  const r = await api('/api/prefs', { [k]: el.type === 'checkbox' ? el.checked : el.value });
  S.prefs = r.prefs; toast('Saved.', 1500); if (k === 'autoDone' || k === 'headlessApart') { sortDone(); renderAll(); if (k === 'headlessApart' && !el.checked && S.view === 'headless') go('hub'); } else renderPage();
}));
$('setupBody').addEventListener('click', wrap(async e => {
  const ph = e.target.closest('button[data-phone]');
  if (ph) {
    const act = ph.dataset.phone;
    if (act === 'pair') { const r = await api('/api/phone/pair', {}); return renderPhone(r.status); }
    if (act === 'cancel') return renderPhone(await api('/api/phone/pair-cancel', {}));
    if (act === 'port') { const r = await api('/api/phone', { port: Number($('phPort').value) }); renderPhone(r); if (!r.error) toast(`Phone access is on port ${r.port} now. Paired phones need the new address.`, 6000); return undefined; }
    if (act === 'forget') { if (!(await appConfirm('Remove this phone?\n\nIt won’t be able to connect until you pair it again.', { ok: 'Remove', danger: true }))) return undefined; return renderPhone(await api('/api/phone/forget', { id: ph.dataset.id })); }
  }
  if (e.target.closest('[data-fix="phone-disconnect"]')) { if (await appConfirm('Disconnect this phone from your PC?\n\nYou can pair it again any time.', { ok: 'Disconnect', danger: true })) window.Android.disconnect(); return undefined; }
  if (e.target.id === 'saveCodex') { await api('/api/codex/settings', { command: $('prefCodex').value }); toast('Saved. Checking again…'); return loadHealth(true); }
  if (e.target.id === 'saveClaude') { await api('/api/prefs', { claudeCommand: $('prefClaude').value }); toast('Saved. Checking again…'); return loadHealth(true); }
  const b = e.target.closest('[data-fix]'); if (!b) return;
  const what = b.dataset.fix, account = b.dataset.account;
  if (what === 'signin') { $('setup').close(); S.acct = account; store('acct', account); renderAll(); return accountAction(current().expectEmail ? 'signin-direct' : 'signin', account); }
  if (what === 'set-claude-path') { setupShowSection('st-prefs'); $('prefClaude')?.scrollIntoView({ block: 'center' }); $('prefClaude')?.focus(); return; }
  if (what === 'rules') { $('setup').close(); return openRules(null); }
  if (what === 'subagents') { $('setup').close(); return openSubagents(); }
  if (what === 'pccheck') { $('setup').close(); return openPcCheck(); }
  if (what === 'lite') { window.open(new URL('/lite', location.href).href, 'ss-lite'); return undefined; }
  if (what === 'tour') { $('setup').close(); return startTour(); }
  if (what === 'name-older') {
    const r = await api('/api/chats/name-older', {});
    toast(r.queued ? `Naming ${plural(r.queued, 'chat')}: a couple of seconds each. Their names change in the lists as they’re ready.${r.more ? ` ${r.more} more after that.` : ''}` : 'Every chat has a name already.', 7000);
    return undefined;
  }
  if (what === 'install-codex') return codexInstall();
  if (what === 'codex-signin') { $('setup').close(); return codexSignIn(); }
  if (what === 'fix-sharing') {
    const r = await api('/api/fix-sharing', { account });
    toast(r.errors.length ? `Some folders couldn’t be fixed: ${r.errors.join('; ')}` : `Done. Shared ${r.linked.length ? r.linked.join(', ') : 'everything'}${r.moved ? `, moved ${r.moved} item${r.moved === 1 ? '' : 's'} into your main folder` : ''}${r.conflicts ? `; ${r.conflicts} duplicate${r.conflicts === 1 ? ' was' : 's were'} kept aside, not deleted` : ''}.`, 9000);
    await reload(); return loadHealth(true);
  }
  if (what === 'install-claude') { const r = await api('/api/claude/install', {}); return r.dryRun ? reportLaunch(r) : toast(`Installing Claude Code in a ${r.how}. When it says Done, click Check again here.`, 9000); }
  if (what === 'update-claude') { const r = await api('/api/update-claude', {}); return r.dryRun ? reportLaunch(r) : toast(`Updating Claude Code in a ${r.how}. Close it when it finishes, then reopen Setup.`, 8000); }
  if (what === 'update-codex' || what === 'update-gemini') {
    const cx = what === 'update-codex', name = cx ? 'Codex' : 'Gemini';
    const r = await api(cx ? '/api/codex/update' : '/api/gemini/update', {});
    if (r.dryRun) return reportLaunch(r);
    const busy = r.running ? ` ${r.running} ${name} chat${r.running === 1 ? ' is' : 's are'} running here: if the update says it couldn’t replace ${cx ? 'Codex' : 'agy'}, stop ${r.running === 1 ? 'it' : 'them'} and update again.` : '';
    return toast(`Updating ${name} in a ${r.how}.${busy} When it’s done, new ${name} chats use the new version.`, 10000);
  }
  if (what === 'share-copy') return shareCopy();
  if (what === 'shortcut') { const r = await api('/api/shortcut', {}); return toast(r.dryRun ? 'Would create a desktop shortcut.' : S.platform === 'darwin' ? 'Added “Session Switcher” to Applications in your home folder. Find it with Spotlight or Launchpad.' : 'Added “Claude Session Switcher” to your desktop.'); }
  if (what === 'restart') { $('setup').close(); return restartApp(); }
  if (what === 'quit') return quitApp();
}));

/* ---------- this PC's own settings: alerts and petals ---------- */
const Local = {
  sound: store('sound') !== 'off',
  notify: store('notify') === 'on' && 'Notification' in window && Notification.permission === 'granted',
  petals: store('petals') !== 'off',
  motion: store('motion') !== 'off',
  stayLive: store('stayLive') !== 'off',
};
async function setLocal(k, on) {
  if (k === 'notify' && on) {
    if (!('Notification' in window)) { toast('This browser can’t show desktop notifications.'); on = false; }
    else if (Notification.permission !== 'granted') {
      const r = await Notification.requestPermission().catch(() => 'denied');
      if (r !== 'granted') { toast('Notifications are blocked for this window. Allow them in the browser’s site settings to turn this on.', 8000); on = false; }
    }
  }
  Local[k] = on; store(k, on ? 'on' : 'off');
  if (k === 'petals') petals();
  if (k === 'motion') applyMotion();
  if (k === 'stayLive' && typeof restCheck === 'function') restCheck();
  if (k === 'sound' && on) chime('reply');
  renderLivePill();
  const box = document.querySelector(`[data-local="${k}"]`); if (box) box.checked = on;
}
function applyMotion() { document.body.classList.toggle('motion', motionOk()); }
matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => { applyMotion(); petals(); });
// Behind the hub: drifting petals, or a theme's own sky (still stars, sparkles, motes, fireflies, embers).
// A sky only moves when motion is on, so it still shows (holding still) when the device asks for less.
function petals() {
  const box = $('petals'), sky = Look.theme().sky || '';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const on = Local.petals && (!still || !!sky);
  document.body.classList.toggle('no-petals', !on);
  if (!on) { box.innerHTML = ''; delete box.dataset.kind; return; }
  if (box.children.length && box.dataset.kind === (sky || 'petals')) return;
  box.dataset.kind = sky || 'petals';
  if (sky) { box.innerHTML = skyHtml(sky); return; }
  let h = '';
  for (let i = 0; i < 9; i++) {
    const r = n => ((hash(`petal${i}${n}`) % 1000) / 1000);
    h += `<i class="petal" style="--x0:${Math.round(r('x') * 95)}vw;--s:${8 + Math.round(r('s') * 8)}px;--o:${(0.06 + r('o') * 0.12).toFixed(2)};--d:${32 + Math.round(r('d') * 30)}s;--delay:-${Math.round(r('t') * 60)}s"></i>`;
  }
  box.innerHTML = h;
}
// The same scatter every time for a given seed (so the sky doesn't jump between visits).
function seeded(seed) {
  let a = hash(seed);
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// A tile of stars as one background (no element per star), repeated across a layer.
function starTile(seed, size, n, big) {
  const r = seeded(`stars${seed}`), dots = [];
  for (let i = 0; i < n; i++) {
    const x = Math.round(r() * size), y = Math.round(r() * size), tint = r(), d = 0.5 + r() * big * 0.6;
    const col = tint > 0.9 ? 'var(--gilt)' : tint > 0.8 ? 'var(--ember-soft)' : 'var(--parch)';
    dots.push(`radial-gradient(circle at ${x}px ${y}px, ${col} 0 ${d.toFixed(2)}px, transparent ${(d + 0.9).toFixed(2)}px)`);
  }
  return `--tile:${size}px;background-image:${dots.join(',')};background-size:${size}px ${size}px`;
}
function skyHtml(kind) {
  // The anime skies drift: mana motes and embers rise (each layer is one tile taller than the page and
  // slides up by exactly a tile, so it loops without a seam); fireflies wander and blink.
  const layer = (cls, id, size, n, tints, r, dur) => `<svg class="sky-layer ${cls}" style="--tile:${size}px;--dur:${dur}s" width="100%" aria-hidden="true"><defs>${glowTile(id, size, n, tints, r)}</defs><rect width="100%" height="100%" fill="url(#${id})"/></svg>`;
  if (kind === 'motes') return `<div class="sky-glow motes">${layer('rise a', 'ieSkyA', 560, 18, ['c', 'c', 'c', 'p', 'g'], [0.8, 1.8], 70)}${layer('rise b', 'ieSkyB', 760, 12, ['c', 'p', 'v'], [1.2, 2.4], 110)}</div>`;
  if (kind === 'fireflies') return `<div class="sky-glow fireflies">${layer('drift a', 'hfSkyA', 520, 14, ['f', 'f', 'g'], [0.9, 1.7], 0)}${layer('drift b', 'hfSkyB', 700, 10, ['f', 'g'], [1.2, 2.2], 0)}</div>`;
  if (kind === 'embers') return `<div class="sky-glow embers">${layer('rise a', 'dgSkyA', 480, 16, ['e', 'e', 'o', 'g'], [0.7, 1.5], 42)}${layer('rise b', 'dgSkyB', 640, 10, ['e', 'o'], [1, 1.9], 64)}</div>`;
  if (kind === 'sparkles') return `<svg class="sky-sparkles" width="100%" height="100%" aria-hidden="true"><defs>${sparkleTile('mbSkyA', 520, 16)}${sparkleTile('mbSkyB', 700, 11)}</defs><rect class="a" width="100%" height="100%" fill="url(#mbSkyA)"/><rect class="b" width="100%" height="100%" fill="url(#mbSkyB)"/></svg>`;
  return `<div class="sky-stars" style="${starTile('a', 487, 18, 1)}"></div><div class="sky-stars far" style="${starTile('b', 613, 10, 1.4)}"></div>`;
}
// A tile of glowing specks (a soft halo and a bright core each), tinted by class.
function glowTile(id, size, n, tints, [r0, r1]) {
  const r = seeded(id);
  let dots = '';
  for (let i = 0; i < n; i++) {
    const x = (r() * size).toFixed(1), y = (r() * size).toFixed(1), cls = tints[Math.floor(r() * tints.length)], d = r0 + r() * (r1 - r0);
    dots += `<circle class="${cls} h" cx="${x}" cy="${y}" r="${(d * 3.2).toFixed(2)}"/><circle class="${cls}" cx="${x}" cy="${y}" r="${d.toFixed(2)}"/>`;
  }
  return `<pattern id="${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse">${dots}</pattern>`;
}
// Malibu's sky: four-point sparkles and the odd heart, in pink, sunshine and pool blue, as one tile.
function sparkleTile(id, size, n) {
  const r = seeded(id);
  let shapes = '';
  for (let i = 0; i < n; i++) {
    const x = (r() * size).toFixed(1), y = (r() * size).toFixed(1), tint = r(), d = 3 + r() * 5;
    const cls = tint > 0.72 ? 'sun' : tint > 0.3 ? 'pink' : 'pool';
    if (r() > 0.82) shapes += `<path class="${cls}" transform="translate(${x} ${y}) scale(${(d / 16).toFixed(3)})" d="M0 9C-5-.5-10-1-10-5.8-10-9 -7.6-11-5-11c2 0 3.6 1 5 3 1.4-2 3-3 5-3 2.6 0 5 2 5 5.2C10-1 5-.5 0 9z"/>`;
    else shapes += `<path class="${cls}" d="M${x} ${(y - d).toFixed(1)}q${(d * 0.18).toFixed(2)} ${(d * 0.82).toFixed(2)} ${d.toFixed(2)} ${d.toFixed(2)}q${(-d * 0.82).toFixed(2)} ${(d * 0.18).toFixed(2)} ${(-d).toFixed(2)} ${d.toFixed(2)}q${(-d * 0.18).toFixed(2)} ${(-d * 0.82).toFixed(2)} ${(-d).toFixed(2)} ${(-d).toFixed(2)}q${(d * 0.82).toFixed(2)} ${(-d * 0.18).toFixed(2)} ${d.toFixed(2)} ${(-d).toFixed(2)}z"/>`;
  }
  return `<pattern id="${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse">${shapes}</pattern>`;
}
// Text written into the page itself (index.html) that a saga theme rewords.
function sayStatic() {
  for (const el of document.querySelectorAll('.wordmark small, .seek .s-t')) {
    if (el.dataset.say === undefined) el.dataset.say = el.textContent;
    el.textContent = voice(el.dataset.say);
  }
}
let lookTheme = Look.get().theme, lookMode = document.documentElement.dataset.mode;
document.addEventListener('lookchange', () => {
  const th = Look.get().theme, mode = document.documentElement.dataset.mode;
  // Light and dark can each have their own painting in the hub's scene.
  if (th === lookTheme) {
    if (mode !== lookMode) { lookMode = mode; if (Look.theme().paint && S.view === 'hub' && $('heroSlot')) renderLive(true); }
    return;
  }
  lookTheme = th; lookMode = mode;
  sayStatic(); petals(); renderLivePill(); renderAll();
});

/* ---------- alerts: chime, notification, title ---------- */
let actx = null;
document.addEventListener('pointerdown', () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch { /* no audio */ } }, { once: true });
// A saga theme plays its own short clips (sounds/, Kenney CC0) instead of the bell.
const Clips = new Map();
function clip(url) {
  let p = Clips.get(url);
  if (!p) { p = fetch(url).then(r => r.arrayBuffer()).then(b => actx.decodeAudioData(b)); Clips.set(url, p); p.catch(() => Clips.delete(url)); }
  p.then(buf => {
    const src = actx.createBufferSource(), g = actx.createGain();
    src.buffer = buf; src.playbackRate.value = 0.97 + Math.random() * 0.06; g.gain.value = 0.32;
    src.connect(g); g.connect(actx.destination); src.start();
  }).catch(() => { /* no audio */ });
}
function chime(kind) {
  // A page a program is driving (a test, a script) never makes a sound: the nightly self-check's
  // pages, left behind on a Mac, once chimed there for days.
  if (!actx || navigator.webdriver) return;
  const fx = Look.theme().sfx, tones = Look.theme().tones;
  if (fx) { if (fx[kind]) { if (actx.state === 'suspended') actx.resume(); clip(fx[kind]); } return; }
  // A theme can bring its own notes (Malibu's twinkles); otherwise the bell.
  if (tones && !tones[kind]) return;
  if (kind === 'engage' && !tones) return;
  try {
    if (actx.state === 'suspended') actx.resume();
    const t0 = actx.currentTime + 0.02;
    const notes = tones ? tones[kind] : kind === 'needs' ? [[1318.5, 0, 0.06], [987.8, 0.17, 0.05]] : [[880, 0, 0.035], [1174.7, 0.11, 0.025]];
    for (const [f, dt, vol] of notes) {
      const g = actx.createGain();
      g.gain.setValueAtTime(0.0001, t0 + dt);
      g.gain.exponentialRampToValueAtTime(vol, t0 + dt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 1.5);
      g.connect(actx.destination);
      for (const [mult, amp] of [[1, 1], [2.76, 0.28], [5.4, 0.08]]) {
        const o = actx.createOscillator(), og = actx.createGain();
        o.type = 'sine'; o.frequency.value = f * mult; og.gain.value = amp;
        o.connect(og); og.connect(g); o.start(t0 + dt); o.stop(t0 + dt + 1.6);
      }
    }
  } catch { /* no audio */ }
}
const Alerts = { seen: new Map(), primed: false, rings: { at: [], by: new Map() } };
// However the chats behave (one flipping between working and waiting, a run of approvals, many
// finishing at once), the chime stays a chime, not an alarm: never twice within 2 s, the same chat
// for the same reason at most once in 15 s, and no more than 6 in a minute. What's left out still
// shows in the title, on the hub and in a notification.
const RING = { gap: 2000, again: 15000, perMinute: 6 };
function mayRing(kind, key, now = Date.now()) {
  const r = Alerts.rings, k = `${kind}:${key}`;
  r.at = r.at.filter(t => now - t < 60000 && t <= now);
  for (const [was, t] of r.by) if (now - t >= RING.again || t > now) r.by.delete(was);
  if (r.at.length >= RING.perMinute || (r.at.length && now - r.at[r.at.length - 1] < RING.gap) || r.by.has(k)) return false;
  r.at.push(now); r.by.set(k, now);
  return true;
}
function watchActivity() {
  if (S.activityNotice) return;
  const next = new Map();
  for (const x of S.activity) {
    const k = keyOf(x), st = statusOf(x), was = Alerts.seen.get(k);
    const pend = (x.pending || []).map(p => p.requestId).join(',');
    next.set(k, { st, pend, fin: x.finishedAt });
    // Looking at it right now counts as reading it.
    // (A partner's request shows in the chat it works in: looking at that chat counts too.)
    const lead = x.parentKey ? S.activity.find(y => y.key === x.parentKey) : null;
    const looking = y => !!y && (ChatUI.isViewing(y) || (window.Split && Split.shows(y)));
    const viewing = window.ChatUI && ChatUI.isViewing && (looking(x) || looking(lead)) && document.hasFocus() && !document.hidden;
    // Looking at it: no alert, here or in another window open on the app (this one says it has it).
    if (viewing && st === 'reply') { markSeen(x); if (Alerts.primed && was && was.fin !== x.finishedAt) { claimQuietly('reply', x); if (window.VoiceUI && window.VoiceUI.onChatEvent) window.VoiceUI.onChatEvent('reply', x); } continue; }
    if (!Alerts.primed) continue;
    // (When it's a chat's partner that needs you, the partner's own row says so, with what it asks: once.)
    const needsNow = NEEDS.has(st) && NEEDS.has(ownStatus(x)) && (!was || !NEEDS.has(was.st) || (pend && pend !== was.pend));
    if (viewing) { if (needsNow) { claimQuietly('needs', x); if (window.VoiceUI && window.VoiceUI.onChatEvent) window.VoiceUI.onChatEvent('needs', x); } continue; }
    if (needsNow) { notify('needs', x); if (window.VoiceUI && window.VoiceUI.onChatEvent) window.VoiceUI.onChatEvent('needs', x); }
    // (A headless run finishing somewhere else isn't your turn: it's on its own list.)
    else if (st === 'reply' && !tucked(x) && (!was || was.fin !== x.finishedAt) && (!was || was.st !== 'reply' || was.fin !== x.finishedAt)) { if (was) { notify('reply', x); if (window.VoiceUI && window.VoiceUI.onChatEvent) window.VoiceUI.onChatEvent('reply', x); } }
  }
  Alerts.seen = next; Alerts.primed = true;
}
// How loudly each chat may alert (this device): 'all' (needs you and replies, the default), 'needs'
// (only when it needs you) or 'off'. Quiet hours hush every chime and notification; the hub and the
// chats still show everything.
const ALERT_LEVELS = { all: 'Everything', needs: 'Only when it needs me', off: 'Nothing' };
const alertLevels = () => { try { return JSON.parse(store('alert-levels') || '{}') || {}; } catch { return {}; } };
const alertLevelOf = id => (id && alertLevels()[String(id).toLowerCase()]) || 'all';
function setAlertLevel(id, level) {
  if (!id) return;
  const all = alertLevels(), k = String(id).toLowerCase();
  if (level === 'all') delete all[k]; else all[k] = level;
  store('alert-levels', JSON.stringify(all));
  pushSyncPrefs();
  toast(level === 'off' ? 'No alerts from this chat.' : level === 'needs' ? 'This chat alerts only when it needs you.' : 'This chat alerts when it needs you and when it replies.', 3000);
}
// 22:00 as this PC shows times (10:00 PM, or 22:00).
const clockOf = hhmm => { const [h, m] = String(hhmm).split(':').map(Number); const d = new Date(); d.setHours(h || 0, m || 0, 0, 0); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
const quietHours = () => { try { return JSON.parse(store('quiet-hours') || 'null'); } catch { return null; } };
function inQuietHours(now = new Date()) {
  const q = quietHours(); if (!q || !q.on || !q.from || !q.to) return false;
  const m = now.getHours() * 60 + now.getMinutes(), at = s => { const [h, mm] = s.split(':').map(Number); return h * 60 + mm; };
  const a = at(q.from), b = at(q.to);
  return a <= b ? m >= a && m < b : m >= a || m < b;   // overnight (22:00–08:00) wraps past midnight
}
// One window alerts for each thing, not every window open on the app (the desktop window, a browser tab,
// a phone's page, Lite): each asks the app first, and the first to ask is the one. The window you're using
// asks at once, one that's open but not in use a moment later, one out of sight later still: so it rings
// where you are. If the app can't be asked (an older copy, a moment offline), it alerts as before.
// The same thing has the same name in every window (and in Lite, ui-lite/sfx.js).
const alertId = (kind, x) => `${kind}:${String(x.sessionId || x.key || '').toLowerCase()}:${kind === 'needs' ? (x.pending || []).map(p => p.requestId).join(',') || `t${x.lastEventAt || ''}` : x.finishedAt || ''}`;
const claimQuietly = (kind, x) => api('/api/alerts/claim', { id: alertId(kind, x) }).catch(() => {});
function claimAlert(kind, x) {
  let away = false; try { away = outOfSight; } catch { /* not set up yet */ }
  const wait = document.hidden || away ? 700 : document.hasFocus() ? 0 : 250;
  return new Promise(r => setTimeout(r, wait)).then(() => Promise.race([
    api('/api/alerts/claim', { id: alertId(kind, x) }).then(r => r.ring !== false, () => true),
    new Promise(r => setTimeout(() => r(true), 2000)),
  ]));
}
function notify(kind, x) {
  if (SOLO) return;   // the main window says it; a popped-out chat or a side of a split would say it twice
  const level = alertLevelOf(x.sessionId);
  if (level === 'off' || (level === 'needs' && kind === 'reply') || inQuietHours()) return;
  // (A window with nothing to do for it doesn't ask: another that would ring still can.)
  const canNote = () => Local.notify && 'Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus());
  if (!Local.sound && !canNote()) return;
  claimAlert(kind, x).then(mine => { if (mine) alertHere(kind, x, canNote()); });
}
function alertHere(kind, x, note) {
  if (Local.sound && mayRing(kind, keyOf(x))) chime(kind);
  if (note) {
    try {
      const p = (x.pending || [])[0];
      const body = kind === 'needs' ? (p ? `${wantsTo(p)}${p.detail || p.summary ? `: ${p.detail || p.summary}` : ''}` : 'Waiting for you.') : (plainMd(lastLine(x.lastText)).slice(0, 160) || 'Finished its turn.');
      const n = new Notification(kind === 'needs' ? `${x.title || 'A chat'} needs you` : `${x.title || 'A chat'} replied`, { body, tag: keyOf(x), silent: true });
      n.onclick = () => { if (window.desktop) desktop.show(); else window.focus(); openActivity(findActivity(keyOf(x)) || x); n.close(); };
    } catch { /* notifications unavailable */ }
  }
}

/* ---------- the live pill ---------- */
function renderLivePill() {
  const p = $('livepill');
  p.classList.toggle('off', !S.connected);
  $('lpText').textContent = S.connected ? voice('Live') : 'Reconnecting';
  const b = $('lpBell');
  b.textContent = Local.sound || Local.notify ? 'Alerts on' : 'Alerts off';
  b.className = `lp-bell ${Local.sound || Local.notify ? 'on' : ''}`;
}
$('livepill').addEventListener('click', e => showMenu(e.currentTarget, [
  { label: Local.sound ? 'Turn the chime off' : 'Turn the chime on', hint: 'when a chat needs you or replies', run: () => setLocal('sound', !Local.sound) },
  { label: Local.notify ? 'Turn desktop notifications off' : 'Turn desktop notifications on', hint: 'while this window is in the background', run: () => setLocal('notify', !Local.notify) },
  { label: voice(Local.petals ? 'Hide the drifting petals' : 'Show the drifting petals'), run: () => setLocal('petals', !Local.petals) },
]));
