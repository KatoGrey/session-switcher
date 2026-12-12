'use strict';
/* Clicks, the account dropdown, live updates, confirmations, right-click and the keyboard shortcuts sheet. */

/* ---------- clicks ---------- */
$('nav').addEventListener('click', wrap(async e => {
  const seal = e.target.closest('#seal'); if (seal) return seal.getAttribute('aria-expanded') === 'true' ? closeMenu() : sealMenu(seal);
  if (e.target.closest('[data-newchat]')) { setNavOpen(false); return openNewChat(); }
  const np = e.target.closest('[data-navprov]'); if (np) { S.navProv = np.dataset.navprov; store('navProv', S.navProv); return renderNav(); }
  const no = e.target.closest('[data-navopen]'); if (no) { setNavOpen(false); const x = findActivity(no.dataset.navopen); return x ? openActivity(x) : undefined; }
  const f = e.target.closest('[data-fold]');
  if (f) { const id = f.dataset.fold; if (S.navFold.has(id)) S.navFold.delete(id); else S.navFold.add(id); store('navFold', JSON.stringify([...S.navFold])); return renderNav(); }
  const nc = e.target.closest('[data-navchat]'); if (nc) { setNavOpen(false); return openChatFromNav(nc.dataset.navchat); }
  if (e.target.closest('[data-cmdr]')) return openCommander();
  if (e.target.closest('[data-gact="new"]')) return newGroup();
  const ng = e.target.closest('[data-group]'); if (ng) { const g = S.org.groups.find(x => x.id === ng.dataset.group); if (g) return orgDo({ action: 'collapse', id: g.id, collapsed: !g.collapsed }); return undefined; }
  const b = e.target.closest('[data-view]'); if (!b) return;
  if (b.dataset.view === 'palette') { setNavOpen(false); return openPalette(); }
  if (b.dataset.view === 'newproject') { setNavOpen(false); return openNewProject(); }
  go(b.dataset.view, b.dataset.cwd, b.dataset.prov);
}));
// The sidebar with the keyboard: Up and Down move through it, Home and End to its ends.
$('nav').addEventListener('keydown', e => {
  if (e.target.id === 'navQ' && e.key === 'Escape' && S.navQ) { e.stopPropagation(); S.navQ = ''; e.target.value = ''; renderNav(); return; }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || (e.target.id === 'navQ' && !['ArrowDown', 'ArrowUp'].includes(e.key))) return;
  const all = [...$('nav').querySelectorAll('button:not([disabled]), input')].filter(x => x.offsetParent);
  const i = all.indexOf(document.activeElement);
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : i + (e.key === 'ArrowDown' ? 1 : -1);
  if (all[to]) { e.preventDefault(); all[to].focus(); }
});
$('nav').addEventListener('input', e => { if (e.target.id === 'navQ') { S.navQ = e.target.value; renderNav(); } });
$('newChat').addEventListener('click', () => openNewChat());
$('skipLink').addEventListener('click', e => { e.preventDefault(); const c = window.ChatUI && ChatUI.isOpen() ? Shell.intoChat() : $('page'); if (c) c.focus(); });
$('brand').addEventListener('click', () => go('hub'));
$('pulse').addEventListener('click', () => hubTo(awaiting().length ? 'secAwait' : 'secWork'));
$('usechip').addEventListener('click', e => { e.stopPropagation(); return $('acctPop').hidden ? openAcctPop() : closeAcctPop(); });

/* ---------- the account dropdown (top bar) ---------- */
function acctBars(id) {
  const u = usageOf(id), d = u && u.data && u.data.available ? u.data : null;
  if (!d) return `<span class="ap-none">${u && u.error ? 'Usage unavailable' : u && u.checking ? 'Checking…' : 'No usage yet'}</span>`;
  // The numbers roll and the bars move when usage changes (ui/numbers.js).
  const bar = (label, w, k) => { if (!w) return ''; const l = leftOf(w); return `<span class="ap-bar ${hot(l) ? 'hot' : ''}" title="${esc(label)}: ${l}% left${w.resetsAt ? `, resets ${esc(when(w.resetsAt))}` : ''}"><small>${label}</small><i><b${Roll.attrs('width', `${id}:${k}:left`, l)} style="width:${l}%"></b></i><em>${Roll.num(`${id}:${k}`, l)}%</em></span>`; };
  return bar('5h', d.fiveHour, '5h') + bar('Week', d.week, 'wk');
}
function openAcctPop() {
  const pop = $('acctPop');
  const inChat = !!(window.ChatUI && ChatUI.isOpen());
  const chatAcct = inChat && ChatUI.accountId ? ChatUI.accountId() : null;
  const row = a => {
    const on = a.id === S.acct;
    const runs = chatAcct === a.id;
    const status = !a.signedIn ? 'Not signed in' : a.lock && !a.lock.ok ? 'Locked to another plan' : `${a.email || 'Signed in'}${a.plan ? ` · ${a.plan}` : ''}`;
    return `<button type="button" class="ap-row ${on ? 'on' : ''}" data-ap="${esc(a.id)}" style="--ring:${ringById(a.id)}" ${a.signedIn ? '' : 'aria-disabled="true"'}>
      <span class="ap-dial">${miniDial(a.id, 34)}</span>
      <span class="ap-t"><b>${esc(a.name)}${runs ? ' <span class="tag">this chat</span>' : ''}${on ? ' <span class="tag gold">new chats</span>' : ''}</b><small>${esc(status)}</small><span class="ap-bars">${acctBars(a.id)}</span></span></button>`;
  };
  const many = codexAccts().length > 1;
  const cxRow = x => `<button type="button" class="ap-row codex ${many && x.id === S.codex.id ? 'on' : ''}" data-ap="${esc(x.id)}" style="--ring:${codexRing(x.id)}">
      <span class="ap-dial">${miniDial(x.id, 34)}</span>
      <span class="ap-t"><b>${esc(x.name || 'Codex')}${chatAcct === x.id ? ' <span class="tag codex">this chat</span>' : ''}${many && x.id === S.codex.id ? ' <span class="tag gold">new Codex chats</span>' : ''}</b><small>${esc(x.signedIn ? `${x.email || 'Signed in'}${x.plan ? ` · ${x.plan}` : ''}` : x.kind === 'ollama' ? 'Ollama app not running' : 'Not signed in')}</small><span class="ap-bars">${x.signedIn && x.kind !== 'ollama' ? acctBars(x.id) : ''}</span></span></button>`;
  const cx = S.codex && S.codex.enabled ? `<p class="ap-h">${many ? 'Codex: new Codex chats open as' : 'Codex'}</p>${codexAccts().map(cxRow).join('')}` : '';
  // Gemini: one Google account (Antigravity's sign-in), and any model that ran out of quota.
  const gL = geminiLimits();
  const cu = S.cursor?.enabled ? (S.cursor.accounts || []).map(a => `<button type="button" class="ap-row cursor" data-ap="${esc(a.id)}"><span class="ap-t"><b>${esc(a.name)}</b><small>${esc(a.email || (a.signedIn ? 'Signed in' : 'Set up Cursor'))}</small></span></button>`).join('') : '';
  const gm = S.gemini && S.gemini.enabled ? `<p class="ap-h">Gemini</p><button type="button" class="ap-row gemini" data-ap="gemini" style="--ring:${GEMINI_RING}" title="${geminiReady() ? 'Check the Gemini sign-in again' : 'Finish setting up Gemini'}">
      <span class="ap-dial">${miniDial('gemini', 34)}</span>
      <span class="ap-t"><b>Gemini${chatAcct === 'gemini' ? ' <span class="tag">this chat</span>' : ''}</b><small>${esc(geminiStatus())}</small><span class="ap-bars">${!geminiReady() ? '' : (geminiUsage() || (S.gemini.usage && usageOf('gemini')) ? acctBars('gemini') : '') + (gL.length ? gL.map(l => `<span class="ap-none hot">${esc(geminiOut(l))}</span>`).join('') : geminiUsage() || (S.gemini.usage && usageOf('gemini')) ? '' : '<span class="ap-none">No model out of quota</span>')}</span></span></button>` : '';
  pop.innerHTML = `<p class="ap-h">${inChat && chatAcct ? 'Pick the account new chats open as. This chat keeps its own.' : 'New chats open as'}</p>
    <div class="ap-list">${S.accounts.map(row).join('')}</div>${cx}${gm}${cu}
    <div class="ap-act">
      <button type="button" class="btn sm" data-apx="add">Add an account</button>
      <button type="button" class="btn quiet sm" data-apx="usage">Check usage</button>
      <button type="button" class="btn quiet sm" data-apx="web">Open claude.ai</button>
      <button type="button" class="btn quiet sm" data-apx="hub">All accounts on the hub</button>
    </div>`;
  pop.hidden = false;
  placeAt(pop, $('usechip'));
  $('usechip').setAttribute('aria-expanded', 'true');
  pop.querySelector('.ap-row.on, .ap-row')?.focus();
}
function closeAcctPop() { if ($('acctPop').hidden) return; $('acctPop').hidden = true; $('usechip').setAttribute('aria-expanded', 'false'); }
$('acctPop').addEventListener('click', wrap(async e => {
  const r = e.target.closest('[data-ap]');
  if (r) {
    const id = r.dataset.ap;
    closeAcctPop();
    if (cursorAcct(id)) return openSetupAt('st-cursor');
    if (id === 'gemini') {
      if (!geminiReady()) return openSetupAt('st-gemini');
      const g = await api('/api/gemini/check', {}); S.gemini = g.gemini; renderBar();
      return toast(S.gemini.signedIn ? 'Gemini is signed in.' : 'Gemini isn’t signed in any more: Setup → Gemini → Sign in.', 3500);
    }
    if (codexAcct(id)) {
      const many = codexAccts().length > 1;
      await setCodexActive(id);
      if (!S.codex.signedIn) return S.codex.kind === 'ollama' ? hubTo('secAccounts') : codexSignIn();
      return many ? toast(`New Codex chats open as ${S.codex.name}.`, 2500) : hubTo('secAccounts');
    }
    const a = S.accounts.find(x => x.id === id);
    if (a && !a.signedIn) { S.acct = id; store('acct', id); renderAll(); return accountAction(a.expectEmail ? 'signin-direct' : 'signin', id); }
    return useAccount(id);
  }
  const x = e.target.closest('[data-apx]'); if (!x) return undefined;
  closeAcctPop();
  if (x.dataset.apx === 'add') return addAccount();
  if (x.dataset.apx === 'usage') { toast('Checking usage for every account…', 2500); return refreshUsage(); }
  if (x.dataset.apx === 'web') return openWeb(current().id);
  if (ChatUI.isOpen()) ChatUI.close();
  return hubTo('secAccounts');
}));
document.addEventListener('mousedown', e => { if (!$('acctPop').hidden && !(e.target.closest && e.target.closest('#acctPop, #usechip'))) closeAcctPop(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('acctPop').hidden && $('palette').hidden && !document.querySelector('dialog[open]')) { closeAcctPop(); $('usechip').focus(); e.stopPropagation(); }
}, true);
window.addEventListener('resize', closeAcctPop);
$('seek').addEventListener('click', () => openPalette());
$('setupBtn').addEventListener('click', openSetup);
$('navBack').addEventListener('click', () => setNavOpen(false, true));
$('navToggle').addEventListener('click', () => Shell.toggle());

const pageClicks = wrap(async e => {
  const t = e.target;
  // The hub's sections: folded, jumped to; the accounts' details; every project.
  const sf = t.closest('[data-secfold]'); if (sf) return toggleSec(sf.dataset.secfold);
  const jp = t.closest('[data-jump]'); if (jp) return jumpTo(jp.dataset.jump);
  const ao = t.closest('[data-acct-open]');
  if (ao) { const k = ao.dataset.acctOpen; if (S.acctOpen.has(k)) S.acctOpen.delete(k); else S.acctOpen.add(k); store('acctOpen', JSON.stringify([...S.acctOpen])); return renderLive(); }
  if (t.closest('[data-proj-all]')) { if (S.hubFold.has('projects-all')) { S.hubFold.delete('projects-all'); S.projQ = ''; } else S.hubFold.add('projects-all'); store('hubFold', JSON.stringify([...S.hubFold])); renderProjAll(); if (S.hubFold.has('projects-all')) $('projQ')?.focus(); else $('projAll').querySelector('[data-proj-all]')?.focus(); return undefined; }
  // Cards on the hub.
  const card = t.closest('.omen, .qchip');
  // A decision on a card (ui/decision.js): the request the card shows is the one answered.
  const dp = card && t.closest('[data-dec] [data-p]');
  if (dp) return Decision.press(dp, hubDecision(card));
  const ab = t.closest('[data-a]');
  if (card && ab && card.dataset.k && ab.tagName !== 'FORM') {
    const x = findActivity(card.dataset.k); if (!x) return;
    switch (ab.dataset.a) {
      case 'open': return openActivity(x);
      case 'seen': markSeen(x); return toast('Marked as read.', 1800);
      case 'resume': markSeen(x); return ChatUI.open({ sessionId: x.sessionId });
      default: return;
    }
  }
  if (t.closest('[data-cmdr]')) return openCommander();
  const gch = t.closest('[data-gchat]'); if (gch) return openChatFromNav(gch.dataset.gchat);
  const gm = t.closest('[data-gmore]'); if (gm) return gm.getAttribute('aria-expanded') === 'true' ? closeMenu() : showMenu(gm, groupItems(gm.dataset.gmore));
  if (t.closest('[data-gact="new"]')) return newGroup();
  const wd = t.closest('.w-art[data-world]'); if (wd) return openWorld(wd.dataset.world, wd);
  const ct = t.closest('[data-continue]'); if (ct) { const [cs] = sessionById(ct.dataset.continue); if (cs && isRunning(cs.id) && !liveOf(cs.id)) return ChatUI.watch({ sessionId: cs.id, source: 'terminal' }); return ChatUI.open({ sessionId: ct.dataset.continue }); }
  const dc = t.closest('[data-doc]');
  if (dc) {
    // The ones showing, in order, to step through. (Imperial and Rebel keep theirs as it was.)
    const list = sagaLook() ? null : [...document.querySelectorAll('#wpBody [data-doc]')].filter(x => x.getClientRects().length).map(x => x.dataset.doc);
    return Viewer.open({ path: dc.dataset.doc, cwd: S.folder, list });
  }
  const gi = t.closest('[data-img]'); if (gi) { const w = S.worlds[S.folder]; return Viewer.open({ path: gi.dataset.img, cwd: S.folder, list: w ? w.images.map(x => x.path) : null }); }
  const wp = t.closest('[data-wprov]'); if (wp) { S.prov = wp.dataset.wprov === 'all' ? null : wp.dataset.wprov; renderNav(); return renderFolder(); }
  const bn = t.closest('[data-banner]'); if (bn) { const w = await api('/api/project/banner', { cwd: S.folder, path: bn.dataset.banner === '-' ? null : bn.dataset.banner }); S.worlds[S.folder] = { ...w, at: Date.now() }; toast(bn.dataset.banner === '-' ? 'Banner reset to the automatic pick.' : 'Banner updated.', 2000); return renderFolder(); }
  const tb = t.closest('[data-wtab]'); if (tb) { S.worldTab = tb.dataset.wtab; S.chatFilter = ''; S.changeFilter = ''; S.changeBy = null; return renderWorldBody(); }
  const sp = t.closest('[data-prompt]'); if (sp) { const pr = S.prompts.find(x => x.id === sp.dataset.prompt); if (pr) return startWithPrompt(S.folder, pr); return; }
  const ch = t.closest('[data-chat]');
  if (ch) {
    if (S.drawerId) closeDrawer();
    const q = S.view === 'search' && S.q ? S.q : null;
    await ChatUI.open({ sessionId: ch.dataset.chat });
    if (q && ChatUI.isOpen()) ChatUI.find(q);
    return undefined;
  }
  const wt = t.closest('[data-watch]'); if (wt) { if (S.drawerId) closeDrawer(); return ChatUI.watch({ sessionId: wt.dataset.watch, source: 'terminal' }); }
  if (t.closest('[data-triage-open]')) { if (typeof Triage === 'object' && Triage.open) Triage.open(); return undefined; }
  if (t.closest('[data-mission-open]')) { if (typeof Mission === 'object' && Mission.open) Mission.open(); return undefined; }
  const o = t.closest('[data-open]'); if (o) return resume(o.dataset.open, 'resume');
  const m = t.closest('[data-more]'); if (m) return m.getAttribute('aria-expanded') === 'true' ? closeMenu() : chatMenu(m, m.dataset.more);
  const pv = t.closest('[data-preview]'); if (pv) return openDrawer(pv.dataset.preview);
  if (t.closest('[data-dclose]')) return closeDrawer();
  const hero = t.closest('[data-hero]');
  if (hero) {
    if (hero.dataset.hero === 'first') return openActivity(awaiting()[0]);
    if (hero.dataset.hero === 'switch') return useAccount(hero.dataset.acct);
    if (hero.dataset.hero === 'latest') return ChatUI.open({ sessionId: hero.dataset.sid });
  }
  const v = t.closest('[data-view]'); if (v) return go(v.dataset.view, v.dataset.cwd, v.dataset.prov);
  const rf = t.closest('[data-recent]'); if (rf) { S.recentProv = rf.dataset.recent; store('recentProv', S.recentProv); return renderRecent(); }
  const b = t.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act;
  if (act === 'acct-more') return b.getAttribute('aria-expanded') === 'true' ? closeMenu() : accountMenu(b, b.dataset.acct);
  if (act === 'add') return addAccount();
  if (act === 'usage-all') return refreshUsage();
  if (b.dataset.acct || ['signin', 'signin-direct', 'lock', 'unlock'].includes(act)) return accountAction(act, b.dataset.acct);
  const a = current();
  if (act === 'new') return reportLaunch(await api('/api/new', { account: a.id, cwd: S.folder }), `Starting a new chat as ${a.name}`);
  if (act === 'newchat') return ChatUI.open({ cwd: S.folder, mode: 'new' });
  if (act === 'newcodex') return ChatUI.open({ cwd: S.folder, mode: 'new', provider: 'codex' });
  if (act === 'newgemini') return ChatUI.open({ cwd: S.folder, mode: 'new', provider: 'gemini' });
  if (act === 'newcodex-term') return reportLaunch(await api('/api/new', { provider: 'codex', cwd: S.folder }), 'Starting a new Codex chat');
  if (b.dataset.acct && act.startsWith('codex-')) await setCodexActive(b.dataset.acct);
  if (act === 'codex-signin') return codexSignIn();
  if (act === 'codex-check') { const r = await api('/api/codex/check', {}); S.codex = r.codex; S.usage = r.usage || S.usage; renderAll(); return toast(S.codex.signedIn ? `${S.codex.name} is ready.` : (S.codex.error || 'Still not ready.'), 4000); }
  if (act === 'codex-install') return codexInstall();
  if (act === 'codex-more') return b.getAttribute('aria-expanded') === 'true' ? closeMenu() : codexMenu(b);
  if (act === 'codex-new') return b.getAttribute('aria-expanded') === 'true' ? closeMenu() : codexNewMenu(b);
  if (act === 'world-new') return b.getAttribute('aria-expanded') === 'true' ? closeMenu() : worldNewMenu(b, b.dataset.cwd);
  if (act === 'world-prompt') return b.getAttribute('aria-expanded') === 'true' ? closeMenu() : promptMenu(b, S.folder);
  if (act === 'project-new') return openNewProject();
  if (act === 'cursor-setup') return openSetupAt('st-cursor');
  if (act === 'gemini-setup') return openSetupAt('st-gemini');
  if (act === 'gemini-usage') { await refreshUsage('gemini'); renderBar(); const u = usageOf('gemini'); return u && u.error ? toast(`Gemini usage: ${u.error}`, 5000) : undefined; }
  if (act === 'gemini-check') { const g = await api('/api/gemini/check', {}); S.gemini = g.gemini; renderBar(); renderLive(); return toast(S.gemini.signedIn ? 'Gemini is signed in.' : 'Gemini isn’t signed in any more: Setup → Gemini → Sign in.', 3500); }
  if (act === 'world-more') return b.getAttribute('aria-expanded') === 'true' ? closeMenu() : worldMenu(b);
  if (act === 'reopen' || act === 'reopen-no') return reopenChats(act === 'reopen');
  if (/^task-(new|start|remove|open|pause|resume|edit|retry)$/.test(act)) return taskAction(act, b);
  if (act === 'prs') return openPrs();
  if (act === 'pr-open') return openPrs({ show: { repo: b.dataset.repo, n: Number(b.dataset.n) } });
  if (/^race-(new|open|diff|keep|both|discard|judge|files)$|^split-new$/.test(act)) return raceAction(act, b);
  if (act === 'reveal') { const r = await api('/api/reveal', { cwd: S.folder }); if (r.dryRun) toast(`Would run: ${r.script}`); return; }
  if (act === 'browse') return Viewer.open({ path: S.folder, cwd: S.folder });
  if (act === 'pin') { S.pins.has(S.folder) ? S.pins.delete(S.folder) : S.pins.add(S.folder); savePins(); renderNav(); renderPage(); }
});
$('page').addEventListener('click', pageClicks);
$('drawer').addEventListener('click', pageClicks);
// Around a decision on a hub card: it says what happened, and when the request was answered somewhere else
// meanwhile (the chat, the phone), the hub catches up.
function hubDecision(card) {
  const x = card && findActivity(card.dataset.k), who = (x && x.title) || 'The chat';
  return {
    done: (decision, how) => toast(how === 'answer' ? `Answered. ${who} carries on.` : how === 'skip' ? `Skipped. ${who} carries on.` : decision === 'deny' ? `Denied. ${who} will try something else.` : `Allowed. ${who} carries on.`, 2500),
    stale: () => loadActivity().then(() => { renderLive(); renderNav(); }).catch(() => {}),
  };
}

// Quick replies from the hub: type on the card, Enter sends, without opening the chat.
async function sendQuick(form) {
  const card = form.closest('.omen'); const x = card && findActivity(card.dataset.k);
  const ta = form.querySelector('textarea'); const text = ta.value.trim();
  if (!x || !text) return;
  form.querySelectorAll('button, textarea').forEach(el => { el.disabled = true; });
  try {
    await api('/api/chat/send', { key: x.key, text });
    ta.value = ''; markSeen(x);
    toast(`Sent to ${x.title || 'the chat'}.`, 2200);
  } finally { form.querySelectorAll('button, textarea').forEach(el => { el.disabled = false; }); }
}
$('page').addEventListener('submit', e => { const f = e.target.closest('form.qr'); if (!f) return; e.preventDefault(); wrap(sendQuick)(f); });
$('page').addEventListener('keydown', e => {
  // A decision's note (ui/decision.js): Enter sends the denial, Esc goes back to the choices.
  if (e.target.matches('[data-dec] .dec-why')) { Decision.key(e, hubDecision(e.target.closest('.omen'))); return; }
  if (e.target.matches('form.qr textarea')) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); wrap(sendQuick)(e.target.closest('form')); }
    return;
  }
  if (e.target.matches('.wt') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
    const tabs = [...document.querySelectorAll('.wtabs .wt')], i = tabs.indexOf(e.target);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault(); S.worldTab = tabs[j].dataset.wtab; renderWorldBody(); tabs[j].focus(); return;
  }
  if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  const row = document.activeElement.closest('.row'); if (!row) return;
  const btns = [...$('page').querySelectorAll('.r-title')];
  const i = btns.indexOf(row.querySelector('.r-title'));
  btns[Math.max(0, Math.min(btns.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus(); e.preventDefault();
});
$('page').addEventListener('input', e => { if (e.target.id === 'chatFilter') { S.chatFilter = e.target.value; return renderWorldBody(); } if (e.target.id === 'pcFilter') { S.changeFilter = e.target.value; return renderProjectChanges(); } if (e.target.id === 'projQ') { S.projQ = e.target.value; return renderProjAll(); } if (e.target.id === 'docFilter') { S.docFilter = e.target.value; return filterDocs(); } if (e.target.matches('form.qr textarea')) { e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`; } });

document.addEventListener('keydown', e => {
  if (e.defaultPrevented) return;
  const typing = e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable]');
  if (document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); return $('palette').hidden ? openPalette() : closePalette(); }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' && !SOLO) {
    e.preventDefault();
    if (!$('palette').hidden) closePalette();
    if (typeof Triage === 'object' && Triage.open) Triage.open();
    return undefined;
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'g' && !SOLO) {
    e.preventDefault();
    if (!$('palette').hidden) closePalette();
    if (typeof Mission === 'object' && Mission.open) Mission.open();
    return undefined;
  }
  if (!SOLO && !window.REMOTE && !e.altKey && !e.shiftKey && window.TermUI && window.ChatUI && ChatUI.isOpen()
    && (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') || (e.ctrlKey && !e.metaKey && e.code === 'Backquote' && S.platform !== 'darwin'))) {
    e.preventDefault();
    if (!$('palette').hidden) closePalette();
    TermUI.toggle();
    return undefined;
  }
  if (!$('palette').hidden) return;
  const overlay = !$('menu').hidden || !$('acctPop').hidden || ($('tour') && !$('tour').hidden) || ($('cLight') && !$('cLight').hidden);
  if (e.key === '/' && !typing && !overlay && !document.body.classList.contains('chat-open')) { e.preventDefault(); return openPalette(); }
  // N: a new chat, in any project. Alt+1 to 9: the open chats, in the order they're listed.
  if (e.key.toLowerCase() === 'n' && !typing && !overlay && !document.body.classList.contains('chat-open') && !e.ctrlKey && !e.metaKey && !e.altKey && !SOLO) { e.preventDefault(); return openNewChat(); }
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'Digit0' && !SOLO && !PANE && !e.isComposing) {
    if (document.querySelector('#menu:not([hidden]), #acctPop:not([hidden]), #tour:not([hidden]), #cLight:not([hidden])')) return;
    e.preventDefault();
    if (!e.repeat) return ChatVisits.back();
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code) && !SOLO) {
    const x = navLists().active.filter(y => !isCommander(y.sessionId))[Number(e.code.slice(5)) - 1];
    if (x) { e.preventDefault(); return openActivity(x); }
  }
  if (e.key === 'Escape') {
    if (document.body.classList.contains('nav-open')) { setNavOpen(false, true); return; }
    if (!$('drawer').hidden && $('menu').hidden) { const id = S.drawerId; closeDrawer(); document.querySelector(`[data-preview="${CSS.escape(id || '')}"]`)?.focus(); }
  }
});

/* ---------- live updates ---------- */
let es = null, sessTimer = null;
// Pages behind the chat window, a dialog or a menu wait until they're visible again.
const idle = () => !document.hidden && !document.body.classList.contains('chat-open') && !document.querySelector('dialog[open]') && $('menu').hidden;
// While the window is hidden (minimized, in the tray, another tab), what's at work and what waits
// still reach the title and the tray at once; the hub and the side list are drawn once it's back,
// instead of on every update meanwhile.
let liveDirty = false, sessDirty = false, sessCatchUp = null;
// Out of sight: a hidden page, or the desktop app's window in the tray or minimized (Electron says a page there is
// visible, so document.hidden never does: ui/motion.js outOfSight). It draws and reads the chat list when it's back, not
// every few seconds meanwhile (the title and the tray's count still keep up).
const liveUnseen = () => document.hidden || (typeof outOfSight !== 'undefined' && outOfSight);
function renderLiveSoon() {
  if (liveUnseen()) { liveDirty = true; updateTitle(); return; }
  renderLive(); renderNav();
}
function liveCatchUp() {
  if (liveUnseen()) return;
  if (liveDirty) { liveDirty = false; renderLive(); renderNav(); }
  if (sessDirty && sessCatchUp) { sessDirty = false; sessCatchUp(); }
}
document.addEventListener('visibilitychange', liveCatchUp);
function connectLive() {
  try { es = new EventSource(`/api/events?token=${TOKEN}&stream=${Live.id}`); } catch { return; }
  liveAttach(es);
  es.addEventListener('chat-focus', e => {
    let view; try { view = JSON.parse(e.data); } catch { return; }
    refreshChatFocus(view);
  });
  const sessionsSoon = () => {
    if (liveUnseen()) { sessDirty = true; return; }
    clearTimeout(sessTimer);
    sessTimer = setTimeout(wrap(async () => {
      // (A read that fails is tried again when the window is next back in sight.)
      try { await loadSessions(); } catch (err) { sessDirty = true; throw err; }
      renderNav();
      if (window.ChatUI && ChatUI.sessionsChanged) ChatUI.sessionsChanged();
      if (aideOn()) loadAide().then(aideRefresh).catch(() => {});   // a chat there may have just been named
      if (S.view === 'search') return ChatSearch.render();
      // (Behind an open chat, the hub's lists are drawn as it closes: ui/motion.js hubCatchUp.)
      if (S.view === 'hub' && hubCovered() && $('awaitList')) HubBehind.lists = HubBehind.live = true;
      else if (S.view === 'hub') { if ($('awaitList') || !S.projects.length) renderHubLists(); else renderHub(); renderLive(); } else renderPage();
      if (S.drawerId) openDrawer(S.drawerId, true);
    }), 300);
  };
  sessCatchUp = sessionsSoon;
  let opened = 0;
  es.onopen = () => {
    S.connected = true; renderLivePill();
    loadActivity().then(watchActivity).catch(() => {}).finally(renderLiveSoon);
    loadUsage().then(renderLiveSoon).catch(() => {});
    // Back after a drop (a network change, the PC waking): a change to the list meanwhile wasn't told, so it's read again.
    if (opened++) sessionsSoon();
  };
  es.onerror = () => { S.connected = false; renderLivePill(); setTimeout(() => api('/api/state').catch(() => {}), 4000); };
  es.addEventListener('sessions', sessionsSoon);
  es.addEventListener('accounts', wrap(async () => { await loadState(); renderNav(); renderBar(); if (S.view === 'hub') renderLive(); else renderPage(); codexLoginProgress(); cursorMcpProgress(); if (window.ChatUI && ChatUI.refreshCrew) ChatUI.refreshCrew(); }));
  es.addEventListener('running', e => { try { S.running = JSON.parse(e.data); } catch { /* keep */ } if (S.view !== 'hub' && S.view !== 'search' && idle()) renderPage(); renderNav(); });
  es.addEventListener('live', e => { try { S.live = JSON.parse(e.data); } catch { /* keep */ } if (S.view !== 'hub' && S.view !== 'search' && idle()) renderPage(); });
  es.addEventListener('races', () => { loadRaces().catch(() => {}); });
  es.addEventListener('run', e => { try { runChanged(JSON.parse(e.data).cwd); } catch { /* ignore */ } });
  es.addEventListener('themes', () => { if (window.ThemeStudio) ThemeStudio.refresh().catch(() => {}); });
  es.addEventListener('project-art', e => { try { const { cwd } = JSON.parse(e.data); if (window.ProjectArt) ProjectArt.refresh(cwd).catch(() => {}); } catch { /* invalid event */ } });
  es.addEventListener('tasks', e => { try { receiveQueue(JSON.parse(e.data)); } catch { /* malformed update */ } });
  es.addEventListener('activity', e => { try { applyActivity(JSON.parse(e.data).list); } catch { return; } watchActivity(); renderLiveSoon(); if (typeof restCheck === 'function' && document.documentElement.classList.contains('at-rest')) restCheck(); });
  es.addEventListener('routines', () => { if (window.Routines) Routines.changed(); });
  es.addEventListener('skills', e => { let d = {}; try { d = JSON.parse(e.data); } catch { return; } if (typeof Skills !== 'undefined' && Skills.changed) Skills.changed(d); });
  es.addEventListener('organize', e => { try { S.org = orgShape(JSON.parse(e.data)); } catch { return; } renderNav(); renderLive(); if (window.ChatUI && ChatUI.refreshCrumb) ChatUI.refreshCrumb(); });
  es.addEventListener('restart', e => { try { S.restart = JSON.parse(e.data) || {}; } catch { return; } if (S.restart.restarting) restarting(S.pid); else { renderRestartBar(); if (S.restart.error) toast(S.restart.error, 9000); } });
  es.addEventListener('update', e => { try { S.update = !!JSON.parse(e.data).ready; } catch { return; } renderBar(); });
  es.addEventListener('aide', wrap(async () => { await loadAide(); aideRefresh(); }));
  es.addEventListener('voice', e => { try { voiceSseEvent(JSON.parse(e.data)); } catch { /* invalid event */ } });
  // Your home PC (ui/homepc.js): paired, forgotten, or the window moved between the PC and this laptop.
  es.addEventListener('homepc', () => { if (typeof homeBanner === 'function') homeBanner(); });
  es.addEventListener('mcp', e => { try { mcpFlowsChanged(JSON.parse(e.data).flows); } catch { /* invalid event */ } });
  es.addEventListener('pr-events', e => { let d = {}; try { d = JSON.parse(e.data); } catch { return; } prEventsArrived(d.events); if (typeof Work !== 'undefined') Work.changed();
    if (window.ChatUI && ChatUI.isOpen() && C.related?.pr && d.events?.some(p => p.repo.toLowerCase() === C.related.pr.repo.toLowerCase() && p.number === C.related.pr.number)) loadRelated(); });
  es.addEventListener('prs', e => {
    let d = {}; try { d = JSON.parse(e.data); } catch { return; }
    prsChanged(d).catch(() => {});
    if (d.accountChanged || d.signIn?.state === 'done') {
      if (typeof Work !== 'undefined') Work.changed(true);
      if (window.ChatUI && ChatUI.isOpen()) loadRelated();
    }
  });
  es.addEventListener('pr-updated', e => {
    let d = {}; try { d = JSON.parse(e.data); } catch { return; }
    if (typeof Work !== 'undefined') Work.changed();
    prsUpdated(d).catch(() => {});
    if (window.ChatUI && ChatUI.isOpen() && C.related?.pr && d.repo?.toLowerCase() === C.related.pr.repo.toLowerCase() && d.n === C.related.pr.number) loadRelated();
  });
  es.addEventListener('pr-record', e => { try { Work.recordChanged(JSON.parse(e.data)).catch(() => {}); } catch { /* invalid event */ } if (window.ChatUI && ChatUI.isOpen()) loadRelated(); });
  es.addEventListener('usage', e => { try { S.usage = JSON.parse(e.data) || {}; } catch { return; } renderLive(); renderNav(); if (window.ChatUI && ChatUI.refreshUsage) ChatUI.refreshUsage(); });
}
setInterval(() => { if (idle() && S.view === 'hub' && !document.activeElement.closest('form.qr')) renderLive(true); else renderBar(); }, 60000);
window.addEventListener('focus', () => { watchActivity(); renderLive(); });

/* ---------- confirmations ---------- */
// Asks before something that's hard to undo. The first paragraph is the question; the rest explains.
// Enter does a dialog's main thing wherever the cursor is: in a name box, on a checkbox, or nowhere in
// particular (and Ctrl+Enter from a box where Enter starts a new line). Buttons and links keep their own
// Enter, so Enter on Cancel still cancels, and so does a box marked data-own-enter (Slack post's note writes it again).
// A dialog with more than one main button (Setup) is left be.
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.altKey || e.defaultPrevented) return;
  const t = e.target, d = t instanceof Element ? t.closest('dialog[open]') : null;
  if (!d || t.closest('button, a[href], summary, select, [contenteditable="true"], [role="menu"], input[type="range"], input[type="file"], [data-own-enter]')) return;
  if (t.matches('textarea') && !(e.ctrlKey || e.metaKey)) return;
  const scope = t.closest('form') || d;
  const go = [...scope.querySelectorAll('.btn.prime, .btn.danger-prime, [data-primary]')].filter(b => !b.disabled && b.offsetParent && b.closest('dialog') === d);
  if (go.length !== 1) return;
  e.preventDefault();
  go[0].click();
}, true);
// A Cancel that isn't a form button, so Enter in a form never lands on it.
document.addEventListener('click', e => { const b = e.target instanceof Element && e.target.closest('[data-close-dlg]'); if (b) b.closest('dialog').close('cancel'); });
// escape: what Esc answers (no, unless a question needs Esc to mean "neither").
function appConfirm(text, { ok = 'OK', cancel = 'Cancel', danger = false, escape = false } = {}) {
  let d = $('confirmDlg');
  if (!d) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="confirmDlg" class="confirm-dlg"><form method="dialog"><h3 id="cfQ"></h3><p id="cfX"></p><div class="d-row"><button class="btn" value="cancel" id="cfNo"></button><button class="btn prime" value="ok" id="cfYes"></button></div></form></dialog>`);
    d = $('confirmDlg');
    // Close before resolving so a follow-up question opens on a fresh dialog.
    const answer = (v, closeWith) => {
      const resolve = d._resolve;
      d._resolve = null;
      if (d.open && closeWith !== undefined) d.close(closeWith);
      if (resolve) resolve(v);
    };
    d.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const yes = e.submitter?.value === 'ok';
      answer(yes, yes ? 'ok' : 'cancel');
    });
    // Esc answers this question only, never the dialog underneath it.
    d.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); answer(d._escape, 'cancel'); } });
    d.addEventListener('cancel', e => { e.preventDefault(); answer(d._escape, 'cancel'); });
    d.addEventListener('close', () => { if (!d.open) answer(d.returnValue === 'ok'); });
  }
  const [q, ...rest] = String(text).split(/\n\n/);
  $('cfQ').textContent = q; $('cfX').textContent = rest.join('\n\n'); $('cfX').hidden = !rest.length;
  $('cfYes').textContent = ok; $('cfNo').textContent = cancel; d._escape = escape;
  $('cfYes').className = `btn ${danger ? 'danger-prime' : 'prime'}`;
  d.returnValue = '';
  if (d._resolve) d._resolve(false);
  return new Promise(resolve => {
    d._resolve = resolve;
    if (!d.open) d.showModal();
    // Enter answers yes, except where yes can't be taken back: those start on Cancel.
    $(danger ? 'cfNo' : 'cfYes').focus();
  });
}
window.appConfirm = appConfirm;
// A question with more than two answers. Each button is { v, label, kind }; the 'prime' one is what
// Enter does. Esc (or closing it) answers `escape`.
function appChoice(text, buttons, { escape = '' } = {}) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'confirm-dlg choice-dlg';
    d.innerHTML = `<form method="dialog"><h3></h3><p></p><div class="d-row">${buttons.map(b => `<button class="btn ${b.kind || ''}" value="${esc(b.v)}">${esc(b.label)}</button>`).join('')}</div></form>`;
    const [q, ...rest] = String(text).split(/\n\n/);
    d.querySelector('h3').textContent = q;
    const p = d.querySelector('p'); p.textContent = rest.join('\n\n'); p.hidden = !rest.length;
    let done = false;
    const answer = v => { if (done) return; done = true; resolve(v); if (d.open) d.close(); d.remove(); };
    d.querySelector('form').addEventListener('submit', e => { e.preventDefault(); answer(e.submitter ? e.submitter.value : escape); });
    d.addEventListener('cancel', e => { e.preventDefault(); answer(escape); });
    d.addEventListener('close', () => answer(escape));
    document.body.appendChild(d);
    d.showModal();
    (d.querySelector('.btn.prime') || d.querySelector('.btn')).focus();
  });
}

/* ---------- restart ----------
   A fresh copy of the app takes over: the window shows that it's restarting, reconnects by itself
   and reloads, and the chats that were open come back (the one you were in opens again). With chats
   still working, it can wait until their replies finish. */
const workingNow = () => Object.values(S.live || {}).filter(x => ['starting', 'busy', 'waiting'].includes(x.state) || (x.state === 'ready' && (x.background || []).length)).length;
// Chats whose reply is done but whose background work (a build, tests, a helper) still runs.
const behindNow = () => Object.values(S.live || {}).filter(x => x.state === 'ready' && (x.background || []).length).length;
async function restartApp() {
  const n = workingNow(), update = S.update ? ' A new version is ready.' : '';
  let when;
  if (n) {
    when = await appChoice(`Restart Session Switcher?${update}\n\n${n === 1 ? 'A chat is' : `${nword(n)} chats are`} still working${behindNow() ? ` (${behindNow() === n ? (n === 1 ? 'in the background' : 'all in the background') : `${nword(behindNow())} in the background`})` : ''}. Restarting now stops ${n === 1 ? 'it' : 'them'} (the conversation is kept, but work running in the background ends); waiting lets ${n === 1 ? 'it' : 'them'} finish first. Either way the chats come back where they were.`,
      [{ v: '', label: 'Cancel', kind: 'quiet' }, { v: 'now', label: 'Restart now' }, { v: 'idle', label: 'When they finish', kind: 'prime' }]);
  } else {
    when = (await appConfirm(`Restart Session Switcher?${update}\n\nThe window reconnects by itself, and the chats open in it come back where they were.`, { ok: 'Restart' })) ? 'now' : '';
  }
  if (!when) return;
  const r = await api('/api/restart', { when });
  if (r.restarting) restarting(S.pid);
  else { S.restart = r; renderRestartBar(); }
}
// Where you were, so the window can take you back after it reloads.
// Each window has its own return location; popped-out chats share localStorage with the hub.
function restartReturn(value) {
  try {
    if (value === undefined) return sessionStorage.getItem('restart-return');
    if (value === null) sessionStorage.removeItem('restart-return');
    else sessionStorage.setItem('restart-return', value);
  } catch { /* storage is unavailable */ }
  return null;
}
function noteReturn() {
  const chat = window.ChatUI && ChatUI.isOpen() ? (C.sessionId || (C.watch && C.watch.sessionId) || null) : null;
  restartReturn(JSON.stringify({ at: Date.now(), chat, view: S.view, folder: S.folder || null }));
}
// "Restarting…" until the new copy answers, then a reload (it has a new token and maybe new code).
function restarting(oldPid) {
  if ($('restarting')) return;
  // A queued restart may have waited hours while you moved to another chat. Capture this moment,
  // not the place you were when it was scheduled (or when a previous restart was cancelled).
  noteReturn();
  document.querySelectorAll('dialog[open]').forEach(d => { try { d.close(); } catch { /* fine */ } });
  document.body.insertAdjacentHTML('beforeend', `<div class="restarting" id="restarting" role="alert" aria-live="assertive"><div class="rs-card"><svg class="rs-sigil" width="64" height="64" aria-hidden="true"><use href="#sigil"/></svg><b>Restarting…</b><span id="rsLine">Your chats will be right back.</span></div></div>`);
  const t0 = Date.now();
  const poll = async () => {
    try {
      const v = await fetch('/api/version', { cache: 'no-store' }).then(res => res.json());
      if (v && v.pid && v.pid !== oldPid) { location.reload(); return; }
    } catch { /* between the two copies */ }
    if (Date.now() - t0 > 45000 && !$('rsReload')) {
      $('rsLine').innerHTML = 'It’s taking longer than usual. <button class="btn sm" id="rsReload">Reload</button>';
      $('rsReload').addEventListener('click', () => location.reload());
    }
    setTimeout(poll, 400);
  };
  setTimeout(poll, 500);
}
// Waiting for replies to finish: a bar that says so, with Restart now and Cancel.
function renderRestartBar() {
  const r = S.restart || {};
  let bar = $('restartBar');
  if (!r.pending || window.REMOTE) { if (bar) bar.remove(); return; }
  if (!bar) {
    document.body.insertAdjacentHTML('beforeend', '<div class="restart-bar" id="restartBar" role="status"><span class="rb-dot" aria-hidden="true"></span><span class="rb-t"></span><button class="btn sm" data-restart="now">Restart now</button><button class="btn quiet sm" data-restart="cancel">Cancel</button></div>');
    bar = $('restartBar');
    bar.addEventListener('click', wrap(async e => {
      const b = e.target.closest('[data-restart]'); if (!b) return;
      const res = await api('/api/restart', { when: b.dataset.restart });
      if (b.dataset.restart === 'cancel') restartReturn(null);
      if (res.restarting) restarting(S.pid); else { S.restart = res; renderRestartBar(); }
    }));
  }
  const n = r.waitingOn || 0;
  bar.querySelector('.rb-t').textContent = n ? `Restarting when replies finish · ${n === 1 ? 'one chat is' : `${nword(n, false)} chats are`} still working` : 'Restarting…';
}
// Back from a restart: the page you were on, and the chat you were in, open again.
function backFromRestart() {
  let r = null;
  try { r = JSON.parse(restartReturn() || 'null'); restartReturn(null); } catch { return; }
  if (!r || !(Date.now() - r.at < 180000)) return;
  if (r.view === 'folder' && r.folder && S.projects.some(p => p.cwd === r.folder)) go('folder', r.folder);
  else if (r.view === 'recent') go('recent');
  else if (r.view === 'headless') go('headless');
  if (r.chat) {
    const selection = openSeq;
    setTimeout(() => {
      if (selection === openSeq) ChatUI.open({ sessionId: r.chat }).catch(() => {});
    }, 600);
  }
  toast(r.chat ? 'Restarted. Your chats are back, and here’s where you were.' : 'Restarted. Your chats are back.', 3500);
}
$('updPill').addEventListener('click', wrap(restartApp));

async function quitApp() {
  if (!(await appConfirm('Quit Session Switcher?\n\nChats in terminals keep running; chats in its window stop. Start it again from its shortcut.', { ok: 'Quit', danger: true }))) return;
  await api('/api/quit', {}); document.body.innerHTML = '<p style="padding:40px;font-family:var(--f-body)">Session Switcher has quit. You can close this window.</p>';
}

/* ---------- right-click (and long-press on a phone) ---------- */
// Every chat, project, card and picture has its own menu; empty space gets the app's menu.
// Shift+right-click still opens the browser's own menu, and text boxes keep theirs.
function projectItems(cwd) {
  const p = S.projects.find(x => x.cwd === cwd); if (!p) return [];
  const a = current();
  return [
    { glyph: '❖', label: `Open ${p.name}`, run: () => go('folder', cwd) },
    { glyph: S.pins.has(cwd) ? '☆' : '★', label: S.pins.has(cwd) ? 'Unpin from the sidebar' : 'Pin to the sidebar', run: () => togglePin(cwd) },
    ...(p.sessions[0] && p.exists ? [{ glyph: '❝', label: 'Continue the latest chat', hint: p.sessions[0].title, run: () => ChatUI.open({ sessionId: p.sessions[0].id }) }] : []),
    '-',
    { glyph: '✦', label: 'New Claude chat', hint: `as ${a.name}`, disabled: !canLaunch(a) || !p.exists, why: a.lockMessage || 'Sign in first', run: () => ChatUI.open({ cwd, mode: 'new' }) },
    ...(S.codex && S.codex.enabled ? [{ glyph: '◆', label: 'New Codex chat', disabled: !codexReady() || !p.exists, why: 'Sign in to Codex first', run: () => ChatUI.open({ cwd, mode: 'new', provider: 'codex' }) }] : []),
    ...(S.prompts.length ? [{ glyph: '❡', label: 'Start with a prompt…', disabled: !p.exists, run: () => showMenu(Ctx.at, worldNewItems(cwd).filter(x => x !== '-' && /^Start with|Edit prompts/.test(x.label || ''))) }] : []),
    ...(S.cursor?.enabled ? [
      { glyph: '◆', label: 'New Cursor chat', disabled: !p.exists || !cursorReady(), run: () => ChatUI.open({ cwd, mode: 'new', provider: 'cursor' }) },
      ...(!window.REMOTE ? [{ glyph: '↗', label: 'Open project in Cursor editor', disabled: !p.exists, run: () => api('/api/cursor/editor', { cwd }) }] : []),
    ] : []),
    { glyph: '§', label: 'Rules and tools…', hint: 'CLAUDE.md · AGENTS.md · MCP', disabled: !p.exists, why: 'The folder is gone', run: () => openRules(cwd) },
    ...(p.exists && (p.sessions || []).some(s => s.branch) ? [{ glyph: '⇄', label: 'Pull requests…', hint: 'on GitHub, that involve you', run: () => openPrs({ folder: cwd }) }] : []),
    { glyph: '❖', label: 'Project crest…', hint: 'choose a picture or make one with Codex', disabled: !p.exists, run: () => ProjectArt.open(cwd) },
    { glyph: '▦', label: 'Review pictures', hint: 'keep or redo, folder by folder', disabled: !p.exists, why: 'The folder is gone', run: () => openBoard(cwd) },
    ...(() => { const open = S.activity.filter(x => x.source === 'app' && x.key && !x.parentKey && x.cwd && x.cwd.toLowerCase() === cwd.toLowerCase()); return open.length > 1 ? [{ glyph: '❝', label: 'Message its open chats…', hint: `${open.length} open`, run: () => openManyDialog({ keys: open.map(x => x.key), title: `Message ${p.name}` }) }] : []; })(),
    { glyph: '⏳', label: 'Queue a task here…', hint: 'starts when an account has room', disabled: !p.exists, why: 'The folder is gone', run: () => openTaskDialog(cwd) },
    ...((S.codex && S.codex.enabled) || (S.gemini && S.gemini.enabled) || S.cursor?.enabled ? [{ glyph: '⚑', label: 'Race…', hint: 'two of them, the same task; keep the better', disabled: !p.exists || !racePairs().length, why: !p.exists ? 'The folder is gone' : 'Set up Codex or Gemini first', run: () => openRaceDialog(cwd) },
      { glyph: '⑂', label: 'Split the work…', hint: 'each takes a part, keep both', disabled: !p.exists || !racePairs().length, why: !p.exists ? 'The folder is gone' : 'Set up Codex or Gemini first', run: () => openRaceDialog(cwd, 'split') }] : []),
    '-',
    { label: 'Open folder', hint: S.platform === 'darwin' ? 'in Finder' : 'in Explorer', disabled: !p.exists || window.REMOTE, why: window.REMOTE ? 'Only on the PC' : 'The folder is gone', run: async () => { const r = await api('/api/reveal', { cwd }); if (r.dryRun) toast(`Would run: ${r.script}`); } },
    { label: 'Browse files', disabled: !p.exists, run: () => Viewer.open({ path: cwd, cwd }) },
    { label: 'Copy folder path', run: () => copyText(cwd) },
    ...(p.added && !hasChats(p) ? ['-', { label: 'Remove from the list', hint: 'the folder itself stays', danger: true, run: async () => { await api('/api/project/forget', { cwd }); await loadSessions(); renderAll(); } }] : []),
  ];
}
function activityItems(x) {
  const st = statusOf(x);
  return [
    ...(!x.sessionId && x.key && x.key === cmdrSet().key ? commanderItems() : []),
    { glyph: '❝', label: x.source === 'app' ? 'Open the chat' : x.source === 'terminal' ? 'Watch it live' : 'Read it here', run: () => { markSeen(x); return openActivity(x); } },
    ...(st === 'reply' ? [{ glyph: '✓', label: 'Mark as read', run: () => { markSeen(x); renderLive(true); renderNav(); } }] : []),
    ...(x.sessionId && x.source === 'app' && sessionById(x.sessionId)[0] ? [doneItem(x.sessionId)] : []),
    { glyph: '✕', label: 'Close', hint: x.source === 'terminal' ? 'it keeps running in its terminal' : x.source === 'elsewhere' ? 'it stays in the other app' : x.phase === 'ended' ? '' : 'open it again any time', run: () => closeActivity(x) },
    ...(x.sessionId ? ['-', focusItem(x.sessionId)] : []),
    ...(x.sessionId && !x.parentKey ? [favItem(x.sessionId), ...orgItems(x.sessionId), ...chatItems(x.sessionId).filter(i => i === '-' || !/^(Return|Open in the chat window)/.test(i.label))] : []),
    ...(x.sessionId ? ['-', { label: 'Copy chat ID', run: () => copyText(x.sessionId) }] : []),
  ];
}
// Takes a chat off the lists. One this app runs is stopped (open it again and it picks up where it
// left off); one in a terminal or another app keeps running there. Closing the chat you're in moves
// you to the next one.
async function closeActivity(x) {
  const st = statusOf(x), app = x.source === 'app' && !!x.key && x.phase !== 'ended';
  // Busy (it, or its partner): say who, since closing stops both.
  const who = PROV_NAME[(x.partner && ownStatus(x) !== st ? x.partner : x).provider || 'claude'];
  if (app && (st === 'working' || NEEDS.has(st)) && !(await appConfirm(`Close this chat?\n\n${who} is in the middle of it; closing stops ${x.partner ? 'both of them' : 'it'} now. The conversation is kept, and you can open it again.`, { ok: 'Stop and close', danger: true }))) return;
  const next = window.ChatUI && !x.parentKey && ChatUI.isViewing(x) ? ChatUI.neighbor(x) : undefined;
  closeOff(x);
  if (next) openActivity(next); else if (next === null) ChatUI.close();
  if (app) await api('/api/chat/stop', { key: x.key });
  const sid = x.sessionId;
  if (app && sid) offerUndo('Closed. It stopped; Undo opens it again where it left off.', () => ChatUI.open({ sessionId: sid }));
  else if (!app) offerUndo('Closed. It’s off the list until it does something new.', () => { S.closed.delete(closedKey(x)); loadActivity().then(() => { renderLive(); renderNav(); if (ChatUI.renderRail) ChatUI.renderRail(); }).catch(() => {}); });
}
function appItems() {
  const light = Look.isLight();
  return [
    { glyph: '✦', label: 'Search everything', keys: 'Ctrl K', run: () => openPalette() },
    { glyph: '+', label: 'New chat', keys: 'N', run: () => openNewChat() },
    { glyph: '+', label: 'New project', run: () => openNewProject() },
    { glyph: '◉', label: 'The hub', run: () => go('hub') },
    { glyph: '✧', label: 'Recent chats', run: () => go('recent') },
    { glyph: '⟳', label: 'Routines', run: () => go('routines') },
    '-',
    { glyph: light ? '☾' : '☀', label: light ? 'Dark mode' : 'Light mode', run: () => Look.set({ mode: light ? 'dark' : 'light' }) },
    { glyph: '◐', label: 'Appearance…', run: () => openSetup('look') },
    { glyph: '⚙', label: 'Setup', run: () => openSetup() },
    { glyph: '?', label: 'Keyboard shortcuts', keys: '?', run: () => openShortcuts() },
    '-',
    { label: 'Reload the window', keys: 'F5', run: () => location.reload() },
    ...(window.REMOTE ? [] : [{ glyph: '↻', label: 'Restart Session Switcher', hint: S.update ? 'a new version is ready' : 'chats come back', run: restartApp }]),
  ];
}
function linkItems(a) {
  const url = a.href;
  return [
    { glyph: '↗', label: 'Open link', hint: a.host, run: () => window.open(url, '_blank', 'noopener') },
    ...(window.ChatUI && ChatUI.isOpen() && window.Split && Split.can() && SITE_RE.test(siteUrl(url)) ? [{ glyph: '◫', label: 'Open beside this chat', run: () => openSiteBeside(url) }] : []),
    { label: 'Copy link', run: () => copyText(url) },
  ];
}
const Ctx = { at: null };
function contextItems(t) {
  // The chat window knows its own pieces (replies, code, pictures, files, the crew).
  if (window.ChatUI && ChatUI.isOpen() && t.closest('#chat')) { const it = ChatUI.contextItems(t, Ctx.at); if (it) return it; }
  const pic = t.closest('.bd-t'); if (pic) return boardTileItems(pic.dataset.rel);
  const withFav = id => [focusItem(id), favItem(id), ...orgItems(id), '-', ...chatItems(id), ...hlItems(id), '-', { label: 'Copy chat ID', run: () => copyText(id) }];
  // A sidebar section's heading, or the Commander and Routines: where the section goes (ui/nav-order.js).
  const sec = t.closest('#nav .nav-sec > .nav-h, #nav .nav-sec > .nav-hrow, #nav .nav-sec > .nav-tools');
  if (sec && !t.closest('[data-cmdr]')) return navSecItems(sec.closest('.nav-sec').dataset.navsec);
  // The sidebar's empty space (or its foot): hidden sections back, and the sidebar as it was.
  if (t.closest('#nav .nav-scroll') && !t.closest('.nav-sec')) { const it = navSidebarItems(); if (it.length) return [...it, '-', ...appItems()]; if (t.closest('.nav-foot')) return null; }
  const gh = t.closest('[data-group], [data-gcard]'); if (gh && !t.closest('[data-gchat]')) return groupItems(gh.dataset.group || gh.dataset.gcard);
  const gc = t.closest('[data-gchat]'); if (gc) return [{ glyph: '❝', label: 'Open', run: () => openChatFromNav(gc.dataset.gchat) }, ...withFav(gc.dataset.gchat)];
  if (t.closest('[data-cmdr], [data-v6s="cmdr"]')) return [{ glyph: '✪', label: 'Open the Commander', run: () => openCommander() }, ...commanderItems(), ...(t.closest('#nav .nav-sec') ? ['-', ...navSecItems('tools')] : [])];
  const nc = t.closest('[data-navchat]'); if (nc) return [{ glyph: '❝', label: 'Open', run: () => openChatFromNav(nc.dataset.navchat) }, ...withFav(nc.dataset.navchat)];
  const row = t.closest('[data-row]'); if (row) return withFav(row.dataset.row);
  const pv = t.closest('[data-preview], [data-continue]'); if (pv) return withFav(pv.dataset.preview || pv.dataset.continue);
  const card = t.closest('#awaitList > [data-k], #board > [data-k], #quietList > [data-k], #cRail .rail-list > [data-k]');
  if (card) { const x = findActivity(card.dataset.k); if (x) return activityItems(x); }
  const no = t.closest('[data-navopen]'); if (no) { const x = findActivity(no.dataset.navopen); if (x) return activityItems(x); }
  const world = t.closest('#atlas > [data-k], [data-world], .nav-i[data-cwd], .pa-row[data-cwd]');
  if (world) { const cwd = world.dataset.world || world.dataset.cwd || (world.dataset.k !== '+new' ? world.dataset.k : null); if (cwd) return projectItems(cwd); }
  const acct = t.closest('[data-acct-card], [data-acct]'); const aid = acct && (acct.dataset.acctCard || acct.dataset.acct); if (aid && S.accounts.some(a => a.id === aid)) return accountItems(aid);
  if (t.closest('.codex-card')) return null;
  if (t.closest('#usechip')) { openAcctPop(); return []; }
  const link = t.closest('a[href^="http"]'); if (link) return linkItems(link);
  if (t.closest('dialog[open], .palette:not([hidden]), #acctPop')) return null;
  return appItems();
}
document.addEventListener('contextmenu', e => {
  if (e.shiftKey || e.defaultPrevented) return;
  const t = e.target;
  if (!(t instanceof Element) || t.closest('input, textarea, select, [contenteditable="true"]')) return;
  const coarse = matchMedia('(pointer: coarse)').matches;
  // On a phone, a long press on text is for selecting it; only cards, pictures and controls get a menu.
  if (coarse && !t.closest('[data-cmdr], [data-v6s="cmdr"], [data-row], [data-k], [data-world], [data-gchat], [data-gcard], [data-group], .world, .gen, .thumb, .crew, .ri, .af-file, .umsg, .turn .who, .tool > summary, .nav-i, .nav-sec > .nav-h, .nav-sec > .nav-hrow, .nav-foot, .bd-t')) return;
  if (e.button !== 2 && !e.clientX && !e.clientY) { const r = t.getBoundingClientRect(); Ctx.at = { x: r.left + Math.min(24, r.width / 2), y: r.top + Math.min(r.height, 28) }; }
  else Ctx.at = { x: e.clientX, y: e.clientY };
  const items = contextItems(t);
  if (items === null) return;
  e.preventDefault();
  if (items.length) showMenu(Ctx.at, items);
});

/* ---------- keyboard shortcuts sheet (press ?) ---------- */
function openShortcuts() {
  let d = $('keysDlg');
  if (!d) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="keysDlg" class="keys-dlg" aria-labelledby="keysTitle"><div class="setup-head"><h3 id="keysTitle">Keyboard shortcuts</h3><button class="icon" data-keys-close aria-label="Close">✕</button></div>
      <div class="keys-body">${[
        ['Anywhere', [['Ctrl K', 'Search chats, projects, documents, prompts and actions'], ['Ctrl Enter', 'In the command menu, search inside every message'], ['N', 'Start a new chat, in any project'], ['Alt 0', 'Switch back to the previous open chat in this window'], ['Alt 1 … 9', 'Open one of your open chats, in the order they’re listed'], ['?', 'This list'], ['Right-click', 'Options for whatever you clicked (Shift for the browser’s menu)'], ['Esc', 'Close what’s open'], ['F6', 'Reach the notifications at the bottom (F6 or Esc again to go back)']]],
        ['In a chat', [['Enter', 'Send'], ['Shift Enter', 'New line'], ['↑', 'In an empty box: what you last sent here'], ['Ctrl F', 'Find in this chat'], ['Ctrl \\', 'Focus mode: just the conversation'], ['Ctrl .', 'Write to Claude or Codex'], ['@codex', 'Send one message to Codex'], ['/model sonnet', 'Switch model'], ['/effort high', 'Switch effort'], ['/', 'Pick a saved prompt'], ['Esc twice', 'Stop the one you’re writing to'], ['Alt ↑ Alt ↓', 'Switch between open chats'], ['Alt Shift ↑ ↓', 'Move the chat you’re in up or down the list'], ['End', 'Jump to the latest message']]],
        ['Search and commands', [['↑ ↓', 'Move through the results (Ctrl N and Ctrl P too; Home and End for its ends)'], ['Enter', 'Open it, or go into its list (the ones with ›)'], ['Backspace', 'In an empty box: back out of a list'], ['Esc', 'Back out of a list, then close']]],
        ['Your work', [['/', 'Search issues and pull requests'], ['↑ ↓', 'Move through the list (Home and End for its ends)'], ['Enter', 'Open the focused item'], ['Esc', 'Close details and return to the item']]],
        ['In the sidebar', [['↑ ↓', 'Move through it (Home and End for its ends)']]],
        ['Pictures', [['← →', 'Step through a project’s pictures'], ['K', 'Keep the picture you’re on'], ['R', 'Redo it, and say why'], ['U', 'Take the mark back'], ['N', 'Add a note to it'], ['C', 'Side by side with the same name in another folder']]],
        ['Reading a file', [['N', 'Add a note on the passage you’ve selected, or on the whole file'], ['Ctrl F', 'Find in the file']]],
      ].map(([h, rows]) => `<section><p class="d-h">${esc(h)}</p><dl>${rows.map(([k, v]) => `<dt><kbd class="kbd">${esc(k)}</kbd></dt><dd>${esc(v)}</dd>`).join('')}</dl></section>`).join('')}</div></dialog>`);
    d = $('keysDlg');
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-keys-close]')) d.close(); });
  }
  d.showModal();
}
document.addEventListener('keydown', e => {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t instanceof Element && (t.isContentEditable || t.closest('input, textarea, select, [contenteditable]'))) return;
  if (document.querySelector('dialog[open]') || !$('palette').hidden || !$('menu').hidden || !$('acctPop').hidden || ($('tour') && !$('tour').hidden) || ($('cLight') && !$('cLight').hidden)) return;
  e.preventDefault(); openShortcuts();
});

// On a phone (through phone access), hide what only makes sense at the PC.
if (window.REMOTE) document.body.classList.add('remote');
if (window.Android || / SessionSwitcherAndroid\//.test(navigator.userAgent)) document.body.classList.add('android');
// iPhone and iPad (Safari or the Home Screen app): same touch tweaks as the Android app.
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) document.body.classList.add('android', 'ios');
// The Android app's Back button: close whatever is on top. Returns true if something closed.
window.__mobileBack = () => {
  if ($('cLight') && closeLightbox()) return true;
  if (!$('menu').hidden) { closeMenu(); return true; }
  if (!$('acctPop').hidden) { closeAcctPop(); return true; }
  if (!$('palette').hidden) { if (!palBack()) closePalette(); return true; }   // out of a page of Ctrl+K first
  for (const d of document.querySelectorAll('dialog[open]')) { d.close(); return true; }
  if (!$('drawer').hidden) { closeDrawer(); return true; }
  if (window.ChatUI && ChatUI.back()) return true;
  if (document.body.classList.contains('nav-open')) { setNavOpen(false, true); return true; }
  // Then the page you came from (a project, recent chats, a search), and the hub after that.
  if (goBackPage()) return true;
  if (S.view !== 'hub') { go('hub'); return true; }
  return false;
};

applyMotion();
petals();
sayStatic();
renderLivePill();
if (SOLO) document.body.classList.add('solo');
// The first full load. One that fails is tried again, a little later each time and at once when the window is
// opened, rather than leaving last time's list up with no live updates to bring it up to date: a window started
// hidden at sign-in kept a list days old until the app was restarted, after a request failed as the PC started
// (its Wi-Fi or VPN coming up makes the browser drop requests in flight, even to this PC). Still failing after a
// few tries, it says so.
async function firstLoad() {
  for (let i = 0; ; i++) {
    try { await reload(); return; } catch (err) {
      if (err.message === 'Reloading…') throw err;
      if (i === 2) toast(err.message, 9000, null, { tone: 'error' });
      await new Promise(resolve => {
        const t = setTimeout(next, Math.min(1000 * 2 ** i, 15000));
        function next() { clearTimeout(t); window.removeEventListener('focus', next); resolve(); }
        window.addEventListener('focus', next);
      });
    }
  }
}
wrap(async () => {
  if (!SOLO && !PAGE_ARGS.get('chat')) await bootFromCache();   // drawn at once from last time
  await Promise.all([firstLoad(), loadPrompts()]); speedNote('hub', performance.now()); connectLive(); watchActivity(); checkAway(); loadWhatsNew(); if (!window.REMOTE) loadSelfCheckCard();
  if (S.firstRun && !window.REMOTE && !store('getting-started') && !SOLO) setTimeout(() => openSetup(), 600); loadHealth(false).catch(() => {}); loadTasks().catch(() => {}); loadRaces().catch(() => {});
  await aideBoot();
  voiceBoot().catch(() => {});
  // A popped-out window opens straight into its chat.
  if (PAGE_ARGS.get('chat')) await ChatUI.open({ sessionId: PAGE_ARGS.get('chat') });
  else if (PAGE_ARGS.get('key')) await ChatUI.openKey(PAGE_ARGS.get('key')).catch(() => {});   // from a notification
  else if (restartReturn()) backFromRestart();
  else if (!SOLO && !sagaLook() && store('start-page') === 'work') await go('work');
  else maybeTour();
})();
