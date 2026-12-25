# X 动态：公开页读取与界面参考

## 当前能力

`/feed?view=posts` 为真实动态列表；`/x-preview` 保留此前的设计示例。

未连接 X 时使用账号公开 HTML 页面。用户在 2026-10-14 后续提供自己的 Cookie 后，新增本机登录态分页路线，不调用付费 API。Cookie 与工作台 owner 绑定，仅用于 X 读取，不返回给前端、不进入构建包或 Git。登录态失效、限流或结构变化时显示失败并保留已获取帖子和分页进度，不静默降级为公开页并声称历史已完成。

正文、发布时间、作者、原帖链接、引用原文与各自媒体一起保存；媒体归属于它所在的帖子。以外层 post ID 去重，不把引用原帖重复当作博主发布的帖子。图片采用页面提供的图片地址。视频通过 X 的公开单帖 syndication 数据补充 MP4 版本，按实际高度与码率选择最高版本，站内原生播放并允许切换画质；解析失败保留原帖入口。外部正文链接保留为可点击链接。

默认近 30 天、原创与引用、全部内容形式、每小时检查。两组多选内部 OR、组间 AND；引用媒体也参与形式匹配。置顶帖仍受日期范围约束，公开页返回数与范围命中数分别显示。修改范围不删除已有内容，收藏列表可读取较早的已收藏帖子。已读、收藏、稍后读保存到现有 ItemState。

当前最多展示最近 1000 条已获取记录。登录态每批最多读取 3 页，历史未到所选范围边界时约每分钟继续；继续历史时也刷新首页，之后按订阅频率检查。修改范围重置历史翻页入口，原有收藏保留。到达时间边界或平台末页只代表本轮可返回范围读取结束，不承诺恢复平台全部历史。评论尚未接入。

## 登录态实测与运行依赖

Cookie 路线首次两页实际返回 40 条不同外层帖子，默认范围命中 33 条。Twikit 2.3.3 原版本在 X 的新版静态资源索引解析处失败；依据 XClientTransaction 的已知修复增加兼容层，未使用伪造占位 transaction key。旧账号设置验证接口返回 404，因此采用实际目标账号时间线读取验证，不将 404 当作 Cookie 失效。

`scripts/x-timeline-fetch.py` 使用本机 `.local/x-runtime` Python 环境及 `scripts/x-requirements.txt`，Cookie 位于 `.local/x-cookies.json`，账号归属绑定位于 `.local/x-connection.json`。前端仅能看到已连接状态、条数及是否还有历史分页，无法读取凭证或分页游标。脚本异常只输出归类结果，不输出响应正文、Cookie 或原始异常信息。公开 JS 资源请求单独使用匿名客户端。

依赖更新时使用该虚拟环境的 Python 安装 `scripts/x-requirements.txt`。发布审阅使用 pip 26.3、Certifi 2026.10.23 和 Soup Sieve 4.0.1。Windows 解释器位于 `.local/x-runtime/Scripts/python.exe`。

X 新版作者信息已迁移至 `core`/`avatar`；适配完整 NoteTweet 正文、引用、转帖、回复及各自媒体。最高画质直接采用时间线提供的 MP4 版本并继续通过同源视频转发播放。

GraphQL 操作与 feature 元数据参考 [twscrape](https://github.com/vladkens/twscrape/blob/main/twscrape/api.py)，MIT，核查日期 2026-10-14，快照在 `scripts/x-api-metadata.json`，完整许可证在 `third-party/twscrape-LICENSE`。静态资源解析兼容依据 [XClientTransaction 2ff8438](https://github.com/iSarabjitDhiman/XClientTransaction/blob/2ff8438/x_client_transaction/constants.py) 及 [Twikit #408](https://github.com/d60/twikit/issues/408)。平台接口仍可能变化，出现失败时应更新适配器并重新验证。

## 免登录实测

2026-10-14，目标账号公开主页返回 5 条，近 30 天选项命中 4 条，较早的置顶帖超出范围。两个引用视频从公开单帖接口取得 1922×1080、1280×720、640×360、480×270 MP4，默认选 1080P。

浏览器直接加载远端 MP4 时失败；改为工作台同源分片转发后，两条视频均解码为 1922×1080、无媒体错误。第一条完成 39.148844 秒播放，并实测切换至 720P 保留播放位置，再恢复 1080P。转发接口只读取当前用户已存帖子的已验证媒体地址，不接受任意远端 URL。

进一步测试公开嵌入时间线接口，返回 429；原站媒体栏目在未登录状态下弹出登录提示。没有取得更早的历史分页，未通过反复重试或更换账号绕过限制。将来周期检查公开页并合并新记录，能够逐渐积累已返回的内容，但不能据此保证恢复此前全部历史。

免登录视频解析方式参考 [yt-dlp Twitter extractor](https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/twitter.py) 的公开 syndication 入口，此分支使用 Node 原生请求，无 Python/yt-dlp 依赖。后续增加的登录态时间线分支使用上述 Python/Twikit 环境。

## GitHub 参考（2026-10-14 核查）

- [Elk](https://github.com/elk-zone/elk)，MIT，参考版本 `2f94671ed0a02224033598aef3e237ee2aafae12`。查看了 `app/components/status/StatusCard.vue`、`StatusBody.vue`、`StatusContent.vue`，并查看官方部署。借鉴头像侧栏、连续时间线、正文与引用层级、细分隔线。
- [Bluesky Social App](https://github.com/bluesky-social/social-app)，源码 MIT，参考版本 `82eb50bb0f31e22eac3ecb5e14603617ed493a20`。查看了 `src/view/com/posts/PostFeedItem.tsx` 与桌面 `RightNav.tsx`。借鉴头像与正文的稳定对齐、嵌套媒体及轻量操作栏。

两项目分别依赖 Vue/Nuxt 与 React Native/AT Protocol。此处在现有 React/Radix 组件上重新实现适用的排版结构，没有接入其账号协议、业务逻辑或整套运行时。没有复制品牌图标、标识、专有插画或字体。研究用源码摘存与完整许可证位于 `artifacts/x-reader-20261014/references/`；该目录不参与运行时打包。

界面重设计采用 `redesign` 工作流、单代理；完整视觉稿位于 `artifacts/x-reader-20261014/effect.png`。视觉稿仅规定布局与色彩，实际作者、正文、封面和日期严格来自 X 返回数据，未使用视觉稿中的示意内容或生成标识。
