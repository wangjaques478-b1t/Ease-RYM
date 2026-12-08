'use strict';
// 批量同步：把 RYM 上「我曾经评过分的所有专辑」一次搬进网易云对应的 RYM · X 星歌单。
// 任意 RYM 页面都能用：自动读取本人 Collection 的完整缓存，再由按钮明确导入。
// 逐张限速、可暂停、可中途关页面；已同步过的记录在本机，下次自动跳过。
(() => {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const RELEASE = /^\/release\/[^/]+\/[^/]+\/[^/]+\/?$/;
  const DONE_KEY = 'ne_rating_sync_done_v1';

  function releasePath(href, base) {
    let url;
    try { url = new URL(href, base); } catch (_) { return null; }
    if (url.origin !== new URL(base).origin) return null;
    if (!RELEASE.test(url.pathname)) return null;
    return url.pathname.replace(/\/$/, '');
  }
  const validScore = value => Number(value) >= .5 && Number(value) <= 5 && Number(value) * 2 % 1 === 0;
  const supplementary = node => Boolean(node.closest?.('[class*="or_q_review"], [class*="track_rating"], [class*="or_q_tracks"]'));
  function rowOf(link) {
    let node = link.parentElement;
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      // Never ascend from one release row to a table containing several albums.
      const paths = new Set(Array.from(node.querySelectorAll('a[href*="/release/"]')).filter(a => !supplementary(a)).map(a => a.getAttribute('href')));
      if (paths.size > 1) return null;
      if (node.querySelector('[class*="rating"], [data-rating], img[alt*="star"], img[title*="star"]')) return node;
    }
    return null;
  }
  function scoreOf(row) {
    if (!row) return null;
    for (const node of row.querySelectorAll('[class*="rating"], [data-rating], img[alt*="star"], img[title*="star"]')) {
      const cls = node.getAttribute('class') || '';
      if (/average|community|avg|weighted/i.test(cls)
        || node.closest?.('[class*="community"], [class*="average"], [class*="avg_rating"]')) continue;
      for (const source of [node.getAttribute('data-rating'), node.getAttribute('alt'), node.getAttribute('title'), node.textContent]) {
        const match = clean(source).match(/^(?:Your rating:\s*)?(\d(?:\.\d{1,2})?)(?:\s*(?:stars?|星))?$/i);
        if (match && validScore(match[1])) return Number(match[1]);
      }
      const token = cls.match(/(?:^|\s)(?:collection_)?rating[_-](\d)(?:_?(\d))?(?:\s|$)/i);
      if (token) {
        const value = Number(token[1] + '.' + (token[2] || '0'));
        if (validScore(value)) return value;
      }
    }
    return null;
  }
  function artistOf(row, link) {
    if (!row) return '';
    for (const a of row.querySelectorAll('a[href^="/artist/"]')) {
      const name = clean(a.textContent);
      if (name && a !== link) return name;
    }
    const text = clean(row.textContent);
    const after = text.split(clean(link.textContent)).pop() || '';
    const by = after.match(/\bby\s+(.+?)(?:\s*\d(?:\.\d)?\s*$|$)/i);
    return by ? clean(by[1]) : '';
  }
  function parseRatings(doc, base) {
    const seen = new Set(), rows = [];
    for (const link of doc.querySelectorAll('a[href*="/release/"]')) {
      if (supplementary(link)) continue;
      const path = releasePath(link.getAttribute('href'), base);
      if (!path || seen.has(path)) continue;
      const title = clean(link.textContent);
      if (!title || title.length > 200) continue;
      const row = rowOf(link), score = scoreOf(row);
      seen.add(path);
      rows.push({url: new URL(base).origin + path, path, title, artist: artistOf(row, link), score});
    }
    return rows;
  }
  // Only the signed-in profile in RYM's own header establishes ownership.
  function ownIdentity(doc, href) {
    let base; try { base = new URL(href); } catch (_) { return null; }
    if (base.protocol !== 'https:' || !/(^|\.)rateyourmusic\.com$/i.test(base.hostname)) return null;
    const logged = doc.querySelector('[class*="header_profile_logged_in"]');
    const own = logged?.querySelector('a[class*="header_profile_main"][href]');
    const header = own ? logged : doc.querySelector('[id="page_header"]');
    if (!header) return null;
    const names = new Set();
    for (const a of (own ? [own] : header.querySelectorAll('a[href]'))) {
      try {
        const u = new URL(a.getAttribute('href'), base);
        const m = u.pathname.match(/^\/~([^/]+)\/?$/);
        if (u.origin === base.origin && m) names.add(decodeURIComponent(m[1]));
      } catch (_) { /* malformed header link */ }
    }
    if (names.size !== 1) return null;
    const username = [...names][0];
    return {username, id:base.origin + ':' + username.toLowerCase(),
      start:base.origin + '/collection/' + encodeURIComponent(username) + '/r0.5-5.0'};
  }
  function ratingsUrl(doc, href) { return ownIdentity(doc, href)?.start || null; }
  function collectionPage(href, base) {
    try {
      const u = new URL(href, base), root = new URL(base);
      const m = u.pathname.match(/^\/collection\/([^/]+)\/((?:rym|r0\.5-5\.0)(?:,ss\.[a-z]+)?)(?:\/(\d+))?\/?$/i);
      const owner = root.pathname.match(/^\/collection\/([^/]+)\//i);
      if (!m || !owner || u.origin !== root.origin || decodeURIComponent(m[1]).toLowerCase() !== decodeURIComponent(owner[1]).toLowerCase()) return null;
      if ([...u.searchParams.keys()].some(k => k !== 'page')) return null;
      const number = Number(u.searchParams.get('page') || m[3] || 1);
      if (!Number.isSafeInteger(number) || number < 1) return null;
      u.hash = '';
      return {url:u.href, number};
    } catch (_) { return null; }
  }
  function nextPageUrl(doc, base) {
    const current = collectionPage(base, base);
    if (!current) return null;
    const candidates = [];
    for (const link of doc.querySelectorAll('a[href]')) {
      const page = collectionPage(link.getAttribute('href'), base);
      const text = clean(link.textContent).toLowerCase();
      const next = /(?:^|\s)navlinknext(?:\s|$)/.test(link.getAttribute('class') || '') || /^(next|next page)$/i.test(link.getAttribute('aria-label') || '') || /(?:^|\s)next(?:\s|$)/i.test(link.getAttribute('rel') || '') || /^(next|next page|下一页|›|»|→|>)$/.test(text);
      if (next && (!page || page.number !== current.number + 1)) throw Error('评分列表下一页地址异常，已停止读取');
      if (page && page.number === current.number + 1 && (next || /^\d+$/.test(text))) candidates.push(page.url);
    }
    return candidates[0] || null;
  }
  function normalize(value) {
    return clean(value).toLowerCase()
      .replace(/\b(deluxe|remaster(?:ed)?|edition|expanded|anniversary|bonus|explicit)\b/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  // 网易云搜索的第一条不一定对：名字完全一致优先，艺人一致加分，其余按包含关系。
  function pickAlbum(entry, albums) {
    const want = normalize(entry.title), wantArtist = normalize(entry.artist);
    let best = null;
    for (const album of albums || []) {
      const name = normalize(album.name), artist = normalize(album.artist);
      let score = 0;
      if (name && name === want) score = 3;
      else if (name && want && (name.includes(want) || want.includes(name))) score = 1.5;
      if (!score) continue; // 名字对不上就不猜，宁可报「没有匹配的专辑」
      if (wantArtist && artist) { if (artist === wantArtist) score += 2; else if (artist.includes(wantArtist) || wantArtist.includes(artist)) score += 1; }
      if (!best || score > best.score) best = {album, score};
    }
    return best && best.score >= 1.5 ? best.album : null;
  }

  // 一次读完整个评分列表：顺着 next 链接翻页，按 release 去重，最多 MAX_ENTRIES 张。
  async function collectRatings(fetchPage, start, {maxPages = PAGE_LIMIT, maxEntries = MAX_ENTRIES, onPage} = {}) {
    const seen = new Set(), entries = [];
    let url = start, pages = 0;
    while (url && pages < maxPages && entries.length < maxEntries) {
      const listing = await fetchPage(url);
      for (const entry of parseRatings(listing, url)) {
        if (seen.has(entry.path)) continue;
        seen.add(entry.path); entries.push(entry);
      }
      pages += 1;
      if (onPage) onPage(pages, entries.length);
      url = nextPageUrl(listing, url);
      if (url) await new Promise(resolve => setTimeout(resolve, PAGE_GAP));
    }
    return {entries: entries.slice(0, maxEntries), pages, truncated: Boolean(url)};
  }

  function doneKey(identity, platform, userId) {
    return 'ease_rating_sync_done_v2:' + encodeURIComponent(identity.id) + ':' + platform + ':' + userId;
  }
  function createView({platform, call, back, active, withWrite, library,
    storage = chrome.storage.local}) {
    const state = {entries:[], picked:new Set(), done:{}, playlists:[], bindings:{}, userId:'',
      running:false, paused:false, loading:true, error:'', message:'', results:[], library:null};
    const box = document.createElement('div'); box.className = 'rating-sync';
    box.setAttribute('role','region'); box.setAttribute('aria-label','同步我的评分');
    const guard = typeof withWrite === 'function' ? withWrite : action => action();
    let scope = '', snapshotAt = 0, unsubscribe, disposed = false;
    const node = (tag,text,cls) => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; return n; };
    function button(text,action,disabled=false,cls='chip') {
      const b = node('button',text,cls); b.type = 'button'; b.disabled = disabled;
      b.addEventListener('click',action); return b;
    }
    function target(entry) { return globalThis.NERatingPlaylists.findTarget(state.playlists, entry.score, state.bindings); }
    function isDone(entry) {
      let playlist; try { playlist = target(entry); } catch (_) { return false; }
      const record = state.done[entry.path];
      return Boolean(playlist && record?.score === entry.score && String(record.playlistId) === String(playlist.id));
    }
    function todoEntries() { return state.entries.filter(e => state.picked.has(e.path) && !isDone(e)); }
    function applyLibrary(value) {
      if (!active()) { unsubscribe?.(); return; }
      const changedOwner = state.library?.identity?.id && state.library.identity.id !== value.identity?.id;
      state.library = value;
      if (changedOwner) { state.error = 'RYM 账号已变化，请返回后重新打开同步面板'; state.paused = true; state.entries = []; }
      else if (value.snapshot && value.snapshot.at !== snapshotAt && !state.running) {
        snapshotAt = value.snapshot.at; state.entries = value.snapshot.entries;
        state.picked = new Set(state.entries.map(e => e.path));
      }
      render();
    }
    function render() {
      if (!active()) return;
      box.textContent = '';
      const top = node('div','','playlist-top');
      top.append(button('← 返回',back,state.running),node('span','同步我的评分','playlist-title grow')); box.append(top);
      const cache = state.library;
      if (cache?.identity) {
        let message = 'Collection：' + cache.identity.username + ' · ';
        if (cache.scan) message += '已读取 ' + cache.scan.pages + ' 页 / ' + cache.scan.entries.length + ' 张；浏览其他 RYM 页面时会接着读取。';
        else if (cache.snapshot) message += '已缓存 ' + cache.snapshot.entries.length + ' 张（' + new Date(cache.snapshot.at).toLocaleString() + '）。';
        else message += '等待后台读取。';
        if (cache.paused) message += ' 读取已暂停。';
        if (cache.nextAllowedAt > Date.now() + 10000) message += ' 将在 ' + new Date(cache.nextAllowedAt).toLocaleTimeString() + ' 后重试。';
        box.append(node('div',message,'playlist-help'));
        if (cache.snapshot && cache.scan) box.append(node('div','当前显示上次完整缓存，新一轮读取完成后更新。','playlist-help'));
        const controls = node('div','','sync-actions');
        controls.append(button(cache.paused ? '继续读取' : (cache.scan ? '继续读取 Collection' : '重新读取 Collection'),async () => {
          try { await library.refresh(); } catch (e) { state.error = e.message; render(); }
        },state.running));
        if (!cache.paused) controls.append(button('暂停读取',() => library.pause().catch(e => {state.error=e.message;render();}),state.running));
        box.append(controls);
      }
      if (cache?.error) box.append(node('div',cache.error,'status error'));
      if (state.loading) box.append(node('div','正在读取缓存和网易云歌单…','status'));
      else if (!state.entries.length) box.append(node('div', cache?.snapshot ? 'Collection 中没有已评分的专辑。' : '完整读取 Collection 后即可一键同步。首次读取期间可以继续浏览 RYM。','status'));
      else {
        const todo = todoEntries().length, done = state.entries.filter(isDone).length;
        box.append(node('div','共 ' + state.entries.length + ' 张已评分的专辑 · 已同步 ' + done + ' 张 · 已选待同步 ' + todo + ' 张。每张只导入首曲；点击后才会写入网易云。','playlist-help'));
        const list = node('div','','sync-list');
        for (const entry of state.entries.slice(0,LIST_LIMIT)) {
          const row = node('label','','sync-row'), check = document.createElement('input');
          check.type='checkbox'; check.checked=state.picked.has(entry.path); check.disabled=state.running;
          check.addEventListener('change',() => { if(check.checked)state.picked.add(entry.path);else state.picked.delete(entry.path);render(); });
          row.append(check,node('span',entry.title + (entry.artist?' — '+entry.artist:''),'sync-title'),node('span',entry.score.toFixed(1)+' 星','sync-score')); list.append(row);
        }
        if(state.entries.length>LIST_LIMIT) list.append(node('div','…还有 '+(state.entries.length-LIST_LIMIT)+' 张（默认全部同步）','playlist-help'));
        box.append(list);
        const actions = node('div','','sync-actions');
        actions.append(button(state.running?'同步中…':todo?'一键同步 '+todo+' 张':'所选专辑已同步',start,state.running||state.loading||!todo,'chip play'));
        if(state.running) actions.append(button('暂停同步',() => {state.paused=true;state.message='当前请求完成后暂停';render();}));
        box.append(actions);
      }
      if(state.message) box.append(node('div',state.message,'playlist-help'));
      if(state.error) box.append(node('div',state.error,'status error'));
      for(const r of state.results.slice(-12)) box.append(node('div',r.ok?'✓ '+r.title+' → '+r.playlist+'（首曲：'+r.song+'）':'✗ '+r.title+'：'+r.reason,r.ok?'sync-ok':'sync-bad'));
    }
    async function readAccount(expected='') {
      const api = globalThis.NERatingPlaylists;
      const lists = await api.listAll(call,platform,expected);
      state.playlists=lists.playlists; state.userId=lists.userId;
      const binding = api.bindingKey(platform,state.userId);
      state.bindings=api.cleanBindings((await storage.get(binding))[binding]);
      const identity = state.library?.identity;
      if(!identity) throw Error('请先登录 RYM 并刷新页面');
      scope=doneKey(identity,platform,state.userId);
      state.done=(await storage.get(scope))[scope]||{};
    }
    async function load() {
      try {
        if(!library) throw Error('评分缓存未启动，请重新加载扩展并刷新 RYM');
        applyLibrary(await library.get());
        await readAccount();
        if(!disposed && active()) unsubscribe=library.subscribe(applyLibrary);
      } catch(e) {state.error=e.message;}
      finally {state.loading=false;render();}
    }
    async function ensureCurrent() {
      if(disposed||!active()||state.paused) throw Object.assign(Error('同步已暂停'),{fatal:true});
      const current=await library.get();
      if(!current.identity||doneKey(current.identity,platform,state.userId)!==scope) throw Object.assign(Error('RYM 账号已变化，已停止同步'),{fatal:true});
      if(disposed||!active()||state.paused) throw Object.assign(Error('同步已暂停'),{fatal:true});
    }
    async function ensurePlaylist(entry) {
      const existing=target(entry); if(existing)return existing;
      const name=globalThis.NERatingPlaylists.playlistName(entry.score);
      let r;
      try { r=await call('/playlist/create',{method:'POST',body:{name,userId:state.userId,requestId:crypto.randomUUID()}}); }
      catch(e) {throw Object.assign(e,{fatal:true});}
      if(!r?.ok||!r.playlist?.id) throw Object.assign(Error(r?.message||'新建歌单结果未确认，请刷新后重试'),{fatal:true});
      state.playlists.push(r.playlist);return r.playlist;
    }
    async function one(entry) {
      await ensureCurrent();
      const search=await call('/search/album?q='+encodeURIComponent(entry.title+' '+entry.artist));
      if(!search?.ok||search.offline)throw Error(search?.message||'搜索失败');
      const album=pickAlbum(entry,search.albums);if(!album)throw Error('网易云没有匹配的专辑');
      const detail=await call('/album/detail?id='+encodeURIComponent(album.id));
      if(!detail?.ok)throw Error(detail?.message||'读取专辑失败');
      const song=globalThis.NERatingPlaylists.firstTrack(detail.album);
      let playlist;
      await guard(async()=>{await ensureCurrent();playlist=await ensurePlaylist(entry);});
      await guard(async()=>{
        await ensureCurrent();
        let r;
        try {r=await call('/playlist/add',{method:'POST',body:{type:'song',id:song.id,playlistId:playlist.id,userId:state.userId}});}
        catch(e){throw Object.assign(e,{fatal:true});}
        if(!r?.ok)throw Object.assign(Error(r?.message||'加入歌单结果未确认，请检查后重试'),{fatal:true});
      });
      return {ok:true,title:entry.title,playlist:playlist.name,song:song.name,playlistId:String(playlist.id)};
    }
    async function start() {
      if(state.running||state.loading)return;
      state.running=true;state.paused=false;state.error='';state.results=[];render();
      try {
        await ensureCurrent();await readAccount(state.userId);
        const queue=todoEntries();let index=0;
        for(const entry of queue){
          await ensureCurrent();state.message='正在同步 '+(++index)+' / '+queue.length+'：'+entry.title;render();
          try{
            const result=await one(entry);state.results.push(result);
            state.done[entry.path]={score:entry.score,playlistId:result.playlistId,at:Date.now()};
            try{await storage.set({[scope]:state.done});}catch(e){throw Object.assign(e,{fatal:true});}
          }catch(e){
            state.results.push({ok:false,title:entry.title,reason:e.message});
            if(e.fatal||/code 40[35]|账号已变化|绑定.*不可用/.test(e.message||''))throw e;
          }
          render();
          if(index<queue.length)await new Promise(resolve=>setTimeout(resolve,GAP_MIN+Math.random()*(GAP_MAX-GAP_MIN)));
        }
      }catch(e){state.error=e.message||'同步出错';}
      finally{state.running=false;state.message=state.paused?'已暂停，已完成的会自动跳过。':'';if(active())applyLibrary(await library.get());render();}
    }
    function dispose(){disposed=true;state.paused=true;unsubscribe?.();}
    return {element:box,state,render,load,dispose};
  }
  const MAX_ENTRIES = 2000, PAGE_LIMIT = 60, PAGE_GAP = 5000, LIST_LIMIT = 30;
  const GAP_MIN = 2000, GAP_MAX = 3000;
  const api = {parseRatings,pickAlbum,releasePath,ownIdentity,ratingsUrl,collectionPage,nextPageUrl,collectRatings,
    MAX_ENTRIES,PAGE_LIMIT,DONE_KEY,doneKey,createView};
  globalThis.NERatingSync=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})();
