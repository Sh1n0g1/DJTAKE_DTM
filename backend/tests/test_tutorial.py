"""PROMPT 31章の検証。練習素材が、実際の解析処理で説明どおりの結果になることを確かめる。"""
import re

import numpy as np
import pytest
from test_slicer import cut

from app.practice_assets import SR, build
from app.services import tutorial as T

V = "/api/v1"
LESSONS = [f"{i:02d}" for i in range(1, 19)]


@pytest.fixture(scope="module")
def five(): _, x, info = build()["five"]; return x[:, None].astype(np.float32), info


def hits(r, a, b): return [x for x in r if min(x[1], b) > max(x[0], a)]


def test_material_layout(five):
    x, i = five; s = i["sounds"]; assert len(s) == 5 and len({q["peak_dbfs"] for q in s}) == 5
    assert all(abs((q["end"] - q["start"]) / SR - .35) < .005 for q in s) and all(b["start"] - a["end"] >= .25 * SR for a, b in zip(s, s[1:]))
    a, b = i["rest"]; assert b - a == .06 * SR and s[2]["start"] < a and b < s[2]["end"]; assert not x[a:b].any()
    a, b = i["noise"]; assert s[3]["end"] < a and b < s[4]["start"] and x[a:b].any()
    assert (build()["five"][1] == build()["five"][1]).all()  # 何度作っても同じ


def test_default_settings_give_five(five): x, i = five; assert T.matches(cut(x), i["sounds"])
def test_short_min_silence_splits_one_sound(five): x, i = five; r = cut(x, min_silence_ms=30); s = i["sounds"][2]; assert len(r) == 6 and len(hits(r, s["start"], s["end"])) == 2
def test_too_low_threshold_picks_up_noise(five): x, i = five; assert not hits(cut(x), *i["noise"]); assert hits(cut(x, threshold_db=-65, release_threshold_db=-65), *i["noise"])
def test_lesson_starts_with_fewer(five): x, _ = five; assert len(cut(x, threshold_db=-20, min_silence_ms=30)) == 3


def test_head_of_slow_sound_is_missing(five):
    """4番は頭が欠けるので、境界を手で前へ動かす練習になる"""
    x, i = five; r = cut(x); s = i["sounds"][3]; assert .01 * SR < hits(r, s["start"], s["end"])[0][0] - s["start"] < .12 * SR


def test_materials_api(client):
    m = client.get(f"{V}/tutorial/materials").json()["materials"]; lo, hi = m["five"]["threshold_range"]; assert lo <= -40 <= hi and lo > -65 and hi < -20
    assert m["five"]["media_id"] == client.get(f"{V}/tutorial/materials").json()["materials"]["five"]["media_id"]
    ids = lambda q="": {x["id"] for x in client.get(f"{V}/media?limit=2000{q}").json()["media"]}
    assert m["five"]["media_id"] not in ids() and m["five"]["media_id"] in ids("&practice=true")
    pitch = lambda k: client.post(f"{V}/analysis/pitch", json={"media_id": m[k]["media_id"]}).json()
    a = pitch("tone"); assert a["status"] == "ok" and a["midi_note"] == 69 and abs(a["cents"]) < 5 and abs(a["frequency_hz"] - 440) < 1.5
    for k in ("silence", "hit"): r = pitch(k); assert r["status"] != "ok" and r["midi_note"] is None and r["reason"], k


def test_video_has_two_streams_and_matching_audio(client):
    f = client.get(f"{V}/tutorial/video"); assert f.status_code == 200
    for s in (0, 1):
        r = client.post(f"{V}/media/import", files={"file": ("practice-video.webm", f.content)}, data={"stream": str(s)}); assert r.status_code == 201, r.text
        m = r.json(); assert m["has_video"] and m["stream"] == s and len(m["audio_streams"]) == 2
        if s == 0:  # 圧縮後も5分割になり、位置もずれない
            z = client.post(f"{V}/media/{m['id']}/auto-slice", json={}).json(); sounds = T.manifest()["materials"]["five"]["sounds"]; assert T.matches([(q["start_frame"], q["end_frame"]) for q in z["slices"]], sounds)


@pytest.mark.parametrize("lesson", LESSONS)
def test_practice_project(client, lesson):
    r = client.post(f"{V}/tutorial/projects", json={"lesson": lesson, "version": 1}); assert r.status_code == 201, r.text
    d = r.json(); p = client.get(f"{V}/projects/{d['id']}").json(); doc = p["document"]; assert p["practice"] == lesson and p["revision"] == 0
    known = {*doc["tracks"], *doc["clips"], *doc["samplers"]}; assert all(v in known for k, v in d["refs"].items() if k != "session")
    assert client.post(f"{V}/projects/{d['id']}/undo").status_code == 409  # 準備した状態は、元に戻すで消えない
    row = next(x for x in client.get(f"{V}/projects").json()["projects"] if x["id"] == d["id"]); assert row["practice"] == lesson
    c = client.post(f"{V}/projects/{d['id']}/duplicate", json={"demo": True}).json(); q = client.get(f"{V}/projects/{c['id']}").json()["document"]
    assert c["id"] != d["id"] and not known & {*q["tracks"], *q["clips"], *q["samplers"]}; assert set(c["refs"]) == set(d["refs"])
    strip = lambda o: re.sub(r"(prj|trk|clp|smp|fx|snd)_[0-9a-f]{12}", "ID", str(o)); assert sorted(strip(doc)) == sorted(strip(q))
    assert client.delete(f"{V}/projects/{c['id']}").status_code == 204; assert client.get(f"{V}/projects/{d['id']}").json()["document"] == doc
    assert c["id"] not in {x["id"] for x in client.get(f"{V}/tutorial/projects").json()["projects"]}


def test_duplicate_as_own_song(client):
    d = client.post(f"{V}/tutorial/projects", json={"lesson": "01"}).json(); c = client.post(f"{V}/projects/{d['id']}/duplicate", json={"name": "自分の曲"}).json(); p = client.get(f"{V}/projects/{c['id']}").json()
    assert p["practice"] is None and p["document"]["name"] == "自分の曲"
    assert client.post(f"{V}/projects/{c['id']}/duplicate", json={"demo": True}).status_code == 400 or client.post(f"{V}/projects/{c['id']}/duplicate", json={"demo": True}).status_code == 422


def test_unknown_lesson_and_unreachable_mcp(client, monkeypatch):
    assert client.post(f"{V}/tutorial/projects", json={"lesson": "99"}).status_code == 422
    monkeypatch.setattr(T, "MCP_URL", "http://127.0.0.1:9/mcp"); r = client.post(f"{V}/tutorial/mcp-test").json(); assert r["ok"] is False and r["message"]


def test_regenerate_assets(tmp_path):
    from app.practice_assets import write
    m = write(tmp_path); assert (tmp_path / "practice-video.webm").stat().st_size > 10000 and m["materials"]["five"]["sounds"]


def test_vocal_lessons(client):
    """歌のレッスンは、歌の1拍目を小節の頭に合わせ、曲の速さを歌に合わせる"""
    for i in range(13, 19):
        d = client.post(f"{V}/tutorial/projects", json={"lesson": str(i)}).json(); doc = client.get(f"{V}/projects/{d['id']}").json()["document"]; m = d["materials"]["voice_female"]; r = d["refs"]
        assert doc["tempo_map"][0]["bpm"] == m["bpm"] and doc["key"] == ("F#" if i == 14 else m["key"]); assert bool((doc["tracks"][r["track"]].get("vocal") or {}).get("enabled")) == (i != 13); assert ("voice" in r) == (14 <= i <= 17)
        if "voice" in r: c = doc["clips"][r["voice"]]; assert (c["start"], c["offset"], c["media_id"]) == (0, m["first_beat"], m["media_id"])
