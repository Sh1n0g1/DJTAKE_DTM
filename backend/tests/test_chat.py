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
            m = {"role": "assistant", "content": None, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "propose_commands", "arguments": json.dumps(args)}}]} if first else {"role": "assistant", "content": "案を出しました"}
            out, ct = json.dumps({"choices": [{"message": m}]}), "application/json"
        else:
            ev = [("message_start", {"message": {"id": "msg_1", "type": "message", "role": "assistant", "model": b["model"], "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}})]
            if first: ev += [("content_block_start", {"index": 0, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "propose_commands", "input": {}}}), ("content_block_delta", {"index": 0, "delta": {"type": "input_json_delta", "partial_json": json.dumps(args)}})]
            else: ev += [("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}), ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": "案を出しました"}})]
            ev += [("content_block_stop", {"index": 0}), ("message_delta", {"delta": {"stop_reason": "tool_use" if first else "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 5}}), ("message_stop", {})]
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
    assert m["role"] == "assistant", m; assert m["text"] == "案を出しました" and m["data"]["proposal"]["status"] == "pending" and m["data"]["proposal"]["preview"]["change_count"] >= 2 and n() == 0
    c = f"{V}/projects/{pid}/chat/{m['id']}"; a = client.post(c + "/apply"); assert a.status_code == 200, a.text; assert n() == 1 and client.post(c + "/apply").status_code == 409
    assert client.post(c + "/undo").status_code == 200 and n() == 0; assert client.post(c + "/apply").status_code == 200 and n() == 1; assert client.post(c + "/rerun").status_code == 200 and n() == 2
    if provider == "anthropic": p, h, b = seen[0]; assert b["model"] == "claude-opus-5-6" and b["fallbacks"] == "default" and "thinking" not in b and "server-side-fallback-2026-07-01" in h.get("anthropic-beta", "")


def test_unconfigured(client, monkeypatch):
    for k in ("AI_PROVIDER", "ANTHROPIC_API_KEY"): monkeypatch.delenv(k, raising=False)
    pid = client.post("/api/v1/projects", json={}).json()["id"]; r = client.post(f"/api/v1/projects/{pid}/chat", json={"text": "x"}); assert r.status_code == 503 and r.json()["error"]["code"] == "ai_not_configured"
