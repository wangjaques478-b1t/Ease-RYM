'use strict';
/**
 * RYM × 网易云 本地桥接服务
 * ------------------------------------------------------------------
 * 浏览器扩展不能直接调用 music.163.com（跨域 + 无法读 Set-Cookie），
 * 所以由这个本地小服务代劳：weapi 加密、保存登录 Cookie、搜索、收藏。
 *
 * 启动： node server.js          （默认 http://127.0.0.1:16300）
 * 依赖： qrcode（仅用于在弹窗里画二维码，可选，缺了也能用）
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const SessionCookie = require('../extension/lib/session-cookie.js');
const AlbumComments = require('../extension/lib/album-comments.js');
const Playlists = require('../extension/lib/playlists.js');
const ListImportService = require('../extension/lib/list-import-service.js');
const MigrationService = require('../extension/lib/migration-service.js');
const Author = require('../extension/lib/author.js');
const Search = require('../extension/lib/search.js');

const PORT = Number(process.env.PORT || 16300);
const HOST = process.env.HOST || '127.0.0.1';
const COOKIE_FILE = path.join(__dirname, '.cookies.json');
const COLLECT_FILE = path.join(__dirname, '.collected.json');
const SEARCH_FILE = path.join(__dirname, '.search-state.json');
// 仅保存搜索缓存、冷却和脱敏记录；与账号凭据文件分开。
const searchStorage = {
  get: async key => {
    try { const data = JSON.parse(fs.readFileSync(SEARCH_FILE, 'utf8')); return { [key]: data[key] }; }
    catch (err) { if (err.code === 'ENOENT') return {}; throw err; }
  },
  set: async values => {
    let data = {};
    try { data = JSON.parse(fs.readFileSync(SEARCH_FILE, 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    fs.writeFileSync(SEARCH_FILE + '.tmp', JSON.stringify({ ...data, ...values }), 'utf8');
    fs.renameSync(SEARCH_FILE + '.tmp', SEARCH_FILE);
  },
};

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ---------------------------------------------------------------- 加密
const IV = Buffer.from('0102030405060708');
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const PRESET_KEY = '0CoJUm6Qyw8W8jud';
const MODULUS =
  '00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7';
const PUBKEY_EXP = '010001';

function aesEncrypt(text, key) {
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), IV);
  return Buffer.concat([cipher.update(Buffer.from(text, 'utf8')), cipher.final()]).toString('base64');
}

let cachedPublicKey = null;
function rsaPublicKey() {
  if (!cachedPublicKey) {
    cachedPublicKey = crypto.createPublicKey({
      key: {
        kty: 'RSA',
        n: Buffer.from(MODULUS, 'hex').toString('base64url'),
        e: Buffer.from(PUBKEY_EXP, 'hex').toString('base64url'),
      },
      format: 'jwk',
    });
  }
  return cachedPublicKey;
}

function rsaEncrypt(text) {
  // 网易固定 1024 位公钥，明文左补零到 128 字节，RSA_NO_PADDING 加密后转 hex
  const raw = Buffer.from(text, 'utf8');
  const padded = Buffer.concat([Buffer.alloc(128 - raw.length, 0), raw]);
  return crypto
    .publicEncrypt({ key: rsaPublicKey(), padding: crypto.constants.RSA_NO_PADDING }, padded)
    .toString('hex');
}

function weapiForm(payload) {
  const text = JSON.stringify(payload);
  let secret = '';
  for (let i = 0; i < 16; i += 1) secret += BASE64_CHARS[Math.floor(Math.random() * 64)];
  return {
    params: aesEncrypt(aesEncrypt(text, PRESET_KEY), secret),
    encSecKey: rsaEncrypt(secret.split('').reverse().join('')),
  };
}

// ------------------------------------------------------------ Cookie 罐
let cookies = {};

function loadCookies() {
  try {
    cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8')) || {};
  } catch (_) {
    cookies = {};
  }
}

function saveCookies() {
  try {
    fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies, null, 2), 'utf8');
  } catch (err) {
    console.warn('[warn] 保存 cookie 失败:', err.message);
  }
}

function absorbCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  let changed = false;
  for (const line of list) {
    const first = String(line).split(';')[0];
    const eq = first.indexOf('=');
    if (eq < 1) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!value || /max-age=0/i.test(line)) {
      if (cookies[name] !== undefined) { delete cookies[name]; changed = true; }
      continue;
    }
    if (cookies[name] !== value) { cookies[name] = value; changed = true; }
  }
  if (changed) saveCookies();
}

function cookieHeader() {
  return Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
}

function clearCookies() {
  cookies = {};
  try { fs.unlinkSync(COOKIE_FILE); } catch (_) { /* 不存在就算了 */ }
}

function isLoggedIn() {
  return Boolean(cookies.MUSIC_U);
}

function csrf() {
  return cookies.__csrf || '';
}

// -------------------------------------------------------- 网易云请求层
async function netease(url, opts = {}) {
  const { method = 'GET', form = null, body = null } = opts;
  const headers = {
    'User-Agent': UA,
    Referer: 'https://music.163.com/',
    Accept: '*/*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  };
  const jar = cookieHeader();
  if (jar && !opts.noSession) headers.Cookie = jar;

  let payload = body;
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(form).toString();
  }

  const res = await fetch(url, { method, headers, body: payload, redirect: 'manual', signal: AbortSignal.timeout(10000) });
  absorbCookies(res);

  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* 非 JSON */ }
  return { status: res.status, json, text, retryAfter: res.headers?.get?.('retry-after') };
}

async function weapi(pathname, payload) {
  const form = weapiForm(payload);
  const url =
    'https://music.163.com/weapi' + pathname + '?csrf_token=' + encodeURIComponent(csrf());
  return netease(url, { method: 'POST', form });
}

// ---------------------------------------------------------------- 业务
async function fetchProfile() {
  if (!isLoggedIn()) return null;
  try {
    const { json } = await netease('https://music.163.com/api/nuser/account/get');
    if (Number(json?.profile?.userId) > 0) {
      const p = json.profile;
      return {
        userId: p.userId,
        nickname: p.nickname,
        avatar: p.avatarUrl,
        vipType: p.vipType,
      };
    }
  } catch (err) {
    console.warn('[warn] 获取账号信息失败:', err.message);
  }
  return null;
}

async function searchAlbums(keyword, limit) {
  const albums = await Search.query(keyword, 10, limit, { request: netease, weapi, scope: 'bridge', storage: searchStorage });
  return albums.map((a) => ({
    id: a.id,
    name: a.name,
    artist: (a.artist && a.artist.name) || (a.artists || []).map(item => item.name).filter(Boolean).join(' / '),
    artistId: (a.artist && a.artist.id) || null,
    artistNames: (a.artists || (a.artist ? [a.artist] : [])).map(item => item.name).filter(Boolean),
    cover: a.picUrl || a.blurPicUrl || '',
    year: a.publishTime ? new Date(a.publishTime).getFullYear() : null,
    trackCount: a.size || null,
    type: a.type || 'Album',
  }));
}

async function searchSongs(keyword, limit) {
  const songs = await Search.withSongCovers(await Search.query(keyword, 1, limit, { request: netease, weapi, scope: 'bridge', storage: searchStorage }), { request: netease });
  return songs.map((s) => ({
    id: s.id,
    name: s.name,
    artist: (s.artists || s.ar || []).map(item => item.name).filter(Boolean).join(' / '),
    artistNames: (s.artists || s.ar || []).map(item => item.name).filter(Boolean),
    artistAliases: (s.artists || s.ar || []).flatMap(item => Array.isArray(item.alias) ? item.alias : []),
    album: (s.album || s.al || {}).name || '',
    cover: (s.album || s.al || {}).picUrl || '',
    duration: s.duration || s.dt || 0,
  }));
}

async function artistSearch(keyword, limit) {
  const list = await Search.query(keyword, 100, limit, { request: netease, weapi, scope: 'bridge', storage: searchStorage });
  return list.map((a) => ({
    id: a.id,
    name: a.name,
    cover: a.picUrl || a.img1v1Url || '',
    alias: (a.alias || []).join(' / '),
    fans: a.fansSize || 0,
    albums: a.albumSize || 0,
    songs: a.musicSize || 0,
  }));
}

async function artistDetail(id) {
  const { json } = await netease('https://music.163.com/api/artist/' + encodeURIComponent(id));
  const a = json && json.artist;
  if (!a) return null;
  return {
    id: a.id,
    name: a.name,
    cover: a.picUrl || a.img1v1Url || '',
    followed: Boolean(a.followed),
    fans: a.fansCount || a.fansSize || 0,
    albums: a.albumSize || 0,
    songs: a.musicSize || 0,
  };
}

async function setArtistFollowed(id, want) {
  if (!isLoggedIn()) {
    const err = new Error('未登录');
    err.statusCode = 401;
    throw err;
  }
  const action = want ? 'sub' : 'unsub';

  const encrypted = await weapi(`/artist/${action}`, {
    id: String(id),
    artistId: String(id),
    csrf_token: csrf(),
  });
  if (encrypted.json && encrypted.json.code === 200) return { ok: true, followed: want };

  const legacy = await netease(
    `https://music.163.com/api/artist/${action}?id=${encodeURIComponent(id)}` +
    `&artistId=${encodeURIComponent(id)}&csrf_token=${encodeURIComponent(csrf())}`,
    { method: 'POST' }
  );
  if (legacy.json && legacy.json.code === 200) return { ok: true, followed: want };

  const last = legacy.json || encrypted.json || {};
  const hints = { 301: '登录态失效，重新扫码登录试试', '-460': '请求被网易云风控拦截，稍后再试', 400: '参数不被接受，网易云接口可能改了' };
  return {
    ok: false,
    code: last.code || null,
    message: last.message || hints[last.code] || '关注失败',
  };
}

async function albumDetail(id) {
  // 老的 /api/album/{id} 现在经常直接返回 -462（要求登录），优先走 v1
  let json = null;
  const v1 = await netease('https://music.163.com/api/v1/album/' + encodeURIComponent(id));
  if (v1.json && (v1.json.songs || v1.json.album)) json = v1.json;
  if (!json) {
    const legacy = await netease('https://music.163.com/api/album/' + encodeURIComponent(id));
    if (legacy.json && legacy.json.album) json = legacy.json;
  }
  if (!json) return null;

  const a = json.album || {};
  const songs = json.songs || a.songs || [];
  return {
    id: a.id || Number(id),
    name: a.name || '',
    artist: (a.artist && a.artist.name) || ((a.artists || [])[0] || {}).name || '',
    cover: a.picUrl || '',
    company: a.company || '',
    publishTime: a.publishTime || 0,
    songs: songs.map((s) => ({
      id: s.id,
      name: s.name,
      artist: ((s.ar || s.artists || [])[0] || {}).name || '',
      duration: s.dt || s.duration || 0,
      unavailable: Boolean(s.noCopyrightRcmd) || s.fee === 4,
    })),
  };
}

// 记录收藏状态（网易云没有稳定可用的「是否已收藏」查询接口，本地记一份）
let collected = new Set();
function loadCollected() {
  try {
    const data = JSON.parse(fs.readFileSync(COLLECT_FILE, 'utf8'));
    collected = new Set(Array.isArray(data && data.ids) ? data.ids.map(String) : []);
  } catch (_) {
    collected = new Set();
  }
}
function saveCollected() {
  try {
    fs.writeFileSync(COLLECT_FILE, JSON.stringify({ ids: [...collected] }), 'utf8');
  } catch (_) { /* 忽略 */ }
}

async function setAlbumCollected(id, want) {
  if (!isLoggedIn()) {
    const err = new Error('未登录');
    err.statusCode = 401;
    throw err;
  }
  const action = want ? 'sub' : 'unsub';

  // 首选 weapi（和网易云网页端一致），失败再退回老的 /api/ 接口
  const attempts = [];
  const encrypted = await weapi(`/album/${action}`, {
    id: String(id),
    csrf_token: csrf(),
  });
  attempts.push({ url: `weapi /album/${action}`, res: encrypted });

  if (!encrypted.json || encrypted.json.code !== 200) {
    const legacy = await netease(
      `https://music.163.com/api/album/${action}?id=${encodeURIComponent(id)}&csrf_token=${encodeURIComponent(csrf())}`,
      { method: 'POST' }
    );
    attempts.push({ url: `api /album/${action}`, res: legacy });
  }

  const hit = attempts.find((a) => a.res.json && a.res.json.code === 200);
  if (hit) {
    if (want) collected.add(String(id)); else collected.delete(String(id));
    saveCollected();
    return { ok: true, collected: want, via: hit.url };
  }

  const last = attempts[attempts.length - 1];
  const code = (last.res.json && last.res.json.code) || null;
  const hints = {
    301: '登录态失效，重新扫码登录试试',
    '-460': '请求被网易云风控拦截，稍后再试',
    400: '参数不被接受，网易云接口可能改了',
  };
  return {
    ok: false,
    status: last.res.status,
    code,
    message: (last.res.json && last.res.json.message) || hints[code] || '收藏失败',
    attempts: attempts.map((a) => ({ url: a.url, code: a.res.json && a.res.json.code })),
  };
}

// ---------------------------------------------------------------- HTTP
// 当前请求的 Origin，由 route() 填。用于判断是不是扩展发来的。
let requestOrigin = '';

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
    'Cache-Control': 'no-store',
  };
  // 只回 CORS 头给扩展。网页发起的请求读不到响应（服务本来就不需要被网页访问）。
  if (/^chrome-extension:\/\//i.test(requestOrigin)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin;
    headers.Vary = 'Origin';
  }
  res.writeHead(status, headers);
  res.end(body);
}

// 有副作用的接口只收 POST + JSON：这两种条件会触发 CORS 预检，
// 而预检只有扩展能通过，网页拿不到 CORS 头就会被浏览器挡住。
function requireJsonPost(req, res) {
  const type = String(req.headers['content-type'] || '').toLowerCase();
  if (req.method !== 'POST' || !type.includes('application/json')) {
    json(res, 415, { ok: false, message: '这个接口需要 POST + application/json' });
    return false;
  }
  return true;
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (_) { resolve({}); }
    });
  });
}

async function route(req, res) {
  requestOrigin = String(req.headers.origin || '');
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const p = url.pathname;

  if (req.method === 'OPTIONS') return json(res, 204, {});

  if (p === '/search/diagnostic') {
    return json(res, 200, await Search.diagnostic({ scope: 'bridge', storage: searchStorage }));
  }

  if (p === '/' || p === '/health') {
    const profile = isLoggedIn() ? await fetchProfile() : null;
    return json(res, 200, {
      ok: true,
      service: 'rym-netease-bridge',
      version: '0.1.0',
      loggedIn: Boolean(profile),
      profile,
      qrcodeAvailable: hasQrcodeModule(),
    });
  }

  if (p === '/login/status') {
    const profile = isLoggedIn() ? await fetchProfile() : null;
    return json(res, 200, { loggedIn: Boolean(profile), profile });
  }

  if (p === '/login/adopt') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, message: '请通过扩展连接网页登录。' });
    const origin = req.headers.origin;
    if (origin && !/^chrome-extension:\/\/[a-z]+$/.test(origin)) {
      return json(res, 403, { ok: false, message: '不接受此网页发起的登录导入。' });
    }
    const body = await readBody(req);
    const allowed = ['MUSIC_U', '__csrf', 'MUSIC_A', 'MUSIC_A_T', 'MUSIC_R_T', 'MUSIC_SNS', 'NMTID', '__remember_me'];
    const next = {};
    for (const name of allowed) {
      const value = body.cookies && body.cookies[name];
      if (typeof value === 'string' && value && !/[\r\n;]/.test(value)) next[name] = value;
    }
    if (!next.MUSIC_U) return json(res, 400, { ok: false, message: '尚未检测到网页登录凭据。' });
    const previous = cookies;
    cookies = next;
    const profile = await fetchProfile();
    if (!profile) {
      cookies = previous;
      return json(res, 200, { ok: false, loggedIn: false, message: '账号验证暂未通过，请稍后重新检测。' });
    }
    saveCookies();
    return json(res, 200, { ok: true, loggedIn: true, profile });
  }

  if (p === '/login/qrcode') {
    const r = await weapi('/login/qrcode/unikey', { type: SessionCookie.QR_TYPE, csrf_token: '' });
    const code = SessionCookie.status(r.json);
    const key = r.json?.unikey || r.json?.data?.unikey;
    if (code !== 200 || !key) {
      return json(res, 200, { ok: false, code, message: SessionCookie.message(code) });
    }
    const qrurl = 'https://music.163.com/login?codekey=' + key;
    let qrimg = null;
    let warning = null;
    try {
      // eslint-disable-next-line global-require
      const QR = require('qrcode');
      qrimg = await QR.toDataURL(qrurl, { margin: 1, width: 240, errorCorrectionLevel: 'M' });
    } catch (_) {
      warning = '未安装 qrcode 模块，无法生成本地二维码图片（npm install 后可显示图片）';
    }
    return json(res, 200, { ok: true, key, qrurl, qrimg, warning });
  }

  if (p === '/login/qrcode/check') {
    const key = url.searchParams.get('key');
    if (!key) return json(res, 400, { ok: false, message: '缺少 key' });
    const r = await weapi('/login/qrcode/client/login', { key, type: SessionCookie.QR_TYPE });
    const code = SessionCookie.status(r.json);
    if (code === 803) {
      const bodyCookies = SessionCookie.fromResponse(r.json);
      if (Object.keys(bodyCookies).length) {
        cookies = Object.assign({}, cookies, bodyCookies);
        saveCookies();
      }
      const profile = await fetchProfile();
      return json(res, 200, { ok: Boolean(profile), code, loggedIn: Boolean(profile), profile,
        loginPending: !profile,
        message: profile ? '登录成功' : '手机已确认，但账号验证暂未通过，正在重试…' });
    }
    const known = [800, 801, 802].includes(code);
    return json(res, 200, { ok: known, code, terminal: !known, message: SessionCookie.message(code) });
  }

  if (p === '/logout') {
    if (!requireJsonPost(req, res)) return;
    clearCookies();
    return json(res, 200, { ok: true });
  }

  if (p === '/search/album') {
    const q = (url.searchParams.get('q') || '').trim();
    const limit = Math.min(Number(url.searchParams.get('limit') || 6), 30);
    if (!q) return json(res, 400, { ok: false, message: '缺少搜索词' });
    const albums = await searchAlbums(q, limit);
    return json(res, 200, { ok: true, albums: albums.map((album) => Object.assign({}, album, {
      collected: collected.has(String(album.id)),
    })) });
  }

  if (p === '/search/song') {
    const q = (url.searchParams.get('q') || '').trim();
    const limit = Math.min(Number(url.searchParams.get('limit') || 10), 30);
    if (!q) return json(res, 400, { ok: false, message: '缺少搜索词' });
    const songs = await searchSongs(q, limit);
    return json(res, 200, { ok: true, songs });
  }

  if (p === '/search/artist') {
    const q = (url.searchParams.get('q') || '').trim();
    const limit = Math.min(Number(url.searchParams.get('limit') || 6), 30);
    if (!q) return json(res, 400, { ok: false, message: '缺少搜索词' });
    const artists = await artistSearch(q, limit);
    return json(res, 200, { ok: true, artists });
  }

  if (p === '/artist/detail') {
    const id = url.searchParams.get('id');
    if (!id) return json(res, 400, { ok: false, message: '缺少 id' });
    const artist = await artistDetail(id);
    if (!artist) return json(res, 404, { ok: false, message: '艺人不存在' });
    return json(res, 200, { ok: true, artist });
  }

  if (p === '/artist/follow' || p === '/artist/unfollow') {
    if (!requireJsonPost(req, res)) return;
    const body = await readBody(req);
    const id = body.id || url.searchParams.get('id');
    if (!id) return json(res, 400, { ok: false, message: '缺少 id' });
    try {
      return json(res, 200, await setArtistFollowed(id, p === '/artist/follow'));
    } catch (err) {
      return json(res, err.statusCode || 500, { ok: false, message: err.message });
    }
  }

  if (p === '/author/status' || p === '/author/follow') {
    if (p.endsWith('/follow') && !requireJsonPost(req, res)) return;
    try {
      const service = Author.create({ account: fetchProfile, scope: 'bridge',
        call: (pathname, payload) => weapi(pathname, { ...payload, csrf_token: csrf() }) });
      return json(res, 200, p.endsWith('/follow') ? await service.follow(await readBody(req)) : await service.status());
    } catch (err) { return json(res, 200, { ok: false, message: err.message || '读取作者关注状态失败' }); }
  }

  if (['/playlist/migrate/submit', '/playlist/migrate/status', '/playlist/migrate/attach'].includes(p)) {
    if (!p.endsWith('/status') && !requireJsonPost(req, res)) return;
    try {
      const filename = path.join(__dirname, '.migration-tasks.json');
      const saved = () => fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : {};
      const service = MigrationService.create({ account: fetchProfile, scope: 'bridge',
        call: (pathname, payload) => weapi(pathname, { ...payload, csrf_token: csrf() }),
        store: { get: async key => saved()[key], set: async (key, value) => {
          const data = saved(); data[key] = value;
          fs.writeFileSync(filename + '.tmp', JSON.stringify(data, null, 2));
          fs.renameSync(filename + '.tmp', filename);
        } },
      });
      const result = p.endsWith('/status') ? await service.status(url.searchParams.get('requestId'))
        : p.endsWith('/submit') ? await service.submit(await readBody(req)) : await service.attach(await readBody(req));
      return json(res, 200, result);
    } catch (err) { return json(res, 200, { ok: false, message: err.message || '批量迁移失败' }); }
  }

  if (['/playlist/import/status', '/playlist/import/prepare', '/playlist/import/step', '/playlist/import/attach'].includes(p)) {
    if (!p.endsWith('/status') && !requireJsonPost(req, res)) return;
    try {
      const filename = path.join(__dirname, '.list-imports.json');
      const saved = () => { if (!fs.existsSync(filename)) return {}; return JSON.parse(fs.readFileSync(filename, 'utf8')); };
      const service = ListImportService.create({ account: fetchProfile, scope: 'bridge',
        call: (pathname, payload) => weapi(pathname, { ...payload, csrf_token: csrf() }),
        store: { get: async key => saved()[key], set: async (key, value) => {
          const data = saved(); data[key] = value;
          fs.writeFileSync(filename + '.tmp', JSON.stringify(data, null, 2));
          fs.renameSync(filename + '.tmp', filename);
        } },
      });
      let result;
      if (p.endsWith('/status')) result = await service.status(url.searchParams.get('jobId'));
      else {
        const body = await readBody(req);
        result = p.endsWith('/prepare') ? await service.prepare(body) : p.endsWith('/attach') ? await service.attach(body) : await service.step(body.jobId);
      }
      return json(res, 200, result);
    } catch (err) { return json(res, 200, { ok: false, message: err.message || '导入失败' }); }
  }

  if (p === '/playlists' || p === '/playlist/add' || p === '/playlist/create') {
    if (p !== '/playlists' && !requireJsonPost(req, res)) return;
    try {
      const service = Playlists.create({ account: fetchProfile, album: albumDetail,
        call: (pathname, payload) => weapi(pathname, { ...payload, csrf_token: csrf() }) });
      const out = p === '/playlists' ? await service.list(url.searchParams)
        : p === '/playlist/create' ? await service.createPlaylist(await readBody(req)) : await service.add(await readBody(req));
      return json(res, 200, out);
    } catch (err) {
      return json(res, 200, { ok: false, message: err.message || '歌单操作失败' });
    }
  }

  if (p === '/album/stats') {
    const id = url.searchParams.get('id');
    if (!/^[1-9]\d*$/.test(id || '')) return json(res, 400, { ok: false, message: '专辑 ID 无效' });
    try {
      const result = await netease('https://music.163.com/api/album/detail/dynamic?id=' + id);
      if (result.status === 200 && result.json?.code === 200
        && Number.isSafeInteger(result.json.subCount) && result.json.subCount >= 0) {
        return json(res, 200, { ok: true, count: result.json.subCount });
      }
    } catch (_) { /* 收藏总数失败可独立重试。 */ }
    return json(res, 200, { ok: false, message: '暂时无法读取网易云收藏数' });
  }

  if (p === '/album/comments' || p === '/album/comments/count') {
    try {
      const out = p.endsWith('/count')
        ? await AlbumComments.count(url.searchParams, netease)
        : await AlbumComments.page(url.searchParams, (pathname, payload) => weapi(pathname, { ...payload, csrf_token: csrf() }));
      return json(res, 200, out);
    } catch (err) {
      return json(res, 200, { ok: false, message: err.message || '评论加载失败，请重试' });
    }
  }

  if (p === '/album/detail') {
    const id = url.searchParams.get('id');
    if (!id) return json(res, 400, { ok: false, message: '缺少 id' });
    const album = await albumDetail(id);
    if (!album) return json(res, 404, { ok: false, message: '专辑不存在' });
    return json(res, 200, { ok: true, album, collected: collected.has(String(id)) });
  }

  if (p === '/album/collect' || p === '/album/uncollect') {
    if (!requireJsonPost(req, res)) return;
    const body = await readBody(req);
    const id = body.id || url.searchParams.get('id');
    if (!id) return json(res, 400, { ok: false, message: '缺少 id' });
    try {
      const out = await setAlbumCollected(id, p === '/album/collect');
      return json(res, 200, out);
    } catch (err) {
      return json(res, err.statusCode || 500, { ok: false, message: err.message });
    }
  }

  return json(res, 404, { ok: false, message: '未知接口 ' + p });
}

function hasQrcodeModule() {
  try {
    require.resolve('qrcode');
    return true;
  } catch (_) {
    return false;
  }
}

loadCookies();
loadCollected();

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    console.error('[error]', err);
    json(res, err.rateLimited ? 200 : 500, { ok: false, message: err.message || String(err),
      ...(err.rateLimited ? { rateLimited: true, retryAt: err.retryAt, code: err.code } : {}) });
  });
});

server.listen(PORT, HOST, () => {
  console.log('RYM × 网易云 桥接服务已启动: http://' + HOST + ':' + PORT);
  console.log('登录状态: ' + (isLoggedIn() ? '已保存 Cookie（可能已过期，以 /login/status 为准）' : '未登录'));
  if (!hasQrcodeModule()) console.log('提示: 未安装 qrcode 模块，扫码页将无法显示二维码图片。执行 npm install 即可。');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用，先关掉占用它的进程，或用 PORT=16301 node server.js 换端口。');
  } else {
    console.error(err);
  }
  process.exit(1);
});
