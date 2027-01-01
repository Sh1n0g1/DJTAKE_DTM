import { describe, expect, it, vi } from 'vitest';
import { FxUnit } from '../src/effects.ts';
import { spec } from '../src/spec.ts';
import { Engine, type Project } from '../src/index.ts';
import { Rand, SVF } from '../src/dsp.ts';

vi.setConfig({ testTimeout: 60000 });
const SR = 48000, TPS = 1920 / SR, BEAT = 24000; // 120BPM。1/16=6000サンプル
type Opt = { playing?: boolean | ((i: number) => boolean); from?: number; block?: () => number; at?: (i: number) => number; clip?: number; auto?: (i: number, u: FxUnit) => void; tps?: number };
/** 位置 from(サンプル)から鳴らす。clip=クリップの長さ */
function run(type: string, p: any, x: Float32Array, o: Opt = {}, y = x) {
  const u = new FxUnit(type, SR), L = x.slice(), R = y.slice(), t = o.tps ?? TPS; u.setParams(p);
  for (let i = 0; i < L.length;) {
    const n = Math.min(o.block?.() ?? 128, L.length - i), at = o.at ? o.at(i) : (o.from ?? 0) + i, playing = typeof o.playing === 'function' ? o.playing(i) : o.playing ?? true; o.auto?.(i, u);
    const c: any = { bpm: t * SR / 16, tick: at * t, ticksPerSample: t, playing }; if (o.clip) c.clip = { left: o.clip - at, len: o.clip, back: (k: number) => k / t };
    u.process(L.subarray(i, i + n), R.subarray(i, i + n), n, c); i += n;
  }
  return [L, R];
}
const one = (type: string, p: any, x: Float32Array, o?: Opt) => run(type, p, x, o)[0];
const gen = (sec: number, f: (t: number, i: number) => number) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => f(i / SR, i));
const sine = (f: number, sec: number, a = 0.5) => gen(sec, t => a * Math.sin(2 * Math.PI * f * t));
const noise = (sec: number, a = 0.5, seed = 5) => { const r = new Rand(seed); return gen(sec, () => a * r.bi()); };
const filt = (x: Float32Array, type: number, f: number, q = 0.707) => { const s = new SVF(); s.set(f, q, SR); return x.map(v => s.run(v, type)); };
const scale = (x: Float32Array, k: number) => x.map(v => v * k);
const sum = (...a: Float32Array[]) => a[0].map((_, i) => a.reduce((s, x) => s + (x[i] ?? 0), 0));
const cat = (...a: Float32Array[]) => { const o = new Float32Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const level = (x: Float32Array, a: number) => scale(x, a / rms(x));
const dB = (a: number, b = 1) => 20 * Math.log10(a / b + 1e-12);
/** 1つの周波数の大きさ(Hann窓) */
function amp(x: Float32Array, f: number) { let a = 0, b = 0; const w = 2 * Math.PI * f / SR; for (let i = 0; i < x.length; i++) { const h = 1 - Math.cos(2 * Math.PI * i / x.length), v = x[i] * h; a += v * Math.cos(w * i); b += v * Math.sin(w * i); } return 2 * Math.hypot(a, b) / x.length; }
const corr = (a: Float32Array, b: Float32Array) => { let s = 0, p = 0, q = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; p += a[i] ** 2; q += b[i] ** 2; } return s / Math.sqrt(p * q + 1e-20); };
const jumpMax = (x: Float32Array) => { let m = 0; for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };
const diff = (a: Float32Array, b: Float32Array) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
function freq(x: Float32Array) { let first = -1, last = -1, n = 0; for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) { const t = i - x[i] / (x[i] - x[i - 1]); if (first < 0) first = t; else n++; last = t; } return n * SR / (last - first); }
/** のこぎり波を3つの共鳴に通した、声に近い音 */
const voice = (f: number, sec: number, a = 0.2) => { const s = gen(sec, t => { let v = 0; for (let k = 1; k * f < 9000; k++) v += Math.sin(2 * Math.PI * k * f * t) / k; return v; }); return level(sum(filt(s, 2, 700, 5), scale(filt(s, 2, 1200, 6), 0.7), scale(filt(s, 2, 2600, 8), 0.4), scale(filt(s, 0, 300), 0.3)), a); };
const breathNoise = (sec: number, a: number) => level(filt(filt(noise(sec), 1, 600), 0, 4000), a);
const ess = (sec: number, a: number) => level(filt(filt(filt(noise(sec), 1, 5500), 1, 5500), 0, 9000), a);
const log = (...a: any[]) => console.log('[測定]', ...a);
const names = ['vocal_dist', 'deesser', 'breath', 'plosive', 'leveler', 'speaker', 'reverse', 'stutter', 'glitch', 'pitch_bend', 'granular', 'rhythm_gate'];
const synced = names.slice(6);
/** よく動く設定 */
const HOT: Record<string, any> = { vocal_dist: { drive: 24, bits: 8, rate: 12000 }, deesser: { threshold: -50, range: 20 }, breath: { amount: 30, sensitivity: 1 }, plosive: { amount: 30, sensitivity: 1 }, leveler: { speed: 80 }, speaker: { type: 'broken', noise: 1 }, reverse: { sync: '1/16' }, stutter: { rate: '1/32', window: '1/4', pitch: 2 }, glitch: { chance: 1, repeat: .7, reverse: .5, crush: .6, rate: '1/16' }, pitch_bend: { amount: 1, length: '1/8' }, granular: { pitch: 5, pitch_random: 3, reverse: .4, density: 9 }, rhythm_gate: { pattern: 'gallop' } };

describe('共通', () => {
  const x = sum(voice(180, 2.5), scale(noise(2.5), 0.05));
  it('ブロックの分け方で音が変わらない', () => {
    const res: any = {};
    for (const k of names) for (const o of [{}, { clip: 110000 }]) {
      const r = new Rand(9), p = k === 'pitch_bend' && o.clip ? { direction: 'rise', range: 24 } : HOT[k];
      const d = res[k] = diff(one(k, p, x, o), one(k, p, x, { ...o, block: () => 1 + Math.floor(r.next() * 128) })); expect(d, k).toBeLessThan(1e-5);
    }
    log('分割差の最大', res);
  });
  it('端数の出るテンポでも分け方で変わらない', () => { for (const k of synced) { const r = new Rand(3), tps = 137.3 * 16 / SR; expect(diff(one(k, HOT[k], x, { tps }), one(k, HOT[k], x, { tps, block: () => 1 + Math.floor(r.next() * 128) })), k).toBeLessThan(1e-4); } });
  it('過大入力・NaN・無音で壊れない', () => {
    const big = noise(1, 100), bad = noise(1, 0.5); bad[5000] = NaN; bad[9000] = Infinity; bad[12000] = -Infinity;
    for (const k of names) {
      for (const s of [big, bad]) { const y = one(k, HOT[k], s); expect(y.every(Number.isFinite), k).toBe(true); expect(rms(y.subarray(24000)), k + ' が鳴り続ける').toBeGreaterThan(1e-4); }
      const z = one(k, HOT[k], cat(x.slice(0, SR), new Float32Array(SR * 3))); expect(rms(z.subarray(SR * 3.5)), k + ' の余韻が消える').toBeLessThan(1e-6);
      expect(rms(one(k, HOT[k], new Float32Array(SR))), k).toBeLessThan(1e-9);
    }
  });
  it('停止中は、拍に合わせるものが素通しになり、ノイズも出ない', () => {
    for (const k of synced) expect(diff(one(k, HOT[k], x, { playing: false }), x), k).toBe(0);
    const p = { type: 'telephone', drive: 0 }; expect(diff(one('speaker', { ...p, noise: 1 }, x, { playing: false }), one('speaker', { ...p, noise: 0 }, x, { playing: false }))).toBe(0);
  });
  it('止めてから再生し直しても、初めから再生した音と同じ', () => {
    const res: any = {};
    for (const k of names) {
      const a = one(k, HOT[k], x), y = cat(x, new Float32Array(SR), x), n = x.length + SR;
      const b = one(k, HOT[k], y, { playing: i => i < x.length || i >= n, at: i => (i < n ? Math.min(i, x.length) : i - n), block: () => 100 }); // 100は両方の長さを割り切る
      res[k] = diff(a, b.slice(n)); expect(res[k], k).toBeLessThan(1e-4);
    }
    log('再生し直しの差', res);
  });
  it('遅延は報告どおりで、設定で変わらない', () => {
    for (const k of names) expect(new FxUnit(k, SR).latency, k).toBe(k === 'vocal_dist' ? 24 : 0);
    const s = new Float32Array(2000); s[500] = 0.1;
    for (const oversampling of ['off', '2x', '4x']) { const y = one('vocal_dist', { drive: 0, tone: 20000, auto_gain: false, oversampling }, s); expect(y.reduce((m, v, i) => (Math.abs(v) > Math.abs(y[m]) ? i : m), 0), oversampling).toBe(524); }
  });
  it('つなぎ目で音が切れない(低い正弦波の段差で見る)', () => {
    const s = sine(110, 4), base = jumpMax(s), res: any = {}, ps: [string, any, Opt?][] = [
      ['reverse', { sync: '1/16', fade: 5 }], ['stutter', { rate: '1/64', gate: 1 }], ['stutter', { pitch: 5, window: '1/1' }], ['stutter', { window: 'hold' }, { auto: (i, u) => u.setParam('on', (i / 128 | 0) % 300 < 150 ? 1 : 0) }], ['stutter', { at_end: true }, { clip: 150000 }],
      ['glitch', { chance: 1, crush: 0, pitch: 7 }], ['pitch_bend', { direction: 'rise', range: 12 }, { clip: 150000 }], ['pitch_bend', { direction: 'drop', range: 12 }, { clip: 150000 }],
      ['pitch_bend', { direction: 'rise', range: 12, length: '1/4' }, { auto: (i, u) => u.setParam('amount', i > 50000 && i < 120000 ? 1 : 0) }], ['pitch_bend', { direction: 'drop', length: '1/4' }, { auto: (i, u) => u.setParam('amount', i > 50000 && i < 120000 ? 1 : 0) }],
      ['granular', { size: 30, pitch: 7 }], ['granular', { spray: 200 }, { auto: (i, u) => u.setParam('freeze', (i / 128 | 0) % 400 < 200 ? 1 : 0) }], ['rhythm_gate', { smooth: 3 }], ['rhythm_gate', { pattern: 'build', length: 1 }]];
    ps.forEach(([k, p, o], j) => {
      const loop: Opt = { ...o, at: i => (i < 100352 ? i + 777 : i - 60000) }, stop: Opt = { ...o, playing: i => i < 70016 || i > 90000 };
      for (const [m, q] of [['', o ?? {}], ['/loop', loop], ['/stop', stop]] as [string, Opt][]) { const v = jumpMax(one(k, p, s, q)) / base; res[k + j + m] = +v.toFixed(2); }
    });
    log('段差(もとの波の傾きの何倍か)', res); for (const k in res) expect(res[k], k).toBeLessThan(5); // 0.5の段差があれば69倍になる
  });
  it('処理時間', () => {
    const res: any = {}, z = sum(voice(180, 10), scale(noise(10), 0.02));
    for (const k of names) { one(k, HOT[k], z.slice(0, SR)); const t = performance.now(); one(k, HOT[k], z); res[k] = +((performance.now() - t) / 100).toFixed(2); }
    { const t = performance.now(); one('granular', { density: 16, pitch: 3 }, z); res['granular(16)'] = +((performance.now() - t) / 100).toFixed(2); }
    log('実時間に対する割合(%)', res); for (const k in res) expect(res[k], k).toBeLessThan(25);
  });
});

describe('vocal_dist', () => {
  const x = sine(1000, 1, 0.4), base = { tone: 20000, auto_gain: false }, H = (p: any, k: number, s = x) => { const y = one('vocal_dist', { ...base, ...p }, s).slice(24000); return dB(amp(y, 1000 * k), amp(y, 1000)); };
  it('6種で倍音が違い、driveで増える', () => {
    const res: any = {}; for (const type of spec.effects.vocal_dist.params.type.options!) { res[type] = [2, 3, 5].map(k => +H({ type, drive: 12 }, k).toFixed(1)); expect(H({ type, drive: 18 }, 3)).toBeGreaterThan(H({ type, drive: 0 }, 3) + 6); }
    log('倍音 2,3,5次(dB)', res);
    for (const t of ['soft_clip', 'hard_clip', 'wavefold']) expect(res[t][0]).toBeLessThan(-70); for (const t of ['overdrive', 'tube']) expect(res[t][0]).toBeGreaterThan(-35);
    expect(new Set(Object.values(res).map(String)).size).toBe(6);
  });
  it('thresholdで割れ始める高さが下がり、inputとoutputが効く', () => {
    const p = { type: 'hard_clip', drive: 0 }, pk = (q: any) => Math.max(...one('vocal_dist', { ...base, ...p, ...q }, x).slice(24000));
    expect(H({ ...p, threshold: 0 }, 3)).toBeLessThan(-80); expect(H({ ...p, threshold: -12 }, 3)).toBeGreaterThan(-20); expect(pk({ threshold: -12 })).toBeCloseTo(0.251, 1);
    expect(H({ ...p, input: 12 }, 3)).toBeGreaterThan(-25); expect(dB(pk({ output: -12 }), pk({}))).toBeCloseTo(-12, 1);
  });
  it('bitsで段数、rateで折り返しが変わる。24bit/48kHzは素通し', () => {
    const steps = (bits: number) => new Set(Array.from(one('vocal_dist', { ...base, type: 'hard_clip', drive: 12, bits }, sine(97, 1, 0.9)).slice(9000), v => +v.toFixed(3))).size;
    // 直流を除くフィルターの後で量子化するので、出力は段の上だけに乗る
    log('段数', [1, 2, 3, 4].map(steps)); expect([1, 2, 3, 4].map(steps)).toEqual([3, 5, 9, 17]);
    const y = one('vocal_dist', { ...base, type: 'hard_clip', drive: 0, rate: 6000 }, x).slice(24000), z = one('vocal_dist', { ...base, type: 'hard_clip', drive: 0 }, x).slice(24000); expect(dB(amp(y, 5000), amp(y, 1000))).toBeGreaterThan(-20); expect(dB(amp(z, 5000), amp(z, 1000))).toBeLessThan(-110);
  });
  it('オーバーサンプリングで折り返しが減る', () => {
    const f = 5300, s = sine(f, 1, 0.5), al = (oversampling: string, type: string) => { const y = one('vocal_dist', { ...base, type, drive: 18, oversampling }, s).slice(SR - 24000); let e = 0; for (let k = 5; k < 40; k++) { let a = k * f % SR; if (a > SR / 2) a = SR - a; if (k * f > SR / 2 && a < 18000 && Math.abs(a / f - Math.round(a / f)) > 0.03) e += amp(y, a) ** 2; } return +dB(Math.sqrt(e), amp(y, f)).toFixed(1); };
    const res: any = {}; for (const t of ['soft_clip', 'hard_clip', 'wavefold', 'digital']) res[t] = ['off', '2x', '4x'].map(o => al(o, t)); log('折り返し off/2x/4x (dB)', res);
    for (const t of ['soft_clip', 'hard_clip']) { expect(res[t][1]).toBeLessThan(res[t][0] - 5); expect(res[t][2]).toBeLessThan(res[t][1] - 5); }
  });
  it('toneで高域が減り、小さい音は平らに通る', () => {
    const n = noise(1, 0.05), a = one('vocal_dist', { ...base, drive: 0, tone: 1000 }, n), b = one('vocal_dist', { ...base, drive: 0 }, n); expect(dB(amp(a, 8000), amp(b, 8000))).toBeLessThan(-30);
    for (const f of [100, 5000, 12000, 18000]) { const s = sine(f, 1, 0.01); expect(dB(rms(one('vocal_dist', { ...base, drive: 0 }, s).slice(24000)), rms(s))).toBeCloseTo(0, 0); }
  });
  it('auto_gainで音量が元に戻り、無音の後も動かず、初めに大きな音が出ない', () => {
    const v = voice(200, 2, 0.1), res: any = {};
    for (const type of spec.effects.vocal_dist.params.type.options!) for (const drive of [6, 24, 48]) { const y = one('vocal_dist', { type, drive }, v); res[type + drive] = +dB(rms(y.slice(24000)), rms(v.slice(24000))).toFixed(2); expect(Math.abs(res[type + drive])).toBeLessThan(1.5); expect(Math.max(...y.slice(0, 4800).map(Math.abs))).toBeLessThan(0.6); }
    log('音量差(dB)', res); expect(dB(rms(one('vocal_dist', { type: 'hard_clip', drive: 24, auto_gain: false }, v)), rms(v))).toBeGreaterThan(10);
    const y = one('vocal_dist', { type: 'hard_clip', drive: 24 }, cat(v, new Float32Array(SR * 2), v)); expect(dB(rms(y.slice(SR * 4 + 2400, SR * 4 + 9600)), rms(v))).toBeLessThan(3);
  });
});

describe('整える', () => {
  it('deesser: 帯域だけを下げ、しきい値・幅・listenが効く', () => {
    const s = sum(sine(500, 1, 0.3), sine(6500, 1, 0.3)), y = (p: any) => one('deesser', p, s).slice(24000), at = (z: Float32Array, f: number) => dB(amp(z, f), 0.3);
    const a = y({ range: 8 }), b = y({ range: 20 }), c = y({ threshold: 0 }), l = y({ range: 20, listen: true }); log('6.5k/500Hz(dB)', at(a, 6500), at(b, 6500), at(b, 500), 'listen', at(l, 6500), at(l, 500));
    expect(at(a, 6500)).toBeCloseTo(-8, 0); expect(at(b, 6500)).toBeLessThan(-17); expect(Math.abs(at(b, 500))).toBeLessThan(0.3); expect(at(c, 6500)).toBeCloseTo(0, 1); expect(at(l, 6500)).toBeGreaterThan(-3); expect(at(l, 500)).toBeLessThan(-15);
    const v = voice(200, 1, 0.15); expect(Math.abs(dB(rms(one('deesser', { range: 20 }, v)), rms(v)))).toBeLessThan(0.2);
    const e = ess(1, 0.15); log('サ行の音の減り', dB(rms(one('deesser', { range: 12 }, e)), rms(e))); expect(dB(rms(one('deesser', { range: 12 }, e)), rms(e))).toBeLessThan(-5);
    const f = sine(3000, 1, 0.3), g = sine(10000, 1, 0.3), q = (z: Float32Array, fr: number) => dB(rms(one('deesser', { freq: fr, range: 12 }, z).slice(24000)), rms(z)); expect(q(f, 3000)).toBeLessThan(-10); expect(q(f, 12000)).toBeGreaterThan(-1); expect(q(g, 10000)).toBeLessThan(-10);
  });
  it('breath: 息だけを下げ、声・小さい声・子音は下げない', () => {
    const v = voice(200, 1), q = voice(160, 0.5, 0.02), b = breathNoise(0.5, 0.012), s = ess(0.15, 0.05), t = breathNoise(0.03, 0.05), z = new Float32Array(4800), x = cat(v, z, b, z, v, s, t, v, z, q), y = one('breath', { amount: 20 }, x);
    const g = (a: number, n: number) => dB(rms(y.slice(a, a + n)), rms(x.slice(a, a + n))); let p = 0; const at = (k: Float32Array) => { const o = p; p += k.length; return o; };
    const V = at(v); at(z); const B = at(b); at(z); const V2 = at(v), S = at(s), C = at(t), V3 = at(v); at(z); const Q = at(q);
    const r = { 声: g(V, SR), '息(出だし80ms)': g(B, 3840), 息: g(B + 4800, 19000), 次の声: g(V2, 4800), サ行: g(S, 7200), 短い子音: g(C, 1440), 声2: g(V3, SR), 小さい声: g(Q, 24000) }; log('breath', r);
    expect(r.息).toBeLessThan(-15); for (const k of ['声', '次の声', 'サ行', '短い子音', '声2', '小さい声'] as const) expect(Math.abs(r[k]), k).toBeLessThan(1);
    const loud = cat(v, z, breathNoise(0.5, 0.05)), h = (sensitivity: number) => dB(rms(one('breath', { amount: 20, sensitivity }, loud).slice(SR + 9600)), rms(loud.slice(SR + 9600))); expect(h(0)).toBeGreaterThan(-1); expect(h(1)).toBeLessThan(-12);
  });
  it('plosive: 低い突発だけを下げ、声の低域は残す', () => {
    const pop = gen(0.12, t => 0.8 * Math.sin(2 * Math.PI * 35 * t) * Math.exp(-t * 25)), v = voice(120, 1), z = new Float32Array(9600), x = cat(z, pop, z, v, z), y = one('plosive', {}, x), y30 = one('plosive', { amount: 30 }, x), y0 = one('plosive', { sensitivity: 0 }, scale(x, 0.1)), y1 = one('plosive', { sensitivity: 1 }, scale(x, 0.1));
    const g = (a: Float32Array, i: number, n: number, k = 1) => dB(rms(a.slice(i, i + n)), rms(x.slice(i, i + n)) * k), at = 9600, V = 9600 * 2 + 5760; log('plosive 突発/声/声の出だし', g(y, at, 5760), g(y30, at, 5760), g(y, V, SR), g(y, V, 4800), '感度0/1', g(y0, at, 5760, 0.1), g(y1, at, 5760, 0.1));
    expect(g(y, at, 5760)).toBeLessThan(-7); expect(g(y30, at, 5760)).toBeLessThan(g(y, at, 5760) - 1.5); expect(Math.abs(g(y, V, SR))).toBeLessThan(0.5); expect(g(y1, at, 5760, 0.1)).toBeLessThan(g(y0, at, 5760, 0.1) - 3);
    const mix = sum(cat(z, pop, z), sine(1000, 0.52, 0.1)), m = one('plosive', { amount: 30, sensitivity: 1 }, mix); expect(dB(amp(m.slice(9600, 15360), 1000), amp(mix.slice(9600, 15360), 1000))).toBeGreaterThan(-1);
    const lowp = (freq: number) => { const h = sum(gen(0.12, t => 0.8 * Math.sin(2 * Math.PI * 35 * t) * Math.exp(-t * 25)), gen(0.12, t => 0.1 * Math.sin(2 * Math.PI * 200 * t))), w = one('plosive', { freq, sensitivity: 1, amount: 30 }, h); return amp(w, 200); }; expect(lowp(300)).toBeLessThan(lowp(80) * 0.8);
  });
  it('leveler: 目標に寄せ、幅を超えず、無音を持ち上げない', () => {
    const t = 10 ** (-18 / 20), v = (a: number) => voice(200, 3, a), end = (a: number, p: any = {}) => dB(rms(one('leveler', p, v(a)).slice(SR * 2)), 1);
    const r = [end(t * 0.5), end(t * 2), end(t * 0.2), end(t * 0.5, { target: -12 }), end(t * 0.3, { range: 3 })]; log('leveler 出力(dB)', r); expect(r[0]).toBeCloseTo(-18, 0); expect(r[1]).toBeCloseTo(-18, 0); expect(r[2]).toBeCloseTo(-18 - 13.98 + 9, 0); expect(r[3]).toBeCloseTo(-15, 0); expect(r[4]).toBeCloseTo(-18 - 10.46 + 3, 0);
    const x = cat(v(t * 0.4), noise(3, 0.001)), y = one('leveler', {}, x); expect(dB(rms(y.slice(SR * 5)), rms(x.slice(SR * 5)))).toBeLessThan(0.3);
    const two = cat(v(t), v(t * 0.5)), k = (speed: number) => { const z = one('leveler', { speed }, two); return dB(rms(z.slice(SR * 3.1, SR * 3.3)), rms(two.slice(SR * 3.1, SR * 3.3))); }; expect(k(50)).toBeGreaterThan(k(2000) + 3);
  });
});

describe('speaker', () => {
  const res = (type: string, f: number, p: any = {}) => dB(rms(one('speaker', { type, drive: 0, ...p }, sine(f, 0.6, 0.01)).slice(9600)), 0.01 / Math.SQRT2);
  it('電話は300〜3400Hzだけを通し、種類で音が違う', () => {
    const m = res('telephone', 1000), t = [100, 300, 3400, 8000].map(f => +(res('telephone', f) - m).toFixed(1)); log('電話 100/300/3400/8000Hz', t); expect(t[0]).toBeLessThan(-30); expect(t[3]).toBeLessThan(-24); for (const v of [t[1], t[2]]) { expect(v).toBeLessThan(-1); expect(v).toBeGreaterThan(-9); }
    expect(res('radio', 5000) - res('radio', 1000)).toBeGreaterThan(-9); expect(res('megaphone', 1900) - res('megaphone', 700)).toBeGreaterThan(5);
    const v = voice(200, 2, 0.15), l: any = {}; for (const k of ['telephone', 'megaphone', 'radio', 'broken']) l[k] = +dB(rms(one('speaker', { type: k }, v)), rms(v)).toFixed(1); log('声の音量変化', l); for (const k in l) expect(Math.abs(l[k]), k).toBeLessThan(9);
  });
  it('drive・tone・output・noiseが効き、ノイズは声の無い所で消える', () => {
    const x = sine(800, 1, 0.3), th = (drive: number) => { const y = one('speaker', { drive }, x).slice(24000); return dB(amp(y, 2400), amp(y, 800)); }; expect(th(24)).toBeGreaterThan(th(0) + 10);
    const tilt = (tone: number) => res('radio', 4500, { tone }) - res('radio', 400, { tone }); expect(tilt(1)).toBeGreaterThan(tilt(-1) + 12); expect(res('radio', 1000, { output: -12 }) - res('radio', 1000)).toBeCloseTo(-12, 1);
    const s = cat(voice(200, 1), new Float32Array(SR * 3)), y = one('speaker', { noise: 1 }, s), z = one('speaker', { noise: 0 }, s), d = y.map((v, i) => v - z[i]); log('ノイズ 声あり/3秒後(dB)', dB(rms(d.slice(9600, SR))), dB(rms(d.slice(SR * 3.5)))); expect(dB(rms(d.slice(9600, SR)))).toBeGreaterThan(-50); expect(rms(d.slice(SR * 3.5))).toBe(0);
    const n = (from: number) => one('speaker', { type: 'broken', noise: 1 }, voice(200, 1), { from }); expect(diff(n(5000), n(5000))).toBe(0); expect(diff(n(5000), n(90000))).toBeGreaterThan(0.01);
  });
});

describe('拍に合わせるもの', () => {
  const x = noise(4, 0.5), S = 6000;
  it('reverse: 直前の1区間が逆に鳴る。長さとつなぎが効く', () => {
    for (const [sync, N] of [['1/16', 6000], ['1/8', 12000], ['1/4', 24000]] as const) { const y = one('reverse', { sync }, x), w = 400; expect(corr(y.slice(N * 3 + w, N * 4), x.slice(N * 2, N * 3 - w).reverse()), sync).toBeGreaterThan(0.999); expect(rms(y.slice(300, N))).toBe(0); }
    const e = (fade: number) => diff(one('reverse', { sync: '1/16', fade }, x).slice(18000 + 1000, 18000 + 2000), x.slice(12000, 18000).reverse().slice(1000, 2000)); expect(e(1)).toBe(0); expect(e(50)).toBeGreaterThan(0.05);
  });
  it('途中から再生しても、同じ位置で同じ音になる', () => {
    const at = 24000 + 3111, ps: [string, any, Opt?, number?][] = [['reverse', { sync: '1/16' }], ['stutter', { window: '1/4' }], ['stutter', { at_end: true, length: '1/2' }, { clip: 180000 }], ['glitch', { chance: 1 }], ['pitch_bend', {}, { clip: 180000 }], ['pitch_bend', { direction: 'rise' }, { clip: 180000 }], ['granular', { spray: 60, pitch: 3 }], ['rhythm_gate', { pattern: 'tresillo' }], ['rhythm_gate', { pattern: 'build' }]];
    for (const [k, p, o] of ps) { const a = one(k, p, x, o), b = one(k, p, x.slice(at), { ...o, from: at }); expect(diff(a.slice(60000), b.slice(60000 - at)), k).toBeLessThan(1e-5); }
    // 1小節のループを回しても升目がずれない
    for (const k of ['reverse', 'glitch', 'rhythm_gate']) { const s = cat(x.slice(0, 96000), x.slice(0, 96000)), y = one(k, HOT[k], s, { at: i => i % 96000 }), a = one(k, HOT[k], x); expect(diff(y.slice(96000 + 24000), a.slice(24000, 96000)), k + ' loop').toBeLessThan(k === 'glitch' ? 1e-4 : 1e-5); }
  });
  it('stutter: 窓の頭の断片をくり返し、gate・pitch・on・holdが効く', () => {
    const y = one('stutter', { rate: '1/16', window: '1/2', gate: 0.8 }, x); const w0 = 48000, a = x.slice(w0 + 200, w0 + 4000); for (let r = 0; r < 8; r++) expect(corr(y.slice(w0 + r * S + 200, w0 + r * S + 4000), a), 'r' + r).toBeGreaterThan(0.999); expect(rms(y.slice(w0 + 4900, w0 + 5900))).toBe(0); expect(corr(y.slice(96200, 100000), a)).toBeLessThan(0.1);
    const s = one('stutter', { pitch: 2, gate: 1 }, sine(440, 2)); for (const r of [1, 3, 6]) { const f = freq(s.slice(w0 + r * S + 300, w0 + (r + 0.6) * S)); expect(1200 * Math.log2(f / 440), 'step ' + r).toBeGreaterThan(200 * r - 25); expect(1200 * Math.log2(f / 440)).toBeLessThan(200 * r + 25); }
    const off = one('stutter', { on: 0 }, x); expect(diff(off, x)).toBe(0);
    const h = one('stutter', { window: 'hold', gate: 0.9 }, x, { auto: (i, u) => u.setParam('on', i >= 30000 && i < 170000 ? 1 : 0) }), b = x.slice(30200, 35000); for (const r of [1, 5, 12, 22]) expect(corr(h.slice(30000 + r * S + 200, 30000 + r * S + 5000), b), 'hold' + r).toBeGreaterThan(0.999); expect(diff(h.slice(172000), x.slice(172000))).toBe(0);
  });
  it('stutter: at_end はクリップの終わりだけ', () => {
    const clip = 150000, y = one('stutter', { at_end: true, length: '1/4', rate: '1/16' }, x, { clip }), t = clip - BEAT; expect(diff(y.slice(0, t), x.slice(0, t))).toBe(0);
    for (const r of [1, 2, 3]) expect(corr(y.slice(t + r * S + 200, t + r * S + 5000), x.slice(t + 200, t + 5000))).toBeGreaterThan(0.999); expect(diff(y.slice(clip + 300), x.slice(clip + 300))).toBe(0);
  });
  it('glitch: 同じ場所では同じことが起き、割合・種類・パターンが効く', () => {
    const cells = (p: any, s = x) => { const y = one('glitch', { repeat: 0, reverse: 0, crush: 0, pitch: 0, ...p }, s); let k = 0; for (let j = 4; j < 32; j++) if (diff(y.slice(j * S + 400, (j + 1) * S), s.slice(j * S + 400, (j + 1) * S)) > 1e-3) k++; return k; };
    const r = [0, 0.3, 0.6, 1].map(chance => cells({ chance, repeat: 1 })); log('28升のうち起きた数(割合0/.3/.6/1)', r); expect(r[0]).toBe(0); expect(r[3]).toBe(28); expect(r[1]).toBeGreaterThan(2); expect(r[1]).toBeLessThan(r[2]); for (const p of ['reverse', 'crush', 'pitch']) expect(cells({ chance: 1, [p]: 1 }), p).toBeGreaterThan(20);
    const y = one('glitch', { chance: 1, repeat: 0, reverse: 1, crush: 0, pitch: 0 }, x); expect(corr(y.slice(5 * S + 300, 6 * S), x.slice(4 * S, 5 * S - 300).reverse())).toBeGreaterThan(0.999);
    const z = one('glitch', { chance: 1, repeat: 1, reverse: 0, crush: 0, pitch: 0 }, x), rep = [2, 3, 4, 8].map(d => corr(z.slice(7 * S + 300, 7 * S + S / d - 100), z.slice(7 * S + S / d + 300, 7 * S + 2 * S / d - 100))); expect(Math.max(...rep)).toBeGreaterThan(0.95);
    expect(diff(one('glitch', HOT.glitch, x), one('glitch', { ...HOT.glitch, seed: 2 }, x))).toBeGreaterThan(0.1); expect(diff(one('glitch', HOT.glitch, x), one('glitch', { ...HOT.glitch, rate: '1/8' }, x))).toBeGreaterThan(0.1);
  });
  it('pitch_bend: クリップの終わりで音程が動く', () => {
    const s = sine(880, 4), clip = 150000, N = 48000, at = (p: any, u: number) => { const y = one('pitch_bend', { range: 12, curve: 1, length: '1/2', ...p }, s, { clip }), c = clip - N + Math.round(u * N); return 12 * Math.log2(freq(y.slice(c - 700, c + 700)) / 880); };
    const d = [0.25, 0.5, 0.75, 0.95].map(u => +at({}, u).toFixed(2)); log('drop の音程(半音) 理想 -3,-6,-9,-11.4', d); [-3, -6, -9, -11.4].forEach((v, i) => expect(Math.abs(d[i] - v)).toBeLessThan(0.4));
    const q = [0.25, 0.5, 0.75, 0.95].map(u => +at({ direction: 'rise' }, u).toFixed(2)); log('rise', q); [3, 6, 9, 11.4].forEach((v, i) => expect(Math.abs(q[i] - v)).toBeLessThan(0.6));
    expect(at({ curve: 4 }, 0.5)).toBeGreaterThan(-1.2); expect(Math.abs(at({ range: 5 }, 0.95) + 4.75)).toBeLessThan(0.3); expect(Math.abs(at({ length: '1/8' }, 0.5))).toBeLessThan(0.05);
    const y = one('pitch_bend', {}, s, { clip }); expect(diff(y.slice(0, clip - N), s.slice(0, clip - N))).toBe(0); expect(rms(y.slice(clip + 10))).toBe(0);
    const u = one('pitch_bend', { direction: 'rise' }, x, { clip }); expect(diff(u.slice(clip + 10), x.slice(clip + 10))).toBe(0); // 上げた後は、ちょうど元の位置に戻る
    expect(diff(one('pitch_bend', { at_end: false }, s, { clip }), s)).toBe(0);
  });
  it('pitch_bend: トラックでは amount で動く', () => {
    const s = sine(880, 4), y = (direction: string, hold = 1) => one('pitch_bend', { direction, range: 7, length: '1/4' }, s, { auto: (i, u) => u.setParam('amount', i >= 48000 && i < 144000 ? hold : 0) }), st = (z: Float32Array, a: number) => { const v: number[] = []; for (let k = 0; k < 9; k++) v.push(12 * Math.log2(freq(z.slice(a + k * 1500, a + k * 1500 + 1400)) / 880)); return v.sort((p, q) => p - q)[4]; };
    const r = [st(y('drop'), 90000), st(y('rise'), 90000)]; log('amount=1 の音程(半音)', r); expect(Math.abs(r[0] + 7)).toBeLessThan(0.2); expect(Math.abs(r[1] - 7)).toBeLessThan(0.2); expect(Math.abs(st(y('drop', 0.5), 90000) + 7 * 0.5 ** 1.5)).toBeLessThan(0.2); expect(diff(y('drop').slice(145000), s.slice(145000))).toBe(0);
  });
  it('granular: 音程・散らばり・広がり・停止・逆再生・粒の長さ・密度が効く', () => {
    const s = sine(440, 3), pk = (pitch: number) => 12 * Math.log2(freq(one('granular', { pitch, spray: 0, spread: 0, density: 1, size: 200 }, s).slice(48000 + 2400, 48000 + 7200)) / 440); for (const k of [0, 12, -12, 7]) expect(Math.abs(pk(k) - k), 'pitch' + k).toBeLessThan(0.05); // 粒1つの中で測る
    const o = one('granular', { spray: 0, spread: 0 }, s); log('そのまま重ねた時の音量差', dB(rms(o.slice(48000)), rms(s))); expect(Math.abs(dB(rms(o.slice(48000)), rms(s)))).toBeLessThan(0.5);
    const w = (spread: number) => { const [a, b] = run('granular', { spread, spray: 100 }, x); return corr(a.slice(48000), b.slice(48000)); }; expect(w(0)).toBeGreaterThan(0.999); expect(w(1)).toBeLessThan(0.8);
    const late = (spray: number) => corr(one('granular', { spray, spread: 0 }, x).slice(48000), x.slice(48000)); expect(late(0)).toBeGreaterThan(0.99); expect(late(300)).toBeLessThan(0.3);
    const t = cat(sine(440, 1.5), new Float32Array(SR * 2.5)), fz = one('granular', { spray: 100 }, t, { auto: (i, u) => u.setParam('freeze', i > 60000 && i < 168000 ? 1 : 0) }); log('止めた1.5秒後(dB)', dB(rms(fz.slice(140000, 160000)))); expect(rms(fz.slice(140000, 160000))).toBeGreaterThan(0.1); expect(rms(fz.slice(190000))).toBe(0);
    const ps = [{ size: 20 }, { size: 250 }, { density: 1 }, { density: 14 }, { reverse: 1 }, { pitch_random: 7 }].map(p => one('granular', p, x)); for (let i = 0; i < ps.length; i++) for (let j = 0; j < i; j++) expect(diff(ps[i], ps[j])).toBeGreaterThan(0.05);
    const am = (density: number) => { const y = one('granular', { density, spray: 0, spread: 0 }, sine(3000, 2)); let lo = 9, hi = 0; for (let i = 48000; i < 90000; i += 480) { const v = rms(y.slice(i, i + 480)); lo = Math.min(lo, v); hi = Math.max(hi, v); } return lo / hi; }; expect(am(1)).toBeLessThan(0.1); expect(am(8)).toBeGreaterThan(0.9);
  });
  it('rhythm_gate: 形が拍に合い、パターン・depth・length・smoothが効く', () => {
    const one1 = new Float32Array(SR * 4.5).fill(1), y = (p: any) => one('rhythm_gate', p, one1), sh = (pattern: string, m = 16) => { const z = y({ pattern }); return Array.from({ length: m }, (_, k) => (z[(k + 16) * S / (m / 16) / 1 + S / (m / 16) * 0.25] > 0.5 ? 'x' : '.')).join(''); };
    expect(sh('all')).toBe('x'.repeat(16)); expect(sh('offbeat')).toBe('.x'.repeat(8)); expect(sh('gallop')).toBe('x.xx'.repeat(4)); expect(sh('tresillo')).toBe('x..x..x.'.repeat(2)); expect(sh('dotted')).toBe('x..x..x..x..x.x.');
    const b = y({ pattern: 'build' }), rises = (a: number, e: number) => { let k = 0; for (let i = a + 1; i < e; i++) if (b[i - 1] < 0.5 && b[i] >= 0.5) k++; return k; }; expect([rises(24000, 48000), rises(48000, 72000), rises(72000, 96000)]).toEqual([4, 8, 16]);
    const a = y({ length: 0.25, depth: 0.5 }), k = 96000; expect(a[k + 750]).toBeCloseTo(1, 5); expect(a[k + 3000]).toBeCloseTo(0.5, 5); expect(y({ length: 0.75 })[k + 3000]).toBeCloseTo(1, 5);
    const rise = (smooth: number) => { const z = y({ smooth }); let i = k; while (z[i] < 0.9) i++; return i - k; }; expect(rise(20)).toBeGreaterThan(rise(1) * 10); const f = y({ length: 1 }); expect(Math.min(...f.slice(k + 10, k + 20000))).toBe(1);
  });
});

describe('エンジンの中で', () => {
  it('クリップに12種を挿しても、処理の分け方で変わらず、終わりの後は無音になる', () => {
    const v = voice(200, 2), tr = (o: any): any => ({ type: 'audio', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
    const play = (type: string, params: any, block: number) => {
      const e = new Engine(SR); e.addAsset('m', { sampleRate: SR, channels: [v], length: v.length });
      const clip = { type: 'audio', track_id: 'A', name: '', media_id: 'm', start: 960, offset: 0, length: SR * 1.5, gain_db: 0, fade_in: 0, fade_out: 0, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, effects: type ? { f: { type, bypass: false, mix: 1, order: 0, params } } : {} };
      e.setProject({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: false, start: 0, end: 3840 }, markers: {}, tracks: { M: tr({ type: 'master', output: '' }), A: tr({}) }, clips: { c: clip }, samplers: {} } as any as Project); e.play(0);
      const L = new Float32Array(SR * 4), a = new Float32Array(block), b = new Float32Array(block); for (let i = 0; i < L.length; i += block) { const k = Math.min(block, L.length - i); e.process(a, b, k); L.set(a.subarray(0, k), i); } return L;
    };
    const dry = play('', {}, 128);
    for (const k of names) { const p = { ...HOT[k], ...(k === 'stutter' ? { at_end: true } : {}) }, a = play(k, p, 128), b = play(k, p, 97); expect(diff(a, b), k).toBeLessThan(1e-5); if (k !== 'breath' && k !== 'plosive') expect(diff(a, dry), k).toBeGreaterThan(1e-3); expect(rms(a.slice(SR * 3)), k).toBeLessThan(1e-6); }
  });
});
