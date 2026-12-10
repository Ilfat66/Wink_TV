"""Chrome app window + a TV navigation layer; official Wink playback stays intact."""
import asyncio
import ctypes
from ctypes import wintypes
import hashlib
import itertools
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
    from connection import maintain_connection
    node, driver = compute_driver_executable()
    resources = {name: (ROOT/name).is_file() for name in ['programme-history.js', 'tv.js', 'guide.js', 'player-hud.js', 'viewing.js', 'playback-recovery.js', 'playback-health.js', 'archive-core.js', 'stream-control.js', 'archive-buffer.js', 'player-audio.js']}
    node_version = subprocess.check_output([str(node), '--version'], creationflags=subprocess.CREATE_NO_WINDOW, text=True).strip()
    result = {'frozen': bool(getattr(sys, 'frozen', False)), 'resources': resources,
              'node': node_version, 'driver': Path(driver).is_file(), 'chrome': str(find_chrome()),
              'guide': hasattr(guide_bridge, 'GuideBridge'), 'reconnect': callable(maintain_connection)}
    (DATA/'self-test.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    return all(resources.values()) and result['driver'] and result['guide'] and result['reconnect'] and bool(find_chrome())

def endpoint():
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json/version', timeout=1) as r:
            return json.load(r)
    except Exception:
        return None

async def start_chrome():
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
    source = '\n'.join((ROOT / name).read_text(encoding='utf-8') for name in ['programme-history.js', 'tv.js', 'guide.js', 'player-hud.js', 'viewing.js', 'playback-recovery.js', 'playback-health.js', 'archive-core.js', 'stream-control.js', 'archive-buffer.js', 'player-audio.js'])
    return source


class ChromeProcess:
    def __init__(self):
        self.pid = None
        self.handle = None
        self.kernel = ctypes.windll.kernel32
        self.kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        self.kernel.OpenProcess.restype = wintypes.HANDLE
        self.kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        self.kernel.WaitForSingleObject.restype = wintypes.DWORD
        self.kernel.CloseHandle.argtypes = [wintypes.HANDLE]

    async def identify(self, browser):
        session = await browser.new_browser_cdp_session()
        try:
            processes = (await session.send('SystemInfo.getProcessInfo'))['processInfo']
            pid = next(p['id'] for p in processes if p['type'] == 'browser')
            if pid != self.pid:
                self.close()
                self.pid = pid
                self.handle = self.kernel.OpenProcess(0x00100000, False, pid)
                logging.info('Chrome process identified: pid=%s tracked=%s', pid, bool(self.handle))
        finally:
            await session.detach()

    def alive(self):
        if not self.handle:
            return None
        status = self.kernel.WaitForSingleObject(self.handle, 0)
        return False if status == 0 else True if status == 258 else None

    def close(self):
        if self.handle:
            self.kernel.CloseHandle(self.handle)
            self.handle = None


async def serve_browser(browser, source, connection_id):
    report_name = '__winkReportPlayback_' + connection_id
    guide_name = '__winkGuideCommand_' + connection_id
    context = browser.contexts[0]
    async def report_playback(source, state):
        if source['page'].url.startswith('https://wink.ru/'):
            logging.info('Playback %s', json.dumps(state, ensure_ascii=False))
    await asyncio.wait_for(context.expose_binding(report_name, report_playback), 10)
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
    await asyncio.wait_for(context.expose_binding(guide_name, guide_command), 10)
    # Scope all injected code to Wink; never alter external login/payment pages.
    assets = hashlib.sha256(source.encode('utf-8')).hexdigest()
    aliases = f"window.__winkReportPlayback=window[{json.dumps(report_name)}];window.__winkGuideCommand=window[{json.dumps(guide_name)}];window.__winkControllerSession={json.dumps(connection_id)};"
    scoped = "if(location.hostname === 'wink.ru'){\n" + aliases + f"\nif(window.__winkControllerAssets!=={json.dumps(assets)}){{\n" + source + f"\nwindow.__winkControllerAssets={json.dumps(assets)};}}\n}}"
    await asyncio.wait_for(context.add_init_script(script=scoped), 10)
    async def attach(page):
        try:
            if page.url.startswith('https://wink.ru/'):
                await asyncio.wait_for(page.evaluate(scoped), 10)
        except Exception:
            logging.exception('Could not attach TV interface')
    for page in context.pages:
        await attach(page)
    tasks = set()
    def schedule_attach(page):
        task = asyncio.create_task(attach(page))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
    def page_opened(page):
        page.on('domcontentloaded', lambda: schedule_attach(page))
        schedule_attach(page)
    context.on('page', page_opened)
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
        except PlaywrightError as exc:
            if not browser.is_connected():
                raise
            if 'Execution context was destroyed' not in str(exc) and 'closed' not in str(exc).lower():
                logging.warning('Player discovery failed: %s', exc)
    logging.info('Controller connected: session=%s pages=%s', connection_id, len(context.pages))
    heartbeat = 0
    try:
        while True:
            if not browser.is_connected():
                raise ConnectionError('Chrome CDP disconnected')
            pages = [p for p in context.pages if not p.is_closed() and p != guide.page]
            if not pages:
                # Allow a target replacement to settle before treating it as a user close.
                await asyncio.sleep(1)
                if not browser.is_connected():
                    raise ConnectionError('Chrome CDP disconnected while checking windows')
                if [p for p in context.pages if not p.is_closed() and p != guide.page]:
                    continue
                if guide.page and not guide.page.is_closed():
                    await guide.page.close()
                return 'last-window-closed'
            for page in pages:
                await asyncio.wait_for(discover_players(page), 10)
            if time.monotonic() - heartbeat >= 60:
                logging.info('Controller heartbeat: pid=%s session=%s pages=%s', os.getpid(), connection_id, len(pages))
                heartbeat = time.monotonic()
            await asyncio.sleep(2)
    finally:
        context.remove_listener('page', page_opened)
        for task in list(tasks):
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        logging.info('Controller session cleanup: session=%s connected=%s', connection_id, browser.is_connected())


async def main():
    from connection import maintain_connection
    kernel = ctypes.windll.kernel32
    kernel.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
    kernel.CreateMutexW.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    mutex = kernel.CreateMutexW(None, False, 'Local\\WinkTVBrowserApp')
    if not mutex:
        raise ctypes.WinError()
    if kernel.GetLastError() == 183:
        kernel.CloseHandle(mutex)
        return 'already-running'
    tracker = ChromeProcess()
    try:
        source = await start_chrome()
        loop = asyncio.get_running_loop()
        def unhandled(loop, context):
            exc = context.get('exception')
            logging.error('Unhandled controller task: %s', context.get('message'),
                          exc_info=(type(exc), exc, exc.__traceback__) if exc else None)
        loop.set_exception_handler(unhandled)
        counter = itertools.count(1)
        async def session():
            connection_id = f'{os.getpid()}_{next(counter)}'
            logging.info('Controller connecting: session=%s', connection_id)
            # A failed Playwright driver needs a fresh process as well as a fresh CDP socket.
            async with async_playwright() as pw:
                browser = await pw.chromium.connect_over_cdp(f'http://127.0.0.1:{PORT}', timeout=10000)
                await asyncio.wait_for(tracker.identify(browser), 10)
                return await serve_browser(browser, source, connection_id)
        return await maintain_connection(session, tracker.alive)
    finally:
        tracker.close()
        kernel.CloseHandle(mutex)


if __name__ == '__main__':
    reason = 'starting'
    logging.info('Controller process started: pid=%s frozen=%s', os.getpid(), bool(getattr(sys, 'frozen', False)))
    try:
        if '--self-test' in sys.argv:
            reason = 'self-test'
            sys.exit(0 if self_test() else 1)
        reason = asyncio.run(main())
    except KeyboardInterrupt:
        reason = 'keyboard-interrupt'
    except Exception:
        reason = 'fatal-error'
        logging.exception('Application stopped: pid=%s reason=%s', os.getpid(), reason)
        ctypes.windll.user32.MessageBoxW(None, 'Не удалось запустить Wink TV. Подробности: '+str(DATA/'app.log'), 'Wink TV', 16)
    finally:
        logging.info('Controller process exiting: pid=%s reason=%s', os.getpid(), reason)
        logging.shutdown()
