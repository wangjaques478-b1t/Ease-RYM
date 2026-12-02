/**
 * 网易云 weapi 加密（纯扩展实现，不依赖服务端）
 *
 * 两次 AES-128-CBC + 一次「裸 RSA」（无填充）：
 *   params    = AES(AES(json, 固定key), 随机16位)
 *   encSecKey = RSA(反转后的随机key)
 *
 * WebCrypto 不支持 RSA_NO_PADDING，所以 RSA 部分用 BigInt 自己算模幂。
 * 明文只有 16 字节，1024 位模幂在 BigInt 里是毫秒级。
 */
(function () {
  'use strict';

  const IV = '0102030405060708';
  const PRESET_KEY = '0CoJUm6Qyw8W8jud';
  const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const MODULUS =
    '00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7';
  const EXPONENT = '010001';

  const N = BigInt('0x' + MODULUS);
  const E = BigInt('0x' + EXPONENT);

  const encoder = new TextEncoder();

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function aesEncrypt(text, key) {
    const cryptoKey = await crypto.subtle.importKey(
      'raw', encoder.encode(key), { name: 'AES-CBC' }, false, ['encrypt']
    );
    const out = await crypto.subtle.encrypt(
      { name: 'AES-CBC', iv: encoder.encode(IV) }, cryptoKey, encoder.encode(text)
    );
    return bytesToBase64(new Uint8Array(out));
  }

  // 文本按大端序转成整数，做 m^e mod n，输出定长 256 位 hex
  function rsaEncrypt(text) {
    const bytes = encoder.encode(text);
    let message = 0n;
    for (let i = 0; i < bytes.length; i += 1) {
      message = (message << 8n) | BigInt(bytes[i]);
    }
    let result = 1n;
    let base = message % N;
    let exp = E;
    while (exp > 0n) {
      if (exp & 1n) result = (result * base) % N;
      base = (base * base) % N;
      exp >>= 1n;
    }
    return result.toString(16).padStart(256, '0');
  }

  function randomKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    let key = '';
    for (let i = 0; i < 16; i += 1) key += BASE64_CHARS[bytes[i] % 64];
    return key;
  }

  async function weapiForm(payload) {
    const text = JSON.stringify(payload);
    const secret = randomKey();
    const params = await aesEncrypt(await aesEncrypt(text, PRESET_KEY), secret);
    const encSecKey = rsaEncrypt(secret.split('').reverse().join(''));
    return { params, encSecKey };
  }

  self.NEWeapi = { weapiForm, aesEncrypt, rsaEncrypt, randomKey };
})();
