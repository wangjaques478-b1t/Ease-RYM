'use strict';
// 在官网的隔离脚本环境里发同源请求，使用浏览器原有会话，不复制或改写 Cookie。
// 只有后台可以调用；不向页面开放消息接口，不读取网页显示的昵称作为登录证明。
(() => {
  const ORIGIN = 'https://music.163.com';
  let selectedTab = null;
  let generation = 0, accountTask = null;
  let diagnostic = '尚未检测官网页面';
  const allowed = pathname => /^\/(?:api|weapi)\//.test(pathname)
    && !/^\/(?:api|weapi)\/(?:login|logout)(?:\/|$)/.test(pathname);
  const validTab = tab => {
    try {
      return new URL(tab.url).origin === ORIGIN
        && Boolean(tab.incognito) === Boolean(chrome.extension?.inIncognitoContext);
    } catch (_) { return false; }
  };

  async function execute(tabId, spec) {
    try {
      if (spec.payload) await chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', injectImmediately: true, files: ['lib/weapi.js'] });
      const results = await chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', injectImmediately: true, func: globalThis.NEPageRequest, args: [spec] });
      return results?.[0]?.result || { unavailable: true };
    } catch (_) {
      diagnostic = '无法访问官网标签页，请允许扩展访问 music.163.com 并刷新网页';
      return { unavailable: true };
    }
  }

  async function verifyPage(tabId, spec) {
    const captureToken = globalThis.NEOffscreenSession?.beginCapture(tabId);
    try {
      const result = await execute(tabId, { ...spec, captureToken });
      if (result.status === 200 && Number(result.json?.code) === 200 && Number(result.json?.profile?.userId) > 0) {
        await globalThis.NEOffscreenSession?.acceptCapture(captureToken, result.json.profile);
      }
      return result;
    } finally { globalThis.NEOffscreenSession?.discardCapture(captureToken); }
  }

  async function findAccount(epoch) {
    selectedTab = null;
    // 安卓包没有 offscreen 权限，后台会话在这里根本不存在，跳过所有相关调用。
    const android = Boolean(globalThis.NEPlatform?.isAndroid);
    const background = android ? null : await globalThis.NEOffscreenSession?.account();
    if (epoch !== generation) return null;
    if (background) { diagnostic = globalThis.NEOffscreenSession.diagnostic(); return background; }
    if (!chrome.scripting?.executeScript || !chrome.tabs?.query) {
      diagnostic = '官网页面连接不可用，请重新加载扩展并允许新增权限';
      return null;
    }
    let tabs;
    try { tabs = (await chrome.tabs.query({ url: ORIGIN + '/*' })).filter(validTab); }
    catch (_) { diagnostic = '无法读取官网标签页，请检查网站访问权限'; return null; }
    if (!tabs.length) { diagnostic = (!android && globalThis.NEOffscreenSession?.diagnostic()) || '请在同一浏览器中打开已登录的 music.163.com 网页'; return null; }
    for (const tab of tabs.sort((a, b) => Number(b.active) - Number(a.active)).slice(0, 3)) {
      let result = await verifyPage(tab.id, { url: ORIGIN + '/api/nuser/account/get' });
      if (!Number(result.json?.profile?.userId)) result = await verifyPage(tab.id, {
        url: ORIGIN + '/weapi/w/nuser/account/get', method: 'POST', payload: {},
      });
      if (epoch !== generation) return null;
      if (result.status === 200 && Number(result.json?.code) === 200 && Number(result.json?.profile?.userId) > 0) {
        selectedTab = tab.id;
        diagnostic = android ? '网页账号已连接；安卓后台尚未验证，请暂时保留官网标签页。'
          : '已通过官网同源接口验证账号';
        if (!android && globalThis.NEOffscreenSession) {
          await globalThis.NEOffscreenSession.enable();
          const saved = await globalThis.NEOffscreenSession.account();
          if (epoch !== generation) return null;
          diagnostic = saved && Number(saved.userId) === Number(result.json.profile.userId)
            ? globalThis.NEOffscreenSession.diagnostic()
            : '网页账号已连接；后台会话尚未就绪：' + globalThis.NEOffscreenSession.diagnostic();
          if (saved && Number(saved.userId) !== Number(result.json.profile.userId)) {
            await globalThis.NEOffscreenSession.disable();
            diagnostic = '后台与网页账号不一致，请重新连接账号。';
          }
        }
        return result.json.profile;
      }
      if (!result.unavailable) diagnostic = result.networkError ? result.message
        : '官网账号接口尚未返回有效用户（HTTP ' + (result.status || 0) + '/code ' + (result.json?.code ?? '非JSON') + '）';
    }
    return null;
  }

  function account() {
    if (!accountTask) accountTask = findAccount(generation).finally(() => { accountTask = null; });
    return accountTask;
  }

  async function request(url, options = {}) {
    const target = new URL(url);
    if (target.origin !== ORIGIN || !allowed(target.pathname)) return null;
    const background = globalThis.NEPlatform?.isAndroid ? null : await globalThis.NEOffscreenSession?.request(url, options);
    if (background) return background;
    if (selectedTab === null) return null;
    const result = await execute(selectedTab, { url, method: options.method, form: options.form, payload: options.payload });
    if (result.unavailable) {
      selectedTab = null;
      // 已选择官网会话的写操作不能静默换到另一份凭据上。
      if (options.method === 'POST') return { networkError: true, message: diagnostic, via: 'web' };
      return null;
    }
    return result;
  }
  globalThis.NEWebSession = { account, request, active: () => selectedTab !== null || Boolean(globalThis.NEOffscreenSession?.active()),
    canClose: () => Boolean(globalThis.NEOffscreenSession?.active()),
    reset: async () => { generation++; selectedTab = null; await globalThis.NEOffscreenSession?.disable(); }, diagnostic: () => diagnostic };
})();
