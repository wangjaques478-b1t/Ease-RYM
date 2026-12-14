'use strict';
(() => {
  function register({id, origins, scripts, enabledKey}) {
    const allowed = () => chrome.permissions.contains({origins});
    let queue = Promise.resolve();
    async function reconcile() {
      const enabled = await allowed();
      const registered = (await chrome.scripting.getRegisteredContentScripts({ids:[id]})).length;
      if (enabled) {
        const shared = chrome.runtime.getManifest().content_scripts[0];
        const omit = new Set(['lib/rym-first-track.js','lib/rating-sync.js','lib/rating-library.js','lib/collection-print.js']);
        const js = [...scripts, ...shared.js.filter(file => !omit.has(file))];
        const config = {id, matches:origins, js, css:shared.css, runAt:'document_idle', persistAcrossSessions:true};
        if (registered) await chrome.scripting.updateContentScripts([config]);
        else await chrome.scripting.registerContentScripts([config]);
      } else if (registered) {
        await chrome.scripting.unregisterContentScripts({ids:[id]});
      }
      await chrome.storage.local.set({[enabledKey]:enabled});
      return enabled;
    }
    function sync() {
      queue = queue.catch(() => {}).then(reconcile);
      return queue;
    }
    function init() { sync().catch(err => console.warn(id + ' 注册失败', err.message)); }
    if (chrome.scripting?.getRegisteredContentScripts) {
      chrome.runtime.onInstalled.addListener(init);
      chrome.runtime.onStartup.addListener(init);
      for (const event of [chrome.permissions.onAdded, chrome.permissions.onRemoved]) {
        event?.addListener(change => { if (change.origins?.length) init(); });
      }
    }
    return {sync, allowed};
  }
  globalThis.EaseAOTYAccess = register({id:'ease-aoty', enabledKey:'easeAotyEnabled',
    origins:EaseAOTY.origins.map(value => value + '/*'),
    scripts:['lib/aoty.js','lib/aoty-library.js','lib/aoty-page.js']});
  globalThis.EaseBandcampAccess = register({id:'ease-bandcamp',enabledKey:'easeBandcampEnabled',
    origins:EaseBandcamp.origins,scripts:['lib/bandcamp.js','lib/bandcamp-page.js']});
})();
