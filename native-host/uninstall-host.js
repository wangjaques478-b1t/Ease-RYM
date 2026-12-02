'use strict';
/** 卸载 Native Messaging host：删注册表项 + manifest。 */
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const HOST = 'com.rym.netease';
const manifestPath = path.join(__dirname, HOST + '.json');

const targets = [
  'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\' + HOST,
  'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\' + HOST,
];
for (const key of targets) {
  try { execSync('reg delete "' + key + '" /f', { stdio: 'ignore' }); } catch (_) { /* 不存在就算了 */ }
}
try { fs.unlinkSync(manifestPath); } catch (_) { /* 不存在就算了 */ }

console.log('已卸载。');
