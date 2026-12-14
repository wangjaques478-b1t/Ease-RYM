'use strict';
(() => {
  const bc = EaseBandcamp;
  const {route,clean,text} = bc;
  const site = 'bandcamp';
  const artistName = doc => text(doc.querySelector('#band-name-location .title'));
  function detail(doc,url) {
    const heading = doc.querySelector('#name-section .trackTitle');
    if (!heading) return null;
    let page = route(url);
    const canonical = route(doc.querySelector('meta[property="og:url"]')?.content);
    if (page?.kind === 'music') {
      page = canonical;
      if (!page || new URL(page.sourceUrl).origin !== new URL(url).origin) return null;
    }
    if (!['album','song'].includes(page?.type)) return null;
    if (canonical && canonical.sourceUrl !== page.sourceUrl) return null;
    let record;
    for (const tag of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try { record = bc.readRecord(JSON.parse(tag.textContent),page.sourceUrl); } catch { continue; }
      if (record) break;
    }
    const title = record?.album || text(heading);
    const artist = record?.artist || text(doc.querySelector('#name-section h3 > span:last-of-type')) || artistName(doc);
    if (!title || !artist) return null;
    const ctx = {site,type:page.type,title,artist,sourceUrl:page.sourceUrl};
    const tracks = [...doc.querySelectorAll('#track_table tr.track_row_view')].map(row => {
      const number = Number(text(row.querySelector('.track_number')).replace(/\.$/,'') ||
        row.getAttribute('rel')?.match(/tracknum=(\d+)/)?.[1]);
      const indexed = record?.tracks[number-1];
      const metadata = indexed?.number === number ? indexed : record?.tracks.find(t => t.number === number);
      const cell = row.querySelector('.title-col .title') || row.querySelector('.title-col');
      return {cell,number,title:metadata?.title || text(row.querySelector('.track-title')),artist:metadata?.artist || artist};
    });
    return {heading,ctx,tracks,record};
  }
  function listing(doc,url) {
    const page = route(url);
    if (page?.kind === 'music') {
      const grid = doc.querySelector('#music-grid');
      if (!grid) return null;
      return {...page,grid,rows:[...grid.querySelectorAll('li.music-grid-item')]};
    }
    if (!page?.user) return null;
    const grid = doc.querySelector('#collection-grid.active, #wishlist-grid.active');
    if (!grid) return null;
    const kind = grid.id === 'wishlist-grid' ? 'wishlist' : 'collection';
    const rows = [...grid.querySelectorAll('ol.collection-grid:not([data-isprivate="true"]) > .collection-item-container')];
    return {...page,kind,sourceUrl:new URL(url).origin+'/'+page.user+'/'+kind,grid,rows};
  }
  function entry(row,page,index) {
    const music = page.kind === 'music';
    const link = row.querySelector(music ? 'a[href]' : '.collection-title-details a.item-link[href]');
    const data = route(link?.getAttribute('href'),page.sourceUrl);
    const titleNode = link?.querySelector(music ? '.title' : '.collection-item-title')?.cloneNode(true);
    titleNode?.querySelectorAll('.artist,.hidden,.collection-item-gift-given-title').forEach(n => n.remove());
    const title = clean(row.dataset.title) || text(titleNode);
    const artist = music ? text(row.querySelector('.artist')) || artistName(row.ownerDocument)
      : text(row.querySelector('.collection-item-artist')).replace(/^by\s+/i,'');
    // Unsupported album links become explicit retry/exclude rows, never arbitrary fetch targets.
    return {position:index+1,type:data?.type === 'song' ? 'song' : 'album',title,artist,
      url:['album','song'].includes(data?.type) ? data.sourceUrl : ''};
  }
  const model = {
    site:'Bandcamp',currentPageOnly:true,migration:entries => NEListImport.migration(entries),
    canonical(url) {
      const page = route(url);
      if (!['album','list'].includes(page?.type)) throw Error('Bandcamp 清单地址无效');
      return page.sourceUrl;
    },
    name(doc,url) {
      const page = route(url);
      if (page.type === 'album') return text(doc.querySelector('#name-section .trackTitle'));
      if (page.kind === 'music') return artistName(doc)+' · 作品集';
      return page.user + (page.kind === 'wishlist' ? ' · 愿望单' : ' · 收藏');
    },
    help(url) {
      return route(url)?.type === 'album' ? '按专辑曲目表顺序生成整张歌单，保留前奏和重复曲目。'
        : '只读取当前页已加载的作品。每张专辑取首曲（含前奏），单曲保留原信息，按原顺序保留重复项。首曲在本机缓存 30 天。';
    },
    parse(doc,url) {
      const source = model.canonical(url);
      let entries;
      if (route(url).type === 'album') {
        const album = detail(doc,doc.location.href);
        if (album?.ctx.sourceUrl !== source) throw Error('专辑已变化，请重新打开面板。');
        const tracks = album.record?.tracks || album.tracks;
        if (!tracks.length || tracks.some((t,i) => !t.title || !t.artist || t.number !== i+1) ||
            tracks.length < album.tracks.length || (album.record && tracks.length !== album.record.total)) throw Error('专辑曲目表不完整，请核对原页面。');
        entries = tracks.map(t => ({type:'song',position:t.number,title:t.title,artist:t.artist}));
      } else {
        const page = listing(doc,doc.location.href);
        if (page?.sourceUrl !== source) throw Error('当前清单已变化，请重新打开面板。');
        entries = page.rows.map((row,i) => entry(row,page,i));
        const missing = entries.find(e => !e.title || !e.artist);
        if (missing) throw Error('第 '+missing.position+' 项缺少标题或艺人，请检查页面。');
      }
      return {entries,source,next:null};
    }
  };
  function keyOf(entry) {
    const page = route(entry.url);
    return page?.type === 'album' ? page.sourceUrl : null;
  }
  function lookup(active) {
    let stopped = false;
    async function cachedMany(entries) {
      const urls = entries.map(keyOf);
      const keys = [...new Set(urls.filter(Boolean).map(bc.cacheKey))];
      const values = await chrome.storage.local.get(keys);
      return urls.map(url => url && bc.cached(values[bc.cacheKey(url)],url));
    }
    async function resolve(entry) {
      const url = keyOf(entry);
      if (!url) throw Error('请使用 bandcamp.com 下的专辑链接');
      while (active() && !stopped) {
        let result;
        try { result = await chrome.runtime.sendMessage({type:'bandcampFirst',url}); }
        catch { throw Object.assign(Error('Bandcamp 后台连接中断'),{batchPaused:true,url}); }
        if (!result?.wait) return result;
        await new Promise(done => setTimeout(done,result.wait));
      }
      throw Error('清单已关闭');
    }
    return {cachedMany,resolve,keyOf,dispose:()=>{stopped=true;}};
  }
  function mount({buildButton,paint,refresh,dismiss}) {
    const buttons = new Map();
    const observer = new MutationObserver(changes => {
      if (changes.some(c => c.type !== 'attributes' || ['wishlist-grid','collection-grid'].includes(c.target.id))) schedule();
    });
    let current, saved, timer, stopped = false;
    function clear() {
      for (const btn of buttons.values()) btn.remove();
      buttons.clear();
      dismiss();
      current = saved = null;
    }
    function sync() {
      if (stopped) return;
      observer.disconnect();
      try {
        const album = detail(document,location.href);
        const list = !album && listing(document,location.href);
        const key = JSON.stringify(album?.ctx || list?.sourceUrl);
        if (key !== current) { clear(); current = key; }
        const used = new Set();
        function place(id,target,ctx,label='',track=false,before=false) {
          if (!target) return;
          used.add(id);
          let btn = buttons.get(id);
          if (!btn) {
            btn = buildButton(ctx);
            buttons.set(id,btn);
            btn.classList.add('ease-bandcamp');
            if (track) btn.classList.add('ease-bandcamp-track');
            else btn.id = 'rym-netease-'+id+'-slot';
            if (label) {
              btn.classList.add('ease-bandcamp-label');
              btn.append(document.createTextNode(label));
              btn.title = label;
              btn.setAttribute('aria-label',label);
            }
          }
          btn.__ctx = ctx;
          if (track) {
            btn.setAttribute('aria-label','搜索歌曲 '+ctx.title);
            if (btn.parentNode !== target) target.append(btn);
          } else if (before) {
            if (target.previousElementSibling !== btn) target.before(btn);
          } else if (target.nextElementSibling !== btn) target.after(btn);
          return btn;
        }
        if (album) {
          const {ctx,heading,tracks,record} = album;
          const byline = document.querySelector('#name-section h3');
          const main = place(ctx.type,byline || heading,ctx);
          if (ctx.type === 'album') {
            refresh(main);
            if (record?.tracks.length || tracks.length) {
              place('list',main,{site,type:'list',sourceUrl:ctx.sourceUrl},'迁移整张专辑');
              try {
                const result = bc.first(record || {album:ctx.title,tracks},ctx.sourceUrl);
                const signature = JSON.stringify(result);
                if (saved !== signature) {
                  saved = signature;
                  bc.remember(result).then(r => { if (r.cacheWriteFailed) saved = null; });
                }
              } catch { /* Unnumbered previews must not seed the first-track cache. */ }
            }
            tracks.forEach(({cell,title,artist},i) => {
              if (title) place('row-'+i,cell,{site,type:'song',title,artist},'',true);
            });
          }
        } else if (list?.rows.length) {
          const label = {music:'迁移本页作品',collection:'迁移本页收藏',wishlist:'迁移本页愿望单'}[list.kind];
          const btn = place('list',list.grid,{site,type:'list',sourceUrl:list.sourceUrl},label,false,true);
          btn.classList.toggle('ease-bandcamp-fan',Boolean(list.user));
        }
        const name = artistName(document);
        if (name && (album || list?.kind === 'music'))
          place('artist',document.querySelector('#band-name-location .title'),{site,type:'artist',name});
        for (const [id,btn] of buttons) if (!used.has(id)) { btn.remove(); buttons.delete(id); }
        if (buttons.size) paint();
      } finally {
        if (!stopped) observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
      }
    }
    function schedule() {
      if (!stopped && !timer) timer = setTimeout(() => {timer=null;sync();},200);
    }
    function hide() { clearTimeout(timer); timer=null; observer.disconnect(); clear(); }
    function stop() {
      stopped=true; hide();
      chrome.storage.onChanged.removeListener(changed);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',show);
      window.removeEventListener('popstate',schedule);
    }
    function changed(changes,area) {
      if (area === 'local' && changes.easeBandcampEnabled?.newValue === false) stop();
    }
    async function show(event) {
      if (!event.persisted) return;
      try { if ((await chrome.storage.local.get('easeBandcampEnabled')).easeBandcampEnabled) schedule(); else stop(); }
      catch { stop(); }
    }
    chrome.storage.onChanged.addListener(changed);
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',show);
    window.addEventListener('popstate',schedule);
    if (route(location.href)) sync();
  }
  globalThis.EaseBandcampPage = {model,lookup,mount};
})();
