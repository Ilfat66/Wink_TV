"""Exercise the audio controls in an isolated Chrome profile, without the Wink account."""
import functools
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import threading

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

def main():
    with tempfile.TemporaryDirectory(prefix='wink-ui-check-') as folder:
        fixture = Path(folder)
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=10',
                        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '2', '-c:v', 'libx264',
                        '-c:a', 'aac', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(fixture/'sample.mp4')],
                       check=True, creationflags=subprocess.CREATE_NO_WINDOW)
        (fixture/'audio.js').write_bytes((ROOT/'player-audio.js').read_bytes())
        (fixture/'index.html').write_text('''<!doctype html><meta charset="utf-8">
<div data-test="player"><video width="640" height="360" autoplay muted loop src="sample.mp4"></video></div>
<div id="wink-tv-timeline"></div><script>
document.querySelector('#wink-tv-timeline').attachShadow({mode:'open'}).innerHTML='<div class="hud"></div>';
window.__winkShowTimeline=()=>{};window.__winkRevealControls=()=>{};
document.addEventListener('keydown',e=>{
  const v=document.querySelector('video');
  if(e.code==='Space'){e.preventDefault();v.pause()}
  if(e.code==='ArrowRight')v.currentTime+=1;
});
</script><script src="audio.js"></script>''', encoding='utf-8')
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=folder))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='chrome', headless=True)
                page = browser.new_page(viewport={'width': 1100, 'height': 750})
                page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
                page.wait_for_function("document.querySelector('video').readyState>=2")
                mute = page.locator('.wink-audio-controls .mute')
                mute.wait_for(state='visible')
                mute.click()
                page.wait_for_function("!document.querySelector('video').muted")
                slider = page.locator('.wink-audio-controls input')
                slider.evaluate("e=>{e.value='37';e.dispatchEvent(new Event('input',{bubbles:true}))}")
                page.wait_for_function("Math.abs(document.querySelector('video').volume-.37)<.001")
                page.locator('video').click()
                page.keyboard.press('KeyM')
                page.wait_for_function("document.querySelector('video').muted")
                page.keyboard.press('KeyM')
                page.wait_for_function("!document.querySelector('video').muted")
                page.reload()
                page.wait_for_function("document.querySelector('video').readyState>=2 && !document.querySelector('video').muted && Math.abs(document.querySelector('video').volume-.37)<.001")
                button = page.locator('.wink-audio-controls .playback')
                if page.locator('video').evaluate('(v)=>v.paused'):
                    button.click()
                page.wait_for_function("!document.querySelector('video').paused")
                mute.focus()
                page.keyboard.press('Space')
                page.wait_for_function("document.querySelector('video').muted && !document.querySelector('video').paused")
                page.keyboard.press('Space')
                page.wait_for_function("!document.querySelector('video').muted && !document.querySelector('video').paused")
                slider.focus()
                slider.press('ArrowRight')
                page.wait_for_function("Math.abs(document.querySelector('video').volume-.38)<.001")
                button.click()
                page.wait_for_function("document.querySelector('video').paused")
                button.click()
                page.wait_for_function("!document.querySelector('video').paused")
                page.locator('.wink-audio-controls .fullscreen').click()
                page.wait_for_function('!!document.fullscreenElement')
                page.locator('.wink-audio-controls .fullscreen').click()
                page.wait_for_function('!document.fullscreenElement')
                print(json.dumps({'visibleAudioControls': True, 'muteKey': True, 'volumePersisted': True,
                                  'pauseResume': True, 'focusedControlKeys': True, 'fullscreen': True}))
                browser.close()
        finally:
            server.shutdown()

if __name__ == '__main__':
    main()
