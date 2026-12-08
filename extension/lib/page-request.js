'use strict';
// 供官网标签页和扩展内部会话框架共用；执行时不引用后台闭包。
globalThis.NEPageRequest = async function (spec) {
    if (location.origin !== 'https://music.163.com') return { unavailable: true };
    const url = new URL(spec.url);
    if (url.origin !== location.origin || url.username || url.password
      || !/^\/(?:api|weapi)\//.test(url.pathname)
      || /^\/(?:api|weapi)\/(?:login|logout)(?:\/|$)/.test(url.pathname)) return { unavailable: true };
    if (spec.nonce) url.searchParams.set('_rym_session_nonce', spec.nonce);
    if (spec.captureToken) url.searchParams.set('_rym_login_capture', spec.captureToken);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const init = { method: spec.method || 'GET', credentials: 'include', cache: 'no-store',
        redirect: 'error', signal: controller.signal, headers: {} };
      let form = spec.form;
      // 内部框架请求的 Cookie 由 nonce 专用规则提供，必须使用同一份凭据的 CSRF。
      // document.cookie 可能属于框架自然会话，不能覆盖后台实际发送的 Cookie 对应值。
      let csrf = spec.csrf || '';
      try { if (!spec.nonce) csrf = (document.cookie.match(/(?:^|;\s*)__csrf=([^;]*)/) || [])[1] || csrf; }
      catch (_) { /* 浏览器限制第三方 document.cookie 时，使用后台读取的同一会话 CSRF。 */ }
      if (spec.payload) {
        form = await self.NEWeapi.weapiForm({ ...spec.payload, csrf_token: csrf });
        url.searchParams.set('csrf_token', csrf);
      } else if (url.searchParams.has('csrf_token')) url.searchParams.set('csrf_token', csrf);
      if (form) {
        init.headers['Content-Type'] = 'application/x-www-form-urlencoded';
        init.body = new URLSearchParams(form).toString();
      }
      const res = await fetch(url.href, init);
      let json = null;
      try { json = await res.json(); } catch (_) { /* 非 JSON 仍返回 HTTP 状态。 */ }
      // 账号响应只返回 UI 所需的资料，绝不返回 account/token 等额外字段。
      if (url.pathname.endsWith('/nuser/account/get')) {
        const p = json?.profile;
        json = { code: json?.code, profile: Number(p?.userId) > 0
          ? { userId: p.userId, nickname: p.nickname, avatarUrl: p.avatarUrl, vipType: p.vipType } : null };
      }
      return { status: res.status, json, via: 'web', retryAfter: res.headers?.get?.('retry-after') };
    } catch (_) {
      return { networkError: true, message: '官网页面请求失败或超时，请刷新网易云网页后重试。', via: 'web' };
    } finally { clearTimeout(timer); }
  };
