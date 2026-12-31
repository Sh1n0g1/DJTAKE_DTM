/** 第30章の音源パック。定義は shared/instruments.json (録音音源は導入時に作る内部ゾーン表)。 */
import raw from '../../shared/instruments.json';
import { ADSR, Biquad, Rand, SVF, fft, hermite } from './dsp.ts';
import { FxUnit, type FxContext } from './effects.ts';
import { Base, type Instrument } from './instruments.ts';
import { dbToGain, midiToFreq } from './music.ts';
import type { ParamDef } from './spec.ts';
import type { Asset, PadSample, PackInstrument, ParamValue, Params, Project } from './types.ts';

type Buf = Float32Array;
export interface PackPad { id: string; name: string; name_ja: string; note: number; chokes?: string[]; patch?: any }
export interface PackZone {
  file: string; pad?: string; key_low: number; key_high: number; vel_low: number; vel_high: number; root: number; tune: number; gain: number; pan: number; key_track: boolean;
  rand_low: number; rand_high: number; seq: number; seq_len: number; start: number; end: number; loop: boolean; loop_start: number; loop_end: number; loop_xfade?: number; loop_corr?: number; veltrack: number; attack_ms?: number; release_ms: number; cutoff: number; resonance: number;
}
export interface PackDef {
  id: string; name: string; name_ja: string; category: string; tags: string[]; kind: 'synth' | 'kit' | 'sampled'; playable: 'keys' | 'pads'; version: string;
  patch: any; params: Record<string, ParamDef & { bind: { to: string; mode: 'set' | 'lin' | 'oct'; k: number }[]; steps?: number[] }>; macros: string[]; pads?: PackPad[];
  zones?: PackZone[]; files?: Record<string, { frames: number }>;
}
export const packs = raw as unknown as Record<string, PackDef>;
/** サンプルが不要で、最初から鳴らせる定義 */
export const builtinDefinitions = () => new Map(Object.entries(packs).filter(([, d]) => d.kind !== 'sampled'));
export const packAssetKey = (id: string, file: string) => `pack:${id}/${file}`;

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
/** パラメータを定義のbindに従ってpatchへ反映する */
export function resolvePatch(def: PackDef, params: Params) {
  const p = clone(def.patch), pads = Object.fromEntries((def.pads ?? []).filter(x => x.patch).map(x => [x.id, clone(x.patch)])), fx = Object.fromEntries((p.fx ?? []).map((f: any) => [f.id, f]));
  // 絶対値の指定を先に、相対的な変化(マクロ)を後に適用する
  for (const pass of [0, 1]) for (const [k, d] of Object.entries(def.params)) {
    const x = params[k] ?? d.default;
    for (const b of d.bind) if ((b.mode === 'set') === (pass === 0)) {
      const path = b.to.split('.'), roots = path[0] === 'pads' ? Object.values(pads) : path[0] === 'fx' ? [fx] : [p], q = path[0] === 'pads' || path[0] === 'fx' ? path.slice(1) : path;
      for (const root of roots) {
        let o: any = root; for (let i = 0; i < q.length - 1; i++) o = o?.[q[i]] ?? (o ? (o[q[i]] = {}) : undefined);
        if (!o) continue;
        const n = q[q.length - 1], tgt = path[0] === 'fx' && n !== 'send' ? (o.params ??= {}) : o, dv = Number(x) - Number(d.default);
        if (b.mode === 'set') tgt[n] = x;
        else if (b.mode === 'lin') tgt[n] = (tgt[n] ?? 0) + b.k * dv;
        else if (tgt[n] !== undefined) tgt[n] *= 2 ** (b.k * dv);
      }
    }
  }
  return { ...p, fx: p.fx ?? [], pads };
}

// ---- 帯域制限ウェーブテーブル(1/3オクターブごと) ----
const TN = 4096;
let tables: { saw: Buf[]; tri: Buf[] } | null = null;
function wavetables() {
  if (tables) return tables;
  const make = (amp: (h: number) => number, cos: boolean) => Array.from({ length: 28 }, (_, i) => {
    const H = Math.floor(2 ** (i / 3)), re = new Float64Array(TN), im = new Float64Array(TN);
    for (let h = 1; h <= H; h++) { const a = amp(h); if (cos) { re[h] += a / 2; re[TN - h] += a / 2; } else { im[h] += a / 2; im[TN - h] -= a / 2; } }
    fft(re, im); const t = new Float32Array(TN + 1); for (let k = 0; k < TN; k++) t[k] = re[k]; t[TN] = t[0]; return t;
  });
  // 順方向FFTを使うのでsinの符号は sin(+) になる
  return tables = { saw: make(h => -2 / (Math.PI * h), false), tri: make(h => (h & 1 ? 8 / (Math.PI * h) ** 2 : 0), true) };
}
const tableFor = (dt: number) => Math.max(0, Math.min(27, Math.floor(3 * Math.log2(0.46 / dt))));
const look = (t: Buf, p: number) => { const x = p * TN, i = x | 0, f = x - i; return t[i] + (t[i + 1] - t[i]) * f; };
const wrap = (x: number) => x - Math.floor(x);

/** 4倍オーバーサンプリングの波形整形 */
class Shaper4 {
  private up: Biquad[]; private dn: Biquad[];
  constructor(sr: number) { const q = [0.5098, 0.6013, 0.9, 2.5629], f = () => q.map(x => { const b = new Biquad(); b.set('lp', sr * 0.4, x, 0, sr * 4); return b; }); this.up = f(); this.dn = f(); }
  run(x: number, ch: number, g: number) {
    let y = 0;
    for (let k = 0; k < 4; k++) { let u = k ? 0 : x * 4; for (const b of this.up) u = b.run(u, ch); u = Math.tanh(u * g); for (const b of this.dn) u = b.run(u, ch); y = u; }
    return y;
  }
}

/** 空間系。sendを持つものは原音を残して足し、それ以外は直列に通す。 */
class FxRack {
  private units = new Map<string, FxUnit>(); private list: any[] = []; private tl = new Float32Array(128); private tr = new Float32Array(128); private idle = 1e9;
  constructor(private sr: number) {}
  set(list: any[], dry: boolean) {
    this.list = dry ? [] : list;
    for (const f of list) { let u = this.units.get(f.id); if (!u) this.units.set(f.id, u = new FxUnit(f.type, this.sr)); u.setParams(f.params ?? {}); f.unit = u; f.g = f.send; }
  }
  reset() { this.units.clear(); const l = this.list; this.list = []; this.idle = 1e9; if (l.length) this.set(l, false); }
  process(L: Buf, R: Buf, a: number, b: number, c: FxContext) {
    const n = b - a; if (n <= 0 || !this.list.length) return;
    let pk = 0; for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
    const cx = { ...c, tick: c.tick + a * c.ticksPerSample }, l = L.subarray(a, b), r = R.subarray(a, b), tl = this.tl.subarray(0, n), tr = this.tr.subarray(0, n);
    this.idle = pk > 1e-6 ? 0 : this.idle + n;
    if (this.idle > this.sr * 12) return; // 残響が消えたら休む
    for (const f of this.list) {
      const u: FxUnit = f.unit;
      if (f.send === undefined) { u.process(l, r, n, cx); continue; }
      if (f.send <= 0) continue;
      tl.set(l); tr.set(r); u.process(tl, tr, n, cx);
      for (let i = 0; i < n; i++) { l[i] += tl[i] * f.send; r[i] += tr[i] * f.send; }
    }
  }
}

const WAVE: Record<string, number> = { sine: 0, pulse: 1, saw: 2, tri: 3 };
const V0 = { layers: [], unison: 1, detune: 0, spread: 0, center: 1, a: 2, d: 200, s: 0.5, r: 60, lp0: 0, lp1: 0, lp_ms: 0, res: 0.7, hp: 0, vel_bright: 0, vel_fm: 0, vel_sens: 0.75, vib: 0, vib_rate: 5.5, vib_delay: 0, drift: 0, penv: 0, penv_ms: 50,
  fm_ratio: 0, fm0: 0, fm1: 0, fm_ms: 100, click: 0, click_freq: 1000, click_ms: 8, noise: 0, noise_mode: 'hp', noise_freq: 5000, noise_to: 0, noise_ms: 500, noise_q: 0.8, noise_d: 100, burst: 1, burst_ms: 11, glitch: 0, glitch_ms: 30, gate: 0, gate_ms: 25, sub: 0, note: 0, mono: false, glide: 0, gain: -10 };
const B0 = { drive: 0, bits: 24, crush: 48000, pre_hp: 0, post_hp: 0, tone: 0, level: 1 };
interface PV { id: number; pitch: number; cur: number; env: ADSR; age: number; vel: number; t: number; ph: Float64Array; ps: number; det: number[]; drift: number[]; f: SVF[]; nf: SVF; rnd: Rand; note: number; gl: number; gate: number; ck: number }

/** 電子音源1音色ぶん(ドラムでは1パッドぶん) */
export class PackSynth extends Base<PV> {
  private v: any = V0; private b: any = B0; private seed = 0; private l = new Float32Array(128); private r = new Float32Array(128); private s = new Float32Array(128);
  private shaper: Shaper4; private f = [new Biquad(), new Biquad(), new Biquad()]; private hold = [0, 0]; private hc = 1; private driveNow = -1; private quiet = 1e9; oneShot = false;
  constructor(sr: number) { super(sr); wavetables(); this.shaper = new Shaper4(sr); }
  configure(patch: any, seed: number) {
    this.v = { ...V0, ...patch.v }; this.b = { ...B0, ...patch.b }; this.seed = seed | 0;
    this.v.layers = this.v.layers.map((l: any) => ({ semi: 0, level: 1, pw: 0.5, decay: 0, ...l, w: WAVE[l.wave] }));
    this.p = { mono: this.v.mono, portamento: this.v.glide }; this.chase = this.v.s > 0;
    for (const v of this.voices) v.env.set(this.v.a, this.v.d, this.v.s, this.v.r);
    const b = this.b; if (b.pre_hp) this.f[0].set('hp', b.pre_hp, 0.707, 0, this.sr); if (b.post_hp) this.f[1].set('hp', b.post_hp, 0.707, 0, this.sr); if (b.tone) this.f[2].set('lp', b.tone, 0.707, 0, this.sr);
  }
  protected max() { return 24; }
  protected start(id: number, pitch: number, vel: number, seed: number): PV {
    const V = this.v, rnd = new Rand((Math.imul((seed + 1) ^ Math.imul(this.seed + 7, 0x45d9f3b), 0x9e3779b1) ^ (pitch * 7919)) | 1), U = Math.round(V.unison);
    for (let i = 0; i < 4; i++) rnd.next();
    const ph = new Float64Array(9 * 5), env = new ADSR(this.sr); env.set(V.a, V.d, V.s, V.r);
    if (U > 1) for (let i = 0; i < ph.length; i++) ph[i] = rnd.next();
    return { id, pitch, cur: pitch, env, age: 0, vel: vel / 127, t: 0, ph, ps: 0, det: [], drift: Array.from({ length: U }, () => rnd.next()), f: [new SVF(), new SVF(), new SVF(), new SVF()], nf: new SVF(), rnd, note: V.note, gl: 0, gate: 1, ck: 0 };
  }
  noteOff(id: number) { if (!this.oneShot) super.noteOff(id); }
  /** 鳴っていた音を止めたかどうかを返す */
  choke(ms: number) { let hit = false; for (const v of this.voices) if (v.env.stage) { hit = true; v.env.set(0, 1, 0, ms); v.env.off(); } return hit; }
  get active() { return this.voices.some(v => v.env.stage); }
  render(L: Buf, R: Buf, from: number, to: number) {
    const V = this.v, B = this.b, sr = this.sr, n = to - from, { l, r, s } = this; if (n <= 0) return;
    const on = this.active; if (!on) { this.quiet += n; if (this.quiet > sr * 0.2) return; } else this.quiet = 0;
    l.fill(0, 0, n); r.fill(0, 0, n); s.fill(0, 0, n);
    const U = Math.round(V.unison), T = wavetables(), gl = this.glide(), pl: number[] = [], pr: number[] = [], lv: number[] = []; let e2 = 0;
    for (let u = 0; u < U; u++) {
      const x = U === 1 ? 0 : u / (U - 1) * 2 - 1, core = U > 1 && u === (U - 1) / 2, a = (x * V.spread + 1) * Math.PI / 4, g = core ? V.center : 1;
      e2 += g * g; lv.push(g); pl.push(Math.cos(a) * Math.SQRT2); pr.push(Math.sin(a) * Math.SQRT2);
    }
    const norm = 1 / Math.sqrt(Math.max(1e-6, e2)), gain = dbToGain(V.gain) * this.expr;
    for (const v of this.voices) {
      const vg = 1 - V.vel_sens + V.vel_sens * v.vel ** 1.5, inc = new Float64Array(U), det = Array.from({ length: U }, (_, u) => 2 ** ((U === 1 ? 0 : u / (U - 1) * 2 - 1) * V.detune / 1200));
      let pit = 0, f0 = 0, fmI = 0;
      const ld = V.layers.map((x: any) => (x.decay > 0 ? Math.exp(-6.9 * v.t / (x.decay * sr / 1000)) : 1)), lk = V.layers.map((x: any) => (x.decay > 0 ? Math.exp(-6.9 / (x.decay * sr / 1000)) : 1)), lr = V.layers.map((x: any) => 2 ** (x.semi / 12)), lt: number[] = V.layers.map(() => 0);
      const ck = Math.exp(-6.9 / (V.click_ms * sr / 1000)); let ce = Math.exp(-6.9 * v.t / (V.click_ms * sr / 1000));
      const nk = Math.exp(-6.9 / (V.noise_d * sr / 1000)); let ne = Math.exp(-6.9 * Math.max(0, v.t - (V.burst - 1) * V.burst_ms * sr / 1000) / (V.noise_d * sr / 1000));
      const lpOn = V.lp0 > 0 || V.lp1 > 0;
      for (let i = 0; i < n; i++) {
        if (!v.env.stage) break;
        const ms = v.t * 1000 / sr;
        if ((i & 15) === 0) {
          if (V.glitch > 0 || V.gate > 0) { // 段の番号だけで決まる乱数なので、再生位置によらず同じ結果になる
            const step = Math.floor(ms / V.glitch_ms), h = new Rand((Math.imul(step + 1, 0x9e3779b1) ^ Math.imul(this.seed + 3, 0x45d9f3b) ^ (v.pitch * 131)) | 1); h.next(); h.next();
            v.gl = step === 0 ? 0 : Math.round(h.bi() * V.glitch); v.gate = Math.floor(ms / V.gate_ms) & 1 ? 1 - V.gate : 1;
          }
          const vib = Math.max(0, Math.min(1, (ms - V.vib_delay) / 120)) * V.vib + this.mod * 0.5, pe = ms < V.penv_ms ? V.penv * (1 - ms / V.penv_ms) ** 2 : 0;
          pit = (V.note > 0 ? V.note : v.cur) + this.bend + v.gl + pe + (vib ? Math.sin(2 * Math.PI * V.vib_rate * ms / 1000) * vib : 0);
          f0 = Math.min(0.45, midiToFreq(pit) / sr);
          for (let u = 0; u < U; u++) inc[u] = f0 * det[u] * (V.drift ? 2 ** (Math.sin(2 * Math.PI * (v.drift[u] + ms * (0.00021 + 0.00009 * u))) * V.drift / 12) : 1);
          for (let k = 0; k < lr.length; k++) lt[k] = tableFor(f0 * lr[k]);
          if (V.fm_ratio > 0) { const w = V.fm1 + (V.fm0 - V.fm1) * Math.exp(-4.6 * ms / V.fm_ms), room = 0.45 / Math.max(1e-6, f0) - 1; fmI = Math.min(w * (1 - V.vel_fm + V.vel_fm * 1.4 * v.vel), Math.max(0, room / V.fm_ratio - 1)); }
          if (lpOn) { const q = V.lp_ms > 0 ? Math.min(1, ms / V.lp_ms) : 1, fc = V.lp0 * (V.lp1 / V.lp0) ** q * 2 ** (V.vel_bright * (v.vel - 0.7) + this.bright); v.f[0].set(Math.min(20000, fc), V.res, sr); v.f[1].set(Math.min(20000, fc), V.res, sr); }
          if (V.hp) { v.f[2].set(V.hp, 0.7, sr); v.f[3].set(V.hp, 0.7, sr); }
          if (V.noise) v.nf.set(V.noise_to ? V.noise_freq * (V.noise_to / V.noise_freq) ** Math.min(1, ms / V.noise_ms) : V.noise_freq, V.noise_q, sr);
        }
        v.cur += (v.pitch - v.cur) * gl;
        let a = 0, b = 0;
        for (let u = 0; u < U; u++) {
          let x = 0;
          for (let k = 0; k < lr.length; k++) {
            const y = V.layers[k], j = u * 5 + k, p = v.ph[j] = wrap(v.ph[j] + inc[u] * lr[k]); let o;
            if (y.w === 0) { let q = p; if (k === 0 && fmI > 0) q += Math.sin(2 * Math.PI * wrap(p * V.fm_ratio)) * fmI / (2 * Math.PI); o = Math.sin(2 * Math.PI * q); }
            else if (y.w === 1) { const t = T.saw[lt[k]]; o = look(t, wrap(p + y.pw)) - look(t, p); }
            else o = look(y.w === 2 ? T.saw[lt[k]] : T.tri[lt[k]], p);
            x += o * y.level * ld[k];
          }
          x *= lv[u]; a += x * pl[u]; b += x * pr[u];
        }
        for (let k = 0; k < ld.length; k++) ld[k] *= lk[k];
        a *= norm; b *= norm;
        if (V.click && ce > 1e-4) { v.ck += V.click_freq / sr; const c = (Math.sin(2 * Math.PI * v.ck) * 0.7 + v.rnd.bi() * 0.3) * ce * V.click; ce *= ck; a += c; b += c; }
        if (V.noise) {
          let g = ne; const bt = V.burst_ms;
          if (V.burst > 1 && ms < (V.burst - 1) * bt) g = Math.exp(-(ms % bt) / bt * 4); else ne *= nk;
          const x = v.nf.run(v.rnd.bi(), V.noise_mode === 'hp' ? 1 : 2) * g * V.noise; a += x; b += x;
        }
        if (lpOn) { a = v.f[0].run(a, 0); b = v.f[1].run(b, 0); }
        if (V.hp) { a = v.f[2].run(a, 1); b = v.f[3].run(b, 1); }
        const g = v.env.next() * vg * gain * v.gate;
        l[i] += a * g; r[i] += b * g;
        if (V.sub) { v.ps = wrap(v.ps + f0); s[i] += Math.sin(2 * Math.PI * v.ps) * V.sub * v.env.level * vg * gain; }
        v.t++;
      }
    }
    if (B.pre_hp) for (let i = 0; i < n; i++) { l[i] = this.f[0].run(l[i], 0); r[i] = this.f[0].run(r[i], 1); }
    if (B.bits < 23.5 || B.crush < 47000) {
      const q = 2 ** (B.bits - 1), st = Math.min(1, B.crush / sr);
      for (let i = 0; i < n; i++) { this.hc += st; if (this.hc >= 1) { this.hc -= 1; this.hold[0] = B.bits < 23.5 ? Math.round(l[i] * q) / q : l[i]; this.hold[1] = B.bits < 23.5 ? Math.round(r[i] * q) / q : r[i]; } l[i] = this.hold[0]; r[i] = this.hold[1]; }
    }
    if (B.drive > 0.05) {
      // 小信号の音量をほぼ保つため、ドライブの増加分を平方根ぶんだけ戻す
      const g = dbToGain(B.drive), o = 1 / Math.sqrt(g); if (this.driveNow < 0) this.driveNow = g; const d = (g - this.driveNow) / n;
      for (let i = 0; i < n; i++) { this.driveNow += d; l[i] = this.shaper.run(l[i], 0, this.driveNow) * o; r[i] = this.shaper.run(r[i], 1, this.driveNow) * o; }
      this.driveNow = g;
    }
    if (B.post_hp) for (let i = 0; i < n; i++) { l[i] = this.f[1].run(l[i], 0); r[i] = this.f[1].run(r[i], 1); }
    if (B.tone) for (let i = 0; i < n; i++) { l[i] = this.f[2].run(l[i], 0); r[i] = this.f[2].run(r[i], 1); }
    for (let i = 0; i < n; i++) { L[from + i] += l[i] * B.level + s[i]; R[from + i] += r[i] * B.level + s[i]; }
  }
}

/** 録音1つの再生。実録音源と差し替えパッドで共用する。 */
class SampleVoice {
  pos: number; env: ADSR; oneShot = false; bend = 0; private f = [new SVF(), new SVF()];
  constructor(private sr: number, public id: number, public pitch: number, public pad: string, private a: Asset, private z: { start: number; end: number; loop: boolean; loop_start: number; loop_end: number; loop_xfade?: number; loop_corr?: number }, private rate: number, private gl: number, private gr: number, private cut: number, private q: number, releaseMs: number, maxMs: number, attackMs = 0) {
    this.pos = z.start; this.env = new ADSR(sr); this.env.set(attackMs, maxMs > 0 ? maxMs : 1, maxMs > 0 ? 0 : 1, releaseMs); this.env.on();
    if (cut) for (const f of this.f) f.set(cut, q, sr);
  }
  stop(ms?: number) { if (ms !== undefined) this.env.set(0, 1, 1, ms); this.env.off(); }
  /** ex は音量(エクスプレッション)の、1サンプルごとの倍率 */
  render(L: Buf, R: Buf, from: number, to: number, ex: Buf) {
    const l = this.a.channels[0], r = this.a.channels[1] ?? l, z = this.z, E = Math.min(z.end || this.a.length, this.a.length), k = this.rate * (this.bend ? 2 ** (this.bend / 12) : 1) * 48000 / this.sr, ll = z.loop_end - z.loop_start, X = z.loop && ll > 8 ? Math.min(z.loop_xfade ?? 0, z.loop_start, ll) : 0, xa = z.loop_end - X, rho = 2 * (z.loop_corr ?? 0);
    for (let i = from; i < to && this.env.stage; i++) {
      if (z.loop && ll > 8) { if (this.pos >= z.loop_end) this.pos -= ll; } else if (this.pos >= E - 1) { this.env.kill(); break; }
      const x = this.pos, j = Math.floor(x), t = x - j;
      let a = t === 0 ? l[j] : hermite(l[j - 1] ?? 0, l[j], l[j + 1] ?? 0, l[j + 2] ?? 0, t), b = t === 0 ? r[j] : hermite(r[j - 1] ?? 0, r[j], r[j + 1] ?? 0, r[j + 2] ?? 0, t);
      // ループの継ぎ目: 終わりの手前から、ループの始まりの手前の音へ少しずつ入れ替える。2つの音の似かた(相関)で割り、重なりの音量を保つ
      if (X && x > xa) {
        const w = (x - xa) / X, y = x - ll, m = Math.floor(y), u = y - m, h = 1 / Math.sqrt(1 - (2 - rho) * w * (1 - w)), p = (1 - w) * h, q = w * h;
        a = a * p + hermite(l[m - 1] ?? 0, l[m], l[m + 1] ?? 0, l[m + 2] ?? 0, u) * q; b = b * p + hermite(r[m - 1] ?? 0, r[m], r[m + 1] ?? 0, r[m + 2] ?? 0, u) * q;
      }
      if (this.cut) { a = this.f[0].run(a, 0); b = this.f[1].run(b, 0); }
      const g = this.env.next() * (z.loop ? 1 : Math.min(1, (E - 1 - x) / (96 * k)));
      L[i] += a * g * ex[i] * this.gl; R[i] += b * g * ex[i] * this.gr; this.pos += k;
    }
  }
}

/** 鍵盤・パッド・実録・合成をまとめる、トラック1本ぶんの音源 */
export class PackInst implements Instrument {
  watch: ((e: { t: 'voice'; pitch: number; vel: number; pad: string; source: string; layer: number } | { t: 'choke'; pad: string; by: string }) => void) | null = null;
  chase = false; padOut: Map<string, [Buf, Buf]> = new Map();
  private synth: PackSynth | null = null; private pads = new Map<string, PackSynth>(); private byNote = new Map<number, PackPad>(); private samples: SampleVoice[] = []; private rack: FxRack;
  private s: any = {}; private rep: Record<string, PadSample> = {}; private params: Params = {}; private seed = 0; private dry = false; private rr = new Map<string, number>(); private tl = new Float32Array(128); private tr = new Float32Array(128); private bend = 0; private expr = 1; private exNow = 1; private ex = new Float32Array(128);
  constructor(private sr: number, public def: PackDef, private assets: Map<string, Asset>, private missing: (k: string) => void) {
    this.rack = new FxRack(sr);
    for (const p of def.pads ?? []) { this.byNote.set(p.note, p); if (p.patch) { const x = new PackSynth(sr); x.oneShot = true; this.pads.set(p.id, x); } }
    if (def.kind === 'synth') this.synth = new PackSynth(sr);
  }
  configure(i: PackInstrument) { this.params = { ...i.params }; this.seed = i.seed ?? 0; this.dry = !!i.dry; this.rep = i.pads ?? {}; this.apply(); }
  private apply() {
    const p = resolvePatch(this.def, this.params); this.synth?.configure(p, this.seed); this.chase = !!this.synth?.chase;
    for (const [id, x] of this.pads) x.configure(p.pads[id], this.seed);
    this.s = { gain: 0, release: 1, bright: 0, dyn: 1, tune: 0, length: 1, variation: 'random', choke: 40, ...p.s }; this.rack.set(p.fx, this.dry);
  }
  setParam(k: string, v: ParamValue) { if (this.params[k] !== v) { this.params[k] = v; this.apply(); } }
  setCC(cc: string, v: number) { this.synth?.setCC(cc, v); if (cc === 'bend') { this.bend = v; for (const x of this.samples) if (!x.oneShot && x.env.stage !== 4) x.bend = v; } else if (cc === '11') { this.expr = v / 127; this.pads.forEach(p => p.setCC(cc, v)); } } // 離した後の余韻は、離した時の高さのまま
  /** 再生開始時に、選択順や残響を初期化して毎回同じ結果にする */
  reset() { this.rr.clear(); this.rack.reset(); this.apply(); }
  noteOn(id: number, pitch: number, vel: number, seed: number) {
    if (this.synth) return this.synth.noteOn(id, pitch, vel, seed);
    const pad = this.byNote.get(pitch); if (this.def.playable === 'pads' && !pad) return;
    for (const c of pad?.chokes ?? []) { let hit = this.pads.get(c)?.choke(this.s.choke) ?? false; for (const v of this.samples) if (v.pad === c && v.env.stage) { hit = true; v.stop(this.s.choke); } if (hit) this.watch?.({ t: 'choke', pad: c, by: pad!.id }); }
    const r = pad && this.rep[pad.id];
    if (r) {
      const a = this.assets.get(r.media_id); if (!a) return this.missing(r.media_id);
      const g = dbToGain(r.gain ?? 0) * (vel / 127) ** 1.5, v = new SampleVoice(this.sr, id, pitch, pad.id, a, { start: r.start, end: r.end, loop: false, loop_start: 0, loop_end: 0 }, 1, g, g, 0, 1, 40, 0); v.oneShot = true; this.add(v); this.watch?.({ t: 'voice', pitch, vel, pad: pad.id, source: 'media:' + r.media_id, layer: 0 }); return;
    }
    if (pad && this.pads.has(pad.id)) this.watch?.({ t: 'voice', pitch, vel, pad: pad.id, source: 'synth', layer: 0 });
    if (pad && this.pads.has(pad.id)) return this.pads.get(pad.id)!.noteOn(id, pitch, vel, seed);
    const hit = zonesFor(this.def, pitch, vel, pad?.id); if (!hit.length) return;
    // SFZのlorand/hirand/seq_positionに従い、同じ強さでも別の録音を選ぶ
    const key = `${pitch}:${hit[0].vel_low}`, n = this.rr.get(key) ?? 0; this.rr.set(key, n + 1);
    const h = new Rand((Math.imul((seed + 1) ^ Math.imul(this.seed + 11, 0x45d9f3b), 0x9e3779b1) ^ (pitch * 7919)) | 1); for (let i = 0; i < 4; i++) h.next(); const q = h.next();
    const match = (z: PackZone) => q >= z.rand_low && q < z.rand_high && (z.seq_len < 2 || n % z.seq_len === z.seq - 1);
    const first = this.s.variation === 'round_robin' ? hit[n % hit.length] : hit.find(match) ?? hit[hit.length - 1];
    // 同音連打: 前の音を短く消してから重ねる
    if (!pad) for (const v of this.samples) if (v.pitch === pitch) v.stop(90);
    // 左右が別々の録音になっている音源は、反対側も一緒に鳴らす
    const other = first.pan ? hit.find(z => z.pan === -first.pan && match(z)) : undefined;
    for (const z of other ? [first, other] : [first]) this.start(id, pitch, vel, z, pad, hit[0].vel_low);
  }
  private start(id: number, pitch: number, vel: number, z: PackZone, pad: PackPad | undefined, layer: number) {
    const ak = packAssetKey(this.def.id, z.file), a = this.assets.get(ak); if (!a) return this.missing(ak);
    const S = this.s, tr = Math.max(0, z.veltrack / 100 + (S.dyn - 1)), g = dbToGain(z.gain + S.gain) * (vel / 127) ** (2 * tr), semi = (z.key_track ? pitch - z.root : 0) + z.tune / 100 + S.tune;
    const cut = z.cutoff || S.bright < 0 ? Math.min(z.cutoff || 20000, 20000) * 2 ** (z.cutoff ? S.bright * 3 : S.bright * 5) : 0;
    const v = new SampleVoice(this.sr, id, pitch, pad?.id ?? '', a, z, 2 ** (semi / 12), g * Math.min(1, 1 - z.pan), g * Math.min(1, 1 + z.pan), cut ? Math.min(20000, cut) : 0, z.resonance, z.release_ms * S.release, S.length < 1 ? S.length * 3000 : 0, z.attack_ms ?? 0);
    v.oneShot = !!pad; v.bend = this.bend; this.add(v); this.watch?.({ t: 'voice', pitch, vel, pad: pad?.id ?? '', source: z.file, layer });
  }
  private add(v: SampleVoice) { this.samples = this.samples.filter(x => x.env.stage); if (this.samples.length >= 48) this.samples[0].stop(20); this.samples.push(v); }
  noteOff(id: number) { this.synth?.noteOff(id); for (const v of this.samples) if (v.id === id && !v.oneShot && v.env.stage !== 4) v.stop(); }
  allOff() { this.synth?.allOff(); this.pads.forEach(p => p.choke(60)); for (const v of this.samples) v.oneShot ? v.stop(120) : v.stop(); }
  kill() { this.synth?.kill(); this.pads.forEach(p => p.kill()); this.samples = []; this.bend = 0; this.expr = this.exNow = 1; this.rr.clear(); }
  render(L: Buf, R: Buf, a: number, b: number, c: FxContext) {
    if (b <= a) return; const l = this.tl, r = this.tr; l.fill(0, a, b); r.fill(0, a, b);
    this.synth?.render(l, r, a, b);
    for (const [id, p] of this.pads) { const o = this.padOut.get(id); p.render(o ? o[0] : l, o ? o[1] : r, a, b); }
    // 音量の変化は約5msでなめらかにする。鳴っている音が無い間は、目標の値から始める
    const ex = this.ex, ek = 1 - Math.exp(-1 / (this.sr * 0.005)); if (!this.samples.some(v => v.env.stage)) this.exNow = this.expr;
    for (let i = a; i < b; i++) ex[i] = this.exNow = Math.abs(this.expr - this.exNow) < 1e-5 ? this.expr : this.exNow + (this.expr - this.exNow) * ek;
    for (const v of this.samples) if (v.env.stage) { const o = v.pad ? this.padOut.get(v.pad) : undefined; v.render(o ? o[0] : l, o ? o[1] : r, a, b, ex); }
    this.rack.process(l, r, a, b, c);
    for (let i = a; i < b; i++) { L[i] += l[i]; R[i] += r[i]; }
  }
}
export const zonesFor = (d: PackDef, pitch: number, vel: number, pad?: string) => (d.zones ?? []).filter(z => (pad ? z.pad === pad : pitch >= z.key_low && pitch <= z.key_high) && vel >= z.vel_low && vel <= z.vel_high);

/** 指定した鍵盤(省略時は全部)を弾くのに必要な素材キー。強弱の全層を含む。 */
export function packAssets(d: PackDef, notes?: number[]): string[] {
  const s = new Set<string>(), pads = new Map((d.pads ?? []).map(p => [p.note, p.id]));
  for (const z of d.zones ?? []) if (!notes || notes.some(n => (z.pad ? pads.get(n) === z.pad : n >= z.key_low && n <= z.key_high))) s.add(packAssetKey(d.id, z.file));
  return [...s];
}
export const requiredDefinitions = (p: Project) => [...new Set(Object.values(p.tracks).flatMap(t => (t.instrument?.type === 'pack' ? [t.instrument.instrument_id] : [])))];
export function requiredPackAssets(p: Project, defs: Map<string, PackDef>): string[] {
  const s = new Set<string>();
  for (const [tid, t] of Object.entries(p.tracks)) {
    if (t.instrument?.type !== 'pack') continue;
    const d = defs.get(t.instrument.instrument_id), pads = new Map((d?.pads ?? []).map(x => [x.note, x.id]));
    for (const r of Object.values(t.instrument.pads ?? {})) s.add(r.media_id);
    if (!d?.zones) continue;
    const seen = new Set<number>();
    for (const c of Object.values(p.clips)) if (c.type === 'midi' && !c.muted && (c.track_id === tid || p.tracks[c.track_id]?.midi_out === tid)) for (const n of Object.values(c.notes)) {
      const k = n.pitch * 128 + n.velocity; if (seen.has(k)) continue; seen.add(k);
      const pad = pads.get(n.pitch); if (d.playable === 'pads' && (!pad || t.instrument.pads?.[pad])) continue;
      for (const z of zonesFor(d, n.pitch, n.velocity, pad)) s.add(packAssetKey(d.id, z.file));
    }
  }
  return [...s];
}
