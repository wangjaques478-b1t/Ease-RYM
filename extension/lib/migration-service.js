'use strict';
(() => {
  const active = new Map();
  const id = value => (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(String(value));
  const token = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,80}$/.test(value);
  const fields = new Set(['taskId', 'id', 'status', 'taskStatus', 'progress', 'percentage', 'successCount',
    'failCount', 'failedCount', 'totalCount', 'completedCount', 'importedCount', 'matchedCount',
    'playlistId', 'playlistName', 'message', 'msg', 'reason']);
  // 状态枚举没有可靠文档：展示网易云返回值，不把 HTTP/code 200 或未知数字状态当作全量成功。
  function observe(data, taskId) {
    let record;
    function find(value, depth = 0) {
      if (!value || typeof value !== 'object' || depth > 5) return;
      if (String(value.taskId ?? value.id ?? '') === taskId) record ||= value;
      for (const child of Object.values(value).slice(0, 100)) find(child, depth + 1);
    }
    find(data);
    if (!record) {
      if (Array.isArray(data)) record = data.length === 1 && !id(data[0]?.taskId ?? data[0]?.id) ? data[0] : null;
      else if (data && typeof data === 'object') record = data[taskId]
        || (!id(data.taskId ?? data.id) ? data : null);
    }
    const details = [];
    let playlistId = null;
    function collect(value, path = '', depth = 0) {
      if (!value || typeof value !== 'object' || depth > 4 || details.length >= 30) return;
      if (id(value.playlistId)) playlistId ||= String(value.playlistId);
      if (id(value.playlist?.id)) playlistId ||= String(value.playlist.id);
      for (const [key, item] of Object.entries(value).slice(0, 100)) {
        if (details.length >= 30) break;
        const label = path ? path + '.' + key : key;
        if (fields.has(key) && ['string', 'number', 'boolean'].includes(typeof item)) {
          details.push(label + ': ' + String(item).slice(0, 300));
        } else if (item && typeof item === 'object' && !Array.isArray(item)) collect(item, label, depth + 1);
      }
    }
    collect(record);
    return { details, playlistId };
  }
  function create({ account, call, store, scope }) {
    const key = requestId => 'ne_migration_job_v1:' + requestId;
    async function user(expected) {
      const profile = await account();
      if (!id(profile?.userId)) throw new Error('请先连接网易云账号');
      if (expected && String(profile.userId) !== String(expected)) throw new Error('账号已变化，请切回提交任务时的账号');
      return String(profile.userId);
    }
    const save = job => store.set(key(job.requestId), job);
    const snapshot = job => ({ ok: true, requestId: job.requestId, userId: job.userId, name: job.name,
      source: job.source, total: job.total, status: job.status, taskId: job.taskId || null,
      playlistId: job.playlistId || null, trackCount: job.trackCount ?? null,
      message: job.message || '', details: job.details || [] });
    async function read(requestId) {
      if (!token(requestId)) throw new Error('无效的迁移记录');
      const job = await store.get(key(requestId));
      if (!job) throw new Error('未找到提交记录；若刚才提交超时，请先查看网易云，勿重复创建');
      await user(job.userId);
      return job;
    }
    function lock(requestId, action) {
      const lockKey = scope + ':' + requestId;
      if (active.has(lockKey)) return active.get(lockKey);
      const pending = action().finally(() => active.delete(lockKey));
      active.set(lockKey, pending);
      return pending;
    }
    async function submit(body) {
      if (!token(body?.requestId) || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 200000
        || body.text.split(/\r?\n/).length > 1000 || typeof body.name !== 'string'
        || !body.name.trim() || body.name.trim().length > 120 || body.confirmDefaultVisibility !== true) {
        throw new Error('请核对歌单名、歌曲清单并确认网易云默认可见性（最多 1000 行、20 万字）');
      }
      const source = new URL(body.source);
      const aoty = globalThis.EaseAOTY || (typeof require === 'function' && require('./aoty.js'));
      const aotySource = aoty && aoty.route(source.href);
      const isAotyList = Boolean(aotySource?.kind);
      const bc = globalThis.EaseBandcamp || (typeof require === 'function' && require('./bandcamp.js'));
      const bandcamp = bc?.route(source.href);
      const isBandcampList = ['album','list'].includes(bandcamp?.type) && bandcamp.sourceUrl === source.href;
      if (!isAotyList && !isBandcampList && (source.protocol !== 'https:' || !/(^|\.)(rateyourmusic\.com|sonemic\.com)$/.test(source.hostname)
        || source.username || source.password
        || !(/^\/list\/[^/]+\/[^/]+\/?$/.test(source.pathname)
          || /^\/collection\/[^/]+\/(?:rym|r0\.5-5\.0)(?:,ss\.[a-z]+)?\/?$/.test(source.pathname)))) throw new Error('无效的来源 list 或评分 Collection');
      source.search = isAotyList ? new URL(aotySource.sourceUrl).search : '';
      source.hash = '';
      const userId = await user(body.userId), name = body.name.trim(), text = body.text.trim();
      const spec = JSON.stringify([userId, name, source.href, text]);
      return lock(body.requestId, async () => {
        const existing = await store.get(key(body.requestId));
        if (existing) {
          if (existing.spec !== spec) throw new Error('同一迁移记录不能修改内容或账号');
          return snapshot(existing); // 包括 submitting：崩溃或网络不明时绝不重放创建请求。
        }
        const job = { requestId: body.requestId, userId, source: source.href, name, spec,
          total: text.split(/\r?\n/).filter(line => line.trim()).length, status: 'submitting',
          message: '提交结果尚未确认，请先查看网易云，勿重复创建。' };
        await save(job); // 在发送请求前持久化提交意图。
        try {
          const result = await call('/playlist/import/name/task/create', {
            importStarPlaylist: false, playlistName: name,
            songs: JSON.stringify([{ name, type: '', url: encodeURI('rpc://playlist/import?text=' + text) }]),
            taskIdForLog: '',
          });
          if (result?.status === 200 && Number(result.json?.code) === 200 && id(result.json?.data?.taskId)) {
            job.taskId = String(result.json.data.taskId); job.status = 'submitted';
            job.message = '网易云已受理批量迁移任务。受理不代表全部歌曲已匹配，请刷新进度并核对歌单。';
          } else if (result?.json && [301, 400, 401, 403, 405, 429].includes(Number(result.json.code))) {
            job.status = 'rejected';
            job.message = '网易云未受理迁移（HTTP ' + result.status + '/code ' + result.json.code + '）。请检查登录或稍后再试，文本导出仍可用。';
          } else { job.status = 'uncertain'; }
        } catch (_) { job.status = 'uncertain'; }
        await save(job);
        return snapshot(job);
      });
    }
    async function refresh(job, requireFound = false) {
      const result = await call('/playlist/import/task/status/v2', { taskIds: JSON.stringify([job.taskId]) });
      if (result?.status !== 200 || Number(result.json?.code) !== 200) {
        throw new Error('查询迁移进度失败（HTTP ' + (result?.status || 0) + '/code ' + (result?.json?.code ?? '未知') + '）；任务保留，请稍后刷新，不要重新提交');
      }
      const observed = observe(result.json.data, job.taskId);
      if (requireFound && !observed.details.length) throw new Error('未读取到此任务的有效状态，请核对 ID；没有覆盖已有记录');
      job.details = observed.details;
      const candidatePlaylistId = observed.playlistId || job.playlistId || null;
      job.playlistId = null; job.trackCount = null;
      job.status = 'observed';
      job.message = observed.details.length ? '已读取网易云任务状态。请核对生成歌单的版本、漏歌和顺序。'
        : '网易云尚未返回可识别的任务进度，请稍后刷新或到网易云查看。';
      if (candidatePlaylistId) {
        // 有歌单 ID 时只读核实归属与实际数量，不推断缺失曲目已经全部导入。
        try {
          const detail = await call('/v3/playlist/detail', { id: candidatePlaylistId, n: 0, s: 0 });
          if (detail?.status === 200 && Number(detail.json?.code) === 200
            && String(detail.json.playlist?.id) === candidatePlaylistId
            && String(detail.json.playlist?.creator?.userId) === job.userId) {
            const count = detail.json.playlist.trackCount;
            job.playlistId = candidatePlaylistId;
            if (Number.isSafeInteger(count) && count >= 0) job.trackCount = count;
          } else { job.playlistId = null; job.trackCount = null; }
        } catch (_) { /* 保留任务，下一次可继续查询。 */ }
      }
      await save(job);
      return snapshot(job);
    }
    async function status(requestId) {
      return lock(requestId, async () => {
        const job = await read(requestId);
        return job.taskId ? refresh(job) : snapshot(job);
      });
    }
    async function attach(body) {
      if (!id(body?.taskId)) throw new Error('请填写网易云返回的数字任务 ID');
      return lock(body.requestId, async () => {
        const job = await read(body.requestId);
        if (job.taskId && job.taskId !== String(body.taskId)) throw new Error('此记录已有任务 ID，不能更换');
        return refresh({ ...job, taskId: String(body.taskId) }, true);
      });
    }
    return { submit, status, attach };
  }
  const api = { create, observe };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEMigrationService = api;
})();
