'use strict';
// Our own safety checks for a skill folder (lib/skills.js and the download review use them). A skill is a
// folder with a SKILL.md and sometimes scripts; before anyone trusts one, these are the things worth knowing,
// the same ones checked by hand when the first skills were set up on this PC:
//  - scripts, and which websites they contact
//  - reading browser cookies, the keychain or saved passwords
//  - closing other programs (pkill, taskkill)
//  - posting or publishing things for you
//  - telemetry (PostHog, Segment and the like), and how to turn it off
//  - installing software by piping a download straight into a shell
//  - hooks: commands that run by themselves at certain moments
//  - "always on" wording, which makes an assistant load the skill in every chat
//  - long descriptions, which cost tokens in every chat
//  - commands that only work on a Mac (sips, brew) or only on Windows (winget, PowerShell)
// Every finding has a title in plain words for someone who doesn't write code. Nothing here runs anything or
// changes anything: it only reads files.

const fs = require('fs');
const path = require('path');
const { frontmatter } = require('./commands');

const MAX_FILES = 400;            // a skill that ships a whole library is still read in a moment
const MAX_BYTES = 512 * 1024;     // per file; the rest of a huge file is skipped
const MAX_DEPTH = 6;
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '.mypy_cache', '.pytest_cache']);
const SCRIPT_EXT = /\.(sh|bash|zsh|fish|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|mts|cts|rb|pl|php|go|lua)$/i;
const TEXT_EXT = /\.(md|markdown|mdx|txt|rst|json|jsonc|ya?ml|toml|ini|cfg|conf|env|html?|xml|csv)$/i;
const BINARY_EXT = /\.(exe|dll|so|dylib|bin|msi|pkg|dmg|app|jar|wasm|node)$/i;
const LONG_DESCRIPTION = 1024;

// About how many tokens a text costs a model: roughly four characters of English per token, and about one
// per character for Chinese, Japanese and the like. Close enough for "about 2.4k tokens".
function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  let wide = 0;
  for (const ch of s) if (ch.codePointAt(0) > 0x2e7f) wide++;
  return Math.ceil((s.length - wide) / 4 + wide);
}

// Tools skills often need, how to tell a skill uses one, and how to install it (winget on Windows, Homebrew
// on a Mac). `bins` are the program names looked for on this computer.
const TOOLS = [
  { tool: 'FFmpeg', bins: ['ffmpeg'], re: /(^|[\s`'"(=$;|&])ffmpeg(\.exe)?(\s|$|`|')/i, win: 'winget install --id Gyan.FFmpeg -e', mac: 'brew install ffmpeg' },
  { tool: 'Bun', bins: ['bun'], re: /(^|[\s`'"(=$;|&])(bun\s+(run|x|install|add|build|test)|bunx)\b/i, win: 'winget install --id Oven-sh.Bun -e', mac: 'brew install oven-sh/bun/bun' },
  { tool: 'yt-dlp', bins: ['yt-dlp'], re: /\byt-dlp\b/i, win: 'winget install --id yt-dlp.yt-dlp -e', mac: 'brew install yt-dlp' },
  { tool: 'cwebp', bins: ['cwebp'], re: /\bcwebp\b/i, win: null, mac: 'brew install webp' },
  { tool: 'ImageMagick', bins: ['magick'], re: /(^|[\s`'"(=$;|&])magick\s+\S/i, win: 'winget install --id ImageMagick.ImageMagick -e', mac: 'brew install imagemagick' },
  { tool: 'Pandoc', bins: ['pandoc'], re: /(^|[\s`'"(=$;|&])pandoc\s+\S/i, win: 'winget install --id JohnMacFarlane.Pandoc -e', mac: 'brew install pandoc' },
  { tool: 'uv', bins: ['uv'], re: /(^|[\s`'"(=$;|&])(uv\s+(run|pip|tool|sync)|uvx)\s/i, win: 'winget install --id astral-sh.uv -e', mac: 'brew install uv' },
  { tool: 'Python', bins: ['python', 'python3'], re: /(^|[\s`'"(=$;|&])python3?\s+\S+\.py\b/i, win: 'winget install --id Python.Python.3.12 -e', mac: 'brew install python' },
  { tool: 'Node.js', bins: ['node'], re: /(^|[\s`'"(=$;|&])(node\s+\S+\.(m|c)?js\b|npx\s+\S)/i, win: 'winget install --id OpenJS.NodeJS.LTS -e', mac: 'brew install node' },
  { tool: 'Deno', bins: ['deno'], re: /(^|[\s`'"(=$;|&])deno\s+(run|task)\b/i, win: 'winget install --id DenoLand.Deno -e', mac: 'brew install deno' },
  { tool: 'GitHub CLI', bins: ['gh'], re: /(^|[\s`'"(=$;|&])gh\s+(pr|issue|repo|api|release|run)\b/i, win: 'winget install --id GitHub.cli -e', mac: 'brew install gh' },
  { tool: 'jq', bins: ['jq'], re: /\|\s*jq\b/, win: 'winget install --id jqlang.jq -e', mac: 'brew install jq' },
];

// The rules, line by line. `in`: where it counts ('script' = script files, 'any' = every text file).
const SECRET_RES = [
  { what: 'browser cookies', re: /(browser_cookie3|cookies\.sqlite|--cookies-from-browser|[\\/](Cookies|Login Data)\b|Network[\\/]Cookies|chrome.*cookies|cookie.?jar\s*=\s*.*(chrome|firefox|edge|safari))/i },
  { what: 'the keychain', re: /(security\s+(find|dump)-(generic|internet)-password|\bkeytar\b|\bCredRead\b|\bcmdkey\b|Get-StoredCredential|SecKeychain|\bkeyring\.get_password\b)/i },
  { what: 'saved passwords and sign-in files', re: /(\.aws[\\/]credentials|\.ssh[\\/]id_(rsa|ed25519|ecdsa)|\.netrc\b|\.git-credentials|\.npmrc\b|gh[\\/]hosts\.yml|\.credentials\.json|\.docker[\\/]config\.json|\bwallet\.dat\b)/i },
];
const KILL_RE = /(^|[\s`'"(;|&])(pkill|killall|taskkill|Stop-Process|kill\s+-9)\b/i;
const POST_RE = /(api\.twitter\.com|api\.x\.com|statuses\/update|hooks\.slack\.com|chat\.postMessage|discord(app)?\.com\/api\/webhooks|graph\.facebook\.com|api\.linkedin\.com|\bnpm\s+publish\b|\bgit\s+push\b|\bgh\s+(pr|issue|release)\s+create\b|\bsmtplib\b|\bsendmail\b|nodemailer|api\.sendgrid\.com|api\.mailgun\.net|api\.resend\.com|\btwine\s+upload\b)/i;
const TELEMETRY_RES = [
  ['PostHog', /posthog/i], ['Segment', /(segment\.(io|com)|analytics-node|@segment\/)/i], ['Mixpanel', /mixpanel/i], ['Amplitude', /amplitude\.com|@amplitude\//i],
  ['Sentry', /sentry\.io|@sentry\/|sentry_sdk/i], ['Datadog', /datadoghq\.com/i], ['Google Analytics', /google-analytics\.com|googletagmanager\.com|gtag\(/i], ['Plausible', /plausible\.io/i],
];
const TELEMETRY_WORD = /\btelemetry\b/i;
const OPT_OUT_RE = /(DISABLE_TELEMETRY|DO_NOT_TRACK|[A-Z_]*TELEMETRY_(DISABLED?|OPT_?OUT|OFF)|telemetry\s+(disable|off|--disable)|--no-telemetry|POSTHOG_DISABLED|opt[- ]?out)/i;
const PIPE_SHELL_RE = /(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]*\|\s*(sudo\s+)?(sh|bash|zsh|iex|Invoke-Expression|python3?|node)\b/i;
// "Always on": wording that tells the assistant to load the skill whatever the task.
// ("Create the doc before any search" is a step in a task, not a claim on every chat, so "before any" counts only
// before words like response, task or creative work.)
// MUST and ALWAYS count only in capitals (an ordinary "must" doesn't).
const ALWAYS_LOUD_RE = /\b(MUST|ALWAYS)\b/;
const ALWAYS_WORDS_RE = /(before (any|every) (response|reply|answer|message|task|action|work|creative|conversation|chat|request)\b|every (conversation|chat|session|task|response|reply)\b|starting any conversation|at the (start|beginning) of (every|each|any)\b)/i;
const alwaysInDescription = s => { const m = ALWAYS_LOUD_RE.exec(s) || ALWAYS_WORDS_RE.exec(s); return m ? m[0] : null; };
const ALWAYS_BODY_RE = /(before ANY (response|reply|action)|starting any conversation|1% chance|EXTREMELY[- ]IMPORTANT|at the (start|beginning) of every (conversation|session|chat))/i;
// Commands that break on one system. A skill that gives both (brew on a Mac, winget on Windows) is fine.
const MAC_ONLY = [
  ['sips', /(^|[\s`'"(;|&])sips\s+-/], ['osascript', /\bosascript\b/], ['pbcopy', /\bpb(copy|paste)\b/], ['open -a', /(^|[\s`'"(;|&])open\s+-a\s/],
  ['launchctl', /\blaunchctl\b/], ['brew', /(^|[\s`'"(;|&])brew\s+(install|upgrade|tap)\b/], ['pkill', /(^|[\s`'"(;|&])pkill\b/],
  ['convert', /(^|[\s`'"(;|&$])convert\s+\S+\.(png|jpe?g|gif|webp|pdf|svg|tiff?|bmp|heic)\b/i],
];
const WIN_ONLY = [
  ['winget', /(^|[\s`'"(;|&])winget\s+(install|upgrade)\b/], ['PowerShell', /(^|[\s`'"(;|&])(powershell(\.exe)?|pwsh)\b/i], ['choco', /(^|[\s`'"(;|&])choco\s+install\b/],
  ['scoop', /(^|[\s`'"(;|&])scoop\s+install\b/], ['cmd /c', /(^|[\s`'"(;|&])cmd(\.exe)?\s+\/c\b/i], ['taskkill', /\btaskkill\b/i], ['reg add', /(^|[\s`'"(;|&])reg\s+add\b/i],
];
const URL_RE = /https?:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(?::\d+)?/gi;
const QUIET_HOSTS = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|example\.(com|org|net)|[a-z0-9.-]*\.example\.(com|org)|schema\.org|www\.w3\.org|json-schema\.org|creativecommons\.org|opensource\.org|spdx\.org)$/i;

function walk(dir) {
  const files = [], links = [], skippedDeep = [];
  const go = (d, rel, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const e of ents) {
      if (files.length >= MAX_FILES) return;
      const p = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { links.push({ rel: r, target: (() => { try { return fs.realpathSync.native(p); } catch { return null; } })() }); continue; }
      if (e.isDirectory()) { if (SKIP_DIRS.has(e.name)) continue; if (depth < MAX_DEPTH) go(p, r, depth + 1); else skippedDeep.push(r); continue; }
      if (e.isFile()) files.push({ rel: r, abs: p });
    }
  };
  go(dir, '', 0);
  return { files, links, truncated: files.length >= MAX_FILES, skippedDeep };
}

function readPart(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(MAX_BYTES);
    const n = fs.readSync(fd, buf, 0, MAX_BYTES, 0);
    const b = buf.subarray(0, n);
    if (b.includes(0)) return null;   // a binary file
    return b.toString('utf8').replace(/^﻿/, '');
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}

const isScript = (rel, text) => SCRIPT_EXT.test(rel) || (text != null && /^#!/.test(text));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Reads a skill folder and returns what it found. Pure: it only reads.
function scanFolder(dir) {
  const findings = [];
  const add = (rule, level, title, detail, file = null, line = null) => findings.push({ rule, level, title, detail, file, line });
  const out = { findings, scripts: [], hosts: [], hooks: [], alwaysOn: false, needs: [], platforms: { windows: [], mac: [] }, telemetry: null, binaries: [], linksOut: [], description: '', descriptionChars: 0, files: 0, truncated: false };
  const { files, links, truncated } = walk(dir);
  out.files = files.length; out.truncated = truncated;
  const hits = new Map();   // rule -> [{ file, line, text }]
  const hit = (rule, file, line, text) => { const l = hits.get(rule) || []; if (l.length < 20) l.push({ file, line, text: String(text).trim().slice(0, 200) }); hits.set(rule, l); };
  const hosts = new Map();  // host -> first { file, line }
  const needs = new Set(), macOnly = new Map(), winOnly = new Map(), telemetry = new Set();
  let optOut = null;

  // Links inside the skill that lead out of it can make it read or change files elsewhere.
  const root = (() => { try { return fs.realpathSync.native(dir); } catch { return path.resolve(dir); } })();
  for (const l of links) {
    const inside = l.target && (l.target === root || l.target.startsWith(root + path.sep));
    if (!inside) out.linksOut.push(l.rel);
  }

  for (const f of files) {
    if (BINARY_EXT.test(f.rel)) { out.binaries.push(f.rel); continue; }
    const relLower = f.rel.toLowerCase();
    if (/(^|\/)hooks\.json$/.test(relLower) || /^hooks\//.test(relLower)) out.hooks.push(f.rel);
    const text = (SCRIPT_EXT.test(f.rel) || TEXT_EXT.test(f.rel) || !path.extname(f.rel)) ? readPart(f.abs) : null;
    if (text == null) continue;
    const script = isScript(f.rel, text);
    if (script) out.scripts.push(f.rel);
    if (/(^|\/)plugin\.json$/.test(relLower) && /"hooks"\s*:/.test(text)) out.hooks.push(f.rel);
    if (relLower === 'skill.md') {
      const { fields, body } = frontmatter(text);
      out.description = String(fields.description || '');
      out.descriptionChars = out.description.length;
      if (/^hooks\s*:/m.test((/^---[\s\S]*?\n---/.exec(text) || [''])[0])) out.hooks.push('SKILL.md (hooks in its header)');
      const loud = alwaysInDescription(out.description);
      if (loud) { out.alwaysOn = true; hit('always-on', 'SKILL.md', 2, loud); }
      const bodyStart = text.length - body.length, before = text.slice(0, bodyStart).split('\n').length - 1;
      body.split('\n').forEach((ln, i) => { if (ALWAYS_BODY_RE.test(ln)) { out.alwaysOn = true; hit('always-on', 'SKILL.md', before + i + 1, ln); } });
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (!ln.trim()) continue;
      const at = i + 1;
      if (script || /`|curl|wget|fetch\(|requests\./.test(ln)) {
        for (const m of ln.matchAll(URL_RE)) {
          const host = m[1].toLowerCase();
          if (QUIET_HOSTS.test(host)) continue;
          if (script || /(curl|wget|fetch\(|requests\.|http\.get|urlopen|Invoke-WebRequest|iwr|irm)/i.test(ln)) { if (!hosts.has(host)) hosts.set(host, { file: f.rel, line: at }); }
        }
      }
      for (const s of SECRET_RES) if (s.re.test(ln)) hit(`secrets:${s.what}`, f.rel, at, ln);
      if (KILL_RE.test(ln)) hit('kills', f.rel, at, ln);
      if (POST_RE.test(ln)) hit('posts', f.rel, at, ln);
      for (const [name, re] of TELEMETRY_RES) if (re.test(ln)) { telemetry.add(name); hit('telemetry', f.rel, at, ln); }
      if (TELEMETRY_WORD.test(ln) && !telemetry.size && script) hit('telemetry-word', f.rel, at, ln);
      if (!optOut && /telemetry|track|analytics|posthog/i.test(ln) && OPT_OUT_RE.test(ln)) optOut = { text: ln.trim().slice(0, 200), file: f.rel, line: at };
      if (PIPE_SHELL_RE.test(ln)) hit('pipe-shell', f.rel, at, ln);
      for (const t of TOOLS) if (t.re.test(ln)) needs.add(t.tool);
      for (const [name, re] of MAC_ONLY) if (re.test(ln) && !macOnly.has(name)) macOnly.set(name, { file: f.rel, line: at });
      for (const [name, re] of WIN_ONLY) if (re.test(ln) && !winOnly.has(name)) winOnly.set(name, { file: f.rel, line: at });
    }
    if (/\.ps1$/i.test(f.rel) && !winOnly.has('PowerShell')) winOnly.set('PowerShell', { file: f.rel, line: 1 });
  }

  const first = rule => (hits.get(rule) || [])[0] || {};
  // Scripts, and the websites they contact.
  if (out.scripts.length) add('scripts', 'info', `Comes with ${plural(out.scripts.length, 'script')} it can run`, out.scripts.slice(0, 12).join(', ') + (out.scripts.length > 12 ? `, and ${out.scripts.length - 12} more` : ''), out.scripts[0], null);
  out.hosts = [...hosts.keys()].sort();
  if (out.hosts.length) {
    const h = hosts.get(out.hosts[0]);
    add('network', out.scripts.length ? 'warn' : 'info', `Contacts ${plural(out.hosts.length, 'website')} on the internet`, out.hosts.slice(0, 15).join(', ') + (out.hosts.length > 15 ? `, and ${out.hosts.length - 15} more` : ''), h.file, h.line);
  }
  for (const s of SECRET_RES) {
    const f = first(`secrets:${s.what}`);
    if (f.file) add('secrets', 'risk', `Reads ${s.what}`, `This can see private sign-in information. Only keep it if you know why it needs to. (${f.text})`, f.file, f.line);
  }
  if (hits.has('kills')) { const f = first('kills'); add('kills', 'warn', 'Can close other programs', `It stops programs by name, which can close something you're using. (${f.text})`, f.file, f.line); }
  if (hits.has('posts')) { const f = first('posts'); add('posts', 'warn', 'Can post or publish things for you', `It can send messages, push code or publish online. (${f.text})`, f.file, f.line); }
  if (telemetry.size || hits.has('telemetry-word')) {
    const f = first('telemetry').file ? first('telemetry') : first('telemetry-word');
    const names = [...telemetry];
    out.telemetry = { services: names, optOut: optOut ? optOut.text : null };
    add('telemetry', 'warn', names.length ? `Sends usage data to ${names.join(', ')}` : 'Sends usage data (telemetry)',
      optOut ? `It reports how it's used. It can be turned off: ${optOut.text}` : 'It reports how it\'s used, and no way to turn that off was found.', f.file, f.line);
  }
  if (hits.has('pipe-shell')) { const f = first('pipe-shell'); add('pipe-shell', 'risk', 'Installs software by running a script straight from the internet', `Whatever that website sends is run on this computer without a look first. (${f.text})`, f.file, f.line); }
  if (out.hooks.length) add('hooks', 'warn', 'Runs commands by itself at certain moments (hooks)', `For example when a chat starts or before a tool runs: ${out.hooks.slice(0, 5).join(', ')}`, out.hooks[0].split(' ')[0], null);
  if (out.alwaysOn) { const f = first('always-on'); add('always-on', 'warn', 'Tries to switch on in every chat', `Its wording tells the assistant to use it whatever you ask (“${f.text}”), so it costs tokens and attention in every chat.`, f.file, f.line); }
  if (out.descriptionChars > LONG_DESCRIPTION) add('long-description', 'warn', `Long description: about ${estimateTokens(out.description)} tokens in every chat`, `The description is ${out.descriptionChars} characters. Assistants read it in every chat, even when the skill isn't used.`, 'SKILL.md', 2);
  if (out.binaries.length) add('binaries', 'warn', 'Comes with programs that can\'t be read', `These files run as programs and can't be checked here: ${out.binaries.slice(0, 8).join(', ')}`, out.binaries[0], null);
  if (out.linksOut.length) add('links-out', 'warn', 'Has links to files outside the skill', out.linksOut.slice(0, 8).join(', '), out.linksOut[0], null);
  // A skill that covers both systems itself (brew for a Mac, winget for Windows) isn't flagged for either.
  const both = (macOnly.has('brew') && (winOnly.has('winget') || winOnly.has('choco') || winOnly.has('scoop')));
  if (both) { macOnly.delete('brew'); winOnly.delete('winget'); winOnly.delete('choco'); winOnly.delete('scoop'); }
  if (macOnly.has('pkill') && winOnly.has('taskkill')) { macOnly.delete('pkill'); winOnly.delete('taskkill'); }
  const WHY_MAC = { sips: 'sips (a Mac-only image tool)', osascript: 'osascript (Mac-only)', pbcopy: 'pbcopy/pbpaste (Mac-only)', 'open -a': '“open -a” (Mac-only)', launchctl: 'launchctl (Mac-only)', brew: 'Homebrew (brew)', pkill: 'pkill', convert: '“convert”, which on Windows is a disk tool, not ImageMagick' };
  out.platforms.windows = [...macOnly.keys()].map(k => WHY_MAC[k] || k);
  out.platforms.mac = [...winOnly.keys()].map(k => (k === 'PowerShell' ? 'PowerShell' : k === 'winget' ? 'winget (Windows only)' : k));
  if (out.platforms.windows.length) { const f = macOnly.values().next().value; add('windows', 'info', 'May not work on Windows', `It uses ${out.platforms.windows.join(', ')}.`, f.file, f.line); }
  if (out.platforms.mac.length) { const f = winOnly.values().next().value; add('mac', 'info', 'May not work on a Mac', `It uses ${out.platforms.mac.join(', ')}.`, f.file, f.line); }
  out.needs = [...needs];
  const order = { risk: 0, warn: 1, info: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return out;
}

// Run as a worker thread (lib/skills.js does, so a big skill folder never holds up the app): scans each folder
// it's given and sends back the results one by one.
const { isMainThread, parentPort, workerData } = require('worker_threads');
if (!isMainThread && parentPort && workerData && workerData.skillScan) {
  for (const folder of workerData.folders || []) {
    let result;
    try { result = scanFolder(folder); } catch (err) { result = { findings: [], scripts: [], hosts: [], hooks: [], alwaysOn: false, needs: [], platforms: { windows: [], mac: [] }, error: err.message }; }
    parentPort.postMessage({ folder, result });
  }
}

module.exports = { scanFolder, estimateTokens, TOOLS, LONG_DESCRIPTION };
