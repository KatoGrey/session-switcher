'use strict';
/* Docked side-by-side interactive PTY Terminal pane (ui/terminal.css, lib/terminal.js, lib/ws.js).
   Renders real xterm.js tabs inside #cSplit beside any chat, synced to the active Session Switcher theme,
   with live OSC tab titles, font zoom slider, bracketed multi-line paste, and Send-to-chat output capture.
   Strictly PC-only (hidden when window.REMOTE is true). */

const TermUI = (() => {
  const MIN_FONT = 11, MAX_FONT = 20, DEFAULT_FONT = 13;
  const st = {
    open: false,
    wide: false,
    pane: null,        // DOM element .c-term mounted in #cSplit
    tabs: [],          // { id, cwd, title, shell, alive, exitCode, pty, slot, term, fit, ws, bufferText }
    activeId: null,
    fontSize: Math.max(MIN_FONT, Math.min(MAX_FONT, Number(store('term-font-size')) || DEFAULT_FONT)),
    ro: null,
    fitTimer: 0,
  };

  const available = () => !window.REMOTE && !window.Android && !SOLO && typeof Split === 'object' && Split.canTerm && Split.canTerm();
  const currentCwd = () => {
    if (window.ChatUI && ChatUI.isOpen && ChatUI.isOpen() && typeof C === 'object' && C.info && C.info.cwd) return C.info.cwd;
    if (S && S.view === 'folder' && S.folder) return S.folder;
    const p = (S && S.projects || []).find(x => x.exists !== false);
    return p ? p.cwd : '';
  };

  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }

  function resolveColor(varName, fallback) {
    // Convert rgb(...) / hex / CSS vars into a concrete rgb/hex string xterm.js accepts.
    const probe = document.createElement('span');
    probe.style.cssText = `position:fixed;visibility:hidden;color:var(${varName}, ${fallback})`;
    document.body.appendChild(probe);
    const out = getComputedStyle(probe).color || fallback;
    probe.remove();
    return out;
  }

  function xtermTheme() {
    const light = document.documentElement.dataset.mode === 'light';
    const bg = resolveColor(light ? '--vellum' : '--abyss-2', light ? '#f7f5f0' : '#0f0e13');
    const fg = resolveColor('--parch', light ? '#1f1c18' : '#ede6d9');
    const muted = resolveColor('--ash', light ? '#6d655b' : '#9c9488');
    const accent = resolveColor('--focus', light ? '#8a6d2b' : '#d9bf74');
    return light ? {
      background: bg,
      foreground: fg,
      cursor: fg,
      cursorAccent: bg,
      selectionBackground: 'rgba(138, 109, 43, 0.22)',
      black: '#26231f',
      red: '#b9382c',
      green: '#2a7a4b',
      yellow: '#9a6b13',
      blue: '#2f62b5',
      magenta: '#8446a8',
      cyan: '#1f787d',
      white: '#d9d3c7',
      brightBlack: muted,
      brightRed: '#d2483b',
      brightGreen: '#34945c',
      brightYellow: '#b57e18',
      brightBlue: '#3e78d6',
      brightMagenta: '#9c58c4',
      brightCyan: '#289096',
      brightWhite: '#1f1c18',
    } : {
      background: bg,
      foreground: fg,
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: 'rgba(217, 191, 116, 0.24)',
      black: '#1c1921',
      red: '#e06c60',
      green: '#79c28a',
      yellow: '#e3c474',
      blue: '#7aa7f7',
      magenta: '#c79aeb',
      cyan: '#6dc4c9',
      white: '#ddd6c8',
      brightBlack: muted,
      brightRed: '#ee867b',
      brightGreen: '#94d6a3',
      brightYellow: '#f0d68e',
      brightBlue: '#9bc0ff',
      brightMagenta: '#d9b5f5',
      brightCyan: '#8ad8dd',
      brightWhite: '#faf6ee',
    };
  }

  function applyThemeAll() {
    const th = xtermTheme();
    const fontFamily = cssVar('--f-mono', 'ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace');
    for (const tab of st.tabs) {
      if (!tab.term) continue;
      tab.term.options.theme = th;
      tab.term.options.fontFamily = fontFamily;
      tab.term.options.fontSize = st.fontSize;
    }
    fitSoon();
  }

  function syncHeaderBtn() {
    const btn = $('cTermBtn');
    if (!btn) return;
    if (window.REMOTE) { btn.hidden = true; return; }
    btn.hidden = false;
    btn.setAttribute('aria-pressed', String(st.open));
    btn.classList.toggle('has-live', st.tabs.some(t => t.alive));
  }

  function ensurePane() {
    if (st.pane) return st.pane;
    const el = document.createElement('section');
    el.className = 'c-term';
    el.id = 'cTermPane';
    el.setAttribute('aria-label', 'Terminal');
    el.innerHTML = `
      <header class="ct-head">
        <div class="ct-tabs" id="ctTabs" role="tablist" aria-label="Terminal tabs"></div>
        <button type="button" class="ct-add" data-ct="new" title="New terminal tab" aria-label="New terminal tab">+</button>
        <div class="ct-acts">
          <button type="button" class="btn quiet sm" data-ct="send" title="Put selected text (or recent output) into the chat message box">Send to chat</button>
          <button type="button" class="icon" data-ct="clear" title="Clear screen" aria-label="Clear terminal"><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 4.5h10M5.5 4.5V3h5v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          <button type="button" class="icon" data-ct="wide" title="Expand or restore terminal width" aria-label="Expand terminal width" aria-pressed="false"><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 3H3v3M10 3h3v3M6 13H3v-3M10 13h3v-3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          <button type="button" class="icon" data-ct="close" title="Hide terminal (running tabs stay alive)" aria-label="Hide terminal">✕</button>
        </div>
      </header>
      <div class="ct-body" id="ctBody">
        <div class="ct-host" id="ctHost"></div>
        <div class="ct-foot">
          <span class="ct-cwd" id="ctCwd" title=""></span>
          <div class="ct-zoom" title="Terminal text size (double-click slider to reset)">
            <button type="button" data-ct="zoom-out" aria-label="Smaller terminal text">−</button>
            <input type="range" id="ctZoom" min="${MIN_FONT}" max="${MAX_FONT}" step="1" value="${st.fontSize}" aria-label="Terminal text size">
            <button type="button" data-ct="zoom-in" aria-label="Larger terminal text">+</button>
          </div>
        </div>
      </div>
    `;
    el.addEventListener('click', wrap(async e => {
      const xBtn = e.target.closest('[data-ct-kill]');
      if (xBtn) { e.stopPropagation(); return closeTab(xBtn.dataset.ctKill); }
      const tabBtn = e.target.closest('[data-ct-tab]');
      if (tabBtn) return selectTab(tabBtn.dataset.ctTab);
      const act = e.target.closest('[data-ct]');
      if (!act) return undefined;
      const what = act.dataset.ct;
      if (what === 'new') return createTab({ cwd: currentCwd() });
      if (what === 'close') return close();
      if (what === 'clear') { const t = activeTab(); if (t && t.term) t.term.clear(); return undefined; }
      if (what === 'send') return sendOutputToChat();
      if (what === 'wide') return toggleWide();
      if (what === 'zoom-out') return setFontSize(st.fontSize - 1);
      if (what === 'zoom-in') return setFontSize(st.fontSize + 1);
      return undefined;
    }));
    const slider = el.querySelector('#ctZoom');
    slider.addEventListener('input', () => setFontSize(Number(slider.value)));
    slider.addEventListener('dblclick', () => setFontSize(DEFAULT_FONT));

    if (typeof ResizeObserver === 'function') {
      st.ro = new ResizeObserver(() => fitSoon());
      st.ro.observe(el.querySelector('#ctBody'));
    }
    st.pane = el;
    return el;
  }

  function setFontSize(n) {
    const next = Math.max(MIN_FONT, Math.min(MAX_FONT, Math.round(Number(n) || DEFAULT_FONT)));
    st.fontSize = next;
    store('term-font-size', String(next));
    const slider = st.pane && st.pane.querySelector('#ctZoom');
    if (slider) slider.value = String(next);
    for (const tab of st.tabs) {
      if (tab.term) tab.term.options.fontSize = next;
    }
    fitSoon();
  }

  function toggleWide() {
    st.wide = !st.wide;
    if (typeof splitRatio === 'function') splitRatio(st.wide ? 0.34 : 0.5);
    const b = st.pane && st.pane.querySelector('[data-ct="wide"]');
    if (b) b.setAttribute('aria-pressed', String(st.wide));
    fitSoon();
  }

  function renderTabs() {
    if (!st.pane) return;
    const bar = st.pane.querySelector('#ctTabs');
    const cwdEl = st.pane.querySelector('#ctCwd');
    if (bar) {
      bar.innerHTML = st.tabs.map(t => {
        const label = t.title ? `Terminal • ${t.title}` : `Terminal • ${t.shell || 'Shell'}`;
        return `<div class="ct-tab${t.alive ? '' : ' exited'}" role="tab" tabindex="0" data-ct-tab="${esc(t.id)}" aria-selected="${t.id === st.activeId}" title="${esc(label)}${t.cwd ? ` (${t.cwd})` : ''}">
          <span class="ct-tab-ico" aria-hidden="true">&gt;_</span>
          <span class="ct-tab-dot" aria-hidden="true"></span>
          <span class="ct-tab-lbl">${esc(label)}</span>
          <button type="button" class="ct-tab-x" data-ct-kill="${esc(t.id)}" aria-label="Close ${esc(label)}" title="Close tab">✕</button>
        </div>`;
      }).join('');
    }
    const cur = activeTab();
    if (cwdEl) {
      const short = cur && cur.cwd ? cur.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : '';
      cwdEl.textContent = short || '';
      cwdEl.title = (cur && cur.cwd) || '';
      cwdEl.hidden = !short;
    }
    for (const t of st.tabs) {
      if (t.slot) t.slot.classList.toggle('active', t.id === st.activeId);
    }
    syncHeaderBtn();
  }

  function activeTab() {
    return st.tabs.find(t => t.id === st.activeId) || st.tabs[0] || null;
  }

  function selectTab(id, focus = true) {
    const t = st.tabs.find(x => x.id === id);
    if (!t) return;
    st.activeId = t.id;
    renderTabs();
    fitSoon();
    if (focus && t.term) requestAnimationFrame(() => { try { t.term.focus(); } catch { /* ignore */ } });
  }

  function fitActive() {
    if (!st.open) return;
    const t = activeTab();
    if (!t || !t.fit || !t.term || !t.slot || !t.slot.offsetWidth || !t.slot.offsetHeight) return;
    try {
      t.fit.fit();
      const cols = t.term.cols, rows = t.term.rows;
      if (cols > 0 && rows > 0 && (cols !== t.cols || rows !== t.rows)) {
        t.cols = cols;
        t.rows = rows;
        if (t.ws && t.ws.readyState === WebSocket.OPEN) {
          t.ws.send(JSON.stringify({ type: 'resize', cols, rows }));
        }
      }
    } catch { /* hidden */ }
  }

  function fitSoon() {
    clearTimeout(st.fitTimer);
    st.fitTimer = setTimeout(fitActive, 40);
  }

  function mountXterm(tab) {
    const host = ensurePane().querySelector('#ctHost');
    const slot = document.createElement('div');
    slot.className = 'ct-slot';
    host.appendChild(slot);
    tab.slot = slot;

    if (typeof window.Terminal === 'function') {
      const term = new window.Terminal({
        cursorBlink: true,
        fontSize: st.fontSize,
        fontFamily: cssVar('--f-mono', 'ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace'),
        lineHeight: 1.24,
        scrollback: 5000,
        convertEol: false,
        theme: xtermTheme(),
      });
      const FitCtor = window.FitAddon && window.FitAddon.FitAddon;
      const fit = FitCtor ? new FitCtor() : null;
      if (fit) term.loadAddon(fit);
      const LinkCtor = window.WebLinksAddon && window.WebLinksAddon.WebLinksAddon;
      if (LinkCtor) {
        term.loadAddon(new LinkCtor((_ev, uri) => {
          if (/^https?:\/\//i.test(uri)) window.open(uri, '_blank', 'noopener');
        }));
      }
      term.open(slot);
      // Let Ctrl+` / Ctrl+J / Ctrl+K pass through to Session Switcher's global shortcuts.
      term.attachCustomKeyEventHandler(ev => {
        if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key.toLowerCase() === 'k' || ev.key.toLowerCase() === 'j' || (ev.code === 'Backquote' && S.platform !== 'darwin'))) {
          return false;
        }
        return true;
      });
      term.onData(data => {
        if (tab.ws && tab.ws.readyState === WebSocket.OPEN) {
          tab.ws.send(JSON.stringify({ type: 'input', data }));
        } else if (tab.alive) {
          api('/api/terminal/write', { id: tab.id, data }).catch(() => {});
        }
      });
      tab.term = term;
      tab.fit = fit;
    } else {
      // Minimal fallback if xterm script is absent.
      slot.innerHTML = '<pre class="ct-fallback" style="margin:0;height:100%;overflow:auto;font:12.5px/1.4 var(--f-mono);white-space:pre-wrap"></pre>';
      tab.fallbackPre = slot.querySelector('pre');
    }
  }

  function writeDisplay(tab, text) {
    if (!text) return;
    tab.bufferText = (tab.bufferText + text).slice(-60000);
    if (tab.term) tab.term.write(text);
    else if (tab.fallbackPre) {
      tab.fallbackPre.textContent += text;
      tab.fallbackPre.scrollTop = tab.fallbackPre.scrollHeight;
    }
  }

  function connectSocket(tab) {
    if (tab.ws) { try { tab.ws.close(); } catch { /* ignore */ } tab.ws = null; }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws/terminal?id=${encodeURIComponent(tab.id)}&token=${encodeURIComponent(window.TOKEN || '')}`;
    try {
      const ws = new WebSocket(url);
      tab.ws = ws;
      ws.onmessage = ev => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'init') {
          tab.alive = m.alive !== false;
          tab.exitCode = m.exitCode ?? null;
          if (m.title) tab.title = m.title;
          if (m.scrollback) writeDisplay(tab, m.scrollback);
          renderTabs();
          fitSoon();
        } else if (m.type === 'data') {
          writeDisplay(tab, m.data);
        } else if (m.type === 'title' && m.title) {
          tab.title = m.title;
          renderTabs();
        } else if (m.type === 'exit') {
          tab.alive = false;
          tab.exitCode = m.code ?? 0;
          writeDisplay(tab, `\r\n\x1b[90m[Process exited with code ${tab.exitCode}]\x1b[0m\r\n`);
          renderTabs();
        }
      };
      ws.onclose = () => { if (tab.ws === ws) tab.ws = null; };
    } catch { /* mocked browser without WS */ }
  }

  async function createTab({ cwd = '', cmd = '', title = '' } = {}) {
    const dir = cwd || currentCwd();
    const r = await api('/api/terminal/create', { cwd: dir, cols: 96, rows: 28, title, cmd });
    const s = r.session;
    const tab = {
      id: s.id,
      cwd: s.cwd,
      title: s.title || s.shell || 'Shell',
      shell: s.shell || 'Shell',
      alive: s.alive !== false,
      exitCode: s.exitCode ?? null,
      pty: !!s.pty,
      cols: s.cols || 96,
      rows: s.rows || 28,
      slot: null,
      term: null,
      fit: null,
      ws: null,
      bufferText: '',
    };
    st.tabs.push(tab);
    mountXterm(tab);
    connectSocket(tab);
    selectTab(tab.id, true);
    return tab;
  }

  async function closeTab(id) {
    const idx = st.tabs.findIndex(t => t.id === id);
    if (idx < 0) return;
    const [tab] = st.tabs.splice(idx, 1);
    if (tab.ws) { try { tab.ws.close(); } catch { /* ignore */ } tab.ws = null; }
    if (tab.term) { try { tab.term.dispose(); } catch { /* ignore */ } }
    if (tab.slot) tab.slot.remove();
    api('/api/terminal/kill', { id: tab.id }).catch(() => {});
    if (st.activeId === tab.id) {
      const next = st.tabs[Math.min(idx, st.tabs.length - 1)] || null;
      st.activeId = next ? next.id : null;
    }
    if (!st.tabs.length) close();
    else renderTabs();
    fitSoon();
  }

  function showPane() {
    if (!available()) {
      toast(window.REMOTE ? 'The terminal only runs on the PC itself.' : 'Widen the window (at least 860 px) to dock the terminal beside this chat.', 4000);
      return false;
    }
    if (!ChatUI.isOpen()) {
      toast('Open a chat first to dock the terminal beside it.', 3000);
      return false;
    }
    const el = ensurePane();
    st.open = true;
    if (typeof openTerminalPane === 'function') openTerminalPane(el);
    renderTabs();
    fitSoon();
    return true;
  }

  async function open({ cwd = '', cmd = '', title = '', newTab = false, focus = true } = {}) {
    if (!showPane()) return null;
    const dir = cwd || currentCwd();
    // Reuse an existing alive tab in the same folder when not asking for a new tab.
    const sameCwd = t => t.alive && (!dir || String(t.cwd || '').toLowerCase() === String(dir).toLowerCase());
    let tab = !newTab ? (st.tabs.find(t => t.id === st.activeId && sameCwd(t)) || st.tabs.find(sameCwd)) : null;
    if (!tab) {
      tab = await createTab({ cwd: dir, cmd, title });
      return tab;
    }
    selectTab(tab.id, focus);
    if (cmd) {
      const clean = String(cmd).replace(/\r?\n+$/, '');
      sendRawInput(tab, `${clean}\r`);
    }
    return tab;
  }

  function sendRawInput(tab, data) {
    if (!tab || !tab.alive) return;
    if (tab.ws && tab.ws.readyState === WebSocket.OPEN) {
      tab.ws.send(JSON.stringify({ type: 'input', data }));
    } else {
      api('/api/terminal/write', { id: tab.id, data }).catch(() => {});
    }
  }

  async function paste(text, { execute = false, cwd = '', title = '', newTab = false } = {}) {
    const raw = String(text || '');
    if (!raw.trim()) return null;
    const tab = await open({ cwd, title, newTab, focus: true });
    if (!tab) return null;
    const multi = raw.includes('\n');
    const payload = multi ? `\x1b[200~${raw}\x1b[201~` : raw;
    sendRawInput(tab, execute ? `${payload}\r` : payload);
    return tab;
  }

  async function run(cmd, { cwd = '', newTab = false, confirmed = false, title = '' } = {}) {
    const text = String(cmd || '').trim();
    if (!text) return null;
    if (!confirmed && window.TermSafety && window.TermSafety.check) {
      const risk = window.TermSafety.check(text);
      if (risk.dangerous) {
        const ok = await window.appConfirm(
          `${risk.reason}\n\nCommand:\n${text}\n\nRun this in the terminal?`,
          { ok: 'Run anyway', cancel: 'Cancel', danger: true }
        );
        if (!ok) return null;
      }
    }
    return open({ cwd, cmd: text, title, newTab, focus: true });
  }

  function close() {
    if (!st.open) return;
    st.open = false;
    if (typeof closeTerminalPane === 'function') closeTerminalPane();
    syncHeaderBtn();
  }

  function onPaneClosed() {
    st.open = false;
    syncHeaderBtn();
  }

  async function toggle() {
    if (st.open) { close(); return; }
    await open({});
  }

  function sendOutputToChat() {
    const tab = activeTab();
    if (!tab) return;
    let text = '';
    if (tab.term && tab.term.hasSelection && tab.term.hasSelection()) {
      text = tab.term.getSelection();
    } else if (tab.term && tab.term.buffer && tab.term.buffer.active) {
      const b = tab.term.buffer.active;
      const start = Math.max(0, b.length - 45);
      const lines = [];
      for (let i = start; i < b.length; i++) {
        const line = b.getLine(i);
        if (line) lines.push(line.translateToString(true));
      }
      text = lines.join('\n').trim();
    } else {
      // eslint-disable-next-line no-control-regex
      text = tab.bufferText.replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g, '').trim().split(/\r?\n/).slice(-45).join('\n');
    }
    if (!text) { toast('Nothing in the terminal to send yet.', 2500); return; }
    if (typeof placeText === 'function') {
      placeText(`Terminal output:\n\n\`\`\`\n${text}\n\`\`\`\n\n`, false);
      toast('Added terminal output to your message.', 2200);
    }
  }

  document.addEventListener('lookchange', applyThemeAll);
  document.addEventListener('designchange', applyThemeAll);
  if (window.REMOTE) document.body.classList.add('remote-device');

  const apiObj = {
    available,
    isOpen: () => st.open,
    open,
    close,
    toggle,
    createTab,
    closeTab,
    selectTab,
    paste,
    run,
    fitSoon,
    setFontSize,
    onPaneClosed,
    tabs: () => st.tabs.map(t => ({ id: t.id, cwd: t.cwd, title: t.title, alive: t.alive })),
    activeTab,
  };
  window.TermUI = apiObj;
  return apiObj;
})();
