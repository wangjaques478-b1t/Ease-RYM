'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../extension', file), 'utf8');
const profile = { userId: 42, nickname: 'Web User', avatarUrl: 'https://example.test/avatar' };
const tick = () => new Promise(resolve => setImmediate(resolve));

// Run the serialized injection in a distinct VM, as Chrome does. No shared closure,
// website account globals, real credentials or real network calls are used.
function harness(options = {}) {
  const store = structuredClone(options.store || {}), requests = [], browserWrites = [], injections = [];
  let rules = [];
  const tabs = options.tabs || [{ id: 1, url: 'https://music.163.com/', active: true }];
  const pages = new Map();
  const chrome = {
    runtime: { id: 'fixtureextensionid', getManifest: () => ({ version: '0.2.25' }) },
    extension: { inIncognitoContext: false },
    storage: { local: {
      get: async key => ({ [key]: structuredClone(store[key]) }),
      set: async value => Object.assign(store, structuredClone(value)),
      remove: async key => { delete store[key]; },
    } },
    cookies: {
      getAll: async query => {
        if (options.cookieRead) return options.cookieRead(query);
        return structuredClone(options.cookies || []);
      },
      set: async c => browserWrites.push(c), remove: async () => {},
    },
    declarativeNetRequest: {
      getSessionRules: async () => rules,
      updateSessionRules: async r => { rules = structuredClone(r.addRules); },
    },
    tabs: { query: async () => tabs },
    scripting: { executeScript: async injection => {
      injections.push(injection);
      if (options.injectError || options.closeOnWrite && injection.files) throw Error('fixture permission or closed tab error');
      const tab = tabs.find(t => t.id === injection.target.tabId);
      if (!tab) throw Error('closed tab');
      let page = pages.get(tab.id);
      if (!page) {
        page = vm.createContext({ URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
          location: { origin: options.navigated ? 'https://other.test' : new URL(tab.url).origin },
          document: { cookie: '__csrf=page-csrf' }, self: {},
          fetch: async (url, init) => {
            const request = { via: 'web', tabId: tab.id, url, init }; requests.push(request);
            if (options.pageGate) await options.pageGate;
            if (options.networkError) throw Error('fixture offline');
            const body = options.pageResponse ? options.pageResponse(request) : url.includes('account/get')
              ? { code: 200, profile, account: { token: 'must-not-leak' } } : { code: 200 };
            return { status: options.httpStatus || 200, json: async () => structuredClone(body) };
          },
        });
        pages.set(tab.id, page);
      }
      if (injection.files) {
        // Capture the plaintext payload at the crypto boundary to test page-local CSRF.
        page.self.NEWeapi = { weapiForm: async payload => ({ params: JSON.stringify(payload) }) };
        return [{ result: null }];
      }
      const run = vm.runInContext('(' + injection.func.toString() + ')', page);
      return [{ result: await run(structuredClone(injection.args[0])) }];
    } },
  };
  if (options.noScripting) delete chrome.scripting;
  const context = vm.createContext({ chrome, self: {}, URL, URLSearchParams,
    console: { warn() {} }, NEWeapi: { weapiForm: async p => ({ params: JSON.stringify(p) }) },
    fetch: async (url, init) => {
      requests.push({ via: 'worker', url, init });
      return { status: 200, text: async () => JSON.stringify({ code: 301 }) };
    },
  });
  vm.runInContext(read('lib/web-session.js'), context);
  vm.runInContext(read('lib/session-cookie.js'), context);
  vm.runInContext(read('lib/page-request.js'), context);
  vm.runInContext(read('lib/netease.js'), context);
  return { store, requests, browserWrites, injections, tabs, web: context.NEWebSession, client: context.self.NEClient };
}

test('a live website account logs in even when the worker cannot read MUSIC_U and its API would reject authentication', async () => {
  const h = harness();
  const health = await h.client.handle('/health');
  assert.equal(health.loggedIn, true); assert.equal(health.profile.userId, 42);
  assert.equal(h.requests.some(r => r.via === 'worker'), false);
  assert.equal(h.requests[0].init.credentials, 'include');
  assert.equal(h.injections[0].world, 'ISOLATED');
  assert.doesNotMatch(JSON.stringify(health), /must-not-leak|token/);
  assert.equal(h.browserWrites.length, 0);
});

test('collect and follow use the same website session and page CSRF after a worker restart', async () => {
  const h = harness({ store: { ne_cookies: { MUSIC_U: 'stale-background', __csrf: 'stale-csrf' } } });
  for (const route of ['/album/collect', '/artist/follow']) {
    const result = await h.client.handle(route, { body: { id: 11 } });
    assert.equal(result.ok, true);
  }
  const writes = h.requests.filter(r => /\/(album|artist)\/sub/.test(r.url));
  assert.equal(writes.length, 2);
  for (const r of writes) {
    assert.equal(r.via, 'web'); assert.equal(r.tabId, 1);
    assert.equal(new URL(r.url).searchParams.get('csrf_token'), 'page-csrf');
    assert.equal(JSON.parse(new URLSearchParams(r.init.body).get('params')).csrf_token, 'page-csrf');
    assert.equal(r.init.headers.Cookie, undefined);
  }
  assert.deepEqual(h.store.ne_collected.ids, ['11']);
});

test('page metadata, an empty profile and a failing HTTP response cannot establish a login', async () => {
  for (const options of [{ pageResponse: () => ({ code: 200, profile: {} }) },
    { pageResponse: () => ({ code: 301, profile }) }, { httpStatus: 503 }]) {
    const h = harness(options);
    assert.equal((await h.client.handle('/health')).loggedIn, false);
    assert.equal(h.web.active(), false);
  }
});

test('no page, revoked permissions and a tab navigated off NetEase fail cleanly', async () => {
  for (const options of [{ tabs: [] }, { injectError: true }, { noScripting: true }, { navigated: true }, { networkError: true }]) {
    const h = harness(options);
    assert.equal((await h.client.handle('/login/adopt')).loggedIn, false);
    assert.equal(h.web.active(), false);
    assert.equal(h.browserWrites.length, 0);
    if (options.navigated) assert.equal(h.requests.length, 0);
  }
});

test('only exact HTTPS NetEase tabs in the current browsing context are eligible', async () => {
  const h = harness({ tabs: [
    { id: 1, url: 'https://music.163.com.evil.test/' },
    { id: 2, url: 'https://music.163.com/', incognito: true },
    { id: 3, url: 'http://music.163.com/' },
    { id: 4, url: 'https://music.163.com/#/discover' },
  ] });
  assert.ok(await h.web.account());
  assert.deepEqual(h.requests.map(r => r.tabId), [4]);
  for (const url of ['https://evil.test/api/album/sub', 'https://music.163.com/api/login/qrcode/unikey',
    'https://music.163.com/api/logout', 'https://music.163.com/login']) {
    assert.equal(await h.web.request(url), null);
  }
});

test('manual logout survives reopen, and explicit adopt reconnects the website account', async () => {
  const h = harness({ store: { ne_logged_out: true } });
  assert.equal((await h.client.handle('/health')).loggedIn, false);
  assert.equal(h.requests.length, 0);
  assert.equal((await h.client.handle('/login/adopt')).loggedIn, true);
  await h.client.handle('/logout');
  assert.equal((await h.client.handle('/health')).loggedIn, false);
  assert.equal(h.web.active(), false);
});

test('a late account result cannot reactivate a reset website session; concurrent checks share one request', async () => {
  let release;
  const h = harness({ pageGate: new Promise(resolve => { release = resolve; }) });
  const first = h.web.account(), second = h.web.account();
  await tick(); assert.equal(h.requests.length, 1);
  h.web.reset(); release();
  assert.equal(await first, null); assert.equal(await second, null);
  assert.equal(h.web.active(), false);
});

test('a closed website tab cannot silently redirect a write to the worker Cookie jar', async () => {
  const h = harness(); await h.web.account(); h.tabs.length = 0;
  const result = await h.web.request('https://music.163.com/weapi/album/sub', { method: 'POST', payload: { id: 11 } });
  assert.equal(result.networkError, true);
  assert.equal(h.requests.some(r => r.via === 'worker'), false);
});

test('cookie import filters sibling sites, expired cookies, non-root paths and other partitions without writing the browser', async () => {
  const h = harness({ tabs: [], cookies: [
    { name: 'MUSIC_U', value: 'sibling-secret', domain: 'mail.163.com', path: '/' },
    { name: 'MUSIC_U', value: 'scoped-secret', domain: '.music.163.com', path: '/other' },
    { name: 'MUSIC_U', value: 'partition-secret', domain: '.music.163.com', path: '/', partitionKey: { topLevelSite: 'https://other.test' } },
    { name: 'MUSIC_U', value: 'broad-secret', domain: '.163.com', path: '/' },
    { name: 'MUSIC_U', value: 'website-secret', domain: '.music.163.com', path: '/' },
    { name: 'expired', value: 'expired-secret', domain: '.music.163.com', path: '/', expirationDate: 1 },
  ] });
  await h.client.handle('/login/adopt');
  assert.deepEqual(h.store.ne_cookies, { MUSIC_U: 'website-secret' });
  assert.equal(h.browserWrites.length, 0);
});

test('one failed Cookie query does not prevent the independent domain fallback', async () => {
  const h = harness({ tabs: [], cookieRead: async query => {
    if (query.url) throw Error('fixture URL read denied');
    return [{ name: 'MUSIC_U', value: 'domain-fixture', domain: '.music.163.com', path: '/' }];
  } });
  await h.client.handle('/login/adopt');
  assert.equal(h.store.ne_cookies.MUSIC_U, 'domain-fixture');
});

test('probe accepts the website account even without a worker cookie or successful worker API', async () => {
  const h = harness(); const result = await h.client.handle('/probe');
  assert.equal(result.steps.find(s => s.name === 'Cookie 被服务器接受').pass, true);
  assert.equal(result.steps.find(s => s.name === '官网页面连接').pass, true);
  assert.equal(result.pass, true);
});


test('a lost website session during collection never retries the write using stale worker credentials', async () => {
  const h = harness({ closeOnWrite: true, store: { ne_cookies: { MUSIC_U: 'worker-stale' } } });
  const result = await h.client.handle('/album/collect', { body: { id: 11 } });
  assert.equal(result.ok, false);
  assert.equal(h.requests.some(r => /\/(album|artist)\/(sub|unsub)/.test(r.url)), false);
  assert.equal(h.store.ne_collected, undefined);
});
