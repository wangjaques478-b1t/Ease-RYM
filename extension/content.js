'use strict';
/**
 * Ease RYM —— 内容脚本
 *
 * 两件事：
 *   1. 专辑页：在媒体链接图标行最前面插入网易云图标，点开能搜专辑 / 播放 / 收藏；
 *   2. 艺人页：插一个图标，点开能关注该艺人。
 *
 * 在各类发行页（Album / EP / Single 等）、/song/ 歌曲页和艺人页生效。
 */
(() => {
  if (window.top !== window.self) return; // 只处理主框架
  if (window.__rymNeteaseLoaded) return;
  window.__rymNeteaseLoaded = true;

  const aoty = globalThis.EaseAOTYPage;
  const bandcamp = globalThis.EaseBandcampPage;
  if (bandcamp && !EaseBandcamp.route(location.href)) return;
  const optionalPage = aoty || bandcamp;
  const siteLibrary = globalThis.EaseAOTYLibrary || bandcamp;
  // ------------------------------------------------------------ 图标
  const ICON_SVG = `
<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
  <circle cx="12" cy="12" r="11" fill="#C20C0C"/>
  <g transform="translate(3,3) scale(0.75)" fill="#fff">
    <rect x="11.1" y="6.6" width="1.6" height="10.6" rx="0.8"/>
    <rect x="19.1" y="5.0" width="1.6" height="10.4" rx="0.8"/>
    <polygon points="11.1,6.6 20.7,5.0 20.7,8.0 11.1,9.6"/>
    <circle cx="8.4" cy="17.2" r="3.6"/>
    <circle cx="16.4" cy="15.6" r="3.6"/>
  </g>
</svg>`;

  let hostEl = null;
  let shadow = null;
  let panelEl = null;
  let panelAnchor = null;
  let backdropEl = null;

  // 安卓安装包按手机布局走：面板贴底显示，锚点位置不再决定面板位置。
  const android = () => Boolean(globalThis.NEPlatform?.isAndroid);
  const mobileLayout = () => android() || window.innerWidth <= 600;

  // ------------------------------------------------------- 与后台通信
  function bridge(pathname, options = {}) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'api', path: pathname, options }, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, offline: true, message: '扩展后台无响应，请重新加载扩展' });
            return;
          }
          resolve(res || { ok: false, message: '无响应' });
        });
      } catch (err) {
        resolve({ ok: false, offline: true, message: String(err.message || err) });
      }
    });
  }

  function getSettings() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'getSettings' }, (res) => {
        resolve(res || { playMode: 'client', bridgeUrl: '' });
      });
    });
  }

  // 设置要提前拿到：点播放时必须同步发协议，不能 await
  let settingsCache = null;
  function primeSettings() {
    getSettings().then((s) => {
      settingsCache = s;
      paintProviderEntries();
      globalThis.NEPlayback?.setAndroidLinkMode?.(s.androidLinkMode);
    }).catch(() => {});
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.musicProvider) {
      settingsCache = Object.assign({}, settingsCache, { musicProvider: changes.musicProvider.newValue });
      closePanel();
      globalThis.QQPanel?.close();
      paintProviderEntries();
    }
    if (area === 'local' && changes.playMode) {
      settingsCache = Object.assign({}, settingsCache, { playMode: changes.playMode.newValue || 'client' });
    }
    if (area === 'local' && changes.androidLinkMode) {
      settingsCache = Object.assign({}, settingsCache, { androidLinkMode: changes.androidLinkMode.newValue || 'scheme' });
      globalThis.NEPlayback?.setAndroidLinkMode?.(changes.androidLinkMode.newValue);
    }
    if (area === 'local' && (changes.ne_collected || changes.mode
        || Object.keys(changes).some((key) => key.startsWith('ne_release_badge_v1:')))) {
      const btn = document.getElementById('rym-netease-album-slot');
      if (btn) refreshEntryBadge(btn, true, false);
    }
  });

  function openTab(url) {
    chrome.runtime.sendMessage({ type: 'openTab', url });
  }

  // --------------------------------------------------------- 文本工具
  function clean(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s"'“”「」]+|[\s"'“”「」]+$/g, '')
      .trim();
  }

  function firstText(selectors, root = document, readText = node => node.textContent) {
    for (const sel of selectors) {
      const nodes = root.querySelectorAll(sel);
      for (const node of nodes) {
        const t = clean(readText(node));
        if (t && t.length < 200) return t;
      }
    }
    return '';
  }

  // 去掉 RYM 标题里的消歧义后缀，例如 "Vinyl Coda I-III (2000)"
  function stripBrackets(text) {
    return clean(text)
      .replace(/\s*[\(\[][^\)\]]{0,60}[\)\]]\s*$/, '')
      .trim();
  }

  // 搜索词：专辑名在前，艺人名在后，中间一个空格。
  // 不能出现 "专辑名 by 艺人名" 这种 RYM 式写法——网易云会把它当成三个词去匹配。
  function buildQuery(info) {
    if (info.site === 'aoty' || info.site === 'bandcamp') return [info.title, info.artist].filter(Boolean).join(' ');
    let title = clean(info.title);
    let artist = clean(info.artist);

    if (!artist) {
      const m = title.match(/^(.+?)\s+by\s+(.+)$/i);
      if (m) {
        title = clean(m[1]);
        artist = clean(m[2]);
      }
    } else {
      const escaped = artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      title = title.replace(new RegExp('\\s+by\\s+' + escaped + '\\s*$', 'i'), '').trim();
    }

    return [title, artist].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  // --------------------------------------------------------- 页面解析
  function albumTitleText(node) {
    // RYM 的 .album_title 同时装有标题、灰色译名、快捷编号和手机端艺人行。
    // 只排除页面明确标作辅助信息的节点，保留主标题自身的英文、标点和内嵌格式。
    if (node.nodeType === 3) return node.textContent;
    if (node.matches?.('.album_shortcut, .album_artist_small, .subtext')) return '';
    const size = node.style?.fontSize || '';
    if (node.tagName === 'SPAN' && node.style?.color
        && /em$/.test(size) && parseFloat(size) < 1) return '';
    return Array.from(node.childNodes || []).map(albumTitleText).join('');
  }

  function pageAlbumInfo() {
    let title = firstText(['h1.page_title', 'h1.album_title', '.album_title', '[itemprop="name"]', 'h1'], document, albumTitleText);
    let artist = firstText([
      '.album_artist a',
      '.artist a',
      '[itemprop="byArtist"] a',
      '#title_bar a[href^="/artist/"]',
      'a[href^="/artist/"]',
    ]);

    if (!title || !artist) {
      const raw = clean(document.title);
      const m = raw.match(/^(.+?)\s+by\s+(.+?)(?:\s*[-–|]\s*.*)?$/i);
      if (m) {
        if (!title) title = clean(m[1]);
        if (!artist) artist = clean(m[2]);
      }
    }

    return { type: 'album', title: stripBrackets(title), artist: stripBrackets(artist), year: pageReleaseYear() };
  }

  function pageReleaseYear() {
    const yearFrom = value => {
      const match = clean(value).match(/\b(1[0-9]{3}|2[0-9]{3})\b/);
      return match ? Number(match[1]) : null;
    };
    // 只读取明确的发行日期字段，不能从正文、评论或页面标题猜年份。
    for (const node of document.querySelectorAll('[itemprop="datePublished"]')) {
      const year = yearFrom(node.getAttribute('content') || node.getAttribute('datetime') || node.textContent);
      if (year) return year;
    }
    for (const row of document.querySelectorAll('.album_info tr')) {
      const cells = row.querySelectorAll('th, td');
      if (cells.length < 2 || !/^(?:Released|Release date|发行日期|發行日期)\s*[:：]?$/i.test(clean(cells[0].textContent))) continue;
      const year = yearFrom(cells[1].textContent);
      if (year) return year;
    }
    return null;
  }

  function pageArtistInfo() {
    const name = firstText(['h1.page_artist', 'h1.artist_name', 'h1']);
    return { type: 'artist', name: stripBrackets(name) };
  }

  function pageSongInfo() {
    // 歌曲标题的 (Live)/(Remix) 等是版本信息，保留它们用于匹配。
    let title = firstText(['h1.song_title', 'h1.song_name', 'h1.song_page_title', '.song_title', '.song_name', 'h1 [itemprop="name"]', 'h1']);
    let artist = firstText(['.song_artist a', '.song_artist', '.song_header a[href^="/artist/"]',
      '[itemprop="byArtist"] a', '#title_bar a[href^="/artist/"]', 'a[href^="/artist/"]']);
    const metadata = document.querySelector('meta[property="og:title"]')?.getAttribute?.('content');
    for (const raw of [metadata, document.title]) {
      const match = clean(raw).match(/^(.+?)\s+by\s+(.+?)(?:\s+\((?:Song|Track|Single)\b|:\s*(?:Reviews|Ratings|Credits)\b|\s*[-–|]\s*(?:Rate Your Music|RYM)\b|$)/i);
      if (match) {
        if (!title) title = clean(match[1]);
        if (!artist) artist = clean(match[2]);
      }
    }
    const parts = location.pathname.split('/').filter(Boolean);
    const fromSlug = value => {
      try { return clean(decodeURIComponent(value || '').replace(/-/g, ' ')); } catch (_) { return ''; }
    };
    if (!title) title = fromSlug(parts[2]);
    if (!artist) artist = fromSlug(parts[1]);
    const by = title.match(/^(.+?)\s+by\s+(.+)$/i);
    if (by && clean(by[2]).toLowerCase() === artist.toLowerCase()) title = clean(by[1]);
    return { type: 'song', title, artist };
  }

  // ------------------------------------------------ 彩蛋：RYM 评分
  const GOLD_MIN = 4.0;   // 到这个分，面板顶部加一条金线
  const LOW_MAX = 2.5;    // 到这个分以下，出一句吐槽

  let ratingCache;

  function parseRating() {
    if (optionalPage) return null;
    if (ratingCache !== undefined) return ratingCache;
    ratingCache = null;
    const body = document.body;
    if (!body) return ratingCache;
    const text = body.innerText || body.textContent || '';
    // "3.68 / 5.0 from 418 ratings"
    let m = text.match(/(\d\.\d{1,2})\s*\/\s*5\.0\s*from\s*([\d,]+)\s+ratings?/i);
    if (!m) m = text.match(/(\d\.\d{1,2})\s+from\s+([\d,]+)\s+ratings?/i);
    if (m) {
      ratingCache = {
        score: parseFloat(m[1]),
        count: parseInt(m[2].replace(/,/g, ''), 10),
      };
    }
    return ratingCache;
  }

  // 低分吐槽：措辞克制一点，别像在骂人
  const LOW_QUIPS = [
    'RYM 给了低分。RYM 也对很多东西不耐烦。',
    '分数不漂亮。不过低分区里常有些只有你知道的好东西。',
    '这张分不高，你还是点开了——多半有理由。',
    '低分专辑，往往是某个人的私藏。',
  ];

  function pickQuip(title) {
    const seed = Array.from(String(title || ''))
      .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    return LOW_QUIPS[seed % LOW_QUIPS.length];
  }

  function findSubmitMediaLinks() {
    const out = [];
    const nodes = document.querySelectorAll('div, span, a, p, td, button');
    for (const el of nodes) {
      // 必须是最里层那一个节点：外层容器（图标 + 这行字）的 textContent
      // 也会等于 "Submit media links"，会把上一个兄弟（封面）当成图标行
      if (el.children.length > 0) continue;
      if (/^submit media links$/i.test(clean(el.textContent))) out.push(el);
    }
    return out;
  }

  function buildButton(ctx) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rym-netease-btn';
    btn.title = ctx.type === 'artist' ? 'Ease RYM：关注这个艺人'
      : ctx.type === 'song' ? 'Ease RYM：搜索单曲 / 播放 / 加入歌单' : 'Ease RYM：播放 / 收藏';
    btn.setAttribute('aria-label', 'Ease RYM');
    btn.__ctx = ctx;

    const img = document.createElement('img');
    img.className = 'rym-netease-icon';
    img.alt = '';
    img.src = chrome.runtime.getURL('icons/netease256.png');
    img.addEventListener('error', () => {
      const fallback = document.createElement('span');
      fallback.className = 'rym-netease-icon';
      fallback.innerHTML = ICON_SVG;
      img.replaceWith(fallback);
    });
    btn.appendChild(img);

    if (ctx.type === 'album') {
      const badge = document.createElement('span');
      badge.className = 'rym-netease-collection-badge';
      badge.textContent = '✓';
      badge.setAttribute('aria-hidden', 'true');
      btn.appendChild(badge);
    }

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePanel(btn);
    });
    return btn;
  }

  function setEntryBadge(btn, saved) {
    const before = btn.classList.contains('rym-netease-btn--collected');
    if (saved) btn.classList.add('rym-netease-btn--collected');
    else btn.classList.remove('rym-netease-btn--collected');
    const label = saved ? 'Ease RYM：已收藏此专辑 · 播放 / 收藏' : 'Ease RYM：播放 / 收藏';
    if (before !== Boolean(saved) || btn.title !== label) {
      btn.title = label;
      btn.setAttribute('aria-label', label);
    }
  }

  function refreshEntryBadge(btn, force = false, resolve = true) {
    if (settingsCache?.musicProvider === 'qq') { if (!optionalPage) paintProviderEntries(); return; }
    const pathname = location.pathname;
    if (!force && btn.__badgePath === pathname) return;
    btn.__badgePath = pathname;
    const token = (btn.__badgeToken || 0) + 1;
    btn.__badgeToken = token;
    try {
      chrome.runtime.sendMessage({ type: 'getReleaseBadge', pathname,
        ctx: btn.__ctx, query: buildQuery(btn.__ctx), resolve }, (res) => {
        if (chrome.runtime.lastError || btn.__badgeToken !== token || location.pathname !== pathname || settingsCache?.musicProvider === 'qq') return;
        if (res?.ok) setEntryBadge(btn, res.collected === true);
      });
    } catch (_) { /* 扩展被重新加载时，保留入口供页面刷新后恢复。 */ }
  }

  function rememberReleaseCollection(pathname, album, saved, mode) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'rememberReleaseCollection', pathname, ctx: bandcamp ? ui.ctx : undefined, id: album.id,
          collected: saved, mode }, (res) => {
          const error = chrome.runtime.lastError;
          const entry = document.getElementById('rym-netease-album-slot');
          if (!error && res?.ok && entry && pathname === location.pathname) refreshEntryBadge(entry, true, false);
          resolve(res);
        });
      } catch (_) { resolve(null); }
    });
  }

  // 和旁边那排图标保持一样大：量一下兄弟节点里最像图标的那个
  function matchSiblingSize(btn) {
    const parent = btn.parentElement;
    if (!parent) return;
    let best = 0;
    for (const child of Array.from(parent.children)) {
      if (child === btn) continue;
      const rect = child.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) continue;
      const ratio = rect.width / rect.height;
      if (ratio > 1.4 || ratio < 0.7) continue;
      const size = Math.max(rect.width, rect.height);
      if (size > best && size <= 64) best = size;
    }
    if (best >= 16) btn.style.setProperty('--rym-netease-size', Math.round(best) + 'px');
  }

  // 优先用媒体栏结构；找不到结构时，可由任意音乐平台图标识别图标行。
  // 不把 Bandcamp 或任何一个平台是否存在作为注入前提。
  function iconRowsOnReleasePage() {
    const platforms = ['bandcamp', 'spotify', 'apple', 'itunes', 'soundcloud',
      'deezer', 'qobuz', 'tidal', 'boomplay', 'youtube', 'amazon', 'audiomack'];
    const selector = platforms.flatMap((name) => [
      `a[href*="${name}" i]`, `a[title*="${name}" i]`, `a[aria-label*="${name}" i]`,
      `img[src*="${name}" i]`, `img[alt*="${name}" i]`,
    ]).join(',');
    const rows = new Set();
    for (const node of document.querySelectorAll(selector)) {
      const link = node.closest('a');
      // 普通正文链接不是媒体图标；带图片/SVG或实际图标尺寸的链接才使用。
      if (link && !link.querySelector('img, svg') && node.tagName !== 'IMG') {
        const rect = link.getBoundingClientRect();
        if (rect.width < 16 || rect.height < 16 || rect.width > 80 || rect.height > 80) continue;
      }
      let row = (link || node).parentElement;
      if (row && row.tagName === 'LI') row = row.parentElement;
      if (row && !row.matches('body, html, main, article, header, footer, nav')) rows.add(row);
    }
    return Array.from(rows);
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    // visibility:hidden / opacity:0 的媒体栏仍可能有尺寸，不能把入口留在其中。
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    // 没有布局引擎的环境（比如测试）量不出尺寸，直接算可见
    if (!document.documentElement.clientWidth) return true;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function placeButton(btn) {
    // 可以重复调用：异步加载出真正的媒体栏后，把兜底入口移回图标行。
    const previousFallback = btn.parentElement && btn.parentElement.classList.contains('rym-netease-entry-row')
      ? btn.parentElement : null;
    btn.remove();
    if (previousFallback && !previousFallback.children.length) previousFallback.remove();
    btn.classList.remove('rym-netease-btn--floating');
    btn.style.removeProperty('--rym-netease-size');

    function tryRow(row, used) {
      if (!row || row.matches('a, button, img, svg')) return null;
      row.insertBefore(btn, row.firstChild);
      if (isVisible(btn)) return used;
      btn.remove();
      return null;
    }

    for (const sel of ['.media_links_btn_list', '.ui_media_link_btn_list', '.media_links', '#media_links']) {
      for (const row of document.querySelectorAll(sel)) {
        const used = tryRow(row, 'media-links');
        if (used) return used;
      }
    }
    for (const row of iconRowsOnReleasePage()) {
      const used = tryRow(row, 'icon-row');
      if (used) return used;
    }
    for (const submit of findSubmitMediaLinks()) {
      if (!isVisible(submit)) continue;
      // 没有媒体图标时创建独立入口行；不猜测前一个兄弟，避免插进封面。
      const anchor = submit.closest('a, button') || submit;
      const row = document.createElement('div');
      row.className = 'rym-netease-entry-row';
      anchor.before(row);
      const used = tryRow(row, 'submit-row');
      if (used) return used;
      row.remove();
    }

    // 没有任何平台链接时，RYM 可能连媒体栏和提交链接都不渲染。
    // 入口直接依附发行标题，仍可打开网易云搜索，不依赖其他平台收录。
    for (const title of document.querySelectorAll('h1.page_title, h1.album_title, h1')) {
      if (!isVisible(title)) continue;
      const row = document.createElement('div');
      row.className = 'rym-netease-entry-row rym-netease-entry-row--title';
      title.after(row);
      const used = tryRow(row, 'title-row');
      if (used) return used;
      row.remove();
    }

    btn.classList.add('rym-netease-btn--floating');
    document.body.appendChild(btn);
    console.info('[Ease RYM] 没找到媒体图标行，已退到右下角悬浮', location.href);
    return 'floating';
  }

  function injectAlbumButton() {
    // EP、Single、Compilation 等也是发行详情页，不能只匹配 /release/album/。
    if (!/^\/release\/[^/]+\/[^/]+\/[^/]+(?:\/|$)/.test(location.pathname)) return 0;
    const existing = document.getElementById('rym-netease-album-slot');
    const ctx = pageAlbumInfo();
    if (!ctx.title) return 0;
    const btn = existing || buildButton(ctx);
    btn.__ctx = ctx;
    btn.id = 'rym-netease-album-slot';
    placeButton(btn);
    matchSiblingSize(btn);
    refreshEntryBadge(btn);
    setTimeout(() => { if (document.contains(btn)) matchSiblingSize(btn); }, 500);
    return 1;
  }

  function injectSongButton() {
    if (!/^\/song\/[^/]+\/[^/]+(?:\/|$)/.test(location.pathname)) return 0;
    const ctx = pageSongInfo();
    if (!ctx.title) return 0;
    const btn = document.getElementById('rym-netease-song-slot') || buildButton(ctx);
    btn.id = 'rym-netease-song-slot';
    btn.__ctx = ctx;
    placeButton(btn);
    matchSiblingSize(btn);
    setTimeout(() => { if (document.contains(btn)) matchSiblingSize(btn); }, 500);
    return 1;
  }

  function injectListButton() {
    if (!/^\/list\/[^/]+\/[^/]+(?:\/|$)/.test(location.pathname)) return 0;
    if (document.getElementById('rym-netease-list-slot')) return 1;
    const title = document.querySelector('h1');
    if (!title || !isVisible(title)) return 0;
    const btn = buildButton({ type: 'list', title: clean(title.textContent) });
    btn.id = 'rym-netease-list-slot';
    btn.title = 'Ease RYM：导入此 list 到网易云歌单';
    btn.setAttribute('aria-label', btn.title);
    const row = document.createElement('div');
    row.className = 'rym-netease-entry-row rym-netease-entry-row--title';
    title.after(row); row.appendChild(btn);
    return 1;
  }

  function findSmallText(re) {
    const nodes = document.querySelectorAll('div, span, a, p, li');
    for (const el of nodes) {
      if (el.children.length > 2) continue;
      if (re.test(clean(el.textContent))) return el;
    }
    return null;
  }

  function injectArtistButton() {
    if (!/^\/artist\//.test(location.pathname)) return 0;
    const host = document.querySelector('#rym-netease-artist-slot');
    if (host && document.contains(host)) return 0;

    const btn = buildButton(pageArtistInfo());
    const followers = findSmallText(/^[\d,.]+\s+followers?$/i);
    let placed = false;
    if (followers && followers.parentElement) {
      const row = followers.parentElement;
      row.insertBefore(btn, row.firstChild); // 放在 "Following" 按钮旁边
      placed = true;
    } else {
      const h1 = document.querySelector('h1');
      if (h1 && h1.parentElement) {
        h1.insertAdjacentElement('afterend', btn);
        placed = true;
      }
    }
    if (!placed) {
      btn.classList.add('rym-netease-btn--floating');
      document.body.appendChild(btn);
    }
    btn.id = 'rym-netease-artist-slot';
    setTimeout(() => { if (document.contains(btn)) matchSiblingSize(btn); }, 500);
    return placed ? 1 : 0;
  }

  function injectAll() {
    if(globalThis.NECollectionPrint?.scope(location.href)&&!document.getElementById('rym-netease-print-slot')){
      const heading=document.querySelector('h3');
      if(heading){
        const btn=buildButton({type:'rating-print',title:'打印评分清单'});btn.id='rym-netease-print-slot';
        btn.title='整批处理评分清单';btn.setAttribute('aria-label','整批处理评分清单');
        btn.style.cssText='display:inline-flex;width:auto;height:34px;padding:4px 12px;gap:8px;font:14px sans-serif;';
        btn.appendChild(document.createTextNode('整批处理评分清单'));heading.after(btn);
      }
    }
    injectAlbumButton();
    injectSongButton();
    injectListButton();
    injectArtistButton();
    paintProviderEntries();
  }

  function paintProviderEntries() {
    const qq = settingsCache?.musicProvider === 'qq';
    for (const btn of document.querySelectorAll('.rym-netease-btn')) {
      if(btn.id==='rym-netease-print-slot')continue;
      const img = btn.querySelector('img.rym-netease-icon');
      const src = chrome.runtime.getURL(qq ? 'icons/qq.svg' : 'icons/netease256.png');
      if (img && img.src !== src) img.src = src;
      if (btn.classList.contains('ease-bandcamp-label') || btn.classList.contains('ease-bandcamp-track') || btn.classList.contains('ease-aoty-label') || btn.classList.contains('ease-aoty-track')) continue;
      const badge = btn.querySelector('.rym-netease-collection-badge');
      if (badge) badge.hidden = qq;
      if (qq) {
        btn.classList.remove('rym-netease-btn--collected');
        btn.title = 'Ease RYM：QQ 音乐搜索 / 查看曲目';
        btn.setAttribute('aria-label', btn.title);
        btn.setAttribute('data-qq-provider', 'true');
      } else if (btn.getAttribute('data-qq-provider')) {
        btn.removeAttribute('data-qq-provider');
        btn.title = 'Ease RYM：网易云音乐';
        btn.setAttribute('aria-label', btn.title);
        btn.__badgePath = null;
        if (badge) refreshEntryBadge(btn, true, false);
      }
    }
  }

  const PANEL_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .panel {
      --ease-accent: #C20C0C; --ease-accent-hover: #a80a0a; --ease-accent-rgb: 194,12,12;
      --ease-accent-border: #edc6c6; --ease-accent-soft: #fff7f7; --ease-selection-border: #d65b5b;
      width: 372px; max-height: 74vh; display: flex; flex-direction: column;
      background: #fff; color: #1b1b1f; border-radius: 14px;
      border: 1px solid #e6e6ea; box-shadow: 0 12px 40px rgba(0,0,0,.18);
      font-family: -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 13px; overflow: hidden; position: relative;
    }
    .head {
      display: flex; align-items: center; gap: 8px;
      padding: 12px 14px; border-bottom: 1px solid #f0f0f3; background: #fafafa;
    }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #c9c9d1; flex: none; }
    .dot.on { background: #18a058; }
    .head-title { font-weight: 600; font-size: 13px; }
    .who { color: #8a8a94; font-size: 11.5px; margin-left: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .grow { flex: 1 1 auto; min-width: 0; }
    .iconbtn {
      border: 0; background: transparent; color: #8a8a94; cursor: pointer;
      font-size: 16px; line-height: 1; padding: 4px 6px; border-radius: 6px;
    }
    .iconbtn:hover { background: #ededf0; color: #1b1b1f; }

    .searchbar { display: flex; gap: 6px; padding: 10px 14px 8px; }
    .searchbar input {
      flex: 1 1 auto; min-width: 0; border: 1px solid #dcdce2; border-radius: 8px;
      padding: 7px 10px; font-size: 12.5px; outline: none; background: #fff; color: #1b1b1f;
      font-family: inherit;
    }
    .searchbar input:focus { border-color: var(--ease-accent); box-shadow: 0 0 0 3px rgba(var(--ease-accent-rgb),.08); }
    .searchbar button {
      border: 1px solid #dcdce2; background: #fff; border-radius: 8px; padding: 0 12px;
      cursor: pointer; font-size: 12.5px; color: #333;
    }
    .searchbar button:hover { border-color: #bbb; }
    .searchbar button.primary { background: var(--ease-accent); border-color: var(--ease-accent); color: #fff; }
    .searchbar button.primary:hover { background: var(--ease-accent-hover); }

    .tabs { display: flex; gap: 4px; padding: 0 14px 8px; }
    .tab {
      border: 0; background: transparent; color: #8a8a94; font-size: 12px;
      padding: 3px 8px; border-radius: 6px; cursor: pointer;
    }
    .tab.active { background: #f1f1f4; color: #1b1b1f; font-weight: 600; }

    .body { overflow-y: auto; padding: 0 8px 8px; }
    .row { display: flex; gap: 9px; padding: 9px 6px; border-radius: 10px; align-items: flex-start; }
    .row:hover { background: #f7f7f9; }
    .cover {
      width: 44px; height: 44px; border-radius: 7px; object-fit: cover; flex: none;
      background: #f0f0f3; border: 1px solid #ececf0;
    }
    .cover.round { border-radius: 50%; }
    .meta { flex: 1 1 auto; min-width: 0; }
    .name {
      font-size: 13px; font-weight: 600; line-height: 1.35;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .sub { color: #8a8a94; font-size: 11.5px; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .stats-retry { border: 0; padding: 0 0 0 6px; background: none; color: var(--ease-accent); font: inherit; cursor: pointer; }
    .actions { display: flex; gap: 6px; margin-top: 7px; flex-wrap: wrap; }
    .chip {
      border: 1px solid #e2e2e8; background: #fff; color: #333; border-radius: 999px;
      padding: 3px 10px; font-size: 11.5px; cursor: pointer; display: inline-flex;
      align-items: center; gap: 4px; line-height: 1.5;
    }
    .chip:hover { border-color: #c9c9d1; background: #fafafa; }
    .chip.play { background: var(--ease-accent); border-color: var(--ease-accent); color: #fff; }
    .chip.play:hover { background: var(--ease-accent-hover); }
    .chip.done { color: #18a058; border-color: #cfe9db; background: #f4fbf7; }
    .chip[disabled] { opacity: .5; cursor: default; }

    .tracks { margin: 2px 0 8px 53px; border-left: 2px solid #f0f0f3; padding-left: 9px; }
    .track {
      display: flex; align-items: center; gap: 7px; padding: 4px 2px;
      font-size: 12px; color: #444; cursor: pointer; border-radius: 6px;
    }
    .track:hover { background: #f7f7f9; color: #000; }
    .track .no { color: #b0b0b8; width: 16px; text-align: right; flex: none; font-variant-numeric: tabular-nums; }
    .track .tname { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .track.unavailable { opacity: .45; cursor: not-allowed; }

    .chip.comments-toggle { padding-left: 8px; padding-right: 8px; }
    .chip.comments-toggle[aria-expanded="true"] { color: var(--ease-accent); border-color: var(--ease-accent-border); background: var(--ease-accent-soft); }
    .comments { margin: 2px 12px 12px; border-top: 1px solid #ededf0; padding-top: 10px; }
    .comments-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .comments-title { font-size: 12px; font-weight: 600; }
    .comments h4 { margin: 14px 0 3px; color: #8a8a94; font-size: 11.5px; font-weight: 500; }
    .comment { padding: 10px 0; border-bottom: 1px solid #f0f0f3; }
    .comment-author { font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
    .comment-content { margin: 5px 0; font-size: 12px; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
    .comment-info { color: #8a8a94; font-size: 10.5px; }
    .comment-reply { margin: 6px 0; padding: 6px 8px; background: #f5f5f7; border-radius: 6px; color: #73737f; font-size: 11.5px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
    .comments .status, .comments .empty { padding: 12px 0; }
    .comments-more { margin-top: 10px; }

    .playlist-picker { padding: 8px 6px; }
    .playlist-top { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
    .playlist-title { font-weight: 600; font-size: 13px; }
    .playlist-target { margin-bottom: 6px; font-size: 12px; line-height: 1.65; overflow-wrap: anywhere; }
    .playlist-help { font-size: 11.5px; color: #8a8a94; line-height: 1.6; margin-bottom: 10px; }
    .playlist-option { display: flex; gap: 9px; align-items: center; padding: 10px 7px; border: 1px solid #ececf0; border-radius: 8px; margin: 6px 0; cursor: pointer; }
    .playlist-option:has(input:checked) { border-color: var(--ease-selection-border); background: var(--ease-accent-soft); }
    .playlist-option input { accent-color: var(--ease-accent); flex: none; }
    .playlist-option .playlist-name { overflow-wrap: anywhere; line-height: 1.5; }
    .playlist-confirm { margin-top: 12px; width: 100%; justify-content: center; border-radius: 8px; padding: 7px 10px; }
    .playlist-result { margin-top: 10px; color: #16854d; font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
    .rating-playlists select { font: inherit; color: inherit; background: #fff; border: 1px solid #dcdce2; border-radius: 6px; padding: 5px 8px; margin: 8px 0; }
    .rating-playlists > .chip { margin-bottom: 10px; }
    .rating-playlists > label.playlist-help { display: block; margin-top: 8px; }
    .rating-playlists input[type=checkbox] { accent-color: var(--ease-accent); }
    .rating-playlists .rating-field { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; margin: 9px 0 5px; }
    .rating-playlists .rating-field-label { font-size: 12px; color: #333; }
    .rating-playlists .rating-stars { display: inline-flex; align-items: center; gap: 4px; }
    .rating-playlists .rating-star {
      position: relative; display: inline-flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; flex: none; font-size: 26px; line-height: 1;
      font-family: 'Segoe UI Symbol', 'Apple Symbols', 'Noto Sans Symbols 2', serif;
      transition: transform .16s ease;
    }
    .rating-playlists .rating-star:hover { transform: translateY(-1px) scale(1.06); }
    .rating-playlists .rating-glyph {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      pointer-events: none; font-size: 26px; line-height: 1;
    }
    .rating-playlists .rating-glyph.base { color: #fff; -webkit-text-stroke: 1.15px #1b1b1f; }
    .rating-playlists .rating-glyph.fill { color: #fff; transition: color .18s ease; }
    .rating-playlists .rating-glyph.fill.on { color: #1b1b1f; transition-delay: calc(var(--i, 0) * 26ms); }
    .rating-playlists .rating-glyph.fill.l { clip-path: inset(0 50% 0 0); }
    .rating-playlists .rating-glyph.fill.r { clip-path: inset(0 0 0 50%); }
    .rating-playlists .rating-glyph.edge { color: transparent; -webkit-text-stroke: 1.15px #1b1b1f; }
    .rating-playlists .rating-half {
      position: absolute; top: 0; bottom: 0; width: 50%; height: auto; min-width: 0; min-height: 0;
      margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent;
      cursor: pointer; z-index: 1;
    }
    .rating-playlists .rating-half.l { left: 0; }
    .rating-playlists .rating-half.r { right: 0; }
    .rating-playlists .rating-half:hover { background: transparent; }
    .rating-playlists .rating-half:disabled { cursor: default; }
    .rating-playlists .rating-half:focus-visible { outline: 2px solid var(--ease-accent); outline-offset: 1px; border-radius: 3px; }
    .rating-playlists .rating-value { font-size: 11.5px; color: #55555e; min-width: 46px; }
    .rating-sync { display: flex; flex-direction: column; gap: 8px; padding: 2px 2px 10px; }
    .rating-sync .sync-list {
      display: flex; flex-direction: column; gap: 3px; max-height: 42vh; overflow-y: auto;
      border: 1px solid #ececf0; border-radius: 8px; padding: 5px 8px;
    }
    .rating-sync .sync-row { display: flex; align-items: center; gap: 8px; font-size: 12px; line-height: 1.6; }
    .rating-sync .sync-row input { margin: 0; accent-color: var(--ease-accent); }
    .rating-sync .sync-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rating-sync .sync-score { flex: none; color: var(--ease-accent); font-size: 11.5px; font-variant-numeric: tabular-nums; }
    .rating-sync .sync-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 2px; }
    .rating-sync .sync-ok { color: #16854d; font-size: 11.5px; line-height: 1.6; overflow-wrap: anywhere; }
    .rating-sync .sync-bad { color: #b42318; font-size: 11.5px; line-height: 1.6; overflow-wrap: anywhere; }
    .rating-bindings { margin: 8px 0 14px; font-size: 12px; line-height: 1.7; }
    .rating-bindings summary { cursor: pointer; color: var(--ease-accent); }
    .rating-bindings select { display: block; max-width: 100%; width: 100%; box-sizing: border-box; }
    .list-import { padding: 10px 6px; }
    .list-migration { padding: 12px; margin: 8px 0 18px; border: 1px solid #e5e5eb; border-radius: 10px; background: #fafafd; }
    .list-migration > a { display: block; margin: 8px 0; line-height: 1.6; overflow-wrap: anywhere; }
    .list-migration > .chip + .chip { margin-left: 6px; }
    .migration-text { box-sizing: border-box; resize: vertical; min-height: 140px; line-height: 1.6; white-space: pre; }
    .migration-excluded { margin: 10px 0; font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
    .migration-excluded summary { cursor: pointer; }
    .list-field { display: block; font-size: 12px; margin: 8px 0; line-height: 1.7; }
    .list-input { display: block; width: 100%; min-width: 0; margin: 5px 0; border: 1px solid #dcdce2; border-radius: 6px; padding: 6px 7px; font: inherit; font-size: 12px; background: #fff; color: #333; }
    .list-input:disabled { background: #f7f7f9; }
    .list-import a { color: var(--ease-accent); font-size: 12px; }

    .empty, .status { padding: 16px 14px; color: #8a8a94; font-size: 12px; line-height: 1.7; }
    .status.error { color: var(--ease-accent); }

    .rating-strip {
      height: 3px; flex: none;
      background: linear-gradient(90deg, #c9a227, #f3dd8a 45%, #c9a227);
    }
    .rating-strip.high { height: 4px; box-shadow: 0 0 10px rgba(201, 162, 39, .55); }
    .rating-note {
      padding: 2px 14px 0; color: #8a8a94; font-size: 11.5px;
      font-style: italic; line-height: 1.6;
    }
    .foot {
      border-top: 1px solid #f0f0f3; padding: 8px 14px; color: #a0a0a8; font-size: 11px;
      display: flex; justify-content: space-between; gap: 8px; background: #fcfcfd;
    }
    .foot a { color: #8a8a94; text-decoration: none; }
    .foot a:hover { color: var(--ease-accent); }
    .toast {
      position: absolute; left: 50%; bottom: 46px; transform: translateX(-50%);
      background: rgba(27,27,31,.92); color: #fff; font-size: 12px; padding: 7px 12px;
      border-radius: 8px; pointer-events: none; opacity: 0; transition: opacity .18s;
      max-width: 320px; text-align: center; line-height: 1.5;
    }
    .toast.show { opacity: 1; }
  `;

  // 手机布局补充：面板贴底、遮罩、44px 触控目标、安全区留白。
  const MOBILE_PANEL_CSS = `
    .backdrop { position: fixed; inset: 0; background: rgba(16, 18, 22, .36); touch-action: none; }
    .panel.mobile { border-radius: 20px; font-size: 14px; }
    .panel.mobile .body { flex: 1 1 auto; min-height: 0; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
    .panel.mobile .head, .panel.mobile .searchbar, .panel.mobile .tabs, .panel.mobile .foot { flex-shrink: 0; }
    .panel.mobile .head { padding: 8px 10px 8px 16px; }
    .panel.mobile .head-title { flex-shrink: 0; }
    .panel.mobile .who { min-width: 0; }
    .panel.mobile .iconbtn { min-width: 44px; min-height: 44px; flex-shrink: 0; }
    .panel.mobile .searchbar { padding: 10px 12px; }
    .panel.mobile input { min-height: 44px; font-size: 16px; }
    .panel.mobile .searchbar button, .panel.mobile .tab { min-height: 44px; }
    .panel.mobile .chip { min-height: 44px; padding: 8px 12px; font-size: 13px; }
    .panel.mobile .name { font-size: 14px; white-space: normal; overflow-wrap: anywhere; }
    .panel.mobile .sub { font-size: 12px; }
    .panel.mobile .stats-retry { min-height: 44px; }
    .panel.mobile .foot { flex-wrap: wrap; gap: 4px 8px; padding-bottom: max(8px, env(safe-area-inset-bottom)); }
    .panel.mobile .foot > span { flex-basis: 100%; }
    .panel.mobile .foot a, .panel.mobile .foot button { min-height: 44px; display: inline-flex; align-items: center; }
    .account-link { border: 0; background: transparent; color: var(--ease-accent); cursor: pointer; font: inherit; padding: 4px 0; }
    .panel.mobile .track { min-height: 44px; }
    .panel.mobile.compact { overflow-y: auto; overscroll-behavior: contain; }
    .panel.mobile.compact .body { flex: 0 0 auto; overflow: visible; }
    .panel.mobile .toast { max-width: calc(100% - 24px); white-space: normal; line-height: 1.6; }
    button, a { touch-action: manipulation; }
    button:focus-visible, a:focus-visible { outline: 2px solid var(--ease-accent); outline-offset: 2px; }
  `;

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
        else node.setAttribute(k, v);
      }
    }
    (Array.isArray(children) ? children : children ? [children] : []).forEach((c) => {
      if (c === null || c === undefined) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  const ui = {
    mode: 'album',      // album | song | artist
    ctx: null,
    query: '',
    tab: 'album',       // 仅专辑模式：album | song
    albums: [],
    songs: [],
    artists: [],
    login: { loggedIn: false, profile: null },
    offline: false,
    expanded: null,
    commentExpanded: null,
    commentCounts: {},
    comments: {},
    playlistPicker: null,
    ratingPicker: null,
    syncView: null,
    listImport: null,
    tracks: {},
    albumStats: {},
    collected: {},
    followed: {},
    rating: null,
    loading: false,
    searchError: '',
  };
  let playlistWriteBusy = false;
  let searchEpoch = 0;

  function ensureHost() {
    if (hostEl && document.contains(hostEl)) return;
    hostEl = document.createElement('div');
    hostEl.id = 'rym-netease-host';
    hostEl.style.cssText = 'position:fixed;z-index:2147483000;top:0;left:0;width:0;height:0;';
    document.body.appendChild(hostEl);
    shadow = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = PANEL_CSS + MOBILE_PANEL_CSS;
    shadow.appendChild(style);
  }

  function toast(message) {
    if (!panelEl || !panelEl.isConnected) return;
    let t = panelEl.querySelector('.toast');
    if (!t) {
      t = el('div', { class: 'toast' });
      panelEl.appendChild(t);
    }
    t.textContent = message;
    t.classList.add('show');
    clearTimeout(t.__timer);
    t.__timer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function positionPanel(anchor) {
    positionPanelElement(panelEl, anchor, backdropEl);
  }

  // QQ 与网易云使用相同的锚点位置、手机贴底和可视窗口适配。
  function positionPanelElement(panelEl, anchor, backdropEl) {
    if (!panelEl) return;
    const mobile = mobileLayout();
    panelEl.className = 'panel' + (mobile ? ' mobile' : '');
    if (mobile) {
      const viewport = window.visualViewport;
      const width = viewport?.width || window.innerWidth, height = viewport?.height || window.innerHeight;
      if (height < 460) panelEl.className += ' compact';
      const pw = Math.max(1, Math.min(480, width - 24));
      const ph = Math.max(1, Math.min(height * .84, height - 24));
      panelEl.style.width = pw + 'px'; panelEl.style.height = ph + 'px'; panelEl.style.maxHeight = ph + 'px';
      panelEl.style.left = ((viewport?.offsetLeft || 0) + (width - pw) / 2) + 'px';
      panelEl.style.top = ((viewport?.offsetTop || 0) + height - ph - 12) + 'px';
      if (backdropEl) backdropEl.hidden = false;
      return;
    }
    panelEl.style.width = ''; panelEl.style.height = ''; panelEl.style.maxHeight = '';
    if (backdropEl) backdropEl.hidden = true;
    const rect = anchor.getBoundingClientRect();
    const pw = 372;
    const ph = Math.min(window.innerHeight * 0.74, 620);
    let left = rect.right + 10;
    if (left + pw > window.innerWidth - 12) left = Math.max(12, rect.left - pw - 10);
    let top = rect.top;
    if (top + ph > window.innerHeight - 12) top = Math.max(12, window.innerHeight - ph - 12);
    panelEl.style.left = left + 'px';
    panelEl.style.top = top + 'px';
  }

  function togglePanel(anchor) {
    if (panelEl && panelEl.isConnected && panelAnchor === anchor) {
      closePanel();
      return;
    }
    closePanel();
    openPanel(anchor);
  }

  function closePanel() {
    searchEpoch++;
    ui.listImport?.destroy();
    ui.listImport = null;
    ui.playlistPicker = null;
    ui.ratingPicker = null;
    ui.syncView?.dispose?.();
    ui.syncView = null;
    if (panelEl && panelEl.isConnected) {
      if (typeof panelEl.__cleanup === 'function') panelEl.__cleanup();
      panelEl.remove();
    }
    panelEl = null;
    if (backdropEl) backdropEl.remove();
    backdropEl = null;
    panelAnchor = null;
  }

  async function openPanel(anchor) {
    const opening = searchEpoch;
    const selectedSettings = await getSettings();
    if (optionalPage && (opening !== searchEpoch || !anchor.isConnected)) return;
    settingsCache = selectedSettings;
    if (selectedSettings.musicProvider === 'qq' && globalThis.QQPanel && anchor.__ctx?.type!=='rating-print') {
      const ctx = anchor.__ctx || pageAlbumInfo();
      const rating = ctx.type === 'album' ? parseRating() : null;
      globalThis.QQPanel.open(ctx, {
        anchor, styles: PANEL_CSS + MOBILE_PANEL_CSS,
        position: (panel, backdrop) => positionPanelElement(panel, anchor, backdrop),
        rating, ratingNote: rating?.score <= LOW_MAX ? pickQuip(ctx.title) : '',
      });
      return;
    }
    ensureHost();
    primeSettings();
    const ctx = anchor.__ctx || pageAlbumInfo();
    ui.mode = ['artist', 'song', 'list','rating-print'].includes(ctx.type) ? ctx.type : 'album';
    ui.ctx = ctx;
    ui.rating = ui.mode === 'album' ? parseRating() : null;
    ui.expanded = null;
    ui.commentExpanded = null;
    ui.query = ui.mode === 'artist'
      ? clean(ctx.name) || clean(pageArtistInfo().name)
      : buildQuery(ctx);
    ui.tab = ui.mode === 'song' ? 'song' : 'album';

    backdropEl = el('div', { class: 'backdrop', 'aria-hidden': 'true', onclick: closePanel });
    backdropEl.hidden = !mobileLayout();
    shadow.appendChild(backdropEl);
    panelEl = el('div', { class: 'panel' });
    panelEl.style.position = 'absolute';
    shadow.appendChild(panelEl);
    panelAnchor = anchor;
    positionPanel(anchor);

    const onScroll = () => positionPanel(anchor);
    const onKey = (e) => { if (e.key === 'Escape') closePanel(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('keydown', onKey);
    // 手机地址栏收起/键盘弹出都会改变可视区域，靠 visualViewport 重新贴底。
    window.visualViewport?.addEventListener('resize', onScroll);
    window.visualViewport?.addEventListener('scroll', onScroll);
    panelEl.__cleanup = () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('keydown', onKey);
      window.visualViewport?.removeEventListener('resize', onScroll);
      window.visualViewport?.removeEventListener('scroll', onScroll);
    };

    const openedPanel = panelEl;
    if(ctx.type==='rating-print'){
      ui.loading=false;
      if (aoty) {
        try { ratingLibrary = EaseAOTYLibrary.ratings(); }
        catch (err) {
          panelEl.append(renderHeader(), el('div',{class:'body',text:err.message}));
          return;
        }
      }
      openSyncView();return;
    }
    if (ui.mode === 'list') {
      const albumLookup = siteLibrary ? siteLibrary.lookup(() => panelEl === openedPanel) : createAlbumLookup(() => panelEl === openedPanel, { rymFirst: true });
      const fetchPage = albumLookup.fetchPage;
      const view = NEListImportUI.create({ el, bridge, render: renderPanel, login: () => ui.login,
        storage: chrome.storage.local, scope: async () => (await getSettings()).mode || 'pure',
        doc: document, url: ctx.sourceUrl || location.href, model: siteLibrary?.model || NEListImport, active: () => panelEl === openedPanel, fetchPage,
        albumKey: entry => albumLookup.keyOf?.(entry) ?? null,
        cachedAlbums: entries => albumLookup.cachedMany?.(entries) ?? entries.map(() => null),
        lookupAlbum: entry => albumLookup.resolve(entry),
      });
      ui.listImport = view;
      const cleanup = panelEl.__cleanup;
      panelEl.__cleanup = () => { cleanup(); albumLookup.dispose(); };
      renderPanel(); await refreshLogin();
      if (panelEl === openedPanel) await view.restore();
      return;
    }
    renderPanel();
    await refreshLogin();
    if (panelEl === openedPanel) await doSearch();
  }

  // ------------------------------------------------------------ 渲染
  function renderHeader() {
    const who = ui.login.loggedIn
      ? (ui.login.profile ? '已登录 · ' + ui.login.profile.nickname : '已登录')
      : (ui.offline ? '连不上网易云' : '未登录');
    return el('div', { class: 'head' }, [
      el('span', { class: 'dot' + (ui.login.loggedIn ? ' on' : '') }),
      el('span', { class: 'head-title', text: ui.mode === 'artist' ? 'Ease RYM · 艺人' : 'Ease RYM' }),
      el('span', { class: 'who', text: who }),
      el('span', { class: 'grow' }),
      optionalPage ? null : el('button', {
        class: 'iconbtn', title: '同步我的评分', 'aria-label': '同步我的评分', text: '⇄',
        onclick: openSyncView,
      }),
      aoty && ui.mode === 'rating-print' ? null : el('button', {
        class: 'iconbtn', title: '刷新', text: '↻',
        onclick: async () => {
          if(ui.mode==='rating-print'){
            try{const state=await ratingLibrary.get();await ratingLibrary.readPrint(state.filter);}catch(e){toast(e.message);}return;
          }
          await refreshLogin(); if (ui.mode === 'list') await ui.listImport?.restore(); else await doSearch();
        },
      }),
      el('button', { class: 'iconbtn', title: '关闭', text: '✕', onclick: closePanel }),
    ]);
  }

  function renderPanel() {
    if (!panelEl) return;
    const scrollTop = panelEl.querySelector('.body')?.scrollTop || 0;
    panelEl.textContent = '';
    if (ui.mode === 'list') {
      panelEl.appendChild(renderHeader());
      const body = el('div', { class: 'body' });
      if (ui.listImport) body.appendChild(ui.listImport.render());
      panelEl.appendChild(body);
      panelEl.appendChild(el('div', { class: 'foot' }, [el('span', { text: '核对清单后批量迁移；任务进度保存在本机' })]));
      body.scrollTop = scrollTop;
      return;
    }

    // 彩蛋：高分专辑顶部一条金线
    if (ui.mode === 'album' && ui.rating && ui.rating.score >= GOLD_MIN) {
      panelEl.appendChild(el('div', {
        class: 'rating-strip' + (ui.rating.score >= 4.5 ? ' high' : ''),
        title: 'RYM ' + ui.rating.score.toFixed(2) + ' / 5' +
          (ui.rating.count ? ' · ' + ui.rating.count + ' 人评分' : ''),
      }));
    }

    panelEl.appendChild(renderHeader());

    if (aoty && EaseAOTY.summary(ui.ctx)) panelEl.append(el('div',{class:'rating-note',text:EaseAOTY.summary(ui.ctx)}));
    if (ui.syncView) {
      const syncBody = el('div', { class: 'body' });
      syncBody.appendChild(ui.syncView.element);
      panelEl.appendChild(syncBody);
      panelEl.appendChild(el('div', { class: 'foot' }, [
        el('span', { text: '按评分分组生成已核对的代表曲文本' }),
      ]));
      syncBody.scrollTop = scrollTop;
      return;
    }

    const input = el('input', {
      type: 'text',
      value: ui.query,
      placeholder: ui.mode === 'artist' ? '艺人名' : ui.mode === 'song' || ui.tab === 'song' ? '单曲名 艺人名' : '专辑名 艺人名',
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { ui.query = input.value.trim(); doSearch(); }
    });
    input.addEventListener('input', () => { ui.query = input.value; });
    panelEl.appendChild(el('div', { class: 'searchbar' }, [
      input,
      el('button', {
        class: 'primary', text: '搜索',
        onclick: () => { ui.query = input.value.trim(); doSearch(); },
      }),
    ]));

    // 彩蛋：低分专辑一句吐槽
    if (ui.mode === 'album' && ui.rating && ui.rating.score <= LOW_MAX) {
      panelEl.appendChild(el('div', {
        class: 'rating-note',
        text: pickQuip(ui.ctx && ui.ctx.title),
      }));
    }

    if (ui.mode === 'album') {
      const mkTab = (key, label) => el('button', {
        class: 'tab' + (ui.tab === key ? ' active' : ''),
        text: label,
        onclick: () => { if (ui.tab !== key) { ui.tab = key; doSearch(); } },
      });
      panelEl.appendChild(el('div', { class: 'tabs' }, [mkTab('album', '专辑'), mkTab('song', '单曲')]));
    }

    const body = el('div', { class: 'body' });
    panelEl.appendChild(body);

    if (ui.ratingPicker) {
      body.appendChild(ui.ratingPicker.element);
    } else if (ui.playlistPicker) {
      body.appendChild(renderPlaylistPicker(ui.playlistPicker));
    } else if (ui.loading) {
      body.appendChild(el('div', { class: 'status', text: '搜索中…' }));
    } else if (ui.offline) {
      body.appendChild(el('div', { class: 'status error' }, [
        el('div', { text: '连不上网易云' }),
        el('div', { text: android()
          ? '点下方「账号 / 设置」打开设置页，运行自检看看卡在哪一步。'
          : '点扩展图标的「自检」看看卡在哪一步；或者在设置里切到本地服务，并在 server 目录启动 start.bat。' }),
      ]));
    } else if (ui.searchError) {
      body.appendChild(el('div', { class: 'status error', role: 'status', text: ui.searchError }));
    } else if (ui.mode === 'artist') {
      if (!ui.artists.length) {
        body.appendChild(el('div', { class: 'empty', text: '没搜到艺人。改一下上面的名字再试。' }));
      } else {
        ui.artists.forEach((a) => body.appendChild(renderArtistRow(a)));
      }
    } else if (ui.tab === 'album') {
      if (!ui.albums.length) {
        body.appendChild(el('div', { class: 'empty', text: '没有搜到专辑。改一下搜索词，或者切到「单曲」。' }));
      } else {
        ui.albums.forEach((a) => body.appendChild(renderAlbumRow(a)));
      }
    } else if (!ui.songs.length) {
      body.appendChild(el('div', { class: 'empty', text: '没有搜到单曲。' }));
    } else {
      ui.songs.forEach((s) => body.appendChild(renderSongRow(s)));
    }

    const hint = android()
      ? (ui.login.loggedIn ? '已连接 · 可在「账号 / 设置」管理账号' : '收藏、加入歌单或关注前，请先连接网易云账号')
      : ui.login.loggedIn
        ? '点击扩展图标可退出登录'
        : (ui.mode === 'artist' ? '关注艺人需要先点扩展图标登录' : '收藏和加入歌单需要先点扩展图标登录');
    panelEl.appendChild(el('div', { class: 'foot' }, [
      el('span', { text: hint }),
      // 安卓浏览器没有工具栏弹窗，面板里直接给一个入口。
      android() ? el('button', {
        class: 'account-link', type: 'button', text: '账号 / 设置',
        onclick: () => chrome.runtime.sendMessage({ type: 'openSettings' }),
      }) : null,
      el('a', { href: 'https://music.163.com', target: '_blank', rel: 'noopener', text: '网页版 ↗' }),
    ]));
    body.scrollTop = scrollTop;
  }

  function renderAlbumRow(album) {
    const expanded = ui.expanded === album.id;
    const wrapper = el('div', {});
    const row = el('div', { class: 'row' });
    row.appendChild(el('img', {
      class: 'cover', src: album.cover, referrerpolicy: 'no-referrer', loading: 'lazy', alt: '',
    }));
    const meta = el('div', { class: 'meta' });
    meta.appendChild(el('div', { class: 'name', text: album.name }));
    meta.appendChild(el('div', {
      class: 'sub',
      text: [album.artist, album.year, album.type].filter(Boolean).join(' · '),
    }));

    const stats = el('div', { class: 'sub', 'data-album-stats-id': String(album.id) });
    paintAlbumStats(stats, album);
    meta.appendChild(stats);

    const actions = el('div', { class: 'actions' });
    actions.appendChild(el('button', { class: 'chip play', text: android() ? (settingsCache?.playMode === 'web' ? '打开网页' : '在 App 打开') : '▶ 播放', onclick: () => playAlbum(album) }));
    actions.appendChild(el('button', {
      class: 'chip', text: '网页',
      onclick: () => openTab('https://music.163.com/#/album?id=' + album.id),
    }));
    const collected = ui.collected[album.id] === true;
    actions.appendChild(el('button', {
      class: 'chip' + (collected ? ' done' : ''),
      text: collected ? '✓ 已收藏' : '♡ 收藏',
      onclick: (e) => toggleCollect(album, e.currentTarget),
    }));
    actions.appendChild(el('button', {
      class: 'chip',
      text: expanded ? '收起曲目' : '曲目',
      onclick: async () => {
        ui.expanded = expanded ? null : album.id;
        if (!expanded) ui.commentExpanded = null;
        renderPanel();
        if (!expanded) await loadTracks(album);
      },
    }));
    actions.appendChild(el('button', {
      class: 'chip comments-toggle', text: commentButtonText(album.id),
      'data-comment-album': String(album.id),
      'aria-expanded': String(ui.commentExpanded === album.id),
      title: '查看这张专辑的网易云评论',
      onclick: () => toggleComments(album),
    }));
    actions.appendChild(el('button', { class: 'chip', text: '＋ 加入歌单', onclick: () => openPlaylistPicker('album', album) }));
    if (!bandcamp) actions.appendChild(el('button', { class: 'chip', text: '★ 评分歌单', onclick: () => openRatingPlaylists(album) }));

    meta.appendChild(actions);
    row.appendChild(meta);
    wrapper.appendChild(row);

    if (expanded) {
      const tracks = ui.tracks[album.id];
      if (!tracks) {
        wrapper.appendChild(el('div', { class: 'tracks' }, [el('div', { class: 'status', text: '加载曲目…' })]));
      } else {
        const list = el('div', { class: 'tracks' });
        tracks.forEach((t, i) => {
          list.appendChild(el('div', {
            class: 'track' + (t.unavailable ? ' unavailable' : ''),
            title: t.unavailable ? '网易云无版权 / 需付费' : '在客户端播放',
            onclick: () => { if (!t.unavailable) playSong(t); },
          }, [
            el('span', { class: 'no', text: String(i + 1) }),
            el('span', { class: 'tname', text: t.name }),
            el('span', { class: 'no', text: formatDuration(t.duration) }),
          ]));
        });
        wrapper.appendChild(list);
      }
    }
    if (ui.commentExpanded === album.id) wrapper.appendChild(renderComments(album));
    return wrapper;
  }

  function commentButtonText(id) {
    const total = ui.commentCounts[id]?.total;
    const label = ui.commentExpanded === id ? '收起评论' : '评论';
    return label + (Number.isSafeInteger(total) ? ' ' + formatCount(total) : (ui.commentCounts[id]?.loading ? ' …' : ''));
  }

  // 评论数来自轻量动态信息接口；正文仅在用户展开后请求。
  async function loadCommentCounts(albums) {
    const pending = albums.slice();
    const worker = async () => {
      while (pending.length) {
        const album = pending.shift();
        const previous = ui.commentCounts[album.id];
        if (previous?.loading || (previous?.updated && Date.now() - previous.updated < 60000)) continue;
        const state = ui.commentCounts[album.id] = { ...previous, loading: true };
        try {
          const res = await bridge('/album/comments/count?id=' + encodeURIComponent(album.id));
          // 展开评论期间获取的 total 比并发返回的计数更及时，不覆盖它。
          if (ui.commentCounts[album.id] === state && res?.ok && Number.isSafeInteger(res.total)) {
            state.total = res.total;
            state.updated = Date.now();
          }
        } catch (_) { /* 计数失败不影响按钮，展开时仍可重试读取正文与总数。 */ }
        finally {
          state.loading = false;
          const button = panelEl?.querySelector('[data-comment-album="' + album.id + '"]');
          if (button) button.textContent = commentButtonText(album.id);
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }

  function toggleComments(album) {
    const opening = ui.commentExpanded !== album.id;
    ui.commentExpanded = opening ? album.id : null;
    if (opening) ui.expanded = null;
    renderPanel();
    if (opening && !ui.comments[album.id]?.loaded) return loadAlbumComments(album);
  }

  async function loadAlbumComments(album, refresh = false) {
    let state = ui.comments[album.id];
    if (state?.loading) return;
    if (!state) state = ui.comments[album.id] = { items: [], hot: [], nextOffset: 0, more: false, loaded: false };
    state.loading = true;
    state.error = '';
    const offset = refresh ? 0 : state.nextOffset;
    if (ui.commentExpanded === album.id) renderPanel();
    try {
      const last = state.items[state.items.length - 1];
      const res = await bridge('/album/comments?id=' + encodeURIComponent(album.id)
        + '&limit=20&offset=' + offset + '&before=' + (offset && last ? last.time : 0));
      if (!res?.ok) throw new Error(res?.message || '评论加载失败，请重试');
      const items = offset === 0 ? [] : state.items.slice();
      const seen = new Set(items.map(item => item.id));
      for (const item of res.comments || []) {
        if (!seen.has(item.id)) { items.push(item); seen.add(item.id); }
      }
      state.items = items;
      if (offset === 0) state.hot = res.hotComments || [];
      state.nextOffset = res.nextOffset;
      state.more = res.more === true;
      state.loaded = true;
      ui.commentCounts[album.id] = { total: res.total, updated: Date.now(), loading: false };
    } catch (err) {
      state.error = err.message || '评论加载失败，请重试';
      state.retryRefresh = refresh;
    } finally {
      state.loading = false;
      if (ui.commentExpanded === album.id) renderPanel();
    }
  }

  function renderComment(item) {
    const node = el('article', { class: 'comment' });
    node.appendChild(el('div', { class: 'comment-author', text: item.nickname }));
    node.appendChild(el('div', { class: 'comment-content', text: item.content }));
    for (const reply of item.replies || []) {
      node.appendChild(el('blockquote', { class: 'comment-reply', text: reply.nickname + '：' + reply.content }));
    }
    const date = new Date(item.time);
    const dateText = item.time && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('zh-CN') : '';
    node.appendChild(el('div', { class: 'comment-info', text: [dateText, '赞 ' + formatCount(item.likedCount || 0)].filter(Boolean).join(' · ') }));
    return node;
  }

  function renderComments(album) {
    const state = ui.comments[album.id];
    const total = ui.commentCounts[album.id]?.total;
    const box = el('section', { class: 'comments', 'aria-label': album.name + '的网易云评论', 'aria-busy': String(Boolean(state?.loading)) });
    box.appendChild(el('div', { class: 'comments-head' }, [
      el('span', { class: 'comments-title', text: '网易云评论' + (Number.isSafeInteger(total) ? ' · ' + total + ' 条' : '') }),
      el('button', { class: 'chip', text: '刷新', disabled: state?.loading ? '' : undefined,
        onclick: () => loadAlbumComments(album, true) }),
    ]));
    if (state?.hot.length) {
      box.appendChild(el('h4', { text: '热门评论' }));
      state.hot.forEach(item => box.appendChild(renderComment(item)));
    }
    if (state?.items.length) {
      box.appendChild(el('h4', { text: '最新评论' }));
      state.items.forEach(item => box.appendChild(renderComment(item)));
    }
    if (state?.loading || !state) box.appendChild(el('div', { class: 'status', role: 'status', text: '评论加载中…' }));
    if (state?.error) {
      box.appendChild(el('div', { class: 'status error', role: 'status', text: state.error }));
      box.appendChild(el('button', { class: 'chip', text: '重试', onclick: () => loadAlbumComments(album, state.retryRefresh) }));
    } else if (state?.loaded && !state.loading) {
      if (!state.items.length && !state.hot.length) box.appendChild(el('div', { class: 'empty', text: '这张专辑还没有评论。' }));
      else if (!state.more) box.appendChild(el('div', { class: 'status', text: '已加载全部最新评论' }));
      if (state.more) box.appendChild(el('button', { class: 'chip comments-more', text: '加载更多评论', onclick: () => loadAlbumComments(album) }));
    }
    return box;
  }

  function formatCount(n) {
    if (!n && n !== 0) return '';
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
    return String(n);
  }

  function renderArtistRow(artist) {
    const row = el('div', { class: 'row' });
    row.appendChild(el('img', {
      class: 'cover round', src: artist.cover, referrerpolicy: 'no-referrer', loading: 'lazy', alt: '',
    }));
    const meta = el('div', { class: 'meta' });
    meta.appendChild(el('div', { class: 'name', text: artist.name }));
    meta.appendChild(el('div', {
      class: 'sub',
      text: [
        artist.alias,
        artist.fans ? formatCount(artist.fans) + ' 粉丝' : '',
        artist.albums ? artist.albums + ' 张专辑' : '',
      ].filter(Boolean).join(' · ') || '网易云艺人',
    }));

    const actions = el('div', { class: 'actions' });
    const followed = ui.followed[artist.id] === true;
    actions.appendChild(el('button', {
      class: 'chip' + (followed ? ' done' : ' play'),
      text: followed ? '✓ 已关注' : '＋ 关注',
      onclick: (e) => toggleFollow(artist, e.currentTarget),
    }));
    actions.appendChild(el('button', {
      class: 'chip', text: '网页',
      onclick: () => openTab('https://music.163.com/#/artist?id=' + artist.id),
    }));

    meta.appendChild(actions);
    row.appendChild(meta);
    return row;
  }

  function renderSongRow(song) {
    const row = el('div', { class: 'row' });
    const placeholder = chrome.runtime.getURL('icons/netease256.png');
    const cover = el('img', { class: 'cover', referrerpolicy: 'no-referrer', loading: 'lazy', alt: '' });
    cover.addEventListener('error', () => { cover.src = placeholder; }, { once: true });
    cover.src = song.cover || placeholder;
    row.appendChild(cover);
    const meta = el('div', { class: 'meta' });
    meta.appendChild(el('div', { class: 'name', text: song.name }));
    meta.appendChild(el('div', { class: 'sub', text: [song.artist, song.album].filter(Boolean).join(' · ') }));
    const actions = el('div', { class: 'actions' });
    actions.appendChild(el('button', { class: 'chip play', text: android() ? (settingsCache?.playMode === 'web' ? '打开网页' : '在 App 打开') : '▶ 播放', onclick: () => playSong(song) }));
    actions.appendChild(el('button', {
      class: 'chip', text: '网页',
      onclick: () => openTab('https://music.163.com/#/song?id=' + song.id),
    }));
    actions.appendChild(el('button', { class: 'chip', text: '＋ 加入歌单', onclick: () => openPlaylistPicker('song', song) }));
    meta.appendChild(actions);
    row.appendChild(meta);
    return row;
  }

  function openRatingPlaylists(album) {
    if (playlistWriteBusy) { toast('歌单操作进行中，请稍候'); return; }
    if (!ui.login.loggedIn) { toast('请先在「账号 / 设置」连接网易云账号'); return; }
    ui.playlistPicker = null;
    const view = NERatingPlaylists.createView({platform:'netease', album, call:bridge, site:ui.ctx?.site,
      back:() => { ui.ratingPicker = null; renderPanel(); },
      active:() => ui.ratingPicker === view,
      withWrite:async action => {
        if (playlistWriteBusy) throw Error('歌单操作进行中，请稍候');
        playlistWriteBusy = true;
        try { await action(); } finally { playlistWriteBusy = false; }
      }});
    ui.ratingPicker = view; renderPanel(); view.load();
  }

  // 从当前 RYM 页面发起的同源抓取（带登录态）；任意 RYM 标签页都行，不需要另开新页。
  let ratingLibrary = null;
  async function fetchRymPage(url, {signal} = {}) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, {once:true});
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(cancel, 15000);
    try {
      const response = await fetch(url, {credentials: 'include', redirect: 'error', signal: controller.signal});
      if (!response.ok) {
        const retry = response.headers.get('Retry-After');
        const retryAfterMs = /^\d+$/.test(retry || '') ? Number(retry) * 1000 : Math.max(0, Date.parse(retry) - Date.now()) || 0;
        throw Object.assign(Error('读取 RYM 页面失败（HTTP ' + response.status + '），已暂停自动读取'),
          {retryAfterMs, status:response.status, retryAt:retryAfterMs ? Date.now() + retryAfterMs : undefined});
      }
      return new DOMParser().parseFromString(await response.text(), 'text/html');
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }

  // List 沿用 RYM 专辑首曲；评分的 Deezer 代表曲流程独立保留。
  function createAlbumLookup(isActive, { rymFirst = false } = {}) {
    const controller = new AbortController();
    const fetchPage = async url => {
        if(controller.signal.aborted)throw Error('面板已关闭');
        const pageController = new AbortController();
        const abort = () => pageController.abort();
        controller.signal.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(abort, 12000);
        try {
        const response = await fetch(url, { credentials: 'include', redirect: 'error', signal: pageController.signal });
        if (!response.ok) {
          const retry = response.headers.get('Retry-After');
          const retryAfterMs = /^\d+$/.test(retry || '') ? Number(retry) * 1000 : Math.max(0, Date.parse(retry) - Date.now()) || 0;
          throw Object.assign(new Error('读取 RYM 页面失败（HTTP ' + response.status + '），请在浏览器打开原页面检查后重试'),
            { status: response.status, retryAt: retryAfterMs ? Date.now() + retryAfterMs : undefined });
        }
        return new DOMParser().parseFromString(await response.text(), 'text/html');
        } finally { clearTimeout(timer); controller.signal.removeEventListener('abort', abort); }
    };
    if (rymFirst) {
      const lookup = NERYMFirstTrack.create({ base: location.href, fetchPage, storage: chrome.storage.local,
        active: () => isActive() && !controller.signal.aborted });
      return { fetchPage, resolve: lookup.resolve, cachedMany: lookup.cachedMany, keyOf: lookup.keyOf, dispose: () => { lookup.dispose(); controller.abort(); } };
    }
    const resolve=entry=>{if(!isActive()||controller.signal.aborted)throw Error('面板已关闭');return bridge('/metadata/album-representative?title='+encodeURIComponent(entry.title)+'&artist='+encodeURIComponent(entry.artist),{timeout:75000});};
    return {fetchPage,resolve,cachedMany:entries=>NEAlbumSongsUI.cachedMany(chrome.storage.local,entries),dispose:()=>controller.abort()};
  }

  function openSyncView() {
    if (ui.syncView) {if(ui.mode==='rating-print'){closePanel();return;}ui.syncView.dispose?.(); ui.syncView = null; renderPanel(); return; }
    const lookup = createAlbumLookup(()=>ui.syncView===view&&Boolean(panelEl?.isConnected));
    const view = NERatingText.createView({
      platform: 'netease',
      call: bridge,
      lookupAlbum:entry=>lookup.resolve(entry),
      cachedAlbums:entries=>lookup.cachedMany(entries),
      back: () => {if(ui.mode==='rating-print'){closePanel();return;} ui.syncView?.dispose?.(); ui.syncView = null; renderPanel(); },
      active: () => ui.syncView === view && Boolean(panelEl && panelEl.isConnected),
      withWrite: async action => {
        if (playlistWriteBusy) throw Error('歌单操作进行中，请稍候');
        playlistWriteBusy = true;
        try { await action(); } finally { playlistWriteBusy = false; }
      },
      library: ratingLibrary,
    });
    const dispose = view.dispose;
    view.dispose = () => { lookup.dispose(); dispose(); };
    ui.syncView = view;
    renderPanel();
    view.render();
    view.load();
  }

  async function openPlaylistPicker(type, item) {
    if (playlistWriteBusy) { toast('正在加入歌单，请等待本次操作完成'); return; }
    if (!ui.login.loggedIn) { toast(android() ? '请先在「账号 / 设置」连接账号，再加入歌单' : '先在扩展图标里登录，再加入歌单'); return; }
    const state = ui.playlistPicker = { type, item, playlists: [], selectedId: '', userId: '',
      nextOffset: 0, more: false, loading: false, busy: false, error: '', result: '' };
    renderPanel();
    await loadPlaylists(state);
  }

  async function loadPlaylists(state, refresh = false) {
    if (ui.playlistPicker !== state || state.loading || state.busy) return;
    state.loading = true;
    state.error = '';
    state.writeError = false;
    if (refresh) {
      state.playlists = []; state.selectedId = ''; state.userId = ''; state.nextOffset = 0; state.result = '';
    }
    renderPanel();
    try {
      const res = await bridge('/playlists?offset=' + state.nextOffset
        + (state.userId ? '&userId=' + encodeURIComponent(state.userId) : ''));
      if (ui.playlistPicker !== state) return;
      if (!res?.ok) throw new Error(res?.message || '歌单加载失败，请重试');
      if (state.userId && String(res.userId) !== state.userId) throw new Error('账号已变化，请刷新歌单后重选');
      state.userId = String(res.userId);
      const seen = new Set(state.playlists.map(item => String(item.id)));
      for (const item of res.playlists || []) {
        if (!seen.has(String(item.id))) { state.playlists.push(item); seen.add(String(item.id)); }
      }
      state.nextOffset = res.nextOffset;
      state.more = res.more === true;
    } catch (err) { state.error = err.message || '歌单加载失败，请重试'; }
    finally {
      state.loading = false;
      if (ui.playlistPicker === state) renderPanel();
    }
  }

  async function addToPlaylist(state) {
    if (ui.playlistPicker !== state || state.busy || playlistWriteBusy || state.loading || state.result) return;
    const selected = state.playlists.find(item => String(item.id) === state.selectedId);
    if (!selected) return;
    state.busy = true;
    playlistWriteBusy = true;
    state.error = '';
    state.writeError = false;
    renderPanel();
    try {
      const res = await bridge('/playlist/add', { method: 'POST', body: {
        playlistId: state.selectedId, type: state.type, id: state.item.id, userId: state.userId,
      } });
      if (!res?.ok) throw new Error(res?.message || '添加结果未确认，请先在网易云查看歌单后再决定是否重试');
      state.result = res.added === 0 ? '「' + selected.name + '」已包含这些歌曲，无需重复添加。'
        : '已加入「' + selected.name + '」：' + res.added + ' 首'
          + (res.skipped ? '，已跳过 ' + res.skipped + ' 首已有歌曲' : '') + '。';
    } catch (err) { state.error = err.message || '加入歌单失败'; state.writeError = true; }
    finally {
      state.busy = false;
      playlistWriteBusy = false;
      if (ui.playlistPicker === state) renderPanel();
    }
  }

  function renderPlaylistPicker(state) {
    const disabled = state.busy ? '' : undefined;
    const box = el('section', { class: 'playlist-picker', 'aria-label': '选择网易云歌单', 'aria-busy': String(state.loading || state.busy) });
    box.appendChild(el('div', { class: 'playlist-top' }, [
      el('button', { class: 'chip', text: '← 返回', disabled,
        onclick: () => { if (!state.busy) { ui.playlistPicker = null; renderPanel(); } } }),
      el('span', { class: 'playlist-title grow', text: '加入歌单' }),
      el('button', { class: 'chip', text: '刷新歌单', disabled: state.loading || state.busy ? '' : undefined,
        onclick: () => loadPlaylists(state, true) }),
    ]));
    box.appendChild(el('div', { class: 'playlist-target', text: (state.type === 'album' ? '专辑：' : '单曲：') + state.item.name }));
    box.appendChild(el('div', { class: 'playlist-help', text: state.type === 'album'
      ? '将这张网易云专辑的全部曲目加入所选歌单，跳过已有歌曲。' : '将这首网易云歌曲加入所选歌单。' }));
    const options = el('div', { role: 'radiogroup', 'aria-label': '我的歌单' });
    for (const item of state.playlists) {
      const input = el('input', { type: 'radio', name: 'ne-playlist', value: item.id, 'aria-label': item.name,
        checked: state.selectedId === String(item.id) ? '' : undefined,
        disabled: state.busy || state.result ? '' : undefined,
        onchange: () => { state.selectedId = String(item.id); state.error = ''; renderPanel(); },
      });
      options.appendChild(el('label', { class: 'playlist-option' }, [input,
        el('span', { class: 'grow' }, [
          el('span', { class: 'playlist-name', text: item.name }),
          el('div', { class: 'sub', text: [(item.trackCount === null ? '' : item.trackCount + ' 首'), item.private ? '私密' : ''].filter(Boolean).join(' · ') }),
        ]),
      ]));
    }
    box.appendChild(options);
    if (state.loading) box.appendChild(el('div', { class: 'status', role: 'status', text: '歌单加载中…' }));
    else if (!state.playlists.length && !state.error) box.appendChild(el('div', { class: 'empty',
      text: state.more ? '当前页没有你创建的歌单，可以继续加载。' : '还没有可添加的歌单，请先在网易云创建歌单，再点「刷新歌单」。' }));
    if (state.error) {
      box.appendChild(el('div', { class: 'status error', role: 'status', text: state.error }));
      if (!state.writeError) box.appendChild(el('button', { class: 'chip', text: '重试加载', disabled,
        onclick: () => loadPlaylists(state) }));
    }
    if (state.more && !state.loading && !state.result) box.appendChild(el('button', { class: 'chip', text: '加载更多歌单', disabled,
      onclick: () => loadPlaylists(state) }));
    if (state.result) box.appendChild(el('div', { class: 'playlist-result', role: 'status', text: state.result }));
    else box.appendChild(el('button', { class: 'chip play playlist-confirm',
      disabled: !state.selectedId || state.loading || state.busy ? '' : undefined,
      text: state.busy ? '正在加入…' : '加入选中歌单', onclick: () => addToPlaylist(state) }));
    return box;
  }

  function formatDuration(ms) {
    if (!ms) return '';
    const total = Math.round(ms / 1000);
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  // ----------------------------------------------------------- 行为
  async function refreshLogin() {
    const res = await bridge('/login/status');
    ui.offline = Boolean(res.offline);
    ui.login = { loggedIn: Boolean(res.loggedIn), profile: res.profile || null };
    if (panelEl) renderPanel();
  }

  async function doSearch() {
    const epoch = ++searchEpoch;
    const mode = ui.mode, tab = ui.tab;
    ui.playlistPicker = null;
    ui.ratingPicker = null;
    ui.syncView?.dispose?.();
    ui.syncView = null;
    ui.loading = true;
    ui.searchError = '';
    ui.expanded = null;
    ui.commentExpanded = null;
    renderPanel();
    const q = ui.query;
    if (!q) {
      ui.loading = false;
      renderPanel();
      return;
    }

    if (mode === 'artist') {
      const res = await bridge('/search/artist?q=' + encodeURIComponent(q) + '&limit=6');
      if (epoch !== searchEpoch) return;
      ui.searchError = res.ok === false ? res.message || '搜索失败，请重试' : '';
      ui.offline = Boolean(res.offline);
      ui.artists = Array.isArray(res.artists) ? sortArtists(res.artists) : [];
      ui.loading = false;
      renderPanel();
      if (ui.artists.length) await loadFollowStates(ui.artists);
      return;
    }

    let res = await bridge((tab === 'album' ? '/search/album?q=' : '/search/song?q=') + encodeURIComponent(q));
    if (epoch !== searchEpoch) return;

    // 一整串搜不到时，退回只搜专辑名——艺人名常常是网易云对不上的那个词
    if (tab === 'album' && res.ok !== false && !res.offline && (!res.albums || !res.albums.length)
        && ui.ctx && ui.ctx.title && q !== ui.ctx.title) {
      const retry = await bridge('/search/album?q=' + encodeURIComponent(ui.ctx.title));
      if (epoch !== searchEpoch) return;
      if (!retry.offline && Array.isArray(retry.albums) && retry.albums.length) {
        res = retry;
        ui.query = ui.ctx.title;
      }
    }

    if (mode === 'song' && res.ok !== false && !res.offline && (!res.songs || !res.songs.length)
      && ui.ctx?.title && q !== ui.ctx.title) {
      const retry = await bridge('/search/song?q=' + encodeURIComponent(ui.ctx.title));
      if (epoch !== searchEpoch) return;
      if (!retry.offline && Array.isArray(retry.songs) && retry.songs.length) res = retry;
    }

    ui.searchError = res.ok === false ? res.message || '搜索失败，请重试' : '';
    ui.offline = Boolean(res.offline);
    if (tab === 'album') {
      ui.albums = Array.isArray(res.albums) ? sortAlbums(res.albums) : [];
      // 每个搜索结果都携带本地收藏记录，不再依赖首张专辑的曲目预取。
      for (const album of ui.albums) {
        if (typeof album.collected === 'boolean') ui.collected[album.id] = album.collected;
      }
    } else {
      ui.songs = Array.isArray(res.songs) ? sortSongs(res.songs) : [];
    }
    ui.loading = false;
    renderPanel();

    if (ui.tab === 'album') loadAlbumStats(ui.albums);
    if (ui.tab === 'album' && ui.albums.length) loadCommentCounts(ui.albums);
  }

  function paintAlbumStats(node, album) {
    const state = ui.albumStats[album.id];
    const count = state?.count;
    const available = Number.isSafeInteger(count) && count >= 0;
    node.textContent = '网易云收藏：' + (available ? formatCount(count) : state?.loading || !state ? '读取中…' : '暂不可用');
    node.title = available ? count.toLocaleString('zh-CN') + ' 次收藏（网易云返回数据）' : '';
    if (state && !state.loading && !available) {
      node.appendChild(el('button', {
        class: 'stats-retry', text: '重试',
        onclick: () => ensureAlbumStats(album, true),
      }));
    }
  }

  function refreshAlbumStatsNodes(album) {
    // 只更新计数，避免异步响应重建整个面板、打断用户输入搜索词。
    if (!panelEl) return;
    for (const node of panelEl.querySelectorAll('[data-album-stats-id]')) {
      if (node.getAttribute('data-album-stats-id') === String(album.id)) paintAlbumStats(node, album);
    }
  }

  function ensureAlbumStats(album, force = false) {
    const cached = ui.albumStats[album.id];
    if (!force && cached && (cached.loading || Date.now() - cached.updatedAt < 60000)) return cached.task;
    const state = { loading: true, count: cached?.count ?? null, updatedAt: Date.now(), task: null };
    ui.albumStats[album.id] = state;
    refreshAlbumStatsNodes(album);
    state.task = (async () => {
      let result;
      try { result = await bridge('/album/stats?id=' + encodeURIComponent(album.id)); } catch (_) { /* 可以单独重试 */ }
      state.count = result?.ok && Number.isSafeInteger(result.count) && result.count >= 0 ? result.count : null;
      state.loading = false;
      state.updatedAt = Date.now();
      // 收藏/取消收藏后的刷新优先于先前仍在途的旧请求。
      if (ui.albumStats[album.id] === state) refreshAlbumStatsNodes(album);
      return state.count;
    })();
    return state.task;
  }

  async function loadAlbumStats(albums) {
    const pending = [...albums];
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      while (pending.length) await ensureAlbumStats(pending.shift());
    }));
  }

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[\s\-_’'"“”.,:;!?()\[\]]/g, '');
  }

  function sortSongs(list) {
    const title = norm(ui.ctx?.title), artist = norm(ui.ctx?.artist);
    const score = item => (title && norm(item.name) === title ? 100 : 0)
      + (artist && norm(item.artist) === artist ? 40 : 0);
    return list.slice().sort((a, b) => score(b) - score(a));
  }

  function sortAlbums(list) {
    const ctx = ui.ctx || {};
    const t = norm(ctx.title);
    const a = norm(ctx.artist);
    return list
      .map((item) => {
        let score = 0;
        const name = norm(item.name);
        if (t && name === t) score += 100;
        else if (t && (name.includes(t) || t.includes(name))) score += 40;
        // 艺人完全匹配 + 标题部分匹配（130）高于同名异人且同年（120）。
        if (a && norm(item.artist) === a) score += 90;
        else if (a && norm(item.artist).includes(a)) score += 30;
        // 日期仅用于本地排序，不进入 buildQuery / 搜索请求。
        // 年份权重小于标题和艺人完全匹配；缺失年份时沿用原排序。
        const year = Number(ctx.year), candidateYear = Number(item.year);
        if (Number.isInteger(year) && year >= 1000 && year <= 2999
            && Number.isInteger(candidateYear) && candidateYear >= 1000 && candidateYear <= 2999) {
          const distance = Math.abs(year - candidateYear);
          score += distance === 0 ? 20 : distance === 1 ? 10 : distance === 2 ? 5 : 0;
        }
        return { item, score };
      })
      .sort((x, y) => y.score - x.score)
      .map((x) => x.item);
  }

  function sortArtists(list) {
    const target = norm(ui.ctx && ui.ctx.name);
    return list
      .map((item) => {
        const name = norm(item.name);
        let score = 0;
        if (target && name === target) score += 100;
        else if (target && name.includes(target)) score += 40;
        return { item, score };
      })
      .sort((x, y) => y.score - x.score)
      .map((x) => x.item);
  }

  // 关注状态只有详情接口给，前几个结果各查一次
  async function loadFollowStates(list) {
    const top = list.slice(0, 4);
    await Promise.all(top.map(async (artist) => {
      if (ui.followed[artist.id] !== undefined) return;
      const res = await bridge('/artist/detail?id=' + encodeURIComponent(artist.id));
      if (res && res.ok && res.artist) {
        ui.followed[artist.id] = Boolean(res.artist.followed);
        if (res.artist.fans) artist.fans = res.artist.fans;
      }
    }));
    if (panelEl) renderPanel();
  }

  async function loadTracks(album) {
    await ensureTracks(album);
    if (ui.expanded === album.id) renderPanel();
  }

  async function ensureTracks(album) {
    if (ui.tracks[album.id]) return ui.tracks[album.id];
    const res = await bridge('/album/detail?id=' + encodeURIComponent(album.id));
    const songs = (res && res.ok && res.album) ? (res.album.songs || []) : [];
    // 请求失败时保留重试机会，避免把失败永久缓存成空专辑。
    if (res && res.ok && res.album) ui.tracks[album.id] = songs;
    // 搜索已给出状态时，较晚返回的详情不能覆盖刚完成的收藏/取消收藏。
    if (res && res.ok && ui.collected[album.id] === undefined && typeof res.collected === 'boolean') {
      ui.collected[album.id] = res.collected;
      if (panelEl) renderPanel();
    }
    return songs;
  }

  async function toggleCollect(album, btn) {
    if (!ui.login.loggedIn) {
      toast(android() ? '请先在「账号 / 设置」连接账号，再收藏' : '先在扩展图标里登录，再收藏');
      return;
    }
    const already = ui.collected[album.id] === true;
    const pathname = location.pathname;
    btn.disabled = true;
    const res = await bridge(already ? '/album/uncollect' : '/album/collect', {
      method: 'POST',
      body: { id: album.id },
    });
    btn.disabled = false;
    if (res.ok) {
      const saved = typeof res.collected === 'boolean' ? res.collected : !already;
      ui.collected[album.id] = saved;
      btn.className = 'chip' + (saved ? ' done' : '');
      btn.textContent = saved ? '✓ 已收藏' : '♡ 收藏';
      await rememberReleaseCollection(pathname, album, saved, res.collectionScope);
      toast(saved ? '已收藏到「我收藏的专辑」' : '已取消收藏');
      ensureAlbumStats(album, true);
    } else if (res.offline) {
      toast(android() ? '连不上网易云；点下方「账号 / 设置」运行自检' : '连不上网易云，先点扩展图标里的自检');
    } else if (res.status === 401) {
      toast('登录已失效，重新登录');
      refreshLogin();
    } else {
      toast(res.message || '收藏失败');
    }
  }

  async function toggleFollow(artist, btn) {
    if (!ui.login.loggedIn) {
      toast(android() ? '请先在「账号 / 设置」连接账号，再关注艺人' : '先在扩展图标里登录，再关注艺人');
      return;
    }
    const already = ui.followed[artist.id] === true;
    btn.disabled = true;
    const res = await bridge(already ? '/artist/unfollow' : '/artist/follow', {
      method: 'POST',
      body: { id: artist.id },
    });
    btn.disabled = false;
    if (res.ok) {
      ui.followed[artist.id] = !already;
      btn.className = 'chip' + (!already ? ' done' : ' play');
      btn.textContent = !already ? '✓ 已关注' : '＋ 关注';
      toast(!already ? '已关注 ' + artist.name : '已取消关注');
    } else if (res.offline) {
      toast(android() ? '连不上网易云；点下方「账号 / 设置」运行自检' : '连不上网易云，先点扩展图标里的自检');
    } else if (res.status === 401) {
      toast('登录已失效，重新登录');
      refreshLogin();
    } else {
      toast(res.message || '关注失败');
    }
  }

  // 设置和曲目提前缓存，在用户点击中同步发送桌面播放指令，
  // 避免等待网络后触发外部协议时丢失浏览器的用户激活状态。
  function playAlbum(album) {
    const mode = settingsCache ? settingsCache.playMode : 'client';
    if (mode === 'web') {
      openTab('https://music.163.com/#/album?id=' + album.id);
      return;
    }

    try {
      NEPlayback.openAlbum(album.id);
      toast(android() ? '已请求打开 App 专辑页，请在 App 中点「播放全部」；未响应可点「网页」' : '已发送整张专辑的播放请求，请在客户端确认播放列表；未响应可点「网页」');
    } catch (err) {
      toast('发送专辑播放请求失败：' + (err.message || err));
    }
  }

  function playSong(song) {
    const mode = settingsCache ? settingsCache.playMode : 'client';
    if (mode === 'web') {
      openTab('https://music.163.com/#/song?id=' + song.id);
      return;
    }
    openClient(song);
  }

  function openClient(song) {
    try {
      const url = NEPlayback.openSong(song.id);
      console.info('[Ease RYM] 唤起客户端:', url);
      toast(android() ? '已请求在 App 打开这首歌；未响应可点「网页」' : '已发送播放请求：' + (song.name || song.id) + '；未播放可点「网页」');
    } catch (err) {
      console.warn('[Ease RYM] 唤起客户端失败', err);
      toast('发送播放请求失败：' + (err.message || err));
    }
  }

  // ----------------------------------------------------------- 启动
  function rememberOpenRelease(){
    if(!globalThis.NERYMFirstTrack?.remember||!/^\/release\//.test(location.pathname)||rememberOpenRelease.last===location.pathname)return;
    const info=pageAlbumInfo();
    NERYMFirstTrack.remember(document,{...info,url:location.href},location.href,chrome.storage.local)
      .then(()=>{rememberOpenRelease.last=location.pathname;}).catch(()=>{});
  }
  // RYM 的媒体链接是异步渲染的，重渲染会把按钮冲掉——盯着 DOM 补回来
  function watchRerender() {
    let timer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // 移动入口本身也会产生 DOM 变更，暂时断开以免自触发循环。
        observer.disconnect();
        try { injectAll(); rememberOpenRelease(); } finally {
          observer.observe(document.body, { childList: true, subtree: true });
        }
      }, 400);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function boot() {
    if (optionalPage) {
      primeSettings();
      optionalPage.mount({buildButton, paint:paintProviderEntries, refresh:refreshEntryBadge,
        dismiss:() => { closePanel(); globalThis.QQPanel?.close(); }});
      return;
    }
    rememberOpenRelease();
    ratingLibrary = NERatingLibrary.create({fetchPage:fetchRymPage,printMode:true});
    ratingLibrary.start();
    window.addEventListener('pagehide', () => { ratingLibrary.stop(); ui.syncView?.dispose?.(); });
    window.addEventListener('pageshow', event => {
      if (event.persisted) { ratingLibrary = NERatingLibrary.create({fetchPage:fetchRymPage,printMode:true}); ratingLibrary.start(); }
    });
    primeSettings();
    injectAll();
    watchRerender();
    // 兜底再补几次，防首屏渲染比 observer 还晚
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      // 延迟出现的媒体栏由 observer 负责；这里仅补回缺失的入口。
      if (!document.getElementById('rym-netease-album-slot')
        && !document.getElementById('rym-netease-song-slot')
        && !document.getElementById('rym-netease-list-slot')
        && !document.getElementById('rym-netease-artist-slot')) injectAll();
      if (tries > 6) clearInterval(timer);
    }, 800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
