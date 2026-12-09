"""Guide commands use the official rendered Wink UI, not private APIs."""
from urllib.parse import urlparse, urljoin, parse_qs

class GuideBridge:
    def __init__(self, browser, context):
        self.browser, self.context = browser, context
        self.page = None
        self.channel = None
        self.entries = {}
        # A detached controller may have left its minimized guide window open.
        for page in context.pages:
            url = urlparse(page.url)
            if url.hostname == 'wink.ru' and parse_qs(url.query).get('wink_tv_guide') == ['1']:
                self.page, self.channel = page, url.path
                break

    async def command(self, source, payload):
        if urlparse(source['page'].url).hostname != 'wink.ru':
            raise ValueError('Guide commands are restricted to wink.ru')
        action = payload.get('action')
        if action == 'close':
            if self.page and not self.page.is_closed(): await self.page.close()
            self.page = None
            return {'ok': True}
        if action == 'open':
            path = payload.get('path', '')
            if not path.startswith('/tv/') or len(path.strip('/').split('/')) != 2 or any(c in path for c in '?#\\'):
                raise ValueError('Invalid channel path')
            if not self.page or self.page.is_closed():
                before = set(self.context.pages)
                await (await self.browser.new_browser_cdp_session()).send('Target.createTarget', {
                    'url': 'about:blank', 'background': True,
                    'newWindow': True, 'windowState': 'minimized'})
                for _ in range(40):
                    added = [p for p in self.context.pages if p not in before]
                    if added:
                        self.page = added[-1]
                        break
                    await source['page'].wait_for_timeout(100)
                else: raise RuntimeError('Could not create the guide window')
            if self.channel != path or not self.page.url.startswith('https://wink.ru'+path):
                await self.page.goto('https://wink.ru'+path+'?wink_tv_guide=1', wait_until='domcontentloaded')
                self.channel = path
                await self.page.locator('[data-test="telecast-day-switcher"] input').first.wait_for(state='attached', timeout=20000)
                # Wink's broadcast region can already be on the next calendar day.
                # Default to today's calendar date on this PC, not the site's "today" label.
                await self.page.locator('[data-test="telecast-day-switcher"]').evaluate('''e=>{
                    const now=new Date();const date=String(now.getDate()).padStart(2,'0')+'.'+String(now.getMonth()+1).padStart(2,'0');
                    const label=[...e.querySelectorAll('label')].find(x=>x.innerText.includes(date));
                    if(label&&!label.querySelector('input')?.checked)label.querySelector('input')?.click();
                }''')
                await self.page.wait_for_timeout(800)
            await self.page.locator('[data-test="telecast-epg"], [data-test="telecast-epg-disabled"]').first.wait_for(timeout=20000)
            return await self.snapshot()
        if not self.page or self.page.is_closed(): raise RuntimeError('Open the guide first')
        if action == 'day':
            for radio in await self.page.locator('[data-test="telecast-day-switcher"] input').all():
                if await radio.get_attribute('value') == str(payload.get('value')):
                    await radio.evaluate('(e)=>e.click()')
                    await self.page.wait_for_timeout(900)
                    for _ in range(20):
                        if await self.page.locator('[data-test="telecast-epg"], [data-test="telecast-epg-disabled"]').count(): break
                        await self.page.wait_for_timeout(250)
                    return await self.snapshot()
            raise ValueError('Day is not available in Wink')
        if action == 'watch':
            if not self.entries:
                await self.snapshot()
            entry = self.entries.get(str(payload.get('key')))
            if not entry or entry['disabled']: raise ValueError('Programme is unavailable')
            await self.page.locator('[data-test="telecast-list"]').evaluate('''(e,y)=>{
                e.style.setProperty('scroll-behavior','auto','important');
                e.scrollTo({top:y,behavior:'instant'});e.dispatchEvent(new Event('scroll'))}''', entry['scroll'])
            await self.page.wait_for_timeout(400)
            selected = None
            for candidate in await self.page.locator('[data-test="telecast-epg"], [data-test="telecast-epg-disabled"]').all():
                info = await candidate.evaluate(r'''e=>({name:e.querySelector('img')?.alt,
                    time:e.querySelector('[data-test="telecast-epg-content"]')?.innerText.match(/\d{2}:\d{2}/)?.[0],
                    index:e.closest('[data-index]')?.dataset.index})''')
                if info['name'] == entry['name'] and info['time'] == entry['time']:
                    selected = candidate
                    break
            if selected is None: raise RuntimeError('Programme list changed. Reopen the guide.')
            close = self.page.locator('[data-test="telecast-epg-tooltip-close"]')
            if await close.count(): await close.first.click()
            await selected.click()
            link = self.page.locator('[data-test="telecast-epg-tooltip"] a[href*="/player"]')
            await link.wait_for(timeout=8000)
            url = urljoin('https://wink.ru', await link.get_attribute('href'))
            if urlparse(url).hostname != 'wink.ru' or '/player' not in urlparse(url).path:
                raise ValueError('Invalid playback link')
            return {'url': url}
        raise ValueError('Unknown guide command')

    async def snapshot(self):
        days = await self.page.locator('[data-test="telecast-day-switcher"] label').evaluate_all(r'''es=>es.map(e=>{
          const now=new Date();const today=String(now.getDate()).padStart(2,'0')+'.'+String(now.getMonth()+1).padStart(2,'0');
          const date=e.innerText.match(/\d{2}\.\d{2}/)?.[0];
          let label=e.innerText;
          if(date===today)label='Сегодня, '+date;
          else if(date&&/сегодня/i.test(label)){
            const [d,m]=date.split('.').map(Number);const weekday=['вс','пн','вт','ср','чт','пт','сб'][new Date(now.getFullYear(),m-1,d).getDay()];label=weekday+', '+date;
          }
          return {label,value:e.querySelector('input')?.value,selected:e.querySelector('input')?.checked};
        })''')
        listing = self.page.locator('[data-test="telecast-list"]')
        await listing.evaluate("e=>e.style.setProperty('scroll-behavior','auto','important')")
        self.entries = {}
        # Wink initially scrolls to the live programme after React mounts.
        # Wait for that initial action, then reset instantly before reading virtual rows.
        await self.page.wait_for_timeout(500)
        for _ in range(3):
            await listing.evaluate("e=>{e.scrollTo({top:0,behavior:'instant'});e.dispatchEvent(new Event('scroll'))}")
            await self.page.wait_for_timeout(250)
            if await listing.evaluate('e=>e.scrollTop') < 2: break
        for _ in range(45):
            rows = await self.page.locator('[data-test="telecast-epg"], [data-test="telecast-epg-disabled"]').evaluate_all(r'''es=>es.map(e=>({
              raw:e.innerText, name:e.querySelector('img')?.alt||e.innerText,
              time:e.querySelector('[data-test="telecast-epg-content"]')?.innerText.match(/\d{2}:\d{2}/)?.[0]||'',
              index:e.closest('[data-index]')?.dataset.index,
              disabled:e.disabled||e.dataset.test==='telecast-epg-disabled',scroll:document.querySelector('[data-test="telecast-list"]').scrollTop}))''')
            for row in rows:
                key = row['index'] if row['index'] is not None else row['time']+'|'+row['name']
                row['key'] = key
                self.entries.setdefault(key, row)
            state = await listing.evaluate('(e)=>({top:e.scrollTop,height:e.clientHeight,total:e.scrollHeight})')
            if state['top']+state['height'] >= state['total']-3: break
            await listing.evaluate("e=>{e.scrollTo({top:e.scrollTop+Math.max(100,e.clientHeight-80),behavior:'instant'});e.dispatchEvent(new Event('scroll'))}")
            await self.page.wait_for_timeout(220)
        return {'days': days, 'programmes': list(self.entries.values()),
                'channel': await self.page.locator('[data-test="channel-name"]').inner_text()}
