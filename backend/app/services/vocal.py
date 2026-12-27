"""歌詞つきのMIDIクリップを歌わせ、オーディオクリップにする。

音を作るのは、別コンテナで動くVOICEVOX ENGINE(任意)。結果は録音と同じ「素材」なので、再生と書き出しは engine/ のまま一致する。
歌詞と音符は外部に送らない。エンジンは外部と通信できないネットワークに置く (compose.yaml)。
"""
import io
import os
import re
import threading
import unicodedata

import httpx
import numpy as np
import soundfile as sf

from .. import config as cfg
from .. import who
from ..config import DATA, SR
from ..errors import AppError, bad
from . import media
from . import projects as P
from .commands import midi
from .timeutil import TempoMap

URL = os.environ.get("WAVEFORGE_VOCAL_URL", "http://voicevox:50021")
TEACHER, DEFAULT = 6000, 3002          # 歌い方を作る声(波音リツ)、最初に選ぶ声(四国めたん ノーマル)
FR = 93.75                             # エンジンの1フレーム = 512サンプル(48kHz)
PAD, GAP, MIN = 24, .6, 2              # 前後の無音(フレーム)、分けて作る休みの長さ(秒)、音符の最短(フレーム)。1フレームの音符や休みがあるとエンジンが落ちる
LEGATO = 8                             # これより短いすき間(約0.09秒)は前の音を伸ばして埋める。次の子音はここで発音される
MAX_SEC = 600
# 声を選ぶための試聴。どの声も同じ音で歌わせ、比べられるようにする: (名前, 音域, [(音程, 拍, 歌詞)], 音符の間の休み(拍))。120 BPM
SAMPLES = {
    "long": ("長音", "G4", [(67, 7, "ら")], 0),
    "notes": ("単音の連続", "C4〜C5", [(p, 1, w) for p, w in zip((60, 62, 64, 65, 67, 69, 71, 72), ("ど", "れ", "み", "ふぁ", "そ", "ら", "し", "ど"))], .3),
    "low": ("低音", "G3〜C3", [(55, 1.5, "ら"), (52, 1.5, "ら"), (50, 1.5, "ら"), (48, 3, "ら")], 0),
    "high": ("高音", "C5〜A5", [(72, 1.5, "ら"), (76, 1.5, "ら"), (79, 1.5, "ら"), (81, 3, "ら")], 0),
}
SAMPLE_DIR = DATA / "vocal-samples" / "v1"  # SAMPLESを変えたら番号を上げる
_sample_lock = threading.Lock()
FILL = "ら"                            # 歌詞の無い音符
transport: httpx.BaseTransport | None = None  # テストで差し替える
OFF = "歌声エンジンが動いていません。docker compose --profile vocal up -d voicevox で起動できます(初回は約2.1GBのダウンロード)"
VOWEL = {v: k for k, vs in {"ア": "アァカガサザタダナハバパマヤャラワヮ", "イ": "イィキギシジチヂニヒビピミリヰ", "ウ": "ウゥクグスズツヅヌフブプムユュルヴ", "エ": "エェケゲセゼテデネヘベペメレヱ", "オ": "オォコゴソゾトドノホボポモヨョロヲ", "ン": "ン", "ッ": "ッ"}.items() for v in vs}
MORA = re.compile(r"[ァ-ヴ][ァィゥェォャュョヮ]*|ー")


def allowed():
    """公開モードでは、管理者が WAVEFORGE_VOCAL_FOR で許した人だけが歌声を使える。"""
    if cfg.PUBLIC and (cfg.VOCAL_FOR == "off" or (cfg.VOCAL_FOR == "admin" and not who.current().admin)): raise AppError(403, "vocal_off", "このサーバーでは、歌声の機能を公開していません")


def call(method: str, path: str, timeout=120.0, **kw) -> httpx.Response:
    allowed()
    try:
        with httpx.Client(base_url=URL, timeout=httpx.Timeout(timeout, connect=2), transport=transport, trust_env=False) as c: r = c.request(method, path, **kw)
    except httpx.TimeoutException: raise AppError(504, "vocal_timeout", "歌声エンジンの応答が時間内に返りませんでした")
    except httpx.HTTPError: raise AppError(503, "vocal_unavailable", OFF)
    if r.status_code >= 400: raise AppError(502, "vocal_error", f"歌声エンジンのエラー ({r.status_code})", r.text[:300])
    return r


def singers() -> list[dict]:
    return [{"style_id": s["id"], "singer": x["name"], "style": s["name"], "speaker_uuid": x["speaker_uuid"]} for x in call("GET", "/singers", 10).json() for s in x["styles"] if s["type"] == "frame_decode"]


def config() -> dict:
    try: return {"available": True, "reason": None, "engine": "VOICEVOX ENGINE", "version": call("GET", "/version", 5).json(), "default_style_id": DEFAULT, "singers": singers()}
    except AppError as e: return {"available": False, "reason": e.message, "engine": "VOICEVOX ENGINE", "version": None, "default_style_id": DEFAULT, "singers": []}


def voice(style_id: int) -> dict:
    if v := next((s for s in singers() if s["style_id"] == style_id), None): return v
    raise bad(f"この声はありません: {style_id}")


def terms(style_id: int) -> dict:
    """声の利用規約。クレジットの書き方は規約の文から読み取り、読み取れなければnull。"""
    v = voice(style_id); text = call("GET", "/singer_info", 20, params={"speaker_uuid": v["speaker_uuid"]}).json()["policy"]
    m = re.search(r"「(VOICEVOX\s*[:：][^」]+)」", text); return {**v, "policy": text, "credit": m[1] if m else None}


def kana(s: str) -> list[str] | None:
    """歌詞を1音ずつのカタカナにする。読めない文字があればNone。"""
    s = "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゔ" else c for c in unicodedata.normalize("NFKC", s)); s = re.sub(r"[\s、。,.!?「」・…~♪]", "", s)
    out = MORA.findall(s); return out if out and "".join(out) == s else None


def score(doc: dict, cid: str) -> dict:
    """クリップを、休みで区切ったフレーズの列にする。同時に鳴る音は一番高い音だけ、重なる音は次の音の頭で切る。"""
    c = midi(doc, cid); tm = TempoMap(doc["tempo_map"]); top: dict = {}
    for n in c["notes"].values():
        if n["start"] < c["length"] and n["pitch"] > top.get(n["start"], {"pitch": -1})["pitch"]: top[n["start"]] = n
    ns = [top[k] for k in sorted(top)]; total = sum(n["start"] < c["length"] for n in c["notes"].values())
    if not ns: raise bad("歌わせる音符がありません")
    seq, wrong, filled, vowel = [], [], 0, None
    for i, n in enumerate(ns):
        end = min(n["start"] + n["duration"], c["length"], ns[i + 1]["start"] if i + 1 < len(ns) else c["length"]); w = n.get("lyric"); filled += not w; ms = kana(w or FILL)
        if not ms or (ms[0] == "ー" and vowel is None): wrong.append(w); continue
        for k, m in enumerate(ms):  # 「ー」は前の音の母音を伸ばす
            if m == "ー": ms[k] = vowel
            vowel = VOWEL[ms[k][-1]]
        seq.append((tm.to_sec(c["start"] + n["start"]), tm.to_sec(c["start"] + end), n["pitch"], ms))
    if wrong: raise bad("歌えない歌詞があります。ひらがなかカタカナで書いてください: " + "、".join(dict.fromkeys(f"「{w}」" for w in wrong[:10])), {"lyrics": wrong[:50]})
    if seq[-1][1] - seq[0][0] > MAX_SEC: raise bad(f"一度に歌わせられるのは{MAX_SEC // 60}分までです。クリップを分けてください")
    phrases, last = [], -1e9
    for a, b, p, ms in seq:
        if a - last >= GAP: phrases.append({"sec": a - PAD / FR, "at": a, "notes": [{"key": None, "frame_length": PAD, "lyric": ""}], "pos": PAD})
        f = phrases[-1]; s = max(f["pos"], PAD + round((a - f["at"]) * FR)); e = max(s + MIN * len(ms), PAD + round((b - f["at"]) * FR))
        if s > f["pos"] and s - f["pos"] < LEGATO and len(f["notes"]) > 1: f["notes"][-1]["frame_length"] += s - f["pos"]
        elif s > f["pos"]: f["notes"].append({"key": None, "frame_length": s - f["pos"], "lyric": ""})
        cuts = [s + round((e - s) * k / len(ms)) for k in range(len(ms) + 1)]
        f["notes"] += [{"key": p, "frame_length": y - x, "lyric": m} for x, y, m in zip(cuts, cuts[1:], ms)]; f["pos"] = e; last = b
    for f in phrases: f["notes"].append({"key": None, "frame_length": PAD, "lyric": ""}); f["pos"] += PAD
    sec = phrases[0]["sec"]; return {"head": c["start"], "sec": sec, "lead": round((tm.to_sec(c["start"]) - sec) * SR), "phrases": phrases, "notes": len(ns), "filled": filled, "dropped": total - len(ns)}


def sing(sc: dict, style_id: int, progress=lambda p: None, stop=lambda: False) -> np.ndarray:
    """フレーズごとに作り、本来の位置(48kHzフレーム)に置く。"""
    ps = sc["phrases"]; at = lambda f: round((f["sec"] - sc["sec"]) * SR); out = np.zeros(max(at(f) + round(f["pos"] * SR / FR) for f in ps), np.float32)
    for i, f in enumerate(ps):
        if stop(): raise AppError(409, "cancelled", "中止しました")
        try: q = call("POST", "/sing_frame_audio_query", params={"speaker": TEACHER}, json={"notes": f["notes"]}).json()
        except AppError as e:
            if e.code != "vocal_error": raise
            raise AppError(502, e.code, f"{f['at']:.1f}秒から始まる歌詞「{''.join(n['lyric'] for n in f['notes'])[:12]}…」を歌えませんでした", e.details)
        progress((i + .4) / len(ps))
        x, sr = sf.read(io.BytesIO(call("POST", "/frame_synthesis", 300, params={"speaker": style_id}, json={**q, "outputSamplingRate": SR, "outputStereo": False}).content), dtype="float32", always_2d=True)
        if sr != SR: raise AppError(502, "vocal_error", f"歌声エンジンの出力が{SR}Hzではありません: {sr}Hz")
        x = x[:, 0]; a = at(f); n = min(len(x), len(out) - a); out[a:a + n] += x[:n]; progress((i + 1) / len(ps))
    if not np.abs(out).max() > 1e-5: raise AppError(502, "vocal_error", "歌声が無音になりました")
    return out


def head_of(c: dict, lead: int | None, new_lead: int, tm: TempoMap) -> int:
    """置いてある歌声について、元のクリップの頭にあたる位置(tick)。余白の記録が無い古い素材は、拍の上にあれば「頭を拍に合わせたつもり」とみなす。"""
    if lead is None and c["start"] % 960 == 0: return c["start"]
    return max(0, round(tm.to_tick(max(0, tm.to_sec(c["start"]) + ((new_lead if lead is None else lead) - c["offset"]) * c["stretch"] / SR))))


def label_of(v: dict) -> str: return v["singer"] + ("" if v["style"] == "ノーマル" else f"({v['style']})")


def job(pid: str, cids: str | list[str], style_id: int, mute_source: bool, actor: str, title: str | None = None, done=lambda r: None, failed=lambda e: None):
    """歌えるかを先に確かめ、裏で実行する処理を返す。複数のクリップも1回の編集にまとめる。
    同じクリップから作った前の歌声は置き換え、別の場所に置いた複製もその場所で置き換える。"""
    _, doc = P.load(pid); cids = [cids] if isinstance(cids, str) else list(dict.fromkeys(cids)); scs = [score(doc, c) for c in cids]; label = label_of(voice(style_id))

    def work(progress, cancelled):
        made = []
        try:
            credit = terms(style_id)["credit"]
            for k, (cid, sc) in enumerate(zip(cids, scs)):
                x = sing(sc, style_id, lambda p: progress((k + p) / len(cids) * .95), cancelled.is_set); name = midi(P.load(pid)[1], cid)["name"]
                made.append(media.from_array(x[:, None], f"{label} {name}", "audio", {"vocal": {"clip_id": cid, "style_id": style_id, "credit": credit, "lead_frames": sc["lead"]}}))
            if cancelled.is_set(): raise AppError(409, "cancelled", "中止しました")
            _, d = P.load(pid); tm = TempoMap(d["tempo_map"]); vox = [(i, c, v) for i, c in d["clips"].items() if c["type"] == "audio" and (v := media.get(c["media_id"]).info.get("vocal"))]
            # 同じトラックから作った歌声は、1本のトラックに並べる
            dest = {d["clips"][v["clip_id"]]["track_id"]: c["track_id"] for _, c, v in vox if v["clip_id"] in d["clips"]}; cmds, at, clips = [], [], []
            for cid, sc, m in zip(cids, scs, made):
                src = midi(d, cid); st = src["track_id"]; old = sorted(((i, c, v) for i, c, v in vox if v["clip_id"] == cid), key=lambda x: abs(x[1]["start"] - sc["head"])); clip = {"media_id": m.id, "start": sc["head"], "name": label}  # offsetを省くと、余白の分だけ早く置かれる
                if old: cmds.append({"type": "delete_clips", "parameters": {"clip_ids": [i for i, *_ in old]}})
                elif st not in dest: dest[st] = f"${len(cmds)}.track_id"; cmds.append({"type": "create_track", "parameters": {"type": "audio", "name": f"歌: {d['tracks'][st]['name']}"[:100]}})
                at.append((len(cmds), len(old)))
                if old: cmds += [{"type": "create_audio_clip", "parameters": {**clip, "track_id": c["track_id"], "gain_db": c["gain_db"], "muted": c["muted"], **({"start": head_of(c, v.get("lead_frames"), sc["lead"], tm)} if k else {})}} for k, (_, c, v) in enumerate(old)]
                else: cmds.append({"type": "create_audio_clip", "parameters": {**clip, "track_id": dest[st]}})
            if mute_source: cmds += [{"type": "update_track", "parameters": {"track_id": t, "mute": True}} for t in dict.fromkeys(d["clips"][c]["track_id"] for c in cids) if not d["tracks"][t]["mute"]]
            r = P.execute(pid, cmds, actor, label=title or f"歌声を作る: {label}")
        except BaseException:
            for m in made: media.delete(m.id)
            raise
        now = P.load(pid)[1]["clips"]
        for (k, n), cid, sc, m in zip(at, cids, scs, made): i = r["results"][k]["clip_id"]; clips.append({"source_clip_id": cid, "clip_id": i, "track_id": now[i]["track_id"], "media_id": m.id, "replaced": n, "duration_sec": round(m.frames / SR, 3)})
        return {**clips[0], "clips": clips, "replaced": sum(c["replaced"] for c in clips), **{k: sum(sc[k] for sc in scs) for k in ("notes", "filled", "dropped")}, "credit": credit, "revision": r["revision"], "transaction_id": r["transaction_id"]}

    def go(progress, cancelled):
        try: r = work(progress, cancelled)
        except Exception as e: failed(e); raise
        done(r); return r
    return go


def sample(style_id: int, kind: str):
    """試聴用のWAV。無ければ作って残す。素材の一覧には出さない。"""
    allowed()
    if kind not in SAMPLES: raise bad(f"kindは {', '.join(SAMPLES)} のどれかです")
    p = SAMPLE_DIR / f"{style_id}-{kind}.wav"
    if p.is_file(): return p
    voice(style_id)
    with _sample_lock:  # 同じ声を続けて押しても、作るのは1回
        if p.is_file(): return p
        _, _, seq, rest = SAMPLES[kind]; notes, at = {}, 0
        for i, (pitch, beats, w) in enumerate(seq): notes[str(i)] = {"pitch": pitch, "start": round(at * 960), "duration": round((beats - rest) * 960), "lyric": w}; at += beats
        x = sing(score({"tempo_map": [{"tick": 0, "bpm": 120}], "clips": {"s": {"type": "midi", "start": 0, "length": round(at * 960), "notes": notes}}}, "s"), style_id)
        p.parent.mkdir(parents=True, exist_ok=True); t = p.with_suffix(".tmp"); sf.write(t, np.clip(x, -1, 1), SR, format="WAV", subtype="PCM_16"); t.replace(p); return p


def samples() -> dict:
    return {"kinds": [{"id": k, "name": n, "range": r} for k, (n, r, _, _) in SAMPLES.items()], "ready": len(list(SAMPLE_DIR.glob("*.wav")))}


def all_samples(progress, cancelled) -> dict:
    todo = [(v, k) for v in singers() for k in SAMPLES]; failed = []
    for i, (v, k) in enumerate(todo):
        if cancelled.is_set(): raise AppError(409, "cancelled", "中止しました")
        try: sample(v["style_id"], k)
        except AppError as e:
            if e.code == "vocal_unavailable": raise
            failed.append({"style_id": v["style_id"], "kind": k, "error": e.message})
        progress((i + 1) / len(todo))
    return {"total": len(todo), "failed": failed}
