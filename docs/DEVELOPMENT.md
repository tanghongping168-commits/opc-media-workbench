# 订阅阅读器开发文档

更新：2026-10-14。以 `SPEC.md` 为范围依据，不继续旧 M0–M5 工作台路线。

口播逐字稿的安装、接口、任务/存储及限制见 `TRANSCRIPTION.md`，开源项目源码审阅和实际迁移清单见 `TRANSCRIPTION_REUSE.md`；BiliNote 原始许可证在 `third_party/BiliNote/`。

## 技术与复用

| 能力 | 采用方案 | 本项目负责的部分 |
|---|---|---|
| Web 与路由 | Next.js / React / TypeScript | 阅读器、用户路由及接口 |
| UI | 指定的 Cruip Open 视觉与素材；Radix/shadcn 控件 | 面向阅读器的布局及状态；保留来源署名 |
| 动画 | Motion、系统减少动画偏好 | 切换与弹窗时机；允许关闭 |
| 登录 | Better Auth | 本地单用户初始化与服务端拥有者隔离 |
| 数据与任务 | PostgreSQL、Prisma、pg-boss/outbox | 幂等入库、租约 fencing、断点与取消 |
| RSS | rss-parser | 规范化、去重、来源关联与更新 |
| 文章正文 | Mozilla Readability、linkedom | 受限网络请求、正文版本、提取任务 |
| B站请求 | MIT BiliCommentBot 小型签名适配 | 完整分页、去重、续传、错误及频率控制 |
| 视频播放 | HTML video、dash.js | 站内播放及资源释放；实际画质受平台返回与权限限制 |

不要自行重写认证、弹窗焦点管理、RSS XML 解析、正文算法或视频播放器。平台适配按真实返回值实现；上游源码只复制必要部分，固定提交与许可见 `third-party/`。

## 代码入口

- `src/components/shell/`：两项导航、搜索、主题与退出。
- `src/components/features/bilibili-reader.tsx`：文章/视频切换、视频列表和站内播放器。
- `subscription-manager.tsx`、`bilibili-settings.tsx`：阅读器内订阅对话框及增删改查。
- `article-feed.tsx`、`reader.tsx`：文章列表与正文。
- `time-range.tsx`、`src/contracts/retention.ts`：列表时间按钮、订阅获取范围及统一参数。
- `src/server/retention.ts`：查询保留条件、时间过滤与后台过期处理。
- `video-subscription-tree.tsx`：两种分类树、dnd-kit 拖动、确认弹窗和键盘替代入口。
- `use-folder-expansion.ts` / `lib/folder-expansion.ts`：文件夹默认收起；localStorage 的 `opc:video-folder-expansion` 按平台/类型分支存储绝对到期时间（手动展开后 30 分钟）。`useSyncExternalStore` 同步同页及跨标签页，定时器和 focus/visibilitychange 检查到期，SSR 快照为收起。读取、渲染、切换视图和拖动临时展开都不续期；写入时清除过期/无效记录。存储失败降级为当前页面内存。
- `video-category-picker.tsx`、`platform-icon.tsx`：复用的类型下拉/新建弹窗和平台图标。
- `sync-feedback.tsx`：独立同步状态 Dialog 与当前博主状态；复用 `/api/sources` 和已有重试/平台管理。
- `workspace.tsx`：阅读器和外观设置入口。
- `src/app/api/{bilibili,sources,videos,articles,items,jobs}/`：阅读器 API。
- `src/server/adapters/`：RSS、B站、正文适配；`ingest.ts` 处理入库去重。
- `src/server/jobs.ts`、`worker/index.ts`：只执行 `source.sync` 与 `content.extract`。

## 数据与执行

保留 `Source`、`ContentItem`、`ItemSource`、`ItemState`、`ContentVersion`、`JobRun` 等模型。读取/修改从会话获取 ownerId。取消视频订阅在 collection 锁内标记独有视频 deletedAt 并清空收藏、稍后看与观看状态，随后删除来源关联；被其他视频订阅共享的条目保留。RSS 取消仍保留文章。显式重新订阅后，ingest 可清空视频删除标记，以未读/未收藏状态恢复。

B站 cursor 保存 UID、已导入数、平台总数、上一页末尾 aid、历史完成标记、最近游标和 generation。每页单独执行，内容、游标与下一页 outbox 同事务提交。上一页末条 `param` 用作下一页 `aid`；接口 `pn` 实测无效。短页仍遵循 `has_next`，不以条数或“没有新增”终止历史导入。

RSS 定时同步直接走来源，不调用已移除的规则模块；无旧规则限额。提取任务只处理文章。后台启动和分发时取消旧类型 queued/running 任务并递增 fencingToken，使旧租约不能提交；认领和恢复也限制为两个阅读器任务类型。

### 时间范围与收藏保留

迁移 `20261013161000_reader_retention` 增加 `Source.historyDays`（默认 365）、`ContentItem.expiredAt` 及拥有者/过期/发布时间索引。只做增量迁移，不重建用户数据库。

`ingest` 跳过获取范围以外的新内容，未知发布日期保留；已有收藏仍可更新元数据与来源关联。B站改变范围后清空历史游标并增加 generation，避免旧任务覆盖新扫描。缩短范围不删除之前已导入的一年以内内容。

`activeContentWhere()` 统一约束列表、搜索、详情和正文提取：未删除、未过期，并且日期未知、发布时间在近 365 天内或已收藏。`timeRangeWhere()` 负责当前显示范围，收藏视图忽略此条件。`days=all` 仍遵守保留规则，不能重新显示过期未收藏内容。

worker 启动及之后每小时调用 `expireUnsavedContent()`；仅标记严格早于截止时间的未收藏内容。清理和状态修改使用同一拥有者级 `collection` advisory lock。保存时清空 expiredAt；取消收藏时若已超过 365 天，立即设置 expiredAt。查询条件覆盖两次清理之间的间隔。保留元数据及历史状态，不承诺硬删除或磁盘空间回收。

### 来源与自定义类型

`Source.type` 是自动识别的平台，`Source.folder` 作为现有的视频博主类型名称使用，RSS 仍独立使用自己的 folder。迁移 `20261013180000_video_categories` 建立 `VideoCategory`（ownerId + name 唯一），将历史视频来源的分组回填为类型，不改动来源归属。空类型也能持久化。来源新增/编辑在同一事务内 upsert 类型，防止界面缓存成为唯一分类记录。

`GET /api/video-categories` 返回拥有者的类型、兼容已有来源分组及默认未分类，不包含 RSS 类型。`POST` 校验、去空格并按拥有者去重。拖动后先显示本地确认状态，不调用更新接口；确认时 PATCH 来源的 folder 和 expectedFolder。服务端持有 collection 锁并校验原类型，变化时返回 409 CATEGORY_CHANGED，防止旧弹窗覆盖别处修改。类型变更不改平台、不重新采集、不重写视频或个人状态；视频查询通过来源关联使用新类型。

拖动复用 `@dnd-kit/core` 6.3.1，PointerSensor 移动 8px 后启用，手柄单独关闭触屏滚动；支持 KeyboardSensor 和独立“修改类型”按钮。来源视图的跨平台目标禁用，类型视图允许不同平台共享类型。框外放下取消。模式使用浏览器 storage + useSyncExternalStore，桌面和手机显示一致。平台图标从 Simple Icons 固定版本复制，CC0 及提交记录在 `third-party/simple-icons/`。

## 接口

分类管理新增 `POST /api/video-categories/manage`，action 为 rename/delete/merge/reorder/moveCreators；危险操作要求 confirmed=true。position 迁移为分类保存顺序。未分类禁止删除/重命名，删除自定义类移动博主至未分类，合并移动博主后移除原类；不修改 RSS 分组。reorder 校验当前完整分类集合，批量移动校验所有博主归属，任何异常回滚事务。

`GET /api/sources/:id` 返回取消预览（将移除视频、收藏、共享数量），视频 DELETE 要求 confirmed=true。同步任务在释放 collection 锁后取消并递增 fencingToken，遵循 worker 的 JobRun → collection 锁顺序，避免反向锁死；即使此前页面已抓取，worker 提交时也会因来源已删除而拒绝入库。删除标记使内容从列表、收藏、搜索、详情及播放接口同时失效，底层元数据暂留。

| 接口 | 用途 |
|---|---|
| `GET/POST /api/video-categories` | 读取/新建跨视频平台共用的博主类型，按拥有者隔离 |
| `POST /api/bilibili/subscriptions` | 添加主页/UID，historyDays 可选 7/30/90/180/365，默认 365 |
| `GET/POST /api/sources` | 获取/添加 RSS 来源，支持同一 historyDays 参数 |
| `PATCH/DELETE /api/sources/:id` | 编辑获取范围、名称等，暂停、启用、取消订阅 |
| `POST /api/sources/:id/sync` | 手动同步 |
| `GET /api/videos` | 36 条/页，博主/分组/状态/搜索/排序；days=7/30/90/180/365/all，默认 365 |
| `GET /api/articles` | 30 条/页，来源/分组/状态/搜索；同一 days 参数 |
| `GET /api/items/:id` | 内容及正文版本 |
| `PATCH /api/items/:id/state` | 收藏、稍后看/读、已看/已读 |
| `POST /api/items/:id/extract` | 文章正文提取 |
| `GET /api/jobs/:id` | 阅读器任务进度 |
| `GET /api/search` | 当前用户的文章与视频搜索 |
| `GET/PATCH /api/preferences` | 阅读器外观偏好 |

## 改动边界与恢复

旧功能 UI、服务、执行器、路由和专用测试已移出运行目录；其 API 返回 404。数据库历史模型与迁移暂保留，不为清理代码删除真实记录。旧源码归档在 `.local/reader-only-retirement-20261013/`，其中 `source-before-retirement.zip` 是裁剪前快照。它只供本地恢复参考，不参与构建或测试，不包含 `.env`。

未来恢复某项功能应先明确用户需求，再做独立迁移与适配；不要把旧源码一次性放回导航。`.local`、`output` 不参与 TypeScript 构建，Vitest 只发现 `tests/**/*.test.{ts,tsx}`。

## 本地验收

同步反馈通过明确选择的 `sourceId` 获取当前博主，不按全体来源渲染内容区横幅。`needsSyncAttention` 仅包括 active、lastError 且无 activeJob 的来源；正在重试显示进行中，暂停的历史异常不计数。独立窗口复用同一轮询数据，支持范围切换、重试及平台管理，不增加状态存储或后台任务类型。关闭返回同步入口焦点，跳往订阅管理时避免抢回新弹窗焦点。

本轮浏览器验收在 3001 隔离库构造异常、进行中、暂停来源，确认无关博主不出现横幅、当前博主提示仅含自身、集中窗口详情/范围/查看博主/管理跳转、重试失败反馈与真实排队刷新、解决后移出待处理、375px 手机和 Esc 焦点。临时响应模拟只用于重试失败及已恢复状态，不计作平台修复。夹具验收后清除；证据 `output/playwright/sync-feedback-verification.json`。

按 README 启动数据库、Web 与 worker。运行 lint、unit、integration 和生产 build。集成 runner 只创建专属 `opc_test_*` 数据库；通过后清理，失败保留诊断。浏览器使用独立 3001 验收库测试暂停/启用和个人状态，不修改 3000 用户设置。

每次修改订阅流程检查：添加去重、短页续传、失败断点、暂停拒绝同步、取消视频订阅移除视频及状态、显式重订阅重新导入、跨用户不可读，以及桌面/手机弹窗。分类删除与取消订阅需分别验证；前者保留视频。UI 小改用实际浏览器验证。

当前检查为 28 项单元、41 项数据库集成测试。分类管理与取消新增检查覆盖命名/合并/删除/排序/批量移动、跨用户及 RSS 隔离、确认要求、收藏移除、任务租约失效、共享条目保护和重新订阅。平台夹具不代表真实线上全量采集成功。浏览器记录见 `output/playwright/management-verification.json`；危险修改只使用隔离验收库。

## 平台限制

接口或风控可能变化；错误必须可见并保留缓存。公开投稿总数不一定等于当前可见列表。B站 iframe 的第三方日志与平台错误不由本项目控制。RSS 通常只提供近期条目；“全部历史投稿”仅是 B站分页流程，不应宣传成任意 RSS 的全站历史抓取。备份/恢复脚本保留，但恢复演练尚未作为本轮完成项验收。
