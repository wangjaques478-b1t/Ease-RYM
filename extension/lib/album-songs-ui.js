'use strict';
(() => {
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const entryKey = e => JSON.stringify([clean(e.title).toLowerCase(), clean(e.artist).toLowerCase()]);
  const cacheKey = e => 'ne_deezer_representative_v1:' + entryKey(e);
  let sequence = 0;
  const node = (tag, text = '') => { const n = document.createElement(tag); n.textContent = text; return n; };
  async function cachedMany(storage, entries) {
    const keys = entries.map(cacheKey), data = await storage.get([...new Set(keys)]);
    return keys.map(k => { const hit = data?.[k]; return hit?.expires > Date.now() && hit.result?.provider === 'Deezer' && clean(hit.result.title) && clean(hit.result.artist)
      ? { ...hit.result, ok: true, found: true, cached: true } : null; });
  }
  function releaseUrl(value) {
    const page = globalThis.EaseAOTY?.route(value);
    if (page?.type === 'album') return page.sourceUrl;
    try { const u = new URL(value); if (u.protocol === 'https:' && !u.username && !u.password && !u.port
      && /(^|\.)(rateyourmusic|sonemic)\.com$/.test(u.hostname) && /^\/release\/[^/]+\/[^/]+\/[^/]+\/?$/.test(u.pathname)) return u.origin + u.pathname; } catch (_) {}
    return '';
  }
  function createUnmatched(entries, { label = '查看未匹配' } = {}) {
    const element = node('div'); element.className = 'migration-excluded';
    if (!entries.length) return element;
    const toggle = node('button', label + '（' + entries.length + '）'); toggle.className = 'chip';
    const box = node('div'), id = 'deezer-unmatched-' + (++sequence); box.id = id; box.hidden = true;
    toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-controls', id);
    const select = node('select'); select.setAttribute('aria-label', label === '查看未匹配' ? '选择未匹配专辑' : '选择待处理专辑'); select.style.maxWidth = '100%';
    entries.forEach((entry, index) => { const option = node('option', [entry.artist, entry.title].filter(Boolean).join(' / ')); option.value = String(index); select.append(option); });
    const reason = node('p'), open = node('button', '打开所选专辑'); open.className = 'chip';
    function choose() { const entry = entries[Number(select.value) || 0]; reason.textContent = entry.reason || entry.message || '本次未匹配'; open.disabled = !releaseUrl(entry.url); }
    select.addEventListener('change', choose);
    open.addEventListener('click', () => { const url = releaseUrl(entries[Number(select.value) || 0].url); if (url) window.open(url, '_blank', 'noopener,noreferrer'); });
    toggle.addEventListener('click', () => { box.hidden = !box.hidden; toggle.setAttribute('aria-expanded', String(!box.hidden)); });
    box.append(select, reason, open); element.append(toggle, box); choose(); return element;
  }
  async function saveReviewed(rows, storage, check = async () => {}) {
    const values = {}, expires = Date.now() + 30 * 86400000;
    for (const row of rows) {
      const source = row.result;
      if (source?.provider !== 'Deezer' || !/^https:\/\/www\.deezer\.com\/album\/[1-9]\d*$/.test(source.url || '')) throw Error('歌曲来源无效，请重新查询');
      const song = clean(row.song), artist = clean(source.artist);
      if (!song || song.length > 500 || !artist || /[\r\n\t|]/.test(String(row.song))) throw Error('请填写单一、已确认的歌曲名称');
      if(values[cacheKey(row.entry)]&&values[cacheKey(row.entry)].result.title!==song)throw Error('同一专辑的重复行歌曲不同，请统一后保存');
      values[cacheKey(row.entry)] = { expires, result: { ok: true, found: true, title: song, artist, album: clean(source.album), provider: 'Deezer', selection: 'representative',
        url: source.url, ...(/^https:\/\/www\.deezer\.com\/track\/[1-9]\d*$/.test(source.trackUrl || '') ? { trackUrl: source.trackUrl } : {}),
        evidence: '用户已核对；' + (song !== source.title ? '歌名经用户编辑；' : '') + clean(source.evidence) } };
    }
    if (!Object.keys(values).length) throw Error('没有可保存的匹配歌曲');
    await check(); await storage.set(values); return Object.keys(values).length;
  }
  function create({ getEntries, storage, check = async () => {}, active = () => true,
    send = msg => new Promise(resolve => chrome.runtime.sendMessage(msg, result => resolve(chrome.runtime.lastError ? { ok: false, message: '扩展后台无响应，请重新加载扩展' } : result))) }) {
    const element = node('section'); element.className = 'migration-excluded'; element.setAttribute('aria-label', 'Deezer 代表曲查询');
    element.append(node('h3', 'Deezer 批量查代表曲'), node('p', '每张专辑取艺人、专辑名匹配后排名靠前的歌曲。核对后保存，未匹配直接跳过；不使用其他曲库补查，不自动提交歌单。'));
    const run = node('button', '用 Deezer 查询代表曲'), pause = node('button', '暂停查询'), enable = node('button', '启用 Deezer 查询'), status = node('p');
    const unmatched = node('div'), preview = node('div'); pause.hidden = enable.hidden = true;
    for (const b of [run, pause, enable]) b.className = 'chip';
    status.setAttribute('role', 'status'); element.append(run, pause, enable, status, unmatched, preview);
    let id, busy = false, disposed = false, entries = [], skips = [], revision = 0;
    const alive = () => !disposed && active();
    const guard = async () => { if (!alive()) throw Error('当前面板已关闭'); await check(); };
    const stop = async () => { if (id) await send({ type: 'albumSongsStop', id }); };
    enable.addEventListener('click', async () => {
      try {
        if (globalThis.chrome?.permissions?.request) { const granted = await chrome.permissions.request({ origins: ['https://api.deezer.com/*'] }); enable.hidden = granted; status.textContent = granted ? 'Deezer 已启用，可以开始查询' : '未获得 Deezer 访问权限'; }
        else chrome.runtime.sendMessage({ type: 'openSettings' });
      } catch (error) { status.textContent = error.message; }
    });
    pause.addEventListener('click', () => { pause.disabled = true; status.textContent = '正在暂停，已发出的请求结束后停止；尚未查询项保留'; void stop(); });
    function show(report, rev) {
      const rows = [], pending = []; skips = []; preview.textContent = ''; unmatched.textContent = '';
      const details = node('details'); details.append(node('summary', '查看并核对匹配歌曲'));
      for (let i = 0; i < report.rows.length; i++) {
        const row = report.rows[i], entry = entries[i]; if (!entry) continue;
        if (row.state === 'unmatched') { skips.push({ ...entry, reason: row.reason }); continue; }
        if (row.state !== 'found' || !row.result) { pending.push({ ...entry, reason: row.reason || '尚未查询，请继续处理' }); continue; }
        const saved = { entry, result: row.result, song: row.result.title }; rows.push(saved);
        const wrap = node('div'); wrap.append(node('p', entry.artist + ' / ' + entry.title + (row.result.cached ? '（复用缓存）' : '')));
        const title = node('input'); title.value = saved.song; title.style.width = '100%'; title.setAttribute('aria-label', entry.title + '代表曲'); title.addEventListener('input', () => { saved.song = title.value; });
        wrap.append(title, node('p', row.result.artist + ' · ' + (row.result.album || entry.title)), node('p', row.result.evidence || ''));
        if (/^https:\/\/www\.deezer\.com\/album\/[1-9]\d*$/.test(row.result.url || '')) { const a = node('a', '查看 Deezer 专辑 ↗'); a.href = row.result.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; wrap.append(a); }
        details.append(wrap);
      }
      if (skips.length) unmatched.append(createUnmatched(skips));
      if (pending.length) unmatched.append(createUnmatched(pending, { label: '查看待处理' }));
      status.textContent = '已匹配 ' + rows.length + ' / ' + entries.length + '；已跳过 ' + skips.length + '；待处理 ' + pending.length + ' · 用时 ' + Math.round((report.elapsedMs || 0) / 1000) + ' 秒'
        + (report.paused ? '。' + (report.message || '查询已暂停') : '');
      if (!rows.length) return;
      details.firstChild.textContent = '查看并核对匹配歌曲（' + rows.length + '）'; preview.append(details);
      const label = node('label', ' 我已核对歌曲及所属专辑，保存匹配结果；未匹配项跳过'), confirm = node('input'); confirm.type = 'checkbox'; label.prepend(confirm);
      const apply = node('button', '保存已核对的 Deezer 歌曲'); apply.className = 'chip'; apply.disabled = true;
      confirm.addEventListener('change', () => { apply.disabled = !confirm.checked; }); preview.append(label, apply);
      apply.addEventListener('click', async () => {
        if (!confirm.checked || busy || rev !== revision) return;
        apply.disabled = true;
        try { const count = await saveReviewed(rows, storage, guard); status.textContent = '已保存 ' + count + ' 张代表曲，跳过 ' + skips.length + ' 张未匹配。现在可生成迁移文本。'; preview.textContent = ''; }
        catch (error) { status.textContent = error.message; apply.disabled = false; }
      });
    }
    run.addEventListener('click', async () => {
      if (busy) return; busy = true; run.disabled = true; pause.hidden = false; pause.disabled = false; enable.hidden = true; preview.textContent = ''; unmatched.textContent = ''; skips = []; const rev = ++revision;
      try {
        await guard(); entries = (await getEntries()).map(e => ({ ...e })); await guard(); id = crypto.randomUUID();
        const started = await send({ type: 'albumSongsStart', id, entries: entries.map(e => ({ title: e.title, artist: e.artist })) });
        if (!started?.ok) throw Error(/未知消息类型/.test(started?.message||'')?'扩展后台仍是旧版本，请重新加载原 Ease RYM 后重新打开批处理页':started?.message || 'Deezer 查询未启动');
        if (started.protocolVersion !== 3) throw Error('扩展后台版本不匹配，请重新加载原 Ease RYM');
        while (alive()) {
          await guard(); const state = await send({ type: 'albumSongsStatus', id });
          if (!state?.ok) throw Error(state?.message || 'Deezer 查询进度读取失败');
          status.textContent = (state.report?.stage || 'Deezer 查询中') + ' · ' + (state.report?.completed || 0) + ' / ' + entries.length;
          if (state.done) { await guard(); if (state.report?.provider !== 'Deezer') throw Error('查询来源不匹配，请重新加载原扩展'); show(state.report, rev); break; }
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
        if (!alive()) await stop();
      } catch (error) { status.textContent = error.message; enable.hidden = !/启用.*Deezer|访问权限/.test(error.message); await stop(); }
      finally { busy = false; run.disabled = false; pause.hidden = true; }
    });
    return { element, mode: () => 'representative', cachedMany: values => cachedMany(storage, values), skipped: () => skips,
      dispose() { disposed = true; revision++; void stop(); } };
  }
  const api = { create, createUnmatched, cachedMany, saveReviewed, entryKey, cacheKey };
  if (typeof module === 'object' && module.exports) module.exports = api; else globalThis.NEAlbumSongsUI = api;
})();
