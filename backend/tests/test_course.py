"""PROMPT 32章の検証。各回の始め方、引き継ぎ、見本、書き出し範囲。"""
import io

import pytest
import soundfile as sf

from app.services.course import BAR, COURSE, notes_of

V = "/api/v1"
ALL = list(COURSE["lessons"])


@pytest.fixture
def start(client):
    made = []
    def go(lesson, carry=None, **kw):
        r = client.post(f"{V}/tutorial/course", json={"lesson": lesson, "carry": carry or {}, **kw}); assert r.status_code == 201, r.text; made.append(r.json()["id"]); return r.json()
    yield go
    for i in made: client.delete(f"{V}/projects/{i}")


doc_of = lambda client, i: client.get(f"{V}/projects/{i}").json()["document"]
def run(client, pid, *cmds): r = client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p} for t, p in cmds]}); assert r.status_code < 300, r.text; return r.json()
def put(client, x, ref, notes): d = doc_of(client, x["id"]); c = x["refs"][ref + "_clip"]; ids = list(d["clips"][c]["notes"]); run(client, x["id"], *([("delete_notes", {"clip_id": c, "note_ids": ids})] if ids else []), ("add_notes", {"clip_id": c, "notes": notes, "extend": False}))
n = lambda p, s, d=120, v=100: {"pitch": p, "start": s, "duration": d, "velocity": v}


@pytest.mark.parametrize("lesson", ALL)
def test_each_lesson_starts_alone(client, start, lesson):
    x = start(lesson); d = doc_of(client, x["id"]); L = COURSE["lessons"][lesson]
    assert d["tempo_map"][0]["bpm"] == L.get("bpm", 96) and d["ppq"] == 960 and d["time_signatures"][0]["num"] == 4 and d["loop"] == {"enabled": True, "start": 0, "end": L["bars"] * BAR}
    for ref, part in L["tracks"].items():
        got = [(q["pitch"], q["start"], q["duration"]) for q in notes_of(d, x["refs"][ref])]; assert got == sorted(((q["pitch"], q["start"], q["duration"]) for q in (COURSE["parts"][part]["notes"] if part else [])), key=lambda q: (q[1], q[0]))
    assert x["inherited"] == [] and x["id"] not in [p["id"] for p in client.get(f"{V}/projects").json()["projects"] if not p.get("practice")]


def test_starts_with_piano_only(client, start): x = start("10"); d = doc_of(client, x["id"]); assert len(notes_of(d, x["refs"]["piano"])) == 128 and not notes_of(d, x["refs"]["drums"]) and not notes_of(d, x["refs"]["bass"])


def test_groove_is_carried(client, start):
    a = start("02"); mine = [n(36, 0), n(36, 1440), n(38, 960), n(42, 480)]; put(client, a, "drums", mine); key = lambda ns: sorted((q["pitch"], q["start"]) for q in ns)
    b = start("03", {"02": a["id"]}); assert key(notes_of(doc_of(client, b["id"]), b["refs"]["drums"])) == key(mine)
    c = start("07", {"02": a["id"]}); assert key(notes_of(doc_of(client, c["id"]), c["refs"]["drums"])) == key([{**q, "start": q["start"] + k * BAR} for k in range(4) for q in mine])
    e = start("10", {"02": a["id"]}); assert key(e["carry"]["groove"]) == key(mine) and not notes_of(doc_of(client, e["id"]), e["refs"]["drums"])
    assert key(notes_of(doc_of(client, a["id"]), a["refs"]["drums"])) == key(mine)  # 元の回は変わらない


def test_chords_are_carried_only_when_the_lesson_still_works(client, start):
    ch = lambda *names: [n(p, b * BAR, 3720) for b, k in enumerate(names) for p in COURSE["chords"][k]["basic"]]
    a = start("05"); put(client, a, "chords", ch("C", "F", "G", "Am")); b = start("08", {"05": a["id"]}); d = doc_of(client, b["id"]); assert "chords" in b["inherited"]
    assert [q["pitch"] % 12 for q in notes_of(d, b["refs"]["bass"])][::2] == [0, 5, 7, 9]  # ベースは、引き継いだコードの根音
    put(client, a, "chords", ch("Am", "F", "G", "C")); c = start("06", {"05": a["id"]}); assert c["inherited"] == [] and "C→F→G" in c["notes"][0]


def test_arrangement_is_carried_to_the_end(client, start):
    a = start("10"); put(client, a, "drums", [n(36, b * BAR) for b in range(8)]); put(client, a, "bass", [n(36, b * BAR, 960) for b in range(8)])
    b = start("11", {"10": a["id"]}); c = start("12", {"10": a["id"], "11": b["id"]}); d = doc_of(client, c["id"]); assert len(notes_of(d, c["refs"]["drums"])) == 8 and len(notes_of(d, c["refs"]["bass"])) == 8 and len(notes_of(d, c["refs"]["piano"])) == 128


def test_carry_rejects_other_projects(client, start):
    pid = client.post(f"{V}/projects", json={"name": "私の曲"}).json()["id"]; t = client.post(f"{V}/tutorial/projects", json={"lesson": "01"}).json()["id"]
    assert client.post(f"{V}/tutorial/course", json={"lesson": "03", "carry": {"02": t}}).status_code == 422; x = start("03", {"02": pid}); assert x["inherited"] == []
    assert client.post(f"{V}/tutorial/course", json={"lesson": "99"}).status_code == 422
    for i in (pid, t): client.delete(f"{V}/projects/{i}")


def test_sample_is_an_independent_copy(client):
    a, b = (client.post(f"{V}/tutorial/course/sample", json={}).json() for _ in range(2)); before = doc_of(client, b["id"]); assert a["id"] != b["id"] and "講座用アレンジ" in a["name"]; assert a["id"] in [p["id"] for p in client.get(f"{V}/projects").json()["projects"] if not p.get("practice")]
    d = doc_of(client, a["id"]); run(client, a["id"], ("delete_track", {"track_id": next(i for i, t in d["tracks"].items() if t["name"] == "ドラム")})); assert doc_of(client, b["id"]) == before
    for i in (a["id"], b["id"]): client.delete(f"{V}/projects/{i}")


def test_export_range(client, start):
    x = start("12"); go = lambda **k: client.post(f"{V}/projects/{x['id']}/render", json={"format": "wav24", "range": "custom", "start_tick": 0, "wait": True, **k}).json(); wav = lambda r: sf.read(io.BytesIO(client.get(r["result"]["url"]).content))
    r = go(end_tick=8 * BAR, include_tail=False); assert r["status"] == "done", r; y, sr = wav(r); assert sr == 48000 and len(y) == 8 * 4 * 60 / 96 * 48000 == 960000 and abs(y[:4800]).max() > .001 and abs(y[-48000:]).max() > .001
    for ref, ns in COURSE["cadence"].items():
        if ref in x["refs"]: run(client, x["id"], ("create_midi_clip", {"track_id": x["refs"][ref], "start": 8 * BAR, "length": BAR, "notes": ns}))
    y, _ = wav(go(end_tick=9 * BAR, include_tail=True)); assert len(y) > 9 * 2.5 * 48000 and abs(y[960000:970000]).max() > .001  # 終止部まで入る
