(function initTimeline(){
  if(window.top!==window||new URLSearchParams(location.search).has('wink_tv_guide'))return;
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',initTimeline,{once:true});return}
  if(window.__winkTimelineVersion===8)return;
  window.__winkTimelineDispose?.();
  document.querySelector('#wink-tv-timeline')?.remove();
  window.__winkTimelineVersion=8;
  const events=new AbortController();
  const host=document.createElement('div');host.id='wink-tv-timeline';
  const root=host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    :host{position:fixed;z-index:2147483050;pointer-events:none;display:none;color:white;font:18px Arial,sans-serif}
    .hud{pointer-events:auto;margin:0 26px;padding:18px 22px;background:linear-gradient(100deg,#111722f5,#202a3bf5);border:1px solid #ffffff26;border-radius:14px;box-shadow:0 6px 30px #0008}
    .row{display:flex;justify-content:space-between;gap:20px;margin-bottom:15px}.time{font-weight:bold;font-variant-numeric:tabular-nums}.hint{font-size:14px;color:#bec7d8}
    .track{height:24px;position:relative;cursor:pointer;touch-action:none;outline-offset:5px}.track:before{content:'';position:absolute;top:9px;left:0;right:0;height:7px;border-radius:6px;background:#697081}.fill{position:absolute;top:9px;background:#ff782c;border-radius:6px;height:7px;width:0}.dot{position:absolute;top:5px;height:15px;width:15px;background:#fff;border-radius:50%;transform:translateX(-50%);left:0}.track:focus-visible{outline:2px solid #ff782c}
  </style><div class="hud"><div class="row"><span class="time"></span><span class="hint">← → · нажмите или перетащите бегунок</span></div><div class="track" role="slider" tabindex="0" aria-label="Позиция в передаче" aria-valuemin="0" aria-valuemax="100"><div class="fill"></div><div class="dot"></div></div></div>`;
  document.documentElement.append(host);
  let until=0,dragging=false,preview=null,committing=false,shuttle=null,resumeAfterPointer=false;
  const speeds=[2,4,8,16,32];
  const track=root.querySelector('.track');
  const nativeSlider=()=>{const a=window.__winkArchiveTimeline?.();if(a)return {getAttribute:k=>({'aria-valuemin':a.lo,'aria-valuemax':a.hi,'aria-valuenow':a.now,'aria-disabled':'false'}[k])};return [...document.querySelectorAll('[data-test="player"] [role="slider"]')].find(e=>Number(e.getAttribute('aria-valuemax'))>2)};
  const clock=value=>new Date(value*1000).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const video=()=>window.__winkGetVideo?.()||[...document.querySelectorAll('[data-test="player"] video')].find(v=>v.readyState>0);
  const togglePlay=()=>document.querySelector('[data-test="player-control-play-pause"]')?.click();
  function configureShuttle(){
    if(!shuttle)return;
    const media=video(),rate=speeds[shuttle.index];shuttle.mode='frames';
    if(shuttle.direction>0&&media){
      try{
        media.defaultPlaybackRate=rate;media.playbackRate=rate;
        shuttle.mode='playback';preview=null;
        if(media.paused)media.play().catch(()=>{});
        return;
      }catch{}
    }
    if(media){media.defaultPlaybackRate=1;media.playbackRate=1;if(!media.paused)media.pause()}
    shuttle.frameAt=0;
  }
  function advanceShuttle(){
    if(!shuttle)return;
    const elapsed=Math.min(1,Math.max(0,(performance.now()-shuttle.last)/1000));shuttle.last=performance.now();
    if(shuttle.mode==='playback'){
      const slider=nativeSlider();if(slider)shuttle.position=+slider.getAttribute('aria-valuenow');preview=null;
    }else{
      shuttle.position=Math.max(shuttle.lo,Math.min(shuttle.hi,shuttle.position+shuttle.direction*speeds[shuttle.index]*elapsed));
      preview=(shuttle.position-shuttle.lo)/(shuttle.hi-shuttle.lo)*100;
      if(!shuttle.frameBusy&&performance.now()-(shuttle.frameAt||0)>1000){
        const state=shuttle;state.frameBusy=true;state.frameAt=performance.now();
        const media=video(),slider=nativeSlider();
        const target=media&&slider?media.currentTime+state.position-(+slider.getAttribute('aria-valuenow')):NaN;
        let buffered=false;
        if(media&&Number.isFinite(target))for(let i=0;i<media.buffered.length;i++){
          if(target>=media.buffered.start(i)&&target<=media.buffered.end(i)){buffered=true;break}
        }
        state.framePromise=(async()=>{
          // Decode already buffered preview frames without restarting the archive stream.
          if(buffered){media.currentTime=target}
          else if(window.__winkArchiveTimeline?.())media.currentTime=target;
          else return;
          const deadline=performance.now()+3000;
          while(shuttle===state&&performance.now()<deadline){
            const current=video();if(current&&!current.seeking&&current.readyState>=2)break;
            await new Promise(r=>setTimeout(r,100));
          }
        })().catch(()=>{}).finally(()=>{state.frameBusy=false});
      }
    }
  }
  async function normalPlayback(){
    if(!shuttle||committing)return;
    advanceShuttle();const selected=shuttle;shuttle=null;preview=null;committing=true;
    host.removeAttribute('data-shuttle');
    try{
      if(video()){video().defaultPlaybackRate=1;video().playbackRate=1;}
      if(selected.framePromise)await selected.framePromise;
      if(selected.mode!=='playback')await window.__winkSeekToRatio((selected.position-selected.lo)/(selected.hi-selected.lo));
      if(selected.wasPlaying&&video()?.paused)await video().play().catch(()=>togglePlay());
    }catch(error){root.querySelector('.time').textContent=error.message}
    finally{committing=false;until=Date.now()+7000;refresh()}
  }
  function changeShuttle(direction){
    if(committing||dragging)return;
    if(shuttle){
      advanceShuttle();
      if(shuttle.direction!==direction){shuttle.direction=direction;shuttle.index=0}
      else if(shuttle.index===speeds.length-1){void normalPlayback();return}
      else shuttle.index++;
    }else{
      const slider=nativeSlider();if(!slider||slider.getAttribute('aria-disabled')==='true')return;
      const lo=+slider.getAttribute('aria-valuemin'),hi=Math.min(+slider.getAttribute('aria-valuemax'),Date.now()/1000);
      if(hi<=lo)return;
      const wasPlaying=!!video()&&!video().paused;
      shuttle={direction,index:0,lo,hi,position:Math.min(hi,+slider.getAttribute('aria-valuenow')),last:performance.now(),wasPlaying};
    }
    configureShuttle();
    host.setAttribute('data-shuttle',(direction>0?'forward:':'backward:')+speeds[shuttle.index]);
    until=Date.now()+7000;refresh();
  }
  function draw(percent){root.querySelector('.fill').style.width=percent+'%';root.querySelector('.dot').style.left=percent+'%';track.setAttribute('aria-valuenow',percent.toFixed(2))}
  window.__winkSeekToRatio=async ratio=>{
    const a=window.__winkArchiveTimeline?.();if(a){a.video.currentTime=Math.max(0,Math.min(a.video.duration-.05,ratio*(a.hi-a.lo)));return}
    const thumb=nativeSlider();if(!thumb||thumb.getAttribute('aria-disabled')==='true')throw Error('Перемотка недоступна');
    const bar=thumb.parentElement.getBoundingClientRect(),handle=thumb.getBoundingClientRect();
    const from=handle.left+handle.width/2,to=bar.left+Math.max(0,Math.min(1,ratio))*bar.width,y=bar.top+bar.height/2;
    const options={view:window,bubbles:true,cancelable:true,button:0,buttons:1,clientY:y};
    thumb.dispatchEvent(new MouseEvent('mousedown',{...options,clientX:from}));
    await new Promise(r=>setTimeout(r,30));
    document.dispatchEvent(new MouseEvent('mousemove',{...options,clientX:to}));
    await new Promise(r=>setTimeout(r,30));
    document.dispatchEvent(new MouseEvent('mouseup',{...options,buttons:0,clientX:to}));
  };
  function previewAt(e){const rect=track.getBoundingClientRect();preview=Math.max(0,Math.min(100,(e.clientX-rect.left)/rect.width*100));until=Date.now()+7000;refresh()}
  track.addEventListener('pointerdown',e=>{if(e.button!==0||committing)return;e.preventDefault();e.stopPropagation();resumeAfterPointer=!!shuttle?.wasPlaying;if(shuttle&&video()){video().defaultPlaybackRate=1;video().playbackRate=1;}shuttle=null;host.removeAttribute('data-shuttle');dragging=true;track.setPointerCapture(e.pointerId);previewAt(e)});
  track.addEventListener('pointermove',e=>{if(dragging)previewAt(e)});
  track.addEventListener('pointerup',async e=>{
    if(!dragging)return;e.preventDefault();e.stopPropagation();previewAt(e);dragging=false;committing=true;
    try{await window.__winkSeekToRatio(preview/100);if(resumeAfterPointer&&video()?.paused)togglePlay()}catch(error){root.querySelector('.time').textContent=error.message}
    finally{committing=false;preview=null;until=Date.now()+7000;refresh()}
  });
  track.addEventListener('pointercancel',()=>{dragging=false;preview=null;refresh()});
  host.addEventListener('pointerenter',()=>{until=Date.now()+7000});
  function refresh(){
    advanceShuttle();
    if(Date.now()>until&&!dragging&&!committing&&!shuttle){host.style.display='none';return}
    const player=document.querySelector('[data-test="player"]');
    if(!player){host.style.display='none';return}
    const slider=nativeSlider();
    const a=window.__winkArchiveTimeline?.();const time=a?clock(a.now)+' / '+clock(a.hi):player.querySelector('[data-test="player-time"]')?.textContent.trim();
    if(!slider&&!time){host.style.display='none';return}
    const rect=player.getBoundingClientRect();
    host.style.left=Math.max(0,rect.left)+'px';host.style.width=Math.min(rect.width,innerWidth-Math.max(0,rect.left))+'px';host.style.bottom='112px';host.style.display='block';
    root.querySelector('.time').textContent=time||'Позиция воспроизведения';
    root.querySelector('.hint').textContent=shuttle?(shuttle.direction>0?'Вперёд':'Назад')+' ×'+speeds[shuttle.index]+(shuttle.mode==='frames'?' · по кадрам':'')+' · ↓ норма':'PgUp назад · PgDn вперёд · ↓ норма';
    if(slider){const lo=Number(slider.getAttribute('aria-valuemin')),hi=Number(slider.getAttribute('aria-valuemax')),now=Number(slider.getAttribute('aria-valuenow'));const percent=preview??(hi>lo?Math.max(0,Math.min(100,(now-lo)/(hi-lo)*100)):0);draw(percent);if(preview!==null)root.querySelector('.time').textContent=clock(lo+(hi-lo)*preview/100)+' / '+clock(hi)}
  }
  window.__winkShowTimeline=(duration=7000)=>{until=Date.now()+duration;refresh()};
  document.addEventListener('keydown',e=>{
    const direction=e.key==='PageUp'?-1:e.key==='PageDown'?1:0;
    if(!direction&&!(e.key==='ArrowDown'&&shuttle))return;
    if(!document.querySelector('[data-test="player"]'))return;
    if(e.composedPath().some(n=>n.id==='wink-tv-guide'||n.tagName==='INPUT'||n.tagName==='TEXTAREA'||n.isContentEditable))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.repeat)return;
    if(direction)changeShuttle(direction);else void normalPlayback();
  },{capture:true,signal:events.signal});
  document.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    if(e.composedPath().some(n=>n.id==='wink-tv-shell'||n.id==='wink-tv-guide'||n.tagName==='INPUT'||n.tagName==='TEXTAREA'||n.isContentEditable))return;
    window.__winkShowTimeline();
  },{capture:true,signal:events.signal});
  document.addEventListener('seeking',()=>window.__winkShowTimeline(),{capture:true,signal:events.signal});
  document.addEventListener('seeked',()=>window.__winkShowTimeline(),{capture:true,signal:events.signal});
  const timer=setInterval(refresh,150);
  window.__winkTimelineDispose=()=>{events.abort();clearInterval(timer);if(video()){video().defaultPlaybackRate=1;video().playbackRate=1;}host.remove()};
})();
