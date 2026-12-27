"""いま操作している利用者。リクエストごとに security.require が決め、裏の処理(ジョブ)にも引き継ぐ。

ローカルモード(WAVEFORGE_SITE_URL なし)では、いつも LOCAL の1人。公開モードで利用者が決まっていない時は、必ず失敗させる。
"""
from contextvars import ContextVar
from dataclasses import dataclass

from . import config
from .errors import AppError

LOCAL, SHARED = "usr_local", ""   # 持ち主の無かった頃のデータは LOCAL、全員が読める教材は SHARED


@dataclass(frozen=True)
class User:
    id: str
    name: str = ""
    email: str = ""
    admin: bool = False
    browser: bool = True          # Cookieでログインした画面か(トークンではないか)


OWNER = User(LOCAL, config.HOLDER, "", True)
var: ContextVar[User | None] = ContextVar("user", default=None)


def current() -> User:
    if u := var.get(): return u
    if not config.PUBLIC: return OWNER
    raise AppError(401, "unauthorized", "ログインが必要です")


def uid() -> str: return current().id


def can_read(owner: str) -> bool: return owner in (uid(), SHARED)


def need_admin(what="この操作"):
    if not current().admin: raise AppError(403, "admin_only", f"{what}は管理者だけができます")


def holder() -> str:
    """書き出しの著作権者の初期値。"""
    u = current(); return config.HOLDER if u.id == LOCAL else u.name
