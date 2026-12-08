'use strict';
(() => {
  function create({ el, bridge, render, login, storage, scope, doc, url, model, active, fetchPage, lookupAlbum,
    copyText = text => navigator.clipboard.writeText(text),
    downloadText = (text, name) => {
      const href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a'); link.href = href;
      link.download = (name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100) || 'RYM list') + '.txt';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } }) {
    const state = { source: model.canonical(url), name: (doc.querySelector('h1')?.textContent || 'RYM list').trim(),
      closed: false,
      migration: { reading: false, ready: false, text: '', pages: 0, total: 0, count: 0, excluded: [], error: '', message: '', copying: false,
        converted: [], failures: [], blocked:null, resolving: 0, albumTotal: 0, elapsed: 0,
        name: '', accepted: false, submitting: false, querying: false, requestId: null, job: null, attach: '' } };
    const update = () => { if (!state.closed && active()) render(); };
    const alive = () => !state.closed && active();
    const sleep = () => new Promise(resolve => setTimeout(resolve, 200));
    async function readList(onPage) {
      const entries = [], seen = new Set();
      const current = model.pageNumber(url) === 1 ? doc : await fetchPage(state.source);
      let page = model.parse(current, state.source), address = state.source;
      while (page) {
        if (!alive()) throw new Error('面板已关闭');
        if (seen.has(address) || seen.size >= 50) throw new Error('分页循环或超过 50 页，已停止读取');
        if (!page.entries.length) throw new Error('页面未读取到音乐条目，可能需要站点验证；本次列表尚不完整');
        seen.add(address);
        const offset = entries.length;
        entries.push(...page.entries.map(entry => ({ ...entry, position: offset + entry.position })));
        if (entries.length > 1000) throw new Error('list 超过 1000 个条目，已停止读取');
        onPage(entries, seen.size);
        if (!page.next) break;
        await sleep(); if (!alive()) throw new Error('面板已关闭');
        address = model.safePage(page.next, state.source);
        page = model.parse(await fetchPage(address), address);
      }
      return { entries, pages: seen.size };
    }
    let conversion = null,songs;
    async function convertEntries(indices) {
      const output = state.migration;
      const { entries, converted } = conversion;
      const cache = new Map();
      const began = Date.now();
      output.failures = [];
      output.blocked=null;
      let cursor = 0,halted=false;
      async function convert(index) {
        const entry = entries[index];
        if (!entry.title?.trim() || !entry.artist?.trim()) return;
        if(songs?.skipped().some(e=>NEAlbumSongsUI.entryKey(e)===NEAlbumSongsUI.entryKey(entry))){entry.migrationReason='Deezer 未匹配，按你的选择跳过';return;}
        output.message = '正在读取专辑代表曲（' + Math.min(output.resolving + 1, output.albumTotal) + '/' + output.albumTotal + '）：' + entry.title; update();
        const query = JSON.stringify([entry.url || '', entry.title, entry.artist]);
        if (!cache.has(query)) cache.set(query, (async () => {
          const representative=songs?.mode()==='representative';
          const found = representative?(await songs.cachedMany([entry]))[0]:lookupAlbum ? await lookupAlbum(entry)
            : await bridge('/metadata/album-representative?title=' + encodeURIComponent(entry.title) + '&artist=' + encodeURIComponent(entry.artist), { timeout: 75000 });
          if(representative&&!found)throw Error('尚无已核对代表曲，请先用 Deezer 查询并核对保存，或切换代表曲方式');
          if (!alive()) return null;
          if (!found?.ok) throw Object.assign(new Error(found?.message || '未返回有效结果'),{batchPaused:found?.batchPaused,url:found?.url});
          if (found.found === true && found.title?.trim() && found.artist?.trim()) {
            return { type: 'song', title: found.title, artist: found.artist, album: found.album || entry.title, provider: found.provider, metadataUrl: found.url, evidence: found.evidence };
          }
          if (found.found === false) return { migrationReason: found.reason || '外部曲库未找到可用代表曲' };
          throw new Error('代表曲响应无效');
        })());
        const resolved = await cache.get(query);
        if (!alive() || !resolved) return;
        entries[index] = { ...entry, ...resolved };
        if (resolved.type === 'song') converted[index] = { position: entry.position, title: entry.title, artist: entry.artist,
          album: resolved.album, provider: resolved.provider, metadataUrl: resolved.metadataUrl, evidence: resolved.evidence, song: resolved.title, songArtist: resolved.artist };
      }
      async function worker() {
        while (alive() && !halted && cursor < indices.length) {
          const index = indices[cursor++];
          try { await convert(index); }
          catch (err) {
            if(err.batchPaused){halted=true;output.blocked ||= {url:err.url||entries[index].url,message:err.message};continue;}
            if (alive()) output.failures.push({ index, position: entries[index].position, title: entries[index].title,
              artist: entries[index].artist, message: err.message || '代表曲查询失败' });
          } finally { if (alive()) { if(entries[index].type!=='album'||output.failures.some(f=>f.index===index)||entries[index].migrationReason||!entries[index].title?.trim()||!entries[index].artist?.trim())output.resolving++; update(); } }
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, indices.length) }, worker));
      if (!alive()) return;
      output.elapsed = Math.round((Date.now() - began) / 100) / 10;
      output.failures.sort((a, b) => a.index - b.index);
      output.converted = converted.filter(Boolean);
      if(output.blocked)throw Error('RYM 读取暂停，后续专辑尚未读取；成功结果已保留。'+output.blocked.message);
      if (output.failures.length) throw new Error('已处理全部 ' + output.albumTotal + ' 张专辑，其中 ' + output.failures.length
        + ' 张代表曲查询失败，已保留 ' + output.converted.length + ' 张成功结果。请查看失败明细并单独重试；清单完整前不会导出或提交。首个失败：'
        + output.failures[0].title + '：' + output.failures[0].message
        + '。确认某一项无法取得代表曲（例如原专辑页本身没有曲目表）时，可排除该项后继续，排除项会写进「未包含」清单。');
      publish();
    }
    // 只有全部失败都已处理才发布清单；排除项按原规则进「未包含」明细，不改动其余条目。
    function publish() {
      const output = state.migration;
      output.converted = conversion.converted.filter(Boolean);
      if (output.failures.length||output.blocked) return false;
      Object.assign(output, model.migration(conversion.entries), { ready: true, message: '' });
      output.name ||= state.name;
      return true;
    }
    // 用户显式排除一个无法取得代表曲的条目；不静默丢弃，理由写进未包含清单。
    function excludeFailure(index) {
      const output = state.migration;
      if (busyNow() || !conversion) return;
      const item = output.failures.find(entry => entry.index === index);
      if (!item) return;
      conversion.entries[index] = { ...conversion.entries[index],
        migrationReason: '代表曲查询失败，已按你的选择排除：' + item.message };
      output.failures = output.failures.filter(entry => entry.index !== index);
      output.failures.sort((a, b) => a.index - b.index);
      output.error = output.failures.length ? '仍有 ' + output.failures.length + ' 项代表曲失败，可排除或重试' : '';
      publish(); update();
    }
    // 一次性跳过全部失败项：想先拿一份清单去迁移时，不必逐项点排除。
    function excludeAllFailures() {
      const output = state.migration;
      if (busyNow() || !conversion || !output.failures.length) return;
      for (const item of output.failures) {
        conversion.entries[item.index] = { ...conversion.entries[item.index],
          migrationReason: '代表曲查询失败，已按你的选择排除：' + item.message };
      }
      output.failures = [];
      output.error = '';
      publish(); update();
    }
    async function retryFailed() {
      const output = state.migration;
      if (busyNow() || !conversion || (!output.failures.length&&!output.blocked)) return;
      const indices = conversion.entries.map((e,i)=>e.type==='album'&&!e.migrationReason&&e.title?.trim()&&e.artist?.trim()?i:-1).filter(i=>i>=0);
      Object.assign(output, { reading: true, ready: false, text: '', count: 0, error: '', message: '', accepted: false,
        resolving: output.albumTotal - indices.length }); update();
      try { await convertEntries(indices); }
      catch (err) { output.message = ''; output.error = err.message || '代表曲查询失败'; }
      finally { output.reading = false; update(); }
    }
    async function generateMigration() {
      const output = state.migration;
      if (busyNow() || output.copying) return;
      conversion = null;
      Object.assign(output, { reading: true, ready: false, text: '', count: 0, pages: 0, total: 0, excluded: [], converted: [], failures: [], blocked:null, resolving: 0, albumTotal: 0, elapsed: 0, error: '', message: '', accepted: false }); update();
      try {
        // 独立读取，不触碰旧版匹配缓存、选择、冷却和已创建的任务。
        const result = await readList((entries, pages) => { output.pages = pages; output.total = entries.length; update(); });
        if (!alive()) return;
        const entries = result.entries.map(entry => ({ ...entry }));
        output.albumTotal = entries.filter(entry => entry.type === 'album').length; update();
        conversion = { entries, converted: [] };
        await convertEntries(entries.map((entry, index) => entry.type === 'album' ? index : -1).filter(index => index >= 0));
      } catch (err) { output.message = ''; output.error = err.message || '读取列表失败'; }
      finally { output.reading = false; update(); }
    }
    async function copyMigration() {
      const output = state.migration;
      if (!output.ready || !output.text || output.copying) return;
      output.copying = true; output.error = ''; output.message = '';
      try {
        // 保持在用户点击的调用链中发起剪贴板写入。
        await copyText(output.text);
        output.message = '已复制。请到网易云「歌单导入 / 歌单迁移 → 文字导入」粘贴，并核对匹配结果。';
      } catch (_) { output.error = '复制未成功，请点击文本框后全选复制，或下载 TXT。'; }
      finally { output.copying = false; update(); }
    }
    function downloadMigration() {
      const output = state.migration;
      if (!output.ready || !output.text) return;
      try { downloadText(output.text, state.name); output.error = ''; output.message = 'TXT 已下载；打开文件并复制内容，到网易云文字导入中粘贴。'; }
      catch (_) { output.error = '下载未成功，请点击文本框后全选复制。'; }
      update();
    }
    const busyNow = () => state.migration.reading || state.migration.submitting || state.migration.querying;
    const migrationKey = async () => 'ne_migration_resume_v1:' + await scope() + ':' + state.source;
    async function queryMigration() {
      const output = state.migration;
      if (busyNow() || !output.requestId) return;
      output.querying = true; output.error = ''; update();
      try {
        const result = await bridge('/playlist/migrate/status?requestId=' + encodeURIComponent(output.requestId), { timeout: 45000 });
        if (!result?.ok || result.requestId !== output.requestId) throw new Error(result?.message || '迁移进度未返回，请稍后刷新');
        output.job = result;
      } catch (err) { output.error = err.message; }
      finally { output.querying = false; update(); }
    }
    async function restoreMigration() {
      try {
        if (!storage?.get) return;
        const key = await migrationKey(), saved = (await storage.get(key))[key];
        if (!alive() || !saved?.requestId) return;
        const output = state.migration;
        output.requestId = saved.requestId; output.name = saved.name || state.name;
        await queryMigration();
      } catch (err) { state.migration.error = err.message || '恢复迁移记录失败'; }
    }
    async function submitMigration() {
      const output = state.migration;
      if (busyNow() || !output.ready || !output.text || !output.accepted
        || (output.requestId && output.job?.status !== 'rejected')) return;
      if (!login().loggedIn) { output.error = '请先在扩展中连接网易云账号'; update(); return; }
      const name = output.name.trim();
      if (!name || name.length > 120) { output.error = '歌单名不能为空，且最多 120 字'; update(); return; }
      output.submitting = true; output.error = ''; output.message = ''; update();
      try {
        const requestId = crypto.randomUUID();
        // 先记住同一提交令牌；响应丢失也只查状态，绝不换令牌重放创建。
        await storage.set({ [await migrationKey()]: { requestId, name } });
        output.requestId = requestId; output.job = null;
        const result = await bridge('/playlist/migrate/submit', { method: 'POST', timeout: 45000, body: {
          requestId, name, text: output.text, source: state.source, userId: login().profile?.userId,
          confirmDefaultVisibility: true,
        } });
        if (!result?.ok || result.requestId !== requestId) throw new Error(result?.message || '未收到提交结果');
        output.job = result;
      } catch (err) {
        output.error = (err.message || '连接中断') + (output.requestId ? '；提交结果未确认，请刷新迁移进度或先查看网易云，勿重复创建。' : '；尚未发送迁移请求。');
      } finally { output.submitting = false; update(); }
    }
    async function attachMigration() {
      const output = state.migration;
      if (busyNow() || !output.requestId) return;
      output.querying = true; output.error = ''; update();
      try {
        const result = await bridge('/playlist/migrate/attach', { method: 'POST', timeout: 45000,
          body: { requestId: output.requestId, taskId: output.attach.trim() } });
        if (!result?.ok) throw new Error(result?.message || '绑定任务失败');
        output.job = result;
      } catch (err) { output.error = err.message; }
      finally { output.querying = false; update(); }
    }
    async function restore() {
      if (!busyNow()) await restoreMigration();
      update();
    }
    function view() {
      const busy = busyNow();
      const box = el('section', { class: 'list-import', 'aria-label': '导入 RYM list' });
      box.appendChild(el('div', { class: 'playlist-title', text: 'RYM list → 网易云歌单' }));
      const output = state.migration;
      const migration = el('section', { class: 'list-migration', 'aria-label': '官方文字迁移' });
      migration.appendChild(el('div', { class: 'playlist-target', text: '官方文字迁移 · 推荐' }));
      if(globalThis.NEAlbumSongsUI&&!busy){
        songs ||= NEAlbumSongsUI.create({storage,active:alive,onModeChange:()=>{conversion=null;Object.assign(output,{ready:false,text:'',converted:[],failures:[],excluded:[],error:'',blocked:null});update();},check:async()=>{if(!alive()||busyNow())throw Error('请在当前 list 读取结束后操作');},
          getEntries:async()=>{const entries=conversion?.entries||(await readList(()=>{})).entries;return entries.filter(e=>e.type==='album');}});
        migration.appendChild(songs.element);
      }
      migration.appendChild(el('p', { class: 'playlist-help', text: '读取完整 list，单曲保留原信息；专辑只使用已核对的 Deezer 代表曲，按原顺序生成「歌名 - 歌手」并保留重复项。请先查询、核对并保存；未匹配项跳过，可用按钮选择查看。结果本机缓存 30 天。' }));
      migration.appendChild(el('p', { class: 'playlist-help', text: '单张查询失败会继续处理其余条目，保留成功结果，结束后可只重试失败项。存在查询失败时不能导出或提交；完成后可复制、下载，或连接网易云账号批量迁移。' }));
      migration.appendChild(el('button', { class: 'chip play playlist-confirm', disabled: busy || output.copying ? '' : undefined,
        text: output.reading ? '正在读取 list…' : output.ready ? '重新生成迁移文本' : '生成迁移文本', onclick: generateMigration }));
      if (output.reading || output.ready || output.error) migration.appendChild(el('p', { class: 'playlist-help', role: 'status',
        text: '已读取 ' + output.pages + ' 页 · ' + output.total + ' 个条目' + (output.albumTotal ? ' · 专辑已处理 ' + output.resolving + '/' + output.albumTotal : '') + (output.elapsed ? ' · 用时 ' + output.elapsed + ' 秒' : '') + (output.ready ? ' · 可导出歌曲 ' + output.count + ' 首' : '') }));
      if(output.blocked){
        migration.appendChild(el('p',{class:'status',text:'整批暂停，后续专辑尚未读取；不是这些专辑都没有代表曲。'}));
        migration.appendChild(el('a',{href:output.blocked.url,target:'_blank',rel:'noopener noreferrer',text:'打开 RYM 原专辑页 ↗'}));
        migration.appendChild(el('button',{class:'chip',disabled:busy?'':undefined,text:'继续读取未完成项',onclick:retryFailed}));
      }
      if (output.failures.length) {
        const failures = el('details', { class: 'migration-excluded', open: '' });
        failures.appendChild(el('summary', { text: '代表曲查询失败 ' + output.failures.length + ' 项 · 成功结果已保留' }));
        for (const item of output.failures) {
          failures.appendChild(el('p', { class: 'playlist-help',
            text: item.position + '. ' + item.title + ' — ' + item.artist + '：' + item.message }));
          failures.appendChild(el('button', { class: 'chip', disabled: busy ? '' : undefined,
            text: '排除第 ' + item.position + ' 项', onclick: () => excludeFailure(item.index) }));
        }
        failures.appendChild(el('p', { class: 'playlist-help', text: '排除只影响本次清单：该项会写进「未包含」并需要你在提交前确认；不会把专辑名或别的歌曲当成代表曲。' }));
        migration.appendChild(failures);
        migration.appendChild(el('button', { class: 'chip', disabled: busy ? '' : undefined,
          text: '重试失败的 ' + output.failures.length + ' 项', onclick: retryFailed }));
        migration.appendChild(el('button', { class: 'chip', disabled: busy ? '' : undefined,
          text: '跳过全部失败（' + output.failures.length + ' 项）', onclick: excludeAllFailures }));
        migration.appendChild(el('p', { class: 'playlist-help',
          text: '跳过会把这几项一次性写进「未包含」并立即生成其余清单，提交前仍要勾选确认；想重新确认某项，用上面的单项排除或重试。' }));
      }
      if (output.ready) {
        if (output.text) {
          migration.appendChild(el('textarea', { class: 'list-input migration-text', readonly: '', rows: '8',
            'aria-label': '迁移歌曲文本', spellcheck: 'false', text: output.text }));
          migration.appendChild(el('button', { class: 'chip', text: output.copying ? '复制中…' : '复制迁移文本',
            disabled: output.copying ? '' : undefined, onclick: copyMigration }));
          migration.appendChild(el('button', { class: 'chip', text: '下载 TXT', onclick: downloadMigration }));
          migration.appendChild(el('p', { class: 'playlist-help', text: '在网易云打开「歌单导入 / 歌单迁移 → 文字导入」并粘贴，具体入口以客户端为准。清单保留原始顺序和重复项，请核对匹配版本、漏歌及顺序。' }));
        } else migration.appendChild(el('p', { class: 'playlist-help', text: '没有可导出的歌曲，请查看未包含条目的原因。' }));
        if (output.converted.length) {
          const converted = el('details', { class: 'migration-excluded' });
          converted.appendChild(el('summary', { text: '已将 ' + output.converted.length + ' 张专辑转换为代表曲 · 点击核对' }));
          for (const item of output.converted) {
            converted.appendChild(el('p', { class: 'playlist-help',
              text: item.position + '. ' + item.title + ' — ' + item.artist + ' → ' + item.song + ' — ' + item.songArtist + '（' + item.provider + ' 专辑：' + item.album + '）' }));
            if(item.provider==='Deezer'&&/^https:\/\/www\.deezer\.com\/album\/[1-9]\d*$/.test(item.metadataUrl||''))converted.appendChild(el('a',{href:item.metadataUrl,target:'_blank',rel:'noopener noreferrer',text:'Deezer 专辑 ↗'}));
            if(item.evidence)converted.appendChild(el('p',{class:'playlist-help',text:item.evidence}));
          }
          migration.appendChild(converted);
        }
        if (output.excluded.length) {
          const known=new Set((songs?.skipped()||[]).map(e=>NEAlbumSongsUI.entryKey(e)));
          if(known.size&&output.excluded.every(e=>known.has(NEAlbumSongsUI.entryKey(e))))migration.appendChild(el('p',{class:'playlist-help',text:'已跳过 '+output.excluded.length+' 项，可在上方未匹配按钮选择查看。'}));
          else if(globalThis.NEAlbumSongsUI) migration.appendChild(NEAlbumSongsUI.createUnmatched(output.excluded.map(item=>({...item,url:conversion?.entries.find(e=>e.position===item.position)?.url})),{label:'查看未包含'}));
          else migration.appendChild(el('p',{class:'playlist-help',text:'未包含 '+output.excluded.length+' 项'}));
        }
      }
      if (output.ready && output.text && (!output.requestId || output.job?.status === 'rejected')) {
        migration.appendChild(el('label', { class: 'list-field' }, [el('span', { text: '迁移歌单名称' }),
          el('input', { class: 'list-input', value: output.name, maxlength: '120', disabled: busy ? '' : undefined,
            oninput: event => { output.name = event.target.value; } }),
        ]));
        migration.appendChild(el('p', { class: 'playlist-help', text: '网易云会在当前账号创建新歌单，按默认可见性处理，可能公开；此入口不保证私密。匹配由网易云完成，请核对版本、漏歌与顺序。' }));
        migration.appendChild(el('label', { class: 'list-field' }, [el('input', { type: 'checkbox', checked: output.accepted ? '' : undefined,
          disabled: busy ? '' : undefined, onchange: event => { output.accepted = event.target.checked; update(); } }),
          ' 我已核对清单，确认省略未包含的条目，并接受网易云默认歌单可见性',
        ]));
        migration.appendChild(el('button', { class: 'chip play playlist-confirm',
          text: output.submitting ? '正在提交批量迁移…' : output.job?.status === 'rejected' ? '重新提交批量迁移' : '确认并直接迁移 ' + output.count + ' 首',
          disabled: busy || !output.accepted ? '' : undefined, onclick: submitMigration }));
      }
      if (output.requestId) {
        const job = output.job;
        migration.appendChild(el('p', { class: 'playlist-result', role: 'status', text: job?.message || '提交记录已保存，请查询迁移进度；勿重复创建歌单。' }));
        if (job?.taskId) migration.appendChild(el('p', { class: 'playlist-help', text: '网易云任务 ID：' + job.taskId }));
        if (job?.details?.length) {
          const details = el('details', { class: 'migration-excluded' });
          details.appendChild(el('summary', { text: '网易云返回的迁移进度' }));
          for (const detail of job.details) details.appendChild(el('p', { class: 'playlist-help', text: detail }));
          migration.appendChild(details);
        }
        if (job?.playlistId) migration.appendChild(el('a', { target: '_blank', rel: 'noopener',
          href: 'https://music.163.com/#/playlist?id=' + job.playlistId,
          text: '查看迁移歌单' + (job.trackCount !== null && job.trackCount !== undefined ? ' · 已读取 ' + job.trackCount + ' 首' : '') + ' ↗' }));
        else migration.appendChild(el('a', { target: '_blank', rel: 'noopener', href: 'https://music.163.com/#/my/m/music/playlist', text: '到网易云查看我的歌单 ↗' }));
        migration.appendChild(el('button', { class: 'chip', text: output.querying ? '正在查询迁移进度…' : '刷新迁移进度',
          disabled: busy ? '' : undefined, onclick: queryMigration }));
        if (!job?.taskId && (!job || ['submitting', 'uncertain'].includes(job.status))) {
          migration.appendChild(el('input', { class: 'list-input', value: output.attach, 'aria-label': '网易云迁移任务 ID',
            placeholder: '已有任务 ID？填写数字 ID 后绑定查询', disabled: busy ? '' : undefined,
            oninput: event => { output.attach = event.target.value; } }));
          migration.appendChild(el('button', { class: 'chip', text: '绑定迁移任务', disabled: busy ? '' : undefined, onclick: attachMigration }));
        }
      }
      if (output.message) migration.appendChild(el('p', { class: 'playlist-result', role: 'status', text: output.message }));
      if (output.error) migration.appendChild(el('p', { class: 'status error', role: 'status', text: output.error }));
      box.appendChild(migration);
      return box;
    }
    return { state, render: view, restore,
      migrationEntries: () => state.migration.ready && conversion ? conversion.entries.filter(entry=>entry.type==='song'&&!entry.migrationReason).map(entry=>({...entry})) : [],
      generateMigration, retryFailed, excludeFailure, excludeAllFailures, copyMigration, downloadMigration, submitMigration, queryMigration, attachMigration,
      destroy() { state.closed = true; songs?.dispose(); } };
  }
  const api = { create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEListImportUI = api;
})();
