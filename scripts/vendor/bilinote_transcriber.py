"""Adapted from BiliNote's WhisperTranscriber; see third_party/BiliNote for license.

Upstream: JefferyHcool/BiliNote@90940fde4d224d0f69ad99674f4af0a1ea52d3c4
backend/app/transcriber/whisper.py
Changes: offline model path, explicit CPU budget, caller-owned progress callbacks,
and errors propagated to the job runner instead of printing and returning None.
"""
from faster_whisper import WhisperModel


class WhisperTranscriber:
    def __init__(self, model_path, device="cpu", compute_type="int8", cpu_threads=4):
        self.model = WhisperModel(model_size_or_path=model_path, device=device,
            compute_type=compute_type, cpu_threads=cpu_threads, num_workers=1,
            local_files_only=True)

    def transcript(self, file_path, on_metadata, on_segment, **options):
        segments_raw, info = self.model.transcribe(file_path, **options)
        on_metadata({"language": info.language, "duration": info.duration})
        segments = []
        full_text = ""
        for seg in segments_raw:
            text = seg.text.strip()
            if not text:
                continue
            full_text += text + " "
            segment = {"start": seg.start, "end": seg.end, "text": text}
            segments.append(segment)
            on_segment(segment)
        return {"language": info.language, "full_text": full_text.strip(), "segments": segments}
