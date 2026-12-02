#!/usr/bin/env node
// 只收集可发布源码；不打包本机备份、凭据、诊断和历史安装包。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildZip } from './lib/zip.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
if (pkg.version !== manifest.version) throw new Error('package.json 与 manifest.json 版本不一致');
const directories = ['extension', 'server', 'native-host', 'scripts', 'tests', 'docs'];
const files = ['.gitignore', 'package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'PRIVACY.md'];
const skip = new Set(['node_modules', '__pycache__', 'Thumbs.db']);
const entries = files.map(name => ({ name, abs: path.join(root, name) }));
function collect(relative) {
  for (const item of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    if (item.name.startsWith('.') || skip.has(item.name) || /\.(?:log|pyc|pyo|tmp|zip|sha256)$/i.test(item.name)) continue;
    if (item.isSymbolicLink()) throw new Error(`源码不应包含符号链接：${relative}/${item.name}`);
    const name = `${relative}/${item.name}`;
    if (item.isDirectory()) collect(name);
    else if (item.isFile()) entries.push({ name, abs: path.join(root, name) });
  }
}
directories.forEach(collect);
entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
const output = path.join(root, 'dist', `ease-rym-source-v${pkg.version}.zip`);
const zip = buildZip(entries);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, zip);
const sha = crypto.createHash('sha256').update(zip).digest('hex');
fs.writeFileSync(output + '.sha256', `${sha}  ${path.basename(output)}\n`);
console.log(`${path.basename(output)}: ${entries.length} 个文件，${zip.length} 字节\nSHA256 ${sha}`);
