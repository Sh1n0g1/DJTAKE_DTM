import { hermite } from '../dsp.ts';
import { Fx, type FxContext } from '../fxbase.ts';

/** 種と位置から決まる0〜1の乱数。Rand を位置ごとに作ると割り当てが起きるので、同じ性質のものを関数で持つ */
export function rnd(seed: number, at: number, k = 0) {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((at + 0x7f4a7c15) | 0, 0xc2b2ae35) ^ Math.imul(k + 1, 0x27d4eb2f);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
/** 壊れた値や極端な値を中に入れない。フィルターにNaNが残ると戻らないため */
export const fin = (x: number) => (Math.abs(x) < 1e3 ? x : x > 0 ? 1e3 : x < 0 ? -1e3 : 0);
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
/** 0〜1の直線を、両端のなめらかな形にする */
export const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** 直前の音の録音テープ。位置は書いた数で数えた通し番号で指す */
export class Tape {
  l: Float32Array; r: Float32Array; mask: number;
  /** 次に書く番号 */ w = 0; /** これより前は無音とみなす */ from = 0; /** 最後に再生位置が跳んだ所 */ cut = 0;
  private bl = 0; private bn = 1; private hl = 0; private hr = 0;
  constructor(size: number) { let n = 16; while (n < size + 8) n <<= 1; this.l = new Float32Array(n); this.r = new Float32Array(n); this.mask = n - 1; }
  /** 足りない時だけ、中身を残して広げる(長さやテンポを変えた直後だけ起きる) */
  need(size: number) {
    if (this.mask + 1 >= size + 8) return;
    const n = new Tape(size);
    for (let i = Math.max(this.from, this.w - this.mask - 1); i < this.w; i++) { n.l[i & n.mask] = this.l[i & this.mask]; n.r[i & n.mask] = this.r[i & this.mask]; }
    this.l = n.l; this.r = n.r; this.mask = n.mask;
  }
  push(a: number, b: number) {
    if (this.bl > 0) { const x = this.bl-- / this.bn; a += (this.hl - a) * x; b += (this.hr - b) * x; }
    this.l[this.w & this.mask] = a; this.r[this.w & this.mask] = b; this.w++;
  }
  /** ここまでの音を無かったことにする */
  forget() { this.from = this.cut = this.w; }
  /** 次に書く音を、直前の音からn個でつなぐ。継ぎ目をまたいで読んでも段差が出ない */
  splice(n: number) { this.hl = this.get(this.l, this.w - 1); this.hr = this.get(this.r, this.w - 1); this.bl = this.bn = n; }
  get(b: Float32Array, i: number) { return i < this.from || i >= this.w || i < this.w - this.mask - 1 ? 0 : b[i & this.mask]; }
  read(b: Float32Array, p: number) {
    const i = Math.floor(p), f = p - i;
    return f < 1e-9 ? this.get(b, i) : hermite(this.get(b, i - 1), this.get(b, i), this.get(b, i + 1), this.get(b, i + 2), f);
  }
}

/** 拍の升目。idx=何番目の升か、s=升の頭から何サンプル目か。位置だけで決まる */
export class Grid {
  idx = -1; s = 0; len = 0;
  /** 升の頭に来た時と、位置が跳んだ時に true */
  step(tick: number, len: number, tps: number, jump: boolean) {
    const k = Math.floor((tick + 1e-6) / len);
    if (k === this.idx && len === this.len && !jump) { this.s++; return false; }
    this.idx = k; this.len = len; this.s = Math.max(0, Math.floor((tick - k * len) / tps + 1e-4)); return true;
  }
}

/** 再生位置に合わせて動くエフェクトの土台。停止中は素通し */
export abstract class Synced extends Fx {
  /** 効果のかかり具合。入り切りと再生の終わりを5msでつなぐ */ protected w = 0;
  protected jump = false; private run = false; private next = 0; private tps = 0; private len = 0;
  private ol = 0; private or = 0; private dl = 0; private dr = 0; private pend = false; private fresh = false;
  protected fade: number; private dk: number;
  constructor(sr: number, protected tape = new Tape(16)) { super(sr); this.fade = Math.round(sr * 0.005); this.dk = Math.exp(-1 / (sr * 0.002)); }
  /** ブロックの頭で呼ぶ。再生の始まりと、位置の跳びを見つける */
  protected sync(c: FxContext, n: number) {
    this.jump = false;
    if (c.playing) {
      if (!this.run) { this.tape.forget(); this.jump = this.fresh = true; }
      // 前へ跳んだ時は、手前の音が無いのと同じ。後ろへ跳ぶのはループなので、直前まで鳴っていた音を使い続ける
      else if (Math.abs(c.tick - this.next) > this.len * Math.max(this.tps, c.ticksPerSample) + 1e-3) { if (c.tick > this.next) this.tape.forget(); this.tape.cut = this.tape.w; this.jump = this.pend = true; }
    }
    this.run = c.playing; this.tps = c.ticksPerSample; this.len = n; this.next = c.tick + n * c.ticksPerSample;
  }
  protected blend(on: boolean) {
    if (this.fresh) { this.fresh = false; const w = on ? 1 : 0; if (w !== this.w) { this.w = w; this.pend = true; } return w; } // 始まりはつながない。クリップのエフェクトは起きる時刻が決まっていないので、つなぐと音が変わる
    this.w = clamp(this.w + (on ? 1 : -1) / this.fade, 0, 1); return this.w;
  }
  /** つなぐ相手の音がもう無い時に、すぐ素通しへ戻す(段差は out がならす) */
  protected snap() { if (this.w > 0) { this.w = 0; this.pend = true; } }
  /** 位置が跳んだ時の段差を、数msで消える差として足してならす */
  protected out(L: Float32Array, R: Float32Array, i: number, a: number, b: number) {
    if (this.pend) { this.dl = this.ol - a; this.dr = this.or - b; this.pend = false; }
    if (this.dl || this.dr) { a += this.dl; b += this.dr; this.dl *= this.dk; this.dr *= this.dk; if (Math.abs(this.dl) + Math.abs(this.dr) < 1e-6) this.dl = this.dr = 0; }
    L[i] = this.ol = a; R[i] = this.or = b;
  }
}
