'use strict';
// 批量同步的纯逻辑测试：DOM 只用最小替身，不依赖浏览器环境。
const test = require('node:test');
const assert = require('node:assert/strict');
const sync = require('../extension/lib/rating-sync.js');

function parseSelector(selector) {
  return selector.split(',').map(part => {
    const text = part.trim();
    const tag = (text.match(/^[a-z0-9-]+/) || [''])[0];
    const attrs = [];
    for (const match of text.matchAll(/\[([\w-]+)(?:([*^$]?=)"([^"]*)")?\]/g)) {
      attrs.push({name: match[1], op: match[2] || '', value: match[3] || ''});
    }
    return {tag, attrs};
  });
}

class FakeNode {
  constructor(tag, attrs = {}, text = '') {
    this.tag = tag; this.attrs = attrs; this.ownText = text;
    this.children = []; this.parentElement = null;
  }
  append(...nodes) {
    for (const child of nodes) { child.parentElement = this; this.children.push(child); }
    return this;
  }
  get textContent() {
    return [this.ownText, ...this.children.map(child => child.textContent)].filter(Boolean).join(' ');
  }
  get classList() { return String(this.attrs.class || '').split(/\s+/).filter(Boolean); }
  getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; }
  matches(selector) {
    return parseSelector(selector).some(spec => {
      if (spec.tag && this.tag !== spec.tag) return false;
      return spec.attrs.every(({name, op, value}) => {
        const actual = String(this.getAttribute(name) ?? '');
        if (op === '*=') return actual.includes(value);
        if (op === '^=') return actual.startsWith(value);
        if (op === '$=') return actual.endsWith(value);
        if (op === '=') return actual === value;
        return this.getAttribute(name) !== null;
      });
    });
  }
  *walk() { for (const child of this.children) { yield child; yield* child.walk(); } }
  querySelectorAll(selector) { return [...this.walk()].filter(node => node.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function release(path, title, artist, score) {
  const row = new FakeNode('div', {class: 'row'});
  row.append(new FakeNode('a', {href: path}, title));
  if (artist) row.append(new FakeNode('a', {href: '/artist/9'}, artist));
  if (score !== undefined) row.append(new FakeNode('span', {class: 'page_rating'}, String(score)));
  return row;
}

function page(...rows) {
  const root = new FakeNode('div');
  for (const row of rows) root.append(row);
  return root;
}

test('parseRatings 只认同源的 release 链接并按路径去重', () => {
  const doc = page(
    release('/release/1/a/b', 'Dance Tonight!', 'Orchid', 4.5),
    release('/release/1/a/b', 'Dance Tonight!', 'Orchid', 4.5),
    release('/release/2/c/d', 'Terrorize', 'Orchid', 4),
    release('https://example.com/release/3/e/f', 'Elsewhere', '', 3),
  );
  const rows = sync.parseRatings(doc, 'https://rateyourmusic.com/collection/me/rym/1');
  assert.deepEqual(rows, [
    {url: 'https://rateyourmusic.com/release/1/a/b', path: '/release/1/a/b', title: 'Dance Tonight!', artist: 'Orchid', score: 4.5},
    {url: 'https://rateyourmusic.com/release/2/c/d', path: '/release/2/c/d', title: 'Terrorize', artist: 'Orchid', score: 4},
  ]);
});

test('parseRatings 不把非 release 链接当专辑', () => {
  const doc = page(
    new FakeNode('div', {}, 'x').append(new FakeNode('a', {href: '/artist/12'}, 'Singer')),
    new FakeNode('div', {}, 'y').append(new FakeNode('a', {href: '/release/9/z'}, 'Short path')),
  );
  assert.deepEqual(sync.parseRatings(doc, 'https://rateyourmusic.com/collection/me/rym/1'), []);
});

test('pickAlbum 优先同艺人的精确同名专辑', () => {
  const entry = {title: 'Dance Tonight! Revolution Tomorrow!', artist: 'Orchid'};
  const albums = [
    {id: 1, name: 'Dance Tonight! Revolution Tomorrow! (Live)', artist: 'Someone', sub: 'Some Band'},
    {id: 2, name: 'Dance Tonight! Revolution Tomorrow!', artist: 'Orchid', sub: 'Orchid'},
  ];
  assert.equal(sync.pickAlbum(entry, albums).id, 2);
});

test('pickAlbum 找不到同名专辑时返回 null，而不是硬塞第一条', () => {
  const entry = {title: 'Terrorize', artist: 'Orchid'};
  assert.equal(sync.pickAlbum(entry, [{id: 7, name: 'Chaos Is Me', artist: 'Orchid'}]), null);
  assert.equal(sync.pickAlbum(entry, []), null);
});

test('releasePath 拒绝跨域与缺段的地址', () => {
  assert.equal(sync.releasePath('https://rateyourmusic.com/release/1/a/b', 'https://rateyourmusic.com/x'), '/release/1/a/b');
  assert.equal(sync.releasePath('/release/1/a/b/', 'https://rateyourmusic.com/x'), '/release/1/a/b');
  assert.equal(sync.releasePath('https://sonemic.com/release/1/a/b', 'https://rateyourmusic.com/x'), null);
  assert.equal(sync.releasePath('/release/1/a', 'https://rateyourmusic.com/x'), null);
});

test('只从登录页头识别本人账号，不使用评论作者、当前个人主页或别人的 collection', () => {
  const doc = page(new FakeNode('a', {href:'/~reviewer'}, 'Reviewer'),
    new FakeNode('div', {id:'page_header'}).append(new FakeNode('a', {href:'/~myself'}, 'Me')));
  for (const href of ['https://rateyourmusic.com/release/album/a/b', 'https://rateyourmusic.com/collection/other/rym/2', 'https://rateyourmusic.com/~other']) {
    assert.equal(sync.ratingsUrl(doc, href), 'https://rateyourmusic.com/collection/myself/r0.5-5.0');
  }
  assert.equal(sync.ratingsUrl(page(new FakeNode('a', {href:'/~other'})), 'https://rateyourmusic.com/collection/other/rym'), null);
  assert.equal(sync.ratingsUrl(doc, 'https://evilrateyourmusic.com/'), null);
});

test('支持数字路径和页码翻页，拒绝跨账号/跨站/倒退的 next', () => {
  const base='https://rateyourmusic.com/collection/me/rym/1';
  assert.equal(sync.nextPageUrl(page(new FakeNode('a',{href:'/collection/me/rym/2'},'2')), base), 'https://rateyourmusic.com/collection/me/rym/2');
  for(const href of ['/collection/other/rym/2','https://example.com/collection/me/rym/2','/collection/me/rym/1']) {
    assert.throws(()=>sync.nextPageUrl(page(new FakeNode('a',{href,rel:'next'},'Next')),base), /下一页/);
  }
});

test('nextPageUrl 只认 next 链接', () => {
  const doc = new FakeNode('div');
  doc.append(new FakeNode('a', {href: '/collection/me/rym?page=2', rel: 'next'}, 'Next'));
  assert.equal(sync.nextPageUrl(doc, 'https://rateyourmusic.com/collection/me/rym'),
    'https://rateyourmusic.com/collection/me/rym?page=2');
  assert.equal(sync.nextPageUrl(new FakeNode('div'), 'https://rateyourmusic.com/x'), null);
});

test('collectRatings 顺着 next 读完所有页，并按 release 去重', async () => {
  const first = page(release('/release/1/a/b', 'One', 'A', 4.5));
  first.append(new FakeNode('a', {href: '/collection/me/rym?page=2', rel: 'next'}, 'Next'));
  const second = page(release('/release/2/c/d', 'Two', 'B', 3), release('/release/1/a/b', 'One', 'A', 4.5));
  const seen = [];
  const fetchPage = async url => { seen.push(url); return url.includes('page=2') ? second : first; };
  const result = await sync.collectRatings(fetchPage, 'https://rateyourmusic.com/collection/me/rym');
  assert.equal(seen.length, 2);
  assert.equal(result.pages, 2);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.entries.map(entry => entry.path), ['/release/1/a/b', '/release/2/c/d']);
});

test('列表页把分数写在 class 里（rating_45）也能读出来', () => {
  const row = new FakeNode('div', {class: 'collection_tr'});
  row.append(new FakeNode('a', {href: '/release/5/e/f'}, 'Classy'));
  row.append(new FakeNode('td', {class: 'collection_rating_td rating_45'}, ''));
  const rows = sync.parseRatings(row, 'https://rateyourmusic.com/collection/me/rym');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].score, 4.5);
});


const library = require('../extension/lib/rating-library.js');
function collection(username, ...rows) {
  return page(new FakeNode('div',{id:'page_header'}).append(new FakeNode('a',{href:'/~'+username},username)),
    new FakeNode('div',{id:'collection_list'}).append(...rows));
}
function harness(fetcher, options={}) {
  let time=100000;
  const data={};
  const storage={get:async k=>({[k]:structuredClone(data[k])}),set:async obj=>{Object.assign(data,structuredClone(obj));}};
  let locked=false;
  const locks={request:async(_name,_options,fn)=>{if(locked)return fn(null);locked=true;try{return await fn({});}finally{locked=false;}}};
  const doc=collection('me');
  const params={doc,href:'https://rateyourmusic.com/genre/rock/',storage,locks,fetchPage:fetcher,now:()=>time,gap:100,fresh:1000,...options};
  return {data,params,make:()=>library.create(params),advance(ms=100){time+=ms;}};
}

test('Collection 星星图片读取个人半星，不使用平均分和邻行分数', () => {
  const row=release('/release/album/a/one','One','A');
  row.append(new FakeNode('img',{alt:'4.50 stars',src:'/images/4.5.png'}));
  const unrated=release('/release/album/a/two','Two','A');
  unrated.append(new FakeNode('span',{class:'community_rating'},'3.5'));
  const doc=collection('me',row,unrated);
  assert.deepEqual(sync.parseRatings(doc,'https://rateyourmusic.com/collection/me/rym').map(e=>e.score),[4.5,null]);
  assert.throws(()=>library.validatePage(doc,'https://rateyourmusic.com/collection/me/rym',sync.ownIdentity(doc,'https://rateyourmusic.com/')),/未识别/);
});

test('自动逐页缓存，在另一个页面/实例继续，完成前不发布半份结果，刷新完整替换', async () => {
  const urls=[];
  const h=harness(async url=>{urls.push(url);return url.endsWith('/2')
    ? collection('me',release('/release/album/a/two','Two','A',3))
    : collection('me',release('/release/album/a/one','One','A',4.5),new FakeNode('a',{href:'/collection/me/rym/2',rel:'next'},'Next'));});
  let c=h.make();await c.tick();let view=await c.get();
  assert.equal(view.scan.pages,1);assert.equal(view.snapshot,undefined);
  await c.tick();assert.equal(urls.length,1);
  c.stop();h.advance();c=h.make();await c.tick();view=await c.get();
  assert.equal(view.scan,null);assert.equal(view.snapshot.entries.length,2);assert.equal(urls.length,2);
  await c.tick();assert.equal(urls.length,2);
  h.params.fetchPage=async()=>collection('me',release('/release/album/a/one','One','A',5));
  c=h.make();h.advance();await c.refresh();await c.tick();
  // refresh schedules asynchronously; wait for the elected writer to finish.
  await new Promise(resolve=>setImmediate(resolve));
  view=await c.get();assert.equal(view.snapshot.entries.length,1);assert.equal(view.snapshot.entries[0].score,5);
});

test('跨标签页只发一次请求，下一页保持间隔；暂停后保留断点', async () => {
  let resolve, calls=0;
  const h=harness(async()=>{calls++;return new Promise(r=>{resolve=r;});});
  const a=h.make(),b=h.make();const run=a.tick();await new Promise(r=>setImmediate(r));
  await b.tick();assert.equal(calls,1);
  resolve(collection('me',release('/release/album/a/one','One','A',4),new FakeNode('a',{href:'/collection/me/rym/2',rel:'next'},'Next')));await run;
  await b.pause();h.advance();await a.tick();assert.equal(calls,1);assert.equal((await a.get()).scan.pages,1);
});

test('验证/429 保留完整缓存，遵守 Retry-After，换账号/退出不读他人缓存', async () => {
  let calls=0,fail=false;
  const h=harness(async()=>{calls++;if(fail)throw Object.assign(Error('HTTP 429'),{retryAfterMs:1800000});return collection('me',release('/release/album/a/one','One','A',4));});
  const c=h.make();await c.tick();fail=true;h.advance(1001);await c.tick();
  let view=await c.get();assert.equal(view.snapshot.entries.length,1);assert.equal(view.error,'HTTP 429');
  h.advance(900001);await c.tick();assert.equal(calls,2);
  const other=collection('other');const otherView=await library.create({...h.params,doc:other}).get();assert.equal(otherView.snapshot,undefined);
  const logout=library.create({...h.params,doc:page()});await logout.tick();assert.equal((await logout.get()).identity,null);assert.equal(calls,2);
});

test('异常 HTML 和不完整解析不会清空缓存，空 collection 可以确认完成', async () => {
  const who={id:'https://rateyourmusic.com:me',start:'https://rateyourmusic.com/collection/me/rym'};
  assert.throws(()=>library.validatePage(page(new FakeNode('title',{},'Just a moment')),who.start,who),/验证/);
  assert.throws(()=>library.validatePage(page(),who.start,who),/登录/);
  const h=harness(async()=>collection('me'));
  const c=h.make();await c.tick();assert.deepEqual((await c.get()).snapshot.entries,[]);
});

test('触及页数上限保留断点并暂停，不标记完整', async () => {
  const h=harness(async()=>collection('me',release('/release/album/a/one','One','A',4),new FakeNode('a',{href:'/collection/me/rym/2',rel:'next'},'Next')),{maxPages:1});
  const c=h.make();await c.tick();h.advance();await c.tick();const view=await c.get();
  assert.equal(view.snapshot,undefined);assert.equal(view.paused,true);assert.match(view.error,/上限/);
});

test('同步记录区分 RYM 和网易云账号', () => {
  assert.notEqual(sync.doneKey({id:'one'},'netease','1'),sync.doneKey({id:'two'},'netease','1'));
  assert.notEqual(sync.doneKey({id:'one'},'netease','1'),sync.doneKey({id:'one'},'netease','2'));
});
