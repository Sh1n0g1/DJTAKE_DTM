"""書き出した範囲で使っている音源・歌声・素材の権利情報を、テキストにまとめる。
記録に無いことは書かず、「確認が必要」とする。"""
import datetime
import re

from ..config import SR
from ..errors import AppError
from . import instruments, media
from .tags import SOFTWARE

JST = datetime.timezone(datetime.timedelta(hours=9))  # コンテナの時計はUTCなので、日付と年がずれないようにする
line = lambda s: re.sub(r"\s+", " ", str(s)).strip()  # 名前に改行があっても、別の行に見せかけられないようにする


def used(doc: dict, start: int, end: int, tm, track_ids=None) -> tuple[list[str], list[str]]:
    """範囲内で鳴る内蔵音源のIDと素材のID。迷う時は多めに拾う(ソロやグループのミュートは考えない)。"""
    T, packs, mids = doc["tracks"], {}, {}
    fr = lambda t: tm.to_sec(t) * SR
    sel = {i for i in T if not track_ids or i in track_ids or any(p in track_ids for p in below(T, i))}
    on = lambda i: i in sel and (not T[i]["mute"] or "mute" in T[i]["automation"])
    for c in doc["clips"].values():
        s = fr(c["start"])
        if c["muted"] or s >= end: continue
        if c["type"] == "audio":
            if on(c["track_id"]) and s + c["length"] * c["stretch"] > start: mids[c["media_id"]] = 1
            continue
        ns = [n for n in c["notes"].values() if n["start"] < c["length"] and fr(c["start"] + n["start"]) < end and fr(c["start"] + min(c["length"], n["start"] + n["duration"])) > start]
        if not ns: continue
        for i in {c["track_id"], T[c["track_id"]]["midi_out"]} - {None}:
            if not on(i): continue
            t, ins = T[i], T[i]["instrument"] or {}
            if t["type"] == "sampler" and t["sampler_id"] in doc["samplers"]:
                for z in doc["samplers"][t["sampler_id"]]["zones"].values():
                    if any(z["key_low"] <= n["pitch"] <= z["key_high"] for n in ns): mids[z["media_id"]] = 1
            elif t["type"] == "instrument" and ins.get("type") == "pack":
                packs[ins["instrument_id"]] = 1
                for z in (ins.get("pads") or {}).values(): mids[z["media_id"]] = 1
    return list(packs), list(mids)


def below(T: dict, i: str) -> list[str]:
    """出力先をたどった先のグループ。"""
    out, g = [], T[i]["output"]
    while g in T and g not in out: out.append(g); g = T[g]["output"]
    return out


def origin(mid: str):
    """切り出した素材は、元の素材までさかのぼる。"""
    r = media.get(mid); seen = {mid}
    while (src := (r.info.get("source") or {}).get("media_id")) and src not in seen:
        seen.add(src)
        try: r = media.get(src)
        except AppError: break
    return r


def text(doc: dict, audio_name: str, start: int, end: int, tm, track_ids=None, holder: str | None = None) -> str:
    packs, mids = used(doc, start, end, tm, track_ids); now = datetime.datetime.now(JST); need, free, own, voices, files, recs, lost = [], [], [], {}, {}, {}, 0
    for i in packs:
        try: d = instruments.get_pack(i)
        except AppError: files[f"音源 {line(i)}"] = "情報が見つかりません"; continue
        L, m = d["license"], d.get("manifest") or {}
        if d["kind"] != "sampled": own.append(d["name_ja"]); continue
        row = [f"・{d['name_ja']}({d['name']})", f"    作者: {L['author']}", f"    ライセンス: {L['name']}{' ' + L['url'] if L['url'] else ''}"]
        if m.get("page"): row.append(f"    配布元: {m['page']}")
        if m.get("changes"): row.append(f"    加えた変更: {' / '.join(m['changes'])}")
        (need if L["attribution_required"] else free).append("\n".join(row))
    for i in mids:
        try: r = origin(i)
        except AppError: lost += 1; continue
        if v := r.info.get("vocal"): voices[v.get("credit") or f"{line(r.name)}: クレジットの書き方を記録していません。声の利用規約を確認してください"] = 1
        elif r.info.get("practice") and (c := r.info.get("credit")):
            row = "\n".join([f"・{line(r.name)}", f"    出典: {c['title']}", f"    作者: {c['author']}", f"    ライセンス: {c['license']} {c['license_url']}", f"    配布元: {c['url']}", f"    加えた変更: {c['changes']}"])
            if row not in need: need.append(row)
        elif r.info.get("practice"): own.append(f"{line(r.name)}(練習用の素材)")
        elif r.kind == "recording": recs[line(r.name)] = 1
        else: files[line(r.name)] = "動画から取り込んだ音" if r.info.get("has_video") else "取り込んだ音声" if r.original else "アプリ内でまとめた素材(元の素材の記録なし)"
    h = line(holder or ""); out = [f"{line(doc['name'])} 著作権・クレジット情報", "", f"音声ファイル: {audio_name}", f"書き出し日: {now:%Y-%m-%d}", f"制作ソフト: {SOFTWARE}", "", "■ 著作権者", f"© {now.year} {h}" if h else "(未記入。書き出し画面の「著作権者」に入れると、ここに載ります)"]
    sec = lambda title, rows, note="": rows and out.extend(["", f"■ {title}", *([note] if note else []), *rows])
    sec("公開する時に表示が必要なクレジット", [f"・{v}" for v in voices] + need)
    if voices: out.append("  ※歌声は、声ごとの利用規約にも従ってください。")
    sec("権利の確認が必要な素材", [f"・{k}({v})" for k, v in files.items()] + ([f"・見つからない素材 {lost}件"] if lost else []), "作者や利用条件が記録されていません。自作でない場合は、入手元の条件を確認してください。")
    sec("アプリ内で録音した素材", [f"・{k}" for k in recs])
    sec("表示の義務がない録音音源", free)
    sec("アプリ内蔵の音源・素材", ["・" + "、".join(dict.fromkeys(own))] if own else [])
    if not (voices or need or files or lost or recs or free or own): out += ["", "この範囲で、権利の記録がある音源や素材は使っていません。"]
    return "\n".join([*out, "", "この一覧は、プロジェクトの記録から自動で作ったものです。曲(メロディや歌詞)そのものの権利は判定していません。", ""])
