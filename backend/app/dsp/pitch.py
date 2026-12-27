"""単音の音程検出。判定できないときは無理に音名を返さず status="undetermined" にする。"""
import numpy as np

SR = 48000
NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
ASR = 24000  # 解析用レート(検出上限2kHz強に対して十分)
FMIN, FMAX = 50.0, 2200.0


def note_name(m: int) -> str:
    return f"{NAMES[m % 12]}{m // 12 - 1}"


def describe(f: float, ref=440.0) -> dict:
    midi = 69 + 12 * np.log2(f / ref); n = round(midi)
    return {"frequency_hz": round(float(f), 3), "note": note_name(n), "octave": n // 12 - 1, "midi_note": int(n), "cents": round(float(100 * (midi - n)), 2)}


def mono(x: np.ndarray) -> np.ndarray:
    """逆相成分で消えないよう、和の音量が大きく落ちるときは大きい方のchを使う。"""
    if x.ndim == 1: return x
    if x.shape[1] == 1: return x[:, 0]
    m = x.mean(1); e = (x ** 2).mean(0)
    return x[:, int(e.argmax())] if (m ** 2).mean() < 0.25 * e.max() else m


def yin_frames(y: np.ndarray, sr: int, hop: int, fmin=FMIN, fmax=FMAX, thr=0.15):
    """FFTによるYIN。(f0, 1-最小CMND) をフレームごとに返す。"""
    tmax = int(sr / fmin) + 2; W = tmax; N = W + tmax
    y = np.pad(y, (N // 2, N)); fr = np.lib.stride_tricks.sliding_window_view(y, N)[::hop].astype(np.float64)
    n = 2 ** int(np.ceil(np.log2(N + W)))
    out_f, out_c = [], []
    for k in range(0, len(fr), 512):
        b = fr[k:k + 512]; B = np.fft.rfft(b, n); A = np.fft.rfft(b[:, :W], n)
        ac = np.fft.irfft(B * np.conj(A), n)[:, :tmax]
        cs = np.concatenate([np.zeros((len(b), 1)), np.cumsum(b ** 2, 1)], 1)
        d = np.maximum(cs[:, W:W + 1] + (cs[:, W:W + tmax] - cs[:, :tmax]) - 2 * ac, 0); d[:, 0] = 0
        c = np.ones_like(d); t = np.arange(1, tmax); c[:, 1:] = d[:, 1:] * t / np.maximum(np.cumsum(d[:, 1:], 1), 1e-12)
        lo = max(2, int(sr / fmax))
        for r in c:
            below = np.flatnonzero(r[lo:-1] < thr)
            i = lo + (below[0] if len(below) else int(r[lo:-1].argmin()))
            while i + 1 < tmax - 1 and r[i + 1] < r[i]: i += 1
            a, m, z = r[i - 1], r[i], r[i + 1]; den = a - 2 * m + z
            out_f.append(sr / (i + (0.5 * (a - z) / den if den > 1e-12 else 0))); out_c.append(1 - m)
    return np.array(out_f), np.array(out_c)


def _polyphonic(y, sr, f0) -> bool:
    """倍音列に乗らない強いピークが複数あれば、和音の疑いとする。"""
    n = 16384; seg = y[max(0, len(y) // 2 - n // 2):][:n]
    s = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), n)); f = np.arange(len(s)) * sr / n
    p = np.flatnonzero((s[1:-1] > s[:-2]) & (s[1:-1] >= s[2:]) & (s[1:-1] > s.max() * 0.2)) + 1
    if len(p) >= 3 and f[p].min() > 2.6 * f0: return True  # 基音も2倍音も無い: 和音の共通低音を拾っている疑い
    r = f[p] / f0; off = np.abs(r - np.round(r)) * f0
    return int(np.sum((off > np.maximum(12, 0.04 * f0)) & (f[p] > 60))) >= 1


def analyze(x: np.ndarray, reference=440.0, algorithm="pyin", include_curve=False, sr=SR) -> dict:
    import librosa
    res = {"status": "undetermined", "reason": None, "frequency_hz": None, "note": None, "octave": None, "midi_note": None, "cents": None, "voiced_probability": 0.0, "voiced_ratio": 0.0,
           "reference_frequency": reference, "algorithm": algorithm, "polyphonic_suspected": False, "warnings": [], "stable_segments": [], "curve": [] if include_curve else None}
    y = mono(np.asarray(x, dtype=np.float32)); dur = len(y) / sr
    if len(y) < sr * 0.03: return {**res, "reason": "too_short"}
    if np.sqrt((y ** 2).mean()) < 10 ** (-70 / 20) and np.abs(y).max() < 10 ** (-54 / 20): return {**res, "reason": "silence"}
    y = librosa.resample(y - y.mean(), orig_sr=sr, target_sr=ASR, res_type="soxr_hq")
    slow = algorithm == "pyin" and dur <= 30
    hop = max(120, int(np.ceil(len(y) / (1500 if slow else 12000))))  # pYINは1フレーム約5msかかるため、長い範囲では刻みを粗くする
    frame = 2048 if len(y) >= 4096 else 1024
    fmin = FMIN if frame == 2048 else 65.0
    f, clar = yin_frames(y, ASR, hop, fmin); n = len(y) // hop + 1; f, clar = f[:n], clar[:n]
    if algorithm == "pyin":
        # pYIN(HMM)で有声区間とオクターブを決め、値はYINの補間で細かくする
        if not slow: res["warnings"].append("30秒を超えるためYINで解析しました"); prob = np.clip((clar - 0.6) / 0.35, 0, 1); voiced = clar > 0.85
        else:
            pf, vf, vp = librosa.pyin(y, fmin=fmin, fmax=FMAX, sr=ASR, frame_length=frame, hop_length=hop, fill_na=np.nan); m = min(len(pf), n)
            f, clar, pf, vf, vp = f[:m], clar[:m], pf[:m], vf[:m], vp[:m]
            near = np.abs(1200 * np.log2(np.maximum(f, 1) / np.where(np.isnan(pf), 1, pf))) < 80
            f = np.where(near | np.isnan(pf), f, pf); prob = np.where(vf, np.maximum(vp, np.where(near, np.clip((clar - 0.6) / 0.38, 0, 1), 0)), np.minimum(vp, 0.4)); voiced = vf & (clar > 0.7)
    else: prob = np.clip((clar - 0.6) / 0.38, 0, 1); voiced = clar > 0.85
    rms = np.sqrt(np.convolve(np.pad(y ** 2, 512), np.ones(1024) / 1024, "same")[512:-512][::hop]); rms = np.pad(rms, (0, max(0, len(f) - len(rms))))[:len(f)]
    loud = rms > max(rms.max() * 10 ** (-40 / 20), 10 ** (-65 / 20)); voiced = voiced & loud
    midi = 69 + 12 * np.log2(np.maximum(f, 1e-3) / reference); t = np.arange(len(f)) * hop / ASR
    if include_curve:
        k = max(1, len(f) // 4000)
        res["curve"] = [{"t": round(float(a), 4), "f": round(float(b), 2) if v else None, "m": round(float(c), 3) if v else None, "p": round(float(p), 3), "v": bool(v)} for a, b, c, p, v in zip(t[::k], f[::k], midi[::k], prob[::k], voiced[::k])]
    ratio = float(voiced.sum() / max(1, loud.sum())); res["voiced_ratio"] = round(ratio, 3)
    # 安定区間: 60ms以上、±40セント以内
    i = 0
    while i < len(f):
        if not voiced[i]: i += 1; continue
        j = i; ref = midi[i]
        while j + 1 < len(f) and voiced[j + 1] and abs(midi[j + 1] - ref) < 0.4: j += 1; ref += (midi[j] - ref) / min(20, j - i + 1)
        if t[j] - t[i] >= 0.06: res["stable_segments"].append({"start_sec": round(float(t[i]), 4), "end_sec": round(float(t[j]), 4), **describe(float(np.median(f[i:j + 1])), reference)})
        i = j + 1
    good = voiced & (prob >= max(0.5, float(np.quantile(prob[voiced], 0.4)) if voiced.any() else 1))
    if good.sum() * hop / ASR < min(0.03, dur * 0.4) or ratio < 0.2: return {**res, "reason": "no_stable_pitch", "voiced_probability": round(float(prob[loud].mean()) if loud.any() else 0, 3)}
    w = prob[good] * np.sqrt(rms[good]); m = midi[good]
    # 最も長く留まった音の周辺だけで重み付き中央値を取る(外れ値と経過音に強い)
    h, e = np.histogram(m, bins=np.arange(np.floor(m.min()) - 0.5, m.max() + 1.5, 0.25), weights=w); c = e[:-1] + 0.125; sm = np.convolve(h, [1, 1, 1, 1, 1], "same"); center = c[sm.argmax()]
    sel = np.abs(m - center) < 0.8; share = float(w[sel].sum() / w.sum())
    o = np.argsort(m[sel]); cw = np.cumsum(w[sel][o]); med = float(m[sel][o][np.searchsorted(cw, cw[-1] / 2)])
    conf = float(np.average(prob[good][sel], weights=w[sel]))
    if share < 0.35 or conf < 0.5: return {**res, "reason": "unstable_pitch", "voiced_probability": round(conf * share, 3)}
    if share < 0.7: res["warnings"].append("範囲内で音程が変化しています。最も長い音を代表値にしました")
    f0 = reference * 2 ** ((med - 69) / 12)
    # 音程が変わる境目をまたぐと別々の音が和音に見えるため、代表音の最も長い安定区間だけで調べる
    same = [g for g in res["stable_segments"] if abs(69 + 12 * np.log2(g["frequency_hz"] / reference) - med) < 0.8]
    g = max(same, key=lambda g: g["end_sec"] - g["start_sec"], default=None)
    if _polyphonic(y[int(g["start_sec"] * ASR):int(g["end_sec"] * ASR)] if g else y, ASR, f0): res["polyphonic_suspected"] = True; res["warnings"].append("複数の音が重なっている可能性があり、結果が不正確かもしれません")
    return {**res, "status": "ok", **describe(f0, reference), "voiced_probability": round(conf, 3)}
