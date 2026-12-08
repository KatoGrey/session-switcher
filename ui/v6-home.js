/* The new design's Home (stage 3): under the hero, a box to start the next thing. Type what it is, pick the project
   (the one you used last is already picked) and who does it, on what (the shared picker, ui/pickwho.js), and press
   Enter: the chat opens and the message goes. It starts chats the one way New chat does (startChat in ui/create.js).
   Below it, a row of suggestions drawn from what you were doing; each one is something the app already does.
   What you've typed survives the hub redrawing, and the choices are remembered on this device. */
const V6Home = (() => {
  let draft = store('v6-launch-draft') || '', focused = false, caret = null;
  const saved = () => { try { return JSON.parse(store('v6-launch') || '{}'); } catch { return {}; } };
  const projects = () => (typeof ncProjects === 'function' ? ncProjects() : S.projects.filter(p => p.exists !== false));
  function pickedCwd() {
    const all = projects(), want = saved().cwd;
    return (want && all.some(p => p.cwd === want) ? want : (all[0] || {}).cwd) || null;
  }
  const projName = cwd => (S.projects.find(p => p.cwd === cwd) || {}).name || 'Pick a project';

  // Suggestions: only things the app already does, each shown when it applies.
  function suggestions(cwd) {
    const out = [];
    const latest = allSessions().filter(([x]) => !isOpenClaw(x)).sort((a, b) => b[0].updated - a[0].updated)[0];
    if (latest) out.push({ k: 'continue', icon: '↺', tint: 'claude', label: `Continue “${latest[0].title || 'your last chat'}”`, sid: latest[0].id });
    if (cwd && typeof openPlaytest === 'function') out.push({ k: 'playtest', icon: '▶', tint: 'working', label: `Playtest ${projName(cwd)}` });
    if (typeof cmdrReady === 'function' && cmdrReady()) out.push({ k: 'cmdr', icon: '♛', tint: 'gemini', label: 'Ask the Commander' });
    out.push({ k: 'work', icon: '⇄', tint: 'codex', label: 'Your work: issues and reviews' });
    if (S.prompts && S.prompts.length) out.push({ k: 'prompt', icon: '¶', tint: 'cursor', label: 'Start with a prompt…' });
    return out.slice(0, 5);
  }

  function html() {
    const cwd = pickedCwd(), p = S.projects.find(x => x.cwd === cwd);
    return `<section class="v6-launch" aria-label="Start something">
      <div class="v6-l-box" data-spot>
        <textarea id="v6LText" rows="1" placeholder="What should we work on?" aria-label="What should we work on? Describe a task. Enter starts it; Shift+Enter adds a line." spellcheck="true">${esc(draft)}</textarea>
        <div class="v6-l-bar">
          <button type="button" class="v6-l-chip" id="v6LProj" data-cwd="${esc(cwd || '')}" aria-haspopup="menu" title="Which project">${p ? crestHtml(p, 16, 'v6-l-crest') : ''}<span>${esc(projName(cwd))}</span><i aria-hidden="true">▾</i></button>
          <div class="v6-l-who" id="v6LWho"></div>
          <span class="v6-l-grow"></span>
          <span class="v6-l-hint" aria-hidden="true"><kbd>Enter</kbd> to start</span>
          <button type="button" class="v6-l-mic vc-mic" id="v6LVoice" aria-pressed="false" aria-label="Voice input" title="Voice input (Alt+\`)">
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="1.8" width="5" height="8.2" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.2 7.8a4.8 4.8 0 0 0 9.6 0M8 12.6v2.2M5.8 14.8h4.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
          </button>
          <button type="button" class="v6-l-go" id="v6LGo" aria-label="Start the chat" title="Start the chat (Enter)">
            <svg class="go" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m5 12 7-7 7 7M12 19V5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <svg class="wait" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
          </button>
        </div>
      </div>
      <div class="v6-l-sugg" role="list">${suggestions(cwd).map(s => `<button type="button" role="listitem" class="v6-l-s" data-v6s="${s.k}"${s.sid ? ` data-sid="${esc(s.sid)}"` : ''} style="--c:var(--${s.tint})"><span class="ti" aria-hidden="true">${s.icon}</span><span class="tx">${esc(s.label)}</span></button>`).join('')}</div>
    </section>`;
  }

  function grow(ta) { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 168)}px`; }

  function mount() {
    const slot = $('v6Launch'); if (!slot) return;
    slot.innerHTML = html();
    const ta = $('v6LText'), s = saved();
    grow(ta);
    if (typeof Who === 'object') Who.mount($('v6LWho'), { value: { who: s.who, model: s.model, effort: s.effort }, labels: { who: 'Who', model: 'Model', effort: 'Effort' }, onChange: () => { const raw = $('v6LWho')._who || {}; remember({ who: raw.who, model: raw.model || '', effort: raw.effort || '' }); } });
    if (focused) { ta.focus({ preventScroll: true }); if (caret) ta.setSelectionRange(caret[0], caret[1]); }
  }
  function remember(part) { store('v6-launch', JSON.stringify({ ...saved(), ...part })); }

  async function launch() {
    const ta = $('v6LText'), btn = $('v6LGo'); if (!ta || btn.classList.contains('busy')) return;
    const text = ta.value.trim();
    if (!text) { ta.focus(); ta.closest('.v6-l-box').classList.remove('nudge'); void ta.offsetWidth; ta.closest('.v6-l-box').classList.add('nudge'); return; }
    const cwd = $('v6LProj').dataset.cwd;
    if (!cwd) return pickProject($('v6LProj'));
    const r = Who.read($('v6LWho'));
    if (!r) return toast('Sign in to an assistant first (Setup → Assistants).', 5000);
    // A preset the assistant's models can't be matched to yet comes back as { preset }: the chat puts it on once it knows them.
    const run = r.preset ? { preset: r.preset } : { ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}) };
    const raw = $('v6LWho')._who || {};
    remember({ cwd, who: r.who, model: raw.model || '', effort: raw.effort || '' });
    btn.classList.add('busy');
    try {
      draft = ''; store('v6-launch-draft', '');
      const started = await startChat({ cwd, prov: r.provider, as: r.account, run, initialText: text, send: true });
      if (!started) { draft = text; store('v6-launch-draft', text); if ($('v6LText')) $('v6LText').value = text; }
    } catch (err) {
      draft = text; store('v6-launch-draft', text);
      if ($('v6LText')) $('v6LText').value = text;
      toast(`Couldn’t start the chat: ${err.message}`, 6000);
    } finally { $('v6LGo')?.classList.remove('busy'); }
  }

  function pickProject(anchor) {
    const all = projects();
    showMenu(anchor, [
      ...all.slice(0, 14).map(p => ({ label: p.name, hint: p.cwd === anchor.dataset.cwd ? 'picked' : undefined, run: () => { remember({ cwd: p.cwd }); const keep = $('v6LText')?.value || ''; draft = keep; mount(); $('v6LText')?.focus(); } })),
      ...(all.length > 14 ? ['-', { label: 'More projects…', run: () => openNewChat({ cwd: anchor.dataset.cwd || null, text: $('v6LText')?.value || '' }) }] : []),
      '-',
      { label: 'Open or make a folder…', run: () => (typeof openNewProject === 'function' ? openNewProject() : null) },
    ]);
  }

  // Typing, keys and clicks (one listener each, on the page, so a redraw needs nothing re-attached).
  document.addEventListener('input', e => {
    if (e.target.id !== 'v6LText') return;
    draft = e.target.value; store('v6-launch-draft', draft); grow(e.target);
  });
  document.addEventListener('focusin', e => { if (e.target.id === 'v6LText') focused = true; });
  document.addEventListener('focusout', e => { if (e.target.id === 'v6LText') { focused = false; caret = [e.target.selectionStart, e.target.selectionEnd]; } });
  document.addEventListener('keydown', e => {
    if (e.target.id !== 'v6LText') return;
    caret = [e.target.selectionStart, e.target.selectionEnd];
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); launch(); }
    else if (e.key === 'Escape') { e.target.blur(); }
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#v6LGo')) return launch();
    const pj = e.target.closest('#v6LProj'); if (pj) return pickProject(pj);
    const s = e.target.closest('[data-v6s]'); if (!s) return;
    const cwd = $('v6LProj')?.dataset.cwd || null;
    if (s.dataset.v6s === 'continue') return ChatUI.open({ sessionId: s.dataset.sid });
    if (s.dataset.v6s === 'playtest') return openPlaytest({ cwd });
    if (s.dataset.v6s === 'cmdr') return document.querySelector('[data-cmdr="open"]')?.click();
    if (s.dataset.v6s === 'work') return go('work');
    if (s.dataset.v6s === 'prompt') return promptMenu(s, cwd);
  });
  return { mount, launch };
})();
