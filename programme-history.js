/* Durable positions, keyed by channel and official programme identity. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.__winkProgrammeHistory = api;
})(typeof window !== 'undefined' ? window : null, function() {
  const key = 'wink-tv-programme-history-v1';
  function identity(href) {
    try {
      const u = new URL(href, 'https://wink.ru');
      if (u.origin !== 'https://wink.ru' || !/^\/tv\/[^/]+\/player\/?$/.test(u.pathname) || !u.searchParams.get('program') || !(+u.searchParams.get('start_time') > 1e9)) return null;
      return u.pathname + '|' + u.searchParams.get('program') + '|' + u.searchParams.get('start_time');
    } catch { return null; }
  }
  function read(storage) { try { const a=JSON.parse(storage.getItem(key)); return Array.isArray(a) ? a : []; } catch { return []; } }
  function save(storage, href, position) {
    const id=identity(href); if(!id)return;
    const start=+new URL(href,'https://wink.ru').searchParams.get('start_time');
    if (!Number.isFinite(position) || position < start) return;
    try {
      const entries=read(storage);
      entries.unshift({id, position, updated:Date.now()});
      storage.setItem(key,JSON.stringify(entries.filter((x,i)=>i===0||x.id!==id).slice(0,200)));
    } catch {}
  }
  function position(storage, href, session) {
    const id=identity(href); if(!id)return null;
    const start=+new URL(href,'https://wink.ru').searchParams.get('start_time');
    let value=Number(read(storage).find(x=>x.id===id)?.position);
    try { if(!value)value=Number(session?.getItem('wink-tv-position:'+id)); } catch {}
    return value >= start + 5 ? value : null;
  }
  function resumeUrl(storage, href, session) {
    const url=new URL(href,'https://wink.ru'), saved=position(storage,href,session);
    if(saved) { const hash=new URLSearchParams(url.hash.slice(1)); hash.set('wink_resume',String(Math.floor(saved))); url.hash=hash.toString(); }
    return url.href;
  }
  return {identity,save,position,resumeUrl};
});
