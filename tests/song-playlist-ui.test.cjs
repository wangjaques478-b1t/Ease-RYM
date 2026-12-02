'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../extension/content.js'), 'utf8');
const defer = () => { let resolve; return { promise: new Promise(r => { resolve = r; }), resolve: value => resolve(value) }; };
const item = { id: 22, name: 'Take Me Home 4 Christmas', artist: 'Olivia Rodrigo' };
const list = { ok: true, userId: '7', playlists: [{ id: '9', name: '我的歌单', trackCount: 2 }], nextOffset: 1, more: false };
class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.textContent = ''; }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(key, value) { this.attrs[key] = value; }
  addEventListener(key, value) { this.listeners[key] = value; }
}
const nodes = node => [node, ...node.children.flatMap(nodes)];
function page(handler) {
  const requests = [], messages = [];
  const context = vm.createContext({ window: {}, document: { createElement: tag => new Element(tag) },
    console, URL, setTimeout() {}, chrome: { runtime: { getURL: file => 'chrome-extension://fixture/' + file }, storage: { onChanged: { addListener() {} } } },
    fixtureBridge: async (path, options) => { requests.push({ path, options }); return handler(path, options); },
    fixtureToast: message => messages.push(message),
  });
  vm.runInContext(source.replace('  // ----------------------------------------------------------- 启动', `
    bridge = fixtureBridge; renderPanel = () => {}; toast = fixtureToast;
    globalThis.page = { ui, doSearch, closePanel, renderSongRow, renderAlbumRow,
      openPlaylistPicker, loadPlaylists, addToPlaylist, renderPlaylistPicker };
    return;
    // ----------------------------------------------------------- 启动`), context);
  context.page.ui.login.loggedIn = true;
  return { ...context.page, requests, messages };
}

test('song search uses only the song endpoint and puts exact title/artist matches first', async () => {
  const p = page(() => ({ ok: true, songs: [{ ...item, id: 1, artist: 'Wrong' }, item] }));
  Object.assign(p.ui, { mode: 'song', tab: 'song', ctx: { type: 'song', title: item.name, artist: item.artist }, query: item.name + ' ' + item.artist });
  await p.doSearch();
  assert.ok(p.requests.every(req => req.path.startsWith('/search/song?')));
  assert.equal(p.ui.songs[0].id, 22);
});

test('empty song searches fall back to title-only song search and never search albums', async () => {
  let turn = 0;
  const p = page(() => ({ ok: true, songs: ++turn === 1 ? [] : [item] }));
  Object.assign(p.ui, { mode: 'song', tab: 'song', ctx: { title: item.name }, query: item.name + ' Olivia Rodrigo' });
  await p.doSearch();
  assert.equal(p.requests.length, 2); assert.equal(p.ui.songs[0].id, 22);
  assert.equal(new URL('https://fixture' + p.requests[1].path).searchParams.get('q'), item.name);
});

test('a slower earlier search cannot overwrite newer search results', async () => {
  const gate = defer(); let turn = 0;
  const p = page(() => ++turn === 1 ? gate.promise : { ok: true, songs: [item] });
  Object.assign(p.ui, { mode: 'song', tab: 'song', query: 'old' });
  const first = p.doSearch(); p.ui.query = 'new'; await p.doSearch();
  gate.resolve({ ok: true, songs: [{ id: 99 }] }); await first;
  assert.equal(p.ui.songs[0].id, 22); assert.equal(p.ui.loading, false);
});

test('a failed song search displays its error and does not repeat it as a title-only empty search', async () => {
  const p = page(() => ({ ok: false, message: '搜索接口 code 429' }));
  Object.assign(p.ui, { mode: 'song', tab: 'song', ctx: { title: 'Title' }, query: 'Title Artist' });
  await p.doSearch(); assert.equal(p.ui.searchError, '搜索接口 code 429'); assert.equal(p.requests.length, 1);
});

test('album and song results both show an add-to-playlist action; logged-out clicks do not query playlists', async () => {
  const p = page(() => list);
  for (const row of [p.renderAlbumRow(item), p.renderSongRow(item)]) {
    assert.ok(nodes(row).find(node => node.textContent === '＋ 加入歌单').listeners.click);
  }
  p.ui.login.loggedIn = false; await p.openPlaylistPicker('song', item);
  assert.equal(p.requests.length, 0); assert.equal(p.ui.playlistPicker, null);
  assert.match(p.messages[0], /登录/);
});

test('selecting a playlist does not write; confirming sends the exact item type, ID and owner', async () => {
  for (const type of ['album', 'song']) {
    const p = page(path => path.startsWith('/playlists?') ? list : { ok: true, added: type === 'album' ? 10 : 1, skipped: 0 });
    await p.openPlaylistPicker(type, item);
    const state = p.ui.playlistPicker;
    nodes(p.renderPlaylistPicker(state)).find(node => node.tag === 'input').listeners.change();
    assert.equal(p.requests.length, 1);
    await p.addToPlaylist(state);
    const req = p.requests[1];
    assert.equal(req.path, '/playlist/add'); assert.equal(req.options.method, 'POST');
    assert.deepEqual(JSON.parse(JSON.stringify(req.options.body)), { playlistId: '9', type, id: 22, userId: '7' });
    assert.match(state.result, /已加入/);
    await p.addToPlaylist(state); assert.equal(p.requests.length, 2);
  }
});

test('rapid confirmation clicks send one write, and closing/reopening cannot start a second write', async () => {
  const gate = defer();
  const p = page(path => path.startsWith('/playlists?') ? list : gate.promise);
  await p.openPlaylistPicker('song', item); const state = p.ui.playlistPicker; state.selectedId = '9';
  const pending = p.addToPlaylist(state); await p.addToPlaylist(state);
  p.closePanel(); await p.openPlaylistPicker('album', item);
  assert.equal(p.requests.length, 2); assert.equal(p.ui.playlistPicker, null);
  gate.resolve({ ok: true, added: 1, skipped: 0 }); await pending;
  assert.equal(p.ui.playlistPicker, null);
});

test('playlist pagination preserves the selected playlist, deduplicates IDs, and retries the same failed offset', async () => {
  let turn = 0;
  const p = page(() => ++turn === 1 ? { ...list, more: true } : turn === 2 ? { ok: false, message: '失败' }
    : { ...list, playlists: [list.playlists[0], { id: '10', name: '另一个' }], nextOffset: 3 });
  await p.openPlaylistPicker('album', item); const state = p.ui.playlistPicker; state.selectedId = '9';
  await p.loadPlaylists(state); assert.equal(state.nextOffset, 1); assert.match(state.error, /失败/);
  await p.loadPlaylists(state); assert.equal(state.playlists.length, 2); assert.equal(state.selectedId, '9');
  assert.match(p.requests[1].path, /offset=1/); assert.match(p.requests[2].path, /offset=1/);
  assert.match(p.requests[2].path, /userId=7/);
});

test('late playlist results from a closed picker do not replace the new picker', async () => {
  const gate = defer(); let turn = 0;
  const p = page(() => ++turn === 1 ? gate.promise : list);
  const pending = p.openPlaylistPicker('album', item);
  await p.openPlaylistPicker('song', { ...item, id: 23 });
  gate.resolve({ ...list, playlists: [{ id: '99', name: '旧结果' }] }); await pending;
  assert.equal(p.ui.playlistPicker.item.id, 23); assert.equal(p.ui.playlistPicker.playlists[0].id, '9');
});

test('failed and uncertain additions show errors without reporting success or automatic retries', async () => {
  const p = page(path => path.startsWith('/playlists?') ? list : { ok: false, uncertain: true, message: '请先检查歌单' });
  await p.openPlaylistPicker('song', item); const state = p.ui.playlistPicker; state.selectedId = '9';
  await p.addToPlaylist(state); assert.equal(state.result, ''); assert.equal(state.error, '请先检查歌单');
  assert.equal(p.requests.length, 2); assert.equal(state.busy, false);
});

test('empty playlist lists and unsafe playlist names render as plain text', async () => {
  const p = page(() => ({ ...list, playlists: [] })); await p.openPlaylistPicker('song', item);
  assert.ok(nodes(p.renderPlaylistPicker(p.ui.playlistPicker)).some(node => node.textContent.includes('先在网易云创建歌单')));
  const attack = '<img src=x onerror=alert(1)>';
  p.ui.playlistPicker.playlists = [{ id: '9', name: attack, trackCount: null }];
  const output = nodes(p.renderPlaylistPicker(p.ui.playlistPicker));
  assert.ok(output.some(node => node.textContent === attack));
  assert.equal(output.some(node => node.tag === 'img' || node.tag === 'script'), false);
});
