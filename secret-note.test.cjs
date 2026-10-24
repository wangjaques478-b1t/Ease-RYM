'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../extension/lib/secret-note.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const match = { id: 42, name: 'Love Tara', artist: "Eric's Trip" };
function harness(api) {
  const nodes = new Map(), requests = [], played = [], events = {};
  for (const id of ['secret-trigger', 'secret-card', 'secret-play', 'secret-close', 'secret-retry',
    'secret-hint', 'secret-web', 'secret-author', 'secret-message', 'secret-album', 'secret-artist']) {
    nodes.set(id, { hidden: id === 'secret-card' || id === 'secret-retry', disabled: id === 'secret-play', textContent: '', href: '',
      events: {}, attributes: {}, focused: false,
      addEventListener(name, fn) { this.events[name] = fn; },
      setAttribute(name, value) { this.attributes[name] = value; }, focus() { this.focused = true; },
    });
  }
  let time = 1000;
  const context = vm.createContext({}); vm.runInContext(source, context);
  const behavior = context.EaseRYMSecret.mount({
    doc: { getElementById: id => nodes.get(id), addEventListener: (name, fn) => { events[name] = fn; } },
    api: async route => { requests.push(route); return api ? api(route) : route.startsWith('/search/')
      ? { ok: true, albums: [match] } : { ok: true, album: { ...match, songs: [{ id: 100, unavailable: true }, { id: 101, unavailable: false }] } }; },
    play: id => { played.push(id); }, now: () => time,
  });
  return { nodes, requests, played, events, behavior,
    click: id => { const n = nodes.get(id); if (!n.disabled) return n.events.click(); },
    reveal() { for (let i = 0; i < 3; i++) nodes.get('secret-trigger').events.click(); },
    advance: value => { time += value; },
  };
}

test('the secret stays dormant until three clicks, then shows the exact signature without playing automatically', async () => {
  const h = harness();
  assert.equal(h.nodes.get('secret-author').textContent, 'sL0wJamzZz');
  assert.equal(h.nodes.get('secret-message').textContent, 'Music connects people:-)');
  assert.equal(h.requests.length, 0);
  h.click('secret-trigger'); h.click('secret-trigger');
  assert.equal(h.nodes.get('secret-card').hidden, true);
  h.click('secret-trigger'); await tick();
  assert.equal(h.nodes.get('secret-card').hidden, false);
  assert.equal(h.nodes.get('secret-trigger').attributes['aria-expanded'], 'true');
  assert.equal(h.nodes.get('secret-close').focused, true);
  assert.equal(h.played.length, 0);
});

test('exact artist and album matching rejects the first wrong result and playback stays synchronous in the click gesture', async () => {
  const h = harness(route => route.startsWith('/search/') ? { ok: true, albums: [
    { id: 999, name: 'Love Tara', artist: 'Other Artist' }, { ...match, artist: 'Eric’s Trip' },
  ] } : { ok: true, album: { ...match, songs: [{ id: 100, unavailable: true }, { id: 101 }] } });
  h.reveal(); await tick();
  assert.equal(h.requests[1], '/album/detail?id=42');
  assert.equal(h.nodes.get('secret-play').disabled, false);
  const count = h.requests.length;
  h.click('secret-play');
  assert.deepEqual(h.played, [42]); assert.equal(h.requests.length, count);
  assert.equal(h.nodes.get('secret-web').href, 'https://music.163.com/#/album?id=42');
  assert.match(h.nodes.get('secret-hint').textContent, /已发送客户端播放请求/);
  assert.match(h.nodes.get('secret-hint').textContent, /整张专辑/);
});

test('slow unrelated clicks do not accidentally reveal the secret', () => {
  const h = harness();
  for (let i = 0; i < 4; i++) { h.click('secret-trigger'); h.advance(2000); }
  assert.equal(h.nodes.get('secret-card').hidden, true); assert.equal(h.requests.length, 0);
  h.reveal(); assert.equal(h.nodes.get('secret-card').hidden, false);
});

test('a missing album leaves a search link and disabled player instead of playing a similarly named album', async () => {
  const h = harness(() => ({ ok: true, albums: [{ id: 22, name: 'Love Tara Live', artist: "Eric's Trip" }] }));
  h.reveal(); await tick();
  assert.equal(h.nodes.get('secret-play').disabled, true);
  assert.equal(h.nodes.get('secret-retry').hidden, false);
  assert.ok(decodeURIComponent(h.nodes.get('secret-web').href).includes("Love Tara Eric's Trip"));
  h.click('secret-play'); assert.equal(h.played.length, 0);
});

test('unavailable tracks or mismatched detail responses never enable a wrong playback target', async () => {
  for (const album of [{ ...match, id: 43, songs: [{ id: 101 }] },
    { ...match, artist: 'Other Artist', songs: [{ id: 101 }] },
    { ...match, songs: [{ id: 100, unavailable: true }, { id: 'javascript:bad' }] }]) {
    const h = harness(route => route.startsWith('/search/') ? { ok: true, albums: [match] } : { ok: true, album });
    h.reveal(); await tick();
    assert.equal(h.nodes.get('secret-play').disabled, true); assert.equal(h.played.length, 0);
  }
});

test('closing the card and receiving a late fetch does not reopen it or launch playback, and rapid reopens share one fetch', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const h = harness(async route => { if (route.startsWith('/search/')) { await gate; return { ok: true, albums: [match] }; }
    return { ok: true, album: { ...match, songs: [{ id: 101 }] } }; });
  h.reveal(); h.click('secret-close'); h.reveal(); h.click('secret-close');
  assert.equal(h.requests.length, 1); assert.equal(h.nodes.get('secret-trigger').focused, true);
  release(); await tick();
  assert.equal(h.nodes.get('secret-card').hidden, true); assert.equal(h.played.length, 0);
  h.reveal(); let prevented = false;
  h.events.keydown({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(h.nodes.get('secret-card').hidden, true);
  assert.equal(h.nodes.get('secret-trigger').attributes['aria-expanded'], 'false');
});

test('failed requests can retry successfully without affecting login or collection state', async () => {
  let offline = true;
  const h = harness(route => { if (offline) throw Error('fixture offline');
    return route.startsWith('/search/') ? { ok: true, albums: [match] } : { ok: true, album: { ...match, songs: [{ id: 101 }] } }; });
  h.reveal(); await tick(); assert.equal(h.nodes.get('secret-retry').hidden, false);
  offline = false; await h.click('secret-retry');
  assert.equal(h.nodes.get('secret-play').disabled, false);
  assert.equal(h.requests.some(route => /login|collect|follow/.test(route)), false);
});
