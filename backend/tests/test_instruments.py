"""第30章: 音源パック。録音音源の実物テストは、配布アーカイブが WAVEFORGE_IMPORT_DIR にある時だけ動く。"""
import io
import json
import os
import shutil
import subprocess
import tarfile
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from app.config import DATA, IMPORT_DIR
from app.errors import AppError
from app.services import instruments as I
from app.services import sfz

A = "/api/v1"
SYNTH = [i for i, d in I.PACKS.items() if d["kind"] != "sampled"]
tar = pytest.mark.skipif(not shutil.which("bsdtar"), reason="bsdtarなし")


def ok(r): assert r.status_code < 300, r.text; return r.json()
def audio(client, url): return sf.read(io.BytesIO(client.get(url).content), always_2d=True)
def cmd(client, pid, *c, **kw): return ok(client.post(f"{A}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p} for t, p in c], **kw}))
@pytest.fixture
def pid(client): return ok(client.post(f"{A}/projects", json={"name": "t", "bpm": 120}))["id"]
def doc(client, pid): return ok(client.get(f"{A}/projects/{pid}"))["document"]
def render(client, pid, **kw):
    j = ok(client.post(f"{A}/projects/{pid}/render", json={"format": "wav24", "wait": True, **kw}))
    if j["status"] in ("queued", "running"): j = ok(client.get(f"{A}/jobs/{j['id']}?wait=60"))
    assert j["status"] == "done", j; return j["result"], *audio(client, j["result"]["url"])


# ---- 一覧と検索 ----
def test_list_and_search(client):
    al = ok(client.get(f"{A}/instruments"))["instruments"]; assert len(SYNTH) == 16 and {x["id"] for x in al} >= set(I.PACKS)
    assert all(x["status"] == "ready" for x in al if x["id"] in SYNTH)
    q = lambda s, **k: {x["id"] for x in ok(client.get(f"{A}/instruments", params={"query": s, **k}))["instruments"]}
    assert "chip.pico" in q("ピコピコ") and q("ぴこぴこ") == q("ピコピコ"); assert {"kawaii.bell", "chip.sparkle"} <= q("キラキラ"); assert {"future.saw", "future.pad"} <= q("ふわふわ"); assert q("", category="hyperpop") == {"hyper.lead", "hyper.bass", "hyper.glitch"}
    d = ok(client.get(f"{A}/instruments/chip.pico")); assert [m["id"] for m in d["macros"]] == ["pulse_width", "decay_ms", "brightness", "vibrato"]; assert d["params"]["pulse_width"]["min"] == .05 and d["defaults"]["decay_ms"] == 85 and "bind" not in json.dumps(d["params"])
    assert client.get(f"{A}/instruments/nope").status_code == 404
    ok(client.put(f"{A}/instruments/chip.pico/favorite")); assert next(x for x in ok(client.get(f"{A}/instruments"))["instruments"] if x["id"] == "chip.pico")["favorite"]; ok(client.delete(f"{A}/instruments/chip.pico/favorite"))


# ---- 30.6-1: 全プリセットの実出力 ----
@pytest.mark.parametrize("iid", SYNTH)
def test_preview_every_preset(client, iid):
    targets = [{"pad_id": p["id"]} for p in I.PACKS[iid].get("pads", [])[:3]] or [{}]
    for t in targets:
        r = ok(client.post(f"{A}/instruments/{iid}/preview", json={**t, "strength": 1, "duration_ms": 300})); x, sr = audio(client, r["url"])
        assert sr == 48000 and np.isfinite(x).all() and .01 < np.abs(x).max() < .99, (iid, t, np.abs(x).max()); assert r["analysis"]["clipping_count"] == 0


def test_preview_params_dry_and_validation(client):
    p = lambda **k: ok(client.post(f"{A}/instruments/chip.pico/preview", json=k)); a, b = p(note="C5"), p(note="C5", params={"pulse_width": .5})
    assert a["note"] == 72 and a["url"] != b["url"] and p(note="C5")["cached"]; xa, xb = audio(client, a["url"])[0], audio(client, b["url"])[0]; assert np.abs(xa - xb).max() > .01
    weak, strong = (ok(client.post(f"{A}/instruments/kawaii.pluck/preview", json={"strength": s}))["analysis"]["peak_dbfs"] for s in (.2, 1)); assert strong - weak > 6
    k = lambda dry: audio(client, ok(client.post(f"{A}/instruments/kawaii.bell/preview", json={"dry": dry}))["url"])[0]; w, d = k(False), k(True); n = min(len(w), len(d)); assert np.abs(w[:n] - d[:n]).max() > 1e-3
    assert client.post(f"{A}/instruments/chip.pico/preview", json={"params": {"pulse_width": 9}}).status_code == 422
    assert client.post(f"{A}/instruments/drums.pop/preview", json={"pad_id": "x"}).status_code == 422


# ---- 30.6-3: 選択 → 演奏 → WAV、一括Undo ----
def test_api_only_flow(client, pid):
    before = doc(client, pid)
    r = cmd(client, pid, ("load_instrument", {"instrument_id": "chip.pico", "seed": 7}), ("add_performance_events", {"track_id": "$0.track_id", "params": {"pulse_width": .25, "decay_ms": 85}, "events": [{"note": "C5", "start_tick": 0, "duration_ticks": 240, "strength": .72}, {"note": "E5", "start_tick": 480, "duration_ticks": 240, "strength": .72}]}))
    tid, cid = r["results"][0]["track_id"], r["results"][1]["clip_id"]; d = doc(client, pid); i = d["tracks"][tid]["instrument"]
    assert i["instrument_id"] == "chip.pico" and i["version"] and i["seed"] == 7 and i["params"]["sustain"] == .15; assert sorted((n["pitch"], n["velocity"]) for n in d["clips"][cid]["notes"].values()) == [(72, 92), (76, 92)]
    res, x, sr = render(client, pid, include_tail=False); assert sr == 48000 and len(x) == 96000 and not res["missing_assets"] and res["analysis"]["peak_dbfs"] > -30
    ok(client.patch(f"{A}/tracks/{tid}", json={"instrument_params": {"pulse_width": .5}})); assert doc(client, pid)["tracks"][tid]["instrument"]["params"]["pulse_width"] == .5
    _, y, _ = render(client, pid, include_tail=False); assert np.abs(x - y).max() > .01; _, y2, _ = render(client, pid, include_tail=False); assert np.array_equal(y, y2)
    ok(client.post(f"{A}/projects/{pid}/undo")); _, z, _ = render(client, pid, include_tail=False); assert np.array_equal(x, z)
    ok(client.post(f"{A}/projects/{pid}/undo")); assert doc(client, pid) == before
    assert client.post(f"{A}/projects/{pid}/commands", json={"commands": [{"type": "set_instrument_params", "parameters": {"track_id": tid, "params": {}}}]}).status_code == 404


def test_automation_and_drums(client, pid):
    r = cmd(client, pid, ("load_instrument", {"instrument_id": "future.saw", "track_id": None}), ("set_automation", {"track_id": "$0.track_id", "param": "inst:cutoff", "points": [{"tick": 0, "value": 200}, {"tick": 3840, "value": 15000}]}),
            ("load_instrument", {"instrument_id": "drums.pop"}), ("add_performance_events", {"track_id": "$2.track_id", "events": [{"pad_id": p, "start_tick": k * 480} for k, p in enumerate(["kick", "hat_closed", "snare", "hat_open"])]}))
    t = r["results"][2]["track_id"]; assert sorted(n["pitch"] for n in doc(client, pid)["clips"][r["results"][3]["clip_id"]]["notes"].values()) == [36, 38, 42, 46]
    bad = lambda c, p: client.post(f"{A}/projects/{pid}/commands", json={"commands": [{"type": c, "parameters": p}]}).status_code
    assert bad("set_automation", {"track_id": t, "param": "inst:nope", "points": [{"tick": 0, "value": 1}]}) == 422; assert bad("add_performance_events", {"track_id": t, "events": [{"pad_id": "zzz", "start_tick": 0}]}) == 422; assert bad("add_performance_events", {"track_id": t, "events": [{"note": "C4", "pad_id": "kick", "start_tick": 0}]}) == 422


# ---- パッド差し替えと個別出力 ----
def test_replace_pad_and_output(client, pid, upload):
    m = upload((.5 * np.sin(2 * np.pi * 1000 * np.arange(24000) / 48000)).astype(np.float32), "tone.wav")
    r = cmd(client, pid, ("load_instrument", {"instrument_id": "drums.pop"}), ("create_track", {"type": "group"}), ("replace_pad_sample", {"track_id": "$0.track_id", "pad_id": "kick", "media_id": m["id"], "end": 12000}), ("add_performance_events", {"track_id": "$0.track_id", "events": [{"pad_id": "kick", "start_tick": 0, "strength": 1}]}))
    t, g = r["results"][0]["track_id"], r["results"][1]["track_id"]; _, x, _ = render(client, pid, include_tail=False); f = np.abs(np.fft.rfft(x[:9600, 0])); assert abs(np.argmax(f) * 5 - 1000) < 10
    p = next(p for p in ok(client.get(f"{A}/tracks/{t}/pads"))["pads"] if p["id"] == "kick"); assert p["replacement"]["name"] == "tone" and p["output"] is None
    cmd(client, pid, ("set_pad_output", {"track_id": t, "pad_id": "kick", "output": g}), ("set_track_volume", {"track_id": t, "volume_db": -96})); _, y, _ = render(client, pid, include_tail=False); assert np.abs(y).max() > .3
    assert client.delete(f"{A}/media/{m['id']}").status_code == 409  # 使用中の素材は消せない
    assert client.post(f"{A}/projects/{pid}/commands", json={"commands": [{"type": "set_pad_output", "parameters": {"track_id": t, "pad_id": "kick", "output": t}}]}).status_code == 422
    cmd(client, pid, ("delete_track", {"track_id": g})); assert doc(client, pid)["tracks"][t]["instrument"]["pad_outputs"] == {}
    cmd(client, pid, ("replace_pad_sample", {"track_id": t, "pad_id": "kick", "reset": True})); assert doc(client, pid)["tracks"][t]["instrument"]["pads"] == {}


def test_replace_pad_with_slice(client, pid, upload):
    x = np.zeros(96000, np.float32); x[9600:28800] = .5 * np.sin(2 * np.pi * 440 * np.arange(19200) / 48000); x[57600:76800] = .5 * np.sin(2 * np.pi * 660 * np.arange(19200) / 48000); m = upload(x, "two.wav")
    s = ok(client.post(f"{A}/media/{m['id']}/auto-slice", json={"mode": "silence"}))["slices"][1]
    r = cmd(client, pid, ("load_instrument", {"instrument_id": "drums.pop"}), ("replace_pad_sample", {"track_id": "$0.track_id", "pad_id": "pico", "slice_id": s["id"]})); z = r["results"][1]["pad"]; assert (z["media_id"], z["start"], z["end"]) == (m["id"], s["start_frame"], s["end_frame"])


def test_user_preset(client, pid):
    p = ok(client.post(f"{A}/presets", json={"kind": "pack:chip.pico", "name": "私のピコ", "data": {"params": {"pulse_width": .125}, "seed": 9}})); i = f"user:{p['id']}"
    assert i in {x["id"] for x in ok(client.get(f"{A}/instruments", params={"category": "user"}))["instruments"]}; r = cmd(client, pid, ("load_instrument", {"instrument_id": i})); t = doc(client, pid)["tracks"][r["results"][0]["track_id"]]["instrument"]; assert t["params"]["pulse_width"] == .125 and t["seed"] == 9 and t["instrument_id"] == "chip.pico"


# ---- SFZと展開の安全性 ----
def test_sfz_inheritance_and_report(tmp_path):
    (tmp_path / "samples").mkdir(); sf.write(tmp_path / "samples/A 4.wav", np.zeros(44100), 44100)
    f = tmp_path / "x.sfz"; f.write_text("//c\n<global> ampeg_release=0.6\n<group> hivel=80 loop_mode=loop_continuous\n<region> lokey=a3 hikey=c5 pitch_keycenter=69 loop_start=441 loop_end=881 sample=samples/A 4.wav\n<group> lovel=81\n<region> key=60 sample=samples/none.wav weird_op=3\n")
    probe = lambda p: (sf.info(p).frames, sf.info(p).samplerate); r = sfz.convert(f, probe); z = r["zones"][0]
    assert (z["key_low"], z["key_high"], z["root"], z["vel_high"], z["release_ms"], z["file"]) == (57, 72, 69, 80, 600, "A_4"); assert z["loop"] and z["loop_start"] == pytest.approx(480) and z["loop_end"] == pytest.approx(960)
    assert not r["report"]["ok"] and r["report"]["unsupported"] == {"weird_op": 1} and r["report"]["missing_files"] == ["samples/none.wav"]
    f.write_text("<region> key=60 sample=../../etc/passwd\n"); assert sfz.convert(f, probe)["report"]["missing_files"]


@tar
@pytest.mark.parametrize("kind", ["dotdot", "absolute", "symlink"])
def test_unsafe_archive_rejected(tmp_path, kind):
    a = tmp_path / "a.tar"
    with tarfile.open(a, "w") as t:
        i = tarfile.TarInfo({"dotdot": "x/../../evil", "absolute": "/tmp/evil_abs", "symlink": "link"}[kind])
        if kind == "symlink": i.type, i.linkname = tarfile.SYMTYPE, "/etc"; t.addfile(i)
        else: i.size = 1; t.addfile(i, io.BytesIO(b"x"))
    (tmp_path / "o").mkdir()
    with pytest.raises(AppError): I.extract(a, tmp_path / "o")
    assert not list((tmp_path / "o").iterdir()) and not (tmp_path / "evil").exists() and not Path("/tmp/evil_abs").exists()


def test_install_failures(client):
    (IMPORT_DIR / "fake.7z").write_bytes(b"not an archive") if os.access(IMPORT_DIR, os.W_OK) else pytest.skip("読み取り専用")
    if I.status("piano.upright_kw")["status"] == "ready": pytest.skip("導入済み")
    j = ok(client.post(f"{A}/instruments/piano.upright_kw/install", json={"archive": "fake.7z"})); j = ok(client.get(f"{A}/jobs/{j['id']}?wait=20")); assert j["status"] == "error" and "SHA-256" in j["error"]
    s = I.status("piano.upright_kw"); assert s["status"] == "error" and "data/import" in s["message"]; assert client.get(f"{A}/instruments/piano.upright_kw/definition").status_code == 409
    with pytest.raises(AppError): I.install("piano.upright_kw", "../etc/passwd")
    pid = ok(client.post(f"{A}/projects", json={"name": "m"}))["id"]; r = cmd(client, pid, ("load_instrument", {"instrument_id": "piano.upright_kw"}), ("add_performance_events", {"track_id": "$0.track_id", "events": [{"note": "C4", "start_tick": 0}]})); assert r["results"][0]["instrument_status"] == "error" and "アップライトピアノ" in r["results"][0]["warning"]
    res, x, _ = render(client, pid); assert any("アップライトピアノ" in m for m in res["missing_assets"]) and np.abs(x).max() == 0


# ---- 実物の配布アーカイブ ----
REAL = {i: d["manifest"]["filename"] for i, d in I.PACKS.items() if d["kind"] == "sampled" and not d.get("optional")}
OPTIONAL = [i for i, d in I.PACKS.items() if d.get("optional")]
real = pytest.mark.skipif(not all((IMPORT_DIR / f).is_file() for f in REAL.values()) or not shutil.which("bsdtar"), reason="配布アーカイブなし")


@pytest.fixture(scope="module")
def installed():
    for i, f in REAL.items(): I.install(i, f)
    return {i: I.definition(i) for i in REAL}


@real
def test_real_install(client, installed):
    p, d = installed.values(); assert len(p["zones"]) == 66 and len(p["files"]) == 66 and len(d["zones"]) == 777 and len(d["files"]) == 240
    for i in REAL: r = ok(client.get(f"{A}/instruments/{i}")); assert r["status"] == "ready" and r["report"]["ok"] and r["report"]["unsupported"] == {} and r["report"]["missing_files"] == [] and r["manifest"]["sha256"]
    assert I.install("piano.upright_kw")["reused"]  # 検証して再利用(再取得しない)
    for n in range(21, 109):
        for v in (40, 110): assert len([z for z in p["zones"] if z["key_low"] <= n <= z["key_high"] and z["vel_low"] <= v <= z["vel_high"]]) == 1, (n, v)
    assert all(abs(z["root"] - k) <= 3 for z in p["zones"] for k in (z["key_low"], z["key_high"])); assert sum(z["loop"] for z in p["zones"]) == 34


@real
def test_real_piano_layers_and_loop(client, installed):
    seen = {}
    for s in (.3, .95): r = ok(client.post(f"{A}/instruments/piano.upright_kw/preview", json={"note": "C4", "strength": s, "duration_ms": 1000, "dry": True})); seen[s] = audio(client, r["url"])[0]; assert .005 < np.abs(seen[s]).max() < .99
    a, b = (x[:, 0] / np.abs(x).max() for x in seen.values()); assert np.abs(np.corrcoef(a[:24000], b[:24000])[0, 1]) < .98  # 音量差だけでなく波形そのものが違う
    assert np.abs(seen[.95]).max() > 1.5 * np.abs(seen[.3]).max()
    r = ok(client.post(f"{A}/instruments/piano.upright_kw/preview", json={"note": "A1", "duration_ms": 10000, "dry": True})); x = audio(client, r["url"])[0][:, 0]; assert np.sqrt((x[430000:470000] ** 2).mean()) > 1e-4
    f = np.abs(np.fft.rfft(seen[.95][4800:52800, 0] * np.hanning(48000))); lo = f[255:268]; assert abs(1200 * np.log2((255 + np.argmax(lo)) / 261.63)) < 25


@real
def test_real_drums(client, installed, pid):
    r = cmd(client, pid, ("load_instrument", {"instrument_id": "drums.muldjord"}), ("add_performance_events", {"track_id": "$0.track_id", "events": [{"pad_id": "snare_1", "start_tick": k * 960, "strength": .7} for k in range(6)]}))
    _, x, _ = render(client, pid, include_tail=False); h = [x[k * 24000:k * 24000 + 4800, 0] for k in range(6)]; assert len({round(float((a ** 2).sum()), 6) for a in h}) >= 3
    t = r["results"][0]["track_id"]
    def tail(close):
        q = ok(client.post(f"{A}/projects", json={"name": "h"}))["id"]; cmd(client, q, ("load_instrument", {"instrument_id": "drums.muldjord"}), ("add_performance_events", {"track_id": "$0.track_id", "events": [{"pad_id": "hat_open", "start_tick": 0, "strength": 1}, *([{"pad_id": "hat_closed", "start_tick": 240, "strength": 0}] if close else [])]}))
        y = render(client, q, include_tail=False)[1]; return float(np.sqrt((y[10560:14400] ** 2).mean()))
    assert tail(True) < .35 * tail(False)
    for p in ok(client.get(f"{A}/tracks/{t}/pads"))["pads"]: k = ok(client.post(f"{A}/instruments/drums.muldjord/preview", json={"pad_id": p["id"], "strength": 1, "duration_ms": 200})); assert -40 < k["analysis"]["peak_dbfs"] < -.05, p["id"]


def test_sfz_envelope_and_empty_region(tmp_path):
    sf.write(tmp_path / "a.wav", np.zeros(4800), 48000); f = tmp_path / "x.sfz"; probe = lambda p: (4800, 48000)
    f.write_text("<group> lokey=1 hikey=9 ampeg_attack=0.02 ampeg_decay=0.5\n<region> sample=a.wav\n<region>\n"); r = sfz.convert(f, probe); assert r["report"]["ok"] and len(r["zones"]) == 1 and r["zones"][0]["attack_ms"] == 20
    f.write_text("<region> key=60 sample=a.wav ampeg_decay=0.5 ampeg_sustain=20\n"); assert sfz.convert(f, probe)["report"]["unsupported"] == {"ampeg_sustain": 1}


def test_optional_packs_are_not_auto_installed(client, monkeypatch):
    seen = []; monkeypatch.setattr(I, "install", lambda i: seen.append(i) or {"reused": True, "report": {"regions": 0, "files": 0}}); I.main(["install-all"]); assert seen == list(REAL)
    for i in [i for i in OPTIONAL if I.PACKS[i]["playable"] == "keys"]: d = ok(client.get(f"{A}/instruments/{i}")); assert (d["license"]["name"], d["license"]["attribution_required"]) == (("CC BY 4.0", True) if i == "wind.shakuhachi" else ("Unlicense", False) if i == "mallet.steel_drum" else ("CC0 1.0", False)) and d["range"][0] < d["range"][1]
    ids = {x["id"] for x in ok(client.get(f"{A}/instruments", params={"query": "エレキ"}))["instruments"]}; assert {"guitar.clean", "guitar.dist", "bass.finger"} <= ids


@pytest.mark.parametrize("iid", [i for i in OPTIONAL if I.PACKS[i]["playable"] == "keys"])
def test_real_optional(client, iid):
    """全鍵盤で音が出て、音程が合い、割れない。"""
    d = I.PACKS[iid]; f = d["manifest"]["filename"]
    if not (IMPORT_DIR / f).exists() or not shutil.which("bsdtar"): pytest.skip("配布アーカイブなし")
    r = I.install(iid, f); assert r["report"]["ok"] and r["report"]["unsupported"] == {}; z = I.definition(iid)["zones"]; lo, hi = d["range"]
    for n in range(lo, hi + 1):
        for v in (1, 64, 127): assert any(x["key_low"] <= n <= x["key_high"] and x["vel_low"] <= v <= x["vel_high"] for x in z), (n, v)
    out = []
    for n in sorted({lo + 2, (lo * 3 + hi) // 4, (lo + hi) // 2, (lo + 3 * hi) // 4}):
        q = ok(client.post(f"{A}/instruments/{iid}/preview", json={"note": n, "strength": 1, "duration_ms": 1200, "dry": True})); x = audio(client, q["url"])[0]; assert q["analysis"]["clipping_count"] == 0 and .02 < np.abs(x).max() < .99, (n, np.abs(x).max())
        # 基音か倍音が、平均律の位置から半音未満に収まる
        m = x[4800:52800].mean(1); m = m * np.hanning(len(m)); F = np.abs(np.fft.rfft(m, 1 << 19)); hz = 440 * 2 ** ((n - 69) / 12); w = 48000 / (1 << 19)
        best = max(((F[(b := slice(int(hz * h * .945 / w), int(hz * h * 1.058 / w)))].max(), h, int(hz * h * .945 / w) + int(F[b].argmax())) for h in (1, 2, 3, 4)), key=lambda t: t[0]); cents = 1200 * np.log2(best[2] * w / (hz * best[1]))
        out.append((n, round(20 * np.log10(np.abs(x).max()), 1), round(float(cents)), best[1], bool(np.abs(x[:, 0]).max() > 1e-3), bool(np.abs(x[:, -1]).max() > 1e-3)))
    print("MEASURE", iid, out); assert all(l and r for *_, l, r in out)


# ---- ファイル単位で取得する音源 (弦楽器) ----
STRINGS = [i for i, d in I.PACKS.items() if d["category"] == "strings" and i != "strings.contrabass"]


def test_strings_listing(client):
    al = {x["id"]: x for x in ok(client.get(f"{A}/instruments", params={"category": "strings"}))["instruments"]}; assert set(al) == {*STRINGS, "strings.contrabass"} and len(STRINGS) == 5
    ids = lambda q: {x["id"] for x in ok(client.get(f"{A}/instruments", params={"query": q}))["instruments"]}; assert ids("ストリングス") >= set(STRINGS) and "strings.violin" in ids("バイオリン") and "strings.cello" in ids("cello")
    for i in STRINGS:
        m = I.PACKS[i]["manifest"]; assert m["size"] == sum(n for _, n, _ in m["files"]) < 100 * 1024 ** 2 and all(len(h) == 64 and ".." not in p for p, _, h in m["files"]) and "/6dd651d55dde97fd4028699be9d4481f26917891/" in m["url"]
        assert "files" not in ok(client.get(f"{A}/instruments/{i}"))["manifest"]


def test_real_percussion(client):
    """すべてのパッドが、弱くも強くも鳴り、割れない。"""
    d = I.PACKS["drums.percussion"]
    if not (IMPORT_DIR / "VCSL").is_dir(): pytest.skip("配布ファイルなし")
    assert I.install("drums.percussion", "VCSL")["report"]["ok"]; got = []
    for p in d["pads"]:
        for s in (.2, 1): q = I.preview("drums.percussion", pad_id=p["id"], strength=s, dry=True); x = audio(client, q["url"])[0]; a = float(np.abs(x).max()); got.append((p["id"], s, round(20 * np.log10(a), 1))); assert .003 < a < .9, got[-1]
    print("MEASURE", got)


def test_generated_sfz(client, tmp_path, monkeypatch):
    """配布物にSFZが無い音源は、定義に入れた割り当てで導入する。鍵盤と強さに抜けと重なりが無い。"""
    import hashlib
    d = I.PACKS["strings.dan_tranh"]; monkeypatch.setattr(I, "IMPORT_DIR", tmp_path); m = {**d["manifest"], "files": []}
    for f, _, _ in d["manifest"]["files"]:
        p = tmp_path / "lib" / f; p.parent.mkdir(parents=True, exist_ok=True); sf.write(p, np.zeros(4410), 44100); m["files"].append([f, p.stat().st_size, hashlib.sha256(p.read_bytes()).hexdigest()])
    monkeypatch.setitem(I.PACKS, "strings.test", {**d, "id": "strings.test", "manifest": m}); r = I.install("strings.test", "lib"); z = I.definition("strings.test")["zones"]; assert r["report"]["ok"] and len(z) == 48 and all(q["veltrack"] == 70 and abs(q["tune"]) < 60 for q in z)
    for n in range(0, 128):
        for v in range(1, 128): assert sum(q["key_low"] <= n <= q["key_high"] and q["vel_low"] <= v <= q["vel_high"] for q in z) == (d["range"][0] <= n <= d["range"][1]), (n, v)
    x = ok(client.get(f"{A}/instruments/strings.dan_tranh")); assert "sfz_text" not in x["manifest"] and x["id"] in {q["id"] for q in ok(client.get(f"{A}/instruments", params={"query": "琴"}))["instruments"]}


def test_male_choir_pairs():
    """男声合唱は、どの鍵盤でも、高さの違う2人ぶんの録音が左右に1組ずつある。"""
    q = sfz.parse(I.PACKS["choir.male"]["manifest"]["sfz_text"]); lo, hi = I.PACKS["choir.male"]["range"]
    for n in range(lo, hi + 1): a, b = [r for r in q if int(r["key"]) == n]; assert float(a["pan"]) == -float(b["pan"]) < 0 and a["sample"] != b["sample"]


def test_cut_install(client, tmp_path, monkeypatch):
    """1本の演奏から、決めた範囲・片側だけを切り出して音源にする。"""
    import copy
    import hashlib
    d = copy.deepcopy(I.PACKS["wind.shakuhachi"]); monkeypatch.setattr(I, "IMPORT_DIR", tmp_path); (tmp_path / "lib").mkdir(); p = tmp_path / "lib/a.wav"; n = max(c[2] for c in d["manifest"]["cuts"].values()); x = np.zeros((n, 2), "float32"); x[:, 0] = .25; x[:, 1] = -.5; sf.write(p, x, 44100, subtype="FLOAT")
    m = d["manifest"]; m["files"] = [["a.wav", p.stat().st_size, hashlib.sha256(p.read_bytes()).hexdigest()]]; m["cuts"] = {k: ["a.wav", *v[1:]] for k, v in m["cuts"].items()}; monkeypatch.setitem(I.PACKS, "wind.test", {**d, "id": "wind.test"})
    r = I.install("wind.test", "lib"); z = I.definition("wind.test")["zones"]; assert r["report"]["ok"] and len(z) == 10 and all(q["loop"] and q["loop_xfade"] <= q["loop_start"] < q["loop_end"] <= I.definition("wind.test")["files"][q["file"]]["frames"] for q in z)
    assert all(sum(q["key_low"] <= k <= q["key_high"] for q in z) == (d["range"][0] <= k <= d["range"][1]) for k in range(128))
    a, b, ch = m["cuts"]["note_64.wav"][1:]; y, sr = sf.read(I.home("wind.test") / "src/note_64.wav"); assert (len(y), sr) == (b - a, 44100) and np.allclose(y, [.25, -.5][ch])
    m["cuts"]["note_64.wav"][2] = n + 9
    with pytest.raises(AppError, match="長さ"): I.install("wind.test", "lib")
    assert "cuts" not in ok(client.get(f"{A}/instruments/wind.shakuhachi"))["manifest"]


def test_file_list_install(client, tmp_path, monkeypatch):
    """フォルダから導入する。2つのSFZを鍵盤で分けてまとめ、範囲外の録音は無くてもよい。中身が違うファイル・外を指すパスは拒否する。"""
    import copy
    import hashlib
    monkeypatch.setattr(I, "IMPORT_DIR", tmp_path); src = tmp_path / "lib"; (src / "Low A").mkdir(parents=True); d = copy.deepcopy(I.PACKS["strings.ensemble"]); d["fix"] = {}
    sf.write(src / "Low A/F#1.wav", np.zeros(4800), 48000); sf.write(src / "hi.wav", np.zeros(4800), 48000)
    (src / "a.sfz").write_text("<control> default_path=Low A\\\n<region> lokey=30 hikey=62 pitch_keycenter=42 sample=F#1.wav\n<region> lokey=63 hikey=70 sample=none.wav\n"); (src / "b.sfz").write_text("<region> lokey=50 hikey=80 pitch_keycenter=72 sample=hi.wav\n")
    row = lambda p: [p, (src / p).stat().st_size, hashlib.sha256((src / p).read_bytes()).hexdigest()]; fl = [row(p) for p in ("a.sfz", "b.sfz", "Low A/F#1.wav", "hi.wav")]
    d["manifest"].update(files=fl, size=sum(n for _, n, _ in fl), sha256="x", sources=[dict(sfz="a.sfz", key_low=0, key_high=58), dict(sfz="b.sfz", key_low=59, key_high=127)]); d["range"] = [28, 82]
    monkeypatch.setitem(I.PACKS, "strings.test", {**d, "id": "strings.test"})
    r = I.install("strings.test", "lib"); assert r["report"]["ok"] and r["report"]["files"] == 2; z = I.definition("strings.test")["zones"]; assert [(q["key_low"], q["key_high"]) for q in z] == [(28, 58), (59, 82)]
    assert I.sample_path("strings.test", z[0]["file"]).is_file()
    with pytest.raises(AppError): I.install("strings.test", "../lib")
    (src / "hi.wav").write_bytes((src / "hi.wav").read_bytes()[:-1] + b"\x01")
    with pytest.raises(AppError, match="SHA-256"): I.install("strings.test", "lib")
    assert I.status("strings.test")["status"] == "ready"  # 失敗しても、前に導入したものは残る
    d["manifest"]["files"] = [["../evil", 1, "0" * 64]]
    with pytest.raises(AppError, match="パス"): I.install("strings.test", "lib")


@pytest.mark.parametrize("iid", [i for i in I.PACKS if any("loop" in z for z in I.PACKS[i].get("fix", {}).values())])
def test_real_strings_sustain(client, iid):
    """録音より長く伸ばしても音量が保たれ、継ぎ目でクリックせず、離鍵で止まる。"""
    d = I.PACKS[iid]; f = d["manifest"]["filename"]
    if not (IMPORT_DIR / f).exists() or not shutil.which("bsdtar"): pytest.skip("配布ファイルなし")
    I.install(iid, f); zs = I.definition(iid)["zones"]; assert all(z["loop"] and z.get("loop_xfade", 0) <= z["loop_start"] - z["start"] for z in zs); lo, hi = d["range"]
    for n, s in ((lo + 5, .4), ((lo + hi) // 2, 1), (hi - 8, 1)):
        q = I.preview(iid, note=n, strength=s, duration_ms=30000, dry=True); x = audio(client, q["url"])[0]; e = np.sqrt((x[:1440000] ** 2).mean(1).reshape(-1, 24000).mean(1)); db = 20 * np.log10(e[4:] / np.median(e[4:]) + 1e-9)
        assert db.min() > -10 and db.max() < 8, (n, db.min(), db.max())
        h = np.abs(np.diff(x[:1440002], 2, axis=0)).max(1).reshape(-1, 480).max(1); assert h[100:].max() < 8 * np.median(h[100:]), (n, h[100:].max() / np.median(h[100:]))  # 10msごとの急な変化
        t = 20 * np.log10(np.abs(x[1440000 + 72000:]).max() / np.abs(x[1400000:1440000]).max() + 1e-9); assert t < -40, (n, t)
