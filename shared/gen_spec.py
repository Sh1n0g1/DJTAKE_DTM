"""spec.json を生成する。パラメータ定義を変えるときはこのファイルを編集して `python shared/gen_spec.py` を実行。"""
import json, pathlib

def f(en, ja, lo, hi, d, unit="", log=False): return dict(type="float", label=en, label_ja=ja, min=lo, max=hi, default=d, unit=unit, log=log)
def e(en, ja, opts, d): return dict(type="enum", label=en, label_ja=ja, options=opts, default=d)
def b(en, ja, d): return dict(type="bool", label=en, label_ja=ja, default=d)
def stepped(d): return d | {"step": True}   # オートメーションで段階的に切り替えられる(点の値は選択肢の番号)
def pat(x): return ",".join(x.replace(" ", ""))   # "1101 1011" → "1,1,0,1,..."
def s(en, ja): return dict(type="track", label=en, label_ja=ja, default="")

SYNC = ["free", "1/1", "1/2", "1/2.", "1/2t", "1/4", "1/4.", "1/4t", "1/8", "1/8.", "1/8t", "1/16", "1/16.", "1/16t", "1/32"]
KEYS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
SCALES = {"chromatic": list(range(12)), "major": [0,2,4,5,7,9,11], "minor": [0,2,3,5,7,8,10], "harmonic_minor": [0,2,3,5,7,8,11],
          "dorian": [0,2,3,5,7,9,10], "mixolydian": [0,2,4,5,7,9,10], "lydian": [0,2,4,6,7,9,11], "phrygian": [0,1,3,5,7,8,10],
          "major_pentatonic": [0,2,4,7,9], "minor_pentatonic": [0,3,5,7,10]}
FREQ = lambda en, ja, d: f(en, ja, 20, 20000, d, "Hz", True)

fx = {
 "eq": ("Parametric EQ", "パラメトリックEQ", {
    "hp_on": b("HP On", "HPオン", False), "hp_freq": FREQ("HP Freq", "HP周波数", 30),
    "low_freq": FREQ("Low Freq", "Low周波数", 100), "low_gain": f("Low Gain", "Lowゲイン", -24, 24, 0, "dB"),
    "mid1_freq": FREQ("Mid1 Freq", "Mid1周波数", 400), "mid1_gain": f("Mid1 Gain", "Mid1ゲイン", -24, 24, 0, "dB"), "mid1_q": f("Mid1 Q", "Mid1 Q", .1, 18, 1, "", True),
    "mid2_freq": FREQ("Mid2 Freq", "Mid2周波数", 2500), "mid2_gain": f("Mid2 Gain", "Mid2ゲイン", -24, 24, 0, "dB"), "mid2_q": f("Mid2 Q", "Mid2 Q", .1, 18, 1, "", True),
    "high_freq": FREQ("High Freq", "High周波数", 8000), "high_gain": f("High Gain", "Highゲイン", -24, 24, 0, "dB"),
    "lp_on": b("LP On", "LPオン", False), "lp_freq": FREQ("LP Freq", "LP周波数", 18000)}),
 "compressor": ("Compressor", "コンプレッサー", {
    "threshold": f("Threshold", "スレッショルド", -60, 0, -18, "dB"), "ratio": f("Ratio", "レシオ", 1, 30, 4, ":1", True),
    "attack": f("Attack", "アタック", .1, 200, 10, "ms", True), "release": f("Release", "リリース", 5, 2000, 120, "ms", True),
    "knee": f("Knee", "ニー", 0, 24, 6, "dB"), "makeup": f("Makeup", "メイクアップ", -12, 36, 0, "dB"),
    "sidechain": s("Sidechain", "サイドチェーン")}),
 "limiter": ("Limiter", "リミッター", {"gain": f("Input Gain", "入力ゲイン", -12, 36, 0, "dB"), "ceiling": f("Ceiling", "シーリング", -24, 0, -1, "dB"),
    "release": f("Release", "リリース", 5, 1000, 80, "ms", True)}),
 "gate": ("Noise Gate", "ノイズゲート", {"threshold": f("Threshold", "スレッショルド", -80, 0, -45, "dB"), "attack": f("Attack", "アタック", .1, 100, 1, "ms", True),
    "hold": f("Hold", "ホールド", 0, 500, 40, "ms"), "release": f("Release", "リリース", 5, 2000, 100, "ms", True), "range": f("Range", "減衰量", -90, 0, -80, "dB")}),
 "reverb": ("Reverb", "リバーブ", {"decay": f("Decay", "ディケイ", .1, 15, 2, "s", True), "size": f("Size", "サイズ", .2, 2, 1), "predelay": f("Pre-delay", "プリディレイ", 0, 200, 15, "ms"),
    "damping": FREQ("Damping", "高域減衰", 7000), "low_cut": FREQ("Low Cut", "ローカット", 180), "width": f("Width", "広がり", 0, 1, 1)}),
 "delay": ("Delay", "ディレイ", {"sync": e("Sync", "同期", SYNC, "1/8."), "time": f("Time", "タイム", 1, 2000, 300, "ms", True), "feedback": f("Feedback", "フィードバック", 0, .98, .35),
    "ping_pong": b("Ping-pong", "ピンポン", True), "low_cut": FREQ("Low Cut", "ローカット", 200), "high_cut": FREQ("High Cut", "ハイカット", 8000)}),
 "chorus": ("Chorus", "コーラス", {"rate": f("Rate", "レート", .02, 10, .8, "Hz", True), "depth": f("Depth", "デプス", 0, 10, 3, "ms"), "delay": f("Delay", "ディレイ", 1, 40, 12, "ms"), "spread": f("Spread", "広がり", 0, 1, 1)}),
 "flanger": ("Flanger", "フランジャー", {"rate": f("Rate", "レート", .02, 10, .3, "Hz", True), "depth": f("Depth", "デプス", 0, 5, 2, "ms"), "delay": f("Delay", "ディレイ", .1, 10, 1, "ms"), "feedback": f("Feedback", "フィードバック", -.95, .95, .6)}),
 "phaser": ("Phaser", "フェイザー", {"rate": f("Rate", "レート", .02, 10, .4, "Hz", True), "center": FREQ("Center", "中心周波数", 900), "depth": f("Depth", "デプス", 0, 4, 2, "oct"), "feedback": f("Feedback", "フィードバック", -.95, .95, .5)}),
 "distortion": ("Distortion", "ディストーション", {"mode": e("Mode", "モード", ["hard", "fold", "fuzz", "rectify", "sine"], "hard"), "drive": f("Drive", "ドライブ", 0, 60, 18, "dB"),
    "bias": f("Bias", "バイアス", -1, 1, 0), "tone": FREQ("Tone", "トーン", 16000), "output": f("Output", "出力", -36, 12, -6, "dB")}),
 "saturation": ("Saturation", "サチュレーション", {"drive": f("Drive", "ドライブ", 0, 36, 6, "dB"), "warmth": f("Warmth", "偶数倍音", 0, 1, .2), "output": f("Output", "出力", -24, 12, -2, "dB")}),
 "bitcrusher": ("Bitcrusher", "ビットクラッシャー", {"bits": f("Bits", "ビット", 1, 16, 8, "bit"), "rate": f("Sample Rate", "サンプルレート", 200, 48000, 11025, "Hz", True), "jitter": f("Jitter", "ジッター", 0, 1, 0)}),
 "highpass": ("High Pass Filter", "ハイパスフィルター", {"freq": FREQ("Frequency", "周波数", 120), "q": f("Resonance", "レゾナンス", .1, 18, .707, "", True), "slope": e("Slope", "傾斜", ["12", "24"], "12")}),
 "lowpass": ("Low Pass Filter", "ローパスフィルター", {"freq": FREQ("Frequency", "周波数", 8000), "q": f("Resonance", "レゾナンス", .1, 18, .707, "", True), "slope": e("Slope", "傾斜", ["12", "24"], "12")}),
 "width": ("Stereo Width", "ステレオ幅", {"width": f("Width", "幅", 0, 2, 1.2), "mono_below": f("Mono Below", "低域モノ化", 0, 500, 0, "Hz")}),
 "autotune": ("Auto-Tune", "オートチューン", {"key": e("Key", "キー", KEYS, "C"), "scale": e("Scale", "スケール", list(SCALES), "chromatic"),
    "speed": f("Retune Speed", "リチューン速度", 0, 400, 0, "ms"), "amount": f("Amount", "補正量", 0, 1, 1), "transpose": f("Transpose", "移調", -24, 24, 0, "st"),
    "reference": f("A4", "基準A4", 400, 480, 440, "Hz"), "min_freq": f("Min Freq", "最低検出音", 60, 400, 75, "Hz"), "max_freq": f("Max Freq", "最高検出音", 300, 1500, 1100, "Hz")}),
 "ott": ("OTT Multiband", "OTTマルチバンド", {"depth": f("Depth", "デプス", 0, 1, .5), "time": f("Time", "タイム", .1, 4, 1, "x", True), "low": f("Low", "Low", -24, 24, 0, "dB"),
    "mid": f("Mid", "Mid", -24, 24, 0, "dB"), "high": f("High", "High", -24, 24, 0, "dB"), "output": f("Output", "出力", -36, 12, -6, "dB")}),
 "pump": ("Pump (Ducking)", "ポンプ(ダッキング)", {"sync": e("Rate", "周期", SYNC[1:], "1/4"), "depth": f("Depth", "デプス", 0, 1, .85), "curve": f("Curve", "カーブ", .2, 6, 1.6, "", True), "attack": f("Attack", "アタック", 0, 50, 3, "ms"), "length": f("Length", "長さ", .1, 1, .9)}),
 # only: その場所でだけ意味がある項目(clip=クリップ、track=トラック)。画面はもう片方で出さない
 "tape_stop": ("Tape Stop", "テープストップ", {"at_end": b("Stop at Clip End", "クリップの終わりで止める", True) | {"only": "clip"}, "stop": f("Stop", "停止", 0, 1, 0) | {"only": "track"},
    "length": e("Length", "止まる長さ", ["1/16", "1/8", "1/4", "1/2", "1/1", "2/1"], "1/4"), "curve": f("Curve", "カーブ", .3, 4, 1, "", True)}),
}

# 長い順。オートメーションの値はこの並びの番号なので、途中に足したり並べ替えたりしない
GATE_RATES = ["1/1.", "1/1", "1/2.", "1/1t", "1/2", "1/4.", "1/2t", "1/4", "1/8.", "1/4t", "1/8", "1/16.", "1/8t", "1/16", "1/32.", "1/16t", "1/32", "1/64.", "1/32t", "1/64", "1/64t"]
fx["trance_gate"] = ("Trance Gate", "トランスゲート", {
    "sync": b("Sync", "テンポに同期", True), "rate": stepped(e("Rate", "レート", GATE_RATES, "1/16")), "frequency": f("Frequency", "周波数", .1, 50, 8, "Hz", True),
    "gate_length": f("Gate Length", "ゲートの長さ", .01, 1, .5), "depth": f("Depth", "デプス", 0, 1, 1), "attack": f("Attack", "アタック", 0, 100, 2, "ms"), "release": f("Release", "リリース", 0, 200, 5, "ms"),
    "swing": f("Swing", "スウィング", 0, .75, 0), "shape": e("Shape", "形", ["hard", "soft", "linear", "exponential", "pump"], "soft"), "steps": e("Steps", "ステップ数", ["4", "8", "16", "32", "64"], "16"), "offset": f("Offset", "開始位置", 0, 63, 0),
    "pattern": dict(type="pattern", label="Pattern", label_ja="パターン", default=pat("1" * 16), description="ステップごとの音量。0〜1をカンマで並べた文字列(1〜64個)。APIでは数値の配列や \"1101 1011\" の形でも渡せる。ステップ数より短い時は、くり返す")})

# ---- ボーカル用のエフェクト。契約は docs/VOCAL.md ----
PKEYS, PSCALES = ["project", *KEYS], ["project", *SCALES, "custom"]   # project=曲のキー・スケールに合わせる
QUALITY = e("Quality", "品質", ["low_latency", "balanced", "high"], "balanced")   # 遅延と音質の兼ね合い。再生と書き出しで同じ値を使う
KEYSCALE = {"key": e("Key", "キー", PKEYS, "project"), "scale": e("Scale", "スケール", PSCALES, "project")}
CUSTOM = {f"note_{i}": b(k, k, True) for i, k in enumerate(KEYS)}   # scale=custom の時に使う音(キーに関係なく、音名そのもの)
VOICE = lambda i, on, iv, lv, pan, dl, dt: {f"v{i}_on": b(f"Voice {i}", f"声{i}", on), f"v{i}_interval": e(f"V{i} Interval", f"声{i} 音程", INTERVALS, iv),
    f"v{i}_pitch": f(f"V{i} Pitch", f"声{i} 移調", -24, 24, 0, "st"), f"v{i}_formant": f(f"V{i} Formant", f"声{i} フォルマント", -12, 12, 0, "st"), f"v{i}_level": f(f"V{i} Level", f"声{i} 音量", -48, 12, lv, "dB"),
    f"v{i}_pan": f(f"V{i} Pan", f"声{i} パン", -1, 1, pan), f"v{i}_delay": f(f"V{i} Delay", f"声{i} 遅れ", 0, 100, dl, "ms"), f"v{i}_detune": f(f"V{i} Detune", f"声{i} デチューン", -100, 100, dt, "cent"), f"v{i}_humanize": f(f"V{i} Humanize", f"声{i} ゆらぎ", 0, 1, .3)}
INTERVALS = ["unison", "octave_up", "octave_down", "third_up", "third_down", "fifth_up", "fifth_down", "custom", "midi"]   # 3度・5度はキーとスケールの中の音で数える。customは移調の値だけ
vocal_fx = {
 "vocal_tune": ("Auto Pitch Correction", "ボーカル音程補正", {"mode": e("Mode", "モード", ["natural", "smooth", "hard", "robot", "midi"], "natural"), **KEYSCALE,
    "speed": f("Retune Speed", "リチューン速度", 0, 400, 80, "ms"), "amount": f("Correction", "補正量", 0, 1, .6), "humanize": f("Humanize", "ヒューマナイズ", 0, 1, .8), "vibrato": f("Vibrato", "ビブラート", 0, 2, 1),
    "offset": f("Pitch Offset", "音程の微調整", -100, 100, 0, "cent"), "formant_preserve": b("Formant Preserve", "声質を保つ", True), "midi": s("MIDI Source", "音程を取るトラック"),
    "robot_note": f("Robot Note", "ロボットの音高", 24, 84, 48), "quality": QUALITY, **CUSTOM}),
 "voice": ("Pitch / Formant Shift", "ピッチ・フォルマント", {"pitch": f("Pitch", "ピッチ", -24, 24, 0, "st"), "fine": f("Fine", "微調整", -100, 100, 0, "cent"), "formant": f("Formant", "フォルマント", -12, 12, 0, "st"),
    "formant_preserve": b("Formant Preserve", "声質を保つ", True), "quality": QUALITY}),
 "vocal_dist": ("Vocal Distortion", "ボーカル歪み", {"type": e("Type", "種類", ["soft_clip", "hard_clip", "overdrive", "tube", "wavefold", "digital"], "soft_clip"), "input": f("Input Gain", "入力ゲイン", -24, 24, 0, "dB"), "drive": f("Drive", "ドライブ", 0, 48, 6, "dB"),
    "threshold": f("Threshold", "スレッショルド", -36, 0, 0, "dB"), "bits": f("Bit Depth", "ビット", 1, 24, 24, "bit"), "rate": f("Downsample Rate", "サンプルレート", 500, 48000, 48000, "Hz", True), "tone": FREQ("Tone", "トーン", 16000),
    "oversampling": e("Oversampling", "オーバーサンプリング", ["off", "2x", "4x"], "4x"), "auto_gain": b("Auto Gain", "音量を自動で合わせる", True), "output": f("Output Gain", "出力ゲイン", -36, 12, 0, "dB")}),
 "deesser": ("De-Esser", "ディエッサー", {"freq": f("Frequency", "周波数", 2000, 14000, 6500, "Hz", True), "threshold": f("Threshold", "スレッショルド", -60, 0, -30, "dB"), "range": f("Range", "最大の減衰", 0, 24, 8, "dB"), "listen": b("Listen", "削る音を聴く", False)}),
 "breath": ("Breath Reduction", "ブレス除去", {"amount": f("Reduction", "減衰量", 0, 40, 12, "dB"), "sensitivity": f("Sensitivity", "感度", 0, 1, .5)}),
 "plosive": ("Plosive Reduction", "ポップノイズ除去", {"amount": f("Reduction", "減衰量", 0, 30, 15, "dB"), "sensitivity": f("Sensitivity", "感度", 0, 1, .5), "freq": f("Frequency", "周波数", 60, 300, 150, "Hz", True)}),
 "leveler": ("Volume Leveling", "音量そろえ", {"target": f("Target", "目標の音量", -36, -6, -18, "dB"), "range": f("Range", "動かす幅", 0, 18, 9, "dB"), "speed": f("Speed", "速さ", 50, 2000, 400, "ms", True)}),
 "harmony": ("Doubler / Harmony", "ダブラー・ハーモニー", {**KEYSCALE, "dry": f("Lead Level", "元の声の音量", -60, 6, 0, "dB"), "midi": s("MIDI Source", "音程を取るトラック"), "width": f("Width", "広がり", 0, 2, 1),
    **VOICE(1, True, "third_up", -8, -.5, 12, 0), **VOICE(2, False, "third_down", -8, .5, 18, 0), **VOICE(3, False, "fifth_up", -10, -.8, 22, 0), **VOICE(4, False, "octave_down", -10, .8, 28, 0), "quality": QUALITY, **CUSTOM}),
 "vocoder": ("Vocoder", "ボコーダー", {"carrier": e("Carrier", "元になる音", ["saw", "square", "supersaw", "noise", "robot", "talkbox"], "saw"), "source": e("Notes", "音程", ["voice", "fixed", "midi"], "voice"), "midi": s("MIDI Source", "音程を取るトラック"),
    "note": f("Fixed Note", "固定の音高", 24, 84, 48), "chord": e("Chord", "和音", ["single", "octaves", "fifth", "major", "minor", "project_triad"], "single"), **KEYSCALE, "bands": f("Bands", "バンド数", 8, 32, 20),
    "attack": f("Attack", "アタック", .5, 50, 3, "ms", True), "release": f("Release", "リリース", 5, 300, 30, "ms", True), "formant": f("Formant", "フォルマント", -12, 12, 0, "st"), "sibilance": f("Sibilance", "子音の量", 0, 1, .4), "output": f("Output", "出力", -24, 24, 0, "dB")}),
 "speaker": ("Telephone / Radio", "電話・ラジオ・拡声器", {"type": e("Type", "種類", ["telephone", "megaphone", "radio", "broken"], "telephone"), "drive": f("Drive", "ドライブ", 0, 36, 6, "dB"), "noise": f("Noise", "ノイズ", 0, 1, 0), "tone": f("Tone", "明るさ", -1, 1, 0), "output": f("Output", "出力", -24, 12, 0, "dB")}),
 "reverse": ("Reverse", "リバース", {"sync": e("Length", "長さ", ["1/16", "1/8", "1/4", "1/2", "1/1"], "1/4"), "fade": f("Fade", "つなぎ", 1, 50, 8, "ms")}),
 "stutter": ("Stutter", "スタッター", {"on": f("On", "オン", 0, 1, 1), "rate": e("Rate", "細かさ", ["1/4", "1/8", "1/8t", "1/16", "1/16t", "1/32", "1/64"], "1/16"), "window": e("Window", "くり返す長さ", ["1/4", "1/2", "1/1", "hold"], "1/2"), "gate": f("Gate", "音の長さ", .1, 1, .9), "pitch": f("Pitch Step", "1回ごとの移調", -12, 12, 0, "st"),
    "at_end": b("Only at Clip End", "クリップの終わりだけ", False) | {"only": "clip"}, "length": e("End Length", "終わりの長さ", ["1/8", "1/4", "1/2", "1/1"], "1/4") | {"only": "clip"}}),
 "glitch": ("Glitch", "グリッチ", {"rate": e("Rate", "細かさ", ["1/4", "1/8", "1/16", "1/32"], "1/16"), "chance": f("Chance", "起きる割合", 0, 1, .4), "repeat": f("Repeat", "くり返し", 0, 1, .6), "reverse": f("Reverse", "逆再生", 0, 1, .3), "crush": f("Crush", "粗さ", 0, 1, .3), "pitch": f("Pitch", "音程の跳び", 0, 24, 12, "st"), "seed": f("Seed", "パターン", 1, 99, 1)}),
 "pitch_bend": ("Pitch Drop / Rise", "ピッチドロップ・ライズ", {"direction": e("Direction", "向き", ["drop", "rise"], "drop"), "range": f("Range", "幅", 1, 36, 12, "st"), "length": e("Length", "長さ", ["1/8", "1/4", "1/2", "1/1", "2/1"], "1/2"), "curve": f("Curve", "カーブ", .3, 4, 1.5, "", True),
    "at_end": b("At Clip End", "クリップの終わりで動かす", True) | {"only": "clip"}, "amount": f("Amount", "かかり具合", 0, 1, 0) | {"only": "track"}}),
 "granular": ("Granular", "グラニュラー", {"size": f("Grain Size", "粒の長さ", 10, 300, 80, "ms", True), "density": f("Density", "粒の密度", 1, 16, 6), "spray": f("Spray", "散らばり", 0, 500, 60, "ms"), "pitch": f("Pitch", "ピッチ", -24, 24, 0, "st"), "pitch_random": f("Pitch Random", "ピッチのばらつき", 0, 12, 0, "st"), "spread": f("Spread", "広がり", 0, 1, .7), "freeze": f("Freeze", "停止", 0, 1, 0), "reverse": f("Reverse", "逆再生の割合", 0, 1, 0)}),
 "rhythm_gate": ("Rhythm Gate", "リズムゲート", {"rate": e("Rate", "細かさ", ["1/4", "1/8", "1/8t", "1/16", "1/16t", "1/32"], "1/16"), "pattern": e("Pattern", "パターン", ["all", "offbeat", "gallop", "tresillo", "dotted", "build"], "all"), "depth": f("Depth", "デプス", 0, 1, 1), "length": f("Length", "音の長さ", .05, 1, .5), "smooth": f("Smooth", "なめらかさ", .5, 50, 3, "ms", True)}),
}
fx |= vocal_fx

WAVES = ["sine", "square", "sawtooth", "triangle", "pulse25", "pulse12", "noise", "off"]
synth = {
 "osc1_wave": e("Osc1 Wave", "Osc1波形", WAVES, "sawtooth"), "osc1_level": f("Osc1 Level", "Osc1レベル", 0, 1, .8), "osc1_semi": f("Osc1 Semi", "Osc1半音", -36, 36, 0, "st"),
 "osc2_wave": e("Osc2 Wave", "Osc2波形", WAVES, "off"), "osc2_level": f("Osc2 Level", "Osc2レベル", 0, 1, .5), "osc2_semi": f("Osc2 Semi", "Osc2半音", -36, 36, 0, "st"), "osc2_fine": f("Osc2 Fine", "Osc2微調整", -100, 100, 0, "cent"),
 "unison": f("Unison", "ユニゾン", 1, 9, 1), "detune": f("Detune", "デチューン", 0, 100, 18, "cent"), "spread": f("Spread", "広がり", 0, 1, .7),
 "sub_level": f("Sub Level", "サブ", 0, 1, 0), "noise_level": f("Noise", "ノイズ", 0, 1, 0), "fm_amount": f("FM (Osc2→1)", "FM量", 0, 8, 0),
 "attack": f("Attack", "アタック", 0, 5000, 4, "ms"), "decay": f("Decay", "ディケイ", 1, 8000, 200, "ms", True), "sustain": f("Sustain", "サステイン", 0, 1, .8), "release": f("Release", "リリース", 1, 8000, 120, "ms", True),
 "filter_type": e("Filter", "フィルター", ["lowpass", "highpass", "bandpass", "off"], "lowpass"), "cutoff": FREQ("Cutoff", "カットオフ", 12000), "resonance": f("Resonance", "レゾナンス", .3, 18, .7, "", True),
 "fenv_amount": f("Filter Env", "フィルターEnv量", -8, 8, 0, "oct"), "fenv_attack": f("F.Attack", "F.アタック", 0, 5000, 1, "ms"), "fenv_decay": f("F.Decay", "F.ディケイ", 1, 8000, 250, "ms", True), "fenv_sustain": f("F.Sustain", "F.サステイン", 0, 1, 0), "keytrack": f("Key Track", "キートラック", 0, 1, 0),
 "penv_amount": f("Pitch Env", "ピッチEnv量", -60, 60, 0, "st"), "penv_decay": f("P.Decay", "P.ディケイ", 1, 2000, 60, "ms", True),
 "lfo_wave": e("LFO Wave", "LFO波形", ["sine", "square", "sawtooth", "triangle"], "sine"), "lfo_sync": e("LFO Sync", "LFO同期", SYNC, "free"), "lfo_rate": f("LFO Rate", "LFOレート", .02, 40, 5, "Hz", True),
 "lfo_pitch": f("LFO→Pitch", "LFO→ピッチ", 0, 12, 0, "st"), "lfo_filter": f("LFO→Filter", "LFO→フィルター", 0, 6, 0, "oct"), "lfo_amp": f("LFO→Amp", "LFO→音量", 0, 1, 0),
 "burst": f("Burst", "連打", 1, 6, 1), "drive": f("Drive", "ドライブ", 0, 48, 0, "dB"), "fixed_pitch": f("Fixed Pitch", "固定音高(0=無効)", 0, 127, 0),
 "mono": b("Mono", "モノ", False), "portamento": f("Portamento", "ポルタメント", 0, 1000, 0, "ms"), "velocity_sens": f("Velocity Sens", "ベロシティ感度", 0, 1, .7), "gain": f("Gain", "ゲイン", -36, 12, -8, "dB"),
}
P = {
 "Synth Bass": dict(osc1_wave="sawtooth", osc2_wave="square", osc2_level=.4, sub_level=.6, cutoff=500, resonance=1.6, fenv_amount=2.5, fenv_decay=180, sustain=.7, decay=250, release=80, mono=True, portamento=25),
 "Synth Lead": dict(osc1_wave="sawtooth", osc2_wave="square", osc2_level=.4, osc2_fine=7, unison=3, detune=12, cutoff=6000, lfo_pitch=.12, release=150, mono=True, portamento=30),
 "Pad": dict(osc1_wave="sawtooth", osc2_wave="triangle", osc2_semi=12, unison=5, detune=20, cutoff=1800, attack=500, decay=1500, release=1200, lfo_filter=.4, lfo_rate=.2, gain=-12),
 "Pluck": dict(osc1_wave="sawtooth", osc2_wave="square", osc2_semi=12, osc2_level=.3, unison=3, cutoff=900, fenv_amount=4, fenv_decay=160, attack=0, decay=350, sustain=0, release=250),
 "Electric Keys": dict(osc1_wave="sine", osc2_wave="sine", osc2_semi=0, osc2_level=0, fm_amount=1.2, sub_level=.1, attack=1, decay=2200, sustain=.15, release=300, lfo_amp=.15, lfo_rate=4.5, filter_type="off"),
 "Kick": dict(osc1_wave="sine", osc1_level=1, attack=0, decay=320, sustain=0, release=40, penv_amount=36, penv_decay=45, fixed_pitch=31, drive=10, filter_type="off", mono=True, gain=-3, velocity_sens=.5),
 "Snare": dict(osc1_wave="triangle", osc1_level=.6, noise_level=.8, attack=0, decay=170, sustain=0, release=60, penv_amount=14, penv_decay=30, fixed_pitch=55, filter_type="highpass", cutoff=180, drive=6, gain=-5),
 "Hi-Hat": dict(osc1_wave="off", noise_level=1, attack=0, decay=45, sustain=0, release=25, filter_type="highpass", cutoff=8000, resonance=1.2, fixed_pitch=60, gain=-9),
 "Open Hat": dict(osc1_wave="off", noise_level=1, attack=0, decay=320, sustain=0, release=120, filter_type="highpass", cutoff=7000, resonance=1.2, fixed_pitch=60, gain=-11),
 "Clap": dict(osc1_wave="off", noise_level=1, attack=0, decay=180, sustain=0, release=80, filter_type="bandpass", cutoff=1500, resonance=1.1, burst=4, fixed_pitch=60, gain=0),
 "Kawaii Supersaw": dict(osc1_wave="sawtooth", osc2_wave="square", osc2_semi=12, osc2_level=.25, unison=7, detune=24, spread=1, sub_level=.2, cutoff=9000, attack=6, decay=400, sustain=.85, release=180, gain=-13),
 "Future Bass Wobble": dict(osc1_wave="sawtooth", unison=7, detune=26, spread=1, sub_level=.25, cutoff=1200, resonance=1.2, lfo_sync="1/8t", lfo_filter=3, attack=10, release=200, gain=-11),
 "Chiptune": dict(osc1_wave="pulse25", osc1_level=.7, attack=0, decay=200, sustain=.6, release=40, filter_type="off", lfo_pitch=.15, lfo_rate=6, gain=-13),
 "Kawaii Bell": dict(osc1_wave="sine", osc2_wave="sine", osc2_semi=19, osc2_level=.15, fm_amount=2.2, attack=0, decay=900, sustain=0, release=700, filter_type="off", gain=-10),
 "808": dict(osc1_wave="sine", osc1_level=1, attack=1, decay=2500, sustain=.5, release=150, penv_amount=18, penv_decay=40, drive=14, filter_type="lowpass", cutoff=2500, mono=True, portamento=60, gain=-6),
 "Hyperpop Metal": dict(osc1_wave="square", osc2_wave="sine", osc2_semi=7, osc2_level=.2, fm_amount=5, unison=3, detune=30, cutoff=7000, decay=300, sustain=.5, drive=24, gain=-14),
 "Laser Tom": dict(osc1_wave="square", osc1_level=.6, attack=0, decay=220, sustain=0, release=40, penv_amount=30, penv_decay=120, cutoff=5000, gain=-9),
}
KIT = {"35": "Kick", "36": "Kick", "37": "Laser Tom", "38": "Snare", "39": "Clap", "40": "Snare", "42": "Hi-Hat", "44": "Hi-Hat", "46": "Open Hat", "48": "Laser Tom"}

sampler = {
 "mode": e("Pitch Mode", "音程モード", ["classic", "pitch_shift"], "classic"), "coarse_tune": f("Coarse", "粗調整", -48, 48, 0, "st"), "fine_tune": f("Fine", "微調整", -100, 100, 0, "cent"),
 "gain": f("Gain", "ゲイン", -48, 24, 0, "dB"), "pan": f("Pan", "パン", -1, 1, 0),
 "attack": f("Attack", "アタック", 0, 5000, 1, "ms"), "decay": f("Decay", "ディケイ", 1, 8000, 200, "ms", True), "sustain": f("Sustain", "サステイン", 0, 1, 1), "release": f("Release", "リリース", 1, 8000, 60, "ms", True),
 "lowpass": FREQ("Low Pass", "ローパス", 20000), "highpass": FREQ("High Pass", "ハイパス", 20), "resonance": f("Resonance", "レゾナンス", .3, 18, .707, "", True),
 "velocity_sens": f("Velocity Sens", "ベロシティ感度", 0, 1, .7), "polyphony": f("Polyphony", "最大発音数", 1, 64, 16), "mono": b("Mono", "モノ", False), "portamento": f("Portamento", "ポルタメント", 0, 1000, 0, "ms"),
 "zone_select": e("Same-key Zones", "同一キーの選択", ["first", "round_robin", "random"], "first"),
 "drum_mode": b("Drum Pads", "ドラムパッド", False),
}
zone = {
 "root_note": f("Root", "ルート音", 0, 127, 60), "coarse_tune": f("Coarse", "粗調整", -48, 48, 0, "st"), "fine_tune": f("Fine", "微調整", -100, 100, 0, "cent"), "gain": f("Gain", "ゲイン", -48, 24, 0, "dB"), "pan": f("Pan", "パン", -1, 1, 0),
 "key_low": f("Key Low", "最低音", 0, 127, 0), "key_high": f("Key High", "最高音", 0, 127, 127), "vel_low": f("Vel Low", "最低ベロシティ", 1, 127, 1), "vel_high": f("Vel High", "最高ベロシティ", 1, 127, 127),
 "loop_mode": e("Loop", "ループ", ["off", "forward", "pingpong"], "off"), "loop_crossfade": f("Loop XFade", "ループXFade", 0, 500, 10, "ms"),
 "fade_in": f("Fade In", "フェードイン", 0, 5000, 0, "ms"), "fade_out": f("Fade Out", "フェードアウト", 0, 5000, 0, "ms"),
 "formant": f("Formant", "フォルマント", -12, 12, 0, "st"), "drive": f("Drive", "ドライブ", 0, 36, 0, "dB"),
 "reverse": b("Reverse", "リバース", False), "one_shot": b("One Shot", "ワンショット", False), "key_track": b("Key Track", "キー追従", True),
}
fx_presets = {
 "autotune": {"Kawaii Hard Tune": dict(speed=0, amount=1), "Natural": dict(speed=80, amount=.8), "Hyperpop +5": dict(speed=0, transpose=5), "Chipmunk +12": dict(speed=0, transpose=12)},
 "distortion": {"Intentional Clip": dict(mode="hard", drive=24, output=-8), "Blown 808": dict(mode="fuzz", drive=30, tone=6000, output=-10), "Glitch Fold": dict(mode="fold", drive=20, output=-10)},
 "bitcrusher": {"8bit Kawaii": dict(bits=8, rate=11025), "Broken Phone": dict(bits=5, rate=5000, jitter=.3)},
 "ott": {"Future Bass": dict(depth=.6), "Max Hyperpop": dict(depth=1, time=.5, output=-10)},
 "pump": {"4-on-the-floor": dict(sync="1/4"), "Future Bass 1/2": dict(sync="1/2", curve=2.2)},
 "vocal_tune": {"Natural": dict(mode="natural", speed=80, amount=.6, humanize=.8), "Smooth": dict(mode="smooth", speed=160, amount=.8, humanize=.5), "Hard Tune": dict(mode="hard", speed=0, amount=1, humanize=0, vibrato=0), "Robot": dict(mode="robot", speed=0, amount=1, humanize=0, vibrato=0)},
 "voice": {"Kawaii": dict(formant=3), "Deep Voice": dict(pitch=-5, formant=-4), "Chipmunk": dict(pitch=12, formant_preserve=False), "Anime": dict(pitch=4, formant=3), "Monster": dict(pitch=-12, formant=-8), "Artificial": dict(formant=9)},
 "vocal_dist": {"Warm": dict(type="tube", drive=8), "Hyperpop": dict(type="hard_clip", drive=18, bits=12), "Blown": dict(type="wavefold", drive=24), "8bit": dict(type="digital", drive=6, bits=8, rate=11025)},
 "harmony": {"Third Up": dict(v1_interval="third_up"), "Third Down": dict(v1_interval="third_down"), "Octave Down": dict(v1_interval="octave_down", v1_pan=0), "Octave Up": dict(v1_interval="octave_up", v1_pan=0), "Double": dict(v1_interval="unison", v1_level=-3, v1_pan=-1, v1_detune=-8, v1_delay=14, v2_on=True, v2_interval="unison", v2_level=-3, v2_pan=1, v2_detune=8, v2_delay=23),
    "Thirds and Fifths": dict(v2_on=True, v2_interval="fifth_up"), "Choir": dict(v1_interval="third_up", v2_on=True, v2_interval="third_down", v3_on=True, v3_interval="fifth_up", v4_on=True, v4_interval="octave_down")},
 "vocoder": {"Classic": dict(carrier="saw", chord="octaves"), "Talkbox": dict(carrier="talkbox", source="voice"), "Robot": dict(carrier="robot", source="fixed", note=45), "Whisper": dict(carrier="noise", sibilance=.8), "Chord Pad": dict(carrier="supersaw", source="fixed", chord="project_triad")},
 "stutter": {"Last Beat": dict(at_end=True, rate="1/16", length="1/4")},
 "pitch_bend": {"Rise": dict(direction="rise"), "Drop": dict(direction="drop")},
 "trance_gate": {n: dict(rate=r, gate_length=l, depth=d, attack=a, release=q, shape=sh, pattern=pat(p)) for n, r, l, d, a, q, sh, p in [
    ("Classic Trance", "1/16", .5, 1, 2, 5, "hard", "1101 1011 1101 1010"), ("Vocal Chop", "1/8", .6, 1, 3, 10, "soft", "1110 1101 1110 1011"), ("Kawaii Chop", "1/16", .4, 1, 2, 8, "soft", "1011 1010 1101 1010"),
    ("HyperPop Cut", "1/32", .35, 1, 1, 2, "hard", "1011 0010 1110 1011"), ("Future Bass", "1/8", .75, .85, 10, 25, "exponential", "1110 1001 1100 1010"), ("Machine Gun", "1/32", .5, 1, 1, 1, "hard", "1111 1111 1111 1111"),
    ("Soft Pulse", "1/8", .7, .6, 20, 40, "soft", "1111 1111 1111 1111"), ("Sidechain Pump", "1/4", 1, .9, 0, 150, "pump", "1111 1111 1111 1111"), ("Glitch Gate", "1/32", .3, 1, 1, 3, "linear", "1001 0111 0010 1101"), ("Triplet Gate", "1/16t", .5, 1, 2, 5, "soft", "1111 1111 1111 1111")]},
 "tape_stop": {"Quick Stop": dict(length="1/8"), "One Beat": dict(length="1/4"), "One Bar": dict(length="1/1", curve=1.5), "Slow Down 2 Bars": dict(length="2/1", curve=2)},
}
slicer = {
 "mode": e("Split Mode", "分割モード", ["silence", "transient", "peak", "pitch", "phrase", "syllable", "grid", "hybrid", "manual"], "silence"),
 "threshold_db": f("Threshold", "スレッショルド", -90, 0, -40, "dBFS"), "release_threshold_db": f("Release Threshold", "リリース閾値", -96, 0, -46, "dBFS"),
 "min_silence_ms": f("Min Silence", "最小無音長", 5, 3000, 100, "ms", True), "min_duration_ms": f("Min Duration", "最小長", 5, 5000, 50, "ms", True), "max_duration_ms": f("Max Duration", "最大長", 50, 120000, 10000, "ms", True),
 "short_policy": e("Short Regions", "短い領域", ["remove", "merge"], "remove"),
 "pre_roll_ms": f("Pre-roll", "プリロール", 0, 500, 10, "ms"), "post_roll_ms": f("Post-roll", "ポストロール", 0, 2000, 50, "ms"),
 "rms_window_ms": f("RMS Window", "RMS窓", 2, 200, 20, "ms", True), "hop_length_ms": f("Hop", "ホップ", 1, 50, 5, "ms", True),
 "sensitivity": f("Sensitivity", "感度", 0, 1, .5), "min_onset_interval_ms": f("Min Onset Interval", "最小発音間隔", 10, 2000, 60, "ms", True), "backtrack": b("Backtracking", "立ち上がりへ遡る", True),
 "peak_valley_db": f("Peak Valley", "ピーク間の谷", 1, 40, 6, "dB"),
 "pitch_change_cents": f("Pitch Change", "音程変化", 30, 1200, 80, "cent"), "pitch_hold_ms": f("Pitch Hold", "継続時間", 20, 1000, 80, "ms"), "hybrid_pitch": b("Hybrid + Pitch", "Hybridで音程も使う", False),
 "bpm": f("BPM", "BPM", 20, 400, 120), "beats_per_bar": f("Beats per Bar", "1小節の拍数", 1, 16, 4), "grid_offset_ms": f("Grid Offset", "グリッド開始", 0, 10000, 0, "ms"), "grid": e("Grid", "グリッド", ["bar", "1/2", "1/4", "1/8", "1/16", "1/32"], "1/8"),
 "fade_in_ms": f("Fade In", "フェードイン", 0, 500, 2, "ms"), "fade_out_ms": f("Fade Out", "フェードアウト", 0, 2000, 5, "ms"), "zero_crossing": b("Zero Crossing", "ゼロクロスに合わせる", True),
 "normalize": b("Normalize", "ノーマライズ", False), "normalize_target_db": f("Normalize Target", "ノーマライズ目標", -24, 0, -1, "dBFS"),
 "remove_silence": b("Remove Silence", "無音を除外", True), "pitch_detection": b("Pitch Detection", "音程を検出", True),
 "auto_mapping": e("Auto Mapping", "自動マッピング", ["none", "chromatic", "pitch", "instrument", "drum"], "chromatic"),
}
SP = {
 "Human Voice": dict(mode="silence", threshold_db=-42, release_threshold_db=-50, min_silence_ms=180, min_duration_ms=120, pre_roll_ms=25, post_roll_ms=80),
 "Animal Voice": dict(mode="silence", threshold_db=-38, release_threshold_db=-46, min_silence_ms=120, min_duration_ms=60, pre_roll_ms=15, post_roll_ms=80),
 "Sound Effects": dict(mode="silence", threshold_db=-45, release_threshold_db=-55, min_silence_ms=250, min_duration_ms=40, post_roll_ms=150, auto_mapping="drum"),
 "Drum Loop": dict(mode="transient", sensitivity=.55, min_onset_interval_ms=50, pre_roll_ms=2, post_roll_ms=0, min_duration_ms=30, pitch_detection=False, auto_mapping="drum"),
 "Percussion": dict(mode="hybrid", sensitivity=.6, min_onset_interval_ms=40, threshold_db=-45, release_threshold_db=-55, pre_roll_ms=3, post_roll_ms=60, min_duration_ms=25, auto_mapping="drum"),
 "Piano": dict(mode="hybrid", sensitivity=.4, min_onset_interval_ms=90, threshold_db=-50, release_threshold_db=-60, pre_roll_ms=5, post_roll_ms=200, auto_mapping="pitch"),
 "Guitar": dict(mode="hybrid", sensitivity=.45, min_onset_interval_ms=80, threshold_db=-46, release_threshold_db=-56, pre_roll_ms=5, post_roll_ms=150, auto_mapping="pitch"),
 "Vocal Chop": dict(mode="hybrid", sensitivity=.5, min_onset_interval_ms=90, threshold_db=-40, release_threshold_db=-46, min_silence_ms=60, min_duration_ms=60, pre_roll_ms=8, post_roll_ms=20, hybrid_pitch=True),
 "Vocal Syllables": dict(mode="syllable", sensitivity=.75, min_onset_interval_ms=90, threshold_db=-42, release_threshold_db=-50, min_silence_ms=60, min_duration_ms=70, short_policy="merge", pre_roll_ms=5, post_roll_ms=30),
 "Vocal Phrases": dict(mode="phrase", threshold_db=-42, release_threshold_db=-52, min_silence_ms=160, min_duration_ms=250, max_duration_ms=20000, pre_roll_ms=20, post_roll_ms=60),
 "Field Recording": dict(mode="silence", threshold_db=-50, release_threshold_db=-54, min_silence_ms=500, min_duration_ms=200, max_duration_ms=30000, pre_roll_ms=50, post_roll_ms=300),
 "Custom": {},
}
# ---- ボーカルモード。並び順・簡単なつまみ・プリセットは、画面・API・AIで共通 ----
CHAIN = ["gate", "plosive", "highpass", "breath", "leveler", "vocal_tune", "voice", "vocoder", "deesser", "compressor", "eq", "vocal_dist", "speaker", "stutter", "glitch", "granular", "rhythm_gate", "harmony", "chorus", "delay", "reverb", "limiter"]
def K(ja, en, type, param, lo, hi, **also): return {"label": en, "label_ja": ja, "type": type, "param": param, "from": lo, "to": hi, "also": [{"param": k, "from": v[0], "to": v[1]} for k, v in also.items()]}
# つまみの値は、param を from〜to で割り戻して求める(挿していない・バイパス中なら0)。also は一緒に動かす。"mix" はWet/Dry
knobs = {
 "tune": K("ケロケロ", "Tune", "vocal_tune", "amount", 0, 1, speed=(120, 0), humanize=(.8, 0)), "robot": K("ロボット", "Robot", "vocoder", "mix", 0, 1),
 "cute": K("かわいさ", "Cute", "voice", "formant", 0, 6), "deep": K("低く太く", "Deep", "voice", "formant", 0, -6),
 "distortion": K("歪み", "Distortion", "vocal_dist", "drive", 0, 30, mix=(.1, .8)), "width": K("広がり", "Width", "harmony", "mix", 0, 1), "reverb": K("リバーブ", "Reverb", "reverb", "mix", 0, .6), "delay": K("ディレイ", "Delay", "delay", "mix", 0, .5),
}
DOUBLE = fx_presets["harmony"]["Double"]
knob_base = {"vocoder": dict(carrier="robot", source="voice"), "harmony": DOUBLE, "vocal_dist": dict(type="hard_clip")}   # つまみで新しく挿す時の設定
def V(ja, en, desc, *chain):
    out = []
    for t, q in chain: q = dict(q); out.append(dict(type=t, mix=q.pop("mix", 1), params=q))
    return dict(name=en, name_ja=ja, description_ja=desc, chain=out)
def fxs(name, /, **kw): return name, kw
tune = lambda ms, amt, hum, mode="natural", **k: fxs("vocal_tune", mode=mode, speed=ms, amount=amt, humanize=hum, **k)
hp = lambda q=90: fxs("highpass", freq=q); gate = fxs("gate", threshold=-55, range=-24, release=180); es = lambda t=-32, r=8: fxs("deesser", threshold=t, range=r)
comp = lambda t=-22, r=3, m=4: fxs("compressor", threshold=t, ratio=r, attack=8, release=120, makeup=m); bright = lambda hi=2, lo=0, mid=0: fxs("eq", high_gain=hi, low_gain=lo, mid2_gain=mid)
dist = lambda type_, drive, mix, **k: ("vocal_dist", dict(type=type_, drive=drive, mix=mix, **k)); double = lambda mix=1: ("harmony", {**DOUBLE, "mix": mix})
rev = lambda mix, decay=1.8: fxs("reverb", mix=mix, decay=decay); dly = lambda mix, sync="1/8.": fxs("delay", mix=mix, sync=sync); lim = fxs("limiter", ceiling=-1); loud = lambda g: fxs("limiter", ceiling=-1, gain=g); voice = lambda **k: fxs("voice", **k)
vocal_presets = {
 "clean_vocal": V("クリーン", "Clean Vocal", "自然な歌声と、基本的な音量の補正", hp(), fxs("leveler"), comp(-20, 2, 2), lim),
 "natural_pop": V("ナチュラルポップ", "Natural Pop", "自然な音程の補正と、透明感", gate, hp(), tune(80, .6, .8), es(), comp(), bright(3), dly(.05), rev(.12), loud(1)),
 "studio_vocal": V("スタジオ", "Studio Vocal", "EQ・コンプ・ディエッサーで整える", gate, hp(), fxs("breath"), es(-34, 10), comp(-24, 4, 5), bright(2, -1, 1.5), rev(.08, 1.2), lim),
 "kawaii_vocal": V("カワイイ", "Kawaii Vocal", "高めのフォルマントと、明るい声", gate, hp(130), tune(30, .85, .4), voice(formant=4), es(), comp(), bright(4, -2), rev(.15), loud(1)),
 "kawaii_future_bass": V("カワイイ・フューチャーベース", "Kawaii Future Bass", "かわいい声と、広がる空間", gate, hp(130), tune(20, .9, .3), voice(formant=3), es(), comp(), bright(4, -2), dist("soft_clip", 3, .1), double(.6), dly(.15), rev(.25, 2.5), loud(3)),
 "anime_voice": V("アニメ声", "Anime Voice", "高い音程と、特徴のある声", gate, hp(150), voice(pitch=4, formant=3), es(), comp(-24, 4, 5), bright(4, -3, 2), rev(.1, 1), lim),
 "hyperpop": V("ハイパーポップ", "Hyperpop", "強い補正と、明るい歪み", gate, hp(130), tune(5, 1, .1, "hard"), voice(formant=2), es(), comp(-26, 6, 6), bright(4, -2), dist("hard_clip", 12, .35, bits=16), double(.5), dly(.1), rev(.15), loud(3.5)),
 "hyperpop_extreme": V("ハイパーポップ極", "Hyperpop Extreme", "極端な補正と、激しい音割れ", gate, hp(150), tune(0, 1, 0, "hard", vibrato=0), voice(formant=4), es(-34, 10), comp(-28, 8, 6), bright(5, -3), dist("hard_clip", 24, .7, bits=8), double(.5), dly(.15), rev(.1), loud(5)),
 "hard_tune": V("ハードチューン", "Hard Tune", "音程が段になって変わる、機械的な声", gate, hp(), tune(0, 1, 0, "hard", vibrato=0), es(), comp(), rev(.12), lim),
 "robot_voice": V("ロボット", "Robot Voice", "ロボットのような声", gate, hp(), tune(0, 1, 0, "robot", vibrato=0), fxs("vocoder", carrier="robot", source="fixed", note=48, mix=.7), comp(), lim),
 "chipmunk": V("チップマンク", "Chipmunk", "とても高い声", hp(150), voice(pitch=12, formant_preserve=False), comp(), lim),
 "deep_voice": V("ディープボイス", "Deep Voice", "低く太い声", hp(50), voice(pitch=-5, formant=-4), comp(-24, 4, 5), bright(1, 3), lim),
 "glitch_vocal": V("グリッチ", "Glitch Vocal", "音の断片とデジタルの粗さ", gate, hp(130), tune(0, 1, 0, "hard"), comp(), fxs("glitch", chance=.5), dly(.12, "1/16"), lim),
 "lofi_vocal": V("ローファイ", "Lo-Fi Vocal", "古い録音のような声", hp(180), comp(-26, 5, 5), fxs("vocal_dist", type="tube", drive=6, bits=10, rate=11025, tone=5000), fxs("speaker", type="radio", drive=3, noise=.15, mix=.5), lim),
 "broken_speaker": V("壊れたスピーカー", "Broken Speaker", "壊れたスピーカーのような音割れ", hp(150), comp(-26, 5, 5), dist("wavefold", 18, .6), fxs("speaker", type="broken", drive=18), loud(1)),
 "dreamy_vocal": V("ドリーミー", "Dreamy Vocal", "深いリバーブと浮遊感", gate, hp(130), tune(60, .7, .6), es(), comp(), double(.5), fxs("chorus", mix=.3), dly(.25, "1/4."), rev(.45, 5), loud(5)),
 "wide_chorus": V("ワイドコーラス", "Wide Chorus", "声が重なる、広い歌声", gate, hp(), tune(40, .8, .5), es(), comp(), ("harmony", dict(fx_presets["harmony"]["Choir"])), fxs("chorus", mix=.25), rev(.2), loud(2.5)),
 "vocal_chop": V("ボーカルチョップ", "Vocal Chop", "サンプリング向けに整えた声", fxs("gate", threshold=-42), hp(150), tune(0, 1, 0, "hard"), voice(formant=3), es(), comp(-26, 6, 6), bright(4, -3), lim),
}
vocal = dict(chain=CHAIN, knobs=knobs, knob_base=knob_base, presets=vocal_presets)
out = dict(vocal=vocal, slicer=dict(params=slicer, presets=SP),ppq=960, engine_sample_rate=48000, sync=SYNC, keys=KEYS, scales=SCALES,
  effects={k: dict(label=v[0], label_ja=v[1], params=v[2], presets=fx_presets.get(k, {}), **({"group": "vocal"} if k in vocal_fx else {})) for k, v in fx.items()},
  synth=dict(params=synth, presets=P), drumkit=KIT, sampler=dict(params=sampler, zone=zone))
# 自己検査: プリセットが定義済みパラメータの範囲内であること
def check(ps, defs, n):
    for k, v in ps.items():
        d = defs[k]
        assert (v in d["options"]) if d["type"] == "enum" else isinstance(v, bool) if d["type"] == "bool" else isinstance(v, str) and len(v.split(",")) <= 64 if d["type"] == "pattern" else d["min"] <= v <= d["max"], (n, k, v)
for n, p in SP.items(): check(p, slicer, n)
for n, p in P.items(): check(p, synth, n)
for k, v in fx_presets.items():
    for n, p in v.items(): check(p, fx[k][2], n)
for n, v in vocal_presets.items():
    ts = [x["type"] for x in v["chain"]]; assert ts == sorted(ts, key=CHAIN.index) and len(set(ts)) == len(ts), n
    for x in v["chain"]: check(x["params"], fx[x["type"]][2], n); assert 0 <= x["mix"] <= 1, n
for t, x in knob_base.items(): check(x, fx[t][2], t)
for n, k in knobs.items(): assert all(q["param"] == "mix" or q["param"] in fx[k["type"]][2] for q in [k, *k["also"]]), n
pathlib.Path(__file__).with_name("spec.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
