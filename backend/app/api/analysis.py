from typing import Literal

import numpy as np
import soundfile as sf
import soxr
from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..config import ANALYZE_SEC, DATA, RENDER_SEC, SR
from ..dsp import analysis as A
from ..dsp.pitch import analyze
from ..errors import bad
from ..services import media, quota
from ..services import projects as P

router = APIRouter(prefix="/analysis", tags=["analysis"])


class Target(BaseModel):
    media_id: str | None = None
    clip_id: str | None = None
    export_id: str | None = None
    start_sec: float = Field(0, ge=0)
    end_sec: float | None = Field(None, gt=0)

    def load(self) -> np.ndarray:
        a, b = round(self.start_sec * SR), None if self.end_sec is None else round(self.end_sec * SR)
        if b is not None and b <= a: raise bad("end_secはstart_secより後にしてください")
        if self.media_id:
            n = media.get(self.media_id).frames; quota.short(min(n, b or n) - a, ANALYZE_SEC, "解析"); return media.read(self.media_id, a, b)
        if self.clip_id:
            from ..services.bounce import clip_audio
            c = P.load(P.find_owner("clips", self.clip_id))[1]["clips"][self.clip_id]
            if c["type"] != "audio": raise bad("オーディオクリップを指定してください")
            quota.short(c["length"] * c["stretch"], ANALYZE_SEC, "解析"); x = clip_audio(c)[a:b]
        elif self.export_id:
            from .render import find_export
            e = find_export(self.export_id)
            if not e.path.endswith((".wav", ".flac", ".mp3")): raise bad("音声の書き出しを指定してください")
            quota.short(sf.info(DATA / "exports" / e.path).duration * SR, RENDER_SEC, "解析")
            x, r = sf.read(DATA / "exports" / e.path, dtype="float32", always_2d=True); x = (x if r == SR else soxr.resample(x, r, SR))[a:b]
        else: raise bad("media_id, clip_id, export_id のどれかが必要です")
        if not len(x): raise bad("範囲が空です")
        return x


class Pitch(Target):
    reference_frequency: float = Field(440, ge=300, le=600)
    algorithm: Literal["pyin", "yin"] = "pyin"
    include_curve: bool = False
class Spectrum(Target):
    fft_size: Literal[1024, 2048, 4096, 8192, 16384, 32768] = 8192
    max_points: int = Field(1024, ge=16, le=20000)
class Spectrogram(Target):
    fft_size: Literal[1024, 2048, 4096, 8192, 16384, 32768] = 4096
    width: int = Field(800, ge=16, le=4000)
    height: int = Field(256, ge=16, le=1024)
    scale: Literal["log", "linear"] = "log"
    min_hz: float = Field(40, ge=10, le=10000)
    max_hz: float = Field(16000, ge=100, le=24000)
class Peaks(Target):
    threshold_db: float = Field(-24, ge=-96, le=0)
    limit: int = Field(200, ge=1, le=5000)
class Silence(Target):
    threshold_db: float = Field(-60, ge=-96, le=0)
    min_sec: float = Field(.1, ge=.02, le=60)


@router.post("/pitch")
def pitch(b: Pitch):
    r = analyze(b.load(), b.reference_frequency, b.algorithm, b.include_curve)
    for s in r["stable_segments"]: s["start_sec"] = round(s["start_sec"] + b.start_sec, 4); s["end_sec"] = round(s["end_sec"] + b.start_sec, 4)
    for c in r["curve"] or []: c["t"] = round(c["t"] + b.start_sec, 4)
    return r
@router.post("/spectrum")
def spectrum(b: Spectrum): return A.spectrum(b.load(), b.fft_size, b.max_points)
@router.post("/spectrogram")
def spectrogram(b: Spectrogram):
    if b.max_hz <= b.min_hz: raise bad("max_hzはmin_hzより大きくしてください")
    x = b.load(); return {**A.spectrogram(x, b.fft_size, b.width, b.height, b.scale, b.min_hz, b.max_hz), "start_sec": b.start_sec, "end_sec": b.start_sec + len(x) / SR}
@router.post("/loudness")
def loudness(b: Target): return A.metrics(b.load())
@router.get("/metrics")
def metrics(): return A.METRICS
@router.post("/peaks")
def peaks(b: Peaks):
    x = np.abs(b.load()).max(1); w = 480; n = max(1, len(x) // w); f = x[:n * w].reshape(n, -1); m = f.max(1); q = np.pad(m, 1); i = np.flatnonzero((m >= q[:-2]) & (m > q[2:]) & (m > 10 ** (b.threshold_db / 20))); t = i[np.argsort(-m[i])][:b.limit]
    return {"peaks": [{"time_sec": round(b.start_sec + float(k * w + f[k].argmax()) / SR, 5), "dbfs": A.db(float(m[k]))} for k in sorted(t)], "total": len(i)}
@router.post("/silence")
def silence(b: Silence): r = A.silences(b.load(), b.threshold_db, b.min_sec); r["silences"] = [{"start_sec": round(s["start_sec"] + b.start_sec, 3), "end_sec": round(s["end_sec"] + b.start_sec, 3)} for s in r["silences"]]; return r
@router.post("/onsets")
def onsets(b: Target): return {"onsets_sec": [round(t + b.start_sec, 4) for t in A.onsets(b.load())]}
@router.post("/bpm")
def bpm(b: Target): return A.bpm(b.load())
