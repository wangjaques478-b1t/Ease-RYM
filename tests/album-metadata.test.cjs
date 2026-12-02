'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Metadata = require('../extension/lib/album-metadata.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function harness(reply, data = {}, options = {}) {
  let time = 100000;
  const calls = [], waits = [];
  const store = { get: async key => ({ [key]: structuredClone(data[key]) }), set: async values => Object.assign(data, structuredClone(values)) };
  const make = () => Metadata.create({ ...options, store, now: () => time, sleep: async ms => { waits.push(ms); time += ms; },
    request: async url => { calls.push({ url, time }); const result = await reply(new URL(url)); return { ok: result.status === undefined || result.status === 200,
      status: result.status || 200, json: async () => result }; } });
  return { service: make(), make, calls, waits, data };
}
// iTunes 的两段响应：搜索拿到 collectionId，再看 lookup 的曲目列表（含合集头与乱序）。
const search = { results: [{ collectionId: 99, collectionName: 'Album', artistName: 'Artist' }] };
const tracks = { results: [{ wrapperType: 'collection' },
  { wrapperType: 'track', kind: 'song', collectionId: 99, discNumber: 2, trackNumber: 1, trackName: 'Disc two', artistName: 'Singer' },
  { wrapperType: 'track', kind: 'song', collectionId: 99, discNumber: 1, trackNumber: 2, trackName: 'Later', artistName: 'Singer' },
  { wrapperType: 'track', kind: 'song', collectionId: 99, discNumber: 1, trackNumber: 1, trackName: 'Intro', artistName: 'Guest' }] };
const itunes = url => url.pathname === '/search' ? search : tracks;
test('iTunes selects disc one track one, credits the track artist, and persists successful results across workers', async () => {
  const h = harness(itunes); const result = await h.service.resolve('Album', 'Artist');
  assert.equal(result.title, 'Intro'); assert.equal(result.artist, 'Guest'); assert.equal(result.provider, 'iTunes');
  assert.equal(h.calls.length, 2); assert.deepEqual(h.waits, [3100]);
  assert.equal((await h.make().resolve('Album', 'Artist')).cached, true); assert.equal(h.calls.length, 2);
  assert.equal(new URL(h.calls[0].url).searchParams.get('term'), 'Album Artist');
});
test('confirmed empty results are distinct from failed requests and are not cached', async () => {
  const h = harness(() => ({ results: [] }));
  assert.equal((await h.service.resolve('Missing', 'Artist')).found, false);
  await h.service.resolve('Missing', 'Artist'); assert.equal(h.calls.length, 2);
  const failed = harness(() => ({ status: 429 }));
  await assert.rejects(failed.service.resolve('Album', 'Artist'), /HTTP 429/);
});
test('malformed responses and missing first tracks never silently substitute a later song', async () => {
  const h = harness(url => url.pathname === '/search' ? { results: [{ collectionId: 99 }] }
    : { results: [{ wrapperType: 'track', kind: 'song', collectionId: 99, discNumber: 1, trackNumber: 2, trackName: 'Later' }] });
  await assert.rejects(h.service.resolve('Album', 'Artist'), /无法确认首曲/);
  const bad = harness(() => ({ unexpected: true }));
  await assert.rejects(bad.service.resolve('Album', 'Artist'), /响应无效/);
});
test('concurrent same-album lookups share requests and provider pacing persists across worker restarts', async () => {
  const h = harness(itunes);
  await Promise.all([h.service.resolve('Album', 'Artist'), h.service.resolve('Album', 'Artist')]);
  assert.equal(h.calls.length, 2);
  await h.make().resolve('Different', 'Artist');
  assert.equal(h.calls[2].time - h.calls[1].time, 3100);
});
test('invalid inputs fail before network calls', async () => {
  const h = harness(itunes);
  await assert.rejects(h.service.resolve('', 'Artist'), /不能为空/); assert.equal(h.calls.length, 0);
  await assert.rejects(h.service.resolve('Album', '  '), /不能为空/); assert.equal(h.calls.length, 0);
});
test('rate limited provider cools down across worker restarts', async () => {
  const h = harness(() => ({ status: 429 }));
  await assert.rejects(h.service.resolve('Album', 'Artist'), /429/);
  await assert.rejects(h.make().resolve('Other album', 'Artist'), /因限流或连接失败暂停/);
  assert.equal(h.calls.length, 1);
});
test('a provider timeout cools queued albums and persists while another provider can finish', async () => {
  const h = harness(() => { throw Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }); });
  await assert.rejects(h.service.resolve('One', 'Artist'), /iTunes 连接超时/);
  await assert.rejects(h.make().resolve('Two', 'Artist'), /暂停/);
  assert.equal(h.calls.length, 1);
});
test('a timeout while consuming the response body also cools that provider', async () => {
  const data = {}, calls = [];
  const service = Metadata.create({ now: () => 100000, store: { get: async key => ({ [key]: data[key] }), set: async value => Object.assign(data, value) },
    request: async url => { calls.push(url); return { ok: true, json: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); } }; } });
  await assert.rejects(service.resolve('One', 'Artist'), /iTunes 读取响应失败或超时/);
  await assert.rejects(service.resolve('Two', 'Artist'), /暂停/);
  assert.equal(calls.length, 1);
});
test('background metadata routing requires optional permissions and never enters either NetEase backend', async () => {
  for (const mode of ['pure', 'bridge']) {
    let allowed = false;
    const data = {}, calls = [], event = { addListener() {} };
    const ctx = vm.createContext({ URL, URLSearchParams, AbortSignal, console, importScripts() {},
      NEAlbumMetadata: Metadata,
      chrome: { permissions: { contains: async () => allowed }, webRequest: { onHeadersReceived: event },
        storage: { local: { get: async key => ({ [key]: key === 'mode' ? mode : data[key] }), set: async value => Object.assign(data, value) } },
        runtime: { onStartup: event, onInstalled: event, onMessage: event } },
      NEClient: { handle() { throw new Error('NetEase backend must not be called'); } },
      fetch: async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => ({ results: [] }) }; },
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/background.js'), 'utf8'), ctx);
    const route = '/metadata/album-first?title=Album&artist=Artist';
    assert.match((await ctx.callApi(route)).message, /启用外部曲库查询/); assert.equal(calls.length, 0);
    allowed = true;
    // 空结果：确认只发往 iTunes，且请求匿名、不碰 loopback 与网易云接口。
    assert.equal((await ctx.callApi(route)).found, false);
    assert.equal(calls.length, 1);
    for (const call of calls) {
      assert.equal(new URL(call.url).hostname, 'itunes.apple.com');
      assert.equal(call.options.credentials, 'omit'); assert.equal(call.options.referrerPolicy, 'no-referrer');
      assert.equal(call.options.headers.Cookie, undefined);
    }
  }
});
test('popup only requests optional site permissions on an explicit click, and handles denial', async () => {
  let clicks = 0;
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, { dataset: {}, addEventListener(type, callback) { this[type] = callback; } }); return nodes.get(id); };
  const context = vm.createContext({ document: { getElementById: get }, chrome: { permissions: {
    contains: async () => false, request: async ({ origins }) => { clicks++; assert.deepEqual(Array.from(origins), Metadata.origins); return false; },
  } } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/popup.js'), 'utf8').split('let pollTimer')[0], context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(clicks, 0); await get('metadata-enable').click();
  assert.equal(clicks, 1); assert.equal(get('metadata-enable').disabled, false);
  assert.match(get('metadata-hint').textContent, /未获得访问权限/);
});
test('connected Spotify takes priority without any fallback permission or requests', async () => {
  const h = harness(() => { throw new Error('Unexpected fallback'); }, {}, { canFallback: async () => false,
    spotifyLookup: async () => ({ title: 'Opening', artist: 'Singer', album: 'Album', provider: 'Spotify' }) });
  assert.equal((await h.service.resolve('Album', 'Singer')).provider, 'Spotify'); assert.equal(h.calls.length, 0);
});
test('one slow iTunes request cannot block another album that Spotify can answer', async () => {
  let release, enter;
  const started = new Promise(resolve => { enter = resolve; });
  const h = harness(url => {
    if (url.hostname === 'itunes.apple.com') { enter(); return new Promise(resolve => { release = () => resolve({ results: [] }); }); }
    return { results: [] };
  }, {}, { spotifyLookup: async title => title === 'Fast' ? { title: 'Opening', artist: 'Singer', album: 'Fast', provider: 'Spotify' } : null });
  const slow = h.service.resolve('Slow', 'Artist');
  const fast = h.service.resolve('Fast', 'Artist');
  await started;
  assert.equal((await fast).provider, 'Spotify');
  release(); assert.equal((await slow).found, false);
});
test('MusicBrainz is no longer consulted at all', async () => {
  assert.deepEqual(Metadata.origins, ['https://itunes.apple.com/*']);
  const h = harness(itunes);
  await h.service.resolve('Album', 'Artist');
  assert.equal(h.calls.filter(call => new URL(call.url).hostname === 'musicbrainz.org').length, 0);
});
