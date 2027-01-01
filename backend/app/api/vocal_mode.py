"""ボーカルモードのREST。編集はCommandに直すだけで、ここで文書を書き換えない。"""
from typing import Any, Literal

from fastapi import APIRouter, Body, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from ..errors import bad
from ..services import jobs
from ..services import projects as P
from ..services import vocal_mode as V
from .common import actor, edit, small

router = APIRouter(tags=["vocal mode"])
B = Body(default_factory=dict)
J = dict[str, Any]
own = P.find_owner


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class PitchCorrection(In):
    enabled: bool | None = None
    mode: str | None = None
    key: str | None = Field(None, description="project か C〜B")
    scale: str | None = None
    retune_speed_ms: float | None = None
    correction_amount: float | None = None
    humanize: float | None = None


class Distortion(In):
    enabled: bool | None = None
    type: str | None = None
    drive_db: float | None = None
    mix: float | None = None


class Bitcrusher(In):
    enabled: bool | None = None
    bit_depth: float | None = None


class VocalPatch(In):
    enabled: bool | None = Field(None, description="ボーカルモードの切り替え")
    preset: str | None = Field(None, max_length=100, description="内蔵か自作のプリセットのID")
    knobs: dict[str, float] | None = Field(None, description="かんたん画面のつまみ {tune,robot,cute,deep,distortion,width,reverb,delay: 0〜1}")
    pitch_correction: PitchCorrection | None = None
    formant_shift: float | None = Field(None, description="声質の移動(半音)。音程は変わらない")
    distortion: Distortion | None = None
    bitcrusher: Bitcrusher | None = None
    output_limiter: bool | None = None


class AnalyzeIn(In): wait: bool = Field(False, description="trueなら最大60秒、完了を待って返す")


class RenderIn(In):
    source: V.Source = Field("processed", description="dry=加工前、tuned=音程の編集とvocal_tuneだけ、processed=クリップとトラックの加工全部")
    start_tick: float | None = Field(None, ge=0, description="省略時はクリップの頭")
    end_tick: float | None = Field(None, gt=0, description="省略時はクリップの終わり")
    new_track: bool = Field(False, description="trueなら、新しいトラックの同じ位置に置く")
    wait: bool = False


class PresetIn(In):
    name: str = Field(min_length=1, max_length=100)
    description: str = Field("", max_length=300)
    chain: list[J] | None = Field(None, description="[{type,mix,params}]")
    track_id: str | None = Field(None, description="このトラックの、いまの並びを保存する")
    clip_id: str | None = None
    copy_from: str | None = Field(None, max_length=100, description="内蔵か自作のプリセットを写す")


class PresetPatch(In):
    name: str | None = Field(None, min_length=1, max_length=100)
    description: str | None = Field(None, max_length=300)
    chain: list[J] | None = None


class PresetFile(In):
    format: Literal["djtk-vocal-preset"]
    version: Literal[1]
    name: str = Field(min_length=1, max_length=100)
    description: str = Field("", max_length=300)
    chain: list[J]


def at(kind, i): pid = own(kind, i); rev, d = P.load(pid); return pid, rev, d


def view(tid: str) -> dict: pid, rev, d = at("tracks", tid); return {"track_id": tid, "project_id": pid, "revision": rev, **V.settings(d, tid)}


@router.get("/tracks/{tid}/vocal")
def get_vocal(tid: str):
    """ボーカルの設定。つまみの値と、エフェクトの並びから読み取った主な値。"""
    return view(tid)


@router.patch("/tracks/{tid}/vocal")
def patch_vocal(tid: str, b: VocalPatch, r: Request):
    """書いた項目だけを変える。1回のUndoで戻る。プリセット→つまみ→個別の値の順に適用する。"""
    pid, _, d = at("tracks", tid); out = edit(r, pid, *V.patch_commands(d, tid, b.model_dump(exclude_none=True))); return {**out, "vocal": view(tid)}


@router.post("/tracks/{tid}/vocal/apply-preset")
def apply_preset(tid: str, r: Request, b: J = B): return edit(r, own("tracks", tid), ("apply_vocal_preset", {**b, "track_id": tid}))


@router.post("/clips/{cid}/vocal/analyze", status_code=202)
async def analyze(cid: str, b: AnalyzeIn | None = None):
    """歌声の音程を調べる。素材ごとに1回だけ計算し、済んでいればすぐ status:"done"(id は null)を返す。"""
    j = await run_in_threadpool(lambda: V.analyze_job(own("clips", cid), cid)); return await jobs.wait(j["id"], 60) if b and b.wait and j["id"] else j


@router.get("/clips/{cid}/vocal/pitch")
def get_pitch(cid: str):
    """保存済みの解析と、音程エディタの編集。解析が無ければ analysis は null で、reason に理由。"""
    return V.pitch(own("clips", cid), cid)


@router.patch("/clips/{cid}/vocal/pitch")
def patch_pitch(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("edit_vocal_pitch", {**b, "clip_id": cid}))
@router.post("/clips/{cid}/vocal/auto-tune")
def auto_tune(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("auto_tune_clip", {**b, "clip_id": cid}))


def layered(cid: str, r: Request, type_: str, b: J):
    pid, _, d = at("clips", cid); return edit(r, pid, (type_, {**b, "track_id": d["clips"][cid]["track_id"], "clip_ids": [cid]}))


@router.post("/clips/{cid}/vocal/harmony", status_code=201)
def harmony(cid: str, r: Request, b: J = B): return layered(cid, r, "create_harmony", b)
@router.post("/clips/{cid}/vocal/double", status_code=201)
def double(cid: str, r: Request, b: J = B): return layered(cid, r, "create_double", b)


@router.post("/clips/{cid}/vocal/render", status_code=202)
async def render(cid: str, b: RenderIn, r: Request):
    """歌声を新しい素材にする。1つのクリップだけで、トラックの音量・パン・センドとマスターは通さない。"""
    def go(): pid = own("clips", cid); return jobs.submit("vocal-render", V.render_job(pid, cid, b.source, b.start_tick, b.end_tick, b.new_track, actor(r)), pid, {**b.model_dump(), "clip_id": cid})
    j = await run_in_threadpool(go); return await jobs.wait(j["id"], 60) if b.wait else j


# プリセット。/vocal の下は security.guard が見ないので、持ち主は V.own_preset が確かめる
@router.get("/vocal/presets")
def presets(): return {"presets": V.presets()}


@router.post("/vocal/presets", status_code=201)
def add_preset(b: PresetIn):
    """自作のプリセットを保存する。chain / track_id / clip_id / copy_from のどれか1つから作る。"""
    if sum(x is not None for x in (b.chain, b.track_id, b.clip_id, b.copy_from)) != 1: raise bad("chain / track_id / clip_id / copy_from のどれか1つを指定してください")
    skipped = []
    if b.chain is not None: small("プリセット", b.chain, 256); chain = b.chain
    elif b.copy_from: chain = V.preset(b.copy_from)["chain"]
    else:
        kind, i = ("tracks", b.track_id) if b.track_id else ("clips", b.clip_id); chain, skipped = V.chain_of(at(kind, i)[2][kind][i])
        if not chain: raise bad("保存できるボーカル系のエフェクトがありません")
    return {**V.save_preset(b.name, chain, b.description), "skipped": skipped}


@router.post("/vocal/presets/import", status_code=201)
def import_preset(b: PresetFile):
    """書き出したJSONを取り込む。知らない種類・項目や、範囲外の値は断る。"""
    small("プリセット", b.chain, 256); return V.save_preset(b.name, b.chain, b.description)


@router.get("/vocal/presets/{i}")
def get_preset(i: str): return V.preset(i)


@router.get("/vocal/presets/{i}/export")
def export_preset(i: str):
    from urllib.parse import quote

    from ..services.media import safe_name
    p = V.preset(i); body = {"format": V.FORMAT, "version": 1, "name": p["name"], "description": p["description_ja"], "chain": p["chain"]}
    return Response(P.dumps(body), media_type="application/json", headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(safe_name(p['name']), safe='')}.djtk-vocal.json"})


@router.post("/vocal/presets/{i}/duplicate", status_code=201)
def duplicate_preset(i: str): p = V.preset(i); return V.save_preset(f"{p['name'][:90]} コピー", p["chain"], p["description_ja"])


@router.patch("/vocal/presets/{i}")
def patch_preset(i: str, b: PresetPatch):
    if i in V.BUILTIN: raise bad("内蔵のプリセットは変えられません。複製してから変えてください")
    p = V.preset(i)
    if b.chain is not None: small("プリセット", b.chain, 256)
    return V.save_preset(b.name or p["name"], p["chain"] if b.chain is None else b.chain, p["description_ja"] if b.description is None else b.description, i)


@router.delete("/vocal/presets/{i}", status_code=204)
def delete_preset(i: str): V.delete_preset(i)
