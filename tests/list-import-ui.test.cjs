'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const UI = require('../extension/lib/list-import-ui.js');
const Model = require('../extension/lib/list-import.js');
const Migration = require('../extension/lib/migration-service.js');
const source = 'https://rateyourmusic.com/list/user/christmas/';
const entry = (title, type = 'song') => ({ type, title, artist: 'Artist', position: 1 });
const doc = data => ({ data, querySelector: () => ({ textContent: 'Christmas' }) });
let sequence = 0;
function fixture(options = {}) {
  const calls = [], data = {}, fetched = [], external = [];
  const migration = Migration.create({ scope: 'migration_ui_' + ++sequence,
    account: async () => options.loggedIn === false ? null : { userId: 7 },
    store: { get: async key => data[key], set: async (key, value) => { data[key] = structuredClone(value); } },
    call: async (path, payload) => {
      external.push({ path, payload });
      if (options.migrate) return options.migrate(path, payload);
      return { status: 200, json: { code: 200, data: path.endsWith('/create') ? { taskId: '77' } : [{ taskId: '77', status: 2, progress: 50 }] } };
    },
  });
  const config = {
    copyText: options.copyText, downloadText: options.downloadText,
    doc: doc(options.page || { entries: [entry('First')], next: null }), url: source + '?_wl_challenge_response=secret',
    model: { ...Model, lookupConcurrency:undefined, lookupConcurrencyOptions:undefined, ...options.model, parse: value => value.data }, active: () => true, render() {},
    login: () => ({ loggedIn: options.loggedIn !== false, profile: { userId: 7 } }),
    scope: async () => 'pure', storage: { get: async key => ({ [key]: data[key] }), set: async value => Object.assign(data, value) },
    fetchPage: async url => { fetched.push(url); if (options.fetch) return options.fetch(url); return doc({ entries: [entry('Second')], next: null }); },
    el: (tag, props, children) => ({ tag, props: props || {}, children: children ? (Array.isArray(children) ? children : [children]) : [],
      appendChild(node) { this.children.push(node); } }),
    albumKey: options.albumKey,
    cachedAlbums: options.cachedAlbums,
    lookupAlbum: options.lookupAlbum || (async entry => {
      calls.push({ path: entry.url || '/release/album/artist/fixture/', entry });
      if (options.resolveAlbum) return options.resolveAlbum(entry);
      return { ok: true, found: false, reason: '外部曲库未找到可用首曲' };
    }),
    bridge: async (path, args) => {
      calls.push({ path, args });
      if (path === '/playlist/migrate/submit') return migration.submit(args.body);
      if (path === '/playlist/migrate/attach') return migration.attach(args.body);
      if (path.startsWith('/playlist/migrate/status?')) return migration.status(new URL('https://fixture' + path).searchParams.get('requestId'));
      throw new Error('unexpected route ' + path);
    },
  };
  return { view: UI.create(config), calls, fetched, data, external, restore: () => UI.create(config) };
}

test('AOTY selectable concurrency overlaps reads, cannot change mid-run, and preserves out-of-order duplicate rows', async () => {
  const model={site:'AOTY',currentPageOnly:true,lookupConcurrency:8,lookupConcurrencyOptions:[1,4,8,16]};
  const rows=Array.from({length:20},(_,i)=>({type:'album',position:i+1,title:'Album '+i,artist:'Artist',url:source+'album-'+i}));
  rows.push({...rows[2],position:21});
  const waiting=[],started=[];
  const h=fixture({model,page:{entries:rows},albumKey:e=>e.url,
    resolveAlbum:e=>new Promise(resolve=>{started.push(e);waiting.push(()=>resolve({ok:true,found:true,title:'Intro '+e.title,artist:'Artist'}))})});
  assert.equal(h.view.state.lookupConcurrency,8);
  h.view.setLookupConcurrency(99);assert.equal(h.view.state.lookupConcurrency,8);
  h.view.setLookupConcurrency(16);assert.equal(h.view.state.lookupConcurrency,16);
  const task=h.view.generateMigration();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(started.length,16);
  h.view.setLookupConcurrency(1);assert.equal(h.view.state.lookupConcurrency,16);
  while(waiting.length){waiting.pop()();await new Promise(resolve=>setImmediate(resolve))}
  await task;const m=h.view.state.migration;
  assert.equal(started.length,20);assert.equal(m.ready,true);assert.equal(m.resolving,21);
  assert.equal(m.text,rows.map(e=>'Intro '+e.title+' - Artist').join('\n'));
  h.view.setLookupConcurrency(1);assert.equal(h.view.state.lookupConcurrency,1);
});

test('RYM default 16-way list scheduling overlaps releases and preserves original order',async()=>{
  const rows=Array.from({length:32},(_,i)=>({type:'album',title:'Album '+i,artist:'Artist',position:i+1,url:source+'release-'+i}));
  const waiting=[];let requests=0;
  const h=fixture({model:Model,page:{entries:rows},albumKey:e=>e.url,
    resolveAlbum:e=>new Promise(resolve=>{requests++;waiting.push(()=>resolve({ok:true,found:true,title:e.title+' Intro',artist:e.artist}))})});
  assert.equal(h.view.state.lookupConcurrency,16);
  const task=h.view.generateMigration();await new Promise(resolve=>setImmediate(resolve));assert.equal(requests,16);
  while(waiting.length){waiting.pop()();await new Promise(resolve=>setImmediate(resolve))}
  await task;assert.equal(requests,32);assert.equal(h.view.state.migration.ready,true);
  assert.equal(h.view.state.migration.text,rows.map(e=>e.title+' Intro - Artist').join('\n'));
});

test('text migration reads every page without login, searches, or mutation of existing matching progress', async () => {
  const h = fixture({ loggedIn: false, page: { entries: [entry('First')], next: source + '2/' } });
  h.data['ne_list_import_resume:pure:' + source] = 'existing-job';
  h.data['ne_list_match_v1:pure:' + source] = { retryAt: Date.now() + 60000, selected: '99' };
  await h.view.restore();
  const before = structuredClone(h.data);
  await h.view.generateMigration();
  assert.equal(h.view.state.migration.text, 'First - Artist\nSecond - Artist');
  assert.equal(h.view.state.migration.count, 2); assert.equal(h.view.state.migration.ready, true);
  assert.deepEqual(h.data, before); assert.deepEqual(h.calls, []); assert.deepEqual(h.external, []);
});

test('text migration does not expose partial output when pagination fails, and can retry', async () => {
  let blocked = true;
  const h = fixture({ page: { entries: [entry('First')], next: source + '2/' }, fetch: () => {
    if (blocked) throw new Error('站点验证');
    return doc({ entries: [entry('Second')], next: null });
  } });
  await h.view.generateMigration(); await h.view.copyMigration();
  assert.equal(h.view.state.migration.ready, false); assert.equal(h.view.state.migration.text, '');
  assert.match(h.view.state.migration.error, /站点验证/);
  blocked = false; await h.view.generateMigration();
  assert.equal(h.view.state.migration.count, 2); assert.equal(h.view.state.migration.error, '');
});

test('text migration copies only songs, exposes exclusions, and downloads identical Unicode text', async () => {
  let copied, downloaded;
  const h = fixture({ page: { entries: [entry('星の歌'), entry('Winter', 'album'), { ...entry('Unknown'), artist: '' }], next: null },
    copyText: async text => { copied = text; }, downloadText: (text, name) => { downloaded = { text, name }; } });
  await h.view.generateMigration(); await h.view.copyMigration(); h.view.downloadMigration();
  assert.equal(copied, '星の歌 - Artist'); assert.equal(h.view.state.migration.excluded.length, 2);
  assert.deepEqual(downloaded, { text: copied, name: 'Christmas' }); assert.equal(h.calls.length, 1);
  assert.equal(h.view.state.migration.excluded[0].reason, '外部曲库未找到可用首曲');
});

test('album entries use the first album and its literal first track, preserving mixed order and duplicates', async () => {
  let copied;
  const h = fixture({ loggedIn: false, page: { entries: [entry('Before'), entry('Winter', 'album'),
    entry('After'), entry('Winter', 'album')], next: null }, copyText: async text => { copied = text; },
    resolveAlbum: () => ({ ok: true, found: true, title: 'Intro', artist: 'Guest', album: 'Winter deluxe', provider: 'iTunes' }) });
  await h.view.generateMigration(); await h.view.copyMigration();
  assert.equal(copied, 'Before - Artist\nIntro - Guest\nAfter - Artist\nIntro - Guest');
  assert.equal(h.view.state.migration.converted.length, 2);
  assert.equal(h.view.state.migration.converted[0].album, 'Winter deluxe');
  assert.equal(h.calls.length, 1); assert.match(h.calls[0].path, /^\/release\//);
  assert.equal(h.external.length, 0);
});

test('album first tracks enter the same single reviewed batch, never the album title or later tracks', async () => {
  const h = fixture({ page: { entries: [entry('Winter', 'album')], next: null },
    resolveAlbum: () => ({ ok: true, found: true, title: 'Opening', artist: 'Artist', album: 'Winter', provider: 'iTunes' }) });
  await h.view.generateMigration(); h.view.state.migration.accepted = true; await h.view.submitMigration();
  const payload = decodeURI(JSON.parse(h.external[0].payload.songs)[0].url);
  assert.equal(payload, 'rpc://playlist/import?text=Opening - Artist');
  assert.equal(h.external.length, 1);
});

test('external metadata failure blocks partial export and allows explicit regeneration', async () => {
  let failing = true;
  const h = fixture({ page: { entries: [entry('Before'), entry('Winter', 'album')], next: null },
    resolveAlbum: () => failing ? { ok: false, message: '接口暂时失败' }
      : { ok: true, found: true, title: 'Intro', artist: 'Artist', provider: 'iTunes' } });
  await h.view.generateMigration();
  assert.equal(h.view.state.migration.ready, false); assert.equal(h.view.state.migration.text, '');
  assert.match(h.view.state.migration.error, /接口暂时失败/);
  failing = false; await h.view.generateMigration();
  assert.equal(h.view.state.migration.text, 'Before - Artist\nIntro - Artist');
});

test('unresolved external albums are explicitly excluded with the supplied reason', async () => {
  const h = fixture({ page: { entries: [entry('Winter', 'album')], next: null },
    resolveAlbum: () => ({ ok: true, found: false, reason: '两个曲库均无可用首曲' }) });
  await h.view.generateMigration();
  assert.equal(h.view.state.migration.ready, true); assert.equal(h.view.state.migration.count, 0);
  assert.equal(h.view.state.migration.excluded[0].reason, '两个曲库均无可用首曲'); assert.equal(h.calls.length, 1);
});

test('one failure among 32 albums does not stop the rest; retry only resolves that failure', async () => {
  const attempted=[]; let failing=true, copied=0;
  const albums=Array.from({length:32},(_,i)=>entry(i===1?'Aesthetically Speaking':'Album '+i,'album'));
  const h=fixture({page:{entries:albums,next:null},copyText:async()=>{copied++;},resolveAlbum:item=>{
    const title=item.title; attempted.push(title);
    return title==='Aesthetically Speaking'&&failing?{ok:false,message:'iTunes 连接超时，已暂停 60 秒'}
      :{ok:true,found:true,title:title+' Intro',artist:'Artist',provider:'iTunes'};
  }});
  await h.view.generateMigration();
  const output=h.view.state.migration;
  assert.equal(attempted.length,32);assert.equal(output.resolving,32);
  assert.equal(output.converted.length,31);assert.equal(output.failures.length,1);
  assert.equal(output.failures[0].title,'Aesthetically Speaking');
  assert.match(output.failures[0].message,/iTunes.*超时/);
  assert.equal(output.ready,false);assert.equal(output.text,'');
  await h.view.copyMigration();output.accepted=true;await h.view.submitMigration();
  assert.equal(copied,0);assert.equal(h.external.length,0);
  failing=false;
  await Promise.all([h.view.retryFailed(),h.view.retryFailed()]);
  assert.equal(attempted.length,33);assert.equal(attempted[32],'Aesthetically Speaking');
  assert.equal(output.failures.length,0);assert.equal(output.resolving,32);
  assert.equal(output.converted.length,32);assert.equal(output.count,32);assert.equal(output.ready,true);
  assert.equal(output.text.split('\n')[1],'Aesthetically Speaking Intro - Artist');
  assert.equal(output.accepted,false);assert.equal(output.error,'');assert.equal(h.fetched.length,0);
});

test('failed duplicate albums share one lookup per retry and keep both list positions', async () => {
  let calls=0,fail=true;
  const h=fixture({page:{entries:[entry('Duplicate','album'),entry('Duplicate','album')],next:null},resolveAlbum:()=>{
    calls++;return fail?{ok:false,message:'iTunes 连接失败'}:{ok:true,found:true,title:'Intro',artist:'Artist',provider:'iTunes'};
  }});
  await h.view.generateMigration();assert.equal(calls,1);assert.equal(h.view.state.migration.failures.length,2);
  fail=false;await h.view.retryFailed();assert.equal(calls,2);
  assert.equal(h.view.state.migration.text,'Intro - Artist\nIntro - Artist');
});

test('an explicitly excluded album unblocks the rest of the list and is listed as not included', async () => {
  const h = fixture({ page: { entries: [entry('Before'), entry('Call Me Rom ()', 'album'), entry('After')], next: null },
    resolveAlbum: () => ({ ok: false, message: 'RYM 专辑页没有曲目表（该发行可能尚未录入）' }) });
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.equal(output.ready, false); assert.equal(output.text, '');
  assert.equal(output.failures.length, 1); assert.equal(output.failures[0].index, 1);
  h.view.excludeFailure(1);
  assert.equal(output.failures.length, 0); assert.equal(output.ready, true);
  assert.equal(output.count, 2); assert.equal(output.text, 'Before - Artist\nAfter - Artist');
  assert.equal(output.excluded.length, 1); assert.equal(output.excluded[0].title, 'Call Me Rom ()');
  assert.match(output.excluded[0].reason, /按你的选择排除.*曲目表/);
  assert.equal(output.accepted, false);
});
test('excluding an unknown or already resolved index changes nothing', async () => {
  const h = fixture({ page: { entries: [entry('Winter', 'album')], next: null },
    resolveAlbum: () => ({ ok: false, message: 'iTunes 连接失败' }) });
  await h.view.generateMigration();
  h.view.excludeFailure(9);
  assert.equal(h.view.state.migration.failures.length, 1); assert.equal(h.view.state.migration.ready, false);
});
test('skipping every remaining failure publishes the rest in one click', async () => {
  const h = fixture({ page: { entries: [entry('Before'), entry('Call Me Rom ()', 'album'), entry('After'),
    entry('Winter', 'album')], next: null },
    resolveAlbum: () => ({ ok: false, message: 'RYM 专辑页没有曲目表（该发行可能尚未录入）' }) });
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.equal(output.failures.length, 2); assert.equal(output.ready, false); assert.equal(output.text, '');
  h.view.excludeAllFailures();
  assert.equal(output.failures.length, 0); assert.equal(output.ready, true); assert.equal(output.error, '');
  assert.equal(output.count, 2); assert.equal(output.text, 'Before - Artist\nAfter - Artist');
  assert.equal(output.excluded.length, 2);
  assert.deepEqual(output.excluded.map(item => item.title), ['Call Me Rom ()', 'Winter']);
  for (const item of output.excluded) assert.match(item.reason, /按你的选择排除.*曲目表/);
  assert.equal(output.accepted, false);
});
test('skipping with nothing failed, or while a batch is still running, changes nothing', async () => {
  const h = fixture({ page: { entries: [entry('Before'), entry('Winter', 'album')], next: null },
    resolveAlbum: () => ({ ok: true, found: true, title: 'Intro', artist: 'Guest', album: 'Winter', provider: 'iTunes' }) });
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.equal(output.ready, true); assert.equal(output.text, 'Before - Artist\nIntro - Guest');
  h.view.excludeAllFailures();
  assert.equal(output.text, 'Before - Artist\nIntro - Guest'); assert.equal(output.excluded.length, 0);
  const busy = fixture({ page: { entries: [entry('Winter', 'album')], next: null },
    resolveAlbum: () => new Promise(() => {}) });
  const pending = busy.view.generateMigration();
  busy.view.excludeAllFailures();
  assert.equal(busy.view.state.migration.failures.length, 0); assert.equal(busy.view.state.migration.ready, false);
  busy.view.destroy(); await Promise.race([pending, new Promise(resolve => setImmediate(resolve))]);
});
test('closing during album conversion stops remaining requests and exposes no partial text', async () => {
  const finishes = [];
  const h = fixture({ page: { entries: [entry('Winter', 'album'), entry('Other', 'album')], next: null },
    resolveAlbum: () => new Promise(resolve => { finishes.push(resolve); }) });
  const pending = h.view.generateMigration();
  await new Promise(resolve => setImmediate(resolve)); h.view.destroy(); finishes.forEach(finish => finish({ ok: true, found: false })); await pending;
  assert.equal(h.calls.length, 2); assert.equal(h.view.state.migration.ready, false);
  assert.equal(h.view.state.migration.text, '');
});

test('at most three album lookups run at once and out-of-order responses preserve list order', async () => {
  let active = 0, max = 0;
  const releases = new Map();
  const h = fixture({ page: { entries: ['A','B','C','D'].map(name => entry(name, 'album')), next: null },
    resolveAlbum: item => new Promise(resolve => {
      const title = item.title; active++; max = Math.max(max, active);
      releases.set(title, () => { active--; resolve({ ok: true, found: true, title: title + ' Intro', artist: 'Artist', provider: 'Spotify' }); });
    }) });
  const task = h.view.generateMigration(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(releases.size, 3); releases.get('C')(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(releases.size, 4); releases.get('D')(); releases.get('B')(); releases.get('A')(); await task;
  assert.equal(max, 3); assert.equal(h.view.state.migration.text, 'A Intro - Artist\nB Intro - Artist\nC Intro - Artist\nD Intro - Artist');
  assert.deepEqual(h.view.state.migration.converted.map(x => x.title), ['A','B','C','D']);
});

test('clipboard denial keeps manual text and download fallback available', async () => {
  const h = fixture({ copyText: async () => { throw new Error('NotAllowedError'); } });
  await h.view.generateMigration(); await h.view.copyMigration();
  assert.equal(h.view.state.migration.text, 'First - Artist');
  assert.match(h.view.state.migration.error, /全选复制.*TXT/);
  assert.equal(h.view.state.migration.copying, false); assert.equal(h.view.state.migration.message, '');
});

test('direct migration requires a reviewed list and login before submitting exactly one batch', async () => {
  const h = fixture(); await h.view.generateMigration();
  await h.view.submitMigration(); assert.equal(h.external.length, 0);
  h.view.state.migration.accepted = true;
  await Promise.all([h.view.submitMigration(), h.view.submitMigration()]);
  assert.equal(h.view.state.migration.job.taskId, '77');
  assert.equal(h.external.filter(item => item.path.endsWith('/create')).length, 1);
  assert.equal(h.calls.filter(item => item.path.startsWith('/search')).length, 0);
  assert.equal(h.external[0].payload.playlistName, 'Christmas');
  const loggedOut = fixture({ loggedIn: false }); await loggedOut.view.generateMigration();
  loggedOut.view.state.migration.accepted = true; await loggedOut.view.submitMigration();
  assert.match(loggedOut.view.state.migration.error, /连接网易云/); assert.equal(loggedOut.calls.length, 0);
});

test('closing and restoring a direct migration only queries the saved task and does not create again', async () => {
  const h = fixture(); await h.view.generateMigration(); h.view.state.migration.accepted = true;
  await h.view.submitMigration(); const requestId = h.view.state.migration.requestId;
  h.view.destroy(); const restored = h.restore(); await restored.restore();
  assert.equal(restored.state.migration.requestId, requestId); assert.equal(restored.state.migration.job.status, 'observed');
  assert.equal(h.external.filter(item => item.path.endsWith('/create')).length, 1);
  assert.equal(restored.state.migration.job.details.includes('progress: 50'), true);
});

test('an uncertain direct migration cannot be resubmitted, including after refresh', async () => {
  const h = fixture({ migrate: () => { throw new Error('Network timeout'); } });
  await h.view.generateMigration(); h.view.state.migration.accepted = true; await h.view.submitMigration();
  assert.equal(h.view.state.migration.job.status, 'uncertain'); await h.view.submitMigration();
  await h.view.queryMigration(); assert.equal(h.external.length, 1);
  const restored = h.restore(); await restored.restore(); assert.equal(restored.state.migration.job.status, 'uncertain');
  assert.equal(h.external.length, 1);
});

const albumEntry = (title, slug, artist = 'Artist', position = 1) =>
  ({ type: 'album', title, artist, position, url: 'https://rateyourmusic.com/release/album/artist/' + slug + '/' });
const releasePath = entry => new URL(entry.url).pathname;

test('batch cache backfill fills every row, requests each release once, and preserves duplicates', async () => {
  const rows = Array.from({ length: 92 }, (_, i) => albumEntry('Album ' + i, 'slug-' + i, 'Artist', i + 1));
  for (let i = 0; i < 8; i++) rows.push(albumEntry('Album ' + i, 'slug-' + i, 'Artist', 93 + i));
  const cached = new Map();
  for (let i = 0; i < 70; i++) cached.set(releasePath(rows[i]), 'Intro Album ' + i);
  const lookups = []; let cacheReads = 0;
  const h = fixture({ page: { entries: rows, next: null }, albumKey: releasePath,
    cachedAlbums: async entries => {
      cacheReads++;
      return entries.map(entry => {
        const title = cached.get(releasePath(entry));
        return title ? { ok: true, found: true, cached: true, title, artist: 'Cached Artist', album: entry.title, provider: 'RYM' } : null;
      });
    },
    resolveAlbum: entry => {
      lookups.push(entry.title);
      return { ok: true, found: true, title: 'Intro ' + entry.title, artist: 'Fetched', album: entry.title, provider: 'RYM' };
    } });
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.equal(cacheReads, 1);
  assert.equal(lookups.length, 22);
  assert.equal(new Set(lookups).size, 22);
  assert.equal(output.albumTotal, 100);
  assert.equal(output.releaseTotal, 92);
  assert.equal(output.cachedTotal, 70);
  assert.equal(output.pendingTotal, 0);
  assert.equal(output.resolving, 100);
  assert.equal(output.ready, true);
  assert.equal(output.text.split('\n').length, 100);
  assert.equal(output.text.split('\n')[0], 'Intro Album 0 - Cached Artist');
  assert.equal(output.text.split('\n')[92], 'Intro Album 0 - Cached Artist');
  assert.equal(output.text.split('\n')[70], 'Intro Album 70 - Fetched');
  assert.equal(output.converted.length, 100);
});

test('an invalid release key is listed separately and never sent to the network', async () => {
  const good = albumEntry('Good', 'good');
  const bad = { ...albumEntry('Bad', 'bad'), url: 'https://other.example/release/album/x/y/' };
  const h = fixture({ page: { entries: [good, bad], next: null },
    albumKey: entry => entry.url.startsWith('https://rateyourmusic.com/') ? releasePath(entry) : null,
    cachedAlbums: async entries => entries.map(() => null),
    resolveAlbum: () => ({ ok: true, found: true, title: 'Intro', artist: 'Artist', provider: 'RYM' }) });
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.equal(h.calls.length, 1);
  assert.equal(output.failures.length, 1);
  assert.match(output.failures[0].message, /地址无效/);
  assert.equal(output.ready, false);
  assert.equal(output.text, '');
});

test('same artist and title on different releases skip legacy title/artist caches', async () => {
  const entries = [albumEntry('Same', 'one'), albumEntry('Same', 'two'), albumEntry('Other', 'three')];
  let cachedArg, lookupArg;
  const h = fixture({ page: { entries, next: null }, albumKey: releasePath,
    cachedAlbums: async list => { cachedArg = list; return list.map(() => null); },
    resolveAlbum: entry => { lookupArg = entry;
      return { ok: true, found: true, title: 'Intro', artist: 'Artist', provider: 'RYM' }; } });
  await h.view.generateMigration();
  assert.deepEqual(cachedArg.map(entry => Boolean(entry.skipLegacyCache)), [true, true, false]);
  assert.equal(Boolean(lookupArg.skipLegacyCache), false);
  assert.equal(h.view.state.migration.ready, true);
});

test('a paused batch keeps every cached row, marks untried rows separately, and continues once', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => albumEntry('Album ' + i, 'slug-' + i));
  let paused = true, attempts = 0;
  const h = fixture({ page: { entries: rows, next: null }, albumKey: releasePath,
    cachedAlbums: async list => list.map(entry => releasePath(entry) === '/release/album/artist/slug-0/' ? null
      : { ok: true, found: true, cached: true, title: 'Cached ' + entry.title, artist: 'Artist', provider: 'RYM' }),
    resolveAlbum: entry => {
      attempts++;
      if (paused) return Promise.reject(Object.assign(new Error('HTTP 403'), { batchPaused: true, url: entry.url }));
      return { ok: true, found: true, title: 'Fetched ' + entry.title, artist: 'Artist', provider: 'RYM' };
    } });
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.equal(output.converted.length, 9);
  assert.equal(output.failures.length, 0);
  assert.equal(output.blocked.message, 'HTTP 403');
  assert.equal(output.ready, false);
  assert.equal(output.text, '');
  assert.equal(output.releaseTotal, 10);
  assert.equal(output.cachedTotal, 9);
  assert.equal(output.pendingTotal, 1);
  paused = false;
  await Promise.all([h.view.continueRun(), h.view.continueRun()]);
  assert.equal(attempts, 2);
  assert.equal(output.ready, true);
  assert.equal(output.count, 10);
  assert.equal(output.pendingTotal, 0);
});

test('continuing after a pause does not erase single failures, and retry only clears them when they succeed', async () => {
  const rows = [albumEntry('Fails', 'fails'), albumEntry('Pauses', 'pauses')];
  let paused = true, fails = true; const attempted = [];
  const h = fixture({ page: { entries: rows, next: null }, albumKey: releasePath,
    cachedAlbums: async list => list.map(() => null),
    resolveAlbum: entry => {
      attempted.push(entry.title);
      if (entry.title === 'Fails' && fails) return Promise.reject(new Error('曲目表缺失'));
      if (paused) return Promise.reject(Object.assign(new Error('HTTP 429'), { batchPaused: true, url: entry.url }));
      return { ok: true, found: true, title: 'Intro', artist: 'Artist', provider: 'RYM' };
    } });
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.equal(output.failures.length, 1);
  assert.equal(output.blocked.message, 'HTTP 429');
  paused = false;
  await h.view.continueRun();
  assert.equal(attempted.length, 3);
  assert.equal(attempted.filter(title => title === 'Fails').length, 1);
  assert.equal(attempted.filter(title => title === 'Pauses').length, 2);
  assert.equal(output.failures.length, 1);
  assert.equal(output.failures[0].title, 'Fails');
  assert.equal(output.ready, false);
  assert.match(output.error, /1 张首曲查询失败/);
  fails = false;
  await h.view.retryFailed();
  assert.equal(output.failures.length, 0);
  assert.equal(output.ready, true);
  assert.equal(output.text, 'Intro - Artist\nIntro - Artist');
});

// A 单张失败、B 触发整批暂停、C 尚未尝试。同步抛出来模拟读者在暂停后不再启动排队项。
function pauseScenario() {
  const attempts = [], condition = { paused: true, fails: true };
  const h = fixture({ page: { entries: [entry('A', 'album'), entry('B', 'album'), entry('C', 'album')], next: null },
    copyText: async () => { attempts.push('copy'); },
    lookupAlbum: item => {
      attempts.push(item.title);
      if (item.title === 'A' && condition.fails) throw new Error('曲目表缺失');
      if (condition.paused && item.title === 'B') throw Object.assign(new Error('HTTP 403'), { batchPaused: true, url: item.url || item.title });
      return Promise.resolve({ ok: true, found: true, title: item.title + ' Intro', artist: 'Artist', provider: 'RYM' });
    } });
  return { h, attempts, condition };
}

test('retrying the failed album first keeps the paused batch and pending count, then continuing finishes all three in order', async () => {
  const { h, attempts, condition } = pauseScenario();
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.deepEqual(attempts, ['A', 'B']);
  assert.equal(output.failures.length, 1);
  assert.equal(output.blocked.message, 'HTTP 403');
  assert.equal(output.pendingTotal, 2);
  assert.equal(output.ready, false); assert.equal(output.text, '');

  condition.fails = false;
  await h.view.retryFailed();
  assert.equal(output.failures.length, 0);
  assert.equal(output.blocked.message, 'HTTP 403');
  assert.equal(output.pendingTotal, 2);
  assert.equal(output.ready, false); assert.equal(output.text, '');
  output.accepted = true;
  await h.view.copyMigration(); await h.view.submitMigration();
  assert.equal(attempts.filter(item => item === 'copy').length, 0);
  assert.equal(h.external.length, 0);

  condition.paused = false;
  await h.view.continueRun();
  assert.deepEqual(attempts.filter(item => item !== 'copy'), ['A', 'B', 'A', 'B', 'C']);
  assert.equal(attempts.filter(item => item === 'C').length, 1);
  assert.equal(output.blocked, null);
  assert.equal(output.pendingTotal, 0);
  assert.equal(output.count, 3);
  assert.equal(output.text, 'A Intro - Artist\nB Intro - Artist\nC Intro - Artist');
  assert.equal(output.ready, true);
});

test('continuing first and then retrying the failure also completes without re-querying converted albums', async () => {
  const { h, attempts, condition } = pauseScenario();
  await h.view.generateMigration();
  const output = h.view.state.migration;
  assert.deepEqual(attempts, ['A', 'B']);

  condition.paused = false;
  await h.view.continueRun();
  assert.deepEqual(attempts, ['A', 'B', 'B', 'C']);
  assert.equal(output.failures.length, 1);
  assert.equal(output.ready, false);
  assert.match(output.error, /1 张首曲查询失败/);

  condition.fails = false;
  await h.view.retryFailed();
  assert.deepEqual(attempts, ['A', 'B', 'B', 'C', 'A']);
  assert.equal(output.failures.length, 0);
  assert.equal(output.count, 3);
  assert.equal(output.text, 'A Intro - Artist\nB Intro - Artist\nC Intro - Artist');
  assert.equal(output.ready, true);
});

test('excluding the failed album keeps the pause and still lets the remaining albums continue', async () => {
  const { h, attempts, condition } = pauseScenario();
  await h.view.generateMigration();
  const output = h.view.state.migration;
  h.view.excludeFailure(0);
  assert.equal(output.failures.length, 0);
  assert.equal(output.ready, false);
  assert.equal(output.blocked.message, 'HTTP 403');
  assert.match(output.error, /暂停|待查/);

  condition.paused = false;
  await h.view.continueRun();
  assert.deepEqual(attempts, ['A', 'B', 'B', 'C']);
  assert.equal(output.ready, true);
  assert.equal(output.count, 2);
  assert.equal(output.text, 'B Intro - Artist\nC Intro - Artist');
  assert.deepEqual(output.excluded.map(item => item.title), ['A']);
  assert.equal(output.excluded.length, 1);
});

test('a direct migration rejected by NetEase can be explicitly resubmitted with a new token', async () => {
  let count = 0;
  const h = fixture({ migrate: () => ++count === 1 ? { status: 200, json: { code: 405 } }
    : { status: 200, json: { code: 200, data: { taskId: '88' } } } });
  await h.view.generateMigration(); h.view.state.migration.accepted = true; await h.view.submitMigration();
  const previous = h.view.state.migration.requestId; assert.equal(h.view.state.migration.job.status, 'rejected');
  await h.view.submitMigration(); assert.notEqual(h.view.state.migration.requestId, previous);
  assert.equal(h.view.state.migration.job.taskId, '88'); assert.equal(count, 2);
});

