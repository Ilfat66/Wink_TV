(() => {
  if(window.top!==window||location.hostname!=='wink.ru'||new URLSearchParams(location.search).has('wink_tv_guide')||window.__winkArchiveBuffer===6)return;
  window.__winkArchiveBuffer=6;
  const emit=(event,data={})=>{const item={at:new Date().toISOString(),event,...data};(window.__winkStreamEvents||(window.__winkStreamEvents=[])).push(item);try{window.__winkReportPlayback?.(item)?.catch(()=>{})}catch{}};
  window.__winkArchiveTimeline=()=>{
    const a=window.__winkActiveArchive;if(!a?.epoch||!a.player)return null;
    const v=a.player.getMediaElement();if(!v||!Number.isFinite(v.duration)||v.duration<=0)return null;
    return {lo:a.epoch,hi:a.epoch+v.duration,now:a.epoch+v.currentTime,video:v};
  };
  function wrap(proto){
    if(!proto||proto.load?.__winkArchiveLoadV5||Object.prototype.hasOwnProperty.call(proto,'__winkArchiveWrappedV5'))return;
    proto.__winkArchiveWrappedV5=true;const original=proto.load;
    proto.load=function(uri,startTime,...rest){
      let changed=false;
      emit('archive-load-request',{paused:this.getMediaElement()?.paused,stack:new Error().stack?.slice(0,2200)});
      try{
        const u=new URL(uri),requested=Number(u.searchParams.get('livestart'));
        const previous=window.__winkActiveArchive,video=this.getMediaElement(),intent=window.__winkArchiveIntent;
        const sourceKey=u.origin+u.pathname;
        const priorKey=previous?.sourceKey||(()=>{try{const a=new URL(previous?.player?.getAssetUri());return a.origin+a.pathname}catch{return null}})();
        if(previous?.player===this&&video?.readyState>=2&&!video.ended&&sourceKey===priorKey&&requested>1000000000&&Math.abs(requested-(previous.epoch+video.currentTime))<=8){
          emit('archive-reload-reused',{position:requested,time:video.currentTime,paused:video.paused});
          // Reuse already buffered media for a reload of the current archive position.
          // Explicit user pause remains authoritative.
          if(intent?.player===this&&intent.playing){video.__winkResumeUntil=performance.now()+2000;return video.play()}
          return Promise.resolve();
        }

        if(u.pathname.endsWith('.m3u8')&&requested>1000000000&&requested<Date.now()/1000-480){
          const slider=[...document.querySelectorAll('[data-test="player"] [role="slider"]')].find(s=>+s.getAttribute('aria-valuemax')>1000000000);
          const min=Number(slider?.getAttribute('aria-valuemin'));
          const start=min>1000000000&&min<=requested&&requested-min<21600?Math.floor(min):Math.floor(requested/3600)*3600;
          const end=Math.min(Math.floor(Date.now()/1000)-60,start+21600);
          if(end-requested>420){
            u.searchParams.delete('livestart');u.searchParams.delete('offset');u.searchParams.set('utcstart',start);u.searchParams.set('utcend',end);
            uri=u.href;startTime=requested-start;changed=true;
            const state={player:this,requested,start,end,epoch:start,sourceKey};this.__winkArchiveStateV2=state;window.__winkActiveArchive=state;window.__winkGuardArchiveVideo?.(this.getMediaElement());
            if(!this.__winkArchiveFilterV2){
              this.__winkArchiveFilterV2=true;
              this.getNetworkingEngine().registerResponseFilter((type,response)=>{
                if(type!==window.shaka.net.NetworkingEngine.RequestType.MANIFEST||!this.__winkArchiveStateV2)return;
                const text=new TextDecoder().decode(response.data);
                if(!text.includes('#EXT-X-PLAYLIST-TYPE:VOD'))return;
                const match=text.match(/#EXT-X-PROGRAM-DATE-TIME:([^\r\n]+)/);
                if(match){const epoch=Date.parse(match[1])/1000;if(Number.isFinite(epoch)){this.__winkArchiveStateV2.epoch=epoch;window.__winkActiveArchive=this.__winkArchiveStateV2;window.__winkGuardArchiveVideo?.(this.getMediaElement());emit('archive-manifest',{start:epoch,segments:(text.match(/#EXTINF:/g)||[]).length})}}
              });
            }
            emit('archive-vod-load',{start,end,position:requested});
          }
        }
        if(!changed&&!String(uri).includes('utcend=')){this.__winkArchiveStateV2=null;if(window.__winkActiveArchive?.player===this)window.__winkActiveArchive=null}
      }catch(e){emit('archive-transform-error',{message:String(e).slice(0,160)})}
      const result=original.call(this,uri,startTime,...rest);
      if(!changed)return result;
      return result.then(()=>{
        const a=this.__winkArchiveStateV2,v=this.getMediaElement();
        if(a&&v){window.__winkActiveArchive=a;window.__winkGuardArchiveVideo?.(v);v.__winkResumeUntil=performance.now()+2000;v.currentTime=Math.max(0,a.requested-a.epoch);emit('archive-vod-ready',{position:a.requested,duration:v.duration})}
      });
    };
    proto.load.__winkArchiveLoadV5=true;
  }
  const keys=new AbortController();window.__winkArchiveKeysDispose?.();window.__winkArchiveKeysDispose=()=>keys.abort();
  document.addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key)||e.ctrlKey||e.altKey||e.metaKey||e.target.closest?.('input,textarea,[contenteditable="true"]'))return;
    const a=window.__winkArchiveTimeline();if(!a)return;
    e.preventDefault();e.stopImmediatePropagation();a.video.currentTime=Math.max(0,Math.min(a.video.duration-.1,a.video.currentTime+(e.key==='ArrowRight'?10:-10)));window.__winkShowTimeline?.();
  },{capture:true,signal:keys.signal});
  window.__winkAdoptArchive=p=>{
    wrap(Object.getPrototypeOf(p));wrap(p);
    if(p.__winkArchiveAdopted)return;
    const retry=()=>{
      const v=p.getMediaElement();if(!v)return;
      if(v.readyState<2){setTimeout(retry,1000);return}
      p.__winkArchiveAdopted=true;
      try{
        const u=new URL(p.getAssetUri()),stamp=Number(u.searchParams.get('livestart'));
        if(stamp>1000000000&&stamp<Date.now()/1000-480){
          const s=[...document.querySelectorAll('[data-test="player"] [role="slider"]')].find(s=>+s.getAttribute('aria-valuemax')>1000000000);
          const now=Number(s?.getAttribute('aria-valuenow'));if(now>1000000000)u.searchParams.set('livestart',Math.floor(now));
          const resume=!v.paused;p.load(u.href).then(()=>{if(resume)return p.getMediaElement()?.play()}).catch(e=>emit('archive-adopt-error',{message:String(e).slice(0,160)}));
        }
      }catch{}
    };retry();
  };
  function install(){wrap(window.shaka?.Player?.prototype);for(const p of window.__winkShakaPlayers||[]){wrap(Object.getPrototypeOf(p));wrap(p)}}
  window.__winkRegisterArchive=wrap;
  install();setInterval(install,500);
})();

// Native Wink resume reloads the time-shift URL. VOD resumes in place instead.
(() => {
  if(window.top!==window||location.hostname!=='wink.ru'||new URLSearchParams(location.search).has('wink_tv_guide')||window.__winkArchiveTransport===4)return;
  window.__winkArchiveTransport=4;
  window.__winkArchiveTransportDispose?.();
  const abort=new AbortController();window.__winkArchiveTransportDispose=()=>abort.abort();
  const descriptor=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');
  function guard(v){
    if(!v||v.__winkEpochGuard===2)return;v.__winkEpochGuard=2;
    Object.defineProperty(v,'currentTime',{configurable:true,get(){return descriptor.get.call(this)},set(value){
      const a=window.__winkActiveArchive;
      if(a?.player?.getMediaElement()===this&&Number.isFinite(a.epoch)&&Number(value)>1000000000){
        if(performance.now()<(this.__winkResumeUntil||0))return;
        value=Math.max(0,Number(value)-a.epoch);
        if(Number.isFinite(this.duration)&&this.duration>0)value=Math.min(this.duration-.05,value);
      }
      descriptor.set.call(this,value);
    }});
  }
  window.__winkGuardArchiveVideo=guard;
  guard(window.__winkArchiveTimeline?.()?.video);
  const timer=setInterval(()=>guard(window.__winkActiveArchive?.player?.getMediaElement()),500);abort.signal.addEventListener('abort',()=>clearInterval(timer));
  let pending=false,lastToggle=0;
  async function toggle(){
    const a=window.__winkArchiveTimeline?.();if(!a||pending)return;
    pending=true;
    window.__winkArchiveIntent={player:window.__winkActiveArchive.player,playing:a.video.paused};
    try{
      if(a.video.paused){guard(a.video);a.video.__winkResumeUntil=performance.now()+2000;a.video.defaultPlaybackRate=1;a.video.playbackRate=1;await a.video.play()}
      else a.video.pause();
      window.__winkShowTimeline?.();
    }catch(e){try{window.__winkReportPlayback?.({event:'archive-resume-failed',name:e.name,message:String(e.message).slice(0,180)})?.catch(()=>{})}catch{}}
    finally{pending=false}
  }
  function handle(e){
    if(!window.__winkArchiveTimeline?.())return;
    if(e.type==='keydown'){
      if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;
      if(!['Space','MediaPlayPause'].includes(e.code))return;
      // Keep keyboard activation of unrelated menu buttons intact.
      if(e.target.closest?.('button,a,[role="button"]')&&!e.target.closest('[data-test="player-control-play-pause"]'))return;
    }else if(!e.composedPath().some(n=>n.matches?.('[data-test="player-control-play-pause"]')))return;
    e.preventDefault();e.stopImmediatePropagation();
    const now=performance.now();if(now-lastToggle<200)return;lastToggle=now;void toggle();
  }
  window.addEventListener('click',handle,{capture:true,signal:abort.signal});window.addEventListener('keydown',handle,{capture:true,signal:abort.signal});
  window.__winkToggleArchivePlayback=toggle;
})();
