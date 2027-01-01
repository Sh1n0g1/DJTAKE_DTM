/** 声の周期を見つけ、周期に同期した粒の重ね合わせ(TD-PSOLA)で音程と声質を別々に動かす部品。
 *  時刻は全て「届いたサンプルの通し番号」で数えるので、ブロックの分け方で結果は変わらない。処理中の割り当ては無い。 */
import { Biquad } from '../dsp.ts';

export type Quality = 'low_latency' | 'balanced' | 'high';
interface Tuning { /** 遅延(秒) */ lat: number; fMin: number; /** 相関の窓: 最短(秒)と、周期に対する倍率 */ win: number; mul: number; /** 前後の検出で多数決を取る幅(0=しない) */ med: number }
export const QUALITY: Record<Quality, Tuning> = {
  low_latency: { lat: 0.02, fMin: 75, win: 0.006, mul: 1, med: 0 },
  balanced: { lat: 0.04, fMin: 60, win: 0.009, mul: 1.25, med: 0 },
  high: { lat: 0.06, fMin: 60, win: 0.012, mul: 1.5, med: 2 },
};
export const latencyOf = (q: Quality, sr: number) => Math.round((QUALITY[q] ?? QUALITY.balanced).lat * sr);
const F_MAX = 1200, DEC = 4, HIST = 64, M = 256, SEG = 16, RING = 16384, RM = RING - 1;
export const toMidi = (period: number, sr: number) => 69 + 12 * Math.log2(sr / period / 440);
export const toPeriod = (midi: number, sr: number) => sr / (440 * 2 ** ((midi - 69) / 12));

/** 間引いた信号の正規化相関で、周期と有声/無声を約5msごとに求める */
export class PitchTrack {
  hop: number; private f = [new Biquad(), new Biquad(), new Biquad()]; private buf: Float32Array; private w = 0; private mask: number;
  private x: Float32Array; private e: Float64Array; private r: Float64Array; private lo: number; private hi: number; private cnt = 0;
  /** 検出の履歴。添字は検出の番号 & (HIST-1)。0=無声 */
  per = new Float64Array(HIST); clar = new Float64Array(HIST); idx = -1; private last = 0; private s5 = new Float64Array(5);
  constructor(private sr: number, private q: Tuning) {
    const r = sr / DEC; this.hop = Math.round(sr * 0.005 / DEC) * DEC;
    this.lo = Math.floor(r / F_MAX); this.hi = Math.ceil(r / q.fMin) + 1;
    const n = this.hi + 2 + Math.ceil(Math.max(q.win * r, q.mul * (this.hi + 2))) + 1; let m = 16; while (m < n) m <<= 1;
    this.buf = new Float32Array(m); this.mask = m - 1; this.x = new Float32Array(n); this.e = new Float64Array(n + 1); this.r = new Float64Array(this.hi + 3);
    this.f[0].set('hp', 55, 0.707, 0, sr); this.f[1].set('lp', 1900, 0.54, 0, sr); this.f[2].set('lp', 1900, 1.3, 0, sr);
  }
  private win(t: number) { return Math.ceil(Math.max(this.q.win * this.sr / DEC, this.q.mul * t)); }
  /** 検出の間隔を、今を起点に数え直す */
  align() { this.cnt = 0; }
  /** 検出の結果が指す時刻は、届いた時刻よりこれだけ前(窓の中心) */
  half(period: number) { const t = period / DEC; return (this.win(t) + t) / 2 * DEC; }
  /** 検出を行ったらtrue */
  push(s: number) {
    const y = this.f[2].run(this.f[1].run(this.f[0].run(s, 0), 0), 0);
    if (++this.cnt % DEC) return false;
    this.buf[this.w] = y; this.w = (this.w + 1) & this.mask;
    if (this.cnt < this.hop) return false;
    this.cnt = 0; this.detect(); return true;
  }
  private detect() {
    const { x, e, r, lo, hi, buf, mask } = this, n = x.length, k = ++this.idx & (HIST - 1);
    for (let i = 0; i < n; i++) { const v = x[i] = buf[(this.w - 1 - i) & mask]; e[i + 1] = e[i] + v * v; }
    this.per[k] = 0; this.clar[k] = 0;
    const W0 = this.win(lo); if (e[W0] / W0 < 1e-8) { this.last = 0; return; } // 約-80dB以下は無音とみなす
    let neg = false, top = 0;
    for (let t = 2; t <= hi + 1; t++) {
      const W = this.win(t); let s = 0; for (let j = 0; j < W; j++) s += x[j] * x[j + t];
      const v = r[t] = 2 * s / (e[W] + e[W + t] - e[t] + 1e-12);
      if (v < 0) neg = true; else if (neg && t >= lo && t <= hi && v > top) top = v;
    }
    if (top < (this.last ? 0.55 : 0.72)) { this.last = 0; return; }
    let best = 0, near = 0; neg = false;
    for (let t = 3; t <= hi; t++) {
      if (r[t] < 0) neg = true;
      if (!neg || t < lo || r[t] < r[t - 1] || r[t] < r[t + 1]) continue;
      if (!near && this.last && Math.abs(t / this.last - 1) < 0.1 && r[t] > top * 0.8) near = t;
      if (r[t] >= top * 0.9) { best = t; break; }
    }
    if (!best) { this.last = 0; return; }
    if (near && near < best) best = near; // 直前の周期の倍へ跳んだように見える時は、直前を信じる
    const a = r[best - 1], b = r[best], c = r[best + 1], den = a - 2 * b + c, t = best + (den < 0 ? (a - c) / (2 * den) : 0);
    this.last = t; this.per[k] = t * DEC; this.clar[k] = Math.min(1, b);
  }
  /** i番目の検出の周期。medがあれば前後の中央値(過半数が無声なら0) */
  at(i: number) {
    const d = this.q.med; i = Math.max(Math.min(i, this.idx), Math.max(0, this.idx - HIST + 4)); if (!d || i + d > this.idx || i < d) return this.per[i & (HIST - 1)];
    const s = this.s5; for (let j = 0; j < 5; j++) { const v = this.per[(i - d + j) & (HIST - 1)]; let p = j; while (p > 0 && s[p - 1] > v) { s[p] = s[p - 1]; p--; } s[p] = v; }
    return s[2];
  }
}

/** 入力をためて、有声の区間ごとに周期の印(マーク)を付ける。1つの解析を、複数の声が共用する */
export class VoiceAnalyzer {
  L = new Float32Array(RING); R = new Float32Array(RING); private x = new Float32Array(RING); n = 0;
  pt: PitchTrack; lat: number; /** 左右の違う音が最後に来た時刻 */ stereo = -1e9; /** 最後に音が来た時刻 */ heard = -1e9;
  pos = new Float64Array(M); lag = new Float64Array(M); midi = new Float64Array(M); segOf = new Int32Array(M); marks = 0;
  start = new Float64Array(SEG); end = new Float64Array(SEG); seg = -1; active = false;
  private P = 0; private due = Infinity; private q: Tuning; private score = 0; private bp = new Float64Array(M); private bl = new Float64Array(M); private lp = new Biquad();
  constructor(public sr: number, quality: Quality) { this.q = QUALITY[quality] ?? QUALITY.balanced; this.lat = latencyOf(quality, sr); this.pt = new PitchTrack(sr, this.q); this.lp.set('lp', 4000, 0.707, 0, sr); }
  /** 印より先に要るサンプル数。遅延が許す範囲で、検出の窓の中心が印に来るまで待つ */
  look(P: number) { const R = this.range(P); return R + 2 + Math.max(0, Math.min(this.lat - 2.5 * P - R - 6, this.pt.half(P) + this.q.med * this.pt.hop)); }
  private range(P: number) { return Math.max(3, Math.ceil(P * 0.08)); }
  push(l: number, r: number) {
    const i = this.n++ & RM, m = (l + r) * 0.5; this.L[i] = l; this.R[i] = r; this.x[i] = this.lp.run(m, 0); if (l !== r) this.stereo = this.n; if (l || r) this.heard = this.n;
    const hop = this.pt.push(m);
    if (this.active) { if (hop) this.due = Math.min(this.due, this.n); while (this.active && this.n >= this.due) this.next(); }
    else if (hop) this.begin();
  }
  /** 時刻tの周期。0=無声 */
  private est(t: number) {
    const p = this.pt, now = p.idx; let P = p.per[now & (HIST - 1)] || this.P; if (!P) return 0;
    const i = now - Math.max(0, Math.floor((this.n - (t + p.half(P))) / p.hop)); return p.at(i);
  }
  /** 位置aの前後と、そこからgずれた所との似かた。一番似たずれを小数で返す */
  private match(a: number, g0: number, R: number, T: number, right: number) {
    const x = this.x, st = Math.max(1, Math.floor(T / 100)), from = Math.round(right - T);
    const f = (g: number, s: number) => { let xy = 0, xx = 1e-12, yy = 1e-12; for (let j = from; j < right; j += s) { const u = x[(a + j) & RM], v = x[(a + g + j) & RM]; xy += u * v; xx += u * u; yy += v * v; } return xy / Math.sqrt(xx * yy); };
    let b = g0, bv = -2; const step = R > 12 ? 2 : 1;
    for (let g = g0 - R; g <= g0 + R; g += step) { const v = f(g, st); if (v > bv) { bv = v; b = g; } }
    let c = b, cv = -2, l = -2, r = -2; // 細かく
    for (let g = b - 2; g <= b + 2; g++) { const v = f(g, 1); if (v > cv) { cv = v; c = g; } }
    l = f(c - 1, 1); r = f(c + 1, 1); this.score = cv; const den = l - 2 * cv + r;
    return c + (den < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * den))) : 0);
  }
  private add(pos: number, lag: number) {
    const k = this.marks++, i = k & (M - 1); this.pos[i] = pos; this.lag[i] = lag; this.segOf[i] = this.seg;
    // 音程は、直近の約8msの周期の平均
    let s = 0, c = 0; for (let j = k; j >= 0 && k - j < 32 && this.segOf[j & (M - 1)] === this.seg; j--) { const v = this.lag[j & (M - 1)]; if (Math.abs(v / lag - 1) > 0.03) break; s += v; c++; if (s > this.sr * 0.008) break; }
    this.midi[i] = toMidi(s / c, this.sr);
  }
  private begin() {
    let P = this.pt.per[this.pt.idx & (HIST - 1)]; if (!P) return;
    const now = this.n - 1, t = now - this.look(P); P = this.est(t); if (!P) return;
    const prev = this.seg >= 0 ? this.end[this.seg % SEG] + P * 0.5 : 0, x = this.x; if (t - P < prev) return;
    // 1周期の中で一番力のある所(声門が閉じた直後)を中心にする
    let best = Math.round(t), bv = -1; const h = Math.max(2, Math.round(P / 10));
    for (let c = Math.round(t - P); c <= t; c += Math.max(1, h >> 2)) { let s = 0; for (let j = -h; j <= h; j++) { const v = x[(c + j) & RM]; s += v * v; } if (s > bv) { bv = s; best = c; } }
    // まだ間に合うところまで、さかのぼって印を付ける
    let k = 0, a: number = best, first = P; const floor = Math.max(prev, now - this.lat + P);
    while (k < M / 2) {
      const T = first, R = this.range(T); if (a - T - R < floor) break;
      const g = -this.match(Math.round(a), -Math.round(T), R, T, Math.min(T / 2, now - Math.round(a) - R - 3)); if (this.score < 0.6) break;
      this.bl[k] = g; a -= g; this.bp[k++] = a; first = g;
    }
    this.seg++; this.start[this.seg % SEG] = a; this.end[this.seg % SEG] = Infinity; this.active = true; this.P = P;
    if (k) { this.add(this.bp[k - 1], this.bl[k - 1]); for (let i = k - 2; i >= 0; i--) this.add(this.bp[i], this.bl[i + 1]); this.add(best, this.bl[0]); } else this.add(best, P);
    this.due = 0;
  }
  private next() {
    const i = (this.marks - 1) & (M - 1), last = this.pos[i], P = this.est(last + this.P);
    if (!P) return this.close(last);
    const R = this.range(P), now = this.n - 1, need = last + P + this.look(P) + 1;
    if (now < need) { this.due = Math.ceil(need) + 1; return; }
    const a = Math.round(last), g = this.match(a, Math.round(P), R, P, Math.min(P / 2, now - a - Math.round(P) - R - 2));
    if (this.score < 0.25) return this.close(last);
    this.P = P; this.add(last + g, g); this.due = 0;
  }
  private close(last: number) { this.active = false; this.end[this.seg % SEG] = last; this.due = Infinity; }
}

// 小数位置の読み出し(16点の窓付きsinc)。声質を上げる時は、折り返さないよう帯域を狭めた表を使う
const TAPS = 16, PH = 512, CUT = [1, 0.8, 0.63, 0.5, 0.36, 0.25];
let tables: Float32Array[] | null = null;
function sinc() {
  return tables ??= CUT.map(fc => {
    const t = new Float32Array(TAPS * (PH + 1));
    for (let p = 0; p <= PH; p++) {
      let s = 0;
      for (let j = 0; j < TAPS; j++) { const d = j - 7 - p / PH, u = d / 8, w = Math.abs(u) >= 1 ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u), v = (Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d * fc) / (Math.PI * d * fc)) * w; t[p * TAPS + j] = v; s += v; }
      for (let j = 0; j < TAPS; j++) t[p * TAPS + j] /= s;
    }
    return t;
  });
}
const HN = 1024, HANN = Float32Array.from({ length: HN + 2 }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, i / HN))), POW = HANN.map(Math.sqrt);
const G = 40;

/** 1つの声。解析の印から粒を取り出し、新しい周期で並べ直す。声の無い所は元の音をそのまま通す */
export class PsolaVoice {
  l = 0; r = 0;
  /** 粒ごとに ctl が決める。out=出す音程(MIDI)、beta=声質の倍率、bypass=元の音を通す、fresh=声の出始め */
  out = 60; beta = 1; bypass = false; fresh = true;
  /** 無声音の声質の倍率。1ならそのまま通す */ noise = 1;
  private c = new Float64Array(G); private p = new Float64Array(G); private b = new Float64Array(G); private gl = new Float64Array(G); private gr = new Float64Array(G); private g = new Float64Array(G); private on = new Uint8Array(G); private tab = new Uint8Array(G); private pow = new Uint8Array(G);
  private hiG = 0; private ts = 0; private seg = -1; private done = -1; private live = false; private last = -1e9; private P = 200; private w = 0; private nw = 0; private nt = 0; private sinc = sinc(); private nl = 0; private nr = 0;
  constructor(private a: VoiceAnalyzer, private ctl: (v: PsolaVoice, midi: number, t: number, dt: number) => void) {}
  private grain(ts: number, pos: number, beta: number, l: number, r: number, g: number, pow: number) {
    let i = 0; while (i < G && this.on[i]) i++; if (i === G) return;
    let k = 0; if (beta > 1.02) while (k < CUT.length - 1 && CUT[k] * beta > 1.02) k++;
    this.c[i] = ts; this.p[i] = pos; this.b[i] = beta; this.gl[i] = l; this.gr[i] = r; this.g[i] = g; this.tab[i] = k; this.pow[i] = pow; this.on[i] = 1; if (i >= this.hiG) this.hiG = i + 1;
  }
  /** 印より左に取れる長さの上限(遅延の中に収める) */
  private left(P: number, beta: number) { return Math.max(P * 0.4, Math.min(P / beta, this.a.lat - P * 0.5 - this.a.look(P) - 2)); }
  /** 無音のうちに、粒の並びを今から数え直す */
  align() { this.nt = 0; }
  tick() {
    const a = this.a, o = a.n - 1, s = o - a.lat, sr = a.sr;
    if (!this.live && a.seg > this.done) { // 次の有声区間へ。粒の中心を元の時刻に合わせて始める
      let k = this.done + 1; if (a.seg - k >= SEG - 1) k = a.seg; this.seg = k; this.live = true; this.fresh = true;
      this.ts = Math.max(a.start[k % SEG] + a.lat, o); let m = a.marks - 1; while (m > 0 && a.marks - m < M - 1 && a.pos[(m - 1) & (M - 1)] >= a.start[k % SEG]) m--; this.P = a.lag[m & (M - 1)];
    }
    while (this.live && o >= this.ts - this.left(this.P, this.beta)) {
      const t = this.ts - a.lat, e = a.end[this.seg % SEG];
      if (t > e + sr * 0.006 || (a.seg > this.seg && t >= a.start[(this.seg + 1) % SEG])) { this.live = false; this.done = this.seg; break; }
      let k = a.marks - 1, i = k & (M - 1); while (k > 0 && a.marks - k < M - 1) { const j = (k - 1) & (M - 1); if (Math.abs(a.pos[j] - t) > Math.abs(a.pos[i] - t)) break; k--; i = j; }
      const P = this.P = a.lag[i], dt = Math.max(0, t - this.last) / sr; if (dt > 0.06) this.fresh = true;
      this.ctl(this, a.midi[i], t, dt); this.last = t; this.fresh = false;
      const Ts = Math.max(12, Math.min(sr / 15, toPeriod(this.out, sr))), beta = this.beta = Math.max(0.25, Math.min(4, this.beta)), nx = k + 1 < a.marks && a.segOf[(k + 1) & (M - 1)] === a.segOf[i] ? a.lag[(k + 1) & (M - 1)] : P;
      // 粒の間隔が変わっても声の大きさが揃うように
      this.grain(this.ts, a.pos[i], beta, Math.min(P / beta, Math.max(8, this.ts - o)), nx / beta, Math.min(1.8, (Ts / P * beta) ** (Ts * beta < P ? 0.15 : 0.65)), 0);
      this.ts += Ts;
    }
    const voiced = this.seg >= 0 && !this.bypass && this.live && s >= a.start[this.seg % SEG] && s < a.end[this.seg % SEG], d = 1 / (sr * 0.005);
    this.w = voiced ? Math.min(1, this.w + d) : Math.max(0, this.w - d);
    // 無声音の声質だけを動かす時は、短い粒を等間隔に並べる(音程の無い音なので周期は要らない)
    this.nw = this.noise !== 1 ? Math.min(1, this.nw + d) : Math.max(0, this.nw - d);
    const H = Math.round(sr * 0.0055);
    if (this.noise !== 1 && this.w < 1 && o >= this.nt - H) { if (this.nt < o) this.nt = o + 1; const b = this.noise; this.grain(this.nt, this.nt - a.lat, b, Math.min(H, this.nt - o), H, 1, 1); this.nt += H; }
    this.mix(o, a.n - a.stereo < RING);
    const x = a.L[s & RM], y = a.R[s & RM], nl = x + (this.nl - x) * this.nw, nr = y + (this.nr - y) * this.nw;
    this.l = nl + (this.l - nl) * this.w; this.r = nr + (this.r - nr) * this.w;
  }
  private mix(o: number, st: boolean) {
    const { c, p, b, gl, gr, on, a } = this, A = a.L, B = a.R; let l = 0, r = 0, nl = 0, nr = 0;
    for (let i = 0; i < this.hiG; i++) {
      if (!on[i]) continue;
      const d = o - c[i], u = d < 0 ? 1 + d / gl[i] : 1 - d / gr[i];
      if (u <= 0) { if (d > 0) { on[i] = 0; if (i === this.hiG - 1) this.hiG--; } continue; }
      const pw = this.pow[i], win = pw ? POW : HANN, z = Math.min(1, u) * HN, zi = z | 0, w = (win[zi] + (win[zi + 1] - win[zi]) * (z - zi)) * this.g[i];
      const x = Math.min(p[i] + d * b[i], o - 9), xi = Math.floor(x), t = this.sinc[this.tab[i]], q = Math.round((x - xi) * PH) * TAPS;
      let v = 0, v2 = 0; const from = xi - 7;
      for (let j = 0; j < TAPS; j++) v += A[(from + j) & RM] * t[q + j];
      if (st) for (let j = 0; j < TAPS; j++) v2 += B[(from + j) & RM] * t[q + j]; else v2 = v;
      if (pw) { nl += v * w; nr += v2 * w; } else { l += v * w; r += v2 * w; }
    }
    this.l = l; this.r = r; this.nl = nl; this.nr = nr;
  }
}
