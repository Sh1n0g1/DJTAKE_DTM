"""RESTを模して、実際のMCPクライアント(HTTP)から検証する。"""
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

import anyio
import httpx2
import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))
os.environ["WAVEFORGE_API_TOKEN"] = "test-token"
import server  # noqa: E402
import uvicorn  # noqa: E402
from mcp import Client  # noqa: E402
from mcp.client.streamable_http import streamable_http_client  # noqa: E402

pytestmark = pytest.mark.anyio
calls: list[httpx2.Request] = []
NAMES = """list_projects create_project get_project_summary get_project_state get_tempo set_tempo set_time_signature save_project create_snapshot restore_snapshot undo redo
list_tracks create_track update_track duplicate_track group_tracks ungroup_tracks delete_track mute_track solo_track
list_media import_media extract_audio slice_audio analyze_pitch analyze_spectrum analyze_loudness detect_onsets normalize_audio pitch_shift_audio
create_sampler create_sampler_from_selection set_root_note set_sampler_parameters add_sampler_zone preview_sampler
create_midi_clip get_midi_notes add_midi_notes update_midi_notes delete_midi_notes transpose_notes quantize_notes humanize_notes duplicate_region
get_mixer_state set_track_volume set_track_pan add_effect update_effect remove_effect set_automation analyze_track analyze_master
render_preview render_project render_video export_stems export_midi get_job_status validate_commands execute_commands get_operation_history
auto_slice_media detect_silence detect_transients estimate_threshold list_slices get_slice_analysis update_slice split_slice merge_slices remove_slice normalize_slices
analyze_slice_pitches auto_map_slices create_sampler_from_slices export_slices get_command_schema get_parameter_spec list_snapshots
list_instruments get_instrument load_instrument preview_instrument set_instrument_params list_drum_pads replace_pad_sample add_performance_events install_instrument list_singers generate_vocal
enable_vocal_mode get_vocal_settings analyze_vocal detect_vocal_key get_vocal_pitch_curve edit_vocal_pitch apply_auto_tune set_vocal_formant set_vocal_distortion generate_vocal_harmony generate_vocal_double apply_vocal_preset list_vocal_presets save_vocal_preset render_vocal create_vocal_chops""".split()


def api(req: httpx2.Request) -> httpx2.Response:
    calls.append(req)
    path, body = req.url.path.removeprefix("/api/v1"), json.loads(req.content or b"{}")
    ok = lambda v: httpx2.Response(200, json=v)
    if path == "/projects/p1/commands":
        if body.get("base_revision") == 1:
            return httpx2.Response(409, json={"error": {"code": "revision_conflict", "message": "古い", "details": {"current_revision": 9}}})
        return ok({"revision": 10, "transaction_id": "txn_1", "dry_run": body.get("dry_run", False), "results": [{"track_id": "trk_1", "note_ids": [f"n{i}" for i in range(500)]}], "changes": [[["a", str(i)], 0, 1] for i in range(500)]})
    if path == "/clips/c1/notes":
        n = [{"id": f"n{i}", "pitch": 60, "start": i, "duration": 1, "velocity": 1} for i in range(1000)]
        return ok({"notes": n[: int(req.url.params["limit"])], "total": 1000})
    if path == "/projects/p1/render-preview":
        return ok({"id": "job_1", "kind": "preview", "status": "queued", "progress": 0})
    if path == "/jobs/job_1":
        return ok({"id": "job_1", "kind": "preview", "status": "done", "progress": 1, "result": {"export_id": "exp_1", "url": "/api/v1/exports/exp_1", "analysis": {"lufs_integrated": -9.1, "estimated_bpm": None}}})
    if path == "/exports/exp_1":
        return httpx2.Response(200, content=b"ID3mp3")
    if path == "/clips/v1/vocal/analyze":   # 済んでいる解析は、Jobにならない
        return ok({"id": None, "kind": "vocal-analysis", "status": "done", "progress": 1, "result": {"key": None, "reason": "音符が足りません", "range": None, "note_count": 150, "notes": [{"id": f"n{i}"} for i in range(150)]}})
    if path == "/clips/v1/vocal/pitch":
        return ok({"media_id": "m1", "offset": 48000, "length": 96000, "reason": None, "edit": None, "analysis": {"hop": 480, "f0": [None] * 150 + [440.0] * 250, "notes": [{"id": "n72000", "start": 72000, "end": 192000}, {"id": "n0", "start": 0, "end": 4800}]}})
    if path == "/clips/v2/vocal/pitch":
        return ok({"media_id": "m2", "offset": 0, "length": 1, "reason": "not_analyzed", "edit": None, "analysis": None})
    if path == "/clips/v1/vocal/render":
        return ok({"id": "job_2", "kind": "vocal-render", "status": "queued", "progress": 0})
    if path == "/jobs/job_2":
        return ok({"id": "job_2", "kind": "vocal-render", "status": "done", "progress": 1, "result": {"media_id": "m1"}})
    if path == "/vocal/presets":
        return ok({"presets": [{"id": "hyperpop", "name": "Hyperpop", "name_ja": "ハイパーポップ", "description_ja": "", "builtin": True, "chain": [{"type": "voice", "mix": 1, "params": {}}]}], "echo": body})
    if path == "/slice-sessions/ses_1/auto-map":
        return ok({"sampler_id": "smp_1", "track_id": "trk_9", "echo": body})
    if path == "/media/m1/auto-slice":
        return ok({"id": "ses_1", "media_id": "m1", "revision": 0, "count": 80, "warnings": [], "slices": [{"id": f"s{i}", "index": i, "spectral_centroid_hz": 1} for i in range(80)], "echo": body})
    if path == "/instruments":
        return ok({"instruments": [{"id": "chip.pico", "name": "Piko Piko", "status": "ready", "license": "x" * 500, "q": dict(req.url.params)}]})
    if path == "/instruments/drums.pop":
        return ok({"id": "drums.pop", "status": "ready", "pads": [{"id": "kick", "note": 36}]})
    if path == "/instruments/chip.pico/preview":
        return ok({"url": "/api/v1/exports/exp_2"})
    return httpx2.Response(404, json={"error": {"code": "not_found", "message": "ありません", "details": None}})


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture(scope="module")
def url():
    server.transport = httpx2.MockTransport(api)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
    u = uvicorn.Server(uvicorn.Config(server.create_app(), host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=u.run, daemon=True).start()
    while not u.started: time.sleep(0.02)
    yield f"http://127.0.0.1:{port}"
    u.should_exit = True


@pytest.fixture
async def call(url):
    calls.clear()
    async with httpx2.AsyncClient(headers={"Authorization": "Bearer test-token"}) as h, Client(streamable_http_client(url + "/mcp", http_client=h)) as c:
        async def f(tool, /, **kw):
            r = await c.call_tool(tool, kw)
            t = r.content[0].text
            return r, json.loads(t) if t.startswith("{") else t
        f.client = c
        yield f


async def test_auth(url):
    async with httpx2.AsyncClient() as h:
        assert (await h.get(url + "/healthz")).status_code == 200
        for hd in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "Basic test-token"}):
            r = await h.post(url + "/mcp", json={}, headers=hd)
            assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"
        r = await h.post(url + "/mcp", json={}, headers={"Authorization": "Bearer test-token", "Host": "evil.example"})
        assert r.status_code in (403, 421)
        r = await h.post(url + "/mcp", json={}, headers={"Authorization": "Bearer test-token", "Origin": "http://evil.example"})
        assert r.status_code == 403


async def test_tools_are_complete_and_described(call):
    tools = {t.name: t for t in (await call.client.list_tools()).tools}
    assert not set(NAMES) - set(tools)
    for t in tools.values():
        assert t.description and t.annotations and t.input_schema["additionalProperties"] is False, t.name
    assert tools["get_project_summary"].annotations.read_only_hint and tools["delete_track"].annotations.destructive_hint


async def test_edit_uses_commands_as_ai_and_stays_small(call):
    r, v = await call("create_track", project_id="p1", type="instrument", name="Lead", instrument_preset="Kawaii Supersaw", base_revision=9)
    assert not r.is_error and v["track_id"] == "trk_1" and v["change_count"] == 500 and "changes" not in v
    assert v["note_ids"][-1] == {"_omitted": 450}
    q = calls[-1]
    assert q.headers["x-actor"] == "ai" and q.headers["authorization"] == "Bearer test-token"
    b = json.loads(q.content)
    assert b["base_revision"] == 9 and b["commands"][0] == {"type": "create_track", "parameters": {"type": "instrument", "name": "Lead", "instrument": {"type": "synth", "preset": "Kawaii Supersaw"}, "volume_db": 0, "pan": 0}}


async def test_errors_pass_through(call):
    r, v = await call("mute_track", project_id="p1", track_id="t", base_revision=1)
    assert r.is_error and v["error"]["code"] == "revision_conflict" and v["error"]["details"] == {"current_revision": 9}
    r, v = await call("get_project_summary", project_id="../media")
    assert r.is_error and v["error"]["code"] == "invalid"
    r, v = await call("set_tempo", project_id="p1", bpm=150, tik=3)
    assert r.is_error and "tik" in v
    r, v = await call("analyze_pitch")
    assert r.is_error and v["error"]["code"] == "invalid"


async def test_notes_paging(call):
    _, v = await call("get_midi_notes", clip_id="c1", limit=100, offset=950)
    assert len(v["notes"]) == 50 and v["notes"][0]["id"] == "n950" and v["next_offset"] is None
    _, v = await call("get_midi_notes", clip_id="c1", limit=10)
    assert len(v["notes"]) == 10 and v["next_offset"] == 10


async def test_dry_run_and_preview(call):
    _, v = await call("validate_commands", project_id="p1", commands=[{"type": "x"}])
    assert v["valid"] and v["dry_run"] and json.loads(calls[-1].content)["dry_run"]
    r, v = await call("render_preview", project_id="p1")
    assert len(r.content) == 1 and v["result"]["url"] == "http://localhost:5041/api/v1/exports/exp_1" and v["result"]["analysis"]["estimated_bpm"] is None
    r, _ = await call("render_preview", project_id="p1", include_audio=True)
    assert r.content[1].type == "audio" and r.content[1].mime_type == "audio/mpeg" and r.content[1].data == "SUQzbXAz"


async def test_instruments(call):
    _, v = await call("list_instruments", query="ピコピコ")
    assert v["instruments"] == [{"id": "chip.pico", "name": "Piko Piko", "status": "ready"}] and calls[-1].url.params["query"] == "ピコピコ"
    _, v = await call("list_drum_pads", instrument_id="drums.pop")
    assert v["pads"] == [{"id": "kick", "note": 36}]
    _, v = await call("preview_instrument", instrument_id="chip.pico", note="C5", params={"pulse_width": 0.125})
    assert v["url"].startswith("http://localhost:5041/") and json.loads(calls[-1].content) == {"note": "C5", "strength": 0.8, "duration_ms": 500, "params": {"pulse_width": 0.125}}
    ev = [{"note": "C5", "start_tick": 0, "duration_ticks": 240, "strength": 0.72}, {"pad_id": "kick", "start_tick": 0, "duration_ticks": 240}]
    r, _ = await call("add_performance_events", project_id="p1", track_id="t", instrument_id="chip.pico", events=ev)
    assert not r.is_error
    c = json.loads(calls[-1].content)["commands"][0]
    assert c["type"] == "add_performance_events" and c["parameters"]["events"][0]["note"] == "C5" and c["parameters"]["events"][1] == {"pad_id": "kick", "start_tick": 0, "duration_ticks": 240, "strength": 0.8}
    for name, kw in [("add_performance_events", dict(project_id="p1", track_id="t", events=[{"start_tick": 0, "duration_ticks": 1}])), ("replace_pad_sample", dict(project_id="p1", track_id="t", pad_id="kick")), ("get_instrument", dict(instrument_id="../media")), ("list_drum_pads", {})]:
        r, v = await call(name, **kw)
        assert r.is_error and v["error"]["code"] == "invalid", name


async def test_auto_slice(call):
    _, v = await call("auto_slice_media", media_id="m1", mode="silence", threshold_db=-40, params={"backtrack": True})
    assert json.loads(calls[-1].content) == {"backtrack": True, "mode": "silence", "threshold_db": -40}
    assert v["count"] == 80 and len(v["slices"]) == 50 and v["next_offset"] == 50 and "spectral_centroid_hz" not in v["slices"][0]


async def test_vocal(call):
    sent = lambda: json.loads(calls[-1].content)["commands"][0]
    _, v = await call("detect_vocal_key", clip_id="v1")
    assert v["status"] == "done" and v["result"] == {"key": None, "reason": "音符が足りません", "range": None, "note_count": 150}
    _, v = await call("analyze_vocal", clip_id="v1")
    assert len(v["result"]["notes"]) == 101 and v["result"]["notes"][-1] == {"_omitted": 50}
    _, v = await call("get_vocal_pitch_curve", clip_id="v1", points=10)   # 使っている範囲(1〜3秒)を10点に間引く
    assert (v["start_frame"], v["end_frame"], v["step_frames"]) == (48000, 144000, 9600) and v["midi"] == [None, None] + [69.0] * 8 and [n["id"] for n in v["notes"]] == ["n72000"]
    _, v = await call("get_vocal_pitch_curve", clip_id="v1", start_frame=0, end_frame=9600)
    assert v["midi"] == [None] * 20 and v["step_frames"] == 480
    r, v = await call("get_vocal_pitch_curve", clip_id="v2")
    assert r.is_error and v["error"]["code"] == "not_analyzed"
    await call("edit_vocal_pitch", project_id="p1", clip_id="v1", notes={"n0": {"shift": 0.5, "vibrato": None}, "n1": None})
    assert sent() == {"type": "edit_vocal_pitch", "parameters": {"clip_id": "v1", "notes": {"n0": {"shift": 0.5, "vibrato": None}, "n1": None}}}
    await call("apply_auto_tune", project_id="p1", track_id="t", mode="hard", speed_ms=0)
    assert sent() == {"type": "set_vocal_effect", "parameters": {"track_id": "t", "type": "vocal_tune", "bypass": False, "params": {"mode": "hard", "speed": 0}}}
    await call("apply_auto_tune", project_id="p1", clip_id="v1", method="notes", amount=0.6)
    assert [c.url.path.split("/")[-1] for c in calls[-2:]] == ["analyze", "commands"] and sent() == {"type": "auto_tune_clip", "parameters": {"clip_id": "v1", "amount": 0.6}}
    await call("set_vocal_formant", project_id="p1", clip_id="v1", semitones=3)
    assert sent()["parameters"] == {"clip_id": "v1", "type": "voice", "params": {"formant": 3}, "bypass": False}
    await call("set_vocal_distortion", project_id="p1", track_id="t", drive_db=24, type="hard_clip")
    assert sent()["parameters"] == {"track_id": "t", "type": "vocal_dist", "params": {"drive": 24, "type": "hard_clip"}, "bypass": False, "add": True}
    await call("generate_vocal_harmony", project_id="p1", track_id="t", voices=[{"interval": "third_up"}])
    assert sent() == {"type": "create_harmony", "parameters": {"track_id": "t", "voices": [{"interval": "third_up", "level_db": -8, "pan": 0}], "group": False, "copy_effects": False}}
    for name, kw, type_ in (("enable_vocal_mode", {"track_id": "t"}, "set_vocal_mode"), ("generate_vocal_double", {"track_id": "t"}, "create_double"), ("apply_vocal_preset", {"track_id": "t", "preset": "hyperpop"}, "apply_vocal_preset")):
        await call(name, project_id="p1", **kw)
        assert sent()["type"] == type_, name
    _, v = await call("list_vocal_presets")
    assert v["presets"][0]["effects"] == ["voice"] and "chain" not in v["presets"][0]
    await call("save_vocal_preset", name="x", clip_id="v1")
    assert json.loads(calls[-1].content) == {"name": "x", "clip_id": "v1", "description": ""}
    _, v = await call("render_vocal", clip_id="v1", source="dry")
    assert v["result"]["url"] == "http://localhost:5041/api/v1/media/m1/audio"
    _, v = await call("create_vocal_chops", project_id="p1", clip_id="v1", by="syllable")
    assert v["sampler_id"] == "smp_1" and v["session_id"] == "ses_1" and v["slice_count"] == 80 and v["echo"]["project_id"] == "p1" and any(json.loads(c.content or b"{}").get("preset") == "Vocal Syllables" for c in calls)
    for name, kw in (("apply_auto_tune", dict(project_id="p1", track_id="t", method="notes")), ("apply_auto_tune", dict(project_id="p1", clip_id="v1", method="notes", mode="hard")), ("save_vocal_preset", dict(name="x"))):
        r, v = await call(name, **kw)
        assert r.is_error and v["error"]["code"] == "invalid", name


async def test_stdio():
    from mcp import StdioServerParameters
    p = StdioServerParameters(command=sys.executable, args=[str(Path(server.__file__)), "--stdio"], env={"WAVEFORGE_API_TOKEN": "x", "WAVEFORGE_API_URL": "http://127.0.0.1:9"})
    async with Client(p) as c:
        assert len((await c.list_tools()).tools) == len(server.TOOLS)
        r = await c.call_tool("list_projects", {})
        assert r.is_error and "unreachable" in r.content[0].text


async def test_command_parameters_match_backend(call):
    """ツールが送るコマンド名が、backendの定義に実在すること(リポジトリ内で実行した場合だけ)。"""
    src = os.environ.get("WAVEFORGE_COMMANDS_PY", "")
    if not src or not Path(src).exists():
        pytest.skip("WAVEFORGE_COMMANDS_PY なし")
    import re
    defined = {n for f in (Path(src), Path(src).with_name("vocal_mode.py")) if f.exists() for n in re.findall(r"^def (\w+)\(doc, p\)", f.read_text(encoding="utf-8"), re.M)}
    used = set(re.findall(r'run\(project_id, "(\w+)"', Path(server.__file__).read_text(encoding="utf-8")))
    assert used and used <= defined, used - defined


async def test_public_mode_uses_callers_token(url, monkeypatch):
    """公開モードでは、呼んだ人のトークンだけをAPIに渡す。サーバーのトークンは通さない。"""
    monkeypatch.setattr(server, "SITE_URL", "https://dtm.example.com"); seen = []
    def fake(req):
        seen.append(req.headers["authorization"]); who = {"Bearer djtk_a": "A", "Bearer djtk_b": "B"}.get(seen[-1])
        if not who: return httpx2.Response(401, json={"error": {"code": "unauthorized", "message": "x", "details": None}})
        return httpx2.Response(200, json={"projects": [{"id": who, "name": who}]} if req.url.path.endswith("/projects") else {"id": who})
    monkeypatch.setattr(server, "transport", httpx2.MockTransport(fake))
    async with httpx2.AsyncClient() as h:
        for t in (None, "Bearer test-token", "Bearer djtk_x"): assert (await h.post(url + "/mcp", json={}, headers={"Authorization": t} if t else {})).status_code == 401, t
    async def names(t):
        async with httpx2.AsyncClient(headers={"Authorization": f"Bearer {t}"}) as h, Client(streamable_http_client(url + "/mcp", http_client=h)) as c: return json.loads((await c.call_tool("list_projects", {})).content[0].text)
    async with anyio.create_task_group() as g:   # 同時に呼んでも混ざらない
        out = {}
        async def go(k, t): out[k] = json.dumps(await names(t))
        for i in range(6): g.start_soon(go, i, "djtk_a" if i % 2 else "djtk_b")
    for i in range(6): assert ('"A"' in out[i]) == bool(i % 2) and ('"B"' in out[i]) != bool(i % 2)
    assert not any("test-token" in x for x in seen[4:])
