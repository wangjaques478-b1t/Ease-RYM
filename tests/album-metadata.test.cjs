const {test}=require('node:test'),assert=require('node:assert/strict');
const Metadata=require('../extension/lib/album-metadata.js'),Deezer=require('../extension/lib/deezer.js');
const fs=require('node:fs'),vm=require('node:vm');
const track=(id,title='Representative',artist='Artist',album='Album')=>({id,title,artist:{name:artist},album:{id:99,title:album}});
function harness(reply,data={},options={}){
 let time=100000;const calls=[],waits=[];
 const store={get:async k=>({[k]:structuredClone(data[k])}),set:async v=>Object.assign(data,structuredClone(v))};
 const make=()=>Metadata.create({...options,store,now:()=>time,sleep:async ms=>{waits.push(ms);time+=ms;},request:async url=>{
  calls.push({url,time});const result=await reply(new URL(url));return {ok:!result.status||result.status===200,status:result.status||200,headers:{get:()=>result.retryAfter||null},json:async()=>result};}});
 return {service:make(),make,calls,waits,data,store};
}
test('only Deezer is queried and unrelated search hits are filtered before choosing the first matching representative',async()=>{
 let legacy=0;const h=harness(()=>({data:[track(1,'Wrong artist','Someone else'),track(2,'Wrong album','Artist','Other'),track(3,'Chosen')],total:3}),{},
 {spotifyLookup:async()=>legacy++,tavilyLookup:async()=>legacy++});
 const r=await h.service.resolve('Album','Artist');assert.equal(r.title,'Chosen');assert.equal(r.provider,'Deezer');assert.match(r.evidence,/第 3 条/);assert.equal(legacy,0);
 const u=new URL(h.calls[0].url);assert.equal(u.hostname,'api.deezer.com');assert.equal(u.pathname,'/search/track');assert.equal(u.searchParams.get('q'),'Artist Album');
 assert.ok(!Object.keys(h.data).some(k=>k.startsWith('ne_deezer_representative_v1:')),'new candidates need review before persistence');
});
test('empty searches are skipped without being cached; API failure is paused rather than declared missing',async()=>{
 const h=harness(()=>({data:[],total:0}));assert.equal((await h.service.resolve('Missing','Artist')).found,false);await h.service.resolve('Missing','Artist');assert.equal(h.calls.length,2);
 const limited=harness(()=>({status:429,retryAfter:'120'}));await assert.rejects(limited.service.resolve('Album','Artist'),e=>e.batchPaused&&/HTTP 429/.test(e.message));
 await assert.rejects(limited.make().resolve('Other','Artist'),/冷却/);assert.equal(limited.calls.length,1);
 const long=harness(()=>({status:429,retryAfter:'3600'}));await assert.rejects(long.service.resolve('Album','Artist'),/HTTP 429/);assert.equal(long.data.ne_deezer_budget_v1.until,3700000);
});
test('HTTP 200 quota errors, inconsistent empty data, malformed JSON bodies and timeouts never become unmatched',async()=>{
 for(const body of [{error:{code:4,message:'Quota limit exceeded'}},{data:[],total:200},{unexpected:true}]){
  const h=harness(()=>body);await assert.rejects(h.service.resolve('Album','Artist'),e=>e.batchPaused===true);await assert.rejects(h.make().resolve('Other','Artist'),/冷却/);assert.equal(h.calls.length,1);
 }
 const h=harness(()=>{throw Error('timeout');});await assert.rejects(h.service.resolve('Album','Artist'),/连接失败或超时/);
});
test('700ms pacing and same-album request sharing survive a worker restart',async()=>{
 const h=harness(()=>({data:[track(1)],total:1}));await Promise.all([h.service.resolve('Album','Artist'),h.service.resolve('Album','Artist')]);assert.equal(h.calls.length,1);
 await h.make().resolve('Album','Artist');assert.equal(h.calls.length,2);assert.equal(h.calls[1].time-h.calls[0].time,700);
});
test('only reviewed Deezer caches are used; legacy providers and keys remain untouched',async()=>{
 const entry={title:'Album',artist:'Artist'},key=Deezer.cacheKey(entry),legacy='ne_album_metadata_v1:["album","artist"]';
 const data={[legacy]:{expires:999999,result:{title:'Old first',artist:'Artist',provider:'iTunes'}},[key]:{expires:999999,result:{title:'Reviewed',artist:'Artist',provider:'Deezer'}}};
 const h=harness(()=>{throw Error('No request expected');},data);const r=await h.service.resolve(entry.title,entry.artist);assert.equal(r.title,'Reviewed');assert.equal(r.cached,true);assert.equal(h.calls.length,0);assert.equal(data[legacy].result.title,'Old first');
});
test('aliases, numeric album names and original order work while live editions remain distinct',async()=>{
 const h=harness(()=>({data:[track(1,'Live','Example','0 (Live)'),track(2,'Studio','Example','0')],total:2}));
 const r=await h.service.lookupMany([{title:'0',artist:'別名 [Example]'},{title:'0',artist:'別名 [Example]'}]);assert.ok(r.rows.every(x=>x.result.title==='Studio'));assert.equal(h.calls.length,1);
});
test('batch query starts at most three requests and preserves order with out-of-order responses',async()=>{
 const resolvers=[],h=harness(u=>new Promise(resolve=>resolvers.push(()=>resolve({data:[track(Number(u.searchParams.get('q').slice(-1))+1,'Song','Artist',u.searchParams.get('q').slice(7))],total:1}))));
 const task=h.service.lookupMany(Array.from({length:6},(_,i)=>({title:'Album'+i,artist:'Artist'})));
 await new Promise(r=>setImmediate(r));assert.equal(h.calls.length,3);assert.ok(h.calls.every((x,i,a)=>!i||x.time-a[i-1].time>=700));
 while(resolvers.length){resolvers.pop()();await new Promise(r=>setImmediate(r));}
 const report=await task;assert.deepEqual(report.rows.map(x=>x.title),Array.from({length:6},(_,i)=>'Album'+i));assert.ok(report.rows.every(x=>x.state==='found'));assert.equal(h.calls.length,6);
});
test('a rejected batch stops queued work and does not label unattempted albums as missing',async()=>{
 const h=harness(()=>({status:429}));const r=await h.service.lookupMany(Array.from({length:8},(_,i)=>({title:'Album'+i,artist:'Artist'})));
 assert.equal(r.paused,true);assert.equal(h.calls.length,1);assert.ok(r.rows.some(x=>x.state==='pending'));assert.ok(!r.rows.some(x=>x.state==='unmatched'));
});
test('invalid inputs and missing optional permission do not issue any request',async()=>{
 const h=harness(()=>({data:[],total:0}),{},{canFallback:async()=>false});await assert.rejects(h.service.resolve('Album','Artist'),/启用 Deezer/);await assert.rejects(h.service.resolve('','Artist'),/不能为空/);assert.equal(h.calls.length,0);
});
test('background routes only Deezer representatives anonymously and rejects retired first-track and account connectors',async()=>{
 let listener;const event={addListener(){}},calls=[],data={};let enabled=false;
 const context=vm.createContext({URL,URLSearchParams,AbortSignal,console,importScripts(){},NEAlbumMetadata:Metadata,
  chrome:{permissions:{contains:async()=>enabled},webRequest:{onHeadersReceived:event},storage:{local:{get:async k=>({[k]:data[k]}),set:async v=>Object.assign(data,v)}},runtime:{getURL:()=> 'chrome-extension://test/',onStartup:event,onInstalled:event,onMessage:{addListener:fn=>listener=fn}}},
  fetch:async(url,options)=>{calls.push({url,options});return {ok:true,status:200,json:async()=>({data:[track(1)],total:1})};}});
 vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../extension/background.js'),'utf8'),context);
 await assert.rejects(context.callApi('/metadata/album-representative?title=Album&artist=Artist'),/启用 Deezer/);enabled=true;
 assert.equal((await context.callApi('/metadata/album-representative?title=Album&artist=Artist')).provider,'Deezer');
 assert.equal((await context.callApi('/metadata/album-first?title=Album&artist=Artist')).ok,false);
 for(const type of ['spotifyConnect','tavilyConnect','itunesStart'])assert.equal((await new Promise(r=>listener({type,id:'a'.repeat(20)},{url:'chrome-extension://test/popup.html'},r))).ok,false);
 assert.equal(calls.length,1);assert.equal(calls[0].options.credentials,'omit');assert.equal(calls[0].options.referrerPolicy,'no-referrer');assert.equal(new URL(calls[0].url).hostname,'api.deezer.com');
});
test('the popup only requests the Deezer optional origin after explicit click',async()=>{
 const nodes=new Map();let requests=0;const get=id=>{if(!nodes.has(id))nodes.set(id,{dataset:{},addEventListener(t,fn){this[t]=fn;}});return nodes.get(id);};
 const context=vm.createContext({document:{getElementById:get},chrome:{permissions:{contains:async()=>false,request:async args=>{requests++;assert.deepEqual(Array.from(args.origins),Deezer.origins);return false;}}}});
 vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../extension/popup.js'),'utf8').split('let pollTimer')[0],context);
 await new Promise(r=>setImmediate(r));assert.equal(requests,0);await get('metadata-enable').click();assert.equal(requests,1);assert.match(get('metadata-hint').textContent,/未获得访问权限/);
});
