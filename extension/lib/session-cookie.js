'use strict';
// 同时支持二维码响应正文的 Cookie 字符串/数组/对象，忽略 Set-Cookie 属性。
// 只在后台使用；返回值包含凭据，不能发给弹窗、日志或诊断报告。
(() => {
  const attributes = new Set(['path', 'domain', 'expires', 'max-age', 'secure', 'httponly',
    'samesite', 'priority', 'partitioned', 'version']);
  function parse(value) {
    const pairs = new Map();
    function add(name, raw) {
      name = name.trim();
      if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) || attributes.has(name.toLowerCase())) return;
      if (typeof raw !== 'string' || /[\r\n\x00]/.test(raw)) return;
      let content = raw.trim();
      if (content.startsWith('"') && content.endsWith('"')) content = content.slice(1, -1);
      if (content) pairs.set(name, content);
    }
    function visit(item) {
      if (Array.isArray(item)) { item.forEach(visit); return; }
      if (item && typeof item === 'object') {
        for (const [name, content] of Object.entries(item)) add(name, content);
        return;
      }
      if (typeof item !== 'string') return;
      for (const part of item.split(/;|,\s*(?=[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/)) {
        const index = part.indexOf('=');
        if (index > 0) add(part.slice(0, index), part.slice(index + 1));
      }
    }
    visit(value);
    return Object.fromEntries(pairs);
  }
  function fromResponse(body) {
    return Object.assign({}, parse(body?.cookie), parse(body?.data?.cookie));
  }
  function status(body) { return Number(body?.code ?? body?.data?.code) || 0; }
  function message(code) {
    const messages = {
      800: '二维码已过期，请刷新', 801: '等待扫码…', 802: '已扫码，请在手机上确认',
      '-460': '网易云拒绝了当前网络的登录请求，请稍后重试',
      '-462': '网易云要求完成额外验证，插件内扫码暂不能完成',
      8810: '网易云提示当前网络存在登录风险，请稍后重试',
      8821: '网易云拒绝了当前扫码登录方式',
    };
    return messages[code] || '扫码接口返回未识别的状态（' + code + '）';
  }
  const api = { parse, fromResponse, status, message, QR_TYPE: 1,
    QR_ORIGIN: 'https://music.163.com' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.NESessionCookie = api;
})();
