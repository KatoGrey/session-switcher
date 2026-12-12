'use strict';
/* The chat window: its state, Markdown and code, the ledger (what a chat produced), drawing the conversation, scrolling and export. */

const $c = id => (id[0] === '[' ? document.querySelector(id) : document.getElementById(id));
const C = {
  comps: {}, crewKinds: [], focus: null, compHist: {},
  key: null, info: null, sessionId: null, es: null, lastSeq: 0, gen: 0, state: null, watch: null, watchSig: '',
  attachments: [], historyStart: 0, historyCursor: null, liveText: {}, liveTimer: null, interruptedAt: 0, title: '', folder: '', model: '', provider: 'claude',
  // The Codex helper working inside a Claude chat, which one your next message goes to, and each one's model.
  comp: null, compThread: null, target: 'main', mi: { main: null, comp: null },
  // How full each one's context window is (see setCtx), and whether we've offered to summarize.
  ctx: { main: null, comp: null }, ctxWarned: {},
  // Files put back with Undo, for each one's next catch-up.
};
const PROV_NAME = { claude: 'Claude', codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini', openclaw: 'OpenClaw' };
const codexOK = () => !!(S.codex && S.codex.enabled && S.codex.signedIn);
// The other assistant in this chat: the one working with it, else the one you picked, else the usual
// one (Codex for Claude; Claude for Codex and for Gemini).
const partnerProv = () => (C.comp && C.comp.provider) || (C.mate && C.mate !== C.provider ? C.mate : null) || ['claude', 'codex', 'gemini', 'cursor'].find(k => k !== C.provider && kindReady(k)) || (C.provider === 'claude' ? 'codex' : 'claude');
// Whether an assistant can be brought in now.
const kindReady = k => (k === 'cursor' ? cursorReady() : k === 'codex' ? codexOK() : k === 'gemini' ? (typeof geminiReady === 'function' && geminiReady()) : !!(typeof current === 'function' && current() && canLaunch(current())));
const partnerOK = () => kindReady(partnerProv());
// (Not in Companion: its chats are limited to the web, and a partner wouldn't be.)
const duo = () => !C.watch && PAGE_ARGS.get('aide') !== '1' && PAGE_ARGS.get('aidepane') !== '1' && ['claude', 'codex', 'gemini', 'cursor'].includes(C.provider) && (partnerOK() || !!C.comp);
// The others that could be the partner instead.
const otherMates = () => ['claude', 'codex', 'gemini', 'cursor'].filter(k => k !== C.provider && k !== partnerProv() && kindReady(k));
const provFor = src => (src === 'comp' ? partnerProv() : C.provider);
const keyFor = src => (src === 'comp' ? C.comp && C.comp.key : C.key);
// With three in a chat, 'comp' means whichever partner is in view at the moment. A card or bar belongs
// to the one it came from, whoever's in view by the time you click it, so it notes which.
const compKind = src => (src === 'comp' ? partnerProv() : null);
const keyOfCard = (el, src) => (el && el._kind ? (C.comps[el._kind] || {}).key : keyFor(src));
const cardsOf = (sel, src) => [...$c('cFeed').querySelectorAll(`${sel}[data-src="${src}"]`)].filter(x => !x._kind || x._kind === compKind(src));
const MODE_LABELS = { default: 'Ask before acting', acceptEdits: 'Accept edits', plan: 'Plan only', auto: 'Auto', bypassPermissions: 'Skip all checks', dontAsk: 'Never ask', 'accept-edits': 'Edit files', full: 'Full access' };
const STATE_LABELS = { starting: 'Starting', ready: 'Ready', busy: 'Working', waiting: 'Needs your OK', ended: 'Stopped', watching: 'Watching live', readonly: 'Read-only' };
const ARTIFACT_RE = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+/g;
const FILE_EXT = 'md|markdown|mdx|txt|json|jsonl|csv|tsv|log|html?|css|js|mjs|cjs|ts|tsx|jsx|py|ya?ml|toml|xml|sh|ps1|bat|cmd|lua|luau|cs|java|go|rs|sql|ini|png|jpe?g|gif|webp|svg|mp4|m4v|webm|mov|mkv|mp3|wav|ogg|m4a|flac|pdf|zip|7z|rar|gz|tgz';
const PATHY = new RegExp(`^(?:[A-Za-z]:[\\\\/]|\\.{1,2}[\\\\/]|~[\\\\/]|/)?[^\\s<>"|?*]*?(?:\\.(?:${FILE_EXT})|[\\\\/])$`, 'i');
const BARE_EXT = 'md|markdown|txt|json|jsonl|csv|log|html|ya?ml|toml|png|jpe?g|webp|svg|mp4|webm|mov|mp3|wav|pdf|zip|7z|rar|gz|tgz';
const BARE = new RegExp(`(^|[\\s(“"'[])((?:[A-Za-z]:[\\\\/]|\\.{1,2}[\\\\/]|~[\\\\/]|/)?[\\w.-]+(?:[\\\\/][\\w.-]+)*\\.(?:${BARE_EXT}))(?=$|[\\s),.;:!?”"'\\]])`, 'gi');
// The same with a drive, where folder names can have spaces (C:\Users\me\My Site\plan.md). The file's
// own name can't, or the words after any path would run into it.
// A word of a folder's name: not a file name itself ("C:\\a.md to b.md" is two), not a marked-up bit of text.
const BARE_WORD = `(?![^\\s\\\\/]*\\.(?:${BARE_EXT})\\s)[^\\s\\\\/:*?"<>|\\u0000,;]+`;
const BARE_DRIVE = new RegExp(`(^|[\\s(“"'[])([\\\\/]?[A-Za-z]:[\\\\/](?:${BARE_WORD}(?: ${BARE_WORD})*[\\\\/])*[\\w.-]+\\.(?:${BARE_EXT}))(?=$|[\\s),.;:!?”"'\\]])`, 'gi');
// A Markdown link's target: <anything>, a path with a drive (spaces and "(x86)" allowed), or no spaces.
const DRIVE_TARGET = '[\\\\/]*[A-Za-z]:[\\\\/](?:[^()"\\n]|\\([^()"\\n]*\\))*?';
const MD_TARGET = `(?:<([^>\\n]+)>|(${DRIVE_TARGET})|([^)\\s]+))`;
const MD_LINK = new RegExp(`\\[([^\\]\\n]+)\\]\\(${MD_TARGET}\\)`, 'g');
const MD_PICTURE = new RegExp(`!\\[([^\\]\\n]*)\\]\\(${MD_TARGET}(?:\\s+"[^"\\n]*")?\\)`, 'g');
const DRIVE_PATH = /^[\\/]*[A-Za-z]:[\\/]/;
// C:\… as the app shows and copies it, however it was linked (Codex writes /C:/…; file:///C:/… too).
const localPath = p => String(p).replace(/^(?:file:)?[\\/]*(?=[A-Za-z]:[\\/])/i, '');

/* ---------- markdown (safe: everything is escaped first) ---------- */
function link(url, inner) { return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`; }
function fileLink(p, inner) { const lp = localPath(p); return `<a class="flink" href="#" data-path="${esc(lp)}" title="Open ${esc(lp)}">${inner}</a>`; }
// In `code`: a path with a drive can't be anything else, even with spaces or no extension (a folder),
// unless it's a command (C:\tools\run.exe --fast). Anything else needs a known ending, and no spaces.
// So does a folder of yours, however it's shortened (Documents\My Site). Part of a name isn't a path
// (-deploy.zip, .zip), nor is file:/// by itself.
const USER_FOLDER = /^(?:documents|desktop|downloads|pictures|videos|music|onedrive)[\\/]/i;
const looksLikePath = c => c.length < 400 && !/^https?:/i.test(c) && /[\w]/.test(c) && !/^-|^\.\w+$|^file:\/*$/i.test(c)
  && (DRIVE_PATH.test(c) ? !/[\n<>"|?*]| --?\w|\.(?:exe|cmd|bat|com|ps1)\s/i.test(c) && (!/\s/.test(c) || /\.\w{1,8}$|[\\/]$/.test(c))
    : USER_FOLDER.test(c) ? !/[\n<>"|?*]| --?\w/.test(c) : !/\s/.test(c) && PATHY.test(c));
function emphasis(t) {
  return t.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?![\w*])/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\n]+)_(?![\w_])/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
}
function inline(s) {
  const slots = [];
  const keep = h => `\u0000${slots.push(h) - 1}\u0000`;
  let t = String(s);
  t = t.replace(/`([^`\n]+)`/g, (_, c) => { const lp = localPath(c.trim()); return keep(looksLikePath(c.trim()) ? `<code class="flink" data-path="${esc(lp)}" role="link" tabindex="0" title="Open ${esc(lp)}">${esc(c)}</code>` : `<code>${esc(c)}</code>`); });
  t = t.replace(MD_PICTURE, (_, alt, a, d, b) => keep(mdPicture(a || d || b, alt)));
  t = t.replace(MD_LINK, (_, txt, a, d, b) => {
    const url = a || d || b;
    if (/^https?:\/\//i.test(url)) return keep(link(url, emphasis(esc(txt))));
    // A link to a heading: a link in the document viewer; just words in a chat, where there's nothing to go to.
    if (/^#[^\s]+$/.test(url)) return keep(`<a class="hash" href="${esc(url)}">${emphasis(esc(txt))}</a>`);
    if (/^(mailto:|#|javascript:|data:)/i.test(url)) return keep(emphasis(esc(txt)));
    return keep(fileLink(url, emphasis(esc(txt))));
  });
  t = t.replace(/https?:\/\/[^\s<>()"'`]+[^\s<>()"'`.,;:!?]/g, url => keep(link(url, esc(url))));
  t = t.replace(BARE_DRIVE, (_, pre, p) => `${pre}${keep(fileLink(p, esc(p)))}`);
  t = t.replace(BARE, (_, pre, p) => `${pre}${keep(fileLink(p, esc(p)))}`);
  t = emphasis(esc(t));
  return t.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[+n]);
}
// A picture written into a reply as ![alt](path). One on the web can't load inside the app (it only
// shows what's on this PC), so it's a link to open in the browser.
let mdPicturesFrom = null;   // the document viewer's: where a picture in the document is, and its address
function mdIn(src, picturesFrom) { mdPicturesFrom = picturesFrom; try { return md(src); } finally { mdPicturesFrom = null; } }
function mdPicture(raw, alt) {
  let url = localPath(raw);
  const label = alt || base(url);
  if (/^https?:\/\//i.test(url)) return link(url, `<span class="md-weblink">▣ ${esc(label || 'Picture')}</span>`);
  if (/^(data:|javascript:|#)/i.test(url) || !/\.(png|jpe?g|gif|webp|bmp)$/i.test(url)) return fileLink(url, esc(label));
  if (mdPicturesFrom) url = mdPicturesFrom.path(url);
  const src = mdPicturesFrom ? mdPicturesFrom.src(url) : imageUrl(url);
  return `<span class="mdimg"><button type="button" class="thumb md-pic" data-full="${esc(src)}" data-path="${esc(url)}" data-cap="${esc(label)}"><img src="${esc(src)}" alt="${esc(label)}" loading="lazy" decoding="async" onerror="this.closest('.mdimg').classList.add('gone')"></button>${alt ? `<span class="mdimg-cap">${esc(alt)}</span>` : ''}</span>`;
}
function plain(s) {
  const slots = [];
  const keep = h => `\u0000${slots.push(h) - 1}\u0000`;
  const t = String(s).replace(/https?:\/\/[^\s<>()"'`]+[^\s<>()"'`.,;:!?]/g, url => keep(link(url, esc(url))));
  return esc(t).replace(/\n/g, '<br>').replace(/\u0000(\d+)\u0000/g, (_, n) => slots[+n]);
}
// A light highlighter for code blocks: comments, strings, numbers, keywords and calls. Plenty for
// reading; it never changes the text, and very long blocks are left plain.
const KW = {
  js: 'const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof in of this null undefined true false yield delete void static get set super interface type enum implements public private protected readonly as',
  py: 'def return if elif else for while in not and or is None True False class import from as with try except finally raise lambda yield pass break continue global nonlocal async await self del assert',
  sh: 'if then else elif fi for do done while until case esac function in return export local readonly echo cd exit set unset source alias sudo param foreach begin process end try catch',
  c: 'int long short char float double void bool boolean string var const static public private protected class struct enum interface new return if else for while do switch case break continue try catch finally throw using namespace import package func fn let mut impl trait pub match use mod true false null nil self this async await yield defer go select chan map type local function then end and or not',
  css: 'important media supports keyframes from to root',
};
const LANG = { js: 'js', javascript: 'js', jsx: 'js', ts: 'js', typescript: 'js', tsx: 'js', mjs: 'js', cjs: 'js', json: 'js', jsonc: 'js', py: 'py', python: 'py', sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', ps1: 'sh', powershell: 'sh', pwsh: 'sh', bat: 'sh', cmd: 'sh', yaml: 'py', yml: 'py', toml: 'py', ini: 'py', c: 'c', cpp: 'c', 'c++': 'c', cs: 'c', csharp: 'c', java: 'c', go: 'c', rs: 'c', rust: 'c', kotlin: 'c', swift: 'c', lua: 'c', luau: 'c', php: 'c', rb: 'py', ruby: 'py', css: 'css', scss: 'css', less: 'css', html: 'html', xml: 'html', svg: 'html', vue: 'html' };
const kwSets = {};
function hl(code, lang) {
  const L = LANG[String(lang || '').toLowerCase()];
  if (!L || code.length > 30000) return esc(code);
  if (L === 'html') return esc(code).replace(/(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?)([\w:-]+)|([\w:-]+)(=)(&quot;[^&]*?&quot;|&#39;[^&]*?&#39;)/g,
    (m, com, open, tag, attr, eq, val) => (com ? `<span class="tk-c">${com}</span>` : tag ? `${open}<span class="tk-k">${tag}</span>` : `<span class="tk-f">${attr}</span>${eq}<span class="tk-s">${val}</span>`));
  const kws = kwSets[L] || (kwSets[L] = new Set(KW[L].split(' ')));
  const hash = L === 'py' || L === 'sh';
  const dash = /^(lua|luau|sql)$/i.test(lang);   // where -- starts a comment
  const re = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|--\[\[[\s\S]*?\]\]|--[^\n]*)|(#[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?\b|\b0x[\da-fA-F]+\b)|([A-Za-z_$][\w$]*)/g;
  let out = '', last = 0, m;
  while ((m = re.exec(code))) {
    let cls = null;
    if (m[1]) cls = m[1].startsWith('--') && !dash ? null : 'tk-c';
    else if (m[2]) cls = hash ? 'tk-c' : null;
    else if (m[3]) cls = 'tk-s';
    else if (m[4]) cls = 'tk-n';
    else if (m[5]) cls = kws.has(m[5]) ? 'tk-k' : code[re.lastIndex] === '(' ? 'tk-f' : null;
    if (!cls) { if (m[2] || m[1]) re.lastIndex = m.index + (m[1] ? 2 : 1); continue; }
    out += esc(code.slice(last, m.index)) + `<span class="${cls}">${esc(m[0])}</span>`;
    last = re.lastIndex;
  }
  return out + esc(code.slice(last));
}
function codeBlock(code, lang) {
  const ts = window.TermSafety;
  const runnable = !!(ts && ts.isRunnableBlock && ts.isRunnableBlock(code, lang));
  const compact = !!(runnable && ts.isCompactCommand && ts.isCompactCommand(code, lang));
  const runIcon = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M3 2.2 9.8 6 3 9.8z"/></svg>';
  const pasteIcon = '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.2 5.7 7 2.5 9.8M7 9.8h4.5"/></svg>';
  const copyIcon = '<svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="4.5" width="7" height="7" rx="1.2"/><path d="M9.5 4.5V3.2A1.2 1.2 0 0 0 8.3 2H3.2A1.2 1.2 0 0 0 2 3.2v5.1a1.2 1.2 0 0 0 1.2 1.2h1.3"/></svg>';
  if (compact) {
    return `<div class="code code-cmd"><pre tabindex="0"><code>${hl(code, lang || 'sh')}</code></pre><div class="code-acts"><button type="button" class="code-run" title="Run in terminal" aria-label="Run command in terminal">${runIcon}</button><button type="button" class="code-copy" title="Copy command" aria-label="Copy command">${copyIcon}</button></div></div>`;
  }
  const acts = `<div class="code-acts">${runnable ? `<button type="button" class="code-run" title="Run in terminal">${runIcon}<span>Run</span></button>` : ''}<button type="button" class="code-paste" title="Paste into terminal without pressing Enter">${pasteIcon}<span>Terminal</span></button><button type="button" class="code-copy">Copy</button></div>`;
  return `<div class="code"><div class="code-h"><span>${esc(lang || 'code')}</span>${acts}</div><pre tabindex="0"><code>${hl(code, lang)}</code></pre></div>`;
}
const LIST_RE = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
function list(lines, i) {
  const items = [];
  while (i < lines.length) {
    const l = lines[i];
    const m = l.match(LIST_RE);
    if (m) { items.push({ indent: m[1].replace(/\t/g, '    ').length, ordered: /\d/.test(m[2]), start: parseInt(m[2], 10) || 1, text: [m[3]] }); i++; continue; }
    if (!l.trim()) { const nx = lines[i + 1]; if (nx && (LIST_RE.test(nx) || /^\s{2,}\S/.test(nx))) { i++; continue; } break; }
    if (/^\s{2,}\S/.test(l) && items.length) { items[items.length - 1].text.push(l.trim()); i++; continue; }
    break;
  }
  let html = '';
  const stack = [];
  for (const it of items) {
    while (stack.length && it.indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().tag}>`;
    const top = stack[stack.length - 1];
    if (!top || it.indent > top.indent) { const tag = it.ordered ? 'ol' : 'ul'; html += `<${tag}${it.ordered && it.start > 1 ? ` start="${it.start}"` : ''}>`; stack.push({ indent: it.indent, tag }); }
    else html += '</li>';
    let body = it.text.map(inline).join('<br>');
    body = body.replace(/^\[( |x|X)\]\s+/, (_, x) => `<span class="task ${x.trim() ? 'done' : ''}" aria-hidden="true"></span>`);
    html += `<li>${body}`;
  }
  while (stack.length) html += `</li></${stack.pop().tag}>`;
  return { html, next: i };
}
function table(lines, i) {
  const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
  const head = cells(lines[i]);
  const align = cells(lines[i + 1]).map(x => (/^:-+:$/.test(x) ? 'center' : /-+:$/.test(x) ? 'right' : ''));
  i += 2;
  const rows = [];
  while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
  const td = (tag, c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(c)}</${tag}>`;
  return { html: `<div class="tbl"><table><thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, k) => td('td', c, k)).join('')}</tr>`).join('')}</tbody></table></div>`, next: i };
}
function md(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  let html = '', i = 0;
  const blockStart = l => /^\s*(```|~~~)/.test(l) || /^\s{0,3}#{1,6}\s/.test(l) || /^\s{0,3}>/.test(l) || LIST_RE.test(l) || /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if ((m = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/))) {
      const fence = m[1][0].repeat(3), buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) buf.push(lines[i++]);
      i++;
      html += codeBlock(buf.join('\n'), m[2]);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) { const n = Math.min(6, m[1].length + 1); html += `<h${n}>${inline(m[2])}</h${n}>`; i++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { html += '<hr>'; i++; continue; }
    if (/^\s{0,3}>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) buf.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      html += `<blockquote>${md(buf.join('\n'))}</blockquote>`;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const t = table(lines, i); html += t.html; i = t.next; continue;
    }
    if (LIST_RE.test(line)) { const l = list(lines, i); html += l.html; i = l.next; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !blockStart(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]))) buf.push(lines[i++]);
    if (!buf.length) buf.push(lines[i++]);
    html += `<p>${buf.map(inline).join('<br>')}</p>`;
  }
  return html;
}

/* ---------- the ledger: what this chat produced ---------- */
const L = {};
let ledgerTimer = null;
function ledgerReset() { Object.assign(L, { arts: new Map(), links: new Map(), files: new Map(), edits: new Map(), images: new Map(), cmds: [], plans: { claude: null, codex: null, gemini: null, cursor: null }, tasks: new Map(), pendingTasks: new Map() }); renderLedgerSoon(); }
ledgerReset();
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
function ledgerTool(b) {
  const m = b.meta || {};
  if (FILE_TOOLS.has(b.name) && (m.path || b.summary)) {
    // A Codex change can touch several files at once; each is counted.
    for (const p of m.paths && m.paths.length ? m.paths : [m.path || b.summary]) {
      const f = L.files.get(p) || { n: 0 };
      f.n++; f.verb = b.name === 'Write' && f.verb !== 'edited' ? 'wrote' : 'edited';
      L.files.delete(p); L.files.set(p, f);
      if (b.detail) {
        const nk = String(p).replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
        const list = L.edits.get(nk) || [];
        list.push({ name: b.name, detailKind: b.detailKind, detail: b.detail, prov: provNow() || C.provider });
        if (list.length > 8) list.shift();
        L.edits.set(nk, list);
      }
    }
  } else if ((b.name === 'Bash' || b.name === 'PowerShell') && (b.detail || b.summary)) {
    if (!L.cmds.some(c => c.id && c.id === b.id)) L.cmds.push({ id: b.id, text: typeof b.detail === 'string' && b.detail.trim() ? b.detail : b.summary, desc: b.summary, st: b.result ? (b.result.isError ? 'err' : 'ok') : 'run' });
  } else if (b.name === 'TodoWrite' && m.todos) L.plans[provNow() || C.provider] = m.todos;
  else if (b.name === 'TaskCreate' && m.subject) L.pendingTasks.set(b.id, m.subject);
  else if (b.name === 'TaskUpdate' && m.taskId) {
    const t = L.tasks.get(m.taskId) || { subject: m.subject || `Task ${m.taskId}`, status: 'pending' };
    if (m.status) t.status = m.status; if (m.subject) t.subject = m.subject;
    if (t.status === 'deleted') L.tasks.delete(m.taskId); else L.tasks.set(m.taskId, t);
  }
  if (b.result) ledgerResult(b, b.result);
  renderLedgerSoon();
}
function ledgerResult(view, result) {
  if (!view || !result) return;
  if (view.name === 'TaskCreate') {
    const subj = L.pendingTasks.get(view.id) || (view.meta && view.meta.subject);
    const m = String(result.text || '').match(/#(\d+)/);
    if (m && subj && !L.tasks.has(m[1])) L.tasks.set(m[1], { subject: subj, status: 'pending' });
  }
  if (view.name === 'Artifact') { const title = learnArtifact(view, result); for (const u of String(result.text || '').match(ARTIFACT_RE) || []) L.arts.set(u, title || artTitles[u] || 'Artifact'); }
  const c = L.cmds.find(x => x.id && x.id === view.id); if (c) c.st = result.isError ? 'err' : 'ok';
  renderLedgerSoon();
}
function ledgerText(text) {
  const s = String(text || '');
  for (const u of s.match(ARTIFACT_RE) || []) if (!L.arts.has(u)) L.arts.set(u, artTitles[u] || 'Artifact');
  for (const m of s.matchAll(MD_LINK)) { const u = localPath(m[2] || m[3] || m[4]); if (!/^(https?:|mailto:|#|javascript:|data:)/i.test(u)) { L.links.delete(u); L.links.set(u, m[1]); } }
  for (const m of s.matchAll(/`([^`\n]+)`/g)) { const c = localPath(m[1].trim()); if (looksLikePath(c) && !L.links.has(c)) L.links.set(c, c); }
  renderLedgerSoon();
}
function renderLedgerSoon() { if (!ledgerTimer) ledgerTimer = setTimeout(renderLedger, 180); }

/* ---------- this work: what the chat belongs to (lib/related.js) ---------- */
// Asked for when a chat opens, when it gets its session id and when a PR's journal changes. An ordinary chat
// (no issue, no PR) simply has no such section.
let relatedRequest = 0;
async function loadRelated() {
  const gen = C.gen, key = C.key, sid = C.sessionId;
  if (!key && !sid) return;
  const request = ++relatedRequest;
  const q = new URLSearchParams();
  if (key) q.set('key', key);
  if (sid) q.set('sessionId', sid);
  let r = null;
  try { r = await api(`/api/related?${q}`); } catch { return; }   // the panel just goes without
  if (gen !== C.gen || request !== relatedRequest) return;
  C.related = r && !r.none && (r.issue || r.pr || (r.runs && r.runs.length) || r.origin) ? r : null;
  renderLedgerSoon();
}
setInterval(() => {
  if (document.visibilityState === 'visible' && window.ChatUI?.isOpen() && C.related?.pr) loadRelated();
}, 90000);
const REL_ROLE = { plan: 'Plan', start: 'Work', discussion: 'Discussion', review: 'Review', 'cross-review': 'Cross-review', validate: 'Validate', handoff: 'Handoff', 'fix-comments': 'Fix comments', 'fix-checks': 'Fix checks', update: 'Update branch' };
function relatedHtml(R) {
  const rows = [];
  if (R.issue) {
    const i = R.issue;
    rows.push(`<li class="lg-i rel-row"><span class="glyph" aria-hidden="true">◇</span><span class="lg-t"><button class="linkish" data-rel="issue" data-id="${esc(i.identifier)}" title="Open ${esc(i.identifier)} in Your work">${esc(i.identifier)}</button>${i.title ? ` <span class="rel-sub" title="${esc(i.title)}">${esc(i.title)}</span>` : ''}</span>${i.state ? `<small class="rel-st">${esc(i.state)}</small>` : ''}</li>`);
  }
  if (R.pr) {
    const p = R.pr, c = p.checks;
    const checks = !c ? '' : c.complete === false ? '<small class="rel-ck wait">Partial checks</small>'
      : c.failed ? `<small class="rel-ck bad" title="${c.failed} failing, ${c.passed} passed">✕ ${c.failed} failing</small>`
      : ['FAILURE', 'ERROR'].includes(c.state) ? '<small class="rel-ck bad">Checks failing</small>'
      : c.pending ? `<small class="rel-ck wait">◌ ${c.pending} pending</small>`
      : ['PENDING', 'EXPECTED'].includes(c.state) ? '<small class="rel-ck wait">Checks pending</small>'
      : c.cancelled ? `<small class="rel-ck wait">${c.cancelled} cancelled</small>`
      : c.passed && (!c.state || c.state === 'SUCCESS') ? `<small class="rel-ck ok" title="${c.passed} reported passing">✓ Checks passed</small>` : '';
    const review = { APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes asked', REVIEW_REQUIRED: 'Needs review' }[p.review] || '';
    const state = /merged/i.test(p.state || '') ? 'Merged' : /closed/i.test(p.state || '') ? 'Closed' : p.draft ? 'Draft' : '';
    rows.push(`<li class="lg-i rel-row"><span class="glyph" aria-hidden="true">⇄</span><span class="lg-t"><button class="linkish" data-rel="pr" data-url="${esc(p.url || `https://github.com/${p.repo}/pull/${p.number}`)}" title="Open the pull request in Your work">#${p.number}</button>${p.title ? ` <span class="rel-sub" title="${esc(p.title)}">${esc(p.title)}</span>` : ''}</span>${checks}${state || review ? `<small class="rel-st">${esc(state || review)}</small>` : ''}</li>`);
    if (p.guess) rows.push('<li class="rel-note">Found by the branch this chat is on.</li>');
    rows.push('<li class="rel-note rel-slack"><button type="button" class="linkish" data-rel="slack">Slack post…</button> to ask for a review or let people know</li>');
  }
  if (R.branch) rows.push(`<li class="lg-i rel-row"><span class="glyph" aria-hidden="true">⑂</span><span class="lg-t"><button class="linkish rel-mono" data-copy="${esc(R.branch)}" title="Copy the branch name">${esc(R.branch)}</button></span></li>`);
  if (R.origin) {
    const o = R.origin, what = o.kind === 'routine' ? 'Routine' : o.kind === 'task' ? 'Queued task' : 'Started by';
    rows.push(`<li class="lg-i rel-row"><span class="glyph" aria-hidden="true">↻</span><span class="lg-t">${what}: <button class="linkish" data-rel="${esc(o.kind)}" data-id="${esc(o.id)}">${esc(o.name || 'open it')}</button></span></li>`);
  }
  const runs = (R.runs || []).map(r => {
    const who = r.provider ? PROV_NAME[r.provider] || r.provider : '';
    const what = r.role ? REL_ROLE[r.role] || r.role : r.how === 'branch' ? 'On this branch' : 'Chat';
    return `<li class="lg-i rel-row"><span class="glyph" aria-hidden="true">${r.key ? '●' : '○'}</span><span class="lg-t"><button class="linkish" data-rel="chat" ${r.key ? `data-key="${esc(r.key)}"` : ''} ${r.sessionId ? `data-sid="${esc(r.sessionId)}"` : ''} title="${esc(r.title || 'Open this chat')}">${esc(what)}${who ? ` · ${esc(who)}` : ''}</button></span>${r.at ? `<small class="rel-st">${esc(ago(r.at))}</small>` : ''}</li>`;
  });
  return `<ul class="lg-list rel-list">${rows.join('')}</ul>${runs.length ? `<p class="rel-h">Other chats on it${R.more ? ` <span class="count">+${R.more}</span>` : ''}</p><ul class="lg-list rel-list">${runs.join('')}</ul>` : ''}`;
}
async function relatedAction(b) {
  const a = b.dataset.rel;
  if (a === 'issue') { await go('work'); return Work.openIssue(b.dataset.id); }
  if (a === 'pr') return openWorkPr(b.dataset.url);
  if (a === 'slack') return slackFromChat();
  if (a === 'chat') return b.dataset.key ? openKey(b.dataset.key) : ChatUI.open({ sessionId: b.dataset.sid });
  if (a === 'routine') return go('routines');
  if (a === 'task') { await go('hub'); const q = document.getElementById('secQueue'); if (q) q.scrollIntoView({ block: 'start', behavior: motionOk() ? 'smooth' : 'auto' }); }
  return undefined;
}
const base = p => String(p).split(/[\\/]/).filter(Boolean).pop() || p;
function renderLedger() {
  ledgerTimer = null;
  const box = $c('cLedgerBody'); if (!box || $c('chat').hidden) return;
  const sec = (title, n, body) => `<p class="lg-h">${esc(title)}${n ? ` <span class="count">${n}</span>` : ''}</p>${body}`;
  const id = C.info && C.info.accountId;
  const a = id && acctById(id);
  const b = id ? binding(usageOf(id)) : null;
  const compact = document.documentElement.matches('.hub2:not([data-family])');
  const about = sec('This chat', 0, `${a ? `<div class="lg-use">${miniDial(id, 34)}<span class="lu-t"><b>${esc(a.name)}</b><small class="${b && hot(b.left) ? 'hot' : ''}">${esc(usageLine(id) || (a.plan || ''))}</small></span></div>` : ''}
      <dl class="lg-about">
        ${C.watch ? `<dt>Running</dt><dd>${C.watch.source === 'terminal' ? 'In a terminal' : C.watch.source === 'openclaw' ? 'In OpenClaw' : 'In another app'}</dd>` : ''}
        ${C.model ? `<dt>Model</dt><dd>${C.key && !C.watch && C.provider !== 'openclaw' ? `<button class="linkish" data-c="model-pick" title="Change the model or effort for the next replies">${esc(C.model)}${C.mi.main && C.mi.main.effort ? ` · ${esc(C.mi.main.effort)} effort` : ''}</button>` : `${esc(C.model)}${C.mi.main && C.mi.main.effort ? ` · ${esc(C.mi.main.effort)} effort` : ''}`}</dd>` : ''}
        ${C.ctx.main ? `<dt>Context</dt><dd>${esc(ctxLine('main'))}</dd>` : ''}
        ${crewKinds({ inChat: true }).map(k => withComp(k, () => (C.comp && C.mi.comp ? `<dt>With ${PROV_NAME[k]}</dt><dd>${esc(modelLabel(C.mi.comp))}${C.mi.comp.effort ? ` · ${esc(C.mi.comp.effort)}` : ''}</dd>` : ''))).join('')}
        ${C.info && C.info.permissionMode ? `<dt>Mode</dt><dd>${esc(($c('cMode').selectedOptions[0] || {}).textContent || $c('cMode').value)}</dd>` : ''}
        ${C.info && C.info.cwd ? `<dt>Folder</dt><dd><button class="linkish" data-file="." title="${esc(C.info.cwd)}">${esc(C.info.cwd)}</button></dd>` : ''}
        ${C.sessionId ? `<dt>Chat ID</dt><dd><button class="linkish" data-copy="${esc(C.sessionId)}" title="Copy the chat ID">${esc(C.sessionId.slice(0, 8))}…</button></dd>` : ''}
      </dl>`);
  const work = C.related ? sec('This work', 0, relatedHtml(C.related)) : '';
  let html = work + (compact ? '' : about);
  const arts = [...L.arts.entries()].reverse();
  if (arts.length) html += sec('Artifacts', arts.length, `<ul class="lg-list">${arts.map(([u, t]) => `<li class="lg-i"><span class="glyph" aria-hidden="true">✦</span><span class="lg-t"><a href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="${esc(u)}">${esc(t)}</a></span></li>`).join('')}</ul>`);
  const imgs = [...L.images.entries()].reverse();
  if (imgs.length) html += sec('Images it made', imgs.length, `<ul class="lg-list">${imgs.map(([p, t]) => `<li class="lg-i"><span class="glyph" aria-hidden="true">❖</span><span class="lg-t"><button class="linkish" data-pv="${esc(p)}" data-kind="image" title="Preview ${esc(p)}">${esc(t.length > 60 ? `${t.slice(0, 59)}…` : t)}</button></span></li>`).join('')}</ul>`);
  const links = [...L.links.entries()].reverse().slice(0, 30);
  if (links.length) html += sec('Files it pointed to', links.length, `<ul class="lg-list">${links.map(([p, t]) => `<li class="lg-i"><span class="glyph" aria-hidden="true">${/[\\/]$/.test(p) ? '❖' : '✧'}</span><span class="lg-t"><button class="linkish" data-file="${esc(p)}" title="${esc(p)}">${esc(t === p ? base(p) : t)}</button></span></li>`).join('')}</ul>`);
  const files = [...L.files.entries()].reverse().slice(0, 40);
  if (files.length) html += sec('Files changed', files.length, `<ul class="lg-list">${files.map(([p, f]) => `<li class="lg-i"><span class="glyph" aria-hidden="true">${f.verb === 'wrote' ? '✥' : '◈'}</span><span class="lg-t"><button class="linkish" data-pv="${esc(p)}" data-kind="file" title="See what changed in ${esc(p)}">${esc(base(p))}</button></span><span class="lg-m">${f.verb}${f.n > 1 ? ` ×${f.n}` : ''}</span></li>`).join('')}</ul>${C.key ? '<button type="button" class="linkish lg-all" data-c="allchg">See everything it changed</button>' : ''}`);
  // The crew plan: each one's own task list, side by side with its owner (they used to overwrite each
  // other). With one assistant it's simply its tasks.
  const step = t => `<li class="lg-i ${t.status === 'completed' ? 'done' : t.status === 'in_progress' ? 'doing' : ''}"><span class="glyph" aria-hidden="true">${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '○'}</span><span class="lg-t" title="${esc(t.subject)}">${esc(t.subject)}</span></li>`;
  const owners = ['claude', 'codex', 'gemini', 'cursor'].filter(p => L.plans[p] && L.plans[p].length).map(p => [p, L.plans[p].map(t => ({ subject: t.content, status: t.status }))]);
  const tasks = owners.length ? owners.flatMap(([, list]) => list) : [...L.tasks.values()];
  if (tasks.length) {
    const done = tasks.filter(t => t.status === 'completed').length;
    const body = owners.length > 1
      ? owners.map(([p, list]) => `<p class="lg-owner ${p}">${PROV_NAME[p]}<small>${list.filter(t => t.status === 'completed').length}/${list.length}</small></p><ul class="lg-list">${list.map(step).join('')}</ul>`).join('')
      : `<ul class="lg-list">${tasks.map(step).join('')}</ul>`;
    html += sec(owners.length > 1 ? voice('Crew plan') : 'Tasks', `${done}/${tasks.length}`, body);
  }
  const cmds = L.cmds.slice(-14).reverse();
  if (cmds.length) html += sec('Commands', L.cmds.length, `<ul class="lg-list">${cmds.map(c => `<li class="lg-i" title="${esc(c.text)}"><span class="t-st ${c.st}" aria-hidden="true" style="margin-top:6px"></span><span class="lg-t"><code>${esc(c.text.split('\n')[0])}</code></span></li>`).join('')}</ul>`);
  if (!arts.length && !imgs.length && !links.length && !files.length && !tasks.length && !cmds.length) html += '<p class="lg-empty">Artifacts, files, commands and tasks from this chat collect here as it works.</p>';
  if (compact) html += `<details class="lg-details"${box.querySelector('.lg-details')?.open ? ' open' : ''}><summary>Chat details</summary>${about}</details>`;
  box.innerHTML = html;
}

/* ---------- building blocks ---------- */
const artTitles = {};
function modelName(m) {
  if (!m) return '';
  const big = /\[1m\]$/i.test(m); if (big) return `${modelName(String(m).replace(/\[1m\]$/i, ''))} · 1M`;
  if (/^(gpt|o\d)/i.test(m)) return String(m).replace(/^gpt/i, 'GPT').replace(/-(\d)/, '-$1');
  if (/^gemini-/i.test(m)) return String(m).split('-').map(w => (w && /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
  const parts = String(m).replace(/^claude-/, '').replace(/-\d{8}$/, '').split('-');
  const words = parts.filter(x => !/^\d+$/.test(x)).map(w => w[0].toUpperCase() + w.slice(1));
  return `${words.join(' ')} ${parts.filter(x => /^\d+$/.test(x)).join('.')}`.trim();
}
// The model a chat is on, as its picker names it ("Sonnet 5.5"), else from the model's id.
function modelLabel(mi) {
  if (!mi) return '';
  const m = (mi.models || []).find(x => x.value === mi.model);
  if (m && m.value !== 'default') return m.label;
  return modelName(mi.resolvedModel || mi.model) || (m ? m.label : '');
}
function learnArtifact(view, result) {
  const urls = String(result && result.text || '').match(ARTIFACT_RE) || [];
  let title = view && view.title;
  if (!title) { try { title = JSON.parse(result.text).title; } catch { /* not JSON */ } }
  for (const u of urls) if (title) artTitles[u] = title;
  return title;
}
function artifactCards(text, title, scope) {
  const urls = [...new Set(String(text || '').match(ARTIFACT_RE) || [])]
    .filter(u => !scope || !scope.querySelector(`.art[href="${CSS.escape(u)}"]`));
  return urls.map(u => `<a class="art" href="${esc(u)}" target="_blank" rel="noopener noreferrer">
      <span class="art-ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 20 20"><rect x="2.5" y="3.5" width="15" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.5 7.5h15" stroke="currentColor" stroke-width="1.5"/></svg></span>
      <span class="art-t"><b>${esc(title || artTitles[u] || 'Artifact')}</b><small>${esc(u.replace('https://', ''))}</small></span><span class="art-open">Open</span></a>`).join('');
}
// A picture on disk, shown through the app (the same folders the file viewer may open).
function imageUrl(p) {
  const q = new URLSearchParams({ token: TOKEN, path: p });
  if (C.key) q.set('key', C.key);
  const sid = C.watch ? C.watch.sessionId : C.sessionId;
  if (sid) q.set('session', sid);
  return `/api/image?${q}`;
}
// Videos, sound and PDFs on disk, streamed through the app (same folders as the file viewer).
function mediaUrl(p) { return imageUrl(p).replace('/api/image?', '/api/media?'); }
const VIDEO_RE = /\.(mp4|m4v|webm|mov|ogv|mkv)$/i, AUDIO_RE = /\.(mp3|wav|ogg|oga|m4a|flac|aac)$/i;
// Files attached to a message (saved under attachments/), shown as players or file cards.
const ATTACH_LINE = /^Attached file: `([^`\n]+)`(?: \(([^)\n]*)\))?$/;
function attachedFiles(list) {
  if (!list.length) return '';
  return `<div class="afiles">${list.map(([p, info]) => (VIDEO_RE.test(p) ? `<figure class="af-media"><video controls preload="metadata" src="${esc(mediaUrl(p))}"></video><figcaption><button type="button" class="linkish" data-file="${esc(p)}">${esc(base(p))}</button>${info ? ` · ${esc(info)}` : ''}</figcaption></figure>`
    : AUDIO_RE.test(p) ? `<figure class="af-media audio"><audio controls preload="metadata" src="${esc(mediaUrl(p))}"></audio><figcaption><button type="button" class="linkish" data-file="${esc(p)}">${esc(base(p))}</button>${info ? ` · ${esc(info)}` : ''}</figcaption></figure>`
    : `<button type="button" class="af-file" data-file="${esc(p)}"><span class="af-ico" aria-hidden="true">${fileGlyph(p)}</span><span class="af-t"><b>${esc(base(p))}</b>${info ? `<small>${esc(info)}</small>` : ''}</span></button>`)).join('')}</div>`;
}
const fileGlyph = p => (/\.pdf$/i.test(p) ? 'PDF' : VIDEO_RE.test(p) ? '▶' : AUDIO_RE.test(p) ? '♪' : (String(p).split('.').pop() || 'file').slice(0, 4).toUpperCase());
function images(list) {
  if (!list || !list.length) return '';
  return `<div class="imgs">${list.map((im, i) => (im.path ? `<button type="button" class="thumb" data-full="${esc(imageUrl(im.path))}" data-path="${esc(im.path)}" data-cap="${esc(base(im.path))}" aria-label="Open attached image ${i + 1}"><img src="${esc(imageUrl(im.path))}" alt="${esc(base(im.path))}" loading="lazy" decoding="async"></button>`
    : im.src ? `<button type="button" class="thumb" data-full="${esc(im.src)}" data-cap="Attached image ${i + 1}" aria-label="Open attached image ${i + 1}"><img src="${esc(im.src)}" alt="Attached image ${i + 1}" decoding="async"></button>`
    : im.url ? `<a class="thumb-link" href="${esc(im.url)}" target="_blank" rel="noopener noreferrer">Image link</a>` : im.dropped ? '<span class="thumb-missing">A picture (it’s in the chat’s history; reopen the chat to see it)</span>' : '<span class="thumb-missing">Image too large to preview</span>')).join('')}</div>`;
}
const TOOL_VERBS = { Bash: 'Ran', PowerShell: 'Ran', Read: 'Read', Write: 'Wrote', Edit: 'Edited', MultiEdit: 'Edited', NotebookEdit: 'Edited', Glob: 'Found', Grep: 'Searched', WebFetch: 'Fetched', WebSearch: 'Searched', Agent: 'Delegated', Task: 'Delegated', TodoWrite: 'Tasks', TaskCreate: 'Task', TaskUpdate: 'Task', Artifact: 'Artifact', AskUserQuestion: 'Asked' };
// The built-in browser's tools (lib/browser-tools.js): mcp__app-browser__<tool> in a step reads as what it did.
const BROWSER_VERBS = { tabs: 'Browser · tabs', open_tab: 'Browser · new tab', close_tab: 'Browser · closed a tab', navigate: 'Browser · opened', screenshot: 'Browser · looked', click: 'Browser · clicked', type: 'Browser · typed', key: 'Browser · pressed', scroll: 'Browser · scrolled', read_page: 'Browser · read', find: 'Browser · found', page_text: 'Browser · read', form_input: 'Browser · filled in', wait_for: 'Browser · waited', javascript: 'Browser · ran a script', console: 'Browser · console', network: 'Browser · requests', viewport: 'Browser · page size', dialogs: 'Browser · boxes', batch: 'Browser · steps', voyage_status: 'Voyage · looked', voyage_start: 'Voyage · started a game', voyage_act: 'Voyage · took a turn', voyage_continue: 'Voyage · skipped dialogue', voyage_story: 'Voyage · read the story' };
const toolVerb = n => { if (TOOL_VERBS[n]) return TOOL_VERBS[n]; const m = /^mcp__app-browser__(\w+)$/.exec(n || ''); return m ? BROWSER_VERBS[m[1]] || null : null; };
function toolDetail(view) {
  if (view.detailKind === 'diff' && view.detail) return `<div class="diff"><pre class="del">${esc(view.detail.old || '')}</pre><pre class="add">${esc(view.detail.new || '')}</pre></div>`;
  if (!view.detail) return '';
  return `<pre class="t-in ${view.detailKind === 'command' ? 'cmd' : ''}">${esc(view.detail)}</pre>`;
}
function toolResultHtml(r) {
  if (!r) return '';
  return `${r.text ? `<pre class="t-out ${r.isError ? 'err' : ''}">${esc(r.text)}</pre>` : ''}${images(r.images)}`;
}
// A reply that used a skill says which, as a chip that opens the skill's details (ui/skills.js).
const skillChip = b => {
  const name = b.name === 'Skill' ? ((b.meta && b.meta.skill) || String(b.summary || '').trim().split(/\s+/)[0]).replace(/^[/$]/, '') : '';
  return name && /^[\w:.-]{1,80}$/.test(name) ? `<button type="button" class="sk-usedchip" data-skill="${esc(name)}" title="Open ${esc(name)}’s details">Used ${esc(name)}</button>` : '';
};
function toolEl(b, live) {
  const d = document.createElement('details');
  d.className = 'tool';
  d.dataset.toolId = b.id || '';
  d.dataset.name = b.name;
  const st = b.result ? (b.result.isError ? 'err' : 'ok') : (live ? 'run' : '');
  const filePath = (b.meta && b.meta.path) || (b.name === 'Read' ? b.summary : null);
  const agent = agentOf(b);   // a subagent: which one, on what (ui/chat-steps.js)
  let sumText = String(b.summary || '');
  if (agent && agent.name && sumText) {
    if (sumText === agent.name) sumText = '';
    else if (sumText.startsWith(`${agent.name} · `)) sumText = sumText.slice(agent.name.length + 3);
  }
  const peekBtn = filePath && FILE_TOOLS.has(b.name) ? `<button type="button" class="btn quiet sm t-peek" data-pv="${esc(filePath)}" data-kind="file" title="Peek changes in the side panel">Peek diff</button>` : '';
  d.innerHTML = `<summary><span class="t-st ${st}" aria-hidden="true"></span><span class="t-name">${esc(toolVerb(b.name) || b.name)}</span>${agentChip(agent)}${skillChip(b)}<span class="t-sum">${esc(sumText)}</span><span class="t-time"></span></summary>
      <div class="t-body">${b.name && !toolVerb(b.name) ? `<p class="t-tool">Tool: ${esc(b.name)}</p>` : ''}${agent && agent.type ? `<p class="t-tool">Subagent: ${esc(agent.type)}</p>` : ''}${filePath ? `<div class="t-acts"><button type="button" class="btn quiet sm t-open" data-file="${esc(filePath)}">Open ${esc(base(filePath))}</button>${peekBtn}</div>` : ''}${toolDetail(b)}<div class="t-res">${toolResultHtml(b.result)}</div></div>`;
  if (b.result && b.ms >= STEP_LONG) stepTookMark(d.querySelector('.t-time'), b.ms);
  d._view = b;
  ledgerTool(b);
  return d;
}
const lastTool = (root, id) => {
  if (id) {
    const cached = BLOCKS.get(`tool:${id}`);
    if (cached && root.contains(cached)) return cached;
  }
  const all = root.querySelectorAll(`.tool[data-tool-id="${CSS.escape(id || '')}"]`);
  return all[all.length - 1] || null;
};
// at: when it finished (a live result says); ms: how long it took (history says, for Claude's).
function setToolResult(root, id, result, at, ms) {
  const d = lastTool(root, id);
  if (!d) return;
  const s = d.querySelector('.t-st'); s.className = `t-st ${result.isError ? 'err' : 'ok'}`;
  stepDone(d, at, ms);
  d.querySelector('.t-res').innerHTML = toolResultHtml(result);
  ledgerResult(d._view, result);
  picsFromTool(d.closest('.turn'), d._view, result);
  if (d.dataset.name === 'Artifact') {
    const cards = artifactCards(result.text, learnArtifact(d._view, result), d.closest('.turn'));
    if (cards) d.closest('.tools').insertAdjacentHTML('afterend', `<div class="arts">${cards}</div>`);
  }
  updateGroup(d.closest('.tools'));
}
// When a reply is done, its steps fold to their one line (click it to see them).
function foldSteps(src) {
  const prov = provFor(src);
  const turn = lastTurnOf(prov);
  if (!turn) return;
  stepsStop(turn);
  for (const g of turn.querySelectorAll('.tools')) {
    g.dataset.done = '1';
    if (g.querySelectorAll('.tool').length >= 3 && !g._opened) { g.classList.add('folded'); updateGroup(g); }
  }
}
// A reply's steps in one line: "Edited songs.lua, party.json · ran 2 commands · read 4 files".
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead']);
function stepsSummary(g) {
  const steps = [...g.querySelectorAll('.tool')].map(d => ({ name: d.dataset.name, v: d._view || {}, st: d.querySelector('.t-st').className }));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const edited = [...new Set(steps.filter(x => FILE_TOOLS.has(x.name)).flatMap(x => (x.v.meta && x.v.meta.paths && x.v.meta.paths.length ? x.v.meta.paths : [(x.v.meta && x.v.meta.path) || x.v.summary || ''])).map(base).filter(Boolean))];
  const cmds = steps.filter(x => x.name === 'Bash' || x.name === 'PowerShell').length;
  const reads = steps.filter(x => READ_TOOLS.has(x.name)).length;
  const web = steps.filter(x => /^Web/.test(x.name)).length;
  const agents = steps.filter(x => x.name === 'Agent' || x.name === 'Task');
  const counted = steps.filter(x => FILE_TOOLS.has(x.name) || x.name === 'Bash' || x.name === 'PowerShell' || READ_TOOLS.has(x.name) || /^Web/.test(x.name)).length + agents.length;
  const parts = [];
  if (edited.length) parts.push(`edited ${edited.slice(0, 3).join(', ')}${edited.length > 3 ? ` and ${edited.length - 3} more` : ''}`);
  if (cmds) parts.push(`ran ${plural(cmds, 'command')}`);
  if (reads) parts.push(`looked at ${plural(reads, 'file')}`);
  if (web) parts.push(`used the web ${web === 1 ? 'once' : `${web} times`}`);
  if (agents.length) parts.push(agentsLine(agents.map(x => x.v)));
  if (steps.length > counted) parts.push(plural(steps.length - counted, 'other step'));
  const text = parts.join(' · ');
  return {
    text: text.charAt(0).toUpperCase() + text.slice(1),
    running: steps.some(x => /\brun\b/.test(x.st)),
    failed: steps.filter(x => /\berr\b/.test(x.st)).length,
    n: steps.length,
  };
}
function updateGroup(g) {
  if (!g) return;
  const n = g.querySelectorAll('.tool').length;
  let sum = g.querySelector('.tg-sum');
  if (n >= 2) {
    if (!sum) { g.insertAdjacentHTML('afterbegin', '<button type="button" class="tg-sum" aria-expanded="true"></button>'); sum = g.firstElementChild; }
    const s = stepsSummary(g);
    const mark = s.running ? '<span class="gen-spin" aria-hidden="true"></span>' : s.failed ? `<span class="tg-x" aria-hidden="true">✕</span>` : '<span class="tg-ok" aria-hidden="true">✓</span>';
    sum.innerHTML = `${mark}<span class="tg-t">${esc(s.text)}${s.failed ? ` · ${s.failed} failed` : ''}</span><span class="tg-n">${n} steps</span>`;
    sum.setAttribute('aria-expanded', String(!g.classList.contains('folded')));
  } else if (sum) sum.remove();
  const btn = g.querySelector('.tg-more');
  if (n > 3) {
    btn.hidden = false;
    btn.textContent = g.classList.contains('open') ? 'Show fewer steps' : `Show ${n - 3} earlier step${n - 3 === 1 ? '' : 's'}`;
  } else btn.hidden = true;
}

/* ---------- feed rendering ---------- */
// True while a live event is being drawn, so only new messages fade in (not history).
let liveRender = false;
// liveRender is also on while a chat's run so far is replayed (opening it, a reload). Something that
// acts by itself goes by this as well, or it would act again on something that happened hours ago.
const justNow = ev => !ev.at || Date.now() - Date.parse(ev.at) < 30000;
// Which of the two is being drawn (Claude, or the Codex helper), so each reply sits under its own name.
let curProv = null;
const provNow = () => curProv || C.provider;
function lastTurn(root, make) {
  const prov = provNow();
  const last = root.lastElementChild;
  if (last && last.classList.contains('turn') && (last.dataset.prov || C.provider) === prov) return last;
  if (!make) return null;
  const t = document.createElement('div');
  t.className = liveRender ? 'turn fresh' : 'turn';
  t.dataset.prov = prov;
  const relay = duo(), mine = prov === C.provider, them = PROV_NAME[mine ? partnerProv() : C.provider];
  const acts = `<button type="button" class="ta" data-c="copyturn" title="Copy this reply, as Markdown">Copy</button>
      ${(prov === 'claude' || prov === 'gemini') && (C.provider === 'claude' || C.provider === 'gemini') && codexOK() ? '<button type="button" class="ta rv" data-c="review" title="Codex reviews the changes so far, in a read-only sandbox">Review<span class="ta-long"> with Codex</span></button>' : ''}
      ${(prov === 'codex' || prov === 'gemini') && claudeReviewOK() ? '<button type="button" class="ta rv" data-c="review" data-by="claude" title="Claude reviews the changes so far, and is asked not to change anything">Review<span class="ta-long"> with Claude</span></button>' : ''}
      ${relay ? `<button type="button" class="ta relay" data-c="relay" title="Quote this to ${them}${mine && them === 'Codex' ? ', for an image, a test or a second opinion' : ''}">${mine ? `Ask ${them}` : `Send to ${them}`}</button>` : ''}
      ${C.watch ? '' : '<button type="button" class="ta tmore" data-c="turnmore" aria-label="More for this reply" title="More: do this later, branch from here">⋯</button>'}`;
  // Visual crew handoff divider when a second assistant directly takes over from another without a user message between them.
  if (last && last.classList.contains('turn') && (last.dataset.prov || C.provider) !== prov) {
    const prevProv = last.dataset.prov || C.provider;
    root.insertAdjacentHTML('beforeend', `<div class="crew-handoff" role="note" data-from="${esc(prevProv)}" data-to="${esc(prov)}"><span class="ch-pill"><span class="ch-dot ${esc(prevProv)}" aria-hidden="true"></span><span>${esc(PROV_NAME[prevProv] || prevProv)}</span><span class="ch-arr" aria-hidden="true">→</span><span class="ch-dot ${esc(prov)}" aria-hidden="true"></span><span>${esc(PROV_NAME[prov] || prov)}</span></span></div>`);
  }
  // The same buttons twice: beside the name (with a mouse, on hover) and under the reply (on a phone,
  // where you finish reading; it stays last however the reply grows).
  t.innerHTML = `<div class="who"><span class="who-n">${PROV_NAME[prov]}</span><span class="who-m"></span><span class="turn-act">${acts}</span></div><div class="turn-foot">${acts}</div>`;
  root.appendChild(t);
  return t;
}
// The newest reply from one of them: searched back from the end of the feed, where it nearly always
// is, instead of through every turn (which grows all day in a long chat).
function lastTurnOf(prov) {
  for (let el = $c('cFeed').lastElementChild; el; el = el.previousElementSibling) if (el.classList.contains('turn') && (el.dataset.prov || C.provider) === prov) return el;
  return null;
}
// Reply parts and blocks by id, so streamed pieces and updates resolve in O(1) without scanning a long feed.
const PARTS = new Map();
const BLOCKS = new Map();
function part(root, mid, model) {
  let p = mid ? PARTS.get(mid) : null;
  if (p && !root.contains(p)) p = null;
  if (!p && mid && !liveRender) p = root.querySelector(`.part[data-mid="${CSS.escape(mid)}"]`);
  if (p) return p;
  const had = !!lastTurn(root, false);
  const turn = lastTurn(root, true);
  if (model) { const wm = turn.querySelector('.who-m'); if (wm && !wm.textContent) wm.textContent = modelName(model); }
  if (!p) {
    p = document.createElement('div');
    p.className = liveRender && had ? 'part fresh' : 'part';
    if (mid) { p.dataset.mid = mid; PARTS.set(mid, p); }
    p.innerHTML = '<div class="final"></div><div class="md live"></div>';
    turn.appendChild(p);
  }
  return p;
}
// A picture Codex is making or made.
function genImage(b, develop) {
  const src = (b.path ? imageUrl(b.path) : null) || b.src || null;
  const frame = src ? `<button type="button" class="thumb gen-img" data-full="${esc(src)}"><img src="${esc(src)}" alt="${esc(b.prompt || 'Generated image')}" onerror="this.closest('.gen').classList.add('gone')"></button>`
    : b.status === 'failed' ? `<div class="gen-wait failed">${esc(b.failure || 'The image couldn’t be made.')}</div>`
    : '<div class="gen-wait"><span class="gen-spin" aria-hidden="true"></span>Drawing the image…</div>';
  const give = b.path && C.provider === 'claude' ? `<button type="button" class="btn sm codexbtn" data-giveimg="${esc(b.path)}" title="Attach this picture to your next message to Claude">Give to Claude</button>` : '';
  const acts = b.path ? `<div class="gen-act">${give}<button type="button" class="btn quiet sm" data-file="${esc(b.path)}">Open</button><button type="button" class="btn quiet sm" data-reveal="${esc(b.path)}">Show in folder</button><button type="button" class="btn quiet sm" data-copy="${esc(b.path)}">Copy path</button></div>` : '';
  return `<figure class="gen ${b.status || ''} ${develop && src ? 'develop' : ''}" data-gid="${esc(b.id || '')}"><div class="gen-frame">${frame}</div><p class="gen-gone">This picture can’t be shown here; it may have moved or been deleted.</p>${b.prompt ? `<figcaption>${esc(b.prompt)}</figcaption>` : ''}${acts}</figure>`;
}
// A block with an id of its own shows once, whichever got here first: a page of history or the live replay.
function blockThere(p, id, sel = `[data-bid="${CSS.escape(id)}"]`, kind = 'bid') {
  const feed = $c('cFeed'), turn = p.closest('.turn'), root = turn && turn.parentElement;
  if (id) {
    const k = `${kind}:${id}`, cached = BLOCKS.get(k);
    if (cached) {
      if (feed.contains(cached) || (root && root !== feed && root.contains(cached))) return cached;
      BLOCKS.delete(k);
    }
    if (liveRender) return null;
  }
  const found = feed.querySelector(sel) || (root && root !== feed ? root.querySelector(sel) : null);
  if (found && id) BLOCKS.set(`${kind}:${id}`, found);
  return found;
}
// Consecutive tool-only parts inside the same reply (Gemini ACP, Cursor, sequential Claude steps)
// share one .tools group so the live 3-step cap, summary bar, and end-of-turn fold all work.
function prevToolGroup(p) {
  const fin = p.querySelector('.final'), lv = p.querySelector('.live');
  if ((fin && fin.children.length) || (lv && lv.textContent.trim())) return null;
  for (let prev = p.previousElementSibling; prev; prev = prev.previousElementSibling) {
    if (!prev.classList.contains('part')) return null;
    const pl = prev.querySelector('.live');
    if (pl && pl.textContent.trim()) return null;
    const pf = prev.querySelector('.final');
    if (!pf || !pf.children.length) continue;
    const last = pf.lastElementChild;
    return last && last.classList.contains('tools') && !last.dataset.done && !(liveRender && last.dataset.hist) ? last : null;
  }
  return null;
}
// at: when the message with this block came (a step's clock starts from it).
function addBlock(p, b, live, at) {
  const fin = p.querySelector('.final');
  if (liveRender && b.type !== 'thinking') settleThink();   // the reply moved on: the open thinking folds
  if (b.type === 'image') {
    const old = b.id ? blockThere(p, b.id, `.gen[data-gid="${CSS.escape(b.id)}"]`, 'gen') : null;
    // Replayed from before it finished: a picture that's already there stays.
    if (old && old.querySelector('img') && (b.status === 'generating' || (!b.src && !b.path))) return;
    // A picture that finishes while you watch develops in place.
    const develop = liveRender && !!(old && !old.querySelector('img'));
    if (old) {
      old.outerHTML = genImage(b, develop);
      if (b.id) {
        const fresh = fin.querySelector(`.gen[data-gid="${CSS.escape(b.id)}"]`) || $c('cFeed').querySelector(`.gen[data-gid="${CSS.escape(b.id)}"]`);
        if (fresh) BLOCKS.set(`gen:${b.id}`, fresh);
      }
    } else {
      fin.insertAdjacentHTML('beforeend', genImage(b, liveRender));
      if (b.id && fin.lastElementChild) BLOCKS.set(`gen:${b.id}`, fin.lastElementChild);
    }
    picShown(p.closest('.turn'), b.path);
    if (b.path) { L.images.set(b.path, b.prompt || base(b.path)); renderLedgerSoon(); }
    return;
  }
  if (b.type === 'tool') {
    if (b.id) {
      const had = blockThere(p, b.id, `.tool[data-tool-id="${CSS.escape(b.id)}"]`, 'tool');
      if (had) { if (b.result && had.querySelector('.t-st:not(.ok):not(.err)')) setToolResult(had.parentElement, b.id, b.result, live ? at : null, b.ms); return; }
    }
    let g = fin.lastElementChild;
    if (!g || !g.classList.contains('tools')) g = prevToolGroup(p);
    if (!g) {
      g = document.createElement('div');
      g.className = 'tools';
      if (!liveRender) g.dataset.hist = '1';
      g.innerHTML = '<button type="button" class="tg-more" hidden></button>';
      fin.appendChild(g);
    }
    const te = toolEl(b, live); if (liveRender) te.classList.add('fresh');
    g.appendChild(te);
    if (b.id) BLOCKS.set(`tool:${b.id}`, te);
    if (live && !b.result) stepRun(te, at);
    if (b.result) picsFromTool(p.closest('.turn'), b);
    // From history, a finished reply's steps start folded to their one line.
    if (!liveRender && g.querySelectorAll('.tool').length >= 3) g.classList.add('folded');
    if (b.result && b.name === 'Artifact') { const cards = artifactCards(b.result.text, learnArtifact(b, b.result), p.closest('.turn')); if (cards) g.insertAdjacentHTML('afterend', `<div class="arts">${cards}</div>`); }
    updateGroup(g);
    return;
  }
  if (b.type === 'thinking') {
    const had = b.id && blockThere(p, b.id, `[data-bid="${CSS.escape(b.id)}"]`, 'bid');
    if (had) { had.querySelector('.think-t').innerHTML = plain(b.text); return; }
    if (thinkBlock(p, b)) {
      if (b.id) { const th = fin.querySelector(`[data-bid="${CSS.escape(b.id)}"]`); if (th) BLOCKS.set(`bid:${b.id}`, th); }
      return;   // the thinking that streamed, now whole (ui/chat-steps.js)
    }
    fin.insertAdjacentHTML('beforeend', `<details class="think"${b.id ? ` data-bid="${esc(b.id)}"` : ''}><summary>Thinking</summary><div class="think-t">${plain(b.text)}</div></details>`);
    if (b.id && fin.lastElementChild) BLOCKS.set(`bid:${b.id}`, fin.lastElementChild);
    thinkAsLeft(fin.lastElementChild);
    return;
  }
  const had = b.id && blockThere(p, b.id, `[data-bid="${CSS.escape(b.id)}"]`, 'bid');
  if (had) { if (RAW.get(had) !== b.text) { had.innerHTML = md(b.text); RAW.set(had, b.text); } return; }
  ledgerText(b.text);
  const cards = artifactCards(b.text, null, p.closest('.turn'));
  const div = document.createElement('div');
  div.className = 'md';
  if (b.id) { div.dataset.bid = b.id; BLOCKS.set(`bid:${b.id}`, div); }
  div.innerHTML = md(b.text);
  RAW.set(div, b.text);
  fin.appendChild(div);
  picsFromText(p.closest('.turn'), div);
  if (cards) fin.insertAdjacentHTML('beforeend', `<div class="arts">${cards}</div>`);
}
// The markdown behind each reply and message, for copying, quoting and exporting.
const RAW = new WeakMap();
const turnMarkdown = turn => [...turn.querySelectorAll('.final > .md')].map(x => RAW.get(x) || x.innerText).filter(Boolean).join('\n\n').trim();
const shortTime = t => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function renderItem(root, it, live) {
  if (it.kind === 'user') {
    const d = document.createElement('div');
    // From the partner's side: your message to Codex in a Claude chat (or to Claude in a Codex chat).
    const toPartner = provNow() !== C.provider;
    const an = splitAideNotes(it.text);
    const sh = splitShared(an.own);
    const oc = splitOther(sh.own); sh.own = oc.own;
    // "Keep it working": a small line, not your words; a crew's all get the same one, shown once.
    const keptTo = /^From Session Switcher: keep working until ([^(]+?) \(/.exec(sh.own);
    if (keptTo) {
      const near = [...root.children].slice(-30).filter(x => x._checkin === sh.own);
      if (!near.length) { const n = document.createElement('div'); n.className = `cnotice checkin${liveRender ? ' fresh' : ''}`; n.setAttribute('role', 'note'); n.title = sh.own; n._checkin = sh.own; n.innerHTML = `<span class="ck-g" aria-hidden="true">⟳</span><span>Told to carry on, until ${esc(keptTo[1])}</span>`; root.appendChild(n); }
      return;
    }
    // "Both": your message, passed on once the first one answered it. A hand-over, not your words again.
    if (toPartner && (it.relay || /sent the message below to both of you/.test(sh.context))) { root.insertAdjacentHTML('beforeend', handoverHtml(provNow(), sh)); return; }
    // A nudge from the Commander arrives as "From Commander: …"; it's marked, not shown as yours.
    const cmdr = /^From Commander:\s*/.test(sh.own);
    if (cmdr) sh.own = sh.own.replace(/^From Commander:\s*/, '');
    d.className = `${liveRender ? 'umsg fresh' : 'umsg'}${toPartner ? ` to-partner to-${provNow()}` : ''}${cmdr ? ' from-cmdr' : ''}`;
    // "Attached file: `path` (info)" lines become players and file cards.
    const at = it.at ? Date.parse(it.at) : Date.now();
    // A page of history and the live replay can both hold the message that started a long turn. They're matched by ids
    // alone, never by their words: a message shown twice is better than one that's hidden. History has an id for each
    // message; the sends that started a turn share a batch with its first message there (queued ones can be one message
    // in history). History's copy is the one to keep: it sits above the turn's earlier blocks, where the message belongs.
    const isHistory = !!it.itemId, batch = it.userBatch ? `${provNow()}:${it.userBatch}` : null;
    const among = sel => [...root.querySelectorAll(sel), ...(root === $c('cFeed') ? [] : $c('cFeed').querySelectorAll(sel))];
    if (isHistory && among(`.umsg[data-item="${CSS.escape(`${provNow()}:${it.itemId}`)}"]`).length) return;
    if (batch) {
      const same = among(`.umsg[data-batch="${CSS.escape(batch)}"]`);
      // (Clipped in history, it can't speak for what was queued with it: the live ones stay.)
      if (!isHistory && same.some(x => x.dataset.item && !x.dataset.clipped)) return;
      if (isHistory && !it.truncated) for (const x of same) if (!x.dataset.item) x.remove();
      d.dataset.batch = batch;
      if (it.truncated) d.dataset.clipped = '1';
    }
    if (isHistory) d.dataset.item = `${provNow()}:${it.itemId}`;
    if (it.seq) d.dataset.sq = `${provNow()}:${it.seq}`;
    if (joinBoth(root, toPartner, sh.own, at)) return;
    const files = [];
    const text = sh.own.split('\n').filter(l => { const m = l.trim().match(ATTACH_LINE); if (m) files.push([m[1], m[2] || '']); return !m; }).join('\n').trim();
    RAW.set(d, sh.own);
    d._at = at;
    d.innerHTML = `${toPartner ? `<span class="to-tag">to ${PROV_NAME[provNow()]}</span>` : ''}${cmdr ? '<span class="to-tag cmdr-tag">from Commander</span>' : ''}${sh.context ? `<details class="shared"><summary>${PROV_NAME[provNow()]} was caught up on ${sh.items ? `${sh.items} message${sh.items === 1 ? '' : 's'}` : 'the conversation'}</summary><div class="sh-body">${plain(sh.context)}</div></details>` : ''}${otherChatsHtml(oc.chats)}<div class="ububble">${text ? `<div class="utext">${plain(text)}</div>` : ''}${images(it.images)}${attachedFiles(files)}</div>${it.at ? `<span class="utime">${esc(stamp(Date.parse(it.at)))}</span>` : ''}`;
    if (an.notes) d.insertAdjacentHTML('afterbegin', aideNotesHtml(an.notes));
    root.appendChild(d);
  } else if (it.kind === 'assistant') {
    const mi = C.mi[provNow() !== C.provider ? 'comp' : 'main'];
    const model = it.model || (live && mi ? mi.replyModel || mi.resolvedModel || mi.model : null);
    const p = part(root, it.mid, model);
    const wm = p.closest('.turn').querySelector('.who-m');
    if (wm && model && model !== '<synthetic>' && !wm.textContent) wm.textContent = modelName(model);
    const who = p.closest('.turn').querySelector('.who');
    if (it.at && who && !who.querySelector('.who-time')) who.querySelector('.who-m').insertAdjacentHTML('afterend', `<time class="who-time" datetime="${esc(it.at)}" title="${esc(stamp(Date.parse(it.at)))}">${esc(shortTime(Date.parse(it.at)))}</time>`);
    for (const b of it.blocks) addBlock(p, b, live, it.at);
    markEdits(p, it.blocks);
    if (it.aborted) p.querySelector('.final').insertAdjacentHTML('beforeend', '<p class="aborted">Stopped before finishing.</p>');
    else if (!p.querySelector('.final').children.length && !p.querySelector('.live').textContent.trim()) {
      const prev = p.previousElementSibling;
      if (prev && prev.classList.contains('part')) {
        p.remove();
        if (it.mid && PARTS.get(it.mid) === p) PARTS.set(it.mid, prev);
      }
    }
  } else if (it.kind === 'notice') {
    // (Codex not taking a Stop: the notice offers to start it afresh, lib/codex.js interrupt.)
    const act = it.action === 'restart-codex' ? ' <button type="button" class="btn sm" data-c="codexrestart">Restart Codex</button>' : '';
    root.insertAdjacentHTML('beforeend', `<div class="cnotice ${esc(it.level || 'info')}${liveRender ? ' fresh' : ''}" role="note"><span class="cn-dot" aria-hidden="true"></span><span>${plain(it.text)}${act}</span></div>`);
  }
}

/* ---------- scrolling ---------- */
const scroller = () => $c('cScroll');
const nearBottom = () => { const s = scroller(); return s.scrollHeight - s.scrollTop - s.clientHeight < 140; };
let bottomRequest = null;
const toBottom = () => { bottomRequest = null; if (window.ChatReading?.holding()) return; const s = scroller(); s.scrollTop = s.scrollHeight; };
function toBottomSoon() {
  if (bottomRequest?.gen === C.gen || window.ChatReading?.holding()) return;
  const request = { gen: C.gen };
  bottomRequest = request;
  // A batch of feed writes only needs one layout to follow the latest message before paint.
  queueMicrotask(() => {
    if (bottomRequest !== request) return;
    if (request.gen === C.gen) toBottom();
    else bottomRequest = null;
  });
}
function withStick(fn) { const stick = bottomRequest?.gen === C.gen || nearBottom(); fn(); if (stick) toBottomSoon(); else noteUnseen(); }
// "Jump to latest": shown while you're reading further up; counts what arrived meanwhile.
let unseen = 0, jumpRaf = 0;
function noteUnseen() { if (!liveRender) return; unseen++; syncJump(); }
function syncJump() {
  const b = $c('cJump'); if (!b) return;
  const away = !nearBottom();
  if (!away) unseen = 0;
  b.hidden = !away || $c('chat').hidden;
  if (!away && C.watchPending) refreshWatch();
  if (b._unseen !== unseen) {
    b._unseen = unseen;
    b.innerHTML = `<span aria-hidden="true">↓</span>${unseen ? `${unseen} new` : 'Latest'}`;
    b.classList.toggle('has-new', unseen > 0);
  }
}
function jumpLatest() {
  window.ChatReading?.cancel(); const s = scroller();
  s.scrollTo({ top: s.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); unseen = 0; syncJump();
  // Older parts of a long chat are drawn as they come into view, so the chat grows while it scrolls and a scroll aimed
  // at its old end can stop short: when it settles, it goes the rest of the way (a few times at most).
  // (What comes into view is drawn a frame or two after the scroll settles, so it looks again then.)
  let tries = 0;
  const check = () => { if (nearBottom() || ++tries > 4) return; s.scrollTo({ top: s.scrollHeight }); later(); };
  const later = () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(check, 60)));
  s.addEventListener('scrollend', later, { once: true });
}

/* ---------- export to Markdown ---------- */
function chatMarkdown() {
  const out = [`# ${C.title || 'Chat'}`, '', `_${[C.folder, C.model, new Date().toLocaleString()].filter(Boolean).join(' · ')}_`, ''];
  for (const el of feedItems()) {
    if (el.classList.contains('umsg')) out.push(`**You${el.classList.contains('to-partner') ? ` → ${PROV_NAME[partnerProv()]}` : ''}:**`, '', RAW.get(el) || el.innerText.trim(), '');
    else if (el.classList.contains('turn')) {
      const text = turnMarkdown(el);
      const steps = el.querySelectorAll('.tool').length;
      if (!text && !steps) continue;
      out.push(`**${PROV_NAME[el.dataset.prov] || 'Claude'}:**`, '');
      if (steps) out.push(`_(${steps} step${steps === 1 ? '' : 's'})_`, '');
      if (text) out.push(text, '');
    } else if (el.classList.contains('cnotice')) out.push(`> ${el.innerText.trim()}`, '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
// The whole conversation as one web page (formatted, code in color, light or dark as the reader likes),
// to keep or to send to someone who doesn't have Session Switcher.
const EXPORT_CSS = `:root{color-scheme:light dark;--bg:#fbf8f3;--ink:#2a2420;--soft:#6b625b;--line:#e4ddd3;--you:#f2ece3;--claude:#a5463f;--codex:#46679f;--code:#f4efe8;--k:#a5463f;--s:#8a6d1c;--n:#3c5a96;--c:#8b8178}
@media (prefers-color-scheme:dark){:root{--bg:#121014;--ink:#ede6d9;--soft:#9a928a;--line:#2c2632;--you:#1d1920;--claude:#d68a7c;--codex:#7fa3dc;--code:#0b0a0d;--k:#cf8274;--s:#d9bf74;--n:#7fa3dc;--c:#7d766e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.65 Georgia,'Times New Roman',serif}
main{max-width:820px;margin:0 auto;padding:40px 22px 60px}header{margin-bottom:28px;border-bottom:1px solid var(--line);padding-bottom:18px}
.eyebrow{margin:0;font:600 11px/1 ui-monospace,Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--claude)}
h1{margin:8px 0 6px;font-size:30px;line-height:1.2}.meta{margin:0;color:var(--soft);font-size:14px}
.m{margin:0 0 22px}.who{margin:0 0 6px;font:600 11px/1 ui-monospace,Consolas,monospace;letter-spacing:.18em;text-transform:uppercase}
.m.claude .who{color:var(--claude)}.m.codex .who{color:var(--codex)}.m.you .who{color:var(--soft)}
.m.you .body{background:var(--you);border:1px solid var(--line);border-radius:10px;padding:12px 16px;white-space:pre-wrap}
.m.codex{border-left:2px solid var(--codex);padding-left:16px}.steps{margin:0 0 8px;color:var(--soft);font-size:14px;font-style:italic}
pre{overflow:auto;background:var(--code);border:1px solid var(--line);border-radius:8px;padding:12px 14px;font:13.5px/1.5 ui-monospace,Consolas,monospace}
code{font-family:ui-monospace,Consolas,monospace;font-size:.9em}p code,li code{background:var(--code);border:1px solid var(--line);border-radius:4px;padding:0 4px}
.code-h{font:11px ui-monospace,Consolas,monospace;color:var(--soft);margin-bottom:-6px}
table{border-collapse:collapse;margin:10px 0}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left}
blockquote{margin:10px 0;padding-left:14px;border-left:3px solid var(--line);color:var(--soft)}img{max-width:100%}
.tk-k{color:var(--k)}.tk-s{color:var(--s)}.tk-n{color:var(--n)}.tk-c{color:var(--c);font-style:italic}
footer{margin-top:40px;color:var(--soft);font-size:13px;border-top:1px solid var(--line);padding-top:14px}`;
// Rendered for a page of its own: no buttons; file links and the like become plain code.
function pageHtml(markdown) {
  const div = document.createElement('div');
  div.innerHTML = md(markdown);
  div.querySelectorAll('button').forEach(b => { if (b.classList.contains('code-copy') || b.classList.contains('code-run') || b.classList.contains('code-paste')) b.remove(); else { const c = document.createElement('code'); c.textContent = b.textContent; b.replaceWith(c); } });
  return div.innerHTML;
}
function chatPage() {
  const parts = [];
  for (const el of feedItems()) {
    if (el.classList.contains('umsg')) {
      const to = el.classList.contains('to-both') ? ` → ${PROV_NAME[C.provider]} & ${PROV_NAME[partnerProv()]}` : el.classList.contains('to-partner') ? ` → ${PROV_NAME[partnerProv()]}` : '';
      const text = RAW.get(el) || el.innerText.trim();
      parts.push(`<section class="m you"><p class="who">You${esc(to)}</p><div class="body">${esc(text)}${el.querySelector('img') ? '\n(with a picture)' : ''}</div></section>`);
    } else if (el.classList.contains('turn')) {
      const prov = el.dataset.prov || C.provider;
      const text = turnMarkdown(el);
      const steps = [...el.querySelectorAll('.tools')].map(g => (g.querySelectorAll('.tool').length ? stepsSummary(g).text : '')).filter(Boolean);
      if (!text && !steps.length) continue;
      parts.push(`<section class="m ${prov === 'codex' ? 'codex' : 'claude'}"><p class="who">${esc(PROV_NAME[prov] || 'Claude')}</p>${steps.length ? `<p class="steps">${esc(steps.join('; '))}</p>` : ''}${text ? pageHtml(text) : ''}</section>`);
    } else if (el.classList.contains('cnotice')) parts.push(`<blockquote>${esc(el.innerText.trim())}</blockquote>`);
  }
  const title = C.title || 'Chat';
  const meta = [C.model, new Date().toLocaleString()].filter(Boolean).join(' · ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${EXPORT_CSS}</style></head>
<body><main><header>${C.folder ? `<p class="eyebrow">${esc(C.folder)}</p>` : ''}<h1>${esc(title)}</h1><p class="meta">${esc(meta)}</p></header>
${parts.join('\n')}
<footer>Saved from Session Switcher.</footer></main></body></html>`;
}
function savePage() {
  const name = `${String(C.title || 'chat').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'chat'}.html`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([chatPage()], { type: 'text/html' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(`Saved ${name} to your Downloads. It opens in any browser.`, 4000);
}
function exportChat() {
  const text = chatMarkdown();
  const name = `${String(C.title || 'chat').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'chat'}.md`;
  if (window.Android) { copyText(text, 'Copied the chat as Markdown.'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(`Saved ${name} to your Downloads.`, 3000);
}
