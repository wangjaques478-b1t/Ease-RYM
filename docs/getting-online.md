# 从零上线：手把手（约 20 分钟）

面向「没搞过服务器」的情况写。每一步只说三件事：**你要点什么**、**你会看到什么**、**复制粘贴什么**。

一共 5 关。做完第 4 关，`http://你的IP/` 就能打开下载页；第 5 关（域名）可以以后再做。

---

## 第 1 关：买一台香港服务器（约 5 分钟）

1. 打开腾讯云 → 搜索「**轻量应用服务器**」→ 点「立即选购」。
2. 按这个顺序选：
   - **地域**：中国香港（不要选广州/上海，那些要备案）
   - **镜像**：Ubuntu → **22.04 LTS** 或 **24.04 LTS**（纯系统，别选带面板的）
   - **套餐**：2 核 2G、峰值带宽 20M 以上、系统盘 40G 那档（活动价约 ¥25/月，正常 ¥38/月）
   - **时长**：先买 1 个月试水，用顺了再续年付
3. 付款。买完会自动跳到「轻量应用服务器」列表。

> 便宜替代：RackNerd 1GB（$21.99/年，约 ¥13/月）。同样选 Ubuntu，步骤完全一样，只是延迟高一点、后台是英文。

## 第 2 关：拿到 IP、设置登录密码（约 2 分钟）

1. 列表里点你刚买的那台，进入「**实例详情**」。
2. 页面上方有个 **公网 IP**（形如 `43.xxx.xxx.xxx`），把它记下来——后面要用三次。
3. 找到「**重置密码**」（可能在「更多操作」或「登录」按钮旁边），把 root 密码设成你记得住的。
   - 用户名默认 `root`，密码就是你刚设的那个。
   - 如果买的时候选了「SSH 密钥」而没有密码，就在同一处改成「密码登录」并重置一次。

## 第 3 关：打开服务器命令行（约 1 分钟）

不用装任何软件，腾讯云自带网页终端：

1. 实例详情页右上角点「**登录**」→ 选「**一键登录**」（或 VNC / 网页终端）。
2. 会弹出一个黑底白字的窗口，提示 `root@VM-...:~#`。这就是服务器命令行，接下来的命令都粘在这里。
3. （可选）用自己电脑的 PowerShell 也行：`ssh root@你的IP`，首次连会问 `yes/no`，输 `yes` 再输密码。

## 第 4 关：两条命令，把网站跑起来（约 3 分钟）

**A. 在服务器那个黑窗口里**，整段复制下面的内容，右键粘贴（或 Shift+Insert），回车：

```bash
sudo apt update && sudo apt install -y nginx
sudo mkdir -p /var/www/ease-rym && sudo chown -R "$USER" /var/www/ease-rym
sudo tee /etc/nginx/sites-available/ease-rym >/dev/null <<'EOF'
server {
    listen 80;
    server_name _;
    root /var/www/ease-rym;
    index index.html;
    charset utf-8;
    location = /index.html { add_header Cache-Control "no-cache"; }
    location = /releases.json { add_header Cache-Control "no-cache"; default_type application/json; }
    location /downloads/ { add_header Cache-Control "public, max-age=31536000, immutable"; default_type application/zip; }
    location / { try_files $uri $uri/ /index.html; }
    gzip on;
    gzip_types text/html text/css application/javascript application/json image/svg+xml;
}
EOF
sudo ln -sf /etc/nginx/sites-available/ease-rym /etc/nginx/sites-enabled/ease-rym
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
echo '<!doctype html><meta charset="utf-8"><p>服务器已就绪</p>' | sudo tee /var/www/ease-rym/index.html
```

跑完应该看到 `nginx: configuration file ... test is successful`。

此时在浏览器打开 `http://你的IP/`，看到「服务器已就绪」就说明服务器这边通了。看不到就回第 1 关检查**防火墙/安全组是否放行 80 端口**（腾讯云轻量在「防火墙」页签里加一条 `TCP:80`，有域名再加 `443`）。

**B. 回到你自己的电脑**，在项目目录 `D:\项目经历\音乐\音乐\rym-netease` 打开 PowerShell，跑：

```powershell
npm run site
npm run site:deploy -- --host root@你的IP
```

第二条会问 `root@你的IP's password:`，输第 2 关设的密码（输入时不显示，正常），回车。看到「上传完成」就成功了。

> 密码会问两次（先检查目录、再上传）。嫌麻烦加 `--no-probe`：只问一次。
> 不想用命令行也行：装个 WinSCP，用它连 `root@你的IP`，把本机 `site` 文件夹里的东西拖到 `/var/www/ease-rym/`。

刷新 `http://你的IP/`，应该就是完整的下载页了。手机上打开同一个地址，三个 ZIP 也都能下。

## 第 5 关（可选）：绑自己的域名 + HTTPS（约 10 分钟 + 等解析）

1. **买域名**：腾讯云/阿里云搜 `.com`（首年几十块）或 `.top`/`.xyz`（首年几块钱）。买完要实名认证，一般几分钟到几小时。
2. **加解析**：域名控制台 → 解析 → 添加记录：
   - 记录类型 `A`，主机记录 `@`，记录值 = 你的服务器 IP
   - 再加一条 `A`，主机记录 `www`，同一个 IP
3. **改 nginx 里的域名**：在服务器上执行（把 `example.com` 换成你的域名）：

   ```bash
   sudo sed -i 's/server_name _;/server_name example.com www.example.com;/' /etc/nginx/sites-available/ease-rym
   sudo nginx -t && sudo systemctl reload nginx
   ```

4. **签 HTTPS 证书**（免费、自动续期）：

   ```bash
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d example.com -d www.example.com
   ```

   中间问邮箱就填你的，问是否跳转 HTTPS 选 `2`（Redirect）。完成后 `https://example.com` 就能打开，浏览器地址栏有锁。

> 域名解析到**境外**服务器不需要备案；一旦解析到境内服务器就必须备案。另外别在 Cloudflare 里开橙色云代理（国内反而慢），只用它做 DNS 没问题。

## 以后每次发版

```powershell
npm run package
npm run package:android
npm run package:source
npm run site
npm run site:deploy -- --host root@你的IP
```

页面、版本号、校验值、更新日志会一起刷新，旧包自动只保留最近 4 个版本。

## 卡住了看这里

| 现象 | 原因与处理 |
| --- | --- |
| `http://IP` 打不开、`nginx: test is successful` 却超时 | 安全组/防火墙没放行 80。腾讯云轻量 →「防火墙」→ 添加 `TCP:80`（和 `443`） |
| `npm run site:deploy` 报 `Permission denied` | 服务器上 `/var/www/ease-rym` 不是你的用户所有：重跑第 4 关 A 的第 2 句 |
| 报 `服务器上 /var/www/ease-rym 不存在` | 同上，第 4 关 A 没跑完 |
| `scp: command not found` | Windows 设置 → 应用 → 可选功能 → 添加「OpenSSH 客户端」 |
| 上传成功但页面是旧的 | 浏览器缓存，`Ctrl+F5`；或确认 `site/index.html` 的版本号是新的 |
| `nginx: [emerg] bind() to 0.0.0.0:80 failed` | 80 端口被别的服务占了：`sudo systemctl stop apache2` 后 `sudo systemctl reload nginx` |
