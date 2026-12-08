'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../extension');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const desktop = () => JSON.parse(read('manifest.json'));

function platformHarness({ userAgent, versionName, withChrome = true } = {}) {
  const context = vm.createContext({
    console: { warn() {} },
    navigator: userAgent === undefined ? undefined : { userAgent },
    chrome: withChrome ? { runtime: { getManifest: () => ({ version_name: versionName }) } } : undefined,
  });
  vm.runInContext(read('lib/platform.js'), context);
  return context.NEPlatform;
}

function playbackHarness(platform) {
  const clicks = [];
  const makeNode = () => ({ style: {}, appendChild() {}, remove() {}, click() { clicks.push(this.href); } });
  const context = vm.createContext({
    btoa: (str) => Buffer.from(str, 'latin1').toString('base64'),
    console: { info() {}, warn() {} },
    document: { body: { appendChild() {} }, createElement: makeNode, querySelectorAll: () => [] },
    window: { addEventListener() {} },
    chrome: { runtime: { sendMessage() {}, getManifest: () => ({}) }, storage: { local: { get: async () => ({}), set: async () => {} } } },
    setTimeout() {}, clearTimeout() {},
  });
  vm.runInContext(read('lib/platform.js'), context);
  context.NEPlatform = platform;
  vm.runInContext(read('lib/playback.js'), context);
  return { context, clicks };
}

test('desktop builds never report android, whatever the user agent says', () => {
  assert.equal(platformHarness({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }).isAndroid, false);
  assert.equal(platformHarness({ withChrome: false }).isAndroid, false);
  const android = platformHarness({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' });
  assert.equal(android.isAndroid, true);
  assert.equal(android.androidBuild, false); // UA alone is not the packaged build
});

test('the packaged android build keeps the mobile layout even when the browser asks for desktop sites', () => {
  const platform = platformHarness({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36', versionName: '0.2.49 Android Preview' });
  assert.equal(platform.isAndroid, true);
  assert.equal(platform.androidBuild, true);
});

test('android links stay native or become a fallback-protected Android intent', () => {
  const { context, clicks } = playbackHarness({ isAndroid: true, androidBuild: true });
  assert.equal(context.NEPlayback.albumUrl(7), 'orpheus://album/7');
  assert.equal(context.NEPlayback.songUrl('123'), 'orpheus://song/123');
  context.NEPlayback.setAndroidLinkMode('intent');
  const intent = context.NEPlayback.albumUrl(7);
  assert.ok(intent.startsWith('intent://album/7#Intent;scheme=orpheus;package=com.netease.cloudmusic;'));
  assert.ok(intent.includes('S.browser_fallback_url=https%3A%2F%2Fmusic.163.com%2Fm%2Falbum%3Fid%3D7;'));
  assert.ok(intent.endsWith(';end'));
  assert.throws(() => context.NEPlayback.openSong('../x'), /ID/);
  assert.equal(clicks.length, 0);
});

test('desktop links keep the Base64 play command even after a stray android setting', () => {
  const { context, clicks } = playbackHarness({ isAndroid: false, androidBuild: false });
  context.NEPlayback.setAndroidLinkMode('intent');
  const url = context.NEPlayback.openAlbum(9);
  const payload = JSON.parse(Buffer.from(url.slice('orpheus://'.length), 'base64').toString('utf8'));
  assert.deepEqual(payload, { type: 'album', id: '9', cmd: 'play' });
  assert.equal(clicks.length, 1);
});

test('the android manifest drops desktop-only capabilities and keeps the shared content scripts', async () => {
  const { pathToFileURL } = require('node:url');
  const { androidManifest } = await import(pathToFileURL(path.join(__dirname, '../scripts/lib/android-manifest.mjs')).href);
  const base = desktop();
  const before = JSON.parse(JSON.stringify(base));
  const manifest = androidManifest(base, '9.9.9');

  assert.equal(manifest.name, 'Ease RYM · Android');
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, '9.9.9');
  assert.equal(manifest.version_name, '9.9.9 Android Preview');
  assert.equal(manifest.minimum_chrome_version, '109');
  assert.deepEqual(manifest.options_ui, { page: 'popup.html', open_in_tab: true });

  assert.ok(!manifest.permissions.includes('nativeMessaging'));
  assert.ok(!manifest.permissions.includes('offscreen'));
  for (const needed of ['storage', 'cookies', 'webRequest', 'declarativeNetRequest', 'scripting']) {
    assert.ok(manifest.permissions.includes(needed), needed);
  }

  assert.ok(!manifest.host_permissions.some((origin) => /127\.0\.0\.1|localhost/.test(origin)));
  assert.ok(manifest.host_permissions.includes('https://music.163.com/*'));
  assert.ok(manifest.host_permissions.includes('https://interface.music.163.com/*'));

  assert.deepEqual(manifest.content_scripts[0].js, ['lib/platform.js', ...base.content_scripts[0].js.filter((file) => file !== 'lib/platform.js')]);
  assert.equal(manifest.content_scripts[0].js.at(-1), 'content.js');
  assert.ok(manifest.content_scripts[0].js.includes('lib/list-import-ui.js'));
  for (const file of manifest.content_scripts[0].js) assert.ok(fs.existsSync(path.join(root, file)), file);
  assert.ok(manifest.content_scripts.every(group => (group.js || []).every(file => !['offscreen.js','offscreen-frame.js'].includes(file))), 'Android must not reference omitted desktop-only frame scripts');

  // The desktop manifest must stay untouched: the transform returns a copy.
  assert.deepEqual(base, before);
  assert.ok(base.permissions.includes('offscreen'));
  assert.ok(base.host_permissions.includes('http://127.0.0.1/*'));
});

test('the android package skips offscreen documents but keeps every script it loads', async () => {
  const { pathToFileURL } = require('node:url');
  const { androidEntries, DESKTOP_ONLY_FILES } = await import(pathToFileURL(path.join(__dirname, '../scripts/lib/android-manifest.mjs')).href);
  const entries = ['manifest.json', 'offscreen.html', 'offscreen.js', 'offscreen-frame.js', 'lib/offscreen-session.js', 'lib/platform.js', 'content.js']
    .map((name) => ({ name }));
  const kept = androidEntries(entries).map((entry) => entry.name);
  assert.deepEqual(kept, ['manifest.json', 'lib/offscreen-session.js', 'lib/platform.js', 'content.js']);
  assert.deepEqual([...DESKTOP_ONLY_FILES].sort(), ['offscreen-frame.js', 'offscreen.html', 'offscreen.js']);
});

test('the android install notes carry the packaged version and no placeholders', () => {
  const notes = fs.readFileSync(path.join(__dirname, '../docs/android-install.txt'), 'utf8');
  assert.match(notes, /Ease RYM · Android __VERSION__/);
  assert.match(notes, /ease-rym-android-v__VERSION__\.zip/);
  assert.ok(!/TODO|FIXME/.test(notes));
});
