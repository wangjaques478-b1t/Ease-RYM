'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function backend(mode, responder) {
  const calls = [];
  const fixtureRequest = async url => { calls.push(url); return responder(url); };
  const context = vm.createContext({ self: {}, URL, Buffer, console, fixtureRequest,
    require, __dirname: path.join(root, 'server'), process: { env: {} } });
  if (mode === 'pure') {
    vm.runInContext(read('extension/lib/netease.js').replace('  self.NEClient =', `
      request = fixtureRequest;
      self.NEClient =`), context);
    return { calls, request: route => context.self.NEClient.handle(route) };
  }
  vm.runInContext(read('server/server.js').split('\nloadCookies();\nloadCollected();')[0] + `
    netease = fixtureRequest; globalThis.fixtureRoute = route;`, context);
  return { calls, request: async url => {
    let result;
    await context.fixtureRoute({ url, headers: {}, method: 'GET' }, {
      writeHead() {}, end: text => { result = JSON.parse(text); },
    });
    return result;
  } };
}

for (const mode of ['pure', 'bridge']) {
  test(`${mode}: reads the real subCount field including zero without requiring login`, async () => {
    for (const count of [0, 75713]) {
      const h = backend(mode, () => ({ status: 200, json: { code: 200, subCount: count, isSub: false, likedCount: 999 } }));
      const result = await h.request('/album/stats?id=32311');
      assert.equal(result.ok, true); assert.equal(result.count, count);
      assert.deepEqual(h.calls, ['https://music.163.com/api/album/detail/dynamic?id=32311']);
      assert.equal(result.collected, undefined); // Never confuse an aggregate with account state.
    }
  });

  test(`${mode}: unavailable or malformed statistics never turn into a false zero`, async () => {
    const responses = [undefined, null, -1, 1.5, '27', false, Number.MAX_SAFE_INTEGER + 1]
      .map(subCount => ({ status: 200, json: { code: 200, subCount } }));
    responses.push({ status: 200, json: { code: 301, subCount: 0 } },
      { status: 403, json: { code: 200, subCount: 0 } }, { status: 200, json: null });
    for (const response of responses) {
      const result = await backend(mode, () => response).request('/album/stats?id=42');
      assert.equal(result.ok, false); assert.equal(result.count, undefined);
    }
    assert.equal((await backend(mode, () => { throw Error('offline fixture'); }).request('/album/stats?id=42')).ok, false);
    const h = backend(mode, () => { throw Error('must not fetch invalid ID'); });
    for (const id of ['', '0', '-1', '12/3', '01']) assert.equal((await h.request('/album/stats?id=' + id)).ok, false);
    assert.equal(h.calls.length, 0);
  });
}

function page(responder) {
  const requests = [], nodes = [];
  function makeNode() {
    let text = '';
    const node = { children: [], attrs: {}, events: {},
      get textContent() { return text; }, set textContent(value) { text = value; this.children = []; },
      appendChild(child) { this.children.push(child); },
      setAttribute(key, value) { this.attrs[key] = value; }, getAttribute(key) { return this.attrs[key]; },
      addEventListener(name, fn) { this.events[name] = fn; },
    };
    nodes.push(node); return node;
  }
  const context = vm.createContext({ window: {}, document: { createElement: makeNode }, console,
    chrome: { storage: { onChanged: { addListener() {} } } },
    fixtureBridge: async route => { requests.push(route); return responder(route); },
    fixturePanel: { querySelectorAll: () => nodes.filter(n => n.attrs['data-album-stats-id']) },
  });
  vm.runInContext(read('extension/content.js').replace('  // ----------------------------------------------------------- 启动', `
    bridge = fixtureBridge; panelEl = fixturePanel;
    globalThis.page = { ui, ensureAlbumStats, loadAlbumStats, renderAlbumRow };
    return;
    // ----------------------------------------------------------- 启动`), context);
  return { ...context.page, requests, nodes };
}

test('count rows distinguish a real zero, abbreviated large totals and retryable failures', async () => {
  let response = { ok: true, count: 0 };
  const p = page(() => response), album = { id: 42, name: 'Fixture' };
  p.renderAlbumRow(album);
  const node = p.nodes.find(n => n.attrs['data-album-stats-id'] === '42');
  assert.match(node.textContent, /读取中/);
  await p.ensureAlbumStats(album);
  assert.equal(node.textContent, '网易云收藏：0');
  assert.equal(p.ui.collected[42], undefined);
  response = { ok: true, count: 12345 };
  await p.ensureAlbumStats(album, true);
  assert.equal(node.textContent, '网易云收藏：1.2 万');
  assert.match(node.title, /12,345/);
  response = { ok: false };
  await p.ensureAlbumStats(album, true);
  assert.match(node.textContent, /暂不可用/);
  assert.equal(node.children[0].textContent, '重试');
  response = { ok: true, count: 8 };
  await node.children[0].events.click();
  assert.equal(node.textContent, '网易云收藏：8');
  assert.equal(node.children.length, 0);
});

test('pending and fresh requests are shared, while a newer refresh wins over a stale response', async () => {
  const gates = [defer(), defer()], p = page(() => gates[p.requests.length - 1].promise), album = { id: 42 };
  const first = p.ensureAlbumStats(album), same = p.ensureAlbumStats(album);
  assert.equal(first, same); assert.equal(p.requests.length, 1);
  const fresh = p.ensureAlbumStats(album, true);
  gates[1].resolve({ ok: true, count: 20 }); await fresh;
  gates[0].resolve({ ok: true, count: 19 }); await first;
  assert.equal(p.ui.albumStats[42].count, 20);
  await p.ensureAlbumStats(album); assert.equal(p.requests.length, 2);
});

test('search-result statistics use at most three requests at once and one failure does not stop other albums', async () => {
  let active = 0, peak = 0;
  const p = page(async route => {
    active++; peak = Math.max(peak, active); await tick(); active--;
    if (route.endsWith('=2')) throw Error('fixture outage');
    return { ok: true, count: 5 };
  });
  await p.loadAlbumStats(Array.from({ length: 8 }, (_, i) => ({ id: i + 1 })));
  assert.equal(peak, 3); assert.equal(p.requests.length, 8);
  assert.equal(p.ui.albumStats[2].count, null);
  assert.equal(p.ui.albumStats[8].count, 5);
  assert.equal(p.ui.offline, false);
});
