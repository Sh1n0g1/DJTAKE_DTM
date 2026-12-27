"""利用者ごとの容量。公開モードの、管理者以外にだけ上限がある。"""
import threading
import time

from sqlalchemy import func, select

from .. import config, who
from ..config import DATA
from ..errors import AppError
from ..models import ExportRow, MediaRow, ProjectRow, RecordingRow, Session, SnapshotRow, TransactionRow

_seen: dict[str, tuple[float, int]] = {}
_lock = threading.Lock()


def _size(p) -> int:
    try: return p.stat().st_size
    except OSError: return 0


def measure(user_id: str) -> int:
    with Session() as s:
        n = 0
        for i, o in s.execute(select(MediaRow.id, MediaRow.original).where(MediaRow.owner == user_id)): n += _size(DATA / "media" / f"{i}.wav") + _size(DATA / "media" / f"{i}.pk") + (_size(DATA / "originals" / o) if o else 0)
        n += sum(_size(DATA / "exports" / p) for p in s.scalars(select(ExportRow.path).where(ExportRow.owner == user_id)))
        for r in s.scalars(select(RecordingRow.id).where(RecordingRow.owner == user_id, RecordingRow.media_id.is_(None))): n += sum(map(_size, (DATA / "recordings" / r).glob("*")))
        n += s.scalar(select(func.coalesce(func.sum(func.length(ProjectRow.doc)), 0)).where(ProjectRow.owner == user_id))
        for m, c in ((SnapshotRow, SnapshotRow.doc), (TransactionRow, TransactionRow.patch)): n += s.scalar(select(func.coalesce(func.sum(func.length(c)), 0)).join(ProjectRow, ProjectRow.id == m.project_id).where(ProjectRow.owner == user_id))
    return n


def used(user_id: str | None = None, fresh=False) -> int:
    u = user_id or who.uid(); t, n = _seen.get(u, (0, 0))
    if fresh or time.time() - t > 60: n = measure(u); _seen[u] = (time.time(), n)
    return n


def limit() -> int | None: return config.USER_STORAGE if config.PUBLIC and not who.current().admin else None


def spend(n: int, keep=True):
    """これからnバイト書く。上限を超えるなら断る。keep=False なら、入るかどうかを見るだけ。"""
    if (m := limit()) is None: return
    u = who.uid()
    with _lock:
        now = used(u)
        if now + n > m: raise AppError(413, "quota", f"保存できる容量(1人 {m >> 20} MB)を超えます。使っていない素材・書き出し・プロジェクトを消してください", {"used": now, "limit": m})
        if keep: _seen[u] = (_seen[u][0], now + n)


def forget(user_id: str | None = None): _seen.pop(user_id or who.uid(), None)
