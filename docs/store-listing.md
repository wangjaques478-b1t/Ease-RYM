# 扩展商店上架材料（Microsoft Edge Add-ons 优先）

适用于 **Microsoft Edge Add-ons（Partner Center）**，兼顾 **Chrome Web Store**。对应源码版本：`v0.2.102`（含网易云音乐 / QQ 音乐、Rate Your Music、按需启用的 Album of the Year 与 Bandcamp）。

> **为什么优先上 Edge 商店**：Microsoft Edge 开发者注册免费（无需海外付费卡）、国内直连可一键安装与自动更新，且 Windows 用户装机率高。正式提交前如统一升版本号（例如 `v0.3.0`），替换下方版本号即可，文案与说明无需重写。

---

## 一、基本信息（Partner Center / CWS）

| 字段 | 填写内容 |
|---|---|
| 扩展名称（Name） | `Ease RYM` |
| 版本（Version） | `0.2.102`（与 `extension/manifest.json` 保持一致） |
| 分类（Category） | Edge 选 **Entertainment（娱乐）**（备选：Productivity / 效率）；Chrome 选 **Fun** |
| 商店语言（Languages） | 建议同时配置 **中文（简体）**（主语言）与 **English (United States)** |
| 开发者显示名 | `sL0wJamzZz` |
| 官网 / 主页（Website） | `https://github.com/wangjaques478-b1t/Ease-RYM` |
| 支持 / 反馈地址（Support URL） | `https://github.com/wangjaques478-b1t/Ease-RYM/issues` |
| 隐私政策（Privacy policy URL） | `https://github.com/wangjaques478-b1t/Ease-RYM/blob/main/PRIVACY.md` |
| 定价与市场 | 免费，所有支持地区 |

### 搜索关键词（Search terms）

Edge 限制：最多 **7 个**关键词，单个不超过 30 字符，总词数不超过 21 词。

- **中文（简体）**：`Rate Your Music`、`RYM`、`网易云音乐`、`QQ音乐`、`AOTY`、`Bandcamp`、`歌单迁移`
- **English**：`Rate Your Music`、`RYM`、`AOTY`、`Bandcamp`、`NetEase Cloud Music`、`QQ Music`、`music playlist`

---

## 二、短描述（Short description，≤ 132 字符）

Edge 会默认读取 `manifest.json` 中的 `description` 作为短描述；多语言商店页可按以下文案填写：

- **中文（58 字符，与当前 `manifest.json` 一致）**：
  > 在 RYM 和可选启用的 AOTY、Bandcamp 上搜索、播放、收藏音乐，查看评论，迁移清单与评分。支持网易云和 QQ 音乐。

- **English（119 字符）**：
  > Search, play, save, view comments, and migrate lists/ratings from RYM, optional AOTY & Bandcamp to NetEase or QQ Music.

---

## 三、详细描述（Description）

> Edge Partner Center 要求详细描述长度在 **250～10,000 字符**之间；且不要在 Edge 商店文案中出现其他浏览器品牌名（如 Chrome）。以下中英文版本均已满足字数与合规要求，可直接复制。

### 中文（简体）

```text
Ease RYM 是一款面向音乐爱好者的独立第三方浏览器扩展，把 Rate Your Music（RYM）、Album of the Year（AOTY）和 Bandcamp 与网易云音乐、QQ 音乐连接起来。逛唱片资料库或榜单时，不必再反复复制专辑名、切软件搜索，在当前页面即可一键查曲库、听歌、看评论、收藏专辑，并把整份 List 或评分记录转成歌单。

【双音乐平台随心切换】
在扩展弹窗中可随时切换「网易云音乐」或「QQ 音乐」：
• 无需登录即可匿名搜索专辑、单曲与艺人，展开完整曲目表并阅读专辑评论；无版权曲目自动置灰标注。
• 点「播放」可优先唤起桌面客户端播放，或直接在网页版打开（可在设置中切换偏好）。
• 连接本人账号后，可一键收藏专辑、红心单曲、关注艺人，或将专辑/单曲加入你已有的歌单。所有账号写入操作均需你主动确认。

【支持三大音乐社区】
1. Rate Your Music（默认启用）
• 专辑、单曲和艺人页自动加入所选音乐平台入口；RYM 评分 4.0 以上的专辑，面板顶部会显示一条金线细节。
• List 批量迁移：读取当前 RYM List 中各专辑的首曲（含前奏）与单曲，保留原顺序与重复项，支持 1/4/8/16 路并发与 30 天本机缓存，失败项保留明细并支持重试或明确排除。生成后可复制、下载 TXT 或确认后直接迁移歌单。
• 评分批处理：点击弹窗「打开 RYM 评分批处理」，按全部评分或指定星级读取清单，配合可选启用的 Deezer 代表曲查询核对后，按星级生成迁移文本或导入评分歌单。

2. Album of the Year（按需授权启用）
• 在扩展弹窗开启「启用 AOTY」并授权后，专辑、艺人、歌曲及曲目表均接入所选音乐平台面板，单张专辑支持手选 0–100 分归入评分歌单。
• 用户 List、媒体榜单和排行榜支持「迁移本页清单」，同样支持多路首曲并发与失败重试。
• Ratings 页支持「按本页评分生成歌单」，按百分制范围筛选并生成网易云迁移文本。

3. Bandcamp（按需授权启用）
• 支持 HTTPS 下的 bandcamp.com 及艺人子域；专辑、单曲、艺人页及逐曲搜索均接入所选音乐平台面板。
• 专辑页可「迁移整张专辑」，按曲目表顺序生成完整歌单；艺人作品页、乐迷收藏（Collection）和愿望单（Wishlist）支持迁移当前页已加载条目。
• 仅读取公开曲目信息，不下载 Bandcamp 音频。

【登录与隐私说明】
• 网易云支持扫码或官网会话登录；QQ 音乐复用同一浏览器中的官网登录态，无需额外本地程序即可使用。内置自检与搜索/登录诊断工具。
• 纯本地运行：扩展不向开发者收集、存储或上传任何个人数据，不含统计埋点、广告或远程代码。所有授权均可随时在弹窗或浏览器扩展设置中撤销。
• 本扩展为独立开发的个人工具，与 RYM、AOTY、Bandcamp、网易云音乐、QQ 音乐及 Deezer 均无官方关联；也不提供任何版权或会员解锁能力。第三方站点接口变动时可能影响部分功能，欢迎在 GitHub 反馈。
```

### English (United States)

```text
Ease RYM is an independent browser extension that connects Rate Your Music (RYM), Album of the Year (AOTY), and Bandcamp with NetEase Cloud Music and QQ Music. Instead of copying album titles back and forth while digging for music, you can search, play, read comments, save releases, and convert lists or ratings into playlists directly from the page.

[Switch Between NetEase Cloud Music & QQ Music]
Choose NetEase Cloud Music or QQ Music anytime from the extension popup:
• Search albums, songs, and artists anonymously without signing in, inspect track lists (unavailable tracks are greyed out), and read album comments.
• Open tracks in your desktop music client or on the web player according to your playback preference.
• After connecting your own account, save albums, favorite tracks, follow artists, and add releases or songs to your existing playlists. Every write action requires explicit user confirmation.

[Supported Music Communities]
1. Rate Your Music (enabled by default)
• Adds a music platform entry point on album, song, and artist pages, with a subtle gold accent bar for releases rated 4.0 or higher on RYM.
• Batch List Migration: Extracts first tracks (preserving intros, original order, and duplicates) from RYM album pages with configurable 1/4/8/16 concurrency and 30-day local caching. Failed items are reported individually for retry or explicit exclusion before exporting TXT or migrating to a playlist.
• Rating Batch Workspace: Open from the popup to load a user's RYM ratings (all or by star tier), verify representative tracks via optional Deezer lookup, and generate migration lists by rating.

2. Album of the Year (optional, opt-in)
• Enable AOTY in the popup to inject NetEase / QQ Music panels on album, artist, song, and tracklist views, with manual 0–100 score playlist selection.
• Convert current-page user lists, publication lists, and charts with concurrent first-track extraction.
• Filter user Ratings pages by score range and generate NetEase migration text.

3. Bandcamp (optional, opt-in)
• Supports bandcamp.com and artist subdomains over HTTPS across album, track, artist, discography, public collection, and wishlist pages, including per-track search.
• Migrate an entire album's tracklist in order, or convert loaded releases on the current page. The extension never downloads Bandcamp audio.

[Privacy & Notes]
• Built-in self-check and search/login diagnostics help troubleshoot network or session issues.
• Zero developer data collection: no analytics, no ads, and no remotely hosted code. Credentials and caches stay locally in your browser, and optional site permissions can be revoked anytime.
• Ease RYM is an unofficial community tool not affiliated with RYM, AOTY, Bandcamp, NetEase Cloud Music, QQ Music, or Deezer. It does not bypass copyright or subscription restrictions.
```

---

## 四、视觉素材清单（Edge 规格为主，双商店通用）

### 1. 商店 Logo（必填）

- **Edge 要求**：PNG 格式，1:1 正方形，**推荐 `300×300`**（最低 `128×128`）。
- **重要避坑**：当前包内的 `extension/icons/icon128.png` 视觉造型高度接近网易云音乐官方红标，提交 Edge / Chrome 商店时**存在因模仿第三方商标（Trademark / Impersonation）被拒审的风险**；且本扩展已同时支持网易云、QQ 音乐、RYM、AOTY 和 Bandcamp。
- **建议动作**：提交前重绘一枚**原创辨识度图标**（例如黑胶唱片 + 字母 `E` / 音符波形，避免复刻任何音乐平台官方图形），同时导出：
  - `300×300` PNG（上传到 Edge Partner Center 商店 Logo）
  - `128×128`、`48×48`、`32×32`、`16×16` PNG（同步替换 `extension/icons/`）

### 2. 商店截图（强烈建议拍满 5～6 张）

- **尺寸**：统一使用 **`1280×800` PNG**（Edge 支持 `1280×800` 或 `640×480`，最多 6 张；Chrome 支持 `1280×800` 或 `640×400`，最多 5 张——统一 `1280×800` 可两家直接复用）。
- **推荐拍摄顺序**：

| 序号 | 展示场景 | 画面重点 | 商店图注（中文 / EN） |
|---|---|---|---|
| 1 | **RYM 专辑页 + 网易云面板** | RYM 专辑页入口图标 + 展开的网易云候选列表（4.0+ 顶部金线、播放/网页/收藏/曲目/评论按钮） | 在 RYM 专辑页一键搜索、试听、收藏并看热评 / Search, play, save, and read comments directly on RYM |
| 2 | **QQ 音乐面板 + 曲目与歌单** | 切到 QQ 音乐后的绿色面板，展开曲目列表、单曲红心与加入歌单入口 | 同步支持 QQ 音乐：查看曲目、红心单曲、加入歌单 / Full QQ Music support: tracks, favorites, and playlists |
| 3 | **RYM List 批量迁移** | RYM List 页面打开批量迁移面板，展示首曲并发提取结果、清单预览与迁移/导出按钮 | 整份 RYM List 一键提取首曲，批量迁移到歌单 / Batch-convert RYM lists into playlists with concurrent lookup |
| 4 | **AOTY 榜单 / 专辑页** | AOTY 页面上的平台入口 +「迁移本页清单」或百分制评分歌单界面 | 按需启用 AOTY：榜单迁移与百分制评分歌单 / Optional AOTY support for charts, lists, and score playlists |
| 5 | **Bandcamp 专辑 / 乐迷页** | Bandcamp 专辑页逐曲搜索图标 +「迁移整张专辑」面板 | 按需启用 Bandcamp：逐曲检索与整专曲目迁移 / Optional Bandcamp support for track search and album migration |
| 6 | **扩展弹窗控制台** | 平台切换下拉框、AOTY / Bandcamp 开关、RYM 评分批处理入口与自检入口 | 弹窗一键切换平台、按需授权站点与自检诊断 / Switch platforms, toggle optional sites, and run diagnostics |

**截图脱敏注意**：
- 不要暴露个人 RYM / 网易云 / QQ 音乐用户名、真实头像、UID 或任何 Cookie；RYM 右上角可先退出登录，或将面板切到匿名搜索态截图。
- 选大家一眼认得的经典高分专辑（如 Radiohead、Pink Floyd、David Bowie、陶喆等），不要用过于冷门或带争议封面的发行。
- 不要 P 图伪造未实现的功能界面，审核员会对比真实扩展界面。

### 3. 宣传磁贴（可选，但建议配小图）

- **小宣传图（Small promotional tile）**：`440×280` PNG（Edge 商店搜索页/推荐位会显示，极大影响点击率）。
- **大宣传图（Large promotional tile）**：`1400×560` PNG（精选推荐位使用，可选）。

---

## 五、权限逐条说明（与 `manifest.json` v0.2.102 完全同步）

表单若要求逐项说明权限理由，可直接从下表摘录：

### 必需权限（`permissions`）

| 权限 | 中文理由 | English Justification |
|---|---|---|
| `storage` | 保存用户设置、收藏/关注本地标记、30 天首曲/代表曲缓存、搜索限速与迁移防重任务记录，全部仅存于本机。 | Stores user settings, local favorite badges, 30-day track caches, rate-limit states, and playlist migration recovery records locally. |
| `cookies` | 仅读取当前浏览器中网易云（`music.163.com`）与按需授权后的 QQ 音乐登录 Cookie，以用户本人会话执行主动发起的搜索、收藏与歌单操作，不读取其他站点 Cookie。 | Reads login cookies strictly for `music.163.com` and opt-in QQ Music domains so user-initiated library and playlist actions use the user's own session. |
| `alarms` | 网易云官网登录等待期间，作为 `cookies.onChanged` 事件偶发漏触发时的低频兜底检测，无常驻后台轮询。 | Used as a low-frequency fallback check while waiting for official website login completion in case `cookies.onChanged` is missed. |
| `webRequest` | **只读观察，不拦截也不修改请求**。仅用于在网易云扫码登录或主动账号验证时读取响应 `Set-Cookie` / 请求 Cookie 头，以确认本机登录状态。 | Read-only observation (no blocking or modification) on NetEase account login/verification endpoints to confirm session state. |
| `declarativeNetRequest` | 为扩展自身发往网易云/QQ 音乐官方接口的请求补充必要的 `Cookie` / `Origin` / `Referer` 请求头，并允许内部纯文本账号会话框架工作；规则均绑定一次性随机标记，不影响普通网页浏览。 | Attaches required `Cookie`/`Origin`/`Referer` headers strictly to tagged extension API requests toward NetEase and QQ Music without affecting normal browsing. |
| `scripting` | 在用户主动授权 AOTY 或 Bandcamp 后动态注册/注销对应内容脚本；并在已打开的 `music.163.com` 官网页执行隔离同源会话验证与操作脚本。 | Dynamically registers/unregisters content scripts for opt-in AOTY/Bandcamp sites and runs isolated same-origin session calls on `music.163.com`. |
| `offscreen` | 在用户关闭网易云官网标签页后，于扩展内部加载 `music.163.com/api/nuser/account/get` 纯文本接口框架以维持同源会话，不播放音频、不打开可见标签页。 | Hosts an internal same-origin text frame for `music.163.com/api/nuser/account/get` so NetEase actions continue after closing the website tab. |
| `nativeMessaging` | 可选的本地原生桥接兜底通道，仅在用户主动配置高级本地模式时尝试连接；默认纯插件模式完全不依赖、不要求安装任何本地程序。 | Optional fallback channel for advanced users running a local companion host; unused in the default standalone extension mode. |

### 默认站点权限（`host_permissions`）

| 域名范围 | 用途说明 |
|---|---|
| `https://music.163.com/*`、`https://interface.music.163.com/*` | 向网易云官方接口发送用户发起的搜索、曲目详情、评论、收藏、关注及歌单迁移请求。 |
| `http://127.0.0.1/*`、`http://localhost/*` | 仅在用户于设置中手动切换为「本地服务」模式时访问本机运行的开源桥接服务；默认「纯插件」模式完全不访问。 |

### 可选站点权限（`optional_host_permissions`，全部默认关闭，需用户点击授权）

| 域名范围 | 触发入口与用途 |
|---|---|
| `https://rateyourmusic.com/*` | 弹窗「打开 RYM 评分批处理」时按需启用，仅在扩展独立页读取 RYM 白名单 `collection_p` 打印评分清单。 |
| `https://u.y.qq.com/*`、`https://y.qq.com/*`、`http://u.y.qq.com/*`、`http://y.qq.com/*`、`https://qq.com/*`、`http://qq.com/*` | 用户切到 QQ 音乐并连接账号时按需启用。QQ 官网部分普通登录 Cookie 属于 `qq.com` 根域且无 Secure 标记，需同时匹配 HTTP/HTTPS 才能由 `chrome.cookies` 读到；**所有实际网络接口请求始终强制使用 HTTPS**。 |
| `https://api.deezer.com/*` | 弹窗「曲库查询 → 启用 Deezer 查询」时按需启用，仅发送专辑名和艺人名查询公开代表曲，不携带任何账号凭据。 |
| `https://www.albumoftheyear.org/*`、`https://albumoftheyear.org/*` | 弹窗「启用 AOTY」时按需启用，注入音乐面板并读取当前页作品、清单与评分。 |
| `https://*.bandcamp.com/*` | 弹窗「启用 Bandcamp」时按需启用，注入音乐面板并读取公开作品、曲目表与当前页收藏/愿望单，不下载音频。 |

### 数据使用声明（Data Usage / Privacy Disclosures）

- **单一用途说明（Single purpose）**：在 Rate Your Music 及按需启用的 Album of the Year、Bandcamp 页面上，提供网易云音乐与 QQ 音乐的搜索、试听跳转、收藏、评论阅读及清单/评分歌单迁移入口。
- **是否收集/出售用户数据**：否（开发者侧零收集；凭据与缓存仅存本机）。
- **是否使用远程代码（Remote code）**：否。所有逻辑均打包在扩展包内，唯一第三方库 `lib/vendor/qrcode.min.js` 已随包内置并在 `LICENSE` 中声明。
- **是否包含统计、广告或用户画像**：否。

---

## 六、Edge Partner Center 审核测试说明（Notes for certification）

Microsoft Edge 审核团队多为英文审核员。在提交页最后一栏 **Notes for certification** 中，建议直接粘贴下方英文说明（可减少因登录、可选权限或 `nativeMessaging` 引起的误拒）：

```text
Thank you for reviewing Ease RYM (v0.2.102). Here are testing steps and permission clarifications:

1. Testing without signing in (core anonymous workflow):
- Open any Rate Your Music album page (e.g. https://rateyourmusic.com/release/album/radiohead/ok-computer/) or artist page.
- Click the injected NetEase / QQ Music icon next to the media links to open the panel: album/song search, tracklist inspection, comment viewing, and web playback links work anonymously without any login.
- Open the extension popup to switch between NetEase Cloud Music and QQ Music, and optionally click "启用 AOTY" (Enable AOTY) or "启用 Bandcamp" (Enable Bandcamp) to grant optional host permissions and verify the injected panels and current-page list migration on albumoftheyear.org or *.bandcamp.com.
- On an RYM List page, click the injected list migration button to verify first-track extraction and TXT export without signing in.

2. Account-dependent actions (optional):
- Saving albums, favoriting tracks, following artists, and submitting playlists require the user's own NetEase Cloud Music or QQ Music session. Because both services rely on QR code, WeChat, or Chinese SMS verification, static username/password test credentials cannot be provided; all account-write features are optional and explicitly confirmed by the user before submission.

3. Sensitive permission justifications:
- cookies / webRequest (read-only observer, no blocking) / declarativeNetRequest / offscreen / scripting / alarms: Used solely to read/verify the user's own NetEase (music.163.com) or opt-in QQ Music session and attach required API headers on tagged extension requests.
- optional_host_permissions for http://*.qq.com/* and http://qq.com/*: Needed only so chrome.cookies can read existing non-Secure login cookies set by QQ Music's official web login on the root qq.com domain; all actual network requests strictly use HTTPS.
- nativeMessaging and http://127.0.0.1/*, http://localhost/*: Strictly optional legacy/advanced local-bridge fallback. The default standalone ("纯插件") mode runs completely in-browser without any native host or local server.

4. Remote code & privacy:
- No remotely hosted code is loaded or executed. All scripts (including bundled lib/vendor/qrcode.min.js) are packaged inside the extension ZIP.
- Zero data is collected by or transmitted to the developer. Full bilingual privacy policy: https://github.com/wangjaques478-b1t/Ease-RYM/blob/main/PRIVACY.md
```

---

## 七、Edge 提交流程与上架前检查清单

### 1. 注册与提交简明步骤

1. 访问 [Microsoft Partner Center（Edge Add-ons）](https://partner.microsoft.com/dashboard/microsoftedge/overview)，使用微软个人账号免费注册成为 Edge 扩展开发者。
2. 点击 **Create new extension**，上传桌面安装包 `dist/ease-rym-v0.2.102.zip`（**切勿上传** `-android-` 包或 `-source-` 包）。
3. 按本文第一节～第六节依次填写 **Availability（可用性）→ Properties（属性与隐私政策）→ Store listings（中英文商店文案、300×300 Logo、1280×800 截图、关键词）→ Notes for certification（审核说明）**。
4. 点击 **Publish** 提交审核，通常需要 **3～7 个工作日**。

### 2. 上架前必检项

- [ ] **隐私政策先行上线**：已将包含 QQ 音乐、AOTY、Bandcamp、Deezer 的最新版 `PRIVACY.md` 推送至 GitHub `main`，未登录浏览器可直接打开 `https://github.com/wangjaques478-b1t/Ease-RYM/blob/main/PRIVACY.md`
- [ ] **版本对齐**：`extension/manifest.json` 的 `version`、打包产物、GitHub Release tag、`CHANGELOG.md` 保持一致
- [ ] **测试与打包干净**：运行 `npm test` 全绿；运行 `npm run package` 生成的 ZIP 根目录即为 `manifest.json`，不含退役查询模块、`server/`、`tests/`、`node_modules`、`.cookies.json` 或诊断日志
- [ ] **Edge 实机验收**：在 Microsoft Edge `edge://extensions` 打开开发者模式加载解压后的待上传 ZIP，完整走一遍：RYM 匿名搜索（网易云 + QQ 音乐）→ 账号连接与收藏 → 启用 AOTY → 启用 Bandcamp → List 迁移生成文本
- [ ] **原创图标与脱敏截图**：已准备原创 300×300 PNG 商店 Logo（避免与网易云红标雷同），截图无任何个人账号隐私信息
- [ ] **文案红线检查**：Edge 商店文案中不含 `Chrome`、`官方`、`授权`、`破解`、`VIP` 等词汇

---

## 八、审核风险与被拒预案

1. **图标商标风险（最高优先级）**：若沿用当前接近网易云红标的 `icon128.png`，Edge / Chrome 均可能以商标侵权或冒充官方为由拒审。更换原创图标即可一劳永逸解决。
2. **`nativeMessaging` / `localhost` 权限审查**：Edge 审核偶尔会要求精简非默认使用的权限。如果审核邮件专门点名 `nativeMessaging` 或 `http://127.0.0.1/*`、`http://localhost/*`，可单独为商店构建一份去掉本地服务兜底的纯插件包（或在 `manifest.json` 中移除未广泛使用的 `nativeMessaging`），一般二次提交即可通过。
3. **非公开接口变动**：网易云与 QQ 音乐接口均非公开官方 API，改版可能导致收藏、评论或歌单写入失效；上架后依托商店自动更新，发新包即可在数日内推送给全部用户。
4. **措辞原则**：始终使用「独立第三方工具」「个人开发的浏览器扩展」等中性表述，明确不绕过任何平台版权或付费限制。
