from typing import Any

from fastapi import Request

from ..errors import bad
from ..services import projects


def small(what: str, data, kb: int):
    """自由な形で保存できる項目の大きさを抑える。"""
    if len(projects.dumps(data)) > kb << 10: raise bad(f"{what}のデータが大きすぎます(上限 {kb} KB)")


def actor(r: Request) -> str:
    a = r.headers.get("x-actor", "api")
    return a if a in ("human", "ai", "api") else "api"


def edit(r: Request, pid: str, *cmds: tuple[str, dict[str, Any]]) -> dict:
    """個別REST → コマンド。結果の主なIDを最上位にも展開する。"""
    q = r.query_params; b = q.get("base_revision")
    out = projects.execute(pid, [{"type": t, "parameters": p} for t, p in cmds], actor(r), int(b) if b and b.isdigit() else None, q.get("dry_run") == "true", r.headers.get("idempotency-key"), "merge" if q.get("on_conflict") == "merge" else "reject")
    return {**(out["results"][-1] if out["results"] else {}), **out}
