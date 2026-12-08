'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const read = file => fs.readFileSync(path.join(__dirname, '../extension', file), 'utf8');
const ORIGIN = 'https://music.163.com';
const EXT = 'chrome-extension://fixtureextensionid';
const profile = { userId: 42, nickname: 'Persistent Fixture' };
const tick = () => new Promise(r => setImmediate(r));

// Four separate JS contexts model the worker, visible site, internal document and
// remote frame. All network responses/cookies are synthetic and stay in-process.
function harness(options = {}) {
  const store = structuredClone(options.store || {}), cookieQueries = [], requests = [], rules = new Map(), creations = [], frames = [];
  const cookieValues = { MUSIC_U: 'fixture-session', __csrf: 'fixture-csrf', ...options.cookieValues };
  const tabs = [{ id: 1, url: ORIGIN + '/', active: true }];
  const config = { ...options };
  let controller = null, controllerWindow = null, controllerListener = null, closed = 0;
  let currentWorker;
  function makeController() {
    const listeners = {};
    controllerWindow = { addEventListener(type, fn) { listeners[type] = fn; } };
    const document = {
      body: { appendChild(frame) {
        frames.push(frame);
        if (config.noReady) return;
        const parsed = new URL(frame.src), frameEvents = {};
        const parent = { postMessage(data, target) {
          if (target === EXT && !frame.removed) listeners.message({ data, origin: ORIGIN, source: frame.contentWindow });
        } };
        const frameWindow = { parent, top: controllerWindow,
          addEventListener(type, fn) { frameEvents[type] = fn; } };
        frame.contentWindow = { postMessage(data, target) {
          if (target === ORIGIN && !frame.removed) frameEvents.message?.({ data, origin: EXT, source: parent });
        } };
        frame.dispatch = event => frameEvents.message?.(event);
        frame.parent = parent;
        const context = vm.createContext({
          window: frameWindow, self: {}, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
          location: { href: frame.src, origin: parsed.origin, pathname: parsed.pathname, ancestorOrigins: [EXT] },
          chrome: { runtime: { getURL: value => EXT + '/' + value } }, document: { get cookie() {
            if (config.cookieSecurityError) throw Error('third-party cookie access denied');
            return config.noDocumentCookie ? '' : '__csrf=' + (config.documentCsrf || 'fixture-csrf');
          } },
          fetch: async (url, init) => respond('internal', url, init),
        });
        context.self.NEWeapi = { weapiForm: async payload => ({ params: JSON.stringify(payload) }) };
        vm.runInContext(read('lib/page-request.js'), context);
        vm.runInContext(read('offscreen-frame.js'), context);
      } },
      createElement() { return { src: '', removed: false, setAttribute() {}, remove() { this.removed = true; } }; },
    };
    controller = vm.createContext({ window: controllerWindow, document, URL, setTimeout, clearTimeout,
      chrome: { runtime: { id: 'fixtureextensionid', getURL: value => EXT + '/' + value,
        onMessage: { addListener(fn) { controllerListener = fn; } } } },
    });
    vm.runInContext(read('offscreen.js'), controller);
  }
  async function respond(via, url, init) {
    const record = { via, url, init }; requests.push(record);
    if (config.networkGate) await config.networkGate;
    if (config.networkError && via === 'internal') throw Error('fixture network failure');
    if (via === 'visible' && !config.skipHeaderCapture) currentWorker.NEOffscreenSession.captureRequestHeaders({
      url, tabId: 1, initiator: ORIGIN, requestHeaders: [{ name: 'Cookie', value: config.requestCookieHeader
        || Object.entries(cookieValues).filter(([, v]) => v).map(([k, v]) => k + '=' + v).join('; ') }],
    });
    if (via === 'internal') {
      assert.ok(new URL(url).searchParams.get('_rym_session_nonce'));
      const rule = rules.get(9010);
      if (rule) assert.ok(new RegExp(rule.condition.regexFilter).test(url), 'internal credential rules must match only tagged requests');
      record.cookie = rule ? rule.action.requestHeaders[0].value || '' : config.naturalHeader || '';
    }
    const valid = via === 'visible' && !config.rejectVisible
      || via === 'internal' && record.cookie.includes(config.acceptHeader || 'MUSIC_U=fixture-session') && !config.reject;
    let json = url.includes('account/get') ? valid ? { code: 200, profile, account: { token: 'do-not-return' } } : { code: 301, profile: null }
      : { code: valid ? 200 : 301 };
    if (config.enforceCreateCsrf && new URL(url).pathname === '/weapi/playlist/create') {
      const data = JSON.parse(new URLSearchParams(init.body).get('params'));
      const csrf = /(?:^|;\s*)__csrf=([^;]*)/.exec(record.cookie || '')?.[1] || '';
      json = valid && data.csrf_token === csrf && new URL(url).searchParams.get('csrf_token') === csrf
        ? {code:200, playlist:{id:999, name:data.name, creator:{userId:profile.userId}}}
        : {code:403, message:'请求校验失败'};
    }
    return { status: 200, json: async () => structuredClone(json), text: async () => JSON.stringify(json) };
  }
  const chrome = {
    runtime: { id: 'fixtureextensionid', getURL: value => EXT + '/' + value, getManifest: () => ({ version: '0.2.26' }),
      getContexts: async () => controller ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : [],
      sendMessage: async message => {
        if (!controllerListener) throw Error('no internal receiver');
        if (config.messageFailure && message.operation === 'request') throw Error('fixture lost receiver');
        return new Promise((resolve, reject) => {
          const accepted = controllerListener(structuredClone(message), { id: 'fixtureextensionid', url: EXT + '/background.js' }, resolve);
          if (!accepted) reject(Error('internal request rejected'));
        });
      },
    },
    offscreen: { createDocument: async spec => {
      if (config.permissionError) throw Error('fixture missing offscreen permission');
      if (controller) throw Error('only one offscreen document is allowed');
      creations.push(spec); makeController();
    }, closeDocument: async () => {
      closed++; for (const frame of frames) frame.remove();
      controller = controllerListener = controllerWindow = null;
    } },
    extension: { inIncognitoContext: false },
    storage: { local: {
      get: async key => Object.fromEntries((Array.isArray(key) ? key : [key]).map(k => [k, structuredClone(store[k])])),
      set: async data => Object.assign(store, structuredClone(data)),
      remove: async key => { for (const k of Array.isArray(key) ? key : [key]) delete store[k]; },
    } },
    cookies: { getAll: async query => {
        cookieQueries.push(structuredClone(query));
        return config.cookieRead ? config.cookieRead(query)
          : Object.entries(cookieValues).filter(([, value]) => value).map(([name, value]) => ({ name, value, domain: '.music.163.com', path: '/' }));
      },
      getAllCookieStores: async () => {
        if (config.scopeGate) await config.scopeGate;
        return config.cookieStores || [{ id: 'normal', tabIds: [1] }];
      },
      getPartitionKey: async () => ({ partitionKey: config.partitionKey || { topLevelSite: 'https://163.com', hasCrossSiteAncestor: false } }),
      set: async () => { throw Error('website cookies must never be rewritten'); }, remove: async c => { delete cookieValues[c.name]; } },
    declarativeNetRequest: { getSessionRules: async () => Array.from(rules.values()),
      updateSessionRules: async update => {
        for (const id of update.removeRuleIds || []) rules.delete(id);
        for (const r of update.addRules || []) rules.set(r.id, structuredClone(r));
      } },
    tabs: { query: async () => tabs, create() { throw Error('background session must not create visible tabs'); } },
    scripting: { executeScript: async injection => {
      if (!tabs.some(t => t.id === injection.target.tabId)) throw Error('visible tab is closed');
      const visible = vm.createContext({ location: { origin: ORIGIN }, document: { cookie: '__csrf=fixture-csrf' },
        URL, URLSearchParams, AbortController, setTimeout, clearTimeout, self: {}, fetch: async (url, init) => respond('visible', url, init) });
      if (injection.files) return [{}];
      return [{ result: await vm.runInContext('(' + injection.func.toString() + ')', visible)(structuredClone(injection.args[0])) }];
    } },
  };
  function boot() {
    const context = vm.createContext({ chrome, URL, URLSearchParams, crypto: webcrypto, self: {}, console: { warn() {} },
      NEWeapi: { weapiForm: async payload => ({ params: JSON.stringify(payload) }) }, fetch: async (url, init) => respond('worker', url, init) });
    for (const file of ['lib/page-request.js', 'lib/offscreen-session.js', 'lib/web-session.js', 'lib/session-cookie.js', 'lib/playlists.js', 'lib/netease.js']) vm.runInContext(read(file), context);
    currentWorker = context;
    return { client: context.self.NEClient, web: context.NEWebSession, background: context.NEOffscreenSession };
  }
  const h = { store, cookieQueries, requests, rules, tabs, frames, config, creations, cookieValues, boot,
    get closed() { return closed; }, get listener() { return controllerListener; } };
  Object.assign(h, boot());
  return h;
}

test('playlist creation uses the CSRF of the transmitted background Cookie even when document.cookie differs', async () => {
  const h = harness({documentCsrf:'other-frame-csrf', enforceCreateCsrf:true});
  await h.client.handle('/login/adopt');
  const r = await h.client.handle('/playlist/create', {method:'POST', body:{userId:profile.userId, name:'RYM · 0.5 星'}});
  assert.equal(r.ok, true); assert.equal(r.playlist.name, 'RYM · 0.5 星');
  const writes = h.requests.filter(q => q.url.includes('/playlist/create'));
  assert.equal(writes.length, 1);
  assert.equal(JSON.parse(new URLSearchParams(writes[0].init.body).get('params')).csrf_token, 'fixture-csrf');
});

test('captured headers without CSRF never borrow a token from another Cookie jar', async () => {
  const h = harness({enforceCreateCsrf:true, store:{ne_background_credential_v1:{
    header:'MUSIC_U=fixture-session', userId:profile.userId, expiresAt:Date.now()+86400000,
  }}});
  await h.client.handle('/login/adopt');
  const r = await h.client.handle('/playlist/create', {method:'POST', body:{userId:profile.userId, name:'RYM · 0.5 星'}});
  assert.equal(r.ok, true);
  const write = h.requests.find(q => q.url.includes('/playlist/create'));
  assert.equal(JSON.parse(new URLSearchParams(write.init.body).get('params')).csrf_token, '');
});

test('after a verified web login, all visible NetEase tabs can close while status, collect, uncollect and follow keep working', async () => {
  const h = harness({ noDocumentCookie: true });
  const login = await h.client.handle('/login/adopt');
  assert.equal(login.loggedIn, true); assert.equal(login.canCloseWebsite, true);
  assert.equal(h.creations.length, 1); assert.equal(h.creations[0].reasons[0], 'IFRAME_SCRIPTING');
  h.tabs.length = 0; h.requests.length = 0;
  const status = await h.client.handle('/health');
  assert.equal(status.loggedIn, true); assert.equal(status.canCloseWebsite, true);
  for (const route of ['/album/collect', '/album/uncollect', '/artist/follow', '/artist/unfollow']) {
    assert.equal((await h.client.handle(route, { body: { id: 11 } })).ok, true);
  }
  assert.equal(h.requests.some(r => r.via !== 'internal'), false);
  const write = h.requests.find(r => r.url.includes('/weapi/album/sub'));
  assert.equal(new URL(write.url).searchParams.get('csrf_token'), 'fixture-csrf');
  assert.equal(JSON.parse(new URLSearchParams(write.init.body).get('params')).csrf_token, 'fixture-csrf');
  assert.doesNotMatch(JSON.stringify(status), /fixture-session|fixture-csrf|do-not-return/);
});

test('worker termination restores the internal session without recreating a visible tab or relying on an in-memory profile', async () => {
  const h = harness(); await h.client.handle('/login/adopt'); h.tabs.length = 0;
  const restarted = h.boot();
  const status = await restarted.client.handle('/health');
  assert.equal(status.loggedIn, true); assert.equal(status.profile.userId, 42);
  assert.equal(status.canCloseWebsite, true);
  assert.equal(h.creations.length, 1);
});

test('a browser restart rebuilds the internal document from persistent consent and validates the account again', async () => {
  const h = harness({ store: { ne_background_session_v1: true } }); h.tabs.length = 0;
  const result = await h.client.handle('/health');
  assert.equal(result.loggedIn, true); assert.equal(result.canCloseWebsite, true);
  assert.equal(h.creations.length, 1);
  assert.equal(h.requests.every(r => r.via === 'internal'), true);
});

test('an expired background session is never displayed as logged in based on the prior profile', async () => {
  const h = harness(); await h.client.handle('/login/adopt'); h.tabs.length = 0; h.config.reject = true;
  const result = await h.client.handle('/health');
  assert.equal(result.loggedIn, false); assert.equal(result.canCloseWebsite, false);
  assert.equal(h.web.canClose(), false);
});

test('logout tears down the internal document and scoped rules, and cannot automatically reconnect after reopen', async () => {
  const h = harness(); await h.client.handle('/login/adopt'); h.tabs.length = 0;
  await h.client.handle('/logout');
  assert.equal(h.closed, 1); assert.equal(h.store.ne_background_session_v1, undefined);
  assert.equal(h.rules.has(9010), false); assert.equal(h.rules.has(9011), false);
  assert.equal((await h.boot().client.handle('/health')).loggedIn, false);
  assert.equal(h.creations.length, 1);
});

test('concurrent first requests create just one internal document', async () => {
  const h = harness({ store: { ne_background_session_v1: true } }); h.tabs.length = 0;
  const results = await Promise.all([h.client.handle('/health'), h.client.handle('/login/status')]);
  assert.ok(results.every(r => r.loggedIn)); assert.equal(h.creations.length, 1);
});

test('failed background initialization keeps the verified page path and reports that closing is not ready', async () => {
  const h = harness({ permissionError: true });
  const result = await h.client.handle('/login/adopt');
  assert.equal(result.loggedIn, true); assert.equal(result.canCloseWebsite, false);
  assert.match(result.sessionMessage, /后台会话尚未就绪/);
});

test('no previously verified connection means a routine popup check does not create an internal document', async () => {
  const h = harness(); h.tabs.length = 0;
  assert.equal((await h.client.handle('/health')).loggedIn, false);
  assert.equal(h.creations.length, 0);
});

test('scoped credential and frame rules cannot match normal website traffic or other domains', async () => {
  const h = harness(); await h.client.handle('/login/adopt');
  const cookieRule = h.rules.get(9010), frameRule = h.rules.get(9011);
  const regex = new RegExp(cookieRule.condition.regexFilter), frameRegex = new RegExp(frameRule.condition.regexFilter);
  assert.equal(regex.test(ORIGIN + '/api/nuser/account/get'), false);
  assert.equal(regex.test('https://other.test/api/nuser/account/get?_rym_session_nonce=123'), false);
  assert.equal(frameRegex.test(ORIGIN + '/'), false);
  assert.deepEqual(frameRule.condition.resourceTypes, ['sub_frame']);
  assert.deepEqual(frameRule.condition.initiatorDomains, ['fixtureextensionid']);
  assert.equal(frameRule.action.responseHeaders.find(h => h.header === 'content-type').value, 'text/plain; charset=utf-8');
});

test('foreign frame messages and requests with the wrong nonce cannot perform account operations', async () => {
  const h = harness(); await h.client.handle('/login/adopt');
  const frame = h.frames.at(-1), nonce = new URL(frame.src).searchParams.get('_rym_session_nonce');
  const count = h.requests.length;
  for (const override of [{ origin: 'https://other.test' }, { source: {} }, { data: { type: 'ne-frame-request', nonce: 'wrong' } }]) {
    frame.dispatch({ origin: EXT, source: frame.parent,
      data: { type: 'ne-frame-request', nonce, id: 123, spec: { nonce, url: ORIGIN + '/api/nuser/account/get' } }, ...override });
  }
  await tick(); assert.equal(h.requests.length, count);
  assert.equal(h.listener({ target: 'ne-offscreen', operation: 'request' }, { id: 'other-extension', url: 'https://other.test' }, () => {}), false);
});

test('a disconnected internal response never causes a collection to be retried using a stale worker session', async () => {
  const h = harness(); await h.client.handle('/login/adopt'); h.tabs.length = 0;
  h.config.messageFailure = true;
  const result = await h.background.request(ORIGIN + '/weapi/album/sub', { method: 'POST', payload: { id: 11 } });
  assert.equal(result.networkError, true);
  assert.equal(h.requests.some(r => r.via === 'worker' && r.url.includes('/album/sub')), false);
});


test('explicitly connecting a previously logged-in browser account works without any visible website tab', async () => {
  const h = harness(); h.tabs.length = 0;
  const result = await h.client.handle('/login/adopt');
  assert.equal(result.loggedIn, true); assert.equal(result.canCloseWebsite, true);
  assert.equal(h.requests.some(r => r.via === 'visible' || r.via === 'worker'), false);
});

test('restricted iframe document.cookie uses the current browser CSRF without changing website cookies', async () => {
  const h = harness({ cookieSecurityError: true }); h.tabs.length = 0;
  assert.equal((await h.client.handle('/login/adopt')).canCloseWebsite, true);
  assert.equal((await h.client.handle('/album/collect', { body: { id: 11 } })).ok, true);
  const write = h.requests.find(r => r.url.includes('/weapi/album/sub'));
  assert.equal(new URL(write.url).searchParams.get('csrf_token'), 'fixture-csrf');
});


test('the reported v0.2.26 failure is fixed: an unreadable Cookie API does not block capture of the verified website request', async () => {
  const h = harness({ cookieRead: async () => [] });
  const result = await h.client.handle('/login/adopt');
  assert.equal(result.loggedIn, true); assert.equal(result.canCloseWebsite, true);
  assert.ok(h.store.ne_background_credential_v1.header.includes('MUSIC_U=fixture-session'));
  assert.equal(h.store.ne_background_credential_v1.userId, profile.userId);
  assert.doesNotMatch(JSON.stringify(result), /fixture-session|fixture-csrf|_rym_login_capture/);
  h.tabs.length = 0;
  assert.equal((await h.client.handle('/health')).canCloseWebsite, true);
  assert.equal((await h.client.handle('/album/collect', { body: { id: 11 } })).ok, true);
  assert.equal((await h.boot().client.handle('/health')).loggedIn, true);
});

test('without an exported MUSIC_U, the browser can use its natural session and anonymous cookies must not overwrite it', async () => {
  const h = harness({ cookieValues: { MUSIC_U: undefined }, naturalHeader: 'MUSIC_R_T=fixture-refresh', acceptHeader: 'MUSIC_R_T=fixture-refresh' });
  h.tabs.length = 0;
  const result = await h.client.handle('/login/adopt');
  assert.equal(result.loggedIn, true); assert.equal(result.canCloseWebsite, true);
  assert.equal(h.rules.has(9010), false);
  assert.equal(h.requests.some(r => r.via === 'worker'), false);
});

test('readable alternative MUSIC credentials can be verified without requiring a particular cookie name', async () => {
  const h = harness({ cookieValues: { MUSIC_U: undefined, MUSIC_R_T: 'fixture-refresh' }, acceptHeader: 'MUSIC_R_T=fixture-refresh' });
  h.tabs.length = 0;
  assert.equal((await h.client.handle('/login/adopt')).canCloseWebsite, true);
});

test('the cookie reader uses the verified tab store and its exact partition without reading other profile stores', async () => {
  const partitionKey = { topLevelSite: 'https://163.com', hasCrossSiteAncestor: false };
  const h = harness({ skipHeaderCapture: true, partitionKey,
    cookieStores: [{ id: 'wrong-profile', tabIds: [88] }, { id: 'website-store', tabIds: [1] }],
    cookieRead: async query => query.storeId === 'website-store' && query.partitionKey?.topLevelSite === 'https://163.com'
      ? [{ name: 'MUSIC_U', value: 'fixture-session', domain: '.music.163.com', path: '/', partitionKey, storeId: 'website-store' }] : [],
  });
  const result = await h.client.handle('/login/adopt');
  assert.equal(result.canCloseWebsite, true);
  assert.equal(h.store.ne_background_cookie_scope_v1.storeId, 'website-store');
  assert.ok(h.cookieQueries.some(q => q.storeId === 'website-store' && q.partitionKey?.topLevelSite === 'https://163.com'));
  assert.equal(h.cookieQueries.some(q => q.storeId === 'wrong-profile'), false);
});

test('an observed header from an unverified account response is never committed as reusable credentials', async () => {
  const h = harness({ cookieRead: async () => [], rejectVisible: true });
  assert.equal((await h.client.handle('/login/adopt')).loggedIn, false);
  assert.equal(h.store.ne_background_credential_v1, undefined);
});

test('request header capture rejects unrelated pages, tab IDs, account URLs and unknown tokens', async () => {
  const h = harness();
  for (const override of [{ initiator: 'https://other.test' }, { tabId: 88 }, { url: ORIGIN + '/api/album/sub' },
    { url: ORIGIN + '/api/nuser/account/get?_rym_login_capture=unknown' }]) {
    const token = h.background.beginCapture(1);
    h.background.captureRequestHeaders({ tabId: 1, initiator: ORIGIN,
      url: ORIGIN + '/api/nuser/account/get?_rym_login_capture=' + token,
      requestHeaders: [{ name: 'Cookie', value: 'MUSIC_U=must-not-commit' }], ...override });
    await h.background.acceptCapture(token, profile);
    assert.equal(h.store.ne_background_credential_v1, undefined);
  }
});

test('Cookie API access errors still allow a real browser session and never masquerade as a missing login', async () => {
  const h = harness({ cookieRead: async () => { throw Error('fixture cookies API blocked'); }, naturalHeader: 'MUSIC_U=fixture-session' });
  h.tabs.length = 0;
  const result = await h.client.handle('/login/adopt');
  assert.equal(result.loggedIn, true); assert.equal(result.canCloseWebsite, true);
  assert.doesNotMatch(result.sessionMessage, /未读到.*凭据/);
});

test('logout deletes captured credentials as well as background consent and store routing', async () => {
  const h = harness({ cookieRead: async () => [] });
  await h.client.handle('/login/adopt');
  assert.ok(h.store.ne_background_credential_v1);
  await h.client.handle('/logout');
  assert.equal(h.store.ne_background_credential_v1, undefined);
  assert.equal(h.store.ne_background_cookie_scope_v1, undefined);
  assert.equal(h.store.ne_background_session_v1, undefined);
});


test('a rejected captured snapshot is discarded so a fresh browser session can restore background login without a website tab', async () => {
  const h = harness({ store: { ne_background_session_v1: true, ne_background_credential_v1: {
    header: 'MUSIC_U=fixture-expired', userId: profile.userId, expiresAt: Date.now() + 86400000,
  } } });
  h.tabs.length = 0;
  const result = await h.client.handle('/health');
  assert.equal(result.loggedIn, true); assert.equal(result.canCloseWebsite, true);
  assert.equal(h.store.ne_background_credential_v1, undefined);
});


test('logout waits for an in-flight credential commit and cannot leave a late snapshot behind', async () => {
  let release;
  const h = harness({ scopeGate: new Promise(resolve => { release = resolve; }) });
  const token = h.background.beginCapture(1);
  h.background.captureRequestHeaders({ tabId: 1, initiator: ORIGIN,
    url: ORIGIN + '/api/nuser/account/get?_rym_login_capture=' + token,
    requestHeaders: [{ name: 'Cookie', value: 'MUSIC_U=fixture-session' }] });
  const commit = h.background.acceptCapture(token, profile);
  await tick(); const logout = h.background.disable(); release();
  await Promise.all([commit, logout]);
  assert.equal(h.store.ne_background_credential_v1, undefined);
  assert.equal(h.store.ne_background_cookie_scope_v1, undefined);
  assert.equal(h.store.ne_background_session_v1, undefined);
});

test('a verified request header that repeats a Cookie name is never stored as a seven-day credential', async () => {
  const h = harness();
  const token = h.background.beginCapture(1);
  h.background.captureRequestHeaders({ tabId: 1, initiator: ORIGIN,
    url: ORIGIN + '/api/nuser/account/get?_rym_login_capture=' + token,
    requestHeaders: [{ name: 'Cookie', value: 'MUSIC_U=fixture-session; __csrf=first; __csrf=second' }] });
  await h.background.acceptCapture(token, profile);
  assert.equal(h.store.ne_background_credential_v1, undefined);
});

test('a stored credential whose __csrf no longer matches the website session is dropped instead of replayed', async () => {
  const h = harness({ enforceCreateCsrf: true, cookieValues: { __csrf: 'new-csrf' },
    store: { ne_background_session_v1: true, ne_background_credential_v1: { header: 'MUSIC_U=fixture-session; __csrf=old-csrf',
      userId: profile.userId, expiresAt: Date.now() + 86400000 } } });
  h.tabs.length = 0;
  const r = await h.client.handle('/playlist/create', { method: 'POST', body: { userId: profile.userId, name: 'RYM · 0.5 星' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(h.store.ne_background_credential_v1, undefined);
  const write = h.requests.find(q => q.url.includes('/playlist/create'));
  assert.equal(JSON.parse(new URLSearchParams(write.init.body).get('params')).csrf_token, 'new-csrf');
});
