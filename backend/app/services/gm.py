"""General MIDIの音色番号(0始まり)と、このアプリの音源の対応表。音源を足したら、ここの候補の先頭に足す。

各行は (英名, 日本語名, 合い方, 候補)。合い方は exact=その楽器がある、near=似た音で代用、missing=その楽器が無い(候補は一番近い音)。
候補は良い順。未導入のもの、出せない高さの音があるものは飛ばす。"synth:" は内蔵シンセのプリセットで、必ず鳴る。
"""
E, N, X = "exact", "near", "missing"
PIANO, EP, ORGAN = ["piano.upright_kw", "synth:Electric Keys"], ["synth:Electric Keys"], ["organ.drawbar", "organ.rock", "synth:Electric Keys"]
BELL, SAX, WIND = ["kawaii.bell"], ["wind.tenor_sax", "wind.clarinet", "synth:Synth Lead"], ["wind.recorder", "wind.clarinet", "synth:Chiptune"]
REED, STR, PAD = ["wind.clarinet", "wind.tenor_sax", "synth:Synth Lead"], ["strings.ensemble", "synth:Pad"], ["future.pad"]
BASS, BRASS, SAW, SQ = ["bass.finger", "synth:Synth Bass"], ["future.saw"], ["synth:Synth Lead"], ["chip.square"]
AAH, OOH = ["choir.aah", "future.pad"], ["choir.ooh", "future.pad"]
ZITHER = ["strings.dan_tranh", "strings.harp", "guitar.nylon", "synth:Pluck"]
PLUCK, NYLON, FX = ["strings.harp", "guitar.nylon", "synth:Pluck"], ["guitar.nylon", "synth:Pluck"], ["hyper.glitch"]
GM: list[tuple[str, str, str, list[str]]] = [
    ("Acoustic Grand Piano", "グランドピアノ", E, PIANO), ("Bright Acoustic Piano", "ブライトピアノ", E, PIANO), ("Electric Grand Piano", "エレクトリックグランド", N, PIANO), ("Honky-tonk Piano", "ホンキートンクピアノ", E, ["piano.honky", *PIANO]),
    ("Electric Piano 1", "エレピ1", N, EP), ("Electric Piano 2", "エレピ2", N, EP), ("Harpsichord", "チェンバロ", E, ["acoustic.harpsichord", *PLUCK]), ("Clavinet", "クラビネット", X, ["guitar.clean", "synth:Pluck"]),
    ("Celesta", "チェレスタ", N, ["mallet.glockenspiel", *BELL]), ("Glockenspiel", "グロッケン", E, ["mallet.glockenspiel", *BELL]), ("Music Box", "オルゴール", N, ["mallet.kalimba", *BELL]), ("Vibraphone", "ビブラフォン", E, ["mallet.vibraphone", *BELL]),
    ("Marimba", "マリンバ", E, ["mallet.marimba", "mallet.xylophone", "mallet.kalimba", "synth:Pluck"]), ("Xylophone", "シロフォン", E, ["mallet.xylophone", "synth:Pluck"]), ("Tubular Bells", "チューブラーベル", E, ["mallet.tubular", *BELL]), ("Dulcimer", "ダルシマー", X, PLUCK),
    ("Drawbar Organ", "ドローバーオルガン", E, ORGAN), ("Percussive Organ", "パーカッシブオルガン", N, ORGAN), ("Rock Organ", "ロックオルガン", E, ["organ.rock", *ORGAN]), ("Church Organ", "パイプオルガン", E, ["organ.pipe", *ORGAN]),
    ("Reed Organ", "リードオルガン", N, ["organ.accordion", *ORGAN]), ("Accordion", "アコーディオン", E, ["organ.accordion", *ORGAN]), ("Harmonica", "ハーモニカ", E, ["wind.harmonica", *REED]), ("Tango Accordion", "バンドネオン", N, ["organ.accordion", *ORGAN]),
    ("Acoustic Guitar (nylon)", "クラシックギター", E, NYLON), ("Acoustic Guitar (steel)", "アコギ(スチール弦)", N, ["guitar.steel", *NYLON]), ("Electric Guitar (jazz)", "ジャズギター", E, ["guitar.jazz", "guitar.clean", *NYLON]), ("Electric Guitar (clean)", "クリーンギター", E, ["guitar.clean", "guitar.jazz", *NYLON]),
    ("Electric Guitar (muted)", "ミュートギター", N, ["guitar.clean", *NYLON]), ("Overdriven Guitar", "オーバードライブギター", N, ["guitar.dist", "synth:Hyperpop Metal"]), ("Distortion Guitar", "ディストーションギター", E, ["guitar.dist", "synth:Hyperpop Metal"]), ("Guitar Harmonics", "ギターハーモニクス", X, ["guitar.clean", *BELL]),
    ("Acoustic Bass", "ウッドベース", E, ["bass.upright", *BASS]), ("Electric Bass (finger)", "エレキベース(指)", E, BASS), ("Electric Bass (pick)", "エレキベース(ピック)", E, ["bass.pick", *BASS]), ("Fretless Bass", "フレットレスベース", N, BASS),
    ("Slap Bass 1", "スラップベース1", X, ["bass.pick", *BASS]), ("Slap Bass 2", "スラップベース2", X, ["bass.pick", *BASS]), ("Synth Bass 1", "シンセベース1", E, ["synth:Synth Bass"]), ("Synth Bass 2", "シンセベース2", E, ["synth:Synth Bass"]),
    ("Violin", "バイオリン", E, ["strings.violin", *STR]), ("Viola", "ビオラ", N, ["strings.violin", *STR]), ("Cello", "チェロ", E, ["strings.cello", *STR]), ("Contrabass", "コントラバス", E, ["strings.contrabass", "strings.cello", *STR]),
    ("Tremolo Strings", "トレモロ", X, STR), ("Pizzicato Strings", "ピチカート", E, ["strings.pizzicato", "synth:Pluck"]), ("Orchestral Harp", "ハープ", E, PLUCK), ("Timpani", "ティンパニ", E, ["mallet.timpani", "synth:808"]),
    ("String Ensemble 1", "ストリングス1", E, STR), ("String Ensemble 2", "ストリングス2", E, STR), ("Synth Strings 1", "シンセストリングス1", N, ["synth:Pad"]), ("Synth Strings 2", "シンセストリングス2", N, ["synth:Pad"]),
    ("Choir Aahs", "合唱(アー)", N, AAH), ("Voice Oohs", "声(ウー)", N, OOH), ("Synth Voice", "シンセボイス", N, AAH), ("Orchestra Hit", "オーケストラヒット", X, ["strings.spiccato", *BRASS]),
    ("Trumpet", "トランペット", E, ["wind.trumpet", *SAX]), ("Trombone", "トロンボーン", E, ["wind.trombone", *SAX]), ("Tuba", "チューバ", E, ["wind.tuba", "organ.pipe", "synth:Synth Bass"]), ("Muted Trumpet", "ミュートトランペット", N, ["wind.trumpet", *REED]),
    ("French Horn", "ホルン", E, ["wind.horn", *REED]), ("Brass Section", "ブラスセクション", N, ["wind.trumpet", "wind.horn", *BRASS]), ("Synth Brass 1", "シンセブラス1", N, BRASS), ("Synth Brass 2", "シンセブラス2", N, BRASS),
    ("Soprano Sax", "ソプラノサックス", N, SAX), ("Alto Sax", "アルトサックス", N, SAX), ("Tenor Sax", "テナーサックス", E, SAX), ("Baritone Sax", "バリトンサックス", N, SAX),
    ("Oboe", "オーボエ", E, ["wind.oboe", *REED]), ("English Horn", "イングリッシュホルン", N, ["wind.oboe", *REED]), ("Bassoon", "ファゴット", E, ["wind.bassoon", "wind.tenor_sax", "strings.cello", "synth:Synth Lead"]), ("Clarinet", "クラリネット", E, REED),
    ("Piccolo", "ピッコロ", N, ["wind.flute", *WIND]), ("Flute", "フルート", E, ["wind.flute", *WIND]), ("Recorder", "リコーダー", E, WIND), ("Pan Flute", "パンフルート", N, ["wind.flute", *WIND]),
    ("Blown Bottle", "ボトルを吹く音", X, WIND), ("Shakuhachi", "尺八", E, ["wind.shakuhachi", *WIND]), ("Whistle", "口笛", X, WIND), ("Ocarina", "オカリナ", E, ["wind.ocarina", *WIND]),
    ("Lead 1 (square)", "リード(矩形波)", E, SQ), ("Lead 2 (sawtooth)", "リード(のこぎり波)", E, SAW), ("Lead 3 (calliope)", "リード(カリオペ)", N, SQ), ("Lead 4 (chiff)", "リード(チフ)", N, SQ),
    ("Lead 5 (charang)", "リード(チャランゴ)", N, ["synth:Hyperpop Metal"]), ("Lead 6 (voice)", "リード(声)", N, ["choir.aah", *SAW]), ("Lead 7 (fifths)", "リード(5度)", N, SAW), ("Lead 8 (bass + lead)", "リード(ベース+リード)", N, SAW),
    *[(f"Pad {i + 1} ({a})", f"パッド({b})", N, AAH if a == "choir" else PAD) for i, (a, b) in enumerate([("new age", "ニューエイジ"), ("warm", "ウォーム"), ("polysynth", "ポリシンセ"), ("choir", "合唱"), ("bowed", "弓"), ("metallic", "金属"), ("halo", "ハロー"), ("sweep", "スイープ")])],
    ("FX 1 (rain)", "効果(雨)", N, BELL), ("FX 2 (soundtrack)", "効果(サウンドトラック)", N, PAD), ("FX 3 (crystal)", "効果(クリスタル)", N, BELL), ("FX 4 (atmosphere)", "効果(空気感)", N, PAD),
    ("FX 5 (brightness)", "効果(明るさ)", N, BELL), ("FX 6 (goblins)", "効果(ゴブリン)", N, PAD), ("FX 7 (echoes)", "効果(エコー)", N, PAD), ("FX 8 (sci-fi)", "効果(SF)", N, PAD),
    ("Sitar", "シタール", X, NYLON), ("Banjo", "バンジョー", E, ["guitar.banjo", "guitar.clean", *NYLON]), ("Shamisen", "三味線", X, ZITHER), ("Koto", "琴", N, ZITHER),
    ("Kalimba", "カリンバ", E, ["mallet.kalimba", *BELL]), ("Bagpipe", "バグパイプ", X, REED), ("Fiddle", "フィドル", N, ["strings.violin", *STR]), ("Shanai", "シャナイ", X, ["wind.oboe", *REED]),
    ("Tinkle Bell", "ティンクルベル", N, BELL), ("Agogo", "アゴゴ", X, BELL), ("Steel Drums", "スチールドラム", E, ["mallet.steel_drum", "mallet.kalimba", *BELL]), ("Woodblock", "ウッドブロック", X, ["mallet.xylophone", "synth:Pluck"]),
    ("Taiko Drum", "太鼓", X, ["synth:808"]), ("Melodic Tom", "タム", N, ["synth:Laser Tom"]), ("Synth Drum", "シンセドラム", N, ["synth:Laser Tom"]), ("Reverse Cymbal", "逆再生シンバル", X, FX),
    *[(a, b, X, FX) for a, b in [("Guitar Fret Noise", "ギターのフレット音"), ("Breath Noise", "息の音"), ("Seashore", "波の音"), ("Bird Tweet", "鳥の声"), ("Telephone Ring", "電話のベル"), ("Helicopter", "ヘリコプター"), ("Applause", "拍手"), ("Gunshot", "銃声")]],
]

PERCUSSION = "drums.percussion"   # キットに無い打楽器(ボンゴなど)は、この音源の別のトラックに分ける
DRUMS, DRUMS_EL = ["drums.muldjord", "drums.pop", "kit"], ["drums.pop", "kit"]
ELECTRIC = range(24, 32)   # ドラムのセット番号。24=エレクトロニック、25=TR-808
# 打楽器(10ch)で、キットに無い音の代わり。見つかるまで順にたどる
DRUM_NEAR = {27: 39, 28: 39, 29: 42, 30: 42, 31: 37, 32: 37, 33: 37, 34: 53, 35: 36, 37: 39, 39: 38, 40: 38, 41: 45, 43: 41, 44: 42, 45: 48, 46: 42, 47: 48, 49: 57, 50: 48, 51: 59, 52: 49, 53: 51, 54: 42, 55: 49, 56: 53, 57: 49, 58: 42, 59: 46,
             60: 50, 61: 48, 62: 50, 63: 50, 64: 45, 65: 50, 66: 48, 67: 53, 68: 53, 69: 42, 70: 42, 71: 42, 72: 46, 73: 42, 74: 46, 75: 37, 76: 37, 77: 37, 78: 42, 79: 46, 80: 53, 81: 53, 82: 42, 83: 53, 84: 53, 85: 37, 86: 41, 87: 41}


def drum(note: int, have: set[int]) -> int | None:
    seen = set()
    while note not in have:
        if note in seen or note not in DRUM_NEAR: return 46 if note in (49, 57) and 46 in have else None   # シンバルが無いキットでは、開いたハイハット
        seen.add(note); note = DRUM_NEAR[note]
    return note
