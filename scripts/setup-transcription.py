"""Download the pinned local speech model and record the Python runtime for the worker."""
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import venv
import wave

if sys.version_info < (3, 10):
    raise SystemExit("Python 3.10+ is required for the transcription runtime.")

root = pathlib.Path(__file__).resolve().parent.parent
directory = pathlib.Path(os.environ.get("OPC_STATE_DIR", root / ".local")).resolve() / "transcription"
runtime = directory / "runtime"
runtime_python = runtime / ("Scripts/python.exe" if os.name == "nt" else "bin/python")

# Keep inference packages and the installer out of the caller's system Python.
if pathlib.Path(sys.prefix).resolve() != runtime:
    if not runtime_python.is_file():
        venv.EnvBuilder(with_pip=True).create(runtime)
    subprocess.run([runtime_python, "-m", "pip", "install", "--upgrade", "pip>=26.3",
                    "--requirement", root / "scripts" / "transcription-requirements.txt"], check=True)
    subprocess.run([runtime_python, pathlib.Path(__file__).resolve()], check=True)
    raise SystemExit(0)

# Standard HTTPS downloads are more reliable on Windows networks without Xet support.
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "60")
from huggingface_hub import snapshot_download
from transcription_audio import read_transcription_audio
from vendor.bilinote_transcriber import WhisperTranscriber

revision = "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf"
weight_sha256 = "e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da"
model_files = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.json"]
cache = os.environ.get("OPC_TRANSCRIPTION_CACHE")
manual_snapshot = os.environ.get("OPC_TRANSCRIPTION_MODEL_DIR")
model = pathlib.Path(manual_snapshot).resolve() if manual_snapshot else None
if model is None and not cache:
    try:
        existing = json.loads((directory / "config.json").read_text(encoding="utf-8"))
        candidate = pathlib.Path(existing["model"])
        if existing["revision"] == revision and all((candidate / name).is_file() for name in model_files):
            model = candidate
    except (OSError, ValueError, KeyError, TypeError):
        pass
if model is None:
    model = pathlib.Path(snapshot_download("mobiuslabsgmbh/faster-whisper-large-v3-turbo",
                                          revision=revision, allow_patterns=model_files,
                                          cache_dir=cache, token=False, max_workers=2))
missing_files = [name for name in model_files if not (model / name).is_file()]
if missing_files:
    raise SystemExit("The pinned speech model snapshot is missing: " + ", ".join(missing_files))

checksum = hashlib.sha256()
with (model / "model.bin").open("rb") as weights:
    for chunk in iter(lambda: weights.read(8 * 1024 * 1024), b""):
        checksum.update(chunk)
if checksum.hexdigest() != weight_sha256:
    raise SystemExit("The local speech model does not match the pinned SHA-256 checksum.")

with tempfile.TemporaryDirectory(prefix="opc-asr-check-") as check_directory:
    audio = pathlib.Path(check_directory) / "silence.wav"
    with wave.open(str(audio), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(16000)
        output.writeframes(b"\x00" * 32000)
    # A model can load despite missing preprocessing/CUDA libraries: test inference too.
    transcriber = WhisperTranscriber(str(model))
    transcriber.transcript(read_transcription_audio(audio), lambda _: None, lambda _: None,
                           language="zh", beam_size=1, vad_filter=False)
directory.mkdir(parents=True, exist_ok=True)
with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=directory,
                                 prefix="config-", suffix=".tmp", delete=False) as output:
    pending_config = pathlib.Path(output.name)
    json.dump({"python": sys.executable, "model": str(model),
               "device": "cpu", "computeType": "int8", "revision": revision,
               "modelName": "faster-whisper-large-v3-turbo"}, output)
try:
    pending_config.replace(directory / "config.json")
finally:
    pending_config.unlink(missing_ok=True)
print("Local transcription model ready (large-v3-turbo, CPU int8).")
