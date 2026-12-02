'use strict';
(() => {
  // 只保留 iTunes：MusicBrainz 的覆盖率与访问限制都不足以当备用曲库，v0.2.47 起不再请求它。
  const origins = ['https://itunes.apple.com/*'];
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  function create({ request, store, spotifyLookup, canFallback = async () => true, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
    const tails = {};
    const next = {}, blocked = {}, pending = new Map();
    async function get(provider, url) {
      // 各曲库独立排队；保留来源自己的请求间隔。
      const run = (tails[provider] || Promise.resolve()).catch(() => {}).then(async () => {
        if ((blocked[provider] || 0) > now()) throw new Error(provider + ' 因限流或连接失败暂停，剩余 '
          + Math.ceil((blocked[provider] - now()) / 1000) + ' 秒；正在尝试备用曲库');
        const wait = (next[provider] || 0) - now();
        if (wait > 0) await sleep(wait);
        next[provider] = now() + 3100;
        if (store?.set) await store.set({ ne_metadata_budget_v1: next });
        let response;
        try { response = await request(url); }
        catch (err) {
          // 超时的来源不再让同一批后续专辑逐一等待；其余来源仍可使用。
          blocked[provider] = now() + 60000;
          if (store?.set) await store.set({ ne_metadata_cooldown_v1: blocked });
          throw new Error(provider + (/timeout|timed out|abort/i.test(String(err?.name) + ' ' + String(err?.message))
            ? ' 连接超时，已暂停 60 秒' : ' 连接失败，已暂停 60 秒'));
        }
        if (!response?.ok) {
          if ([429, 500, 502, 503, 504].includes(response?.status)) {
            const retry = Number(response.headers?.get('Retry-After'));
            blocked[provider] = now() + Math.max(60000, Math.min(900000, (retry || 60) * 1000));
            if (store?.set) await store.set({ ne_metadata_cooldown_v1: blocked });
          }
          throw new Error(provider + ' 请求失败（HTTP ' + (response?.status || 0) + '）');
        }
        try { return await response.json(); }
        catch (err) {
          if (err?.name !== 'SyntaxError') {
            blocked[provider] = now() + 60000;
            if (store?.set) await store.set({ ne_metadata_cooldown_v1: blocked });
          }
          throw new Error(provider + (err?.name === 'SyntaxError' ? ' 响应不是有效 JSON' : ' 读取响应失败或超时，已暂停 60 秒'));
        }
      });
      tails[provider] = run.catch(() => {});
      return run;
    }
    let loaded;
    async function itunes(title, artist) {
      const search = new URL('https://itunes.apple.com/search');
      search.search = new URLSearchParams({ term: title + ' ' + artist, media: 'music', entity: 'album', country: 'US', limit: '1' });
      const data = await get('iTunes', search.href);
      if (!Array.isArray(data.results)) throw new Error('iTunes 搜索响应无效');
      const album = data.results[0];
      if (!album) return null;
      if (!/^[1-9]\d*$/.test(String(album.collectionId))) throw new Error('iTunes 专辑 ID 无效');
      const detail = await get('iTunes', 'https://itunes.apple.com/lookup?id=' + album.collectionId + '&entity=song&country=US&limit=200');
      if (!Array.isArray(detail.results)) throw new Error('iTunes 曲目响应无效');
      const song = detail.results.filter(x => x.wrapperType === 'track' && x.kind === 'song' && String(x.collectionId) === String(album.collectionId))
        .sort((a,b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber)[0];
      if (!song) return null;
      // 曲目缺号时不能把缺失的首曲悄悄换成后面的歌曲。
      if (song.discNumber !== 1 || song.trackNumber !== 1) throw new Error('iTunes 没有返回第 1 碟第 1 首，无法确认首曲');
      return { title: clean(song.trackName), artist: clean(song.artistName || album.artistName), album: clean(album.collectionName),
        provider: 'iTunes', url: 'https://music.apple.com/us/album/' + album.collectionId };
    }
    async function resolve(titleValue, artistValue) {
      const title = clean(titleValue), artist = clean(artistValue);
      if (!title || !artist || title.length > 500 || artist.length > 500) throw new Error('专辑标题和艺人不能为空，且各最多 500 字');
      const key = 'ne_album_metadata_v1:' + JSON.stringify([title.toLowerCase(), artist.toLowerCase()]);
      if (pending.has(key)) return pending.get(key);
      const run = (async () => {
        loaded ||= (async () => {
          Object.assign(next, (await store?.get('ne_metadata_budget_v1'))?.ne_metadata_budget_v1 || {});
          Object.assign(blocked, (await store?.get('ne_metadata_cooldown_v1'))?.ne_metadata_cooldown_v1 || {});
        })();
        await loaded;
        const cached = (await store?.get(key))?.[key];
        if (cached?.expires > now() && cached.result?.title && cached.result?.artist) return { ok: true, found: true, ...cached.result, cached: true };
        const failures = [];
        const lookups = spotifyLookup ? [{ name: 'Spotify', lookup: spotifyLookup }] : [];
        if (await canFallback()) lookups.push({ name: 'iTunes', lookup: itunes });
        for (const { name, lookup } of lookups) {
          try {
            const result = await lookup(title, artist);
            if (!result) continue;
            if (!result.title || !result.artist) throw new Error(result.provider + ' 首曲缺少歌名或歌手');
            if (store?.set) await store.set({ [key]: { expires: now() + 30 * 86400000, result } });
            return { ok: true, found: true, ...result };
          } catch (err) {
            const message = err.message || '查询失败';
            failures.push(message.startsWith(name) ? message : name + '：' + message);
          }
        }
        if (failures.length) throw new Error(failures.join('；') + '。其他曲库未取得首曲，请稍后重新生成；已取得的首曲会保留缓存。');
        return { ok: true, found: false, reason: '已连接或启用的曲库均未找到可用首曲（可能未收录或缺少曲目）' };
      })().finally(() => pending.delete(key));
      pending.set(key, run); return run;
    }
    return { resolve };
  }
  const api = { create, origins };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEAlbumMetadata = api;
})();
