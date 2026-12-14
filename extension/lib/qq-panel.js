'use strict';
(() => {
  let host, dispose, anchor;
  let writeBusy = false;
  let favouriteStoreTail = Promise.resolve();
  function close() { dispose?.(); dispose = null; host?.remove(); host = null; anchor = null; }
  function open(ctx, options = {}) {
    if (host?.isConnected && options.anchor && anchor === options.anchor) { close(); return; }
    close(); anchor = options.anchor;
    const view = host = document.createElement('div'); view.id = 'ease-qq-host';
    view.style.cssText = 'position:fixed;z-index:2147483001;top:0;left:0;width:0;height:0;';
    const root = view.attachShadow({ mode: 'open' });
    let version='';try{version=chrome.runtime.getManifest?.()?.version||'';}catch(_){}
    if(version)view.setAttribute('data-version',version);
    const css = document.createElement('style');
    css.textContent = options.styles + `
      [hidden]{display:none!important}
      .panel{--ease-accent:#188143;--ease-accent-hover:#146c36;--ease-accent-rgb:24,129,67;
        --ease-accent-border:#b7ddc5;--ease-accent-soft:#f4fbf7;--ease-selection-border:#69b38a}
      .body{min-height:0;flex:1 1 auto;overscroll-behavior:contain}
      .head,.searchbar,.tabs,.foot,.rating-strip,.rating-note{flex-shrink:0}
      .chip,a.track{font-family:inherit;text-decoration:none}
      .chip:disabled,.iconbtn:disabled,.searchbar button:disabled{opacity:.5;cursor:default}
      .chip.syncing{position:relative;padding-right:22px;opacity:.85;cursor:default}
      .chip.syncing::after{content:"";position:absolute;right:7px;top:50%;width:8px;height:8px;margin-top:-4px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:ease-spin .8s linear infinite}
      @keyframes ease-spin{to{transform:rotate(360deg)}}
      .track .duration{width:auto;min-width:32px}
      .track .permission{color:#8a8a94;font-size:10.5px;flex:none}
      .tracks .status{padding:10px 0}
      .tracks .chip{margin-bottom:6px}
      .favourite-error{padding:4px 6px 8px 59px;font-size:12px;line-height:1.7;color:#a23030}
      .playlist-create{margin-top:14px;font-size:12px;line-height:1.7}
      .playlist-create summary{cursor:pointer;color:#8a8a94}
      .playlist-create input[type=checkbox],.list-field input[type=checkbox]{accent-color:var(--ease-accent);min-height:0}
      .list-import .chip{margin:3px 3px 3px 0}
      .list-import h3{font-size:13px;margin:0 0 8px}
      .list-import p{font-size:12px;line-height:1.7}
      .list-import details{font-size:12px;line-height:1.7;margin:8px 0;overflow-wrap:anywhere}
      .list-import summary{cursor:pointer}
    `;
    root.appendChild(css);
    const cleanups = [], alive = () => host === view && view.isConnected;
    function node(tag, value, className) { const n = document.createElement(tag); if (value) n.textContent = value; if (className) n.className = className; return n; }
    function button(label, action, className = 'chip') { const b = node('button', label, className); b.type = 'button'; b.addEventListener('click', action); return b; }
    function link(label, url, className) { const a = node('a', label, className); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
    const veil = node('div', '', 'backdrop'); veil.setAttribute('aria-hidden', 'true'); veil.addEventListener('click', close); root.appendChild(veil);
    const panel = node('section', '', 'panel'); panel.style.position = 'absolute';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'false'); panel.setAttribute('aria-label', 'QQ 音乐搜索'); root.appendChild(panel);
    if (ctx.type === 'album' && options.rating?.score >= 4) {
      const strip = node('div', '', 'rating-strip' + (options.rating.score >= 4.5 ? ' high' : ''));
      strip.title = 'RYM ' + options.rating.score.toFixed(2) + ' / 5' + (options.rating.count ? ' · ' + options.rating.count + ' 人评分' : ''); panel.appendChild(strip);
    }
    const header = node('div', '', 'head'), dot = node('span', '', 'dot'), accountLine = node('span', '检测账号中…', 'who');
    accountLine.setAttribute('role', 'status');
    const refresh = button('↻', async () => {
      if (refresh.disabled) return;
      refresh.disabled = true;
      try { await Promise.all([refreshAccount(), ctx.type !== 'list' && search()]); }
      finally { if (alive()) refresh.disabled = false; }
    }, 'iconbtn');
    refresh.title = '刷新'; refresh.setAttribute('aria-label', '刷新');
    const dismiss = button('✕', close, 'iconbtn'); dismiss.title = '关闭'; dismiss.setAttribute('aria-label', '关闭');
    header.append(dot, node('span', ctx.type === 'artist' ? 'Ease RYM · 艺人' : 'Ease RYM', 'head-title'), accountLine, node('span', '', 'grow'), refresh, dismiss); panel.appendChild(header);
    const form = node('form', '', 'searchbar'), input = node('input'); input.type = 'text'; input.setAttribute('aria-label', 'QQ 音乐搜索词'); input.maxLength = 200;
    input.value = ctx.type === 'artist' ? ctx.name || ctx.title || '' : [ctx.title, ctx.artist].filter(Boolean).join(' ');
    const submit = node('button', '搜索', 'primary'); submit.type = 'submit'; form.append(input, submit); panel.appendChild(form);
    if (ctx.site === 'aoty' && EaseAOTY.summary(ctx)) panel.appendChild(node('div', EaseAOTY.summary(ctx), 'rating-note'));
    if (options.ratingNote) panel.appendChild(node('div', options.ratingNote, 'rating-note'));
    const tabs = node('div', '', 'tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '搜索类型'); panel.appendChild(tabs);
    const body = node('div', '', 'body'); body.setAttribute('aria-live', 'polite'); panel.appendChild(body);
    const footer = node('div', '', 'foot'), hint = node('span');
    const settings = button('账号 / 设置', () => chrome.runtime.sendMessage({type:'openSettings'}), 'account-link');
    footer.append(hint, settings, link('网页版 ↗', 'https://y.qq.com/')); panel.appendChild(footer);
    let profile = null, accountEpoch = 0, pickerState = null, ratingView = null, items = [], expanded = null, commentExpanded = null, listRender;
    const commentStates=new Map(), followStates=new Map(), fanCounts=new Map();
    const saved = new Map(), favouriteBusy = new Set(), favouriteErrors = new Map(), albumDetails = new Map();
    const uncertainFavourites = new Set();
    let checkingAccount;
    let kind = ctx.type === 'song' ? 'song' : ctx.type === 'artist' ? 'artist' : 'album', epoch = 0;
    const buttons = new Map();
    tabs.hidden = ctx.type !== 'album';
    for (const [type, label] of [['album', '专辑'], ['song', '单曲']]) {
      const b = button(label, () => { if (kind === type) return; kind = type; search(); }, 'tab');
      b.setAttribute('role', 'tab'); buttons.set(type, b); tabs.appendChild(b);
    }
    const call = (path, options = {}) => new Promise(resolve => {
      const mutation = options.method === 'POST' && /^\/(favourite\/set|follow\/set|playlist\/(add|create))$/.test(path);
      let finished = false;
      const done = result => { if (finished) return; finished = true; clearTimeout(timer); resolve(result); };
      const timer = setTimeout(() => done({ok:false,uncertain:mutation,message:mutation ? '操作结果未确认，请先在 QQ 官网核对，勿重复提交' : 'QQ 请求超时，请重试'}), 20000);
      try { chrome.runtime.sendMessage({type:'qqApi',path,options}, result => done(chrome.runtime.lastError
        ? {ok:false,uncertain:mutation,message:'扩展后台无响应，请重新加载扩展'} : result || {ok:false,uncertain:mutation,message:'QQ 响应为空，请核对后重试'})); }
      catch (_) { done({ok:false,uncertain:mutation,message:'扩展已更新，请刷新当前页面'}); }
    });
    const post = (path, body) => call(path, {method:'POST',body});
    function toast(message) {
      if (!alive()) return; let t = panel.querySelector('.toast');
      if (!t) { t = node('div', '', 'toast'); t.setAttribute('role', 'status'); panel.appendChild(t); }
      t.textContent = message; t.classList.add('show'); clearTimeout(t.__timer);
      t.__timer = setTimeout(() => t.classList.remove('show'), 2600);
    }
    function clearToast() { const t = panel.querySelector('.toast'); clearTimeout(t?.__timer); t?.remove(); }
    function paintAccount() {
      dot.classList.toggle('on', Boolean(profile)); accountLine.textContent = profile ? '已登录 · ' + profile.nickname : '未登录';
      accountLine.title = profile ? 'QQ 音乐 · ' + profile.nickname : 'QQ 音乐未连接';
      hint.textContent = globalThis.NEPlatform?.isAndroid
        ? (profile ? '已连接 · 可在「账号 / 设置」管理账号' : '收藏和加入歌单前，请先连接 QQ 账号')
        : (profile ? '点击扩展图标管理 QQ 账号' : '收藏和加入歌单需要先连接 QQ 账号');
      if(version)hint.textContent+=' · v'+version;
    }
    function refreshAccount() {
      return checkingAccount ||= readAccount().finally(() => { checkingAccount = null; });
    }
    async function readAccount() {
      const token = ++accountEpoch, r = await call('/login/status');
      if (!alive() || token !== accountEpoch) return;
      const next = r.loggedIn ? r.profile : null;
      if (next?.userId !== profile?.userId) {
        saved.clear(); favouriteErrors.clear(); uncertainFavourites.clear(); followStates.clear();
        if (next) {
          try {
            const key = 'qq_favourite_ui_v1:' + next.userId, records = (await chrome.storage.local.get(key))[key] || {};
            if (!alive() || token !== accountEpoch) return;
            for (const [key, value] of Object.entries(records)) if (typeof value.collected === 'boolean') saved.set(key, value.collected);
          } catch (_) { /* Storage failure does not block live account operations. */ }
        }
      }
      profile = next; paintAccount();
      if (!pickerState && items.length) renderRows();
    }
    function rememberFavourite(userId, itemKey, collected) {
      const run = favouriteStoreTail.then(async () => {
        const key = 'qq_favourite_ui_v1:' + userId, records = (await chrome.storage.local.get(key))[key] || {};
        records[itemKey] = {collected, at:Date.now()};
        const recent = Object.entries(records).sort((a,b) => b[1].at-a[1].at).slice(0,200);
        await chrome.storage.local.set({[key]:Object.fromEntries(recent)});
      });
      favouriteStoreTail = run.catch(() => {}); return favouriteStoreTail;
    }
    async function requireAccount() {
      const previous = profile?.userId;
      if (checkingAccount || !profile) await refreshAccount();
      if (!alive() || !profile) throw Error('请先在扩展图标或「账号 / 设置」连接 QQ 账号');
      if (previous && profile.userId !== previous) throw Error('QQ 账号已变化，请重新操作');
      return profile;
    }
    async function favourite(item, selected, checkOnly = false) {
      const key = selected + ':' + item.mid;
      if (favouriteBusy.has(key) || (!checkOnly && uncertainFavourites.has(key))) return;
      favouriteBusy.add(key);
      let owner, before;
      try {
        owner = await requireAccount();
        before = saved.get(key) === true;
        if (!checkOnly) { favouriteErrors.delete(key); saved.set(key, !before); }
        renderRows();
        const target = {kind:selected,mid:item.mid,userId:owner.userId};
        const result = checkOnly ? await post('/favourite/status', target)
          : await post('/favourite/set', {...target,collected:!before,requestId:crypto.randomUUID()});
        if (!alive() || profile?.userId !== owner.userId) return;
        const confirmed = (result.ok || result.verified) && typeof result.collected === 'boolean'
          && (!result.profile || result.profile.userId === owner.userId);
        if (!confirmed) {
          if (result.uncertain || result.ok) uncertainFavourites.add(key);
          throw Error(result.message || '收藏结果未确认，请先核对收藏状态');
        }
        uncertainFavourites.delete(key);
        saved.set(key, result.collected);
        rememberFavourite(owner.userId, key, result.collected);
        if (!result.ok) favouriteErrors.set(key, result.message);
        else {
          favouriteErrors.delete(key);
          toast(checkOnly ? (result.collected ? '已核对，当前已收藏' : '已核对，当前未收藏')
            : (result.collected ? '已收藏' : '已取消收藏'));
        }
      } catch (error) {
        if (alive() && (!owner || profile?.userId === owner.userId)) {
          if (owner) saved.set(key, before);
          favouriteErrors.set(key, error.message);
        }
      } finally { favouriteBusy.delete(key); if (alive() && !pickerState) renderRows(); }
    }
    function officialItem(selected, item, label, className = 'chip') {
      try { return link(label, QQMusic.itemUrl(selected, item.mid), className); }
      catch (_) { const b = button(label, () => {}); b.disabled = true; b.title = '暂无有效 QQ 网页链接'; return b; }
    }
    function officialSearch() { return link('在 QQ 官网搜索 ↗', 'https://y.qq.com/n/ryqq/search?w=' + encodeURIComponent(input.value.trim()) + '&t=' + ({song:0,album:8,artist:9})[kind], 'account-link'); }
    function duration(ms) { const s = Math.round(Number(ms || 0) / 1000); return s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : ''; }
    function count(value) { const n = Number(value); return Number.isFinite(n) && n >= 0 ? n.toLocaleString('zh-CN') : ''; }
    function artistMeta(item) {
      const parts = ['QQ 音乐艺人'], fans = fanCounts.get(item.mid);
      if (Number.isFinite(fans)) parts.push('粉丝 ' + count(fans));
      if (item.songNum) parts.push('单曲 ' + count(item.songNum));
      if (item.albumNum) parts.push('专辑 ' + count(item.albumNum));
      return parts.join(' · ');
    }
    async function loadFanCounts(artists, openedEpoch = epoch) {
      const mids = artists.map(a => a.mid).filter(Boolean);
      if (!mids.length) return;
      const r = await call('/artist/fans?mids=' + encodeURIComponent(mids.join(',')));
      if (!alive() || epoch !== openedEpoch || !r.ok) return;
      for (const [value, fans] of Object.entries(r.counts || {})) if (Number.isFinite(Number(fans))) fanCounts.set(value, Number(fans));
      renderRows();
    }
    async function loadTracks(item, retry = false) {
      if (albumDetails.get(item.mid)?.loading) return;
      if (albumDetails.get(item.mid)?.album && !retry) return;
      const state = {loading:true}; albumDetails.set(item.mid, state); renderRows();
      const r = await call('/album/detail?mid=' + encodeURIComponent(item.mid || ''));
      if (!alive()) return;
      state.loading = false; if (r.ok) state.album = r.album; else state.error = r.message;
      if (!pickerState) renderRows();
    }
    async function loadFollowStates(artists, openedEpoch=epoch, explicit=false){
      if(explicit || checkingAccount)await refreshAccount();
      if(!alive()||epoch!==openedEpoch||!profile)return;
      const owner=profile.userId;
      const r=await post('/follow/status',{mids:artists.map(a=>a.mid),userId:owner});
      if(!alive()||epoch!==openedEpoch||profile?.userId!==owner)return;
      for(const item of artists){
        const state=followStates.get(item.mid)||{};
        if(state.busy)continue;
        if(r.ok&&r.profile?.userId===owner&&typeof r.states?.[item.mid]==='boolean'){
          state.followed=r.states[item.mid];state.error='';state.uncertain=false;
        }else if(explicit)state.error=r.message||'QQ 关注状态未返回';
        followStates.set(item.mid,state);
      }
      renderRows();
    }
    async function toggleFollow(item){
      let state=followStates.get(item.mid)||{};
      if(state.busy||state.uncertain)return;
      const openingUser=profile?.userId;
      if(!profile){
        try{await requireAccount();}catch(error){followStates.set(item.mid,{...state,error:error.message});toast(error.message);renderRows();return;}
      }
      // Optimistic: show the target state immediately; a refusal rolls the button back.
      const before=state.followed===true,wanted=!before;
      state={...state,busy:true,error:'',followed:wanted};followStates.set(item.mid,state);renderRows();
      try{
        const owner=profile;
        if(openingUser&&owner.userId!==openingUser)throw Error('QQ 账号已变化，请刷新后重新操作');
        const r=await post('/follow/set',{mid:item.mid,userId:owner.userId,followed:wanted,requestId:crypto.randomUUID()});
        if(!r.ok){state.uncertain=Boolean(r.uncertain);throw Error(r.message||'关注操作结果未确认');}
        state.followed=r.followed;toast(r.followed?'已关注':'已取消关注');
      }catch(error){state.followed=before;state.error=error.message;toast(error.message);}
      finally{state.busy=false;followStates.set(item.mid,state);if(alive())renderRows();}
    }
    function toggleComments(item, selected){
      const key=selected+':'+item.mid, opening=commentExpanded!==key;
      commentExpanded=opening?key:null;if(opening)expanded=null;renderRows();
      if(opening&&!commentStates.get(key)?.loaded)loadComments(item,selected);
    }
    async function loadComments(item, selected, refresh=false){
      const key=selected+':'+item.mid;
      let state=commentStates.get(key);
      if(state?.loading)return;
      if(!state){state={items:[],hot:[],page:1,cursor:'',loaded:false,more:false};commentStates.set(key,state);}
      const first=refresh||!state.loaded;state.loading=true;state.error='';state.retryRefresh=refresh;renderRows();
      const url=sort=>'/comments?kind='+selected+'&mid='+encodeURIComponent(item.mid)+'&sort='+sort
        +'&page='+(first?1:state.page)+'&cursor='+encodeURIComponent(first?'':state.cursor)+(refresh?'&refresh=1':'');
      try{
        const [latest,hot]=await Promise.all([call(url('new')),first?call(url('hot')):Promise.resolve(null)]);
        if(!alive())return;
        if(!latest.ok)throw Error(latest.message||'QQ 评论加载失败');
        const merged=first?[]:state.items.slice(),seen=new Set(merged.map(c=>c.id));
        if(!first&&latest.more&&latest.items.every(c=>seen.has(c.id)))throw Error('QQ 评论分页未返回新条目，请刷新后重试');
        for(const c of latest.items){if(!seen.has(c.id)){seen.add(c.id);merged.push(c);}}
        state.items=merged;state.total=latest.total;state.more=latest.more;state.page=latest.nextPage;state.cursor=latest.nextCursor;state.loaded=true;
        if(hot){if(hot.ok){state.hot=hot.items;state.hotError='';}else state.hotError=hot.message||'QQ 热门评论加载失败';}
      }catch(error){state.error=error.message;}
      finally{state.loading=false;if(alive())renderRows();}
    }
    function renderComment(c){
      const block=node('article','','comment');
      block.append(node('div',c.nickname,'comment-author'),node('div',c.content,'comment-content'));
      for(const r of c.replies||[])block.appendChild(node('blockquote',r.nickname+'：'+r.content,'comment-reply'));
      const d=new Date(c.time),date=c.time&&!Number.isNaN(d.getTime())?d.toLocaleDateString('zh-CN'):'';
      block.appendChild(node('div',[date,'赞 '+(c.likedCount||0)].filter(Boolean).join(' · '),'comment-info'));return block;
    }
    function renderComments(item,selected){
      const state=commentStates.get(selected+':'+item.mid);
      const box=node('section','','comments');box.setAttribute('aria-label',item.name+'的 QQ 评论');box.setAttribute('aria-busy',String(Boolean(state?.loading)));
      const head=node('div','','comments-head'),reload=button('刷新',()=>loadComments(item,selected,true));reload.disabled=Boolean(state?.loading);
      head.append(node('span','QQ 音乐评论'+(Number.isSafeInteger(state?.total)?' · '+state.total+' 条':''),'comments-title'),reload);box.appendChild(head);
      if(state?.hot.length){box.appendChild(node('h4','热门评论'));state.hot.forEach(c=>box.appendChild(renderComment(c)));}
      if(state?.hotError){box.append(node('div',state.hotError,'status error'),button('重试热门评论',()=>loadComments(item,selected,true)));}
      if(state?.items.length){box.appendChild(node('h4','最新评论'));state.items.forEach(c=>box.appendChild(renderComment(c)));}
      if(!state||state.loading)box.appendChild(node('div','评论加载中…','status'));
      if(state?.error)box.append(node('div',state.error,'status error'),button('重试',()=>loadComments(item,selected,state.retryRefresh)));
      else if(state?.loaded&&!state.loading){
        if(!state.items.length&&!state.hot.length)box.appendChild(node('div','还没有评论。','empty'));
        else if(!state.more)box.appendChild(node('div','已加载全部最新评论','status'));
        if(state.more)box.appendChild(button('加载更多评论',()=>loadComments(item,selected),'chip comments-more'));
      }
      return box;
    }
    function renderRows() {
      if (!alive() || pickerState || ratingView || ctx.type === 'list' || !items.length) return;
      const scrollTop = body.scrollTop; body.textContent = '';
      for (const item of items) {
        const wrapper = node('article'), row = node('div', '', 'row'), img = node('img', '', 'cover' + (kind === 'artist' ? ' round' : ''));
        const placeholder = chrome.runtime.getURL('icons/qq.svg'); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => { img.src = placeholder; }, {once:true}); img.src = item.cover || placeholder; row.appendChild(img);
        const info = node('div', '', 'meta');
        const name = node('div', item.name, 'name'); name.title = item.name || '';
        const sub = node('div', kind === 'artist' ? artistMeta(item) : ([item.artist, item.year, item.album].filter(Boolean).join(' · ') || ''), 'sub'); sub.title = sub.textContent;
        info.append(name, sub); const actions = node('div', '', 'actions');
        if (kind !== 'artist') {
          const play = officialItem(kind, item, '▶ 网页播放', 'chip play'); play.title = '前往 QQ 音乐官网播放'; actions.appendChild(play);
        }
        if(kind==='artist'){
          const state=followStates.get(item.mid)||{};
          const follow=button(state.followed?'✓ 已关注':'＋ 关注',()=>toggleFollow(item),'chip'+(state.followed?' done':' play')+(state.busy?' syncing':''));
          follow.disabled=Boolean(state.busy||state.uncertain);follow.setAttribute('aria-pressed',String(Boolean(state.followed)));follow.setAttribute('aria-busy',String(Boolean(state.busy)));actions.appendChild(follow);
        }
        actions.appendChild(officialItem(kind, item, '网页'));
        if (kind === 'album' || kind === 'song') {
          const selected = kind, key = kind + ':' + item.mid, collected = saved.get(key) === true, syncing = favouriteBusy.has(key);
          const collect = button(collected ? '✓ 已收藏' : '♡ 收藏', () => favourite(item, selected), 'chip' + (collected ? ' done' : '') + (syncing ? ' syncing' : ''));
          collect.disabled = syncing || uncertainFavourites.has(key); collect.setAttribute('aria-pressed', String(collected)); collect.setAttribute('aria-busy', String(syncing)); actions.appendChild(collect);
          if (kind === 'album') {
            const isOpen = expanded === item.mid;
            const expand = button(isOpen ? '收起曲目' : '曲目', () => { expanded = isOpen ? null : item.mid; if(!isOpen)commentExpanded=null; renderRows(); if (!isOpen) loadTracks(item); });
            expand.setAttribute('aria-expanded', String(isOpen)); actions.appendChild(expand);
          }
          const commentKey=kind+':'+item.mid,opened=commentExpanded===commentKey,total=commentStates.get(commentKey)?.total;
          const comment=button((opened?'收起评论':'评论')+(Number.isSafeInteger(total)?' '+total:''),()=>toggleComments(item,selected),'chip comments-toggle');
          comment.setAttribute('aria-expanded',String(opened));actions.append(comment,button('＋ 加入歌单', () => picker(item, selected)));
          if (selected === 'album' && ctx.site !== 'bandcamp') actions.appendChild(button('★ 评分歌单', () => ratingPlaylists(item)));
        }
        info.appendChild(actions); row.appendChild(info); wrapper.appendChild(row);
        const itemKey = kind + ':' + item.mid, error = favouriteErrors.get(itemKey);
        if (error) {
          const selected = kind, box = node('div', error, 'favourite-error');
          if (uncertainFavourites.has(itemKey)) {
            const check = button('核对收藏状态', () => favourite(item, selected, true));
            check.disabled = favouriteBusy.has(itemKey);
            box.appendChild(check);
          }
          wrapper.appendChild(box);
        }
        if(kind==='artist'&&followStates.get(item.mid)?.error){
          const box=node('div',followStates.get(item.mid).error,'favourite-error');
          box.appendChild(button('核对关注状态',()=>loadFollowStates([item],epoch,true)));wrapper.appendChild(box);
        }
        if (kind === 'album' && expanded === item.mid) {
          const state = albumDetails.get(item.mid), list = node('div', '', 'tracks');
          if (!state || state.loading) list.appendChild(node('div', '加载曲目…', 'status'));
          else if (state.error) { list.append(node('div', state.error, 'status error'), button('重试', () => loadTracks(item, true))); }
          else if (!state.album.songs.length) list.appendChild(node('div', '这张专辑暂无曲目。', 'empty'));
          else for (const [i, s] of state.album.songs.entries()) {
            const track = officialItem('song', s, '', 'track'); track.title = '在 QQ 官网播放' + (s.paid ? ' · 需相应播放权限' : '');
            track.append(node('span', String(i + 1), 'no'), node('span', s.name, 'tname'));
            if (s.paid) track.appendChild(node('span', '需播放权限', 'permission'));
            track.appendChild(node('span', duration(s.duration), 'no duration')); list.appendChild(track);
          }
          wrapper.appendChild(list);
        }
        if(commentExpanded===kind+':'+item.mid)wrapper.appendChild(renderComments(item,kind));
        body.appendChild(wrapper);
      }
      body.scrollTop = scrollTop;
    }
    function ratingPlaylists(album) {
      if (writeBusy) { toast('歌单操作进行中，请稍候'); return; }
      pickerState = null;
      const view = NERatingPlaylists.createView({platform:'qq', album, call, site:ctx.site,
        back:() => { ratingView = null; renderRows(); }, active:() => alive() && ratingView === view,
        withWrite:async action => {
          if (writeBusy) throw Error('歌单操作进行中，请稍候');
          writeBusy = true;
          try { await action(); } finally { writeBusy = false; }
        }});
      ratingView = view; body.textContent = ''; body.appendChild(view.element); view.load();
    }
    async function picker(item, selected) {
      if (writeBusy) { toast('正在加入歌单，请等待本次操作完成'); return; }
      clearToast();
      pickerState = {item,selected,playlists:[],selectedId:'',requestId:crypto.randomUUID(),createId:crypto.randomUUID(),name:'',visibility:false};
      await loadPlaylists(pickerState);
    }
    async function loadPlaylists(state) {
      if (pickerState !== state || state.loading || state.busy) return;
      state.loading = true; state.error = ''; renderPicker(state);
      try {
        const owner = await requireAccount(), r = await call('/playlists');
        if (!r.ok || r.profile.userId !== owner.userId) throw Error(r.message || 'QQ 账号已变化');
        if (state.userId && state.userId !== owner.userId) { state.selectedId = ''; state.requestId = crypto.randomUUID(); state.result = ''; state.createLocked = false; state.createId = crypto.randomUUID(); }
        state.userId = owner.userId; state.playlists = r.playlists;
        if (!state.playlists.some(p => String(p.dirId) === state.selectedId)) state.selectedId = '';
      } catch (error) { state.error = error.message; }
      finally { state.loading = false; if (alive() && pickerState === state) renderPicker(state); }
    }
    function renderPicker(state) {
      if (!alive() || pickerState !== state) return;
      const scrollTop = body.scrollTop; body.textContent = '';
      const box = node('section', '', 'playlist-picker'); box.setAttribute('aria-label', '选择 QQ 歌单'); box.setAttribute('aria-busy', String(Boolean(state.loading || state.busy)));
      const top = node('div', '', 'playlist-top');
      const back = button('← 返回', () => { if (state.busy) return; pickerState = null; if (ctx.type === 'list') listRender?.(); else renderRows(); }); back.disabled = Boolean(state.busy);
      const reload = button('刷新歌单', () => loadPlaylists(state)); reload.disabled = Boolean(state.loading || state.busy);
      top.append(back, node('span', '加入歌单', 'playlist-title grow'), reload); box.appendChild(top);
      box.append(node('div', (state.selected === 'album' ? '专辑：' : state.selected === 'batch' ? '歌曲清单：' : '单曲：') + (state.item.name || state.item.mids?.length + ' 首'), 'playlist-target'),
        node('div', state.selected === 'album' ? '将这张 QQ 专辑的全部曲目加入所选歌单，跳过已有歌曲。' : '将所选 QQ 歌曲加入歌单，跳过已有歌曲。', 'playlist-help'));
      const choices = node('div'); choices.setAttribute('role', 'radiogroup'); choices.setAttribute('aria-label', '我的歌单');
      for (const p of state.playlists) {
        const label = node('label', '', 'playlist-option'), radio = node('input'); radio.type = 'radio'; radio.name = 'qq-playlist'; radio.value = String(p.dirId); radio.setAttribute('aria-label', p.name);
        radio.checked = state.selectedId === String(p.dirId); radio.disabled = Boolean(state.busy || state.result || state.uncertain);
        radio.addEventListener('change', () => { state.selectedId = radio.value; state.requestId = crypto.randomUUID(); state.error = ''; renderPicker(state); });
        const meta = node('span', '', 'grow'); meta.append(node('span', p.name, 'playlist-name'), node('div', p.count + ' 首', 'sub')); label.append(radio, meta); choices.appendChild(label);
      }
      box.appendChild(choices);
      if (state.loading) box.appendChild(node('div', '歌单加载中…', 'status'));
      else if (!state.playlists.length && !state.error) box.appendChild(node('div', '还没有可添加的歌单，可以在下方新建，再选择录入。', 'empty'));
      if (state.error) { box.appendChild(node('div', state.error, 'status error')); if (!state.uncertain && !state.writeError) box.appendChild(button('重试加载', () => loadPlaylists(state))); }
      if (state.result) box.appendChild(node('div', state.result, 'playlist-result'));
      else {
        const confirm = button(state.busy ? '正在加入…' : '加入选中歌单', async () => {
          if (writeBusy || state.busy || state.uncertain || state.result) return;
          const target = state.playlists.find(p => String(p.dirId) === state.selectedId); if (!target) return;
          state.busy = writeBusy = true; state.error = ''; state.writeError = false; renderPicker(state);
          const r = await post('/playlist/add', {kind:state.selected,mid:state.item.mid,mids:state.item.mids,userId:state.userId,playlistId:target.id,dirId:target.dirId,requestId:state.requestId});
          state.busy = writeBusy = false;
          if (r.ok) state.result = r.message || '已加入并核对歌单'; else { state.error = r.message; state.uncertain = Boolean(r.uncertain); state.writeError = true; }
          renderPicker(state);
        }, 'chip play playlist-confirm'); confirm.disabled = Boolean(!state.selectedId || state.loading || state.busy || state.uncertain); box.appendChild(confirm);
      }
      const details = node('details', '', 'playlist-create'); details.open = Boolean(state.createOpen);
      details.addEventListener('toggle', () => { state.createOpen = details.open; }); details.appendChild(node('summary', '新建 QQ 歌单'));
      const name = node('input', '', 'list-input'); name.placeholder = '新歌单名称'; name.maxLength = 120; name.value = state.name; name.setAttribute('aria-label', '新 QQ 歌单名称'); name.disabled = Boolean(state.busy || state.createLocked);
      name.addEventListener('input', () => { state.name = name.value; state.createId = crypto.randomUUID(); });
      const visible = node('input'); visible.type = 'checkbox'; visible.checked = state.visibility; visible.disabled = name.disabled;
      visible.addEventListener('change', () => { state.visibility = visible.checked; });
      const label = node('label', '确认新歌单使用 QQ 默认可见性 ', 'list-field'); label.prepend(visible);
      const create = button(state.creating ? '正在创建…' : '创建新歌单', async () => {
        if (state.busy || state.createLocked || writeBusy) return;
        if (!state.name.trim() || !state.visibility) { state.createMessage = '请填写名称并确认默认可见性'; renderPicker(state); return; }
        state.busy = state.creating = writeBusy = true; renderPicker(state);
        const r = await post('/playlist/create', {name:state.name.trim(),confirmVisibility:true,userId:state.userId,requestId:state.createId});
        state.busy = state.creating = writeBusy = false; state.createMessage = r.message; state.createLocked = Boolean(r.ok || r.uncertain); state.createOk = r.ok;
        if (r.ok) { state.playlists.push(r.playlist); state.selectedId = String(r.playlist.dirId); state.requestId = crypto.randomUUID(); state.result = ''; state.error = ''; state.uncertain = false; }
        renderPicker(state);
      }); create.disabled = Boolean(state.loading || state.busy || state.createLocked || !state.userId);
      details.append(name, label, create); if (state.createMessage) details.appendChild(node('div', state.createMessage, state.createOk ? 'playlist-result' : 'status error'));
      box.appendChild(details); body.appendChild(box); body.scrollTop = scrollTop;
    }
    async function search() {
      clearToast();
      const token = ++epoch, selected = kind; pickerState = null; ratingView = null; expanded = null; commentExpanded=null; items = [];
      input.placeholder = kind === 'artist' ? '艺人名' : kind === 'song' ? '单曲名 艺人名' : '专辑名 艺人名';
      for (const [type, b] of buttons) { b.classList.toggle('active', type === kind); b.setAttribute('aria-selected', String(type === kind)); }
      body.textContent = ''; body.appendChild(node('div', input.value.trim() ? '搜索中…' : '请输入搜索词', 'status'));
      if (!input.value.trim()) { submit.disabled = false; return; }
      submit.disabled = true;
      const r = await call('/search/' + kind + '?q=' + encodeURIComponent(input.value.trim()));
      if (!alive() || token !== epoch) return;
      submit.disabled = false; body.textContent = '';
      if (!r.ok) { const error = node('div', r.message, 'status error'); error.appendChild(node('br')); error.appendChild(officialSearch()); body.appendChild(error); return; }
      if (!r.items.length) { const empty = node('div', kind === 'album' ? '没有搜到专辑。改一下搜索词，或者切到「单曲」。' : kind === 'song' ? '没有搜到单曲。' : '没搜到艺人。改一下上面的名字再试。', 'empty'); empty.appendChild(node('br')); empty.appendChild(officialSearch()); body.appendChild(empty); return; }
      items = r.items; renderRows();if(selected==='artist'){loadFollowStates(items,token);loadFanCounts(items,token);}
    }
    form.addEventListener('submit', e => { e.preventDefault(); search(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); search(); } });
    const previousFocus = document.activeElement;
    const keyboard = e => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab' && panel.classList.contains('mobile')) {
        const focusable = [...root.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],summary')].filter(n => n.getClientRects().length);
        const index = focusable.indexOf(root.activeElement);
        if (e.shiftKey && index <= 0) { e.preventDefault(); focusable.at(-1)?.focus(); }
        else if (!e.shiftKey && index === focusable.length - 1) { e.preventDefault(); focusable[0]?.focus(); }
      }
    };
    const position = () => {
      if (!alive()) return; options.position?.(panel, veil);
      panel.setAttribute('aria-modal', String(panel.classList.contains('mobile')));
      settings.hidden = !globalThis.NEPlatform?.isAndroid;
    };
    window.addEventListener('keydown', keyboard); window.addEventListener('scroll', position, {passive:true}); window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position); window.visualViewport?.addEventListener('scroll', position);
    dispose = () => {
      epoch++; accountEpoch++; cleanups.forEach(fn => fn()); clearTimeout(panel.querySelector('.toast')?.__timer);
      window.removeEventListener('keydown', keyboard); window.removeEventListener('scroll', position); window.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('resize', position); window.visualViewport?.removeEventListener('scroll', position);
      if (previousFocus?.isConnected) previousFocus.focus?.({preventScroll:true});
    };
    document.body.appendChild(view); position(); paintAccount();
    if (ctx.type === 'list') showList(); else { input.focus({preventScroll:true}); search(); }
    refreshAccount();
    function showList(){
      form.hidden=true;tabs.hidden=true;
      const holder=host,abort=new AbortController();
      const alive=()=>host===holder&&holder.isConnected&&!abort.signal.aborted;
      const fetchPage=async url=>{
        const local=new AbortController(),stop=()=>local.abort();abort.signal.addEventListener('abort',stop,{once:true});const timer=setTimeout(stop,12000);
        try{const r=await fetch(url,{credentials:'include',redirect:'error',signal:local.signal});if(!r.ok){const retry=r.headers.get('Retry-After');const retryAfterMs=/^\d+$/.test(retry||'')?Number(retry)*1000:Math.max(0,Date.parse(retry)-Date.now())||0;throw Object.assign(Error('读取 RYM 页面失败（HTTP '+r.status+'）'),{status:r.status,retryAt:retryAfterMs?Date.now()+retryAfterMs:undefined});}return new DOMParser().parseFromString(await r.text(),'text/html');}
        finally{clearTimeout(timer);abort.signal.removeEventListener('abort',stop);}
      };
      const metadataBridge=path=>new Promise(resolve=>chrome.runtime.sendMessage({type:'api',path},r=>resolve(chrome.runtime.lastError?{ok:false,message:'首曲查询后台无响应'}:r)));
      const library=globalThis.EaseAOTYLibrary || globalThis.EaseBandcampPage;
      const listModel=library?.model || NEListImport;
      const site=library?.model.site || 'RYM';
      // QQ 的 RYM 失败路径不再调用后台已停用的 /metadata/album-first，保留真实错误与暂停原因。
      const albumLookup=library ? library.lookup(alive) : NERYMFirstTrack.create({base:location.href,fetchPage,storage:chrome.storage.local,active:alive});
      let controller,matching=false,matched=[],failures=[],accepted=false,progress='';
      const makeEl=(tag,props={},children=[])=>{const n=node(tag);for(const [k,v]of Object.entries(props)){if(k==='text')n.textContent=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v);}for(const c of [].concat(children))n.append(typeof c==='string'?document.createTextNode(c):c);return n;};
      controller=NEListImportUI.create({el:makeEl,bridge:metadataBridge,render:renderList,login:()=>({loggedIn:Boolean(profile),profile}),
        storage:chrome.storage.local,scope:async()=>'qq',doc:document,url:ctx.sourceUrl || location.href,model:listModel,active:alive,fetchPage,
        albumKey:entry=>albumLookup.keyOf?.(entry)??null,cachedAlbums:entries=>albumLookup.cachedMany?.(entries)??entries.map(()=>null),
        lookupAlbum:entry=>albumLookup.resolve(entry)});
      cleanups.push(()=>{controller.destroy();albumLookup.dispose?.();abort.abort();});
      async function match(){
        if(matching||!controller.state.migration.ready)return;
        matching=true;matched=[];failures=[];accepted=false;const entries=controller.migrationEntries();
        for(let i=0;i<entries.length&&alive();i++){
          progress='QQ 正在匹配 '+(i+1)+'/'+entries.length;renderList();
          const entry=entries[i],r=await call('/search/song?q='+encodeURIComponent(entry.title+' '+entry.artist));
          if(r.ok&&r.items?.[0]?.mid)matched.push({entry,song:r.items[0]});
          else failures.push({entry,message:r.message||'QQ 未找到匹配歌曲'});
        }
        matching=false;progress='QQ 匹配完成：'+matched.length+'/'+entries.length;renderList();
      }
      function renderList(){
        if(!alive()||!controller||pickerState)return;const out=controller.state.migration,busy=out.reading||matching;body.textContent='';const content=node('section','','list-import');body.appendChild(content);
        const resetMatch=()=>{matched=[];failures=[];accepted=false;progress='';};
        content.append(node('h3',library?'将 '+site+' 本页清单录入 QQ 歌单':'将 RYM list 录入 QQ 歌单'),node('p',(listModel.help?.(ctx.sourceUrl) || '专辑取原曲目表的首曲（含前奏），单曲保留原条目。')+'匹配采用 QQ 搜索首条，提交前可核对。'));
        if(listModel.lookupConcurrencyOptions?.length){
          const field=node('label','首曲并发','list-field'),select=node('select');
          select.setAttribute('aria-label','首曲并发');select.disabled=busy;
          for(const n of listModel.lookupConcurrencyOptions){const option=node('option',n+' 路');option.value=String(n);select.appendChild(option);}
          select.value=String(controller.state.lookupConcurrency);
          select.addEventListener('change',()=>controller.setLookupConcurrency(select.value));field.appendChild(select);content.appendChild(field);
        }
        const generate=button(out.reading?'正在读取…':'生成歌曲清单',()=>{resetMatch();controller.generateMigration();});generate.disabled=busy;content.appendChild(generate);
        if(out.reading||out.ready||out.error||out.releaseTotal||out.blocked||out.failures.length){
          const stats=node('p','已读 '+out.pages+' 页 · '+out.total+' 个条目'
            +(out.albumTotal?' · '+out.albumTotal+' 行专辑':'')
            +(out.releaseTotal||out.albumTotal?' · '+out.releaseTotal+' 张不同发行 · '+out.cachedTotal+' 张已缓存 · '+out.pendingTotal+' 张待查':'')
            +(out.albumTotal?' · 首曲已处理 '+out.resolving+'/'+out.albumTotal:'')
            +(out.elapsed?' · 用时 '+out.elapsed+' 秒':'')
            +(out.ready?' · 可导出歌曲 '+out.count+' 首':''));
          stats.setAttribute('role','status');
          content.appendChild(stats);
        }
        if(out.reading&&out.message)content.appendChild(node('p',out.message));
        if(out.error)content.appendChild(node('div',out.error,'status error'));
        if(out.blocked){
          content.appendChild(node('p','整批暂停，后续专辑尚未读取；不是这些专辑都没有首曲。','status'));
          if(/^https:\/\//i.test(out.blocked.url||''))content.appendChild(link('打开 '+site+' 原专辑页 ↗',out.blocked.url));
          const resume=button('继续读取未完成项',()=>{resetMatch();controller.continueRun();});resume.disabled=busy;content.appendChild(resume);
        }
        if(out.failures.length){
          const failBox=node('details','','migration-excluded');failBox.open=true;
          failBox.appendChild(node('summary','首曲查询失败 '+out.failures.length+' 项 · 成功结果已保留'));
          for(const item of out.failures){
            failBox.appendChild(node('p',item.position+'. '+item.title+' — '+item.artist+'：'+item.message));
            const excludeOne=button('排除第 '+item.position+' 项',()=>{resetMatch();controller.excludeFailure(item.index);});
            excludeOne.disabled=busy;failBox.appendChild(excludeOne);
          }
          content.appendChild(failBox);
          const retry=button('重试首曲失败项',()=>{resetMatch();controller.retryFailed();});retry.disabled=busy;
          const skipAll=button('确认跳过首曲失败项',()=>{resetMatch();controller.excludeAllFailures();});skipAll.disabled=busy;
          content.append(retry,skipAll);
        }
        if(out.ready){
          const text=node('textarea','','list-input migration-text');text.value=out.text;text.readOnly=true;text.setAttribute('aria-label',library?site+' 本页歌曲清单':'RYM list 歌曲清单');content.appendChild(text);
          content.appendChild(button('复制歌曲清单',async()=>{try{await navigator.clipboard.writeText(out.text);toast('已复制歌曲清单');}catch(_){toast('复制失败，请选中文字手动复制');}}));
          content.appendChild(button('下载 TXT',()=>{const url=URL.createObjectURL(new Blob([out.text],{type:'text/plain;charset=utf-8'}));const a=node('a');a.href=url;a.download=site.toLowerCase()+'-qq-songs.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}));
          const b=button(matching?'匹配中…':'批量匹配 QQ 歌曲',match);b.disabled=busy;content.appendChild(b);
        }
        if(progress)content.appendChild(node('p',progress));
        const details=node('details');details.appendChild(node('summary','核对 QQ 匹配结果（'+matched.length+'）'));
        const list=node('ol');for(const m of matched){const li=node('li',m.entry.title+' — '+m.entry.artist+' → '+m.song.name+' — '+m.song.artist);list.appendChild(li);}details.appendChild(list);if(matched.length)content.appendChild(details);
        const omitted=[...out.excluded,...failures.map(f=>({title:f.entry.title,artist:f.entry.artist,reason:f.message}))];
        if(omitted.length){const lines=node('details');lines.appendChild(node('summary','未包含 '+omitted.length+' 项'));for(const f of omitted)lines.appendChild(node('p',f.title+' — '+f.artist+'：'+f.reason));content.appendChild(lines);
          const check=node('input');check.type='checkbox';check.checked=accepted;check.disabled=busy;const label=node('label','我确认省略上述未包含的条目','list-field');label.prepend(check);check.addEventListener('change',()=>{accepted=check.checked;renderList();});content.appendChild(label);}
        if(!busy&&matched.length){const area=node('section'),b=button('选择 QQ 歌单并确认录入',()=>picker({mids:matched.map(m=>m.song.mid)},'batch',area));b.disabled=Boolean(omitted.length&&!accepted);content.append(b,area);}
      }
      listRender=renderList;renderList();
    }
  }
  globalThis.QQPanel = Object.freeze({ open, close });
})();
