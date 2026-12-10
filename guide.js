(function initGuide(){
  if(window.top!==window||new URLSearchParams(location.search).has('wink_tv_guide'))return;
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',initGuide,{once:true});return}
  window.__winkGuideDispose?.();
  const abort=new AbortController();
  let nativeButton=null,pendingRow=null;
  const resume=href=>window.__winkProgrammeHistory?.resumeUrl(localStorage,href,sessionStorage)||href;
  const saved=href=>window.__winkProgrammeHistory?.position(localStorage,href,sessionStorage);
  const clearNative=()=>{nativeButton?.remove();nativeButton=null;pendingRow=null};
  // Wink dismisses its tooltip on an outside mouseup, before click is emitted.
  // Our detached action belongs to that tooltip: keep its pointer sequence local.
  for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click']){
    window.addEventListener(type,e=>{
      if(!nativeButton||!e.composedPath().includes(nativeButton))return;
      e.stopImmediatePropagation();
      if(type==='click'){e.preventDefault();location.assign(resume(nativeButton.dataset.href))}
    },{capture:true,signal:abort.signal,passive:false});
  }
  const observer=new MutationObserver(()=>{
    if(nativeButton&&!document.querySelector('[data-test="telecast-epg-tooltip"]')){clearNative();return}
    if(!pendingRow||nativeButton)return;
    const tooltip=document.querySelector('[data-test="telecast-epg-tooltip"]');
    const link=tooltip?.querySelector('a[href*="/player"]');
    const name=pendingRow.querySelector('img')?.alt;
    if(!link||name&&!tooltip.innerText.includes(name))return;
    const href=link.href;if(!window.__winkProgrammeHistory?.identity(href))return;
    const r=pendingRow.getBoundingClientRect();
    nativeButton=document.createElement('button');nativeButton.id='wink-programme-watch';
    nativeButton.dataset.href=href;
    nativeButton.textContent=saved(href)?'▶ Продолжить':'▶ Смотреть';
    nativeButton.style.cssText='position:fixed;z-index:2147483300;right:24px;max-width:calc(100vw - 48px);padding:14px 24px;border:2px solid #ffab75;border-radius:10px;background:#c5521e;color:white;font:18px Arial;cursor:pointer;box-shadow:0 6px 24px #000b';
    nativeButton.style.top=Math.max(16,Math.min(innerHeight-80,r.bottom-4))+'px';
    document.documentElement.append(nativeButton);
  });
  observer.observe(document.documentElement,{childList:true,subtree:true});
  document.addEventListener('click',e=>{
    if(e.composedPath().includes(nativeButton))return;
    const row=e.target.closest?.('[data-test="telecast-epg"]');
    clearNative();
    if(row&&!row.disabled)pendingRow=row;
  },{capture:true,signal:abort.signal});
  document.addEventListener('scroll',clearNative,{capture:true,signal:abort.signal});
  window.addEventListener('resize',clearNative,{signal:abort.signal});
  let overlay=null;
  window.__winkGuideDispose=()=>{abort.abort();observer.disconnect();clearNative();overlay?.remove();delete window.__winkOpenGuide};
  window.__winkOpenGuide=async()=>{
    if(overlay){overlay.shadowRoot.querySelector('button')?.click();return}
    const path=location.pathname.replace(/\/player\/?$/,'');
    if(!/^\/tv\/[^/]+\/?$/.test(path)){alert('Сначала откройте канал.');return}
    overlay=document.createElement('div');overlay.id='wink-tv-guide';
    const root=overlay.attachShadow({mode:'open'});
    root.innerHTML=`<style>
      :host{position:fixed;right:0;top:0;bottom:0;width:min(740px,calc(100vw - 190px));z-index:2147483100;box-shadow:-30px 0 80px #000a;background:#151a25;color:white;font:17px Arial,sans-serif}
      *{box-sizing:border-box}header{display:flex;justify-content:space-between;align-items:center;padding:20px 24px;border-bottom:1px solid #394052}
      strong{font-size:25px}button{background:#283247;color:white;border:0;border-radius:10px;padding:13px 18px;font:inherit;cursor:pointer}button:focus-visible{outline:3px solid #ff7b2b}button:hover{background:#3a4b68}button:disabled{opacity:.45;cursor:default}
      .days{display:flex;gap:8px;overflow:auto;padding:18px}.days button{white-space:nowrap}.days .selected{background:#c5521e}.list{height:calc(100dvh - 220px);overflow:auto;padding:0 18px 30px;display:flex;flex-direction:column;gap:10px}
      .item{display:flex;gap:18px;text-align:left;align-items:center;flex-shrink:0;padding:18px}.time{color:#ffb38b;font-size:21px;font-weight:bold;min-width:62px}.name{font-size:19px;line-height:1.4}.status{color:#b8c1d4;padding:8px 24px;min-height:36px;font-size:14px}
    </style><header><strong>Программа и архив</strong><button class="close">Закрыть ×</button></header><div class="days"></div><div class="status">Загружаем программу. Просмотр продолжается…</div><div class="list"></div>`;
    document.documentElement.append(overlay);
    const status=root.querySelector('.status');
    const command=async(payload)=>{
      if(!window.__winkGuideCommand)throw Error('Перезапустите приложение для включения программы передач.');
      return await Promise.race([
        window.__winkGuideCommand(payload),
        new Promise((_,reject)=>setTimeout(()=>reject(Error('Загрузка не завершилась за 30 секунд. Закройте панель и попробуйте снова.')),30000))
      ]);
    };
    root.querySelector('.close').onclick=()=>{overlay?.remove();overlay=null;command({action:'close'}).catch(()=>{})};
    const show=async(payload)=>{
      status.textContent='Загружаем программу. Просмотр продолжается…';
      try{
        const data=await command(payload);if(!overlay)return;
        root.querySelector('strong').textContent=data.channel+' · программа';
        const days=root.querySelector('.days');days.replaceChildren();
        for(const day of data.days){const b=document.createElement('button');b.textContent=day.label;b.className=day.selected?'selected':'';b.onclick=()=>show({action:'day',value:day.value});days.append(b)}
        const list=root.querySelector('.list');list.replaceChildren();
        for(const programme of data.programmes){
          const b=document.createElement('button');b.className='item';b.disabled=programme.disabled;
          const time=document.createElement('span');time.className='time';time.textContent=programme.time;
          const name=document.createElement('span');name.className='name';name.textContent=programme.name;name.style.flex='1';
          const action=document.createElement('span');action.textContent='▶ Смотреть';action.style.cssText='white-space:nowrap;font-size:15px;background:#c5521e;padding:10px;border-radius:8px';b.append(time,name,action);
          b.onclick=async()=>{status.textContent='Открываем передачу…';b.disabled=true;try{const result=await command({action:'watch',key:programme.key});location.assign(resume(result.url))}catch(e){status.textContent=e.message;b.disabled=false}};
          list.append(b);
        }
        status.textContent=data.programmes.length?'Выберите передачу — архив откроется сразу. Серые передачи недоступны для запуска.':'На выбранный день Wink не предоставил программу.';
      }catch(e){status.textContent=e.message}
    };
    await show({action:'open',path});
  };
})();
