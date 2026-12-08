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
    model: { ...Model, parse: value => value.data }, active: () => true, render() {},
    login: () => ({ loggedIn: options.loggedIn !== false, profile: { userId: 7 } }),
    scope: async () => 'pure', storage: { get: async key => ({ [key]: data[key] }), set: async value => Object.assign(data, value) },
    fetchPage: async url => { fetched.push(url); if (options.fetch) return options.fetch(url); return doc({ entries: [entry('Second')], next: null }); },
    el: (tag, props, children) => ({ tag, props: props || {}, children: children ? (Array.isArray(children) ? children : [children]) : [],
      appendChild(node) { this.children.push(node); } }),
    bridge: async (path, args) => {
      calls.push({ path, args });
      if (path.startsWith('/metadata/album-representative?')) {
        if (options.resolveAlbum) return options.resolveAlbum(path, args);
        return { ok: true, found: false, reason: '外部曲库未找到可用首曲' };
      }
      if (path === '/playlist/migrate/submit') return migration.submit(args.body);
      if (path === '/playlist/migrate/attach') return migration.attach(args.body);
      if (path.startsWith('/playlist/migrate/status?')) return migration.status(new URL('https://fixture' + path).searchParams.get('requestId'));
      throw new Error('unexpected route ' + path);
    },
  };
  return { view: UI.create(config), calls, fetched, data, external, restore: () => UI.create(config) };
}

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
  assert.equal(h.calls.length, 1); assert.match(h.calls[0].path, /^\/metadata\/album-representative\?/);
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
  const h=fixture({page:{entries:albums,next:null},copyText:async()=>{copied++;},resolveAlbum:path=>{
    const title=new URL(path,'https://fixture').searchParams.get('title'); attempted.push(title);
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
    resolveAlbum: path => new Promise(resolve => {
      const title = new URL(path, 'https://fixture').searchParams.get('title'); active++; max = Math.max(max, active);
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

test('a direct migration rejected by NetEase can be explicitly resubmitted with a new token', async () => {
  let count = 0;
  const h = fixture({ migrate: () => ++count === 1 ? { status: 200, json: { code: 405 } }
    : { status: 200, json: { code: 200, data: { taskId: '88' } } } });
  await h.view.generateMigration(); h.view.state.migration.accepted = true; await h.view.submitMigration();
  const previous = h.view.state.migration.requestId; assert.equal(h.view.state.migration.job.status, 'rejected');
  await h.view.submitMigration(); assert.notEqual(h.view.state.migration.requestId, previous);
  assert.equal(h.view.state.migration.job.taskId, '88'); assert.equal(count, 2);
});

