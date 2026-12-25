# OPC 个人工作台上线审阅

日期为 2026 年 11 月 28 日。修复后的候选包 `.next-release-followup` 通过了本机单用户核心功能验收，已设为本地工作台的默认构建。公网发布需要在目标环境验收。

审阅覆盖应用入口、认证和用户隔离、平台凭据、外部请求与媒体处理、数据库迁移、备份恢复、队列、依赖和构建产物。运行验证使用临时 PostgreSQL 实例、合成数据和独立的凭据目录。

## 高风险问题

| 编号 | 发现与影响 | 修复与证据 |
| --- | --- | --- |
| 01 | 历史启动记录指向仍含 `.env` 的 Next.js 16.4.0 构建。另有构建输出带入 `.local` 里的平台连接文件。分发这些包会一并交出认证、数据库或平台凭据。 | 修正文件追踪排除规则，并在产物生成末尾移除私有目录和环境文件。启动器核对锁文件指纹、打包版本和私有文件。已清理审阅中发现的生成副本并切换默认构建。[打包脚本](../scripts/prepare-standalone.mjs#L5) · [启动验证](../scripts/release-build.mjs#L44) |
| 02 | 初检的 npm 审计标记 12 项包级告警，涉及 Next.js 和 Prisma、ESLint 的依赖链。默认嵌入式 PostgreSQL 18.4 早于 11 月安全修复。 | Next.js 升至 16.4.6，Better Auth 升至 1.7.28，嵌入式 PostgreSQL 升至 18.7。Prisma 保持 7.10.1 并定向更新 Effect。ESLint 的依赖链升级到修复版本。锁文件复审结果为 0。[依赖声明](../package.json#L10) · [Next.js 安全公告](https://nextjs.org/blog/november-2026-security-release) · [Better Auth 版本说明](https://github.com/better-auth/better-auth/releases/tag/v1.7.28) · [PostgreSQL 18.7 安全公告](https://www.postgresql.org/about/news/postgresql-187-1712-1616-1520-1425-and-19-rc-2-released-3442/) |
| 03 | X 采集环境的 Certifi、Soup Sieve 和 pip 命中公开漏洞。逐字稿的旧安装方式会直接修改调用者的 Python 环境。 | 更新 X 的实际虚拟环境，并将逐字稿安装改为项目专用环境。两个隔离环境的已安装包均通过 `pip-audit` 复查。[X 依赖](../scripts/x-requirements.txt) · [逐字稿设置](../scripts/setup-transcription.py#L13) · [Certifi 公告](https://github.com/certifi/python-certifi/security/advisories/GHSA-6q48-6c7w-9gw2) · [Soup Sieve 公告](https://github.com/facelessuser/soupsieve/security/advisories/GHSA-mmhr-3c5m-f64f) |

## 中风险与运行可靠性问题

| 编号 | 发现与影响 | 修复与证据 |
| --- | --- | --- |
| 04 | 缺少来源的写请求可进入业务处理。认证库默认接受转发 IP 头，直连时无法区分可信代理与客户端输入。登录表单在前端脚本尚未加载时会按默认 GET 提交。 | 写接口要求与认证地址一致的 `Origin`。默认忽略请求提供的转发 IP，只在显式启用可信代理时接受代理覆盖的专用头。登录表单使用 POST，空体的退出操作也能正常处理。禁止把登录和会话响应写入缓存。[请求防护](../src/server/request-security.ts#L15) · [认证配置](../src/server/auth-configuration.ts#L15) · [登录表单](../src/app/login/form.tsx#L31) |
| 05 | 微博 Cookie 与账号归属分别写入两个文件，并发首次连接可能错配。验收服务原本使用实际运行目录。 | 新连接以同一个原子文件记录归属和 Cookie。已有绑定仍可读取。验收 Web 和 worker 使用独立状态目录，隔离平台凭据和缓存。[微博会话](../src/server/weibo-session.ts#L47) · [运行目录](../src/server/local-state.ts) |
| 06 | 队列投递与 outbox 确认跨事务。进程在消费消息后、认领任务前退出时，业务记录可能永久显示排队。 | 在同一数据库事务内写入队列消息和确认记录，定期补投没有活跃消息的排队任务。冒烟检查验证了一次真实补投和消费。[worker](../worker/index.ts#L32) |
| 07 | 本地逐字稿用 FFmpeg 自动探测远程下载的输入，接受了产品不需要的其他容器格式。 | 将输入限制到支持的 MP4/M4A 容器，并关闭外部媒体引用。通过合成 M4A 验证了实际 FFmpeg 参数及 WAV 输出。[音频预处理](../src/server/transcription-worker.ts#L103) |
| 08 | 数据库存储的无时区时间戳使用 UTC。数据库使用上海时区时，直接用服务器当前时间进行比较会导致队列积压误报。恢复流程也可能漏掉仍有效的复习会话。 | 健康检查按 UTC 比较任务时间，恢复事务统一使用 UTC。通过上海时区的即时入队、过期任务和恢复会话失效检查。[健康检查](../scripts/check-runtime.ts) · [恢复事务](../scripts/backup-core.ts#L393) |
| 09 | 本机 PATH 上的 FFmpeg 8.1 早于上游公布的安全修复版本。 | 校验 Windows 发行包 SHA-256 后，在项目私有工具目录安装 FFmpeg 9.1。逐字稿 worker 优先使用项目版本，通过了合成 M4A 解码验证。[FFmpeg 安全公告](https://ffmpeg.org/security.html) · [Windows 发行包](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) |
| 10 | 逐字稿模型缺少权重文件。补齐权重后，faster-whisper 1.2.1 仍会向 PyAV 19 传入已经移除的参数，推理在解码时中断。 | 恢复固定版本的 1.62 GB 权重并校验 SHA-256。将 FFmpeg 标准化的 PCM 音频直接传入识别库，保留当前 PyAV 版本。设置脚本在推理成功后才切换配置。[音频读取](../scripts/transcription_audio.py) · [上游兼容性问题](https://github.com/SYSTRAN/faster-whisper/issues/1589) |

已有的保护也纳入了复查。RSS 和文章请求限制协议、地址、重定向、时长和解压后的大小。平台请求跨来源跳转时移除凭据。媒体路由检查会话与资源归属，使用受限来源和专用响应头。正文以转义后的文本渲染，未使用远程 HTML 直接注入阅读区。[外部请求](../src/server/extraction/safe-fetch.ts) · [媒体转发](../src/server/media-stream.ts)

## 本轮验证

- Node.js 24.22.3、PostgreSQL 18.7。13 条数据库迁移全部应用成功。100 项单元测试和 69 项隔离数据库集成测试通过。
- ESLint、TypeScript、Next.js 生产构建通过。启动器拒绝历史包，候选包具备锁文件指纹和干净的文件清单。未使用的 Next.js 图片优化接口返回 404，静态图片正常加载。
- 生产冒烟覆盖登录、Cookie、正文状态、退出后的会话失效、同源请求校验、状态目录隔离和 worker 补投。浏览器实际验证登录、文章列表、正文和退出。
- 临时证书和回环代理下验证了安全会话 Cookie、代理覆盖客户端地址、跨站写入拦截及第 6 次登录返回 429。可信代理模式拒绝 Web 启动器监听非回环地址。
- Web 候选包切换与回滚均使用实际生产产物。回退到上一包后重新跑通生产冒烟，复查后选回新候选包。健康检查在 worker 缺失时返回失败，启动后恢复，并能检查普通队列任务逾期和失败计数。
- 在隔离 PostgreSQL 上完成 81 张表的一致性备份和恢复。恢复到新库后核对了测试文章及正文，并复验已有复习会话按 UTC 失效。
- npm 锁文件、X 虚拟环境和新逐字稿虚拟环境的审计均报告 0 个已知漏洞。
- 逐字稿使用项目内 FFmpeg 9.1 将 7.87 秒合成中文音频转为标准 WAV，固定模型以 CPU int8 完整识别两句话。离线导入拒绝缺文件的快照，并保留原配置。

## 目标环境仍需验收的项目

- 公网发布前需要在指定主机验证 HTTPS 反向代理、访问限流、进程守护、监控告警、实际恢复和容量。当前代码适用单机单 Web 实例，播放令牌与预览仍保存在进程中。
- 第三方账号下的采集、扫码、播放器和视频转写需要在目标环境验证。此次发布验收使用测试账号和合成数据。
- 当前工作区没有可用于回滚的 Git 提交基线。CI 工作流已配置，远端执行结果仍待首次推送。
- 如果曾经分发带私有文件的历史包，分发方需要撤销对应的平台会话并轮换受影响凭据。

目标主机的配置与发布流程见[部署说明](DEPLOYMENT.md)。
