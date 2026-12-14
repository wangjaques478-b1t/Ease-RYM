'use strict';
/**
 * Service Worker
 *
 * 两种连接方式：
 *   pure    纯扩展，请求直接从 SW 发往 music.163.com（默认）
 *   bridge  走本地 Node 服务（server/server.js）
 *
 * 纯扩展模式下如果网络层完全不通（host permission 被拒、CORS 等），
 * 会自动回落到本地服务——前提是它正在运行。
 */

importScripts('lib/aoty.js', 'lib/bandcamp.js', 'lib/bandcamp-service.js', 'lib/site-access.js');
importScripts('lib/platform.js', 'lib/vendor/qrcode.min.js', 'lib/weapi.js', 'lib/session-cookie.js', 'lib/page-request.js', 'lib/offscreen-session.js', 'lib/web-session.js', 'lib/album-comments.js', 'lib/playlists.js', 'lib/list-import-service.js', 'lib/migration-service.js', 'lib/author.js', 'lib/search.js', 'lib/netease.js', 'lib/release-badges.js', 'lib/official-login.js');

const DEFAULT_BASE = 'http://127.0.0.1:16300';
importScripts('lib/qqmusic.js', 'lib/qq-account.js');
let qqMusic;
let qqAccount;
function getQQAccount(){return qqAccount ||= QQAccount.create({metadata:qqMusic});}
importScripts('lib/deezer.js', 'lib/album-metadata.js', 'lib/album-songs-jobs.js');
importScripts('lib/collection-print.js','lib/print-request.js');
let albumMetadata, albumSongsJobs;
function getAlbumMetadata() {
  return albumMetadata ||= NEAlbumMetadata.create({store:chrome.storage.local,
    canFallback:()=>chrome.permissions.contains({origins:NEAlbumMetadata.origins}),
    request:url=>fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'application/json'}})});
}
async function lookupAlbumMetadata(pathname, options) {
  if (options.method && options.method !== 'GET') return { ok: false, message: '代表曲查询只支持 GET' };
  const query = new URL(pathname, 'https://metadata.local').searchParams;
  const result = await getAlbumMetadata().resolve(query.get('title'), query.get('artist'));
  
  return result;
}
const OFFICIAL_LOGIN_ALARM = 'ne_official_login_check';
let officialLogin = null;
function getOfficialLogin() {
  if (!officialLogin) officialLogin = NEOfficialLogin.create({ getSettings, bridgeApi, client: NEClient });
  return officialLogin;
}

// 部分安卓浏览器不接受 extraHeaders / requestHeaders，注册失败时退一步，别让整个 SW 挂掉。
function observeHeaders(event, listener, filter, extra) {
  if (!event?.addListener) return;
  try {
    event.addListener(listener, filter, extra);
  } catch (_) {
    try {
      event.addListener(listener, filter, extra.filter(name => name !== 'extraHeaders'));
    } catch (_) {
      console.warn('[Ease RYM] 当前浏览器不支持请求头观察，登录时使用 Cookie 或官网会话。');
    }
  }
}

// 仅观察插件主动发起并最终验证成功的官网账号请求；不会记录无关网页请求。
observeHeaders(chrome.webRequest?.onBeforeSendHeaders,
  details => globalThis.NEOffscreenSession?.captureRequestHeaders(details),
  { urls: ['https://music.163.com/api/nuser/account/get*', 'https://music.163.com/weapi/w/nuser/account/get*'], types: ['xmlhttprequest'] },
  ['requestHeaders', 'extraHeaders']
);

// 顶层注册：弹窗关闭后，网页登录仍可唤醒后台完成连接。
if (chrome.cookies?.onChanged) chrome.cookies.onChanged.addListener((change) => {
  getOfficialLogin().onCookieChanged(change).catch(() => {
    console.warn('[Ease RYM] 自动连接网页登录失败，请重新检测。');
  });
});

// Cookie 事件偶尔会被浏览器漏发；等待期间用低频闹钟补查一次。
if (chrome.alarms?.onAlarm) chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== OFFICIAL_LOGIN_ALARM) return;
  getOfficialLogin().status().catch(() => {});
});

async function getSettings() {
  const s = await chrome.storage.local.get(['bridgeUrl', 'playMode', 'mode', 'androidLinkMode', 'musicProvider']);
  return {
    bridgeUrl: String(s.bridgeUrl || DEFAULT_BASE).replace(/\/+$/, ''),
    playMode: s.playMode || 'client',
    musicProvider: s.musicProvider === 'qq' ? 'qq' : 'netease',
    // 安卓包没有本地服务与 offscreen，只能走官网会话。
    mode: globalThis.NEPlatform?.isAndroid ? 'pure' : s.mode || 'pure',
    androidLinkMode: s.androidLinkMode === 'intent' ? 'intent' : 'scheme',
  };
}

// ------------------------------------------------------------ 本地服务
async function bridgeApi(pathname, options = {}, pinnedBase) {
  const bridgeUrl = pinnedBase || (await getSettings()).bridgeUrl;
  const url = bridgeUrl + (pathname.startsWith('/') ? pathname : '/' + pathname);
  const init = {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(options.timeout || 12000),
  };
  if (options.body !== undefined) {
    init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  try {
    const res = await fetch(url, init);
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { /* 非 JSON */ }
    if (!res.ok) {
      return { ok: false, status: res.status, message: (data && data.message) || 'HTTP ' + res.status, data };
    }
    return data !== null ? data : { ok: false, message: '返回内容不是 JSON' };
  } catch (err) {
    return {
      ok: false,
      offline: true,
      message: '无法连接本地服务（' + bridgeUrl + '）',
      error: String(err && err.message ? err.message : err),
    };
  }
}

// ------------------------------------------------------------ 统一入口
async function callBackendApi(pathname, options = {}) {
  const settings = await getSettings();
  const isQrLogin = /^\/login\/qrcode(?:\/check)?(?:\?|$)/.test(pathname);
  const mode = isQrLogin && ['pure', 'bridge'].includes(options.loginBackend)
    ? options.loginBackend : settings.mode;

  if (mode === 'bridge') {
    return Object.assign({ via: 'bridge' }, await bridgeApi(pathname, options));
  }

  let result;
  try {
    result = await NEClient.handle(pathname, options);
  } catch (err) {
    result = { ok: false, offline: true, message: String(err && err.message ? err.message : err) };
  }

  // 二维码及其轮询必须使用同一端的 Cookie 罐，不在中途悄悄切换后端。
  const sessionBound = /^\/(?:health|login\/|logout|author(?:\/|\?|$)|playlist(?:\/|\?|$)|playlists(?:\?|$)|album\/(?:uncollect|collect)|artist\/(?:unfollow|follow))/.test(pathname);
  if (result && result.offline && !isQrLogin && !sessionBound && !globalThis.NEPlatform?.isAndroid) {
    const fallback = await bridgeApi(pathname, options);
    if (fallback && !fallback.offline) {
      return Object.assign({}, fallback, { via: 'bridge', fallbackReason: result.message });
    }
  }
  return Object.assign({ via: 'pure' }, result);
}

// ------------------------------------------------------------ Native Messaging
// 保留本地程序的显式自检和兼容调用。正常登录与操作先使用当前模式的同一会话。
const NATIVE_HOST = 'com.rym.netease';
const NATIVE_ACTIONS = {
  '/login/status': 'account',
  '/login/adopt': 'account',
  '/album/collect': 'collect',
  '/album/uncollect': 'uncollect',
  '/artist/follow': 'follow',
  '/artist/unfollow': 'unfollow',
};

function nativeActionFor(pathname) {
  return NATIVE_ACTIONS[String(pathname).split('?')[0]] || null;
}

async function readBrowserCookie() {
  if (!chrome.cookies || !chrome.cookies.getAll) return '';
  try {
    const list = await chrome.cookies.getAll({ url: 'https://music.163.com/' });
    const jar = {};
    for (const c of list || []) if (c.value) jar[c.name] = c.value;
    return Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
  } catch (_) { return ''; }
}

function callNative(action, params) {
  return new Promise((resolve) => {
    let port;
    try { port = chrome.runtime.connectNative(NATIVE_HOST); }
    catch (err) {
      resolve({ ok: false, unavailable: true, message: '连接 native host 失败：' + (err.message || err) });
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { port.disconnect(); } catch (_) {}
      resolve({ ok: false, unavailable: true, message: 'native host 响应超时' });
    }, 5000);
    port.onMessage.addListener((msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { port.disconnect(); } catch (_) { /* 忽略 */ }
      resolve(msg);
    });
    port.onDisconnect.addListener(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const err = chrome.runtime.lastError && chrome.runtime.lastError.message;
      resolve({ ok: false, unavailable: true, message: 'native host 未响应：' + (err || '未安装或未启动') });
    });
    try { port.postMessage(Object.assign({ action }, params)); }
    catch (err) {
      settled = true; clearTimeout(timer);
      try { port.disconnect(); } catch (_) {}
      resolve({ ok: false, unavailable: true, message: '发送失败：' + (err.message || err) });
    }
  });
}

async function callNativeApi(pathname, options = {}) {
  const action = nativeActionFor(pathname);
  if (!action) return null;
  // 三种情况都算「native 不可用」，直接退回原路径：
  // 不支持 connectNative、读不到 Cookie、没登录（没有 MUSIC_U）。
  if (!chrome.runtime || !chrome.runtime.connectNative || !chrome.cookies || !chrome.cookies.getAll) {
    return { ok: false, unavailable: true };
  }
  const cookie = await readBrowserCookie();
  if (!cookie.includes('MUSIC_U')) {
    return { ok: false, unavailable: true, message: '浏览器里没有 MUSIC_U' };
  }
  const body = options.body || {};
  const q = new URL('https://x' + pathname).searchParams;
  const id = body.id || q.get('id') || null;
  return Object.assign({ via: 'native' }, await callNative(action, { cookie, id }));
}

async function callApi(pathname, options = {}) {
  // 公开曲目资料独立于网易云登录、搜索冷却及连接模式，不走网易云或本地后端。
  if (String(pathname).split('?')[0] === '/metadata/album-representative') return lookupAlbumMetadata(pathname, options);
  if (String(pathname).split('?')[0] === '/metadata/album-first') return {ok:false,message:'旧首曲查询已停用，请刷新页面后使用 Deezer 代表曲查询'};
  const { mode } = await getSettings();

  let result = await callBackendApi(pathname, options);
  // 明确的未登录拒绝才允许使用本地程序兼容路径；不重试可能已成功的写请求。
  const manuallyOut = (await chrome.storage.local.get('ne_logged_out')).ne_logged_out;
  if (mode === 'pure' && !manuallyOut && !globalThis.NEWebSession?.active()
      && !globalThis.NEPlatform?.isAndroid
      && [301, 401].includes(result?.status) && nativeActionFor(pathname)
      && !pathname.startsWith('/login/')) {
    const native = await callNativeApi(pathname, options);
    if (native && !native.unavailable) result = native;
  }
  if (result?.ok && /^\/album\/(?:uncollect|collect)$/.test(pathname)) {
    try { await NEReleaseBadges.setState(mode, options.body?.id, result.collected); }
    catch (err) { console.warn('[Ease RYM] 更新收藏角标记录失败', err); }
  }
  return Object.assign({}, result, { collectionScope: mode });
}

async function getReleaseBadge(msg) {
  if ((await getSettings()).musicProvider === 'qq') return { ok: true, collected: false };
  const { mode } = await getSettings();
  let state = await NEReleaseBadges.read(msg.pathname, mode);
  // 旧版本只有专辑 ID、没有 RYM 页面关联。首次访问时用精确匹配补齐，
  // 没有旧收藏的纯插件用户不发搜索请求；已建立关联的页面只读本地记录。
  if (!state.known && msg.resolve !== false && (mode === 'bridge' || state.hasSavedAlbums)
      && msg.ctx?.title && msg.ctx.artist) {
    const result = await callApi('/search/album?q=' + encodeURIComponent(msg.query || (msg.ctx.title + ' ' + msg.ctx.artist)));
    for (const album of result.albums || []) {
      if (album.collected === true && NEReleaseBadges.exactMatch(album, msg.ctx)) {
        await NEReleaseBadges.bind(msg.pathname, mode, album.id, true, true);
      }
    }
    state = await NEReleaseBadges.read(msg.pathname, mode);
  }
  return { ok: true, collected: state.collected, mode };
}

// -------------------------------------------- 截获扫码登录返回的 Set-Cookie
observeHeaders(chrome.webRequest.onHeadersReceived,
  (details) => {
    if (!details.responseHeaders) return;
    const ownOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
    if (details.initiator && details.initiator !== ownOrigin) return;
    const values = details.responseHeaders
      .filter((h) => h.name.toLowerCase() === 'set-cookie' && h.value)
      .map((h) => h.value);
    if (values.length) NEClient.captureSetCookie(values).catch(() => {
      console.warn('[Ease RYM] 保存响应登录凭据失败');
    });
  },
  { urls: ['https://music.163.com/*', 'https://interface.music.163.com/*'] },
  ['responseHeaders', 'extraHeaders']
);

const initExtension = () => {
  NEClient.init().catch(() => {});
  getOfficialLogin().status().catch(() => {});
};
chrome.runtime.onStartup.addListener(initExtension);
chrome.runtime.onInstalled.addListener(initExtension);

// ------------------------------------------------------------ 消息路由
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target === 'ne-offscreen') return false;
  (async () => {
    try {
      const fromBandcamp = sender?.url && /(^|\.)bandcamp\.com$/i.test(new URL(sender.url).hostname);
      if (fromBandcamp) {
        const page = EaseBandcamp.route(sender.url);
        if (sender.frameId !== 0 || !page || !await EaseBandcampAccess.allowed())
          throw Error('请在扩展中启用 Bandcamp 并刷新支持的页面');
        if (['getReleaseBadge','rememberReleaseCollection'].includes(msg?.type)) {
          if (new URL(sender.url).pathname !== msg.pathname) throw Error('Bandcamp 页面已变化');
          const album = page.type === 'album' ? page : EaseBandcamp.route(msg.ctx?.sourceUrl);
          if (album?.type !== 'album' || new URL(album.sourceUrl).origin !== new URL(sender.url).origin)
            throw Error('无效的 Bandcamp 专辑');
          msg.pathname = album.sourceUrl;
        }
      }
      const fromAoty = sender?.url && globalThis.EaseAOTY?.origins.includes(new URL(sender.url).origin);
      if (fromAoty && (sender.frameId !== 0 || !await EaseAOTYAccess.allowed())) throw Error('请在扩展中启用 AOTY 后刷新页面');
      if (fromAoty && ['getReleaseBadge','rememberReleaseCollection'].includes(msg?.type)) {
        const page = EaseAOTY.route(sender.url);
        if (page?.type !== 'album' || new URL(sender.url).pathname !== msg.pathname) throw Error('AOTY 专辑页已变化');
      }
      switch (msg && msg.type) {
        case 'syncBandcamp':
          if (sender.url !== chrome.runtime.getURL('popup.html')) throw Error('请在扩展设置中启用 Bandcamp');
          sendResponse({ok:true, enabled:await EaseBandcampAccess.sync()}); break;
        case 'bandcampFirst':
          if (!fromBandcamp) throw Error('请在 Bandcamp 清单中查询首曲');
          sendResponse(await EaseBandcampService.read(sender.url,msg.url,EaseBandcampAccess.allowed)); break;
        case 'syncAoty':
          if (sender.url !== chrome.runtime.getURL('popup.html')) throw Error('请在扩展设置中启用 AOTY');
          sendResponse({ok:true, enabled:await EaseAOTYAccess.sync()}); break;
        case 'albumSongsStart':
        case 'albumSongsStatus':
        case 'albumSongsStop': {
          const from = new URL(sender?.url || 'about:blank');
          const own = sender?.url?.startsWith(chrome.runtime.getURL(''));
          if (!own && !fromAoty && (from.protocol !== 'https:' || !/(^|\.)(rateyourmusic|sonemic)\.com$/.test(from.hostname))) throw Error('请在扩展或 RYM 面板查询 Deezer 代表曲');
          const owner = JSON.stringify([sender.tab?.id ?? 'extension', sender.documentId || sender.url]);
          albumSongsJobs ||= NEAlbumSongsJobs.create({ service: getAlbumMetadata, session: chrome.storage.session,
            allowed: () => chrome.permissions.contains({ origins: NEAlbumMetadata.origins }) });
          sendResponse(await albumSongsJobs.handle(msg, owner)); break;
        }
        case 'rymPrintFetch': {
          if(!sender?.url?.startsWith(chrome.runtime.getURL('')))throw Error('请在扩展评分批处理页面读取打印清单');
          sendResponse(await NEPrintRequest.read({url:msg.url,browser:chrome}));break;
        }
        case 'rymPrintContext': {
          if(!sender?.url?.startsWith(chrome.runtime.getURL('')))throw Error('请在扩展评分批处理页面检查读取环境');
          sendResponse(await NEPrintRequest.context({browser:chrome}));break;
        }
        case 'qqApi':
          qqMusic ||= QQMusic.create({
            searchRpc:(module,method,param)=>getQQAccount().search(module,method,param),
            searchScope:()=>getQQAccount().searchScope(),
          });
          if (/^\/(?:login|playlists|playlist|favourite|follow)(?:\/|\?|$)/.test(msg.path || '')) {
            if (sender?.url) {
              const from = new URL(sender.url), own = sender.url.startsWith(chrome.runtime.getURL(''));
              if (!own && !fromAoty && !fromBandcamp && (from.protocol !== 'https:' || !/(^|\.)(rateyourmusic|sonemic)\.com$/.test(from.hostname))) throw Error('请在扩展或音乐面板操作 QQ 账号');
            }
            qqAccount ||= QQAccount.create({metadata:qqMusic});
            sendResponse(await qqAccount.handle(msg.path,msg.options));
          } else sendResponse(await qqMusic.handle(msg.path, msg.options));
          break;
        case 'startOfficialLogin':
          sendResponse(await getOfficialLogin().begin({ open: msg.open !== false }));
          break;
        case 'getOfficialLoginStatus':
          sendResponse(await getOfficialLogin().status());
          break;
        case 'cancelOfficialLogin':
          sendResponse(await getOfficialLogin().cancel());
          break;
        case 'getReleaseBadge':
          sendResponse(await getReleaseBadge(msg));
          break;
        case 'rememberReleaseCollection': {
          const settings = await getSettings();
          const mode = msg.mode === 'bridge' || msg.mode === 'pure' ? msg.mode : settings.mode;
          await NEReleaseBadges.bind(msg.pathname, mode, msg.id, msg.collected);
          sendResponse({ ok: true });
          break;
        }
        case 'api':
          sendResponse(await callApi(msg.path, msg.options || {}));
          break;
        case 'nativeProbe': {
          // 连通性 + 账号验证一起测，弹窗里能直接看到结论
          const ping = await callNative('ping', {});
          if (!ping.ok) { sendResponse({ ok: false, steps: [{ name: 'native host', pass: false, detail: ping.message || '连接失败' }] }); break; }
          const cookie = await readBrowserCookie();
          const hasCookie = cookie.includes('MUSIC_U');
          const steps = [{ name: 'native host', pass: true, detail: '已连接（' + ping.version + '）' }];
          if (!hasCookie) {
            steps.push({ name: '浏览器里的 Cookie', pass: false, detail: '没有 MUSIC_U，先在网易云网页登录' });
            sendResponse({ ok: false, steps }); break;
          }
          const account = await callNative('account', { cookie });
          steps.push({ name: '账号验证', pass: Boolean(account.loggedIn), detail: account.loggedIn ? '登录为 ' + (account.profile && account.profile.nickname) : (account.message || '未通过') });
          sendResponse({ ok: account.loggedIn === true, steps, profile: account.profile || null });
          break;
        }
        case 'openTab':
          await chrome.tabs.create({ url: msg.url, active: msg.active !== false });
          sendResponse({ ok: true });
          break;
        // 手机上普通网页没有工具栏图标，面板里给一个「账号 / 设置」入口。
        case 'openSettings':
          await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') });
          sendResponse({ ok: true });
          break;
        case 'getSettings': {
          const s = await getSettings();
          sendResponse({ bridgeUrl: s.bridgeUrl, playMode: s.playMode, mode: s.mode, androidLinkMode: s.androidLinkMode, musicProvider: s.musicProvider });
          break;
        }
        case 'ping': {
          const s = await getSettings();
          sendResponse({ ok: true, base: s.bridgeUrl, mode: s.mode });
          break;
        }
        default:
          sendResponse({ ok: false, message: '未知消息类型' });
      }
    } catch (err) {
      sendResponse({ ok: false, message: String(err && err.message ? err.message : err) });
    }
  })();
  return true; // 异步 sendResponse
});
