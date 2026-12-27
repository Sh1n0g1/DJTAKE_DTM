from typing import Any

from fastapi import Request

from ..services import projects


def actor(r: Request) -> str:
    a = r.headers.get("x-actor", "api")
    return a if a in ("human", "ai", "api") else "api"


def edit(r: Request, pid: str, *cmds: tuple[str, dict[str, Any]]) -> dict:
    """個別REST → コマンド。結果の主なIDを最上位にも展開する。"""
    q = r.query_params; b = q.get("base_revision")
    out = projects.execute(pid, [{"type": t, "parameters": p} for t, p in cmds], actor(r), int(b) if b and b.isdigit() else None, q.get("dry_run") == "true", r.headers.get("idempotency-key"), "merge" if q.get("on_conflict") == "merge" else "reject")
    return {**(out["results"][-1] if out["results"] else {}), **out}
