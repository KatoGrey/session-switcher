'use strict';
/* Full access for every agent (lib/fullaccess.js does the work on the PC): one switch for Claude, Codex, Gemini and
   Cursor together. It's in the sidebar's foot (the top bar in the classic look), at the top of Setup → Assistants, and
   in Ctrl+K. On: every open chat that would ask first works without asking from now on, new chats, partners, queued
   tasks, routines and subagents start that way, and approvals still waiting are allowed. Off: the chats it changed go
   back to how they were. Plan, Read only and Companion's chats aren't changed, and questions for you still wait. The
   first time it's turned on, it says once what that means. */
const FullAccess = (() => {
  const on = () => !!(S.prefs && S.prefs.fullAccess);
  const BOLT = '<svg class="fp-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9.2 1.5 3.5 9h4l-.9 5.5L12.5 7h-4l.7-5.5z" fill="currentColor"/></svg>';

  // The switch in the sidebar's foot (or the top bar): what it says follows the setting.
  function pill() {
    const b = $('fullPill'); if (!b) return;
    const v = on();
    b.hidden = false;
    b.classList.toggle('on', v);
    b.setAttribute('aria-checked', String(v));
    b.setAttribute('aria-label', `Full access for every agent: ${v ? 'on' : 'off'}`);
    b.title = v ? 'Full access is on: every agent reads, changes and runs anything without asking. Click to turn it off (the chats go back to how they were).'
      : 'Full access is off. Click to let every agent (Claude, Codex, Gemini and Cursor) work without asking, in every open chat and every new one.';
    const h = `${BOLT}<span class="fp-t">Full access</span><span class="fp-s">${v ? 'On' : 'Off'}</span><i class="fp-sw" aria-hidden="true"><i></i></i>`;
    if (b._h !== h) { b.innerHTML = h; b._h = h; }
  }

  // Off: how many chats went back, and how many go back only when the reply they're in the middle of ends (it started
  // with full access and keeps it; each of those says so in its chat). "3 chats went back to how they were; 1 goes
  // back when its current reply ends."
  function backSaid(now = 0, later = 0) {
    const a = now ? `${plural(now, 'chat')} went back to how ${now === 1 ? 'it was' : 'they were'}` : '';
    const b = later ? `${now ? later : plural(later, 'chat')} ${later === 1 ? 'goes back when its current reply ends' : 'go back when their current replies end'}` : '';
    return a || b ? `${[a, b].filter(Boolean).join('; ')}.` : '';
  }

  // Turns it on or off; says what changed. false: you changed your mind at the explanation.
  async function set(want) {
    if (want && !store('full-access-told')) {
      const ok = await appConfirm('Give every agent full access?\n\nClaude, Codex, Gemini and Cursor will read, change and delete files anywhere on this computer, and run any command, without asking first: in every open chat, every new one, and their subagents.\n\nPlan, Read only and Companion’s chats stay as they are, and a question a chat asks you still waits for you.\n\nTurn it off the same way, and the chats go back to how they were.', { ok: 'Turn it on' });
      if (!ok) return false;
      store('full-access-told', '1');
    }
    const r = await api('/api/full-access', { on: !!want });
    S.prefs = r.prefs;
    pill();
    if (typeof renderPage === 'function' && $('setup') && $('setup').open && S.setupTab === 'health' && typeof loadHealth === 'function') loadHealth(true).catch(() => {});
    const bits = want
      ? ['Full access is on: every agent works without asking.', r.switched ? `${plural(r.switched, 'open chat')} switched to it.` : '', r.allowed ? `${plural(r.allowed, 'waiting request')} allowed.` : '']
      : ['Full access is off.', backSaid(r.back, r.backLater) || (r.failed ? '' : 'New chats ask as each assistant’s default says.')];
    // A chat that couldn't change is named, so nobody thinks it asks first when it doesn't (pick a mode in it to try again).
    if (r.failed) {
      const names = (r.failedTitles || []).slice(0, 3).map(t => `“${t}”`).join(', ');
      bits.push(want ? `${plural(r.failed, 'chat')} couldn’t switch to it${names ? ` (${names})` : ''}.`
        : `${plural(r.failed, 'chat')} couldn’t go back to asking first${names ? ` (${names})` : ''}; ${r.failed === 1 ? 'it still has' : 'they still have'} full access. Pick a mode in ${r.failed === 1 ? 'it' : 'each'} to change that.`);
    }
    toast(bits.filter(Boolean).join(' '), r.failed ? 12000 : 6000);
    return true;
  }
  const toggle = () => set(!on());

  document.addEventListener('click', e => {
    if (!e.target.closest || !e.target.closest('#fullPill')) return;
    toggle().catch(err => toast(err.message, 6000));
  });
  return { on, pill, set, toggle };
})();
