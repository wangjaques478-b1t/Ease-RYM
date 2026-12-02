# GitHub 上传说明 · v0.2.55

目标仓库：https://github.com/wangjaques478-b1t/Ease-RYM

## 更新仓库源码

1. 解压 `ease-rym-source-v0.2.55.zip` 到一个干净目录。
2. 打开仓库的 `main` 分支，选择 Add file → Upload files。
3. 把解压后的全部文件和文件夹上传到仓库根目录，包括隐藏文件 `.gitignore`。根目录应直接看到 `package.json`、`README.md`、`extension/` 和 `server/`；不要只上传源码 ZIP 或多套一层目录。
4. 检查提交列表，再填写提交信息：`发布 Ease RYM v0.2.55`。

本地完整工作目录含历史备份与诊断记录，请使用干净源码包。源码包保留完整开发、测试和文档，排除了运行时隐藏文件、依赖、备份、历史安装包及本机工作记录。

## 发布安装包

1. 源码提交完成后，在 Releases 选择 Draft a new release。
2. 新标签填写 `v0.2.55`，目标选择本次更新后的 `main`，标题填写 `Ease RYM v0.2.55`。
3. 将 `docs/release-v0.2.55.md` 的正文复制到发布说明；其中隐私和更新日志链接可改成仓库的对应文件地址。
4. 上传桌面 ZIP、安卓 ZIP、源码 ZIP，以及三个同名 `.sha256` 文件，共六个附件。GitHub 自动生成的 Source code 包是该标签的仓库快照。
5. 核对标签、目标提交与附件版本后发布。

## 本地重新生成

```powershell
npm test
npm run package
npm run package:android
npm run package:source
```

输出位于 `dist/`。本说明不代表已经提交、推送或发布；上传材料准备完成后仍需执行上述步骤。
