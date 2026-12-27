"""起動中のスタックに対するE2E。PROMPT 26章の AI Integration Test と 29章のMCP/REST一致。

  WAVEFORGE_E2E_MCP_URL=http://localhost:5041/mcp  WAVEFORGE_API_TOKEN=…
  WAVEFORGE_E2E_API_URL (既定: MCP URLの /mcp を /api/v1 に置き換えたもの)
"""
import io
import json
import math
import os
import struct
import wave

import httpx2
import pytest

URL = os.environ.get("WAVEFORGE_E2E_MCP_URL")
pytestmark = [pytest.mark.anyio, pytest.mark.skipif(not URL, reason="WAVEFORGE_E2E_MCP_URL なし")]
SR = 48000


@pytest.fixture
def anyio_backend():
    return "asyncio"


def tone(parts):
    """[(周波数 or None, 秒)] → 16bitモノラルWAV"""
    pcm = b"".join(struct.pack("<h", int(16000 * math.sin(2 * math.pi * f * i / SR) * min(1, i / 240, (n - i) / 240)) if f else 0) for f, s in parts for n in [int(s * SR)] for i in range(n))
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(SR), w.writeframes(pcm)
    return b.getvalue()


@pytest.fixture
async def env():
    from mcp import Client
    from mcp.client.streamable_http import streamable_http_client
    h = {"Authorization": "Bearer " + os.environ["WAVEFORGE_API_TOKEN"]}
    api = os.environ.get("WAVEFORGE_E2E_API_URL") or URL.removesuffix("/mcp") + "/api/v1"
    async with httpx2.AsyncClient(headers=h, timeout=300) as http, Client(streamable_http_client(URL, http_client=http)) as c:
        async def call(tool, /, **kw):
            r = await c.call_tool(tool, kw)
            assert not r.is_error, (tool, r.content[0].text)
            return json.loads(r.content[0].text)

        async def rest(method, path, **kw):
            r = await http.request(method, api + path, **kw)
            assert r.status_code < 400, (path, r.text)
            return r

        async def upload(data):
            return (await rest("POST", "/media/import", files={"file": ("e2e-tone.wav", data, "audio/wav")})).json()["id"]
        yield call, rest, upload


async def test_compose_with_sampler(env):
    call, rest, upload = env
    p = await call("create_project", name="MCP E2E", bpm=120)                                    # 1
    pid = p["project_id"]
    await call("set_tempo", project_id=pid, bpm=150)                                              # 2
    mid = await upload(tone([(440, 1.0)]))                                                        # 3
    a = await call("analyze_pitch", media_id=mid)                                                 # 4
    assert a["midi_note"] == 69 and abs(a["cents"]) < 5
    s = await call("create_sampler_from_selection", project_id=pid, media_id=mid, start_sec=0, end_sec=1, name="Tone", create_track=False)  # 5
    assert s["detected"][0]["midi_note"] == 69
    t = await call("create_track", project_id=pid, type="sampler", name="Tone", sampler_id=s["sampler_id"])  # 6
    snap = await call("create_snapshot", project_id=pid, name="ノート登録前")
    c = await call("create_midi_clip", project_id=pid, track_id=t["track_id"], length=3840)
    await call("add_midi_notes", project_id=pid, clip_id=c["clip_id"], notes=[{"pitch": 81, "start": i * 480, "duration": 480} for i in range(8)])  # 7
    assert (await call("get_midi_notes", clip_id=c["clip_id"]))["total"] == 8
    await call("set_track_volume", project_id=pid, track_id=t["track_id"], volume_db=-6)           # 8
    await call("add_effect", project_id=pid, track_id=t["track_id"], type="distortion", params={"drive": 6})  # 9
    r = await call("render_project", project_id=pid, format="wav24", sample_rate=48000, include_tail=False)  # 10
    assert r["status"] == "done"
    data = (await rest("GET", f"/exports/{r['result']['export_id']}")).content
    with wave.open(io.BytesIO(data)) as w:
        assert w.getframerate() == SR and w.getsampwidth() == 3 and w.getnframes() == round(4 * 60 / 150 * SR)
    m = await call("analyze_loudness", export_id=r["result"]["export_id"])                         # 11
    assert m["peak_dbfs"] is not None and -40 < m["peak_dbfs"] <= 0
    f = await call("analyze_pitch", export_id=r["result"]["export_id"], start_sec=0.02, end_sec=0.18)
    assert f["midi_note"] == 81
    await call("restore_snapshot", project_id=pid, snapshot_id=snap["id"])                         # 12
    assert (await call("get_project_state", project_id=pid))["counts"]["clips"] == 0
    await call("undo", project_id=pid)
    assert (await call("get_midi_notes", clip_id=c["clip_id"]))["total"] == 8
    assert any(h["actor"] == "ai" for h in (await call("get_operation_history", project_id=pid))["history"])
    await call("save_project", project_id=pid)
    await rest("DELETE", f"/projects/{pid}")
    await rest("DELETE", f"/media/{mid}")


async def test_auto_slice_matches_rest(env):
    call, rest, upload = env
    mid = await upload(tone([x for f in (262, 330, 392, 440, 523) for x in ((f, .4), (None, .3))]))
    p = {"mode": "silence", "threshold_db": -40, "release_threshold_db": -46, "min_silence_ms": 100}
    key = lambda v: [(x["start_frame"], x["end_frame"], x["root_note"]) for x in v["slices"]]
    a, b = await call("auto_slice_media", media_id=mid, **p), (await rest("POST", f"/media/{mid}/auto-slice", json=p)).json()
    assert a["count"] == 5 and key(a) == key(b) and [x["root_note"] for x in a["slices"]] == [60, 64, 67, 69, 72]
    pid = (await call("create_project", name="MCP slice E2E"))["project_id"]
    m = await call("auto_map_slices", session_id=a["session_id"], project_id=pid, mapping={"mode": "pitch"})
    assert sorted(x["root_note"] for x in m["mapping"]) == [60, 64, 67, 69, 72]
    n = await call("merge_slices", session_id=a["session_id"], slice_ids=[x["id"] for x in a["slices"][:2]])
    assert n["count"] == 4
    assert (await call("undo_slices", session_id=a["session_id"]))["count"] == 5
    assert (await call("export_slices", session_id=a["session_id"]))["count"] == 5
    await rest("DELETE", f"/projects/{pid}")
    await rest("DELETE", f"/media/{mid}")


async def test_instrument_to_wav(env):
    """30.6-3: 音源選択 → Piko Pikoのパルス幅変更 → 演奏 → WAV書き出し → 解析"""
    call, rest, _ = env
    found = (await call("list_instruments", query="ピコピコ"))["instruments"]
    assert "chip.pico" in [i["id"] for i in found]
    d = await call("get_instrument", instrument_id="chip.pico")
    assert d["status"] == "ready" and "pulse_width" in d["params"] and len(d["macros"]) == 4
    pid = (await call("create_project", name="MCP instrument E2E", bpm=120))["project_id"]
    tid = (await call("load_instrument", project_id=pid, instrument_id="chip.pico", params={"pulse_width": 0.25}))["track_id"]
    # A5を4分音符で4回。長さは1小節=2秒
    await call("add_performance_events", project_id=pid, track_id=tid, events=[{"note": "A5", "start_tick": i * 960, "duration_ticks": 900, "strength": 0.8} for i in range(4)])

    async def render():
        r = await call("render_project", project_id=pid, include_tail=False)  # 既定の wav24 / 48kHz
        assert r["status"] == "done" and not r["result"].get("missing_assets")
        data = (await rest("GET", f"/exports/{r['result']['export_id']}")).content
        with wave.open(io.BytesIO(data)) as w:
            assert (w.getframerate(), w.getsampwidth()) == (SR, 3) and w.getnframes() >= SR * 1.9
        return r["result"]["export_id"], data
    e1, w1 = await render()
    _, again = await render()
    assert w1 == again  # 同じシードなら同じ波形
    await call("set_instrument_params", project_id=pid, track_id=tid, params={"pulse_width": 0.5})
    t = (await call("get_project_state", project_id=pid, section="tracks", ids=[tid]))["tracks"][tid]
    assert t["instrument"]["instrument_id"] == "chip.pico" and t["instrument"]["params"]["pulse_width"] == 0.5
    e2, w2 = await render()
    assert w1 != w2

    # 50%の矩形波は偶数倍音を持たず、25%は2倍音(1760Hz)を持つ
    async def second_harmonic(e):
        s = (await rest("POST", "/analysis/spectrum", json={"export_id": e, "fft_size": 8192, "max_points": 4096})).json()
        band = lambda lo, hi: max(d for f, d in zip(s["frequencies"], s["db"]) if lo < f < hi)
        return band(1700, 1820) - band(840, 920)
    assert await second_harmonic(e1) > await second_harmonic(e2) + 10
    m = await call("analyze_loudness", export_id=e2)
    assert m["peak_dbfs"] is not None and -40 < m["peak_dbfs"] <= 0
    p = await call("analyze_pitch", export_id=e2, start_sec=0.02, end_sec=0.3)
    assert p["midi_note"] == 81
    pads = await call("list_drum_pads", instrument_id="drums.pop")
    assert len(pads["pads"]) >= 8
    dt = (await call("load_instrument", project_id=pid, instrument_id="drums.pop"))["track_id"]
    n = await call("add_performance_events", project_id=pid, track_id=dt, events=[{"pad_id": pads["pads"][0]["id"], "start_tick": i * 960, "duration_ticks": 240, "strength": 0.9} for i in range(4)])
    assert (await call("get_midi_notes", clip_id=n["clip_id"]))["total"] == 4
    await call("undo", project_id=pid)
    assert (await call("get_project_state", project_id=pid))["counts"]["clips"] == 1
    await rest("DELETE", f"/projects/{pid}")
