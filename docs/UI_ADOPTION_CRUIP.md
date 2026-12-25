# Cruip Open 模板接入记录

## 当前范围（2026-10-13）

产品已裁剪为订阅阅读器：主导航只保留阅读器、设置；添加与管理订阅在阅读器的“添加博主”对话框中完成。文章/视频切换、时间筛选、桌面正文、手机独立正文及平台官方播放器沿用模板视觉。下文是**初次模板接入的历史记录**，其中 Dashboard、笔记、模型设置等业务入口和旧测试数量不代表当前能力；这些功能已移除。

本轮实际浏览器检查：1440×1000 阅读器显示时间按钮，默认近 1 年；375×812 页面无横向溢出，订阅对话框宽 341px、高 778px，内容可纵向滚动；关闭对话框后焦点回到“添加博主”。当前测试数量与能力边界以 `IMPLEMENTATION_STATUS.md` 为准。视频播放通过官方 iframe，未将平台播放器的 UI 改为本项目自定义控件。

## 初次接入记录

2026-10-13。用户指定 [cruip/open-react-template](https://github.com/cruip/open-react-template)，固定使用 commit `9da36763df216be7840f3c063edcdcaf7862401e`。这份记录覆盖旧 UI 文档中与配色、默认主题、模板选择冲突的内容。

## 实际接入

| 上游部分 | 本地入口 | 接入方式 |
|---|---|---|
| utility-patterns.css | src/styles/cruip-utilities.css | 原样保留基础按钮、表单 utility；使用已有 Tailwind 4 |
| header.tsx | src/components/shell/shell.tsx；globals.css | 复用 56px 顶栏、16px 圆角、透明灰色表面与蒙版渐变边框；替换为工作台搜索、记录、主题操作 |
| hero-home.tsx | Dashboard；ui/button.tsx；globals.css | 复用 indigo-600 → indigo-500 按钮、内高光、背景尺寸 hover、渐变标题 |
| workflows.tsx；spotlight.tsx | src/components/cruip/spotlight.tsx | 保留卡片的边框壳、内层、双层光晕；用局部 pointer 事件替换全局鼠标监听；链接接真实业务模块 |
| page-illustration.svg；workflow-01/02/03.png | public/cruip | 直接使用上游素材。工作流图作为装饰；没有用图片冒充功能界面 |
| Nacelle 字体 | public/fonts | 使用上游随仓库提供的 regular/semibold；中文使用系统字体回退，无运行时字体下载 |

首页统计直接读取 `/api/dashboard`。全局搜索、来源、阅读、笔记、任务、复习和模型设置保持现有 API。没有迁入官网视频、评价、注册流程、营销数据或演示登录。

## 应用场景适配

上游是深色官网模板，没有完整后台导航、编辑器或业务表单组件。折叠菜单、抽屉、对话框和 Tabs 继续使用已有 Radix/shadcn 语义组件，统一套用 Cruip 的视觉规则。不会声称这些组件来自 Cruip。

默认深色；已有浏览器的主题选择继续保留。浅色是 OPC 的扩展。标题改成适合工作台的 28px，首页主标题桌面 40px、手机 28px；上游官网的 56px 大标题没有强行放进所有表单。插图裁剪以缩小首页卡片高度。正文区保留阅读宽度设置。

页面切换使用 Motion 的 200ms 小幅淡入；弹窗约 180ms；Tabs 约 180ms；导航选中背景使用可打断的 spring。系统 `prefers-reduced-motion` 或设置中的“关闭动态效果”均会关闭移动、渐变标题和鼠标光晕。产品内选择保存在当前浏览器。

## 检查记录

采用 clone-ui 的 A–E 检查流程，原始截图、DOM、计算样式和适配映射保存在被 Git 忽略的 `.clone-ui/`。应用截图保存在 `output/playwright/`。

- A：检查资产路径、真实统计数据和复用来源；没有虚构学习量、营收或模板评价。
- B：16 项共享样式检查通过，差异为 0；覆盖共享颜色、按钮渐变、顶栏与卡片圆角。CSS 编译器把 OKLCH 转成 Lab 时，先在同一浏览器归一化为 RGBA 再比较。字体、业务布局、控件高度等明确适配项不冒充逐像素一致。
- C：桌面 1440、平板 768、手机 375 检查；首页 375 宽时文档宽度也是 375。检查手机菜单关闭、主题切换、搜索打开真实笔记和 DeepSeek/方舟预设切换。
- D：独立审阅指出全局 reset 覆盖 Tailwind 间距/字体、手机搜索及记录按钮点击区域、浅色占位文字对比度、抽屉关闭动画；均在本轮修复。浏览器确认进出场分别触发对应动画，手机顶栏按钮至少 44px 高。另修复嵌套 main 和按钮 12px/8px 圆角偏差。未进行第二次独立审阅，修复由实施者重新检查。
- E：报告在 `.clone-ui/verification-report.md`，六条教训在 `.clone-ui/lessons.md`，分别记录 CSS 层级、点击区域、占位文字、抽屉动画、颜色归一化和组件语义。这次交付是模板组件适配，不是官网逐像素复刻。

浏览器还确认“关闭动态效果”刷新后保留，标题动画时长为 0，光晕隐藏；恢复“跟随系统偏好”后，模拟系统减少动效也得到相同结果。20 项单元测试、26 项 PostgreSQL 集成测试、ESLint 与最终生产构建通过。未配置服务密钥，因此不把协议测试计作真实模型生成成功。

主要修改路径：`src/app/globals.css`、`src/components/shell/shell.tsx`、`src/components/ui/button.tsx`、`src/components/ui/sidebar.tsx`、`src/components/ui/sheet.tsx`、`src/components/providers.tsx`、`src/components/features/workspace.tsx`、`shared.tsx`、`model-settings.tsx` 以及工作区路由和登录页。新增 `src/components/cruip/spotlight.tsx`、`src/styles/cruip-utilities.css`、`public/cruip/`、`public/fonts/`、`third-party/cruip-open/`。`.clone-ui/` 的来源采集与计划文件被 Git 忽略，保留在本地；`tokens.json`、`assets.json`、`embeds.json`、`section-map.json` 与 `section-evidence.json` 可用于后续对照。实际应用截图在 `output/playwright/`。

所有页面共用新样式和导航。复杂业务界面的进一步布局精修、完整键盘/无障碍审计、性能预算和 M4/M5 功能验收仍是后续产品工作，不能由模板接入替代。

## 来源与许可

`third-party/cruip-open/UPSTREAM_README.md` 保留上游原文，`NOTICE.md` 记录固定版本、实际复制文件和改动。上游 README 标注 GPL，并链接 GNU GPL 页面；仓库没有独立 LICENSE 文件，也没有明确版本号。不能把它登记为 MIT。分发派生源码前应按上游实际条款处理。
