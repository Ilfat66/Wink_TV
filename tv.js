(function boot() {
  if (window.top !== window || new URLSearchParams(location.search).has('wink_tv_guide')) return;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, {once:true});
    return;
  }
  if (window.__winkTV) return;
  window.__winkTV = true;
  const host = document.createElement('div'); host.id = 'wink-tv-shell';
  const root = host.attachShadow({mode:'open'});
  const style = document.createElement('style');
  style.textContent = `
  :host{font:16px Arial,sans-serif;color:#f4f5fa;--accent:#ff6b27}
  *{box-sizing:border-box}button,input{font:inherit}button{cursor:pointer;color:inherit}
  nav{position:fixed;left:0;top:0;bottom:0;width:190px;background:#101219;z-index:2147483000;padding:30px 14px;display:flex;flex-direction:column;gap:10px;border-right:1px solid #292c36}
  .brand{font-size:30px;font-weight:800;margin:0 12px 30px}.brand span{color:var(--accent)}
  nav button{background:transparent;border:0;border-radius:12px;padding:16px 14px;text-align:left;font-weight:600}
  nav button:hover,nav button.active{background:#282d3b}nav .bottom{margin-top:auto}
  button:focus-visible,input:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
  main{position:fixed;inset:0 0 0 190px;z-index:2147482999;background:radial-gradient(ellipse at top right,#242332,#12141b 60%);overflow:auto;padding:40px}
  main[hidden]{display:none}.eyebrow{color:#ff9c6d;font-size:13px;letter-spacing:3px}h1{font-size:38px;margin:12px 0 8px}.sub{color:#a5aabb;margin:0 0 28px}
  main.overlay{left:auto;width:min(900px,calc(100vw - 190px));background:#141821f7;border-left:1px solid #484e60;box-shadow:-30px 0 70px #0009}
  .close-list{float:right;background:#333a4c;border:0;border-radius:10px;padding:12px 20px}.brand{white-space:nowrap;font-size:25px}
  .tools{display:flex;align-items:center;gap:16px;margin-bottom:28px}input{background:#222632;border:1px solid #424757;border-radius:12px;padding:15px 18px;color:white;width:min(500px,80%)}
  .count{color:#a5aabb}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:22px}
  .card{background:#20242f;border:1px solid #333846;border-radius:16px;overflow:hidden;position:relative;transition:transform .15s}.card:hover{transform:translateY(-3px)}
  .watch{width:100%;display:block;text-align:left;background:none;border:0;padding:0}.picture{height:120px;background:#171a23;display:flex;align-items:center;justify-content:center;padding:20px}.picture img{max-width:100%;max-height:80px;object-fit:contain}
  .info{padding:18px;min-height:105px}.name{font-size:20px;font-weight:700;padding-right:24px}.program{font-size:14px;line-height:1.5;color:#b5bac9;margin-top:9px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .star{position:absolute;right:10px;top:130px;background:#313644;border:0;border-radius:8px;width:32px;height:32px;font-size:22px}.star.saved{color:#ff9a54}
  .empty{padding:40px 0;color:#b5bac9}.hint{font-size:12px;line-height:1.7;color:#8e95a8;padding:10px}.toast{position:fixed;right:24px;bottom:24px;background:#303646;padding:15px 22px;border-radius:12px;z-index:2147483001}
  @media(max-width:950px){nav{width:160px;padding:20px 10px}main{left:160px;padding:25px}.brand{font-size:25px}.grid{grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}}
  `;
  root.append(style);
  const nav = document.createElement('nav');
  nav.innerHTML = '<div class="brand">wink<span> / TV</span></div>';
  const scene=document.createElement('main'); scene.hidden=true;
  let favoritesOnly=false, nativeMode=false, drawer=false, catalog=[], saved=new Set();
  try { saved=new Set(JSON.parse(localStorage.getItem('wink-tv-favorites')||'[]')); } catch {}
  try { catalog=JSON.parse(localStorage.getItem('wink-tv-catalog')||'[]'); } catch {}
  const toast=(text)=>{const el=document.createElement('div');el.className='toast';el.textContent=text;root.append(el);setTimeout(()=>el.remove(),3500)};
  function button(text,fn,cls=''){const b=document.createElement('button');b.textContent=text;b.className=cls;b.onclick=fn;nav.append(b);return b}
  const channels=button('▦  ТВ-каналы',()=>{nativeMode=false;favoritesOnly=false;if(location.pathname.includes('/player')&&catalog.length){drawer=!drawer;render()}else if(location.pathname==='/tv')render();else location.assign('/tv')});
  button('☆  Избранное',()=>{nativeMode=false;favoritesOnly=true;if(location.pathname==='/tv')render();else {sessionStorage.setItem('wink-tv-open-favorites','1');location.assign('/tv')}});
  button('⌂  Главная',()=>location.assign('/'));
  button('▶  Фильмы',()=>location.assign('/movies'));
  button('◷  Архив / программа',()=>{
    drawer=false;
    render();
    if(window.__winkOpenGuide)window.__winkOpenGuide();
    else toast('Телепрограмма ещё загружается. Попробуйте снова.');
  });
  button('⏯  Пауза / продолжить',()=>{if(window.__winkTogglePlayback){void window.__winkTogglePlayback();return}const play=document.querySelector('[data-test="player-control-play-pause"]');if(play)play.click();else toast('Сначала откройте канал')});
  button('●  Прямой эфир',()=>{if(location.pathname.includes('/player'))location.assign(location.pathname);else document.querySelector('[data-test="channel-detail-buttons-actions"]')?.click()});
  button('☰  Обычный сайт',()=>{nativeMode=!nativeMode;drawer=false;render();toast(nativeMode?'Показан исходный сайт Wink':'ТВ-вид включён')});
  button('Войти / профиль',()=>{
    nativeMode=true;render();
    const entry=[...document.querySelectorAll('button,a')].find(e=>/^(Вход\s*\|\s*Регистрация|Войти)$/.test(e.textContent.trim()));
    if(entry)entry.click();else toast('Профиль доступен в верхней части сайта Wink');
  });
  button('⛶  Полный экран',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{toast('Для полного экрана нажмите F11')}},'bottom');
  const hint=document.createElement('div');hint.className='hint';hint.textContent='PgUp / PgDn — перемотка\n↓ — обычный просмотр\nEnter — открыть\nF11 — полный экран';hint.style.whiteSpace='pre-line';nav.append(hint);
  root.append(nav,scene);
  function mount(){if(!host.isConnected)document.documentElement.append(host)}
  const pageStyle=document.createElement('style');pageStyle.textContent=`
    :root{--wink-sidebar:190px}html{scroll-padding-top:20px;overflow-x:hidden}
    body{margin-left:var(--wink-sidebar)!important;width:calc(100% - var(--wink-sidebar))!important;min-width:0!important}
    [data-test="channel-player"]{position:fixed!important;left:var(--wink-sidebar)!important;right:0!important;top:0!important;bottom:0!important;width:calc(100vw - var(--wink-sidebar))!important;height:100dvh!important;min-width:0!important;overflow:hidden!important}
    [data-test="channel-player"] [data-test="player"]{width:100%!important;height:100%!important;min-width:0!important;top:0!important;left:0!important}
    [data-test="channel-player"] video{width:100%!important;height:100%!important;object-fit:contain!important}
    [data-test="channel-player"] [data-test="player-controls"]{width:100%!important;max-width:100%!important;height:100%!important}
    [data-test="panel-tv-list"]{max-width:min(440px,45vw)!important}
    [data-test="player"]:fullscreen{width:100vw!important;height:100dvh!important}
    @media(max-width:950px){:root{--wink-sidebar:160px}}
  `;
  function scrape(){
    const cards=[...document.querySelectorAll('a[data-test="channel-card"]')];
    if(!cards.length)return;
    catalog=cards.map(a=>{
      const imgs=[...a.querySelectorAll('img')];const logo=imgs[imgs.length-1];
      return {href:a.getAttribute('href'),name:logo?.alt||a.innerText.split('\n').slice(-2,-1)[0]||'Канал',logo:logo?.currentSrc||logo?.src||'',program:a.querySelector('[data-test="channel-card-name"]')?.textContent||''};
    }).filter((x,i,all)=>x.href?.startsWith('/tv/')&&all.findIndex(y=>y.href===x.href)===i);
    try{localStorage.setItem('wink-tv-catalog',JSON.stringify(catalog))}catch{}
  }
  function render(){
    mount();if(!pageStyle.isConnected)(document.head||document.documentElement).append(pageStyle);
    const onTV=location.pathname.replace(/\/$/,'')==='/tv';scene.hidden=(!onTV&&!drawer)||nativeMode;scene.classList.toggle('overlay',drawer&&!onTV);channels.classList.toggle('active',onTV||drawer);
    if(scene.hidden)return;
    const focus=root.activeElement;const query=scene.querySelector('input')?.value||'';
    if(!scene.querySelector('input')){
      scene.replaceChildren();
      const close=document.createElement('button');close.className='close-list';close.textContent='Закрыть ×';close.onclick=()=>{drawer=false;render()};scene.append(close);
      const eye=document.createElement('div');eye.className='eyebrow';eye.textContent='ВАШ ТЕЛЕВИЗОР';
      const title=document.createElement('h1');title.textContent='ТВ-каналы';
      const sub=document.createElement('p');sub.className='sub';sub.textContent='Прямой эфир, любимые каналы и передачи';
      const tools=document.createElement('div');tools.className='tools';const input=document.createElement('input');input.placeholder='Найти канал';input.setAttribute('aria-label','Найти канал');input.oninput=renderGrid;
      const count=document.createElement('span');count.className='count';tools.append(input,count);
      const grid=document.createElement('div');grid.className='grid';scene.append(eye,title,sub,tools,grid);
    }
    scene.querySelector('h1').textContent=favoritesOnly?'Избранные каналы':'ТВ-каналы';renderGrid();
    scene.querySelector('.close-list').hidden=onTV;
  }
  function renderGrid(){
    const grid=scene.querySelector('.grid');if(!grid)return;
    const q=scene.querySelector('input').value.toLocaleLowerCase();const list=catalog.filter(c=>(!favoritesOnly||saved.has(c.href))&&c.name.toLocaleLowerCase().includes(q));
    scene.querySelector('.count').textContent=list.length+' каналов';grid.replaceChildren();
    for(const c of list){
      const card=document.createElement('article');card.className='card';const watch=document.createElement('button');watch.className='watch';watch.setAttribute('aria-label','Смотреть '+c.name);watch.onclick=()=>location.assign(c.href);
      const pic=document.createElement('div');pic.className='picture';if(c.logo){const img=document.createElement('img');img.src=c.logo;img.alt='';pic.append(img)}
      const info=document.createElement('div');info.className='info';const name=document.createElement('div');name.className='name';name.textContent=c.name;const prog=document.createElement('div');prog.className='program';prog.textContent=c.program;info.append(name,prog);watch.append(pic,info);
      const star=document.createElement('button');star.className='star'+(saved.has(c.href)?' saved':'');star.textContent=saved.has(c.href)?'★':'☆';star.setAttribute('aria-label','Избранное: '+c.name);star.onclick=()=>{saved.has(c.href)?saved.delete(c.href):saved.add(c.href);localStorage.setItem('wink-tv-favorites',JSON.stringify([...saved]));renderGrid()};card.append(watch,star);grid.append(card);
    }
    if(!list.length){const empty=document.createElement('div');empty.className='empty';empty.textContent=!catalog.length?'Загружаем каналы Wink…':favoritesOnly?'Добавьте каналы кнопкой ☆':'Каналы не найдены';grid.append(empty)}
  }
  root.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||e.target.tagName==='INPUT')return;
    const items=[...root.querySelectorAll('button,input')].filter(el=>el.getClientRects().length&&!el.disabled);const current=root.activeElement;if(!current)return;
    const a=current.getBoundingClientRect(),ax=a.x+a.width/2,ay=a.y+a.height/2;
    let best=null,score=Infinity;
    for(const el of items){if(el===current)continue;const b=el.getBoundingClientRect(),dx=b.x+b.width/2-ax,dy=b.y+b.height/2-ay;const horizontal=e.key==='ArrowLeft'||e.key==='ArrowRight';const primary=horizontal?dx:dy,secondary=horizontal?dy:dx;const sign=['ArrowLeft','ArrowUp'].includes(e.key)?-1:1;if(primary*sign<5)continue;const s=Math.abs(primary)+Math.abs(secondary)*3;if(s<score){score=s;best=el}}
    if(best){e.preventDefault();best.focus();best.scrollIntoView({block:'nearest'})}
  });
  if(sessionStorage.getItem('wink-tv-open-favorites')){favoritesOnly=true;sessionStorage.removeItem('wink-tv-open-favorites')}
  let lastSignature='';
  setInterval(()=>{scrape();const signature=location.pathname+'|'+catalog.map(c=>c.href+c.program).join('|');if(signature!==lastSignature){lastSignature=signature;render()}else mount()},1200);
  render();
})();
