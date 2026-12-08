'use strict';
// Direct QQ metadata adapter; connected searches use the background account transport.
(() => {
  const origins = ['https://u.y.qq.com/*'];
  const endpoint = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
  const mid = value => typeof value === 'string' && /^[A-Za-z0-9]{5,40}$/.test(value);
  const text = value => String(value ?? '').replace(/<[^>]*>/g, '').trim();
  const artists = value => (Array.isArray(value) ? value : []).map(s => text(s.name || s.title)).filter(Boolean);
  const cover = value => mid(value) ? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' + value + '.jpg' : '';
  function artistCover(value) {
    for (const source of [value.singerPic, value.avatar, value.picUrl]) {
      if (typeof source !== 'string') continue;
      try {
        const url = new URL(source.startsWith('//') ? 'https:' + source : source);
        if (!['https:', 'http:'].includes(url.protocol) || url.hostname !== 'y.gtimg.cn' || url.port || url.username || url.password
          || !url.pathname.startsWith('/music/photo_new/')) continue;
        url.protocol = 'https:'; url.hash = ''; return url.href;
      } catch (_) {}
    }
    const valueMid=value.singerMID||value.mid;
    return mid(valueMid)?'https://y.gtimg.cn/music/photo_new/T001R300x300M000'+valueMid+'.jpg':'';
  }
  function itemUrl(type, value) {
    if (!['album', 'song', 'artist'].includes(type) || !mid(value)) throw new Error('QQ 音乐 MID 无效');
    return 'https://y.qq.com/n/ryqq/' + (type === 'song' ? 'songDetail' : type === 'artist' ? 'singer' : 'albumDetail') + '/' + value;
  }
  function song(value) {
    const s = value.songInfo || value;
    return { id: s.id, mid: s.mid, type: Number(s.type || 0), name: text(s.name || s.title), artist: artists(s.singer).join(' / '),
      album: text(s.album?.name), cover: cover(s.album?.mid), duration: Number(s.interval || 0) * 1000,
      disc: Number(s.index_cd || 0), track: Number(s.index_album || 0), paid: Boolean(s.pay?.pay_play) };
  }
  function create({ request = fetch, browser = globalThis.chrome, now = Date.now, searchRpc, searchScope } = {}) {
    const cache = new Map(), pending = new Map(), knownSongs=new Map();
    function remember(songs){for(const s of songs){if(knownSongs.size>=2000)knownSongs.delete(knownSongs.keys().next().value);knownSongs.set(s.mid,{song:s,expires:now()+600000});}return songs;}
    let queue = Promise.resolve(), lastAt = 0, coolingUntil = 0, searchCoolingUntil=0;
    async function rpc(module, method, param) {
      const run = queue.then(async () => {
        if (!await browser.permissions.contains({ origins })) throw new Error('请在扩展弹窗启用 QQ 音乐访问权限');
        if (coolingUntil > now()) throw new Error('QQ 音乐请求暂时冷却，请稍后重试');
        if(method==='DoSearchForQQMusicDesktop'&&searchRpc){
          const authenticated=await searchRpc(module,method,param);
          if(authenticated!==null){
            if(!authenticated||typeof authenticated!=='object')throw Error('QQ 登录搜索响应异常');
            if(Number(authenticated.meta?.is_filter)<0)throw Error('QQ 登录搜索仍受限制（filter '+authenticated.meta.is_filter+'），请在 QQ 官网核对');
            return authenticated;
          }
        }
        if(method==='DoSearchForQQMusicDesktop'&&searchCoolingUntil>now())throw Error('QQ 匿名搜索暂时冷却，请连接 QQ 账号或稍后重试');
        const delay = 650 - (now() - lastAt);
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        lastAt = now();
        // Preserve the desktop search envelope for the anonymous fallback.
        const payload = { comm: { ct: 19, cv: 2201, uin: 0, g_tk: 5381, format: 'json' },
          req_0: { module, method, param } };
        let json;
        for(let attempt=0;attempt<2;attempt++) {
        if(attempt) {await new Promise(resolve=>setTimeout(resolve,650));lastAt=now();}
        const response = await request(endpoint, { method: 'POST', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000),
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (!response.ok) {
          if ([403, 429, 503].includes(response.status)) coolingUntil = now() + 60000;
          throw new Error('QQ 音乐请求失败（HTTP ' + response.status + '）');
        }
        try { json = await response.json(); } catch (_) { throw new Error('QQ 音乐未返回有效 JSON'); }
        // Public read calls only: one bounded retry for upstream 2001, never for HTTP limits or writes.
        if(json.code===0&&json.req_0?.code===2001&&attempt===0&&!(Number(json.req_0?.data?.meta?.is_filter)<0))continue;
        break;
        }
        const part = json.req_0;
        if(Number(part?.data?.meta?.is_filter)<0){
          searchCoolingUntil=now()+60000;
          throw Error('QQ 匿名搜索受限（code '+part.code+'，filter '+part.data.meta.is_filter+'），请连接 QQ 账号后重新搜索');
        }
        if (json.code !== 0 || !part || part.code !== 0 || !part.data || typeof part.data !== 'object') {
          if(method==='DoSearchForQQMusicDesktop')searchCoolingUntil=now()+60000;
          else coolingUntil = now() + 60000;
          throw new Error('QQ 音乐接口拒绝请求（code ' + (json.code || part?.code || '未知') + '）');
        }
        return part.data;
      });
      queue = run.catch(() => {});
      return run;
    }
    function cached(key, action, ttl = 600000) {
      const saved = cache.get(key);
      if (saved && saved.expires > now()) return Promise.resolve(saved.data);
      if (pending.has(key)) return pending.get(key);
      const run = action().then(data => {
        if (cache.size >= 100) cache.delete(cache.keys().next().value);
        cache.set(key, { data, expires: now() + ttl });
        return data;
      }).finally(() => pending.delete(key));
      pending.set(key, run);
      return run;
    }
    async function search(kind, query) {
      const types = { song: 0, artist: 1, album: 2 };
      query = String(query || '').trim();
      if (!Object.hasOwn(types, kind) || !query || query.length > 200) throw new Error('搜索类型或关键词无效');
      const scope=searchScope?await searchScope():'anonymous';
      return cached('search:' + scope + ':' + kind + ':' + query, async () => {
        const data = await rpc('music.search.SearchCgiService', 'DoSearchForQQMusicDesktop',
          { query, search_type: types[kind], page_num: 1, num_per_page: 15, highlight: 0 });
        const list = data.body?.[kind === 'artist' ? 'singer' : kind]?.list;
        if (!Array.isArray(list)) throw new Error('QQ 搜索响应缺少结果列表');
        const items=list.map(s => kind === 'song' ? song(s) : kind === 'album'
          ? { id: s.albumID, mid: s.albumMID, name: text(s.albumName), artist: text(s.singerName),
            year: text(s.publicTime).slice(0, 4), trackCount: s.song_count, cover: cover(s.albumMID) }
          : { id: s.singerID || s.id, mid: s.singerMID || s.mid, name: text(s.singerName || s.name), artist: '', cover:artistCover(s),
            songNum: Math.max(0, Number(s.songNum) || 0), albumNum: Math.max(0, Number(s.albumNum) || 0), mvNum: Math.max(0, Number(s.mvNum) || 0) });
        if(kind==='song')remember(items);
        return items;
      });
    }
    // Fan totals are public on the anonymous endpoint and batched per query.
    async function fans(mids) {
      if (!Array.isArray(mids) || !mids.length || mids.length > 15) throw new Error('QQ 艺人 MID 数量无效');
      const list = [...new Set(mids)];
      if (list.some(value => !mid(value))) throw new Error('QQ 艺人 MID 无效');
      return cached('fans:' + list.join(','), async () => {
        const data = await rpc('Concern.ConcernSystemServer', 'cgi_qry_concern_num',
          { vec_userinfo: list.map(userid => ({ userid, usertype: 1 })) });
        const counts = data?.map_singer_num;
        if (!counts || typeof counts !== 'object') throw new Error('QQ 艺人粉丝数响应异常');
        return Object.fromEntries(list.map(userid => [userid, Math.max(0, Number(counts[userid]?.user_fansnum) || 0)]));
      });
    }
    // Favourite checks only need the numeric album ID: avoid pulling every track page.
    async function albumBasic(value) {
      if (!mid(value)) throw new Error('QQ 专辑 MID 无效');
      return cached('album-basic:' + value, async () => {
        const info = await albumInfo(value);
        const basic = info.basicInfo;
        if (!basic?.albumName) throw new Error('QQ 专辑详情缺少专辑信息');
        return { id: basic.albumID, mid: value, name: text(basic.albumName),
          artist: artists(info.singer?.singerList).join(' / '), cover: cover(value), date: text(basic.publishDate) };
      });
    }
    async function album(value) {
      if (!mid(value)) throw new Error('QQ 专辑 MID 无效');
      return cached('album:' + value, async () => {
        const base = await albumBasic(value);
        const songs = [];
        // API may return tracks in reverse order: load every page, then sort by disc/track.
        let total = 1;
        for (let begin = 0; begin < total; begin += 100) {
          const page = await rpc('music.musichallAlbum.AlbumSongList', 'GetAlbumSongList', { albumMid: value, begin, num: 100 });
          if (!Array.isArray(page.songList) || !Number.isSafeInteger(page.totalNum) || page.totalNum < 0) throw new Error('QQ 专辑曲目响应异常');
          total = page.totalNum;
          if (total > 2000) throw new Error('QQ 专辑超过 2000 首，请在官网查看完整曲目');
          songs.push(...page.songList.map(song));
          if (!page.songList.length && songs.length < total) throw new Error('QQ 专辑曲目未完整返回，请重试');
        }
        if (songs.length !== total) throw new Error('QQ 专辑曲目数量不一致，请在官网核对');
        songs.sort((a, b) => a.disc - b.disc || a.track - b.track);
        remember(songs);
        return {...base, songs};
      });
    }
    async function detailSong(value) {
      if (!mid(value)) throw new Error('QQ 歌曲 MID 无效');
      const known=knownSongs.get(value);if(known&&known.expires>now())return known.song;
      return cached('song:' + value, async () => {
        const data = await rpc('music.pf_song_detail_svr', 'get_song_detail_yqq', { song_mid: value });
        if (!data.track_info || data.track_info.mid !== value) throw new Error('QQ 歌曲详情未确认');
        return song(data.track_info);
      });
    }
    function albumInfo(value) { return cached('album-info:'+value, () => rpc('music.musichallAlbum.AlbumInfoServer', 'GetAlbumDetail', {albumMid:value})); }
    async function comments(kind, value, {page=1, cursor='', sort='new', refresh=false}={}) {
      if (!['album','song'].includes(kind) || !mid(value) || !Number.isInteger(page) || page<1 || page>500
        || !['hot','new'].includes(sort) || typeof cursor!=='string' || !/^[A-Za-z0-9_:.-]{0,128}$/.test(cursor)) throw Error('QQ 评论查询参数无效');
      const prefix='comments:'+kind+':'+value+':';
      if(refresh)for(const key of cache.keys())if(key.startsWith(prefix))cache.delete(key);
      return cached(prefix+sort+':'+page+':'+cursor, async()=>{
        const target=kind==='album'?(await albumInfo(value)).basicInfo?.albumID:(await detailSong(value)).id;
        if(!Number.isSafeInteger(Number(target))||Number(target)<=0)throw Error('QQ 评论目标 ID 未确认');
        const param={BizType:kind==='album'?2:1,BizId:String(target),PageSize:20,PageNum:page-1,
          LastCommentSeqNo:cursor,PicEnable:1,...(sort==='hot'?{HotType:1,WithAirborne:0}:{HashTagID:'',SelfSeeEnable:1,AudioEnable:1})};
        const data=await rpc('music.globalComment.CommentRead',sort==='hot'?'GetHotCommentList':'GetNewCommentList',param);
        if(data.SubCode!==0)throw Error('QQ 评论接口拒绝请求（code '+(data.SubCode??'未知')+'）');
        const list=data.CommentList;
        if(!list||!Array.isArray(list.Comments)||![0,1,false,true].includes(list.HasMore)
          ||!Number.isSafeInteger(list.Total)||list.Total<0)throw Error('QQ 评论响应缺少有效列表或分页信息');
        const content=s=>String(s??'').slice(0,20000);
        const items=list.Comments.map(c=>{
          if(!c||!c.CmId||typeof c.Content!=='string'||typeof c.Nick!=='string')throw Error('QQ 评论条目不完整');
          return {id:String(c.CmId),nickname:content(c.Nick).slice(0,200),content:content(c.Content),
            time:Number(c.PubTime||0)*1000,likedCount:Math.max(0,Number(c.PraiseNum)||0),
            replies:(Array.isArray(c.RepliedComments)?c.RepliedComments:[]).slice(0,10).map(r=>({nickname:content(r.Nick).slice(0,200),content:content(r.Content)}))};
        });
        const more=Boolean(list.HasMore), nextCursor=String(list.Comments.at(-1)?.SeqNo??'');
        // Album responses can leave SeqNo/NextOffset empty; PageNum still advances (verified live).
        if(more&&(!items.length||(nextCursor&&(nextCursor===cursor||!/^[A-Za-z0-9_:.-]{1,128}$/.test(nextCursor)))))throw Error('QQ 评论分页未推进，请刷新后重试');
        return {items,total:list.Total,more,nextCursor:more?nextCursor:'',nextPage:page+1};
      },60000);
    }
    async function handle(pathname, options = {}) {
      try {
        if (options.method && options.method !== 'GET') throw new Error('QQ 音乐当前仅支持只读查询');
        const url = new URL(pathname, 'https://qq.local');
        if (url.pathname === '/comments') return {ok:true,...await comments(url.searchParams.get('kind'),url.searchParams.get('mid'),{
          page:Number(url.searchParams.get('page')||1),cursor:url.searchParams.get('cursor')||'',sort:url.searchParams.get('sort')||'new',refresh:url.searchParams.get('refresh')==='1'})};
        if (url.pathname === '/album/detail') return { ok: true, album: await album(url.searchParams.get('mid')) };
        if (url.pathname === '/artist/fans') return { ok: true, counts: await fans((url.searchParams.get('mids') || '').split(',').filter(Boolean)) };
        const match = /^\/search\/(album|song|artist)$/.exec(url.pathname);
        if (match) return { ok: true, items: await search(match[1], url.searchParams.get('q')) };
        throw new Error('此 QQ 音乐功能尚未接入');
      } catch (error) { return { ok: false, message: error.name === 'TimeoutError' ? 'QQ 音乐请求超时，请重试' : error.message || 'QQ 音乐网络请求失败' }; }
    }
    return { handle, search, album, albumBasic, detailSong, comments };
  }
  globalThis.QQMusic = Object.freeze({ create, origins, itemUrl });
})();
