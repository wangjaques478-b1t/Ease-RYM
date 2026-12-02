'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../extension/lib/list-import-service.js');
const model = require('../extension/lib/list-import.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = 'https://rateyourmusic.com/list/MarilynRoxie/sonemic-selects-christmas-music/';
const spec = { jobId: 'fixture_import_0001', userId: 7, name: 'Christmas Music', privacy: 10, source, ids: ['1','2','3'] };
test('migration text preserves Unicode, versions, original order and repeats, with no metadata or numbering', () => {
  const song = { type: 'song', title: '  星\nの歌 (Live) ', artist: ' A\t/ B ', position: 1 };
  const result = model.migration([song, { ...song, position: 2 },
    { type: 'album', title: 'Album', artist: 'A', position: 3 },
    { type: 'unsupported', title: 'Artist', position: 4 },
    { type: 'song', title: 'No artist', artist: '', position: 5 }]);
  assert.equal(result.text, '星 の歌 (Live) - A / B\n星 の歌 (Live) - A / B');
  assert.equal(result.count, 2); assert.deepEqual(result.excluded.map(item => item.position), [3,4,5]);
  assert.equal(model.migration([]).text, '');
});
let scopeNo = 0;
const ok = data => ({ status: 200, json: { code: 200, ...data } });
function harness(options = {}) {
  const data = options.data || {}, calls = [], events = [];
  const h = { owner: 7, ids: [], creates: 0, calls, events, data, playlistId: '9', name: spec.name };
  const store = { get: async key => structuredClone(data[key]), set: async (key, value) => {
    if (options.save) options.save(value);
    data[key] = structuredClone(value); events.push(value.status);
  } };
  const call = async (pathname, payload) => {
    calls.push({ pathname, payload });
    if (pathname === '/playlist/create') {
      h.creates++; events.push('HTTP:create'); h.name = payload.name;
      if (options.create) return options.create(h);
      return ok({ playlist: { id: h.playlistId } });
    }
    if (pathname === '/v3/playlist/detail') return ok({ playlist: { id: h.playlistId, creator: { userId: h.owner }, name: h.name,
      trackCount: h.ids.length, trackIds: h.ids.map(id => ({ id })) } });
    if (options.manipulate) return options.manipulate(h, payload);
    const ids = JSON.parse(payload.trackIds);
    h.ids = payload.op === 'update' ? ids : [...ids, ...h.ids];
    return ok({});
  };
  const config = { account: async () => ({ userId: h.owner }), call, store, scope: 'fixture_' + ++scopeNo };
  Object.assign(h, create(config));
  h.restart = () => create(config);
  return h;
}
async function finish(h) {
  let result;
  for (let i = 0; i < 20; i++) {
    result = await h.step(spec.jobId);
    if (result.complete || result.status === 'paused' || result.status === 'create-uncertain') break;
  }
  return result;
}

test('canonical list URLs strip challenge credentials; pagination stays within the same list', () => {
  assert.equal(model.canonical(source + '?_wl_challenge_id=secret#x'), source);
  assert.equal(model.safePage(source + '2/?_wl_challenge_response=secret', source), source + '2/');
  assert.equal(model.safePage(source + '?page=2&tracking=secret', source), source + '?page=2');
  assert.throws(() => model.safePage('https://evil.example/list/MarilynRoxie/sonemic-selects-christmas-music/2/', source));
  assert.throws(() => model.safePage('/list/other/list/2/', source));
});

test('user preference selects the first search result for songs and albums regardless of alternate versions', () => {
  const entry = { title: 'Example', artist: 'Björk' };
  assert.equal(model.choose(entry, [{ id: 1, name: 'Example', artist: 'Other' }]), '1');
  assert.equal(model.choose(entry, [{ id: 2, name: 'Example', artist: 'Bjork' }]), '2');
  assert.equal(model.choose(entry, [{ id: 2, name: 'Example', artist: 'Bjork' }, { id: 3, name: 'Example', artist: 'Bjork' }]), '2');
  assert.equal(model.choose(entry, [{ id: 4, name: 'Example (Live)', artist: 'Bjork' }]), '4');
  assert.equal(model.choose({ ...entry, artist: '' }, [{ id: 2, name: 'Example', artist: 'Bjork' }]), '2');
  assert.equal(model.choose({ ...entry, type: 'album' }, [{ id: 9 }, { id: 10 }]), '9');
  assert.equal(model.choose(entry, []), '');
});

test('album groups flatten in list and track order, keeping the first occurrence of repeated tracks', () => {
  assert.deepEqual(model.flatten([['3','2'], ['1'], ['2','4']]), { ids: ['3','2','1','4'], duplicates: 1 });
  assert.throws(() => model.flatten([['1', 'bad']]));
});

test('preparing is read-only, durable, strips challenge parameters, and is idempotent for the same token', async () => {
  const h = harness(); const body = { ...spec, source: source + '?_wl_challenge_response=secret', ids: ['1','2','1'] };
  const result = await h.prepare(body);
  assert.equal(result.total, 2); assert.equal(result.duplicates, 1); assert.equal(result.status, 'ready');
  assert.equal(result.source, source); assert.equal(h.calls.length, 0);
  assert.equal((await h.prepare(body)).jobId, spec.jobId);
  await assert.rejects(h.prepare({ ...body, name: 'Changed' }), /不能/);
  assert.equal(JSON.stringify(h.data).includes('secret'), false);
});

test('invalid import plans, excessive lengths and non-RYM sources fail without calls or persisted jobs', async () => {
  for (const body of [{ ...spec, ids: [] }, { ...spec, ids: ['0'] }, { ...spec, ids: Array(10001).fill('1') },
    { ...spec, privacy: 8 }, { ...spec, name: 'x'.repeat(121) }, { ...spec, jobId: '../x' }, { ...spec, source: 'https://evil.example/list/a/b/' }]) {
    const h = harness(); await assert.rejects(h.prepare(body)); assert.equal(h.calls.length, 0); assert.deepEqual(h.data, {});
  }
});

test('creation intent is persisted before the network write; concurrent clicks create once', async () => {
  const h = harness(); await h.prepare(spec);
  await Promise.all([h.step(spec.jobId), h.step(spec.jobId)]);
  assert.equal(h.creates, 1); assert.ok(h.events.indexOf('creating') < h.events.indexOf('HTTP:create'));
  assert.equal((await h.status(spec.jobId)).playlistId, '9');
});

test('multi-batch import restores exact order after newest-at-head additions, then verifies before success', async () => {
  const h = harness(); const ids = Array.from({ length: 251 }, (_, i) => String(i + 1));
  await h.prepare({ ...spec, ids });
  await h.step(spec.jobId); await h.step(spec.jobId); await h.step(spec.jobId);
  assert.equal(h.calls.filter(call => call.payload.op === 'add').length, 2);
  assert.notDeepEqual(h.ids, ids);
  const ordering = await h.step(spec.jobId);
  assert.equal(ordering.status, 'verifying'); assert.equal(ordering.complete, false);
  const result = await h.step(spec.jobId); assert.equal(result.complete, true); assert.deepEqual(h.ids, ids);
  assert.equal(h.creates, 1);
});

test('network-ambiguous creation never repeats and can bind the already-created owned playlist', async () => {
  const h = harness({ create: () => ({ networkError: true }) }); await h.prepare(spec);
  assert.equal((await h.step(spec.jobId)).status, 'create-uncertain');
  await h.step(spec.jobId); assert.equal(h.creates, 1);
  const restarted = h.restart(); assert.equal((await restarted.step(spec.jobId)).status, 'create-uncertain');
  await restarted.attach({ jobId: spec.jobId, playlistId: '9' });
  const result = await finish(h); assert.equal(result.complete, true); assert.equal(h.creates, 1);
});

test('worker restart with a persisted creating marker never replays creation', async () => {
  const h = harness(); await h.prepare(spec);
  h.data['ne_list_import_job_v1:' + spec.jobId].status = 'creating';
  assert.equal((await h.restart().step(spec.jobId)).status, 'creating'); assert.equal(h.creates, 0);
});

test('unconfirmed track writes pause; resume reads the real playlist and skips already-added tracks', async () => {
  let fail = true;
  const h = harness({ manipulate: (h, payload) => {
    h.ids = JSON.parse(payload.trackIds);
    if (fail) { fail = false; return { networkError: true }; }
    return ok({});
  } });
  await h.prepare(spec); await h.step(spec.jobId);
  assert.equal((await h.step(spec.jobId)).status, 'paused');
  assert.equal((await h.restart().step(spec.jobId)).complete, true);
  assert.equal(h.calls.filter(call => call.payload.op === 'add').length, 1);
});

test('account changes, ownership mismatches and unrelated playlist tracks stop further writes', async () => {
  const h = harness(); await h.prepare(spec); await h.step(spec.jobId);
  h.owner = 8; await assert.rejects(h.step(spec.jobId), /账号/);
  h.owner = 7; h.ids = ['999'];
  const result = await h.step(spec.jobId); assert.equal(result.status, 'paused');
  assert.match(result.message, /之外/); assert.equal(h.calls.filter(call => call.payload.op).length, 0);
});

test('binding rejects wrong names, non-owned playlists and preexisting unrelated tracks', async () => {
  for (const mutate of [h => { h.name = 'Other'; }, h => { h.owner = 8; }, h => { h.ids = ['999']; }]) {
    const h = harness({ create: () => ({ networkError: true }) }); await h.prepare(spec); await h.step(spec.jobId);
    mutate(h); await assert.rejects(h.attach({ jobId: spec.jobId, playlistId: '9' }));
  }
});

test('an accepted order update with wrong readback never reports successful completion', async () => {
  const h = harness({ manipulate: (h, payload) => {
    if (payload.op === 'add') h.ids = JSON.parse(payload.trackIds).reverse();
    return ok({});
  } });
  await h.prepare(spec); await h.step(spec.jobId); await h.step(spec.jobId);
  assert.equal((await h.step(spec.jobId)).status, 'verifying');
  const result = await h.step(spec.jobId); assert.equal(result.complete, false); assert.equal(result.status, 'paused');
});

test('an acknowledged batch with incomplete readback pauses instead of repeatedly adding it', async () => {
  const h = harness({ manipulate: h => { h.ids = ['1']; return ok({}); } });
  await h.prepare(spec); await h.step(spec.jobId);
  assert.equal((await h.step(spec.jobId)).status, 'checking');
  const result = await h.step(spec.jobId);
  assert.equal(result.status, 'paused'); assert.equal(result.complete, false);
  assert.equal(h.calls.filter(call => call.payload.op === 'add').length, 1);
});

test('a completed import can be revisited without creating another playlist or writing again', async () => {
  const h = harness(); await h.prepare(spec); assert.equal((await finish(h)).complete, true);
  const count = h.calls.length;
  assert.equal((await h.restart().step(spec.jobId)).complete, true); assert.equal(h.calls.length, count);
});

test('pure and bridge expose durable prepare, step and status routes and reject GET writes', async () => {
  for (const kind of ['pure', 'bridge']) {
    const data = {}, files = {}, calls = [];
    const fixtureCall = async (path, payload) => { calls.push(path); return ok({ playlist: { id: 9 } }); };
    const fakeFs = { existsSync: key => key in files, readFileSync: key => files[key],
      writeFileSync: (key, value) => { files[key] = value; }, renameSync: (a,b) => { files[b] = files[a]; delete files[a]; } };
    const context = vm.createContext({ self: {}, URL, Buffer, console, __dirname, process: { env: {} },
      require: name => name === 'fs' ? fakeFs : require(name), fixtureCall,
      NEListImportService: require('../extension/lib/list-import-service.js'),
      chrome: { storage: { local: { get: async key => ({ [key]: structuredClone(data[key]) }),
        set: async values => Object.assign(data, structuredClone(values)) } } },
    });
    const root = path.join(__dirname, '..');
    let send;
    if (kind === 'pure') {
      const source = fs.readFileSync(path.join(root, 'extension/lib/netease.js'), 'utf8');
      vm.runInContext(source.replace('  self.NEClient =', `
        fetchProfile = async () => ({userId:7}); getJar = async () => ({}); weapi = fixtureCall;
        self.NEClient =`), context);
      send = (url, method = 'GET', body) => context.self.NEClient.handle(url, { method, body });
    } else {
      const source = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8').split('\nloadCookies();\nloadCollected();')[0];
      vm.runInContext(source + '\nfetchProfile = async () => ({userId:7}); weapi = fixtureCall; globalThis.routeFixture = route;', context);
      send = async (url, method = 'GET', body) => {
        let result;
        await context.routeFixture({ url, method, headers: { 'content-type':'application/json' }, on(event, fn) {
          if (event === 'data') fn(JSON.stringify(body || {})); if (event === 'end') fn();
        } }, { writeHead() {}, end(value) { result = JSON.parse(value); } });
        return result;
      };
    }
    assert.equal((await send('/playlist/import/prepare','POST',spec)).status, 'ready');
    assert.equal(calls.length, 0);
    assert.equal((await send('/playlist/import/step','POST',{jobId:spec.jobId})).playlistId, '9');
    assert.equal((await send('/playlist/import/status?jobId='+spec.jobId)).status, 'adding');
    assert.equal((await send('/playlist/import/step')).ok, false);
    assert.equal(calls.filter(path => path === '/playlist/create').length, 1);
  }
});
