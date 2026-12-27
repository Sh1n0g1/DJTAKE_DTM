"""歌声エンジンは偽物に差し替え、音符→フレーズ→置く位置→編集を確かめる。"""
import io
import json

import httpx
import numpy as np
import pytest
import soundfile as sf

from app.services import media, vocal

V = "/api/v1"; seen = []


def engine(r: httpx.Request) -> httpx.Response:
    """音符ごとに一定の大きさの音を返す。無音は0。"""
    p = r.url.path
    if p == "/version": return httpx.Response(200, json="0.0.0")
    if p == "/singers": return httpx.Response(200, json=[{"name": "四国めたん", "speaker_uuid": "u", "styles": [{"id": 3002, "name": "ノーマル", "type": "frame_decode"}, {"id": 1, "name": "x", "type": "sing"}]}])
    if p == "/singer_info": return httpx.Response(200, json={"policy": "「VOICEVOX:四国めたん」とクレジットを記載すれば利用可能です。", "portrait": ""})
    b = json.loads(r.content)
    if p == "/sing_frame_audio_query": seen.append(b["notes"]); assert b["notes"][0]["key"] is None; return httpx.Response(500, text="Internal Server Error") if min(x["frame_length"] for x in b["notes"]) < 2 else httpx.Response(200, json={"n": b["notes"]})
    x = np.concatenate([np.full(n["frame_length"] * 512, 0 if n["key"] is None else n["key"] / 200, np.float32) for n in b["n"]]); o = io.BytesIO(); sf.write(o, x, b["outputSamplingRate"], format="WAV", subtype="FLOAT"); return httpx.Response(200, content=o.getvalue())


@pytest.fixture
def fake(monkeypatch): seen.clear(); monkeypatch.setattr(vocal, "transport", httpx.MockTransport(engine))


@pytest.fixture
def pid(client): p = client.post(f"{V}/projects", json={"name": "v", "bpm": 100}).json()["id"]; yield p; client.delete(f"{V}/projects/{p}")


def n(p, beat, w=None, d=.9): return {"pitch": p, "start": round(beat * 960), "duration": round(d * 960), **({"lyric": w} if w else {})}
def make(client, pid, notes, start=0, **kw):
    r = client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": "create_track", "parameters": {"type": "instrument", "id": "T", "name": "メロ"}}, {"type": "create_midi_clip", "parameters": {"id": "c1", "track_id": "T", "start": start, "length": 3840 * 4, "notes": notes}}]}); assert r.status_code == 200, r.text
def go(client, pid, **kw): r = client.post(f"{V}/projects/{pid}/vocal", json={"clip_id": "c1", **kw}); return client.get(f"{V}/jobs/{r.json()['id']}?wait=30").json() if r.status_code == 202 else r


def test_kana():
    assert vocal.kana("きゃっと うたー") == ["キャ", "ッ", "ト", "ウ", "タ", "ー"] and vocal.kana("ﾌｧ、ヴ") == ["ファ", "ヴ"] and [vocal.kana(x) for x in ("夜", "love", "", "あ夜")] == [None] * 4
    assert all(vocal.VOWEL[c] for m in "アカサタナハマヤラワガザダバパキャリュションッヴ" for c in m)


def test_sing_places_audio_and_replaces(client, pid, fake):
    make(client, pid, [n(72, 0, "きゃ"), n(60, 0), n(74, 1, "ー"), n(76, 8, "そら"), n(77, 9)], start=3840); j = go(client, pid); assert j["status"] == "done", j; r = j["result"]
    assert (r["notes"], r["filled"], r["dropped"], r["replaced"], r["credit"]) == (4, 1, 1, 0, "VOICEVOX:四国めたん")
    assert len(seen) == 2 and [x["lyric"] for x in seen[0] if x["key"]] == ["キャ", "ア"] and [(x["key"], x["lyric"]) for x in seen[1] if x["key"]] == [(76, "ソ"), (76, "ラ"), (77, "ラ")]
    d = client.get(f"{V}/projects/{pid}").json()["document"]; c = d["clips"][r["clip_id"]]; assert d["tracks"]["T"]["mute"] and d["tracks"][c["track_id"]]["name"] == "歌: メロ"
    # 音の頭は、曲の中の本来の位置にある。4小節目以降の後半のフレーズもずれない
    x = media.read(r["media_id"])[:, 0]; at = lambda beat: round(beat * .6 * 48000) - round(c["start"] / 960 * .6 * 48000)
    for beat, key in ((4, 72), (12, 76)): s = at(beat); on = s - 60 + int(np.argmax(x[s - 60:s + 700] > .1)); assert abs(on - s) <= 50 and abs(x[s + 3000] - key / 200) < 1e-3 and not x[s - 3000:s - 100].any()
    client.patch(f"{V}/clips/{r['clip_id']}", json={"gain_db": -3}); q = go(client, pid, mute_source=False)["result"]; d2 = client.get(f"{V}/projects/{pid}").json()["document"]
    assert q["replaced"] == 1 and q["track_id"] == r["track_id"] and r["clip_id"] not in d2["clips"] and d2["clips"][q["clip_id"]]["gain_db"] == -3 and len(d2["tracks"]) == len(d["tracks"])
    client.post(f"{V}/projects/{pid}/undo"); assert r["clip_id"] in client.get(f"{V}/projects/{pid}").json()["document"]["clips"]


def test_first_note_at_zero_and_short_notes(client, pid, fake):
    make(client, pid, [n(72, 0, "あ", .01), n(74, .01, "い")]); r = go(client, pid)["result"]; ns = [x for x in seen[0] if x["key"]]; assert all(x["frame_length"] >= 2 for x in ns)
    assert client.get(f"{V}/projects/{pid}").json()["document"]["clips"][r["clip_id"]]["start"] == 0 and abs(media.read(r["media_id"])[24 * 512 + 10, 0] - 72 / 200) < 1e-3
    c = client.get(f"{V}/projects/{pid}").json()["document"]["clips"][r["clip_id"]]; assert c["offset"] == 24 * 512 and c["length"] == media.get(r["media_id"]).frames - c["offset"]


def test_vocal_head_lands_on_the_bar(client, pid, fake):
    """小節頭を指定して置くと、余白ではなく歌が小節頭に来る。別の場所の複製は、作り直してもその場所に残る。"""
    make(client, pid, [n(72, 1, "あ")], start=3840); r = go(client, pid)["result"]; m = r["media_id"]; lead = media.get(m).info["vocal"]["lead_frames"]; assert lead == 24 * 512 - 28800
    doc = lambda: client.get(f"{V}/projects/{pid}").json()["document"]; on = lambda c: c["start"] / 960 * 28800 + 24 * 512 - c["offset"]; near = lambda c, beat: abs(on(c) - beat * 28800) <= 30
    def cmd(t, **p): q = client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p}]}); assert q.status_code == 200, q.text; return q.json()["results"][0]
    assert near(doc()["clips"][r["clip_id"]], 5); b = cmd("create_audio_clip", track_id=r["track_id"], media_id=m, start=19200); assert near(doc()["clips"][b["clip_id"]], 21) and b["start"] == doc()["clips"][b["clip_id"]]["start"]
    raw = cmd("create_audio_clip", track_id=r["track_id"], media_id=m, start=38400, offset=0); assert raw["start"] == 38400; cmd("delete_clips", clip_ids=[raw["clip_id"]])
    assert m in [x["id"] for x in client.get(f"{V}/media?vocal=true").json()["media"]]; q = go(client, pid)["result"]; cs = sorted((c for c in doc()["clips"].values() if c["type"] == "audio"), key=lambda c: c["start"])
    assert q["replaced"] == 2 and len(cs) == 2 and near(cs[0], 5) and near(cs[1], 21) and {c["media_id"] for c in cs} == {q["media_id"]} and q["clip_id"] in doc()["clips"]


def test_copies_without_a_recorded_lead():
    """余白の記録が無い古い素材: 拍の上なら頭とみなし、そうでなければ余白を足して頭を求める。"""
    tm = vocal.TempoMap([{"tick": 0, "bpm": 150}]); c = lambda s: {"start": s, "offset": 0, "stretch": 1}
    assert vocal.head_of(c(184320), None, 12288, tm) == 184320 and abs(vocal.head_of(c(184320 - 614), None, 12288, tm) - 184320) <= 1 and abs(vocal.head_of(c(184320 - 614), 12288, 0, tm) - 184320) <= 1


def test_samples(client, fake):
    """試聴は声ごとに4種類。1度作ったら残り、エンジンが止まっても聴ける。曲の素材には混ざらない。"""
    import shutil
    shutil.rmtree(vocal.SAMPLE_DIR, ignore_errors=True); n0 = len(client.get(f"{V}/media").json()["media"]); assert [k["id"] for k in client.get(f"{V}/vocal/samples").json()["kinds"]] == ["long", "notes", "low", "high"]
    r = client.get(f"{V}/vocal/samples/3002/low"); assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"; x, sr = sf.read(io.BytesIO(r.content)); assert sr == 48000 and abs(len(x) / sr - 4.26) < .3
    lv = [round(float(x[int((.256 + t) * sr)]) * 200) for t in (.4, 1.1, 1.9, 3)]; assert lv == [55, 52, 50, 48]
    calls = len(seen); assert client.get(f"{V}/vocal/samples/3002/low").content == r.content and len(seen) == calls
    j = client.get(f"{V}/jobs/{client.post(f'{V}/vocal/samples').json()['id']}?wait=30").json(); assert j["result"] == {"total": 4, "failed": []} and client.get(f"{V}/vocal/samples").json()["ready"] == 4
    assert client.get(f"{V}/vocal/samples/3002/x").status_code == 422 and client.get(f"{V}/vocal/samples/99/low").status_code == 422 and len(client.get(f"{V}/media").json()["media"]) == n0


def test_chat_proposes_and_sings(client, pid, fake, monkeypatch):
    """チャット: 案 → 適用で全クリップを1本のトラックに作り、1回で取り消せる。"""
    from app.services import llm
    make(client, pid, [n(72, 0, "にゃ"), n(74, 1, "あ")]); X = lambda t, p: client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p}]}).json(); X("create_midi_clip", {"id": "c2", "track_id": "T", "start": 15360, "length": 3840, "notes": [n(76, 0, "そら")]}); X("create_midi_clip", {"id": "bad", "track_id": "T", "start": 30720, "length": 3840, "notes": [n(76, 0, "夜")]})
    doc = lambda: client.get(f"{V}/projects/{pid}").json()["document"]; before = doc(); log = []; plan = {"clip_ids": ["c1", "c2"], "style_id": 3002}
    class Fake:
        name, model, configured = "fake", "x", True
        def run(self, system, msgs, tools, call):
            log[:] = [call("list_singers", {"query": "めたん"}), call("propose_vocal", {"summary": "x", **plan, "clip_ids": ["bad"]}), call("propose_vocal", {"summary": "x", **plan, "style_id": 1}), call("propose_vocal", {"summary": "歌を付ける", **plan}), call("propose_commands", {"summary": "y", "commands": []})]; return "案です"
    monkeypatch.setattr(llm, "current", lambda: Fake()); u = f"{V}/projects/{pid}/chat"; m = client.post(u, json={"text": "歌わせて"}).json()["messages"][1]; p = m["data"]["proposal"]
    assert [ok for ok, _ in log] == [True, False, False, True, False] and "3002" in log[0][1] and "「夜」" in log[1][1] and doc() == before; assert p["status"] == "pending" and p["vocal"]["voice"] == "四国めたん" and [c["highest_pitch"] for c in p["vocal"]["clips"]] == [74, 76]
    last = lambda: client.get(u).json()["messages"][-1]["data"]["proposal"]; c = f"{u}/{m['id']}"
    def press(a): r = client.post(f"{c}/{a}"); assert r.status_code == 200, r.text; return client.get(f"{V}/jobs/{r.json()['job']['id']}?wait=30").json()
    j = press("apply"); d = doc(); vox = sorted((k for k in d["clips"].values() if k["type"] == "audio"), key=lambda k: k["start"]); assert j["status"] == "done" and len(vox) == 2 and len({k["track_id"] for k in vox}) == 1 and len(d["tracks"]) == len(before["tracks"]) + 1 and d["tracks"]["T"]["mute"]
    assert last()["status"] == "applied" and last()["result"]["credit"] == "VOICEVOX:四国めたん" and client.post(c + "/apply").status_code == 409; assert client.post(c + "/undo").status_code == 200 and doc()["clips"].keys() == before["clips"].keys() and doc()["tracks"].keys() == before["tracks"].keys()
    # エンジンが止まっている時は、案を元に戻して理由を残す
    ids = {x["id"] for x in client.get(f"{V}/media").json()["media"]}; real = vocal.sing; monkeypatch.setattr(vocal, "sing", lambda *a, **k: (_ for _ in ()).throw(vocal.AppError(503, "vocal_unavailable", "止まっています")) if a[0]["head"] else real(*a, **k)); assert press("apply")["status"] == "error"; q = last(); assert q["status"] == "undone" and q["error"] == "止まっています" and {x["id"] for x in client.get(f"{V}/media").json()["media"]} == ids
    monkeypatch.setattr(vocal, "sing", real); assert press("apply")["status"] == "done" and last()["status"] == "applied" and last()["error"] is None


def test_tiny_gaps_are_joined(client, pid, fake):
    """ごく短いすき間は前の音につなぐ。1フレームの休みは本物のエンジンが500で落ちる。長い休みは残す。"""
    make(client, pid, [n(72, 0, "あ", .98), n(74, 1, "さ", .95), n(76, 2, "の", .6), n(77, 3, "ま")]); assert go(client, pid)["status"] == "done"
    assert [x["lyric"] for x in seen[0]] == ["", "ア", "サ", "ノ", "", "マ", ""] and sum(x["frame_length"] for x in seen[0][:4]) == 24 + round(2.6 * .6 * 93.75)


def test_errors_change_nothing(client, pid, fake, monkeypatch):
    make(client, pid, [n(72, 0, "夜"), n(74, 1, "あ")]); rev = client.get(f"{V}/projects/{pid}").json()["revision"]
    r = go(client, pid); assert r.status_code == 422 and "「夜」" in r.json()["error"]["message"]; assert go(client, pid, style_id=99).status_code == 422
    client.patch(f"{V}/notes/{client.get(f'{V}/clips/c1/notes').json()['notes'][0]['id']}", json={"lyric": "ー"}); assert go(client, pid).status_code == 422
    def down(_): raise httpx.ConnectError("x")
    monkeypatch.setattr(vocal, "transport", httpx.MockTransport(down)); g = client.get(f"{V}/vocal").json(); assert g["available"] is False and "--profile vocal" in g["reason"] and g["singers"] == []
    client.patch(f"{V}/notes/{client.get(f'{V}/clips/c1/notes').json()['notes'][0]['id']}", json={"lyric": "あ"}); assert go(client, pid).json()["error"]["code"] == "vocal_unavailable" and client.get(f"{V}/projects/{pid}").json()["revision"] == rev + 2
