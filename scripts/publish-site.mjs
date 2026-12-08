#!/usr/bin/env node
/**
 * 生成本地发布页：把 dist/ 里当前版本的安装包复制进 site/downloads/，
 * 用 CHANGELOG.md 生成 site/releases.json，再把最新版本写进 site/index.html。
 *
 *   node scripts/publish-site.mjs
 *
 * 产物是纯静态文件（HTML + JSON + ZIP），可以原样上传到任何静态托管：
 * 对象存储、VPS、Cloudflare Pages 都行，不需要后端。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const DOWNLOADS = path.join(SITE, 'downloads');
const DIST = path.join(ROOT, 'dist');
const KEEP_VERSIONS = 4;   // 保留最近几个版本的安装包，更旧的删掉以控制体积
const MAX_NOTES = 3;       // 每个版本在页面上最多显示几条
const NOTE_LIMIT = 170;    // 单条说明的截断长度

const KINDS = [
  { id: 'desktop', label: '桌面版', file: (v) => `ease-rym-v${v}.zip` },
  { id: 'android', label: '安卓版', file: (v) => `ease-rym-android-v${v}.zip` },
  { id: 'source', label: '源码', file: (v) => `ease-rym-source-v${v}.zip` },
];

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function kb(n) {
  return n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

function shorten(text) {
  const clean = text.replace(/`/g, '').replace(/\*\*/g, '').trim();
  if (clean.length <= NOTE_LIMIT) return clean;
  const cut = clean.slice(0, NOTE_LIMIT);
  const stop = cut.search(/[。；;]/);
  return (stop > 60 ? cut.slice(0, stop + 1) : cut.replace(/[，,、]$/, '') + '…');
}

// ---------------------------------------------------------------- 解析 CHANGELOG
function readChangelog() {
  const text = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const lines = text.split(/\r?\n/);
  const releases = [];
  let current = null;
  for (const line of lines) {
    const head = /^##\s+(\d+\.\d+\.\d+)\s*(?:[—-]\s*(\d{4}-\d{2}-\d{2}))?/.exec(line);
    if (head) {
      current = { version: head[1], date: head[2] || '', notes: [] };
      releases.push(current);
      continue;
    }
    if (!current) continue;
    const bullet = /^-\s+(.*)$/.exec(line);
    if (bullet && current.notes.length < MAX_NOTES) current.notes.push(shorten(bullet[1]));
  }
  return releases;
}

// ---------------------------------------------------------------- 收集安装包
function collectFiles(version) {
  const available = [];
  for (const kind of KINDS) {
    const name = kind.file(version);
    const abs = path.join(DIST, name);
    if (!fs.existsSync(abs)) continue;
    const buf = fs.readFileSync(abs);
    const sha = sha256(buf);
    const sidecar = abs + '.sha256';
    if (fs.existsSync(sidecar)) {
      const expected = fs.readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0];
      if (expected && expected !== sha) {
        console.warn(`警告：${name} 的 .sha256 与文件实际哈希不一致，已按实际文件重算`);
      }
    }
    available.push({ kind, name, abs, bytes: buf.length, sha });
  }
  return available;
}

function copyDownloads(files, version) {
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  for (const file of files) {
    fs.copyFileSync(file.abs, path.join(DOWNLOADS, file.name));
    fs.copyFileSync(file.abs + '.sha256', path.join(DOWNLOADS, file.name + '.sha256'));
    // 稳定别名：/downloads/ease-rym-latest.zip 永远指向当前版本，方便对外宣传。
    const alias = file.name.replace(`-v${version}`, '-latest');
    fs.copyFileSync(file.abs, path.join(DOWNLOADS, alias));
  }
  // 清掉过旧版本的安装包
  const keep = new Set();
  const recent = readChangelog().slice(0, KEEP_VERSIONS).map((rel) => rel.version);
  for (const v of recent) for (const kind of KINDS) keep.add(kind.file(v));
  for (const name of fs.readdirSync(DOWNLOADS)) {
    if (!fs.existsSync(path.join(DOWNLOADS, name))) continue;
    if (name.endsWith('.sha256')) {
      if (!keep.has(name.slice(0, -'.sha256'.length))) fs.rmSync(path.join(DOWNLOADS, name));
      continue;
    }
    if (/-latest\.zip$/.test(name)) continue;
    if (!keep.has(name)) fs.rmSync(path.join(DOWNLOADS, name));
  }
}

// ---------------------------------------------------------------- 写 releases.json
function writeReleases(changelog, files, version) {
  const filesByKind = new Map(files.map((file) => [file.kind.id, file]));
  const releases = changelog.map((rel) => {
    const entry = { version: rel.version, date: rel.date, notes: rel.notes };
    if (rel.version === version) {
      entry.files = files.map((file) => ({
        kind: file.kind.id,
        name: file.name,
        bytes: file.bytes,
        sha256: file.sha,
        url: `downloads/${file.name}`,
      }));
    }
    return entry;
  });
  const data = {
    generatedAt: new Date().toISOString(),
    latest: version,
    latestFiles: files.map((file) => ({
      kind: file.kind.id,
      label: file.kind.label,
      name: file.name,
      bytes: file.bytes,
      size: kb(file.bytes),
      sha256: file.sha,
      url: `downloads/${file.name}`,
      latestUrl: `downloads/${file.name.replace(`-v${version}`, '-latest')}`,
    })),
    releases,
  };
  fs.writeFileSync(path.join(SITE, 'releases.json'), JSON.stringify(data, null, 2) + '\n');
  return { data, filesByKind };
}

// ---------------------------------------------------------------- 写 index.html 最新版本块
function renderLatest(data, version, date, notes) {
  const files = data.latestFiles;
  const notesHtml = notes.length
    ? '<ul class="highlights">' + notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('') + '</ul>'
    : '';
  const rows = files.map((file) => {
    const icon = file.kind === 'android' ? 'A' : file.kind === 'source' ? 'S' : 'D';
    const hint = file.kind === 'desktop'
      ? '解压后「加载已解压的扩展程序」'
      : file.kind === 'android'
        ? '浏览器里本地安装 ZIP，别改成 APK'
        : '完整源码，含测试与打包脚本';
    return [
      `<div class="dl" data-kind="${file.kind}">`,
      `<div class="dl-icon">${icon}</div>`,
      '<div class="dl-main">',
      `<div class="dl-name">${escapeHtml(file.label)} · ${escapeHtml(file.name)}</div>`,
      `<div class="dl-meta">${file.size} · ${escapeHtml(hint)} · <span class="sum">sha256 ${file.sha256.slice(0, 16)}…</span></div>`,
      '</div>',
      '<div class="dl-actions">',
      `<a class="btn ${file.kind === 'desktop' ? 'btn-primary' : 'btn-ghost'}" href="${file.latestUrl}">下载</a>`,
      `<button class="btn btn-ghost btn-small" type="button" data-copy="${file.sha256}">复制校验值</button>`,
      '</div>',
      '</div>',
    ].join('');
  }).join('');

  return [
    '<!--LATEST_START-->',
    '<section id="latest">',
    '<div class="release">',
    '<div class="release-head">',
    `<span class="version">v${escapeHtml(version)}</span>`,
    date ? `<span class="date">${escapeHtml(date)}</span>` : '',
    '<span class="latest-pill">最新</span>',
    '</div>',
    notesHtml,
    `<div class="downloads">${rows}</div>`,
    '</div>',
    '</section>',
    '<!--LATEST_END-->',
  ].join('\n');
}

function writeIndex(data, changelog, version) {
  const file = path.join(SITE, 'index.html');
  let html = fs.readFileSync(file, 'utf8');
  const latest = changelog.find((rel) => rel.version === version) || { date: '', notes: [] };
  const block = renderLatest(data, version, latest.date, latest.notes);
  const next = html.replace(/<!--LATEST_START-->[\s\S]*?<!--LATEST_END-->/, block);
  if (!html.includes('<!--LATEST_START-->')) {
    console.warn('index.html 里没找到 LATEST_START/LATEST_END 标记，最新版本块没有更新');
    return;
  }
  if (next !== html) fs.writeFileSync(file, next);
}

// ---------------------------------------------------------------- 站内文档页（更新日志 / 隐私说明）
function inlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}

function renderMarkdown(md) {
  const out = [];
  let list = null;
  const closeList = () => {
    if (list) { out.push('</ul>'); list = null; }
  };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    const head = /^(#{1,3})\s+(.*)$/.exec(line);
    if (head) {
      closeList();
      const level = head[1].length === 1 ? 2 : head[1].length === 2 ? 2 : 3;
      out.push(`<h${level}>${inlineMarkdown(head[2])}</h${level}>`);
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) { out.push('<ul>'); list = true; }
      out.push(`<li>${inlineMarkdown(bullet[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${inlineMarkdown(line)}</p>`);
  }
  closeList();
  return out.join('\n');
}

const DOC_PAGE = (title, subtitle, body) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)} · Ease RYM</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Crect width=%2232%22 height=%2232%22 rx=%228%22 fill=%22%23c62f2f%22/%3E%3Ctext x=%2216%22 y=%2222%22 font-family=%22Segoe UI,Arial%22 font-size=%2216%22 font-weight=%22700%22 fill=%22white%22 text-anchor=%22middle%22%3EE%3C/text%3E%3C/svg%3E">
<style>
  :root { --ink:#111418; --muted:#5f6773; --line:#e5e2dd; --bg:#f7f5f1; --card:#fff; --red:#c62f2f; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.75 "Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif; }
  .wrap { max-width: 820px; margin: 0 auto; padding: 0 20px; }
  header { background:#111418; color:#fff; padding: 28px 0; }
  header a { color:#fff; text-decoration:none; font:600 13px/1 "JetBrains Mono",ui-monospace,monospace; letter-spacing:.14em; }
  header h1 { margin: 14px 0 6px; font-size: 26px; }
  header p { margin: 0; color: #b9c0ca; font-size: 13.5px; }
  main { padding: 34px 0 60px; }
  h2 { font-size: 19px; margin: 30px 0 10px; }
  h3 { font-size: 16px; margin: 22px 0 8px; }
  p { margin: 0 0 12px; }
  ul { margin: 0 0 14px; padding-left: 20px; }
  li { margin-bottom: 6px; }
  code { font: 13px/1.5 "JetBrains Mono",ui-monospace,monospace; background: #efedea; border-radius: 5px; padding: 1px 5px; }
  a { color: var(--red); }
  footer { border-top:1px solid var(--line); padding: 22px 0 40px; color: var(--muted); font-size: 13px; }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#e9eaec; --muted:#9aa3ae; --line:#2c3036; --bg:#0f1114; --card:#161a1e; }
    code { background: #23282e; }
  }
</style>
</head>
<body>
<header><div class="wrap"><a href="./">EASE RYM</a><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div></header>
<main><div class="wrap">
${body}
</div></main>
<footer><div class="wrap"><a href="./">← 回到下载页</a></div></footer>
</body>
</html>
`;

function writeDocPages(version) {
  const docs = [
    { file: 'CHANGELOG.md', out: 'changelog.html', title: '完整更新日志', subtitle: `截至 v${version} 的全部版本记录` },
    { file: 'PRIVACY.md', out: 'privacy.html', title: '隐私说明', subtitle: '扩展读取什么、不读取什么' },
  ];
  const written = [];
  for (const doc of docs) {
    const abs = path.join(ROOT, doc.file);
    if (!fs.existsSync(abs)) { console.warn(`跳过 ${doc.out}：找不到 ${doc.file}`); continue; }
    const body = renderMarkdown(fs.readFileSync(abs, 'utf8'));
    fs.writeFileSync(path.join(SITE, doc.out), DOC_PAGE(doc.title, doc.subtitle, body));
    written.push(doc.out);
  }
  return written;
}

// ---------------------------------------------------------------- 主流程
const changelog = readChangelog();
const files = collectFiles(version);
if (!files.length) {
  console.error(`dist/ 里没有 ${version} 的安装包，先跑 npm run package / package:android / package:source`);
  process.exit(1);
}
const missing = KINDS.filter((kind) => !files.some((file) => file.kind.id === kind.id));
copyDownloads(files, version);
const { data } = writeReleases(changelog, files, version);
writeIndex(data, changelog, version);
const docPages = writeDocPages(version);

console.log(`版本      ${version}`);
console.log(`页面      site/index.html（最新版本块已更新）`);
console.log(`数据      site/releases.json（${data.releases.length} 个版本记录）`);
console.log(`文档      ${docPages.join('、') || '（跳过）'}`);
console.log(`下载      site/downloads/`);
for (const file of files) {
  console.log(`  ${file.name.padEnd(34)} ${kb(file.bytes).padStart(7)}  ${file.sha.slice(0, 16)}…`);
}
if (missing.length) {
  console.log('');
  console.log('提醒：缺少 ' + missing.map((kind) => kind.label).join('、') + ' 的安装包，页面只列已有的');
}
console.log('');
console.log('本地产物可直接上传到任何静态托管；国内方案与命令见 docs/hosting-cn.md');
