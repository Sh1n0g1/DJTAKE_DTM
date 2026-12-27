"""compose.json(作曲講座「自分の8小節を作ろう」の見本・仮の伴奏・コード表)を生成する。直す時はこのファイルを編集して `python shared/gen_compose.py` を実行。

- CHORDS: ハ長調の7つの三和音
- PARTS: 見本の聴き比べと仮の伴奏で使うノート。全てこの講座のために作った独自の練習用データ
- LESSONS: 各回で聴く小節数、最初に開くパート、仮の伴奏、見本
本文・課題・ヒントは frontend/src/compose/ にある。
"""
import json
import pathlib

from gen_course import BAR, HAT, KICK, SNARE, N, P, bars_of, beat, hat, hits, kick, low, snare, soft, take

CHORDS = {n: {"degree": d, "root": r, "tones": [p % 12 for p in ps], "basic": ps} for n, d, r, ps in [
    ("C", "I", 0, [60, 64, 67]), ("Dm", "ii", 2, [62, 65, 69]), ("Em", "iii", 4, [64, 67, 71]), ("F", "IV", 5, [65, 69, 72]),
    ("G", "V", 7, [67, 71, 74]), ("Am", "vi", 9, [69, 72, 76]), ("Bdim", "vii°", 11, [71, 74, 77])]}
NEAR = {"C": [60, 64, 67], "F": [60, 65, 69], "G": [59, 62, 67], "Am": [60, 64, 69], "Dm": [62, 65, 69]}
INSTRUMENTS = {  # Piko Pikoは初期設定だと音がすぐ消えるので、長さの違いが分かるように伸ばしてある
    "chords": {"name": "コード", "id": "kawaii.keys", "volume": -7, "color": "#58A6FF", "params": {"decay_ms": 3200}}, "melody": {"name": "メロディー", "id": "chip.pico", "volume": -11, "color": "#E57AA8", "params": {"decay_ms": 900, "sustain": .6, "release_ms": 90}},
    "drums": {"name": "ドラム", "id": "drums.pop", "volume": -8, "color": "#E8B04B", "params": {}}, "bass": {"name": "ベース", "id": "future.sub", "volume": -8, "color": "#66BB6A", "params": {"warmth": 8, "glide_ms": 0}},
}
PROG = "C F G Am C Dm G C".split()
prog = lambda names, table=None: [N(p, b * BAR, BAR - 120, 84) for b, c in enumerate(names) for p in (table[c] if table else CHORDS[c]["basic"])]
mel = lambda bar, *ns: [N(p, bar * BAR + s, d, 100) for p, s, d in ns]
# 仮のメロディー。1小節目の形を、コードに合わせて高さだけ動かす
shape = lambda b, a, top, end: mel(b, (a, 0, 420), (a, 480, 420), (top, 1440, 420), (end, 1920, 1440))
tune = shape(0, 76, 79, 76) + shape(1, 77, 81, 77) + shape(2, 74, 79, 74) + shape(3, 72, 76, 72) + shape(4, 76, 79, 76) + shape(5, 77, 81, 77) + shape(6, 74, 79, 71) + mel(7, (72, 0, 2880))
roots = lambda names, form: [N(low(CHORDS[c]["root"]) + o, b * BAR + s, d, 100) for b, c in enumerate(names) for s, d, o in form]
four = hits(KICK, (0, 2, 4, 6), 110) + snare + hat
half = kick + hits(SNARE, (4,), 104) + hat
fill = kick + hits(SNARE, (2,), 104) + hits(HAT, range(6), 84, 100) + [N(p, 2880 + i * 240, 200, v) for i, (p, v) in enumerate(((50, 100), (50, 92), (48, 104), (45, 110)))]
thin = [n for n in beat if n["pitch"] != HAT or n["start"] % 1920 == 0]
rhythm = [(72, 0, 420), (72, 480, 420), (72, 1440, 420)]
PARTS = {
    "g_chords": P("chords", prog(PROG, NEAR)), "g_melody": P("melody", tune), "g_drums": P("drums", bars_of(beat, 0, 8)), "g_bass": P("bass", roots(PROG, [(0, 3600, 0)])),
    "m_same": P("melody", mel(0, *((72, i * 960, 480) for i in range(4)))), "m_drop": P("melody", mel(0, *((72, i * 960, 480) for i in (0, 2, 3)))), "m_high": P("melody", mel(0, *((76 if i == 1 else 72, i * 960, 480) for i in range(4)))),
    "c_c": P("chords", prog(["C"])), "c_cm": P("chords", [N(p, 0, BAR - 120, 84) for p in (60, 63, 67)]), "c_am": P("chords", [N(p, 0, BAR - 120, 84) for p in (57, 60, 64)]),
    "p_home": P("chords", prog("C F G C".split())), "p_on": P("chords", prog("C F G Am".split())), "p_dm": P("chords", prog("C Dm G C".split())), "p_near": P("chords", prog("C F G C".split(), NEAR)),
    "r_long": P("melody", mel(0, *rhythm, (72, 1920, 1800)) + mel(1, *rhythm, (76, 1920, 1800))), "r_short": P("melody", mel(0, *rhythm, (72, 1920, 200)) + mel(1, *rhythm, (76, 1920, 200))),
    "h_e": P("melody", mel(0, (76, 0, 3600))), "h_f": P("melody", mel(0, (77, 0, 3600))), "h_fe": P("melody", mel(0, (77, 0, 960), (76, 960, 2640))), "h_pass": P("melody", mel(0, (72, 0, 960), (74, 960, 480), (76, 1440, 2160))),
    "q_same": P("melody", shape(0, 76, 79, 76) + shape(1, 77, 81, 77) + shape(2, 76, 79, 76) + shape(3, 77, 81, 77)), "q_last": P("melody", shape(0, 76, 79, 76) + shape(1, 77, 81, 77) + shape(2, 76, 79, 76) + shape(3, 77, 81, 72)),
    "q_leap": P("melody", shape(0, 76, 79, 76) + shape(1, 77, 81, 77) + shape(2, 76, 84, 83) + shape(3, 77, 81, 72)), "q_chords": P("chords", prog("C F C F".split(), NEAR)),
    "d_beat": P("drums", bars_of(beat, 0, 4)), "d_four": P("drums", bars_of(four, 0, 4)), "d_half": P("drums", bars_of(half, 0, 4)), "d_soft": P("drums", bars_of(kick + snare + soft, 0, 4)), "d_fill": P("drums", bars_of(kick + snare + soft, 0, 3) + bars_of(fill, 3, 4)),
    "b_head": P("bass", roots(PROG[:4], [(0, 3600, 0)])), "b_kick": P("bass", roots(PROG[:4], [(0, 1800, 0), (1920, 1800, 0)])), "b_off": P("bass", roots(PROG[:4], [(0, 1440, 0), (2400, 1320, 0)])), "b_cut": P("bass", roots(PROG[:4], [(0, 1440, 0), (2400, 600, 0)])),
    "x_thin": P("drums", bars_of(thin, 0, 4) + bars_of(beat, 4, 8)), "x_open": P("chords", prog("C F G Am C Dm F G".split(), NEAR)), "x_openbass": P("bass", roots("C F G Am C Dm F G".split(), [(0, 3600, 0)])), "x_openmel": P("melody", [n for n in tune if n["start"] < 6 * BAR] + shape(6, 77, 81, 77) + mel(7, (74, 0, 1920))),
}
L = lambda title, bars, part, ghosts, *takes: {"title": title, "bars": bars, "part": part, "ghosts": ghosts.split(), "takes": list(takes)}
LESSONS = {
    "01": L("音の高さと時間を分けて考える", 1, "melody", "", take("same", "同じ高さで4拍", "m_same"), take("drop", "2拍目を消す", "m_drop"), take("high", "2拍目だけ高く", "m_high")),
    "02": L("コードを自分で組み立てる", 1, "chords", "", take("c", "コード C", "c_c"), take("cm", "コード Cm", "c_cm"), take("am", "コード Am", "c_am")),
    "03": L("コード進行に行き先を作る", 4, "chords", "", take("home", "C → F → G → C", "p_home"), take("on", "C → F → G → Am", "p_on"), take("dm", "C → Dm → G → C", "p_dm"), take("near", "近くの鍵盤へ(転回形)", "p_near")),
    "04": L("メロディーはリズムから作れる", 2, "melody", "chords", take("long", "最後の音を伸ばす", "r_long"), take("short", "最後の音を短く", "r_short")),
    "05": L("コードに合う音を探す", 2, "melody", "chords", take("e", "Cの上でミを伸ばす", "c_c", "h_e"), take("f", "Cの上でファを伸ばす", "c_c", "h_f"), take("fe", "ファからミへ", "c_c", "h_fe"), take("pass", "ド・レ・ミ(経過音)", "c_c", "h_pass")),
    "06": L("覚えやすい4小節にする", 4, "melody", "chords drums", take("same", "2小節をそのまま繰り返す", "q_chords", "q_same"), take("last", "最後の音だけ変える", "q_chords", "q_last"), take("leap", "大きく跳んで、一つ戻る", "q_chords", "q_leap")),
    "07": L("ドラムで曲の歩き方を決める", 4, "drums", "chords melody", take("beat", "基本の8ビート", "d_beat"), take("four", "四つ打ち", "d_four"), take("half", "ハーフタイム", "d_half"), take("soft", "裏のハットを弱く", "d_soft"), take("fill", "4小節目にフィル", "d_fill")),
    "08": L("ベースでコードとドラムをつなぐ", 4, "bass", "chords drums", *(take(i, n, "g_chords", "g_drums", p) for i, n, p in (("head", "小節の頭に根音", "b_head"), ("kick", "キックと同時に弾き直す", "b_kick"), ("off", "2回目を裏へ", "b_off"), ("cut", "次の小節の前で切る", "b_cut")))),
    "09": L("4小節を8小節に広げる", 8, "melody", "chords melody drums bass", take("flat", "変化なし", "g_chords", "g_melody", "g_drums", "g_bass"), take("thin", "前半のハットを減らす", "g_chords", "g_melody", "x_thin", "g_bass"), take("open", "Gで止めてループ", "x_open", "x_openmel", "g_drums", "x_openbass")),
    "10": L("自分の曲を仕上げる", 8, "chords", "", take("full", "練習用の8小節", "g_chords", "g_melody", "g_drums", "g_bass")),
}

if __name__ == "__main__":
    assert {p for l in LESSONS.values() for t in l["takes"] for p in t["parts"]} | {"g_" + g for l in LESSONS.values() for g in l["ghosts"]} == set(PARTS) and all(set(l["ghosts"]) <= set(INSTRUMENTS) for l in LESSONS.values())
    out = {"version": 1, "bpm": 100, "bars": 8, "chords": CHORDS, "instruments": INSTRUMENTS, "real": {}, "parts": PARTS, "lessons": LESSONS}
    s = json.dumps(out, ensure_ascii=False, separators=(",", ":")); pathlib.Path(__file__).with_name("compose.json").write_text(s + "\n", encoding="utf-8", newline="\n"); print(len(LESSONS), "lessons,", len(PARTS), "parts,", len(s), "bytes")
