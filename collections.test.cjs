'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const albums = [{ id: 11, name: 'First' }, { id: 22, name: 'Saved' }, { id: 33, name: 'Third' }];

function pure(store = {}, code = 200) {
  const context = vm.createContext({
    self: {}, URL, fixtureAlbums: albums, fixtureCode: code,
    chrome: { storage: { local: {
      get: async key => structuredClone({ [key]: store[key] }),
      set: async data => { Object.assign(store, structuredClone(data)); },
    } } },
  });
  vm.runInContext(read('extension/lib/netease.js').replace('  self.NEClient =', `
    searchAlbums = async () => fixtureAlbums;
    hasSession = async () => true;
    getJar = async () => ({});
    weapi = request = async () => ({ json: { code: fixtureCode }, status: 200 });
    self.NEClient =`), context);
  return context.self.NEClient;
}

test('pure mode restores saved albums in every result after a fresh worker, including old numeric IDs', async () => {
  const store = { ne_collected: { ids: [22] } };
  let client = pure(store);
  assert.equal((await client.handle('/search/album?q=test')).albums[1].collected, true);
  assert.equal((await client.handle('/album/collect', { body: { id: 33 } })).ok, true);
  client = pure(store);
  const result = await client.handle('/search/album?q=test');
  assert.deepEqual(Array.from(result.albums, a => a.collected), [false, true, true]);
});

test('uncollect persists across restart; failed collection never creates a saved record', async () => {
  const store = { ne_collected: { ids: ['22'] } };
  await pure(store).handle('/album/uncollect', { body: { id: 22 } });
  assert.equal((await pure(store).handle('/search/album?q=test')).albums[1].collected, false);
  assert.equal((await pure(store, 500).handle('/album/collect', { body: { id: 11 } })).ok, false);
  assert.deepEqual(store.ne_collected.ids, []);
});

test('concurrent successful collections preserve both IDs and fresh reads do not use stale memory', async () => {
  const store = {}, client = pure(store);
  await Promise.all([11, 22].map(id => client.handle('/album/collect', { body: { id } })));
  assert.deepEqual(store.ne_collected.ids.sort(), ['11', '22']);
  store.ne_collected.ids = ['33'];
  assert.deepEqual(Array.from((await client.handle('/search/album?q=test')).albums, a => a.collected), [false, false, true]);
});

function page(client) {
  const makeNode = () => ({
    children: [], textContent: '', style: {},
    appendChild(n) { this.children.push(n); }, setAttribute() {}, addEventListener() {},
  });
  const context = vm.createContext({
    window: {}, document: { createElement: makeNode }, console,
    location: { pathname: '/release/album/artist/saved/' },
    chrome: { storage: { onChanged: { addListener() {} } } },
    setTimeout() {}, fixtureClient: client,
  });
  vm.runInContext(read('extension/content.js').replace('  // ----------------------------------------------------------- 启动', `
    bridge = (pathname, options) => fixtureClient.handle(pathname, options);
    renderPanel = () => {};
    toast = () => {};
    globalThis.page = { ui, doSearch, toggleCollect, ensureTracks, renderAlbumRow };
    return;
    // ----------------------------------------------------------- 启动`), context);
  context.page.ui.query = 'test'; context.page.ui.login.loggedIn = true;
  // Keep this test independent of track prefetch, which is tested separately.
  context.page.ui.tracks[11] = [];
  return context.page;
}

function texts(node) { return [node.textContent, ...node.children.flatMap(texts)]; }

test('revisiting a release restores the actual 已收藏 label, then a successful uncollect removes it on next visit', async () => {
  const store = {}, client = pure(store), first = page(client);
  await first.toggleCollect(albums[1], {});
  const revisit = page(pure(store));
  await revisit.doSearch();
  assert.ok(texts(revisit.renderAlbumRow(albums[1])).includes('✓ 已收藏'));
  assert.ok(texts(revisit.renderAlbumRow(albums[0])).includes('♡ 收藏'));
  await revisit.toggleCollect(albums[1], {});
  const third = page(pure(store)); await third.doSearch();
  assert.ok(texts(third.renderAlbumRow(albums[1])).includes('♡ 收藏'));
});

test('a stale album-detail response cannot undo a successful collect or uncollect', async () => {
  for (const saved of [true, false]) {
    let finish;
    const p = page({ handle: () => new Promise(resolve => { finish = resolve; }) });
    const pending = p.ensureTracks(albums[1]);
    p.ui.collected[22] = saved;
    finish({ ok: true, album: { songs: [] }, collected: !saved });
    await pending; assert.equal(p.ui.collected[22], saved);
  }
});

function bridge(store) {
  const fakeFs = {
    readFileSync: () => store.json || '{}',
    writeFileSync: (file, value) => { store.json = value; },
  };
  const context = vm.createContext({
    require: name => name === 'fs' ? fakeFs : require(name),
    __dirname: '/fixture', process: { env: {} }, Buffer, URL, console, fixtureAlbums: albums,
  });
  vm.runInContext(read('server/server.js').split('\nloadCookies();\nloadCollected();')[0] + `
    searchAlbums = async () => fixtureAlbums;
    isLoggedIn = () => true;
    weapi = async () => ({ json: { code: 200 } });
    loadCollected(); globalThis.fixtureRoute = route;`, context);
  return async (url, body) => {
    let output;
    const req = { url, headers: body ? { 'content-type': 'application/json' } : {},
      method: body ? 'POST' : 'GET', on(event, fn) {
      if (event === 'data') fn(JSON.stringify(body)); if (event === 'end') fn();
    } };
    await context.fixtureRoute(req, { writeHead() {}, end(s) { output = JSON.parse(s); } });
    return output;
  };
}

test('bridge mode reads old records, persists collection to disk and restores after service restart', async () => {
  const store = { json: JSON.stringify({ ids: [22] }) };
  let request = bridge(store);
  assert.equal((await request('/search/album?q=test')).albums[1].collected, true);
  await request('/album/collect', { id: 33 });
  request = bridge(store);
  assert.equal((await request('/search/album?q=test')).albums[2].collected, true);
  await request('/album/uncollect', { id: 22 });
  assert.equal((await bridge(store)('/search/album?q=test')).albums[1].collected, false);
});
