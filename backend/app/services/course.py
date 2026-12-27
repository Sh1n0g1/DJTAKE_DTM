"""音楽制作講座(PROMPT 32章)の練習プロジェクトと、見本の複製。データは shared/gen_course.py。進み具合はブラウザが持つ。"""
import json

from ..config import SPEC_PATH
from ..errors import AppError, bad
from ..models import Session, TutorialRow
from . import projects as P

COURSE: dict = json.loads(SPEC_PATH.with_name("course.json").read_text(encoding="utf-8"))
BAR = 3840
KEY = lambda lesson: "c" + lesson  # 31章のレッスン番号と重ならない印


def build(title: str, bpm: float, bars: int, tracks: dict[str, list | None], real: dict[str, bool], params: dict[str, dict] | None = None, data: dict = COURSE) -> tuple[dict, dict]:
    """コマンドだけで文書を組み立てる。tracks: トラック名 → ノート(Noneなら空のクリップ)"""
    from .commands import run_command
    doc = P.blank(title, bpm); refs: dict = {}; do = lambda kind, **p: run_command(doc, {"type": kind, "parameters": p}, [])
    for ref, notes in tracks.items():
        i = data["instruments"][ref]; r = data["real"].get(ref) if real.get(ref) else None
        t = refs[ref] = do("load_instrument", instrument_id=r["id"] if r else i["id"], name=i["name"], params={} if r else {**i["params"], **((params or {}).get(ref) or {})})["track_id"]
        do("set_track_volume", track_id=t, volume_db=(r or i)["volume"]); do("update_track", track_id=t, color=i["color"])
        refs[ref + "_clip"] = do("create_midi_clip", track_id=t, start=0, length=bars * BAR, name=i["name"], notes=notes or [])["clip_id"]
    do("set_loop", start=0, end=bars * BAR, enabled=True)
    refs["master"] = next(i for i, t in doc["tracks"].items() if t["type"] == "master"); return doc, refs


def notes_of(doc: dict, track: str | None) -> list[dict]:
    """トラックの全クリップのノートを、曲の先頭からの位置で集める"""
    return sorted(({**n, "start": n["start"] + c["start"]} for c in doc["clips"].values() if c["type"] == "midi" and c["track_id"] == track and not c["muted"] for n in c["notes"].values() if n["start"] < c["length"]), key=lambda n: (n["start"], n["pitch"]))


cut = lambda ns, a, b: [{**n, "start": n["start"] - a * BAR} for n in ns if a * BAR <= n["start"] < b * BAR]
tile = lambda one, bars: [{**n, "start": n["start"] + b * BAR} for b in range(bars) for n in one]
def chord_names(ns: list[dict]) -> list[str | None]:
    """小節頭に鳴る音から、C・F・G・Amのどれかを見分ける。どれでもなければNone"""
    pcs = [{n["pitch"] % 12 for n in cut(ns, b, b + 1)} for b in range(4)]
    return [next((k for k, c in COURSE["chords"].items() if set(c["tones"]) == s), None) for s in pcs]


def inherit(lesson: str, carry: dict[str, str]) -> tuple[dict, dict, list[str]]:
    """前の回の練習プロジェクトから、(トラック → ノート, 後で並べる材料, 引き継げなかった理由)を集める"""
    docs = {}
    for k, pid in carry.items():
        with Session() as s: row = s.get(TutorialRow, pid)
        if not row: continue  # 消された練習は引き継がない
        if row.lesson != KEY(k) or row.kind != "lesson": raise bad("引き継げるのは、この講座の練習プロジェクトだけです", {"lesson": k})
        try: docs[k] = (P.load(pid)[1], row.refs)
        except AppError: continue
    def first(ref, *order):
        for k in order:
            if k in docs and docs[k][1].get(ref) and (ns := notes_of(docs[k][0], docs[k][1][ref])): return ns
        return None
    got, extra, notes = {}, {}, []; groove = cut(first("drums", "08", "07", "03", "02") or [], 0, 1)
    if lesson == "03" and "02" in docs and groove: got["drums"] = groove
    if lesson in ("06", "07", "08") and (c := first("chords", *(k for k in ("08", "07", "06", "05") if k < lesson))):
        names = chord_names(c)
        if names[:3] == ["C", "F", "G"] and names[3]: got["chords"] = [n for n in c if n["start"] < 4 * BAR]
        else: notes.append("前回の1〜3小節目がC→F→Gではないため、コードは練習用の進行から始めます。")
    if lesson in ("07", "08") and groove: got["drums"] = tile(groove, 4)
    if lesson == "10":
        if groove: extra["groove"] = groove
    if lesson in ("11", "12"):
        for k in ("piano", "drums", "bass", "riff"):
            if ns := first(k, *(x for x in ("11", "10") if x < lesson)): got[k] = [n for n in ns if n["start"] < 8 * BAR]
    return got, extra, notes


def start(lesson: str, version: int, carry: dict[str, str], real: dict[str, bool]) -> dict:
    """練習専用プロジェクトを作る。carryを渡すと、前の回の編集から始める。"""
    L = COURSE["lessons"][lesson]; got, extra, notes = inherit(lesson, carry); parts = COURSE["parts"]
    tracks = {ref: got.get(ref) or (parts[p]["notes"] if p else None) for ref, p in L["tracks"].items()}
    if lesson == "08" and "chords" in got: tracks["bass"] = _together(chord_names(got["chords"]))
    doc, refs = build(f"講座 {lesson.upper()} {L['title']}", L.get("bpm", COURSE["bpm"]), L["bars"], tracks, real)
    P.insert(doc)
    with Session() as s: s.add(TutorialRow(project_id=doc["id"], lesson=KEY(lesson), version=version, kind="lesson", refs=refs)); s.commit()
    return {"id": doc["id"], "lesson": lesson, "refs": refs, "inherited": sorted(got) + sorted(extra), "carry": extra, "notes": notes}


def _together(names):
    low = lambda pc: 36 + pc if pc <= 7 else 24 + pc
    return [{"pitch": low(COURSE["chords"][c]["root"]), "start": b * BAR + s, "duration": 1920, "velocity": 100} for b, c in enumerate(names) for s in (0, 1920)]


def sample(real: dict[str, bool]) -> dict:
    """完成形(ロック版)を、普通のプロジェクトとして複製する。見本そのものは変わらない。"""
    L = COURSE["lessons"]["12"]; rock = next(t for t in L["takes"] if t["id"] == "rock"); tracks = {COURSE["parts"][p]["track"]: COURSE["parts"][p]["notes"] for p in rock["parts"]}
    doc, _ = build("見本: バッハ前奏曲 ロック版(講座用アレンジ)", COURSE["bpm"], 8, tracks, real); P.insert(doc); return {"id": doc["id"], "name": doc["name"]}
