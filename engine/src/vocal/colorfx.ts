import { Biquad, SVF, coef } from '../dsp.ts';
import { Fx, type Buf, type FxContext } from '../fxbase.ts';
import { dbToGain } from '../music.ts';
import { clamp, fin, rnd } from './tape.ts';
import { timeFx } from './timefx.ts';

const db = (pow: number) => 10 * Math.log10(pow + 1e-15);
/** 音に合わせてゆっくり変わる値を持つものの土台。再生を始めるたびに初めの状態へ戻し、何回再生しても書き出しと同じ音にする。停止中も(モニター用に)加工は続ける */
abstract class Tone extends Fx {
  private run = false;
  protected begin(c: FxContext) { if (c.playing && !this.run) this.reset(); this.run = c.playing; }
  protected abstract reset(): void;
  private free = 0;
  /** 曲の頭から何サンプル目か。停止中は自分で数える。間引き・ノイズ・測る間隔を位置で決め、どこから鳴らしても同じ音にする */
  protected where(c: FxContext, i: number) { return c.playing ? Math.floor(c.tick / c.ticksPerSample + i + 1e-3) : (this.free = (this.free + 1) % 1e9); }
}

/* ---- 歪み ---- */
const HALF = 24;
/** 直線位相のローパス(Kaiser窓)。長さを倍率に合わせるので、2倍でも4倍でも往復の遅れは24サンプルになる */
function kernel(m: number) {
  const N = HALF * m, h = new Float64Array(N + 1), bes = (x: number) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; }; let sum = 0;
  for (let i = 0; i <= N; i++) { const t = i - N / 2, w = Math.PI * 0.98 / m; h[i] = (t ? Math.sin(w * t) / (Math.PI * t) : w / Math.PI) * bes(7 * Math.sqrt(Math.max(0, 1 - (2 * t / N) ** 2))); sum += h[i]; }
  return h.map(x => x / sum);
}
const KERNEL: Record<number, Float64Array> = { 2: kernel(2), 4: kernel(4) };
/** 細かい刻みで波形を曲げ、折り返す高さの音を除いてから元の刻みに戻す */
class Over {
  private x = new Float64Array((HALF + 1) * 2); private y = new Float64Array((HALF * 4 + 1) * 2); private i = 0; private j = 0; private m = 1;
  run(v: number, m: number, f: (x: number) => number) {
    const X = this.x, Y = this.y, A = HALF + 1, B = HALF * m + 1; if (m !== this.m) { this.m = m; Y.fill(0); this.j = 0; }
    this.i = (this.i || A) - 1; X[this.i] = X[this.i + A] = v;
    if (m === 1) return f(X[this.i + HALF]);
    const h = KERNEL[m]; let z = 0;
    for (let p = 0; p < m; p++) {
      let s = 0; for (let k = p, q = this.i; k < B; k += m, q++) s += h[k] * X[q];
      this.j = (this.j || B) - 1; Y[this.j] = Y[this.j + B] = f(s * m);
      if (!p) { const o = this.j; for (let k = 0; k < B; k++) z += h[k] * Y[o + k]; }
    }
    return z;
  }
}
const TB = Math.tanh(0.35), TS = 1 / (1 - TB * TB);
/** 1で頭打ちになる波形。slope は小さい音での傾き */
const SHAPE: Record<string, { f: (x: number) => number; slope: number }> = {
  soft_clip: { f: Math.tanh, slope: 1 },
  hard_clip: { f: x => (x > 1 ? 1 : x < -1 ? -1 : x), slope: 1 },
  overdrive: { f: x => (x > 0 ? 1 - Math.exp(-1.2 * x) : -0.7 * (1 - Math.exp(1.2 / 0.7 * x))), slope: 1.2 }, // 上下で潰れ方が違う
  tube: { f: x => (Math.tanh(x + 0.35) - TB) * TS, slope: 1 },
  wavefold: { f: x => Math.sin(x * Math.PI / 2), slope: Math.PI / 2 },
  digital: { f: x => x - 2 * Math.floor((x + 1) / 2), slope: 1 }, // 桁あふれ。上を超えると下へ飛ぶ
};
class VocalDist extends Tone {
  latency = HALF; p: any; sh = SHAPE.soft_clip; ov = [new Over(), new Over()]; dry = [new Float64Array(HALF + 1), new Float64Array(HALF + 1)]; di = 0; dc = new Biquad(); lp = new Biquad(); open = true; m = 4;
  g = -1; tg = 1; t = 1; tt = 1; o = 1; to = 1; q = 0; step = 1; first = true; hl = [0, 0]; ed = 0; ew = 0; ag = -1; ks: number; ke: number; ka: number;
  constructor(sr: number) { super(sr); this.ks = 1 - coef(3, sr); this.ke = 1 - coef(150, sr); this.ka = 1 - coef(15, sr); this.dc.set('hp', 10, 0.707, 0, sr); }
  set(p: any) {
    this.p = p; this.sh = SHAPE[p.type]; this.m = p.oversampling === '4x' ? 4 : p.oversampling === '2x' ? 2 : 1;
    this.tg = dbToGain(p.input + p.drive); this.tt = dbToGain(p.threshold); this.to = dbToGain(p.output); if (this.g < 0) { this.g = this.tg; this.t = this.tt; this.o = this.to; }
    this.q = p.bits >= 24 ? 0 : 2 ** (p.bits - 1); this.step = p.rate >= 48000 ? 1 : Math.min(1, p.rate / this.sr);
    this.open = p.tone >= 19999; this.lp.set('lp', p.tone, 0.707, 0, this.sr);
  }
  protected reset() { this.first = true; this.ed = this.ew = 0; this.ag = -1; this.g = this.tg; this.t = this.tt; this.o = this.to; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    this.begin(c); const auto = this.p.auto_gain, f = this.sh.f;
    for (let i = 0; i < n; i++) {
      this.g += (this.tg - this.g) * this.ks; this.t += (this.tt - this.t) * this.ks; this.o += (this.to - this.o) * this.ks;
      // 初めは、小さい音が持ち上がるぶんを引いておく。最初の一声が大きく出るのを防ぐ
      if (this.ag < 0) this.ag = auto ? 1 / (this.tg * this.sh.slope) : 1;
      const at = this.where(c, i), hold = !this.first && Math.floor((at + 1) * this.step) === Math.floor(at * this.step); this.first = false;
      let e = 0, w = 0;
      for (let ch = 0; ch < 2; ch++) {
        const X = ch ? R : L, x = fin(X[i]), d = this.dry[ch], o = d[this.di]; d[this.di] = x; e += o * o;
        let y = this.dc.run(this.ov[ch].run(x * this.g / this.t, this.m, f) * this.t, ch);
        if (this.q || this.step < 1) { if (!hold) this.hl[ch] = this.q ? Math.round(clamp(y, -1, 1) * this.q) / this.q : y; y = this.hl[ch]; }
        if (!this.open) y = this.lp.run(y, ch);
        w += y * y; X[i] = y;
      }
      this.di = (this.di + 1) % HALF;
      this.ed += (e - this.ed) * this.ke; this.ew += (w - this.ew) * this.ke;
      if (!auto) this.ag += (1 - this.ag) * this.ka;
      else if (this.ed > 2e-8 && this.ew > 1e-9) this.ag += (clamp(Math.sqrt(this.ed / this.ew), 1e-4, 100) - this.ag) * this.ka; // -80dBより静かな間は動かさない
      const z = this.ag * this.o; L[i] *= z; R[i] *= z;
    }
  }
}

/* ---- 整える ---- */
/** 歯擦音の帯域だけを、しきい値を超えたぶん下げる。バンドパスを引き算するので、帯域の外はほぼ変わらない */
class DeEsser extends Tone {
  p: any; bp = new Biquad(); d1 = new Biquad(); d2 = new Biquad(); env = 0; g = 1; rel: number; ga: number;
  constructor(sr: number) { super(sr); this.rel = coef(40, sr); this.ga = 1 - coef(1, sr); }
  set(p: any) { this.p = p; this.bp.set('bp', p.freq, 0.5, 0, this.sr); this.d1.set('hp', p.freq * 0.75, 0.541, 0, this.sr); this.d2.set('hp', p.freq * 0.75, 1.307, 0, this.sr); }
  protected reset() { this.env = 0; this.g = 1; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    this.begin(c); const { threshold, range, listen } = this.p, thr = dbToGain(threshold);
    for (let i = 0; i < n; i++) {
      const l = fin(L[i]), r = fin(R[i]), a = Math.max(Math.abs(this.d2.run(this.d1.run(l, 0), 0)), Math.abs(this.d2.run(this.d1.run(r, 1), 1)));
      this.env = a > this.env ? a : a + (this.env - a) * this.rel;
      const t = this.env > thr ? dbToGain(-Math.min(range, 20 * Math.log10(this.env / thr))) : 1; this.g += (t - this.g) * this.ga;
      const u = this.bp.run(l, 0) * (1 - this.g), v = this.bp.run(r, 1) * (1 - this.g);
      L[i] = listen ? u : l - u; R[i] = listen ? v : r - v;
    }
  }
}

/**
 * 息だけを下げる。10msごとに、大きさ・周期・高さの偏りを見て、息らしさが40ms続いたら下げ始める。
 * 声(周期がある)、歯擦音(高域だけに偏る)、短い子音は下げない。先読みをしないので、息の出だし約50msは残る。
 */
class Breath extends Tone {
  p: any; ms = 0; fast = 0; mid = 0; hi = 0; low = 0; f = [new Biquad(), new Biquad(), new Biquad(), new Biquad()]; aa = new Biquad();
  D: number; hop: number; b = new Float64Array(256); bi = 0; ref = -20; cnt = 0; act = false; miss = 0; g = 1; open = 1e9; c1: number; c2: number; dn: number; up: number;
  constructor(sr: number) {
    super(sr); this.D = Math.max(1, Math.round(sr / 6000)); this.hop = this.D * 60; this.c1 = 1 - coef(15, sr); this.c2 = 1 - coef(2, sr); this.dn = 1 - coef(15, sr); this.up = 1 - coef(2, sr);
    this.f[0].set('hp', 1000, 0.707, 0, sr); this.f[1].set('lp', 4000, 0.707, 0, sr); this.f[2].set('hp', 5000, 0.707, 0, sr); this.f[3].set('lp', 400, 0.707, 0, sr); this.aa.set('lp', 1500, 0.707, 0, sr);
  }
  set(p: any) { this.p = p; }
  protected reset() { this.bi = this.cnt = this.miss = 0; this.b.fill(0); this.ref = -20; this.act = false; this.g = 1; this.ms = this.fast = this.mid = this.hi = this.low = 0; }
  /** 声の周期(75〜500Hz)がどれだけはっきりしているか */
  private period() {
    const b = this.b, W = 150, at = (i: number) => b[(this.bi - 1 - i) & 255]; let e0 = 0, el = 0, best = 0;
    for (let i = 0; i < W; i++) { e0 += at(i) ** 2; el += at(i + 12) ** 2; }
    for (let l = 12; l <= 80; l++) { let s = 0; for (let i = 0; i < W; i++) s += at(i) * at(i + l); best = Math.max(best, s / Math.sqrt(e0 * el + 1e-20)); el += at(W + l) ** 2 - at(l) ** 2; }
    return best;
  }
  private judge() {
    const lev = db(this.ms), voiced = lev > -65 && this.period() > 0.6, under = 24 - 18 * this.p.sensitivity;
    if (voiced) this.ref += (lev - this.ref) * (lev > this.ref ? 0.3 : 0.01);
    this.open = 10 ** ((this.ref - under + 6) / 10);
    const yes = !voiced && lev > -80 && lev < this.ref - under && db(this.hi) < db(this.mid) + 10 && db(this.low) < db(this.mid) + 3;
    if (yes) { this.miss = 0; if (++this.cnt >= 4) this.act = true; } else if (++this.miss >= 2 || voiced) { this.cnt = 0; this.act = false; }
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    this.begin(c); const down = dbToGain(-this.p.amount), f = this.f;
    for (let i = 0; i < n; i++) {
      const l = fin(L[i]), r = fin(R[i]), x = (l + r) / 2, a = this.c1, m = f[1].run(f[0].run(x, 0), 0), h = f[2].run(x, 0), o = f[3].run(x, 0), q = this.aa.run(x, 0);
      this.ms += (x * x - this.ms) * a; this.fast += (x * x - this.fast) * this.c2; this.mid += (m * m - this.mid) * a; this.hi += (h * h - this.hi) * a; this.low += (o * o - this.low) * a;
      const k = this.where(c, i); if (k % this.D === 0) { this.b[this.bi] = q; this.bi = (this.bi + 1) & 255; }
      if (k % this.hop === 0) this.judge();
      if (this.act && this.fast > this.open) { this.act = false; this.cnt = 0; } // 声や強い子音が来たら、次の判定を待たずに戻す
      const t = this.act ? down : 1; this.g += (t - this.g) * (t < this.g ? this.dn : this.up);
      L[i] = l * this.g; R[i] = r * this.g;
    }
  }
}

/** 「パ」「バ」の息がマイクに当たった低い突発だけを下げる。低域が急に、しかも中域より大きく出た時だけ動く */
class Plosive extends Tone {
  p: any; s = [new SVF(), new SVF()]; b = [new SVF(), new SVF()]; det = new Biquad(); mh = new Biquad(); lo = 0; slow = 0; mid = 0; d = 0; cf: number; cs: number; cm: number; at: number; rl: number;
  constructor(sr: number) { super(sr); this.cf = coef(12, sr); this.cs = 1 - coef(250, sr); this.cm = coef(12, sr); this.at = 1 - coef(1.5, sr); this.rl = 1 - coef(40, sr); }
  set(p: any) { this.p = p; for (const x of [...this.s, ...this.b]) x.set(p.freq, 0.707, this.sr); this.det.set('lp', p.freq * 0.5, 0.707, 0, this.sr); this.mh.set('hp', p.freq * 2, 0.707, 0, this.sr); }
  protected reset() { this.lo = this.slow = this.mid = this.d = 0; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    this.begin(c); const { amount, sensitivity: s } = this.p, ratio = 10 ** ((12 - 12 * s) / 20), floor = 10 ** ((-30 - 20 * s) / 20);
    for (let i = 0; i < n; i++) {
      const l = fin(L[i]), r = fin(R[i]), x = (l + r) / 2, a = Math.abs(this.det.run(x, 0)), m = Math.abs(this.mh.run(x, 0));
      this.lo = a > this.lo ? a : a + (this.lo - a) * this.cf; this.mid = m > this.mid ? m : m + (this.mid - m) * this.cm; this.slow += (this.lo - this.slow) * this.cs;
      // しきい値を6dB超えたら全部効かせる。鳴り続ける低い声は slow が追いつくので対象から外れる
      const over = this.lo / Math.max(floor, this.mid * ratio, this.slow * 1.5), t = clamp((over - 1), 0, 1);
      this.d += (t - this.d) * (t > this.d ? this.at : this.rl);
      const k = 1 - 10 ** (-amount * this.d / 20);
      // 低域(LP)を引き、境目の位相のずれは同じフィルターの帯域成分で補う
      L[i] = l - k * this.s[0].run(l, 0) - this.edge(k) * this.b[0].run(l, 2); R[i] = r - k * this.s[1].run(r, 0) - this.edge(k) * this.b[1].run(r, 2);
    }
  }
  private edge(k: number) { return 1 - Math.sqrt(1 - k); }
}

/** ゆっくりした音量合わせ。声が鳴っている間だけ測り、無音では持ち上げを0dBへ戻す */
class Leveler extends Tone {
  p: any; ms = 0; lev = 0; seen = 0; quiet = 0; g = 0; v = 1; dv = 0; c1: number;
  constructor(sr: number) { super(sr); this.c1 = 1 - coef(50, sr); }
  set(p: any) { this.p = p; }
  protected reset() { this.ms = this.lev = this.seen = this.quiet = this.g = this.dv = 0; this.v = 1; }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    this.begin(c); const { target, range, speed } = this.p, gate = Math.max(-60, target - range - 18), H = 32, a = 1 - Math.exp(-H / (speed * this.sr / 1000));
    for (let i = 0; i < n; i++) {
      const l = fin(L[i]), r = fin(R[i]); this.ms += ((l * l + r * r) / 2 - this.ms) * this.c1;
      if (this.where(c, i) % H === 0) {
        const x = db(this.ms); let t = this.g;
        if (x > gate) { this.quiet = 0; this.seen += H; this.lev += (x - this.lev) * Math.max(a, H / this.seen); t = clamp(target - this.lev, -range, range); }
        else if ((this.quiet += H) > this.sr * 0.2) t = Math.min(0, this.g); // 息継ぎの短い間は動かさない
        this.g += (t - this.g) * a; this.dv = (dbToGain(this.g) - this.v) / H;
      }
      this.v += this.dv; L[i] = l * this.v; R[i] = r * this.v;
    }
  }
}

/* ---- 電話・拡声器・ラジオ ---- */
/** lo,hi=通す範囲、peak=箱鳴りの高さと量、push=歪みの足し(dB)、bias=上下の偏り、hiss/crackle=ノイズの質 */
const BOX: Record<string, { lo: number; hi: number; peak: number; gain: number; push: number; bias: number; hard: boolean; hiss: number; crackle: number }> = {
  telephone: { lo: 300, hi: 3400, peak: 1200, gain: 3, push: 0, bias: 0, hard: false, hiss: 1, crackle: 0 },
  megaphone: { lo: 500, hi: 5000, peak: 1900, gain: 10, push: 10, bias: 0.25, hard: false, hiss: 0.6, crackle: 0 },
  radio: { lo: 180, hi: 5500, peak: 2500, gain: 2, push: 4, bias: 0.1, hard: false, hiss: 1.4, crackle: 0.5 },
  broken: { lo: 650, hi: 2600, peak: 1500, gain: 8, push: 16, bias: 0.4, hard: true, hiss: 1, crackle: 1.5 },
};
/** 帯域を絞り、歪ませ、もう一度絞る。ノイズは声がある時だけ鳴らす(クリップの後ろで鳴り続けないように)。停止中はノイズも途切れも出さない */
class Speaker extends Tone {
  p: any; b = BOX.telephone; f = Array.from({ length: 8 }, () => new Biquad()); nf = new Biquad(); g = -1; tg = 1; mk = 1; tm = 1; env = 0; op = 0; cut = 1; first = true; h = [0, 0]; down: number; ks: number; rel: number;
  constructor(sr: number) { super(sr); this.ks = 1 - coef(3, sr); this.rel = coef(60, sr); this.down = Math.min(1, 9000 / sr); }
  set(p: any) {
    const b = this.b = BOX[p.type], s = this.sr, f = this.f; this.p = p;
    f[0].set('hp', b.lo * 0.7, 0.707, 0, s); f[1].set('lp', b.hi * 1.3, 0.707, 0, s); f[2].set('peak', b.peak, 1.2, b.gain, s);
    f[3].set('hp', b.lo, 0.541, 0, s); f[4].set('hp', b.lo, 1.307, 0, s); f[5].set('lp', b.hi, 0.541, 0, s); f[6].set('lp', b.hi, 1.307, 0, s); f[7].set('hs', 1300, 0.6, p.tone * 12, s);
    this.nf.set('bp', Math.sqrt(b.lo * b.hi), 0.5, 0, s);
    this.tg = dbToGain(p.drive + b.push); this.tm = dbToGain(p.output) * this.tg ** -0.6; if (this.g < 0) { this.g = this.tg; this.mk = this.tm; }
  }
  protected reset() { this.g = this.tg; this.mk = this.tm; this.env = this.op = 0; this.cut = 1; this.first = true; this.nf.reset(); }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    this.begin(c); const b = this.b, f = this.f, broken = this.p.type === 'broken', bias = b.hard ? b.bias : Math.tanh(b.bias), noise = this.p.noise * 0.12;
    for (let i = 0; i < n; i++) {
      const l = fin(L[i]), r = fin(R[i]), a = Math.max(Math.abs(l), Math.abs(r)), at = this.where(c, i);
      this.env = a > this.env ? a : a + (this.env - a) * this.rel; const t = this.env > 0.003 && c.playing ? 1 : 0; this.op += (t - this.op) * (t ? this.ks : this.ks * 0.05); if (!t && this.op < 1e-5) this.op = 0;
      this.g += (this.tg - this.g) * this.ks; this.mk += (this.tm - this.mk) * this.ks;
      let z = 0;
      if (noise && this.op) { z = (rnd(11, at) * 2 - 1) * b.hiss; if (b.crackle && rnd(12, at) < 0.0006) z += (rnd(13, at) * 2 - 1) * 14 * b.crackle; z = this.nf.run(z, 0) * noise * this.op; }
      if (broken) { const cell = Math.floor((c.tick + i * c.ticksPerSample + 1e-6) / 60), o = c.playing && rnd(14, cell) < 0.14 ? 0.05 : 1; this.cut += (o - this.cut) * this.ks; }
      const take = this.first || Math.floor((at + 1) * this.down) !== Math.floor(at * this.down); this.first = false;
      for (let ch = 0; ch < 2; ch++) {
        const X = ch ? R : L; let x = f[2].run(f[1].run(f[0].run(ch ? r : l, ch), ch), ch) * this.g + b.bias;
        x = (b.hard ? clamp(x, -1, 1) : Math.tanh(x)) - bias;
        if (broken) { if (take) this.h[ch] = x * this.cut; x = this.h[ch]; }
        x = x * this.mk + z;
        for (let k = 3; k < 8; k++) x = f[k].run(x, ch);
        X[i] = x;
      }
    }
  }
}

export const colorFx: Record<string, (sr: number) => Fx> = {
  vocal_dist: s => new VocalDist(s), deesser: s => new DeEsser(s), breath: s => new Breath(s), plosive: s => new Plosive(s), leveler: s => new Leveler(s), speaker: s => new Speaker(s), ...timeFx,
};
