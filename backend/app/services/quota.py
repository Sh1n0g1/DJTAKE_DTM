"""利用者ごとの容量。公開モードの、管理者以外にだけ上限がある。"""
import threading
import time

from sqlalchemy import func, select

from .. import config, who
from ..config import DATA
from ..errors import AppError
from ..models import ChatRow, ExportRow, JobRow, MediaRow, PresetRow, ProjectRow, RecordingRow, Session, SliceSessionRow, SnapshotRow, TransactionRow

_seen: dict[str, tuple[float, int]] = {}
_lock = threading.Lock()


def _size(p) -> int:
    try: return p.stat().st_size
    except OSError: return 0


def measure(user_id: str) -> int:
    with Session() as s:
        n = 0
        for i, o in s.execute(select(MediaRow.id, MediaRow.original).where(MediaRow.owner == user_id)): n += _size(DATA / "media" / f"{i}.wav") + _size(DATA / "media" / f"{i}.pk") + _size(DATA / "derived" / f"{i}.voice.json") + (_size(DATA / "originals" / o) if o else 0)
        n += sum(_size(DATA / "exports" / p) for p in s.scalars(select(ExportRow.path).where(ExportRow.owner == user_id)))
        for r in s.scalars(select(RecordingRow.id).where(RecordingRow.owner == user_id, RecordingRow.media_id.is_(None))): n += sum(map(_size, (DATA / "recordings" / r).glob("*")))
        n += s.scalar(select(func.coalesce(func.sum(func.length(ProjectRow.doc)), 0)).where(ProjectRow.owner == user_id))
        for c in (SliceSessionRow.state, SliceSessionRow.undo, SliceSessionRow.redo, PresetRow.data, JobRow.params, JobRow.result): n += s.scalar(select(func.coalesce(func.sum(func.length(c)), 0)).where(c.class_.owner == user_id))
        for m, c in ((SnapshotRow, SnapshotRow.doc), (TransactionRow, TransactionRow.patch), (TransactionRow, TransactionRow.commands), (TransactionRow, TransactionRow.results), (ChatRow, ChatRow.text), (ChatRow, ChatRow.data)): n += s.scalar(select(func.coalesce(func.sum(func.length(c)), 0)).join(ProjectRow, ProjectRow.id == m.project_id).where(ProjectRow.owner == user_id))
    for p in (DATA / "tmp").glob("upl_*.owner"):   # 確かめただけで、まだ取り込んでいないファイル
        try: n += _size(p.with_suffix("")) if p.read_text() == user_id else 0
        except OSError: pass
    return n


def used(user_id: str | None = None, fresh=False) -> int:
    u = user_id or who.uid(); t, n = _seen.get(u, (0, 0))
    if fresh or time.time() - t > 60: n = measure(u); _seen[u] = (time.time(), n)
    return n


def limit() -> int | None: return config.USER_STORAGE if config.PUBLIC and not who.current().admin else None


def capped() -> bool:
    """公開モードの、管理者以外か。1回の処理の長さや大きさも、この人たちにだけ上限をかける。"""
    return limit() is not None


def short(frames: float, sec: int, what: str):
    """1回の処理で扱う音の長さを抑える。"""
    if frames > sec * config.SR and capped(): raise AppError(422, "too_long", f"{what}は、1回に{sec // 60}分までです。範囲を短くしてください")


def room() -> int | None: return None if (m := limit()) is None else max(0, m - used())


def spend(n: int, keep=True, slack=0):
    """これからnバイト書く。上限を超えるなら断る。keep=False なら、入るかどうかを見るだけ。slack は、減らす編集のために余分に許す量。"""
    if (m := limit()) is None: return
    u = who.uid()
    with _lock:
        now = used(u)
        if now + n > m + slack: raise AppError(413, "quota", f"保存できる容量(1人 {m >> 20} MB)を超えます。使っていない素材・書き出し・プロジェクトを消してください", {"used": now, "limit": m})
        if keep: _seen[u] = (_seen[u][0], now + n)


def forget(user_id: str | None = None): _seen.pop(user_id or who.uid(), None)
