'use strict';
// 页面与网易云专辑的关联只在确认收藏操作或名称、艺人完全匹配时保存。
// 各页面独立保存关联，收藏状态按网易云 ID 共用，取消收藏可同步其他标签页。
globalThis.NEReleaseBadges = (() => {
  const PREFIX = 'ne_release_badge_v1:';
  let writes = Promise.resolve();
  const scope = mode => mode === 'bridge' ? 'bridge' : 'pure';
  const pageKey = (pathname, mode) => {
    const bc = globalThis.EaseBandcamp?.route(pathname);
    if (bc?.type === 'album') return PREFIX + scope(mode) + ':bandcamp:' + bc.sourceUrl;
    const aoty = typeof pathname === 'string' && pathname.match(/^\/album\/([1-9]\d*)-[^/?#]+\.php$/);
    if (aoty) return PREFIX + scope(mode) + ':aoty:album:' + aoty[1];
    if (typeof pathname !== 'string' || !/^\/release\/[^/]+\/[^/]+\/[^/]+(?:\/|$)/.test(pathname)) {
      throw new Error('不是发行详情页');
    }
    return PREFIX + scope(mode) + ':page:' + pathname.split(/[?#]/)[0].replace(/\/+$/, '');
  };
  const stateKey = (id, mode) => PREFIX + scope(mode) + ':album:' + String(id);
  const validId = id => /^[1-9]\d*$/.test(String(id));
  function enqueue(fn) {
    const pending = writes.then(fn);
    writes = pending.catch(() => {});
    return pending;
  }
  async function read(pathname, mode) {
    await writes;
    const key = pageKey(pathname, mode);
    const data = await chrome.storage.local.get([key, 'ne_collected']);
    const ids = Array.isArray(data[key]?.ids) ? data[key].ids.map(String) : [];
    const saved = new Set((Array.isArray(data.ne_collected?.ids) ? data.ne_collected.ids : []).map(String));
    const states = mode === 'bridge' ? await chrome.storage.local.get(ids.map(id => stateKey(id, mode))) : {};
    return {
      known: ids.length > 0,
      collected: ids.some(id => mode === 'bridge' ? states[stateKey(id, mode)] === true : saved.has(id)),
      hasSavedAlbums: saved.size > 0,
    };
  }
  function setState(mode, id, collected) {
    if (!validId(id)) return Promise.resolve();
    return enqueue(() => chrome.storage.local.set({ [stateKey(id, mode)]: Boolean(collected) }));
  }
  function bind(pathname, mode, id, collected, importing = false) {
    if (!validId(id)) return Promise.reject(new Error('专辑 ID 无效'));
    const key = pageKey(pathname, mode);
    return enqueue(async () => {
      const albumKey = stateKey(id, mode);
      const data = await chrome.storage.local.get([key, albumKey]);
      const ids = new Set((Array.isArray(data[key]?.ids) ? data[key].ids : []).map(String));
      ids.add(String(id));
      await chrome.storage.local.set({
        [key]: { ids: [...ids] },
        // 旧收藏的搜索请求可能晚于取消操作返回，不能用旧快照覆盖新状态。
        [albumKey]: importing && typeof data[albumKey] === 'boolean' ? data[albumKey] : Boolean(collected),
      });
    });
  }
  const norm = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\s\-_’'"“”.,:;!?()\[\]]/g, '');
  function exactMatch(album, ctx) {
    if (!ctx?.title || !ctx.artist) return false;
    return norm(album.artist) === norm(ctx.artist)
      && (norm(album.name) === norm(ctx.title) || norm(album.name + ' by ' + ctx.artist) === norm(ctx.title));
  }
  return { read, bind, setState, exactMatch };
})();
