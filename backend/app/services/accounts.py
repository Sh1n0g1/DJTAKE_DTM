"""公開モードの利用者。Googleログイン、登録、ログイン状態、トークン、APIキー、退会。"""
import base64
import hashlib
import hmac
import json
import re
import secrets
import shutil
import threading
import time
from urllib.parse import urlencode

import httpx
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from .. import config, who
from ..config import DATA
from ..errors import AppError, bad, not_found
from ..models import AiChoiceRow, AiSharedRow, AiUsageRow, AuthRow, ChatRow, ExportRow, JobRow, KeyRow, MediaRow, PresetRow, ProjectRow, RecordingRow, Session, SliceSessionRow, SnapshotRow, TransactionRow, TutorialRow, UserRow, WaitRow, new_id
from ..websocket.hub import hub

TERMS_VERSION = "2026-12-30"          # legal/ の本文を変えたら、この日付も変える
AUTH_URL, TOKEN_URL = "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token"
SESSION_SEC, STATE_SEC, SIGNUP_SEC = 30 * 86400, 600, 900
MAX_TOKENS = 10
transport: httpx.BaseTransport | None = None   # テストで差し替える
sha = lambda v: hashlib.sha256(v.encode()).hexdigest()
_box = Fernet(config._secret())
_lock = threading.Lock()


# ---- ブラウザに預ける途中の情報(暗号化。中身は読めず、書き換えられない) ----
def seal(kind: str, d: dict) -> str: return _box.encrypt(json.dumps({**d, "_k": kind}).encode()).decode()


def unseal(kind: str, v: str | None, ttl: int) -> dict | None:
    try: d = json.loads(_box.decrypt((v or "").encode(), ttl=ttl))
    except (InvalidToken, ValueError): return None
    return d if d.pop("_k", None) == kind else None


# ---- Google ----
redirect_uri = lambda: config.SITE_URL + "/api/v1/auth/callback"


def login_url() -> tuple[str, str]:
    """(Googleへの行き先, ブラウザに置く値)"""
    state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3)); ch = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    q = {"client_id": config.GOOGLE_ID, "redirect_uri": redirect_uri(), "response_type": "code", "scope": "openid email profile", "state": state, "nonce": nonce, "code_challenge": ch, "code_challenge_method": "S256", "prompt": "select_account"}
    return f"{AUTH_URL}?{urlencode(q)}", seal("oauth", {"state": state, "nonce": nonce, "verifier": verifier})


def google_user(code: str, state: str, cookie: str | None) -> dict:
    """認可コードを本人の情報に替える。IDトークンはGoogleからHTTPSで直接受け取るので、中身だけを検査する。"""
    refuse = lambda why: AppError(403, "login_failed", f"ログインを確認できませんでした({why})")
    c = unseal("oauth", cookie, STATE_SEC)
    if not c or not hmac.compare_digest(c["state"].encode(), state.encode()): raise refuse("時間切れか、別の画面で始めたログインです")
    try:
        with httpx.Client(timeout=15, transport=transport, trust_env=False) as h:
            r = h.post(TOKEN_URL, data={"code": code, "client_id": config.GOOGLE_ID, "client_secret": config.GOOGLE_SECRET, "redirect_uri": redirect_uri(), "grant_type": "authorization_code", "code_verifier": c["verifier"]})
        r.raise_for_status(); b = r.json()["id_token"].split(".")[1]; t = json.loads(base64.urlsafe_b64decode(b + "=" * (-len(b) % 4)))
    except (httpx.HTTPError, KeyError, IndexError, ValueError): raise refuse("Googleの応答が不正です")
    if t.get("iss") not in ("https://accounts.google.com", "accounts.google.com") or t.get("aud") != config.GOOGLE_ID or not isinstance(t.get("exp"), (int, float)) or t["exp"] < time.time() - 60: raise refuse("トークンの宛先か期限が違います")
    if not hmac.compare_digest(str(t.get("nonce", "")).encode(), c["nonce"].encode()): raise refuse("nonceが違います")
    if not t.get("sub") or not t.get("email") or t.get("email_verified") is not True: raise refuse("確認済みのメールアドレスがありません")
    return {"sub": str(t["sub"]), "email": str(t["email"]).lower(), "name": clean(t.get("name")) or "名前未設定"}


def clean(v) -> str: return " ".join("".join(c if c.isprintable() else " " for c in str(v or "")).split())[:80]


# ---- 登録 ----
_tries: dict[str, list[float]] = {}


def _limited(key: str, n: int, sec: int) -> bool:
    now = time.time(); q = _tries[key] = [t for t in _tries.get(key, []) if now - t < sec]
    return len(q) >= n


def check_password(sub: str, given: str):
    """秘密の登録パスワード。総当たりを防ぐため、1つのGoogleアカウントで15分に5回、全体で1時間に50回まで。"""
    with _lock:
        if _limited(sub, 5, 900) or _limited("*", 50, 3600): raise AppError(429, "too_many", "間違いが続いたため、しばらく登録できません。15分ほど待ってください")
        if config.SIGNUP_PASSWORD and hmac.compare_digest(sha(given), sha(config.SIGNUP_PASSWORD)): _tries.pop(sub, None); return
        for k in (sub, "*"): _tries.setdefault(k, []).append(time.time())
    raise AppError(403, "wrong_password", "登録パスワードが違います")


def by_sub(sub: str) -> UserRow | None:
    with Session() as s: return s.scalars(select(UserRow).where(UserRow.google_sub == sub)).first()


def signup(g: dict, password: str, name: str) -> UserRow:
    check_password(g["sub"], password)
    with _lock, Session() as s:
        if u := s.scalars(select(UserRow).where(UserRow.google_sub == g["sub"])).first(): return u
        # 管理者は、ローカルで使っていた頃のデータをそのまま引き継ぐ
        admin = bool(config.ADMIN_EMAIL) and g["email"] == config.ADMIN_EMAIL and not s.get(UserRow, who.LOCAL)
        u = UserRow(id=who.LOCAL if admin else new_id("usr"), google_sub=g["sub"], email=g["email"], name=clean(name) or g["name"], admin=admin, terms_version=TERMS_VERSION)
        s.query(WaitRow).filter(WaitRow.email == g["email"]).delete(); s.add(u); s.commit(); return u


# ---- 待機リスト ----
WAIT_MAX, WAIT_HOUR, WAIT_SEC = 5000, 300, 365 * 86400   # 全体の件数、全員で1時間に受け付ける数、残しておく期間。1人あたりの回数は、送信元が分かる手前のnginxで絞る
EMAIL = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}")


def join_waitlist(email: str):
    """登録済みでも同じ返事をする(そのアドレスが載っているかを、他人に教えない)。確認のメールは送らない。"""
    email = email.strip().lower()
    if len(email) > 254 or not EMAIL.fullmatch(email): raise bad("メールアドレスの形を確認してください")
    with _lock, Session() as s:
        if _limited("wait", WAIT_HOUR, 3600) or s.scalar(select(func.count()).select_from(WaitRow)) >= WAIT_MAX: raise AppError(429, "too_many", "いまは受け付けできません。時間をおいてお試しください")
        _tries.setdefault("wait", []).append(time.time())
        if s.scalars(select(WaitRow.id).where(WaitRow.email == email)).first() or s.scalars(select(UserRow.id).where(UserRow.email == email)).first(): return
        s.add(WaitRow(id=new_id("wai"), email=email))
        try: s.commit()
        except IntegrityError: s.rollback()


def waitlist() -> list[dict]:
    with Session() as s: return [{"id": r.id, "email": r.email, "created_at": r.created_at} for r in s.scalars(select(WaitRow).order_by(WaitRow.created_at))]


def drop_waiting(i: str):
    with Session() as s:
        if not s.query(WaitRow).filter(WaitRow.id == i).delete(): raise not_found("待機リスト", i)
        s.commit()


# ---- ログイン状態とトークン ----
def issue(user_id: str, kind: str, name="", ttl: float | None = None) -> tuple[AuthRow, str]:
    v = ("djtk_" if kind == "token" else "") + secrets.token_urlsafe(32)
    r = AuthRow(id=new_id("tok" if kind == "token" else "ses"), user_id=user_id, kind=kind, hash=sha(v), name=name, expires_at=time.time() + ttl if ttl else None)
    with Session() as s: s.add(r); s.commit()
    return r, v


def lookup(kind: str, value: str) -> who.User | None:
    if not value or len(value) > 200: return None
    now = time.time()
    with Session() as s:
        r = s.scalars(select(AuthRow).where(AuthRow.hash == sha(value), AuthRow.kind == kind)).first()
        if not r or (r.expires_at and r.expires_at < now): return None
        u = s.get(UserRow, r.user_id)
        if not u or u.disabled: return None
        if now - (r.used_at or 0) > 300: r.used_at = now; s.commit()
        return who.User(u.id, u.name, u.email, u.admin, kind == "session")


def revoke(kind: str, value: str):
    with Session() as s: s.query(AuthRow).filter(AuthRow.kind == kind, AuthRow.hash == sha(value or "")).delete(); s.commit()


def revoke_all(user_id: str, *kinds: str):
    with Session() as s: s.query(AuthRow).filter(AuthRow.user_id == user_id, AuthRow.kind.in_(kinds)).delete(); s.commit()
    hub.kick(user_id)


def tokens() -> list[dict]:
    with Session() as s: return [{"id": r.id, "name": r.name, "created_at": r.created_at, "used_at": r.used_at} for r in s.scalars(select(AuthRow).where(AuthRow.user_id == who.uid(), AuthRow.kind == "token", AuthRow.expires_at.is_(None)).order_by(AuthRow.created_at))]


def new_token(name: str) -> dict:
    if len(tokens()) >= MAX_TOKENS: raise bad(f"トークンは{MAX_TOKENS}個までです。使っていないものを取り消してください")
    r, v = issue(who.uid(), "token", clean(name) or "MCP"); return {"id": r.id, "name": r.name, "token": v}


def drop_token(i: str):
    with Session() as s:
        r = s.get(AuthRow, i)
        if not r or r.user_id != who.uid() or r.kind != "token": raise not_found("トークン", i)
        s.delete(r); s.commit()
    hub.kick(who.uid())   # このトークンでつながったままの接続も切る。画面は自動でつなぎ直す


# ---- AnthropicのAPIキー ----
def set_key(v: str):
    v = v.strip()
    if not v.startswith("sk-ant-") or len(v) > 300 or not v.isascii() or not v.isprintable(): raise bad("Anthropicのキーは sk-ant- で始まります")
    import anthropic
    try: anthropic.Anthropic(api_key=v, max_retries=1, timeout=15).models.list(limit=1)   # 一覧の取得だけなので料金はかからない
    except anthropic.APIConnectionError: raise AppError(502, "ai_connection", "Anthropicに接続できず、キーを確認できませんでした。もう一度お試しください")
    except anthropic.AuthenticationError: raise bad("このキーは使えません。コピーし忘れや、無効にしたキーでないかを確認してください")
    except anthropic.APIStatusError as e: raise AppError(502, "ai_error", f"キーを確認できませんでした({e.status_code})")
    with Session() as s: s.merge(KeyRow(user_id=who.uid(), secret=_box.encrypt(v.encode()), hint=v[-4:])); s.commit()


def drop_key():
    with Session() as s: s.query(KeyRow).filter(KeyRow.user_id == who.uid()).delete(); s.commit()


def key_hint() -> str | None:
    with Session() as s: r = s.get(KeyRow, who.uid()); return r.hint if r else None


def get_key() -> str:
    with Session() as s: r = s.get(KeyRow, who.uid())
    if not r: return ""
    try: return _box.decrypt(r.secret).decode()
    except InvalidToken: return ""   # サーバーの鍵が変わった


# ---- 削除 ----
def purge_data(user_id: str):
    """利用者の全データを消す。管理者(=ローカル時代のデータ)と共有の教材は消さない。"""
    if user_id in (who.LOCAL, who.SHARED): raise AppError(403, "protected", "このデータは消せません")
    from . import jobs, media, projects, quota
    jobs.cancel_all(user_id); own = lambda c: c.owner == user_id
    with Session() as s:
        pids = s.scalars(select(ProjectRow.id).where(own(ProjectRow))).all(); meds = s.scalars(select(MediaRow).where(own(MediaRow))).all()
        exps = s.scalars(select(ExportRow.path).where(own(ExportRow))).all(); recs = s.scalars(select(RecordingRow.id).where(own(RecordingRow))).all()
        for m in (TransactionRow, SnapshotRow, TutorialRow, ChatRow):
            for i in range(0, len(pids), 500): s.query(m).filter(m.project_id.in_(pids[i:i + 500])).delete()
        for m in (ProjectRow, MediaRow, ExportRow, RecordingRow, JobRow, PresetRow, SliceSessionRow, AiUsageRow, AiSharedRow): s.query(m).filter(own(m)).delete()
        s.commit()
    projects.forget(pids)
    for m in meds: media.remove_files(m)
    for p in exps: (DATA / "exports" / p).unlink(missing_ok=True)
    for r in recs: shutil.rmtree(DATA / "recordings" / r, ignore_errors=True)
    quota.forget(user_id)


def delete_account(user_id: str):
    with Session() as s:
        u = s.get(UserRow, user_id)
        if not u: raise not_found("利用者", user_id)
        if u.admin or u.id == who.LOCAL: raise AppError(403, "protected", "管理者のアカウントは画面から消せません")
        u.disabled = True; s.commit()   # 先に止めて、消している間の書き込みを防ぐ
    revoke_all(user_id, "session", "token"); purge_data(user_id)
    with Session() as s: s.query(KeyRow).filter(KeyRow.user_id == user_id).delete(); s.query(AiChoiceRow).filter(AiChoiceRow.user_id == user_id).delete(); s.query(UserRow).filter(UserRow.id == user_id).delete(); s.commit()


def users() -> list[dict]:
    from . import quota
    with Session() as s: rows = s.scalars(select(UserRow).order_by(UserRow.created_at)).all(); n = dict(s.execute(select(ProjectRow.owner, func.count()).group_by(ProjectRow.owner)).all())
    return [{"id": u.id, "name": u.name, "email": u.email, "admin": u.admin, "disabled": u.disabled, "created_at": u.created_at, "projects": n.get(u.id, 0), "storage": quota.used(u.id)} for u in rows]


def set_disabled(user_id: str, on: bool):
    with Session() as s:
        u = s.get(UserRow, user_id)
        if not u: raise not_found("利用者", user_id)
        if u.admin: raise AppError(403, "protected", "管理者は停止できません")
        u.disabled = on; s.commit()
    if on:
        from . import jobs
        revoke_all(user_id, "session", "token"); jobs.cancel_all(user_id)


# ---- 定期的な片付け(公開モードだけ) ----
def sweep():
    now = time.time()
    with Session() as s:
        s.query(AuthRow).filter(AuthRow.expires_at < now).delete(); s.query(WaitRow).filter(WaitRow.created_at < now - WAIT_SEC).delete()
        old = [e for e in s.scalars(select(ExportRow).where(ExportRow.created_at < now - 3 * 86400)) if (e.info or {}).get("preview") or (e.info or {}).get("kind") == "slice_preview" or (e.info or {}).get("kind") == "listen" and e.created_at < now - 30 * 86400]
        for e in old: s.delete(e)
        s.commit(); alive = set(s.scalars(select(UserRow.id))) | {who.LOCAL, who.SHARED}
        lost = {o for m in (ProjectRow, MediaRow, ExportRow, RecordingRow, JobRow, PresetRow, SliceSessionRow, AiUsageRow, AiSharedRow) for o in s.scalars(select(m.owner).distinct())} - alive
    for e in old: (DATA / "exports" / e.path).unlink(missing_ok=True)
    for u in lost: purge_data(u)   # 退会の瞬間に動いていた処理が、後から書いた分
