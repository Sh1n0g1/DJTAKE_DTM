import io
import re
import zipfile
from typing import Any, Literal

import orjson
from fastapi import APIRouter, File, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from .. import who
from ..config import DATA, MAX_UPLOAD, SPEC
from ..errors import bad
from ..models import MediaRow, Session, new_id
from ..services import commands as C
from ..services import media, midi_io, quota
from ..services import projects as P
from ..websocket.hub import hub
from .common import actor, edit

router = APIRouter()


class NewProject(BaseModel):
    name: str = Field("新規プロジェクト", min_length=1, max_length=200)
    bpm: float = Field(150, ge=20, le=400)
    key: Literal[tuple(SPEC["keys"])] = "C"
    scale: Literal[tuple(SPEC["scales"])] = "major"
    sample_rate: Literal[44100, 48000, 96000] = 48000


class CommandIn(BaseModel):
    type: str
    parameters: dict[str, Any] = {}


class Batch(BaseModel):
    commands: list[CommandIn] = Field(min_length=1, max_length=5000)
    base_revision: int | None = None
    dry_run: bool = False
    on_conflict: Literal["reject", "merge"] = "reject"
    idempotency_key: str | None = Field(None, max_length=200)
    label: str | None = Field(None, max_length=200)


class Name(BaseModel):
    name: str = Field("Snapshot", max_length=200)


@router.get("/spec", tags=["spec"])
def spec(): return SPEC


@router.get("/commands/schema", tags=["spec"])
def schema(type: str | None = None):
    s = C.schema(); return s if type is None else {type: s[type]} if type in s else {}


@router.get("/projects", tags=["project"])
def list_projects(): return {"projects": P.list_all()}


@router.post("/projects", tags=["project"], status_code=201)
def create(b: NewProject): d = P.create(**b.model_dump()); return {"id": d["id"], "revision": 0, "document": d}


@router.post("/projects/import-zip", tags=["project"], status_code=201)
def import_zip(file: UploadFile = File()):
    cap = 16 if quota.capped() else 256
    try:
        e = zipfile._EndRecData(file.file)   # 目次は最初に丸ごと読まれるので、先に大きさを見る
        if e and e[zipfile._ECD_SIZE] > cap << 20: raise bad("ZIPの中のファイルが多すぎます")
        file.file.seek(0); z = zipfile.ZipFile(file.file)
    except zipfile.BadZipFile: raise bad("ZIPファイルではありません")
    with z:
        info = {i.filename: i for i in z.infolist()}
        if "project.json" not in info or info["project.json"].file_size > cap << 20: raise bad("DJTK17-DTMのプロジェクトZIPではありません")
        if sum(i.file_size for i in info.values()) > MAX_UPLOAD * 4: raise bad("展開後のサイズが大きすぎます")
        try: data = orjson.loads(z.read("project.json")); doc, metas = data["document"], data["media"]; assert isinstance(doc["tracks"], dict) and isinstance(doc["clips"], dict) and isinstance(doc["samplers"], dict)
        except Exception: raise bad("project.jsonが壊れています")
        ren = {}
        for m in metas:  # ZIP内のパスは固定形式だけを読むので、展開先の外に書くことはない
            old = str(m.get("id", "")); entry = f"media/{old}.wav"
            if not re.fullmatch(r"med_[0-9a-f]{12}", old) or entry not in info: continue
            with Session() as s:
                # 自分が読める素材だけを使い回す。他人の素材と同じIDなら、ZIPの中身を新しい素材として登録する
                if (have := s.get(MediaRow, old)) and who.can_read(have.owner): continue
            quota.spend(info[entry].file_size, False); tmp = DATA / "tmp" / f"{new_id('zip')}.zipwav"
            try:
                with z.open(entry) as a, open(tmp, "wb") as b:
                    while c := a.read(1 << 20): b.write(c)
                ren[old] = media.convert_wav(tmp, str(m.get("name", "")), m.get("kind") if m.get("kind") in ("audio", "recording", "sample") else "audio").id
            finally: tmp.unlink(missing_ok=True)
        doc, _ = P.renumber(doc, ren); P.insert(doc)
    return {"id": doc["id"], "revision": 0}


@router.get("/projects/{pid}", tags=["project"])
def get(pid: str):
    from ..models import ProjectRow, TutorialRow
    rev, d = P.load(pid)
    with Session() as s: saved = s.get(ProjectRow, pid).saved_revision; t = s.get(TutorialRow, pid)
    return {"revision": rev, "saved_revision": saved, "practice": t.lesson if t else None, "document": d}


@router.patch("/projects/{pid}", tags=["project"])
def patch(pid: str, b: C.SetProject, r: Request): return edit(r, pid, ("set_project", b.model_dump(exclude_none=True)))


@router.delete("/projects/{pid}", tags=["project"], status_code=204)
def delete(pid: str): P.delete(pid)


@router.get("/projects/{pid}/summary", tags=["project"])
def summary(pid: str): return P.summary(pid)


@router.post("/projects/{pid}/save", tags=["project"])
def save(pid: str): return P.save(pid)


@router.post("/projects/{pid}/undo", tags=["project"])
def undo(pid: str, r: Request): return P.undo_redo(pid, False, actor(r))


@router.post("/projects/{pid}/redo", tags=["project"])
def redo(pid: str, r: Request): return P.undo_redo(pid, True, actor(r))


@router.post("/projects/{pid}/commands", tags=["command"])
def commands(pid: str, b: Batch, r: Request):
    return P.execute(pid, [c.model_dump() for c in b.commands], actor(r), b.base_revision, b.dry_run, b.idempotency_key or r.headers.get("idempotency-key"), b.on_conflict, b.label)


@router.get("/projects/{pid}/snapshots", tags=["project"])
def snapshots(pid: str): return {"snapshots": P.snapshots(pid)}


@router.post("/projects/{pid}/snapshots", tags=["project"], status_code=201)
def snapshot(pid: str, b: Name): return P.snapshot(pid, b.name)


@router.post("/projects/{pid}/snapshots/{sid}/restore", tags=["project"])
def restore(pid: str, sid: str, r: Request): return P.restore(pid, sid, actor(r))


@router.get("/projects/{pid}/history", tags=["project"])
def history(pid: str, limit: int = Query(50, ge=1, le=500), before: int | None = None, actor: str | None = None): return {"history": P.history(pid, limit, before, actor)}


@router.get("/projects/{pid}/history/{tid}", tags=["project"])
def transaction(pid: str, tid: str): return P.transaction(pid, tid)


@router.get("/projects/{pid}/export-zip", tags=["project"])
def export_zip(pid: str):
    _, d = P.load(pid); ids = sorted(set(re.findall(rb"med_[0-9a-f]{12}", P.dumps(d)))); metas = []; path = DATA / "tmp" / f"{new_id('zip')}.zip"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
        for i in ids:
            try: m = media.to_dict(media.get(i.decode()))
            except Exception: continue
            metas.append(m); z.write(media.wav_path(m["id"]), f"media/{m['id']}.wav")
        z.writestr("project.json", orjson.dumps({"format": "waveforge", "version": 1, "document": d, "media": metas}))
    return FileResponse(path, filename=media.safe_name(d["name"]) + ".djtk-dtm.zip", media_type="application/zip", background=BackgroundTask(path.unlink, missing_ok=True))


@router.get("/projects/{pid}/export-midi", tags=["project"])
def export_midi(pid: str, track_id: str | None = None):
    from urllib.parse import quote
    b = midi_io.export(pid, track_id); return Response(b, media_type="audio/midi", headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(media.safe_name(P.load(pid)[1]['name']))}.mid"})


@router.post("/projects/{pid}/import-midi", tags=["project"])
def import_midi(pid: str, r: Request, file: UploadFile = File(), start: float = 0, set_tempo: bool = False):
    cap = (1 if quota.capped() else 20) << 20; data = file.file.read(cap + 1)
    if len(data) > cap: raise bad("MIDIファイルが大きすぎます")
    cmds, report = midi_io.import_commands(data, start, set_tempo); out = P.execute(pid, cmds, actor(r), label="MIDIインポート")
    for x in report["tracks"]: x["track_id"] = out["results"][x.pop("index")]["track_id"]
    return {**out, "import": report}


@router.get("/projects/{pid}/tempo", tags=["transport"])
def tempos(pid: str): return P.tempo(pid)
@router.patch("/projects/{pid}/tempo", tags=["transport"])
def tempo(pid: str, b: C.SetTempo, r: Request): return edit(r, pid, ("set_tempo", b.model_dump()))


class Pos(BaseModel):
    position_ticks: float | None = Field(None, ge=0)


class SeekPos(BaseModel):
    position_ticks: float = Field(ge=0)


def _transport(pid, action, pos=None):
    P.load(pid); cs = hub.of(pid); st = "no_client" if not cs else "delivered" if any(c["audio"] for c in cs) else "audio_not_enabled"
    if cs: hub.broadcast(pid, {"type": "transport", "action": action, "position_ticks": pos})
    msg = {"no_client": "このプロジェクトを開いているブラウザがありません。確認にはrender-previewを使ってください", "audio_not_enabled": "ブラウザで一度クリックして音声を有効にしてください", "delivered": "ブラウザに送信しました"}[st]
    return {"status": st, "message": msg, "clients": len(cs)}


@router.get("/projects/{pid}/transport", tags=["transport"])
def transport(pid: str):
    _, d = P.load(pid); cs = hub.of(pid); st = next((c["transport"] for c in cs if c["transport"]), None)
    return {"clients": len(cs), "audio_enabled": any(c["audio"] for c in cs), "playing": st["playing"] if st else None, "position_ticks": st["position_ticks"] if st else None, "loop": d["loop"], "bpm": d["tempo_map"][0]["bpm"], "time_signature": d["time_signatures"][0]}


@router.post("/projects/{pid}/transport/play", tags=["transport"])
def play(pid: str, b: Pos | None = None): return _transport(pid, "play", b.position_ticks if b else None)


@router.post("/projects/{pid}/transport/stop", tags=["transport"])
def stop(pid: str): return _transport(pid, "stop")


@router.post("/projects/{pid}/transport/seek", tags=["transport"])
def seek(pid: str, b: SeekPos): return _transport(pid, "seek", b.position_ticks)


@router.post("/projects/{pid}/transport/loop", tags=["transport"])
def loop(pid: str, b: C.SetLoop, r: Request): return edit(r, pid, ("set_loop", b.model_dump(exclude_none=True)))
