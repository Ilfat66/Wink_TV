(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.__winkPlaybackRecovery = model;
})(globalThis, () => {
  const MAX_RELOADS = 3;
  function action({position, wantedPlaying, paused, faultFor, attempts, now, nextProbeAt}) {
    if (!Number.isFinite(position) || position < 1000000000 || wantedPlaying === false || paused) return 'wait';
    if (faultFor < 30000) return 'wait';
    if (attempts >= MAX_RELOADS) return 'limit';
    return now >= nextProbeAt ? 'probe' : 'wait';
  }
  function backoff(failures) { return [10000, 30000, 60000, 120000][Math.min(3, Math.max(0, failures - 1))]; }
  function sameProgramme(a, b) {
    try {
      const x = new URL(a), y = new URL(b);
      return x.origin === y.origin && x.pathname === y.pathname && ['program', 'start_time'].every(k => x.searchParams.get(k) === y.searchParams.get(k));
    } catch { return false; }
  }
  async function probe(uri, fetcher, signal) {
    try {
      for (let depth = 0; depth < 2; depth++) {
        const url = new URL(uri);
        if (!['https:', 'http:'].includes(url.protocol)) return {ok: false, reason: 'invalid-source'};
        // Shaka's normal HLS requests do not send cross-origin cookies.
        const response = await fetcher(url.href, {cache: 'no-store', credentials: 'omit', signal});
        if (!response.ok) return {ok: false, reason: 'HTTP ' + response.status};
        const text = await response.text();
        if (!text.startsWith('#EXTM3U')) return {ok: false, reason: 'not-HLS'};
        if (text.includes('#EXTINF:')) return {ok: true};
        const lines = text.split(/\r?\n/); let next;
        for (let i = 0; i < lines.length - 1; i++) {
          if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
            next = lines.slice(i + 1).find(line => line.trim() && !line.startsWith('#')); break;
          }
        }
        if (!next) return {ok: false, reason: 'no-media-playlist'};
        uri = new URL(next.trim(), response.url || url.href).href;
      }
      return {ok: false, reason: 'no-media-playlist'};
    } catch (e) { return {ok: false, reason: e.name || 'network-error'}; }
  }
  return {MAX_RELOADS, action, backoff, sameProgramme, probe};
});
