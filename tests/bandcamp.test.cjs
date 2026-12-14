'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const bc = require('../extension/lib/bandcamp.js');
const service = require('../extension/lib/bandcamp-service.js');
const migration = require('../extension/lib/migration-service.js');
const manifest = require('../extension/manifest.json');
const origin = 'https://demo.bandcamp.com';
const album = origin+'/album/same';
const other = 'https://second.bandcamp.com/album/same';
const fan = 'https://bandcamp.com/listener';
const html = (url,number=1) => '<script type="application/ld+json">'+JSON.stringify({
  '@id':url,'@type':'MusicAlbum',name:'Test',byArtist:{name:'Various Artists'},
  track:{itemListElement:[{position:number,item:{name:'Guest - Intro',byArtist:{name:'Guest'}}}]}
})+'</script>';

test('Bandcamp is optional and never added to RYM static injection',()=>{
  assert.deepEqual(bc.origins,['https://*.bandcamp.com/*']);
  assert.ok(manifest.optional_host_permissions.includes(bc.origins[0]));
  assert.ok(!manifest.host_permissions.includes(bc.origins[0]));
  assert.ok(!manifest.content_scripts.flatMap(c=>c.matches).includes(bc.origins[0]));
  assert.ok(manifest.web_accessible_resources[0].matches.includes(bc.origins[0]));
});
test('Bandcamp routes only supported public page types and strips tracking',()=>{
  assert.equal(bc.route('/album/same/?from=fan#music',origin).sourceUrl,album);
  assert.equal(bc.route(origin+'/track/test').type,'song');
  assert.equal(bc.route(origin).sourceUrl,origin+'/music');
  assert.equal(bc.route(fan).sourceUrl,fan+'/collection');
  assert.equal(bc.route(fan+'/wishlist').kind,'wishlist');
  for (const value of ['http://demo.bandcamp.com/album/a','https://demo.bandcamp.com.evil.com/album/a',
    'https://a@demo.bandcamp.com/album/a','https://demo.bandcamp.com:9000/album/a','https://daily.bandcamp.com/album/a',
    origin+'/album/foo%2Fbar',origin+'/album/foo/bar',origin+'/merch','https://bandcamp.com/settings',
    'https://bandcamp.com/search?q=test',fan+'/followers']) assert.equal(bc.route(value),null,value);
});
test('Bandcamp first track requires matching album identity and position, keeps compilation performer',()=>{
  const song = bc.parseAlbum(html(album),album);
  assert.equal(song.title,'Intro');
  assert.equal(song.artist,'Guest');
  assert.throws(()=>bc.parseAlbum(html(other),album),/核对/);
  assert.throws(()=>bc.parseAlbum(html(album,2),album),/第 1 首/);
  const hit = {result:song,expires:Date.now()+60000};
  assert.ok(bc.cached(hit,album).cached);
  assert.equal(bc.cached(hit,other),null);
  assert.equal(bc.cached({...hit,expires:0},album),null);
  assert.notEqual(bc.cacheKey(album),bc.cacheKey(other));
});
test('Bandcamp reads omit credentials, check permission, share cache and persist backoff',async t=>{
  let count=0;
  const data={};
  const storage={get:async keys=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async values=>Object.assign(data,values)};
  const originals = ['chrome','fetch','navigator'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  t.after(()=>{for(const [key,desc] of originals) if(desc)Object.defineProperty(globalThis,key,desc);else delete globalThis[key];});
  globalThis.chrome={storage:{local:storage}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_,fn)=>fn()}}});
  globalThis.fetch=async (url,options)=>{
    count++;
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    return url===album ? new Response(html(album)) : new Response('',{status:429,headers:{'Retry-After':'1900'}});
  };
  const read=(target,allowed=true)=>service.read(fan,target,async()=>allowed);
  for(const url of [album+'?x=1',origin+'/track/song',fan,'https://other.example/album/a'])
    await assert.rejects(read(url),/无效/);
  await assert.rejects(service.read(album,other,async()=>true),/无效/);
  assert.ok((await read(album,false)).batchPaused);
  assert.equal(count,0);
  assert.equal((await read(album)).title,'Intro');
  assert.ok((await read(album)).cached);
  assert.ok((await read(other)).wait>0);
  delete data.ne_bandcamp_cooldown_v1;
  assert.ok((await read(other)).batchPaused);
  assert.ok(data.ne_bandcamp_cooldown_v1.until > Date.now()+1800000);
  assert.ok((await read(other)).batchPaused);
  assert.ok((await read(album)).cached);
  assert.equal(count,2);
});
test('Bandcamp migration keeps album, discography, collection and wishlist submissions separate',async()=>{
  const jobs=new Map();
  let count=0;
  const svc=migration.create({scope:'test',account:async()=>({userId:7}),
    store:{get:async k=>jobs.get(k),set:async(k,v)=>jobs.set(k,v)},
    call:async()=>({status:200,json:{code:200,data:{taskId:++count}}})});
  const submit=(source,i)=>svc.submit({source,userId:7,requestId:'bandcamp_migrate_'+i,
    name:'Test',text:'Intro - Guest',confirmDefaultVisibility:true});
  for(const url of [origin+'/track/t',fan+'/following',album+'?x=1',origin+'/merch','https://outside.example/album/a'])
    await assert.rejects(submit(url,0),/无效/);
  for(const [i,url] of [album,origin+'/music',fan+'/collection',fan+'/wishlist'].entries()){
    const [a,b]=await Promise.all([submit(url,i),submit(url,i)]);
    assert.equal(a.source,url);
    assert.equal(a.taskId,b.taskId);
  }
  assert.equal(count,4);
});
