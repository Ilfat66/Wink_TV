(() => {
  if(window.top!==window||location.hostname!=='wink.ru'||new URLSearchParams(location.search).has('wink_tv_guide')||window.__winkStreamControl)return;
  window.__winkStreamControl=true;
  const players=new Set(), seen=new Set();
  const log=(event,data={})=>{
    const item={at:new Date().toISOString(),event,...data};
    const history=window.__winkStreamEvents||(window.__winkStreamEvents=[]);history.push(item);if(history.length>300)history.shift();
    try{window.__winkReportPlayback?.(item)?.catch(()=>{})}catch{}
  };
  const settings={bufferingGoal:420,bufferBehind:60,rebufferingGoal:8,lowLatencyMode:false};
  function attach(p){
    if(players.has(p))return;
    try{
      p.configure({streaming:settings});players.add(p);
      const filter=(type,response)=>{
        if(type!==window.shaka.net.NetworkingEngine.RequestType.MANIFEST||!response.data)return;
        const text=new TextDecoder().decode(response.data);
        const tags=text.split(/\r?\n/).filter(s=>/^#EXT(?:-X-(?:DATERANGE|CUE|SCTE|OATCLS)|-OATCLS)/i.test(s)||/<(?:\w+:)?(?:EventStream|SpliceInfoSection|SpliceInsert|TimeSignal)\b/i.test(s));
        for(const tag of tags){
          // Store tag type and timing only; manifest URLs and payloads may contain tokens.
          const kind=tag.startsWith('#')?tag.split(':')[0]:tag.match(/<(?:\w+:)?\w+/)?.[0];
          const timing=[...tag.matchAll(/(?:START-DATE|END-DATE|DURATION|PLANNED-DURATION|presentationTime|duration)=["']?([^,"'\s>]+)/g)].map(m=>m[0]).join(' ');
          const key=kind+' '+timing;if(seen.has(key))continue;seen.add(key);if(seen.size>500)seen.delete(seen.values().next().value);
          log('ad-marker-candidate',{kind,timing});
        }
      };
      p.getNetworkingEngine()?.registerResponseFilter(filter);
      p.addEventListener('timelineregionadded',e=>{const d=e.detail||{};log('timeline-region',{scheme:String(d.schemeIdUri||'').slice(0,160),start:d.startTime,end:d.endTime})});
      p.addEventListener('error',e=>{const d=e.detail||{};log('player-error',{code:d.code,category:d.category,severity:d.severity})});
      log('buffer-config',{target:420,actual:p.getConfiguration().streaming.bufferingGoal});
    }catch(e){log('buffer-config-failed',{message:String(e).slice(0,180)})}
  }
  window.__winkAttachPlayer=attach;
  function install(){
    const proto=window.shaka?.Player?.prototype;if(!proto||proto.__winkBufferWrapped)return;
    proto.__winkBufferWrapped=true;
    const configure=proto.configure;
    proto.configure=function(...args){
      const result=configure.apply(this,args);
      if(!this.__winkApplying){this.__winkApplying=true;try{configure.call(this,{streaming:settings})}finally{this.__winkApplying=false}}
      return result;
    };
    const load=proto.load;
    proto.load=function(...args){attach(this);return load.apply(this,args)};
  }
  install();setInterval(install,1000);
  window.__winkBufferStatus=()=>[...players].map(p=>{try{const v=p.getMediaElement(),r=p.seekRange();return {target:p.getConfiguration().streaming.bufferingGoal,live:p.isLive(),availableAhead:v?Math.max(0,r.end-v.currentTime):0,range:r,buffer:p.getBufferedInfo().total}}catch{return {disposed:true}}});
})();
