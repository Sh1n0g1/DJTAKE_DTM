"""AIチャット: 外部APIの代わりにローカルの模擬サーバーを使い、提案→承認→適用→取り消しを通す。"""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

CMDS = [{"type": "create_track", "parameters": {"type": "instrument", "name": "AI Lead"}}, {"type": "create_midi_clip", "parameters": {"track_id": "$0.track_id", "notes": [{"pitch": 72, "start": 0, "duration": 480}]}}]
seen = []


class Mock(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers["content-length"]))); seen.append((self.path, dict(self.headers), b)); first = not any(m["role"] in ("tool",) or isinstance(m["content"], list) and m["content"][0].get("type") == "tool_result" for m in b["messages"] if m["role"] != "system")
        args = {"summary": "リードを追加", "commands": CMDS}
        if "/chat/completions" in self.path:
            m = {"role": "assistant", "content": None, "reasoning_content": "リードが無い", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "propose_commands", "arguments": json.dumps(args)}}]} if first else {"role": "assistant", "content": "案を出しました"}
            out, ct = json.dumps({"choices": [{"message": m}]}), "application/json"
        else:
            ev = [("message_start", {"message": {"id": "msg_1", "type": "message", "role": "assistant", "model": b["model"], "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}})]
            if first: ev += [("content_block_start", {"index": 0, "content_block": {"type": "thinking", "thinking": "", "signature": ""}}), ("content_block_delta", {"index": 0, "delta": {"type": "thinking_delta", "thinking": "リードが無い"}}), ("content_block_delta", {"index": 0, "delta": {"type": "signature_delta", "signature": "sig"}}), ("content_block_stop", {"index": 0})]
            if first: ev += [("content_block_start", {"index": 1, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "propose_commands", "input": {}}}), ("content_block_delta", {"index": 1, "delta": {"type": "input_json_delta", "partial_json": json.dumps(args)}})]
            else: ev += [("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}), ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": "案を出しました"}})]
            ev += [("content_block_stop", {"index": int(first)}), ("message_delta", {"delta": {"stop_reason": "tool_use" if first else "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 5}}), ("message_stop", {})]
            out, ct = "".join(f"event: {k}\ndata: {json.dumps({'type': k, **v})}\n\n" for k, v in ev), "text/event-stream"
        self.send_response(200); self.send_header("content-type", ct); self.end_headers(); self.wfile.write(out.encode())


@pytest.fixture
def mock():
    s = ThreadingHTTPServer(("127.0.0.1", 0), Mock); threading.Thread(target=s.serve_forever, daemon=True).start(); seen.clear(); yield f"http://127.0.0.1:{s.server_port}"; s.shutdown()


@pytest.mark.parametrize("provider", ["anthropic", "openai_compatible"])
def test_propose_apply_undo(client, monkeypatch, mock, provider):
    monkeypatch.setenv("AI_PROVIDER", provider); monkeypatch.setenv("ANTHROPIC_API_KEY", "secret-a"); monkeypatch.setenv("OPENAI_API_KEY", "secret-o"); monkeypatch.setenv("ANTHROPIC_BASE_URL", mock); monkeypatch.setenv("AI_BASE_URL", mock + "/v1"); monkeypatch.setenv("AI_MODEL", "claude-opus-5-6" if provider == "anthropic" else "m")
    V = "/api/v1"; pid = client.post(V + "/projects", json={}).json()["id"]; n = lambda: len(client.get(f"{V}/projects/{pid}").json()["document"]["clips"])
    cfg = client.get(V + "/ai/config"); assert cfg.json()["configured"] and "secret" not in cfg.text
    r = client.post(f"{V}/projects/{pid}/chat", json={"text": "リードを足して"}); assert r.status_code == 200, r.text; user, m = r.json()["messages"]
    assert m["role"] == "assistant", m; assert m["text"] == "案を出しました" and m["data"]["proposal"]["status"] == "pending" and m["data"]["proposal"]["preview"]["change_count"] >= 2 and n() == 0 and m["data"]["thinking"] == "リードが無い"
    c = f"{V}/projects/{pid}/chat/{m['id']}"; a = client.post(c + "/apply"); assert a.status_code == 200, a.text; assert n() == 1 and client.post(c + "/apply").status_code == 409
    assert client.post(c + "/undo").status_code == 200 and n() == 0; assert client.post(c + "/apply").status_code == 200 and n() == 1; assert client.post(c + "/rerun").status_code == 200 and n() == 2
    if provider == "anthropic": p, h, b = seen[0]; assert b["model"] == "claude-opus-5-6" and b["fallbacks"] == "default" and b["thinking"] == {"type": "adaptive", "display": "summarized"} and "server-side-fallback-2026-07-01" in h.get("anthropic-beta", ""); back = seen[1][2]["messages"][-2]["content"][0]; assert back["type"] == "thinking" and back["signature"] == "sig"   # 考えは書き換えずに返す


def test_unconfigured(client, monkeypatch):
    for k in ("AI_PROVIDER", "ANTHROPIC_API_KEY"): monkeypatch.delenv(k, raising=False)
    pid = client.post("/api/v1/projects", json={}).json()["id"]; r = client.post(f"/api/v1/projects/{pid}/chat", json={"text": "x"}); assert r.status_code == 503 and r.json()["error"]["code"] == "ai_not_configured"


def test_model_choice_and_usage(client, monkeypatch, mock):
    monkeypatch.setenv("AI_PROVIDER", "anthropic"); monkeypatch.setenv("ANTHROPIC_API_KEY", "k"); monkeypatch.setenv("ANTHROPIC_BASE_URL", mock); monkeypatch.delenv("AI_MODEL", raising=False)
    V = "/api/v1"; pid = client.post(V + "/projects", json={}).json()["id"]; cfg = lambda: client.get(V + "/ai/config").json(); before = client.get(V + "/me/ai-usage").json()["total"]; old = next((x for x in before if x["model"] == "claude-haiku-5-5"), None)
    assert cfg()["model"] == "claude-opus-5-6" and [m["id"] for m in cfg()["models"]] == ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6"]
    assert client.put(V + "/me/ai-model", json={"model": "claude-fable-5-2"}).status_code == 422; assert client.put(V + "/me/ai-model", json={"model": "claude-haiku-5-5"}).json() == {"model": "claude-haiku-5-5"} == {"model": cfg()["model"]}
    assert client.post(f"{V}/projects/{pid}/chat", json={"text": "リードを足して"}).json()["messages"][1]["role"] == "assistant"
    assert {b["model"] for _, _, b in seen} == {"claude-haiku-5-5"} and not any("fallbacks" in b for _, _, b in seen)   # Haikuは切り替えに非対応
    u = client.get(V + "/me/ai-usage").json(); x = next(r for r in u["this_month"] if r["model"] == "claude-haiku-5-5"); d = lambda k: x[k] - (old[k] if old else 0)
    assert (d("requests"), d("input"), d("output")) == (1, 2, 10) and abs(d("usd") - 5.2e-6) < 1e-6   # 依頼1回、呼び出し2回
    monkeypatch.setenv("AI_MODEL", "claude-x"); client.put(V + "/me/ai-model", json={"model": "claude-x"}); assert cfg()["model"] == "claude-x" and cfg()["models"][-1] == {"id": "claude-x", "name": "claude-x", "input": None, "output": None, "long_over": None, "locked": False}
    monkeypatch.delenv("AI_MODEL"); assert cfg()["model"] == "claude-opus-5-6"
    monkeypatch.setenv("AI_PROVIDER", "local"); assert cfg()["models"] == []


def test_instrument_tools(client, monkeypatch):
    from app.services import llm
    monkeypatch.setenv("AI_PROVIDER", "anthropic"); monkeypatch.setenv("ANTHROPIC_API_KEY", "k"); got = {}
    def run(self, system, history, tools, call):
        assert {"list_instruments", "describe_instrument"} <= {t["name"] for t in tools}
        for k, a in {"all": ("list_instruments", {}), "drums": ("list_instruments", {"category": "drums"}), "one": ("describe_instrument", {"instrument_id": "drums.pop"}), "chip": ("describe_instrument", {"instrument_id": "chip.pico"}), "none": ("describe_instrument", {"instrument_id": "x.y"})}.items(): ok, t = call(*a); got[k] = (ok, json.loads(t))
        return "はい"
    monkeypatch.setattr(llm.Anthropic, "run", run); V = "/api/v1"; pid = client.post(V + "/projects", json={}).json()["id"]; assert client.post(f"{V}/projects/{pid}/chat", json={"text": "音源は？"}).json()["messages"][1]["text"] == "はい"
    ids = {i["id"] for i in got["all"][1]["instruments"]}; assert ids == {i["id"] for i in client.get(V + "/instruments").json()["instruments"]} and got["all"][1]["count"] == len(ids) > 20 and all(i["status"] for i in got["all"][1]["instruments"])
    assert 0 < len(got["drums"][1]["instruments"]) < len(ids) and got["one"][1]["pads"] and got["chip"][1]["params"]["pulse_width"] and got["none"][0] is False


def test_usage_cost():
    from types import SimpleNamespace as N

    from app.services import ai_models as M
    assert M.cost("claude-haiku-5-5", 90_000, 1000, 10_000, 0) == pytest.approx(.0096) and M.cost("claude-haiku-5-5", 90_000, 1000, 10_001, 0) == pytest.approx(.04800005) and M.cost("claude-opus-5-6", 1000, 1000, 1000, 1000) == pytest.approx(.0292) and M.cost("unknown", 1, 1, 1, 1) is None
    u = lambda t, m, i, o: N(type=t, model=m, input_tokens=i, output_tokens=o, cache_read_input_tokens=0, cache_creation_input_tokens=None)
    r = lambda cat, stop="end_turn", its=(), out=5: N(model="claude-sonnet-5", stop_reason=stop, stop_details=N(category=cat), content=[N(type="fallback", trigger=N(category=cat))] if its else [], usage=N(iterations=list(its) or None, input_tokens=9, output_tokens=out, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    its = (u("message", "claude-sonnet-5-6", 7, 0), u("fallback_message", "claude-sonnet-5", 9, 5))
    assert [a[0] for a in M.attempts(r("cyber", its=its), "claude-sonnet-5-6")] == ["claude-sonnet-5"] and [a[0] for a in M.attempts(r("bio", its=its), "claude-sonnet-5-6")] == ["claude-sonnet-5-6", "claude-sonnet-5"]
    assert M.attempts(r("cyber", "refusal", out=0), "x") == [] and M.attempts(r("cyber", "refusal", out=3), "x") == [("claude-sonnet-5", 9, 3, 0, 0)] and len(M.attempts(r("bio", "refusal", out=0), "x")) == 1


def test_tempo_tools(client, monkeypatch):
    """AIは途中のテンポ変更の位置を get_tempo で知り、その位置を消せる。何も無い位置は案にならない。"""
    from app.services import llm
    V = "/api/v1"; pid = client.post(V + "/projects", json={"bpm": 120}).json()["id"]; run = lambda *cs: client.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p} for t, p in cs]})
    assert run(("set_time_signature", {"numerator": 3, "denominator": 4, "tick": 7680}), ("set_tempo", {"tick": 3840, "bpm": 60}), ("set_tempo", {"tick": 7680 + 2880 + 960, "bpm": 90})).status_code == 200
    got = {}
    class Fake:
        name, model, configured = "fake", "m", True
        def run(self, system, history, tools, call):
            assert "get_tempo" in {t["name"] for t in tools} and "remove_tempo" in system
            ok, text = call("get_tempo", {}); assert ok; got.update(json.loads(text)); go = lambda ts: call("propose_commands", {"summary": "一定にする", "commands": [{"type": "remove_tempo", "parameters": {"tick": t}} for t in ts]})
            ok, text = go([4000]); assert not ok and "テンポ変更はありません" in text and "3840" in text
            ok, _ = go([x["tick"] for x in got["tempos"][1:]]); assert ok; return "案を出しました"
    monkeypatch.setattr(llm, "current", lambda: Fake()); m = client.post(f"{V}/projects/{pid}/chat", json={"text": "途中のテンポ変更を無くして"}).json()["messages"][1]
    assert [(x["bar"], x["beat"], x["sec"], x["bpm"]) for x in got["tempos"]] == [(1, 1, 0, 120), (2, 1, 2, 60), (4, 2, 10, 90)] and got["time_signatures"][1]["bar"] == 3
    assert client.post(f"{V}/projects/{pid}/chat/{m['id']}/apply").status_code == 200; assert [x["bpm"] for x in client.get(f"{V}/projects/{pid}/tempo").json()["tempos"]] == [120]
