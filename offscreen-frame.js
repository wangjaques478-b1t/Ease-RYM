'use strict';
// 仅在本扩展内部的账号 JSON 框架中运行，不在正常官网页面提供消息接口。
(() => {
  const parentOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
  const nonce = new URL(location.href).searchParams.get('_rym_session_nonce');
  if (window === window.top || location.origin !== 'https://music.163.com'
    || location.pathname !== '/api/nuser/account/get' || location.ancestorOrigins?.[0] !== parentOrigin
    || !/^[a-f0-9]{32}$/.test(nonce || '')) return;
  window.addEventListener('message', async event => {
    const message = event.data;
    if (event.source !== window.parent || event.origin !== parentOrigin
      || message?.type !== 'ne-frame-request' || message.nonce !== nonce || message.spec?.nonce !== nonce) return;
    const result = await globalThis.NEPageRequest(message.spec);
    window.parent.postMessage({ type: 'ne-frame-result', nonce, id: message.id, result }, parentOrigin);
  });
  window.parent.postMessage({ type: 'ne-frame-ready', nonce }, parentOrigin);
})();
