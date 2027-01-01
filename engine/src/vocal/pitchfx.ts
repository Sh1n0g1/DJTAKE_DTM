import { Biquad, DelayLine, Rand, coef, polyBlep } from '../dsp.ts';
import { Fx, type Buf, type FxContext } from '../fxbase.ts';
import { dbToGain } from '../music.ts';
import { PitchTrack, PsolaVoice, QUALITY, VoiceAnalyzer, latencyOf, toMidi, type Quality } from './psola.ts';
import { NoteHistory, ScaleMap } from './scale.ts';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), ease = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));
/** 品質で遅延が変わるエフェクト。品質を変えたら解析から作り直す */
abstract class Voiced extends Fx {
  p: any = {}; an!: VoiceAnalyzer; protected q: Quality | '' = '';
  constructor(sr: number) { super(sr); this.latency = latencyOf('balanced', sr); }
  set(p: any) { this.p = p; if (p.quality !== this.q) { this.q = p.quality; this.an = new VoiceAnalyzer(this.sr, p.quality); this.latency = this.an.lat; this.build(); } }
  protected abstract build(): void;
  private was = false;
  /** 再生の始まりで検出の刻みを揃え、どこで止めた後でも、書き出しと同じ音にする。音が残っている間は何もしない */
  protected starts(c: FxContext) { const go = c.playing && !this.was && this.an.n - this.an.heard > this.latency * 2; this.was = c.playing; if (go) this.an.pt.align(); return go; }
}

class VoiceShift extends Voiced {
  v!: PsolaVoice;
  protected build() {
    this.v = new PsolaVoice(this.an, (v, m) => { const p = this.p, s = p.pitch + p.fine / 100; v.bypass = !s && !p.formant; v.out = m + s; v.beta = 2 ** ((p.formant + (p.formant_preserve ? 0 : s)) / 12); });
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const { an, v, p } = this; if (this.starts(c)) v.align(); v.noise = 2 ** ((p.formant + (p.formant_preserve ? 0 : p.pitch + p.fine / 100)) / 24); // 子音は半分だけ動かし、言葉を残す
    for (let i = 0; i < n; i++) { an.push(L[i], R[i]); v.tick(); L[i] = v.l; R[i] = v.r; }
  }
}

class VocalTune extends Voiced {
  v!: PsolaVoice; sc = new ScaleMap(); nh = new NoteHistory();
  /** c=声の中心、corr=いまの補正、note=目標の音、held=同じ音の長さ(秒) */
  private c = 60; private corr = 0; private note = -1; private held = 0; private slope = 0;
  set(p: any) { super.set(p); this.sc.set(p); }
  protected build() { this.v = new PsolaVoice(this.an, (v, m, t, dt) => this.steer(v, m, t, dt)); }
  private steer(v: PsolaVoice, m: number, t: number, dt: number) {
    const p = this.p, mode = p.mode, off = p.offset / 100; v.bypass = false;
    if (v.fresh) { this.c = m; this.corr = 0; this.note = -1; this.held = 0; this.slope = 0; }
    // 中心はビブラートを均した音程。大きく動いた時だけ素早く追う
    const dev = m - this.c, dc = dev * ease(dt, 0.15 / (1 + 3 * (dev / 0.7) ** 2)); this.c += dc; if (dt > 0) this.slope += (dc / dt - this.slope) * ease(dt, 0.02);
    const vib = clamp(m - this.c, -1.5, 1.5); let out: number;
    if (mode === 'robot') out = p.robot_note + off;
    else {
      // hard=1: 声の動きごと目標へ寄せる(階段状)。natural/smoothでも、速度を0へ近づけるほどこちらに移る
      const hard = mode === 'hard' || mode === 'midi' ? 1 : clamp(1 - p.speed / 30, 0, 1); let to = NaN;
      if (mode === 'midi') { const k = this.nh.seek(t); for (let j = 0; j < k; j++) { const x = this.nh.get(j); if (!(Math.abs(x - m) >= Math.abs(to - m))) to = x; } }
      else to = this.sc.nearest(hard === 1 ? m : this.c + (m - this.c) * hard, this.note);
      const none = Number.isNaN(to); this.held = !none && to === this.note ? this.held + dt : 0; this.note = none ? -1 : to;
      const tau = p.speed / 1000 * (1 + 4 * p.humanize * clamp((this.held - 0.15) / 0.35, 0, 1)); // 長い音ほどゆっくり直し、揺れを残す
      const steady = mode === 'natural' ? 1 / (1 + (this.slope / 10) ** 2) : 1; // しゃくりの途中は追わない
      const goal = none ? 0 : ((to - m) * hard + (to - this.c) * steady * (1 - hard)) * p.amount;
      this.corr += (goal - this.corr) * ease(dt, tau);
      if ((none && Math.abs(this.corr) < 0.02 && !off) || (!p.amount && !off && p.vibrato === 1)) { v.bypass = true; v.out = m; v.beta = 1; return; }
      const wt = 34.5 * tau, keep = hard * wt / Math.sqrt(1 + wt * wt) + (1 - hard) * (mode === 'smooth' ? 0.8 : 1); // 補正の後に残っている揺れの割合
      const x = p.vibrato > 1 ? (p.vibrato - 1) * vib : (p.vibrato - 1) * vib * keep; out = m + this.corr + (none ? 0 : x) + off - (mode === 'smooth' ? 0.2 * (1 - hard) * vib : 0);
    }
    v.out = out; v.beta = p.formant_preserve ? 1 : 2 ** ((out - m) / 12);
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const { an, v } = this; this.starts(c); this.sc.update(c); this.nh.push(an.n, c.notes);
    for (let i = 0; i < n; i++) { an.push(L[i], R[i]); v.tick(); L[i] = v.l; R[i] = v.r; }
  }
}

const STEPS: Record<string, number> = { third_up: 2, third_down: -2, fifth_up: 4, fifth_down: -4 }, OCT: Record<string, number> = { octave_up: 12, octave_down: -12 };
/** なめらかに移り変わる乱数(-1〜1)。約0.5秒ごとに行き先を決める */
class Wander { private a = 0; private b = 0; private t = 0; constructor(private r: Rand, private len: number) { this.b = r.bi(); } next() { if (++this.t >= this.len) { this.t = 0; this.a = this.b; this.b = this.r.bi(); } const u = this.t / this.len; return this.a + (this.b - this.a) * u * u * (3 - 2 * u); } }
interface HV { v: PsolaVoice; dl: DelayLine; run: boolean; /** 音量 */ g: number; gl: number; gr: number; note: number; c: number; iv: number; wp: Wander; wt: Wander; wl: Wander; pr: number }
class Harmony extends Voiced {
  hv: HV[] = []; sc = new ScaleMap(); nh = new NoteHistory(); private dry = -1; private o: any[] = [];
  set(p: any) {
    super.set(p); this.sc.set(p);
    this.o = [1, 2, 3, 4].map(i => { const g = p[`v${i}_on`] ? dbToGain(p[`v${i}_level`]) : 0, pan = clamp(p[`v${i}_pan`] * p.width, -1, 1); return { on: p[`v${i}_on`], iv: p[`v${i}_interval`], pitch: p[`v${i}_pitch`] + p[`v${i}_detune`] / 100, beta: 2 ** (p[`v${i}_formant`] / 12), noise: 2 ** (p[`v${i}_formant`] / 24), g, l: Math.min(1, 1 - pan), r: Math.min(1, 1 + pan), delay: p[`v${i}_delay`] * this.sr / 1000, hum: p[`v${i}_humanize`] }; });
  }
  protected build() {
    this.hv = [0, 1, 2, 3].map(i => {
      const h = { v: null as any, dl: new DelayLine(this.sr * 0.12), run: false, g: 0, gl: 1, gr: 1, note: -1, c: 60, iv: NaN, pr: 0 } as HV; this.wander(h, i);
      h.v = new PsolaVoice(this.an, (v, m, t, dt) => this.steer(h, i, v, m, t, dt)); return h;
    });
  }
  private wander(h: HV, i: number) { const r = new Rand(0x9e3779b9 + i * 7919), len = Math.round(this.sr * 0.5); h.wp = new Wander(r, len); h.wt = new Wander(r, len); h.wl = new Wander(r, len); }
  private restart() { this.hv.forEach((h, i) => { this.wander(h, i); h.v.align(); h.dl.clear(); }); }
  private steer(h: HV, i: number, v: PsolaVoice, m: number, t: number, dt: number) {
    const o = this.o[i]; if (v.fresh) { h.c = m; h.note = -1; h.iv = NaN; }
    const dev = m - h.c; h.c += dev * ease(dt, 0.1 / (1 + 3 * (dev / 0.7) ** 2));
    let iv = OCT[o.iv] ?? 0; const st = STEPS[o.iv];
    if (st) { h.note = this.sc.nearest(h.c, h.note); iv = this.sc.interval(h.note, st); }
    else if (o.iv === 'midi') { if (this.nh.seek(t) > i) iv = this.nh.get(i) - m; else if (!Number.isNaN(h.iv)) iv = h.iv; }
    // 度数の切り替わりは約10msでなめらかに。MIDIの音はそのまま出す
    h.iv = Number.isNaN(h.iv) || o.iv === 'midi' ? iv : h.iv + (iv - h.iv) * ease(dt, 0.01);
    v.out = m + h.iv + o.pitch + h.pr * o.hum * 0.12; v.beta = o.beta; v.bypass = false;
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const { an, hv, o } = this, dry = dbToGain(this.p.dry), lat = this.latency; if (this.starts(c)) this.restart(); this.sc.update(c); this.nh.push(an.n, c.notes); if (this.dry < 0) this.dry = dry;
    for (let k = 0; k < 4; k++) hv[k].v.noise = o[k].noise;
    for (let i = 0; i < n; i++) {
      an.push(L[i], R[i]); const s = (an.n - 1 - lat) & (an.L.length - 1); this.dry += (dry - this.dry) * 0.004;
      let l = an.L[s] * this.dry, r = an.R[s] * this.dry;
      for (let k = 0; k < 4; k++) {
        const h = hv[k], q = o[k]; if (!q.on && h.g < 1e-5) { if (h.run) { h.run = false; h.g = 0; h.dl.clear(); } continue; }
        if (!h.run) { h.run = true; h.gl = q.l; h.gr = q.r; }
        h.pr = h.wp.next(); const wt = h.wt.next(), wl = h.wl.next();
        const mute = q.iv === 'midi' && this.nh.seek(an.n - 1 - lat) <= k; // MIDIの音が無い間、この声は休む
        h.g += ((mute ? 0 : q.g) - h.g) * 0.004; h.gl += (q.l - h.gl) * 0.004; h.gr += (q.r - h.gr) * 0.004;
        h.v.tick(); h.dl.write((h.v.l + h.v.r) * 0.5);
        const x = h.dl.readCubic(2 + q.delay + q.hum * (1 + wt) * 0.002 * this.sr) * h.g * (1 + wl * q.hum * 0.15);
        l += x * h.gl; r += x * h.gr;
      }
      L[i] = l; R[i] = r;
    }
  }
}

const CHORD: Record<string, number[]> = { single: [0], octaves: [0, 12, -12], fifth: [0, 7], major: [0, 4, 7], minor: [0, 3, 7] };
const DET = [0, -0.18, 0.18, -0.11, 0.11, -0.05, 0.05].map(x => 2 ** (x / 12)), NV = 8, MAXB = 32;
/** 声の帯域ごとの音量を、内蔵のシンセに写す。遅延は無い */
class Vocoder extends Fx {
  p: any = {}; sc = new ScaleMap(); private pt: PitchTrack; private rnd = new Rand();
  private a = Array.from({ length: MAXB * 2 }, () => new Biquad()); private s = Array.from({ length: MAXB * 2 }, () => new Biquad()); private env = new Float64Array(MAXB); private lev = new Float64Array(MAXB); private B = 0; private sig = ''; private at = 0; private rt = 0;
  private freq = new Float64Array(NV); private goal = new Float64Array(NV); private amp = new Float64Array(NV); private ph = new Float64Array(NV * 7); private nv = 0; private m = -1; private root = -1; private ring = 0; private out = -1;
  private was = false; private still = 0; private hp = [new Biquad(), new Biquad()]; private eh = 0; private el = 0; private sib = 0; private gate = 0; private g = new Float64Array(MAXB); private lv = coef(20, this.sr); private pre = new Biquad();
  constructor(sr: number) { super(sr); this.pt = new PitchTrack(sr, QUALITY.balanced); for (const h of this.hp) h.set('hp', 4800, 0.707, 0, sr); this.pre.set('hs', 1500, 0.707, 9, sr); }
  set(p: any) {
    this.p = p; this.sc.set(p); this.at = coef(p.attack, this.sr); this.rt = coef(p.release, this.sr);
    const sig = `${p.carrier === 'talkbox'}|${p.bands}|${p.formant}`; if (sig === this.sig) return; this.sig = sig;
    const talk = p.carrier === 'talkbox', B = this.B = clamp(Math.round(p.bands), 8, MAXB), lo = 120, hi = talk ? 5500 : 10000, st = (hi / lo) ** (1 / (B - 1)), Q = (talk ? 1.5 : 1) / (Math.sqrt(st) - 1 / Math.sqrt(st)), sh = 2 ** (p.formant / 12);
    for (let b = 0; b < B; b++) { const f = lo * st ** b; for (let k = 0; k < 2; k++) { this.a[b * 2 + k].set('bp', f, Q, 0, this.sr); this.s[b * 2 + k].set('bp', f * sh, Q, 0, this.sr); } }
  }
  /** 鳴らす音を決める */
  private tune(c: FxContext) {
    const p = this.p; let n = 0; const add = (base: number) => {
      if (p.chord === 'project_triad') { this.root = this.sc.nearest(base, this.root); const d = base - this.root; for (const s of [0, 2, 4]) if (n < NV) this.goal[n++] = this.root + (s ? this.sc.interval(this.root, s) : 0) + (p.source === 'voice' ? d : 0); }
      else for (const x of CHORD[p.chord] ?? CHORD.single) if (n < NV) this.goal[n++] = base + x;
    };
    if (p.source === 'midi') { for (const x of c.notes ?? []) add(x); } else add(p.source === 'fixed' || this.m < 0 ? p.note : this.m);
    for (let i = this.nv; i < n; i++) if (this.amp[i] < 1e-4) this.freq[i] = 440 * 2 ** ((this.goal[i] - 69) / 12);
    this.nv = n;
  }
  private osc(i: number) {
    const f = this.freq[i], w = this.p.carrier, j = i * 7, ph = this.ph; let x = 0;
    const run = (k: number, dt: number) => { let t = ph[j + k] + dt; if (t >= 1) t -= Math.floor(t); return (ph[j + k] = t); };
    const dt = Math.min(0.45, f / this.sr);
    if (w === 'supersaw') { for (let k = 0; k < 7; k++) { const d = Math.min(0.45, dt * DET[k]), t = run(k, d); x += 2 * t - 1 - polyBlep(t, d); } return x * 0.38; }
    const t = run(0, dt), saw = 2 * t - 1 - polyBlep(t, dt); if (w === 'saw' || w === 'talkbox') return saw;
    const wd = w === 'robot' ? 0.12 : 0.5, t2 = t + wd >= 1 ? t + wd - 1 : t + wd, sq = saw - (2 * t2 - 1 - polyBlep(t2, dt)); // のこぎり波の差で矩形・細いパルス
    return w === 'robot' ? sq * 1.2 : sq;
  }
  process(L: Buf, R: Buf, n: number, c: FxContext) {
    const { p, a, s, env, lev, B, sr } = this, noise = p.carrier === 'noise', talk = p.carrier === 'talkbox', robot = p.carrier === 'robot', out = dbToGain(p.output); this.sc.update(c); if (this.out < 0) this.out = out;
    if (c.playing && !this.was && this.still > sr * 0.5) { this.pt.align(); this.ph.fill(0); this.ring = 0; this.m = this.root = -1; this.rnd = new Rand(); this.amp.fill(0); this.nv = 0; this.gate = 0; this.lev.fill(0); for (const f of this.s) f.reset(); this.pre.reset(); } this.was = c.playing; this.tune(c); // 無音からの再生は、いつも同じ所から始める
    for (let i = 0; i < n; i++) {
      const x = (L[i] + R[i]) * 0.5; this.still = x ? 0 : this.still + 1; if (this.pt.push(x) && p.source === 'voice') { const q = this.pt.per[this.pt.idx & 63]; if (q > 0) { const m = toMidi(q, sr); this.m = this.m < 0 || Math.abs(m - this.m) > 1.5 ? m : this.m + (m - this.m) * 0.6; this.tune(c); } }
      let car = 0, any = 0;
      for (let k = 0; k < NV; k++) {
        const on = k < this.nv ? 1 : 0; this.amp[k] += (on - this.amp[k]) * 0.004; if (this.amp[k] < 1e-4) { if (!on) continue; } if (on) any = 1;
        this.freq[k] += (440 * 2 ** ((this.goal[k] - 69) / 12) - this.freq[k]) * 0.01; if (!noise) car += this.osc(k) * this.amp[k];
      }
      this.gate += (any - this.gate) * 0.004;
      if (noise) car = this.rnd.bi() * 1.2;
      else { car = this.pre.run(car, 0) + this.rnd.bi() * 0.01; if (robot) { this.ring += 55 / sr; if (this.ring >= 1) this.ring--; car *= 0.7 + 0.3 * Math.sin(2 * Math.PI * this.ring); } else if (talk) car = Math.tanh(car * 1.5); }
      let mean = 0; const step = (i & 7) === 0;
      for (let b = 0; b < B; b++) { const v = Math.abs(a[b * 2 + 1].run(a[b * 2].run(x, 0), 0)); env[b] = v + (env[b] - v) * (v > env[b] ? this.at : this.rt); mean += lev[b]; }
      mean = mean / B * 0.3 + 1e-4;
      let y = 0;
      for (let b = 0; b < B; b++) {
        const v = s[b * 2 + 1].run(s[b * 2].run(car, 0), 0); lev[b] = Math.abs(v) + (lev[b] - Math.abs(v)) * this.lv;
        let e = env[b]; if (talk) { const l2 = env[Math.max(0, b - 3)], r2 = env[Math.min(B - 1, b + 3)], k = 2 * e / (l2 + r2 + 1e-6); e *= Math.min(2.5, k * k); } // 周りより強い帯域だけを際立たせ、口の形をはっきりさせる
        y += v * e / Math.max(lev[b], mean); // 元になる音の強弱は均し、声の強弱だけを写す
      }
      // 子音: 高い成分が勝っている間だけ、元の声の高域を足し、合成した側を控える
      const h = this.hp[1].run(this.hp[0].run(x, 0), 0); this.eh = h * h + (this.eh - h * h) * 0.997; this.el = x * x + (this.el - x * x) * 0.997;
      this.sib += (clamp((this.eh / (this.el + 1e-9) - 0.15) * 4, 0, 1) - this.sib) * 0.01; this.out += (out - this.out) * 0.004;
      L[i] = R[i] = (y * (talk ? 0.6 : 1.1) * (1 - 0.6 * this.sib * p.sibilance) + h * this.sib * p.sibilance * 1.5) * this.gate * this.out;
    }
  }
}

export const pitchFx: Record<string, (sr: number) => Fx> = { vocal_tune: s => new VocalTune(s), voice: s => new VoiceShift(s), harmony: s => new Harmony(s), vocoder: s => new Vocoder(s) };
