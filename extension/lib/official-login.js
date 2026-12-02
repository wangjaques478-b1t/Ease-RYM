'use strict';
// 官网负责登录；后台仅在用户发起的有效连接流程中接管，不要求弹窗保持打开。
globalThis.NEOfficialLogin = {
  create({ getSettings, bridgeApi, client, browser = chrome, now = Date.now }) {
    const KEY = 'ne_official_login_v1', URL = 'https://music.163.com/', TTL = 10 * 60 * 1000;
    const ALARM_NAME = 'ne_official_login_check';
    const names = new Set(['MUSIC_U', '__csrf', 'MUSIC_A', 'MUSIC_A_T', 'MUSIC_R_T', 'MUSIC_SNS', 'NMTID', '__remember_me']);
    // 网易可能把 Cookie 写在 music.163.com，也可能写在更宽的 .163.com。
    // 只按 Cookie 的发起域名判断，不接受 example.163.com 之外的任意站点。
    const isNeteaseCookieDomain = domain => {
      const host = String(domain || '').replace(/^\./, '').toLowerCase();
      return host === '163.com' || host.endsWith('.163.com');
    };
    const scheduleFallback = () => {
      try { browser.alarms?.create?.(ALARM_NAME, { delayInMinutes: 0.5, periodInMinutes: 0.5 }); } catch (_) { /* 未授权时由弹窗轮询兜底。 */ }
    };
    const clearFallback = async () => {
      try { await browser.alarms?.clear?.(ALARM_NAME); } catch (_) { /* 清理失败不影响登录状态。 */ }
    };
    let completing = null, starting = null, cookieTask = null, cookiePending = false, sequence = 0;
    const read = async () => (await browser.storage.local.get(KEY))[KEY] || null;
    const write = state => browser.storage.local.set({ [KEY]: state });
    const publicState = state => ({ ok: true, status: state?.status || 'idle',
      pending: ['waiting', 'verifying'].includes(state?.status), message: state?.message || '' });
    const localBridge = value => {
      try {
        const url = new globalThis.URL(value);
        return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
          && !url.username && !url.password;
      } catch (_) { return false; }
    };
    async function finish(state, patch) {
      const current = await read();
      if (!current || current.id !== state.id || current.status === 'cancelled') return publicState(current);
      const next = Object.assign({}, current, patch);
      await write(next);
      if (['done', 'failed', 'cancelled', 'expired'].includes(next.status)) await clearFallback();
      return publicState(next);
    }
    async function complete(force = false) {
      if (completing) return completing;
      completing = (async () => {
        const state = await read();
        if (!state || !['waiting', 'verifying'].includes(state.status)) return publicState(state);
        if (state.expiresAt <= now()) return finish(state, { status: 'expired', message: '连接已超时，请重新打开官方登录页。' });
        const settings = await getSettings();
        if (settings.mode !== state.mode || (state.mode === 'bridge' && settings.bridgeUrl !== state.bridgeUrl)) {
          return finish(state, { status: 'cancelled', message: '连接设置已改变，请重新发起登录。' });
        }
        if (!force && state.lastCheckAt && now() - state.lastCheckAt < 2000) return publicState(state);
        scheduleFallback();
        // URL 读法可能受 Cookie 分区或路径影响；域名读法能看到整个网易域。
        const seen = new Map();
        const take = list => {
          for (const cookie of list || []) {
            const domain = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
            if (!names.has(cookie.name) || !cookie.value || cookie.partitionKey
              || !['music.163.com', '163.com'].includes(domain) || cookie.path && cookie.path !== '/') continue;
            const prior = seen.get(cookie.name);
            if (!prior || domain === 'music.163.com' && String(prior.domain).replace(/^\./, '') !== domain) seen.set(cookie.name, cookie);
          }
        };
        try { take(await browser.cookies.getAll({ url: URL })); } catch (_) { /* 继续尝试域名读法。 */ }
        for (const domain of ['music.163.com', '163.com']) {
          try { take(await browser.cookies.getAll({ domain })); } catch (_) { /* 单一读法失败不阻断。 */ }
        }
        const jar = {};
        for (const [name, cookie] of seen) jar[name] = cookie.value;
        // 纯插件优先在官网页面验证，不再以后台能否读到 MUSIC_U 为前置条件。
        if (state.mode === 'bridge' && !jar.MUSIC_U) return publicState(state);
        const checking = await finish(state, { status: 'verifying', lastCheckAt: now(), message: '已检测到网页登录，正在连接账号…' });
        if (checking.status !== 'verifying') return checking;
        let result;
        if (state.mode === 'bridge') {
          if (!localBridge(state.bridgeUrl)) {
            return finish(state, { status: 'failed', message: '请使用本机桥接地址，或切换到纯插件模式后重新连接。' });
          }
          result = await bridgeApi('/login/adopt', { method: 'POST', body: { cookies: jar } }, state.bridgeUrl);
        } else result = await client.handle('/login/adopt');
        if (result?.loggedIn === true && Number(result.profile?.userId) > 0) {
          const committed = await finish(state, { status: 'done', completedAt: now(), message: '已连接网易云账号。' });
          return committed.status === 'done' ? Object.assign(committed, { loggedIn: true, profile: result.profile, canCloseWebsite: result.canCloseWebsite, sessionMessage: result.sessionMessage }) : committed;
        }
        return finish(state, { status: 'waiting', message: result?.offline
          ? '网页登录已完成，但暂时无法连接服务；恢复连接后请重新打开插件检测。'
          : result?.message || '账号验证暂未通过，请保持已登录的官网页面打开后重新检测。' });
      })().finally(() => { completing = null; });
      return completing;
    }
    async function openTab(state) {
      if (Number.isInteger(state.tabId)) {
        try {
          const tab = await browser.tabs.get(state.tabId);
          if (tab.url?.startsWith(URL)) { await browser.tabs.update(state.tabId, { active: true }); return; }
        } catch (_) { /* 原标签页已关闭时新建。 */ }
      }
      const tab = await browser.tabs.create({ url: URL, active: true });
      const current = await read();
      if (current?.id === state.id && current.status !== 'cancelled') await write(Object.assign({}, current, { tabId: tab.id }));
    }
    function begin({ open = true } = {}) {
      if (starting) return starting;
      starting = (async () => {
        if (completing) await completing;
        const settings = await getSettings();
        let state = await read();
        if (!state || !['waiting', 'verifying'].includes(state.status) || state.expiresAt <= now()
          || state.mode !== settings.mode || state.bridgeUrl !== settings.bridgeUrl) {
          state = { id: String(now()) + '-' + (++sequence), status: 'waiting', mode: settings.mode,
            bridgeUrl: settings.bridgeUrl, startedAt: now(), expiresAt: now() + TTL,
            message: '请在网易云官网点「登录」并完成扫码，插件会自动连接。' };
          await write(state);
        }
        const result = await complete(true);
        if (['done', 'failed', 'cancelled'].includes(result.status)) return result;
        if (open) await openTab(await read());
        return publicState(await read());
      })().finally(() => { starting = null; });
      return starting;
    }
    async function cancel() {
      const state = await read();
      if (state) await write(Object.assign({}, state, { status: 'cancelled', message: '已取消连接。' }));
      await clearFallback();
      return { ok: true, status: 'cancelled' };
    }
    async function onCookieChanged(change) {
      const cookie = change.cookie;
      if (change.removed || !cookie?.value || !['MUSIC_U', '__csrf'].includes(cookie.name)
        || !isNeteaseCookieDomain(cookie.domain)) return;
      cookiePending = true;
      if (!cookieTask) cookieTask = (async () => {
        while (cookiePending) {
          cookiePending = false;
          await complete(true);
        }
      })().finally(() => { cookieTask = null; });
      await cookieTask;
    }
    return { begin, status: () => complete(false), cancel, onCookieChanged };
  },
};
