'use strict';
// What makes it a desktop app beyond a window: right-click menus and keys that a browser has, the
// tray and taskbar saying what's waiting, keeping the PC awake while chats work, taskbar shortcuts
// and a key to bring it up from anywhere.
const { app, Menu, MenuItem, clipboard, shell, nativeImage, powerSaveBlocker, globalShortcut } = require('electron');

const IS_MAC = process.platform === 'darwin';
// Companion's keys: left hand, thumb on Alt. On a Mac Option+Q types a letter, so Control there.
const AIDE_KEY = IS_MAC ? 'Control+Q' : 'Alt+Q', AIDE_LOOK = IS_MAC ? 'Control+Shift+Q' : 'Alt+Shift+Q';
const VOICE_PTT = IS_MAC ? 'Control+`' : 'Alt+`', VOICE_TOGGLE = IS_MAC ? 'Control+Shift+`' : 'Alt+Shift+`';
const DEFAULTS = { keepAwake: true, hotkey: 'CommandOrControl+Shift+Space', hotkeyOn: true, aideOn: false, aideKey: AIDE_KEY, aideLookKey: AIDE_LOOK, voiceOn: false, voicePttKey: VOICE_PTT, voiceToggleKey: VOICE_TOGGLE, voiceHudOn: true };
const KEY_OK = /^[\w+`;',.\/\[\]\\=-]{2,40}$/;

// Right-click: spelling suggestions, cut/copy/paste in a text box, copy for a selection, a link or a
// picture. (The app's own right-click menus, on chats and the like, still win where they're shown.)
function contextMenu(wc) {
  wc.on('context-menu', (_e, p) => {
    const m = new Menu();
    const add = o => m.append(new MenuItem(o));
    if (p.misspelledWord) {
      for (const s of p.dictionarySuggestions.slice(0, 5)) add({ label: s, click: () => wc.replaceMisspelling(s) });
      if (!p.dictionarySuggestions.length) add({ label: 'No suggestions', enabled: false });
      add({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      add({ type: 'separator' });
    }
    if (p.linkURL && !p.isEditable) {
      if (/^(https?|mailto):|^slack:\/\/(channel|open)\?/i.test(p.linkURL)) {
        add({ label: 'Open link', click: () => Promise.resolve(shell.openExternal(p.linkURL)).catch(() => {}) });
      }
      add({ label: 'Copy link', click: () => Promise.resolve(clipboard.writeText(p.linkURL)).catch(() => {}) });
      add({ type: 'separator' });
    }
    if (p.mediaType === 'image' && p.srcURL) {
      add({ label: 'Copy picture', click: () => wc.copyImageAt(p.x, p.y) });
      add({ label: 'Save picture as…', click: () => wc.downloadURL(p.srcURL) });
      add({ type: 'separator' });
    }
    if (p.isEditable) {
      add({ role: 'undo', enabled: p.editFlags.canUndo }); add({ role: 'redo', enabled: p.editFlags.canRedo }); add({ type: 'separator' });
      add({ role: 'cut', enabled: p.editFlags.canCut }); add({ role: 'copy', enabled: p.editFlags.canCopy }); add({ role: 'paste', enabled: p.editFlags.canPaste });
      add({ role: 'selectAll' });
    } else if (p.selectionText && p.selectionText.trim()) add({ role: 'copy' });
    while (m.items.length && m.items[m.items.length - 1].type === 'separator') m.items.pop();
    if (m.items.length) m.popup();
  });
}

// Keys a browser has: reload, developer tools, zoom.
function keys(wc) {
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const mod = IS_MAC ? i.meta : i.control;
    const k = i.key.toLowerCase();
    if (i.key === 'F5' || (mod && !i.shift && k === 'r')) { e.preventDefault(); wc.reload(); }
    else if (i.key === 'F12' || (mod && i.shift && k === 'i')) { e.preventDefault(); wc.toggleDevTools(); }
    else if (mod && !i.alt && (k === '=' || k === '+')) { e.preventDefault(); wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4)); }
    else if (mod && !i.alt && k === '-') { e.preventDefault(); wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3)); }
    else if (mod && !i.alt && k === '0') { e.preventDefault(); wc.setZoomLevel(0); }
  });
}

function createDesk({ show, send, tray, window, settings, saveSettings, onAide = () => {}, onVoicePtt = () => {}, onVoiceToggle = () => {}, log = () => {} }) {
  const st = { needs: 0, working: 0, list: [], badge: null };
  let awake = null, toldAwake = false, keysNow = {}, keyRetry = null;
  const opt = () => ({ ...DEFAULTS, ...(settings() || {}) });

  // While a chat works, the PC doesn't go to sleep (the screen still may).
  function keepAwake() {
    const want = opt().keepAwake && st.working > 0;
    if (want && awake === null) {
      awake = powerSaveBlocker.start('prevent-app-suspension');
      if (!toldAwake) { toldAwake = true; log('Keeping the PC awake while chats work.'); } // once: it comes and goes with every reply
    }
    if (!want && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  }
  // What's waiting, from the page.
  function status(s) {
    const was = st.needs;
    Object.assign(st, { needs: Math.max(0, Number(s.needs) || 0), working: Math.max(0, Number(s.working) || 0), list: Array.isArray(s.list) ? s.list.slice(0, 8) : [], badge: s.badge || null });
    const t = tray();
    if (t) t.setToolTip(['Session Switcher', st.needs ? `${st.needs} need${st.needs === 1 ? 's' : ''} you` : '', st.working ? `${st.working} working` : ''].filter(Boolean).join(' · '));
    const w = window();
    if (IS_MAC) app.dock.setBadge(st.needs ? String(st.needs) : '');
    else if (w) w.setOverlayIcon(st.needs && st.badge ? nativeImage.createFromDataURL(st.badge) : null, st.needs ? `${st.needs} need you` : '');
    // Something new needs you while you're elsewhere: the taskbar button (or the Dock) asks for attention.
    if (st.needs > was && w && !w.isFocused()) { if (IS_MAC) app.dock.bounce('informational'); else w.flashFrame(true); }
    if (!st.needs && w && !IS_MAC) w.flashFrame(false);
    keepAwake();
    if (t) t.setContextMenu(trayMenu());
  }
  let trayMenu = () => Menu.buildFromTemplate([]);
  function setTrayMenu(f) { trayMenu = f; }
  const waitingItems = () => (st.list.length
    ? [{ label: `${st.needs} need${st.needs === 1 ? 's' : ''} you`, enabled: false }, ...st.list.map(x => ({ label: `   ${String(x.t || 'A chat').slice(0, 48)}`, click: () => { show(); send('desktop:open', x.k); } })), { type: 'separator' }]
    : []);

  // Right-click the taskbar button (Windows): straight to a new chat, search or a queued task.
  function jumpList() {
    if (IS_MAC || !app.isPackaged) return;
    const task = (title, what, description) => ({ program: process.execPath, arguments: `--do=${what}`, iconPath: process.execPath, iconIndex: 0, title, description });
    try {
      app.setUserTasks([
        task('New chat', 'new-chat', 'Start a chat in one of your projects'),
        task('Search every chat', 'search', 'Find any chat, setting or action'),
        task('Queue a task', 'task', 'Line work up for later'),
      ]);
    } catch (err) { log(`Couldn’t set the taskbar shortcuts: ${err.message}`); }
  }
  // From anywhere: the key brings it up (or puts it away when it's in front).
  function hotkey() {
    globalShortcut.unregisterAll();
    const o = opt();
    const reg = (key, f) => {
      try {
        const ok = globalShortcut.register(key, f);
        if (!ok) log(`The key ${key} is taken by another program.`);
        return ok;
      } catch (err) { log(`Couldn’t set the key ${key}: ${err.message}`); return false; }
    };
    const out = { ok: true };
    if (o.hotkeyOn && o.hotkey) out.ok = reg(o.hotkey, () => { const w = window(); if (w && w.isVisible() && w.isFocused()) w.hide(); else show(); });
    else out.off = true;
    if (o.aideOn) {
      out.aideOk = !!o.aideKey && reg(o.aideKey, () => onAide(false));
      out.aideLookOk = !!o.aideLookKey && o.aideLookKey !== o.aideKey && reg(o.aideLookKey, () => onAide(true));
    }
    if (o.voiceOn) {
      out.voicePttOk = !o.voicePttKey ? true : reg(o.voicePttKey, () => onVoicePtt(o.voicePttKey));
      out.voiceToggleOk = !o.voiceToggleKey ? true : o.voiceToggleKey !== o.voicePttKey && reg(o.voiceToggleKey, () => onVoiceToggle());
    }
    keysNow = { aideOk: out.aideOk, aideLookOk: out.aideLookOk, voicePttOk: out.voicePttOk, voiceToggleOk: out.voiceToggleOk };
    // Another program has one: it may let go of it (a game closing), so it's tried again now and then.
    clearTimeout(keyRetry);
    const needRetry = (o.aideOn && (!out.aideOk || !out.aideLookOk)) || (o.voiceOn && (out.voicePttOk === false || out.voiceToggleOk === false));
    if (needRetry) { keyRetry = setTimeout(hotkey, 60000); if (keyRetry.unref) keyRetry.unref(); }
    return out;
  }
  function set(patch) {
    const next = { ...opt() };
    for (const k of ['keepAwake', 'hotkeyOn']) if (typeof patch[k] === 'boolean') next[k] = patch[k];
    if (patch.channel === 'beta' || patch.channel === 'stable') next.channel = patch.channel;
    if (typeof patch.hotkey === 'string' && /^[\w+]{3,60}$/.test(patch.hotkey)) next.hotkey = patch.hotkey;
    if (typeof patch.aideOn === 'boolean') next.aideOn = patch.aideOn;
    if (typeof patch.voiceOn === 'boolean') next.voiceOn = patch.voiceOn;
    if (typeof patch.voiceHudOn === 'boolean') next.voiceHudOn = patch.voiceHudOn;
    for (const k of ['aideKey', 'aideLookKey']) if (typeof patch[k] === 'string' && KEY_OK.test(patch[k])) next[k] = patch[k];
    for (const k of ['voicePttKey', 'voiceToggleKey']) if (typeof patch[k] === 'string' && (patch[k] === '' || KEY_OK.test(patch[k]))) next[k] = patch[k];
    saveSettings(next);
    keepAwake();
    const hk = hotkey();
    return { ...next, hotkeyOk: hk.ok !== false, aideOk: hk.aideOk, aideLookOk: hk.aideLookOk, voicePttOk: hk.voicePttOk, voiceToggleOk: hk.voiceToggleOk };
  }
  function stop() { clearTimeout(keyRetry); if (awake !== null) powerSaveBlocker.stop(awake); globalShortcut.unregisterAll(); }
  return { status, setTrayMenu, waitingItems, jumpList, hotkey, set, opt, stop, state: st, keys: () => keysNow, aideNow: () => onAide(false) };
}

module.exports = { contextMenu, keys, createDesk, DEFAULTS };
