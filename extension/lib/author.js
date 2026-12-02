'use strict';
(() => {
  const profile = Object.freeze({ userId: '13559315229', name: 'sL0wJamzZz',
    netease: 'https://music.163.com/#/user/home?id=13559315229', bilibili: 'https://space.bilibili.com/329425894' });
  const active = new Map();
  function create({ account, call, scope }) {
    async function current(expected) {
      const user = await account();
      if (!user?.userId || !/^[1-9]\d*$/.test(String(user.userId))) return null;
      if (expected !== undefined && String(user.userId) !== String(expected)) throw new Error('账号已变化，请刷新后再关注');
      return String(user.userId);
    }
    async function detail(userId) {
      const response = await call('/v1/user/detail/' + profile.userId, {});
      const target = response?.json?.profile;
      if (response?.status !== 200 || Number(response.json?.code) !== 200 || String(target?.userId) !== profile.userId
        || typeof target.followed !== 'boolean') throw new Error('暂时无法确认关注状态，请打开网易云主页查看或重新检测');
      return { ok: true, loggedIn: true, userId, self: false, followed: target.followed };
    }
    async function status() {
      const userId = await current();
      if (!userId) return { ok: true, loggedIn: false, followed: false, self: false };
      if (userId === profile.userId) return { ok: true, loggedIn: true, userId, self: true, followed: false };
      return detail(userId);
    }
    async function follow(body) {
      if (!body?.userId || !/^[1-9]\d*$/.test(String(body.userId))) throw new Error('请先登录网易云并刷新关注状态');
      const userId = await current(body.userId);
      if (!userId) throw new Error('请先连接网易云账号');
      if (userId === profile.userId) return { ok: true, loggedIn: true, userId, self: true, followed: false };
      const key = scope + ':' + userId;
      if (active.has(key)) return active.get(key);
      const task = (async () => {
        const before = await detail(userId);
        if (before.followed) return before;
        let response;
        try { response = await call('/user/follow/' + profile.userId, {}); }
        catch (_) { return { ok: false, uncertain: true, message: '关注结果未确认，请先查看网易云主页或重新检测，勿重复点击。' }; }
        if (response?.networkError || response?.status !== 200 || !response.json) {
          return { ok: false, uncertain: true, message: '关注结果未确认，请先查看网易云主页或重新检测。' };
        }
        if (Number(response.json.code) !== 200) return { ok: false, message: '关注失败（code ' + response.json.code + '），请检查登录或到网易云主页操作。' };
        try {
          const after = await detail(userId);
          if (after.followed) return after;
        } catch (_) { /* 写入仅一次；核验失败不重试写入。 */ }
        return { ok: false, uncertain: true, message: '请求已提交，关注状态暂未确认，请稍后重新检测或查看主页。' };
      })().finally(() => active.delete(key));
      active.set(key, task); return task;
    }
    return { status, follow };
  }
  const api = { profile, create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEAuthor = api;
})();
