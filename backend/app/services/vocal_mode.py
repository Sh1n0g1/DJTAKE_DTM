"""ボーカルモード。取り決めは docs/VOCAL.md。

加工は普通のエフェクトで、録音した素材には触れない。音の計算(解析・音程の編集・加工)は engine/ だけが行い、ここは文書の編集と、解析結果の保存だけを受け持つ。
"""
import os
import threading
from typing import Any, Literal

import numpy as np
import soundfile as sf
from pydantic import Field
from sqlalchemy import select

from .. import who
from ..config import ANALYZE_SEC, DATA, LONG_SEC, RENDER_SEC, SPEC, SR
from ..errors import AppError, bad, not_found
from ..models import PresetRow, Session, new_id
from . import jobs, media, quota
from . import projects as P_
from .commands import (AddEffect, CreateTrack, EffectRef, GroupTracks, P, SplitClip, Tick, _copy_clip, add_effect, assert_acyclic, audio, check, command, create_track, group_tracks, remove_effect, room, room_for, split_clip, tick, track)
from .projects import clone, dumps, loads, ordered
from .timeutil import TempoMap, clip_end

VOCAL = SPEC["vocal"]
CHAIN, KNOBS, BASE, BUILTIN = VOCAL["chain"], VOCAL["knobs"], VOCAL["knob_base"], VOCAL["presets"]
FX = SPEC["effects"]
NOTE_MIN, MAX_NOTES, MAX_CURVE = 480, 5000, 2000   # 音符の最短(10ms)、1クリップの編集の数、手描きの点の数
SURE = .5                                          # これより自信の無い音符は補正しない
FADE = 240                                         # テイクの継ぎ目のフェード(5ms)
MAX_CHAIN = 32
FORMAT = "djtk-vocal-preset"
VERSION = 2                                        # 解析の版。古い版で保存したものは計算し直す


# ---- 解析。素材ごとに1回だけ計算して残す ----
def voice_path(mid: str): return DATA / "derived" / f"{mid}.voice.json"


def run_voice(path, cancelled: threading.Event | None = None) -> dict:
    """engineに解析させる。形は docs/VOCAL.md の VoiceAnalysis。"""
    from . import render
    return render._node({"cmd": "voice", "path": str(path)}, None, cancelled)


def saved(mid: str) -> dict | None:
    """保存済みの解析。音符には、開始位置から決まるIDを付ける。"""
    media.get(mid)
    try: a = loads(voice_path(mid).read_bytes())
    except (OSError, ValueError): return None
    if a.get("version", 0) < VERSION: return None
    for n in a["notes"]: n["id"] = f"n{n['start']}"
    return a


def analyze(mid: str, cancelled: threading.Event | None = None) -> dict:
    if a := saved(mid): return a
    m = media.get(mid); quota.short(m.frames, ANALYZE_SEC, "声の解析")
    with media.lock_for(f"voice:{mid}"):   # 同じ素材を同時に頼まれても、計算は1回
        if a := saved(mid): return a
        a = run_voice(media.wav_path(mid), cancelled)
        if not isinstance(a.get("f0"), list) or not isinstance(a.get("notes"), list) or not isinstance(a.get("confidence"), list): raise AppError(500, "analysis_failed", "声の解析の結果を読み取れませんでした")
        b = dumps(a); shared = m.owner == who.SHARED
        if not shared: quota.spend(len(b))
        p = voice_path(mid); t = p.with_name(f"{p.name}.{os.getpid()}.{threading.get_ident()}.tmp"); t.write_bytes(b); os.replace(t, p)
        try: media.get(mid)
        except AppError: p.unlink(missing_ok=True); raise   # 計算している間に素材が消えた
    return saved(mid) or a


def note_name(m: float | None) -> str | None: return None if m is None else f"{SPEC['keys'][round(m) % 12]}{round(m) // 12 - 1}"


def brief(mid: str, a: dict, limit=200) -> dict:
    """解析の要約。曲線は含めない。"""
    r, n = a.get("range"), len(a["f0"])
    return {"media_id": mid, "duration_sec": round(n * a["hop"] / SR, 3), "voiced_ratio": round(a["kind"].count("v") / n, 3) if n else None, "key": a.get("key"),
            "range": r and {**r, "low_note": note_name(r["low"]), "high_note": note_name(r["high"])}, "note_count": len(a["notes"]),
            "notes": [{**x, "note": note_name(x["source"]), "cents": round((x["source"] - round(x["source"])) * 100, 1), "start_sec": round(x["start"] / SR, 3), "end_sec": round(x["end"] / SR, 3)} for x in a["notes"][:limit]], "reason": a.get("reason")}


def analyze_job(pid: str, cid: str) -> dict:
    """解析のJob。済んでいる素材は、待たずに status:"done"(id は null)で返す。"""
    mid = audio(P_.load(pid)[1], cid)["media_id"]
    if a := saved(mid): return {"id": None, "project_id": pid, "kind": "vocal-analysis", "status": "done", "progress": 1.0, "result": {**brief(mid, a), "cached": True}, "error": None}
    quota.short(media.get(mid).frames, ANALYZE_SEC, "声の解析")
    return jobs.submit("vocal-analysis", lambda _, c: {**brief(mid, analyze(mid, c)), "cached": False}, pid, {"clip_id": cid, "media_id": mid})


def pitch(pid: str, cid: str) -> dict:
    c = audio(P_.load(pid)[1], cid); a = saved(c["media_id"])
    return {"clip_id": cid, "media_id": c["media_id"], **{k: c[k] for k in ("offset", "length", "stretch", "pitch")}, "analysis": a, "edit": c.get("vocal"), "reason": a.get("reason") if a else "not_analyzed"}


# ---- エフェクトの並び ----
class On(P):
    track_id: str | None = Field(None, description="トラック全体が対象の時")
    clip_id: str | None = Field(None, description="1つのクリップだけが対象の時。track_idとどちらか一方を指定する")


def target(doc, p) -> dict:
    if (p.track_id is None) == (p.clip_id is None): raise bad("track_id と clip_id のどちらか一方を指定してください")
    if p.clip_id: return audio(doc, p.clip_id)
    t = track(doc, p.track_id)
    if t["type"] in ("midi", "master"): raise bad("MIDIトラックとMasterには、ボーカルの加工を挿せません")
    return t


where = lambda p: {"track_id": p.track_id} if p.track_id else {"clip_id": p.clip_id}


def find(x: dict, type_: str):
    """その種類のエフェクト。複数あれば、効いている最初のもの。"""
    es = [(i, e) for i, e in ordered(x.get("effects") or {}) if e["type"] == type_]
    return next((v for v in es if not v[1]["bypass"]), es[0] if es else (None, None))


def slot(x: dict, type_: str) -> int:
    """標準の並び(spec.vocal.chain)での、挿す場所。ボーカル用でないエフェクトの順は変えない。"""
    at = [CHAIN.index(e["type"]) if e["type"] in CHAIN else None for _, e in ordered(x.get("effects") or {})]; k = CHAIN.index(type_)
    if (i := next((i for i, v in enumerate(at) if v is not None and v > k), None)) is not None: return i
    return max((i + 1 for i, v in enumerate(at) if v is not None), default=len(at))


def put(doc, p, type_, params: dict, mix=None, bypass=None, add=True, base=None) -> str | None:
    """あれば直し、無ければ標準の場所に挿す。"""
    x = target(doc, p); i, e = find(x, type_)
    if e is None:
        if not add: return None
        return add_effect(doc, AddEffect(**where(p), type=type_, params={**(base or {}), **params}, mix=1 if mix is None else mix, bypass=bool(bypass), index=slot(x, type_)))["effect_id"]
    e["params"] = {**e["params"], **check(FX[type_]["params"], params, doc)}
    if mix is not None: e["mix"] = mix
    if bypass is not None: e["bypass"] = bypass
    assert_acyclic(doc); return i


# ---- つまみ。frontend/src/vocal/knobs.ts と同じ計算 ----
def knob(x: dict, name: str) -> float:
    k = KNOBS[name]; _, e = find(x, k["type"])
    if e is None or e["bypass"]: return 0.0
    v = e["mix"] if k["param"] == "mix" else e["params"].get(k["param"], FX[k["type"]]["params"][k["param"]]["default"])
    return min(1.0, max(0.0, round((v - k["from"]) / (k["to"] - k["from"]), 6)))


def knob_values(name: str, v: float) -> dict:
    k = KNOBS[name]; return {q["param"]: round(q["from"] + (q["to"] - q["from"]) * v, 6) for q in (k, *k["also"])}


# ---- プリセット ----
def clean_chain(chain: Any) -> list[dict]:
    """プリセットの並びを確かめる。トラックを指す項目は、別の曲では意味が無いので外す。"""
    if not isinstance(chain, list) or not chain: raise bad("chain は、エフェクトを1つ以上並べた配列です")
    if len(chain) > MAX_CHAIN: raise bad(f"1つのプリセットに入れられるエフェクトは{MAX_CHAIN}個までです")
    out = []
    for n, e in enumerate(chain):
        if not isinstance(e, dict): raise bad(f"chain[{n}] の形が不正です")
        if e.get("type") not in CHAIN: raise bad(f"chain[{n}]: ボーカルのプリセットに入れられない種類です: {str(e.get('type'))[:60]}", {"available": CHAIN})
        if x := sorted(set(e) - {"type", "mix", "params"}): raise bad(f"chain[{n}]: 知らない項目です: {', '.join(map(str, x))[:100]}")
        mix, params, defs = e.get("mix", 1), e.get("params", {}), FX[e["type"]]["params"]
        if isinstance(mix, bool) or not isinstance(mix, (int, float)) or not 0 <= mix <= 1: raise bad(f"chain[{n}] ({e['type']}): mix は 0〜1 の数値で指定してください")
        if not isinstance(params, dict): raise bad(f"chain[{n}] ({e['type']}): params の形が不正です")
        try: params = check(defs, params)
        except AppError as x: raise bad(f"chain[{n}] ({e['type']}): {x.message}", x.details)
        out.append({"type": e["type"], "mix": mix, "params": {k: v for k, v in params.items() if defs[k]["type"] != "track"}})
    return out


def chain_of(x: dict) -> tuple[list[dict], list[str]]:
    """いまの並びをプリセットの形にする。バイパス中のものと、ボーカル用でないものは入れない(後者は種類を返す)。"""
    es = [e for _, e in ordered(x.get("effects") or {}) if not e["bypass"]]
    return [{"type": e["type"], "mix": e["mix"], "params": {k: v for k, v in e["params"].items() if FX[e["type"]]["params"].get(k, {}).get("type") != "track"}} for e in es if e["type"] in CHAIN], [e["type"] for e in es if e["type"] not in CHAIN]


def own_preset(i: str) -> PresetRow:
    with Session() as s: r = s.get(PresetRow, i)
    if not r or r.owner != who.uid() or r.kind != "vocal": raise not_found("ボーカルのプリセット", i)
    return r


def preset_view(r: PresetRow) -> dict: return {"id": r.id, "name": r.name, "name_ja": r.name, "description_ja": r.data.get("description", ""), "builtin": False, "chain": r.data["chain"]}


def preset(i: str) -> dict: return {"id": i, **BUILTIN[i], "builtin": True} if i in BUILTIN else preset_view(own_preset(i))


def presets() -> list[dict]:
    with Session() as s: rows = s.scalars(select(PresetRow).where(PresetRow.owner == who.uid(), PresetRow.kind == "vocal").order_by(PresetRow.name, PresetRow.id)).all()
    return [preset(i) for i in BUILTIN] + [preset_view(r) for r in rows]


def save_preset(name: str, chain: Any, description="", i: str | None = None) -> dict:
    """i を渡すと上書き。"""
    name = media.safe_name(name)[:100]; d = {"chain": clean_chain(chain), **({"description": description.strip()} if description.strip() else {})}; quota.spend(len(dumps(d)))
    with Session() as s:
        if i: own_preset(i); r = s.get(PresetRow, i); r.name, r.data = name, d
        else: r = PresetRow(id=new_id("pre"), kind="vocal", name=name, data=d); s.add(r)
        s.commit(); return preset_view(r)


def delete_preset(i: str):
    if i in BUILTIN: raise bad("内蔵のプリセットは消せません")
    own_preset(i)
    with Session() as s: s.delete(s.get(PresetRow, i)); s.commit()


# ---- Command: 切り替え・並び・つまみ ----
class SetVocalMode(P):
    track_id: str
    enabled: bool


@command(SetVocalMode)
def set_vocal_mode(doc, p):
    """オーディオトラックのボーカルモードを切り替える。画面の状態だけで、エフェクトは足しも外しもしない。"""
    t = track(doc, p.track_id)
    if t["type"] != "audio": raise bad("ボーカルモードにできるのは、オーディオトラックだけです")
    if p.enabled or t.get("vocal"): t["vocal"] = {"preset": None, **(t.get("vocal") or {}), "enabled": p.enabled}


class ApplyVocalPreset(On):
    preset: str | None = Field(None, max_length=100, description="内蔵のID(" + ", ".join(BUILTIN) + ")か、自作のプリセットのID")
    chain: list[dict[str, Any]] | None = Field(None, description="presetの中身の代わりに使う並び [{type,mix,params}]")


@command(ApplyVocalPreset)
def apply_vocal_preset(doc, p):
    """ボーカルのプリセットを適用する。ボーカル系のエフェクト(gate〜limiter)の並びだけを置き換え、ほかのエフェクトは残す。clip_idならそのクリップだけにかかる。"""
    x = target(doc, p)
    if p.preset is None and p.chain is None: raise bad("preset か chain を指定してください")
    new = clean_chain(p.chain if p.chain is not None else preset(p.preset)["chain"])
    old = [(n, i) for n, (i, e) in enumerate(ordered(x.get("effects") or {})) if e["type"] in CHAIN]; at = old[0][0] if old else 0; auto = len(x.get("automation", ()))
    for _, i in old: remove_effect(doc, EffectRef(effect_id=i))
    lost = auto - len(x.get("automation", ())); ids = [add_effect(doc, AddEffect(**where(p), type=e["type"], mix=e["mix"], params=e["params"], index=at + n))["effect_id"] for n, e in enumerate(new)]
    if x["type"] == "audio" and p.track_id: x["vocal"] = {"enabled": (x.get("vocal") or {}).get("enabled", True), "preset": p.preset}
    return {"effect_ids": ids, "removed": len(old), "removed_automation": lost}


class SetVocalKnob(On):
    knob: Literal[tuple(KNOBS)] = Field(description="tune=ケロケロ, robot, cute=かわいさ, deep=低く太く, distortion=歪み, width=広がり, reverb, delay")
    value: float = Field(ge=0, le=1)


@command(SetVocalKnob)
def set_vocal_knob(doc, p):
    """かんたん画面のつまみ(0〜1)。実際のエフェクトの値に直す。無いエフェクトは標準の場所に足し、0なら足さない。cuteとdeepは同じ声質の移動の表と裏なので、片方を上げるともう片方は0になる。"""
    x = target(doc, p); k = KNOBS[p.knob]; i, _ = find(x, k["type"])
    if p.value == 0 and knob(x, p.knob) == 0: return {"effect_id": i, "value": 0.0}   # すでに0。cuteの0で、deepの値を消さない
    v = knob_values(p.knob, p.value); mix = v.pop("mix", None)
    i = put(doc, p, k["type"], v, mix, False, base=BASE.get(k["type"])); return {"effect_id": i, "value": knob(x, p.knob)}


class SetVocalEffect(On):
    type: Literal[tuple(CHAIN)]
    params: dict[str, Any] = Field(default_factory=dict, description="部分更新")
    mix: float | None = Field(None, ge=0, le=1)
    bypass: bool | None = None
    add: bool = Field(True, description="無い時に、標準の順の場所へ足す。falseなら何もしない")


@command(SetVocalEffect)
def set_vocal_effect(doc, p):
    """ボーカル系のエフェクトを、種類で指定して直す。無ければ標準の順の場所に足す。effect_idを調べずに済む。"""
    return {"effect_id": put(doc, p, p.type, p.params, p.mix, p.bypass, p.add)}


# ---- Command: 音程の編集。位置は元の素材(stretch=1)のフレーム ----
class VocalNoteIn(P):
    start: int | None = Field(None, ge=0, description="元の位置(素材のフレーム)")
    end: int | None = Field(None, gt=0)
    source: float | None = Field(None, ge=0, le=127, description="解析した中心の音程(MIDI、小数)")
    shift: float | None = Field(None, ge=-48, le=48, description="半音。0.01が1セント")
    to_start: int | None = Field(None, ge=0, description="発音の位置の変更後(素材のフレーム)")
    to_end: int | None = Field(None, gt=0)
    vibrato: float | None = Field(None, ge=0, le=2, description="ビブラートの倍率")
    drift: float | None = Field(None, ge=0, le=1, description="ゆっくりした音程のずれを直す量")
    curve: list[tuple[int, float]] | None = Field(None, max_length=MAX_CURVE, description="手描きの曲線 [[素材のフレーム, 目標の音程(MIDI、小数)]]。shift・vibrato・driftより優先")
    formant: float | None = Field(None, ge=-12, le=12, description="声質の移動(半音)")


SAME = {"shift": 0, "vibrato": 1, "drift": 0, "formant": 0}   # この値なら、書かないのと同じ


def tidy(n: dict) -> dict:
    """変えない項目を省く。同じ編集が、いつも同じ形(=同じ素材キー)になる。"""
    out = {k: n[k] for k in ("start", "end", "source")}
    for k, v in SAME.items():
        if k in n and abs(n[k] - v) > 1e-9: out[k] = n[k]
    for k, b in (("to_start", "start"), ("to_end", "end")):
        if k in n and n[k] != n[b]: out[k] = n[k]
    if n.get("curve"): out["curve"] = [list(q) for q in n["curve"]]
    return out


def changed(n: dict) -> bool: return len(n) > 3


def store(c: dict, notes: dict, bypass: bool | None = None):
    """編集を確かめて、クリップに書く。空になれば、元の形に戻す。"""
    frames = media.get(c["media_id"]).frames; a = saved(c["media_id"]); known = {n["id"]: (n["start"], n["end"]) for n in a["notes"]} if a else {}
    notes = {i: tidy(n) for i, n in notes.items()}; notes = {i: n for i, n in notes.items() if changed(n) or known.get(i) != (n["start"], n["end"])}   # 解析のままの音符は書かない
    if len(notes) > MAX_NOTES: raise bad(f"1つのクリップで編集できる音符は{MAX_NOTES}個までです")
    last = (0, None)
    for i, n in sorted(notes.items(), key=lambda q: q[1]["start"]):
        if n["end"] - n["start"] < NOTE_MIN or n["end"] > frames: raise bad(f"音符 {i} の範囲が不正です(10ms以上で、素材の中)", {"start": n["start"], "end": n["end"], "frames": frames})
        if n["start"] < last[0]: raise bad(f"音符 {last[1]} と {i} の範囲が重なっています")
        s, e = n.get("to_start", n["start"]), n.get("to_end", n["end"])
        if e - s < NOTE_MIN or e > frames: raise bad(f"音符 {i} の移動後の範囲が不正です(10ms以上で、素材の中)", {"to_start": s, "to_end": e, "frames": frames})
        if q := n.get("curve"):
            if any(x[0] >= y[0] for x, y in zip(q, q[1:])) or q[0][0] < n["start"] or q[-1][0] > n["end"]: raise bad(f"音符 {i} の曲線は、音符の範囲の中で、位置の順に並べてください")
            if any(not 0 <= v <= 127 for _, v in q): raise bad(f"音符 {i} の曲線の音程は 0〜127 の範囲です")
        last = (n["end"], i)
    b = (c.get("vocal") or {}).get("bypass", False) if bypass is None else bypass
    room(len(dumps(notes)))
    if notes: c["vocal"] = {**({"bypass": True} if b else {}), "notes": notes}
    else: c.pop("vocal", None)


def edits(c: dict) -> dict: return clone((c.get("vocal") or {}).get("notes") or {})


def every(c: dict) -> tuple[dict, dict | None]:
    """編集済みの音符と、まだ触っていない解析の音符。"""
    a, out = saved(c["media_id"]), edits(c); spans = [(n["start"], n["end"]) for n in out.values()]
    for n in a["notes"] if a else ():
        if n["id"] not in out and not any(s < n["end"] and n["start"] < e for s, e in spans): out[n["id"]] = {k: n[k] for k in ("start", "end", "source")}
    return dict(sorted(out.items(), key=lambda q: q[1]["start"])), a


def pick(notes: dict, ids: list[str]) -> list[str]:
    if miss := [i for i in ids if i not in notes]: raise not_found("歌声の音符", miss[0])
    return list(dict.fromkeys(ids))


def center(a: dict | None, s: int, e: int) -> float | None:
    """範囲の中心の音程(MIDI、小数)。声の高さが分からなければNone。"""
    f = [x for x in a["f0"][-(-s // a["hop"]):e // a["hop"] + 1] if x] if a else []
    return round(float(69 + 12 * np.log2(np.median(f) / 440)), 4) if f else None


def sure(a: dict, n: dict) -> float:
    """範囲の、声のある所の自信の平均。声が無ければ0。"""
    s, e = n["start"] // a["hop"], n["end"] // a["hop"] + 1; v = [c for f, c in zip(a["f0"][s:e], a["confidence"][s:e]) if f]
    return sum(v) / len(v) if v else 0.0


class EditVocalPitch(P):
    clip_id: str
    notes: dict[str, VocalNoteIn | None] | None = Field(None, description="{音符のID: 変える項目}。項目をnullにすると元に戻し、音符ごとnullにすると編集を消す。解析の音符のID(n開始位置)はそのまま使える。新しいIDには start・end・source が要る")
    replace: bool = Field(False, description="trueなら、今までの編集を全て捨ててnotesに置き換える")
    bypass: bool | None = Field(None, description="trueなら編集を残したまま、元の音で鳴らす(比較用)")


@command(EditVocalPitch)
def edit_vocal_pitch(doc, p):
    """歌声の音程・位置・長さ・ビブラート・声質を音符ごとに変える(音程エディタ)。元の素材は変わらない。"""
    c = audio(doc, p.clip_id); notes = {} if p.replace else edits(c); a = saved(c["media_id"]) if p.notes else None; known = {n["id"]: {k: n[k] for k in ("start", "end", "source")} for n in a["notes"]} if a else {}
    if p.notes is None and p.bypass is None and not p.replace: raise bad("notes か bypass を指定してください")
    if len(p.notes or ()) > MAX_NOTES: raise bad(f"一度に編集できる音符は{MAX_NOTES}個までです")
    for i, n in (p.notes or {}).items():
        if n is None: notes.pop(i, None); continue
        if not i or len(i) > 64 or not all(q.isascii() and (q.isalnum() or q in "_-") for q in i): raise bad("音符のIDは英数字と_-のみ、64文字以内です")
        cur = dict(notes.get(i) or known.get(i) or {})
        for k in n.model_fields_set:
            v = getattr(n, k)
            if v is not None: cur[k] = v
            elif k in ("start", "end", "source"): raise bad(f"音符 {i} の {k} は消せません")
            else: cur.pop(k, None)
        if miss := [k for k in ("start", "end", "source") if k not in cur]: raise bad(f"音符 {i} に {'・'.join(miss)} が必要です")
        notes[i] = cur
    store(c, notes, p.bypass); return {"edited": len((c.get("vocal") or {}).get("notes", ()))}


def bend_at(q: list, f: int) -> float: return float(np.interp(f, [x for x, _ in q], [y for _, y in q]))


class SplitVocalNote(P):
    clip_id: str
    note_id: str
    at: int = Field(gt=0, description="分ける位置(素材のフレーム)")


@command(SplitVocalNote)
def split_vocal_note(doc, p):
    """歌声の音符を2つに分ける。音は変わらない。"""
    c = audio(doc, p.clip_id); notes, a = every(c); pick(notes, [p.note_id]); n = notes[p.note_id]; s, e, at = n["start"], n["end"], p.at
    if at - s < NOTE_MIN or e - at < NOTE_MIN: raise bad("分ける位置は、音符の両端から10ms以上内側にしてください", {"start": s, "end": e})
    l, r = {**n, "end": at}, {**clone(n), "start": at}
    if not n.get("drift"):   # 平らにする途中の音符は、中心を変えると音が変わる
        for q in (l, r):
            if (v := center(a, q["start"], q["end"])) is not None: q["source"] = v
    if "to_start" in n or "to_end" in n:
        x, y = n.get("to_start", s), n.get("to_end", e); m = round(x + (at - s) / (e - s) * (y - x)); l["to_start"], l["to_end"], r["to_start"], r["to_end"] = x, m, m, y
    if q := n.get("curve"):
        v = round(bend_at(q, at), 4); l["curve"], r["curve"] = [*(k for k in q if k[0] < at), [at, v]], [[at, v], *(k for k in q if k[0] > at)]
    new = f"n{at}" if f"n{at}" not in notes else new_id("vn"); cur = edits(c); cur[p.note_id], cur[new] = l, r; store(c, cur); return {"note_ids": [p.note_id, new]}


class JoinVocalNotes(P):
    clip_id: str
    note_ids: list[str] = Field(min_length=2, max_length=500)


@command(JoinVocalNotes)
def join_vocal_notes(doc, p):
    """並んだ歌声の音符を1つにまとめる。移動量などが違えば、長さで重みを付けた平均になる。"""
    c = audio(doc, p.clip_id); notes, a = every(c); ids = sorted(pick(notes, p.note_ids), key=lambda i: notes[i]["start"]); ns = [notes[i] for i in ids]
    if len(ids) < 2: raise bad("2つ以上の音符を指定してください")
    s, e = ns[0]["start"], ns[-1]["end"]
    if any(i not in ids and n["start"] < e and n["end"] > s for i, n in notes.items()): raise bad("間に別の音符があります。続いている音符だけをまとめられます")
    w = [n["end"] - n["start"] for n in ns]; mean = lambda k, d: round(sum(n.get(k, d) * x for n, x in zip(ns, w)) / sum(w), 4)
    out = {"start": s, "end": e, "source": center(a, s, e) if a and center(a, s, e) is not None else mean("source", 0), **{k: mean(k, d) for k, d in SAME.items()}}
    if any("to_start" in n or "to_end" in n for n in ns): out["to_start"], out["to_end"] = ns[0].get("to_start", s), ns[-1].get("to_end", e)
    if any(n.get("curve") for n in ns):
        q = {}
        for n in ns: q |= dict(n.get("curve") or [(n["start"], n["source"] + n.get("shift", 0)), (n["end"], n["source"] + n.get("shift", 0))])
        q = sorted(q.items()); out["curve"] = [list(q[round(k)]) for k in np.linspace(0, len(q) - 1, min(len(q), MAX_CURVE))]
    cur = {i: n for i, n in edits(c).items() if i not in ids}; cur[ids[0]] = out; store(c, cur); return {"note_id": ids[0]}


class AutoTuneClip(P):
    clip_id: str
    note_ids: list[str] | None = Field(None, max_length=MAX_NOTES, description="省略時は、クリップで使っている範囲の全ての音符")
    key: Literal[tuple(["project", *SPEC["keys"]])] = "project"
    scale: Literal[tuple(["project", *SPEC["scales"]])] = "project"
    amount: float = Field(1, ge=0, le=1, description="1でぴったり、0.6くらいで自然")
    vibrato: float | None = Field(None, ge=0, le=2, description="ビブラートの倍率。省略時は変えない")
    drift: float | None = Field(None, ge=0, le=1, description="ゆっくりしたずれを直す量。省略時は変えない")
    snap: bool = Field(True, description="trueならスケールの音へ、falseなら一番近い半音へ寄せる")


@command(AutoTuneClip)
def auto_tune_clip(doc, p):
    """歌声の音符を音階に寄せる(音程エディタの編集として残り、後から直せる)。先に解析が必要。自信の無い音符は変えず、skippedで返す。"""
    c = audio(doc, p.clip_id); notes, a = every(c)
    if not a: raise AppError(409, "not_analyzed", "この歌声はまだ解析していません。先に解析してください")
    lo, hi = c["offset"], c["offset"] + c["length"]; ids = pick(notes, p.note_ids) if p.note_ids is not None else [i for i, n in notes.items() if n["start"] < hi and n["end"] > lo]
    if not ids: raise AppError(422, "no_notes", a.get("reason") or "補正できる音符が見つかりません")
    key, scale = doc["key"] if p.key == "project" else p.key, doc["scale"] if p.scale == "project" else p.scale
    root = SPEC["keys"].index(key); steps = set(SPEC["scales"][scale]) if p.snap else set(range(12)); ladder = [m for m in range(128) if (m - root) % 12 in steps]
    cur, tuned, skipped = edits(c), 0, []
    for i in ids:
        n = dict(notes[i])
        if (s := sure(a, n)) < SURE: skipped.append({"id": i, "confidence": round(s, 3)}); continue
        heard = n["source"] + c["pitch"]; goal = min(ladder, key=lambda m: abs(m - heard))   # クリップの移調の後の高さで、音階に合わせる
        n["shift"] = round((goal - heard) * p.amount, 4); n.pop("curve", None)
        if p.vibrato is not None: n["vibrato"] = p.vibrato
        if p.drift is not None: n["drift"] = p.drift
        cur[i] = n; tuned += 1
    store(c, cur); return {"tuned": tuned, "skipped": skipped, "key": key, "scale": scale}


# ---- Command: ハモリ・ダブリング ----
HARM = FX["harmony"]["params"]
lim = lambda k: {"ge": HARM[k]["min"], "le": HARM[k]["max"]}


class Voice(P):
    interval: Literal[tuple(HARM["v1_interval"]["options"])] = Field(description="third_up などは曲のキーとスケールに沿う。custom は pitch の半音、midi は midi_track_id の音")
    pitch: float | None = Field(None, **lim("v1_pitch"), description="移調(半音)")
    formant: float | None = Field(None, **lim("v1_formant"))
    level_db: float = Field(HARM["v1_level"]["default"], **lim("v1_level"), description="元の声に対する音量。トラックの音量になる")
    pan: float = Field(0, ge=-1, le=1, description="トラックのパンになる")
    delay_ms: float | None = Field(None, **lim("v1_delay"))
    detune: float | None = Field(None, **lim("v1_detune"), description="セント")
    humanize: float | None = Field(None, **lim("v1_humanize"))
    midi_track_id: str | None = Field(None, description="interval=midi の時に、音程を取るトラック")
    name: str | None = Field(None, max_length=100)


class CreateHarmony(P):
    track_id: str
    voices: list[Voice] = Field(min_length=1, max_length=8)
    clip_ids: list[str] | None = Field(None, min_length=1, max_length=5000, description="省略時は、トラックの鳴っているオーディオクリップ全部")
    group: bool = Field(False, description="作ったトラックを1つのグループにまとめる")
    copy_effects: bool = Field(False, description="元のトラックのエフェクトも写し、同じ加工をかける")


JA = {"unison": "ユニゾン", "octave_up": "オクターブ上", "octave_down": "オクターブ下", "third_up": "3度上", "third_down": "3度下", "fifth_up": "5度上", "fifth_down": "5度下", "custom": "移調", "midi": "MIDI"}


@command(CreateHarmony)
def create_harmony(doc, p):
    """歌声からハモリを作る。声ごとに独立したオーディオトラックができ、音量・パン・ミュートを別々に調整できる。"""
    src = track(doc, p.track_id)
    if src["type"] != "audio": raise bad("ハモリを作れるのは、オーディオトラックだけです")
    if p.clip_ids is None: cs = [c for c in doc["clips"].values() if c["track_id"] == p.track_id and c["type"] == "audio" and not c["muted"]]
    else:
        cs = [audio(doc, i) for i in dict.fromkeys(p.clip_ids)]
        if any(c["track_id"] != p.track_id for c in cs): raise bad("clip_idsには、同じトラックのクリップを指定してください")
    if not cs: raise bad("ハモリにするオーディオクリップがありません")
    room_for([*cs, *([src] if p.copy_effects else [])], len(p.voices)); made, clips, fx = [], [], []
    for n, v in enumerate(p.voices):
        if (v.interval == "midi") != (v.midi_track_id is not None): raise bad("midi_track_id は interval=midi の時だけ、必ず指定してください")
        if v.interval == "custom" and v.pitch is None: raise bad("interval=custom には pitch が必要です")
        i = create_track(doc, CreateTrack(type="audio", name=v.name or f"{src['name'][:80]} {JA[v.interval]}", color=src["color"], output=src["output"] or None, volume_db=min(12, max(-96, src["volume_db"] + v.level_db)), pan=v.pan))["track_id"]; t = doc["tracks"][i]
        if (src.get("vocal") or {}).get("enabled"): t["vocal"] = {"enabled": True, "preset": None}
        if p.copy_effects: t["effects"] = {new_id("fx"): clone(e) for _, e in ordered(src["effects"]) if e["type"] != "harmony"}
        params = {"dry": HARM["dry"]["min"], "midi": v.midi_track_id or "", "v1_on": True, "v1_interval": v.interval, "v1_level": 0, "v1_pan": 0, "v2_on": False, "v3_on": False, "v4_on": False,
                  **{f"v1_{k}": x for k, x in (("pitch", v.pitch), ("formant", v.formant), ("delay", v.delay_ms), ("detune", v.detune), ("humanize", v.humanize)) if x is not None}}
        fx.append(add_effect(doc, AddEffect(track_id=i, type="harmony", params=params, index=slot(t, "harmony")))["effect_id"])
        made.append(i); clips.append([_copy_clip(doc, c, track_id=i) for c in cs])
    rest = [i for i, t in ordered(doc["tracks"]) if t["type"] != "master" and i not in made]; at = rest.index(p.track_id) + 1   # 元のトラックのすぐ下に並べる
    for n, i in enumerate([*rest[:at], *made, *rest[at:]]): doc["tracks"][i]["order"] = n
    out = {"track_ids": made, "clip_ids": clips, "effect_ids": fx}; assert_acyclic(doc)
    if p.group: out["group_id"] = group_tracks(doc, GroupTracks(track_ids=made, name=f"{src['name'][:80]} ハモリ"))["track_id"]
    return out


class CreateDouble(P):
    track_id: str
    spread: float = Field(1, ge=0, le=1, description="左右の広がり。1で左右いっぱい")
    detune: float = Field(8, ge=0, le=100, description="左右の音程のずれ(セント)")
    delay_ms: float = Field(14, ge=0, le=60, description="左の遅れ。右は約1.6倍にして、左右で変える")
    level_db: float = Field(-3, **lim("v1_level"))
    clip_ids: list[str] | None = Field(None, min_length=1, max_length=5000)
    group: bool = False
    copy_effects: bool = False


@command(CreateDouble)
def create_double(doc, p):
    """左右に1本ずつ、少しずらした声を重ねる(ダブリング)。それぞれ独立したオーディオトラックになる。"""
    name = track(doc, p.track_id)["name"][:80]; v = lambda s, d, w: Voice(interval="unison", pan=s * p.spread, detune=s * p.detune, delay_ms=round(d, 3), level_db=p.level_db, name=f"{name} ダブル{w}")
    return create_harmony(doc, CreateHarmony(track_id=p.track_id, voices=[v(-1, p.delay_ms, "左"), v(1, p.delay_ms * 1.6, "右")], clip_ids=p.clip_ids, group=p.group, copy_effects=p.copy_effects))


# ---- Command: テイクの選択 ----
class CompTakes(P):
    track_id: str
    start: Tick = Field(ge=0)
    end: Tick = Field(gt=0)
    clip_id: str = Field(description="この範囲で鳴らすテイク")


def follows(a: dict, b: dict) -> bool:
    """bが、素材の上でaのすぐ続きか。"""
    if any(a[k] != b[k] for k in ("media_id", "stretch", "pitch", "reverse")): return False
    return b["offset"] + b["length"] == a["offset"] if a["reverse"] else a["offset"] + a["length"] == b["offset"]


@command(CompTakes)
def comp_takes(doc, p):
    """重なったテイクから、範囲ごとに良い所を選ぶ。範囲の境目で切り、選んだテイクだけを鳴らしてほかはミュートする。消さないので、後から選び直せる。範囲は、選んだテイクのある所までに縮む。"""
    track(doc, p.track_id); c = audio(doc, p.clip_id); tm = TempoMap(doc["tempo_map"]); a, b = max(tick(p.start), c["start"]), min(tick(p.end), clip_end(c, tm))
    if c["track_id"] != p.track_id: raise bad("clip_idが別のトラックのものです")
    if b - a < 1: raise bad("範囲と、選んだテイクが重なっていません")
    inside = lambda k: min(clip_end(doc["clips"][k], tm), b) - max(doc["clips"][k]["start"], a) > 1; keep, muted = None, []
    for i in [i for i, x in doc["clips"].items() if x["track_id"] == p.track_id and x["type"] == "audio"]:
        if not inside(i): continue
        try: parts = split_clip(doc, SplitClip(clip_id=i, ticks=[a, b]))["clip_ids"]
        except AppError as e:
            if e.code != "invalid": raise
            parts = [i]   # 境目が、クリップの端とちょうど同じ
        for k in filter(inside, parts):
            doc["clips"][k]["muted"] = i != p.clip_id
            if i == p.clip_id: keep = k
            else: muted.append(k)
    # 継ぎ目のノイズを防ぐ。鳴る側だけが変わる所に短いフェードを付け、続けて鳴る所では外す
    here = [x for x in doc["clips"].values() if x["track_id"] == p.track_id and x["type"] == "audio"]
    for at in (a, b):
        ends, heads = [x for x in here if abs(clip_end(x, tm) - at) < 2], [y for y in here if abs(y["start"] - at) < 2]
        for xs, other, k in ((ends, heads, "fade_out"), (heads, ends, "fade_in")):
            for x in xs:
                near = [y for y in other if y is not x and (follows(x, y) if k == "fade_out" else follows(y, x))]
                if near: x[k] = 0 if x["muted"] or any(not y["muted"] for y in near) else min(FADE, x["length"] // 2)
    return {"clip_id": keep, "muted": muted, "start": a, "end": round(b, 3)}


# ---- 画面とAIに見せる設定 ----
def settings(doc: dict, tid: str) -> dict:
    t = track(doc, tid); v = t.get("vocal") or {}; val = lambda type_, e, k: e["params"].get(k, FX[type_]["params"][k]["default"]); live = lambda type_: (lambda e: e if e and not e["bypass"] else None)(find(t, type_)[1])
    tune, dist, voice = find(t, "vocal_tune")[1], find(t, "vocal_dist")[1], live("voice"); on = bool(live("vocal_dist")); fx = ordered(t["effects"])
    return {"enabled": bool(v.get("enabled")), "preset": v.get("preset"), "knobs": {k: knob(t, k) for k in KNOBS},
            "chain": [{"effect_id": i, "type": e["type"], "mix": e["mix"], "bypass": e["bypass"], "params": e["params"]} for i, e in fx],
            "pitch_correction": {"enabled": bool(live("vocal_tune")), **{n: val("vocal_tune", tune, k) if tune else None for n, k in PITCH.items()}},
            "formant_shift": val("voice", voice, "formant") if voice else 0,
            "distortion": {"enabled": on and val("vocal_dist", dist, "drive") > 0, "type": val("vocal_dist", dist, "type") if dist else None, "drive_db": val("vocal_dist", dist, "drive") if dist else None, "mix": dist["mix"] if dist else None},
            "bitcrusher": {"enabled": on and val("vocal_dist", dist, "bits") < 24, "bit_depth": val("vocal_dist", dist, "bits") if dist else None},
            "output_limiter": bool(live("limiter")), "latency_ms": None if any(not e["bypass"] for _, e in fx) else 0,
            "latency_reason": "遅れは設定で変わり、音を作るエンジンだけが知っています。画面の表示で確かめてください" if any(not e["bypass"] for _, e in fx) else None}


PITCH = {"mode": "mode", "key": "key", "scale": "scale", "retune_speed_ms": "speed", "correction_amount": "amount", "humanize": "humanize"}


def patch_commands(doc: dict, tid: str, b: dict) -> list[tuple[str, dict]]:
    """PATCH /tracks/{id}/vocal の本文を、Commandの並びにする。"""
    t = track(doc, tid); out = []; fx = lambda type_, **k: out.append(("set_vocal_effect", {"track_id": tid, "type": type_, **k}))
    if b.get("enabled") is not None: out.append(("set_vocal_mode", {"track_id": tid, "enabled": b["enabled"]}))
    if b.get("preset"): out.append(("apply_vocal_preset", {"track_id": tid, "preset": b["preset"]}))
    out += [("set_vocal_knob", {"track_id": tid, "knob": k, "value": v}) for k, v in (b.get("knobs") or {}).items()]
    if (q := b.get("pitch_correction")) is not None:
        on = q.get("enabled"); params = {k: q[n] for n, k in PITCH.items() if q.get(n) is not None}
        if params or on is not None: fx("vocal_tune", params=params, add=on is not False, **({} if on is None else {"bypass": not on}))
    if (v := b.get("formant_shift")) is not None: fx("voice", params={"formant": v}, add=v != 0, **({"bypass": False} if v else {}))
    d, r = b.get("distortion") or {}, b.get("bitcrusher") or {}
    if d or r:   # 歪みとビットの粗さは、1つのエフェクト(vocal_dist)が受け持つ
        e = next((e for e in preset(b["preset"])["chain"] if e["type"] == "vocal_dist"), None) if b.get("preset") else find(t, "vocal_dist")[1]
        if (v := (b.get("knobs") or {}).get("distortion")) is not None: e = {"params": {**(e or {"params": {}})["params"], "drive": knob_values("distortion", v)["drive"]}}
        old = e["params"] if e else {}; live = e and not e.get("bypass")
        grit = d.get("enabled", d.get("drive_db", old.get("drive", 6) if live else 0) > 0); crush = r.get("enabled", r.get("bit_depth", old.get("bits", 24) if live else 24) < 24); params = {}
        if "type" in d: params["type"] = d["type"]
        elif crush and not e: params["type"] = "digital"
        if "drive_db" in d: params["drive"] = d["drive_db"]
        elif grit and old.get("drive", 6) <= 0: params["drive"] = 6
        if crush and not grit: params["drive"] = 0
        if "bit_depth" in r: params["bits"] = r["bit_depth"]
        elif crush and old.get("bits", 24) >= 24: params["bits"] = 8
        if grit and not crush: params["bits"] = 24
        fx("vocal_dist", params=params, bypass=not (grit or crush), add=grit or crush, **({"mix": d["mix"]} if "mix" in d else {}))
    if (v := b.get("output_limiter")) is not None: fx("limiter", bypass=not v, add=v)
    if not out: raise bad("変える項目がありません")
    return out


# ---- 新しい素材にする ----
Source = Literal["dry", "tuned", "processed"]
LABEL = {"dry": "加工前", "tuned": "音程補正", "processed": "加工済み"}


def solo_doc(doc: dict, cid: str, source: str) -> dict:
    """1つのクリップだけが鳴る曲。トラックの音量・パン・センドと、グループ・マスターは通さない。"""
    doc = clone(doc); c = audio(doc, cid); tid = c["track_id"]; t = doc["tracks"][tid]; c["muted"] = False
    keep = {"dry": lambda e: False, "tuned": lambda e: e["type"] == "vocal_tune", "processed": lambda e: True}[source]
    for x in (c, t): x["effects"] = {i: e for i, e in (x.get("effects") or {}).items() if keep(e)}
    if source == "dry": c.pop("vocal", None)
    if not c["effects"]: del c["effects"]
    t |= {"volume_db": 0.0, "pan": 0.0, "mute": False, "sends": {}, "output": "", "automation": {k: v for k, v in t["automation"].items() if k.split(":")[0] == "fx" and k.split(":")[1] in t["effects"]}}
    refs = any(e["params"].get(k) for x in (c, t) for e in (x.get("effects") or {}).values() for k, d in FX[e["type"]]["params"].items() if d["type"] == "track")   # サイドチェーンや、音程を取るトラック
    if not refs: doc["tracks"] = {i: x for i, x in doc["tracks"].items() if i == tid or x["type"] == "master"}; doc["samplers"] = {}
    doc["clips"] = {i: x for i, x in doc["clips"].items() if i == cid or (refs and x["track_id"] != tid)}
    for x in doc["tracks"].values():
        if x["type"] == "master": x |= {"effects": {}, "volume_db": 0.0, "pan": 0.0, "mute": False, "automation": {}, "sends": {}}
    return doc


def render_job(pid: str, cid: str, source: str, start_tick: float | None, end_tick: float | None, new_track: bool, actor: str):
    """クリップの音を新しい素材にする処理。途中からの範囲でも、クリップの頭から計算して切り出すので、曲で聴く音と同じになる。"""
    from . import render
    _, doc = P_.load(pid); c = audio(doc, cid); tm = TempoMap(doc["tempo_map"]); fr = lambda t: round(tm.to_sec(t) * SR); s0 = fr(c["start"]); e0 = s0 + round(c["length"] * c["stretch"])
    if start_tick is not None: start_tick = tick(start_tick)
    s, e = s0 if start_tick is None else max(s0, fr(start_tick)), e0 if end_tick is None else min(e0, fr(end_tick)); at = c["start"] if s == s0 else start_tick
    if e - s < 16: raise bad("範囲が空か、クリップの外です")
    quota.short(e - s0, RENDER_SEC, "歌声の書き出し")
    one = solo_doc(doc, cid, source); tail = render.tail_seconds(one) if source == "processed" and (one["tracks"][c["track_id"]]["effects"] or one["clips"][cid].get("effects")) else 0.0
    quota.spend(round((e - s0 + tail * SR) * 8), False); name = f"{c['name']} ({LABEL[source]})"

    def run(progress, cancelled):
        tmp = DATA / "tmp" / f"{new_id('vox')}.wav"
        try:
            r = render.render_docs(one, [{"path": str(tmp), "tracks": [c["track_id"]]}], s0, e, tail, lambda q: progress(q * .95), cancelled)
            if r["missing_assets"]: raise AppError(422, "missing_assets", "素材が足りないため、書き出せません", r["missing_assets"])
            x, _ = sf.read(tmp, start=s - s0, dtype="float32", always_2d=True)
        finally: tmp.unlink(missing_ok=True)
        n = e - s; loud = np.flatnonzero(np.abs(x[n:]).max(1) > 1e-5); x = x[:n + (int(loud[-1]) + 1 if len(loud) else 0)]   # 余韻は、聞こえる所まで
        if x.shape[1] == 2 and np.array_equal(x[:, 0], x[:, 1]): x = x[:, :1]
        m = media.from_array(x, name, "sample", {"source": {"media_id": c["media_id"], "clip_id": cid, "render": source}}); out = {"media_id": m.id, "name": m.name, "source": source, "frames": m.frames, "duration_sec": round(m.frames / SR, 6), "start_tick": at}
        if not new_track: return out
        try:
            q = P_.execute(pid, [{"type": "create_track", "parameters": {"type": "audio", "name": name[:100]}}, {"type": "create_audio_clip", "parameters": {"track_id": "$0.track_id", "media_id": m.id, "start": at, "offset": 0, "name": name[:200]}}], actor, label=f"歌声を書き出し: {LABEL[source]}")
        except BaseException: media.delete(m.id); raise
        return {**out, "track_id": q["results"][0]["track_id"], "clip_id": q["results"][1]["clip_id"], "revision": q["revision"], "transaction_id": q["transaction_id"]}
    return run


# ---- クリップ1つの音(結合・ノーマライズ・測定用) ----
def edited(c: dict) -> bool: return bool((v := c.get("vocal")) and v.get("notes") and not v.get("bypass"))


def clip_sound(c: dict) -> np.ndarray:
    """音程の編集が入ったクリップの音。編集の計算はエンジンにしか無いので、このクリップだけの曲を描く。クリップのエフェクトは含めない。"""
    from . import render
    n = round(c["length"] * c["stretch"]); quota.short(n, LONG_SEC, "この処理"); quota.spend(n * 8, False); tmp = DATA / "tmp" / f"{new_id('vox')}.wav"
    doc = P_.blank("clip", 120); one = {**c, "track_id": "T", "start": 0, "muted": False}; one.pop("effects", None)
    doc["tracks"] = {i: {**t, "effects": {}} for i, t in doc["tracks"].items()} | {"T": P_.new_track("audio", "T", 0, "#000000")}; doc["clips"] = {"C": one}
    try:
        if miss := render.render_docs(doc, [{"path": str(tmp)}], 0, n)["missing_assets"]: raise AppError(422, "missing_assets", "素材が足りないため、音を作れません", miss)
        x, _ = sf.read(tmp, dtype="float32", always_2d=True)
    finally: tmp.unlink(missing_ok=True)
    return x[:, :1] if media.get(c["media_id"]).channels == 1 else x
