'use strict';
(() => {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  function releaseUrl(value, base) {
    const url = new URL(value, base), source = new URL(base);
    if (url.origin !== source.origin || url.protocol !== 'https:' || url.username || url.password
      || !/(^|\.)(rateyourmusic|sonemic)\.com$/.test(url.hostname)
      || !/^\/release\/[^/]+\/[^/]+\/[^/]+\/?$/.test(url.pathname)) throw new Error('RYM 专辑地址无效或不是当前同源专辑链接');
    return url.origin + url.pathname;
  }
  function parse(doc, entry, url) {
    if (/just a moment|attention required|verify you are human/i.test(doc.title || '')
      || doc.querySelector('#challenge-form, #cf-challenge-running')) {
      throw Object.assign(new Error('RYM 要求站点验证，请在浏览器打开专辑页完成后重试'), { status: 403 });
    }
    // 曲目表只在标记变化时失效一次，因此行、序号与标题都留了结构级兜底：先按 RYM 的类名取，
    // 取不到再按 tr/[itemprop="track"] 与 /song/、/artist/ 链接这类不随样式改名的特征取。
    const rows = [...new Set(Array.from(doc.querySelectorAll('#tracks .track, #tracks .tracklist_line, #track_listing .tracklist_line, #tracks tr, #tracks [itemprop="track"]')))];
    const numberOf = row => {
      const cell = row.querySelector('.tracklist_num');
      if (cell) return clean(cell.textContent).replace(/\s/g, '');
      const text = Array.from(row.querySelectorAll('td, span, div')).map(node => clean(node.textContent)).find(value => /^\d{1,3}\.$/.test(value));
      return text ? text.replace(/\s/g, '') : '';
    };
    // 保持页面原顺序，不跳过缺失标题的第一行去拿第二首。
    const first = rows.find(row => numberOf(row)) || rows[0];
    // 整页没有曲目表与「曲目表存在但首行不是首曲」是两回事，前者不是暂时故障，也不该被当成待重试。
    if (!rows.length) throw new Error('RYM 专辑页没有曲目表（该发行可能尚未录入），未用其他歌曲替代');
    if (!first) throw new Error('RYM 页面没有可确认的曲目表');
    const number = numberOf(first);
    if (!/^(?:0|1\.?|01|1[.\-]0?1|A(?:0?1)?|I)$/i.test(number)) throw new Error('RYM 曲目表不是从首曲开始（' + number + '），未替换成后续歌曲');
    const name = first.querySelector('.tracklist_title [itemprop="name"] .rendered_text')
      || first.querySelector('.tracklist_title [itemprop="name"]')
      || first.querySelector('[itemprop="name"] .rendered_text')
      || first.querySelector('.tracklist_title .rendered_text')
      || first.querySelector('a[href*="/song/"]')
      || first.querySelector('.tracklist_title');
    const title = clean(name?.textContent);
    if (!title) throw new Error('RYM 首曲缺少可确认的歌曲名称');
    const artists = Array.from(first.querySelectorAll('.tracklist_artist, .tracklist_title .artist, [itemprop="byArtist"] [itemprop="name"], a[href^="/artist/"]'))
      .map(node => clean(node.textContent)).filter(Boolean);
    const artist = [...new Set(artists)].join(' / ') || clean(entry.artist);
    if (!artist || (!artists.length && /^(?:various artists|various|v\.?a\.?)$/i.test(artist))) throw new Error('RYM 首曲未标明实际艺人');
    return { ok: true, found: true, title, artist, album: entry.title, provider: 'RYM', url };
  }
  const legacyKey = entry => 'ne_album_metadata_v1:' + JSON.stringify([clean(entry.title).toLowerCase(), clean(entry.artist).toLowerCase()]);
  // 批读与单查共用的命中校验：过期、空歌名、空艺人都不算命中；旧缓存补齐来源说明，不冒充 RYM 已验证。
  function usable(hit, time) {
    return Boolean(hit?.expires > time && typeof hit.result?.title === 'string' && hit.result.title.trim()
      && typeof hit.result.artist === 'string' && hit.result.artist.trim());
  }
  function fromCache(hit, legacy) {
    return { ok: true, found: true, ...hit.result, cached: true,
      provider: hit.result.provider || (legacy ? '旧缓存（来源未记录）' : 'RYM') };
  }
  function create({ base, fetchPage, storage, external, active = () => true, now = Date.now,
    locks = globalThis.navigator?.locks }) {
    const pending = new Map(), controller = new AbortController();
    const guard = () => { if (controller.signal.aborted || !active()) throw Error('面板已关闭'); };
    const get = async key => { try { return (await storage?.get?.(key))?.[key]; } catch (_) { return undefined; } };
    const set = async (key, value) => {
      try { await storage?.set?.({ [key]: value }); return true; }
      catch (_) { return false; }
    };
    const keyOf = entry => { try { return releaseUrl(entry?.url, base); } catch (_) { return null; } };
    async function readCache(entry, key) {
      const cached = await get(key);
      if (usable(cached, now())) return fromCache(cached, false);
      if (!entry.skipLegacyCache) {
        const prior = await get(legacyKey(entry));
        if (usable(prior, now())) return fromCache(prior, true);
      }
      return null;
    }
    function resolve(entry) {
      const url = releaseUrl(entry.url, base), key = 'ne_rym_first_track_v1:' + url;
      if (pending.has(key)) return pending.get(key);
      const read = async () => {
        guard();
        const cached = await readCache(entry, key);
        guard();
        if (cached) return cached;
        try {
          const doc = await fetchPage(url);
          guard();
          const result = parse(doc, entry, url);
          const saved = await set(key, {expires:now()+30*86400000,result});
          guard();
          return saved ? result : {...result,cacheWriteFailed:true};
        } catch (error) {
          guard();
          const original = Object.assign(Error(error.message || 'RYM 页面读取失败'), {url,status:error.status});
          if (!external) throw original;
          // 仅兼容已显式注入的旧调用，当前 List 不接入外部首曲查询。
          try {
            const result = await external(entry);
            guard();
            if (result?.ok && result.found && result.title && result.artist) return result;
            throw Error(result?.message || result?.reason || '备用曲库未取得首曲');
          } catch (fallbackError) {
            guard();
            throw Object.assign(Error(original.message+'；备用曲库：'+(fallbackError.message || '查询失败')), {url,status:error.status});
          }
        }
      };
      const task = (async () => {
        guard();
        const cached = await readCache(entry, key);
        guard();
        if (cached) return cached;
        // 旧冷却记录保留但不读取。只锁同一发行，不给不同专辑添加等待或固定间隔。
        return locks?.request
          ? locks.request('ease-rym-album:'+url, {signal:controller.signal}, read)
          : read();
      })().finally(() => pending.delete(key));
      pending.set(key, task);
      return task;
    }
    async function cachedMany(entries){
      // 每项优先读发行 URL 缓存；同名不同发行时只读发行缓存，不让标题+艺人旧记录串版。
      const pairs=entries.map(entry=>{
        const url=keyOf(entry);
        if(!url)return [];
        const keys=[{key:'ne_rym_first_track_v1:'+url,legacy:false}];
        if(!entry.skipLegacyCache)keys.push({key:legacyKey(entry),legacy:true});
        return keys;
      });
      let values;try{values=await storage?.get?.([...new Set(pairs.flat().map(item=>item.key))]);}catch(_){values={};}
      const time=now();
      return pairs.map(keys=>{for(const item of keys){const hit=values?.[item.key];if(usable(hit,time))return fromCache(hit,item.legacy);}return null;});
    }
    return { resolve, cachedMany, keyOf, dispose:()=>controller.abort() };
  }
  async function remember(doc,entry,base,storage){
    const url=releaseUrl(entry.url,base),result=parse(doc,entry,url);
    // 正常浏览只写首曲缓存，不改动旧设置、冷却记录或任务数据。
    try { await storage.set({['ne_rym_first_track_v1:'+url]:{expires:Date.now()+30*86400000,result}}); }
    catch (_) { result.cacheWriteFailed=true; }
    return result;
  }
  const api = { create, parse, releaseUrl, remember };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NERYMFirstTrack = api;
})();
