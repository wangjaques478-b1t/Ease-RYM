'use strict';
(() => {
  const AOTY = typeof module === 'object' && module.exports ? require('./aoty.js') : EaseAOTY;
  const {route, text, tracks, context, score} = AOTY;
  function item(row, page, index) {
    const link = row.querySelector('.albumTitle a[href*="/album/"], .songTitle a[href*="/song/"], .albumTitle a[href*="/song/"], .albumListTitle a[href*="/album/"], .image a[href*="/album/"], .userCover a[href*="/album/"]');
    const entity = route(link?.getAttribute('href'), page.sourceUrl);
    if (!entity || !['album','song'].includes(entity.type) || new URL(entity.sourceUrl).origin !== new URL(page.sourceUrl).origin)
      throw Error('第 ' + (index+1) + ' 项没有可核对的专辑或歌曲链接，请检查清单。');
    let title = text(row.querySelector('.albumTitle a[href*="/album/"], .songTitle a, .albumTitle a[href*="/song/"], .albumListTitle a[href*="/album/"]') || row.querySelector('.albumTitle, .songTitle'));
    let artist = text(row.querySelector('.artistName, .artistTitle, .albumListArtist'));
    if (!artist && row.matches('.albumListRow')) {
      const parts = title.split(/\s+[-–—]\s+/);
      if (parts.length === 2) [artist,title] = parts;
    }
    if (!title || !artist) throw Error('第 ' + (index+1) + ' 项无法分清艺人和标题，请检查清单。');
    return {type:entity.type, title, artist, url:entity.sourceUrl, position:index+1};
  }
  function rowsFor(doc, page) {
    const selector = {ratings:'.albumBlock',userList:'.userListRow',media:'.albumListRow',chart:'.albumListRow'}[page.kind];
    if (!selector) return [];
    return [...doc.querySelectorAll(selector)].filter(row =>
      !row.closest('nav, aside, header, footer, .rightBox, .sidebar, .recommendations, .blurb'));
  }
  const model = {
    site:'AOTY', currentPageOnly:true, lookupConcurrency:16, lookupConcurrencyOptions:[1,4,8,16],
    help:() => '只读取当前页已加载条目，取原曲目表首曲（含前奏）。并发可选 1、4、8、16，无固定请求间隔，不进入错误冷却。失败项保留明细，其余继续读取，按原顺序保留重复项。',
    migration:entries => NEListImport.migration(entries),
    canonical(url) {
      const page = route(url);
      if (page?.type !== 'list') throw Error('无效的 AOTY 清单地址');
      return page.sourceUrl;
    },
    parse(doc, url) {
      const page = route(url);
      const entries = rowsFor(doc, page).map((row,i) => item(row,page,i));
      return {entries, source:page.sourceUrl, next:null};
    }
  };
  function readRatings(doc, value) {
    const page = route(value);
    if (page?.kind !== 'ratings') throw Error('请打开 AOTY 用户的 Ratings 页');
    const rows = rowsFor(doc,page);
    if (!rows.length || rows.length > 1000) throw Error('当前页没有可读评分，或超过 1000 张专辑。');
    const entries = [];
    for (const [i,row] of rows.entries()) {
      const values = [...row.querySelectorAll('.ratingBlock .rating')].filter(n => {
        const box = n.closest('.ratingRow, .ratingRowContainer') || n.closest('.ratingBlock');
        return !/critic score|user score|community score/i.test(text(box)) &&
          (box.querySelector('.ratingText') || box.matches('.personalRating, .userRating'));
      });
      if (values.length !== 1) throw Error('第 ' + (i+1) + ' 张无法区分个人评分与均分，已停止读取。');
      const raw = text(values[0]);
      if (/^(?:NR|N\/A|–|—|-)?$/i.test(raw)) continue;
      const n = score(raw);
      if (n === null) throw Error('第 ' + (i+1) + ' 张评分格式无法识别。');
      entries.push({...item(row,page,i), score:n});
    }
    if (!entries.length) throw Error('当前页没有已评分专辑。');
    return {identity:{username:page.username, id:'aoty:'+page.sourceUrl, start:page.sourceUrl},
      snapshot:{entries}, skipped:rows.length-entries.length};
  }
  function ratings() {
    const initial = readRatings(document, location.href);
    const fingerprint = JSON.stringify(initial);
    return {site:'AOTY', subscribe:()=>()=>{}, async get() {
      if (JSON.stringify(readRatings(document,location.href)) !== fingerprint)
        throw Error('AOTY 当前页的用户、条目或分数已变化，请重新打开面板。');
      return initial;
    }};
  }

  const cacheKey = id => 'ne_aoty_first_track_v1:' + id;
  const storage = () => chrome.storage.local;
  const currentOrigin = () => {
    try { return typeof location === 'undefined' ? '' : location.origin; } catch (_) { return ''; }
  };
  // 发行键只认同源 album 路由里的数字 ID；路由无效时返回 null，调用方不得联网。
  function keyOf(entry) {
    try {
      const page = route(entry?.url);
      if (page?.type !== 'album') return null;
      if (currentOrigin() && new URL(page.sourceUrl).origin !== currentOrigin()) return null;
      return page.entityId;
    } catch (_) { return null; }
  }
  // 批读与单查共用同一套命中校验：过期、空歌名、空艺人、明确指向其他发行的记录都不算命中。
  function accepted(entry, hit, time = Date.now()) {
    const id = keyOf(entry);
    if (!id || !hit || !(hit.expires > time)) return null;
    const result = hit.result;
    if (!result || typeof result.title !== 'string' || !result.title.trim()
      || typeof result.artist !== 'string' || !result.artist.trim()) return null;
    if (result.url) {
      const page = route(result.url);
      if (page && page.entityId !== id) return null;
    }
    return {ok: true, found: true, cached: true, title: result.title, artist: result.artist,
      album: result.album, provider: result.provider || 'AOTY', url: result.url, evidence: result.evidence};
  }
  async function cachedMany(entries) {
    const keys = entries.map(entry => { const id = keyOf(entry); return id ? cacheKey(id) : null; });
    const wanted = [...new Set(keys.filter(Boolean))];
    let values = {};
    if (wanted.length) {
      try { values = (await storage().get(wanted)) || {}; } catch (_) { values = {}; }
    }
    const time = Date.now();
    return keys.map((key, index) => key ? accepted(entries[index], values[key], time) : null);
  }
  async function remember(doc, ctx) {
    const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
    if (canonical && route(canonical,ctx.sourceUrl)?.entityId !== ctx.entityId) throw Error('AOTY 返回了其他专辑，未保存首曲。');
    const row = tracks(doc,ctx)[0];
    if (!/^0*1\.?$/.test(row?.number || '') || !row.ctx.title?.trim?.() || !row.ctx.artist?.trim?.())
      throw Error('AOTY 未能确认第 1 首曲目');
    const result = {ok:true, found:true, provider:'AOTY', url:ctx.sourceUrl, album:ctx.title,
      title:row.ctx.title, artist:row.ctx.artist};
    try { await storage().set({[cacheKey(ctx.entityId)]:{result,expires:Date.now()+30*86400000}}); }
    catch (_) { result.cacheWriteFailed = true; }
    return result;
  }
  function lookup(active) {
    const abort = new AbortController();
    const pending = new Map();
    const guard = () => { if (!active() || abort.signal.aborted) throw Error('清单已关闭'); };
    function resolve(entry) {
      const page = route(entry.url);
      if (page?.type !== 'album' || (currentOrigin() && new URL(page.sourceUrl).origin !== currentOrigin()))
        return Promise.reject(Error('无效的 AOTY 专辑来源'));
      const key = cacheKey(page.entityId);
      if (pending.has(key)) return pending.get(key);
      const cached = async () => {
        try { return accepted(entry, (await storage().get(key))?.[key]); }
        catch (_) { return null; }
      };
      const read = async () => {
        guard();
        // 只对同一发行加锁。不同专辑可以并行，等另一页完成的发行直接复用缓存。
        const hit = await cached();
        if (hit) return hit;
        guard();
        let doc;
        try {
          const request = new AbortController();
          const cancel = () => request.abort();
          const timeout = setTimeout(cancel,15000);
          abort.signal.addEventListener('abort',cancel,{once:true});
          try {
            const response = await fetch(page.sourceUrl,{credentials:'same-origin',redirect:'error',signal:request.signal});
            if (!response.ok) throw Object.assign(Error('HTTP ' + response.status), {status:response.status});
            doc = new DOMParser().parseFromString(await response.text(),'text/html');
          } finally {
            clearTimeout(timeout);
            abort.signal.removeEventListener('abort',cancel);
          }
          if (/just a moment|verify you|access denied|security check/i.test(doc.title) ||
              doc.querySelector('#challenge-form, #cf-challenge-running')) throw Error('需要站点验证');
        } catch (e) {
          guard();
          throw Object.assign(Error('AOTY 页面读取失败（' + e.message + '）'), {url:page.sourceUrl,status:e.status});
        }
        guard();
        const ctx = context(doc,page.sourceUrl);
        if (!ctx) throw Object.assign(Error('AOTY 专辑页面结构无法识别。'), {url:page.sourceUrl});
        const result = await remember(doc,ctx);
        guard();
        return result;
      };
      const task = (async () => {
        guard();
        const hit = await cached();
        guard();
        if (hit) return hit;
        // 旧版 ne_aoty_cooldown_v1 记录不再参与调度，也不删除其他用户数据。
        const locks = globalThis.navigator?.locks;
        return locks?.request ? locks.request('ease-aoty-album:' + page.entityId, {signal:abort.signal}, read) : read();
      })().finally(() => pending.delete(key));
      pending.set(key, task);
      return task;
    }
    return {resolve, cachedMany, keyOf, dispose:()=>abort.abort()};
  }
  const api = {model, rowsFor, ratings, remember, lookup, reserve:(...args) => (globalThis.NEListImportUI || require('./list-import-ui.js')).reserve('AOTY',...args), keyOf, cachedMany};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.EaseAOTYLibrary = api;
})();
