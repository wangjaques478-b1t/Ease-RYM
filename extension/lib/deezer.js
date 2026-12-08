'use strict';
(() => {
  const origins = ['https://api.deezer.com/*'];
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const norm = value => clean(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]/gu, '');
  const artistNorm = value => norm(clean(value).replace(/^the\s+/i, ''));
  const aliases = value => [clean(value).replace(/\s*\[[^\]]+\]/g, ''), ...Array.from(clean(value).matchAll(/\[([^\]]+)\]/g), x => x[1])].filter(Boolean);
  const albumNorm = value => norm(clean(value).replace(/\s+-\s+(?:single|ep)$/i, '')
    .replace(/[\[(][^\])]*(?:remaster|deluxe|anniversary|edition|expanded|bonus|version|white album|stereo|mono|\d{4} mix)[^\])]*[\])]/gi, ''));
  const cacheKey = entry => 'ne_deezer_representative_v1:' + JSON.stringify([clean(entry.title).toLowerCase(), clean(entry.artist).toLowerCase()]);
  const validId = value => /^[1-9]\d*$/.test(String(value));
  function create({ request, store, allowed = async () => true, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    let tail = Promise.resolve(), nextAt = 0, until = 0, running = 0, initialized;
    const waiters = [], pending = new Map();
    const read = async key => { try { return (await store?.get?.(key))?.[key]; } catch (_) { return undefined; } };
    const write = async value => { try { await store?.set?.(value); } catch (_) { /* 查询结果不因缓存配额不足而丢失。 */ } };
    const initialize = () => initialized ||= (async () => { const prior = await read('ne_deezer_budget_v1'); nextAt = Number(prior?.nextAt) || 0; until = Number(prior?.until) || 0; })();
    const paused = message => Object.assign(Error(message), { batchPaused: true });
    async function cool(message, retryMs = 60000) {
      const delay=Number.isFinite(retryMs)&&retryMs>0?retryMs:60000;
      until = Math.max(until, now() + Math.max(60000, delay));
      await write({ ne_deezer_budget_v1: { nextAt, until } }); throw paused(message + '；已暂停查询，请稍后重试');
    }
    async function get(url, stopped) {
      const check = async () => {
        if (stopped()) throw paused('查询已暂停，尚未查询项保留');
        if (!await allowed()) throw paused('请先在扩展设置启用 Deezer 查询');
        if (until > now()) throw paused('Deezer 正在冷却，剩余 ' + Math.ceil((until - now()) / 1000) + ' 秒');
      };
      const admission = tail.catch(() => {}).then(async () => {
        await initialize(); await check();
        while (running >= 3) { await new Promise(resolve => waiters.push(resolve)); await check(); }
        if (nextAt > now()) await sleep(nextAt - now());
        await check(); nextAt = now() + 700;
        await write({ ne_deezer_budget_v1: { nextAt, until } }); running++;
      });
      tail = admission.catch(() => {});
      return admission.then(async () => {
        try {
          let response;
          try { response = await request(url); }
          catch (_) { return await cool('Deezer 连接失败或超时，请检查当前网络节点'); }
          if (!response?.ok) {
            const retry = response?.headers?.get?.('Retry-After');
            const delay = /^\d+$/.test(retry || '') ? Number(retry) * 1000 : Math.max(0, Date.parse(retry) - now());
            return await cool('Deezer 请求失败（HTTP ' + (response?.status || 0) + '）', delay || 60000);
          }
          let data;
          try { data = await response.json(); } catch (_) { return await cool('Deezer 响应无法解析'); }
          if (data?.error) return await cool('Deezer 接口错误（' + clean(data.error.code) + '）：' + clean(data.error.message));
          if (!Array.isArray(data?.data)) return await cool('Deezer 搜索响应无效');
          if (!data.data.length && Number(data.total) > 0) return await cool('Deezer 显示有结果但未返回列表，当前网络或地区可能不可用');
          return data.data;
        } finally { running--; waiters.shift()?.(); }
      });
    }
    async function resolve(titleValue, artistValue, { stopped = () => false, useCache = true } = {}) {
      const entry = { title: clean(titleValue), artist: clean(artistValue) };
      if (!entry.title || !entry.artist || entry.title.length > 500 || entry.artist.length > 500) throw Error('专辑和艺人不能为空，且各最多 500 字');
      const key = cacheKey(entry);
      if (useCache) {
        const hit = await read(key);
        if (hit?.expires > now() && hit.result?.provider === 'Deezer' && clean(hit.result.title) && clean(hit.result.artist)) return { ...hit.result, ok: true, found: true, cached: true };
      }
      if (pending.has(key)) return pending.get(key);
      const task = (async () => {
        const url = 'https://api.deezer.com/search/track?' + new URLSearchParams({ q: entry.artist + ' ' + entry.title, order: 'RANKING', limit: '10' });
        const results = await get(url, stopped);
        if (results.length && !results.some(t => clean(t?.title) && clean(t?.artist?.name) && clean(t?.album?.title))) return await cool('Deezer 响应缺少歌曲或专辑字段');
        const index = results.findIndex(t => validId(t?.id) && validId(t?.album?.id) && clean(t.title) && clean(t.artist?.name)
          && aliases(entry.artist).some(a => artistNorm(a) === artistNorm(t.artist.name)) && albumNorm(t.album.title) === albumNorm(entry.title));
        if (index < 0) return { ok: true, found: false, reason: 'Deezer 本次搜索未匹配艺人及专辑，已跳过' };
        const song = results[index];
        return { ok: true, found: true, title: clean(song.title), artist: clean(song.artist.name), album: clean(song.album.title), provider: 'Deezer', selection: 'representative',
          url: 'https://www.deezer.com/album/' + song.album.id, trackUrl: 'https://www.deezer.com/track/' + song.id,
          evidence: 'Deezer 搜索第 ' + (index + 1) + ' 条；艺人及所属专辑匹配，按返回顺序选择，不代表播放次数排名' };
      })().finally(() => pending.delete(key));
      pending.set(key, task); return task;
    }
    async function lookupMany(entries, { onProgress = () => {}, stopped = () => false, useCache = true } = {}) {
      if (!Array.isArray(entries) || !entries.length || entries.length > 1000) throw Error('一次请提供 1–1,000 张专辑');
      const rows = entries.map(e => { const title = clean(e?.title), artist = clean(e?.artist); if (!title || !artist || title.length > 500 || artist.length > 500) throw Error('专辑或艺人无效'); return { title, artist, state: 'pending' }; });
      const began = now(), results = new Map(); let cursor = 0, halted = false, message = '';
      const snapshot = () => ({ ok: true, provider: 'Deezer', mode: 'representative', rows, total: rows.length, completed: rows.filter(r => r.state !== 'pending').length,
        paused: halted || stopped(), message, stage: halted || stopped() ? 'Deezer 查询已暂停' : rows.some(r => r.state === 'pending') ? 'Deezer 查询中' : 'Deezer 查询完成', elapsedMs: now() - began });
      async function worker() {
        while (!halted && !stopped() && cursor < rows.length) {
          const row = rows[cursor++];
          try { const key=cacheKey(row);if(!results.has(key))results.set(key,resolve(row.title,row.artist,{stopped:()=>halted||stopped(),useCache}));
            const result = await results.get(key);
            if (result.found) Object.assign(row, { state: 'found', result }); else Object.assign(row, { state: 'unmatched', reason: result.reason });
          } catch (error) { halted = true; message ||= error.message; Object.assign(row, { state: 'error', reason: error.message }); }
          await onProgress(snapshot());
        }
      }
      await onProgress(snapshot()); await Promise.all(Array.from({ length: Math.min(3, rows.length) }, worker));
      if (stopped() && !message) message = '已暂停，尚未查询项保留；不是未匹配';
      await onProgress(snapshot()); return snapshot();
    }
    return { resolve, lookupMany };
  }
  const api = { create, origins, cacheKey, clean, albumNorm };
  if (typeof module === 'object' && module.exports) module.exports = api; else globalThis.NEDeezer = api;
})();
