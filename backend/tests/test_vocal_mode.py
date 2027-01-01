"""ボーカルモード。解析は固定の結果に差し替え、文書の編集・保存・書き出しの範囲と、持ち主の確認を確かめる。"""
import io
import json
import math

import numpy as np
import pytest
import soundfile as sf
from conftest import tone, wav
from test_public import PW, SITE, join, ok

from app import config
from app.config import SPEC
from app.services import bounce, media, quota, render
from app.services import vocal_mode as V

A = "/api/v1"; SR = 48000; FX = SPEC["effects"]


def voice(path=None, cancelled=None, sr=SR):
    """2秒ぶんの解析。0〜0.5秒は60.3、0.5〜1秒は62.2、1.2〜1.7秒は64.4(自信なし)、残りは無声。"""
    f0, conf, kind, notes = [None] * 200, [0.0] * 200, ["s"] * 200, []
    for a, b, p, q in ((0, 50, 60.3, .95), (50, 100, 62.2, .9), (120, 170, 64.4, .3)):
        for i in range(a, b): f0[i], conf[i], kind[i] = 440 * 2 ** ((p - 69) / 12), q, "v"
        notes.append({"start": a * 480, "end": b * 480, "source": p, "confidence": q, "vibrato": None, "drift_cents": 5.0})
    return {"version": V.VERSION, "sample_rate": sr, "hop": 480, "f0": f0, "confidence": conf, "kind": "".join(kind), "notes": notes, "range": {"low": 60.3, "high": 64.4}, "key": None, "reason": "音符が少なく、キーを決められません"}


@pytest.fixture
def calls(monkeypatch):
    n = []; monkeypatch.setattr(V, "run_voice", lambda p, c=None: n.append(p) or voice()); return n


def cmd(c, pid, *cs, code=200):
    r = c.post(f"{A}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p} for t, p in cs]}); assert r.status_code == code, r.text; return r.json()["results"] if code == 200 else r.json()["error"]


def doc(c, pid): return c.get(f"{A}/projects/{pid}").json()["document"]
def chain(x): return [e["type"] for _, e in sorted(x.get("effects", {}).items(), key=lambda q: (q[1]["order"], q[0]))]
def fx(x, t): return next(e for e in x["effects"].values() if e["type"] == t)


class Song:
    def __init__(s, c, x=None, name="歌.wav"):
        s.c = c; r = c.post(A + "/media/import", files={"file": (name, wav(tone(220, 2) if x is None else x))}); assert r.status_code == 201, r.text
        s.mid = r.json()["id"]; s.pid = c.post(A + "/projects", json={"name": "v", "bpm": 120}).json()["id"]; q = s.cmd(("create_track", {"type": "audio", "name": "歌"}), ("create_audio_clip", {"track_id": "$0.track_id", "media_id": s.mid, "start": 0})); s.tid, s.cid = q[0]["track_id"], q[1]["clip_id"]
    def cmd(s, *cs, code=200): return cmd(s.c, s.pid, *cs, code=code)
    def one(s, t, code=200, **p): r = s.cmd((t, p), code=code); return r[0] if code == 200 else r
    @property
    def doc(s): return doc(s.c, s.pid)
    @property
    def track(s): return s.doc["tracks"][s.tid]
    @property
    def clip(s): return s.doc["clips"][s.cid]
    def undo(s): assert s.c.post(f"{A}/projects/{s.pid}/undo").status_code == 200
    def redo(s): assert s.c.post(f"{A}/projects/{s.pid}/redo").status_code == 200
    def analyze(s): j = s.c.post(f"{A}/clips/{s.cid}/vocal/analyze", json={"wait": True}).json(); assert j["status"] == "done", j; return j["result"]


@pytest.fixture
def song(client, calls): s = Song(client); yield s; client.delete(f"{A}/projects/{s.pid}")


# ---- 切り替え・つまみ・プリセット ----
def test_mode_only_changes_the_screen(song):
    assert "vocal" not in song.track; song.one("set_vocal_mode", track_id=song.tid, enabled=False); assert "vocal" not in song.track
    song.one("set_vocal_mode", track_id=song.tid, enabled=True); assert song.track["vocal"] == {"enabled": True, "preset": None} and song.track["effects"] == {}
    song.undo(); assert "vocal" not in song.track; song.redo(); assert song.track["vocal"]["enabled"]
    m = song.one("create_track", type="midi", name="m")["track_id"]; song.one("set_vocal_mode", 422, track_id=m, enabled=True); song.one("set_vocal_knob", 422, track_id=m, knob="tune", value=1)


# frontend/src/vocal/knobs.ts と同じ例。つまみ、値、エフェクトの種類、書かれる値
KNOBS = [("tune", .5, "vocal_tune", {"amount": .5, "speed": 60, "humanize": .4}), ("tune", 1, "vocal_tune", {"amount": 1, "speed": 0, "humanize": 0}), ("robot", .7, "vocoder", {"mix": .7, "carrier": "robot"}), ("cute", .5, "voice", {"formant": 3}), ("deep", .25, "voice", {"formant": -1.5}),
         ("distortion", .5, "vocal_dist", {"drive": 15, "mix": .45, "type": "hard_clip"}), ("width", .4, "harmony", {"mix": .4, "v2_on": True}), ("reverb", .5, "reverb", {"mix": .3}), ("delay", 1, "delay", {"mix": .5})]


@pytest.mark.parametrize("k,v,type_,want", KNOBS)
def test_knob_both_ways(song, k, v, type_, want):
    r = song.one("set_vocal_knob", track_id=song.tid, knob=k, value=v); e = song.track["effects"][r["effect_id"]]; assert e["type"] == type_ and r["value"] == pytest.approx(v)
    for n, x in want.items(): assert (e["mix"] if n == "mix" else e["params"][n]) == (pytest.approx(x) if type(x) in (int, float) else x), n
    get = lambda: song.c.get(f"{A}/tracks/{song.tid}/vocal").json()["knobs"][k]; assert get() == pytest.approx(v)
    song.one("update_effect", effect_id=r["effect_id"], bypass=True); assert get() == 0   # バイパス中は0
    song.one("set_vocal_knob", track_id=song.tid, knob=k, value=v); assert get() == pytest.approx(v) and len(song.track["effects"]) == 1


def test_knob_zero_and_opposites(song):
    for k in V.KNOBS: song.one("set_vocal_knob", track_id=song.tid, knob=k, value=0)
    assert song.track["effects"] == {}   # 0なら足さない
    knobs = lambda: song.c.get(f"{A}/tracks/{song.tid}/vocal").json()["knobs"]
    song.one("set_vocal_knob", track_id=song.tid, knob="deep", value=.5); song.one("set_vocal_knob", track_id=song.tid, knob="cute", value=0); assert knobs()["deep"] == .5 and knobs()["cute"] == 0
    song.one("set_vocal_knob", track_id=song.tid, knob="cute", value=1); assert knobs()["deep"] == 0 and knobs()["cute"] == 1
    song.one("set_vocal_knob", track_id=song.tid, knob="cute", value=0); assert fx(song.track, "voice")["params"]["formant"] == 0
    for bad in ({"knob": "tune", "value": 1.1}, {"knob": "tune", "value": -.1}, {"knob": "nope", "value": .5}): song.one("set_vocal_knob", 422, track_id=song.tid, **bad)
    song.one("set_vocal_knob", 422, knob="tune", value=1); song.one("set_vocal_knob", 422, track_id=song.tid, clip_id=song.cid, knob="tune", value=1)


def test_new_effects_go_to_the_usual_place(song):
    for t in ("reverb", "highpass"): song.one("add_effect", track_id=song.tid, type=t)   # 利用者が並べた順
    song.one("set_vocal_knob", track_id=song.tid, knob="tune", value=1); assert chain(song.track) == ["vocal_tune", "reverb", "highpass"]
    song.one("set_vocal_effect", track_id=song.tid, type="limiter"); assert chain(song.track) == ["vocal_tune", "reverb", "highpass", "limiter"]
    assert song.one("set_vocal_effect", track_id=song.tid, type="gate", add=False)["effect_id"] is None
    song.one("set_vocal_effect", 422, track_id=song.tid, type="voice", params={"formant": 99}); song.one("set_vocal_effect", 422, track_id=song.tid, type="voice", params={"x": 1})


@pytest.mark.parametrize("i", list(V.BUILTIN))
def test_builtin_preset(song, i):
    other = song.one("add_effect", track_id=song.tid, type="phaser", params={})["effect_id"]; song.one("add_effect", track_id=song.tid, type="gate"); before = song.doc
    r = song.one("apply_vocal_preset", track_id=song.tid, preset=i); t = song.track; want = V.BUILTIN[i]["chain"]
    assert other in t["effects"] and [x for x in chain(t) if x != "phaser"] == [e["type"] for e in want] and r["removed"] == 1 and t["vocal"] == {"enabled": True, "preset": i}
    for fid, e in zip(r["effect_ids"], want):
        got = t["effects"][fid]; assert got["mix"] == e["mix"] and all(got["params"][k] == v for k, v in e["params"].items())
    after = song.doc; song.undo(); assert song.doc == before; song.redo(); assert song.doc == after


def test_preset_on_one_clip(song):
    r = song.one("apply_vocal_preset", clip_id=song.cid, preset="hyperpop"); assert set(song.clip["effects"]) == set(r["effect_ids"]) and song.track["effects"] == {} and "vocal" not in song.track and "vocal" not in song.clip
    song.one("apply_vocal_preset", track_id=song.tid, chain=[{"type": "voice", "params": {"formant": 2}}]); assert song.track["vocal"]["preset"] is None and fx(song.track, "voice")["params"]["formant"] == 2
    song.one("apply_vocal_preset", 404, track_id=song.tid, preset="nope"); song.one("apply_vocal_preset", 422, track_id=song.tid)
    r = song.one("add_effect", track_id=song.tid, type="stutter", params={"at_end": True, "length": "1/4"}); assert song.track["effects"][r["effect_id"]]["params"]["at_end"] is True


def test_preset_reports_lost_automation(song):
    i = next(iter(song.track["effects"]), None) or song.one("set_vocal_knob", track_id=song.tid, knob="cute", value=1)["effect_id"]
    song.one("set_automation", track_id=song.tid, param=f"fx:{i}:formant", points=[{"tick": 0, "value": 0}, {"tick": 960, "value": 3}]); assert song.track["automation"]
    assert song.one("apply_vocal_preset", track_id=song.tid, preset="clean_vocal")["removed_automation"] == 1 and not song.track["automation"]


def test_own_presets(client, song):
    song.one("set_vocal_knob", track_id=song.tid, knob="cute", value=.5); song.one("add_effect", track_id=song.tid, type="phaser"); m = song.one("create_track", type="midi", name="m")["track_id"]; song.one("set_vocal_effect", track_id=song.tid, type="vocal_tune", params={"midi": m})
    r = client.post(A + "/vocal/presets", json={"name": "わたしの声", "track_id": song.tid, "description": "メモ"}); assert r.status_code == 201, r.text; p = r.json(); i = p["id"]
    assert [e["type"] for e in p["chain"]] == ["vocal_tune", "voice"] and "midi" not in p["chain"][0]["params"] and p["skipped"] == ["phaser"] and not p["builtin"]
    assert i in [x["id"] for x in client.get(A + "/vocal/presets").json()["presets"]] and len(client.get(A + "/vocal/presets").json()["presets"]) == len(V.BUILTIN) + 1
    x = client.get(f"{A}/vocal/presets/{i}/export"); assert "attachment" in x.headers["content-disposition"]; f = x.json(); assert f["format"] == "djtk-vocal-preset"
    q = client.post(A + "/vocal/presets/import", json=f); assert q.status_code == 201 and q.json()["chain"] == p["chain"] and q.json()["id"] != i and q.json()["description_ja"] == "メモ"
    d = client.post(f"{A}/vocal/presets/{i}/duplicate").json(); assert d["name"] == "わたしの声 コピー" and d["chain"] == p["chain"]
    u = client.patch(f"{A}/vocal/presets/{i}", json={"name": "新しい名前", "chain": [{"type": "voice", "mix": .5, "params": {"formant": -3}}]}).json(); assert u["name"] == "新しい名前" and u["description_ja"] == "メモ"
    song.one("apply_vocal_preset", track_id=song.tid, preset=i); assert fx(song.track, "voice")["params"]["formant"] == -3 and fx(song.track, "voice")["mix"] == .5 and song.track["vocal"]["preset"] == i and "phaser" in chain(song.track)
    client.patch(f"{A}/vocal/presets/{i}", json={"chain": [{"type": "gate"}]}); assert fx(song.track, "voice")   # 適用済みの曲は変わらない
    for z in (i, q.json()["id"], d["id"]): assert client.delete(f"{A}/vocal/presets/{z}").status_code == 204
    assert client.get(f"{A}/vocal/presets/{i}").status_code == 404
    assert client.patch(A + "/vocal/presets/clean_vocal", json={"name": "x"}).status_code == 422 and client.delete(A + "/vocal/presets/clean_vocal").status_code == 422
    c = client.post(A + "/vocal/presets", json={"name": "c", "copy_from": "hyperpop"}).json(); assert c["chain"][0]["type"] == V.BUILTIN["hyperpop"]["chain"][0]["type"]; client.delete(f"{A}/vocal/presets/{c['id']}")


@pytest.mark.parametrize("bad,word", [([{"type": "nope"}], "nope"), ([{"type": "phaser"}], "phaser"), ([{"type": "voice", "params": {"formant": 13}}], "formant"), ([{"type": "voice", "params": {"zzz": 1}}], "zzz"), ([{"type": "voice", "mix": 2}], "mix"), ([{"type": "voice", "mix": True}], "mix"), ([{"type": "voice", "extra": 1}], "extra"), ([], "1つ以上"), ([{"type": "voice"}] * 33, "32"),
                                      ([{"type": "voice", "params": []}], "params"), ([{"type": ["voice"]}], "種類"), ([{"type": "vocal_dist", "params": {"type": "nope"}}], "type")])
def test_import_is_checked(client, bad, word):
    r = client.post(A + "/vocal/presets/import", json={"format": "djtk-vocal-preset", "version": 1, "name": "x", "chain": bad}); assert r.status_code == 422 and word in r.text, r.text
    r = client.post(A + "/presets", json={"kind": "vocal", "name": "x", "data": {"chain": bad}}); assert r.status_code == 422


def test_import_needs_our_format(client):
    for b in ({"name": "x", "chain": [{"type": "voice"}]}, {"format": "other", "version": 1, "name": "x", "chain": [{"type": "voice"}]}, {"format": "djtk-vocal-preset", "version": 2, "name": "x", "chain": [{"type": "voice"}]}): assert client.post(A + "/vocal/presets/import", json=b).status_code == 422
    r = client.post(A + "/presets", json={"kind": "effect:tape_stop", "name": "x", "data": {}}); assert r.status_code == 201; client.delete(f"{A}/presets/{r.json()['id']}")   # 下線入りの種類


# ---- 設定のAPI ----
def test_patch_settings_is_one_undo(client, song):
    before = song.doc; b = {"enabled": True, "pitch_correction": {"enabled": True, "mode": "hard", "key": "A", "scale": "minor", "retune_speed_ms": 5, "correction_amount": .9, "humanize": .1}, "formant_shift": 3, "distortion": {"enabled": True, "type": "tube", "drive_db": 12, "mix": .4}, "bitcrusher": {"enabled": True, "bit_depth": 10}, "output_limiter": True, "knobs": {"reverb": .5}}
    r = client.patch(f"{A}/tracks/{song.tid}/vocal", json=b); assert r.status_code == 200, r.text; v = r.json()["vocal"]
    assert v["enabled"] and v["pitch_correction"] == b["pitch_correction"] and v["formant_shift"] == 3 and v["distortion"] == b["distortion"] and v["bitcrusher"] == b["bitcrusher"] and v["output_limiter"] and v["knobs"]["reverb"] == .5
    assert [e["type"] for e in v["chain"]] == ["vocal_tune", "voice", "vocal_dist", "reverb", "limiter"] and v["latency_ms"] is None and v["latency_reason"]
    song.undo(); assert song.doc == before; song.redo()
    v = client.patch(f"{A}/tracks/{song.tid}/vocal", json={"distortion": {"enabled": False}}).json()["vocal"]; assert not v["distortion"]["enabled"] and v["bitcrusher"] == {"enabled": True, "bit_depth": 10}
    v = client.patch(f"{A}/tracks/{song.tid}/vocal", json={"bitcrusher": {"enabled": False}, "pitch_correction": {"enabled": False}, "output_limiter": False}).json()["vocal"]; assert not v["bitcrusher"]["enabled"] and not v["pitch_correction"]["enabled"] and not v["output_limiter"] and v["pitch_correction"]["key"] == "A"
    for bad in ({}, {"formant_shift": 40}, {"pitch_correction": {"key": "H"}}, {"zzz": 1}, {"preset": "nope"}, {"knobs": {"tune": 3}}): assert client.patch(f"{A}/tracks/{song.tid}/vocal", json=bad).status_code in (404, 422), bad
    r = client.post(f"{A}/tracks/{song.tid}/vocal/apply-preset", json={"preset": "kawaii_vocal"}); assert r.status_code == 200 and client.get(f"{A}/tracks/{song.tid}/vocal").json()["preset"] == "kawaii_vocal"
    assert client.get(f"{A}/tracks/none/vocal").status_code == 404


# ---- 解析と音程の編集 ----
def test_analysis_runs_once(client, song, calls):
    p = client.get(f"{A}/clips/{song.cid}/vocal/pitch").json(); assert p["analysis"] is None and p["reason"] == "not_analyzed" and p["edit"] is None
    song.one("auto_tune_clip", 409, clip_id=song.cid)
    r = song.analyze(); assert len(calls) == 1 and not r["cached"] and r["note_count"] == 3 and r["key"] is None and r["reason"] and r["range"]["low_note"] == "C4" and r["notes"][0]["cents"] == 30
    j = client.post(f"{A}/clips/{song.cid}/vocal/analyze").json(); assert j["id"] is None and j["status"] == "done" and j["result"]["cached"] and len(calls) == 1
    p = client.get(f"{A}/clips/{song.cid}/vocal/pitch").json(); assert [n["id"] for n in p["analysis"]["notes"]] == ["n0", "n24000", "n57600"] and len(p["analysis"]["f0"]) == 200
    f = V.voice_path(song.mid); assert f.exists(); client.delete(f"{A}/projects/{song.pid}"); assert client.delete(f"{A}/media/{song.mid}").status_code in (200, 204); assert not f.exists()


def test_broken_analysis_is_an_error(client, song, monkeypatch):
    monkeypatch.setattr(V, "run_voice", lambda *_: {"oops": 1}); j = client.post(f"{A}/clips/{song.cid}/vocal/analyze", json={"wait": True}).json(); assert j["status"] == "error" and not V.voice_path(song.mid).exists()


def test_edit_notes(client, song):
    song.analyze(); e = lambda code=200, **p: song.one("edit_vocal_pitch", code, clip_id=song.cid, **p); before = song.doc
    e(notes={"n0": {"shift": -.3}}); assert song.clip["vocal"] == {"notes": {"n0": {"start": 0, "end": 24000, "source": 60.3, "shift": -.3}}}
    e(notes={"n0": {"vibrato": 0, "formant": 2}}); assert song.clip["vocal"]["notes"]["n0"] == {"start": 0, "end": 24000, "source": 60.3, "shift": -.3, "vibrato": 0, "formant": 2}
    e(notes={"n0": {"shift": None, "vibrato": 1}}); assert song.clip["vocal"]["notes"]["n0"] == {"start": 0, "end": 24000, "source": 60.3, "formant": 2}
    e(bypass=True); assert song.clip["vocal"]["bypass"] and client.get(f"{A}/clips/{song.cid}/vocal/pitch").json()["edit"]["bypass"]; e(bypass=False); assert "bypass" not in song.clip["vocal"]
    e(notes={"n0": None}); assert "vocal" not in song.clip and song.doc == before | {"clips": song.doc["clips"]}
    r = client.patch(f"{A}/clips/{song.cid}/vocal/pitch", json={"notes": {"n24000": {"curve": [[24000, 62], [48000, 64]]}}}); assert r.status_code == 200 and song.clip["vocal"]["notes"]["n24000"]["curve"] == [[24000, 62], [48000, 64]]
    after = song.doc; song.undo(); song.redo(); assert song.doc == after
    N = {"start": 0, "end": 24000, "source": 60}
    for bad in ({"x": {"shift": 1}}, {"x": {**N, "end": 100}}, {"x": {**N, "end": 10 ** 7}}, {"x": {**N, "shift": 49}}, {"n0": {"shift": 1}, "y": {**N, "start": 12000}}, {"n0": {"curve": [[100, 60], [100, 61]]}}, {"n0": {"curve": [[100, 60], [30000, 61]]}}, {"n0": {"curve": [[100, 200]]}}, {"n0": {"to_start": 20000, "to_end": 20010}}, {"n0": {"start": None}}, {"あ": N}, {"n0": {"zzz": 1}}): e(422, notes=bad)
    e(422); assert song.doc == after


def test_split_and_join(song):
    song.analyze(); song.one("edit_vocal_pitch", clip_id=song.cid, notes={"n0": {"shift": 1, "to_start": 2400, "to_end": 26400}})
    r = song.one("split_vocal_note", clip_id=song.cid, note_id="n0", at=12000); assert r["note_ids"] == ["n0", "n12000"]; a, b = (song.clip["vocal"]["notes"][i] for i in r["note_ids"])
    assert (a["start"], a["end"], a["to_start"], a["to_end"]) == (0, 12000, 2400, 14400) and (b["start"], b["end"], b["to_start"], b["to_end"]) == (12000, 24000, 14400, 26400) and a["shift"] == b["shift"] == 1 and a["source"] == pytest.approx(60.3, abs=1e-3)
    song.one("split_vocal_note", 422, clip_id=song.cid, note_id="n0", at=100); song.one("split_vocal_note", 404, clip_id=song.cid, note_id="zz", at=100)
    song.one("join_vocal_notes", 422, clip_id=song.cid, note_ids=["n0", "n24000"])   # 間にn12000がある
    j = song.one("join_vocal_notes", clip_id=song.cid, note_ids=["n12000", "n0"])["note_id"]; assert j == "n0" and song.clip["vocal"]["notes"] == {"n0": {"start": 0, "end": 24000, "source": pytest.approx(60.3, abs=1e-3), "shift": 1, "to_start": 2400, "to_end": 26400}}


def test_screen_can_name_its_own_notes(song):
    """画面は、まだ文書に無い音符を同じ操作の中で先に書いてから、分割や自動補正をする。"""
    song.analyze(); raw = {"start": 0, "end": 24000, "source": 60.3}
    song.cmd(("edit_vocal_pitch", {"clip_id": song.cid, "notes": {"a0-24000": raw}}), ("split_vocal_note", {"clip_id": song.cid, "note_id": "a0-24000", "at": 12000})); assert [(n["start"], n["end"]) for n in song.clip["vocal"]["notes"].values()] == [(0, 12000), (12000, 24000)]
    song.undo(); r = song.cmd(("edit_vocal_pitch", {"clip_id": song.cid, "notes": {"a0-24000": raw}}), ("auto_tune_clip", {"clip_id": song.cid, "note_ids": ["a0-24000"]})); assert r[1]["tuned"] == 1 and song.clip["vocal"]["notes"]["a0-24000"]["shift"] == -.3


def test_auto_tune(client, song):
    song.analyze(); song.one("set_project", key="C", scale="major"); r = song.one("auto_tune_clip", clip_id=song.cid)
    assert r["tuned"] == 2 and [x["id"] for x in r["skipped"]] == ["n57600"] and set(song.clip["vocal"]["notes"]) == {"n0", "n24000"}   # 自信の無い音符は触らない
    n = song.clip["vocal"]["notes"]; assert n["n0"]["shift"] == -.3 and n["n24000"]["shift"] == -.2; song.undo(); assert "vocal" not in song.clip
    song.one("auto_tune_clip", clip_id=song.cid, note_ids=["n24000"], key="C#", scale="major", amount=.5, vibrato=.5, drift=1); n = song.clip["vocal"]["notes"]; assert n == {"n24000": {"start": 24000, "end": 48000, "source": 62.2, "shift": .4, "vibrato": .5, "drift": 1}}   # C#メジャーに62は無く、62.2に一番近いのは63。その半分だけ寄せる
    song.one("auto_tune_clip", clip_id=song.cid, note_ids=["n24000"], key="C#", scale="major", snap=False); assert song.clip["vocal"]["notes"]["n24000"]["shift"] == -.2
    song.undo(); song.undo(); song.one("update_clip", clip_id=song.cid, pitch=1); song.one("auto_tune_clip", clip_id=song.cid, note_ids=["n0"], key="C", scale="major"); assert song.clip["vocal"]["notes"]["n0"]["shift"] == pytest.approx(.7)   # 移調後の61.3は、音階の62へ
    assert client.post(f"{A}/clips/{song.cid}/vocal/auto-tune", json={"key": "H"}).status_code == 422 and client.post(f"{A}/clips/{song.cid}/vocal/auto-tune", json={"note_ids": ["zz"]}).status_code == 404


# ---- ハモリ・ダブリング・テイク ----
def test_harmony_tracks(client, song):
    song.one("set_vocal_knob", track_id=song.tid, knob="reverb", value=.5); song.one("update_track", track_id=song.tid, volume_db=-2); before = song.doc
    r = song.one("create_harmony", track_id=song.tid, voices=[{"interval": "third_up", "level_db": -8, "pan": -.5}, {"interval": "custom", "pitch": -5, "formant": -1, "detune": 6, "delay_ms": 20}], group=True); d = song.doc
    a, b = (d["tracks"][i] for i in r["track_ids"]); assert a["type"] == "audio" and a["pan"] == -.5 and a["volume_db"] == pytest.approx(song.track["volume_db"] - 8) and chain(a) == chain(b) == ["harmony"]
    p = fx(a, "harmony")["params"]; assert p["v1_interval"] == "third_up" and p["dry"] == -60 and p["v1_level"] == 0 and not p["v2_on"]; q = fx(b, "harmony")["params"]; assert (q["v1_interval"], q["v1_pitch"], q["v1_formant"], q["v1_detune"], q["v1_delay"]) == ("custom", -5, -1, 6, 20)
    for i, cs in zip(r["track_ids"], r["clip_ids"]): assert [d["clips"][c]["media_id"] for c in cs] == [song.mid] and all(d["clips"][c]["track_id"] == i and d["clips"][c]["start"] == 0 for c in cs)
    assert d["tracks"][r["group_id"]]["type"] == "group" and all(d["tracks"][i]["output"] == r["group_id"] for i in r["track_ids"]) and d["tracks"][song.tid] == before["tracks"][song.tid]
    song.undo(); assert song.doc == before
    for bad in ({"voices": []}, {"voices": [{"interval": "custom"}]}, {"voices": [{"interval": "midi"}]}, {"voices": [{"interval": "nope"}]}, {"voices": [{"interval": "unison", "pan": 2}]}): song.one("create_harmony", 422, track_id=song.tid, **bad)
    r = client.post(f"{A}/clips/{song.cid}/vocal/harmony", json={"voices": [{"interval": "octave_down"}]}); assert r.status_code == 201, r.text
    r = client.post(f"{A}/clips/{song.cid}/vocal/double", json={"spread": .8, "detune": 10, "delay_ms": 10}); assert r.status_code == 201, r.text; d = song.doc; new = list(d["tracks"].values())[-2:]
    assert sorted(t["pan"] for t in new) == [-.8, .8] and sorted(fx(t, "harmony")["params"]["v1_detune"] for t in new) == [-10, 10] and sorted(fx(t, "harmony")["params"]["v1_delay"] for t in new) == [10, 16]


def test_comp_takes(client, song):
    q = song.cmd(("create_audio_clip", {"track_id": song.tid, "media_id": song.mid, "start": 0}), ("create_audio_clip", {"track_id": song.tid, "media_id": song.mid, "start": 480})); two, three = q[0]["clip_id"], q[1]["clip_id"]   # 120bpmで2秒=3840tick
    before = song.doc; r = song.one("comp_takes", track_id=song.tid, start=960, end=1920, clip_id=two); d = song.doc; tm = V.TempoMap(d["tempo_map"])
    live = lambda t: [i for i, c in d["clips"].items() if not c["muted"] and c["start"] <= t < V.clip_end(c, tm)]; keep = d["clips"][r["clip_id"]]
    assert live(1400) == [r["clip_id"]] and keep["start"] == 960 and round(V.clip_end(keep, tm)) == 1920 and keep["offset"] == 24000 and keep["length"] == 24000 and len(live(700)) == 3 and len(live(2400)) == 3 and len(r["muted"]) == 2   # 範囲の外は変えない
    n = len(d["clips"]); r = song.one("comp_takes", track_id=song.tid, start=960, end=1920, clip_id=next(i for i in r["muted"] if d["clips"][i]["start"] == 960 and d["clips"][i]["offset"] == 12000)); d = song.doc; assert len(d["clips"]) == n and live(1400) == [r["clip_id"]]   # 選び直しても増えない
    song.undo(); song.undo(); assert song.doc == before
    song.one("comp_takes", 422, track_id=song.tid, start=9600, end=9900, clip_id=two); r = song.one("comp_takes", track_id=song.tid, start=0, end=9600, clip_id=three); assert (r["start"], round(r["end"])) == (480, 4320)   # 選んだテイクのある所まで


def test_comp_fades_only_where_the_sound_changes(client, song):
    m = client.post(A + "/media/import", files={"file": ("2.wav", wav(tone(330, 2)))}).json()["id"]; two = song.one("create_audio_clip", track_id=song.tid, media_id=m, start=0)["clip_id"]
    song.one("comp_takes", track_id=song.tid, start=0, end=1920, clip_id=two); d = song.doc; tail = next(i for i, c in d["clips"].items() if c["media_id"] == song.mid and c["start"] == 1920)
    live = lambda: [(c["media_id"], c["start"], c["fade_in"], c["fade_out"]) for c in sorted((c for c in song.doc["clips"].values() if not c["muted"]), key=lambda c: c["start"])]
    song.one("comp_takes", track_id=song.tid, start=1920, end=3840, clip_id=tail); assert live() == [(m, 0, 0, 240), (song.mid, 1920, 240, 0)]   # テイクが替わる所だけ5ms
    first = next(i for i, c in song.doc["clips"].items() if c["media_id"] == song.mid and c["start"] == 0); song.one("comp_takes", track_id=song.tid, start=0, end=1920, clip_id=first); assert live() == [(song.mid, 0, 0, 0), (song.mid, 1920, 0, 0)]   # 同じテイクが続く所では外す


# ---- クリップの編集に、音程の編集が付いてくる ----
def edited(song): song.analyze(); song.one("edit_vocal_pitch", clip_id=song.cid, notes={"n0": {"shift": 2}}); return song.clip["vocal"]


def test_copies_keep_edits(song):
    v = edited(song); c = song.cmd(("duplicate_clips", {"clip_ids": [song.cid]}))[0]; new = next(i for i in song.doc["clips"] if i != song.cid); assert song.doc["clips"][new]["vocal"] == v, c
    ids = song.one("split_clip", clip_id=song.cid, ticks=[960])["clip_ids"]; d = song.doc; assert [d["clips"][i]["vocal"] for i in ids] == [v, v]
    song.one("edit_vocal_pitch", clip_id=ids[0], notes={"n0": {"shift": 5}}); d = song.doc; assert d["clips"][ids[1]]["vocal"] == v == d["clips"][new]["vocal"]   # 片方を変えても、もう片方は変わらない


def test_join_and_normalize_use_the_edited_sound(song, monkeypatch):
    edited(song); drawn = []
    def fake(d, outs, a, b, tail=0, *_): drawn.append(d); sf.write(outs[0]["path"], np.full((b - a, 2), .25, np.float32), SR, subtype="FLOAT"); return {"missing_assets": []}
    ids = song.one("split_clip", clip_id=song.cid, ticks=[960])["clip_ids"]; r = song.one("join_clips", clip_ids=ids); d = song.doc; j = d["clips"][r["clip_id"]]; assert j["media_id"] == song.mid and j["vocal"] and not drawn   # 続きのままなら素材も編集も残る
    monkeypatch.setattr(render, "render_docs", fake); x = bounce.clip_audio(j); assert len(drawn) == 1 and x.shape == (96000, 1) and np.allclose(x, .25) and next(iter(drawn[0]["clips"].values()))["vocal"] == j["vocal"]
    song.one("normalize_clips", clip_ids=[r["clip_id"]], target_db=0); assert song.doc["clips"][r["clip_id"]]["gain_db"] == pytest.approx(20 * math.log10(4), abs=.05)


def test_zip_duplicate_snapshot_and_reload(client, song):
    v = edited(song); song.one("apply_vocal_preset", track_id=song.tid, preset="hard_tune"); snap = client.post(f"{A}/projects/{song.pid}/snapshots", json={"name": "s"}).json()["id"]; full = song.doc; t = song.track
    from app.models import Session  # noqa: F401  保存から読み直しても同じ
    from app.services import projects as P
    assert json.loads(P.dumps(P.load(song.pid)[1])) == full
    z = client.get(f"{A}/projects/{song.pid}/export-zip"); assert z.status_code == 200, z.text; q = client.post(A + "/projects/import-zip", files={"file": ("p.zip", z.content)}); assert q.status_code == 201, q.text; d2 = doc(client, q.json()["id"]); u = client.post(f"{A}/projects/{song.pid}/duplicate", json={}); assert u.status_code == 201, u.text; d3 = doc(client, u.json()["id"])
    for d in (d2, d3): x = next(k for k in d["tracks"].values() if k["type"] == "audio"); assert x["vocal"] == t["vocal"] and chain(x) == chain(t) and next(iter(d["clips"].values()))["vocal"] == v
    song.one("edit_vocal_pitch", clip_id=song.cid, notes={"n0": None}); song.one("set_vocal_mode", track_id=song.tid, enabled=False); r = client.post(f"{A}/projects/{song.pid}/snapshots/{snap}/restore"); assert r.status_code == 200, r.text; assert song.clip["vocal"] == v and song.track["vocal"] == t["vocal"]


# ---- 書き出し ----
def out(c, r): j = r.json(); assert r.status_code == 202 and j["status"] == "done", r.text; x, _ = sf.read(io.BytesIO(c.get(f"{A}/media/{j['result']['media_id']}/audio").content), dtype="float32", always_2d=True); return j["result"], x


def test_dry_render_is_the_recording(client, song):
    song.one("update_track", track_id=song.tid, volume_db=-12, pan=.7, mute=True); song.one("apply_vocal_preset", track_id=song.tid, preset="hyperpop"); song.one("update_clip", clip_id=song.cid, start=1920); go = lambda **b: out(client, client.post(f"{A}/clips/{song.cid}/vocal/render", json={"wait": True, **b})); src = media.read(song.mid)
    r, x = go(source="dry"); assert r["frames"] == 96000 and r["start_tick"] == 1920 and x.shape == (96000, 1) and np.abs(x - src).max() < 1e-4   # 音量・パン・ミュート・エフェクトの影響を受けない
    r, x = go(source="dry", start_tick=2880, end_tick=3840); assert r["frames"] == 24000 and np.abs(x - src[24000:48000]).max() < 1e-4
    n = len(song.doc["tracks"]); r, _ = go(source="dry", new_track=True); d = song.doc; assert len(d["tracks"]) == n + 1 and d["clips"][r["clip_id"]]["start"] == 1920 and d["clips"][r["clip_id"]]["media_id"] == r["media_id"]; song.undo(); assert len(song.doc["tracks"]) == n
    for b in ({"source": "x"}, {"start_tick": 3000, "end_tick": 2900}, {"start_tick": 99999}): assert client.post(f"{A}/clips/{song.cid}/vocal/render", json=b).status_code == 422, b


def test_what_each_source_contains(song):
    song.cmd(("set_vocal_knob", {"track_id": song.tid, "knob": "tune", "value": 1}), ("set_vocal_knob", {"track_id": song.tid, "knob": "reverb", "value": 1}), ("set_vocal_knob", {"clip_id": song.cid, "knob": "cute", "value": 1})); edited(song); d = song.doc
    f = lambda s: (lambda q: (chain(q["tracks"][song.tid]), chain(q["clips"][song.cid]), "vocal" in q["clips"][song.cid]))(V.solo_doc(d, song.cid, s))
    assert f("dry") == ([], [], False) and f("tuned") == (["vocal_tune"], [], True) and f("processed") == (["vocal_tune", "reverb"], ["voice"], True) and song.doc == d


def test_processed_render_keeps_the_tail(client, song):
    song.one("add_effect", track_id=song.tid, type="delay", mix=.5); r, x = out(client, client.post(f"{A}/clips/{song.cid}/vocal/render", json={"wait": True, "source": "processed"})); assert r["frames"] > 96000 and np.abs(x[96000:]).max() > .01
    q, y = out(client, client.post(f"{A}/clips/{song.cid}/vocal/render", json={"wait": True, "source": "processed", "start_tick": 1920})); assert np.abs(y[:48000] - x[48000:96000]).max() < 1e-4   # 途中からでも、曲で聴く音と同じ


def test_recording_stays_dry(client, calls):
    """録音は加工前のまま。どんな加工や編集をしても、素材のバイト列は変わらない。"""
    x = (tone(330, 1) * np.linspace(0, 1, SR, dtype="f4")).astype("<f4"); r = client.post(A + "/recordings", json={"channels": 1}).json()["id"]; [client.put(f"{A}/recordings/{r}/chunks/{n}", content=x[n * 24000:(n + 1) * 24000].tobytes()) for n in (0, 1)]; m = client.post(f"{A}/recordings/{r}/finish").json()["id"]
    get = lambda: client.get(f"{A}/media/{m}/audio").content; first = get(); y, _ = sf.read(io.BytesIO(first), dtype="float32"); assert np.array_equal(y, x)
    pid = client.post(A + "/projects", json={}).json()["id"]; q = cmd(client, pid, ("create_track", {"type": "audio", "name": "v"}), ("create_audio_clip", {"track_id": "$0.track_id", "media_id": m, "start": 0}), ("apply_vocal_preset", {"track_id": "$0.track_id", "preset": "hyperpop_extreme"})); c = q[1]["clip_id"]
    client.post(f"{A}/clips/{c}/vocal/analyze", json={"wait": True}); cmd(client, pid, ("edit_vocal_pitch", {"clip_id": c, "notes": {"n0": {"shift": 7}}}), ("set_vocal_knob", {"clip_id": c, "knob": "robot", "value": 1})); assert get() == first
    r, z = out(client, client.post(f"{A}/clips/{c}/vocal/render", json={"wait": True, "source": "dry"})); assert np.abs(z[:, 0] - x).max() < 1e-4 and get() == first


# ---- AIチャット ----
def test_chat_tools(song, monkeypatch):
    from app.services import llm
    monkeypatch.setenv("AI_PROVIDER", "anthropic"); monkeypatch.setenv("ANTHROPIC_API_KEY", "x"); got = {}
    def run(self, system, hist, tools, call):
        assert {"analyze_vocal", "get_vocal_settings", "list_vocal_presets"} <= {t["name"] for t in tools} and "at_end" in system
        for n, a in (("analyze_vocal", {"clip_id": song.cid}), ("get_vocal_settings", {"track_id": song.tid}), ("list_vocal_presets", {}), ("propose_commands", {"summary": "かわいく", "commands": [{"type": "set_vocal_effect", "parameters": {"clip_id": song.cid, "type": "voice", "params": {"formant": 3}}}]})): got[n] = str(call(n, a))
        return "はい"
    monkeypatch.setattr(llm.Anthropic, "run", run); r = song.c.post(f"{A}/projects/{song.pid}/chat", json={"text": "かわいくして"}); assert r.status_code == 200, r.text
    assert "n24000" in got["analyze_vocal"] and "knobs" in got["get_vocal_settings"] and "hyperpop" in got["list_vocal_presets"] and "effects" not in song.clip   # 承認するまで変わらない
    m = r.json()["messages"][-1]; q = song.c.post(f"{A}/projects/{song.pid}/chat/{m['id']}/apply"); assert q.status_code == 200, q.text; assert fx(song.clip, "voice")["params"]["formant"] == 3


# ---- 公開モード ----
@pytest.fixture
def two(calls, monkeypatch):
    for k, v in dict(SITE_URL=SITE, PUBLIC=True, GOOGLE_ID="gid", GOOGLE_SECRET="gsec", SIGNUP_PASSWORD=PW, ADMIN_EMAIL="boss@example.com", OPERATOR="<運営>", CONTACT="help@example.com").items(): monkeypatch.setattr(config, k, v)
    return join("vm-a", "vm-a@example.com"), join("vm-b", "vm-b@example.com")


def test_public_privacy_and_quota(two, calls, monkeypatch):
    a, b = two; s = Song(a); ok(a.post(f"{A}/clips/{s.cid}/vocal/analyze", json={"wait": True})); i = ok(a.post(A + "/vocal/presets", json={"name": "ひみつの声", "chain": [{"type": "voice"}]}))["id"]
    for m, u in (("GET", f"/tracks/{s.tid}/vocal"), ("PATCH", f"/tracks/{s.tid}/vocal"), ("POST", f"/tracks/{s.tid}/vocal/apply-preset"), *(("POST", f"/clips/{s.cid}/vocal/{k}") for k in ("analyze", "auto-tune", "harmony", "double", "render")), ("GET", f"/clips/{s.cid}/vocal/pitch"), ("PATCH", f"/clips/{s.cid}/vocal/pitch"),
                 ("GET", f"/vocal/presets/{i}"), ("GET", f"/vocal/presets/{i}/export"), ("POST", f"/vocal/presets/{i}/duplicate"), ("PATCH", f"/vocal/presets/{i}"), ("DELETE", f"/vocal/presets/{i}")):
        r = b.request(m, A + u, **({} if m == "GET" else {"json": {}})); assert r.status_code == 404 and "ひみつ" not in r.text, (m, u, r.status_code, r.text)
    assert i not in b.get(A + "/vocal/presets").text; t = Song(b)
    for body in ({"name": "x", "track_id": s.tid}, {"name": "x", "clip_id": s.cid}, {"name": "x", "copy_from": i}): assert b.post(A + "/vocal/presets", json=body).status_code == 404
    t.one("apply_vocal_preset", 404, track_id=t.tid, preset=i); assert len(calls) == 1
    # 保存する解析も容量に数え、足りなければ残さない
    me = ok(b.get(A + "/session"))["user"]["id"]; used = lambda: (quota._seen.clear(), quota.measure(me))[1]; n = used(); ok(b.post(f"{A}/clips/{t.cid}/vocal/analyze", json={"wait": True})); assert used() - n >= V.voice_path(t.mid).stat().st_size
    u = Song(b, tone(330, 2)); monkeypatch.setattr(config, "USER_STORAGE", used() + 100); quota._seen.clear(); j = b.post(f"{A}/clips/{u.cid}/vocal/analyze", json={"wait": True}).json(); assert j["status"] == "error" and not V.voice_path(u.mid).exists()
    assert b.post(f"{A}/clips/{u.cid}/vocal/render", json={"source": "dry"}).status_code == 413
    monkeypatch.setattr(config, "USER_STORAGE", 1); quota._seen.clear(); assert b.post(A + "/vocal/presets", json={"name": "x", "chain": [{"type": "voice"}]}).status_code == 413


# ---- 本物のエンジン ----
REAL = V.run_voice


def sung(*notes, sec=1.0):
    """倍音のある、音程がはっきりした声の代わり。"""
    out = []
    for m in notes: f = 440 * 2 ** ((m - 69) / 12); n = round(sec * SR); t = np.arange(n) / SR; x = sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, 12)); e = np.minimum(1, np.minimum(t, sec - t) / .03); out.append(.2 * x * e)
    return np.concatenate(out).astype("f4")


def heard(x, a, b):
    """範囲の音程(MIDI)。自己相関で測る。"""
    y = x[round(a * SR):round(b * SR), 0].astype("f8"); f = np.fft.rfft(y, 2 * len(y)); r = np.fft.irfft(f * f.conj()); lo, hi = SR // 800, SR // 90; k = lo + int(np.argmax(r[lo:hi])); p, q, s = r[k - 1:k + 2]; return 69 + 12 * math.log2(SR / (k + .5 * (p - s) / (p - 2 * q + s)) / 440)


def test_with_the_real_engine(client, monkeypatch):
    monkeypatch.setattr(V, "run_voice", REAL); s = Song(client, sung(57.4, 62.3)); r = s.analyze(); ns = r["notes"]; assert len(ns) == 2 and [n["source"] for n in ns] == [pytest.approx(57.4, abs=.05), pytest.approx(62.3, abs=.05)] and all(n["confidence"] > .8 for n in ns)
    s.one("set_project", key="C", scale="major"); assert s.one("auto_tune_clip", clip_id=s.cid)["tuned"] == 2
    _, x = out(client, client.post(f"{A}/clips/{s.cid}/vocal/render", json={"wait": True, "source": "tuned"})); assert heard(x, .3, .7) == pytest.approx(57, abs=.1) and heard(x, 1.3, 1.7) == pytest.approx(62, abs=.1)
    _, y = out(client, client.post(f"{A}/clips/{s.cid}/vocal/render", json={"wait": True, "source": "dry"})); assert heard(y, .3, .7) == pytest.approx(57.4, abs=.05)
    m = client.post(A + "/media/import", files={"file": ("2.wav", wav(sung(60)))}).json()["id"]; c2 = s.one("create_audio_clip", track_id=s.tid, media_id=m, start=3840)["clip_id"]; j = s.one("join_clips", clip_ids=[s.cid, c2])["clip_id"]; c = s.doc["clips"][j]; z = media.read(c["media_id"])
    assert "vocal" not in c and heard(z, .3, .7) == pytest.approx(57, abs=.1) and heard(z, 2.3, 2.7) == pytest.approx(60, abs=.1); client.delete(f"{A}/projects/{s.pid}")   # 結合しても、直した音程が残る


def test_harmony_has_only_the_new_voice(client, monkeypatch):
    s = Song(client, sung(60, 60)); t = s.one("create_harmony", track_id=s.tid, voices=[{"interval": "custom", "pitch": 7, "humanize": 0}]); c = t["clip_ids"][0][0]
    _, x = out(client, client.post(f"{A}/clips/{c}/vocal/render", json={"wait": True})); assert heard(x, .4, .8) == pytest.approx(67, abs=.15)
    y = x[round(.4 * SR):round(.8 * SR), 0]; w = np.abs(np.fft.rfft(y * np.hanning(len(y)))); at = lambda m: w[max(0, (k := round(440 * 2 ** ((m - 69) / 12) * len(y) / SR)) - 2):k + 3].max(); assert at(60) < at(67) * .02; client.delete(f"{A}/projects/{s.pid}")


@pytest.mark.parametrize("i", ["clean_vocal", "hyperpop", "vocal_chop"])
def test_presets_sound(client, i):
    s = Song(client, sung(60, 62)); s.one("apply_vocal_preset", track_id=s.tid, preset=i); r, x = out(client, client.post(f"{A}/clips/{s.cid}/vocal/render", json={"wait": True})); assert np.isfinite(x).all() and .02 < np.abs(x).max() <= 1.5; client.delete(f"{A}/projects/{s.pid}")
