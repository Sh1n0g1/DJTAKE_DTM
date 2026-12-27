/** 小さなDSP部品。全て割り当てなしでサンプル単位に動く。 */
export class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  private z1 = [0, 0]; private z2 = [0, 0];
  private key = '';
  set(type: 'lp' | 'hp' | 'bp' | 'peak' | 'ls' | 'hs' | 'ap', freq: number, q: number, gainDb: number, sr: number) {
    const f = Math.min(Math.max(freq, 5), sr * 0.49);
    const key = type + f + '|' + q + '|' + gainDb;
    if (key === this.key) return;
    this.key = key;
    const w = 2 * Math.PI * f / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'hp') { b1 = -(1 + c); b0 = b2 = -b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'ap') { b0 = 1 - al; b1 = -2 * c; b2 = 1 + al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
    else {
      const s = 2 * Math.sqrt(A) * al, k = type === 'ls' ? 1 : -1;
      b0 = A * (A + 1 - k * (A - 1) * c + s); b1 = 2 * k * A * (A - 1 - k * (A + 1) * c); b2 = A * (A + 1 - k * (A - 1) * c - s);
      a0 = A + 1 + k * (A - 1) * c + s; a1 = -2 * k * (A - 1 + k * (A + 1) * c); a2 = A + 1 + k * (A - 1) * c - s;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  run(x: number, ch: number) {
    const y = this.b0 * x + this.z1[ch];
    this.z1[ch] = this.b1 * x - this.a1 * y + this.z2[ch] + 1e-24;
    this.z2[ch] = this.b2 * x - this.a2 * y;
    return y;
  }
  reset() { this.z1.fill(0); this.z2.fill(0); }
}

/** 変調しても安定なTPT状態変数フィルタ */
export class SVF {
  private ic1 = 0; private ic2 = 0; private g = 0; private k = 1; private a1 = 1; private a2 = 0; private a3 = 0;
  set(freq: number, q: number, sr: number) {
    this.g = Math.tan(Math.PI * Math.min(Math.max(freq, 10), sr * 0.45) / sr);
    this.k = 1 / q; this.a1 = 1 / (1 + this.g * (this.g + this.k)); this.a2 = this.g * this.a1; this.a3 = this.g * this.a2;
  }
  run(x: number, type: number) {
    const v3 = x - this.ic2, v1 = this.a1 * this.ic1 + this.a2 * v3, v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2;
    return type === 0 ? v2 : type === 1 ? x - this.k * v1 - v2 : v1 * this.k;
  }
  reset() { this.ic1 = this.ic2 = 0; }
}

export class DelayLine {
  buf: Float32Array; mask: number; w = 0;
  constructor(size: number) { let n = 16; while (n < size + 4) n <<= 1; this.buf = new Float32Array(n); this.mask = n - 1; }
  write(x: number) { this.buf[this.w] = x; this.w = (this.w + 1) & this.mask; }
  /** d=1 が直前に書いたサンプル */
  read(d: number) { return this.buf[(this.w - d) & this.mask]; }
  readFrac(d: number) { const i = Math.floor(d), f = d - i; return this.read(i) * (1 - f) + this.read(i + 1) * f; }
  readCubic(d: number) { const i = Math.floor(d); return hermite(this.read(i - 1), this.read(i), this.read(i + 1), this.read(i + 2), d - i); }
  clear() { this.buf.fill(0); }
}
export function hermite(a: number, b: number, c: number, d: number, t: number) {
  const c1 = 0.5 * (c - a), c2 = a - 2.5 * b + 2 * c - 0.5 * d, c3 = 0.5 * (d - a) + 1.5 * (b - c);
  return ((c3 * t + c2) * t + c1) * t + b;
}

export class ADSR {
  level = 0; stage = 0; // 0:idle 1:A 2:D 3:S 4:R
  private aInc = 1; private dCoef = 0; private rCoef = 0; private s = 1;
  constructor(private sr: number) {}
  set(aMs: number, dMs: number, s: number, rMs: number) {
    this.aInc = 1 / Math.max(1, aMs * this.sr / 1000);
    // ディケイ/リリースは指定時間で約-60dB
    this.dCoef = Math.exp(-6.9 / Math.max(1, dMs * this.sr / 1000));
    this.rCoef = Math.exp(-6.9 / Math.max(1, rMs * this.sr / 1000));
    this.s = s;
  }
  on() { this.stage = 1; }
  off() { if (this.stage) this.stage = 4; }
  kill() { this.stage = 0; this.level = 0; }
  next() {
    switch (this.stage) {
      case 1: this.level += this.aInc; if (this.level >= 1) { this.level = 1; this.stage = 2; } break;
      case 2: this.level = this.s + (this.level - this.s) * this.dCoef; if (this.level < 1e-4 && this.s === 0) this.kill(); break;
      case 4: this.level *= this.rCoef; if (this.level < 1e-4) this.kill(); break;
    }
    return this.level;
  }
}

/** 再現性のある擬似乱数。リアルタイムと書き出しで同じ系列になる。 */
export class Rand {
  constructor(private s = 0x9e3779b9) {}
  next() { let x = this.s; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.s = x; return (x >>> 0) / 4294967296; }
  bi() { return this.next() * 2 - 1; }
}
export function polyBlep(t: number, dt: number) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
export const coef = (ms: number, sr: number) => Math.exp(-1 / Math.max(1e-6, ms * sr / 1000));

/** In-place radix-2 FFT */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, half = len >> 1;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
      for (let i = k; i < n; i += len) {
        const j = i + half, xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi;
      }
    }
  }
}
/** Hann窓スペクトル。フルスケール正弦波が0dBFSになるよう正規化。 */
export function hannSpectrumDb(x: Float32Array, out: Float32Array) {
  const n = x.length, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
  fft(re, im);
  for (let i = 0; i < out.length; i++) out[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) * 4 / n + 1e-12);
}
