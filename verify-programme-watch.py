"""Direct native/custom guide launch and durable, programme-specific resume."""
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
URL = 'https://wink.ru/tv/test/player?program=123&start_time=1700000000'
HTML = '''<!doctype html><body>
<button data-test="telecast-epg" style="position:absolute;right:20px;top:420px">
<img alt="Test programme">12:00 Test programme</button>
<script>document.querySelector('button').onclick=()=>{
document.querySelector('[data-test="telecast-epg-tooltip"]')?.remove();
const tip=document.createElement('div');tip.dataset.test='telecast-epg-tooltip';
tip.innerHTML='Test programme <a style="position:absolute;top:1400px" href="/tv/test/player?program=123&start_time=1700000000">Watch</a>';
document.body.append(tip)};
// Match Wink's real outside-mouseup dismissal. Removing the detached action
// before click used to prevent navigation despite the button being visible.
document.addEventListener('mouseup',e=>{
 const tip=document.querySelector('[data-test="telecast-epg-tooltip"]');
 if(tip&&!tip.contains(e.target))tip.remove();
},true);</script>'''

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    context = browser.new_context(viewport={'width':1000, 'height':600})
    page = context.new_page()
    page.route('https://wink.ru/**', lambda r:r.fulfill(body=HTML, content_type='text/html'))
    for name in ['programme-history.js', 'guide.js']:
        page.add_init_script((ROOT/name).read_text(encoding='utf-8'))
    page.goto(URL)
    page.evaluate('''() => {
      __winkProgrammeHistory.save(localStorage,location.href,1700000754.25);
      if(__winkProgrammeHistory.position(localStorage,location.href.replace('program=123','program=456')))throw Error('wrong programme');
      if(__winkProgrammeHistory.position(localStorage,location.href.replace('/test/','/other/')))throw Error('wrong channel');
    }''')
    # Reopen a tab: no sessionStorage, but persistent history must still resume.
    second=page.context.new_page()
    second.route('https://wink.ru/**',lambda r:r.fulfill(body=HTML,content_type='text/html'))
    for name in ['programme-history.js', 'guide.js']:
        second.add_init_script((ROOT/name).read_text(encoding='utf-8'))
    second.goto(URL)
    second.locator('[data-test="telecast-epg"]').click()
    action=second.locator('#wink-programme-watch')
    action.wait_for()
    assert 'Продолжить' in action.inner_text()
    box=action.bounding_box()
    assert box['y']>=0 and box['y']+box['height']<=600
    action.click()
    second.wait_for_function("location.hash.includes('wink_resume=1700000754')")
    assert parse_qs(urlsplit(second.url).query)['program']==['123']
    # Our own right-hand list must also use the official link and same resume.
    second.evaluate('''() => {window.__winkGuideCommand=async p=>p.action==='watch'?{url:location.href.split('#')[0]}:{channel:'Test',days:[],programmes:[{key:'one',time:'12:00',name:'Test programme',disabled:false}]}}''')
    second.evaluate('__winkOpenGuide()')
    second.locator('#wink-tv-guide .item').click()
    second.wait_for_function("location.hash.includes('wink_resume=1700000754')")
    # Missing history starts at the official URL, without a stale resume hash.
    assert second.evaluate("__winkProgrammeHistory.resumeUrl(localStorage,'https://wink.ru/tv/test/player?program=456&start_time=1700000000')")==URL.replace('123','456')
    print('Programme watch checks passed: visible native action, direct custom action, persistent exact resume, identity isolation')
    browser.close()
