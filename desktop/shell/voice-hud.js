'use strict';
// Lightweight floating transparent click-through Voice HUD overlay for background Push-to-Talk.
// Created lazily only while Voice is enabled and visible only during active voice interaction;
// never takes keyboard focus from games or other apps.
const { BrowserWindow, screen } = require('electron');

const IS_MAC = process.platform === 'darwin';
const WIDTH = 380;
const HEIGHT = 76;

const HUD_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}
body{display:flex;align-items:center;justify-content:center;padding:8px}
.pill{
  display:flex;align-items:center;gap:12px;width:100%;height:56px;padding:0 16px;border-radius:999px;
  background:rgba(16,14,20,0.92);
  border:1px solid rgba(255,255,255,0.14);
  box-shadow:0 12px 30px rgba(0,0,0,0.55),0 0 0 1px rgba(217,191,116,0.18) inset;
  color:#ede6d9;
  opacity:0;transform:translateY(8px) scale(0.97);
  transition:opacity .16s ease,transform .18s cubic-bezier(.22,1,.36,1),border-color .2s ease;
}
.pill.on{opacity:1;transform:translateY(0) scale(1)}
.pill[data-tint="claude"]{border-color:rgba(214,138,124,0.48)}
.pill[data-tint="codex"]{border-color:rgba(116,185,163,0.48)}
.pill[data-tint="gemini"]{border-color:rgba(138,176,245,0.48)}
.pill[data-tint="cursor"]{border-color:rgba(199,154,235,0.48)}
.dot{width:9px;height:9px;border-radius:50%;background:#d9bf74;flex:none;box-shadow:0 0 10px currentColor}
.pill[data-state="listening"] .dot{background:#e06c60;color:#e06c60}
.pill[data-state="transcribing"] .dot{background:#d9bf74;color:#d9bf74}
.pill[data-state="done"] .dot{background:#6db57d;color:#6db57d}
.bars{display:flex;align-items:center;gap:3px;height:24px;flex:none}
.bars i{display:block;width:3px;height:4px;border-radius:99px;background:currentColor;color:#d9bf74;transition:height 55ms linear}
.pill[data-tint="claude"] .bars i{color:#d68a7c}
.pill[data-tint="codex"] .bars i{color:#74b9a3}
.pill[data-tint="gemini"] .bars i{color:#8ab0f5}
.pill[data-tint="cursor"] .bars i{color:#c79aeb}
.txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.top{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{font-size:11px;color:#b2a89b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style></head><body>
<div class="pill" id="p" data-state="idle" data-tint="claude">
  <span class="dot"></span>
  <div class="bars" id="b"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
  <div class="txt"><div class="top" id="t">Listening…</div><div class="sub" id="s">Release key to act</div></div>
</div>
<script>
const p=document.getElementById('p'),t=document.getElementById('t'),s=document.getElementById('s'),bars=[...document.querySelectorAll('#b i')];
window.__setHud=function(st){
  if(!st||!st.visible){p.classList.remove('on');return;}
  p.dataset.state=st.state||'listening';
  p.dataset.tint=st.tint||'claude';
  t.textContent=st.title||'Listening…';
  s.textContent=st.sub||'';
  const lvl=Math.max(0,Math.min(1,Number(st.level)||0));
  const shape=[0.45,0.75,1,0.9,1,0.72,0.42];
  bars.forEach((el,i)=>{
    const h=st.state==='listening'?Math.max(4,Math.round(4+lvl*20*shape[i])):st.state==='transcribing'?8:5;
    el.style.height=h+'px';
  });
  p.classList.add('on');
};
</script></body></html>`;

function createVoiceHud({ log = () => {} } = {}) {
  let win = null;
  let ready = false;
  let pending = null;
  let hideTimer = null;

  function ensure() {
    if (win && !win.isDestroyed()) return win;
    ready = false;
    win = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      focusable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    if (IS_MAC) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    const me = win;
    win.webContents.on('did-finish-load', () => {
      if (win !== me) return;
      ready = true;
      if (pending) me.webContents.executeJavaScript(`window.__setHud(${pending})`).catch(() => {});
    });
    win.on('closed', () => { if (win === me) { win = null; ready = false; pending = null; } });
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HUD_HTML)}`).catch(err => log(`Voice HUD: ${err.message}`));
    return win;
  }

  function place() {
    if (!win || win.isDestroyed()) return;
    try {
      const pt = screen.getCursorScreenPoint();
      const d = screen.getDisplayNearestPoint(pt);
      const a = d.workArea;
      const x = Math.round(a.x + (a.width - WIDTH) / 2);
      const y = Math.round(a.y + a.height - HEIGHT - 28);
      win.setBounds({ x, y, width: WIDTH, height: HEIGHT });
    } catch { /* ignore */ }
  }

  function update(st) {
    clearTimeout(hideTimer);
    if (!st || !st.visible) {
      pending = null;
      if (win && !win.isDestroyed()) {
        if (ready) win.webContents.executeJavaScript('window.__setHud({visible:false})').catch(() => {});
        hideTimer = setTimeout(() => { if (win && !win.isDestroyed()) win.hide(); }, 180);
      }
      return;
    }
    ensure();
    if (!win || win.isDestroyed()) return;
    if (!win.isVisible()) {
      place();
      win.showInactive();
    }
    const payload = JSON.stringify({
      visible: true,
      state: String(st.state || 'listening'),
      tint: String(st.tint || 'claude'),
      title: String(st.title || 'Listening…').slice(0, 80),
      sub: String(st.sub || '').slice(0, 120),
      level: Number(st.level) || 0,
    });
    pending = payload;
    if (ready) win.webContents.executeJavaScript(`window.__setHud(${payload})`).catch(() => {});
  }

  function stop() {
    clearTimeout(hideTimer);
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
    ready = false;
  }

  return { ensure, update, stop };
}

module.exports = { createVoiceHud };
