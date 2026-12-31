"""ログイン・登録・アカウント・管理と、規約のページ。"""
import html
from pathlib import Path

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from .. import config, who
from ..errors import AppError, bad, not_found
from ..security import browser_only, cookie_name, host_ok, principal, same_origin, secure
from ..services import accounts as A
from ..services import ai_models, llm, quota

open_ = APIRouter(tags=["account"])                                        # ログイン前に使う
router = APIRouter(tags=["account"])                                       # ログイン後に使う
pages = APIRouter(include_in_schema=False)
mine = [Depends(browser_only)]


def view(u: who.User) -> dict: return {"id": u.id, "name": u.name, "email": u.email, "admin": u.admin}


def put(res, kind: str, value: str, age: int):
    # Laxなのは、Googleから戻ってきた時の画面移動でも届く必要があるため。書き換えのAPIは、別にOriginを確かめている
    res.set_cookie(cookie_name(kind), value, max_age=age, httponly=True, secure=secure(), samesite="lax", path="/")


def drop(res, *kinds: str):
    for k in kinds: res.delete_cookie(cookie_name(k), path="/", secure=secure(), httponly=True, samesite="lax")


def session_info(r: Request) -> dict:
    u = principal(r); g = None if u else A.unseal("signup", r.cookies.get(cookie_name("signup")), A.SIGNUP_SEC)
    return {"ok": True, "mode": "public", "user": view(u) if u else None, "signup": {"email": g["email"], "name": g["name"]} if g else None, "max_upload_mb": config.MAX_UPLOAD >> 20, "vocal": config.VOCAL_FOR}


def public_only(r: Request):
    if not config.PUBLIC: raise not_found("機能", "ログイン")
    if not host_ok(r): raise AppError(403, "forbidden_origin", "このアドレスからは利用できません")


def from_page(r: Request):
    if not same_origin(r): raise AppError(403, "forbidden_origin", "このオリジンからは利用できません")


@open_.get("/auth/login", dependencies=[Depends(public_only)])
def login():
    url, box = A.login_url(); res = RedirectResponse(url, 303); put(res, "oauth", box, A.STATE_SEC); return res


@open_.get("/auth/callback", dependencies=[Depends(public_only)])
def callback(r: Request, code: str = "", state: str = "", error: str = ""):
    def go(why=""): res = RedirectResponse("/" + (f"?auth={why}" if why else ""), 303); drop(res, "oauth"); return res
    if error or not code: return go("cancelled")
    try: g = A.google_user(code, state, r.cookies.get(cookie_name("oauth")))
    except AppError: return go("failed")
    u = A.by_sub(g["sub"])
    if not u: res = go(); put(res, "signup", A.seal("signup", g), A.SIGNUP_SEC); return res
    if u.disabled: return go("disabled")
    res = go(); put(res, "session", A.issue(u.id, "session", ttl=A.SESSION_SEC)[1], A.SESSION_SEC); return res


class SignupIn(BaseModel):
    password: str = Field(max_length=200)
    name: str = Field("", max_length=80)
    agree: bool


@open_.post("/auth/signup", dependencies=[Depends(public_only), Depends(from_page)], status_code=201)
def signup(r: Request, b: SignupIn):
    g = A.unseal("signup", r.cookies.get(cookie_name("signup")), A.SIGNUP_SEC)
    if not g: raise AppError(401, "login_first", "時間が切れました。もう一度Googleでログインしてください")
    if not b.agree: raise bad("利用規約とプライバシーポリシーへの同意が必要です")
    u = A.signup(g, b.password, b.name)
    if u.disabled: raise AppError(403, "disabled", "このアカウントは停止されています")
    res = JSONResponse({"ok": True}, 201); drop(res, "signup"); put(res, "session", A.issue(u.id, "session", ttl=A.SESSION_SEC)[1], A.SESSION_SEC); return res


class WaitIn(BaseModel):
    email: str = Field(max_length=254)
    website: str = Field("", max_length=200, description="人には見えない欄。書かれていたら自動送信とみなして捨てる")


@open_.post("/auth/waitlist", dependencies=[Depends(public_only), Depends(from_page)], status_code=202)
def wait(b: WaitIn):
    """招待を待つ人のメールアドレスを預かる。"""
    if not b.website: A.join_waitlist(b.email)
    return {"ok": True}


@open_.post("/auth/logout", dependencies=[Depends(public_only), Depends(from_page)])
def logout(r: Request):
    v = r.cookies.get(cookie_name("session"), ""); u = A.lookup("session", v); A.revoke("session", v)
    if u: A.hub.kick(u.id)
    res = JSONResponse({"ok": True}, headers={"Clear-Site-Data": '"cache"'}); drop(res, "session", "signup", "oauth"); return res   # 共用のPCに、聴いた素材を残さない


# ---- 自分のアカウント ----
@router.get("/me")
def me():
    u = who.current(); return {**view(u), "mode": "public" if config.PUBLIC else "local", "storage": {"used": quota.used(fresh=True), "limit": quota.limit()}, "ai_key": A.key_hint(), "ai_shared": {"used": ai_models.shared_used(), "limit": config.AI_SHARED_USER_USD} if getattr(llm.current(), "shared", False) else None, "tokens": A.tokens() if config.PUBLIC else []}


@router.get("/me/id")
def me_id():
    """トークンが生きているかの確認用。MCPサーバーが毎回呼ぶので、軽くしておく。"""
    return {"id": who.uid()}


class KeyIn(BaseModel): key: str = Field(min_length=1, max_length=300)
class ModelIn(BaseModel): model: str = Field(min_length=1, max_length=100)
class TokenIn(BaseModel): name: str = Field("", max_length=80)
class LeaveIn(BaseModel): email: str = Field(max_length=320)
class DisableIn(BaseModel): disabled: bool


@router.put("/me/ai-key", dependencies=mine)
def put_key(b: KeyIn): A.set_key(b.key); return {"ai_key": A.key_hint()}
@router.delete("/me/ai-key", dependencies=mine, status_code=204)
def del_key(): A.drop_key()
@router.put("/me/ai-model", dependencies=mine)
def put_model(b: ModelIn):
    """AIチャットで使うモデルを選ぶ。次の依頼から変わる。"""
    if getattr(llm.current(), "shared", False) and b.model != ai_models.SHARED: raise AppError(403, "ai_own_key", "このモデルを使うには、自分のAPIキーの登録が必要です")
    ai_models.choose(b.model); return {"model": b.model}
@router.get("/me/ai-usage")
def ai_usage():
    """AIチャットで使ったトークン数と、料金の目安。モデルごと、今月と累計。"""
    return ai_models.usage()
@router.post("/me/tokens", dependencies=[Depends(public_only), *mine], status_code=201)
def add_token(b: TokenIn):
    """MCP・REST用のトークンを作る。値を返すのはこの1回だけ。"""
    return A.new_token(b.name)
@router.delete("/me/tokens/{i}", dependencies=mine, status_code=204)
def del_token(i: str): A.drop_token(i)
@router.post("/me/logout-all", dependencies=[Depends(public_only), *mine])
def logout_all(): A.revoke_all(who.uid(), "session"); return {"ok": True}
@router.delete("/me", dependencies=[Depends(public_only), *mine], status_code=204)
def leave(b: LeaveIn):
    """退会。曲・素材・会話・トークン・APIキーをすべて消す。元に戻せない。"""
    if b.email.strip().lower() != who.current().email: raise bad("メールアドレスが一致しません")
    A.delete_account(who.uid())


# ---- 管理者 ----
def admin(): browser_only(); who.need_admin("利用者の管理")


@router.get("/admin/users", dependencies=[Depends(admin)])
def users(): return {"users": A.users()}
@router.patch("/admin/users/{i}", dependencies=[Depends(admin)])
def disable(i: str, b: DisableIn): A.set_disabled(i, b.disabled); return {"ok": True}

@router.get("/admin/waitlist", dependencies=[Depends(admin)])
def waiting(): return {"waitlist": A.waitlist()}
@router.delete("/admin/waitlist/{i}", dependencies=[Depends(admin)], status_code=204)
def drop_waiting(i: str): A.drop_waiting(i)


# ---- 規約 ----
LEGAL = Path(__file__).parent.parent / "legal"


def page(name: str) -> HTMLResponse:
    x = {"OPERATOR": config.OPERATOR or "(運営者名は未設定)", "CONTACT": config.CONTACT or "(連絡先は未設定)", "SITE": config.SITE_URL or "(公開URLは未設定)", "DATE": "{}年{}月{}日".format(*map(int, A.TERMS_VERSION.split("-"))), "STORAGE": f"{config.USER_STORAGE >> 20:,} MB"}
    t = (LEGAL / "layout.html").read_text(encoding="utf-8").replace("{{BODY}}", (LEGAL / f"{name}.html").read_text(encoding="utf-8"))
    for k, v in x.items(): t = t.replace("{{" + k + "}}", html.escape(v))
    return HTMLResponse(t)


@pages.get("/terms")
def terms(): return page("terms")
@pages.get("/privacy")
def privacy(): return page("privacy")
