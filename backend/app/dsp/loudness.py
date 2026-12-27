"""ITU-R BS.1770-4 / EBU R128 の計測。engine/src/loudness.ts と同じ係数。"""
import numpy as np
from scipy.signal import lfilter, resample_poly

SR = 48000
PRE = ([1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585])
RLB = ([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621])


def _l(e): return -0.691 + 10 * np.log10(np.maximum(e, 1e-20))


def measure(x: np.ndarray) -> dict:
    """x: [frames, ch], 48kHz。測れない値はNone。モノラルは左右同じ信号として再生されるとみなし2chで計算する。"""
    if x.shape[1] == 1: x = np.repeat(x, 2, 1)
    y = lfilter(*RLB, lfilter(*PRE, x, axis=0), axis=0); hop = SR // 10
    n = len(y) // hop; e = (y[:n * hop] ** 2).reshape(n, hop, -1).mean(1).sum(1) if n else np.zeros(0)
    win = lambda k: np.convolve(e, np.ones(k) / k, "valid") if n >= k else np.zeros(0)
    m, s = win(4), win(30); out = {"lufs_integrated": None, "lufs_short_term_max": None, "lufs_momentary_max": None, "dynamic_range_db": None}
    r = lambda v: round(float(v), 2)
    if len(m) and _l(m.max()) > -70:
        out["lufs_momentary_max"] = r(_l(m.max())); g = m[_l(m) > -70]; g = g[_l(g) > _l(g.mean()) - 10]; out["lufs_integrated"] = r(_l(g.mean()))
    if len(s) and _l(s.max()) > -70:
        out["lufs_short_term_max"] = r(_l(s.max())); g = s[_l(s) > -70]; v = _l(g[_l(g) > _l(g.mean()) - 20])
        if len(s) >= 30: out["dynamic_range_db"] = r(np.quantile(v, .95) - np.quantile(v, .10))
    tp = 0.0
    for i in range(0, len(x), SR * 30):
        b = x[max(0, i - 64):i + SR * 30 + 64]; tp = max(tp, float(np.abs(resample_poly(b, 4, 1, axis=0)).max()))
    out["true_peak_dbtp"] = r(20 * np.log10(tp)) if tp > 0 else None
    return out
