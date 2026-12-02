'use strict';
/**
 * Ease RYM Native Messaging host
 *
 * 扩展通过 chrome.runtime.connectNative 拉起本程序，用 stdio 通信。
 * 扩展把浏览器里的登录 Cookie 传进来，本程序用普通 HTTP 请求带上 Cookie 头
 * 直接请求 music.163.com —— 绕开浏览器对 Cookie / SameSite / DNR 的所有限制。
 *
 * 协议（Chrome Native Messaging 标准）：
 *   每条消息 = 4 字节小端长度 + UTF-8 JSON。
 *
 * 动作：
 *   account    校验账号（对应 /login/status、/login/adopt）
 *   collect    收藏专辑   id
 *   uncollect  取消收藏   id
 *   follow     关注艺人   id
 *   unfollow   取消关注   id
 *   ping       连通性测试
 */

const crypto = require('crypto');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ORIGIN = 'https://music.163.com';

// ---------------------------------------------------------------- weapi 加密
// 与 extension/lib/weapi.js、server/server.js 完全一致的参数。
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

let cachedKey = null;
function rsaPublicKey() {
  if (!cachedKey) {
    cachedKey = crypto.createPublicKey({
      key: {
        kty: 'RSA',
        n: Buffer.from(MODULUS, 'hex').toString('base64url'),
        e: Buffer.from(PUBKEY_EXP, 'hex').toString('base64url'),
      },
      format: 'jwk',
    });
  }
  return cachedKey;
}

function rsaEncrypt(text) {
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

// ---------------------------------------------------------------- 请求层
async function request(url, opts = {}) {
  const { method = 'GET', form = null, cookie = '' } = opts;
  const headers = {
    'User-Agent': UA,
    Referer: ORIGIN + '/',
    Accept: '*/*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  };
  if (cookie) headers.Cookie = cookie;

  let body;
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
  }

  try {
    const res = await fetch(url, { method, headers, body, redirect: 'manual' });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* 非 JSON */ }
    return { status: res.status, json, text };
  } catch (err) {
    return { networkError: true, message: String(err && err.message ? err.message : err) };
  }
}

function csrfOf(cookie) {
  const m = /(?:^|;\s*)__csrf=([^;]+)/.exec(cookie || '');
  return m ? m[1] : '';
}

async function weapi(pathname, payload, cookie) {
  const form = weapiForm(payload);
  const url = ORIGIN + '/weapi' + pathname + '?csrf_token=' + encodeURIComponent(payload.csrf_token || '');
  return request(url, { method: 'POST', form, cookie });
}

// ---------------------------------------------------------------- 业务
function mapProfile(p) {
  return p
    ? { userId: p.userId, nickname: p.nickname, avatar: p.avatarUrl || '', vipType: p.vipType }
    : null;
}

async function account(cookie) {
  if (!/MUSIC_U=/.test(cookie || '')) {
    return { ok: false, loggedIn: false, message: '没有 MUSIC_U' };
  }
  const csrf = csrfOf(cookie);

  let r = await weapi('/w/nuser/account/get', { csrf_token: csrf }, cookie);
  let json = r.json;
  if (!(json && json.profile && Number(json.profile.userId) > 0)) {
    const legacy = await request(ORIGIN + '/api/nuser/account/get', { cookie });
    json = legacy.json;
  }
  const profile = json && json.profile && Number(json.profile.userId) > 0
    ? mapProfile(json.profile) : null;
  return {
    ok: Boolean(profile),
    loggedIn: Boolean(profile),
    profile,
    message: profile ? '已连接' : '账号验证未通过（Cookie 可能过期）',
  };
}

async function toggleCollect(cookie, id, want) {
  const action = want ? 'sub' : 'unsub';
  const r = await weapi('/album/' + action, { id: String(id), csrf_token: csrfOf(cookie) }, cookie);
  const code = r.json && r.json.code;
  if (code === 200) return { ok: true, collected: want };
  return {
    ok: false,
    status: code === 301 ? 401 : 200,
    code,
    message: code === 301 ? '登录已过期，请重新登录' : ((r.json && r.json.message) || '收藏失败'),
  };
}

async function toggleFollow(cookie, id, want) {
  const action = want ? 'sub' : 'unsub';
  let r = await weapi('/artist/' + action, {
    id: String(id), artistId: String(id), csrf_token: csrfOf(cookie),
  }, cookie);
  let code = r.json && r.json.code;

  if (code !== 200) {
    r = await request(
      ORIGIN + '/api/artist/' + action + '?id=' + encodeURIComponent(id) +
      '&artistId=' + encodeURIComponent(id) + '&csrf_token=' + encodeURIComponent(csrfOf(cookie)),
      { method: 'POST', cookie }
    );
    code = r.json && r.json.code;
  }

  if (code === 200) return { ok: true, followed: want };
  return {
    ok: false,
    status: code === 301 ? 401 : 200,
    code,
    message: code === 301 ? '登录已过期，请重新登录' : ((r.json && r.json.message) || '关注失败'),
  };
}

// ---------------------------------------------------------------- 分发
async function handle(msg) {
  const { action, cookie, id } = msg || {};
  try {
    switch (action) {
      case 'account': return account(cookie);
      case 'collect': return toggleCollect(cookie, id, true);
      case 'uncollect': return toggleCollect(cookie, id, false);
      case 'follow': return toggleFollow(cookie, id, true);
      case 'unfollow': return toggleFollow(cookie, id, false);
      case 'ping': return { ok: true, service: 'rym-netease-native', version: '0.1.0' };
      default: return { ok: false, message: '未知 action: ' + action };
    }
  } catch (err) {
    return { ok: false, message: String(err && err.message ? err.message : err) };
  }
}

// ---------------------------------------------------------------- stdio 协议
function send(obj) {
  const data = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length, 0);
  process.stdout.write(Buffer.concat([header, data]));
}

let buffer = Buffer.alloc(0);
let pending = 0;
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4) {
    const len = buffer.readUInt32LE(0);
    if (buffer.length < 4 + len) break;
    const raw = buffer.slice(4, 4 + len).toString('utf8');
    buffer = buffer.slice(4 + len);

    let msg;
    try { msg = JSON.parse(raw); } catch (_) { send({ ok: false, message: '消息不是合法 JSON' }); continue; }
    pending += 1;
    handle(msg)
      .then(send)
      .catch((e) => send({ ok: false, message: String(e && e.message || e) }))
      .finally(() => { pending -= 1; });
  }
});
// 不主动 exit：等 in-flight 的请求发完，事件循环自然排空后进程自己退出。
// 主动 exit 会在 stdin 关闭时把还没返回的异步请求直接掐断。
