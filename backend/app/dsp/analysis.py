"""スペクトル・ラウドネス・オンセット等の計測。全て実信号から求め、測れない値はNone。"""
import base64

import numpy as np

from .loudness import measure
from .pitch import analyze, describe, mono

SR = 48000
BANDS = {"sub": (20, 60), "low": (60, 250), "low_mid": (250, 500), "mid": (500, 2000), "high_mid": (2000, 6000), "high": (6000, 20000)}
METRICS = {
    "peak_dbfs": "サンプルピーク(dBFS)", "rms_dbfs": "全chの二乗平均(dBFS。フルスケール正弦波=-3.01)", "lufs_integrated": "BS.1770-4 統合ラウドネス(LUFS)。0.4秒未満や無音はnull",
    "lufs_short_term_max": "3秒窓の最大(LUFS)", "lufs_momentary_max": "400ms窓の最大(LUFS)", "true_peak_dbtp": "4倍オーバーサンプリングのピーク(dBTP)", "clipping_count": "|x|>=0.999が3サンプル以上続いた回数",
    "dynamic_range_db": "EBU Tech 3342 Loudness Range(LU)。6秒未満はnull", "crest_factor_db": "ピーク-RMS(dB)", "band_energy_db": "帯域ごとのパワー(dBFS, Hann平均スペクトル)。sub20-60 low60-250 low_mid250-500 mid500-2k high_mid2-6k high6-20k",
    "stereo_correlation": "左右の相関(-1〜1)。モノラル素材と無音はnull", "silence_sec": "20ms RMSが-60dBFS未満の合計秒数", "estimated_pitch": "単音とみなせた場合だけ。先頭20秒を使用", "estimated_bpm": "オンセットの周期性による推定。4秒未満または不明瞭ならnull"}
db = lambda v: round(float(20 * np.log10(v)), 2) if v > 1e-9 else None


def frames_rms(x, win=960):
    n = len(x) // win
    return np.sqrt((x[:n * win] ** 2).reshape(n, win, -1).mean(1).max(1)) if n else np.zeros(0)


def spectrum(x, fft_size=8192, max_points=1024) -> dict:
    n = fft_size
    if len(x) < n: x = np.pad(x, ((0, n - len(x)), (0, 0)))
    w = np.hanning(n + 1)[:-1]; starts = np.unique(np.linspace(0, len(x) - n, min(400, max(1, (len(x) - n) // (n // 2) + 1))).astype(int)); p = np.zeros(n // 2 + 1)
    for s in starts: p += (np.abs(np.fft.rfft(x[s:s + n] * w[:, None], axis=0)) ** 2).mean(1)
    a = np.sqrt(p / len(starts)) * 4 / n; f = np.arange(len(a)) * SR / n; d = 20 * np.log10(a + 1e-9)
    pk = np.flatnonzero((d[1:-1] > d[:-2]) & (d[1:-1] >= d[2:]) & (d[1:-1] > max(d.max() - 60, -90))) + 1; out = []
    for i in pk[np.argsort(-d[pk])][:12]:
        u, v, z = d[i - 1:i + 2]; q = u - 2 * v + z; fr = (i + (0.5 * (u - z) / q if q else 0)) * SR / n
        if fr > 15: t = describe(fr); out.append({"frequency_hz": round(float(fr), 2), "db": round(float(v), 2), "note": t["note"], "cents": t["cents"]})
    if len(f) > max_points:  # 低域の分解能を残して対数間隔で最大値にまとめる
        e = np.unique(np.round(np.geomspace(1, len(f) - 1, max_points)).astype(int)); f, d = f[e], np.maximum.reduceat(d, e)
    return {"fft_size": n, "window": "hann", "sample_rate": SR, "frequencies": np.round(f, 2).tolist(), "db": np.round(d, 2).tolist(), "peaks": out}


def spectrogram(x, fft_size=4096, width=800, height=256, scale="log", min_hz=40, max_hz=16000) -> dict:
    y = mono(x); n = fft_size; width = min(width, 4000); y = np.pad(y, (n // 2, n)); c = np.linspace(0, max(1, len(x) - 1), width).astype(int); w = np.hanning(n + 1)[:-1]; out = np.zeros((height, width), np.uint8)
    hz = np.geomspace(min_hz, max_hz, height + 1) if scale == "log" else np.linspace(min_hz, max_hz, height + 1); b = hz * n / SR; lo, hi = -100.0, 0.0
    for k in range(0, width, 128):
        fr = np.stack([y[i:i + n] for i in c[k:k + 128]]) * w; m = 20 * np.log10(np.abs(np.fft.rfft(fr, axis=1)) * 4 / n + 1e-9)
        for r in range(height):
            i0, i1 = b[r], b[r + 1]
            if i1 - i0 < 1: q = (i0 + i1) / 2; j = min(int(q), m.shape[1] - 2); v = m[:, j] + (m[:, j + 1] - m[:, j]) * (q - j)
            else: v = m[:, int(i0):max(int(i0) + 1, int(np.ceil(i1)))].max(1)
            out[height - 1 - r, k:k + 128] = np.clip((v - lo) / (hi - lo) * 255, 0, 255)
    return {"width": width, "height": height, "fft_size": n, "scale": scale, "min_hz": min_hz, "max_hz": max_hz, "min_db": lo, "max_db": hi, "data": base64.b64encode(out.tobytes()).decode()}


def onsets(x) -> list[float]:
    import librosa
    y = librosa.resample(mono(x), orig_sr=SR, target_sr=22050, res_type="soxr_hq")
    if np.abs(y).max(initial=0) < 1e-4: return []
    return [round(float(t), 4) for t in librosa.onset.onset_detect(y=y, sr=22050, hop_length=256, backtrack=True, units="time")]


def bpm(x) -> dict:
    import librosa
    none = {"bpm": None, "confidence": 0.0}
    if len(x) < SR * 4: return {**none, "reason": "4秒以上必要です"}
    y = librosa.resample(mono(x[:SR * 120]), orig_sr=SR, target_sr=22050, res_type="soxr_hq"); env = librosa.onset.onset_strength(y=y, sr=22050, hop_length=256)
    if env.max(initial=0) < 1e-3: return {**none, "reason": "無音です"}
    env = env - env.mean(); n = 2 ** int(np.ceil(np.log2(len(env) * 2))); ac = np.fft.irfft(np.abs(np.fft.rfft(env, n)) ** 2)[:len(env)]; ac /= ac[0]
    fr = 22050 / 256; lag = np.arange(1, len(ac)); b = 60 * fr / lag; ok = (b >= 60) & (b <= 220)
    # 2倍・4倍の周期も揃うテンポを優先し、150BPM付近を弱く優遇(作風に合わせた事前分布)
    score = np.array([sum(ac[min(len(ac) - 1, l * k)] for k in (1, 2, 4)) / 3 for l in lag[ok]]) * np.exp(-0.5 * (np.log2(b[ok] / 140) / 0.9) ** 2)
    if not len(score): return none
    i = lag[ok][score.argmax()]; conf = float(np.mean([ac[min(len(ac) - 1, i * k)] for k in (1, 2, 4)]))
    if conf < 0.12: return {"bpm": None, "confidence": round(max(0, conf), 3), "reason": "周期性が不明瞭です"}
    # 長い周期で測り直して精度を上げる
    k = max(1, min(16, int((len(ac) - 4) // i) // 2)); c = i * k; r = max(2, int(k * 0.6)); j = max(1, c - r) + int(ac[max(1, c - r):c + r + 1].argmax()); u, v, z = ac[j - 1], ac[j], ac[min(j + 1, len(ac) - 1)]; q = u - 2 * v + z
    return {"bpm": round(float(60 * fr * k / (j + (0.5 * (u - z) / q if q else 0))), 2), "confidence": round(min(1, conf), 3)}


def silences(x, threshold_db=-60.0, min_sec=0.1) -> dict:
    s = np.concatenate([[0], frames_rms(x) < 10 ** (threshold_db / 20), [0]]).astype(int); d = np.flatnonzero(np.diff(s)); seg = [(a * .02, b * .02) for a, b in zip(d[::2], d[1::2]) if (b - a) * .02 >= min_sec]
    return {"threshold_db": threshold_db, "silences": [{"start_sec": round(a, 3), "end_sec": round(b, 3)} for a, b in seg], "total_sec": round(sum(b - a for a, b in seg), 3)}


def plain(v):
    """numpyのスカラーをPythonの数値にする(JSON化できるように)。"""
    if isinstance(v, dict): return {k: plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)): return [plain(x) for x in v]
    return v.item() if isinstance(v, np.generic) else v


def metrics(x, detail=True) -> dict:
    a = np.abs(x); pk = float(a.max(initial=0)); rms = float(np.sqrt((x ** 2).mean())) if len(x) else 0; clip = 0
    for c in range(x.shape[1]):
        h = np.concatenate([[0], (a[:, c] >= 0.999).astype(int), [0]]); d = np.flatnonzero(np.diff(h)); clip += int(np.sum(d[1::2] - d[::2] >= 3))
    corr = None
    if x.shape[1] == 2 and x[:, 0].std() > 1e-6 and x[:, 1].std() > 1e-6: corr = round(float(np.corrcoef(x[:, 0], x[:, 1])[0, 1]), 3)
    out = {"duration_sec": round(len(x) / SR, 4), "peak_dbfs": db(pk), "rms_dbfs": db(rms), **measure(x), "clipping_count": clip, "crest_factor_db": round(20 * np.log10(pk / rms), 2) if rms > 1e-9 else None, "stereo_correlation": corr, "silence_sec": round(float((frames_rms(x) < 1e-3).sum() * .02), 3)}
    if detail:
        n = 8192; w = np.hanning(n); st = np.linspace(0, max(0, len(x) - n), min(200, max(1, len(x) // n))).astype(int); p = np.zeros(n // 2 + 1); f = np.arange(n // 2 + 1) * SR / n
        for s in st: b = x[s:s + n]; b = np.pad(b, ((0, n - len(b)), (0, 0))); p += (np.abs(np.fft.rfft(b * w[:, None], axis=0)) ** 2).mean(1)
        p = p * 2 / len(st) / (w ** 2).sum() / n; e = {k: float(p[(f >= lo) & (f < hi)].sum()) for k, (lo, hi) in BANDS.items()}
        out["band_energy_db"] = {k: round(10 * np.log10(v), 2) if v > 1e-12 else None for k, v in e.items()}
        pt = analyze(x[:SR * 20], algorithm="yin"); out["estimated_pitch"] = {k: pt[k] for k in ("frequency_hz", "note", "cents", "voiced_probability")} if pt["status"] == "ok" and not pt["polyphonic_suspected"] else None; out["estimated_bpm"] = bpm(x)["bpm"]
    return plain(out)
