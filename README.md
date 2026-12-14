# Ease RYM

**边逛 Rate Your Music / AOTY / Bandcamp，边用网易云音乐 / QQ 音乐直接听、收藏、看评论、一键迁歌单。**

不必再一边挖碟一边反复复制专辑名、切软件找版本——把你的海外唱片资料库和国内听歌平台无缝接在一起。

`Rate Your Music · Album of the Year · Bandcamp` × `网易云音乐 · QQ 音乐` · `桌面扩展 (Edge / Chrome)` · `安卓扩展包` · `MIT 开源 · 零数据收集`

> *An independent browser extension connecting Rate Your Music, Album of the Year (optional), and Bandcamp (optional) with NetEase Cloud Music and QQ Music — search, play, save, read comments, and batch-migrate lists & ratings directly on the page.*

<!-- 拍好 1280×800 演示截图或 GIF 后放到 docs/screenshots/，取消下方注释即可在 GitHub 首页展示：
![Ease RYM 演示](docs/screenshots/demo-rym-netease.png)
-->

---

## 一眼看懂它能帮你做什么

| 使用场景 | 装上 Ease RYM 之后 | 覆盖范围 |
|---|---|---|
| **逛专辑 / 单曲 / 艺人页** | 点一下注入的音乐平台图标，直接搜索候选专辑、展开曲目表、看评论、唤起客户端或网页播放、收藏专辑、红心单曲、关注艺人、加入已有歌单（RYM 4.0+ 专辑面板顶部带金线小细节） | RYM · AOTY · Bandcamp → 网易云 / QQ 音乐 |
| **搬运整份 List / 榜单** | 一键提取 List / 榜单中每张专辑的首曲（或 Bandcamp 整张专辑曲目表），生成迁移文本，支持复制、下载 TXT 或确认后直接建歌单 | RYM List · AOTY 榜单 / List · Bandcamp 专辑 / 作品 / 收藏 / 愿望单 |
| **按评分整理专属歌单** | 单张专辑随手按星级/分数加入对应歌单；也可打开「RYM 评分批处理」独立页或 AOTY Ratings 页，按星级/分数段批量生成迁移歌单 | RYM 评分（全部 / 指定星级）· AOTY 评分（0–100 分） |
| **轻量 & 隐私友好** | 纯本地运行，**零开发者服务器、不收集任何数据、无埋点无广告**；AOTY / Bandcamp / QQ / Deezer 均默认关闭，按需授权、随时可撤 | 默认纯插件直接用，免装后端 |

---

## 快速安装

> 最新桌面版 **[v0.2.102](https://github.com/wangjaques478-b1t/Ease-RYM/releases/tag/v0.2.102)** 新增按需启用的 AOTY 与 Bandcamp 支持。Android 的公开安装包见 [v0.2.97 发布页](https://github.com/wangjaques478-b1t/Ease-RYM/releases/tag/v0.2.97)。

<!-- 上架 Microsoft Edge Add-ons 后取消注释，把链接换成实际商店地址：
### 一键安装（推荐）
- **Microsoft Edge**：[前往 Edge 外接程序商店一键安装](#)（国内直连，自动更新）
-->

### 桌面版（Edge / Chrome 等 Chromium 浏览器）

1. 前往 [Releases 页面](https://github.com/wangjaques478-b1t/Ease-RYM/releases) 下载桌面包 `ease-rym-v*.zip` 并解压到本地目录（不要下载 `source` 源码包）。
2. 打开浏览器扩展管理页（Edge 访问 `edge://extensions`，Chrome 访问 `chrome://extensions`），开启右上角「**开发者模式**」。
3. 点击「**加载解压缩的扩展** / **加载已解压的扩展程序**」，选中包含 `manifest.json` 的文件夹即可使用。

### 安卓版

从 [v0.2.97 发布页](https://github.com/wangjaques478-b1t/Ease-RYM/releases/tag/v0.2.97) 下载 `ease-rym-android-v0.2.97.zip`，在支持本地扩展 ZIP 的安卓浏览器中安装（**它不是 APK**）。详见 [安卓安装说明](docs/android-install.txt)。

### 升级如何保留登录与缓存

更新时请先备份原安装目录，用新包完整覆盖原目录文件（并移除旧包遗留脚本），再在扩展管理页点「**重新加载**」并刷新页面。**不要卸载扩展或清除浏览器存储**，即可保留已有账号连接、设置、星级绑定与首曲缓存。本地已注册目录也可用 `npm run deploy` 完成备份、覆盖与校验。

---

## 核心功能一览

### 1. 网易云音乐 / QQ 音乐双平台面板
- 在扩展弹窗顶部一键切换 **网易云音乐** 或 **QQ 音乐**。
- **不登录即可使用**：匿名搜索专辑、歌曲与艺人，查看曲目表（无版权曲目置灰标注）、阅读专辑评论、跳转网页版或唤起桌面客户端播放。
- **连接账号后解锁完整操作**：收藏专辑、单曲红心、关注艺人、加入已有歌单或创建迁移歌单。网易云支持扫码/官网会话登录，QQ 音乐复用同一浏览器的官网登录态；内置自检与搜索/登录诊断。

### 2. List / 榜单 / 专辑批量迁移成歌单
- **RYM List**：自动提取每张专辑原曲目表的第一首（含前奏）与原单曲，按原顺序保留重复项；生成后可预览、复制、下载 TXT，或在核对后直接迁移歌单（网易云确认直迁 / QQ 音乐先匹配再录入）。
- **AOTY 榜单与 List**：在用户 List、媒体榜单和排行榜点击「迁移本页清单」，一键提取首曲并生成迁移清单。
- **Bandcamp**：在专辑页点击「迁移整张专辑」按曲目表生成完整歌单；在艺人作品页、乐迷收藏（Collection）或愿望单（Wishlist）点击「迁移本页…」处理当前页已加载条目。仅读公开信息，不下载音频。

### 3. 按个人评分批量生成歌单
- **RYM 评分批处理**：在扩展弹窗点击「打开 RYM 评分批处理」，输入 RYM 用户名并选择全部评分或指定星级（支持同源读取打印清单或导入本机已保存 HTML），配合按需启用的 Deezer 代表曲查询核对后，按原星级生成迁移文本。
- **AOTY Ratings**：在用户 Ratings 页点击「按本页评分生成歌单」，按 0–100 分范围筛选后按分段或原分生成网易云迁移文本；单张专辑也支持手选分数归入对应分段歌单。

### 4. 按需启用 AOTY 与 Bandcamp（桌面版 `v0.2.102`）
1. 在扩展弹窗选择网易云音乐或 QQ 音乐，按需点击「**启用 AOTY**」或「**启用 Bandcamp**」（两站开关完全独立）。
2. 在浏览器授权弹窗点击允许，刷新已打开的 AOTY 或 Bandcamp 页面即可看到平台图标与迁移入口。
3. 随时可在弹窗点击「停用 AOTY / 停用 Bandcamp」撤销站点权限（本机首曲缓存与任务记录仍会保留）。

> Bandcamp 仅支持 HTTPS 下的 `bandcamp.com` 及艺人子域，不支持艺人自定义独立域名，页面不显示评分歌单。

---

## 技术细节与安全边界

<details>
<summary>点击展开：并发策略、缓存机制、Deezer 查询规则与安全确认说明</summary>

- **首曲并发与缓存（RYM List / AOTY 清单）**：支持 `1 / 4 / 8 / 16` 路并发（默认 16 路），无固定请求间隔与插件端错误冷却，同一发行加锁复用缓存。单张读取失败会保留明细并继续其余专辑，结束后可立即重试失败项或明确排除，不发布残缺清单。成功首曲本机缓存 **30 天**，原曲序与重复项保留；实际速度取决于站点响应与成功率。
- **Bandcamp 抓取边界**：遇限流或站点验证会自动暂停，稍后点击「继续读取未完成项」恢复；后台请求不携带 Bandcamp 登录凭据，不下载音频。
- **评分与独立代表曲查询（Deezer）**：在弹窗主动启用 `api.deezer.com` 可选权限后生效，无需 Key，仅发送专辑名和艺人名并核对归属后取搜索排名靠前的一首（搜索排名不代表播放热度，也不保证为专辑首曲）。最多 3 个请求在途、起点间隔 ≥ 700 ms，异常或限流暂停冷却；结果先核对再本机缓存 30 天，未匹配项默认收起为数量按钮，展开后可查看单张原因并打开原 RYM 页。
- **所有写入均需用户主动确认**：生成文本不会自动提交歌单；新建歌单可能按平台默认可见性公开，迁移前必须核对歌单名与省略项并手动确认。
- **隐私与零收集**：不向开发者上传任何数据，不含统计埋点、广告或远程代码。详见 [隐私政策](PRIVACY.md) 与 [权限说明](docs/permissions.md)。
- **退役模块说明**：早期 Spotify、iTunes、Tavily、模型导回入口已退出安装包（旧本机缓存、绑定与任务记录仍保留），构建时自动排除退役运行文件。

</details>

---

## 本地开发与构建

使用支持 `node --test` 的 Node.js（建议 Node.js 22+），**无需安装任何 Node 第三方依赖**即可测试和打包：

```sh
npm test              # 运行离线自动化测试
npm run package       # 构建桌面版 ZIP -> dist/
npm run package:android # 构建安卓版 ZIP -> dist/
npm run package:source  # 构建公开源码包 ZIP -> dist/
```

打包产物与 `.sha256` 校验文件均输出在 `dist/` 目录。源码包与 GitHub 使用统一的公开文件白名单，自动排除私人样本、凭据、运行数据、诊断日志与备份。

如需运行隔离浏览器流程测试（需 Python + Playwright + Chromium，测试全部使用合成数据，不写真实账号）：
- `tests/browser/aoty-preview.py`
- `tests/browser/deezer-only-preview.py`
- `tests/browser/rating-workspace-preview.py`
- `tests/browser/print-page-request-preview.py`

---

## 反馈与交流

- 遇到接口失效、匹配问题，或有想支持的新站点 / 新功能，欢迎直接开 [GitHub Issue](https://github.com/wangjaques478-b1t/Ease-RYM/issues)（请勿在 Issue 中粘贴 Cookie 或个人账号信息）。
- 如果这个小工具帮你省下了不少挖碟切软件的功夫，欢迎点个 **Star** 支持一下，也欢迎安利给同样刷 RYM / AOTY / Bandcamp 的乐迷朋友。

by **sL0wJamzZz** · [B 站主页](https://space.bilibili.com/329425894) · [网易云音乐主页](https://163cn.tv/bl520VH3)

[v0.2.102 发布说明](docs/release-v0.2.102.md) · [完整更新日志](CHANGELOG.md) · [隐私政策](PRIVACY.md) · [权限说明](docs/permissions.md) · [商店上架材料](docs/store-listing.md) · [MIT License](LICENSE)
