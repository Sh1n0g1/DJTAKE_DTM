"""AIチャットで選べるモデル、選択の保存、使ったトークン数の記録。料金は公開価格からの目安で、請求の元になるのはAnthropic側の記録。"""
import logging
import os
import time

from sqlalchemy import func, select
from sqlalchemy.dialects.sqlite import insert

from .. import config, who
from ..errors import AppError, bad
from ..models import AiChoiceRow, AiSharedRow, AiUsageRow, Session, new_id

DEFAULT = "claude-opus-5-6"
MODELS = {"claude-haiku-5-5": "Haiku 5.5", "claude-sonnet-5-6": "Sonnet 5.6", "claude-opus-5-6": "Opus 5.6"}   # 画面で選べるもの。安い順
SHARED = "claude-haiku-5-5"          # 自分のキーが無い人が、サーバーのキーで使えるのはこれだけ
NO_FALLBACK = {"claude-haiku-5-5"}   # 断られた時の、サーバー側での切り替えに対応していない
# 100万トークンあたりのドル: 入力, 出力, キャッシュの読み込み, キャッシュの書き込み(5分)。2026-12-30に https://platform.claude.com/docs/en/about-claude/pricing で確認。
# 選べないモデルは、断られた時の切り替え先か、AI_MODEL で指定されうるもの
PRICES = {"claude-haiku-5-5": (.1, .5, .01, .125), "claude-sonnet-5-6": (2, 10, .1, 2.5), "claude-sonnet-5-5": (2, 10, .1, 2.5), "claude-sonnet-5": (2, 10, .2, 2.5),
          "claude-opus-5-6": (4, 20, .2, 5), "claude-opus-5-5": (4, 20, .2, 5), "claude-opus-5": (5, 25, .5, 6.25), "claude-opus-4-8": (5, 25, .5, 6.25)}
LONG = {"claude-haiku-5-5": (100_000, (.5, 2.5, .05, .625))}   # 入力がこの長さを超えた回は、全体がこの単価になる
BILLED_REFUSALS = {"bio", "frontier_llm", "reasoning_extraction"}   # 1文字も出さずに断った時でも、料金がかかる分類
COLS = ("requests", "input", "output", "cache_read", "cache_write", "usd", "unpriced")


def cost(model: str, i: int, o: int, r: int, w: int) -> float | None:
    p = PRICES.get(model)
    if not p: return None
    if model in LONG and i + r + w > LONG[model][0]: p = LONG[model][1]
    return (i * p[0] + o * p[1] + r * p[2] + w * p[3]) / 1e6


# ---- 選択 ----
default = lambda: os.environ.get("AI_MODEL") or DEFAULT


def chosen() -> str:
    with Session() as s: r = s.get(AiChoiceRow, who.uid())
    return r.model if r and r.model in MODELS else default()


def choose(model: str):
    if model not in options_ids(): raise bad("選べないモデルです")
    with Session() as s:
        if model == default(): s.query(AiChoiceRow).filter(AiChoiceRow.user_id == who.uid()).delete()   # 初期値のまま。後で初期値が変わったら、それに従う
        else: s.merge(AiChoiceRow(user_id=who.uid(), model=model))
        s.commit()


def options_ids() -> list[str]: return [*MODELS, *([default()] if default() not in MODELS else [])]


def options(shared=False) -> list[dict]:
    return [{"id": m, "name": MODELS.get(m, m), "input": p[0] if (p := PRICES.get(m)) else None, "output": p[1] if p else None, "long_over": LONG[m][0] if m in LONG else None, "locked": shared and m != SHARED} for m in options_ids()]


# ---- 使った量 ----
month = lambda t=None: time.strftime("%Y-%m", time.gmtime((t or time.time()) + 9 * 3600))   # 月の区切りは日本時間


def attempts(r, model: str) -> list[tuple]:
    """1回の応答で料金のかかった呼び出し。断られて別のモデルに切り替わると、複数になる。"""
    n = lambda u: (u.input_tokens or 0, u.output_tokens or 0, u.cache_read_input_tokens or 0, u.cache_creation_input_tokens or 0)
    its = [x for x in (getattr(r.usage, "iterations", None) or []) if x.type in ("message", "fallback_message")]
    if not its: its = [r.usage]
    why = [getattr(getattr(b, "trigger", None), "category", None) for b in r.content if b.type == "fallback"]; out = []
    if r.stop_reason == "refusal": why.append(getattr(r.stop_details, "category", None))
    for x in its:
        c = n(x)
        if why and not c[1] and why.pop(0) not in BILLED_REFUSALS: continue
        out.append((getattr(x, "model", None) or r.model or model, *c))
    return out


def shared_used(everyone=False) -> float:
    q = select(func.coalesce(func.sum(AiSharedRow.usd), 0)).where(AiSharedRow.month == month())
    with Session() as s: return s.scalar(q if everyone else q.where(AiSharedRow.owner == who.uid()))


def check_shared():
    """サーバーのキーを使う前に呼ぶ。1回の依頼の途中でも、呼び出しのたびに確かめる。"""
    if shared_used() >= config.AI_SHARED_USER_USD: raise AppError(429, "ai_shared_limit", "共用のAIで今月使える分を使い切りました。来月また使えます。自分のAPIキーを登録すると、続けて使えます")
    if shared_used(True) >= config.AI_SHARED_USD: raise AppError(429, "ai_shared_limit", "共用のAIは、全員の合計が今月の上限に達しました。来月また使えます。自分のAPIキーを登録すると、続けて使えます")


def record(r, model: str, first: bool, shared=False):
    """記録に失敗しても、返事は届ける。"""
    try:
        with Session() as s:
            total = 0.
            for k, (m, i, o, cr, cw) in enumerate(attempts(r, model)):
                usd = cost(m, i, o, cr, cw); v = {"requests": int(first and k == 0), "input": i, "output": o, "cache_read": cr, "cache_write": cw, "usd": usd or 0, "unpriced": int(usd is None)}
                q = insert(AiUsageRow).values(id=new_id("use"), owner=who.uid(), month=month(), model=m, **v)
                s.execute(q.on_conflict_do_update(index_elements=["owner", "month", "model"], set_={c: getattr(AiUsageRow, c) + v[c] for c in COLS}))   # 同時に使われても取りこぼさない
                total += usd or 0
            if shared and total: s.execute(insert(AiSharedRow).values(id=new_id("shr"), owner=who.uid(), month=month(), usd=total).on_conflict_do_update(index_elements=["owner", "month"], set_={"usd": AiSharedRow.usd + total}))
            s.commit()
    except Exception as e: logging.exception(e)


def usage() -> dict:
    with Session() as s: rows = s.scalars(select(AiUsageRow).where(AiUsageRow.owner == who.uid())).all()
    def total(rs):
        d: dict[str, dict] = {}
        for r in rs:
            x = d.setdefault(r.model, {"model": r.model, "name": MODELS.get(r.model) or r.model.removeprefix("claude-"), **dict.fromkeys(COLS, 0)})
            for c in COLS: x[c] += getattr(r, c)
        return [{**{k: v for k, v in x.items() if k != "unpriced"}, "usd": None if x["unpriced"] else round(x["usd"], 6)} for x in sorted(d.values(), key=lambda x: -x["usd"])]
    now = month(); return {"month": now, "this_month": total([r for r in rows if r.month == now]), "total": total(rows)}
