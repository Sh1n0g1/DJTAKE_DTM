"""instruments.json を生成する。音色を調整するときはこのファイルを編集して `python shared/gen_instruments.py` を実行。

patch: v=ボイス, b=ボイス合算後の歪み等, fx=空間系(dryで外れる), s=録音音源の再生設定。
params[].bind: to=patch内のパス, mode=set(そのまま) / lin(基準値+k*(x-既定値)) / oct(基準値*2^(k*(x-既定値)))
"""
import json, pathlib, re

VERSION = "1.0.0"


def f(en, ja, lo, hi, d, unit="", bind=(), log=False, **kw):
    return dict(type="float", label=en, label_ja=ja, min=lo, max=hi, default=d, unit=unit, log=log, bind=[bind] if isinstance(bind, dict) else list(bind), **kw)


def e(en, ja, opts, d, bind): return dict(type="enum", label=en, label_ja=ja, options=opts, default=d, bind=[bind])
def b(en, ja, d, bind): return dict(type="bool", label=en, label_ja=ja, default=d, bind=[bind])
def to(p, mode="set", k=1): return dict(to=p, mode=mode, k=k)
def L(wave, level=1, semi=0, **kw): return dict(wave=wave, level=level, semi=semi, **kw)


# どの音色にもある共通パラメータ
def common(p, a, d, s, r, gain=0):
    p.setdefault("attack_ms", f("Attack", "アタック", 0, 3000, a, "ms", to("v.a")))
    p.setdefault("decay_ms", f("Decay", "音の長さ", 5, 6000, d, "ms", to("v.d"), True))
    p.setdefault("sustain", f("Sustain", "サステイン", 0, 1, s, "", to("v.s")))
    p.setdefault("release_ms", f("Release", "リリース", 5, 6000, r, "ms", to("v.r"), True))
    p["velocity_sens"] = f("Velocity Sens", "強弱の効き", 0, 1, .75, "", to("v.vel_sens"))
    p["gain_db"] = f("Gain", "音量", -36, 12, gain, "dB", to("v.gain", "lin"))
    return p


def bright(k=4, en="Brightness", path="v.lp1"): return f(en, "明るさ", 0, 1, .5, "", [to(path, "oct", k), to("v.lp0", "oct", k)])
def send(name, ja, fx, d): return f(name, ja, 0, 1, d, "", to(f"fx.{fx}.send"))
def crush(p):
    p["bits"] = f("Bit Depth", "ビット深度(24=オフ)", 3, 24, 24, "bit", to("b.bits"))
    p["crush_rate"] = f("Crush Rate", "粗さ(48000=オフ)", 1000, 48000, 48000, "Hz", to("b.crush"), True)
    return p


PW = lambda d, path="v.layers.0.pw": f("Pulse Width", "パルス幅", .05, .5, d, "", to(path), steps=[.125, .25, .5])
VIB = lambda d=0.0: f("Vibrato", "ビブラート", 0, 1, d, "st", to("v.vib"))
out = {}


def synth(id_, name, ja, cat, tags, macros, patch, params, playable="keys", **kw):
    out[id_] = dict(id=id_, name=name, name_ja=ja, category=cat, tags=tags, kind="kit" if playable == "pads" else "synth", playable=playable, version=VERSION, patch=patch, params=params, macros=macros,
                    license=dict(name="DJTK17-DTM original", url=None, author="DJTK17-DTM", attribution_required=False), **kw)


ECHO = dict(id="delay", type="delay", send=0, params=dict(sync="1/8.", feedback=.28, high_cut=6000, low_cut=400))
ROOM = dict(id="reverb", type="reverb", send=0, params=dict(decay=1.4, size=.8, predelay=8, damping=6500))
PUMP = dict(id="pump", type="pump", params=dict(sync="1/4", depth=0))
duck = lambda: f("Tempo Ducking", "ダッキング量(テンポ同期)", 0, 1, 0, "", to("fx.pump.depth"))

synth("chip.pico", "Piko Piko", "ピコピコ", "chiptune", ["ピコピコ", "chip", "8bit", "ゲーム", "square", "pulse"], ["pulse_width", "decay_ms", "brightness", "vibrato"],
      dict(v=dict(layers=[L("pulse", pw=.25)], a=2, d=85, s=.15, r=35, lp0=14000, lp1=14000, vib_rate=6, vib_delay=60, gain=-7), b={}, fx=[ECHO]),
      common(crush(dict(pulse_width=PW(.25), brightness=bright(5), vibrato=VIB(), delay_send=send("Echo Send", "エコー量", "delay", 0))), 2, 85, .15, 35))
synth("chip.square", "Candy Square", "キャンディスクエア", "chiptune", ["ピコピコ", "lead", "リード", "8bit"], ["pulse_width", "sub_level", "vibrato", "glide_ms"],
      dict(v=dict(layers=[L("pulse", pw=.5), L("tri", .25, -12)], a=3, d=300, s=.75, r=60, lp0=12000, lp1=12000, vib=.12, vib_rate=5.5, vib_delay=120, mono=True, glide=0, gain=-14), b={}, fx=[ECHO]),
      common(crush(dict(pulse_width=PW(.5), sub_level=f("Octave Below", "低い三角波", 0, 1, .25, "", to("v.layers.1.level")), brightness=bright(), vibrato=VIB(.12), vibrato_delay_ms=f("Vibrato Delay", "ビブラート開始", 0, 2000, 120, "ms", to("v.vib_delay")),
                        glide_ms=f("Glide", "グライド", 0, 500, 0, "ms", to("v.glide")), mono=b("Mono", "単音", True, to("v.mono")), delay_send=send("Echo Send", "エコー量", "delay", 0))), 3, 300, .75, 60))
synth("chip.bubble", "Bubble Pop", "バブルポップ", "chiptune", ["ぽこぽこ", "ピコピコ", "丸い", "pop"], ["drop", "drop_ms", "decay_ms", "roundness"],
      dict(v=dict(layers=[L("sine", .8), L("tri", .3)], a=1, d=140, s=0, r=60, penv=12, penv_ms=55, gain=-4), b={}, fx=[ECHO]),
      common(dict(drop=f("Pitch Drop", "落下幅", -24, 36, 12, "st", to("v.penv")), drop_ms=f("Drop Time", "落下時間", 5, 500, 55, "ms", to("v.penv_ms"), True), roundness=f("Triangle Mix", "三角波の量", 0, 1, .3, "", to("v.layers.1.level")), delay_send=send("Echo Send", "エコー量", "delay", 0)), 1, 140, 0, 60))
synth("chip.sparkle", "Pixel Sparkle", "ピクセルスパークル", "chiptune", ["キラキラ", "きらきら", "bell", "star"], ["shine", "decay_ms", "delay_send", "brightness"],
      dict(v=dict(layers=[L("sine", .8, 0, decay=0), L("sine", .28, 12, decay=260), L("sine", .16, 24, decay=120)], a=1, d=700, s=0, r=350, lp0=16000, lp1=16000, gain=-8), b={}, fx=[ECHO]),
      common(dict(shine=f("Shine", "倍音のきらめき", 0, 1, .5, "", [to("v.layers.1.level", "oct", 3), to("v.layers.2.level", "oct", 4)]), brightness=bright(5), delay_send=send("Echo Send", "エコー量", "delay", .16)), 1, 700, 0, 350))
synth("kawaii.bell", "Sugar Bell", "シュガーベル", "future", ["キラキラ", "きらきら", "ベル", "bell", "fm"], ["fm_index", "fm_decay_ms", "decay_ms", "reverb_send"],
      dict(v=dict(layers=[L("sine", 1)], fm_ratio=3, fm0=2.2, fm1=.15, fm_ms=180, a=1, d=1400, s=0, r=700, vel_fm=.6, gain=-7), b={}, fx=[ROOM]),
      common(dict(fm_index=f("Bell Tone", "きらめき(変調指数)", 0, 8, 2.2, "", to("v.fm0")), fm_index_end=f("End Index", "減衰後の指数", 0, 4, .15, "", to("v.fm1")), fm_decay_ms=f("Tone Decay", "きらめきの長さ", 10, 2000, 180, "ms", to("v.fm_ms"), True),
                  fm_ratio=f("Ratio", "変調比", .5, 12, 3, "", to("v.fm_ratio")), reverb_send=send("Reverb Send", "響き", "reverb", .18)), 1, 1400, 0, 700))
synth("kawaii.pluck", "Jelly Pluck", "ゼリープラック", "future", ["ぷるぷる", "pluck", "プラック", "ピコピコ"], ["brightness", "filter_ms", "pulse_width", "delay_send"],
      dict(v=dict(layers=[L("tri", .7), L("pulse", .4, pw=.3)], a=1, d=420, s=0, r=180, lp0=8000, lp1=1200, lp_ms=140, res=1.4, vel_bright=1.6, gain=-6), b={}, fx=[ECHO, ROOM]),
      common(dict(brightness=bright(4), filter_ms=f("Filter Close", "閉じる速さ", 5, 2000, 140, "ms", to("v.lp_ms"), True), cutoff_start=f("Start Cutoff", "開始カットオフ", 200, 18000, 8000, "Hz", to("v.lp0"), True), cutoff_end=f("End Cutoff", "終了カットオフ", 100, 18000, 1200, "Hz", to("v.lp1"), True),
                  resonance=f("Resonance", "レゾナンス", .5, 12, 1.4, "", to("v.res"), True), pulse_width=PW(.3, "v.layers.1.pw"), delay_send=send("Echo Send", "エコー量", "delay", .1), reverb_send=send("Reverb Send", "響き", "reverb", .08)), 1, 420, 0, 180))
synth("kawaii.keys", "Toy Keys", "トイキーズ", "future", ["おもちゃ", "toy", "ピアノ", "鍵盤", "和音", "ふわふわ"], ["knock", "brightness", "decay_ms", "reverb_send"],
      dict(v=dict(layers=[L("sine", 1), L("sine", .22, 12, decay=500), L("sine", .1, 28, decay=90)], a=1, d=2200, s=0, r=260, click=.35, click_freq=1150, click_ms=9, vel_bright=1.5, lp0=9000, lp1=5000, lp_ms=400, gain=-9), b={}, fx=[ROOM]),
      common(dict(knock=f("Wood Knock", "木の打音", 0, 1, .35, "", to("v.click")), brightness=bright(4), tine=f("Overtone", "倍音", 0, 1, .22, "", to("v.layers.1.level")), reverb_send=send("Reverb Send", "響き", "reverb", .12)), 1, 2200, 0, 260))
SAWP = dict(detune=f("Detune", "デチューン", 0, 18, 14, "cent", to("v.detune")), width=f("Width", "広がり", 0, 1, .9, "", to("v.spread")), cutoff=f("Filter", "フィルター", 80, 18000, 11000, "Hz", [to("v.lp0"), to("v.lp1")], True), ducking=duck(),
            center=f("Core", "中央の芯", 0, 2, 1.1, "", to("v.center")), resonance=f("Resonance", "レゾナンス", .5, 8, .8, "", to("v.res"), True), reverb_send=send("Reverb Send", "響き", "reverb", .08))
synth("future.saw", "Cloud Supersaw", "クラウドスーパーソー", "future", ["ふわふわ", "supersaw", "和音", "chord", "drop"], ["detune", "width", "cutoff", "ducking"],
      dict(v=dict(layers=[L("saw", 1)], unison=7, detune=14, spread=.9, center=1.1, a=6, d=500, s=.85, r=160, lp0=11000, lp1=11000, res=.8, hp=90, gain=-13), b={}, fx=[ROOM, PUMP]), common(SAWP, 6, 500, .85, 160))
synth("future.pad", "Cotton Pad", "コットンパッド", "future", ["ふわふわ", "pad", "パッド", "綿"], ["cutoff", "attack_ms", "chorus_send", "ducking"],
      dict(v=dict(layers=[L("saw", .6), L("tri", .5, 12)], unison=5, detune=11, spread=1, center=.8, drift=.06, a=420, d=1500, s=.8, r=1100, lp0=2600, lp1=2600, res=.7, hp=80, gain=-9), b={}, fx=[dict(id="chorus", type="chorus", send=0, params=dict(rate=.45, depth=4, delay=14)), ROOM, PUMP]),
      common(dict(cutoff=f("Filter", "フィルター", 80, 18000, 2600, "Hz", [to("v.lp0"), to("v.lp1")], True), drift=f("Pitch Drift", "ピッチ揺れ", 0, .5, .06, "st", to("v.drift")), detune=f("Detune", "デチューン", 0, 30, 11, "cent", to("v.detune")), width=f("Width", "広がり", 0, 1, 1, "", to("v.spread")),
                  chorus_send=send("Chorus", "コーラス", "chorus", .5), ducking=duck(), reverb_send=send("Reverb Send", "響き", "reverb", .2)), 420, 1500, .8, 1100))
synth("future.sub", "Soft Sub", "ソフトサブ", "future", ["ベース", "bass", "sub", "低音", "ふわふわ"], ["glide_ms", "warmth", "release_ms", "ducking"],
      dict(v=dict(layers=[L("sine", 1)], a=6, d=600, s=.9, r=70, mono=True, glide=45, gain=-7), b=dict(drive=2), fx=[PUMP]),
      common(dict(glide_ms=f("Glide", "グライド", 0, 1000, 45, "ms", to("v.glide")), warmth=f("Warmth", "倍音の温かさ", 0, 24, 2, "dB", to("b.drive")), ducking=duck()), 6, 600, .9, 70))
synth("hyper.lead", "Glass Lead", "グラスリード", "hyperpop", ["lead", "リード", "ガラス", "metal", "キラキラ"], ["fm_index", "drive_db", "harshness", "glide_ms"],
      dict(v=dict(layers=[L("sine", .8), L("pulse", .45, pw=.2)], fm_ratio=2, fm0=3.2, fm1=1.4, fm_ms=250, a=2, d=400, s=.75, r=90, vib=.08, vib_rate=6, vib_delay=180, mono=True, glide=55, gain=-12), b=dict(drive=12, tone=8500), fx=[ECHO]),
      common(dict(fm_index=f("Glass", "硬さ(変調指数)", 0, 10, 3.2, "", to("v.fm0")), drive_db=f("Drive", "ドライブ", 0, 36, 12, "dB", to("b.drive")), harshness=f("High Edge", "高域の刺さり", 1500, 18000, 8500, "Hz", to("b.tone"), True), glide_ms=f("Glide", "ポルタメント", 0, 1000, 55, "ms", to("v.glide")),
                  pulse_width=PW(.2, "v.layers.1.pw"), vibrato=VIB(.08), mono=b("Mono", "単音", True, to("v.mono")), delay_send=send("Echo Send", "エコー量", "delay", .1)), 2, 400, .75, 90))
synth("hyper.bass", "Crunch Bass", "クランチベース", "hyperpop", ["bass", "ベース", "歪み", "distortion", "808"], ["drive_db", "crunch", "sub_level", "glide_ms"],
      dict(v=dict(layers=[L("saw", .6), L("pulse", .5, pw=.4)], a=2, d=500, s=.8, r=70, lp0=5000, lp1=1800, lp_ms=220, mono=True, glide=30, sub=.8, gain=-9), b=dict(drive=24, pre_hp=170, post_hp=150, tone=7000, level=.45), fx=[]),
      common(dict(drive_db=f("Drive", "歪み", 0, 48, 24, "dB", to("b.drive")), crunch=f("Crunch Level", "歪みの量", 0, 1, .45, "", to("b.level")), sub_level=f("Clean Sub", "クリーンな芯", 0, 1, .8, "", to("v.sub")), glide_ms=f("Glide", "グライド", 0, 1000, 30, "ms", to("v.glide")),
                  tone=f("Tone", "高域", 800, 18000, 7000, "Hz", to("b.tone"), True), mono=b("Mono", "単音", True, to("v.mono"))), 2, 500, .8, 70))
synth("hyper.glitch", "Glitch Blip", "グリッチブリップ", "hyperpop", ["glitch", "グリッチ", "ピコピコ", "バグ", "blip"], ["chaos", "step_ms", "bits", "gate"],
      dict(v=dict(layers=[L("pulse", pw=.2)], a=1, d=260, s=.2, r=30, glitch=12, glitch_ms=28, gate=.35, gate_ms=22, gain=-9), b=dict(bits=6, crush=14000), fx=[ECHO]),
      common(dict(chaos=f("Pitch Jump", "音程の飛び", 0, 24, 12, "st", to("v.glitch")), step_ms=f("Step Time", "変化の間隔", 5, 200, 28, "ms", to("v.glitch_ms"), True), gate=f("Gate", "ゲートの深さ", 0, 1, .35, "", to("v.gate")), gate_ms=f("Gate Time", "ゲート間隔", 5, 200, 22, "ms", to("v.gate_ms"), True),
                  pulse_width=PW(.2), bits=f("Bit Depth", "ビット深度", 2, 24, 6, "bit", to("b.bits")), crush_rate=f("Crush Rate", "粗さ", 1000, 48000, 14000, "Hz", to("b.crush"), True), delay_send=send("Echo Send", "エコー量", "delay", 0)), 1, 260, .2, 30))


def pad(id_, name, ja, note, v, b_=None, **kw): return dict(id=id_, name=name, name_ja=ja, note=note, patch=dict(v={'layers': [], 's': 0, 'vel_sens': .7, **v}, b=b_ or {}), **kw)


pads = [
 pad("kick", "Kick", "キック", 36, dict(layers=[L("sine", 1)], note=31, a=0, d=330, r=60, penv=34, penv_ms=60, click=.25, click_freq=2500, click_ms=3, gain=-4), dict(drive=6)),
 pad("rim", "Rim", "リム", 37, dict(layers=[L("tri", .6), L("sine", .5, 7)], note=79, a=0, d=45, r=20, click=.5, click_freq=1800, click_ms=5, gain=-6)),
 pad("snare", "Snare", "スネア", 38, dict(layers=[L("tri", .7), L("sine", .35, 7, decay=70)], note=55, a=0, d=150, r=60, penv=10, penv_ms=25, noise=.75, noise_mode="hp", noise_freq=1400, noise_d=190, gain=-6), dict(drive=4)),
 pad("clap", "Clap", "クラップ", 39, dict(note=60, a=0, d=200, r=60, noise=1.6, noise_mode="bp", noise_freq=1500, noise_q=1.1, noise_d=170, burst=4, burst_ms=11, gain=-3)),
 pad("hat_closed", "Closed Hat", "クローズドハット", 42, dict(note=60, a=0, d=60, r=20, noise=1, noise_mode="hp", noise_freq=8200, noise_q=1.2, noise_d=45, gain=-9), chokes=["hat_open"]),
 pad("hat_open", "Open Hat", "オープンハット", 46, dict(note=60, a=0, d=420, r=60, noise=1, noise_mode="hp", noise_freq=7400, noise_q=1.2, noise_d=330, gain=-10)),
 pad("pico", "Pico", "ピコ音", 47, dict(layers=[L("pulse", pw=.25)], note=84, a=1, d=110, r=30, penv=-12, penv_ms=30, gain=-12)),
 pad("reverse", "Reverse FX", "逆再生風FX", 49, dict(note=60, a=650, d=35, r=20, noise=1, noise_mode="bp", noise_freq=900, noise_to=7000, noise_ms=650, noise_q=1.2, noise_d=6000, gain=-3)),
 pad("tom_high", "High Tom", "タム(高)", 50, dict(layers=[L("sine"), L("tri", .3, 7, decay=60)], note=50, a=0, d=230, r=60, penv=9, penv_ms=45, noise=.12, noise_mode="bp", noise_freq=1800, noise_d=40, click=.3, click_freq=2200, click_ms=3, gain=-5), dict(drive=3)),
 pad("tom_mid", "Mid Tom", "タム(中)", 48, dict(layers=[L("sine"), L("tri", .3, 7, decay=60)], note=45, a=0, d=260, r=60, penv=9, penv_ms=50, noise=.12, noise_mode="bp", noise_freq=1500, noise_d=40, click=.3, click_freq=2000, click_ms=3, gain=-5), dict(drive=3)),
 pad("tom_low", "Low Tom", "タム(低)", 45, dict(layers=[L("sine"), L("tri", .3, 7, decay=60)], note=40, a=0, d=320, r=70, penv=9, penv_ms=55, noise=.12, noise_mode="bp", noise_freq=1200, noise_d=45, click=.3, click_freq=1800, click_ms=3, gain=-5), dict(drive=3)),
 pad("crash", "Crash", "クラッシュ", 57, dict(note=60, a=0, d=1700, r=400, noise=1, noise_mode="hp", noise_freq=4200, noise_q=.8, noise_d=1300, gain=-9)),
]
synth("drums.pop", "Candy Kit", "キャンディキット", "drums", ["ドラム", "drum", "kawaii", "ピコピコ", "キック", "クラップ"], ["tune", "length", "punch", "reverb_send"],
      dict(v={}, b={}, fx=[ROOM]), dict(tune=f("Tune", "音の高さ", -12, 12, 0, "st", to("pads.v.note", "lin")), length=f("Length", "長さ", 0, 1, .5, "", [to("pads.v.d", "oct", 3), to("pads.v.noise_d", "oct", 3)]), punch=f("Punch", "パンチ(歪み)", 0, 24, 0, "dB", to("pads.b.drive", "lin")),
      reverb_send=send("Reverb Send", "響き", "reverb", .05), gain_db=f("Gain", "音量", -36, 12, 0, "dB", to("pads.v.gain", "lin"))), playable="pads", pads=pads)

FP = "https://freepats.zenvoid.org/"
room = dict(id="reverb", type="reverb", send=0, params=dict(decay=1.6, size=1, predelay=12, damping=6000))
sampled = lambda: dict(brightness=f("Brightness", "明るさ", -1, 1, 0, "", to("s.bright")), dynamics=f("Dynamics", "強弱の幅", 0, 2, 1, "", to("s.dyn")), reverb_send=send("Reverb Send", "響き", "reverb", 0), gain_db=f("Gain", "音量", -36, 12, 0, "dB", to("s.gain", "lin")),
                       tune=f("Tune", "音の高さ", -12, 12, 0, "st", to("s.tune")))
out["piano.upright_kw"] = dict(id="piano.upright_kw", name="Upright Piano KW", name_ja="アップライトピアノ", category="acoustic", tags=["ピアノ", "piano", "生音", "アコースティック"], kind="sampled", playable="keys", version="2022-02-21",
  patch=dict(s=dict(gain=-4, release=1), fx=[room]), params={**sampled(), "release": f("Release", "離鍵後の余韻", .2, 5, 1, "x", to("s.release"), True)}, macros=["brightness", "dynamics", "release", "reverb_send"],
  license=dict(name="CC0 1.0", url="https://creativecommons.org/publicdomain/zero/1.0/", author="Gonzalo, Roberto (FreePats)", attribution_required=False),
  manifest=dict(version="2022-02-21", page=FP + "Piano/acoustic-grand-piano.html", url=FP + "Piano/UprightPianoKW/UprightPianoKW-SFZ+FLAC-20220221.7z", filename="UprightPianoKW-SFZ+FLAC-20220221.7z", size=33294287,
    sha256="3a66da3b25a2fd9499d90bcf09f1aee4431825796e249361b48af59b1201e703", sha256_measured_at="2026-12-26", sfz="UprightPianoKW-20220221.sfz", velocity_layers=2, changes=["44.1kHz/24bitから48kHz/32bit floatへ変換", "SFZを内部ゾーン定義へ変換", "個別の音量正規化はしていない"]))
MAP = [(48, "kick_l", "Kick L", "キック左", 36), (49, "kick_r", "Kick R", "キック右", 35), (50, "snare_1", "Snare 1", "スネア1", 38), (51, "snare_2", "Snare 2", "スネア2", 40), (65, "snare_rest_1", "Snare Rest 1", "スネア(レスト)1", 37), (66, "snare_rest_2", "Snare Rest 2", "スネア(レスト)2", 39),
       (52, "hat_closed", "Closed Hat", "クローズドハット", 42), (53, "hat_open", "Open Hat", "オープンハット", 46), (61, "tom_1", "Tom 1", "タム1", 50), (62, "tom_2", "Tom 2", "タム2", 48), (63, "tom_3", "Tom 3", "タム3", 45), (64, "tom_4", "Floor Tom", "フロアタム", 41),
       (58, "crash_l", "Crash L", "クラッシュ左", 49), (59, "crash_r", "Crash R", "クラッシュ右", 57), (54, "ride_l", "Ride L", "ライド左", 51), (55, "ride_bell_l", "Ride Bell L", "ライドベル左", 53), (56, "ride_r", "Ride R", "ライド右", 59), (57, "ride_bell_r", "Ride Bell R", "ライドベル右", 56), (60, "china", "China", "チャイナ", 52)]
out["drums.muldjord"] = dict(id="drums.muldjord", name="MuldjordKit", name_ja="生ドラム MuldjordKit", category="drums", tags=["ドラム", "drum", "生音", "アコースティック", "rock"], kind="sampled", playable="pads", version="2020-10-18",
  patch=dict(s=dict(gain=-3, choke=60), fx=[room]), params={**sampled(), "length": f("Length", "長さ", .05, 1, 1, "", to("s.length")), "variation": e("Variation", "打音の切替", ["random", "round_robin"], "random", to("s.variation"))}, macros=["tune", "length", "brightness", "reverb_send"],
  pads=[dict(id=i, name=n, name_ja=j, note=k, sfz_key=s, **({"chokes": ["hat_open"]} if i == "hat_closed" else {})) for s, i, n, j, k in MAP],
  license=dict(name="CC BY 4.0", url="https://creativecommons.org/licenses/by/4.0/", author="Lars Muldjord", attribution_required=True),
  manifest=dict(version="2020-10-18", page=FP + "Percussion/acoustic-drum-kit.html", url="https://github.com/freepats/muldjordkit/releases/download/2020-10-18/MuldjordKit-SFZ+FLAC-20201018.7z", filename="MuldjordKit-SFZ+FLAC-20201018.7z", size=165026479,
    sha256="89261006296a9a4d93dfda2c1c5a3925215e24329f408c2c8bc1bcf6ea123c8f", sha256_measured_at="2026-12-26", sfz="MuldjordKit 20201018.sfz", changes=["44.1kHz/24bitから48kHz/32bit floatへ変換", "鍵盤割り当てをGM配列のパッドへ変更", "クローズドハットでオープンハットを減衰させる設定を追加(元SFZには無い)", "個別の音量正規化はしていない"]))

# ---- 追加の録音音源 (FreePats、すべてCC0)。optionalは起動時に自動取得せず、使うときに音源ブラウザから導入する ----
CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"


def recorded(id_, name, ja, cat, tags, page, url, sfz, size, sha, author, rng, gain, organ=False, rev=0, pv=None, retune=None, fix=None, changes=()):
    """rng: 音が出る鍵盤の範囲。録音の範囲より広いときは、端の録音を伸ばして補う。organ: 弾く強さで音量を変えない。retune: 録音の基準音(0=C)ごとの補正(cent、実測による)。fix: 元SFZの設定漏れの修正(録音名→ゾーンの値)。"""
    p = {**sampled(), "release": f("Release", "離鍵後の余韻", .2, 5, 1, "x", to("s.release"), True)}
    p["reverb_send"] = send("Reverb Send", "響き", "reverb", rev)
    if organ: p["dynamics"] = f("Dynamics", "強弱の幅", 0, 2, 0, "", to("s.dyn"))
    fn = url.rsplit("/", 1)[1]; ver = re.search(r"(\d{4})(\d\d)(\d\d)\.", fn); ver = "-".join(ver.groups())
    out[id_] = dict(id=id_, name=name, name_ja=ja, category=cat, tags=tags, kind="sampled", playable="keys", version=ver, optional=True, range=list(rng), **({"preview_note": pv} if pv else {}), **({"retune": retune} if retune else {}), **({"fix": fix} if fix else {}),
      patch=dict(s=dict(gain=gain, release=1), fx=[room]), params=p, macros=["brightness", "dynamics", "release", "reverb_send"],
      license=dict(name="CC0 1.0", url=CC0, author=author, attribution_required=False),
      manifest=dict(version=ver, page=FP + page, url=url, filename=fn, size=size, sha256=sha, sha256_measured_at="2026-12-28", sfz=sfz, changes=["48kHz/32bit floatへ変換", "SFZを内部ゾーン定義へ変換", "個別の音量正規化はしていない", *changes]))


GH = "https://github.com/freepats/"
recorded("guitar.clean", "Electric Guitar Clean", "エレキギター(クリーン)", "guitar", ["ギター", "guitar", "エレキ", "electric", "クリーン", "clean", "生音", "rock"], "ElectricGuitar/clean-electric-guitar.html",
         GH + "electric-guitar-FSBS-clean/releases/download/2026-08-07/EGuitarFSBS-clean-SFZ+FLAC-20260807.7z", "EGuitarFSBS-clean bridge 20260807.sfz", 123736791,
         "a929a3cbfc8289e325be56dab49f5fd560bbc3995c40b69f8f05caee380e8be3", "FreePats (FSBS Electric Guitar)", (35, 86), -8)
recorded("guitar.jazz", "Electric Guitar Jazz", "エレキギター(ジャズ)", "guitar", ["ギター", "guitar", "エレキ", "electric", "ジャズ", "jazz", "生音"], "ElectricGuitar/clean-electric-guitar.html",
         GH + "electric-guitar-FSBS-jazz/releases/download/2026-08-07/EGuitarFSBS-jazz-SFZ+FLAC-20260807.7z", "EGuitarFSBS-jazz bridge 20260807.sfz", 65919794,
         "c584f2e176575ba78c2ae8f45e04309badd0c912e654582880dba3146715c688", "FreePats (FSBS Electric Guitar)", (35, 86), -8)
recorded("guitar.dist", "Electric Guitar Distorted", "エレキギター(歪み)", "guitar", ["ギター", "guitar", "エレキ", "electric", "ディストーション", "歪み", "distortion", "rock", "metal", "生音"], "ElectricGuitar/distorted-electric-guitar.html",
         GH + "electric-guitar-FSBS-dist2/releases/download/2022-09-11/EGuitarFSBS-dist2-SFZ+FLAC-20220911.7z", "EGuitarFSBS-dist2 bridge 20220911.sfz", 135646700,
         "fee513712e10b31c78e45c7263c2860882c8e462d1733a7876a0d97d14303f4c", "FreePats (FSBS Electric Guitar)", (35, 86), -9)
recorded("guitar.nylon", "Nylon Guitar", "クラシックギター", "guitar", ["ギター", "guitar", "アコギ", "アコースティック", "ナイロン", "nylon", "生音"], "Guitar/acoustic-guitar.html",
         FP + "Guitar/SpanishClassicalGuitar/SpanishClassicalGuitar-SFZ+FLAC-20190618.7z", "SpanishClassicalGuitar-20190618.sfz", 4713892,
         "903916921a21662d2237ade7f0e98e55de93cb7b86da219e4e10f4ad385b8f5e", "roberto@zenvoid.org (FreePats)", (29, 88), -6)
recorded("bass.finger", "Finger Bass", "エレキベース(指弾き)", "guitar", ["ベース", "bass", "エレキ", "低音", "指弾き", "生音", "rock"], "ElectricGuitar/clean-electric-bass.html",
         GH + "electric-bass-YR/releases/download/2019-09-30/FingerBassYR-SFZ+FLAC-20190930.7z", "FingerBassYR 20190930.sfz", 3252347,
         "36f87ec9eb086ef25050312522aacf71213c582f46989e0c5a12681304596587", "Andrea Biasior", (26, 55), -6, changes=["録音の範囲(〜A#2)より上は、一番高い録音を伸ばして補った"])
recorded("bass.pick", "Picked Bass", "エレキベース(ピック)", "guitar", ["ベース", "bass", "エレキ", "低音", "ピック", "生音", "rock"], "ElectricGuitar/clean-electric-bass.html",
         GH + "electric-bass-YR/releases/download/2019-09-30/PickedBassYR-SFZ+FLAC-20190930.7z", "PickedBassYR 20190930.sfz", 2819607,
         "aa7650fc206a7ed83ecafa36a24572e1f4ea041938182b981bf111b99e1b8e85", "Andrea Biasior", (26, 55), -5, changes=["録音の範囲(〜A#2)より上は、一番高い録音を伸ばして補った"])
recorded("organ.pipe", "Pipe Organ", "パイプオルガン", "organ", ["オルガン", "organ", "パイプオルガン", "教会", "church", "バッハ", "クラシック"], "Organ/pipe-organ.html",
         FP + "Organ/ChurchOrganEmulation/ChurchOrganEmulation-SFZ-20190924.tar.xz", "ChurchOrganEmulation-20190924.sfz", 13033856,
         "1f0b70a2c2af14cdf051ef2d256b3bb652e7d64c0fdc8bed06642ad2af916db9", "roberto@zenvoid.org (FreePats)", (33, 100), -11, organ=True, rev=0.25,
         retune={"0": -11, "6": 10}, changes=["元の古典調律(Cの録音が+11セント、F#の録音が-10セント)を平均律へ補正"])
recorded("organ.rock", "Rock Organ", "ロックオルガン", "organ", ["オルガン", "organ", "ハモンド", "hammond", "rock", "ロック"], "Organ/electric-organ.html",
         FP + "Organ/RockOrganEmulation/RockOrganEmulation-SFZ-20190715.tar.xz", "RockOrganEmulation-20190715.sfz", 12576272,
         "07321d9498dc31982c44ea9483919df3f426e3d392a15bb2947b0e3fe247f718", "Strix SoundFont Team", (31, 108), -10, organ=True)
recorded("organ.drawbar", "Drawbar Organ", "ドローバーオルガン", "organ", ["オルガン", "organ", "ハモンド", "hammond", "ジャズ", "jazz", "ゴスペル"], "Organ/electric-organ.html",
         FP + "Organ/DrawbarOrganEmulation/DrawbarOrganEmulation-SFZ-20190712.tar.xz", "DrawbarOrganEmulation-20190712.sfz", 6042972,
         "e2da18b0a4d13be7020037e18e4a719387433357e7603d0773990e794dcf5d0f", "roberto@zenvoid.org (FreePats)", (33, 98), -11, organ=True)
recorded("wind.tenor_sax", "Tenor Saxophone", "テナーサックス", "wind", ["サックス", "sax", "管楽器", "ジャズ", "jazz", "生音"], "Reed/saxophone.html",
         FP + "Reed/TenorSaxophone/TenorSaxophone-SFZ-20200717.tar.xz", "TenorSaxophone-20200717.sfz", 41773384,
         "9ee7ee1f54c5f9526f7b9349f88e5f6eadc582c2b2ccaedb4589e8c27f0c7d3e", "Versilian Studios LLC / FreePats", (43, 89), -9)
recorded("wind.clarinet", "Clarinet", "クラリネット", "wind", ["クラリネット", "clarinet", "管楽器", "木管", "生音"], "Reed/clarinet.html",
         FP + "Reed/Clarinet1/Clarinet-SFZ-20190818.tar.xz", "Clarinet-20190818.sfz", 6963336,
         "481fd688f003fc4930e49123199fd88e7430376cb80f3ecfa685d7f610d20a98", "Tyler Dence, Kaili Dence", (45, 91), -12)
recorded("wind.recorder", "Wooden Recorder", "リコーダー", "wind", ["リコーダー", "recorder", "笛", "管楽器", "木管", "生音"], "Wind/recorder.html",
         FP + "Wind/Recorder1/Recorder-SFZ+FLAC-20201205.7z", "Recorder-20201205.sfz", 9323066,
         "871910afe843f90b604acb6acca99697afd0113d4cb0871a93c7660cebab30f1", "Eugene Vlaskin / FreePats", (69, 100), -13, pv=76,
         fix={"E5_02": {"gain": 0}}, changes=["元SFZでE5の片方の録音だけ8dB小さい設定を、他の音と揃えた"])
recorded("strings.harp", "Concert Harp", "ハープ", "mallet", ["ハープ", "harp", "キラキラ", "弦", "クラシック", "生音"], "OrchestralStrings/harp.html",
         FP + "OrchestralStrings/ConcertHarp/ConcertHarp-SFZ-20200702.tar.xz", "ConcertHarp-20200702.sfz", 9502812,
         "e7dacbb92ff11bbb2eff97fe837e370341ef175e6b401309f05b623da87e3a1e", "Versilian Studios LLC / FreePats", (28, 102), -5,
         fix={"F4_mf1": {"key_high": 68}}, changes=["元SFZではG#4の弱音が無音になるため、隣の録音の範囲を1音広げた"])
recorded("mallet.xylophone", "Xylophone", "シロフォン(木琴)", "mallet", ["木琴", "シロフォン", "xylophone", "打楽器", "マレット", "生音"], "ChromaticPercussion/xylophone.html",
         FP + "ChromaticPercussion/Xylophone1/Xylophone-MediumMallets-SFZ-20200706.tar.xz", "Xylophone-MediumMallets-20200706.sfz", 4528996,
         "75a435a7bb5648409eadf1767040ef5f2f406342c4ed7f8ee868ccd9e17a0bbc", "Versilian Studios LLC / FreePats", (46, 99), -3, pv=72)
recorded("mallet.tubular", "Tubular Bells", "チューブラーベル", "mallet", ["鐘", "ベル", "bell", "チャイム", "教会", "生音"], "ChromaticPercussion/tubular-bells.html",
         GH + "tubular-bells1/releases/download/2024-11-30/TubularBells-SFZ+FLAC-20241130.7z", "TubularBells 20241130.sfz", 14042014,
         "222d0cd92320525d4e3baafccfb37aa194ff71d8501b7fb878d6910abb8a25ec", "Versilian Studios LLC / FreePats", (57, 85), -6, pv=69)
recorded("mallet.kalimba", "Kalimba", "カリンバ", "mallet", ["カリンバ", "kalimba", "親指ピアノ", "オルゴール", "ふわふわ", "キラキラ", "生音"], "Ethnic/kalimba.html",
         FP + "Ethnic/Kalimba/Kalimba-SFZ-20190723.tar.xz", "Kalimba-20190723.sfz", 10772472,
         "e26a7346c37849f571d28cb97ece8e1e32b8bcddf93866294d1d41fa55014782", "Xavimart, Gonzalo, Roberto (FreePats)", (48, 84), -3, pv=72)
recorded("piano.honky", "Honky-tonk Piano", "ホンキートンクピアノ", "acoustic", ["ピアノ", "piano", "ホンキートンク", "レトロ", "古い", "生音"], "Piano/honky-tonk-piano.html",
         GH + "old-piano-FB/releases/download/2020-04-01/PianoFB-SFZ+FLAC-20200401.7z", "PianoFB 20200401.sfz", 35745634,
         "da35c93967c421b17f7219c12a37830ffd2b19f54f8a0a71203fc6161b079b45", "Piotr Barcz", (19, 108), -5)

for i, d in out.items():
    assert len(d["macros"]) == 4 and all(m in d["params"] for m in d["macros"]), i
    fxs = {x["id"]: x for x in d["patch"]["fx"]}
    for k, p in d["params"].items():
        if p["type"] == "float": assert p["min"] <= p["default"] <= p["max"], (i, k)
        for x in p["bind"]:
            a = x["to"].split(".")
            if a[0] == "fx": assert a[1] in fxs, (i, k)
pathlib.Path(__file__).with_name("instruments.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")
print(len(out), "instruments")
