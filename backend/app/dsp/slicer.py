"""自動スライスの検出アルゴリズム(純粋関数)。

位置はすべてサンプルフレーム、区間は[start, end)。xは [frames, channels] で、memmapでも動くよう必要な範囲だけ読む。
チャンネルは混ぜずに扱う(逆相成分の打ち消しを避けるため)。"""
from dataclasses import dataclass

import numpy as np
import scipy.ndimage as nd
import scipy.signal as ss

FLOOR_DB = -120.0


@dataclass
class Envelope:
    db: np.ndarray  # フレームiの中心は i*hop
    hop: int
    win: int


def db(v):
    return 20 * np.log10(np.maximum(v, 10 ** (FLOOR_DB / 20)))


def envelope(x: np.ndarray, sr=48000, win_ms=20.0, hop_ms=5.0) -> Envelope:
    """短時間RMS(中心揃え)。チャンネルごとに計算して大きい方を採る。"""
    n, hop, win = len(x), max(1, round(sr * hop_ms / 1000)), max(2, round(sr * win_ms / 1000))
    half, m, step = win // 2, -(-n // hop) if n else 0, max(1, 4_000_000 // hop)
    out = np.empty(m, np.float32)
    for i in range(0, m, step):
        c = np.arange(i, min(m, i + step)) * hop
        a, b = max(0, c[0] - half), min(n, c[-1] + half + 1)
        cs = np.concatenate([np.zeros((1, x.shape[1])), np.cumsum(np.asarray(x[a:b], np.float64) ** 2, axis=0)])
        lo, hi = np.maximum(c - half, a) - a, np.minimum(c + half, b) - a
        out[i:i + len(c)] = db(np.sqrt(np.maximum(cs[hi] - cs[lo], 0) / np.maximum(hi - lo, 1)[:, None]).max(1))
    return Envelope(out, hop, win)


def _amp(x, a, b):
    a, b = max(0, int(a)), min(len(x), int(b))
    return np.abs(np.asarray(x[a:b])).max(1) if b > a else np.zeros(0, np.float32)


def _runs(mask) -> np.ndarray:
    d = np.diff(np.concatenate([[0], mask.astype(np.int8), [0]]))
    return np.stack([np.flatnonzero(d == 1), np.flatnonzero(d == -1)], 1)


# ---- 各方式。core区間(ロールを付ける前の区間)または境界を返す ----
def silence_regions(x, env: Envelope, threshold, release, min_silence, a, b) -> list[tuple[int, int]]:
    """releaseを下回る状態がmin_silence以上続いた所だけを無音とし、その間でthresholdを超えた区間を返す。"""
    i0, i1 = a // env.hop, -(-b // env.hop)
    e = env.db[i0:i1]
    quiet = [r for r in _runs(e < release) if (r[1] - r[0]) * env.hop >= min_silence]
    cuts, pos = [], 0
    for q in quiet:
        cuts.append((pos, q[0])); pos = q[1]
    cuts.append((pos, len(e)))
    out, half, ta, ra = [], env.win // 2, 10 ** (threshold / 20), 10 ** (release / 20)
    for s, t in cuts:
        loud = np.flatnonzero(e[s:t] >= threshold)
        if not len(loud):
            continue
        # エンベロープは窓幅ぶん滲むので、窓の中を実サンプルで探して正確な始端・終端を得る
        c = (i0 + s + loud[0]) * env.hop; w0 = max(a, c - half)
        h = np.flatnonzero(_amp(x, w0, min(b, c + half + 1)) >= ta)
        start = w0 + h[0] if len(h) else w0
        c = (i0 + s + np.flatnonzero(e[s:t] >= release)[-1]) * env.hop; w0 = max(a, c - half); w1 = min(b, c + half + env.hop)
        h = np.flatnonzero(_amp(x, w0, w1) >= ra)
        end = w0 + h[-1] + 1 if len(h) else w1
        if end > start:
            out.append((int(start), int(end)))
    return out


ONSET_HOP, ONSET_FFT = 240, 1024


def onset_strength(x: np.ndarray, sr=48000) -> np.ndarray:
    """Spectral Flux(メル帯域の対数パワーの増加量)。chごとに求め大きい方を採る。フレームiの中心は i*ONSET_HOP。"""
    import librosa
    n, m = len(x), len(x) // ONSET_HOP + 1
    fb = librosa.filters.mel(sr=sr, n_fft=ONSET_FFT, n_mels=48, fmax=16000)
    w = np.hanning(ONSET_FFT).astype(np.float32); scale = (2 / w.sum()) ** 2
    out, step = np.zeros(m, np.float32), 4000
    for i in range(0, m, step):
        k = np.arange(i - 1, min(m, i + step))  # 1つ前のフレームも計算して差分をつなぐ
        a = k[0] * ONSET_HOP - ONSET_FFT // 2; b = k[-1] * ONSET_HOP + ONSET_FFT // 2
        seg = np.asarray(x[max(0, a):min(n, b)], np.float32); seg = np.pad(seg, ((max(0, -a), max(0, b - n)), (0, 0)))
        best = np.zeros(len(k) - 1, np.float32)
        for c in range(x.shape[1]):
            fr = np.lib.stride_tricks.sliding_window_view(seg[:, c], ONSET_FFT)[::ONSET_HOP][:len(k)]
            S = np.abs(np.fft.rfft(fr * w, axis=1)) ** 2 * scale
            L = 10 * np.log10(S.astype(np.float32) @ fb.T * 100 + 1e-5)  # 小さな雑音の揺れには反応しない
            best = np.maximum(best, np.maximum(np.diff(L, axis=0), 0).mean(1))
        out[i:i + len(best)] = best
    return out


def onsets(x, strength: np.ndarray, sensitivity, min_interval, a, b, backtrack=True, sr=48000) -> list[int]:
    """発音位置。backtrack時はアタックの直前まで遡り、サンプル単位で合わせる。"""
    i0, i1 = a // ONSET_HOP, min(len(strength), b // ONSET_HOP + 1)
    o = strength[i0:i1]
    if len(o) < 2:
        return []
    o = o / max(float(np.percentile(o, 99.5)), float(o.max()) * 0.3, 1.0)
    wait = max(1, min_interval // ONSET_HOP)
    # librosa.util.peak_pickと同じ判定(局所最大かつ局所平均+delta以上、間隔wait)。初回JITの待ちを避けるためscipyで書く
    big = (o == nd.maximum_filter1d(o, 13, mode="constant")) & (o >= nd.uniform_filter1d(o, 41, mode="constant") + 0.03 + 0.45 * (1 - sensitivity) ** 2)
    pk, prev = [], -wait
    for q in np.flatnonzero(big):
        if q - prev >= wait:
            pk.append(q); prev = q
    out: list[int] = []
    for p in pk:
        pos = (i0 + int(p)) * ONSET_HOP
        if backtrack:
            q = int(p)
            while q > 0 and p - q < 12 and o[q - 1] < o[q]:
                q -= 1
            lo = max(a, (i0 + q) * ONSET_HOP - ONSET_FFT // 4); hi = min(b, pos + ONSET_FFT // 2 + ONSET_HOP)
            v = _amp(x, lo, hi); k = 48
            if len(v) >= 2 * k:
                g = v[:len(v) // k * k].reshape(-1, k).max(1); base = float(np.median(g[:max(1, len(g) // 5)])); top = float(g.max())
                h = np.flatnonzero(g >= base + 0.12 * (top - base))
                pos = lo + max(0, (int(h[0]) - 1) * k) if len(h) and top > base * 1.05 else (i0 + q) * ONSET_HOP
        pos = min(max(a, pos), b - 1)
        if not out or pos - out[-1] >= min_interval:
            out.append(int(pos))
    return out


def peak_boundaries(env: Envelope, threshold, valley_db, min_interval, a, b) -> list[int]:
    """音量の山を探し、隣り合う山の間で最も静かな所を境界にする。"""
    i0 = a // env.hop; e = np.maximum(env.db[i0:-(-b // env.hop)], -100)
    if len(e) < 3:
        return []
    p, _ = ss.find_peaks(np.pad(e, 1, constant_values=-100), height=threshold, prominence=valley_db, distance=max(1, min_interval // env.hop))
    p = p - 1
    return [int((i0 + s + np.argmin(e[s:t])) * env.hop) for s, t in zip(p, p[1:])]


PITCH_HOP_SEC, PITCH_SR = 0.01, 24000


def pitch_track(x: np.ndarray, sr=48000, fmin=60.0, fmax=2000.0) -> tuple[np.ndarray, np.ndarray]:
    """YINによる音程トラック。(MIDIノート番号(判定不能はnan), 信頼度)。フレームiの中心は i*10ms。"""
    x = np.asarray(x, np.float32); y = x[:, int(np.argmax((x ** 2).sum(0)))]
    y = ss.decimate(np.pad(y, (0, 64)), sr // PITCH_SR, ftype="fir")[:-(-len(x) * PITCH_SR // sr)].astype(np.float64)
    hop, T, W, N = int(PITCH_SR * PITCH_HOP_SEC), int(PITCH_SR / fmin) + 2, 600, 2048
    m = len(y) // hop + 1; y = np.pad(y, ((W + T) // 2, W + T + hop))
    midi, conf = np.full(m, np.nan), np.zeros(m); lo = int(PITCH_SR / fmax)
    fr = np.lib.stride_tricks.sliding_window_view(y, W + T)[::hop][:m]
    for i in range(0, m, 1024):
        f = fr[i:i + 1024]; k = len(f)
        A = np.fft.rfft(f, N); B = np.fft.rfft(f[:, :W], N)
        r = np.fft.irfft(A * np.conj(B), N)[:, :T]
        c = np.concatenate([np.zeros((k, 1)), np.cumsum(f ** 2, 1)], 1)
        e = c[:, W:W + T] - c[:, :T]
        d = np.maximum(e[:, :1] + e - 2 * r, 0); cum = np.cumsum(d[:, 1:], 1)
        cm = np.ones((k, T)); cm[:, 1:] = d[:, 1:] * np.arange(1, T) / np.maximum(cum, 1e-12)
        z = cm[:, lo:T - 1]; dip = (z < 0.15) & (z <= cm[:, lo + 1:T]); has = dip.any(1)
        t = np.where(has, dip.argmax(1), z.argmin(1)) + lo; j = np.arange(k)
        p, q, s = cm[j, t - 1], cm[j, t], cm[j, np.minimum(t + 1, T - 1)]; den = p - 2 * q + s
        tau = t + np.where(den > 1e-12, np.clip((p - s) / (2 * np.maximum(den, 1e-12)), -1, 1), 0)
        ok = (e[:, 0] / W > 1e-7) & (q < 0.2)
        conf[i:i + k] = np.where(e[:, 0] / W > 1e-7, np.clip(1 - q, 0, 1), 0)
        midi[i:i + k] = np.where(ok, 69 + 12 * np.log2(PITCH_SR / tau / 440), np.nan)
    return midi, conf


def pitch_boundaries(midi: np.ndarray, cents, hold_ms, a, b, sr=48000) -> list[int]:
    """200msメディアンで均した音程が、基準からcents以上離れた状態がhold_ms以上続いたら境界とする。"""
    hop = int(sr * PITCH_HOP_SEC); i0 = a // hop; m = midi[i0:b // hop + 1]
    v = np.flatnonzero(~np.isnan(m))
    if len(v) < 5:
        return []
    f = m[v]; k = 10
    s = np.array([np.median(f[max(0, i - k):i + k + 1]) for i in range(len(f))])
    hold, out, seg, i = max(1, round(hold_ms / 1000 / PITCH_HOP_SEC)), [], 0, 1
    while i < len(s):
        ref = np.median(s[max(seg, i - 50):i])
        if abs(s[i] - ref) * 100 > cents:
            j = i
            while j < len(s) and abs(s[j] - ref) * 100 > cents and j - i < hold:
                j += 1
            if j - i >= hold:
                out.append(int((i0 + v[i]) * hop)); seg = i; i = j; continue
        i += 1
    return [p for p in out if a < p < b]


VOICE_HOP, VOICE_FFT, VIB = 240, 1024, 2.0
VOICE_BANDS = ((250, 900), (900, 2000), (2000, 4200), (4200, 14000))


def voice_bands(x: np.ndarray, sr=48000) -> np.ndarray:
    """声の4帯域の音量(dB)。[フレーム, 帯域]。フレームiの中心は i*VOICE_HOP。chごとに計算して大きい方を採る。"""
    n, m, fr = len(x), len(x) // VOICE_HOP + 1, np.fft.rfftfreq(VOICE_FFT, 1 / sr)
    w = np.hanning(VOICE_FFT).astype(np.float32); scale = 2 / (w ** 2).sum() / VOICE_FFT
    pick = np.stack([(fr >= a) & (fr < b) for a, b in VOICE_BANDS], 1).astype(np.float32); out, step = np.empty((m, len(VOICE_BANDS)), np.float32), 4000
    for i in range(0, m, step):
        j = min(m, i + step); a = i * VOICE_HOP - VOICE_FFT // 2; b = (j - 1) * VOICE_HOP + VOICE_FFT // 2
        seg = np.pad(np.asarray(x[max(0, a):min(n, b)], np.float32), ((max(0, -a), max(0, b - n)), (0, 0)))
        out[i:j] = np.max([10 * np.log10((np.abs(np.fft.rfft(np.lib.stride_tricks.sliding_window_view(seg[:, c], VOICE_FFT)[::VOICE_HOP] * w, axis=1)) ** 2 * scale) @ pick + 1e-12) for c in range(x.shape[1])], axis=0)
    return out


def phrase_regions(env: Envelope, midi: np.ndarray, threshold, release, min_gap, a, b, sr=48000) -> list[tuple[int, int]]:
    """歌っている所(音程がある、または子音として十分に大きい)が、min_gap以上途切れた所で区切る。息の音は歌に数えない。"""
    i0, i1 = a // env.hop, -(-b // env.hop); e = env.db[i0:i1]
    if not len(e) or e.max() < threshold:
        return []
    k = np.minimum(np.round((i0 + np.arange(len(e))) * env.hop / (sr * PITCH_HOP_SEC)).astype(int), len(midi) - 1)
    # 1枠だけの音程は息の雑音でも出るので、50ms以上続いたものだけを声とする
    voiced = nd.binary_opening(~np.isnan(midi[k]) & (e >= release), np.ones(max(3, round(sr * .05 / env.hop)) | 1))
    ref = float(np.percentile(e[voiced], 75)) if voiced.any() else float(e.max())
    sung = voiced | (e >= max(threshold, ref - 14))
    for s, t in _runs(~sung):
        if s and t < len(e) and (t - s) * env.hop < min_gap: sung[s:t] = True
    out = []
    for s, t in _runs(sung):
        if e[s:t].max() < threshold:
            continue
        # 弱い子音まで広げる。息を巻き込まないよう、100msまで・音量が底になる所まで
        lim = round(sr * .1 / env.hop); lo, hi = max(0, s - lim), min(len(e), t + lim)
        while s > lo and e[s - 1] >= release and e[s - 1] <= e[s] + 1: s -= 1
        while t < hi and e[t] >= release and e[t] <= e[t - 1] + 1: t += 1
        out.append((max(a, int((i0 + s) * env.hop)), min(b, int((i0 + t) * env.hop))))
    return out


def vibrato_mask(midi: np.ndarray) -> np.ndarray:
    """ビブラートのかかった枠(10msごと)。音程が0.6秒の中で、±20セント以上の揺れを4回以上くり返す所。"""
    ok = ~np.isnan(midi); w = np.ones(18)
    if ok.sum() < 20:
        return np.zeros(len(midi), bool)
    m = np.interp(np.arange(len(midi)), np.flatnonzero(ok), midi[ok]); d = m - np.convolve(np.pad(m, 9, mode="edge"), w / 18, "same")[9:-9]
    d[~ok] = 0; out = np.zeros(len(d), bool); turn, last = [], 0
    for i, v in enumerate(d):
        k = 1 if v > .2 and v < 1.5 else -1 if v < -.2 and v > -1.5 else 0
        if k and k != last: turn.append(i); last = k
    for i, j in zip(turn, turn[3:]):
        if j - i <= 60: out[i:j + 10] = True
    return out


def syllable_boundaries(bands: np.ndarray, midi, sensitivity, min_interval, a, b, sr=48000) -> list[int]:
    """母音の山を探し、隣の山との間にある子音の始まりを境界にする(子音は次の音に付く)。"""
    i0 = a // VOICE_HOP; z = bands[i0:b // VOICE_HOP + 1]
    if len(z) < 8:
        return []
    top = np.percentile(z, 95, axis=0); z = nd.gaussian_filter1d(np.maximum(z, top - 40), 2, axis=0)
    # 鼻音や流音(m n r l y w)は音量があまり下がらないが、上の帯域が弱くなる。3帯域のdBの平均なら、どちらも谷になる
    v = z[:, :3].mean(1); need = 2 + 8 * (1 - sensitivity) ** 1.5
    pk, _ = ss.find_peaks(np.pad(v, 1, constant_values=v.min() - 40), prominence=need, distance=max(1, min_interval // VOICE_HOP)); pk = pk - 1
    # ビブラートでは倍音が帯域をまたいで揺れ、母音の途中にも浅い谷ができる。揺れている間は、深い谷だけを子音とみなす
    vib = vibrato_mask(midi)[np.minimum((i0 + np.arange(len(v))) * VOICE_HOP * 100 // sr, len(midi) - 1)]; keep = list(pk[:1])
    for t in pk[1:]:
        q = keep[-1] + int(np.argmin(v[keep[-1]:t + 1]))
        if vib[q] and min(v[keep[-1]], v[t]) - v[q] < need + VIB:
            if v[t] > v[keep[-1]]: keep[-1] = t
        else: keep.append(t)
    pk = keep; loud = z.max(1); out = []
    for s, t in zip(pk, pk[1:]):
        q = s + int(np.argmin(v[s:t + 1])); lo = v[q]
        # 前の母音が終わる所(谷まで下がりきる手前)
        c = s + int(np.flatnonzero(v[s:q + 1] <= lo + .3 * (v[s] - lo))[0])
        # 無音に近い閉じ(t k p の前など)があれば、その後の音の始まりまで進める
        w = loud[c:t + 1]; still = np.flatnonzero(w <= min(loud[s], loud[t]) - 25)
        if len(still): c += int(still[-1])
        out.append(int((i0 + c) * VOICE_HOP))
    return [q for q in out if a < q < b]


def grid_boundaries(bpm, beats_per_bar, grid, offset, a, b, sr=48000) -> list[int]:
    beats = beats_per_bar if grid == "bar" else 4 / int(grid.split("/")[1])
    step = 60 / bpm * beats * sr
    return [round(offset + i * step) for i in range(int((b - offset) / step) + 1) if a <= round(offset + i * step) < b]


# ---- 後処理 ----
def zero_cross(x, pos: int, lo: int, hi: int) -> int:
    """[lo, hi]の中でposに最も近いゼロクロス。音量の大きいchで判定し、無ければposのまま。"""
    lo, hi = max(1, int(lo)), min(len(x) - 1, int(hi))
    if hi <= lo or pos <= 0 or pos >= len(x):
        return int(pos)
    w = np.asarray(x[lo - 1:hi + 1]); w = w[:, int(np.argmax(np.abs(w).max(0)))]
    z = np.flatnonzero((w[:-1] <= 0) != (w[1:] <= 0))
    return int(lo + z[np.argmin(np.abs(lo + z - pos))]) if len(z) else int(pos)


def _limit(regions, env: Envelope, limit):
    """長すぎる区間を、上限の手前半分で最も静かな所で分ける。"""
    out = []
    for s, e in regions:
        while e - s > limit:
            i, j = (s + limit // 2) // env.hop, max((s + limit // 2) // env.hop + 1, (s + limit) // env.hop)
            w = env.db[i:j]; c = (i + int(np.argmin(w))) * env.hop if len(w) and w.max() - w.min() > 1 else s + limit
            c = min(max(c, s + limit // 2), s + limit); out.append((s, int(c))); s = int(c)
        out.append((s, e))
    return out


def _short(regions, limit, policy):
    if policy == "remove":
        return [r for r in regions if r[1] - r[0] >= limit]
    r = [list(x) for x in regions]; i = 0
    while i < len(r):
        if r[i][1] - r[i][0] >= limit or len(r) == 1:
            i += 1; continue
        gp = r[i][0] - r[i - 1][1] if i else np.inf; gn = r[i + 1][0] - r[i][1] if i + 1 < len(r) else np.inf
        if gp <= gn: r[i - 1][1] = r[i][1]; r.pop(i); i = max(0, i - 1)
        else: r[i + 1][0] = r[i][0]; r.pop(i)
    return [tuple(x) for x in r if x[1] - x[0] >= limit]


def _cut(regions, bounds, gap):
    """区間を境界で分ける。区間の端やすでに置いた境界にgapより近いものは使わない。"""
    out = []
    for s, e in regions:
        cur = s
        for p in sorted(bounds):
            if p - cur >= gap and e - p >= gap:
                out.append((cur, int(p))); cur = int(p)
        out.append((cur, e))
    return out


def detect(x: np.ndarray, p: dict, env: Envelope, strength=None, midi=None, start=0, end=None, sr=48000, bands=None) -> list[tuple[int, int]]:
    """pはspec.slicerのパラメータ。strength/midi/bandsは必要な方式のときだけ、関数または配列で渡す。"""
    n = len(x); a, b = max(0, int(start)), min(n, int(end or n))
    if b - a < 16:
        return []
    get = lambda v: v() if callable(v) else v
    ms = lambda v: int(round(p[v] * sr / 1000))
    mode, thr, rel, mind = p["mode"], p["threshold_db"], p["release_threshold_db"], max(16, ms("min_duration_ms"))
    level = lambda s, e: float(env.db[s // env.hop:max(s // env.hop + 1, -(-e // env.hop))].max(initial=FLOOR_DB))
    if mode == "manual":
        return [(a, b)]
    if mode == "grid":
        g = grid_boundaries(p["bpm"], p["beats_per_bar"], p["grid"], a + ms("grid_offset_ms"), a, b, sr)
        if p["zero_crossing"]:
            g = [q if q == a else zero_cross(x, q, q - sr * 2 // 1000, q + sr * 2 // 1000) for q in g]
        r = [(s, e) for s, e in zip(g, [*g[1:], b]) if e - s >= 16]
        return [q for q in r if not p["remove_silence"] or level(*q) >= thr]  # 拍を保つため、長さは切り詰めない
    gap = ms("min_onset_interval_ms")
    if mode == "phrase":
        core = phrase_regions(env, get(midi), thr, rel, ms("min_silence_ms"), a, b, sr)
    elif mode == "syllable":
        core = silence_regions(x, env, thr, rel, ms("min_silence_ms"), a, b)
        cuts = syllable_boundaries(get(bands) if bands is not None else voice_bands(x, sr), get(midi), p["sensitivity"], gap, a, b, sr)
        core = _cut(core, cuts, max(gap, mind))
    elif mode in ("silence", "hybrid"):
        core = silence_regions(x, env, thr, rel, ms("min_silence_ms"), a, b)
        if mode == "hybrid":
            cuts = onsets(x, get(strength), p["sensitivity"], gap, a, b, p["backtrack"], sr)
            if p["hybrid_pitch"]:
                cuts += pitch_boundaries(get(midi), p["pitch_change_cents"], p["pitch_hold_ms"], a, b, sr)
            core = _cut(core, cuts, max(gap, mind))
    else:
        if mode == "transient":
            cuts = onsets(x, get(strength), p["sensitivity"], gap, a, b, p["backtrack"], sr)
        elif mode == "peak":
            cuts = peak_boundaries(env, thr, p["peak_valley_db"], gap, a, b)
        else:
            cuts = pitch_boundaries(get(midi), p["pitch_change_cents"], p["pitch_hold_ms"], a, b, sr)
        cuts = sorted({a, *cuts})
        core = []
        for s, e in zip(cuts, [*cuts[1:], b]):
            if level(s, e) < rel:
                continue  # 鳴っていない区間
            if p["remove_silence"]:
                r = silence_regions(x, env, rel, rel, b - a + env.hop, s, e)
                if not r:
                    continue
                # 先頭はアタック位置なので、明らかに無音の前置きがあるときだけ詰める
                s, e = (r[0][0] if r[0][0] - s > ms("min_silence_ms") else s), r[-1][1]
            core.append((s, e))
    core = _limit(_short(core, mind, p["short_policy"]), env, max(ms("max_duration_ms"), mind))
    if not core:
        return []
    pre, post, out = ms("pre_roll_ms"), ms("post_roll_ms"), []
    s = [max(a, c[0] - pre) for c in core]
    if p["zero_crossing"]:
        s = [zero_cross(x, q, max(a, q - sr * 5 // 1000), q) if q > a else a for q in s]
    if not p["remove_silence"]:
        s[0] = a
    for i, c in enumerate(core):
        nxt = s[i + 1] if i + 1 < len(core) else b
        e = min(b, c[1] + post)
        if not p["remove_silence"] or e >= nxt:
            e = nxt  # 重なったら次のアタックを優先する
        elif p["zero_crossing"] and e < b:
            e = min(nxt, zero_cross(x, e, max(s[i] + 16, e - sr * 5 // 1000), e + sr * 5 // 1000))
        if e - s[i] >= 16:
            out.append((int(s[i]), int(e)))
    return out


def avoid(regions, locked, min_len):
    """ロックした区間と重なる部分を取り除く。"""
    out = []
    for r in regions:
        parts = [r]
        for a, b in locked:
            parts = [q for s, e in parts for q in ([(s, e)] if e <= a or s >= b else [(s, min(e, a)), (max(s, b), e)]) if q[1] - q[0] > 0]
        out += parts if len(parts) == 1 and parts[0] == r else [q for q in parts if q[1] - q[0] >= min_len]
    return out


def estimate_threshold(env: Envelope, start=0, end=None) -> dict:
    """RMS(dB)分布を大津の方法で「背景」と「信号」に分け、しきい値を提案する。"""
    e = np.maximum(env.db[start // env.hop:None if end is None else -(-end // env.hop)], -100)
    h, edges = np.histogram(e, bins=np.arange(-100, 2, 1.0))
    out = {"noise_floor_db": None, "signal_db": None, "snr_db": None, "threshold_db": None, "release_threshold_db": None, "reliable": False, "message": "",
           "histogram": [{"db": float(d), "count": int(c)} for d, c in zip(edges, h) if c]}
    if len(e) < 20 or e.max() < -90:
        return {**out, "message": "音声が短すぎるか無音のため、ノイズフロアを推定できません"}
    w = np.cumsum(h) / h.sum(); mu = np.cumsum(h * edges[:-1]) / h.sum()
    with np.errstate(divide="ignore", invalid="ignore"):
        sb = np.nan_to_num((mu[-1] * w - mu) ** 2 / (w * (1 - w)), posinf=0)
    k = np.flatnonzero(sb >= sb.max() - 1e-9)  # 谷が平らなら中央を採る
    cut = (edges[k[0] + 1] + edges[k[-1] + 1]) / 2
    low, high = e[e < cut], e[e >= cut]; var = e.var()
    ok = len(low) >= max(4, len(e) * 0.02) and len(high) >= 3 and var > 0
    if ok:
        noise, sig = float(np.median(low)), float(np.percentile(high, 75)); snr = sig - noise
        ok = snr >= 12 and sb.max() / var >= 0.65 and np.subtract(*np.percentile(low, [75, 25])) <= 12
    if not ok:
        t = min(-3.0, max(-90.0, float(np.percentile(e, 90)) - 24))
        return {**out, "threshold_db": round(t, 1), "release_threshold_db": round(t - 6, 1), "message": "背景と信号を区別できないため、ノイズフロアを推定できません。しきい値は目安です。手動で調整してください"}
    base = max(noise, -80.0); s = sig - base
    t = min(max(base + min(30, max(6, s * 0.35)), float(np.percentile(low, 90)) + 3), sig - 3); t = min(max(t, -90), 0)
    return {**out, "noise_floor_db": round(noise, 1), "signal_db": round(sig, 1), "snr_db": round(snr, 1), "threshold_db": round(t, 1),
            "release_threshold_db": round(max(t - min(6, max(2, s * 0.1)), base + 2 if t > base + 3 else t - 1), 1), "reliable": True, "message": "ノイズフロアを推定しました"}


# ---- サンプルごとの解析 ----
def pitch_of(midi: np.ndarray, conf: np.ndarray, level: np.ndarray, reference=440.0) -> dict:
    """音程トラックの一部から代表音程を出す。短い・不安定・無声ならnull。"""
    none = {"pitch_hz": None, "root_note": None, "cents": None, "pitch_confidence": 0.0}
    n = min(len(midi), len(level))
    if n < 3:
        return none
    midi, conf, level = midi[:n], conf[:n], level[:n]
    loud = level >= level.max() - 30; ok = loud & ~np.isnan(midi) & (conf >= 0.85)
    ratio = ok.sum() / max(1, loud.sum()); none["pitch_confidence"] = round(float(conf[loud].mean() * ratio), 3)
    if ok.sum() < 3 or ratio < 0.35:
        return none
    m, w = midi[ok], conf[ok]; o = np.argsort(m); c = np.cumsum(w[o]); med = m[o][np.searchsorted(c, c[-1] / 2)]
    near = np.abs(m - med) < 0.8
    if near.mean() < 0.55:
        return none
    v = float(np.average(m[near], weights=w[near])) + 12 * np.log2(440 / reference); r = int(round(v))
    if not 0 <= r <= 127:
        return none
    return {"pitch_hz": round(float(reference * 2 ** ((v - 69) / 12)), 3), "root_note": r, "cents": round((v - r) * 100, 2), "pitch_confidence": round(float(w[near].mean() * min(1, ratio * near.mean() + 0.1)), 3)}


def stats(x: np.ndarray, sr=48000) -> dict:
    x = np.asarray(x, np.float32); a = np.abs(x).max(1); pk = float(a.max(initial=0)); r = np.sqrt((x.astype(np.float64) ** 2).mean(0)); c = int(np.argmax(r)); y = x[:, c]
    d = lambda v: round(20 * float(np.log10(v)), 2) if v > 1e-6 else None
    out = {"peak_dbfs": d(pk), "rms_dbfs": d(float(r[c])), "spectral_centroid_hz": None, "zero_crossing_rate": round(float(np.mean((y[:-1] < 0) != (y[1:] < 0))), 5) if len(y) > 1 else None, "attack_ms": None}
    if pk <= 1e-6:
        return out
    N = 2048; z = y[:N * 200]; z = np.pad(z, (0, -len(z) % N)).reshape(-1, N) * np.hanning(N).astype(np.float32)
    S = np.abs(np.fft.rfft(z, axis=1)).sum(0)
    if S.sum() > 0:
        out["spectral_centroid_hz"] = round(float((S * np.fft.rfftfreq(N, 1 / sr)).sum() / S.sum()), 1)
    k = sr // 1000; g = a[:max(k, len(a) // k * k)]; g = np.pad(g, (0, -len(g) % k)).reshape(-1, k).max(1)
    # アタック: 最初に最大値の90%へ達するまでに、10%からかかった時間
    hi = int(np.argmax(g >= pk * 0.9)); lo = int(np.argmax(g >= pk * 0.1)); out["attack_ms"] = float(max(0, hi - lo))
    return out
