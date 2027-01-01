"""MP4の書き出し。上に曲名と作者、中央に音の周波数で動くエコライザーか鳴っているクリップ、下に歌詞を描き、書き出しと同じ音を付ける。

音は `render.render_docs`(engine/)が作り、ここでは絵だけを描く。絵は時刻だけで決まるので、複数のコマを同時に描ける。
"""
import base64
import binascii
import collections
import functools
import io
import math
import os
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile as sf
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps

from ..config import DATA, PPQ, SR
from ..dsp.analysis import metrics
from ..errors import AppError, bad
from ..models import new_id
from . import media, projects, quota, render, tags, warp
from .timeutil import TempoMap, clip_end, project_end

FPS = 30
SIZES = {"landscape": (1920, 1080), "portrait": (1080, 1920)}
FONTS = Path(os.environ.get("WAVEFORGE_FONTS", Path(__file__).parents[2] / "fonts"))
VIDEO_SEC = 600                       # 公開モードの、1回の動画の長さ
CYAN, MAGENTA, INK, DIM = (0, 255, 225), (255, 0, 238), (235, 240, 242), (184, 166, 188)
FFT, BANDS, LOW, HIGH, SPAN = 4096, 36, 45, 14000, 40   # SPAN: 一番高い棒から消えるまでのdB
COVER, CROSS = .8, .4                  # アートワークを出しておく秒数と、エコライザーに変わる秒数
LEAD, STAY = .8, 1.2                  # 歌詞を、歌い出しの何秒前から、歌い終わりの何秒後まで出すか


# ---- 歌詞 ----
@dataclass
class Line:
    text: str
    marks: list[tuple[float, float, int]]           # (歌い始めの秒, 終わりの秒, そこまでの文字数)
    show: float = 0
    hide: float = 0


def _sung(c: dict) -> list[dict]:
    """歌う順の音符。同時に鳴る音は一番高いものだけ。"""
    top: dict = {}
    for n in c["notes"].values():
        if 0 <= n["start"] < c["length"] and (n["start"] not in top or top[n["start"]]["pitch"] < n["pitch"]): top[n["start"]] = n
    return [top[k] for k in sorted(top)]


def lyric_tracks(doc: dict) -> dict[str, int]:
    """歌詞のあるトラックと、歌詞の付いた音符の数。"""
    out: collections.Counter = collections.Counter()
    for c in doc["clips"].values():
        if c["type"] == "midi" and (n := sum(1 for x in c["notes"].values() if x.get("lyric"))): out[c["track_id"]] += n
    return dict(out)


def _join(ws: list[str]) -> str:
    s = ""
    for w in ws: s += (" " if s and s[-1].isascii() and w[0].isascii() and w[0].isalnum() else "") + w
    return s


def _split(ns: list[dict], bar: int) -> list[list[dict]]:
    """1行ごとに分ける。長い休みでは必ず改行し、残りは、休みと小節の頭を優先して10文字ほどにそろえる。"""
    size = [len(n["lyric"]) + (n["lyric"].isascii()) for n in ns]; gap = [0] + [b["start"] - a["start"] - a["duration"] for a, b in zip(ns, ns[1:])]; best = [(0.0, 0)]
    for j in range(1, len(ns) + 1):
        pick = (math.inf, 0); n = 0
        for i in range(j - 1, -1, -1):
            n += size[i]
            if i < j - 1 and (n > 24 or gap[i + 1] >= PPQ * 2): break
            cost = best[i][0] + ((n - 11) / 7) ** 2 + (0 if not i else .9 - min(gap[i], PPQ) / PPQ * 1.6 - (.5 if ns[i]["start"] % bar == 0 else 0))
            if cost < pick[0]: pick = (cost, i)
        best.append(pick)
    out, j = [], len(ns)
    while j: i = best[j][1]; out.append(ns[i:j]); j = i
    return out[::-1]


def lyric_lines(doc: dict, start: float, end: float, track_id: str | None = None) -> list[Line]:
    """範囲(秒)の中の歌詞。同じ時間に複数の歌詞があれば、鳴っていて歌詞の多いクリップを使う。秒は範囲の先頭から数える。"""
    if track_id and track_id not in doc["tracks"]: raise bad(f"トラックがありません: {track_id}")
    tm = TempoMap(doc["tempo_map"]); sig = doc["time_signatures"][0]; bar = PPQ * 4 * sig["num"] // sig["den"]; cs = []
    for c in doc["clips"].values():
        if c["type"] == "midi" and (not track_id or c["track_id"] == track_id) and (ns := [{**n, "lyric": n["lyric"].strip(), "start": c["start"] + n["start"]} for n in _sung(c) if (n.get("lyric") or "").strip()]): cs.append((bool(c["muted"]), -len(ns), ns))
    used, lines = [], []
    for _, _, ns in sorted(cs, key=lambda x: x[:2]):
        a, b = ns[0]["start"], ns[-1]["start"] + 1
        if any(a < y and x < b for x, y in used): continue
        used.append((a, b))
        for g in _split(ns, bar):
            marks = [(tm.to_sec(n["start"]) - start, tm.to_sec(n["start"] + n["duration"]) - start, len(_join([x["lyric"] for x in g[:i + 1]]))) for i, n in enumerate(g)]
            if marks[-1][1] > 0 and marks[0][0] < end - start: lines.append(Line(_join([n["lyric"] for n in g]), marks))
    lines.sort(key=lambda x: x.marks[0][0]); prev = 0.0
    for i, x in enumerate(lines):
        x.show = max(prev, x.marks[0][0] - LEAD); fin = x.marks[-1][1]; x.hide = prev = max(x.show, min(fin + STAY, max(x.marks[-1][0], lines[i + 1].marks[0][0] - .12) if i + 1 < len(lines) else math.inf))
    return lines


# ---- 文字 ----
@functools.lru_cache(64)
def _font(jp: bool, size: int, weight: int):
    f = ImageFont.truetype(str(FONTS / ("NotoSansJP.ttf" if jp else "SpaceGrotesk.ttf")), size, layout_engine=ImageFont.Layout.BASIC); f.set_variation_by_axes([weight]); return f


def _ink(f, c): m, _ = f.getmask2(c, "L"); return m.size, bytes(m)


@functools.lru_cache(4096)
def _has(jp: bool, c: str) -> bool:
    f = _font(jp, 24, 500); return c in "  　" or _ink(f, c) != _ink(f, "\U0010fffe")


def clean(s: str) -> str:
    """フォントに無い文字(絵文字など)を除く。残すと四角になる。"""
    return " ".join("".join(c for c in s if c.isspace() or _has(True, c)).split())


@dataclass
class Text:
    lines: list[str]; font: object; size: int; width: float


def fit(s: str, width: float, big: int, small: int, weight=700, rows=1) -> Text:
    """入る大きさまで縮める。一番小さくしても入らなければ、rowsの行数まで折り返し、それでも余れば「…」で切る。"""
    jp = not all(c.isspace() or _has(False, c) for c in s) or not s.isascii()
    for z in range(big, small - 1, -2):
        f = _font(jp, z, weight)
        if (n := f.getlength(s)) <= width: return Text([s], f, z, n)
    out, rest = [], s
    while rest and len(out) < rows:
        k = next(i for i in range(len(rest), -1, -1) if f.getlength(rest[:i]) <= width) or 1
        if len(out) == rows - 1 and k < len(rest):
            while k and f.getlength(rest[:k] + "…") > width: k -= 1
            out.append(rest[:k].rstrip() + "…"); break
        if k < len(rest) and (sp := rest.rfind(" ", 1, k + 1)) > 0: k = sp
        out.append(rest[:k].strip()); rest = rest[k:].strip()
    return Text(out, f, small, max(map(f.getlength, out)))


def _mask(t: str, f) -> tuple[Image.Image, int]:
    """文字の形。左右と上下に余白を付け、光がはみ出しても切れないようにする。"""
    p = f.size // 2; a, d = f.getmetrics(); m = Image.new("L", (math.ceil(f.getlength(t)) + p * 2, a + d + p * 2)); ImageDraw.Draw(m).text((p, p), t, font=f, fill=255); return m, p


# ---- 音 → 棒の高さ ----
@dataclass
class Motion:
    bars: np.ndarray                                # [コマ, 帯域] 0〜1。低い音から順
    wave: np.ndarray                                # [コマ, 点] 中央に描く波形
    bass: np.ndarray = field(init=False)
    drift: np.ndarray = field(init=False)           # 光の粒が進んだ量。低音が強いほど速い

    def __post_init__(self): self.bass = self.bars[:, :6].mean(1); self.drift = np.cumsum(.35 + self.bass * 1.6) / FPS


def analyze(x: np.ndarray, count: int) -> Motion:
    """1コマごとに、その瞬間を中心にしたFFTを、対数で分けた帯域にまとめる。"""
    m = x.mean(1) if x.ndim > 1 else x; pad = np.pad(m, (FFT // 2, FFT + SR // FPS)); win = np.hanning(FFT).astype(np.float32); at = np.minimum(np.arange(count) * SR // FPS, len(m)); edge = np.geomspace(LOW, HIGH, BANDS + 1) / SR * FFT
    db = np.empty((count, BANDS), np.float32); wave = np.empty((count, 160), np.float32); lo = edge.astype(int); fr = edge - lo; view = np.lib.stride_tricks.sliding_window_view(pad, FFT)
    for k in range(0, count, 256):
        g = view[at[k:k + 256]]; c = np.cumsum(np.abs(np.fft.rfft(g * win)) ** 2, axis=1); c = c[:, lo] * (1 - fr) + c[:, lo + 1] * fr
        db[k:k + 256] = 10 * np.log10(np.diff(c) / np.diff(edge) / (FFT * FFT / 16) + 1e-14); wave[k:k + 256] = g[:, FFT // 2 - 800:FFT // 2 + 800:10]
    db += 3.2 * np.log2(np.sqrt(edge[1:] * edge[:-1]) / edge[0])          # 高い音ほど弱いので、見た目をそろえる
    top = max(-55.0, float(np.percentile(db.max(1), 95))); v = np.clip((db - top + SPAN) / SPAN, 0, 1.08) ** 1.5; cur = np.zeros(BANDS, np.float32)
    for i in range(count): cur = np.where(v[i] > cur, cur + (v[i] - cur) * .75, np.maximum(v[i], cur - .045 - cur * .06)); v[i] = cur
    return Motion(v, wave / max(.02, float(np.percentile(np.abs(wave), 99.8))))


def sample_motion(count=1) -> Motion:
    """画面の見本に使う形。曲の音ではない。"""
    b = np.arange(BANDS); v = .2 + .75 * np.exp(-b / 13) * (.72 + .28 * np.sin(b * 1.9)) + .12 * np.sin(b * .8 + 1) ** 2; t = np.linspace(0, 1, 160)
    return Motion(np.tile(np.clip(v, 0, 1), (count, 1)).astype(np.float32), np.tile(np.sin(t * 25) * .5 + np.sin(t * 61) * .3, (count, 1)).astype(np.float32))


# ---- 鳴っているクリップ ----
OPEN, SHUT = .12, .27                  # 段が、鳴る何秒前から開き、鳴り終わって何秒後に閉じきるか
SMALL, WAIT = .44, .72                 # 待っている間に縮める割合(縦)と、そのうち普段から縮めておく分。残りは届く直前の「ため」
SWING, DECAY, REACH = .13, .14, 170    # 行き過ぎの頂点までの秒数、弾みの減り方(秒)、横に伸び縮みする量(px)
GONE, BURST = .23, .42                 # 抜けるクリップが消えるまでと、光の粒が消えるまでの秒数
FALL = .75                             # テープストップで止まったクリップが、下へ落ちきるまでの秒数


def _ease(x): x = min(1, max(0, x)); return x * x * (3 - 2 * x)


def pop(u: float) -> float:
    """届いてからの秒数uでの大きさのずれ。-1が一番小さく、0が元の大きさ、+は行き過ぎ。"""
    return -WAIT - (1 - WAIT) * _ease((u + .1) / .1) if u < 0 else -math.exp(-u / DECAY) * math.cos(math.pi * u / SWING)


def _sag(semi): """音程のずれ(半音)で、段の高さの何倍ずらすか。"""; return np.minimum(1.5, semi / 12) ** .55 * .7


def leave(u: float) -> float:
    """鳴り終わってからの秒数uでの大きさ。一瞬ふくらんでから0になる。"""
    return (1 + .16 * math.sin(math.pi * min(1, u / .12))) * (1 - _ease((u - .07) / (GONE - .07)))


@dataclass
class Part:
    """画面に出すクリップ1つ。秒は動画の先頭から数える。"""
    a: float; b: float; name: str; color: np.ndarray
    notes: np.ndarray | None = None                 # [音符, (始まり, 終わり, 音高)]
    amp: np.ndarray | None = None                   # 素材の256サンプルごとの大きさ
    src: tuple[float, float] = (0, 0)               # (頭の位置, 1秒で進む量)。ampの番号で数える
    late: tuple[float, float] = (0, 0)              # 同時に出る・抜けるクリップを、上の段から少しずつずらす秒数
    force: float = 1.0                              # 光の強さ。細かく切り替わる時と、一度にたくさん出る時は弱める
    sparks: np.ndarray | None = None                # 光の粒 [粒, (向き, 飛ぶ距離, 大きさ)]
    warp: "warp.Warp | None" = None                 # テープストップとピッチベンドの動き
    look: "warp.Look | None" = None                  # スタッターやフィルターなどの見え方
    rests: list[tuple[float, float]] = field(default_factory=list)      # 止まっている間の(始まり, 終わり)。この間に下へ落ちる
    back: list[float] = field(default_factory=list)                     # 止まった所から動き出す時刻


@dataclass
class Lane:
    parts: list[Part]; spans: list[tuple[float, float]]; low: int; high: int

    def open(self, t: float) -> float:
        """段の開き具合。0なら出さない。"""
        def one(a, b):
            v = min(1, (t - a + OPEN) / .32) - 1; return (1 + 2.7 * v ** 3 + 1.7 * v * v) * (1 - _ease((t - b - .04) / (SHUT - .04)))      # 少し行き過ぎて戻る
        return max((one(a, b) for a, b in self.spans if a - OPEN < t < b + SHUT), default=0)


def heard(doc: dict) -> set[str]:
    """聴こえるトラック。ミュートとソロは、出力先のグループの分も数える(engine/の判定に合わせる)。"""
    T = doc["tracks"]; solo = any(t["solo"] for t in T.values()); out = set()
    for i in T:
        at, seen, ok, mute = i, set(), not solo, False
        while at in T and at not in seen: t = T[at]; seen.add(at); mute = mute or t["mute"]; ok = ok or t["solo"]; at = (t.get("midi_out") if t["type"] == "midi" else None) or t["output"]
        if ok and not mute: out.add(i)
    return out


def clip_lanes(doc: dict, start: float, end: float, moves: dict | None = None, looks: dict | None = None) -> list[Lane]:
    """範囲(秒)の中で鳴るクリップを、画面と同じトラック順の段に分ける。同じトラックで重なるものは段を増やす。"""
    tm = TempoMap(doc["tempo_map"]); T = doc["tracks"]; on = heard(doc); amps: dict = {}; by: dict = {}
    def wave(mid):
        if mid not in amps:
            try: x = np.frombuffer((DATA / "media" / f"{mid}.pk").read_bytes(), "<i2").reshape(-1, media.get(mid).channels * 2); amps[mid] = np.abs(x.astype(np.float32)).max(1) / 32767
            except (AppError, OSError, ValueError): amps[mid] = None
        return amps[mid]
    for cid, c in doc["clips"].items():
        if c["muted"] or c["track_id"] not in on: continue
        a = tm.to_sec(c["start"]) - start; b = tm.to_sec(clip_end(c, tm)) - start
        if b <= 0 or a >= end - start or b <= a: continue
        t = T[c["track_id"]]; p = Part(a, b, clean(c["name"] or t["name"]), np.array(_rgb(c.get("color") or t["color"]), np.float32), warp=(moves or {}).get(cid), look=(looks or {}).get(cid))
        if c["type"] == "midi":
            p.notes = np.array(sorted((tm.to_sec(c["start"] + n["start"]) - start, min(b, tm.to_sec(c["start"] + n["start"] + n["duration"]) - start), n["pitch"]) for n in c["notes"].values() if 0 <= n["start"] < c["length"]), np.float64).reshape(-1, 3)
        elif (w := wave(c["media_id"])) is not None:
            k = SR / c["stretch"] / media.PEAK_SPP * (-1 if c["reverse"] else 1); p.amp = w; p.src = ((c["offset"] + (c["length"] if c["reverse"] else 0)) / media.PEAK_SPP, k)
        by.setdefault(c["track_id"], []).append(p)
    out = []
    for tid in _tree(doc):
        rows: list[list[Part]] = []
        for p in sorted(by.get(tid, []), key=lambda p: (p.a, p.b)): r = next((r for r in rows if r[-1].b <= p.a + 1e-3), None); r.append(p) if r is not None else rows.append([p])
        for r in rows:
            spans: list = []
            for p in r:
                if spans and p.a - spans[-1][1] < OPEN + SHUT: spans[-1] = (spans[-1][0], p.b)     # 短いすき間では閉じない
                else: spans.append((p.a, p.b))
            ys = [p.notes[:, 2] for p in r if p.notes is not None and len(p.notes)]; lo, hi = (int(min(y.min() for y in ys)), int(max(y.max() for y in ys))) if ys else (60, 60); pad = max(0, 11 - (hi - lo)); out.append(Lane(r, spans, lo - pad // 2, hi + pad - pad // 2))
    return out


def _rgb(s: str) -> tuple:
    """トラックの色。暗い色は、黒い背景でも見えるように明るくする。"""
    try: c = tuple(int(s[k:k + 2], 16) for k in (1, 3, 5))
    except ValueError: c = CYAN
    k = max(0.0, 150 - max(c)) / 255; return tuple(v + (255 - v) * k for v in c)


def _tree(doc: dict) -> list[str]:
    """画面に並ぶ順のトラック。グループの中身は、グループのすぐ下に置く。"""
    T = doc["tracks"]; kids: dict = {}; out: list[str] = []
    for i, t in sorted(T.items(), key=lambda x: x[1]["order"]): o = t["output"]; kids.setdefault(o if o in T and T[o]["type"] == "group" else None, []).append(i)
    todo = kids.get(None, [])[::-1]
    while todo: i = todo.pop(); out.append(i); todo += kids.get(i, [])[::-1]
    return out


# ---- 絵 ----
def artwork(b64: str | None) -> Image.Image | None:
    """送られてきた画像。正方形でなければ中央を切り抜く。中身を確かめ、大きすぎるものは展開する前に断る。"""
    if not b64: return None
    try:
        raw = base64.b64decode(b64.split(",", 1)[1] if b64.startswith("data:") else b64, validate=True); im = Image.open(io.BytesIO(raw), formats=("JPEG", "PNG", "WEBP"))
        if im.width * im.height > 40_000_000: raise bad("アートワークが大きすぎます。4000万画素までの画像を使ってください")
        if min(im.size) < 64: raise bad("アートワークが小さすぎます。一辺が64ピクセル以上の画像を使ってください")
        im.draft("RGB", (1080, 1080)); im = ImageOps.exif_transpose(im).convert("RGBA"); out = Image.new("RGB", im.size, (13, 6, 20)); out.paste(im, mask=im.getchannel("A")); return ImageOps.fit(out, (1080, 1080), Image.Resampling.LANCZOS)
    except (binascii.Error, OSError, ValueError, SyntaxError, Image.DecompressionBombError) as e: raise bad("アートワークを読めません。JPEG・PNG・WebPの画像を使ってください") from e


def _mix(a, b, t): return np.asarray(a, np.float32) * (1 - t) + np.asarray(b, np.float32) * t


def _background(w, h) -> Image.Image:
    y, x = np.mgrid[0:h, 0:w].astype(np.float32); u, v = x / w - .5, y / h - .5; s = min(w, h); img = _mix((13, 6, 20), (38, 18, 42), np.clip(1 - np.hypot(u, v) * 1.5, 0, 1)[..., None])
    for cx, cy, col, k in ((-.42, -.3, MAGENTA, .13), (.42, .34, CYAN, .09)): img += np.asarray(col, np.float32) * (np.exp(-(np.hypot((x - w * (.5 + cx)) / s, (y - h * (.5 + cy)) / s) / .5) ** 2) * k)[..., None]
    img += np.random.default_rng(1).uniform(-1.3, 1.3, (h, w, 1)).astype(np.float32)   # 暗い階調が縞にならないようにする
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))


class Scene:
    def __init__(self, orientation: str, style: str, title: str, author: str, lines: list[Line], motion: Motion, count: int, fade_out=False, art: Image.Image | None = None, lanes: list[Lane] | None = None, move: warp.Warp | None = None):
        self.w, self.h = w, h = SIZES[orientation]; self.tall = tall = h > w; self.style, self.lines, self.m, self.count, self.fade_out = style, [x for x in lines if clean(x.text) == x.text and x.text], motion, count, fade_out
        self.base = _background(w, h); y = 210 if tall else 58; self._glyph: dict = {}
        if title := clean(title):
            t = fit(title, w * .86, 104 if tall else 92, 60 if tall else 54, 700, 2 if tall else 1)
            for s in t.lines: self._title(s, t.font, y); y += round(t.size * 1.28)
        if author := clean(author): t = fit(author, w * .8, 44 if tall else 38, 28, 500); self._label(t.lines[0], t.font, y + (14 if tall else 10))
        # 動く部分だけを毎コマ描く。boxはその範囲
        self.cover = None; self.hold = min(COVER, count / FPS / 4) if art else 0
        self.box = (0, 500, w, 1360) if tall else (0, 236, w, 836)
        if style == "clips" and not self.lines: self.box = (0, 500, w, 1740) if tall else (0, 236, w, 1020)   # 歌詞が無ければ、その分も使う
        self.at = (1475, 1580) if tall else (912, 1010)
        if art: self._cover(art)
        self.lanes = lanes or []; {"circle": self._circle, "bars": self._bars, "clips": self._clips}[style]()
        bw, bh = self.box[2] - self.box[0], self.box[3] - self.box[1]; self.small = (bw // 8, bh // 8); sy, sx = np.mgrid[0:self.small[1], 0:self.small[0]].astype(np.float32)
        e = np.minimum(np.minimum(sy, self.small[1] - 1 - sy) / (self.small[1] * .16), 1); self.edge = Image.fromarray((e * e * (3 - 2 * e) * 255).astype(np.uint8))   # 光が範囲の端で切れないようにする
        r = np.hypot((sx - self.small[0] / 2) / (self.small[1] * .8), (sy - self.small[1] / 2) / (self.small[1] * .42)); self.pulse = np.exp(-r * r * 1.4)[..., None] * _mix(MAGENTA, (120, 60, 255), .5)
        g = np.random.default_rng(7); self.dots = [(g.uniform(), g.uniform(), g.uniform(.02, .075), int(g.integers(2, 6)), g.uniform(0, 6.28), CYAN if k % 3 else MAGENTA) for k in range(70 if tall else 80)]
        self.move, self.drift, self.rain, self.back = move, motion.drift, np.zeros(len(motion.drift)), []
        if move:                                    # 光の粒も、止まる時は止まり、音程に合わせて上下に流れる
            at = np.arange(len(motion.drift)) / FPS; self.drift = np.cumsum(np.diff(motion.drift, prepend=0) * move.read(move.speed, at)); self.rain = np.cumsum(np.clip(move.read(move.bend, at) / 12, -1.5, 1.5)) / FPS
            self.back = [((k + 1) / warp.RATE, float(move.speed[k + 1] - move.speed[k])) for k in np.flatnonzero(np.diff(move.speed) > .3)]

    def _title(self, s, f, y):
        m, p = _mask(s, f); at = (round((self.w - m.width) / 2), y - p); glow = m.filter(ImageFilter.GaussianBlur(f.size / 5)); self.base.paste(MAGENTA, at, glow.point(lambda v: v * .5)); self.base.paste(INK, at, m)

    def _label(self, s, f, y): m, p = _mask(s, f); self.base.paste(DIM, (round((self.w - m.width) / 2), y - p), m)

    def _cover(self, art):
        """サムネ用の最初の画面。エコライザーの場所にアートワークを置く。文字の位置は本編と同じ。"""
        x0, y0, x1, y1 = self.box; n = 840 if self.tall else 580; at = ((x1 - x0 - n) // 2, (y1 - y0 - n) // 2); m = Image.new("L", (n, n)); ImageDraw.Draw(m).rounded_rectangle((0, 0, n - 1, n - 1), 14, fill=255); halo = Image.new("L", (x1 - x0, y1 - y0)); halo.paste(150, (at[0] - 4, at[1] - 4, at[0] + n + 4, at[1] + n + 4))
        c = self.base.crop(self.box); c.paste(MAGENTA, mask=halo.filter(ImageFilter.GaussianBlur(9 if not self.tall else 26)).point(lambda v: int(v * .7))); c.paste(art.resize((n, n), Image.Resampling.LANCZOS), at, m); self.cover = c

    def _pose(self, t):
        """時刻tのエコライザーの(横の倍率, 縦の倍率, 下へずらす量)。止まると一本の線につぶれ、戻る時は弾む。音程が落ちると沈んでつぶれ、上がると細く伸びる。"""
        rate, _, bend = self.move.at(t); z = float(np.sign(bend)) * min(1, abs(bend) / 12) ** .55; sx, sy, dy = (1 - .16 * z, 1 + .04 * z, -.045 * z) if z > 0 else (1 - .05 * z, 1 + .3 * z, -.07 * z); sy *= 1 - .96 * (1 - rate) ** 1.5
        u, hit = next(((t - at, v) for at, v in reversed(self.back) if 0 <= t - at < .9), (0, 0)); return sx * (1 + .03 * (1 - rate)), sy * (1 - .9 * hit * math.exp(-u / .14) * math.cos(math.pi * u / .13)), dy

    def _sway(self, a, t, i):
        """エコライザーの形と色を、テープストップとピッチベンドに合わせて変える。"""
        if self.move is None: return a, self.color
        w, h = a.size; cy = self.floor if self.style == "bars" else h / 2; now = self._pose(t); rate, _, bend = self.move.at(t); drain = 1 - rate; tint = self.color
        def put(pose): sx, sy, dy = pose; sy = max(.03, sy); return a.transform(a.size, Image.Transform.AFFINE, (1 / sx, 0, w / 2 - w / 2 / sx, 0, 1 / sy, cy - (cy + dy * h) / sy), Image.Resampling.BILINEAR)
        if max(abs(now[0] - 1), abs(now[1] - 1), abs(now[2])) < .002 and not drain: return a, tint
        out = put(now)
        for k, v in ((1, .42), (2, .26), (3, .14)):      # 上下に動いた跡
            old = self._pose(t - k * .06)
            if abs(old[2] - now[2]) > .004: out = ImageChops.lighter(out, put(old).point(lambda x, v=v: int(x * v)))
        if drain > .01:
            x = np.asarray(out).copy(); g = np.random.default_rng(i); size = 110 * drain * rate        # 止まりかけの、走査線の乱れ
            for _ in range(7): y = int(g.integers(0, h)); n = int(g.integers(6, 40)); x[y:y + n] = np.roll(x[y:y + n], round(g.uniform(-size, size)), axis=1)
            y = round(cy); half = round(w * .4 * drain ** .5); line = x[y - 2:y + 2, w // 2 - half:w // 2 + half]; np.maximum(line, int(215 * drain), out=line); out = Image.fromarray(x); tint = Image.blend(tint, Image.new("RGB", tint.size, (190, 180, 200)), .75 * drain)
        if bend: tint = Image.blend(tint, Image.new("RGB", tint.size, MAGENTA if bend < 0 else (190, 255, 245)), .55 * min(1, abs(bend) / 12))
        return out, tint

    # 左右対称の棒。中央が低い音で、下に映り込みが付く
    def _bars(self):
        w, h = self.box[2] - self.box[0], self.box[3] - self.box[1]; n = BANDS if not self.tall else 24; self.per = n; span = w * (.9 if self.tall else .92); self.step = span / (n * 2); self.bw = max(4, round(self.step * .62)); self.floor = round(h * .74); self.full = self.floor - 34
        d = np.abs(np.arange(h, dtype=np.float32) - self.floor) / self.full; t = np.clip(d, 0, 1)[:, None]; col = np.where(t < .55, _mix(CYAN, (110, 90, 255), t / .55), _mix((110, 90, 255), MAGENTA, (t - .55) / .45))
        self.color = Image.fromarray(np.broadcast_to(np.clip(col, 0, 255).astype(np.uint8)[:, None], (h, w, 3)).copy()); self.fall = np.clip(110 * (1 - (np.arange(h - self.floor - 6) / (h * .2))), 0, 110).astype(np.uint8)[:, None]
        r = self.bw / 2; yy, xx = np.mgrid[0:math.ceil(r), 0:self.bw] + .5; self.cap = (np.clip(r - np.hypot(xx - r, yy - r) + .5, 0, 1) * 255).astype(np.uint8)

    def _draw_bars(self, i):
        a = np.zeros((self.color.height, self.color.width), np.uint8); v = self.m.bars[i]; v = v if self.per == BANDS else np.interp(np.linspace(0, BANDS - 1, self.per), np.arange(BANDS), v); c = len(self.cap); mid = self.color.width / 2
        for k, z in enumerate(v):
            n = max(self.bw, round(min(1, float(z)) * self.full))
            for side in (-1, 1):
                x = round(mid + side * (k + .5) * self.step - self.bw / 2); top = self.floor - n; a[top + c:self.floor, x:x + self.bw] = 255; a[top:top + c, x:x + self.bw] = self.cap
                m = min(round(n * .45), len(self.fall)); a[self.floor + 6:self.floor + 6 + m, x:x + self.bw] = self.fall[:m]
        return Image.fromarray(a)

    # 円形。真上が低い音で、左右対称に真下へ高くなる。低音で円がふくらむ
    def _circle(self):
        w, h = self.box[2] - self.box[0], self.box[3] - self.box[1]; self.r0 = h * (.235 if self.tall else .235); self.len = h * (.225 if self.tall else .2); y, x = np.mgrid[0:h, 0:w].astype(np.float32); x -= w / 2 - .5; y -= h / 2 - .5; r = np.hypot(x, y); ang = np.abs(np.arctan2(x, -y)) / math.pi * BANDS * 1.5
        k = np.minimum(ang.astype(int), BANDS * 3 // 2 - 1); off = np.abs(ang - k - .5) * math.pi / (BANDS * 1.5) * r; ok = (r > self.r0 * .9) & (r < self.r0 * 1.12 + self.len * 1.12); self.pix = np.flatnonzero(ok); self.pk, self.pr = k[ok], r[ok]
        self.gap = np.clip(self.r0 * math.pi / (BANDS * 1.5) * .33 - off[ok] + .5, 0, 1); t = np.clip((r - self.r0) / self.len, 0, 1)[..., None]; col = np.where(t < .5, _mix(CYAN, (120, 90, 255), t * 2), _mix((120, 90, 255), MAGENTA, t * 2 - 1)); self.color = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8))

    def _draw_circle(self, i):
        w, h = self.color.size; v = np.interp(np.linspace(0, BANDS - 1, BANDS * 3 // 2), np.arange(BANDS), self.m.bars[i]).astype(np.float32); r = float(self.r0 * (1 + .1 * self.m.bass[i])); a = np.zeros(w * h, np.uint8)
        a[self.pix] = (np.clip(r + 6 + v[self.pk] * self.len - self.pr + .5, 0, 1) * np.clip(self.pr - r + .5, 0, 1) * self.gap * 255).astype(np.uint8); a = Image.fromarray(a.reshape(h, w)); d = ImageDraw.Draw(a); q = r - 12; d.ellipse((w / 2 - q, h / 2 - q, w / 2 + q, h / 2 + q), outline=150, width=3)
        y = self.m.wave[i]; t = np.linspace(-1, 1, len(y)); y = np.clip(y, -1, 1) * np.cos(t * math.pi / 2) * q * .42; d.line([(w / 2 + float(b) * q * .82, h / 2 + float(c)) for b, c in zip(t, y)], fill=235, width=5, joint="curve"); return a

    # 鳴っているクリップ。右から左へ流れ、縦線の所がいまの音。縦線に届くと、ポンと飛び出して弾む。数が増えるほど1段を低くして、全部を枠に収める
    def _clips(self):
        w, h = self.box[2] - self.box[0], self.box[3] - self.box[1]; self.pps = 360 if self.tall else 480; self.head = round(w * .4); self.top = 190 if self.tall else 150; x = np.arange(w, dtype=np.float32); self.side = np.clip(np.minimum(x, w - 1 - x) / (w * .07), 0, 1)[None, :]; self._name: dict = {}
        for x in self.lanes:
            for p in x.parts:
                if p.warp and p.warp.at(p.b - 1 / warp.RATE)[0] < .25: x.spans.append((p.b - .01, p.b + FALL - SHUT + .04))      # 落ちきるまで段を閉じない
        ps = [(p, q) for x in self.lanes for q, p in zip([None, *x.parts], x.parts)]
        when = np.array([(p.a, p.b) for p, _ in ps]).reshape(-1, 2)
        for k, (p, q) in enumerate(ps):
            def late(at): same = np.flatnonzero(np.abs(when[:, at] - when[k, at]) < .02); return int(np.searchsorted(same, k)) * min(.012, (.11, .05)[at] / max(1, len(same) - 1))
            g = np.random.default_rng(k + 11); n = 12; p.late = (late(0), late(1)); p.force = (min(1, (p.a - q.a) / .6) if q else 1.0) * min(1, 6 / np.count_nonzero(np.abs(when[:, 0] - p.a) < .02)) ** .6
            self._stops(p)
            p.sparks = np.stack([(np.arange(n) + g.uniform(-.35, .35, n)) * 2 * np.pi / n, g.uniform(.6, 1.25, n), g.uniform(3.5, 7.5, n)], 1)

    def _stops(self, p):
        """テープストップで止まる時と、動き出す時を調べておく。"""
        p.rests, p.back = [], []
        if p.warp is None: return
        k0, k1 = max(0, math.ceil(p.a * warp.RATE)), max(0, math.ceil(p.b * warp.RATE - 1e-6)); v = p.warp.speed[k0:k1]
        if not len(v) or v.min() >= 1: return
        e = np.flatnonzero(np.diff(np.concatenate([[0], v <= 0, [0]]).astype(int))); p.rests = [((k0 + a) / warp.RATE, math.inf if b == len(v) else (k0 + b) / warp.RATE) for a, b in zip(e[::2], e[1::2])]
        if v[-1] < .25 and not (p.rests and p.rests[-1][1] == math.inf): p.rests.append((p.b, math.inf))      # クリップの終わりでちょうど止まる
        p.back = [(k0 + k + 1) / warp.RATE for k in np.flatnonzero(np.diff(v) > .3)]

    def _drop(self, p, t, n, turn):
        """テープストップで、クリップを下へずらす量(列ごと)。減速の間は傾いて沈み、止まると落ちる。turnは上からの段の番号で、少しずつ遅らせる。"""
        if p.warp is None or t < p.a: return None
        stop = next((a for a, b in p.rests if a <= t < b), None); drain = 1 - p.warp.at(min(t, p.b - 1 / warp.RATE))[0]; u = max(0, t - stop - turn * .025) if stop is not None else 0
        if not drain: return None
        x = np.arange(self.box[2] - self.box[0]) - self.head; return np.round(drain ** 2 * .3 * n + x * (.035 * drain ** 2 + .16 * u) + 3.4 * (self.box[3] - self.box[1]) * u * u).astype(int)

    def _rows(self, t):
        """いま出す段と、その上端・高さ。"""
        h = self.box[3] - self.box[1]; on = [(x, k) for x in self.lanes if (k := x.open(t)) > 0]; unit = min(self.top, (h - 40) / max(1e-6, sum(k for _, k in on))); y = (h - unit * sum(k for _, k in on)) / 2; out = []
        for x, k in on: out.append((x, k, round(y), round(y + unit * k) - round(y))); y += unit * k
        return out

    def _label_of(self, s, z):
        if (s, z) not in self._name: self._name[s, z] = np.asarray(_mask(s if len(s) <= 40 else s[:39] + "…", _font(True, z, 600))[0])[z // 2:-(z // 2)]
        return self._name[s, z]

    def _burst(self, a, col, p, u, y, n):
        """クリップが届いた所から弾ける、光の輪と粒。"""
        h, w = a.shape; go = 1 - .72 * math.exp(-u / .09); left = 1 - u / BURST; c = _mix(p.color, (255, 255, 255), .6); size = min(130, max(60, n * .9))
        def put(cx, cy, r, inner, v):
            x0, x1, y0, y1 = max(0, int(cx - r - 1)), min(w, int(cx + r + 2)), max(0, int(cy - r - 1)), min(h, int(cy + r + 2))
            if x1 <= x0 or y1 <= y0: return
            yy, xx = np.ogrid[y0:y1, x0:x1]; d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2, dtype=np.float32); m = np.clip(r - d + .5, 0, 1)
            if inner: m = np.minimum(m, np.clip(d - inner + .5, 0, 1))
            m = (m * v).astype(np.uint8); at = a[y0:y1, x0:x1]; g = m > at; at[g] = m[g]; col[y0:y1, x0:x1][g] = c
        r = max(2, min(size * .85 * go, y - 2, h - y - 3)); put(self.head, y, r, r - 1 - 7 * left, 235 * left ** 1.5 * p.force)
        for ang, far, big in p.sparks: put(self.head + math.cos(ang) * far * size * 1.5 * go, min(max(y + math.sin(ang) * far * size * .8 * go + 60 * u * u, 10), h - 11), big * left ** .6, 0, 255 * min(1, left * 1.8) * p.force)

    def _curl(self, p, t, n):
        """音程が曲がった分だけ、中の音符や波形を上下にずらす量(列ごと)。小さな曲がりも見えるように、小さいほど大きめに見せる。縦線より左には、曲がった跡が残る。"""
        if p.warp is None or t < p.a or not p.warp.bend.any(): return None
        s = p.warp.read(p.warp.bend, np.minimum(t + (np.arange(self.box[2] - self.box[0]) - self.head) / self.pps, min(t, p.b - 1 / warp.RATE))); dy = np.round(-np.sign(s) * _sag(np.abs(s)) * n).astype(int); return dy if dy.any() else None

    def _clip(self, a, col, dull, t, org, full, lane, k, y, n, p, u, e, ink=None, jump=0.0, scroll=0.0):
        """クリップ1つ。テープストップで遅れた分は、中身だけが枠の中で遅れ、止まると縦線の所に留まる。inkがあれば、音符と波形だけをそちらに描く。jumpはクリップごと、scrollは中身だけをずらす秒数。"""
        h, w = a.shape; org += jump * self.pps; now = min(t, p.b - 1 / warp.RATE); rate, lag, _ = p.warp.at(now) if p.warp and u >= 0 else (1, 0, 0); drain = 1 - rate; hue = _mix(p.color, (118, 108, 128), .85 * drain); slow = p.warp is not None and p.warp.lag.any()
        on, out = u >= 0 and e < 0, e >= 0; u = next((t - x for x in reversed(p.back) if 0 <= t - x), u); q = pop(u); shrink = (1 if p.rests and t >= p.rests[-1][0] else leave(e)) if out else 1; long = max(1, min(w - self.head, (p.b - p.a) * self.pps))
        sy = (1 + SMALL * q) * shrink * (1 - .3 * drain); sx = (1 + min(SMALL, REACH / long) * q) * shrink; A, B = p.a * self.pps - org, p.b * self.pps - org; pin = min(max(self.head, A), B)   # 縦線の所を動かさずに拡大する
        X = lambda s: round(pin + (s * self.pps - org - pin) * sx); x0, x1 = X(p.a), X(p.b) - 1; mid = y + n / 2; ya, yb = max(0, round(mid - n * sy / 2)), min(h, round(mid + n * sy / 2)); m = yb - ya
        if x1 <= 0 or x0 >= w or m < 2: return
        z0 = min(26, int(full * .3) // 2 * 2) if full >= 44 else 0; z = int(z0 * sy) // 2 * 2; l, r = max(0, x0), min(w, max(x1, x0 + 1)); flash = math.exp(-u / .12) * p.force if on else 0
        f = k * (min(1, .5 + u / .08) if on else min(1, shrink) * .85 if out else .32) * (1 - .25 * drain); top = ya + (round((z0 + 8) * sy) if z0 else min(3, m // 8)); bot = yb - min(4, m // 8); hit = 0.0; col[ya:yb, l:r] = _mix(hue, (255, 255, 255), .35 * flash)
        if bot <= top: return
        if p.amp is not None:
            at = ((np.arange(l, r) + .5 - pin) / sx + pin - A) / self.pps
            if slow: at = at - p.warp.read(p.warp.lag, np.minimum(p.a + at, now))
            at = at + scroll; v = np.where(at < -.02, 0, p.amp[np.clip((p.src[0] + at * p.src[1]).astype(int), 0, len(p.amp) - 1)]); v = np.minimum(1, v / max(.05, float(p.amp.max()))); c, half = (top + bot - 1) / 2, max(.5, (bot - top) / 2); off, tall = np.abs(np.arange(top, bot) - c)[:, None], np.maximum(v * half, .6)[None, :]; shape = off <= tall; rim = shape & (off > tall - max(1.5, full / 50))
            if on: hit = float(v[min(len(v) - 1, max(0, self.head - l))]) * rate
        a[ya:yb, l:r] = int(((52 + 40 * hit if p.amp is None else 30 + 16 * hit) + 60 * flash) * f); dull[ya:yb, l:r] = False; na, nc, nd = ink or (a, col, dull); tone = _mix(hue, (255, 255, 255), .35 * flash)
        if p.amp is not None: na[top:bot, l:r][shape] = int(200 * f); nc[top:bot, l:r][shape] = tone; nd[top:bot, l:r][shape] = True; na[top:bot, l:r][rim] = int(255 * f); nc[top:bot, l:r][rim] = _mix(hue, (255, 255, 255), .45)      # 広く塗るので光は弱め、輪郭を明るい線で見せる
        elif p.notes is not None and len(p.notes):
            N = p.notes - np.array([scroll, scroll, 0]) if scroll else p.notes; j = (bot - top) / (lane.high - lane.low + 1); lo, hi = t + jump - (pin + 2) / sx / self.pps - 1, t + jump + (w / sx) / self.pps + 1; G = None
            if slow:
                G = np.linspace(lo, hi, 600); F = np.maximum.accumulate(G - p.warp.read(p.warp.lag, np.clip(G, p.a, now))); lo, hi = F[0], F[-1]
            for s, end, pitch in N[(N[:, 1] > lo) & (N[:, 0] < hi)]:
                live = on and s <= t - lag + jump < end
                if slow:
                    s, end = np.interp((s, end), F, G)
                    if (end - s) * self.pps < 1: continue               # 止まっている間に過ぎた音
                th = max(j, (bot - top) * .16); yy = top + round((bot - top - th) * (lane.high - pitch) / max(1, lane.high - lane.low)); xa, xb = max(l, X(s)), min(r, max(X(end) - 2, X(s) + 3)); ye = min(bot, yy + max(1, round(th) - (1 if th > 5 else 0)))
                if xb <= xa: continue
                na[yy:ye, xa:xb] = int((255 if live else 205) * f); nc[yy:ye, xa:xb] = tone
                if live: nc[yy:ye, xa:xb] = _mix(hue, (255, 255, 255), .75)
        if on or out: a[ya:ya + 2, l:r] = int(255 * f)                      # 鳴っているクリップの上端に線を引く
        if flash > .04:                                                    # 届いた瞬間は、縁全体が光る
            d = min(m // 3, 2 + round(4 * flash)); c = _mix(hue, (255, 255, 255), .8); v = int(255 * min(1, flash * 1.6))
            for g in ((slice(ya, ya + d), slice(l, r)), (slice(yb - d, yb), slice(l, r)), (slice(ya, yb), slice(l, min(r, x0 + d)) if x0 >= 0 else slice(0, 0)), (slice(ya, yb), slice(max(l, x1 - d), r) if x1 <= w else slice(0, 0))): col[g] = c; a[g] = np.maximum(a[g], v)
        if z >= 8 and on and p.name:
            M = self._label_of(p.name, z); xs = max(x0 + 8 - z // 2, round(w * .05)); yt = ya + 3; M = M[:max(0, yb - yt), :max(0, r - xs)]
            if M.size: v = a[yt:yt + M.shape[0], xs:xs + M.shape[1]]; g = M > 40; col[yt:yt + M.shape[0], xs:xs + M.shape[1]][g] = INK; np.maximum(v, (M * f).astype(np.uint8), out=v)

    def _veil(self, ink, p, t, y, n):
        """音符と波形の絵に、ゲートの刻み・フィルターのこもり・ディレイとリバーブの残像を付ける。残像は別の絵で返す。"""
        a, c, d = ink; k = p.look; h, w = a.shape; y0, y1 = max(0, y - n), min(h, y + 2 * n); raw = a[y0:y1].astype(np.float32); hue = np.asarray(p.color, np.uint8); now = min(t, p.b - 1 / warp.RATE); back = None
        if not raw.any() or t < p.a: return None
        if k.gate is not None:                      # 刻みの形に切り、いま閉じている間は全体も暗くする
            cut = k.gate[np.clip(((t + (np.arange(w) - self.head) / self.pps) * warp.RATE).astype(int), 0, len(k.gate) - 1)]; i = int(now * warp.RATE); raw *= (.16 + .84 * cut)[None, :].astype(np.float32) * (.5 + .5 * float(k.gate[i:i + 3].mean() if i < len(k.gate) else 1))
        high, low = warp.value(k.high, now), warp.value(k.low, now)
        if high > .03: raw *= 1 - .45 * high; c[y0:y1] = _mix(c[y0:y1], (225, 235, 255), .7 * high).astype(np.uint8)
        wet = [(x, q, warp.value(v, now)) for x, q, v in k.echo]; room = [(x, warp.value(v, now)) for x, v in k.room]
        if any(v > .02 for *_, v in wet) or any(v > .02 for _, v in room):
            g = np.zeros_like(raw)
            for gap, keep, v in wet:                # こだまは、少しずつ小さく、遅れて並ぶ
                for j in range(1, 5):
                    x = round(gap * j * self.pps); z = min(1, v * 1.7) * .62 * max(.3, keep) ** ((j - 1) * .8); dy = round(n * .04 * j)
                    if 0 < x < w and z > .05: m = raw[:raw.shape[0] - dy, :-x] * z; np.maximum(g[dy:, x:], m, out=g[dy:, x:])
            for decay, v in room:                   # 響きは、後ろへにじんで消える
                m = raw * min(.75, v * 1.5); fall = .04 ** (1 / (min(4, decay) * .3 * self.pps)); x = 1
                while x < min(w, 1024): m[:, x:] = np.maximum(m[:, x:], m[:, :-x] * fall ** x); x *= 2
                np.maximum(g, np.asarray(Image.fromarray(m.astype(np.uint8)).filter(ImageFilter.GaussianBlur((2, max(2, n * .05))))), out=g)
            top = y - y0; g[:top] = 0; g[top + n:] = 0            # 残像は自分の段からはみ出さない
            edge = min(w, max(0, round(self.head + (p.b - t) * self.pps))); g[:, edge:] *= .35; b = np.zeros_like(a); b[y0:y1] = np.minimum(125, g * (1 - .5 * low)); back = (b, np.broadcast_to(hue, c.shape), np.ones_like(d))
        if low > .03:                               # こもるほど、ぼやけて暗くなる
            lone = a[y0:y1] == 0; c[y0:y1][lone] = hue; raw = np.asarray(Image.fromarray(raw.astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(.1, low * n * .06))), np.float32); raw = np.minimum(255, raw * (1 + 1.3 * low)) * (1 - .5 * low); d[y0:y1] = True
        a[y0:y1] = raw; return back

    def _shake(self, body, p, t, y, n):
        """グリッチ。横の帯ごとにずらし、色の割れた影を付ける。同じ時刻なら必ず同じ絵になる。"""
        k = int(warp.value(p.look.glitch, min(t, p.b - 1 / warp.RATE))); a, c, d = body; h, w = a.shape; y0, y1 = max(0, y - n // 2), min(h, y + n + n // 2); g = np.random.default_rng((k, int(t * 15))); A, C = a[y0:y1].copy(), c[y0:y1].copy(); at = y0
        while at < y1:
            m = int(g.integers(max(2, n // 9), max(4, n // 3))); x = round(g.uniform(-.085, .085) * w) if g.uniform() < .75 else 0; z = slice(at - y0, min(y1, at + m) - y0); A[z], C[z] = np.roll(A[z], x, 1), np.roll(C[z], x, 1); at += m
            if x > 0: A[z, :x] = 0
            elif x < 0: A[z, x:] = 0
        for x, tint in ((9, CYAN), (-9, MAGENTA)): m = np.roll(A, x, 1); q = (m > 150) & (A < 150); A[q] = 150; C[q] = tint
        a[y0:y1], c[y0:y1] = A, C

    def _draw_clips(self, t):
        w, h = self.box[2] - self.box[0], self.box[3] - self.box[1]; col = np.zeros((h, w, 3), np.uint8); a = np.zeros((h, w), np.uint8); dull = np.zeros((h, w), bool); org = t * self.pps - self.head; rows = self._rows(t); todo = []; full = int(sum(r[3] for r in rows) / max(1e-6, sum(r[1] for r in rows))); full -= min(10, max(2, full // 5))   # 開ききった段の高さ。名前を出すかは、全部の段で同じにする
        for lane, k, y, n in rows:
            n -= min(10, max(2, n // 5))
            if n < 1: continue
            for p in lane.parts:
                u, e = t - p.a - p.late[0], t - p.b - p.late[1]
                if e < (FALL if p.rests and p.rests[-1][1] == math.inf else GONE) and p.a * self.pps - org < w: todo.append(((1 if e >= 0 else 0) if u < 0 or e >= 0 else 3 - min(.5, u), lane, min(1, k), y, n, p, u, e))
        over = []; turn = {id(r[0]): q for q, r in enumerate(rows)}
        def lay(b, c, d, dy, y, n, top=False):
            """別に描いた絵を、列ごとにdyだけ下げて重ねる。topなら、下の絵より明るい所だけを置く。"""
            y0, y1 = max(0, y - n + int(dy.min())), min(h, y + 2 * n + int(dy.max()))
            if y1 <= y0: return
            at = np.arange(y0, y1)[:, None] - dy[None, :]; x = np.arange(w)[None, :]; m = np.where((at >= 0) & (at < h), b[np.clip(at, 0, h - 1), x], 0); g = (m > a[y0:y1]) if top else m > 0; a[y0:y1][g] = m[g]; col[y0:y1][g] = c[np.clip(at, 0, h - 1), x][g]; dull[y0:y1][g] = d[np.clip(at, 0, h - 1), x][g]
        new = lambda: (np.zeros_like(a), np.zeros_like(col), np.zeros_like(dull))
        for _, lane, k, y, n, p, u, e in sorted(todo, key=lambda x: x[0]):       # 弾んでいるクリップを一番上に重ねる
            dy, down = self._curl(p, t, n), self._drop(p, t, n, turn[id(lane)]); look = p.look if u >= 0 else None; now = min(t, p.b - 1 / warp.RATE); shake = look is not None and warp.value(look.glitch, now) > 0
            if down is not None and y + int(down.min()) >= h: continue             # もう画面の下
            body = new() if down is not None or shake else (a, col, dull); veil = look is not None and (look.gate is not None or look.low is not None or look.high is not None or look.echo or look.room); ink = new() if dy is not None or veil else None
            self._clip(*body, t, org, full, lane, k, y, n, p, u, e, ink, warp.value(look.jump, now) if look and t < p.b else 0.0, warp.value(look.scroll, now) if look else 0.0)
            back = self._veil(ink, p, t, y, n) if veil else None; flat = np.zeros(w, int); fall = flat if down is None else down
            if shake: [self._shake(x, p, t, y, n) for x in (body, ink) if x]
            if body[0] is not a: over.append((*body, fall, y, n))
            for x in (back, ink):
                if x: over.append((*x, fall if dy is None else dy + fall, y, n, veil))
        for x in over: lay(*x)                                                   # 曲がった音と落ちるクリップは、どの段の枠よりも手前に描く
        if rows: y0, y1 = max(0, rows[0][2] - 10), rows[-1][2] + rows[-1][3] + 4; a[y0:y1, self.head - 1:self.head + 2] = 235; col[y0:y1, self.head - 1:self.head + 2] = INK
        for _, lane, k, y, n, p, u, e in todo:
            for v in (u, *(t - x for x in p.back)):
                if 0 <= v < BURST: self._burst(a, col, p, v, y + n / 2, n)
        a = (a * self.side).astype(np.uint8); return Image.fromarray(a), Image.fromarray(col), Image.fromarray(np.where(a > 130, np.where(dull, a // 5, a), a // 5).astype(np.uint8))      # 絵、色、光の強さ

    def _lyric(self, i, big):
        if (i, big) not in self._glyph:
            x = self.lines[i]; t = fit(x.text, self.w * .88, (76 if self.tall else 72) if big else 40, 40 if big else 26, 700 if big else 500); m, p = _mask(t.lines[0], t.font); s = t.lines[0]
            self._glyph[i, big] = (m, p, [p + t.font.getlength(s[:n]) for _, _, n in x.marks], m.filter(ImageFilter.GaussianBlur(9)).point(lambda v: min(255, v * 2)) if big else None)
        return self._glyph[i, big]

    def _lyrics(self, img, t):
        i = next((k for k, x in enumerate(self.lines) if x.show <= t < x.hide), None)
        if i is None: return
        x = self.lines[i]; fade = min(1, (t - x.show) / .2, (x.hide - t) / .15); dim = (lambda m, k: m.point(lambda v: int(v * k))) ; m, p, ends, halo = self._lyric(i, True); at = (round((self.w - m.width) / 2), self.at[0] - m.height // 2); pos = p
        for (a, b, _), e in zip(x.marks, ends):
            if t >= b: pos = e
            elif t > a: pos += (e - pos) * (t - a) / max(1e-3, b - a); break
            else: break
        img.paste((8, 3, 12), at, dim(halo, fade * .8)); img.paste(INK, at, dim(m, fade))
        if pos > p: c = m.crop((0, 0, round(pos), m.height)); img.paste(CYAN, at, dim(c, fade))
        if i + 1 < len(self.lines) and self.lines[i + 1].marks[0][0] - t < 5: m, *_ = self._lyric(i + 1, False); img.paste(DIM, (round((self.w - m.width) / 2), self.at[1] - m.height // 2), dim(m, fade * .75))

    def frame(self, i: int, t: float | None = None) -> Image.Image:
        t = i / FPS if t is None else t; img = self.base.copy(); bass = float(self.m.bass[i]); drift, fall = float(self.drift[i]), float(self.rain[i]); z = self.move.at(t)[2] / 12 if self.move else 0; z = max(-1.5, min(1.5, z)); d = ImageDraw.Draw(img, "RGBA")
        for x, y, v, r, ph, col in self.dots:
            px, py = (x + math.sin(ph + drift * .25) * .02) * self.w, ((y - drift * v - fall * v * 9) % 1.04 - .02) * self.h; a = int((45 + 110 * bass) * (.55 + .45 * math.sin(ph + t * 1.7))); d.ellipse((px - r, py - r, px + r, py + r), fill=(*col, a))
            if abs(z) > .02: d.line((px, py, px, py + z * v * self.h * 1.3), fill=(*col, a // 2), width=max(1, r))
        a, color, *light = self._draw_clips(t) if self.style == "clips" else self._sway(self._draw_circle(i) if self.style == "circle" else self._draw_bars(i), t, i); part = img.crop(self.box); lit = Image.new("RGB", a.size); lit.paste(color, mask=light[0] if light else a); s = lit.resize(self.small, Image.Resampling.BOX, reducing_gap=1)
        glow = ImageChops.add(s.filter(ImageFilter.GaussianBlur(2.2)), s.filter(ImageFilter.GaussianBlur(9)).point(lambda v: min(255, int(v * 1.3)))); glow = ImageChops.add(glow, Image.fromarray(np.clip(self.pulse * (bass ** 1.5 * .32), 0, 255).astype(np.uint8))); glow = ImageChops.multiply(glow, Image.merge("RGB", [self.edge] * 3))
        part = ImageChops.screen(part, glow.resize(a.size, Image.Resampling.BICUBIC)); part.paste(color, mask=a); show = 1.0
        if self.cover and t < self.hold + CROSS: show = max(0, (t - self.hold) / CROSS); part = Image.blend(self.cover, part, show)
        img.paste(part, self.box[:2])
        if show > 0: self._lyrics(img, t)
        k = min(1, 1 if self.cover else (i + 1) / 8, (self.count - i) / (FPS if self.fade_out else 8)); return img if k >= 1 else Image.blend(Image.new("RGB", img.size), img, k)


# ---- 書き出し ----
def still(pid: str, o: dict) -> bytes:
    """文字の配置を確かめるための1枚。歌詞があれば最初の行を出す。棒の形は見本で、曲の音ではない。クリップは本物で、歌詞が無ければ一番多く鳴る所を出す。"""
    _, doc = projects.load(pid); s, e, _ = span(doc, o); lines = lyric_lines(doc, s / SR, e / SR, o.get("lyrics_track_id")) if o["lyrics"] else []
    moves, move = warp.survey(doc, s / SR, e / SR, heard(doc)); lanes = clip_lanes(doc, s / SR, e / SR, moves, warp.looks(doc, s / SR, e / SR, heard(doc))) if o["style"] == "clips" else []
    sc = Scene(o["orientation"], o["style"], o["title"] if o.get("title") is not None else doc["name"], o["author"], lines, sample_motion(20), 400, art=artwork(o.get("artwork")), lanes=lanes, move=move)
    if o.get("cover"): t = 0.0
    else: t = busiest(lanes, (e - s) / SR) if not sc.lines else (lambda m: (m[0][0] + m[-1][1]) / 2)(next((x for x in sc.lines if x.marks[-1][0] > COVER + CROSS), sc.lines[0]).marks); t = t if o.get("cover") else max(t, COVER + CROSS)
    img = sc.frame(12, t).resize((sc.w // 2, sc.h // 2), Image.Resampling.LANCZOS); b = io.BytesIO(); img.save(b, "JPEG", quality=88); return b.getvalue()


def busiest(lanes: list[Lane], sec: float) -> float:
    """一番多くの段が鳴っている時刻。クリップが無ければ9秒。"""
    ev = sorted(x for l in lanes for a, b in l.spans for x in ((max(0, a), 1), (b, -1)) if x[0] <= sec); n = best = 0; at = 9.0
    for k, (t, d) in enumerate(ev):
        n += d
        if n > best: best = n; at = t + min(1.0, (min([b for l in lanes for a, b in l.spans if b > t], default=t) - t) / 2)
    return at


def span(doc, o) -> tuple[int, int, bool]:
    """始まりと終わり(48kHzのフレーム)、曲の最後まで入るか。"""
    s, e = render.frame_range(doc, o["range"], o.get("start_tick"), o.get("end_tick")); quota.short(e - s, VIDEO_SEC, "動画"); return s, e, e >= round(TempoMap(doc["tempo_map"]).to_sec(project_end(doc)) * SR)


def _encode(sc: Scene, wav: Path, out: Path, af: str, meta: dict, progress, cancelled):
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{sc.w}x{sc.h}", "-r", str(FPS), "-i", "pipe:0", "-i", str(wav), "-map", "0:v", "-map", "1:a",
           "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-profile:v", "high", "-g", str(FPS * 2), "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
           "-af", af, "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-fflags", "+bitexact", *[x for k, v in meta.items() if v for x in ("-metadata", f"{k}={v}")], "-movflags", "+faststart", str(out)]
    n = min(4, os.cpu_count() or 2); end = time.monotonic() + render.TIMEOUT
    with tempfile.TemporaryFile() as err, ThreadPoolExecutor(n, thread_name_prefix="frame") as ex:
        p = subprocess.Popen(["sh", "-c", 'echo 900 > /proc/self/oom_score_adj 2>/dev/null; exec "$@"', "sh", *cmd], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err); timer = threading.Timer(render.TIMEOUT, p.kill); timer.start(); wait: collections.deque = collections.deque(); k = 0
        def failed(): err.seek(0); return AppError(500, "video_failed", "動画を作れませんでした", err.read().decode("utf-8", "replace")[-800:])
        try:
            while k < sc.count or wait:
                while k < sc.count and len(wait) < n * 2: wait.append(ex.submit(lambda i=k: sc.frame(i).tobytes())); k += 1
                p.stdin.write(wait.popleft().result())
                if cancelled.is_set(): raise AppError(409, "cancelled", "中止しました")
                if k % 15 == 0: progress((k - len(wait)) / sc.count)
            p.stdin.close()
            if p.wait(max(1, end - time.monotonic())) != 0: raise failed()
        except (BrokenPipeError, subprocess.TimeoutExpired): p.kill(); p.wait(); raise failed()
        finally:
            timer.cancel(); [f.cancel() for f in wait]
            if p.poll() is None: p.kill(); p.wait()


def job(pid: str, o: dict):
    _, doc = projects.load(pid); s, e, whole = span(doc, o); quota.spend((e - s) * 8, False)
    lines = lyric_lines(doc, s / SR, e / SR, o.get("lyrics_track_id")) if o["lyrics"] else []; moves, move = warp.survey(doc, s / SR, e / SR, heard(doc)); lanes = clip_lanes(doc, s / SR, e / SR, moves, warp.looks(doc, s / SR, e / SR, heard(doc))) if o["style"] == "clips" else []; title = doc["name"] if o.get("title") is None else o["title"]; art = artwork(o.get("artwork"))
    def run(progress, cancelled):
        xid = new_id("exp"); tmp = DATA / "tmp" / f"{xid}.wav"; part = DATA / "tmp" / f"{xid}.mp4"; out = DATA / "exports" / f"{xid}.mp4"
        try:
            r = render.render_docs(doc, [{"path": str(tmp)}], s, e, render.tail_seconds(doc) if whole else 0, lambda p: progress(p * .4), cancelled)
            x, _ = sf.read(tmp, dtype="float32", always_2d=True); n = len(x); count = math.ceil(n * FPS / SR); a = metrics(x); mo = analyze(x, count); del x
            # 途中から始まる・途中で終わる動画は、ぶつ切りの雑音が出ないようにする。はみ出した音は、WAVの書き出しと同じく頭打ちにする
            af = ",".join(["aformat=sample_fmts=s32", *(["afade=t=in:d=0.02"] if s else []), *([] if whole else [f"afade=t=out:st={max(0, n / SR - 1):.4f}:d=1"]), "aformat=sample_fmts=fltp"])
            _encode(Scene(o["orientation"], o["style"], title, o["author"], lines, mo, count, not whole, art, lanes, move), tmp, part, af, {"title": title, "artist": o["author"], "encoding_tool": tags.SOFTWARE}, lambda p: progress(.4 + p * .58), cancelled); part.replace(out)
            w, h = SIZES[o["orientation"]]; res = {"format": "mp4", "width": w, "height": h, "fps": FPS, "duration_sec": round(n / SR, 6), "sample_rate": SR, "frames": n, "lyric_lines": len(lines), "analysis": a, "missing_assets": r["missing_assets"]}
            f = render.add_export(out, f"{media.safe_name(title or doc['name'])}.mp4", pid, res); return {**f, **res, "copyrights": render.add_rights(doc, f["filename"], s, e, o, pid)}
        finally: tmp.unlink(missing_ok=True); part.unlink(missing_ok=True)
    return run
