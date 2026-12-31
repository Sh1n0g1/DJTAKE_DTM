"""標準MIDIファイルの入出力(mido)。"""
import io
import math
import re
from bisect import bisect_right
from collections import Counter

import mido

from ..config import PPQ
from ..errors import bad, not_found
from .commands import MIN_BPM, SPEC
from .projects import load, ordered

HOLD, REVERB = 120, .35   # なめらかにつなぐ間隔の上限(tick)と、MIDIの残響量127にあたる響きの量


def text(s: str) -> str:
    """midoがlatin-1として読んだ文字列を、UTF-8、Shift_JISの順に読み直す。"""
    b = s.encode("latin-1", "replace")
    for enc in ("utf-8", "cp932"):
        try: return b.decode(enc)
        except UnicodeDecodeError: pass
    return s


def export(pid: str, track_id: str | None = None) -> bytes:
    """歌詞は、音符と同じ位置の、音符より前に置く歌詞イベント(UTF-8)にする。歌声合成ソフトがこの形で読む。"""
    _, d = load(pid); f = mido.MidiFile(ticks_per_beat=PPQ, charset="utf-8")
    if track_id and track_id not in d["tracks"]: raise not_found("トラック", track_id)
    meta = [(t["tick"], mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(t["bpm"]))) for t in d["tempo_map"]]
    meta += [(t["tick"], mido.MetaMessage("time_signature", numerator=t["num"], denominator=t["den"])) for t in d["time_signatures"]] + [(m["tick"], mido.MetaMessage("marker", text=m["name"])) for m in d["markers"].values()]
    def add(ev, name):
        tr = mido.MidiTrack(); f.tracks.append(tr); tr.append(mido.MetaMessage("track_name", name=name)); last = 0
        for t, m in sorted(ev, key=lambda x: (x[0], getattr(x[1], "type", "") != "note_off")): t = round(t); tr.append(m.copy(time=t - last)); last = t
    add(meta, d["name"]); ch = 0
    for i, t in ordered(d["tracks"]):
        if track_id and i != track_id: continue
        ev, rest = [], []; drum = (t["instrument"] or {}).get("type") == "drumkit"; c = 9 if drum else ch
        for k in d["clips"].values():
            if k["track_id"] != i or k["type"] != "midi" or k["muted"]: continue
            for n in k["notes"].values():
                if n["start"] < k["length"]: ev += [*([(k["start"] + n["start"], mido.MetaMessage("lyrics", text=n["lyric"]))] if n.get("lyric") else []), (k["start"] + n["start"], mido.Message("note_on", note=n["pitch"], velocity=n["velocity"], channel=c)), (k["start"] + min(k["length"], n["start"] + n["duration"]), mido.Message("note_off", note=n["pitch"], channel=c))]
            for cc, pts in k["cc"].items():
                if cc == "bend":  # アプリと同じく、ベンドはクリップの中だけで効かせる
                    pts = [p for p in pts if p["tick"] < k["length"]]
                    if pts: rest.append((k["start"] + k["length"], mido.Message("pitchwheel", pitch=0, channel=c)))
                for p in pts: ev.append((k["start"] + p["tick"], mido.Message("pitchwheel", pitch=max(-8192, min(8191, round(p["value"] / 2 * 8192))), channel=c) if cc == "bend" else mido.Message("control_change", control=int(cc), value=round(p["value"]), channel=c)))
        if ev:
            add(rest + ev, t["name"])
            if not drum: ch = (ch + 1) % 16; ch += ch == 9
    b = io.BytesIO(); f.save(file=b); return b.getvalue()


CC_IMPORT = {"64": 0, "1": 0, "11": 127, "74": 64, "bend": 0}   # クリップに残すCCと、何も指定が無い時の値
NAMELESS = re.compile(r"\s*((midi|track|トラック|staff|part)[\s_#-]*\d*|\d+)?\s*", re.I)


def _curve(ev: list[tuple[int, float]], tol: float) -> list[dict]:
    """MIDIの階段状の値を、直線でつなぐ点に直す。間が空く所は直前の値を保つ点を足し、直線に乗る点は省く(誤差は tol まで)。"""
    raw: list[tuple[int, float]] = []; seen = 0
    for t, v in ev:
        if raw and t == raw[-1][0]: raw[-1] = (t, v)
        else:
            if raw and v != raw[-1][1] and t - raw[-1][0] > 1:
                hold = max(seen, raw[-1][0]) if t - max(seen, raw[-1][0]) <= HOLD else t - 1
                if hold > raw[-1][0]: raw.append((hold, raw[-1][1]))
            if not raw or v != raw[-1][1]: raw.append((t, v))
        seen = t
    while True:
        out, a, lo, hi, prev = raw[:1], raw[0] if raw else None, -float("inf"), float("inf"), None
        for p in raw[1:]:
            d = p[0] - a[0]; k = (p[1] - a[1]) / d
            if prev and not lo <= k <= hi: out.append(prev); a, lo, hi, d = prev, -float("inf"), float("inf"), p[0] - prev[0]
            lo, hi, prev = max(lo, (p[1] - tol - a[1]) / d), min(hi, (p[1] + tol - a[1]) / d), p
        if prev: out.append(prev)
        if len(out) <= 20000: return [{"tick": t, "value": round(v, 4)} for t, v in out]
        tol *= 2


def _read(f, k):
    """チャンネルの状態は、どのトラックに書かれていても効く。同じ種類の指定が自分のトラックにある時は、そちらを優先する。"""
    parts, chans, tempo, sigs, marks = [], {}, [], [], []
    for n, tr in enumerate(f.tracks):
        t, name, port, on, notes, words, ctl = 0, "", 0, {}, {}, {}, {}
        for m in tr:
            t += m.time; at = round(t * k)
            if m.type == "track_name": name = text(m.name).strip()[:80] or name
            elif m.type == "midi_port": port = m.port
            elif m.type == "lyrics": words[at] = text(m.text).strip(" \r\n\t/\\")[:40]
            elif m.type == "set_tempo": tempo.append((at, mido.tempo2bpm(m.tempo)))
            elif m.type == "time_signature": sigs.append((at, m.numerator, m.denominator))
            elif m.type == "marker": marks.append((at, text(m.text).strip()[:100]))
            elif m.type == "note_on" and m.velocity: on.setdefault((m.channel, m.note), []).append((at, m.velocity))
            elif m.type in ("note_off", "note_on") and on.get((m.channel, m.note)): s, v = on[(m.channel, m.note)].pop(0); notes.setdefault(m.channel, []).append({"pitch": m.note, "start": s, "duration": max(1, at - s), "velocity": v})
            elif m.type in ("program_change", "control_change", "pitchwheel"):
                key, v = ("program", m.program) if m.type == "program_change" else ("bend", m.pitch) if m.type == "pitchwheel" else (str(m.control), m.value)
                if key == "121":   # コントローラーを初めの値に戻す
                    for c, r in CC_IMPORT.items():
                        if c != "74": ctl.setdefault((m.channel, c), []).append((at, r))
                else:
                    ctl.setdefault((m.channel, key), []).append((at, v))
                    if key in ("98", "99", "100", "101", "6", "38"): ctl.setdefault((m.channel, "rpn"), []).append((at, (int(key), v)))
        for (ch, key), ev in ctl.items(): chans.setdefault((port, ch, key), []).extend(ev)
        # 同じ位置に音が重なっていたら、一番高い音の歌詞とみなす
        for ns in notes.values():
            top = {}
            for x in ns:
                if words.get(x["start"]) and x["pitch"] > top.get(x["start"], {"pitch": -1})["pitch"]: top[x["start"]] = x
            for s, x in top.items(): x["lyric"] = words[s]
        parts += [(name, port, ch, ns, ctl) for ch, ns in notes.items()]
    for ev in chans.values(): ev.sort(key=lambda x: x[0])
    return [(name, ch, ns, lambda key, c=ctl, p=port, h=ch: c.get((h, key)) or chans.get((p, h, key)) or []) for name, port, ch, ns, ctl in parts], tempo, sigs, marks


def _bends(ev, rpn):
    """ピッチベンドを半音にする。幅はRPN 0で決まり、指定が無ければ±2半音。"""
    out, sel, semi, cent, width = [], [127, 127], 2, 0, [(-1, 2.0)]
    for t, (c, v) in rpn:
        if c in (98, 99): sel = [127, 127]
        elif c == 101: sel[0] = v
        elif c == 100: sel[1] = v
        elif sel == [0, 0]:
            if c == 6: semi = v
            else: cent = v
            width.append((t, semi + cent / 100))
    i = 0
    for t, v in ev:
        while i + 1 < len(width) and width[i + 1][0] <= t: i += 1
        out.append((t, max(-24.0, min(24.0, v / 8192 * width[i][1]))))
    return out


def _choose(cands: list[str], pitches: dict[int, int]) -> tuple[str, int, str | None]:
    """候補から、導入済みで全部の音が出るものを選ぶ。(音源, 出ない音の数, 未導入で見送った最初の候補)"""
    from . import instruments
    total, skipped, partial = sum(pitches.values()), None, None
    for c in [*cands, "synth:Electric Keys"]:
        if c.startswith("synth:"): lost = 0
        else:
            if instruments.status(c)["status"] != "ready": skipped = skipped or c; continue
            lo, hi = instruments.get_pack(c).get("range") or (0, 127); lost = sum(n for p, n in pitches.items() if not lo <= p <= hi)
        if not lost: return (*partial, skipped) if partial and c.startswith("synth:") else (c, 0, skipped)
        if lost <= total * .02 and (not partial or lost < partial[1]): partial = c, lost   # 出ない音がわずかなら、シンセより録音音源を選ぶ
    raise AssertionError


def _label(i: str) -> tuple[str, str]:
    from . import instruments
    if i == "kit": return "Drum Kit", "内蔵ドラムキット"
    if i.startswith("synth:"): return i[6:], i[6:]
    d = instruments.get_pack(i); return d["name"], d["name_ja"]


def _db(v): return max(-96.0, 40 * math.log10(v / 127)) if v else -96.0
def _pan(v): return max(-1.0, (v - 64) / 63)


def _kit_notes(pick: str) -> set[int]:
    from . import instruments
    return {int(x) for x in SPEC["drumkit"]} if pick == "kit" else {x["note"] for x in instruments.get_pack(pick)["pads"]}


def import_commands(data: bytes, start=0, set_tempo=False) -> tuple[list[dict], dict]:
    """MIDIを、トラック・チャンネル・音色ごとのトラックにするコマンドと、何をどう割り当てたかの報告を返す。"""
    from . import gm, instruments
    try: f = mido.MidiFile(file=io.BytesIO(data))
    except Exception as e: raise bad(f"MIDIファイルを読めません: {type(e).__name__}")
    if f.ticks_per_beat <= 0: raise bad("SMPTE形式のMIDIには対応していません")
    start = round(start); parts, tempo, sigs, marks = _read(f, PPQ / f.ticks_per_beat); cmds, rows = [], []
    for name, ch, notes, ctl in parts:
        prog, bank = ctl("program"), ctl("0"); at = [t for t, _ in prog]; groups: dict[int | None, list] = {}
        drums = ch == 9 or any(v in (120, 127) for _, v in bank)
        for n in notes:   # 途中で音色が変わるなら、音色ごとのトラックに分ける。音より後に初めて指定された時は、その音色とみなす
            i = bisect_right(at, n["start"]) - 1; groups.setdefault(prog[max(i, 0)][1] if prog else None, []).append(n)
        split = []
        if drums and instruments.status(gm.PERCUSSION)["status"] == "ready":   # キットに無い打楽器は、パーカッションのトラックに分ける
            extra = {x["note"] for x in instruments.get_pack(gm.PERCUSSION)["pads"]}
            for p, ns in groups.items():
                pick = next((x for x in (gm.DRUMS_EL if p in gm.ELECTRIC else gm.DRUMS) if x == "kit" or instruments.status(x)["status"] == "ready")); kit = _kit_notes(pick); more = [n for n in ns if n["pitch"] in extra - kit]
                split += [(p, part, q) for part, q in (([n for n in ns if n["pitch"] not in extra - kit], False), (more, True)) if part]
        for p, ns, perc in split or [(p, ns, False) for p, ns in groups.items()]:
            count = Counter(n["pitch"] for n in ns); swapped = lost = 0; missed = None
            if drums:
                en, ja, level = ("Percussion", "パーカッション", "exact") if perc else ("Drums", "ドラム", "exact")
                for pick in [gm.PERCUSSION] if perc else gm.DRUMS_EL if p in gm.ELECTRIC else gm.DRUMS:
                    if pick == "kit" or instruments.status(pick)["status"] == "ready": break
                    missed = missed or pick
                have = _kit_notes(pick); to = {x: gm.drum(x, have) for x in count}
                swapped, lost = sum(c for x, c in count.items() if to[x] not in (None, x)), sum(c for x, c in count.items() if to[x] is None); ns = [{**n, "pitch": n["pitch"] if to[n["pitch"]] is None else to[n["pitch"]]} for n in ns]
            else:
                en, ja, level, cands = gm.GM[p or 0]; pick, lost, missed = _choose(cands, count)
                if level == "exact" and pick != cands[0]: level = "near"
                if p is None: level = "none"
            title = ja if NAMELESS.fullmatch(name) else f"{name} ({ja})"[:100] if len(groups) > 1 or perc else name; first = min(n["start"] for n in ns)
            def initial(key, rest):
                ev = ctl(key); v = [x for t, x in ev if t <= first]; return v[-1] if v else ev[0][1] if ev and ev[0][0] - first <= 240 else rest   # 音の直後に書かれた指定は、その音のためのもの
            i = len(cmds); trk, clp = f"${i}.track_id", f"${i + 1}.clip_id"; end = -(-max(n["start"] + n["duration"] for n in ns) // 3840) * 3840; vol, pan, wet = initial("7", 100 if ctl("7") else None), initial("10", 64), initial("91", None)
            spec = {"type": "drumkit"} if pick == "kit" else {"type": "synth", "preset": pick[6:] if pick.startswith("synth:") else "Electric Keys"}
            cmds += [{"type": "create_track", "parameters": {"type": "instrument", "name": title, "instrument": spec, "volume_db": 0 if vol is None else round(_db(vol), 2), "pan": round(_pan(pan), 3)}},
                     {"type": "create_midi_clip", "parameters": {"track_id": trk, "start": start, "length": end, "name": title, "notes": ns}}]
            pack = pick != "kit" and not pick.startswith("synth:"); send = pack and "reverb_send" in instruments.get_pack(pick)["params"]
            if pack: cmds.append({"type": "load_instrument", "parameters": {"instrument_id": pick, "track_id": trk, "params": {"reverb_send": round(wet / 127 * REVERB, 3)} if send and wet is not None else {}}})
            if wet and not send: cmds.append({"type": "add_effect", "parameters": {"track_id": trk, "type": "reverb", "mix": round(wet / 127 * REVERB, 3)}})
            for c, rest in CC_IMPORT.items():
                ev = _bends(ctl("bend"), ctl("rpn")) if c == "bend" else ctl(c); pts = _curve([(0, rest), *((t, v) for t, v in ev if t < end)], .01 if c == "bend" else .75) if ev else []
                if any(x["value"] != rest for x in pts): cmds.append({"type": "set_cc", "parameters": {"clip_id": clp, "controller": c, "points": pts}})
            for c, param, conv in (("7", "volume", _db), ("10", "pan", _pan)):   # 途中で動く音量と左右は、オートメーションにする
                ev = ctl(c); base = vol if c == "7" else pan
                if len({v for t, v in ev if first < t < end} | {base}) > 1 and ev: cmds.append({"type": "set_automation", "parameters": {"track_id": trk, "param": param, "points": [{"tick": start + x["tick"], "value": round(max(-96.0, min(12.0, x["value"])), 3)} for x in _curve([(0, conv(base)), *((t, conv(v)) for t, v in ev if first < t < end)], .1 if c == "7" else .01)]}})
            a, b = _label(pick); m = missed and _label(missed)
            rows.append({"index": i, "name": title, "channel": ch + 1, "program": None if p is None else p + 1, "gm": en, "gm_ja": ja, "level": level, "instrument": a, "instrument_ja": b, "notes": len(ns), "silent": lost, "replaced": swapped, "not_installed": m and m[0], "not_installed_ja": m and m[1]})
    if not cmds: raise bad("ノートが含まれていません")
    names = Counter(r["name"] for r in rows); nth = Counter()
    for r in rows:   # 同じ名前のトラックが並ぶ時は、番号で見分けられるようにする
        if names[r["name"]] > 1: x = r["name"]; nth[x] += 1; r["name"] = f"{x[:94]} {nth[x]}"; [cmds[r["index"] + k]["parameters"].update(name=r["name"]) for k in (0, 1)]
    slow = 0
    if set_tempo:
        last = None
        for a, b in sorted(dict(tempo).items()):
            v = min(400.0, max(float(MIN_BPM), b)); slow += v != b
            if v != last: cmds.append({"type": "set_tempo", "parameters": {"tick": start + a, "bpm": v}})
            last = v
        cmds += [{"type": "set_time_signature", "parameters": {"tick": start + a, "numerator": n, "denominator": d}} for a, (n, d) in sorted({a: (n, d) for a, n, d in sigs}.items()) if 1 <= n <= 32 and d in (1, 2, 4, 8, 16, 32)]
        cmds += [{"type": "add_marker", "parameters": {"tick": start + a, "name": x}} for a, x in marks[:500] if x]
    return cmds, {"tracks": rows, "tempo_limited": slow}
