"""チュートリアル(PROMPT 31章)。練習素材の登録、練習専用プロジェクト、複製。進み具合はブラウザが持つ。"""
import json
import os
import threading
import time
from pathlib import Path

import httpx
from sqlalchemy import select

from .. import config, who
from ..config import API_TOKEN, DATA, SPEC, SR
from ..errors import AppError, bad, not_found
from ..models import PracticeMediaRow, ProjectRow, Session, TutorialRow
from ..practice_assets import VERSION, write
from . import media, slices
from . import projects as P

ASSETS = Path(os.environ.get("WAVEFORGE_PRACTICE_DIR", Path(__file__).parent.parent.parent / "practice"))
MCP_URL = os.environ.get("WAVEFORGE_MCP_URL", "http://mcp:8001/mcp")
VIDEO = "practice-video.webm"
_lock = threading.Lock()
_measured: dict = {}


def folder() -> Path:
    """イメージに同梱した素材。無い・古い時は作り直す。"""
    for d in (ASSETS, DATA / "practice"):
        try:
            if json.loads((d / "manifest.json").read_text(encoding="utf-8"))["version"] == VERSION and (d / VIDEO).is_file(): return d
        except (OSError, ValueError, KeyError): pass
    write(DATA / "practice"); return DATA / "practice"


def manifest() -> dict: return json.loads((folder() / "manifest.json").read_text(encoding="utf-8"))


def materials() -> dict:
    """練習素材を素材一覧に登録して返す。消されていたら登録し直す。"""
    import soundfile as sf
    with _lock:
        man, d, out = manifest(), folder(), {}
        for k, m in man["materials"].items():
            with Session() as s: row = s.get(PracticeMediaRow, k)
            v = m.get("version", 1); ok = row and row.version == v
            if ok:
                try: media.get(row.media_id)
                except AppError: ok = False
            if not ok:
                x, _ = sf.read(d / f"{k}.wav", dtype="float32", always_2d=True); r = media.from_array(x, m["name"], "sample", {"practice": k, **({"credit": m["credit"]} if "credit" in m else {})}, owner=who.SHARED)
                with Session() as s: s.merge(PracticeMediaRow(key=k, media_id=r.id, version=v)); s.commit()
                mid = r.id
            else: mid = row.media_id
            out[k] = {**m, "media_id": mid}
        out["five"]["threshold_range"] = measure(out["five"]); return out


def measure(five: dict) -> list[int] | None:
    """初期設定のまま、スレッショルドだけを動かして5分割になる範囲を実際の解析で求める。"""
    if "r" not in _measured:
        from ..dsp import slicer as D
        x = media.read(five["media_id"]); base = {k: d["default"] for k, d in SPEC["slicer"]["params"].items()}; env = D.envelope(x, SR, base["rms_window_ms"], base["hop_length_ms"])
        ok = [v for v in range(-70, -9) if matches(D.detect(x, {**base, "threshold_db": v, "release_threshold_db": min(v, base["release_threshold_db"])}, env, lambda: None, lambda: None), five["sounds"])]
        _measured["r"] = [min(ok), max(ok)] if ok else None
    return _measured["r"]


def matches(found, sounds) -> bool:
    """1音に1つずつ、過不足なく対応しているか"""
    return len(found) == len(sounds) and all(min(b, s["end"]) - max(a, s["start"]) > (s["end"] - s["start"]) * .6 for (a, b), s in zip(found, sounds))


# ---- レッスンごとの初期状態。(コマンド, 引数, {参照名: 結果のキー}) ----
BAR = 3840
N = lambda p, s, d, v=100: {"pitch": p, "start": s, "duration": d, "velocity": v}
RIFF = [N(p, i * 480, 200) for i, p in enumerate((72, 76, 79, 84, 79, 76, 74, 79))]
BEAT = [N(36, i * 960, 120, 110) for i in (0, 2)] + [N(38, i * 960, 120, 105) for i in (1, 3)] + [N(42, i * 480, 100, 80) for i in range(8)]
CHORDS = lambda: [N(p, b * 1920, 1800, 90) for b, c in enumerate(((60, 64, 67, 71), (57, 60, 64, 67), (65, 69, 72, 76), (67, 71, 74, 77))) for p in c]
twice = lambda ns, n=2: [{**x, "start": x["start"] + b * BAR} for b in range(n) for x in ns]


def inst(ref, iid, name, vol, notes=None, bars=1, clip=None, **params):
    out = [("load_instrument", {"instrument_id": iid, "name": name, "params": params}, {ref: "track_id"}), ("set_track_volume", {"track_id": "@" + ref, "volume_db": vol}, {})]
    if notes is not None: out.append(("create_midi_clip", {"track_id": "@" + ref, "start": 0, "length": bars * BAR, "name": name, "notes": notes}, {clip or ref + "_clip": "clip_id"}))
    return out


def audio(ref, name, vol): return ("create_track", {"type": "audio", "name": name, "volume_db": vol}, {ref: "track_id"})
def place(ref, track, m, start, **kw): return ("create_audio_clip", {"track_id": "@" + track, "media_id": m["media_id"], "start": start, "name": m["name"].replace("練習素材 ", ""), **kw}, {ref: "clip_id"})
def loop(a, b, on=False): return ("set_loop", {"start": a * BAR, "end": b * BAR, "enabled": on}, {})


def sing(m, key=None, vocal=True):
    """歌のレッスンの土台。曲のキーは歌に合わせる(14だけは、わざと外す)"""
    return [("set_project", {"key": key or m["key"], "scale": m["scale"]}, {}), audio("track", "ボーカル", -6), *([("set_vocal_mode", {"track_id": "@track", "enabled": True}, {})] if vocal else [])]
def song(m):
    """1拍目が小節の頭に来るように、歌を置く"""
    a = m["first_beat"]; return ("create_audio_clip", {"track_id": "@track", "media_id": m["media_id"], "start": 0, "offset": a, "length": min(m["frames"], m["voice"][1] + 4800) - a, "name": "練習用の歌"}, {"voice": "clip_id"})


def recipe(lesson: str, m: dict) -> tuple[str, float, list]:
    if lesson == "01": return "はじめてのピコピコ音", 120, [("create_track", {"type": "instrument", "name": "練習トラック", "volume_db": -9}, {"track": "track_id"}), ("create_track", {"type": "instrument", "name": "別のトラック", "volume_db": -9}, {"other": "track_id"}), ("create_midi_clip", {"track_id": "@track", "start": 0, "length": BAR, "name": "練習クリップ"}, {"clip": "clip_id"}), loop(0, 1)]
    if lesson == "02": return "録音と波形編集", 120, [audio("track", "マイク録音", -6), loop(0, 4)]
    if lesson == "03": return "動画から音を切り出す", 120, [audio("track", "切り出した音", -6)]
    if lesson == "04": return "音量で自動分割", 120, [audio("track", "素材", -6)]
    if lesson == "05": return "音程を調べて楽器にする", 120, [audio("track", "調べる音", -6), place("tone", "track", m["tone"], 0), place("silence", "track", m["silence"], BAR), place("hit", "track", m["hit"], 2 * BAR),
        ("create_sampler", {"name": "単音の楽器", "zones": [{"media_id": m["tone"]["media_id"], "root_note": 60, "name": "単音"}], "create_track": True}, {"sampler": "sampler_id", "inst": "track_id"}), ("set_track_volume", {"track_id": "@inst", "volume_db": -6}, {})]
    if lesson == "06": return "ピアノとドラム", 110, [*inst("piano", "piano.upright_kw", "ピアノ", -4), *inst("drums", "drums.pop", "ドラム", -6)]
    if lesson == "07": return "Kawaii Future Bassの音作り", 150, [*inst("piko", "chip.pico", "Piko Piko", -9, twice(RIFF), 2), *inst("saw", "future.saw", "Cloud Supersaw", -12, CHORDS(), 2), loop(0, 2, True)]
    if lesson == "08": return "Hyperpopの音作り", 160, [*inst("lead", "hyper.lead", "Glass Lead", -12, twice(RIFF), 2), *inst("glitch", "hyper.glitch", "Glitch Blip", -12, twice([N(p, i * 480 + 240, 120) for i, p in enumerate((84, 60, 79, 72, 84, 67, 91, 60))]), 2), loop(0, 2, True)]
    if lesson == "09": return "録音と伴奏をミックスする", 120, [audio("vocal", "録音", -14), place("vocal_clip", "vocal", m["take"], 0, offset=m["take"]["voice"][0], length=m["take"]["voice"][1] - m["take"]["voice"][0]),
        *inst("drums", "drums.pop", "ドラム", -7, twice(BEAT), 2), *inst("chords", "future.saw", "コード", -14, CHORDS(), 2), ("create_track", {"type": "fx", "name": "リバーブ"}, {"reverb": "track_id"}), ("add_effect", {"track_id": "@reverb", "type": "reverb", "mix": 1}, {}), loop(0, 2)]
    if lesson == "10": return "Claude Codeと共同編集", 120, [*inst("piko", "chip.pico", "Piko Piko", -8, twice(RIFF), 2), loop(0, 2, True)]
    if lesson == "11": return "WAVで書き出す", 120, [*inst("piko", "chip.pico", "Piko Piko", -9, twice(RIFF, 4), 4), *inst("drums", "drums.pop", "ドラム", -8, twice(BEAT, 4), 4), loop(0, 2)]
    if lesson == "12": return "オートメーションで音を動かす", 120, [*inst("chords", "future.saw", "コード", -12, [{**n, "start": n["start"] + b * 2 * BAR} for b in range(2) for n in CHORDS()], 4), *inst("piko", "chip.pico", "Piko Piko", -14, twice(RIFF, 4), 4), *inst("drums", "drums.pop", "ドラム", -14, twice(BEAT, 4), 4), loop(0, 4, True)]
    v = m["voice_female"]; bpm = v["bpm"]
    if lesson == "13": return "自分の声を録音してみよう", bpm, [*sing(v, vocal=False), *inst("chords", "future.saw", "コード", -20, twice([N(p, 0, BAR - 120, 90) for p in (60, 64, 67)], 8), 8), *inst("drums", "drums.pop", "ドラム", -14, twice(BEAT, 8), 8), loop(0, 4)]
    if lesson == "14": return "音程を自動補正してみよう", bpm, [*sing(v, "F#"), song(v), loop(0, 4)]
    if lesson == "15": return "声質を自由に変えてみよう", bpm, [*sing(v), song(v), loop(0, 4)]
    if lesson == "16": return "Hyperpopボーカルを作ろう", bpm, [*sing(v), song(v), loop(0, 4)]
    if lesson == "17": return "ハモリとダブリングを作ろう", bpm, [*sing(v), song(v), loop(0, 4)]
    if lesson == "18": return "自分の声を楽器にしよう", bpm, [*sing(v), *inst("chords", "future.saw", "コード", -20, [N(p, b * BAR, BAR - 120, 90) for b, c in enumerate(((60, 64, 67, 71), (57, 60, 64, 67), (65, 69, 72, 76), (67, 71, 74, 77))) for p in c], 4), *inst("drums", "drums.pop", "ドラム", -14, twice(BEAT, 4), 4), loop(0, 4)]
    raise not_found("レッスン", lesson)


def start(lesson: str, version: int) -> dict:
    """練習専用プロジェクトを作る。準備は履歴に残さないので、元に戻すで壊れない。"""
    from .commands import run_command
    m = materials(); title, bpm, steps = recipe(lesson, m); doc = P.blank(f"練習 {lesson} {title}", bpm); refs: dict = {}
    for kind, p, names in steps:
        r = run_command(doc, {"type": kind, "parameters": {k: refs[v[1:]] if isinstance(v, str) and v.startswith("@") else v for k, v in p.items()}}, [])
        refs |= {a: r[b] for a, b in names.items()}
    refs["master"] = next(i for i, t in doc["tracks"].items() if t["type"] == "master")
    if lesson == "04": refs["session"] = slices.create(m["five"]["media_id"], {"threshold_db": -20, "min_silence_ms": 30})["id"]
    P.insert(doc); purge()
    with Session() as s: s.add(TutorialRow(project_id=doc["id"], lesson=lesson, version=version, kind="lesson", refs=refs)); s.commit()
    return {"id": doc["id"], "lesson": lesson, "refs": refs, "materials": m}


def purge():
    """お手本の途中でブラウザが閉じられた時に残る、1日以上前の複製を消す。"""
    with Session() as s: old = [r.project_id for r in s.scalars(select(TutorialRow).join(ProjectRow, ProjectRow.id == TutorialRow.project_id).where(ProjectRow.owner == who.uid(), TutorialRow.kind == "demo", TutorialRow.created_at < time.time() - 86400))]
    for i in old:
        try: P.delete(i)
        except AppError: pass


def duplicate(pid: str, name: str | None, demo: bool) -> dict:
    """IDを全て振り直して複製する。demoはお手本用で、一覧に出さない。"""
    _, doc = P.load(pid); new, ids = P.renumber(doc)
    if name: new["name"] = name.strip()[:200] or doc["name"]
    with Session() as s: t = s.get(TutorialRow, pid)
    if demo and not t: raise bad("お手本を作れるのは練習プロジェクトだけです")
    P.insert(new); refs = {k: ids.get(v, v) for k, v in t.refs.items()} if t else {}
    if demo:
        with Session() as s: s.add(TutorialRow(project_id=new["id"], lesson=t.lesson, version=t.version, kind="demo", refs=refs)); s.commit()
    return {"id": new["id"], "name": new["name"], "ids": ids, "refs": refs}


def projects() -> list[dict]:
    with Session() as s: return [{"id": r.project_id, "lesson": r.lesson, "version": r.version, "kind": r.kind, "refs": r.refs, "created_at": r.created_at, "name": n} for r, n in s.execute(select(TutorialRow, ProjectRow.name).join(ProjectRow, ProjectRow.id == TutorialRow.project_id).where(ProjectRow.owner == who.uid()))]


def mcp_test() -> dict:
    """MCPサーバーに実際に接続し、初期化とツール一覧の取得を行う。Claude Code側の設定までは確認できない。"""
    from . import accounts
    key = accounts.issue(who.uid(), "token", "接続テスト", 60)[1] if config.PUBLIC else API_TOKEN  # 公開モードでは、1分で切れる本人用のトークンで試す
    h = {"Authorization": f"Bearer {key}", "Accept": "application/json, text/event-stream"}
    def call(c, method, params, i, head):
        r = c.post(MCP_URL, headers=head, json={"jsonrpc": "2.0", "method": method, "params": params, **({"id": i} if i else {})}); r.raise_for_status()
        if not i: return None, r
        body = r.text if "event-stream" not in r.headers.get("content-type", "") else next(x[5:] for x in r.text.splitlines() if x.startswith("data:")); d = json.loads(body)
        if "error" in d: raise ValueError(d["error"].get("message", "error"))
        return d["result"], r
    try:
        with httpx.Client(timeout=8, trust_env=False) as c:
            a, r = call(c, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "waveforge-check", "version": "1"}}, 1, h)
            if sid := r.headers.get("mcp-session-id"): h["mcp-session-id"] = sid
            h["mcp-protocol-version"] = a["protocolVersion"]; call(c, "notifications/initialized", {}, None, h); b, _ = call(c, "tools/list", {}, 2, h)
        return {"ok": True, "server": a["serverInfo"].get("name"), "tools": len(b["tools"]), "message": None}
    except Exception as e:  # 接続できない理由をそのまま画面に出す
        return {"ok": False, "server": None, "tools": 0, "message": f"MCPサーバーに接続できません ({type(e).__name__}: {str(e)[:200]})"}
    finally:
        if config.PUBLIC: accounts.revoke("token", key)
