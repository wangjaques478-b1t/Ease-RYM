'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Search = require('../extension/lib/search.js');
test('song covers are filled in one batch, matched by ID, cached and leave search metadata unchanged', async () => {
  const input = [{ id: 901, name: 'first', album: { id: 50, name: 'album', picId: 109951168772760544 } },
    { id: 902, name: 'second', al: { id: 51, name: 'other' } }];
  let calls = 0;
  const options = { request: async url => {
    calls++;
    assert.deepEqual(JSON.parse(new URL(url).searchParams.get('c')), [{ id: '901' }, { id: '902' }]);
    return { status: 200, json: { code: 200, songs: [
      { id: 902, al: { picUrl: 'https://example.test/second.jpg' } },
      { id: 901, al: { picUrl: 'https://example.test/first.jpg' } }] } };
  } };
  const filled = await Search.withSongCovers(input, options);
  assert.equal(filled[0].album.picUrl, 'https://example.test/first.jpg');
  assert.equal(filled[1].album.picUrl, 'https://example.test/second.jpg');
  assert.equal(filled[0].name, 'first');
  assert.equal(filled[1].album.name, 'other');
  assert.equal(input[0].album.picUrl, undefined);
  assert.equal((await Search.withSongCovers(input, options))[0].album.picUrl, filled[0].album.picUrl);
  assert.equal(calls, 1);
});

test('songs with covers in either album shape require no detail request', async () => {
  const input = [{ id: 903, album: { picUrl: 'one' } }, { id: 904, album: {}, al: { picUrl: 'two' } },
    { id: 905, al: { blurPicUrl: 'three' } }];
  const result = await Search.withSongCovers(input, { request: async () => assert.fail('unexpected detail request') });
  assert.deepEqual(result.map(s => s.album.picUrl), ['one', 'two', 'three']);
});

test('missing or failed song details preserve results without retries or fake picId URLs', async () => {
  for (const reply of [null, { status: 429, json: { code: 429 } }, { status: 200, json: { code: 200, songs: [] } }]) {
    let calls = 0;
    const result = await Search.withSongCovers([{ id: 906, name: 'playable', album: { picId: 109951168772760544 } }], {
      request: async () => { calls++; if (!reply) throw new Error('timeout'); return reply; }
    });
    assert.equal(calls, 1);
    assert.equal(result[0].name, 'playable');
    assert.equal(result[0].album.picUrl, '');
  }
});
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ok = result => ({ status: 200, json: { code: 200, result } });
const freshSearch = () => {
  const context = vm.createContext({ module: { exports: {} }, URLSearchParams, setTimeout });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/lib/search.js'), 'utf8'), context);
  return context.module.exports;
};
const memoryStorage = () => {
  const data = {};
  return { data, get: async key => structuredClone({ [key]: data[key] }),
    set: async values => Object.assign(data, structuredClone(values)) };
};

test('risk responses stop fallback, preserve the actual code and block queued queries', async () => {
  for (const response of [
    ...[-460, -462, 405, 429, 503, 8821].map(code => ({ status: 200, json: { code } })),
    ...[403, 405, 429, 503].map(status => ({ status, json: null })),
  ]) {
    const client = freshSearch(), storage = memoryStorage();
    let calls = 0;
    const options = { scope: 'matrix', storage, now: () => 100000,
      request: async () => { calls++; return response; }, weapi: async () => { calls++; throw Error('no fallback'); } };
    const results = await Promise.allSettled([client.query('one', 1, 6, options), client.query('two', 10, 6, options)]);
    assert.equal(calls, 1);
    assert.ok(results.every(result => result.status === 'rejected' && result.reason.rateLimited));
    assert.equal(results[0].reason.code, response.json?.code ?? response.status);
    const restarted = freshSearch();
    await assert.rejects(restarted.query('three', 100, 6, options), err => err.rateLimited);
    assert.equal(calls, 1);
  }
});

test('auth, network, malformed and unexpected failures each use only one request', async () => {
  for (const response of [{status:401,json:null}, {status:200,json:{code:301}}, {networkError:true},
    {status:200,json:null}, {status:500,json:{code:500}}, {status:200,json:{code:200,result:{}}}]) {
    let calls = 0;
    await assert.rejects(Search.query('test',1,6,{request:async()=>{calls++;return response;},weapi:async()=>{calls++;}}));
    assert.equal(calls,1);
  }
  let calls = 0;
  await assert.rejects(Search.query('test',1,6,{request:async()=>{calls++;throw Error('timeout');},weapi:async()=>{calls++;}}));
  assert.equal(calls,1);
});

test('simultaneous identical searches coalesce and return independent results', async () => {
  const client = freshSearch(), storage = memoryStorage();
  let calls = 0;
  const options = {scope:'dedupe',storage,request:async()=>{calls++;await Promise.resolve();return ok({songs:[{id:1}]});}};
  const result = await Promise.all(Array.from({length:10},()=>client.query('same',1,6,options)));
  assert.equal(calls,1);
  result[0][0].id=99;
  assert.equal(result[1][0].id,1);
  const report=await client.diagnostic(options);
  assert.equal(report.diagnostic.coalesced,9);
});

test('positive and empty caches survive restart, expire separately and remain usable during cooldown', async () => {
  const storage=memoryStorage(); let time=100000, calls=0, response=ok({songs:[{id:1}]});
  const options={scope:'durable',storage,now:()=>time,sleep:async ms=>{time+=ms;},
    request:async()=>{calls++;return response;}};
  await freshSearch().query('found',1,6,options);
  response=ok({songCount:0});
  await freshSearch().query('empty',1,6,options);
  const afterEmpty=calls;
  const restarted=freshSearch();
  await restarted.query('found',1,6,options); await restarted.query('empty',1,6,options);
  assert.equal(calls,afterEmpty);
  time+=300001;
  await restarted.query('empty',1,6,options); assert.equal(calls,afterEmpty+1);
  response={status:200,json:{code:-462}};
  await assert.rejects(restarted.query('blocked',1,6,options));
  const afterBlock=calls;
  const again=freshSearch();
  const cached=await again.query('found',1,6,options);
  assert.equal(cached[0].id,1);assert.equal(calls,afterBlock);
  time+=86400001;
  response=ok({songs:[{id:2}]});
  assert.equal((await again.query('found',1,6,options))[0].id,2);
});

test('a working compatibility endpoint is remembered across restart', async () => {
  const storage=memoryStorage();let time=100000,legacy=0,encrypted=0;
  const options={scope:'preferred',storage,now:()=>time,sleep:async ms=>{time+=ms;},
    request:async()=>{legacy++;return {status:404,json:null};},
    weapi:async()=>{encrypted++;return ok({songs:[{id:1}]});}};
  await freshSearch().query('first',1,6,options);
  await freshSearch().query('second',1,6,options);
  assert.equal(legacy,1);assert.equal(encrypted,2);
});

test('diagnostics are bounded, persist first rejection and exclude queries, credentials and response text', async () => {
  const storage=memoryStorage(), client=freshSearch();let time=100000,calls=0;
  const options={scope:'privacy',storage,now:()=>time,sleep:async ms=>{time+=ms;},
    request:async()=>{calls++;return calls===42?{status:200,json:{code:-462,message:'SECRET_BODY'},text:'SECRET_COOKIE'}
      :ok({songs:[{id:1,name:'SECRET_SONG'}]});}};
  for(let n=0;n<41;n++)await client.query('SECRET_QUERY'+n,1,6,options);
  await assert.rejects(client.query('blocked',1,6,options));
  const report=await freshSearch().diagnostic(options);
  assert.equal(calls,42);assert.equal(report.diagnostic.events.length,40);
  assert.equal(report.diagnostic.firstRejected.requestNumber,42);
  assert.equal(report.diagnostic.lastRejected.code,-462);
  assert.doesNotMatch(JSON.stringify(report),/SECRET/);
});

test('cache size is bounded and local storage failure does not replay a successful request', async () => {
  const client=freshSearch(),storage=memoryStorage();let time=100000,calls=0;
  const options={scope:'bounded',storage,now:()=>time,sleep:async ms=>{time+=ms;},request:async()=>{calls++;return ok({songs:[{id:1}]});}};
  for(let n=0;n<205;n++)await client.query('song'+n,1,6,options);
  assert.equal(storage.data['ne_search_cache_v2:bounded'].length,200);
  const failing={...options,scope:'diskfail',storage:{get:async()=>{throw Error('disk');},set:async()=>{throw Error('disk');}}};
  assert.equal((await client.query('song',1,6,failing))[0].id,1);
  assert.equal(calls,206);
  assert.equal((await client.diagnostic(failing)).diagnostic.storageError,true);
});

test('server Retry-After is honored and diagnosis does not wait for an in-flight request', async () => {
  const client=freshSearch();let finish;
  const options={scope:'retryafter',now:()=>100000,request:()=>new Promise(resolve=>{finish=resolve;})};
  const pending=client.query('test',1,6,options);
  while(!finish) await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await client.diagnostic(options)).diagnostic.requests,1);
  finish({status:429,json:null,retryAfter:'600'});
  await assert.rejects(pending,err=>err.rateLimited&&err.retryAt===700000);
});

test('bridge diagnostic route is local-only and its cache adapter persists across reload', async () => {
  const directory=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ease-search-'));
  const code=fs.readFileSync(path.join(__dirname,'../server/server.js'),'utf8').split('\nloadCookies();\nloadCollected();')[0];
  const boot=()=>{
    const context=vm.createContext({require,__dirname:directory,process:{env:{}},console,URL,Buffer});
    vm.runInContext(code+'\nglobalThis.fixtureRoute=route;globalThis.fixtureStorage=searchStorage;',context);
    return context;
  };
  try {
    const first=boot();
    await first.fixtureStorage.set({'fixture':{until:123}});
    const second=boot();
    assert.equal((await second.fixtureStorage.get('fixture')).fixture.until,123);
    let output;
    await second.fixtureRoute({url:'/search/diagnostic',method:'GET',headers:{}},
      {writeHead(){},end(value){output=JSON.parse(value);}});
    assert.equal(output.ok,true);assert.equal(output.diagnostic.requests,0);
  } finally { fs.rmSync(directory,{recursive:true,force:true}); }
});

test('successful legacy search returns immediately without extra requests', async () => {
  let encrypted = 0;
  const items = await Search.query('test', 1, 6, { request: async () => ok({ songs: [{ id: 1 }] }),
    weapi: async () => { encrypted++; } });
  assert.equal(items[0].id, 1); assert.equal(encrypted, 0);
});

test('an unsupported legacy endpoint uses encrypted search while preserving song search parameters', async () => {
  let payload, endpoint;
  const items = await Search.query('White Christmas Bing Crosby', 1, 6, {
    request: async () => ({ status: 404, json: { code: 404 } }),
    weapi: async (path, data) => { endpoint = path; payload = data; return ok({ songs: [{ id: 1 }] }); },
  });
  assert.equal(items.length, 1); assert.equal(endpoint, '/search/get');
  assert.equal(payload.s, 'White Christmas Bing Crosby'); assert.equal(payload.type, 1);
});

test('confirmed empty searches stop without trying other endpoints', async () => {
  const calls = [];
  const items = await Search.query('Album', 10, 6, { request: async () => ok({ albumCount: 0 }),
    weapi: async path => { calls.push(path); return path === '/search/get' ? ok({ albums: [] }) : ok({ albums: [{ id: 8 }] }); } });
  assert.deepEqual(items, []); assert.deepEqual(calls, []);
});

test('all rejected or broken responses produce an error instead of a fake empty catalogue', async () => {
  const blocked = async () => ({ status: 200, json: { code: -462 } });
  await assert.rejects(Search.query('test',1,6,{ request:blocked,weapi:blocked }), /-462/);
  for (const result of [{ status: 200, json: null }, { status: 200, json: { code: 200, result: { songCount: null } } },
    { status: 200, json: { code: 200 } }, { networkError: true }]) {
    await assert.rejects(Search.query('test',1,6,{ request:async()=>result,weapi:async()=>result }));
  }
});

test('a confirmed zero-result response stays a legitimate empty result', async () => {
  assert.deepEqual(await Search.query('test',1,6,{ request:async()=>ok({songCount:0}),weapi:async()=>({networkError:true}) }), []);
});

test('pure and bridge search routes preserve all duet artists and report interface failures', async () => {
  for (const kind of ['pure','bridge']) {
    let blocked = false;
    const call = async () => blocked ? { status: 200, json: { code: 429 } } : ok({ songs: [{ id: 1, name: 'Song',
      ar: [{ name: 'First Artist' }, { name: 'Second Artist' }], al: { name: 'Album' } }] });
    const unthrottled = { ...Search, query: (q,t,l,options) => Search.query(q,t,l,{request:options.request,weapi:options.weapi}) };
    const context = vm.createContext({ self:{}, URL, console, Buffer,
      require: name => name === '../extension/lib/search.js' ? unthrottled : require(name), __dirname, process:{env:{}},
      NESearch:unthrottled, fixtureCall:call, chrome: {storage:{local:{}}} });
    const root = path.join(__dirname,'..');
    let send;
    if (kind === 'pure') {
      const code = fs.readFileSync(path.join(root,'extension/lib/netease.js'),'utf8');
      vm.runInContext(code.replace('  self.NEClient =','  request = weapi = fixtureCall; self.NEClient ='),context);
      send = url => context.self.NEClient.handle(url);
    } else {
      const code = fs.readFileSync(path.join(root,'server/server.js'),'utf8').split('\nloadCookies();\nloadCollected();')[0];
      vm.runInContext(code+'\nnetease = weapi = fixtureCall; globalThis.fixtureRoute = route;',context);
      send = async url => { let output; await context.fixtureRoute({url,method:'GET',headers:{}},{writeHead(){},end(value){output=JSON.parse(value);}});return output; };
    }
    const result = await send('/search/song?q=test');
    assert.equal(result.songs[0].artist,'First Artist / Second Artist');
    assert.deepEqual(Array.from(result.songs[0].artistNames),['First Artist','Second Artist']);
    blocked = true;
    // Bridge route exceptions are handled by the HTTP server wrapper in production.
    if (kind === 'bridge') await assert.rejects(send('/search/song?q=test'), /429/);
    else { const failed = await send('/search/song?q=test'); assert.equal(failed.ok,false); assert.match(failed.message,/429/); }
  }
});

test('405 stops fallback immediately and a shared cooldown blocks queued searches without network calls', async () => {
  let time = 1000000, requests = 0, fallback = 0;
  const store = {};
  const options = { scope: 'rate_fixture', now: () => time, sleep: async ms => { time += ms; },
    storage: { get: async key => ({[key]:store[key]}),set:async values=>Object.assign(store,values) },
    request:async()=>{requests++;return {status:200,json:{code:405}};},weapi:async()=>{fallback++;} };
  const results = await Promise.allSettled([Search.query('one',1,6,options),Search.query('two',1,6,options)]);
  assert.ok(results.every(item=>item.status==='rejected'&&item.reason.rateLimited));
  assert.equal(requests,1);assert.equal(fallback,0);
  assert.equal(store['ne_search_budget_v1:rate_fixture'].until,1060000);
  time += 60001;
  await assert.rejects(Search.query('three',1,6,options),error=>error.rateLimited&&error.retryAt===time+120000);
  assert.equal(requests,2);
});

test('shared request pacing serializes callers and successful metadata is cached without network repeats', async () => {
  let time = 2000000, active = 0, peak = 0;
  const starts = [];
  const options = {scope:'pace_fixture',now:()=>time,sleep:async ms=>{time+=ms;},
    request:async()=>{active++;peak=Math.max(peak,active);starts.push(time);await Promise.resolve();active--;return ok({songs:[{id:1}]});},weapi:async()=>{} };
  await Promise.all([Search.query('one',1,6,options),Search.query('two',1,6,options)]);
  await Search.query('one',1,6,options);
  assert.equal(peak,1);assert.equal(starts.length,2);assert.ok(starts[1]-starts[0]>=1500);
});

test('a persisted cooldown is honored by a fresh scope without sending a request', async () => {
  let requests = 0;
  await assert.rejects(Search.query('one',1,6,{scope:'restart_fixture',now:()=>1000000,
    storage:{get:async key=>({[key]:{until:1060000,nextAt:1001500,strikes:1}})},
    request:async()=>{requests++;},weapi:async()=>{requests++;}}),error=>error.rateLimited);
  assert.equal(requests,0);
});
