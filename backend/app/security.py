"""認証と認可の入口。全APIがここを通る。

ローカルモード: 外部クライアントはBearerトークン1本、ブラウザUIは同一オリジン限定のHttpOnly Cookie。利用者は1人。
公開モード: Googleログイン後のCookieか、利用者ごとのトークン。ローカル用のトークンは使えない。
認可は二重にする。(1) URLにあるIDは guard がまとめて確認する。(2) 本文で渡されるIDは、各サービスの読み出し口(projects.load, media.get など)が確認する。
他人のものは「存在しない」と同じ404にする。
"""
import hmac
from urllib.parse import urlsplit

from fastapi import Depends, Request
from starlette.concurrency import run_in_threadpool
from starlette.requests import HTTPConnection

from . import config, who
from .errors import AppError

LOCAL_COOKIE = "wf_session"
eq = lambda a, b: hmac.compare_digest(a.encode(), b.encode())
secure = lambda: config.SITE_URL.startswith("https://")
def cookie_name(kind: str) -> str: return f"{'__Host-' if secure() else ''}djtk_{kind}"   # __Host- は、HTTPSの同じホストが置いたCookieだけを受け付ける印


def host_ok(c: HTTPConnection) -> bool:
    """DNSリバインディング対策。"""
    h = urlsplit("//" + c.headers.get("host", ""))
    return h.netloc == urlsplit(config.SITE_URL).netloc if config.PUBLIC else (h.hostname or "") in config.ALLOWED_HOSTS


def same_origin(c: HTTPConnection) -> bool:
    o = c.headers.get("origin")
    if o: return o == config.SITE_URL if config.PUBLIC else urlsplit(o).netloc == c.headers.get("host")
    return c.headers.get("sec-fetch-site", "same-origin") in ("same-origin", "none")


def principal(c: HTTPConnection) -> who.User | None:
    a = c.headers.get("authorization", ""); bearer = a[7:] if a.startswith("Bearer ") else ""
    if not config.PUBLIC:
        ok = (bearer and eq(bearer, config.API_TOKEN)) or (eq(c.cookies.get(LOCAL_COOKIE, ""), config.SESSION) and host_ok(c) and same_origin(c))
        return who.OWNER if ok else None
    from .services import accounts
    if bearer: return accounts.lookup("token", bearer)
    return accounts.lookup("session", c.cookies.get(cookie_name("session"), "")) if host_ok(c) and same_origin(c) else None


def denied() -> AppError: return AppError(401, "unauthorized", "ログインが必要です" if config.PUBLIC else "認証が必要です。Authorization: Bearer <token> を付けてください")


async def require(request: Request):
    # asyncのまま動かす。同期の依存関係で設定したContextVarは、処理本体に届かない
    u = request.scope.get("djtk.user") or await run_in_threadpool(principal, request)   # 本文を読む前に limits.admit が確かめている
    if not u: raise denied()
    who.var.set(u)


def _checks() -> dict:
    from .api import media as media_api
    from .api import render as render_api
    from .services import jobs, media, slices
    from .services import projects as P
    own = lambda kind: lambda i: P.find_owner(kind, i)
    return {("projects", "pid"): P.load, ("media", "mid"): media.get, ("recordings", "i"): media_api.rec, ("jobs", "jid"): jobs.get, ("exports", "xid"): render_api.find_export, ("presets", "i"): render_api.find_preset,
            ("slice-sessions", "sid"): slices.load, ("slices", "slice_id"): slices.get_slice, ("tracks", "tid"): own("tracks"), ("clips", "cid"): own("clips"), ("notes", "nid"): own("notes"), ("effects", "eid"): own("effects"), ("samplers", "sid"): own("samplers")}


OPEN = {"instruments", "vocal", "me", "admin"}   # 利用者の持ち物ではない(音源、声)か、処理の中で確かめるもの


def guard(request: Request, _=Depends(require)):
    """URLの先頭のIDが、いまの利用者のものかを確かめる。表に無い種類は通さない(新しいAPIでの書き忘れを防ぐ)。"""
    p = request.scope["route"].path.removeprefix("/api/v1").strip("/").split("/")
    at = next((k for k, x in enumerate(p) if x.startswith("{")), None)
    if at is None or p[0] in OPEN: return
    f = _checks().get((p[0], p[1].strip("{}"))) if at == 1 else None
    if not f: raise AppError(500, "unguarded", "認可の確認が未登録のAPIです")
    f(request.path_params[p[1].strip("{}")])


def browser_only():
    """APIキーやトークンの管理は、ログインした画面からだけ。漏れたトークンで新しいトークンを作らせない。"""
    if not who.current().browser: raise AppError(403, "browser_only", "この操作は、ログインした画面からだけできます")
