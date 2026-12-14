'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const RYM=require('../extension/lib/rym-first-track.js');
const base='https://rateyourmusic.com/list/fixture/speed/';
const album=i=>({type:'album',title:'Album '+i,artist:'Artist',url:new URL('/release/album/artist/album-'+i+'/',base).href});
const documentFixture=()=>({title:'Release',querySelector:()=>null,querySelectorAll:()=>[{
  querySelector:s=>({textContent:s==='.tracklist_num'?'1':'Intro'}),querySelectorAll:()=>[],
}]});
function fixture(seed={}){
  const data=structuredClone(seed),reads=[],writes=[];
  const storage={get:async keys=>{reads.push(keys);return Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,data[k]]))},
    set:async values=>{writes.push(values);Object.assign(data,structuredClone(values))}};
  return {data,reads,writes,storage};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('RYM starts 16 distinct releases without spacing and still merges duplicate calls',async()=>{
  const f=fixture(),waiting=[],started=[];
  const service=RYM.create({base,storage:f.storage,fetchPage:url=>new Promise(resolve=>{started.push(url);waiting.push(()=>resolve(documentFixture()))})});
  const task=Promise.all([...Array.from({length:16},(_,i)=>service.resolve(album(i))),service.resolve(album(0))]);
  await tick();assert.equal(started.length,16);
  waiting.reverse().forEach(done=>done());const results=await task;
  assert.equal(results.length,17);assert.ok(results.every(r=>r.title==='Intro'));
  service.dispose();
});

test('RYM old cooldown never blocks a request and failed HTTP reads do not create new cooldown',async()=>{
  const key='ne_rym_metadata_cooldown_v1:'+new URL(base).origin;
  const f=fixture({[key]:Date.now()+900000});let calls=0;
  const service=RYM.create({base,storage:f.storage,fetchPage:async()=>{calls++;throw Object.assign(Error('HTTP '+(calls===1?403:429)),{status:calls===1?403:429,retryAt:Date.now()+900000})}});
  for(const i of [1,2,1])await assert.rejects(service.resolve(album(i)),e=>!e.batchPaused&&e.retryAt===undefined&&e.url===album(i).url);
  assert.equal(calls,3);assert.equal(f.reads.includes(key),false);assert.equal(f.writes.length,0);service.dispose();
});

test('RYM challenge HTML is a per-item failure and later releases still succeed',async()=>{
  const f=fixture();let requests=0;
  const service=RYM.create({base,storage:f.storage,fetchPage:async()=>++requests===1
    ?{title:'Just a moment',querySelector:()=>null}:documentFixture()});
  await assert.rejects(service.resolve(album(1)),e=>e.status===403&&!e.batchPaused);
  assert.equal((await service.resolve(album(2))).title,'Intro');assert.equal(requests,2);service.dispose();
});

test('RYM failed cache persistence returns the current verified result',async()=>{
  const f=fixture();f.storage.set=async()=>{throw Error('storage unavailable')};
  const service=RYM.create({base,storage:f.storage,fetchPage:async()=>documentFixture()});
  assert.equal((await service.resolve(album(1))).cacheWriteFailed,true);service.dispose();
});

test('RYM closing a reader prevents late fetch results from being cached or triggering fallback',async()=>{
  const f=fixture();let finish,fallback=0;
  const service=RYM.create({base,storage:f.storage,fetchPage:()=>new Promise(resolve=>{finish=resolve}),external:async()=>{fallback++}});
  const task=service.resolve(album(1)),rejected=assert.rejects(task,/关闭/);
  await tick();service.dispose();finish(documentFixture());await rejected;
  await assert.rejects(service.resolve(album(2)),/关闭/);assert.equal(f.writes.length,0);assert.equal(fallback,0);
});

test('independent RYM contexts share only the same release lock and reuse its successful cache',async()=>{
  const source=fs.readFileSync(require.resolve('../extension/lib/rym-first-track.js'),'utf8');
  const load=()=>{const sandbox={module:{exports:{}},URL,AbortController};vm.runInNewContext(source,sandbox);return sandbox.module.exports};
  const f=fixture(),tails=new Map();
  const locks={request(name,options,run){const task=(tails.get(name)||Promise.resolve()).catch(()=>{}).then(run);tails.set(name,task);return task}};
  let requests=0,finish;
  const one=load().create({base,storage:f.storage,locks,fetchPage:()=>{requests++;return new Promise(resolve=>{finish=resolve})}});
  const two=load().create({base,storage:f.storage,locks,fetchPage:async()=>{requests++;return documentFixture()}});
  const first=one.resolve(album(1)),second=two.resolve(album(1));await tick();assert.equal(requests,1);
  finish(documentFixture());assert.equal((await first).title,'Intro');assert.equal((await second).cached,true);assert.equal(requests,1);
  one.dispose();two.dispose();
});

test('RYM ignores unreadable legacy cooldown storage while verified caches remain usable',async()=>{
  const f=fixture({['ne_rym_first_track_v1:'+album(1).url]:{expires:Date.now()+60000,result:{title:'Cached',artist:'Artist'}}});
  const original=f.storage.get;
  f.storage.get=async key=>{if(String(key).includes('cooldown'))throw Error('old state unavailable');return original(key)};
  let requests=0;
  const service=RYM.create({base,storage:f.storage,fetchPage:async()=>{requests++;return documentFixture()}});
  assert.equal((await service.resolve(album(1))).cached,true);assert.equal((await service.resolve(album(2))).title,'Intro');assert.equal(requests,1);
  service.dispose();
});
