import { ADSR, Rand, SVF, hermite, polyBlep } from './dsp.ts';
import { dbToGain, midiToFreq } from './music.ts';
import { spec, withDefaults } from './spec.ts';
import { divisionTicks } from './time.ts';
import { zoneKey } from './vocal/keys.ts';
import type { FxContext } from './effects.ts';
import type { Asset, Params, Sampler, Zone } from './types.ts';

type Buf = Float32Array;
export interface Instrument {
  noteOn(id: number, pitch: number, vel: number, seed: number): void;
  noteOff(id: number): void;
  allOff(): void; kill(): void;
  render(L: Buf, R: Buf, from: number, to: number, c: FxContext): void;
  setParam(k: string, v: number): void;
  setCC(cc: string, v: number): void;
  readonly chase: boolean;
}

/** 発音管理(ポリ/モノ/ポルタメント/ベンド)の共通部分 */
export abstract class Base<V extends { id: number; pitch: number; cur: number; env: ADSR; age: number }> implements Instrument {
  voices: V[] = []; p: any = {}; bend = 0; mod = 0; expr = 1; bright = 0; chase = false;
  private held: { id: number; pitch: number; vel: number; seed: number }[] = []; private n = 0; protected last = -1;
  constructor(protected sr: number) {}
  protected abstract start(id: number, pitch: number, vel: number, seed: number): V | null;
  protected max() { return 32; }
  noteOn(id: number, pitch: number, vel: number, seed: number) {
    if (this.p.mono) {
      this.held = this.held.filter(h => h.id !== id); this.held.push({ id, pitch, vel, seed });
      const v = this.voices.find(v => v.env.stage && v.env.stage !== 4);
      if (v && this.p.portamento > 0) { v.id = id; v.pitch = pitch; this.last = pitch; return; }
      for (const o of this.voices) if (o.env.stage) o.env.set(0, 1, 0, 4), o.env.off();
    }
    const alive = this.voices.filter(v => v.env.stage);
    if (alive.length >= this.max()) alive.sort((a, b) => (b.env.stage === 4 ? 1 : 0) - (a.env.stage === 4 ? 1 : 0) || a.age - b.age)[0].env.kill();
    this.voices = this.voices.filter(v => v.env.stage);
    const v = this.start(id, pitch, vel, seed);
    if (!v) return;
    v.age = this.n++; v.cur = this.p.portamento > 0 && this.last >= 0 ? this.last : pitch;
    v.env.on(); this.last = pitch; this.voices.push(v);
  }
  noteOff(id: number) {
    if (this.p.mono) {
      this.held = this.held.filter(h => h.id !== id);
      const v = this.voices.find(v => v.id === id && v.env.stage && v.env.stage !== 4), h = this.held[this.held.length - 1];
      if (v && h) { if (this.p.portamento > 0) { v.id = h.id; v.pitch = h.pitch; this.last = h.pitch; } else { v.env.off(); this.noteOn(h.id, h.pitch, h.vel, h.seed); } return; }
    }
    for (const v of this.voices) if (v.id === id) this.release(v);
  }
  protected release(v: V) { v.env.off(); }
  allOff() { this.held = []; for (const v of this.voices) v.env.off(); }
  kill() { this.held = []; this.voices = []; this.last = -1; this.bend = 0; this.mod = 0; this.expr = 1; this.bright = 0; }
  setCC(cc: string, v: number) {
    if (cc === 'bend') this.bend = v; else if (cc === '1') this.mod = v / 127; else if (cc === '11') this.expr = v / 127; else if (cc === '74') this.bright = (v - 64) / 16;
  }
  setParam(k: string, v: number) { this.p[k] = v; }
  protected glide() { return this.p.portamento > 0 ? 1 - Math.exp(-4 / (this.p.portamento * this.sr / 1000)) : 1; }
  abstract render(L: Buf, R: Buf, from: number, to: number, c: FxContext): void;
}

interface SynthVoice { id: number; pitch: number; cur: number; vel: number; env: ADSR; fenv: ADSR; age: number; ph1: Float64Array; ph2: Float64Array; sub: number; t: number; fl: SVF; fr: SVF; rnd: Rand; pe: number; lfo: number }
const W: Record<string, number> = { sine: 0, square: 1, sawtooth: 2, triangle: 3, pulse25: 4, pulse12: 5, noise: 6, off: 7 };
function osc(w: number, t: number, dt: number, r: Rand) {
  switch (w) {
    case 0: return Math.sin(2 * Math.PI * t);
    case 2: return 2 * t - 1 - polyBlep(t, dt);
    case 3: return 4 * Math.abs(t - 0.5) - 1;
    case 6: return r.bi();
    case 7: return 0;
    default: { const pw = w === 1 ? 0.5 : w === 4 ? 0.25 : 0.125; let u = t - pw; if (u < 0) u++; return (t < pw ? 1 : -1) + polyBlep(t, dt) - polyBlep(u, dt); }
  }
}
export class Synth extends Base<SynthVoice> {
  chase = true; private lfoPh = 0;
  constructor(sr: number, params: Params = {}) { super(sr); this.setParams(params); }
  setParams(p: Params) { this.p = withDefaults(spec.synth.params, p); for (const v of this.voices) this.envs(v); }
  setParam(k: string, v: number) { this.p[k] = v; if (/attack|decay|sustain|release/.test(k)) for (const x of this.voices) this.envs(x); }
  private envs(v: SynthVoice) { const p = this.p; v.env.set(p.attack, p.decay, p.sustain, p.release); v.fenv.set(p.fenv_attack, p.fenv_decay, p.fenv_sustain, p.release); }
  protected start(id: number, pitch: number, vel: number, seed: number) {
    const rnd = new Rand((Math.imul(seed + 1, 0x9e3779b1) ^ (pitch * 7919)) | 1), n = 9;
    for (let i = 0; i < 4; i++) rnd.next();
    const single = this.p.unison < 2;
    const v: SynthVoice = { id, pitch, cur: pitch, vel, env: new ADSR(this.sr), fenv: new ADSR(this.sr), age: 0, ph1: new Float64Array(n), ph2: new Float64Array(n), sub: 0, t: 0, fl: new SVF(), fr: new SVF(), rnd, pe: 1, lfo: 0 };
    // ユニゾン時だけ位相を散らす。単音は0から始めてキックやベースのアタックを揃える。
    if (!single) for (let i = 0; i < n; i++) { v.ph1[i] = rnd.next(); v.ph2[i] = rnd.next(); }
    this.envs(v); v.fenv.on();
    return v;
  }
  protected release(v: SynthVoice) { v.env.off(); v.fenv.off(); }
  render(L: Buf, R: Buf, from: number, to: number, c: FxContext) {
    const p = this.p, sr = this.sr, n = to - from;
    if (n <= 0) return;
    const sync = p.lfo_sync !== 'free', lt = sync ? divisionTicks(p.lfo_sync) : 0;
    const inc = sync ? c.bpm / 60 * 960 / lt / sr : p.lfo_rate / sr;
    let ph0 = sync && c.playing ? ((c.tick + from * c.ticksPerSample) / lt) % 1 : this.lfoPh;
    this.lfoPh = (ph0 + inc * n) % 1;
    if (!this.voices.length) return;
    const w1 = W[p.osc1_wave], w2 = W[p.osc2_wave], lw = W[p.lfo_wave], U = Math.round(p.unison), ft = p.filter_type === 'lowpass' ? 0 : p.filter_type === 'highpass' ? 1 : p.filter_type === 'bandpass' ? 2 : -1;
    const gain = dbToGain(p.gain) * this.expr / Math.sqrt(U), drive = p.drive > 0 ? dbToGain(p.drive) : 0, gl = this.glide(), pk = Math.exp(-6.9 / (p.penv_decay * sr / 1000));
    const det: number[] = [], pl: number[] = [], pr: number[] = [];
    for (let u = 0; u < U; u++) {
      const x = U === 1 ? 0 : u / (U - 1) * 2 - 1, a = (x * p.spread + 1) * Math.PI / 4;
      det.push(2 ** (x * p.detune / 1200)); pl.push(Math.cos(a) * Math.SQRT2); pr.push(Math.sin(a) * Math.SQRT2);
    }
    const r2 = 2 ** ((p.osc2_semi + p.osc2_fine / 100) / 12), tilt = 2 ** (p.osc1_semi / 12), fm = p.fm_amount;
    const rand = this.voices[0].rnd;
    for (const v of this.voices) {
      let ph = ph0, f0 = 0, f0b = 0, amp = 1; const vg = 1 - p.velocity_sens + p.velocity_sens * (v.vel / 127) ** 1.5;
      for (let i = from; i < to; i++) {
        if (!v.env.stage) break;
        // 音程とフィルタは16サンプルごとに更新
        if (((i - from) & 15) === 0) {
          const l = lw === 2 ? 1 - 2 * ph : osc(lw, ph, 1e-6, rand);
          const base = p.fixed_pitch > 0 ? p.fixed_pitch : v.cur;
          f0 = midiToFreq(base + this.bend + v.pe * p.penv_amount + l * p.lfo_pitch + (this.mod > 0 ? Math.sin(2 * Math.PI * v.lfo) * this.mod * 0.5 : 0)) / sr;
          f0b = Math.min(0.45, f0 * tilt); v.lfo += 5.5 * 16 / sr;
          if (ft >= 0) { const fc = p.cutoff * 2 ** (v.fenv.level * p.fenv_amount + l * p.lfo_filter + p.keytrack * (v.cur - 60) / 12 + this.bright); v.fl.set(fc, p.resonance, sr); v.fr.set(fc, p.resonance, sr); }
          amp = 1 - p.lfo_amp * (0.5 - 0.5 * l);
        }
        ph += inc; if (ph >= 1) ph--;
        v.cur += (v.pitch - v.cur) * gl; v.pe *= pk; v.fenv.next();
        let l = 0, r = 0;
        for (let u = 0; u < U; u++) {
          const d1 = f0b * det[u], d2 = Math.min(0.45, f0 * r2 * det[u]);
          let o2 = 0;
          if (w2 !== 7 || fm > 0) { v.ph2[u] += d2; if (v.ph2[u] >= 1) v.ph2[u]--; o2 = osc(w2 === 7 ? 0 : w2, v.ph2[u], d2, v.rnd); }
          v.ph1[u] += d1; if (v.ph1[u] >= 1) v.ph1[u]--;
          let t = v.ph1[u];
          if (fm > 0) { t += o2 * fm / (2 * Math.PI) * v.env.level; t -= Math.floor(t); }
          const s = osc(w1, t, d1, v.rnd) * p.osc1_level + (w2 === 7 ? 0 : o2 * p.osc2_level);
          l += s * pl[u]; r += s * pr[u];
        }
        if (p.sub_level > 0) { v.sub += f0 / 2; if (v.sub >= 1) v.sub--; const s = Math.sin(2 * Math.PI * v.sub) * p.sub_level * Math.sqrt(U); l += s; r += s; }
        if (p.noise_level > 0) { const s = v.rnd.bi() * p.noise_level; l += s; r += s; }
        if (ft >= 0) { l = v.fl.run(l, ft); r = v.fr.run(r, ft); }
        let e = v.env.next() * amp * vg;
        if (p.burst > 1) { const k = v.t / sr / 0.011; if (k < p.burst - 1) e *= Math.exp(-(k % 1) * 4); v.t++; }
        l *= e; r *= e;
        if (drive) { l = Math.tanh(l * drive); r = Math.tanh(r * drive); }
        L[i] += l * gain; R[i] += r * gain;
      }
    }
  }
}

export class DrumKit implements Instrument {
  private pads = new Map<number, Synth>(); private ids = new Map<number, Synth>(); chase = false;
  constructor(private sr: number) {}
  noteOn(id: number, pitch: number, vel: number, seed: number) {
    const name = spec.drumkit[pitch]; if (!name) return;
    let s = this.pads.get(pitch);
    if (!s) this.pads.set(pitch, s = new Synth(this.sr, spec.synth.presets[name]));
    // クローズドハットでオープンハットを止める
    if (pitch === 42 || pitch === 44) this.pads.get(46)?.allOff();
    s.noteOn(id, pitch, vel, seed); this.ids.set(id, s);
  }
  noteOff(id: number) { this.ids.delete(id); } // ドラムは減衰しきるまで鳴らす
  allOff() { this.pads.forEach(p => p.allOff()); this.ids.clear(); }
  kill() { this.pads.forEach(p => p.kill()); this.ids.clear(); }
  render(L: Buf, R: Buf, a: number, b: number, c: FxContext) { this.pads.forEach(p => p.render(L, R, a, b, c)); }
  setParam() {} setCC() {}
}

export function assetKey(media: string, stretch = 1, pitch = 0) {
  const s = Number(stretch.toFixed(5)), p = Number(pitch.toFixed(3));
  return s === 1 && p === 0 ? media : `${media}|${s}|${p}`;
}
interface SmpVoice { id: number; pitch: number; cur: number; env: ADSR; age: number; z: Zone; a: Asset; pos: number; dir: number; offset: number; g: number; /** 波形の丸め。0=しない */ drive: number; pl: number; pr: number; fl: SVF; fr: SVF; hl: SVF; hr: SVF; oneShot: boolean }
export class SamplerInst extends Base<SmpVoice> {
  private zones: Zone[] = []; private rr = new Map<number, number>();
  /** 再生のたびに同じ順で選ばれるよう、開始時に戻す */
  resetSelection() { this.rr.clear(); }
  constructor(sr: number, s: Sampler, private assets: Map<string, Asset>, private missing: (key: string) => void) { super(sr); this.setSampler(s); }
  setSampler(s: Sampler) {
    this.p = withDefaults(spec.sampler.params, s.params);
    this.zones = Object.values(s.zones);
    for (const v of this.voices) v.env.set(this.p.attack, this.p.decay, this.p.sustain, this.p.release);
  }
  protected max() { return this.p.mono ? 2 : Math.round(this.p.polyphony); }
  protected start(id: number, pitch: number, vel: number, seed: number): SmpVoice | null {
    const hit = this.zones.filter(z => pitch >= z.key_low && pitch <= z.key_high && vel >= z.vel_low && vel <= z.vel_high);
    if (!hit.length) return null;
    const p = this.p; let n = 0;
    if (p.zone_select === 'round_robin') { n = this.rr.get(pitch) ?? 0; this.rr.set(pitch, n + 1); }
    else if (p.zone_select === 'random') { const r = new Rand((Math.imul(seed + 1, 0x9e3779b1) ^ pitch) | 1); r.next(); r.next(); n = Math.floor(r.next() * hit.length); }
    const z = hit[n % hit.length], track = z.key_track && !p.drum_mode, tune = z.coarse_tune + z.fine_tune / 100 + p.coarse_tune + p.fine_tune / 100;
    // offset: 発音キー → 素材に対する移調量(半音)
    let offset = tune - z.root_note, a: Asset | undefined;
    if (!track) offset = tune - pitch;
    if (p.mode === 'pitch_shift') {
      const want = Math.round(pitch + offset);
      if (!this.assets.has(assetKey(z.media_id, 1, want))) this.missing(assetKey(z.media_id, 1, want));
      for (let d = 0; d <= 60 && !a; d++) for (const s of [want - d, want + d]) if ((a = this.find(z, assetKey(z.media_id, 1, s)))) { offset -= s; break; }
    } else a = this.find(z, z.media_id);
    if (!a) { this.missing(z.media_id); return null; }
    const pan = Math.max(-1, Math.min(1, z.pan + p.pan));
    const env = new ADSR(this.sr); env.set(p.attack, p.decay, p.sustain, p.release);
    return { id, pitch, cur: pitch, env, age: 0, z, a, pos: 0, dir: 1, offset, g: dbToGain(z.gain + p.gain) * (1 - p.velocity_sens + p.velocity_sens * (vel / 127) ** 1.5), drive: z.drive && z.drive > 0 ? dbToGain(z.drive) : 0,
      pl: Math.min(1, 1 - pan), pr: Math.min(1, 1 + pan), fl: new SVF(), fr: new SVF(), hl: new SVF(), hr: new SVF(), oneShot: z.one_shot || p.drum_mode };
  }
  /** 声質を変えた素材。まだ計算中なら、元の素材で鳴らす */
  private find(z: Zone, base: string) { const k = zoneKey(z, base), a = this.assets.get(k); if (a || k === base) return a; const b = this.assets.get(base); if (b) this.missing(k); return b; }
  protected release(v: SmpVoice) { if (!v.oneShot) v.env.off(); }
  render(L: Buf, R: Buf, from: number, to: number) {
    const p = this.p, gl = this.glide(), lpOn = p.lowpass < 19900 || this.bright < 0, hpOn = p.highpass > 21, step = 48000 / this.sr;
    for (const v of this.voices) {
      if (lpOn) { const f = Math.min(20000, p.lowpass * 2 ** this.bright); v.fl.set(f, p.resonance, this.sr); v.fr.set(f, p.resonance, this.sr); }
      if (hpOn) { v.hl.set(p.highpass, p.resonance, this.sr); v.hr.set(p.highpass, p.resonance, this.sr); }
      const z = v.z, cl = v.a.channels[0], cr = v.a.channels[1] ?? cl, N = v.a.length;
      const S = Math.max(0, z.start), E = Math.min(N, z.end || N), len = E - S;
      const le0 = z.loop_end || E, ls = z.reverse ? E - le0 : z.loop_start - S, le = z.reverse ? E - z.loop_start : le0 - S;
      const loop = !v.oneShot && z.loop_mode !== 'off' && le - ls > 8, ping = z.loop_mode === 'pingpong';
      const xf = loop && !ping ? Math.min(z.loop_crossfade * 48, ls, (le - ls) * 0.5) : 0;
      const at = (c: Float32Array, q: number) => {
        const x = z.reverse ? E - 1 - q : S + q, i = Math.floor(x), t = x - i;
        const g = (k: number) => (k < S || k >= E ? 0 : c[k]);
        return t === 0 ? g(i) : hermite(g(i - 1), g(i), g(i + 1), g(i + 2), t);
      };
      const bend = this.bend, vib = this.mod;
      let rate = 0, k = 0;
      for (let i = from; i < to; i++, k++) {
        if (!v.env.stage) break;
        if ((k & 15) === 0) rate = 2 ** ((v.cur + v.offset + bend + (vib ? Math.sin(v.pos * 0.0007) * vib * 0.5 : 0)) / 12) * step;
        v.cur += (v.pitch - v.cur) * gl;
        if (v.pos >= len || v.pos < 0) { v.env.kill(); break; }
        let l = at(cl, v.pos), r = cr === cl ? l : at(cr, v.pos);
        if (xf > 1 && v.pos > le - xf) {
          const t = (v.pos - (le - xf)) / xf, q = v.pos - (le - ls), a = Math.cos(t * Math.PI / 2), b = Math.sin(t * Math.PI / 2);
          l = l * a + at(cl, q) * b; r = r * a + at(cr, q) * b;
        }
        v.pos += rate * v.dir;
        if (loop) {
          if (v.dir > 0 && v.pos >= le) { if (ping) { v.dir = -1; v.pos = 2 * le - v.pos - 1; } else v.pos -= le - ls; }
          else if (v.dir < 0 && v.pos <= ls) { v.dir = 1; v.pos = 2 * ls - v.pos; }
        }
        if (v.drive) { const q = Math.sqrt(v.drive); l = Math.tanh(l * v.drive) / q; r = Math.tanh(r * v.drive) / q; }
        if (lpOn) { l = v.fl.run(l, 0); r = v.fr.run(r, 0); }
        if (hpOn) { l = v.hl.run(l, 1); r = v.hr.run(r, 1); }
        // 素材の終わりでのプチノイズ防止(1.5ms)
        const fi = (z.fade_in ?? 0) * 48, fo = (z.fade_out ?? 0) * 48;
        let fd = fi > 0 && v.pos < fi ? v.pos / fi : 1; if (fo > 0 && !loop && len - v.pos < fo) fd *= Math.max(0, (len - v.pos) / fo);
        const tail = loop ? 1 : Math.min(1, (len - v.pos) / (72 * rate / step)), g = v.env.next() * v.g * this.expr * Math.max(0, tail) * fd;
        L[i] += l * g * v.pl; R[i] += r * g * v.pr;
      }
    }
  }
}
