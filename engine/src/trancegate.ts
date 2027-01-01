import { Fx, type Buf, type FxContext } from './fxbase.ts';
import { divisionTicks } from './time.ts';
import type { Params } from './types.ts';

/** パターンの書式: "1,0.5,0" のように、0〜1の音量をカンマで並べる(1〜64個)。"1101 1011" のようなON/OFFだけの書き方も読める */
export function parsePattern(s: string): number[] {
  const v = s.includes(',') || s.includes('.') ? s.split(',').map(Number) : [...s.replace(/\s/g, '')].map(Number), ok = v.slice(0, 64).map(x => (x >= 0 ? Math.min(1, x) : 0));
  return ok.length ? ok : [1];
}
export const formatPattern = (v: number[]) => v.map(x => String(Math.round(Math.min(1, Math.max(0, x)) * 100) / 100)).join(',');
/** ステップ数に合わせた音量の列。足りない分は、くり返しで埋める */
export function patternLevels(p: Params): number[] { const v = parsePattern(String(p.pattern)), n = Number(p.steps); return Array.from({ length: n }, (_, i) => v[i % v.length]); }

const ease = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * u), E = Math.exp(-5), smooth = (u: number) => u * u * (3 - 2 * u);
/** 0→1 の上がり方。downは、残り時間の割合(1→0)から見た下がり方 */
const up = (sh: string, u: number) => sh === 'hard' ? smooth(u) : sh === 'linear' ? u : sh === 'exponential' ? (1 - Math.exp(-5 * u)) / (1 - E) : ease(u);
const down = (sh: string, u: number) => sh === 'exponential' ? (Math.exp(-5 * (1 - u)) - E) / (1 - E) : up(sh, u);
/** どの形でも、これより急には変えない(ms)。0msの指定でクリックノイズを出さないため。指数は出だしが急なので長め */
const least = (sh: string) => sh === 'exponential' ? 1.5 : 0.5;

/** 時刻をステップに直す。swingは2つ目のステップを、長さのその割合だけ遅らせる */
export function stepAt(t: number, len: number, swing: number, offset: number, count: number) {
  const pair = Math.floor(t / (2 * len)), a = pair * 2 * len, m = len * (1 + swing), second = t - a >= m, k = pair * 2 + (second ? 1 : 0);
  return { index: (((k + offset) % count) + count) % count, start: second ? a + m : a, length: second ? len - len * swing : m };
}
/** いま鳴っているステップの番号。画面の表示用 */
export function gateStep(p: Params, tick: number, sec: number): number { return stepAt(p.sync ? tick : sec * Number(p.frequency), p.sync ? divisionTicks(String(p.rate)) : 1, Number(p.swing), Math.round(Number(p.offset)), Number(p.steps)).index; }

/**
 * 曲の位置だけから音量を決めるゲート。途中から再生しても、ループしても、長く鳴らしても同じ場所で開閉する。
 * 立ち上がりと消え際は、どちらも発音区間の中に収める。閉じている間は完全に0。
 * 設定や位置が急に変わった時だけ、直前の音量から3msでつなぐ。
 */
export class TranceGate extends Fx {
  private p: any = null; private lv: number[] = [1]; private d = 1; private changed = false;
  private on = false; private next = NaN; private last = -1; private quiet = true; /** つなぎ: 直前の音量と残り */ private old = 1; private left = 0; private fade: number;
  /** 同期しない時の位相の基準。周期が変わっても位相は跳ばない */ private f0 = 0; private p0 = 0; private fq = 0;
  // いまのステップ。a〜b は時刻、残りはサンプル数と音量
  private a = 0; private b = 0; private tps = 1; private open = 0; private A = 0; private R = 0; private L = 1; private P = 0; private X = 0; private pump = false;
  constructor(sr: number) { super(sr); this.fade = Math.max(1, Math.round(sr * 0.003)); }
  set(p: any) {
    const q = this.p; if (q) { let same = true; for (const k in p) if (p[k] !== q[k]) { same = false; break; } if (same) return; this.changed = true; }
    if (!q || q.pattern !== p.pattern || q.steps !== p.steps) this.lv = patternLevels(p);
    this.d = p.depth; if (q) Object.assign(q, p); else this.p = { ...p };
  }
  private locate(t: number, len: number) {
    const p = this.p, N = this.lv.length, { index: j, start, length } = stepAt(t, len, p.swing, Math.round(p.offset), N), sh = p.shape, size = length / this.tps, ms = this.sr / 1000, lo = least(sh) * ms, hard = sh === 'hard' ? 3 : 1;
    const joined = p.gate_length >= 0.9999, L = this.lv[j], P = joined ? this.lv[(j + N - 1) % N] : 0, X = joined ? this.lv[(j + 1) % N] : 0;
    this.a = start; this.b = start + length; this.open = joined ? size : size * p.gate_length; this.L = L; this.pump = sh === 'pump'; let A = Math.max(lo, p.attack * ms / hard), R = Math.max(lo, p.release * ms / hard), C = 0;
    if (this.pump) { C = joined && X > 0 ? 0 : lo; this.P = P; this.X = C; } // 頭でへこんで戻る。次が休みの時だけ、終わりで閉じる
    else { this.P = P; this.X = X; if (P >= L) A = 0; if (X >= L) R = 0; }
    const sum = A + R + C; if (sum > this.open) { const k = this.open / sum; A *= k; R *= k; if (this.pump) this.X = C * k; } // 発音区間に収まらない時は、比率を保って縮める
    this.A = A; this.R = R;
  }
  private env(s: number): number {
    const { L, P, A, R, open } = this, sh = this.p.shape as string; if (L <= 0 && this.pump) return 0; if (s >= open) return this.pump ? 0 : this.X;
    if (this.pump) { const C = this.X, e = s < A ? P * (1 - smooth(s / A)) : s < A + R ? L * smooth((s - A) / R) : L; return C > 0 && open - s < C ? e * smooth((open - s) / C) : e; }
    let e = L; if (A > 0 && s < A) e = P + (L - P) * up(sh, s / A); if (R > 0 && open - s < R) e = Math.min(e, this.X + (L - this.X) * down(sh, (open - s) / R)); return e;
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const p = this.p, on = c.playing, f = c.frame ?? c.tick / c.ticksPerSample, first = this.last < 0, jump = on !== this.on || (on && Math.abs(f - this.next) > 0.5), free = !p.sync, tps = free ? p.frequency / this.sr : c.ticksPerSample;
    let join = !first && (this.changed || jump || (on && !free && Math.abs(tps - this.tps) > tps * 1e-9)); if (on && !this.on && this.quiet) join = false; // 静かな所から再生を始める時は、最初の1サンプルから門に従う
    this.changed = false;
    if (on && free) { if (jump || first || !this.fq) { this.p0 = f * tps; this.f0 = f; } else if (this.fq !== tps) { this.p0 += (f - this.f0) * this.fq; this.f0 = f; } this.fq = tps; } else this.fq = 0;
    this.tps = tps; this.a = this.b = 0;
    const len = free ? 1 : divisionTicks(p.rate), t0 = (free ? this.p0 + (f - this.f0) * tps : c.tick) + tps / 2; // 半サンプルずらし、丸めで前のステップに入らないようにする
    if (!on) { let m = 0; for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(L[i]), Math.abs(R[i])); this.quiet = m < 1e-5; }
    if (join) { this.old = this.last; this.left = this.fade - 1; } else if (first || jump) this.left = 0;
    for (let i = 0; i < n; i++) {
      let g = 1;
      if (on) { const t = t0 + i * tps; if (!(t >= this.a && t < this.b)) this.locate(t, len); g = 1 - this.d * (1 - this.env((t - this.a) / tps)); }
      if (this.left > 0) g += (this.old - g) * (this.left-- / this.fade);
      this.last = g; L[i] *= g; R[i] *= g;
    }
    this.on = on; this.next = f + n;
  }
}

/** パターン1周分の音量の動きを、count個の点で返す。実際のゲートと同じ計算で、画面の見本に使う。並びはパターンの1番目から */
export function gatePreview(p: Params, bpm: number, count: number): Float32Array {
  const N = Number(p.steps), off = ((Math.round(Number(p.offset)) % N) + N) % N, len = p.sync ? divisionTicks(String(p.rate)) : 1, per = p.sync ? bpm * 16 : Number(p.frequency), sr = count / (N * len / per), g = new TranceGate(sr), L = new Float32Array(count).fill(1), R = new Float32Array(count);
  g.set(p); const start = ((N - off) % N) * len; g.process(L, R, count, { bpm, playing: true, tick: start, ticksPerSample: N * len / count, frame: start / (N * len / count) }); return L;
}
