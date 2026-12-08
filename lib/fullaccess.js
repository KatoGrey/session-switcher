'use strict';
/* Full access for every agent: one switch (Setup, the sidebar, Ctrl+K) that lets every chat read, change and run
   anything without stopping to ask, and turns back off just as easily.

   On: every open chat that would ask first goes to its assistant's own full-access mode, right away (each one's
   mode is kept, to go back to); new chats, partners, queued tasks, routines and subagents start in it; a request for
   approval that still comes (an MCP tool, say) is allowed by itself. Off: the chats it changed go back to the mode
   they had, and new chats follow each assistant's default again.

   What it doesn't change: a mode picked for what a chat is for, not for asking: Plan (read and plan, then show the
   plan), Read only, Ask, and Companion's chats (made to look things up, never to change them). Questions a chat asks
   you, and its plans to approve, are still yours to answer. */

// Each assistant's full-access mode.
const FULL = { claude: 'bypassPermissions', codex: 'full', gemini: 'full', cursor: 'full' };
// The modes that stop and ask before acting: these are the ones full access replaces. (Plan, Read only and Ask
// aren't: they're about what a chat may do, and a chat or a feature chose them on purpose.)
const ASKS = {
  claude: new Set(['default', 'acceptEdits', 'auto', 'dontAsk']),
  codex: new Set(['ask', 'agent']),
  gemini: new Set(['accept-edits']),
  cursor: new Set(['agent']),
};
const providerOf = x => (x && ['codex', 'gemini', 'cursor'].includes(x) ? x : 'claude');

// The mode a chat should get under full access, or null to leave it: mode is what it would otherwise have (null or
// undefined: its assistant's default, which always asks or is already full).
function fullFor(provider, mode, { companion = false } = {}) {
  const p = providerOf(provider);
  if (companion) return null;
  if (mode === FULL[p]) return null;
  if (mode == null || mode === '' || ASKS[p].has(mode)) return FULL[p];
  return null;
}

// May full access answer for a chat in this mode? Only one it would switch, or has: Plan, Read only and Ask keep asking.
const answersFor = (provider, mode) => { const p = providerOf(provider); return mode === FULL[p] || mode == null || ASKS[p].has(mode); };

// Is this approval request one full access answers by itself? A tool or a command, not a question for you or a plan
// to approve.
function allowsItself(ev) {
  if (!ev || ev.kind !== 'permission') return false;
  if (ev.questions || ev.toolName === 'AskUserQuestion' || ev.toolName === 'ExitPlanMode') return false;
  return true;
}

// New Gemini chats: the mode chosen in Setup, else the same as Claude's (Skip all checks → Full access), else Edit files.
const GEMINI_MODES = ['plan', 'accept-edits', 'full'];
function geminiDefault(prefs) {
  const p = prefs || {};
  if (GEMINI_MODES.includes(p.geminiMode)) return p.geminiMode;
  return p.claudeMode === 'bypassPermissions' || p.claudeMode === 'dontAsk' ? 'full' : 'accept-edits';
}

module.exports = { FULL, ASKS, fullFor, answersFor, allowsItself, geminiDefault, GEMINI_MODES, providerOf };
