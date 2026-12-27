"""PROMPT 33章の検証。空の4トラック、下書きのコマンド、書き出しの長さ、AI講師への指示。"""
import io

import soundfile as sf

from app.services import compose
from app.services.compose import COMPOSE
from app.services.course import BAR, notes_of

V = "/api/v1"
new = lambda client: client.post(f"{V}/tutorial/compose", json={"version": 1}).json()
doc_of = lambda client, i: client.get(f"{V}/projects/{i}").json()["document"]
def run(client, pid, *cmds): r = client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p} for t, p in cmds]}); assert r.status_code < 300, r.text; return r.json()
n = lambda p, s, d=480, v=100: {"pitch": p, "start": s, "duration": d, "velocity": v}


def test_starts_empty(client):
    x = new(client); d = doc_of(client, x["id"]); assert d["tempo_map"] == [{"tick": 0, "bpm": 100}] and d["time_signatures"][0] == {"tick": 0, "num": 4, "den": 4} and (d["key"], d["scale"]) == ("C", "major") and d["loop"] == {"enabled": True, "start": 0, "end": 8 * BAR}
    t = [d["tracks"][x["refs"][k]] for k in ("chords", "melody", "drums", "bass")]; assert [q["name"] for q in t] == ["コード", "メロディー", "ドラム", "ベース"] and [q["instrument"]["instrument_id"] for q in t] == ["kawaii.keys", "chip.pico", "drums.pop", "future.sub"]
    assert not any(notes_of(d, x["refs"][k]) for k in COMPOSE["instruments"]) and x["id"] not in [p["id"] for p in client.get(f"{V}/projects").json()["projects"] if not p["practice"]]
    assert compose.is_practice(x["id"]); client.delete(f"{V}/projects/{x['id']}")


def test_draft_is_silent_until_kept_and_undo_restores_both(client):
    x = new(client); pid, r = x["id"], x["refs"]; run(client, pid, ("add_notes", {"clip_id": r["melody_clip"], "notes": [n(72, 0)], "extend": False})); a = doc_of(client, pid)
    run(client, pid, ("create_midi_clip", {"id": "clp_draft1", "track_id": r["melody"], "start": 0, "length": 8 * BAR, "name": "下書き", "notes": [n(76, 0), n(79, 960)]}), ("update_clip", {"clip_id": "clp_draft1", "muted": True})); b = doc_of(client, pid)
    assert b["clips"][r["melody_clip"]] == a["clips"][r["melody_clip"]] and [q["pitch"] for q in notes_of(b, r["melody"])] == [72]  # 途中まで保存されていて、元の演奏は同じ
    run(client, pid, ("delete_notes", {"clip_id": r["melody_clip"], "note_ids": list(b["clips"][r["melody_clip"]]["notes"])}), ("add_notes", {"clip_id": r["melody_clip"], "notes": [n(76, 0), n(79, 960)], "extend": False}), ("delete_clips", {"clip_ids": ["clp_draft1"]}))
    assert [q["pitch"] for q in notes_of(doc_of(client, pid), r["melody"])] == [76, 79]; client.post(f"{V}/projects/{pid}/undo"); assert doc_of(client, pid) == b; client.post(f"{V}/projects/{pid}/undo"); assert doc_of(client, pid) == a; client.delete(f"{V}/projects/{pid}")


def test_song_is_19_2_seconds_and_tail_is_separate(client):
    x = new(client); pid, r = x["id"], x["refs"]; run(client, pid, ("add_notes", {"clip_id": r["chords_clip"], "notes": [n(p, 7 * BAR, BAR) for p in (60, 64, 67)], "extend": False}))
    # ミュートした下書きは書き出しに入らない
    run(client, pid, ("create_midi_clip", {"id": "clp_d", "track_id": r["chords"], "start": 0, "length": 8 * BAR, "name": "下書き", "notes": [n(60, 0, BAR)]}), ("update_clip", {"clip_id": "clp_d", "muted": True}))
    def go(tail): q = client.post(f"{V}/projects/{pid}/render", json={"format": "wav24", "range": "custom", "start_tick": 0, "end_tick": 8 * BAR, "include_tail": tail, "wait": True}).json(); assert q["status"] == "done", q; return sf.read(io.BytesIO(client.get(q["result"]["url"]).content))[0]
    a, b = go(False), go(True); assert len(a) == 921600 == 19.2 * 48000 and len(b) > len(a) and abs(a[:7 * 115200 - 100]).max() < 1e-6 and abs(b[len(a):len(a) + 4800]).max() > .0005 and abs(a[8000 + 7 * 115200:]).max() > .001
    copy = client.post(f"{V}/projects/{pid}/duplicate", json={"name": "私の8小節"}).json(); p = next(q for q in client.get(f"{V}/projects").json()["projects"] if q["id"] == copy["id"]); assert p["name"] == "私の8小節" and not p["practice"] and not compose.is_practice(copy["id"])
    for i in (pid, copy["id"]): client.delete(f"{V}/projects/{i}")


def test_tutor_gets_the_one_step_rule_only_in_this_course(client, monkeypatch):
    from app.api import chat
    seen = []
    class Fake:
        configured, name, model = True, "fake", "fake"
        def run(self, system, *_): seen.append(system); return "はい"
    monkeypatch.setattr(chat.llm, "current", lambda: Fake()); x = new(client); y = client.post(f"{V}/projects", json={}).json()
    for i in (x["id"], y["id"]): assert client.post(f"{V}/projects/{i}/chat", json={"text": "相談"}).status_code == 200; client.delete(f"{V}/projects/{i}")
    assert "観察を一つ" in seen[0] and "下書き" in seen[0] and compose.COACH not in seen[1]
