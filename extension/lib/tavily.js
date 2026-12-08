'use strict';
(() => {
  const origins = ['https://api.tavily.com/*', 'https://open.spotify.com/*', 'https://itunes.apple.com/*'];
  const SESSION = 'ne_tavily_session_v1', BUDGET = 'ne_tavily_budget_v1';
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const norm = value => clean(value).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const albumNorm = value => norm(clean(value).replace(/\s*[([](?:deluxe|expanded|remaster|anniversary|explicit|standard)[^\])]*[\])]/gi, ''));
  const sameAlbum = (a, b) => Boolean(albumNorm(a) && albumNorm(a) === albumNorm(b));
  const sameArtist = (a, b) => Boolean(norm(a) && norm(b) && (norm(a) === norm(b)
    || clean(a).split(/\s+(?:aka|and|feat\.?|ft\.?)\s+|\s*[,&/]\s*/i).some(x => norm(x) === norm(b))));
  function sourceUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
      const spotify = url.hostname === 'open.spotify.com' && url.pathname.match(/^\/(?:intl-[a-z-]+\/|embed\/)?album\/([a-zA-Z0-9]{22})\/?$/);
      if (spotify) return { kind: 'Spotify 网页', id: spotify[1], url: 'https://open.spotify.com/album/' + spotify[1] };
      const apple = url.hostname === 'music.apple.com' && url.pathname.match(/^\/([a-z]{2})\/album\/(?:[^/]+\/)?(\d+)\/?$/);
      if (apple) return { kind: 'Apple Music', id: apple[2], country: apple[1], url: url.origin + url.pathname };
      if (/^[a-z0-9-]+\.bandcamp\.com$/.test(url.hostname) && /^\/album\/[^/]+\/?$/.test(url.pathname))
        return { kind: 'Bandcamp', url: url.origin + url.pathname, artistSlug: url.hostname.split('.')[0] };
    } catch (_) { /* 非受支持的公开专辑页不读取。 */ }
    return null;
  }
  function spotifyFirst(html, source, title, artist) {
    const match = html.match(/<script\b(?=[^>]*\bid=["']__NEXT_DATA__["'])[^>]*>([\s\S]*?)<\/script>/i);
    if (!match) throw Error('Spotify 网页未返回可解析曲目表（可能需要验证）');
    let entity;
    try { entity = JSON.parse(match[1]).props.pageProps.state.data.entity; }
    catch (_) { throw Error('Spotify 网页曲目数据无效'); }
    if (entity?.type !== 'album' || entity.id !== source.id || !sameAlbum(entity.name || entity.title, title)
      || !sameArtist(entity.subtitle, artist)) return null;
    // embed 的 trackList 是专辑原始顺序，不按热度排序，也不跳过不可播放的前奏。
    const first = entity.trackList?.[0];
    if (!clean(first?.title) || !clean(first?.subtitle) || !/^spotify:track:[a-zA-Z0-9]{22}$/.test(first.uri || ''))
      throw Error('Spotify 网页首曲缺失，未采用后续曲目');
    return { title: clean(first.title), artist: clean(first.subtitle), album: clean(entity.name || entity.title),
      provider: 'Tavily · Spotify 网页', url: source.url, evidence: '公开专辑页原始曲序第 1 首' };
  }
  function appleFirst(data, source, title, artist) {
    if (!Array.isArray(data.results)) throw Error('Apple Music 曲目响应无效');
    const album = data.results.find(x => x.wrapperType === 'collection' && String(x.collectionId) === source.id);
    if (!album || !sameAlbum(album.collectionName, title) || !sameArtist(album.artistName, artist)) return null;
    const tracks = data.results.filter(x => x.kind === 'song' && String(x.collectionId) === source.id)
      .sort((a,b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber);
    const first = tracks[0];
    if (first?.discNumber !== 1 || first.trackNumber !== 1 || !clean(first.trackName) || !clean(first.artistName))
      throw Error('Apple Music 没有返回第 1 碟第 1 首，未采用后续曲目');
    return { title: clean(first.trackName), artist: clean(first.artistName), album: clean(album.collectionName),
      provider: 'Tavily · Apple Music', url: source.url, evidence: '曲库第 1 碟第 1 首' };
  }
  function bandcampFirst(result, source, title, artist) {
    if (/^(various artists|various|v\.?a\.?)$/i.test(clean(artist))) return null;
    const heading = clean(result.title).replace(/\s*[-|]\s*Bandcamp\s*$/i, '');
    const text = clean(result.content).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    // 仅接受摘要内明确相邻的 1. / 2. 曲序，不能把搜索排序、热门曲或正文首项当首曲。
    const match = text.match(/(?:^|\s)(?:01|1)[.)]\s+(.+?)\s+(?:02|2)[.)]\s+/);
    if (!match || /\[\.\.\.\]|…/.test(match[1])) return null;
    const preface = text.slice(0, match.index);
    const titleOK = heading.split(/\s+[|]\s+|\s+by\s+/i).some(x => sameAlbum(x, title))
      || albumNorm(preface).startsWith(albumNorm(title) + 'by');
    const artistOK = norm(source.artistSlug) === norm(artist) || sameArtist(heading.split('|').slice(1).join(' '), artist)
      || new RegExp('\\bby\\s+', 'i').test(preface) && norm(preface).includes(norm(artist));
    if (!titleOK || !artistOK) return null;
    const first = clean(match[1].replace(/(?:\s+\d{1,2}:\d{2})+(?:\s*[·|.]*)?$/, '').replace(/\s+[·|]\s*$/, ''));
    if (!first || first.length > 300) return null;
    return { title: first, artist: clean(artist), album: clean(title), provider: 'Tavily · Bandcamp', url: source.url,
      evidence: '搜索摘要中明确的 1. / 2. 曲序；请在来源页核对' };
  }
  function create({ browser, request = fetch, itunesRequest, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
    const session = browser.storage.session, store = browser.storage.local;
    let tail = Promise.resolve(), generation = 0;
    const pending = new Map();
    const read = async () => (await session.get(SESSION))[SESSION];
    const allowed = () => browser.permissions.contains({ origins });
    const serial = task => { const run = tail.catch(() => {}).then(task); tail = run.catch(() => {}); return run; };
    async function jsonRequest(path, apiKey, body) {
      let response;
      try {
        response = await request('https://api.tavily.com/' + path, { method: body ? 'POST' : 'GET', credentials: 'omit',
          redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000),
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      } catch (_) { throw Error('Tavily 连接失败或超时，请稍后重试'); }
      if (!response.ok) {
        const error = Error(response.status === 401 ? 'Tavily Key 无效或已撤销，请重新连接'
          : [402, 432, 433].includes(response.status) ? 'Tavily 额度已用尽，未升级或启用付费服务'
          : 'Tavily 请求失败（HTTP ' + response.status + '）');
        const retry = response.headers?.get('Retry-After');
        error.retryAt = now() + Math.max(60000, Number(retry) * 1000 || Date.parse(retry) - now() || 0);
        error.status = response.status; throw error;
      }
      try { return await response.json(); } catch (_) { throw Error('Tavily 返回的数据无法读取'); }
    }
    async function budget() {
      const saved = (await store.get(BUDGET))[BUDGET], month = new Date(now()).toISOString().slice(0,7);
      return saved?.month === month ? saved : { month, count: 0, nextAt: 0 };
    }
    async function quota(apiKey) {
      const data = await jsonRequest('usage', apiKey);
      const account = data.account;
      if (!/^(researcher|free)$/i.test(account?.current_plan || '') || !Number.isFinite(account?.plan_limit)
        || !Number.isFinite(account?.plan_usage)) throw Error('无法确认 Tavily 免费计划，未发起搜索；本功能只使用免费档');
      const remaining = Math.max(0, Math.min(1000, account.plan_limit) - account.plan_usage);
      const keyRemaining = Number.isFinite(data.key?.limit) && Number.isFinite(data.key?.usage) ? data.key.limit - data.key.usage : remaining;
      return { remaining: Math.max(0, Math.min(remaining, keyRemaining)), checkedAt: now() };
    }
    async function status() {
      const state = await read(), b = await budget();
      return { ok: true, connected: Boolean(state?.apiKey && await allowed()),
        remaining: state ? Math.max(0, Math.min(state.quota?.remaining || 0, 1000 - b.count)) : 0,
        requests: b.count, retryAt: state?.retryAt || 0, message: state?.message || '' };
    }
    async function connect(value) {
      const apiKey = clean(value), epoch = ++generation;
      if (!/^tvly-[a-zA-Z0-9_-]{20,200}$/.test(apiKey)) throw Error('请填写有效的 Tavily Key');
      if (!await allowed()) throw Error('请先允许 Tavily 和公开曲目来源的访问权限');
      const q = await quota(apiKey);
      if (epoch !== generation) throw Error('连接操作已取消');
      if (!q.remaining) throw Error('Tavily 免费额度已用尽，未启用付费服务');
      await session.set({ [SESSION]: { apiKey, quota: q } });
      return status();
    }
    async function disconnect() { generation++; await session.remove(SESSION); return { ok: true, connected: false, message: '已断开 Tavily，并清除本机会话 Key' }; }
    async function search(title, artist, epoch) {
      let apiKey;
      await serial(async () => {
        let state = await read();
        if (epoch !== generation || !state?.apiKey || !await allowed()) throw Error('Tavily 未连接或访问权限已移除');
        if (state.retryAt > now()) throw Error(state.message || 'Tavily 冷却中，请稍后重试');
        if (!state.quota || now() - state.quota.checkedAt >= 600000) {
          state.quota = await quota(state.apiKey);
          if (epoch !== generation) throw Error('Tavily 连接已更改');
        }
        const b = await budget();
        if (state.quota.remaining < 1 || b.count >= 1000) throw Error('Tavily 免费额度或本机每月 1,000 次上限已到，未继续搜索');
        if (b.nextAt > now()) await sleep(b.nextAt - now());
        // 等待期间断开、权限撤销或另一请求限流时，不再消耗新积分。
        const latest = await read();
        if (epoch !== generation || !latest?.apiKey || !await allowed()) throw Error('Tavily 连接已更改');
        if (latest.retryAt > now()) throw Error(latest.message || 'Tavily 冷却中');
        b.count++; b.nextAt = now() + 700;
        apiKey = state.apiKey; state.quota.remaining--;
        await store.set({ [BUDGET]: b });
        await session.set({ [SESSION]: state });
      });
      try {
        const data = await jsonRequest('search', apiKey, { query: JSON.stringify(title) + ' ' + JSON.stringify(artist) + ' album tracklist',
          search_depth: 'basic', auto_parameters: false, max_results: 10, include_answer: false, include_raw_content: false,
          include_images: false, include_usage: true, include_domains: ['open.spotify.com', 'music.apple.com', 'bandcamp.com'] });
        if (!Array.isArray(data.results)) throw Error('Tavily 搜索响应无效');
        if (epoch !== generation) throw Error('Tavily 连接已更改');
        return data.results;
      } catch (error) {
        await serial(async () => {
          const state = await read();
          if (epoch !== generation || !state) return;
          state.retryAt = error.retryAt || now() + 60000;
          state.message = error.message;
          await session.set({ [SESSION]: state });
        });
        throw error;
      }
    }
    function lookup(titleValue, artistValue) {
      const title = clean(titleValue), artist = clean(artistValue);
      if (!title || !artist || title.length > 500 || artist.length > 500) return Promise.reject(Error('专辑标题和艺人不能为空，且各最多 500 字'));
      const key = JSON.stringify([norm(title), norm(artist)]);
      if (pending.has(key)) return pending.get(key);
      const epoch = generation;
      const run = (async () => {
        const results = await search(title, artist, epoch), seen = new Set(), failures = [];
        const deadline = now() + 12000;
        let details = 0;
        // 先读取明确的曲库曲序，Bandcamp 编号摘要只在没有可用曲库结果时备用。
        const ordered = [...results].sort((a,b) => (sourceUrl(a.url)?.kind === 'Spotify 网页' ? 0 : 1) - (sourceUrl(b.url)?.kind === 'Spotify 网页' ? 0 : 1));
        for (const item of ordered) {
          const source = sourceUrl(item.url);
          if (!source || source.kind === 'Bandcamp' || seen.has(source.url)) continue;
          seen.add(source.url);
          if (epoch !== generation) throw Error('Tavily 连接已更改');
          if (++details > 3 || now() >= deadline) break;
          try {
            const url = source.kind === 'Spotify 网页' ? 'https://open.spotify.com/embed/album/' + source.id
              : 'https://itunes.apple.com/lookup?' + new URLSearchParams({ id: source.id, entity: 'song', country: source.country, limit: '200' });
            let found;
            if (source.kind === 'Apple Music') {
              // 与原 iTunes 查询共用队列、3.1 秒间隔和冷却，不另外开一条不限速通道。
              if (!itunesRequest) continue;
              found = appleFirst(await itunesRequest(url), source, title, artist);
            } else {
              const response = await request(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
                signal: AbortSignal.timeout(Math.max(1, Math.min(5000, deadline - now()))) });
              if (!response.ok) throw Error(source.kind + ' 曲目页请求失败（HTTP ' + response.status + '）');
              found = spotifyFirst(await response.text(), source, title, artist);
            }
            if (epoch !== generation) throw Error('Tavily 连接已更改');
            if (found) return found;
          } catch (_) { failures.push(source.kind + ' 未能读取或核实曲序'); }
        }
        for (const item of results) {
          if (epoch !== generation) throw Error('Tavily 连接已更改');
          const source = sourceUrl(item.url);
          if (source?.kind !== 'Bandcamp') continue;
          const found = bandcampFirst(item, source, title, artist);
          if (found) return found;
        }
        throw Error('Tavily 已搜索，但未取得可核对的专辑首曲' + (failures.length ? '：' + [...new Set(failures)].join('；') : '（无匹配专辑或缺少明确第 1 首曲序）'));
      })().finally(() => pending.delete(key));
      pending.set(key, run); return run;
    }
    return { connect, disconnect, status, lookup };
  }
  const api = { create, origins, sourceUrl, spotifyFirst, appleFirst, bandcampFirst };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NETavily = api;
})();
