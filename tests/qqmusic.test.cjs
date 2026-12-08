const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../extension/lib/qqmusic.js');
const browser = { permissions: { contains: async () => true } };
const response = data => ({ ok: true, json: async () => ({ code: 0, req_0: { code: 0, data } }) });
test('QQ requests are direct, anonymous, permission gated and duplicate searches coalesce', async () => {
  let calls = 0;
  const client = QQMusic.create({ browser, request: async (url, init) => {
    calls++; assert.equal(url, 'https://u.y.qq.com/cgi-bin/musicu.fcg');
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    const payload = JSON.parse(init.body); assert.equal(payload.comm.ct, 19);
    assert.equal(payload.req_0.method, 'DoSearchForQQMusicDesktop');
    assert.equal(payload.req_0.param.highlight, 0); // CGI expects numeric flags; boolean false causes code 2001.
    return response({ body: { album: { list: [{ albumID: 42, albumMID: '000rYMQ21IgaIR', albumName: 'OK Computer', singerName: 'Radiohead', publicTime: '1997-05-21' }] } } });
  } });
  const [a,b] = await Promise.all([client.search('album', 'Radiohead'), client.search('album', 'Radiohead')]);
  assert.equal(calls, 1); assert.equal(a[0].mid, '000rYMQ21IgaIR'); assert.deepEqual(a,b);
  const denied = QQMusic.create({ browser: { permissions: { contains: async () => false } }, request: () => { throw Error('must not request'); } });
  assert.match((await denied.handle('/search/song?q=x')).message, /权限/);
});
test('QQ filtered empty results, malformed responses and HTTP failure are errors', async () => {
  for (const value of [response({ meta: { is_filter: -2 }, body: { song: { list: [] } } }),
    response({ body: {} }), { ok: false, status: 429 }, { ok: true, json: async () => { throw Error('HTML'); } }]) {
    const c = QQMusic.create({ browser, request: async () => value });
    assert.equal((await c.handle('/search/song?q=Airbag')).ok, false);
  }
  const c = QQMusic.create({ browser, request: async () => response({ body: { song: { list: [] } } }) });
  assert.deepEqual(await c.search('song','unknown'), []);
});
test('QQ album loads all pages and restores disc/track order, rejecting incomplete albums', async () => {
  let time = 10000;
  const calls = [];
  const c = QQMusic.create({ browser, now: () => (time += 1000), request: async (url, init) => {
    const { method, param } = JSON.parse(init.body).req_0; calls.push({method, param});
    if (method === 'GetAlbumDetail') return response({basicInfo:{albumName:'Test'}});
    return response({totalNum:2, songList:[{songInfo:{id:2,mid:'track02',name:'B',index_album:2}}, {songInfo:{id:1,mid:'track01',name:'A',index_album:1}}]});
  } });
  const result = await c.album('album01'); assert.deepEqual(result.songs.map(s=>s.name),['A','B']);
  assert.equal(calls[1].param.num, 100);
  const invalid = QQMusic.create({ browser, now: () => (time += 1000), request: async (url, init) =>
    response(JSON.parse(init.body).req_0.method === 'GetAlbumDetail' ? { basicInfo:{albumName:'Test'} } : {totalNum:2,songList:[]}) });
  assert.equal((await invalid.handle('/album/detail?mid=album01')).ok,false);
});
test('QQ album basics return the numeric ID without reading any track page', async () => {
  const methods=[];
  const c=QQMusic.create({browser,request:async(url,init)=>{const {method}=JSON.parse(init.body).req_0;methods.push(method);
    return response({basicInfo:{albumID:42,albumName:'Basic'}});}});
  const b=await c.albumBasic('album01');
  assert.equal(b.id,42);assert.equal(b.name,'Basic');assert.deepEqual(methods,['GetAlbumDetail']);
});
test('QQ unsupported writes, arbitrary IDs and URL injection fail without network', async () => {
  const c = QQMusic.create({ browser, request: () => { throw Error('unexpected network'); } });
  assert.equal((await c.handle('/playlist/add',{method:'POST'})).ok,false);
  assert.equal((await c.handle('/album/detail?mid=../bad')).ok,false);
  assert.throws(()=>QQMusic.itemUrl('song','javascript:alert(1)'));
  assert.equal(QQMusic.itemUrl('song','track01'),'https://y.qq.com/n/ryqq/songDetail/track01');
});
test('QQ albums with more than one page are fully read before sorting', async () => {
  let time = 10000;
  const begins = [];
  const c = QQMusic.create({ browser, now: () => (time += 1000), request: async (url, init) => {
    const { method, param } = JSON.parse(init.body).req_0;
    if (method === 'GetAlbumDetail') return response({ basicInfo: { albumName: 'Long album' } });
    begins.push(param.begin);
    const count = param.begin === 0 ? 100 : 1;
    return response({ totalNum:101, songList: Array.from({length:count}, (_,i) => {
      const track = 101 - param.begin - i;
      return { songInfo: { id:track, mid:'track'+track, name:'Track '+track, index_album:track } };
    }) });
  } });
  const a = await c.album('album01');
  assert.deepEqual(begins, [0,100]); assert.equal(a.songs.length, 101);
  assert.equal(a.songs[0].name,'Track 1'); assert.equal(a.songs.at(-1).name,'Track 101');
});
test('QQ public reads retry upstream 2001 once, but HTTP restrictions never retry',async()=>{
  let calls=0;
  const c=QQMusic.create({browser,request:async()=>++calls===1
    ?{ok:true,json:async()=>({code:0,req_0:{code:2001,data:{}}})}
    :response({body:{song:{list:[]}}})});
  assert.deepEqual(await c.search('song','Airbag'),[]);assert.equal(calls,2);
  let rejected=0;
  const d=QQMusic.create({browser,request:async()=>{rejected++;return {ok:false,status:429};}});
  assert.equal((await d.handle('/search/song?q=x')).ok,false);assert.equal(rejected,1);
});
test('QQ connected searches use the account transport, scoped cache and preserve the exact album query',async()=>{
  let owner='123',calls=0;
  const query='Los Jaivas (El indio) Los Jaivas';
  const c=QQMusic.create({browser,searchScope:async()=>owner,request:()=>{throw Error('anonymous request must not run');},
    searchRpc:async(module,method,param)=>{
      calls++;assert.equal(param.query,query);assert.equal(param.search_type,2);
      return {body:{album:{list:[{albumID:42,albumMID:'album01',albumName:'Los Jaivas',singerName:'Los Jaivas'}]}}};
    }});
  assert.equal((await c.search('album',query))[0].name,'Los Jaivas');await c.search('album',query);assert.equal(calls,1);
  owner='456';await c.search('album',query);assert.equal(calls,2);
});
test('QQ explicit search restrictions stop immediately, while login can supersede anonymous cooldown',async()=>{
  let anonymous=0,connected=false,time=10000;
  const c=QQMusic.create({browser,searchScope:async()=>connected?'123':'anonymous',
    now:()=>time+=1000,
    request:async(url,init)=>{anonymous++;const method=JSON.parse(init.body).req_0.method;
      if(method==='GetAlbumDetail')return response({basicInfo:{albumName:'Los Jaivas'}});
      if(method==='GetAlbumSongList')return response({songList:[],totalNum:0});
      return {ok:true,json:async()=>({code:0,req_0:{code:2001,data:{meta:{is_filter:-12},body:{album:{list:[]}}}}})};},
    searchRpc:async()=>connected?{body:{album:{list:[]}}}:null});
  const r=await c.handle('/search/album?q=Los%20Jaivas');assert.equal(r.ok,false);assert.match(r.message,/filter -12/);assert.equal(anonymous,1);
  connected=true;assert.deepEqual(await c.search('album','Los Jaivas'),[]);assert.equal(anonymous,1);
  assert.equal((await c.album('album01')).name,'Los Jaivas');assert.equal(anonymous,3);
});
test('QQ authenticated search failures never retry anonymously or become empty successes',async()=>{
  let called=0;const c=QQMusic.create({browser,request:()=>{throw Error('must not run');},searchRpc:async()=>{called++;throw Error('QQ 登录搜索受限');}});
  const r=await c.handle('/search/album?q=Los%20Jaivas');assert.equal(r.ok,false);assert.match(r.message,/登录搜索受限/);assert.equal(called,1);
});

test('QQ artist avatars preserve the returned image MID and suffix, upgrade HTTPS and keep distinct artist identities',async()=>{
  const client=QQMusic.create({browser,request:async()=>response({body:{singer:{list:[
    {singerID:3373542,singerMID:'0025zYKV0HohCm',singerName:'Ian McDonald',singerPic:'http://y.gtimg.cn/music/photo_new/T001R150x150M0000025zYKV0HohCm_1.jpg'},
    {singerID:3597786,singerMID:'002msTkT4Qo4fe',singerName:'Ian McDonald',singerPic:'http://y.gtimg.cn/music/photo_new/T001R150x150M000003D85G41BVvic_0.jpg'},
  ]}}})});
  const artists=await client.search('artist','Ian McDonald');
  assert.equal(artists[0].cover,'https://y.gtimg.cn/music/photo_new/T001R150x150M0000025zYKV0HohCm_1.jpg');
  assert.equal(artists[1].cover,'https://y.gtimg.cn/music/photo_new/T001R150x150M000003D85G41BVvic_0.jpg');
  assert.equal(artists[1].mid,'002msTkT4Qo4fe');assert.notEqual(artists[0].mid,artists[1].mid);
});

test('QQ artist avatars reject foreign or credential-bearing URLs and only use validated MID fallbacks',async()=>{
  const client=QQMusic.create({browser,request:async()=>response({body:{singer:{list:[
    {mid:'artist01',name:'A',singerPic:'https://foreign.invalid/a.jpg'},
    {mid:'artist02',name:'B',avatar:'//y.gtimg.cn/music/photo_new/portrait_2.jpg'},
    {mid:'artist03',name:'C',singerPic:'https://user:password@y.gtimg.cn/music/photo_new/a.jpg'},
    {mid:'../bad',name:'D',singerPic:'javascript:alert(1)'},
  ]}}})});
  const artists=await client.search('artist','Names');
  assert.equal(artists[0].cover,'https://y.gtimg.cn/music/photo_new/T001R300x300M000artist01.jpg');
  assert.equal(artists[1].cover,'https://y.gtimg.cn/music/photo_new/portrait_2.jpg');
  assert.ok(!artists[2].cover.includes('password'));assert.equal(artists[3].cover,'');
});
