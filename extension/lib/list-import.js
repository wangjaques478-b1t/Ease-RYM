'use strict';
(() => {
  function canonical(value) {
    const url = new URL(value);
    const match = url.pathname.match(/^\/list\/([^/]+)\/([^/]+)(?:\/(\d+))?\/?$/);
    if (!match || !/^https?:$/.test(url.protocol)) throw new Error('不是有效的 RYM list 地址');
    return url.origin + '/list/' + match[1] + '/' + match[2] + '/';
  }
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const norm = value => clean(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');
  function pageNumber(value) {
    const url = new URL(value);
    return Number(url.pathname.match(/\/(\d+)\/?$/)?.[1] || url.searchParams.get('page') || 1);
  }
  function safePage(value, base) {
    const url = new URL(value, base);
    if (canonical(url.href) !== canonical(base)) throw new Error('分页指向其他列表，已停止');
    const page = pageNumber(url.href);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new Error('无效的 list 页码');
    const result = new URL(canonical(base));
    if (page > 1) result.searchParams.set('page', String(page));
    // RYM 同时存在路径页码和 query 页码，保留页面实际提供的形式。
    if (/\/\d+\/?$/.test(url.pathname)) { result.pathname = url.pathname; result.search = ''; }
    return result.href;
  }
  function parse(doc, value) {
    const base = canonical(value);
    if (/just a moment|attention required|verify you are human/i.test(doc.title || '')
      || doc.querySelector('#challenge-form, #cf-challenge-running')) throw new Error('RYM 要求站点验证，请在浏览器完成后重新读取列表');
    const title = clean(doc.querySelector('h1')?.textContent || doc.title?.replace(/\s*[-|]\s*Rate Your Music.*$/i, '')) || 'RYM list';
    const root = doc.querySelector('#list_items, #user_list, .list_table, .list_items, .list_entries') || doc.querySelector('main') || doc;
    const rows = new Map();
    for (const link of root.querySelectorAll('a[href]')) {
      if (link.closest('.list_item_comment, .list_comment, .list_notes, .list_description')) continue;
      let url;
      try { url = new URL(link.getAttribute('href'), base); } catch (_) { continue; }
      if (url.origin !== new URL(base).origin || (!/^\/(release|song|artist)\//.test(url.pathname)
        && !link.matches('.list_album, .list_song, .list_film, .list_game, .list_book, .list_item_title, .list_item_name'))) continue;
      const row = link.closest('.list_item, .list_entry, tr, li');
      if (!row || row.closest('nav, header, footer, .list_comment, .list_comments')) continue;
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push({ link, url });
    }
    const entries = [];
    for (const [row, links] of rows) {
      const primary = links.find(item => item.link.matches('.list_album, .list_song, .list_film, .list_game, .list_book, .list_item_title, .list_item_name') && clean(item.link.textContent))
        || links.find(item => /^\/(release|song)\//.test(item.url.pathname) && clean(item.link.textContent))
        || links.find(item => clean(item.link.textContent));
      if (!primary) continue;
      const title = clean(primary.link.textContent);
      const type = primary.url.pathname.startsWith('/song/') ? 'song'
        : primary.url.pathname.startsWith('/release/') ? 'album' : 'unsupported';
      const artistNames = [...new Set(links.filter(item => item.url.pathname.startsWith('/artist/'))
        .map(item => clean(item.link.textContent).replace(/\s*\/\s*$/, '')).filter(Boolean))];
      const plainArtist = type === 'album' ? Array.from(row.querySelectorAll('h2, h3, h4'))
        .find(node => !node.contains(primary.link) && clean(node.textContent))?.textContent : '';
      const artist = artistNames.join(' / ') || clean(row.querySelector('.list_artist')?.textContent || plainArtist);
      entries.push({ type, title, artist, artistNames, url: primary.url.origin + primary.url.pathname,
        position: entries.length + 1 });
    }
    let next = null;
    for (const link of doc.querySelectorAll('a[href]')) {
      try {
        const href = safePage(link.getAttribute('href'), value);
        if (pageNumber(href) <= pageNumber(value)) continue;
        if (!next || pageNumber(href) < pageNumber(next)) next = href;
      } catch (_) { /* 不跟随其他列表或站外链接。 */ }
    }
    return { title, source: base, entries, next };
  }
  function exact(entry, candidate) {
    const names = item => item.artistNames?.length ? item.artistNames : clean(item.artist).split(/\s+\/\s+/).filter(Boolean);
    const variants = name => [norm(name), norm(name.replace(/\[[^\]]*\]/g, '')),
      ...Array.from(name.matchAll(/\[([^\]]+)\]/g), match => norm(match[1]))].filter(Boolean);
    const left = names(entry), right = names(candidate);
    if (!norm(entry.title) || norm(entry.title) !== norm(candidate.name) || !left.length || !right.length) return false;
    const aliases = right.length === 1 ? (candidate.artistAliases || []).map(norm) : [];
    if (left.length !== right.length) return false;
    const used = new Set();
    return left.every(name => {
      const index = right.findIndex((other, i) => !used.has(i) && variants(name).some(value => aliases.includes(value) || variants(other).includes(value)));
      if (index < 0) return false;
      used.add(index); return true;
    });
  }
  function choose(entry, candidates) {
    // 用户指定：专辑、单曲均直接采用搜索结果第一条，保留手动更换入口。
    return candidates.length ? String(candidates[0].id) : '';
  }
  function flatten(groups) {
    const seen = new Set(), ids = [];
    let duplicates = 0;
    for (const group of groups) for (const id of group) {
      if (!/^[1-9]\d*$/.test(String(id))) throw new Error('曲目 ID 无效');
      if (seen.has(String(id))) duplicates++;
      else { seen.add(String(id)); ids.push(String(id)); }
    }
    return { ids, duplicates };
  }
  function migration(entries) {
    const lines = [], excluded = [];
    for (const entry of entries) {
      const title = clean(entry.title), artist = clean(entry.artist);
      const reason = entry.migrationReason || (entry.type === 'album' ? (!title || !artist ? '专辑缺少标题或艺人' : '专辑条目，需另行展开曲目')
        : entry.type !== 'song' ? '不是单曲条目'
        : !title || !artist ? '缺少歌名或歌手' : '');
      if (reason) excluded.push({ position: entry.position, title, artist, reason });
      else lines.push(title + ' - ' + artist);
    }
    // 保留原始顺序及重复行，由用户核对；不把编号、说明或专辑名混入歌曲文本。
    return { text: lines.join('\n'), count: lines.length, excluded };
  }
  const api = { canonical, safePage, pageNumber, parse, norm, exact, choose, flatten, migration,
    lookupConcurrency:16, lookupConcurrencyOptions:[1,4,8,16],
    help:() => '读取完整 RYM list，专辑取原曲目表首曲（含前奏），单曲保留原条目。并发可选 1、4、8、16，默认 16 路，无固定请求间隔，不进入错误冷却。失败保留明细，其余继续，按原顺序保留重复项。' };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.NEListImport = api;
})();
