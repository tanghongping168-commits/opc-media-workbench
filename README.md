# OPC Media Workbench · 多平台自媒体订阅与口播逐字稿工作台

![License: All Rights Reserved](https://img.shields.io/badge/License-All%20Rights%20Reserved%20(Non--Open--Source)-d93025.svg) ![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js) ![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma-4169E1?logo=postgresql)

## 一、项目定位与核心痛点

平时关注 B站、抖音、YouTube、X、微博以及大量技术博客 RSS 时，信息分散在各个平台，算法推荐干扰严重，精彩视频的口播干货也难以沉淀与检索。

为此我独立设计并构建了 **OPC Media Workbench** —— 一套运行在浏览器中的私人全平台订阅阅读、本地原生播放与口播逐字稿工作台，把多源信息统一收敛到「阅读器 / 待看 / 资料库 / 设置」四个核心视图中。

## 二、核心功能与技术亮点

- **多平台统一订阅与分类树**：支持 B站、抖音、YouTube、X、微博及 RSS/Atom 订阅，提供“按来源 / 按类型”双视图切换、拖拽改分类、批量管理以及 30 分钟展开状态记忆。
- **独立同步状态与异常隔离**：右上角聚合所有博主同步进度与异常，列表上方仅展示当前所选博主的提示，避免无关报错干扰阅读；支持暂停订阅与可恢复的 365 天内容保留策略。
- **原生级观看体验与弹幕/评论**：左侧播放器与作者简介，右侧相关推荐、评论与播放列表；支持 B站真实弹幕开关、热门/最新评论游标翻页与推荐连播，移动端自动切换上下布局。
- **口播逐字稿提取与时间码跳转**：优先拉取平台字幕，无字幕时回退本地 `faster-whisper` 转写，结果持久化复用，支持复制、导出 TXT/SRT 及点击时间码精准跳转播放。
- **全文检索、待看筛选与专题资料库**：顶栏全局搜索可直达贴文、文章段落与逐字稿时间码；资料库支持单链抓取、正文/逐字稿摘录以及带原链与时间码的 Markdown 导出。
- **导入导出与安全边界**：支持 RSS OPML 及视频/贴文订阅 JSON 导入预览（上限 1000 条），内置 URL 安全抓取校验（`safe-fetch`）、账号隔离及 `better-auth` 会话鉴权。

## 三、系统架构与实现思路

```text
Browser (Next.js 16 App Router + React 19 + Tailwind CSS 4 + dnd-kit + motion)
        │
        ├── Web API & Auth Layer (better-auth + Zod Contract Validation)
        ├── PostgreSQL + Prisma 7 (Multi-source schema, cursor state, retention flags)
        └── Persistent Worker (pg-boss Queue)
                ├── Bilibili / Douyin / RSS Adapters (Playwright-core local browser bridge)
                ├── Article Extraction (@mozilla/readability + linkedom)
                └── Transcript Pipeline (Subtitle ranking + faster-whisper local fallback)
```

在工程设计上，我刻意将「分页入库与游标推进」放入同一数据库事务，确保进程重启后可断点衔接而不丢数据、不提前误判结束；同时采用构建目录隔离机制（`OPC_BUILD_DIR`）支持多环境并行验收。

## 四、本地运行与环境配置

**环境要求**：Node.js `>= 22.12`、PostgreSQL；如需抖音本地采集需安装 Edge 或 Chrome；口播本地转写需运行 `npm run transcript:setup`。

```powershell
# 1. 安装依赖并准备环境变量
npm ci
Copy-Item .env.example .env
# 按 .env.example 填写 DATABASE_URL、BETTER_AUTH_SECRET、OPC_ENCRYPTION_KEY 等配置

# 2. 初始化本地数据库并启动
npm run setup:local
npm run db:local
```

新开终端执行迁移、构建并启动 Web 服务与后台 Worker：

```powershell
npm run db:migrate:deploy
npm run setup:owner
npm run build
npm start

# 另开终端启动后台同步与正文提取任务
npm run worker
```

常用质量校验命令：`npm run lint`、`npm run test:unit`、`npm run test:integration`、`npm run typecheck`、`npm run test:release`。

## 五、效果展示

> *待补充界面截图（推荐补充：阅读器双视图主页、原生观看页+逐字稿联动、专题资料库导出页）。*

<!-- ![阅读器主页](docs/screenshots/reader-home.png) -->
<!-- ![观看页与口播逐字稿](docs/screenshots/watch-transcript.png) -->

---

## 版权与非开源声明（All Rights Reserved）

**Copyright © 2026 tanghongping168-commits. All Rights Reserved.**

本项目源码仅供**公开展示与个人作品集浏览**，**不构成任何形式的开源授权**。

- 未经作者书面授权，严禁任何个人或组织以任何形式对本项目代码、设计文档、规则资产及衍生内容进行复制、修改、商用、集成、外包交付或二次分发。
- 详情请参阅根目录 [`LICENSE`](LICENSE) 文件。
- 如需商业使用、技术交流或定制授权，请通过 GitHub 主页联系作者获取书面许可。
