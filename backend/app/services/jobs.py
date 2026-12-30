"""時間のかかる処理のキュー。状態はDBに残り、進捗はWebSocketで流れる。"""
import asyncio
import collections
import contextvars
import logging
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from .. import config, who
from ..errors import AppError, not_found
from ..models import JobRow, Session, new_id
from ..websocket.hub import hub

pool = ThreadPoolExecutor(2, thread_name_prefix="job")
_cancel: dict[str, threading.Event] = {}
_gate = threading.Lock()                          # 数えてから登録するまでを1つにまとめる
_busy: set[str] = set()                           # 公開モードで、処理が動いている利用者
_line: dict[str, collections.deque] = {}          # その人の順番待ち


def to_dict(j: JobRow): return {k: getattr(j, k) for k in ("id", "project_id", "kind", "status", "progress", "result", "error", "created_at")}


def update(jid, **kw):
    with Session() as s:
        j = s.get(JobRow, jid)
        for k, v in kw.items(): setattr(j, k, v)
        s.commit(); d = to_dict(j); owner = j.owner
    hub.broadcast(d["project_id"], {"type": "job", "job": d}) if d["project_id"] else hub.broadcast_user(owner, {"type": "job", "job": d})
    return d


def submit(kind: str, fn, project_id="", params=None) -> dict:
    """fn(progress, cancelled) を裏で実行する。progress(0〜1)で進捗を報告。"""
    from . import quota
    me = who.uid(); jid = new_id("job"); quota.spend(0)
    with _gate, Session() as s:
        if quota.capped() and s.query(JobRow).filter(JobRow.owner == me, JobRow.status.in_(["queued", "running"])).count() >= config.USER_JOBS:
            raise AppError(429, "too_many_jobs", f"同時に頼める処理は{config.USER_JOBS}件までです。終わってからもう一度お試しください")
        s.add(JobRow(id=jid, project_id=project_id, kind=kind, params=params or {})); s.commit(); ev = _cancel[jid] = threading.Event()

    def work():
        try:
            if ev.is_set(): return update(jid, status="cancelled")
            update(jid, status="running"); last = [0.0]
            def progress(p):
                if time.time() - last[0] > 0.3: last[0] = time.time(); update(jid, progress=round(min(1, p), 3))
            r = fn(progress, ev); update(jid, status="done", progress=1.0, result=r)
        except AppError as e: update(jid, status="cancelled" if ev.is_set() else "error", error=e.message + (f": {e.details}" if e.details else ""))
        except Exception as e: logging.error(traceback.format_exc()); update(jid, status="error", error=f"内部エラー: {type(e).__name__}")
        finally: _cancel.pop(jid, None); _next(me)
    _start(me, contextvars.copy_context().run, work); return get(jid)


def _start(me, *call):
    """公開モードでは、1人が同時に動かせるのは1件。残りは順番を待ち、他の人の分の枠を空けておく。"""
    with _gate:
        if config.PUBLIC and me in _busy: _line.setdefault(me, collections.deque()).append(call); return
        _busy.add(me)
    pool.submit(*call)


def _next(me):
    with _gate:
        q = _line.get(me)
        if not q: _busy.discard(me); _line.pop(me, None); return
        call = q.popleft()
    pool.submit(*call)


def get(jid: str) -> dict:
    with Session() as s:
        j = s.get(JobRow, jid)
        if not j or not who.can_read(j.owner): raise not_found("ジョブ", jid)
        return to_dict(j)


async def wait(jid: str, sec: float) -> dict:
    """終わるまで待つ。待つ間はスレッドを使わないので、大勢が待っても他の要求は止まらない。"""
    d = await asyncio.to_thread(get, jid); end = time.monotonic() + min(60, max(0, sec))
    while jid in _cancel and time.monotonic() < end: await asyncio.sleep(.05)
    return d if d["status"] not in ("queued", "running") else await asyncio.to_thread(get, jid)


def cancel(jid: str):
    get(jid)
    if ev := _cancel.get(jid): ev.set()
    return get(jid)


def cancel_all(user_id: str):
    with Session() as s: ids = [j.id for j in s.query(JobRow).filter(JobRow.owner == user_id, JobRow.status.in_(["queued", "running"]))]
    for i in ids:
        if ev := _cancel.get(i): ev.set()


def recover():
    """前回の停止で中断したジョブをエラーにする。"""
    with Session() as s: s.query(JobRow).filter(JobRow.status.in_(["queued", "running"])).update({"status": "error", "error": "サーバーの再起動で中断しました"}); s.commit()
