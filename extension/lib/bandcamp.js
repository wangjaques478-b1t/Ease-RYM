'use strict';
// The album slug is only unique within one Bandcamp storefront.
(() => {
  const origins = ['https://*.bandcamp.com/*'];
  const clean = value => typeof value === 'string' ? value.replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim() : '';
  const text = node => clean(node?.textContent);
  function route(value, base) {
    let u;
    if (!value) return null;
    try { u = new URL(value, base); } catch { return null; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const path = u.pathname.replace(/\/$/,'');
    if (u.hostname === 'bandcamp.com' || u.hostname === 'www.bandcamp.com') {
      const fan = path.match(/^\/([\w-]+)(?:\/(collection|wishlist))?$/);
      if (!fan || /^(?:discover|settings|login|signup|search|help|about|artists|feed|cart|merch|download|redeem|terms|privacy|contact|tags?|explore|dashboard|music|subscriptions|purchase|community|api)$/i.test(fan[1])) return null;
      return {type:'list',kind:fan[2] || 'collection',user:fan[1],sourceUrl:u.origin+'/'+fan[1]+'/'+(fan[2] || 'collection')};
    }
    if (!/^[a-z0-9][a-z0-9-]*\.bandcamp\.com$/.test(u.hostname) ||
        /^(?:daily|blog|support|help|api|player|artists|get)\./.test(u.hostname)) return null;
    if (!path || path === '/music') return {type:'list',kind:'music',sourceUrl:u.origin+'/music'};
    const match = path.match(/^\/(album|track)\/[a-z0-9_-]+$/i);
    if (!match) return null;
    return {type:match[1].toLowerCase() === 'album' ? 'album' : 'song',sourceUrl:u.origin+path};
  }
  function readRecord(data, url) {
    const page = route(data?.['@id'] || data?.mainEntityOfPage);
    if (!page || page.sourceUrl !== url || page.type !== 'album' || data['@type'] !== 'MusicAlbum') return null;
    const album = clean(data.name), artist = clean(data.byArtist?.name);
    const list = data.track?.itemListElement;
    if (!album || !artist || !Array.isArray(list)) return null;
    const tracks = list.map(row => {
      const item = row?.item;
      const performer = clean(item?.byArtist?.name) || clean(item?.inAlbum?.byArtist?.name) || artist;
      let title = clean(item?.name);
      if (performer !== artist && title.startsWith(performer+' - ')) title = title.slice(performer.length+3);
      return {number:Number(row?.position),title,artist:performer};
    });
    return {album,artist,tracks,total:Number(data.track.numberOfItems) || tracks.length};
  }
  function first(record, url) {
    const track = record?.tracks?.[0];
    if (track?.number !== 1 || !track.title || !track.artist) throw Error('Bandcamp 未能确认第 1 首曲目');
    return {ok:true,found:true,provider:'Bandcamp',url,album:record.album,title:track.title,artist:track.artist};
  }
  function parseAlbum(html, url) {
    for (const script of html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
      let data;
      try { data = JSON.parse(script[1]); } catch { continue; }
      const record = readRecord(data,url);
      if (record) return first(record,url);
    }
    throw Error('无法核对 Bandcamp 专辑地址或曲目表');
  }
  const cacheKey = url => 'ne_bandcamp_first_track_v1:' + url;
  function cached(hit, url) {
    const r = hit?.result;
    return hit?.expires > Date.now() && r?.provider === 'Bandcamp' && r.url === url &&
      clean(r.title) && clean(r.artist) ? {...r,ok:true,found:true,cached:true} : null;
  }
  async function remember(result) {
    try { await chrome.storage.local.set({[cacheKey(result.url)]:{result,expires:Date.now()+30*86400000}}); }
    catch { result.cacheWriteFailed = true; }
    return result;
  }
  const api = {origins,route,clean,text,readRecord,first,parseAlbum,cacheKey,cached,remember};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.EaseBandcamp = api;
})();
