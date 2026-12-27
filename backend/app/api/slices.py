"""Auto SliceのREST API。パラメータの型は shared/spec.json の slicer 定義から作る。"""
from typing import Any, Literal, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field, create_model

from ..config import SPEC, SR
from ..services import media, slices as S

router = APIRouter(tags=["Auto Slice"])


def _params():
    f: dict[str, Any] = {}
    for k, d in SPEC["slicer"]["params"].items():
        t = {"float": float, "bool": bool}.get(d["type"]) or Literal[tuple(d["options"])]
        lim = {"ge": d["min"], "le": d["max"]} if d["type"] == "float" else {}
        f[k] = (Optional[t], Field(None, description=f"{d['label_ja']} {d.get('unit', '')} (既定 {d['default']})".strip(), **lim))
    return create_model("SliceParams", __config__=ConfigDict(extra="forbid", allow_inf_nan=False), detect_pitch=(Optional[bool], Field(None, description="pitch_detectionの別名")), **f)


SliceParams = _params()


class Mapping(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["chromatic", "pitch", "instrument", "drum"] | None = None
    start_note: int | None = Field(None, ge=0, le=127, description="chromatic/drumの開始鍵盤。既定36")
    duplicates: Literal["round_robin", "velocity", "random", "manual"] | None = Field(None, description="pitch方式で同じ音程が複数あるとき")
    selection: dict[str, str] | None = Field(None, description="manual用: {MIDIノート番号: slice_id}。無い音は最長のものを使う")
    root_slice_id: str | None = Field(None, description="instrument方式で使うスライス")


class AutoSlice(SliceParams):
    preset: str | None = None
    start_frame: int | None = Field(None, ge=0)
    end_frame: int | None = Field(None, gt=0)
    auto_threshold: bool = Field(False, description="ノイズフロアからスレッショルドを推定して使う")
    mapping: Mapping | None = Field(None, description="auto-map時の既定として保存する")


class Range(SliceParams):
    start_frame: int | None = Field(None, ge=0)
    end_frame: int | None = Field(None, gt=0)
    preset: str | None = None


class Reanalyze(BaseModel):
    model_config = ConfigDict(extra="forbid")
    params: SliceParams = Field(default_factory=SliceParams)
    preset: str | None = None
    auto_threshold: bool = False


class SliceUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start_frame: int | None = Field(None, ge=0)
    end_frame: int | None = Field(None, gt=0)
    name: str | None = Field(None, max_length=120)
    gain_db: float | None = None
    fade_in_ms: float | None = None
    fade_out_ms: float | None = None
    reverse: bool | None = None
    enabled: bool | None = None
    locked: bool | None = None
    root_note: int | None = Field(None, description="nullを送ると自動検出に戻す")
    pitch_correction: bool | None = None


class SliceUpdateId(SliceUpdate):
    id: str


class Op(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["update", "split", "merge", "add", "remove", "batch", "reset"]
    slices: list[SliceUpdateId] | None = None
    id: str | None = None
    ids: list[str] | None = None
    frame: int | None = None
    start_frame: int | None = None
    end_frame: int | None = None
    action: Literal["normalize", "trim_silence", "fade_in", "fade_out", "reverse", "pitch_correction", "detect_root", "rename"] | None = None
    value: float | bool | str | None = None


class AutoMap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    project_id: str
    mapping: Mapping | None = None
    slice_ids: list[str] | None = Field(None, description="省略時は有効な全スライス")
    sampler_name: str | None = Field(None, max_length=100)
    create_track: bool = True
    create_midi: bool = Field(False, description="元のタイミングを再現するMIDIクリップも作る")
    track_id: str | None = Field(None, description="既存のサンプラートラックに割り当てる")
    start: float | None = Field(None, ge=0, description="配置位置(tick)")


class Apply(AutoMap):
    target: Literal["sampler", "clips", "split_clip"] = "sampler"
    clip_id: str | None = None


class Export(BaseModel):
    slice_ids: list[str] | None = None
    format: Literal["wav16", "wav24", "wav32f"] = "wav24"


class SplitAt(BaseModel):
    frame: int


class MergeWith(BaseModel):
    with_: str | None = Field(None, alias="with")
    direction: Literal["next", "prev"] = "next"


actor = lambda r: r.headers.get("X-Actor", "api")
split = lambda b, *extra: (b.model_dump(exclude_none=True, exclude={"preset", "start_frame", "end_frame", "auto_threshold", "mapping"}), b.preset)


@router.post("/media/{mid}/auto-slice")
def auto_slice(mid: str, b: AutoSlice):
    """素材を自動分割し、編集できるスライスセッションを作る。"""
    p, pre = split(b); return S.create(mid, p, pre, b.start_frame, b.end_frame, b.mapping.model_dump(exclude_none=True) if b.mapping else None, b.auto_threshold)


@router.post("/media/{mid}/detect-silence")
def detect_silence(mid: str, b: Range):
    """音のある区間と無音区間を返す(保存しない)。"""
    p, pre = split(b); p = S.resolve({**p, "mode": "silence", "remove_silence": True}, pre); n = media.get(mid).frames; a, e = b.start_frame or 0, min(n, b.end_frame or n)
    r = S.find(mid, p, a, e); edge = [a, *(v for q in r for v in q), e]
    f = lambda s, t: {"start_frame": s, "end_frame": t, "start_sec": round(s / SR, 5), "end_sec": round(t / SR, 5)}
    return {"params": p, "count": len(r), "regions": [f(*q) for q in r], "silences": [f(s, t) for s, t in zip(edge[::2], edge[1::2]) if t > s]}


@router.post("/media/{mid}/detect-transients")
def detect_transients(mid: str, b: Range):
    """音の立ち上がりの位置を返す(保存しない)。"""
    p, pre = split(b); p = S.resolve({**p, "mode": "transient"}, pre); n = media.get(mid).frames; g = S.strength_of(mid)
    o = S.D.onsets(S.pcm(mid), g, p["sensitivity"], round(p["min_onset_interval_ms"] * SR / 1000), b.start_frame or 0, min(n, b.end_frame or n), p["backtrack"])
    return {"params": p, "count": len(o), "onsets": [{"frame": f, "time_sec": round(f / SR, 5), "strength": round(float(g[max(0, f // 240 - 1):f // 240 + 6].max()), 3)} for f in o]}


@router.post("/media/{mid}/detect-threshold")
def detect_threshold(mid: str, b: Range | None = None):
    """RMS分布からノイズフロアとスレッショルドの推奨値を求める。"""
    b = b or Range(); p, pre = split(b); return S.threshold(mid, S.resolve(p, pre), b.start_frame or 0, b.end_frame)


@router.get("/slice-sessions/{sid}")
def get_session(sid: str, envelope: bool = False):
    return S.out(S.load(sid), envelope)


@router.patch("/slice-sessions/{sid}")
def patch_session(sid: str, b: Op):
    """1操作=1 Undo。"""
    return S.patch(sid, b.model_dump(exclude_unset=True))


@router.post("/slice-sessions/{sid}/reanalyze")
def reanalyze(sid: str, b: Reanalyze):
    """パラメータを部分更新して再検出する。ロックしたスライスは残る。"""
    return S.reanalyze(sid, b.params.model_dump(exclude_none=True), b.preset, b.auto_threshold)


@router.post("/slice-sessions/{sid}/undo")
def undo(sid: str):
    return S.undo(sid)


@router.post("/slice-sessions/{sid}/redo")
def redo(sid: str):
    return S.undo(sid, True)


@router.post("/slice-sessions/{sid}/auto-map")
def auto_map(sid: str, b: AutoMap, request: Request):
    """スライスをサンプラーの鍵盤に割り当てる。"""
    return S.auto_map(sid, b.model_dump(exclude_none=True), actor(request))


@router.post("/slice-sessions/{sid}/apply")
def apply(sid: str, b: Apply, request: Request):
    """プロジェクトに反映する(サンプラー / クリップ配置 / 既存クリップの分割)。"""
    return S.apply(sid, b.model_dump(exclude_none=True), actor(request))


@router.post("/slice-sessions/{sid}/export")
def export(sid: str, b: Export | None = None):
    """スライスを個別のWAVにしてZIPにまとめる。"""
    b = b or Export(); return S.export(sid, b.slice_ids, b.format)


@router.get("/slices/{slice_id}")
def get_slice(slice_id: str):
    return S.slice_dict(slice_id)


@router.patch("/slices/{slice_id}")
def patch_slice(slice_id: str, b: SliceUpdate):
    S.patch(S.session_of(slice_id), {"op": "update", "slices": [{**b.model_dump(exclude_unset=True), "id": slice_id}]}); return S.slice_dict(slice_id)


@router.delete("/slices/{slice_id}")
def delete_slice(slice_id: str):
    return S.patch(S.session_of(slice_id), {"op": "remove", "ids": [slice_id]})


@router.post("/slices/{slice_id}/split")
def split_slice(slice_id: str, b: SplitAt):
    """frame(素材の先頭からの位置)で2つに分ける。"""
    return S.patch(S.session_of(slice_id), {"op": "split", "id": slice_id, "frame": b.frame})


@router.post("/slices/{slice_id}/merge")
def merge_slice(slice_id: str, b: MergeWith | None = None):
    b = b or MergeWith(); return S.merge_neighbor(slice_id, b.with_, b.direction)


@router.post("/slices/{slice_id}/analyze")
def analyze_slice(slice_id: str):
    """pYINで音程を測り直し、解析値を更新する。"""
    S.patch(S.session_of(slice_id), {"op": "batch", "ids": [slice_id], "action": "detect_root"}); return S.slice_dict(slice_id)


@router.post("/slices/{slice_id}/preview")
def preview_slice(slice_id: str):
    """フェードやゲインを反映した試聴用WAVを作る。"""
    return S.preview(slice_id)
