from typing import Any, Literal

from fastapi import APIRouter, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import desc, select

from .. import who
from ..config import DATA
from ..errors import not_found
from ..models import ExportRow, PresetRow, ProjectRow, Session, new_id
from ..services import jobs, quota, render, video
from .common import small

router = APIRouter()


class RenderIn(BaseModel):
    format: Literal["wav16", "wav24", "wav32f", "mp3", "flac"] = "wav24"
    sample_rate: Literal[44100, 48000, 96000] | None = Field(None, description="省略時はプロジェクト設定")
    range: Literal["project", "loop", "custom"] = "project"
    start_tick: float | None = Field(None, ge=0)
    end_tick: float | None = Field(None, gt=0)
    track_ids: list[str] | None = Field(None, max_length=5000, description="指定するとそのトラックだけを書き出す")
    include_tail: bool = Field(True, description="リバーブ/ディレイの余韻を含める")
    tail_sec: float | None = Field(None, ge=0, le=60)
    include_master_fx: bool = False
    copyright_holder: str | None = Field(None, max_length=200, description="著作権者の名前。省略すると利用者の名前、空文字なら未記入。一緒に作る「ファイル名_copyrights.txt」に載せる")
    wait: bool = Field(False, description="trueなら最大60秒、完了を待って返す")


class PreviewIn(RenderIn): format: Literal["wav16", "wav24", "wav32f", "mp3", "flac"] = "mp3"


class VideoIn(BaseModel):
    orientation: Literal["landscape", "portrait"] = Field("landscape", description="landscape=横1920×1080、portrait=縦1080×1920")
    style: Literal["circle", "bars", "clips"] | None = Field(None, description="中央の絵。circle=円のエコライザー、bars=横に並ぶ棒のエコライザー、clips=鳴っているクリップ(波形と音符。複数なら縦に詰めて並べる)。省略すると、縦は円、横は棒")
    range: Literal["project", "loop", "custom"] = "project"
    start_tick: float | None = Field(None, ge=0)
    end_tick: float | None = Field(None, gt=0)
    title: str | None = Field(None, max_length=200, description="省略するとプロジェクト名、空文字なら出さない")
    author: str | None = Field(None, max_length=200, description="省略すると利用者の名前、空文字なら出さない")
    lyrics: bool = Field(True, description="歌詞があれば下に出す")
    lyrics_track_id: str | None = Field(None, max_length=100, description="歌詞を取るトラック。省略すると自動")
    artwork: str | None = Field(None, max_length=6_000_000, description="サムネ用の正方形の画像(JPEG/PNG/WebP)をbase64で。動画の最初の約1秒に、曲名・作者と一緒に出す")
    copyright_holder: str | None = Field(None, max_length=200, description="省略するとauthorと同じ")
    wait: bool = Field(False, description="trueなら最大60秒、完了を待って返す")


class StillIn(VideoIn): cover: bool = Field(False, description="trueなら、アートワークの出ている最初の画面")


def video_opts(b: VideoIn) -> dict:
    a = who.holder() if b.author is None else b.author.strip(); return {**b.model_dump(), "style": b.style or ("circle" if b.orientation == "portrait" else "bars"), "author": a, "copyright_holder": a if b.copyright_holder is None else b.copyright_holder}


def opts(b: RenderIn) -> dict: return {**b.model_dump(), "copyright_holder": who.holder() if b.copyright_holder is None else b.copyright_holder}


def find_export(xid: str) -> ExportRow:
    with Session() as s: e = s.get(ExportRow, xid)
    if not e or not who.can_read(e.owner): raise not_found("書き出し", xid)
    return e


def find_preset(i: str) -> PresetRow:
    with Session() as s: p = s.get(PresetRow, i)
    if not p or p.owner != who.uid(): raise not_found("プリセット", i)
    return p


async def go(kind, make, pid, b, *a):
    if b.track_ids: b.track_ids = list(dict.fromkeys(b.track_ids))   # 同じトラックを何度も書き出させない
    j = await run_in_threadpool(lambda: jobs.submit(kind, make(pid, opts(b), *a), pid, b.model_dump())); return await jobs.wait(j["id"], 60) if b.wait else j


@router.post("/projects/{pid}/render", tags=["render"], status_code=202)
async def render_(pid: str, b: RenderIn): return await go("render", render.project_job, pid, b)
@router.post("/projects/{pid}/render-preview", tags=["render"], status_code=202)
async def preview(pid: str, b: PreviewIn): return await go("render-preview", render.project_job, pid, b, True)
@router.post("/projects/{pid}/export-stems", tags=["render"], status_code=202)
async def stems(pid: str, b: RenderIn): return await go("export-stems", render.stems_job, pid, b)
@router.post("/projects/{pid}/video", tags=["render"], status_code=202)
async def video_(pid: str, b: VideoIn):
    """曲名・エコライザー・歌詞の入ったMP4を作る。"""
    j = await run_in_threadpool(lambda: jobs.submit("video", video.job(pid, video_opts(b)), pid, b.model_dump(exclude={"artwork"}))); return await jobs.wait(j["id"], 60) if b.wait else j
@router.post("/projects/{pid}/video-still", tags=["render"], response_class=Response, responses={200: {"content": {"image/jpeg": {}}}})
def video_still(pid: str, b: StillIn):
    """動画の見本(JPEG)。文字の配置を確かめるためのもので、エコライザーの形は曲の音ではない。"""
    return Response(video.still(pid, video_opts(b)), media_type="image/jpeg")
@router.post("/projects/{pid}/listen", tags=["render"], status_code=202)
def listen(pid: str):
    """スマホの再生画面で聴くMP3を用意する。曲が前回から変わっていなければ、すぐ status:"done" を返す。"""
    return render.listen(pid)
@router.get("/jobs/{jid}", tags=["render"])
async def job(jid: str, wait: float = Query(0, ge=0, le=60)): return await jobs.wait(jid, wait)
@router.delete("/jobs/{jid}", tags=["render"])
def cancel(jid: str): return jobs.cancel(jid)
def _listed(e) -> bool:
    """利用者が書き出したものか。試聴用と、スマホの再生用は一覧に出さない。"""
    i = e.info or {}; return not (i.get("preview") or i.get("kind") in ("slice_preview", "listen") or not i and e.mime == "audio/wav")   # 以前のサンプラーの試聴は、印が無いWAV


def _size(e) -> int | None:
    try: return (DATA / "exports" / e.path).stat().st_size
    except OSError: return None


@router.get("/exports", tags=["render"])
def exports(project_id: str | None = None, limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0)):
    """書き出したファイルの一覧(新しい順)。created_at はUNIX時刻(秒)。size が null なら、ファイルが残っていない。"""
    with Session() as s:
        q = select(ExportRow).where(ExportRow.owner == who.uid()).order_by(desc(ExportRow.created_at), desc(ExportRow.id)); q = q.where(ExportRow.project_id == project_id) if project_id else q
        rows = [e for e in s.scalars(q) if _listed(e)]; page = rows[offset:offset + limit]
        names = dict(s.execute(select(ProjectRow.id, ProjectRow.name).where(ProjectRow.owner == who.uid(), ProjectRow.id.in_({e.project_id for e in page}))).all())
    return {"total": len(rows), "exports": [{"id": e.id, "filename": e.filename, "url": f"/api/v1/exports/{e.id}", "created_at": e.created_at, "size": _size(e), "kind": (e.info or {}).get("kind"), "duration_sec": (e.info or {}).get("duration_sec"), "project_id": e.project_id or None, "project_name": names.get(e.project_id)} for e in page]}
@router.get("/exports/{xid}", tags=["render"])
def export(xid: str, inline: bool = False):
    e = find_export(xid)
    if not (DATA / "exports" / e.path).is_file(): raise not_found("書き出し", xid)
    return FileResponse(DATA / "exports" / e.path, media_type=e.mime, filename=e.filename, content_disposition_type="inline" if inline else "attachment")


def _drop(rows):
    with Session() as s:
        for e in rows: s.delete(s.merge(e))
        s.commit()
    for e in rows: (DATA / "exports" / e.path).unlink(missing_ok=True)
    quota.forget()


@router.delete("/exports/{xid}", tags=["render"], status_code=204)
def del_export(xid: str): _drop([find_export(xid)])
@router.delete("/exports", tags=["render"])
def del_exports():
    """自分の書き出しをすべて消す。ダウンロード済みのファイルと、プロジェクトはそのまま。"""
    with Session() as s: rows = s.scalars(select(ExportRow).where(ExportRow.owner == who.uid())).all()
    _drop(rows); return {"deleted": len(rows)}


class PresetIn(BaseModel):
    kind: str = Field(pattern=r"^(synth|sampler|slicer|vocal|effect:[a-z_]+|pack:[a-z0-9._-]+)$")
    name: str = Field(min_length=1, max_length=100)
    data: dict[str, Any]


@router.get("/presets", tags=["preset"])
def presets(kind: str | None = None):
    with Session() as s: return {"presets": [{"id": p.id, "kind": p.kind, "name": p.name, "data": p.data} for p in s.scalars(select(PresetRow).where(PresetRow.owner == who.uid(), PresetRow.kind == kind if kind else PresetRow.kind != "favorite"))]}
@router.post("/presets", tags=["preset"], status_code=201)
def add_preset(b: PresetIn):
    small("プリセット", b.data, 256); quota.spend(0)
    if b.kind == "vocal": from ..services.vocal_mode import save_preset; r = save_preset(b.name, b.data.get("chain")); return {"id": r["id"], "kind": "vocal", "name": r["name"], "data": {"chain": r["chain"]}}
    with Session() as s: p = PresetRow(id=new_id("pre"), **b.model_dump()); s.add(p); s.commit(); return {"id": p.id, **b.model_dump()}
@router.delete("/presets/{i}", tags=["preset"], status_code=204)
def del_preset(i: str):
    p = find_preset(i)
    with Session() as s: s.delete(s.merge(p)); s.commit()
