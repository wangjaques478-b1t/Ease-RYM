'use strict';
// 安卓专用安装包即使开启「桌面版网站」，也保持手机端路由和触屏布局。
// 桌面安装包没有 version_name，UA 也不是 Android，因此 isAndroid 恒为 false。
(() => {
  let androidBuild = false;
  try { androidBuild = /Android/i.test(chrome.runtime.getManifest().version_name || ''); } catch (_) {}
  const android = androidBuild || /Android/i.test(globalThis.navigator?.userAgent || '')
    || globalThis.navigator?.userAgentData?.platform === 'Android';
  globalThis.NEPlatform = Object.freeze({ isAndroid: android, androidBuild });
})();
