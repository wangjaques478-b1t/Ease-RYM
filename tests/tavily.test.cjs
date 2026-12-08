'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Tavily = require('../extension/lib/tavily.js');
const Metadata = require('../extension/lib/album-metadata.js');
const id='0cT1SQDE7wSh1eUJkGFXse', key='tvly-'+'x'.repeat(40);
const free={account:{current_plan:'Researcher',plan_usage:5,plan_limit:1000},key:{usage:5,limit:null}};
const result={url:'https://open.spotify.com/album/'+id,title:'Icedancer - Bladee'};
const entity={id,type:'album',name:'Icedancer',subtitle:'Bladee',trackList:[{title:'SmartWater',subtitle:'Bladee',uri:'spotify:track:13Ew6GWnwDHiDRJz5UVHX0',isPlayable:false},{title:'Later',subtitle:'Bladee'}]};
const html=e=>'<script type="application/json" id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{state:{data:{entity:e}}}}})+'</script>';
function harness(options={}){
  let time=Date.UTC(2026,11,6),allowed=true;
  const data={},local={},calls=[],waits=[];
  const storage=obj=>({get:async k=>({[k]:structuredClone(obj[k])}),set:async v=>Object.assign(obj,structuredClone(v)),remove:async k=>delete obj[k]});
  const browser={permissions:{contains:async()=>allowed},storage:{session:storage(data),local:storage(local)}};
  const request=async(url,init={})=>{
    calls.push({url,init,time});
    if(options.request)return options.request(url,init);
    return {ok:true,status:200,json:async()=>url.endsWith('/usage')?structuredClone(options.usage||free):{results:options.results||[result]},text:async()=>html(options.entity||entity)};
  };
  const make=()=>Tavily.create({browser,request,now:()=>time,sleep:async ms=>{waits.push(ms);time+=ms;},itunesRequest:options.itunesRequest});
  return {service:make(),make,browser,calls,data,local,waits,tick:ms=>time+=ms,allow:v=>allowed=v};
}
test('free basic lookup uses header-only key, no model answer, anonymous source, and no local key',async()=>{
  const h=harness();const status=await h.service.connect(key);
  assert.equal(status.remaining,995);assert.equal(JSON.stringify(status).includes(key),false);
  const song=await h.service.lookup('Icedancer','Bladee');assert.equal(song.title,'SmartWater');assert.match(song.evidence,/第 1 首/);
  const call=h.calls.find(x=>x.url.endsWith('/search')),body=JSON.parse(call.init.body);
  assert.equal(call.init.headers.Authorization,'Bearer '+key);assert.equal(body.search_depth,'basic');assert.equal(body.auto_parameters,false);
  assert.equal(body.include_answer,false);assert.equal(call.url.includes(key),false);assert.equal(call.init.body.includes(key),false);
  assert.equal(h.calls.at(-1).init.credentials,'omit');assert.equal(JSON.stringify(h.local).includes(key),false);
  assert.equal((await h.service.status()).remaining,994);assert.equal(JSON.stringify(await h.service.status()).includes(key),false);
});
test('missing permission or session cannot issue a search or save a key',async()=>{
  const h=harness();await assert.rejects(h.service.lookup('A','B'),/未连接/);h.allow(false);
  await assert.rejects(h.service.connect(key),/允许/);assert.equal(h.calls.length,0);assert.equal(JSON.stringify(h.data).includes(key),false);
});
test('paid, unknown, and exhausted plans fail closed before search',async()=>{
  for(const usage of [{account:{current_plan:'Bootstrap',plan_limit:1000,plan_usage:0}},
    {account:{current_plan:'Researcher'}},{account:{current_plan:'Researcher',plan_limit:1000,plan_usage:1000}}]){
    const h=harness({usage});await assert.rejects(h.service.connect(key),/免费/);
    assert.equal(h.calls.filter(x=>x.url.endsWith('/search')).length,0);
  }
});
test('concurrent duplicate albums share one credit; distinct requests start at least 700ms apart across workers',async()=>{
  const h=harness();await h.service.connect(key);
  await Promise.all([h.service.lookup('Icedancer','Bladee'),h.service.lookup('Icedancer','Bladee')]);
  assert.equal(h.calls.filter(x=>x.url.endsWith('/search')).length,1);
  await h.make().lookup('Icedancer','Bladee');const searches=h.calls.filter(x=>x.url.endsWith('/search'));
  assert.ok(searches[1].time-searches[0].time>=700);assert.equal((await h.service.status()).requests,2);
});
test('local monthly ceiling and account quota prevent a request even after reconnect',async()=>{
  const h=harness();await h.service.connect(key);
  h.local.ne_tavily_budget_v1={month:'2026-12',count:1000,nextAt:0};
  await assert.rejects(h.service.lookup('Icedancer','Bladee'),/上限/);assert.equal(h.calls.length,1);
  await h.service.connect(key);await assert.rejects(h.service.lookup('Icedancer','Bladee'),/上限/);
  assert.equal(h.calls.filter(x=>x.url.endsWith('/search')).length,0);
});
test('429 cooldown and error redaction survive worker recreation',async()=>{
  const h=harness({request:async url=>url.endsWith('/usage')?{ok:true,json:async()=>free}:
    {ok:false,status:429,headers:{get:()=>120},json:async()=>({detail:{error:key}})}});
  await h.service.connect(key);await assert.rejects(h.service.lookup('A','B'),/HTTP 429/);
  await assert.rejects(h.make().lookup('C','D'),/HTTP 429/);assert.equal(h.calls.length,2);
  assert.equal(JSON.stringify(await h.service.status()).includes(key),false);
  assert.equal((await h.service.status()).retryAt,Date.UTC(2026,11,6)+120000);
});
test('a malformed JSON or network error never echoes a server or transport secret',async()=>{
  const h=harness({request:async url=>{if(url.endsWith('/usage'))return {ok:true,json:async()=>free};throw Error(key);}});
  await h.service.connect(key);await assert.rejects(h.service.lookup('A','B'),e=>!e.message.includes(key)&&/连接失败/.test(e.message));
});
test('Spotify identity mismatch and absent first item never choose a later track',()=>{
  const src=Tavily.sourceUrl(result.url);
  assert.equal(Tavily.spotifyFirst(html({...entity,name:'Other'}),src,'Icedancer','Bladee'),null);
  assert.equal(Tavily.spotifyFirst(html({...entity,subtitle:'Bladee Tribute'}),src,'Icedancer','Bladee'),null);
  assert.throws(()=>Tavily.spotifyFirst(html({...entity,trackList:[{},entity.trackList[0]]}),src,'Icedancer','Bladee'),/首曲缺失/);
});
test('search results cannot fetch arbitrary hosts, credentials, tracks, artist pages, or redirects',async()=>{
  for(const url of ['https://open.spotify.com.evil.test/album/'+id,'https://open.spotify.com@evil.test/album/'+id,
    'https://open.spotify.com:8443/album/'+id,'http://open.spotify.com/album/'+id,'https://open.spotify.com/track/'+id,
    'https://open.spotify.com/artist/'+id,'https://127.0.0.1/album/'+id,'javascript:alert(1)'])assert.equal(Tavily.sourceUrl(url),null);
  const h=harness({results:[{url:'https://127.0.0.1/album/'+id}]});await h.service.connect(key);
  await assert.rejects(h.service.lookup('A','B'),/未取得可核对/);assert.equal(h.calls.length,2);
});
test('Apple URL lookup uses shared iTunes queue and requires matching collection and disc1/track1',async()=>{
  const source=Tavily.sourceUrl('https://music.apple.com/us/album/icedancer/1448107672');
  const album={wrapperType:'collection',collectionId:1448107672,collectionName:'Icedancer',artistName:'Bladee'};
  const song={kind:'song',collectionId:1448107672,discNumber:1,trackNumber:1,trackName:'SmartWater',artistName:'Bladee'};
  let calls=0;const h=harness({results:[{url:source.url}],itunesRequest:async url=>{calls++;assert.match(url,/lookup\?/);return {results:[album,song]};}});
  await h.service.connect(key);assert.equal((await h.service.lookup('Icedancer','Bladee')).title,'SmartWater');assert.equal(calls,1);
  assert.equal(h.calls.length,2);assert.throws(()=>Tavily.appleFirst({results:[album,{...song,trackNumber:2}]},source,'Icedancer','Bladee'),/第 1 首/);
  assert.equal(Tavily.appleFirst({results:[{...album,collectionName:'Other'},song]},source,'Icedancer','Bladee'),null);
});
test('Bandcamp requires both album identity and explicit adjacent first/second numbering; preserves Intro',()=>{
  const source=Tavily.sourceUrl('https://algernoncadwallader.bandcamp.com/album/some-kind-of-cadwallader-2');
  const item={title:'Some Kind of Cadwallader',content:'1. Casual Discussion In A Dome Between Two Temples. 00:00 02:26 · 2. Some Kind of Cadwallader. 00:00 02:25'};
  const first=Tavily.bandcampFirst(item,source,'Some Kind of Cadwallader','Algernon Cadwallader');assert.match(first.title,/^Casual Discussion/);assert.match(first.evidence,/摘要/);
  assert.equal(Tavily.bandcampFirst({...item,content:'Popular songs 1. Popular 2. Later'},source,'Other','Algernon Cadwallader'),null);
  assert.equal(Tavily.bandcampFirst({...item,content:'1. Incomplete [...] 2. Later'},source,'Some Kind of Cadwallader','Algernon Cadwallader'),null);
  assert.equal(Tavily.bandcampFirst({...item,content:'2. Later 3. Last'},source,'Some Kind of Cadwallader','Algernon Cadwallader'),null);
  assert.equal(Tavily.bandcampFirst(item,source,'Some Kind of Cadwallader','Other Artist'),null);
});
test('disconnect during an in-flight search prevents the result or further page requests',async()=>{
  let finish,entered;const started=new Promise(r=>entered=r);
  const h=harness({request:async url=>{if(url.endsWith('/usage'))return {ok:true,json:async()=>free};entered();return new Promise(r=>{finish=()=>r({ok:true,json:async()=>({results:[result]})});});}});
  await h.service.connect(key);const pending=h.service.lookup('Icedancer','Bladee');await started;await h.service.disconnect();finish();
  await assert.rejects(pending,/已更改/);assert.equal(h.calls.length,2);assert.equal(JSON.stringify(h.data).includes(key),false);
});
test('retired Spotify and Tavily callbacks are never used by the Deezer-only metadata service',async()=>{
  const calls=[];const service=Metadata.create({store:{get:async()=>({}),set:async()=>{}},canFallback:async()=>true,
    request:async url=>{calls.push(new URL(url).hostname);return {ok:true,json:async()=>({data:[],total:0})};},
    spotifyAvailable:async()=>true,spotifyLookup:async()=>{throw Error('Retired Spotify called');},
    tavilyAvailable:async()=>true,tavilyLookup:async()=>{throw Error('Retired Tavily called');}});
  assert.equal((await service.resolve('Album','Artist')).found,false);assert.deepEqual(calls,['api.deezer.com']);
});

test('background refuses webpage key management and never forwards keys to a backend or settings response',async()=>{
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');let listener,connections=0;
  const event={addListener(){}},calls=[];
  const service={status:async()=>({ok:true,connected:true}),connect:async value=>{assert.equal(value,key);connections++;return {ok:true,connected:true};},
    lookup:async(title,artist)=>{calls.push([title,artist]);return {title:'Intro',artist,provider:'Tavily'};}};
  const context=vm.createContext({URL,URLSearchParams,AbortSignal,console,importScripts(){},NEAlbumMetadata:Metadata,NETavily:{create:()=>service},
    chrome:{permissions:{contains:async()=>false},storage:{local:{get:async()=>({mode:'pure'}),set:async()=>{}}},webRequest:{onHeadersReceived:event},
      runtime:{getURL:()=> 'chrome-extension://test/',onStartup:event,onInstalled:event,onMessage:{addListener:fn=>listener=fn}}},
    fetch:async()=>{throw Error('No external request allowed');}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/background.js'),'utf8'),context);
  const send=(msg,url)=>new Promise(resolve=>listener(msg,{url},resolve));
  const denied=await send({type:'tavilyConnect',apiKey:key},'https://rateyourmusic.com/');assert.equal(denied.ok,false);assert.equal(connections,0);
  assert.equal((await send({type:'tavilyConnect',apiKey:key},'chrome-extension://test/popup.html')).ok,false);assert.equal(connections,0);
  const settings=await send({type:'getSettings'},'https://rateyourmusic.com/');assert.equal(JSON.stringify(settings).includes(key),false);
  const lookup=await context.callApi('/metadata/album-first?title=Album&artist=Artist');assert.equal(lookup.ok,false);assert.deepEqual(calls,[]);
});
