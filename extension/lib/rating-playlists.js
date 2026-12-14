'use strict';
// 两个平台共用的半星歌单流程。读取页面个人评分；所有写入由按钮明确触发。
(() => {
  const scores = Object.freeze(Array.from({length:10}, (_, i) => (i + 1) / 2));
  const validScore = value => scores.includes(Number(value));
  // 一次点「建立/补齐」会连续新建最多 10 个歌单；按账号限流留出间隔，被拒就停下保留已建成的。
  const CREATE_GAP = 1200;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  function playlistName(score) {
    if (!validScore(score)) throw Error('请选择 0.5–5.0 星的评分');
    return 'RYM · ' + Number(score).toFixed(1) + ' 星';
  }
  function readPersonalRating(doc = document) {
    // 当前发行页的个人控件。父节点还含隐藏的 Saving...，只能读取其 .rating_num。
    // 鼠标悬停时数字是预览；loading 时尚未保存，均不能作为已提交评分。
    const widget = doc.querySelector('[id^="my_catalog_rating_l_"]');
    if (widget) {
      if (widget.classList.contains('loading') || widget.classList.contains('inrate')) return null;
      const raw = widget.querySelector('.rating_num')?.textContent?.trim();
      return validScore(raw) ? Number(raw) : null;
    }
    // 旧布局兼容。顶部控件存在但未评分/清空时，不回退到可能尚未刷新的旧记录。
    const rating = doc.querySelector('#catalog_list .my_rating');
    if (!rating) return null;
    for (const raw of [rating.textContent, rating.getAttribute('title'), rating.getAttribute('alt'), rating.querySelector('img')?.getAttribute('alt')]) {
      const match = String(raw || '').trim().match(/^(?:Your rating:\s*)?(\d(?:\.\d{1,2})?)(?:\s*(?:(?:\/|out of)\s*5(?:\.0)?|stars?|星))?$/i);
      if (match && validScore(match[1])) return Number(match[1]);
    }
    return null;
  }
  function bindingRules(aoty) {
    const values = aoty ? EaseAOTY.bands : scores;
    const label = n => aoty ? EaseAOTY.label(n) : Number(n).toFixed(1) + ' 星';
    const nameFor = n => aoty ? 'AOTY · ' + label(n) : playlistName(n);
    function findTarget(playlists, score, bindings = {}) {
      if (Object.prototype.hasOwnProperty.call(bindings, String(score))) {
        const target = playlists.find(p => String(p.id) === bindings[String(score)]);
        if (!target) throw Error(label(score) + '绑定的歌单已不可用，请重新绑定已有歌单');
        return target;
      }
      const name = nameFor(score), matches = playlists.filter(p => p.name === name);
      if (matches.length > 1) throw Error('有多个「' + name + '」，请绑定其中一个歌单，或重命名多余歌单后刷新');
      return matches[0] || null;
    }
    function bindingKey(platform, userId) { return (aoty ? 'ease_aoty_rating_playlists_v1:' : 'ease_rating_playlists_v1:') + platform + ':' + userId; }
    function cleanBindings(raw) {
      const bindings = {};
      for (const score of values) {
        const value = raw?.[String(score)];
        if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) bindings[String(score)] = value;
      }
      return bindings;
    }
    function bindPlaylist(playlists, bindings, score, id) {
      if (aoty ? !values.includes(score) : !validScore(score)) throw Error('请先选择你的评分');
      const next = cleanBindings(bindings), key = String(Number(score));
      if (id) {
        if (!playlists.some(p => String(p.id) === String(id))) throw Error('只能绑定当前账号拥有的歌单，请刷新');
        next[key] = String(id);
      } else delete next[key];
      const target = findTarget(playlists, score, next);
      if (target) for (const other of values) {
        if (other === Number(score)) continue;
        let occupied; try { occupied = findTarget(playlists, other, next); } catch (_) { continue; }
        if (occupied && String(occupied.id) === String(target.id)) throw Error('这个歌单已用于 ' + label(other) + (aoty ? '，请为不同分段选择不同歌单' : '，请为不同星级选择不同歌单'));
      }
      return next;
    }
    return {values, label, nameFor, findTarget, bindingKey, cleanBindings, bindPlaylist};
  }
  const {findTarget, bindingKey, cleanBindings, bindPlaylist} = bindingRules(false);
  // 不按可播放状态过滤，前奏和无版权曲目也不能被悄悄换成第二首。
  function firstTrack(album) {
    const song = album?.songs?.[0];
    if (!song?.name || (!song.id && !song.mid)) throw Error('这张专辑没有可确认的首曲，请更换专辑结果后重试');
    return song;
  }
  async function listAll(call, platform, expected) {
    if (platform === 'qq') {
      const r = await call('/playlists');
      if (!r?.ok) throw Error(r?.message || 'QQ 歌单读取失败');
      if (!r.profile?.userId || !Array.isArray(r.playlists)) throw Error('QQ 未返回账号或歌单');
      if (expected && String(r.profile.userId) !== expected) throw Error('账号已变化，请返回后重新打开评分歌单');
      return {userId:String(r.profile.userId), playlists:r.playlists};
    }
    let offset = 0, userId = expected || '', playlists = [], seen = new Set();
    for (let page = 0; page < 200; page++) {
      const r = await call('/playlists?offset=' + offset + (userId ? '&userId=' + encodeURIComponent(userId) : ''));
      if (!r?.ok) throw Error(r?.message || '网易云歌单读取失败');
      if (!r.userId || !Array.isArray(r.playlists)) throw Error('网易云未返回账号或歌单');
      if (userId && String(r.userId) !== userId) throw Error('账号已变化，请返回后重新打开评分歌单');
      userId = String(r.userId);
      for (const p of r.playlists) if (!seen.has(String(p.id))) { seen.add(String(p.id)); playlists.push(p); }
      if (!r.more) return {userId, playlists};
      if (!Number.isSafeInteger(r.nextOffset) || r.nextOffset <= offset) throw Error('歌单分页未前进，请刷新重试');
      offset = r.nextOffset;
    }
    throw Error('歌单数量超过读取上限，请在音乐平台整理后重试');
  }
  function createView({platform, album, call, back, active, withWrite, site}) {
    const aoty = site === 'aoty';
    const {values:scores, label:scoreLabel, nameFor:playlistName, findTarget, bindingKey, cleanBindings, bindPlaylist} = bindingRules(aoty);
    let selectedScore = null;
    const box = document.createElement('section'); box.className = 'playlist-picker rating-playlists';
    box.setAttribute('aria-label', '评分歌单');
    const state = {score:aoty ? null : readPersonalRating(), song:null, playlists:[], userId:'', loading:false,
      busy:false, loaded:false, error:'', result:'', uncertain:false, visibility:false,
      bindings:{}, bindingChoice:null, bindingOpen:false, bindingBusy:false, bindingMessage:'', creationRejected:false, progress:''};
    const current = () => active() && box.isConnected;
    const node = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
    function button(text, action, disabled = false, cls = 'chip') {
      const b = node('button', text, cls); b.type = 'button'; b.disabled = disabled;
      b.addEventListener('click', action); return b;
    }
    // 评分控件：五颗星。默认白星黑边，鼠标移到第几颗、哪半边就填黑到那里；
    // 点下即为所选分值，方向键按 0.5 星步进。语义为 radiogroup，每个半星是一个 radio。
    function scoreField() {
      const locked = state.busy || state.bindingBusy;
      const field = node('div', '', 'rating-field');
      if (aoty) {
        const select = node('select');
        select.setAttribute('aria-label','AOTY 个人评分');
        select.add(new Option('选择分数',''));
        for (let n = 100; n >= 0; n--) select.add(new Option(n + ' / 100', String(n)));
        select.disabled = locked;
        select.value = selectedScore ?? '';
        select.addEventListener('change', () => {
          selectedScore = EaseAOTY.score(select.value);
          state.score = EaseAOTY.band(selectedScore);
          state.result = ''; state.bindingChoice = null; state.bindingMessage = ''; render();
        });
        field.append(node('span','AOTY 个人评分'), select);
        return field;
      }
      const stars = node('div', '', 'rating-stars');
      stars.setAttribute('role', 'radiogroup'); stars.setAttribute('aria-label', '你的评分');
      const halves = [], fills = [], readout = node('span', '', 'rating-value');
      for (let star = 1; star <= 5; star++) {
        const cell = node('span', '', 'rating-star');
        cell.appendChild(node('span', '★', 'rating-glyph base'));
        for (const side of ['l', 'r']) {
          const fill = node('span', '★', 'rating-glyph fill ' + side);
          fill.style.setProperty('--i', String((star - 1) * 2 + (side === 'l' ? 0 : 1)));
          cell.appendChild(fill); fills.push(fill);
        }
        cell.appendChild(node('span', '★', 'rating-glyph edge'));
        for (const side of ['l', 'r']) {
          const value = star - (side === 'l' ? 0.5 : 0);
          const half = node('button', '', 'rating-half ' + side);
          half.type = 'button'; half.dataset.score = String(value); half.disabled = locked;
          half.setAttribute('role', 'radio');
          half.setAttribute('aria-label', value.toFixed(1) + ' 星');
          half.setAttribute('aria-checked', String(state.score === value));
          half.addEventListener('pointerenter', () => paint(value));
          half.addEventListener('click', () => choose(value));
          halves.push(half); cell.appendChild(half);
        }
        stars.appendChild(cell);
      }
      stars.addEventListener('pointerleave', () => paint(state.score));
      stars.addEventListener('focusout', event => { if (!stars.contains(event.relatedTarget)) paint(state.score); });
      stars.addEventListener('keydown', event => {
        const step = {'ArrowRight':.5,'ArrowUp':.5,'ArrowLeft':-.5,'ArrowDown':-.5}[event.key];
        if (!step || locked) return;
        event.preventDefault();
        const base = state.score === null ? (step > 0 ? 0 : 5) : state.score;
        choose(Math.min(5, Math.max(.5, base + step)));
      });
      function choose(value) {
        state.score = value; state.result = ''; state.bindingChoice = null; state.bindingMessage = ''; render();
        const next = box.querySelector('.rating-half[data-score="' + value + '"]'); if (next) next.focus();
      }
      function paint(value) {
        const filled = value === null ? 0 : Math.round(value * 2);
        halves.forEach((half, i) => half.classList.toggle('on', i < filled));
        fills.forEach((fill, i) => fill.classList.toggle('on', i < filled));
        readout.textContent = value === null ? '未选择' : value.toFixed(1) + ' 星';
        halves.forEach((half, i) => { half.tabIndex = i === Math.max(0, filled - 1) ? 0 : -1; });
      }
      paint(state.score);
      field.append(node('span', '你的评分', 'rating-field-label'), stars, readout);
      return field;
    }
    function render() {
      box.textContent = ''; box.setAttribute('aria-busy', String(state.loading || state.busy));
      const top = node('div', '', 'playlist-top');
      top.append(button('← 返回', back, state.busy), node('span', '评分歌单 · 仅首曲', 'playlist-title grow'),
        button('刷新', load, state.busy || state.loading)); box.appendChild(top);
      box.append(node('div', '专辑：' + album.name + (album.artist ? ' — ' + album.artist : ''), 'playlist-target'),
        node('div', '首曲：' + (state.song ? state.song.name + (state.song.artist ? ' — ' + state.song.artist : '') : '读取中…'), 'playlist-target'));
      box.appendChild(scoreField());
      if (aoty) box.appendChild(node('div','选择的分数仅用于将首曲加入对应分段的歌单。','playlist-help'));
      else {
        box.appendChild(node('div', '可先在 RYM 评星，再点「读取我的 RYM 评分」；也可直接选择星级。此处选星仅用于歌单分类。', 'playlist-help'));
        box.appendChild(button('读取我的 RYM 评分', () => {
          state.score = readPersonalRating(); state.result = ''; state.bindingChoice = null; state.bindingMessage = '';
          state.error = state.score === null ? '尚未读到个人评分，请保存 RYM 评分后重试，或手动选择星级。' : ''; render();
        }, state.busy || state.bindingBusy));
      }
      const ready = state.loaded && !state.loading && !state.busy && !state.bindingBusy;
      const count = scores.filter(score => { try { return Boolean(findTarget(state.playlists, score, state.bindings)); } catch (_) { return false; } }).length;
      box.appendChild(node('div', '评分歌单：' + count + ' / ' + scores.length + (aoty ? ' · AOTY 分段。同名歌单直接复用。' : ' · RYM · 0.5 星 至 RYM · 5.0 星；同名歌单直接复用。')
        + (platform === 'qq' ? '' : '新建为私密歌单。'), 'playlist-help'));
      if (platform === 'qq') {
        const label = node('label', '', 'playlist-help'), check = node('input'); check.type = 'checkbox'; check.checked = state.visibility; check.disabled = state.busy;
        check.addEventListener('change', () => { state.visibility = check.checked; render(); });
        label.append(check, document.createTextNode('我确认新建歌单使用 QQ 默认可见性')); box.appendChild(label);
      }
      box.appendChild(button(count === scores.length ? scores.length + ' 个评分歌单已就绪' : '建立 / 补齐 ' + scores.length + ' 个评分歌单', initialize,
        !ready || count === scores.length || state.uncertain || platform === 'qq' && !state.visibility));
      let target = null, targetError = '';
      if (state.score !== null) { try { target = findTarget(state.playlists, state.score, state.bindings); } catch (err) { targetError = err.message; } }
      box.appendChild(renderBindings(ready));
      box.appendChild(node('div', state.score === null ? '请选择你的评分。' : '目标：' + (target ? target.name : playlistName(state.score) + '（请先补齐或绑定已有歌单）'), 'playlist-target'));
      box.appendChild(button(state.busy ? '处理中…' : '将首曲加入评分歌单', add,
        !ready || !target || !state.song || state.score === null || state.uncertain || Boolean(state.result), 'chip play playlist-confirm'));
      if (state.loading) box.appendChild(node('div', '正在读取专辑和歌单…', 'status'));
      if (state.progress) { const progress = node('div', state.progress, 'playlist-help'); progress.setAttribute('role', 'status'); box.appendChild(progress); }
      if (state.error || targetError) { const error = node('div', state.error || targetError, 'status error'); error.setAttribute('role', 'status'); box.appendChild(error); }
      if (state.result) { const result = node('div', state.result, 'playlist-result'); result.setAttribute('role', 'status'); box.appendChild(result); }
      if (state.uncertain) box.appendChild(node('div', '本次结果未确认，请先到音乐平台核对，再刷新歌单。', 'playlist-help'));
      if (state.creationRejected) box.appendChild(node('div', '网页版也无法新建时，可展开「绑定已有歌单」继续使用。也可在' + (platform === 'qq' ? 'QQ 音乐' : '网易云') + '客户端建好评分歌单后刷新；当前创建被拒的具体原因尚未确认。', 'playlist-help'));
      box.appendChild(node('div', '每次只加入所选专辑的第一首（包括前奏），已有歌曲跳过。改分后再次导入会加入新档歌单，原歌单保留。', 'playlist-help'));
    }
    function renderBindings(ready) {
      const details = node('details', '', 'rating-bindings'); details.open = state.bindingOpen;
      const summary = node('summary', '绑定已有歌单');
      summary.addEventListener('click', event => { event.preventDefault(); state.bindingOpen = !details.open; details.open = state.bindingOpen; });
      details.appendChild(summary);
      details.appendChild(node('div', '为当前评分选择一个已有歌单。绑定只保存在本机；歌单名称、内容和可见性保持原样，导入首曲需要另点确认。不同评分使用不同歌单。', 'playlist-help'));
      const select = node('select'); select.setAttribute('aria-label', aoty ? '绑定当前分段的歌单' : '绑定当前星级的歌单');
      select.appendChild(new Option('自动匹配同名评分歌单', ''));
      for (const p of state.playlists) select.appendChild(new Option(p.name + (p.private ? '（私密）' : ''), String(p.id)));
      const choice = state.bindingChoice ?? (state.bindings[String(state.score)] || '');
      if (choice && !state.playlists.some(p => String(p.id) === choice)) select.appendChild(new Option('原绑定歌单已不可用，请重新选择', choice));
      select.value = choice; select.disabled = !ready || state.score === null;
      select.addEventListener('change', () => { state.bindingChoice = select.value; state.bindingMessage = ''; });
      details.append(select, button(state.bindingBusy ? '保存中…' : aoty ? '保存当前分段绑定' : '保存当前星级绑定', saveBinding, !ready || state.score === null));
      if (state.bindingMessage) { const m = node('div', state.bindingMessage, 'playlist-result'); m.setAttribute('role', 'status'); details.appendChild(m); }
      return details;
    }
    async function saveBinding() {
      if (!current() || !state.loaded || state.loading || state.busy || state.bindingBusy || state.score === null) return;
      const score = state.score, id = state.bindingChoice ?? (state.bindings[String(score)] || ''), key = bindingKey(platform, state.userId);
      state.bindingBusy = true; state.error = ''; state.bindingMessage = ''; render();
      try {
        const stored = await chrome.storage.local.get(key);
        const next = bindPlaylist(state.playlists, cleanBindings(stored[key]), score, id);
        await chrome.storage.local.set({[key]:next});
        state.bindings = next; state.result = ''; state.bindingMessage = scoreLabel(score) + '绑定已保存。';
      } catch (err) { state.error = err.message || '绑定保存失败，请重试'; }
      finally { state.bindingBusy = false; if (current()) render(); }
    }
    async function load() {
      if (state.loading || state.busy || state.bindingBusy) return;
      state.loading = true; state.loaded = false; state.error = ''; state.result = ''; state.progress = ''; render();
      try {
        const detail = await call('/album/detail?' + (platform === 'qq' ? 'mid=' + encodeURIComponent(album.mid) : 'id=' + encodeURIComponent(album.id)));
        if (!detail?.ok) throw Error(detail?.message || '专辑曲目读取失败');
        state.song = firstTrack(detail.album);
        const lists = await listAll(call, platform, state.userId); Object.assign(state, lists);
        const key = bindingKey(platform, state.userId), stored = await chrome.storage.local.get(key);
        state.bindings = cleanBindings(stored[key]); state.bindingChoice = null;
        state.loaded = true; state.uncertain = false;
      } catch (err) { state.error = err.message; }
      finally { state.loading = false; if (current()) render(); }
    }
    async function write(action) {
      if (!current() || !state.loaded || state.loading || state.busy || state.bindingBusy || state.uncertain) return;
      state.busy = true; state.error = ''; state.result = ''; state.progress = ''; render();
      try { await withWrite(action); }
      catch (err) { state.error = err.message; }
      finally { state.busy = false; if (current()) render(); }
    }
    function checkedWrite(r) {
      if (!r?.ok) { state.uncertain = Boolean(r?.uncertain || r?.offline || !r); throw Error(r?.message || '操作结果未确认，请在音乐平台核对'); }
      return r;
    }
    async function requestWrite(path, body) {
      let r;
      try { r = await call(path, {method:'POST', body}); }
      catch (_) { state.uncertain = true; throw Error('操作结果未确认，请到音乐平台核对后刷新'); }
      if (path === '/playlist/create' && !r?.ok && (r?.code === 403 || /code 403\b/.test(r?.message || ''))) {
        state.creationRejected = true; state.bindingOpen = true;
      }
      return checkedWrite(r);
    }
    async function initialize() {
      if (platform === 'qq' && !state.visibility) return;
      await write(async () => {
        Object.assign(state, await listAll(call, platform, state.userId));
        const missing = scores.filter(score => !findTarget(state.playlists, score, state.bindings));
        let made = 0;
        for (const score of missing) {
          if (made) await pause(CREATE_GAP + Math.round(Math.random() * 600));
          if (!current()) return;
          const name = playlistName(score);
          state.progress = '正在新建 ' + (made + 1) + ' / ' + missing.length + ' 个：' + name + '…';
          render();
          let r;
          try {
            r = await requestWrite('/playlist/create', {name, userId:state.userId,
              confirmVisibility:platform === 'qq' ? state.visibility : undefined, requestId:crypto.randomUUID()});
          } catch (err) {
            const code = (err.message || '').match(/code (\d{3})\b/)?.[1];
            if (made && (code === '405' || code === '403')) {
              throw Error('已新建 ' + made + ' 个，还剩 ' + (missing.length - made) + ' 个。网易云拒绝了后续请求（code ' + code + '），请过几分钟再点一次，已建成的会跳过。');
            }
            throw err;
          }
          if (!r.playlist || r.playlist.name !== name) { state.uncertain = true; throw Error('新歌单名称未核对，请到音乐平台查看后刷新'); }
          state.playlists.push(r.playlist); made++;
          state.progress = '已新建 ' + made + ' / ' + missing.length + ' 个评分歌单…'; if (current()) render();
        }
        state.progress = '已新建 ' + made + ' 个评分歌单，' + scores.length + ' 个已就绪。';
      });
    }
    async function add() {
      if (!state.song || state.score === null || state.result) return;
      await write(async () => {
        const target = findTarget(state.playlists, state.score, state.bindings); if (!target) throw Error('请先建立或绑定评分歌单');
        const body = platform === 'qq' ? {kind:'song', mid:state.song.mid, dirId:target.dirId, playlistId:target.id,
          userId:state.userId, requestId:crypto.randomUUID()} : {type:'song', id:state.song.id, playlistId:target.id, userId:state.userId};
        const r = await requestWrite('/playlist/add', body);
        state.result = r.added === 0 ? '「' + target.name + '」已有这首歌，已跳过。' : '已将「' + state.song.name + '」加入「' + target.name + '」。';
      });
    }
    render();
    return {element:box, load, state};
  }
  const api = {scores, validScore, playlistName, readPersonalRating, firstTrack, findTarget, bindingKey, cleanBindings, bindPlaylist, listAll, createView};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NERatingPlaylists = Object.freeze(api);
})();
