'use strict';
/* Setup → Voice: 100%-local speech engine, model downloads, mic test, hotkeys, wake word, and Kokoro talk-back. */

const VoiceSetup = {
  status: null,
  devices: [],
  capturing: null,   // 'pttKey' | 'toggleKey' | null
  keysInfo: null,    // desktop shortcut status { voicePttOk, voiceToggleOk }
  testing: false,
  testResult: null,
  meterLevel: 0,
};

function voiceSetupHtml() {
  return `<p class="d-h" id="st-voice">Voice control</p><div class="prefs" id="voiceBox"><p class="loading">Checking local voice engine…</p></div>`;
}

const voiceFmtBytes = b => (b >= 1024 * 1024 * 1024 ? `${(b / 1024 / 1024 / 1024).toFixed(2)} GB` : b >= 1024 * 1024 ? `${Math.round(b / 1024 / 1024)} MB` : b > 0 ? `${Math.max(1, Math.round(b / 1024))} KB` : '');

async function loadVoiceStatus() {
  try {
    VoiceSetup.status = await api('/api/voice/status');
    S.voice = VoiceSetup.status;
  } catch { /* offline */ }
  return VoiceSetup.status;
}

async function loadVoiceDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    VoiceSetup.devices = list.filter(d => d.kind === 'audioinput');
  } catch { /* mic permission not granted yet */ }
}

async function loadVoiceKeys() {
  if (!window.desktop) return;
  try {
    const o = await window.desktop.settings();
    if (o) VoiceSetup.keysInfo = { voicePttOk: o.voicePttOk, voiceToggleOk: o.voiceToggleOk };
  } catch { /* closing */ }
}

async function loadVoiceBox() {
  if (!$('voiceBox')) return;
  await Promise.all([loadVoiceStatus(), loadVoiceDevices(), loadVoiceKeys()]);
  renderVoiceBox();
}

function voiceSseEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  if (!VoiceSetup.status) {
    loadVoiceBox().catch(() => {});
    return;
  }
  if (ev.kind === 'download' && ev.download) {
    VoiceSetup.status.download = ev.download;
    if (ev.download.phase === 'complete' || ev.download.phase === 'cancelled' || ev.download.phase === 'error') {
      loadVoiceStatus().then(() => { renderVoiceBox(); if (window.VoiceUI && window.VoiceUI.onStatus) window.VoiceUI.onStatus(VoiceSetup.status); }).catch(() => {});
      return;
    }
    renderVoiceBox();
  } else if (ev.kind === 'config' && ev.config) {
    VoiceSetup.status.config = ev.config;
    S.voice = VoiceSetup.status;
    renderVoiceBox();
    if (window.VoiceUI && window.VoiceUI.onStatus) window.VoiceUI.onStatus(VoiceSetup.status);
  } else if (ev.kind === 'install' && ev.install) {
    loadVoiceStatus().then(() => { renderVoiceBox(); if (window.VoiceUI && window.VoiceUI.onStatus) window.VoiceUI.onStatus(VoiceSetup.status); }).catch(() => {});
  } else if (ev.kind === 'worker') {
    VoiceSetup.status.worker = { ...(VoiceSetup.status.worker || {}), running: !!ev.running };
    renderVoiceBox();
  }
}

function renderVoiceBox() {
  const box = $('voiceBox');
  if (!box) return;
  const st = VoiceSetup.status;
  if (!st) { box.innerHTML = '<p class="loading">Could not reach the voice service.</p>'; return; }
  const c = st.config || {};
  const inst = st.install || { items: {}, totalBytes: 0 };
  const dl = st.download || { active: false };
  const desk = !!window.desktop;

  const missingCore = ['runtime', 'stt', 'vad'].filter(id => !(inst.items[id] && inst.items[id].installed));
  const missingAll = ['runtime', 'stt', 'vad', 'kws', 'tts'].filter(id => !(inst.items[id] && inst.items[id].installed));

  const keyDisplay = acc => (acc ? (typeof keyCaps === 'function' ? keyCaps(acc) : `<kbd class="kbd">${esc(acc)}</kbd>`) : '<span>Off</span>');
  const capBtn = (which, label) => `<button type="button" class="vc-key-btn${VoiceSetup.capturing === which ? ' capturing' : ''}" data-vc-cap="${which}" aria-label="Change ${esc(label)}">${VoiceSetup.capturing === which ? 'Press keys… (Esc cancels)' : keyDisplay(c[which])}</button>`;

  const modelCard = m => {
    const active = dl.active && dl.item === m.id;
    const queued = dl.active && Array.isArray(dl.queue) && dl.queue.includes(m.id) && dl.item !== m.id;
    const badge = active
      ? `<span class="vc-badge dl">${esc(dl.phase === 'extracting' ? 'Unpacking…' : `${dl.pct || 0}%`)}</span>`
      : queued
        ? '<span class="vc-badge dl">Queued</span>'
        : m.installed
          ? `<span class="vc-badge ok">✓ Ready${m.bytes ? ` · ${esc(voiceFmtBytes(m.bytes))}` : ''}</span>`
          : `<span class="vc-badge">${m.stale ? 'New version · ' : ''}~${m.sizeMB} MB</span>`;
    const btn = active
      ? '<button type="button" class="btn quiet sm" data-vc-act="cancel">Cancel</button>'
      : m.installed
        ? `<button type="button" class="btn quiet sm" data-vc-del="${esc(m.id)}" ${dl.active ? 'disabled' : ''}>Remove</button>`
        : `<button type="button" class="btn sm" data-vc-dl="${esc(m.id)}" ${dl.active || !inst.supported ? 'disabled' : ''}>${m.stale ? 'Update' : 'Download'}</button>`;
    const prog = active
      ? `<div class="vc-prog" role="progressbar" aria-valuenow="${dl.pct || 0}" aria-valuemin="0" aria-valuemax="100"><i style="width:${dl.pct || 0}%"></i></div>
         <div class="vc-prog-txt"><span>${esc(dl.phase === 'extracting' ? 'Unpacking locally…' : 'Downloading directly from official release…')}</span><span>${dl.total ? `${voiceFmtBytes(dl.bytes)} / ${voiceFmtBytes(dl.total)}` : `${dl.pct || 0}%`}</span></div>`
      : '';
    return `<div class="vc-m${m.installed ? ' installed' : ''}" data-vc-model="${esc(m.id)}">
      <div class="vc-m-t">
        <div class="vc-m-h"><b>${esc(m.label)}</b>${badge}</div>
        <small>${m.modelName ? `<span>${esc(m.modelName)}</span> — ` : ''}${esc(m.detail)}</small>
      </div>
      <div class="vc-m-act">${btn}</div>
      ${prog}
    </div>`;
  };

  const micOpts = [
    `<option value=""${!c.deviceId ? ' selected' : ''}>System default microphone</option>`,
    ...VoiceSetup.devices.map((d, i) => `<option value="${esc(d.deviceId)}"${c.deviceId === d.deviceId ? ' selected' : ''}>${esc(d.label || `Microphone ${i + 1}`)}</option>`),
  ].join('');

  const voiceOpts = (st.voices || []).map(v => `<option value="${v.sid}"${Number(c.ttsVoice) === v.sid ? ' selected' : ''}>${esc(v.label)}</option>`).join('');

  box.innerHTML = `
    <div class="vc-banner">
      <span class="vc-shield" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg></span>
      <div>
        <b>100% local on your PC — nothing ever leaves this machine.</b>
        <small>Speech recognition, wake word, and talk-back run in an isolated CPU worker process (zero GPU VRAM used, zero audio saved to disk, 0% CPU and 0 MB RAM when idle or off).</small>
      </div>
    </div>

    <label class="toggle">
      <input type="checkbox" data-vc-cfg="enabled" ${c.enabled ? 'checked' : ''} ${!inst.supported ? 'disabled' : ''}>
      <span><b>Enable Voice Control</b><span>Control chats, start tasks, approve actions, and dictate prompts by voice${desk ? ` with global Push-to-Talk (${esc(c.pttKey || 'Alt+`')})` : ''}.</span></span>
    </label>

    ${!inst.supported ? `<p class="vc-err">Local ONNX speech binaries aren’t available for ${esc(inst.platform || 'this platform')} yet.</p>` : ''}
    ${dl.error ? `<p class="vc-err">Download problem: ${esc(dl.error)}</p>` : ''}

    <div class="vc-subhead-row">
      <p class="vc-subhead">Local models</p>
      ${inst.totalBytes > 0 && !dl.active ? `<button type="button" class="btn quiet sm" data-vc-act="del-all">Remove all models (${esc(voiceFmtBytes(inst.totalBytes))})</button>` : ''}
    </div>
    ${missingCore.length || (missingAll.length && missingAll.length > missingCore.length) || dl.active ? `<div class="vc-quick">
      ${missingCore.length ? `<button type="button" class="btn prime sm" data-vc-act="dl-core" ${dl.active || !inst.supported ? 'disabled' : ''}>Download Voice Essentials (~483 MB)</button>` : ''}
      ${missingAll.length && missingAll.length > missingCore.length ? `<button type="button" class="btn sm" data-vc-act="dl-all" ${dl.active || !inst.supported ? 'disabled' : ''}>Download Complete Voice Pack (~805 MB)</button>` : ''}
      ${dl.active ? '<button type="button" class="btn quiet sm" data-vc-act="cancel">Cancel download</button>' : ''}
    </div>` : ''}
    <div class="vc-models">${(st.catalog || []).map(modelCard).join('')}</div>

    <p class="vc-subhead">Microphone &amp; test</p>
    <div class="vc-grid">
      <div class="vc-row">
        <span><b>Input microphone</b><small>Pick which microphone listens for commands and dictation.</small></span>
        <select data-vc-cfg="deviceId" aria-label="Input microphone">${micOpts}</select>
      </div>
      <div class="vc-row">
        <span><b>Test your mic &amp; local transcription</b><small>Records a short local sample and transcribes it with Parakeet on your CPU.</small></span>
        <div class="vc-meter-wrap">
          <div class="vc-meter" aria-label="Microphone level"><i id="vcMeterBar" style="width:${Math.round(VoiceSetup.meterLevel * 100)}%"></i></div>
          <button type="button" class="btn sm" data-vc-act="test" ${!inst.canTranscribe ? 'disabled' : ''}>${VoiceSetup.testing ? 'Stop & transcribe' : 'Test voice'}</button>
        </div>
      </div>
      ${VoiceSetup.testResult ? `<div class="vc-test-out">“${esc(VoiceSetup.testResult.text || '(no speech heard)')}”${VoiceSetup.testResult.ms ? `<small>${VoiceSetup.testResult.ms} ms local CPU</small>` : ''}</div>` : ''}
    </div>

    <p class="vc-subhead">Activation &amp; hotkeys</p>
    <div class="vc-grid">
      ${desk ? `<div class="vc-row">
        <span><b>Global Push-to-Talk (hold &amp; release)</b><small>Works from any app or game. Hold to speak, release to transcribe and act.${VoiceSetup.keysInfo && c.enabled && VoiceSetup.keysInfo.voicePttOk === false ? ' <b class="vc-err">Another app holds this key — click to pick another.</b>' : ''}</small></span>
        ${capBtn('pttKey', 'Global Push-to-Talk hotkey')}
      </div>
      <div class="vc-row">
        <span><b>Global Tap-to-Toggle</b><small>Press once to listen and again to finish early.${VoiceSetup.keysInfo && c.enabled && VoiceSetup.keysInfo.voiceToggleOk === false ? ' <b class="vc-err">Another app holds this key.</b>' : ''}</small></span>
        ${capBtn('toggleKey', 'Global Tap-to-Toggle hotkey')}
      </div>
      <label class="toggle"><input type="checkbox" data-vc-cfg="floatingHud" ${c.floatingHud !== false ? 'checked' : ''}><span><b>Show floating Voice HUD over other apps</b><span>A tiny click-through waveform pill appears when you trigger voice while Session Switcher is in the background.</span></span></label>` : ''}

      <div class="vc-row">
        <span><b>Pause before finishing</b><small>For Tap-to-Toggle and wake words. Keep talking to extend the same command. Choose “Done only” to finish by hand.</small></span>
        <select data-vc-cfg="pauseSec" aria-label="Pause before finishing">
          ${[[1.5, '1.5 seconds'], [3, '3 seconds'], [5, '5 seconds'], [8, '8 seconds'], [0, 'Done only']].map(([sec, label]) =>
            `<option value="${sec}"${(c.pauseSec ?? 3) === sec ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
      <div class="vc-row">
        <span><b>Dictation send mode</b><small>Choose how dictated messages send. Edit the text or tap the mic to stop a countdown. Spoken commands run when you finish.</small></span>
        <select data-vc-cfg="sendMode" aria-label="Dictation send mode">
          <option value="countdown"${c.sendMode === 'countdown' ? ' selected' : ''}>Countdown (${c.countdownSec || 2.5}s)</option>
          <option value="draft"${c.sendMode === 'draft' ? ' selected' : ''}>Put in message box</option>
          <option value="instant"${c.sendMode === 'instant' ? ' selected' : ''}>Send immediately</option>
        </select>
      </div>

      <label class="toggle"><input type="checkbox" data-vc-cfg="confirmRiskyApproval" ${c.confirmRiskyApproval !== false ? 'checked' : ''}><span><b>Confirm before approving by voice</b><span>Safer for hands-free use: saying “allow” to anything but reading files or searching (a command, an edit, more access, a tool) asks for a quick second “confirm” first.</span></span></label>
      <label class="toggle"><input type="checkbox" data-vc-cfg="continuousMode" ${c.continuousMode ? 'checked' : ''}><span><b>Continuous conversation mode inside chats</b><span>After you speak to an open chat and it finishes replying, the mic automatically re-arms for your next turn (say “stop” or press Esc to pause).</span></span></label>
      <label class="toggle"><input type="checkbox" data-vc-cfg="chimes" ${c.chimes !== false ? 'checked' : ''}><span><b>Subtle voice cues</b><span>Soft audio ticks when listening begins and when a command matches.</span></span></label>
    </div>

    <p class="vc-subhead">Always-on wake word (optional)</p>
    <div class="vc-grid">
      <label class="toggle">
        <input type="checkbox" data-vc-cfg="wakeEnabled" ${c.wakeEnabled ? 'checked' : ''} ${!inst.canWake ? 'disabled' : ''}>
        <span><b>Hands-free wake word</b><span>Listen locally for your wake phrase without touching the keyboard. Automatically pauses during Quiet Hours.${!inst.canWake ? ' Download Wake word + Silero VAD + Speech recognition above first.' : ''}</span></span>
      </label>
      <div class="vc-row">
        <span><b>Wake phrase</b><small>Short 2–3 word English phrase (e.g. “hey switcher” or “hey atlas”).</small></span>
        <input type="text" id="vcWakePhrase" data-vc-cfg="wakePhrase" value="${esc(c.wakePhrase || 'hey switcher')}" maxlength="48" spellcheck="false" aria-label="Wake phrase">
      </div>
      <div class="vc-row">
        <span><b>Wake sensitivity</b><small>Lower catches more easily; higher reduces false triggers.</small></span>
        <div class="vc-range"><input type="range" min="0.1" max="0.7" step="0.05" value="${c.wakeSensitivity ?? 0.3}" data-vc-cfg="wakeSensitivity" aria-label="Wake sensitivity"><output>${Math.round((c.wakeSensitivity ?? 0.3) * 100)}%</output></div>
      </div>
    </div>

    <p class="vc-subhead">Talk-back voice (optional, local Kokoro TTS)</p>
    <div class="vc-grid">
      <div class="vc-row">
        <span><b>Spoken feedback</b><small>Off by default. Speaking into your mic immediately interrupts talk-back (barge-in).${!inst.canSpeak ? ' Download Local talk-back voice above to enable.' : ''}</small></span>
        <select data-vc-cfg="talkBack" aria-label="Spoken feedback" ${!inst.canSpeak ? 'disabled' : ''}>
          <option value="off"${(c.talkBack || 'off') === 'off' ? ' selected' : ''}>Off (silent)</option>
          <option value="confirm"${c.talkBack === 'confirm' ? ' selected' : ''}>Brief confirmations (“Allowed”, “Sent”)</option>
          <option value="needs"${c.talkBack === 'needs' ? ' selected' : ''}>Confirmations + waiting-on-you alerts</option>
          <option value="summaries"${c.talkBack === 'summaries' ? ' selected' : ''}>All + brief reply summaries</option>
        </select>
      </div>
      <div class="vc-row">
        <span><b>Voice</b><small>Runs locally via Kokoro English v0.19.</small></span>
        <div class="vc-m-act">
          <select data-vc-cfg="ttsVoice" aria-label="Talk-back voice" ${!inst.canSpeak ? 'disabled' : ''}>${voiceOpts}</select>
          <button type="button" class="btn quiet sm" data-vc-act="preview-tts" ${!inst.canSpeak ? 'disabled' : ''}>Preview</button>
        </div>
      </div>
      <div class="vc-row">
        <span><b>Speaking speed</b><small>1.0x is natural pace; 1.1x–1.2x feels snappier for alerts.</small></span>
        <div class="vc-range"><input type="range" min="0.75" max="1.6" step="0.05" value="${c.ttsSpeed ?? 1.05}" data-vc-cfg="ttsSpeed" aria-label="Speaking speed" ${!inst.canSpeak ? 'disabled' : ''}><output>${Number(c.ttsSpeed ?? 1.05).toFixed(2)}×</output></div>
      </div>
    </div>

    <p class="vc-subhead">Memory &amp; performance</p>
    <div class="vc-grid">
      <div class="vc-row">
        <span><b>Auto-unload idle speech engine</b><small>Stops the voice worker after inactivity so RAM returns to 0 MB.</small></span>
        <select data-vc-cfg="idleUnloadMin" aria-label="Auto-unload timer">
          ${[[2, 'After 2 minutes'], [5, 'After 5 minutes'], [15, 'After 15 minutes'], [30, 'After 30 minutes'], [0, 'Keep warm while enabled']].map(([v, l]) => `<option value="${v}"${Number(c.idleUnloadMin ?? 5) === v ? ' selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="vc-foot">
      <span>Worker: <b>${st.worker && st.worker.running ? 'Warm (CPU)' : 'Idle (0 MB RAM)'}</b>${inst.totalBytes ? ` · Disk: ${esc(voiceFmtBytes(inst.totalBytes))}` : ''}</span>
      ${st.worker && st.worker.running ? '<button type="button" class="btn quiet sm" data-vc-act="unload">Unload now</button>' : ''}
    </div>
  `;
}

async function voiceSaveConfig(patch) {
  const st = await api('/api/voice/config', patch);
  VoiceSetup.status = st;
  S.voice = st;
  if (window.desktop && (patch.enabled !== undefined || patch.pttKey !== undefined || patch.toggleKey !== undefined || patch.floatingHud !== undefined)) {
    const r = await window.desktop.set({
      voiceOn: !!st.config.enabled,
      voicePttKey: st.config.pttKey || '',
      voiceToggleKey: st.config.toggleKey || '',
      voiceHudOn: st.config.floatingHud !== false,
    }).catch(() => null);
    if (r) VoiceSetup.keysInfo = { voicePttOk: r.voicePttOk, voiceToggleOk: r.voiceToggleOk };
  }
  renderVoiceBox();
  if (window.VoiceUI && window.VoiceUI.onStatus) window.VoiceUI.onStatus(st);
  return st;
}

document.addEventListener('change', wrap(async e => {
  const el = e.target.closest('[data-vc-cfg]');
  if (!el) return;
  const k = el.dataset.vcCfg;
  let val = el.type === 'checkbox' ? el.checked : el.value;
  if (['wakeSensitivity', 'ttsSpeed', 'idleUnloadMin', 'ttsVoice', 'countdownSec', 'pauseSec'].includes(k)) val = Number(val);
  await voiceSaveConfig({ [k]: val });
  toast(k === 'enabled' ? (val ? 'Voice control is on.' : 'Voice control is off.') : 'Saved.', 1800);
}));

document.addEventListener('input', e => {
  const el = e.target.closest('[data-vc-cfg][type="range"]');
  if (!el) return;
  const out = el.parentElement && el.parentElement.querySelector('output');
  if (!out) return;
  out.textContent = el.dataset.vcCfg === 'ttsSpeed' ? `${Number(el.value).toFixed(2)}×` : `${Math.round(Number(el.value) * 100)}%`;
});

document.addEventListener('click', wrap(async e => {
  const dlBtn = e.target.closest('[data-vc-dl]');
  if (dlBtn) {
    const id = dlBtn.dataset.vcDl;
    const ids = id === 'kws' ? ['runtime', 'vad', 'kws'] : [id];
    const r = await api('/api/voice/download', { ids });
    VoiceSetup.status = r;
    renderVoiceBox();
    return;
  }
  const delBtn = e.target.closest('[data-vc-del]');
  if (delBtn) {
    const id = delBtn.dataset.vcDel;
    if (!(await appConfirm(`Remove this local voice model from disk? You can download it again any time.`, { ok: 'Remove', danger: true }))) return;
    VoiceSetup.status = await api('/api/voice/delete', { ids: [id] });
    S.voice = VoiceSetup.status;
    renderVoiceBox();
    toast('Removed.', 1800);
    return;
  }
  const cap = e.target.closest('[data-vc-cap]');
  if (cap) {
    VoiceSetup.capturing = VoiceSetup.capturing === cap.dataset.vcCap ? null : cap.dataset.vcCap;
    renderVoiceBox();
    return;
  }
  const act = e.target.closest('[data-vc-act]');
  if (!act) return;
  const what = act.dataset.vcAct;
  if (what === 'dl-core') {
    VoiceSetup.status = await api('/api/voice/download', { ids: ['runtime', 'stt', 'vad'] });
    renderVoiceBox();
  } else if (what === 'dl-all') {
    VoiceSetup.status = await api('/api/voice/download', { ids: ['runtime', 'stt', 'vad', 'kws', 'tts'] });
    renderVoiceBox();
  } else if (what === 'cancel') {
    VoiceSetup.status = await api('/api/voice/download/cancel', {});
    renderVoiceBox();
    toast('Download cancelled.', 2000);
  } else if (what === 'del-all') {
    if (!(await appConfirm('Remove all downloaded local voice models and runtime from this PC?', { ok: 'Remove all', danger: true }))) return;
    VoiceSetup.status = await api('/api/voice/delete', { ids: ['runtime', 'stt', 'vad', 'kws', 'tts'] });
    S.voice = VoiceSetup.status;
    renderVoiceBox();
    toast('All voice models removed.', 2500);
  } else if (what === 'unload') {
    await api('/api/voice/unload', {});
    await loadVoiceStatus();
    renderVoiceBox();
    toast('Voice engine unloaded from RAM.', 2000);
  } else if (what === 'test') {
    if (window.VoiceUI && typeof window.VoiceUI.toggleSetupTest === 'function') {
      await window.VoiceUI.toggleSetupTest();
    } else {
      toast('Voice audio capture loads in Phase 2.', 2500);
    }
  } else if (what === 'preview-tts') {
    if (window.VoiceUI && typeof window.VoiceUI.speak === 'function') {
      await window.VoiceUI.speak('Session Switcher voice control is ready locally on your PC.', { force: true });
    } else {
      const r = await fetch('/api/voice/speak', {
        method: 'POST',
        headers: { 'x-switcher-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Session Switcher voice control is ready locally on your PC.' }),
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Could not preview voice.'); }
      const url = URL.createObjectURL(await r.blob());
      const a = new Audio(url);
      a.onended = () => URL.revokeObjectURL(url);
      a.play().catch(() => {});
    }
  }
}));

document.addEventListener('keydown', wrap(async e => {
  if (!VoiceSetup.capturing) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') { VoiceSetup.capturing = null; renderVoiceBox(); return; }
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
  const acc = typeof aideKeyFrom === 'function' ? aideKeyFrom(e) : null;
  if (!acc) { toast('Include Ctrl or Alt with the key so it doesn’t clash with typing.', 3500); return; }
  const which = VoiceSetup.capturing;
  VoiceSetup.capturing = null;
  await voiceSaveConfig({ [which]: acc });
  toast(`Hotkey set to ${acc.replace(/\+/g, ' + ')}.`, 2500);
}), true);

async function voiceBoot() {
  if (SOLO) return;
  await loadVoiceStatus();
  if (window.desktop && VoiceSetup.status && VoiceSetup.status.config) {
    const c = VoiceSetup.status.config;
    window.desktop.set({
      voiceOn: !!c.enabled,
      voicePttKey: c.pttKey || '',
      voiceToggleKey: c.toggleKey || '',
      voiceHudOn: c.floatingHud !== false,
    }).catch(() => {});
  }
  if (window.VoiceUI && typeof window.VoiceUI.boot === 'function') window.VoiceUI.boot(VoiceSetup.status);
}
