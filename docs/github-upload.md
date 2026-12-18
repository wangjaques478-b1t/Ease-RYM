# GitHub 发布 · v0.2.103

仓库为 [Ease-RYM](https://github.com/wangjaques478-b1t/Ease-RYM)。本次基于远端 v0.2.102 提交更新至 v0.2.103。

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

发布附件共六个，包含桌面 ZIP、安卓预览 ZIP、源码 ZIP，以及三个同名 `.sha256`。从干净检出运行测试并检查 ZIP、版本与校验值后，以普通提交推送 main，再将 `v0.2.103` 标签指向该提交。发布说明使用 `docs/release-v0.2.103.md`。

当前稳定版入口为 [v0.2.103](https://github.com/wangjaques478-b1t/Ease-RYM/releases/tag/v0.2.103)。实际提交与附件状态以 GitHub 为准。

发布前验证包含 Node 自动测试、AOTY 纯文本曲目表与双平台流程、RYM List 回归和安卓 ZIP 的隔离 Chromium 手机布局加载。手机浏览器登录与 App 跳转需在目标设备验证。
