"""Drop a real CDP socket without closing Chrome; use a clean, offline Wink fixture."""
import asyncio
import base64
import logging
from pathlib import Path
import subprocess
import tempfile

from playwright.async_api import async_playwright

import app
from connection import maintain_connection

SCRIPTS = ['programme-history.js', 'tv.js', 'guide.js', 'player-hud.js', 'viewing.js', 'playback-recovery.js', 'playback-health.js',
           'archive-core.js', 'stream-control.js', 'archive-buffer.js', 'player-audio.js']


class SocketProxy:
    def __init__(self, port):
        self.port = port
        self.writers = set()

    async def handle(self, reader, writer):
        remote_reader, remote_writer = await asyncio.open_connection('127.0.0.1', self.port)
        self.writers.update([writer, remote_writer])
        async def copy(src, dst):
            try:
                while data := await src.read(65536):
                    dst.write(data)
                    await dst.drain()
            except (OSError, ConnectionError):
                pass
            finally:
                dst.close()
        try:
            await asyncio.gather(copy(reader, remote_writer), copy(remote_reader, writer))
        finally:
            self.writers.difference_update([writer, remote_writer])

    def drop(self):
        for writer in list(self.writers):
            writer.close()


async def check(folder):
    logging.basicConfig(filename=folder/'test.log', level=logging.INFO, force=True, encoding='utf-8')
    sample = folder/'sample.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10',
                    '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(sample)],
                   check=True, creationflags=subprocess.CREATE_NO_WINDOW)
    media = base64.b64encode(sample.read_bytes()).decode('ascii')
    html = f'<body><div data-test="player"><video autoplay muted loop width="640" height="360" src="data:video/mp4;base64,{media}"></video></div></body>'
    source = '\n'.join((app.ROOT/name).read_text(encoding='utf-8') for name in SCRIPTS)
    tracker = app.ChromeProcess()
    async with async_playwright() as pw:
        owner = await pw.chromium.launch_persistent_context(str(folder/'profile'), channel='chrome', headless=True,
                    args=['--remote-debugging-port=0', '--autoplay-policy=no-user-gesture-required'])
        active = (folder/'profile'/'DevToolsActivePort').read_text().splitlines()
        proxy = SocketProxy(int(active[0]))
        server = await asyncio.start_server(proxy.handle, '127.0.0.1', 0)
        address = f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}{active[1]}'
        browsers = []
        async def session():
            async with async_playwright() as controller:
                browser = await controller.chromium.connect_over_cdp(address, timeout=10000)
                browsers.append(browser)
                await tracker.identify(browser)
                context = browser.contexts[0]
                await context.route('https://wink.ru/**', lambda route: route.fulfill(body=html, content_type='text/html'))
                if len(browsers) == 1:
                    await context.pages[0].goto('https://wink.ru/tv/test/player?program=123&start_time=1700000000')
                return await app.serve_browser(browser, source, f'test_{len(browsers)}')
        task = asyncio.create_task(maintain_connection(session, tracker.alive))
        try:
            async def ready(number):
                for _ in range(150):
                    if len(browsers) >= number:
                        page = next((p for p in browsers[-1].contexts[0].pages if '/tv/test/player' in p.url), None)
                        if page is None:
                            await asyncio.sleep(.1)
                            continue
                        try:
                            if await page.evaluate(f'window.__winkControllerSession==="test_{number}" && !!document.querySelector("#wink-tv-shell")'):
                                return page
                        except Exception:
                            pass
                    if task.done():
                        await task
                        raise AssertionError('Controller stopped before reconnection')
                    await asyncio.sleep(.1)
                raise AssertionError(f'Controller did not reconnect; connections={len(browsers)}\n' + (folder/'test.log').read_text(encoding='utf-8'))
            page = await ready(1)
            assert tracker.alive() is True
            await page.wait_for_function('document.querySelector("video").readyState>=2')
            await page.evaluate('''()=>{
                window.__originalVideo=document.querySelector('video');window.__originalShell=document.querySelector('#wink-tv-shell');
                const v=window.__originalVideo;v.volume=.42;v.pause();window.__reconnectToken=Math.random();
            }''')
            token = await page.evaluate('window.__reconnectToken')
            guide = await browsers[-1].contexts[0].new_page()
            await guide.goto('https://wink.ru/tv/test?wink_tv_guide=1')
            proxy.drop()
            page = await ready(2)
            assert await page.evaluate('window.__originalVideo===document.querySelector("video") && window.__originalShell===document.querySelector("#wink-tv-shell")')
            assert await page.evaluate('window.__reconnectToken') == token
            assert await page.evaluate('document.querySelector("video").paused && Math.abs(document.querySelector("video").volume-.42)<.001')
            assert await page.evaluate('__winkGuideCommand({action:"close"})') == {'ok': True}
            assert len(browsers[-1].contexts[0].pages) == 1, 'reconnect must reclaim the old guide window'
            await page.evaluate('__winkReportPlayback({event:"reconnect-fixture"})')
            await page.reload()
            await page.wait_for_function('window.__winkControllerSession==="test_2" && !!document.querySelector("#wink-tv-shell")')
            assert await page.evaluate('__winkGuideCommand({action:"close"})') == {'ok': True}
            await page.close()
            assert await asyncio.wait_for(task, 8) == 'last-window-closed'
            assert len(browsers) == 2
            logs = (folder/'test.log').read_text(encoding='utf-8')
            assert 'connection lost' in logs and 'test_2' in logs and 'last-window-closed' in logs
            print('Reconnect verified: real socket drop, same video and pause/volume, fresh bindings, navigation, normal close')
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            tracker.close()
            proxy.drop()
            server.close()
            await server.wait_closed()
            await owner.close()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='wink-reconnect-') as folder:
        try:
            asyncio.run(check(Path(folder)))
        finally:
            logging.shutdown()
