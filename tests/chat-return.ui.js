'use strict';
const { sleep } = require('./browser');
const demo = require('./demo');
const { responder } = require('./work.ui');
const id = demo.ID['s-bard'];
const second = demo.projects.flatMap(p => p.sessions).find(s => s.id !== id && (!s.provider || s.provider === 'claude')).id;
const history = Array.from({ length: 34 }, (_, n) => [
  { kind: 'user', itemId: `read-user-${n}`, at: new Date(1700000000000 + n * 120000).toISOString(), text: `Question ${n}: explain this part of the plan.`, images: [] },
  { kind: 'assistant', mid: `read-${n}`, at: new Date(1700000060000 + n * 120000).toISOString(), blocks: [{ type: 'text', text: `## Part ${n}\n\n${Array.from({ length: 4 }, (_, j) => `Paragraph ${j}. Here is enough detail about this step to read it in context. The next step builds on the earlier work and keeps the conversation easy to follow.`).join('\n\n')}` }] },
]).flat();

function fixture() {
  const drafts = new Map(), info = new Map(), calls = [], control = {}, work = responder();
  const respond = (p, q, body, method) => {
    if (p === '/api/chat/open') {
      const sid = body.sessionId || id;
      const r = { key: `return-${sid}`, provider: body.provider || 'claude', sessionId: sid, state: 'ready', title: 'Reading test', folder: 'Starfall Tavern', cwd: demo.projects[0].cwd, accountId: 'studio', permissionMode: 'acceptEdits', companionKey: null, companionThread: null };
      info.set(r.key, r); return { body: r };
    }
    if (p === '/api/chat/events') return { type: 'text/event-stream', body: `retry: 600000\n\nevent: hello\ndata: ${JSON.stringify(info.get(q.get('key')) || {})}\n\nevent: replayed\ndata: {}\n\n` };
    if (p === '/api/chat/history') {
      calls.push(Object.fromEntries(q));
      const reply = { body: q.get('cursor') ? { items: history.slice(0, 48), start: 0, cursor: null } : { items: history.slice(48), start: 48, cursor: 'older' } };
      return control.wait && q.get('id') === control.id ? control.wait.then(() => reply) : reply;
    }
    if (p === '/api/drafts') return { body: { drafts: [...drafts].map(([id, d]) => ({ id, at: d.at })) } };
    if (p === '/api/draft') {
      if (method === 'POST') { if (body.text.trim()) drafts.set(body.id, { text: body.text, at: body.at }); else drafts.delete(body.id); return { body: { ok: true } }; }
      return { body: drafts.get(q.get('id')) || { text: '', at: 0 } };
    }
    if (p === '/api/chat/send') return { body: { ok: true } };
    return work(p, q, body);
  };
  return { respond, drafts, calls, control };
}
async function waitFor(b, expr, ms = 12000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await b.eval(`return !!(${expr})`)) return true; await sleep(100); }
  const why = await b.eval(`const s = document.getElementById('cScroll'); return s ? { top: Math.round(s.scrollTop), h: s.scrollHeight, ch: s.clientHeight, ov: getComputedStyle(s).overflowY } : null`).catch(() => null);
  throw new Error(`Timed out waiting for ${expr} ${JSON.stringify(why)}`);
}
async function open(b, sid = id) { await b.eval(`await ChatUI.open({ sessionId: ${JSON.stringify(sid)} }); return 1`); await waitFor(b, '!ChatReading.holding()'); }
const place = n => `const s = scroller(), el = document.querySelector('[data-mid="read-${n}"] .md p'); s.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); s.scrollTop += el.getBoundingClientRect().top - s.getBoundingClientRect().top + 12; ChatReading.capture(); return el.getBoundingClientRect().top - s.getBoundingClientRect().top`;
const position = n => `const el = document.querySelector('[data-mid="read-${n}"] .md p'); return el ? el.getBoundingClientRect().top - scroller().getBoundingClientRect().top : null`;

module.exports = [{
  name: 'fresh Commander',
  async run(t) {
    const b = await t.open();
    await waitFor(b, "S.accounts.length && document.querySelector('#nav [data-cmdr]')");
    const menu = await b.eval(`
      S.org.commander = { accountId: S.accounts[0].id, sessionId: null, cwd: 'commander-dir' };
      renderNav();
      const row = document.querySelector('#nav [data-cmdr]');
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 50, clientY: 80 }));
      const has = [...document.querySelectorAll('#menu [role=menuitem]')].some(el => el.textContent.includes('Start a fresh Commander chat'));
      closeMenu();
      commanderSetup();
      const settings = !!document.querySelector('#cmdrForm [value="fresh"]');
      $('cmdrDlg').close();
      return { has, settings };
    `);
    t.check('right-click and settings offer a fresh Commander before its first message', menu.has && menu.settings, menu);
    const visible = await b.eval(`
      const raw = api;
      try {
        const commander = { key: 'live-commander', provider: 'claude', commander: true, state: 'ready', cwd: 'commander-dir', title: 'Commander' };
        S.org.commander.key = commander.key;
        api = async (p, body) => p === '/api/commander/open' ? commander : raw(p, body);
        await openCommander();
        const hasFresh = items => items.some(item => item.label === 'Start a fresh Commander chat');
        return { header: hasFresh(contextItems($c('cTitle'))), row: hasFresh(activityItems({ ...commander, source: 'app', phase: 'idle' })) };
      } finally { api = raw; }
    `);
    t.check('the open Commander header and chat list have the same fresh action', visible.header && visible.row, visible);
    const result = await b.eval(`
      const raw = api, requests = [];
      let release;
      api = async (p, body) => {
        if (p === '/api/commander/open') {
          requests.push(body.fresh);
          await new Promise(r => { release = r; });
          return { key: 'slow-commander', state: 'ready', cwd: 'commander-dir', title: 'Commander', provider: 'claude' };
        }
        if (p === '/api/chat/attach') return { key: body.key, title: body.key, state: 'ready', provider: 'claude' };
        return raw(p, body);
      };
      try {
        const opening = openCommander({ fresh: true });
        await ChatUI.openKey('other-chat');
        release(); await opening;
        return { requests, key: C.key, draft: $c('cText').value };
      } finally { api = raw; }
    `);
    t.check('a slow Commander launch cannot replace a later selection or put a prompt in it',
      result.requests[0] && result.key === 'other-chat' && !result.draft.includes('Look over my chats'), result);
  },
}, {
  name: 'chat selection consistency',
  async run(t) {
    const b = await t.open({ respond: p => p === '/api/chat/events'
      ? { type: 'text/event-stream', body: 'retry: 600000\n\nevent: replayed\ndata: {}\n\n' } : undefined });
    await waitFor(b, "findActivity('k-bard') && findActivity('k-brawl')");
    // Give each thread distinct messages and a live connection. Hold individual requests
    // at the API boundary so the order of clicks and responses is deterministic.
    await b.eval(`
      Look.set({ theme: 'studio-dark', mode: 'dark' });
      const raw = api;
      window.testChats = ['k-bard', 'k-brawl', 'k-nutrient'].map(k => ({ ...findActivity(k), state: 'ready', companionKey: null, crew: null }));
      window.sends = [];
      window.holdRequest = () => {
        let release, reached;
        const pending = new Promise(r => release = r), started = new Promise(r => reached = r);
        return { started, release, wait: () => { reached(); return pending; } };
      };
      api = async (url, body) => {
        if (url === '/api/chat/attach') {
          if (window.attachGate && body.key === testChats[1].key) await attachGate.wait();
          return testChats.find(x => x.key === body.key);
        }
        if (url.startsWith('/api/chat/history?')) {
          const sid = new URL(url, location.href).searchParams.get('id');
          if (window.historyGate && sid === testChats[1].sessionId) await historyGate.wait();
          if (sid === 'partner-history') { await partnerGate.wait(); throw new Error('Partner stopped'); }
          return { items: [{ kind: 'user', text: 'Transcript ' + sid, images: [], at: '2026-01-01T00:00:00Z' }], start: 0 };
        }
        if (url === '/api/chat/send') { sends.push({ key: body.key, text: body.text }); return {}; }
        return raw(url, body);
      };
      S.navFold.delete('open'); S.navFold.delete('focus');
      S.activity = testChats; renderNav();
      await ChatUI.openKey('k-bard');
      return 1;
    `);
    // A drag owns only its release click. Test both an immediate new press on another
    // row and the release of a cancelled drag after the pointer has stayed down.
    const drag = await b.eval(`
      const rail = $c('cRail'), row = key => rail.querySelector('[data-k="' + key + '"] .ri');
      window.testChatPointer = (target, type, y) => target.dispatchEvent(new PointerEvent(type,
        { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 4, clientY: y, detail: type === 'click' ? 1 : 0 }));
      const pointer = testChatPointer;
      // Observe clicks that get past the rail's capture handler without opening a chat.
      const stop = e => e.stopPropagation();
      rail.addEventListener('click', stop);
      try {
        const a = row('k-bard'), b = row('k-brawl');
        pointer(a, 'pointerdown', 100); pointer(a, 'pointermove', 110); pointer(a, 'pointerup', 110);
        const dragged = pointer(a, 'click', 110);
        pointer(b, 'pointerdown', 150); pointer(b, 'pointerup', 150);
        const next = pointer(b, 'click', 150);
        await new Promise(r => setTimeout(r, 500));
        const c = row('k-bard');
        pointer(c, 'pointerdown', 100); pointer(c, 'pointermove', 110);
        document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
        await new Promise(r => setTimeout(r, 550));
        const released = row('k-bard');
        pointer(released, 'pointerup', 100);
        return { dragged, next, cancelled: pointer(released, 'click', 100) };
      } finally { rail.removeEventListener('click', stop); }
    `);
    t.check('a drag suppresses its own release but accepts the next deliberate click immediately', !drag.dragged && drag.next, drag);
    t.check('releasing the mouse long after cancelling a drag cannot open the dragged chat', !drag.cancelled, drag);

    const navClick = await b.eval(`
      const nav = $('nav'), handle = nav.querySelector('[data-fold="open"]');
      const row = nav.querySelector('[data-navopen="k-brawl"]');
      const pointer = testChatPointer;
      const stop = e => e.stopPropagation();
      nav.addEventListener('click', stop, true);
      try {
        pointer(handle, 'pointerdown', 100); pointer(handle, 'pointermove', 110); pointer(handle, 'pointerup', 110);
        const dragged = pointer(handle, 'click', 110);
        pointer(row, 'pointerdown', 150); pointer(row, 'pointerup', 150);
        return { dragged, next: pointer(row, 'click', 150) };
      } finally { nav.removeEventListener('click', stop, true); }
    `);
    t.check('the sidebar accepts a new chat selection immediately after reordering', !navClick.dragged && navClick.next, navClick);
    await waitFor(b, '!NavDrag.d');

    const delayed = await b.eval(`
      const [a, b] = testChats;
      window.historyGate = holdRequest();
      const opening = ChatUI.openKey(b.key);
      await historyGate.started;
      const mid = { locked: !!$c('cText').closest('[inert]'), title: $c('cTitle').textContent,
        oldVisible: [...document.querySelectorAll('#cFeed, .c-ghost')].some(el => el.textContent.includes('Transcript ' + a.sessionId)) };
      $c('cText').value = 'Premature send';
      await sendMessage();
      $c('cText').value = '';
      historyGate.release(); await opening;
      return mid;
    `);
    t.check('the previous transcript is never shown under the new title', !delayed.oldVisible, delayed);
    t.check('the composer stays locked through the history request', delayed.locked, delayed);
    const sent = await b.eval(`
      $c('cText').value = 'For brawl'; await sendMessage();
      return { sends, visible: $c('cFeed').textContent.includes('Transcript ' + testChats[1].sessionId) };
    `);
    t.check('only the message sent after the selected transcript appeared was dispatched, to its key',
      sent.visible && sent.sends.length === 1 && sent.sends[0].key === 'k-brawl' && sent.sends[0].text === 'For brawl', sent);

    const reselect = await b.eval(`
      const [a, b] = testChats;
      await ChatUI.openKey(a.key);
      window.attachGate = holdRequest();
      const opening = ChatUI.openKey(b.key);
      await attachGate.started;
      const oldHidden = !$c('cFeed').checkVisibility({ visibilityProperty: true, opacityProperty: true });
      // A live status change redraws the sidebar during the switch.
      b.title += ' (updated)'; renderNav(); renderRail();
      const marks = [...document.querySelectorAll('#nav .nav-chat[aria-current="true"]')].map(x => x.dataset.navopen);
      const row = document.querySelector('#cRail [data-k="k-brawl"] .ri').getAttribute('aria-current');
      document.querySelector('#cRail [data-k="k-bard"] .ri').click();
      attachGate.release(); await opening;
      return { oldHidden, marks, row, key: C.key, title: $c('cTitle').textContent, transcript: $c('cFeed').textContent, locked: !!$c('cText').closest('[inert]'),
        right: C.key === a.key && $c('cTitle').textContent === a.title && $c('cFeed').textContent.includes('Transcript ' + a.sessionId) };
    `);
    t.check('selecting another thread hides the earlier conversation while waiting for its key',
      reselect.oldHidden, reselect);
    t.check('a status redraw keeps only the requested row marked in the sidebar and chat list',
      reselect.marks.length === 1 && reselect.marks[0] === 'k-brawl' && reselect.row === 'true', reselect);
    t.check('clicking back to the original rail row cancels a pending switch', reselect.right && !reselect.locked, reselect);

    const late = await b.eval(`
      const [a, b] = testChats;
      window.partnerGate = holdRequest();
      a.crew = { threads: { codex: 'partner-history' } };
      const opening = ChatUI.openKey(a.key);
      await partnerGate.started;
      await ChatUI.openKey(b.key);
      partnerGate.release(); await opening;
      a.crew = null;
      return { text: $c('cFeed').textContent, current: $c('cFeed').textContent.includes('Transcript ' + b.sessionId),
        stale: $c('cFeed').textContent.includes('Transcript ' + a.sessionId) };
    `);
    t.check('a late partner history error cannot insert the previous conversation into this one', late.current && !late.stale, late);

    const unlisted = await b.eval(`
      const [a, b] = testChats;
      await ChatUI.openKey(a.key);
      S.activity = [a]; window.attachGate = holdRequest();
      const opening = ChatUI.openKey(b.key);
      await attachGate.started;
      const locked = !!$c('cText').closest('[inert]');
      attachGate.release(); await opening; S.activity = testChats;
      return { locked, key: C.key };
    `);
    t.check('an unlisted chat opened from a link also locks the previous composer',
      unlisted.locked && unlisted.key === 'k-brawl', unlisted);

    const stream = await b.eval(`
      const [a, b] = testChats, old = C.es;
      await ChatUI.openKey(a.key);
      old.fire('hello', JSON.stringify(b));
      return { key: C.key, session: ChatUI.sessionId(), expected: a.sessionId, attached: C.info.key };
    `);
    t.check('a delayed stream greeting cannot replace the selected session or draft identity',
      stream.session === stream.expected && stream.attached === 'k-bard', stream);

    const steps = await b.eval(`
      const list = railOpen().filter(x => x.source === 'app');
      await ChatUI.openKey(list[0].key);
      const oldApi = api, g = holdRequest();
      let next = 0;
      api = async (url, body) => {
        if (url === '/api/chat/attach' && body.key === list[1].key) { next++; await g.wait(); }
        return oldApi(url, body);
      };
      const p = switchRail(1); await g.started;
      const q = switchRail(1);
      g.release(); await Promise.all([p, q]); api = oldApi;
      return { next, actual: C.key, expected: list[2].key };
    `);
    t.check('two quick keyboard steps advance twice without reloading the same chat',
      steps.actual === steps.expected && steps.next === 1, steps);

    const confirmed = await b.eval(`
      const [a, b] = testChats;
      await ChatUI.openKey(a.key);
      const originalChoice = appChoice, g = holdRequest(), before = sends.length;
      C.comps.codex = C.comp = { key: 'partner', provider: 'codex', state: 'busy' };
      appChoice = async () => { await g.wait(); return 'now'; };
      try {
        $c('cText').value = 'Reply meant for bard';
        const send = sendMessage();
        await Promise.race([g.started, send]);
        window.attachGate = holdRequest();
        const open = ChatUI.openKey(b.key);
        await attachGate.started;
        g.release(); await send;
        attachGate.release(); await open;
        return { sent: sends.slice(before), key: C.key, draft: $c('cText').value };
      } finally { appChoice = originalChoice; }
    `);
    t.check('confirming a previous chat’s reply during a switch cannot send or move the text',
      !confirmed.sent.length && confirmed.key === 'k-brawl' && !confirmed.draft, confirmed);

    const failed = await b.eval(`
      const [a] = testChats, raw = api;
      $c('cText').value = 'Keep this draft';
      api = async (url, body) => { if (url === '/api/chat/attach') throw new Error('No longer running'); return raw(url, body); };
      try { await ChatUI.openKey(a.key); } catch {} finally { api = raw; }
      return { key: C.key, locked: !!$c('cText').closest('[inert]'), draft: $c('cText').value,
        row: document.querySelector('#cRail [aria-current=true]')?.closest('[data-k]')?.dataset.k };
    `);
    t.check('a failed switch restores the original selection, draft and composer',
      failed.key === 'k-brawl' && failed.row === 'k-brawl' && !failed.locked && failed.draft === 'Keep this draft', failed);

    const offline = await b.eval(`
      const [a, b] = testChats, raw = api, g = holdRequest();
      api = async (url, body) => {
        if (url === '/api/chat/send') { await g.wait(); throw Object.assign(new Error('Offline'), { offline: true }); }
        return raw(url, body);
      };
      try {
        const send = sendMessage(); await g.started;
        await ChatUI.openKey(a.key);
        g.release(); await send;
        const queued = outboxAll().find(m => m.text === 'Keep this draft');
        return { queued, correct: queued && queued.key === b.key && queued.sessionId === b.sessionId && queued.title === b.title,
          leaked: $c('cFeed').textContent.includes('Keep this draft') };
      } finally { api = raw; store('outbox', '[]'); }
    `);
    t.check('a send that goes offline after switching is queued only for the original thread',
      offline.correct && !offline.leaked, offline);

    const fromHistory = await b.eval(`
      const [a, b] = testChats, raw = api, g = holdRequest();
      api = async (url, body) => {
        if (url === '/api/chat/open' && body.sessionId === b.sessionId) { await g.wait(); return b; }
        return raw(url, body);
      };
      try {
        const open = ChatUI.open({ sessionId: b.sessionId, initialText: 'Only for brawl' });
        await g.started;
        const waiting = { locked: !!$c('cText').closest('[inert]'),
          row: document.querySelector('#nav .nav-chat[aria-current=true]')?.dataset.navopen };
        await ChatUI.openKey(a.key);
        g.release(); await open;
        return { ...waiting, key: C.key, draft: $c('cText').value, title: $c('cTitle').textContent };
      } finally { api = raw; }
    `);
    t.check('opening saved history selects its live row and cannot put its prompt into a later selection',
      fromHistory.locked && fromHistory.row === 'k-brawl' && fromHistory.key === 'k-bard' && fromHistory.draft !== 'Only for brawl', fromHistory);

    const mismatch = await b.eval(`
      const [a, b, c] = testChats, raw = api;
      api = async (url, body) => url === '/api/chat/attach' ? c : raw(url, body);
      let rejected = false;
      try { await ChatUI.openKey(b.key); } catch { rejected = true; } finally { api = raw; }
      return { rejected, key: C.key, title: $c('cTitle').textContent, original: $c('cFeed').textContent.includes('Transcript ' + a.sessionId) };
    `);
    t.check('a response for the wrong chat key is rejected before changing the conversation',
      mismatch.rejected && mismatch.key === 'k-bard' && mismatch.original, mismatch);

    const account = await b.eval(`
      const [a, b] = testChats, raw = api, g = holdRequest();
      api = async (url, body) => {
        if (url === '/api/chat/stop') { await g.wait(); return {}; }
        if (url === '/api/chat/open') return a;
        return raw(url, body);
      };
      try {
        await ChatUI.openKey(a.key);
        const switching = continueAs(S.accounts[0].id, { outOfUsage: false });
        await g.started; await ChatUI.openKey(b.key); g.release(); await switching;
        return { key: C.key, correct: $c('cFeed').textContent.includes('Transcript ' + b.sessionId) };
      } finally { api = raw; }
    `);
    t.check('finishing an account switch cannot reopen a chat the user left',
      account.key === 'k-brawl' && account.correct, account);

    const watchPoll = await b.eval(`
      const [a, b] = testChats, raw = api, poll = holdRequest();
      const motion = Local.motion;
      Local.motion = false; applyMotion();
      try {
        await ChatUI.watch({ sessionId: a.sessionId });
        clearInterval(C.watchTimer);
        api = async (url, body) => {
          if (url.startsWith('/api/chat/history?')) {
            await poll.wait();
            return { items: [{ kind: 'user', text: 'Late watched message', images: [] }], start: 0 };
          }
          return raw(url, body);
        };
        const refresh = refreshWatch();
        await poll.started;
        window.attachGate = holdRequest();
        const opening = ChatUI.openKey(b.key);
        await attachGate.started;
        poll.release(); await refresh;
        const hidden = !$c('cFeed').checkVisibility({ visibilityProperty: true, opacityProperty: true });
        api = raw; attachGate.release(); await opening;
        return { hidden, key: C.key };
      } finally { api = raw; Local.motion = motion; applyMotion(); }
    `);
    t.check('a watch refresh cannot reveal an old transcript during a switch with motion off',
      watchPoll.hidden && watchPoll.key === 'k-brawl', watchPoll);

    const shared = await b.eval(`
      const [a, b] = testChats, choose = appChoice, before = S.activity;
      const got = { text: 'Share only with brawl', images: [] };
      try {
        ChatUI.close(true);
        S.activity = [b, a];
        appChoice = async () => 'c0';
        window.attachGate = holdRequest();
        const sharing = deliverShare(got);
        await attachGate.started;
        await ChatUI.openKey(a.key);
        attachGate.release(); await sharing;
        await new Promise(r => setTimeout(r, 500));
        const late = { key: C.key, kept: Share.pending === got, draft: $c('cText').value };
        window.attachGate = holdRequest();
        const opening = ChatUI.openKey(b.key);
        await attachGate.started;
        const incoming = { text: 'Arrived while switching', images: [] };
        await deliverShare(incoming);
        const during = { kept: Share.pending === incoming, draft: $c('cText').value };
        attachGate.release(); await opening;
        await retryShare(incoming);
        return { late, during, retried: C.key === b.key && $c('cText').value.includes(incoming.text) && !Share.pending };
      } finally { appChoice = choose; S.activity = before; }
    `);
    t.check('shared text stays available for retry when the chosen chat is overtaken',
      shared.late.key === 'k-bard' && shared.late.kept && !shared.late.draft.includes('Share only with brawl'), shared);
    t.check('a share arriving mid-switch leaves the old draft alone and can be retried in the new chat',
      shared.during.kept && !shared.during.draft.includes('Arrived while switching') && shared.retried, shared);

    const fresh = await b.eval(`
      const choose = appChoice, before = S.activity, raw = api, account = roomierAccount;
      try {
        ChatUI.close(true); S.activity = [];
        appChoice = async () => 'new';
        roomierAccount = async () => null;
        api = async (url, body) => url === '/api/chat/open'
          ? { ...testChats[0], key: 'new-share', sessionId: null, title: 'New chat' } : raw(url, body);
        await deliverShare({ text: 'Only for a brand new chat', images: [] });
        return { key: C.key, draft: $c('cText').value, kept: !!Share.pending };
      } finally { appChoice = choose; S.activity = before; api = raw; roomierAccount = account; }
    `);
    t.check('a share explicitly addressed to a new chat reaches that new composer',
      fresh.key === 'new-share' && fresh.draft.includes('Only for a brand new chat') && !fresh.kept, fresh);

    const restart = await b.eval(`
      const [a, b] = testChats, raw = api;
      ChatUI.close(true);
      restartReturn(JSON.stringify({ at: Date.now(), chat: a.sessionId, view: 'hub' }));
      api = async (url, body) => url === '/api/chat/open' ? a : raw(url, body);
      try {
        backFromRestart();
        await ChatUI.openKey(b.key);
        await new Promise(r => setTimeout(r, 800));
        return { key: C.key, correct: $c('cFeed').textContent.includes('Transcript ' + b.sessionId) };
      } finally { api = raw; }
    `);
    t.check('a delayed restart restore respects the chat selected during startup',
      restart.key === 'k-brawl' && restart.correct, restart);
  },
}, {
  name: 'chat reading position',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    t.check('reading-place script is loaded by the app', await b.eval('return !!window.ChatReading'));
    await open(b);
    t.check('a first visit opens at Latest', await b.eval('return nearBottom()'));
    await b.eval('await loadEarlier(); return 1');
    const at = await b.eval(place(8));
    await open(b, second);
    await b.eval(place(28));
    const before = f.calls.length;
    await open(b);
    let restored = await b.eval(position(8));
    t.check('returning loads earlier history and restores the same paragraph', restored !== null && Math.abs(restored - at) < 3, { at, restored });
    t.check('restoration fetched the missing page', f.calls.slice(before).some(q => q.cursor === 'older'));
    t.check('Latest is available while reading earlier messages', await b.eval('return !nearBottom() && !document.getElementById("cJump").hidden'));
    await t.shot(b, 'remembered-paragraph');
    await b.eval('ChatUI.close(); return 1');
    await b.send('Page.reload'); await b.settled(3000);
    await open(b);
    restored = await b.eval(position(8));
    t.check('the reading place survives reloading the app', restored !== null && Math.abs(restored - at) < 3, restored);
    // A resized window changes paragraph wrapping; the same paragraph remains at the reading line.
    await b.eval('ChatUI.close(); return 1');
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1050, height: 700, deviceScaleFactor: 1, mobile: false });
    await open(b);
    restored = await b.eval(position(8));
    t.check('changing window size keeps the paragraph, not an old pixel offset', restored !== null && Math.abs(restored - at) < 3, restored);
    await b.eval('jumpLatest(); return 1'); await waitFor(b, 'nearBottom()');
    await open(b, second);
    const savedPlace = await b.eval(`return Object.values(JSON.parse(localStorage.getItem('chat-reading-v1') || '{}')).sort((x, y) => y.at - x.at).slice(0, 2)`);
    await open(b);
    // (A long chat finishes drawing what comes into view over a few frames, and goes the rest of the way to its end.)
    const atLatest = await waitFor(b, 'nearBottom()', 3000).catch(() => false);
    t.check('Latest becomes the saved position after using it', atLatest, await b.eval(`const s = document.getElementById('cScroll'); return { top: Math.round(s.scrollTop), h: s.scrollHeight, ch: s.clientHeight, saved: ${JSON.stringify(JSON.stringify(savedPlace))} }`));
    await open(b, second);
    const other = await b.eval(position(28));
    t.check('each conversation keeps its own reading place', other !== null && Math.abs(other + 12) < 3, other);
    // A delayed correction must release as soon as the person scrolls elsewhere.
    await b.eval('ChatUI.close(); return 1');
    await b.eval(`await ChatUI.open({ sessionId: ${JSON.stringify(second)} }); return 1`);
    const manual = await b.eval(place(30)); await sleep(2100);
    t.check('manual scrolling cancels late restoration corrections', Math.abs((await b.eval(position(30))) - manual) < 3);
    // A read-only terminal view shares the same conversation's reading place.
    await b.eval(`await ChatUI.watch({ sessionId: ${JSON.stringify(second)}, source: 'terminal' }); return 1`);
    await waitFor(b, '!ChatReading.holding()');
    t.check('watching the same chat restores its reading place too', Math.abs((await b.eval(position(30))) - manual) < 3);
    const codex = demo.ID['c-harvest'];
    await open(b, codex); const cxAt = await b.eval(place(28));
    await open(b); await open(b, codex);
    t.check('Codex chats restore their own reading place', Math.abs((await b.eval(position(28))) - cxAt) < 3 && await b.eval('return C.provider === "codex"'));
    // Another window's newly saved conversation must survive this window saving its own.
    await b.eval(`const places = JSON.parse(store('chat-reading-v1')); places['claude:other-window'] = { bottom: true, at: Date.now() }; store('chat-reading-v1', JSON.stringify(places)); ChatReading.capture(); return 1`);
    t.check('saving preserves reading places from another app window', await b.eval(`return !!JSON.parse(store('chat-reading-v1'))['claude:other-window']`));
    f.control.id = id; let release;
    f.control.wait = new Promise(r => { release = r; });
    await b.eval(`window.pendingRead = ChatUI.open({ sessionId: ${JSON.stringify(id)} }); return 1`);
    await waitFor(b, `C.sessionId === ${JSON.stringify(id)}`);
    await open(b, second);
    const currentAt = await b.eval(position(30));
    release(); f.control.wait = null; await b.eval('await pendingRead; return 1');
    t.check('a late history response cannot move the chat opened after it', await b.eval(`return C.sessionId === ${JSON.stringify(second)}`) && Math.abs((await b.eval(position(30))) - currentAt) < 3);
  },
}, {
  name: 'switch back',
  async run(t) {
    const b = await t.open({ respond: p => p === '/api/chat/events'
      ? { type: 'text/event-stream', body: 'retry: 600000\n\nevent: replayed\ndata: {}\n\n' } : undefined });
    await waitFor(b, "findActivity('k-bard') && findActivity('k-brawl') && findActivity('k-nutrient')");
    await b.eval(`
      const raw = api;
      window.visits = ['k-bard', 'k-brawl', 'k-nutrient'].map(key => ({ ...findActivity(key), state: 'ready', companionKey: null, crew: null }));
      S.activity = visits;
      window.attached = [];
      api = async (path, body) => {
        if (path === '/api/chat/attach') {
          attached.push(body.key);
          if (body.key === 'gone') throw Error('No longer available');
          return visits.find(x => x.key === body.key);
        }
        if (path.startsWith('/api/chat/history?')) return { items: [], start: 0 };
        return raw(path, body);
      };
      await ChatUI.openKey(visits[0].key); await ChatUI.openKey(visits[1].key);
      return 1`);
    const previous = () => b.key('0', 'Digit0', 48, 1);
    const current = async key => {
      try { await waitFor(b, `C.key === '${key}' && !C.switching`, 3000); return true; } catch { return false; }
    };
    const goBack = await b.eval(`return palItems('switch back').find(x => x.t === 'Switch back')?.s || ''`);
    t.check('the command menu names the previous chat and shortcut', /bard/i.test(goBack) && /Alt.*0/.test(goBack), goBack);
    await b.eval(`const box = document.getElementById('cText'); box.focus(); box.value = 'Keep this line'; box.dispatchEvent(new Event('input', { bubbles: true })); return 1`);
    await previous();
    t.check('Alt+0 returns to the last visited chat, regardless of rail order', await current('k-bard'));
    await previous();
    t.check('a second press returns with the unsent text', await current('k-brawl') && await b.eval(`return document.getElementById('cText').value === 'Keep this line'`));
    await b.eval(`openAcctPop(); return 1`);
    await previous();
    await sleep(200);
    t.check('the account chooser keeps keyboard focus', await b.eval(`return C.key === 'k-brawl' && !document.getElementById('acctPop').hidden`));
    await b.eval('closeAcctPop(); return 1');
    await b.eval(`await ChatUI.openKey('k-nutrient'); openShortcuts(); return 1`);
    await previous();
    t.check('the shortcut stays out of dialogs and is listed in keyboard help', await b.eval(`return C.key === 'k-nutrient' && /Alt 0/.test(document.getElementById('keysDlg').innerText)`));
    await b.eval(`document.getElementById('keysDlg').close(); S.activity = [visits[0], visits[2]]; return 1`);
    await previous();
    t.check('a closed chat is skipped without reopening it', await current('k-bard'));
    const stale = await b.eval(`
      const action = palItems('switch back').find(x => x.t === 'Switch back'), n = attached.length;
      S.activity = [visits[0]];
      if (action) await action.run();
      return !!action && attached.length === n && !palItems('switch back').some(x => x.t === 'Switch back')`);
    t.check('an outdated menu command cannot open a different chat', stale);
  },
}, {
  name: 'scaled navigation',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond, width: 1680, height: 900 });
    await open(b);
    await b.eval(`
      await loadEarlier();
      ChatBookmarks.items(document.querySelector('[data-mid="read-5"]'))[0].run();
      $('bookmarkEdit').querySelector('form').requestSubmit();
      return 1;`);
    await waitFor(b, "!$('bookmarkEdit')?.open");
    for (const ui of [140, 75]) {
      await b.eval(`Look.set({ theme: 'studio-dark', ui: ${ui}, text: 110 }); await document.fonts.ready; return 1;`);
      await sleep(500);
      const result = await b.eval(`
        const s = scroller(), map = $('cMap');
        toBottom(); drawMap();
        const marks = [...map.querySelectorAll('[data-i]')].map(el => el.getBoundingClientRect().top - map.getBoundingClientRect().top);
        const length = map.getBoundingClientRect().height;
        openFind('Part 5');
        const sr = s.getBoundingClientRect(), match = Find.hits[Find.i]?.getBoundingClientRect();
        const dist = match ? Math.round(match.top - sr.top) : null;
        closeFind(); toBottom(); ChatBookmarks.show(); $('bookmarks').querySelector('[data-bm-jump]').click();
        return { dist, height: sr.height, first: Math.round(Math.min(...marks)), last: Math.round(Math.max(...marks)), length, scale: uiScale() };`);
      t.check(`${ui}% Find scrolls the actual match into view`, result.dist > 0 && result.dist < result.height - 8, result);
      t.check(`${ui}% position markers stay on the map from top to bottom`, result.length > 0 && result.first >= -2 && result.first < result.length * 0.1 && result.last < result.length + 2, result);
      await waitFor(b, `document.querySelector('[data-mid="read-5"].bookmark-target')`);
      await sleep(250);
      const top = await b.eval(`return Math.round(document.querySelector('[data-mid="read-5"]').getBoundingClientRect().top - scroller().getBoundingClientRect().top);`);
      t.check(`${ui}% the bookmark lands just below the top of the conversation`, top >= 34 && top < 92, top);
      const latest = await b.eval(`const r = $('cJump').getBoundingClientRect();
        return { gap: Math.round(r.top - scroller().getBoundingClientRect().bottom), height: r.height };`);
      t.check(`${ui}% Latest leaves every visible message action reachable`, latest.gap >= 0 && latest.height >= 24, latest);
    }
  },
}, {
  name: 'message bookmarks',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond, width: 1200, height: 780 });
    await open(b);
    const action = await b.eval(`await loadEarlier();
      const more = document.querySelector('[data-mid="read-5"]').closest('.turn').querySelector('[data-c="turnmore"]');
      more.click();
      const el = [...$('menu').querySelectorAll('[role="menuitem"]')].find(x => x.textContent.includes('Bookmark'));
      el?.click(); return !!el;`);
    t.check('the reply menu offers a bookmark', action);
    if (!action) return;
    await waitFor(b, "$('bookmarkEdit')?.open");
    t.check('the suggested label comes from the selected reply', await b.eval(`return $('bookmarkName').value.startsWith('Part 5')`));
    await b.eval(`$('bookmarkName').value = 'Map notes <b>with markup</b>'; $('bookmarkEdit').querySelector('form').requestSubmit(); return 1`);
    await waitFor(b, "!$('bookmarkEdit')?.open");
    const storage = await b.eval(`const x = localStorage.getItem('message-bookmarks'); toBottom(); ChatReading.capture(); return x;`);
    t.check('bookmarks store a label and position without saving the rest of the reply', storage?.includes('Map notes') && !storage.includes('Paragraph 3.'), storage);
    await open(b, second);
    const calls = f.calls.length;
    await b.eval(`S.prefs.openIn = 'terminal'; S.live = {}; S.running = {}; openPalette('Message bookmarks'); return 1`);
    await b.key('Enter', 'Enter', 13);
    await waitFor(b, "$('bookmarks')?.open");
    t.check('the list opens from Ctrl+K, escapes labels and has keyboard focus', await b.eval(`return $('bookmarks').textContent.includes('<b>with markup</b>') && document.activeElement.id === 'bookmarkQuery'`));
    await t.shot(b, 'list');
    await b.eval(`$('bookmarkQuery').value = 'map notes'; $('bookmarkQuery').dispatchEvent(new Event('input')); return 1`);
    await b.key('Enter', 'Enter', 13);
    await waitFor(b, `C.sessionId === ${JSON.stringify(id)} && document.querySelector('[data-mid="read-5"].bookmark-target')`);
    await sleep(600);
    const at = await b.eval(position(5));
    t.check('opening a bookmark returns to the right chat and fetches the exact earlier page', f.calls.slice(calls).some(x => x.cursor === 'older') && at !== null && at > -15 && at < 280, { at, calls: f.calls.slice(calls) });
    await t.shot(b, 'jump');
    const edit = await b.eval(`const p = document.querySelector('[data-mid="read-5"] .md p');
      const item = chatContextItems(p, {}).find(x => /Edit bookmark/.test(x.label)); item?.run(); return !!item`);
    t.check('the original reply can rename the same bookmark', edit);
    await b.eval(`$('bookmarkName').value = 'Revised label'; $('bookmarkEdit').querySelector('form').requestSubmit(); return 1`);
    await waitFor(b, "!$('bookmarkEdit')?.open");
    await b.eval(`ChatBookmarks.show(); return 1`);
    const totals = await b.eval(`return [$('bookmarks').querySelectorAll('[data-bm-jump]').length, $('bookmarks').textContent.includes('Revised label')]`);
    t.check('renaming never duplicates a bookmark', totals[0] === 1 && totals[1], totals);
    await b.clickOn('[data-bm-delete]');
    t.check('removing the last bookmark clears the saved label', await b.eval(`return !localStorage.getItem('message-bookmarks')`));
    const undo = await b.eval(`const el = $('bookmarks').querySelector('[data-bm-undo]:not([hidden])'); el?.click(); return !!el && !!$('bookmarks').querySelector('[data-bm-jump]')`);
    t.check('undo stays reachable inside the open dialog and restores the bookmark', undo);
  },
}, {
  name: 'bookmark navigation',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond, width: 375, height: 760, mobile: true });
    await open(b);
    const saved = await b.eval(`const el = document.querySelector('.umsg[data-item$="read-user-25"]');
      const item = chatContextItems(el, {}).find(x => /Bookmark/.test(x.label));
      if (!item) return false;
      item.run(); $('bookmarkName').value = 'Question on the phone';
      $('bookmarkEdit').querySelector('form').requestSubmit(); return true`);
    t.check('your own message can be bookmarked on a phone', saved);
    if (!saved) return;
    await b.eval(`
      const el = document.querySelector('.umsg[data-item$="read-user-25"]');
      const c = document.createElement('div'); c.className = 'chapter-fold'; c._nodes = document.createDocumentFragment();
      el.before(c); c._nodes.appendChild(el);
      ChatBookmarks.show(); return 1`);
    await sleep(300);
    const fits = await b.eval(`const d = $('bookmarks'); return d.clientWidth >= d.scrollWidth && d.getBoundingClientRect().right <= innerWidth && d.querySelector('[data-bm-delete]').getBoundingClientRect().bottom <= innerHeight`);
    t.check('phone layout fits the search, label and actions', fits);
    await t.shot(b, 'phone');
    await b.clickOn('[data-bm-jump]');
    await waitFor(b, "document.querySelector('.umsg.bookmark-target')");
    t.check('jumping opens the folded chapter containing the bookmarked message', await b.eval(`return document.querySelector('.umsg.bookmark-target').dataset.item.endsWith('read-user-25')`));
    t.check('the phone’s Latest button clears the message area', await b.eval(`return $('cJump').getBoundingClientRect().top >= scroller().getBoundingClientRect().bottom - 1`));
    const later = await b.eval(`const msg = document.querySelector('.umsg[data-item$="read-user-25"]');
      const id = msg.dataset.item; delete msg.dataset.item;
      const live = ChatReading.identity(msg);
      msg.dataset.item = id;
      return ChatReading.locate(live) === msg;`);
    t.check('a live message remains findable when replay adds its history id', later);
  },
}, {
  name: 'draft recovery',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    await open(b);
    const state = await b.eval(`
      const k = 'draft:new:' + C.provider + ':' + C.info.cwd;
      localStorage.setItem(k, 'Separate new conversation');
      localStorage.setItem(k + ':at', '10');
      const text = $('cText');
      text.value = 'Saved even on a quick exit'; text.dispatchEvent(new Event('input', { bubbles: true }));
      window.dispatchEvent(new Event('pagehide'));
      const saved = localStorage.getItem(draftKey());
      text.value = ''; clearDraft();
      return { saved, keep: localStorage.getItem(k), time: localStorage.getItem(k + ':at'), listed: ChatDrafts.items().some(x => x.id === k) }`);
    t.check('leaving during the debounce saves the last keystrokes immediately', state.saved === 'Saved even on a quick exit', state);
    t.check('sending in one chat keeps a separate draft for the same project', state.keep === 'Separate new conversation' && state.time === '10' && state.listed, state);
    const late = await b.eval(`
      const real = api; let finish;
      try {
        api = () => new Promise(r => { finish = r; });
        restoreDraft();
        const text = $('cText');
        for (const value of ['new', '']) { text.value = value; text.dispatchEvent(new Event('input', { bubbles: true })); }
        finish({ text: 'Older than the edit', at: Date.now() - 1000 });
        await Promise.resolve();
        return text.value;
      } finally { api = real; }`);
    t.check('a delayed restore leaves the box empty after you type and erase', late === '', late);
  },
}, {
  name: 'assigned draft',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    await open(b);
    const values = await b.eval(`
      const sid = C.sessionId, text = $('cText'), results = [];
      C.provider = 'codex';
      for (const other of [false, true]) {
        C.sessionId = null;
        text.value = 'First message'; text.dispatchEvent(new Event('input', { bubbles: true })); flushDraft();
        const provisional = draftKey(), at = Number(localStorage.getItem(provisional + ':at'));
        C.sessionId = sid;
        if (other) { localStorage.setItem(provisional, 'Separate chat'); localStorage.setItem(provisional + ':at', String(at + 10)); }
        await sendMessage(); results.push(localStorage.getItem(provisional));
      }
      return results;`);
    t.check('an ID assigned before sending retires exactly the provisional draft', values[0] === null && values[1] === 'Separate chat', values);
  },
}, {
  name: 'outbox drafts',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    f.drafts.set(id, { text: 'Saved before going offline', at: 12345 });
    await open(b);
    await waitFor(b, "$('cText').value === 'Saved before going offline'");
    const result = await b.eval(`
      const raw = api, id = C.sessionId; let online = false, replay, offlineClear = false;
      try {
        api = async (p, body) => {
          if (!online && (p === '/api/draft' || p === '/api/chat/send')) {
            if (p === '/api/draft') offlineClear = true;
            throw Object.assign(Error('Offline'), { offline: true });
          }
          if (p === '/api/chat/send') {
            replay = body;
            if (body.draftAt === 12345 && body.draftId === id) await raw('/api/draft', { id, at: 12345, text: '' });
            return { ok: true };
          }
          return raw(p, body);
        };
        await sendMessage(); online = true; await outboxFlush();
        restoreDraft(); await new Promise(r => setTimeout(r, 150));
        return { offlineClear, replay, box: $('cText').value, pending: outboxAll().length };
      } finally { api = raw; }`);
    t.check('a lost clear is retried with the sent draft’s timestamp and identity', result.offlineClear && result.replay.draftId === id && result.replay.draftAt === 12345, result);
    t.check('a message delivered on reconnect stays out of the composer', !result.box && !result.pending, result);
  },
}, {
  name: 'outbox recovery',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    await open(b);
    const result = await b.eval(`
      const real = api, box = $('cText'), calls = [];
      const offline = () => { throw Object.assign(new Error('Connection lost'), { offline: true }); };
      const type = text => { box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); flushDraft(); };
      try {
        api = async (p, body) => {
          if (p !== '/api/chat/send') return real(p, body);
          calls.push(body);
          if (calls.length === 1) offline();
          throw new Error('This chat closed.');
        };
        type('First message'); await sendMessage();
        type('A newer draft'); await outboxFlush(); await outboxFlush();
        const results = { first: calls[0].clientMessageId, retry: calls[1]?.clientMessageId, count: calls.length,
          kept: outboxAll().some(m => m.text === 'First message' && m.error), draft: localStorage.getItem(draftKey()),
          card: $('cFeed').querySelector('.outbox-msg')?.textContent };
        api = async (p, body) => p === '/api/chat/send' ? offline() : real(p, body);
        const messages = Array.from({ length: 30 }, (_, i) => ({ key: 'older', text: 'Queued ' + i, at: i + 1 }));
        store('outbox', JSON.stringify(messages));
        type('Keep this in my composer');
        try { await sendMessage(); } catch (err) { results.full = err.message; }
        results.firstKept = outboxAll()[0].text; results.box = box.value;
        store('outbox', '[]');
        const write = Storage.prototype.setItem;
        try {
          Storage.prototype.setItem = function(k, v) { if (k === 'outbox') throw new Error('Full'); return write.call(this, k, v); };
          type('Keep this too');
          try { await sendMessage(); } catch (err) { results.quota = err.message; }
          results.after = box.value;
        } finally { Storage.prototype.setItem = write; }
        return results;
      } finally { api = real; }`);
    t.check('retries keep the same delivery ID after a lost response', result.first && result.first === result.retry, result);
    t.check('a closed chat leaves the message in the outbox for review without retrying again', result.count === 2 && result.kept && /review/i.test(result.card || ''), result);
    t.check('an existing draft survives a failed delivery', result.draft === 'A newer draft', result);
    t.check('a full outbox keeps all 30 entries and the new text in the composer', result.firstKept === 'Queued 0' && result.box === 'Keep this in my composer' && /full/i.test(result.full || ''), result);
    t.check('storage errors leave the message available to copy', result.after === 'Keep this too' && /outbox/i.test(result.quota || ''), result);
  },
}, {
  name: 'outbox controls',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond, mobile: true, width: 390, height: 844 });
    await open(b);
    const has = await b.eval(`
      const real = api;
      window.outCalls = [];
      api = async (p, body) => {
        if (p !== '/api/chat/send') return real(p, body);
        if (!window.outOnline) throw Object.assign(new Error('Offline'), { offline: true });
        outCalls.push(body); return { ok: true };
      };
      const text = $('cText');
      for (const value of ['The first one', 'A second <b>plain</b> message']) {
        text.value = value; text.dispatchEvent(new Event('input', { bubbles: true })); await sendMessage();
      }
      return !!document.querySelector('.outbox-msg [data-outbox-open]');`);
    t.check('waiting messages have a visible Outbox action', has);
    if (!has) return;
    await b.clickOn('.outbox-msg [data-outbox-open]');
    await waitFor(b, "$('chatOutbox')?.open");
    const fits = await b.eval(`
      const d = $('chatOutbox'), r = d.getBoundingClientRect();
      return d.querySelectorAll('[data-ob-id]').length === 2 && r.left >= 0 && r.right <= innerWidth + 1 && d.scrollWidth <= d.clientWidth + 1 && d.textContent.includes('<b>plain</b>');`);
    t.check('both messages fit a phone and their text is shown literally', fits);
    const touch = await b.eval("return Math.min(...[...document.querySelectorAll('#chatOutbox .ob-actions button')].map(b => b.getBoundingClientRect().height))");
    t.check('outbox controls have room for a fingertip', touch >= 40, touch);
    await t.shot(b, 'outbox');
    await b.clickOn('#chatOutbox [data-ob-action="pause"]');
    await waitFor(b, "outboxAll()[0]?.paused");
    const paused = await b.eval(`window.outOnline = true; await outboxFlush(); return { text: outCalls.map(m => m.text), held: outboxAll().map(m => m.text) };`);
    t.check('only the unpaused message sends on reconnect', paused.text.length === 1 && paused.text[0].startsWith('A second') && paused.held[0] === 'The first one', paused);
    await b.clickOn('#chatOutbox [data-ob-action="resume"]');
    await waitFor(b, "outCalls.length === 2 && !outboxAll().length");
    t.check('resuming delivers the held message once and removes its card', await b.eval("return outCalls[1].text === 'The first one' && !$('cFeed').querySelector('.outbox-msg')"));
    const removed = await b.eval(`
      const confirm = appConfirm, copy = copyText;
      let ok = false, copied;
      try {
        appConfirm = async () => ok; copyText = async value => { copied = value; };
        await outboxAdd({ key: C.key, sessionId: C.sessionId, text: 'Keep for later', at: Date.now(), clientMessageId: outboxId(), error: 'Chat closed' });
        const click = key => document.querySelector('#chatOutbox [data-ob-action=' + key + ']').click();
        click('copy'); click('remove'); await new Promise(r => setTimeout(r, 50));
        const kept = outboxAll().length;
        ok = true; click('remove'); await new Promise(r => setTimeout(r, 100));
        return { copied, kept, now: outboxAll().length, sent: outCalls.length };
      } finally { appConfirm = confirm; copyText = copy; }`);
    t.check('copy leaves the message in place and remove requires confirmation', removed.copied === 'Keep for later' && removed.kept === 1 && !removed.now && removed.sent === 2, removed);
  },
}, {
  name: 'outbox windows',
  async run(t) {
    const b = await t.open();
    const result = await b.eval(`
      const frame = document.createElement('iframe'), raw = api, calls = [];
      frame.hidden = true; document.body.appendChild(frame);
      const child = frame.contentWindow, script = frame.contentDocument.createElement('script');
      child.$ = () => null; child.toast = () => {}; child.C = { key: null };
      child.api = api = async (p, body) => {
        if (p !== '/api/chat/send') return raw(p, body);
        calls.push(body); await new Promise(r => setTimeout(r, 50)); return { ok: true };
      };
      try {
        await new Promise((resolve, reject) => {
          script.onload = resolve; script.onerror = () => reject(Error('Loading the second outbox'));
          script.src = '/ui/chat-outbox.js'; frame.contentDocument.head.appendChild(script);
        });
        const now = Date.now();
        store('outbox', JSON.stringify(['left','right'].map(key => ({ key, text: 'Identical old messages', at: now }))));
        const legacy = outboxAll().map(m => m.clientMessageId);
        await Promise.all([outboxFlush(), child.outboxFlush()]);
        const left = outboxId(), right = child.outboxId();
        await Promise.all([outboxAdd({ key: 'a', text: 'Window A', clientMessageId: left }), child.outboxAdd({ key: 'b', text: 'Window B', clientMessageId: right })]);
        const saved = outboxAll().map(m => m.clientMessageId);
        await Promise.all([child.outboxFlush(), outboxFlush()]);
        return { legacy, keys: calls.map(m => m.key), copies: new Set(calls.map(m => m.clientMessageId)).size, kept: saved.includes(left) && saved.includes(right), left: outboxAll().length, locks: !!navigator.locks };
      } finally { frame.remove(); api = raw; }`);
    t.check('old messages with identical timestamps and text retain both destinations', result.legacy.length === 2 && result.keys.includes('left') && result.keys.includes('right'), result);
    t.check('two windows can save and flush together without losing an update', result.kept && !result.left && result.copies === 4, result);
    t.check('when cross-window locks are available only one window delivers', !result.locks || result.keys.length === 4, result);
  },
}, {
  name: 'pending sends',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    await open(b);
    const value = await b.eval(`
      const old = api, requests = [], text = $('cText'), button = $('cSend');
      const type = s => { text.value = s; text.dispatchEvent(new Event('input', { bubbles: true })); };
      const enter = () => text.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      try {
        api = (path, body) => path === '/api/chat/send' ? new Promise(done => requests.push({ ...body, done })) : old(path, body);
        type('Only once'); enter(); enter();
        const count = requests.length, waiting = button.disabled;
        await ChatUI.open({ sessionId: ${JSON.stringify(second)} });
        const free = !button.disabled;
        type('On the second chat'); enter();
        type('Next draft'); text.blur();
        const focus = document.activeElement;
        requests.filter(r => r.text === 'Only once').forEach(r => r.done({ ok: true }));
        await new Promise(r => setTimeout(r, 30));
        const locked = button.disabled, stayed = document.activeElement === focus;
        requests.filter(r => r.text === 'On the second chat').forEach(r => r.done({ ok: true }));
        await new Promise(r => setTimeout(r, 30));
        return { count, waiting, free, locked, stayed, ready: !button.disabled, typed: text.value, second: requests.filter(r => r.text === 'On the second chat').length };
      } finally { api = old; }`);
    t.check('repeated Enter while awaiting a response submits one message', value.waiting && value.count === 1, value);
    t.check('switching chats lets the next chat send immediately', value.free && value.second === 1, value);
    t.check('a late response cannot enable Send or steal focus in the second chat', value.locked && value.stayed, value);
    t.check('the second response releases the button and keeps the next draft', value.ready && value.typed === 'Next draft', value);
  },
}, {
  name: 'draft conflicts',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    f.drafts.set(id, { text: 'Send from the PC', at: 100 });
    await open(b);
    await waitFor(b, "$('cText').value === 'Send from the PC'");
    const result = await b.eval(`
      const real = api, k = draftKey(), writes = [];
      let finish, sent;
      try {
        api = (p, body) => {
          if (p === '/api/chat/send') return new Promise(r => { sent = r; });
          if (p === '/api/draft') { writes.push(body); return Promise.resolve({ ok: true, saved: false }); }
          if (p === '/api/drafts') return Promise.resolve({ drafts: [{ id: C.sessionId, at: 200 }] });
          return real(p, body);
        };
        const sending = sendMessage();
        localStorage.setItem(k, 'Next message in a second window'); localStorage.setItem(k + ':at', '200');
        sent({ ok: true }); await sending;
        await new Promise(r => setTimeout(r, 40));
        const next = localStorage.getItem(k), has = ChatDrafts.has(C.sessionId);
        localStorage.removeItem(k); localStorage.removeItem(k + ':at');
        api = p => p.startsWith('/api/draft?') ? new Promise(r => { finish = r; }) : real(p);
        restoreDraft();
        localStorage.setItem(k, 'Newer while restoring'); localStorage.setItem(k + ':at', '400');
        finish({ text: 'Stale response', at: 300 }); await Promise.resolve();
        return { writes, next, has, restored: localStorage.getItem(k), box: $('cText').value };
      } finally { api = real; }`);
    t.check('a sent draft is cleared at the time it was written, even after a slow send', result.writes.length === 1 && result.writes[0].at === 100 && result.writes[0].text === '', result);
    t.check('the second window keeps its newer draft and badge', result.next === 'Next message in a second window' && result.has, result);
    t.check('a delayed restore cannot overwrite a newer local draft', result.restored === 'Newer while restoring' && result.box !== 'Stale response', result);
    const change = await b.eval(`
      const text = $('cText'), k = draftKey();
      text.value = 'Pending save'; text.dispatchEvent(new Event('input', { bubbles: true }));
      localStorage.setItem(k, 'Newer than that keystroke'); localStorage.setItem(k + ':at', String(Date.now() + 1));
      flushDraft();
      return localStorage.getItem(k);`);
    t.check('a debounced write cannot overwrite another window’s more recent edit', change === 'Newer than that keystroke', change);
  },
}, {
  name: 'visible chat drafts',
  async run(t) {
    const f = fixture(), b = await t.open({ respond: f.respond });
    t.check('draft index script is loaded by the app', await b.eval('return !!window.ChatDrafts'));
    await open(b);
    await b.eval(`document.getElementById('cText').value = 'Remember to mention the migration'; document.getElementById('cText').dispatchEvent(new Event('input', { bubbles: true })); return 1`);
    await waitFor(b, `ChatDrafts.has(${JSON.stringify(id)})`);
    await b.eval('renderRail(); return 1');
    let badges = await b.eval(`return [...document.querySelectorAll('[data-draft-id="${id}"]')].filter(x => !x.hidden).length`);
    t.check('writing a draft makes its label visible', badges > 0, badges);
    await b.eval('ChatUI.close(); go("recent"); return 1'); await sleep(700);
    t.check('the Recent chats list shows the draft label', await b.eval(`return !!document.querySelector('.row [data-draft-id="${id}"]:not([hidden])')`));
    await t.shot(b, 'draft-in-recent-chats');
    await b.eval(`S.prefs.openIn = 'terminal'; S.live = {}; S.running = {}; openPalette('Chats with drafts'); return 1`); await b.key('Enter', 'Enter', 13);
    await waitFor(b, 'Pal.stack.length && !Pal.stack[0].loading');
    t.check('Ctrl+K lists the chat with the unsent message', await b.eval(`return Pal.items.some(x => x.id === 'draft:${id}')`));
    await t.shot(b, 'drafts-command');
    await b.key('Enter', 'Enter', 13);
    await waitFor(b, `!$('chat').hidden && C.sessionId === ${JSON.stringify(id)} && document.getElementById('cText').value.includes('migration')`);
    t.check('choosing the draft reopens its unsent words even with the terminal preference', true);
    await b.eval('await sendMessage(); return 1');
    await waitFor(b, `!ChatDrafts.has(${JSON.stringify(id)})`);
    t.check('sending removes every draft label for that chat', await b.eval(`return !document.querySelector('[data-draft-id="${id}"]:not([hidden])')`));
    f.drafts.set(second, { text: 'Written on the phone', at: Date.now() + 1000 });
    await b.eval('await ChatDrafts.refresh(true); return 1');
    t.check('drafts saved on another device appear in the command', await b.eval(`return ChatDrafts.items().some(x => x.id === 'draft:${second}')`));
    await open(b, second);
    await waitFor(b, `document.getElementById('cText').value === 'Written on the phone'`);
    t.check('opening a remote draft restores its text', true);
    f.drafts.delete(second); await b.eval('await ChatDrafts.refresh(true); return 1');
    t.check('a send from the other device removes the saved draft from the list', await b.eval(`return !ChatDrafts.has(${JSON.stringify(second)}) && !localStorage.getItem('draft:${second}')`));
    await b.eval(`document.getElementById('cText').value = '   '; writeDraft(); return 1`);
    t.check('whitespace alone is not a draft', await b.eval(`return !ChatDrafts.has(${JSON.stringify(second)})`));
    await b.eval(`openPalette('Chats with drafts'); pickPal(0); return 1`); await waitFor(b, 'Pal.stack.length && !Pal.stack[0].loading');
    t.check('the command explains when there are no drafts', await b.eval(`return document.getElementById('palList').textContent.includes('No unsent messages')`));
  },
}, {
  name: 'remember work filter',
  async run(t) {
    const b = await t.open({ respond: responder() });
    await b.eval(`go('work'); return 1`); await waitFor(b, `document.querySelector('[data-wk="filter"][data-value="attention"]')`);
    await b.clickOn('.wk-filters [data-value="attention"]');
    await b.send('Page.reload'); await b.settled(3000); await b.eval(`go('work'); return 1`);
    await waitFor(b, `document.querySelector('.wk-filters [data-value="attention"][aria-pressed="true"]')`);
    t.check('Needs you stays selected after a reload', true);
    await b.clickOn('.wk-filters [data-value="chats"]');
    await b.eval(`go('hub'); go('work'); return 1`); await sleep(300);
    t.check('With a chat stays selected after leaving and returning', await b.eval(`return !!document.querySelector('.wk-filters [data-value="chats"][aria-pressed="true"]')`));
    await b.eval(`store('work-filter', 'removed-filter'); return 1`); await b.send('Page.reload'); await b.settled(3000); await b.eval(`go('work'); return 1`);
    await waitFor(b, `document.querySelector('.wk-filters [data-value="all"][aria-pressed="true"]')`);
    t.check('an obsolete saved filter safely opens All work', true);
  },
}];
