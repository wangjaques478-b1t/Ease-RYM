const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../extension/lib/itunes-catalog.js');
const J=require('../extension/lib/itunes-jobs.js');
const M=require('../extension/lib/manual-first-track.js');
function harness(reply){const data={},calls=[];const store={get:async k=>({[k]:data[k]}),set:async v=>Object.assign(data,structuredClone(v))};
 const make=()=>C.create({store,now:()=>10000,request:async url=>{const u=new URL(url);calls.push(u);return reply(u);}});return {data,calls,store,make,service:make()};}
const artist=(id,name)=>({artistId:id,artistName:name});
const album=(id,title,aid=7,name='A')=>({wrapperType:'collection',collectionId:id,collectionName:title,artistId:aid,artistName:name,releaseDate:'2001-01-01',trackCount:3});
const song=(id,title='Intro',n=1)=>({wrapperType:'track',kind:'song',collectionId:id,discNumber:1,trackNumber:n,trackName:title,artistName:'Singer'});

test('artist catalog recovers missing albums, batches six artists and twenty albums, preserves duplicate order',async()=>{
 const entries=Array.from({length:25},(_,i)=>({artist:'A'+i%7,title:'Album'+i}));entries.push(entries[0]);
 const h=harness(u=>{const entity=u.searchParams.get('entity'),ids=(u.searchParams.get('id')||'').split(',');
  if(entity==='musicArtist'){const n=Number(u.searchParams.get('term').slice(1));return {results:[artist(n+1,'A'+n)]};}
  if(entity==='album')return {results:entries.filter((e,i)=>i<25&&ids.includes(String(Number(e.artist.slice(1))+1))).map((e,i)=>album(entries.indexOf(e)+100,e.title,Number(e.artist.slice(1))+1,e.artist))};
  return {results:ids.map(id=>song(Number(id),'First'+id))};});
 const result=await h.service.lookupMany(entries,{useCache:false});
 assert.equal(result.paused,false);assert.equal(result.rows.filter(r=>r.state==='found').length,26);
 assert.equal(h.calls.filter(u=>u.searchParams.get('entity')==='musicArtist').length,7);
 assert.equal(h.calls.filter(u=>u.searchParams.get('entity')==='album').length,2);
 assert.equal(h.calls.filter(u=>u.searchParams.get('entity')==='song').length,2);
 assert.deepEqual(result.rows.map(r=>r.title),entries.map(e=>e.title));assert.equal(result.rows[0].result.title,result.rows[25].result.title);
 assert.ok(!Object.keys(h.data).some(k=>k.startsWith('ne_album_metadata_v1:')),'new first tracks require user review before cache writes');
});
test('directory caches survive workers, including collaboration credits with a different artist ID',async()=>{
 const h=harness(u=>{const entity=u.searchParams.get('entity');return {results:entity==='musicArtist'?[artist(7,'A and B')]:entity==='album'?[album(99,'Album',9,'A & B')]:[song(99)]};});
 assert.equal((await h.service.lookupMany([{artist:'A and B',title:'Album'}])).rows[0].state,'found');
 const count=h.calls.length;await h.make().lookupMany([{artist:'A and B',title:'Album'}]);assert.equal(h.calls.length,count+1);
 assert.equal(h.calls.at(-1).searchParams.get('entity'),'song');
});
test('same title artist aliases, release 0 and different first songs require explicit version selection',async()=>{
 const h=harness(u=>({results:u.searchParams.get('entity')==='musicArtist'?[artist(7,'Example Artist')]:u.searchParams.get('entity')==='album'?[album(10,'0',7,'Example Artist'),album(11,'0',7,'Example Artist')]:[song(10,'Live first'),song(11,'Studio first')]}));
 const r=await h.service.lookupMany([{artist:'別名 [Example Artist]',title:'0'}]);assert.equal(r.rows[0].state,'review');assert.equal(r.rows[0].result,undefined);assert.equal(r.rows[0].candidates.filter(c=>c.result).length,2);
});
test('wrong artists, live releases and missing first-track numbers never become found candidates',async()=>{
 const h=harness(u=>({results:u.searchParams.get('entity')==='musicArtist'?[artist(7,'A')]:u.searchParams.get('entity')==='album'?[album(1,'Album',8,'Wrong'),album(2,'Album (Live)'),album(3,'Exact')]:[song(3,'Later',2)]}));
 const r=await h.service.lookupMany([{artist:'A',title:'Album'},{artist:'A',title:'Exact'}]);assert.deepEqual(r.rows.map(x=>x.state),['unmatched','unmatched']);assert.ok(r.rows.every(x=>!x.result));
});
test('year suffix is reviewed, HTTP failures preserve pending rows and pause stops dispatch',async()=>{
 const h=harness(u=>({results:u.searchParams.get('entity')==='musicArtist'?[artist(7,'A')]:u.searchParams.get('entity')==='album'?[album(1,'Album 2012')]:[song(1)]}));
 assert.equal((await h.service.lookupMany([{artist:'A',title:'Album'}])).rows[0].state,'review');
 const failed=harness(()=>{throw Error('HTTP 429');});const r=await failed.service.lookupMany([{artist:'A',title:'Album'},{artist:'B',title:'Other'}]);
 assert.equal(r.paused,true);assert.equal(failed.calls.length,1);assert.ok(r.rows.every(x=>x.state==='pending'));
 const stopped=harness(()=>{throw Error('must not fetch');});const s=await stopped.service.lookupMany([{artist:'A',title:'Album'}],{stopped:()=>true});assert.equal(s.paused,true);assert.equal(stopped.calls.length,0);
});
test('pause after a completed track batch retains completed candidates and does not exclude unattempted rows',async()=>{
 const entries=Array.from({length:21},(_,i)=>({artist:'A',title:'Album'+i}));let stop=false;
 const h=harness(u=>({results:u.searchParams.get('entity')==='musicArtist'?[artist(7,'A')]:u.searchParams.get('entity')==='album'?entries.map((e,i)=>album(i+1,e.title)):u.searchParams.get('id').split(',').map(id=>song(Number(id)))}));
 const r=await h.service.lookupMany(entries,{stopped:()=>stop,onProgress:s=>{if(s.rows.filter(x=>x.state==='found').length===20)stop=true;}});
 assert.equal(r.paused,true);assert.equal(r.rows.filter(x=>x.state==='found').length,20);assert.equal(r.rows[20].state,'pending');
});
test('reviewed iTunes saves retain provenance and are reused without any request',async()=>{
 const h=harness(()=>{throw Error('no network');});
 await M.save([{matches:[{title:'Album',artist:'A'}],song:'Intro',songArtist:'Singer',networkResult:{provider:'iTunes',url:'https://music.apple.com/us/album/99',evidence:'disc 1 track 1'}}],h.store);
 const r=await h.service.lookupMany([{title:'Album',artist:'A'}]);assert.equal(r.rows[0].result.provider,'iTunes');assert.equal(r.rows[0].result.cached,true);assert.equal(h.calls.length,0);
});
test('representative mode uses ranked songs after artist/album checks, deduplicates queries and ignores old first-track cache',async()=>{
 const h=harness(u=>{assert.equal(u.searchParams.get('entity'),'song');assert.equal(u.pathname,'/search');return {results:[
  {...song(77,'Wrong artist'),collectionName:'Album',artistName:'Other'},
  {...song(88,'Wrong album'),collectionName:'Other',artistName:'A'},
  {...song(99,'Ranked representative',7),collectionName:'Album',artistName:'A'}]};});
 const firstKey=C.albumKey({artist:'A',title:'Album'});h.data[firstKey]={expires:999999,result:{title:'Old intro',artist:'A'}};
 const r=await h.service.lookupMany([{artist:'A',title:'Album'},{artist:'A',title:'Album'}],{mode:'representative'});
 assert.equal(h.calls.length,1);assert.equal(r.mode,'representative');assert.ok(r.rows.every(x=>x.state==='found'&&x.result.title==='Ranked representative'));
 assert.equal(r.rows[0].result.selection,'representative');assert.match(r.rows[0].result.evidence,/第 3 条/);
 assert.equal(h.data[firstKey].result.title,'Old intro');
});
test('representative fallback accepts an album song beyond track one, while first mode keeps its original rule',async()=>{
 const h=harness(u=>({results:u.pathname==='/search'&&u.searchParams.get('entity')==='song'?[]:u.searchParams.get('entity')==='musicArtist'?[artist(7,'A')]:u.searchParams.get('entity')==='album'?[album(99,'Album')]:[song(99,'Available song',4)]}));
 const r=await h.service.lookupMany([{artist:'A',title:'Album'}],{mode:'representative'});assert.equal(r.rows[0].state,'found');assert.equal(r.rows[0].result.title,'Available song');assert.match(r.rows[0].result.evidence,/备用代表曲/);
 const f=await h.make().lookupMany([{artist:'A',title:'Album'}],{mode:'first'});assert.equal(f.rows[0].state,'unmatched');
});
test('saving a representative never overwrites first-song or RYM release caches and can be reused separately',async()=>{
 const h=harness(()=>{throw Error('No network');});const entry={title:'Album',artist:'A',url:'https://rateyourmusic.com/release/album/a/album/'};
 h.data[C.albumKey(entry)]={expires:999999,result:{title:'Original intro',artist:'A'}};
 const rymKey='ne_rym_first_track_v1:'+entry.url;h.data[rymKey]={result:{title:'Original intro'}};
 await M.save([{matches:[entry],song:'Representative',songArtist:'A',networkResult:{provider:'iTunes',selection:'representative',url:'https://music.apple.com/us/album/99',evidence:'search rank 2'}}],h.store);
 assert.equal(h.data[C.albumKey(entry)].result.title,'Original intro');assert.equal(h.data[rymKey].result.title,'Original intro');
 const result=await h.service.lookupMany([entry],{mode:'representative'});assert.equal(result.rows[0].result.title,'Representative');assert.equal(result.rows[0].result.cached,true);assert.equal(h.calls.length,0);
});
test('pausing representative searches preserves completed rows and never excludes unattempted albums',async()=>{
 let stop=false;const h=harness(()=>({results:[{...song(99,'Ranked',9),collectionName:'Album',artistName:'A'}]}));
 const r=await h.service.lookupMany([{artist:'A',title:'Album'},{artist:'A',title:'Other'}],{mode:'representative',stopped:()=>stop,onProgress:s=>{if(s.completed===1)stop=true;}});
 assert.equal(r.paused,true);assert.equal(r.rows[0].state,'found');assert.equal(r.rows[1].state,'pending');assert.equal(h.calls.length,1);
});
test('jobs enforce permission and ownership, block duplicate running jobs and expose interrupted workers',async()=>{
 let finish,progress;const data={},session={get:async k=>({[k]:data[k]}),set:async v=>Object.assign(data,structuredClone(v)),remove:async k=>delete data[k]};
 const service=()=>({itunesMany:async(e,o)=>{progress=o;return new Promise(r=>finish=r);}});
 const j=J.create({service,session});const msg={type:'itunesStart',id:'a'.repeat(20),entries:[{artist:'A',title:'Album'}]};
 const denied=J.create({service,allowed:async()=>false});await assert.rejects(denied.handle(msg,'page'),/启用/);
 await j.handle(msg,'page');await assert.rejects(j.handle({...msg,id:'b'.repeat(20)},'other'),/进行中/);
 await assert.rejects(j.handle({type:'itunesStatus',id:msg.id},'other'),/没有对应/);
 await j.handle({type:'itunesStop',id:msg.id},'page');assert.equal(progress.stopped(),true);
 const afterRestart=J.create({service,session});const interrupted=await afterRestart.handle({type:'itunesStatus',id:msg.id},'page');assert.equal(interrupted.done,true);assert.equal(interrupted.report.paused,true);
 finish({ok:true,rows:[]});await new Promise(r=>setImmediate(r));assert.equal((await j.handle({type:'itunesStatus',id:msg.id},'page')).done,true);
});
