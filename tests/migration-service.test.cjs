'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Service = require('../extension/lib/migration-service.js');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const body = { requestId: 'fixture_migrate_0001', name: '冬の List', text: 'Song (Live) - A / B\nAnother - C',
  source: 'https://rateyourmusic.com/list/user/test/?_wl_challenge_response=secret', userId: 7, confirmDefaultVisibility: true };
const ok = data => ({ status: 200, json: { code: 200, data } });
test('rating Collection is a valid text-migration source, while unrelated or credentialed URLs are rejected',async()=>{
  const h=fixture();
  const result=await h.submit({...body,source:'https://rateyourmusic.com/collection/me/r0.5-5.0?secret=value'});
  assert.equal(result.source,'https://rateyourmusic.com/collection/me/r0.5-5.0');assert.equal(h.calls.length,1);
  for(const source of ['https://evil.test/collection/me/rym','https://rateyourmusic.com/collection/me/other',
    'https://user:pass@rateyourmusic.com/collection/me/rym']){
    const bad=fixture();await assert.rejects(bad.submit({...body,source}),/无效/);assert.equal(bad.calls.length,0);
  }
});
let serial = 0;
function fixture(options = {}) {
  const data = {}, calls = [], h = { owner: 7 };
  const config = { scope: 'migrate_test_' + ++serial, account: async () => h.owner ? { userId: h.owner } : null,
    store: { get: async key => structuredClone(data[key]), set: async (key, job) => {
      if (options.save) options.save(job); data[key] = structuredClone(job);
    } },
    call: async (path, payload) => {
      calls.push({ path, payload });
      if (options.call) return options.call(path, payload);
      if (path.endsWith('/create')) return ok({ taskId: '123456' });
      if (path.endsWith('/status/v2')) return ok([{ taskId: '123456', status: 2, progress: 50, successCount: 1 }]);
      throw new Error('Unexpected endpoint');
    },
  };
  return Object.assign(h, Service.create(config), { data, calls, restart: () => Service.create(config) });
}

test('bulk migration sends one text task in the upstream format, persisting intent before network', async () => {
  let h;
  h = fixture({ call: (path, payload) => {
    assert.equal(Object.values(h.data)[0].status, 'submitting');
    return ok({ taskId: '123456' });
  } });
  const result = await h.submit(body);
  assert.equal(result.status, 'submitted'); assert.equal(result.taskId, '123456');
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].path, '/playlist/import/name/task/create');
  const payload = h.calls[0].payload;
  assert.equal(payload.importStarPlaylist, false); assert.equal(payload.playlistName, body.name);
  assert.deepEqual(JSON.parse(payload.songs), [{ name: body.name, type: '', url: encodeURI('rpc://playlist/import?text=' + body.text) }]);
  assert.equal(JSON.stringify(h.data).includes('secret'), false);
  assert.equal(JSON.stringify(h.calls).includes('/search'), false);
});

test('concurrent submits and worker restart never create twice for the same request ID', async () => {
  const h = fixture(); await Promise.all([h.submit(body), h.submit(body)]);
  assert.equal((await h.restart().submit(body)).taskId, '123456'); assert.equal(h.calls.length, 1);
  await assert.rejects(h.submit({ ...body, name: 'Changed' }), /不能修改/);
});

test('network ambiguity, HTML and missing task IDs become durable uncertainty without automatic retries', async () => {
  for (const call of [() => { throw new Error('timeout'); }, () => ({ networkError: true }),
    () => ({ status: 200, json: null }), () => ok({}), () => ({ status: 500, json: { code: 500 } })]) {
    const h = fixture({ call });
    assert.equal((await h.submit(body)).status, 'uncertain');
    await h.restart().submit(body); await h.restart().status(body.requestId);
    assert.equal(h.calls.length, 1);
  }
});

test('a saved submitting intent after a crash is not replayed', async () => {
  const h = fixture();
  await h.submit(body);
  Object.values(h.data)[0].status = 'submitting'; delete Object.values(h.data)[0].taskId;
  assert.equal((await h.restart().submit(body)).status, 'submitting'); assert.equal(h.calls.length, 1);
});

test('failure to persist intent prevents sending any mutation', async () => {
  const h = fixture({ save: () => { throw new Error('Disk full'); } });
  await assert.rejects(h.submit(body), /Disk full/); assert.equal(h.calls.length, 0);
});

test('invalid bodies, absent login and account switches cannot submit or query other accounts', async () => {
  for (const invalid of [{ confirmDefaultVisibility: false }, { text: '' }, { text: 'x'.repeat(200001) },
    { text: Array(1002).fill('x').join('\n') }, { source: 'https://evil.example/list/a/b/' },
    { name: 'x'.repeat(121) }, { requestId: '../bad' }, { userId: 8 }]) {
    const h = fixture(); await assert.rejects(h.submit({ ...body, ...invalid })); assert.equal(h.calls.length, 0);
  }
  const h = fixture(); h.owner = null; await assert.rejects(h.submit(body), /连接/);
  h.owner = 7; await h.submit(body); h.owner = 8;
  await assert.rejects(h.status(body.requestId), /账号已变化/); assert.equal(h.calls.length, 1);
});

test('business rejection is explicit and a reused token still cannot replay creation', async () => {
  const h = fixture({ call: () => ({ status: 200, json: { code: 405 } }) });
  const result = await h.submit(body); assert.equal(result.status, 'rejected'); assert.match(result.message, /405/);
  await h.submit(body); assert.equal(h.calls.length, 1);
});

test('unknown numeric status is shown as received, never as verified complete; raw private fields are discarded', async () => {
  const h = fixture(); await h.submit(body);
  const result = await h.status(body.requestId);
  assert.equal(h.calls[1].path, '/playlist/import/task/status/v2');
  assert.equal(h.calls[1].payload.taskIds, '["123456"]');
  assert.equal(result.status, 'observed'); assert.ok(result.details.includes('status: 2')); assert.equal(result.complete, undefined);
  assert.deepEqual(Service.observe([{ taskId: '123456', status: 99, cookie: 'private' }, { taskId: 'other', message: 'other task' }], '123456'),
    { playlistId: null, details: ['taskId: 123456', 'status: 99'] });
  assert.deepEqual(Service.observe([{ taskId: '999', status: 1 }], '123456').details, []);
});

test('empty status response stays readable and a failed status query retains the submitted task', async () => {
  let fail = false;
  const h = fixture({ call: path => path.endsWith('/create') ? ok({ taskId: '123456' })
    : fail ? ({ status: 200, json: { code: 301 } }) : ok([]) });
  await h.submit(body); assert.match((await h.status(body.requestId)).message, /尚未返回/);
  fail = true; await assert.rejects(h.status(body.requestId), /查询迁移进度失败/);
  assert.equal(Object.values(h.data)[0].taskId, '123456');
  assert.equal(h.calls.filter(item => item.path.endsWith('/create')).length, 1);
});

test('playlist links are checked against ownership and show actual count without asserting full match', async () => {
  let owner = 7, detailFails = false;
  const h = fixture({ call: path => {
    if (path.endsWith('/create')) return ok({ taskId: '123456' });
    if (path.endsWith('/status/v2')) return ok({ '123456': { taskId: '123456', playlistId: '999', successCount: 1 } });
    if (detailFails) throw new Error('timeout');
    return { status: 200, json: { code: 200, playlist: { id: '999', creator: { userId: owner }, trackCount: 1 } } };
  } });
  await h.submit(body); let result = await h.status(body.requestId);
  assert.equal(result.playlistId, '999'); assert.equal(result.trackCount, 1); assert.equal(result.complete, undefined);
  owner = 8; result = await h.status(body.requestId); assert.equal(result.playlistId, null); assert.equal(result.trackCount, null);
  owner = 7; detailFails = true; result = await h.status(body.requestId); assert.equal(result.playlistId, null);
});

test('uncertain creation can attach a known task ID, while nonexistent IDs cannot overwrite it', async () => {
  let valid = false;
  const h = fixture({ call: path => path.endsWith('/create') ? ok({}) : ok(valid ? [{ taskId: '123456', status: 1 }] : []) });
  await h.submit(body);
  await assert.rejects(h.attach({ requestId: body.requestId, taskId: '123456' }), /未读取到/);
  assert.equal(Object.values(h.data)[0].taskId, undefined);
  valid = true; assert.equal((await h.attach({ requestId: body.requestId, taskId: '123456' })).taskId, '123456');
  await assert.rejects(h.attach({ requestId: body.requestId, taskId: '555' }), /不能更换/);
});

test('pure and bridge route through the same service, require POST, and persist task IDs', async () => {
  for (const kind of ['pure', 'bridge']) {
    const data = {}, files = {}, calls = [];
    const fixtureCall = async (path, payload) => { calls.push({ path, payload }); return ok(path.endsWith('/create') ? { taskId: '123456' } : [{ taskId: '123456', status: 1 }]); };
    const fakeFs = { existsSync: key => key in files, readFileSync: key => files[key], writeFileSync: (key, value) => { files[key] = value; },
      renameSync: (a,b) => { files[b] = files[a]; delete files[a]; } };
    const context = vm.createContext({ self: {}, URL, Buffer, console, __dirname, process: { env: {} },
      require: name => name === 'fs' ? fakeFs : require(name), fixtureCall, NEMigrationService: Service,
      chrome: { storage: { local: { get: async key => ({ [key]: structuredClone(data[key]) }), set: async value => Object.assign(data, structuredClone(value)) } } },
    });
    const root = path.join(__dirname, '..'); let send;
    if (kind === 'pure') {
      const source = fs.readFileSync(path.join(root, 'extension/lib/netease.js'), 'utf8');
      vm.runInContext(source.replace('  self.NEClient =', 'fetchProfile = async () => ({userId:7}); getJar = async () => ({}); weapi = fixtureCall; self.NEClient ='), context);
      send = (url, method = 'GET', body) => context.self.NEClient.handle(url, { method, body });
    } else {
      const source = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8').split('\nloadCookies();\nloadCollected();')[0];
      vm.runInContext(source + '\nfetchProfile = async () => ({userId:7}); weapi = fixtureCall; globalThis.fixtureRoute = route;', context);
      send = async (url, method = 'GET', body) => {
        let result;
        await context.fixtureRoute({ url, method, headers: { 'content-type': 'application/json' }, on(event, fn) {
          if (event === 'data') fn(JSON.stringify(body || {})); if (event === 'end') fn();
        } }, { writeHead() {}, end(value) { result = JSON.parse(value); } });
        return result;
      };
    }
    assert.equal((await send('/playlist/migrate/submit')).ok, false); assert.equal(calls.length, 0);
    assert.equal((await send('/playlist/migrate/submit', 'POST', body)).taskId, '123456');
    assert.equal((await send('/playlist/migrate/status?requestId=' + body.requestId)).status, 'observed');
    assert.equal((await send('/playlist/migrate/submit', 'POST', body)).taskId, '123456');
    assert.equal(calls.filter(item => item.path.endsWith('/create')).length, 1);
  }
});
