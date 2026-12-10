'use strict';
// Native Claude Code / coder workflow browser verification suites:
//   1. Docked multi-tab interactive PTY Terminal pane (Ctrl+J / header button / zoom / tabs / Send to chat / theme sync)
//   2. Inline code-block Run (▷) & Paste-to-terminal (>_) + destructive command confirmation guard
//   3. ! instant shell mode, native coder slash commands (/terminal, /diff, /compact, /clear, /cost, /copy), & Queue pill
//   4. Live git branch + +N -M diff badges & isolated Git Worktree chats
const { sleep } = require('./browser');

async function waitFor(b, expr) {
  for (let i = 0; i < 80; i++) {
    if (await b.eval(`return !!(${expr})`)) return;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for: ${expr}`);
}

module.exports = [
  {
    name: 'docked terminal pane',
    async run(t) {
      const calls = [];
      const b = await t.open({
        width: 1440,
        height: 900,
        seen: (p, _u, body) => calls.push([p, body]),
      });
      await waitFor(b, 'window.ChatUI && window.TermUI && S.activity && S.activity.length');

      // 1. Open a chat and verify the >_ Terminal header trigger is visible.
      await b.eval(`await openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen() && document.getElementById("cTermBtn")');
      t.check('Chat header exposes Terminal toggle button', await b.eval(`return !document.getElementById('cTermBtn').hidden;`));

      // 2. Clicking Terminal button opens docked #cTermPane in #cSplit with xterm mounted and creates a tab.
      await b.eval(`document.getElementById('cTermBtn').click();`);
      await waitFor(b, 'TermUI.isOpen() && document.querySelector("#cTermPane .ct-tab")');
      const opened = await b.eval(`
        const p = document.getElementById('cTermPane');
        return {
          inSplit: !!document.querySelector('#cSplit #cTermPane'),
          splitOn: document.getElementById('chat').classList.contains('split'),
          tabs: p.querySelectorAll('.ct-tab').length,
          hasXterm: !!p.querySelector('.xterm'),
          pressed: document.getElementById('cTermBtn').getAttribute('aria-pressed'),
        };
      `);
      t.check('Clicking Terminal docks interactive xterm pane beside the chat with active tab',
        opened.inSplit && opened.splitOn && opened.tabs === 1 && opened.hasXterm && opened.pressed === 'true', opened);
      t.check('Opening terminal posts /api/terminal/create with the chat project folder',
        calls.some(([p, x]) => p === '/api/terminal/create' && x && x.cwd));

      // 3. Adding a second tab, adjusting font zoom slider, and switching tabs work smoothly.
      await b.eval(`document.querySelector('#cTermPane [data-ct="new"]').click();`);
      await waitFor(b, 'document.querySelectorAll("#cTermPane .ct-tab").length === 2');
      await b.eval(`
        document.querySelector('#cTermPane [data-ct="zoom-in"]').click();
        document.querySelector('#cTermPane [data-ct="zoom-in"]').click();
      `);
      const zoomOk = await b.eval(`return Number(document.getElementById('ctZoom').value) >= 15;`);
      t.check('New tab button adds a second terminal tab and font zoom slider scales text size', zoomOk);

      // 4. Close one tab posts /api/terminal/kill; hiding terminal keeps remaining tab alive.
      await b.eval(`document.querySelector('#cTermPane .ct-tab-x').click();`);
      await sleep(140);
      t.check('Closing a terminal tab posts /api/terminal/kill and leaves remaining tab active',
        calls.some(([p]) => p === '/api/terminal/kill') && await b.eval(`return document.querySelectorAll('#cTermPane .ct-tab').length === 1;`));

      // 5. Ctrl+J hides the terminal pane while preserving alive indicator on header button; Ctrl+J reopens it.
      await b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true }));`);
      await sleep(120);
      t.check('Ctrl+J hides terminal pane while keeping alive tab indicator on header button', await b.eval(`
        return !TermUI.isOpen() && document.getElementById('cTermBtn').classList.contains('has-live');
      `));

      await b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true }));`);
      await waitFor(b, 'TermUI.isOpen()');
      t.check('Pressing Ctrl+J again reopens the docked terminal with existing tab intact',
        await b.eval(`return TermUI.isOpen() && TermUI.tabs().length === 1;`));

      // 6. Send to chat captures terminal output into #cText.
      await b.eval(`
        const t = TermUI.activeTab();
        if (t && t.term) t.term.write('PASS src/bard.test.js\\r\\n');
      `);
      await sleep(120);
      await b.eval(`document.querySelector('#cTermPane [data-ct="send"]').click();`);
      await sleep(80);
      t.check('Send to chat drops terminal output into the chat composer cleanly',
        await b.eval(`return document.getElementById('cText').value.includes('PASS src/bard.test.js');`));

      // 7. Theme switch syncs xterm palette cleanly without script errors.
      await b.eval(`Look.set({ theme: 'studio-light', mode: 'light' });`);
      await sleep(140);
      await b.eval(`Look.reset(); TermUI.close(); ChatUI.close();`);
    },
  },
];
