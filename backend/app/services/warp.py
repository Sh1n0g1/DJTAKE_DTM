"""テープストップとピッチベンドで、音の速さと音程がどう動くかを時刻ごとに求める。動画の絵(video.py)が使う。

音は作らない。式は engine/ の TapeStop(effects.ts)と PitchBend(vocal/timefx.ts)に合わせる。
"""
import math
from dataclasses import dataclass

import numpy as np

from ..config import SPEC
from .timeutil import TempoMap, clip_end, division_ticks

RATE = 120                              # 1秒あたりの点の数
TYPES = ("tape_stop", "pitch_bend")


@dataclass
class Warp:
    """秒は動画の先頭から数える。"""
    speed: np.ndarray                   # 1=元の速さ、0=止まっている
    lag: np.ndarray                     # 止まるまでに遅れた秒数
    bend: np.ndarray                    # 音程のずれ(半音)

    def at(self, t: float) -> tuple[float, float, float]:
        i = min(len(self.speed) - 1, max(0, int(t * RATE + 1e-6))); return float(self.speed[i]), float(self.lag[i]), float(self.bend[i])

    def read(self, v: np.ndarray, t) -> np.ndarray:
        return v[np.clip((np.asarray(t) * RATE + 1e-6).astype(int), 0, len(v) - 1)]

    def __add__(self, o: "Warp | None") -> "Warp": return self if o is None else Warp(self.speed * o.speed, self.lag + o.lag, self.bend + o.bend)


def _curve(pts: list[dict] | None, fixed: float, ticks: np.ndarray, step=False) -> np.ndarray:
    """オートメーションの値。無ければ、つまみの値。"""
    if not pts: return np.full(len(ticks), float(fixed))
    x = np.array([p["tick"] for p in pts], float); y = np.array([p["value"] for p in pts], float)
    return y[np.maximum(0, np.searchsorted(x, ticks, "right") - 1)] if step else np.interp(ticks, x, y)


def _effects(owner: dict):
    for i, e in owner.get("effects", {}).items():
        if e["type"] in TYPES: yield i, e, {**{k: d.get("default") for k, d in SPEC["effects"][e["type"]]["params"].items()}, **e["params"]}


def _bent(p: dict, u): return (1 if p["direction"] == "rise" else -1) * p["range"] * u ** p["curve"]


def _stopped(p: dict, u, length): v = np.minimum(u, 1) ** p["curve"]; return 1 - v, np.where(u < 1, length * u * v / (p["curve"] + 1), length / (p["curve"] + 1) + (u - 1) * length)


def clip_warp(c: dict, tm: TempoMap, start: float, n: int) -> Warp | None:
    """クリップに挿したもの。クリップの終わりに合わせて動く。"""
    out = None; a, end = tm.to_sec(c["start"]) - start, clip_end(c, tm); b = tm.to_sec(end) - start; t = np.arange(n) / RATE
    for _, e, p in _effects(c):
        if e["bypass"] or not p["at_end"] or not e["mix"]: continue
        size = min(8.0, b + start - tm.to_sec(end - division_ticks(p["length"])), b - a)
        if size <= 0: continue
        u = np.clip((t - b + size) / size, 0, 1) * (t < b); w = Warp(np.ones(n), np.zeros(n), np.zeros(n))
        if e["type"] == "tape_stop": w.speed, w.lag = _stopped(p, u, size)
        else: w.bend = _bent(p, u)
        out = _wet(w, e["mix"]) + out
    return out


def _settle(v: np.ndarray) -> np.ndarray:
    """音程が急に戻る所を、目で追える速さにする。"""
    if not v.any(): return v
    v = v.copy(); keep = math.exp(-1 / (.07 * RATE)); last = 0.0
    for i, x in enumerate(v): last = v[i] = x if abs(x) >= abs(last) * keep else last * keep
    return np.where(np.abs(v) < .01, 0, v)


def _wet(w: Warp, k) -> Warp: return Warp(1 - (1 - w.speed) * k, w.lag * k, w.bend * k)


def track_warp(t: dict, tm: TempoMap, start: float, n: int, ticks: np.ndarray) -> Warp | None:
    """トラック(グループ・Masterも)に挿したもの。「停止」と「かかり具合」の動きを追う。"""
    out = None
    for i, e, p in _effects(t):
        auto = lambda k, fixed, step=False, i=i: _curve(t["automation"].get(f"fx:{i}:{k}"), fixed, ticks, step)
        wet = auto("mix", e["mix"]) * (auto("enabled", not e["bypass"], True) >= .5); w = Warp(np.ones(n), np.zeros(n), np.zeros(n)); full = division_ticks(p["length"]) * 60 / 960
        if e["type"] == "tape_stop":
            on = auto("stop", p["stop"]) >= .5
            if not (on & (wet > 0)).any(): continue
            edge = np.flatnonzero(np.diff(np.concatenate([[False], on, [False]]).astype(int)))
            for a, b in zip(edge[::2], edge[1::2]): size = min(8.0, full / tm.bpm_at(ticks[a])); w.speed[a:b], w.lag[a:b] = _stopped(p, np.arange(b - a) / RATE / size, size)
        else:
            to = auto("amount", p["amount"])
            if not ((to > .001) & (wet > 0)).any(): continue
            v = 0.0; u = np.zeros(n)
            for k, x in enumerate(to):      # 急に上げても長さをかけて動き、下げる時はすぐ戻る
                v = 0.0 if x <= .001 else v + min(max(x - v, -1 / (.02 * RATE)), tm.bpm_at(ticks[k]) / full / RATE); u[k] = max(0, v)
            w.bend = _settle(_bent(p, u))
        out = _wet(w, wet) + out
    return out


def survey(doc: dict, start: float, end: float, on: set[str]) -> tuple[dict[str, Warp], Warp | None]:
    """範囲(秒)で動きのあるクリップごとのWarpと、曲全体としての動き。出力先のグループとMasterの分も足す。onは聴こえるトラック。"""
    T = doc["tracks"]; tm = TempoMap(doc["tempo_map"]); n = math.ceil((end - start + 1) * RATE) + 1; ticks = None; own: dict = {}; out: dict = {}; spans = []
    for i, t in T.items():
        if any(True for _ in _effects(t)):
            if ticks is None: ticks = np.array([tm.to_tick(start + k / RATE) for k in range(n)])
            own[i] = track_warp(t, tm, start, n, ticks)
    master = next((i for i, t in T.items() if t["type"] == "master"), None)
    for i, c in doc["clips"].items():
        if c["muted"] or c["track_id"] not in on or tm.to_sec(c["start"]) >= end or tm.to_sec(clip_end(c, tm)) <= start: continue
        w = clip_warp(c, tm, start, n); at, seen = c["track_id"], set()
        while at in T and at not in seen: seen.add(at); w = (own.get(at) + w) if own.get(at) else w; t = T[at]; at = (t.get("midi_out") if t["type"] == "midi" else None) or t["output"] or master
        if w is not None: out[i] = w
        spans.append((tm.to_sec(c["start"]) - start, tm.to_sec(clip_end(c, tm)) - start, w))
    return out, overall(spans, own.get(master), n)


def overall(spans: list[tuple[float, float, Warp | None]], master: Warp | None, n: int) -> Warp | None:
    """曲全体としての動き。エコライザーの絵に使う。一部のクリップだけにかかる時は、鳴っている中での割合だけ弱める。"""
    if master is None and not any(w for *_, w in spans): return None
    on = np.zeros(n); stop, bend, hs, hb = (np.zeros(n) for _ in range(4))
    for a, b, w in spans:
        i, j = max(0, math.ceil(a * RATE - 1e-6)), min(n, math.ceil(b * RATE - 1e-6)); on[i:j] += 1
        if w is not None and j > i: s, k = 1 - w.speed[i:j], w.bend[i:j]; stop[i:j] += s; bend[i:j] += k; hs[i:j] += s > 1e-6; hb[i:j] += np.abs(k) > 1e-6
    share = lambda v, h: v / np.maximum(h, 1) * np.maximum(.45, h / np.maximum(on, 1)); s, k = share(stop, hs), share(bend, hb)
    q = on == 0
    if master is not None: s[q] = 1 - master.speed[q]; k[q] = master.bend[q]
    else: s = s[np.maximum.accumulate(np.where(q, 0, np.arange(n)))]      # 止まったまま何も鳴らない間は、止まった絵のままにする
    k = _settle(k); return Warp(1 - s, np.zeros(n), k) if s.any() or k.any() else None
