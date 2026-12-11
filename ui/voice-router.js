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

  // ---------- naming a chat by voice ----------
  // What was said, as a command: no "can you", "please", "um" in front, no "?" at the end, and no pause comma
  // in its first words ("Open, the …"). Only for finding a command; dictation keeps the words as they were.
  function commandText(s) {
    let t = String(s || '').trim().replace(/[.!?]+$/g, '').trim();
    for (let i = 0; i < 4; i++) {
      const was = t;
      t = t.replace(/^(?:(?:hey|okay|ok|so|um+|uh+|and|then|please)\b[\s,]*)+/i, '')
        .replace(/^(?:can|could|would|will)\s+you\s+(?:please\s+)?/i, '')
        .replace(/^(?:i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to|let'?s)\s+/i, '');
      if (t === was) break;
    }
    t = t.replace(/[\s,]+please$/i, '').replace(/\s+for\s+me$/i, '');
    return t.replace(/^((?:[\w']+\s+){0,2}?[\w']+)\s*,\s+/, '$1 ').trim();
  }

  const CHAT_WORD = /^(?:chat|conversation|thread|session)$/i;
  const STOP_WORDS = new Set(['the', 'a', 'an', 'my', 'our', 'your', 'that', 'this', 'of', 'for', 'to', 'in', 'on', 'and', 'with', 'now', 'about', 'chat', 'conversation', 'thread', 'session', 'one', 'please']);
  const bare = w => String(w || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const contentWords = s => norm(s).split(' ').filter(w => w && !STOP_WORDS.has(w));
  const wordHit = (w, list) => list.some(x => x === w
    || (w.length >= 4 && x.length >= 4 && (x.startsWith(w) || w.startsWith(x)))
    || (w.length >= 5 && x.length >= 5 && editDistance(w, x) <= 1));

  // "the neon rain shader chat" → its name, and whether "chat" was said (which makes it plainly a chat).
  function chatName(phrase) {
    let words = String(phrase || '').replace(/[“”"]/g, '').trim().split(/\s+/).filter(Boolean);
    let explicit = false;
    while (words.length > 1 && /^(?:the|my|our|that|a|an)$/.test(bare(words[0]))) words.shift();
    if (words.length > 2 && bare(words[0]) === 'chat' && /^(?:called|named|about)$/.test(bare(words[1]))) { words = words.slice(2); explicit = true; }
    while (words.length > 1 && CHAT_WORD.test(bare(words[words.length - 1]))) { words.pop(); explicit = true; }
    const name = words.join(' ').replace(/[\s,.:;!?]+$/, '');
    return { name, explicit, here: /^(?:this|here|this one|the current one|current)$/.test(norm(name)) };
  }

  // How well a spoken name fits a title: how much of what was said is in it, and how much of it was said.
  function titleFit(spoken, title) {
    const s = contentWords(spoken), t = contentWords(title);
    if (!s.length || !t.length) return { precision: 0, recall: 0 };
    return { precision: s.filter(w => wordHit(w, t)).length / s.length, recall: t.filter(w => wordHit(w, s)).length / t.length };
  }

  // The chat a spoken name means: an open one, or one from a project's history. Most of what was said has to be in
  // its title, and enough of the title said; saying "chat" is enough for a word or two. strict: a verb that also
  // starts ordinary sentences (tell, ask, message) and no "chat" said, so half the title at least.
  function findChat(name, ctx, { explicit = false, strict = false } = {}) {
    if (!contentWords(name).length) return null;
    const activity = ctx.activity || [];
    const openIds = new Set(activity.map(x => String(x.sessionId || '').toLowerCase()).filter(Boolean));
    const cands = activity.map(x => ({ title: x.title || '', activity: x, open: true, updated: Infinity }));
    for (const p of ctx.projects || []) for (const s of p.sessions || []) {
      if (s && s.title && s.id && !openIds.has(String(s.id).toLowerCase())) cands.push({ title: s.title, session: s, project: p, open: false, updated: s.updated || 0 });
    }
    let best = null;
    for (const c of cands) {
      const f = titleFit(name, c.title);
      const ok = f.precision >= 0.75 && (f.recall >= 0.5 || (explicit && f.recall > 0) || (!strict && c.open && f.recall > 0 && similarity(name, c.title) > 44));
      if (!ok) continue;
      const score = f.precision * 0.6 + f.recall * 0.4 + (c.open ? 0.05 : 0);
      if (!best || score > best.score || (score === best.score && c.updated > best.c.updated)) best = { c, score };
    }
    return best ? { ...best.c, score: best.score } : null;
  }
  const chatHit = c => (c.activity ? { activity: c.activity } : { session: c.session, project: c.project });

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

    // What was said as a command, for the commands below that name chats and projects.
    const said = commandText(clean);

    // 6. New chat: "[open/start/create] [a] new [provider] chat [in <project>] [about/to/and ask it to <prompt>]"
    //    OR "ask <provider> in <project> to <prompt>".
    {
      const nm = said.match(/^(?:(?:start|open|create|make|begin)(?:\s+up)?\s+)?(?:(?:a|another)\s+)?(?:brand\s+)?new\s+(?:(claude|codex|code\s+x|gemini|cursor)\s+)?(?:chat|conversation|session)(?:\s+with\s+(claude|codex|code\s+x|gemini|cursor))?(?:\s+(.+))?$/i);
      if (nm) {
        const provider = parseProvider(nm[1] || nm[2]) || null;
        const rest = (nm[3] || '').trim();
        // What comes before the words to send: "about", "to", "saying", "and ask it to", "asking it to", …
        const intro = /^(?:(?:and\s+)?(?:ask|tell)\s+(?:it|them)\s+(?:to\s+)?|(?:and\s+)?(?:say|ask|tell)\s+|asking\s+(?:it\s+|them\s+)?(?:to\s+)?|telling\s+(?:it\s+|them\s+)?(?:to\s+)?|saying\s+|about\s+|to\s+|that\s+says\s+|with\s+(?:the\s+)?(?:message|prompt)\s+)/i;
        if (!rest) return { type: 'new-chat', provider, project: null, prompt: '' };
        const inm = rest.match(/^(?:in|for|on|inside)\s+(.+)$/i);
        if (inm) {
          // The project, then what to send: the split whose project fits best ("in Path to Glory" stays one name).
          const toks = inm[1].split(/\s+/);
          let pick = null;
          for (let i = 1; i < toks.length; i++) {
            const tail = toks.slice(i).join(' '), im = tail.match(intro);
            if (!im && !/[,:;]$/.test(toks[i - 1])) continue;
            const name = toks.slice(0, i).join(' ').replace(/[,:;]+$/, '');
            const project = matchProject(name, projects);
            if (!project) continue;
            const sc = similarity(name, project.name);
            if (!pick || sc > pick.sc) pick = { sc, project, prompt: (im ? tail.slice(im[0].length) : tail).trim() };
          }
          if (pick) return { type: 'new-chat', provider, project: pick.project, prompt: pick.prompt };
          return { type: 'new-chat', provider, project: matchProject(inm[1], projects), prompt: '' };
        }
        const im = rest.match(intro);
        if (im) return { type: 'new-chat', provider, project: null, prompt: rest.slice(im[0].length).trim() };
        // Anything else after "new chat" ("New chat bubbles should fade in") is prose.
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

    // 8. A message for another chat: "send a message to <chat> saying …", "tell <chat> to …", "message <chat>, …",
    //    "ask <chat> whether …". The chat is open or in a project's history; "this chat" is the open one.
    {
      let m = said.match(/^(?:send|write|post)\s+(?:(?:a|the)\s+)?(?:message|note|this|it|that|word)?\s*(?:to|in|into|over\s+to)\s+(.+)$/i);
      let verb = 'send';
      if (!m) {
        const tm = said.match(/^(tell|ask|message|text|ping)\s+(.+)$/i);
        if (tm) { verb = tm[1].toLowerCase(); m = [tm[0], tm[2]]; }
      }
      if (m) {
        const toks = m[1].split(/\s+/);
        let named = false, best = null;
        // Where the chat's name ends: before "to", "saying", "that", "whether", …, at a comma or colon, after "chat", or at
        // the end. Every place is tried: a title can have a colon of its own ("Hydroponics sim: fix nutrient drift chat"),
        // so a name followed by "chat" wins, then the closest fit.
        const better = (a, b) => !b || (a.explicit !== b.explicit ? a.explicit : a.score > b.score);
        for (let i = 1; i <= toks.length; i++) {
          const next = bare(toks[i]);
          const cut = i === toks.length || /[,:;]$/.test(toks[i - 1]) || CHAT_WORD.test(bare(toks[i - 1]))
            || /^(?:to|saying|that|asking|telling|whether|if|about|and)$/.test(next);
          if (!cut) continue;
          const nm = chatName(toks.slice(0, i).join(' ').replace(/[,:;]+$/, ''));
          if (nm.explicit) named = true;
          let message = toks.slice(i).join(' ').replace(/^[\s,:;—–-]+/, '');
          message = message.replace(/^(?:and\s+)?(?:saying|say|that\s+says|that|(?:telling|asking|tell|ask)\s+(?:it|them)(?:\s+to)?)\s+/i, '');
          if (verb === 'tell') message = message.replace(/^to\s+/i, '');
          message = message.trim();
          if (nm.here && ctx.inChat) { best = { cmd: { type: 'send-to-chat', current: true, message }, explicit: true, score: 9 }; break; }
          const c = findChat(nm.name, ctx, { explicit: nm.explicit, strict: verb !== 'send' && !nm.explicit });
          const cand = c && { cmd: { type: 'send-to-chat', ...chatHit(c), title: c.title, message }, explicit: nm.explicit, score: c.score };
          if (cand && better(cand, best)) best = cand;
        }
        if (best) return best.cmd;
        if (named && ctx.source === 'wake') return { type: 'not-found', target: chatName(toks.join(' ')).name.replace(/\s+(?:saying|to|that)\s.*$/i, '') };
      }
    }

    // 9. Switch to chat or project: "switch to <name>", "go back to the <name> chat", "open <name>", "take me to …".
    {
      const sm = said.match(/^(?:switch(?:\s+(?:over|chats?|back))?\s+to|go\s+(?:back\s+|over\s+)?to|open(?:\s+up)?|jump\s+(?:back\s+)?to|take\s+me\s+(?:back\s+)?to|bring\s+up|pull\s+up|show\s+me|head\s+(?:back\s+)?to)\s+(.+)$/i);
      if (sm) {
        const target = sm[1].trim();
        const nm = chatName(target);
        const chat = findChat(nm.name, ctx, { explicit: nm.explicit });
        // A project by its name, unless "chat" was said: the better fit of the two.
        const proj = nm.explicit ? null : matchProject(target, projects);
        if (proj && (!chat || similarity(target, proj.name) >= similarity(nm.name, chat.title))) return { type: 'open-project', project: proj };
        if (chat) return { type: 'switch-chat', ...chatHit(chat), title: chat.title };
        const act = matchActivity(target, activity);
        if (act) return { type: 'switch-chat', activity: act, title: act.title };
        if (proj) return { type: 'open-project', project: proj };
        // Said to Switcher by name: it was meant for it, so say what wasn't found rather than type it into a chat.
        if (ctx.source === 'wake') return { type: 'not-found', target: nm.name };
      }
    }

    return { type: 'dictate', text };
  }

  /* ---------- Browser Execution (only runs when invoked in the app UI) ---------- */
  // Opens a chat voice named, open now or from history (as Ctrl+K does), and waits until it shows.
  async function openNamedChat(cmd) {
    if (cmd.activity) return openActivity(cmd.activity);
    const id = cmd.session.id;
    if (typeof isRunning === 'function' && isRunning(id) && !(typeof liveOf === 'function' && liveOf(id))) return ChatUI.watch({ sessionId: id, source: 'terminal' });
    return ChatUI.open({ sessionId: id });
  }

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
    const { confirmRisky = true, askConfirm = () => {}, flashHud = () => {}, speakFeedback = () => {}, source = null } = opts;
    const inChat = !!(window.ChatUI && ChatUI.isOpen && ChatUI.isOpen());
    const inTriage = !!(typeof Triage === 'object' && Triage.isOpen && Triage.isOpen());
    const ta = inChat ? $('cText') : $('v6LText');
    const ctx = {
      source,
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

    if (cmd.type === 'switch-chat' && (cmd.activity || cmd.session)) {
      const name = cmd.title || (cmd.activity && cmd.activity.folder) || 'chat';
      await openNamedChat(cmd);
      flashHud('done', 'Switched chat', name, 1800);
      speakFeedback('confirm', `Switched to ${name}.`);
      return { handled: true };
    }

    if (cmd.type === 'send-to-chat') {
      const was = openChat() ? C.key : null;
      const already = cmd.current || (cmd.activity && was && (cmd.activity.key === was || cmd.activity.parentKey === was));
      if (!already) {
        await openNamedChat(cmd);
        // Only once that chat is the one showing: the words must never land in the chat it was said in.
        const now = openChat();
        if (!now || now.key === was) {
          flashHud('error', 'Couldn’t open that chat', cmd.title || '', 2600);
          return { handled: true, ok: false };
        }
      }
      if (!cmd.message) {
        flashHud('done', 'Switched chat', cmd.title || '', 1600);
        if ($('cText')) $('cText').focus();
        return { handled: true };
      }
      // Typed in and sent like any dictation there (countdown, at once, or left as a draft, as set in Voice).
      return { handled: false, dictate: cmd.message, cmd };
    }

    if (cmd.type === 'not-found') {
      flashHud('error', `No chat called “${String(cmd.target || '').slice(0, 40)}”`, 'Say “open” and words from its title', 3000);
      speakFeedback('confirm', 'I couldn’t find that chat.');
      return { handled: true, ok: false };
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
      // With something to send and no project named: the project of the chat it was said in, or Home's picked one.
      const here = !cmd.project && cmd.prompt
        ? ((inChat && openChat() && C.info && C.info.cwd) || (typeof V6Home === 'object' && V6Home.pickedCwd && V6Home.pickedCwd()) || null)
        : null;
      const proj = cmd.project || (here && (S.projects || []).find(p => p.cwd === here)) || (here ? { cwd: here, name: here.split(/[\\/]/).filter(Boolean).pop() } : null);
      if (proj && cmd.prompt && typeof startChat === 'function') {
        const prov = cmd.provider && cmd.provider !== 'both' ? cmd.provider : 'claude';
        flashHud('done', `Starting ${prov} in ${proj.name}`, cmd.prompt.slice(0, 90), 2200);
        speakFeedback('confirm', `Starting ${prov} in ${proj.name}.`);
        await startChat({ cwd: proj.cwd, prov, initialText: cmd.prompt, send: true });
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
