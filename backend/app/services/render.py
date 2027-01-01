"""オフラインレンダリング。engine/ をNodeで動かし、形式変換はPython側で行う。"""
import json
import subprocess
import threading
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr
from sqlalchemy import select

from .. import who
from ..config import DATA, RENDER_JS, RENDER_SEC, SR
from ..dsp.analysis import metrics
from ..errors import AppError, bad
from ..models import ExportRow, JobRow, Session, new_id
from . import jobs, media, projects, quota, rights, tags
from .timeutil import TempoMap, project_end

MIME = {"wav": "audio/wav", "mp3": "audio/mpeg", "flac": "audio/flac", "zip": "application/zip", "mid": "audio/midi", "txt": "text/plain", "mp4": "video/mp4"}
TIMEOUT = 3600


def _node(job: dict, progress=None, cancelled: threading.Event | None = None) -> dict:
    # メモリが足りない時は、サーバー本体ではなくこの処理が先に止まるようにする
    p = subprocess.Popen(["sh", "-c", 'echo 900 > /proc/self/oom_score_adj 2>/dev/null; exec "$@"', "sh", "node", "--max-old-space-size=4096", RENDER_JS], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
    timer = threading.Timer(TIMEOUT, p.kill); timer.start(); err: list[str] = []
    t = threading.Thread(target=lambda: err.append(p.stderr.read()), daemon=True); t.start(); last = {}
    try:
        p.stdin.write(json.dumps(job)); p.stdin.close()
        for line in p.stdout:
            last = json.loads(line)
            if progress and "progress" in last: progress(last["progress"])
            if cancelled and cancelled.is_set(): p.kill(); raise AppError(409, "cancelled", "中止しました")
        if p.wait() != 0: t.join(1); raise AppError(500, "render_failed", "レンダリングに失敗しました", "".join(err)[-800:])
        return last
    finally: timer.cancel(); p.kill() if p.poll() is None else None


def resolve(key: str) -> Path:
    if key.startswith("pack:"):
        from . import instruments
        return instruments.sample_path(*key[5:].split("/", 1))
    return media.asset_path(key)


def render_docs(doc: dict, outputs: list[dict], start=0, end: int | None = None, tail=0.0, progress=None, cancelled=None) -> dict:
    """outputs: [{path, tracks?, bypass_master?}] を48kHz float32 WAVで書く。"""
    need = _node({"cmd": "assets", "project": doc}); assets, missing, defs = {}, [], {}
    if need.get("definitions"):
        from . import instruments
        for i in need["definitions"]:
            try: defs[i] = instruments.definition(i)
            except AppError as e: missing.append(f"{i}: {e.message}")
        need = _node({"cmd": "assets", "project": doc, "definitions": defs})
    for k in need["assets"]:
        if "~" in k: continue   # 音程の編集や声質を変えた音は、元の素材からエンジンが作る
        try: assets[k] = str(resolve(k))
        except AppError as e: missing.append(f"{k}: {e.message}")
    r = _node({"cmd": "render", "project": doc, "definitions": defs, "assets": assets, "outputs": outputs, "start": start, **({} if end is None else {"end": end}), "tail": tail}, progress, cancelled)
    return {"frames": r["frames"], "missing_assets": sorted(set(missing) | {k for k in r.get("missing", []) if k not in assets})}


def render_doc(doc, out_path, start=0, end=None, tail=0.0) -> dict: return render_docs(doc, [{"path": str(out_path)}], start, end, tail)


def encode(src: Path, dst_base: Path, fmt: str, rate: int, kbps=320) -> tuple[Path, int, np.ndarray]:
    """float32 48kHz → 指定形式。長さは round(秒×rate) サンプルちょうどに揃える。返り値の配列は解析用の元信号。"""
    x, _ = sf.read(src, dtype="float32", always_2d=True); y, n = x, len(x)
    if rate != SR:
        n = round(len(x) * rate / SR); y = soxr.resample(x, SR, rate, quality="VHQ"); y = y[:n] if len(y) >= n else np.pad(y, ((0, n - len(y)), (0, 0)))
    if fmt in ("wav16", "wav24", "wav32f"):
        out = dst_base.with_suffix(".wav")
        if fmt == "wav16": y = np.clip(y + np.random.default_rng(0).triangular(-1, 0, 1, y.shape).astype(np.float32) / 32768, -1, 32767 / 32768)  # TPDFディザ
        elif fmt == "wav24": y = np.clip(y, -1, 1 - 2 ** -23)
        sf.write(out, y, rate, subtype={"wav16": "PCM_16", "wav24": "PCM_24", "wav32f": "FLOAT"}[fmt])
        with open(out, "r+b") as f: tags.wav(f)
    elif fmt == "flac": out = dst_base.with_suffix(".flac"); sf.write(out, np.clip(y, -1, 1 - 2 ** -23), rate, subtype="PCM_24"); tags.flac(out)
    else:
        if rate > 48000: raise bad("MP3は48kHzまでです")
        out = dst_base.with_suffix(".mp3"); tmp = dst_base.with_suffix(".tmp.wav"); sf.write(tmp, np.clip(y, -1, 1), rate, subtype="PCM_24")
        media.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(tmp), "-c:a", "libmp3lame", "-b:a", f"{kbps}k", *tags.MP3_ARGS, str(out)]); tmp.unlink()
    return out, n, x


def add_export(path: Path, filename: str, project_id="", info=None) -> dict:
    try: quota.spend(path.stat().st_size)
    except AppError: path.unlink(missing_ok=True); raise
    e = ExportRow(id=path.name.split(".")[0], project_id=project_id, filename=media.safe_name(filename), path=path.name, mime=MIME[path.suffix[1:]], info=info or {})
    with Session() as s: s.add(e); s.commit()
    return {"export_id": e.id, "url": f"/api/v1/exports/{e.id}", "filename": e.filename}


def rights_name(filename: str) -> str: return f"{Path(filename).stem[:100]}_copyrights.txt"


def add_rights(doc: dict, audio: str, s: int, e: int, o: dict, pid: str) -> dict:
    """音声と対になる「ファイル名_copyrights.txt」。メモ帳でも読めるようBOMを付ける。"""
    p = DATA / "exports" / f"{new_id('exp')}.txt"; p.write_text(rights.text(doc, audio, s, e, TempoMap(doc["tempo_map"]), o.get("track_ids"), o.get("copyright_holder")), encoding="utf-8-sig")
    return add_export(p, rights_name(audio), pid, {"kind": "copyrights"})


def frame_range(doc, range_: str, a, b) -> tuple[int, int]:
    tm = TempoMap(doc["tempo_map"]); fr = lambda t: round(tm.to_sec(t) * SR); end = project_end(doc)
    if range_ == "loop": s, e = fr(doc["loop"]["start"]), fr(doc["loop"]["end"])
    elif range_ == "custom": s, e = fr(a or 0), fr(end if b is None else b)
    else: s, e = 0, fr(end)
    if e <= s: raise bad("書き出す範囲が空です。クリップを追加するか範囲を指定してください")
    quota.short(e - s, RENDER_SEC, "書き出し")
    if e - s > SR * 7200: raise bad("書き出せるのは2時間までです")
    return s, e


def tail_seconds(doc) -> float:
    """残響とディレイの設定から余韻の長さを見積もる。"""
    t = 0.5
    for x in [*doc["tracks"].values(), *doc["clips"].values()]:
        for e in x.get("effects", {}).values():
            if e["bypass"]: continue
            if e["type"] == "reverb": t = max(t, e["params"].get("decay", 2) * 1.1)
            elif e["type"] == "delay": t = max(t, min(10, -3 / np.log10(max(.05, e["params"].get("feedback", .35))) * .4))
    for tr in doc["tracks"].values():
        t = max(t, min(5, ((tr["instrument"] or {}).get("params") or {}).get("release", 0) / 1000 + .3)) if (tr["instrument"] or {}).get("type") != "pack" else max(t, 2)
    return min(15.0, float(t))


def project_job(pid: str, o: dict, preview=False):
    _, doc = projects.load(pid); s, e = frame_range(doc, o["range"], o.get("start_tick"), o.get("end_tick"))
    if preview: e = min(e, s + SR * 30)
    quota.spend((e - s) * 8, False)
    tail = 0.0 if not o["include_tail"] else o["tail_sec"] if o.get("tail_sec") is not None else tail_seconds(doc)
    ids = o.get("track_ids")
    for i in ids or []:
        if i not in doc["tracks"]: raise bad(f"トラックがありません: {i}")
    def run(progress, cancelled):
        xid = new_id("exp"); tmp = DATA / "tmp" / f"{xid}.wav"
        try:
            r = render_docs(doc, [{"path": str(tmp), **({"tracks": ids} if ids else {})}], s, e, tail, lambda p: progress(p * .9), cancelled)
            rate = o.get("sample_rate") or doc["sample_rate"]; rate = min(rate, 48000) if o["format"] == "mp3" else rate
            out, n, x = encode(tmp, DATA / "exports" / xid, o["format"], rate); progress(.95); a = metrics(x)
            res = {**({"preview": True} if preview else {}), "duration_sec": round(n / rate, 6), "sample_rate": rate, "frames": n, "format": o["format"], "analysis": a, "missing_assets": r["missing_assets"]}
            x = add_export(out, f"{doc['name']}{' preview' if preview else ''}{out.suffix}", pid, res)
            return {**x, **res, **({} if preview else {"copyrights": add_rights(doc, x["filename"], s, e, o, pid)})}
        finally: tmp.unlink(missing_ok=True)
    return run


def listen(pid: str) -> dict:
    """スマホの再生画面で聴くMP3。曲が変わっていなければ前に作ったものを返し、変わっていれば作り直す(残すのは1曲に1つ)。返り値はJobと同じ形。"""
    rev, doc = projects.load(pid)
    def mine(s): return [e for e in s.scalars(select(ExportRow).where(ExportRow.project_id == pid, ExportRow.owner == who.uid())) if (e.info or {}).get("kind") == "listen"]
    with Session() as s:
        for e in mine(s):
            if e.info["revision"] == rev and (DATA / "exports" / e.path).is_file(): return {"id": None, "project_id": pid, "kind": "listen", "status": "done", "progress": 1.0, "result": {"export_id": e.id, "url": f"/api/v1/exports/{e.id}", "filename": e.filename, **e.info}, "error": None}
        for j in s.scalars(select(JobRow).where(JobRow.project_id == pid, JobRow.owner == who.uid(), JobRow.kind == "listen", JobRow.status.in_(["queued", "running"]))):
            if j.params.get("revision") == rev: return jobs.to_dict(j)
    a, b = frame_range(doc, "project", None, None); quota.spend((b - a) * 8, False)
    def run(progress, cancelled):
        xid = new_id("exp"); tmp = DATA / "tmp" / f"{xid}.wav"
        try:
            r = render_docs(doc, [{"path": str(tmp)}], a, b, tail_seconds(doc), lambda p: progress(p * .95), cancelled); rate = min(doc["sample_rate"], 48000)
            out, n, _ = encode(tmp, DATA / "exports" / xid, "mp3", rate, 192); info = {"kind": "listen", "revision": rev, "duration_sec": round(n / rate, 6), "missing_assets": r["missing_assets"]}
            x = add_export(out, f"{doc['name']}{out.suffix}", pid, info)
            with Session() as s:
                old = [e for e in mine(s) if e.id != x["export_id"]]; paths = [e.path for e in old]
                for e in old: s.delete(e)
                s.commit()
            for p in paths: (DATA / "exports" / p).unlink(missing_ok=True)
            quota.forget(); return {**x, **info}
        finally: tmp.unlink(missing_ok=True)
    return jobs.submit("listen", run, pid, {"revision": rev})


def stems_job(pid: str, o: dict):
    import zipfile
    _, doc = projects.load(pid); s, e = frame_range(doc, o["range"], o.get("start_tick"), o.get("end_tick")); tail = tail_seconds(doc) if o["include_tail"] else 0
    has = {c["track_id"] for c in doc["clips"].values()} | {t["midi_out"] for i, t in doc["tracks"].items() if t["midi_out"]}
    ids = o.get("track_ids") or [i for i, t in projects.ordered(doc["tracks"]) if i in has and t["type"] != "midi"]
    if not ids: raise bad("書き出すトラックがありません")
    ids = list(dict.fromkeys(ids))
    for i in ids:
        if i not in doc["tracks"]: raise bad(f"トラックがありません: {i}")
    quota.spend((e - s) * 8 * len(ids), False)   # 作業用のファイルが、トラックの数だけできる
    def run(progress, cancelled):
        xid = new_id("exp"); tmp = [DATA / "tmp" / f"{xid}_{k}.wav" for k in range(len(ids))]; made = []
        try:
            r = render_docs(doc, [{"path": str(p), "tracks": [i], "bypass_master": not o["include_master_fx"]} for p, i in zip(tmp, ids)], s, e, tail, lambda p: progress(p * .8), cancelled)
            z = DATA / "exports" / f"{xid}.zip"; stems = []; rate = o.get("sample_rate") or doc["sample_rate"]
            with zipfile.ZipFile(z, "w", zipfile.ZIP_STORED) as f:
                for k, (p, i) in enumerate(zip(tmp, ids)):
                    out, n, x = encode(p, DATA / "tmp" / f"{xid}_{k}_enc", o["format"], rate); made.append(out); progress(.8 + .19 * (k + 1) / len(ids)); name = f"{k + 1:02d}_{media.safe_name(doc['tracks'][i]['name'])}{out.suffix}"; f.write(out, name)
                    stems.append({"track_id": i, "file": name, "frames": n, "peak_dbfs": metrics(x, False)["peak_dbfs"]})
                name = media.safe_name(f"{doc['name']} stems.zip"); f.writestr(rights_name(name), rights.text(doc, name, s, e, TempoMap(doc["tempo_map"]), ids, o.get("copyright_holder")).encode("utf-8-sig"))
            return {**add_export(z, f"{doc['name']} stems.zip", pid), "stems": stems, "sample_rate": rate, "missing_assets": r["missing_assets"]}
        finally:
            for p in tmp + made: p.unlink(missing_ok=True)
    return run
