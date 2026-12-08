'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const ratings = require('../extension/lib/rating-playlists.js');
const {create} = require('../extension/lib/playlists.js');

test('rating buckets cover all ten half stars and reject unrated or average scores', () => {
  assert.deepEqual(ratings.scores, [.5,1,1.5,2,2.5,3,3.5,4,4.5,5]);
  assert.equal(new Set(ratings.scores.map(ratings.playlistName)).size, 10);
  for (const value of [0, null, undefined, '', -1, 5.5, 3.68, NaN]) assert.equal(ratings.validScore(value), false);
});

test('legacy personal scores are read only from the users catalog, never community averages or track ratings', () => {
  function doc(text, title, alt) {
    return {querySelector(selector) {
      if (selector === '[id^="my_catalog_rating_l_"]') return null;
      assert.equal(selector, '#catalog_list .my_rating');
      return text === null ? null : {textContent:text, getAttribute:() => title, querySelector:() => alt ? {getAttribute:() => alt} : null};
    }};
  }
  assert.equal(ratings.readPersonalRating(doc('4.5')), 4.5);
  assert.equal(ratings.readPersonalRating(doc('4.50 stars')), 4.5);
  assert.equal(ratings.readPersonalRating(doc('', '', '0.5 stars')), .5);
  assert.equal(ratings.readPersonalRating(doc('Your rating: 5 / 5')), 5);
  assert.equal(ratings.readPersonalRating(doc('3.68')), null);
  assert.equal(ratings.readPersonalRating(doc('0')), null);
  assert.equal(ratings.readPersonalRating(doc(null)), null);
});

test('release-page personal widget reads numeric child despite hidden Saving text and stale catalog rating', () => {
  let value = '3.5', mode = '';
  const queries = [], widget = {textContent:'Saving... 3.5', classList:{contains:c => c === mode},
    querySelector:s => { assert.equal(s, '.rating_num'); return {textContent:value}; }};
  const doc = {querySelector:s => { queries.push(s); assert.equal(s, '[id^="my_catalog_rating_l_"]'); return widget; }};
  assert.equal(ratings.readPersonalRating(doc), 3.5);
  for (const score of ratings.scores) { value = score.toFixed(1); assert.equal(ratings.readPersonalRating(doc), score); }
  value = '---'; assert.equal(ratings.readPersonalRating(doc), null);
  value = '3.5'; mode = 'loading'; assert.equal(ratings.readPersonalRating(doc), null);
  mode = 'inrate'; value = '5.0'; assert.equal(ratings.readPersonalRating(doc), null);
  mode = ''; value = '4.0'; assert.equal(ratings.readPersonalRating(doc), 4);
  assert.ok(queries.every(s => !s.includes('catalog_list')));
});

test('first-track import keeps the actual first song including intros and unavailable songs', () => {
  const first = {id:1, name:'Intro', unavailable:true};
  assert.equal(ratings.firstTrack({songs:[first, {id:2, name:'Single'}]}), first);
  assert.throws(() => ratings.firstTrack({songs:[]}), /首曲/);
  assert.throws(() => ratings.firstTrack({songs:[{}, {id:2, name:'Single'}]}), /首曲/);
});

test('rating playlists are reused by exact name and ambiguous duplicates stop import', () => {
  const p = {id:'9', name:'RYM · 4.0 星'};
  assert.equal(ratings.findTarget([p, {name:'4 stars'}], 4), p);
  assert.equal(ratings.findTarget([p], .5), null);
  assert.throws(() => ratings.findTarget([p, {...p, id:'10'}], 4), /多个/);
});

test('NetEase scans all playlist pages, binds ownership, deduplicates IDs and stops broken pagination', async () => {
  const calls = [];
  const result = await ratings.listAll(async path => {
    calls.push(path);
    return {ok:true, userId:'7', playlists:calls.length === 1 ? [{id:1, name:'Other'}] : [{id:1}, {id:2, name:'RYM · 4.0 星'}],
      more:calls.length === 1, nextOffset:50};
  }, 'netease');
  assert.equal(result.playlists.length, 2); assert.equal(result.userId, '7');
  assert.match(calls[1], /offset=50&userId=7/);
  await assert.rejects(ratings.listAll(async () => ({ok:true, userId:'8', playlists:[]}), 'netease', '7'), /账号/);
  await assert.rejects(ratings.listAll(async () => ({ok:true, userId:'7', playlists:[], more:true, nextOffset:0}), 'netease'), /分页/);
  await assert.rejects(ratings.listAll(async () => ({ok:false, message:'HTTP 500'}), 'netease'), /500/);
});

test('QQ rating playlist reads enforce expected account and propagate errors', async () => {
  const call = async () => ({ok:true, profile:{userId:'123'}, playlists:[{id:'99', dirId:7, name:'RYM · 5.0 星'}]});
  assert.equal((await ratings.listAll(call, 'qq', '123')).playlists[0].dirId, 7);
  await assert.rejects(ratings.listAll(call, 'qq', '456'), /账号/);
  await assert.rejects(ratings.listAll(async () => ({ok:false, message:'请连接 QQ'}), 'qq'), /连接/);
});

test('NetEase creates private playlists only for the current account and validates returned owner and name', async () => {
  const calls = [], name = 'RYM · 0.5 星';
  const api = create({account:async () => ({userId:7}), call:async (path, body) => {
    calls.push({path, body}); return {status:200, json:{code:200, playlist:{id:9, name, creator:{userId:7}}}};
  }});
  await assert.rejects(api.createPlaylist({name, userId:'8'}), /账号/);
  await assert.rejects(api.createPlaylist({name:'', userId:'7'}), /参数/);
  assert.equal(calls.length, 0);
  const r = await api.createPlaylist({name, userId:'7'});
  assert.equal(r.ok, true); assert.equal(r.playlist.private, true);
  assert.deepEqual(calls[0], {path:'/playlist/create', body:{name, privacy:10, type:'NORMAL'}});
});

test('NetEase uncertain creation is not retried or reported as successful', async () => {
  for (const response of [null, {networkError:true}, {status:500}, {status:200}, {status:200, json:{code:200}},
    {status:200, json:{code:200, playlist:{id:9, name:'Wrong', creator:{userId:7}}}}]) {
    let calls = 0;
    const api = create({account:async () => ({userId:7}), call:async () => { calls++; return response; }});
    const r = await api.createPlaylist({name:'RYM · 5.0 星', userId:'7'});
    assert.equal(r.ok, false); assert.equal(r.uncertain, true); assert.equal(calls, 1);
  }
});

test('a rejected creation preserves the upstream reason and never retries or changes visibility', async () => {
  let calls = 0;
  const api = create({account:async () => ({userId:7}), call:async () => {
    calls++; return {status:200, json:{code:403, message:'请求校验失败'}};
  }});
  await assert.rejects(api.createPlaylist({name:'RYM · 0.5 星', userId:'7'}), /code 403.*请求校验失败/);
  assert.equal(calls, 1);
});

test('existing-playlist bindings use owned IDs and survive renamed playlists', () => {
  const list = [{id:'10',name:'专辑精选'}, {id:'11',name:'RYM · 4.0 星'}];
  const bindings = ratings.bindPlaylist(list, {}, 4.5, '10');
  assert.equal(ratings.findTarget(list, 4.5, bindings).id, '10');
  assert.equal(ratings.findTarget([{...list[0],name:'改名后'}], 4.5, bindings).id, '10');
  assert.throws(() => ratings.bindPlaylist(list, {}, 4.5, '99'), /当前账号/);
  assert.throws(() => ratings.bindPlaylist(list, bindings, 3.5, '10'), /不同星级/);
  assert.throws(() => ratings.bindPlaylist(list, {}, 4.5, '11'), /不同星级/);
  assert.throws(() => ratings.findTarget([], 4.5, bindings), /不可用/);
  assert.equal(ratings.findTarget(list, 4.5, ratings.bindPlaylist(list, bindings, 4.5, '')), null);
});

test('binding storage is separated by platform and verified user, and only rating keys with numeric IDs are loaded', () => {
  assert.notEqual(ratings.bindingKey('netease','7'), ratings.bindingKey('qq','7'));
  assert.notEqual(ratings.bindingKey('netease','7'), ratings.bindingKey('netease','8'));
  assert.deepEqual(ratings.cleanBindings({'0.5':'12','4.5':'bad-id',4:13,6:'14'}), {'0.5':'12'});
});
