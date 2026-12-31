"""VSCO 2 CEの弦について、使うファイルのサイズとSHA-256、鍵盤の割り当て、持続音の頭出しとループ点を測り、shared/strings_source.json に書く。
録音を取得し直した時だけ使う: python shared/measure_strings.py <VSCO-2-CEを展開したフォルダ>   (numpy scipy soundfile)
"""
import hashlib, json, pathlib, re, sys

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, sosfilt

XF, MIN = .5, 2.5  # 継ぎ目を重ねる長さ、ループの最短(秒)


def env(x, sr, ms):
    n = int(sr * ms / 1000); m = len(x) // n; return 10 * np.log10((x[:m * n] ** 2).mean(1).reshape(m, n).mean(1) + 1e-12), n


def level(p):
    """聴こえる大きさの目安: 低域を軽く落とした、0.4秒窓の最大(dB)"""
    x, sr = sf.read(p, always_2d=True); y = sosfilt(butter(1, 150, "highpass", fs=sr, output="sos"), x, axis=0); n = int(.4 * sr); c = np.cumsum(np.pad((y ** 2).mean(1), (1, n))); return 10 * np.log10((c[n:] - c[:-n]).max() / n + 1e-12)


def trims(rows):
    """同じ強さで録った鍵盤どうしの音量のばらつきを、中央値へ3/4だけ寄せる補正(dB)。強弱の差は変えない。"""
    out = {}
    for v in {r[4] for r in rows}: q = {r[0]: r[5] for r in rows if r[4] == v}; m = np.median([*q.values()]); out |= {k: round(float(np.clip(.75 * (m - x), -10, 6)), 1) for k, x in q.items()}
    return out


def cents(p, midi):
    """伸ばしている部分の平均の音程(平均律からのずれ、cent)。ビブラートは1〜6倍音の重心でならす。"""
    x, sr = sf.read(p, always_2d=True); y = x[int(1.5 * sr):int(5.5 * sr)].mean(1); N = 1 << 20; F = np.abs(np.fft.rfft(y * np.hanning(len(y)), N)) ** 2; w = sr / N; hz = 440 * 2 ** ((midi - 69) / 12); a = b = 0
    for h in range(1, 7):
        i, j = (int(hz * h * 2 ** (c / 1200) / w) for c in (-80, 80)); e = F[i:j].sum(); a += e ** .5 * 1200 * np.log2((np.arange(i, j) * w * F[i:j]).sum() / e / (hz * h)); b += e ** .5
    return a / b


def measure(p):
    x, sr = sf.read(p, always_2d=True); fine, nf = env(x, sr, 10); e, n = env(x, sr, 100); lvl = np.median(e[len(e) // 4:len(e) * 3 // 4]); up = (int(np.argmax(np.convolve(fine, np.ones(5) / 5, "valid") > lvl - 12)) + 2) * nf
    start = max(0, up - int(.04 * sr)); start = 0 if start < .03 * sr else start
    last = int(np.nonzero(e > lvl - 5)[0][-1]) * n; X = int(XF * sr); y = x[:, :2].sum(1); best = None
    c2 = np.concatenate([[0], np.cumsum(y ** 2)])
    for le in range(last - int(1.5 * sr), last, int(.05 * sr)):
        lo, hi = start + int(1 * sr), le - int(MIN * sr) - X  # 比べる区間の先頭の範囲
        if hi <= lo: continue
        t = y[le - X:le]; c = fftconvolve(y[lo:hi + X], t[::-1], "valid"); pw = c2[lo + X:hi + X + 1] - c2[lo:hi + 1]; te = (t ** 2).sum(); r = c / np.sqrt(pw * te + 1e-12); s = r - .03 * np.abs(10 * np.log10(pw / te + 1e-9)); k = int(s.argmax())
        if best is None or s[k] > best[0]: best = (float(s[k]), float(r[k]), lo + k + X, le)
    k = 48000 / sr; _, r, ls, le = best
    return dict(start=round(start * k), attack_ms=30 if start else 1, loop=True, loop_start=round(ls * k, 2), loop_end=round(le * k, 2), loop_xfade=round(X * k), loop_corr=round(max(0, r), 2))


if __name__ == "__main__":
    root, files, maps, zones = pathlib.Path(sys.argv[1]), {}, {}, {}
    def add(rel): b = (root / rel).read_bytes(); files[rel] = [len(b), hashlib.sha256(b).hexdigest()]
    for s in ("ViolinEnsSusVib", "SViolinVib", "CelloEnsSusVib", "ViolinEnsSpic", "CelloEnsSpic", "ViolinEnsPizz", "CelloEnsPizz"):
        add(s + ".sfz"); text = (root / (s + ".sfz")).read_text(encoding="utf-8"); base = re.search(r"default_path=(.*)", text)[1].strip().replace("\\", "/"); maps[s + ".sfz"] = m = []
        for r in text.split("<region>")[1:]:
            o = dict(re.findall(r"(\w+)=([^\r\n]*)", r)); rel = base + o["sample"].strip(); m.append([rel, int(o["lokey"]), int(o["hikey"]), float(o["volume"]), o["hivel"] == "127", level(root / rel)]); add(rel)
            if "Vib" in s: zones[re.sub(r"[^A-Za-z0-9_-]", "_", rel[:-4])] = z = measure(root / rel); c = cents(root / rel, int(o["pitch_keycenter"])); z.update({"tune": -round(c)} if abs(c) > 4 else {}); print(rel, round(c, 1), z)
        t = trims(m); maps[s + ".sfz"] = [[*r[:4], t[r[0]], int(r[4])] for r in m]; print(s, t)  # 録音, 下端, 上端, SFZの音量, 補正, 1=強い方の録音
    pathlib.Path(__file__).with_name("strings_source.json").write_text(json.dumps(dict(files=files, maps=maps, zones=zones), indent=1) + "\n", encoding="utf-8", newline="\n")
