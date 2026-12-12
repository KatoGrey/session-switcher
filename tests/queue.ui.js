'use strict';
const { sleep } = require('./browser');
const { projects } = require('./demo');

async function until(b, condition) {
  for (let i = 0; i < 80; i++) {
    if (await b.eval(`return !!(${condition})`)) return;
    await sleep(75);
  }
  throw Error('Waiting for ' + condition);
}

const setup = async (t, opts = {}) => {
  const later = new Date(Date.now() + 864e5).toISOString();
  const task = { id: 'maps', cwd: projects[0].cwd, folder: 'Starfall Tavern', state: 'queued',
    prompt: 'Sketch a map of the old town\nShow the road along the river.', provider: 'codex', model: 'gpt-6-sol', effort: 'high',
    from: { id: 'chat-one', title: 'Place names' }, when: 'now', why: 'room', resetsAt: later };
  const tasks = [task,
    { ...task, id: 'due', prompt: 'Check the inn prices', from: null, when: 'at', why: 'time', at: later, revision: 5 },
    { ...task, id: 'oops', prompt: 'Compile the lore book', from: null, state: 'failed', error: 'The chat disconnected.' }];
  const calls = [];
  const control = {};
  const b = await t.open({ ...opts, respond: (p, q, body, method) => {
    if (p !== '/api/tasks') return null;
    if (method === 'GET') return { body: { tasks } };
    calls.push(body);
    const item = tasks.find(x => x.id === body.id);
    if (control.conflict) return { status: 409, body: { error: 'Another window changed this task.' } };
    if (body.action === 'start') Object.assign(item, { state: 'failed', error: 'No chat could start.' });
    else {
      if (body.action === 'pause' || body.action === 'resume') item.paused = body.action === 'pause';
      if (body.task) Object.assign(item, body.task);
      Object.assign(item, { state: 'queued', why: item.paused ? 'paused' : item.when === 'at' ? 'time' : 'room' });
    }
    item.revision = (item.revision || 0) + 1;
    return { body: { tasks, task: item } };
  } });
  await until(b, `document.querySelector('#queueList [data-task="maps"]')`);
  await b.eval(`if (S.hubFold.has('queue')) toggleSec('queue', true); $('secQueue').scrollIntoView({block:'center'}); return 1`);
  await sleep(350);
  return { b, calls, control, later };
};
const select = (id, act) => `document.querySelector('#queueList [data-task="${id}"] [data-act="task-${act}"]')`;
const click = (b, id, act) => b.eval(`${select(id, act)}.click(); return 1`);
const save = b => b.eval(`$('qeSave').click(); return 1`);

module.exports = [{
  name: 'queue recovery links',
  async run(t) {
    const { b } = await setup(t);
    const result = await b.eval(`
      const task = S.tasks.find(x => x.id === 'oops'), opens = [], dead = [];
      const view = go, open = ChatUI.open, byKey = ChatUI.openKey;
      try {
        go = (where, cwd) => opens.push([where, cwd]);
        ChatUI.openKey = key => dead.push(key);
        ChatUI.open = ({ sessionId }) => opens.push(['session', sessionId]);
        task.key = 'dead-process-key';
        task.recovered = true;
        for (const session of ['saved-session', null]) {
          task.sessionId = session;
          const div = document.createElement('div'); div.innerHTML = taskButtons(task);
          const btn = div.querySelector('[data-act=task-open]');
          if (btn) await taskAction('task-open', btn);
        }
        return { opens, dead, cwd: task.cwd };
      } finally { go = view; ChatUI.open = open; ChatUI.openKey = byKey; }`);
    t.check('interrupted tasks offer permanent chat or project history after restart', !result.dead.length && result.opens[0]?.[1] === 'saved-session' && result.opens[1]?.[0] === 'folder' && result.opens[1][1] === result.cwd, result);
  },
}, {
  name: 'queue ordering',
  async run(t) {
    const { b } = await setup(t);
    // An older GET and an action response arrive after another window's
    // change. Have the visible page receive each in the wrong order.
    const result = await b.eval(`
      const real = api, original = structuredClone(S.tasks), row = () => $('queueList').querySelector('[data-task="maps"]');
      try {
        let reply;
        api = (url, ...args) => url === '/api/tasks' ? Promise.resolve(reply) : real(url, ...args);
        const view = (n, tasks, run = 'first') => ({ queueRun: run, queueSeq: n, tasks });
        let release;
        reply = new Promise(r => { release = r; });
        const read = loadTasks();
        reply = view(2, original.map(x => x.id === 'maps' ? { ...x, paused: true, revision: 1 } : x));
        await loadTasks();
        release(view(1, original)); await read;
        const paused = !!row()?.querySelector('[data-act="task-resume"]');
        let respond;
        reply = new Promise(r => { respond = r; });
        const action = taskAction('task-resume', row().querySelector('[data-act="task-resume"], [data-act="task-pause"]'));
        reply = view(4, original.filter(x => x.id !== 'maps'));
        await loadTasks();
        respond(view(3, original)); await action;
        const removed = !row();
        reply = view(1, original, 'second'); await loadTasks();
        const restarted = !!row();
        reply = view(5, [], 'first'); await loadTasks();
        return { paused, removed, restarted, ignoresOldProcess: !!row() };
      } finally { api = real; }`);
    t.check('a late refresh cannot unpause a task in the UI', result.paused);
    t.check('a late action cannot bring back a removed task', result.removed);
    t.check('a new app process can begin at one again', result.restarted);
    t.check('a reply from the previous process cannot overwrite its replacement', result.ignoresOldProcess);
  },
}, {
  name: 'queue revisions',
  async run(t) {
    const { b, calls, control, later } = await setup(t);
    const queue = await b.eval(`return { text: $('queueList').textContent, edit: !!${select('maps', 'edit')} }`);
    t.check('a waiting task shows the estimated reset', /reset/i.test(queue.text), queue.text);
    t.check('a queued job can be edited', queue.edit);
    if (!queue.edit) return;
    await t.shot(b, 'overview');
    await click(b, 'maps', 'edit');
    const initial = await b.eval(`return { focus: document.activeElement.id, text: $('qePrompt').value, summary: $('queueEditor').textContent }`);
    t.check('the editor shows the complete prompt, source and model', initial.focus === 'qePrompt' && initial.text.includes('the river.') && /Place names/.test(initial.summary) && /gpt-6-sol/i.test(initial.summary), initial);
    await b.eval(`$('qePrompt').value = 'Revised first line\\nKeep my second line.'; document.querySelector('[data-qtime="reset"]').click(); return 1`);
    await t.shot(b, 'edit');
    await save(b); await until(b, `!$('queueEditor')?.open`);
    const edit = calls[0];
    t.check('rescheduling keeps the exact reset, even between minutes, with both lines intact',
      edit.action === 'edit' && edit.revision === 0 && edit.task.at === later && edit.task.when === 'at' && edit.task.prompt === 'Revised first line\nKeep my second line.', edit);
    await click(b, 'maps', 'pause'); await until(b, select('maps', 'resume'));
    t.check('paused tasks cannot be started accidentally', await b.eval(`return !${select('maps', 'start')} && /Paused/.test($('queueList').textContent)`));
    await click(b, 'maps', 'resume'); await until(b, select('maps', 'pause'));
    t.check('pause and resume always refer to the displayed revision', calls[1].revision === 1 && calls[2].revision === 2, calls);
    await click(b, 'due', 'edit'); control.conflict = true;
    await b.eval(`$('qePrompt').value = 'Keep this edit on conflict'; return 1`);
    await save(b); await until(b, `$('qeError')?.textContent`);
    t.check('an unsuccessful save preserves the edit and shows the conflict beside it', await b.eval(`return $('queueEditor').open && $('qeError').textContent.includes('Another window') && $('qePrompt').value === 'Keep this edit on conflict'`));
    await b.key('Escape', 'Escape', 27); control.conflict = false;
    await click(b, 'due', 'start'); await until(b, `$('queueList').textContent.includes('No chat could start')`);
    t.check('a failed start is never reported as a success', await b.eval(`return !/Started\\. It/.test($('toast').textContent)`));
    await click(b, 'oops', 'retry');
    t.check('retry opens for review first', await b.eval(`return $('queueEditor').open && $('qePrompt').value === 'Compile the lore book'`));
    await save(b); await until(b, `!$('queueEditor')?.open`);
    t.check('retry submits once with the failed job’s original id', calls.filter(x => x.action === 'retry' && x.id === 'oops').length === 1, calls);
  },
}, {
  name: 'queue phone',
  async run(t) {
    const { b } = await setup(t, { width: 375, height: 760, mobile: true });
    const fit = await b.eval(`return [...$('queueList').querySelectorAll('.task')].every(el => el.scrollWidth <= el.clientWidth + 1)`);
    t.check('a phone fits the schedule, description and queue actions', fit);
    if (!(await b.eval(`return !!${select('maps', 'edit')}`))) return t.check('queue editor is available on a phone', false);
    await t.shot(b, 'overview');
    await click(b, 'maps', 'edit');
    await b.eval(`document.querySelector('[data-qtime="tomorrow"]').click(); return 1`); await sleep(300);
    const layout = await b.eval(`const d = $('queueEditor'), date = new Date($('qeAt').value), save = $('qeSave').getBoundingClientRect();
      return { fits: d.scrollWidth <= d.clientWidth + 1 && Math.abs(d.offsetWidth - innerWidth) <= 1 && save.bottom <= innerHeight, hour: date.getHours(), day: date.getDate(), next: new Date(new Date().setDate(new Date().getDate() + 1)).getDate() }`);
    t.check('tomorrow uses 9 in the morning, local time, and the actions fit', layout.fits && layout.hour === 9 && layout.day === layout.next, layout);
    await t.shot(b, 'editor');
  },
}];
