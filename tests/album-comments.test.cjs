'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const api = require('../extension/lib/album-comments.js');
const tick = () => new Promise(resolve => setImmediate(resolve));
const query = text => new URLSearchParams(text);
const fixture = (id, content = '好听\n值得再听一次') => ({ commentId: id, content,
  user: { nickname: '乐迷', userId: 7 }, time: 1732800000000, likedCount: 12,
  beReplied: [{ user: { nickname: '原作者' }, content: '原评论' }] });
const reply = (data = {}) => ({ status: 200, json: { code: 200, total: 3, comments: [fixture(1)],
  hotComments: [fixture(2)], more: true, ...data } });

test('comment parameters reject invalid album IDs and unsafe pagination before any request', () => {
  for (const input of ['id=0', 'id=-1', 'id=1/2', 'id=1&offset=-1', 'id=1&limit=51',
    'id=1&offset=NaN', 'id=1&limit=1.5', 'id=1&before=Infinity']) {
    assert.throws(() => api.params(query(input)));
  }
  assert.deepEqual(api.params(query('id=123')), { id: '123', offset: 0, limit: 20, before: 0 });
});

test('counts use the lightweight dynamic album endpoint and preserve zero', async () => {
  let url;
  assert.deepEqual(await api.count(query('id=12'), async value => {
    url = value; return { status: 200, json: { code: 200, commentCount: 0 } };
  }), { ok: true, total: 0 });
  assert.equal(url, 'https://music.163.com/api/album/detail/dynamic?id=12');
});

test('first comment page maps authors, plain text, quotes, hot comments and pagination', async () => {
  let request;
  const result = await api.page(query('id=12&limit=2'), async (...args) => { request = args; return reply(); });
  assert.equal(request[0], '/v1/resource/comments/R_AL_3_12');
  assert.deepEqual(request[1], { rid: 'R_AL_3_12', offset: 0, limit: 2, beforeTime: 0, total: true });
  assert.equal(result.total, 3); assert.equal(result.nextOffset, 1); assert.equal(result.more, true);
  assert.equal(result.comments[0].nickname, '乐迷'); assert.equal(result.comments[0].replies[0].content, '原评论');
  assert.equal(result.hotComments[0].id, '2');
});

test('subsequent pages pass offset and timestamp, omit repeated hot comments, and stop on empty pages', async () => {
  let payload;
  const result = await api.page(query('id=12&offset=5000&before=1732800000000'), async (_, data) => {
    payload = data; return reply({ comments: [] });
  });
  assert.equal(payload.beforeTime, 1732800000000); assert.equal(payload.offset, 5000);
  assert.equal(payload.total, false); assert.deepEqual(result.hotComments, []); assert.equal(result.more, false);
});

test('network, rejection, HTML and malformed payloads are errors, never an empty success', async () => {
  for (const result of [{ networkError: true }, { status: 403, json: { code: 200 } },
    { status: 200, json: { code: -462 } }, { status: 200, json: null }, reply({ comments: null }), reply({ total: null })]) {
    await assert.rejects(api.page(query('id=1'), async () => result));
  }
  for (const value of [undefined, null, '', -1, 'no', true]) {
    await assert.rejects(api.count(query('id=1'), async () => ({ status: 200, json: { code: 200, commentCount: value } })));
  }
});

function pure(result) {
  const context = vm.createContext({ self: {}, URL, NEAlbumComments: api, fixtureResult: result });
  vm.runInContext(read('extension/lib/netease.js').replace('  self.NEClient =', `
    getJar = async () => ({});
    request = weapi = async () => fixtureResult;
    self.NEClient =`), context);
  return context.self.NEClient.handle;
}

function bridge(result) {
  const context = vm.createContext({ require, __dirname, process: { env: {} }, Buffer, URL, console, fixtureResult: result });
  vm.runInContext(read('server/server.js').split('\nloadCookies();\nloadCollected();')[0]
    + '\nnetease = weapi = async () => fixtureResult; globalThis.fixtureRoute = route;', context);
  return async url => {
    let output;
    await context.fixtureRoute({ url, method: 'GET', headers: {} }, {
      writeHead() {}, end(value) { output = JSON.parse(value); },
    });
    return output;
  };
}

test('pure and bridge routes expose identical comments and counts without requiring a login', async () => {
  for (const make of [pure, bridge]) {
    const comments = await make(reply())('/album/comments?id=12');
    assert.equal(comments.ok, true); assert.equal(comments.comments[0].id, '1');
    assert.equal(comments.total, 3);
    const count = await make({ status: 200, json: { code: 200, commentCount: 42 } })('/album/comments/count?id=12');
    assert.equal(count.total, 42); assert.equal(count.ok, true);
    assert.equal((await make(reply())('/album/comments?id=bad')).ok, false);
    assert.equal((await make({ status: 200, json: { code: 301 } })('/album/comments?id=12')).ok, false);
  }
});

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.textContent = ''; }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(key, value) { this.attrs[key] = value; }
  addEventListener(key, value) { this.listeners[key] = value; }
}
function page(handler) {
  const requests = [];
  const context = vm.createContext({ window: {}, document: { createElement: tag => new Element(tag) },
    console, URL, setTimeout() {}, chrome: { storage: { onChanged: { addListener() {} } } },
    fixtureBridge: async path => { requests.push(path); return handler(path); } });
  vm.runInContext(read('extension/content.js').replace('  // ----------------------------------------------------------- 启动', `
    bridge = fixtureBridge; renderPanel = () => {};
    globalThis.page = { ui, toggleComments, loadAlbumComments, loadCommentCounts, renderComments, renderAlbumRow, commentButtonText };
    return;
    // ----------------------------------------------------------- 启动`), context);
  return { ...context.page, requests };
}
const album = { id: 12, name: '专辑', artist: '艺人' };
const normalized = (data = {}) => ({ ok: true, total: 3, comments: [{ id: '1', nickname: '乐迷', content: '好听', time: 0 }],
  hotComments: [], nextOffset: 1, more: true, ...data });
const texts = node => [node.textContent, ...node.children.flatMap(texts)];
const nodes = node => [node, ...node.children.flatMap(nodes)];

test('count prefetch never fetches comment bodies; button shows zero and count failure remains clickable', async () => {
  const p = page(async () => ({ ok: true, total: 0 }));
  await p.loadCommentCounts([album]);
  assert.match(p.requests[0], /^\/album\/comments\/count\?/);
  assert.equal(p.commentButtonText(12), '评论 0');
  await p.toggleComments(album); assert.equal(p.requests.length, 2);
  const failed = page(async () => ({ ok: false })); await failed.loadCommentCounts([album]);
  assert.equal(failed.commentButtonText(12), '评论');
  assert.ok(nodes(failed.renderAlbumRow(album)).find(node => node.attrs['data-comment-album'] === '12').listeners.click);
});

test('double clicks share an in-flight page; closing and reopening reuse loaded comments', async () => {
  let finish;
  const p = page(() => new Promise(resolve => { finish = resolve; }));
  const pending = p.toggleComments(album);
  await p.toggleComments(album); await p.toggleComments(album);
  assert.equal(p.requests.length, 1);
  finish(normalized()); await pending;
  assert.equal(p.commentButtonText(12), '收起评论 3');
  await p.toggleComments(album); await p.toggleComments(album);
  assert.equal(p.requests.length, 1);
});

test('pagination deduplicates overlapping IDs and retries the failed offset without losing earlier pages', async () => {
  let turn = 0;
  const p = page(() => ++turn === 1 ? normalized() : turn === 2 ? { ok: false, message: '暂时失败' }
    : normalized({ comments: [{ id: '1' }, { id: '2' }], nextOffset: 3, more: false }));
  await p.toggleComments(album); await p.loadAlbumComments(album);
  assert.equal(p.ui.comments[12].items.length, 1); assert.equal(p.ui.comments[12].nextOffset, 1);
  assert.ok(texts(p.renderComments(album)).includes('重试'));
  await p.loadAlbumComments(album);
  assert.match(p.requests[1], /offset=1/); assert.match(p.requests[2], /offset=1/);
  assert.deepEqual(Array.from(p.ui.comments[12].items, item => item.id), ['1', '2']);
  assert.ok(texts(p.renderComments(album)).includes('已加载全部最新评论'));
});

test('failed refresh keeps old comments and retry refresh restarts from page zero', async () => {
  let turn = 0;
  const p = page(() => ++turn === 2 ? { ok: false, message: '失败' } : normalized());
  await p.toggleComments(album); await p.loadAlbumComments(album, true);
  assert.equal(p.ui.comments[12].items.length, 1); assert.equal(p.ui.comments[12].retryRefresh, true);
  await nodes(p.renderComments(album)).find(node => node.textContent === '重试').listeners.click();
  assert.match(p.requests[2], /offset=0/); assert.equal(p.ui.comments[12].error, '');
});

test('a delayed response for another album never changes the current expanded album', async () => {
  let finish;
  const p = page(path => path.includes('id=12&') ? new Promise(resolve => { finish = resolve; }) : normalized({ total: 7 }));
  const pending = p.toggleComments(album);
  await p.toggleComments({ id: 22 }); finish(normalized()); await pending;
  assert.equal(p.ui.commentExpanded, 22); assert.equal(p.ui.commentCounts[22].total, 7);
  assert.equal(p.ui.commentCounts[12].total, 3);
});

test('empty albums render a clear zero-comment state', async () => {
  const p = page(() => normalized({ total: 0, comments: [], hotComments: [], more: false, nextOffset: 0 }));
  await p.toggleComments(album);
  assert.ok(texts(p.renderComments(album)).includes('这张专辑还没有评论。'));
  assert.equal(p.commentButtonText(12), '收起评论 0');
});

test('comment text, usernames and quotes are rendered as text, without injecting HTML', async () => {
  const attack = '<img src=x onerror=alert(1)>';
  const p = page(() => normalized({ comments: [{ id: '1', nickname: attack, content: attack,
    replies: [{ nickname: attack, content: attack }] }] }));
  await p.toggleComments(album);
  const rendered = p.renderComments(album);
  assert.equal(nodes(rendered).some(node => node.tag === 'img' || node.tag === 'script'), false);
  assert.ok(texts(rendered).filter(text => text.includes(attack)).length >= 3);
});

test('counts use two concurrent requests, cache successes, and never overwrite a fresher page total', async () => {
  let active = 0, peak = 0;
  const p = page(async () => { active++; peak = Math.max(peak, active); await tick(); active--; return { ok: true, total: 1 }; });
  const albums = Array.from({ length: 6 }, (_, i) => ({ id: i + 1 }));
  await p.loadCommentCounts(albums); await p.loadCommentCounts(albums);
  assert.equal(p.requests.length, 6); assert.equal(peak, 2);
  let finish;
  const race = page(path => path.includes('/count?') ? new Promise(resolve => { finish = resolve; }) : normalized({ total: 9 }));
  const pending = race.loadCommentCounts([album]); await race.toggleComments(album);
  finish({ ok: true, total: 2 }); await pending;
  assert.equal(race.ui.commentCounts[12].total, 9);
});
