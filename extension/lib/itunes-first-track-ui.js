'use strict';
(() => {
  const clean = x => String(x || '').replace(/\s+/g, ' ').trim();
  const entryKey = e => JSON.stringify([clean(e.title).toLowerCase(), clean(e.artist).toLowerCase()]);
  function create({ getEntries, storage, check = async () => {}, active = () => true, onModeChange = () => {},
    send = msg => new Promise(resolve => chrome.runtime.sendMessage(msg, result => resolve(chrome.runtime.lastError ? { ok: false, message: '扩展后台无响应，请重新加载扩展' } : result))) }) {
    const element = document.createElement('details'); element.className = 'migration-excluded'; element.open = true;
    const node = (tag, text = '') => { const n = document.createElement(tag); n.textContent = text; return n; };
    element.append(node('summary', 'iTunes 批量查专辑歌曲'), node('p', '默认按艺人和专辑搜索单曲，取匹配后排名靠前的歌曲作为代表曲；未命中再查艺人目录。搜索排名不代表播放热度。未匹配项列明并跳过，不会提交歌单。'));
    const modeSelect=node('select');modeSelect.setAttribute('aria-label','专辑歌曲选择方式');
    for(const [value,text] of [['representative','代表曲（按单曲搜索顺序）'],['first','首曲（原方式，包含前奏）']]){const o=node('option',text);o.value=value;modeSelect.append(o);}
    modeSelect.value='representative';
    const run = node('button', '用 iTunes 批量查代表曲'), pause = node('button', '暂停 iTunes 查询'), status = node('p'), preview = node('div');
    const settings = node('button', '打开账号 / 设置启用 iTunes'); settings.hidden = true;
    settings.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openSettings' }));
    pause.hidden = true; element.append(modeSelect,node('p','代表曲和首曲分别保存。使用模型导回的原首曲时，请切换到「首曲（原方式）」。'),run, pause, settings, status, preview);
    let busy = false, id, entries = [], skips = [], disposed = false, revision = 0,mode='representative';
    const alive = () => !disposed && active();
    const guard = async () => { if (!alive()) throw Error('当前面板已关闭'); await check(); };
    const stop = async () => { if (id) await send({ type: 'itunesStop', id }); };
    pause.addEventListener('click', () => { pause.disabled = true; status.textContent = '当前请求结束后暂停，尚未查询项不会作为未匹配跳过'; void stop(); });
    modeSelect.addEventListener('change',async()=>{
      if(busy)return;try{await guard();mode=modeSelect.value;revision++;skips=[];preview.textContent='';status.textContent='';run.textContent=mode==='representative'?'用 iTunes 批量查代表曲':'用 iTunes 批量查询首曲';onModeChange(mode);}
      catch(error){modeSelect.value=mode;status.textContent=error.message;}
    });
    function show(report, rev) {
      preview.textContent = ''; skips = [];
      const rows = [], skipped = [], unresolved = [];let cachedCount=0;
      for (let i = 0; i < report.rows.length; i++) {
        const row = report.rows[i], entry = entries[i]; if (!entry) continue;
        if (row.state === 'unmatched') { skipped.push(entry); preview.append(node('p', '已跳过：' + entry.artist + ' / ' + entry.title + ' · ' + row.reason)); continue; }
        if (row.state === 'pending') { unresolved.push(entry); continue; }
        if(row.result?.cached){cachedCount++;preview.append(node('p','复用缓存：'+entry.artist+' / '+entry.title+' → '+row.result.title));continue;}
        const wrap = node('div'); wrap.append(node('p', entry.artist + ' / ' + entry.title));
        const saved = { matches: [entry], song: row.result?.title || '', songArtist: row.result?.artist || entry.artist, networkResult: row.result,
          uncertain: row.state === 'review', reviewed: row.state !== 'review', error: '' };
        if (row.state === 'review') {
          const select = node('select'); select.setAttribute('aria-label', entry.title + '发行版本');
          const empty = node('option', '请选择核对后的发行版本'); empty.value = ''; select.append(empty);
          for (const [j, c] of (row.candidates || []).entries()) if (c.result) { const option = node('option', c.album + ' · ' + (c.releaseDate || '').slice(0, 10) + ' · ' + c.result.title); option.value = String(j); select.append(option); }
          select.addEventListener('change', () => { const result = row.candidates[select.value]?.result; saved.song = result?.title || ''; saved.songArtist = result?.artist || entry.artist; saved.networkResult = result; saved.reviewed = Boolean(result); title.value = saved.song; });
          wrap.append(node('p', row.reason), select);
          if (!(row.candidates || []).some(c => c.result)) { unresolved.push(entry); wrap.append(node('p', '此项尚未取得可核对首曲，请保留待处理')); preview.append(wrap); continue; }
        }
        const title = node('input'); title.value = saved.song; title.setAttribute('aria-label', entry.title + 'iTunes首曲'); title.style.width = '100%';
        title.addEventListener('input', () => { saved.song = title.value; }); wrap.append(title);
        if (row.result) wrap.append(node('p', (row.result.album || entry.title) + ' → ' + row.result.title + ' — ' + row.result.artist));
        if(row.result?.evidence)wrap.append(node('p',row.result.evidence));
        if(row.result?.url&&/^https:\/\/music\.apple\.com\/us\/album\/[1-9]\d*$/.test(row.result.url)&&!(row.candidates||[]).length){const a=node('a','查看歌曲所属专辑 ↗');a.href=row.result.url;a.target='_blank';a.rel='noopener noreferrer';wrap.append(a);}
        for (const c of (row.candidates || []).filter(c => c.result)) { const link = node('a', '查看 ' + c.album + ' ↗'); link.href = c.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; wrap.append(link); }
        rows.push(saved); preview.append(wrap);
      }
      // 暂停时保留成功候选，但绝不排除尚未尝试的行。
      skips = skipped;
      status.textContent = '新候选 ' + rows.length + '；复用缓存 ' + cachedCount + ' / ' + entries.length + '；已跳过 ' + skipped.length + '；尚未完成 ' + unresolved.length
        + ' · 用时 ' + Math.round((report.elapsedMs || 0) / 1000) + ' 秒' + (report.paused ? '。' + report.message : '');
      if(!rows.length){preview.append(node('p','当前没有需要保存的新候选；已有缓存可直接用于生成文本。'));return;}
      const label = node('label', ' 我已核对歌曲及所属专辑，保存到本机缓存；未匹配项跳过'), accept = node('input'); accept.type = 'checkbox'; label.prepend(accept);
      const apply = node('button', '保存已核对的 iTunes 歌曲'); apply.disabled = true;
      accept.addEventListener('change', () => { apply.disabled = !accept.checked; }); preview.append(label, apply);
      apply.addEventListener('click', async () => {
        if (!accept.checked || rev !== revision || busy) return;
        apply.disabled = true;
        try { await guard(); const count = await NEManualFirstTrack.save(rows, storage, guard); status.textContent = '已保存 ' + count + ' 张'+(mode==='representative'?'代表曲':'首曲')+'，跳过 ' + skips.length + ' 张未匹配。现在可生成迁移文本；未完成项仍需处理。'; preview.textContent = ''; }
        catch (error) { status.textContent = error.message; apply.disabled = false; }
      });
    }
    run.addEventListener('click', async () => {
      if (busy) return; busy = true; run.disabled = modeSelect.disabled = true; pause.hidden = false; pause.disabled = false; settings.hidden = true; preview.textContent = ''; skips = []; const rev = ++revision;
      try {
        await guard(); entries = (await getEntries()).map(e => ({ ...e })); await guard();
        id = crypto.randomUUID(); const started = await send({ type: 'itunesStart', id, mode, entries: entries.map(e => ({ title: e.title, artist: e.artist })) });
        if (!started?.ok) throw Error(started?.message || 'iTunes 查询未启动');
        if(started.protocolVersion!==2)throw Error('扩展后台版本不匹配，请在 Chrome 扩展管理页重新加载原 Ease RYM');
        while (alive()) {
          await guard(); const result = await send({ type: 'itunesStatus', id });
          if (!result?.ok) throw Error(result?.message || '查询进度读取失败');
          const report = result.report;
          status.textContent = (report?.stage || '查询中') + ' · ' + (report?.completed || 0) + ' / ' + entries.length + ' · ' + Math.round((report?.elapsedMs || 0) / 1000) + ' 秒';
          if (result.done) { await guard();if(report.mode!==mode)throw Error('扩展后台歌曲方式不匹配，请重新加载原 Ease RYM'); show(report, rev); break; }
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
        if (!alive()) await stop();
      } catch (error) { status.textContent = error.message; settings.hidden = !/启用.*iTunes|访问权限/.test(error.message); await stop(); }
      finally { busy = false; run.disabled = modeSelect.disabled = false; pause.hidden = true; }
    });
    async function cachedMany(values){
      const keys=values.map(e=>(mode==='representative'?'ne_album_representative_v1:':'ne_album_metadata_v1:')+entryKey(e));
      const data=await storage.get([...new Set(keys)]);
      return keys.map(k=>{const hit=data?.[k];return hit?.expires>Date.now()&&hit.result?.title&&hit.result?.artist?{ok:true,found:true,...hit.result,cached:true}:null;});
    }
    return { element, mode:()=>mode, cachedMany, skipped: () => skips, dispose() { disposed = true; revision++; void stop(); } };
  }
  const api = { create, entryKey };
  if (typeof module === 'object' && module.exports) module.exports = api; else globalThis.NEItunesFirstTrackUI = api;
})();
