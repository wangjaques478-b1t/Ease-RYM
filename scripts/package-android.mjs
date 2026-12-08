#!/usr/bin/env node
/**
 * 打包安卓扩展：读 extension/ 源码，只把 manifest.json 换成安卓版字段，
 * 其余文件原样打进 dist/ease-rym-android-v<版本>.zip。
 *
 * 输出的 ZIP 保持根目录直接放 manifest.json，可直接在狐猴等安卓浏览器的
 * 「本地加载 ZIP」里安装；不要改成 APK 或 CRX。
 *
 *   node scripts/package-android.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildZip } from './lib/zip.mjs';
import { androidManifest, androidEntries } from './lib/android-manifest.mjs';
import { isRetiredMetadata } from './lib/retired-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'extension');
const DIST = path.join(ROOT, 'dist');
const INSTALL_SRC = path.join(ROOT, 'docs', 'android-install.txt');

const SKIP = new Set(['.DS_Store', 'Thumbs.db', '.gitkeep']);

function walk(dir, base = '') {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue;
    const abs = path.join(dir, name);
    const rel = base ? base + '/' + name : name;
    if(isRetiredMetadata(rel))continue;
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) out.push(...walk(abs, rel));
    else out.push({ name: rel, abs });
  }
  return out;
}

const desktop = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || desktop.version;
const manifest = androidManifest(desktop, version);

const files = androidEntries(walk(SRC)).filter((entry) => entry.name !== 'manifest.json');
const entries = [
  { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8') },
  ...files,
];

if (fs.existsSync(INSTALL_SRC)) {
  const text = fs.readFileSync(INSTALL_SRC, 'utf8').replaceAll('__VERSION__', version);
  entries.push({ name: 'INSTALL-ANDROID.txt', data: Buffer.from(text, 'utf8') });
}

const missing = ['manifest.json', 'background.js', 'content.js', 'popup.html', 'lib/platform.js']
  .filter((name) => !entries.some((entry) => entry.name === name));
if (missing.length) {
  console.error('缺少必要文件：' + missing.join(', '));
  process.exit(1);
}

fs.mkdirSync(DIST, { recursive: true });
const outName = `ease-rym-android-v${version}.zip`;
const outPath = path.join(DIST, outName);
const zip = buildZip(entries);
fs.writeFileSync(outPath, zip);

const sha = crypto.createHash('sha256').update(zip).digest('hex');
fs.writeFileSync(outPath + '.sha256', `${sha}  ${outName}\n`);

const kb = (n) => (n / 1024).toFixed(1) + ' KB';
console.log(`版本      ${manifest.version}（${manifest.version_name}）`);
console.log(`文件      ${entries.length} 个`);
console.log(`输出      dist/${outName}  (${kb(zip.length)})`);
console.log(`SHA256    ${sha}`);
console.log('');
console.log('权限      ' + manifest.permissions.join(', '));
console.log('站点      ' + manifest.host_permissions.join(', '));
console.log('注入      ' + manifest.content_scripts[0].js.join(' → '));
