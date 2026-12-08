'use strict';
// 纯插件与桥接共用：实时验证账号，只向当前账号拥有的歌单添加曲目。
(() => {
  const validId = id => (typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id)))
    && /^[1-9]\d*$/.test(String(id));
  function checked(result, action) {
    if (result?.networkError) throw new Error(result.message || action + '请求失败，请重试');
    if (result?.status !== 200 || Number(result.json?.code) !== 200) {
      const reason = String(result?.json?.message || result?.json?.msg || '').replace(/<[^>]*>/g, '').replace(/[\r\n\x00-\x1f]/g, ' ').trim().slice(0, 200);
      throw new Error(action + '失败（HTTP ' + (result?.status || 0) + ' / code '
        + (result?.json?.code ?? '非 JSON') + '）' + (reason ? '：' + reason : '')
        + (Number(result?.json?.code) === 403 ? '。网易云拒绝了此操作；403 不能单独判断登录状态。' : '，请检查登录状态或稍后重试'));
    }
    return result.json;
  }
  function owner(playlist) { return String(playlist?.creator?.userId || playlist?.userId || ''); }

  function create({ account, call, album }) {
    async function user(expected) {
      const profile = await account();
      if (!validId(profile?.userId)) throw new Error('请先连接网易云账号，再加入歌单');
      const id = String(profile.userId);
      if (expected !== undefined && id !== String(expected)) throw new Error('网易云账号已变化，请重新打开歌单选择');
      return id;
    }
    async function list(query) {
      const offset = Number(query.get('offset') || 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new Error('无效的歌单分页参数');
      const uid = await user(query.has('userId') ? query.get('userId') : undefined);
      const data = checked(await call('/user/playlist', { uid, offset, limit: 50, includeVideo: false }), '读取歌单');
      if (!Array.isArray(data.playlist)) throw new Error('网易云未返回歌单列表，请重试');
      return { ok: true, userId: uid, nextOffset: offset + data.playlist.length,
        more: data.more === true && data.playlist.length > 0,
        playlists: data.playlist.filter(item => validId(item.id) && owner(item) === uid).map(item => ({
          id: String(item.id), name: String(item.name || '未命名歌单'),
          trackCount: Number.isSafeInteger(item.trackCount) && item.trackCount >= 0 ? item.trackCount : null,
          private: item.privacy === 10,
        })),
      };
    }
    async function add(body) {
      if (!body || !validId(body.playlistId) || !validId(body.id) || !validId(body.userId)
        || !['album', 'song'].includes(body.type)) throw new Error('无效的加入歌单参数');
      const uid = await user(body.userId);
      const playlistId = String(body.playlistId);
      const data = checked(await call('/v3/playlist/detail', { id: playlistId, n: 0, s: 0 }), '读取目标歌单');
      const playlist = data.playlist;
      if (!playlist || String(playlist.id) !== playlistId || owner(playlist) !== uid) {
        throw new Error('只能向当前账号拥有的歌单添加歌曲，请重新选择');
      }
      if (!Array.isArray(playlist.trackIds) || playlist.trackIds.some(item => !validId(item?.id))
        || (Number.isSafeInteger(playlist.trackCount) && playlist.trackCount > playlist.trackIds.length)) {
        throw new Error('无法确认歌单完整曲目，请刷新后重试');
      }
      let ids = [String(body.id)];
      if (body.type === 'album') {
        const detail = await album(String(body.id));
        if (!detail || String(detail.id) !== String(body.id) || !Array.isArray(detail.songs)) throw new Error('读取专辑曲目失败，请重试');
        ids = [...new Set(detail.songs.filter(item => validId(item.id)).map(item => String(item.id)))];
        if (!ids.length) throw new Error('这张专辑没有可添加的曲目');
      }
      if (ids.length > 1000) throw new Error('专辑超过 1000 首，暂不支持整张添加，请在网易云中操作');
      const existing = new Set(playlist.trackIds.filter(item => validId(item.id)).map(item => String(item.id)));
      const pending = ids.filter(id => !existing.has(id));
      const skipped = ids.length - pending.length;
      // 再验证一次账号，防止选择歌单后切换账号；失败不在其他后端重放写操作。
      await user(uid);
      if (!pending.length) return { ok: true, added: 0, skipped, playlistName: String(playlist.name || '歌单') };
      let result;
      try {
        result = await call('/playlist/manipulate/tracks', {
          op: 'add', pid: playlistId, trackIds: JSON.stringify(pending), imme: true,
        });
      } catch (_) {
        return { ok: false, uncertain: true, message: '添加结果暂未确认，请先在网易云查看歌单，再决定是否重试。' };
      }
      if (result?.networkError || !result?.status || result.status >= 500) {
        return { ok: false, uncertain: true, message: '添加结果暂未确认，请先在网易云查看歌单，再决定是否重试。' };
      }
      checked(result, '加入歌单');
      return { ok: true, added: pending.length, skipped, playlistName: String(playlist.name || '歌单') };
    }
    async function createPlaylist(body) {
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 120 || !validId(body?.userId)) throw new Error('无效的新建歌单参数');
      const uid = await user(body.userId);
      let result;
      try { result = await call('/playlist/create', {name, privacy:10, type:'NORMAL'}); }
      catch (_) { return {ok:false, uncertain:true, message:'创建结果未确认，请先在网易云查看歌单，再刷新'}; }
      if (result?.networkError || !result?.status || result.status >= 500
        || result.status === 200 && !/^\d+$/.test(String(result.json?.code))) {
        return {ok:false, uncertain:true, message:'创建结果未确认，请先在网易云查看歌单，再刷新'};
      }
      const data = checked(result, '新建歌单');
      try {
        const p = data.playlist;
        if (!validId(p?.id) || p.name !== name || owner(p) !== uid) throw Error('新歌单信息未核对');
        await user(uid);
        return {ok:true, playlist:{id:String(p.id), name, trackCount:0, private:true}};
      } catch (_) { return {ok:false, uncertain:true, message:'新歌单信息未核对，请在网易云查看后刷新'}; }
    }
    return { list, add, createPlaylist };
  }
  const api = { create, validId };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEPlaylists = api;
})();
