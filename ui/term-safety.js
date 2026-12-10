'use strict';
/* Command classification and cross-platform destructive command guard for inline Run (▷),
   Paste-to-terminal (>_), and composer ! shell execution. Dual-mode: runs in Node tests and browser. */

const TermSafety = (() => {
  const SHELL_LANGS = new Set([
    'sh', 'bash', 'zsh', 'shell', 'console', 'terminal', 'fish',
    'ps1', 'powershell', 'pwsh', 'cmd', 'bat', 'dos',
  ]);
  const PLAIN_LANGS = new Set(['', 'text', 'txt', 'plain', 'code']);

  const CLI_START_RE = /^(?:(?:claude|codex|agy|gemini|cursor|git|gh|npm|npx|pnpm|yarn|bun|node|deno|python|python3|py|pip|pip3|pytest|uv|poetry|cargo|rustc|go|docker|docker-compose|kubectl|make|cmake|gradle|mvn|dotnet|swift|xcodebuild|brew|winget|choco|curl|wget|ssh|scp|rsync|rg|grep|find|ls|dir|cd|pwd|cat|head|tail|echo|env|export|set|pwsh|powershell|cmd|bash|zsh|sh)(?:\s|$)|\.[\\/]\S)/i;

  function stripPrompt(line) {
    return String(line || '').replace(/^\s*(?:PS(?:\s+[^>\n]+)?>\s+|\$\s+|%\s+|>\s+)/, '').trim();
  }

  function extractCommand(raw) {
    const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
    const out = lines.map(l => (l.trim() ? stripPrompt(l) : '')).join('\n').trim();
    return out;
  }

  function isRunnableBlock(code, lang = '') {
    const text = String(code || '').trim();
    if (!text || text.length > 4000) return false;
    const l = String(lang || '').trim().toLowerCase();
    if (SHELL_LANGS.has(l)) return true;
    if (!PLAIN_LANGS.has(l)) return false;
    const nonEmpty = text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    if (!nonEmpty.length || nonEmpty.length > 6) return false;
    // All non-comment lines must look like CLI invocations (or continuations of one).
    const first = stripPrompt(nonEmpty[0]);
    if (!CLI_START_RE.test(first)) return false;
    if (nonEmpty.length === 1) return true;
    return nonEmpty.every(line => line.startsWith('#') || CLI_START_RE.test(stripPrompt(line)) || /^[ \t]/.test(line) || /\\$/.test(line));
  }

  function isCompactCommand(code, lang = '') {
    if (!isRunnableBlock(code, lang)) return false;
    const lines = String(code || '').replace(/\r\n/g, '\n').split('\n').map(x => x.trim()).filter(Boolean);
    return lines.length === 1 && lines[0].length <= 150;
  }

  function extractResumeId(code) {
    const cmd = extractCommand(code);
    const m = cmd.match(/^claude\s+(?:--resume|-r)\s+([0-9a-f-]{8,64})(?:\s|$)/i);
    return m ? m[1] : null;
  }

  // Danger rules checked against the whole command AND each chained sub-command segment.
  const RULES = [
    // Unix recursive / forced deletion
    { re: /\brm\b(?=[^\n;|&]*(?:\s-[a-zA-Z]*[rRfF][a-zA-Z]*|\s--recursive|\s--force))/i, reason: 'This command deletes files recursively or by force (rm).' },
    { re: /\b(?:shred|srm|wipefs)\b/i, reason: 'This command permanently destroys files or disks.' },

    // Windows PowerShell & cmd.exe destructive deletion
    { re: /\b(?:remove-item|ri|erase|del|rd|rmdir)\b(?=[^\n;|&]*(?:-(?:recurse|r|force|fo)\b|\/[sqf]\b))/i, reason: 'This command deletes files or folders recursively or by force.' },
    { re: /\bclear-content\b|\bformat-volume\b|\bclear-disk\b/i, reason: 'This command clears or formats files or volumes.' },

    // Encoded, obfuscated, or remote-piped code execution
    { re: /\b(?:powershell|pwsh)(?:\.exe)?\b[^\n;|&]*\s-(?:enc|encodedcommand|ec|e)\s+[A-Za-z0-9+/=]{8,}/i, reason: 'This runs an encoded PowerShell command whose contents are hidden.' },
    { re: /\b(?:invoke-expression|iex)\b/i, reason: 'This executes dynamic or remote code (Invoke-Expression / iex).' },
    { re: /\b(?:curl|wget|irm|iwr|invoke-webrequest|invoke-restmethod)\b[^\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|fish|dash|pwsh|powershell|iex|invoke-expression|node|python3?|perl|ruby)\b/i, reason: 'This downloads remote code and pipes it straight into a shell.' },
    { re: /\beval\s+["'`$]*\$\(\s*(?:curl|wget)\b/i, reason: 'This downloads and evaluates remote code.' },
    { re: /\bbase64\b[^\n]*-(?:d|-decode)\b[^\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|pwsh|powershell|iex)\b/i, reason: 'This decodes hidden text and runs it directly in a shell.' },

    // Repository / git destructive operations
    { re: /\bgit\s+reset\s+--hard\b/i, reason: 'This discards uncommitted changes (git reset --hard).' },
    { re: /\bgit\s+clean\b(?=[^\n;|&]*(?:\s-[a-zA-Z]*f|\s--force))/i, reason: 'This permanently deletes untracked files from the repository (git clean -f).' },
    { re: /\bgit\s+push\b(?=[^\n;|&]*(?:\s-f\b|\s--force(?:-with-lease)?\b))/i, reason: 'This force-pushes git history to a remote branch.' },
    { re: /\bgit\s+(?:checkout\s+--\s+\.|restore\s+(?:--staged\s+)?\.(?:\s|$))/i, reason: 'This discards all uncommitted working-tree changes.' },
    { re: /\bgit\s+branch\s+-D\b/, reason: 'This force-deletes a git branch even if unmerged (git branch -D).' },

    // Privilege escalation, disk/system/process destruction, SQL drops
    { re: /(?:^|[\s;|&(])(?:sudo|su|runas)\s+/i, reason: 'This command requests elevated administrator/root privileges.' },
    { re: /\bstart-process\b[^\n;|&]*-verb\s+runas\b/i, reason: 'This command requests elevated Windows administrator privileges.' },
    { re: /\b(?:dd\s+if=|mkfs(?:\.[a-z0-9]+)?\b|fdisk\b|diskpart\b|bcdedit\b|reg\s+delete\b)/i, reason: 'This command modifies low-level disks, boot config, or the registry.' },
    { re: /\bchmod\b[^\n;|&]*(?:-R\b|777\b)|\bchown\b[^\n;|&]*-R\b/i, reason: 'This command recursively changes file permissions or ownership.' },
    { re: /\b(?:shutdown|reboot|halt|poweroff|stop-computer|restart-computer)\b/i, reason: 'This command shuts down or restarts the computer.' },
    { re: /\b(?:kill\s+-9|killall|pkill\s+-9|taskkill\b[^\n;|&]*\/f\b|stop-process\b[^\n;|&]*-force\b)/i, reason: 'This command forcefully terminates running processes.' },
    { re: /\b(?:drop\s+(?:table|database|schema)|truncate\s+table)\b/i, reason: 'This command drops or wipes database tables.' },
  ];

  function check(rawCmd) {
    const command = extractCommand(rawCmd);
    if (!command) return { dangerous: false, reason: '', command: '' };

    // Inspect both the full string and individual chained segments (; && || | $(...) `...`).
    const segments = [command, ...command.split(/\s*(?:&&|\|\||;|\r?\n)\s*/).filter(Boolean)];
    for (const seg of segments) {
      for (const rule of RULES) {
        if (rule.re.test(seg)) {
          return { dangerous: true, reason: rule.reason, command };
        }
      }
    }

    // Multiple executable command lines always confirm before running automatically.
    const execLines = command.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    if (execLines.length > 1) {
      return { dangerous: true, reason: `This block contains ${execLines.length} commands that will run in sequence.`, command };
    }

    return { dangerous: false, reason: '', command };
  }

  const exported = {
    extractCommand,
    isRunnableBlock,
    isCompactCommand,
    extractResumeId,
    check,
  };
  if (typeof window === 'object') window.TermSafety = exported;
  return exported;
})();

if (typeof module === 'object' && module.exports) module.exports = TermSafety;
