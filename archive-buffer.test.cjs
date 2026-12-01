const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  const timers = new Map(); const intervals = []; let nextTimer = 0;
  class Media {
    constructor() { this.time = 120; this.duration = 7200; this.readyState = 4; this.paused = false; this.ended = false; }
    get currentTime() { return this.time; }
    set currentTime(value) { this.time = value; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const requests = [], responses = [];
  const engine = {registerRequestFilter(fn) { requests.push(fn); }, registerResponseFilter(fn) { responses.push(fn); }};
  class Player {
    constructor() { this.media = new Media(); this.loads = 0; this.unloads = 0; this.destroyed = false; this.uri = 'https://cdn.example/channel/variant.m3u8?utcstart=1&utcend=2'; }
    getMediaElement() { return this.media; }
    getAssetUri() { return this.uri; }
    getStats() { return {playTime: 30, pauseTime: 5}; }
    getNetworkingEngine() { return engine; }
    async unload() { this.unloads++; this.media.readyState = 0; }
    async load(uri, position) { await this.unload(); this.loads++; this.uri = uri; this.media.readyState = 4; this.media.currentTime = position || 0; }
    async destroy() { await this.unload(); this.destroyed = true; }
    async detach() { await this.unload(); this.media = null; }
  }
  const sandbox = {
    URL, URLSearchParams, AbortController, performance, TextDecoder, TextEncoder, console,
    HTMLMediaElement: Media,
    location: {hostname: 'wink.ru', search: '', hash: '', href: 'https://wink.ru/tv/test/player'},
    document: {addEventListener() {}, querySelectorAll() { return []; }},
    history: {replaceState() {}},
    setInterval(fn) { intervals.push(fn); return intervals.length; }, clearInterval() {},
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    shaka: {Player, net: {NetworkingEngine: {RequestType: {MANIFEST: 0}}}},
    addEventListener() {},
  };
  sandbox.window = sandbox; sandbox.top = sandbox;
  vm.runInNewContext(fs.readFileSync(__dirname + '/archive-core.js', 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(__dirname + '/archive-buffer.js', 'utf8'), sandbox);
  const player = new Player();
  const epoch = Math.floor(Date.now() / 1000) - 3600;
  sandbox.__winkActiveArchive = {player, epoch, nativeOrigin: epoch + 120, requested: epoch + 120, sourceKey: 'https://cdn.example/channel/variant.m3u8'};
  const uri = offset => `https://cdn.example/channel/variant.m3u8?livestart=${epoch + offset}`;
  return {sandbox, player, uri, requests, responses, epoch, reinstall() { intervals.forEach(fn => fn()); }, async flush() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } await Promise.resolve(); }};
}

(async () => {
  {
    const {sandbox, player, uri} = fixture();
    sandbox.__winkArchiveIntent = {player, playing: true};
    await player.unload();
    assert.equal(player.unloads, 0);
    assert.equal(player.media.readyState, 4);
    await player.load(uri(120));
    assert.equal(player.loads, 0);
    assert.equal(player.media.currentTime, 120);
    assert.equal(player.media.paused, false);
  }
  {
    const {sandbox, player, uri} = fixture();
    await sandbox.__winkToggleArchivePlayback();
    await player.unload(); await player.load(uri(120));
    assert.equal(player.media.paused, true, 'explicit user pause must win');
    assert.equal(player.loads, 0);
  }
  {
    const {player, uri} = fixture();
    await player.unload(); await player.load(uri(180));
    assert.equal(player.loads, 1, 'distant seek must load normally');
    assert.equal(player.unloads, 1, 'internal load cleanup must run immediately');
    assert.equal(player.media.readyState, 4);
  }
  {
    const {player, flush} = fixture();
    await player.unload(); await flush();
    assert.equal(player.unloads, 1, 'standalone unload must eventually execute');
  }
  {
    const {sandbox, player, uri, reinstall} = fixture();
    sandbox.__winkAdoptArchive(player);
    // Teleport can bind/replace methods after the initial player discovery.
    player.unload = player.unload.bind(player);
    reinstall();
    await player.unload(); await player.load(uri(120));
    assert.equal(player.unloads, 0, 'late unload binding must remain protected');
    player.load = player.load.bind(player);
    reinstall();
    await player.unload(); await player.load(uri(120));
    assert.equal(player.loads, 0, 'late load binding must be wrapped again');
  }
  {
    const {sandbox, player, uri, requests, responses} = fixture();
    await player.load(uri(180));
    const state = sandbox.__winkActiveArchive;
    state.end = state.epoch + player.media.currentTime + 430;
    const previous = state.end;
    const request = {uris: [`https://cdn.example/channel/playlist.m3u8?utcstart=${state.start}&utcend=${previous}`]};
    requests.forEach(fn => fn(0, request));
    assert.ok(state.end > previous, 'manifest polling must extend the archive tail');
    assert.equal(Number(new URL(request.uris[0]).searchParams.get('utcend')), state.end);
    const text = '#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-PROGRAM-DATE-TIME:2026-12-01T10:00:00Z\n#EXTINF:5,\na.ts\n#EXT-X-ENDLIST\n';
    const response = {data: new TextEncoder().encode(text)};
    responses.forEach(fn => fn(0, response));
    assert.ok(new TextDecoder().decode(response.data).includes('PLAYLIST-TYPE:EVENT'));
    assert.ok(!new TextDecoder().decode(response.data).includes('ENDLIST'));
    assert.equal(state.duration, 5);
  }
  {
    const {sandbox, player, uri, epoch} = fixture();
    sandbox.location.hash = '#wink_resume=' + (epoch + 2400);
    await player.load(uri(180));
    const a = sandbox.__winkActiveArchive;
    assert.equal(a.requested, epoch + 2400, 'plan the archive around the saved position, not the stale site clock');
    assert.ok(a.end - a.requested > 420);
    assert.equal(a.nativeOrigin, epoch + 180);
    const clock = player.getStats();
    assert.ok(Math.abs(a.nativeOrigin + clock.playTime - (a.epoch + player.media.currentTime)) < .001);
    assert.equal(clock.winkActualPlayTime, 30);
  }
  for (const method of ['destroy', 'detach']) {
    const {player, flush} = fixture();
    await player.unload(); await player[method](); await flush();
    assert.equal(player.unloads, 1, `${method} must not leave deferred cleanup behind`);
    if (method === 'destroy') assert.equal(player.destroyed, true);
    else assert.equal(player.media, null);
  }
  console.log('Archive lifecycle checks passed: reload, pause, seek, unload, destroy, detach');
})().catch(error => { console.error(error); process.exitCode = 1; });
