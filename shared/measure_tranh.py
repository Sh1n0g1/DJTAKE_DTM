"""ダン・チャイン(VCSL、CC0)の録音48本を測り、tranh_source.json を作る。gen_instruments.py がこれを読む。
使い方: python shared/measure_tranh.py <VCSLのフォルダ>   (numpy, scipy, soundfile が要る。中身は Chordophones/Zithers/Dan Tranh/Normal/*.wav)
files: 録音→[サイズ, SHA-256] / zones: [録音, 実際の音の高さ(MIDI), 強さ, 頭出し(元のフレーム), 音程の補正(cent), 音量の補正(dB)]"""
import hashlib, json, pathlib, re, sys

import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt

root, DIR = pathlib.Path(sys.argv[1]), "Chordophones/Zithers/Dan Tranh/Normal"
N = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
files, rows = {}, []
for p in sorted((root / DIR).glob("*.wav")):
    b = p.read_bytes(); rel = f"{DIR}/{p.name}"; files[rel] = [len(b), hashlib.sha256(b).hexdigest()]
    m = re.fullmatch(r"([a-g])(#?)(\d)_(mf|ff|f)_1\.wav", p.name.lower()); note = N[m[1]] + (m[2] == "#") + (int(m[3]) + 2) * 12  # 実音はファイル名の1オクターブ上
    x, sr = sf.read(p, always_2d=True); y = x.mean(1); on = int(np.argmax(np.abs(y) > np.abs(y).max() * .08)); start = max(0, on - round(.003 * sr))
    # 聞こえる大きさの目安: 150Hzより上の、0.4秒の平均で一番大きいところ
    z = sosfilt(butter(1, 150, "highpass", fs=sr, output="sos"), y); n = int(.4 * sr); c = np.cumsum(np.pad(z ** 2, (1, n))); level = 10 * np.log10((c[n:] - c[:-n]).max() / n)
    # 音程: 弾いた0.1秒後から1秒間の、1〜3倍音のうち一番強いもの
    a = y[on + int(.1 * sr):on + int(1.1 * sr)]; Q = 1 << 19; F = np.abs(np.fft.rfft(a * np.hanning(len(a)), Q)); w, hz, best = sr / Q, 440 * 2 ** ((note - 69) / 12), (0, 0)
    for k in (1, 2, 3):
        i, j = int(hz * k * 2 ** (-80 / 1200) / w), int(hz * k * 2 ** (80 / 1200) / w) + 1; q = i + int(F[i:j].argmax()); best = max(best, (F[q], 1200 * np.log2(q * w / (hz * k))))
    rows.append((rel, note, m[4], start, best[1], level))
zones = []
for layer in ("mf", "f", "ff"):
    r = sorted((x for x in rows if x[2] == layer), key=lambda x: x[1]); k = np.array([x[1] for x in r]); v = np.array([x[5] for x in r]); fit = np.polyval(np.polyfit(k, v, 1), k); mean = v.mean()
    # 強さごとの平均は変えず、鍵盤ごとのばらつきだけを7割減らす
    zones += [[rel, n, lay, st, -round(ct, 1) if abs(ct) > 4 else 0, round(float(np.clip(.7 * (f - l), -4, 4)), 1)] for (rel, n, lay, st, ct, l), f in zip(r, fit)]
    print(layer, "level", round(mean, 1), "spread", round(float((v - fit).std()), 1))
pathlib.Path(__file__).with_name("tranh_source.json").write_text(json.dumps({"files": files, "zones": zones}, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n"); print(len(files), "files")
