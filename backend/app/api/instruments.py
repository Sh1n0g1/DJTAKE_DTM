from typing import Annotated

from fastapi import APIRouter
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

from ..services import instruments as I
from ..services import projects as P

router = APIRouter()


class Install(BaseModel):
    archive: str | None = Field(None, description="data/import内の相対パス。省略時は公式URLから取得")


class Preview(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    note: str | int | None = Field(None, description="C4 / F#3 / MIDI番号")
    pad_id: str | None = None
    strength: Annotated[float, Field(ge=0, le=1)] = .75
    duration_ms: Annotated[float, Field(ge=10, le=10000)] = 500
    params: dict | None = None
    seed: int | None = Field(None, ge=0, le=2**31 - 1)
    dry: bool = False


@router.get("/instruments", tags=["instrument"])
def list_instruments(category: str | None = None, query: str | None = None):
    """音源の一覧と導入状態。「ピコピコ」「キラキラ」などでも検索できる。"""
    return {"instruments": I.listing(category, query)}


@router.get("/instruments/{iid}", tags=["instrument"])
def get_instrument(iid: str): return I.detail(iid)


@router.put("/instruments/{iid}/favorite", tags=["instrument"])
def favorite(iid: str): return I.set_favorite(iid, True)


@router.delete("/instruments/{iid}/favorite", tags=["instrument"])
def unfavorite(iid: str): return I.set_favorite(iid, False)


@router.post("/instruments/{iid}/install", tags=["instrument"], status_code=202)
def install(iid: str, b: Install | None = None): return I.install_job(iid, b.archive if b else None)


@router.get("/instruments/{iid}/definition", tags=["instrument"])
def definition(iid: str): return I.definition(iid)


@router.get("/instruments/{iid}/samples/{file_id}", tags=["instrument"])
def sample(iid: str, file_id: str): return FileResponse(I.sample_path(iid, file_id), media_type="audio/wav", headers={"Cache-Control": "private, max-age=86400"})


@router.post("/instruments/{iid}/preview", tags=["instrument"])
def preview(iid: str, b: Preview | None = None): return I.preview(iid, **(b or Preview()).model_dump())


@router.get("/tracks/{tid}/pads", tags=["instrument"])
def pads(tid: str): return I.track_pads(P.load(P.find_owner("tracks", tid))[1], tid)
