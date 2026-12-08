'use strict';
(() => {
  function create({ service, session, allowed = async () => true }) {
    const jobs = new Map();
    const key = id => 'ne_deezer_job_v1:' + id;
    async function handle(msg, owner) {
      if (!/^[a-zA-Z0-9-]{16,80}$/.test(msg.id || '')) throw Error('Deezer 任务编号无效');
      if (msg.type === 'albumSongsStart') {
        if(msg.mode!==undefined&&msg.mode!=='representative')throw Error('只支持 Deezer 代表曲查询');
        if (!await allowed()) throw Error('请先在扩展账号 / 设置启用 Deezer 外部曲库查询');
        if (!Array.isArray(msg.entries) || !msg.entries.length || msg.entries.length > 1000
          || msg.entries.some(e => !e || typeof e.title !== 'string' || typeof e.artist !== 'string' || !e.title.trim() || !e.artist.trim() || e.title.length > 500 || e.artist.length > 500)) throw Error('请提供 1–1,000 张有效专辑');
        if (jobs.has(msg.id)) throw Error('任务编号已存在');
        if ([...jobs.values()].some(j => !j.done)) throw Error('已有 Deezer 批量查询进行中，请先暂停或等待完成');
        for (const [id, job] of jobs) if (job.done) { jobs.delete(id); await session?.remove?.(key(id)); }
        const job = { owner, done: false, stop: false, report: null }; jobs.set(msg.id, job);
        const save = async () => {try{await session?.set?.({ [key(msg.id)]: { owner, done: job.done, report: job.report } });}catch(_){/* 进度持久化失败仍可在当前后台核对结果。 */}};
        job.report = { ok: true, provider:'Deezer', mode:'representative', stage: '准备查询', total: msg.entries.length, completed: 0, rows: [] };
        await save();
        void (async () => {
          try {
            job.report = await service().lookupMany(msg.entries.map(e => ({ title: e.title, artist: e.artist })), {
              useCache: msg.useCache !== false, stopped: () => job.stop,
              onProgress: async report => { job.report = report; await save(); },
            });
          } catch (error) { job.report = { ...job.report, paused: true, message: error.message }; }
          finally { job.done = true; await save(); }
        })();
        return { ok: true, id: msg.id, protocolVersion:3 };
      }
      const job = jobs.get(msg.id) || (await session?.get?.(key(msg.id)))?.[key(msg.id)];
      if (!job || job.owner !== owner) throw Error('此页面没有对应的 Deezer 查询任务');
      if (!jobs.has(msg.id) && !job.done) return { ok: true, done: true, report: { ...job.report, paused: true, message: '扩展后台已重启，请重新查询未完成项；缓存保留' } };
      if (msg.type === 'albumSongsStop') { job.stop = true; return { ok: true }; }
      return { ok: true, done: job.done, report: job.report };
    }
    return { handle };
  }
  const api = { create };
  if (typeof module === 'object' && module.exports) module.exports = api; else globalThis.NEAlbumSongsJobs = api;
})();
