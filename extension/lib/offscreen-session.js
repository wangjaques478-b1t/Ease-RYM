'use strict';
// 一个只载入账号 JSON 的内部框架提供同源请求环境，不创建浏览器标签页。
// 登录许可可持久化；账号资料必须每次由服务端验证，绝不以缓存资料冒充登录。
(() => {
  const ORIGIN = 'https://music.163.com';
  const KEY = 'ne_background_session_v1';
  const CREDENTIAL_KEY = 'ne_background_credential_v1';
  const SCOPE_KEY = 'ne_background_cookie_scope_v1';
  const PATH = 'offscreen.html';
  const COOKIE_RULE = 9010, FRAME_RULE = 9011;
  const COOKIE_NAMES = new Set(['MUSIC_U', '__csrf', 'MUSIC_A', 'MUSIC_A_T', 'MUSIC_R_T', 'MUSIC_SNS', 'NMTID', '__remember_me']);
  let preparing = null, nonce = null, active = false, generation = 0;
  let detail = '后台会话尚未连接';
  let cookieReadDetail = '';
  const captures = new Map();
  let captureWrites = Promise.resolve();
  const supported = () => Boolean(chrome.offscreen?.createDocument && chrome.runtime?.getContexts);
  const allowed = url => url.origin === ORIGIN && !url.username && !url.password
    && /^\/(?:api|weapi)\//.test(url.pathname)
    && !/^\/(?:api|weapi)\/(?:login|logout)(?:\/|$)/.test(url.pathname);

  async function enabled() {
    const s = await chrome.storage.local.get([KEY, 'ne_logged_out']);
    return s[KEY] === true && !s.ne_logged_out;
  }
  async function rememberScope(tabId) {
    const scope = {};
    try {
      const stores = await chrome.cookies.getAllCookieStores?.();
      const own = stores?.find(store => store.tabIds.includes(tabId));
      if (own) scope.storeId = own.id;
    } catch (_) {}
    try {
      const result = await chrome.cookies.getPartitionKey?.({ tabId, frameId: 0 });
      if (result?.partitionKey) scope.partitionKey = result.partitionKey;
    } catch (_) {}
    await chrome.storage.local.set({ [SCOPE_KEY]: scope });
  }
  function beginCapture(tabId) {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
    captures.set(token, { tabId, generation, expiresAt: Date.now() + 30000 });
    return token;
  }
  function duplicateCookieNames(header) {
    const seen = new Set(), duplicates = [];
    for (const part of String(header || '').split(';')) {
      const name = part.split('=')[0].trim().toLowerCase();
      if (!name) continue;
      if (seen.has(name) && !duplicates.includes(name)) duplicates.push(name);
      seen.add(name);
    }
    return duplicates;
  }
  function staleSnapshot(header, jar) {
    // Cookie API 读不到时无法判断新旧，保留快照。
    // 快照本身没带 __csrf 时也不换罐：那份头来自已核验的会话，不能拿别人的令牌拼进去。
    if (!jar.MUSIC_U || !jar.__csrf) return false;
    const csrf = /(?:^|;\s*)__csrf=([^;]*)/.exec(String(header || ''))?.[1];
    return Boolean(csrf) && csrf !== jar.__csrf;
  }
  function captureRequestHeaders(details) {
    let url;
    try { url = new URL(details.url); } catch (_) { return; }
    const token = url.searchParams.get('_rym_login_capture');
    const capture = captures.get(token);
    if (!capture || capture.expiresAt < Date.now() || capture.generation !== generation
      || capture.tabId !== details.tabId || details.initiator !== ORIGIN || url.origin !== ORIGIN
      || !['/api/nuser/account/get', '/weapi/w/nuser/account/get'].includes(url.pathname)) return;
    const header = (details.requestHeaders || []).filter(h => h.name.toLowerCase() === 'cookie')
      .map(h => h.value || '').filter(Boolean).join('; ');
    // 只观察本次真实账号验证请求，不记录日志，不向弹窗传递凭据。
    // 同名 Cookie 并存时（例如 __csrf 在 music.163.com 与 .music.163.com 各一份），
    // 请求头会带上两个不同值：服务端按其中一个校验 CSRF，另一个就成了 illegal request。
    // 这种头一旦存成 7 天凭据，即使网页侧修好，插件也会一直重放坏值并返回 403。
    if (header && !/[\r\n\x00]/.test(header) && !duplicateCookieNames(header).length) capture.header = header;
  }
  function acceptCapture(token, profile) {
    const capture = captures.get(token); captures.delete(token);
    const task = captureWrites.then(async () => {
      if (!capture || capture.generation !== generation || capture.expiresAt < Date.now() || !(Number(profile?.userId) > 0)) return;
      await rememberScope(capture.tabId);
      if (capture.generation !== generation) return;
      if (!capture.header) {
        const prior = (await chrome.storage.local.get(CREDENTIAL_KEY))[CREDENTIAL_KEY];
        if (prior && prior.userId !== Number(profile.userId)) await chrome.storage.local.remove(CREDENTIAL_KEY);
      }
      if (capture.generation !== generation) return;
      if (capture.header) await chrome.storage.local.set({ [CREDENTIAL_KEY]: {
        header: capture.header, userId: Number(profile.userId), expiresAt: Date.now() + 7 * 86400000,
      } });
    });
    captureWrites = task.catch(() => {});
    return task;
  }
  async function cookies() {
    const found = new Map();
    const data = await chrome.storage.local.get(SCOPE_KEY);
    const scope = data[SCOPE_KEY] || {};
    const queries = [{ url: ORIGIN + '/' }, { url: ORIGIN + '/api/nuser/account/get' },
      { url: ORIGIN + '/weapi/w/nuser/account/get' }, { domain: 'music.163.com' }, { domain: '163.com' }];
    // 只查询已验证官网所在的分区；不枚举其他站点或无痕窗口的凭据。
    const partitionKeys = scope.partitionKey ? [scope.partitionKey]
      : [{ topLevelSite: ORIGIN }, { topLevelSite: 'https://163.com' }];
    let successes = 0, failures = 0;
    for (const partitionKey of [undefined, ...partitionKeys]) for (const query of queries) {
      try {
        const list = await chrome.cookies.getAll({ ...query, ...(scope.storeId ? { storeId: scope.storeId } : {}),
          ...(partitionKey ? { partitionKey } : {}) });
        successes++;
        for (const c of list) {
          const domain = String(c.domain || '').replace(/^\./, '').toLowerCase();
          if (!COOKIE_NAMES.has(c.name) || !c.value || !['music.163.com', '163.com'].includes(domain)
            || c.path && !['/', '/api', '/api/', '/weapi', '/weapi/'].includes(c.path)
            || c.expirationDate && c.expirationDate <= Date.now() / 1000) continue;
          if (scope.storeId && c.storeId && c.storeId !== scope.storeId) continue;
          if (c.partitionKey && (!partitionKey || c.partitionKey.topLevelSite !== partitionKey.topLevelSite)) continue;
          const prior = found.get(c.name);
          if (!prior || c.partitionKey && !prior.partitionKey
            || Boolean(c.partitionKey) === Boolean(prior.partitionKey) && domain === 'music.163.com'
              && String(prior.domain).replace(/^\./, '') !== domain) found.set(c.name, c);
        }
      } catch (_) { failures++; }
    }
    cookieReadDetail = '浏览器凭据 ' + found.size + ' 项' + (!successes && failures ? '，Cookie 读取受限' : '');
    return Object.fromEntries(Array.from(found, ([name, c]) => [name, c.value]));
  }
  async function installRules(jar, token, capturedHeader) {
    const header = capturedHeader || (Object.keys(jar).some(name => /^MUSIC_/.test(name))
      ? Object.entries(jar).map(([name, value]) => name + '=' + value).join('; ') : '');
    // 只匹配本扩展随机标记的内部请求，不改写用户的官网页面或其他框架。
    const regex = '^https://music\\.163\\.com/(api|weapi)/.*[?&]_rym_session_nonce=' + token + '(&|$)';
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [COOKIE_RULE, FRAME_RULE],
      addRules: [
        ...(header ? [{ id: COOKIE_RULE, priority: 3, action: { type: 'modifyHeaders', requestHeaders: [
          { header: 'cookie', operation: 'set', value: header }] },
          condition: { regexFilter: regex, initiatorDomains: [chrome.runtime.id, 'music.163.com'],
            resourceTypes: ['xmlhttprequest', 'sub_frame'] } }] : []),
        // 内部框架只加载此 JSON 接口。其响应不会执行网站脚本，不放宽正常网页的嵌入策略。
        { id: FRAME_RULE, priority: 3, action: { type: 'modifyHeaders', responseHeaders: [
          { header: 'x-frame-options', operation: 'remove' },
          { header: 'content-security-policy', operation: 'remove' },
          { header: 'content-type', operation: 'set', value: 'text/plain; charset=utf-8' },
        ] }, condition: { regexFilter: '^https://music\\.163\\.com/api/nuser/account/get\\?_rym_session_nonce=' + token + '$',
          initiatorDomains: [chrome.runtime.id], resourceTypes: ['sub_frame'] } },
      ],
    });
  }
  const send = message => chrome.runtime.sendMessage({ ...message, target: 'ne-offscreen' });
  async function prepare() {
    if (preparing) return preparing;
    const epoch = generation;
    preparing = (async () => {
      if (!supported()) throw Error('后台会话需要 Chrome / Edge 116 或更新版本，并允许 offscreen 权限。');
      if (!(await enabled())) return null;
      const jar = await cookies();
      // Cookie API 读不到并不代表浏览器没有会话：不阻断内部框架，也不移除自动携带的 Cookie。
      const saved = (await chrome.storage.local.get(CREDENTIAL_KEY))[CREDENTIAL_KEY];
      let captured = saved?.expiresAt > Date.now() ? saved : null;
      if (saved && !captured) await chrome.storage.local.remove(CREDENTIAL_KEY);
      // 快照只拍在验证成功那一刻，用户之后重新登录、退出或清理 Cookie 都不会更新它。
      // 网页会话读得到时以网页为准：重放旧 __csrf 会被服务端当成非法请求（403）。
      if (captured && (duplicateCookieNames(captured.header).length || staleSnapshot(captured.header, jar))) {
        await chrome.storage.local.remove(CREDENTIAL_KEY);
        captured = null;
      }
      cookieReadDetail += captured ? '，使用已验证的网页请求会话' : '，尝试浏览器现有会话';
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL(PATH)] });
      if (!contexts.length) {
        nonce = null;
        await chrome.offscreen.createDocument({ url: PATH, reasons: ['IFRAME_SCRIPTING'],
          justification: '在官网登录标签页关闭后，通过内部同源框架处理账号验证、收藏和关注，不打开可见标签页。' });
      }
      if (epoch !== generation) return null;
      if (!nonce) nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
      await installRules(jar, nonce, captured?.header);
      if (epoch !== generation) return null;
      const ready = await send({ operation: 'init', nonce, frameUrl: ORIGIN + '/api/nuser/account/get?_rym_session_nonce=' + nonce });
      if (!ready?.ok) throw Error(ready?.message || '后台会话框架未就绪，请检查扩展权限后重试。');
      if (epoch !== generation) return null;
      const capturedCsrf = /(?:^|;\s*)__csrf=([^;]*)/.exec(captured?.header || '')?.[1];
      return { nonce, csrf: captured ? capturedCsrf || '' : jar.__csrf || '' };
    })().catch(err => {
      active = false; detail = err.message || '后台会话无法初始化'; return null;
    }).finally(() => { preparing = null; });
    return preparing;
  }
  async function perform(url, options = {}) {
    const context = await prepare();
    if (!context) return { unavailable: true, message: detail };
    try {
      return await send({ operation: 'request', spec: { url, method: options.method, form: options.form,
        payload: options.payload, ...context } }) || { networkError: true, via: 'background-web', message: '后台会话没有响应。' };
    } catch (_) {
      active = false; detail = '后台会话已中断，请重新检测账号后重试。';
      return { networkError: true, via: 'background-web', message: detail };
    }
  }
  async function account() {
    if (!(await enabled())) return null;
    const epoch = generation;
    let result = await perform(ORIGIN + '/api/nuser/account/get');
    if (result.unavailable) return null;
    if (!Number(result.json?.profile?.userId)) result = await perform(ORIGIN + '/weapi/w/nuser/account/get', { method: 'POST', payload: {} });
    if (epoch !== generation) return null;
    // 只有明确的匿名/未登录响应才丢弃旧快照并重新验证，网络失败不抹除凭据。
    if (result.status === 200 && [200, 301].includes(Number(result.json?.code)) && !Number(result.json?.profile?.userId)
      && (await chrome.storage.local.get(CREDENTIAL_KEY))[CREDENTIAL_KEY]) {
      await chrome.storage.local.remove(CREDENTIAL_KEY);
      result = await perform(ORIGIN + '/api/nuser/account/get');
      if (epoch !== generation) return null;
    }
    active = result.status === 200 && Number(result.json?.code) === 200 && Number(result.json?.profile?.userId) > 0;
    detail = active ? '后台会话已验证，可以关闭网易云官网标签页。'
      : result.message || '后台账号验证未通过（HTTP ' + (result.status || 0) + '/code ' + (result.json?.code ?? '非JSON')
        + '；' + cookieReadDetail + '），请保持官网打开并点「检测已登录的账号」以重新读取实际会话。';
    return active ? result.json.profile : null;
  }
  async function request(url, options = {}) {
    if (!active || !allowed(new URL(url))) return null;
    const result = await perform(url, options);
    // 在途写操作失败后不换一份会话重试，避免重复操作或作用于错误账号。
    if (result.unavailable) return { networkError: true, via: 'web', message: result.message };
    return { ...result, via: 'web' };
  }
  async function disable() {
    generation++; active = false; nonce = null; captures.clear();
    await captureWrites;
    await chrome.storage.local.remove([KEY, CREDENTIAL_KEY, SCOPE_KEY]);
    if (preparing) await preparing;
    try { await chrome.offscreen?.closeDocument(); } catch (_) { /* 已关闭。 */ }
    try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [COOKIE_RULE, FRAME_RULE] }); } catch (_) {}
    detail = '后台会话已断开';
  }
  globalThis.NEOffscreenSession = { account, request, beginCapture, captureRequestHeaders, acceptCapture,
    discardCapture: token => captures.delete(token), active: () => active, diagnostic: () => detail,
    enable: () => chrome.storage.local.set({ [KEY]: true }), disable };
})();
