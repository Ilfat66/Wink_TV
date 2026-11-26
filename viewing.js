(function initViewing(){
  if(window.top!==window||new URLSearchParams(location.search).has('wink_tv_guide'))return;
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',initViewing,{once:true});return}
  if(window.__winkViewingDispose)window.__winkViewingDispose();
  const abort=new AbortController();let shownUntil=Date.now()+3500,styledShell=null;
  const style=document.createElement('style');style.id='wink-tv-viewing-style';
  document.querySelector('#wink-tv-viewing-style')?.remove();
  style.textContent=`
    body.wink-tv-watching{--wink-sidebar:0px!important;margin-left:0!important;width:100%!important;overflow:hidden!important}
    body.wink-tv-watching [data-test="channel-player"]{left:0!important;right:0!important;width:100vw!important;height:100dvh!important}
    body.wink-tv-watching [data-test="player"]{width:100%!important;height:100%!important}
    body.wink-tv-watching [data-test="player"] video{object-fit:contain!important}
    body.wink-tv-cursor-hidden,body.wink-tv-cursor-hidden [data-test="player"]{cursor:none!important}
  `;document.documentElement.append(style);
  function update(){
    const watching=location.pathname.includes('/player')&&!!document.querySelector('[data-test="player"]');
    document.body?.classList.toggle('wink-tv-watching',watching);
    const shell=document.querySelector('#wink-tv-shell');
    if(shell&&styledShell!==shell){
      const css=document.createElement('style');css.textContent=`
        nav{padding:18px 12px!important;gap:3px!important;overflow-y:auto!important}.brand{font-size:24px!important;margin:0 8px 14px!important}
        nav button{padding:10px 12px!important;min-height:42px;font-size:15px!important;flex-shrink:0}.hint{font-size:11px!important;padding:6px!important}
        :host([data-player]) nav{background:#111722ed;box-shadow:12px 0 40px #0006;transition:transform .2s,opacity .2s}
        :host([data-player][data-controls-hidden]) nav{transform:translateX(-102%);opacity:0;pointer-events:none}
      `;shell.shadowRoot.append(css);styledShell=shell;
    }
    if(!shell)return;
    const drawer=!!document.querySelector('#wink-tv-guide')||!shell.shadowRoot.querySelector('main')?.hidden;
    const visible=!watching||Date.now()<shownUntil||drawer;
    shell.toggleAttribute('data-player',watching);shell.toggleAttribute('data-controls-hidden',!visible);
    if(!visible&&shell.shadowRoot.activeElement){
      shell.shadowRoot.activeElement.blur();
      const player=document.querySelector('[data-test="player"]');
      if(player){player.tabIndex=-1;player.focus({preventScroll:true})}
    }
    document.body?.classList.toggle('wink-tv-cursor-hidden',watching&&!visible);
  }
  function reveal(){shownUntil=Date.now()+3500;update();if(location.pathname.includes('/player'))window.__winkShowTimeline?.(3500)}
  document.addEventListener('pointermove',reveal,{capture:true,signal:abort.signal});
  document.addEventListener('pointerdown',reveal,{capture:true,signal:abort.signal});
  document.addEventListener('keydown',e=>{if(['Escape','Tab'].includes(e.key))reveal()},{capture:true,signal:abort.signal});
  const timer=setInterval(update,250);update();
  window.__winkRevealControls=reveal;
  window.__winkViewingDispose=()=>{abort.abort();clearInterval(timer);style.remove();document.body?.classList.remove('wink-tv-watching','wink-tv-cursor-hidden')};
})();
