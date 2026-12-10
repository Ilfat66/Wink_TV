"""Exercise network loss and bounded player recovery in an offline Chrome fixture."""
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
BASE = 'https://wink.ru/tv/test/player?program=123&start_time=1700000000'
FAKE = '''
const mode=sessionStorage.getItem('fixture-mode')||'playing';
window.fixtureMedia=mode==='missing'?null:{readyState:4,seeking:false,currentTime:754.25,
 paused:mode==='paused',muted:false,volume:.6,playbackRate:1,networkState:2};
if(window.fixtureMedia)window.fixtureMedia.buffered={length:1,start:()=>window.fixtureMedia.currentTime-30,end:()=>window.fixtureMedia.currentTime+50};
const player={getMediaElement:()=>window.fixtureMedia};
window.__winkGetVideo=()=>window.fixtureMedia;
window.__winkArchiveTimeline=()=>window.fixtureMedia?{now:1700000000+window.fixtureMedia.currentTime}:null;
window.__winkActiveArchive={player,resolvedUri:'https://source.example/master.m3u8'};
setInterval(()=>{if(window.fixtureMedia&&!window.fixtureMedia.paused)window.fixtureMedia.currentTime+=1},1000);
'''


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page()
        online = [False]
        probes, navigations = [], []
        page.route('https://wink.ru/**', lambda route: route.fulfill(body='<!doctype html><body>Fixture</body>', content_type='text/html'))
        def source(route):
            probes.append(route.request.url)
            text = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nmedia.m3u8\n' if 'master' in route.request.url else '#EXTM3U\n#EXTINF:5,\nsegment.ts\n'
            route.fulfill(status=200 if online[0] else 503, body=text,
                          headers={'access-control-allow-origin': '*', 'content-type': 'application/vnd.apple.mpegurl'})
        page.route('https://source.example/**', source)
        page.on('domcontentloaded', lambda: navigations.append(page.url))
        page.clock.install()
        scripts = (ROOT/'archive-core.js').read_text(encoding='utf-8') + '\n' + (ROOT/'playback-recovery.js').read_text(encoding='utf-8') + '\n' + FAKE + '\n' + (ROOT/'playback-health.js').read_text(encoding='utf-8')
        page.add_init_script(scripts)
        page.goto(BASE)
        key = page.evaluate('Object.keys(sessionStorage).find(k=>k.startsWith("wink-tv-auto-recovery:"))')
        # Fail after a working player, then remove its media element, as Wink does.
        page.evaluate("sessionStorage.setItem('fixture-mode','missing');window.fixtureMedia=null")
        page.clock.fast_forward(31000)
        page.wait_for_function('(k)=>JSON.parse(sessionStorage.getItem(k))?.failures===1', arg=key)
        assert len(navigations) == 1, 'source unavailable: do not reload the page'
        online[0] = True
        for attempt, delay in [(1, 11000), (2, 61000), (3, 61000)]:
            with page.expect_navigation(wait_until='domcontentloaded'):
                page.clock.fast_forward(delay)
            page.wait_for_function('!!window.__winkRecoverPlayback')
            saved = page.evaluate('(k)=>JSON.parse(sessionStorage.getItem(k))', key)
            assert saved['attempts'] == attempt, saved
            query, fragment = parse_qs(urlsplit(page.url).query), parse_qs(urlsplit(page.url).fragment)
            assert query['program'] == ['123'] and query['start_time'] == ['1700000000']
            assert fragment['wink_resume'] == ['1700000754']
        count = len(probes)
        page.clock.fast_forward(300000)
        assert len(navigations) == 4 and len(probes) == count, ('stop after three failed player reloads', len(navigations), len(probes), count)
        page.evaluate("sessionStorage.setItem('fixture-mode','paused')")
        page.reload()
        page.clock.fast_forward(180000)
        assert len(navigations) == 5 and len(probes) == count, 'a real user pause must remain paused'
        page.evaluate("sessionStorage.setItem('fixture-mode','playing')")
        page.reload()
        page.clock.run_for(62000)
        assert page.evaluate('(k)=>JSON.parse(sessionStorage.getItem(k)).attempts', key) == 0, 'reset the retry budget after stable playback'
        print('Auto recovery verified: unavailable source, restored source, same position, three-reload limit, pause, stable reset')
        browser.close()


if __name__ == '__main__':
    main()
