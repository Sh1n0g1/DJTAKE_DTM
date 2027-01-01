import asyncio
import contextlib
import importlib
import importlib.util
import logging
import shutil
import time

import orjson
from fastapi import Depends, FastAPI, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from . import config, limits, security, who
from .api import accounts, analysis, chat, entities, media, projects, render
from .config import DATA, SESSION
from .errors import AppError
from .services import jobs
from .services.projects import load
from .websocket.hub import hub

if _bad := config.public_errors(): raise SystemExit("公開モードの設定が足りないため、起動しません:\n- " + "\n- ".join(_bad))


def tidy():
    """前回の作業ファイル(1日以上前)と、公開モードの期限切れのデータを片付ける。"""
    for p in (DATA / "tmp").iterdir():
        with contextlib.suppress(OSError):
            if time.time() - p.stat().st_mtime > 86400: shutil.rmtree(p, True) if p.is_dir() else p.unlink(missing_ok=True)
    if config.PUBLIC:
        from .services import accounts as A
        try: A.sweep()
        except Exception as e: logging.exception(e)


@contextlib.asynccontextmanager
async def lifespan(_):
    async def loop():
        while True: await asyncio.to_thread(tidy); await asyncio.sleep(6 * 3600)
    t = asyncio.create_task(loop()) if config.PUBLIC else None
    yield
    if t: t.cancel()


class Edge:
    """全ての要求にかける守り。本人の確認と本文の大きさは、本文を読む前と途中に見る。返事は途中の中継に残させない。"""
    def __init__(self, app): self.app = app
    async def __call__(self, scope, receive, send):
        if scope["type"] != "http": return await self.app(scope, receive, send)
        try: limit, slots = await limits.admit(scope)
        except AppError as e: return await err(e.status, e.code, e.message, e.details)(scope, receive, send)
        n, end = 0, None if limits.slow_ok(scope["path"]) else time.monotonic() + limits.BODY_SEC
        stop: AppError | None = None; started = False
        def halt(e: AppError):
            nonlocal stop
            stop = e; return e
        async def rx():
            nonlocal n, end
            if stop: raise stop
            try: m = await (receive() if end is None else asyncio.wait_for(receive(), max(.01, end - time.monotonic())))
            except TimeoutError: raise halt(AppError(408, "timeout", "データの受け取りに時間がかかりすぎました"))
            if not m.get("more_body"): end = None   # 以降の receive は切断を待つだけなので、時間を切らない
            n += len(m.get("body", b""))
            if n > limit: raise halt(AppError(413, "too_large", f"送られたデータが大きすぎます(上限 {max(1, limit >> 20)} MB)"))
            return m
        async def tx(m):
            nonlocal started
            if stop and not started: return   # FastAPIが400に書き換えた返事は捨て、下で本当の理由を返す
            started = True
            if m["type"] == "http.response.start" and not any(k.lower() == b"cache-control" for k, _ in m["headers"]): m["headers"] = [*m["headers"], (b"cache-control", b"private, no-cache")]
            await send(m)
        async with limits.hold(slots):
            try: await self.app(scope, rx, tx)
            except AppError:
                if not stop: raise
            if stop and not started: await err(stop.status, stop.code, stop.message)(scope, receive, send)


# 公開モードでは、CDNのスクリプトを読むAPIドキュメントを出さない
app = FastAPI(title="DJTK17-DTM API", version="1.0.0", lifespan=lifespan, openapi_url=None if config.PUBLIC else "/api/openapi.json", docs_url=None if config.PUBLIC else "/api/docs", redoc_url=None, description="DAWの全編集をCommandとして実行するAPI。docs/API.md を参照。")
app.add_middleware(Edge)
V1, auth = "/api/v1", [Depends(security.require), Depends(security.guard)]
app.include_router(accounts.open_, prefix=V1); app.include_router(accounts.pages)
for m in (accounts, projects, entities, media, analysis, render, chat): app.include_router(m.router, prefix=V1, dependencies=auth)
for name in ("slices", "instruments", "tutorial", "vocal", "vocal_mode"):
    if importlib.util.find_spec(f"app.api.{name}"): app.include_router(importlib.import_module(f"app.api.{name}").router, prefix=V1, dependencies=auth)
jobs.recover()
tidy()


def err(status, code, message, details=None): return JSONResponse({"error": {"code": code, "message": message, "details": details}}, status)
@app.exception_handler(AppError)
def app_error(_, e: AppError): return err(e.status, e.code, e.message, e.details)
@app.exception_handler(HTTPException)
def http_error(_, e: HTTPException): return err(e.status_code, "http", str(e.detail))
@app.exception_handler(RequestValidationError)
def val_error(_, e: RequestValidationError): return err(422, "invalid", "リクエストの形式が不正です", [{"field": ".".join(map(str, x["loc"][1:])), "message": x["msg"]} for x in e.errors()])
@app.exception_handler(Exception)
def crash(_, e: Exception): logging.exception(e); return err(500, "internal", f"内部エラー: {type(e).__name__}")


@app.get("/healthz")
def health(): return {"ok": True}


@app.get(V1 + "/session", tags=["session"])
def session(r: Request, res: Response):
    """ブラウザUI用。同一オリジンからの要求にだけCookieを発行する。"""
    if not security.host_ok(r) or not security.same_origin(r): raise AppError(403, "forbidden_origin", "このオリジンからは利用できません")
    if config.PUBLIC: return accounts.session_info(r)
    res.set_cookie(security.LOCAL_COOKIE, SESSION, httponly=True, samesite="strict", path="/"); return {"ok": True, "mode": "local", "user": accounts.view(who.OWNER), "max_upload_mb": config.MAX_UPLOAD >> 20}


@app.websocket("/ws/projects/{pid}")
async def ws(sock: WebSocket, pid: str):
    u = await asyncio.to_thread(security.principal, sock)
    if not u: return await sock.close(4401)
    who.var.set(u)
    try: rev, _ = await asyncio.to_thread(load, pid)
    except AppError: return await sock.close(4404)
    await sock.accept(); await hub.join(sock, pid, u.id); await sock.send_text(orjson.dumps({"type": "hello", "revision": rev}).decode())
    try:
        while True:
            m = orjson.loads(await sock.receive_text())
            if isinstance(m, dict) and m.get("type") == "state" and sock in hub.clients: hub.clients[sock].update(audio=bool(m.get("audio_enabled")), transport={"playing": bool(m.get("playing")), "position_ticks": m.get("position_ticks")})
    except (WebSocketDisconnect, orjson.JSONDecodeError, RuntimeError): pass
    finally: hub.leave(sock)
