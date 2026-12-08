# 发布页托管：国内可访问的方案

`npm run site` 产出的 `site/` 是纯静态文件：一个 `index.html`、一个 `releases.json`、一个 `downloads/` 目录（三个几百 KB 的 ZIP）。没有后端、没有数据库、没有外部 CDN 依赖，所以**放哪都能跑**，换托管只需要重新上传这个目录。

下面按「国内能不能稳定打开」排序，给出费用、备案要求和上传命令。

## 先说两条硬约束

1. **国内服务器 + 域名 + 80/443 端口，必须 ICP 备案。** 这是规定，不是服务商选择，绕不过去。备案要求域名已实名、服务器在境内（阿里云/腾讯云等）、备案期间站点不能访问；审核一般 3–20 个工作日。
2. **GitHub Pages、Vercel、Netlify、Cloudflare Pages 都不是国内方案。** 能打开时很快，但随时可能被干扰或超时，不能当主站。它们适合当备份镜像（源码和安装包总得有第二份）。

## 方案对比

| 方案 | 备案 | 费用 | 国内体验 | 适合 |
| --- | --- | --- | --- | --- |
| 已备案域名 + 阿里云 OSS / 腾讯云 COS | 需要（你已有则零等待） | 存储几毛/月，流量几分/GB，基本可忽略 | 很好，走 CDN 更快 | 有备案域名的人，首选 |
| 香港 / 日本轻量 VPS + nginx | **不需要** | ¥60–200/年（促销机） | 好，延迟 30–80ms；250KB 文件秒开 | 想立刻上线、不想备案 |
| 国内轻量 VPS + 备案域名 | 需要 | ¥60–100/年 + 域名 | 最好 | 愿意等备案 |
| Cloudflare Pages / GitHub Pages | 不需要 | 免费 | 不稳定，时通时断 | 只做备份镜像 |
| 网盘分享 ZIP（蓝奏云等） | 不需要 | 免费 | 下载可用，页面难看且有广告 | 临时应急 |

**建议**：有已备案域名 → 走对象存储；没有 → 买台香港/日本轻量服务器（免备案），把 `site/` 丢上去，十分钟能上线。

## 方案 A：对象存储（已有备案域名）

以阿里云 OSS 为例，先把 `www.example.com` 的 CNAME 指向 bucket 域名，然后在 OSS 控制台：

- 基础设置 → 静态页面：默认首页 `index.html`，默认 404 页 `index.html`。
- 权限：公共读（只读匿名访问），别开公共写。
- 跨域：不需要（页面不调接口）。

上传（`ossutil` 需先 `ossutil config` 配置 AccessKey）：

```bash
ossutil cp -r site/ oss://your-bucket/ --update
```

腾讯云 COS 用 `coscli`：

```bash
coscli sync site/ cos://your-bucket/ -r
```

要点：
- `.zip` 的 `Content-Type` 设成 `application/zip`，浏览器会正常下载而不是尝试打开。
- 给 `downloads/` 设长缓存（一年），给 `index.html` 和 `releases.json` 设短缓存或 `no-cache`，免得更新后用户看到旧页面。
- 三个 ZIP 加起来不到 1 MB，对象存储的免费额度就够用很久。

## 方案 B：香港 / 日本轻量 VPS（免备案，本项目的推荐路线）

免备案的关键是**服务器不在境内**（香港、日本、新加坡、美国都行），并且不把域名解析到境内服务器。代价是没有国内节点加速，但三个 ZIP 加起来 1 MB 出头，几十毫秒的额外延迟可以忽略。

### 1. 买机器

选 1 核 1G / 20G 盘就够，系统和带宽比配置重要：

| 卖家 | 参考价 | 说明 |
| --- | --- | --- |
| 腾讯云 / 阿里云 国际站轻量 | ¥200–400/年 | 中文控制台，香港节点，支付方便 |
| BandwagonHost（搬瓦工） | $20–50/年 | 老牌，CN2 线路快，支持支付宝 |
| RackNerd / CloudCone | $10–25/年 | 便宜，美国节点，速度一般但能下 |
| 其他 KVM 小厂 | $10/年起 | 便宜但可能跑路，别放重要东西 |

购买时选 **Ubuntu 22.04 或 24.04 LTS**，记下公网 IP、root 密码（或选 SSH 密钥）。安全组 / 防火墙放行 **22、80、443**。

### 2. 一次性初始化（在服务器上）

```bash
sudo apt update && sudo apt install -y nginx
sudo mkdir -p /var/www/ease-rym && sudo chown -R $USER:$USER /var/www/ease-rym
# 把仓库里的 docs/nginx-ease-rym.conf 传上去，然后：
sudo cp nginx-ease-rym.conf /etc/nginx/sites-available/ease-rym
sudo ln -sf /etc/nginx/sites-available/ease-rym /etc/nginx/sites-enabled/ease-rym
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

`chown` 那句很重要：之后每次上传都不需要 sudo。

### 3. 每次发版：本机两条命令

```powershell
npm run site
npm run site:deploy -- --host root@你的服务器IP
```

`npm run site:deploy` 就是 `scripts/deploy-site.mjs`：先用 ssh 确认目录存在且可写（不存在会直接告诉你该执行哪句 `mkdir/chown`），再用系统自带的 `scp` 把 `site/` 的内容整个覆盖上去，最后列一次服务器上的文件。不需要 rsync，Windows 自带 OpenSSH 就够。

非 22 端口、用私钥登录：

```powershell
npm run site:deploy -- --host root@1.2.3.4 --port 2222 --key C:\Users\你\.ssh\id_ed25519
```

只想看它要执行什么，加 `--dry-run`：

```powershell
npm run site:deploy -- --host root@1.2.3.4 --dry-run
```

也可以把这些写进环境变量，之后只敲 `npm run site:deploy`：

```powershell
$env:SITE_HOST='root@1.2.3.4'; $env:SITE_PORT='22'; $env:SITE_PATH='/var/www/ease-rym'
```

### 4. 访问

浏览器打开 `http://服务器IP/`，桌面和手机都能看到页面并下载三个 ZIP。nginx 配置里已经设好缓存策略：页面和 `releases.json` 不缓存，`downloads/` 里的安装包长缓存。

### 5. 想要域名和 HTTPS（可选）

没有域名也能用（IP + HTTP，浏览器会提示"不安全"）。有域名的话：

1. 域名随便在哪买（阿里云 / 腾讯云 / Cloudflare，`.com` 首年几十块），**不要解析到境内服务器**，否则要备案。
2. 加一条 A 记录指到服务器 IP，等生效后：
   ```bash
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d your-domain.com
   ```
   certbot 会自动改 nginx 配置加 443 与自动续期。
3. 把 `docs/nginx-ease-rym.conf` 里的 `server_name _;` 改成你的域名。

### 6. 备份与回滚

`site/` 是全部内容，本机留着就等于有备份；服务器上被改坏了，重跑一次 `npm run site && npm run site:deploy` 就恢复。旧版本的安装包在 `dist/` 里也还在。

## 方案 C：免费备份镜像

同一个 `site/` 目录，`npx wrangler pages deploy site --project-name ease-rym` 就能传到 Cloudflare Pages，GitHub 仓库也可以开 Pages 指到 `site/`。**只当备份**：主站打不开时把页面里的下载链接临时换成镜像地址。

## 更新流程（每次发版）

```powershell
npm test
npm run package
npm run package:android
npm run package:source
npm run site
```

`npm run site` 会做四件事：把当前版本的三个 ZIP 复制进 `site/downloads/`（同时生成 `ease-rym-latest.zip` 这类稳定别名）、用 `CHANGELOG.md` 生成 `site/releases.json`、把最新版本和下载按钮写进 `site/index.html`、删掉四个版本以前的旧包。

然后只把 `site/` 上传一次就完成更新——页面、版本号、校验值、更新日志会一起变。

## 页面里需要改的地方

- 页脚的「完整更新日志」「隐私说明」已经指向同站的 `changelog.html` 和 `privacy.html`（由 `npm run site` 从 `CHANGELOG.md` / `PRIVACY.md` 生成），不依赖 GitHub，国内可以直接打开。「源码」仍指向 GitHub 仓库，如果你不想暴露仓库地址或希望同样站内可达，可以删掉这一项。
- 「常见问题 → 国内访问和下载慢」那条提到「页面底部提供备用下载地址」。等你把镜像站定下来，把地址填进页脚即可。

## 备案要办的话

个人备案：域名先实名（3 天后生效）→ 服务器买境内 ≥3 个月 → 服务商备案系统提交（身份证、手持照/视频核验、网站名称与内容说明）→ 管局审核 3–20 个工作日 → 通过后 30 天内做公安联网备案。备案期间域名不能对外提供内容，所以「先上线」和「先备案」是互斥的，这也是建议先用香港服务器的原因。
