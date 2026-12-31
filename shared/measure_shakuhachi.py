"""尺八の独奏の録音(Bruno Deschênes、CC BY 4.0)から、1音ずつの切り出し位置・音程・音量・ループ点を測り、shakuhachi_source.json を作る。gen_instruments.py がこれを読む。
使い方: python shared/measure_shakuhachi.py <Daiwa-gaku-….mp3>   (numpy, scipy, soundfile が要る)
録音は左右で波形が逆向きの音があるので、音ごとに大きい方の片側だけを使う。ループは、0.2秒重ねた時に波形が一番よく似る所。"""
import hashlib, json, pathlib, sys

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, sosfilt

# (音の高さ, 録音の中の始まり, 終わり(秒))。伸ばしている間の音程が安定していて、前の音の残りが少ない所を選んだ
NOTES = [(59, 9.60, 14.20), (64, 1.60, 7.00), (65, 117.27, 118.70), (69, 112.80, 115.10), (71, 38.74, 42.15), (76, 84.95, 88.80), (77, 77.00, 79.10), (81, 60.50, 61.66), (83, 62.50, 64.44), (84, 68.80, 71.50)]
XF, LAG = .2, 1 / 1500
p = pathlib.Path(sys.argv[1]); b = p.read_bytes(); x, sr = sf.read(p, always_2d=True); zones = []


def pitch(y):
    """倍音1〜3のうち一番強いものの山から測った高さ(MIDI)。粗い見当は自己相関で付ける。"""
    F = np.abs(np.fft.rfft(y * np.hanning(len(y)), 1 << 19)); r = np.fft.irfft(F ** 2)[:600]; lo = int(sr * LAG); s = r[lo:]; pk = [k for k in range(1, len(s) - 1) if s[k - 1] < s[k] >= s[k + 1]]; m = max(s[k] for k in pk); hz = sr / (lo + next(k for k in pk if s[k] > .85 * m)); w = sr / (1 << 19); best = (0, 0)
    for h in (1, 2, 3): i, j = int(hz * h * .97 / w), int(hz * h * 1.03 / w); q = i + int(F[i:j].argmax()); best = max(best, (F[q], q * w / h))
    return 69 + 12 * np.log2(best[1] / 440)


for note, a, e in NOTES:
    s = x[int(a * sr):int(e * sr)]; ch = int((s ** 2).mean(0).argmax()); y = s[:, ch]; n = int(.02 * sr); env = 20 * np.log10(np.sqrt((y[:len(y) // n * n].reshape(-1, n) ** 2).mean(1)) + 1e-9); mid = np.median(env)
    on = max(0, int(np.argmax(env > mid - 12)) * n - int(.05 * sr)); y = y[on:]; X = int(XF * sr); MIN = int(min(1.0, .35 * len(y) / sr) * sr); c2 = np.concatenate([[0], np.cumsum(y ** 2)]); first = int(min(.45, .15 * len(y) / sr) * sr); best = None
    for le in range(max(first + X + MIN + 1, len(y) - int(1.2 * sr)), len(y) - int(.03 * sr), int(.01 * sr)):
        t = y[le - X:le]; hi = le - MIN - X
        if hi <= first: continue
        c = fftconvolve(y[first:hi + X], t[::-1], "valid"); pw = c2[first + X:hi + X + 1] - c2[first:hi + 1]; te = (t ** 2).sum(); r = c / np.sqrt(pw * te + 1e-12); q = r - .04 * np.abs(10 * np.log10(pw / te)); k = int(q.argmax())
        if best is None or q[k] > best[0]: best = (float(q[k]), float(r[k]), first + k + X, le)
    _, corr, ls, le = best; body = y[ls:le]; z = sosfilt(butter(1, 150, "highpass", fs=sr, output="sos"), body); lv = 10 * np.log10((z ** 2).mean()); f = pitch(body); k = 48000 / sr
    start = int(a * sr) + on; zones.append(dict(note=note, cut=[start, start + min(len(y), le + int(.05 * sr)), ch], tune=round((note - f) * 100, 1), gain=round(-20 - lv, 1), loop_start=round(ls * k, 2), loop_end=round(le * k, 2), loop_xfade=round(X * k), loop_corr=round(max(0, corr), 2)))
    print(zones[-1], "level", round(lv, 1), "loop", round((le - ls) / sr, 2), "s, attack", round(float(np.argmax(env > mid - 3)) * .02 - on / sr, 2))
pathlib.Path(__file__).with_name("shakuhachi_source.json").write_text(json.dumps(dict(size=len(b), sha256=hashlib.sha256(b).hexdigest(), zones=zones), indent=1) + "\n", encoding="utf-8", newline="\n")
