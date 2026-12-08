# v0.2.60 · 修复 QQ 登录凭据读取权限

已复现根因：在真实 Chromium 中创建普通的 .qq.com 根域 Cookie 和 y.qq.com 站点 Cookie；扩展只有 HTTPS 子域权限时，网页能访问 Cookie，而 chrome.cookies.getAll 返回空。加入 QQ 根域及 HTTP/HTTPS 权限后，同一查询返回这两类 Cookie。此前模拟账号使用 Secure Cookie 和 .y.qq.com，未覆盖用户截图中普通根域 Cookie 的真实条件。

修复：账号连接主动申请 qq.com、y.qq.com、u.y.qq.com 的 HTTP/HTTPS 可选权限，HTTP 仅用于 Cookie API 匹配，所有网络请求仍为 HTTPS。保留音乐凭据字段白名单，兼容官网 p_uin、ryqq_v2 路径。按钮提供忙碌、完成时间、超时与错误反馈；登录复用已有 QQ 官网标签页，并在当前设置页等待期间自动检测。

更新：重新加载扩展 → QQ「检测 / 连接账号」 → 允许新增站点权限。仅覆盖文件不会自动获得新增权限。无需导出 Cookie、密钥或 HAR。

验证：301 项离线测试通过；真实 Chromium 账号流程测试改为普通 .qq.com Cookie，登录检测、收藏、新建歌单、整专及 list 录入的模拟上游流程通过。真实用户账号连接仍需新增授权后验证，不宣称已在用户账号收藏或写入歌单。
