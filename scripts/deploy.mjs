#!/usr/bin/env node
// 将已验证的源码覆盖到浏览器实际加载目录；保留目录名、扩展身份和浏览器数据。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isRetiredMetadata, RETIRED_METADATA_FILES } from './lib/retired-metadata.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'extension');
const readJson = filename => JSON.parse(fs.readFileSync(filename, 'utf8'));
const manifest = readJson(path.join(source, 'manifest.json'));
const local = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE, 'AppData', 'Local');
const matches = new Map();
for (const browser of ['Google/Chrome', 'Microsoft/Edge']) {
  const userData = path.join(local, browser, 'User Data');
  if (!fs.existsSync(userData)) continue;
  for (const profile of fs.readdirSync(userData).filter(name => /^(Default|Profile \d+)$/.test(name))) {
    for (const file of ['Preferences', 'Secure Preferences']) {
      const filename = path.join(userData, profile, file);
      if (!fs.existsSync(filename)) continue;
      let settings;
      try { settings = readJson(filename).extensions?.settings || {}; } catch { continue; }
      for (const item of Object.values(settings)) {
        if (item.location !== 4 || !item.path || !path.isAbsolute(item.path)) continue;
        try {
          const targetManifest = readJson(path.join(item.path, 'manifest.json'));
          if (targetManifest.name === manifest.name) matches.set(path.resolve(item.path).toLowerCase(), path.resolve(item.path));
        } catch { /* 跳过已不存在或其他扩展的目录。 */ }
      }
    }
  }
}
const targetFlag = process.argv.indexOf('--target');
const chosen = targetFlag >= 0 ? process.argv[targetFlag + 1] : null;
if (chosen && !matches.has(path.resolve(chosen).toLowerCase())) {
  throw new Error('指定目录未在浏览器中注册为 Ease RYM 已解压扩展，未覆盖任何文件。');
}
if (!chosen && matches.size !== 1) throw new Error('需要恰好一个实际安装目录；如有多个，请用 --target 指定已注册的目录。');
const target = chosen ? path.resolve(chosen) : [...matches.values()][0];
if (fs.realpathSync(source).toLowerCase() === fs.realpathSync(target).toLowerCase()) {
  console.log('浏览器直接加载源码 extension 目录，文件已经是最新版本：' + manifest.version);
  process.exit(0);
}
const previous = readJson(path.join(target, 'manifest.json'));
if (JSON.stringify(previous.permissions) !== JSON.stringify(manifest.permissions)
  || JSON.stringify(previous.host_permissions) !== JSON.stringify(manifest.host_permissions)) {
  throw new Error('扩展权限发生变化，请先核对权限并处理浏览器授权，再部署。');
}
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = path.join(root, 'backups', 'installed-v' + previous.version + '-' + timestamp);
fs.cpSync(target, backup, { recursive: true, errorOnExist: true, force: false });

function files(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = path.join(base, entry.name);
    if(isRetiredMetadata(name))return [];
    if (entry.isSymbolicLink()) throw new Error('不部署符号链接：' + name);
    return entry.isDirectory() ? files(path.join(dir, entry.name), name) : [name];
  });
}
const names = files(source);
for (const name of names) {
  const dest = path.join(target, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(source, name), dest);
}
// 只清理用户明确停用且源码已删除的旧彩蛋脚本；旧文件已包含在上述完整备份中。
const retired = ['lib/secret-note.js', 'lib/rym-reader.js', ...RETIRED_METADATA_FILES];
for (const name of retired) {
  const dest = path.resolve(target, name);
  if (!dest.startsWith(path.resolve(target) + path.sep) || names.some(n=>n.replaceAll(path.sep,'/')===name)) {
    throw new Error('停用文件路径校验失败：' + name);
  }
  if (fs.existsSync(dest)) {
    if (!fs.lstatSync(dest).isFile()) throw new Error('停用路径不是普通文件：' + name);
    fs.unlinkSync(dest);
  }
}
// 公开安装目录自带说明文件，也保持最新；除此处明确停用脚本外，不删除其他文件。
fs.copyFileSync(path.join(root, 'PRIVACY.md'), path.join(target, 'PRIVACY.txt'));
const installPath = path.join(target, 'INSTALL.txt');
if (fs.existsSync(installPath)) {
  let install = fs.readFileSync(installPath, 'utf8').replace(/Ease RYM v[\d.]+/, 'Ease RYM v' + manifest.version)
    .replace(/\d+ 项离线测试/g, '离线测试');
  if (!install.includes('热门评论')) install = install.replace(/功能\r?\n/, '功能\n- 专辑评论按钮显示评论数，点击阅读热门评论和最新评论，支持分页、刷新与重试。\n');
  fs.writeFileSync(installPath, install);
}
const digest = filename => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
for (const name of names) {
  if (digest(path.join(source, name)) !== digest(path.join(target, name))) throw new Error('覆盖校验失败：' + name);
}
if (readJson(path.join(target, 'manifest.json')).version !== manifest.version) throw new Error('部署版本不一致');
const report = { version: manifest.version, previousVersion: previous.version, target, backup,
  verifiedFiles: names.length, retiredFiles: retired, deployedAt: new Date().toISOString() };
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'last-deployment.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
console.log('文件覆盖完成；请重新加载原扩展并刷新 RYM 页面。');
