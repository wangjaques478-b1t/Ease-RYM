'use strict';
(() => {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const queues = new Map();
  // 请求起点至少间隔 0.35 秒，最多 3 个请求在途，不等待上一张全部返回；
  // 一旦站点返回挑战或限流，就整体退回 1.5 秒并冷却 60 秒，不靠猜测反复试。
  const FAST_GAP = 350, SLOW_GAP = 1500;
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
  function create({ base, fetchPage, storage, external, active = () => true, now = Date.now,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    const pending = new Map();
    const origin = new URL(base).origin;
    if (!queues.has(origin)) queues.set(origin, { tail: Promise.resolve(), nextAt: 0, until: 0, gap: FAST_GAP, running: 0, waiters: [] });
    const queue = queues.get(origin);
    const cooldownKey = 'ne_rym_metadata_cooldown_v1:' + origin;
    const get = async key => { try { return (await storage?.get?.(key))?.[key]; } catch (_) { return undefined; } };
    const set = async (key, value) => { try { await storage?.set?.({ [key]: value }); } catch (_) { /* 缓存写入失败不丢弃已解析结果。 */ } };
    function resolve(entry) {
      const url = releaseUrl(entry.url, base);
      const key = 'ne_rym_first_track_v1:' + url;
      if (pending.has(key)) return pending.get(key);
      const run = (async () => {
        const cached = await get(key);
        if (cached?.expires > now() && cached.result?.title && cached.result?.artist) return { ...cached.result, cached: true };
        // 复用用户已经取得的外部首曲，避免升级后再查一遍那 13 张。
        const legacyKey = 'ne_album_metadata_v1:' + JSON.stringify([clean(entry.title).toLowerCase(), clean(entry.artist).toLowerCase()]);
        const prior = await get(legacyKey);
        if (prior?.expires > now() && prior.result?.title && prior.result?.artist) return { ok: true, found: true, ...prior.result, cached: true };
        let rymError,originalError;
        const admission = queue.tail.catch(() => {}).then(async () => {
          const check = async () => {
            queue.until = Math.max(queue.until, Number(await get(cooldownKey)) || 0);
            if (!active()) throw new Error('面板已关闭');
            if (queue.until > now()) throw Object.assign(new Error('RYM 页面读取已暂停，请稍后重试或在浏览器完成站点验证'),{batchPaused:true,url});
          };
          await check();
          while (queue.running >= 3) { await new Promise(resolve => queue.waiters.push(resolve)); await check(); }
          if (queue.nextAt > now()) await sleep(queue.nextAt - now());
          // 等待起点间隔期间，另一请求也可能刚返回限流；发出前再次检查。
          await check();
          queue.nextAt = now() + queue.gap;
          queue.running++;
        });
        queue.tail = admission.catch(() => {});
        const task = admission.then(async () => {
          try {
            const result = parse(await fetchPage(url), entry, url);
            await set(key, { expires: now() + 30 * 86400000, result });
            return result;
          } catch (err) {
            if ([403, 429, 503].includes(Number(err.status)) || /timeout|timed out|abort|fetch|网络/i.test(String(err.name) + ' ' + String(err.message))) {
              queue.gap = SLOW_GAP;
              queue.until = now() + 60000;
              Object.assign(err,{batchPaused:true,url,retryAt:queue.until});
              await set(cooldownKey, queue.until);
            }
            throw err;
          } finally { queue.running--; queue.waiters.shift()?.(); }
        });
        try { return await task; } catch (err) { originalError=err;rymError = err.message || 'RYM 读取失败'; }
        if (!active()) throw new Error('面板已关闭');
        if(!external)throw originalError;
        // 原曲目表缺失或暂时不可访问时，才按用户已授权的曲库设置补查。
        try {
          const result = await external(entry);
          if (result?.ok && result.found && result.title && result.artist) return result;
          throw new Error(result?.message || result?.reason || '备用曲库未取得首曲');
        } catch (err) {
          // 后备没有结果不能抹掉 RYM 的全局暂停；否则后续几百项会被误报为逐项失败。
          throw Object.assign(new Error(rymError + '；备用曲库：' + (err.message || '查询失败')),
            {batchPaused:Boolean(originalError?.batchPaused),url,retryAt:originalError?.retryAt});
        }
      })().finally(() => pending.delete(key));
      pending.set(key, run);
      return run;
    }
    async function cachedMany(entries){
      const pairs=entries.map(entry=>{
        try{return ['ne_rym_first_track_v1:'+releaseUrl(entry.url,base),'ne_album_metadata_v1:'+JSON.stringify([clean(entry.title).toLowerCase(),clean(entry.artist).toLowerCase()])];}
        catch(_){return [];}
      });
      let values;try{values=await storage?.get?.([...new Set(pairs.flat())]);}catch(_){values={};}
      return pairs.map(keys=>{for(const key of keys){const hit=values?.[key];if(hit?.expires>now()&&hit.result?.title&&hit.result?.artist)return {ok:true,found:true,...hit.result,cached:true};}return null;});
    }
    return { resolve, cachedMany };
  }
  async function remember(doc,entry,base,storage){
    const url=releaseUrl(entry.url,base),result=parse(doc,entry,url),origin=new URL(url).origin;
    await storage.set({['ne_rym_first_track_v1:'+url]:{expires:Date.now()+30*86400000,result},
      ['ne_rym_metadata_cooldown_v1:'+origin]:0});
    const queue=queues.get(origin);if(queue)queue.until=0;
    return result;
  }
  const api = { create, parse, releaseUrl, remember };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NERYMFirstTrack = api;
})();
