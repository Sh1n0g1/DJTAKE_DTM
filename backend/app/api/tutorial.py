from typing import Literal

from fastapi import APIRouter
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..services import compose as W
from ..services import course as K
from ..services import tutorial as T

router = APIRouter()


class StartIn(BaseModel):
    lesson: Literal["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17", "18"]
    version: int = Field(1, ge=1)


class DuplicateIn(BaseModel):
    name: str | None = Field(None, max_length=200)
    demo: bool = Field(False, description="チュートリアルのお手本用。練習プロジェクトだけに使える")


class RealIn(BaseModel):
    piano: bool = Field(False, description="実録ピアノを使う(導入済みの時)")
    drums: bool = Field(False, description="実録ドラムを使う(導入済みの時)")


class CourseIn(BaseModel):
    lesson: Literal["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "kf", "hp"]
    version: int = Field(1, ge=1)
    carry: dict[Literal["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"], str] = Field(default_factory=dict, description="前の回の練習プロジェクト(回 → ID)。編集を引き継ぐ")
    real: RealIn = RealIn()


class ComposeIn(BaseModel): version: int = Field(1, ge=1)
class SampleIn(BaseModel): real: RealIn = RealIn()


@router.post("/tutorial/course", tags=["tutorial"], status_code=201)
def course(b: CourseIn): return K.start(b.lesson, b.version, b.carry, b.real.model_dump())
@router.post("/tutorial/course/sample", tags=["tutorial"], status_code=201)
def course_sample(b: SampleIn): return K.sample(b.real.model_dump())
@router.post("/tutorial/compose", tags=["tutorial"], status_code=201)
def compose(b: ComposeIn): return W.start(b.version)
@router.get("/tutorial/materials", tags=["tutorial"])
def materials(): return {"materials": T.materials()}
@router.get("/tutorial/video", tags=["tutorial"])
def video(): return FileResponse(T.folder() / T.VIDEO, media_type="video/webm", filename=T.VIDEO)
@router.get("/tutorial/projects", tags=["tutorial"])
def projects(): return {"projects": T.projects()}
@router.post("/tutorial/projects", tags=["tutorial"], status_code=201)
def start(b: StartIn): return T.start(b.lesson, b.version)
@router.post("/tutorial/mcp-test", tags=["tutorial"])
def mcp_test(): return T.mcp_test()
@router.post("/projects/{pid}/duplicate", tags=["project"], status_code=201)
def duplicate(pid: str, b: DuplicateIn): return T.duplicate(pid, b.name, b.demo)
