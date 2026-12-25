"""Read the PCM WAV produced by the transcription worker."""

import wave

import numpy as np


def read_transcription_audio(path):
    with wave.open(str(path), "rb") as audio:
        if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16_000):
            raise ValueError("Expected 16 kHz, 16-bit mono PCM audio.")
        frame_count = audio.getnframes()
        pcm = audio.readframes(frame_count)
    if len(pcm) != frame_count * 2:
        raise ValueError("The PCM audio is truncated.")

    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
    samples /= 32768.0
    return samples
