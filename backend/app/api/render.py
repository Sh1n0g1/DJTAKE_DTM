from typing import Any, Literal

from fastapi import APIRouter, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, select

from .. import who
from ..config import DATA
from ..errors import not_found
from ..models import ExportRow, PresetRow, Session, new_id
from ..services import jobs, quota, render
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
@router.get("/jobs/{jid}", tags=["render"])
async def job(jid: str, wait: float = Query(0, ge=0, le=60)): return await jobs.wait(jid, wait)
@router.delete("/jobs/{jid}", tags=["render"])
def cancel(jid: str): return jobs.cancel(jid)
@router.get("/exports", tags=["render"])
def exports(project_id: str | None = None, limit: int = Query(50, ge=1, le=500)):
    with Session() as s:
        q = select(ExportRow).where(ExportRow.owner == who.uid()).order_by(desc(ExportRow.created_at)).limit(limit); q = q.where(ExportRow.project_id == project_id) if project_id else q
        return {"exports": [{"id": e.id, "filename": e.filename, "url": f"/api/v1/exports/{e.id}", "created_at": e.created_at} for e in s.scalars(q) if (e.info or {}).get("kind") != "slice_preview"]}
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
    kind: str = Field(pattern=r"^(synth|sampler|slicer|effect:[a-z]+|pack:[a-z0-9._-]+)$")
    name: str = Field(min_length=1, max_length=100)
    data: dict[str, Any]


@router.get("/presets", tags=["preset"])
def presets(kind: str | None = None):
    with Session() as s: return {"presets": [{"id": p.id, "kind": p.kind, "name": p.name, "data": p.data} for p in s.scalars(select(PresetRow).where(PresetRow.owner == who.uid(), PresetRow.kind == kind if kind else PresetRow.kind != "favorite"))]}
@router.post("/presets", tags=["preset"], status_code=201)
def add_preset(b: PresetIn):
    small("プリセット", b.data, 256); quota.spend(0)
    with Session() as s: p = PresetRow(id=new_id("pre"), **b.model_dump()); s.add(p); s.commit(); return {"id": p.id, **b.model_dump()}
@router.delete("/presets/{i}", tags=["preset"], status_code=204)
def del_preset(i: str):
    p = find_preset(i)
    with Session() as s: s.delete(s.merge(p)); s.commit()
