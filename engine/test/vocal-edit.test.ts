import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Engine, analyzeVoice, assetKey, derivedOf, freqToMidi, midiToFreq, renderDerived, renderFormant, renderVocal, requiredAssets, vocalKey, wavHeader, zoneKey, type Asset, type Project, type Track, type VocalEdit, type VocalNote } from '../src/index.ts';
import { Biquad, Rand } from '../src/dsp.ts';

const SR = 48000, fr = (s: number) => Math.round(s * SR);
interface Seg { t: number; d: number; kind: 'v' | 'u' | 'b' | 's'; /** 音程(MIDI)。uは音の始まりからの秒 */ m?: (u: number) => number; a?: number }
/** 合成した声。声門の脈(倍音の和)を4つの共鳴に通す。子音は高域、息は中域の雑音 */
function sing(segs: Seg[], len: number, formants = [700, 1220, 2600, 3500]): Float32Array {
  const N = fr(len), src = new Float32Array(N), out = new Float32Array(N), rnd = new Rand(77), hp = new Biquad(), bp = new Biquad(); hp.set('hp', 5000, 0.7, 0, SR); bp.set('bp', 1800, 0.7, 0, SR);
  let ph = 0;
  for (const s of segs) for (let i = fr(s.t), e = Math.min(N, fr(s.t + s.d)); i < e; i++) {
    const u = i / SR - s.t, a = (s.a ?? 1) * Math.min(1, u / 0.015, (s.t + s.d - i / SR) / 0.015);
    if (s.kind === 'v') { const f = midiToFreq(s.m!(u)); ph += f / SR; let v = 0; for (let h = 1; h * f < 9000 && h < 60; h++) v += Math.cos(2 * Math.PI * h * ph) / h; src[i] = v * a; }
    else if (s.kind === 'u') out[i] += hp.run(rnd.bi(), 0) * 0.12 * a; else if (s.kind === 'b') out[i] += bp.run(rnd.bi(), 0) * 0.03 * a;
  }
  formants.forEach((f, k) => { const q = new Biquad(); q.set('bp', f, f / [80, 90, 120, 150][k], 0, SR); const g = [1, 0.6, 0.35, 0.2][k]; for (let i = 0; i < N; i++) out[i] += q.run(src[i], 0) * g * 0.35; });
  return out;
}
const mono = (x: Float32Array): Asset => ({ sampleRate: SR, channels: [x], length: x.length });
const flat = (m: number) => () => m, vib = (m: number, depth: number, rate = 5.5) => (u: number) => m + depth / 100 * Math.sin(2 * Math.PI * rate * u);
/** 解析とは別の方法で測るF0。見当の周波数で復調し、位相の進みから求める(cent) */
function centAt(x: Float32Array, at: number, midi: number, win = 0.05): number {
  let f = midiToFreq(midi);
  for (let n = 0; n < 4; n++) {
    const W = fr(win), hop = Math.round(SR / f / 2), z = (c: number) => { let re = 0, im = 0; for (let i = 0; i < W; i++) { const k = c - (W >> 1) + i, w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / W), p = 2 * Math.PI * f * k / SR; re += (x[k] ?? 0) * w * Math.cos(p); im -= (x[k] ?? 0) * w * Math.sin(p); } return [re, im]; };
    const [a, b] = z(at - hop), [c, d] = z(at + hop); f += Math.atan2(d * a - c * b, c * a + d * b) / (2 * Math.PI * 2 * hop) * SR;
  }
  return (freqToMidi(f) - midi) * 100;
}
const worst = (x: Float32Array, a: number, b: number, m: (t: number) => number, win?: number) => { let e = 0; for (let t = a; t <= b; t += 0.02) e = Math.max(e, Math.abs(centAt(x, fr(t), m(t), win))); return e; };
/** LPCの包絡から共鳴の山を探す */
function formantsOf(x: Float32Array, a: number, b: number): number[] {
  const D = 4, y: number[] = []; for (let i = fr(a); i < fr(b); i += D) { let s = 0; for (let k = -8; k <= 8; k++) s += x[i + k] * (0.5 + 0.5 * Math.cos(Math.PI * k / 9)); y.push(s); }
  const z = y.map((v, i) => (v - 0.9 * (y[i - 1] ?? 0)) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / y.length))), P = 12, r = Array.from({ length: P + 1 }, (_, k) => z.reduce((s, v, i) => s + v * (z[i + k] ?? 0), 0)), A = [1]; let e = r[0] * 1.0001;
  for (let i = 1; i <= P; i++) { let k = r[i]; for (let j = 1; j < i; j++) k += A[j] * r[i - j]; k /= -e; const o = [...A, 0]; for (let j = 1; j <= i; j++) A[j] = o[j] + k * o[i - j]; e *= 1 - k * k; }
  const g = (f: number) => { let re = 0, im = 0; A.forEach((c, k) => { const p = 2 * Math.PI * f * k * D / SR; re += c * Math.cos(p); im -= c * Math.sin(p); }); return -Math.log(re * re + im * im); }, out: number[] = [];
  for (let f = 250; f < 5500; f += 10) if (g(f) > g(f - 10) && g(f) >= g(f + 10)) out.push(f); return out;
}
const same = (a: Float32Array, b: Float32Array, p: number, q: number) => { for (let i = p; i < q; i++) if (a[i] !== b[i]) return i; return -1; };
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = fr(a); i < fr(b); i++) s += x[i] ** 2; return Math.sqrt(s / fr(b - a)); };
const edit = (...n: VocalNote[]): VocalEdit => ({ notes: Object.fromEntries(n.map((x, i) => ['n' + i, x])) });
const log = (k: string, v: unknown) => console.log(`[測定] ${k}:`, v);

// 休み | しゃくり付きの60 | 子音 | 64(ビブラート) → 続けて67 | 息 | 62(ゆっくり上がる) | 休み
const song: Seg[] = [
  { t: 0.3, d: 0.7, kind: 'v', m: u => 60 - 2 * Math.max(0, 1 - u / 0.1) }, { t: 1.0, d: 0.1, kind: 'u' }, { t: 1.1, d: 1, kind: 'v', m: vib(64, 60) }, { t: 2.1, d: 0.5, kind: 'v', m: u => 67 - 3 * Math.max(0, 1 - u / 0.04) },
  { t: 2.75, d: 0.3, kind: 'b' }, { t: 3.2, d: 0.8, kind: 'v', m: u => 62 + 0.6 * (u - 0.4) },
];
const voice = sing(song, 4.4), A = mono(voice), R = analyzeVoice(A), [N0, N1, N2, N3] = R.notes;
const note = (n: { start: number; end: number; source: number }, o: Partial<VocalNote> = {}): VocalNote => ({ start: n.start, end: n.end, source: n.source, ...o });

describe('解析', () => {
  it('F0の誤差', () => {
    const e: number[] = []; for (const s of song) if (s.kind === 'v') for (let t = s.t + 0.13; t < s.t + s.d - 0.04; t += 0.01) { const f = R.f0[Math.round(t * 100)]; expect(f).not.toBeNull(); e.push(Math.abs(freqToMidi(f!) - s.m!(Math.round(t * 100) / 100 - s.t)) * 100); }
    e.sort((a, b) => a - b); log('F0の誤差 cent (中央/95%/最大)', [e[e.length >> 1], e[Math.floor(e.length * 0.95)], e[e.length - 1]].map(v => v.toFixed(2)));
    expect(e[e.length >> 1]).toBeLessThan(2); expect(e[Math.floor(e.length * 0.95)]).toBeLessThan(12);
  });
  it('低い声から高い声まで、オクターブを間違えない', () => {
    const out: string[] = [];
    for (const m of [38, 45, 52, 60, 67, 74, 81, 84]) for (const fm of [[700, 1220, 2600, 3500], [300, 2300, 3000, 3700], [320, 800, 2500, 3400]]) {
      const r = analyzeVoice(mono(sing([{ t: 0.1, d: 0.6, kind: 'v', m: flat(m) }], 0.8, fm))), f = r.f0.slice(16, 64).map(v => (v ? (freqToMidi(v) - m) * 100 : 9999)), e = Math.max(...f.map(Math.abs)); out.push(`${m}:${e.toFixed(1)}`); expect(e).toBeLessThan(10);
    }
    log('音域別の最大誤差 cent', out.join(' '));
  });
  it('無声音・息・無音では音程を返さない', () => {
    const k = (a: number, b: number) => R.kind.slice(Math.round(a * 100), Math.round(b * 100));
    for (const [a, b] of [[0, 0.28], [1.03, 1.08], [2.78, 3.02], [4.05, 4.4]]) expect(R.f0.slice(Math.round(a * 100), Math.round(b * 100)).every(f => f === null)).toBe(true);
    expect(k(0.02, 0.27)).toMatch(/^s+$/); expect(k(1.03, 1.08)).toMatch(/^u+$/); expect(k(2.79, 3.02)).toMatch(/^b+$/); expect(k(0.35, 0.95)).toMatch(/^v+$/); expect(R.kind.length).toBe(R.f0.length); expect(R.confidence.length).toBe(R.f0.length);
    const x = new Float32Array(SR), rnd = new Rand(5); for (let i = 0; i < SR; i++) x[i] = rnd.bi() * 0.2; const r = analyzeVoice(mono(x)); expect(r.f0.every(f => f === null)).toBe(true); expect(r.notes).toEqual([]); expect(r.range).toBeNull(); expect(r.key).toBeNull(); expect(r.reason).toBeTruthy();
    expect(analyzeVoice(mono(new Float32Array(0))).notes).toEqual([]); expect(analyzeVoice(mono(new Float32Array(4800))).kind).toMatch(/^s+$/);
  });
  it('音符の分割', () => {
    log('音符', R.notes.map(n => `${(n.start / SR).toFixed(3)}-${(n.end / SR).toFixed(3)} ${n.source}`));
    expect(R.notes.length).toBe(4); const want = [[0.3, 1, 60], [1.1, 2.1, 64], [2.1, 2.6, 67], [3.2, 4, 62]];
    want.forEach(([a, b, m], i) => { const n = R.notes[i]; expect(Math.abs(n.start / SR - a)).toBeLessThan(0.04); expect(Math.abs(n.end / SR - b)).toBeLessThan(0.04); expect(Math.abs(n.source - m)).toBeLessThan(0.1); });
  });
  it('ビブラートとゆっくりしたずれ', () => {
    log('ビブラート', [N1.vibrato, 'ずれ', N1.drift_cents, N3.drift_cents]); expect(N1.vibrato!.rate_hz).toBeCloseTo(5.5, 0); expect(Math.abs(N1.vibrato!.depth_cents - 60)).toBeLessThan(8); expect(N0.vibrato).toBeNull(); expect(N3.vibrato).toBeNull(); expect(N1.drift_cents).toBeLessThan(12); expect(N3.drift_cents).toBeGreaterThan(12);
    for (const d of [30, 100, 150]) { const r = analyzeVoice(mono(sing([{ t: 0.1, d: 1.6, kind: 'v', m: vib(62, d, 6) }], 1.8))); expect(r.notes.length).toBe(1); expect(Math.abs(r.notes[0].source - 62)).toBeLessThan(0.12); }
  });
  it('息混じりで揺れのある声、部屋の響き、ハム', () => {
    const rnd = new Rand(9); let j = 0; const wob = (m: number) => () => { j += (rnd.bi() * 0.02 - j * 0.002); return m + j; }, x = sing([{ t: 0.2, d: 0.5, kind: 'v', m: wob(57) }, { t: 0.7, d: 0.5, kind: 'v', m: wob(58) }, { t: 1.3, d: 0.35, kind: 'v', m: wob(62) }, { t: 1.75, d: 0.12, kind: 'v', m: wob(60) }, { t: 1.95, d: 0.6, kind: 'v', m: wob(57) }], 2.8), y = x.slice();
    for (const [d, g] of [[1711, 0.12], [2903, -0.09], [4517, 0.06], [7013, 0.04]]) for (let i = d; i < y.length; i++) y[i] += x[i - d] * g; for (let i = 0; i < y.length; i++) y[i] += rnd.bi() * 0.004 + 0.002 * Math.sin(2 * Math.PI * 50 * i / SR);
    const r = analyzeVoice(mono(y)); log('荒れた声の音符', r.notes.map(n => `${(n.start / SR).toFixed(2)}-${(n.end / SR).toFixed(2)} ${n.source} ${n.confidence}`)); expect(r.notes.map(n => Math.round(n.source))).toEqual([57, 58, 62, 60, 57]);
    const n = r.notes[2], z = renderVocal(mono(y), edit(note(n, { shift: 2, vibrato: 0, drift: 1 }))).channels[0]; expect(worst(z, 1.4, 1.56, () => n.source + 2)).toBeLessThan(12);
  });
  it('音域とキー', () => {
    expect(R.range!.low).toBeCloseTo(60, 0); expect(R.range!.high).toBeCloseTo(67, 0); expect(R.key).toBeNull(); expect(R.reason).toBeTruthy();
    const mel = [62, 66, 69, 67, 66, 64, 62, 61, 62, 71, 69, 62].map((m, i) => ({ t: 0.1 + i * 0.35, d: 0.3, kind: 'v' as const, m: flat(m + 0.3) })), r = analyzeVoice(mono(sing(mel, 4.5))); expect(r.notes.length).toBe(12); log('キー', r.key); expect(r.key).toMatchObject({ key: 'D', scale: 'major' });
  });
});

describe('編集を音にする', () => {
  it('shiftの誤差、素材の長さ、触っていない所の完全一致', () => {
    const e: number[] = [];
    for (const s of [-7, -2, -0.37, 0.5, 1, 3, 7, 12]) { const y = renderVocal(A, edit(note(N0, { shift: s }))); expect(y.length).toBe(A.length); const x = y.channels[0]; e.push(worst(x, 0.5, 0.9, () => 60 + s)); expect(same(x, voice, 0, N0.start)).toBe(-1); expect(same(x, voice, N0.end, A.length)).toBe(-1); expect(Math.abs(20 * Math.log10(rms(x, 0.5, 0.9) / rms(voice, 0.5, 0.9)))).toBeLessThan(3); }
    log('shift後の最大誤差 cent', e.map(v => v.toFixed(1)).join(' ')); expect(Math.max(...e)).toBeLessThan(5);
  });
  it('隣と続く音符は、隣を変えずに滑らかにつなぐ', () => {
    const x = renderVocal(A, edit(note(N1, { shift: 2 }))).channels[0], m = (t: number) => vib(66, 60)(t - 1.1); expect(worst(x, 1.25, 1.95, m)).toBeLessThan(15); expect(same(x, voice, N1.end, A.length)).toBe(-1); expect(same(x, voice, 0, N1.start)).toBe(-1);
    const step = (y: Float32Array, a: number, b: number) => { let k = 0; for (let i = a; i < b; i++) k = Math.max(k, Math.abs(y[i] - 2 * y[i - 1] + y[i - 2])); return k; }, k = step(x, N1.end - 2400, N1.end + 480) / step(voice, N1.end - 2400, N1.end + 480); log('継ぎ目の折れ(元との比)', k.toFixed(2)); expect(k).toBeLessThan(2);
    for (let t = N1.end / SR - 0.05; t < N1.end / SR + 0.03; t += 0.01) expect(rms(x, t, t + 0.01) / rms(voice, t, t + 0.01)).toBeGreaterThan(0.5);
  });
  it('ビブラートの0倍と2倍、ずれの補正', () => {
    const swing = (v: number) => { const x = renderVocal(A, edit(note(N1, { vibrato: v }))).channels[0]; const c: number[] = []; for (let t = 1.3; t < 1.9; t += 0.01) c.push(centAt(x, fr(t), 64, 0.03)); return (Math.max(...c) - Math.min(...c)) / 2; }, a = swing(0), b = swing(1.0001), c = swing(2);
    log('振れ幅 cent (0倍/1倍/2倍)', [a, b, c].map(v => v.toFixed(1))); expect(a).toBeLessThan(6); expect(c / b).toBeGreaterThan(1.8); expect(c / b).toBeLessThan(2.2);
    const x = renderVocal(A, edit(note(N3, { drift: 1 }))).channels[0], e = worst(x, 3.35, 3.85, () => N3.source); log('drift 1 の残り cent', e.toFixed(1)); expect(e).toBeLessThan(5);
  });
  it('手描きの曲線に従う', () => {
    const c: [number, number][] = [[fr(0.45), 60], [fr(0.6), 63], [fr(0.75), 61.5], [fr(0.9), 65]], m = (t: number) => { let i = 0; while (i < 2 && c[i + 1][0] < t * SR) i++; return c[i][1] + (c[i + 1][1] - c[i][1]) * (t * SR - c[i][0]) / (c[i + 1][0] - c[i][0]); }, x = renderVocal(A, edit(note(N0, { curve: c, shift: 5 }))).channels[0]; let e = 0;
    for (const [a, b] of [[0.49, 0.56], [0.64, 0.71], [0.79, 0.86]]) e = Math.max(e, worst(x, a, b, m, 0.03)); log('曲線との差 cent', e.toFixed(1)); expect(e).toBeLessThan(12);
  });
  it('音程を動かしても声質は残り、声質を動かしても音程は変わらない', () => {
    // 共鳴を細かく測れるよう、倍音の間隔が狭い低い声で比べる
    const V = mono(sing([{ t: 0.3, d: 0.7, kind: 'v', m: flat(43) }], 1.2)), n0 = analyzeVoice(V).notes[0], base = formantsOf(V.channels[0], 0.45, 0.95), up = formantsOf(renderVocal(V, edit(note(n0, { shift: 4 }))).channels[0], 0.45, 0.95); log('共鳴 Hz (元 / +4半音)', [base.slice(0, 4), up.slice(0, 4)]);
    for (const f of [700, 1220, 2600]) { const near = (l: number[]) => l.reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a)); expect(Math.abs(near(up) / near(base) - 1)).toBeLessThan(0.05); }
    for (const s of [-5, 5]) { const x = renderVocal(V, edit(note(n0, { formant: s }))).channels[0], e = worst(x, 0.5, 0.9, () => 43, 0.08), l = formantsOf(x, 0.45, 0.95), r = 2 ** (s / 12); log(`formant ${s}: F0の誤差 / 共鳴`, [e.toFixed(1), l.slice(0, 4)]); expect(e).toBeLessThan(5); for (const f of [700, 1220, 2600]) expect(Math.min(...l.map(v => Math.abs(v / f / r - 1)))).toBeLessThan(0.1); }
  });
  it('無声音は音程を動かさない', () => {
    const n: VocalNote = { start: fr(0.95), end: fr(1.2), source: 62, shift: 7 }, x = renderVocal(A, edit(n)).channels[0]; let d = 0; for (let i = fr(1.03); i < fr(1.08); i++) d = Math.max(d, Math.abs(x[i] - voice[i])); expect(d).toBeLessThan(1e-6);
    const b = renderVocal(A, edit({ start: fr(2.75), end: fr(3.05), source: 60, shift: 12, vibrato: 2, curve: [[fr(2.8), 80]] })).channels[0]; d = 0; for (let i = 0; i < voice.length; i++) d = Math.max(d, Math.abs(b[i] - voice[i])); expect(d).toBeLessThan(1e-6);
  });
  it('位置と長さを変える', () => {
    const lv = (x: Float32Array, t: number) => rms(x, t - 0.01, t + 0.01), y = renderVocal(A, edit(note(N3, { to_start: N3.start - fr(0.1), to_end: N3.end + fr(0.2) }))), x = y.channels[0], th = lv(voice, 3.6) * 0.3;
    const first = (z: Float32Array, a: number) => { let t = a; while (lv(z, t) < th) t += 0.002; return t; }, last = (z: Float32Array, a: number) => { let t = a; while (lv(z, t) < th) t -= 0.002; return t; };
    const s = first(x, 2.9) - first(voice, 3.1), e = last(x, 4.35) - last(voice, 4.35); log('始まり/終わりの移動 ms (狙い -100 / +200)', [s * 1000, e * 1000].map(v => v.toFixed(0))); expect(Math.abs(s + 0.1)).toBeLessThan(0.015); expect(Math.abs(e - 0.2)).toBeLessThan(0.02);
    expect(y.length).toBe(A.length); expect(same(x, voice, 0, N2.end)).toBe(-1); expect(worst(x, 3.4, 4, t => 62 + 0.6 * ((t - 3.1) * 0.8 / 1.1 - 0.4))).toBeLessThan(10);
    const j = renderVocal(A, edit(note(N1, { to_end: N1.end + fr(0.15) }))).channels[0]; expect(worst(j, 2.32, 2.5, () => 67)).toBeLessThan(10); expect(worst(j, 2.12, 2.2, () => 64, 0.03)).toBeLessThan(90); expect(same(j, voice, N2.end, A.length)).toBe(-1); // 境目を一緒に動かす
    for (let t = 1.2; t < 2.5; t += 0.02) expect(lv(j, t)).toBeGreaterThan(lv(voice, 1.6) * 0.3);
    const gap = renderVocal(A, edit(note(N1, { to_start: N1.start, to_end: N1.end - fr(0.2) }), note(N2, { to_start: N2.start + fr(0.1), to_end: N2.end }))).channels[0]; expect(lv(gap, 2.05)).toBeLessThan(lv(voice, 1.6) * 0.05); expect(Number.isFinite(gap.reduce((a, b) => a + b))).toBe(true);
  });
  it('ステレオの位相差を保つ', () => {
    const D = 24, r = new Float32Array(voice.length); for (let i = D; i < r.length; i++) r[i] = voice[i - D] * 0.7; const y = renderVocal({ sampleRate: SR, channels: [voice, r], length: r.length }, edit(note(N0, { shift: 3 }))), [a, b] = y.channels; let best = -1, at = 0;
    for (let d = 0; d < 60; d++) { let s = 0; for (let i = fr(0.5); i < fr(0.9); i++) s += a[i] * b[i + d]; if (s > best) { best = s; at = d; } } expect(Math.abs(at - D)).toBeLessThanOrEqual(1); expect(Math.abs(20 * Math.log10(rms(b, 0.5, 0.9) / rms(a, 0.5, 0.9) / 0.7))).toBeLessThan(1);
  });
  it('作り直しても同じ音。変わっていない音符は前の結果を使っても同じ', () => {
    const e1 = edit(note(N0, { shift: 1 }), note(N3, { shift: -1 })), e2 = edit(note(N0, { shift: 1 }), note(N3, { shift: -2 })); renderVocal(A, e1); const x = renderVocal(A, e2).channels[0], y = renderVocal(mono(voice.slice()), e2).channels[0]; expect(same(x, y, 0, x.length)).toBe(-1);
    expect(renderVocal(A, { ...e1, bypass: true })).toBe(A); expect(renderVocal(A, edit(note(N0)))).toBe(A); expect(same(A.channels[0], voice, 0, voice.length)).toBe(-1);
  });
});

const track = (o: Partial<Track>): Track => ({ type: 'audio', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
const project = (o: Partial<Project> = {}): Project => ({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: false, start: 0, end: 3840 }, markers: {}, tracks: { M: track({ type: 'master', output: '' }), A: track({}) }, clips: {}, samplers: {}, ...o });
const clip = (o: any = {}): any => ({ type: 'audio', track_id: 'A', name: '', media_id: 'm', start: 0, offset: 0, length: A.length, gain_db: 0, fade_in: 0, fade_out: 0, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, ...o });
function play(p: Project, assets: Record<string, Asset>, n: number) { const e = new Engine(SR); for (const [k, a] of Object.entries(assets)) e.addAsset(k, a); for (const k of requiredAssets(p)) { const d = derivedOf(k, p); if (d && assets[d.base]) e.addAsset(k, renderDerived(assets[d.base], d)); } e.setProject(p); e.play(0); return pull(e, n); }
function pull(e: Engine, n: number) { const L = new Float32Array(n), a = new Float32Array(128), b = new Float32Array(128); for (let i = 0; i < n; i += 128) { const k = Math.min(128, n - i); e.process(a, b, k); L.set(a.subarray(0, k), i); } return L; }

describe('キーと再生', () => {
  const ed = edit(note(N0, { shift: 2 }), note(N3, { shift: -1 }));
  it('キーは順序とIDに依らず、変えていなければ元のまま', () => {
    const k = vocalKey(clip({ vocal: ed })); expect(k).toMatch(/^m~v[0-9a-f]{16}$/);
    const flip = { notes: Object.fromEntries(Object.entries(ed.notes).reverse().map(([, n], i) => ['z' + i, Object.fromEntries(Object.entries(n).reverse()) as unknown as VocalNote])) }; expect(vocalKey(clip({ vocal: flip }))).toBe(k); expect(vocalKey(clip({ vocal: JSON.parse(JSON.stringify(ed)) }))).toBe(k);
    for (const v of [undefined, { ...ed, bypass: true }, { notes: {} }, edit(note(N0, { shift: 0, vibrato: 1 }))]) expect(vocalKey(clip({ vocal: v }))).toBe('m');
    expect(vocalKey(clip({ vocal: edit(note(N0, { shift: 2.01 }), note(N3, { shift: -1 })) }))).not.toBe(k); expect(vocalKey(clip({ vocal: ed, stretch: 1.5 }))).toMatch(/^m\|1\.5\|0~v/);
    expect(requiredAssets(project({ clips: { c: clip({ vocal: ed }) } }))).toEqual(['m', k]); expect(zoneKey({ media_id: 'm', formant: -3 }, 'm|1|2')).toBe('m|1|2~f-3'); expect(zoneKey({ media_id: 'm' })).toBe('m');
  });
  it('分割したクリップ、リバース、stretch', () => {
    const y = renderVocal(A, ed).channels[0], cut = fr(0.5), half = play(project({ clips: { a: clip({ vocal: ed, length: cut }), b: clip({ vocal: ed, start: 960, offset: cut, length: A.length - cut }) } }), { m: A }, A.length); expect(same(half, y, 0, y.length)).toBe(-1);
    const rev = play(project({ clips: { a: clip({ vocal: ed, reverse: true }) } }), { m: A }, A.length); expect(same(rev, y.slice().reverse(), 0, y.length)).toBe(-1);
    const slow = sing(song.map(s => ({ ...s, t: s.t * 1.5, d: s.d * 1.5, m: s.m && ((u: number) => s.m!(u / 1.5)) })), 4.4 * 1.5), p = project({ clips: { a: clip({ vocal: ed, stretch: 1.5 }) } }), x = play(p, { [assetKey('m', 1.5)]: mono(slow) }, slow.length);
    expect(worst(x, 0.75, 1.35, () => 62)).toBeLessThan(5); expect(worst(x, 1.9, 2.9, t => song[2].m!(t / 1.5 - 1.1))).toBeLessThan(8); expect(same(x, slow, Math.round(N0.end * 1.5) + 1, Math.round(N3.start * 1.5) - 1)).toBe(-1);
  });
  it('移調したクリップでも、手描きの曲線は移調ぶん動く', () => { const up = sing(song.map(s => ({ ...s, m: s.m && ((u: number) => s.m!(u) + 2) })), 4.4), x = play(project({ clips: { a: clip({ pitch: 2, vocal: edit(note(N0, { curve: [[fr(0.4), 61], [fr(0.9), 61]] })) }) } }), { [assetKey('m', 1, 2)]: mono(up) }, A.length); expect(worst(x, 0.5, 0.9, () => 63)).toBeLessThan(5); });
  it('計算が終わるまでは前の音か元の音を鳴らし、終わったら差し替える', () => {
    const miss: string[] = [], e = new Engine(SR), k = vocalKey(clip({ vocal: ed })); e.onMissing = q => miss.push(q); e.addAsset('m', A); e.setProject(project({ clips: { c: clip({ vocal: ed }) } })); e.play(fr(0.4)); const a = pull(e, 12800); expect(same(a, voice.slice(fr(0.4)), 0, 12800)).toBe(-1); expect(miss).toEqual([k]);
    const y = renderVocal(A, ed); e.addAsset(k, y); pull(e, 128); const b = pull(e, 6400); expect(same(b, y.channels[0].slice(fr(0.4) + 12928), 0, 6400)).toBe(-1);
    const e2 = edit(note(N0, { shift: 5 })); e.patch([[['clips', 'c', 'vocal'], ed, e2]]); const c = pull(e, 3200); expect(same(c, y.channels[0].slice(fr(0.4) + 19328), 0, 3200)).toBe(-1); expect(miss[1]).toBe(vocalKey(clip({ vocal: e2 }))); e.dropAsset(k); expect(e.assets.has(k)).toBe(false);
  });
  it('ゾーンの声質とドライブ', () => {
    const one = sing([{ t: 0, d: 1, kind: 'v', m: flat(60) }], 1), zone = (o: any) => ({ media_id: 'm', start: 0, end: 0, loop_start: 0, loop_end: 0, loop_mode: 'off', loop_crossfade: 0, root_note: 60, coarse_tune: 0, fine_tune: 0, gain: 0, pan: 0, key_low: 0, key_high: 127, vel_low: 1, vel_high: 127, reverse: false, one_shot: true, key_track: true, ...o });
    const go = (o: any) => { const p = project({ tracks: { M: track({ type: 'master', output: '' }), S: track({ type: 'sampler', sampler_id: 's' }) }, samplers: { s: { name: '', params: { attack: 0 }, zones: { z: zone(o) } } as any }, clips: { k: { type: 'midi', track_id: 'S', name: '', start: 0, length: 1920, notes: { n: { pitch: 60, start: 0, duration: 1920, velocity: 127 } }, cc: {}, muted: false } } }); return play(p, { m: mono(one) }, SR); };
    const a = go({}), f = go({ formant: 5 }), d = go({ drive: 24 }); expect(worst(f, 0.2, 0.8, () => 60)).toBeLessThan(5); const l = formantsOf(f, 0.2, 0.8), b = formantsOf(a, 0.2, 0.8); log('ゾーンの共鳴 Hz (元 / +5)', [b.slice(0, 4), l.slice(0, 4)]); expect(Math.min(...l.map(v => Math.abs(v / 2600 / 2 ** (5 / 12) - 1)))).toBeLessThan(0.1);
    const crest = (x: Float32Array) => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p / rms(x, 0.2, 0.8); }; expect(crest(d)).toBeLessThan(crest(a) * 0.85); expect(same(go({ formant: 0, drive: 0 }), a, 0, SR)).toBe(-1);
    const n = renderFormant(mono(sing([{ t: 0.1, d: 0.5, kind: 'u' }], 0.8)), 4); expect(rms(n.channels[0], 0.15, 0.55) / rms(sing([{ t: 0.1, d: 0.5, kind: 'u' }], 0.8), 0.15, 0.55)).toBeGreaterThan(0.6);
  });
  it('書き出し用CLIとエンジンが同じ音になる', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-')), wav = path.join(dir, 'm.wav'), out = path.join(dir, 'o.wav'), js = path.join(dir, 'r.cjs'); fs.writeFileSync(wav, Buffer.concat([wavHeader(A.length, 1, SR), Buffer.from(voice.buffer)]));
    expect(spawnSync('npx', ['esbuild', 'cli/render.ts', '--bundle', '--platform=node', '--format=cjs', '--outfile=' + js]).status).toBe(0);
    const run = (j: any) => { const r = spawnSync('node', [js], { input: JSON.stringify(j), maxBuffer: 1 << 28, encoding: 'utf8' }); expect(r.stderr).toBe(''); return JSON.parse(r.stdout.trim().split('\n').pop()!); }, p = project({ clips: { c: clip({ vocal: ed }) } });
    expect(run({ cmd: 'assets', project: p }).assets).toEqual(['m']); expect(run({ cmd: 'voice', path: wav })).toEqual(JSON.parse(JSON.stringify(R)));
    expect(run({ cmd: 'render', project: p, assets: { m: wav }, outputs: [{ path: out }], start: 0, end: A.length, tail: 0 }).missing).toEqual([]); const b = fs.readFileSync(out), x = new Float32Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length)), y = play(p, { m: A }, A.length); let d = -1; for (let i = 0; i < y.length && d < 0; i++) if (x[i * 2] !== y[i]) d = i; expect(d).toBe(-1); expect(same(y, renderVocal(A, ed).channels[0], 0, y.length)).toBe(-1);
    expect(run({ cmd: 'render', project: p, assets: {}, outputs: [{ path: out }], start: 0, end: 4800, tail: 0 }).missing).toEqual(['m']); fs.rmSync(dir, { recursive: true });
  }, 60000);
  it('3分の歌の処理時間', () => {
    const N = 180 * SR, x = new Float32Array(N); for (let i = 0; i < N; i++) x[i] = voice[i % voice.length]; const a = mono(x), t0 = performance.now(), r = analyzeVoice(a), t1 = performance.now(), e: VocalEdit = { notes: Object.fromEntries(r.notes.map((n, i) => ['n' + i, note(n, { shift: 1 })])) }; renderVocal(a, e); const t2 = performance.now(); renderVocal(a, { notes: { ...e.notes, n3: { ...e.notes.n3, shift: 2 } } }); const t3 = performance.now();
    log('3分の歌 秒 (解析 / 全音符を編集 / 1音だけ直す)', [t1 - t0, t2 - t1, t3 - t2].map(v => (v / 1000).toFixed(2))); expect(t1 - t0).toBeLessThan(30000); expect(t3 - t2).toBeLessThan((t2 - t1) / 2 + 300);
  }, 120000);
});
