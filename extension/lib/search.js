'use strict';
(() => {
  const keys = { 1: ['songs', 'songCount'], 10: ['albums', 'albumCount'], 100: ['artists', 'artistCount'] };
  const routes = ['/api/search/get', '/weapi/search/get', '/weapi/cloudsearch/pc'];
  const budgets = new Map();
  const songCoverCache = new Map();
  const songCover = song => song.album?.picUrl || song.al?.picUrl || song.album?.blurPicUrl || song.al?.blurPicUrl || '';
  async function withSongCovers(songs, { request }) {
    const covers = new Map();
    const missing = [];
    for (const song of songs) {
      const key = String(song.id);
      const cached = songCoverCache.get(key);
      const cover = songCover(song) || (cached?.until > Date.now() ? cached.cover : '');
      if (cover) covers.set(key, cover);
      else if (/^\d+$/.test(key) && key !== '0') missing.push(key);
    }
    // 老搜索接口只带 picId（可能超过 JS 安全整数），不能据此拼图片地址。
    // 一次批量读取缺图歌曲的详情；缓存命中的搜索结果也能补齐，不重放搜索。
    if (missing.length) {
      try {
        const c = JSON.stringify([...new Set(missing)].map(id => ({ id })));
        const result = await request('https://music.163.com/api/v3/song/detail?c=' + encodeURIComponent(c));
        if (result?.status === 200 && result.json?.code === 200 && Array.isArray(result.json.songs)) {
          for (const song of result.json.songs) {
            const cover = songCover(song);
            if (cover) {
              const key = String(song.id);
              covers.set(key, cover);
              songCoverCache.set(key, { cover, until: Date.now() + 86400000 });
            }
          }
          while (songCoverCache.size > 500) songCoverCache.delete(songCoverCache.keys().next().value);
        }
      } catch (_) { /* 封面失败不影响搜索结果与播放，不逐首重试。 */ }
    }
    return songs.map(song => ({ ...song, album: { ...(song.album || song.al || {}), picUrl: covers.get(String(song.id)) || '' } }));
  }
  const clone = value => JSON.parse(JSON.stringify(value));
  const stateKey = scope => 'ne_search_budget_v1:' + scope;
  const cacheKey = scope => 'ne_search_cache_v2:' + scope;
  const diagnosticKey = scope => 'ne_search_diagnostic_v1:' + scope;
  const fresh = () => ({ tail: Promise.resolve(), pending: new Map(), cache: new Map(),
    nextAt: 0, until: 0, strikes: 0, code: null, status: 0, preferred: {}, storageError: false,
    diagnostic: { queries: 0, requests: 0, cacheHits: 0, coalesced: 0, rejections: 0, events: [] } });
  function budgetFor(scope) {
    if (!budgets.has(scope)) budgets.set(scope, fresh());
    return budgets.get(scope);
  }
  async function read(storage, key, budget) {
    try { return (await storage?.get?.(key))?.[key]; }
    catch (_) { budget.storageError = true; return null; }
  }
  async function write(storage, values, budget) {
    try { await storage?.set?.(values); } catch (_) { budget.storageError = true; }
  }
  async function load(budget, scope, storage) {
    budget.loading ||= (async () => {
      const saved = await read(storage, stateKey(scope), budget);
      if (saved) {
        for (const key of ['nextAt', 'until', 'strikes', 'status']) if (Number.isFinite(saved[key]) && saved[key] >= 0) budget[key] = saved[key];
        if (Number.isFinite(saved.code)) budget.code = saved.code;
        for (const type of Object.keys(keys)) if (routes.includes(saved.preferred?.[type])) budget.preferred[type] = saved.preferred[type];
      }
      const cached = await read(storage, cacheKey(scope), budget);
      if (Array.isArray(cached)) for (const [key, entry] of cached.slice(-200)) {
        if (typeof key === 'string' && Number.isFinite(entry?.until) && Array.isArray(entry.items)) budget.cache.set(key, entry);
      }
      const diagnostic = await read(storage, diagnosticKey(scope), budget);
      if (diagnostic && Array.isArray(diagnostic.events)) budget.diagnostic = diagnostic;
    })();
    return budget.loading;
  }
  async function save(budget, scope, storage) {
    await write(storage, { [stateKey(scope)]: { nextAt: budget.nextAt, until: budget.until,
      strikes: budget.strikes, code: budget.code, status: budget.status, preferred: budget.preferred },
    [diagnosticKey(scope)]: budget.diagnostic }, budget);
  }
  function rateError(budget, now) {
    return Object.assign(new Error('网易云搜索暂时不可用（HTTP ' + budget.status + '/code ' + (budget.code ?? 405) + '），已停止后续搜索。请至少等待 '
      + Math.max(1, Math.ceil((budget.until - now()) / 1000)) + ' 秒后手动重试；本机冷却不代表服务器已解除限制。'),
    { rateLimited: true, retryAt: budget.until, code: budget.code ?? 405 });
  }
  function classify(result) {
    const status = Number(result?.status || 0), code = Number(result?.json?.code);
    if ([403, 405, 429, 503].includes(status) || [-460, -462, 405, 429, 503, 8821].includes(code)) return 'blocked';
    if (status === 401 || code === 301 || code === 401) return 'auth';
    if (result?.networkError || !status) return 'network';
    // 只有明确的端点不存在/未实现才换端点；拒绝、超时、HTML、空结果都不重放。
    if ([404, 501].includes(status) || [404, 501].includes(code)) return 'unsupported';
    return status === 200 && code === 200 ? 'success' : 'error';
  }
  async function query(keyword, type, limit, { request, weapi, scope, storage,
    now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    const budget = scope ? budgetFor(scope) : fresh();
    const id = JSON.stringify([type, limit, keyword.trim().toLowerCase()]);
    await load(budget, scope, storage);
    budget.diagnostic.queries++;
    if (budget.pending.has(id)) {
      budget.diagnostic.coalesced++;
      return clone(await budget.pending.get(id));
    }
    const work = budget.tail.catch(() => {}).then(async () => {
      const cached = budget.cache.get(id);
      if (cached?.until > now()) {
        budget.diagnostic.cacheHits++;
        await save(budget, scope, storage);
        return clone(cached.items);
      }
      if (budget.until > now()) throw rateError(budget, now);
      const [key, count] = keys[type];
      const payload = { s: keyword, type, limit, offset: 0, total: true };
      const preferred = budget.preferred[type];
      const order = preferred ? [preferred, ...routes.filter(route => route !== preferred)] : routes;
      for (const route of order) {
        if (scope && budget.nextAt > now()) await sleep(budget.nextAt - now());
        if (budget.until > now()) throw rateError(budget, now);
        const start = now();
        budget.nextAt = start + 1500;
        budget.diagnostic.requests++;
        await save(budget, scope, storage);
        let result;
        try {
          result = route === routes[0]
            ? await request('https://music.163.com/api/search/get?' + new URLSearchParams({ s: keyword, type, limit, offset: 0 }))
            : await weapi(route.slice('/weapi'.length), payload);
        } catch (_) { result = { networkError: true }; }
        const kind = classify(result);
        const numericCode = Number(result?.json?.code);
        const event = { at: start, route, type, status: Number(result?.status || 0),
          code: Number.isFinite(numericCode) ? numericCode : null,
          via: ['web', 'background-web'].includes(result?.via) ? result.via : scope === 'bridge' ? 'bridge' : 'direct',
          durationMs: Math.max(0, now() - start), kind, requestNumber: budget.diagnostic.requests };
        const items = result?.json?.result?.[key];
        const valid = kind === 'success' && (Array.isArray(items) || result?.json?.result?.[count] === 0);
        if (kind === 'success' && !valid) event.kind = 'invalid';
        budget.diagnostic.events.push(event);
        budget.diagnostic.events = budget.diagnostic.events.slice(-40);
        if (kind === 'blocked') {
          budget.strikes = Math.min(budget.strikes + 1, 5);
          budget.code = event.code ?? event.status;
          budget.status = event.status;
          const retrySeconds = Number(result?.retryAfter);
          const retryAt = Number.isFinite(retrySeconds) ? now() + Math.max(0, retrySeconds) * 1000 : Date.parse(result?.retryAfter);
          budget.until = Math.max(now() + Math.min(60000 * 2 ** (budget.strikes - 1), 900000), Number.isFinite(retryAt) ? retryAt : 0);
          budget.diagnostic.rejections++;
          budget.diagnostic.firstRejected ||= { ...event };
          budget.diagnostic.lastRejected = { ...event };
          await save(budget, scope, storage);
          throw rateError(budget, now);
        }
        if (valid) {
          const found = items || [];
          budget.preferred[type] = route;
          budget.strikes = 0; budget.until = 0; budget.code = null; budget.status = 0;
          budget.cache.delete(id);
          budget.cache.set(id, { until: now() + (found.length ? 86400000 : 300000), items: clone(found) });
          // 数量与大小双重限制，避免把浏览器本机存储写满。
          for (const [key, entry] of budget.cache) if (entry.until <= now()) budget.cache.delete(key);
          while (budget.cache.size > 200 || JSON.stringify([...budget.cache]).length > 1000000) budget.cache.delete(budget.cache.keys().next().value);
          await write(storage, { [cacheKey(scope)]: [...budget.cache] }, budget);
          await save(budget, scope, storage);
          return clone(found);
        }
        await save(budget, scope, storage);
        if (kind === 'unsupported') continue;
        const hint = kind === 'auth' ? '登录验证未通过，请重新检测账号'
          : kind === 'network' ? '请求失败或超时' : '接口拒绝或返回数据异常';
        throw new Error('网易云搜索失败（HTTP ' + event.status + '/code ' + (event.code ?? '非 JSON') + '）：' + hint
          + '；已停止换接口重试，这不表示曲库没有收录。');
      }
      throw new Error('网易云搜索端点均不受支持，已停止搜索。');
    });
    budget.tail = work.catch(() => {});
    budget.pending.set(id, work);
    try { return clone(await work); } finally { budget.pending.delete(id); }
  }
  async function diagnostic({ scope, storage, now = Date.now }) {
    const budget = budgetFor(scope);
    await load(budget, scope, storage);
    // 导出只读本机记录，不向网易云发请求或清除冷却。
    const data = clone({ ...budget.diagnostic, cooldownUntil: budget.until, code: budget.code,
      nextAt: budget.nextAt, preferred: budget.preferred, storageError: budget.storageError });
    const last = data.lastRejected;
    const summary = '搜索请求 ' + data.requests + ' 次，缓存命中 ' + data.cacheHits + ' 次，合并重复 ' + data.coalesced + ' 次。'
      + (last ? '最近拒绝：HTTP ' + last.status + '/code ' + last.code + '（第 ' + last.requestNumber + ' 次请求）。' : '尚无搜索限制记录。')
      + (budget.until > now() ? '本机冷却剩余 ' + Math.ceil((budget.until - now()) / 1000) + ' 秒。' : '')
      + (budget.storageError ? '本机存储读写失败，重启后保护状态可能丢失。' : '');
    return { ok: true, summary, diagnostic: data };
  }
  const api = { query, diagnostic, withSongCovers };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NESearch = api;
})();
