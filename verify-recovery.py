"""Verify programme recovery after Wink removes its query, in an isolated Chrome."""
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
BASE = 'http://127.0.0.1:19229/tv/test/player'
FAKE_VIDEO = '''
const media={readyState:4,seeking:false,currentTime:754.25,paused:true,
  muted:false,volume:.6,playbackRate:1,networkState:2,buffered:{length:0}};
window.__winkGetVideo=()=>media;
window.__winkArchiveTimeline=()=>({now:1700000754.25});
'''


def recover(page):
    with page.expect_navigation(wait_until='domcontentloaded'):
        page.evaluate('__winkRecoverPlayback()')
    query = parse_qs(urlsplit(page.url).query)
    assert query['program'] == ['123'] and query['start_time'] == ['1700000000'], page.url
    assert parse_qs(urlsplit(page.url).fragment)['wink_resume'] == ['1700000754'], page.url


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page()
        page.route(BASE + '**', lambda route: route.fulfill(body='<!doctype html><title>Recovery fixture</title><body>Fixture</body>', content_type='text/html'))
        page.add_init_script((ROOT/'archive-core.js').read_text(encoding='utf-8') + '\n' + FAKE_VIDEO + '\n' + (ROOT/'playback-health.js').read_text(encoding='utf-8'))
        page.goto(BASE + '?program=123&start_time=1700000000')
        page.wait_for_function('!!window.__winkRecoverPlayback')
        page.evaluate('history.replaceState(null,"",location.pathname)')
        recover(page)
        # A reload of the already damaged URL must also recover from session context.
        page.goto(BASE + '#wink_resume=1700000754')
        page.wait_for_function('!!window.__winkRecoverPlayback')
        recover(page)
        print('Recovery checks passed: removed query, saved programme context, exact position')
        browser.close()


if __name__ == '__main__':
    main()
