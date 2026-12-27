import { Biquad } from './dsp.ts';

/** BS.1770 K特性。係数は任意サンプルレートで規格値と一致する定義式から求める。 */
class KWeight {
  private a = new Biquad(); private b = new Biquad();
  constructor(sr: number) {
    const set = (q: Biquad, c: number[]) => { q.b0 = c[0]; q.b1 = c[1]; q.b2 = c[2]; q.a1 = c[3]; q.a2 = c[4]; };
    let K = Math.tan(Math.PI * 1681.974450955533 / sr), Q = 0.7071752369554196;
    const Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** 0.4996667741545416; let a0 = 1 + K / Q + K * K;
    set(this.a, [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]);
    K = Math.tan(Math.PI * 38.13547087602444 / sr); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
    set(this.b, [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]);
  }
  run(x: number, ch: number) { return this.b.run(this.a.run(x, ch), ch); }
}
const TP = (() => { // 4倍オーバーサンプリング用 48tap 窓付きsinc
  const n = 48, h: Float64Array[] = [];
  for (let p = 0; p < 4; p++) {
    const f = new Float64Array(n / 4); let s = 0;
    for (let k = 0; k < n / 4; k++) { const i = k * 4 + p, x = (i - (n - 1) / 2) / 4, w = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / n); f[k] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; s += f[k]; }
    for (let k = 0; k < f.length; k++) f[k] /= s;
    h.push(f);
  }
  return h;
})();
const lufs = (e: number) => (e > 0 ? -0.691 + 10 * Math.log10(e) : -Infinity);

export class LoudnessMeter {
  private k: KWeight; private hop: number; private n = 0; private e = 0; private hops: number[] = []; private hist = new Map<number, [number, number]>();
  private h = [new Float64Array(12), new Float64Array(12)]; private hi = 0; truePeak = 0;
  constructor(private sr: number) { this.k = new KWeight(sr); this.hop = Math.round(sr / 10); }
  push(L: Float32Array, R: Float32Array, n: number) {
    for (let i = 0; i < n; i++) {
      const a = this.k.run(L[i], 0), b = this.k.run(R[i], 1);
      this.e += a * a + b * b;
      this.h[0][this.hi] = L[i]; this.h[1][this.hi] = R[i];
      for (let c = 0; c < 2; c++) if (Math.abs(c ? R[i] : L[i]) * 2 > this.truePeak) for (let p = 0; p < 4; p++) {
        let s = 0; const f = TP[p], h = this.h[c];
        for (let t = 0; t < 12; t++) s += f[t] * h[(this.hi - t + 12) % 12];
        if (Math.abs(s) > this.truePeak) this.truePeak = Math.abs(s);
      }
      this.hi = (this.hi + 1) % 12;
      if (++this.n === this.hop) {
        this.hops.push(this.e / this.hop); if (this.hops.length > 30) this.hops.shift(); this.n = 0; this.e = 0;
        if (this.hops.length >= 4) { const m = this.mean(4), l = lufs(m); if (l > -70) { const b = Math.round(l * 10), c = this.hist.get(b) ?? [0, 0]; c[0]++; c[1] += m; this.hist.set(b, c); } }
      }
    }
  }
  private mean(k: number) { let s = 0; for (let i = this.hops.length - k; i < this.hops.length; i++) s += this.hops[i]; return s / k; }
  read() {
    let n = 0, s = 0; this.hist.forEach(c => { n += c[0]; s += c[1]; });
    let integrated = -Infinity;
    if (n) { const g = lufs(s / n) - 10; n = s = 0; this.hist.forEach((c, b) => { if (b / 10 >= g) { n += c[0]; s += c[1]; } }); integrated = lufs(s / n); }
    return { momentary: this.hops.length >= 4 ? lufs(this.mean(4)) : -Infinity, short: this.hops.length >= 30 ? lufs(this.mean(30)) : -Infinity, integrated, truePeak: 20 * Math.log10(this.truePeak + 1e-12) };
  }
  reset() { this.hops = []; this.hist.clear(); this.truePeak = 0; this.n = 0; this.e = 0; }
}
