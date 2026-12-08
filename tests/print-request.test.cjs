const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const P=require('../extension/lib/collection-print.js');
globalThis.NECollectionPrint=P;const R=require('../extension/lib/print-request.js');
const url='https://rateyourmusic.com/collection_p/User/r3.5';
test('background print reader requires optional permission before any request',async()=>{
 let calls=0;await assert.rejects(R.read({url,browser:{permissions:{contains:async()=>false}},request:async()=>calls++}),/启用后台读取/);assert.equal(calls,0);
});
test('only canonical RYM print URLs may be read, never arbitrary hosts or album/account endpoints',async()=>{
 for(const url of ['https://rateyourmusic.com/release/album/a/b/','https://other.rateyourmusic.com/collection_p/User/r3.5','https://rateyourmusic.com.evil.test/collection_p/User/r3.5','https://rateyourmusic.com/collection_p/User/r3.5?secret=x','http://localhost/collection_p/User/r3.5']){
  await assert.rejects(R.read({url,browser:{permissions:{contains:async()=>true}},request:async()=>{throw Error('Must not fetch');}}),/只允许/);
 }
});
test('allowed read includes existing website session, forbids redirects, and returns HTML only to caller',async()=>{
 let called;const result=await R.read({url,browser:{permissions:{contains:async()=>true}},request:async(u,options)=>{called={u,options};return {ok:true,headers:{get:()=>null},text:async()=>'<table>safe inert document</table>'};}});
 assert.equal(result.ok,true);assert.equal(called.u,url);assert.equal(called.options.credentials,'include');assert.equal(called.options.redirect,'error');assert.equal(called.options.referrerPolicy,'no-referrer');
});
test('403, Retry-After, network errors, and oversized responses stay explicit',async()=>{
 const browser={permissions:{contains:async()=>true}};
 const denied=await R.read({url,browser,request:async()=>({ok:false,status:403,headers:{get:()=> '90'}})});
 assert.equal(denied.status,403);assert.equal(denied.retryAfterMs,90000);assert.match(denied.message,/HTML/);
 await assert.rejects(R.read({url,browser,request:async()=>{throw Error('transport detail');}}),/超时/);
 await assert.rejects(R.read({url,browser,request:async()=>({ok:true,headers:{get:()=> '16000000'}})}),/15 MB/);
});
test('webpages cannot invoke the background print fetch; the extension page can',async()=>{
 let listener,reads=0;const event={addListener(){}},ctx=vm.createContext({URL,URLSearchParams,AbortSignal,console,importScripts(){},
 NEPrintRequest:{read:async()=>{reads++;return {ok:true,html:'fixture'};}},
 chrome:{webRequest:{onHeadersReceived:event},runtime:{getURL:()=> 'chrome-extension://test/',onStartup:event,onInstalled:event,onMessage:{addListener:fn=>listener=fn}}}});
 vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../extension/background.js'),'utf8'),ctx);
 const send=from=>new Promise(resolve=>listener({type:'rymPrintFetch',url},{url:from},resolve));
 assert.equal((await send('https://rateyourmusic.com/')).ok,false);assert.equal(reads,0);
 assert.equal((await send('chrome-extension://test/ratings.html')).ok,true);assert.equal(reads,1);
});
test('an existing ordinary RYM tab is preferred, without opening or navigating any tab',async()=>{
 let injected,requests=0;const browser={permissions:{contains:async()=>true},tabs:{query:async()=>[
  {id:1,url:'https://evil.test/',active:true},{id:2,url:'https://rateyourmusic.com/genre/rock/',active:true},
  {id:3,url:'https://rateyourmusic.com/release/album/a/b/',discarded:true}]},scripting:{executeScript:async spec=>{injected=spec;return [{frameId:0,result:{ok:true,html:'print fixture',via:'rym-page'}}];}}};
 assert.equal((await R.context({browser})).available,true);
 const result=await R.read({url,browser,request:async()=>requests++});assert.equal(result.via,'rym-page');assert.equal(requests,0);
 assert.equal(injected.target.tabId,2);assert.deepEqual(injected.target.frameIds,[0]);assert.equal(injected.world,'ISOLATED');assert.deepEqual(injected.args,[url]);
 assert.equal(typeof injected.func,'function');
});
test('a challenge or 429 in the existing tab is not retried via another context',async()=>{
 for(const status of [403,429]){
 let requests=0;const browser={permissions:{contains:async()=>true},tabs:{query:async()=>[{id:1,url:'https://rateyourmusic.com/'}]},
 scripting:{executeScript:async()=>[{frameId:0,result:{ok:false,status,retryAfterMs:90000,via:'rym-page'}}]}};
 const result=await R.read({url,browser,request:async()=>requests++});assert.equal(result.status,status);assert.equal(requests,0);
 }
});
test('incognito, discarded, wrong-origin and navigated tabs are not used as page sessions',async()=>{
 let requests=0;const browser={permissions:{contains:async()=>true},tabs:{query:async()=>[{id:1,url:'https://rateyourmusic.com/',incognito:true},{id:2,url:'https://rateyourmusic.com/',discarded:true}]},
 scripting:{executeScript:async()=>{throw Error('Must not inject');}}};
 assert.equal((await R.context({browser})).available,false);
 await R.read({url,browser,request:async()=>{requests++;return {ok:true,headers:{get:()=>null},text:async()=> 'fixture'};}});assert.equal(requests,1);
});
test('injected page reader refuses wrong-origin navigation and never makes a request there',async()=>{
 let calls=0;const ctx=vm.createContext({URL,location:{origin:'https://evil.test'},fetch:async()=>calls++});
 const result=await vm.runInContext('('+R.readInPage.toString()+')('+JSON.stringify(url)+')',ctx);
 assert.equal(result.unavailable,true);assert.equal(calls,0);
});
