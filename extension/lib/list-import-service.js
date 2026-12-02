'use strict';
(() => {
  const active = new Map();
  const id = value => (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(String(value));
  const token = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,80}$/.test(value);
  const checked = (result, label) => {
    if (result?.status !== 200 || Number(result.json?.code) !== 200) throw new Error(label + '未确认成功，请先查看网易云后再重试');
    return result.json;
  };
  function create({ account, call, store, scope }) {
    const key = jobId => 'ne_list_import_job_v1:' + jobId;
    async function user(expected) {
      const profile = await account();
      if (!id(profile?.userId)) throw new Error('请先连接网易云账号');
      if (expected && String(profile.userId) !== String(expected)) throw new Error('账号已变化，请切回创建任务时的账号再继续');
      return String(profile.userId);
    }
    function snapshot(job) {
      return { ok: job.status === 'complete', jobId: job.jobId, userId: job.userId, status: job.status,
        name: job.name, source: job.source, total: job.ids.length, duplicates: job.duplicates,
        skippedEntries: job.skippedEntries || 0,
        playlistId: job.playlistId || null, verified: job.verified || 0, message: job.message || '',
        complete: job.status === 'complete' };
    }
    async function read(jobId) {
      if (!token(jobId)) throw new Error('无效的导入任务');
      const job = await store.get(key(jobId));
      if (!job) throw new Error('没有找到导入记录，请重新准备');
      await user(job.userId);
      return job;
    }
    const save = job => store.set(key(job.jobId), job);
    async function prepare(body) {
      if (!token(body?.jobId) || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > 10000
        || body.ids.some(value => !id(value)) || !body.name?.trim() || body.name.trim().length > 120
        || ![0, 10].includes(body.privacy)) throw new Error('导入参数无效（歌单名最多 120 字，曲目最多 10000 首）');
      const url = new URL(body.source);
      if (!/^https?:$/.test(url.protocol) || !/(^|\.)(rateyourmusic\.com|sonemic\.com)$/.test(url.hostname)
        || !/^\/list\/[^/]+\/[^/]+\/?$/.test(url.pathname)) throw new Error('无效的来源 list');
      url.search = ''; url.hash = '';
      const userId = await user(body.userId);
      const ids = [...new Set(body.ids.map(String))];
      const spec = JSON.stringify([userId, body.name.trim(), body.privacy, url.href, ids]);
      const existing = await store.get(key(body.jobId));
      if (existing) {
        if (existing.spec !== spec) throw new Error('此任务已准备，不能用同一任务修改内容');
        return { ...snapshot(existing), ok: true };
      }
      const job = { jobId: body.jobId, userId, name: body.name.trim(), privacy: body.privacy,
        source: url.href, ids, spec, status: 'ready', duplicates: body.ids.length - ids.length, verified: 0,
        skippedEntries: Number.isSafeInteger(body.skippedEntries) && body.skippedEntries >= 0 ? body.skippedEntries : 0 };
      await save(job);
      return { ...snapshot(job), ok: true };
    }
    async function detail(job) {
      const data = checked(await call('/v3/playlist/detail', { id: job.playlistId, n: 0, s: 0 }), '读取导入歌单');
      const playlist = data.playlist;
      if (!playlist || String(playlist.id) !== job.playlistId || String(playlist.creator?.userId || playlist.userId) !== job.userId
        || !Array.isArray(playlist.trackIds) || playlist.trackIds.some(item => !id(item?.id))
        || (Number.isSafeInteger(playlist.trackCount) && playlist.trackCount !== playlist.trackIds.length)) {
        throw new Error('导入歌单归属或完整曲目无法核验，已停止');
      }
      const ids = playlist.trackIds.map(item => String(item.id));
      if (ids.some(value => !job.ids.includes(value))) throw new Error('歌单出现了本次导入之外的歌曲，已停止，避免改动其他内容');
      return { ids, playlist };
    }
    async function step(jobId) {
      const lock = scope + ':' + jobId;
      if (active.has(lock)) return active.get(lock);
      const task = (async () => {
        const job = await read(jobId);
        if (job.status === 'complete') return snapshot(job);
        if (['creating', 'create-uncertain'].includes(job.status)) {
          return { ...snapshot(job), message: '创建结果未确认。请先在网易云找到已创建的歌单，粘贴链接绑定后继续，避免重复创建。' };
        }
        try {
          if (job.status === 'ready') {
            job.status = 'creating'; await save(job);
            try {
              const data = checked(await call('/playlist/create', { name: job.name, privacy: job.privacy, type: 'NORMAL' }), '创建歌单');
              if (!id(data.playlist?.id || data.id)) throw new Error('没有取得歌单 ID');
              job.playlistId = String(data.playlist?.id || data.id);
            } catch (_) {
              job.status = 'create-uncertain'; job.message = '创建结果未确认，请先到网易云查看；本任务不会自动重复创建歌单。';
              await save(job); return snapshot(job);
            }
            job.status = 'adding'; job.message = ''; await save(job);
            return snapshot(job);
          }
          const current = await detail(job);
          job.verified = current.ids.length;
          if (JSON.stringify(current.ids) === JSON.stringify(job.ids)) {
            job.status = 'complete'; job.message = '曲目与顺序已核验'; await save(job); return snapshot(job);
          }
          const present = new Set(current.ids);
          const missing = job.ids.filter(value => !present.has(value));
          if (job.status === 'checking' && job.lastBatch?.some(value => !present.has(value))) {
            job.status = 'paused'; job.message = '上一批曲目尚未全部读取到，可能存在延迟或拒绝。请先查看歌单，再继续；不会自动重复提交。';
            await save(job); return snapshot(job);
          }
          if (job.status === 'verifying' && !missing.length) {
            job.status = 'paused'; job.message = '网易云返回的曲目顺序尚未核验通过，请稍后继续或在歌单中检查顺序';
            await save(job); return snapshot(job);
          }
          await user(job.userId);
          if (missing.length) {
            job.status = 'adding'; job.lastBatch = missing.slice(0, 200); await save(job);
            checked(await call('/playlist/manipulate/tracks', {
              op: 'add', pid: job.playlistId, trackIds: JSON.stringify(job.lastBatch), imme: true,
            }), '添加曲目');
            job.status = 'checking';
          } else {
            job.status = 'ordering'; await save(job);
            checked(await call('/playlist/manipulate/tracks', {
              op: 'update', pid: job.playlistId, trackIds: JSON.stringify(job.ids),
            }), '调整顺序');
            job.status = 'verifying';
          }
          job.message = ''; await save(job);
        } catch (err) {
          job.status = 'paused'; job.message = err.message || '导入已暂停，请检查歌单后继续'; await save(job);
        }
        return snapshot(job);
      })().finally(() => active.delete(lock));
      active.set(lock, task);
      return task;
    }
    async function attach(body) {
      if (active.has(scope + ':' + body.jobId)) throw new Error('创建请求仍在进行，请稍后检查歌单再绑定');
      const job = await read(body.jobId);
      if (!['creating', 'create-uncertain'].includes(job.status) || !id(body.playlistId)) throw new Error('当前任务不能绑定歌单');
      job.playlistId = String(body.playlistId);
      const { playlist } = await detail(job);
      if (playlist.name !== job.name) throw new Error('歌单名称与导入任务不一致，请核对链接');
      job.status = 'adding'; job.message = ''; await save(job); return { ...snapshot(job), ok: true };
    }
    async function status(jobId) { return { ...snapshot(await read(jobId)), ok: true }; }
    return { prepare, step, status, attach };
  }
  const api = { create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEListImportService = api;
})();
