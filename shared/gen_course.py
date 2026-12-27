"""course.json(音楽制作講座の楽譜・和声・見本・練習の初期状態)を生成する。直す時はこのファイルを編集して `python shared/gen_course.py` を実行。

- SCORE: 底本から読み取った原曲。3つの声部の音高・発音位置・保持時間をそのまま持つ
- PARTS: 試聴と初期状態で使う、トラック単位のノート。bach以外は全て「講座用アレンジ」
- LESSONS: 各回の小節数、学習者の初期状態(tracks)、試聴の差分(takes)
本文・問い・判定・ヒントは frontend/src/course/ にある。
"""
import json
import pathlib

Q, BAR, E = 960, 3840, 480
N = lambda p, s, d, v=96: {"pitch": p, "start": s, "duration": d, "velocity": v}

SOURCE = {
    "title": "平均律クラヴィーア曲集 第1巻 第1番 ハ長調 前奏曲", "composer": "J.S.バッハ", "work": "BWV 846", "bars": "第1〜8小節(フーガは含まない)",
    "edition": "Bach-Gesellschaft Ausgabe 第14巻", "editor": "Franz Kroll", "publisher": "Leipzig, Breitkopf und Härtel, 1866年", "plate": "B.W. XIV", "page": 3,
    "imslp": "IMSLP #02206 (Public Domain)", "imslp_url": "https://imslp.org/wiki/Prelude_and_Fugue_in_C_major%2C_BWV_846_%28Bach%2C_Johann_Sebastian%29",
    "checked": {"bars": [1, 2, 3, 4, 5, 6, 7, 8], "date": "2026-12-26", "copy": "同じ版の複写(Internet Archive「Bach-Gesellschaft Ausgabe」BGA Band 14、3ページ、版面番号 B.W. XIV.)", "copy_url": "https://archive.org/details/bach-gesellschaft-ausgabe",
                "method": "版面の画像を拡大し、3つの声部の音高・発音位置・保持時間を1小節ずつ目で照合した。IMSLPのPDFそのものは、自動取得が禁止されているため開いていない。"},
    "arrangement": "ドラム、ベース、リフ、コード練習、終止部は、この講座のために作った「講座用アレンジ」です。", "tempo_note": "♩=96は練習用の設定です。底本に速度の指定はありません。",
}

# ---- 原曲。1小節を2回に分けて同じ形を繰り返す: 低声=2分音符、内声=16分休符+付点8分(タイ)+4分、上声=8分休符+16分音符6つ ----
MEASURES = [(60, 64, (67, 72, 76)), (60, 62, (69, 74, 77)), (59, 62, (67, 74, 77)), (60, 64, (67, 72, 76)), (60, 64, (69, 76, 81)), (60, 62, (66, 69, 74)), (59, 62, (67, 74, 79)), (59, 60, (64, 67, 72))]
S16 = 240
SCORE = [{"voice": v, **n} for b, (low, mid, up) in enumerate(MEASURES) for h in (0, 1920) for t in [b * BAR + h]
         for v, n in [("bass", N(low, t, 1920, 84)), ("tenor", N(mid, t + S16, 1680, 76))] + [("upper", N(up[i % 3], t + E + i * S16, S16, (78, 72, 80, 70, 70, 74)[i])) for i in range(6)]]
bare = lambda ns: [{k: x[k] for k in ("pitch", "start", "duration", "velocity")} for x in ns]
# 教材用の和声分析。斜線の右は実際の最低音
HARMONY = [{"name": n, "root": r, "tones": t, "low": m[0]} for (n, r, t), m in zip([("C", 0, [0, 4, 7]), ("Dm7/C", 2, [2, 5, 9, 0]), ("G7/B", 7, [7, 11, 2, 5]), ("C", 0, [0, 4, 7]), ("Am/C", 9, [9, 0, 4]), ("D7/C", 2, [2, 6, 9, 0]), ("G/B", 7, [7, 11, 2]), ("Cmaj7/B", 0, [0, 4, 7, 11])], MEASURES)]

# ---- コード練習 ----
CHORDS = {"C": {"root": 0, "tones": [0, 4, 7], "basic": [60, 64, 67], "near": [60, 64, 67], "role": "出発点、戻ってくる場所"}, "F": {"root": 5, "tones": [5, 9, 0], "basic": [65, 69, 72], "near": [60, 65, 69], "role": "出発点から離れる"},
          "G": {"root": 7, "tones": [7, 11, 2], "basic": [67, 71, 74], "near": [59, 62, 67], "role": "Cに戻りたくなる響きを試す"}, "Am": {"root": 9, "tones": [9, 0, 4], "basic": [69, 72, 76], "near": [57, 60, 64], "role": "Cと2音を共有しながら色合いを変える"}}
chord = lambda ps, b, d=BAR - 120, v=84: [N(p, b * BAR, d, v) for p in ps]
prog = lambda names, how="basic": [n for b, c in enumerate(names) for n in chord(CHORDS[c][how], b)]
low = lambda pc: 36 + pc if pc <= 7 else 24 + pc  # ベースの音域(A1〜G2)

# ---- ドラム ----
KICK, SNARE, HAT, OPEN, RIM, CRASH, TOMS = 36, 38, 42, 46, 37, 57, (50, 48, 45)
hits = lambda p, steps, v=104, d=120: [N(p, s * E, d, v) for s in steps]
bars_of = lambda one, a, b: [{**n, "start": n["start"] + k * BAR} for k in range(a, b) for n in one]
kick, snare, hat = hits(KICK, (0, 4), 110), hits(SNARE, (2, 6), 104), hits(HAT, range(8), 84, 100)
soft = [{**n, "velocity": 84 if n["start"] % Q == 0 else 46} for n in hat]
beat, half = kick + snare + hat, kick + hits(SNARE, (4,), 104) + hat
fill_bar = kick + hits(SNARE, (2,), 104) + hits(HAT, range(6), 84, 100) + [N(p, 3 * Q + i * S16, 200, v) for i, (p, v) in enumerate(((50, 100), (50, 92), (48, 104), (45, 110)))]
late = hits(KICK, (0, 4, 5), 112) + hits(SNARE, (2, 6), 108) + hits(HAT, (0, 2, 4, 6), 96, 100) + hits(HAT, (1, 3, 5), 66, 100) + hits(OPEN, (7,), 88, 300)
lead = [n for n in late if not (n["pitch"] == HAT and n["start"] == 0)] + [N(CRASH, 0, 900, 104)]
drums8 = bars_of(beat, 0, 8)
drums_dev = bars_of(beat, 0, 3) + bars_of(fill_bar, 3, 4) + bars_of(lead, 4, 5) + bars_of(late, 5, 8)

# ---- ベースとリフ ----
bach_low = [low(h["low"] % 12) for h in HARMONY]
roots4 = [low(CHORDS[c]["root"]) for c in ("C", "F", "G", "C")]
line = lambda ps, shape, first=0: [N(p + o, (first + b) * BAR + s, d, 100) for b, p in enumerate(ps) for s, d, o in shape]
HEAD, TOGETHER, REPLY, SHORT = [(0, 1800, 0)], [(0, 1920, 0), (1920, 1920, 0)], [(0, 1440, 0), (2400, 1440, 0)], [(0, 480, 0), (2400, 480, 0)]
bass8 = line(bach_low, [(0, 1680, 0), (1920, 1680, 0)])
bass_dev = line(bach_low[:4], [(0, 1680, 0), (1920, 1680, 0)]) + line(bach_low[4:], [(0, 1200, 0), (1920, 420, 0), (2400, 780, 0), (3360, 360, 12)], 4)
riff_root = lambda pc: 48 + pc if pc <= 4 else 36 + pc
riff = [N(riff_root(h["root"]) + i, b * BAR + s, d, 92) for b, h in enumerate(HARMONY) if b >= 4 for s, d in ((0, 400), (1920, 400), (3360, 300)) for i in (0, 7)]
bach = bare(SCORE)
cadence = {"piano": [N(p, 0, BAR - 240, 80) for p in (48, 60, 64, 67, 72)], "bass": [N(36, 0, BAR - 240, 100)], "drums": [N(KICK, 0, 120, 112), N(CRASH, 0, 1800, 108)]}

INSTRUMENTS = {  # 音量は、同時に鳴らした時にピアノが埋もれないように決めた
    "piano": {"name": "ピアノ", "id": "kawaii.keys", "volume": -2, "color": "#58A6FF", "params": {}}, "drums": {"name": "ドラム", "id": "drums.pop", "volume": -8, "color": "#E8B04B", "params": {}},
    "bass": {"name": "ベース", "id": "future.sub", "volume": -8, "color": "#66BB6A", "params": {"warmth": 8, "glide_ms": 0}}, "chords": {"name": "コード", "id": "kawaii.keys", "volume": -5, "color": "#58A6FF", "params": {"decay_ms": 3200}},
    "riff": {"name": "リフ", "id": "hyper.bass", "volume": -15, "color": "#E57AA8", "params": {"mono": False, "drive_db": 14, "crunch": .4, "sub_level": .3, "tone": 4500, "glide_ms": 0}},
    "count": {"name": "拍の音", "id": "drums.pop", "volume": -10, "color": "#9CA6B5", "params": {}}, "bell": {"name": "シュガーベル", "id": "kawaii.bell", "volume": -8, "color": "#B79CF0", "params": {}},
    "saw": {"name": "クラウドスーパーソー", "id": "future.saw", "volume": -12, "color": "#58A6FF", "params": {"ducking": 0}}, "glitch": {"name": "グリッチの合いの手", "id": "hyper.glitch", "volume": -15, "color": "#E57AA8", "params": {}},
    "crunch": {"name": "クランチベース", "id": "hyper.bass", "volume": -12, "color": "#66BB6A", "params": {"drive_db": 10}},
}
# 導入済みなら選べる実録音源。標準の課題は内蔵音源だけで動く
REAL = {"piano": {"id": "piano.upright_kw", "name": "アップライトピアノ(実録)", "volume": -2}, "drums": {"id": "drums.muldjord", "name": "生ドラム MuldjordKit(実録)", "volume": -8}}
saw = [N(p, b * BAR, BAR - 120, 88) for b, (l, m, u) in enumerate(MEASURES) for p in sorted({m, *u})]
kawaii_drums = bars_of(hits(KICK, (0, 3, 5), 110) + hits(39, (4,), 104) + hits(HAT, range(8), 76, 100), 0, 8)
hyper_drums = bars_of(hits(KICK, (0, 3, 4), 114) + hits(SNARE, (2, 6), 108) + hits(HAT, range(8), 80, 100), 0, 8)
blips = [N(HARMONY[b]["tones"][1] + 84 - (12 if HARMONY[b]["tones"][1] > 6 else 0), b * BAR + s, 200, 88) for b in range(8) for s in ((3360,) if b % 2 == 0 else (1440, 3360))]
P = lambda track, notes, **params: {"track": track, "notes": sorted(notes, key=lambda n: (n["start"], n["pitch"])), **({"params": params} if params else {})}
PARTS = {
    "bach": P("piano", bach), "bach4": P("piano", [n for n in bach if n["start"] < 4 * BAR]), "bach_low4": P("piano", [n for n in bare([x for x in SCORE if x["voice"] == "bass"]) if n["start"] < 4 * BAR]),
    "block4": P("piano", [N(p, b * BAR + h, 1800, 76) for b, (l, m, u) in enumerate(MEASURES[:4]) for h in (0, 1920) for p in (l, m, *u)]), "low_roots": P("bass", line([low(h["root"]) for h in HARMONY[:4]], TOGETHER)), "low_actual": P("bass", line(bach_low[:4], TOGETHER)),
    "count_one": P("count", [N(KICK, b * BAR, 120, 112) for b in range(8)]), "count_all": P("count", [N(KICK if q == 0 else RIM, b * BAR + q * Q, 120, 112 if q == 0 else 88) for b in range(8) for q in range(4)]),
    "kick": P("drums", kick), "snare": P("drums", snare), "hat": P("drums", hat), "kick_snare": P("drums", kick + snare), "beat": P("drums", beat), "beat_soft": P("drums", kick + snare + soft), "no_kick": P("drums", snare + hat), "no_snare": P("drums", kick + hat), "half": P("drums", half),
    "split": P("chords", [N(60, 0, 900, 84), N(64, 960, 900, 84), N(67, 1920, 900, 84)] + [N(p, 2880, 900, 84) for p in (60, 64, 67)]), "triad_c": P("chords", chord((60, 64, 67), 0)), "triad_cm": P("chords", chord((60, 63, 67), 0)),
    "prog_c": P("chords", prog("C F G C".split())), "prog_am": P("chords", prog("C F G Am".split())), "prog_near": P("chords", prog("C F G C".split(), "near")), "beat4": P("drums", bars_of(beat, 0, 4)),
    "bass_head": P("bass", line(roots4, HEAD)), "bass_fifth": P("bass", line(roots4[:3], HEAD) + line(roots4[3:], [(0, 1800, 0), (1920, 1800, 7)], 3)), "bass_together": P("bass", line(roots4, TOGETHER)), "bass_reply": P("bass", line(roots4, REPLY)), "bass_short": P("bass", line(roots4, SHORT)),
    "drums8": P("drums", drums8), "bass8": P("bass", bass8), "drums_dev": P("drums", drums_dev), "bass_dev": P("bass", bass_dev), "riff": P("riff", riff),
    "k_bell": P("bell", bach), "k_saw": P("saw", saw), "k_saw_duck": P("saw", saw, ducking=.75), "k_drums": P("drums", kawaii_drums), "k_bass": P("bass", bass8),
    "h_piano": P("piano", bach), "h_glitch": P("glitch", blips), "h_bass": P("crunch", bass8), "h_bass_hard": P("crunch", bass8, drive_db=34), "h_drums": P("drums", hyper_drums),
}

take = lambda i, name, *parts: {"id": i, "name": name, "parts": list(parts)}
LESSONS = {
    "01": dict(title="どこで「1」に戻る？", bars=8, tracks={"piano": "bach", "count": "count_all"}, takes=[take("piano", "ピアノだけ", "bach"), take("one", "1拍目だけに印", "bach", "count_one"), take("all", "4つの拍に印", "bach", "count_all")]),
    "02": dict(title="ドラムの3つの音", bars=1, tracks={"drums": None}, takes=[take("kick", "キックだけ", "kick"), take("snare", "スネアだけ", "snare"), take("hat", "ハットだけ", "hat"), take("ks", "キック＋スネア", "kick_snare"), take("beat", "3つ全部", "beat"), take("soft", "裏のハットを弱く", "beat_soft"), take("nokick", "キックを抜く", "no_kick"), take("nosnare", "スネアを抜く", "no_snare")]),
    "03": dict(title="同じ速さで変わるノリ", bars=1, tracks={"drums": "beat"}, takes=[take("beat", "8ビート", "beat"), take("half", "ハーフタイム", "half")]),
    "04": dict(title="3音でできる響き", bars=1, tracks={"chords": "triad_c"}, takes=[take("split", "1音ずつ → 同時", "split"), take("c", "C(ド・ミ・ソ)", "triad_c"), take("cm", "Cm(ド・ミ♭・ソ)", "triad_cm")]),
    "05": dict(title="次のコードを選ぶ", bars=4, tracks={"chords": None}, takes=[take("endc", "最後がC", "prog_c"), take("endam", "最後がAm", "prog_am")]),
    "06": dict(title="コードを滑らかにつなぐ", bars=4, tracks={"chords": "prog_c"}, takes=[take("basic", "基本形のまま", "prog_c"), take("near", "近くの鍵盤へ(転回形)", "prog_near")]),
    "07": dict(title="ベースは何の音？", bars=4, tracks={"chords": "prog_c", "drums": "beat4", "bass": None}, takes=[take("none", "ベースなし", "prog_c", "beat4"), take("root", "根音を足す", "prog_c", "beat4", "bass_head"), take("fifth", "最後に5度", "prog_c", "beat4", "bass_fifth")]),
    "08": dict(title="キックとベース", bars=4, tracks={"chords": "prog_c", "drums": "beat4", "bass": "bass_together"}, takes=[take("together", "キックと同時", "prog_c", "beat4", "bass_together"), take("reply", "3拍目の裏で返す", "prog_c", "beat4", "bass_reply"), take("short", "短くして休む", "prog_c", "beat4", "bass_short")]),
    "09": dict(title="バッハに隠れたコード", bars=4, tracks={"piano": "bach4", "bass": None}, takes=[take("arp", "分散和音(原曲)", "bach4"), take("block", "同時に鳴らす", "block4"), take("low", "低い声部だけ", "bach_low4"), take("actual", "＋実際の最低音", "bach4", "low_actual"), take("roots", "＋コードの根音", "bach4", "low_roots")]),
    "10": dict(title="クラシックをロックに", bars=8, tracks={"piano": "bach", "drums": None, "bass": None}, takes=[take("piano", "ピアノだけ", "bach"), take("drums", "＋ドラム", "bach", "drums8"), take("bass", "＋ベース", "bach", "drums8", "bass8")]),
    "11": dict(title="後半を盛り上げる", bars=8, tracks={"piano": "bach", "drums": "drums8", "bass": "bass8", "riff": None}, takes=[take("bass", "変化なし", "bach", "drums8", "bass8"), take("dev", "フィル＋アクセント", "bach", "drums_dev", "bass_dev"), take("rock", "さらに短いリフ", "bach", "drums_dev", "bass_dev", "riff")]),
    "12": dict(title="自分のアレンジを仕上げる", bars=8, tracks={"piano": "bach", "drums": "drums_dev", "bass": "bass_dev", "riff": None}, takes=[take("piano", "ピアノだけ", "bach"), take("drums", "＋ドラム", "bach", "drums8"), take("bass", "＋ベース", "bach", "drums8", "bass8"), take("rock", "ロック版", "bach", "drums_dev", "bass_dev", "riff")]),
    "kf": dict(title="Kawaii Future Bassへ", bars=8, bpm=150, tracks={"bell": "k_bell", "saw": "k_saw", "drums": "k_drums", "bass": "k_bass"}, takes=[take("dry", "ダッキングなし", "k_bell", "k_saw", "k_drums", "k_bass"), take("duck", "ダッキングあり", "k_bell", "k_saw_duck", "k_drums", "k_bass")]),
    "hp": dict(title="Hyperpopへ", bars=8, bpm=160, tracks={"piano": "h_piano", "glitch": None, "crunch": "h_bass", "drums": "h_drums"}, takes=[take("light", "軽い歪み", "h_piano", "h_bass", "h_drums"), take("blip", "＋合いの手", "h_piano", "h_bass", "h_drums", "h_glitch"), take("hard", "歪みを強く", "h_piano", "h_bass_hard", "h_drums", "h_glitch")]),
}

if __name__ == "__main__":
    out = {"version": 1, "bpm": 96, "source": SOURCE, "score": SCORE, "harmony": HARMONY, "chords": CHORDS, "instruments": INSTRUMENTS, "real": REAL, "parts": PARTS, "cadence": cadence, "lessons": LESSONS}
    used = {p for l in LESSONS.values() for t in l["takes"] for p in t["parts"]} | {p for l in LESSONS.values() for p in l["tracks"].values() if p}
    assert used <= set(PARTS), used - set(PARTS)
    s = json.dumps(out, ensure_ascii=False, separators=(",", ":"), indent=None)
    pathlib.Path(__file__).with_name("course.json").write_text(s + "\n", encoding="utf-8", newline="\n"); print(len(LESSONS), "lessons,", len(PARTS), "parts,", len(s), "bytes")
