# BiliNote code reuse

Upstream: https://github.com/JefferyHcool/BiliNote

Reviewed commit: `90940fde4d224d0f69ad99674f4af0a1ea52d3c4`.

Adapted source:

- `backend/app/transcriber/whisper.py` → `scripts/vendor/bilinote_transcriber.py`. Retains model initialization, per-segment extraction and transcript result structure. Removed BiliNote's app events/loggers/decorators, automatic cache deletion/download and application-specific models; added streaming progress callbacks, explicit local model paths and propagated errors.
- `backend/app/downloaders/bilibili_subtitle.py::_pick` → `src/server/vendor/bilinote-subtitles.ts`. Ported manual-Chinese/AI-Chinese/other priority to TypeScript and returns ranked tracks. The surrounding network fetching and URL validation belongs to OPC.

Unmodified upstream license is retained in LICENSE. We use the open-source repository; no BiliNote Pro service, account, advertising, note generation or unrelated app modules are integrated.
