'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Author = require('../extension/lib/author.js');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
let serial = 0;
const ok = json => ({ status: 200, json: { code: 200, ...json } });
function fixture(options = {}) {
  const calls = [], h = { userId: options.self ? Author.profile.userId : '7', followed: false };
  return Object.assign(h, Author.create({ scope: 'author_' + ++serial, account: async () => h.userId ? { userId: h.userId } : null,
    call: async (route, data) => {
      calls.push({ route, data });
      if (options.call) return options.call(route);
      if (route.includes('/user/follow/')) h.followed = true;
      return ok({ profile: { userId: Author.profile.userId, followed: h.followed } });
    },
  }), { calls });
}
test('author status is read-only; logged-out and own-account states make no requests', async () => {
  const h = fixture(); assert.equal((await h.status()).followed, false); assert.equal(h.calls.length, 1);
  h.userId = null; assert.equal((await h.status()).loggedIn, false); assert.equal(h.calls.length, 1);
  const self = fixture({ self: true }); assert.equal((await self.follow({ userId: Author.profile.userId })).self, true);
  assert.equal(self.calls.length, 0);
});
test('follow checks the current account, targets only the author and verifies the result without duplicate writes', async () => {
  const h = fixture(); const body = { userId: '7', targetId: '999' };
  const result = await Promise.all([h.follow(body), h.follow(body)]);
  assert.equal(result[0].followed, true);
  const writes = h.calls.filter(item => item.route.includes('/user/follow/'));
  assert.equal(writes.length, 1); assert.equal(writes[0].route, '/user/follow/' + Author.profile.userId);
  await h.follow(body); assert.equal(h.calls.filter(item => item.route.includes('/user/follow/')).length, 1);
  h.userId = '8'; await assert.rejects(h.follow(body), /账号已变化/);
});
test('unknown or rejected follow responses never report success or automatically repeat the write', async () => {
  for (const response of [{ networkError: true }, ok({}), { status: 200, json: { code: 405 } }]) {
    const h = fixture({ call: route => route.includes('/user/follow/') ? response
      : ok({ profile: { userId: Author.profile.userId, followed: false } }) });
    const result = await h.follow({ userId: '7' }); assert.equal(result.ok, false);
    assert.equal(h.calls.filter(item => item.route.includes('/user/follow/')).length, 1);
  }
});
test('missing login or malformed author state cannot cause a follow', async () => {
  const h = fixture({ call: () => ok({ profile: { userId: 999, followed: true } }) });
  await assert.rejects(h.follow({ userId: '7' }), /无法确认/);
  assert.equal(h.calls.some(item => item.route.includes('/user/follow/')), false);
  h.userId = null; await assert.rejects(h.follow({ userId: '7' }), /连接/);
  await assert.rejects(h.follow({}), /登录/);
});
test('author widget links are visible without clicks and only an explicit follow click writes', async () => {
  const nodes = new Map(), calls = [];
  const doc = { getElementById: id => {
    if (!nodes.has(id)) nodes.set(id, { disabled: false, textContent: '', addEventListener(event, fn) { this[event] = fn; } });
    return nodes.get(id);
  } };
  const context = vm.createContext({ NEAuthor: Author });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/lib/author-links.js'), 'utf8'), context);
  const widget = context.NEAuthorLinks.mount({ doc, api: async (route, options) => {
    calls.push({ route, options }); return { ok: true, loggedIn: true, userId: '7', followed: route.endsWith('/follow') };
  } });
  assert.equal(nodes.get('author-netease').href, Author.profile.netease);
  assert.equal(nodes.get('author-bilibili').href, Author.profile.bilibili); assert.equal(calls.length, 0);
  await widget.refresh({ userId: Author.profile.userId }); assert.equal(nodes.get('author-follow').textContent, '这是我的账号');
  await widget.refresh({ userId: '7' }); assert.equal(calls.length, 1);
  await nodes.get('author-follow').click(); assert.equal(calls[1].options.method, 'POST');
  assert.equal(nodes.get('author-follow').textContent, '已关注网易云 ✓');
});
test('pure and bridge expose status and POST-only follow; the follow route is session-bound', async () => {
  for (const kind of ['pure', 'bridge']) {
    let followed = false; const calls = [];
    const fixtureCall = async (route, data) => {
      calls.push({ route, data }); if (route.includes('/user/follow/')) followed = true;
      return ok({ profile: { userId: Author.profile.userId, followed } });
    };
    const root = path.join(__dirname, '..');
    const context = vm.createContext({ self: {}, URL, Buffer, console, require, __dirname, process: { env: {} }, NEAuthor: Author, fixtureCall });
    let send;
    if (kind === 'pure') {
      const source = fs.readFileSync(path.join(root, 'extension/lib/netease.js'), 'utf8');
      vm.runInContext(source.replace('  self.NEClient =', 'fetchProfile = async () => ({userId:7}); getJar = async () => ({}); weapi = fixtureCall; self.NEClient ='), context);
      send = (url, method = 'GET', body) => context.self.NEClient.handle(url, { method, body });
    } else {
      const source = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8').split('\nloadCookies();\nloadCollected();')[0];
      vm.runInContext(source + '\nfetchProfile = async () => ({userId:7}); weapi = fixtureCall; globalThis.fixtureRoute = route;', context);
      send = async (url, method = 'GET', body) => {
        let output;
        await context.fixtureRoute({ url, method, headers: { 'content-type': 'application/json' }, on(event, fn) {
          if (event === 'data') fn(JSON.stringify(body || {})); if (event === 'end') fn();
        } }, { writeHead() {}, end(value) { output = JSON.parse(value); } });
        return output;
      };
    }
    assert.equal((await send('/author/follow')).ok, false); assert.equal(calls.length, 0);
    assert.equal((await send('/author/status')).followed, false);
    assert.equal((await send('/author/follow', 'POST', { userId: '7' })).followed, true);
    assert.equal(calls.filter(item => item.route.includes('/user/follow/')).length, 1);
  }
  const background = fs.readFileSync(path.join(__dirname, '../extension/background.js'), 'utf8');
  const regex = background.match(/const sessionBound = (\/.*?\/)\.test\(pathname\)/)[1];
  assert.equal(vm.runInNewContext(regex + '.test("/author/follow")'), true);
});
