'use strict';
(() => {
  const clean = x => String(x ?? '').replace(/\s+/g, ' ').trim();
  const norm = x => clean(x).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]/gu, '');
  const artistNorm = x => norm(clean(x).replace(/^the\s+/i, ''));
  function aliases(value) {
    return [...new Set([clean(value).replace(/\s*\[[^\]]+\]/g, ''), ...Array.from(clean(value).matchAll(/\[([^\]]+)\]/g), x => x[1])].filter(Boolean))];
  }
  function albumBase(value) {
    return norm(clean(value).replace(/\s+-\s+(?:single|ep)$/i, '').replace(/[\[(][^\])]*(?:remaster|deluxe|anniversary|edition|expanded|bonus|version|white album|stereo|mono|\d{4} mix)[^\])]*[\])]/gi, ''));
  }
  const songBase = value => norm(clean(value).replace(/\([^)]*(?:remaster|\d{4} mix)[^)]*\)/gi, ''));
  const validId = value => /^[1-9]\d*$/.test(String(value));
  const albumKey = (entry, mode='first') => (mode==='representative'?'ne_album_representative_v1:':'ne_album_metadata_v1:') + JSON.stringify([clean(entry.title).toLowerCase(), clean(entry.artist).toLowerCase()]);
  function create({ request, store, now = Date.now }) {
    const pending = new Map();
    const read = async key => {try{return (await store?.get?.(key))?.[key];}catch(_){return undefined;}};
    const write = async values => {try{await store?.set?.(values);}catch(_){/* 缓存配额不足不能把已取得的元数据变成查询失败。 */}};
    async function cached(key, load) {
      if (pending.has(key)) return pending.get(key);
      const run = (async () => {
        const prior = await read(key);
        if (prior?.expires > now() && Array.isArray(prior.results)) return prior.results;
        const results = await load();
        if (results.length) await write({ [key]: { expires: now() + 30 * 86400000, results } });
        return results;
      })().finally(() => pending.delete(key));
      pending.set(key, run); return run;
    }
    async function get(path, params, check) {
      check();
      const data = await request('https://itunes.apple.com/' + path + '?' + new URLSearchParams(params));
      check();
      if (!Array.isArray(data?.results)) throw Error('iTunes 响应无效');
      return data.results;
    }
    async function lookupMany(entries, { onProgress = () => {}, stopped = () => false, useCache = true, mode = 'first' } = {}) {
      if(!['first','representative'].includes(mode))throw Error('歌曲选择方式无效');
      if (!Array.isArray(entries) || !entries.length || entries.length > 1000) throw Error('一次请提供 1–1,000 张专辑');
      const rows = entries.map(entry => {
        const title = clean(entry.title), artist = clean(entry.artist);
        if (!title || !artist || title.length > 500 || artist.length > 500) throw Error('专辑和艺人不能为空，且各最多 500 字');
        return { title, artist, state: 'pending', candidates: [] };
      });
      const began = now(); let stage = '恢复首曲缓存', paused = false, message = '';
      const snapshot = () => ({ ok: true, mode, rows, stage, paused, message, elapsedMs: now() - began,
        completed: rows.filter(r => r.state !== 'pending').length, total: rows.length });
      const emit = async () => onProgress(snapshot());
      const check = () => { if (stopped()) throw Error('已暂停 iTunes 查询；已取得结果保留，尚未查询项不会标为未匹配'); };
      try {
        if (useCache) for (const row of rows) {
          check(); const hit = await read(albumKey(row,mode));
          if (hit?.expires > now() && hit.result?.title && hit.result?.artist) {
            row.state = 'found'; row.result = { ok: true, found: true, ...hit.result, cached: true };
          }
        }
        await emit();
        if(mode==='representative'){
          const searches=new Map();let songIndex=0;
          const todo=rows.filter(r=>r.state==='pending');
          for(const row of todo){
            stage='单曲搜索 '+(++songIndex)+' / '+todo.length;check();
            const key=albumKey(row,mode);
            if(!searches.has(key))searches.set(key,await get('search',{term:row.artist+' '+row.title,media:'music',entity:'song',country:'US',limit:'10'},check));
            const results=searches.get(key);
            const position=results.findIndex(s=>s.wrapperType==='track'&&s.kind==='song'&&validId(s.collectionId)&&clean(s.trackName)&&clean(s.artistName)
              &&aliases(row.artist).some(a=>artistNorm(a)===artistNorm(s.artistName))&&albumBase(s.collectionName)===albumBase(row.title));
            if(position>=0){
              const song=results[position];
              row.state='found';row.result={ok:true,found:true,title:clean(song.trackName),artist:clean(song.artistName),album:clean(song.collectionName),
                provider:'iTunes',url:'https://music.apple.com/us/album/'+song.collectionId,selection:'representative',catalogVersion:2,
                evidence:'iTunes 单曲搜索第 '+(position+1)+' 条；艺人及专辑名匹配。按搜索顺序选择，不代表播放热度排名'};
            }
            await emit();
          }
        }
        const groups = new Map();
        for (const row of rows.filter(r => r.state === 'pending')) {
          const key = artistNorm(row.artist);
          if (!groups.has(key)) groups.set(key, { artist: row.artist, rows: [], ids: [], catalog: [] });
          groups.get(key).rows.push(row);
        }
        stage = '查找艺人';
        let artistIndex = 0;
        for (const group of groups.values()) {
          stage = '查找艺人 ' + (++artistIndex) + ' / ' + groups.size;
          check();
          const queries = aliases(group.artist);
          // 合作署名可先查完整名称，再借主艺人的目录寻找合作发行；返回专辑仍须核对署名。
          const primary = queries[0]?.split(/\s+(?:and|&)\s+/i)[0];
          if (primary && primary !== queries[0]) queries.push(primary);
          for (const query of [...new Set(queries)]) {
            const found = await cached('ne_itunes_artists_v1:' + artistNorm(query), () => get('search',
              { term: query, media: 'music', entity: 'musicArtist', attribute: 'artistTerm', country: 'US', limit: '10' }, check));
            const matching = found.filter(a => validId(a.artistId) && artistNorm(a.artistName) === artistNorm(query));
            group.ids.push(...matching.slice(0, 3).map(a => String(a.artistId)));
            if (group.ids.length) break;
          }
          group.ids = [...new Set(group.ids)];
          if (!group.ids.length) for (const row of group.rows) Object.assign(row, { state: 'unmatched', reason: 'iTunes 艺人搜索未匹配；已跳过，不代表 Apple Music 未收录' });
          await emit();
        }
        stage = '读取艺人专辑目录';
        const allIds = [...new Set([...groups.values()].flatMap(g => g.ids))], catalogs = new Map(), missing = [], batches = new Map();
        for (const id of allIds) {
          let hit = await read('ne_itunes_catalog_v1:' + id);
          if(hit?.expires>now()&&hit.batchKey){
            if(!batches.has(hit.batchKey))batches.set(hit.batchKey,await read(hit.batchKey));
            hit=batches.get(hit.batchKey);
          }
          if (hit?.expires > now() && Array.isArray(hit.results)) catalogs.set(id, hit.results); else missing.push(id);
        }
        for (let i = 0; i < missing.length; i += 6) {
          stage = '读取艺人专辑目录 ' + Math.min(i + 6, missing.length) + ' / ' + missing.length;
          check(); const ids = missing.slice(i, i + 6);
          const results = await get('lookup', { id: ids.join(','), entity: 'album', country: 'US', limit: '200' }, check);
          const albums = results.filter(a => a.wrapperType === 'collection' && validId(a.collectionId) && clean(a.collectionName) && clean(a.artistName))
            .map(a=>({wrapperType:'collection',collectionId:a.collectionId,artistId:a.artistId,collectionName:a.collectionName,artistName:a.artistName,releaseDate:a.releaseDate,trackCount:a.trackCount}));
          // iTunes 会返回主艺人参与、但 artistId 属于合作署名的发行，不能只按 artistId 丢弃。
          for (const id of ids) catalogs.set(id, albums);
          const batchKey='ne_itunes_catalog_batch_v1:'+ids.join(','),expires=now()+30*86400000;
          await write({[batchKey]:{expires,results:albums},...Object.fromEntries(ids.map(id=>['ne_itunes_catalog_v1:'+id,{expires,batchKey}]))});
          await emit();
        }
        const albumsById = new Map();
        for (const group of groups.values()) {
          const seen = new Set();
          group.catalog = group.ids.flatMap(id => catalogs.get(id) || []).filter(a => {
            if (seen.has(String(a.collectionId))) return false;
            seen.add(String(a.collectionId)); return aliases(group.artist).some(name => artistNorm(name) === artistNorm(a.artistName));
          });
          for (const row of group.rows.filter(r => r.state === 'pending')) {
            const exact = group.catalog.filter(a => albumBase(a.collectionName) === albumBase(row.title));
            const loose = exact.length ? [] : group.catalog.filter(a => albumBase(a.collectionName.replace(/\s+(?:19|20)\d{2}$/, '')) === albumBase(row.title));
            row.versionReview = !exact.length && Boolean(loose.length);
            row.candidates = (exact.length ? exact : loose).slice(0, 6).map(a => ({ id: String(a.collectionId), album: clean(a.collectionName),
              artist: clean(a.artistName), releaseDate: a.releaseDate, trackCount: a.trackCount, url: 'https://music.apple.com/us/album/' + a.collectionId }));
            if (!row.candidates.length) {
              Object.assign(row, { state: group.catalog.length >= 200 ? 'review' : 'unmatched', reason: group.catalog.length >= 200
                ? '艺人目录可能超过 200 张，未能确认目标专辑' : '艺人目录未匹配目标专辑；已跳过，不代表 Apple Music 未收录' });
            }
            for (const candidate of row.candidates) albumsById.set(candidate.id, candidate);
          }
        }
        stage = '批量读取首曲'; await emit();
        const ids = [...albumsById.keys()], tracks = new Map(), examined = new Set();
        function finishReady() {
          for (const row of rows.filter(r => r.state === 'pending' && r.candidates.every(c => examined.has(c.id)))) {
            for (const candidate of row.candidates) {
              const song = tracks.get(candidate.id);
              if (song) candidate.result = { ok: true, found: true, title: clean(song.trackName), artist: clean(song.artistName), album: candidate.album,
                provider: 'iTunes', url: candidate.url, ...(mode==='representative'?{selection:'representative'}:{}),
                evidence: (mode==='representative'?'单曲搜索未匹配，使用艺人目录中的专辑歌曲作为备用代表曲':'iTunes 艺人目录与第 1 碟第 1 首')+'；发行日期 ' + (candidate.releaseDate || '未知').slice(0, 10), catalogVersion: mode==='representative'?2:1 };
            }
            const available = row.candidates.filter(c => c.result);
            const signatures = new Set(available.map(c => songBase(c.result.title)));
            if (!available.length) Object.assign(row, { state: 'unmatched', reason: mode==='representative'?'已找到专辑，但 iTunes 未返回歌曲；已跳过':'已找到专辑，但 iTunes 未返回第 1 碟第 1 首；已跳过' });
            else if (row.versionReview || signatures.size > 1) Object.assign(row, { state: 'review', reason: '存在版本或不同首曲候选，请选择核对；未自动保存' });
            else Object.assign(row, { state: 'found', result: available[0].result });
          }
        }
        for (let i = 0; i < ids.length; i += 20) {
          stage = '批量读取首曲 ' + Math.min(i + 20, ids.length) + ' / ' + ids.length;
          check(); const part = ids.slice(i, i + 20);
          const results = await get('lookup', { id: part.join(','), entity: 'song', country: 'US', limit: '1' }, check);
          for (const id of part) {
            examined.add(id);
            const song = results.find(s => s.wrapperType === 'track' && s.kind === 'song' && String(s.collectionId) === id && (mode==='representative'||s.discNumber === 1 && s.trackNumber === 1));
            if (song && clean(song.trackName) && clean(song.artistName)) tracks.set(id, song);
          }
          finishReady(); await emit();
        }
        finishReady();
        stage = '查询完成';
      } catch (error) {
        paused = true; message = error.message || 'iTunes 查询中断'; stage = '查询已暂停';
      }
      await emit(); return snapshot();
    }
    return { lookupMany };
  }
  const api = { create, norm, albumBase, aliases, albumKey };
  if (typeof module === 'object' && module.exports) module.exports = api; else globalThis.NEItunesCatalog = api;
})();
