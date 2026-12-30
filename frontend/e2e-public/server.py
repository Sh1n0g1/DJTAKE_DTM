"""E2E用: Googleの代わりに、認可コードに書かれた人をそのまま返す。本番のイメージには入らない (./e2e-public.sh だけが使う)。"""
import base64
import json
import time

import httpx
import uvicorn

from app.main import app
from app.services import accounts


def google(req):
    code = httpx.QueryParams(req.content.decode())["code"]; who = json.loads(base64.urlsafe_b64decode(code + "=" * (-len(code) % 4)))
    b = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
    return httpx.Response(200, json={"id_token": f"{b({})}.{b({'iss': 'https://accounts.google.com', 'aud': 'gid', 'exp': time.time() + 600, 'email_verified': True, **who})}.x"})


accounts.transport = httpx.MockTransport(google)
uvicorn.run(app, host="0.0.0.0", port=8000)
