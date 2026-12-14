'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const library = require('../extension/lib/aoty-library.js');
const origin = 'https://www.albumoftheyear.org';
const album = id => ({type:'album',title:'Album '+id,artist:'Artist',position:id,url:origin+'/album/'+id+'-record.php'});
function setup(seed={}) {
  const data=structuredClone(seed), reads=[], writes=[], tails=new Map();
  const storage={get:async key=>{reads.push(key);return {[key]:structuredClone(data[key])}},
    set:async values=>{writes.push(values);Object.assign(data,structuredClone(values))}};
  Object.defineProperty(globalThis,'chrome',{configurable:true,value:{storage:{local:storage}}});
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin}});
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request(name,options,run){
    const task=(tails.get(name)||Promise.resolve()).catch(()=>{}).then(()=>{
      if(options.signal.aborted)throw Error('aborted');return run();
    });
    tails.set(name,task);return task;
  }}}});
  return {data,reads,writes,storage};
}
const setFetch=fetch=>Object.defineProperty(globalThis,'fetch',{configurable:true,value:fetch});

test('AOTY ignores old cooldown and start-gap records and never rewrites them',async()=>{
  const key='ne_aoty_cooldown_v1:'+origin;
  const f=setup({[key]:{until:Date.now()+900000,next:Date.now()+5000}});
  let calls=0;
  setFetch(async()=>{calls++;return new Response('',{status:403})});
  const service=library.lookup(()=>true);
  try {await assert.rejects(service.resolve(album(1)),e=>e.status===403&&!e.batchPaused)} finally {service.dispose()}
  assert.equal(calls,1);
  assert.equal(f.reads.includes(key),false);
  assert.equal(f.writes.length,0);
});

test('AOTY 403 and 429 failures do not cool down later requests or immediate retries',async()=>{
  const f=setup();let calls=0;
  setFetch(async()=>{calls++;return new Response('',{status:calls===1?403:429,headers:{'Retry-After':'900'}})});
  const service=library.lookup(()=>true);
  try {
    for(const id of [1,2,1])await assert.rejects(service.resolve(album(id)),e=>!e.batchPaused&&e.url===album(id).url);
  } finally {service.dispose()}
  assert.equal(calls,3);assert.equal(f.writes.length,0);
});

test('AOTY different albums start concurrently while duplicate resolutions share their work',async()=>{
  setup();const started=[],rejects=[];
  setFetch(url=>new Promise((_,reject)=>{started.push(url);rejects.push(reject)}));
  const service=library.lookup(()=>true);
  const tasks=[service.resolve(album(1)),service.resolve(album(1)),service.resolve(album(2))];
  const finished=Promise.allSettled(tasks);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(started,[album(1).url,album(2).url]);
  for(const reject of rejects)reject(Error('network failure'));
  const results=await finished;
  assert.ok(results.every(r=>r.status==='rejected'&&!r.reason.batchPaused));
  service.dispose();
});

test('AOTY waiting on the same album reuses newly written cache without fetching',async()=>{
  const f=setup();let release,called=false;
  globalThis.navigator.locks.request=async(name,options,run)=>{await new Promise(resolve=>{release=resolve});return run()};
  setFetch(async()=>{called=true;throw Error('unexpected request')});
  const service=library.lookup(()=>true),task=service.resolve(album(1));
  await new Promise(resolve=>setImmediate(resolve));
  f.data['ne_aoty_first_track_v1:1']={expires:Date.now()+60000,result:{title:'Intro',artist:'Artist'}};
  release();assert.equal((await task).title,'Intro');assert.equal(called,false);service.dispose();
});

test('AOTY cache storage failure does not block network reads',async()=>{
  const f=setup();f.storage.get=async()=>{throw Error('storage unavailable')};
  let calls=0;setFetch(async()=>{calls++;return new Response('',{status:404})});
  const service=library.lookup(()=>true);
  try {await assert.rejects(service.resolve(album(1)),e=>e.status===404&&!e.batchPaused)} finally {service.dispose()}
  assert.equal(calls,1);
});

test('AOTY dispose aborts running requests and rejects further resolutions',async()=>{
  setup();let calls=0;
  setFetch((url,options)=>new Promise((_,reject)=>{calls++;options.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true})}));
  const service=library.lookup(()=>true),task=service.resolve(album(1));
  const rejected=assert.rejects(task,/清单已关闭/);
  await new Promise(resolve=>setImmediate(resolve));service.dispose();await rejected;
  await assert.rejects(service.resolve(album(2)),/清单已关闭/);assert.equal(calls,1);
});

test('AOTY per-item HTTP failures finish the whole batch and remain explicitly retryable',async()=>{
  setup();let calls=0;setFetch(async()=>{calls++;return new Response('',{status:403})});
  const UI=require('../extension/lib/list-import-ui.js'),Model=require('../extension/lib/list-import.js');
  const entries=Array.from({length:20},(_,i)=>album(i+1)),lookup=library.lookup(()=>true);
  const view=UI.create({doc:{querySelector:()=>null},url:origin+'/list/1-test/',active:()=>true,render(){},
    model:{...library.model,canonical:x=>x,parse:()=>({entries}),migration:Model.migration},
    albumKey:library.keyOf,lookupAlbum:lookup.resolve});
  try {
    await view.generateMigration();const m=view.state.migration;
    assert.equal(calls,20);assert.equal(m.failures.length,20);assert.equal(m.blocked,null);
    assert.equal(m.pendingTotal,0);assert.equal(m.ready,false);
    await view.retryFailed();assert.equal(calls,40);
  } finally {lookup.dispose()}
});
