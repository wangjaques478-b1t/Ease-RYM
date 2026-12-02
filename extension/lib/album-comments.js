'use strict';
// 纯插件与本地服务共用的数据协议；只提供阅读，不包含评论写入操作。
(() => {
  function params(query) {
    const id = query.get('id') || '';
    const offset = Number(query.get('offset') || 0);
    const limit = Number(query.get('limit') || 20);
    const before = Number(query.get('before') || 0);
    if (!/^[1-9]\d*$/.test(id)) throw new Error('无效的专辑 ID');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 50
      || !Number.isSafeInteger(before) || before < 0) throw new Error('无效的评论分页参数');
    return { id, offset, limit, before };
  }

  function checked(result) {
    if (result?.networkError) throw new Error(result.message || '评论请求失败，请重试');
    if (result?.status !== 200 || Number(result.json?.code) !== 200) {
      throw new Error('读取网易云评论失败（HTTP ' + (result?.status || 0)
        + ' / code ' + (result?.json?.code ?? '非 JSON') + '），请稍后重试或前往网页版查看');
    }
    return result.json;
  }

  const nonnegative = value => value !== null && value !== undefined && value !== ''
    && typeof value !== 'boolean' && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  function comment(item) {
    const user = item?.user || {};
    return {
      id: String(item?.commentId ?? ''), content: String(item?.content || ''),
      nickname: String(user.nickname || '网易云用户'), userId: String(user.userId || ''),
      time: nonnegative(item?.time) || 0, likedCount: nonnegative(item?.likedCount) || 0,
      replies: (Array.isArray(item?.beReplied) ? item.beReplied : []).slice(0, 5).map(reply => ({
        nickname: String(reply.user?.nickname || '网易云用户'),
        content: String(reply.content || '原评论已删除'),
      })),
    };
  }

  async function count(query, request) {
    const { id } = params(query);
    const data = checked(await request('https://music.163.com/api/album/detail/dynamic?id=' + id));
    const total = nonnegative(data.commentCount);
    if (total === null) throw new Error('网易云暂未返回评论数');
    return { ok: true, total };
  }

  async function page(query, weapi) {
    const { id, offset, limit, before } = params(query);
    const data = checked(await weapi('/v1/resource/comments/R_AL_3_' + id, {
      rid: 'R_AL_3_' + id, offset, limit, beforeTime: before, total: offset === 0,
    }));
    if (!Array.isArray(data.comments) || nonnegative(data.total) === null) {
      throw new Error('网易云评论数据不完整，请重试');
    }
    return { ok: true, total: Number(data.total), offset,
      nextOffset: offset + data.comments.length,
      more: data.more === true && data.comments.length > 0,
      comments: data.comments.map(comment),
      hotComments: offset === 0 && Array.isArray(data.hotComments) ? data.hotComments.map(comment) : [],
    };
  }

  const api = { params, count, page };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEAlbumComments = api;
})();
