"""公開モードの入口の守り。本文を読む前に本人を確かめ、1人が同時に使える量を絞る。

FastAPIは、認証の依存関係より先に本文を読んで解析する。ここで先に断らないと、ログインしていない人でもメモリとディスクを使わせられる。
順番待ちはasyncioで行い、作業用のスレッドを塞がない。ローカルモードでは何も絞らない。
"""
import asyncio
import contextlib
import re
import weakref

from starlette.concurrency import run_in_threadpool
from starlette.requests import HTTPConnection

from . import config, security, who
from .errors import AppError

V1 = "/api/v1"
MB = 1 << 20
BODY_SEC = 60                            # 小さな本文を、わざとゆっくり送って枠を塞ぐのを防ぐ
EACH, HEAVY_EACH, HEAVY_ALL = 12, 2, 4   # 1人の同時の要求 / そのうち重いもの / 全員の重いもの
UPLOAD = re.compile(r"/(media/(probe|import)|projects/import-zip)$")
OTHER = ((re.compile(r"/recordings/[^/]+/chunks/[^/]+$"), 17 * MB), (re.compile(r"/import-midi$"), 21 * MB), (re.compile(r"/auth/"), 64 << 10))
HEAVY = re.compile(r"/(analysis/\w+|import-midi|instruments/[^/]+/preview|slices/[^/]+/(preview|analyze)|media/[^/]+/(auto-slice|detect-\w+|slice|extract-audio)|slice-sessions/[^/]+/(reanalyze|auto-map|apply|export)|clips/[^/]+/normalize|auto-tune|video-still|vocal/samples/[^/]+/[^/]+)$")
_slots: "weakref.WeakKeyDictionary" = weakref.WeakKeyDictionary()   # イベントループ → 枠


def slow_ok(path: str) -> bool: return not config.PUBLIC or bool(UPLOAD.search(path)) or any(r.search(path) for r, n in OTHER if n > MB)


def slot(key, n) -> asyncio.Semaphore: return _slots.setdefault(asyncio.get_running_loop(), {}).setdefault(key, asyncio.Semaphore(n))


def body_limit(path: str) -> int:
    if not config.PUBLIC or UPLOAD.search(path): return config.MAX_BODY
    return next((n for r, n in OTHER if r.search(path)), 8 * MB)


def is_big(scope, path: str, length: int | None) -> bool:
    """返事や本文が大きいもの。相手の回線しだいで長くかかるので、全員の枠は使わせず、その人の枠だけを使う。"""
    if path.endswith("/export-zip") or (path.endswith("/audio") and scope.get("query_string")): return True   # ZIP、伸縮・音程の変換
    return scope["method"] in ("POST", "PUT", "PATCH") and "/chunks/" not in path and (length is None or length > MB) and not UPLOAD.search(path)


async def admit(scope) -> tuple[int, list]:
    """この要求で受け取る本文の上限と、待つべき枠を返す。通せないなら AppError。"""
    path = scope["path"]; limit = body_limit(path)
    if not path.startswith(V1 + "/") or path.startswith(V1 + "/auth/") or path == V1 + "/session": return limit, []
    c = HTTPConnection(scope); u = await run_in_threadpool(security.principal, c)
    if not u: raise security.denied()
    scope["djtk.user"] = u; who.var.set(u)
    if not config.PUBLIC: return limit, []
    n = c.headers.get("content-length", ""); n = int(n) if n.isdigit() else 0 if scope["method"] in ("GET", "HEAD", "DELETE") else None
    if UPLOAD.search(path):
        from .services import quota
        if (room := await run_in_threadpool(quota.room)) is not None:
            if (n or 0) > room: await run_in_threadpool(quota.spend, n, False)
            limit = min(limit, room + MB)
        return limit, [slot(("any", u.id), EACH), slot(("up", u.id), 2)]
    s = [slot(("any", u.id), EACH)]
    # 全員の枠は最後に取る。自分の枠を待っている間に、他の人の分を塞がないため
    if HEAVY.search(path): s += [slot(("heavy", u.id), HEAVY_EACH), slot("heavy", HEAVY_ALL)]
    elif is_big(scope, path, n): s.append(slot(("heavy", u.id), HEAVY_EACH))
    return limit, s


@contextlib.asynccontextmanager
async def hold(slots):
    async with contextlib.AsyncExitStack() as st:
        for s in slots: await st.enter_async_context(s)
        yield
