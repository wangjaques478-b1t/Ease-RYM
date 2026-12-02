'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { create } = require('../extension/lib/playlists.js');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const ok = json => ({ status: 200, json: { code: 200, ...json } });
const owned = { id: 9, name: '我的歌单', creator: { userId: 7 }, trackIds: [{ id: 1 }], trackCount: 1 };
const body = { type: 'song', id: 2, playlistId: 9, userId: '7' };

function service(options = {}) {
  const calls = [], writes = [];
  let accounts = 0;
  const api = create({
    account: async () => options.account ? options.account(++accounts) : { userId: 7 },
    album: async id => options.album || { id, songs: [{ id: 1 }, { id: 2 }, { id: 2 }, { id: 3, unavailable: true }] },
    call: async (pathname, payload) => {
      calls.push({ pathname, payload });
      if (pathname === '/user/playlist') return options.list || ok({ playlist: [owned], more: false });
      if (pathname === '/v3/playlist/detail') return options.detail || ok({ playlist: owned });
      writes.push(payload);
      if (options.write) return options.write(payload);
      return ok({});
    },
  });
  return { ...api, calls, writes };
}

test('playlist list keeps owned playlists including private ones and preserves upstream pagination', async () => {
  const s = service({ list: ok({ playlist: [owned, { ...owned, id: 10, name: '私密', privacy: 10 },
    { ...owned, id: 11, creator: { userId: 8 } }], more: true }) });
  const result = await s.list(new URLSearchParams('offset=50'));
  assert.deepEqual(result.playlists.map(item => item.id), ['9', '10']);
  assert.equal(result.playlists[1].private, true); assert.equal(result.userId, '7');
  assert.equal(result.nextOffset, 53); assert.equal(result.more, true);
  assert.equal(s.calls[0].payload.offset, 50);
});

test('empty and rejected playlist lists are distinguished; invalid pagination and logout stop all calls', async () => {
  assert.deepEqual((await service({ list: ok({ playlist: [], more: true }) }).list(new URLSearchParams())).playlists, []);
  await assert.rejects(service({ list: ok({}) }).list(new URLSearchParams()));
  const s = service({ account: () => null });
  await assert.rejects(s.list(new URLSearchParams()), /账号/);
  assert.equal(s.calls.length, 0);
  await assert.rejects(service().list(new URLSearchParams('offset=-1')), /分页/);
});

test('single-song addition submits one validated song and playlist ID', async () => {
  const s = service(), result = await s.add(body);
  assert.equal(result.added, 1); assert.equal(result.skipped, 0);
  assert.equal(s.writes.length, 1);
  assert.deepEqual(s.writes[0], { op: 'add', pid: '9', trackIds: '["2"]', imme: true });
});

test('album addition preserves track order, removes duplicates and skips existing songs', async () => {
  const s = service(), result = await s.add({ ...body, type: 'album', id: 123 });
  assert.equal(result.added, 2); assert.equal(result.skipped, 1);
  assert.deepEqual(JSON.parse(s.writes[0].trackIds), ['2', '3']);
});

test('all-duplicate requests return success without making a write request', async () => {
  const s = service(), result = await s.add({ ...body, id: 1 });
  assert.equal(result.added, 0); assert.equal(result.skipped, 1); assert.equal(s.writes.length, 0);
});

test('unowned playlists, unexpected detail IDs and incomplete track metadata never receive writes', async () => {
  for (const playlist of [{ ...owned, creator: { userId: 8 } }, { ...owned, id: 10 }, { ...owned, trackIds: undefined },
    { ...owned, trackCount: 2 }, { ...owned, trackIds: [{}] }]) {
    const s = service({ detail: ok({ playlist }) }); await assert.rejects(s.add(body)); assert.equal(s.writes.length, 0);
  }
});

test('account changes during pagination or before commit are rejected without writes', async () => {
  await assert.rejects(service().list(new URLSearchParams('userId=8')), /账号已变化/);
  const s = service({ account: n => ({ userId: n === 1 ? 7 : 8 }) });
  await assert.rejects(s.add(body), /账号已变化/); assert.equal(s.writes.length, 0);
});

test('invalid IDs, unsupported operations and client-supplied track lists cannot bypass validation', async () => {
  for (const bad of [{ ...body, type: 'delete' }, { ...body, id: '1/2' }, { ...body, playlistId: 0 }, { ...body, userId: undefined }]) {
    const s = service(); await assert.rejects(s.add(bad), /参数/); assert.equal(s.calls.length, 0);
  }
  const s = service(); await s.add({ ...body, trackIds: [999] });
  assert.equal(s.writes[0].trackIds, '["2"]');
});

test('missing, mismatched, empty or oversized albums fail before any playlist write', async () => {
  for (const album of [{ id: 8, songs: [{ id: 2 }] }, { id: 123, songs: [] }, { id: 123 },
    { id: 123, songs: Array.from({ length: 1001 }, (_, i) => ({ id: i + 1 })) }]) {
    const s = service({ album }); await assert.rejects(s.add({ ...body, type: 'album', id: 123 }));
    assert.equal(s.writes.length, 0);
  }
});

test('ambiguous network failures are reported once and never automatically replayed', async () => {
  for (const write of [() => ({ networkError: true }), () => ({ status: 502 }), () => { throw new Error('timeout'); }]) {
    const s = service({ write }), result = await s.add(body);
    assert.equal(result.ok, false); assert.equal(result.uncertain, true); assert.equal(s.writes.length, 1);
  }
  const s = service({ write: () => ({ status: 200, json: { code: 512 } }) });
  await assert.rejects(s.add(body), /512/); assert.equal(s.writes.length, 1);
});

function backend(kind) {
  const requests = [];
  const fixtureCall = async (pathname, payload) => {
    requests.push({ pathname, payload });
    if (pathname === '/user/playlist') return ok({ playlist: [owned], more: false });
    if (pathname === '/v3/playlist/detail') return ok({ playlist: owned });
    return ok({});
  };
  const context = vm.createContext({ self: {}, URL, Buffer, console, require, __dirname, process: { env: {} },
    NEPlaylists: require('../extension/lib/playlists.js'), fixtureCall });
  if (kind === 'pure') {
    vm.runInContext(read('extension/lib/netease.js').replace('  self.NEClient =', `
      fetchProfile = async () => ({userId:7}); getJar = async () => ({__csrf:'fixture'}); weapi = fixtureCall;
      self.NEClient =`), context);
    return { requests, send: (url, method = 'GET', body) => context.self.NEClient.handle(url, { method, body }) };
  }
  vm.runInContext(read('server/server.js').split('\nloadCookies();\nloadCollected();')[0]
    + '\nfetchProfile = async () => ({userId:7}); weapi = fixtureCall; globalThis.fixtureRoute = route;', context);
  return { requests, send: async (url, method = 'GET', body) => {
    let output;
    const req = { url, method, headers: { 'content-type': 'application/json' }, on(event, fn) {
      if (event === 'data') fn(JSON.stringify(body || {})); if (event === 'end') fn();
    } };
    await context.fixtureRoute(req, { writeHead() {}, end(value) { output = JSON.parse(value); } });
    return output;
  } };
}

test('pure and bridge route adapters both list playlists, add songs, and reject GET writes', async () => {
  for (const kind of ['pure', 'bridge']) {
    const h = backend(kind);
    assert.equal((await h.send('/playlists')).playlists[0].name, '我的歌单');
    assert.equal((await h.send('/playlist/add', 'POST', body)).added, 1);
    const writes = h.requests.filter(item => item.pathname === '/playlist/manipulate/tracks');
    assert.equal(writes.length, 1); assert.ok('csrf_token' in writes[0].payload);
    assert.equal((await h.send('/playlist/add')).ok, false);
  }
});
