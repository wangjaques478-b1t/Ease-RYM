'use strict';
// scripts/deploy-site.mjs 的对外承诺：给 --host 就能列出确切的 scp 命令（--dry-run 不上传），
// 不给 --host 就立刻报错退出。真正的上传依赖服务器，测试只覆盖本机能验证的部分。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'deploy-site.mjs');

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
}

test('dry run prints the exact scp command and uploads nothing', () => {
  const result = run(['--host', 'root@192.0.2.7', '--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;
  assert.match(out, /主机\s+root@192\.0\.2\.7:22/);
  assert.match(out, /目录\s+\/var\/www\/ease-rym/);
  assert.match(out, /scp -r .*root@192\.0\.2\.7:\/var\/www\/ease-rym\//);
  assert.match(out, /--dry-run/);
  assert.doesNotMatch(out, /上传完成/, 'dry run 不应该真的上传');
});

test('custom port and key are passed through to ssh and scp', () => {
  const result = run(['--host', 'me@example.com', '--port', '2222', '--key', 'C:\\keys\\id_ed25519', '--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /me@example\.com:2222/);
  assert.match(result.stdout, /-p 2222/);
  assert.match(result.stdout, /-i C:\\keys\\id_ed25519/);
});

test('the uploaded entries are the site contents, not the site directory itself', () => {
  const result = run(['--host', 'root@192.0.2.7', '--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /文件\s+.*index\.html/);
  assert.match(result.stdout, /文件\s+.*downloads/);
  assert.doesNotMatch(result.stdout, /scp -r .*\\site root@/, '不能把 site 目录本身传上去，否则服务器上会多一层 site/');
});

test('missing --host fails loudly with the expected usage', () => {
  const result = run([]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /缺少 --host/);
});
