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
    await b.eval(`openPalette('Chats with drafts'); return 1`); await b.key('Enter', 'Enter', 13);
    await waitFor(b, 'Pal.stack.length && !Pal.stack[0].loading');
    t.check('Ctrl+K lists the chat with the unsent message', await b.eval(`return Pal.items.some(x => x.id === 'draft:${id}')`));
    await t.shot(b, 'drafts-command');
    await b.key('Enter', 'Enter', 13);
    await waitFor(b, `C.sessionId === ${JSON.stringify(id)} && document.getElementById('cText').value.includes('migration')`);
    t.check('choosing the draft reopens its unsent words', true);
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
