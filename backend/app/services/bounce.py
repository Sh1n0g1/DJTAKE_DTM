"""クリップ群を1本の素材にまとめる(engineのrenderClipと同じ規則)。"""
import numpy as np
import soundfile as sf

from ..config import LONG_SEC, MAX_DURATION, SR
from ..errors import bad
from . import media, quota


def clip_audio(c: dict) -> np.ndarray:
    from .vocal_mode import clip_sound, edited
    if edited(c): return clip_sound(c)
    a, n = round(c["offset"] * c["stretch"]), round(c["length"] * c["stretch"])
    x, _ = sf.read(media.derived(c["media_id"], c["stretch"], c["pitch"]), start=a, stop=a + n, dtype="float32", always_2d=True)
    if c["reverse"]: x = x[::-1].copy()
    g = np.full(len(x), 10 ** (c["gain_db"] / 20), dtype=np.float32); t = np.arange(len(x))
    if c["fade_in"]: g *= np.sin(np.clip(t / c["fade_in"], 0, 1) * np.pi / 2)
    if c["fade_out"]: g *= np.sin(np.clip((len(x) - t) / c["fade_out"], 0, 1) * np.pi / 2)
    return x * g[:, None]


def bounce_clips(clips: list[dict], tm, name: str):
    quota.short(sum(c["length"] * c["stretch"] for c in clips), LONG_SEC, "結合")
    t0 = min(tm.to_sec(c["start"]) for c in clips); parts = [(round((tm.to_sec(c["start"]) - t0) * SR), clip_audio(c)) for c in clips if not c["muted"]]
    n = max(o + len(x) for o, x in parts); quota.short(n, LONG_SEC, "結合")
    if n > MAX_DURATION * SR: raise bad("結合した結果が長すぎます")
    n, ch = n, max(x.shape[1] for _, x in parts); out = np.zeros((n, ch), np.float32)
    for o, x in parts: out[o:o + len(x)] += x if x.shape[1] == ch else np.repeat(x, ch, 1)
    return media.from_array(out, name, "sample")
