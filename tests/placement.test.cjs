'use strict';
// 离线 DOM 行为测试：节点模型提供树操作与布局尺寸，不访问真实 RYM。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../extension/content.js'), 'utf8');

class Element {
  constructor(tag, attrs = {}, text = '') {
    this.tagName = tag.toUpperCase(); this.attrs = attrs; this.children = [];
    this.parentElement = null; this.text = text; this.listeners = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.classList = {
      contains: c => this.className.split(/\s+/).includes(c),
      add: c => { if (!this.classList.contains(c)) this.className = `${this.className} ${c}`.trim(); },
      remove: c => { this.className = this.className.split(/\s+/).filter(x => x !== c).join(' '); },
    };
  }
  get id() { return this.attrs.id || ''; }
  set id(v) { this.attrs.id = v; }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = v; }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  get nodeType() { return 1; }
  get childNodes() { return [...(this.text ? [{ nodeType: 3, textContent: this.text }] : []), ...this.children]; }
  set textContent(value) { this.text = value; this.children = []; }
  get firstChild() { return this.children[0] || null; }
  get isConnected() { return this.tagName === 'BODY' || !!this.parentElement?.isConnected; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { this.listeners[k] = fn; }
  appendChild(node) { return this.insertBefore(node, null); }
  insertBefore(node, before) {
    node.remove();
    const i = before ? this.children.indexOf(before) : this.children.length;
    assert.ok(i >= 0); this.children.splice(i, 0, node); node.parentElement = this; return node;
  }
  before(node) { this.parentElement.insertBefore(node, this); }
  after(node) {
    const siblings = this.parentElement.children;
    this.parentElement.insertBefore(node, siblings[siblings.indexOf(this) + 1] || null);
  }
  remove() {
    if (this.parentElement) {
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this), 1); this.parentElement = null;
    }
  }
  replaceWith(node) { this.before(node); this.remove(); }
  contains(node) { return this === node || this.children.some(c => c.contains(node)); }
  matches(selector) {
    return selector.split(',').some(s => {
      s = s.trim();
      const attr = s.match(/\[([^\]*^=\s]+)(\*=|\^=|=)"([^"]*)"\s*(i)?\]/);
      if (attr) {
        let actual = this.attrs[attr[1]] || '', expected = attr[3];
        if (attr[4]) { actual = actual.toLowerCase(); expected = expected.toLowerCase(); }
        if (attr[2] === '*=' ? !actual.includes(expected)
          : attr[2] === '^=' ? !actual.startsWith(expected) : actual !== expected) return false;
        s = s.replace(attr[0], '');
      }
      if (s.startsWith('#')) return this.id === s.slice(1);
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      const [tag, cls] = s.split('.');
      return (!tag || tag.toUpperCase() === this.tagName) && (!cls || this.classList.contains(cls));
    });
  }
  closest(s) { return this.matches(s) ? this : this.parentElement?.closest(s) || null; }
  querySelectorAll(s) {
    return this.children.flatMap(c => [...(c.matches(s) ? [c] : []), ...c.querySelectorAll(s)]);
  }
  querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  getBoundingClientRect() {
    const hidden = this.closest('[data-hidden="true"]');
    return { width: hidden ? 0 : 44, height: hidden ? 0 : 44 };
  }
  checkVisibility() {
    return !this.closest('[data-invisible="true"]') && !this.closest('[data-hidden="true"]');
  }
}

function harness(pathname = '/release/ep/deafheaven/at-work-in-the-fields-of-the-bomb/') {
  const body = new Element('body'), timers = [], observers = [], requests = [];
  let storageListener;
  const context = vm.createContext({
    window: {}, location: { pathname, href: 'https://rateyourmusic.com' + pathname },
    document: {
      body, documentElement: { clientWidth: 1200 }, title: 'EP fixture',
      createElement: tag => new Element(tag),
      querySelectorAll: s => s === '.album_info tr'
        ? body.querySelectorAll('.album_info').flatMap(table => table.querySelectorAll('tr'))
        : body.querySelectorAll(s), querySelector: s => body.querySelector(s),
      getElementById: id => body.querySelector('#' + id), contains: node => body.contains(node),
    },
    chrome: { storage: { onChanged: { addListener(fn) { storageListener = fn; } } }, runtime: {
      getURL: p => 'chrome-extension://fixture/' + p,
      sendMessage(msg, callback) { requests.push({ msg, callback }); },
    } },
    console: { info() {} }, setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
    MutationObserver: class {
      constructor(callback) { this.callback = callback; this.disconnects = 0; this.observes = 0; observers.push(this); }
      observe() { this.observes++; } disconnect() { this.disconnects++; }
    },
  });
  vm.runInContext(source.replace('  // ----------------------------------------------------------- 启动', `
    const readAlbumInfo = pageAlbumInfo;
    pageAlbumInfo = () => ({ type: 'album', title: 'At Work in the Fields of the Bomb', artist: 'Deafheaven' });
    toast = () => {};
    globalThis.placement = { injectAlbumButton, injectSongButton, readAlbumInfo, pageSongInfo, pageReleaseYear, sortAlbums, buildQuery, watchRerender, setEntryBadge, toggleCollect, ui };
    return;
    // ----------------------------------------------------------- 启动`), context);
  const add = (tag, attrs = {}, parent = body, text = '') => parent.appendChild(new Element(tag, attrs, text));
  return { body, add, api: context.placement, doc: context.document, timers, observers, requests,
    change: changes => storageListener(changes, 'local'),
    button: () => body.querySelector('#rym-netease-album-slot') };
}

test('release query excludes the small grey translation and mobile artist row in the real RYM layout', () => {
  const h = harness();
  const title = h.add('div', { class: 'album_title' }, h.body, '若者たちへ ');
  const translation = h.add('span', {}, title, 'Dear Youths,');
  translation.style.fontSize = '0.7em'; translation.style.color = 'var(--mono-6)';
  h.add('input', { class: 'album_shortcut', value: '[Album9279076]' }, title);
  h.add('div', { class: 'show-for-small album_artist_small' }, title, 'By 羊文学 [Hitsujibungaku]');
  h.add('a', { href: '/artist/羊文学' }, h.body, '羊文学 [Hitsujibungaku]');
  assert.equal(h.api.readAlbumInfo().title, '若者たちへ');
  assert.equal(h.api.buildQuery(h.api.readAlbumInfo()), '若者たちへ 羊文学');
});

test('release titles preserve English subtitles, punctuation and nested primary text', () => {
  const h = harness();
  const title = h.add('h1', { class: 'page_title' }, h.body, 'English Album: ');
  h.add('em', {}, title, 'A Real Subtitle');
  assert.equal(h.api.readAlbumInfo().title, 'English Album: A Real Subtitle');
  title.textContent = 'Dear Youths,';
  assert.equal(h.api.readAlbumInfo().title, 'Dear Youths,');
});

test('release title ignores marked subtext but preserves normal coloured title spans', () => {
  const h = harness();
  const title = h.add('div', { class: 'album_title' });
  const primary = h.add('span', {}, title, '主标题');
  primary.style.color = 'black'; primary.style.fontSize = '1em';
  h.add('span', { class: 'subtext' }, title, ' Translation');
  assert.equal(h.api.readAlbumInfo().title, '主标题');
});

test('release metadata still falls back to document title when heading is absent', () => {
  const h = harness();
  h.doc.title = '若者たちへ by 羊文学 [Hitsujibungaku] - Rate Your Music';
  assert.equal(h.api.buildQuery(h.api.readAlbumInfo()), '若者たちへ 羊文学');
});

test('release date supplies a ranking year but never changes the search text', () => {
  const h = harness();
  h.add('h1', { class: 'album_title' }, h.body, 'PRODUCT');
  h.add('a', { href: '/artist/sophie/' }, h.add('div', { class: 'album_artist' }), 'SOPHIE');
  const table = h.add('table', { class: 'album_info' });
  const row = h.add('tr', {}, table);
  h.add('th', {}, row, 'Released');
  h.add('td', {}, row, '27 November 2015');
  const info = h.api.readAlbumInfo();
  assert.equal(info.year, 2015);
  assert.equal(h.api.buildQuery(info), 'PRODUCT SOPHIE');
});

test('release year reads structured dates and ignores unrelated years', () => {
  const h = harness();
  h.doc.title = 'PRODUCT (2015) by SOPHIE';
  h.add('p', {}, h.body, 'Reviewed in 2025');
  const table = h.add('table', { class: 'album_info' });
  const row = h.add('tr', {}, table);
  h.add('th', {}, row, 'Recorded'); h.add('td', {}, row, '2014');
  assert.equal(h.api.pageReleaseYear(), null);
  const date = h.add('meta', { itemprop: 'datePublished', content: '2015-11-27' });
  assert.equal(h.api.pageReleaseYear(), 2015);
  date.attrs.content = 'Unknown';
  assert.equal(h.api.pageReleaseYear(), null);
});

test('album ranking prefers the page year, including reissues, while text matches dominate', () => {
  const h = harness();
  h.api.ui.ctx = { title: 'PRODUCT', artist: 'SOPHIE', year: 2015 };
  const original = { id: 1, name: 'PRODUCT', artist: 'SOPHIE', year: 2015 };
  const reissue = { ...original, id: 2, year: 2025 };
  const near = { ...original, id: 3, year: 2016 };
  const wrongArtist = { ...original, id: 4, artist: 'Other' };
  const wrongTitle = { ...original, id: 5, name: 'Other' };
  const list = [reissue, near, original, wrongArtist, wrongTitle];
  assert.deepEqual(Array.from(h.api.sortAlbums(list), item => item.id), [1, 3, 2, 4, 5]);
  assert.equal(list[0], reissue);
  h.api.ui.ctx.year = 2025;
  assert.equal(h.api.sortAlbums(list)[0].id, 2);
});

test('correct artist with a version suffix beats an exact title by another artist even in the same year', () => {
  const h = harness();
  h.api.ui.ctx = { title: 'PRODUCT', artist: 'SOPHIE', year: 2015 };
  const wrong = { id: 1, name: 'PRODUCT', artist: 'Other Artist', year: 2015 };
  const right = { id: 2, name: 'PRODUCT (Deluxe)', artist: 'SOPHIE', year: 2025 };
  const collab = { id: 3, name: 'PRODUCT', artist: 'SOPHIE / Other Artist', year: 2025 };
  assert.deepEqual(Array.from(h.api.sortAlbums([wrong, collab, right]), item => item.id), [3, 2, 1]);
  const exact = { ...right, id: 4, name: 'PRODUCT' };
  assert.equal(h.api.sortAlbums([wrong, collab, right, exact])[0].id, 4);
});

test('unknown or tied release years preserve the existing result order', () => {
  const h = harness();
  const list = [2025, null, 2015].map((year, id) => ({ id, name: 'PRODUCT', artist: 'SOPHIE', year }));
  for (const year of [undefined, null, '', 0, 'unknown']) {
    h.api.ui.ctx = { title: 'PRODUCT', artist: 'SOPHIE', year };
    assert.deepEqual(Array.from(h.api.sortAlbums(list), item => item.id), [0, 1, 2]);
  }
  h.api.ui.ctx.year = 2015;
  assert.deepEqual(Array.from(h.api.sortAlbums(list), item => item.id), [2, 0, 1]);
  assert.deepEqual(Array.from(h.api.sortAlbums([list[2], { ...list[2], id: 3 }]), item => item.id), [2, 3]);
});

test('/song/ pages inject one song entry without an album badge or collection lookup', () => {
  const h = harness('/song/olivia-rodrigo/take-me-home-4-christmas/');
  h.add('h1', { class: 'song_title' }, h.body, 'Take Me Home 4 Christmas');
  h.add('div', { class: 'song_artist' }, h.body, 'Olivia Rodrigo');
  assert.equal(h.api.injectAlbumButton(), 0);
  assert.equal(h.api.injectSongButton(), 1); h.api.injectSongButton();
  const entry = h.body.querySelector('#rym-netease-song-slot');
  assert.equal(h.body.querySelectorAll('#rym-netease-song-slot').length, 1);
  assert.equal(entry.__ctx.type, 'song');
  assert.equal(h.api.buildQuery(entry.__ctx), 'Take Me Home 4 Christmas Olivia Rodrigo');
  assert.equal(entry.querySelector('.rym-netease-collection-badge'), null);
  assert.equal(h.requests.length, 0);
});

test('song page parsing keeps Live/Remix suffixes and strips the page title metadata', () => {
  const h = harness('/song/artist/example/');
  h.doc.title = 'Example (Live) by Example Artist (Song, Rock): Reviews, Ratings - Rate Your Music';
  assert.deepEqual(JSON.parse(JSON.stringify(h.api.pageSongInfo())), { type: 'song', title: 'Example (Live)', artist: 'Example Artist' });
});

test('song page parsing can use og:title or Unicode URL slugs when visible headings are missing', () => {
  const h = harness('/song/olivia-rodrigo/take-me-home-4-christmas/');
  const meta = h.add('meta', { property: 'og:title', content: 'Take Me Home 4 Christmas by Olivia Rodrigo (Song)' });
  assert.equal(h.api.pageSongInfo().artist, 'Olivia Rodrigo');
  meta.remove();
  assert.equal(h.api.pageSongInfo().title, 'take me home 4 christmas');
  assert.equal(h.api.pageSongInfo().artist, 'olivia rodrigo');
  const unicode = harness('/song/%E6%AD%8C%E6%89%8B/%E6%AD%8C%E5%90%8D/');
  assert.equal(unicode.api.pageSongInfo().title, '歌名');
  assert.equal(unicode.api.pageSongInfo().artist, '歌手');
});

test('song entry migrates from its title fallback into a late media row and is repaired after redraw', () => {
  const h = harness('/song/example-artist/example/');
  h.add('h1', {}, h.body, 'Example'); h.api.injectSongButton();
  const entry = h.body.querySelector('#rym-netease-song-slot');
  assert.ok(entry.parentElement.classList.contains('rym-netease-entry-row--title'));
  const row = h.add('div', { class: 'media_links_btn_list' }); h.api.injectSongButton();
  assert.equal(entry.parentElement, row); assert.equal(row.firstChild, entry);
  entry.remove(); h.api.injectSongButton();
  assert.equal(h.body.querySelectorAll('#rym-netease-song-slot').length, 1);
});

test('song entry does not appear on unrelated paths or song index pages', () => {
  for (const pathname of ['/songs/artist/title/', '/song/', '/artist/example/', '/release/single/artist/title/']) {
    assert.equal(harness(pathname).api.injectSongButton(), 0);
  }
});

test('EP without Bandcamp puts entry first beside Apple, Spotify, SoundCloud, Tidal, Deezer, Qobuz', () => {
  const h = harness(), row = h.add('div');
  for (const name of ['music.apple.com', 'open.spotify.com', 'soundcloud.com', 'tidal.com', 'deezer.com', 'qobuz.com']) {
    h.add('img', { alt: name }, h.add('a', { href: 'https://' + name + '/album/1' }, row));
  }
  h.api.injectAlbumButton();
  assert.equal(h.button().parentElement, row);
  assert.equal(row.firstChild, h.button());
  assert.equal(h.button().classList.contains('rym-netease-btn--floating'), false);
  assert.equal(h.button().__ctx.artist, 'Deafheaven');
});

test('a single platform icon, including indirect links with a label, is enough', () => {
  for (const name of ['Spotify', 'Apple Music', 'SoundCloud', 'Tidal', 'Deezer', 'Qobuz', 'Bandcamp']) {
    const h = harness(), row = h.add('div');
    h.add('svg', {}, h.add('a', { href: '/media/redirect/1', 'aria-label': name }, row));
    h.api.injectAlbumButton();
    assert.equal(h.button().parentElement, row, name);
  }
});

test('empty structured media bars accept an entry without any provider links', () => {
  const h = harness(), row = h.add('div', { class: 'media_links_btn_list' });
  h.api.injectAlbumButton(); assert.equal(row.firstChild, h.button());
});

test('hidden media bars are skipped in favor of a visible bar', () => {
  const h = harness();
  h.add('div', { class: 'media_links_btn_list', 'data-hidden': 'true' });
  const row = h.add('div', { class: 'media_links_btn_list' });
  h.api.injectAlbumButton(); assert.equal(row.firstChild, h.button());
});

test('without media links, create a row above Submit media links and never insert into the cover', () => {
  const h = harness(), cover = h.add('div'); h.add('img', { src: 'cover.jpg' }, cover);
  const submit = h.add('a', {}, h.body, 'Submit media links');
  h.api.injectAlbumButton();
  assert.equal(h.button().parentElement.className, 'rym-netease-entry-row');
  assert.equal(cover.children.length, 1);
  assert.ok(h.body.children.indexOf(h.button().parentElement) < h.body.children.indexOf(submit));
  h.api.injectAlbumButton();
  assert.equal(h.body.querySelectorAll('.rym-netease-entry-row').length, 1);
  assert.equal(h.body.querySelectorAll('#rym-netease-album-slot').length, 1);
});

test('a media bar that keeps its dimensions but is invisible cannot swallow the entry', () => {
  const h = harness();
  const hidden = h.add('div', { class: 'media_links_btn_list', 'data-invisible': 'true' });
  h.add('a', {}, hidden, 'Submit media links');
  const title = h.add('h1', { class: 'page_title' }, h.body, 'Album only on NetEase');
  h.api.injectAlbumButton();
  assert.equal(hidden.contains(h.button()), false);
  assert.equal(h.button().parentElement, h.body.children[h.body.children.indexOf(title) + 1]);
  assert.equal(h.button().classList.contains('rym-netease-btn--floating'), false);
});

test('no providers, media bar or submit link: show one entry below the title, then move into a delayed media bar', () => {
  const h = harness();
  const title = h.add('h1', { class: 'page_title' }, h.body, 'Album only on NetEase');
  h.api.injectAlbumButton();
  const button = h.button();
  assert.equal(button.parentElement.classList.contains('rym-netease-entry-row--title'), true);
  assert.equal(h.body.children[h.body.children.indexOf(title) + 1], button.parentElement);
  assert.equal(typeof button.listeners.click, 'function');
  h.api.injectAlbumButton();
  assert.equal(h.button(), button);
  assert.equal(h.body.querySelectorAll('.rym-netease-entry-row').length, 1);
  const media = h.add('div', { class: 'media_links_btn_list' });
  h.api.injectAlbumButton();
  assert.equal(media.firstChild, button);
  assert.equal(h.body.querySelectorAll('.rym-netease-entry-row').length, 0);
});

test('no media bar or submit link still yields one floating entry; delayed media bar takes it over', () => {
  const h = harness(); h.api.injectAlbumButton(); const button = h.button();
  assert.equal(button.classList.contains('rym-netease-btn--floating'), true);
  const row = h.add('div', { class: 'media_links_btn_list' });
  h.api.watchRerender(); h.observers[0].callback(); h.timers.at(-1)();
  assert.equal(h.button(), button); assert.equal(row.firstChild, button);
  assert.equal(button.classList.contains('rym-netease-btn--floating'), false);
  assert.equal(h.body.querySelectorAll('#rym-netease-album-slot').length, 1);
  assert.equal(h.observers[0].disconnects, 1); assert.equal(h.observers[0].observes, 2);
  button.remove(); h.api.injectAlbumButton(); assert.ok(h.button());
});

test('all release types are supported, while home, charts and artist pages do not get a release entry', () => {
  for (const kind of ['album', 'ep', 'single', 'comp', 'mixtape', 'dj-mix']) {
    const h = harness(`/release/${kind}/artist/title/`);
    h.api.injectAlbumButton(); assert.ok(h.button(), kind);
  }
  for (const url of ['/', '/charts/', '/artist/deafheaven/', '/release/']) {
    const h = harness(url); h.api.injectAlbumButton(); assert.equal(h.button(), null, url);
  }
});

test('saved badge restores without opening the panel and updates after storage changes', () => {
  const h = harness(); h.api.injectAlbumButton(); const button = h.button();
  assert.equal(h.requests[0].msg.type, 'getReleaseBadge');
  h.requests[0].callback({ ok: true, collected: true });
  assert.equal(button.classList.contains('rym-netease-btn--collected'), true);
  assert.match(button.attrs['aria-label'], /已收藏/);
  const badge = button.querySelector('.rym-netease-collection-badge');
  assert.equal(badge.textContent, '✓'); assert.equal(badge.attrs['aria-hidden'], 'true');
  h.change({ ne_collected: { newValue: { ids: [] } } });
  h.requests.at(-1).callback({ ok: true, collected: false });
  assert.equal(button.classList.contains('rym-netease-btn--collected'), false);
  assert.doesNotMatch(button.attrs['aria-label'], /已收藏/);
});

test('a stale badge response cannot restore a check after a newer cancellation response', () => {
  const h = harness(); h.api.injectAlbumButton(); const old = h.requests[0];
  h.change({ ne_collected: {} });
  h.requests.at(-1).callback({ ok: true, collected: false });
  old.callback({ ok: true, collected: true });
  assert.equal(h.button().classList.contains('rym-netease-btn--collected'), false);
});

test('page redraw keeps one badge and image fallback preserves the check', () => {
  const h = harness(); h.api.injectAlbumButton(); h.requests[0].callback({ ok: true, collected: true });
  h.api.injectAlbumButton();
  assert.equal(h.requests.length, 1);
  const img = h.button().querySelector('img'); img.listeners.error();
  assert.equal(h.button().querySelectorAll('.rym-netease-collection-badge').length, 1);
  assert.equal(h.button().classList.contains('rym-netease-btn--collected'), true);
});

test('successful collection and cancellation bind the current release and immediately update its entry', async () => {
  const h = harness(); h.api.injectAlbumButton(); h.requests[0].callback({ ok: true, collected: false });
  h.api.ui.login.loggedIn = true;
  for (const saved of [true, false]) {
    const pending = h.api.toggleCollect({ id: 22 }, new Element('button'));
    h.requests.at(-1).callback({ ok: true, collected: saved, collectionScope: 'bridge' });
    await Promise.resolve();
    const bind = h.requests.at(-1);
    assert.equal(bind.msg.type, 'rememberReleaseCollection');
    assert.equal(bind.msg.collected, saved); assert.equal(bind.msg.mode, 'bridge');
    assert.match(bind.msg.pathname, /^\/release\/ep\//);
    bind.callback({ ok: true });
    h.requests.at(-1).callback({ ok: true, collected: saved });
    await pending;
    assert.equal(h.button().classList.contains('rym-netease-btn--collected'), saved);
  }
});

test('a failed collection never records an association or marks the entry', async () => {
  const h = harness(); h.api.injectAlbumButton(); h.requests[0].callback({ ok: true, collected: false });
  h.api.ui.login.loggedIn = true;
  const pending = h.api.toggleCollect({ id: 22 }, new Element('button'));
  h.requests.at(-1).callback({ ok: false, message: '收藏失败' });
  await pending;
  assert.equal(h.requests.filter(r => r.msg.type === 'rememberReleaseCollection').length, 0);
  assert.equal(h.button().classList.contains('rym-netease-btn--collected'), false);
});
