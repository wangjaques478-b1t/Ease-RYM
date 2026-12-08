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
  const store={get:async key=>structuredClone({[key]:data[key]}),set:async value=>Object.assign(data,structuredClone(value))};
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
test('RYM challenge stops queued page reads; fallback remains independent and closed panels stop work',async()=>{
  const h=fixture({fetch:()=>({title:'Just a moment',querySelector:()=>null}),
    external:()=>({ok:true,found:true,title:'Intro',artist:'Artist',provider:'iTunes'})});
  await Promise.all([h.service.resolve(h.album),h.service.resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','second')})]);
  assert.equal(h.pages.length,1);assert.equal(h.external.length,2);
  await h.make().resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','third')});assert.equal(h.pages.length,1);
  h.close();await assert.rejects(h.service.resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','fourth')}),/关闭/);
  assert.equal(h.external.length,3);
});
test('concurrent different albums are paced and distinct versions do not share a result',async()=>{
  const h=fixture();
  await Promise.all([h.service.resolve(h.album),h.service.resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','aesthetically-speaking-deluxe')})]);
  assert.equal(h.pages.length,2);assert.ok(h.pages[1].time-h.pages[0].time>=350);
  assert.ok(h.pages[1].time-h.pages[0].time<1500,'healthy reads must not wait the conservative gap');
});
// 站点一旦挑战或限流，整批退回保守间隔，而不是继续用快节奏撞。
test('a rejected read escalates the rest of the batch to the conservative gap',async()=>{
  let first=true;
  const h=fixture({fetch:()=>{ if(first){first=false;throw Object.assign(new Error('读取 RYM 页面失败（HTTP 403）'),{status:403});}
    return documentFixture(); }});
  await assert.rejects(h.service.resolve(h.album),/403/);
  h.advance(60001);
  await Promise.all([h.service.resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','b1')}),
    h.service.resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','c1')})]);
  assert.equal(h.pages.length,3);assert.ok(h.pages[2].time-h.pages[1].time>=1500);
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

test('slow RYM responses overlap up to three in flight, preserve start spacing, and release slots',async()=>{
  const finishes=[];let active=0,peak=0;
  const h=fixture({fetch:()=>new Promise(resolve=>{active++;peak=Math.max(peak,active);finishes.push(()=>{active--;resolve(documentFixture());});})});
  const pending=Promise.all(Array.from({length:6},(_,i)=>h.service.resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','parallel-'+i)})));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.pages.length,3);assert.equal(active,3);
  finishes[1]();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.pages.length,4);
  const done=new Set([1]);
  while(done.size<6){
    for(let i=0;i<finishes.length;i++)if(!done.has(i)){done.add(i);finishes[i]();}
    await new Promise(resolve=>setImmediate(resolve));
  }
  await pending;assert.equal(peak,3);assert.equal(active,0);
  for(let i=1;i<h.pages.length;i++)assert.ok(h.pages[i].time-h.pages[i-1].time>=350);
});

test('a fetch failure retains batch pause after fallback has no result, instead of classifying each queued album as missing',async()=>{
  const h=fixture({fetch:()=>{throw new TypeError('Failed to fetch');},external:()=>({ok:true,found:false,reason:'iTunes 未返回首曲'})});
  const results=await Promise.allSettled(Array.from({length:6},(_,i)=>h.service.resolve({...h.album,url:h.album.url.replace('aesthetically-speaking','blocked-'+i)})));
  assert.ok(results.every(x=>x.status==='rejected'&&x.reason.batchPaused===true));
  assert.ok(h.pages.length<=3);assert.match(results[0].reason.message,/Failed to fetch.*iTunes/);
});

test('a normally displayed release can populate the shared cache without refetching the page',async()=>{
  const h=fixture();const store={set:async values=>Object.assign(h.data,values)};
  await RYM.remember(documentFixture('1','Known Intro','Actual Singer'),h.album,h.album.url,store);
  const result=await h.service.resolve(h.album);
  assert.equal(result.title,'Known Intro');assert.equal(result.artist,'Actual Singer');assert.equal(h.pages.length,0);assert.equal(h.external.length,0);
});

test('cachedMany loads saved songs in one storage read even when early albums have no cache',async()=>{
  let reads=0;
  const source='https://bulk-cache.rateyourmusic.com/list/u/a/';
  const entries=Array.from({length:471},(_,i)=>({title:'Album '+i,artist:'A',url:new URL('/release/album/a/b-'+i+'/',source).href}));
  const data={};for(const entry of entries.slice(-73))data['ne_rym_first_track_v1:'+entry.url]={expires:Date.now()+60000,result:{title:'Intro',artist:'A'}};
  const service=RYM.create({base:source,storage:{get:async keys=>{reads++;return Object.fromEntries(keys.map(key=>[key,data[key]]));}},fetchPage:async()=>{throw Error('No network expected');}});
  const saved=await service.cachedMany(entries);assert.equal(reads,1);assert.equal(saved.filter(Boolean).length,73);assert.equal(saved[0],null);
});

