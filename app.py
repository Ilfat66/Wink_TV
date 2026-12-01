"""Chrome app window + a TV navigation layer; official Wink playback stays intact."""
import asyncio
import ctypes
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request

from playwright.async_api import async_playwright, Error as PlaywrightError

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ['LOCALAPPDATA']) / 'WinkTVBrowser'
DATA.mkdir(exist_ok=True)
logging.basicConfig(filename=DATA / 'app.log', level=logging.INFO,
                    format='%(asctime)s %(levelname)s %(message)s', encoding='utf-8')
PORT = 19227

def find_chrome():
    candidates = [Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe',
                  Path(os.environ.get('PROGRAMFILES(X86)', 'C:/Program Files (x86)')) / 'Google/Chrome/Application/chrome.exe',
                  Path(os.environ['LOCALAPPDATA']) / 'Google/Chrome/Application/chrome.exe']
    return next((p for p in candidates if p.exists()), None)

def self_test():
    from playwright._impl._driver import compute_driver_executable
    import guide_bridge
    node, driver = compute_driver_executable()
    resources = {name: (ROOT/name).is_file() for name in ['tv.js', 'guide.js', 'player-hud.js', 'viewing.js', 'playback-health.js', 'archive-core.js', 'stream-control.js', 'archive-buffer.js', 'player-audio.js']}
    node_version = subprocess.check_output([str(node), '--version'], creationflags=subprocess.CREATE_NO_WINDOW, text=True).strip()
    result = {'frozen': bool(getattr(sys, 'frozen', False)), 'resources': resources,
              'node': node_version, 'driver': Path(driver).is_file(), 'chrome': str(find_chrome()),
              'guide': hasattr(guide_bridge, 'GuideBridge')}
    (DATA/'self-test.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    return all(resources.values()) and result['driver'] and result['guide'] and bool(find_chrome())

def endpoint():
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json/version', timeout=1) as r:
            return json.load(r)
    except Exception:
        return None

async def main():
    mutex = ctypes.windll.kernel32.CreateMutexW(None, False, 'Local\\WinkTVBrowserApp')
    if ctypes.windll.kernel32.GetLastError() == 183:
        return
    chrome = find_chrome()
    if not chrome:
        raise RuntimeError('Google Chrome is not installed')
    if not endpoint():
        start_url = 'https://wink.ru/tv'
        last = DATA / 'resume-url.txt'
        if last.exists():
            candidate = last.read_text(encoding='utf-8').strip()
            if candidate.startswith('https://wink.ru/tv/'):
                start_url = candidate
            last.unlink()
        subprocess.Popen([str(chrome), '--app='+start_url,
                          f'--user-data-dir={DATA / "Profile"}',
                          f'--remote-debugging-port={PORT}',
                          '--remote-debugging-address=127.0.0.1',
                          '--no-first-run', '--no-default-browser-check',
                          '--autoplay-policy=no-user-gesture-required',
                          '--window-size=1440,900'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(120):
        if endpoint():
            break
        await asyncio.sleep(.5)
    else:
        raise RuntimeError('Chrome did not start its local connection')
    source = '\n'.join((ROOT / name).read_text(encoding='utf-8') for name in ['tv.js', 'guide.js', 'player-hud.js', 'viewing.js', 'playback-health.js', 'archive-core.js', 'stream-control.js', 'archive-buffer.js', 'player-audio.js'])
    async with async_playwright() as pw:
        browser = await pw.chromium.connect_over_cdp(f'http://127.0.0.1:{PORT}')
        context = browser.contexts[0]
        async def report_playback(source, state):
            if source['page'].url.startswith('https://wink.ru/'):
                logging.info('Playback %s', json.dumps(state, ensure_ascii=False))
        await context.expose_binding('__winkReportPlayback', report_playback)
        from guide_bridge import GuideBridge
        guide = GuideBridge(browser, context)
        guide_lock = asyncio.Lock()
        async def guide_command(source, payload):
            logging.info('Guide command: %s', payload.get('action'))
            try:
                async with guide_lock:
                    result = await asyncio.wait_for(guide.command(source, payload), timeout=25)
                    logging.info('Guide command completed: %s', payload.get('action'))
                    return result
            except Exception:
                logging.exception('Guide command failed')
                raise
        await context.expose_binding('__winkGuideCommand', guide_command)
        # Scope all injected code to Wink; never alter external login/payment pages.
        scoped = "if(location.hostname === 'wink.ru'){\n" + source + '\n}'
        await context.add_init_script(script=scoped)
        async def attach(page):
            try:
                if page.url.startswith('https://wink.ru/'):
                    await page.evaluate(scoped)
            except Exception:
                logging.exception('Could not attach TV interface')
        for page in context.pages:
            await attach(page)
        context.on('page', lambda page: page.on('domcontentloaded', lambda: asyncio.create_task(attach(page))))
        async def discover_players(page):
            try:
                if not page.url.startswith('https://wink.ru/') or 'wink_tv_guide' in page.url:
                    return
                ready = await page.evaluate("!!window.shaka?.Player && !!window.__winkAdoptArchive && (!window.__winkArchiveDiscoveryReady || performance.now()-(window.__winkLastDiscovery||0)>10000)")
                if not ready:
                    return
                session = await context.new_cdp_session(page)
                try:
                    proto = await session.send('Runtime.evaluate', {'expression': 'window.shaka.Player.prototype'})
                    objects = await session.send('Runtime.queryObjects', {'prototypeObjectId': proto['result']['objectId']})
                    await session.send('Runtime.callFunctionOn', {
                        'objectId': objects['objects']['objectId'],
                        'functionDeclaration': "function(){const active=this.filter(p=>p.getMediaElement());active.forEach(p=>{window.__winkAttachPlayer?.(p);window.__winkAdoptArchive(p)});window.__winkArchiveDiscoveryReady=active.length>0;window.__winkLastDiscovery=performance.now();}",
                    })
                    await session.send('Runtime.releaseObject', {'objectId': objects['objects']['objectId']})
                    await session.send('Runtime.releaseObject', {'objectId': proto['result']['objectId']})
                finally:
                    await session.detach()
            except PlaywrightError:
                pass
        logging.info('TV application started')
        try:
            while [p for p in context.pages if not p.is_closed() and p != guide.page]:
                for page in context.pages:
                    await discover_players(page)
                await asyncio.sleep(2)
            if guide.page and not guide.page.is_closed():
                await guide.page.close()
        except PlaywrightError as exc:
            if 'closed' not in str(exc).lower():
                raise
    ctypes.windll.kernel32.CloseHandle(mutex)

if __name__ == '__main__':
    try:
        if '--self-test' in sys.argv:
            sys.exit(0 if self_test() else 1)
        else:
            asyncio.run(main())
    except Exception:
        logging.exception('Application stopped')
        ctypes.windll.user32.MessageBoxW(None, 'Не удалось запустить Wink TV. Подробности: '+str(DATA/'app.log'), 'Wink TV', 16)
