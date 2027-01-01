"""effects.json(エフェクト講座の曲と設定)を生成する。直す時はこのファイルを編集して `python shared/gen_effects.py` を実行。

曲は全てこの講座のために書いたもの。エフェクトごとに、それがよく使われるジャンルで、違いが一番わかる編曲にしてある。
- 位置は16分音符(S=240tick)で書く。DEMOS の on が挿す場所、good / much は既定値と違う値だけ
- エフェクトを挿すトラックでは、音源に付いている残響やディレイを切る(教えたい変化が隠れるため)
本文は frontend/src/effects/lessons.ts、効き目の検査は engine/test/effects-demo*.test.ts にある。
"""
import json
import pathlib

BAR, S = 3840, 240
KICK, SNARE, CLAP, HAT, OPEN, CRASH, TOMS = 36, 38, 39, 42, 46, 57, (50, 48, 45)
BLUE, GOLD, GREEN, PINK, VIOLET, GRAY = "#58A6FF", "#E8B04B", "#66BB6A", "#E57AA8", "#B79CF0", "#9CA6B5"

# ---- 書き方の道具。bar=小節(0から)、step=その小節の16分音符 ----
N = lambda p, bar, step, length, v=96: {"pitch": p, "start": round(bar * BAR + step * S), "duration": round(length * S), "velocity": v}
def hits(p, bars, steps, v=104, length=.5):
    """同じ音を複数の小節に置く。steps は 16分の位置か (位置, 強さ)"""
    return [N(p, b, s, length, w) for b in bars for s, w in (x if isinstance(x, tuple) else (x, v) for x in steps)]
def line(rows, v=96):
    """rows = [小節ごとの [(位置, 長さ, 音高[, 強さ])]]"""
    return [N(r[2], b, r[0], r[1], r[3] if len(r) > 3 else v) for b, row in enumerate(rows) for r in row]
def stabs(chords, rhythm, v=88, first=0):
    """chords = 小節ごとの和音、rhythm = [(位置, 長さ[, 強さ])]。和音を同じリズムで刻む"""
    return [N(p, first + b, r[0], r[1], r[2] if len(r) > 2 else v) for b, c in enumerate(chords) for r in rhythm for p in c]
def swing(notes, ticks):
    """裏の16分を少し遅らせる"""
    return [{**n, "start": n["start"] + ticks, "duration": max(60, n["duration"] - ticks)} if n["start"] % (2 * S) == S else n for n in notes]
R4, ODD, EVEN = range(4), (1, 3), (0, 2)

def pack(name, id, color, volume, notes, pan=0, cc=None, **params): return track(name, {"type": "pack", "id": id, "params": params}, color, volume, notes, pan, cc)
def synth(name, preset, color, volume, notes, pan=0, cc=None, **params): return track(name, {"type": "synth", "preset": preset, "params": params}, color, volume, notes, pan, cc)
def track(name, inst, color, volume, notes, pan, cc):
    if not inst["params"]: del inst["params"]
    if inst.get("preset", 1) is None: del inst["preset"]
    return {"name": name, "color": color, "volume": volume, **({"pan": pan} if pan else {}), "instrument": inst, "notes": sorted(notes, key=lambda n: (n["start"], n["pitch"])), **({"cc": cc} if cc else {})}
drums = lambda volume, notes, **p: pack("ドラム", "drums.pop", GOLD, volume, notes, reverb_send=0, **p)
fx = lambda mix=1, **params: {"params": params, **({"mix": mix} if mix != 1 else {})}
DEMOS = {}
def demo(type, title, genre, bpm, tracks, on, good, much, bars=4, **o): DEMOS[type] = {"title": title, "genre": genre, "bpm": bpm, "bars": bars, "tracks": tracks, "on": on, **o, "good": good, "much": much}

# ==== 音の明るさ ====
# こもったキーボード: 低めの和音が団子になり、ベースとぶつかる
demo("eq", "くもり空のカフェ", "ローファイ・ヒップホップ", 82, {
    "keys": synth("キーボード", None, BLUE, -5, swing(stabs([(53, 57, 60, 64), (52, 55, 59, 62), (50, 53, 57, 64), (43, 53, 57, 59)], [(0, 5.5, 92), (7, 2.5, 70), (10, 5.5, 84)]) + line([[(14, 2, 67, 84)], [(14, 2, 71, 84)], [(12, 2, 69, 80), (14, 2, 67, 76)], [(12, 4, 65, 80)]]), 40),
                  osc1_wave="sawtooth", osc1_level=.55, osc2_wave="triangle", osc2_level=.6, sub_level=.35, cutoff=1500, fenv_amount=1.6, fenv_decay=300, attack=3, decay=2200, sustain=.25, release=220, gain=-13),
    "bass": pack("ベース", "future.sub", GREEN, -9, line([[(0, 6, 41), (10, 5, 41)], [(0, 6, 40), (10, 5, 40)], [(0, 6, 38), (10, 5, 38)], [(0, 6, 43), (10, 3, 43), (14, 2, 41)]]), warmth=6, glide_ms=0),
    "drums": drums(-6, swing(hits(KICK, R4, (0, 7, 10), 104) + hits(SNARE, R4, (4, 12), 92) + hits(HAT, R4, [(s, 76 if s % 4 == 0 else 52) for s in range(0, 16, 2)] + [(15, 40)]), 40)),
}, "keys", fx(hp_on=True, hp_freq=110, mid1_freq=300, mid1_gain=-8, mid1_q=.8, high_freq=4500, high_gain=8), fx(hp_on=True, hp_freq=700, mid1_gain=-18, mid1_q=.5, mid2_freq=3500, mid2_gain=9, high_freq=5000, high_gain=16))

# 低い所まで厚いパッドが、動くベースを覆い隠す
demo("highpass", "夜明けのブランケット", "オルタナティブR&B", 92, {
    "pad": synth("パッド", "Pad", VIOLET, -9, stabs([(46, 53, 58, 62, 65), (48, 52, 55, 60, 67), (38, 50, 57, 60, 65), (45, 52, 55, 60, 64)], [(0, 15.5, 96)]), sub_level=.7, cutoff=2600, attack=60, release=350),
    "bass": synth("ベース", "Synth Bass", GREEN, 0, line([[(0, 3, 34), (4, 1.5, 34), (6, 3, 41), (10, 2, 46), (13, 2.5, 45)], [(0, 3, 36), (4, 1.5, 36), (6, 3, 43), (10, 2, 48), (13, 2.5, 43)], [(0, 3, 38), (4, 1.5, 38), (6, 3, 45), (10, 2, 50), (13, 2.5, 48)], [(0, 3, 33), (4, 1.5, 33), (6, 3, 40), (10, 2, 45), (12, 2, 43), (14, 2, 36)]]), cutoff=420),
    "drums": drums(-5, hits(KICK, R4, (0, 6, 11), 104) + hits(CLAP, R4, (4, 12), 88) + hits(HAT, R4, [(s, 70 if s % 4 == 2 else 48) for s in range(0, 16, 2)])),
}, "pad", fx(freq=280, slope="24"), fx(freq=2200, slope="24"))

# 明るいコードの刻みを、壁の向こうへ
demo("lowpass", "フィルターの向こう", "フレンチハウス", 124, {
    "chords": pack("コード", "future.saw", BLUE, -7, stabs([(59, 62, 66, 71, 74), (57, 62, 64, 67, 74), (57, 62, 66, 69, 76), (59, 62, 66, 69, 74)], [(0, 2.5, 104), (3, 2, 90), (6, 3, 100), (10, 1.5, 88), (12, 1.5, 94), (14, 1.5, 100)]), reverb_send=0, cutoff=15000, decay_ms=260, sustain=.5, release_ms=80),
    "bass": pack("ベース", "hyper.bass", GREEN, -4, line([[(2, 1.5, r), (6, 1.5, r), (10, 1.5, r + 12), (14, 1.5, r)] for r in (40, 45, 38, 47)]), drive_db=8, glide_ms=0),
    "drums": drums(-6, hits(KICK, R4, (0, 4, 8, 12), 112) + hits(CLAP, R4, (4, 12), 92) + hits(OPEN, R4, (2, 6, 10, 14), 62, 1)),
}, "chords", fx(freq=900, q=2), fx(freq=170, slope="24"))

# ==== 音の大きさ ====
# 強さがばらばらのベース: 弱い音はドラムに隠れ、強い音だけ飛び出す
demo("compressor", "でこぼこファンク", "ファンク", 104, {
    "bass": synth("ベース", "Synth Bass", GREEN, -2, line([[(0, 2, 40, 127), (3, 1, 52, 42), (4, 1.5, 40, 58), (6, 1.5, 43, 120), (8, 1.5, 45, 44), (10, 1.5, 46, 50), (11.5, 2, 47, 124), (14, 1.5, 50, 46)],
                                                         [(0, 2, 45, 124), (3, 1, 57, 44), (4, 1.5, 45, 54), (6, 1.5, 48, 118), (8, 1.5, 50, 42), (10, 1.5, 52, 122), (12, 1.5, 50, 46), (14, 1.5, 48, 52)],
                                                         [(0, 2, 40, 126), (3, 1, 52, 40), (4, 1.5, 40, 56), (6, 1.5, 43, 122), (8, 1.5, 45, 46), (10, 1.5, 46, 44), (11.5, 2, 47, 126), (14, 1.5, 50, 44)],
                                                         [(0, 1.5, 48, 120), (2, 1.5, 48, 44), (4, 1.5, 50, 122), (6, 1.5, 50, 46), (8, 1.5, 47, 120), (10, 1.5, 47, 42), (12, 1.5, 45, 48), (14, 1.5, 43, 124)]]),
                  velocity_sens=1, portamento=0, cutoff=700, sustain=.6, release=50, gain=-7),
    "clav": pack("クラビ風", "kawaii.pluck", PINK, -8, stabs([(59, 62, 67), (57, 61, 67), (59, 62, 67), (57, 60, 64)], [(2, .8, 80), (5, .8, 64), (9, .8, 84), (13, .8, 72)]), pan=.25, reverb_send=0, delay_send=0),
    "drums": drums(-7, hits(KICK, R4, (0, 6, 10), 108) + hits(SNARE, R4, (4, 12, (15, 40)), 104) + hits(HAT, R4, [(s, 78 if s % 4 == 0 else 50) for s in range(16)])),
}, "bass", fx(threshold=-34, ratio=5, attack=4, release=70, makeup=12), fx(threshold=-54, ratio=30, attack=.1, release=25, makeup=34))

# 飛び出す太鼓の山が邪魔をして、全体を大きくできない曲
demo("limiter", "ガツンと前へ", "ダンスポップ", 126, {
    "drums": drums(-6, hits(KICK, R4, (0, 4, 8, 12), 124) + hits(CLAP, R4, (4, 12), 112) + hits(SNARE, R4, (4, 12), 100) + hits(HAT, R4, (2, 6, 10, 14), 80) + [N(CRASH, 0, 0, 6, 84)] + [N(p, 3, 13 + i, 1, 108) for i, p in enumerate(TOMS)]),
    "bass": pack("ベース", "hyper.bass", GREEN, -6, line([[(s, 1.6, r) for s in (2, 6, 10)] + [(14, 1.6, r + 12)] for r in (41, 37, 44, 39)]), drive_db=12, glide_ms=0),
    "chords": pack("コード", "future.saw", BLUE, -12, stabs([(60, 65, 68, 72), (61, 65, 68, 73), (60, 63, 68, 72), (58, 63, 67, 70)], [(0, 2.5), (3, 2.5), (6, 2), (10, 5)], 96), reverb_send=0),
    "lead": pack("リード", "chip.square", PINK, -6, line([[(0, 2, 84), (3, 2, 80), (6, 4, 77), (12, 3, 80)], [(0, 2, 85), (3, 2, 80), (6, 4, 77), (12, 3, 80)], [(0, 2, 84), (3, 2, 87), (6, 4, 84), (12, 3, 80)], [(0, 2, 82), (3, 2, 79), (6, 6, 75)]]), delay_send=0),
}, "mix", fx(gain=7), fx(gain=30, release=5))

# 全員で鳴らして全員で止まる。止まった所に「サー」が残る
# 雑音の入った録音の代わり: 同じ音源で、聞こえないほど低い音(0)を弱く伸ばし、混ぜてある雑音だけを鳴らし続ける
TUTTI = [(0, 1.5), (3, 1), (6, 1.5)]
demo("gate", "止めて、鳴らして", "ファンク(キメ)", 100, {
    "guitar": synth("雑音の入ったギター", None, BLUE, -8, stabs([(57, 60, 64, 67), (57, 60, 64, 67), (57, 62, 66, 69), (55, 59, 62, 65)], [(0, 1.5, 112), (3, 1, 100), (6, 1.5, 108)]) + stabs([(60, 64, 69), (), (59, 62, 67)], [(12, 1, 100)], first=1) + [N(0, b, 0, 16, 62) for b in R4],
                    osc1_wave="sine", osc2_wave="sine", osc2_semi=12, osc2_level=0, fm_amount=2, noise_level=.45, filter_type="highpass", cutoff=250, attack=0, decay=250, sustain=.6, release=40, velocity_sens=1),
    "bass": synth("ベース", "Synth Bass", GREEN, -1, line([[(s, d, r, 108) for s, d in TUTTI] for r in (33, 33, 38, 43)]), portamento=0, release=40),
    "drums": drums(-6, hits(KICK, R4, (0, 3, 6), 112) + hits(SNARE, ODD, (12,), 104) + hits(HAT, R4, (0, 3, 6), 80)),
}, "guitar", fx(threshold=-20, hold=60, release=60), fx(threshold=-8, hold=0, release=5, attack=15))

# 静かな粒まで持ち上げて、きらきらの壁にする
FB = [(53, 60, 64, 67, 72), (55, 59, 62, 67, 74), (52, 59, 62, 67, 71), (57, 60, 64, 67, 76)]
demo("ott", "ラムネの空", "フューチャーベース", 150, {
    "saw": pack("スーパーソー", "future.saw", BLUE, -6, stabs(FB[:3], [(0, 5.5, 118), (6, 1.5, 58), (8, 1.5, 70), (10, 1.5, 84), (12, 3.5, 108)]) + stabs(FB[3:], [(0, 5.5, 118), (6, 1.5, 54), (8, 1.5, 66), (10, 1.5, 78), (12, 1.5, 96), (14, 1.5, 116)], first=3), reverb_send=0, cutoff=7000, decay_ms=700, sustain=.35),
    "sub": pack("サブベース", "future.sub", GREEN, -8, line([[(0, 5.5, r), (8, 3.5, r), (12, 3.5, r)] for r in (29, 31, 28, 33)]), warmth=6, glide_ms=0),
    "bell": pack("ベル", "kawaii.bell", VIOLET, -11, line([[(0, 2, 88), (3, 2, 84), (6, 2, 79)], [(0, 2, 86), (3, 2, 83), (6, 2, 79)], [(0, 2, 83), (3, 2, 86), (6, 2, 91)], [(0, 2, 88), (3, 2, 84), (6, 4, 81)]])),
    "drums": drums(-7, hits(KICK, R4, (0, 6), 112) + hits(CLAP, R4, (8,), 108) + hits(SNARE, R4, (8,), 92) + hits(HAT, R4, [(s, 74 if s % 4 == 0 else 50) for s in range(0, 16, 2)] + [(13, 44), (15, 44)])),
}, "saw", fx(depth=.55, output=-1), fx(depth=1, time=.3, high=8, output=-4))

# 伸ばしっぱなしの和音とキックが重なる
demo("pump", "真夜中のハイウェイ", "プログレッシブハウス", 128, {
    "saw": pack("伸ばすコード", "future.saw", BLUE, -10, stabs([(56, 61, 65, 68, 72), (58, 63, 67, 70, 75), (56, 60, 65, 68, 72), (55, 60, 63, 67, 72)], [(0, 15.9, 100)]), reverb_send=0, ducking=0, decay_ms=300, sustain=.95, release_ms=30),
    "bass": pack("ベース", "hyper.bass", GREEN, -5, line([[(s, 1.5, r) for s in (2, 6, 10, 14)] for r in (37, 39, 41, 36)]), drive_db=10, glide_ms=0),
    "drums": drums(-5, hits(KICK, R4, (0, 4, 8, 12), 118) + hits(CLAP, R4, (4, 12), 84) + hits(OPEN, R4, (2, 6, 10, 14), 60, 1)),
}, "saw", fx(depth=.75), fx(depth=1, curve=5, length=1))

# 小節いっぱいに伸ばした和音。刻むと、それだけでリフになる
demo("trance_gate", "光のトンネル", "トランス", 138, {
    "saw": pack("伸ばすシンセ", "future.saw", VIOLET, -8, stabs([(57, 60, 64, 69, 76), (53, 60, 65, 69, 72), (55, 60, 64, 67, 72), (55, 59, 62, 67, 74)], [(0, 15.9, 104)]), reverb_send=0, ducking=0, decay_ms=300, sustain=.95, release_ms=30),
    "bass": pack("ベース", "hyper.bass", GREEN, -7, line([[(s, 1.5, r) for s in (2, 6, 10, 14)] for r in (33, 41, 36, 43)]), drive_db=8, glide_ms=0),
    "drums": drums(-6, hits(KICK, R4, (0, 4, 8, 12), 116) + hits(CLAP, R4, (4, 12), 80) + hits(OPEN, R4, (2, 6, 10, 14), 56, 1)),
}, "saw", fx(pattern="1,1,0,1,1,0,1,1,1,1,0,1,1,0,1,0", gate_length=.6), fx(pattern="1,0,0,1,0,0,1,0", rate="1/32", gate_length=.3))

# ==== 広さ ====
# 音と音の間が広く空いたベル。何も付けないと、すぐ静けさに戻る
demo("reverb", "雪の朝", "バラード", 72, {
    "bell": pack("ベル", "kawaii.bell", VIOLET, 0, line([[(0, 2, 79, 100), (4, 2, 83, 88)], [(0, 2, 78, 96), (4, 2, 74, 84)], [(0, 2, 76, 98), (4, 2, 79, 88), (6, 2, 83, 92)], [(0, 2, 81, 96), (4, 2, 78, 80)]]), reverb_send=0, decay_ms=500, release_ms=200),
    "keys": pack("やさしい鍵盤", "kawaii.keys", BLUE, -8, stabs([(43, 55, 62), (42, 54, 57), (40, 52, 59), (48, 52, 60)], [(0, 5, 70)]), reverb_send=0, decay_ms=1200),
}, "bell", fx(.42, decay=4, predelay=25), fx(.8, decay=12, size=1.6, damping=12000))

# 短いフレーズのあとに休み。こだまがその休みを埋める
demo("delay", "ネオンの交差点", "シンセウェーブ", 104, {
    "pluck": synth("プラック", "Pluck", PINK, 2, line([[(0, 1, 76, 112), (2, 1, 81, 100), (4, 1, 84, 108)], [(0, 1, 83, 108), (2, 1, 79, 96)], [(0, 1, 77, 108), (2, 1, 81, 100), (4, 1, 84, 112)], [(0, 1, 86, 110), (2, 1, 83, 100)]]), decay=200, release=80, cutoff=1500),
    "bass": synth("ベース", "Synth Bass", GREEN, -5, line([[(s, 1.5, r, 92) for s in range(0, 16, 2)] for r in (33, 40, 41, 43)]), portamento=0, cutoff=350),
    "drums": drums(-7, hits(KICK, R4, (0, 8), 108) + hits(SNARE, R4, (4, 12), 96)),
}, "pluck", fx(.42, feedback=.5), fx(.6, feedback=.9))

# 真ん中に寄ったパッドを左右へ開く
demo("width", "ひろがる空", "チルウェイブ", 90, {
    "pad": pack("パッド", "future.pad", VIOLET, -7, stabs([(50, 57, 61, 66, 69), (47, 57, 62, 66, 69), (43, 55, 59, 62, 66), (45, 55, 59, 62, 64)], [(0, 15.5, 96)]), reverb_send=0, chorus_send=0, width=.6, cutoff=4200, attack_ms=80, release_ms=400),
    "keys": pack("鍵盤", "kawaii.keys", BLUE, -5, line([[(0, 3, 78), (3, 3, 81), (8, 6, 76)], [(0, 3, 78), (3, 3, 81), (8, 6, 83)], [(0, 3, 74), (3, 3, 78), (8, 6, 81)], [(0, 3, 79), (3, 3, 76), (8, 4, 74)]], 84), reverb_send=0),
    "bass": pack("ベース", "future.sub", GREEN, -8, line([[(0, 7, r), (10, 5, r)] for r in (38, 35, 31, 33)]), warmth=5, glide_ms=0),
    "drums": drums(-6, hits(KICK, R4, (0, 10), 104) + hits(SNARE, R4, (4, 12), 84) + hits(HAT, R4, range(0, 16, 2), 50)),
}, "pad", fx(width=1.6, mono_below=120), fx(width=2))

# ==== ゆらす ====
demo("chorus", "海沿いの午後", "シティポップ", 108, {
    "keys": synth("クリーンな鍵盤", None, BLUE, -4, stabs([(57, 60, 64, 67), (55, 59, 62, 65), (55, 59, 62, 64), (55, 61, 64, 69)], [(0, 5.5, 96), (6, 3.5, 82), (10, 5.5, 92)]) + line([[(12, 2, 76), (14, 2, 79)], [(12, 4, 74)], [(12, 2, 71), (14, 2, 74)], [(12, 4, 73)]], 88),
                  osc1_wave="triangle", osc1_level=.7, osc2_wave="pulse25", osc2_level=.3, cutoff=3500, fenv_amount=1, decay=1800, sustain=.4, release=150, gain=-14),
    "bass": synth("ベース", "Synth Bass", GREEN, -4, line([[(0, 2, r), (3, 1, r), (4, 2, r + 12), (7, 1, r), (8, 2, r + 7), (11, 1, r + 12), (14, 1.5, n)] for r, n in ((41, 42), (43, 42), (40, 44), (45, 43))], 96), portamento=0),
    "drums": drums(-6, hits(KICK, R4, (0, 7, 8), 104) + hits(SNARE, R4, (4, 12), 100) + hits(HAT, R4, [(s, 70 if s % 4 == 0 else 46) for s in range(0, 16)])),
}, "keys", fx(.5, rate=.7, depth=3.5), fx(.75, rate=5.5, depth=8))

# 同じリフの繰り返し。うねりだけが動く
RIFF = [(0, 1.5, 0), (2, .8, 0), (3, .8, 0), (4, 1.5, 3), (6, 1.5, 5), (8, .8, 0), (9, .8, 0), (10, 1.5, 0), (12, 3.5, -2)]
demo("flanger", "ジェット気流", "ハードロック", 132, {
    "riff": synth("ギター風リフ", None, PINK, -6, [N(p + o, b, s, d, 104) for b in R4 for s, d, o in (RIFF if b < 3 else RIFF[:7] + [(10, 1.5, 3), (12, 3.5, 5)]) for p in (52, 59, 64)], osc1_wave="sawtooth", osc2_wave="sawtooth", osc2_fine=6, osc2_level=.6, noise_level=.3, cutoff=9000, decay=300, sustain=.75, release=40, gain=-16),
    "bass": synth("ベース", "Synth Bass", GREEN, -5, [N(40 + o, b, s, d, 100) for b in R4 for s, d, o in (RIFF if b < 3 else RIFF[:7] + [(10, 1.5, 3), (12, 3.5, 5)])], portamento=0),
    "drums": drums(-6, hits(KICK, R4, (0, 2, 8, 10), 112) + hits(SNARE, R4, (4, 12), 110) + hits(HAT, R4, range(0, 16, 2), 66) + [N(CRASH, 0, 0, 4, 80)]),
}, "riff", fx(.5, rate=.2, depth=4, feedback=.65), fx(.6, rate=1.6, depth=5, feedback=.88))

demo("phaser", "紫のソファ", "ネオソウル", 78, {
    "keys": synth("エレピ", None, VIOLET, -3, swing(stabs([(51, 58, 62, 65, 70), (50, 57, 60, 65, 69), (48, 55, 58, 62, 67), (53, 57, 63, 67, 72)], [(0, 6.5, 96), (7, 2.5, 74), (10, 5.5, 88)]), 50), osc1_wave="sawtooth", osc1_level=.6, osc2_wave="triangle", osc2_level=.5, cutoff=3800, fenv_amount=.6, decay=2500, sustain=.55, release=200, gain=-17),
    "bass": pack("ベース", "future.sub", GREEN, -10, swing(line([[(0, 3, 39), (6, 1, 46), (7, 2.5, 39), (10, 4, 39), (15, 1, 37)], [(0, 3, 38), (6, 1, 45), (7, 2.5, 38), (10, 4, 38), (15, 1, 37)], [(0, 3, 36), (6, 1, 43), (7, 2.5, 36), (10, 4, 36), (15, 1, 40)], [(0, 3, 41), (6, 1, 48), (7, 2.5, 41), (10, 3, 41), (14, 2, 34)]]), 50), warmth=8, glide_ms=20),
    "drums": drums(-6, swing(hits(KICK, R4, (0, 7, 10), 104) + hits(SNARE, R4, (4, 12), 88) + hits(HAT, R4, [(s, 66 if s % 2 == 0 else 38) for s in range(16)]), 50)),
}, "keys", fx(.5, rate=.3, depth=1.8, feedback=.55), fx(.6, rate=4, center=1100, depth=3, feedback=.9))

# ==== 汚す・温める ====
demo("distortion", "鉄のエンジン", "インダストリアル・メタル", 140, {
    "bass": synth("ベースリフ", None, PINK, -3, line([[(0, 2.5, 38), (3, 1, 38), (4, 1, 38), (6, 1.5, 41), (8, 1, 38), (9, 1, 38), (10, 1.5, 44), (12, 3, 43)], [(0, 2.5, 38), (3, 1, 38), (4, 1, 38), (6, 1.5, 41), (8, 1, 38), (9, 1, 38), (10, 1.5, 36), (12, 3, 37)],
                                                      [(0, 2.5, 38), (3, 1, 38), (4, 1, 38), (6, 1.5, 41), (8, 1, 38), (9, 1, 38), (10, 1.5, 44), (12, 3, 43)], [(0, 2, 46), (2, 2, 45), (4, 2, 44), (6, 1.5, 41), (8, 4, 39), (12, 3.5, 37)]], 110), osc1_wave="triangle", osc2_wave="sine", osc2_level=.4, cutoff=1200, decay=400, sustain=.8, release=40, gain=-9),
    "stab": pack("警報", "hyper.lead", GRAY, -14, line([[(12, 1, 74), (14, 1, 75)], [], [(12, 1, 74), (14, 1, 75)], [(8, 3, 80), (12, 3, 79)]]), delay_send=0),
    "drums": drums(-6, hits(KICK, R4, (0, 3, 8, 10), 118) + hits(SNARE, R4, (4, 12), 116) + hits(HAT, R4, range(0, 16, 2), 60) + [N(CRASH, 0, 0, 4, 80)]),
}, "bass", fx(drive=32, tone=6000, output=-16), fx(mode="fuzz", drive=54, tone=18000, output=-15))

# 音程はあるのに、小さなスピーカーでは消えてしまう低い音
demo("saturation", "地下の低音", "トラップ", 140, {
    "sub": synth("サブベース", None, GREEN, 0, line([[(0, 6, 29), (7, 2, 29), (10, 5, 32)], [(0, 6, 29), (7, 2, 27), (10, 5, 25)], [(0, 6, 29), (7, 2, 29), (10, 5, 34)], [(0, 6, 32), (7, 2, 31), (10, 3, 27), (14, 2, 28)]], 112), osc1_wave="sine", osc1_level=1, filter_type="off", attack=4, decay=1500, sustain=.8, release=60, mono=True, gain=-9),
    "bell": pack("暗いベル", "kawaii.bell", VIOLET, -11, line([[(0, 2, 77), (3, 2, 80), (6, 2, 84), (10, 4, 79)], [(0, 2, 77), (3, 2, 80), (6, 2, 85), (10, 4, 84)], [(0, 2, 77), (3, 2, 80), (6, 2, 84), (10, 4, 82)], [(0, 2, 80), (3, 2, 79), (6, 2, 75), (10, 4, 76)]], 88)),
    "drums": drums(-6, hits(KICK, R4, (0, 10), 112) + hits(CLAP, R4, (8,), 104) + hits(HAT, R4, range(0, 16, 2), 60) + hits(HAT, ODD, (13, 14.5, 15, 15.5), 48, .25)),
}, "sub", fx(drive=13, warmth=.6, output=-9), fx(drive=36, warmth=1, output=-12))

demo("bitcrusher", "ドット絵の冒険", "チップチューン", 150, {
    "lead": synth("メロディ", None, PINK, -5, line([[(0, 2, 72), (2, 2, 76), (4, 3, 79), (8, 2, 81), (10, 2, 79), (12, 3, 76)], [(0, 2, 77), (2, 2, 76), (4, 3, 74), (8, 2, 71), (10, 2, 74), (12, 3, 79)], [(0, 2, 81), (2, 2, 79), (4, 3, 84), (8, 2, 83), (10, 2, 79), (12, 3, 76)], [(0, 2, 77), (2, 2, 81), (4, 2, 79), (6, 2, 74), (8, 6, 72)]], 104), osc1_wave="triangle", osc2_wave="sine", osc2_semi=12, osc2_level=.2, filter_type="off", decay=350, sustain=.6, release=60, gain=-9),
    "arp": pack("アルペジオ", "kawaii.pluck", BLUE, -6, [N(c[i % 3] + (12 if i % 4 == 3 else 0), b, i, .9, 84) for b, c in enumerate(((60, 64, 67), (59, 62, 67), (57, 60, 64), (53, 57, 60))) for i in range(16)], delay_send=0, reverb_send=0),
    "bass": pack("ベース", "future.sub", GREEN, -8, line([[(s, 1.5, r + (12 if s % 4 else 0)) for s in range(0, 16, 2)] for r in (36, 31, 33, 29)]), warmth=8, glide_ms=0),
    "drums": drums(-6, hits(KICK, R4, (0, 8), 110) + hits(SNARE, R4, (4, 12), 104) + hits(HAT, R4, range(0, 16, 2), 66) + [N(p, 3, 13 + i, 1, 100) for i, p in enumerate(TOMS)]),
}, "mix", fx(bits=7, rate=8000), fx(bits=4, rate=2200, jitter=.25))

# ==== 音程と時間 ====
# 歌のつもりの1本。(位置, 長さ, 音高, 音程のずれ, しゃくり) 。ずれは半音の3〜4割、しゃくりは下からのすべり込み
SONG = [[(0, 3.5, 64, -.36, -1.6), (4, 1.8, 67, .34, 0), (6, 5.5, 69, -.38, -1.8)], [(0, 3.5, 67, .36, 0), (4, 1.8, 64, -.34, 0), (6, 5.5, 62, .38, 1.6)],
        [(0, 3.5, 60, -.35, 0), (4, 1.8, 62, .33, 0), (6, 5.5, 64, -.38, -1.8)], [(0, 3.5, 69, .37, -1.6), (4, 1.8, 67, -.35, 0), (6, 6.5, 60, .38, 1.8)]]
def bends(song):
    out = []
    for b, row in enumerate(song):
        for s, d, _, off, slide in row:
            t, e = round(b * BAR + s * S), round(b * BAR + (s + d) * S)
            if out: out.append({"tick": t - 12, "value": out[-1]["value"]})
            out += [{"tick": t, "value": round(off + slide, 3)}, {"tick": t + 360, "value": off}] if slide else [{"tick": t, "value": off}]
            if d > 5: out += [{"tick": e - 200, "value": off}, {"tick": e, "value": round(off - 1.2, 3)}]  # 語尾を落とす
    return out
demo("autotune", "まっすぐな歌", "エレクトロポップ", 88, {
    "vocal": synth("歌の代わりのリード", None, PINK, -3, line([[(s, d, p, 104) for s, d, p, *_ in row] for row in SONG]), cc={"bend": bends(SONG)}, osc1_wave="sawtooth", osc1_level=.8, cutoff=1900, resonance=1.4, attack=25, decay=400, sustain=.85, release=60, lfo_pitch=.06, lfo_rate=5.5, mono=True, velocity_sens=.3, gain=-10),
    "keys": pack("鍵盤", "kawaii.keys", BLUE, -8, stabs([(48, 55, 60, 64), (43, 55, 59, 62), (45, 55, 60, 64), (41, 53, 57, 60)], [(0, 7, 84), (8, 7, 72)]), reverb_send=0),
    "drums": drums(-7, hits(KICK, R4, (0, 8, 10), 104) + hits(CLAP, R4, (4, 12), 84) + hits(HAT, R4, range(0, 16, 2), 50)),
}, "vocal", fx(scale="major", speed=70), fx(scale="major"))

# 1〜4小節の盛り上がりを急停止し、5小節目から落とす
BUILD = [(57, 64, 69, 72), (53, 60, 65, 69), (55, 62, 67, 71), (52, 59, 64, 68)]
demo("tape_stop", "ゼロになる瞬間", "ダブステップ", 140, {
    "chords": pack("コード", "future.saw", BLUE, -10, stabs(BUILD[:2], [(0, 3.5), (4, 3.5), (8, 3.5), (12, 3.5)], 92) + stabs(BUILD[2:3], [(s, 1.7) for s in range(0, 16, 2)], 98, 2) + stabs(BUILD[3:], [(s, .9) for s in range(16)], 108, 3)
                   + stabs([(57, 60, 64, 69), (53, 57, 60, 65), (57, 60, 64, 69), (52, 56, 59, 64)], [(0, 2, 100), (12, 1, 88)], first=4), reverb_send=0, release_ms=60),
    "lead": pack("上がる音", "chip.square", PINK, -6, line([[(0, 4, 69), (4, 4, 72), (8, 8, 76)], [(0, 4, 69), (4, 4, 72), (8, 8, 77)], [(0, 4, 74), (4, 4, 79), (8, 8, 83)], [(s, 1, p) for s, p in enumerate((76, 80, 83, 88) * 2)] + [(8, 8, 88)]]), delay_send=0, vibrato=0),
    "bass": pack("うなるベース", "hyper.bass", GREEN, -3, line([[(0, 15, 33)], [(0, 15, 29)], [(0, 15, 31)], [(0, 15.9, 28)]], 84) + line([[], [], [], [], [(0, 3, 33), (3, 1.5, 33), (6, 1.5, 45), (10, 2, 36), (12, 1, 33), (14, 1.5, 32)], [(0, 3, 29), (3, 1.5, 29), (6, 1.5, 41), (10, 2, 33), (12, 3, 31)],
                                                                                   [(0, 3, 33), (3, 1.5, 33), (6, 1.5, 45), (10, 2, 36), (12, 1, 33), (14, 1.5, 39)], [(0, 3, 28), (3, 1.5, 28), (6, 1.5, 40), (10, 5, 32)]], 118), drive_db=26, glide_ms=0),
    "drums": drums(-7, hits(KICK, (0, 1, 2), (0, 4, 8, 12), 104) + hits(SNARE, (2,), [(s, 60 + s * 2) for s in range(0, 16, 2)]) + hits(SNARE, (3,), [(s, 76 + s * 3) for s in range(16)]) + hits(HAT, (0, 1), (2, 6, 10, 14), 70)
                   + [N(CRASH, 4, 0, 6, 108)] + hits(KICK, (4, 5, 6, 7), (0, 6), 122) + hits(SNARE, (4, 5, 6, 7), (8,), 122) + hits(CLAP, (4, 5, 6, 7), (8,), 104) + hits(HAT, (4, 5, 6, 7), [(s, 72 if s % 4 == 0 else 48) for s in range(0, 16, 2)])),
}, "clips", fx(length="1/2"), fx(length="2/1", curve=.6), bars=8, split=4)

# ==== 声 ====
# 歌は同梱の練習素材(人の歌、VocalSet 1.2、CC BY 4.0)。曲のテンポを素材に合わせ、伸縮せずに置く。画面には必ずクレジットを出す(Effects.tsx)
# 素材ごとの (BPM, 1拍目のフレーム, 全体のフレーム数, 歌い出しのフレーム)。engine/test/effects-voice.test.ts が実物と照らし合わせる
VOICES = {"voice_female": (115.8, 5313, 403201, 6224), "voice_male": (131.9, 10402, 354241, 5661)}
FEMALE, MALE = VOICES["voice_female"][0], VOICES["voice_male"][0]
frame = lambda who, tick: round(tick / 960 * 60 / VOICES[who][0] * 48000)
def cut(who, a, b, gain=0, fade=(0, 0)):
    """歌の a〜b 拍目を、同じ拍の位置に置くクリップ。位置は素材のフレームで合わせるので、隣のクリップとすき間なくつながる"""
    first, total = VOICES[who][1:3]; s = frame(who, a * 960)
    return {"media": who, "start": round(a * 960), "offset": first + s, "length": min(first + frame(who, b * 960), total) - first - s, "gain_db": gain, "fade_in": fade[0], "fade_out": fade[1]}
def sing(who, volume, parts=((0, 0),), pre=(), extra=(), end=16):
    """歌のトラック。parts=[(始まりの拍, 音量dB)]、pre=教えるエフェクトの手前にいつも挿しておく下ごしらえ、extra=足すクリップ"""
    first, _, head = VOICES[who][1:]; edges = [*(p[0] for p in parts), end]
    clips = [cut(who, a, b, g, (480 if head < first else 0, 0) if len(parts) == 1 else (240, 240)) for (a, g), b in zip(parts, edges[1:])]
    if head < first:  # 1拍目より前の歌い出しは、ループの終わりに置いて次の周につなぐ
        t = round((frame(who, 4 * BAR) - (first - head)) / 48000 * VOICES[who][0] / 60 * 960); o = first - (frame(who, 4 * BAR) - frame(who, t)); clips.append({"media": who, "start": t, "offset": o, "length": first - o, "gain_db": parts[0][1], "fade_in": 0, "fade_out": 0})
    return {"name": "歌", "color": PINK, "volume": volume, "clips": sorted([*clips, *extra], key=lambda c: c["start"]), **({"pre": list(pre)} if pre else {}), "notes": []}
pre = lambda type, **params: {"type": type, "params": params}
soft = lambda volume, chords, rhythm=((0, 7, 84), (8, 7, 72)): pack("鍵盤", "kawaii.keys", BLUE, volume, stabs(chords, rhythm), reverb_send=0)
pad = lambda volume, chords, **p: pack("パッド", "future.pad", VIOLET, volume, stabs(chords, [(0, 15.5, 88)]), reverb_send=0, chorus_send=0, attack_ms=60, release_ms=300, **p)
sub = lambda volume, roots, rhythm=((0, 6), (8, 6)): pack("ベース", "future.sub", GREEN, volume, line([[(s, d, r) for s, d in rhythm] for r in roots]), warmth=6, glide_ms=0)
C, AM, F, G, EM, DM = (55, 60, 64), (57, 60, 64), (53, 57, 60, 64), (55, 59, 62), (55, 59, 64), (53, 57, 62)
BEAT = hits(KICK, R4, (0, 8), 100) + hits(SNARE, R4, (4, 12), 88) + hits(HAT, R4, range(0, 16, 2), 50)
FOUR = hits(KICK, R4, (0, 4, 8, 12), 110) + hits(CLAP, R4, (4, 12), 88) + hits(HAT, R4, (2, 6, 10, 14), 60)
HALF = hits(KICK, R4, (0, 6), 108) + hits(CLAP, R4, (8,), 100) + hits(HAT, R4, [(s, 66 if s % 4 == 0 else 42) for s in range(0, 16, 2)])

# ---- 声を整える ----
# 歌い出しの3音が、少し低い歌
demo("vocal_tune", "川べりのうた", "アコースティックポップ", MALE, {"vocal": sing("voice_male", 1), "keys": soft(-9, [C, AM, C, G]), "drums": drums(-13, BEAT)}, "vocal", fx(speed=25, amount=1, humanize=.2), fx(mode="hard", speed=0, amount=1, humanize=0, vibrato=0))
# 「s」の音を、高い音を持ち上げてきつくした歌
demo("deesser", "まぶしいマイク", "ドリームポップ", FEMALE, {"vocal": sing("voice_female", -4, pre=[pre("eq", high_freq=5000, high_gain=15)]), "pad": pad(-14, [F, AM, C, G]), "drums": drums(-14, hits(KICK, R4, (0, 8), 96) + hits(CLAP, R4, (4, 12), 70))}, "vocal", fx(threshold=-24, range=14), fx(threshold=-60, range=24))
# 歌の合間に、息の代わりの雑音(録音の終わりの静かな所を、クリップの音量で大きくしたもの)を足した歌
BREATHS = [{"media": "voice_female", "start": s, "offset": 384600, "length": n, "gain_db": 22, "fade_in": n * 2 // 3, "fade_out": n // 4} for s, n in ((round(7.58 * 960), 10000), (round(15.25 * 960), 17600))]
demo("breath", "息つぎのすきま", "室内楽ポップ", FEMALE, {"vocal": sing("voice_female", -4, extra=BREATHS, end=15.2, pre=[pre("eq", hp_on=True, hp_freq=200)]), "keys": soft(-14, [C, F, AM, G], ((0, 5, 72), (8, 4, 62)))}, "vocal", fx(amount=24), fx(amount=40, sensitivity=1))
# 低い音を持ち上げて、マイクに近すぎる録音のようにした歌
demo("plosive", "マイクに近い夜", "ジャズバラード", FEMALE, {"vocal": sing("voice_female", -5, pre=[pre("eq", low_freq=140, low_gain=18)]), "keys": soft(-10, [AM, F, C, G]), "drums": drums(-15, hits(HAT, R4, (0, 4, 6, 8, 12, 14), 60))}, "vocal", fx(amount=24, sensitivity=.8), fx(amount=30, sensitivity=1, freq=300))
# 言葉ごとに、クリップの音量をばらばらにした歌
demo("leveler", "近づいたり離れたり", "フォークポップ", FEMALE, {"vocal": sing("voice_female", -3, ((0, 1), (4, -10), (6, 0), (8, -12), (10, 0), (12, -11))), "keys": soft(-10, [C, C, AM, G]), "drums": drums(-13, BEAT)}, "vocal", fx(target=-20, range=10, speed=90), fx(target=-20, range=18, speed=50))

# ---- 声を変える ----
demo("voice", "ふたごの声", "カワイイ・フューチャーベース", FEMALE, {"vocal": sing("voice_female", -4), "chords": pack("コード", "future.saw", BLUE, -15, stabs([F, G, AM, C], [(0, 5.5, 100), (6, 1.5, 76), (10, 5, 96)]), reverb_send=0), "drums": drums(-10, HALF)}, "vocal", fx(formant=3), fx(pitch=7, formant=10))
demo("harmony", "三人いるみたい", "コーラスポップ", FEMALE, {"vocal": sing("voice_female", -6), "keys": soft(-11, [C, AM, C, G]), "bass": sub(-14, (36, 33, 36, 31))}, "vocal", fx(v1_level=-5, v1_pan=-.7, v2_on=True, v2_level=-6, v2_pan=.7), fx(dry=-8, v1_level=3, v1_interval="octave_up", v1_humanize=1, v1_detune=40, v2_on=True, v2_level=3, v2_interval="fifth_up", v2_detune=-40, v2_humanize=1, v2_delay=90, v3_on=True, v3_level=0, v4_on=True, v4_level=0))
# 和音のトラックを「音程を取るトラック」に選び、声に和音を弾かせる
demo("vocoder", "しゃべるシンセ", "エレクトロ", FEMALE, {"vocal": sing("voice_female", -5), "chords": pad(-19, [(48, 55, 60, 64), (45, 52, 57, 60), (41, 53, 57, 60), (43, 55, 59, 62)]), "bass": sub(-13, (36, 33, 29, 31)), "drums": drums(-9, FOUR)}, "vocal", fx(carrier="supersaw", source="midi", midi="chords", bands=28, sibilance=.7), fx(carrier="square", source="midi", midi="chords", bands=8, attack=50, release=300, sibilance=0))
demo("vocal_dist", "割れたメガネ", "ハイパーポップ", MALE, {"vocal": sing("voice_male", 1), "bass": pack("ベース", "hyper.bass", GREEN, -13, line([[(s, 1.6, r) for s in (0, 3, 6, 10)] for r in (36, 33, 29, 31)]), drive_db=12, glide_ms=0), "drums": drums(-11, HALF)}, "vocal", fx(.7, type="hard_clip", drive=20, tone=9000), fx(type="wavefold", drive=36, bits=5, rate=9000))
demo("speaker", "もしもし、きこえる？", "インディーポップ", FEMALE, {"vocal": sing("voice_female", -4), "keys": soft(-12, [C, F, C, G]), "drums": drums(-13, BEAT)}, "vocal", fx(drive=9, noise=.1), fx(type="broken", drive=24, noise=.6, output=8))

# ---- 声で遊ぶ ----
demo("reverse", "さかさまの川", "アンビエント", FEMALE, {"vocal": sing("voice_female", -4), "pad": pad(-13, [AM, F, C, G])}, "vocal", fx(.5, sync="1/8", fade=15), fx(sync="1/1"))
demo("stutter", "ボ、ボ、ボート", "エレクトロハウス", FEMALE, {"vocal": sing("voice_female", -5), "chords": pack("コード", "future.saw", BLUE, -17, stabs([C, AM, F, G], [(2, 1.5), (6, 1.5), (10, 1.5), (14, 1.5)], 92), reverb_send=0), "drums": drums(-10, FOUR)}, "vocal", fx(at_end=True, length="1/2"), fx(at_end=True, length="1/1", rate="1/64", gate=.4, window="1/1", pitch=1), home="clip")
demo("glitch", "バグった川くだり", "グリッチホップ", MALE, {"vocal": sing("voice_male", 1), "bass": sub(-13, (36, 33, 29, 31), ((0, 3), (6, 2), (10, 4))), "drums": drums(-12, HALF)}, "vocal", fx(chance=.3, crush=.15, pitch=5, seed=7), fx(chance=1, rate="1/32", repeat=1, reverse=.6, crush=1, pitch=24))
demo("pitch_bend", "ボートが沈む", "トラップポップ", FEMALE, {"vocal": sing("voice_female", -4), "bell": pack("ベル", "kawaii.bell", VIOLET, -15, line([[(0, 2, 84), (6, 2, 79)], [(0, 2, 81), (6, 2, 76)], [(0, 2, 84), (6, 2, 81)], [(0, 2, 79), (6, 4, 83)]])), "drums": drums(-11, HALF)}, "vocal", fx(range=10), fx(range=36, length="2/1", curve=.6), home="clip")
demo("granular", "霧になった歌", "アンビエント・テクノ", FEMALE, {"vocal": sing("voice_female", -4), "pad": pad(-15, [C, AM, F, G]), "drums": drums(-14, hits(KICK, R4, (0, 4, 8, 12), 90))}, "vocal", fx(.45, size=140, density=8, spray=150), fx(size=30, density=3, spray=500, pitch_random=12, spread=1, reverse=.6))
demo("rhythm_gate", "きざむ声", "トランス", FEMALE, {"vocal": sing("voice_female", -4), "pad": pad(-14, [AM, F, C, G]), "drums": drums(-11, FOUR)}, "vocal", fx(depth=.85, length=.6, pattern="gallop"), fx(rate="1/32", length=.1, smooth=1))

# ==== 検査 ====
def check():
    here = pathlib.Path(__file__).parent
    spec, packs = (json.loads((here / f).read_text(encoding="utf-8")) for f in ("spec.json", "instruments.json"))
    def params(defs, p, at, refs=()):
        for k, v in p.items():
            d = defs.get(k); assert d, f"{at}: {k} は無い"
            if d["type"] == "track": assert v in refs, f"{at}: {k}={v}"
            elif d["type"] == "pattern": assert isinstance(v, str) and 1 <= len(v.split(",")) <= 64 and all(0 <= float(x) <= 1 for x in v.split(",")), f"{at}: {k}={v}"
            elif "options" in d: assert v in d["options"], f"{at}: {k}={v}"
            elif isinstance(d["default"], bool): assert isinstance(v, bool), f"{at}: {k}={v}"
            else: assert isinstance(v, (int, float)) and not isinstance(v, bool) and d["min"] <= v <= d["max"], f"{at}: {k}={v}"
    assert set(DEMOS) == set(spec["effects"]), set(DEMOS) ^ set(spec["effects"])
    assert len({d["title"] for d in DEMOS.values()}) == len(DEMOS), "題名の重複"
    for type, d in DEMOS.items():
        end, clips = d["bars"] * BAR, d["on"] == "clips"
        assert 2 <= len(d["tracks"]) <= 4 and d.get("home") in (None, "clip") and d["bars"] == (8 if clips else 4), type
        assert d["on"] in (*d["tracks"], "mix", "clips") and clips == ("split" in d) and d.get("split", 1) < d["bars"], type
        for ref, t in d["tracks"].items():
            at = f"{type}.{ref}"
            if "clips" in t:
                assert not t["notes"] and d["on"] == ref and t["clips"] == sorted(t["clips"], key=lambda c: c["start"]), at
                for e in t.get("pre", ()): params(spec["effects"][e["type"]]["params"], e["params"], at); assert e["type"] != type, at
                for c in t["clips"]:
                    bpm, _, total, _ = VOICES[c["media"]]; assert bpm == d["bpm"], f"{at}: 曲のテンポが素材と違う"
                    assert 0 <= c["start"] < end and c["offset"] >= 0 and c["length"] > c["fade_in"] + c["fade_out"] and c["offset"] + c["length"] <= total and frame(c["media"], c["start"]) + c["length"] <= frame(c["media"], end) + 1 and -96 <= c["gain_db"] <= 36, f"{at}: {c}"
                continue
            i = t["instrument"]
            if i["type"] == "pack":
                assert packs[i["id"]]["kind"] != "sampled", at  # 録音音源は導入されていないことがある
                params(packs[i["id"]]["params"], i.get("params", {}), at)
            else:
                assert i.get("preset") is None or i["preset"] in spec["synth"]["presets"], at
                params(spec["synth"]["params"], i.get("params", {}), at)
            assert t["notes"], at
            for n in t["notes"]:
                assert 0 <= n["start"] and n["duration"] > 0 and n["start"] + n["duration"] <= end and 1 <= n["velocity"] <= 127 and 0 <= n["pitch"] <= 127, f"{at}: {n}"
                if clips: assert (n["start"] < d["split"] * BAR) == (n["start"] + n["duration"] <= d["split"] * BAR), f"{at}: 分け目をまたぐ {n}"
                if i.get("id") == "drums.pop": assert n["pitch"] in {p["note"] for p in packs["drums.pop"]["pads"]}, f"{at}: {n}"
            assert len({(n["pitch"], n["start"]) for n in t["notes"]}) == len(t["notes"]), f"{at}: 同じ音が重なる"
            for cc, pts in t.get("cc", {}).items():
                assert all(a["tick"] < b["tick"] for a, b in zip(pts, pts[1:])) and 0 <= pts[0]["tick"] and pts[-1]["tick"] <= end and (cc != "bend" or all(-12 <= p["value"] <= 12 for p in pts)), f"{at}: {cc}"
        for k in ("good", "much"):
            params(spec["effects"][type]["params"], d[k]["params"], f"{type}.{k}", d["tracks"]); assert 0 < d[k].get("mix", 1) <= 1, type
            for q, v in d[k]["params"].items(): assert v != spec["effects"][type]["params"][q]["default"], f"{type}.{k}: {q} は既定値と同じなので書かない"
        assert d["good"] != d["much"], type

if __name__ == "__main__":
    check()
    s = json.dumps({"version": 1, "demos": DEMOS}, ensure_ascii=False, separators=(",", ":"))
    pathlib.Path(__file__).with_name("effects.json").write_text(s + "\n", encoding="utf-8", newline="\n"); print(len(DEMOS), "demos,", len(s), "bytes")
