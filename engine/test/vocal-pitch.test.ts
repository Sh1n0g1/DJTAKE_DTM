import { afterAll, describe, expect, it } from 'vitest';
import { Engine, type Asset, type Project, type Track } from '../src/index.ts';
import { Biquad, Rand, fft, polyBlep } from '../src/dsp.ts';
import { FxUnit } from '../src/effects.ts';
import { PitchTrack, QUALITY } from '../src/vocal/psola.ts';
import type { FxContext } from '../src/fxbase.ts';

const SR = 48000, Q = ['low_latency', 'balanced', 'high'] as const, hz = (m: number) => 440 * 2 ** ((m - 69) / 12), midi = (f: number) => 69 + 12 * Math.log2(f / 440);
const log: string[] = [], note = (s: string) => log.push(s); afterAll(() => console.log('\n[測定値]\n' + log.join('\n')));
const FORM = [[730, 80], [1150, 90], [2600, 130], [3500, 180]];
/** 合成の声: 声門の波(帯域を限ったのこぎり波を丸めたもの)を、母音の共鳴に通す。f は時刻(秒)→Hz、0なら無音 */
function sing(f: (t: number) => number, sec: number, form = FORM, breath = 0.003) {
  const n = Math.round(sec * SR), x = new Float32Array(n), bq = form.map(([c, w]) => { const b = new Biquad(); b.set('bp', c, c / w, 0, SR); return b; }), rnd = new Rand(7); let ph = 0, lp = 0, a = 0;
  for (let i = 0; i < n; i++) {
    const hz = f(i / SR), on = hz > 0 ? 1 : 0; a += (on - a) * 0.003; const dt = (hz || 100) / SR; ph += dt; if (ph >= 1) ph--;
    lp += (-(2 * ph - 1 - polyBlep(ph, dt)) - lp) * 0.25; const s = (lp + rnd.bi() * breath) * a; let y = 0; bq.forEach((b, k) => y += b.run(s, 0) * [1, 0.7, 0.4, 0.25][k]); x[i] = y * 0.5;
  }
  return x;
}
const hiss = (sec: number, a = 0.1) => { const r = new Rand(3), b = new Biquad(); b.set('hp', 4000, 0.7, 0, SR); return Float32Array.from({ length: Math.round(sec * SR) }, () => b.run(r.bi() * a, 0)); };
const cat = (...x: Float32Array[]) => { const o = new Float32Array(x.reduce((s, v) => s + v.length, 0)); let i = 0; for (const v of x) { o.set(v, i); i += v.length; } return o; };
function fx(type: string, params: any, x: Float32Array, o: { block?: (i: number) => number; ctx?: (i: number) => Partial<FxContext> } = {}) {
  const u = new FxUnit(type, SR); u.setParams(params); const L = x.slice(), R = x.slice();
  for (let i = 0, k = 0; i < L.length;) { const n = Math.min(o.block?.(k++) ?? 128, 128, L.length - i); u.process(L.subarray(i, i + n), R.subarray(i, i + n), n, { bpm: 120, tick: 0, ticksPerSample: 0.04, playing: true, key: 'C', scale: 'major', ...o.ctx?.(i) }); i += n; }
  return { L, R, lat: u.latency };
}
/** [a,b)秒の平均の基本周波数。guess の近くだけを、何周期も離れた自己相関で測る */
function f0(x: Float32Array, a: number, b: number, guess: number, range = 0.8) {
  const s = Math.round(a * SR), n = Math.round((b - a) * SR); let P = SR / guess, w = range / 12;
  for (const mul of [1, 3, 8]) {
    if (P * mul * 1.1 > n * 0.5) break; const lo = Math.floor(P * mul * (1 - w)), hi = Math.ceil(P * mul * (1 + w)), W = n - hi - 2, r = (g: number) => { let xy = 0, xx = 0, yy = 0; for (let i = 0; i < W; i++) { const u = x[s + i], v = x[s + i + g]; xy += u * v; xx += u * u; yy += v * v; } return xy / Math.sqrt(xx * yy + 1e-20); };
    let g = lo, v = -2; for (let k = lo; k <= hi; k++) { const c = r(k); if (c > v) { v = c; g = k; } }
    const l = r(g - 1), h = r(g + 1); P = (g + (l - h) / (2 * (l - 2 * v + h))) / mul; w = 0.02 / mul;
  }
  return SR / P;
}
const cents = (x: Float32Array, a: number, b: number, m: number, range?: number) => (midi(f0(x, a, b, hz(m), range)) - m) * 100;
/** 対数の周波数の上での、なめらかなスペクトルの形(dB)。1/8半音ごと */
function envelope(x: Float32Array, a: number, b: number) {
  const N = 32768, re = new Float64Array(N), im = new Float64Array(N), s = Math.round(a * SR), n = Math.min(N, Math.round((b - a) * SR)); for (let i = 0; i < n; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)); fft(re, im);
  const out: number[] = []; for (let k = 0; k < 480; k++) { const c = 250 * 2 ** (k / 96); let e = 0, w = 0; for (let j = Math.floor(c * 0.75 * N / SR); j < c * 1.25 * N / SR; j++) { const d = (j * SR / N / c - 1) / 0.1, g = Math.exp(-d * d); e += g * (re[j] ** 2 + im[j] ** 2); w += g; } out.push(10 * Math.log10(e / w + 1e-15)); } return out;
}
/** 声質が何半音動いたか。スペクトルの形が一番重なるずれ */
function formantShift(a: number[], b: number[]) {
  let best = 0, v = -2; for (let d = -160; d <= 160; d++) { let sx = 0, sy = 0, xx = 0, yy = 0, xy = 0, n = 0; for (let i = 0; i < a.length; i++) { const j = i + d; if (j < 0 || j >= b.length) continue; sx += a[i]; sy += b[j]; xx += a[i] ** 2; yy += b[j] ** 2; xy += a[i] * b[j]; n++; } const c = (xy - sx * sy / n) / Math.sqrt((xx - sx * sx / n) * (yy - sy * sy / n)); if (c > v) { v = c; best = d; } } return best / 8;
}
const rms = (x: Float32Array, a = 0, b = x.length / SR) => { let s = 0; const i0 = Math.round(a * SR), i1 = Math.round(b * SR); for (let i = i0; i < i1; i++) s += x[i] ** 2; return Math.sqrt(s / (i1 - i0)); };
const jump = (x: Float32Array) => { let m = 0; for (let i = 2; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2])); return m; };
const same = (x: Float32Array, y: Float32Array, lat: number, a: number, b: number) => { let m = 0; for (let i = Math.round(a * SR); i < b * SR; i++) m = Math.max(m, Math.abs(y[i + lat] - x[i])); return m; };
const HARD = { mode: 'hard', speed: 0, amount: 1, scale: 'chromatic', key: 'C' };

describe('音程の補正', () => {
  it('目標の音に合う(品質ごと、低い声から高い声まで)', () => {
    for (const quality of Q) { let worst = 0; const all: string[] = []; for (const m of [43, 48, 55, 60, 67, 72, 79, 82]) { const y = fx('vocal_tune', { ...HARD, quality }, sing(() => hz(m + 0.37), 0.8)).L, c = cents(y, 0.25, 0.75, m); worst = Math.max(worst, Math.abs(c)); all.push(c.toFixed(1)); } note(`補正後のずれ(cent) ${quality}: ${all.join(' ')}`); expect(worst).toBeLessThan(4); }
  });
  it('検出の精度: 補正なし・微調整だけなら元の音程+微調整', () => {
    const e: number[] = []; for (const m of [45.3, 52.8, 60.45, 69.2, 76.6]) e.push(cents(fx('voice', { fine: 25 }, sing(() => hz(m), 0.8)).L, 0.25, 0.75, m + 0.25)); note(`移調の誤差(cent): ${e.map(v => v.toFixed(2)).join(' ')}`); for (const v of e) expect(Math.abs(v)).toBeLessThan(4);
  });
  it('雑音の混じった声の検出と、雑音だけの時に有声と間違えないこと', () => {
    const scan = (x: Float32Array, q: typeof Q[number], f: (t: number, period: number) => void) => { const T = QUALITY[q], p = new PitchTrack(SR, T); for (let i = 0; i < x.length; i++) if (p.push(x[i])) { const v = p.at(p.idx - T.med); f(v ? i - p.half(v) - T.med * p.hop : i, v); } };
    for (const q of Q) {
      const e: number[] = []; let bad = 0, n = 0, f = 0; const r = new Rand(5);
      for (const m of [43, 48, 55, 62, 70, 80]) scan(sing(t => hz(m + 0.5 * Math.sin(35 * t)), 1, FORM, 0).map(v => v + r.bi() * 0.02), q, (t, P) => { if (t < 9600) return; n++; const c = P ? Math.abs(midi(SR / P) - m - 0.5 * Math.sin(35 * t / SR)) * 100 : 999; if (c > 100) bad++; else e.push(c); });
      scan(Float32Array.from({ length: SR * 3 }, () => r.bi() * 0.1), q, (_t, P) => { if (P) f++; }); e.sort((a, b) => a - b);
      note(`検出 ${q}: ずれの中央値 ${e[e.length >> 1].toFixed(1)}cent、95% ${e[Math.floor(e.length * 0.95)].toFixed(1)}cent、外れ・見逃し ${(bad / n * 100).toFixed(1)}%、白色雑音を有声とした枠 ${f}`); expect(bad / n).toBeLessThan(0.03); expect(f).toBe(0);
    }
  });
  it('スケールとキー、曲のキーの変更、自作のスケール', () => {
    const x = sing(() => hz(61.2), 1.2); // C#4の少し上
    expect(Math.abs(cents(fx('vocal_tune', { ...HARD, key: 'C', scale: 'major' }, x).L, 0.3, 1, 62))).toBeLessThan(4);
    expect(Math.abs(cents(fx('vocal_tune', { ...HARD, key: 'C#', scale: 'major' }, x).L, 0.3, 1, 61))).toBeLessThan(4);
    const y = fx('vocal_tune', { ...HARD, key: 'project', scale: 'project' }, x, { ctx: i => ({ key: i < 0.6 * SR ? 'C' : 'C#', scale: 'major' }) }).L; expect(Math.abs(cents(y, 0.25, 0.55, 62))).toBeLessThan(4); expect(Math.abs(cents(y, 0.8, 1.15, 61))).toBeLessThan(4);
    const only = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`note_${i}`, i === 7])); expect(Math.abs(cents(fx('vocal_tune', { ...HARD, scale: 'custom', ...only }, x).L, 0.3, 1, 55))).toBeLessThan(4);
  });
  it('hardは滑る声を階段にし、naturalはビブラートを残して中心を寄せる。vibratoで揺れを変える', () => {
    const y = fx('vocal_tune', HARD, sing(t => hz(60 + 4 * t), 1.2)).L; let off = 0, n = 0; for (let t = 0.2; t < 1.1; t += 0.02) { const m = midi(f0(y, t, t + 0.04, hz(60 + 4 * (t - 0.02)), 1)); if (Math.abs(m - Math.round(m)) > 0.12) off++; n++; } note(`hardで半音の段から外れた窓: ${off}/${n}(段の変わり目を含む)`); expect(off / n).toBeLessThan(0.25);
    const vib = sing(t => hz(60.35 + 0.4 * Math.sin(2 * Math.PI * 5.5 * t)), 2.5), stat = (x: Float32Array) => { const v: number[] = []; for (let t = 1.2; t < 2.29; t += 0.0101) v.push(midi(f0(x, t, t + 0.03, hz(60.2), 1))); const s = [...v].sort((a, b) => a - b); return [v.reduce((a, b) => a + b) / v.length, (s[Math.floor(v.length * 0.97)] - s[Math.floor(v.length * 0.03)]) / 2]; };
    const [m0, d0] = stat(vib), [m1, d1] = stat(fx('vocal_tune', { mode: 'natural', amount: 1, speed: 80, scale: 'chromatic' }, vib).L), [, d2] = stat(fx('vocal_tune', { mode: 'natural', amount: 1, speed: 80, vibrato: 0, scale: 'chromatic' }, vib).L), [, d3] = stat(fx('vocal_tune', { mode: 'natural', amount: 1, speed: 80, vibrato: 2, scale: 'chromatic' }, vib).L), [m4, d4] = stat(fx('vocal_tune', { ...HARD, vibrato: 0, scale: 'major' }, vib).L);
    note(`ビブラート(中心のずれcent/深さcent): 元 ${((m0 - 60) * 100).toFixed(0)}/${(d0 * 100).toFixed(0)} natural ${((m1 - 60) * 100).toFixed(0)}/${(d1 * 100).toFixed(0)} vibrato0 ${(d2 * 100).toFixed(0)} vibrato2 ${(d3 * 100).toFixed(0)} hard ${((m4 - 60) * 100).toFixed(0)}/${(d4 * 100).toFixed(0)}`);
    expect(Math.abs(m1 - 60)).toBeLessThan(0.1); expect(d1).toBeGreaterThan(d0 * 0.75); expect(d2).toBeLessThan(d0 * 0.4); expect(d3).toBeGreaterThan(d0 * 1.5); expect(d4).toBeLessThan(0.05);
  });
  it('robotは一定の音程。midiはctx.notesを追い、音が無い間は素通し', () => {
    const x = sing(t => hz(58 + 3 * t), 1.5), y = fx('vocal_tune', { mode: 'robot', robot_note: 48 }, x).L; expect(Math.abs(cents(y, 0.3, 0.7, 48))).toBeLessThan(4); expect(Math.abs(cents(y, 1, 1.4, 48))).toBeLessThan(4);
    const z = fx('vocal_tune', { mode: 'midi', amount: 1, speed: 0 }, x, { ctx: i => ({ notes: i < 0.5 * SR ? [] : i < SR ? [64] : [67] }) }); expect(same(x, z.L, z.lat, 0, 0.48)).toBe(0); expect(Math.abs(cents(z.L, 0.62, 0.98, 64))).toBeLessThan(4); expect(Math.abs(cents(z.L, 1.12, 1.48, 67))).toBeLessThan(4);
  });
});

describe('ピッチとフォルマント', () => {
  // 声質は、倍音の位置の偏りが消えるよう、音程を大きく揺らした声の平均で測る
  const x = sing(() => hz(50), 1.4), w = sing(t => hz(52 + 4 * Math.sin(2 * Math.PI * 1.5 * t)), 1.4), e0 = envelope(w, 0.4, 1.08);
  it('音程だけを動かすと、声質と長さは変わらない', () => {
    const s: string[] = []; for (const quality of Q) for (const pitch of [-7, -4, 4, 7, 12]) { const y = fx('voice', { pitch, quality }, x).L, d = formantShift(e0, envelope(fx('voice', { pitch, quality }, w).L, 0.44, 1.12)), c = cents(y, 0.45, 1.05, 50 + pitch); s.push(`${pitch}:${d.toFixed(1)}st/${c.toFixed(1)}c/${(20 * Math.log10(rms(y, 0.4, 1) / rms(x, 0.4, 1))).toFixed(1)}dB`); expect(Math.abs(d)).toBeLessThan(1); expect(Math.abs(c)).toBeLessThan(5); }
    note(`ピッチ移動 → フォルマントのずれ/音程の誤差/音量の差(品質順に5つずつ): ${s.join(' ')}`);
    const v = cat(new Float32Array(9600), sing(() => 200, 0.5), new Float32Array(14400)), y = fx('voice', { pitch: 7 }, v), on = (z: Float32Array) => z.findIndex(a => Math.abs(a) > 0.02), end = (z: Float32Array) => z.length - 1 - [...z].reverse().findIndex(a => Math.abs(a) > 0.02), a = (on(y.L) - on(v) - y.lat) / 48, b = (end(y.L) - end(v) - y.lat) / 48;
    note(`+7半音での始まり・終わりのずれ(ms): ${a.toFixed(1)} ${b.toFixed(1)}`); expect(Math.abs(a)).toBeLessThan(8); expect(Math.abs(b)).toBeLessThan(12);
  });
  it('フォルマントだけを動かすと、音程は変わらない', () => {
    const s: string[] = []; for (const quality of Q) for (const formant of [-8, -4, 3, 6]) { const y = fx('voice', { formant, quality }, x).L, d = formantShift(e0, envelope(fx('voice', { formant, quality }, w).L, 0.44, 1.12)), c = cents(y, 0.45, 1.05, 50); s.push(`${formant}:${d.toFixed(1)}st/${c.toFixed(1)}c`); expect(Math.abs(d - formant)).toBeLessThan(1.3); expect(Math.abs(c)).toBeLessThan(4); }
    note(`フォルマント移動 → 実際のずれ/音程の誤差: ${s.join(' ')}`);
    const y = fx('voice', { pitch: 6, formant_preserve: false }, w).L; expect(Math.abs(formantShift(e0, envelope(y, 0.44, 1.12)) - 6)).toBeLessThan(1);
  });
});

describe('素通し・遅延・つなぎ目', () => {
  it('無声音・息・無音は、サンプル単位で元のまま。報告した遅延と一致', () => {
    const br = hiss(0.5, 0.02), x = cat(hiss(0.5), new Float32Array(4800), br, sing(() => 180, 0.5), hiss(0.4));
    for (const quality of Q) for (const [t, p] of [['vocal_tune', { ...HARD }], ['voice', { pitch: 5 }]] as const) { const y = fx(t, { ...p, quality }, x); expect(same(x, y.L, y.lat, 0, 1.08)).toBe(0); expect(same(x, y.L, y.lat, 1.65, 1.9)).toBe(0); }
    const click = new Float32Array(9600); click[1000] = 0.5; const at = Q.map(quality => { const y = fx('voice', { pitch: 3, quality }, click); expect(y.L.findIndex(v => Math.abs(v) > 0.1) - 1000).toBe(y.lat); const h = fx('harmony', { quality, v1_on: false }, click); expect(h.L.findIndex(v => Math.abs(v) > 0.1) - 1000).toBe(h.lat); return y.lat; });
    note(`遅延の実測(サンプル): ${at.join(' ')}`); expect(at[0]).toBeLessThanOrEqual(960);
    expect(fx('vocoder', {}, click).lat).toBe(0);
  });
  // 声は周期ごとに似ているので、1周期(約300サンプル)より狭い範囲だけを探す
  it('有声音の中身も、報告した遅延に揃う', () => {
    const x = sing(t => hz(52 + Math.sin(3 * t)), 1); for (const quality of Q) { const y = fx('voice', { fine: 0.01, quality }, x); let best = 0, v = -1; for (let d = y.lat - 130; d <= y.lat + 130; d += 4) { let c = 0; for (let i = 14400; i < 38400; i += 3) c += x[i] * y.L[i + d]; if (c > v) { v = c; best = d; } } note(`有声音の遅延の差 ${quality}: ${best - y.lat}サンプル`); expect(Math.abs(best - y.lat)).toBeLessThan(60); }
  });
  const song = () => cat(hiss(0.15, 0.05), sing(t => hz(57 + 2 * t + 0.3 * Math.sin(34 * t)), 0.5), new Float32Array(3000), sing(t => hz(64 - 3 * t), 0.4), hiss(0.2, 0.05));
  it('ブロックの分け方で変わらない', () => {
    const x = song(), r = new Rand(5), cut = Array.from({ length: 9999 }, () => 1 + Math.floor(r.next() * 128));
    for (const quality of Q) for (const [t, p] of [['vocal_tune', { speed: 20 }], ['voice', { pitch: 4, formant: 3 }], ['harmony', { v1_on: true, v2_on: true, v3_on: true, v4_on: true }], ['vocoder', { carrier: 'supersaw', chord: 'project_triad' }]] as const) { const a = fx(t, { ...p, quality }, x), b = fx(t, { ...p, quality }, x, { block: i => cut[i] }); expect(a.L).toEqual(b.L); expect(a.R).toEqual(b.R); }
  }, 60000);
  it('プチ音・NaNが無い', () => {
    const x = song(), j0 = jump(x), s: string[] = []; for (const quality of Q) for (const [t, p] of [['vocal_tune', HARD], ['voice', { pitch: 5 }], ['voice', { pitch: -7, formant: -4 }], ['voice', { formant: 5 }]] as const) { const y = fx(t, { ...p, quality }, x).L; expect(y.every(Number.isFinite)).toBe(true); s.push((jump(y) / j0).toFixed(2)); expect(jump(y)).toBeLessThan(j0 * 1.9); }
    note(`跳び(2階差分の最大、元の声との比): ${s.join(' ')}`);
    for (const t of ['vocal_tune', 'voice', 'harmony', 'vocoder']) for (const q of [{}, { pitch: 24, formant: 12, formant_preserve: false }, { pitch: -24, formant: -12, bands: 32, carrier: 'talkbox' }]) { const loud = Float32Array.from(cat(sing(t => hz(40 + 50 * t), 1), hiss(0.2, 1)), v => v * 8); const y = fx(t, q, loud); for (const c of [y.L, y.R]) { let m = 0; for (const v of c) m = Math.max(m, Math.abs(v)); expect(Number.isFinite(m) && m < 100).toBe(true); } }
  });
});

describe('ハーモニーとボコーダー', () => {
  const solo = (o: any) => ({ key: 'C', scale: 'major', dry: -60, v1_on: true, v1_level: 0, v1_pan: 0, v1_delay: 0, v1_detune: 0, v1_humanize: 0, ...o });
  it('3度・5度はキーとスケールの中で数える', () => {
    const want: [string, number, number, any?][] = [['third_up', 60, 64], ['third_up', 62, 65], ['third_down', 60, 57], ['fifth_up', 59, 65], ['fifth_down', 60, 53], ['octave_down', 64, 52], ['third_up', 62, 66, { scale: 'chromatic' }], ['fifth_down', 62, 55, { scale: 'chromatic' }], ['third_up', 60, 63, { scale: 'minor' }], ['third_up', 57, 60, { scale: 'major_pentatonic' }]];
    const s: string[] = []; for (const [iv, m, to, o] of want) { const c = cents(fx('harmony', solo({ v1_interval: iv, ...o }), sing(() => hz(m), 0.7)).L, 0.25, 0.65, to); s.push(c.toFixed(1)); expect(Math.abs(c), `${iv} ${m}`).toBeLessThan(5); } note(`ハモリの誤差(cent): ${s.join(' ')}`);
  });
  it('midiはv番目の音。無ければ休む。元の声の遅延が揃い、左右に広がる', () => {
    const x = sing(() => hz(60), 1.2), y = fx('harmony', solo({ v1_interval: 'midi', v2_on: true, v2_interval: 'midi', v2_level: 0, v1_pan: -1, v2_pan: 1, v2_delay: 0, v2_detune: 0, v2_humanize: 0 }), x, { ctx: i => ({ notes: i < 0.6 * SR ? [55, 64] : [55] }) });
    expect(Math.abs(cents(y.L, 0.25, 0.6, 55))).toBeLessThan(6); expect(Math.abs(cents(y.R, 0.25, 0.6, 64))).toBeLessThan(6); expect(rms(y.R, 0.8, 1.1)).toBeLessThan(rms(y.R, 0.3, 0.6) * 0.02);
    const d = fx('harmony', { v1_on: false }, x); expect(same(x, d.L, d.lat, 0, 1.1)).toBeLessThan(1e-6);
    const w = fx('harmony', solo({ v1_pan: 1, width: 0 }), x); expect(same(w.L, w.R, 0, 0, 1.1)).toBeLessThan(1e-6);
  });
  it('ボコーダー: 音程の選び方、和音、無音、子音', () => {
    const x = sing(() => hz(57), 0.9), s: string[] = [];
    for (const carrier of ['saw', 'square', 'supersaw', 'robot', 'talkbox']) { const y = fx('vocoder', { carrier, source: 'fixed', note: 50 }, x).L, z = fx('vocoder', { carrier, source: 'voice' }, x).L, a = cents(y, 0.3, 0.85, 50, 0.5), b = cents(z, 0.3, 0.85, 57, 0.5); s.push(`${carrier} ${a.toFixed(0)}/${b.toFixed(0)}c ${(20 * Math.log10(rms(y, 0.3, 0.8) / rms(x, 0.3, 0.8))).toFixed(1)}dB`); expect(Math.abs(a)).toBeLessThan(12); expect(Math.abs(b)).toBeLessThan(12); expect(Math.abs(20 * Math.log10(rms(y, 0.3, 0.8) / rms(x, 0.3, 0.8)))).toBeLessThan(8); }
    note(`ボコーダーの音程(固定/声)と音量差: ${s.join(', ')}`);
    const m = fx('vocoder', { source: 'midi' }, x, { ctx: i => ({ notes: i < 0.4 * SR ? [62] : [] }) }).L; expect(Math.abs(cents(m, 0.15, 0.4, 62, 0.5))).toBeLessThan(12); expect(rms(m, 0.6, 0.85)).toBeLessThan(rms(m, 0.2, 0.4) * 0.01);
    const h = hiss(0.5); const keep = (v: number) => { const z = fx('vocoder', { sibilance: v }, h).L; let c = 0, e = 0, g = 0; for (let k = 9600; k < 24000; k++) { c += z[k] * h[k]; e += z[k] ** 2; g += h[k] ** 2; } return c / Math.sqrt(e * g); }, k0 = keep(0), k1 = keep(1); note(`子音と元の音の相関: sibilance 0 ${k0.toFixed(2)} → 1 ${k1.toFixed(2)}`); expect(k1).toBeGreaterThan(0.5); expect(Math.abs(k0)).toBeLessThan(0.2);
    const i = sing(() => hz(50), 0.9, [[300, 60], [2300, 100], [3000, 120], [3600, 180]]), contrast = (c: string) => { const a = envelope(fx('vocoder', { carrier: c, source: 'fixed', note: 45 }, x).L, 0.3, 0.8), b = envelope(fx('vocoder', { carrier: c, source: 'fixed', note: 45 }, i).L, 0.3, 0.8); return Math.sqrt(a.reduce((q, v, k) => q + (v - b[k]) ** 2, 0) / a.length); }, cs = contrast('saw'), ct = contrast('talkbox'); note(`「あ」と「い」の差(dB): saw ${cs.toFixed(1)} talkbox ${ct.toFixed(1)}`); expect(ct).toBeGreaterThan(cs);
  });
});

describe('エンジン', () => {
  const track = (o: Partial<Track>): Track => ({ type: 'audio', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
  const x = sing(() => hz(60), 3), as: Asset = { sampleRate: SR, channels: [x], length: x.length }, eff = (type: string, params: any, order = 0) => ({ type, order, bypass: false, mix: 1, params });
  const doc = (effects: any, clip: any = {}, o: any = {}): Project => ({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: false, start: 0, end: 3840 }, markers: {}, samplers: {},
    tracks: { M: track({ type: 'master', output: '' }), A: track({ effects }), G: track({ type: 'midi', mute: true }) },
    clips: { a: { type: 'audio', track_id: 'A', name: '', media_id: 'm', start: 0, offset: 0, length: x.length, gain_db: 0, fade_in: 0, fade_out: 0, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, ...clip }, g: { type: 'midi', track_id: 'G', name: '', start: 960, length: 3840, cc: {}, muted: false, notes: { n1: { pitch: 64, start: 0, duration: 960, velocity: 100 }, n2: { pitch: 55, start: 960, duration: 960, velocity: 100 } } } }, ...o } as any);
  const eng = (d: Project) => { const e = new Engine(SR); e.addAsset('m', as); e.setProject(d); return e; };
  const run = (e: Engine, n: number, block = 128) => { const L = new Float32Array(n), R = new Float32Array(n); for (let i = 0; i < n; i += block) { const k = Math.min(block, n - i); e.process(L.subarray(i, i + k), R.subarray(i, i + k), k); } return L; };
  const guide = (o: any = {}) => ({ t: eff('vocal_tune', { mode: 'midi', midi: 'G', speed: 0, amount: 1, ...o }, 1) });
  it('他のトラックの音に、サンプル単位で追従する(前のエフェクトの遅延・クリップ・ブロック・シーク)', () => {
    for (const [d] of [[doc(guide())], [doc({ v: eff('voice', { fine: 0, quality: 'high' }), ...guide({ quality: 'low_latency' }) })], [doc({}, { effects: guide() })]] as const) {
      const e = eng(d), lat = e.latency; e.play(0); const y = run(e, 2.5 * SR), at = lat / SR; expect(lat).toBeGreaterThan(900);
      expect(Math.abs(cents(y, at + 0.2, at + 0.48, 60))).toBeLessThan(4); expect(Math.abs(cents(y, at + 0.53, at + 0.98, 64))).toBeLessThan(4); expect(Math.abs(cents(y, at + 1.03, at + 1.48, 55))).toBeLessThan(4); expect(Math.abs(cents(y, at + 1.55, at + 1.95, 60))).toBeLessThan(4);
      const f = eng(d); f.play(0); expect(run(f, 2.5 * SR, 97)).toEqual(y);
      const g = eng(d); g.play(0.7 * SR); expect(Math.abs(cents(run(g, SR), at + 0.1, at + 0.28, 64))).toBeLessThan(4);
    }
  });
  it('ループの折り返しと、鍵盤のライブ音', () => {
    const d = doc(guide()); d.loop = { enabled: true, start: 960, end: 1920 }; const e = eng(d); e.play(24000); const y = run(e, 2 * SR), at = e.latency / SR; for (const t of [0.55, 1.05]) expect(Math.abs(cents(y, at + t, at + t + 0.4, 64))).toBeLessThan(5);
    const k = doc(guide()); delete (k.clips as any).g; const f = eng(k); f.play(0); run(f, 24000); f.noteOn('G', 65, 100); const z = run(f, 24000); expect(Math.abs(cents(z, 0.15, 0.48, 65))).toBeLessThan(5); f.noteOff('G', 65); expect(Math.abs(cents(run(f, 24000), 0.15, 0.48, 60))).toBeLessThan(5);
  });
  it('止めてから再生し直しても、初めから再生した音と同じ', () => {
    const s: string[] = []; for (const [t, p] of [['vocal_tune', {}], ['voice', { pitch: 3, formant: 2 }], ['harmony', { v2_on: true, v4_on: true }], ['vocoder', { carrier: 'supersaw' }]] as const) { const d = doc({ t: eff(t, p) }), a = eng(d); a.play(0); const y = run(a, 48000), b = eng(d); b.play(20001); run(b, 12345); b.stop(); run(b, 61111); b.play(0); const z = run(b, 48000), m = same(y, z, 0, 0, 1); s.push(`${t} ${m.toExponential(1)}`); expect(m, t).toBeLessThan(1e-3); } note(`再生し直しの差(最大): ${s.join(', ')}`);
  });
  it('品質を変えると遅延が変わり、他のトラックも揃う。曲のキーに追従', () => {
    const d = doc({ v: eff('voice', { pitch: 0, quality: 'low_latency' }) }); d.tracks.B = track({ order: 3 }); d.clips.b = { ...d.clips.a, track_id: 'B', gain_db: 0 } as any; const e = eng(d); expect(e.latency).toBe(960); e.play(0); run(e, 4800);
    e.patch([[['tracks', 'A', 'effects', 'v', 'params', 'quality'], 'low_latency', 'high']]); expect(e.latency).toBe(2880); e.play(0); const y = run(e, 48000); let m = 0; for (let i = 9600; i < 45000; i++) m = Math.max(m, Math.abs(y[i + 2880] - 2 * x[i])); expect(m).toBeLessThan(1e-5);
    const c = doc({ t: eff('vocal_tune', { mode: 'hard', speed: 0, amount: 1 }) }), g = eng(c); g.play(0); expect(Math.abs(cents(run(g, 24000), 0.2, 0.45, 60))).toBeLessThan(4);
    g.patch([[['key'], 'C', 'E']]); const z = run(g, 24000); expect(Math.min(Math.abs(cents(z, 0.2, 0.45, 59)), Math.abs(cents(z, 0.2, 0.45, 61)))).toBeLessThan(5); // Eメジャーにド(60)は無い
  });
});

it('処理時間', () => {
  const x = cat(sing(t => hz(48 + 4 * t), 2.5), sing(t => hz(64 + 4 * t), 2.5)), four = { v1_on: true, v2_on: true, v3_on: true, v4_on: true };
  for (const [n, t, p] of [['vocal_tune', 'vocal_tune', {}], ['voice', 'voice', { pitch: 4, formant: 3 }], ['voice +12', 'voice', { pitch: 12 }], ['harmony 1声', 'harmony', {}], ['harmony 4声', 'harmony', four], ['vocoder saw 20帯域', 'vocoder', {}], ['vocoder supersaw 和音 32帯域', 'vocoder', { carrier: 'supersaw', chord: 'project_triad', bands: 32 }]] as const) {
    const r = (t === 'vocoder' ? ['balanced'] : Q).map(quality => { fx(t, { ...p, quality }, x.subarray(0, SR)); const s = performance.now(); fx(t, { ...p, quality }, x); return (performance.now() - s) / 50; }); note(`処理時間(実時間に対する%) ${n}: ${r.map(v => v.toFixed(1)).join(' / ')}`); for (const v of r) expect(v).toBeLessThan(50);
  }
}, 60000);
