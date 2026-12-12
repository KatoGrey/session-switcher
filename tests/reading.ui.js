'use strict';
const { sleep } = require('./browser');
const { ID } = require('./demo');

async function chat(t) {
  const b = await t.open();
  await b.eval(`await ChatUI.open({ sessionId: ${JSON.stringify(ID['s-bard'])} }); return 1`);
  await sleep(900);
  return b;
}

module.exports = [{
  name: 'find formatted text',
  async run(t) {
    const b = await chat(t);
    const result = await b.eval(`const feed = $('cFeed');
      const earlier = $('cEarlier'); feed.replaceChildren(earlier); earlier.hidden = true;
      feed.insertAdjacentHTML('beforeend', '<div class="turn"><div class="final"><div class="md"><p>İstanbul: keep <strong>the</strong> <em>lantern</em> lit.</p><p>Before</p><p>After</p><p>A <code>literal[0]</code> match.</p></div></div></div>');
      const check = q => { openFind(q); return Find.hits.map(r => r.toString()); };
      const result = {
        phrase: check('keep the lantern lit'), literal: check('literal[0] match'),
        blocks: check('BeforeAfter'), turkish: check('keep'),
      };
      closeFind();
      return result`);
    t.check('phrases span bold, italic and inline code without joining separate paragraphs', result.phrase.join() === 'keep the lantern lit' && result.literal.join() === 'literal[0] match' && !result.blocks.length, result);
    t.check('a dotted capital I cannot move a later highlight', result.turkish.join() === 'keep', result);

    const stale = await b.eval(`const real = loadEarlier;
      try {
        let reject; loadEarlier = () => new Promise((_, r) => { reject = r; });
        $('cEarlier').hidden = false; openFind('oldest');
        const prior = findFurtherBack();
        openFind('lantern'); reject(new Error('stale page')); await prior;
        return [$('cFindN').textContent, Find.hits.length];
      } finally { loadEarlier = real; closeFind(); }`);
    t.check('a late error from an earlier query cannot replace a newer result', stale[0] === '1 of 1' && stale[1] === 1, stale);

    const concurrent = await b.eval(`const real = historyPage;
      try {
        let finish, calls = 0; historyPage = () => { calls++; return new Promise(r => { finish = r; }); };
        C.compHist = {}; C.historyStart = 1; C.historyCursor = 'more'; $('cEarlier').hidden = false;
        const manual = loadEarlier();
        openFind('lighthouse');
        const looking = findFurtherBack();
        await new Promise(r => setTimeout(r, 40));
        const waiting = !!Find.looking;
        finish({ items: [{ kind: 'user', text: 'A lighthouse', at: '2026-01-10T10:00:00Z' }], start: 0, cursor: null });
        await Promise.all([manual, looking]);
        return { calls, waiting, found: Find.hits.length, label: $('cFindN').textContent };
      } finally { historyPage = real; closeFind(); }`);
    t.check('Find shares a page load already in progress and searches it when it arrives', concurrent.calls === 1 && concurrent.waiting && concurrent.found === 1 && concurrent.label === '1 of 1', concurrent);
  },
}, {
  name: 'reading heavy chats',
  async run(t) {
    const b = await chat(t);
    const snapshot = await b.eval(`const feed = $('cFeed');
      const earlier = $('cEarlier'); feed.replaceChildren(earlier);
      const at = Date.parse('2026-01-15T13:00:00Z');
      const msg = (text, i) => {
        const d = document.createElement('div');
        d.className = 'umsg'; d._at = at + i*1000;
        d.textContent = text; RAW.set(d, text); feed.appendChild(d);
      };
      for (let i = 0; i < 280; i++) {
        msg(i ? 'More ' + i : 'Reading a large diff', i);
        const turn = document.createElement('div'); turn.className = 'turn';
        turn.innerHTML = '<div class="part"><div class="final"><div class="md"><p>' + '<code>before</code> → <code>after</code> '.repeat(48) + '</p></div></div></div>';
        if (i === 45) turn.innerHTML += '<button id="keepFocus">Copy</button>';
        if (i === 97) turn.innerHTML += '<div class="gen-wait">Drawing…</div>';
        feed.appendChild(turn);
      }
      $('keepFocus').focus({preventScroll:true});
      toBottom(); await new Promise(r => setTimeout(r, 350));
      chapters(); chapters();
      const folded = feed.querySelector('.chapter-fold');
      const result = {
        folded: feed.querySelectorAll('.chapter-fold').length,
        nodes: feed.querySelectorAll('*').length,
        last: feed.querySelector('.chapter:last-of-type')?.textContent || [...feed.querySelectorAll('.chapter .ch-t')].at(-1)?.textContent,
        focus: document.activeElement.id, drawing: !!feed.querySelector('.gen-wait'),
        all: feedItems().filter(el => el.classList.contains('turn')).length,
        tail: feed.lastElementChild.previousElementSibling.textContent,
      };
      if (folded) {
        msg('A much earlier subject', -9000);
        feed.prepend(feed.lastElementChild);
        chapters();
        result.renumbered = folded.querySelector('.ch-n').textContent;
        const count = feed.querySelectorAll('.turn').length;
        openChapter(folded); chapters();
        result.open = feed.querySelectorAll('.turn').length - count;
      }
      return result`);
    t.check('heavy replies fold before hundreds of tool-rich messages weigh down the feed', snapshot.folded >= 2 && snapshot.nodes < 22000, snapshot);
    t.check('folds preserve the chapter subject and continuation number', snapshot.last === 'Reading a large diff (part 7)', snapshot);
    t.check('manual expansion stays open and prepending history updates folded numbers', snapshot.renumbered === 'Chapter 2' && snapshot.open === 40, snapshot);
    t.check('the active control, unfinished picture, newest messages and full export survive', snapshot.focus === 'keepFocus' && snapshot.drawing && snapshot.tail === 'More 279' && snapshot.all === 280, snapshot);
    const map = await b.eval(`const d = document.createElement('div'); d.className = 'umsg';
      d.innerHTML = '<span class="to-tag">to Codex</span><div class="utext">Your own words</div><span class="utime">12:30</span>';
      RAW.set(d, 'Your own words'); $('cFeed').appendChild(d);
      const m = mapMarks().find(m => m.el === d);
      syncJump(); const child = $('cJump').firstElementChild; syncJump();
      return { title: m.tip, stable: !!child && child === $('cJump').firstElementChild }`);
    t.check('the map labels a user message with the message itself', map.title === 'You: Your own words', map);
    t.check('scrolling without changing the jump count reuses the control', map.stable, map);
  },
}];
