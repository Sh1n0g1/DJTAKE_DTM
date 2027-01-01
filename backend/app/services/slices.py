"""スライスセッション。検出結果は元素材への参照と範囲だけで、WAVは書き出し時に初めて作る。"""
import base64
import hashlib
import io
import json
import re
import struct
import threading
import time
import zipfile
import zlib
from collections import OrderedDict

import numpy as np
import soundfile as sf

from .. import who
from ..config import DATA, LONG_SEC, SPEC, SR
from ..dsp import slicer as D
from ..errors import AppError, bad, not_found
from ..models import ExportRow, PresetRow, Session, SliceSessionRow, new_id
from ..websocket.hub import hub
from . import media, projects, quota, tags
from .commands import check
from .timeutil import TempoMap

DEFS = SPEC["slicer"]["params"]
DEFAULTS = {k: d["default"] for k, d in DEFS.items()}
NAMES = SPEC["keys"]
MAX_UNDO = 40
PITCH_CHUNK = 20 * SR


class LRU:
    """解析結果のキャッシュ。合計バイト数で上限を決める。"""

    def __init__(self, limit):
        self.limit, self.size, self.d, self.lock = limit, 0, OrderedDict(), threading.Lock()

    def get(self, key, make, size):
        with self.lock:
            if key in self.d:
                self.d.move_to_end(key); return self.d[key][0]
        with media.lock_for(f"slicer:{key}"):
            with self.lock:
                if key in self.d:
                    return self.d[key][0]
            v = make(); n = size(v)
            with self.lock:
                self.d[key] = (v, n); self.size += n
                while self.size > self.limit and len(self.d) > 1:
                    self.size -= self.d.popitem(last=False)[1][1]
        with media._guard:
            media._locks.pop(f"slicer:{key}", None)
        return v


CACHE = LRU(400 * 1024**2)


def pcm(mid: str) -> np.ndarray:
    """内部WAV(float32)をmemmapで開く。デコードもメモリへの全読み込みも起きない。"""
    def open_():
        p = media.wav_path(mid)
        with open(p, "rb") as f:
            f.seek(12); ch = 1
            while len(h := f.read(8)) == 8:
                cid, n = h[:4], struct.unpack("<I", h[4:])[0]
                if cid == b"fmt ":
                    b = f.read(n); fmt, ch, _, _, _, bits = struct.unpack("<HHIIHH", b[:16])
                    if bits != 32: raise bad("内部PCMの形式が想定と異なります")
                    f.seek(n & 1, 1)
                elif cid == b"data":
                    at = f.tell(); return np.memmap(p, "<f4", "r", at, (min(n, p.stat().st_size - at) // (4 * ch), ch))
                else:
                    f.seek(n + (n & 1), 1)
        raise bad("音声データがありません")
    media.get(mid)
    return CACHE.get(("pcm", mid), open_, lambda v: 1024)


def env_of(mid, p) -> D.Envelope:
    media.get(mid); w, h = p["rms_window_ms"], p["hop_length_ms"]
    return CACHE.get(("env", mid, w, h), lambda: D.envelope(pcm(mid), SR, w, h), lambda v: v.db.nbytes)


def strength_of(mid):
    media.get(mid)
    return CACHE.get(("onset", mid), lambda: D.onset_strength(pcm(mid)), lambda v: v.nbytes)


def bands_of(mid):
    media.get(mid)
    return CACHE.get(("voice", mid), lambda: D.voice_bands(pcm(mid)), lambda v: v.nbytes)


def pitch_range(mid, a, b):
    """[a,b)の音程トラック。20秒ごとに計算してキャッシュする。"""
    x, hop, k = pcm(mid), int(SR * D.PITCH_HOP_SEC), int(PITCH_CHUNK / SR / D.PITCH_HOP_SEC); parts = []
    def make(i):
        lo = max(0, i * PITCH_CHUNK - SR // 10); m, c = D.pitch_track(x[lo:min(len(x), (i + 1) * PITCH_CHUNK + SR // 10)]); s = (i * PITCH_CHUNK - lo) // hop
        return m[s:s + k], c[s:s + k]
    i0 = a // PITCH_CHUNK
    for i in range(i0, max(i0 + 1, -(-b // PITCH_CHUNK))):
        parts.append(CACHE.get(("pitch", mid, i), lambda i=i: make(i), lambda v: v[0].nbytes * 2))
    m, c = np.concatenate([q[0] for q in parts]), np.concatenate([q[1] for q in parts]); s = a // hop - i0 * k
    return m[s:s + (b - a) // hop + 1], c[s:s + (b - a) // hop + 1]


def note_name(m):
    return None if m is None else f"{NAMES[m % 12]}{m // 12 - 1}"


# ---- パラメータ ----
def resolve(params: dict, preset: str | None, base: dict | None = None) -> dict:
    p = dict(params)
    if "detect_pitch" in p: p["pitch_detection"] = p.pop("detect_pitch")
    pre = {}
    if preset:
        pre = SPEC["slicer"]["presets"].get(preset)
        if pre is None:
            with Session() as s:
                r = s.query(PresetRow).filter(PresetRow.owner == who.uid(), PresetRow.kind == "slicer", PresetRow.name == preset).first()
            if not r: raise bad(f"プリセットがありません: {preset}", {"available": list(SPEC["slicer"]["presets"])})
            pre = {k: v for k, v in r.data.items() if k in DEFS}
    given = check(DEFS, {k: v for k, v in p.items() if v is not None}); out = {**(base or DEFAULTS), **pre, **given}
    if out["release_threshold_db"] > out["threshold_db"]:
        if "release_threshold_db" in given and "threshold_db" in given:
            raise bad("release_threshold_db は threshold_db 以下にしてください")
        if "release_threshold_db" in given: out["threshold_db"] = min(0, out["release_threshold_db"])
        else: out["release_threshold_db"] = max(-96, out["threshold_db"] - 6)
    return out


def find(mid, p, a, b):
    whole = lambda: pitch_range(mid, 0, len(pcm(mid)))[0]
    return D.detect(pcm(mid), p, env_of(mid, p), lambda: strength_of(mid), whole, a, b, bands=lambda: bands_of(mid))


# ---- スライス ----
def measure(mid, a, b, pitch=True) -> dict:
    def make():
        x = pcm(mid)[a:b]; r = D.stats(x)
        return r
    r = dict(CACHE.get(("st", mid, a, b), make, lambda v: 512))
    if pitch and b - a >= SR * 0.03:
        e = env_of(mid, DEFAULTS); hop = int(SR * D.PITCH_HOP_SEC); m, c = pitch_range(mid, a, b)
        i = np.minimum((a // hop + np.arange(len(m))) * hop // e.hop, len(e.db) - 1)
        r |= D.pitch_of(m, c, e.db[i])
    else:
        r |= {"pitch_hz": None, "root_note": None, "cents": None, "pitch_confidence": None}
    return r


def make_slice(sid, mid, a, b, p, **kw) -> dict:
    s = {"id": f"slc_{sid[4:]}_{new_id('x')[2:10]}", "name": "", "start_frame": int(a), "end_frame": int(b), "gain_db": 0.0, "fade_in_ms": p["fade_in_ms"], "fade_out_ms": p["fade_out_ms"], "reverse": False,
         "pitch_correction": False, "enabled": True, "locked": False, "root_manual": False, **kw}
    s.update({k: v for k, v in measure(mid, a, b, p["pitch_detection"]).items()})
    if p["normalize"] and s["peak_dbfs"] is not None and "gain_db" not in kw:
        s["gain_db"] = round(p["normalize_target_db"] - s["peak_dbfs"], 2)
    return s


def rebound(mid, s, a, b, p):
    """範囲を変え、測定値を取り直す。手動で決めたルート音は残す。"""
    keep = (s["root_note"], s["cents"]) if s["root_manual"] else None
    s["start_frame"], s["end_frame"] = int(a), int(b); s.update(measure(mid, a, b, p["pitch_detection"] or s["pitch_hz"] is not None))
    if keep: s["root_note"], s["cents"] = keep


def public(sid, mid, s, i) -> dict:
    return {"id": s["id"], "session_id": sid, "source_media_id": mid, "index": i, "name": s["name"] or f"Sample_{i + 1:03d}", "start_frame": s["start_frame"], "end_frame": s["end_frame"], "sample_rate": SR,
            "duration_ms": round((s["end_frame"] - s["start_frame"]) * 1000 / SR, 3), "note": note_name(s["root_note"]),
            **{k: s[k] for k in ("pitch_hz", "root_note", "cents", "pitch_confidence", "peak_dbfs", "rms_dbfs", "spectral_centroid_hz", "zero_crossing_rate", "attack_ms", "gain_db", "fade_in_ms", "fade_out_ms", "reverse", "pitch_correction", "enabled", "locked")}}


def out(r: SliceSessionRow, envelope=False) -> dict:
    st = r.state; ss = st["slices"]
    d = {"id": r.id, "media_id": r.media_id, "media": media.to_dict(media.get(r.media_id)), "revision": r.revision, "params": st["params"], "preset": st.get("preset"), "mapping": st.get("mapping"), "range": st["range"],
         "slices": [public(r.id, r.media_id, s, i) for i, s in enumerate(ss)], "count": len(ss), "can_undo": bool(r.undo), "can_redo": bool(r.redo), "warnings": st.get("warnings", [])}
    if envelope:
        e = env_of(r.media_id, st["params"]); k = max(1, -(-len(e.db) // 60000)); v = np.maximum.reduceat(e.db, np.arange(0, len(e.db), k))
        d["envelope"] = {"hop_frames": e.hop * k, "db": np.round(v.astype(float), 1).tolist()}
    return d


pack = lambda st: base64.b64encode(zlib.compress(json.dumps(st, separators=(",", ":")).encode())).decode()
unpack = lambda t: json.loads(zlib.decompress(base64.b64decode(t)))


def load(sid) -> SliceSessionRow:
    with Session() as s:
        if (r := s.get(SliceSessionRow, sid)) and r.owner == who.uid(): return r
    raise not_found("スライスセッション", sid)


def edit(sid, fn, coalesce: str | None = None) -> dict:
    """状態を書き換え、1操作=1 Undoとして保存する。"""
    quota.spend(0)
    with media.lock_for(sid):
        r = load(sid); old = pack(r.state); st = unpack(old); fn(r, st)
        st["slices"].sort(key=lambda s: (s["start_frame"], s["end_frame"]))
        now = time.time(); last = r.state.get("last") or {}
        # スライダーを連続で動かした再解析は、まとめて1回のUndoで戻せるようにする
        joined = coalesce is not None and last.get("key") == coalesce and now - last.get("t", 0) < 2 and r.undo
        st["last"] = {"key": coalesce, "t": now}
        with Session() as s:
            q = s.get(SliceSessionRow, sid)
            if not joined: q.undo = [*r.undo, old][-MAX_UNDO:]
            q.redo = []; q.state = st; q.revision = r.revision + 1; q.updated_at = now; s.commit()
            hub.broadcast_user(who.uid(), {"type": "slices", "session_id": sid, "revision": q.revision})
            return out(q)


def undo(sid, redo=False) -> dict:
    with media.lock_for(sid):
        r = load(sid); src = r.redo if redo else r.undo
        if not src: raise AppError(409, "nothing_to_" + ("redo" if redo else "undo"), "やり直す操作がありません" if redo else "元に戻す操作がありません")
        st = unpack(src[-1]); st["last"] = None
        with Session() as s:
            q = s.get(SliceSessionRow, sid); cur = pack(r.state)
            if redo: q.redo = r.redo[:-1]; q.undo = [*r.undo, cur][-MAX_UNDO:]
            else: q.undo = r.undo[:-1]; q.redo = [*r.redo, cur]
            q.state = st; q.revision = r.revision + 1; q.updated_at = time.time(); s.commit()
            hub.broadcast_user(who.uid(), {"type": "slices", "session_id": sid, "revision": q.revision})
            return out(q)


def fill(sid, mid, st, keep_locked=True):
    p, (a, b) = st["params"], st["range"]; old = st["slices"]
    lock = [s for s in old if s["locked"]] if keep_locked else []
    # 手動モードは再検出しても、ユーザーが置いた区間をそのまま使う
    if p["mode"] == "manual" and old and keep_locked:
        return
    regions = D.avoid(find(mid, p, a, b), [(s["start_frame"], s["end_frame"]) for s in lock], max(16, round(p["min_duration_ms"] * SR / 1000)))
    st["warnings"] = [] if regions or lock else ["条件に合う音が見つかりませんでした。スレッショルドを下げるか、自動推定を試してください"]
    if len(regions) > 4000: raise bad(f"分割数が多すぎます({len(regions)})。最小長や感度を見直してください")
    st["slices"] = lock + [make_slice(sid, mid, *r, p) for r in regions]


def create(mid, params, preset=None, start=0, end=None, mapping=None, auto_threshold=False) -> dict:
    m = media.get(mid); a, b = max(0, start or 0), min(m.frames, end or m.frames)
    if b - a < 16: raise bad("範囲が空です")
    p = resolve(params, preset); sid = new_id("sls")
    if auto_threshold: p |= {k: v for k, v in threshold(mid, p, a, b).items() if k in ("threshold_db", "release_threshold_db") and v is not None}
    if mapping and mapping.get("mode"): p["auto_mapping"] = mapping["mode"]
    st = {"params": p, "preset": preset, "mapping": mapping, "range": [a, b], "slices": [], "warnings": [], "last": None}
    quota.spend(0); fill(sid, mid, st); r = SliceSessionRow(id=sid, media_id=mid, revision=1, state=st, undo=[], redo=[])
    with Session() as s:
        s.add(r); s.commit()
    hub.broadcast_user(who.uid(), {"type": "slices", "session_id": sid, "revision": 1})
    return out(r)


def threshold(mid, p=None, a=0, b=None):
    return D.estimate_threshold(env_of(mid, p or DEFAULTS), a, b)


def reanalyze(sid, params, preset=None, auto_threshold=False):
    def fn(r, st):
        st["params"] = resolve(params, preset, st["params"])
        if preset: st["preset"] = preset
        if auto_threshold: st["params"] |= {k: v for k, v in threshold(r.media_id, st["params"], *st["range"]).items() if k in ("threshold_db", "release_threshold_db") and v is not None}
        # 割り当て方は検出に関係しない。検出し直すと、手で直した境界が消える
        if preset or auto_threshold or set(params) != {"auto_mapping"}: fill(sid, r.media_id, st)
    return edit(sid, fn, None if preset or auto_threshold else "params:" + ",".join(sorted(params)))


# ---- 手動編集 ----
def pick(st, ids=None):
    if ids is None: return [s for s in st["slices"] if s["enabled"]]
    by = {s["id"]: s for s in st["slices"]}
    if miss := [i for i in ids if i not in by]: raise not_found("スライス", miss[0])
    return [by[i] for i in dict.fromkeys(ids)]


def bounds(mid, a, b):
    n = media.get(mid).frames; a, b = max(0, int(a)), min(n, int(b))
    if b - a < 16: raise bad("スライスが短すぎるか、開始が終了より後です")
    return a, b


def rng(v, lo, hi, what):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi: raise bad(f"{what} は {lo}〜{hi} の数値で指定してください")
    return v


def op_update(r, st, body):
    for u in body.get("slices") or []:
        s = pick(st, [u.get("id")])[0]
        if "start_frame" in u or "end_frame" in u:
            rebound(r.media_id, s, *bounds(r.media_id, u.get("start_frame", s["start_frame"]), u.get("end_frame", s["end_frame"])), st["params"])
        if "name" in u: s["name"] = media.safe_name(u["name"]) if u["name"] else ""
        if "gain_db" in u: s["gain_db"] = float(rng(u["gain_db"], -96, 96, "gain_db"))
        for k in ("fade_in_ms", "fade_out_ms"):
            if k in u: s[k] = float(rng(u[k], 0, 5000, k))
        for k in ("reverse", "enabled", "locked", "pitch_correction"):
            if k in u: s[k] = bool(u[k])
        if "root_note" in u:
            if u["root_note"] is None: s["root_manual"] = False; rebound(r.media_id, s, s["start_frame"], s["end_frame"], st["params"])
            else: s["root_note"] = int(rng(u["root_note"], 0, 127, "root_note")); s["root_manual"] = True; s["cents"] = s["cents"] if s["pitch_hz"] else 0.0


def op_split(r, st, body):
    s = pick(st, [body.get("id")])[0]; f = body.get("frame"); a, b = s["start_frame"], s["end_frame"]
    if not isinstance(f, int) or not a + 16 <= f <= b - 16: raise bad("分割位置はスライスの内側に指定してください", {"start_frame": a, "end_frame": b})
    n = make_slice(r.id, r.media_id, f, b, st["params"], gain_db=s["gain_db"], reverse=s["reverse"], pitch_correction=s["pitch_correction"], enabled=s["enabled"], locked=s["locked"], fade_out_ms=s["fade_out_ms"])
    rebound(r.media_id, s, a, f, st["params"]); st["slices"].append(n)


def op_merge(r, st, body):
    ss = sorted(pick(st, body.get("ids") or []), key=lambda s: s["start_frame"])
    if len(ss) < 2: raise bad("結合するスライスを2つ以上指定してください")
    a, b = ss[0]["start_frame"], max(s["end_frame"] for s in ss); drop = {s["id"] for s in ss[1:]}
    # 間に挟まれた指定外のスライスも、範囲に含まれるので一緒にまとめる
    drop |= {s["id"] for s in st["slices"] if s is not ss[0] and s["start_frame"] >= a and s["end_frame"] <= b}
    ss[0]["fade_out_ms"] = ss[-1]["fade_out_ms"]; ss[0]["locked"] = any(s["locked"] for s in ss)
    st["slices"] = [s for s in st["slices"] if s["id"] not in drop]; rebound(r.media_id, ss[0], a, b, st["params"])


def op_add(r, st, body):
    a, b = bounds(r.media_id, body.get("start_frame", 0), body.get("end_frame", 0)); st["slices"].append(make_slice(r.id, r.media_id, a, b, st["params"]))


def op_remove(r, st, body):
    ids = {s["id"] for s in pick(st, body.get("ids") or [])}; st["slices"] = [s for s in st["slices"] if s["id"] not in ids]


def op_reset(r, st, body):
    fill(r.id, r.media_id, st, keep_locked=False)


def op_batch(r, st, body):
    ss, act, v, mid, p = pick(st, body.get("ids")), body.get("action"), body.get("value"), r.media_id, st["params"]
    if act not in ("normalize", "trim_silence", "fade_in", "fade_out", "reverse", "pitch_correction", "detect_root", "rename"): raise bad(f"不明なaction: {act}")
    if act == "normalize": v = rng(-1.0 if v is None else v, -60, 0, "value(dBFS)")
    if act in ("fade_in", "fade_out"): v = rng(5.0 if v is None else v, 0, 5000, "value(ms)")
    if act == "trim_silence": v = rng(p["release_threshold_db"] if v is None else v, -96, 0, "value(dBFS)")
    for n, s in enumerate(sorted(ss, key=lambda s: s["start_frame"])):
        if act == "normalize":
            if s["peak_dbfs"] is not None: s["gain_db"] = round(v - s["peak_dbfs"], 2)
        elif act == "trim_silence":
            h = np.flatnonzero(D._amp(pcm(mid), s["start_frame"], s["end_frame"]) >= 10 ** (v / 20))
            if len(h) and h[-1] + 1 - h[0] >= 16: rebound(mid, s, s["start_frame"] + h[0], s["start_frame"] + h[-1] + 1, p)
        elif act in ("fade_in", "fade_out"): s[act + "_ms"] = float(v)
        elif act == "reverse": s["reverse"] = (not s["reverse"]) if v is None else bool(v)
        elif act == "pitch_correction": s["pitch_correction"] = True if v is None else bool(v)
        elif act == "detect_root": precise(mid, s)
        else: s["name"] = "_".join(x for x in (media.safe_name(str(v)) if v else media.get(mid).name, f"{n + 1:03d}", note_name(s["root_note"])) if x)


def precise(mid, s):
    """pYINで代表音程を測り直す。"""
    from ..dsp.pitch import analyze
    d = analyze(np.asarray(pcm(mid)[s["start_frame"]:min(s["end_frame"], s["start_frame"] + 10 * SR)]))
    s.update(pitch_hz=d["frequency_hz"], root_note=d["midi_note"], cents=d["cents"], pitch_confidence=d["voiced_probability"], root_manual=False)


OPS = {"update": op_update, "split": op_split, "merge": op_merge, "add": op_add, "remove": op_remove, "batch": op_batch, "reset": op_reset}


def patch(sid, body: dict) -> dict:
    if body.get("op") not in OPS: raise bad(f"不明なop: {body.get('op')}", {"available": list(OPS)})
    return edit(sid, lambda r, st: OPS[body["op"]](r, st, body))


def session_of(slice_id: str) -> str:
    m = re.fullmatch(r"slc_([0-9a-f]{12})_[0-9a-f]{8}", slice_id)
    if not m: raise not_found("スライス", slice_id)
    return "sls_" + m[1]


def get_slice(slice_id):
    r = load(session_of(slice_id))
    for i, s in enumerate(r.state["slices"]):
        if s["id"] == slice_id: return r, s, i
    raise not_found("スライス", slice_id)


def slice_dict(slice_id):
    r, s, i = get_slice(slice_id); return public(r.id, r.media_id, s, i)


def merge_neighbor(slice_id, with_=None, direction="next"):
    r, _, i = get_slice(slice_id); ss = r.state["slices"]
    if not with_:
        j = i + (1 if direction == "next" else -1)
        if not 0 <= j < len(ss): raise bad("隣のスライスがありません")
        with_ = ss[j]["id"]
    return patch(r.id, {"op": "merge", "ids": [slice_id, with_]})


# ---- 音声化 ----
def audio(mid, s) -> np.ndarray:
    quota.short(s["end_frame"] - s["start_frame"], LONG_SEC, "スライス")
    x = np.array(pcm(mid)[s["start_frame"]:s["end_frame"]], np.float32)
    if s["pitch_correction"] and s["cents"]:
        n = len(x); base = DATA / "tmp" / new_id("pc"); a, b = base.with_suffix(".in.wav"), base.with_suffix(".out.wav")
        try:
            sf.write(a, x, SR, subtype="FLOAT"); media.run(["rubberband", "-q", "--fine", "-p", str(round(-s["cents"] / 100, 4)), str(a), str(b)], timeout=120)
            y, _ = sf.read(b, dtype="float32", always_2d=True); x = y[:n] if len(y) >= n else np.pad(y, ((0, n - len(y)), (0, 0)))
        finally:
            a.unlink(missing_ok=True); b.unlink(missing_ok=True)
    if s["reverse"]: x = x[::-1].copy()
    t, n, g = np.arange(len(x), dtype=np.float32), len(x), np.full(len(x), 10 ** (s["gain_db"] / 20), np.float32)
    if (f := s["fade_in_ms"] * SR / 1000) >= 1: g *= np.clip(t / f, 0, 1)
    if (f := s["fade_out_ms"] * SR / 1000) >= 1: g *= np.clip((n - 1 - t) / f, 0, 1)
    return x * g[:, None]


def paid(p):
    """書いたファイルを容量に数える。入らなければ消す。"""
    try: quota.spend(p.stat().st_size)
    except AppError: p.unlink(missing_ok=True); raise


def register(eid, filename, path, mime, info):
    with Session() as s:
        s.merge(ExportRow(id=eid, filename=filename, path=str(path), mime=mime, info=info)); s.commit()
    return f"/api/v1/exports/{eid}"


def preview(slice_id) -> dict:
    r, s, i = get_slice(slice_id); key = json.dumps([r.media_id, *(s[k] for k in ("start_frame", "end_frame", "gain_db", "fade_in_ms", "fade_out_ms", "reverse", "pitch_correction", "cents")), *([] if who.uid() == who.LOCAL else [who.uid()])])  # 共有の教材でも、試聴のファイルは人ごとに分ける
    eid = "exp_" + hashlib.sha256(key.encode()).hexdigest()[:12]; p = DATA / "exports" / f"{eid}.wav"
    if not p.exists():
        quota.spend((s["end_frame"] - s["start_frame"]) * 8, False); media.write_wav(p, audio(r.media_id, s)); paid(p)
    return {"url": register(eid, public(r.id, r.media_id, s, i)["name"] + ".wav", p, "audio/wav", {"kind": "slice_preview", "slice_id": slice_id})}


FMT = {"wav16": "PCM_16", "wav24": "PCM_24", "wav32f": "FLOAT"}


def export(sid, ids=None, fmt="wav24") -> dict:
    if fmt not in FMT: raise bad(f"formatは {list(FMT)} から選んでください")
    r = load(sid); ss = pick(r.state, ids)
    if not ss: raise bad("書き出すスライスがありません")
    quota.spend(sum(s["end_frame"] - s["start_frame"] for s in ss) * 8, False)
    idx = {s["id"]: i for i, s in enumerate(r.state["slices"])}; eid = new_id("exp"); path = DATA / "exports" / f"{eid}.zip"; meta = []
    try:
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            for s in ss:
                d = public(sid, r.media_id, s, idx[s["id"]]); x = audio(r.media_id, s); b = io.BytesIO()
                safe = re.sub(r'[<>:"|?*]', "_", d["name"]).rstrip(". ") or "sample"; name = safe if re.match(r"Sample_\d+$", safe) else f"{d['index'] + 1:03d}_{safe}"
                sf.write(b, x if fmt == "wav32f" else np.clip(x, -1, 1), SR, format="WAV", subtype=FMT[fmt]); tags.wav(b); z.writestr(f"{name}.wav", b.getvalue()); meta.append({**d, "file": f"{name}.wav"})
            z.writestr("slices.json", json.dumps(meta, ensure_ascii=False, indent=1))
    except Exception:
        path.unlink(missing_ok=True); raise
    fn = f"{media.get(r.media_id).name}_slices.zip"
    paid(path)
    return {"export_id": eid, "url": register(eid, fn, path, "application/zip", {"kind": "slices", "session_id": sid, "count": len(ss)}), "filename": fn, "count": len(ss)}


# ---- マッピングとプロジェクトへの反映 ----
def build_zones(r, ss, mp: dict):
    """マッピング方式に従って create_sampler のゾーン定義を作る。"""
    mode = mp.get("mode") or r.state["params"]["auto_mapping"]; mode = "chromatic" if mode in ("none", None) else mode
    first = mp.get("start_note"); first = 36 if first is None else int(rng(first, 0, 127, "start_note")); idx = {s["id"]: i for i, s in enumerate(r.state["slices"])}
    zones, info, warn, params, dup = [], [], [], {}, mp.get("duplicates") or "round_robin"
    def add(s, lo, hi, root, track, one, **kw):
        fine = -s["cents"] if s["cents"] and (track or s["pitch_correction"]) else 0
        zones.append({"media_id": r.media_id, "start": s["start_frame"], "end": s["end_frame"], "root_note": root, "name": public(r.id, r.media_id, s, idx[s["id"]])["name"],
                      "params": {"key_low": lo, "key_high": hi, "fine_tune": round(max(-100, min(100, fine)), 2), "gain": max(-48, min(24, s["gain_db"])), "fade_in": s["fade_in_ms"], "fade_out": s["fade_out_ms"], "reverse": s["reverse"], "one_shot": one, "key_track": track, **{k: v for k, v in kw.items() if k.startswith("vel")}}})
        info.append({"slice_id": s["id"], "key_low": lo, "key_high": hi, "root_note": root, **kw})
    if mode in ("chromatic", "drum"):
        room = 128 - first
        if len(ss) > room: warn.append(f"鍵盤に収まらない{len(ss) - room}個は割り当てていません")
        for n, s in enumerate(ss[:room]):
            add(s, first + n, first + n, first + n, False, True, **({"bank": n // 16, "pad": n % 16} if mode == "drum" else {}))
        if mode == "drum": params["drum_mode"] = True
    elif mode == "instrument":
        rid = mp.get("root_slice_id"); s = pick(r.state, [rid])[0] if rid else next((s for s in ss if s["root_note"] is not None), ss[0])
        if s["root_note"] is None: warn.append("音程を判定できないため、ルート音をC4に仮設定しました。手動で指定してください")
        add(s, 0, 127, 60 if s["root_note"] is None else s["root_note"], True, False)
    elif mode == "pitch":
        by: dict[int, list] = {}
        for s in ss:
            if s["root_note"] is not None: by.setdefault(s["root_note"], []).append(s)
        if n := len(ss) - sum(map(len, by.values())): warn.append(f"音程を判定できない{n}個は割り当てていません。chromaticかdrumを使ってください")
        if not by: raise bad("音程を判定できたスライスがありません。chromaticかdrumを使ってください")
        if dup not in ("round_robin", "velocity", "random", "manual"): raise bad("duplicatesは round_robin / velocity / random / manual です")
        for k, g in sorted(by.items()):
            if dup == "manual":
                sel = (mp.get("selection") or {}).get(str(k)); g = pick(r.state, [sel]) if sel else [max(g, key=lambda s: s["end_frame"] - s["start_frame"])]
            if dup == "velocity" and len(g) > 1:
                g = sorted(g, key=lambda s: s["rms_dbfs"] if s["rms_dbfs"] is not None else -200)[-127:]; e = [round(127 * i / len(g)) for i in range(len(g) + 1)]
                for i, s in enumerate(g): add(s, k, k, k, True, False, vel_low=e[i] + 1, vel_high=e[i + 1])
            else:
                for s in g: add(s, k, k, k, True, False)
        if dup in ("round_robin", "random"): params["zone_select"] = dup
    else: raise bad(f"不明なマッピング: {mode}")
    if len(zones) > 512: raise bad("一度に割り当てられるのは512個までです")
    return zones, info, warn, params


def auto_map(sid, body: dict, actor="api") -> dict:
    r = load(sid); ss = pick(r.state, body.get("slice_ids")); ss.sort(key=lambda s: s["start_frame"]); pid = body["project_id"]; _, doc = projects.load(pid)
    if not ss: raise bad("割り当てるスライスがありません")
    mp = {**(r.state.get("mapping") or {}), **{k: v for k, v in (body.get("mapping") or {}).items() if v is not None}}; zones, info, warn, params = build_zones(r, ss, mp)
    tid = body.get("track_id"); name = body.get("sampler_name") or media.get(r.media_id).name; new_track = not tid and body.get("create_track", True)
    cmds = [{"type": "create_sampler", "parameters": {"name": name[:100], "zones": zones, "params": params, "create_track": new_track}}]
    if tid: cmds.append({"type": "update_track", "parameters": {"track_id": tid, "sampler_id": "$0.sampler_id"}})
    if body.get("create_midi"):
        if not tid and not new_track: raise bad("MIDIクリップを作るにはトラックが必要です")
        tm, st = TempoMap(doc["tempo_map"]), round(body.get("start") or 0); key = {}
        for i in info: key.setdefault(i["slice_id"], (i["key_low"] if i["key_low"] == i["key_high"] else i["root_note"], i.get("vel_high", 100)))
        t0, f0 = tm.to_sec(st), ss[0]["start_frame"]; notes = []
        for s in ss:
            if s["id"] not in key: continue
            a, b = (tm.to_tick(t0 + (s[k] - f0) / SR) - st for k in ("start_frame", "end_frame")); k, v = key[s["id"]]
            notes.append({"pitch": k, "start": max(0, round(a)), "duration": max(1, round(b - a)), "velocity": min(127, max(1, v))})
        ln = -(-max(n["start"] + n["duration"] for n in notes) // 3840) * 3840; cmds.append({"type": "create_midi_clip", "parameters": {"track_id": tid or "$0.track_id", "start": st, "length": ln, "name": name[:200], "notes": notes}})
    x = projects.execute(pid, cmds, actor, label=f"スライスをサンプラーに割り当て ({len(info)}個)"); q = x["results"]
    return {"sampler_id": q[0]["sampler_id"], "track_id": tid or q[0].get("track_id"), "clip_id": q[-1].get("clip_id"), "mapping": info, "warnings": warn, "revision": x["revision"], "transaction_id": x["transaction_id"]}


def apply(sid, body: dict, actor="api") -> dict:
    target = body.get("target", "sampler")
    if target == "sampler": return auto_map(sid, body, actor)
    r = load(sid); ss = sorted(pick(r.state, body.get("slice_ids")), key=lambda s: s["start_frame"]); pid = body["project_id"]; _, doc = projects.load(pid); tm = TempoMap(doc["tempo_map"])
    if not ss: raise bad("適用するスライスがありません")
    if target == "split_clip":
        c = doc["clips"].get(body.get("clip_id") or "")
        if not c: raise not_found("クリップ", str(body.get("clip_id")))
        if c["type"] != "audio" or c["media_id"] != r.media_id: raise bad("このスライスと同じ素材のオーディオクリップを指定してください")
        a, b, t0 = c["offset"], c["offset"] + c["length"], tm.to_sec(c["start"])
        fs = sorted({f for s in ss for f in (s["start_frame"], s["end_frame"]) if a < f < b})
        if not fs: raise bad("クリップの範囲内に分割位置がありません")
        ticks = [tm.to_tick(t0 + ((b - f) if c["reverse"] else (f - a)) * c["stretch"] / SR) for f in fs]
        x = projects.execute(pid, [{"type": "split_clip", "parameters": {"clip_id": body["clip_id"], "ticks": ticks}}], actor, label="スライス位置でクリップを分割")
        return {"clip_ids": x["results"][0]["clip_ids"], "track_id": c["track_id"], "revision": x["revision"], "transaction_id": x["transaction_id"]}
    if target != "clips": raise bad("targetは sampler / clips / split_clip です")
    tid, cmds = body.get("track_id"), []
    if not tid: cmds.append({"type": "create_track", "parameters": {"type": "audio", "name": media.get(r.media_id).name[:100]}})
    st = body.get("start") or 0; t0, f0 = tm.to_sec(st), ss[0]["start_frame"]; at = []
    for s in ss:
        n = s["end_frame"] - s["start_frame"]; at.append(len(cmds)); f = lambda k: min(n // 2, round(s[k] * SR / 1000))
        cmds.append({"type": "create_audio_clip", "parameters": {"track_id": tid or "$0.track_id", "media_id": r.media_id, "start": tm.to_tick(t0 + (s["start_frame"] - f0) / SR), "offset": s["start_frame"], "length": n, "name": s["name"] or None, "gain_db": max(-96, min(36, s["gain_db"]))}})
        cmds.append({"type": "update_clip", "parameters": {"clip_id": f"${at[-1]}.clip_id", "fade_in": f("fade_in_ms"), "fade_out": f("fade_out_ms"), "reverse": s["reverse"], **({"pitch": round(-s["cents"] / 100, 3)} if s["pitch_correction"] and s["cents"] else {})}})
    x = projects.execute(pid, cmds, actor, label=f"スライスをクリップとして配置 ({len(ss)}個)")
    return {"track_id": tid or x["results"][0]["track_id"], "clip_ids": [x["results"][i]["clip_id"] for i in at], "revision": x["revision"], "transaction_id": x["transaction_id"]}
