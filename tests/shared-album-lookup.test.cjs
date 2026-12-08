const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../extension/content.js'),'utf8');
const helper=source.slice(source.indexOf('  function createAlbumLookup('),source.indexOf('  function openSyncView()'));
test('list and rating share the Deezer-only representative route and reviewed cache without fetching RYM albums',async()=>{
 const calls=[];let active=true;
 const context=vm.createContext({AbortController,setTimeout,clearTimeout,location:{href:'https://rateyourmusic.com/list/user/test/'},chrome:{storage:{local:{}}},
  NEAlbumSongsUI:{cachedMany:async(store,entries)=>entries.map(()=>({provider:'Deezer',cached:true}))},
  bridge:async path=>{calls.push(path);return {ok:true,found:true,title:'Representative',artist:'A',provider:'Deezer'};},fetch:()=>{throw Error('No RYM album request');}});
 vm.runInContext(helper,context);const lookup=context.createAlbumLookup(()=>active);
 assert.equal((await lookup.resolve({title:'Album',artist:'A'})).provider,'Deezer');assert.match(calls[0],/^\/metadata\/album-representative\?/);
 assert.equal((await lookup.cachedMany([{}]))[0].provider,'Deezer');active=false;assert.throws(()=>lookup.resolve({title:'Album',artist:'A'}),/面板已关闭/);
});
