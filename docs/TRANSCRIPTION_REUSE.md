# 逐字稿开源项目审阅与复用

审阅日期：2026-10-14。针对“订阅视频的原始口播逐字稿”，核对源码、依赖与许可证；项目宣传和星数不作为当前系统的实测效果。

| 项目 | 审阅结论 | 本轮处理 |
|---|---|---|
| [BiliNote](https://github.com/JefferyHcool/BiliNote) | MIT；多平台视频到转写/笔记的成品。实际本地转写仍调用 faster-whisper，没有因成品项目而更换识别算法。应用依赖日志、事件、数据库等，整套接入会带入用户已移除的笔记/LLM 模块。 | 直接改编迁入 WhisperTranscriber 核心和字幕选择函数，保留许可证。现有账号、任务、收藏和播放器继续承载结果。 |
| [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner) | GPL-3.0；较完整的字幕工作台，含分块、转写、字幕断句、校正/翻译与合成，桌面/CLI 路线。LLM 校正可能改变原始逐字稿，免费网络引擎不代表有长期服务承诺。 | 审阅 ASR/分块与 CLI 配置；本轮不将 GPL 源码直接混入项目。未来若需要专业字幕制作，可评估独立 CLI 集成。 |
| [FunASR](https://github.com/modelscope/FunASR) | 工具箱 MIT，模型权重许可证需单独查看。包含中文/方言候选模型，但不同模型的时间戳/对齐能力不同，不可把单一模型能力泛化给全部后端。Python/PyTorch 运行环境与当前轻量转写环境不同。 | 保留为中文识别对比候选，未以未经测试的准确率替换当前服务。 |
| [WhisperX](https://github.com/m-bain/whisperX) | BSD-2-Clause；在识别之外提供强制对齐、词级时间戳和说话人处理。额外依赖模型，不等于必然提高原始文字准确率。 | 当前只需句段定位，暂不增加对齐/说话人整套运行时。 |
| [KrillinAI / OpenCreator](https://github.com/krillinai/KrillinAI) | 原项目地址当前指向更广的创作者工作区，视频翻译/配音/创作等远大于逐字稿需求。 | 对照产品边界，不整体迁入。 |

## 实际迁入的代码

BiliNote 审阅提交 `90940fde4d224d0f69ad99674f4af0a1ea52d3c4`：

1. `backend/app/transcriber/whisper.py` 的模型初始化、segment 提取与返回结构 → `scripts/vendor/bilinote_transcriber.py`。去掉上游的应用级装饰器、logger、事件依赖；增加离线模型、进度回调和错误上抛。由 `scripts/transcribe.py` 实际调用，非仅存一份未使用代码。
2. `backend/app/downloaders/bilibili_subtitle.py::_pick` → `src/server/vendor/bilinote-subtitles.ts`。保留人工中文优先于 AI 中文的排序，适配为候选轨道列表；OPC 的 URL 白名单/响应校验负责下载安全。

版权、原始许可证及具体改动见 `third_party/BiliNote/`。没有复制 Pro 服务、推广、LLM 提示词、自动总结或用户不需要的整个笔记系统。

## 效果验收边界

采用更大的 large-v3-turbo 模型是识别模型升级；迁入 BiliNote 是应用流程复用，两者分开记录。真实音频的全文、最后时间段、耗时、界面复制/导出与跳转在 `output/playwright/transcript-verification.json` 留证。当前无人工标注参考稿，不能宣称达到某个准确率或优于所有候选。快语速、背景音乐和专有名词仍需核查。
