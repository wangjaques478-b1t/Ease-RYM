'use strict';
// One read at a time across storefronts and fan pages. Only metadata leaves the worker.
(() => {
  const bc = globalThis.EaseBandcamp || require('./bandcamp.js');
  const cooldown = 'ne_bandcamp_cooldown_v1';
  let memoryUntil = 0;
  function retryTime(value) {
    return /^\d+$/.test(value || '') ? Date.now()+Number(value)*1000 : Date.parse(value) || 0;
  }
  async function read(source, target, allowed) {
    const list = bc.route(source), page = bc.route(target);
    if (list?.type !== 'list' || page?.type !== 'album' || page.sourceUrl !== target)
      throw Error('无效的 Bandcamp 首曲请求');
    return navigator.locks.request('ease-bandcamp-first',async () => {
      const pause = message => ({ok:false,batchPaused:true,message,url:target});
      const key = bc.cacheKey(target);
      const storage = chrome.storage.local;
      if (!await allowed()) return pause('Bandcamp 权限已撤销');
      let state;
      try { state = await storage.get([key,cooldown]); }
      catch { return pause('无法读取 Bandcamp 冷却状态'); }
      const hit = bc.cached(state[key],target);
      if (hit) return hit;
      const now = Date.now();
      if (Math.max(memoryUntil, state[cooldown]?.until || 0) > now) return pause('Bandcamp 请求冷却中，请稍后继续。');
      const wait = state[cooldown]?.next - now;
      if (wait > 0) return {wait:Math.min(wait,2000)};
      try { await storage.set({[cooldown]:{next:now+1500}}); }
      catch { return pause('无法保存 Bandcamp 请求间隔'); }
      let html, retry = 0;
      try {
        const response = await fetch(target,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
          signal:AbortSignal.timeout(15000)});
        if (response.status === 404 || response.status === 410) return {ok:false,message:'专辑不可用（HTTP '+response.status+'）'};
        if (!response.ok) {
          retry = retryTime(response.headers.get('Retry-After'));
          throw Error('HTTP '+response.status);
        }
        html = await response.text();
        if (/<title[^>]*>[^<]*(?:just a moment|verify you|access denied|security check|captcha)|id=["']challenge-form/i.test(html))
          throw Error('需要站点验证');
      } catch (error) {
        memoryUntil = Math.max(Date.now()+900000,retry);
        try { await storage.set({[cooldown]:{until:memoryUntil}}); } catch { /* memory fallback */ }
        return pause('Bandcamp 页面读取暂停（'+error.message+'），请稍后继续。');
      }
      if (!await allowed()) return pause('Bandcamp 权限已撤销');
      try { return await bc.remember(bc.parseAlbum(html,target)); }
      catch (error) { return {ok:false,message:error.message}; }
    });
  }
  if (typeof module === 'object' && module.exports) module.exports = {read};
  else globalThis.EaseBandcampService = {read};
})();
