import { Biquad, DelayLine, Rand, coef } from './dsp.ts';
import { dbToGain } from './music.ts';
import { spec, withDefaults } from './spec.ts';
import { divisionTicks } from './time.ts';
import { Fx, type Buf, type FxContext } from './fxbase.ts';
import { colorFx } from './vocal/colorfx.ts';
import { pitchFx } from './vocal/pitchfx.ts';
import { TranceGate } from './trancegate.ts';
import type { Params, ParamValue } from './types.ts';
export type { FxContext } from './fxbase.ts';

class EQ extends Fx {
  f = Array.from({ length: 6 }, () => new Biquad()); hp = false; lp = false;
  set(p: any) {
    const s = this.sr, f = this.f;
    this.hp = p.hp_on; this.lp = p.lp_on;
    f[0].set('hp', p.hp_freq, 0.707, 0, s); f[1].set('ls', p.low_freq, 0.707, p.low_gain, s);
    f[2].set('peak', p.mid1_freq, p.mid1_q, p.mid1_gain, s); f[3].set('peak', p.mid2_freq, p.mid2_q, p.mid2_gain, s);
    f[4].set('hs', p.high_freq, 0.707, p.high_gain, s); f[5].set('lp', p.lp_freq, 0.707, 0, s);
  }
  process(L: Buf, R: Buf, n: number) {
    for (let k = 0; k < 6; k++) {
      if ((k === 0 && !this.hp) || (k === 5 && !this.lp)) continue;
      const f = this.f[k];
      for (let i = 0; i < n; i++) { L[i] = f.run(L[i], 0); R[i] = f.run(R[i], 1); }
    }
  }
}

class Filter extends Fx {
  a = new Biquad(); b = new Biquad(); steep = false;
  constructor(sr: number, private t: 'hp' | 'lp') { super(sr); }
  set(p: any) { this.steep = p.slope === '24'; this.a.set(this.t, p.freq, p.q, 0, this.sr); this.b.set(this.t, p.freq, 0.707, 0, this.sr); }
  process(L: Buf, R: Buf, n: number) {
    for (let i = 0; i < n; i++) { L[i] = this.a.run(L[i], 0); R[i] = this.a.run(R[i], 1); }
    if (this.steep) for (let i = 0; i < n; i++) { L[i] = this.b.run(L[i], 0); R[i] = this.b.run(R[i], 1); }
  }
}

class Compressor extends Fx {
  env = 0; p: any = {}; at = 0; rt = 0; reduction = 0;
  set(p: any) { this.p = p; this.at = coef(p.attack, this.sr); this.rt = coef(p.release, this.sr); }
  process(L: Buf, R: Buf, n: number, _c: FxContext, sL?: Buf, sR?: Buf) {
    const { threshold: T, ratio, knee, makeup } = this.p, slope = 1 / ratio - 1, dl = sL ?? L, dr = sR ?? R;
    for (let i = 0; i < n; i++) {
      const x = Math.max(Math.abs(dl[i]), Math.abs(dr[i])), over = 20 * Math.log10(x + 1e-9) - T;
      // ソフトニー付きの静特性 → dB領域で平滑化
      const gr = 2 * over < -knee ? 0 : 2 * over > knee ? slope * over : slope * (over + knee / 2) ** 2 / (2 * knee);
      const k = gr < this.env ? this.at : this.rt;
      this.env = gr + (this.env - gr) * k;
      const g = 10 ** ((this.env + makeup) / 20);
      L[i] *= g; R[i] *= g;
    }
    this.reduction = this.env;
  }
}

class Limiter extends Fx {
  N: number; dl: DelayLine; dr: DelayLine; q: Float64Array; qi: Int32Array; h = 0; t = 0; idx = 0;
  box: Float64Array; sum: number; bp = 0; rel = 1; g = 1; c = 1; rt = 0;
  constructor(sr: number) {
    super(sr);
    this.N = Math.round(sr * 0.003); this.latency = this.N;
    this.dl = new DelayLine(this.N + 2); this.dr = new DelayLine(this.N + 2);
    this.q = new Float64Array(this.N + 2); this.qi = new Int32Array(this.N + 2);
    this.box = new Float64Array(this.N).fill(1); this.sum = this.N;
  }
  set(p: any) { this.g = dbToGain(p.gain); this.c = dbToGain(p.ceiling); this.rt = coef(p.release, this.sr); }
  process(L: Buf, R: Buf, n: number) {
    const N = this.N, Q = N + 2;
    for (let i = 0; i < n; i++) {
      const l = L[i] * this.g, r = R[i] * this.g, need = Math.min(1, this.c / Math.max(Math.abs(l), Math.abs(r), 1e-9));
      // 先読み窓内の最小ゲイン(単調キュー)
      while (this.h !== this.t && this.q[(this.t + Q - 1) % Q] >= need) this.t = (this.t + Q - 1) % Q;
      this.q[this.t] = need; this.qi[this.t] = this.idx; this.t = (this.t + 1) % Q;
      while (this.idx - this.qi[this.h] > N) this.h = (this.h + 1) % Q;
      this.idx = (this.idx + 1) | 0;
      const m = this.q[this.h];
      this.rel = m < this.rel ? m : m + (this.rel - m) * this.rt;
      // 移動平均で滑らかにしてもピーク位置では必ず必要ゲイン以下になる
      this.sum += this.rel - this.box[this.bp]; this.box[this.bp] = this.rel; this.bp = (this.bp + 1) % N;
      if (this.bp === 0) { this.sum = 0; for (let k = 0; k < N; k++) this.sum += this.box[k]; }
      const g = this.sum / N;
      this.dl.write(l); this.dr.write(r);
      L[i] = this.dl.read(N + 1) * g; R[i] = this.dr.read(N + 1) * g;
    }
  }
}

class Gate extends Fx {
  env = 0; g = 0; hold = 0; p: any; th = 0; at = 0; rt = 0; fl = 0; hn = 0;
  set(p: any) { this.th = dbToGain(p.threshold); this.at = coef(p.attack, this.sr); this.rt = coef(p.release, this.sr); this.fl = 10 ** (p.range / 20); this.hn = p.hold * this.sr / 1000; }
  process(L: Buf, R: Buf, n: number) {
    const e = coef(5, this.sr);
    for (let i = 0; i < n; i++) {
      this.env = Math.max(Math.abs(L[i]), Math.abs(R[i]), this.env * e);
      if (this.env > this.th) this.hold = this.hn; else if (this.hold > 0) this.hold--;
      const open = this.env > this.th || this.hold > 0, t = open ? 1 : this.fl;
      this.g = t + (this.g - t) * (open ? this.at : this.rt);
      L[i] *= this.g; R[i] *= this.g;
    }
  }
}

/** 8本のFDN。フィードバック行列はHadamard。 */
class Reverb extends Fx {
  static T = [1499, 1777, 2039, 2351, 2663, 2999, 3373, 3701];
  d: DelayLine[]; ap: DelayLine[]; pre: DelayLine; lp = new Float64Array(8); g = new Float64Array(8); len = new Float64Array(8);
  hp = new Biquad(); damp = 0; pd = 1; w = 1; ph = 0; o = new Float64Array(8);
  constructor(sr: number) {
    super(sr);
    this.d = Reverb.T.map(t => new DelayLine(t * 2 * sr / 48000 + 64));
    this.ap = [241, 557, 317, 683].map(() => new DelayLine(1024 * sr / 48000 + 8)); this.pre = new DelayLine(sr * 0.21);
  }
  set(p: any) {
    for (let i = 0; i < 8; i++) { this.len[i] = Reverb.T[i] * p.size * this.sr / 48000; this.g[i] = 10 ** (-3 * this.len[i] / this.sr / p.decay); }
    this.damp = Math.exp(-2 * Math.PI * p.damping / this.sr); this.pd = 1 + Math.round(p.predelay * this.sr / 1000); this.w = p.width;
    this.hp.set('hp', p.low_cut, 0.707, 0, this.sr);
  }
  private allpass(k: number, x: number, t: number) {
    const d = this.ap[k], y = d.read(t), v = x + 0.6 * y; d.write(v); return y - 0.6 * v;
  }
  process(L: Buf, R: Buf, n: number) {
    const o = this.o, k = this.sr / 48000, t0 = Math.round(241 * k), t1 = Math.round(557 * k), t2 = Math.round(317 * k), t3 = Math.round(683 * k);
    for (let i = 0; i < n; i++) {
      const l0 = this.hp.run(L[i], 0), r0 = this.hp.run(R[i], 1);
      this.pre.write((l0 + r0) * 0.5);
      const m = this.pre.read(this.pd), side = (l0 - r0) * 0.25;
      const a = this.allpass(1, this.allpass(0, m, t0), t1), b = this.allpass(3, this.allpass(2, m, t2), t3);
      this.ph += 0.7 / this.sr; if (this.ph > 1) this.ph--;
      const mod = Math.sin(this.ph * 2 * Math.PI) * 6;
      for (let j = 0; j < 8; j++) {
        const y = this.d[j].readFrac(this.len[j] + (j & 1 ? mod : -mod) + 8) * this.g[j];
        this.lp[j] = o[j] = y + (this.lp[j] - y) * this.damp;
      }
      let wl = 0, wr = 0;
      for (let j = 0; j < 8; j++) { if (j & 1) wr += j & 2 ? -o[j] : o[j]; else wl += j & 2 ? -o[j] : o[j]; }
      for (let s = 4; s; s >>= 1) for (let j = 0; j < 8; j++) if (!(j & s)) { const u = o[j], v = o[j + s]; o[j] = u + v; o[j + s] = u - v; }
      for (let j = 0; j < 8; j++) this.d[j].write(o[j] * 0.35355339 + (j & 1 ? b - side : a + side) * 0.5);
      const mid = (wl + wr) * 0.5, sd = (wl - wr) * 0.5 * this.w;
      L[i] = (mid + sd) * 0.8; R[i] = (mid - sd) * 0.8;
    }
  }
}

class Delay extends Fx {
  l: DelayLine; r: DelayLine; p: any; t = 0; hp = new Biquad(); lp = new Biquad();
  constructor(sr: number) { super(sr); this.l = new DelayLine(sr * 8.1); this.r = new DelayLine(sr * 8.1); }
  set(p: any) { this.p = p; this.hp.set('hp', p.low_cut, 0.707, 0, this.sr); this.lp.set('lp', p.high_cut, 0.707, 0, this.sr); }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const p = this.p, ms = p.sync === 'free' ? p.time : divisionTicks(p.sync) / 960 * 60000 / c.bpm;
    const target = Math.min(this.sr * 8, Math.max(2, ms * this.sr / 1000));
    if (!this.t) this.t = target;
    for (let i = 0; i < n; i++) {
      this.t += (target - this.t) * 0.0005;
      const a = this.l.readFrac(this.t), b = this.r.readFrac(this.t);
      const fa = this.lp.run(this.hp.run(a, 0), 0) * p.feedback, fb = this.lp.run(this.hp.run(b, 1), 1) * p.feedback;
      if (p.ping_pong) { this.l.write((L[i] + R[i]) * 0.5 + fb); this.r.write(fa); } else { this.l.write(L[i] + fa); this.r.write(R[i] + fb); }
      L[i] = a; R[i] = b;
    }
  }
}

class ModDelay extends Fx {
  l: DelayLine; r: DelayLine; ph = 0; p: any;
  constructor(sr: number, private flange: boolean) { super(sr); this.l = new DelayLine(sr * 0.06); this.r = new DelayLine(sr * 0.06); }
  set(p: any) { this.p = p; }
  process(L: Buf, R: Buf, n: number) {
    const p = this.p, fb = this.flange ? p.feedback : 0, off = this.flange ? 0.25 : 0.5 * p.spread, k = this.sr / 1000;
    for (let i = 0; i < n; i++) {
      this.ph = (this.ph + p.rate / this.sr) % 1;
      const m = (x: number) => Math.max(2, (p.delay + p.depth * (0.5 + 0.5 * Math.sin(2 * Math.PI * x))) * k);
      const a = this.l.readCubic(m(this.ph)), b = this.r.readCubic(m(this.ph + off));
      this.l.write(L[i] + a * fb); this.r.write(R[i] + b * fb);
      L[i] = a; R[i] = b;
    }
  }
}

class Phaser extends Fx {
  z = new Float64Array(12); ph = 0; p: any; fl = 0; fr = 0;
  set(p: any) { this.p = p; }
  process(L: Buf, R: Buf, n: number) {
    const p = this.p;
    for (let i = 0; i < n; i++) {
      this.ph = (this.ph + p.rate / this.sr) % 1;
      for (let ch = 0; ch < 2; ch++) {
        const f = Math.min(this.sr * 0.45, p.center * 2 ** (p.depth * Math.sin(2 * Math.PI * (this.ph + ch * 0.25))));
        const t = Math.tan(Math.PI * f / this.sr), a = (t - 1) / (t + 1), x0 = ch ? R[i] : L[i];
        let x = x0 + (ch ? this.fr : this.fl) * p.feedback;
        for (let s = 0; s < 6; s++) { const j = ch * 6 + s, y = a * x + this.z[j]; this.z[j] = x - a * y; x = y; }
        if (ch) { this.fr = x; R[i] = x; } else { this.fl = x; L[i] = x; }
      }
    }
  }
}

const shape: Record<string, (x: number) => number> = {
  hard: x => (x > 1 ? 1 : x < -1 ? -1 : x),
  fold: x => { const y = (((x + 1) % 4) + 4) % 4; return y < 2 ? y - 1 : 3 - y; },
  fuzz: x => Math.sign(x) * (1 - Math.exp(-Math.abs(x) * 1.5)),
  rectify: x => Math.min(1, Math.abs(x)) * 1.5,
  sine: x => Math.sin(x * Math.PI / 2),
};
class Distortion extends Fx {
  p: any; g = 1; o = 1; f = new Biquad(); dc = new Biquad();
  set(p: any) { this.p = p; this.g = dbToGain(p.drive); this.o = dbToGain(p.output); this.f.set('lp', p.tone, 0.707, 0, this.sr); this.dc.set('hp', 12, 0.707, 0, this.sr); }
  process(L: Buf, R: Buf, n: number) {
    const fn = shape[this.p.mode], b = this.p.bias;
    for (let ch = 0; ch < 2; ch++) { const X = ch ? R : L; for (let i = 0; i < n; i++) X[i] = this.f.run(this.dc.run(fn(X[i] * this.g + b), ch), ch) * this.o; }
  }
}
class Saturation extends Fx {
  g = 1; o = 1; w = 0; dc = new Biquad();
  set(p: any) { this.g = dbToGain(p.drive); this.o = dbToGain(p.output); this.w = p.warmth * 0.5; this.dc.set('hp', 12, 0.707, 0, this.sr); }
  process(L: Buf, R: Buf, n: number) {
    const c = Math.tanh(this.w);
    for (let ch = 0; ch < 2; ch++) { const X = ch ? R : L; for (let i = 0; i < n; i++) X[i] = this.dc.run(Math.tanh(X[i] * this.g + this.w) - c, ch) * this.o; }
  }
}
class Bitcrusher extends Fx {
  p: any; ph = 1; l = 0; r = 0; q = 1; rnd = new Rand(); step = 1;
  set(p: any) { this.p = p; this.q = 2 ** (p.bits - 1); }
  process(L: Buf, R: Buf, n: number) {
    for (let i = 0; i < n; i++) {
      this.ph += this.step;
      if (this.ph >= 1) {
        this.ph -= Math.floor(this.ph);
        this.l = Math.round(L[i] * this.q) / this.q; this.r = Math.round(R[i] * this.q) / this.q;
        this.step = Math.min(1, this.p.rate / this.sr) * (1 + this.rnd.bi() * this.p.jitter * 0.9);
      }
      L[i] = this.l; R[i] = this.r;
    }
  }
}
class Width extends Fx {
  w = 1; mb = 0; f = new Biquad();
  set(p: any) { this.w = p.width; this.mb = p.mono_below; this.f.set('hp', Math.max(10, p.mono_below), 0.707, 0, this.sr); }
  process(L: Buf, R: Buf, n: number) {
    for (let i = 0; i < n; i++) {
      const m = (L[i] + R[i]) / 2; let s = (L[i] - R[i]) / 2 * this.w;
      if (this.mb > 0) s = this.f.run(s, 0);
      L[i] = m + s; R[i] = m - s;
    }
  }
}

/** 12kHzへ間引いた信号でのYIN。周期(元サンプル単位)か0を返す。 */
export class PitchTracker {
  static DEC = 4;
  private buf: Float32Array; private w = 0; private acc = 0; private cnt = 0; private lp = new Biquad(); private lp2 = new Biquad();
  private W: number; private maxTau: number; private d: Float64Array; private x: Float32Array; private hop = 0;
  period = 0; clarity = 0;
  constructor(private sr: number, minF = 60) {
    const r = sr / PitchTracker.DEC;
    this.maxTau = Math.ceil(r / minF) + 2; this.W = Math.round(r * 0.018);
    this.buf = new Float32Array(this.W + this.maxTau); this.x = new Float32Array(this.buf.length); this.d = new Float64Array(this.maxTau + 1);
    this.lp.set('lp', sr * 0.09, 0.54, 0, sr); this.lp2.set('lp', sr * 0.09, 1.3, 0, sr);
  }
  push(s: number, fMin: number, fMax: number) {
    const y = this.lp2.run(this.lp.run(s, 0), 0);
    if (++this.cnt < PitchTracker.DEC) return;
    this.cnt = 0;
    this.buf[this.w] = y; this.w = (this.w + 1) % this.buf.length;
    if (++this.hop >= 48) { this.hop = 0; this.detect(fMin, fMax); }
  }
  private detect(fMin: number, fMax: number) {
    const n = this.buf.length, x = this.x, W = this.W, r = this.sr / PitchTracker.DEC;
    let e = 0;
    for (let i = 0; i < n; i++) { x[i] = this.buf[(this.w + i) % n]; e += x[i] * x[i]; }
    if (e / n < 1e-7) { this.period = 0; this.clarity = 0; return; }
    const lo = Math.max(2, Math.floor(r / fMax)), hi = Math.min(this.maxTau - 1, Math.ceil(r / fMin)), d = this.d;
    let run = 0, best = -1, bestV = 1; d[0] = 1;
    for (let t = 1; t <= hi + 1; t++) {
      let s = 0;
      for (let i = 0; i < W; i++) { const v = x[i] - x[i + t]; s += v * v; }
      run += s; d[t] = run > 0 ? s * t / run : 1;
    }
    for (let t = lo; t <= hi; t++) {
      if (d[t] < 0.15) { while (t < hi && d[t + 1] < d[t]) t++; best = t; bestV = d[t]; break; }
      if (d[t] < bestV) { bestV = d[t]; best = t; }
    }
    this.clarity = 1 - bestV;
    if (best < 0 || bestV > 0.3) { this.period = 0; return; }
    const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
    this.period = (best + (den > 0 ? (a - c) / (2 * den) : 0)) * PitchTracker.DEC;
  }
}

class AutoTune extends Fx {
  pt: PitchTracker; l: DelayLine; r: DelayLine; p: any; scale: number[] = []; root = 0;
  corr = 0; d1 = 0; d2 = 0; xf = 0; xn = 1; base = 0; note = -1;
  constructor(sr: number) {
    super(sr); this.pt = new PitchTracker(sr); this.latency = Math.round(sr * 0.012);
    this.l = new DelayLine(sr * 0.1); this.r = new DelayLine(sr * 0.1); this.base = this.d1 = this.d2 = this.latency;
  }
  set(p: any) { this.p = p; this.scale = spec.scales[p.scale]; this.root = spec.keys.indexOf(p.key); }
  private nearest(m: number) {
    let best = Math.round(m), bd = 99;
    for (let c = Math.floor(m) - 3; c <= m + 4; c++) if (this.scale.includes((((c - this.root) % 12) + 12) % 12)) {
      // 音の境目で行き来しないよう、直前の音を少し優先する
      const d = Math.abs(c - m) - (c === this.note ? 0.15 : 0);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  process(L: Buf, R: Buf, n: number) {
    const p = this.p, k = p.speed <= 0 ? 0 : coef(p.speed, this.sr);
    for (let i = 0; i < n; i++) {
      this.pt.push((L[i] + R[i]) * 0.5, p.min_freq, p.max_freq);
      this.l.write(L[i]); this.r.write(R[i]);
      const per = this.pt.period;
      let target = 0;
      if (per > 0) {
        const m = 69 + 12 * Math.log2(this.sr / per / p.reference);
        this.note = this.nearest(m);
        target = (this.note - m) * p.amount;
      }
      this.corr = target + (this.corr - target) * k;
      const ratio = 2 ** ((this.corr + p.transpose) / 12), drift = 1 - ratio;
      this.d1 += drift;
      if (this.xf > 0) this.d2 += drift;
      else {
        // 遅延が基準から離れたら周期の整数倍だけジャンプ(有声音なら波形がつながる)
        const P = per > 0 ? per : this.sr * 0.008, off = this.d1 - this.base;
        if (Math.abs(off) > P * 0.55 || this.d1 < 4) {
          let j = -Math.round(off / P) * P; if (!j) j = -Math.sign(off) * P;
          while (this.d1 + j < 4) j += P;
          this.d2 = this.d1; this.d1 += j;
          this.xn = this.xf = Math.max(32, Math.min(P / Math.max(1, ratio), this.sr * 0.006));
        }
      }
      const a = Math.max(2, this.d1);
      let l = this.l.readCubic(a), r = this.r.readCubic(a);
      if (this.xf > 0) {
        const g = 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, this.xf) / this.xn), b = Math.max(2, this.d2);
        l += (this.l.readCubic(b) - l) * g; r += (this.r.readCubic(b) - r) * g; this.xf--;
      }
      L[i] = l; R[i] = r;
    }
  }
}

class OTT extends Fx {
  x: Biquad[]; env = new Float64Array(3); p: any; g = [1, 1, 1]; o = 1; a: number[] = []; r: number[] = [];
  constructor(sr: number) { super(sr); this.x = Array.from({ length: 10 }, () => new Biquad()); }
  set(p: any) {
    const s = this.sr, x = this.x, F1 = 120, F2 = 2500;
    // LR4: 低/残り → 残りを中/高。低域側にもF2のオールパスを通し位相を揃える。
    x[0].set('lp', F1, 0.7071, 0, s); x[1].set('lp', F1, 0.7071, 0, s); x[2].set('hp', F1, 0.7071, 0, s); x[3].set('hp', F1, 0.7071, 0, s);
    x[4].set('lp', F2, 0.7071, 0, s); x[5].set('lp', F2, 0.7071, 0, s); x[6].set('hp', F2, 0.7071, 0, s); x[7].set('hp', F2, 0.7071, 0, s);
    x[8].set('ap', F2, 0.7071, 0, s);
    this.p = p; this.g = [dbToGain(p.low), dbToGain(p.mid), dbToGain(p.high)]; this.o = dbToGain(p.output);
    this.a = [48, 22, 13].map(m => coef(m * p.time * 0.3, s)); this.r = [280, 280, 130].map(m => coef(m * p.time, s));
  }
  process(L: Buf, R: Buf, n: number) {
    const x = this.x, e = this.env, d = this.p.depth;
    for (let i = 0; i < n; i++) {
      let ol = 0, or = 0;
      const b: number[] = OTT.tmp;
      for (let ch = 0; ch < 2; ch++) {
        const s = ch ? R[i] : L[i], lo = x[8].run(x[1].run(x[0].run(s, ch), ch), ch), hi = x[3].run(x[2].run(s, ch), ch);
        b[ch] = lo; b[2 + ch] = x[5].run(x[4].run(hi, ch), ch); b[4 + ch] = x[7].run(x[6].run(hi, ch), ch);
      }
      for (let k = 0; k < 3; k++) {
        const v = Math.max(Math.abs(b[k * 2]), Math.abs(b[k * 2 + 1]));
        e[k] = v + (e[k] - v) * (v > e[k] ? this.a[k] : this.r[k]);
        const db = 20 * Math.log10(e[k] + 1e-7);
        // 上は-24dB超を強く潰し、下は-36dB未満を持ち上げる。無音付近のノイズは持ち上げすぎない。
        let g = db > -24 ? (-24 - db) * 0.9 : db < -36 ? Math.min(24, (-36 - db) * 0.7) : 0;
        if (db < -75) g *= Math.max(0, (db + 95) / 20);
        const G = 10 ** ((g + 10) * d / 20) * this.g[k];
        ol += b[k * 2] * G; or += b[k * 2 + 1] * G;
      }
      L[i] = ol * this.o; R[i] = or * this.o;
    }
  }
  static tmp = [0, 0, 0, 0, 0, 0];
}

class Pump extends Fx {
  p: any; g = 1;
  set(p: any) { this.p = p; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const p = this.p, len = divisionTicks(p.sync), at = p.attack / 1000 * c.bpm / 60 * 960 / len, sm = coef(1, this.sr);
    for (let i = 0; i < n; i++) {
      let t = 1;
      if (c.playing) {
        const ph = ((c.tick + i * c.ticksPerSample) % len + len) % len / len;
        const u = ph < at ? 1 - ph / at : Math.min(1, (ph - at) / Math.max(0.01, p.length - at)) ** p.curve;
        t = 1 - p.depth * (1 - u);
      }
      this.g = t + (this.g - t) * sm;
      L[i] *= this.g; R[i] *= this.g;
    }
  }
}

/** テープを止めるように、直前の音の読み出しを1倍から0まで落とす。過去の音だけを使うので遅延は無い。 */
class TapeStop extends Fx {
  l = new DelayLine(16); r = new DelayLine(16); p: any; t = 0; lag = 0; g = 1; manual = false; len = 1; old = 0; og = 0; x = 0;
  set(p: any) { this.p = p; }
  /** 履歴を残したまま、必要な長さまで広げる */
  private grow(d: DelayLine, size: number) { if (d.mask >= size) return d; const n = new DelayLine(size); for (let i = d.mask; i > 0; i--) n.write(d.read(i)); return n; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const { length, curve, at_end } = this.p, on = this.p.stop >= 0.5, k = at_end ? c.clip : undefined, fade = this.sr * 0.005, ticks = divisionTicks(length), cap = (v: number) => Math.min(this.sr * 8, Math.max(64, v));
    const full = cap(ticks / 960 * 60 / c.bpm * this.sr), tail = k ? Math.min(cap(k.back(ticks)), Math.max(1, k.len)) : full, need = Math.max(full, tail) / (curve + 1) + 8;
    this.l = this.grow(this.l, need); this.r = this.grow(this.r, need);
    // 減速の途中や後で再生が止まったら、止まったままにする。戻すと余韻だけが元の速さで鳴ってしまう
    const hold = !!k && !c.playing && !on && (this.lag > 0 || this.g < 1), at = (d: DelayLine, lag: number) => lag < 1 ? d.readFrac(lag + 1) : d.readCubic(lag + 1);
    for (let i = 0; i < n; i++) {
      this.l.write(L[i]); this.r.write(R[i]);
      if (hold) this.g = Math.max(0, this.g - 1 / fade);
      else {
        let u = -1;
        if (on) { if (!this.manual) { this.t = 0; this.len = full; } u = this.t++ / this.len; } // 長さは止め始めた時のテンポで決める
        else { if (this.manual) { this.x = 1; this.old = this.lag; this.og = this.g; } if (k && c.playing) { this.len = tail; u = (tail - (k.left - i)) / tail; } }
        this.manual = on;
        if (u < 0) { this.lag = 0; this.g = 1; }
        else if (u < 1) { const v = u ** curve; this.lag = this.len * u * v / (curve + 1); this.g = Math.min(1, (1 - v) / 0.08); } // 止まり際は音量も落とす
        else this.g = 0;
      }
      let a = this.g ? at(this.l, this.lag) * this.g : 0, b = this.g ? at(this.r, this.lag) * this.g : 0;
      if (this.x > 0) { // 手で戻した時は、止まっていた音から5msでつなぐ
        if (this.og) { a += (at(this.l, this.old) * this.og - a) * this.x; b += (at(this.r, this.old) * this.og - b) * this.x; } else { a *= 1 - this.x; b *= 1 - this.x; }
        this.x -= 1 / fade;
      }
      L[i] = a; R[i] = b;
    }
  }
}

const make: Record<string, (sr: number) => Fx> = {
  eq: s => new EQ(s), compressor: s => new Compressor(s), limiter: s => new Limiter(s), gate: s => new Gate(s), reverb: s => new Reverb(s),
  delay: s => new Delay(s), chorus: s => new ModDelay(s, false), flanger: s => new ModDelay(s, true), phaser: s => new Phaser(s),
  distortion: s => new Distortion(s), saturation: s => new Saturation(s), bitcrusher: s => new Bitcrusher(s),
  highpass: s => new Filter(s, 'hp'), lowpass: s => new Filter(s, 'lp'), width: s => new Width(s),
  autotune: s => new AutoTune(s), ott: s => new OTT(s), pump: s => new Pump(s), tape_stop: s => new TapeStop(s), trance_gate: s => new TranceGate(s), ...pitchFx, ...colorFx,
};

/** バイパスとWet/Dryを共通処理するラッパ。Dry側はエフェクトの遅延に揃える。 */
export class FxUnit {
  private fx: Fx | null = null; latency = 0; bypass = false; mix = 1; params: Params = {}; /** いまのWet量。負は未開始で、最初から設定値で鳴らす */ private m = -1;
  private dl?: DelayLine; private dr?: DelayLine; private tl = new Float32Array(128); private tr = new Float32Array(128);
  private static lat = new Map<string, number>();
  /** lazy: 鳴る時まで中身を作らない(クリップのエフェクト用。ディレイ1つで数MB使うため) */
  constructor(public type: string, private sr: number, lazy = false) {
    if (!make[type]) throw new Error('unknown effect: ' + type);
    if (lazy) { this.params = withDefaults(spec.effects[type].params); this.measure(); } else { this.fx = make[type](sr); this.latency = this.fx.latency; this.wake(); }
  }
  /** 遅延は品質などの設定で変わる。中身がまだ無い時は、一度だけ作って調べる */
  private measure() {
    if (this.fx) this.latency = this.fx.latency;
    else {
      let k = this.type + this.sr; for (const p in this.params) if (typeof this.params[p] !== 'number' && spec.effects[this.type].params[p]?.type !== 'pattern') k += '|' + this.params[p];
      if (!FxUnit.lat.has(k)) { const f = make[this.type](this.sr); f.set(this.params); FxUnit.lat.set(k, f.latency); } this.latency = FxUnit.lat.get(k)!;
    }
    if (this.dl && this.dlat !== this.latency) this.lines();
  }
  private dlat = 0;
  /** 元の音を遅らせる列。長さが変わる時は、たまっている音を引き継ぐ */
  private lines() {
    const n = this.latency + 2, mk = (o?: DelayLine) => { const d = new DelayLine(n); if (o) for (let i = Math.min(o.mask, d.mask); i > 0; i--) d.write(o.read(i)); return d; };
    this.dlat = this.latency; if (this.latency) { this.dl = mk(this.dl); this.dr = mk(this.dr); } else this.dl = this.dr = undefined;
  }
  /** 鳴らす準備をする */
  wake(): Fx { this.fx ??= make[this.type](this.sr); if (this.ready) this.fx.set(this.params); if (this.latency && !this.dl) this.lines(); return this.fx; }
  /** 中身を捨てる。次に鳴る時は、まっさらな状態から始まる */
  sleep() { if (this.fx) { this.fx = null; this.dl = this.dr = undefined; this.m = -1; } }
  private ready = false;
  setParams(p: Params) { this.params = withDefaults(spec.effects[this.type].params, p); this.ready = true; this.fx?.set(this.params); this.measure(); }
  /** オートメーションとドラッグ中の値。選択肢は番号、オン・オフは0/1でも受ける */
  setParam(k: string, v: ParamValue) {
    if (k === 'mix') { this.mix = Number(v); return; } if (k === 'enabled') { this.bypass = Number(v) < 0.5; return; }
    const d = spec.effects[this.type].params[k]; if (typeof v === 'number' && d?.step) v = d.type === 'bool' ? v >= 0.5 : d.options![Math.min(d.options!.length - 1, Math.max(0, Math.round(v)))];
    if (this.params[k] !== v) { this.params[k] = v; this.fx?.set(this.params); }
  }
  process(L: Buf, R: Buf, n: number, c: FxContext, sL?: Buf, sR?: Buf) {
    const fx = this.fx ?? this.wake(), { tl, tr } = this, lat = this.latency;
    for (let i = 0; i < n; i++) {
      if (this.dl) { this.dl.write(L[i]); this.dr!.write(R[i]); tl[i] = this.dl.read(lat + 1); tr[i] = this.dr!.read(lat + 1); }
      else { tl[i] = L[i]; tr[i] = R[i]; }
    }
    const t = this.bypass ? 0 : this.mix; if (this.m < 0) this.m = t;
    if (t === 0 && this.m < 1e-4) { this.m = 0; for (let i = 0; i < n; i++) { L[i] = tl[i]; R[i] = tr[i]; } return; }
    fx.process(L, R, n, c, sL, sR);
    for (let i = 0; i < n; i++) {
      this.m += (t - this.m) * 0.004; if (Math.abs(t - this.m) < 1e-5) this.m = t;
      L[i] = tl[i] + (L[i] - tl[i]) * this.m; R[i] = tr[i] + (R[i] - tr[i]) * this.m;
      // 発振やNaNが下流に伝わらないようにする
      if (!(Math.abs(L[i]) < 1e4)) L[i] = 0; if (!(Math.abs(R[i]) < 1e4)) R[i] = 0;
    }
  }
}
