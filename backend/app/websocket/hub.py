"""プロジェクトごとのWebSocket接続。同期スレッドからも安全に送れる。"""
import asyncio

import orjson
from fastapi import WebSocket


class Hub:
    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self.clients: dict[WebSocket, dict] = {}

    async def join(self, ws: WebSocket, project_id: str, user: str):
        self.loop = asyncio.get_running_loop()
        self.clients[ws] = {"project": project_id, "user": user, "audio": False, "transport": None}

    def leave(self, ws: WebSocket):
        self.clients.pop(ws, None)

    def of(self, project_id: str) -> list[dict]:
        return [c for c in list(self.clients.values()) if c["project"] == project_id]

    async def _send(self, targets, text):
        for ws in targets:
            try:
                await asyncio.wait_for(ws.send_text(text), 5)
            except Exception:
                self.leave(ws)

    def _post(self, targets, msg):
        if self.loop and targets:
            text = orjson.dumps(msg, option=orjson.OPT_SERIALIZE_NUMPY).decode()
            self.loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self._send(targets, text)))

    def broadcast(self, project_id: str, msg: dict):
        self._post([w for w, c in list(self.clients.items()) if c["project"] == project_id], msg)

    def broadcast_user(self, user: str, msg: dict):
        """1人の利用者が開いている全ての画面へ。素材や処理の状態を、他の利用者に流さない。"""
        self._post([w for w, c in list(self.clients.items()) if c["user"] == user], msg)

    def broadcast_all(self, msg: dict):
        """全員へ。利用者の情報を含まない知らせ(音源の導入など)だけに使う。"""
        self._post(list(self.clients), msg)

    def kick(self, user: str):
        """ログアウト・停止・退会の時に、開いたままの接続を切る。続ける権利がある画面は自動でつなぎ直す。"""
        for ws in [w for w, c in list(self.clients.items()) if c["user"] == user]:
            self.leave(ws)
            if self.loop: self.loop.call_soon_threadsafe(lambda w=ws: asyncio.ensure_future(self._close(w)))

    async def _close(self, ws):
        try: await ws.close(4401)
        except Exception: pass


hub = Hub()
