const assert = require('node:assert/strict');
const m = require('./playback-recovery.js');
const input = {position: 1700000754, wantedPlaying: true, paused: false, faultFor: 31000, attempts: 0, now: 100000, nextProbeAt: 0};
assert.equal(m.action(input), 'probe');
assert.equal(m.action({...input, wantedPlaying: false}), 'wait');
assert.equal(m.action({...input, paused: true}), 'wait');
assert.equal(m.action({...input, faultFor: 20000}), 'wait');
assert.equal(m.action({...input, position: null}), 'wait');
assert.equal(m.action({...input, attempts: 3}), 'limit');
assert.equal(m.action({...input, nextProbeAt: 110000}), 'wait');
assert.equal(m.backoff(1), 10000); assert.equal(m.backoff(2), 30000); assert.equal(m.backoff(99), 120000);
assert.equal(m.sameProgramme('https://wink.ru/tv/a/player?program=1&start_time=2', 'https://wink.ru/tv/a/player?start_time=2&program=1#resume=3'), true);
assert.equal(m.sameProgramme('https://wink.ru/tv/a/player?program=1', 'https://wink.ru/tv/b/player?program=1'), false);
(async () => {
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push({url, opts});
    return {ok: true, url, text: async () => calls.length === 1 ? '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nmedia.m3u8?token=keep\n' : '#EXTM3U\n#EXTINF:5,\nsegment.ts\n'};
  };
  assert.equal((await m.probe('https://cdn.example/channel/master.m3u8', fetcher)).ok, true);
  assert.equal(calls[1].url, 'https://cdn.example/channel/media.m3u8?token=keep');
  assert.equal(calls[0].opts.credentials, 'omit', 'cross-origin HLS must not use credentialed CORS');
  assert.deepEqual(await m.probe('https://cdn.example/master.m3u8', async () => ({ok: false, status: 503})), {ok: false, reason: 'HTTP 503'});
  assert.deepEqual(await m.probe('https://cdn.example/master.m3u8', async () => { throw Object.assign(new Error(), {name: 'TimeoutError'}); }), {ok: false, reason: 'TimeoutError'});
  assert.equal((await m.probe('https://cdn.example/master.m3u8', async () => ({ok: true, text: async () => '<html>error</html>'}))).ok, false);
  console.log('Playback recovery checks passed: pause, delay, retry limit, source outage, HLS master/media, CORS');
})().catch(error => { console.error(error); process.exitCode = 1; });
