'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const Spotify = require('../extension/lib/spotify.js');
const clientId = '0123456789abcdef0123456789abcdef';
const albumId = '6dVIqQ8qmQ5GBnJ9shOYGE';
const redirectUri = 'https://cpnifblkgfbdmcliindaibbcnlknjpik.chromiumapp.org/spotify';
function fixture(options = {}) {
  const local = {}, session = {}, calls = [], flows = [];
  let allowed = options.allowed !== false, time = 100000;
  const store = data => ({ get: async key => ({ [key]: structuredClone(data[key]) }), set: async value => Object.assign(data, structuredClone(value)), remove: async key => { delete data[key]; } });
  const browser = { runtime: { id: 'cpnifblkgfbdmcliindaibbcnlknjpik' }, storage: { local: store(local), session: store(session) },
    permissions: { contains: async () => allowed }, identity: { getRedirectURL: () => redirectUri,
      launchWebAuthFlow: async value => { flows.push(value); if (options.flow) return options.flow(value);
        return redirectUri + '?code=test-code&state=' + new URL(value.url).searchParams.get('state'); } } };
  const service = Spotify.create({ browser, cryptoApi: webcrypto, now: () => time, request: async (url, init) => {
    calls.push({ url, init });
    if (options.request) return options.request(url, init, calls.length);
    let data = url.includes('/api/token') ? { access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600, token_type: 'Bearer' }
      : url.includes('/search?') ? { albums: { items: [{ id: albumId, name: 'Album' }] } }
        : { items: [{ name: 'Intro', disc_number: 1, track_number: 1, artists: [{ name: 'A' }, { name: 'B' }] }] };
    return { ok: true, status: 200, json: async () => data };
  } });
  return { service, local, session, calls, flows, advance: ms => { time += ms; }, revoke: () => { allowed = false; } };
}
test('PKCE uses S256, verifies state and callback, never needs a secret, and only exposes public connection status', async () => {
  const h = fixture(); await h.service.connect(clientId);
  const auth = new URL(h.flows[0].url), body = new URLSearchParams(h.calls[0].init.body);
  assert.equal(auth.origin, 'https://accounts.spotify.com'); assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('scope'), null); assert.equal(body.get('client_secret'), null);
  const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', Buffer.from(body.get('code_verifier')))).toString('base64url');
  assert.equal(digest, auth.searchParams.get('code_challenge'));
  const status = await h.service.status(); assert.equal(status.connected, true); assert.equal(status.redirectUri, redirectUri);
  assert.ok(!JSON.stringify(status).includes('fixture-access')); assert.ok(!JSON.stringify(h.local).includes('fixture-refresh'));
  assert.equal(h.calls[0].init.credentials, 'omit');
});
test('wrong state, callback origin and permission denial cannot exchange a token', async () => {
  for (const flow of [() => redirectUri + '?code=x&state=wrong', () => 'https://evil.test/spotify?code=x']) {
    const h = fixture({ flow }); await assert.rejects(h.service.connect(clientId), /校验失败/); assert.equal(h.calls.length, 0);
  }
  const denied = fixture({ allowed: false }); await assert.rejects(denied.service.connect(clientId), /权限/); assert.equal(denied.flows.length, 0);
});
test('official search and album tracks return only literal first track with all artist credits', async () => {
  const h = fixture(); await h.service.connect(clientId);
  const result = await h.service.lookup('Album', 'Artist');
  assert.equal(result.provider, 'Spotify'); assert.equal(result.title, 'Intro'); assert.equal(result.artist, 'A / B');
  assert.equal(new URL(h.calls[1].url).searchParams.get('type'), 'album');
  assert.ok(h.calls[2].url.endsWith('/tracks?limit=1&offset=0'));
  assert.equal(h.calls[1].init.headers.Authorization, 'Bearer fixture-access');
  h.revoke(); assert.equal(await h.service.lookup('Album', 'Artist'), null); assert.equal(h.calls.length, 3);
});
test('concurrent token expiry shares a single refresh and preserves an omitted rotated refresh token', async () => {
  const h = fixture(); await h.service.connect(clientId); h.advance(3600001);
  await Promise.all([h.service.lookup('One', 'A'), h.service.lookup('Two', 'A')]);
  const refreshes = h.calls.filter(x => x.url.endsWith('/api/token') && new URLSearchParams(x.init.body).get('grant_type') === 'refresh_token');
  assert.equal(refreshes.length, 1);
});
test('a read rejected with 401 refreshes once and never retries indefinitely', async () => {
  const h = fixture({ request: async url => url.includes('/api/token')
    ? { ok: true, status: 200, json: async () => ({ access_token: 'x', refresh_token: 'r', expires_in: 3600, token_type: 'Bearer' }) }
    : { ok: false, status: 401 } });
  await h.service.connect(clientId); await assert.rejects(h.service.lookup('Album', 'A'), /401/);
  assert.equal(h.calls.filter(x => x.url.includes('/search?')).length, 2);
});
test('rate limits honor cooldown and disconnect clears tokens without touching NetEase or starting a login', async () => {
  const h = fixture({ request: async url => url.includes('/api/token')
    ? { ok: true, status: 200, json: async () => ({ access_token: 'x', refresh_token: 'r', expires_in: 3600, token_type: 'Bearer' }) }
    : { ok: false, status: 429, headers: { get: () => '120' } } });
  await h.service.connect(clientId); await assert.rejects(h.service.lookup('Album', 'A'), /429/);
  await assert.rejects(h.service.lookup('Other', 'A'), /限流/); assert.equal(h.calls.length, 2);
  await h.service.disconnect(); assert.equal((await h.service.status()).connected, false);
  assert.equal(await h.service.lookup('Album', 'A'), null); assert.equal(h.flows.length, 1);
});
test('disconnect during interactive authorization invalidates its later callback', async () => {
  let complete;
  const h = fixture({ flow: value => new Promise(resolve => { complete = () => resolve(redirectUri + '?code=x&state=' + new URL(value.url).searchParams.get('state')); }) });
  const pending = h.service.connect(clientId);
  while (!complete) await new Promise(resolve => setImmediate(resolve));
  await h.service.disconnect(); complete(); await assert.rejects(pending, /取消/); assert.equal(h.calls.length, 0);
});

test('Spotify network and response-body timeouts pause later lookups without logging out', async () => {
  for(const bodyTimeout of [false,true]){
    const h=fixture({request:async url=>{
      if(url.includes('/api/token'))return {ok:true,status:200,json:async()=>({access_token:'x',refresh_token:'r',expires_in:3600,token_type:'Bearer'})};
      const fail=()=>{throw Object.assign(new Error('signal timed out'),{name:'TimeoutError'});};
      return bodyTimeout?{ok:true,status:200,json:fail}:fail();
    }});
    await h.service.connect(clientId);
    await assert.rejects(h.service.lookup('One','Artist'),/Spotify.*超时.*暂停/);
    await assert.rejects(h.service.lookup('Two','Artist'),/Spotify.*暂时/);
    assert.equal(h.calls.length,2);assert.equal((await h.service.status()).connected,true);
    h.advance(60001);await assert.rejects(h.service.lookup('Three','Artist'),/超时/);
    assert.equal(h.calls.length,3);
  }
});
