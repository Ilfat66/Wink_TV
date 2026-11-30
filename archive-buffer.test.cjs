const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  const timers = new Map(); let nextTimer = 0;
  class Media {
    constructor() { this.time = 120; this.duration = 7200; this.readyState = 4; this.paused = false; this.ended = false; }
    get currentTime() { return this.time; }
    set currentTime(value) { this.time = value; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  class Player {
    constructor() { this.media = new Media(); this.loads = 0; this.unloads = 0; this.destroyed = false; this.uri = 'https://cdn.example/channel/variant.m3u8?utcstart=1&utcend=2'; }
    getMediaElement() { return this.media; }
    getAssetUri() { return this.uri; }
    getNetworkingEngine() { return {registerResponseFilter() {}}; }
    async unload() { this.unloads++; this.media.readyState = 0; }
    async load(uri, position) { await this.unload(); this.loads++; this.uri = uri; this.media.readyState = 4; this.media.currentTime = position || 0; }
    async destroy() { await this.unload(); this.destroyed = true; }
    async detach() { await this.unload(); this.media = null; }
  }
  const sandbox = {
    URL, URLSearchParams, AbortController, performance, TextDecoder, console,
    HTMLMediaElement: Media,
    location: {hostname: 'wink.ru', search: '', hash: '', href: 'https://wink.ru/tv/test/player'},
    document: {addEventListener() {}, querySelectorAll() { return []; }},
    history: {replaceState() {}},
    setInterval() { return 1; }, clearInterval() {},
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    shaka: {Player, net: {NetworkingEngine: {RequestType: {MANIFEST: 0}}}},
    addEventListener() {},
  };
  sandbox.window = sandbox; sandbox.top = sandbox;
  vm.runInNewContext(fs.readFileSync(__dirname + '/archive-buffer.js', 'utf8'), sandbox);
  const player = new Player();
  const epoch = Math.floor(Date.now() / 1000) - 3600;
  sandbox.__winkActiveArchive = {player, epoch, requested: epoch + 120, sourceKey: 'https://cdn.example/channel/variant.m3u8'};
  const uri = offset => `https://cdn.example/channel/variant.m3u8?livestart=${epoch + offset}`;
  return {sandbox, player, uri, async flush() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } await Promise.resolve(); }};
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
  for (const method of ['destroy', 'detach']) {
    const {player, flush} = fixture();
    await player.unload(); await player[method](); await flush();
    assert.equal(player.unloads, 1, `${method} must not leave deferred cleanup behind`);
    if (method === 'destroy') assert.equal(player.destroyed, true);
    else assert.equal(player.media, null);
  }
  console.log('Archive lifecycle checks passed: reload, pause, seek, unload, destroy, detach');
})().catch(error => { console.error(error); process.exitCode = 1; });
