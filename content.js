'use strict';
/**
 * Ease RYM —— 内容脚本
 *
 * 两件事：
 *   1. 专辑页：在媒体链接图标行最前面插入网易云图标，点开能搜专辑 / 播放 / 收藏；
 *   2. 艺人页：插一个图标，点开能关注该艺人。
 *
 * 在各类发行页（Album / EP / Single 等）和艺人页生效。
 */
(() => {
  if (window.top !== window.self) return; // 只处理主框架
  if (window.__rymNeteaseLoaded) return;
  window.__rymNeteaseLoaded = true;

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
    getSettings().then((s) => { settingsCache = s; }).catch(() => {});
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.playMode) {
      settingsCache = Object.assign({}, settingsCache, { playMode: changes.playMode.newValue || 'client' });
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

  function firstText(selectors, root = document) {
    for (const sel of selectors) {
      const nodes = root.querySelectorAll(sel);
      for (const node of nodes) {
        const t = clean(node.textContent);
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
  function pageAlbumInfo() {
    let title = firstText(['h1.page_title', 'h1.album_title', '.album_title', '[itemprop="name"]', 'h1']);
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

    return { type: 'album', title: stripBrackets(title), artist: stripBrackets(artist) };
  }

  function pageArtistInfo() {
    const name = firstText(['h1.page_artist', 'h1.artist_name', 'h1']);
    return { type: 'artist', name: stripBrackets(name) };
  }

  // ------------------------------------------------ 彩蛋：RYM 评分
  const GOLD_MIN = 4.0;   // 到这个分，面板顶部加一条金线
  const LOW_MAX = 2.5;    // 到这个分以下，出一句吐槽

  let ratingCache;

  function parseRating() {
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
    btn.title = ctx.type === 'artist' ? 'Ease RYM：关注这个艺人' : 'Ease RYM：播放 / 收藏';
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

    if (ctx.type !== 'artist') {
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
    const pathname = location.pathname;
    if (!force && btn.__badgePath === pathname) return;
    btn.__badgePath = pathname;
    const token = (btn.__badgeToken || 0) + 1;
    btn.__badgeToken = token;
    try {
      chrome.runtime.sendMessage({ type: 'getReleaseBadge', pathname,
        ctx: btn.__ctx, query: buildQuery(btn.__ctx), resolve }, (res) => {
        if (chrome.runtime.lastError || btn.__badgeToken !== token || location.pathname !== pathname) return;
        if (res?.ok) setEntryBadge(btn, res.collected === true);
      });
    } catch (_) { /* 扩展被重新加载时，保留入口供页面刷新后恢复。 */ }
  }

  function rememberReleaseCollection(pathname, album, saved, mode) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'rememberReleaseCollection', pathname, id: album.id,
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
    injectAlbumButton();
    injectArtistButton();
  }

  const PANEL_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .panel {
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
    .searchbar input:focus { border-color: #C20C0C; box-shadow: 0 0 0 3px rgba(194,12,12,.08); }
    .searchbar button {
      border: 1px solid #dcdce2; background: #fff; border-radius: 8px; padding: 0 12px;
      cursor: pointer; font-size: 12.5px; color: #333;
    }
    .searchbar button:hover { border-color: #bbb; }
    .searchbar button.primary { background: #C20C0C; border-color: #C20C0C; color: #fff; }
    .searchbar button.primary:hover { background: #a80a0a; }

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
    .stats-retry { border: 0; padding: 0 0 0 6px; background: none; color: #C20C0C; font: inherit; cursor: pointer; }
    .actions { display: flex; gap: 6px; margin-top: 7px; flex-wrap: wrap; }
    .chip {
      border: 1px solid #e2e2e8; background: #fff; color: #333; border-radius: 999px;
      padding: 3px 10px; font-size: 11.5px; cursor: pointer; display: inline-flex;
      align-items: center; gap: 4px; line-height: 1.5;
    }
    .chip:hover { border-color: #c9c9d1; background: #fafafa; }
    .chip.play { background: #C20C0C; border-color: #C20C0C; color: #fff; }
    .chip.play:hover { background: #a80a0a; }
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

    .empty, .status { padding: 16px 14px; color: #8a8a94; font-size: 12px; line-height: 1.7; }
    .status.error { color: #C20C0C; }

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
    .foot a:hover { color: #C20C0C; }
    .toast {
      position: absolute; left: 50%; bottom: 46px; transform: translateX(-50%);
      background: rgba(27,27,31,.92); color: #fff; font-size: 12px; padding: 7px 12px;
      border-radius: 8px; pointer-events: none; opacity: 0; transition: opacity .18s;
      max-width: 320px; text-align: center; line-height: 1.5;
    }
    .toast.show { opacity: 1; }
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
    mode: 'album',      // album | artist
    ctx: null,
    query: '',
    tab: 'album',       // 仅专辑模式：album | song
    albums: [],
    songs: [],
    artists: [],
    login: { loggedIn: false, profile: null },
    offline: false,
    expanded: null,
    tracks: {},
    albumStats: {},
    collected: {},
    followed: {},
    rating: null,
    loading: false,
  };

  function ensureHost() {
    if (hostEl && document.contains(hostEl)) return;
    hostEl = document.createElement('div');
    hostEl.id = 'rym-netease-host';
    hostEl.style.cssText = 'position:fixed;z-index:2147483000;top:0;left:0;width:0;height:0;';
    document.body.appendChild(hostEl);
    shadow = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = PANEL_CSS;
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
    if (!panelEl) return;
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
    if (panelEl && panelEl.isConnected) {
      if (typeof panelEl.__cleanup === 'function') panelEl.__cleanup();
      panelEl.remove();
    }
    panelEl = null;
    panelAnchor = null;
  }

  async function openPanel(anchor) {
    ensureHost();
    primeSettings();
    const ctx = anchor.__ctx || pageAlbumInfo();
    ui.mode = ctx.type === 'artist' ? 'artist' : 'album';
    ui.ctx = ctx;
    ui.rating = ui.mode === 'album' ? parseRating() : null;
    ui.expanded = null;
    ui.query = ui.mode === 'artist'
      ? clean(ctx.name) || clean(pageArtistInfo().name)
      : buildQuery(ctx);
    ui.tab = 'album';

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
    panelEl.__cleanup = () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('keydown', onKey);
    };

    renderPanel();
    await refreshLogin();
    await doSearch();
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
      el('button', {
        class: 'iconbtn', title: '刷新', text: '↻',
        onclick: async () => { await refreshLogin(); await doSearch(); },
      }),
      el('button', { class: 'iconbtn', title: '关闭', text: '✕', onclick: closePanel }),
    ]);
  }

  function renderPanel() {
    if (!panelEl) return;
    panelEl.textContent = '';

    // 彩蛋：高分专辑顶部一条金线
    if (ui.mode === 'album' && ui.rating && ui.rating.score >= GOLD_MIN) {
      panelEl.appendChild(el('div', {
        class: 'rating-strip' + (ui.rating.score >= 4.5 ? ' high' : ''),
        title: 'RYM ' + ui.rating.score.toFixed(2) + ' / 5' +
          (ui.rating.count ? ' · ' + ui.rating.count + ' 人评分' : ''),
      }));
    }

    panelEl.appendChild(renderHeader());

    const input = el('input', {
      type: 'text',
      value: ui.query,
      placeholder: ui.mode === 'artist' ? '艺人名' : '专辑名 艺人名',
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { ui.query = input.value.trim(); doSearch(); }
    });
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
        onclick: () => { ui.tab = key; renderPanel(); },
      });
      panelEl.appendChild(el('div', { class: 'tabs' }, [mkTab('album', '专辑'), mkTab('song', '单曲')]));
    }

    const body = el('div', { class: 'body' });
    panelEl.appendChild(body);

    if (ui.loading) {
      body.appendChild(el('div', { class: 'status', text: '搜索中…' }));
    } else if (ui.offline) {
      body.appendChild(el('div', { class: 'status error' }, [
        el('div', { text: '连不上网易云' }),
        el('div', { text: '点扩展图标的「自检」看看卡在哪一步；或者在设置里切到本地服务，并在 server 目录启动 start.bat。' }),
      ]));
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

    const hint = ui.login.loggedIn
      ? '点击扩展图标可退出登录'
      : (ui.mode === 'artist' ? '关注艺人需要先点扩展图标登录' : '收藏需要先点扩展图标登录');
    panelEl.appendChild(el('div', { class: 'foot' }, [
      el('span', { text: hint }),
      el('a', { href: 'https://music.163.com', target: '_blank', rel: 'noopener', text: '网页版 ↗' }),
    ]));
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
    actions.appendChild(el('button', { class: 'chip play', text: '▶ 播放', onclick: () => playAlbum(album) }));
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
        renderPanel();
        if (!expanded) await loadTracks(album);
      },
    }));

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
    return wrapper;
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
    row.appendChild(el('img', { class: 'cover', src: song.cover, referrerpolicy: 'no-referrer', loading: 'lazy', alt: '' }));
    const meta = el('div', { class: 'meta' });
    meta.appendChild(el('div', { class: 'name', text: song.name }));
    meta.appendChild(el('div', { class: 'sub', text: [song.artist, song.album].filter(Boolean).join(' · ') }));
    const actions = el('div', { class: 'actions' });
    actions.appendChild(el('button', { class: 'chip play', text: '▶ 播放', onclick: () => playSong(song) }));
    actions.appendChild(el('button', {
      class: 'chip', text: '网页',
      onclick: () => openTab('https://music.163.com/#/song?id=' + song.id),
    }));
    meta.appendChild(actions);
    row.appendChild(meta);
    return row;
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
    ui.loading = true;
    ui.expanded = null;
    renderPanel();
    const q = ui.query;
    if (!q) {
      ui.loading = false;
      renderPanel();
      return;
    }

    if (ui.mode === 'artist') {
      const res = await bridge('/search/artist?q=' + encodeURIComponent(q) + '&limit=6');
      ui.offline = Boolean(res.offline);
      ui.artists = Array.isArray(res.artists) ? sortArtists(res.artists) : [];
      ui.loading = false;
      renderPanel();
      if (ui.artists.length) await loadFollowStates(ui.artists);
      return;
    }

    let res = await bridge((ui.tab === 'album' ? '/search/album?q=' : '/search/song?q=') + encodeURIComponent(q));

    // 一整串搜不到时，退回只搜专辑名——艺人名常常是网易云对不上的那个词
    if (ui.tab === 'album' && !res.offline && (!res.albums || !res.albums.length)
        && ui.ctx && ui.ctx.title && q !== ui.ctx.title) {
      const retry = await bridge('/search/album?q=' + encodeURIComponent(ui.ctx.title));
      if (!retry.offline && Array.isArray(retry.albums) && retry.albums.length) {
        res = retry;
        ui.query = ui.ctx.title;
      }
    }

    ui.offline = Boolean(res.offline);
    if (ui.tab === 'album') {
      ui.albums = Array.isArray(res.albums) ? sortAlbums(res.albums) : [];
      // 每个搜索结果都携带本地收藏记录，不再依赖首张专辑的曲目预取。
      for (const album of ui.albums) {
        if (typeof album.collected === 'boolean') ui.collected[album.id] = album.collected;
      }
    } else {
      ui.songs = Array.isArray(res.songs) ? res.songs : [];
    }
    ui.loading = false;
    renderPanel();

    // 收藏数独立加载，不等待曲目或登录，也不阻塞搜索结果和播放。
    if (ui.tab === 'album') loadAlbumStats(ui.albums);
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
        if (a && norm(item.artist) === a) score += 30;
        else if (a && norm(item.artist).includes(a)) score += 10;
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
      toast('先在扩展图标里登录，再收藏');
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
      ensureAlbumStats(album, true);
      await rememberReleaseCollection(pathname, album, saved, res.collectionScope);
      toast(saved ? '已收藏到「我收藏的专辑」' : '已取消收藏');
    } else if (res.offline) {
      toast('连不上网易云，先点扩展图标里的自检');
    } else if (res.status === 401) {
      toast('登录已失效，重新登录');
      refreshLogin();
    } else {
      toast(res.message || '收藏失败');
    }
  }

  async function toggleFollow(artist, btn) {
    if (!ui.login.loggedIn) {
      toast('先在扩展图标里登录，再关注艺人');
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
      toast('连不上网易云，先点扩展图标里的自检');
    } else if (res.status === 401) {
      toast('登录已失效，重新登录');
      refreshLogin();
    } else {
      toast(res.message || '关注失败');
    }
  }

  // 与网易云官网一致，直接发送整张专辑的指令；不能逐首唤起或只发送第一首。
  // 在点击内同步发出，保留浏览器的用户激活状态。
  function playAlbum(album) {
    const mode = settingsCache ? settingsCache.playMode : 'client';
    if (mode === 'web') {
      openTab('https://music.163.com/#/album?id=' + album.id);
      return;
    }

    try {
      NEPlayback.openAlbum(album.id);
      toast('已发送整张专辑的播放请求，请在客户端确认播放列表；未响应可点「网页」');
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
      toast('已发送播放请求：' + (song.name || song.id) + '；未播放可点「网页」');
    } catch (err) {
      console.warn('[Ease RYM] 唤起客户端失败', err);
      toast('发送播放请求失败：' + (err.message || err));
    }
  }

  // ----------------------------------------------------------- 启动
  // RYM 的媒体链接是异步渲染的，重渲染会把按钮冲掉——盯着 DOM 补回来
  function watchRerender() {
    let timer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // 移动入口本身也会产生 DOM 变更，暂时断开以免自触发循环。
        observer.disconnect();
        try { injectAll(); } finally {
          observer.observe(document.body, { childList: true, subtree: true });
        }
      }, 400);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function boot() {
    primeSettings();
    injectAll();
    watchRerender();
    // 兜底再补几次，防首屏渲染比 observer 还晚
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      // 延迟出现的媒体栏由 observer 负责；这里仅补回缺失的入口。
      if (!document.getElementById('rym-netease-album-slot')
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
