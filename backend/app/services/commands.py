"""全編集コマンド。1関数=1コマンドで、引数のPydanticモデルがそのままJSON Schemaになる。
handlerは渡された文書(コピー)を直接書き換え、作成したIDなどを返す。"""
import random
import re
import time
from contextvars import ContextVar
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..config import PPQ, SPEC, SR
from ..errors import AppError, bad, not_found
from ..models import new_id
from . import media
from .projects import clone, dumps, new_track, ordered
from .timeutil import TempoMap, clip_end, division_ticks

COLORS = ["#E57AA8", "#7C9EF2", "#5CC8B2", "#E8B04B", "#A98BEA", "#6FBF73", "#E98264", "#58B7D9", "#C9C25A", "#D07BD0"]
Tick = float
TRACK_TYPES = Literal["audio", "midi", "instrument", "sampler", "group", "fx"]
REG: dict[str, tuple[type[BaseModel], Any]] = {}


class P(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


_budget: ContextVar[list | None] = ContextVar("budget", default=None)   # [複製で増やせる残りバイト数, 締め切り]。Noneなら無制限


def budget(size: int | None = None, sec=0.0): _budget.set(None if size is None else [size, time.monotonic() + sec])


def room(n=0):
    """nバイト分を複製する前に呼ぶ。小さな命令で、サーバーのメモリや時間を使い切らせない。"""
    if not (b := _budget.get()): return
    b[0] -= n
    if b[0] < 0: raise AppError(413, "too_heavy", "一度に作る量が多すぎます。回数を減らして、分けて実行してください")
    if time.monotonic() > b[1]: raise AppError(413, "too_heavy", "1回の編集に時間がかかりすぎます。分けて実行してください")


def command(model):
    def deco(fn):
        REG[fn.__name__] = (model, fn)
        return fn
    return deco


def schema() -> dict:
    return {k: {"description": (f.__doc__ or "").strip(), "parameters": m.model_json_schema()} for k, (m, f) in REG.items()}


def _refs(v, results):
    """"$0.track_id" のように、同じバッチ内の前のコマンドの結果を参照できる。"""
    if isinstance(v, str) and (m := re.fullmatch(r"\$(\d+)\.(\w+)", v)):
        try:
            return results[int(m[1])][m[2]]
        except (IndexError, KeyError):
            raise bad(f"参照 {v} を解決できません")
    if isinstance(v, dict): return {k: _refs(x, results) for k, x in v.items()}
    if isinstance(v, list): return [_refs(x, results) for x in v]
    return v


def run_command(doc: dict, c: dict, results: list) -> dict:
    if c.get("type") not in REG:
        raise bad(f"不明なコマンド: {c.get('type')}", {"available": sorted(REG)})
    model, fn = REG[c["type"]]; room()
    try:
        p = model.model_validate(_refs(c.get("parameters") or {}, results))
    except ValidationError as e:
        raise bad("引数が不正です", [{"field": ".".join(map(str, x["loc"])), "message": x["msg"]} for x in e.errors()])
    return fn(doc, p) or {}


# ---- 共通 ----
def _get(doc, kind, id_, label):
    if id_ not in doc[kind]:
        raise not_found(label, id_)
    return doc[kind][id_]
track = lambda d, i: _get(d, "tracks", i, "トラック")
clip = lambda d, i: _get(d, "clips", i, "クリップ")
sampler = lambda d, i: _get(d, "samplers", i, "サンプラー")


def midi(d, i):
    c = clip(d, i)
    if c["type"] != "midi": raise bad(f"{i} はMIDIクリップではありません")
    return c


def audio(d, i):
    c = clip(d, i)
    if c["type"] != "audio": raise bad(f"{i} はオーディオクリップではありません")
    return c


def pattern(k, v) -> str:
    """ステップごとの音量。[1, 0.5, 0] / "1,0.5,0" / "1101 1011" のどれでも受け、"1,0.5,0" の形にそろえる。"""
    hint = bad(f"{k} は、0〜1の音量を1〜64個並べて指定してください。例: [1, 0.5, 0, 1]、\"1,0.5,0,1\"、\"1101 1011\"", {"value": v if len(str(v)) < 500 else None})
    if isinstance(v, str):
        if len(v) > 1000: raise hint
        t = re.sub(r"\s", "", v); v = list(t) if re.fullmatch("[01]+", t) else t.split(",")
        try: v = [float(x) for x in v]
        except ValueError: raise hint
    if not isinstance(v, list) or not 1 <= len(v) <= 64 or any(isinstance(x, bool) or not isinstance(x, (int, float)) or not 0 <= x <= 1 for x in v): raise hint
    return ",".join(f"{round(x, 2):g}" for x in v)


def check(defs: dict, params: dict, doc=None) -> dict:
    out = {}
    for k, v in params.items():
        d = defs.get(k)
        if not d: raise bad(f"不明なパラメータ: {k}", {"available": list(defs)})
        t = d["type"]
        if t == "float":
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not d["min"] <= v <= d["max"]:
                raise bad(f"{k} は {d['min']}〜{d['max']} の数値で指定してください", {"value": v})
        elif t == "enum" and v not in d["options"]: raise bad(f"{k} の選択肢: {d['options']}", {"value": v})
        elif t == "bool" and not isinstance(v, bool): raise bad(f"{k} は true/false で指定してください")
        elif t == "pattern": v = pattern(k, v)
        elif t == "track" and v and doc is not None: track(doc, v)
        out[k] = v
    return out


def unique_id(doc, given, prefix, pool):
    if given:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", given): raise bad("IDは英数字と_-のみ、64文字以内です")
        if given in pool: raise bad(f"ID {given} は使用済みです")
        return given
    return new_id(prefix)


def assert_acyclic(doc):
    T = doc["tracks"]
    edges = {i: [x for x in [t["output"], *(s["target"] for s in t["sends"].values())] if x in T] for i, t in T.items()}
    for i, t in T.items():
        for e in t["effects"].values():
            if (sc := e["params"].get("sidechain")) in T: edges[sc].append(i)
        edges[i] += [x for x in ((t["instrument"] or {}).get("pad_outputs") or {}).values() if x in T]
    for c in doc["clips"].values():
        for e in c.get("effects", {}).values():
            if (sc := e["params"].get("sidechain")) in T: edges[sc] += [i for i in (c["track_id"], T[c["track_id"]]["midi_out"]) if i in T]
    state = {}
    def visit(i):
        state[i] = 1
        for j in edges[i]:
            if state.get(j) == 1: raise bad("ルーティングが循環しています", {"tracks": [i, j]})
            if j not in state: visit(j)
        state[i] = 2
    for i in T:
        if i not in state: visit(i)


def tick(v): return round(v)


# ---- プロジェクト ----
class SetProject(P):
    name: str | None = Field(None, min_length=1, max_length=200)
    key: Literal[tuple(SPEC["keys"])] | None = None
    scale: Literal[tuple(SPEC["scales"])] | None = None
    sample_rate: Literal[44100, 48000, 96000] | None = Field(None, description="書き出しの既定サンプルレート")


@command(SetProject)
def set_project(doc, p):
    """プロジェクト名・キー・スケール・既定の書き出しレートを変更する。"""
    doc.update(p.model_dump(exclude_none=True))


MIN_BPM = 3   # 標準MIDIファイルが表せる一番遅いテンポは約3.6


class SetTempo(P):
    bpm: float = Field(ge=MIN_BPM, le=400, description="曲の途中の溜めなど、遅い指定は3まで")
    tick: Tick = Field(0, ge=0, description="0なら基本テンポ。それ以外はその位置にテンポ変更を追加/更新")


@command(SetTempo)
def set_tempo(doc, p):
    """テンポを設定する。オーディオクリップはtimebaseに従い位置または長さを調整する。"""
    old = TempoMap(doc["tempo_map"]); t = tick(p.tick)
    pts = [x for x in doc["tempo_map"] if x["tick"] != t] + [{"tick": t, "bpm": p.bpm}]
    _retempo(doc, old, sorted(pts, key=lambda x: x["tick"]))


class RemoveTempo(P):
    tick: Tick = Field(gt=0)


@command(RemoveTempo)
def remove_tempo(doc, p):
    """途中のテンポ変更を削除する。tickは変更が置かれている位置。そこから先は1つ前のテンポになる。"""
    old = TempoMap(doc["tempo_map"]); pts = [x for x in doc["tempo_map"] if x["tick"] != tick(p.tick)]
    if len(pts) == len(doc["tempo_map"]): raise bad("この位置にテンポ変更はありません", {"tempo_changes": [x for x in pts if x["tick"]][:100]})
    _retempo(doc, old, pts)


def _retempo(doc, old, pts):
    doc["tempo_map"] = pts; new = TempoMap(pts)
    for c in doc["clips"].values():
        if c["type"] != "audio": continue
        if c["timebase"] == "linear": c["start"] = tick(new.to_tick(old.to_sec(c["start"])))
        elif c["timebase"] == "stretch":
            s0 = old.to_sec(c["start"]); end = old.to_tick(s0 + c["length"] * c["stretch"] / SR)
            c["stretch"] = min(10, max(.1, (new.to_sec(end) - new.to_sec(c["start"])) * SR / c["length"]))


class SetTimeSignature(P):
    numerator: int = Field(ge=1, le=32)
    denominator: Literal[1, 2, 4, 8, 16, 32]
    tick: Tick = Field(0, ge=0)


@command(SetTimeSignature)
def set_time_signature(doc, p):
    """拍子を設定する。"""
    t = tick(p.tick)
    doc["time_signatures"] = sorted([x for x in doc["time_signatures"] if x["tick"] != t] + [{"tick": t, "num": p.numerator, "den": p.denominator}], key=lambda x: x["tick"])


class SetLoop(P):
    enabled: bool | None = None
    start: Tick | None = Field(None, ge=0)
    end: Tick | None = Field(None, gt=0)


@command(SetLoop)
def set_loop(doc, p):
    """ループ範囲とON/OFFを設定する。"""
    n = {**doc["loop"], **p.model_dump(exclude_none=True)}; n["start"], n["end"] = tick(n["start"]), tick(n["end"])
    if n["end"] - n["start"] < 30: raise bad("ループ範囲が短すぎます")
    doc["loop"] = n


class AddMarker(P):
    tick: Tick = Field(ge=0)
    name: str = Field("Marker", max_length=100)


@command(AddMarker)
def add_marker(doc, p):
    """マーカーを追加する。"""
    i = new_id("mrk"); doc["markers"][i] = {"tick": tick(p.tick), "name": p.name}; return {"marker_id": i}


class UpdateMarker(P):
    marker_id: str
    tick: Tick | None = Field(None, ge=0)
    name: str | None = Field(None, max_length=100)


@command(UpdateMarker)
def update_marker(doc, p):
    """マーカーを移動・改名する。"""
    m = _get(doc, "markers", p.marker_id, "マーカー")
    if p.tick is not None: m["tick"] = tick(p.tick)
    if p.name is not None: m["name"] = p.name


class MarkerRef(P):
    marker_id: str


@command(MarkerRef)
def delete_marker(doc, p):
    """マーカーを削除する。"""
    _get(doc, "markers", p.marker_id, "マーカー"); del doc["markers"][p.marker_id]


# ---- トラック ----
class InstrumentSpec(P):
    type: Literal["synth", "drumkit"] = "synth"
    preset: str | None = Field(None, description="プリセット名: " + ", ".join(SPEC["synth"]["presets"]))
    params: dict[str, Any] = Field(default_factory=dict, description="プリセットからの上書き")


def make_instrument(i: InstrumentSpec):
    base = {}
    if i.type == "synth" and i.preset:
        if i.preset in SPEC["synth"]["presets"]: base = SPEC["synth"]["presets"][i.preset]
        elif not i.params: raise bad(f"プリセットがありません: {i.preset}", {"available": list(SPEC["synth"]["presets"])})
    return {"type": i.type, "preset": i.preset or ("Drum Kit" if i.type == "drumkit" else "Custom"), "params": {**base, **check(SPEC["synth"]["params"], i.params)} if i.type == "synth" else {}}


class CreateTrack(P):
    type: TRACK_TYPES
    name: str | None = Field(None, max_length=100)
    color: str | None = Field(None, pattern=r"^#[0-9A-Fa-f]{6}$")
    id: str | None = Field(None, description="任意。同じバッチ内で参照したいときに指定")
    instrument: InstrumentSpec | None = None
    sampler_id: str | None = None
    output: str | None = Field(None, description="出力先トラックID(groupなど)。省略時Master")
    volume_db: float = Field(0, ge=-96, le=12)
    pan: float = Field(0, ge=-1, le=1)


@command(CreateTrack)
def create_track(doc, p):
    """トラックを追加する。instrumentは内蔵シンセ/ドラム、samplerはsampler_idを鳴らす。"""
    i = unique_id(doc, p.id, "trk", doc["tracks"])
    n = sum(t["type"] != "master" for t in doc["tracks"].values())
    ja = {"audio": "オーディオ", "midi": "MIDI", "instrument": "インストゥルメント", "sampler": "サンプラー", "group": "グループ", "fx": "FX"}[p.type]
    if p.sampler_id: sampler(doc, p.sampler_id)
    order = max([t["order"] for t in doc["tracks"].values() if t["type"] != "master"], default=-1) + 1
    doc["tracks"][i] = new_track(p.type, p.name or f"{ja} {n + 1}", order, p.color or COLORS[n % len(COLORS)], volume_db=p.volume_db, pan=p.pan,
                                 instrument=make_instrument(p.instrument or InstrumentSpec(preset="Synth Lead")) if p.type == "instrument" else None, sampler_id=p.sampler_id if p.type == "sampler" else None)
    if p.output: _route(doc, i, p.output)
    return {"track_id": i}


def _route(doc, tid, out):
    if out and track(doc, out)["type"] not in ("group", "fx", "master"): raise bad("出力先はgroup/fx/masterだけです")
    if out and doc["tracks"][out]["type"] == "master": out = ""
    doc["tracks"][tid]["output"] = out; assert_acyclic(doc)


class UpdateTrack(P):
    track_id: str
    name: str | None = Field(None, max_length=100)
    color: str | None = Field(None, pattern=r"^#[0-9A-Fa-f]{6}$")
    height: int | None = Field(None, ge=24, le=400)
    volume_db: float | None = Field(None, ge=-96, le=12)
    pan: float | None = Field(None, ge=-1, le=1)
    mute: bool | None = None
    solo: bool | None = None
    record_arm: bool | None = None
    monitor: bool | None = None
    input: Literal["stereo", "left", "right", "mono"] | None = None
    output: str | None = Field(None, description="出力先トラックID。空文字でMaster")
    instrument: InstrumentSpec | None = None
    instrument_params: dict[str, Any] | None = Field(None, description="現在のシンセ設定への部分更新")
    sampler_id: str | None = None
    midi_out: str | None = Field(None, description="MIDIトラックの送り先(音源トラックID)。空文字で解除")


@command(UpdateTrack)
def update_track(doc, p):
    """トラックの設定を部分更新する(名前・色・音量・パン・ミュート・ソロ・録音待機・ルーティング・音源など)。"""
    t = track(doc, p.track_id); d = p.model_dump(exclude_none=True, exclude={"track_id", "instrument", "instrument_params", "output", "sampler_id", "midi_out"})
    t.update(d)
    if p.output is not None:
        if t["type"] == "master": raise bad("Masterの出力先は変更できません")
        _route(doc, p.track_id, p.output)
    if p.instrument is not None or p.instrument_params is not None:
        if t["type"] != "instrument": raise bad("instrumentトラックではありません")
        if p.instrument is not None: t["instrument"] = make_instrument(p.instrument)
        if p.instrument_params and t["instrument"]["type"] == "pack": set_instrument_params(doc, SetInstrumentParams(track_id=p.track_id, params=p.instrument_params))
        elif p.instrument_params: t["instrument"]["params"] = {**t["instrument"]["params"], **check(SPEC["synth"]["params"], p.instrument_params)}
    if p.sampler_id is not None:
        if t["type"] != "sampler": raise bad("samplerトラックではありません")
        sampler(doc, p.sampler_id); t["sampler_id"] = p.sampler_id
    if p.midi_out is not None:
        if p.midi_out and track(doc, p.midi_out)["type"] not in ("instrument", "sampler"): raise bad("midi_outには音源トラックを指定してください")
        t["midi_out"] = p.midi_out or None; assert_acyclic(doc)


class TrackRef(P):
    track_id: str


@command(TrackRef)
def delete_track(doc, p):
    """トラックとそのクリップを削除する。"""
    if track(doc, p.track_id)["type"] == "master": raise bad("Masterトラックは削除できません")
    i = p.track_id; del doc["tracks"][i]
    for c in [k for k, c in doc["clips"].items() if c["track_id"] == i]: del doc["clips"][c]
    for t in doc["tracks"].values():
        if t["output"] == i: t["output"] = ""
        if t["midi_out"] == i: t["midi_out"] = None
        if po := (t["instrument"] or {}).get("pad_outputs"): t["instrument"]["pad_outputs"] = {k: v for k, v in po.items() if v != i}
        gone = [s for s, v in t["sends"].items() if v["target"] == i]
        for s in gone: del t["sends"][s]; t["automation"].pop(f"send:{s}", None)
    for x in [*doc["tracks"].values(), *doc["clips"].values()]:
        for e in x.get("effects", {}).values():
            for k, v in e["params"].items():
                if v == i and SPEC["effects"][e["type"]]["params"].get(k, {}).get("type") == "track": e["params"][k] = ""   # サイドチェーンや、音程を取るトラック


@command(TrackRef)
def duplicate_track(doc, p):
    """トラックをクリップ・エフェクトごと複製する。"""
    src = track(doc, p.track_id)
    if src["type"] == "master": raise bad("Masterトラックは複製できません")
    room_for([src, *(c for c in doc["clips"].values() if c["track_id"] == p.track_id)])
    i, t = new_id("trk"), clone(src); m = {}
    for k in ("effects", "sends"):
        t[k] = {m.setdefault(a, new_id(k[:2])): v for a, v in t[k].items()}
    t["automation"] = {":".join(m.get(x, x) for x in k.split(":")): v for k, v in t["automation"].items()}
    t["name"] += " コピー"; t["solo"] = t["record_arm"] = False
    for o in doc["tracks"].values():
        if o["order"] > src["order"] and o["type"] != "master": o["order"] += 1
    t["order"] = src["order"] + 1; doc["tracks"][i] = t
    ids = [_copy_clip(doc, c, track_id=i) for c in list(doc["clips"].values()) if c["track_id"] == p.track_id]
    return {"track_id": i, "clip_ids": ids}


class ReorderTrack(P):
    track_id: str
    index: int = Field(ge=0)


@command(ReorderTrack)
def reorder_track(doc, p):
    """トラックを指定した位置(0始まり)へ並べ替える。"""
    if track(doc, p.track_id)["type"] == "master": raise bad("Masterは並べ替えできません")
    ids = [i for i, t in ordered(doc["tracks"]) if t["type"] != "master" and i != p.track_id]
    ids.insert(p.index, p.track_id)
    for n, i in enumerate(ids): doc["tracks"][i]["order"] = n


class GroupTracks(P):
    track_ids: list[str] = Field(min_length=1, max_length=500, description="まとめるトラックID。グループ自体も入れられる")
    name: str | None = Field(None, max_length=100)
    color: str | None = Field(None, pattern=r"^#[0-9A-Fa-f]{6}$")
    id: str | None = Field(None, description="任意。同じバッチ内で参照したいときに指定")


@command(GroupTracks)
def group_tracks(doc, p):
    """トラックを新しいグループにまとめる。音もグループを通る。出力先が同じならグループもそこへ出すので、音は変わらない。reroutedは、出力先がそろわず元の出力先を通らなくなったトラック。"""
    T = doc["tracks"]; sel = set(p.track_ids)
    if any(track(doc, i)["type"] == "master" for i in sel): raise bad("Masterはグループに入れられません")

    def inside(i):
        while (i := T[i]["output"]) in T and T[i]["type"] == "group":
            if i in sel: return True
        return False
    ids = [i for i, _ in ordered(T) if i in sel and not inside(i)]  # 選んだグループの中身は、グループごと移る
    outs = {T[i]["output"] for i in ids}; out = outs.pop() if len(outs) == 1 else ""
    g = unique_id(doc, p.id, "trk", T); rest = [i for i, t in ordered(T) if t["type"] != "master"]; at = rest.index(ids[0])
    T[g] = new_track("group", p.name or f"グループ {sum(t['type'] == 'group' for t in T.values()) + 1}", 0, p.color or COLORS[len(rest) % len(COLORS)], output=out)
    rerouted = [i for i in ids if T[i]["output"] != out]
    for i in ids: T[i]["output"] = g
    assert_acyclic(doc)
    for n, i in enumerate([i for i in rest[:at] if i not in ids] + [g, *ids] + [i for i in rest[at:] if i not in ids]): T[i]["order"] = n
    return {"track_id": g, "track_ids": ids, "rerouted": rerouted}


@command(TrackRef)
def ungroup_tracks(doc, p):
    """グループを解除する。中のトラックは残り、グループの出力先へ直接出る。lostは、一緒に無くなるグループ側の設定。"""
    g = track(doc, p.track_id)
    if g["type"] != "group": raise bad("グループトラックではありません")
    ids = [i for i, t in ordered(doc["tracks"]) if t["output"] == p.track_id]
    lost = [k for k in ("effects", "sends", "automation") if g[k]] + [k for k in ("volume_db", "pan", "mute") if g[k]]
    for i in ids: doc["tracks"][i]["output"] = g["output"]
    rest = [i for i, t in ordered(doc["tracks"]) if t["type"] != "master" and i not in ids]; at = rest.index(p.track_id)
    for n, i in enumerate(rest[:at + 1] + ids + rest[at + 1:]): doc["tracks"][i]["order"] = n  # 画面で見えていた、グループの場所に並べる
    delete_track(doc, p); return {"track_ids": ids, "lost": lost}


class SetVolume(P):
    track_id: str
    volume_db: float = Field(ge=-96, le=12, description="dB。-96以下は無音")


@command(SetVolume)
def set_track_volume(doc, p):
    """トラック音量をdBで設定する。"""
    track(doc, p.track_id)["volume_db"] = p.volume_db


class SetPan(P):
    track_id: str
    pan: float = Field(ge=-1, le=1, description="-1=左, 0=中央, 1=右")


@command(SetPan)
def set_track_pan(doc, p):
    """トラックのパンを設定する。"""
    track(doc, p.track_id)["pan"] = p.pan


# ---- センド・エフェクト・オートメーション ----
class AddSend(P):
    track_id: str
    target: str = Field(description="fxまたはgroupトラックのID")
    level_db: float = Field(-12, ge=-96, le=12)
    pre: bool = False


@command(AddSend)
def add_send(doc, p):
    """センドを追加する。"""
    t = track(doc, p.track_id)
    if t["type"] == "master" or track(doc, p.target)["type"] not in ("fx", "group"): raise bad("センド先はfx/groupトラックだけです")
    i = new_id("snd"); t["sends"][i] = {"target": p.target, "level_db": p.level_db, "pre": p.pre}; assert_acyclic(doc); return {"send_id": i}


class UpdateSend(P):
    track_id: str
    send_id: str
    level_db: float | None = Field(None, ge=-96, le=12)
    pre: bool | None = None


@command(UpdateSend)
def update_send(doc, p):
    """センド量とプリ/ポストを変更する。"""
    s = track(doc, p.track_id)["sends"]
    if p.send_id not in s: raise not_found("センド", p.send_id)
    s[p.send_id].update(p.model_dump(exclude_none=True, include={"level_db", "pre"}))


class SendRef(P):
    track_id: str
    send_id: str


@command(SendRef)
def remove_send(doc, p):
    """センドを削除する。"""
    t = track(doc, p.track_id)
    if t["sends"].pop(p.send_id, None) is None: raise not_found("センド", p.send_id)
    t["automation"].pop(f"send:{p.send_id}", None)


def find_effect(doc, eid):
    for i, t in doc["tracks"].items():
        if eid in t["effects"]: return i, t, t["effects"][eid]
    for i, c in doc["clips"].items():
        if eid in c.get("effects", {}): return i, c, c["effects"][eid]
    raise not_found("エフェクト", eid)


class AddEffect(P):
    track_id: str | None = Field(None, description="トラック(マスターも可)に挿す時")
    clip_id: str | None = Field(None, description="クリップだけに挿す時。track_idとどちらか一方を指定する")
    type: Literal[tuple(SPEC["effects"])]
    id: str | None = None
    preset: str | None = Field(None, description="内蔵プリセット名")
    params: dict[str, Any] = Field(default_factory=dict)
    mix: float = Field(1, ge=0, le=1, description="Wet/Dry (1=Wetのみ)")
    bypass: bool = False
    index: int | None = Field(None, ge=0, description="挿入位置。省略時は末尾")


@command(AddEffect)
def add_effect(doc, p):
    """トラック(track_id)またはクリップ(clip_id)にインサートエフェクトを追加する。クリップのエフェクトはトラックのエフェクトより先に通る。autotune/distortion/bitcrusher/ott/pump/tape_stop/trance_gateなど。"""
    if (p.track_id is None) == (p.clip_id is None): raise bad("track_id と clip_id のどちらか一方を指定してください")
    t, s = track(doc, p.track_id) if p.track_id else clip(doc, p.clip_id), SPEC["effects"][p.type]
    if p.clip_id and len(t.get("effects", ())) >= 32: raise bad("1つのクリップに挿せるエフェクトは32個までです")
    if p.preset and p.preset not in s["presets"]: raise bad(f"プリセットがありません: {p.preset}", {"available": list(s["presets"])})
    i = unique_id(doc, p.id, "fx", {e for x in [*doc["tracks"].values(), *doc["clips"].values()] for e in x.get("effects", ())}); t.setdefault("effects", {})
    ids = [k for k, _ in ordered(t["effects"])]; ids.insert(len(ids) if p.index is None else p.index, i)
    t["effects"][i] = {"type": p.type, "order": 0, "bypass": p.bypass, "mix": p.mix, "params": {**(s["presets"][p.preset] if p.preset else {}), **check(s["params"], p.params, doc)}}
    for n, k in enumerate(ids): t["effects"][k]["order"] = n
    assert_acyclic(doc); return {"effect_id": i}


class UpdateEffect(P):
    effect_id: str
    params: dict[str, Any] | None = None
    mix: float | None = Field(None, ge=0, le=1)
    bypass: bool | None = None
    index: int | None = Field(None, ge=0, description="並び順を変更")


@command(UpdateEffect)
def update_effect(doc, p):
    """エフェクトのパラメータ・Wet/Dry・バイパス・順番を変更する。"""
    _, t, e = find_effect(doc, p.effect_id)
    if p.params: e["params"] = {**e["params"], **check(SPEC["effects"][e["type"]]["params"], p.params, doc)}; assert_acyclic(doc)
    e.update(p.model_dump(exclude_none=True, include={"mix", "bypass"}))
    if p.index is not None:
        ids = [k for k, _ in ordered(t["effects"]) if k != p.effect_id]; ids.insert(p.index, p.effect_id)
        for n, k in enumerate(ids): t["effects"][k]["order"] = n


class EffectRef(P):
    effect_id: str


@command(EffectRef)
def remove_effect(doc, p):
    """エフェクトを削除する。"""
    _, t, _ = find_effect(doc, p.effect_id); del t["effects"][p.effect_id]
    if "automation" not in t:  # クリップ。空なら元の形に戻す
        if not t["effects"]: del t["effects"]
        return
    for k in [k for k in t["automation"] if k.startswith(f"fx:{p.effect_id}:")]: del t["automation"][k]


class Point(P):
    tick: Tick = Field(ge=0)
    value: float


class AutoPoint(P):
    tick: Tick = Field(ge=0)
    value: float | str = Field(description="数値。選択肢を切り替える対象(trance_gateのrateなど)では、\"1/8\" のような選択肢の名前か、その番号")


class SetAutomation(P):
    track_id: str
    param: str = Field(description="volume(dB) / pan / send:<id>(dB) / fx:<effect_id>:<param|mix|enabled> / inst:<param>。enabled はエフェクトのオン(1)・オフ(0)")
    points: list[AutoPoint] = Field(max_length=20000, description="空配列で削除。点の間は直線補間。enabled と、定義に step のある選択肢は、補間せず点の位置で切り替わる")


@command(SetAutomation)
def set_automation(doc, p):
    """オートメーションカーブを丸ごと設定する。trance_gateのrateを1小節ごとに 1/4→1/8→1/16 と切り替えるような、段階的な変化もできる。"""
    t = track(doc, p.track_id); k = p.param.split(":"); opts = None
    if p.param == "volume": lo, hi = -96, 12
    elif p.param == "pan": lo, hi = -1, 1
    elif k[0] == "send" and len(k) == 2 and k[1] in t["sends"]: lo, hi = -96, 12
    else:
        if k[0] == "fx" and len(k) == 3 and k[1] in t["effects"]: d = {"type": "float", "min": 0, "max": 1} if k[2] == "mix" else {"type": "bool", "step": True} if k[2] == "enabled" else SPEC["effects"][t["effects"][k[1]]["type"]]["params"].get(k[2])
        elif k[0] == "inst" and len(k) == 2 and (t["instrument"] or {}).get("type") == "pack": d = _pack(t)["params"].get(k[1])
        elif k[0] == "inst" and len(k) == 2 and t["type"] in ("instrument", "sampler"): d = SPEC["synth" if t["type"] == "instrument" else "sampler"]["params"].get(k[1])
        else: d = None
        if not d or not (d["type"] == "float" or d.get("step")): raise bad(f"オートメーションできない対象です: {p.param}")
        if d.get("step"): opts = d.get("options", ["off", "on"]); lo, hi = 0, len(opts) - 1
        else: lo, hi = d["min"], d["max"]
    if opts and (ng := [x.value for x in p.points if (x.value not in opts if isinstance(x.value, str) else x.value != int(x.value))]): raise bad(f"{p.param} の値は、選択肢の名前か番号で指定してください: {opts}", {"value": ng[0]})
    if not opts and any(isinstance(x.value, str) for x in p.points): raise bad(f"{p.param} の値は {lo}〜{hi} の数値で指定してください")
    pts = {tick(x.tick): opts.index(x.value) if isinstance(x.value, str) else int(x.value) if opts else x.value for x in p.points}
    if any(not lo <= v <= hi for v in pts.values()): raise bad(f"{p.param} の値は {lo}〜{hi} の範囲です")
    if pts: t["automation"][p.param] = [{"tick": a, "value": v} for a, v in sorted(pts.items())]
    else: t["automation"].pop(p.param, None)


# ---- クリップ ----
class CreateAudioClip(P):
    track_id: str
    media_id: str
    start: Tick = Field(0, ge=0, description="開始位置(tick)。歌声の素材でoffsetを省略すると、元のMIDIクリップの頭がここに合う(先頭の余白の分だけ早く置かれる)")
    offset: int | None = Field(None, ge=0, description="素材内の開始フレーム(48kHz)。省略時は先頭。指定するとstartは補正しない")
    length: int | None = Field(None, gt=0, description="素材フレーム数。省略時は末尾まで")
    name: str | None = Field(None, max_length=200)
    gain_db: float = Field(0, ge=-96, le=36)
    timebase: Literal["position", "linear", "stretch"] = "position"
    muted: bool = False
    id: str | None = None


def make_audio(tid, mid, start, offset, length, name, **kw):
    return {"type": "audio", "track_id": tid, "name": name, "media_id": mid, "start": tick(start), "offset": int(offset), "length": int(length), "gain_db": 0.0, "fade_in": 0, "fade_out": 0,
            "reverse": False, "stretch": 1.0, "pitch": 0.0, "timebase": "position", "muted": False, **kw}


@command(CreateAudioClip)
def create_audio_clip(doc, p):
    """素材をオーディオトラックに配置する。"""
    if track(doc, p.track_id)["type"] != "audio": raise bad("オーディオクリップはaudioトラックにだけ置けます")
    m = media.get(p.media_id)
    start, offset = p.start, p.offset or 0
    if p.offset is None and (lead := (m.info.get("vocal") or {}).get("lead_frames")):
        tm = TempoMap(doc["tempo_map"]); at = tm.to_sec(p.start) - lead / SR; start = tm.to_tick(max(0, at)); offset = round(max(0, -at) * SR)
    if offset >= m.frames: raise bad("offsetが素材の長さを超えています")
    n = min(p.length or m.frames, m.frames - offset); i = unique_id(doc, p.id, "clp", doc["clips"])
    doc["clips"][i] = make_audio(p.track_id, p.media_id, start, offset, n, p.name or m.name, gain_db=p.gain_db, timebase=p.timebase, muted=p.muted)
    return {"clip_id": i, "start": tick(start)}


class NoteIn(P):
    pitch: int = Field(ge=0, le=127, description="60=C4")
    start: Tick = Field(ge=0, description="クリップ先頭からのtick(960=4分音符)")
    duration: Tick = Field(gt=0)
    velocity: int = Field(100, ge=1, le=127)
    lyric: str | None = Field(None, max_length=40, description="歌詞。1音に1文字(「きゃ」などは1つ扱い)。音には影響しない")


class CreateMidiClip(P):
    track_id: str
    start: Tick = Field(0, ge=0)
    length: Tick = Field(3840, gt=0)
    name: str | None = Field(None, max_length=200)
    notes: list[NoteIn] = Field(default_factory=list, max_length=50000)
    id: str | None = None


def _lyric(s): return " ".join((s or "").split())
def _note(n: NoteIn): return {"pitch": n.pitch, "start": tick(n.start), "duration": max(1, tick(n.duration)), "velocity": n.velocity, **({"lyric": w} if (w := _lyric(n.lyric)) else {})}


@command(CreateMidiClip)
def create_midi_clip(doc, p):
    """MIDIクリップを作る。notesを渡せば同時にノートも入る。"""
    if track(doc, p.track_id)["type"] not in ("midi", "instrument", "sampler"): raise bad("MIDIクリップはmidi/instrument/samplerトラックにだけ置けます")
    i = unique_id(doc, p.id, "clp", doc["clips"])
    doc["clips"][i] = {"type": "midi", "track_id": p.track_id, "name": p.name or "MIDI", "start": tick(p.start), "length": max(1, tick(p.length)), "notes": {new_id("n"): _note(n) for n in p.notes}, "cc": {}, "muted": False}
    return {"clip_id": i, "note_ids": list(doc["clips"][i]["notes"])}


class UpdateClip(P):
    clip_id: str
    track_id: str | None = Field(None, description="別トラックへ移動")
    name: str | None = Field(None, max_length=200)
    color: str | None = Field(None, pattern=r"^#[0-9A-Fa-f]{6}$")
    start: Tick | None = Field(None, ge=0)
    length: Tick | None = Field(None, gt=0, description="MIDI: tick / オーディオ: 素材フレーム")
    offset: int | None = Field(None, ge=0)
    gain_db: float | None = Field(None, ge=-96, le=36)
    fade_in: int | None = Field(None, ge=0, description="48kHzフレーム")
    fade_out: int | None = Field(None, ge=0)
    reverse: bool | None = None
    stretch: float | None = Field(None, ge=.1, le=10, description="長さの倍率(2=倍の長さ)")
    pitch: float | None = Field(None, ge=-60, le=60, description="半音")
    timebase: Literal["position", "linear", "stretch"] | None = None
    muted: bool | None = None


@command(UpdateClip)
def update_clip(doc, p):
    """クリップの移動・トリム・ゲイン・フェード・リバース・ストレッチ・ピッチを部分更新する(非破壊)。"""
    c = clip(doc, p.clip_id); d = p.model_dump(exclude_none=True, exclude={"clip_id", "track_id"})
    if p.track_id and p.track_id != c["track_id"]:
        ok = ("audio",) if c["type"] == "audio" else ("midi", "instrument", "sampler")
        if track(doc, p.track_id)["type"] not in ok: raise bad("この種類のトラックへは移動できません")
        c["track_id"] = p.track_id
        if c.get("effects"): assert_acyclic(doc)
    if c["type"] == "midi":
        if x := set(d) & {"offset", "gain_db", "fade_in", "fade_out", "reverse", "stretch", "pitch", "timebase"}: raise bad(f"MIDIクリップにない項目です: {sorted(x)}")
    if "start" in d: d["start"] = tick(d["start"])
    if "length" in d: d["length"] = max(1, round(d["length"]))
    c.update(d)
    if c["type"] == "audio":
        n = media.get(c["media_id"]).frames
        if c["offset"] >= n: raise bad("offsetが素材の長さを超えています")
        c["length"] = min(c["length"], n - c["offset"])


class ClipIds(P):
    clip_ids: list[str] = Field(min_length=1, max_length=5000)


@command(ClipIds)
def delete_clips(doc, p):
    """クリップを削除する。"""
    for i in p.clip_ids: clip(doc, i)
    for i in p.clip_ids: doc["clips"].pop(i, None)


def room_for(clips, count=1):
    if _budget.get(): room(sum(len(dumps(c)) for c in clips) * count)


def _copy_clip(doc, c, **kw):
    n = {**clone(c), **kw}; i = new_id("clp")
    if n["type"] == "midi": n["notes"] = {new_id("n"): v for v in n["notes"].values()}
    _fresh_fx(n); doc["clips"][i] = n; return i


def _fresh_fx(c):
    """写したクリップのエフェクトに新しいIDを振る。"""
    if c.get("effects"): c["effects"] = {new_id("fx"): clone(e) for e in c["effects"].values()}


def _keeps_end(e): return e["type"] != "tape_stop" or not e["params"].get("at_end", True)


class DuplicateClips(P):
    clip_ids: list[str] = Field(min_length=1, max_length=5000)
    delta: Tick | None = Field(None, description="ずらすtick。省略時は選択範囲の長さ(直後に並ぶ)")
    count: int = Field(1, ge=1, le=256)


@command(DuplicateClips)
def duplicate_clips(doc, p):
    """クリップを複製して後ろに並べる。countで繰り返す。"""
    tm = TempoMap(doc["tempo_map"]); cs = [clip(doc, i) for i in p.clip_ids]
    room_for(cs, p.count)
    d = p.delta if p.delta is not None else max(clip_end(c, tm) for c in cs) - min(c["start"] for c in cs)
    return {"clip_ids": [_copy_clip(doc, c, start=max(0, tick(c["start"] + d * k))) for k in range(1, p.count + 1) for c in cs]}


def _cut_bend(pts, at):
    """ベンドをatで2つに分ける。ベンドはクリップの中だけで効くので、境目の値を両側に補って音程を保つ。"""
    l, r = [x for x in pts if x["tick"] < at], [{**x, "tick": x["tick"] - at} for x in pts if x["tick"] >= at]
    if l and not (r and r[0]["tick"] == 0):
        a, v = l[-1], l[-1]["value"]
        if r: v += (r[0]["value"] - v) * (at - a["tick"]) / (r[0]["tick"] + at - a["tick"])
        r.insert(0, {"tick": 0, "value": v})
    if l and r: l.append({"tick": at, "value": r[0]["value"]})
    return l, r


def _closed_bend(c):
    """結合用。前後のクリップへベンドが漏れないよう、両端を0で閉じる。"""
    pts = _cut_bend(c["cc"].get("bend", []), c["length"])[0]
    return [{"tick": pts[0]["tick"], "value": 0}, *pts, {"tick": c["length"], "value": 0}] if pts else []


class SplitClip(P):
    clip_id: str
    ticks: list[Tick] = Field(min_length=1, max_length=5000, description="分割位置(プロジェクトのtick)")


@command(SplitClip)
def split_clip(doc, p):
    """クリップを1か所以上で分割する。クリップのエフェクトは両方に残る(終わりで止まるtape_stopは最後の1つだけ)。"""
    tm, out, cur = TempoMap(doc["tempo_map"]), [p.clip_id], p.clip_id
    clip(doc, cur)
    for t in sorted({tick(x) for x in p.ticks}):
        c = clip(doc, cur)
        if not c["start"] < t < clip_end(c, tm): continue
        if c["type"] == "midi":
            at = t - c["start"]; right = {}
            for k, n in list(c["notes"].items()):
                if n["start"] >= at: right[k] = {**c["notes"].pop(k), "start": n["start"] - at}
                elif n["start"] + n["duration"] > at:
                    right[new_id("n")] = {**n, "start": 0, "duration": n["start"] + n["duration"] - at}; n["duration"] = at - n["start"]
            room(300 + 100 * len(right))
            cc = {k: [x for x in v if x["tick"] < at] for k, v in c["cc"].items()}; cr = {k: [{**x, "tick": x["tick"] - at} for x in v if x["tick"] >= at] for k, v in c["cc"].items()}
            if c["cc"].get("bend"): cc["bend"], cr["bend"] = _cut_bend(c["cc"]["bend"], at)
            nxt = {**c, "start": t, "length": c["length"] - at, "notes": right, "cc": cr}; c["length"] = at; c["cc"] = cc
        else:
            f = round((tm.to_sec(t) - tm.to_sec(c["start"])) * SR / c["stretch"])
            if not 0 < f < c["length"]: continue
            room(600)
            nxt = {**c, "start": t, "length": c["length"] - f, "fade_in": 0}
            if c.get("vocal"): room_for([c]); nxt["vocal"] = clone(c["vocal"])   # 編集の位置は素材のフレームなので、どちらの側でもそのまま使える
            if c["reverse"]: c["offset"] += c["length"] - f
            else: nxt["offset"] = c["offset"] + f
            c["length"] = f; c["fade_out"] = 0
        if fx := c.get("effects"):  # 終わりで止まる効果は、元の終わりを持つ右側だけに残す
            room(300 + len(dumps(fx))); _fresh_fx(nxt); left = {k: e for k, e in fx.items() if _keeps_end(e)}
            if left: c["effects"] = left
            else: del c["effects"]
        cur = new_id("clp"); doc["clips"][cur] = nxt; out.append(cur)
    if len(out) == 1: raise bad("分割位置がクリップの範囲外です")
    return {"clip_ids": out}


class TrimClip(P):
    clip_id: str
    start: Tick | None = Field(None, ge=0, description="新しい左端(tick)")
    end: Tick | None = Field(None, gt=0, description="新しい右端(tick)")


@command(TrimClip)
def trim_clip(doc, p):
    """クリップの左右の端を動かす。中身の位置は変わらない。素材の範囲内なら外側にも広げられる。"""
    c, tm = clip(doc, p.clip_id), TempoMap(doc["tempo_map"]); e0 = clip_end(c, tm)
    s, e = c["start"] if p.start is None else tick(p.start), e0 if p.end is None else p.end
    if e <= s: raise bad("終了位置は開始位置より後にしてください")
    if c["type"] == "midi":
        d = s - c["start"]
        if d:
            c["notes"] = {k: {**n, "start": n["start"] - d} for k, n in c["notes"].items() if n["start"] >= d}
            c["cc"] = {k: _cut_bend(v, d)[1] if k == "bend" else [{**x, "tick": x["tick"] - d} for x in v if x["tick"] >= d] for k, v in c["cc"].items()}
        c["start"], c["length"] = s, tick(e) - s; return
    N = media.get(c["media_id"]).frames; fr = lambda a, b: round((tm.to_sec(b) - tm.to_sec(a)) * SR / c["stretch"])
    left, right = (0 if p.start is None else fr(c["start"], s)), (0 if p.end is None else fr(e0, e))
    a, b = c["offset"], c["offset"] + c["length"]
    if c["reverse"]: na, nb = max(0, a - right), min(N, b - left)
    else: na, nb = max(0, a + left), min(N, b + right)
    if nb - na < 16: raise bad("クリップが短くなりすぎます")
    moved = (b - nb) if c["reverse"] else (na - a)
    if p.start is not None: c["start"] = max(0, tick(tm.to_tick(tm.to_sec(c["start"]) + moved * c["stretch"] / SR)))
    c["offset"], c["length"] = na, nb - na


@command(ClipIds)
def join_clips(doc, p):
    """同じトラックのクリップを1つに結合する。オーディオは素材上で連続していれば参照のまま、そうでなければ新しい素材に統合する。"""
    cs = sorted(((i, clip(doc, i)) for i in dict.fromkeys(p.clip_ids)), key=lambda x: x[1]["start"]); a = cs[0][1]
    if len(cs) < 2: raise bad("2つ以上のクリップを指定してください")
    if len({(c["track_id"], c["type"]) for _, c in cs}) > 1: raise bad("同じトラックのクリップだけ結合できます")
    plain = lambda c, tail: [{k: v for k, v in e.items() if k != "order"} for _, e in ordered(c.get("effects", {})) if tail or _keeps_end(e)]
    if any(plain(c, False) != plain(cs[-1][1], False) for _, c in cs): raise bad("エフェクトの設定が違うクリップは結合できません。設定をそろえるか、エフェクトを外してから結合してください")
    if any(len(plain(c, True)) != len(plain(c, False)) for _, c in cs[:-1]): raise bad("途中にテープストップで止まるクリップがあるため、結合できません")
    fx = clone(cs[-1][1].get("effects", {}))
    tm = TempoMap(doc["tempo_map"]); end = max(clip_end(c, tm) for _, c in cs); first = cs[0][0]
    if a["type"] == "midi":
        for _, c in cs:
            if c["cc"].get("bend"): c["cc"]["bend"] = _closed_bend(c)
        for _, c in cs[1:]:
            d = c["start"] - a["start"]; a["notes"].update({k: {**n, "start": n["start"] + d} for k, n in c["notes"].items()})
            for k, v in c["cc"].items(): a["cc"][k] = sorted(a["cc"].get(k, []) + [{**x, "tick": x["tick"] + d} for x in v], key=lambda x: x["tick"])
        a["length"] = tick(end - a["start"])
    else:
        same = ("media_id", "gain_db", "reverse", "stretch", "pitch")
        cont = all(x.get("vocal") == y.get("vocal") and x["fade_out"] == 0 == y["fade_in"] and not x["reverse"] and all(x[k] == y[k] for k in same) and x["offset"] + x["length"] == y["offset"] and abs(clip_end(x, tm) - y["start"]) < 2 for (_, x), (_, y) in zip(cs, cs[1:]))
        if cont: a["length"] = sum(c["length"] for _, c in cs); a["fade_out"] = cs[-1][1]["fade_out"]
        else:
            from .bounce import bounce_clips
            m = bounce_clips([c for _, c in cs], tm, a["name"] + " (結合)")
            doc["clips"][first] = make_audio(a["track_id"], m.id, a["start"], 0, m.frames, m.name, timebase=a["timebase"])   # 音程の編集は、音に入っている
    for i, _ in cs[1:]: del doc["clips"][i]
    doc["clips"][first].pop("effects", None)
    if fx: doc["clips"][first]["effects"] = fx
    return {"clip_id": first}


class NormalizeClips(P):
    clip_ids: list[str] = Field(min_length=1)
    target_db: float = Field(-1, ge=-60, le=0, description="ピークの目標(dBFS)")


@command(NormalizeClips)
def normalize_clips(doc, p):
    """クリップ範囲のピークを測り、gain_dbで目標に合わせる(素材は変更しない)。"""
    import numpy as np

    from .bounce import clip_audio
    from .vocal_mode import edited
    out = {}
    for i in p.clip_ids:
        c = audio(doc, i); x = clip_audio({**c, "gain_db": 0, "fade_in": 0, "fade_out": 0}) if edited(c) else media.read(c["media_id"], c["offset"], c["offset"] + c["length"]); pk = float(np.abs(x).max())
        if pk < 1e-6: raise bad(f"{i} は無音のためノーマライズできません")
        c["gain_db"] = out[i] = round(min(96, max(-96, p.target_db - 20 * float(np.log10(pk)))), 3)
    return {"gain_db": out}


class SilenceRange(P):
    track_ids: list[str] = Field(min_length=1)
    start: Tick = Field(ge=0)
    end: Tick = Field(gt=0)


@command(SilenceRange)
def silence_range(doc, p):
    """範囲内のクリップを切り取って無音にする。"""
    n = 0; tm = TempoMap(doc["tempo_map"])
    if p.end <= p.start: raise bad("範囲が空です")
    for i in [i for i, c in doc["clips"].items() if c["track_id"] in p.track_ids]:
        c = doc["clips"][i]
        if clip_end(c, tm) <= p.start or c["start"] >= p.end: continue
        try: parts = split_clip(doc, SplitClip(clip_id=i, ticks=[p.start, p.end]))["clip_ids"]
        except AppError: parts = [i]
        for k in parts:
            m = doc["clips"][k]
            if m["start"] >= p.start - 1 and clip_end(m, tm) <= p.end + 1: del doc["clips"][k]; n += 1
    return {"removed": n}


class Crossfade(P):
    clip_a: str
    clip_b: str
    length_ms: float = Field(50, gt=0, le=20000, description="重なりが無い場合に作る長さ")


@command(Crossfade)
def crossfade_clips(doc, p):
    """2つのオーディオクリップの重なりに等パワーのクロスフェードを付ける。重なりが無ければ素材を延ばして作る。"""
    a, b = audio(doc, p.clip_a), audio(doc, p.clip_b); tm = TempoMap(doc["tempo_map"])
    if a["track_id"] != b["track_id"]: raise bad("同じトラックのクリップを指定してください")
    if a["start"] > b["start"]: a, b = b, a
    ea = lambda: tm.to_sec(a["start"]) + a["length"] * a["stretch"] / SR
    ov = ea() - tm.to_sec(b["start"])
    if ov < .001:
        if a["reverse"]: raise bad("リバースしたクリップは、先に重ねてからクロスフェードしてください")
        need = round((p.length_ms / 1000 - ov) * SR / a["stretch"]); room = media.get(a["media_id"]).frames - a["offset"] - a["length"]
        if room < need: raise bad("素材の余白が足りません。クリップを重ねてから実行してください")
        a["length"] += need; ov = ea() - tm.to_sec(b["start"])
    f = round(ov * SR); a["fade_out"] = b["fade_in"] = f
    return {"fade_frames": f}


class DuplicateRegion(P):
    start: Tick = Field(ge=0)
    end: Tick = Field(gt=0)
    to: Tick | None = Field(None, ge=0, description="貼り付け先。省略時はend")
    count: int = Field(1, ge=1, le=64)
    track_ids: list[str] | None = Field(None, description="省略時は全トラック")


@command(DuplicateRegion)
def duplicate_region(doc, p):
    """時間範囲内のクリップを(境界で切って)別の位置へ繰り返しコピーする。"""
    if p.end <= p.start: raise bad("範囲が空です")
    room_for([doc["clips"]]); tm = TempoMap(doc["tempo_map"]); tmp = {**doc, "clips": clone(doc["clips"])}; ids = []
    for i in list(tmp["clips"]):
        c = tmp["clips"][i]
        if (p.track_ids and c["track_id"] not in p.track_ids) or clip_end(c, tm) <= p.start or c["start"] >= p.end: continue
        try: parts = split_clip(tmp, SplitClip(clip_id=i, ticks=[p.start, p.end]))["clip_ids"]
        except AppError: parts = [i]
        ids += [k for k in parts if tmp["clips"][k]["start"] >= p.start - 1 and clip_end(tmp["clips"][k], tm) <= p.end + 1]
    to = p.end if p.to is None else p.to; room_for([tmp["clips"][i] for i in ids], p.count)
    return {"clip_ids": [_copy_clip(doc, tmp["clips"][i], start=tick(tmp["clips"][i]["start"] - p.start + to + k * (p.end - p.start))) for k in range(p.count) for i in ids]}


# ---- MIDIノート ----
class AddNotes(P):
    clip_id: str
    notes: list[NoteIn] = Field(min_length=1, max_length=50000)
    extend: bool = Field(True, description="クリップより長いノートがあれば小節単位でクリップを延ばす")


@command(AddNotes)
def add_notes(doc, p):
    """MIDIノートを一括追加する。"""
    c = midi(doc, p.clip_id); new = {new_id("n"): _note(n) for n in p.notes}; c["notes"].update(new)
    if p.extend:
        e = max(n["start"] + n["duration"] for n in new.values())
        if e > c["length"]: c["length"] = -(-e // 3840) * 3840
    return {"note_ids": list(new)}


class NotePatch(P):
    id: str
    pitch: int | None = Field(None, ge=0, le=127)
    start: Tick | None = Field(None, ge=0)
    duration: Tick | None = Field(None, gt=0)
    velocity: int | None = Field(None, ge=1, le=127)
    lyric: str | None = Field(None, max_length=40, description="歌詞。空文字で消す")


class UpdateNotes(P):
    clip_id: str
    notes: list[NotePatch] = Field(min_length=1, max_length=50000)


@command(UpdateNotes)
def update_notes(doc, p):
    """MIDIノートを一括で部分更新する。"""
    c = midi(doc, p.clip_id)
    for n in p.notes:
        if n.id not in c["notes"]: raise not_found("ノート", n.id)
        c["notes"][n.id].update({k: max(1, tick(v)) if k == "duration" else tick(v) for k, v in n.model_dump(exclude_none=True, exclude={"id", "lyric"}).items()})
        if n.lyric is not None:
            c["notes"][n.id].pop("lyric", None)
            if w := _lyric(n.lyric): c["notes"][n.id]["lyric"] = w


class NoteSel(P):
    clip_id: str
    note_ids: list[str] | None = Field(None, description="省略時は全ノート")


def _sel(c, ids):
    if ids is None: return c["notes"]
    if miss := [i for i in ids if i not in c["notes"]]: raise not_found("ノート", miss[0])
    return {i: c["notes"][i] for i in ids}


@command(NoteSel)
def delete_notes(doc, p):
    """MIDIノートを削除する。"""
    c = midi(doc, p.clip_id); ids = list(_sel(c, p.note_ids))
    for i in ids: del c["notes"][i]
    return {"removed": len(ids)}


class Quantize(NoteSel):
    grid: str = Field("1/16", pattern=r"^1/(1|2|4|8|16|32|64)[.t]?$", description="1/16、3連は1/16t、付点は1/8.")
    strength: float = Field(1, ge=0, le=1)
    swing: float = Field(0, ge=0, le=.75, description="偶数番目のグリッドを遅らせる割合")
    ends: bool = Field(False, description="ノートの長さもグリッドに合わせる")


@command(Quantize)
def quantize_notes(doc, p):
    """ノートの開始位置(と任意で長さ)をグリッドに揃える。"""
    c = midi(doc, p.clip_id); g = division_ticks(p.grid)
    def snap(t):
        k = round((t + c["start"]) / g); return k * g + (g * p.swing if k % 2 else 0) - c["start"]
    for n in _sel(c, p.note_ids).values():
        n["start"] = max(0, tick(n["start"] + (snap(n["start"]) - n["start"]) * p.strength))
        if p.ends: n["duration"] = max(1, tick(n["duration"] + (max(g, round(n["duration"] / g) * g) - n["duration"]) * p.strength))


class Humanize(NoteSel):
    timing: Tick = Field(15, ge=0, le=480, description="開始位置のばらつき(±tick)")
    velocity: int = Field(10, ge=0, le=64)
    seed: int | None = None


@command(Humanize)
def humanize_notes(doc, p):
    """開始位置とベロシティに自然なばらつきを加える。seedで再現できる。"""
    c = midi(doc, p.clip_id); r = random.Random(p.seed)
    for n in _sel(c, p.note_ids).values():
        n["start"] = max(0, tick(n["start"] + r.triangular(-p.timing, p.timing))); n["velocity"] = min(127, max(1, round(n["velocity"] + r.triangular(-p.velocity, p.velocity))))


class Transpose(NoteSel):
    semitones: int = Field(ge=-127, le=127)
    in_scale: bool = Field(False, description="trueならsemitonesを「スケールの度数」として扱う")


@command(Transpose)
def transpose_notes(doc, p):
    """ノートを移調する。in_scaleでプロジェクトのスケールに沿って動かす。"""
    c = midi(doc, p.clip_id); root = SPEC["keys"].index(doc["key"]); sc = SPEC["scales"][doc["scale"]]
    ladder = [m for m in range(128) if (m - root) % 12 in sc]
    for n in _sel(c, p.note_ids).values():
        if p.in_scale: v = min(range(len(ladder)), key=lambda i: abs(ladder[i] - n["pitch"])) + p.semitones; q = ladder[v] if 0 <= v < len(ladder) else -1
        else: q = n["pitch"] + p.semitones
        if not 0 <= q <= 127: raise bad("音域(0〜127)を超えるノートがあります")
        n["pitch"] = q


class SetCC(P):
    clip_id: str
    controller: str = Field(description="64=サステイン, 1=モジュレーション, 11=エクスプレッション, 74=明るさ, bend=ピッチベンド(半音)")
    points: list[Point] = Field(max_length=20000)


@command(SetCC)
def set_cc(doc, p):
    """MIDI CC / ピッチベンドのカーブを設定する。空配列で削除。"""
    c = midi(doc, p.clip_id)
    if p.controller not in ("64", "1", "11", "74", "bend"): raise bad("対応しているのは 64, 1, 11, 74, bend です")
    lo, hi = (-24, 24) if p.controller == "bend" else (0, 127)
    if any(not lo <= x.value <= hi for x in p.points): raise bad(f"値は {lo}〜{hi} の範囲です")
    if p.points: c["cc"][p.controller] = sorted(({"tick": tick(x.tick), "value": x.value} for x in p.points), key=lambda x: x["tick"])
    else: c["cc"].pop(p.controller, None)


# ---- サンプラー ----
class ZoneIn(P):
    media_id: str
    start: int = Field(0, ge=0, description="開始フレーム(含む)")
    end: int = Field(0, ge=0, description="終了フレーム(含まない)。0なら末尾")
    loop_start: int = Field(0, ge=0)
    loop_end: int = Field(0, ge=0)
    root_note: int | None = Field(None, ge=0, le=127, description="省略時は音程検出で自動設定")
    name: str | None = Field(None, max_length=120)
    params: dict[str, Any] = Field(default_factory=dict, description="key_low/key_high/fine_tune/loop_mode/reverse/one_shotなど")


ZDEF = SPEC["sampler"]["zone"]


def make_zone(z: ZoneIn) -> tuple[dict, dict | None]:
    m = media.get(z.media_id); end = min(z.end or m.frames, m.frames)
    if end - z.start < 16: raise bad("ゾーンの範囲が短すぎます")
    out = {k: d["default"] for k, d in ZDEF.items()} | check(ZDEF, z.params) | {"media_id": z.media_id, "start": z.start, "end": end, "loop_start": max(z.loop_start, z.start), "loop_end": min(z.loop_end or end, end), "name": z.name or m.name}
    det = None
    if z.root_note is not None: out["root_note"] = z.root_note
    elif "root_note" not in z.params:
        room()
        from ..dsp.pitch import analyze
        det = analyze(media.read(z.media_id, z.start, min(end, z.start + SR * 10)))
        if det["midi_note"] is not None: out["root_note"] = det["midi_note"]; out["fine_tune"] = z.params.get("fine_tune", round(-det["cents"], 2))
        det = {k: det[k] for k in ("frequency_hz", "note", "midi_note", "cents", "voiced_probability", "status")}
    if out["key_low"] > out["key_high"] or out["vel_low"] > out["vel_high"]: raise bad("ゾーンの下限が上限を超えています")
    return out, det


class CreateSampler(P):
    name: str = Field("Sampler", max_length=100)
    zones: list[ZoneIn] = Field(default_factory=list, max_length=512)
    params: dict[str, Any] = Field(default_factory=dict)
    id: str | None = None
    create_track: bool = Field(False, description="このサンプラーを鳴らすトラックも作る")


@command(CreateSampler)
def create_sampler(doc, p):
    """サンプラーを作る。root_noteを省略したゾーンは音程検出で設定し、セント差も補正する。判定不能ならC4のまま。"""
    i = unique_id(doc, p.id, "smp", doc["samplers"]); made = [make_zone(z) for z in p.zones]; ids = [new_id("zon") for _ in made]
    doc["samplers"][i] = {"name": p.name, "params": check(SPEC["sampler"]["params"], p.params), "zones": {a: z for a, (z, _) in zip(ids, made)}}
    out = {"sampler_id": i, "zone_ids": ids, "detected": [d for _, d in made]}
    if p.create_track: out |= create_track(doc, CreateTrack(type="sampler", name=p.name, sampler_id=i))
    return out


class UpdateSampler(P):
    sampler_id: str
    name: str | None = Field(None, max_length=100)
    params: dict[str, Any] | None = None


@command(UpdateSampler)
def update_sampler(doc, p):
    """サンプラー全体の設定(mode, attack, lowpass, mono等)を部分更新する。"""
    s = sampler(doc, p.sampler_id)
    if p.name: s["name"] = p.name
    if p.params: s["params"] = {**s["params"], **check(SPEC["sampler"]["params"], p.params)}


class SamplerRef(P):
    sampler_id: str


@command(SamplerRef)
def delete_sampler(doc, p):
    """サンプラーを削除する(参照中のトラックは無音になる)。"""
    sampler(doc, p.sampler_id); del doc["samplers"][p.sampler_id]
    for t in doc["tracks"].values():
        if t["sampler_id"] == p.sampler_id: t["sampler_id"] = None


class AddZones(P):
    sampler_id: str
    zones: list[ZoneIn] = Field(min_length=1, max_length=512)


@command(AddZones)
def add_zones(doc, p):
    """サンプラーにゾーンを追加する。"""
    s = sampler(doc, p.sampler_id); made = [make_zone(z) for z in p.zones]; ids = [new_id("zon") for _ in made]
    s["zones"].update({a: z for a, (z, _) in zip(ids, made)}); return {"zone_ids": ids, "detected": [d for _, d in made]}


class UpdateZone(P):
    sampler_id: str
    zone_id: str
    start: int | None = Field(None, ge=0)
    end: int | None = Field(None, gt=0)
    loop_start: int | None = Field(None, ge=0)
    loop_end: int | None = Field(None, ge=0)
    name: str | None = Field(None, max_length=120)
    params: dict[str, Any] | None = None


@command(UpdateZone)
def update_zone(doc, p):
    """ゾーンの範囲・ループ・ルート音・キー範囲などを部分更新する。"""
    z = sampler(doc, p.sampler_id)["zones"].get(p.zone_id)
    if not z: raise not_found("ゾーン", p.zone_id)
    z.update(p.model_dump(exclude_none=True, exclude={"sampler_id", "zone_id", "params"})); z.update(check(ZDEF, p.params or {}))
    n = media.get(z["media_id"]).frames; z["end"] = min(z["end"], n)
    if z["end"] - z["start"] < 16: raise bad("ゾーンの範囲が短すぎます")
    if z["key_low"] > z["key_high"] or z["vel_low"] > z["vel_high"]: raise bad("ゾーンの下限が上限を超えています")
    z["loop_start"] = min(max(z["loop_start"], z["start"]), z["end"]); z["loop_end"] = min(max(z["loop_end"], z["loop_start"]), z["end"])


class ZoneRef(P):
    sampler_id: str
    zone_id: str


@command(ZoneRef)
def remove_zone(doc, p):
    """ゾーンを削除する。"""
    if sampler(doc, p.sampler_id)["zones"].pop(p.zone_id, None) is None: raise not_found("ゾーン", p.zone_id)


@command(ZoneRef)
def auto_tune_zone(doc, p):
    """ゾーンの音程を検出し直し、ルート音と微調整を設定する。"""
    z = sampler(doc, p.sampler_id)["zones"].get(p.zone_id)
    if not z: raise not_found("ゾーン", p.zone_id)
    from ..dsp.pitch import analyze
    r = analyze(media.read(z["media_id"], z["start"], min(z["end"], z["start"] + SR * 10)))
    if r["midi_note"] is None: raise AppError(422, "pitch_undetermined", "音程を判定できません。ルート音を手動で指定してください", {"reason": r["status"]})
    z["root_note"], z["fine_tune"] = r["midi_note"], round(-r["cents"], 2)
    return {k: r[k] for k in ("frequency_hz", "note", "midi_note", "cents", "voiced_probability")}


# ---- 音源パック(第30章) ----
def _pack(t):
    from . import instruments
    if (t["instrument"] or {}).get("type") != "pack": raise bad("音源パックのトラックではありません。先に load_instrument を実行してください")
    return instruments.get_pack(t["instrument"]["instrument_id"])


SEED = Field(None, ge=0, le=2**31 - 1, description="乱数シード。同じ値なら同じ音になる")


class LoadInstrument(P):
    instrument_id: str = Field(description="chip.pico, future.saw, drums.pop, piano.upright_kw など。user:<プリセットID>も可")
    track_id: str | None = Field(None, description="省略時は新しいトラックを作る")
    params: dict[str, Any] = Field(default_factory=dict)
    seed: int | None = SEED
    name: str | None = Field(None, max_length=100)


@command(LoadInstrument)
def load_instrument(doc, p):
    """音源パックをトラックに読み込む。未導入の録音音源も設定でき、その場合はwarningに復旧手順を返す(導入するまで無音)。"""
    from . import instruments
    d, saved = instruments.resolve(p.instrument_id)
    inst = {"type": "pack", "instrument_id": d["id"], "version": d["version"], "preset": d["name"], "params": {**{k: x["default"] for k, x in d["params"].items()}, **(saved.get("params") or {}), **check(d["params"], p.params)},
            "seed": p.seed if p.seed is not None else saved.get("seed", 1), "dry": bool(saved.get("dry", False)), "pads": clone(saved.get("pads") or {}), "pad_outputs": {}}
    if p.track_id:
        t = track(doc, p.track_id); tid = p.track_id
        if t["type"] != "instrument": raise bad("instrumentトラックではありません")
        if p.name: t["name"] = p.name
        for k in [k for k in t["automation"] if k.startswith("inst:") and k[5:] not in d["params"]]: del t["automation"][k]
    else: tid = create_track(doc, CreateTrack(type="instrument", name=p.name or d["name_ja"]))["track_id"]
    doc["tracks"][tid]["instrument"] = inst; st = instruments.status(d["id"])
    return {"track_id": tid, "instrument_id": d["id"], "instrument_status": st["status"], "warning": st["message"]}


class SetInstrumentParams(P):
    track_id: str
    params: dict[str, Any] = Field(default_factory=dict, description="部分更新。範囲は GET /instruments/{id} の params を参照")
    seed: int | None = SEED
    dry: bool | None = Field(None, description="trueで内蔵の空間系とダッキングを外す")


@command(SetInstrumentParams)
def set_instrument_params(doc, p):
    """音源パックのパラメータ(マクロを含む)・シード・ドライを変更する。"""
    t = track(doc, p.track_id); d = _pack(t); i = t["instrument"]
    i["params"] = {**i["params"], **check(d["params"], p.params)}
    if p.seed is not None: i["seed"] = p.seed
    if p.dry is not None: i["dry"] = p.dry


class ReplacePad(P):
    track_id: str
    pad_id: str
    slice_id: str | None = Field(None, description="第29章のスライス")
    media_id: str | None = None
    start: int = Field(0, ge=0, description="media_id指定時の開始フレーム")
    end: int = Field(0, ge=0, description="終了フレーム。0なら末尾")
    gain_db: float = Field(0, ge=-48, le=24)
    reset: bool = Field(False, description="元の音源に戻す")


@command(ReplacePad)
def replace_pad_sample(doc, p):
    """ドラムのパッドの音を、スライスまたは素材で差し替える。reset=trueで元に戻す。"""
    from . import instruments
    t = track(doc, p.track_id); d = _pack(t); instruments.pad_note(d, p.pad_id); pads = t["instrument"]["pads"]
    if p.reset: return {"reset": pads.pop(p.pad_id, None) is not None}
    if bool(p.slice_id) == bool(p.media_id): raise bad("slice_id と media_id のどちらか一方を指定してください")
    if p.slice_id:
        from . import slices
        r = slices.get_slice(p.slice_id); s = r[1] if isinstance(r, tuple) else r
        src = s.get("source_media_id") or (r[0].media_id if isinstance(r, tuple) else None)
        z = {"media_id": src, "start": s["start_frame"], "end": s["end_frame"], "root_note": s.get("root_note"), "fine_tune": -(s.get("cents") or 0), "name": s["name"], "gain": (s.get("gain_db") or 0) + p.gain_db}
    else:
        m = media.get(p.media_id); z = {"media_id": m.id, "start": p.start, "end": min(p.end or m.frames, m.frames), "root_note": None, "fine_tune": 0, "name": m.name, "gain": p.gain_db}
    media.get(z["media_id"])
    if z["end"] - z["start"] < 16: raise bad("範囲が短すぎます")
    pads[p.pad_id] = z; return {"pad": z}


class SetPadOutput(P):
    track_id: str
    pad_id: str
    output: str = Field(description="group/fxトラックのID。空文字でトラック本体に戻す")


@command(SetPadOutput)
def set_pad_output(doc, p):
    """パッドの音を、別のgroup/fxトラックへ直接送る(パーツ別ミックス用)。"""
    from . import instruments
    t = track(doc, p.track_id); instruments.pad_note(_pack(t), p.pad_id); o = t["instrument"]["pad_outputs"]
    if not p.output: o.pop(p.pad_id, None); return
    if track(doc, p.output)["type"] not in ("group", "fx"): raise bad("出力先はgroup/fxトラックだけです")
    o[p.pad_id] = p.output; assert_acyclic(doc)


class PerfEvent(P):
    note: str | int | None = Field(None, description="C5 / F#3 / MIDI番号。C4=60")
    pad_id: str | None = Field(None, description="打楽器はnoteの代わりに指定")
    start_tick: Tick = Field(ge=0, description="クリップ先頭からのtick(960=4分音符)")
    duration_ticks: Tick = Field(240, gt=0)
    strength: float = Field(.8, ge=0, le=1)


class AddPerformance(P):
    track_id: str
    events: list[PerfEvent] = Field(min_length=1, max_length=50000)
    clip_id: str | None = Field(None, description="省略時は新しいクリップを作る")
    start: Tick = Field(0, ge=0, description="新しいクリップの位置")
    instrument_id: str | None = Field(None, description="指定すると、違う音源の場合だけ読み込む")
    params: dict[str, Any] = Field(default_factory=dict)


@command(AddPerformance)
def add_performance_events(doc, p):
    """音名またはパッドIDと強さ(0〜1)で演奏を追加する。音源の選択とパラメータ変更も同時にできる。"""
    from . import instruments
    t = track(doc, p.track_id)
    if p.instrument_id and ((t["instrument"] or {}).get("instrument_id") != p.instrument_id): load_instrument(doc, LoadInstrument(track_id=p.track_id, instrument_id=p.instrument_id, params=p.params))
    elif p.params: set_instrument_params(doc, SetInstrumentParams(track_id=p.track_id, params=p.params))
    notes = []
    for e in p.events:
        if (e.note is None) == (e.pad_id is None): raise bad("note と pad_id のどちらか一方を指定してください")
        n = instruments.pad_note(_pack(t), e.pad_id) if e.pad_id else instruments.note_number(e.note)
        notes.append(NoteIn(pitch=n, start=e.start_tick, duration=e.duration_ticks, velocity=instruments.velocity(e.strength)))
    if p.clip_id:
        if midi(doc, p.clip_id)["track_id"] != p.track_id: raise bad("clip_idが別のトラックのものです")
        return {"clip_id": p.clip_id, **add_notes(doc, AddNotes(clip_id=p.clip_id, notes=notes))}
    end = max(n.start + n.duration for n in notes)
    return create_midi_clip(doc, CreateMidiClip(track_id=p.track_id, start=p.start, length=-(-end // 3840) * 3840, notes=notes))


# ボーカルモードのコマンドも REG に登録する(上の部品を使うので、最後に読む)
from . import vocal_mode  # noqa: E402, F401
