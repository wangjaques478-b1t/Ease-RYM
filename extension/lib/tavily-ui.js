'use strict';
(() => {
  const connect = document.getElementById('tavily-connect');
  if (!connect) return;
  const input = document.getElementById('tavily-key'), hint = document.getElementById('tavily-hint');
  const disconnect = document.getElementById('tavily-disconnect'), state = document.getElementById('tavily-state');
  const origins = ['https://api.tavily.com/*', 'https://open.spotify.com/*', 'https://itunes.apple.com/*'];
  const send = (type, extra = {}) => new Promise(resolve => chrome.runtime.sendMessage({ type, ...extra }, result =>
    resolve(chrome.runtime.lastError ? { ok: false, message: '扩展后台无响应，请重新加载扩展' } : result)));
  function show(result) {
    state.textContent = !result?.ok ? '连接失败' : result.connected ? '已连接' : '未连接';
    state.dataset.state = !result?.ok ? 'error' : result.connected ? 'ready' : '';
    disconnect.classList.toggle('hidden', !result?.connected);
    hint.textContent = result?.message || (result?.connected
      ? '已连接免费搜索，本机本月已请求 ' + result.requests + ' 次，可用上限约剩 ' + result.remaining + ' 次（服务统计可能延迟）。返回 list 或评分面板重试未完成项。'
      : '只使用免费档基础搜索，每次 1 积分；Key 只留在后台会话，浏览器重启后需重新填写。');
  }
  connect.addEventListener('click', async () => {
    if (!/^tvly-[a-zA-Z0-9_-]{20,200}$/.test(input.value.trim())) { hint.textContent = '请填写有效的 Tavily Key'; return; }
    connect.disabled = true;
    try {
      const permitted = await chrome.permissions.request({ origins });
      if (!permitted) { hint.textContent = '未获得访问权限，未保存 Key 或发起搜索'; return; }
      hint.textContent = '正在验证 Key 和免费计划…';
      const result = await send('tavilyConnect', { apiKey: input.value.trim() });
      input.value = '';
      show(result);
    } catch (_) { hint.textContent = 'Tavily 连接未完成，请稍后重试'; }
    finally { connect.disabled = false; }
  });
  disconnect.addEventListener('click', async () => { input.value = ''; show(await send('tavilyDisconnect')); });
  send('tavilyStatus').then(show);
})();
