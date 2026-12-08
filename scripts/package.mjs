#!/usr/bin/env node
/**
 * 打包桌面扩展：把 extension/ 打成 zip，manifest.json 位于压缩包根目录。
 *
 *   node scripts/package.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildZip } from './lib/zip.mjs';
import { isRetiredMetadata } from './lib/retired-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'extension');
const DIST = path.join(ROOT, 'dist');

const SKIP = new Set(['.DS_Store', 'Thumbs.db', '.gitkeep']);
// ---------------------------------------------------------------- 收集文件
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

// ---------------------------------------------------------------- 主流程
const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
const entries = walk(SRC);

const missing = ['manifest.json', 'background.js', 'content.js', 'popup.html']
  .filter((f) => !entries.some((e) => e.name === f));
if (missing.length) {
  console.error('缺少必要文件：' + missing.join(', '));
  process.exit(1);
}

fs.mkdirSync(DIST, { recursive: true });
const outName = `ease-rym-v${manifest.version}.zip`;
const outPath = path.join(DIST, outName);
const zip = buildZip(entries);
fs.writeFileSync(outPath, zip);

const sha = crypto.createHash('sha256').update(zip).digest('hex');
fs.writeFileSync(outPath + '.sha256', `${sha}  ${outName}\n`);

const kb = (n) => (n / 1024).toFixed(1) + ' KB';
console.log(`版本      ${manifest.version}`);
console.log(`文件      ${entries.length} 个`);
console.log(`输出      dist/${outName}  (${kb(zip.length)})`);
console.log(`SHA256    ${sha}`);
console.log('');
for (const e of entries) console.log('  ' + e.name);
