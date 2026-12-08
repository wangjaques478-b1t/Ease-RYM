#!/usr/bin/env bash
# 服务器一次性初始化：装 nginx、建目录、写站点配置、放行端口、启动。
# 用法（在服务器上，root 身份）：
#   bash vps-setup.sh                 # 先用 IP 访问
#   bash vps-setup.sh example.com     # 有域名时把域名写进 nginx 配置
set -euo pipefail

DOMAIN="${1:-_}"
ROOT_DIR=/var/www/ease-rym

echo "==> 1/5 安装 nginx"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y nginx

echo "==> 2/5 创建网站目录 $ROOT_DIR"
mkdir -p "$ROOT_DIR"
# 归当前登录用户所有，之后上传就不需要 sudo 了
chown -R "$(id -u):$(id -g)" "$ROOT_DIR"

echo "==> 3/5 写入站点配置（server_name = $DOMAIN）"
cat > /etc/nginx/sites-available/ease-rym <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    root $ROOT_DIR;
    index index.html;
    charset utf-8;

    location = /index.html { add_header Cache-Control "no-cache"; }
    location = /releases.json {
        add_header Cache-Control "no-cache";
        default_type application/json;
    }
    location /downloads/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
        default_type application/zip;
    }
    location / { try_files \$uri \$uri/ /index.html; }

    gzip on;
    gzip_types text/html text/css application/javascript application/json image/svg+xml;
    gzip_min_length 1024;
}
EOF

ln -sf /etc/nginx/sites-available/ease-rym /etc/nginx/sites-enabled/ease-rym
rm -f /etc/nginx/sites-enabled/default

echo "==> 4/5 放行防火墙（只对已启用的 ufw 生效）"
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null || true
  ufw allow 443/tcp >/dev/null || true
fi

echo "==> 5/5 检查并启动"
nginx -t
systemctl enable nginx >/dev/null 2>&1 || true
systemctl reload nginx || systemctl restart nginx

IP="$(curl -s --max-time 5 https://api.ipify.org || hostname -I | awk '{print $1}')"
echo
echo "完成。目录：$ROOT_DIR"
echo "先放一个占位页，方便马上看到效果："
printf '<!doctype html><meta charset="utf-8"><title>Ease RYM</title><p>服务器已就绪，等待上传页面。</p>' > "$ROOT_DIR/index.html"
echo "现在浏览器打开 http://$IP/ 应该能看到一句话。"
echo "接着在本机跑：npm run site && npm run site:deploy -- --host root@$IP"
