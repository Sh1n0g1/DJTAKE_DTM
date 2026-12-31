"""トラック・クリップ・ノート・エフェクト・サンプラーの個別REST。対象IDをURLから補い、コマンドへ渡すだけ。"""
from typing import Any

from fastapi import APIRouter, Body, Query, Request
from pydantic import BaseModel, Field

from ..errors import bad, not_found
from ..services import projects as P
from ..services.commands import find_effect
from .common import edit

router = APIRouter()
B = Body(default_factory=dict)
J = dict[str, Any]
own = P.find_owner


def ent(kind, i): pid = own(kind, i); rev, d = P.load(pid); return pid, rev, d, d[kind].get(i)


def note_clip(nid): pid = own("notes", nid); return pid, next(i for i, c in P.load(pid)[1]["clips"].items() if nid in c.get("notes", ()))


def cview(i, c): return {"id": i, **{k: v for k, v in c.items() if k not in ("notes", "cc")}, **({"note_count": len(c["notes"]), "cc": {k: len(v) for k, v in c["cc"].items()}} if c["type"] == "midi" else {})}


# トラック
@router.get("/projects/{pid}/tracks", tags=["track"])
def tracks(pid: str): d = P.load(pid)[1]; return {"tracks": [{"id": i, **t} for i, t in P.ordered(d["tracks"])]}
@router.post("/projects/{pid}/tracks", tags=["track"], status_code=201)
def create_track(pid: str, r: Request, b: J = B): return edit(r, pid, ("create_track", b))
@router.get("/tracks/{tid}", tags=["track"])
def track(tid: str): pid, rev, d, t = ent("tracks", tid); return {"id": tid, "project_id": pid, "revision": rev, **t, "clips": [cview(i, c) for i, c in d["clips"].items() if c["track_id"] == tid]}
@router.patch("/tracks/{tid}", tags=["track"])
def update_track(tid: str, r: Request, b: J = B): return edit(r, own("tracks", tid), ("update_track", {**b, "track_id": tid}))
@router.delete("/tracks/{tid}", tags=["track"])
def delete_track(tid: str, r: Request): return edit(r, own("tracks", tid), ("delete_track", {"track_id": tid}))
@router.post("/tracks/{tid}/duplicate", tags=["track"])
def duplicate_track(tid: str, r: Request): return edit(r, own("tracks", tid), ("duplicate_track", {"track_id": tid}))
@router.patch("/tracks/{tid}/volume", tags=["mixer"])
def volume(tid: str, r: Request, b: J = B): return edit(r, own("tracks", tid), ("set_track_volume", {**b, "track_id": tid}))
@router.patch("/tracks/{tid}/pan", tags=["mixer"])
def pan(tid: str, r: Request, b: J = B): return edit(r, own("tracks", tid), ("set_track_pan", {**b, "track_id": tid}))
@router.post("/tracks/{tid}/effects", tags=["mixer"], status_code=201)
def add_effect(tid: str, r: Request, b: J = B): return edit(r, own("tracks", tid), ("add_effect", {**b, "track_id": tid}))
@router.post("/tracks/{tid}/sends", tags=["mixer"], status_code=201)
def add_send(tid: str, r: Request, b: J = B): return edit(r, own("tracks", tid), ("add_send", {**b, "track_id": tid}))
@router.post("/tracks/{tid}/automation", tags=["mixer"])
def automation(tid: str, r: Request, b: J = B): return edit(r, own("tracks", tid), ("set_automation", {**b, "track_id": tid}))
@router.patch("/effects/{eid}", tags=["mixer"])
def update_effect(eid: str, r: Request, b: J = B): return edit(r, own("effects", eid), ("update_effect", {**b, "effect_id": eid}))
@router.get("/effects/{eid}", tags=["mixer"])
def effect(eid: str): i, x, e = find_effect(P.load(own("effects", eid))[1], eid); return {"id": eid, **({"track_id": i} if "automation" in x else {"track_id": x["track_id"], "clip_id": i}), **e}
@router.delete("/effects/{eid}", tags=["mixer"])
def remove_effect(eid: str, r: Request): return edit(r, own("effects", eid), ("remove_effect", {"effect_id": eid}))
@router.get("/projects/{pid}/mixer", tags=["mixer"])
def mixer(pid: str):
    rev, d = P.load(pid); keys = ("name", "type", "color", "volume_db", "pan", "mute", "solo", "record_arm", "monitor", "input", "sends", "automation")
    return {"revision": rev, "channels": [{"id": i, **{k: t[k] for k in keys if k != "automation"}, "output": t["output"] or None, "automation": {k: len(v) for k, v in t["automation"].items()}, "effects": [{"id": e, **f} for e, f in P.ordered(t["effects"])]} for i, t in P.ordered(d["tracks"])]}


# クリップ
@router.post("/tracks/{tid}/clips", tags=["clip"], status_code=201)
def create_clip(tid: str, r: Request, b: J = B):
    t = b.pop("type", None) or ("audio" if "media_id" in b else "midi")
    if t not in ("audio", "midi"): raise bad("typeはaudioかmidiです")
    return edit(r, own("tracks", tid), (f"create_{t}_clip", {**b, "track_id": tid}))
@router.get("/clips/{cid}", tags=["clip"])
def clip(cid: str): pid, rev, _, c = ent("clips", cid); return {"project_id": pid, "revision": rev, **cview(cid, c)}
@router.patch("/clips/{cid}", tags=["clip"])
def update_clip(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("update_clip", {**b, "clip_id": cid}))
@router.delete("/clips/{cid}", tags=["clip"])
def delete_clip(cid: str, r: Request): return edit(r, own("clips", cid), ("delete_clips", {"clip_ids": [cid]}))
@router.post("/clips/{cid}/effects", tags=["clip"], status_code=201)
def add_clip_effect(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("add_effect", {**b, "clip_id": cid}))
@router.post("/clips/{cid}/split", tags=["clip"])
def split(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("split_clip", {"clip_id": cid, "ticks": b.get("ticks") or ([b["tick"]] if "tick" in b else [])}))
@router.post("/clips/{cid}/duplicate", tags=["clip"])
def duplicate(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("duplicate_clips", {**b, "clip_ids": [cid]}))
@router.post("/clips/{cid}/trim", tags=["clip"])
def trim(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("trim_clip", {**b, "clip_id": cid}))
@router.post("/clips/{cid}/normalize", tags=["clip"])
def normalize(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("normalize_clips", {**b, "clip_ids": [cid]}))


class Semis(BaseModel):
    semitones: float = Field(ge=-60, le=60)


class Ratio(BaseModel):
    ratio: float = Field(ge=.1, le=10, description="長さの倍率")


@router.post("/clips/{cid}/pitch-shift", tags=["clip"])
def pitch_shift(cid: str, r: Request, b: Semis): return edit(r, own("clips", cid), ("update_clip", {"clip_id": cid, "pitch": b.semitones}))
@router.post("/clips/{cid}/time-stretch", tags=["clip"])
def time_stretch(cid: str, r: Request, b: Ratio): return edit(r, own("clips", cid), ("update_clip", {"clip_id": cid, "stretch": b.ratio}))


# ノート
@router.get("/clips/{cid}/notes", tags=["midi"])
def notes(cid: str, start: float = 0, end: float | None = None, limit: int = Query(1000, ge=1, le=50000), offset: int = Query(0, ge=0)):
    c = ent("clips", cid)[3]
    if c["type"] != "midi": raise bad("MIDIクリップではありません")
    a = sorted(({"id": i, **n} for i, n in c["notes"].items() if n["start"] >= start and (end is None or n["start"] < end)), key=lambda n: (n["start"], n["pitch"]))
    return {"clip_id": cid, "length": c["length"], "total": len(a), "notes": a[offset:offset + limit], "cc": {k: len(v) for k, v in c["cc"].items()}}
def _notes(b):
    ns = b.get("notes", []); k = 960 / float(b.get("ppq") or 960)
    if b.get("time_unit", "ticks") != "ticks": raise bad("time_unitはticksだけに対応しています")
    return [{**n, "start": n.get("start", 0) * k, "duration": n.get("duration", 0) * k} for n in ns] if k != 1 else ns
@router.post("/clips/{cid}/notes", tags=["midi"], status_code=201)
def add_note(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("add_notes", {"clip_id": cid, "notes": [b]}))
@router.post("/clips/{cid}/notes/batch", tags=["midi"], status_code=201)
def add_notes(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("add_notes", {"clip_id": cid, "notes": _notes(b), "extend": b.get("extend", True)}))
@router.patch("/notes/{nid}", tags=["midi"])
def update_note(nid: str, r: Request, b: J = B): pid, cid = note_clip(nid); return edit(r, pid, ("update_notes", {"clip_id": cid, "notes": [{**b, "id": nid}]}))
@router.delete("/notes/{nid}", tags=["midi"])
def delete_note(nid: str, r: Request): pid, cid = note_clip(nid); return edit(r, pid, ("delete_notes", {"clip_id": cid, "note_ids": [nid]}))
@router.post("/clips/{cid}/quantize", tags=["midi"])
def quantize(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("quantize_notes", {**b, "clip_id": cid}))
@router.post("/clips/{cid}/transpose", tags=["midi"])
def transpose(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("transpose_notes", {**b, "clip_id": cid}))
@router.post("/clips/{cid}/humanize", tags=["midi"])
def humanize(cid: str, r: Request, b: J = B): return edit(r, own("clips", cid), ("humanize_notes", {**b, "clip_id": cid}))


# サンプラー
def sown(i): return own("samplers", i)
@router.get("/projects/{pid}/samplers", tags=["sampler"])
def samplers(pid: str): return {"samplers": [{"id": i, **s} for i, s in P.load(pid)[1]["samplers"].items()]}
@router.post("/projects/{pid}/samplers", tags=["sampler"], status_code=201)
def create_sampler(pid: str, r: Request, b: J = B): return edit(r, pid, ("create_sampler", b))
@router.post("/samplers", tags=["sampler"], status_code=201)
def create_sampler2(r: Request, b: J = B):
    if not (pid := b.pop("project_id", None)): raise bad("project_idが必要です")
    return edit(r, pid, ("create_sampler", b))
@router.get("/samplers/{sid}", tags=["sampler"])
def sampler(sid: str): pid, rev, _, s = ent("samplers", sid); return {"id": sid, "project_id": pid, "revision": rev, **s}
@router.patch("/samplers/{sid}", tags=["sampler"])
def update_sampler(sid: str, r: Request, b: J = B): return edit(r, sown(sid), ("update_sampler", {**b, "sampler_id": sid}))
@router.delete("/samplers/{sid}", tags=["sampler"])
def delete_sampler(sid: str, r: Request): return edit(r, sown(sid), ("delete_sampler", {"sampler_id": sid}))
@router.post("/samplers/{sid}/zones", tags=["sampler"], status_code=201)
def add_zones(sid: str, r: Request, b: J = B): return edit(r, sown(sid), ("add_zones", {"sampler_id": sid, "zones": b.get("zones") or [b]}))
@router.patch("/samplers/{sid}/zones/{zid}", tags=["sampler"])
def update_zone(sid: str, zid: str, r: Request, b: J = B): return edit(r, sown(sid), ("update_zone", {**b, "sampler_id": sid, "zone_id": zid}))
@router.delete("/samplers/{sid}/zones/{zid}", tags=["sampler"])
def remove_zone(sid: str, zid: str, r: Request): return edit(r, sown(sid), ("remove_zone", {"sampler_id": sid, "zone_id": zid}))
@router.post("/samplers/{sid}/auto-tune", tags=["sampler"])
def auto_tune(sid: str, r: Request, b: J = B):
    pid, _, _, s = ent("samplers", sid); ids = [b["zone_id"]] if b.get("zone_id") else list(s["zones"])
    if not ids: raise bad("ゾーンがありません")
    return edit(r, pid, *[("auto_tune_zone", {"sampler_id": sid, "zone_id": z}) for z in ids])


class PNote(BaseModel):
    pitch: int = Field(ge=0, le=127)
    start: float = Field(0, ge=0, le=60)
    duration: float = Field(.5, gt=0, le=30)
    velocity: int = Field(100, ge=1, le=127)


class SPreview(BaseModel):
    notes: list[PNote] = Field(default_factory=lambda: [PNote(pitch=60)], min_length=1, max_length=256, description="start/durationは秒")


@router.post("/samplers/{sid}/preview", tags=["sampler"])
def preview(sid: str, b: SPreview):
    from ..services import jobs, render
    from ..services.commands import run_command
    from ..config import DATA, SR
    from ..models import new_id
    pid, _, d, s = ent("samplers", sid); T = lambda x: round(x * 1920)
    base = {"id": "preview", "name": "preview", "sample_rate": 48000, "ppq": 960, "key": "C", "scale": "major", "tempo_map": [{"tick": 0, "bpm": 120}], "time_signatures": [{"tick": 0, "num": 4, "den": 4}], "loop": {"enabled": False, "start": 0, "end": 3840}, "markers": {}, "tracks": {"M": P.new_track("master", "M", 1, "#000000")}, "clips": {}, "samplers": {sid: s}}
    run_command(base, {"type": "create_track", "parameters": {"type": "sampler", "id": "S", "sampler_id": sid}}, []); end = max(n.start + n.duration for n in b.notes)
    run_command(base, {"type": "create_midi_clip", "parameters": {"track_id": "S", "length": T(end) + 1, "notes": [{"pitch": n.pitch, "start": T(n.start), "duration": T(n.duration), "velocity": n.velocity} for n in b.notes]}}, [])
    def run(_p, _c):
        x = new_id("exp"); path = DATA / "exports" / f"{x}.wav"; r = render.render_doc(base, path, 0, None, min(10, float(s["params"].get("release", 60)) / 1000 + .1)); return {**render.add_export(path, f"{s['name']} preview.wav", pid, {"preview": True}), **r, "duration_sec": r["frames"] / SR}
    return jobs.submit("sampler-preview", run, pid)
