"""第30章の音源パック: 一覧・導入・定義・試聴。電子音源は常に使え、録音音源は導入後に使える。"""
import fcntl
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import threading
from contextlib import contextmanager
from pathlib import Path

from .. import who
from ..config import DATA, IMPORT_DIR, SPEC_PATH, SR
from ..errors import AppError, bad, not_found
from . import sfz

PACKS: dict[str, dict] = json.loads(SPEC_PATH.with_name("instruments.json").read_text(encoding="utf-8"))
ROOT = DATA / "instruments"
MAX_UNPACKED, MAX_FILES = 1024**3, 5000
_defs: dict[str, tuple[float, dict]] = {}
_conv = threading.Lock()


def get_pack(i: str) -> dict:
    if i not in PACKS: raise not_found("音源", i)
    return PACKS[i]


def home(i: str) -> Path: return ROOT / i
def _write(p: Path, d: dict): t = p.with_name(p.name + f".{os.getpid()}.tmp"); t.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8"); os.replace(t, p)


# ---- 導入状態 ----
@contextmanager
def _lock(i: str):
    """プロセスをまたぐ排他。初期化コンテナとbackendが同時に導入しないようにする。"""
    ROOT.mkdir(parents=True, exist_ok=True)
    with open(ROOT / f"{i}.lock", "w") as f:
        try: fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise AppError(409, "installing", "この音源は導入中です")
        yield


def _busy(i: str) -> bool:
    if not (ROOT / f"{i}.lock").exists(): return False
    try:
        with _lock(i): return False
    except AppError: return True


def status(i: str) -> dict:
    d = get_pack(i)
    if d["kind"] != "sampled": return {"status": "ready", "message": None}
    if _busy(i): return {"status": "installing", "message": "音源を取得しています"}
    if (home(i) / "definition.json").exists(): return {"status": "ready", "message": None}
    how = f"「{d['name_ja']}」は未導入です。音源ブラウザまたは POST /api/v1/instruments/{i}/install で導入できます。オフラインの場合は {d['manifest']['filename']} を data/import に置き、archive に指定してください。"
    p = ROOT / f"{i}.state.json"
    if p.exists() and (s := json.loads(p.read_text(encoding="utf-8"))).get("status") == "error": return {"status": "error", "message": f"前回の導入に失敗しました: {s['message']} {how}"}
    return {"status": "not_installed", "message": how}


def definition(i: str) -> dict:
    d = get_pack(i)
    if d["kind"] != "sampled": return d
    p = home(i) / "definition.json"
    if not p.exists(): raise AppError(409, "instrument_not_installed", status(i)["message"], {"instrument_id": i, "name": d["name_ja"]})
    m = p.stat().st_mtime
    if i not in _defs or _defs[i][0] != m: _defs[i] = (m, json.loads(p.read_text(encoding="utf-8")))
    x = _defs[i][1]
    return {**d, "zones": x["zones"], "files": {k: {"frames": f["frames"]} for k, f in x["files"].items()}}


def sample_path(i: str, file_id: str) -> Path:
    """内部PCM(48kHz float32 WAV)。最初に使われたときに変換し、以後はキャッシュを返す。"""
    import soundfile as sf
    import soxr
    definition(i)
    if i not in _defs: raise not_found("録音ファイル", file_id)
    f = _defs[i][1]["files"].get(file_id)
    if not f: raise not_found("録音ファイル", file_id)
    out = home(i) / "pcm" / f"{file_id}.wav"
    if out.exists(): return out
    with _conv:
        if out.exists(): return out
        x, sr = sf.read(home(i) / "src" / f["source_path"], dtype="float32", always_2d=True)
        if sr != SR: x = soxr.resample(x, sr, SR, quality="VHQ")
        out.parent.mkdir(exist_ok=True); t = out.with_suffix(f".{os.getpid()}.tmp"); sf.write(t, x[:f["frames"]], SR, format="WAV", subtype="FLOAT"); os.replace(t, out)
    return out


# ---- 導入 ----
def _sha(p: Path) -> str:
    with open(p, "rb") as f: return hashlib.file_digest(f, "sha256").hexdigest()


def _download(m: dict, dst: Path, progress, client=None):
    import httpx
    part = dst.with_name(dst.name + ".part"); limit = m["size"] + 1024; n = 0
    with (client or httpx).stream("GET", m["url"], follow_redirects=True, timeout=httpx.Timeout(30, read=60)) as r, open(part, "wb") as f:
        r.raise_for_status()
        for b in r.iter_bytes(1 << 18):
            n += len(b)
            if n > limit: raise bad("配布ファイルのサイズがマニフェストと違います")
            f.write(b); progress(.7 * n / m["size"])
    os.replace(part, dst)


def _fetch(m: dict, dst: Path, local: Path | None, progress):
    """アーカイブの無い配布元用。版を固定したURL(または手元のフォルダ)から、マニフェストにあるファイルだけを取り、1つずつサイズとSHA-256を照合する。"""
    import httpx
    from urllib.parse import quote
    done = 0
    with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(30, read=60)) as c:
        for rel, size, sha in m["files"]:
            out = (dst / rel).resolve()
            if not out.is_relative_to(dst.resolve()): raise bad("マニフェストのパスが不正です", rel)
            out.parent.mkdir(parents=True, exist_ok=True)
            if local:
                src = (local / rel).resolve()
                if not src.is_relative_to(local) or not src.is_file(): raise bad("フォルダに必要なファイルがありません", rel)
                if src.stat().st_size == size: shutil.copyfile(src, out)
            else:
                for k in range(4):  # 小さなファイルを数十個取るので、途中の切断は取り直す
                    try: _download({"url": m["url"] + quote(rel), "size": size}, out, lambda p: progress(.7 * (done + p / .7 * size) / m["size"]), c); break
                    except httpx.HTTPError as e:
                        if k == 3 or isinstance(e, httpx.HTTPStatusError) and e.response.status_code < 500 and e.response.status_code != 429: raise
                        time.sleep(2 ** k)
            if not out.is_file() or (h := _sha(out)) != sha: raise bad("ファイルのサイズまたはSHA-256がマニフェストと一致しません", {"file": rel, "expected": sha})
            done += size; progress(.7 * done / m["size"])


def extract(archive: Path, dst: Path):
    """展開前に全項目を検査する。展開先の外・リンク・特殊ファイル・過大なサイズは拒否。"""
    run = lambda *a: subprocess.run(["bsdtar", *a], capture_output=True, timeout=300, stdin=subprocess.DEVNULL, env={"LC_ALL": "C.UTF-8", "PATH": os.environ["PATH"]})
    names, long = run("-tf", str(archive)), run("-tvf", str(archive))
    if names.returncode or long.returncode: raise bad("アーカイブを読めません", names.stderr.decode("utf-8", "replace")[-300:])
    ns, ls = names.stdout.decode("utf-8", "replace").splitlines(), long.stdout.decode("utf-8", "replace").splitlines()
    if not ns or len(ns) > MAX_FILES: raise bad("アーカイブのファイル数が不正です")
    for n in ns:
        if n.startswith(("/", "\\")) or ".." in re.split(r"[/\\]", n) or re.match(r"^[A-Za-z]:", n) or "\0" in n: raise bad("アーカイブに展開先の外を指すパスが含まれています", n[:200])
    if any(x[0] not in "-d" for x in ls if x): raise bad("アーカイブにリンクまたは特殊ファイルが含まれています")
    if sum(int(x.split()[4]) for x in ls if x) > MAX_UNPACKED: raise bad("展開後のサイズが上限を超えています")
    r = run("-xf", str(archive), "-C", str(dst), "--no-same-owner", "--no-same-permissions")
    if r.returncode: raise bad("アーカイブの展開に失敗しました", r.stderr.decode("utf-8", "replace")[-300:])
    root = dst.resolve()
    for p in dst.rglob("*"):
        if p.is_symlink() or not p.resolve().is_relative_to(root): raise bad("展開結果が不正です")


def _verified(i: str, m: dict) -> bool:
    p = home(i) / "definition.json"
    if not p.exists(): return False
    d = json.loads(p.read_text(encoding="utf-8"))
    return d.get("sha256") == m["sha256"] and all((f := home(i) / "src" / x["source_path"]).is_file() and f.stat().st_size == x["size"] for x in d["files"].values())


def install(i: str, archive: str | None = None, progress=lambda p: None, force=False) -> dict:
    """公式配布物(またはdata/import内の同じファイル)を検証し、内部ゾーン定義に変換する。"""
    import soundfile as sf
    d = get_pack(i)
    if d["kind"] != "sampled": raise bad("この音源は導入不要です")
    m = d["manifest"]
    with _lock(i):
        if not force and not archive and _verified(i, m): return {"instrument_id": i, "status": "ready", "reused": True, "report": json.loads((home(i) / "definition.json").read_text(encoding="utf-8"))["report"]}
        tmp = Path(tempfile.mkdtemp(prefix=f"{i}.", dir=ROOT))
        try:
            out = tmp / "new"; (out / "src").mkdir(parents=True)
            if archive:
                src = (IMPORT_DIR.resolve() / archive).resolve()
                if not src.is_relative_to(IMPORT_DIR.resolve()) or not (src.is_dir() if "files" in m else src.is_file()): raise bad(f"data/import 内の{'フォルダ' if 'files' in m else 'ファイル'}を相対パスで指定してください")
            elif "files" in m: src = None
            else:
                src = tmp / "archive"; _download(m, src, progress)
            if "files" in m:
                _fetch(m, out / "src", src, progress); h = m["sha256"]  # 全ファイルを個別に照合済み
                for name, (rel, a, b, ch) in m.get("cuts", {}).items():  # 演奏の録音から、1音ずつ切り出す
                    x, sr = sf.read(out / "src" / rel, start=a, stop=b, dtype="float32", always_2d=True)
                    if len(x) != b - a: raise bad("録音の長さがマニフェストと一致しません", name)
                    sf.write(out / "src" / name, x[:, ch], sr, subtype="FLOAT")
            else:
                progress(.72)
                if (h := _sha(src)) != m["sha256"]: raise bad("SHA-256がマニフェストと一致しません", {"expected": m["sha256"], "actual": h})
                extract(src, out / "src")
            if "sfz_text" in m: (out / "src" / m["sfz"]).write_text(m["sfz_text"], encoding="utf-8")  # 配布物にSFZが無い(または使えない)音源は、こちらで作った割り当てを使う
            progress(.85)
            def probe(f): x = sf.info(f); return x.frames, x.samplerate
            maps, r = [], None
            for s in m.get("sources") or [{"sfz": m["sfz"]}]:  # 複数のSFZは、鍵盤で分けて1つにまとめる
                found = [p for p in (out / "src").rglob("*.sfz") if p.name == s["sfz"]]
                if len(found) != 1: raise bad(f"SFZが見つかりません: {s['sfz']}")
                maps += found; q = sfz.convert(found[0], probe, (s.get("key_low", 0), s.get("key_high", 127)))
                r = sfz.merge(r, q) if r else q
            if not r["report"]["ok"]: raise bad("SFZに未対応の命令または欠損ファイルがあるため、導入を完了できません", {k: r["report"][k] for k in ("unsupported", "missing_files")})
            for f in r["files"].values(): f["source_path"] = str((maps[0].parent / f.pop("source")).relative_to(out / "src"))
            if d["playable"] == "pads":
                by = {p["sfz_key"]: p["id"] for p in d["pads"]}
                for z in r["zones"]: z["pad"] = by.get(z["key_low"]) if z["key_low"] == z["key_high"] else None
                if lost := sorted({z["key_low"] for z in r["zones"] if not z["pad"]} | (by.keys() - {z["key_low"] for z in r["zones"]})): raise bad("パッドに対応しない鍵盤があります", lost)
            for z in r["zones"]: z.update(d.get("fix", {}).get(z["file"], {}))
            for z in r["zones"]: z["tune"] += d.get("retune", {}).get(str(z["root"] % 12), 0)
            if d.get("range"):  # 録音の無い端の鍵盤は、一番近い録音で補う
                lo, hi = min(z["key_low"] for z in r["zones"]), max(z["key_high"] for z in r["zones"])
                for z in r["zones"]:
                    if z["key_low"] == lo: z["key_low"] = min(lo, d["range"][0])
                    if z["key_high"] == hi: z["key_high"] = max(hi, d["range"][1])
            _write(out / "definition.json", {**r, "sha256": h, "version": m["version"], "installed_at": time.time(), "source": "local" if archive else m["url"]})
            if home(i).exists(): shutil.rmtree(home(i))
            os.replace(out, home(i)); _defs.pop(i, None)
            _write(ROOT / f"{i}.state.json", {"status": "ready", "message": None, "at": time.time()}); progress(1)
            return {"instrument_id": i, "status": "ready", "reused": False, "report": r["report"]}
        except Exception as e:
            msg = (e.message + (f" {e.details}" if e.details else "")) if isinstance(e, AppError) else f"取得できませんでした ({type(e).__name__})"
            _write(ROOT / f"{i}.state.json", {"status": "error", "message": msg[:500], "at": time.time()})
            if isinstance(e, AppError): raise
            logging.warning("instrument install failed: %r", e); raise AppError(502, "install_failed", msg)
        finally: shutil.rmtree(tmp, ignore_errors=True)


def install_job(i: str, archive: str | None = None) -> dict:
    from . import jobs
    who.need_admin("音源の導入")
    if get_pack(i)["kind"] != "sampled": raise bad("この音源は導入不要です")
    def go(progress, _c):
        from ..websocket.hub import hub
        try: return install(i, archive, progress)
        finally: hub.broadcast_all({"type": "instruments", "instrument_id": i})
    return jobs.submit("install_instrument", go, params={"instrument_id": i})


# ---- 一覧 ----
def _user(row) -> dict:
    b = PACKS.get(row.kind[5:], {})
    return {**{k: b.get(k) for k in ("kind", "playable", "version", "license")}, "id": f"user:{row.id}", "name": row.name, "name_ja": row.name, "category": "user", "tags": ["my", "自作", *b.get("tags", [])], "base_instrument_id": row.kind[5:], **(status(b["id"]) if b else {"status": "error", "message": "元の音源が見つかりません"})}


def _rows(kind: str):
    from sqlalchemy import select
    from ..models import PresetRow, Session
    with Session() as s: return s.scalars(select(PresetRow).where(PresetRow.owner == who.uid(), PresetRow.kind.like(kind))).all()


def _kana(s: str) -> str: return "".join(chr(ord(c) + 96) if "ぁ" <= c <= "ゖ" else c for c in s.lower())


def listing(category: str | None = None, query: str | None = None) -> list[dict]:
    fav = {r.name for r in _rows("favorite")}
    out = [{**{k: d[k] for k in ("id", "name", "name_ja", "category", "tags", "kind", "playable", "version", "license")}, **status(d["id"])} for d in PACKS.values()] + [_user(r) for r in _rows("pack:%")]
    q = _kana(query or "").split()
    return [{**d, "favorite": d["id"] in fav} for d in out if (not category or d["category"] == category) and all(any(w in _kana(t) for t in (d["id"], d["name"], d["name_ja"], *d["tags"])) for w in q)]


def resolve(i: str) -> tuple[dict, dict]:
    """音源ID(またはuser:プリセットID)を、パック定義と保存済み設定に解決する。"""
    if not i.startswith("user:"): return get_pack(i), {}
    row = next((r for r in _rows("pack:%") if r.id == i[5:]), None)
    if not row or row.kind[5:] not in PACKS: raise not_found("音源", i)
    return PACKS[row.kind[5:]], row.data


def public_params(d: dict) -> dict: return {k: {a: b for a, b in p.items() if a != "bind"} for k, p in d["params"].items()}
def public_pads(d: dict) -> list: return [{k: p[k] for k in ("id", "name", "name_ja", "note", "chokes") if k in p} for p in d.get("pads", [])]


def detail(i: str) -> dict:
    d, saved = resolve(i); base = next(x for x in listing() if x["id"] == i); prm = public_params(d); rep = home(d["id"]) / "definition.json"
    man = {k: v for k, v in d["manifest"].items() if k not in ("files", "sfz_text", "cuts")} if d.get("manifest") else None  # ファイルごとの照合値は多いので返さない
    return {**base, "params": prm, "defaults": {**{k: p["default"] for k, p in prm.items()}, **(saved.get("params") or {})}, "macros": [{"id": m, **{k: prm[m][k] for k in ("label", "label_ja", "min", "max", "default", "unit")}} for m in d["macros"]],
            "pads": public_pads(d), "range": d.get("range"), "manifest": man, "report": json.loads(rep.read_text(encoding="utf-8"))["report"] if rep.exists() else None, "saved": saved or None}


def set_favorite(i: str, on: bool):
    from ..models import PresetRow, Session, new_id
    resolve(i)
    with Session() as s:
        s.query(PresetRow).filter(PresetRow.owner == who.uid(), PresetRow.kind == "favorite", PresetRow.name == i).delete()
        if on: s.add(PresetRow(id=new_id("pre"), kind="favorite", name=i, data={}))
        s.commit()
    return {"id": i, "favorite": on}


# ---- 演奏 ----
def velocity(strength: float) -> int: return round(1 + 126 * strength)


def note_number(n) -> int:
    if isinstance(n, int): v = n
    else:
        try: v = sfz.note(n)
        except ValueError: raise bad("音名は C4 や F#3、またはMIDI番号で指定してください", {"value": n})
    if not 0 <= v <= 127: raise bad("音域(0〜127)の外です", {"value": n})
    return v


def pad_note(d: dict, pad_id: str) -> int:
    for p in d.get("pads", []):
        if p["id"] == pad_id: return p["note"]
    raise bad(f"パッドがありません: {pad_id}", {"available": [p["id"] for p in d.get("pads", [])]})


def preview(i: str, note=None, pad_id=None, strength=.75, duration_ms=500, params=None, seed=None, dry=False) -> dict:
    """本番と同じエンジンで1音をレンダリングする。同じ条件なら前回のファイルを返す。"""
    import numpy as np
    import soundfile as sf
    from ..dsp.analysis import metrics
    from ..models import ExportRow, Session
    from . import render
    from .commands import check
    from .projects import new_track
    d, saved = resolve(i); definition(d["id"]); prm = {**{k: p["default"] for k, p in d["params"].items()}, **(saved.get("params") or {}), **check(d["params"], params or {})}
    if d["playable"] == "pads": n = pad_note(d, pad_id or d["pads"][0]["id"]) if note is None else note_number(note)
    else: n = note_number(note if note is not None else d["preview_note"] if "preview_note" in d else 36 if re.search("sub|bass", d["id"]) else 72 if d["id"].startswith(("chip", "kawaii")) else 60)
    sd = seed if seed is not None else saved.get("seed", 1); vel = velocity(strength)
    key = hashlib.sha256(json.dumps([d, prm, sd, dry, n, vel, duration_ms, saved.get("pads"), 2, *([] if who.uid() == who.LOCAL else [who.uid()])], sort_keys=True).encode()).hexdigest()[:20]; path = DATA / "exports" / f"exp_pv{key}.wav"
    with Session() as s: row = s.get(ExportRow, f"exp_pv{key}")
    if row and path.exists(): return {"url": f"/api/v1/exports/{row.id}", "export_id": row.id, "note": n, "velocity": vel, "analysis": row.info.get("analysis"), "cached": True}
    path.unlink(missing_ok=True)
    ticks = duration_ms * 1.92  # 120BPM
    inst = {"type": "pack", "instrument_id": d["id"], "version": d["version"], "params": prm, "seed": sd, "dry": dry, "pads": saved.get("pads") or {}, "pad_outputs": {}}
    doc = {"id": "preview", "name": "preview", "sample_rate": SR, "ppq": 960, "key": "C", "scale": "major", "tempo_map": [{"tick": 0, "bpm": 120}], "time_signatures": [{"tick": 0, "num": 4, "den": 4}], "loop": {"enabled": False, "start": 0, "end": 960}, "markers": {}, "samplers": {},
           "tracks": {"m": new_track("master", "", 1, "#000000"), "t": new_track("instrument", "", 0, "#000000", instrument=inst)}, "clips": {"c": {"type": "midi", "track_id": "t", "name": "", "start": 0, "length": ticks, "cc": {}, "muted": False, "notes": {"n": {"pitch": n, "start": 0, "duration": ticks, "velocity": vel}}}}}
    tail = 2.5 if d["playable"] == "pads" else min(4, max(.4, float(prm.get("release_ms", 1500)) / 1000 + .3) + (1.2 if any(prm.get(k, 0) for k in ("reverb_send", "delay_send")) and not dry else 0)); raw = DATA / "tmp" / f"{key}.{threading.get_ident()}.wav"
    try:
        r = render.render_doc(doc, raw, 0, round(duration_ms * SR / 1000), tail)
        if r["missing_assets"]: raise AppError(409, "missing_assets", "試聴に必要な素材がありません", r["missing_assets"])
        x, _ = sf.read(raw, dtype="float32", always_2d=True)
    finally: raw.unlink(missing_ok=True)
    if not np.isfinite(x).all(): raise AppError(500, "render_failed", "音源の出力が不正です")
    sf.write(path, np.clip(x, -1, 1 - 2 ** -23), SR, subtype="PCM_24"); a = metrics(x, False)
    return {**{k: v for k, v in render.add_export(path, f"{d['name']} {n}.wav", "", {"analysis": a, "preview": True}).items() if k != "filename"}, "note": n, "velocity": vel, "analysis": a, "cached": False}


def track_pads(doc: dict, tid: str) -> dict:
    t = doc["tracks"][tid]; i = t["instrument"] or {}
    if i.get("type") != "pack": raise bad("音源パックのトラックではありません")
    d = get_pack(i["instrument_id"])
    return {"instrument_id": d["id"], **status(d["id"]), "pads": [{**p, "replacement": i["pads"].get(p["id"]), "output": i["pad_outputs"].get(p["id"])} for p in public_pads(d)]}


def main(argv: list[str]) -> int:
    """`python -m app.services.instruments install-all`。失敗しても0を返し、結果は状態ファイルに残す。optionalの音源は、使うときに個別に導入する。"""
    if argv[:1] != ["install-all"]: print("usage: python -m app.services.instruments install-all"); return 2
    for i, d in PACKS.items():
        if d["kind"] != "sampled" or d.get("optional"): continue
        try: r = install(i); print(f"{i}: {'検証済みを再利用' if r['reused'] else '導入完了'} (regions={r['report']['regions']}, files={r['report']['files']})", flush=True)
        except Exception as e: print(f"{i}: 失敗 {e} (電子音源はそのまま使えます)", flush=True)
    return 0


if __name__ == "__main__": sys.exit(main(sys.argv[1:]))
