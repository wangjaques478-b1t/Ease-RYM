'use strict';
(() => {
  const origins = ['https://accounts.spotify.com/*', 'https://api.spotify.com/*'];
  const key = 'ne_spotify_session_v1', clientKey = 'ne_spotify_client_id';
  function create({ browser = chrome, request = fetch, cryptoApi = crypto, now = Date.now }) {
    let connecting, refreshing, generation = 0;
    const base64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const random = () => base64(cryptoApi.getRandomValues(new Uint8Array(32)));
    const read = async () => (await browser.storage.session.get(key))[key];
    const permitted = () => browser.permissions.contains({ permissions: ['identity'], origins });
    async function status() {
      const session = await read();
      return { ok: true, connected: Boolean(session?.accessToken && session?.refreshToken && await permitted()),
        clientId: (await browser.storage.local.get(clientKey))[clientKey] || '08defacedfb14003a74211b46ff60d48',
        redirectUri: browser.identity?.getRedirectURL?.('spotify') || 'https://' + browser.runtime.id + '.chromiumapp.org/spotify', connecting: Boolean(connecting) };
    }
    async function exchange(params, epoch, previous) {
      let response;
      try {
        response = await request('https://accounts.spotify.com/api/token', {
          method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(12000),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString(),
        });
      } catch (_) { throw new Error('Spotify 授权服务器连接失败，请检查网络后重试'); }
      if (!response.ok) {
        if (previous && [400, 401].includes(response.status) && epoch === generation) await browser.storage.session.remove(key);
        throw new Error('Spotify 授权失败（HTTP ' + response.status + '），请检查 Client ID、回调地址和开发应用访问资格');
      }
      const data = await response.json();
      if (typeof data.access_token !== 'string' || !(data.refresh_token || previous?.refreshToken)
        || !Number.isFinite(data.expires_in) || data.expires_in <= 0 || data.token_type?.toLowerCase() !== 'bearer') throw new Error('Spotify 授权响应无效');
      if (epoch !== generation) throw new Error('Spotify 连接已取消，请重新连接');
      const session = { clientId: params.client_id, accessToken: data.access_token,
        refreshToken: data.refresh_token || previous.refreshToken, expires: now() + data.expires_in * 1000 };
      await browser.storage.session.set({ [key]: session }); return session;
    }
    function connect(clientId) {
      if (connecting) return connecting;
      connecting = (async () => {
        if (!/^[a-f0-9]{32}$/i.test(clientId || '')) throw new Error('请填写 32 位 Spotify Client ID，不要填写 Client Secret');
        if (!await permitted()) throw new Error('请允许 Spotify 可选站点访问与授权窗口权限');
        const epoch = ++generation, verifier = random(), state = random();
        const redirectUri = browser.identity.getRedirectURL('spotify');
        const challenge = base64(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
        const url = new URL('https://accounts.spotify.com/authorize');
        url.search = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri,
          code_challenge_method: 'S256', code_challenge: challenge, state });
        await browser.storage.local.set({ [clientKey]: clientId });
        let callback;
        try { callback = await browser.identity.launchWebAuthFlow({ url: url.href, interactive: true }); }
        catch (_) { throw new Error('Spotify 授权未完成；可重新连接。请在开发后台登记显示的回调地址，并由你完成登录和同意授权'); }
        if (!callback || epoch !== generation) throw new Error('Spotify 授权已取消');
        const result = new URL(callback), expected = new URL(redirectUri);
        if (result.origin !== expected.origin || result.pathname !== expected.pathname || result.hash
          || result.searchParams.get('state') !== state) throw new Error('Spotify 回调校验失败，请重新连接');
        if (result.searchParams.has('error') || !result.searchParams.get('code')) throw new Error('Spotify 未授予访问，请重新连接');
        await exchange({ grant_type: 'authorization_code', code: result.searchParams.get('code'),
          redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }, epoch);
        await browser.storage.session.remove('ne_spotify_retry_at');
        return { ok: true, connected: true, message: 'Spotify 已连接。RYM 未取得首曲时，将优先查询 Spotify；浏览器重启后需重新连接。' };
      })().finally(() => { connecting = null; });
      return connecting;
    }
    async function disconnect() {
      generation++; await browser.storage.session.remove(key);
      return { ok: true, connected: false, message: '已断开本机 Spotify 查询；可在 Spotify 账号应用页撤销授权' };
    }
    async function token(force = false) {
      const session = await read();
      if (!session) throw new Error('Spotify 尚未连接，请在扩展弹窗连接');
      if (!force && session.expires > now() + 30000) return session.accessToken;
      refreshing ||= exchange({ grant_type: 'refresh_token', refresh_token: session.refreshToken, client_id: session.clientId }, generation, session)
        .finally(() => { refreshing = null; });
      return (await refreshing).accessToken;
    }
    async function get(path) {
      const cooldown = (await browser.storage.session.get('ne_spotify_retry_at')).ne_spotify_retry_at || 0;
      if (cooldown > now()) throw new Error('Spotify 暂时限流或连接异常，暂停中；请稍后重试，正在使用备用曲库');
      async function call(accessToken) {
        try { return await request('https://api.spotify.com/v1' + path, {
          credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { Authorization: 'Bearer ' + accessToken, Accept: 'application/json' },
        }); } catch (err) {
          await browser.storage.session.set({ ne_spotify_retry_at: now() + 60000 });
          throw new Error('Spotify 曲库连接失败或超时，已暂停 60 秒，请检查网络');
        }
      }
      let response = await call(await token());
      if (response.status === 401) response = await call(await token(true));
      if (response.status === 401) await browser.storage.session.remove(key);
      if (response.status === 429) {
        const seconds = Number(response.headers?.get('Retry-After'));
        await browser.storage.session.set({ ne_spotify_retry_at: now() + Math.max(1000, Math.min(3600000, (seconds || 30) * 1000)) });
      }
      if (response.status === 403) await browser.storage.session.set({ ne_spotify_retry_at: now() + 300000 });
      if (!response.ok) throw new Error('Spotify 查询失败（HTTP ' + response.status + '）' + (response.status === 403 ? '，请检查 Premium、应用开发模式和测试用户权限' : ''));
      try { return await response.json(); }
      catch (err) {
        if (err?.name !== 'SyntaxError') await browser.storage.session.set({ ne_spotify_retry_at: now() + 60000 });
        throw new Error(err?.name === 'SyntaxError' ? 'Spotify 响应不是有效 JSON' : 'Spotify 读取响应失败或超时，已暂停 60 秒');
      }
    }
    async function lookup(title, artist) {
      if (!await permitted() || !(await read())?.accessToken) return null;
      const quote = text => '"' + text.replace(/["\\]/g, ' ') + '"';
      const search = await get('/search?' + new URLSearchParams({ q: 'album:' + quote(title) + ' artist:' + quote(artist), type: 'album', limit: '1' }));
      if (!Array.isArray(search.albums?.items)) throw new Error('Spotify 搜索响应无效');
      const album = search.albums.items[0];
      if (!album) return null;
      if (!/^[a-zA-Z0-9]{22}$/.test(album.id)) throw new Error('Spotify 专辑 ID 无效');
      const data = await get('/albums/' + album.id + '/tracks?limit=1&offset=0');
      if (!Array.isArray(data.items)) throw new Error('Spotify 曲目响应无效');
      const song = data.items[0];
      if (!song) return null;
      if (song.disc_number !== 1 || song.track_number !== 1) throw new Error('Spotify 未返回第 1 碟第 1 首，无法确认首曲');
      const names = song.artists?.map(item => item.name).filter(Boolean).join(' / ');
      if (!song.name || !names) throw new Error('Spotify 首曲缺少歌名或歌手');
      return { title: song.name, artist: names, album: album.name, provider: 'Spotify', url: 'https://open.spotify.com/album/' + album.id };
    }
    return { status, connect, disconnect, lookup };
  }
  const api = { create, origins };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NESpotify = api;
})();
