"""環境変数と固定パス。"""
import base64
import hashlib
import json
import os
import secrets
from pathlib import Path
from urllib.parse import urlsplit

DATA = Path(os.environ.get("WAVEFORGE_DATA", "/data"))
IMPORT_DIR = Path(os.environ.get("WAVEFORGE_IMPORT_DIR", "/import"))
SPEC_PATH = Path(os.environ.get("WAVEFORGE_SPEC", Path(__file__).parent.parent / "spec.json"))
RENDER_JS = os.environ.get("WAVEFORGE_RENDER_JS", str(Path(__file__).parent.parent / "render.cjs"))
MAX_UPLOAD = int(os.environ.get("WAVEFORGE_MAX_UPLOAD_MB", "2048")) * 1024 * 1024
MAX_BODY = MAX_UPLOAD + (1 << 20)  # 送られてくる本文の上限。フォームの区切りの分だけ余裕を持たせる
LONG_SEC, ANALYZE_SEC = 1800, 600   # 公開モードで、一度にメモリへ読む音の長さと、1回に解析する長さ
RENDER_SEC = 900                    # 公開モードの書き出しの長さ
MAX_DURATION = float(os.environ.get("WAVEFORGE_MAX_MEDIA_SEC", "7200"))
FFMPEG_TIMEOUT = int(os.environ.get("WAVEFORGE_FFMPEG_TIMEOUT", "900"))
ALLOWED_HOSTS = set(os.environ.get("WAVEFORGE_ALLOWED_HOSTS", "localhost,127.0.0.1").split(","))
SR = 48000
PPQ = 960
HOLDER = "DJTAKE17"

# 公開モード。SITE_URL("https://…")を設定した時だけ、Googleログインと利用者ごとの認可が有効になる。空ならローカル専用
SITE_URL = os.environ.get("WAVEFORGE_SITE_URL", "").strip().rstrip("/")
PUBLIC = bool(SITE_URL)
GOOGLE_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
SIGNUP_PASSWORD = os.environ.get("WAVEFORGE_SIGNUP_PASSWORD", "")
ADMIN_EMAIL = os.environ.get("WAVEFORGE_ADMIN_EMAIL", "").strip().lower()
OPERATOR = os.environ.get("WAVEFORGE_OPERATOR", "").strip()
CONTACT = os.environ.get("WAVEFORGE_CONTACT", "").strip()
USER_STORAGE = int(os.environ.get("WAVEFORGE_USER_STORAGE_MB") or 5120) * 1024 * 1024
USER_JOBS = int(os.environ.get("WAVEFORGE_USER_JOBS") or 3)
AI_SHARED_USER_USD = float(os.environ.get("WAVEFORGE_AI_SHARED_USER_USD") or 50)    # 公開モードで、サーバーのキー(ANTHROPIC_API_KEY)を1人が1か月に使える額の目安
AI_SHARED_USD = float(os.environ.get("WAVEFORGE_AI_SHARED_USD") or 500)             # 同じく、全員の合計
VOCAL_FOR = os.environ.get("WAVEFORGE_VOCAL_FOR", "").strip() or "admin"   # admin / all / off (公開モードだけ)

for d in ("media", "originals", "cache", "exports", "recordings", "tmp", "derived"):
    (DATA / d).mkdir(parents=True, exist_ok=True)

SPEC = json.loads(SPEC_PATH.read_text(encoding="utf-8"))


def _token() -> str:
    """環境変数が優先。無ければ初回起動時に生成し、データボリュームに保存する。"""
    if t := os.environ.get("WAVEFORGE_API_TOKEN", "").strip():
        return t
    p = DATA / "api_token"
    if not p.exists():
        p.write_text(secrets.token_urlsafe(32))
        p.chmod(0o600)
    return p.read_text().strip()


def public_errors() -> list[str]:
    """公開モードに足りない設定。1つでもあれば起動しない(認証が抜けたまま公開しないため)。"""
    if not PUBLIC: return []
    u = urlsplit(SITE_URL); local = u.hostname in ("localhost", "127.0.0.1"); out = []
    if not (u.scheme == "https" or (u.scheme == "http" and local)) or not u.hostname or u.path or u.query: out.append("WAVEFORGE_SITE_URL は https://example.com の形で書いてください(末尾にパスは付けません)")
    for k, v in {"GOOGLE_CLIENT_ID": GOOGLE_ID, "GOOGLE_CLIENT_SECRET": GOOGLE_SECRET, "WAVEFORGE_ADMIN_EMAIL": ADMIN_EMAIL, "WAVEFORGE_OPERATOR": OPERATOR, "WAVEFORGE_CONTACT": CONTACT}.items():
        if not v: out.append(f"{k} がありません")
    if len(SIGNUP_PASSWORD) < 12: out.append("WAVEFORGE_SIGNUP_PASSWORD は12文字以上にしてください")
    if VOCAL_FOR not in ("admin", "all", "off"): out.append("WAVEFORGE_VOCAL_FOR は admin / all / off のどれかです")
    return out


def _secret() -> bytes:
    """AnthropicのAPIキーとログイン途中の情報を暗号化する鍵。変えると、保存済みのAPIキーは読めなくなる。"""
    if t := os.environ.get("WAVEFORGE_SECRET_KEY", "").strip(): return base64.urlsafe_b64encode(hashlib.sha256(t.encode()).digest())
    p = DATA / "secret_key"
    if not p.exists():
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f: f.write(base64.urlsafe_b64encode(secrets.token_bytes(32)))
    return p.read_bytes().strip()


API_TOKEN = _token()
# ブラウザ用Cookieの値。APIトークンそのものはブラウザに渡さない。
SESSION = secrets.token_urlsafe(32)
