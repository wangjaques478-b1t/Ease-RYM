'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../extension');
const pathname = '/release/ep/deafheaven/example/';
const ctx = { title: 'Example', artist: 'Deafheaven' };

function background(store = {}, albums = [], overrides = {}) {
  let listener;
  const calls = [];
  const handle = async (url, options = {}) => {
    calls.push(url);
    if (overrides.handle) return overrides.handle(url, options);
    if (url.includes('/search/album')) return { ok: true, albums };
    const saved = url.includes('/album/collect');
    const ids = new Set((store.ne_collected?.ids || []).map(String));
    if (saved) ids.add(String(options.body.id)); else ids.delete(String(options.body.id));
    store.ne_collected = { ids: [...ids] };
    return { ok: true, collected: saved };
  };
  const context = vm.createContext({
    console, URL, AbortSignal, NEClient: { handle },
    fetch: async (url, init) => ({ ok: true, text: async () => JSON.stringify(await handle(url, {
      body: init.body ? JSON.parse(init.body) : {},
    })) }),
    chrome: {
      storage: { local: {
        get: async keys => {
          const out = {};
          for (const key of typeof keys === 'string' ? [keys] : keys) out[key] = structuredClone(store[key]);
          return out;
        },
        set: async data => { Object.assign(store, structuredClone(data)); },
      } },
      webRequest: { onHeadersReceived: { addListener() {} } },
      runtime: { onStartup: { addListener() {} }, onInstalled: { addListener() {} },
        onMessage: { addListener(fn) { listener = fn; } } },
    },
  });
  context.importScripts = (...files) => {
    for (const file of files) if (file === 'lib/release-badges.js') {
      vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
    }
  };
  vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), context);
  return { calls, send: msg => new Promise(resolve => listener(msg, {}, resolve)) };
}

const read = (bg, path = pathname, resolve = true) => bg.send({ type: 'getReleaseBadge', pathname: path, ctx, resolve });
const bind = (bg, id, saved, mode = 'pure', path = pathname) => bg.send({
  type: 'rememberReleaseCollection', pathname: path, mode, id, collected: saved,
});

test('playlist reads and writes never fall back to a different backend when their session fails', async () => {
  const bg = background({}, [], { handle: async () => ({ ok: false, offline: true, message: 'session lost' }) });
  for (const path of ['/playlists?offset=0', '/playlist/add', '/playlist/import/step']) {
    const result = await bg.send({ type: 'api', path, options: { method: path.startsWith('/playlist/') ? 'POST' : 'GET' } });
    assert.equal(result.ok, false); assert.equal(result.via, 'pure');
  }
  assert.deepEqual(bg.calls, ['/playlists?offset=0', '/playlist/add', '/playlist/import/step']);
});

test('confirmed collection restores a page badge after a fresh worker, without searching', async () => {
  const store = { ne_collected: { ids: ['22'] } }, bg = background(store);
  await bind(bg, 22, true);
  assert.equal((await read(bg)).collected, true);
  const restarted = background(store);
  assert.equal((await read(restarted, pathname + '/')).collected, true);
  assert.equal(restarted.calls.length, 0);
});

test('old collection records are matched before panel opening; wrong artist is never marked', async () => {
  const store = { ne_collected: { ids: [22] } };
  const bg = background(store, [{ id: 22, name: 'Example', artist: 'Deafheaven', collected: true }]);
  assert.equal((await read(bg)).collected, true); assert.equal(bg.calls.length, 1);
  await read(bg); assert.equal(bg.calls.length, 1);
  const wrong = background({ ne_collected: { ids: ['22'] } }, [{
    id: 22, name: 'Example', artist: 'Different artist', collected: true,
  }]);
  assert.equal((await read(wrong)).collected, false);
});

test('empty collection does not trigger a background search and unrelated releases stay unmarked', async () => {
  const bg = background(); assert.equal((await read(bg)).collected, false);
  assert.equal(bg.calls.length, 0);
});

test('bridge cancellation clears badges on all bound pages and survives worker restart', async () => {
  const store = { mode: 'bridge' }, bg = background(store);
  const other = '/release/album/deafheaven/example/';
  await Promise.all([bind(bg, 22, true, 'bridge'), bind(bg, 22, true, 'bridge', other)]);
  assert.equal((await read(bg)).collected, true);
  await bg.send({ type: 'api', path: '/album/uncollect', options: { body: { id: 22 } } });
  assert.equal((await read(bg)).collected, false);
  assert.equal((await read(background(store), other)).collected, false);
});

test('multiple confirmed album versions share a page badge until all are uncollected', async () => {
  const store = { ne_collected: { ids: ['22', '33'] } }, bg = background(store);
  await Promise.all([bind(bg, 22, true), bind(bg, 33, true)]);
  await bg.send({ type: 'api', path: '/album/uncollect', options: { body: { id: 22 } } });
  assert.equal((await read(bg)).collected, true);
  await bg.send({ type: 'api', path: '/album/uncollect', options: { body: { id: 33 } } });
  assert.equal((await read(bg)).collected, false);
});

test('a delayed bridge migration search cannot undo a newer cancellation', async () => {
  let finish;
  const store = { mode: 'bridge' };
  const bg = background(store, [], { handle: url => url.includes('/search/album')
    ? new Promise(resolve => { finish = resolve; }) : { ok: true, collected: false } });
  const pending = read(bg);
  // Let the initial local reads complete and the legacy lookup begin.
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  await bg.send({ type: 'api', path: '/album/uncollect', options: { body: { id: 22 } } });
  finish({ ok: true, albums: [{ id: 22, name: 'Example', artist: 'Deafheaven', collected: true }] });
  assert.equal((await pending).collected, false);
});

test('pure and bridge badge records stay separate, and invalid pages are rejected', async () => {
  const store = { ne_collected: { ids: ['22'] } }, bg = background(store);
  await bind(bg, 22, true); store.mode = 'bridge';
  assert.equal((await read(bg, pathname, false)).collected, false);
  const result = await bg.send({ type: 'rememberReleaseCollection', pathname: '/', id: 22, collected: true });
  assert.equal(result.ok, false);
});
