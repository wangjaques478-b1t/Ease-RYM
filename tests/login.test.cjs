'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../extension');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const profile = { userId: 1, nickname: 'Fixture User', avatarUrl: '' };

// All credentials below are synthetic fixtures; tests never contact NetEase.
function clientHarness(options = {}) {
  const store = options.store || {}, browser = { ...options.browser };
  const h = { store, browser, requests: [], rules: [], captures: [] };
  const context = vm.createContext({
    self: {}, URL, URLSearchParams,
    console: { warn() {} },
    NEWeapi: { weapiForm: async payload => ({ params: JSON.stringify(payload) }) },
    chrome: {
      runtime: { id: 'fixtureextensionid' },
      storage: { local: {
        get: async key => structuredClone({ [key]: store[key] }),
        set: async next => { Object.assign(store, structuredClone(next)); },
      } },
      cookies: {
        getAll: async () => Object.entries(options.staleBrowser || browser).map(([name, value]) => ({ name, value, path: '/', domain: '.music.163.com' })),
        set: async cookie => {
          if (options.cookieGate) await options.cookieGate.promise;
          browser[cookie.name] = cookie.value; return cookie;
        },
        remove: async cookie => { delete browser[cookie.name]; },
      },
      declarativeNetRequest: {
        getSessionRules: async () => structuredClone(h.rules),
        updateSessionRules: async update => {
          if (options.rulesGate) await options.rulesGate.promise;
          h.rules = structuredClone(update.addRules);
        },
      },
    },
    fetch: async (url, init) => {
      h.requests.push({ url, init });
      let json;
      if (url.includes('/login/qrcode/unikey')) {
        json = options.createResponse || { code: 200, unikey: 'fixture-key' };
      } else if (url.includes('/login/qrcode/client/login')) {
        for (const header of options.headers || []) {
          // Match onHeadersReceived: enqueue each response header without awaiting it.
          h.captures.push(h.client.captureSetCookie([header]));
        }
        json = options.pollResponse || { code: 803 };
      } else if (url.includes('/api/search/get')) {
        json = { code: 200, result: { albums: [], songs: [] } };
      } else {
        const cookie = h.rules.find(r => r.id === 9001)?.action.requestHeaders.find(x => x.header === 'cookie')?.value || '';
        const valid = cookie.includes('MUSIC_U=' + (options.acceptCookie || 'fixture-fresh'));
        json = url.includes('/album/sub') ? { code: valid ? 200 : 301 }
          : valid && !options.rejectProfile ? { code: 200, profile: options.emptyProfile ? {} : profile } : { code: 301 };
      }
      return { status: 200, text: async () => JSON.stringify(json) };
    },
  });
  vm.runInContext(read('lib/session-cookie.js'), context);
  vm.runInContext(read('lib/page-request.js'), context);
  vm.runInContext(read('lib/netease.js'), context);
  h.client = context.self.NEClient;
  return h;
}

test('QR login succeeds with an empty browser session, persists credentials, then allows collection and worker restart', async () => {
  const h = clientHarness({ headers: ['MUSIC_U=fixture-fresh; Path=/; HttpOnly', '__csrf=fixture-csrf; Path=/'] });
  const result = await h.client.handle('/login/qrcode/check?key=fixture-key');
  assert.equal(result.loggedIn, true); assert.equal(result.profile.nickname, 'Fixture User');
  assert.deepEqual(h.store.ne_cookies, { MUSIC_U: 'fixture-fresh', __csrf: 'fixture-csrf' });
  assert.equal((await h.client.handle('/album/collect', { body: { id: 22 } })).ok, true);
  const restarted = clientHarness({ store: h.store });
  assert.equal((await restarted.client.handle('/health')).loggedIn, true);
  assert.equal(h.requests.some(r => /music\.163\.com\/$/.test(r.url)), false);
});

test('QR polling reads Cookie from the response body even without a Set-Cookie event', async () => {
  for (const body of [{ code: 803, cookie: 'MUSIC_U=fixture-fresh; __csrf=fixture-csrf' },
    { data: { code: 803, cookie: { MUSIC_U: 'fixture-fresh', __csrf: 'fixture-csrf' } } }]) {
    const h = clientHarness({ pollResponse: body });
    const result = await h.client.handle('/login/qrcode/check?key=fixture-key');
    assert.equal(result.loggedIn, true); assert.equal(h.captures.length, 0);
    assert.equal(h.requests[0].url, 'https://music.163.com/weapi/login/qrcode/client/login?csrf_token=');
    const params = JSON.parse(new URLSearchParams(h.requests[0].init.body).get('params'));
    assert.equal(params.type, 1); assert.equal(params.key, 'fixture-key');
    assert.deepEqual(h.store.ne_cookies, { MUSIC_U: 'fixture-fresh', __csrf: 'fixture-csrf' });
    assert.equal(h.browser.MUSIC_U, 'fixture-fresh');
    assert.equal(h.store.ne_qr_diagnostic.source, 'body');
    assert.equal(h.store.ne_qr_diagnostic.stage, 'verified');
    assert.doesNotMatch(JSON.stringify(result), /fixture-fresh|fixture-csrf/);
    assert.doesNotMatch(JSON.stringify(h.store.ne_qr_diagnostic), /fixture-key|fixture-fresh|Fixture User/);
  }
});

test('new QR generation accepts nested unikey and uses the same type and host as polling', async () => {
  const h = clientHarness({ createResponse: { code: 200, data: { unikey: 'fixture-key' } } });
  const result = await h.client.handle('/login/qrcode');
  assert.equal(result.ok, true); assert.equal(result.key, 'fixture-key');
  assert.equal(h.requests[0].url, 'https://music.163.com/weapi/login/qrcode/unikey?csrf_token=');
  assert.equal(JSON.parse(new URLSearchParams(h.requests[0].init.body).get('params')).type, 1);
});

test('body Cookie parser preserves equals and ignores attributes, malformed names and control characters', () => {
  const { parse } = require('../extension/lib/session-cookie.js');
  assert.deepEqual(parse(['MUSIC_U=fixture==; Path=/; HttpOnly; SameSite=None',
    '__csrf=fixture-csrf; Domain=.music.163.com; Expires=Wed, 01 Jan 2030 00:00:00 GMT']), {
    MUSIC_U: 'fixture==', __csrf: 'fixture-csrf',
  });
  assert.deepEqual(parse({ MUSIC_U: 'fixture', Path: '/', invalid: 'bad\r\nvalue', 'bad name': 'bad' }), { MUSIC_U: 'fixture' });
});

test('rejected login codes are surfaced as terminal failures and retained without raw response details', async () => {
  const h = clientHarness({ pollResponse: { code: -462, message: 'fixture-secret-response', verifyToken: 'fixture-secret' } });
  const result = await h.client.handle('/login/qrcode/check?key=fixture-key');
  assert.equal(result.ok, false); assert.equal(result.terminal, true); assert.equal(result.code, -462);
  assert.match(result.message, /额外验证/);
  assert.equal(h.store.ne_qr_diagnostic.stage, 'rejected');
  assert.equal(h.store.ne_qr_diagnostic.code, -462);
  assert.doesNotMatch(JSON.stringify([result, h.store.ne_qr_diagnostic]), /fixture-secret/);
});

test('probe shows the persisted QR status code after a worker restart without exposing login material', async () => {
  const h = clientHarness({ pollResponse: { code: 8821, verifyToken: 'fixture-secret' } });
  await h.client.handle('/login/qrcode/check?key=fixture-key');
  const restarted = clientHarness({ store: h.store });
  const result = await restarted.client.handle('/probe');
  const step = result.steps.find(s => s.name === '最近一次扫码登录');
  assert.match(step.detail, /8821/); assert.match(step.detail, /type=1/); assert.match(step.detail, /music\.163\.com/);
  assert.doesNotMatch(JSON.stringify(result), /fixture-secret|fixture-key/);
});

test('account validation waits for delayed Cookie writes and rule updates', async () => {
  const gate = defer(), rulesGate = defer(), options = { cookieGate: gate,
    headers: ['MUSIC_U=fixture-fresh; Path=/', '__csrf=fixture-csrf; Path=/'] };
  const h = clientHarness(options);
  const pending = h.client.handle('/login/qrcode/check?key=fixture-key');
  await tick();
  assert.equal(h.requests.filter(r => r.url.includes('account/get')).length, 0);
  options.rulesGate = rulesGate;
  gate.resolve(); await tick();
  assert.equal(h.requests.filter(r => r.url.includes('account/get')).length, 0);
  rulesGate.resolve();
  assert.equal((await pending).loggedIn, true);
  const rule = h.rules.find(r => r.id === 9001);
  assert.match(rule.action.requestHeaders.find(x => x.header === 'cookie').value, /__csrf=fixture-csrf/);
});

test('a stale browser Cookie snapshot cannot overwrite freshly captured QR credentials', async () => {
  const h = clientHarness({ store: { ne_cookies: { MUSIC_U: 'fixture-old' } },
    staleBrowser: { MUSIC_U: 'fixture-old' }, headers: ['MUSIC_U=fixture-fresh; Path=/'] });
  assert.equal((await h.client.handle('/login/qrcode/check?key=fixture-key')).loggedIn, true);
  assert.equal(h.store.ne_cookies.MUSIC_U, 'fixture-fresh');
});

test('803 without a valid session, or with a rejected account response, is not reported as logged in', async () => {
  for (const options of [{}, { headers: ['MUSIC_U=fixture-fresh; Path=/'], rejectProfile: true },
    { headers: ['MUSIC_U=fixture-fresh; Path=/'], emptyProfile: true }]) {
    const result = await clientHarness(options).client.handle('/login/qrcode/check?key=fixture-key');
    assert.equal(result.code, 803); assert.equal(result.loggedIn, false);
    assert.equal(result.loginPending, true); assert.equal(result.ok, false);
  }
});

test('Cookie deletions and logout remove stale authentication from storage and request rules', async () => {
  const h = clientHarness();
  await Promise.all([h.client.captureSetCookie(['MUSIC_U=fixture-fresh; Path=/']),
    h.client.captureSetCookie(['__csrf=fixture-csrf; Path=/'])]);
  await h.client.captureSetCookie(['MUSIC_U=; Max-Age=0; Path=/']);
  assert.equal(h.store.ne_cookies.MUSIC_U, undefined);
  await h.client.handle('/logout');
  assert.deepEqual(h.store.ne_cookies, {});
  // 没有 Cookie 时整条通用规则都不再安装（比以前更严），任何规则都不该再加 cookie 头
  const general = h.rules.find(r => r.id === 9001) || { action: { requestHeaders: [] } };
  assert.equal(general.action.requestHeaders.some(x => x.header === 'cookie'), false);
});

test('explicitly adopting a web login can replace an old saved token', async () => {
  const h = clientHarness({ store: { ne_cookies: { MUSIC_U: 'fixture-old' } }, browser: { MUSIC_U: 'fixture-fresh' } });
  assert.equal((await h.client.handle('/login/adopt')).loggedIn, true);
  assert.equal(h.store.ne_cookies.MUSIC_U, 'fixture-fresh');
});

test('request rules are extension-scoped and QR polling has a higher-priority stale-Cookie removal rule', async () => {
  const h = clientHarness({ headers: ['MUSIC_U=fixture-fresh; Path=/'] });
  await h.client.handle('/login/qrcode/check?key=fixture-key');
  for (const rule of h.rules) assert.deepEqual(rule.condition.initiatorDomains, ['fixtureextensionid']);
  const qr = h.rules.find(r => r.id === 9002), general = h.rules.find(r => r.id === 9001);
  assert.ok(qr.priority > general.priority);
  assert.equal(qr.action.requestHeaders[0].operation, 'remove');
  const regex = new RegExp(qr.condition.regexFilter);
  assert.ok(regex.test('https://music.163.com/weapi/login/qrcode/client/login?csrf_token='));
  assert.ok(regex.test('https://music.163.com/weapi/login/qrcode/unikey?csrf_token='));
  assert.ok(regex.test('https://interface.music.163.com/api/login/qrcode/client/login'));
  assert.equal(regex.test('https://music.163.com/weapi/w/nuser/account/get?csrf_token='), false);
});

function popupHarness() {
  const nodes = new Map(), requests = [], shown = [], hints = [];
  const node = () => ({ style: {}, value: '', textContent: '', setAttribute() {}, appendChild() {}, addEventListener() {} });
  const context = vm.createContext({
    document: { getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); } },
    window: { addEventListener() {} },
    chrome: { runtime: { sendMessage(msg, callback) { requests.push({ msg, callback }); } } },
    setInterval: () => 1, clearInterval() {},
    show: (type, value) => shown.push({ type, value }), hint: value => hints.push(value),
  });
  context.NEAuthorLinks = { mount: () => ({ refresh() {} }) };
  vm.runInContext(read('popup.js').replace('loadSettings().then(refresh);', `
    showLoading = () => {};
    showQr = data => show('qr', data.key);
    showLoggedIn = data => show('logged-in', data.nickname);
    setQrHint = value => hint(value);
    showOfficialWaiting = data => show('official-waiting', data.status);
    showLoggedOut = () => show('logged-out');
    globalThis.flow = { startLogin, checkQr, stopPoll, startOfficialLogin, checkOfficialLogin, refresh, key: () => pollKey };
  `), context);
  return { requests, shown, hints, flow: context.flow };
}
async function begin(h, key = 'fixture-key', via = 'pure') {
  const pending = h.flow.startLogin(); h.requests.at(-1).callback({ ok: true, key, via }); await pending;
}

test('popup allows one poll in flight and never treats 803 alone as success', async () => {
  const h = popupHarness(); await begin(h);
  const first = h.flow.checkQr(), second = h.flow.checkQr();
  assert.equal(h.requests.filter(r => r.msg.path.includes('/check')).length, 1);
  assert.equal(h.requests.at(-1).msg.options.loginBackend, 'pure');
  h.requests.at(-1).callback({ code: 803, loggedIn: false, loginPending: true });
  await Promise.all([first, second]);
  assert.equal(h.shown.some(x => x.type === 'logged-in'), false);
  assert.equal(h.flow.key(), 'fixture-key');
});

test('popup bounds confirmation retries and shows the verified profile on success', async () => {
  const h = popupHarness(); await begin(h);
  for (let i = 0; i < 5; i++) {
    const pending = h.flow.checkQr();
    h.requests.at(-1).callback({ code: 803, loggedIn: false, loginPending: true }); await pending;
  }
  assert.equal(h.flow.key(), null); assert.match(h.hints.at(-1), /尚未完成登录/);
  await begin(h, 'fixture-new', 'bridge');
  const pending = h.flow.checkQr();
  assert.equal(h.requests.at(-1).msg.options.loginBackend, 'bridge');
  h.requests.at(-1).callback({ code: 803, loggedIn: true, profile: { nickname: 'Fixture User' } }); await pending;
  assert.equal(h.shown.at(-1).type, 'logged-in'); assert.equal(h.flow.key(), null);
});

test('popup stops and shows a rejected login code instead of continuing a silent polling loop', async () => {
  const h = popupHarness(); await begin(h);
  const pending = h.flow.checkQr();
  h.requests.at(-1).callback({ ok: false, terminal: true, code: 8821, message: '网易云拒绝了当前扫码登录方式' });
  await pending;
  assert.equal(h.flow.key(), null); assert.match(h.hints.at(-1), /8821/);
});

test('late QR creation and polling results from an older login attempt are ignored', async () => {
  const h = popupHarness();
  const first = h.flow.startLogin(), older = h.requests.at(-1);
  const second = h.flow.startLogin(), newer = h.requests.at(-1);
  newer.callback({ ok: true, key: 'fixture-new' }); await second;
  older.callback({ ok: true, key: 'fixture-old' }); await first;
  assert.equal(h.flow.key(), 'fixture-new');
  const poll = h.flow.checkQr(), response = h.requests.at(-1);
  await begin(h, 'fixture-newer');
  response.callback({ loggedIn: true, profile: { nickname: 'Old attempt' } }); await poll;
  assert.equal(h.shown.some(x => x.type === 'logged-in'), false);
  assert.equal(h.flow.key(), 'fixture-newer');
});

function backgroundHarness(mode = 'pure') {
  let listener, headersListener, beforeListener, beforeOptions;
  const calls = [], captures = [], requestCaptures = [];
  const context = vm.createContext({
    importScripts() {}, console, AbortSignal,
    NEOffscreenSession: { captureRequestHeaders: details => { requestCaptures.push(details); } },
    NEClient: { handle: async () => ({ ok: false, offline: true }), captureSetCookie: async values => captures.push(values) },
    fetch: async () => { calls.push('bridge'); return { ok: true, text: async () => '{"ok":true}' }; },
    chrome: {
      storage: { local: { get: async () => ({ mode }) } },
      webRequest: { onHeadersReceived: { addListener(fn) { headersListener = fn; } },
        onBeforeSendHeaders: { addListener(fn, filter, options) { beforeListener = fn; beforeOptions = { filter, options }; } } },
      runtime: {
        getURL: () => 'chrome-extension://fixtureextensionid/',
        onStartup: { addListener() {} }, onInstalled: { addListener() {} },
        onMessage: { addListener(fn) { listener = fn; } },
      },
    },
  });
  vm.runInContext(read('background.js'), context);
  return { calls, captures, requestCaptures, beforeOptions, before: d => beforeListener(d), headers: d => headersListener(d), send: (path, options) => new Promise(resolve => listener({
    type: 'api', path, options,
  }, {}, resolve)) };
}

test('QR login does not silently fall back to another Cookie jar; explicit poll backend stays pinned', async () => {
  const h = backgroundHarness();
  for (const p of ['/login/qrcode', '/login/qrcode/check?key=fixture-key']) assert.equal((await h.send(p)).offline, true);
  assert.equal(h.calls.length, 0);
  await h.send('/search/album?q=test'); assert.equal(h.calls.length, 1);
  const pinned = backgroundHarness('bridge');
  assert.equal((await pinned.send('/login/qrcode/check?key=fixture-key', { loginBackend: 'pure' })).via, 'pure');
  assert.equal(pinned.calls.length, 0);
});

test('response Cookie capture accepts extension requests and ignores webpage requests', async () => {
  const h = backgroundHarness(), responseHeaders = [{ name: 'Set-Cookie', value: 'MUSIC_U=fixture-fresh; Path=/' }];
  h.headers({ initiator: 'https://music.163.com', responseHeaders });
  h.headers({ initiator: 'chrome-extension://fixtureextensionid', responseHeaders });
  await tick(); assert.equal(h.captures.length, 1);
});

test('bridge QR confirmation and health both require a verified profile, not just a stored Cookie', async () => {
  for (const verified of [false, true]) {
    const context = vm.createContext({ require, __dirname: '/fixture', process: { env: {} },
      Buffer, URL, console, fixtureProfile: verified ? profile : null });
    const code = fs.readFileSync(path.join(root, '../server/server.js'), 'utf8');
    vm.runInContext(code.split('\nloadCookies();\nloadCollected();')[0] + `
      weapi = async () => ({ json: { code: 803 } });
      netease = async () => ({ json: { code: 803 } });
      isLoggedIn = () => true;
      fetchProfile = async () => fixtureProfile;
      globalThis.fixtureRoute = route;
    `, context);
    for (const url of ['/login/qrcode/check?key=fixture-key', '/health']) {
      let output;
      await context.fixtureRoute({ url, method: 'GET', headers: {} }, {
        writeHead() {}, end(text) { output = JSON.parse(text); },
      });
      assert.equal(output.loggedIn, verified);
    }
  }
});

test('bridge login also saves response-body credentials and validates the account without opening the website', async () => {
  let saved = null;
  const requests = [];
  const context = vm.createContext({
    require: name => name === 'fs' ? { writeFileSync(file, data) { saved = JSON.parse(data); } } : require(name),
    __dirname: '/fixture', process: { env: {} }, Buffer, URL, URLSearchParams, AbortSignal, console,
    fetch: async (url, init) => {
      requests.push({ url, init });
      const body = url.includes('/login/qrcode/client/login')
        ? { code: 803, cookie: 'MUSIC_U=fixture-fresh; __csrf=fixture-csrf' }
        : init.headers.Cookie?.includes('MUSIC_U=fixture-fresh') ? { code: 200, profile } : { code: 301 };
      return { status: 200, headers: { getSetCookie: () => [] }, text: async () => JSON.stringify(body) };
    },
  });
  const code = fs.readFileSync(path.join(root, '../server/server.js'), 'utf8');
  vm.runInContext(code.split('\nloadCookies();\nloadCollected();')[0] + '\nglobalThis.fixtureRoute = route;', context);
  let output;
  await context.fixtureRoute({ url: '/login/qrcode/check?key=fixture-key', method: 'GET', headers: {} }, {
    writeHead() {}, end(text) { output = JSON.parse(text); },
  });
  assert.equal(output.loggedIn, true); assert.equal(saved.MUSIC_U, 'fixture-fresh');
  assert.equal(requests[0].url, 'https://music.163.com/weapi/login/qrcode/client/login?csrf_token=');
  const bridgeForm = new URLSearchParams(requests[0].init.body);
  assert.ok(bridgeForm.get('params') && bridgeForm.get('encSecKey'));
  assert.equal(requests[0].init.headers.Cookie, undefined);
  assert.doesNotMatch(JSON.stringify(output), /fixture-fresh|fixture-csrf/);
});


test('popup default login requests the official flow and shows only verified completion', async () => {
  const h = popupHarness();
  const start = h.flow.startOfficialLogin();
  assert.equal(h.requests.at(-1).msg.type, 'startOfficialLogin');
  h.requests.at(-1).callback({ ok: true, pending: true, status: 'waiting' }); await start;
  assert.equal(h.shown.at(-1).type, 'official-waiting');
  const first = h.flow.checkOfficialLogin(), second = h.flow.checkOfficialLogin();
  assert.equal(h.requests.filter(r => r.msg.type === 'getOfficialLoginStatus').length, 1);
  h.requests.at(-1).callback({ ok: true, loggedIn: true, profile }); await Promise.all([first, second]);
  assert.equal(h.shown.at(-1).type, 'logged-in');
  assert.equal(h.requests.some(r => r.msg.path?.includes('qrcode')), false);
});

test('popup checks and restores an official login attempt when reopened', async () => {
  const h = popupHarness(), pending = h.flow.refresh();
  assert.equal(h.requests.at(-1).msg.type, 'api');
  assert.equal(h.requests.at(-1).msg.path, '/health');
  h.requests.at(-1).callback({ ok: true, loggedIn: false }); await tick();
  assert.equal(h.requests.at(-1).msg.type, 'getOfficialLoginStatus');
  h.requests.at(-1).callback({ ok: true, pending: true, status: 'waiting' }); await pending;
  assert.equal(h.shown.at(-1).type, 'official-waiting');
  assert.equal(h.requests.length, 2);
});

test('popup ignores a late official login result after leaving that flow', async () => {
  const h = popupHarness(), pending = h.flow.startOfficialLogin();
  h.flow.stopPoll(); h.requests.at(-1).callback({ loggedIn: true, profile }); await pending;
  assert.equal(h.shown.some(x => x.type === 'logged-in'), false);
});

test('QR polling keeps anonymous cookies and drops only the stale login token', async () => {
  // 整条 cookie 头删掉会被服务端判成异常请求（8821）；只应移除登录态。
  const h = clientHarness({
    headers: ['MUSIC_U=fixture-stale; Path=/', 'NMTID=anon-fixture; Path=/'],
    pollResponse: { code: 801 },
  });
  await h.client.handle('/login/qrcode/check?key=fixture-key');
  const qr = h.rules.find(r => r.id === 9002);
  const header = qr.action.requestHeaders[0];
  assert.equal(header.operation, 'set');
  assert.doesNotMatch(header.value, /MUSIC_U/);
  assert.match(header.value, /NMTID=anon-fixture/);
});

test('自检发现本地凭据失效时，会自动换成浏览器里的网页登录态', async () => {
  const h = clientHarness({ store: { ne_cookies: { MUSIC_U: 'fixture-old' } },
    browser: { MUSIC_U: 'fixture-fresh', NMTID: 'anon-fixture' } });
  const result = await h.client.handle('/probe');
  const accepted = result.steps.find(s => s.name === 'Cookie 被服务器接受');
  assert.equal(accepted.pass, true);
  assert.match(accepted.detail, /自动换成浏览器里的网页登录态/);
  assert.match(accepted.detail, /Fixture User/);
  assert.equal(result.pass, true);
  assert.equal(h.store.ne_cookies.MUSIC_U, 'fixture-fresh');
  assert.doesNotMatch(JSON.stringify(result), /fixture-old|fixture-fresh/);
});

test('弹窗刷新（/health）在本地凭据失效时同样自愈，不需要用户手动点接管', async () => {
  const h = clientHarness({ store: { ne_cookies: { MUSIC_U: 'fixture-old' } },
    browser: { MUSIC_U: 'fixture-fresh' } });
  const health = await h.client.handle('/health');
  assert.equal(health.loggedIn, true);
  assert.equal(health.profile.nickname, 'Fixture User');
  assert.equal(h.store.ne_cookies.MUSIC_U, 'fixture-fresh');
  assert.equal(h.browser.MUSIC_U, 'fixture-fresh');
});

test('接管浏览器 Cookie 时只回写变化的项，不会用旧凭据覆盖刚登录的网页会话', async () => {
  const h = clientHarness({ acceptCookie: 'fixture-old',
    store: { ne_cookies: { MUSIC_U: 'fixture-old' } },
    browser: { MUSIC_U: 'fixture-fresh', NMTID: 'anon-fixture' } });
  const result = await h.client.handle('/probe');
  assert.equal(result.steps.find(s => s.name === 'Cookie 被服务器接受').pass, true);
  assert.equal(h.store.ne_cookies.NMTID, 'anon-fixture');   // 匿名 Cookie 吸收进来了
  assert.equal(h.store.ne_cookies.MUSIC_U, 'fixture-old');   // 服务器认的那份没被换掉
  assert.equal(h.browser.MUSIC_U, 'fixture-fresh');          // 浏览器里的新登录态没被覆盖
  assert.match(result.steps.find(s => s.name === '浏览器里的网页登录态').detail, /不是同一份/);
});

test('本地与浏览器是同一份凭据且被服务器拒绝时，如实报状态码并且不反复自愈', async () => {
  const h = clientHarness({ acceptCookie: 'fixture-nope',
    store: { ne_cookies: { MUSIC_U: 'fixture-old' } },
    browser: { MUSIC_U: 'fixture-old' } });
  const result = await h.client.handle('/probe');
  const accepted = result.steps.find(s => s.name === 'Cookie 被服务器接受');
  assert.equal(accepted.pass, false);
  assert.match(accepted.detail, /weapi HTTP 200\/code 301/);
  assert.match(accepted.detail, /api HTTP 200\/code 301/);
  assert.match(accepted.detail, /同一份凭据/);
  assert.equal(h.requests.filter(r => r.url.includes('account/get')).length, 2);
  assert.equal(h.store.ne_cookies.MUSIC_U, 'fixture-old');
  assert.doesNotMatch(JSON.stringify(result), /fixture-old/);
});

test('主动退出后自检不再偷偷接管，但会说明浏览器里其实还有登录态', async () => {
  const h = clientHarness({ store: { ne_logged_out: true, ne_cookies: {} },
    browser: { MUSIC_U: 'fixture-fresh' } });
  const result = await h.client.handle('/probe');
  assert.equal(result.steps.find(s => s.name === '本地保存的 Cookie').pass, false);
  const accepted = result.steps.find(s => s.name === 'Cookie 被服务器接受');
  assert.equal(accepted.pass, false);
  assert.match(accepted.detail, /直接接管/);
  assert.equal(h.store.ne_cookies.MUSIC_U, undefined);
});

test('请求头改写规则把 Sec-Fetch-* 也改成官网 XHR 的样子', async () => {
  const h = clientHarness({ headers: ['MUSIC_U=fixture-fresh; Path=/'] });
  await h.client.handle('/login/qrcode/check?key=fixture-key');
  const rule = h.rules.find(r => r.id === 9001);
  const get = name => rule.action.requestHeaders.find(x => x.header === name)?.value;
  assert.equal(get('referer'), 'https://music.163.com/');
  assert.equal(get('origin'), 'https://music.163.com');
  assert.equal(get('sec-fetch-site'), 'same-origin');
  assert.equal(get('sec-fetch-mode'), 'cors');
  assert.equal(get('sec-fetch-dest'), 'empty');
  assert.equal(rule.condition.initiatorDomains[0], 'fixtureextensionid');
});


test('pure account checks do not fall back to a different bridge session', async () => {
  const h = backgroundHarness();
  for (const route of ['/health', '/login/status', '/login/adopt']) {
    assert.equal((await h.send(route)).offline, true);
  }
  assert.equal(h.calls.length, 0);
});

test('clicking the actual default login button invokes the official website flow', async () => {
  const nodes = [], requests = [];
  const makeNode = tag => {
    const node = { tag, children: [], listeners: {}, style: {}, value: '', textContent: '',
      appendChild(child) { this.children.push(child); }, setAttribute() {},
      addEventListener(name, fn) { this.listeners[name] = fn; } };
    nodes.push(node); return node;
  };
  const view = makeNode('view');
  const context = vm.createContext({
    document: { getElementById: id => id === 'view' ? view : makeNode(id), createElement: makeNode,
      createTextNode: text => ({ textContent: text }) },
    window: { addEventListener() {} }, setInterval: () => 1, clearInterval() {},
    chrome: { runtime: { sendMessage(msg, callback) { requests.push(msg); callback({ pending: true, status: 'waiting' }); } } },
  });
  context.NEAuthorLinks = { mount: () => ({ refresh() {} }) };
  vm.runInContext(read('popup.js').replace('loadSettings().then(refresh);', 'showLoggedOut();'), context);
  const button = nodes.find(n => n.tag === 'button' && n.textContent === '通过网易云网页登录');
  assert.ok(button);
  await button.listeners.click();
  assert.equal(requests[0].type, 'startOfficialLogin');
  assert.equal(requests.some(r => r.path?.includes('qrcode')), false);
});


test('the service worker registers a top-level Cookie-header observer only for account verification URLs', () => {
  const h = backgroundHarness();
  assert.deepEqual(Array.from(h.beforeOptions.options), ['requestHeaders', 'extraHeaders']);
  assert.ok(h.beforeOptions.filter.urls.every(url => url.includes('/nuser/account/get')));
  h.before({ url: 'https://music.163.com/api/nuser/account/get?_rym_login_capture=fixture' });
  assert.equal(h.requestCaptures.length, 1);
});
