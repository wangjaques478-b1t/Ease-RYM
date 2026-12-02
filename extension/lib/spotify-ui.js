'use strict';
(() => {
  const connect = document.getElementById('spotify-connect');
  if (!connect) return;
  const client = document.getElementById('spotify-client-id'), redirect = document.getElementById('spotify-redirect');
  const disconnect = document.getElementById('spotify-disconnect'), hint = document.getElementById('spotify-hint');
  const send = (type, extra = {}) => new Promise(resolve => chrome.runtime.sendMessage({ type, ...extra }, value =>
    resolve(chrome.runtime.lastError ? { ok: false, message: '扩展后台无响应，请重新加载扩展' } : value)));
  function show(result) {
    const state = document.getElementById('spotify-state');
    if (state) {
      state.textContent = !result?.ok ? '状态读取失败' : result.connecting ? '等待授权' : result.connected ? '已连接' : '未连接';
      state.dataset.state = !result?.ok ? 'error' : result.connected ? 'ready' : '';
    }
    if (!result?.ok) { hint.textContent = result?.message || 'Spotify 状态读取失败'; return; }
    if (result.clientId && !client.value) client.value = result.clientId;
    if (result.redirectUri) redirect.value = result.redirectUri;
    connect.disabled = Boolean(result.connecting);
    connect.textContent = result.connecting ? '等待 Spotify 授权…' : result.connected ? '重新连接 Spotify' : '连接 Spotify';
    disconnect.classList.toggle('hidden', !result.connected && !result.connecting);
    hint.textContent = result.message || (result.connected ? 'Spotify 已连接。RYM 未取得首曲时，将优先查询 Spotify；浏览器重启后需重新连接。' : '尚未连接。先登记回调地址，再点击连接；浏览器重启后需重新连接。');
  }
  connect.addEventListener('click', async () => {
    if (!/^[a-f0-9]{32}$/i.test(client.value.trim())) { hint.textContent = '请填写有效的 32 位 Client ID'; return; }
    try {
      const allowed = await chrome.permissions.request({ permissions: ['identity'], origins: ['https://accounts.spotify.com/*', 'https://api.spotify.com/*'] });
      if (!allowed) { hint.textContent = '未获得 Spotify 访问权限，可稍后重新连接'; return; }
      connect.disabled = true; hint.textContent = '请在打开的 Spotify 窗口中完成登录和授权；关闭弹窗不会重复发起连接。';
      show(await send('spotifyConnect', { clientId: client.value.trim() }));
    } catch (_) { hint.textContent = 'Spotify 连接未完成，可重新点击连接'; }
    finally { connect.disabled = false; }
  });
  disconnect.addEventListener('click', async () => show(await send('spotifyDisconnect')));
  send('spotifyStatus').then(show);
})();
