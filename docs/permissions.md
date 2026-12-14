# 权限清单

本文档与 `extension/manifest.json`（`v0.2.102`）一一对应，既是给用户的透明说明，也是提交 Microsoft Edge Add-ons / Chrome Web Store 时的权限理由底稿。

## 一、必需权限（`permissions`）

| 权限 | 干什么用 | 不干什么 |
|---|---|---|
| `storage` | 保存用户设置、本机收藏/关注状态标记、30 天首曲/代表曲缓存、搜索限速记录、迁移防重任务记录，以及网易云登录后保存在本机的会话 Cookie | 不在设备间同步，不上传到开发者服务器 |
| `cookies` | 读取并写回 `music.163.com` 登录 Cookie，并在用户按需连接 QQ 音乐后读取官网登录字段白名单，让主动发起的搜索、收藏和歌单操作以本人账号身份发出 | 不读取其他无关网站 Cookie；QQ 凭据不写入扩展本地存储，不外传 |
| `alarms` | 网易云官网登录等待阶段，作为 `cookies.onChanged` 偶发漏触发时的低频兜底检测 | 不做常驻后台轮询，不收集浏览行为 |
| `webRequest` | **只观察，不拦截、不阻塞、不修改**。用于从网易云扫码登录轮询响应中读取 `Set-Cookie`，以及在本扩展主动发起官网账号验证请求时确认实际 Cookie 请求头 | 不阻塞、不重定向任何请求，不监视普通浏览 |
| `declarativeNetRequest` | 给扩展自身发往网易云 / QQ 音乐接口的请求补上必要的 `Cookie` / `Referer` / `Origin` 头，并放行内部纯文本账号框架响应；规则绑定一次性随机标记 | 不影响官网页面或第三方网站的正常浏览 |
| `nativeMessaging` | 可选的本机原生桥接兜底通道，仅在高级本地模式下尝试连接 | 默认「纯插件」模式完全不依赖、不要求安装任何本机程序 |
| `scripting` | 在用户主动授权 AOTY 或 Bandcamp 后动态注册/注销对应内容脚本；也在已打开的 `https://music.163.com/` 官网标签页运行隔离脚本，以同源请求验证账号、收藏和关注 | 不在未授权站点执行，不向网页暴露扩展消息接口 |
| `offscreen` | 在扩展内部加载 `https://music.163.com/api/nuser/account/get` 纯文本会话框架，用户关闭网易云官网标签页后仍可保持同源操作 | 不打开可见、隐藏或固定标签页，不播放音频，不定时刷新官网 |

## 二、默认站点权限（`host_permissions`）

| 域名范围 | 干什么用 | 不干什么 |
|---|---|---|
| `https://music.163.com/*`、`https://interface.music.163.com/*` | 调用网易云的搜索、专辑/单曲详情、评论、收藏、关注与歌单接口；在用户明确确认后向已有歌单加歌或为 List / 评分创建歌单 | 不删除歌单，不删除歌曲，不静默自动导入 |
| `http://127.0.0.1/*`、`http://localhost/*` | 仅在设置中手动切换到「本地服务」模式时，请求用户本机运行的 `server/server.js` | 默认「纯插件」模式完全不会访问这两个地址 |

## 三、可选站点权限（`optional_host_permissions`，默认关闭）

以下站点权限**全部默认不申请**，只有在扩展弹窗中主动点击开启对应功能并经浏览器授权后才会生效，且随时可一键停用或在浏览器扩展设置中撤销：

| 域名范围 | 干什么用 | 不干什么 |
|---|---|---|
| `https://rateyourmusic.com/*` | 弹窗「打开 RYM 评分批处理」按需启用，仅允许扩展独立页读取 RYM 白名单 `collection_p` 打印评分清单 | 不接受网页调用，不请求任意外部网址或跨域跳转 |
| `https://u.y.qq.com/*`、`https://y.qq.com/*`、`http://u.y.qq.com/*`、`http://y.qq.com/*`、`https://qq.com/*`、`http://qq.com/*` | 用户切到 QQ 音乐并连接账号时按需启用。QQ 官网部分普通 Cookie 属于 `qq.com` 根域且无 `Secure` 标记，需同时匹配 HTTP/HTTPS 才能由浏览器 Cookie API 读取；后台仅按白名单提取音乐登录字段，执行搜索、收藏与歌单写入 | **所有实际网络接口请求始终强制走 HTTPS**；不读取无关 QQ 子域，不将凭据写入本地文件或存储 |
| `https://api.deezer.com/*` | 弹窗「曲库查询 → 启用 Deezer 查询」按需启用，仅发送专辑名与艺人名检索公开代表曲，无需账号或 Key | 不携带任何网易云 / QQ Cookie、RYM 页面地址或私人歌单 |
| `https://www.albumoftheyear.org/*`、`https://albumoftheyear.org/*` | 弹窗「启用 AOTY」按需启用，在 AOTY 页面注入音乐面板，读取作品、当前页清单与评分，按需读取同源专辑首曲 | 不提交 AOTY 评分，不请求其他子域名 |
| `https://*.bandcamp.com/*` | 弹窗「启用 Bandcamp」按需启用，在 `bandcamp.com` 及艺人子域注入音乐面板，读取作品、曲目表与当前页公开收藏/愿望单，按需无凭据读取公开专辑首曲 | 不携带 Bandcamp 登录凭据请求专辑，不下载音频，不访问自定义域名 |

## 四、静态内容脚本与开放资源

| 声明项 | 作用范围与用途 |
|---|---|
| `content_scripts: rateyourmusic.com / sonemic.com` | 在 RYM 专辑、单曲、艺人和 list 页面插入所选音乐平台入口；按需读取当前 list 与同源分页。 |
| `content_scripts: https://music.163.com/api/nuser/account/get*`（`all_frames: true`） | 仅配合内部 `offscreen` 纯文本框架建立同源会话通道，校验父源为本扩展与一次性随机标记，不执行网易云整站脚本。 |
| `web_accessible_resources: icons/netease256.png, icons/qq.svg` | 仅向已匹配的 RYM / Sonemic / AOTY / Bandcamp 页面开放两个音乐平台图标。 |

## 五、为什么不能更少

- `scripting` 与 `offscreen` 是网易云官网同源会话以及 AOTY / Bandcamp 动态注入所需。
- `cookies`、`webRequest`、`declarativeNetRequest` 支撑扫码登录获取 `Set-Cookie`、QQ 音乐官网登录态核对以及跨源请求头补齐（浏览器不允许普通前端 JS 直接读取 `Set-Cookie` 或设置 `Cookie`/`Referer`/`Origin`）。
- `alarms` 仅在等待官网登录期间做低频兜底检测，避免浏览器漏发 Cookie 变更事件导致登录状态卡住。
- `nativeMessaging` 与 `127.0.0.1` / `localhost` 仅服务于可选的本地桥接模式，默认纯插件模式不触发。

如果将来做一个「只读、不登录、无本地服务」的极简版（只匿名搜索与跳转播放、不收藏不入歌单），可大幅砍掉会话相关权限，但会失去收藏、红心、关注与直接迁移歌单等核心功能。

## 六、关于浏览器的权限提示

安装时，Edge / Chrome 会将 `host_permissions` 展示为「读取和更改你在 `music.163.com` 等网站上的数据」，这是浏览器权限系统的固定措辞，实际作用范围严格限于上表列出的域名。

本扩展**不申请** `tabs`、`history`、`bookmarks` 或 `<all_urls>` 权限。

## 七、数据使用声明（上架问卷参考）

- 是否向开发者收集用户数据：**否**（账号凭据、缓存与任务记录均仅留存在用户本机）
- 是否出售或共享数据：**否**
- 是否用于广告或无关用途：**否**
- 是否用于信用/贷款评估：**否**
- 是否加载远程代码：**否**（所有逻辑均打包在扩展包内，`lib/vendor/qrcode.min.js` 已随包内置）
- 是否包含统计埋点或崩溃上报：**否**

## 八、内部框架与凭据边界说明

- 内部 `offscreen.html` 仅载入带随机标记的 `https://music.163.com/api/nuser/account/get`，响应固定为 `text/plain` 并剥离嵌入限制，不会把文本解释成 HTML；消息严格校验父窗口、来源和随机标记，退出登录即关闭文档并清理规则。最低支持 Chromium / Edge / Chrome 116。
- 网易云账号验证请求携带一次性随机标记，观察器仅核对两个精确账号接口，验证返回有效账号后才保存本机会话快照（最长 7 天，退出即删），不出现在 UI 或诊断日志中。
- QQ 音乐凭据仅驻留在后台内存，按字段白名单提取，不写入 `chrome.storage` 或本机文件；断开连接仅停用扩展侧连接并清除规则，不退出 QQ 官网账号。
