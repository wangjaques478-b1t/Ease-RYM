'use strict';
// 扩展内部文档：只与自己的后台和固定网易云框架通信。
(() => {
  const ORIGIN = 'https://music.163.com';
  let frame = null, nonce = null, starting = null, ready = false, serial = 0;
  const pending = new Map();
  const failure = message => ({ networkError: true, via: 'web', message });
  window.addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== ORIGIN || event.data?.nonce !== nonce) return;
    if (event.data.type === 'ne-frame-ready') {
      ready = true; starting?.resolve({ ok: true }); return;
    }
    if (event.data.type !== 'ne-frame-result') return;
    const task = pending.get(event.data.id);
    if (task) { clearTimeout(task.timer); pending.delete(event.data.id); task.resolve(event.data.result); }
  });
  function init(message) {
    if (!/^[a-f0-9]{32}$/.test(message.nonce)
      || message.frameUrl !== ORIGIN + '/api/nuser/account/get?_rym_session_nonce=' + message.nonce) {
      return Promise.resolve({ ok: false, message: '后台会话参数无效。' });
    }
    if (nonce === message.nonce && ready) return Promise.resolve({ ok: true });
    if (nonce === message.nonce && starting) return starting.promise;
    starting?.resolve({ ok: false, message: '后台会话已重建，请重试。' });
    for (const task of pending.values()) { clearTimeout(task.timer); task.resolve(failure('后台会话已重建，请重试。')); }
    pending.clear(); frame?.remove(); ready = false; nonce = message.nonce;
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    const timer = setTimeout(() => {
      resolve({ ok: false, message: '后台会话框架加载超时，请检查网易云网络连接或扩展权限。' });
      frame?.remove(); frame = null; ready = false; starting = null;
    }, 10000);
    starting = { promise, resolve: result => { clearTimeout(timer); starting = null; resolve(result); } };
    frame = document.createElement('iframe');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.src = message.frameUrl;
    document.body.appendChild(frame);
    return promise;
  }
  function request(spec) {
    if (!ready || spec?.nonce !== nonce) return Promise.resolve(failure('后台会话尚未就绪，请重新检测账号。'));
    const id = ++serial;
    return new Promise(resolve => {
      const timer = setTimeout(() => { pending.delete(id); resolve(failure('后台会话请求超时，请重试。')); }, 12000);
      pending.set(id, { resolve, timer });
      frame.contentWindow.postMessage({ type: 'ne-frame-request', nonce, id, spec }, ORIGIN);
    });
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.target !== 'ne-offscreen') return false;
    if (sender.id !== chrome.runtime.id || sender.url && !sender.url.startsWith(chrome.runtime.getURL(''))) return false;
    const work = message.operation === 'init' ? init(message) : message.operation === 'request' ? request(message.spec)
      : Promise.resolve({ ok: false, message: '未知后台会话操作。' });
    work.then(respond, () => respond(failure('后台会话处理失败，请重新检测账号。')));
    return true;
  });
})();
