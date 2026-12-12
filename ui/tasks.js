'use strict';
/* Queued tasks: a prompt for a project, for Claude, Codex or Gemini, that starts as a new chat (on the model and
   effort picked for it) when its time comes and an account has room (the server starts them). The hub lists them
   under "Queued". */

// A delayed HTTP response can arrive after another window's live change.
// Keep the order chosen by the app, including when a task has disappeared.
const receiveQueue = (() => {
  const retired = new Set();
  let run, seq = 0;
  return data => {
    if (!Array.isArray(data?.tasks)) return;
    if (data.queueRun && Number.isSafeInteger(data.queueSeq)) {
      if (retired.has(data.queueRun)) return;
      if (data.queueRun !== run) {
        if (run) retired.add(run);
        if (retired.size > 8) retired.delete(retired.values().next().value);
        run = data.queueRun; seq = 0;
      }
      if (data.queueSeq <= seq) return;
      seq = data.queueSeq;
    }
    S.tasks = data.tasks;
    renderQueue();
    if (window.ChatUI?.isOpen()) laterMarks();
  };
})();
async function loadTasks() { receiveQueue(await api('/api/tasks')); }

const REPEAT_LABEL = { daily: 'every day', weekdays: 'every weekday', weekly: 'every week' };
// "today at 9:00 PM", "tomorrow at 9:00 AM", else "Mon 9:00 PM" (a weekday alone could read as next week).
function whenText(iso) {
  const d = new Date(iso), day = new Date(d); day.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((day - today) / 864e5);
  return days === 0 ? `today at ${time}` : days === 1 ? `tomorrow at ${time}` : d.toLocaleString([], { weekday: 'short', month: days > 6 ? 'short' : undefined, day: days > 6 ? 'numeric' : undefined, hour: 'numeric', minute: '2-digit' });
}
function taskWaiting(t) {
  if (t.paused) return t.when === 'at' ? `Paused · scheduled for ${whenText(t.at)}` : 'Paused';
  if (t.why === 'time') return `Starts ${whenText(t.at)}`;
  if (t.why === 'room') return Date.parse(t.resetsAt) > Date.now()
    ? `Waiting for room · estimated reset ${whenText(t.resetsAt)}` : 'Waiting for an account with room';
  if (t.why === 'account') return 'Waiting for a signed-in account';
  return t.starting ? 'Starting…' : 'Checking availability…';
}
// Who it runs as: the account it started on or names, or whichever has room. (Codex names one only when there are several.)
function taskWho(t) {
  if (t.provider === 'cursor') return cursorAcct(t.accountId)?.name || 'Cursor';
  if (t.provider === 'gemini') return 'Gemini';
  if (t.provider === 'codex') return codexAccts().length < 2 ? 'Codex' : t.accountName ? `Codex as ${t.accountName}` : t.accountId === 'auto' ? 'Codex, whichever account has room' : `Codex as ${(codexAcct(t.accountId) || {}).name || t.accountId}`;
  return t.accountName || (t.accountId === 'auto' ? 'Claude, whichever account has room' : `Claude as ${(S.accounts.find(a => a.id === t.accountId) || {}).name || t.accountId}`);
}
// What it runs on, when that was picked: the model (by its name once the assistant's models are known) and effort.
function taskModel(t) {
  if (!t.model) return '';
  const m = ((Who.listOf(t.provider) || {}).models || []).find(x => x.value === t.model);
  return `${m ? m.label : t.model}${t.effort ? `, ${t.effort} effort` : ''}`;
}
function taskButtons(t) {
  const id = esc(t.id);
  const button = (action, label) => `<button class="btn sm" data-act="task-${action}" data-id="${id}">${label}</button>`;
  const open = t.recovered ? button('open', t.sessionId ? 'Check chat' : 'Project history')
    : t.key ? `<button class="btn sm" data-act="task-open" data-key="${esc(t.key)}">${t.state === 'started' ? 'Open it' : 'Check chat'}</button>` : '';
  let actions = open;
  if (t.state === 'failed') actions += button('retry', 'Review &amp; retry');
  if (t.state === 'queued') {
    if (t.starting) return button('remove', 'Cancel start');
    actions = button('edit', 'Edit') + (t.paused ? button('resume', 'Resume') : button('pause', 'Pause'));
    if (!t.paused) actions += button('start', 'Start now');
  }
  const label = t.state === 'queued' ? 'Remove from the queue' : 'Clear';
  return actions + `<button class="icon" data-act="task-remove" data-id="${id}" aria-label="${label}" title="${label}">✕</button>`;
}
function taskRow(t) {
  const first = t.prompt.split('\n').find(l => l.trim()) || t.prompt;
  const who = taskWho(t), model = taskModel(t);
  const st = t.state === 'started' ? '<span class="tk-st ok">▶ Started</span>' : t.state === 'failed' ? `<span class="tk-st err" title="${esc(t.error || '')}">✕ Couldn’t start: ${esc(t.error || 'unknown error')}</span>` : `<span class="tk-st">${esc(taskWaiting(t))}</span>`;
  const btns = taskButtons(t);
  return `<li class="task ${t.state}" data-task="${esc(t.id)}"><div class="tk-in"><b class="tk-p">${esc(first.slice(0, 160))}</b><small>${esc(t.folder)} · ${esc(who)}${model ? ` · ${esc(model)}` : ''}${t.from && t.from.title ? ` · <span class="tk-from" title="It starts knowing that chat’s latest messages">from “${esc(t.from.title.slice(0, 50))}”</span>` : ''}${t.repeat ? ` · <span class="tk-rep" title="A routine: each time it starts, the next one is queued">↻ ${esc(REPEAT_LABEL[t.repeat] || t.repeat)}</span>` : ''}</small>${st}</div><div class="tk-b">${btns}</div></li>`;
}
function renderQueue() {
  const sec = $('secQueue'), list = $('queueList');
  if (!sec || !list) return;
  const tasks = S.tasks || [];
  sec.hidden = !tasks.length;
  const html = tasks.map(taskRow).join('');
  if (list._html !== html) {
    const focused = list.contains(document.activeElement) && document.activeElement.dataset;
    list.innerHTML = html;
    list._html = html;
    if (focused?.id) {
      const { id, act } = focused;
      const fallback = act === 'task-pause' ? 'task-resume' : act === 'task-resume' ? 'task-pause' : '';
      const controls = [...list.querySelectorAll('[data-id]')].filter(el => el.dataset.id === id);
      (controls.find(el => el.dataset.act === act || el.dataset.act === fallback) || controls[0])?.focus({ preventScroll: true });
    }
  }
  setSecCount('queue', tasks.length); renderJump();
}

/* ---------- the "Queue a task" dialog ---------- */
function taskDialog() {
  let d = $('taskDlg');
  if (d) return d;
  document.body.insertAdjacentHTML('beforeend', `<dialog id="taskDlg" class="wide task-dlg" aria-labelledby="tkTitle"><form method="dialog" id="tkForm">
    <div class="setup-head"><h3 id="tkTitle">Queue a task</h3><button type="button" class="icon" data-tk="close" aria-label="Close">✕</button></div>
    <div class="tk-body">
      <p class="rd-intro">It starts as a new chat when its time comes and an account has room: line work up for when a limit resets, for a time, on a repeat, or for when something new comes in.</p>
      <div class="tk-grid">
        <label>Project<select id="tkProject"></select></label>
        <div class="who-fields" id="tkWho"></div>
        <label>When<select id="tkWhen"><option value="now">As soon as there’s room</option><option value="at">Not before…</option><option value="watch">When something new comes in…</option></select></label>
        <label id="tkAtWrap" hidden>Time<input type="datetime-local" id="tkAt"></label>
        <label id="tkRepWrap" hidden title="A repeating task becomes a routine (on the Routines page)">Repeat<select id="tkRepeat"><option value="">Just once</option><option value="daily">Every day</option><option value="weekdays">Every weekday</option><option value="weekly">Every week</option></select></label>
      </div>
      <p class="tk-note" id="tkNote" hidden></p>
      <label class="tk-prompt">What should it do?<select id="tkFrom" aria-label="Start from a saved prompt"><option value="">Start from a saved prompt…</option></select><textarea id="tkText" rows="7" aria-label="What should it do?" placeholder="Write the README for this project: how to install it, run it and test it."></textarea></label>
      <div class="d-row"><span class="spacer"></span><button type="button" class="btn" data-tk="close">Cancel</button><button type="submit" class="btn prime" id="tkGo">Queue it</button></div>
    </div></form></dialog>`);
  d = $('taskDlg');
  d.addEventListener('click', e => {
    if (e.target === d || e.target.closest('[data-tk="close"]')) d.close();
    // (Setup opens over the dialog, so what you've written stays.)
    if (e.target.closest('[data-tk="signin"]')) openSetupAt('st-health');
  });
  d.addEventListener('change', e => {
    if (e.target.id === 'tkWhen') { $('tkAtWrap').hidden = $('tkRepWrap').hidden = e.target.value !== 'at'; $('tkGo').textContent = e.target.value === 'watch' ? 'Next: what to watch' : 'Queue it'; }
    if (e.target.id === 'tkFrom' && e.target.value) {
      const pr = S.prompts.find(x => x.id === e.target.value);
      const p = S.projects.find(x => x.cwd === $('tkProject').value);
      if (pr) {
        $('tkText').value = fillPrompt(pr.text, p ? p.name : '');
        // A prompt written for Codex or Gemini: that assistant does it, if it can.
        const who = ['codex', 'gemini', 'cursor'].includes(pr.provider) ? Who.pickFor(pr.provider, { later: true }) : null;
        if (who) taskWhoMount({ who });
        taskNote();
      }
      e.target.value = '';
    }
  });
  $('tkForm').addEventListener('submit', wrap(async e => {
    e.preventDefault();
    if ($('tkGo').disabled) return undefined;
    $('tkGo').disabled = true;
    try {
      const when = $('tkWhen').value, run = await taskRunOf($('tkWho'));
      // When something new comes in (a Slack channel, a command's output): that's a routine's watch, so the routine
      // editor takes over, with the project, who, model and what already filled in. (A routine runs as one account:
      // "whichever has the most room" leaves it to the editor, or is the Codex account in use.)
      if (when === 'watch') {
        const text = $('tkText').value;
        const account = run.provider === 'gemini' ? 'gemini' : run.accountId !== 'auto' ? run.accountId : run.provider === 'codex' ? (S.codex && S.codex.id) || null : null;
        d.close();
        return Routines.edit(null, { name: (text.split('\n').find(l => l.trim()) || 'New routine').trim().slice(0, 60), cwd: $('tkProject').value, prompt: text,
          account, provider: run.provider, model: run.model || null, effort: run.effort || null, trigger: { type: 'watch', source: { type: 'slack', every: 2 } } });
      }
      const task = { cwd: $('tkProject').value, ...run, prompt: $('tkText').value, when, at: when === 'at' && $('tkAt').value ? new Date($('tkAt').value).toISOString() : null, repeat: when === 'at' ? $('tkRepeat').value || null : null };
      const r = await api('/api/tasks', { action: 'add', task });
      receiveQueue(r);
      d.close();
      if (r.routine) { toast(`Made a routine: ${r.routine.name}, ${(r.routine.triggerText || 'on its schedule').toLowerCase()}. It’s on the Routines page.`, 6000); return undefined; }
      toast(r.task.when === 'at' ? `Queued. It starts ${whenText(r.task.at)}, once an account has room.` : 'Queued. It starts as soon as an account has room.', 5000);
      return undefined;
    } finally { $('tkGo').disabled = false; }
  }));
  return d;
}
// Who does it and on what: the shared picker (pickwho.js), its fields in the dialog's grid. "Whichever has the most
// room" is decided as the task starts.
const taskWhoMount = value => Who.mount($('tkWho'), { value, later: true, onChange: taskNote });
// What a queue picker says, as a task's fields: { provider, accountId ('auto': whichever has the most room when it
// starts), model, effort }. A preset is named as its model, from the assistant's list of models (fetched if need be).
async function taskRunOf(el) {
  let w = Who.read(el);
  if (w && w.preset) { await Who.loadModels(true); w = Who.read(el); }
  if (!w) throw new Error('Choose who should do it.');
  if (w.preset) {
    const p = ((typeof PRESETS === 'object' && PRESETS[w.provider]) || []).find(x => x.id === w.preset);
    throw new Error(`Couldn’t tell which of ${Who.nameOf(w.provider)}’s models ${p ? p.name : 'that'} is. Pick a model, or “As last time”.`);
  }
  return { provider: w.provider, accountId: w.account, ...(w.model ? { model: w.model } : {}), ...(w.effort ? { effort: w.effort } : {}) };
}
// Nobody signed in can start it: it still queues, and waits for a sign-in. The dialog says so, with where to sign in.
function taskNote() {
  const w = Who.read($('tkWho')) || { provider: 'claude', account: 'auto' }, who = w.provider;
  const any = (list, ok) => list.some(x => ok(x) && (w.account === 'auto' || x.id === w.account));
  const ready = who === 'cursor' ? cursorReady() : who === 'codex' ? any(codexAccts(), x => x.signedIn) : who === 'gemini' ? geminiReady() : any(S.accounts, canLaunch);
  $('tkNote').hidden = ready;
  if (!ready) $('tkNote').innerHTML = `${who === 'claude' ? 'No Claude account is signed in yet, so it waits until one is.' : `${esc(PROV_NAME[who] || who)} isn’t signed in yet, so it waits until it is.`} <button type="button" class="linkish" data-tk="signin">Sign in</button>`;
}
function openTaskDialog(cwd = null, text = '') {
  const d = taskDialog();
  const projects = S.projects.filter(p => p.exists).slice().sort((a, b) => a.name.localeCompare(b.name));
  if (!projects.length) { toast('A task starts as a chat in a project, and there’s no project yet.', 7000, { label: 'New project', run: openNewProject }); return; }
  const pick = cwd || (S.view === 'folder' ? S.folder : null) || (projects[0] && projects[0].cwd);
  $('tkProject').innerHTML = projects.map(p => `<option value="${esc(p.cwd)}"${p.cwd === pick ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  // Claude, as whichever account has the most room when it starts, on the model it used last here, unless you pick.
  taskWhoMount({ who: 'claude:room' });
  $('tkFrom').innerHTML = `<option value="">Start from a saved prompt…</option>${S.prompts.map(pr => `<option value="${esc(pr.id)}">${esc(pr.title)}</option>`).join('')}`;
  $('tkFrom').hidden = !S.prompts.length;
  $('tkWhen').value = 'now'; $('tkGo').textContent = 'Queue it'; $('tkAtWrap').hidden = true; $('tkRepWrap').hidden = true; $('tkRepeat').value = ''; $('tkText').value = '';
  taskNote();
  const soon = new Date(Date.now() + 3600e3); soon.setMinutes(0, 0, 0);
  $('tkAt').value = new Date(soon - soon.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  if (text) $('tkText').value = text;
  d.showModal();
  $('tkText').focus();
  if (text) $('tkText').setSelectionRange(0, 0);
}
const queueLocalTime = date => new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

// A correction keeps its project, assistant, model and source chat. The
// editor holds the revision it opened, even across live queue updates.
function openQueueEditor(t) {
  if ($('queueEditor')?.open) return;
  $('queueEditor')?.remove();
  const retry = t.state === 'failed';
  const d = document.createElement('dialog');
  d.id = 'queueEditor'; d.className = 'wide task-dlg'; d.setAttribute('aria-labelledby', 'qeTitle');
  const context = [t.folder, taskWho(t), taskModel(t), t.from?.title && `from “${t.from.title}”`].filter(Boolean).join(' · ');
  const reset = Date.parse(t.resetsAt) > Date.now();
  d.innerHTML = `<form>
    <div class="setup-head"><h3 id="qeTitle">${retry ? 'Review &amp; retry' : 'Edit queued task'}</h3><button type="button" class="icon" aria-label="Close" data-qclose>✕</button></div>
    <div class="tk-body">
      <p class="qe-context">${esc(context)}</p>
      ${retry ? `<p class="qe-warning">${esc(t.error || 'Couldn’t start this task.')}</p>` : ''}
      <label class="tk-prompt">What should it do?<textarea id="qePrompt" rows="5" maxlength="20000" required autofocus></textarea></label>
      <fieldset class="qe-times"><legend>When to start</legend>
        <div class="qe-shortcuts">
          <button type="button" data-qtime="now">When there’s room</button>
          <button type="button" data-qtime="hour">In 1 hour</button>
          <button type="button" data-qtime="tomorrow">Tomorrow, 9 am</button>
          ${reset ? '<button type="button" data-qtime="reset">At reset</button>' : ''}
        </div>
        <label class="qe-date">Not before<input type="datetime-local" id="qeAt"></label>
        <p id="qeWhen" aria-live="polite"></p>
      </fieldset>
      <p id="qeError" role="alert" hidden></p>
    </div>
    <div class="d-row"><span class="spacer"></span><button type="button" class="btn" data-qclose>Cancel</button><button class="btn prime" type="submit" id="qeSave">${retry ? 'Queue again' : 'Save changes'}</button></div>
  </form>`;
  document.body.appendChild(d);
  const prompt = $('qePrompt'), date = $('qeAt'), save = $('qeSave'), error = $('qeError'), status = $('qeWhen');
  prompt.value = t.prompt;
  const shortcuts = [...d.querySelectorAll('[data-qtime]')];
  let exact = null;
  function preview(selected) {
    for (const el of shortcuts) el.setAttribute('aria-pressed', String(el.dataset.qtime === selected));
    const at = exact || Date.parse(date.value);
    status.textContent = t.paused ? 'Stays paused until you resume it.'
      : at > Date.now() ? `Starts ${whenText(at)}, once an account has room.`
        : date.value ? 'That time has passed. This can start as soon as you save.' : 'Starts as soon as an account has room.';
  }
  function setTime(which) {
    const value = new Date();
    if (which === 'hour') { value.setTime(value.getTime() + 3600e3); value.setSeconds(0, 0); }
    if (which === 'tomorrow') { value.setDate(value.getDate() + 1); value.setHours(9, 0, 0, 0); }
    if (which === 'reset') value.setTime(Date.parse(t.resetsAt));
    if (which === 'original') value.setTime(Date.parse(t.at));
    // Do not silently round a reset time or move a scheduled task to the
    // other occurrence of a local time when daylight saving ends.
    exact = which === 'now' ? null : value.getTime();
    date.value = exact ? queueLocalTime(value) : '';
    preview(which);
  }
  setTime(t.when === 'at' && Date.parse(t.at) > 0 ? 'original' : 'now');
  date.addEventListener('input', () => { exact = null; preview(date.value ? 'custom' : 'now'); });
  d.addEventListener('click', e => {
    if (e.target.closest('[data-qclose]')) d.close();
    const key = e.target.closest('[data-qtime]')?.dataset.qtime;
    if (key) setTime(key);
  });
  d.addEventListener('close', () => {
    d.remove();
    const row = [...document.querySelectorAll('#queueList [data-task]')].find(x => x.dataset.task === t.id);
    row?.querySelector('button')?.focus({ preventScroll: true });
  });
  d.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (save.disabled) return;
    save.disabled = true; error.hidden = true;
    try {
      if (!prompt.value.trim()) { prompt.focus(); throw Error('Write what the task should do.'); }
      const at = date.value ? new Date(exact || date.value) : null;
      if (at && queueLocalTime(at) !== date.value) { date.focus(); throw Error('Pick an available time in your time zone.'); }
      const task = { prompt: prompt.value, when: at ? 'at' : 'now', at: at?.toISOString() || null };
      const r = await api('/api/tasks', { action: retry ? 'retry' : 'edit', id: t.id, revision: t.revision || 0, task });
      receiveQueue(r);
      if (d.open) d.close();
      toast(retry ? 'Queued again.' : 'Changes saved.');
    } catch (err) {
      if (d.open) { error.textContent = err.message; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); }
      else toast(err.message, 7000);
      if (err.status === 409 || err.status === 404) loadTasks().catch(() => {});
    } finally { save.disabled = false; }
  });
  d.showModal(); prompt.focus();
}

async function taskAction(act, b) {
  if (act === 'task-new') return openTaskDialog(b.dataset.cwd || null);
  if (act === 'task-open' && b.dataset.key) return ChatUI.openKey ? ChatUI.openKey(b.dataset.key) : undefined;
  const t = (S.tasks || []).find(x => x.id === b.dataset.id);
  if (!t) return undefined;
  if (act === 'task-open') {
    if (t.sessionId) {
      try { return await ChatUI.open({ sessionId: t.sessionId }); }
      catch { toast('Couldn’t reopen this chat. Check the project history before retrying.'); }
    }
    return go('folder', t.cwd);
  }
  if (act === 'task-edit' || act === 'task-retry') return openQueueEditor(t);
  // A routine stops repeating when it's removed: that asks first.
  if (act === 'task-remove' && t && t.state === 'queued' && t.repeat && !(await appConfirm(`Stop this routine?\n\n${t.prompt.split('\n')[0].slice(0, 120)}\n\nIt won’t start again.`, { ok: 'Stop it', danger: true }))) return undefined;
  if (b.getAttribute('aria-busy') === 'true') return;
  b.setAttribute('aria-busy', 'true');
  try {
    const r = await api('/api/tasks', { action: act.slice(5), id: t.id, revision: t.revision || 0 });
    receiveQueue(r);
    if (act === 'task-start') {
      const result = r.task || r.tasks.find(x => x.id === t.id);
      if (result?.state === 'started') toast('Started. It’s under At work.', 3000);
      else toast(result?.error || 'Couldn’t start the task.', 7000, null, { tone: 'error' });
    } else if (act === 'task-pause') toast('Paused. This task will wait until you resume it.');
    else if (act === 'task-resume') toast('Task resumed.');
    else if (t.state === 'queued' && !t.repeat && !t.starting) offerUndo('Removed from the queue.', async () => {
      const u = await api('/api/tasks', { action: 'add', task: { cwd: t.cwd, provider: t.provider, accountId: t.accountId, model: t.model || null, effort: t.effort || null, prompt: t.prompt, when: t.when, at: t.at, from: t.from || null, paused: !!t.paused } });
      receiveQueue(u);
    });
    else if (t.starting) toast('Cancelled before the message was sent.');
  } catch (err) {
    if (err.status === 409 || err.status === 404) loadTasks().catch(() => {});
    throw err;
  } finally { b.removeAttribute('aria-busy'); }
  return undefined;
}
