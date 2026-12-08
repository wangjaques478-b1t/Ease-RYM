# Tavily 免费首曲试查 · v0.2.88

已部署至原 Chrome 扩展目录，49 个文件校验一致；380 项自动测试通过。

## 真实样本

共 12 张不同专辑，最终 10 张取得可核对首曲，2 张尚未取得。Thug Angel 初次未命中，搜索结果数从 5 调到 10 后复测成功。每张仍只发起一次 basic 搜索；本表不代表用户完整 471 张的成功率或总耗时。

| 专辑 | 艺人 | 首曲 / 结果 | 来源 |
|---|---|---|---|
| Some Kind of Cadwallader | Algernon Cadwallader | Casual Discussion in a Dome Between Two Temples | [Tavily · Spotify 网页](https://open.spotify.com/album/0ytISBK23VQQD32XnUOfaW) |
| LIVE.LOVE.A$AP | A$AP Rocky | Palace | [Tavily · Spotify 网页](https://open.spotify.com/album/4l6EPpP9hjQrLb8qNB9eC5) |
| THUG ANGEL | Black Kray | 4 U | [Tavily · Spotify 网页](https://open.spotify.com/album/4Ev8H0BcFag4ENUBaNLfZ4) |
| Forever Howlong | Black Country, New Road | Besties | [Tavily · Spotify 网页](https://open.spotify.com/album/5FjaEW3Hi8vD2aoJNWln4t) |
| Blind Harp Player | Aracelavery | Intro | [Tavily · Apple Music](https://music.apple.com/nz/album/blind-harp-player/1820410705) |
| Across the Tracks | Boldy James & Conductor Williams | Terms and Conditions | [Tavily · Apple Music](https://music.apple.com/jp/album/across-the-tracks/1742887469) |
| Humble As The Sun | Bob Vylan, JERUB | Humble As The Sun | [Tavily · Spotify 网页](https://open.spotify.com/album/2ban1kuF669VADhI7VIuXh) |
| Stranger in the Alps (Deluxe Edition) | Phoebe Bridgers | Smoke Signals | [Tavily · Spotify 网页](https://open.spotify.com/album/5rcJ5xCMYYLCgGilFDKRZl) |
| The Sweater Club | Jelani Aryeh | Sweater Club | [Tavily · Spotify 网页](https://open.spotify.com/album/73lkqaVOVZnVMHi2ZYrY0N) |
| Just Got Back From the Discomfort - We're Alright | The Brave Little Abacus | 未取得可核对首曲 | 未将无曲序结果当作首曲 |
| Black Pleasure | Cities Aviv | 未取得可核对首曲 | 未将无曲序结果当作首曲 |
| Icedancer | Bladee | SmartWater | [Tavily · Spotify 网页](https://open.spotify.com/album/0cT1SQDE7wSh1eUJkGFXse) |

## 使用

1. 在 Chrome 扩展管理页重新加载原 Ease RYM，然后刷新 RYM。
2. 扩展图标 → 曲库查询 → 配置 Tavily 免费搜索：粘贴自己的 Key，点击连接并允许可选站点访问。
3. 返回评分/list 面板，继续读取未完成项；已缓存的成功项会复用。

只用免费计划 basic 搜索，每次 1 积分，不调用付费模型或开通按量付费。Key 只保存在后台会话，不写入本文件、源码、日志或安装包；浏览器重启后需重连。

## 验证与限制

- 380 项自动测试通过；Tavily/Spotify 弹窗、评分与 list 浏览器流程通过。
- 两个 ZIP 的 CRC、SHA-256 和源码对应检查通过，实际安装目录备份后原地覆盖。
- 真实试查使用隔离测试会话，没有写入网易云歌单，也没有将 Key 写入用户浏览器存储。
- Chrome UI 操作连续报告窗口有用户输入，切换扩展页未成功，因此没有自动重载或配置 Key；仍需执行上面的 3 步。
- 未取得首曲的两张保持失败原因，不用专辑名、后续曲目或模型猜测代替。
