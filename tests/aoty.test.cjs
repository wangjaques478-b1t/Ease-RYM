'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const aoty = require('../extension/lib/aoty.js');
const migration = require('../extension/lib/migration-service.js');
const origin = 'https://www.albumoftheyear.org';

test('AOTY uses separate album, song and artist routes without treating other site sections as details', () => {
  assert.equal(aoty.route('/album/123-single.php?x=1',origin).entityId,'123');
  assert.equal(aoty.route('/song/123-single/',origin).type,'song');
  assert.equal(aoty.route('/artist/123-person/',origin).type,'artist');
  for (const path of ['/album/123-single/comments/', '/album/123-single/user-reviews/', '/artist/123-person/songs/',
    '/user/demo/album/123-single/', '/album/0-record.php', '/list/summary/2026/', '/album/123-bad%2fname.php']) {
    assert.equal(aoty.route(path,origin),null,path);
  }
});
test('AOTY percent boundaries include zero and exclude NR, blanks, decimals and out of range scores', () => {
  assert.deepEqual([0,59,60,69,70,79,80,89,90,99,100].map(aoty.band),[0,0,60,60,70,70,80,80,90,90,100]);
  for (const n of [null,undefined,'', ' ', 'NR', -1, 101, 4.5]) assert.equal(aoty.band(n),null);
});
const library = require('../extension/lib/aoty-library.js');
const album = id => ({ type: 'album', title: 'Album ' + id, artist: 'Artist', position: 1,
  url: origin + '/album/' + id + '-slug.php' });
function aotyFixture(seed = {}) {
  const data = structuredClone(seed);
  let reads = 0, writes = 0, locks = 0;
  const storage = { get: async keys => {
      reads++;
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.map(key => [key, structuredClone(data[key])]));
    }, set: async values => { writes++; Object.assign(data, structuredClone(values)); } };
  Object.defineProperty(globalThis, 'chrome', { value: { storage: { local: storage } }, configurable: true });
  Object.defineProperty(globalThis, 'location', { value: { href: origin + '/list/1-test/', origin }, configurable: true });
  Object.defineProperty(globalThis, 'fetch', { value: async () => { throw new Error('测试不应发包'); }, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { locks: { request: async (name, options, run) => {
      locks++;
      if (options?.signal?.aborted) throw new Error('aborted');
      return run();
    } } }, configurable: true });
  return { data, storage, reads: () => reads, writes: () => writes, locks: () => locks };
}
const hit = (title = 'Intro', extra = {}) => ({ result: { ok: true, found: true, title, artist: 'Artist',
  album: 'Album', provider: 'AOTY', ...extra }, expires: Date.now() + 86400000 });

test('AOTY release keys accept only same-origin album routes', () => {
  aotyFixture();
  assert.equal(library.keyOf(album(123)), '123');
  for (const url of [origin + '/song/123-x/', origin + '/list/1-test/', 'https://evil.test/album/123-x.php',
    'https://albumoftheyear.org/album/123-x.php']) assert.equal(library.keyOf({ url }), null, url);
});

test('AOTY batch cache reads once, keeps order, and rejects expired, empty or conflicting rows', async () => {
  const f = aotyFixture({
    'ne_aoty_first_track_v1:123': hit('Good'),
    'ne_aoty_first_track_v1:124': { ...hit('Expired'), expires: Date.now() - 1 },
    'ne_aoty_first_track_v1:125': hit(''),
    'ne_aoty_first_track_v1:126': hit('Other album', { url: origin + '/album/999-slug.php' }),
  });
  const saved = await library.cachedMany([album(123), album(124), album(125), album(126),
    { url: origin + '/song/9-x/' }, album(127)]);
  assert.equal(f.reads(), 1);
  assert.equal(f.locks(), 0);
  assert.equal(saved.length, 6);
  assert.equal(saved[0].title, 'Good'); assert.equal(saved[0].cached, true);
  for (const index of [1, 2, 3, 4, 5]) assert.equal(saved[index], null);
});

test('AOTY cache hits resolve outside the network lock', async () => {
  const f = aotyFixture({ 'ne_aoty_first_track_v1:123': hit('Cached') });
  const service = library.lookup(() => true);
  try {
    const result = await service.resolve(album(123));
    assert.equal(result.title, 'Cached'); assert.equal(result.cached, true);
    assert.equal(f.locks(), 0); assert.equal(f.writes(), 0);
  } finally { service.dispose(); }
});

test('AOTY backend accepts only list and rating sources, keeps page scope, strips tracking and deduplicates submissions', async () => {
  const jobs = new Map();
  let count=0;
  const service = migration.create({scope:'aoty',account:async()=>({userId:7}),
    store:{get:async key=>jobs.get(key),set:async (key,value)=>jobs.set(key,value)},
    call:async()=>{count++;return {status:200,json:{code:200,data:{taskId:21}}};}});
  const submit=(source,i=0)=>service.submit({source,userId:7,requestId:'test_aoty_migrate_'+i,name:'Test',text:'Song - Artist',confirmDefaultVisibility:true});
  for(const url of ['https://fake.albumoftheyear.org/list/1-test/','https://www.albumoftheyear.org.evil.test/list/1-test/',
    'https://user@www.albumoftheyear.org/list/1-test/', 'http://albumoftheyear.org/list/1-test/', origin+'/album/12-album.php', origin+'/user/test/']) {
    await assert.rejects(submit(url),/无效/);
  }
  assert.equal(count,0);
  for (const [i,path] of ['/user/sample/list/33/test/', '/list/123-albums/', '/ratings/6-highest-rated/2026/1',
    '/user/sample/ratings/lp/highest/2/?y=2026'].entries()) {
    const url=origin+path+(path.includes('?')?'&':'?')+'track=discard#detail';
    const [a,b] = await Promise.all([submit(url,i),submit(url,i)]);
    assert.equal(a.source,origin+path);
    assert.equal(a.taskId,b.taskId);
    assert.equal(count,i+1);
  }
});
