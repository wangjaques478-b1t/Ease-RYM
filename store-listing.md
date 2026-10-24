# 上架材料

Chrome Web Store / Edge Add-ons 用。GitHub Release 的说明也可以从里面摘。

## 基本信息

| 字段 | 值 |
|---|---|
| 名称 | Ease RYM |
| 版本 | 0.2.29 |
| 分类 | Fun（备选：Social & Communication） |
| 语言 | 简体中文（可加 English） |
| 主页 | GitHub 仓库地址 |
| 隐私政策 | `<仓库地址>/blob/main/PRIVACY.md`（必须是可直接访问的 URL） |

## 短描述（132 字符以内）

中文：

> 在 Rate Your Music 专辑页加入网易云入口：搜专辑、唤起客户端播放、收藏专辑；艺人页可关注艺人。

English:

> Open any Rate Your Music album in NetEase Cloud Music: search, play, save to your library, and follow artists.

## 详细描述（中文）

Ease RYM 在 Rate Your Music 的专辑页和艺人页加入一个网易云入口，位置就在 Bandcamp、Spotify 那排图标的最前面。

**专辑页**
点开图标，会用「专辑名 + 艺人名」自动去网易云搜索，列出候选专辑，每个都有：

- 播放：唤起本机网易云客户端，发送整张专辑的播放请求
- 网页：在新标签打开网易云网页版的专辑页
- 收藏：收藏到你自己的「我收藏的专辑」
- 收藏数：展示网易云返回的专辑收藏总数，读取失败可重试
- 曲目：展开曲目列表，可直接播放单曲；没版权的曲目会置灰

**艺人页**
艺人名下方多一个图标，点开能搜到对应的网易云艺人，显示粉丝数和专辑数，一键关注或取消关注。

**其他**

- 扫码登录：在扩展弹窗里用网易云 App 扫码，登录态存在本地
- 自检：四步检查网络、请求头、Cookie、登录态，哪一步断了会直接告诉你
- 小彩蛋：RYM 评分 4.0 以上的专辑，面板顶部会有一条金线

**需要知道**

- 播放依赖本机安装的网易云音乐 Windows 客户端；没装或客户端不响应协议时，用「网页」按钮。
- 扩展调用的是网易云未公开的接口，可能随对方改版失效。
- 不收集任何数据，不请求开发者服务器。详见隐私政策。

## 详细描述（English）

Adds a NetEase Cloud Music entry point to Rate Your Music album and artist pages, right before the Bandcamp/Spotify icons.

**Album pages** — one click searches NetEase for the album (title + artist), lists candidates, and lets you play in the desktop client, open the web album page, save it to your library, or expand the track list. Tracks without rights are greyed out.

**Artist pages** — a second icon next to the artist name searches NetEase for that artist and lets you follow or unfollow, with follower and album counts.

Also includes QR login stored locally, a four-step self-check, and a small easter egg for albums rated 4.0+ on RYM.

Client playback requires the NetEase Cloud Music Windows client. The extension talks to NetEase's private API, which may change without notice. No data is collected and no developer server is involved.

## 截图清单

Chrome 要求 1280×800 或 640×400，至少 1 张，最多 5 张。建议按这个顺序拍：

| # | 画面 | 拍什么 | 说明文字（用于 README / 商店图注） |
|---|---|---|---|
| 1 | 专辑页 | 左侧媒体图标行，网易云图标排在最前，和 Bandcamp/Spotify 并排 | 图标排在那排媒体的最前面 |
| 2 | 面板 | 搜索结果列表，能看清专辑名、艺人、四个按钮 | 自动匹配，播放 / 网页 / 收藏 / 曲目 |
| 3 | 曲目展开 | 一张多曲目专辑展开，含一首置灰的 | 曲目可直接播；没版权的置灰 |
| 4 | 艺人页 | 艺人名下方图标 + 关注面板 | 艺人页能直接关注 |
| 5 | 弹窗 | 扫码二维码 + 自检四项 | 扫码登录，四步自检 |

注意：

- 截图里不要出现你的用户名、头像、Cookie 或任何账号信息；RYM 右上角那个用户名可以先退出登录再截。
- 面板背景别用一张评分很低或很偏的专辑，选一张大家一眼认识的。
- 不要 P 图改界面，审核会拿真实安装的版本对比。

可选：小宣传图 440×280，大宣传图 1400×560（Chrome 只在部分位置展示）。

## 表单里会问到的

**单一用途说明**

> 在 Rate Your Music 的专辑页和艺人页提供网易云音乐的操作入口（搜索、播放、收藏、关注）。

**权限理由**

逐条抄 `docs/permissions.md` 里那张表。重点说清两件事：`cookies` 只作用于 `music.163.com`，`webRequest` 只观察不修改。

**数据使用**

按 `docs/permissions.md` 最后一节的答案填：不收集、不出售、无远程代码、无分析。

**远程代码**

选「否」。扩展不加载任何外部脚本；`lib/vendor/qrcode.min.js` 是打包在包内的第三方库，已在 LICENSE 中注明。

## 上架前检查

- [ ] `manifest.json` 的 `version` 与 tag、CHANGELOG 一致
- [ ] `npm test` 全绿
- [ ] `npm run package` 出的 zip 里，`manifest.json` 在根目录，且不含 `server/`、`tests/`、`node_modules`
- [ ] 把 zip 解压到空目录，用「加载已解压的扩展程序」装一遍，走一遍扫码 → 搜索 → 收藏 → 关注
- [ ] 隐私政策 URL 能直接打开（未登录状态也能）
- [ ] 截图、图标（128×128）、描述文案齐了
- [ ] 仓库里没有 `.cookies.json`、`bridge.log`

## 风险，以及建议的措辞

这个扩展调用网易云的私有接口（`/weapi/*`、`/api/v1/album/*`），不是公开 API。上架后：

- 网易云理论上可以发函要求下架，概率不高，但存在。
- 接口改版会让收藏、关注、曲目列表失效，需要跟着修。
- 描述里避免出现「官方」「授权」「破解」「VIP」这类词，也不要暗示能解锁版权内容——本来也没有这个功能。

用「第三方客户端封装」「个人使用的小工具」这类中性表述更稳。
