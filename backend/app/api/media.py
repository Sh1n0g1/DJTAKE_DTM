import re
from pathlib import Path

from fastapi import APIRouter, Query, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select

from .. import who
from ..config import DATA, MAX_UPLOAD, SR
from ..errors import AppError, bad, not_found
from ..models import MediaRow, PracticeMediaRow, RecordingRow, Session, new_id
from ..services import media as M
from ..services import quota
from .common import small

router = APIRouter()


def drop_upload(p: Path): [p.with_name(p.name + x).unlink(missing_ok=True) for x in ("", ".name", ".owner")]


def drop_uploads(keep: int):
    """確かめただけで取り込んでいない、自分の古いファイルを消す。"""
    mine = []
    for o in (DATA / "tmp").glob("upl_*.owner"):
        try:
            if o.read_text() == who.uid(): mine.append((o.stat().st_mtime, o.with_suffix("")))
        except OSError: pass
    for _, p in sorted(mine, reverse=True)[keep:]: drop_upload(p)


async def save_upload(up) -> tuple[str, Path]:
    from fastapi.concurrency import run_in_threadpool
    await run_in_threadpool(quota.spend, 2 * (up.size or 0), False)  # 元のファイルと、変換した音の分
    if quota.capped(): await run_in_threadpool(drop_uploads, 2)
    uid = new_id("upl"); p = DATA / "tmp" / uid; n = 0; p.with_name(uid + ".owner").write_text(who.uid())
    with open(p, "wb") as f:
        while c := await up.read(1 << 20):
            n += len(c)
            if n > MAX_UPLOAD: f.close(); p.unlink(); raise AppError(413, "too_large", f"ファイルが大きすぎます(上限 {MAX_UPLOAD >> 20} MB)")
            f.write(c)
    (DATA / "tmp" / f"{uid}.name").write_text(M.safe_name(up.filename), encoding="utf-8"); return uid, p


def upload_path(uid: str) -> tuple[Path, str]:
    p = DATA / "tmp" / uid
    if not re.fullmatch(r"upl_[0-9a-f]{12}", uid) or not p.is_file() or p.with_name(uid + ".owner").read_text() != who.uid(): raise not_found("アップロード", uid)
    return p, (DATA / "tmp" / f"{uid}.name").read_text(encoding="utf-8")


@router.get("/media", tags=["media"])
def list_media(query: str = "", kind: str | None = None, limit: int = Query(200, ge=1, le=2000), practice: bool = Query(False, description="チュートリアルの練習素材も含める"), vocal: bool = Query(False, description="先頭の余白(vocal.lead_frames)が分かる歌声だけ")):
    with Session() as s:
        q = select(MediaRow).where(MediaRow.owner.in_([who.uid(), who.SHARED])).order_by(desc(MediaRow.created_at))
        if query: q = q.where(MediaRow.name.contains(query, autoescape=True))
        if kind: q = q.where(MediaRow.kind == kind)
        if vocal: q = q.where(func.json_extract(MediaRow.info, "$.vocal.lead_frames").is_not(None))
        if not practice: q = q.where(MediaRow.id.not_in(select(PracticeMediaRow.media_id)))
        return {"media": [M.to_dict(m) for m in s.scalars(q.limit(limit))]}


@router.post("/media/probe", tags=["media"])
async def probe(r: Request):
    from fastapi.concurrency import run_in_threadpool
    async with r.form() as f:
        if not hasattr(f.get("file"), "read"): raise bad("fileが必要です")
        uid, p = await save_upload(f["file"])
    try: return {"upload_id": uid, "name": (DATA / "tmp" / f"{uid}.name").read_text(encoding="utf-8"), **await run_in_threadpool(M.probe, p)}
    except Exception: drop_upload(p); raise
    finally: quota.forget()


@router.post("/media/import", tags=["media"], status_code=201, openapi_extra={"requestBody": {"content": {"application/json": {"schema": {"type": "object", "properties": {"path": {"type": "string", "description": "data/import内の相対パス"}, "stream": {"type": "integer"}}}}, "multipart/form-data": {"schema": {"type": "object", "properties": {"file": {"type": "string", "format": "binary"}, "upload_id": {"type": "string"}, "stream": {"type": "integer"}, "name": {"type": "string"}}}}}}})
async def import_media(r: Request):
    from fastapi.concurrency import run_in_threadpool
    if r.headers.get("content-type", "").startswith("application/json"):
        b = await r.json()
        if not isinstance(b, dict) or not isinstance(b.get("path"), str): raise bad("pathが必要です")
        return M.to_dict(await run_in_threadpool(M.import_local, b["path"], int(b.get("stream") or 0)))
    async with r.form() as f:
        st = str(f.get("stream") or 0); st = int(st) if st.isdigit() else 0
        if f.get("upload_id"): p, name = upload_path(str(f["upload_id"]))
        elif hasattr(f.get("file"), "read"): uid, p = await save_upload(f["file"]); name = f["file"].filename or "audio"
        else: raise bad("file か upload_id が必要です")
        if f.get("name"): name = M.safe_name(str(f["name"])) + Path(name).suffix
    try: return M.to_dict(await run_in_threadpool(M.import_file, p, name, st, True))
    finally: drop_upload(p)


@router.get("/media/{mid}", tags=["media"])
def get(mid: str): return M.to_dict(M.get(mid))
@router.delete("/media/{mid}", tags=["media"], status_code=204)
def delete(mid: str): M.delete(mid)
@router.get("/media/{mid}/audio", tags=["media"])
def audio(mid: str, stretch: float = 1, pitch: float = 0): return FileResponse(M.derived(mid, stretch, pitch), media_type="audio/wav", headers={"Cache-Control": "private, max-age=31536000, immutable"})
@router.get("/media/{mid}/original", tags=["media"])
def original(mid: str):
    m = M.get(mid); return FileResponse(DATA / "originals" / m.original if m.original else M.wav_path(mid), headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"})
@router.get("/media/{mid}/peaks", tags=["media"])
def peaks(mid: str): m = M.get(mid); return Response((DATA / "media" / f"{mid}.pk").read_bytes(), media_type="application/octet-stream", headers={"X-Channels": str(m.channels), "X-Frames": str(m.frames), "Cache-Control": "private, max-age=31536000, immutable"})
@router.get("/media/{mid}/waveform", tags=["media"])
def waveform(mid: str, start: int = 0, end: int | None = None, points: int = Query(500, ge=1, le=8000)): return M.waveform(mid, start, end, points)


class Extract(BaseModel):
    stream: int = Field(0, ge=0)


@router.post("/media/{mid}/extract-audio", tags=["media"], status_code=201)
def extract(mid: str, b: Extract):
    m = M.get(mid)
    if not m.original: raise bad("元ファイルがない素材です")
    src = DATA / "originals" / m.original; return M.to_dict(M.import_file(src, f"{m.name} (音声{b.stream + 1}){src.suffix}", b.stream))


class Slice(BaseModel):
    start_sec: float | None = Field(None, ge=0)
    end_sec: float | None = Field(None, gt=0)
    start_frame: int | None = Field(None, ge=0)
    end_frame: int | None = Field(None, gt=0)
    name: str | None = Field(None, max_length=120)


@router.post("/media/{mid}/slice", tags=["media"], status_code=201)
def slice_(mid: str, b: Slice):
    a = b.start_frame if b.start_frame is not None else round((b.start_sec or 0) * SR); e = b.end_frame if b.end_frame is not None else round(b.end_sec * SR) if b.end_sec else M.get(mid).frames
    return M.to_dict(M.slice_media(mid, a, e, b.name))


# 録音: チャンクは番号ごとのファイルなので、再送しても重複しない
class NewRec(BaseModel):
    name: str = Field("録音", max_length=120)
    channels: int = Field(1, ge=1, le=2)
    sample_rate: int = SR
    info: dict = {}


MAX_OPEN = 50   # 確定していない録音の数(公開モード)


def rec(i):
    with Session() as s:
        if (x := s.get(RecordingRow, i)) and x.owner == who.uid(): return x
    raise not_found("録音", i)
def rdir(i): return DATA / "recordings" / i


@router.post("/recordings", tags=["recording"], status_code=201)
def new_rec(b: NewRec):
    if b.sample_rate != SR: raise bad("録音は48kHzで送ってください")
    small("録音の情報", b.info, 16); quota.spend(0)
    if quota.capped():
        with Session() as s: n = s.scalar(select(func.count()).select_from(RecordingRow).where(RecordingRow.owner == who.uid(), RecordingRow.media_id.is_(None)))
        if n >= MAX_OPEN: raise bad("確定していない録音が多すぎます。確定するか消してください")
    i = new_id("rec"); rdir(i).mkdir()
    with Session() as s: s.add(RecordingRow(id=i, name=M.safe_name(b.name), channels=b.channels, sample_rate=SR, info=b.info)); s.commit()
    return {"id": i}
@router.get("/recordings", tags=["recording"])
def list_rec():
    with Session() as s: return {"recordings": [{"id": x.id, "name": x.name, "channels": x.channels, "created_at": x.created_at, "duration_sec": round(sum(p.stat().st_size for p in rdir(x.id).glob("*.f32")) / 4 / x.channels / SR, 2)} for x in s.scalars(select(RecordingRow).where(RecordingRow.owner == who.uid(), RecordingRow.media_id.is_(None)))]}
@router.put("/recordings/{i}/chunks/{n}", tags=["recording"], status_code=204)
async def chunk(i: str, n: int, r: Request):
    from fastapi.concurrency import run_in_threadpool
    x = await run_in_threadpool(rec, i); b = await r.body(); await run_in_threadpool(quota.spend, len(b))
    if x.media_id: raise AppError(409, "finished", "この録音は確定済みです")
    if not 0 <= n < 1_000_000 or len(b) > 16 << 20 or len(b) % (4 * x.channels): raise bad("チャンクが不正です")
    t = rdir(i) / f"{n:06d}.tmp"; t.write_bytes(b); t.replace(t.with_suffix(".f32"))
@router.post("/recordings/{i}/finish", tags=["recording"])
def finish(i: str):
    import numpy as np
    import soundfile as sf
    x = rec(i)
    if x.media_id: return M.to_dict(M.get(x.media_id))
    files = sorted(rdir(i).glob("*.f32"))
    if not files: raise bad("録音データがありません")
    got = [int(p.stem) for p in files]; gaps = sorted(set(range(got[-1] + 1)) - set(got)); mid = new_id("med")
    with sf.SoundFile(M.wav_path(mid), "w", SR, x.channels, "FLOAT", format="WAV") as f:
        for p in files: f.write(np.nan_to_num(np.fromfile(p, "<f4").reshape(-1, x.channels)))
    m = M.register(mid, x.name, "recording", info={**x.info, "missing_chunks": gaps})
    with Session() as s: s.get(RecordingRow, i).media_id = mid; s.commit()
    for p in files: p.unlink()
    rdir(i).rmdir(); return {**M.to_dict(m), "missing_chunks": gaps}
@router.delete("/recordings/{i}", tags=["recording"], status_code=204)
def drop(i: str):
    x = rec(i)
    if rdir(i).is_dir():
        for p in rdir(i).iterdir(): p.unlink()
        rdir(i).rmdir()
    if not x.media_id:
        with Session() as s: s.delete(s.get(RecordingRow, i)); s.commit()
