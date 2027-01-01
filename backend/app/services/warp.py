"""テープストップとピッチベンド(エフェクトの pitch_bend と、MIDIクリップに描いた曲線)で、音の速さと音程がどう動くかを時刻ごとに求める。動画の絵(video.py)が使う。

音は作らない。式は engine/ の TapeStop(effects.ts)と PitchBend(vocal/timefx.ts)に合わせる。
"""
import math
from dataclasses import dataclass, field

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
    """クリップに挿したものと、MIDIクリップに描いたピッチベンド。挿したものは、クリップの終わりに合わせて動く。"""
    out = None; a, end = tm.to_sec(c["start"]) - start, clip_end(c, tm); b = tm.to_sec(end) - start; t = np.arange(n) / RATE
    if pts := sorted((c.get("cc") or {}).get("bend") or [], key=lambda x: x["tick"]):      # 最初の点からクリップの終わりまで効く。点の間は直線
        x = np.array([tm.to_sec(c["start"] + q["tick"]) - start for q in pts]); v = np.interp(t, x, [q["value"] for q in pts]) * (t >= x[0] - 1e-6) * (t < b)
        if v.any(): out = Warp(np.ones(n), np.zeros(n), v)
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


# ---- 中のバーや枠の見え方を変えるもの。式は engine/ の timefx.ts(スタッターなど)と trancegate.ts に合わせる ----
LOOKS = ("stutter", "glitch", "reverse", "rhythm_gate", "trance_gate", "lowpass", "highpass", "eq", "delay", "reverb")
RHYTHM = {"all": [1], "offbeat": [0, 1], "gallop": [1, 0, 1, 1], "tresillo": [1, 0, 0, 1, 0, 0, 1, 0], "dotted": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0]}


@dataclass
class Look:
    """無いものはNone。どれも1秒にRATE個の値で、秒は動画の先頭から数える。"""
    jump: np.ndarray | None = None                  # スタッター: 鳴っている音の位置が、元の時刻からずれた秒数。クリップごと戻る
    scroll: np.ndarray | None = None                # リバース: 同じく、中のバーだけがずれる秒数
    gate: np.ndarray | None = None                  # ゲートの開き具合
    glitch: np.ndarray | None = None                # グリッチが起きている升の番号(1から)。起きていなければ0
    low: np.ndarray | None = None                   # こもり具合
    high: np.ndarray | None = None                  # 低い音を削った具合
    echo: list[tuple[float, float, np.ndarray]] = field(default_factory=list)       # ディレイの(間隔, 残る割合, 量)
    room: list[tuple[float, np.ndarray]] = field(default_factory=list)              # リバーブの(長さ, 量)

    def __add__(self, o: "Look | None") -> "Look":
        if o is None: return self
        put = lambda f, a, b: b if a is None else a if b is None else f(a, b)
        return Look(put(np.add, self.jump, o.jump), put(np.add, self.scroll, o.scroll), put(np.multiply, self.gate, o.gate), put(np.maximum, self.glitch, o.glitch), put(np.maximum, self.low, o.low), put(np.maximum, self.high, o.high), self.echo + o.echo, self.room + o.room)


def value(v: np.ndarray | None, t: float, rest=0.0) -> float: return rest if v is None else float(v[min(len(v) - 1, max(0, int(t * RATE + 1e-6)))])


def rnd(seed: int, at: int, k=0) -> float:
    """engine/src/vocal/tape.ts の rnd と同じ乱数。"""
    M = 0xffffffff; h = ((seed ^ 0x9e3779b9) * 0x85ebca6b & M) ^ ((at + 0x7f4a7c15 & M) * 0xc2b2ae35 & M) ^ ((k + 1) * 0x27d4eb2f & M)
    h ^= h >> 15; h = h * 0x2c1b3c6d & M; h ^= h >> 12; h = h * 0x297a2d39 & M; h ^= h >> 15; return h / 4294967296


def _ease(x): x = np.clip(x, 0, 1); return x * x * (3 - 2 * x)


def _stutter(p, on, ticks, spt, back):
    """鳴っている断片の番号から、どれだけ前の音かを求める。backはクリップの終わりまでの秒数。"""
    sl = division_ticks(p["rate"]); hold = p["window"] == "hold"; wl = sl if hold else division_ticks(p["window"]); N = sl * spt
    if back is not None: tail, left = back; q = tail - left; act = on & (q >= 0) & (left > 0); z = q if hold else q - np.floor(np.maximum(q, 0) / (wl * spt) + 1e-6) * wl * spt; r = np.floor(z / N + 1e-4); return -r * N * act, np.where(act & (z - r * N > N * p["gate"]), 0.0, 1.0)
    slot = np.floor(ticks / sl + 1e-6); r = slot - np.round(np.floor(ticks / wl + 1e-6) * wl / sl)
    if hold:
        edge = on & ~np.concatenate([[False], on[:-1]]); first = np.maximum.accumulate(np.where(edge, np.arange(len(on)), 0)); r = slot - slot[first]
    return -r * N * on, np.where(on & (ticks / sl - slot > p["gate"]), 0.0, 1.0)


def _shards(p, val, ticks):
    cell = np.floor(ticks / division_ticks(p["rate"]) + 1e-6).astype(int); out = np.zeros(len(ticks)); ks, at = np.unique(cell, return_index=True); V = {k: val(k) for k in ("chance", "repeat", "reverse", "crush", "pitch")}
    for k, i in zip(ks.tolist(), at):
        v = {n: x[i] for n, x in V.items()}; r = lambda j: rnd(int(p["seed"]), k, j)
        if r(0) < v["chance"] and (v["repeat"] + v["reverse"] + v["crush"] + v["pitch"] > 0): out[cell == k] = k % 9973 + 1
    return out


def _rhythm(p, val, ticks, spt):
    base = division_ticks(p["rate"]); step = np.full(len(ticks), base); u = ticks + 1e-6
    if p["pattern"] == "build": u = np.mod(u, 3840); step = np.where(u >= 2880, base / 4, np.where(u >= 1920, base / 2, base)); u = np.where(u >= 2880, u - 2880, np.where(u >= 1920, u - 1920, u))
    pat = np.array(RHYTHM.get(p["pattern"], [1])); k = np.floor(u / step).astype(int); hit = pat[k % len(pat)]; size = val("length"); s = (u - k * step) * spt; open_ = step * spt * size; sm = np.maximum(1e-4, np.minimum(val("smooth") / 1000, open_ / 2)); joined = size >= .999
    e = hit * np.minimum(np.where(joined & (pat[(k - 1) % len(pat)] > 0), 1, _ease(s / sm)), np.where(joined & (pat[(k + 1) % len(pat)] > 0), 1, _ease((open_ - s) / sm))); return 1 - val("depth") * (1 - e)


def _trance(p, val, rate, ticks, secs, spt):
    """門の開き具合。絵には1/120秒の細かさで足りるので、上がり下がりの形の違いは省く。"""
    s = str(p["pattern"]); lv = [float(x) for x in (s.split(",") if "," in s or "." in s else s.replace(" ", ""))] or [1.0]; n = int(p["steps"]); lv = np.array([lv[i % len(lv)] for i in range(n)])
    if p["sync"]: pos, unit = ticks / rate, rate * spt
    else: f = val("frequency"); pos, unit = secs * f, 1 / f
    sw = val("swing"); pair = np.floor(pos / 2 + 1e-9); w = pos - pair * 2; second = w >= 1 + sw - 1e-9; j = ((pair * 2 + second).astype(int) + np.round(val("offset")).astype(int)) % n; at = np.where(second, w - 1 - sw, w) * unit; size = np.where(second, 1 - sw, 1 + sw) * unit
    gl = val("gate_length"); joined = gl >= .9999; open_ = np.where(joined, size, size * gl); L = lv[j]; at = np.maximum(at, 0); A, R = np.maximum(5e-4, val("attack") / 1000), np.maximum(5e-4, val("release") / 1000)
    if p["shape"] == "pump": e = L * _ease((at - A) / R) * (at < open_)
    else:
        k = np.minimum(1, open_ / (A + R)); before, after = joined & (lv[(j - 1) % n] >= L), joined & (lv[(j + 1) % n] >= L); e = L * np.minimum(np.where(before, 1, _ease(at / (A * k))), np.where(after, 1, _ease((open_ - at) / (R * k)))) * (at < open_)
    return 1 - val("depth") * (1 - e)


def _look(owner: dict, tm: TempoMap, ticks: np.ndarray, start: float, span: tuple[float, float] | None = None, scale=1.0) -> Look | None:
    """トラックかクリップ(spanがその秒の範囲)に挿したものの見え方。"""
    out = None; n = len(ticks); secs = start + np.arange(n) / RATE; auto = owner.get("automation") or {}; inside = np.ones(n, bool) if span is None else (secs - start >= span[0] - 1e-6) & (secs - start < span[1])
    for i, e in sorted(owner.get("effects", {}).items(), key=lambda x: x[1]["order"]):
        kind = e["type"]
        if kind not in LOOKS: continue
        defs = SPEC["effects"][kind]["params"]; p = {**{k: d.get("default") for k, d in defs.items()}, **e["params"]}; val = lambda k: _curve(auto.get(f"fx:{i}:{k}"), p[k], ticks)
        wet = _curve(auto.get(f"fx:{i}:mix"), e["mix"], ticks) * (_curve(auto.get(f"fx:{i}:enabled"), not e["bypass"], ticks, True) >= .5) * inside * scale
        if not (wet > .01).any(): continue
        spt = 60 / 960 / np.array([tm.bpm_at(x) for x in ticks]) if len(tm.t) > 1 else 60 / 960 / tm.bpm_at(0); on = wet >= .3; w = Look()
        if kind == "stutter":
            back = None
            if span and p["at_end"]: end = tm.to_tick(span[1] + start); back = min(12.0, span[1] + start - tm.to_sec(end - division_ticks(p["length"])), span[1] - span[0]), span[1] - (secs - start)
            w.jump, w.gate = _stutter(p, on & (val("on") >= .5), ticks, spt, back)
            if not w.jump.any(): continue
        elif kind == "reverse": k = division_ticks(p["sync"]); w.scroll = -2 * np.mod(ticks, k) * spt * on
        elif kind == "glitch": w.glitch = _shards(p, val, ticks) * on
        elif kind == "rhythm_gate": w.gate = 1 - (1 - _rhythm(p, val, ticks, spt)) * wet
        elif kind == "trance_gate":
            r = auto.get(f"fx:{i}:rate"); rate = np.array([division_ticks(o) for o in defs["rate"]["options"]])[np.round(_curve(r, 0, ticks, True)).astype(int)] if r else np.full(n, division_ticks(p["rate"])); w.gate = 1 - (1 - _trance(p, val, rate, ticks, secs, spt)) * np.minimum(1, wet)
        elif kind in ("lowpass", "highpass", "eq"):
            lp = val("freq") if kind == "lowpass" else val("lp_freq") if kind == "eq" and p["lp_on"] else None; hp = val("freq") if kind == "highpass" else val("hp_freq") if kind == "eq" and p["hp_on"] else None
            if lp is not None: w.low = np.clip(np.log2(12000 / np.maximum(20, lp)) / np.log2(12000 / 250), 0, 1) * wet
            if hp is not None: w.high = np.clip(np.log2(np.maximum(20, hp) / 200) / np.log2(4000 / 200), 0, 1) * wet
        elif kind == "delay": w.echo = [(p["time"] / 1000 if p["sync"] == "free" else division_ticks(p["sync"]) * 60 / 960 / tm.bpm_at(ticks[0]), float(p["feedback"]), wet)]
        else: w.room = [(float(p["decay"]), wet)]
        out = w + out
    return out


def looks(doc: dict, start: float, end: float, on: set[str]) -> dict[str, Look]:
    """範囲(秒)で、見え方の変わるクリップごとのLook。出力先のグループ・Master・センド先の分も足す。"""
    T = doc["tracks"]; has = lambda x: any(e["type"] in LOOKS for e in x.get("effects", {}).values())
    if not any(has(x) for x in (*T.values(), *doc["clips"].values())): return {}
    tm = TempoMap(doc["tempo_map"]); n = math.ceil((end - start + 1) * RATE) + 1; ticks = np.array([tm.to_tick(start + k / RATE) for k in range(n)]); own = {i: _look(t, tm, ticks, start) for i, t in T.items() if has(t)}; master = next((i for i, t in T.items() if t["type"] == "master"), None); out = {}
    for i, c in doc["clips"].items():
        a, b = tm.to_sec(c["start"]) - start, tm.to_sec(clip_end(c, tm)) - start
        if c["muted"] or c["track_id"] not in on or a >= end - start or b <= 0: continue
        w = _look(c, tm, ticks, start, (a, b)) if has(c) else None; at, seen = c["track_id"], set()
        while at in T and at not in seen:
            seen.add(at); t = T[at]; w = (own[at] + w) if own.get(at) else w
            for s, x in t["sends"].items():                                   # センド先のディレイとリバーブ
                x = x if isinstance(x, dict) else {"level_db": x}; f = own.get(x.get("target", s)) or own.get(s)
                if f and (f.echo or f.room): g = min(1.0, 10 ** (float(x.get("level_db", x.get("db", 0))) / 20)); w = Look(echo=[(d, r, v * g) for d, r, v in f.echo], room=[(d, v * g) for d, v in f.room]) + w
            at = (t.get("midi_out") if t["type"] == "midi" else None) or t["output"] or master
        if w is not None: out[i] = w
    return out
