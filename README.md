# Ease RYM

by **sL0wJamzZz** · Rate Your Music × 网易云音乐 / QQ 音乐

在 RYM 专辑、单曲、艺人和 list 页面搜索与播放音乐、收藏专辑、阅读评论、加入歌单，并把 list 或评分清单转成迁移文本。当前版本 **v0.2.97**。

## 安装与更新

从 [v0.2.97 发布页](https://github.com/wangjaques478-b1t/Ease-RYM/releases/tag/v0.2.97) 下载：

- **桌面版** `ease-rym-v0.2.97.zip`：解压，在 Chrome / Edge 扩展管理页开启开发者模式，选择「加载已解压的扩展程序」，选中含 `manifest.json` 的目录。
- **安卓版** `ease-rym-android-v0.2.97.zip`：在支持本地扩展 ZIP 的安卓浏览器中安装；它不是 APK。详见 [安卓安装说明](docs/android-install.txt)。
- **源码包** `ease-rym-source-v0.2.97.zip`：开发、测试与打包使用，无需用它安装扩展。三个包均提供 `.sha256` 校验文件。

更新时先备份原安装目录，使用新包完整替换安装文件并移除旧包遗留的查询脚本，保留原目录与扩展身份；在扩展管理页重新加载，再刷新 RYM 页面。不要卸载扩展或清除浏览器存储，以便沿用账号、设置及缓存。源码中的 `scripts/deploy.mjs` 可为已注册的本机安装完成备份、覆盖与校验。

## 当前功能

- 网易云 / QQ 音乐面板：搜索专辑、歌曲与艺人，查看曲目、评论，播放、收藏、关注及加入歌单；账号操作需要连接对应平台并主动确认。
- **list 批量迁移**：从 RYM 专辑页读取每张专辑的第一首（包括前奏），复用原首曲缓存，与 list 原单曲按原顺序生成文本，保留重复项，可预览、复制、下载或确认后迁移。
- **评分批处理**：点击扩展弹窗「打开评分批处理」，填写 RYM 用户，选择全部评分或指定星级；读取打印清单或导入已保存 HTML，再按原星级生成文本。来源用户名不等于已登录账号。
- **评分与独立代表曲查询使用 Deezer**：主动启用可选权限后，用艺人和专辑名搜索单曲，核对艺人、所属专辑，再取搜索排名靠前的一首；搜索排名不代表播放热度，也不保证是专辑首曲。
- 查询结果先核对后保存本机 30 天；未匹配自动跳过，只显示默认收起的数量按钮，展开后可选择单张、查看原因并打开原 RYM 页。接口错误与尚未查询的项保留待处理。

Deezer 无需 Key，最多 3 个请求在途、请求起点至少相隔 700 ms，异常或限流会暂停并保存冷却。网络环境、曲库和服务状态影响结果，不承诺固定匹配率或批量耗时。评分清单在线读取受 RYM 限制时，可保留正常 RYM 页面供同源读取，或导入本机 HTML。

生成文本不会自动提交歌单。新建歌单可能公开，迁移前仍需核对并确认。旧缓存、绑定与任务记录保留；Spotify、iTunes、Tavily、模型导回入口已经退出安装包。List 的 RYM 首曲读取器随安装包保留，遇验证或限流会暂停，失败项需重试或明确排除。

## 开发

使用支持 `node --test` 的 Node.js（建议 Node.js 22+），无需安装 Node 依赖即可运行：

```sh
npm test
npm run package
npm run package:android
npm run package:source
```

产物位于 `dist/`。源码保留部分退役查询模块及其历史测试；打包时明确排除这些运行文件，它们不会进入当前安装包。源码包与 GitHub 使用相同的公开文件筛选规则，排除私人样本、凭据、运行数据、诊断与备份。

浏览器流程测试另需 Python、Playwright 和 Chromium。当前流程可运行 `tests/browser/deezer-only-preview.py`、`rating-workspace-preview.py`、`print-page-request-preview.py`；使用合成清单，测试不写真实账号。历史流程脚本不代表当前界面。

[本次发布说明](docs/release-v0.2.97.md) · [完整更新日志](CHANGELOG.md) · [隐私政策](PRIVACY.md) · [权限说明](docs/permissions.md) · [MIT License](LICENSE)
