'use strict';
(() => {
  // Reserve the same local intent across tabs before any remote creation.
  async function reserve(site, key, name, storage, previous, active) {
    return navigator.locks.request('ease-' + site.toLowerCase() + '-migrate:' + key, async () => {
      const prior = (await storage.get(key))[key];
      if (prior?.requestId && prior.requestId !== previous) return {existing:true, requestId:prior.requestId};
      if (!active()) throw Error('页面已变化，迁移已取消。');
      const requestId = crypto.randomUUID();
      await storage.set({[key]:{requestId,name}});
      return {requestId};
    });
  }
  function create({ el, bridge, render, login, storage, scope, doc, url, model, active, fetchPage, lookupAlbum,
    albumKey, cachedAlbums,
    copyText = text => navigator.clipboard.writeText(text),
    downloadText = (text, name) => {
      const href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a'); link.href = href;
      link.download = (name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100) || 'RYM list') + '.txt';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } }) {
    const site = model.site || 'RYM';
    const singlePage = model.currentPageOnly;
    const concurrencyOptions = (model.lookupConcurrencyOptions || []).filter(n => Number.isInteger(n) && n >= 1 && n <= 16);
    const defaultConcurrency = concurrencyOptions.includes(model.lookupConcurrency) ? model.lookupConcurrency : singlePage ? 1 : 3;
    const listLabel = singlePage ? site + ' 本页清单' : 'RYM list';
    const state = { source: model.canonical(url), name: (model.name?.(doc,url) || doc.querySelector('h1')?.textContent || listLabel).trim(),
      closed: false, lookupConcurrency: defaultConcurrency,
      migration: { reading: false, ready: false, text: '', pages: 0, total: 0, count: 0, excluded: [], error: '', message: '', copying: false,
        converted: [], failures: [], blocked:null, resolving: 0, albumTotal: 0, releaseTotal: 0, cachedTotal: 0, pendingTotal: 0, elapsed: 0,
        name: '', accepted: false, submitting: false, querying: false, requestId: null, job: null, attach: '' } };
    const update = () => { if (!state.closed && active()) render(); };
    const alive = () => !state.closed && active();
    const sleep = () => new Promise(resolve => setTimeout(resolve, 200));
    async function readList(onPage) {
      const entries = [], seen = new Set();
      const current = model.currentPageOnly || model.pageNumber(url) === 1 ? doc : await fetchPage(state.source);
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
    let conversion = null;
    const hasIdentity = entry => Boolean(entry.title?.trim() && entry.artist?.trim());
    const normText = value => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/\s+/g, ' ').trim();
    // 有站点键时按发行合并；旧调用没有键时，仍按 URL + 标题 + 艺人复用同一次查询。
    function keyFor(entry) {
      if (typeof albumKey === 'function') {
        try { const value = albumKey(entry); return typeof value === 'string' && value ? value : null; }
        catch (_) { return null; }
      }
      return JSON.stringify([entry.url || '', entry.title, entry.artist]);
    }
    // RYM 的同名不同发行不能靠标题+艺人旧缓存串版；按全清单识别后给这些行打内部标记。
    function markConflicts() {
      if (singlePage) return;
      const signatures = new Map();
      for (const entry of conversion.entries) {
        if (entry.type !== 'album' || !hasIdentity(entry)) continue;
        const key = keyFor(entry); if (!key) continue;
        const signature = normText(entry.title) + '\u0000' + normText(entry.artist);
        if (!signatures.has(signature)) signatures.set(signature, new Set());
        signatures.get(signature).add(key);
      }
      for (const entry of conversion.entries) {
        if (entry.type !== 'album' || !hasIdentity(entry)) continue;
        const signature = normText(entry.title) + '\u0000' + normText(entry.artist);
        if ((signatures.get(signature)?.size || 0) > 1) entry.skipLegacyCache = true;
      }
    }
    function groupEntries(indices) {
      const map = new Map(), invalid = [];
      for (const index of indices) {
        const entry = conversion.entries[index];
        if (entry.type !== 'album' || !hasIdentity(entry)) continue;
        const key = keyFor(entry);
        if (!key) { invalid.push(index); continue; }
        if (!map.has(key)) map.set(key, { key, entry, indices: [] });
        map.get(key).indices.push(index);
      }
      return { groups: [...map.values()], invalid };
    }
    // 待查数量按整份清单统计：重试失败项只是子集，不能把其他条目的未完成状态算成已完成。
    function pendingGroups() {
      const keys = new Set();
      conversion.entries.forEach((entry, index) => {
        if (entry.type !== 'album' || !hasIdentity(entry) || entry.migrationReason) return;
        if (state.migration.failures.some(item => item.index === index)) return;
        keys.add(keyFor(entry) || '#' + index);
      });
      return keys.size;
    }
    // 批读、单查和重试共用一套结果校验：没有可信歌名或艺人不算成功。
    function normalize(found, entry) {
      if (!found?.ok) throw Object.assign(new Error(found?.message || '未返回有效结果'),
        { batchPaused: found?.batchPaused, url: found?.url, retryAt: found?.retryAt });
      if (found.found === true && found.title?.trim() && found.artist?.trim()) {
        const notice = found.cacheWriteFailed ? '本机缓存写入失败，本次结果只在当前清单内有效，不能跨次复用。' : '';
        const evidence = [found.evidence, notice].filter(Boolean).join('；') || undefined;
        return { type: 'song', title: found.title, artist: found.artist, album: found.album || entry.title,
          provider: found.provider || '已核对缓存', metadataUrl: found.url, evidence };
      }
      if (found.found === false) return { migrationReason: found.reason || site + ' 未找到可用首曲' };
      throw new Error('首曲响应无效');
    }
    // 同一索引只累计一次处理进度；失败项重试成功后不再重复累加。
    function markDone(index) {
      if (!conversion.done) conversion.done = new Set();
      if (conversion.done.has(index)) return;
      conversion.done.add(index);
      state.migration.resolving++;
    }
    function applyFound(index, found) {
      const entry = conversion.entries[index];
      const resolved = normalize(found, entry);
      conversion.entries[index] = { ...entry, ...resolved };
      if (resolved.type === 'song') conversion.converted[index] = {
        position: entry.position, title: entry.title, artist: entry.artist, album: resolved.album,
        provider: resolved.provider, metadataUrl: resolved.metadataUrl, evidence: resolved.evidence,
        song: resolved.title, songArtist: resolved.artist };
      state.migration.failures = state.migration.failures.filter(item => item.index !== index);
      markDone(index);
    }
    async function runEntries(indices, { initial = false, resume = false } = {}) {
      const output = state.migration, { entries, converted } = conversion;
      const began = Date.now();
      // 只有整批重新读取（全新生成或继续未完成项）才解除暂停；重试失败项是子集，需保留其他条目的暂停与待查状态。
      if (initial || resume) output.blocked = null;
      const { groups, invalid } = groupEntries(indices);
      if (initial) { output.releaseTotal = groups.length; output.cachedTotal = 0; }
      // 地址非法的条目单列，不发请求；缺标题/艺人仍由原规则进「未包含」。
      for (const index of invalid) {
        const entry = entries[index];
        output.failures = output.failures.filter(item => item.index !== index);
        output.failures.push({ index, position: entry.position, title: entry.title, artist: entry.artist,
          message: '专辑地址无效，未发起请求；请检查原清单链接。' });
        markDone(index);
      }
      for (const index of indices) {
        const entry = entries[index];
        if (entry.type === 'album' && !hasIdentity(entry)) markDone(index);
      }
      // 先一次性读完全部缓存并回填命中项；命中项不进入网络锁，不占站点排队。
      let todo = groups;
      if (groups.length && typeof cachedAlbums === 'function') {
        output.message = '正在读取首曲缓存…'; update();
        let hits = [];
        try { hits = (await cachedAlbums(groups.map(group => ({ ...group.entry })))) || []; }
        catch (_) { hits = []; }
        if (!alive()) return;
        todo = [];
        for (const [i, group] of groups.entries()) {
          const hit = hits[i];
          if (hit) for (const index of group.indices) applyFound(index, hit);
          else todo.push(group);
        }
        if (initial) output.cachedTotal = groups.length - todo.length;
        update();
      }
      output.pendingTotal = pendingGroups();
      update();
      let cursor = 0, halted = false;
      async function worker() {
        while (alive() && !halted && cursor < todo.length) {
          const group = todo[cursor++];
          const entry = group.entry;
          let settled = false;
          output.message = '正在读取 ' + site + ' 专辑首曲（' + Math.min(output.resolving + 1, output.albumTotal) + '/' + output.albumTotal + '）：' + entry.title; update();
          try {
            if (!lookupAlbum) throw Error(site + ' 专辑首曲读取器未就绪，请重新加载扩展并刷新页面');
            const found = await lookupAlbum({ ...entry });
            if (!alive()) return;
            for (const index of group.indices) applyFound(index, found);
            settled = true;
          } catch (err) {
            if (!alive()) return;
            if (err.batchPaused) { halted = true; output.blocked ||= { url: err.url || entry.url, message: err.message }; continue; }
            for (const index of group.indices) {
              const row = entries[index];
              output.failures = output.failures.filter(item => item.index !== index);
              output.failures.push({ index, position: row.position, title: row.title, artist: row.artist,
                message: err.message || '首曲查询失败' });
              markDone(index);
            }
            settled = true;
          } finally {
            if (settled && alive()) { output.pendingTotal = pendingGroups(); update(); }
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(state.lookupConcurrency, todo.length) }, worker));
      if (!alive()) return;
      output.elapsed = Math.round((Date.now() - began) / 100) / 10;
      output.failures.sort((a, b) => a.index - b.index);
      output.converted = converted.filter(Boolean);
      if (output.blocked) throw Error(site + ' 读取暂停，后续专辑尚未读取；成功结果已保留。' + output.blocked.message);
      if (output.failures.length) throw new Error('已处理全部 ' + output.albumTotal + ' 张专辑，其中 ' + output.failures.length
        + ' 张首曲查询失败，已保留 ' + output.converted.length + ' 张成功结果。请查看失败明细并单独重试；清单完整前不会导出或提交。首个失败：'
        + output.failures[0].title + '：' + output.failures[0].message
        + '。确认某一项无法取得首曲（例如原专辑页本身没有曲目表）时，可排除该项后继续，排除项会写进「未包含」清单。');
      publish();
    }
    // 只有全部失败都已处理、且没有暂停或待查项时才发布清单；排除项按原规则进「未包含」。
    function pendingRows() {
      const output = state.migration;
      return conversion.entries.some((entry, index) => entry.type === 'album' && hasIdentity(entry)
        && !entry.migrationReason && !output.failures.some(item => item.index === index));
    }
    function publish() {
      const output = state.migration;
      output.converted = conversion.converted.filter(Boolean);
      if (output.failures.length || output.blocked || pendingRows()) return false;
      Object.assign(output, model.migration(conversion.entries), { ready: true, message: '' });
      output.name ||= state.name;
      return true;
    }
    function publishBlockedMessage() {
      return state.migration.blocked
        ? '整批仍在暂停或仍有待查专辑，不能生成残缺文本；请先继续读取未完成项。'
        : '仍有未处理的专辑，暂不能生成文本。';
    }
    // 用户显式排除一个无法取得首曲的条目；不静默丢弃，理由写进未包含清单。
    function excludeFailure(index) {
      const output = state.migration;
      if (busyNow() || !conversion) return;
      const item = output.failures.find(entry => entry.index === index);
      if (!item) return;
      conversion.entries[index] = { ...conversion.entries[index],
        migrationReason: '首曲查询失败，已按你的选择排除：' + item.message };
      output.failures = output.failures.filter(entry => entry.index !== index);
      output.failures.sort((a, b) => a.index - b.index);
      const ready = publish();
      output.error = output.failures.length ? '仍有 ' + output.failures.length + ' 项首曲失败，可排除或重试'
        : ready ? '' : publishBlockedMessage();
      update();
    }
    // 一次性跳过全部失败项：想先拿一份清单去迁移时，不必逐项点排除。
    function excludeAllFailures() {
      const output = state.migration;
      if (busyNow() || !conversion || !output.failures.length) return;
      for (const item of output.failures) {
        conversion.entries[item.index] = { ...conversion.entries[item.index],
          migrationReason: '首曲查询失败，已按你的选择排除：' + item.message };
      }
      output.failures = [];
      output.error = publish() ? '' : publishBlockedMessage();
      update();
    }
    async function retryFailed() {
      const output = state.migration;
      if (busyNow() || !conversion) return;
      const failed = new Set(output.failures.map(item => item.index));
      const indices = conversion.entries.map((e, i) => e.type === 'album' && !e.migrationReason && hasIdentity(e) ? i : -1)
        .filter(i => i >= 0 && failed.has(i));
      if (!indices.length) return;
      Object.assign(output, { reading: true, ready: false, text: '', count: 0, error: '', message: '', accepted: false }); update();
      try { await runEntries(indices); }
      catch (err) { output.message = ''; output.error = err.message || '首曲查询失败'; }
      finally { output.reading = false; update(); }
    }
    // 暂停后继续：只重试未尝试项，已失败项保留给明确的「重试失败」动作。
    async function continueRun() {
      const output = state.migration;
      if (busyNow() || !conversion) return;
      const failed = new Set(output.failures.map(item => item.index));
      const indices = conversion.entries.map((e, i) => e.type === 'album' && !e.migrationReason && hasIdentity(e) ? i : -1)
        .filter(i => i >= 0 && !failed.has(i));
      if (!indices.length) return;
      Object.assign(output, { reading: true, ready: false, text: '', count: 0, error: '', message: '', accepted: false }); update();
      try { await runEntries(indices, { resume: true }); }
      catch (err) { output.message = ''; output.error = err.message || '首曲查询失败'; }
      finally { output.reading = false; update(); }
    }
    async function generateMigration() {
      const output = state.migration;
      if (busyNow() || output.copying) return;
      conversion = null;
      Object.assign(output, { reading: true, ready: false, text: '', count: 0, pages: 0, total: 0, excluded: [], converted: [], failures: [], blocked:null, resolving: 0, albumTotal: 0, releaseTotal: 0, cachedTotal: 0, pendingTotal: 0, elapsed: 0, error: '', message: '', accepted: false }); update();
      try {
        // 独立读取，不触碰旧版匹配缓存、选择、冷却和已创建的任务。
        const result = await readList((entries, pages) => { output.pages = pages; output.total = entries.length; update(); });
        if (!alive()) return;
        const entries = result.entries.map(entry => ({ ...entry }));
        output.albumTotal = entries.filter(entry => entry.type === 'album').length; update();
        conversion = { entries, converted: [], done: new Set() };
        markConflicts();
        await runEntries(entries.map((entry, index) => entry.type === 'album' ? index : -1).filter(index => index >= 0), { initial: true });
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
    function setLookupConcurrency(value) {
      const n = Number(value);
      if (busyNow() || !concurrencyOptions.includes(n)) return;
      state.lookupConcurrency = n;
      update();
    }
    const migrationKey = async () => 'ne_migration_resume_v1:' + await scope() + ':' + (singlePage ? (login().profile?.userId || 'guest') + ':' : '') + state.source;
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
        const key = await migrationKey();
        let requestId;
        if (singlePage) {
          const claim = await reserve(site,key,name,storage,output.requestId,alive);
          requestId = claim.requestId;
          if (claim.existing) {
            output.requestId = requestId;
            output.job = null;
            throw Error('另一页已有该清单的迁移记录，请查询进度。');
          }
          if (!alive()) return;
        } else {
          requestId = crypto.randomUUID();
          await storage.set({ [key]: { requestId, name } });
        }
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
      const box = el('section', { class: 'list-import', 'aria-label': '导入 ' + listLabel });
      box.appendChild(el('div', { class: 'playlist-title', text: listLabel + ' → 网易云歌单' }));
      const output = state.migration;
      const migration = el('section', { class: 'list-migration', 'aria-label': '官方文字迁移' });
      migration.appendChild(el('div', { class: 'playlist-target', text: '官方文字迁移 · 推荐' }));
      migration.appendChild(el('p', { class: 'playlist-help', text: model.help?.(url) || (singlePage ? '只读取当前页已加载的条目。专辑取 AOTY 第一首（含前奏），单曲保留原信息。按原顺序保留重复项，首曲缓存 30 天。' : '读取完整 list，单曲保留原信息；专辑沿用原方式，从 RYM 专辑页读取第一首（包括前奏），按原顺序生成「歌名 - 歌手」并保留重复项，首曲本机缓存 30 天。读取失败可重试或明确排除；站点验证或限流时暂停读取。核对后可复制、下载或确认迁移。') }));
      migration.appendChild(el('p', { class: 'playlist-help', text: '单张查询失败会继续处理其余条目，保留成功结果，结束后可只重试失败项。存在查询失败时不能导出或提交；完成后可复制、下载，或连接网易云账号批量迁移。' }));
      if (concurrencyOptions.length) {
        const select = el('select', { 'aria-label': '首曲并发', disabled: busy ? '' : undefined,
          onchange: event => setLookupConcurrency(event.target.value) });
        for (const n of concurrencyOptions) select.appendChild(el('option', { value: String(n),
          selected: n === state.lookupConcurrency ? '' : undefined, text: n + ' 路' }));
        migration.appendChild(el('label', { class: 'list-field' }, [el('span', { text: '首曲并发' }), select]));
      }
      migration.appendChild(el('button', { class: 'chip play playlist-confirm', disabled: busy || output.copying ? '' : undefined,
        text: output.reading ? '正在读取 list…' : output.ready ? '重新生成迁移文本' : '生成迁移文本', onclick: generateMigration }));
      if (output.reading || output.ready || output.error || output.releaseTotal) migration.appendChild(el('p', { class: 'playlist-help', role: 'status',
        text: '已读取 ' + output.pages + ' 页 · ' + output.total + ' 个条目' + (output.albumTotal ? ' · ' + output.albumTotal + ' 行专辑' : '')
          + (output.releaseTotal ? ' · ' + output.releaseTotal + ' 张不同发行 · ' + output.cachedTotal + ' 张已缓存 · ' + output.pendingTotal + ' 张待查' : '')
          + (output.albumTotal ? ' · 专辑已处理 ' + output.resolving + '/' + output.albumTotal : '')
          + (output.elapsed ? ' · 用时 ' + output.elapsed + ' 秒' : '') + (output.ready ? ' · 可导出歌曲 ' + output.count + ' 首' : '') }));
      if(output.blocked){
        migration.appendChild(el('p',{class:'status',text:'整批暂停，后续专辑尚未读取；不是这些专辑都没有首曲。'}));
        migration.appendChild(el('a',{href:output.blocked.url,target:'_blank',rel:'noopener noreferrer',text:'打开 ' + site + ' 原专辑页 ↗'}));
        migration.appendChild(el('button',{class:'chip',disabled:busy?'':undefined,text:'继续读取未完成项',onclick:continueRun}));
      }
      if (output.failures.length) {
        const failures = el('details', { class: 'migration-excluded', open: '' });
        failures.appendChild(el('summary', { text: '首曲查询失败 ' + output.failures.length + ' 项 · 成功结果已保留' }));
        for (const item of output.failures) {
          failures.appendChild(el('p', { class: 'playlist-help',
            text: item.position + '. ' + item.title + ' — ' + item.artist + '：' + item.message }));
          failures.appendChild(el('button', { class: 'chip', disabled: busy ? '' : undefined,
            text: '排除第 ' + item.position + ' 项', onclick: () => excludeFailure(item.index) }));
        }
        failures.appendChild(el('p', { class: 'playlist-help', text: '排除只影响本次清单：该项会写进「未包含」并需要你在提交前确认；不会把专辑名或别的歌曲当成首曲。' }));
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
          converted.appendChild(el('summary', { text: '已将 ' + output.converted.length + ' 张专辑转换为首曲 · 点击核对' }));
          for (const item of output.converted) {
            converted.appendChild(el('p', { class: 'playlist-help',
              text: item.position + '. ' + item.title + ' — ' + item.artist + ' → ' + item.song + ' — ' + item.songArtist + '（' + item.provider + ' 专辑：' + item.album + '）' }));
            if(item.provider==='Bandcamp' && globalThis.EaseBandcamp?.route(item.metadataUrl)?.type==='album') converted.appendChild(el('a',{href:item.metadataUrl,target:'_blank',rel:'noopener noreferrer',text:'Bandcamp 专辑 ↗'}));
            if(item.provider==='AOTY' && globalThis.EaseAOTY?.route(item.metadataUrl)?.type==='album') converted.appendChild(el('a',{href:item.metadataUrl,target:'_blank',rel:'noopener noreferrer',text:'AOTY 专辑 ↗'}));
            if(item.provider==='RYM'&&/^https:\/\/(?:[a-z0-9-]+\.)*(?:rateyourmusic|sonemic)\.com\/release\//i.test(item.metadataUrl||''))converted.appendChild(el('a',{href:item.metadataUrl,target:'_blank',rel:'noopener noreferrer',text:'RYM 专辑 ↗'}));
            if(item.evidence)converted.appendChild(el('p',{class:'playlist-help',text:item.evidence}));
          }
          migration.appendChild(converted);
        }
        if (output.excluded.length) {
          if(globalThis.NEAlbumSongsUI) migration.appendChild(NEAlbumSongsUI.createUnmatched(output.excluded.map(item=>({...item,url:conversion?.entries.find(e=>e.position===item.position)?.url})),{label:'查看未包含'}));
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
      generateMigration, retryFailed, continueRun, excludeFailure, excludeAllFailures, copyMigration, downloadMigration, submitMigration, queryMigration, attachMigration, setLookupConcurrency,
      destroy() { state.closed = true; } };
  }
  const api = { create, reserve };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEListImportUI = api;
})();
