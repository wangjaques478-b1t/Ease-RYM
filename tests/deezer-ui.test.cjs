const {test}=require('node:test'),assert=require('node:assert/strict');
const UI=require('../extension/lib/album-songs-ui.js'),Jobs=require('../extension/lib/album-songs-jobs.js');
const fs=require('node:fs');
test('reviewed Deezer cache is separate and saving validates source and duplicate edits atomically',async()=>{
 const data={old:{title:'Keep'},'ne_album_metadata_v1:["album","a"]':{result:{title:'Old first'}}};let writes=0;
 const storage={get:async keys=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async values=>{writes++;Object.assign(data,values);}};
 const entry={title:'Album',artist:'A',url:'https://rateyourmusic.com/release/album/a/album/'};
 const row={entry,song:'Chosen',result:{provider:'Deezer',title:'Chosen',artist:'A',album:'Album',url:'https://www.deezer.com/album/99',trackUrl:'https://www.deezer.com/track/1'}};
 await assert.rejects(UI.saveReviewed([row],storage,async()=>{throw Error('账号变化');}),/账号/);assert.equal(writes,0);
 await assert.rejects(UI.saveReviewed([row,{...row,song:'Conflict'}],storage),/重复行/);assert.equal(writes,0);
 await assert.rejects(UI.saveReviewed([{...row,result:{...row.result,url:'https://evil.test/99'}}],storage),/来源无效/);
 assert.equal(await UI.saveReviewed([row,row],storage),1);assert.equal(writes,1);assert.equal(data.old.title,'Keep');assert.equal(data['ne_album_metadata_v1:["album","a"]'].result.title,'Old first');
 assert.equal(data['ne_rym_first_track_v1:'+entry.url],undefined);assert.equal((await UI.cachedMany(storage,[entry]))[0].title,'Chosen');
});
test('jobs enforce origin owner, single running batch, pause and interrupted-worker status',async()=>{
 let finish,opts;const data={},session={get:async k=>({[k]:data[k]}),set:async v=>Object.assign(data,structuredClone(v)),remove:async k=>delete data[k]};
 const service=()=>({lookupMany:async(entries,options)=>{opts=options;return new Promise(r=>finish=r);}});
 const jobs=Jobs.create({service,session}),msg={type:'albumSongsStart',id:'a'.repeat(20),entries:[{title:'Album',artist:'A'}]};
 assert.equal((await jobs.handle(msg,'page')).protocolVersion,3);
 await assert.rejects(jobs.handle({...msg,id:'b'.repeat(20)},'other'),/进行中/);
 await assert.rejects(jobs.handle({type:'albumSongsStatus',id:msg.id},'other'),/没有对应/);
 await jobs.handle({type:'albumSongsStop',id:msg.id},'page');assert.equal(opts.stopped(),true);
 const reboot=Jobs.create({service,session});const r=await reboot.handle({type:'albumSongsStatus',id:msg.id},'page');assert.equal(r.done,true);assert.equal(r.report.paused,true);assert.equal(r.report.provider,'Deezer');
 finish({ok:true,provider:'Deezer',rows:[]});await new Promise(r=>setImmediate(r));assert.equal((await jobs.handle({type:'albumSongsStatus',id:msg.id},'page')).done,true);
});
test('Deezer representative queries retain permissions while List ships its RYM first-track reader',async()=>{
 const manifest=require('../extension/manifest.json'),popup=fs.readFileSync(require('node:path').join(__dirname,'../extension/popup.html'),'utf8');
 assert.ok(manifest.optional_host_permissions.includes('https://api.deezer.com/*'));
 assert.ok(!manifest.optional_host_permissions.some(u=>/spotify|tavily|itunes|musicbrainz/.test(u)));
 assert.ok(!popup.includes('spotify-client-id')&&!popup.includes('tavily-key')&&!popup.includes('iTunes'));
 assert.ok(manifest.content_scripts[0].js.includes('lib/album-songs-ui.js'));
 assert.ok(!manifest.content_scripts[0].js.some(n=>/itunes|manual-first/.test(n)));
 assert.ok(manifest.content_scripts[0].js.includes('lib/rym-first-track.js'));
 const {isRetiredMetadata}=await import('../scripts/lib/retired-metadata.mjs');
 for(const name of ['lib/spotify.js','lib/tavily.js','lib/itunes-catalog.js','lib/manual-first-track.js','spotify-test.html'])assert.equal(isRetiredMetadata(name),true);
 assert.equal(isRetiredMetadata('lib/deezer.js'),false);
 assert.equal(isRetiredMetadata('lib/rym-first-track.js'),false);
});
