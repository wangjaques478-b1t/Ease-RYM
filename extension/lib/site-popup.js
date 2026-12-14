'use strict';
(() => {
  function bind(id,name,type,origins,on,off) {
    const toggle = document.getElementById(id+'-toggle');
    const status = document.getElementById(id+'-status');
    let enabled = false;
    async function update() {
      try {
        const result = await chrome.runtime.sendMessage({type});
        if (!result?.ok) throw Error(result?.message || '无法注册 '+name+' 脚本，请重新加载扩展');
        enabled = result.enabled;
        toggle.textContent = (enabled ? '停用 ' : '启用 ') + name;
        status.textContent = enabled ? on : off;
      } catch (err) { status.textContent = err.message; }
      finally { toggle.disabled = false; }
    }
    toggle.addEventListener('click', async () => {
      toggle.disabled = true;
      try {
        if (enabled) await chrome.permissions.remove({origins});
        else if (!await chrome.permissions.request({origins})) {
          status.textContent = '尚未授予 '+name+' 访问权限。';
          return;
        }
        await update();
      } catch (err) { status.textContent = err.message; }
      finally { toggle.disabled = false; }
    });
    update();
  }
  bind('aoty','AOTY','syncAoty',EaseAOTY.origins.map(url => url + '/*'),
    '已启用。刷新已打开的 AOTY 页面即可使用。评分批量迁移请打开用户的 Ratings 页。',
    '启用后可在 AOTY 使用当前音乐平台，读取专辑、曲目及本页清单。');
  bind('bandcamp','Bandcamp','syncBandcamp',EaseBandcamp.origins,
    '已启用。刷新 Bandcamp 页面后可逐曲搜索，或迁移整张专辑、作品集、收藏和愿望单。',
    '授权 bandcamp.com 及其子域后，可搜索专辑、单曲和艺人，迁移本页清单。');
})();
