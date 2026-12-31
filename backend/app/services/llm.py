"""LLM接続のアダプター。キーはサーバーだけが持ち、ブラウザには返さない。ローカルでは環境変数か画面で登録したキー、公開モードでは利用者が登録したAnthropicのキーを使う。登録していない人は、サーバーのキーで一番安いモデルだけを、月の上限まで使える。
どのアダプターも run(system, history, tools, call) を実装し、ツール呼び出しを自分で回して最終テキストを返す。モデルの考えの要約が届いたら、その都度 think(文) を呼ぶ。"""
import json
import os

import httpx

from .. import config
from ..errors import AppError
from . import ai_models

MAX_TURNS = 12


class Anthropic:
    name = "anthropic"
    think = staticmethod(lambda text: None)

    def __init__(self, key=None, shared=False): self.shared = shared; self.model = ai_models.SHARED if shared else ai_models.chosen(); self.key = os.environ.get("ANTHROPIC_API_KEY", "") if key is None else key
    @property
    def configured(self): return bool(self.key)

    def run(self, system, history, tools, call) -> str:
        import anthropic
        client = anthropic.Anthropic(api_key=self.key); msgs = list(history); texts = []
        defs = [{"name": t["name"], "description": t["description"], "input_schema": t["schema"]} for t in tools]
        # 安全分類器に拒否された場合はサーバー側で代替モデルに切り替える
        extra = {} if self.model in ai_models.NO_FALLBACK else {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        if self.model in ai_models.PRICES: extra["thinking"] = {"type": "adaptive", "display": "summarized"}  # 要約を受け取るだけで、考える量も料金も変わらない。知らないモデルでは断られうるので付けない
        try:
            for turn in range(MAX_TURNS):
                if self.shared: ai_models.check_shared()
                with client.beta.messages.stream(model=self.model, max_tokens=64000, system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}], messages=msgs, tools=defs,
                                                 output_config={"effort": os.environ.get("AI_EFFORT") or "medium"}, **extra) as s:
                    for e in s:
                        if e.type == "content_block_stop" and e.content_block.type == "thinking" and e.content_block.thinking.strip(): self.think(e.content_block.thinking.strip())
                    r = s.get_final_message()
                ai_models.record(r, self.model, turn == 0, self.shared)
                texts += [b.text for b in r.content if b.type == "text" and b.text.strip()]
                if r.stop_reason == "refusal": return "\n".join(texts + ["(モデルが応答を控えました)"])
                if r.stop_reason == "max_tokens": return "\n".join(texts + ["(出力が長すぎて途中で終わりました。範囲を分けて依頼してください)"])
                if r.stop_reason != "tool_use": return "\n".join(texts)
                msgs.append({"role": "assistant", "content": r.content}); out = []
                for b in r.content:
                    if b.type == "tool_use": ok, text = call(b.name, b.input); out.append({"type": "tool_result", "tool_use_id": b.id, "content": text, "is_error": not ok})
                msgs.append({"role": "user", "content": out})
        except anthropic.AuthenticationError: raise AppError(502, "ai_auth", "サーバーのAPIキーが使えません。管理者に連絡するか、自分のAPIキーを登録してください" if self.shared else "APIキーが無効です")
        except anthropic.NotFoundError: raise AppError(502, "ai_model", f"モデルが見つかりません: {self.model}")
        except anthropic.RateLimitError: raise AppError(502, "ai_rate_limit", "利用上限に達しました。しばらく待ってください")
        except anthropic.APIStatusError as e: raise AppError(502, "ai_error", f"APIエラー ({e.status_code})", str(e.message)[:500])
        except anthropic.APIConnectionError: raise AppError(502, "ai_connection", "AIサービスに接続できません")
        return "\n".join(texts + ["(手順が多すぎるため中断しました)"])


class OpenAICompatible:
    """Chat Completions互換。OpenAI本体・互換サービス・ローカルLLM(Ollama, LM Studio等)で共用。"""
    think = staticmethod(lambda text: None)

    def __init__(self, name, base, key_required=True):
        self.name = name; self.base = (os.environ.get("AI_BASE_URL") or base).rstrip("/") if name != "openai" else base; self.key = os.environ.get("OPENAI_API_KEY", ""); self.model = os.environ.get("AI_MODEL", ""); self.req = key_required
    @property
    def configured(self): return bool(self.model and self.base and (self.key or not self.req))

    def run(self, system, history, tools, call) -> str:
        msgs = [{"role": "system", "content": system}, *history]; texts = []; defs = [{"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["schema"]}} for t in tools]
        with httpx.Client(timeout=300, headers={"Authorization": f"Bearer {self.key}"} if self.key else {}) as c:
            for _ in range(MAX_TURNS):
                try: r = c.post(self.base + "/chat/completions", json={"model": self.model, "messages": msgs, "tools": defs}); r.raise_for_status(); ch = r.json()["choices"][0]; m = ch["message"]
                except httpx.HTTPStatusError as e: raise AppError(502, "ai_error", f"APIエラー ({e.response.status_code})", e.response.text[:500])
                except (httpx.HTTPError, KeyError, IndexError, ValueError): raise AppError(502, "ai_connection", "AIサービスに接続できないか、応答が不正です")
                why = m.get("reasoning_content") or m.get("reasoning")  # 考えを返すサービスだけにある
                if isinstance(why, str) and why.strip(): self.think(why.strip())
                if m.get("content"): texts.append(m["content"])
                calls = m.get("tool_calls") or []
                if not calls: return "\n".join(texts)
                msgs.append({"role": "assistant", "content": m.get("content") or "", "tool_calls": calls})
                for t in calls:
                    try: a = json.loads(t["function"]["arguments"] or "{}"); _, text = call(t["function"]["name"], a)
                    except json.JSONDecodeError: text = "error: 引数のJSONが壊れています"
                    msgs.append({"role": "tool", "tool_call_id": t["id"], "content": text})
        return "\n".join(texts + ["(手順が多すぎるため中断しました)"])


ADAPTERS = {"anthropic": Anthropic, "openai": lambda: OpenAICompatible("openai", "https://api.openai.com/v1"), "openai_compatible": lambda: OpenAICompatible("openai_compatible", ""), "local": lambda: OpenAICompatible("local", "http://host.docker.internal:11434/v1", False)}


def current():
    from . import accounts
    mine = accounts.get_key()
    if mine: return Anthropic(mine)
    if config.PUBLIC: k = os.environ.get("ANTHROPIC_API_KEY", "").strip(); return Anthropic(k, shared=bool(k))
    n = os.environ.get("AI_PROVIDER", "").strip().lower()
    if not n and os.environ.get("ANTHROPIC_API_KEY"): n = "anthropic"  # キーだけ書いた場合も使えるようにする
    return ADAPTERS[n]() if n in ADAPTERS else None
