/**
 * 纯扩展版的网易云客户端
 *
 * 没有本地服务时，所有请求从 Service Worker 直接发往 music.163.com。
 * host_permissions 让 SW 不受 CORS 限制，但浏览器仍然不允许 JS 设置 Cookie 头，
 * 所以这里用了三层：
 *   1. 把登录 Cookie 用 chrome.cookies.set 写回浏览器（SameSite=None），
 *      让 fetch 的 credentials:'include' 自动带上；
 *   2. 再用 declarativeNetRequest 强制改写 cookie / referer / origin 头（兜底）；
 *   3. Cookie 本身靠 webRequest.onHeadersReceived 从 Set-Cookie 里截获，
 *      截不到就从 chrome.cookies 里捡浏览器自己存下的。
 * 哪一层生效可以在弹窗的「自检」里看到。
 */
(function () {
  'use strict';

  const ORIGIN = 'https://music.163.com';
  const COOKIE_KEY = 'ne_cookies';
  const COLLECT_KEY = 'ne_collected';
  const LOGOUT_KEY = 'ne_logged_out';
  const RULE_ID = 9001;
  const QR_RULE_ID = 9002;
  const QR_DIAGNOSTIC_KEY = 'ne_qr_diagnostic';

  let jar = null;
  let jarLoading = null;
  let cookieWrites = Promise.resolve();
  let ruleWrites = Promise.resolve();
  let collectWriteQueue = Promise.resolve();
  let rulesState = 'unknown';
  let qrDiagnostic = null;
  let lastCookieReadError = null; // 读浏览器 Cookie 失败时留着，给自检用

  async function recordQrDiagnostic(update) {
    // 只保存阶段和数字状态码，不保存二维码 key、Cookie 值或完整响应。
    const prior = qrDiagnostic || (await chrome.storage.local.get(QR_DIAGNOSTIC_KEY))[QR_DIAGNOSTIC_KEY] || {};
    qrDiagnostic = Object.assign({}, prior, update, {
      qrType: NESessionCookie.QR_TYPE, // 以前这里写死 3，自检永远显示 type=3
      qrHost: NESessionCookie.QR_ORIGIN.replace(/^https?:\/\//, ''),
      at: Date.now(),
    });
    await chrome.storage.local.set({ [QR_DIAGNOSTIC_KEY]: qrDiagnostic });
  }

  // ------------------------------------------------------------ Cookie 罐
  async function getJar() {
    if (jar) return jar;
    if (!jarLoading) jarLoading = chrome.storage.local.get(COOKIE_KEY).then((data) => {
      jar = data[COOKIE_KEY] || {};
      return jar;
    }).finally(() => { jarLoading = null; });
    return jarLoading;
  }

  function cookieHeader(j) {
    return Object.keys(j).map((k) => k + '=' + j[k]).join('; ');
  }

  function updateJar(change) {
    // 先排队，再做任何异步读取；扫码响应的多个 Set-Cookie 不会互相覆盖。
    const pending = cookieWrites.then(async () => {
      const current = Object.assign({}, await getJar());
      const next = await change(current);
      jar = next;
      await chrome.storage.local.set({ [COOKIE_KEY]: next });
      await refreshRules();
      return next;
    });
    cookieWrites = pending.catch(() => {});
    return pending;
  }

  // 把 jar 里的 Cookie 写进浏览器，SameSite=None 才能跨站发给 music.163.com
  async function syncToBrowser(j) {
    const names = Object.keys(j);
    for (const name of names) {
      try {
        await chrome.cookies.set({
          url: ORIGIN + '/',
          name,
          value: j[name],
          domain: '.music.163.com',
          path: '/',
          secure: true,
          httpOnly: true,
          sameSite: 'no_restriction',
          expirationDate: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 180,
        });
      } catch (err) {
        console.warn('[netease] cookies.set 失败:', name, err.message);
      }
    }
  }

  // 只读取能用于官网的 Cookie；不能混入兄弟站点、其他分区或其他存储区。
  async function readBrowserCookies() {
    const seen = new Map(), errors = [];
    const take = list => {
      for (const c of list || []) {
        const domain = String(c.domain || '').replace(/^\./, '').toLowerCase();
        if (domain !== 'music.163.com' && domain !== '163.com') continue;
        if (c.partitionKey || (c.path && c.path !== '/')) continue;
        if (!c.value || (c.expirationDate && c.expirationDate <= Date.now() / 1000)) continue;
        // 域名越具体优先级越高；不以 storeId 是否存在决定凭据新旧。
        const prior = seen.get(c.name);
        if (!prior || domain === 'music.163.com' && String(prior.domain).replace(/^\./, '') !== domain) seen.set(c.name, c);
      }
    };
    for (const query of [{ url: ORIGIN + '/' }, { domain: 'music.163.com' }, { domain: '163.com' }]) {
      try { take(await chrome.cookies.getAll(query)); }
      catch (err) { errors.push(String(err?.message || err)); }
    }
    lastCookieReadError = errors.length === 3 ? errors.join('；') : null;
    return Array.from(seen.values());
  }

  async function adoptBrowserCookies(preferBrowser = false) {
    // 主动退出后不再从浏览器导入，否则自检之类的调用会把它又灌回来
    if (await isManuallyLoggedOut()) return getJar();
    return updateJar(async (next) => {
      // 浏览器是网页登录的来源；导入过程不修改官网 Cookie 的值、域名或属性。
      try {
        // 必须在已有 Cookie 写入完成后再读浏览器，不能预读旧快照。
        const list = await readBrowserCookies();
        for (const c of list || []) {
          if (c.value && (preferBrowser || !next[c.name])) {
            next[c.name] = c.value;
          }
        }
      } catch (err) {
        // 以前这里静默吞掉，导致「读失败」和「读到空」长得一模一样。
        lastCookieReadError = String(err && err.message ? err.message : err);
      }
      // 只更新扩展自己的 Cookie 罐与规则，不回写官网 Cookie。
      return next;
    });
  }

  function clearJar() {
    return updateJar(async () => {
      await setManuallyLoggedOut(true);
      await globalThis.NEWebSession?.reset();
      try {
        const list = await chrome.cookies.getAll({ url: ORIGIN + '/' });
        for (const c of list) {
          await chrome.cookies.remove({ url: ORIGIN + c.path, name: c.name });
        }
      } catch (_) { /* 忽略 */ }
      return {};
    });
  }

  // -------------------------------------------------- DNR：强制改写请求头
  function refreshRules() {
    const pending = ruleWrites.then(applyRules);
    ruleWrites = pending.catch(() => {});
    return pending;
  }

  async function applyRules() {
    const j = await getJar();
    const cookieValue = cookieHeader(j);

    // 照官网 XHR 的请求头改：Referer 指回官网，Origin 也不能是扩展自己的。
    // 扩展发出的 POST 会被 Chrome 自动加 Origin: chrome-extension://…，
    // 这个头任何正常客户端都不会有，风控容易据此判成伪造请求（8821）。
    // 同理 Sec-Fetch-* 也要写成 same-origin：扩展 Service Worker 发出的请求
    // 默认带 sec-fetch-site: none，风控一眼就能认出「不是网页发的」，
    // 表现就是扫码 8821、账号接口只回 profile:null。
    const baseHeaders = [
      { header: 'referer', operation: 'set', value: ORIGIN + '/' },
      { header: 'origin', operation: 'set', value: ORIGIN },
      { header: 'sec-fetch-site', operation: 'set', value: 'same-origin' },
      { header: 'sec-fetch-mode', operation: 'set', value: 'cors' },
      { header: 'sec-fetch-dest', operation: 'set', value: 'empty' },
    ];
    if (cookieValue) baseHeaders.push({ header: 'cookie', operation: 'set', value: cookieValue });

    const condition = { urlFilter: '||music.163.com/',
      initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] };

    // 二维码请求只剥掉登录态，保留 NMTID / __csrf 这类匿名 Cookie。
    const anonJar = {};
    for (const [name, value] of Object.entries(j)) {
      if (!/^MUSIC_(U|A|A_T|R_T|SNS)$/.test(name)) anonJar[name] = value;
    }
    const anonCookie = cookieHeader(anonJar);
    const qrRule = {
      id: QR_RULE_ID, priority: 2,
      action: { type: 'modifyHeaders',
        requestHeaders: [anonCookie
          ? { header: 'cookie', operation: 'set', value: anonCookie }
          : { header: 'cookie', operation: 'remove' }] },
      condition: { regexFilter: '^https://(interface\\.)?music\\.163\\.com/(api|weapi)/login/qrcode/(unikey|client/login)(\\?|$)',
        initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] },
    };

    const install = async (requestHeaders, state) => {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [RULE_ID, QR_RULE_ID],
        addRules: [
          { id: RULE_ID, priority: 1,
            action: { type: 'modifyHeaders', requestHeaders }, condition },
          qrRule,
        ],
      });
      rulesState = state;
      return rulesState;
    };

    // 逐级退让：全都改 -> 不改 Sec-Fetch -> 只改 Cookie -> 放弃
    const withoutSecFetch = baseHeaders.filter((h) => !h.header.startsWith('sec-fetch-'));
    try {
      return await install(baseHeaders, 'full');
    } catch (err) {
      try {
        return await install(withoutSecFetch, 'full: 不支持改 Sec-Fetch');
      } catch (err2) {
        try {
          return await install(withoutSecFetch.filter((h) => h.header === 'cookie'), 'partial: 只能改 Cookie');
        } catch (err3) {
          rulesState = 'off: ' + err3.message;
          return rulesState;
        }
      }
    }
  }

  // ------------------------------------------------------------ 请求层
  async function request(url, opts) {
    await cookieWrites;
    if (rulesState === 'unknown') await refreshRules();
    const options = opts || {};
    if (globalThis.NEWebSession) {
      const web = await globalThis.NEWebSession.request(url, options);
      if (web) return web;
    }
    const init = { method: options.method || 'GET', credentials: 'include', cache: 'no-store', headers: {} };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(10000);
    if (options.form) {
      init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
      init.body = new URLSearchParams(options.form).toString();
    }
    try {
      const res = await fetch(url, init);
      const text = await res.text();
      // onHeadersReceived 已同步把任务排进 cookieWrites；读账号前等落盘、
      // 浏览器写入和 DNR 更新结束，不能只等 fetch 的响应正文。
      await cookieWrites;
      let json = null;
      try { json = JSON.parse(text); } catch (_) { /* 非 JSON */ }
      return { status: res.status, json, text, retryAfter: res.headers?.get?.('retry-after') };
    } catch (err) {
      return {
        networkError: true,
        message: '请求没能发出去：' + (err && err.message ? err.message : err),
      };
    }
  }

  async function weapi(pathname, payload) {
    await cookieWrites;
    const j = await getJar();
    if (globalThis.NEWebSession) {
      const web = await globalThis.NEWebSession.request(ORIGIN + '/weapi' + pathname, { method: 'POST', payload });
      if (web) return web;
    }
    const form = await NEWeapi.weapiForm(payload);
    const csrf = pathname.startsWith('/login/qrcode/') ? '' : j.__csrf || '';
    const url = ORIGIN + '/weapi' + pathname + '?csrf_token=' + encodeURIComponent(csrf);
    return request(url, { method: 'POST', form });
  }

  // ------------------------------------------------------------ 业务接口
  function mapProfile(p) {
    return { userId: p.userId, nickname: p.nickname, avatar: p.avatarUrl || '', vipType: p.vipType };
  }

  function searchOptions() {
    return { request, weapi, scope: 'pure', storage: chrome.storage.local };
  }

  // 用户主动退出后，不要再偷偷从浏览器里把会话接管回来
  async function isManuallyLoggedOut() {
    try { return Boolean((await chrome.storage.local.get(LOGOUT_KEY))[LOGOUT_KEY]); }
    catch (_) { return false; }
  }

  async function setManuallyLoggedOut(value) {
    try {
      if (value) await chrome.storage.local.set({ [LOGOUT_KEY]: true });
      else await chrome.storage.local.remove(LOGOUT_KEY);
    } catch (_) { /* 忽略 */ }
  }

  async function hasSession() {
    if (await isManuallyLoggedOut()) return false;
    if (globalThis.NEWebSession && await globalThis.NEWebSession.account()) return true;
    const j = await getJar();
    if (j.MUSIC_U) return true;
    if (await isManuallyLoggedOut()) return false;
    const adopted = await adoptBrowserCookies();
    return Boolean(adopted.MUSIC_U);
  }

  // 只暴露「长度 + 前 4 位」，用来判断两份凭据是不是同一份，绝不打印完整值
  function credentialHint(value) {
    const v = String(value || '');
    return v ? v.length + '位·' + v.slice(0, 4) + '...' : '无';
  }

  function describeAttempt(status, codeValue) {
    if (!status && codeValue === null) return '请求失败';
    return 'HTTP ' + (status || 0) + '/code ' + (codeValue === null ? '非JSON' : codeValue);
  }

  // 两个账号接口都问一遍，结果给 fetchProfile 和自检共用
  async function verifyAccount() {
    if (await isManuallyLoggedOut()) return { profile: null };
    if (globalThis.NEWebSession) {
      const web = await globalThis.NEWebSession.account();
      if (web) return { profile: mapProfile(web), via: '官网同源连接' };
    }
    const j = await getJar();
    if (!j.MUSIC_U) return { profile: null };
    const w = await weapi('/w/nuser/account/get', { csrf_token: j.__csrf || '' });
    const weapiCode = w.json ? Number(w.json.code ?? 0) : null;
    const weapiStatus = w.networkError ? 0 : w.status;
    if (Number(w.json?.profile?.userId) > 0) {
      return { profile: mapProfile(w.json.profile), via: 'weapi', weapiCode, weapiStatus };
    }
    const a = await request(ORIGIN + '/api/nuser/account/get');
    const apiCode = a.json ? Number(a.json.code ?? 0) : null;
    const apiStatus = a.networkError ? 0 : a.status;
    if (Number(a.json?.profile?.userId) > 0) {
      return { profile: mapProfile(a.json.profile), via: 'api', weapiCode, weapiStatus, apiCode, apiStatus };
    }
    return {
      profile: null,
      via: null,
      networkError: Boolean(w.networkError && a.networkError),
      message: (a.networkError && a.message) || (w.networkError && w.message) || '',
      weapiCode, weapiStatus, apiCode, apiStatus,
    };
  }

  // 本地存的 MUSIC_U 被服务器拒了，而浏览器里那份是新的 -> 换成浏览器那份
  async function healSessionFromBrowser() {
    if (await isManuallyLoggedOut()) return false;
    let browserU = null;
    try {
      const list = await readBrowserCookies();
      const hit = (list || []).find((c) => c.name === 'MUSIC_U' && c.value);
      browserU = hit ? hit.value : null;
    } catch (err) {
      lastCookieReadError = String(err && err.message ? err.message : err);
      return false;
    }
    if (!browserU) return false;
    if (browserU === (await getJar()).MUSIC_U) return false;  // 同一份，换了也没用
    await adoptBrowserCookies(true);   // updateJar 内部会顺带刷新改写规则
    return true;
  }

  async function fetchProfile() {
    if (await isManuallyLoggedOut()) return null;
    if (!(await getJar()).MUSIC_U) await adoptBrowserCookies();
    let check = await verifyAccount();
    if (check.profile) return check.profile;
    if (check.networkError) return null;   // 网络发不出去，不能就此判「没登录」
    if (await healSessionFromBrowser()) {
      check = await verifyAccount();
      if (check.profile) return check.profile;
    }
    return null;
  }

  async function searchAlbums(keyword, limit) {
    const albums = await NESearch.query(keyword, 10, limit, searchOptions());
    return albums.map((a) => ({
      id: a.id,
      name: a.name,
      artist: (a.artist && a.artist.name) || (a.artists || []).map(item => item.name).filter(Boolean).join(' / '),
      artistId: (a.artist && a.artist.id) || null,
      artistNames: (a.artists || (a.artist ? [a.artist] : [])).map(item => item.name).filter(Boolean),
      cover: a.picUrl || a.blurPicUrl || '',
      year: a.publishTime ? new Date(a.publishTime).getFullYear() : null,
      trackCount: a.size || null,
      type: a.type || 'Album',
    }));
  }

  async function searchSongs(keyword, limit) {
    const songs = await NESearch.withSongCovers(await NESearch.query(keyword, 1, limit, searchOptions()), { request });
    return songs.map((s) => ({
      id: s.id,
      name: s.name,
      artist: (s.artists || s.ar || []).map(item => item.name).filter(Boolean).join(' / '),
      artistNames: (s.artists || s.ar || []).map(item => item.name).filter(Boolean),
      artistAliases: (s.artists || s.ar || []).flatMap(item => Array.isArray(item.alias) ? item.alias : []),
      album: (s.album || s.al || {}).name || '',
      cover: (s.album || s.al || {}).picUrl || '',
      duration: s.duration || s.dt || 0,
    }));
  }

  async function artistSearch(keyword, limit) {
    const list = await NESearch.query(keyword, 100, limit, searchOptions());
    return list.map((a) => ({
      id: a.id,
      name: a.name,
      cover: a.picUrl || a.img1v1Url || '',
      alias: (a.alias || []).join(' / '),
      fans: a.fansSize || 0,
      albums: a.albumSize || 0,
      songs: a.musicSize || 0,
    }));
  }

  async function artistDetail(id) {
    const r = await request(ORIGIN + '/api/artist/' + encodeURIComponent(id));
    if (r.networkError) throw r;
    const a = r.json && r.json.artist;
    if (!a) return null;
    return {
      id: a.id,
      name: a.name,
      cover: a.picUrl || a.img1v1Url || '',
      followed: Boolean(a.followed),
      fans: a.fansCount || a.fansSize || 0,
      albums: a.albumSize || 0,
      songs: a.musicSize || 0,
    };
  }

  async function setArtistFollowed(id, want) {
    if (!(await hasSession())) return { ok: false, status: 401, message: '未登录' };
    const j = await getJar();
    const action = want ? 'sub' : 'unsub';
    const attempts = [];

    // 这个接口的参数名换过，id / artistId 都带上
    const enc = await weapi('/artist/' + action, {
      id: String(id),
      artistId: String(id),
      csrf_token: j.__csrf || '',
    });
    if (enc.networkError && enc.via === 'web') return { ok: false, offline: true, message: enc.message };
    attempts.push({ via: 'weapi', code: enc.json && enc.json.code, message: enc.json && enc.json.message });

    if (!enc.json || enc.json.code !== 200) {
      const legacy = await request(
        ORIGIN + '/api/artist/' + action +
        '?id=' + encodeURIComponent(id) +
        '&artistId=' + encodeURIComponent(id) +
        '&csrf_token=' + encodeURIComponent(j.__csrf || ''),
        { method: 'POST' }
      );
      attempts.push({ via: 'api', code: legacy.json && legacy.json.code, message: legacy.json && legacy.json.message });
    }

    if (attempts.some((a) => a.code === 200)) return { ok: true, followed: want };

    const last = attempts[attempts.length - 1] || {};
    const hints = { 301: '登录态失效，重新连接账号试试', '-460': '请求被网易云风控拦截，稍后再试', 400: '参数不被接受，网易云接口可能改了' };
    return {
      ok: false,
      code: last.code || null,
      message: last.message || hints[last.code] || '关注失败',
      attempts,
    };
  }

  async function albumStats(id) {
    // 收藏总数与「当前用户是否收藏」是不同的数据，不能从本地收藏记录推算。
    try {
      const result = await request(ORIGIN + '/api/album/detail/dynamic?id=' + encodeURIComponent(id));
      const data = result.json;
      if (result.status === 200 && data?.code === 200
          && Number.isSafeInteger(data.subCount) && data.subCount >= 0) {
        return { ok: true, count: data.subCount };
      }
    } catch (_) { /* 计数失败不能阻断其他功能 */ }
    return { ok: false, message: '暂时读不到网易云收藏数' };
  }

  async function albumDetail(id) {
    // /api/album/ 这个老接口现在经常直接返回 -462（要求登录），改用 v1
    let json = null;
    const v1 = await request(ORIGIN + '/api/v1/album/' + encodeURIComponent(id));
    if (v1.networkError) throw v1;
    if (v1.json && (v1.json.songs || v1.json.album)) json = v1.json;

    if (!json) {
      const legacy = await request(ORIGIN + '/api/album/' + encodeURIComponent(id));
      if (legacy.json && legacy.json.album) json = legacy.json;
    }
    if (!json) return null;

    const a = json.album || {};
    const songs = json.songs || a.songs || [];
    return {
      id: a.id || Number(id),
      name: a.name || '',
      artist: (a.artist && a.artist.name) || ((a.artists || [])[0] || {}).name || '',
      cover: a.picUrl || '',
      company: a.company || '',
      publishTime: a.publishTime || 0,
      songs: songs.map((s) => ({
        id: s.id,
        name: s.name,
        artist: ((s.ar || s.artists || [])[0] || {}).name || '',
        duration: s.dt || s.duration || 0,
        unavailable: Boolean(s.noCopyrightRcmd) || s.fee === 4,
      })),
    };
  }

  async function getCollected() {
    const data = await chrome.storage.local.get(COLLECT_KEY);
    const ids = data[COLLECT_KEY] && data[COLLECT_KEY].ids;
    return new Set(Array.isArray(ids) ? ids.map(String) : []);
  }

  function rememberCollected(id, want) {
    // 合并并发收藏不同专辑的操作，避免后一次写入丢掉前一次记录。
    const write = collectWriteQueue.then(async () => {
      const set = await getCollected();
      if (want) set.add(String(id)); else set.delete(String(id));
      await chrome.storage.local.set({ [COLLECT_KEY]: { ids: [...set] } });
    });
    collectWriteQueue = write.catch(() => {});
    return write;
  }

  async function setCollected(id, want) {
    if (!(await hasSession())) {
      return { ok: false, status: 401, message: '未登录' };
    }
    const j = await getJar();
    const action = want ? 'sub' : 'unsub';
    const attempts = [];

    const encrypted = await weapi('/album/' + action, { id: String(id), csrf_token: j.__csrf || '' });
    if (encrypted.networkError && encrypted.via === 'web') return { ok: false, offline: true, message: encrypted.message };
    attempts.push({ via: 'weapi', code: encrypted.json && encrypted.json.code, message: encrypted.json && encrypted.json.message });

    if (!encrypted.json || encrypted.json.code !== 200) {
      const legacy = await request(
        ORIGIN + '/api/album/' + action + '?id=' + encodeURIComponent(id) + '&csrf_token=' + encodeURIComponent(j.__csrf || ''),
        { method: 'POST' }
      );
      attempts.push({ via: 'api', code: legacy.json && legacy.json.code, message: legacy.json && legacy.json.message });
    }

    const ok = attempts.some((a) => a.code === 200);
    if (ok) {
      await rememberCollected(id, want);
      return { ok: true, collected: want };
    }

    const last = attempts[attempts.length - 1] || {};
    const hints = { 301: '登录态失效，重新连接账号试试', '-460': '请求被网易云风控拦截，稍后再试', 400: '参数不被接受，网易云接口可能改了' };
    return {
      ok: false,
      status: 200,
      code: last.code || null,
      message: last.message || hints[last.code] || '收藏失败',
      attempts,
    };
  }

  // ------------------------------------------------------------ 扫码登录
  function qrDataUrl(matrix) {
    const n = matrix.length;
    const scale = 6;
    const size = n * scale;
    let path = '';
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        if (matrix[r][c] === '1') path += 'M' + c * scale + ',' + r * scale + 'h' + scale + 'v' + scale + 'h-' + scale + 'z';
      }
    }
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size +
      '" viewBox="0 0 ' + size + ' ' + size + '"><rect width="100%" height="100%" fill="#fff"/>' +
      '<path d="' + path + '" fill="#000"/></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function makeQr(text) {
    // qrcode-generator 由 lib/vendor/qrcode.min.js 引入，挂在 self.qrcode 上
    const qr = self.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const matrix = [];
    for (let r = 0; r < n; r += 1) {
      let row = '';
      for (let c = 0; c < n; c += 1) row += qr.isDark(r, c) ? '1' : '0';
      matrix.push(row);
    }
    return matrix;
  }

  async function loginQrcode() {
    await setManuallyLoggedOut(false); // 用户主动点了扫码，解除退出状态
    await recordQrDiagnostic({ stage: 'requesting', code: 0, source: 'none', hasSession: false });
    // 恢复成唯一端到端成功过的组合：weapi + type=1。
    const r = await weapi('/login/qrcode/unikey', { type: NESessionCookie.QR_TYPE, csrf_token: '' });
    const code = NESessionCookie.status(r.json);
    const key = r.json?.unikey || r.json?.data?.unikey;
    if (r.networkError || code !== 200 || !key) {
      await recordQrDiagnostic({ stage: 'create-failed', code, httpStatus: r.status || 0 });
      return { ok: false, code, message: r.networkError ? r.message : NESessionCookie.message(code) };
    }
    await recordQrDiagnostic({ stage: 'created', code, httpStatus: r.status || 0 });
    const qrurl = ORIGIN + '/login?codekey=' + key;
    let qrimg = null;
    let warning = null;
    try {
      qrimg = qrDataUrl(makeQr(qrurl));
    } catch (err) {
      warning = '二维码生成失败：' + err.message;
    }
    return { ok: true, key, qrurl, qrimg, warning };
  }

  async function checkQrcode(key) {
    const r = await weapi('/login/qrcode/client/login', { key, type: NESessionCookie.QR_TYPE });
    const code = NESessionCookie.status(r.json);
    if (r.networkError) {
      await recordQrDiagnostic({ stage: 'network-failed', code: 0, httpStatus: 0 });
      return { ok: false, offline: true, message: r.message };
    }
    if (code === 803) {
      // 新接口可直接在响应正文返回 cookie，不能仅依赖 Set-Cookie 监听。
      const bodyCookies = NESessionCookie.fromResponse(r.json);
      if (Object.keys(bodyCookies).length) {
        await captureSetCookie(Object.entries(bodyCookies).map(([name, value]) => name + '=' + value));
      }
      await cookieWrites;
      await adoptBrowserCookies();
      await refreshRules();
      const hasSession = Boolean((await getJar()).MUSIC_U);
      await recordQrDiagnostic({ stage: 'confirmed', code, hasSession, httpStatus: r.status || 0,
        source: bodyCookies.MUSIC_U ? 'body' : hasSession ? 'header-or-browser' : 'none' });
      const p = await fetchProfile();
      if (p) {
        await recordQrDiagnostic({ stage: 'verified' });
        return { ok: true, code, loggedIn: true, profile: p };
      }
      return { ok: false, code, loggedIn: false, loginPending: true,
        message: (await getJar()).MUSIC_U
          ? '手机已确认，登录凭据已保存，但账号验证暂未通过，正在重试…'
          : '手机已确认，但尚未收到有效登录凭据，正在重试…' };
    }
    const known = [800, 801, 802].includes(code);
    await recordQrDiagnostic({ stage: known ? 'waiting' : 'rejected', code, httpStatus: r.status || 0 });
    return { ok: known, code, terminal: !known, loggedIn: false, message: NESessionCookie.message(code) };
  }

  // ------------------------------------------------------------ 自检
  async function probe() {
    const out = { ok: true, mode: 'pure', steps: [] };
    const step = (name, pass, detail) => out.steps.push({ name, pass, detail });

    // 1. 网络与 host_permission
    const ping = await request(ORIGIN + '/api/search/get?s=test&type=10&limit=1');
    step('能访问 music.163.com', Boolean(ping.json && ping.json.code === 200),
      ping.networkError ? ping.message : 'HTTP ' + ping.status);

    // 2. DNR 规则是否装上
    try {
      const rules = await chrome.declarativeNetRequest.getSessionRules();
      step('请求头改写规则', rules.length > 0, rulesState);
    } catch (err) {
      step('请求头改写规则', false, err.message);
    }

    // 3. 登录态
    const j = await getJar();
    const adopted = await adoptBrowserCookies();
    const jarU = (adopted && adopted.MUSIC_U) || j.MUSIC_U || '';
    const hasU = Boolean(jarU);
    step('本地保存的 Cookie', hasU,
      hasU ? '有 MUSIC_U（' + credentialHint(jarU) + '）' : '没有，需要登录');

    // 3b. 浏览器里到底有没有：区分「读取失败」和「读到空」
    let browserHasU = false;
    let browserU = '';
    let browserDetail;
    if (lastCookieReadError) {
      browserDetail = '读取失败：' + lastCookieReadError;
    } else {
      try {
        const list = await readBrowserCookies();
        const names = (list || []).map((c) => c.name);
        const hit = (list || []).find((c) => c.name === 'MUSIC_U' && c.value);
        browserU = hit ? hit.value : '';
        browserHasU = Boolean(browserU);
        let same = '';
        if (browserHasU && jarU) {
          same = browserU === jarU ? '，与本地保存的是同一份' : '，与本地保存的不是同一份';
        }
        browserDetail = (browserHasU ? '有 MUSIC_U（' + credentialHint(browserU) + '）' : '没有 MUSIC_U')
          + '（浏览器里共 ' + names.length + ' 个网易云 Cookie' + same + '）';
      } catch (err) {
        browserDetail = '读取失败：' + (err && err.message ? err.message : err);
      }
    }
    step('浏览器里的网页登录态', browserHasU, browserDetail);

    // 4. Cookie 能否真的带上（最关键的一步）
    if (hasU || globalThis.NEWebSession && !(await isManuallyLoggedOut())) {
      let check = await verifyAccount();
      if (check.profile) {
        step('Cookie 被服务器接受', true,
          '登录为 ' + check.profile.nickname + '（' + check.via + '）');
      } else if (check.networkError) {
        step('Cookie 被服务器接受', false, '请求发不出去：' + check.message);
      } else if (await healSessionFromBrowser()) {
        // 本地存的这份服务器不认，但浏览器里有更新的 -> 换过来再验一次
        check = await verifyAccount();
        step('Cookie 被服务器接受', Boolean(check.profile), check.profile
          ? '本地保存的凭据已失效，已自动换成浏览器里的网页登录态，登录为 '
            + check.profile.nickname + '（' + check.via + '）'
          : '换用浏览器里的网页登录态后仍未通过：weapi '
            + describeAttempt(check.weapiStatus, check.weapiCode)
            + '，api ' + describeAttempt(check.apiStatus, check.apiCode)
            + '，请在官网重新登录一次');
      } else {
        const attempts = 'weapi ' + describeAttempt(check.weapiStatus, check.weapiCode)
          + '，api ' + describeAttempt(check.apiStatus, check.apiCode);
        const reason = browserU && browserU === jarU
          ? '（本地与浏览器是同一份凭据；后台请求未验证成功，不能据此认定网页登录已过期）'
          : '（Cookie 可能没带上）';
        step('Cookie 被服务器接受', false, '接口没认出来：' + attempts + reason);
      }
    } else if (browserHasU) {
      step('Cookie 被服务器接受', false,
        '跳过：扩展处于已退出状态，浏览器里其实有登录态，可以点「直接接管」');
    } else {
      step('Cookie 被服务器接受', false, '跳过：还没登录');
    }

    if (globalThis.NEWebSession) step('官网页面连接', globalThis.NEWebSession.active(), globalThis.NEWebSession.diagnostic());

    const diag = (await chrome.storage.local.get(QR_DIAGNOSTIC_KEY))[QR_DIAGNOSTIC_KEY];
    if (diag) {
      const sources = { body: '响应正文', 'header-or-browser': '响应头或浏览器', none: '未取得' };
      const stages = { requesting: '请求二维码', created: '已生成二维码', 'create-failed': '生成失败',
        waiting: '等待扫码或确认', confirmed: '手机已确认，账号待验证', verified: '登录验证通过',
        rejected: '接口拒绝', 'network-failed': '请求失败' };
      const detail = 'type=' + diag.qrType + ' · ' + (diag.qrHost || '未知主机')
        + ' · HTTP ' + (diag.httpStatus || 0) + ' · 状态码 ' + diag.code
        + ' · ' + (stages[diag.stage] || '未知阶段')
        + ' · 凭据来源：' + (sources[diag.source] || '未取得');
      step('最近一次扫码登录', diag.stage === 'verified', detail);
    }

    // 「能连上」和「账号被接受」同时成立才算通过；浏览器有没有 Cookie 只作诊断信息
    const base = out.steps.slice(0, 2).every((s) => s.pass);
    const accepted = out.steps.find((s) => s.name === 'Cookie 被服务器接受');
    out.pass = (base || Boolean(globalThis.NEWebSession?.active())) && Boolean(accepted && accepted.pass);
    return out;
  }

  function playlistService() {
    return NEPlaylists.create({ account: fetchProfile, album: albumDetail,
      call: async (pathname, payload) => {
        const jar = await getJar();
        return weapi(pathname, { ...payload, csrf_token: jar.__csrf || '' });
      },
    });
  }

  function listImportService() {
    return NEListImportService.create({ account: fetchProfile, scope: 'pure',
      call: async (pathname, payload) => {
        const jar = await getJar();
        return weapi(pathname, { ...payload, csrf_token: jar.__csrf || '' });
      },
      store: {
        get: async key => (await chrome.storage.local.get(key))[key],
        set: (key, value) => chrome.storage.local.set({ [key]: value }),
      },
    });
  }

  // ------------------------------------------------------------ 路由
  function migrationService() {
    return NEMigrationService.create({ account: fetchProfile, scope: 'pure',
      call: async (pathname, payload) => {
        const jar = await getJar();
        return weapi(pathname, { ...payload, csrf_token: jar.__csrf || '' });
      },
      store: { get: async key => (await chrome.storage.local.get(key))[key],
        set: (key, value) => chrome.storage.local.set({ [key]: value }) },
    });
  }
  async function handle(pathname, options) {
    const url = new URL('https://placeholder' + pathname);
    const p = url.pathname;
    const q = url.searchParams;
    const opts = options || {};

    try {
      switch (p) {
        case '/': case '/health': {
          const profile = await fetchProfile();
          return { ok: true, mode: 'pure', version: chrome.runtime?.getManifest?.().version || '0.2.38', loggedIn: Boolean(profile), profile, rules: rulesState,
            canCloseWebsite: Boolean(profile && globalThis.NEWebSession?.canClose?.()), sessionMessage: globalThis.NEWebSession?.diagnostic() };
        }
        case '/login/status': {
          const profile = await fetchProfile();
          return { ok: true, loggedIn: Boolean(profile), profile,
            canCloseWebsite: Boolean(profile && globalThis.NEWebSession?.canClose?.()), sessionMessage: globalThis.NEWebSession?.diagnostic() };
        }
        case '/login/qrcode':
          return loginQrcode();
        case '/login/qrcode/check': {
          const key = q.get('key');
          if (!key) return { ok: false, message: '缺少 key' };
          return checkQrcode(key);
        }
        case '/login/adopt': {
          await setManuallyLoggedOut(false);
          // 先如实报告浏览器里到底有什么，再决定能不能接管。
          const list = await readBrowserCookies();
          const browser = {
            total: list.length,
            hasMusicU: list.some((c) => c.name === 'MUSIC_U' && c.value),
            names: Array.from(new Set(list.map((c) => c.name))).slice(0, 12),
            detail: list.slice(0, 12).map((c) =>
              c.name + ' @ ' + c.domain + c.path + (c.storeId ? ' [' + c.storeId + ']' : '')),
            error: lastCookieReadError,
          };
          const j = await adoptBrowserCookies(true);
          // 显式连接允许尝试后台会话；该标记本身不代表登录成功。
          // 安卓包没有 offscreen 权限，调用会直接抛错，跳过即可（官网会话仍然可用）。
          if (!globalThis.NEPlatform?.isAndroid) await globalThis.NEOffscreenSession?.enable();
          await refreshRules();
          const profile = await fetchProfile();
          return { ok: Boolean(profile), loggedIn: Boolean(profile), profile, browser, cookies: Object.keys(j), canCloseWebsite: Boolean(profile && globalThis.NEWebSession?.canClose?.()),
            sessionMessage: globalThis.NEWebSession?.diagnostic(),
            message: globalThis.NEWebSession?.diagnostic() || '后台账号接口未验证成功，请打开已登录的网易云官网页面后重试。' };
        }
        case '/logout':
          await clearJar();
          await refreshRules();
          return { ok: true };
        case '/search/album': {
          const kw = (q.get('q') || '').trim();
          if (!kw) return { ok: false, message: '缺少搜索词' };
          const albums = await searchAlbums(kw, Math.min(Number(q.get('limit') || 6), 30));
          const set = await getCollected();
          return { ok: true, albums: albums.map((album) => Object.assign({}, album, {
            collected: set.has(String(album.id)),
          })) };
        }
        case '/search/song': {
          const kw = (q.get('q') || '').trim();
          if (!kw) return { ok: false, message: '缺少搜索词' };
          const songs = await searchSongs(kw, Math.min(Number(q.get('limit') || 10), 30));
          return { ok: true, songs };
        }
        case '/playlist/migrate/status':
          return await migrationService().status(q.get('requestId'));
        case '/author/status':
        case '/author/follow': {
          if (p.endsWith('/follow') && opts.method !== 'POST') return { ok: false, message: '关注需要 POST 请求' };
          const service = NEAuthor.create({ account: fetchProfile, scope: 'pure',
            call: async (pathname, payload) => { const jar = await getJar(); return weapi(pathname, { ...payload, csrf_token: jar.__csrf || '' }); } });
          return p.endsWith('/follow') ? await service.follow(opts.body) : await service.status();
        }
        case '/playlist/migrate/submit':
        case '/playlist/migrate/attach': {
          if (opts.method !== 'POST') return { ok: false, message: '批量迁移需要 POST 请求' };
          const service = migrationService();
          return p.endsWith('/submit') ? await service.submit(opts.body) : await service.attach(opts.body);
        }
        case '/playlist/import/status':
          return await listImportService().status(q.get('jobId'));
        case '/playlist/import/prepare':
        case '/playlist/import/step':
        case '/playlist/import/attach': {
          if (opts.method !== 'POST') return { ok: false, message: '导入歌单需要 POST 请求' };
          const service = listImportService();
          if (p.endsWith('/prepare')) return await service.prepare(opts.body);
          if (p.endsWith('/attach')) return await service.attach(opts.body || {});
          return await service.step(opts.body?.jobId);
        }
        case '/playlists':
          return await playlistService().list(q);
        case '/playlist/create':
          if (opts.method !== 'POST') return { ok: false, message: '创建歌单需要 POST 请求' };
          return await playlistService().createPlaylist(opts.body);
        case '/playlist/add':
          if (opts.method !== 'POST') return { ok: false, message: '加入歌单需要 POST 请求' };
          return await playlistService().add(opts.body);
        case '/album/comments/count':
          return await NEAlbumComments.count(q, request);
        case '/album/comments':
          return await NEAlbumComments.page(q, async (pathname, payload) => {
            const jar = await getJar();
            return weapi(pathname, { ...payload, csrf_token: jar.__csrf || '' });
          });
        case '/album/stats': {
          const id = q.get('id');
          if (!/^[1-9]\d*$/.test(id || '')) return { ok: false, message: '专辑 ID 无效' };
          return albumStats(id);
        }
        case '/album/detail': {
          const id = q.get('id');
          if (!id) return { ok: false, message: '缺少 id' };
          const album = await albumDetail(id);
          if (!album) return { ok: false, message: '专辑不存在' };
          const set = await getCollected();
          return { ok: true, album, collected: set.has(String(id)) };
        }
        case '/album/collect':
          return setCollected(opts.body && opts.body.id ? opts.body.id : q.get('id'), true);
        case '/album/uncollect':
          return setCollected(opts.body && opts.body.id ? opts.body.id : q.get('id'), false);
        case '/search/artist': {
          const kw = (q.get('q') || '').trim();
          if (!kw) return { ok: false, message: '缺少搜索词' };
          const artists = await artistSearch(kw, Math.min(Number(q.get('limit') || 6), 30));
          return { ok: true, artists };
        }
        case '/artist/detail': {
          const id = q.get('id');
          if (!id) return { ok: false, message: '缺少 id' };
          const artist = await artistDetail(id);
          if (!artist) return { ok: false, message: '艺人不存在' };
          return { ok: true, artist };
        }
        case '/artist/follow':
          return setArtistFollowed(opts.body && opts.body.id ? opts.body.id : q.get('id'), true);
        case '/artist/unfollow':
          return setArtistFollowed(opts.body && opts.body.id ? opts.body.id : q.get('id'), false);
        case '/search/diagnostic':
          return NESearch.diagnostic(searchOptions());
        case '/probe':
          return probe();
        default:
          return { ok: false, message: '未知接口 ' + p };
      }
    } catch (err) {
      if (err?.rateLimited) return { ok: false, rateLimited: true, retryAt: err.retryAt, code: err.code, message: err.message };
      if (err && err.networkError) {
        return { ok: false, offline: true, message: err.message };
      }
      return { ok: false, message: String(err && err.message ? err.message : err) };
    }
  }

  // 给 background 用的 Cookie 截获入口
  function captureSetCookie(values) {
    if (!values || !values.length) return Promise.resolve();
    return updateJar(async (next) => {
      for (const raw of values) {
        const first = String(raw).split(';')[0];
        const eq = first.indexOf('=');
        if (eq < 1) continue;
        const name = first.slice(0, eq).trim();
        const value = first.slice(eq + 1).trim();
        const expired = /;\s*max-age\s*=\s*0(?:\s*;|\s*$)/i.test(raw);
        if (!value || expired) {
          delete next[name];
          try { await chrome.cookies.remove({ url: ORIGIN + '/', name }); } catch (_) {}
        } else next[name] = value;
      }
      await syncToBrowser(next);
      return next;
    });
  }

  async function init() {
    await getJar();
    if (!(await isManuallyLoggedOut())) await adoptBrowserCookies();
    await refreshRules();
  }

  self.NEClient = { handle, captureSetCookie, init, probe };
})();
