(() => {
  if(window.top!==window||location.hostname!=='wink.ru'||new URLSearchParams(location.search).has('wink_tv_guide')||window.__winkArchiveBuffer===13)return;
  window.__winkArchiveDispose?.();
  window.__winkArchiveBuffer=13;
  const model=window.__winkArchiveModel;if(!model)return;
  const emit=(event,data={})=>{const item={at:new Date().toISOString(),event,...data};const history=window.__winkStreamEvents||(window.__winkStreamEvents=[]);history.push(item);if(history.length>300)history.shift();try{window.__winkReportPlayback?.(item)?.catch(()=>{})}catch{}};
  window.__winkArchiveTimeline=()=>{
    const a=window.__winkActiveArchive;if(!a?.epoch||!a.player)return null;
    const v=a.player.getMediaElement(),duration=model.duration(v,a);if(!v||!Number.isFinite(duration)||duration<=0)return null;
    return {lo:a.epoch,hi:a.epoch+duration,now:a.epoch+v.currentTime,video:v};
  };
  const knownPlayers=new Set();
  function wrap(proto){
    if(!proto)return;
    if(proto.getStats&&!proto.getStats.__winkArchiveClock){
      const stats=proto.getStats;
      proto.getStats=function(...args){
        const original=stats.apply(this,args),a=window.__winkActiveArchive;
        return a?.player===this?model.clockStats(original,a,this.getMediaElement()):original;
      };
      proto.getStats.__winkArchiveClock=true;
    }
    if(proto.unload&&!proto.unload.__winkArchiveUnloadV2){
      const unload=proto.unload;
      proto.unload=function(...args){
        const a=window.__winkActiveArchive,v=this.getMediaElement();
        emit('archive-unload-request',{depth:this.__winkNativeLoadDepth,ready:v?.readyState,active:a?.player===this});
        if(this.__winkNativeLoadDepth||this.__winkDisposing||a?.player!==this||!v||v.readyState<2)return unload.apply(this,args);
        if(this.__winkDeferredUnload)return Promise.resolve();
        const pending={playing:!v.paused,args};this.__winkDeferredUnload=pending;
        pending.timer=setTimeout(()=>{
          if(this.__winkDeferredUnload!==pending)return;
          this.__winkDeferredUnload=null;emit('archive-unload-flushed');
          Promise.resolve(unload.apply(this,args)).catch(e=>emit('archive-unload-error',{message:String(e).slice(0,160)}));
        },1000);
        emit('archive-unload-deferred',{time:v.currentTime,playing:pending.playing});
        return Promise.resolve();
      };
      proto.unload.__winkArchiveUnloadV2=true;
      for(const name of ['destroy','detach']){
        const dispose=proto[name];if(!dispose||dispose.__winkArchiveDisposeV2)continue;
        proto[name]=function(...args){
          emit('archive-'+name+'-request');
          this.__winkDisposing=true;
          if(this.__winkDeferredUnload){clearTimeout(this.__winkDeferredUnload.timer);this.__winkDeferredUnload=null}
          return Promise.resolve(dispose.apply(this,args)).finally(()=>{this.__winkDisposing=false;knownPlayers.delete(this)});
        };
        proto[name].__winkArchiveDisposeV2=true;
      }
    }
    if(proto.load?.__winkArchiveLoadV13)return;
    const original=proto.load;
    proto.load=function(uri,startTime,...rest){
      knownPlayers.add(this);
      if(this.__winkNativeLoadDepth&&this.__winkArchiveState?.resolvedUri===uri)return original.call(this,uri,startTime,...rest);
      const deferred=this.__winkDeferredUnload;
      if(deferred){clearTimeout(deferred.timer);this.__winkDeferredUnload=null}
      let changed=false,loadState=null;
      emit('archive-load-request',{paused:this.getMediaElement()?.paused});
      try{
        const u=new URL(uri),nativeOrigin=Number(u.searchParams.get('livestart'));
        const resumePosition=Number(new URLSearchParams(location.hash.slice(1)).get('wink_resume'));
        const requested=nativeOrigin>1000000000&&resumePosition>1000000000&&resumePosition<Date.now()/1000-60?resumePosition:nativeOrigin;
        const previous=window.__winkActiveArchive,video=this.getMediaElement(),intent=window.__winkArchiveIntent?.player===this?window.__winkArchiveIntent:(deferred?{player:this,playing:deferred.playing}:null);
        const sourceKey=u.origin+u.pathname;
        const priorKey=previous?.sourceKey||(()=>{try{const a=new URL(previous?.player?.getAssetUri());return a.origin+a.pathname}catch{return null}})();
        if(previous?.player===this&&video?.readyState>=2&&!video.ended&&sourceKey===priorKey&&requested>1000000000&&Math.abs(requested-(previous.epoch+video.currentTime))<=8){
          previous.nativeOrigin=requested;
          emit('archive-reload-reused',{position:requested,time:video.currentTime,paused:video.paused});
          // Reuse already buffered media for a reload of the current archive position.
          // Explicit user pause remains authoritative.
          if(intent?.player===this&&intent.playing){video.__winkResumeUntil=performance.now()+2000;return video.play()}
          return Promise.resolve();
        }

        if(u.pathname.endsWith('.m3u8')&&requested>1000000000&&requested<Date.now()/1000-480){
          const slider=[...document.querySelectorAll('[data-test="player"] [role="slider"]')].find(s=>+s.getAttribute('aria-valuemax')>1000000000);
          const min=Number(slider?.getAttribute('aria-valuemin'));
          const plan=model.plan(requested,min,Date.now()/1000);
          if(plan){
            const {start,end}=plan;
            u.searchParams.delete('livestart');u.searchParams.delete('offset');u.searchParams.set('utcstart',start);u.searchParams.set('utcend',end);
            uri=u.href;startTime=requested-start;changed=true;
            const state={player:this,requested,start,end,epoch:start,nativeOrigin,resolvedUri:uri,sourceKey,channelPath:u.pathname.slice(0,u.pathname.lastIndexOf('/')+1)};this.__winkArchiveState=state;loadState=state;window.__winkActiveArchive=state;window.__winkGuardArchiveVideo?.(this.getMediaElement());
            if(!this.__winkArchiveFilters){
              this.__winkArchiveFilters=true;
              const engine=this.getNetworkingEngine();
              engine.registerRequestFilter?.((type,request)=>{
                const a=this.__winkArchiveState;
                if(type!==window.shaka.net.NetworkingEngine.RequestType.MANIFEST||!a)return;
                const video=this.getMediaElement();
                const position=video&&video.readyState>=1?a.epoch+video.currentTime:a.requested;
                const next=model.extendEnd(a,position,Date.now()/1000);
                if(next!==a.end){emit('archive-extended',{previousEnd:a.end,end:next,position});a.end=next}
                request.uris=request.uris.map(uri=>model.rewriteRequest(uri,a));
              });
              engine.registerResponseFilter((type,response)=>{
                const a=this.__winkArchiveState;
                if(type!==window.shaka.net.NetworkingEngine.RequestType.MANIFEST||!a)return;
                const parsed=model.playlist(new TextDecoder().decode(response.data));
                if(!parsed)return;
                // The native Wink controller expects an archive with a live timeline.
                response.data=new TextEncoder().encode(parsed.body);
                const changed=a.duration!==parsed.duration||a.epoch!==parsed.epoch;
                a.duration=parsed.duration;a.epoch=parsed.epoch;window.__winkActiveArchive=a;
                window.__winkGuardArchiveVideo?.(this.getMediaElement());
                if(changed)emit('archive-manifest',{start:a.epoch,duration:a.duration,end:a.end});
              });
            }
            emit('archive-load',{start,end,position:requested});
          }
        }
        if(!changed&&!String(uri).includes('utcend=')){this.__winkArchiveState=null;if(window.__winkActiveArchive?.player===this)window.__winkActiveArchive=null}
      }catch(e){emit('archive-transform-error',{message:String(e).slice(0,160)})}
      this.__winkNativeLoadDepth=(this.__winkNativeLoadDepth||0)+1;
      let result;
      try{result=Promise.resolve(original.call(this,uri,startTime,...rest))}
      catch(e){this.__winkNativeLoadDepth--;throw e}
      result=result.finally(()=>{this.__winkNativeLoadDepth--});
      if(!changed)return result;
      return result.then(()=>{
        const a=loadState,v=this.getMediaElement();
        if(a&&this.__winkArchiveState===a&&v){
          const hash=new URLSearchParams(location.hash.slice(1)),resume=Number(hash.get('wink_resume'));
          if(resume>=a.epoch&&resume<a.epoch+(a.duration||v.duration))a.requested=resume;
          window.__winkActiveArchive=a;window.__winkGuardArchiveVideo?.(v);
          const target=Math.max(0,a.requested-a.epoch);
          v.__winkResumeUntil=performance.now()+3000;v.currentTime=target;
          if(hash.has('wink_resume')){
            const finish=()=>{
              if(window.__winkActiveArchive!==a||this.getMediaElement()!==v)return;
              v.__winkResumeUntil=performance.now()+2000;v.currentTime=target;
              hash.delete('wink_resume');const u=new URL(location.href);u.hash=hash.toString();history.replaceState(history.state,'',u);
              emit('archive-position-restored',{position:a.requested});
            };
            if(v.readyState>=2)setTimeout(finish,500);
            else v.addEventListener('loadeddata',()=>setTimeout(finish,100),{once:true});
          }
          emit('archive-ready',{position:a.requested,duration:a.duration||v.duration});
        }
      });
    };
    proto.load.__winkArchiveLoadV13=true;
  }
  const keys=new AbortController();window.__winkArchiveKeysDispose?.();window.__winkArchiveKeysDispose=()=>keys.abort();
  document.addEventListener('keydown',e=>{
    if(e.composedPath().some(n=>n.id==='wink-tv-shell'||n.id==='wink-tv-guide'||n.matches?.('input,textarea,select,[contenteditable="true"]')))return;
    if(!['ArrowLeft','ArrowRight'].includes(e.key)||e.ctrlKey||e.altKey||e.metaKey||e.target.closest?.('input,textarea,[contenteditable="true"]'))return;
    const a=window.__winkArchiveTimeline();if(!a)return;
    e.preventDefault();e.stopImmediatePropagation();a.video.currentTime=Math.max(0,Math.min(a.hi-a.lo-.1,a.video.currentTime+(e.key==='ArrowRight'?10:-10)));window.__winkShowTimeline?.();
  },{capture:true,signal:keys.signal});
  window.__winkAdoptArchive=p=>{
    knownPlayers.add(p);
    wrap(Object.getPrototypeOf(p));wrap(p);
    if(p.__winkArchiveAdopted)return;
    const retry=()=>{
      const v=p.getMediaElement();if(!v)return;
      if(v.readyState<2){if(!p.__winkDisposing)setTimeout(retry,1000);return}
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
  function install(){wrap(window.shaka?.Player?.prototype);for(const p of new Set([...knownPlayers,...(window.__winkShakaPlayers||[])])){wrap(Object.getPrototypeOf(p));wrap(p)}}
  window.__winkRegisterArchive=wrap;
  install();const installTimer=setInterval(install,500);
  window.__winkArchiveDispose=()=>{clearInterval(installTimer);keys.abort()};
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
      if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.composedPath().some(n=>n.matches?.('input,textarea,select,[contenteditable="true"]')))return;
      if(!['Space','MediaPlayPause'].includes(e.code))return;
      // Keep keyboard activation of unrelated menu buttons intact.
      const button=e.composedPath().find(n=>n.matches?.('button,a,[role="button"]'));
      if(button&&!button.matches('[data-test="player-control-play-pause"]'))return;
    }else if(!e.composedPath().some(n=>n.matches?.('[data-test="player-control-play-pause"]')))return;
    e.preventDefault();e.stopImmediatePropagation();
    const now=performance.now();if(now-lastToggle<200)return;lastToggle=now;void toggle();
  }
  window.addEventListener('click',handle,{capture:true,signal:abort.signal});window.addEventListener('keydown',handle,{capture:true,signal:abort.signal});
  window.__winkToggleArchivePlayback=toggle;
})();
