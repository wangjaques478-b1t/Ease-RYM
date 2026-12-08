#!/usr/bin/env node
/**
 * 把 site/ 上传到已经装好 nginx 的服务器（香港 / 日本轻量机之类）。
 *
 *   node scripts/deploy-site.mjs --host root@1.2.3.4 --path /var/www/ease-rym
 *   node scripts/deploy-site.mjs --host root@1.2.3.4 --port 2222 --key C:\Users\me\.ssh\id_ed25519
 *   node scripts/deploy-site.mjs --host root@1.2.3.4 --dry-run     # 只打印要执行的命令
 *
 * 也可以把参数放进环境变量，之后直接 `npm run site:deploy`：
 *   SITE_HOST=root@1.2.3.4
 *   SITE_PATH=/var/www/ease-rym
 *   SITE_PORT=22
 *   SITE_KEY=C:\Users\me\.ssh\id_ed25519
 *
 * 只依赖系统自带的 OpenSSH（Windows 10/11 自带 ssh 与 scp），不需要 rsync。
 * 上传的是 site/ 目录的“内容”，不是目录本身；服务器上那个目录要先建好并归你的账号所有。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { out[key] = next; i += 1; } else { out[key] = true; }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const host = typeof args.host === 'string' ? args.host : process.env.SITE_HOST || '';
const remotePath = (typeof args.path === 'string' ? args.path : process.env.SITE_PATH || '/var/www/ease-rym').replace(/\/+$/, '');
const port = String(typeof args.port === 'string' ? args.port : process.env.SITE_PORT || '22');
const key = typeof args.key === 'string' ? args.key : process.env.SITE_KEY || '';
const dryRun = Boolean(args['dry-run']);
const skipProbe = Boolean(args['no-probe']);

if (args.help) {
  console.log('用法：node scripts/deploy-site.mjs --host user@server [--path /var/www/ease-rym] [--port 22] [--key 私钥路径] [--dry-run]');
  process.exit(0);
}
if (!host) {
  console.error('缺少 --host（形如 root@1.2.3.4）。可以先跑 npm run site 生成 site/，再带上服务器地址重试。');
  process.exit(1);
}
if (!fs.existsSync(path.join(SITE, 'index.html'))) {
  console.error('site/index.html 不存在，先跑 npm run site 生成页面。');
  process.exit(1);
}

const sshOptions = ['-o', 'StrictHostKeyChecking=accept-new', '-p', port];
if (key) sshOptions.push('-i', key);
// 逐个列出一级条目再传给 scp：`scp -r site/.` 在 Windows 上会被拼成 `site`，
// 结果把目录本身塞进服务器（变成 /var/www/ease-rym/ease-rym/index.html），所以不用通配符。
const entries = fs.readdirSync(SITE).map((name) => path.join(SITE, name));
const scpArgs = ['-r', ...sshOptions, ...entries, `${host}:${remotePath}/`];

console.log(`主机      ${host}:${port}`);
console.log(`目录      ${remotePath}`);
console.log(`文件      ${entries.map((p) => path.basename(p)).join(' ')}`);
console.log(`命令      scp ${scpArgs.join(' ')}`);

if (dryRun) {
  console.log('');
  console.log('（--dry-run：没有真的上传）');
  process.exit(0);
}

// 先确认目录存在且可写，给出人能看懂的报错，而不是一句 scp 的 "Permission denied"。
// 用密码登录时这一步会多要一次密码，加 --no-probe 可以跳过（直接上传）。
if (!skipProbe) {
  const probe = spawnSync('ssh', [...sshOptions, host, `test -d '${remotePath}' && test -w '${remotePath}' && echo ok`], { encoding: 'utf8' });
  if (probe.error) {
    console.error(`调用 ssh 失败：${probe.error.message}`);
    process.exit(1);
  }
  if (probe.status !== 0 || !String(probe.stdout).includes('ok')) {
    console.error(`服务器上 ${remotePath} 不存在，或者当前账号没有写权限。先在服务器执行：`);
    console.error(`  sudo mkdir -p ${remotePath} && sudo chown -R $USER:$USER ${remotePath}`);
    process.exit(1);
  }
}

const upload = spawnSync('scp', scpArgs, { stdio: 'inherit' });
if (upload.status !== 0) {
  console.error('上传失败，检查主机地址、端口、私钥与安全组。');
  process.exit(upload.status || 1);
}

const verify = spawnSync('ssh', [...sshOptions, host, `ls -1 '${remotePath}' | head -n 20`], { encoding: 'utf8' });
if (verify.status === 0) {
  console.log('');
  console.log('服务器上的文件：');
  process.stdout.write(String(verify.stdout));
}
console.log('');
console.log('上传完成。浏览器打开 http://<服务器 IP>/ 应该能直接看到下载页；');
console.log('手机上也可以开这个地址，三个 ZIP 都能下载。');
