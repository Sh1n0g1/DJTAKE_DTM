"""標準MIDIファイルの入出力(mido)。"""
import io

import mido

from ..config import PPQ
from ..errors import bad, not_found
from .projects import load, ordered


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


def import_commands(data: bytes, start=0, set_tempo=False) -> list[dict]:
    try: f = mido.MidiFile(file=io.BytesIO(data))
    except Exception as e: raise bad(f"MIDIファイルを読めません: {type(e).__name__}")
    if f.ticks_per_beat <= 0: raise bad("SMPTE形式のMIDIには対応していません")
    k = PPQ / f.ticks_per_beat; cmds = []; tempo = []
    for tr in f.tracks:
        t, name, on, notes, words = 0, "MIDI", {}, {}, {}
        for m in tr:
            t += m.time
            if m.type == "track_name": name = text(m.name)[:80] or name
            elif m.type == "lyrics": words[round(t * k)] = text(m.text).strip(" \r\n\t/\\")[:40]
            elif m.type == "set_tempo": tempo.append((round(t * k), mido.tempo2bpm(m.tempo)))
            elif m.type == "note_on" and m.velocity: on.setdefault((m.channel, m.note), []).append((t, m.velocity))
            elif m.type in ("note_off", "note_on") and on.get((m.channel, m.note)): s, v = on[(m.channel, m.note)].pop(0); notes.setdefault(m.channel, []).append({"pitch": m.note, "start": round(s * k), "duration": max(1, round((t - s) * k)), "velocity": v})
        for ns in notes.values():  # 同じ位置に音が重なっていたら、一番高い音の歌詞とみなす
            top = {}
            for n in ns:
                if words.get(n["start"]) and n["pitch"] > top.get(n["start"], {"pitch": -1})["pitch"]: top[n["start"]] = n
            for s, n in top.items(): n["lyric"] = words[s]
        for ch, ns in notes.items():
            i = len(cmds); end = max(n["start"] + n["duration"] for n in ns)
            cmds += [{"type": "create_track", "parameters": {"type": "instrument", "name": name, "instrument": {"type": "drumkit"} if ch == 9 else {"type": "synth", "preset": "Electric Keys"}}}, {"type": "create_midi_clip", "parameters": {"track_id": f"${i}.track_id", "start": start, "length": -(-end // 3840) * 3840, "name": name, "notes": ns}}]
    if not cmds: raise bad("ノートが含まれていません")
    if set_tempo: cmds += [{"type": "set_tempo", "parameters": {"tick": a, "bpm": min(400, max(20, b))}} for a, b in tempo]
    return cmds
