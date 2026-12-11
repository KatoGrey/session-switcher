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

      // 8. Polish, with the terminal docked (the chat is narrow): the hint under the box breaks between hints, never
      // inside one, and the header's "/" stays on the line with the project it leads to.
      await b.eval(`await openActivity(S.activity.find(x => x.source === 'app' && !x.parentKey)); await TermUI.open();`);
      await waitFor(b, 'TermUI.isOpen() && ChatUI.isOpen()');
      await sleep(500);
      const narrow = await b.eval(`
        const hint = document.getElementById('cHint');
        const chars = [];
        const walk = n => { for (const c of n.childNodes) { if (c.nodeType === 3) { for (let i = 0; i < c.length; i++) { const r = document.createRange(); r.setStart(c, i); r.setEnd(c, i + 1); const q = r.getClientRects()[0]; chars.push({ ch: c.data[i], top: q ? Math.round(q.top) : null }); } } else walk(c); } };
        walk(hint);
        const text = chars.map(x => x.ch).join('');
        const split = []; let at = 0;
        for (const part of text.split(' · ')) { const tops = new Set(chars.slice(at, at + part.length).filter(x => x.ch.trim() && x.top != null).map(x => x.top)); if (tops.size > 1) split.push(part); at += part.length + 3; }
        const box = el => el && el.getClientRects().length ? el.getBoundingClientRect() : null;
        const sep = box(document.querySelector('#chat .c-return-sep')), folder = box(document.getElementById('cFolder'));
        const mid = r => r && Math.round(r.top + r.height / 2);
        const fb = document.getElementById('cFolder');
        return { lines: new Set(chars.filter(x => x.top != null).map(x => x.top)).size, split, sep: mid(sep), folder: mid(folder), folderW: folder && Math.round(folder.width), folderCut: !!(fb && fb.scrollWidth > fb.clientWidth + 1) };
      `);
      t.check('narrow chat: the hint under the box breaks between hints, not inside one', narrow.split.length === 0, narrow);
      t.check('narrow chat: the header’s "/" stays on the line with the project name', !narrow.sep || (narrow.folder != null && Math.abs(narrow.sep - narrow.folder) <= 4), narrow);
      t.check('narrow chat: the project name stays whole; the back label shortens first', !narrow.folderCut, narrow);
      await b.eval(`TermUI.close(); ChatUI.close();`);
    },
  },
  {
    name: 'inline run & terminal paste',
    async run(t) {
      const calls = [];
      const b = await t.open({
        width: 1440,
        height: 900,
        seen: (p, _u, body) => calls.push([p, body]),
      });
      await waitFor(b, 'window.ChatUI && window.TermUI && window.TermSafety && S.activity && S.activity.length');
      await b.eval(`await openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen()');

      // 1. Render assistant markdown with:
      //    (a) compact `claude --resume ...` command
      //    (b) multi-line prompt text block (like Chris's screenshot)
      //    (c) dangerous command (`Remove-Item -Recurse -Force build`)
      await b.eval(`
        const feed = document.getElementById('cFeed');
        feed.innerHTML = '';
        PARTS.clear(); BLOCKS.clear();
        handle({
          kind: 'assistant',
          mid: 'coder:p3',
          blocks: [{
            type: 'text',
            text: [
              'Resume the review session:',
              '\`\`\`',
              'claude --resume 759e5a5a-53fc-4c20-874e-88b62189d240',
              '\`\`\`',
              'Then paste this prompt:',
              '\`\`\`',
              'Plain English means simple words.',
              'Verdict: one line.',
              '\`\`\`',
              'Dangerous clean-up:',
              '\`\`\`powershell',
              'Remove-Item -Recurse -Force ./build',
              '\`\`\`',
            ].join('\\n'),
          }],
        });
      `);
      await sleep(120);

      const blocks = await b.eval(`
        const all = [...document.querySelectorAll('#cFeed .code')];
        return all.map(el => ({
          compact: el.classList.contains('code-cmd'),
          hasRun: !!el.querySelector('.code-run'),
          hasPaste: !!el.querySelector('.code-paste'),
          hasCopy: !!el.querySelector('.code-copy'),
          text: el.querySelector('code').textContent.trim(),
        }));
      `);
      t.check('Compact CLI block gets inline Run + Copy; multi-line prompt gets Paste-to-terminal + Copy; PowerShell block gets Run',
        blocks.length === 3
        && blocks[0].compact && blocks[0].hasRun && blocks[0].hasCopy
        && !blocks[1].compact && !blocks[1].hasRun && blocks[1].hasPaste && blocks[1].hasCopy
        && blocks[2].compact && blocks[2].hasRun,
        blocks);

      // 2. Clicking Run (▷) on safe `claude --resume ...` opens Terminal immediately without a confirm dialog.
      await b.eval(`document.querySelectorAll('#cFeed .code')[0].querySelector('.code-run').click();`);
      await waitFor(b, 'TermUI.isOpen()');
      t.check('Clicking Run on a safe claude --resume block opens Terminal and sends the command',
        calls.some(([p, x]) => p === '/api/terminal/create' && x && x.cmd === 'claude --resume 759e5a5a-53fc-4c20-874e-88b62189d240'));

      // 3. Clicking Paste (>_) on the multi-line prompt block sends bracketed paste without executing.
      calls.length = 0;
      await b.eval(`document.querySelectorAll('#cFeed .code')[1].querySelector('.code-paste').click();`);
      await sleep(160);
      t.check('Clicking Terminal paste sends multi-line prompt via bracketed paste into the active tab without hitting Enter',
        calls.some(([p, x]) => p === '/api/terminal/write' && x && x.data.startsWith('\x1b[200~') && x.data.endsWith('\x1b[201~') && !x.data.endsWith('\r')),
        calls.filter(([p]) => p === '/api/terminal/write'));

      // 4. Clicking Run (▷) on destructive `Remove-Item -Recurse -Force ./build` opens confirm showing exact command,
      //    and Cancel prevents execution!
      calls.length = 0;
      await b.eval(`document.querySelectorAll('#cFeed .code')[2].querySelector('.code-run').click();`);
      await waitFor(b, 'document.querySelector("dialog[open]")');
      const dlgText = await b.eval(`return document.querySelector('dialog[open]')?.textContent || '';`);
      t.check('Destructive command opens confirmation dialog showing exact command verbatim before running anything',
        dlgText.includes('Remove-Item -Recurse -Force ./build') && calls.filter(([p]) => p === '/api/terminal/write').length === 0,
        { dlgText, writes: calls.filter(([p]) => p === '/api/terminal/write') });

      await b.esc();
      await sleep(120);
      t.check('Cancelling destructive confirmation executes nothing in the terminal',
        calls.filter(([p]) => p === '/api/terminal/write').length === 0);

      await b.eval(`TermUI.close(); ChatUI.close();`);
    },
  },
  {
    name: 'shell mode, coder slash & queue',
    async run(t) {
      const calls = [];
      const b = await t.open({
        width: 1440,
        height: 900,
        seen: (p, _u, body) => calls.push([p, body]),
      });
      await waitFor(b, 'window.ChatUI && window.TermUI && S.activity && S.activity.length');
      await b.eval(`await openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen() && C.state === "ready"');

      // 1. Typing "!git status" activates instant Shell mode (>_ Shell chip, Run button) and executes in Terminal with 0 /api/chat/send calls.
      const setVal = v => b.eval(`const ta = document.getElementById('cText'); ta.focus(); ta.value = ${JSON.stringify(v)}; ta.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
      await setVal('!git status');
      await sleep(80);
      const shellOn = await b.eval(`return {
        cls: document.querySelector('#cCompose .c-box').classList.contains('shell-mode'),
        bar: !document.getElementById('cShellBar').hidden,
        btn: document.querySelector('#cSend .ct').textContent,
      };`);
      t.check('Typing ! enters instant Shell mode with >_ Shell bar and Run button',
        shellOn.cls && shellOn.bar && shellOn.btn === 'Run', shellOn);

      calls.length = 0;
      await b.key('Enter', 'Enter', 13);
      await waitFor(b, 'TermUI.isOpen()');
      await sleep(100);
      t.check('Pressing Enter in Shell mode executes in Terminal and sends nothing to the AI chat',
        calls.some(([p, x]) => p === '/api/terminal/create' && x && x.cmd === 'git status')
        && !calls.some(([p]) => p === '/api/chat/send')
        && await b.eval(`return document.getElementById('cText').value === '' && !document.querySelector('#cCompose .c-box').classList.contains('shell-mode');`));

      // 2. Destructive "!git reset --hard" prompts verbatim; Cancel keeps the draft; Esc exits shell mode cleanly.
      calls.length = 0;
      await setVal('!git reset --hard');
      await b.key('Enter', 'Enter', 13);
      await waitFor(b, 'document.querySelector("dialog[open]")');
      const warnTxt = await b.eval(`return document.querySelector('dialog[open]')?.textContent || '';`);
      t.check('Destructive ! command prompts with exact command before running', warnTxt.includes('git reset --hard'), warnTxt);
      await b.esc();
      await sleep(100);
      t.check('Cancelling destructive ! command preserves composer text and runs nothing',
        await b.eval(`return document.getElementById('cText').value === '!git reset --hard';`)
        && !calls.some(([p]) => p === '/api/terminal/write'));
      await b.eval(`document.getElementById('cText').focus();`);
      await b.esc();
      await sleep(80);
      t.check('Esc in Shell mode strips leading ! and returns to normal chat mode',
        await b.eval(`return document.getElementById('cText').value === 'git reset --hard' && !document.querySelector('#cCompose .c-box').classList.contains('shell-mode');`));
      await setVal('');

      // 3. Native coder slash commands appear in / menu and run cleanly (/cost, /compact, /terminal).
      await setVal('/');
      await sleep(120);
      const slashNames = await b.eval(`return [...document.querySelectorAll('#cSlash li b')].map(el => el.textContent.trim().split(/\\s+/)[0]);`);
      t.check('Slash menu lists native coder commands (/terminal, /diff, /compact, /clear, /cost, /copy)',
        ['/terminal', '/diff', '/compact', '/clear', '/cost', '/copy'].every(n => slashNames.includes(n)), slashNames);

      calls.length = 0;
      await setVal('/cost');
      await b.key('Enter', 'Enter', 13);
      await sleep(150);
      const costToast = await b.eval(`return document.getElementById('toast')?.textContent || '';`);
      t.check('/cost displays model & session summary toast without calling /api/chat/send',
        /message|New chat|Claude|Codex|Gemini/i.test(costToast) && !calls.some(([p]) => p === '/api/chat/send'), costToast);

      calls.length = 0;
      await setVal('/compact');
      await b.key('Enter', 'Enter', 13);
      await sleep(150);
      t.check('/compact triggers /api/chat/compact directly', calls.some(([p]) => p === '/api/chat/compact'));

      // 4. Visible editable follow-up Queue pill while agent is busy.
      await b.eval(`TermUI.close(); handle({ kind: 'state', state: 'busy', seq: 9001 }); return 1;`);
      await sleep(100);
      calls.length = 0;
      await setVal('Also add edge-case tests');
      await b.key('Enter', 'Enter', 13);
      await sleep(120);
      const q1 = await b.eval(`return {
        hidden: document.getElementById('cQueueBar').hidden,
        count: document.querySelectorAll('#cQueueBar .cq-item').length,
        text: document.querySelector('#cQueueBar .cq-text')?.textContent || '',
        cleared: document.getElementById('cText').value === '',
      };`);
      t.check('Sending while busy holds follow-up in visible editable #cQueueBar without prematurely posting /api/chat/send',
        !q1.hidden && q1.count === 1 && q1.text.includes('Also add edge-case tests') && q1.cleared && !calls.some(([p]) => p === '/api/chat/send'), q1);

      // Edit pulls the queued message back into #cText cleanly.
      await b.eval(`document.querySelector('#cQueueBar [data-q-edit]').click();`);
      await sleep(80);
      t.check('Clicking Edit on queued pill pulls text back into composer and empties queue bar',
        await b.eval(`return document.getElementById('cText').value === 'Also add edge-case tests' && document.getElementById('cQueueBar').hidden;`));

      // Queue two messages, cancel one, interrupt (Esc twice) — verify interrupt does NOT auto-fire queued message!
      await setVal('First queued follow-up');
      await b.key('Enter', 'Enter', 13);
      await sleep(80);
      await setVal('Second queued follow-up');
      await b.key('Enter', 'Enter', 13);
      await sleep(80);
      t.check('Multiple queued messages stack cleanly with count badges',
        await b.eval(`return document.querySelectorAll('#cQueueBar .cq-item').length === 2;`));

      await b.eval(`document.querySelectorAll('#cQueueBar [data-q-drop]')[1].click();`);
      await sleep(60);
      t.check('Clicking ✕ drops a single queued message cleanly',
        await b.eval(`return document.querySelectorAll('#cQueueBar .cq-item').length === 1;`));

      // Simulate user Stop/interrupt then ready: queued follow-up stays safely held!
      calls.length = 0;
      await b.eval(`C.interruptedAt = Date.now(); handle({ kind: 'state', state: 'ready', seq: 9002 }); return 1;`);
      await sleep(180);
      t.check('Stopping/interrupting does NOT auto-fire queued follow-ups',
        !calls.some(([p]) => p === '/api/chat/send') && await b.eval(`return document.querySelectorAll('#cQueueBar .cq-item').length === 1;`));

      // Normal busy -> ready completion (not interrupted) auto-dispatches the queued follow-up!
      calls.length = 0;
      await b.eval(`C.interruptedAt = 0; handle({ kind: 'state', state: 'busy', seq: 9003 }); handle({ kind: 'state', state: 'ready', seq: 9004 }); return 1;`);
      await sleep(220);
      t.check('Normal completion (busy -> ready) automatically dispatches the queued follow-up via /api/chat/send',
        calls.some(([p, x]) => p === '/api/chat/send' && x && x.text === 'First queued follow-up')
        && await b.eval(`return document.getElementById('cQueueBar').hidden;`),
        calls.filter(([p]) => p === '/api/chat/send'));

      await b.eval(`ChatUI.close();`);
    },
  },
  {
    name: 'git badges & worktree chats',
    async run(t) {
      const calls = [];
      const b = await t.open({
        width: 1440,
        height: 900,
        seen: (p, _u, body) => calls.push([p, body]),
      });
      await waitFor(b, 'window.ChatUI && window.GitWorkUI && S.activity && S.activity.length');
      await b.eval(`await openActivity(S.activity[0]);`);
      await waitFor(b, 'ChatUI.isOpen() && !document.getElementById("cGit").hidden');

      // 1. Chat header shows live git branch & +42 -9 diff stat pill; rail row also gets compact diff badge.
      const gitHead = await b.eval(`return {
        branch: document.querySelector('#cGit .c-git-name')?.textContent || '',
        stat: document.querySelector('#cGit .c-git-stat')?.textContent || '',
        railStat: document.querySelector('#cRailList .git-stat')?.textContent || '',
      };`);
      t.check('Chat header shows live git branch & +N -M diff pill and rail row shows cached diff stats',
        gitHead.branch === 'feat/bard-songs' && gitHead.stat.includes('+42') && gitHead.stat.includes('9') && gitHead.railStat.includes('+42'),
        gitHead);

      // 2. Clicking the +N -M pill (or /diff) opens the working-tree git diff dialog with per-file hunks.
      await b.eval(`document.querySelector('#cGit [data-git="diff"]').click();`);
      await waitFor(b, 'document.getElementById("chgDlg")?.open');
      const diffDlg = await b.eval(`return {
        title: document.getElementById('chgTitle')?.textContent || '',
        files: [...document.querySelectorAll('#chgBody .chg-fh b')].map(el => el.textContent),
        hasAdd: !!document.querySelector('#chgBody .dl.add'),
      };`);
      t.check('Clicking +N -M opens the working-tree git diff dialog with highlighted hunks',
        diffDlg.title.includes('feat/bard-songs') && diffDlg.files.includes('scripts/bard/encore.lua') && diffDlg.hasAdd,
        diffDlg);
      await b.esc();
      await sleep(80);

      // 3. /worktree slash command creates an isolated worktree and opens a new chat in it showing the WT chip.
      calls.length = 0;
      await b.eval(`const ta = document.getElementById('cText'); ta.focus(); ta.value = '/worktree fix-login'; ta.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
      await b.key('Enter', 'Enter', 13);
      await waitFor(b, 'document.querySelector("#cGit .c-git-wt") !== null');
      const wtHead = await b.eval(`return {
        branch: document.querySelector('#cGit .c-git-name')?.textContent || '',
        hasWt: !!document.querySelector('#cGit .c-git-wt'),
      };`);
      t.check('/worktree creates an isolated git worktree and opens a fresh chat showing branch ss/fix-login + WT badge',
        calls.some(([p, x]) => p === '/api/git/worktree/create' && x && x.name === 'fix-login')
        && wtHead.branch === 'ss/fix-login' && wtHead.hasWt,
        wtHead);

      // 4. Branch menu inside a worktree offers Remove this worktree…
      await b.eval(`document.querySelector('#cGit [data-git="menu"]').click();`);
      await sleep(100);
      const wtMenu = await b.eval(`return [...document.querySelectorAll('#menu .m-l')].map(x => x.textContent);`);
      t.check('Git badge menu inside a worktree includes diff, copy branch, terminal, new worktree, and remove worktree',
        wtMenu.some(s => /View git diff/.test(s)) && wtMenu.some(s => /Remove this worktree/.test(s)),
        wtMenu);
      await b.esc();

      // 5. New Chat dialog (#ncDlg) exposes the isolated git worktree checkbox & branch name input for git repos.
      await b.eval(`ChatUI.close(); openNewChat(); return 1;`);
      await waitFor(b, 'document.getElementById("ncDlg")?.open && !document.getElementById("ncWtWrap").hidden');
      calls.length = 0;
      await b.eval(`
        const cb = document.getElementById('ncWtOn');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        document.getElementById('ncWtSlug').value = 'ui-polish';
        document.getElementById('ncGo').click();
      `);
      await waitFor(b, 'ChatUI.isOpen() && document.querySelector("#cGit .c-git-name")?.textContent === "ss/ui-polish"');
      t.check('New Chat worktree toggle creates branch ss/ui-polish and opens the chat in the isolated worktree',
        calls.some(([p, x]) => p === '/api/git/worktree/create' && x && x.name === 'ui-polish'));

      await b.eval(`ChatUI.close();`);
    },
  },
];
