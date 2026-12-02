# 隐私政策 / Privacy Policy

最后更新：2026-11-29

## 中文

### 一句话

本扩展不向开发者上传数据。在你的浏览器中读取 RYM 页面，向网易云发送你主动发起的音乐搜索和账号操作；list 分页读取只请求当前列表的同源页面。设置与恢复记录保存在本机。

### 扩展会接触哪些数据

**网易云登录凭证（Cookie）**
你在扩展弹窗里扫码登录后，网易云返回的登录 Cookie（如 `MUSIC_U`）会保存在浏览器本地（`chrome.storage.local`），用于让你发起的搜索、收藏、关注请求以你自己的账号身份发出。这些 Cookie 不会离开你的设备，也不会发给开发者。

**收藏与关注状态**
你在面板里点过「收藏」的专辑、点过「关注」的艺人，其 ID 会记在浏览器本地，用来显示「已收藏 / 已关注」。同一条记录也在网易云的服务器上，因为收藏和关注本身就是写进你账号的操作。

**设置**
播放方式、可选本地服务地址、测试曲目 ID，保存在浏览器本地。

**专辑评论**
显示专辑搜索结果时，扩展向网易云读取对应专辑的评论总数。只有展开评论后才读取正文、昵称、发布时间、获赞数和引用回复；这些内容只缓存在当前 RYM 页面内存中，不保存到扩展本地存储，不上传给开发者或其他第三方。评论功能只读，不发布、回复或点赞。

**我的歌单与加入歌单**
你点击「加入歌单」后，扩展验证当前账号并向网易云读取你拥有的歌单名称、ID、曲目数和私密标记，仅用于当前页面内的选择，不写入本地存储。只有选择歌单并点击确认后，才读取目标歌单已有曲目、检查归属，并向网易云提交添加请求；专辑按整张曲目添加，单曲只添加所选歌曲。歌单信息和操作结果不发送给开发者或其他第三方，不自动创建/删除歌单或删除歌曲。

**作者主页与网易云关注**
弹窗提供固定的作者网易云与 B 站主页链接，只有点击链接才打开对应站点。登录后弹窗只读查询对作者的关注状态；登录账号为作者本人时不查询或关注自己。只有主动点击「关注网易云」后，扩展才核对当前账号并向网易云提交关注固定作者 UID `13559315229` 的请求，随后只读确认关注状态。结果不明不会自动重发写请求。关注状态仅存于弹窗内存，不写入本地缓存或发送给开发者。B 站仅提供主页链接，不执行登录或关注。

**旧版逐首匹配记录**
v0.2.37 起，list 面板不再提供逐首搜索、准备、创建或继续旧导入任务的入口，也不自动查询旧任务。此前已保存的任务、账号 ID、清理过的来源地址、歌单名、私密设置、曲目 ID 和进度仍留在本机，未被删除或上传。旧记录位于扩展本地存储或本地服务的 `server/.list-imports.json`；卸载扩展会清除纯插件记录，本地服务记录可通过删除该文件清除。

**Spotify 可选授权与查询**
用户主动点击「连接 Spotify」并允许可选 identity 和站点权限后，通过 `accounts.spotify.com` 的官方 PKCE 流程登录授权，不使用 Client Secret，不请求私人资料或歌单权限。公开 Client ID 保存在本机设置中；访问令牌和刷新令牌只保存在后台 `chrome.storage.session`，RYM 内容脚本不可读取，不发送到网易云、本地服务或开发者。令牌到期时刷新，浏览器重启后清除会话令牌，需重新连接。断开按钮只清除本机会话；如需撤销应用授权，请在 Spotify 账号应用页操作。

连接后，生成 list 文本会向 `api.spotify.com` 发送专辑名、艺人和 Spotify 访问令牌，搜索并读取首曲；不会发送网易云 Cookie、RYM 页面 URL、站点验证参数或私人歌单。Spotify 请求采用 omit credentials 和 no-referrer；连接结果仅向弹窗返回公开状态，不返回令牌。成功曲目沿用本机缓存。

**官方文字迁移清单**
v0.2.43 起，失败来源的连接冷却也在本机保存（MusicBrainz/iTunes 使用 chrome.storage.local，Spotify 使用 chrome.storage.session）。单轮处理的成功结果与失败明细留在当前面板，点击「重试失败的 N 项」只处理失败条目，不自动复制、下载或提交；关闭面板清除本轮明细，既有成功首曲缓存继续保留。

你主动生成迁移文本时，扩展读取当前 RYM list 及其同源分页。对于专辑条目，优先使用用户已连接的 Spotify 官方曲库；未取得结果时，在用户通过弹窗授权两个备用可选站点后，扩展后台按需向 MusicBrainz（musicbrainz.org）及 Apple iTunes（itunes.apple.com）发送专辑标题和艺人，查询专辑首曲。请求不带网易云 Cookie、RYM 验证参数或网页 Referrer，服务会接收到正常网络请求所需的 IP 等连接信息。生成文本不调用网易云搜索或提交批量创建任务。成功查到的专辑名、歌曲名、艺人、来源链接及到期时间在本机缓存 30 天，限速与冷却时间也保存在本机，减少重试请求；完整清单仍仅在当前面板内存中生成。只有主动点击复制或下载时，才写入系统剪贴板或保存本地 TXT；你可自行将其粘贴到网易云官方导入功能。分页失败时不提供不完整清单。未能导出的条目会列出原因。

**直接批量迁移任务**
生成清单后，只有核对歌单名、确认省略条目与默认可见性并点击「确认并直接迁移」，扩展才将歌曲文字与歌单名称通过当前会话直接发送到 `music.163.com` 创建批量任务。此接口按网易云默认可见性创建歌单，可能公开；扩展不承诺私密。查询仅请求已有任务状态及返回歌单的只读信息，不自动重新创建任务。

为防止重复提交与支持恢复，本机保存提交令牌、账号 ID、清理过的 RYM list 来源、歌单名、提交的歌曲文字、网易云任务 ID、返回的状态字段及歌单 ID/曲目数。纯插件使用 `chrome.storage.local`；本地服务使用 `server/.migration-tasks.json`。记录不包含完整接口响应、Cookie 或站点验证参数，不发送给开发者或其他服务；复制和下载仍由用户主动触发。卸载扩展清除纯插件记录，本地服务记录可通过删除上述文件清除。

**搜索限速与匹配缓存**
普通音乐搜索在本机保存搜索间隔、冷却时间、拒绝次数和已成功的搜索端点。v0.2.42 起，搜索词、类型、数量和网易云返回的搜索结果在本机持久缓存：有结果 24 小时，确定无结果 5 分钟，最多 200 项且序列化文本不超过 100 万字符。扩展后台重启后可复用，过期后在后续查询时清理；缓存不包含 Cookie 或搜索接口外的账号响应。

另保存累计请求/缓存/重复合并计数、最近 40 次搜索请求的时间、耗时、端点路径、搜索类型、传输方式、HTTP/业务状态，以及首次和最近一次限制响应。诊断不保存搜索词、歌曲名称、Cookie、用户 ID、完整 URL 或响应正文；点击「搜索诊断」只读这些本机记录，不发送新搜索或账号验证，不清除冷却。只有点击「复制诊断」时才写入系统剪贴板。纯插件数据位于 chrome.storage.local，本地服务数据位于 server/.search-state.json；卸载扩展或删除对应本地服务文件可清除，不上传给开发者。

旧版 list 音乐标题、艺人、候选版本、选择、搜索词与匹配状态可能仍保留在扩展本地存储；新版面板不再生成或恢复此类逐首匹配缓存。这些记录不含 Cookie 或站点验证参数，不上传给开发者或其他第三方。

### 数据流向

- 专辑首曲资料在用户授权后优先查询 Spotify，备用查询 MusicBrainz / iTunes，仅发送音乐标题和艺人；最终确认迁移的歌曲文本只交给网易云。
- 网易云业务请求发送到 `music.163.com`，使用你自己的登录会话；list 导入还会按需请求所选 RYM 列表的同源分页。
- 如果你在设置里切换到「本地服务」模式，扩展会额外请求 `127.0.0.1:16300`（你自己电脑上的进程），专辑首曲资料仍由扩展后台直接向上述已连接或启用的外部曲库查询，不通过本地服务传递 Spotify 令牌。
- 不向开发者或其他无关第三方发送数据。扩展不含统计、埋点、崩溃上报、广告或远程配置。

### 扩展不做什么

- 不向开发者上传或分享个人信息。
- 不使用远程代码：所有逻辑都在包内，运行时不加载外部脚本。
- 不包含账号体系，开发者看不到你听了什么、收藏了什么。
- 不读取你在其他网站的浏览记录。`content_scripts` 只在 `rateyourmusic.com` 和 `sonemic.com` 上运行。

### 可选：本地桥接服务

仓库里的 `server/` 是一个可选的本地 Node 服务，供「本地服务」模式使用。它会把登录 Cookie 以**明文**保存在 `server/.cookies.json`。这个文件只在你自己的磁盘上，没有加密，请勿分享或提交到公开仓库（仓库的 `.gitignore` 已排除它）。不使用该模式的话，这个目录完全不会被运行。

可在 Chrome 扩展的站点访问设置中撤销 MusicBrainz / iTunes 权限；撤销后停止外部首曲查询。外部首曲缓存过期后不再采用，卸载扩展会清除这些本机记录。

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

This extension sends no data to the developer or unrelated third parties. It reads RYM pages in your browser and sends requested music searches and account actions to NetEase using your own session. List pagination requests stay within the selected list. Settings and recovery records are stored locally.

### Data the extension touches

**NetEase login cookies.** After you scan the QR code in the popup, the login cookies returned by NetEase (e.g. `MUSIC_U`) are stored locally in `chrome.storage.local` so that searches, collections and follows are made as your own account. They never leave your device and are never sent to the developer.

**Collection and follow state.** The IDs of albums you collected and artists you followed are stored locally to render the "collected / following" state. The same actions are also recorded on NetEase's servers, because that is what the action means.

**Settings.** Playback preference, optional local bridge address, and the test song ID are stored locally.

**Album comments.** When album search results are displayed, the extension requests their comment counts from NetEase. Comment text, nicknames, timestamps, like counts and quoted replies are fetched only when expanded. They are cached in the current RYM page's memory, not persisted in extension storage or sent to the developer or other third parties. This feature does not post, reply to or like comments.

**Playlists and adding tracks.** Clicking Add to playlist verifies the current account and retrieves its owned playlists, including names, IDs, track counts and privacy flags. This information stays in the current page's memory. Only after selecting a playlist and confirming does the extension read its existing track IDs, verify ownership and submit an add request to NetEase. Albums add their tracks; songs add only the selected song. No playlist information is sent to the developer or other third parties. This feature does not create or delete playlists or remove songs.

**Author profiles and NetEase follow.** The popup links to the fixed author profiles on NetEase and Bilibili, opening those sites only when clicked. For a connected account, it reads the follow state for author UID `13559315229`; the author's own account is not followed. Only an explicit Follow click verifies the current account and sends one follow request, then reads the state back. Uncertain writes are not automatically replayed. Follow state stays in popup memory, is not persisted or sent to the developer. The Bilibili link does not log in or follow anyone.

**Legacy per-song matching records.** Since v0.2.37, the list panel no longer exposes per-song search, preparation, creation or resumption of old imports, nor automatically queries old tasks. Existing local job/account IDs, sanitized source URLs, playlist names/privacy settings, track/playlist IDs and progress are retained in extension storage or `server/.list-imports.json`. They are not uploaded. Uninstalling clears extension records; the local service file can be deleted separately.

**Direct bulk migration.** Only after reviewing the text, playlist name, omitted entries and default visibility, and explicitly confirming migration, the extension sends the text and name directly to `music.163.com` using your current session. NetEase may create a public playlist; private visibility is not guaranteed. Status queries do not resubmit creation. Local recovery records contain the submission token, account ID, sanitized RYM list URL, playlist name, submitted song text, task ID, selected status fields and playlist ID/count. They remain in extension local storage or `server/.migration-tasks.json`, not with the developer or other services. Records exclude cookies, challenge parameters and full raw responses. Uninstalling clears extension records; the local service file can be deleted separately. Text export remains optional and user initiated.

**Search pacing and legacy matching cache.** Ordinary music searches retain local pacing/cooldown times and rejection counts; successful search results stay in backend memory for up to 10 minutes. Old list titles, artists, candidates, choices, search text and matching status may remain in local storage, but the new list panel no longer generates or restores those caches. No cookies or challenge parameters are included, and these records are not sent to the developer or unrelated third parties.

### Where data goes

- NetEase business requests go to `music.163.com` using your own session. List imports also fetch the selected RYM list's same-origin pages as needed.
- In "local service" mode the extension additionally talks to `127.0.0.1:16300`, a process on your own machine.
- Requests do not go to the developer or unrelated third parties. No analytics, telemetry, crash reporting, ads or remote configuration.

### What the extension does not do

- It does not upload or share personal data with the developer.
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
