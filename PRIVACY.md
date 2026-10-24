# 隐私政策 / Privacy Policy

最后更新：2026-10-22

## 中文

### 一句话

这个扩展不收集你的任何数据，不向开发者或第三方服务器发送任何内容。它只在你自己的浏览器里，用你自己的网易云登录态，去请求网易云自己的服务器。

### 扩展会接触哪些数据

**网易云登录凭证（Cookie）**
你在扩展弹窗里扫码登录后，网易云返回的登录 Cookie（如 `MUSIC_U`）会保存在浏览器本地（`chrome.storage.local`），用于让你发起的搜索、收藏、关注请求以你自己的账号身份发出。这些 Cookie 不会离开你的设备，也不会发给开发者。

**收藏与关注状态**
你在面板里点过「收藏」的专辑、点过「关注」的艺人，其 ID 会记在浏览器本地，用来显示「已收藏 / 已关注」。同一条记录也在网易云的服务器上，因为收藏和关注本身就是写进你账号的操作。

**设置**
播放方式、可选本地服务地址、测试曲目 ID，保存在浏览器本地。

### 数据流向

- 扩展只向 `music.163.com`（网易云的服务器）发起请求，携带的是你自己的登录 Cookie。
- 如果你在设置里切换到「本地服务」模式，扩展会额外请求 `127.0.0.1:16300`（你自己电脑上的进程），不会请求任何其他地址。
- 没有第三种去处。扩展不含统计、埋点、崩溃上报、广告或远程配置。

### 扩展不做什么

- 不收集、不上传、不分享任何个人信息。
- 不使用远程代码：所有逻辑都在包内，运行时不加载外部脚本。
- 不包含账号体系，开发者看不到你听了什么、收藏了什么。
- 不读取你在其他网站的浏览记录。`content_scripts` 只在 `rateyourmusic.com` 和 `sonemic.com` 上运行。

### 可选：本地桥接服务

仓库里的 `server/` 是一个可选的本地 Node 服务，供「本地服务」模式使用。它会把登录 Cookie 以**明文**保存在 `server/.cookies.json`。这个文件只在你自己的磁盘上，没有加密，请勿分享或提交到公开仓库（仓库的 `.gitignore` 已排除它）。不使用该模式的话，这个目录完全不会被运行。

### 如何清除

- 退出登录：点扩展图标 →「退出登录」，会清除扩展保存的 Cookie 和浏览器的对应 Cookie。
- 彻底清除：在 `chrome://extensions` 卸载扩展，`chrome.storage.local` 中的数据随之删除；再手动删除 `server/.cookies.json`（如果你用过本地服务）。

### 儿童

本扩展不面向儿童，也不会有意收集儿童信息（实际上不收集任何人的信息）。

### 变更

本政策如有修改，会更新本文件的日期，并在 GitHub 仓库的提交记录中可见。

### 联系

问题请开 GitHub Issue。请不要在 Issue 里贴 Cookie、手机号或任何账号信息。

---

## English

### Summary

This extension collects nothing and sends nothing to the developer or to any third-party server. It only talks to NetEase Cloud Music's own servers, from your browser, using your own login.

### Data the extension touches

**NetEase login cookies.** After you scan the QR code in the popup, the login cookies returned by NetEase (e.g. `MUSIC_U`) are stored locally in `chrome.storage.local` so that searches, collections and follows are made as your own account. They never leave your device and are never sent to the developer.

**Collection and follow state.** The IDs of albums you collected and artists you followed are stored locally to render the "collected / following" state. The same actions are also recorded on NetEase's servers, because that is what the action means.

**Settings.** Playback preference, optional local bridge address, and the test song ID are stored locally.

### Where data goes

- Requests go only to `music.163.com`, carrying your own cookies.
- In "local service" mode the extension additionally talks to `127.0.0.1:16300`, a process on your own machine.
- There is no third destination. No analytics, telemetry, crash reporting, ads or remote configuration.

### What the extension does not do

- It does not collect, upload or share personal data.
- It contains no remote code; everything runs from the packaged files.
- It has no account system; the developer cannot see what you listen to or collect.
- It does not read your browsing history on other sites. Content scripts only run on `rateyourmusic.com` and `sonemic.com`.

### Optional local bridge

The `server/` folder is an optional local Node service used by "local service" mode. It stores login cookies in **plain text** at `server/.cookies.json`. That file stays on your disk, is not encrypted, and should never be shared or committed (`.gitignore` already excludes it). If you never switch to that mode, the folder is never executed.

### Removing your data

- Log out from the popup to clear the stored cookies.
- Uninstall the extension from `chrome://extensions` to delete its `chrome.storage.local` data. If you used the local bridge, also delete `server/.cookies.json`.

### Children

The extension is not directed at children and does not knowingly collect information from anyone — it collects nothing at all.

### Changes

Any change to this policy updates the date above and is visible in the repository history.

### Contact

Please open a GitHub Issue. Do not paste cookies, phone numbers or any account details into an issue.


## v0.2.26 后台会话

登录连接后，扩展可创建一个本地内部文档，载入网易云账号接口的纯文本框架。它使用浏览器已有的网易云登录 Cookie 向网易云请求账号验证、收藏和关注，使用户可以关闭官网标签页。不会创建可见或固定标签页，不执行网易云整站脚本，不自动播放音频，也不把 Cookie 发送给开发者或其他第三方。

本地额外保存是否允许恢复后台连接的标记、已验证官网所属的 Cookie 存储区，以及验证成功的会话凭据快照（v0.2.27）。快照来自插件主动发起且带一次性标记的网易云账号验证请求，最长保存 7 天，仅用于向网易云账号、收藏和关注等 API 发起同源请求，不发送给弹窗、自检输出、日志、开发者或其他第三方。账号是否有效仍由网易云实时接口判断。退出登录会清除该标记、凭据快照和存储区记录，关闭内部文档并移除内部请求规则。用户原有设置和收藏记录保持原有保存方式。
