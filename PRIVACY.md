# 隐私政策 / Privacy Policy

最后更新于 2026-12-14

## 中文

### 一句话

本扩展不向开发者上传数据。在你的浏览器中读取 RYM 页面，向网易云发送你主动发起的音乐搜索和账号操作；list 分页读取只请求当前列表的同源页面。设置与恢复记录保存在本机。

### Bandcamp 可选功能

授权后读取 bandcamp.com 和艺人子域的作品信息、曲目表与当前页已加载的作品、公开收藏或愿望单。为显示收藏标记，可能向网易云发送专辑名和艺人名。搜索词会发往所选音乐平台。批量提取首曲按需读取 Bandcamp 公开专辑页，后台请求不带 Bandcamp 登录凭据，不获取音频。首曲在本机缓存 30 天。用户确认后才向目标平台提交歌单。撤销权限后保留本机缓存与任务记录。

### AOTY 可选功能

开启后，扩展读取 AOTY 页面的专辑、艺人、歌曲、曲目表以及所选用户清单和评分。首曲在本机缓存 30 天。为了显示收藏标记，扩展可能使用专辑名和艺人向网易云核对收藏。主动查询会向选择的音乐平台发送搜索词。批量补首曲按需请求 AOTY 同源专辑页。启用 Deezer 并发起代表曲查询时只发送专辑和艺人名。确认迁移时会将歌单名和曲目提交给目标音乐平台。来源地址、分组与任务记录在本机保存。撤销 AOTY 权限后保留这些本机记录。

### 扩展会接触哪些数据

**网易云登录凭证（Cookie）**
你在扩展弹窗里扫码登录后，网易云返回的登录 Cookie（如 `MUSIC_U`）会保存在浏览器本地（`chrome.storage.local`），用于让你发起的搜索、收藏、关注请求以你自己的账号身份发出。这些 Cookie 不会离开你的设备，也不会发给开发者。

**收藏与关注状态**
你在面板里点过「收藏」的专辑、点过「关注」的艺人，其 ID 会记在浏览器本地，用来显示「已收藏 / 已关注」。同一条记录也在网易云的服务器上，因为收藏和关注本身就是写进你账号的操作。

**设置**
播放方式、可选本地服务地址、测试曲目 ID，保存在浏览器本地。

**星级与已有歌单绑定**
点击「保存当前星级绑定」时，仅将星级与目标歌单 ID 的对应关系写入浏览器本地，按音乐平台及已验证账号 ID 分开保存。绑定不修改歌单名称、可见性或曲目，不发送创建或加入歌曲的请求；点击导入首曲时才向所选音乐平台提交已有歌单和歌曲标识。不向开发者上传绑定关系。

**专辑评论**
显示专辑搜索结果时，扩展向网易云读取对应专辑的评论总数。只有展开评论后才读取正文、昵称、发布时间、获赞数和引用回复；这些内容只缓存在当前 RYM 页面内存中，不保存到扩展本地存储，不上传给开发者或其他第三方。评论功能只读，不发布、回复或点赞。

**我的歌单与加入歌单**
你点击「加入歌单」后，扩展验证当前账号并向网易云读取你拥有的歌单名称、ID、曲目数和私密标记，仅用于当前页面内的选择，不写入本地存储。只有选择歌单并点击确认后，才读取目标歌单已有曲目、检查归属，并向网易云提交添加请求；专辑按整张曲目添加，单曲只添加所选歌曲。歌单信息和操作结果不发送给开发者或其他第三方，不自动创建/删除歌单或删除歌曲。

**作者主页与网易云关注**
弹窗提供固定的作者网易云与 B 站主页链接，只有点击链接才打开对应站点。登录后弹窗只读查询对作者的关注状态；登录账号为作者本人时不查询或关注自己。只有主动点击「关注网易云」后，扩展才核对当前账号并向网易云提交关注固定作者 UID `13559315229` 的请求，随后只读确认关注状态。结果不明不会自动重发写请求。关注状态仅存于弹窗内存，不写入本地缓存或发送给开发者。B 站仅提供主页链接，不执行登录或关注。

**旧版逐首匹配记录**
v0.2.37 起，list 面板不再提供逐首搜索、准备、创建或继续旧导入任务的入口，也不自动查询旧任务。此前已保存的任务、账号 ID、清理过的来源地址、歌单名、私密设置、曲目 ID 和进度仍留在本机，未被删除或上传。旧记录位于扩展本地存储或本地服务的 `server/.list-imports.json`；卸载扩展会清除纯插件记录，本地服务记录可通过删除该文件清除。

**Deezer 代表曲查询（评分与独立查询）**
用户主动启用可选站点权限后，扩展仅向 `https://api.deezer.com` 发送专辑名和艺人，使用普通单曲搜索并核对返回歌曲的艺人和所属专辑。无需登录、Key 或 OAuth；请求不带网易云 Cookie、RYM 页面地址、验证参数、网页 Referrer 或私人歌单。服务可接收到网络请求所需的连接信息。扩展最多 3 个请求在途，请求起点至少间隔 700 毫秒；限流、网络异常或接口异常会暂停，冷却状态保存在本机，不自动换服务重试。

结果先在页面供用户核对，只有明确确认后才将歌曲、艺人、所属专辑、Deezer 来源链接及到期时间保存至本机 30 天。未匹配项默认收起，可选择一张查看原因及打开原 RYM 专辑页；尚未查询项和接口错误不会当作未匹配跳过。完整清单及查询进度在当前面板/后台会话中处理，不发送给开发者，不自动提交歌单。

旧 Spotify、Tavily、iTunes、模型导回入口已退出当前流程，不再向这些服务查询专辑歌曲。v0.2.97 恢复 List 的 RYM 同源专辑首曲读取：仅在主动生成 List 迁移文本时请求对应专辑页，解析曲目表第一首（含前奏），本机缓存 30 天并复用原首曲缓存；不读取 Deezer 代表曲缓存，也不发送 Deezer 查询。最多 3 个请求在途，起点至少间隔 350 毫秒，站点验证或限流时保存冷却并暂停。原有本机缓存、绑定、任务与令牌记录保留，不在升级中清除。新的 Deezer 缓存独立保存，不覆写旧首曲或代表曲缓存。

**官方文字迁移清单**
扩展仍从 RYM 打印清单或 list 同源分页读取专辑、艺人及评分。评分使用用户核对的 Deezer 代表曲；List 使用 RYM 专辑首曲和原单曲，按原顺序/评分生成文字清单；生成时不搜索网易云。只有主动复制、下载或明确确认迁移时，才分别写入剪贴板、本机 TXT 或网易云。分页读取失败时不发布不完整列表。

**直接批量迁移任务**
生成清单后，只有核对歌单名、确认省略条目与默认可见性并点击「确认并直接迁移」，扩展才将歌曲文字与歌单名称通过当前会话直接发送到 `music.163.com` 创建批量任务。此接口按网易云默认可见性创建歌单，可能公开；扩展不承诺私密。查询仅请求已有任务状态及返回歌单的只读信息，不自动重新创建任务。

为防止重复提交与支持恢复，本机保存提交令牌、账号 ID、清理过的 RYM list 来源、歌单名、提交的歌曲文字、网易云任务 ID、返回的状态字段及歌单 ID/曲目数。纯插件使用 `chrome.storage.local`；本地服务使用 `server/.migration-tasks.json`。记录不包含完整接口响应、Cookie 或站点验证参数，不发送给开发者或其他服务；复制和下载仍由用户主动触发。卸载扩展清除纯插件记录，本地服务记录可通过删除上述文件清除。

**搜索限速与匹配缓存**
普通音乐搜索在本机保存搜索间隔、冷却时间、拒绝次数和已成功的搜索端点。v0.2.42 起，搜索词、类型、数量和网易云返回的搜索结果在本机持久缓存：有结果 24 小时，确定无结果 5 分钟，最多 200 项且序列化文本不超过 100 万字符。扩展后台重启后可复用，过期后在后续查询时清理；缓存不包含 Cookie 或搜索接口外的账号响应。

另保存累计请求/缓存/重复合并计数、最近 40 次搜索请求的时间、耗时、端点路径、搜索类型、传输方式、HTTP/业务状态，以及首次和最近一次限制响应。诊断不保存搜索词、歌曲名称、Cookie、用户 ID、完整 URL 或响应正文；点击「搜索诊断」只读这些本机记录，不发送新搜索或账号验证，不清除冷却。只有点击「复制诊断」时才写入系统剪贴板。纯插件数据位于 chrome.storage.local，本地服务数据位于 server/.search-state.json；卸载扩展或删除对应本地服务文件可清除，不上传给开发者。

旧版 list 音乐标题、艺人、候选版本、选择、搜索词与匹配状态可能仍保留在扩展本地存储；新版面板不再生成或恢复此类逐首匹配缓存。这些记录不含 Cookie 或站点验证参数，不上传给开发者或其他第三方。

### 数据流向

- 「评分歌单」仅从当前 RYM 页面的个人收藏区读取星级，也可由用户手动选择。选星不写入 RYM。点击建立歌单或导入首曲后，评分歌单名及歌曲标识发送到当前选择的网易云 / QQ 音乐；网易云新建私密歌单，QQ 使用默认可见性并在创建前明确提示。个人评分不发送给开发者，不另行缓存。

- 专辑代表曲只向用户启用的 Deezer 查询，仅发送专辑标题和艺人；最终确认迁移的歌曲文本只交给网易云。
- 网易云业务请求发送到 `music.163.com`，使用你自己的登录会话；list 导入还会按需请求所选 RYM 列表的同源分页。
- 如果你在设置里切换到「本地服务」模式，扩展会额外请求 `127.0.0.1:16300`（你自己电脑上的进程），专辑代表曲仍由扩展后台直接向 Deezer 查询，不经本地服务传递第三方令牌。
- 不向开发者或其他无关第三方发送数据。扩展不含统计、埋点、崩溃上报、广告或远程配置。

### 扩展不做什么

- 不向开发者上传或分享个人信息。
- 不使用远程代码：所有逻辑都在包内，运行时不加载外部脚本。
- 不包含账号体系，开发者看不到你听了什么、收藏了什么。
- 不读取你在其他网站的浏览记录。`content_scripts` 只在 `rateyourmusic.com` 和 `sonemic.com` 上运行。

### 可选：本地桥接服务

仓库里的 `server/` 是一个可选的本地 Node 服务，供「本地服务」模式使用。它会把登录 Cookie 以**明文**保存在 `server/.cookies.json`。这个文件只在你自己的磁盘上，没有加密，请勿分享或提交到公开仓库（仓库的 `.gitignore` 已排除它）。不使用该模式的话，这个目录完全不会被运行。

可在 Chrome 扩展的站点访问设置中撤销 Deezer 权限；撤销后停止新的联网查询。代表曲缓存过期后不再采用，卸载扩展会清除本机记录。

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

### Optional Bandcamp support

With permission, the extension reads releases, track lists, and loaded discography, public collection or wishlist entries on bandcamp.com and artist subdomains. Album and artist names may be sent to NetEase for collection badges. Searches go to the selected music service. Batch lookups request public album pages without Bandcamp credentials and cache first-track metadata locally for 30 days. The extension does not download Bandcamp audio. Playlist submission requires confirmation. Revoking access leaves local caches and task records intact.

### Optional AOTY support

When enabled, the extension reads music details, the current list or ratings page, and track lists on Album of the Year. It caches first tracks locally for 30 days. It may check album and artist names with NetEase to display collection badges. Searches go to the selected music service. List conversion can request album pages on the same AOTY origin. Optional Deezer lookups send album and artist names. Confirming a migration sends the playlist name and tracks to the target service. Source URLs, groups and recovery records remain local after access is revoked.

### Data the extension touches

**NetEase login cookies.** After you scan the QR code in the popup, the login cookies returned by NetEase (e.g. `MUSIC_U`) are stored locally in `chrome.storage.local` so that searches, collections and follows are made as your own account. They never leave your device and are never sent to the developer.

**Collection and follow state.** The IDs of albums you collected and artists you followed are stored locally to render the "collected / following" state. The same actions are also recorded on NetEase's servers, because that is what the action means.

**Settings.** Playback preference, optional local bridge address, and the test song ID are stored locally.

**Rating playlist bindings.** Saving a binding stores only the rating-to-playlist-ID mapping locally, separated by music platform and verified account ID. Saving does not rename playlists, change visibility, create playlists or add tracks. An explicit import confirmation sends the selected playlist and song identifiers to the music platform. Bindings are not sent to the developer.

**Album comments.** When album search results are displayed, the extension requests their comment counts from NetEase. Comment text, nicknames, timestamps, like counts and quoted replies are fetched only when expanded. They are cached in the current RYM page's memory, not persisted in extension storage or sent to the developer or other third parties. This feature does not post, reply to or like comments.

**Playlists and adding tracks.** Clicking Add to playlist verifies the current account and retrieves its owned playlists, including names, IDs, track counts and privacy flags. This information stays in the current page's memory. Only after selecting a playlist and confirming does the extension read its existing track IDs, verify ownership and submit an add request to NetEase. Albums add their tracks; songs add only the selected song. No playlist information is sent to the developer or other third parties. This feature does not create or delete playlists or remove songs.

**Author profiles and NetEase follow.** The popup links to the fixed author profiles on NetEase and Bilibili, opening those sites only when clicked. For a connected account, it reads the follow state for author UID `13559315229`; the author's own account is not followed. Only an explicit Follow click verifies the current account and sends one follow request, then reads the state back. Uncertain writes are not automatically replayed. Follow state stays in popup memory, is not persisted or sent to the developer. The Bilibili link does not log in or follow anyone.

**Legacy per-song matching records.** Since v0.2.37, the list panel no longer exposes per-song search, preparation, creation or resumption of old imports, nor automatically queries old tasks. Existing local job/account IDs, sanitized source URLs, playlist names/privacy settings, track/playlist IDs and progress are retained in extension storage or `server/.list-imports.json`. They are not uploaded. Uninstalling clears extension records; the local service file can be deleted separately.

**Direct bulk migration.** Only after reviewing the text, playlist name, omitted entries and default visibility, and explicitly confirming migration, the extension sends the text and name directly to `music.163.com` using your current session. NetEase may create a public playlist; private visibility is not guaranteed. Status queries do not resubmit creation. Local recovery records contain the submission token, account ID, sanitized RYM list URL, playlist name, submitted song text, task ID, selected status fields and playlist ID/count. They remain in extension local storage or `server/.migration-tasks.json`, not with the developer or other services. Records exclude cookies, challenge parameters and full raw responses. Uninstalling clears extension records; the local service file can be deleted separately. Text export remains optional and user initiated.

**Search pacing and legacy matching cache.** Ordinary music searches retain local pacing/cooldown times and rejection counts; successful search results stay in backend memory for up to 10 minutes. Old list titles, artists, candidates, choices, search text and matching status may remain in local storage, but the new list panel no longer generates or restores those caches. No cookies or challenge parameters are included, and these records are not sent to the developer or unrelated third parties.

### Where data goes

- Album representative-song metadata is queried only from the explicitly enabled Deezer API. Queries contain album titles and artist names. Reviewed results are cached locally for 30 days. Missing matches are collapsed behind a count button; users may select an item and open its original RYM page. List migration separately reads first tracks from same-origin RYM release pages on request, reuses existing first-track caches and caches results locally for 30 days. It does not query Deezer. Old provider records are retained.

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

### QQ 音乐连接与操作（v0.2.57）

用户主动选择 QQ 音乐后，扩展申请下文列明的 QQ 可选站点权限。未连接时的匿名搜索与专辑/歌曲详情只向 QQ 官方接口发送音乐关键词或 MID，不携带任何平台的账号 Cookie；封面从 QQ 图片域名 y.gtimg.cn 加载，不附带 RYM 来源地址。v0.2.61 起，连接 QQ 后的专辑、歌曲和艺人搜索使用下述账号请求通道，将音乐凭据与关键词仅发送到 QQ 官方接口。搜索结果按账号区分，缓存在后台内存，10 分钟过期，后台结束后清除；不经本地服务或公共代理。

点击登录在 QQ 官方网站完成 QQ / 微信登录，扩展不接触密码或验证码。后台通过 chrome.cookies 读取同一浏览器中下文所列 QQ 站点和路径的有效音乐凭据，采用 uin / p_uin / qqmusic_uin / musicid / qm_keyst / qqmusic_key / musickey / wxuin / wxmusickey / login_type / euin 字段白名单，排除其他网站的分区 Cookie。不保留无关 QQ Cookie 的值，不复制或改写官网 Cookie。凭据只留在后台内存，不返回 RYM 页面或弹窗，不记录到文件、日志或扩展存储。仅发送到 QQ 官方接口，用于验证登录、搜索、读取我的歌单/收藏、执行用户确认的收藏与录入。

鉴权请求使用独立的 ease_qq_account=1 地址标记；临时请求头规则只作用于当前扩展自身发往该确切 QQ 接口的请求，设置必要的音乐 Cookie / Origin / Referer，完成后删除。匿名查询不匹配这条规则。断开连接保存本机停用标记、移除规则，不退出 QQ 官网账号；只有再次主动连接或登录才启用。

写入仅在用户确认后发生。后台先核对当前账号与歌单归属，再从 QQ 读取有效曲目并跳过已有歌曲，按最多 50 首一批录入，最后读取实际曲目核对。新建歌单须确认 QQ 默认可见性。收藏、红心和取消操作也在写入后读取实际状态；未知响应不冒充成功，不自动重发写入请求。

为防止后台重启后重复提交，操作 ID、账号 ID、操作类型、目标 MID/歌单 ID、歌单名及结果保存在本机 qq_write_v1:* 记录中，不含密钥或 Cookie。页面关闭不取消已经确认并提交的写入；未完成或超时结果须先在 QQ 官网核对。操作结果只返回已确认状态和必要的统计，不上传开发者。

QQ list 录入复用 RYM 原曲目表与已启用的备用曲库取得专辑首曲，沿用原顺序和失败项明细；用户点击批量匹配后才向 QQ 搜索各歌曲，采用第一条结果并展示映射。未包含项须明确确认省略后才能提交；录入时合并重复歌曲并跳过歌单已有歌曲，不恢复网易云旧逐首导入任务，不创建或删除无关歌单。

### v0.2.60 QQ Cookie 权限修正

QQ 的普通 Cookie 可属于 qq.com 根域且没有 Secure 标记。为让 Chrome Cookie API 返回官网已存在的这些凭据，连接时可选申请 https://qq.com/*、http://qq.com/*、https://y.qq.com/*、http://y.qq.com/*、https://u.y.qq.com/*、http://u.y.qq.com/* 六个明确范围。不申请其他 QQ 子域，不新增必需权限。后台仅保留已列明的音乐登录字段，并补充官网使用的 p_uin 账号别名；读取当前 QQ 音乐页面与接口路径下适用的 Cookie，不复制不相关 QQ 数据。HTTP 范围仅用于 Cookie API 的权限匹配，实际登录验证及所有网络请求始终使用 HTTPS。

登录诊断只返回权限、Cookie 名称/域名、读取数量和是否存在所需字段，不显示 Cookie 值或密钥。用户点击连接时由浏览器显示新增站点授权。已有网易云登录、设置及 QQ 任务记录保留。

### v0.2.62 QQ 面板收藏标记

用户点击收藏或取消收藏后，只有经 QQ 状态核对确认的结果才在本机 qq_favourite_ui_v1:账号ID 中保存音乐类型、MID、是否收藏和更新时间，每个账号最多 200 项。用于重开面板时恢复按钮标记，与其他账号隔离，不含音乐密钥或 Cookie。官网中的后续变更不会自动同步；下次点击仍先读取 QQ 实际状态再决定是否写入。本机标记不替代账号或写入验证，不上传开发者。

### v0.2.63 QQ 评论与艺人关注

用户展开评论时，扩展匿名向 u.y.qq.com 查询所选专辑或单曲的 ID、热门与最新评论，包含页码及必要游标。正文、作者昵称、点赞数、发布时间和附带回复只在面板及后台内存显示/缓存，后台缓存 1 分钟，不写入本机文件、扩展持久存储或开发者服务器。翻页由用户主动触发；本功能不发布、删除、回复或点赞评论。

艺人关注新增 https://c.y.qq.com/* 可选权限，供 QQ 官方关注查询、关注和取消关注接口使用。用户切换 QQ、打开登录或主动点击「检测 / 连接账号」时才由浏览器申请；自动检测不请求权限。原登录检测只要求原有权限，未授予新站点时保留账号和其他功能。

艺人搜索后读取本人关注列表，按 MID 判断关注状态；点击关注或取消关注后，再次核对当前账号与实际状态。音乐凭据仅经扩展自身发往确切官方接口的临时请求规则传送，随请求完成移除，不附带网易云凭据或无关 QQ Cookie。请求在同一账号队列中串行限速，无法完整读取关注列表时不把缺失条目当成未关注。关注操作沿用 qq_write_v1:* 的本机提交记录，包含账号 ID、艺人 MID、目标关注状态及核对结果，不含凭据或完整关注列表。未知结果不自动重发，面板提供只读核对入口。

v0.2.65 起，关注列表查询改用 u.y.qq.com 的已登录 musicu 通道，传送当前账号的加密标识与分页位置；不再访问旧 c.y.qq.com 列表接口。c.y.qq.com 仅用于用户点击确认后的关注/取消关注写入；读取状态无需新增站点权限，写入前仍检查该可选权限。结果只返回所选艺人的关注布尔状态，不把完整名单保存到本机或页面，不新增权限。

v0.2.67 起，关注/取消关注写入也改用 u.y.qq.com musicu 的 `Concern.ConcernSystemServer / cgi_concern_user_v2`，只传当前账号加密标识、艺人 MID 与目标状态；不再需要 `https://c.y.qq.com/*` 可选站点权限，此前授予的权限也不再使用。艺人搜索额外匿名请求 `cgi_qry_concern_num` 获取所选艺人的公开粉丝数，只发送艺人 MID，不发送账号凭据；粉丝数仅用于面板展示，不写入本机。关注写入的写前/写后核对与未知结果保护保持不变。

v0.2.68 起，专辑收藏状态的写前/写后核对改用 musicu `music.musicasset.AlbumFavRead / IsAlbumFan`，只发送当前账号数字标识和所点专辑的 MID，返回该专辑的布尔收藏状态；不再逐页读取整份收藏专辑列表。核对频率仍为写入前后各一次，未知结果保护与本地提交记录不变。


### 历史查询流程与既有记录说明

以下保留旧版本的缓存、字段及流程说明。旧曲库与模型查询模式已在 v0.2.96 退出；v0.2.97 恢复 List 的 RYM 专辑首曲读取，评分与独立代表曲查询使用上文的 Deezer 流程。RYM 条目读取和既有记录继续按其隔离规则保留。

### v0.2.81 本人 Collection 自动缓存

浏览已登录的 RYM 页面时，扩展从官网页头识别本人账号，自动向同源本人 Collection 评分页发送带 RYM 登录态的只读请求，不读取其他用户的 Collection。账号标识、专辑标题/艺人、RYM 发行链接、个人评分、翻页断点、更新时间与暂停状态只保存在 chrome.storage.local，不上传开发者。多个同源标签页协调读取，每页至少间隔 5 秒；无 RYM 页面时停止，重新浏览后续读。完整缓存每小时更新，面板支持重新读取或暂停。遇验证/限流至少冷却 15 分钟，遵守平台 Retry-After，保留上次完整缓存；不自动处理验证码。

后台收集期间不向网易云或 QQ 写入。用户点击「一键同步」后，才向网易云搜索缓存中的专辑标题和艺人、读取首曲，并按个人评分加入目标歌单；需要时创建缺少的评分歌单。沿用本机已有的星级歌单绑定。同步成功记录按 RYM 身份、音乐平台账号及目标歌单隔离，仅含发行路径、评分、歌单 ID 与时间，不含 RYM Cookie 或音乐密钥。旧的 v1 同步记录保留但不沿用其跨账号状态；已有歌曲仍由平台导入流程去重。

### 评分分组文字迁移（v0.2.82）

在「同步我的评分」生成清单时，复用本人完整 Collection 缓存，按需读取同源 RYM 专辑首曲及既有本机首曲缓存；不请求网易云搜索。分组清单只在面板中展示，复制和 TXT 下载由用户点击触发。失败项及明确排除原因保留在当前面板。只有核对并确认某组新建歌单、默认可见性后，才将该组歌曲文字与歌单名发送给网易云批量迁移；可能公开，不写入原先绑定的歌单。

为防重复提交，在本机按 RYM 身份、网易云账号及星级分组保存迁移令牌和歌单名，后台沿用迁移任务记录与账号校验。旧绑定及同步记录不删除。清单生成无需网易云登录，提交和查询需要当前网易云账号。

评分首曲页面读取（v0.2.83）：扩展可创建一个普通 RYM 专辑标签页，使用浏览器本身的页面会话加载页面，并由现有 RYM 内容脚本返回歌名与艺人等音乐资料，不提取或传递验证 Cookie。读取页不启动 Collection 扫描。遇到验证时保留页面并暂停整批，用户可主动打开处理；成功后仅关闭已确认仍属于原专辑读取文档的专用页，不关闭用户其他页面。

v0.2.84 更新：专用标签页读取已撤回，不再由该功能创建、刷新或关闭专辑页。评分首曲现在复用 list 的同源页面请求和已授权外部曲库备用流程；数据流与 list 相同，原本机首曲缓存继续复用。

v0.2.87：正常浏览 RYM 专辑页且曲目表可解析时，当前页面首曲会写入既有本机首曲缓存，用于评分/list 迁移恢复；不额外请求网页，不读取验证码答案或验证 Cookie。当时未新增网页搜索或大模型服务，未向这些服务发送清单。

**v0.2.88：Tavily 可选免费搜索**

仅在用户于扩展弹窗主动填写 Key、点击连接并授予 `api.tavily.com`、`open.spotify.com`、`itunes.apple.com` 可选站点权限后启用。Key 仅保存在后台 `chrome.storage.session`，默认对网页内容脚本不可见；只通过 HTTPS Authorization 请求头发送给 Tavily，不放在 URL、源码、安装包、日志、同步存储或本地服务。弹窗不读回 Key，连接后清空输入框；浏览器重启或断开后需重新填写。状态消息不返回 Key，配置消息限扩展页面调用。

后台只读 Tavily 免费计划及额度；查询只发送专辑名、艺人和固定曲目查询词，不发送 RYM 用户名、评分、完整收藏清单、Cookie、网易云账号或歌单信息。不调用模型回答、Extract / Research 或付费升级接口。检索返回的公开 Spotify 专辑地址以匿名请求读取曲目表；Apple Music 地址经既有 iTunes 队列读取；不发送 Tavily Key 给这些来源。Bandcamp 只解析 Tavily 返回的明确编号摘要，不绕过站点验证。失败、限流和额度不足都会明示；不会把未查询说成未收录。

本机只保存每月请求计数、请求起点和成功首曲的歌曲、艺人、专辑、来源链接、依据及 30 天有效期，不保存搜索响应全文或 Tavily Key。来源链接在转换明细中供用户核对；最终提交给网易云的仍是经确认的歌曲文字。

**v0.2.89：模型网页回答导回**

用户主动点击复制时，扩展将未缓存专辑的艺人、专辑名及固定提示词写入系统剪贴板；不包含评分、账号、Cookie、歌单或密钥，不自动打开或提交到模型网站。用户自行选择网页服务及粘贴。粘回的回答只在当前面板解析，不发送到服务器；只有用户明确核对确认后，将匹配首曲写入已有本机 metadata 缓存，保留 30 天。缓存标记「手动核对文本，扩展未联网验证」，未匹配项不自动省略。保存前检查当前账号/面板状态；原始粘贴回答不持久化，不自动写入真实歌单，最终迁移仍单独确认。

**v0.2.90：打印清单**

评分流程优先使用用户明确打开或选择的 RYM 打印清单地址 `collection_p/<用户>/<评分范围>`。当前打印页直接解析；普通 RYM 页面默认来源仍由本人登录导航确定，点击读取时以现有 RYM 网页会话发起同源请求。打印页本身不含登录导航，因此来源用户只表示清单用户，不等同登录状态证明。来源用户、每个星级及全评分缓存分别保存艺人、专辑、评分、发行链接与读取时间；旧缓存、登录、绑定及迁移记录不删除。

用户可主动选择保存的 HTML 文件，仅在本机解析所含音乐条目，不执行文档脚本、不保存或上传完整 HTML。只有点击复制时，将艺人与专辑清单及固定提示词写入剪贴板；不复制评分、账号资料或密钥，不自动提交模型网站。已核对首曲生成星级文本时不联网；备用自动补查须点击启动。向网易云提交歌曲文字仍需单独核对确认。

**v0.2.91：扩展内独立入口与可选 RYM 后台访问**

扩展弹窗可打开本扩展的 `ratings.html` 页面，不打开 RYM 打印页。用户填写的来源用户名保存在本机 `ease_print_source_v1`，仅用于恢复所选清单；来源用户不表示登录身份。只在用户点击「启用后台读取 RYM」并允许可选 `https://rateyourmusic.com/*` 权限后，后台使用当前浏览器的 RYM 网页会话向所选打印路径发起只读请求。请求不会发送到网易云、本地服务、模型或开发者，也不将 RYM Cookie 暴露给扩展页面；仅把所选打印 HTML 临时返回给本扩展页解析。后台消息只接受本扩展页面，限制打印路径、用户和评分范围，不接受任意目标或跳转。

原始 HTML 不额外持久化，解析结果沿用此前按用户/范围隔离的缓存。权限未启用时仍可读取本机缓存、导入保存的 HTML 并核对首曲。独立入口不启动逐张联网首曲查询，不自动发起模型请求或歌单写入；网易云提交仍独立确认。没有新增必需权限，不修改浏览器 Preferences、登录或安全设置。

**v0.2.92：复用现有 RYM 普通页**

沿用已主动授权的 RYM 可选域名和既有 scripting 权限，只查询本浏览器 RYM 标签页的 URL、ID、活动/丢弃状态等最少信息，以选取同隐私模式的现有页面，不保存标签页清单或当前普通页面地址。只在选定标签页主框架的隔离环境执行同源打印清单读取；函数仅检查当前页面标题及验证标记，不读取普通页正文、不修改内容，不读取或修改 Cookie 和登录凭据，不创建、切换或导航标签页。目标 URL 始终由后台白名单校验，导航到其他站点时不会发起该请求。

普通页或打印响应出现验证时，仅返回明确错误，不自动点击或提交验证，也不从其他页面继续尝试绕过拒绝。原始打印 HTML 只临时返回本扩展页解析；清单缓存与上传/复制规则不变。兼容迁移仅记录原后台 403 的一次性本机上下文转换标记，不清除网页 429 等真实限流。
