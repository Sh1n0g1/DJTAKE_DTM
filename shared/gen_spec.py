"""spec.json を生成する。パラメータ定義を変えるときはこのファイルを編集して `python shared/gen_spec.py` を実行。"""
import json, pathlib

def f(en, ja, lo, hi, d, unit="", log=False): return dict(type="float", label=en, label_ja=ja, min=lo, max=hi, default=d, unit=unit, log=log)
def e(en, ja, opts, d): return dict(type="enum", label=en, label_ja=ja, options=opts, default=d)
def b(en, ja, d): return dict(type="bool", label=en, label_ja=ja, default=d)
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
 "reverse": b("Reverse", "リバース", False), "one_shot": b("One Shot", "ワンショット", False), "key_track": b("Key Track", "キー追従", True),
}
fx_presets = {
 "autotune": {"Kawaii Hard Tune": dict(speed=0, amount=1), "Natural": dict(speed=80, amount=.8), "Hyperpop +5": dict(speed=0, transpose=5), "Chipmunk +12": dict(speed=0, transpose=12)},
 "distortion": {"Intentional Clip": dict(mode="hard", drive=24, output=-8), "Blown 808": dict(mode="fuzz", drive=30, tone=6000, output=-10), "Glitch Fold": dict(mode="fold", drive=20, output=-10)},
 "bitcrusher": {"8bit Kawaii": dict(bits=8, rate=11025), "Broken Phone": dict(bits=5, rate=5000, jitter=.3)},
 "ott": {"Future Bass": dict(depth=.6), "Max Hyperpop": dict(depth=1, time=.5, output=-10)},
 "pump": {"4-on-the-floor": dict(sync="1/4"), "Future Bass 1/2": dict(sync="1/2", curve=2.2)},
 "tape_stop": {"Quick Stop": dict(length="1/8"), "One Beat": dict(length="1/4"), "One Bar": dict(length="1/1", curve=1.5), "Slow Down 2 Bars": dict(length="2/1", curve=2)},
}
slicer = {
 "mode": e("Split Mode", "分割モード", ["silence", "transient", "peak", "pitch", "grid", "hybrid", "manual"], "silence"),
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
 "Field Recording": dict(mode="silence", threshold_db=-50, release_threshold_db=-54, min_silence_ms=500, min_duration_ms=200, max_duration_ms=30000, pre_roll_ms=50, post_roll_ms=300),
 "Custom": {},
}
out = dict(slicer=dict(params=slicer, presets=SP),ppq=960, engine_sample_rate=48000, sync=SYNC, keys=KEYS, scales=SCALES,
  effects={k: dict(label=v[0], label_ja=v[1], params=v[2], presets=fx_presets.get(k, {})) for k, v in fx.items()},
  synth=dict(params=synth, presets=P), drumkit=KIT, sampler=dict(params=sampler, zone=zone))
# 自己検査: プリセットが定義済みパラメータの範囲内であること
def check(ps, defs, n):
    for k, v in ps.items():
        d = defs[k]
        assert (v in d["options"]) if d["type"] == "enum" else isinstance(v, bool) if d["type"] == "bool" else d["min"] <= v <= d["max"], (n, k, v)
for n, p in SP.items(): check(p, slicer, n)
for n, p in P.items(): check(p, synth, n)
for k, v in fx_presets.items():
    for n, p in v.items(): check(p, fx[k][2], n)
pathlib.Path(__file__).with_name("spec.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
