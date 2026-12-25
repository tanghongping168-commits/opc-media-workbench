"""NDJSON progress/results for the worker. No audio or transcript is logged elsewhere."""
import argparse
import json
import sys
from transcription_audio import read_transcription_audio
from vendor.bilinote_transcriber import WhisperTranscriber

sys.stdout.reconfigure(encoding="utf-8")
parser = argparse.ArgumentParser()
parser.add_argument("audio", help="16 kHz mono PCM WAV produced by the worker")
parser.add_argument("--model", required=True)
parser.add_argument("--device", default="cpu")
parser.add_argument("--compute-type", default="int8")
args = parser.parse_args()

def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)

transcriber = WhisperTranscriber(args.model, device=args.device, compute_type=args.compute_type)
transcriber.transcript(read_transcription_audio(args.audio), on_metadata=emit, on_segment=emit,
    beam_size=5, vad_filter=True, condition_on_previous_text=False,
    initial_prompt="以下是视频中的原始口播内容，请保留原话。")
emit({"done": True})
