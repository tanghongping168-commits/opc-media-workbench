# 微博贴文接入与展示

核对日期：2026-10-14。主界面复用本项目现有 X 阅读器；分类组件复用视频阅读器。微博内容结构参考以下项目，并以本项目 React/TypeScript 数据模型重新实现。

| 项目 | 比较与采用 |
| --- | --- |
| [Chilfish/Weibo-archiver](https://github.com/Chilfish/Weibo-archiver/tree/f053b62fbd3217a2cf35a430b4c35cba96cb86dd) | Apache-2.0，Vue 3。参考 WeiboCard、WeiboRetweet、WeiboText、图片画廊与 postService。采用正文和转发原文分区、九宫格、长文展开、互动统计的展示结构，以及官方 AJAX 接口路径。没有直接移植 Vue 运行时或整套应用。源码快照及许可证保存在 artifacts/weibo-20261014/references。 |
| [werbhelius/Pixel-Web](https://github.com/werbhelius/Pixel-Web) | Apache-2.0，旧版 Vue 移动客户端；界面与当前桌面阅读器、登录方式差异较大，未复制代码。 |
| [bidabrain/weiboX](https://github.com/bidabrain/weiboX) | Android 客户端，仅比较访客访问思路；未采用其代码。 |
| [dataabc/weibo-crawler](https://github.com/dataabc/weibo-crawler) | 比较采集字段与登录需求，未引入 Python 采集服务。 |

## 实现边界

- 目标主页 `https://weibo.com/u/2645036510` 在访客浏览器中返回“前方有点拥堵，请登录后使用”，未取得贴文。频道可以先保存，采集必须等待有效的微博 Cookie。
- Cookie 和账号绑定一起写入 `.local/weibo-session.json`，该文件不进入 Git 或生产包。旧版的 `weibo-cookies.json` 与 `weibo-connection.json` 可由原绑定账号继续读取，重新保存连接时生成新格式。只有微博 AJAX 请求使用这些 Cookie。
- 每批读取一页，保留下一页位置；长文接口失败时保留已见正文并标记可能不完整。停止于所选时间边界或平台末页，不保证平台返回全部历史。
- 官方接口响应不属于稳定的第三方 API 契约。登录失效、限流、结构变化时提示错误并保留已有贴文、收藏和分页进度。
- 视频使用已保存媒体地址中的最高可用 MP4 画质；图片使用原图字段并通过账号隔离的同源代理展示。原帖互动数为采集时快照，按钮仅收藏、稍后读和已读，不在微博执行点赞、评论或转发。
- X 与微博共用贴文时间线、搜索和阅读状态；视频与贴文共用分类类型。重命名、合并、删除类型会同步作用于同名类型，删除前明确提醒并将博主移入未分类。

## 验证

单元测试覆盖 HTML 正文清理、原文保留、转发与媒体归一化、域名限制、分页及时间边界。隔离数据库集成测试覆盖缺少登录时保存频道、采集后展示、设置重置分页、账号隔离、媒体流范围转发、删除分类确认和采集失败保留内容。真实微博采集需有效 Cookie 后才能确认。
