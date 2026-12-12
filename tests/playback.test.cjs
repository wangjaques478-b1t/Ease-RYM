'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../extension');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function harness() {
  const clicks = [], timers = [], messages = [], nodes = new Map();
  const makeNode = () => ({
    style: {}, listeners: {}, value: '', textContent: '',
    setAttribute(k, v) { this[k] = v; },
    addEventListener(k, fn) { this.listeners[k] = fn; },
    appendChild() {},
    click() { clicks.push(this.href); },
    remove() { this.removed = true; },
  });
  let storageListener;
  const context = vm.createContext({
    btoa: (str) => Buffer.from(str, 'latin1').toString('base64'),
    console: { info() {}, warn() {} },
    document: {
      body: { appendChild() {} },
      createElement: makeNode,
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, makeNode());
        return nodes.get(id);
      },
      querySelectorAll: () => [],
    },
    window: { addEventListener() {} },
    chrome: {
      runtime: {
        sendMessage(msg, callback) {
          messages.push(msg);
          if (callback) callback({ ok: false, message: 'offline test' });
        },
      },
      storage: {
        onChanged: { addListener(fn) { storageListener = fn; } },
        local: { get: async () => ({}), set: async () => {} },
      },
    },
    setTimeout(fn) { timers.push(fn); }, clearTimeout() {},
  });
  vm.runInContext(read('lib/playback.js'), context);
  return { context, clicks, timers, messages, nodes, change: (...args) => storageListener(...args) };
}

function loadContent(h) {
  // Expose behavior for offline tests without running page injection or network requests.
  const source = read('content.js').replace(
    '  // ----------------------------------------------------------- 启动',
    `  globalThis.behavior = { ui, playAlbum, playSong, ensureTracks,
      setMode(mode) { settingsCache = { playMode: mode }; } };
    toast = (message) => globalThis.lastToast = message;
    return;
    // ----------------------------------------------------------- 启动`
  );
  vm.runInContext(source, h.context);
  return h.context.behavior;
}

function decode(url) {
  assert.ok(url.startsWith('orpheus://'));
  return JSON.parse(Buffer.from(url.slice('orpheus://'.length), 'base64').toString('utf8'));
}

test('desktop request contains a play command and exact song ID, sent synchronously', () => {
  const h = harness();
  const result = h.context.NEPlayback.openSong('209397');
  assert.equal(h.clicks.length, 1);
  assert.equal(result, h.clicks[0]);
  assert.deepEqual(decode(result), { type: 'song', id: '209397', cmd: 'play' });
  assert.equal(h.messages.length, 0);
  assert.equal(h.timers.length, 1); // Only cleanup is deferred, never playback.
  h.timers[0]();
});

test('invalid or unsafe song IDs never launch the client', () => {
  const h = harness();
  for (const id of [undefined, null, {}, 0, -1, 1.5, NaN, Infinity, 1e20, '', '01', '123?x=1', '1/2']) {
    assert.throws(() => h.context.NEPlayback.openSong(id), /ID/);
  }
  assert.equal(h.clicks.length, 0);
  assert.equal(decode(h.context.NEPlayback.songUrl('9007199254740993')).id, '9007199254740993');
});

test('album playback sends the complete album ID synchronously, independent of cached tracks', () => {
  const h = harness(), behavior = loadContent(h);
  behavior.ui.tracks[7] = [{ id: 1, unavailable: true }, { id: 2, name: '可播' }];
  behavior.playAlbum({ id: 7 });
  assert.deepEqual(decode(h.clicks[0]), { type: 'album', id: '7', cmd: 'play' });
  assert.match(h.context.lastToast, /整张专辑/);
  behavior.ui.tracks[8] = [{ id: 3, unavailable: true }];
  behavior.playAlbum({ id: 8 });
  behavior.ui.tracks[9] = [];
  behavior.playAlbum({ id: 9 });
  assert.deepEqual(h.clicks.map(decode), [7, 8, 9].map(id => ({ type: 'album', id: String(id), cmd: 'play' })));
  assert.equal(h.messages.length, 0);
});

test('web preference applies to songs and albums and updates in an open RYM page', () => {
  const h = harness(), behavior = loadContent(h);
  behavior.setMode('web');
  behavior.playSong({ id: 10 });
  behavior.playAlbum({ id: 11 });
  assert.equal(h.clicks.length, 0);
  assert.deepEqual(h.messages.map(m => m.url), [
    'https://music.163.com/#/song?id=10', 'https://music.163.com/#/album?id=11',
  ]);
  h.change({ playMode: { newValue: 'client' } }, 'local');
  behavior.playSong({ id: 12 });
  assert.equal(decode(h.clicks[0]).id, '12');
});

test('uncached albums launch without network I/O; explicit track loading can retry failures', async () => {
  const h = harness(), behavior = loadContent(h);
  behavior.playAlbum({ id: 99 });
  assert.equal(h.clicks.length, 1);
  assert.deepEqual(decode(h.clicks[0]), { type: 'album', id: '99', cmd: 'play' });
  assert.equal(h.messages.length, 0);
  await Promise.resolve();
  assert.equal(behavior.ui.tracks[99], undefined);
  await behavior.ensureTracks({ id: 99 });
  await behavior.ensureTracks({ id: 99 });
  assert.equal(h.messages.filter(m => m.path === '/album/detail?id=99').length, 2);
  assert.equal(h.clicks.length, 1);
});

test('invalid album IDs never launch the desktop client', () => {
  const h = harness();
  for (const id of [undefined, null, {}, 0, -1, 1.5, NaN, Infinity, 1e20, '', '01', '1/2']) {
    assert.throws(() => h.context.NEPlayback.openAlbum(id), /ID/);
  }
  assert.equal(h.clicks.length, 0);
});

test('popup test sends the same desktop command for an editable song ID and reports validation errors', () => {
  const h = harness();
  // Skip popup startup login checks; keep all real button handlers.
  h.context.NEAuthorLinks = { mount: () => ({ refresh() {} }) };
  vm.runInContext(read('popup.js').replace('loadSettings().then(refresh);', ''), h.context);
  h.context.document.getElementById('testSongId').value = ' 347230 ';
  h.nodes.get('testClient').listeners.click();
  assert.deepEqual(decode(h.clicks[0]), { type: 'song', id: '347230', cmd: 'play' });
  h.nodes.get('testSongId').value = 'not-an-id';
  h.nodes.get('testClient').listeners.click();
  assert.equal(h.clicks.length, 1);
  assert.match(h.nodes.get('testClientHint').textContent, /发送失败/);
});

test('both browser entry points load the shared protocol helper before their callers', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.deepEqual(manifest.content_scripts[0].js, ['lib/platform.js', 'lib/playback.js', 'lib/list-import.js', 'lib/rym-first-track.js', 'lib/album-songs-ui.js', 'lib/list-import-ui.js', 'lib/qqmusic.js', 'lib/rating-playlists.js', 'lib/rating-sync.js', 'lib/rating-text.js', 'lib/rating-library.js', 'lib/collection-print.js', 'lib/qq-panel.js', 'content.js']);
  const html = read('popup.html');
  assert.ok(html.indexOf('src="lib/platform.js"') < html.indexOf('src="lib/playback.js"'));
  assert.ok(html.indexOf('src="lib/playback.js"') < html.indexOf('src="popup.js"'));
  for (const file of manifest.content_scripts[0].js) assert.ok(fs.existsSync(path.join(root, file)));
});
