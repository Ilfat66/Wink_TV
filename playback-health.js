(function health(){
  if(window.top!==window||new URLSearchParams(location.search).has('wink_tv_guide'))return;
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',health,{once:true});return}
  window.__winkPlaybackHealthDispose?.();
  const abort=new AbortController();let media=null,lastTime=null,lastProgress=performance.now(),lastReport=0,lastState='',lastEvent=0;
  const layer=document.createElement('div');layer.id='wink-playback-recovery';layer.style.cssText='display:none;position:fixed;top:30px;left:50%;transform:translateX(-50%);z-index:2147483200;background:#1b2436;color:white;padding:18px 24px;border:1px solid #65718c;border-radius:12px;font:16px Arial,sans-serif;max-width:650px';
  const message=document.createElement('span');const retry=document.createElement('button');retry.textContent='Восстановить просмотр';retry.style.cssText='margin-left:16px;padding:10px;color:white;background:#bd4e1c;border:0;border-radius:8px;cursor:pointer';layer.append(message,retry);document.documentElement.append(layer);
  function pick(){
    return [...document.querySelectorAll('[data-test="player"] video')].filter(v=>{
      const r=v.getBoundingClientRect();return r.width>30&&r.height>30&&(!v.checkVisibility||v.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
    }).sort((a,b)=>(Number(!b.paused)*10+b.readyState)-(Number(!a.paused)*10+a.readyState))[0]||null;
  }
  function snapshot(){
    const v=pick();if(!v)return null;
    let before=0,ahead=0;const ranges=[];
    for(let i=0;i<v.buffered.length;i++){
      const start=v.buffered.start(i),end=v.buffered.end(i);ranges.push([+start.toFixed(2),+end.toFixed(2)]);
      if(v.currentTime>=start-.1&&v.currentTime<=end+.1){before=Math.max(0,v.currentTime-start);ahead=Math.max(0,end-v.currentTime)}
    }
    const q=v.getVideoPlaybackQuality?.();
    return {time:+v.currentTime.toFixed(2),before:+before.toFixed(2),ahead:+ahead.toFixed(2),ranges,
      paused:v.paused,muted:v.muted,volume:v.volume,seeking:v.seeking,ready:v.readyState,network:v.networkState,rate:v.playbackRate,
      error:v.error?{code:v.error.code,message:v.error.message.slice(0,180)}:null,
      frames:q?.totalVideoFrames,dropped:q?.droppedVideoFrames};
  }
  function report(event,state){
    const item={event,...state};window.__winkLastPlaybackDiagnostic=item;
    try{window.__winkReportPlayback?.(item)?.catch(()=>{})}catch{}
    const history=window.__winkPlaybackEvents||(window.__winkPlaybackEvents=[]);history.push(item);if(history.length>120)history.shift();
  }
  retry.onclick=()=>{
    const url=new URL(location.href);
    if(!url.pathname.includes('/player'))return;
    const slider=[...document.querySelectorAll('[data-test="player"] [role="slider"]')].find(s=>+s.getAttribute('aria-valuemax')>2);
    const position=window.__winkArchiveTimeline?.()?.now||Number(slider?.getAttribute('aria-valuenow'));
    if(url.searchParams.has('program')&&Number.isFinite(position)&&position>1000000000){const hash=new URLSearchParams(url.hash.slice(1));hash.set('wink_resume',String(Math.floor(position)));url.hash=hash.toString()}
    location.replace(url.href);
  };
  function tick(){
    const current=pick(),s=snapshot(),now=performance.now();
    if(!current||!s){layer.style.display='none';return}
    if(current!==media){media=current;lastTime=s.time;lastProgress=now;lastState='';report('attached',s)}
    if(lastTime===null||Math.abs(s.time-lastTime)>.05||s.paused||s.seeking){lastProgress=now;lastTime=s.time}
    const stalled=!s.paused&&!s.seeking&&now-lastProgress>6000;
    const state=s.error?'error':stalled?'stalled':s.seeking?'seeking':s.paused?'paused':'playing';
    if(state!==lastState||now-lastReport>15000){report(state,{...s,stalledFor:Math.round((now-lastProgress)/1000)});lastState=state;lastReport=now}
    layer.style.display=(s.error||(stalled&&now-lastProgress>15000))?'block':'none';
    message.textContent=s.error?'Плеер сообщил об ошибке.':'Видео не продвигается. Буфер вперёд: '+Math.round(s.ahead)+' с.';
    const hud=document.querySelector('#wink-tv-timeline')?.shadowRoot;
    if(hud){let label=hud.querySelector('.buffer-info');if(!label){label=document.createElement('div');label.className='buffer-info';label.style.cssText='color:#b8c3d6;font-size:12px;margin-top:8px';hud.querySelector('.hud')?.append(label)}label.textContent='Буфер: назад '+Math.round(s.before)+' с · вперёд '+Math.round(s.ahead)+' с'+(stalled?' · ожидание видео':'')}
  }
  document.addEventListener('waiting',()=>{const now=performance.now();if(now-lastEvent>1500){const s=snapshot();if(s)report('waiting',s);lastEvent=now}},{capture:true,signal:abort.signal});
  document.addEventListener('error',e=>{if(e.target.tagName==='VIDEO'){const s=snapshot();if(s)report('media-error',s)}},{capture:true,signal:abort.signal});
  for(const event of ['play','pause','loadstart','emptied','ended','volumechange'])document.addEventListener(event,e=>{if(e.target.tagName==='VIDEO'){const s=snapshot();if(s)report(event,s)}},{capture:true,signal:abort.signal});
  const timer=setInterval(tick,1000);tick();window.__winkPlaybackSnapshot=snapshot;
  window.__winkPlaybackHealthDispose=()=>{abort.abort();clearInterval(timer);layer.remove()};
})();
