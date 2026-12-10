'use strict';
/* Spoken digest formatter for local Kokoro Talk-Back: strips markdown, fenced code blocks,
   tables, diffs, and URLs so spoken alerts and reply summaries sound crisp and natural.
   Dual-mode: runs in both Node tests and the browser page. */

const VoiceDigest = (() => {
  const WHO = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor', openclaw: 'OpenClaw' };

  function trimNatural(text, maxChars = 220, maxSentences = 2) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    // Keep at most maxSentences natural sentences (never split on dots inside filenames like songs.lua or versions like 1.4).
    const sentences = clean.split(/(?<=[.!?])(?=\s+|$)/).map(x => x.trim()).filter(Boolean);
    let picked = '';
    for (const s of sentences.slice(0, maxSentences)) {
      const cand = picked ? `${picked} ${s.trim()}` : s.trim();
      if (cand.length <= maxChars) picked = cand;
      else if (!picked) {
        const cut = s.trim().slice(0, maxChars - 1);
        const sp = cut.lastIndexOf(' ');
        picked = `${(sp > maxChars * 0.55 ? cut.slice(0, sp) : cut).replace(/[,;:\s]+$/, '')}.`;
        break;
      } else break;
    }
    return picked;
  }

  function stripForSpeech(markdown, maxChars = 220) {
    let s = String(markdown || '');
    if (!s.trim()) return '';
    // Remove fenced code blocks completely.
    s = s.replace(/```[\s\S]*?(?:```|$)/g, ' ');
    // Remove markdown tables (lines with pipes).
    s = s.replace(/^[ \t]*\|.*\|[ \t]*$/gm, ' ');
    // Remove diff headers and hunk markers.
    s = s.replace(/^(?:diff --git|index [0-9a-f]+|\+\+\+|---|@@[\s\S]*?@@).*$/gm, ' ');
    // Remove standalone heading labels like "## Summary".
    s = s.replace(/^[ \t]*#{1,6}[ \t]+(?:summary|overview|result|changes|details|notes)[ \t]*$/gim, ' ');
    // Replace markdown links [label](url) with just label.
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    // Remove raw URLs and file:// paths.
    s = s.replace(/\b(?:https?|file):\/\/\S+/gi, '');
    // Strip markdown formatting symbols, headings, blockquotes, and list bullets.
    s = s.replace(/^[ \t]*#{1,6}[ \t]+/gm, '');
    s = s.replace(/^[ \t]*[>*+-][ \t]+/gm, '');
    s = s.replace(/`([^`]*)`/g, '$1');
    s = s.replace(/(\*\*|__|\*|~~)/g, '');
    // Collapse empty trailing prepositions like "See  for details."
    s = s.replace(/\bSee\s+for details\.?/gi, '');
    s = s.replace(/\s+/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
    return trimNatural(s, maxChars);
  }

  function whoWhere(chat) {
    const who = WHO[(chat && chat.provider) || 'claude'] || 'Your assistant';
    const where = chat && chat.folder ? ` in ${chat.folder}` : '';
    return `${who}${where}`;
  }

  function summarizeReply(chat) {
    const prefix = whoWhere(chat);
    const body = stripForSpeech(chat && chat.lastText, 175);
    if (!body) {
      const hadCode = !!(chat && /```/.test(String(chat.lastText || '')));
      return hadCode ? `${prefix} finished writing code.` : `${prefix} finished its turn.`;
    }
    return trimNatural(`${prefix} finished: ${body}`, 235);
  }

  function formatNeeds(chat, pending) {
    const prefix = whoWhere(chat);
    if (!pending) return `${prefix} needs your attention.`;
    if (pending.question) {
      const q = pending.questions && pending.questions[0] && pending.questions[0].question;
      if (q) return trimNatural(`${prefix} has a question: ${stripForSpeech(q, 110)}`, 160);
      return `${prefix} has a question for you.`;
    }
    const tool = pending.toolName || '';
    if (tool === 'Bash' || tool === 'PowerShell') {
      const raw = String(pending.detail || '').trim();
      const shortCmd = raw && raw.length <= 28 && !/[|;&><]/.test(raw) ? ` ${raw}` : '';
      return trimNatural(`${prefix} wants to run a command${shortCmd ? `: ${shortCmd}` : ''}.`, 155);
    }
    const target = String(pending.summary || '').split(/[\\/]/).pop() || '';
    if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
      return trimNatural(`${prefix} wants to edit ${target || 'a file'}.`, 150);
    }
    if (tool === 'Write') return trimNatural(`${prefix} wants to write ${target || 'a file'}.`, 150);
    if (tool === 'Delete') return trimNatural(`${prefix} wants to delete ${target || 'a file'}.`, 150);
    return trimNatural(`${prefix} wants to use ${tool || 'a tool'}.`, 150);
  }

  function formatBriefing({ awaiting: waitList = [], working = [], away = null } = {}) {
    const needs = waitList.filter(x => x && ((x.pending && x.pending.length) || x.phase === 'waiting'));
    const replies = waitList.filter(x => !needs.includes(x));
    const parts = [], lines = [];
    if (needs.length) {
      const top = needs.slice(0, 2).map(x => `${x.title || x.folder || 'a chat'}`).join(' and ');
      parts.push(`${needs.length === 1 ? 'One chat needs your OK' : `${needs.length} chats need your OK`}: ${top}.`);
      lines.push(`${needs.length} need OK (${top})`);
    }
    if (replies.length) {
      const first = replies[0];
      const snip = stripForSpeech(first && first.lastText, 90);
      parts.push(replies.length === 1
        ? `${whoWhere(first)} replied${snip ? `: ${snip}` : '.'}`
        : `${replies.length} chats have new replies, starting with ${first.title || first.folder || 'a chat'}.`);
      lines.push(`${replies.length} ${replies.length === 1 ? 'reply' : 'replies'} ready`);
    }
    if (working.length) {
      const names = [...new Set(working.map(x => WHO[(x && x.provider) || 'claude'] || 'An agent'))];
      parts.push(`${working.length === 1 ? 'One chat is' : `${working.length} chats are`} still working (${names.join(' and ')}).`);
      lines.push(`${working.length} working (${names.join(', ')})`);
    }
    if (away && away.replies > 0 && !parts.length) {
      parts.push(`While you were away, ${away.replies} ${away.replies === 1 ? 'reply' : 'replies'} finished.`);
      lines.push(`${away.replies} finished while away`);
    }
    if (!parts.length) {
      return {
        headline: 'All quiet',
        summary: 'Nothing waiting on you or running right now.',
        spoken: 'All quiet. Nothing is waiting on you or running right now.',
        lines: [],
      };
    }
    const headline = needs.length
      ? `${needs.length} need your OK${working.length ? ` · ${working.length} working` : ''}`
      : replies.length
        ? `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'} ready${working.length ? ` · ${working.length} working` : ''}`
        : working.length
          ? `${working.length} at work`
          : `${away.replies} finished while away`;
    return {
      headline,
      summary: lines.join(' · '),
      spoken: trimNatural(parts.join(' '), 340, 4),
      lines,
    };
  }

  const exported = { stripForSpeech, summarizeReply, formatNeeds, formatBriefing, trimNatural };
  if (typeof window === 'object') window.VoiceDigest = exported;
  return exported;
})();

if (typeof module === 'object' && module.exports) module.exports = VoiceDigest;
