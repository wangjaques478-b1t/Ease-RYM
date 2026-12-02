'use strict';
/**
 * 桌面端：orpheus:// + Base64(JSON 指令)；安卓端：资源路由。
 * song/<id> 是移动端路由，部分桌面版本只会唤起窗口而不执行播放。
 * 安卓资源路由仅请求打开对应专辑/歌曲，不保证自动播放或整专入队。
 * 仅发送歌曲/专辑 ID，不携带账号信息；保持同步，在用户点击时直接调用。
 */
(() => {
  let androidLinkMode = 'scheme';
  const android = () => Boolean(globalThis.NEPlatform?.isAndroid);
  function itemUrl(type, id) {
    if ((typeof id !== 'number' && typeof id !== 'string')
      || (typeof id === 'number' && !Number.isSafeInteger(id))
      || !/^[1-9]\d*$/.test(String(id))) {
      throw new Error((type === 'album' ? '专辑' : '歌曲') + ' ID 无效');
    }
    if (android()) {
      const route = type + '/' + String(id);
      if (androidLinkMode === 'intent') {
        const fallback = 'https://music.163.com/m/' + type + '?id=' + id;
        return 'intent://' + route + '#Intent;scheme=orpheus;package=com.netease.cloudmusic;'
          + 'S.browser_fallback_url=' + encodeURIComponent(fallback) + ';end';
      }
      return 'orpheus://' + route;
    }
    // 字段均为 ASCII，可直接用 btoa。保留标准 Base64 的大小写、填充，
    // 不用 URLSearchParams、encodeURIComponent 或小写转换二次改写。
    // type: album 与网易云官网专辑播放按钮使用同一指令，由客户端载入整张专辑。
    return 'orpheus://' + btoa(JSON.stringify({ type, id: String(id), cmd: 'play' }));
  }

  function open(url) {
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    a.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none;';
    a.textContent = '在网易云客户端播放';
    document.body.appendChild(a);
    try {
      a.click();
    } finally {
      setTimeout(() => a.remove(), 2000);
    }
    // 此返回值仅表示已经发出协议请求，客户端没有提供播放成功回执。
    return url;
  }
  globalThis.NEPlayback = Object.freeze({
    isAndroid: android,
    setAndroidLinkMode: mode => { androidLinkMode = mode === 'intent' ? 'intent' : 'scheme'; },
    songUrl: id => itemUrl('song', id),
    albumUrl: id => itemUrl('album', id),
    openSong: id => open(itemUrl('song', id)),
    openAlbum: id => open(itemUrl('album', id)),
  });
})();
