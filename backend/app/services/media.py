"""素材の取り込み・派生・波形ピーク。外部コマンドは必ず引数配列で起動する。"""
import json
import os
import re
import shutil
import subprocess
import threading
from pathlib import Path

import numpy as np
import soundfile as sf

from .. import who
from ..config import DATA, FFMPEG_TIMEOUT, IMPORT_DIR, LONG_SEC, MAX_DURATION, SR
from ..errors import AppError, bad, not_found
from ..models import MediaRow, Session, new_id
from . import quota

FORMATS = "wav,w64,mp3,flac,aac,ogg,aiff,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi"
# プレイリスト経由で別ファイルやネットワークを読ませない
SAFE_INPUT = ["-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS]
PEAK_SPP = 256
_locks: dict[str, threading.Lock] = {}
_guard = threading.Lock()
_heavy = threading.Semaphore(3)


def lock_for(key: str) -> threading.Lock:
    with _guard:
        return _locks.setdefault(key, threading.Lock())


def run(args: list[str], timeout=FFMPEG_TIMEOUT, **kw) -> subprocess.CompletedProcess:
    with _heavy:
        try:
            return subprocess.run(args, capture_output=True, timeout=timeout, check=True, stdin=subprocess.DEVNULL, **kw)
        except subprocess.TimeoutExpired:
            raise AppError(504, "timeout", f"{args[0]} の処理が制限時間を超えました")
        except subprocess.CalledProcessError as e:
            raise bad(f"{args[0]} が失敗しました", e.stderr.decode("utf-8", "replace")[-600:])


def safe_name(name: str) -> str:
    """表示名。制御文字とパス区切りを除く(ファイルパスには使わない)。"""
    n = re.sub(r"[\x00-\x1f\x7f/\\]", "_", name or "").strip()[:120]
    return n or "untitled"


def probe(path: Path) -> dict:
    r = run(["ffprobe", "-v", "error", *SAFE_INPUT, "-show_format", "-show_streams", "-of", "json", str(path)], timeout=60)
    d = json.loads(r.stdout or b"{}")
    audio = [s for s in d.get("streams", []) if s.get("codec_type") == "audio"]
    video = [s for s in d.get("streams", []) if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")]
    if not audio:
        raise bad("音声ストリームがありません")
    dur = float(d.get("format", {}).get("duration") or 0)
    if dur > MAX_DURATION:
        raise bad(f"長すぎます({dur:.0f}秒)。上限は{MAX_DURATION:.0f}秒です")
    return {
        "format": d.get("format", {}).get("format_name", ""), "duration": dur, "has_video": bool(video),
        "video": {"codec": video[0].get("codec_name"), "width": video[0].get("width"), "height": video[0].get("height")} if video else None,
        "audio_streams": [{"index": i, "codec": s.get("codec_name"), "channels": s.get("channels"), "sample_rate": int(s.get("sample_rate") or 0),
                           "language": s.get("tags", {}).get("language"), "title": safe_name(s.get("tags", {}).get("title", "")) if s.get("tags", {}).get("title") else None} for i, s in enumerate(audio)],
    }


def wav_path(mid: str) -> Path:
    return DATA / "media" / f"{mid}.wav"


def write_wav(path: Path, x: np.ndarray):
    tmp = path.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
    sf.write(tmp, x, SR, format="WAV", subtype="FLOAT")
    os.replace(tmp, path)


def build_peaks(mid: str) -> float:
    """256サンプルごとのmin/maxをint16で保存し、全体ピークを返す。"""
    out, peak = [], 0.0
    with sf.SoundFile(wav_path(mid)) as f:
        for b in f.blocks(PEAK_SPP * 4096, dtype="float32", always_2d=True):
            peak = max(peak, float(np.abs(b).max(initial=0)))
            n = -(-len(b) // PEAK_SPP)
            p = np.pad(b, ((0, n * PEAK_SPP - len(b)), (0, 0)), mode="edge").reshape(n, PEAK_SPP, -1)
            out.append(np.stack([p.min(1), p.max(1)], -1))
    a = np.concatenate(out) if out else np.zeros((0, 1, 2))
    (DATA / "media" / f"{mid}.pk").write_bytes((np.clip(a, -1, 1) * 32767).astype("<i2").tobytes())
    return peak


def register(mid: str, name: str, kind: str, original="", src_sr=SR, info=None, owner: str | None = None) -> MediaRow:
    i = sf.info(wav_path(mid))
    try:
        if i.frames < 1: raise bad("音声データが空です")
        quota.spend(wav_path(mid).stat().st_size)
    except AppError: wav_path(mid).unlink(missing_ok=True); raise
    row = MediaRow(id=mid, name=safe_name(name), kind=kind, original=original, frames=i.frames, channels=i.channels,
                   source_sample_rate=src_sr, peak=build_peaks(mid), info=info or {}, owner=who.uid() if owner is None else owner)
    with Session() as s:
        s.add(row); s.commit()
    from ..websocket.hub import hub
    hub.broadcast_user(row.owner, {"type": "media", "media": to_dict(row)})
    return row


def convert_wav(src: Path, name: str, kind: str) -> MediaRow:
    """48kHzのWAVを、少しずつ読んで内部の形式に直す。小さなファイルが、広げると巨大になることがある。"""
    try: i = sf.info(src)
    except sf.LibsndfileError: raise bad("素材の形式が不正です")
    if i.samplerate != SR or i.channels > 2 or i.frames > MAX_DURATION * SR: raise bad("素材の形式が不正です")
    quota.spend(i.frames * i.channels * 4, False); mid = new_id("med")
    try:
        with sf.SoundFile(src) as f, sf.SoundFile(wav_path(mid), "w", SR, i.channels, "FLOAT", format="WAV") as o:
            for b in f.blocks(1 << 18, dtype="float32", always_2d=True): o.write(b)
        return register(mid, name, kind)
    except Exception: wav_path(mid).unlink(missing_ok=True); raise


def from_array(x: np.ndarray, name: str, kind="sample", info=None, owner: str | None = None) -> MediaRow:
    mid = new_id("med")
    write_wav(wav_path(mid), x.astype(np.float32))
    return register(mid, name, kind, info=info, owner=owner)


def import_file(src: Path, name: str, stream=0, move=False) -> MediaRow:
    info = probe(src)
    if not 0 <= stream < len(info["audio_streams"]):
        raise bad("指定した音声ストリームがありません", info["audio_streams"])
    mid = new_id("med")
    ext = Path(name).suffix.lower()
    orig = DATA / "originals" / f"{mid}{ext if re.fullmatch(r'\.[a-z0-9]{1,5}', ext) else ''}"
    (shutil.move if move else shutil.copyfile)(str(src), orig)
    try:
        decode(orig, mid, stream, info)
        return register(mid, Path(name).stem or name, "video" if info["has_video"] else "audio", orig.name, info["audio_streams"][stream]["sample_rate"], {**info, "stream": stream})
    except Exception:
        orig.unlink(missing_ok=True); wav_path(mid).unlink(missing_ok=True)
        raise


def decode(src: Path, mid: str, stream: int, info: dict):
    ch = min(2, info["audio_streams"][stream]["channels"] or 2)
    run(["ffmpeg", "-nostdin", "-v", "error", "-y", *SAFE_INPUT, "-i", str(src), "-map", f"0:a:{stream}", "-vn", "-map_metadata", "-1", "-bitexact",
         "-t", str(MAX_DURATION), "-ac", str(ch), "-ar", str(SR), "-c:a", "pcm_f32le", "-f", "wav", str(wav_path(mid))])


def import_local(rel: str, stream=0) -> MediaRow:
    who.need_admin("サーバーのフォルダからの取り込み")
    root = IMPORT_DIR.resolve()
    p = (root / rel).resolve()
    if not p.is_relative_to(root) or not p.is_file():
        raise bad("インポート用フォルダ(data/import)内のファイルを相対パスで指定してください")
    return import_file(p, p.name, stream)


def get(mid: str) -> MediaRow:
    """素材を読む時は、必ずここで持ち主を確かめる。"""
    with Session() as s:
        if (r := s.get(MediaRow, mid)) and who.can_read(r.owner):
            return r
    raise not_found("素材", mid)


def to_dict(r: MediaRow) -> dict:
    return {"id": r.id, "name": r.name, "kind": r.kind, "frames": r.frames, "duration_sec": round(r.frames / SR, 6), "channels": r.channels, "sample_rate": SR,
            "source_sample_rate": r.source_sample_rate, "peak_dbfs": round(float(20 * np.log10(r.peak)), 2) if r.peak > 0 else None,
            "has_video": bool(r.info.get("has_video")), "audio_streams": r.info.get("audio_streams"), "stream": r.info.get("stream"), "source": r.info.get("source"), "device": r.info.get("device"), "practice": r.info.get("practice"), "vocal": r.info.get("vocal"), "created_at": r.created_at}


def read(mid: str, start=0, end: int | None = None) -> np.ndarray:
    """[frames, channels] のfloat32。"""
    r = get(mid)
    start = max(0, int(start)); end = r.frames if end is None else min(r.frames, int(end))
    if end <= start:
        raise bad("範囲が空です")
    quota.short(end - start, LONG_SEC, "この処理")
    x, _ = sf.read(wav_path(mid), start=start, stop=end, dtype="float32", always_2d=True)
    return x


def derived(mid: str, stretch=1.0, pitch=0.0) -> Path:
    """Rubber Bandでストレッチ/ピッチ変更した派生ファイル。結果はキャッシュする。"""
    stretch, pitch = round(float(stretch), 5), round(float(pitch), 3)
    if stretch == 1 and pitch == 0:
        get(mid); return wav_path(mid)
    if not (0.1 <= stretch <= 10 and -60 <= pitch <= 60):
        raise bad("stretchは0.1〜10、pitchは-60〜60の範囲です")
    r = get(mid); quota.short(r.frames * max(1, stretch), LONG_SEC, "伸縮と音程の変更")
    out = DATA / "cache" / f"{mid}_{stretch}_{pitch}.wav"
    with lock_for(out.name):
        if out.exists():
            os.utime(out); return out
        tmp = out.with_suffix(".rb.wav")
        try:
            run(["rubberband", "-q", "--fine", "-t", str(stretch), "-p", str(pitch), str(wav_path(mid)), str(tmp)])
            x, _ = sf.read(tmp, dtype="float32", always_2d=True)
        finally: tmp.unlink(missing_ok=True)
        n = round(r.frames * stretch)
        write_wav(out, x[:n] if len(x) >= n else np.pad(x, ((0, n - len(x)), (0, 0))))
        prune_cache()
    return out


def prune_cache(limit=8 * 1024**3):
    files = sorted((p for p in (DATA / "cache").glob("*.wav") if not p.name.endswith(".rb.wav")), key=lambda p: p.stat().st_mtime)
    total = sum(p.stat().st_size for p in files)
    for p in files[:-20]:
        if total <= limit:
            break
        total -= p.stat().st_size; p.unlink(missing_ok=True)


def asset_path(key: str) -> Path:
    """エンジンの素材キー "id" または "id|stretch|pitch" をファイルに解決する。"""
    p = key.split("|")
    return derived(p[0], *(map(float, p[1:]))) if len(p) == 3 else derived(p[0])


def waveform(mid: str, start: int, end: int | None, points: int) -> dict:
    r = get(mid)
    end = min(r.frames, end or r.frames); start = max(0, min(start, end - 1)); points = max(1, min(points, 8000, end - start))
    edges = np.linspace(start, end, points + 1).astype(np.int64)
    if (end - start) / points >= PEAK_SPP * 2:
        a = np.fromfile(DATA / "media" / f"{mid}.pk", dtype="<i2").reshape(-1, r.channels, 2) / 32767
        e = np.minimum(edges[:-1] // PEAK_SPP, len(a) - 1)
        lo, hi = np.minimum.reduceat(a[:, :, 0], e, axis=0), np.maximum.reduceat(a[:, :, 1], e, axis=0)
    else:
        x = read(mid, start, end); e = np.minimum(edges[:-1] - start, len(x) - 1)
        lo, hi = np.minimum.reduceat(x, e, axis=0), np.maximum.reduceat(x, e, axis=0)
    return {"media_id": mid, "start_frame": start, "end_frame": end, "points": points, "channels": [{"min": np.round(lo[:, c], 5).tolist(), "max": np.round(hi[:, c], 5).tolist()} for c in range(r.channels)]}


def slice_media(mid: str, start: int, end: int, name: str | None) -> MediaRow:
    x = read(mid, start, end); r = get(mid)
    return from_array(x, name or f"{r.name} [{start / SR:.2f}-{end / SR:.2f}s]", "sample", {"source": {"media_id": mid, "start_frame": start, "end_frame": start + len(x)}})


def in_use(mid: str, owner: str) -> list[str]:
    """使っている自分のプロジェクト。他人の文書に同じIDが書かれていても、数えないし知らせない。"""
    from sqlalchemy import func, select
    from ..models import ProjectRow, SnapshotRow
    with Session() as s:
        n = mid.encode()
        a = s.scalars(select(ProjectRow.id).where(ProjectRow.owner == owner if owner else True, func.instr(ProjectRow.doc, n) > 0)).all()
        b = s.scalars(select(SnapshotRow.project_id).join(ProjectRow, ProjectRow.id == SnapshotRow.project_id).where(ProjectRow.owner == owner if owner else True, func.instr(SnapshotRow.doc, n) > 0)).all()
    return sorted(set(a) | set(b))


def delete(mid: str):
    r = get(mid)
    if r.owner != who.uid(): who.need_admin("共有の教材の削除")
    if used := in_use(mid, r.owner):
        raise AppError(409, "in_use", "プロジェクトまたはスナップショットで使用中の素材は削除できません", used)
    with Session() as s:
        s.delete(s.get(MediaRow, mid)); s.commit()
    remove_files(r)
    quota.forget()


def remove_files(r: MediaRow):
    mid = r.id; wav_path(mid).unlink(missing_ok=True); (DATA / "media" / f"{mid}.pk").unlink(missing_ok=True)
    if r.original:
        (DATA / "originals" / r.original).unlink(missing_ok=True)
    (DATA / "derived" / f"{mid}.voice.json").unlink(missing_ok=True)   # 声の解析
    for p in (DATA / "cache").glob(f"{mid}_*"):
        p.unlink(missing_ok=True)
