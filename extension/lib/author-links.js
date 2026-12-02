'use strict';
(() => {
  function mount({ doc = document, api, profile = NEAuthor.profile }) {
    const button = doc.getElementById('author-follow'), hint = doc.getElementById('author-hint');
    doc.getElementById('author-netease').href = profile.netease;
    doc.getElementById('author-bilibili').href = profile.bilibili;
    let generation = 0, busy = false, user = null, retry = false;
    function show(result) {
      button.disabled = !result?.loggedIn || result.self || result.followed;
      button.textContent = result?.self ? '这是我的账号' : result?.followed ? '已关注网易云 ✓'
        : result?.loggedIn ? '关注网易云' : '登录后关注网易云';
    }
    async function refresh(current) {
      if (busy) return;
      const run = ++generation; user = current; retry = false; hint.textContent = '';
      if (!current?.userId) { show({ loggedIn: false }); return; }
      if (String(current.userId) === profile.userId) { show({ loggedIn: true, self: true }); return; }
      button.disabled = true; button.textContent = '检测关注状态…';
      const result = await api('/author/status');
      if (run !== generation) return;
      if (result?.ok) { show(result); if (result.userId) user = { userId: result.userId }; }
      else { retry = true; button.disabled = false; button.textContent = '重新检测关注状态'; hint.textContent = result?.message || '关注状态读取失败'; }
    }
    button.addEventListener('click', async () => {
      if (busy || button.disabled) return;
      if (retry) { await refresh(user); return; }
      busy = true; ++generation; button.disabled = true; button.textContent = '正在关注…'; hint.textContent = '';
      try {
        const result = await api('/author/follow', { method: 'POST', body: { userId: user?.userId } });
        if (result?.ok) { show(result); hint.textContent = result.followed ? '已确认关注 sL0wJamzZz。' : ''; }
        else { retry = true; button.disabled = false; button.textContent = '重新检测关注状态'; hint.textContent = result?.message || '关注未确认，请打开主页查看。'; }
      } catch (_) { retry = true; button.disabled = false; button.textContent = '重新检测关注状态'; hint.textContent = '关注结果未确认，请打开网易云主页查看。'; }
      finally { busy = false; }
    });
    return { refresh };
  }
  globalThis.NEAuthorLinks = { mount };
})();
