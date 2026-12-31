"""管楽器・コントラバス・ティンパニ(VSCO 2 CE)と、鍵盤打楽器(VCSL)の録音を測り、orchestra_source.json を作る。gen_instruments.py がこれを読む。
使い方: PYTHONPATH=backend python shared/measure_orchestra.py <VSCO-2-CEとVCSLが入ったフォルダ>   (numpy scipy soundfile)
rows: [録音, 実際の高さ(MIDI), 鍵盤の下端, 上端, 強さの下端, 上端, 交互に鳴らす順番(0=なし), 頭出し(元のフレーム), 音程の補正(cent), 音量(dB)] / loops: 録音→ループ(48kHzのフレーム)"""
import hashlib, json, pathlib, re, sys
from multiprocessing import Pool

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, sosfilt

from app.services import sfz

ROOT = pathlib.Path(sys.argv[1]); N = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
SUS = {"wind.flute": "FluteSusVib", "wind.oboe": "OboeSusVib", "wind.bassoon": "BassoonSus", "wind.trumpet": "TrumpetSus", "wind.trombone": "TromboneSus", "wind.horn": "FHornSus", "wind.tuba": "TubaSus", "strings.contrabass": "ContrabassSusVB"}
HIT = {"mallet.timpani": "Timpani", "bass.upright": "ContrabassPizz"}
# VCSLにはSFZが無いので、ファイル名の音名と強さから割り当てる。(フォルダ, 名前の型, 強さの段, 音名からMIDIへの足し算)
BAR = {"mallet.marimba": ("Marimba", r"Outrigger_([A-G]#?)(\d)_(soft|med|loud)", ["soft", "med", "loud"], 24),
       "mallet.glockenspiel": ("Glockenspiel", r"glock_(?P<v>soft|medium|loud)_([A-G]#?)(\d)", ["soft", "medium", "loud"], 24),
       "mallet.vibraphone": ("Vibraphone/Soft Mallets", r"soft_([A-G]#?)(\d)_(v1|v2)", ["v1", "v2"], 24)}
# パーカッション(VCSL)。GMの打楽器の番号: (id, 英名, 日本語名, フォルダ, 弱い順のファイル名の型(型に合う録音が複数なら、鳴らすたびに選ぶ), 最大音量(dB), 高さの変更(cent))
P, D, W = "Idiophones/Struck Idiophones/", "Membranophones/Struck Membranophones/", "Aerophones/Edge-blown Aerophones/"
PERC = {28: ("slap", "Slapstick", "スラップ", P + "Slapstick", [r"slapstick_quiet", r"slapstick_rr"], -5, 0), 39: ("clap", "Hand Clap", "手拍子", P + "Claps", [r"^Clap_rr"], -6, 0), 54: ("tambourine", "Tambourine", "タンバリン", P + "Tambourine 1", [r"Hit_v1", r"Hit_v2"], -8, 0),
        56: ("cowbell", "Cowbell", "カウベル", P + "Cowbells", [r"^Cowbell1_Normal_v2", r"^Cowbell1_Normal_v3"], -8, 0), 58: ("vibraslap", "Vibraslap", "ビブラスラップ", P + "Vibraslap/Legacy", [r"vibraslap"], -8, 0),
        60: ("bongo_high", "High Bongo", "ボンゴ(高)", D + "Bongos", [r"BongoH_Hit1_v1", r"BongoH_Hit1_v2", r"BongoH_Hit1_v3"], -5, 0), 61: ("bongo_low", "Low Bongo", "ボンゴ(低)", D + "Bongos", [r"BongoL_Hit1_v1", r"BongoL_Hit1_v2", r"BongoL_Hit1_v3"], -5, 0),
        62: ("conga_mute", "Mute High Conga", "コンガ(ミュート)", D + "Conga", [r"Quinto_HitFM1_v1", r"Quinto_HitFM1_v2"], -6, 0), 63: ("conga_high", "Open High Conga", "コンガ(高)", D + "Conga", [r"Quinto_HitN_v1", r"Quinto_HitN_v2", r"Quinto_HitN_v3"], -5, 0), 64: ("conga_low", "Low Conga", "コンガ(低)", D + "Conga", [r"Tumba_HitN_v2", r"Tumba_HitN_v3", r"Tumba_HitN_v4"], -5, 0),
        67: ("agogo_high", "High Agogo", "アゴゴ(高)", P + "Agogo Bells", [r"High_v1", r"High_v2", r"High_v3"], -9, 0), 68: ("agogo_low", "Low Agogo", "アゴゴ(低)", P + "Agogo Bells", [r"Low_v1", r"Low_v2"], -9, 0), 69: ("cabasa", "Cabasa", "カバサ", P + "Cabasa", [r"Cabasa1_Hit"], -10, 0), 70: ("maracas", "Maracas", "マラカス(シェイカーで代用)", P + "Shaker, Small", [r"HighFaster_Down"], -11, 0),
        71: ("whistle_short", "Short Whistle", "ホイッスル(短)", W + "Ball Whistle", [r"Short"], -11, 0), 72: ("whistle_long", "Long Whistle", "ホイッスル(長)", W + "Ball Whistle", [r"Long"], -11, 0), 73: ("guiro_short", "Short Guiro", "ギロ(短)", P + "Guiro", [r"Guiro_Hit"], -9, 0), 74: ("guiro_long", "Long Guiro", "ギロ(長)", P + "Guiro", [r"Guiro_Slow"], -9, 0),
        75: ("claves", "Claves", "クラベス", P + "Claves", [r"Claves1_Hit_v1", r"Claves1_Hit_v2", r"Claves1_Hit_v3"], -8, 0), 76: ("wood_high", "High Wood Block", "ウッドブロック(高)", P + "Woodblock", [r"wood_click_mp", r"wood_click_f_"], -7, 0), 77: ("wood_low", "Low Wood Block", "ウッドブロック(低)", P + "Woodblock", [r"wood_click_mp", r"wood_click_f_"], -7, -400),
        80: ("triangle_mute", "Mute Triangle", "トライアングル(ミュート)", P + "Triangles", [r"Triangle1_HitM_v1"], -11, 0), 81: ("triangle", "Open Triangle", "トライアングル", P + "Triangles", [r"Triangle1_Hit_v1", r"Triangle1_Hit_v2"], -11, 0), 82: ("shaker", "Shaker", "シェイカー", P + "Shaker, Large", [r"Shake1D"], -10, 0), 83: ("sleigh_bell", "Sleigh Bells", "鈴(スレイベル)", P + "Sleigh Bells", [r"Sleighbells_Hit"], -10, 0), 84: ("bell_tree", "Bell Tree", "ベルツリー", P + "Bell Tree/Stroke", [r"."], -11, 0)}
SPLIT = {1: [(1, 127)], 2: [(1, 75), (76, 127)], 3: [(1, 55), (56, 100), (101, 127)]}


def note(a, o, add): return N[a[0]] + (a[1:] == "#") + int(o) * 12 + add


def rows_sfz(s):
    d = ROOT / "VSCO-2-CE"; out = []
    for r in sfz.parse((d / (s + ".sfz")).read_text(encoding="utf-8")):
        rel = (r["default_path"] + r["sample"]).replace("\\", "/")
        if "Tuba3_sus_F0_" in rel: continue   # 音程が揺れていて使えない
        seq = int(r["seq_position"]) if int(r.get("seq_length", 1)) > 1 else 1 + (float(r["lorand"]) >= .5) if "lorand" in r else 0
        out.append([rel, int(r["pitch_keycenter"]), int(r["lokey"]), int(r["hikey"]), max(1, int(r["lovel"])), int(r["hivel"]), seq])
    return d, out


def rows_bar(i):
    folder, pat, layers, add = BAR[i]; d = ROOT / "VCSL"; f = []
    for p in sorted((d / "Idiophones/Struck Idiophones" / folder).glob("*.wav")):
        if m := re.search(pat, p.name): g = m.groups(); v = m["v"] if "v" in m.groupdict() else g[2]; a, o = (g[1], g[2]) if "v" in m.groupdict() else g[:2]; f.append((note(a, o, add), layers.index(v), p.relative_to(d).as_posix()))
    out = []
    for k in range(len(layers)):
        ks = sorted(x[0] for x in f if x[1] == k)
        for n, v, rel in f:
            if v == k: j = ks.index(n); out.append([rel, n, (ks[j - 1] + n) // 2 + 1 if j else n - 5, (n + ks[j + 1]) // 2 if j + 1 < len(ks) else n + 5, *SPLIT[len(layers)][k], 0])
    return d, out


def fid(rel): return re.sub(r"[^A-Za-z0-9_-]", "_", re.sub(r"\.\w+$", "", rel.split("samples/")[-1]))   # 導入時に sfz.convert が付ける名前と同じ


def one(a):
    """a: (フォルダ, 録音, 高さ, 持続音か, 倍音まで見て音程を測るか, 配布元のSFZにあるループ(元のフレーム)か None)"""
    d, rel, n, sus, rich, given = a; x, sr = sf.read(d / rel, always_2d=True); y = x[:, :2].sum(1) / min(2, x.shape[1]); k = 48000 / sr; q = int(.4 * sr); h = sosfilt(butter(1, 150, "highpass", fs=sr, output="sos"), x[:, :2], axis=0); c = np.cumsum(np.pad((h ** 2).mean(1), (1, q))); level = 10 * np.log10((c[q:] - c[:-q]).max() / q + 1e-12); loop = None
    f = int(.01 * sr); e = 10 * np.log10((y[:len(y) // f * f].reshape(-1, f) ** 2).mean(1) + 1e-12)
    if given: start = 0; ls, le = given[0], given[1] + 1; X = min(int(.02 * sr), (le - ls) // 3, ls); u, v = y[ls - X:ls], y[le - X:le]; loop = dict(loop=True, loop_start=round(ls * k, 2), loop_end=round(le * k, 2), loop_xfade=round(X * k), loop_corr=round(max(0, float((u * v).sum() / np.sqrt((u ** 2).sum() * (v ** 2).sum() + 1e-12))), 2)); body = y[ls:le]   # 配布元のループの継ぎ目を、0.02秒重ねる
    elif sus:
        lv = np.median(e[len(e) // 4:len(e) * 3 // 4]); up = int(np.argmax(np.convolve(e, np.ones(5) / 5, "valid") > lv - 12)) + 2; start = max(0, up * f - int(.04 * sr)); start = 0 if start < .03 * sr else start
        w = np.convolve(e, np.ones(10) / 10, "same"); last = int(np.nonzero(w > lv - 5)[0][-1]) * f; X, MIN = (int(.5 * sr), int(2.5 * sr)) if last - start > 5 * sr else (int(.25 * sr), int(1.0 * sr)) if last - start > 2.2 * sr else (int(.15 * sr), int(.5 * sr)); c2 = np.concatenate([[0], np.cumsum(y ** 2)]); best = None; lead = int(min(1, .2 * (last - start) / sr) * sr)
        for le in range(max(start + lead + MIN + 2 * X, last - int(1.2 * sr)), last, int(.05 * sr)):
            lo, hi = start + lead, le - MIN - X
            if hi <= lo: continue
            t = y[le - X:le]; cc = fftconvolve(y[lo:hi + X], t[::-1], "valid"); pw = c2[lo + X:hi + X + 1] - c2[lo:hi + 1]; te = (t ** 2).sum(); r = cc / np.sqrt(pw * te + 1e-12); s = r - .03 * np.abs(10 * np.log10(pw / te + 1e-9)); j = int(s.argmax())
            if best is None or s[j] > best[0]: best = (float(s[j]), float(r[j]), lo + j + X, le)
        _, r, ls, le = best; loop = dict(attack_ms=30 if start else 1, loop=True, loop_start=round(ls * k, 2), loop_end=round(le * k, 2), loop_xfade=round(X * k), loop_corr=round(max(0, r), 2)); body = y[ls:le]
    else: on = int(np.argmax(np.abs(y) > np.abs(y).max() * .05)); start = max(0, on - round(.003 * sr)); body = y[on + int(.08 * sr):on + int(1.1 * sr)]
    # 音程: 平均律の位置から±1.2半音の中での、1〜4倍音の重心(ビブラートをならす)。強い倍音ほど重く見る
    Q = 1 << 19; F = np.abs(np.fft.rfft(body[:Q] * np.hanning(len(body[:Q])), Q)) ** 2; w = sr / Q; hz = 440 * 2 ** ((n - 69) / 12); A = B = 0
    for m in range(1, 5 if sus or rich or "Contrabass" in rel else 2):
        i, j = int(hz * m * 2 ** (-120 / 1200) / w), int(hz * m * 2 ** (120 / 1200) / w); p = i + int(F[i:j].argmax()); i, j = int(p * 2 ** (-45 / 1200)), int(p * 2 ** (45 / 1200)) + 1; E = F[i:j].sum(); A += E ** .5 * 1200 * np.log2((np.arange(i, j) * F[i:j]).sum() / E * w / (hz * m)); B += E ** .5
    lo = int(30 / w); top = 69 + 12 * np.log2((lo + int(F[lo:].argmax())) * w / 440)
    b = (d / rel).read_bytes(); n5 = int(.1 * sr); q = np.sqrt((x[:len(x) // n5 * n5, :2].reshape(-1, n5 * min(2, x.shape[1])) ** 2).mean(1)); return rel, start, A / B, level, 20 * np.log10(np.abs(x).max()), loop, [len(b), hashlib.sha256(b).hexdigest()], top, 20 * np.log10(q[q > 0].min() + 1e-9)


def build(i, src=None, sus=None, given={}):
    """src: (フォルダ, 割り当て)。省略すると、このファイルの表から作る。"""
    sus = i in SUS if sus is None else sus; d, rows = src or (rows_bar(i) if i in BAR else rows_sfz((SUS | HIT)[i])); m = {r[0]: one((d, r[0], r[1], sus, src is not None, given.get(r[0]))) for r in rows}; lay = lambda r: 3 if (r[4], r[5]) == (1, 127) else 2 if r[5] == 127 else 0 if r[4] == 1 else 1; log = []; out = []
    # 弱く弾いた録音のうち、揃えると雑音が目立つ段は使わず、1つ上の段を弱い方まで広げる
    for v in (0, 1):
        R = [r for r in rows if lay(r) == v]
        if R and np.median([m[r[0]][8] - m[r[0]][3] for r in R]) > -36:
            log.append(f"段{v}は雑音が多いので外した({np.median([m[r[0]][8] - m[r[0]][3] for r in R]):.0f}dB)"); rows = [r for r in rows if lay(r) != v]
            for r in rows: r[4] = 1 if not any(o[2] <= r[2] <= o[3] and o[4] < r[4] for o in rows) else r[4]
    m = {r[0]: m[r[0]] for r in rows}
    for v in {lay(r) for r in rows}:   # 強さの段ごとの平均を揃え(強弱はエンジンの音量変化で付ける)、鍵盤ごとのばらつきを3/4減らす
        R = [r for r in rows if lay(r) == v]; L = np.array([m[r[0]][3] for r in R]); K = np.array([r[1] for r in R]); fit = np.polyval(np.polyfit(K, L, 1), K) if len(set(K)) > 3 else np.full(len(L), L.mean())
        for r, l, f in zip(R, L, fit): c = m[r[0]][2]; top = -4 - m[r[0]][4]; out.append([*r, m[r[0]][1], round(-c, 1) if abs(c) > 4 else 0, round(float(top if not sus else min(top, -20 - (l if v == 3 else L.mean()) + (0 if v == 3 else np.clip(.75 * (f - l), -6, 6)))), 1)])   # 減衰する音は最大音量で揃える
        log.append(f"段{v} 平均{L.mean():.1f} ばらつき{(L - fit).std():.1f} 雑音{np.median([m[r[0]][8] - m[r[0]][3] for r in R]):.0f}")
    peak = max(m[r[0]][4] + r[9] for r in out); fix = {fid(k): x[5] for k, x in m.items() if x[5]}
    txt = f"== {i} {len(m)}録音 {sum(x[6][0] for x in m.values()) / 1e6:.0f}MB 鍵盤{min(r[2] for r in out)}-{max(r[3] for r in out)} 最大{peak:.1f}dB " + " ".join(log) + "\n   ずれ(cent) " + " ".join(f"{r[1]}:{m[r[0]][2]:+.0f}" for r in sorted(out, key=lambda r: r[1])) + ("\n   似かた " + " ".join(str(x[5].get("loop_corr", "-")) for x in m.values()) + " 長さ(秒) " + " ".join(str(round((x[5]["loop_end"] - x[5]["loop_start"]) / 48000, 1)) for x in m.values()) if sus else "\n   一番強い音 " + " ".join(f"{r[1]}:{m[r[0]][7]:.1f}" for r in sorted(out, key=lambda r: r[1])[::2]))
    return i, dict(peak=round(float(peak), 1), files={k: x[6] for k, x in m.items()}, rows=out, loops=fix), txt


def kit(_):
    d = ROOT / "VCSL"; files, pads, rows = {}, [], []
    for n, (pid, en, ja, folder, layers, top, cents) in PERC.items():
        pads.append([n, pid, en, ja])
        for k, pat in enumerate(layers):
            hits = sorted(p for p in (d / folder).glob("*.wav") if re.search(pat, p.name)); assert hits, (pid, pat)
            for j, p in enumerate(hits):
                b = p.read_bytes(); rel = p.relative_to(d).as_posix(); files[rel] = [len(b), hashlib.sha256(b).hexdigest()]; x, sr = sf.read(p, always_2d=True); a = np.abs(x).max(1); on = int(np.argmax(a > a.max() * .05)); rows.append([rel, n, *SPLIT[len(layers)][k], round(j / len(hits), 4), round((j + 1) / len(hits), 4), max(0, on - round(.002 * sr)), cents, round(float(top - 20 * np.log10(a.max())), 1)])
    return "drums.percussion", dict(files=files, pads=pads, rows=rows), f"== パーカッション {len(pads)}種 {len(files)}録音 {sum(v[0] for v in files.values()) / 1e6:.0f}MB 音量の補正 {min(r[-1] for r in rows)}〜{max(r[-1] for r in rows)}dB"


if __name__ == "__main__":
    with Pool(6) as p: res = p.map(build, [*SUS, *HIT, *BAR], 1) + [kit(0)]
    for _, _, t in res: print(t)
    pathlib.Path(__file__).with_name("orchestra_source.json").write_text(json.dumps({i: d for i, d, _ in res}, ensure_ascii=False, separators=(",", ":")).replace('],["', '],\n["') + "\n", encoding="utf-8", newline="\n")
