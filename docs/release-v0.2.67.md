# v0.2.67 · QQ 关注改用 musicu 写入，艺人显示粉丝数

用户点击艺人「＋ 关注」时收到 `QQ 关注接口拒绝请求（code 100003）；结果未确认，请先核对 QQ，勿重复提交`。旧实现沿用 c.y.qq.com 的 `fcg_order_singer_add/del.fcg` 页面接口，服务端以 100003 拒绝了这次请求；扩展无法从该响应判断拒绝原因，按未确认处理并保留只读核对入口。

本轮从 y.qq.com 艺人页自身的前端脚本中确认了网页正在使用的接口：关注/取关走 u.y.qq.com musicu 的 `Concern.ConcernSystemServer / cgi_concern_user_v2`，参数为 `opertype`（0 关注、1 取消关注）、`source:0`、`userinfo:{usertype:1,userid:艺人 MID}` 与 `encrypt_singerid:1`，成功以返回 `code === 0` 判断。关注状态读取仍用 `music.concern.RelationList / GetFollowSingerList`，写前/写后核对与未知结果保护保持不变；写入失败不再产生 `c.y.qq.com` 请求，也不需要该站点的可选权限，已从清单与权限说明中移除。

同一份前端脚本还显示粉丝数来自 `Concern.ConcernSystemServer / cgi_qry_concern_num`，参数 `vec_userinfo:[{userid: MID, usertype: 1}]`，结果为 `data.map_singer_num[MID].user_fansnum`。该接口匿名可读；扩展在艺人搜索后异步请求所选艺人的粉丝数，并与搜索结果里的单曲数、专辑数一起显示在艺人名下方，不需要登录，也不保存到本机。

验证：322 项离线测试通过，覆盖关注写入只调用 musicu、缺少旧站点权限时仍可关注、读取失败零写入、写入失败与写后核对失败不自动重发。隔离 Chromium 使用测试 Cookie 和模拟 QQ 响应，回归收藏、关注/取关/未知结果核对、评论、歌单、整专与 list 全流程；真实艺人搜索（模拟 QQ 网络）确认关注按钮、拒绝原因提示与粉丝数展示，桌面/窄屏样式均无页面脚本错误。

公开只读探测中，`cgi_qry_concern_num` 匿名返回 Peter Gabriel 的粉丝数 3544；`cgi_concern_user_v2` 匿名返回业务码 1000（需要登录），只验证了方法与登录要求。本轮没有使用用户真实账号执行关注写入，因此无法在本地确认真实账号下的写入结果；如仍失败，面板会保留具体业务码与只读核对入口。

文件覆盖后请重新加载原扩展并刷新 RYM，确认面板底部 v0.2.67，再试一次关注；无需退出现有账号，也不需要再授予 c.y.qq.com 权限。

协议参考：[QQ 音乐网页艺人页脚本](https://y.qq.com/ryqq/js/singer.chunk.1cd3b577c281da6cb3ed.js)、[QQMusicApi 用户模块](https://github.com/L-1124/QQMusicApi/blob/main/qqmusic_api/modules/user.py)。
