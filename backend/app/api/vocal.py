from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..services import jobs, vocal
from .common import actor

router = APIRouter(tags=["vocal"])


class SingIn(BaseModel):
    clip_id: str
    style_id: int = Field(vocal.DEFAULT, description="GET /vocal の singers[].style_id")
    mute_source: bool = Field(True, description="元のMIDIトラックをミュートし、メロディーが二重に鳴らないようにする")


@router.get("/vocal")
def config(): return vocal.config()
@router.get("/vocal/singers/{style_id}")
def terms(style_id: int): return vocal.terms(style_id)
@router.get("/vocal/samples")
def samples(): return vocal.samples()
@router.post("/vocal/samples", status_code=202)
def all_samples(): return jobs.submit("vocal-samples", vocal.all_samples)
@router.get("/vocal/samples/{style_id}/{kind}")
def sample(style_id: int, kind: str): return FileResponse(vocal.sample(style_id, kind), media_type="audio/wav")
@router.post("/projects/{pid}/vocal", status_code=202)
def sing(pid: str, b: SingIn, r: Request): return jobs.submit("vocal", vocal.job(pid, b.clip_id, b.style_id, b.mute_source, actor(r)), pid, b.model_dump())
