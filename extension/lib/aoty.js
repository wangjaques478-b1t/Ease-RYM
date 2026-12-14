'use strict';
// Strict routes shared by the page, service worker and Node migration service.
(() => {
  const origins = ['https://www.albumoftheyear.org', 'https://albumoftheyear.org'];
  function route(value, base) {
    let u;
    try { u = new URL(value, base); } catch { return null; }
    if (!origins.includes(u.origin) || u.protocol !== 'https:' || u.username || u.password
        || /%(?:2f|5c|00)/i.test(u.pathname)) return null;
    const p = u.pathname;
    const detail = p.match(/^\/(album)\/([1-9]\d*)-[^/]+\.php$/)
      || p.match(/^\/(artist|song)\/([1-9]\d*)-[^/]+\/?$/);
    if (detail) return { type: detail[1], entityId: detail[2], sourceUrl: u.origin + p };
    const user = p.match(/^\/user\/([\w.-]+)\/ratings\/(?:[\w-]+\/){0,3}$/);
    const kind = user ? 'ratings'
      : /^\/user\/[\w.-]+\/list\/[1-9]\d*\/[^/]+\/(?:\d+\/)?$/.test(p) ? 'userList'
      : /^\/list\/[1-9]\d*-[^/]+\/(?:\d+\/)?$/.test(p) ? 'media'
      : /^\/ratings\/[\w-]+\/(?:[\w-]+\/){0,4}\d*\/?$/.test(p) ? 'chart' : '';
    if (!kind) return null;
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (!/^(?:y|d|genreID|page|p|sort|type|s|t|filter|limit|view)$/i.test(key)
          || !/^[\w.-]{1,64}$/.test(u.searchParams.get(key))) u.searchParams.delete(key);
    }
    u.searchParams.sort();
    return { type: user ? 'rating-print' : 'list', kind, username: user?.[1], sourceUrl: u.href };
  }
  const text = node => node?.textContent?.replace(/\s+/g, ' ').trim() || '';
  const score = raw => /^(?:100|[1-9]?\d)$/.test(String(raw).trim()) ? Number(raw) : null;
  const bands = [0, 60, 70, 80, 90, 100];
  function band(value) {
    return score(value) === null ? null : bands.findLast(n => n <= value);
  }
  function label(n) {
    if (!bands.includes(n)) throw Error('无效的 AOTY 分段');
    return (n === 100 ? '100' : n + '–' + (bands[bands.indexOf(n) + 1] - 1)) + ' 分';
  }
  function albumData(doc, page) {
    for (const node of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(node.textContent);
        for (const d of [].concat(data?.['@graph'] || data)) {
          if (![].concat(d?.['@type']).includes('MusicAlbum')) continue;
          if (d.url && route(d.url, page.sourceUrl)?.entityId !== page.entityId) continue;
          return d;
        }
      } catch { /* Some pages include unrelated or incomplete JSON-LD. */ }
    }
    return {};
  }
  function context(doc, value) {
    const page = route(value);
    if (!page || /^(?:just a moment|attention required|access denied)/i.test(doc.title || '') || doc.querySelector('#challenge-form, #cf-challenge-running')) return null;
    const {type} = page;
    const heading = doc.querySelector(type === 'artist' ? 'h1.artistHeadline' :
      type === 'song' ? 'h1.songTitle' : type === 'album' ? '.albumHeader h1, h1.albumTitle' : '.listHeader h1, h1.headline') || doc.querySelector('h1');
    const title = text(heading);
    const base = { ...page, site: 'aoty', title };
    if (page.kind) return { ...base, title: title || 'AOTY' };
    if (type === 'artist') return title ? { ...base, name: title } : null;
    const data = type === 'album' ? albumData(doc, page) : {};
    const header = heading?.closest('.albumHeadline, .albumHeader') || doc.querySelector('.albumHeadline, .albumHeader');
    let artists = Array.from(header?.querySelectorAll('.artist a[href*="/artist/"], .artistName a[href*="/artist/"]') || [], text).filter(Boolean);
    if (!artists.length) artists = [].concat(data.byArtist || []).map(a => a?.name).filter(Boolean);
    if (!artists.length) {
      const name = text(header?.querySelector('.artist, .artistName') || doc.querySelector('h2.artist a[href*="/artist/"]'));
      if (name) artists = [name];
    }
    const name = title || (typeof data.name === 'string' ? data.name.trim() : '');
    if (!name || !artists.length) return null;
    const ctx = { ...base, title:name, artistNames:[...new Set(artists)] };
    ctx.artist = ctx.artistNames.join(' / ');
    if (type === 'album') {
      const date = Array.from(doc.querySelectorAll('.albumTopBox.info .detailRow'), text).find(s => /\/\s*release date/i.test(s));
      ctx.year = Number(String(date || data.datePublished || '').match(/\b(?:19|20)\d{2}\b/)?.[0]) || null;
      ctx.scores = {critic:score(text(doc.querySelector('.albumCriticScore'))),
        community:score(text(doc.querySelector('.albumUserScore')))};
    }
    return ctx;
  }
  function summary(ctx) {
    return [['媒体',ctx.scores?.critic],['用户',ctx.scores?.community]]
      .filter(([,n]) => Number.isInteger(n)).map(([name,n]) => name + ' ' + n + '/100').join(' · ');
  }
  function tracks(doc, ctx) {
    const rows = doc.querySelectorAll('.trackListTable tr');
    return Array.from(rows).filter(row => row.querySelector('td.trackNumber, td.trackTitle')).map(row => {
      const cell = row.querySelector('.trackTitle');
      const link = cell?.querySelector('a[href*="/song/"]');
      const item = route(link?.getAttribute('href'), ctx.sourceUrl);
      const guests = Array.from(cell?.querySelectorAll('a[href*="/artist/"]') || [], text).filter(Boolean);
      const artistNames = [...new Set([...ctx.artistNames, ...guests])];
      const title = text(link) || (!link && cell?.firstChild?.nodeType === 3 ? cell.firstChild.nodeValue.trim() : '');
      return { cell, number:text(row.querySelector('.trackNumber')), ctx:{site:'aoty', type:'song', title,
        artist:artistNames.join(' / '), artistNames, entityId:item?.entityId, sourceUrl:item?.sourceUrl || ctx.sourceUrl} };
    });
  }
  const api = { origins, route, context, summary, tracks, score, bands, band, label, text };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.EaseAOTY = Object.freeze(api);
})();
