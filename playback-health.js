(function health() {
  if (window.top !== window || new URLSearchParams(location.search).has('wink_tv_guide')) return;
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', health, {once: true}); return; }
  window.__winkPlaybackHealthDispose?.();
  const abort = new AbortController();
  const identity = location.pathname + '|' + new URLSearchParams(location.search).get('program') + '|' + new URLSearchParams(location.search).get('start_time');
  const storageKey = 'wink-tv-position:' + identity;
  const initialUrl = new URL(location.href), contextKey = 'wink-tv-archive:' + initialUrl.pathname;
  const hasProgramme = initialUrl.searchParams.has('program') && initialUrl.searchParams.has('start_time');
  const requestedPosition = Number(new URLSearchParams(initialUrl.hash.slice(1)).get('wink_resume')) || null;
  const restoreArchive = hasProgramme || requestedPosition > 1000000000;
  let context;
  try { context = JSON.parse(sessionStorage.getItem(contextKey)); } catch {}
  let savedPosition = requestedPosition || Number(sessionStorage.getItem(storageKey)) || (restoreArchive ? context?.position : null) || null;
  if (hasProgramme) {
    const same = window.__winkPlaybackRecovery?.sameProgramme(context?.url, initialUrl.href);
    context = {...(same ? context : {}), url: initialUrl.href, position: savedPosition};
    sessionStorage.setItem(contextKey, JSON.stringify(context));
  }
  const recoveryUrl = context?.url ? new URL(context.url) : initialUrl;
  const recoveryKey = 'wink-tv-auto-recovery:' + recoveryUrl.pathname + '|' + recoveryUrl.searchParams.get('program') + '|' + recoveryUrl.searchParams.get('start_time');
  let auto;
  try { auto = JSON.parse(sessionStorage.getItem(recoveryKey)); } catch {}
  if (!auto || !Number.isInteger(auto.attempts) || auto.attempts < 0) auto = {attempts: 0, failures: 0, nextProbeAt: 0};
  let probeController, busy = false, disposed = false, healthySince = null;
  const saveAuto = () => sessionStorage.setItem(recoveryKey, JSON.stringify(auto));
  saveAuto();
  const saveContext = () => { if (context?.url) sessionStorage.setItem(contextKey, JSON.stringify(context)); };
  let media, lastTime, lastProgress = performance.now(), lastReport = 0, lastState = '', lastEvent = 0, emptySince = performance.now();
  const layer = document.createElement('div'); layer.id = 'wink-playback-recovery';
  layer.style.cssText = 'display:none;position:fixed;top:30px;left:50%;transform:translateX(-50%);z-index:2147483200;background:#1b2436;color:white;padding:18px 24px;border:1px solid #65718c;border-radius:12px;font:16px Arial,sans-serif;max-width:700px';
  const message = document.createElement('span'), retry = document.createElement('button');
  retry.textContent = 'Восстановить просмотр'; retry.style.cssText = 'margin-left:16px;padding:10px;color:white;background:#bd4e1c;border:0;border-radius:8px;cursor:pointer';
  layer.append(message, retry); document.documentElement.append(layer);
  function pick() {
    if (window.__winkGetVideo) return window.__winkGetVideo();
    return [...document.querySelectorAll('[data-test="player"] video')].filter(v => {
      const r = v.getBoundingClientRect(); return r.width > 30 && r.height > 30 && (!v.checkVisibility || v.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}));
    }).sort((a, b) => (Number(!b.paused) * 10 + b.readyState) - (Number(!a.paused) * 10 + a.readyState))[0] || null;
  }
  function snapshot() {
    const v = pick(); if (!v) return null;
    let before = 0, ahead = 0; const ranges = [];
    for (let i = 0; i < v.buffered.length; i++) {
      const start = v.buffered.start(i), end = v.buffered.end(i); ranges.push([+start.toFixed(2), +end.toFixed(2)]);
      if (v.currentTime >= start - .1 && v.currentTime <= end + .1) { before = Math.max(0, v.currentTime - start); ahead = Math.max(0, end - v.currentTime); }
    }
    const q = v.getVideoPlaybackQuality?.();
    return {time: +v.currentTime.toFixed(2), before: +before.toFixed(2), ahead: +ahead.toFixed(2), ranges,
      paused: v.paused, muted: v.muted, volume: v.volume, seeking: v.seeking, ready: v.readyState, network: v.networkState, rate: v.playbackRate,
      error: v.error ? {code: v.error.code, message: v.error.message.slice(0, 180)} : null, frames: q?.totalVideoFrames, dropped: q?.droppedVideoFrames};
  }
  function report(event, state) {
    const item = {at: new Date().toISOString(), event, ...state}; window.__winkLastPlaybackDiagnostic = item;
    try { window.__winkReportPlayback?.(item)?.catch(() => {}); } catch {}
    const history = window.__winkPlaybackEvents || (window.__winkPlaybackEvents = []); history.push(item); if (history.length > 120) history.shift();
  }
  function position() {
    const a = window.__winkArchiveTimeline?.(), v = pick();
    if (a && v?.readyState >= 2 && !v.seeking && Number.isFinite(a.now)) return a.now;
    if (savedPosition) return savedPosition;
    const slider = [...document.querySelectorAll('[data-test="player"] [role="slider"]')].find(s => +s.getAttribute('aria-valuemax') > 1000000000);
    const value = Number(slider?.getAttribute('aria-valuenow'));
    return value > 1000000000 ? value : null;
  }
  function recover(automatic = false) {
    if (!location.pathname.includes('/player')) return;
    probeController?.abort();
    if (!automatic) { auto = {attempts: 0, failures: 0, nextProbeAt: 0}; saveAuto(); if (context) context.playing = true; }
    const value = position();
    if (context && value) { context.position = value; saveContext(); }
    const url = window.__winkArchiveModel?.resumeUrl(location.href, value, restoreArchive ? context?.url : null) || location.href;
    // Keep the programme's original start_time. Changing only a fragment does not reload a page.
    history.replaceState(history.state, '', url); location.reload();
  }
  retry.onclick = () => recover(false); window.__winkRecoverPlayback = () => recover(false);
  function faultFor(s, now) {
    if (!s || s.ready === 0) return now - emptySince;
    if (s.error || (!s.paused && !s.seeking && (s.ahead < 1 || s.ready < 2 || s.rate === 0))) return now - lastProgress;
    if (s.seeking) return Math.max(0, now - lastProgress - 15000);
    return 0;
  }
  function recoveryAction(s, now) {
    const model = window.__winkPlaybackRecovery;
    if (!model || !restoreArchive || !context?.manifest) return 'wait';
    const current = new URL(location.href), saved = new URL(context.url);
    if (current.pathname !== saved.pathname || ['program', 'start_time'].some(k => current.searchParams.has(k) && current.searchParams.get(k) !== saved.searchParams.get(k))) return 'wait';
    return model.action({position: position(), wantedPlaying: context.playing,
      paused: !!(s?.paused && s.ready >= 2 && !s.error && !s.seeking), faultFor: faultFor(s, now),
      attempts: auto.attempts, now: Date.now(), nextProbeAt: auto.nextProbeAt || 0});
  }
  async function maybeRecover(s, now) {
    if (busy || disposed || recoveryAction(s, now) !== 'probe') return;
    busy = true; probeController = new AbortController();
    const controller = probeController, timeout = setTimeout(() => controller.abort(), 8000), started = performance.now();
    report('recovery-source-probe', {attempt: auto.attempts + 1});
    try {
      const result = await window.__winkPlaybackRecovery.probe(context.manifest, window.fetch.bind(window), controller.signal);
      if (disposed || controller.signal.aborted && performance.now() - started < 7500) return;
      if (recoveryAction(snapshot(), performance.now()) !== 'probe') return;
      if (!result.ok) {
        auto.failures = (auto.failures || 0) + 1;
        auto.nextProbeAt = Date.now() + window.__winkPlaybackRecovery.backoff(auto.failures); saveAuto();
        report('recovery-source-unavailable', {reason: result.reason, elapsed: Math.round(performance.now() - started)});
        return;
      }
      auto.attempts++; auto.failures = 0; auto.nextProbeAt = Date.now() + window.__winkPlaybackRecovery.backoff(auto.attempts + 1); saveAuto();
      report('automatic-playback-recovery', {attempt: auto.attempts, position: position(), elapsed: Math.round(performance.now() - started)});
      recover(true);
    } finally { clearTimeout(timeout); if (probeController === controller) probeController = null; busy = false; }
  }
  function tick() {
    const current = pick(), s = snapshot(), now = performance.now();
    if (!location.pathname.includes('/player')) { layer.style.display = 'none'; return; }
    const archive = window.__winkActiveArchive;
    if (context && archive?.resolvedUri) { context.manifest = archive.resolvedUri; saveContext(); }
    if (!current || !s) {
      layer.style.display = savedPosition && now - emptySince > 30000 ? 'block' : 'none';
      const action = recoveryAction(null, now);
      message.textContent = action === 'limit' ? 'Автовосстановление не помогло. Можно повторить вручную.' : busy ? 'Проверяем источник для восстановления просмотра…' : auto.failures ? 'Источник пока не отвечает. Повторим проверку; позиция сохранена.' : 'Плеер не загрузил видео. Можно восстановить просмотр с сохранённой позиции.';
      if (now - lastReport > 15000) { report('media-missing', {position: position()}); lastReport = now; }
      healthySince = null; void maybeRecover(null, now); return;
    }
    if (current !== media) { media = current; lastTime = s.time; lastProgress = now; lastState = ''; report('attached', s); }
    if (s.ready >= 2) emptySince = now;
    const advancing = !s.paused && !s.seeking && s.ready >= 2 && s.rate > 0 && lastTime !== undefined && s.time > lastTime + .05;
    if (lastTime === undefined || Math.abs(s.time - lastTime) > .05 || (s.paused && s.ready >= 2 && !s.seeking && !s.error)) { lastProgress = now; lastTime = s.time; }
    if (context && s.ready >= 2 && !s.seeking && !s.error) {
      const intent = window.__winkArchiveIntent;
      if (intent?.player === archive?.player) context.playing = intent.playing;
      else if (advancing || s.paused && s.ahead > 1) context.playing = !s.paused;
      saveContext();
    }
    if (advancing) {
      healthySince ??= now;
      if (now - healthySince >= 60000 && (auto.attempts || auto.failures)) {
        auto = {attempts: 0, failures: 0, nextProbeAt: 0}; saveAuto(); report('recovery-stable', {});
      }
    } else healthySince = null;
    const stalled = !s.paused && !s.seeking && now - lastProgress > 6000;
    const hungSeek = s.seeking && now - lastProgress > 15000;
    const empty = s.ready === 0 && now - emptySince > 30000;
    const state = s.error ? 'error' : empty ? 'loading' : hungSeek ? 'seek-stalled' : stalled ? 'stalled' : s.seeking ? 'seeking' : s.paused ? 'paused' : 'playing';
    if (state !== lastState || now - lastReport > 15000) { report(state, {...s, stalledFor: Math.round((now - lastProgress) / 1000)}); lastState = state; lastReport = now; }
    const a = window.__winkArchiveTimeline?.();
    if (a && s.ready >= 2 && !s.seeking && Number.isFinite(a.now)) {
      savedPosition = a.now; sessionStorage.setItem(storageKey, String(savedPosition));
      if (context?.url) { context.position = savedPosition; saveContext(); window.__winkProgrammeHistory?.save(localStorage, context.url, savedPosition); }
    }
    layer.style.display = s.error || hungSeek || empty || (stalled && now - lastProgress > 15000) ? 'block' : 'none';
    message.textContent = s.error ? 'Плеер сообщил об ошибке.' : empty ? 'Видео ещё не загружено. Проверьте соединение или восстановите просмотр.' : 'Видео не продвигается. Буфер вперёд: ' + Math.round(s.ahead) + ' с.';
    if (recoveryAction(s, now) === 'limit') message.textContent += ' Автовосстановление не помогло; можно повторить вручную.';
    void maybeRecover(s, now);
    const hud = document.querySelector('#wink-tv-timeline')?.shadowRoot;
    if (hud) {
      let label = hud.querySelector('.buffer-info');
      if (!label) { label = document.createElement('div'); label.className = 'buffer-info'; label.style.cssText = 'color:#b8c3d6;font-size:12px;margin-top:8px'; hud.querySelector('.hud')?.append(label); }
      label.textContent = 'Буфер: назад ' + Math.round(s.before) + ' с · вперёд ' + Math.round(s.ahead) + ' с' + (stalled ? ' · ожидание видео' : '');
    }
  }
  document.addEventListener('waiting', () => { const now = performance.now(); if (now - lastEvent > 1500) { const s = snapshot(); if (s) report('waiting', s); lastEvent = now; } }, {capture: true, signal: abort.signal});
  for (const event of ['error', 'play', 'pause', 'loadstart', 'emptied', 'ended', 'volumechange']) document.addEventListener(event, e => { if (e.target.tagName === 'VIDEO') { const s = snapshot(); if (s) report(event, s); } }, {capture: true, signal: abort.signal});
  const timer = setInterval(tick, 1000); window.__winkPlaybackSnapshot = snapshot; window.__winkPlaybackPosition = position; tick();
  window.__winkPlaybackHealthDispose = () => { disposed = true; probeController?.abort(); abort.abort(); clearInterval(timer); layer.remove(); };
})();
