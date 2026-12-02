'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const root = path.join(__dirname, '..');
const profile = { userId: 7, nickname: 'Fixture User' };
const tick = () => new Promise(r => setImmediate(r));
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function harness(options = {}) {
  const store = options.store || {}, jar = options.jar || {};
  const settings = { mode: 'pure', bridgeUrl: 'http://127.0.0.1:16300', ...options.settings };
  let time = 10000;
  const calls = [], tabs = new Map();
  const alarmCreates = [], alarmClears = [];
  const cookieDomainMatches = (cookieDomain, queryDomain) => {
    const host = String(cookieDomain || '').replace(/^\./, '');
    const scope = String(queryDomain || '').replace(/^\./, '');
    return host === scope || host.endsWith('.' + scope);
  };
  const jarCookies = () => Object.entries(jar).map(([name, value]) => ({ name, value, domain: '.music.163.com' }));
  const allCookies = () => options.cookies || jarCookies();
  const urlCookies = () => Object.prototype.hasOwnProperty.call(options, 'urlCookies') ? options.urlCookies : allCookies();
  const browser = {
    storage: { local: { get: async key => structuredClone({ [key]: store[key] }),
      set: async data => Object.assign(store, structuredClone(data)) } },
    cookies: { getAll: async query => {
      if (query && 'url' in query) return urlCookies();
      if (query && 'domain' in query) return allCookies().filter(c => cookieDomainMatches(c.domain, query.domain));
      return allCookies();
    } },
    alarms: { create: async (name, info) => { alarmCreates.push({ name, info }); },
      clear: async name => { alarmClears.push(name); } },
    tabs: { create: async data => { const tab = { id: tabs.size + 1, ...data }; tabs.set(tab.id, tab); return tab; },
      get: async id => tabs.get(id), update: async (id, data) => Object.assign(tabs.get(id), data) },
  };
  const context = vm.createContext({ URL });
  vm.runInContext(fs.readFileSync(path.join(root, 'extension/lib/official-login.js'), 'utf8'), context);
  const make = () => context.NEOfficialLogin.create({ browser, now: () => time, getSettings: async () => ({ ...settings }),
    client: { handle: async route => { calls.push({ route }); return options.adopt ? options.adopt() : jar.MUSIC_U || options.cookies?.some(c => c.name === 'MUSIC_U') ? { loggedIn: true, profile } : { loggedIn: false }; } },
    bridgeApi: async (route, request, base) => { calls.push({ route, request, base }); return { loggedIn: true, profile }; },
  });
  return { store, jar, settings, calls, tabs, alarmCreates, alarmClears, make, flow: make(), advance: n => { time += n; } };
}
const change = (name = 'MUSIC_U', value = 'fixture-token', domain = '.music.163.com') => ({ removed: false, cookie: { name, value, domain } });

test('official login opens the real website, reuses its tab and connects on a cookie event without a popup', async () => {
  const h = harness();
  assert.equal((await h.flow.begin()).pending, true);
  assert.equal(h.tabs.get(1).url, 'https://music.163.com/');
  await h.flow.begin(); assert.equal(h.tabs.size, 1);
  h.jar.MUSIC_U = 'fixture-token'; h.jar.__csrf = 'fixture-csrf';
  await h.flow.onCookieChanged(change());
  assert.equal(h.store.ne_official_login_v1.status, 'done');
  assert.equal(h.calls.at(-1).route, '/login/adopt');
  assert.doesNotMatch(JSON.stringify(h.store), /fixture-token|fixture-csrf|Fixture User/);
});

test('an existing official website login is verified without opening another tab', async () => {
  const h = harness({ jar: { MUSIC_U: 'fixture-token' } });
  const result = await h.flow.begin();
  assert.equal(result.loggedIn, true); assert.equal(result.profile.userId, 7); assert.equal(h.tabs.size, 0);
});

test('waiting survives a worker restart and a subsequent cookie event completes it', async () => {
  const h = harness(); await h.flow.begin();
  const restarted = h.make();
  h.jar.MUSIC_U = 'fixture-token'; await restarted.onCookieChanged(change());
  assert.equal((await restarted.status()).status, 'done');
});

test('cookies alone and empty profiles never count as a verified login', async () => {
  for (const result of [{ loggedIn: false }, { loggedIn: true, profile: {} }, { loggedIn: true, profile: { userId: 0 } }]) {
    const h = harness({ jar: { MUSIC_U: 'fixture-token' }, adopt: () => result });
    assert.equal((await h.flow.begin({ open: false })).pending, true);
    assert.equal(h.store.ne_official_login_v1.status, 'waiting');
  }
});

test('official login accepts cookies set on any NetEase 163.com domain', async () => {
  for (const domain of ['163.com', '.163.com', '.music.163.com', 'interface.music.163.com']) {
    const h = harness();
    await h.flow.begin({ open: false });
    h.jar.MUSIC_U = 'fixture-token';
    await h.flow.onCookieChanged(change('MUSIC_U', 'fixture-token', domain));
    assert.equal(h.store.ne_official_login_v1.status, 'done', domain);
    assert.equal(h.calls.at(-1).route, '/login/adopt', domain);
  }
});

test('a domain cookie read recovers when URL reads cannot see the login cookie', async () => {
  const h = harness({
    urlCookies: [],
    cookies: [
      { name: 'MUSIC_U', value: 'fixture-token', domain: '.163.com' },
      { name: 'MUSIC_U', value: 'fixture-broad', domain: 'music.163.com' },
    ],
  });
  const result = await h.flow.begin({ open: false });
  assert.equal(result.loggedIn, true);
  assert.equal(h.calls.length, 1);
});

test('a waiting login schedules a fallback check and clears it after success', async () => {
  const h = harness();
  await h.flow.begin({ open: false });
  assert.ok(h.alarmCreates.some(a => a.name === 'ne_official_login_check'));
  h.jar.MUSIC_U = 'fixture-token'; h.advance(2001);
  assert.equal((await h.flow.status()).loggedIn, true);
  assert.ok(h.alarmClears.includes('ne_official_login_check'));
});

test('cancelled or expired attempts and unrelated cookie events cannot import a session', async () => {
  const h = harness(); await h.flow.begin();
  h.calls.length = 0;
  h.jar.MUSIC_U = 'fixture-token';
  await h.flow.onCookieChanged(change('MUSIC_U', 'fixture', '.example.com'));
  await h.flow.onCookieChanged({ ...change(), removed: true });
  assert.equal(h.calls.length, 0);
  await h.flow.cancel(); await h.flow.onCookieChanged(change());
  assert.equal(h.calls.length, 0);
  delete h.jar.MUSIC_U; await h.flow.begin(); h.calls.length = 0; h.advance(600001); h.jar.MUSIC_U = 'fixture-token';
  assert.equal((await h.flow.status()).status, 'expired'); assert.equal(h.calls.length, 0);
});

test('cancellation ignores a late verification result and a fresh attempt waits for it to settle', async () => {
  const gate = defer(); let first = true;
  const h = harness({ jar: { MUSIC_U: 'fixture-token' }, adopt: () => { if (first) { first = false; return gate.promise; } return { loggedIn: true, profile }; } });
  const pending = h.flow.begin({ open: false }); await tick();
  await h.flow.cancel(); gate.resolve({ loggedIn: true, profile });
  assert.equal((await pending).status, 'cancelled');
  assert.equal((await h.flow.begin({ open: false })).status, 'done');
});

test('a csrf update during verification triggers another check when the first check fails', async () => {
  const gate = defer(); let first = true;
  const h = harness({ adopt: () => { if (!h.jar.MUSIC_U) return { loggedIn: false }; if (first) { first = false; return gate.promise; } return { loggedIn: true, profile }; } });
  await h.flow.begin(); h.calls.length = 0; h.jar.MUSIC_U = 'fixture-token';
  const initial = h.flow.onCookieChanged(change()); await tick();
  h.jar.__csrf = 'fixture-csrf'; const second = h.flow.onCookieChanged(change('__csrf'));
  gate.resolve({ loggedIn: false }); await Promise.all([initial, second]);
  assert.equal(h.calls.length, 2); assert.equal(h.store.ne_official_login_v1.status, 'done');
});

test('settings changes stop pending login and bridge credentials are pinned to the validated loopback address', async () => {
  const h = harness(); await h.flow.begin(); h.calls.length = 0; h.settings.mode = 'bridge'; h.jar.MUSIC_U = 'fixture-token';
  assert.equal((await h.flow.status()).status, 'cancelled'); assert.equal(h.calls.length, 0);
  const bridge = harness({ settings: { mode: 'bridge' }, jar: { MUSIC_U: 'fixture-token', tracking: 'exclude' } });
  assert.equal((await bridge.flow.begin()).loggedIn, true);
  assert.equal(bridge.calls[0].base, 'http://127.0.0.1:16300');
  assert.deepEqual({ ...bridge.calls[0].request.body.cookies }, { MUSIC_U: 'fixture-token' });
  const remote = harness({ settings: { mode: 'bridge', bridgeUrl: 'https://example.com' }, jar: { MUSIC_U: 'fixture-token' } });
  assert.equal((await remote.flow.begin()).status, 'failed'); assert.equal(remote.calls.length, 0);
});

function serverHarness(valid = true) {
  let saved; const requests = [];
  const context = vm.createContext({ require: name => name === 'fs' ? { writeFileSync: (_, data) => { saved = JSON.parse(data); } } : require(name),
    __dirname: '/fixture', process: { env: {} }, Buffer, URL, URLSearchParams, AbortSignal, console,
    fetch: async (url, init) => { requests.push({ url, init }); return { status: 200, headers: { getSetCookie: () => [] },
      text: async () => JSON.stringify(valid ? { code: 200, profile } : { code: 301 }) }; },
  });
  const source = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8').split('\nloadCookies();\nloadCollected();')[0];
  vm.runInContext(source + "\ncookies = { MUSIC_U: 'fixture-old' }; globalThis.routeFixture = route; globalThis.jarFixture = () => cookies;", context);
  return { requests, get saved() { return saved; }, jar: context.jarFixture, async send(body, { method = 'POST', origin = 'chrome-extension://fixtureextensionid' } = {}) {
    const req = new EventEmitter(); Object.assign(req, { method, url: '/login/adopt', headers: { origin } });
    let status, result;
    const pending = context.routeFixture(req, { writeHead(code) { status = code; }, end(data) { result = JSON.parse(data); } });
    req.emit('data', JSON.stringify(body)); req.emit('end'); await pending;
    return { status, result };
  } };
}

test('bridge import validates the official cookie, persists allowed names and returns no credentials', async () => {
  const h = serverHarness(); const { status, result } = await h.send({ cookies: { MUSIC_U: 'fixture-new', __csrf: 'fixture-csrf', tracking: 'exclude' } });
  assert.equal(status, 200); assert.equal(result.loggedIn, true);
  assert.deepEqual(h.saved, { MUSIC_U: 'fixture-new', __csrf: 'fixture-csrf' });
  assert.doesNotMatch(JSON.stringify(result), /fixture-new|fixture-csrf/);
});

test('bridge import preserves the previous session on validation failure and rejects website origins or malformed credentials', async () => {
  const h = serverHarness(false);
  assert.equal((await h.send({ cookies: { MUSIC_U: 'fixture-new' } })).result.loggedIn, false);
  assert.equal(h.jar().MUSIC_U, 'fixture-old'); assert.equal(h.saved, undefined);
  assert.equal((await h.send({ cookies: { MUSIC_U: 'fixture-new' } }, { origin: 'https://example.com' })).status, 403);
  assert.equal((await h.send({ cookies: { MUSIC_U: 'bad\r\nvalue' } })).status, 400);
  assert.equal((await h.send({}, { method: 'GET' })).status, 405);
});


test('a verified pure website session can connect without any readable MUSIC_U', async () => {
  const h = harness({ adopt: () => ({ loggedIn: true, profile }) });
  const result = await h.flow.begin({ open: false });
  assert.equal(result.loggedIn, true);
  assert.equal(h.store.ne_official_login_v1.status, 'done');
  assert.equal(h.tabs.size, 0);
});
