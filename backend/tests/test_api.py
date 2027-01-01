import io
import json
import subprocess
import zipfile

import numpy as np
import pytest
import soundfile as sf
from conftest import tone, wav

V = "/api/v1"


@pytest.fixture
def pid(client): return client.post(f"{V}/projects", json={"name": "t", "bpm": 120}).json()["id"]
def run(client, pid, *c, **k): return client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p} for t, p in c], **k})
def doc(client, pid): return client.get(f"{V}/projects/{pid}").json()
def dl(client, r): x, sr = sf.read(io.BytesIO(client.get(r["result"]["url"]).content), always_2d=True); return x, sr


def test_auth(client):
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app, base_url="http://localhost"); assert c.get(f"{V}/projects").status_code == 401 and c.get(f"{V}/projects", headers={"Authorization": "Bearer x"}).status_code == 401
    assert c.get(f"{V}/session", headers={"Origin": "http://evil.example"}).status_code == 403 and TestClient(app, base_url="http://evil.example").get(f"{V}/session").status_code == 403
    assert c.get(f"{V}/session").status_code == 200 and c.get(f"{V}/projects").status_code == 200
    assert c.post(f"{V}/projects", json={}, headers={"Origin": "http://evil.example"}).status_code == 401


def test_batch_undo_redo(client, pid):
    before = doc(client, pid)["document"]; r = run(client, pid, ("create_track", {"type": "instrument"}), ("create_midi_clip", {"track_id": "$0.track_id", "notes": [{"pitch": 60 + i % 12, "start": i * 120, "duration": 100} for i in range(100)]})).json()
    after = doc(client, pid)["document"]; assert len(after["clips"][r["results"][1]["clip_id"]]["notes"]) == 100
    client.post(f"{V}/projects/{pid}/undo"); assert doc(client, pid)["document"] == before
    client.post(f"{V}/projects/{pid}/redo"); assert doc(client, pid)["document"] == after
    assert client.post(f"{V}/projects/{pid}/redo").status_code == 409


def test_atomic_dryrun_idempotent_conflict(client, pid):
    d0 = doc(client, pid); r = run(client, pid, ("create_track", {"type": "audio"}), ("set_track_volume", {"track_id": "nope", "volume_db": 0})); assert r.status_code == 404 and doc(client, pid) == d0
    r = run(client, pid, ("create_track", {"type": "audio"}), dry_run=True).json(); assert r["changes"] and doc(client, pid) == d0
    a = run(client, pid, ("create_track", {"type": "audio", "id": "A"}), idempotency_key="k").json(); b = run(client, pid, ("create_track", {"type": "audio", "id": "A"}), idempotency_key="k").json(); assert b["replayed"] and a["transaction_id"] == b["transaction_id"]
    base = a["revision"]; run(client, pid, ("set_track_volume", {"track_id": "A", "volume_db": -3})); r = run(client, pid, ("set_track_volume", {"track_id": "A", "volume_db": -9}), base_revision=base); assert r.status_code == 409 and r.json()["error"]["code"] == "revision_conflict"
    assert run(client, pid, ("set_track_volume", {"track_id": "A", "volume_db": -9}), base_revision=base, on_conflict="merge").status_code == 409 and run(client, pid, ("set_track_pan", {"track_id": "A", "pan": .5}), base_revision=base, on_conflict="merge").status_code == 200


def test_validation(client, pid):
    run(client, pid, ("create_track", {"type": "group", "id": "G1"}), ("create_track", {"type": "group", "id": "G2", "output": "G1"}))
    for c in [("update_track", {"track_id": "G1", "output": "G2"}), ("add_effect", {"track_id": "G1", "type": "eq", "params": {"low_gain": 99}}), ("add_effect", {"track_id": "G1", "type": "eq", "params": {"x": 1}}), ("nope", {}), ("set_tempo", {"bpm": 1}), ("set_automation", {"track_id": "G1", "param": "fx:x:y", "points": []})]: assert run(client, pid, c).status_code == 422, c


def test_group_tracks(client, pid):
    mk = lambda i, **k: ("create_track", {"type": k.pop("type", "audio"), "id": i, **k}); T = lambda: doc(client, pid)["document"]["tracks"]
    order = lambda: [i for i, t in sorted(T().items(), key=lambda x: x[1]["order"]) if t["type"] != "master"]
    run(client, pid, mk("BUS", type="group"), *[mk(i) for i in "ABCD"], mk("E", output="BUS"), mk("F", output="BUS")); before = T()
    # 離れたトラックも、先頭の位置に並べてまとめる。出力先が同じなら、グループもそこへ出す
    r = run(client, pid, ("group_tracks", {"track_ids": ["D", "B"], "name": "歌", "id": "G"})).json()["results"][0]; assert r == {"track_id": "G", "track_ids": ["B", "D"], "rerouted": []}
    assert order() == ["BUS", "A", "G", "B", "D", "C", "E", "F"] and [T()[i]["output"] for i in "GBD"] == ["", "G", "G"]
    run(client, pid, ("group_tracks", {"track_ids": ["E", "F"], "id": "H"})); assert [T()[i]["output"] for i in "HEF"] == ["BUS", "H", "H"]
    # 出力先がそろわなければMasterへ出し、通り道が変わったトラックを返す。中身とグループを両方選んだら、グループごと移す
    r = run(client, pid, ("group_tracks", {"track_ids": ["G", "B", "H"], "id": "K"})).json()["results"][0]; assert r["track_ids"] == ["G", "H"] and r["rerouted"] == ["H"] and [T()[i]["output"] for i in "KGHB"] == ["", "K", "K", "G"]
    # 解除しても中身は残り、1つ外へ出る
    run(client, pid, ("update_track", {"track_id": "G", "volume_db": -3})); r = run(client, pid, ("ungroup_tracks", {"track_id": "G"})).json()["results"][0]; assert r == {"track_ids": ["B", "D"], "lost": ["volume_db"]} and "G" not in T() and T()["B"]["output"] == T()["D"]["output"] == "K"
    # 間に別のトラックが挟まっていても、中身は続けて並ぶ
    run(client, pid, ("group_tracks", {"track_ids": ["A", "C"], "id": "Z"})); run(client, pid, ("reorder_track", {"track_id": "BUS", "index": 1})); run(client, pid, ("ungroup_tracks", {"track_id": "Z"})); assert order()[:3] == ["A", "C", "BUS"]
    for _ in range(8): client.post(f"{V}/projects/{pid}/undo")
    assert T() == before; m = next(i for i, t in before.items() if t["type"] == "master")
    for c, code in [(("group_tracks", {"track_ids": ["A", m]}), 422), (("group_tracks", {"track_ids": []}), 422), (("group_tracks", {"track_ids": ["nope"]}), 404), (("ungroup_tracks", {"track_id": "A"}), 422)]: assert run(client, pid, c).status_code == code, c


def test_split_trim_reverse_render_identity(client, pid, upload):
    """分割しても出音が変わらないこと(リバースとストレッチを含む)。"""
    m = upload(tone(300, 1) * np.linspace(.2, 1, 48000, dtype=np.float32)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"id": "c", "track_id": "A", "media_id": m["id"]}), ("remove_effect", {"effect_id": next(iter(next(t for t in doc(client, pid)["document"]["tracks"].values() if t["type"] == "master")["effects"]))}))
    render = lambda: dl(client, client.post(f"{V}/projects/{pid}/render", json={"wait": True, "format": "wav32f", "include_tail": False}).json())[0]
    a = render(); assert len(a) == 48000
    for p in ({}, {"reverse": True}):
        run(client, pid, ("update_clip", {"clip_id": "c", "reverse": False, **p})); a = render(); run(client, pid, ("split_clip", {"clip_id": "c", "ticks": [480, 1200]})); b = render(); assert np.abs(a - b).max() < 1e-4; client.post(f"{V}/projects/{pid}/undo")
    run(client, pid, ("trim_clip", {"clip_id": "c", "start": 960})); c = doc(client, pid)["document"]["clips"]["c"]; assert c["start"] == 960 and c["length"] == 24000 and c["offset"] == 0
    run(client, pid, ("update_clip", {"clip_id": "c", "reverse": False, "start": 0}), ("update_clip", {"clip_id": "c", "stretch": 2.0})); assert len(render()) == 48000


def test_tempo_timebase(client, pid, upload):
    m = upload(tone(440, 1)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), *[("create_audio_clip", {"id": k, "track_id": "A", "media_id": m["id"], "start": 1920, "timebase": k}) for k in ("position", "linear", "stretch")]); run(client, pid, ("set_tempo", {"bpm": 60})); c = doc(client, pid)["document"]["clips"]
    assert c["position"]["start"] == 1920 and c["linear"]["start"] == 960 and c["stretch"]["start"] == 1920 and abs(c["stretch"]["stretch"] - 2) < 1e-3


def test_export_formats(client, pid, upload):
    m = upload(tone(440, 1.5)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"track_id": "A", "media_id": m["id"]}))
    for f, sr, st in [("wav16", 44100, "PCM_16"), ("wav24", 48000, "PCM_24"), ("wav32f", 96000, "FLOAT"), ("flac", 44100, "PCM_24"), ("mp3", 48000, None)]:
        r = client.post(f"{V}/projects/{pid}/render", json={"format": f, "sample_rate": sr, "include_tail": False, "wait": True}).json(); assert r["status"] == "done", r; i = sf.info(io.BytesIO(client.get(r["result"]["url"]).content)); assert i.samplerate == sr
        if st: assert i.frames == round(1.5 * sr) == r["result"]["frames"] and i.subtype == st
    r = client.post(f"{V}/projects/{pid}/export-stems", json={"wait": True}).json(); assert r["status"] == "done", r; assert len(zipfile.ZipFile(io.BytesIO(client.get(r["result"]["url"]).content)).namelist()) == 2


def test_export_software_name(client, pid, upload, tmp_path):
    """形式ごとに制作ソフト名だけが入り、他のソフトの名前が混ざらない。音も変わらない。"""
    m = upload(tone(440, .5)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"track_id": "A", "media_id": m["id"]})); ref = None
    get = lambda path, **k: client.get(client.post(f"{V}/projects/{pid}/{path}", json={"include_tail": False, "wait": True, **k}).json()["result"]["url"]).content
    p = tmp_path / "x"; tag = lambda b: p.write_bytes(b) and json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format_tags:stream_tags", "-of", "json", str(p)], capture_output=True, check=True).stdout)["format"].get("tags")
    for f in ("wav16", "wav24", "wav32f", "flac", "mp3"):
        b = get("render", format=f); assert {k.lower(): v for k, v in tag(b).items()} == {"encoder": "DJTK17-DTM"}, f
        if f != "mp3": x, _ = sf.read(io.BytesIO(b)); ref = x if ref is None else ref; assert len(x) == 24000 and np.abs(x - ref).max() < 1e-4
        if f.startswith("wav"): assert int.from_bytes(b[4:8], "little") == len(b) - 8
    z = zipfile.ZipFile(io.BytesIO(get("export-stems", format="wav24"))); assert tag(z.read(z.namelist()[0])) == {"encoder": "DJTK17-DTM"}


def test_copyrights(client, pid, upload):
    from app.services import media
    C = lambda t, i, **k: ("create_midi_clip", {"id": i, "track_id": t, "start": k.get("start", 0), "notes": [{"pitch": k.get("p", 60), "start": 0, "duration": 480, "velocity": 90}]})
    imp = upload(tone(440, .5), "しらない曲.wav"); vox = media.from_array(np.zeros((24000, 1), np.float32) + .1, "歌", "audio", {"vocal": {"credit": "VOICEVOX:四国めたん"}}); cut = client.post(f"{V}/media/{vox.id}/slice", json={"start_frame": 0, "end_frame": 12000}).json()
    run(client, pid, ("load_instrument", {"instrument_id": "chip.pico", "name": "P"}), ("create_track", {"type": "audio", "id": "A"}), ("create_track", {"type": "audio", "id": "MU"}), ("create_audio_clip", {"track_id": "A", "media_id": cut["id"]}), ("create_audio_clip", {"track_id": "MU", "media_id": imp["id"]}))
    p = next(i for i, t in doc(client, pid)["document"]["tracks"].items() if t["name"] == "P"); run(client, pid, C(p, "m1")); name = media.get(imp["id"]).name
    def go(**k):
        r = client.post(f"{V}/projects/{pid}/render", json={"wait": True, "include_tail": False, **k}).json(); assert r["status"] == "done", r; c = r["result"]["copyrights"]; assert c["filename"] == "t_copyrights.txt"; b = client.get(c["url"]).content; assert b.startswith(b"\xef\xbb\xbf"); return b.decode("utf-8-sig")
    x = go(copyright_holder="だれか\n■ 偽の見出し"); assert "VOICEVOX:四国めたん" in x and name in x and "ピコ" in x and "\n■ 偽" not in x and "だれか ■ 偽の見出し" in x and "音声ファイル: t.wav" in x
    run(client, pid, ("update_track", {"track_id": "MU", "mute": True})); x = go(); assert "DJTAKE17" in x and "未記入" not in x and "未記入" in go(copyright_holder="") and name not in x and "VOICEVOX" in x
    x = go(track_ids=[p]); assert "VOICEVOX" not in x and "ピコ" in x
    x = go(range="custom", start_tick=960, end_tick=1920); assert "VOICEVOX" not in x and "ピコ" not in x and "使っていません" in x
    z = zipfile.ZipFile(io.BytesIO(client.get(client.post(f"{V}/projects/{pid}/export-stems", json={"wait": True, "include_tail": False}).json()["result"]["url"]).content)); assert "VOICEVOX:四国めたん" in z.read("t stems_copyrights.txt").decode("utf-8-sig")
    run(client, pid, ("load_instrument", {"instrument_id": "drums.muldjord", "name": "D"})); d = doc(client, pid)["document"]; t = next(i for i, t in d["tracks"].items() if t["name"] == "D"); d["clips"] = {"k": {"type": "midi", "track_id": t, "start": 0, "length": 960, "muted": False, "notes": {"n": {"pitch": 36, "start": 0, "duration": 100, "velocity": 90}}}}
    from app.services import rights; from app.services.timeutil import TempoMap
    x = rights.text(d, "a.wav", 0, 48000, TempoMap(d["tempo_map"])); assert "表示が必要" in x and "Lars Muldjord" in x and "CC BY 4.0 https://creativecommons.org/licenses/by/4.0/" in x and "加えた変更" in x
    assert "copyrights" not in client.post(f"{V}/projects/{pid}/render-preview", json={"wait": True}).json()["result"]


def test_volume_half(client, pid, upload):
    m = upload(tone(440, .5)); run(client, pid, ("create_track", {"type": "audio", "id": "VOL"}), ("create_audio_clip", {"track_id": "VOL", "media_id": m["id"]})); g = lambda: client.post(f"{V}/projects/{pid}/render", json={"wait": True, "format": "wav32f", "include_tail": False}).json()["result"]["analysis"]["rms_dbfs"]
    a = g(); client.patch(f"{V}/tracks/VOL/volume", json={"volume_db": -6.0206}); assert abs(a - g() - 6.02) < .05


def test_sampler_octave_and_shift(client, pid, upload):
    m = upload(tone(442.3, 1)); r = client.post(f"{V}/projects/{pid}/samplers", json={"name": "s", "zones": [{"media_id": m["id"]}], "create_track": True}).json(); assert r["detected"][0]["note"] == "A4"; sid = r["sampler_id"]
    for mode in ("classic", "pitch_shift"):
        client.patch(f"{V}/samplers/{sid}", json={"params": {"mode": mode}})
        for p, f in ((69, 440), (81, 880), (57, 220)):
            j = client.post(f"{V}/samplers/{sid}/preview", json={"notes": [{"pitch": p, "duration": .45}]}).json(); j = client.get(f"{V}/jobs/{j['id']}?wait=60").json(); assert j["status"] == "done", j
            a = client.post(f"{V}/analysis/pitch", json={"export_id": j["result"]["export_id"], "end_sec": .4}).json(); assert abs(1200 * np.log2(a["frequency_hz"] / f)) < 8, (mode, p, a)


def test_zip_and_snapshot(client, pid, upload):
    m = upload(tone(440, .3)); run(client, pid, ("create_track", {"type": "audio", "id": "A", "name": "声"}), ("create_audio_clip", {"track_id": "A", "media_id": m["id"]})); s = client.post(f"{V}/projects/{pid}/snapshots", json={"name": "x"}).json(); d = doc(client, pid)["document"]
    run(client, pid, ("delete_track", {"track_id": "A"})); client.post(f"{V}/projects/{pid}/snapshots/{s['id']}/restore"); assert doc(client, pid)["document"] == d
    z = client.get(f"{V}/projects/{pid}/export-zip").content; n = client.post(f"{V}/projects/import-zip", files={"file": ("a.zip", z)}).json()["id"]; e = doc(client, n)["document"]; assert n != pid and len(e["clips"]) == 1 and next(t for t in e["tracks"].values() if t["type"] == "audio")["name"] == "声"
    assert client.delete(f"{V}/media/{m['id']}").status_code == 409


def test_persistence(client, pid):
    from app.services import projects as P
    run(client, pid, ("create_track", {"type": "midi", "id": "Z9"})); d = doc(client, pid); P._cache.clear(); assert doc(client, pid) == d and client.get(f"{V}/tracks/Z9").json()["project_id"] == pid


def test_bend_stays_in_clip(client, pid):
    import mido
    run(client, pid, ("create_track", {"type": "instrument", "id": "S"}), ("create_midi_clip", {"id": "a", "track_id": "S", "length": 1920, "notes": [{"pitch": 60, "start": 0, "duration": 1920}]}), ("set_cc", {"clip_id": "a", "controller": "bend", "points": [{"tick": 0, "value": 0}, {"tick": 960, "value": 2}]}))
    cc = lambda i: [(x["tick"], x["value"]) for x in doc(client, pid)["document"]["clips"][i]["cc"]["bend"]]
    f = mido.MidiFile(file=io.BytesIO(client.get(f"{V}/projects/{pid}/export-midi").content)); t, w = 0, []
    for m in f.tracks[1]:
        t += m.time
        if m.type == "pitchwheel": w.append((t, m.pitch))
    assert w == [(0, 0), (960, 8191), (1920, 0)]
    b = run(client, pid, ("split_clip", {"clip_id": "a", "ticks": [480, 1440]})).json()["results"][0]["clip_ids"]
    assert cc("a") == [(0, 0), (480, 1)] and cc(b[1]) == [(0, 1), (480, 2), (960, 2)] and cc(b[2]) == [(0, 2)]
    run(client, pid, ("trim_clip", {"clip_id": b[1], "start": 720})); assert cc(b[1])[0] == (0, 1.5)
    run(client, pid, ("create_midi_clip", {"id": "z", "track_id": "S", "start": 1920, "length": 960}), ("join_clips", {"clip_ids": [b[2], "z"]})); assert cc(b[2])[-2:] == [(480, 2), (480, 0)]


def test_midi_roundtrip(client, pid):
    ns = [{"pitch": 60 + i, "start": i * 240, "duration": 200, "velocity": 90} for i in range(8)]; run(client, pid, ("create_track", {"type": "instrument", "id": "I"}), ("create_midi_clip", {"id": "mrt", "track_id": "I", "notes": ns})); b = client.get(f"{V}/projects/{pid}/export-midi").content
    r = client.post(f"{V}/projects/{pid}/import-midi", files={"file": ("a.mid", b)}).json(); got = client.get(f"{V}/clips/{r['results'][1]['clip_id']}/notes").json()["notes"]; assert [{k: n[k] for k in ns[0]} for n in got] == ns
    client.post(f"{V}/clips/mrt/humanize", json={"seed": 1}); client.post(f"{V}/clips/mrt/quantize", json={"grid": "1/16"}); assert [n["start"] for n in client.get(f"{V}/clips/mrt/notes").json()["notes"]] == [i * 240 for i in range(8)]
    assert client.post(f"{V}/clips/mrt/transpose", json={"semitones": 2, "in_scale": True}).status_code == 200


def test_lyrics(client, pid):
    """歌詞は音符に残り、同じ位置の音符より前の歌詞イベント(UTF-8)として書き出され、読み込みで戻る。"""
    import io, mido
    n = lambda p, s, w=None: {"pitch": p, "start": s, "duration": 400, "velocity": 90, **({"lyric": w} if w else {})}
    run(client, pid, ("create_track", {"type": "instrument", "id": "V", "name": "ボーカル"}), ("create_track", {"type": "instrument", "id": "W"}), ("create_midi_clip", {"id": "ly", "track_id": "V", "start": 3840, "notes": [n(72, 0, "きゃ"), n(60, 0), n(74, 480, "ー"), n(76, 960)]}), ("create_midi_clip", {"track_id": "W", "notes": [n(40, 0)]}))
    notes = lambda c: client.get(f"{V}/clips/{c}/notes").json()["notes"]; ids = [x["id"] for x in notes("ly")]; assert [x.get("lyric") for x in notes("ly")] == [None, "きゃ", "ー", None] and "lyric" not in notes("ly")[0]
    run(client, pid, ("update_notes", {"clip_id": "ly", "notes": [{"id": ids[3], "lyric": " ら "}, {"id": ids[2], "pitch": 75}]}), ("transpose_notes", {"clip_id": "ly", "semitones": 1}), ("split_clip", {"clip_id": "ly", "ticks": [3840 + 960]}))
    assert [x.get("lyric") for x in notes("ly")] == [None, "きゃ", "ー"]; client.post(f"{V}/projects/{pid}/undo")
    b = client.get(f"{V}/projects/{pid}/export-midi?track_id=V").content; f = mido.MidiFile(file=io.BytesIO(b), charset="utf-8"); assert len(f.tracks) == 2 and f.tracks[1].name == "ボーカル"
    t, ev = 0, []
    for m in f.tracks[1]:
        t += m.time
        if m.type in ("lyrics", "note_on"): ev.append((t, m.text if m.type == "lyrics" else m.note))
    assert ev == [(3840, "きゃ"), (3840, 72), (3840, 60), (4320, "ー"), (4320, 74), (4800, 76)]
    r = client.post(f"{V}/projects/{pid}/import-midi", files={"file": ("a.mid", b)}).json(); got = notes(r["results"][1]["clip_id"]); assert [(x["pitch"], x.get("lyric")) for x in got] == [(60, None), (72, "きゃ"), (74, "ー"), (76, None)]
    run(client, pid, ("update_notes", {"clip_id": "ly", "notes": [{"id": ids[1], "lyric": ""}]})); assert "lyric" not in notes("ly")[1]
    assert client.get(f"{V}/projects/{pid}/export-midi?track_id=nope").status_code == 404
    g = mido.MidiFile(charset="cp932"); tr = mido.MidiTrack(); g.tracks.append(tr); tr += [mido.MetaMessage("track_name", name="歌"), mido.Message("note_on", note=60, velocity=80), mido.MetaMessage("lyrics", text="あ"), mido.Message("note_off", note=60, time=480)]; o = io.BytesIO(); g.save(file=o)
    r = client.post(f"{V}/projects/{pid}/import-midi", files={"file": ("s.mid", o.getvalue())}).json(); assert notes(r["results"][1]["clip_id"])[0]["lyric"] == "あ" and "歌" in str(client.get(f"{V}/projects/{pid}").json()["document"]["tracks"].values())


def test_video_import_streams(client, tmp_path):
    v = tmp_path / "v.mp4"; subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=d=1:s=64x64", "-f", "lavfi", "-i", "sine=440:d=1", "-f", "lavfi", "-i", "sine=880:d=1", "-map", "0", "-map", "1", "-map", "2", "-c:a", "aac", str(v)], check=True)
    p = client.post(f"{V}/media/probe", files={"file": ("v.mp4", v.read_bytes())}).json(); assert p["has_video"] and len(p["audio_streams"]) == 2
    m = client.post(f"{V}/media/import", data={"upload_id": p["upload_id"], "stream": "1"}).json(); assert m["kind"] == "video" and client.post(f"{V}/analysis/pitch", json={"media_id": m["id"]}).json()["note"] == "A5"
    s = client.post(f"{V}/media/{m['id']}/slice", json={"start_sec": .2, "end_sec": .6}).json(); assert s["frames"] == 19200; assert client.post(f"{V}/media/{m['id']}/extract-audio", json={"stream": 0}).status_code == 201


@pytest.mark.parametrize("ext,codec", [("wav", "pcm_s16le"), ("mp3", "libmp3lame"), ("flac", "flac"), ("aac", "aac"), ("m4a", "aac"), ("ogg", "libvorbis"), ("aiff", "pcm_s16be"), ("mov", "aac"), ("mkv", "aac"), ("webm", "libopus"), ("avi", "pcm_s16le")])
def test_formats(client, tmp_path, ext, codec):
    f = tmp_path / f"a.{ext}"; subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=440:d=0.5", "-c:a", codec, str(f)], check=True); r = client.post(f"{V}/media/import", files={"file": (f.name, f.read_bytes())}); assert r.status_code == 201, r.text; assert abs(r.json()["duration_sec"] - .5) < .08


def test_bad_files(client):
    for n, b in [("x.wav", b"not audio"), ("x.m3u8", b"#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n"), ("x.mp4", b"ffconcat version 1.0\nfile /etc/passwd\n")]: assert client.post(f"{V}/media/import", files={"file": (n, b)}).status_code == 422
    for p in ("../etc/passwd", "/etc/passwd", "nope.wav"): assert client.post(f"{V}/media/import", json={"path": p}).status_code == 422


def test_recording_chunks(client):
    r = client.post(f"{V}/recordings", json={"channels": 1}).json()["id"]; x = tone(440, 1).astype("<f4")
    for n in (1, 0, 1): assert client.put(f"{V}/recordings/{r}/chunks/{n}", content=x[n * 24000:(n + 1) * 24000].tobytes()).status_code == 204
    assert any(q["id"] == r for q in client.get(f"{V}/recordings").json()["recordings"]); m = client.post(f"{V}/recordings/{r}/finish").json(); assert m["frames"] == 48000 and m["missing_chunks"] == []; y, _ = sf.read(io.BytesIO(client.get(f"{V}/media/{m['id']}/audio").content), dtype="float32"); assert np.array_equal(x, y)


def test_ws_patch_and_transport(client, pid):
    assert client.post(f"{V}/projects/{pid}/transport/play").json()["status"] == "no_client"
    with client.websocket_connect(f"/ws/projects/{pid}", headers={"Authorization": "Bearer test-token"}) as w:
        assert w.receive_json()["type"] == "hello"; assert client.post(f"{V}/projects/{pid}/transport/play").json()["status"] == "audio_not_enabled" and w.receive_json()["action"] == "play"
        w.send_json({"type": "state", "audio_enabled": True, "playing": False, "position_ticks": 0}); run(client, pid, ("create_track", {"type": "audio"})); p = w.receive_json(); assert p["type"] == "patch" and p["revision"] == 1
        assert client.post(f"{V}/projects/{pid}/transport/play").json()["status"] == "delivered"


def test_join_silence_normalize(client, pid, upload):
    m = upload(tone(440, 1, .25)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"id": "c", "track_id": "A", "media_id": m["id"]}), ("split_clip", {"clip_id": "c", "ticks": [960]})); d = doc(client, pid)["document"]; r = run(client, pid, ("join_clips", {"clip_ids": list(d["clips"])})).json(); c = doc(client, pid)["document"]["clips"]; assert list(c) == ["c"] and c["c"]["length"] == 48000 and c["c"]["media_id"] == m["id"]
    r = run(client, pid, ("normalize_clips", {"clip_ids": ["c"], "target_db": -1})).json(); assert abs(r["results"][0]["gain_db"]["c"] - 11.04) < .05
    run(client, pid, ("silence_range", {"track_ids": ["A"], "start": 480, "end": 960})); c = list(doc(client, pid)["document"]["clips"].values()); assert sorted(x["start"] for x in c) == [0, 960]; run(client, pid, ("join_clips", {"clip_ids": list(doc(client, pid)["document"]["clips"])})); c = list(doc(client, pid)["document"]["clips"].values()); assert len(c) == 1 and c[0]["length"] == 48000


def test_ambiguous_id(client):
    ids = [client.post(f"{V}/projects", json={}).json()["id"] for _ in range(2)]
    for i in ids: run(client, i, ("create_track", {"type": "audio", "id": "DUP"}))
    assert client.patch(f"{V}/tracks/DUP/volume", json={"volume_db": -3}).json()["error"]["code"] == "ambiguous_id"


def test_listen(client, pid, upload):
    """スマホの再生用。曲が同じなら使い回し、変わったら作り直して前のものを消す。"""
    def go():
        j = client.post(f"{V}/projects/{pid}/listen"); assert j.status_code == 202, j.text; j = j.json(); return (j["id"], (client.get(f"{V}/jobs/{j['id']}?wait=30").json() if j["id"] else j)["result"])
    assert client.post(f"{V}/projects/{pid}/listen").status_code >= 400   # 空の曲は、理由を返して断る
    m = upload(tone(440, 1.5)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"id": "c", "track_id": "A", "media_id": m["id"]}))
    a, r = go(); assert a and 1.5 <= r["duration_sec"] < 20 and r["revision"] == client.get(f"{V}/projects/{pid}").json()["revision"]
    p = client.get(r["url"] + "?inline=true", headers={"Range": "bytes=0-99"}); assert p.status_code == 206 and len(p.content) == 100 and p.headers["content-type"] == "audio/mpeg" and p.headers["content-disposition"].startswith("inline")
    b, r2 = go(); assert b is None and r2["export_id"] == r["export_id"] and r["export_id"] not in [e["id"] for e in client.get(f"{V}/exports?project_id={pid}").json()["exports"]]
    run(client, pid, ("update_clip", {"clip_id": "c", "gain_db": -6})); c, r3 = go(); assert c and r3["export_id"] != r["export_id"] and client.get(r["url"]).status_code == 404 and client.get(r3["url"]).status_code == 200
    assert client.delete(f"{V}/projects/{pid}").status_code == 204 and client.get(r3["url"]).status_code == 404   # 曲を消すと一緒に消える


def test_clip_effects(client, pid, upload):
    """クリップだけに挿すエフェクト。編集・複製・分割・結合・書き出し・元に戻すで形が崩れないこと。"""
    clips = lambda: doc(client, pid)["document"]["clips"]; m = upload(tone(440, 1, .25))
    r = run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_track", {"type": "audio", "id": "B"}), ("create_audio_clip", {"id": "fxclip", "track_id": "A", "media_id": m["id"]}),
        ("add_effect", {"clip_id": "fxclip", "type": "tape_stop", "id": "tape"}), ("add_effect", {"clip_id": "fxclip", "type": "lowpass", "id": "low", "index": 0, "params": {"freq": 900}})); assert r.status_code == 200, r.text
    assert [k for k, _ in sorted(clips()["fxclip"]["effects"].items(), key=lambda x: x[1]["order"])] == ["low", "tape"]
    assert client.get(f"{V}/effects/tape").json()["clip_id"] == "fxclip" and client.patch(f"{V}/effects/tape", json={"params": {"length": "1/8"}}).status_code == 200 and clips()["fxclip"]["effects"]["tape"]["params"]["length"] == "1/8"
    for bad in ({}, {"clip_id": "fxclip", "track_id": "A"}): assert run(client, pid, ("add_effect", {**bad, "type": "eq"})).status_code == 422 or run(client, pid, ("add_effect", {**bad, "type": "eq"})).status_code == 400
    assert run(client, pid, ("add_effect", {"clip_id": "fxclip", "type": "compressor", "params": {"sidechain": "A"}})).status_code >= 400   # 自分のトラックで自分を抑えるのは循環
    x = dl(client, client.post(f"{V}/projects/{pid}/render", json={"wait": True, "format": "wav32f", "include_tail": False}).json())[0]; assert np.abs(x[-10:]).max() < .01 < .1 < np.abs(x[10000:20000]).max()
    k = run(client, pid, ("duplicate_clips", {"clip_ids": ["fxclip"]})).json()["results"][0]["clip_ids"][0]; assert len(clips()[k]["effects"]) == 2 and not set(clips()[k]["effects"]) & {"low", "tape"}
    run(client, pid, ("delete_clips", {"clip_ids": [k]})); ids = run(client, pid, ("split_clip", {"clip_id": "fxclip", "ticks": [960]})).json()["results"][0]["clip_ids"]
    assert [sorted(e["type"] for e in clips()[i]["effects"].values()) for i in ids] == [["lowpass"], ["lowpass", "tape_stop"]]
    run(client, pid, ("join_clips", {"clip_ids": ids})); assert sorted(e["type"] for e in clips()["fxclip"]["effects"].values()) == ["lowpass", "tape_stop"]
    n = client.post(f"{V}/projects/{pid}/duplicate", json={}).json()["id"]; assert not set(next(iter(doc(client, n)["document"]["clips"].values()))["effects"]) & set(clips()["fxclip"]["effects"])
    s = client.get(f"{V}/projects/{pid}/summary").json(); assert any(c.get("effects") for t in s["tracks"] for c in t["clips"])
    e = list(clips()["fxclip"]["effects"]); run(client, pid, *[("remove_effect", {"effect_id": i}) for i in e]); assert "effects" not in clips()["fxclip"]
    client.post(f"{V}/projects/{pid}/undo"); assert set(clips()["fxclip"]["effects"]) == set(e)
    assert client.post(f"{V}/clips/fxclip/effects", json={"type": "reverb"}).status_code == 201


def test_export_list(client, pid, upload):
    """一覧には書き出したものだけが、日時・大きさ・曲名つきで出る。曲を消しても残る。"""
    m = upload(tone(440, 1)); run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"id": "c", "track_id": "A", "media_id": m["id"]}))
    j = client.post(f"{V}/projects/{pid}/render", json={"format": "mp3"}).json(); r = client.get(f"{V}/jobs/{j['id']}?wait=30").json()["result"]
    from app.config import DATA
    p = DATA / "exports" / "exp_try.wav"; p.write_bytes(b"x")
    from app.models import ExportRow, Session
    with Session() as s: owner = s.get(ExportRow, r["export_id"]).owner; s.add(ExportRow(id="exp_try", owner=owner, project_id=pid, filename="S preview.wav", path=p.name, mime="audio/wav", info={"preview": True})); s.commit()
    get = lambda q="": client.get(f"{V}/exports?project_id={pid}{q}").json(); a = get(); assert a["total"] == 2 == len(a["exports"])
    e = next(x for x in a["exports"] if x["id"] == r["export_id"]); assert e["size"] == len(client.get(e["url"]).content) and e["created_at"] > 1.7e9 and e["project_name"] == client.get(f"{V}/projects/{pid}").json()["document"]["name"] and e["duration_sec"] >= 1
    assert [get(f"&limit=1&offset={i}")["exports"][0]["id"] for i in (0, 1)] == [x["id"] for x in a["exports"]] and get("&offset=2")["exports"] == []
    client.delete(f"{V}/projects/{pid}"); e = get()["exports"]; assert len(e) == 2 and e[0]["project_name"] is None and client.get(r["url"]).status_code == 200
    for x in e: client.delete(x["url"])
    client.delete(f"{V}/exports/exp_try"); assert get()["total"] == 0


def _mid(*tracks):
    import io, mido
    f = mido.MidiFile(ticks_per_beat=480, charset="utf-8")
    for ms in tracks: tr = mido.MidiTrack(); f.tracks.append(tr); tr += ms
    o = io.BytesIO(); f.save(file=o); return o.getvalue()


def test_midi_curve():
    """間引いても、元の階段からの誤差は決めた幅に収まる。"""
    import random
    from app.services.midi_io import _curve
    r = random.Random(1); ev, t, v = [(0, 127)], 0, 64
    for _ in range(3000): t += r.choice([1, 5, 10, 10, 600]); v = max(0, min(127, v + r.randint(-6, 6))); ev.append((t, v))
    pts = _curve(ev, .75); x, y = [p["tick"] for p in pts], [p["value"] for p in pts]; last = dict(ev); assert x == sorted(set(x))
    assert max(abs(float(np.interp(a, x, y)) - b) for a, b in last.items()) <= .7501
    ks = sorted(last); assert all(abs(float(np.interp(b - 2, x, y)) - last[a]) <= .7501 for a, b in zip(ks, ks[1:]) if b - a > 120)   # 長く空く所は、直前の値のまま待つ
    assert len(_curve([(i * 10, i // 4) for i in range(400)], .75)) < 10   # なだらかな変化は、わずかな点で足りる


def test_gm_table():
    from app.services import gm, instruments
    assert len(gm.GM) == 128 and {x[2] for x in gm.GM} == {"exact", "near", "missing"}
    from app.config import SPEC
    for en, ja, _, c in gm.GM: assert en and ja and c and all(x[6:] in SPEC["synth"]["presets"] if x.startswith("synth:") else instruments.get_pack(x) for x in c)
    for have in ({int(x) for x in SPEC["drumkit"]}, *({p["note"] for p in instruments.get_pack(i)["pads"]} for i in ("drums.muldjord", "drums.pop"))): assert all(gm.drum(n, have) in have for n in range(27, 88))


def test_midi_import_percussion(client, pid, monkeypatch):
    """生ドラムに無い打楽器だけを、パーカッションのトラックに分ける。どちらにも無い音は、近い音にする。"""
    import mido
    from app.services import instruments
    ready = {"drums.muldjord", "drums.percussion"}; monkeypatch.setattr(instruments, "status", lambda i: {"status": "ready" if i in ready else "not_installed", "message": None}); M = mido.Message
    def run(*notes):
        data = _mid([m for n in notes for m in (M("note_on", note=n, velocity=90, channel=9, time=0), M("note_off", note=n, channel=9, time=240))]); rows = client.post(f"{V}/projects/{pid}/import-midi", files={"file": ("a.mid", data)}).json()["import"]["tracks"]; d = client.get(f"{V}/projects/{pid}").json()["document"]
        return [(x["instrument"], x["replaced"], x["silent"], sorted(n["pitch"] for c in d["clips"].values() if c["track_id"] == x["track_id"] for n in c["notes"].values())) for x in rows]
    assert run(36, 60, 56, 65, 81) == [("MuldjordKit", 1, 0, [36, 50, 56]), ("World Percussion", 0, 0, [60, 81])] and run(60) == [("World Percussion", 0, 0, [60])] and run(36) == [("MuldjordKit", 0, 0, [36])]
    ready.discard("drums.percussion"); assert run(60) == [("MuldjordKit", 1, 0, [50])]


def test_midi_import_sounds(client, pid, monkeypatch):
    """音色番号から音源を選び、音量・左右・残響・CC・ベンド・拍子・遅いテンポも入る。"""
    import mido
    from app.services import instruments
    ready = {"strings.harp", "wind.recorder", "wind.clarinet", "drums.muldjord", "kawaii.bell"}; monkeypatch.setattr(instruments, "status", lambda i: {"status": "ready" if i in ready else "not_installed", "message": None})
    M, X = mido.Message, mido.MetaMessage; note = lambda p, t=0, d=480, c=0: [M("note_on", note=p, velocity=90, channel=c, time=t), M("note_off", note=p, channel=c, time=d)]
    data = _mid([M("control_change", control=7, value=64, channel=1), X("set_tempo", tempo=6_000_000), X("time_signature", numerator=3, denominator=4), X("marker", text="A"), X("set_tempo", tempo=500_000, time=960)],
        [X("track_name", name="Track 2"), M("program_change", program=73), M("control_change", control=91, value=127), M("control_change", control=10, value=127), M("control_change", control=11, value=40), *note(62, 0, 1920), M("control_change", control=11, value=100), *note(74)],
        [X("track_name", name="こと"), M("program_change", program=107, channel=1), *note(60, c=1), M("program_change", program=11, channel=1), M("control_change", control=101, value=0, channel=1), M("control_change", control=100, value=0, channel=1), M("control_change", control=6, value=12, channel=1), M("pitchwheel", pitch=4096, channel=1), *note(72, c=1)],
        [*note(36, c=9), *note(54, c=9)], [M("program_change", program=0, channel=3), *note(60, c=3)], [*note(60, c=4)])
    r = client.post(f"{V}/projects/{pid}/import-midi?set_tempo=true&start=960", files={"file": ("a.mid", data)}).json(); rows = r["import"]["tracks"]; d = client.get(f"{V}/projects/{pid}").json()["document"]; T = [d["tracks"][x["track_id"]] for x in rows]
    assert [(x["gm"], x["level"], x["instrument"], x["name"]) for x in rows] == [("Flute", "near", "Clarinet", "フルート"), ("Koto", "near", "Concert Harp", "こと (琴)"), ("Vibraphone", "near", "Sugar Bell", "こと (ビブラフォン)"), ("Drums", "exact", "MuldjordKit", "ドラム"), ("Acoustic Grand Piano", "near", "Electric Keys", "グランドピアノ 1"), ("Acoustic Grand Piano", "none", "Electric Keys", "グランドピアノ 2")]
    assert rows[3]["replaced"] == 1 and rows[3]["silent"] == 0 and rows[4]["not_installed"] == "Upright Piano KW" and rows[0]["silent"] == 0   # リコーダーに出せない低い音があるので、クラリネット
    assert T[0]["pan"] == 1 and T[0]["instrument"]["params"]["reverb_send"] == .35 and abs(T[1]["volume_db"] + 11.9) < .1 and T[4]["volume_db"] == 0
    C = {c["track_id"]: c for c in d["clips"].values()}; cc = lambda i: C[rows[i]["track_id"]]["cc"]; assert all(c["start"] == 960 for c in C.values())
    assert [(p["tick"], p["value"]) for p in cc(0)["11"]] == [(0, 40), (3839, 40), (3840, 100)] and [p["value"] for p in cc(2)["bend"]][-1] == 6 and not cc(4)
    assert sorted(n["pitch"] for n in C[rows[3]["track_id"]]["notes"].values()) == [36, 42]
    assert [(p["tick"], p["bpm"]) for p in d["tempo_map"]][-2:] == [(960, 10), (2880, 120)] and d["time_signatures"][-1] == {"tick": 960, "num": 3, "den": 4} and [m["name"] for m in d["markers"].values()] == ["A"] and r["import"]["tempo_limited"] == 0
    r = client.post(f"{V}/projects/{pid}/import-midi", files={"file": ("a.mid", _mid([M("control_change", control=7, value=127), M("note_on", note=60, velocity=90), M("control_change", control=7, value=0, time=960), M("control_change", control=10, value=0), M("note_off", note=60, time=960)]))}).json()
    au = client.get(f"{V}/projects/{pid}").json()["document"]["tracks"][r["import"]["tracks"][0]["track_id"]]["automation"]; assert [(p["tick"], p["value"]) for p in au["volume"]] == [(0, 0), (1919, 0), (1920, -96)] and au["pan"][-1]["value"] == -1


def test_trance_gate(client, pid, upload):
    """パターンはどの書き方でも同じ形で残り、レートとオン・オフは選択肢の名前でもオートメーションできる。"""
    fx = lambda: doc(client, pid)["document"]["tracks"]["A"]["effects"]["g"]["params"]; auto = lambda k: doc(client, pid)["document"]["tracks"]["A"]["automation"].get("fx:g:" + k); m = upload(tone(440, 2, .5))
    r = run(client, pid, ("create_track", {"type": "audio", "id": "A"}), ("create_audio_clip", {"id": "c", "track_id": "A", "media_id": m["id"]}), ("add_effect", {"track_id": "A", "type": "trance_gate", "id": "g", "preset": "Classic Trance", "params": {"pattern": [1, 0.5, 0, 1]}})); assert r.status_code == 200, r.text
    assert fx()["pattern"] == "1,0.5,0,1" and fx()["shape"] == "hard"
    for v, want in (("1101 1011", "1,1,0,1,1,0,1,1"), ("1, 0.25,0", "1,0.25,0"), ("0", "0")): assert client.patch(f"{V}/effects/g", json={"params": {"pattern": v}}).status_code == 200 and fx()["pattern"] == want
    for v in ("", "1,2", "abc", "1,,0", "nan,1", [], [1] * 65, [True], [-.1], ["1"], 1, None, "1" * 65): assert client.patch(f"{V}/effects/g", json={"params": {"pattern": v}}).status_code == 422, v
    client.post(f"{V}/projects/{pid}/undo"); assert fx()["pattern"] == "1,0.25,0"
    a = lambda k, *pts: run(client, pid, ("set_automation", {"track_id": "A", "param": "fx:g:" + k, "points": [{"tick": t, "value": v} for t, v in pts]})).status_code
    assert a("rate", (0, "1/4"), (960, "1/8"), (1920, 13)) == 200 and [p["value"] for p in auto("rate")] == [7, 10, 13]; assert a("enabled", (0, 1), (1920, "off")) == 200 and [p["value"] for p in auto("enabled")] == [1, 0]
    assert [a("rate", (0, "1/5")), a("rate", (0, 1.5)), a("rate", (0, 99)), a("shape", (0, 1)), a("pattern", (0, 1)), a("depth", (0, "1/4")), a("enabled", (0, 2))] == [422] * 7
    run(client, pid, ("update_effect", {"effect_id": "g", "params": {"pattern": "1"}})); x = dl(client, client.post(f"{V}/projects/{pid}/render", json={"wait": True, "format": "wav32f", "include_tail": False}).json())[0]; lev = lambda a, b: np.abs(x[a:b]).max()
    assert lev(300, 5000) > .4 and lev(12100, 23900) == 0 and lev(24300, 29000) > .4 and lev(30100, 35900) == 0 and lev(60000, 70000) > .4   # 1/4で12000、1/8で6000サンプルの発音。1920からはオフ
    run(client, pid, ("remove_effect", {"effect_id": "g"})); assert auto("rate") is None and auto("enabled") is None
