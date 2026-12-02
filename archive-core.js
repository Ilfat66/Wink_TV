(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.__winkArchiveModel = model;
})(globalThis, () => {
  const TARGET = 420, LOOKAHEAD = 1800, EXTEND_AT = 900, SAFETY = 60;
  function plan(requested, minimum, now) {
    if (!Number.isFinite(requested) || requested < 1000000000 || now - requested < 480) return null;
    const start = minimum > 1000000000 && minimum <= requested && requested - minimum < 21600
      ? Math.floor(minimum) : Math.floor(requested / 3600) * 3600;
    const end = Math.floor(Math.min(now - SAFETY, Math.max(start + 3600, requested + LOOKAHEAD)));
    return end - requested > TARGET ? {start, end, requested} : null;
  }
  function extendEnd(state, position, now) {
    if (!Number.isFinite(position) || state.end - position >= EXTEND_AT) return state.end;
    const available = Math.floor(now - SAFETY);
    if (available - state.end < 30) return state.end;
    return Math.min(available, Math.ceil(Math.max(state.end + LOOKAHEAD, position + LOOKAHEAD) / 60) * 60);
  }
  function rewriteRequest(uri, state) {
    try {
      const url = new URL(uri);
      if (!url.pathname.startsWith(state.channelPath) || !url.pathname.endsWith('.m3u8') ||
          !url.searchParams.has('utcend') || Number(url.searchParams.get('utcstart')) !== state.start) return uri;
      url.searchParams.set('utcend', String(state.end));
      return url.href;
    } catch { return uri; }
  }
  function playlist(text) {
    if (!text.startsWith('#EXTM3U') || !text.includes('#EXTINF:')) return null;
    const stamp = text.match(/#EXT-X-PROGRAM-DATE-TIME:([^\r\n]+)/);
    const epoch = stamp ? Date.parse(stamp[1]) / 1000 : NaN;
    const duration = [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
    if (!Number.isFinite(epoch) || !duration) return null;
    // EVENT preserves the original segment sequence and supports an increasing tail.
    let body = text.replace(/#EXT-X-PLAYLIST-TYPE:(?:VOD|EVENT)/g, '#EXT-X-PLAYLIST-TYPE:EVENT')
      .replace(/#EXT-X-ENDLIST[^\r\n]*/g, '');
    if (!body.includes('#EXT-X-PLAYLIST-TYPE:EVENT')) body = body.replace('#EXTM3U', '#EXTM3U\n#EXT-X-PLAYLIST-TYPE:EVENT');
    return {epoch, duration, body};
  }
  function resumeUrl(href, position, sourceHref) {
    const url = new URL(href);
    // Wink can remove the programme query with replaceState before recovery.
    // Restore it only for the same channel and never replace a new selection.
    try {
      const source = new URL(sourceHref);
      const keys = ['program', 'start_time'];
      if (source.origin === url.origin && source.pathname === url.pathname &&
          keys.every(k => source.searchParams.has(k) && (!url.searchParams.has(k) || url.searchParams.get(k) === source.searchParams.get(k)))) {
        for (const key of keys) url.searchParams.set(key, source.searchParams.get(key));
      }
    } catch {}
    if (Number.isFinite(position) && position > 1000000000) {
      const hash = new URLSearchParams(url.hash.slice(1));
      hash.set('wink_resume', String(Math.floor(position)));
      url.hash = hash.toString();
    }
    return url.href;
  }
  function duration(video, state) {
    return Number.isFinite(video?.duration) && video.duration > 0 ? video.duration : state?.duration;
  }
  function clockStats(stats, state, video) {
    if (!video || video.readyState < 1 || !Number.isFinite(state?.nativeOrigin) || !Number.isFinite(state?.epoch)) return stats;
    const elapsed = state.epoch + video.currentTime - state.nativeOrigin;
    // Wink's live-channel adapter computes UTC as nativeOrigin + stats.playTime.
    // Keep that clock correct after a seek; leave the real decoder statistics available.
    return {...stats, winkActualPlayTime: stats.winkActualPlayTime ?? stats.playTime,
      playTime: Math.abs(elapsed) < .00001 ? .0001 : elapsed};
  }
  return {TARGET, plan, extendEnd, rewriteRequest, playlist, resumeUrl, duration, clockStats};
});
