'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const RYM=require('../extension/lib/rym-first-track.js');
let sequence=0;
const entry={type:'album',title:'Aesthetically Speaking',artist:'Makeup and Vanity Set',
  url:'https://rateyourmusic.com/release/album/makeup-and-vanity-set/aesthetically-speaking/'};
const documentFixture=(number='1',title='Everything Automatic at the Push of a Button',artist='')=>({
  title:'Aesthetically Speaking - Rate Your Music',querySelector:()=>null,
  querySelectorAll:()=>[{
    querySelector:selector=>selector==='.tracklist_num'?{textContent:number}:title?{textContent:title}:null,
    querySelectorAll:()=>artist?[{textContent:artist}]:[],
  }],
});
function fixture(options={}){
  const base='https://fixture'+(++sequence)+'.rateyourmusic.com/list/user/example/';
  let time=100000,live=true;
  const data={},pages=[],external=[];
  const album={...entry,url:new URL(new URL(entry.url).pathname,base).href};
  const store={get:async key=>Array.isArray(key)
      ?Object.fromEntries(key.map(k=>[k,structuredClone(data[k])]))
      :structuredClone({[key]:data[key]}),set:async value=>Object.assign(data,structuredClone(value))};
  const make=()=>RYM.create({base,storage:store,now:()=>time,sleep:async ms=>{time+=ms;},active:()=>live,
    fetchPage:async url=>{pages.push({url,time});return options.fetch?options.fetch(url):documentFixture();},
    external:async item=>{external.push(item);return options.external?options.external(item):{ok:false,message:'iTunes HTTP 503'};}});
  return {album,data,pages,external,make,service:make(),close:()=>{live=false;},advance:ms=>{time+=ms;}};
}
test('only exact-origin HTTPS release links are accepted and query credentials are stripped',()=>{
  assert.equal(RYM.releaseUrl(entry.url+'?challenge=secret#track',entry.url),entry.url);
  for(const target of ['https://evil.test/release/album/a/b/','https://rateyourmusic.com.evil.test/release/album/a/b/',
    'https://user:secret@rateyourmusic.com/release/album/a/b/','http://rateyourmusic.com/release/album/a/b/',
    'https://rateyourmusic.com/song/a/b/'])assert.throws(()=>RYM.releaseUrl(target,entry.url),/无效/);
});
test('RYM first track preserves intro titles, physical-side numbering and explicit track artist',()=>{
  for(const number of ['1','01','1.1','1-1','A1','A','I','0']){
    const result=RYM.parse(documentFixture(number,'Intro','Guest'),entry,entry.url);
    assert.equal(result.title,'Intro');assert.equal(result.artist,'Guest');assert.equal(result.provider,'RYM');
  }
  for(const number of ['2','B1','2.1',''])assert.throws(()=>RYM.parse(documentFixture(number),entry,entry.url),/不是从首曲开始/);
  assert.throws(()=>RYM.parse(documentFixture('1',''),entry,entry.url),/缺少/);
  assert.throws(()=>RYM.parse(documentFixture(),{...entry,artist:'Various Artists'},entry.url),/实际艺人/);
});
test('RYM success shares concurrent work and persists by release URL without external calls',async()=>{
  const h=fixture();
  const results=await Promise.all([h.service.resolve(h.album),h.service.resolve(h.album)]);
  assert.equal(h.pages.length,1);assert.equal(h.external.length,0);assert.equal(results[0].title,'Everything Automatic at the Push of a Button');
  assert.equal((await h.make().resolve(h.album)).cached,true);assert.equal(h.pages.length,1);
  h.advance(30*86400000+1);await h.make().resolve(h.album);assert.equal(h.pages.length,2);
});
test('existing external success is reused with zero new RYM or external requests',async()=>{
  const h=fixture();
  h.data['ne_album_metadata_v1:'+JSON.stringify([entry.title.toLowerCase(),entry.artist.toLowerCase()])]={expires:200000,
    result:{title:'Existing Intro',artist:'Artist',album:entry.title,provider:'iTunes'}};
  const result=await h.service.resolve(h.album);
  assert.equal(result.cached,true);assert.equal(result.title,'Existing Intro');assert.equal(h.pages.length,0);assert.equal(h.external.length,0);
});
test('a missing tracklist falls back while retaining both source errors if fallback fails',async()=>{
  const h=fixture({fetch:()=>({title:'Release',querySelector:()=>null,querySelectorAll:()=>[]})});
  await assert.rejects(h.service.resolve(h.album),/RYM.*曲目表.*iTunes HTTP 503/);
  assert.equal(h.pages.length,1);assert.equal(h.external.length,1);
  const good=fixture({fetch:()=>({title:'Release',querySelector:()=>null,querySelectorAll:()=>[]}),
    external:()=>({ok:true,found:true,title:'Fallback Intro',artist:'Singer',provider:'Spotify'})});
  assert.equal((await good.service.resolve(good.album)).provider,'Spotify');
});
// 标记层面兜底：类名变化时仍靠 tr 行、序号单元格、/song/ 与 /artist/ 链接定位。
const structuralRow=(number,title,artist)=>({
  querySelector:selector=>selector==='a[href*="/song/"]'&&title?{textContent:title}:null,
  querySelectorAll:selector=>selector==='td, span, div'&&number?[{textContent:number}]
    :selector.includes('a[href^="/artist/"]')&&artist?[{textContent:artist}]:[],
});
const structuralDoc=rows=>({title:'Release - Rate Your Music',querySelector:()=>null,querySelectorAll:()=>rows});
test('a tracklist without the legacy class names still yields the first track',()=>{
  const result=RYM.parse(structuralDoc([structuralRow('1.','Intro','Guest')]),entry,entry.url);
  assert.equal(result.title,'Intro');assert.equal(result.artist,'Guest');assert.equal(result.provider,'RYM');
});
test('an unnumbered leading row never stands in for a later numbered track',()=>{
  const doc=structuralDoc([structuralRow('','Title card',''),structuralRow('2.','Second Song','Artist')]);
  assert.throws(()=>RYM.parse(doc,entry,entry.url),/不是从首曲开始（2\.）/);
});

test('a normally displayed release can populate the shared cache without refetching the page',async()=>{
  const h=fixture();const store={set:async values=>Object.assign(h.data,values)};
  await RYM.remember(documentFixture('1','Known Intro','Actual Singer'),h.album,h.album.url,store);
  const result=await h.service.resolve(h.album);
  assert.equal(result.title,'Known Intro');assert.equal(result.artist,'Actual Singer');assert.equal(h.pages.length,0);assert.equal(h.external.length,0);
});

test('release keys reject other origins and song links before any request',()=>{
  const h=fixture();
  assert.equal(h.service.keyOf(h.album),h.album.url);
  for(const url of ['https://evil.test/release/album/a/b/','https://rateyourmusic.com/song/a/b/']){
    assert.equal(h.service.keyOf({...entry,url}),null);
  }
});

test('cachedMany ignores title and artist legacy entries for conflicting releases',async()=>{
  const h=fixture();
  h.data['ne_album_metadata_v1:'+JSON.stringify([entry.title.toLowerCase(),entry.artist.toLowerCase()])]={
    expires:200000,result:{title:'Legacy Intro',artist:'Legacy Artist',provider:'iTunes'}};
  const [normal,skipped]=await h.service.cachedMany([h.album,{...h.album,skipLegacyCache:true}]);
  assert.equal(normal.title,'Legacy Intro');assert.equal(normal.artist,'Legacy Artist');
  assert.equal(normal.provider,'iTunes');assert.equal(normal.cached,true);assert.equal(skipped,null);
});

test('legacy cache without a provider is labelled instead of being reported as a site verification',async()=>{
  const h=fixture();
  h.data['ne_album_metadata_v1:'+JSON.stringify([entry.title.toLowerCase(),entry.artist.toLowerCase()])]={
    expires:200000,result:{title:'Old Intro',artist:'Old Artist'}};
  const [hit]=await h.service.cachedMany([h.album]);
  assert.equal(hit.provider,'旧缓存（来源未记录）');
});

test('cachedMany loads saved songs in one storage read even when early albums have no cache',async()=>{
  let reads=0;
  const source='https://bulk-cache.rateyourmusic.com/list/u/a/';
  const entries=Array.from({length:471},(_,i)=>({title:'Album '+i,artist:'A',url:new URL('/release/album/a/b-'+i+'/',source).href}));
  const data={};for(const entry of entries.slice(-73))data['ne_rym_first_track_v1:'+entry.url]={expires:Date.now()+60000,result:{title:'Intro',artist:'A'}};
  const service=RYM.create({base:source,storage:{get:async keys=>{reads++;return Object.fromEntries(keys.map(key=>[key,data[key]]));}},fetchPage:async()=>{throw Error('No network expected');}});
  const saved=await service.cachedMany(entries);assert.equal(reads,1);assert.equal(saved.filter(Boolean).length,73);assert.equal(saved[0],null);
});


// 模拟两个标签页：各自独立加载模块（各自的 queue.until），共享 storage 与 Web Locks。
