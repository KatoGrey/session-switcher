'use strict';
/* Local Voice Command Router: fast deterministic English intent parser + fuzzy matcher
   for Session Switcher projects, open chats, assistants, approvals, and navigation.
   Dual-mode: works in both Node unit tests and the browser page. */

const VoiceRouter = (() => {
  // Allowing by voice asks for a spoken "confirm" first unless the tool only reads. Anything else (a command, an
  // edit, Codex asking for more access, Gemini, an MCP tool, Cursor) is treated as one that changes things.
  const READ_ONLY_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'WebSearch', 'TodoWrite', 'NotebookRead']);
  // The open chat's state. `C` is a top-level const in chat-feed.js, so it is never on window.
  const openChat = () => (typeof window === 'object' && window.ChatUI && ChatUI.isOpen && ChatUI.isOpen() && typeof C === 'object' && C) ? C : null;

  const ORDINALS = {
    '1': 0, one: 0, first: 0,
    '2': 1, two: 1, second: 1,
    '3': 2, three: 2, third: 2,
    '4': 3, four: 3, fourth: 3,
    '5': 4, five: 4, fifth: 4,
  };

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function stripWakePrefix(text, wakePhrase = 'hey switcher') {
    const raw = String(text || '').trim();
    if (!raw || !wakePhrase) return raw;
    const words = norm(wakePhrase).split(' ').filter(Boolean);
    if (!words.length) return raw;
    const pat = new RegExp(`^${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s,.-]+')}(?:[\\s,.:;!?-]+(?:please[\\s,]+)?|$)`, 'i');
    const stripped = raw.replace(pat, '').trim();
    return stripped;
  }

  // The words after the wake phrase in what was heard: '' when there's nothing after it yet, null when the
  // phrase isn't in it at all. Matched on letters only, so "Hey, Switcher" and "hey switcher" both count, and the
  // first time it's said, so "Hey Switcher, open Session Switcher" keeps its last word.
  function afterWake(text, wakePhrase = 'hey switcher') {
    text = String(text || '');
    const words = String(wakePhrase || 'hey switcher').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return text;
    const want = words.join(''), last = words[words.length - 1];
    let letters = '';
    const at = [];
    for (let i = 0; i < text.length; i++) {
      const ch = text[i].toLowerCase();
      if (/[a-z0-9]/.test(ch)) { letters += ch; at.push(i); }
    }
    const rest = end => text.slice(end).replace(/^[\s,.:;!?'’-]+/, '').replace(/^please\b[\s,]*/i, '').trim();
    let k = letters.indexOf(want);
    if (k >= 0) return rest(at[k + want.length - 1] + 1);
    const spoken = [...text.matchAll(/[a-z0-9]+/gi)];
    // Heard a letter differently at the start ("Hey, switch her, …"): the opening words, one letter off at most.
    if (want.length >= 8) {
      let joined = '';
      for (let n = 0; n < Math.min(spoken.length, words.length + 1); n++) {
        joined += spoken[n][0].toLowerCase();
        if (editDistance(joined, want) <= 1) return rest(spoken[n].index + spoken[n][0].length);
      }
    }
    // Only its last word came through ("Switcher, open my work").
    const w = spoken.find(m => m[0].toLowerCase() === last);
    return w ? rest(w.index + w[0].length) : null;
  }

  function editDistance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = row;
    }
    return prev[b.length];
  }

  function parseProvider(word) {
    const w = norm(word);
    if (!w) return null;
    if (/^(claude|clod|claud|cloud)$/.test(w)) return 'claude';
    if (/^(codex|code x|codexes)$/.test(w)) return 'codex';
    if (/^(gemini|gem|gemeni)$/.test(w)) return 'gemini';
    if (/^(cursor|curser)$/.test(w)) return 'cursor';
    if (/^(both|all|everyone)$/.test(w)) return 'both';
    return null;
  }

  function similarity(a, b) {
    const na = norm(a), nb = norm(b);
    if (!na || !nb) return 0;
    if (na === nb) return 100;
    if (nb.startsWith(na)) return 88 - Math.min(10, nb.length - na.length) * 0.2;
    if (nb.includes(na)) return 72;
    const aw = na.split(' '), bw = nb.split(' ');
    let hits = 0;
    for (const w of aw) {
      if (bw.some(x => x === w)) hits += 2;
      else if (bw.some(x => x.startsWith(w) || (w.length >= 4 && x.includes(w)))) hits += 1.4;
    }
    const wordScore = (hits / (aw.length * 2)) * 68;
    if (wordScore >= 42) return wordScore;
    // Character bigram overlap for slight STT spelling variations.
    const bigrams = s => {
      const set = new Set();
      for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
      return set;
    };
    const ba = bigrams(na), bb = bigrams(nb);
    if (!ba.size || !bb.size) return wordScore;
    let common = 0;
    for (const g of ba) if (bb.has(g)) common++;
    return Math.max(wordScore, (2 * common / (ba.size + bb.size)) * 60);
  }

  function matchProject(query, projects) {
    const q = norm(query);
    if (!q || !Array.isArray(projects) || !projects.length) return null;
    let best = null, bestScore = 38;
    for (const p of projects) {
      if (p.exists === false) continue;
      const sc = similarity(q, p.name || '');
      if (sc > bestScore) { bestScore = sc; best = p; }
    }
    return best;
  }

  function matchActivity(query, activity) {
    const q = norm(query);
    if (!q || !Array.isArray(activity) || !activity.length) return null;
    let best = null, bestScore = 44;
    for (const x of activity) {
      const sTitle = similarity(q, x.title || '');
      const sFolder = similarity(q, x.folder || '') * 0.92;
      const sc = Math.max(sTitle, sFolder);
      if (sc > bestScore) { bestScore = sc; best = x; }
    }
    return best;
  }

  function isRiskyPending(p) {
    if (!p) return false;
    if (p.question) return false;
    if (p.defaultToNo) return true;
    return !READ_ONLY_TOOLS.has(p.toolName || '');
  }

  function parse(rawText, ctx = {}) {
    const text = String(rawText || '').trim();
    if (!text) return { type: 'empty', text: '' };
    const clean = text.replace(/[.!?]+$/g, '').trim();
    const lo = clean.toLowerCase();
    const projects = ctx.projects || [];
    const activity = ctx.activity || [];

    // 1. Voice meta controls (short, unambiguous).
    if (/^(mute|pause|disable)\s+(?:the\s+)?wake\s*word$/i.test(lo) || /^stop listening for (?:the )?wake\s*word$/i.test(lo)) {
      return { type: 'voice-mute-wake', mute: true };
    }
    if (/^(unmute|resume|enable)\s+(?:the\s+)?wake\s*word$/i.test(lo)) {
      return { type: 'voice-mute-wake', mute: false };
    }
    if (/^(?:continuous|hands[- ]free)\s+mode\s+(on|off|enable|disable)$/i.test(lo)) {
      const m = lo.match(/(on|off|enable|disable)$/);
      return { type: 'continuous', enabled: m[1] === 'on' || m[1] === 'enable' };
    }

    // 2. Approvals & decisions (strict short forms so normal prose like "Allow users to upload..." stays dictation!).
    if (/^(?:catch\s+me\s+up|brief\s+me|morning\s+brief(?:ing)?|status\s+(?:brief(?:ing)?|update)|give\s+me\s+(?:a\s+)?(?:(?:morning|quick)\s+)?(?:brief(?:ing)?|status(?:\s+update)?|update)|what\s+finished|what(?:'s| is)\s+(?:going\s+on|happening)|how\s+are\s+(?:my\s+)?agents(?:\s+doing)?)$/i.test(lo)) {
      return { type: 'briefing' };
    }
    if (/^(?:open\s+)?(?:mission\s+control|live\s+grid|flight\s+deck)(?:\s+grid)?$|^show\s+(?:the\s+)?(?:live\s+grid|mission\s+control)$/i.test(lo)) {
      return { type: 'mission' };
    }
    if (/^(?:open|show|toggle)\s+(?:the\s+)?terminal$|^new\s+terminal(?:\s+tab)?$/i.test(lo)) {
      return { type: 'terminal', action: /^new\b/.test(lo) ? 'new' : 'open' };
    }
    if (/^(?:close|hide)\s+(?:the\s+)?terminal$/i.test(lo)) {
      return { type: 'terminal', action: 'close' };
    }
    if (/^(?:open\s+)?triage(?:\s+(?:what\s+needs\s+me|approvals|waiting|deck|queue|all))?$|^review\s+(?:all\s+)?approvals$/i.test(lo)) {
      return { type: 'triage' };
    }
    if (ctx.inTriage) {
      if (/^(?:next|skip|next\s+(?:item|card|one)|skip\s+(?:this|it|one))$/i.test(lo)) return { type: 'triage-act', action: 'next' };
      if (/^(?:previous|prev|back|go\s+back)$/i.test(lo)) return { type: 'triage-act', action: 'prev' };
      if (/^(?:mark\s+(?:as\s+)?read|dismiss|clear\s+(?:this|it))$/i.test(lo)) return { type: 'triage-act', action: 'seen' };
      if (/^(?:open\s+(?:this\s+)?chat|open\s+it)$/i.test(lo)) return { type: 'triage-act', action: 'open' };
      if (/^(?:close\s+triage|done\s+triage)$/i.test(lo)) return { type: 'triage-act', action: 'close' };
    }
    if (/^(?:what(?:'s| is)?\s+(?:needs|waiting\s+(?:on|for))\s+me|what\s+needs\s+me|any\s+approvals|who\s+needs\s+me|show\s+approvals)$/i.test(lo)) {
      return { type: 'what-needs-me' };
    }
    if (/^(?:always\s+allow|allow\s+always|always\s+approve)(?:\s+(?:this|it|that))?$/i.test(lo)) {
      return { type: 'always-allow' };
    }
    if (/^(?:allow(?:\s+once|\s+it|\s+this|\s+that)?|approve(?:\s+it|\s+this|\s+that)?|yes\s+allow|yes\s+approve)$/i.test(lo)) {
      return { type: 'approve' };
    }
    {
      const dm = clean.match(/^(?:deny|reject)(?:\s+(?:it|this|that))?(?:(?:\s+and)?\s+(?:tell\s+(?:it|them|claude|codex|gemini)\s+(?:to\s+)?|say\s+|because\s+|with\s+note\s+)(.+))?$/i);
      if (dm && (!dm[1] ? clean.split(/\s+/).length <= 3 : true)) {
        return { type: 'deny', note: dm[1] ? dm[1].trim() : '' };
      }
    }
    {
      const om = lo.match(/^(?:(?:choose|pick|select)\s+)?(?:the\s+)?(?:option\s+(\w+)|(\w+)\s+option)$/);
      if (om) {
        const idx = ORDINALS[om[1] || om[2]];
        if (idx !== undefined) return { type: 'pick-option', index: idx };
      }
    }

    // 3. Active chat quick commands.
    if (/^(?:stop|stop\s+(?:generating|replying|this\s+chat|chat|claude|codex|gemini|cursor)|cancel\s+reply)$/i.test(lo)) {
      if (ctx.inChat || /chat|generating|reply|claude|codex|gemini|cursor/.test(lo)) return { type: 'stop-chat' };
    }
    if (/^(?:pin|unpin|favorite|star)\s+this\s+chat$/i.test(lo)) return { type: 'pin-chat' };
    if (/^close\s+(?:this\s+)?chat$/i.test(lo)) return { type: 'close-chat' };
    if (/^(?:send|send\s+it|send\s+(?:the\s+)?message)$/i.test(lo) && ctx.hasDraft) return { type: 'send-draft' };
    if (/^clear\s+(?:the\s+)?(?:draft|message|box)$/i.test(lo)) return { type: 'clear-draft' };
    if (/^(?:next\s+chat|switch\s+to\s+next\s+chat)$/i.test(lo)) return { type: 'next-chat' };
    if (/^(?:previous\s+chat|prev\s+chat|last\s+chat|switch\s+to\s+previous\s+chat)$/i.test(lo)) return { type: 'prev-chat' };

    {
      const bm = clean.match(/^(?:bring\s+in|add)\s+(claude|codex|code\s+x|gemini|cursor)(?:\s+to\s+this\s+chat)?$/i);
      if (bm) return { type: 'add-partner', provider: parseProvider(bm[1]) };
    }
    {
      const tm = clean.match(/^(?:send\s+to|talk\s+to|write\s+to|message)\s+(both|all|claude|codex|code\s+x|gemini|cursor)$/i);
      if (tm) return { type: 'target-crew', target: parseProvider(tm[1]) };
    }
    {
      const mm = clean.match(/^(?:switch(?:\s+model)?\s+to|use(?:\s+model)?|change\s+model\s+to)\s+(opus|sonnet|haiku|fable|argon|pro|flash|gpt[^\s]*|o3|o4|codex[^\s]*)$/i);
      if (mm) return { type: 'switch-model', model: mm[1].toLowerCase() };
    }

    // 4. Companion & Commander.
    {
      const cm = clean.match(/^(?:ask|open|tell)\s+companion(?:\s+(?:to\s+|about\s+)?(.+))?$/i);
      if (cm) return { type: 'companion', prompt: cm[1] ? cm[1].trim() : '' };
    }
    {
      const cm = clean.match(/^(?:ask|open|tell)\s+(?:the\s+)?commander(?:\s+(?:to\s+|about\s+)?(.+))?$/i);
      if (cm) return { type: 'commander', prompt: cm[1] ? cm[1].trim() : '' };
    }

    // 5. Navigation views & settings.
    if (/^(?:go\s+home|back\s+to\s+(?:the\s+)?hub|open\s+(?:the\s+)?hub|show\s+(?:the\s+)?hub)$/i.test(lo)) return { type: 'navigate', view: 'hub' };
    if (/^(?:open|show|go\s+to)\s+(?:my\s+|your\s+)?(?:work|pull\s+requests|prs|issues)$/i.test(lo)) return { type: 'navigate', view: 'work' };
    if (/^(?:open|show|go\s+to)\s+(?:my\s+)?skills$/i.test(lo)) return { type: 'navigate', view: 'skills' };
    if (/^(?:open|show|go\s+to)?\s*recent\s+chats$/i.test(lo) || /^(?:open|show|go\s+to)\s+recent$/i.test(lo)) return { type: 'navigate', view: 'recent' };
    if (/^(?:open|show|go\s+to)\s+(?:my\s+)?routines$/i.test(lo)) return { type: 'navigate', view: 'routines' };
    if (/^(?:open\s+)?voice\s+(?:settings|setup|options)$/i.test(lo)) return { type: 'setup', section: 'st-voice' };
    if (/^(?:open|show)\s+(?:setup|settings|preferences|options)$/i.test(lo)) return { type: 'setup', section: null };
    if (/^(?:open\s+)?(?:search|command\s+palette|find\s+anything)$/i.test(lo)) return { type: 'palette' };

    // 6. New chat: "new [provider] chat [in <project>] [about/to <prompt>]" OR "ask <provider> in <project> to <prompt>".
    {
      const nm = clean.match(/^(?:start\s+(?:a\s+)?)?new\s+(?:(claude|codex|code\s+x|gemini|cursor)\s+)?chat(?:\s+(?:in|for|on)\s+(.+))?$/i);
      if (nm) {
        const provider = parseProvider(nm[1]) || null;
        let project = null, prompt = '';
        if (nm[2]) {
          const rest = nm[2].trim();
          const split = rest.match(/^(.+?)\s+(?:about|to|for|saying|with)\s+(.+)$/i);
          if (split) {
            project = matchProject(split[1], projects);
            prompt = split[2].trim();
          } else {
            project = matchProject(rest, projects);
          }
        }
        return { type: 'new-chat', provider, project, prompt };
      }
    }
    {
      const am = clean.match(/^(?:ask|tell)\s+(claude|codex|code\s+x|gemini|cursor)\s+(?:in|on)\s+(.+?)\s+(?:to|about)\s+(.+)$/i);
      if (am) {
        const provider = parseProvider(am[1]);
        const project = matchProject(am[2], projects);
        if (provider && project) return { type: 'new-chat', provider, project, prompt: am[3].trim() };
      }
    }

    // 7. Race / Split / Queue.
    {
      const rm = clean.match(/^(?:start\s+(?:a\s+)?)?(race|split)(?:\s+the\s+work)?(?:\s+(.+))?$/i);
      if (rm) {
        const kind = rm[1].toLowerCase();
        const rest = (rm[2] || '').trim();
        let project = null, prompt = '';
        const inProj = rest.match(/^(?:(.+?)\s+)?in\s+(.+)$/i);
        if (inProj) {
          project = matchProject(inProj[2], projects);
          prompt = (inProj[1] || '').trim();
        } else if (rest) {
          project = matchProject(rest, projects);
          if (!project) prompt = rest;
        }
        return { type: kind, project, prompt };
      }
    }
    {
      const qm = clean.match(/^(?:queue|schedule)(?:\s+(?:a\s+)?task)?(?:\s+(.+))?$/i);
      if (qm) {
        const rest = (qm[1] || '').trim();
        let project = null, prompt = '';
        const inProj = rest.match(/^(?:(.+?)\s+)?in\s+(.+)$/i);
        if (inProj) {
          project = matchProject(inProj[2], projects);
          prompt = (inProj[1] || '').trim();
        } else if (rest) {
          prompt = rest;
        }
        return { type: 'queue', project, prompt };
      }
    }

    // 8. Switch to chat or project: "switch to <name>", "go to <name>", "open <name>".
    {
      const sm = clean.match(/^(?:switch\s+to|go\s+to|open|jump\s+to)\s+(.+)$/i);
      if (sm) {
        const target = sm[1].trim();
        const act = matchActivity(target, activity);
        const proj = matchProject(target, projects);
        // Prefer exact/strong project match over weaker folder match in activity when user names a project not matching chat title.
        if (proj && (!act || similarity(target, proj.name) > Math.max(similarity(target, act.title || ''), similarity(target, act.folder || '') * 0.92))) {
          return { type: 'open-project', project: proj };
        }
        if (act) return { type: 'switch-chat', activity: act };
        if (proj) return { type: 'open-project', project: proj };
      }
    }

    return { type: 'dictate', text };
  }

  /* ---------- Browser Execution (only runs when invoked in the app UI) ---------- */
  function findPendingTarget() {
    if (typeof Triage === 'object' && Triage.isOpen && Triage.isOpen()) {
      return Triage.currentPending();
    }
    const inChat = !!(window.ChatUI && ChatUI.isOpen && ChatUI.isOpen());
    const oc = openChat();
    if (inChat && oc && oc.key) {
      const cur = (S.activity || []).find(x => x.key === oc.key);
      if (cur && cur.pending && cur.pending.length) return { chat: cur, pending: cur.pending[0] };
    }
    const waiting = typeof awaiting === 'function' ? awaiting().filter(x => x.pending && x.pending.length) : [];
    if (waiting.length === 1) return { chat: waiting[0], pending: waiting[0].pending[0] };
    if (waiting.length > 1) return { multiple: waiting };
    return null;
  }

  async function answerDecision(target, body, label, { flashHud, speakFeedback }) {
    await api('/api/chat/permission', { key: target.chat.key, requestId: target.pending.requestId, ...body });
    if (typeof Triage === 'object' && Triage.isOpen && Triage.isOpen() && Triage.onVoiceAnswered) {
      Triage.onVoiceAnswered(target.chat, body.decision);
    }
    flashHud('done', label, target.chat.title || '', 1800);
    speakFeedback('confirm', `${label}.`);
    return { handled: true, ok: true };
  }

  async function route(rawText, opts = {}) {
    const { confirmRisky = true, askConfirm = () => {}, flashHud = () => {}, speakFeedback = () => {} } = opts;
    const inChat = !!(window.ChatUI && ChatUI.isOpen && ChatUI.isOpen());
    const inTriage = !!(typeof Triage === 'object' && Triage.isOpen && Triage.isOpen());
    const ta = inChat ? $('cText') : $('v6LText');
    const ctx = {
      inChat,
      inTriage,
      chatBusy: !!(inChat && openChat() && (C.state === 'busy' || C.state === 'waiting')),
      hasDraft: !!(ta && ta.value.trim()),
      projects: (S && S.projects) || [],
      activity: (S && S.activity) || [],
    };
    const cmd = parse(rawText, ctx);
    if (cmd.type === 'empty' || cmd.type === 'dictate') return { handled: false, cmd };

    if (cmd.type === 'voice-mute-wake') {
      if (window.VoiceUI && VoiceUI.toggleWakeMute) {
        const cur = VoiceUI.state().wakeMute;
        if (cur !== cmd.mute) await VoiceUI.toggleWakeMute();
      }
      flashHud('done', cmd.mute ? 'Wake word muted' : 'Wake word active', '', 1600);
      return { handled: true };
    }

    if (cmd.type === 'continuous') {
      if (typeof voiceSaveConfig === 'function') await voiceSaveConfig({ continuousMode: cmd.enabled });
      flashHud('done', cmd.enabled ? 'Continuous mode on' : 'Continuous mode off', cmd.enabled ? 'Re-arms mic after each reply' : '', 2200);
      speakFeedback('confirm', cmd.enabled ? 'Continuous mode on.' : 'Continuous mode off.');
      return { handled: true };
    }

    if (cmd.type === 'navigate') {
      if (inChat) ChatUI.close();
      if (cmd.view === 'skills' && typeof Skills !== 'undefined' && Skills.open) Skills.open();
      else go(cmd.view);
      flashHud('done', `Opened ${cmd.view}`, '', 1500);
      speakFeedback('confirm', `Opened ${cmd.view}.`);
      return { handled: true };
    }

    if (cmd.type === 'setup') {
      if (cmd.section && typeof openSetupAt === 'function') await openSetupAt(cmd.section);
      else await openSetup();
      flashHud('done', cmd.section === 'st-voice' ? 'Voice settings' : 'Setup', '', 1500);
      return { handled: true };
    }

    if (cmd.type === 'palette') {
      openPalette('');
      flashHud('done', 'Search & commands', '', 1200);
      return { handled: true };
    }

    if (cmd.type === 'companion') {
      if (typeof aideOn === 'function' && !aideOn()) {
        flashHud('error', 'Companion is off', 'Enable it in Setup → Companion', 2600);
        return { handled: true, ok: false };
      }
      if (inChat) ChatUI.close();
      await go('aide');
      flashHud('done', 'Opened Companion', cmd.prompt || '', 1800);
      return { handled: true };
    }

    if (cmd.type === 'commander') {
      if (typeof openCommander === 'function') await openCommander();
      if (cmd.prompt && $('cText')) {
        $('cText').value = cmd.prompt;
        $('cText').dispatchEvent(new Event('input', { bubbles: true }));
      }
      flashHud('done', 'Opened Commander', cmd.prompt || '', 1800);
      return { handled: true };
    }

    if (cmd.type === 'switch-chat' && cmd.activity) {
      openActivity(cmd.activity);
      flashHud('done', 'Switched chat', cmd.activity.title || cmd.activity.folder || '', 1800);
      speakFeedback('confirm', `Switched to ${cmd.activity.title || cmd.activity.folder || 'chat'}.`);
      return { handled: true };
    }

    if (cmd.type === 'open-project' && cmd.project) {
      if (inChat) ChatUI.close();
      openWorld(cmd.project.cwd);
      flashHud('done', cmd.project.name, '', 1600);
      speakFeedback('confirm', `Opened ${cmd.project.name}.`);
      return { handled: true };
    }

    if (cmd.type === 'next-chat' || cmd.type === 'prev-chat') {
      const list = (S.activity || []).filter(x => !x.parentKey);
      if (!list.length) { flashHud('done', 'No open chats', '', 1600); return { handled: true }; }
      const idx = inChat && openChat() ? list.findIndex(x => x.key === C.key) : -1;
      const nextIdx = cmd.type === 'next-chat' ? (idx + 1) % list.length : (idx - 1 + list.length) % list.length;
      openActivity(list[nextIdx]);
      flashHud('done', list[nextIdx].title || 'Switched chat', '', 1600);
      return { handled: true };
    }

    if (cmd.type === 'new-chat') {
      if (cmd.project && cmd.prompt && typeof startChat === 'function') {
        const prov = cmd.provider && cmd.provider !== 'both' ? cmd.provider : 'claude';
        flashHud('done', `Starting ${prov} in ${cmd.project.name}`, cmd.prompt.slice(0, 90), 2200);
        speakFeedback('confirm', `Starting ${prov} in ${cmd.project.name}.`);
        await startChat({ cwd: cmd.project.cwd, prov, initialText: cmd.prompt, send: true });
        return { handled: true };
      }
      openNewChat({ cwd: cmd.project ? cmd.project.cwd : null, text: cmd.prompt || '' });
      flashHud('done', 'New chat', cmd.project ? cmd.project.name : '', 1600);
      return { handled: true };
    }

    if (cmd.type === 'race' || cmd.type === 'split') {
      const cwd = cmd.project ? cmd.project.cwd : (inChat && openChat() && C.info ? C.info.cwd : null);
      openRaceDialog(cwd, cmd.type === 'split' ? 'split' : undefined);
      if (cmd.prompt && $('rcText')) { $('rcText').value = cmd.prompt; $('rcText').dispatchEvent(new Event('input', { bubbles: true })); }
      flashHud('done', cmd.type === 'split' ? 'Split work' : 'Race', cmd.project ? cmd.project.name : '', 1800);
      return { handled: true };
    }

    if (cmd.type === 'queue') {
      const cwd = cmd.project ? cmd.project.cwd : (inChat && openChat() && C.info ? C.info.cwd : null);
      openTaskDialog(cwd, cmd.prompt || '');
      flashHud('done', 'Queue task', cmd.project ? cmd.project.name : '', 1800);
      return { handled: true };
    }

    if (cmd.type === 'stop-chat') {
      if (inChat && $('cStop') && !$('cStop').hidden) {
        $('cStop').click();
        flashHud('done', 'Stopped', '', 1500);
        speakFeedback('confirm', 'Stopped.');
        return { handled: true };
      }
      if (inChat && typeof activeTargets === 'function' && openChat() && C.provider !== 'openclaw') {
        const active = activeTargets();
        if (active.length) {
          C.interruptedAt = Date.now();
          await Promise.all(active.map(x => api('/api/chat/interrupt', { key: x.key }).catch(() => {})));
          flashHud('done', `Stopped ${active.map(x => x.name).join(' and ')}`, '', 1500);
          speakFeedback('confirm', 'Stopped.');
          return { handled: true };
        }
      }
      flashHud('done', 'Nothing running right now', '', 1600);
      return { handled: true };
    }

    if (cmd.type === 'pin-chat') {
      if (inChat && $('cFav') && !$('cFav').hidden) {
        $('cFav').click();
        flashHud('done', 'Toggled pin', '', 1500);
        return { handled: true };
      }
      flashHud('done', 'Open a chat to pin it', '', 1600);
      return { handled: true };
    }

    if (cmd.type === 'close-chat') {
      if (inChat && openChat() && C.key) {
        const cur = (S.activity || []).find(x => x.key === C.key);
        if (cur && typeof closeActivity === 'function') await closeActivity(cur);
        else ChatUI.close();
        flashHud('done', 'Closed chat', '', 1500);
        return { handled: true };
      }
      return { handled: true };
    }

    if (cmd.type === 'send-draft') {
      if (inChat && $('cCompose')) {
        $('cCompose').requestSubmit ? $('cCompose').requestSubmit() : $('cSend')?.click();
        flashHud('done', 'Sent', '', 1300);
        speakFeedback('confirm', 'Sent.');
        return { handled: true };
      }
      if (!inChat && typeof V6Home === 'object' && V6Home.launch) {
        await V6Home.launch();
        flashHud('done', 'Started chat', '', 1300);
        return { handled: true };
      }
      return { handled: false };
    }

    if (cmd.type === 'clear-draft') {
      if (ta) {
        ta.value = '';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        if (inChat && typeof grow === 'function') grow();
      }
      flashHud('done', 'Draft cleared', '', 1300);
      return { handled: true };
    }

    if (cmd.type === 'add-partner' && cmd.provider && cmd.provider !== 'both') {
      if (!inChat || !openChat() || !C.key) { flashHud('done', 'Open a chat first', '', 1800); return { handled: true }; }
      if (cmd.provider === C.provider) { flashHud('done', `${cmd.provider} is already this chat`, '', 1800); return { handled: true }; }
      if (typeof ensureCompanion === 'function') {
        await ensureCompanion(cmd.provider);
        if (typeof focusMate === 'function') focusMate(cmd.provider);
        if (typeof renderCrew === 'function') renderCrew();
      } else {
        await api('/api/chat/companion', { key: C.key, kind: cmd.provider });
      }
      flashHud('done', `Brought in ${cmd.provider}`, '', 1800);
      speakFeedback('confirm', `Brought in ${cmd.provider}.`);
      return { handled: true };
    }

    if (cmd.type === 'target-crew') {
      if (!inChat || !openChat()) { flashHud('done', 'Open a chat first', '', 1600); return { handled: true }; }
      if (cmd.target === 'both') {
        if (typeof duo === 'function' && duo() && typeof setTarget === 'function') {
          setTarget('both');
          flashHud('done', 'Writing to both', '', 1500);
          return { handled: true };
        }
        flashHud('done', 'Add another assistant first', '', 2000);
        return { handled: true };
      }
      if (cmd.target === C.provider && typeof setTarget === 'function') {
        setTarget('main');
        flashHud('done', `Writing to ${cmd.target}`, '', 1500);
        return { handled: true };
      }
      const avail = typeof crewKinds === 'function' ? crewKinds() : [];
      if (avail.includes(cmd.target) && typeof focusMate === 'function' && typeof setTarget === 'function') {
        focusMate(cmd.target);
        setTarget('comp');
        flashHud('done', `Writing to ${cmd.target}`, '', 1500);
        return { handled: true };
      }
      flashHud('done', `${cmd.target} isn’t in this chat`, '', 2000);
      return { handled: true };
    }

    if (cmd.type === 'switch-model') {
      if (!inChat || !openChat()) { flashHud('done', 'Open a chat to switch models', '', 1800); return { handled: true }; }
      const src = C.target === 'comp' && typeof duo === 'function' && duo() ? 'comp' : 'main';
      if (src === 'comp' && typeof ensureCompanion === 'function') await ensureCompanion().catch(() => {});
      const list = (C.mi && C.mi[src] && C.mi[src].models) || [];
      const want = norm(cmd.model).replace(/\s+/g, '');
      const hit = list.find(m => norm(m.value || '').replace(/\s+/g, '') === want || norm(m.label || '').replace(/\s+/g, '') === want)
        || list.find(m => norm(m.label || '').replace(/\s+/g, '').includes(want) || norm(m.value || '').replace(/\s+/g, '').includes(want));
      if (hit && typeof pickModel === 'function') {
        await pickModel(src, { model: hit.value });
        flashHud('done', 'Switched model', hit.label || hit.value, 1800);
        speakFeedback('confirm', `Switched to ${hit.label || cmd.model}.`);
        return { handled: true };
      }
      flashHud('error', `Model “${cmd.model}” not found`, '', 2200);
      return { handled: true, ok: false };
    }

    if (cmd.type === 'briefing') {
      const waitList = typeof awaiting === 'function' ? awaiting() : [];
      const workList = typeof atWork === 'function' ? atWork() : [];
      const brief = window.VoiceDigest && VoiceDigest.formatBriefing
        ? VoiceDigest.formatBriefing({ awaiting: waitList, working: workList })
        : { headline: 'Status', summary: `${waitList.length} waiting · ${workList.length} working`, spoken: `${waitList.length} waiting and ${workList.length} working.` };
      flashHud('done', brief.headline, brief.summary, 5200);
      speakFeedback('confirm', brief.spoken);
      if (waitList.length && typeof toast === 'function') {
        toast(`${brief.headline} — ${brief.summary}`, 6500, typeof Triage === 'object' ? { label: 'Open triage', run: () => Triage.open() } : null);
      }
      return { handled: true, brief };
    }
    if (cmd.type === 'mission') {
      if (typeof Mission === 'object' && Mission.open) {
        Mission.open('all');
        flashHud('done', 'Mission control', 'Live agents side by side', 1800);
        speakFeedback('confirm', 'Opened mission control.');
        return { handled: true };
      }
      return { handled: false, cmd };
    }
    if (cmd.type === 'terminal') {
      if (window.TermUI && !window.REMOTE) {
        if (cmd.action === 'close') { TermUI.close(); flashHud('done', 'Terminal hidden', '', 1400); return { handled: true }; }
        await TermUI.open({ newTab: cmd.action === 'new' });
        flashHud('done', cmd.action === 'new' ? 'New terminal tab' : 'Opened terminal', '', 1600);
        return { handled: true };
      }
      return { handled: false, cmd };
    }
    if (cmd.type === 'triage') {
      if (typeof Triage === 'object' && Triage.open) {
        Triage.open({ speak: true });
        const n = typeof awaiting === 'function' ? awaiting().length : 0;
        flashHud('done', n ? `Triage · ${n} waiting` : 'All clear', n ? 'Say allow, deny, or next' : '', 2200);
        return { handled: true };
      }
      return { handled: false, cmd };
    }
    if (cmd.type === 'triage-act' && typeof Triage === 'object' && Triage.voiceAction) {
      Triage.voiceAction(cmd.action);
      const labels = { next: 'Next item', prev: 'Previous item', seen: 'Marked as read', open: 'Opened chat', close: 'Closed triage' };
      flashHud('done', labels[cmd.action] || 'Done', '', 1400);
      return { handled: true };
    }

    if (cmd.type === 'what-needs-me') {
      const list = typeof awaiting === 'function' ? awaiting() : [];
      if (!list.length) {
        flashHud('done', 'All clear — nothing waiting on you', '', 2200);
        speakFeedback('confirm', 'Nothing is waiting on you right now.');
        return { handled: true };
      }
      if (list.length === 1) {
        openActivity(list[0]);
        const p = (list[0].pending || [])[0];
        const summary = p ? (p.question ? 'has a question for you' : `wants to use ${p.toolName || 'a tool'}`) : 'needs you';
        flashHud('done', `${list[0].title || 'A chat'} needs you`, summary, 2800);
        speakFeedback('confirm', `${list[0].title || 'A chat'} ${summary}.`);
      } else {
        if (inChat) ChatUI.close();
        go('hub');
        flashHud('done', `${list.length} chats need you`, list.slice(0, 3).map(x => x.title || x.folder).join(' · '), 3200);
        speakFeedback('confirm', `${list.length} chats need you: ${list.slice(0, 2).map(x => x.title || x.folder).join(' and ')}.`);
      }
      return { handled: true };
    }

    if (cmd.type === 'approve' || cmd.type === 'always-allow' || cmd.type === 'deny' || cmd.type === 'pick-option') {
      const target = findPendingTarget();
      if (!target) {
        flashHud('done', 'No approval waiting right now', '', 1800);
        return { handled: true };
      }
      if (target.multiple) {
        if (inChat) ChatUI.close();
        go('hub');
        flashHud('done', `${target.multiple.length} chats waiting — open one first`, '', 2600);
        speakFeedback('confirm', `${target.multiple.length} chats are waiting. Open one first.`);
        return { handled: true };
      }
      if (cmd.type === 'pick-option') {
        const qs = target.pending.questions;
        const q = qs && qs[0];
        const opt = q && q.options && q.options[cmd.index];
        if (!opt) {
          flashHud('error', `Option ${cmd.index + 1} isn’t available`, '', 2200);
          return { handled: true, ok: false };
        }
        return answerDecision(target, { decision: 'allow', answers: { [q.question]: opt.label } }, `Picked option ${cmd.index + 1}: ${opt.label}`, { flashHud, speakFeedback });
      }
      if (cmd.type === 'deny') {
        return answerDecision(target, { decision: 'deny', message: cmd.note || '' }, 'Denied', { flashHud, speakFeedback });
      }
      const decision = cmd.type === 'always-allow' ? 'always' : 'allow';
      const risky = cmd.type === 'always-allow' || isRiskyPending(target.pending);
      if (confirmRisky && risky) {
        const what = target.pending.detail || target.pending.summary || target.pending.toolName || 'this action';
        askConfirm(
          decision === 'always' ? 'Confirm Always Allow?' : `Confirm ${target.pending.toolName || 'action'}?`,
          String(what).slice(0, 110),
          () => answerDecision(target, { decision }, decision === 'always' ? 'Always allowed' : 'Allowed', { flashHud, speakFeedback })
        );
        return { handled: true };
      }
      return answerDecision(target, { decision }, decision === 'always' ? 'Always allowed' : 'Allowed', { flashHud, speakFeedback });
    }

    return { handled: false, cmd };
  }

  const exported = {
    stripWakePrefix,
    afterWake,
    parseProvider,
    matchProject,
    matchActivity,
    isRiskyPending,
    parse,
    route,
  };
  if (typeof window === 'object') window.VoiceRouter = exported;
  return exported;
})();

if (typeof module === 'object' && module.exports) module.exports = VoiceRouter;
