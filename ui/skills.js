'use strict';
/* Skills: one page to see, switch, add, update and find agent skills for Claude, Codex, Gemini and Cursor
   (docs/design-research/redesign-2026-11-30/SKILLS-HANDOFF.md). The server reads and writes each assistant's own
   folders and settings (lib/skills.js) and finds and downloads new ones (lib/skill-sources.js); this draws it.
   - Installed: what's there, grouped by pack, with Auto / Manual / Off and a switch per assistant.
   - Discover: search skills.sh and GitHub together, Picks, Kits, and what's popular or rising.
   - Updates: one card per pack with a new release.
   Every change happens at once with Undo; only what can't be undone asks first. Adding always goes through one review
   sheet, whose defaults are safe enough that one click on Add is fine. */
const Skills = (() => {
  const WHO = ['claude', 'codex', 'gemini', 'cursor'];
  const NAME = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor' };
  const MODES = [['auto', 'Auto', 'Picks it up whenever a task calls for it.'], ['manual', 'Manual', 'Only when you call it.'], ['off', 'Off', 'Never used.']];
  const CHIPS = [['all', 'All'], ['on', 'On'], ['manual', 'Manual'], ['off', 'Off'], ['unused', 'Unused 30 days'], ['scripts', 'Has scripts']];
  const st = { tab: 'installed', data: null, err: null, loading: false, q: '', chip: 'all', group: store('sk-group') === 'assistant' ? 'assistant' : 'pack',
    fold: new Set(JSON.parse(store('sk-fold') || '[]')), discover: null, results: null, searchQ: '', searching: false, updates: null, drawer: null, skipped: new Set(JSON.parse(store('sk-skipped') || '[]')) };
  const cwdNow = () => (S.view === 'folder' ? S.folder : S.view === 'skills' ? st.cwd : null);
  // Where the Skills page was opened from: that project's own skills are listed too, and changes go to them.
  const fromHere = () => (window.ChatUI && ChatUI.isOpen() && typeof C === 'object' && C && C.cwd ? C.cwd : S.view === 'folder' ? S.folder : null);
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-view="skills"]')) st.cwd = fromHere(); }, true);
  const enc = encodeURIComponent;

  /* ---------- data ---------- */
  // soft: after a change, only what moved is redrawn (the summary, the notice, each row), so focus and scroll stay put.
  async function load({ soft = false } = {}) {
    st.loading = true;
    try { st.data = await api(`/api/skills${cwdNow() ? `?cwd=${enc(cwdNow())}` : ''}`); st.err = null; st.loadedAt = Date.now(); }
    catch (err) { st.err = err.message; }
    finally { st.loading = false; }
    if (S.view === 'skills') {
      const table = document.querySelector('.sk-table');
      if (soft && table && st.tab === 'installed' && st.data && !st.err) {
        const sum = document.querySelector('.sk-sum'); if (sum) sum.outerHTML = summaryHtml(st.data);
        const note = document.querySelector('.sk-notice'), fresh = noticeHtml(st.data);
        if (note) { if (fresh) note.outerHTML = fresh; else note.remove(); }
        const rows = new Set([...document.querySelectorAll('.sk-row[data-row]')].map(r => r.dataset.row));
        if (st.group === 'assistant' || packSig(st.data) !== table.dataset.packs || rows.size !== shown().length || shown().some(s => !rows.has(s.name))) { table.innerHTML = tableHead(st.data) + groupsHtml(st.data); table.dataset.packs = packSig(st.data); }
        else for (const s of shown()) patchRow(s.name);
      } else draw();
    }
    renderNavPip();
    const sum = st.data && st.data.summary;
    clearTimeout(st.again);
    if (sum && (sum.checking || (sum.usage && sum.usage.scanning)) && S.view === 'skills') st.again = setTimeout(() => { if (S.view === 'skills') load({ soft: true }); }, 2500);
  }
  // What a pack header shows that can change (pinned, its version): when it does, the soft redraw redraws the table.
  const packSig = d => JSON.stringify((d.packs || []).map(p => [p.id, p.pinned, p.version]));
  const skillsOf = () => (st.data ? st.data.skills : []);
  const packOf = id => (st.data && st.data.packs || []).find(p => p.id === id);
  const isOn = s => s.mode !== 'off' && WHO.some(w => s.per[w] === 'on');
  // What there is to check: the warnings in the health list (the summary's own count may be 'ok' when there are none).
  const toCheck = d => (d && d.health ? d.health.filter(h => h.level === 'warn').length : 0);
  const used30 = s => (s.used && s.used.count30) || 0;
  // A pack's newest release from the last update check, unless it's skipped, pinned or already there.
  const tagOf = v => (v && typeof v === 'object' ? v.tag || String(v.commit || '').slice(0, 7) : v || '');
  const readyUpdates = () => (st.updates && st.updates.packs ? st.updates.packs.filter(p => p.to && !p.upToDate && !p.pinned && !p.error && !st.skipped.has(`${p.id}@${tagOf(p.to)}`)) : []);
  const updateFor = id => readyUpdates().find(u => String(u.id).toLowerCase() === String(id).toLowerCase());
  const packVersion = p => p.version || { 'skills-cli': 'added with npx skills', 'claude.ai': 'synced from claude.ai', plugin: 'plugin' }[p.kind] || '';
  const packRepo = p => (p.source && p.source.kind === 'github' && p.source.owner && p.source.repo ? `${p.source.owner}/${p.source.repo}` : null);
  function shown() {
    const q = st.q.trim().toLowerCase();
    return skillsOf().filter(s => (!q || `${s.name} ${s.description} ${s.pack || ''}`.toLowerCase().includes(q))
      && (st.chip === 'all' || (st.chip === 'on' && isOn(s)) || (st.chip === 'manual' && s.mode === 'manual') || (st.chip === 'off' && !isOn(s))
        || (st.chip === 'unused' && used30(s) === 0) || (st.chip === 'scripts' && s.hasScripts)));
  }

  /* ---------- small pieces ---------- */
  const fmtK = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n || 0));
  const avatar = (owner, size = 22) => { const h = [...String(owner || '?')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7); return `<span class="sk-av" style="--h:${h % 360};--s:${size}px" aria-hidden="true">${esc(String(owner || '?').charAt(0).toUpperCase())}</span>`; };
  const tick = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const verified = v => (v ? `<span class="sk-ver" title="Verified publisher">${tick}</span>` : '');
  function spark(daysArr, w = 64, h = 18) {
    const d = daysArr && daysArr.length ? daysArr : Array(30).fill(0), max = Math.max(1, ...d);
    const pts = d.map((v, i) => `${(i / (d.length - 1) * w).toFixed(1)},${(h - 2 - v / max * (h - 4)).toFixed(1)}`).join(' ');
    // A big one (the details' Used) is a soft filled area across the whole width; a row's is just its line.
    if (h >= 30) return `<svg class="sk-spark big" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polygon class="sk-area" points="0,${h} ${pts} ${w},${h}"/><polyline points="${pts}" pathLength="100"/></svg>`;
    return `<svg class="sk-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" pathLength="100"/></svg>`;
  }
  function toggle(s, w) {
    const a = st.data.assistants[w] || {}, state = s.per[w];
    if (!a.installed) return `<span class="sk-tog none" title="${NAME[w]} isn’t installed on this PC" aria-label="${NAME[w]} isn’t installed"></span>`;
    if (state === 'absent') return `<button type="button" class="sk-tog absent" data-sk-tog="${w}" data-name="${esc(s.name)}" style="--c:var(--${w})" aria-label="${esc(s.name)} isn’t added for ${NAME[w]}. Add it" title="Not added for ${NAME[w]} · Add">+</button>`;
    const on = state === 'on';
    return `<button type="button" class="sk-tog ${on ? 'on' : ''}" role="switch" aria-checked="${on}" data-sk-tog="${w}" data-name="${esc(s.name)}" style="--c:var(--${w})" aria-label="${esc(s.name)} for ${NAME[w]}, ${on ? 'on' : 'off'}">${tick}</button>`;
  }
  const modeSeg = (s, big = false) => `<div class="sk-mode${big ? ' big' : ''}" role="radiogroup" aria-label="When ${esc(s.name)} switches on">${MODES.map(([k, l, hint]) => {
    const limited = k === 'manual' && WHO.some(w => s.per[w] === 'on' && s.modeSupport && !(s.modeSupport[w] || []).includes('manual'));
    return `<button type="button" role="radio" aria-checked="${s.mode === k}" data-sk-mode="${k}" data-name="${esc(s.name)}" title="${l}: ${hint}${limited ? ' (Gemini and Cursor have no Manual: there it stays Auto)' : ''}">${l}</button>`;
  }).join('')}</div>`;
  const badges = s => [s.origin === 'yours' ? '<span class="sk-b you">Yours</span>' : '', s.origin === 'plugin' ? '<span class="sk-b">Plugin</span>' : '', s.hasScripts ? '<span class="sk-b">Scripts</span>' : '',
    (Array.isArray(s.hooks) ? s.hooks.length : s.hooks) ? '<span class="sk-b warn" title="It runs its own commands at points in every chat">Hooks</span>' : '', s.alwaysOn ? '<span class="sk-b warn" title="Its description tells the model to use it almost always">Always on</span>' : '',
    (s.flags || []).includes('missing-tool') ? '<span class="sk-b warn" title="It uses a program that isn’t installed on this computer: its details say which">Needs a tool</span>' : '',
    (s.flags || []).includes('duplicate') ? '<span class="sk-b warn" title="There’s more than one copy with this name">Two copies</span>' : '',
    s.checked === false ? '<span class="sk-b quiet" title="The safety checks are still reading its files">Checking…</span>' : ''].join('');

  /* ---------- the page ---------- */
  function draw() {
    const page = $('page'); if (!page) return;
    const n = readyUpdates().length;
    page.innerHTML = `<div class="sk" data-tab="${st.tab}">
      <header class="sk-hd">
        <div><h1>Skills</h1><p>Know-how your assistants pick up when a task calls for it.${st.cwd ? ` <span class="sk-scope">With <b>${esc(((S.projects || []).find(p => p.cwd === st.cwd) || {}).name || st.cwd)}</b>’s own skills <button type="button" class="linkish" data-sk="unscope">Just yours</button></span>` : ''}</p></div>
        <div class="sk-hd-r">
          <div class="sk-seg" role="tablist" aria-label="Skills">${[['installed', 'Installed'], ['discover', 'Discover'], ['updates', `Updates${n ? ` <span class="sk-n">${n}</span>` : ''}`]].map(([k, l]) => `<button type="button" role="tab" aria-selected="${st.tab === k}" data-sk-tab="${k}">${l}</button>`).join('')}<span class="sk-seg-ind" aria-hidden="true"></span></div>
          <button type="button" class="btn prime" data-sk="add" aria-haspopup="menu">＋ Add skill</button>
        </div>
      </header>
      <div class="sk-body">${st.tab === 'installed' ? installedHtml() : st.tab === 'discover' ? discoverHtml() : updatesHtml()}</div>
    </div>`;
    placeSegInd(false);
    // Compact tabs change width with the page, even without a window resize.
    const tabs = page.querySelector('.sk-seg');
    new ResizeObserver(() => { if (tabs.isConnected) placeSegInd(false); }).observe(tabs);
  }
  function placeSegInd(anim = true) {
    const seg = document.querySelector('.sk-seg'), on = seg && seg.querySelector('[aria-selected="true"]'), ind = seg && seg.querySelector('.sk-seg-ind');
    if (!on || !ind) return;
    // Imperial and Rebel: placed as in 6.20.0 (ui/skills.css eases it there).
    if (sagaLook()) { if (!anim) ind.style.transition = 'none'; ind.style.width = `${on.offsetWidth}px`; ind.style.transform = `translateX(${on.offsetLeft}px)`; if (!anim) requestAnimationFrame(() => { ind.style.transition = ''; }); return; }
    const left = on.offsetLeft, width = on.offsetWidth;
    if (!anim && ind._placed && ind._left === left && ind._width === width) return;
    const prev = anim && ind._placed ? ind.getBoundingClientRect() : null;
    ind.style.left = `${left}px`;
    ind.style.width = `${width}px`;
    ind.style.transform = '';
    ind._left = left; ind._width = width; ind._placed = true;
    if (prev && prev.width > 0 && motionOk()) {
      const next = ind.getBoundingClientRect();
      const dx = prev.left - next.left, sx = next.width ? prev.width / next.width : 1;
      if (Math.abs(dx) > 0.5 || Math.abs(sx - 1) > 0.01) {
        ind.animate(
          [{ transform: `translate3d(${dx}px, 0, 0) scaleX(${sx})` }, { transform: 'translate3d(0, 0, 0) scaleX(1)' }],
          { duration: 220, easing: 'cubic-bezier(.16, 1, .3, 1)' },
        );
      }
    }
  }
  function drawBody(animInd = false) {
    if (sagaLook()) { draw(); return; }   // Imperial and Rebel: the whole page redraws, as in 6.20.0
    const root = document.querySelector('#page > .sk'), body = root && root.querySelector(':scope > .sk-body');
    if (!root || !body) { draw(); return; }
    root.dataset.tab = st.tab;
    const n = readyUpdates().length;
    const upTab = root.querySelector('.sk-seg [data-sk-tab="updates"]');
    if (upTab) upTab.innerHTML = `Updates${n ? ` <span class="sk-n">${n}</span>` : ''}`;
    for (const b of root.querySelectorAll('.sk-seg [data-sk-tab]')) b.setAttribute('aria-selected', String(b.dataset.skTab === st.tab));
    placeSegInd(animInd);
    body.innerHTML = st.tab === 'installed' ? installedHtml() : st.tab === 'discover' ? discoverHtml() : updatesHtml();
  }
  const SK_TABS = ['installed', 'discover', 'updates'];
  function switchTab(nextTab) {
    const prev = st.tab;
    st.tab = nextTab;
    drawBody(true);
    const body = document.querySelector('#page > .sk > .sk-body');
    const pi = SK_TABS.indexOf(prev), ni = SK_TABS.indexOf(nextTab);
    if (body && pi >= 0 && ni >= 0 && pi !== ni && typeof pulseTabDir === 'function') pulseTabDir(body, ni > pi ? 'fwd' : 'back');
  }

  /* Installed */
  function installedHtml() {
    if (st.err) return `<div class="sk-empty"><p>Couldn’t read your skills: ${esc(st.err)}</p><button class="btn" data-sk="reload">Try again</button></div>`;
    if (!st.data) return '<div class="sk-loading" aria-busy="true"><span></span><span></span><span></span></div>';
    const d = st.data;
    if (!d.skills.length) return `<div class="sk-empty"><h2>No skills yet</h2><p>Skills are know-how an assistant picks up when a task calls for it: how to write tests first, make a cover image, or render a video.</p><button class="btn prime" data-sk-tab="discover">Browse skills</button></div>`;
    return `${summaryHtml(d)}${noticeHtml(d)}${filtersHtml()}<div class="sk-table" role="table" aria-label="Your skills" data-packs="${esc(packSig(d))}">${tableHead(d)}${groupsHtml(d)}</div>${trashHtml(d)}`;
  }
  function summaryHtml(d) {
    const s = d.summary, pct = Math.min(100, Math.round((s.tokensPerChat / (s.tokenBudget || 4000)) * 100));
    return `<section class="sk-sum" data-spot aria-label="At a glance">
      <div><small>Skills on</small><b>${Roll.num('sk:on', s.on)} <span class="sfx">of ${s.total}</span></b></div>
      <div><small>Adds to every chat</small><b>about ${(s.tokensPerChat / 1000).toFixed(1)}k <span class="sfx">tokens</span></b><span class="sk-meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Share of a typical budget"><i style="--w:${pct}%"></i></span></div>
      <div><small>Used this week</small>${s.usage && s.usage.scanning && !s.usedThisWeek ? '<b class="sk-counting">Counting… <span class="sfx">reading your chats</span></b>' : `<b>${Roll.num('sk:used', s.usedThisWeek)} <span class="sfx">time${s.usedThisWeek === 1 ? '' : 's'}, in ${s.chatsThisWeek} chat${s.chatsThisWeek === 1 ? '' : 's'}</span></b>`}</div>
      <div><small>Health</small>${toCheck(d) ? `<b class="warn">${toCheck(d)} to check</b><button class="btn sm" data-sk="fix" aria-haspopup="menu">Review</button>` : '<b class="ok">All good</b>'}${s.checking ? `<span class="sk-checking">Checking ${s.checking} skill${s.checking === 1 ? '' : 's'}…</span>` : ''}</div>
    </section>`;
  }
  // The one thing most worth knowing: a problem first, then an update that's ready, then a tip.
  function noticeHtml(d) {
    const warn = (d.health || []).find(h => h.level === 'warn'), up = readyUpdates()[0], info = (d.health || []).find(h => h.level !== 'warn');
    if (!warn && up) return `<div class="sk-notice info" role="status"><span class="sk-nd" aria-hidden="true"></span><span><b>An update is ready for ${esc(String(up.id).split('/')[1] || up.id)}</b> <span>${esc(tagOf(up.from))} → ${esc(tagOf(up.to))}${up.publishedAt ? `, released ${esc(when(up.publishedAt))}` : ''}.</span></span><button class="btn sm" data-sk-tab="updates">See the update</button></div>`;
    const h = warn || info;
    if (!h) return '';
    return `<div class="sk-notice ${esc(h.level)}" role="status"><span class="sk-nd" aria-hidden="true"></span><span><b>${esc(h.title)}</b> ${h.detail ? `<span>${esc(h.detail)}</span>` : ''}</span>${healthAction(h)}</div>`;
  }
  // A health item's button: the server's own fix when it has one (with Undo), else the skill's details.
  const healthAction = h => (h.fix ? `<button class="btn sm" data-sk-fixit="${esc(h.id)}">Fix it</button>` : h.name && skillsOf().some(s => s.name === h.name) ? `<button class="btn sm" data-sk-open="${esc(h.name)}">Details</button>` : '');
  async function fixIt(id) {
    const h = (st.data && st.data.health || []).find(x => x.id === id); if (!h || !h.fix) return;
    try {
      const r = await api('/api/skills/fix', { ...h.fix, name: h.fix.name || h.name || undefined, cwd: h.fix.cwd || cwdNow() });
      toast(r && r.fixed === false ? 'Nothing needed fixing.' : 'Fixed.', 6000, r && r.undo ? { label: 'Undo', run: async () => { await api('/api/skills/undo', { id: r.undo }); await load({ soft: true }); } } : null);
      load({ soft: true });
    } catch (err) { toast(`Couldn’t fix it: ${err.message}`, 6000); }
  }
  function healthMenu(anchor) {
    const items = (st.data && st.data.health || []).slice().sort((a, b) => (a.level === 'warn' ? 0 : 1) - (b.level === 'warn' ? 0 : 1));
    if (!items.length) return;
    showMenu(anchor, items.slice(0, 12).map(h => ({ label: h.title, hint: h.fix ? 'Fix it' : h.name ? 'Details' : '', run: () => (h.fix ? fixIt(h.id) : h.name ? openDrawer(h.name) : null) })));
  }
  function filtersHtml() {
    return `<div class="sk-filters">
      <label class="sk-find"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><input id="skQ" type="search" placeholder="Filter skills" value="${esc(st.q)}" aria-label="Filter skills (press / to get here)" autocomplete="off"><kbd>/</kbd></label>
      <div class="sk-chips" role="group" aria-label="Show">${CHIPS.map(([k, l]) => `<button type="button" class="sk-chip" aria-pressed="${st.chip === k}" data-sk-chip="${k}">${l}</button>`).join('')}</div>
      <span class="sk-grow"></span>
      <label class="sk-groupby">Group by <select id="skGroup" aria-label="Group by"><option value="pack"${st.group === 'pack' ? ' selected' : ''}>Pack</option><option value="assistant"${st.group === 'assistant' ? ' selected' : ''}>Assistant</option></select></label>
    </div>`;
  }
  function tableHead(d) {
    return `<div class="sk-row sk-th" role="row"><span role="columnheader">Skill</span><span role="columnheader">When</span>${WHO.map(w => `<span role="columnheader" class="sk-whocol ${d.assistants[w] && d.assistants[w].installed ? '' : 'missing'}" style="--c:var(--${w})" title="${d.assistants[w] && d.assistants[w].installed ? NAME[w] : `${NAME[w]} isn’t installed`}">${NAME[w]}</span>`).join('')}<span role="columnheader">Used</span><span role="columnheader"><span class="sr">Menu</span></span></div>`;
  }
  function groupsHtml(d) {
    const list = shown();
    if (!list.length) return `<p class="sk-none">Nothing matches${st.q ? ` “${esc(st.q)}”` : ''}. <button class="linkish" data-sk="clear">Show all</button></p>`;
    const groups = [];
    if (st.group === 'assistant') {
      for (const w of WHO) groups.push({ key: `who:${w}`, title: NAME[w], sub: 'on for this assistant', who: w, items: list.filter(s => s.per[w] === 'on') });
      groups.push({ key: 'who:off', title: 'Off', sub: 'turned off for every assistant', items: list.filter(s => !WHO.some(w => s.per[w] === 'on')) });
    } else {
      for (const p of d.packs || []) groups.push({ key: `pack:${p.id}`, pack: p, items: list.filter(s => s.pack === p.id) });
      groups.push({ key: 'yours', title: 'Yours', sub: 'your own skills; you can edit these', items: list.filter(s => s.origin === 'yours') });
      groups.push({ key: 'plugins', title: 'From plugins', sub: 'read-only; manage them with the plugin', items: list.filter(s => s.origin === 'plugin') });
      groups.push({ key: 'project', title: 'This project', sub: 'only in this project', items: list.filter(s => s.origin === 'project') });
    }
    return groups.filter(g => g.items.length).map(g => {
      const folded = st.fold.has(g.key);
      const head = g.pack
        ? (() => { const p = g.pack, who = p.publisher || (p.source && p.source.owner) || '', up = updateFor(p.id); return `${avatar(who || p.name)}<span class="sk-gt"><b>${esc(p.name)}</b><span class="sk-pub">${esc(who)}${verified(p.verified)}</span></span><span class="sk-gv">${esc(packVersion(p))}${p.pinned ? ' · pinned' : ''}${up ? ` <span class="sk-b up">${esc(tagOf(up.to))} ready</span>` : ''}</span>`; })()
        : `<span class="sk-gt"><b>${esc(g.title)}</b><span class="sk-pub">${esc(g.sub)}</span></span>`;
      return `<div class="sk-group${folded ? ' folded' : ''}" data-group="${esc(g.key)}" role="rowgroup">
        <div class="sk-gh" role="row"><button type="button" class="sk-fold" data-sk-fold="${esc(g.key)}" aria-expanded="${!folded}" aria-label="${folded ? 'Show' : 'Hide'} ${esc(g.pack ? g.pack.name : g.title)}">${ICON.caret}</button>${head}<span class="sk-gc">${g.items.length} skill${g.items.length === 1 ? '' : 's'}</span>${g.pack ? `<button type="button" class="sk-dots" data-sk-pack="${esc(g.pack.id)}" aria-label="${esc(g.pack.name)} menu" title="Pack menu">⋯</button>` : '<span></span>'}</div>
        <div class="sk-kids"><div>${g.items.map(rowHtml).join('')}</div></div>
      </div>`;
    }).join('');
  }
  function rowHtml(s) {
    const n = used30(s);
    return `<div class="sk-row${isOn(s) ? '' : ' dim'}" role="row" tabindex="-1" data-row="${esc(s.name)}">
      <span class="sk-name" role="cell"><b>${esc(s.name)}</b><small>${esc(s.description || '')}</small><span class="sk-badges">${badges(s)}</span></span>
      <span role="cell">${s.origin === 'plugin' ? '<span class="sk-ro">Plugin</span>' : modeSeg(s)}</span>
      ${WHO.map(w => `<span role="cell" class="sk-cell">${s.origin === 'plugin' && w !== 'claude' ? '' : toggle(s, w)}</span>`).join('')}
      <span role="cell" class="sk-used" title="${n} use${n === 1 ? '' : 's'} in the last 30 days">${spark(s.used && s.used.days)}<b>${n}</b></span>
      <span role="cell"><button type="button" class="sk-dots" data-sk-menu="${esc(s.name)}" aria-label="${esc(s.name)} menu" title="More">⋯</button></span>
    </div>`;
  }
  function trashHtml(d) {
    if (!d.trash || !d.trash.length) return '';
    return `<details class="sk-trash"><summary>Trash <span class="sk-n">${d.trash.length}</span> <small>kept for 30 days</small></summary>
      <ul>${d.trash.map(t => { const left = t.expiresAt ? Math.max(0, Math.ceil((t.expiresAt - Date.now()) / 864e5)) : null; return `<li><b>${esc(t.name)}</b><small>removed ${esc(when(t.removedAt || t.at))}${left != null ? ` · deleted for good in ${left} day${left === 1 ? '' : 's'}` : ''}</small><button class="btn sm" data-sk-restore="${esc(t.id)}">Restore</button></li>`; }).join('')}</ul>
      <button class="btn quiet sm" data-sk="empty">Empty trash…</button></details>`;
  }

  /* Discover */
  function discoverHtml() {
    const d = st.discover;
    const examples = ['video', 'tests', 'slides', 'research', 'diagrams', 'game design'];
    const cats = d ? (d.categories || []).map(c => (typeof c === 'string' ? { id: c, label: c, query: c } : c)) : [];
    const top = `<section class="sk-disc-hero"><label class="sk-bigfind"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      <input id="skFind" type="search" placeholder="Find a skill…" value="${esc(st.searchQ)}" aria-label="Find a skill on skills.sh and GitHub"${d && d.offline ? ' disabled title="You’re offline: search comes back when you are."' : ''}>${st.searching ? '<span class="sk-spin" aria-label="Searching"></span>' : ''}</label>
      ${cats.length ? '' : `<div class="sk-ex">${examples.map(x => `<button type="button" class="sk-chip" data-sk-ex="${esc(x)}">${esc(x)}</button>`).join('')}</div>`}
      ${cats.length ? `<div class="sk-cats" role="group" aria-label="Categories">${cats.map(c => `<button type="button" class="sk-cat" data-sk-ex="${esc(c.query || c.label)}">${esc(c.label)}</button>`).join('')}</div>` : ''}
      ${d && d.limited ? `<p class="sk-hint">${esc(d.hint || 'GitHub’s search limit was reached. Sign in to GitHub in Connections for more searches.')}</p>` : ''}${d && d.offline ? '<p class="sk-hint">You’re offline. These Picks come from the copy kept in the app; search comes back when you’re online.</p>' : ''}</section>`;
    if (!d) return `${top}<div class="sk-loading" aria-busy="true"><span></span><span></span><span></span></div>`;
    if (st.results) return `${top}<section><div class="sk-sh"><h2>Results for “${esc(st.searchQ)}”</h2><button class="linkish" data-sk="unsearch">Back to Picks</button></div>${st.results.length ? `<div class="sk-results">${st.results.map(resultRow).join('')}</div>` : '<p class="sk-none">Nothing found. Try another word.</p>'}</section>`;
    const list = k => (Array.isArray(d[k]) ? d[k] : (d[k] && d[k].items) || []);
    return `${top}
      <section><div class="sk-sh"><h2>Picks</h2><small>Chosen by hand, with the subset we’d add.</small></div><div class="sk-cards">${(d.picks || []).map(cardHtml).join('')}</div></section>
      <section><div class="sk-sh"><h2>Kits</h2><small>One click, a few packs that work well together.</small></div><div class="sk-kits">${(d.kits || []).map(k => `<button type="button" class="sk-kit" data-sk-kit="${esc(k.id)}" data-spot><b>${esc(k.name)}</b><small>${esc(k.line || k.blurb || '')}</small><span>${(k.items || []).length} pack${(k.items || []).length === 1 ? '' : 's'}</span></button>`).join('')}</div></section>
      <section class="sk-lists">${[['popular', 'Popular on GitHub'], ['rising', 'Rising this month'], ['mostInstalled', 'Most installed']].map(([k, l]) => `<div><h3>${l}</h3>${list(k).slice(0, 6).map(resultRow).join('') || '<p class="sk-none">Nothing yet.</p>'}</div>`).join('')}</section>`;
  }
  // A pick already on this PC reads "Added ✓": its pack is in the list, or most of the skills it suggests are.
  const pickAdded = p => !!st.data && ((st.data.packs || []).some(k => String(k.id).toLowerCase() === `${p.owner}/${p.repo}`.toLowerCase())
    || ((p.suggest || []).length > 0 && (p.suggest || []).filter(n => skillsOf().some(s => s.name === n)).length >= Math.ceil((p.suggest || []).length / 2)));
  function cardHtml(p) {
    const template = p.action === 'create-project' || p.template, added = !template && pickAdded(p);
    const n = p.skillCount || p.skills || 1, sug = p.suggestCount || (p.suggest || []).length;
    return `<article class="sk-card" data-spot><div class="sk-ct">${avatar(p.owner, 32)}<div><b>${esc(p.name)}</b><span class="sk-pub">${esc(p.owner)}${verified(p.verified !== false)}${p.stars ? ` · ★ ${fmtK(p.stars)}` : ''}</span></div></div>
      <p>${esc(p.line || p.description || '')}</p><div class="sk-cf"><small>${template ? 'A project template, not skills' : `${n} skill${n === 1 ? '' : 's'}${sug && sug !== n ? ` · we suggest ${sug}` : ''}`}</small>
      <button type="button" class="btn sm ${added ? 'quiet' : 'prime'}" data-sk-review="${esc(`${p.owner}/${p.repo}`)}"${added ? ' disabled' : ''}>${template ? 'Create project' : added ? 'Added ✓' : 'Add'}</button></div></article>`;
  }
  function resultRow(p) {
    return `<div class="sk-res">${avatar(p.owner)}<span class="sk-rt"><b>${esc(p.owner)}<span class="sk-sl">/</span>${esc(p.repo || p.name)}</b>${verified(p.verified)}${p.lookalike ? `<span class="sk-b err" title="Has the name of ${esc(p.lookalike.of)} but a different owner. Install counts can be faked.">Look-alike</span>` : ''}${p.fork ? '<span class="sk-b">Fork</span>' : ''}${p.official ? '<span class="sk-b ok">Official</span>' : ''}
      <small>${esc(p.description || '')}</small></span><span class="sk-rm">${p.stars ? `★ ${fmtK(p.stars)} · ` : ''}${p.installs ? `${fmtK(p.installs)} installs` : ''}${p.updatedAt ? ` · ${esc(String(p.updatedAt).slice(0, 10))}` : ''}${p.license ? ` · ${esc(p.license)}` : ''}</span>
      <button type="button" class="btn sm" data-sk-review="${esc(`${p.owner}/${p.repo}`)}"${p.skill ? ` data-skill="${esc(p.skill)}"` : ''}>Review</button></div>`;
  }

  /* Updates */
  function updatesHtml() {
    const u = st.updates, every = store('sk-upd-every') || 'weekly', how = store('sk-upd-install') || 'ask';
    const settings = `<section class="sk-upset"><div><b>Check for updates</b><div class="sk-mode big" role="radiogroup">${[['daily', 'Daily'], ['weekly', 'Weekly'], ['never', 'Never']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${every === k}" data-sk-every="${k}">${l}</button>`).join('')}</div></div>
      <div><b>Install them</b><div class="sk-mode big" role="radiogroup">${[['ask', 'Ask me'], ['verified', 'Automatically, from verified publishers']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${how === k}" data-sk-install="${k}">${l}</button>`).join('')}</div></div>
      <button class="btn" data-sk="check">${st.updates === 'checking' ? 'Checking…' : 'Check now'}</button></section>`;
    if (!u || u === 'checking') return `${settings}<div class="sk-loading" aria-busy="true"><span></span><span></span><span></span></div>`;
    const all = u.packs || [], ready = readyUpdates();
    const quiet = all.filter(p => p.upToDate || p.pinned), broken = all.filter(p => p.error);
    const names = x => (x || []).map(c => esc(typeof c === 'string' ? c : c.name)).join(', ');
    const card = p => {
      const [owner, repo] = String(p.id).split('/'), pk = packOf(p.id) || packOf(String(p.id).toLowerCase()), to = tagOf(p.to);
      return `<article class="sk-up" data-spot>
        <div class="sk-ct">${avatar(owner, 32)}<div><b>${esc((pk && pk.name) || repo)}</b><span class="sk-pub">${esc(owner)}${verified(pk ? pk.verified : true)}${p.publishedAt ? ` · released ${esc(when(p.publishedAt))}` : ''}</span></div><span class="sk-ft"><s>${esc(tagOf(p.from))}</s> → <b>${esc(to)}</b></span></div>
        <ul class="sk-ch"><li><b>Changed:</b> ${names(p.changedSkills) || 'nothing you use'}</li>${(p.newSkills || []).length ? `<li><b>New skills:</b> ${names(p.newSkills)}</li>` : ''}${(p.goneSkills || []).length ? `<li class="warn"><b>Gone:</b> ${names(p.goneSkills)}</li>` : ''}${(p.newScripts || []).length ? `<li class="warn"><b>New scripts:</b> ${names(p.newScripts)}</li>` : ''}${(p.newHosts || []).length ? `<li class="warn"><b>New websites it contacts:</b> ${names(p.newHosts)}</li>` : ''}</ul>
        ${p.changelog ? `<p class="sk-hint">${esc(String(p.changelog).slice(0, 240))}</p>` : ''}
        <div class="sk-cf"><button class="btn sm" data-sk-diff="${esc(p.id)}">Review changes</button><span class="sk-grow"></span><button class="btn quiet sm" data-sk-skip="${esc(`${p.id}@${to}`)}">Skip</button><button class="btn quiet sm" data-sk-pin="${esc(p.id)}">Pin</button><button class="btn prime sm" data-sk-review="${esc(p.id)}" data-ref="${esc(to)}" data-update="1">Update</button></div>
      </article>`;
    };
    return `${settings}${ready.length ? ready.map(card).join('') : '<div class="sk-empty"><h2>Everything’s up to date</h2><p>Packs with a new release show up here.</p></div>'}
      ${quiet.length ? `<p class="sk-hint">${quiet.length} more ${quiet.length === 1 ? 'pack is' : 'packs are'} up to date or pinned: ${quiet.map(p => esc(p.id)).join(', ')}.</p>` : ''}${broken.length ? `<p class="sk-hint">Couldn’t check ${broken.map(p => esc(p.id)).join(', ')}: ${esc(broken[0].error)}</p>` : ''}`;
  }
  // "Review changes": what the new release changes in each skill and script, line by line.
  async function openDiff(id) {
    let dlg = $('skReview');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'skReview'; dlg.className = 'sk-review'; document.body.appendChild(dlg); }
    dlg.innerHTML = `<div class="sk-rv-load"><h2>Changes in ${esc(id)}</h2><div class="sk-loading"><span></span><span></span><span></span></div></div>`;
    if (!dlg.open) dlg.showModal();
    try {
      const r = await api(`/api/skills/diff?id=${enc(id)}`);
      const line = l => `<span class="${l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : l.startsWith('@@') ? 'h' : ''}">${esc(l)}</span>`;
      dlg.innerHTML = `<div class="sk-rv"><header class="sk-rv-hd"><div><h2>Changes in ${esc(id)}</h2><span class="sk-pub">${(r.files || []).length} file${(r.files || []).length === 1 ? '' : 's'}</span></div><button type="button" class="sk-x" data-sk="rclose" aria-label="Close">✕</button></header>
        <div class="sk-rv-body">${(r.files || []).map(f => `<section><h3 class="sk-dfh"><code>${esc(f.path)}</code><span class="sk-b ${f.kind === 'script' ? 'warn' : ''}">${esc(f.kind || 'file')}</span><span class="sk-b">${esc(f.status || '')}</span><small><span class="add">+${f.added || 0}</span> <span class="del">−${f.removed || 0}</span></small></h3><pre class="sk-diff">${String(f.diff || '').split('\n').map(line).join('\n')}</pre></section>`).join('') || '<p class="sk-none">Nothing changed in the files you have.</p>'}</div>
        <footer class="sk-rv-ft"><span class="sk-grow"></span><button type="button" class="btn" data-sk="rclose">Close</button></footer></div>`;
    } catch (err) { dlg.innerHTML = `<div class="sk-rv-load"><h2>Couldn’t read the changes</h2><p>${esc(err.message)}</p><div class="sk-rv-ft"><span class="sk-grow"></span><button class="btn" data-sk="rclose">Close</button></div></div>`; }
  }

  /* ---------- the details drawer ---------- */
  async function openDrawer(name) {
    if (!st.drawer) st.drawerReturn = document.activeElement;
    st.drawer = name;
    let dw = $('skDrawer');
    if (!dw) { dw = document.createElement('aside'); dw.id = 'skDrawer'; dw.className = 'sk-drawer'; dw.setAttribute('aria-label', 'Skill details'); dw.tabIndex = -1; document.body.appendChild(dw); }
    dw.inert = false;
    const s = skillsOf().find(x => x.name === name);
    const bare = say => `<header class="sk-dh"><div><h2>${esc(name)}</h2></div><div class="sk-dh-r"><button class="sk-x" data-sk="close" aria-label="Close">✕</button></div></header><div class="sk-dbody"><div class="sk-dw-more">${say}</div></div>`;
    dw.innerHTML = s ? drawerHtml(s, null) : bare('<div class="sk-loading"><span></span><span></span><span></span></div>'); requestAnimationFrame(() => dw.classList.add('on'));
    dw.focus({ preventScroll: true });
    try { const d = await api(`/api/skills/detail?name=${enc(name)}${cwdNow() ? `&cwd=${enc(cwdNow())}` : ''}`); st.detail = d; if (st.drawer === name) dw.innerHTML = drawerHtml(d, d); }
    catch (err) {
      if (st.drawer !== name) return;
      const say = err.status === 404 || /isn’t installed|No such skill|unknown/i.test(err.message) ? `<p class="sk-none">“${esc(name)}” isn’t installed any more.</p>` : `<p class="sk-none">Couldn’t read its details: ${esc(err.message)}</p>`;
      const more = dw.querySelector('.sk-dw-more'); if (more) more.innerHTML = say; else dw.innerHTML = bare(say);
    }
  }
  function closeDrawer() {
    const dw = $('skDrawer'), back = st.drawerReturn;
    st.drawer = null; st.drawerReturn = null;
    if (dw) { dw.classList.remove('on'); dw.inert = true; }
    if (back && back.isConnected && !back.closest('[inert], [hidden]') && back.focus) back.focus({ preventScroll: true });
  }
  function drawerHtml(s, d) {
    if (!s) return '';
    const p = packOf(s.pack);
    const sec = (t, body) => `<section class="sk-dsec"><h3>${t}</h3>${body}</section>`;
    const ass = WHO.map(w => `<div class="sk-dass"><span class="who-dot" style="--c:var(--${w})"></span><b>${NAME[w]}</b><small>${s.per[w] === 'absent' ? `Not added for ${NAME[w]}` : s.per[w] === 'on' ? 'On' : 'Off'}</small>${toggle(s, w)}</div>`).join('');
    const audit = d && d.safety && d.safety.audit, sf = (d && d.safety) || {};
    const where = f => (f.file ? ` <code>${esc(f.file)}${f.line ? `:${f.line}` : ''}</code>` : '');
    const safety = `${audit ? `<p class="sk-plain">${esc(typeof audit.plain === 'string' ? audit.plain : (audit.plain && audit.plain.summary) || '')}</p><div class="sk-scan">${['ath', 'socket', 'snyk'].filter(k => audit[k]).map(k => `<span class="sk-risk ${esc(audit[k].risk)}"><b>${{ ath: 'Gen', socket: 'Socket', snyk: 'Snyk' }[k]}</b> ${esc(audit[k].risk)}</span>`).join('')}</div>` : ''}
      ${(sf.findings || []).map(f => `<p class="sk-find-r ${esc(f.level)}"><b>${esc(f.title)}</b>${f.detail ? ` <span>${esc(f.detail)}</span>` : ''}${where(f)}</p>`).join('') || '<p class="sk-none">Our own checks found nothing to worry about.</p>'}
      ${sf.truncated ? '<p class="sk-hint">It’s large: only its first files were checked.</p>' : ''}`;
    const who = p ? p.publisher || (p.source && p.source.owner) || '' : '';
    return `<header class="sk-dh"><div><h2>${esc(s.name)}</h2><span class="sk-pub">${p ? `${esc(p.name)}${who ? ` · ${esc(who)}` : ''}${verified(p.verified)}${packVersion(p) ? `<span class="sk-vtag">${esc(packVersion(p))}</span>` : ''}` : s.origin === 'yours' ? 'Yours' : s.origin === 'plugin' ? 'From a plugin' : s.origin === 'project' ? 'This project’s own' : ''}</span></div>
        <div class="sk-dh-r"><button class="btn prime sm" data-sk-try="${esc(s.name)}">Try it</button>${s.editable ? `<button class="btn sm" data-sk-edit="${esc(s.name)}">Edit</button>` : ''}<button class="sk-dots" data-sk-menu="${esc(s.name)}" aria-label="More">⋯</button><button class="sk-x" data-sk="close" aria-label="Close">✕</button></div></header>
      <div class="sk-dbody">
      ${sec('What it does', `<p>${esc(s.description || '')}</p>`)}
      ${sec('When it switches on', `${s.origin === 'plugin' ? '<p class="sk-none">Set by its plugin.</p>' : modeSeg(s, true)}<p class="sk-mhint">${esc((MODES.find(m => m[0] === s.mode) || MODES[0])[2])} Call it with <code>${esc(s.invoke ? s.invoke.claude : `/${s.name}`)}</code> in Claude and Gemini, <code>${esc(s.invoke ? s.invoke.codex : `$${s.name}`)}</code> in Codex. Gemini and Cursor have no Manual: there Manual stays Auto.</p>`)}
      ${sec('Assistants', ass)}
      ${sec('Cost', `<p>About <b>${s.tokens ? s.tokens.perChat : '?'}</b> tokens in every chat, and about <b>${s.tokens ? fmtK(s.tokens.whenRun) : '?'}</b> when it runs.</p>`)}
      <div class="sk-dw-more">${d ? `
        ${sec('Used', `<div class="sk-duse">${spark(d.usage && d.usage.days, 260, 40)}</div>${(d.usage && d.usage.last || []).length ? `<ul class="sk-last">${d.usage.last.map(c => `<li><button class="linkish" data-sk-chat="${esc(c.sessionId)}">${esc(c.title || 'A chat')}</button><small>${esc(when(c.at))}</small></li>`).join('')}</ul>` : '<p class="sk-none">Not used in the last 30 days.</p>'}`)}
        ${sec('Safety', safety)}
        ${d.needs && d.needs.length ? sec('Needs', d.needs.map(n => `<div class="sk-need"><b>${esc(n.tool)}</b>${n.found ? `<small class="ok">${n.afterRestart ? 'Installed: restart the app so chats can use it' : 'Installed'}</small>` : `<small class="warn">Not found</small><button class="btn sm" data-sk-copy="${esc(navigator.platform.startsWith('Mac') ? (n.install && n.install.mac) || '' : (n.install && n.install.win) || '')}">Copy install command</button>`}</div>`).join('')) : ''}
        ${sec('Files', `<ul class="sk-files">${(d.files || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul><pre class="sk-md">${esc(d.skillMd || '')}</pre>`)}` : '<div class="sk-loading"><span></span><span></span><span></span></div>'}</div>
      </div>`;
  }

  /* ---------- the review sheet: the moment you decide whether to trust it ---------- */
  async function openReview(src, { ref = null, update = false, skill = null } = {}) {
    let dlg = $('skReview');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'skReview'; dlg.className = 'sk-review'; dlg.setAttribute('aria-label', 'Add skills'); document.body.appendChild(dlg); }
    dlg.innerHTML = `<div class="sk-rv-load"><h2>Reading ${esc(src)}</h2><ol class="sk-steps"><li class="run">Downloading the newest release, pinned to its exact version</li><li>Finding its skills</li><li>Running the safety checks</li></ol></div>`;
    if (!dlg.open) dlg.showModal();
    const steps = [...dlg.querySelectorAll('.sk-steps li')]; let i = 0;
    const tickAlong = setInterval(() => { if (i < steps.length - 1) { steps[i].className = 'done'; steps[++i].className = 'run'; } }, 700);
    try {
      const body = /^https?:/.test(src) ? { url: src } : { owner: src.split('/')[0], repo: src.split('/')[1], ...(ref ? { ref } : {}), ...(skill ? { skill } : {}) };
      const r = await api('/api/skills/review', body);
      clearInterval(tickAlong); steps.forEach(s => { s.className = 'done'; });
      await new Promise(res => setTimeout(res, 220));
      const [owner, repo] = String(r.source || `${r.owner}/${r.repo}`).split('/');
      // Where: the assistants found on this PC, unless the pack says it's for fewer.
      const here = WHO.filter(w => !st.data || (st.data.assistants[w] && st.data.assistants[w].installed));
      const forPack = r.pick && Array.isArray(r.pick.assistants) ? here.filter(w => r.pick.assistants.includes(w)) : here;
      st.review = { ...r, owner: r.owner || owner, repo: r.repo || repo, update, picked: new Set((r.skills || []).filter(s => s.ticked).map(s => s.name)), who: new Set(forPack.length ? forPack : here), scope: 'all' };
      if (!dlg.open) return;
      dlg.innerHTML = reviewHtml();
    } catch (err) {
      clearInterval(tickAlong);
      dlg.innerHTML = `<div class="sk-rv-load"><h2>Couldn’t read ${esc(src)}</h2><p>${esc(err.message)}</p><div class="sk-rv-ft"><span class="sk-grow"></span><button class="btn" data-sk="rclose">Close</button><button class="btn prime" data-sk-review="${esc(src)}">Try again</button></div></div>`;
    }
  }
  const scanChips = a => (a ? `<div class="sk-scan">${['ath', 'socket', 'snyk'].filter(k => a[k]).map(k => `<span class="sk-risk ${esc(a[k].risk)}" title="${esc((a.plain && a.plain[k]) || '')}"><b>${{ ath: 'Gen', socket: 'Socket', snyk: 'Snyk' }[k]}</b> ${esc(a[k].risk)}</span>`).join('')}</div>` : '');
  const perChat = s => (s.tokens ? (s.tokens.always != null ? s.tokens.always : s.tokens.perChat) : 60) || 0;
  function reviewHtml() {
    const r = st.review;
    if (r.template || r.action === 'create-project') return `<div class="sk-rv-load"><h2>${esc(r.owner)}/${esc(r.repo)} is a project template</h2><p>It works as a whole project rather than as skills, so it’s made into a new folder instead of added to your assistants.</p>${(r.notes || []).map(n => `<p class="sk-hint">${esc(n)}</p>`).join('')}<div class="sk-rv-ft"><a class="btn quiet" href="https://github.com/${esc(r.owner)}/${esc(r.repo)}" target="_blank" rel="noopener">Open on GitHub</a><span class="sk-grow"></span><button class="btn" data-sk="rclose">Close</button><button class="btn prime" disabled title="Coming next: it clones the template into a folder you pick, keeping it as ‘upstream’">Create project</button></div></div>`;
    const tokens = (r.skills || []).filter(s => r.picked.has(s.name)).reduce((n, s) => n + perChat(s), 0);
    const flagged = (r.skills || []).filter(s => s.audit && s.audit.plain && ['check', 'warn', 'danger'].includes(s.audit.plain.level));
    const findings = (r.skills || []).flatMap(s => ((s.safety && s.safety.findings) || []).filter(f => f.level !== 'info').map(f => ({ ...f, skill: s.name })));
    const level = (r.audit && r.audit.level) || 'ok';
    return `<form method="dialog" class="sk-rv">
      <header class="sk-rv-hd">${avatar(r.owner, 36)}<div><h2>${esc(r.owner)}/${esc(r.repo)}${verified(r.verified)}</h2><span class="sk-pub">${esc(r.tag || '')}${r.commit ? ` · ${esc(String(r.commit).slice(0, 7))}` : ''}${r.publishedAt ? ` · released ${esc(when(r.publishedAt))}` : ''}${r.noRelease ? ' · no release yet: its latest commit' : ''}${r.repoInfo && r.repoInfo.stars ? ` · ★ ${fmtK(r.repoInfo.stars)}` : ''}${r.repoInfo && r.repoInfo.license ? ` · ${esc(r.repoInfo.license)}` : ''}</span></div>${r.lookalike ? `<span class="sk-b err" title="Has the name of ${esc(r.lookalike.of)} but a different owner">Look-alike of ${esc(r.lookalike.of)}</span>` : ''}${r.repoInfo && r.repoInfo.archived ? '<span class="sk-b warn">Archived</span>' : ''}<button type="button" class="sk-x" data-sk="rclose" aria-label="Close">✕</button></header>
      <div class="sk-rv-body">
        <section><h3><span>1</span> Skills</h3>${(r.skills || []).map(s => `<label class="sk-pick"><input type="checkbox" data-sk-pick="${esc(s.name)}"${r.picked.has(s.name) ? ' checked' : ''}><span><b>${esc(s.name)}</b>${s.ticked && !s.reason ? '<span class="sk-b ok">Suggested</span>' : ''}${s.alwaysOn ? '<span class="sk-b warn">Always on</span>' : ''}${s.hooks ? '<span class="sk-b warn">Hooks</span>' : ''}${s.hasScripts ? '<span class="sk-b">Scripts</span>' : ''}${s.manualOnly ? '<span class="sk-b">Manual</span>' : ''}<small>${esc(s.reason || s.description || '')}</small></span></label>`).join('') || '<p class="sk-none">No skills found in this release.</p>'}</section>
        <section><h3><span>2</span> Where</h3><div class="sk-where">${WHO.map(w => { const inst = !st.data || (st.data.assistants[w] && st.data.assistants[w].installed); return `<button type="button" class="sk-wchip" aria-pressed="${r.who.has(w)}" data-sk-who="${w}" style="--c:var(--${w})"${inst ? '' : ` disabled title="${NAME[w]} isn’t installed on this PC"`}>${tick}${NAME[w]}</button>`; }).join('')}</div>
          <div class="sk-mode big" role="radiogroup" aria-label="Scope"><button type="button" role="radio" aria-checked="${r.scope === 'all'}" data-sk-scope="all">Every project</button><button type="button" role="radio" aria-checked="${r.scope === 'project'}" data-sk-scope="project"${cwdNow() ? '' : ' disabled title="Open a project first"'}>Only this project</button></div></section>
        <section><h3><span>3</span> Safety</h3><p class="sk-plain sk-lv-${esc(level)}">${esc((r.audit && r.audit.summary) || 'No scanner results yet.')}</p>
          ${flagged.map(s => `<div class="sk-flag"><b>${esc(s.name)}</b><span>${esc(s.audit.plain.summary || '')}</span>${scanChips(s.audit)}</div>`).join('')}
          ${findings.map(f => `<p class="sk-find-r ${esc(f.level)}"><b>${esc(f.skill)}: ${esc(f.title)}</b>${f.detail ? ` <span>${esc(f.detail)}</span>` : ''}</p>`).join('')}
          ${r.safetyChecked === false ? '<p class="sk-hint">Our own checks run once it’s added.</p>' : ''}<p class="sk-hint">Telemetry opt-outs are already applied.</p></section>
        ${(r.needs || []).length ? `<section><h3><span>4</span> Needs</h3>${r.needs.map(n => `<div class="sk-need"><b>${esc(n.label || n.tool)}</b>${n.found ? '<small class="ok">Installed</small>' : `<small class="warn">Not found</small><button type="button" class="btn sm" data-sk-copy="${esc(navigator.platform.startsWith('Mac') ? (n.install && n.install.mac) || '' : (n.install && n.install.win) || '')}">Copy install command</button>`}</div>`).join('')}</section>` : ''}
        ${(r.notes || []).length ? `<section class="sk-notes">${r.notes.map(n => `<p class="sk-hint">${esc(n)}</p>`).join('')}</section>` : ''}
      </div>
      <footer class="sk-rv-ft"><small>About <b>${tokens}</b> tokens added to every chat</small><span class="sk-grow"></span><button type="button" class="btn" data-sk="rclose">Cancel</button><button type="button" class="btn prime" data-sk="add-go"${r.picked.size && r.who.size ? '' : ' disabled'}>${r.update ? 'Update' : `Add ${r.picked.size} skill${r.picked.size === 1 ? '' : 's'}`}</button></footer>
    </form>`;
  }
  async function addPicked() {
    const r = st.review, dlg = $('skReview'), btn = dlg.querySelector('[data-sk="add-go"]');
    btn.disabled = true; btn.classList.add('busy'); btn.textContent = r.update ? 'Updating…' : 'Adding…';
    try {
      const res = await api('/api/skills/install', { reviewId: r.reviewId, skills: [...r.picked], assistants: [...r.who], scope: r.scope, cwd: cwdNow(), replace: !!r.update, source: { kind: 'github', owner: r.owner, repo: r.repo, tag: r.tag, commit: r.commit } });
      dlg.classList.add('done');
      await new Promise(res2 => setTimeout(res2, 380));
      dlg.close(); dlg.classList.remove('done');
      const first = [...r.picked][0];
      toast(r.update ? 'Updated. New chats will use it.' : 'Added. New chats will use them.', 8000, first ? { label: 'Try it', run: () => tryIt(first) } : null);
      if (res && res.undo) setTimeout(() => toast(r.update ? 'Changed your mind?' : 'Didn’t mean to?', 8000, { label: 'Undo', run: async () => { await api('/api/skills/undo', { id: res.undo }); await load(); toast(r.update ? 'Back to the version you had.' : 'Taken away again.', 4000); } }), 400);
      if (res && res.undo) st.lastUndo = res.undo;
      const nextKit = st.kitQueue && st.kitQueue.length ? st.kitQueue.shift() : null;
      st.tab = 'installed'; await load();
      if (nextKit) openReview(nextKit);
    } catch (err) { btn.disabled = false; btn.classList.remove('busy'); btn.textContent = 'Try again'; toast(`Couldn’t add them: ${err.message}. Nothing was changed.`, 7000); }
  }

  /* ---------- changes, each with Undo ---------- */
  async function change(path, body, say, optimistic) {
    const before = JSON.stringify(st.data);
    if (optimistic) { optimistic(); patchRow(body.name); }
    try {
      const r = await api(path, body);
      toast(say, 6000, r && r.undo ? { label: 'Undo', run: async () => { await api('/api/skills/undo', { id: r.undo }); await load({ soft: true }); } } : null);
      load({ soft: true });
    } catch (err) { st.data = JSON.parse(before); draw(); toast(`Couldn’t change it: ${err.message}`, 6000); }
  }
  function patchRow(name) {
    const s = skillsOf().find(x => x.name === name);
    if (s) for (const row of document.querySelectorAll(`.sk-row[data-row="${CSS.escape(name)}"]`)) { const t = document.createElement('div'); t.innerHTML = rowHtml(s); const fresh = t.firstElementChild; row.className = fresh.className; row.innerHTML = fresh.innerHTML; }
    if (st.drawer === name) openDrawerSoft(name);
  }
  function openDrawerSoft(name) { const dw = $('skDrawer'), s = findSkill(name); if (!dw || !s) return; const keep = dw.querySelector('.sk-dw-more')?.innerHTML; dw.innerHTML = drawerHtml(s, null); if (keep) dw.querySelector('.sk-dw-more').innerHTML = keep; }
  const findSkill = name => skillsOf().find(x => x.name === name) || (st.detail && st.detail.name === name ? st.detail : null);
  function setToggle(name, w, on) {
    const s = findSkill(name); if (!s) return;
    change('/api/skills/toggle', { name, assistant: w, on, cwd: cwdNow() }, `${name} ${on ? 'on' : 'off'} for ${NAME[w]}.`, () => { s.per[w] = on ? 'on' : 'off'; });
  }
  function setMode(name, mode) {
    const s = findSkill(name); if (!s || s.mode === mode) return;
    change('/api/skills/mode', { name, mode, cwd: cwdNow() }, `${name}: ${(MODES.find(m => m[0] === mode) || [])[1]}.`, () => { s.mode = mode; });
  }
  async function remove(name) {
    try {
      const r = await api('/api/skills/remove', { name, cwd: cwdNow() });
      closeDrawer();
      toast(`${name} moved to the trash. It’s kept for 30 days.`, 8000, { label: 'Undo', run: async () => { await api('/api/skills/restore', { id: r.trashId }); await load(); } });
      load();
    } catch (err) { toast(`Couldn’t remove it: ${err.message}`, 6000); }
  }
  async function tryIt(name) {
    const s = skillsOf().find(x => x.name === name);
    const can = WHO.filter(w => s && s.per[w] === 'on' && w !== 'cursor');
    const start = async w => {
      const cwd = cwdNow() || (typeof ncProjects === 'function' ? (ncProjects()[0] || {}).cwd : null);
      if (!cwd) return toast('Open a project first, then try it there.', 5000);
      await startChat({ cwd, prov: w, initialText: `${w === 'codex' ? '$' : '/'}${name} ` });
    };
    if (can.length <= 1) return start(can[0] || 'claude');
    const anchor = document.querySelector(`[data-sk-try="${CSS.escape(name)}"]`) || document.body;
    showMenu(anchor, can.map(w => ({ label: `Try it with ${NAME[w]}`, run: () => start(w) })));
  }
  function skillMenu(anchor, name) {
    const s = skillsOf().find(x => x.name === name); if (!s) return;
    showMenu(anchor, [
      { label: 'Details', run: () => openDrawer(name) },
      { label: 'Try it…', run: () => tryIt(name) },
      ...(s.editable ? [{ label: 'Edit with Claude', run: () => editIt(name) }] : []),
      '-',
      { label: 'Open its folder', run: () => api('/api/skills/reveal', { name, cwd: cwdNow() }).catch(() => copyText(s.path, `Its location is copied: paste it into ${navigator.platform.startsWith('Mac') ? 'Finder (Go → Go to Folder)' : 'File Explorer'}.`, 4000)) },
      { label: 'Copy its location', run: () => copyText(s.path) },
      ...(s.origin === 'plugin' ? [] : ['-', { label: 'Remove…', danger: true, run: () => remove(name) }]),
    ]);
  }
  function editIt(name) {
    const cwd = cwdNow() || (typeof ncProjects === 'function' ? (ncProjects()[0] || {}).cwd : null);
    if (cwd) startChat({ cwd, prov: 'claude', initialText: `Use the skill-creator skill to improve my "${name}" skill: ` });
  }
  function addMenu(anchor) {
    showMenu(anchor, [
      { label: 'From a GitHub link…', hint: 'a repository, or one skill in it', run: async () => { const url = await ask('Add from GitHub', 'Paste a link to a skill, or to a pack of skills.', '', 'Review it', { placeholder: 'https://github.com/owner/repo', maxLength: 400 }); if (url && url.trim()) openReview(url.trim()); } },
      { label: 'From a folder…', hint: 'skills you already have', run: async () => { const dir = await ask('Add from a folder', 'The folder that holds the skill: the one with its SKILL.md.', '', 'Add it', { placeholder: 'C:\\path\\to\\skill', maxLength: 400 }); if (dir && dir.trim()) installFolder(dir.trim()); } },
      { label: 'Make one with Claude', hint: 'it asks what the skill should do', run: () => { const cwd = cwdNow() || (typeof ncProjects === 'function' ? (ncProjects()[0] || {}).cwd : null); if (cwd) startChat({ cwd, prov: 'claude', initialText: 'Use the skill-creator skill to make a new skill that ' }); } },
      { label: 'From a book or document…', hint: 'turn its know-how into a skill', run: () => { const cwd = cwdNow() || (typeof ncProjects === 'function' ? (ncProjects()[0] || {}).cwd : null); if (cwd) startChat({ cwd, prov: 'claude', initialText: '/book-to-skill ' }); } },
    ]);
  }
  async function installFolder(dir) {
    try { const r = await api('/api/skills/install', { fromDir: dir, assistants: WHO.filter(w => st.data && st.data.assistants[w] && st.data.assistants[w].installed), scope: 'all', source: { kind: 'folder', path: dir } }); toast(`Added ${(r.installed || []).join(', ') || 'it'}. New chats will use ${(r.installed || []).length === 1 ? 'it' : 'them'}.`, 7000); load(); }
    catch (err) { toast(`Couldn’t add it: ${err.message}`, 7000); }
  }
  // quiet: a refresh the server announced. It doesn't redraw under you while you search or read results.
  async function loadDiscover({ quiet = false } = {}) {
    try { st.discover = await api('/api/skills/discover'); } catch (err) { if (quiet) return; st.discover = { categories: [], picks: [], kits: [], offline: true, error: err.message }; }
    if (S.view !== 'skills' || st.tab !== 'discover') return;
    if (quiet && (st.results || st.searching || document.activeElement?.id === 'skFind')) return;
    if (quiet) draw(); else drawBody(false);
  }
  async function search(q) {
    st.searchQ = q; st.searching = true; const changed = st.tab !== 'discover'; if (changed) st.tab = 'discover'; drawBody(changed);
    try { const r = await api(`/api/skills/search?q=${enc(q)}`); st.results = r.results || []; if (r.limited) st.discover = { ...(st.discover || {}), limited: true, hint: r.hint }; }
    catch (err) { st.results = []; toast(err.message, 5000); }
    finally { st.searching = false; if (S.view === 'skills') { drawBody(false); const f = $('skFind'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } } }
  }
  async function checkUpdates() { st.updates = 'checking'; if (S.view === 'skills') drawBody(false); try { st.updates = await api('/api/skills/updates', {}); } catch (err) { st.updates = { packs: [] }; toast(err.message, 5000); } if (S.view === 'skills') drawBody(false); renderNavPip(); }
  function packMenu(anchor, p) {
    if (!p) return;
    const repo = packRepo(p), mine = p.kind === 'app';
    showMenu(anchor, [
      ...(repo ? [{ label: 'Open on GitHub', run: () => window.open(`https://github.com/${repo}`, '_blank', 'noopener') }] : []),
      ...(mine ? [{ label: p.pinned ? 'Unpin it' : 'Pin this version', hint: p.pinned ? 'updates can reach it again' : 'updates leave it as it is', run: () => pin(p.id, !p.pinned) },
        { label: 'Check for an update', run: () => { st.tab = 'updates'; checkUpdates(); } }] : []),
      ...(p.kind === 'skills-cli' ? [{ label: 'Added with npx skills', hint: 'update it there', disabled: true, run: () => {} }] : []),
      ...(p.kind === 'plugin' || p.kind === 'claude.ai' ? [{ label: p.kind === 'plugin' ? 'Managed by its plugin' : 'Managed on claude.ai', disabled: true, run: () => {} }] : []),
    ]);
  }
  async function pin(id, on) {
    try {
      await api('/api/skills/pin', { id, pinned: on });
      toast(on ? 'Pinned: updates will leave it as it is.' : 'Unpinned.', 5000, { label: 'Undo', run: async () => { await api('/api/skills/pin', { id, pinned: !on }); await load({ soft: true }); } });
      if (on && st.updates && st.updates.packs) st.updates.packs = st.updates.packs.map(u => (String(u.id).toLowerCase() === String(id).toLowerCase() ? { ...u, pinned: true } : u));
      await load({ soft: true }); if (st.tab === 'updates') draw();
    } catch (err) { toast(`Couldn’t pin it: ${err.message}`, 6000); }
  }
  function renderNavPip() {
    const b = document.querySelector('.nav-skills'); if (!b) return;
    const issues = toCheck(st.data) || readyUpdates().length;
    b.classList.toggle('pip', !!issues);
  }

  /* ---------- events (on the document, so a redraw needs nothing re-attached) ---------- */
  document.addEventListener('click', wrap(e => {
    if (S.view !== 'skills' && !e.target.closest('#skDrawer, #skReview')) return;
    const t = e.target;
    const tab = t.closest('[data-sk-tab]'); if (tab) { const k = tab.dataset.skTab; if (k === 'discover' && !st.discover) loadDiscover(); if (k === 'updates' && !st.updates) checkUpdates(); switchTab(k); return; }
    const tg = t.closest('[data-sk-tog]'); if (tg) { e.stopPropagation(); const s = skillsOf().find(x => x.name === tg.dataset.name); if (s) setToggle(s.name, tg.dataset.skTog, s.per[tg.dataset.skTog] !== 'on'); return; }
    const md = t.closest('[data-sk-mode]'); if (md) { e.stopPropagation(); setMode(md.dataset.name, md.dataset.skMode); return; }
    const fd = t.closest('[data-sk-fold]'); if (fd) { const k = fd.dataset.skFold; if (st.fold.has(k)) st.fold.delete(k); else st.fold.add(k); store('sk-fold', JSON.stringify([...st.fold])); const g = fd.closest('.sk-group'); g.classList.toggle('folded', st.fold.has(k)); fd.setAttribute('aria-expanded', String(!st.fold.has(k))); return; }
    const ch = t.closest('[data-sk-chip]'); if (ch) { st.chip = ch.dataset.skChip; drawBody(false); return; }
    const mn = t.closest('[data-sk-menu]'); if (mn) { e.stopPropagation(); return skillMenu(mn, mn.dataset.skMenu); }
    const pk = t.closest('[data-sk-pack]'); if (pk) return packMenu(pk, packOf(pk.dataset.skPack));
    const df = t.closest('[data-sk-diff]'); if (df) return openDiff(df.dataset.skDiff);
    const rv = t.closest('[data-sk-review]'); if (rv && !rv.disabled) { st.kitQueue = []; return openReview(rv.dataset.skReview, { ref: rv.dataset.ref || null, update: !!rv.dataset.update, skill: rv.dataset.skill || null }); }
    const ex = t.closest('[data-sk-ex]'); if (ex) { const f = $('skFind'); if (f) f.value = ex.dataset.skEx; return search(ex.dataset.skEx); }
    const kit = t.closest('[data-sk-kit]');
    if (kit) {
      const k = (st.discover.kits || []).find(x => x.id === kit.dataset.skKit);
      const srcs = ((k && k.items) || []).map(it => {
        if (typeof it === 'string') return it;
        if (it && it.owner && it.repo) return `${it.owner}/${it.repo}`;
        const p = it && (st.discover.picks || []).find(x => x.id === it.pick);
        return p ? `${p.owner}/${p.repo}` : null;
      }).filter(Boolean);
      if (!srcs.length) return;
      st.kitQueue = srcs.slice(1);
      openReview(srcs[0]);
      return;
    }
    const fx = t.closest('[data-sk-fixit]'); if (fx) return fixIt(fx.dataset.skFixit);
    const op = t.closest('[data-sk-open]'); if (op) return openDrawer(op.dataset.skOpen);
    const tr = t.closest('[data-sk-try]'); if (tr) return tryIt(tr.dataset.skTry);
    const ed = t.closest('[data-sk-edit]'); if (ed) return editIt(ed.dataset.skEdit);
    const rs = t.closest('[data-sk-restore]'); if (rs) return api('/api/skills/restore', { id: rs.dataset.skRestore }).then(() => { toast('Restored.', 3000); load(); }).catch(err => toast(`Couldn’t restore it: ${err.message}`, 7000));
    const cp = t.closest('[data-sk-copy]'); if (cp) { copyText(cp.dataset.skCopy, 'Copied. Paste it into a terminal, then restart the app so chats can see the tool.', 6000); return; }
    const cc = t.closest('[data-sk-chat]'); if (cc) { closeDrawer(); return ChatUI.open({ sessionId: cc.dataset.skChat }); }
    const pi = t.closest('[data-sk-pick]'); if (pi) { const r = st.review; if (pi.checked) r.picked.add(pi.dataset.skPick); else r.picked.delete(pi.dataset.skPick); refreshReviewFoot(); return; }
    const wh = t.closest('[data-sk-who]'); if (wh) { const r = st.review, w = wh.dataset.skWho; if (r.who.has(w)) r.who.delete(w); else r.who.add(w); wh.setAttribute('aria-pressed', String(r.who.has(w))); refreshReviewFoot(); return; }
    const sc = t.closest('[data-sk-scope]'); if (sc && !sc.disabled) { st.review.scope = sc.dataset.skScope; $('skReview').querySelectorAll('[data-sk-scope]').forEach(b => b.setAttribute('aria-checked', String(b === sc))); return; }
    const ev = t.closest('[data-sk-every]'); if (ev) { store('sk-upd-every', ev.dataset.skEvery); draw(); return; }
    const ins = t.closest('[data-sk-install]'); if (ins) { store('sk-upd-install', ins.dataset.skInstall); draw(); return; }
    const sk2 = t.closest('[data-sk-skip]'); if (sk2) { st.skipped.add(sk2.dataset.skSkip); store('sk-skipped', JSON.stringify([...st.skipped])); toast('Skipped this release.', 4000, { label: 'Undo', run: () => { st.skipped.delete(sk2.dataset.skSkip); store('sk-skipped', JSON.stringify([...st.skipped])); draw(); } }); draw(); return; }
    const pn = t.closest('[data-sk-pin]'); if (pn) { const p = packOf(pn.dataset.skPin) || (st.data && (st.data.packs || []).find(x => String(x.id).toLowerCase() === String(pn.dataset.skPin).toLowerCase())); return pin(p ? p.id : pn.dataset.skPin, true); }
    const a = t.closest('[data-sk]'); if (a) {
      const k = a.dataset.sk;
      if (k === 'add') return addMenu(a);
      if (k === 'reload') return load();
      if (k === 'unscope') { st.cwd = null; draw(); return load(); }
      if (k === 'clear') { st.q = ''; st.chip = 'all'; return drawBody(false); }
      if (k === 'close') return closeDrawer();
      if (k === 'rclose') { st.kitQueue = []; return $('skReview').close(); }
      if (k === 'add-go') return addPicked();
      if (k === 'unsearch') { st.results = null; st.searchQ = ''; return drawBody(false); }
      if (k === 'check') return checkUpdates();
      if (k === 'fix') return healthMenu(a);
      if (k === 'empty') return appConfirm('Empty the trash?\n\nThe skills in it are deleted for good.', { ok: 'Empty trash', danger: true }).then(yes => yes && api('/api/skills/trash/empty', {}).then(load));
    }
    const row = t.closest('.sk-row[data-row]'); if (row && !t.closest('button, input, select, a')) return openDrawer(row.dataset.row);
  }));
  function refreshReviewFoot() {
    const dlg = $('skReview'); if (!dlg || !st.review) return; const r = st.review, b = dlg.querySelector('[data-sk="add-go"]'), sm = dlg.querySelector('.sk-rv-ft small b');
    if (b) { b.disabled = !r.picked.size || !r.who.size; if (!r.update) b.textContent = `Add ${r.picked.size} skill${r.picked.size === 1 ? '' : 's'}`; }
    if (sm) sm.textContent = String((r.skills || []).filter(s => r.picked.has(s.name)).reduce((n, s) => n + perChat(s), 0));
  }
  document.addEventListener('input', e => {
    if (e.target.id === 'skQ') { st.q = e.target.value; const tb = document.querySelector('.sk-table'); if (tb) { tb.innerHTML = tableHead(st.data) + groupsHtml(st.data); } }
  });
  document.addEventListener('change', e => { if (e.target.id === 'skGroup') { st.group = e.target.value; store('sk-group', st.group); drawBody(false); } });
  document.addEventListener('keydown', e => {
    if (e.target.id === 'skFind' && e.key === 'Enter' && e.target.value.trim()) { e.preventDefault(); return search(e.target.value.trim()); }
    // Something on top (a menu, a dialog, a chat) has the keys to itself: Escape closes that first, not the drawer.
    const onTop = () => {
      const m = $('menu'), pal = $('palette'), ap = $('acctPop'), tr = $('tour'), lt = $('cLight');
      return (m && !m.hidden) || (pal && !pal.hidden) || (ap && !ap.hidden) || (tr && !tr.hidden) || (lt && !lt.hidden)
        || !!document.querySelector('dialog[open]') || document.body.classList.contains('chat-open') || document.body.classList.contains('nav-open');
    };
    if (st.drawer && e.key === 'Escape' && !onTop()) { closeDrawer(); e.stopPropagation(); return; }
    if (S.view !== 'skills' || onTop() || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/' && st.tab === 'installed') { e.preventDefault(); $('skQ')?.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const rows = [...document.querySelectorAll('.sk-group:not(.folded) .sk-row[data-row]')]; if (!rows.length) return;
      const at = rows.indexOf(document.activeElement.closest('.sk-row')); e.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))] || rows[0];
      next.focus(); next.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' && document.activeElement.matches('.sk-row[data-row]')) { e.preventDefault(); openDrawer(document.activeElement.dataset.row); }
  }, true);
  document.addEventListener('mousedown', e => { if (st.drawer && !e.target.closest('#skDrawer, #menu, .menu, #skReview, .toast, [data-row], [data-sk-menu]')) closeDrawer(); });

  // Called whenever the app redraws the current page, which a chat's state changing elsewhere does every few seconds:
  // the page is drawn when you arrive and kept after that (redrawing it each time reset the list under you and read it
  // again), and the list is read again only when it's more than half a minute old, then patched in place.
  function render() {
    const shown = !!document.querySelector('#page > .sk');
    if (!shown) draw();
    if (!st.loading && (!st.data || Date.now() - (st.loadedAt || 0) > 30000)) load({ soft: shown });
  }
  // The server refreshed what it keeps for Discover (newer lists from GitHub and skills.sh): read it again.
  function changed(d = {}) { if (d.discover && st.discover) loadDiscover({ quiet: true }); }
  // For a chat's / menu: a dot for each assistant that has this skill on. The list is read once, the first time it's
  // asked for; until then there are no dots (the next time the menu opens, they're there).
  function whoDots(name) {
    if (!st.data) { if (!st.loading) load(); return ''; }
    const s = skillsOf().find(x => x.name === name); if (!s) return '';
    const on = WHO.filter(w => s.per[w] === 'on' && s.mode !== 'off');
    return on.length ? `<span class="cs-who" title="On for ${on.map(w => NAME[w]).join(', ')}">${on.map(w => `<i style="--c:var(--${w})"></i>`).join('')}</span>` : '';
  }
  // A chat's / menu: "Manage skills" opens this page (on mousedown, so the menu doesn't close first).
  document.addEventListener('mousedown', e => {
    if (!e.target.closest('[data-cs-skills]')) return;
    e.preventDefault(); e.stopPropagation();
    if (typeof closeSlash === 'function') closeSlash();
    st.cwd = fromHere(); go('skills');
  }, true);
  // A reply's "Used <skill>" chip opens that skill's details, over whatever page you're on.
  document.addEventListener('click', e => {
    const chip = e.target.closest('.sk-usedchip'); if (!chip) return;
    e.preventDefault(); e.stopPropagation();
    (st.data ? Promise.resolve() : load()).then(() => openDrawer(chip.dataset.skill));
  }, true);
  return { render, load, changed, whoDots, open: () => { st.cwd = fromHere(); go('skills'); }, add: anchor => { go('skills'); setTimeout(() => addMenu(anchor || document.querySelector('[data-sk="add"]') || document.body), 60); }, find: q => { go('skills'); setTimeout(() => (q ? search(q) : (st.tab = 'discover', loadDiscover(), draw(), $('skFind')?.focus())), 60); }, checkUpdates: () => { go('skills'); st.tab = 'updates'; setTimeout(checkUpdates, 60); }, openDrawer, review: openReview };
})();
