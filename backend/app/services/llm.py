"""LLM接続のアダプター。キーはサーバーだけが持ち、ブラウザには返さない。ローカルでは環境変数か画面で登録したキー、公開モードでは利用者が登録したAnthropicのキーだけを使う。
どのアダプターも run(system, history, tools, call) を実装し、ツール呼び出しを自分で回して最終テキストを返す。"""
import json
import os

import httpx

from .. import config
from ..errors import AppError

MAX_TURNS = 12


class Anthropic:
    name = "anthropic"

    def __init__(self, key=None): self.model = os.environ.get("AI_MODEL") or "claude-opus-5-6"; self.key = os.environ.get("ANTHROPIC_API_KEY", "") if key is None else key
    @property
    def configured(self): return bool(self.key)

    def run(self, system, history, tools, call) -> str:
        import anthropic
        client = anthropic.Anthropic(api_key=self.key); msgs = list(history); texts = []
        defs = [{"name": t["name"], "description": t["description"], "input_schema": t["schema"]} for t in tools]
        try:
            for _ in range(MAX_TURNS):
                # 安全分類器に拒否された場合はサーバー側で代替モデルに切り替える
                with client.beta.messages.stream(model=self.model, max_tokens=64000, system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}], messages=msgs, tools=defs,
                                                 output_config={"effort": os.environ.get("AI_EFFORT") or "medium"}, betas=["server-side-fallback-2026-07-01"], fallbacks="default") as s: r = s.get_final_message()
                texts += [b.text for b in r.content if b.type == "text" and b.text.strip()]
                if r.stop_reason == "refusal": return "\n".join(texts + ["(モデルが応答を控えました)"])
                if r.stop_reason == "max_tokens": return "\n".join(texts + ["(出力が長すぎて途中で終わりました。範囲を分けて依頼してください)"])
                if r.stop_reason != "tool_use": return "\n".join(texts)
                msgs.append({"role": "assistant", "content": r.content}); out = []
                for b in r.content:
                    if b.type == "tool_use": ok, text = call(b.name, b.input); out.append({"type": "tool_result", "tool_use_id": b.id, "content": text, "is_error": not ok})
                msgs.append({"role": "user", "content": out})
        except anthropic.AuthenticationError: raise AppError(502, "ai_auth", "APIキーが無効です")
        except anthropic.NotFoundError: raise AppError(502, "ai_model", f"モデルが見つかりません: {self.model}")
        except anthropic.RateLimitError: raise AppError(502, "ai_rate_limit", "利用上限に達しました。しばらく待ってください")
        except anthropic.APIStatusError as e: raise AppError(502, "ai_error", f"APIエラー ({e.status_code})", str(e.message)[:500])
        except anthropic.APIConnectionError: raise AppError(502, "ai_connection", "AIサービスに接続できません")
        return "\n".join(texts + ["(手順が多すぎるため中断しました)"])


class OpenAICompatible:
    """Chat Completions互換。OpenAI本体・互換サービス・ローカルLLM(Ollama, LM Studio等)で共用。"""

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
    if mine or config.PUBLIC: return Anthropic(mine)  # サーバー側のキーを、他の人の利用に使わせない
    n = os.environ.get("AI_PROVIDER", "").strip().lower()
    if not n and os.environ.get("ANTHROPIC_API_KEY"): n = "anthropic"  # キーだけ書いた場合も使えるようにする
    return ADAPTERS[n]() if n in ADAPTERS else None
