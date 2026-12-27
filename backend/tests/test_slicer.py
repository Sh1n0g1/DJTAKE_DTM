"""PROMPT 29.14 の検証。テスト音声はすべてプログラムで生成する。"""
import hashlib
import io
import zipfile

import numpy as np
import pytest
import soundfile as sf

from app.config import SPEC, SR
from app.dsp import slicer as D

BASE = {k: d["default"] for k, d in SPEC["slicer"]["params"].items()}
sec = lambda v: int(round(v * SR))


def tone(f, dur, a=0.5, ch=1):
    y = a * np.sin(2 * np.pi * f * np.arange(sec(dur)) / SR); return np.repeat(y[:, None], ch, 1).astype(np.float32)


def quiet(dur, a=0.0, ch=1, seed=0):
    return (np.random.default_rng(seed).normal(0, a, (sec(dur), ch)) if a else np.zeros((sec(dur), ch))).astype(np.float32)


def cat(*p): return np.concatenate(p)


def cut(x, **kw):
    p = {**BASE, **kw}; return D.detect(x, p, D.envelope(x, SR, p["rms_window_ms"], p["hop_length_ms"]), lambda: D.onset_strength(x), lambda: D.pitch_track(x)[0])


def five(ch=1): return cat(quiet(.3, ch=ch), *[p for f in (220, 262, 330, 440, 523) for p in (tone(f, .4, ch=ch), quiet(.3, ch=ch))])


def test_five_sounds():
    r = cut(five()); assert len(r) == 5
    for i, (a, b) in enumerate(r):
        on = sec(.3 + .7 * i); assert on - sec(.017) <= a <= on; assert on + sec(.4) <= b <= on + sec(.47)


def test_noise_below_threshold_is_excluded():
    x = quiet(3, 10 ** (-55 / 20)); x[sec(1):sec(1.5)] += tone(440, .5); r = cut(x); assert len(r) == 1 and abs(r[0][0] - sec(1)) < sec(.03)
    assert cut(quiet(2, 10 ** (-55 / 20))) == []


def test_gap_shorter_than_min_silence():
    x = cat(tone(440, .3), quiet(.06), tone(440, .3)); assert len(cut(x)) == 1; assert len(cut(x, min_silence_ms=30)) == 2


def test_hysteresis_prevents_splits():
    # スレッショルドとリリースの間まで下がるだけなら分割しない
    x = cat(tone(440, .3), tone(440, .3, 10 ** (-40 / 20)), tone(440, .3)); assert len(cut(x)) == 1


def test_short_attack_is_kept():
    x = quiet(1); k = sec(.5); x[k:k + 48] = .9; x[k + 48:k + sec(.2)] = tone(200, .2)[48:] * .1
    a, b = cut(x)[0]; assert k - sec(.02) <= a <= k
    for mode in ("transient", "hybrid"):
        r = cut(x, mode=mode); assert any(k - sec(.03) <= a <= k for a, _ in r), mode


def test_head_and_tail():
    x = cat(tone(440, .3), quiet(.5), tone(330, .3)); r = cut(x); assert len(r) == 2; assert r[0][0] == 0 and r[-1][1] == len(x)


def test_silence_gives_zero():
    for m in ("silence", "transient", "peak", "pitch", "grid", "hybrid"): assert cut(quiet(1), mode=m) == [], m


def test_one_sided_and_antiphase_stereo():
    m = five()[:, 0]; z = np.zeros_like(m)
    for x in (np.stack([m, z], 1), np.stack([z, m], 1), np.stack([m, -m], 1)):
        for mode in ("silence", "hybrid"): assert len(cut(x, mode=mode)) == 5, mode


def hits(n=8, gap=.25):
    """無音のない減衰音の連続。"""
    x = np.zeros((sec(n * gap), 1), np.float32); t = np.arange(len(x)) / SR; x[:, 0] = .02 * np.sin(2 * np.pi * 60 * t); rng = np.random.default_rng(1)
    for i in range(n):
        k = sec(i * gap); d = np.exp(-np.arange(sec(gap)) / SR * 18); x[k:k + len(d), 0] += .6 * d * rng.normal(0, .5, len(d))
    return np.clip(x, -1, 1)


def test_transients_without_silence():
    r = cut(hits(), mode="transient", pre_roll_ms=0, zero_crossing=False); assert len(r) == 8
    for i, (a, _) in enumerate(r): assert sec(i * .25) - sec(.006) <= a <= sec(i * .25) + 48
    assert len(cut(tone(440, 2), mode="transient")) == 1


def test_peak_mode():
    t = np.arange(sec(2)) / SR; x = tone(300, 2) * (.02 + np.sin(np.pi * 2 * t) ** 2)[:, None].astype(np.float32); r = cut(x, mode="peak"); assert len(r) == 4
    for i in range(3): assert abs(r[i][1] - sec(.5 * (i + 1))) < sec(.03)


def test_pitch_change_but_not_vibrato():
    x = cat(tone(220, .5), tone(262, .5), tone(330, .5)); r = cut(x, mode="pitch"); assert len(r) == 3 and abs(r[1][0] - sec(.5)) < sec(.04)
    t = np.arange(sec(2)) / SR; f = 330 * 2 ** (.8 * np.sin(2 * np.pi * 5.5 * t) / 12); v = (.5 * np.sin(2 * np.pi * np.cumsum(f) / SR)).astype(np.float32)[:, None]; assert len(cut(v, mode="pitch")) == 1


def test_grid_and_limits():
    x = tone(100, 4); r = cut(x, mode="grid", grid="1/4", bpm=120, zero_crossing=False); assert [a for a, _ in r] == [sec(.5 * i) for i in range(8)]; assert len(cut(x, mode="grid", grid="bar", bpm=120)) == 2
    r = cut(x, max_duration_ms=1000); assert max(b - a for a, b in r) <= sec(1) + sec(.07) and all(p[1] == q[0] for p, q in zip(r, r[1:]))


def test_short_policy_and_keep_silence():
    x = cat(quiet(.3), tone(440, .02), quiet(.2), tone(440, .4), quiet(.5)); assert len(cut(x)) == 1
    r = cut(x, short_policy="merge"); assert len(r) == 1 and r[0][0] <= sec(.3)
    r = cut(five(), remove_silence=False); assert r[0][0] == 0 and r[-1][1] == len(five()) and all(p[1] == q[0] for p, q in zip(r, r[1:]))


def test_zero_crossing():
    x = tone(110, 1); p = D.zero_cross(x, 1000, 760, 1240); assert x[p - 1, 0] * x[p, 0] <= 0


def test_auto_threshold():
    x = quiet(4, 10 ** (-58 / 20)); [x.__setitem__(slice(sec(k), sec(k + .5)), x[sec(k):sec(k + .5)] + tone(300, .5, .2)) for k in (.5, 1.7, 3)]
    e = D.envelope(x); t = D.estimate_threshold(e); assert t["reliable"] and abs(t["noise_floor_db"] + 58) < 2 and -55 < t["threshold_db"] < -18; assert len(cut(x, threshold_db=t["threshold_db"], release_threshold_db=t["release_threshold_db"])) == 3
    for y in (tone(440, 2), quiet(2)):
        t = D.estimate_threshold(D.envelope(y)); assert not t["reliable"] and t["noise_floor_db"] is None and t["message"]


# ---- API ----
def upload(client, x, name="t.wav"):
    b = io.BytesIO(); sf.write(b, x, SR, format="WAV", subtype="FLOAT"); r = client.post("/api/v1/media/import", files={"file": (name, b.getvalue(), "audio/wav")}); assert r.status_code < 300, r.text; return r.json()["id"]


@pytest.fixture()
def mid(client): return upload(client, five())


def ok(r):
    assert r.status_code < 300, r.text; return r.json()


def test_api_flow(client, mid):
    from app.services import media
    h = lambda: hashlib.sha256(media.wav_path(mid).read_bytes()).hexdigest(); before = h()
    s = ok(client.post(f"/api/v1/media/{mid}/auto-slice", json={"mode": "silence", "threshold_db": -40, "release_threshold_db": -46, "min_silence_ms": 100, "min_duration_ms": 50, "pre_roll_ms": 10, "post_roll_ms": 50, "zero_crossing": True, "detect_pitch": True, "normalize": False, "mapping": {"mode": "chromatic", "start_note": 36}}))
    sid, u = s["id"], f"/api/v1/slice-sessions/{s['id']}"; assert s["count"] == 5 and [q["note"] for q in s["slices"]] == ["A3", "C4", "E4", "A4", "C5"]
    assert abs(s["slices"][3]["pitch_hz"] - 440) < 1 and s["slices"][0]["name"] == "Sample_001" and abs(s["slices"][0]["peak_dbfs"] + 6.02) < .1
    # 手動変更が保存され、Undo/Redoできる
    q = s["slices"][1]; n = ok(client.patch(f"/api/v1/slices/{q['id']}", json={"start_frame": q["start_frame"] + 480, "locked": True})); assert n["start_frame"] == q["start_frame"] + 480
    s2 = ok(client.get(u + "?envelope=true")); assert s2["slices"][1]["start_frame"] == n["start_frame"] and s2["envelope"]["hop_frames"] == 240 and len(s2["envelope"]["db"]) > 700
    assert ok(client.post(u + "/undo"))["slices"][1]["start_frame"] == q["start_frame"]; assert ok(client.post(u + "/redo"))["slices"][1]["start_frame"] == n["start_frame"]
    # 再解析してもロックした境界は残る
    s3 = ok(client.post(u + "/reanalyze", json={"params": {"pre_roll_ms": 30}})); assert s3["count"] == 5 and s3["slices"][1]["id"] == q["id"] and s3["slices"][1]["start_frame"] == n["start_frame"]
    # 分割・結合・一括処理
    a = s3["slices"][0]; s4 = ok(client.post(f"/api/v1/slices/{a['id']}/split", json={"frame": (a["start_frame"] + a["end_frame"]) // 2})); assert s4["count"] == 6 and s4["slices"][0]["end_frame"] == s4["slices"][1]["start_frame"]
    s5 = ok(client.post(f"/api/v1/slices/{a['id']}/merge", json={"direction": "next"})); assert s5["count"] == 5 and s5["slices"][0]["end_frame"] == a["end_frame"]
    s6 = ok(client.patch(u, json={"op": "batch", "action": "normalize"})); assert all(abs(q["gain_db"] - 5.02) < .1 for q in s6["slices"])
    # 書き出し
    e = ok(client.post(u + "/export", json={"format": "wav24"})); assert e["count"] == 5 and e["url"].startswith("/api/v1/exports/")
    from app.models import ExportRow, Session
    with Session() as db: z = zipfile.ZipFile(db.get(ExportRow, e["export_id"]).path)
    w = [f for f in z.namelist() if f.endswith(".wav")]; y, sr = sf.read(io.BytesIO(z.read(w[0]))); assert len(w) == 5 and sr == SR and len(y) == a["end_frame"] - a["start_frame"] and abs(np.abs(y).max() - 10 ** (-1 / 20)) < .01; assert b"ISFT\x0b\0\0\0DJTK17-DTM" in z.read(w[0])
    assert ok(client.post(f"/api/v1/slices/{a['id']}/preview"))["url"].startswith("/api/v1/exports/")
    assert ok(client.delete(f"/api/v1/slices/{a['id']}"))["count"] == 4 and client.get(f"/api/v1/slices/{a['id']}").status_code == 404
    assert h() == before


def test_api_mapping_and_undo(client, mid):
    from app.services import projects
    pid = projects.create()["id"]; doc = lambda: projects.load(pid)[1]
    s = ok(client.post(f"/api/v1/media/{mid}/auto-slice", json={"mapping": {"mode": "chromatic", "start_note": 40}})); u = f"/api/v1/slice-sessions/{s['id']}"
    zones = lambda r: list(doc()["samplers"][r["sampler_id"]]["zones"].values())
    # 検出した音程が正しい鍵盤に反映される
    r = ok(client.post(u + "/auto-map", json={"project_id": pid, "mapping": {"mode": "pitch"}})); assert sorted(z["key_low"] for z in zones(r)) == [57, 60, 64, 69, 72] and all(z["key_low"] == z["key_high"] == z["root_note"] for z in zones(r)) and doc()["tracks"][r["track_id"]]["sampler_id"] == r["sampler_id"]
    projects.undo_redo(pid, False); assert not doc()["samplers"] and len(doc()["tracks"]) == 1
    projects.undo_redo(pid, True); assert r["sampler_id"] in doc()["samplers"]
    r = ok(client.post(u + "/auto-map", json={"project_id": pid, "create_midi": True})); assert sorted(z["key_low"] for z in zones(r)) == [40, 41, 42, 43, 44] and not any(z["key_track"] for z in zones(r))
    c = doc()["clips"][r["clip_id"]]; ns = sorted(c["notes"].values(), key=lambda n: n["start"]); assert [n["pitch"] for n in ns] == [40, 41, 42, 43, 44] and abs(ns[1]["start"] - .7 * 150 / 60 * 960) < 12
    r = ok(client.post(u + "/auto-map", json={"project_id": pid, "mapping": {"mode": "instrument", "root_slice_id": s["slices"][3]["id"]}})); z = zones(r)[0]; assert (z["key_low"], z["key_high"], z["root_note"]) == (0, 127, 69)
    r = ok(client.post(u + "/auto-map", json={"project_id": pid, "mapping": {"mode": "drum", "start_note": 36}})); assert doc()["samplers"][r["sampler_id"]]["params"]["drum_mode"]
    # クリップ配置と既存クリップの分割
    r = ok(client.post(u + "/apply", json={"project_id": pid, "target": "clips"})); assert len(r["clip_ids"]) == 5 and doc()["clips"][r["clip_ids"][1]]["offset"] == s["slices"][1]["start_frame"]
    x = projects.execute(pid, [{"type": "create_audio_clip", "parameters": {"track_id": r["track_id"], "media_id": mid, "start": 9600}}]); r = ok(client.post(u + "/apply", json={"project_id": pid, "target": "split_clip", "clip_id": x["results"][0]["clip_id"]})); assert len(r["clip_ids"]) == 11


def test_mapping_change_keeps_manual_boundaries(client, mid):
    s = ok(client.post(f"/api/v1/media/{mid}/auto-slice", json={})); u = f"/api/v1/slice-sessions/{s['id']}"; q = s["slices"][1]
    n = ok(client.patch(f"/api/v1/slices/{q['id']}", json={"start_frame": q["start_frame"] + 480})); assert not n["locked"]
    # 割り当て方だけの変更では検出し直さず、ロックしていない手動の境界も残る
    r = ok(client.post(u + "/reanalyze", json={"params": {"auto_mapping": "drum"}})); assert r["params"]["auto_mapping"] == "drum"
    assert [(x["id"], x["start_frame"]) for x in r["slices"]] == [(x["id"], n["start_frame"] if x["id"] == q["id"] else x["start_frame"]) for x in s["slices"]]
    # 検出の設定を変えた時は、今まで通り検出し直す
    r = ok(client.post(u + "/reanalyze", json={"params": {"auto_mapping": "pitch", "pre_roll_ms": s["params"]["pre_roll_ms"]}})); assert r["slices"][1]["start_frame"] == q["start_frame"]


def test_pitch_duplicates_and_detect_endpoints(client):
    from app.services import projects
    m = upload(client, cat(tone(440, .3, .1), quiet(.3), tone(440, .3, .5), quiet(.3), quiet(.3, .2, seed=3), quiet(.3))); s = ok(client.post(f"/api/v1/media/{m}/auto-slice", json={})); u = f"/api/v1/slice-sessions/{s['id']}/auto-map"
    assert [q["root_note"] for q in s["slices"]] == [69, 69, None]; pid = projects.create()["id"]
    for mode, want in (("round_robin", 2), ("random", 2), ("velocity", 2), ("manual", 1)):
        r = ok(client.post(u, json={"project_id": pid, "mapping": {"mode": "pitch", "duplicates": mode}})); q = projects.load(pid)[1]["samplers"][r["sampler_id"]]; z = sorted(q["zones"].values(), key=lambda z: z["vel_low"]); assert len(z) == want and r["warnings"]
        if mode == "velocity": assert (z[0]["vel_high"] + 1, z[1]["vel_high"]) == (z[1]["vel_low"], 127) and z[0]["start"] < z[1]["start"]
    d = ok(client.post(f"/api/v1/media/{m}/detect-silence", json={})); assert d["count"] == 3 and len(d["silences"]) == 3
    assert ok(client.post(f"/api/v1/media/{m}/detect-transients", json={}))["count"] >= 3; assert "threshold_db" in ok(client.post(f"/api/v1/media/{m}/detect-threshold"))
    assert client.post(f"/api/v1/media/{m}/auto-slice", json={"threshold_db": 5}).status_code == 422
    for name in SPEC["slicer"]["presets"]: ok(client.post(f"/api/v1/media/{m}/auto-slice", json={"preset": name}))


def test_manual_mode(client, mid):
    s = ok(client.post(f"/api/v1/media/{mid}/auto-slice", json={"mode": "manual"})); u = f"/api/v1/slice-sessions/{s['id']}"; assert s["count"] == 1
    s = ok(client.patch(u, json={"op": "split", "id": s["slices"][0]["id"], "frame": 48000})); assert s["count"] == 2; assert ok(client.post(u + "/reanalyze", json={"params": {}}))["count"] == 2
