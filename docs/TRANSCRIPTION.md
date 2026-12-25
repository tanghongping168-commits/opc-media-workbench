# 视频口播逐字稿

视频卡片的文案按钮打开提取面板，观看页右侧“逐字稿”提供同样功能。用户点击开始才创建任务；读取面板不会自动转写。优先尝试 B站可访问的字幕，没有合适字幕时识别完整音频；抖音通过可访问的播放音频转写。保留原始文本，不进行摘要或润色。平台字幕可能由平台自动生成，语音识别也会有错字，尤其是专有名词、配乐与多人同时说话。

## 本地运行

1. 安装 Python 3.10+ 和带安全补丁的 FFmpeg。Windows 可将已核验的 `ffmpeg.exe` 放入 `.local/transcription/tools`，其他平台使用同目录的 `ffmpeg` 或系统安装。`OPC_FFMPEG` 可以显式指定程序路径，优先于项目和系统安装。此处使用 FFmpeg 9.1 验收。[FFmpeg 发布说明](https://ffmpeg.org/download.html)
2. 在项目根目录运行 `npm run transcript:setup`。脚本在 `.local/transcription/runtime` 创建虚拟环境，安装 faster-whisper 和证书库，再下载固定版本的 large-v3-turbo 模型。权重约 1.62 GB。可在运行安装命令前设置 `OPC_TRANSCRIPTION_CACHE` 将权重放在容量更充足的磁盘，例如在 PowerShell 运行 `$env:OPC_TRANSCRIPTION_CACHE = Join-Path $env:LOCALAPPDATA 'OPCWorkbench\transcription-models'`。正常启动时 worker 使用配置中的绝对路径。
3. 设置脚本核对权重 SHA-256，并通过一次静音推理后才更新 `.local/transcription/config.json`。移动 Python、模型或项目后重新执行设置。启动 worker 和网页服务后即可使用。

目标机器如果无法下载大文件，可从联网机器取得同一固定版本后设置 `OPC_TRANSCRIPTION_MODEL_DIR` 指向完整模型目录。安装会检查 `model.bin`、配置、分词器和词表，并执行同样的哈希与推理检查。Python 依赖仍需从已配置的索引或本地包缓存安装。

默认 CPU int8、4 线程，减少与播放器争用显卡。启用 CUDA 时，将本机配置的 device/computeType 改为 cuda/int8_float16，并安装匹配的 cuBLAS/cuDNN 后验证完整推理。计算在本机执行，无需云端 API 密钥或按次 API 费用。

worker 用 FFmpeg 生成 16 kHz、16 位单声道 PCM WAV，识别脚本将其中的样本直接传给 faster-whisper。这也适用于 PyAV 19 环境。[上游兼容性说明](https://github.com/SYSTRAN/faster-whisper/issues/1589)

依赖复用 [faster-whisper](https://github.com/SYSTRAN/faster-whisper)（MIT）及其使用的 Whisper 模型；固定模型为 [mobiuslabsgmbh/faster-whisper-large-v3-turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo)，revision `0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf`。音频预处理复用系统 FFmpeg，没有自行实现语音识别模型。

按用户要求审阅并实际迁入 BiliNote 的转写适配和字幕选择代码，适配文件为 `scripts/vendor/bilinote_transcriber.py` 与 `src/server/vendor/bilinote-subtitles.ts`。上游提交、修改范围和 MIT 原始许可证保存在 `third_party/BiliNote/`。其他候选审阅见 TRANSCRIPTION_REUSE.md。

## 行为与限制

- 显示排队、检查字幕、获取音频、准备音频及识别进度，支持停止与失败后重试。关闭窗口、切换视频或刷新页面不取消后台任务。
- 相同视频的活动任务去重；已完成结果直接复用。逐字稿以 `ContentVersion.scope=video_transcript` 保存，时间段在 blocks 中，method/language 在 provenance 中；与文章正文版本隔离，不需要数据库迁移。
- 复制全文，导出 UTF-8 TXT/SRT。观看页点击时间点可跳到对应播放位置，文案面板不改变收藏/已看状态。
- 当前支持 B站和抖音已导入视频，2 小时以内、音频来源不超过 512MB。推荐临时预览不生成持久化结果。平台不给完整音频、要求登录或限制访问时，显示错误，不用标题或简介冒充逐字稿。
- 本地识别使用独立 `opc-transcripts` 队列，单并发，数据库会话 advisory lock 防止多个 worker 同时推理。3 小时处理时限；原来的同步与文章提取队列继续运行。
- 用户取消会中止下载/FFmpeg/Python。临时文件在任务 finally 中删除；异常退出遗留目录在 `.local/transcription/tmp`，确认没有活动提取任务后才可清理。
- 取消订阅移除独有视频时也停止对应转录；保存前重新检查用户、视频可见性和任务租约，已取消或已移除的视频不能写入结果。共享视频沿用原有保留规则。

## 接口

`GET /api/videos/:id/transcript` 返回已完成文本、时间段和最新任务状态；不会创建任务。`POST` 创建/复用后台任务，已有结果返回 cached=true。两者均验证登录、拥有者及视频状态，POST 沿用同源保护。停止使用 `POST /api/jobs/:id/cancel`。

## 发布复验

2026 年 11 月 28 日，固定版 large-v3-turbo 的 1.62 GB 权重核对 SHA-256 后存入本机专用缓存。FFmpeg 9.1 完成 7.87 秒合成中文音频的 M4A 解码，随后以 CPU int8 完整识别两句话并返回时间段。识别脚本本次运行约 18.5 秒。

## 此前功能验收

57 项单元、56 项隔离数据库集成检查及 lint/typecheck/build 通过。143 秒真实 B站视频独立完成本地识别并保存，识别输出的最后一段结束于 140.38 秒，共 76 段；相同视频在正式账号也完成真实转写。浏览器验证复制全文一致、TXT/SRT 下载、375px 手机布局、观看页时间点定位、默认读取不创建任务、重复点击复用、刷新继续及停止后重试。证据：`output/playwright/transcript-verification.json`。

没有人工标注参考稿，不能将测试结果称作准确率指标。快语速、配乐和 AI 专有名词的样本中确有错字，保留为机器原始识别结果，不用 LLM 静默改写。

实现文件：`transcript.ts` 契约、`transcripts.ts` 读写/排队、`transcript-subtitles.ts` 字幕读取、`transcription-worker.ts` 音频和识别任务、`scripts/transcribe.py` 本地模型适配、`video-transcript.tsx` 交互面板。
