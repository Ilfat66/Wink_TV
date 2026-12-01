(function audioControls() {
  if (window.top !== window || new URLSearchParams(location.search).has('wink_tv_guide')) return;
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', audioControls, {once: true}); return; }
  window.__winkAudioDispose?.();
  const abort = new AbortController(), applied = new WeakMap();
  const storageKey = 'wink-tv-audio-v1';
  let preferences;
  try { preferences = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  if (!preferences || typeof preferences.muted !== 'boolean' || !Number.isFinite(preferences.volume)) preferences = null;
  let row, root, notice = '';
  function video() {
    return [...document.querySelectorAll('[data-test="player"] video')].filter(v => {
      const r = v.getBoundingClientRect();
      return r.width > 30 && r.height > 30 && (!v.checkVisibility || v.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}));
    }).sort((a, b) => (Number(!b.paused) * 10 + b.readyState) - (Number(!a.paused) * 10 + a.readyState))[0] || null;
  }
  window.__winkGetVideo = video;
  function save(v) {
    preferences = {muted: v.muted, volume: v.volume};
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  }
  function reveal() { window.__winkRevealControls?.(); window.__winkShowTimeline?.(); }
  function setMuted(muted) {
    const v = video(); if (!v) return;
    v.muted = muted; if (!muted && v.volume === 0) v.volume = .6;
    save(v); reveal(); update();
  }
  async function togglePlayback() {
    const v = video(); if (!v) return;
    if (preferences) { v.volume = preferences.volume; v.muted = preferences.muted; }
    try {
      if (window.__winkArchiveTimeline?.()) await window.__winkToggleArchivePlayback();
      else if (v.paused) await v.play();
      else v.pause();
      notice = '';
    } catch { notice = 'Нажмите «Воспроизвести», чтобы продолжить.'; }
    reveal(); update();
  }
  function mount() {
    const next = document.querySelector('#wink-tv-timeline')?.shadowRoot;
    if (!next || next === root && row?.isConnected) return;
    row?.remove(); root = next;
    row = document.createElement('div'); row.className = 'wink-audio-controls';
    const style = document.createElement('style');
    style.textContent = `.wink-audio-controls{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:12px;font-size:15px}.wink-audio-controls button{border:1px solid #ffffff50;border-radius:8px;background:#283247;color:white;padding:9px 13px;font:inherit;cursor:pointer}.wink-audio-controls button:focus-visible,.wink-audio-controls input:focus-visible{outline:2px solid #ff782c}.wink-audio-controls label{display:flex;align-items:center;gap:10px}.wink-audio-controls input{width:150px;accent-color:#ff782c}.wink-audio-controls .audio-notice{color:#ffd2ab;font-size:13px}.wink-audio-controls .fullscreen{margin-left:auto}`;
    row.append(style);
    const pause = document.createElement('button'); pause.className = 'playback'; pause.onclick = togglePlayback;
    const mute = document.createElement('button'); mute.className = 'mute'; mute.onclick = () => { const v = video(); if (v) setMuted(!v.muted); };
    const label = document.createElement('label'); label.append(document.createTextNode('Громкость'));
    const slider = document.createElement('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.step = '1'; slider.setAttribute('aria-label', 'Громкость');
    slider.oninput = () => { const v = video(); if (!v) return; v.volume = Number(slider.value) / 100; v.muted = v.volume === 0; save(v); reveal(); update(); };
    const percent = document.createElement('span'); percent.className = 'volume-percent'; label.append(slider, percent);
    const full = document.createElement('button'); full.className = 'fullscreen'; full.textContent = 'Во весь экран';
    full.onclick = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { notice = 'Не удалось включить полный экран.'; } reveal(); update(); };
    const message = document.createElement('span'); message.className = 'audio-notice'; message.setAttribute('role', 'status');
    row.append(pause, mute, label, full, message); root.querySelector('.hud')?.append(row);
  }
  function update() {
    mount(); if (!row) return;
    const v = video();
    for (const el of row.querySelectorAll('button,input')) el.disabled = !v;
    row.querySelector('.playback').textContent = v?.paused ? '▶ Воспроизвести' : '⏸ Пауза';
    const mute = row.querySelector('.mute'); mute.textContent = v?.muted ? '🔇 Включить звук' : '🔊 Звук включён';
    mute.setAttribute('aria-pressed', String(!!v?.muted)); mute.title = 'Включить / выключить звук — M (Ь)';
    const volume = Math.round((v?.volume || 0) * 100);
    row.querySelector('input').value = String(volume); row.querySelector('.volume-percent').textContent = volume + '%';
    row.querySelector('.fullscreen').textContent = document.fullscreenElement ? 'Выйти из полного экрана' : 'Во весь экран';
    row.querySelector('.audio-notice').textContent = notice;
  }
  function restore() {
    const v = video(); if (!v || v.readyState < 2 || !v.currentSrc) return;
    if (applied.get(v) === v.currentSrc) return;
    applied.set(v, v.currentSrc);
    if (!preferences) return;
    const wasPlaying = !v.paused;
    v.volume = Math.max(0, Math.min(1, preferences.volume)); v.muted = preferences.muted;
    // Chrome may require a user gesture after restoring audible autoplay.
    if (wasPlaying && v.paused) v.play().catch(() => { notice = 'Нажмите «Воспроизвести», чтобы включить просмотр со звуком.'; reveal(); update(); });
  }
  window.addEventListener('keydown', e => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.composedPath().some(n => n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.isContentEditable)) return;
    if (e.code !== 'KeyM' && !['m', 'M', 'ь', 'Ь'].includes(e.key)) return;
    const v = video(); if (!v) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) setMuted(!v.muted);
  }, {capture: true, signal: abort.signal});
  // Keep the site's global player shortcuts from taking over focused controls.
  // The browser's default button/range keyboard actions remain enabled.
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, e => {
    if (e.composedPath().some(n => n.classList?.contains('wink-audio-controls'))) e.stopImmediatePropagation();
  }, {capture: true, signal: abort.signal});
  for (const event of ['loadeddata', 'playing']) document.addEventListener(event, restore, {capture: true, signal: abort.signal});
  document.addEventListener('volumechange', update, {capture: true, signal: abort.signal});
  const timer = setInterval(() => { restore(); update(); }, 500); restore(); update();
  window.__winkSetMuted = setMuted;
  window.__winkTogglePlayback = togglePlayback;
  window.__winkAudioDispose = () => { abort.abort(); clearInterval(timer); row?.remove(); };
})();
