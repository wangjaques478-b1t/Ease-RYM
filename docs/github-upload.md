# GitHub 发布 · v0.2.96

仓库：[Ease-RYM](https://github.com/wangjaques478-b1t/Ease-RYM)。本次在 v0.2.55 的 main 历史上更新至 v0.2.96。

## 发布内容

源码以 `extension/`、`server/`、`native-host/`、`scripts/`、`tests/`、`docs/`、`site/` 为规范目录。历史根目录重复的扩展脚本、旧包和本机工作记录从当前树移除；历史提交与旧 Release 保留。

源码 ZIP 与上传源码统一使用 `scripts/lib/public-source.mjs` 选择文件，不复制整个本机工作目录。私人音乐样本、凭据、登录状态、运行数据、备份和诊断不进入当前发布。

## 验证与打包

```sh
npm test
npm run package
npm run package:android
npm run package:source
```

发布附件共六个：桌面 ZIP、安卓 ZIP、源码 ZIP，以及三个同名 `.sha256`。从干净检出运行测试并检查 ZIP、版本与校验值后，以普通提交推送 main，再将 `v0.2.96` 标签指向该提交；发布说明使用 `docs/release-v0.2.96.md`。

当前稳定版入口：[v0.2.96](https://github.com/wangjaques478-b1t/Ease-RYM/releases/tag/v0.2.96)。本文件描述发布流程，实际提交与附件状态以 GitHub 为准。

发布前验证：干净检出 411 项 Node 自动测试通过；Deezer 核对与未匹配选择、评分独立页、打印同源读取三个 Chromium 流程通过。合成清单 125 条，未操作真实歌单。
