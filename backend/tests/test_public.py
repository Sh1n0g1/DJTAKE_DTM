"""公開モード: Googleログイン、登録パスワード、他人のデータに触れないこと。"""
import base64
import io
import json
import re
import time
import zipfile
from urllib.parse import parse_qs, urlsplit

import httpx
import numpy as np
import pytest
from conftest import tone, wav
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import config, who
from app.main import app
from app.services import accounts as A
from app.services import jobs, llm, quota

SITE = "https://dtm.example.com"
V = "/api/v1"
PW = "correct-horse-battery"


@pytest.fixture(scope="module", autouse=True)
def public():
    mp = pytest.MonkeyPatch()
    for k, v in dict(SITE_URL=SITE, PUBLIC=True, GOOGLE_ID="gid", GOOGLE_SECRET="gsec", SIGNUP_PASSWORD=PW, ADMIN_EMAIL="boss@example.com", OPERATOR="<運営>", CONTACT="help@example.com").items(): mp.setattr(config, k, v)
    yield
    mp.undo()


def google(sub, email, nonce, **over):
    t = {"iss": "https://accounts.google.com", "aud": "gid", "exp": time.time() + 600, "sub": sub, "email": email, "email_verified": True, "name": "名前 " + sub, "nonce": nonce, **over}
    seg = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
    def h(req):
        f = parse_qs(req.content.decode()); assert f["client_secret"] == ["gsec"] and f["redirect_uri"] == [SITE + V + "/auth/callback"] and f["code_verifier"]
        return httpx.Response(200, json={"id_token": f"{seg({})}.{seg(t)}.x"})
    return httpx.MockTransport(h)


def browser(): c = TestClient(app, base_url=SITE, follow_redirects=False); c.headers["Origin"] = SITE; return c


def routes(): return [(m.upper(), p) for p, x in app.openapi()["paths"].items() for m in x if p.startswith(V)]


def login(c, sub, email, state=None, **over):
    r = c.get(V + "/auth/login"); assert r.status_code == 303; q = parse_qs(urlsplit(r.headers["location"]).query)
    A.transport = google(sub, email, q["nonce"][0], **over)
    return c.get(V + "/auth/callback", params={"code": "x", "state": state or q["state"][0]})


def join(sub, email):
    c = browser(); assert login(c, sub, email).headers["location"] == "/"
    r = c.post(V + "/auth/signup", json={"password": PW, "name": "", "agree": True}); assert r.status_code == 201, r.text
    return c


@pytest.fixture(scope="module")
def boss(): return join("s-boss", "boss@example.com")
@pytest.fixture(scope="module")
def a(): return join("s-a", "a@example.com")
@pytest.fixture(scope="module")
def b(): return join("s-b", "b@example.com")


def ok(r, *codes): assert r.status_code in (codes or (200, 201, 202, 204)), (r.request.method, str(r.request.url), r.status_code, r.text[:300]); return r.json() if r.content else None


@pytest.fixture(scope="module")
def own(a):
    """Aの持ち物を一通り作る。"""
    m = ok(a.post(V + "/media/import", files={"file": ("ひみつの歌.wav", wav(tone(440, 1)))})); p = ok(a.post(V + "/projects", json={"name": "Aの曲"})); pid = p["id"]
    r = ok(a.post(f"{V}/projects/{pid}/commands", json={"commands": [
        {"type": "create_track", "parameters": {"type": "audio", "name": "t"}}, {"type": "create_audio_clip", "parameters": {"track_id": "$0.track_id", "media_id": m["id"], "start": 0}},
        {"type": "create_track", "parameters": {"type": "instrument", "name": "i"}}, {"type": "create_midi_clip", "parameters": {"track_id": "$2.track_id", "start": 0, "length": 3840, "notes": [{"pitch": 60, "start": 0, "duration": 960, "velocity": 100}]}},
        {"type": "create_sampler", "parameters": {"name": "s", "zones": [{"media_id": m["id"], "root_note": 60}]}}, {"type": "add_effect", "parameters": {"track_id": "$0.track_id", "type": "reverb"}}]}))
    d = ok(a.get(f"{V}/projects/{pid}"))["document"]; t, mc = r["results"][0]["track_id"], r["results"][3]["clip_id"]
    j = ok(a.post(f"{V}/projects/{pid}/render-preview", json={"wait": True})); assert j["status"] == "done", j
    s = ok(a.post(f"{V}/media/{m['id']}/auto-slice", json={}))
    return {"pid": pid, "mid": m["id"], "tid": t, "cid": mc, "nid": next(iter(d["clips"][mc]["notes"])), "eid": next(iter(d["tracks"][t]["effects"])), "sid": r["results"][4]["sampler_id"], "zid": next(iter(d["samplers"][r["results"][4]["sampler_id"]]["zones"])),
            "jid": j["id"], "xid": j["result"]["export_id"], "session": s["id"], "slice_id": s["slices"][0]["id"], "snap": ok(a.post(f"{V}/projects/{pid}/snapshots", json={"name": "x"}))["id"], "txn": r["transaction_id"],
            "rec": ok(a.post(V + "/recordings", json={"name": "録音"}))["id"], "preset": ok(a.post(V + "/presets", json={"kind": "slicer", "name": "Aの設定", "data": {}}))["id"]}


# ---- ログイン ----
def test_needs_login():
    c = browser(); s = ok(c.get(V + "/session")); assert s["mode"] == "public" and s["user"] is None
    assert not c.cookies
    for h in ({}, {"Authorization": "Bearer test-token"}):   # ローカル用のトークンは、公開モードでは使えない
        assert c.get(V + "/projects", headers=h).status_code == 401
    n = [c.request(m, re.sub(r"\{.*?\}", "x", p)).status_code for m, p in routes() if not p.startswith((V + "/auth/", V + "/session"))]; assert len(n) > 130 and set(n) == {401}


def test_login_rejects():
    for over in ({"aud": "other"}, {"iss": "https://evil.example"}, {"exp": time.time() - 3600}, {"nonce": "x"}, {"email_verified": False}, {"sub": ""}):
        c = browser(); assert login(c, **{"sub": "s-x", "email": "x@example.com"} | {k: v for k, v in over.items() if k == "sub"}, **{k: v for k, v in over.items() if k not in ("sub", "nonce")}).headers["location"] == "/?auth=failed" if "nonce" not in over else True
        assert ok(c.get(V + "/session"))["signup"] is None
    c = browser(); assert login(c, "s-x", "x@example.com", state="forged").headers["location"] == "/?auth=failed"
    c = browser(); r = c.get(V + "/auth/login"); A.transport = google("s-x", "x@example.com", "別のnonce"); q = parse_qs(urlsplit(r.headers["location"]).query)
    assert q["code_challenge_method"] == ["S256"] and q["scope"] == ["openid email profile"]
    assert c.get(V + "/auth/callback", params={"code": "x", "state": q["state"][0]}).headers["location"] == "/?auth=failed"


def test_signup_password():
    c = browser(); assert c.post(V + "/auth/signup", json={"password": PW, "agree": True}).status_code == 401   # Googleログインが先
    login(c, "s-guess", "guess@example.com"); assert ok(c.get(V + "/session"))["signup"]["email"] == "guess@example.com"
    assert c.get(V + "/projects").status_code == 401
    assert c.post(V + "/auth/signup", json={"password": PW, "agree": False}).status_code == 422
    assert c.post(V + "/auth/signup", json={"password": PW, "agree": True}, headers={"Origin": "https://evil.example"}).status_code == 403
    for _ in range(5): assert c.post(V + "/auth/signup", json={"password": "ちがう", "agree": True}).status_code == 403
    assert c.post(V + "/auth/signup", json={"password": PW, "agree": True}).status_code == 429   # 総当たりの後は、正しくても待たせる
    assert A.by_sub("s-guess") is None; A._tries.clear()


def test_session_cookie(a):
    c = browser(); login(c, "s-a", "changed@example.com")   # メールアドレスが変わっても、同じ人としてログインできる
    assert ok(c.get(V + "/session"))["user"]["email"] == "a@example.com"
    r = browser(); x = login(r, "s-a", "a@example.com").headers["set-cookie"]; sc = next(p for p in re.split(r", (?=__Host)", x) if "djtk_session=" in p and "Max-Age=0" not in p)
    assert sc.startswith("__Host-") and "HttpOnly" in sc and "Secure" in sc and "SameSite=lax" in sc
    assert c.get(V + "/projects", headers={"Origin": "https://evil.example"}).status_code == 401
    assert c.get(V + "/projects", headers={"Host": "evil.example"}).status_code == 401
    old = dict(c.cookies); ok(c.post(V + "/auth/logout")); assert c.get(V + "/projects").status_code == 401
    d = browser(); [d.cookies.set(k, v) for k, v in old.items()]; assert d.get(V + "/projects").status_code == 401   # 控えておいたCookieでも戻れない


# ---- 認可 ----
def fill(path, own):
    ids = {**own, "i": own["rec"] if "/recordings" in path else own["preset"], "sid": own["session"] if "slice-sessions" in path else own["snap"] if "snapshots" in path else own["sid"], "n": "0", "mid": own["mid"]}
    if "/history/" in path: ids["tid"] = own["txn"]
    return re.sub(r"\{(\w+)\}", lambda m: str(ids.get(m[1], "x")), path)


def test_every_route_is_guarded(a, b, boss, own):
    """URLにIDがある全APIを、別の利用者と管理者で呼ぶ。新しいAPIを足した時も、ここで確認される。"""
    n = 0
    for m, p in routes():
        if "{" not in p or p.split("/")[3] in ("instruments", "vocal", "me", "admin"): continue
        for c in (b, boss):
            x = c.request(m, fill(p, own), **({} if m == "GET" else {"json": {}})); assert x.status_code == 404, (m, p, x.status_code, x.text[:200]); assert "ひみつ" not in x.text and "Aの" not in x.text
            n += 1
    assert n > 150
    assert len({p for _, p in routes() if "{" in p}) > 75
    for path in ("/projects/{pid}", "/media/{mid}", "/media/{mid}/audio", "/jobs/{jid}", "/exports/{xid}", "/tracks/{tid}", "/clips/{cid}", "/slice-sessions/{sid}", "/slices/{slice_id}"): assert a.get(fill(V + path, own)).status_code == 200, path   # 本人には使える


def test_lists_are_private(b, boss, own):
    for c in (b, boss):
        for u in ("/projects", "/media?practice=true", "/exports", f"/exports?project_id={own['pid']}", "/recordings", "/presets", "/tutorial/projects"): t = c.get(V + u).text; assert not any(v in t for v in own.values()) and "Aの" not in t and "ひみつ" not in t, u


def test_ids_in_body(b, own):
    """本文に他人のIDを書いても読めない。"""
    pid = ok(b.post(V + "/projects", json={"name": "Bの曲"}))["id"]; cmd = lambda t, **p: b.post(f"{V}/projects/{pid}/commands", json={"commands": [{"type": t, "parameters": p}]})
    t = ok(cmd("create_track", type="audio", name="t"))["results"][0]["track_id"]
    assert cmd("create_audio_clip", track_id=t, media_id=own["mid"], start=0).status_code == 404
    assert cmd("create_sampler", name="s", zones=[{"media_id": own["mid"], "root_note": 60}]).status_code == 404
    for body in ({"media_id": own["mid"]}, {"clip_id": own["cid"]}, {"export_id": own["xid"]}):
        for u in ("pitch", "spectrum", "loudness", "peaks", "onsets", "bpm", "silence", "spectrogram"): assert (x := b.post(f"{V}/analysis/{u}", json=body)).status_code == 404 and "not_found" in x.text and "見つかりません" in x.text, u
    assert b.post(V + "/media/import", json={"path": "x.wav"}).status_code == 403        # サーバーのフォルダは管理者だけ
    assert b.post(V + "/instruments/piano.upright_kw/install", json={}).status_code == 403
    assert b.post(V + "/tutorial/course", json={"lesson": "03", "carry": {"02": own["pid"]}}).status_code in (201, 422)


def test_upload_id_is_private(a, b):
    u = ok(a.post(V + "/media/probe", files={"file": ("p.wav", wav(tone(300, .2)))}))["upload_id"]
    assert b.post(V + "/media/import", files={"upload_id": (None, u)}).status_code == 404
    assert ok(a.post(V + "/media/import", files={"upload_id": (None, u)}))["id"]


def test_zip_cannot_borrow_media(a, b, own):
    """他人の素材IDを書いたZIPを読み込んでも、その素材にはつながらない。中身があれば自分の素材になる。"""
    z = a.get(f"{V}/projects/{own['pid']}/export-zip").content; pid = ok(b.post(V + "/projects/import-zip", files={"file": ("x.zip", z)}))["id"]
    s = b.get(f"{V}/projects/{pid}").text; assert own["mid"] not in s; new = re.search(r"med_[0-9a-f]{12}", s)[0]; assert b.get(f"{V}/media/{new}/audio").status_code == 200
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(z)) as i, zipfile.ZipFile(out, "w") as o: o.writestr("project.json", i.read("project.json"))   # 音声を抜いたZIP
    pid = ok(b.post(V + "/projects/import-zip", files={"file": ("x.zip", out.getvalue())}))["id"]
    j = ok(b.post(f"{V}/projects/{pid}/render", json={"format": "wav24", "wait": True})); assert j["status"] == "done" and own["mid"] in str(j["result"]["missing_assets"])   # 音は鳴らず、欠けた素材として扱う
    t = b.get(j["result"]["copyrights"]["url"]).text; assert "ひみつ" not in t
    assert "© " in t and "名前 s-b" in t                                                  # 著作権者の初期値は本人の名前


def test_shared_practice_media(a, b, boss):
    m = ok(b.get(V + "/tutorial/materials"))["materials"]["five"]["media_id"]; assert a.get(f"{V}/media/{m}/audio").status_code == 200
    assert b.delete(f"{V}/media/{m}").status_code == 403
    x, y = (ok(c.post(V + "/tutorial/projects", json={"lesson": "04", "version": 1})) for c in (a, b)); assert a.get(f"{V}/slice-sessions/{y['refs']['session']}").status_code == 404
    assert [p["id"] for p in ok(a.get(V + "/tutorial/projects"))["projects"]] == [x["id"]]
    s = [ok(c.post(f"{V}/slices/{ok(c.get(V + '/slice-sessions/' + z['refs']['session']))['slices'][0]['id']}/preview"))["url"] for c, z in ((a, x), (b, y))]; assert s[0] != s[1] and a.get(s[1]).status_code == 404
    p = [ok(c.post(V + "/instruments/chip.pico/preview", json={}))["url"] for c in (a, b)]; assert p[0] != p[1] and b.get(p[1]).status_code == 200


def test_favorites_are_private(a, b):
    ok(a.put(V + "/instruments/chip.pico/favorite")); f = lambda c: next(i for i in ok(c.get(V + "/instruments"))["instruments"] if i["id"] == "chip.pico")["favorite"]; assert f(a) and not f(b)
    ok(b.delete(V + "/instruments/chip.pico/favorite")); assert f(a)


def test_websocket(a, b, own):
    for h in ({"Origin": SITE}, {"Origin": "https://evil.example", "cookie": "; ".join(f"{k}={v}" for k, v in a.cookies.items())}):
        with pytest.raises(WebSocketDisconnect) as e, browser().websocket_connect(f"wss://dtm.example.com/ws/projects/{own['pid']}", headers=h): pass
        assert e.value.code == 4401
    with pytest.raises(WebSocketDisconnect) as e, b.websocket_connect(f"wss://dtm.example.com/ws/projects/{own['pid']}"): pass
    assert e.value.code == 4404
    with a.websocket_connect(f"wss://dtm.example.com/ws/projects/{own['pid']}") as w:
        assert w.receive_json()["type"] == "hello"
        ok(b.post(V + "/media/import", files={"file": ("Bの音.wav", wav(tone(200, .2)))})); m = ok(a.post(V + "/media/import", files={"file": ("Aの音.wav", wav(tone(200, .2)))}))
        x = w.receive_json(); assert x["type"] == "media" and x["media"]["id"] == m["id"]   # Bの取り込みは届かない


# ---- トークン ----
def test_tokens(a, b, own):
    t = ok(a.post(V + "/me/tokens", json={"name": "Claude"})); assert t["token"].startswith("djtk_"); me = a.get(V + "/me").text; assert t["id"] in me and t["token"] not in me
    c = TestClient(app, base_url="http://backend:8000"); c.headers["Authorization"] = "Bearer " + t["token"]
    assert [p["id"] for p in ok(c.get(V + "/projects"))["projects"] if p["id"] == own["pid"]]
    for m, u, j in (("POST", "/me/tokens", {}), ("PUT", "/me/ai-key", {"key": "x"}), ("DELETE", "/me", {"email": "a@example.com"}), ("GET", "/admin/users", None)): assert c.request(m, V + u, json=j).status_code == 403, u   # トークンでは管理できない
    assert b.delete(f"{V}/me/tokens/{t['id']}").status_code == 404
    ok(a.delete(f"{V}/me/tokens/{t['id']}")); assert c.get(V + "/projects").status_code == 401


# ---- APIキー ----
def test_ai_key(a, b, own, monkeypatch):
    import anthropic
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-server"); monkeypatch.setenv("AI_PROVIDER", "anthropic")
    seen = []
    class Fake:
        def __init__(self, api_key=None, **_): seen.append(api_key); self.models = self
        def list(self, **_): return []
    monkeypatch.setattr(anthropic, "Anthropic", Fake)
    assert not ok(b.get(V + "/ai/config"))["configured"]                                   # サーバーのキーは使わせない
    assert b.post(V + "/me/ai-key", json={}).status_code == 405 and b.put(V + "/me/ai-key", json={"key": "abc"}).status_code == 422
    assert ok(a.put(V + "/me/ai-key", json={"key": " sk-ant-secret-WXYZ "})) == {"ai_key": "WXYZ"} and seen == ["sk-ant-secret-WXYZ"]
    assert ok(a.get(V + "/ai/config"))["configured"] and not ok(b.get(V + "/ai/config"))["configured"]
    assert "sk-ant-secret" not in a.get(V + "/me").text and b"sk-ant-secret" not in (config.DATA / "waveforge.db").read_bytes() + (config.DATA / "waveforge.db-wal").read_bytes()
    used = []
    monkeypatch.setattr(llm.Anthropic, "run", lambda self, s, h, t, call: (used.append(self.key), call("get_project_summary", {})[1])[1])
    r = ok(a.post(f"{V}/projects/{own['pid']}/chat", json={"text": "やあ"})); assert used == ["sk-ant-secret-WXYZ"] and "Aの曲" in r["messages"][1]["text"]   # 裏のスレッドでも本人として動く
    ok(a.delete(V + "/me/ai-key")); assert a.post(f"{V}/projects/{own['pid']}/chat", json={"text": "やあ"}).status_code == 503


# ---- 制限 ----
def test_quota_and_jobs(b, boss, monkeypatch):
    f = lambda c: c.post(V + "/media/import", files={"file": ("q.wav", wav(tone(100, 1)))}).status_code; quota._seen.clear()
    monkeypatch.setattr(config, "USER_STORAGE", 1000); assert f(b) == 413 and f(boss) == 201; monkeypatch.undo(); quota._seen.clear(); assert f(b) == 201
    monkeypatch.setattr(config, "USER_JOBS", 0); p = ok(b.get(V + "/projects"))["projects"][0]["id"]; assert b.post(f"{V}/projects/{p}/render", json={"range": "loop"}).status_code == 429
    monkeypatch.setattr(config, "MAX_BODY", 1000); assert b.post(V + "/media/probe", files={"file": ("q.wav", wav(tone(100, 1)))}).status_code == 413


def test_vocal_is_admin_only(b, boss):
    assert not ok(b.get(V + "/vocal"))["available"] and "公開していません" in ok(b.get(V + "/vocal"))["reason"]; assert b.get(V + "/vocal/samples/3002/long").status_code == 403
    assert "公開していません" not in (ok(boss.get(V + "/vocal"))["reason"] or "")


# ---- 管理・退会 ----
def test_admin(a, b, boss, own):
    assert b.get(V + "/admin/users").status_code == 403; us = ok(boss.get(V + "/admin/users"))["users"]; me = next(u for u in us if u["email"] == "boss@example.com"); assert me["id"] == who.LOCAL and me["admin"]
    i = next(u["id"] for u in us if u["email"] == "a@example.com"); t = ok(a.post(V + "/me/tokens", json={}))["token"]
    ok(boss.patch(f"{V}/admin/users/{i}", json={"disabled": True})); assert a.get(V + "/projects").status_code == 401
    assert TestClient(app).get(V + "/projects", headers={"Authorization": "Bearer " + t}).status_code == 401 and login(browser(), "s-a", "a@example.com").headers["location"] == "/?auth=disabled"
    assert boss.patch(f"{V}/admin/users/{who.LOCAL}", json={"disabled": True}).status_code == 403
    ok(boss.patch(f"{V}/admin/users/{i}", json={"disabled": False})); login(a, "s-a", "a@example.com"); assert a.get(f"{V}/projects/{own['pid']}").status_code == 200


def test_leave(boss, b):
    c = join("s-c", "c@example.com"); m = ok(c.post(V + "/media/import", files={"file": ("c.wav", wav(tone(100, .2)))})); pid = ok(c.post(V + "/projects", json={"name": "C"}))["id"]; ok(c.post(f"{V}/projects/{pid}/render-preview", json={"wait": True, "range": "loop"}))
    keep = len(ok(b.get(V + "/projects"))["projects"])
    assert c.request("DELETE", V + "/me", json={"email": "b@example.com"}).status_code == 422; ok(c.request("DELETE", V + "/me", json={"email": "C@example.com"}))
    assert c.get(V + "/projects").status_code == 401 and A.by_sub("s-c") is None and not list(config.DATA.glob(f"*/{m['id']}*")) and len(ok(b.get(V + "/projects"))["projects"]) == keep
    assert boss.request("DELETE", V + "/me", json={"email": "boss@example.com"}).status_code == 403
    with pytest.raises(Exception): A.purge_data(who.LOCAL)


def test_sweep_removes_orphans_only(a, own):
    from app.models import PresetRow, Session
    with Session() as s: s.add(PresetRow(id="pre_lost", owner="usr_gone", kind="slicer", name="x", data={})); s.commit()
    A.sweep()
    with Session() as s: assert s.get(PresetRow, "pre_lost") is None and s.get(PresetRow, own["preset"])


def test_pages_and_config(monkeypatch):
    c = browser()
    for u in ("/terms", "/privacy"): t = c.get(u); assert t.status_code == 200 and "&lt;運営&gt;" in t.text and "help@example.com" in t.text and "{{" not in t.text
    assert config.public_errors() == []
    for k, v in (("SITE_URL", "http://dtm.example.com"), ("SITE_URL", "https://x.com/sub"), ("GOOGLE_ID", ""), ("SIGNUP_PASSWORD", "short"), ("CONTACT", "")):
        with monkeypatch.context() as m: m.setattr(config, k, v); assert config.public_errors(), k


def test_old_data_belongs_to_admin(boss, monkeypatch):
    """ローカルで作った曲は、管理者がログインするとそのまま見える。"""
    monkeypatch.setattr(config, "PUBLIC", False); l = TestClient(app, base_url="http://localhost"); l.headers["Authorization"] = "Bearer test-token"; i = ok(l.post(V + "/projects", json={"name": "ローカルの曲"}))["id"]
    monkeypatch.setattr(config, "PUBLIC", True); assert boss.get(f"{V}/projects/{i}").status_code == 200
