"""engine/src/time.ts と同じTick⇔秒変換(サーバー側の編集で使う)。"""
from bisect import bisect_right

from ..config import PPQ, SR


class TempoMap:
    def __init__(self, points):
        pts = sorted(({"tick": p["tick"], "bpm": p["bpm"]} for p in points), key=lambda p: p["tick"])
        if not pts or pts[0]["tick"] > 0:
            pts.insert(0, {"tick": 0, "bpm": pts[0]["bpm"] if pts else 120})
        self.t, self.s, self.k = [], [], []
        sec, prev = 0.0, pts[0]
        for p in pts:
            sec += (p["tick"] - prev["tick"]) * 60 / prev["bpm"] / PPQ
            self.t.append(p["tick"]); self.s.append(sec); self.k.append(60 / p["bpm"] / PPQ)
            prev = p

    def to_sec(self, tick):
        i = max(0, bisect_right(self.t, tick) - 1)
        return self.s[i] + (tick - self.t[i]) * self.k[i]

    def to_tick(self, sec):
        i = max(0, bisect_right(self.s, sec) - 1)
        return self.t[i] + (sec - self.s[i]) / self.k[i]

    def bpm_at(self, tick):
        return 60 / self.k[max(0, bisect_right(self.t, tick) - 1)] / PPQ


def bar_beat(sigs, tick):
    """engine/src/time.ts の barPosition と同じ数え方。小節も拍も1から。"""
    xs = sorted(sigs, key=lambda s: s["tick"]) or [{"tick": 0, "num": 4, "den": 4}]; bar, cur = 0, xs[0]
    for x in xs[1:]:
        if x["tick"] > tick: break
        n = PPQ * 4 * cur["num"] / cur["den"]; bar += int(-(-(x["tick"] - cur["tick"]) // n)); cur = x
    beat = PPQ * 4 / cur["den"]; b, rest = divmod(max(0, tick - cur["tick"]), beat * cur["num"])
    return bar + int(b) + 1, round(rest / beat + 1, 3)


def clip_end(c, tm):
    if c["type"] == "midi":
        return c["start"] + c["length"]
    return tm.to_tick(tm.to_sec(c["start"]) + c["length"] * c["stretch"] / SR)


def project_end(doc):
    tm = TempoMap(doc["tempo_map"])
    return max((clip_end(c, tm) for c in doc["clips"].values() if not c["muted"]), default=0)


def division_ticks(d: str) -> float:
    m, dot = (d[:-1], d[-1]) if d[-1] in ".t" else (d, "")
    a, b = m.split("/")
    return PPQ * 4 * int(a) / int(b) * {"": 1, ".": 1.5, "t": 2 / 3}[dot]
