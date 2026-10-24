'use strict';
// 一张藏在笑脸后的小唱片。只在用户打开彩蛋后搜索，不自动播放或改动账号。
(() => {
  const AUTHOR = 'sL0wJamzZz';
  const MESSAGE = 'Music connects people:-)';
  const ALBUM = 'Love Tara';
  const ARTIST = "Eric's Trip";
  const SEARCH_URL = 'https://music.163.com/#/search/m/?s=' + encodeURIComponent(ALBUM + ' ' + ARTIST) + '&type=10';
  const normalize = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const matches = album => normalize(album?.name) === normalize(ALBUM) && normalize(album?.artist) === normalize(ARTIST);
  const validId = id => (typeof id === 'number' && Number.isSafeInteger(id) || typeof id === 'string') && /^[1-9]\d*$/.test(String(id));

  function request(path) {
    return new Promise(resolve => chrome.runtime.sendMessage({ type: 'api', path }, response => {
      if (chrome.runtime.lastError) resolve({ ok: false });
      else resolve(response || { ok: false });
    }));
  }
  function mount({ doc = document, api = request, play = id => NEPlayback.openAlbum(id), now = Date.now } = {}) {
    const get = id => doc.getElementById(id);
    const trigger = get('secret-trigger'), card = get('secret-card'), button = get('secret-play');
    const close = get('secret-close'), retry = get('secret-retry'), hint = get('secret-hint'), link = get('secret-web');
    if (!trigger || !card || !button || !close || !retry || !hint || !link) return;
    get('secret-author').textContent = AUTHOR;
    get('secret-message').textContent = MESSAGE;
    get('secret-album').textContent = ALBUM;
    get('secret-artist').textContent = ARTIST;
    link.href = SEARCH_URL;
    let taps = 0, lastTap = 0, task = null, ready = false, albumId = null;
    const unavailable = text => { hint.textContent = text; retry.hidden = false; };
    async function prepare() {
      if (task || ready) return task;
      button.disabled = true; retry.hidden = true;
      hint.textContent = '正在唱片架里找它…';
      task = (async () => {
        let found = null;
        for (const query of [ALBUM + ' ' + ARTIST, ALBUM]) {
          const result = await api('/search/album?q=' + encodeURIComponent(query) + '&limit=20');
          found = result?.ok && result.albums?.find(album => matches(album) && validId(album.id));
          if (found) break;
        }
        if (!found) { unavailable('暂时没找到能确认的版本，也可以去网易云里找找。'); return; }
        link.href = 'https://music.163.com/#/album?id=' + found.id;
        const result = await api('/album/detail?id=' + found.id);
        const album = result?.album;
        if (!result?.ok || !album || String(album.id) !== String(found.id) || !matches(album)) {
          unavailable('曲目暂时没取到，可以打开专辑页或重新查找。'); return;
        }
        const first = album.songs?.find(song => !song.unavailable && validId(song.id));
        if (!first) { unavailable('这个版本暂时没有可用曲目，可以打开专辑页查看。'); return; }
        albumId = album.id; ready = true; button.disabled = false;
        hint.textContent = '点击在客户端播放整张专辑。';
      })().catch(() => unavailable('暂时没连上唱片架，稍后再来或打开网易云搜索。'))
        .finally(() => { task = null; });
      return task;
    }
    function hide() {
      card.hidden = true; trigger.setAttribute('aria-expanded', 'false'); trigger.focus();
    }
    trigger.addEventListener('click', () => {
      const time = now(); taps = time - lastTap <= 1800 ? taps + 1 : 1; lastTap = time;
      if (taps < 3) return;
      taps = 0; card.hidden = false; trigger.setAttribute('aria-expanded', 'true');
      close.focus(); prepare();
    });
    close.addEventListener('click', hide);
    doc.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !card.hidden) { event.preventDefault(); hide(); }
    });
    retry.addEventListener('click', prepare);
    // 不等待网络，直接在这次点击中发出客户端协议，保留浏览器的用户激活状态。
    button.addEventListener('click', () => {
      if (!ready || !validId(albumId)) return;
      try { play(albumId); hint.textContent = '已发送客户端播放请求（整张专辑）。愿你喜欢这张。'; }
      catch (_) { hint.textContent = '没能唤起客户端，也可以点「网易云」打开专辑。'; }
    });
    return { prepare };
  }
  globalThis.EaseRYMSecret = { mount };
  if (typeof document !== 'undefined') mount();
})();
