/** エフェクト講座の曲で、教えたい変化が本当に音に出ているかを測る(声を変えるもの)。声で遊ぶものは effects-voice3.test.ts */
import { expect, it } from 'vitest';
import { hannSpectrumDb } from '../src/index.ts';
import { SR, band, beats, db, likeness, mean, mono, pitch, report, rms, side, spread, takes, three, type Stereo } from './effects-demo.ts';
import { common } from './effects-demo-common.ts';

const T = 60000;
const f0 = (type: string, s: Stereo, spots: number[], lo = 150, hi = 900) => spots.map(b => pitch(mono(beats(type, s, b, .12)), lo, hi) ?? NaN);
/** 声の響きの山が、半音いくつぶん動いたか。800Hzより上の強さの形(半オクターブでならす)を、ずらして重ねて一番合う所を探す */
function formant(dry: Stereo, wet: Stereo) {
  const n = 8192, o = new Float32Array(n / 2), shape = (s: Stereo) => { const m = mono(s), e = new Float64Array(n / 2); for (let p = 0; p + n <= m.length; p += n) { hannSpectrumDb(m.subarray(p, p + n), o); for (let i = 0; i < n / 2; i++) e[i] += 10 ** (o[i] / 10); }
    return Array.from({ length: 97 }, (_, k) => { const f = 500 * 2 ** (k / 24); let v = 0; for (let i = Math.ceil(f * 2 ** -.25 * n / SR); i < f * 2 ** .25 * n / SR; i++) v += e[i] / i; return 10 * Math.log10(v + 1e-12); }); };
  const a = shape(dry), b = shape(wet); let best = 0, top = -1;
  for (let d = -12; d <= 28; d++) { const p: number[] = [], q: number[] = []; for (let k = 16; k < 97; k++) if (k + d >= 0 && k + d < 97) { p.push(a[k]); q.push(b[k + d]); } const u = mean(p), v = mean(q), c = mean(p.map((z, i) => (z - u) * (q[i] - v))) / (spread(p) * spread(q) + 1e-9); if (p.length > 40 && c > top) { top = c; best = d / 2; } }
  return best;
}
it('voice: 音程はそのままで声が明るくなる。やりすぎると音程も声も別人になる', () => {
  common('voice'); const x = takes('voice', ['vocal']), at = [1, 3, 5, 7, 13.5], p = [x.dry, x.good, x.much].map(s => f0('voice', s, at)), move = [1, 2].map(i => mean(p[i].map((v, k) => v - p[0][k]))), moved = [formant(x.dry, x.good), formant(x.dry, x.much)]; report('voice', { move, formant: moved });
  expect(Math.abs(move[0])).toBeLessThan(.1); expect(moved[0]).toBeGreaterThan(2); expect(moved[0]).toBeLessThan(4); expect(move[1]).toBeGreaterThan(6.8); expect(move[1]).toBeLessThan(7.2); expect(moved[1]).toBeGreaterThan(moved[0] + 3);
}, T);
it('harmony: 3度の声が左右に増える。やりすぎると主役の声が埋もれる', () => {
  common('harmony'); const x = takes('harmony', ['vocal']), third = three(x, s => { const m = mono(beats('harmony', s, .8, 1)); return band(m, 318, 342) - band(m, 250, 275); }), wide = three(x, s => db(rms(side(s)) / rms(mono(s)))), lead = [likeness(x.dry, x.good), likeness(x.dry, x.much)]; report('harmony', { third, wide, lead });
  expect(third[1]).toBeGreaterThan(third[0] + 15); expect(wide[0]).toBeLessThan(-60); expect(wide[1]).toBeGreaterThan(-20); expect(lead[1]).toBeLessThan(lead[0] - .1);
}, T);
it('vocoder: 声が和音の高さで鳴り、言葉の形は残る。やりすぎると言葉が消える', () => {
  common('vocoder'); const x = takes('vocoder', ['vocal']), chord = three(x, s => { const m = mono(beats('vocoder', s, 12.8, 1.8)); return band(m, 190, 202, 16384) - band(m, 385, 400, 16384); }), words = [likeness(x.dry, x.good), likeness(x.dry, x.much)]; report('vocoder', { chord, words });
  expect(chord[1]).toBeGreaterThan(chord[0] + 15); expect(words[0]).toBeGreaterThan(.6); expect(words[1]).toBeLessThan(words[0] - .15);
}, T);
it('vocal_dist: 倍音が増えて前に出る。やりすぎるとざらざらになる', () => {
  common('vocal_dist'); const x = takes('vocal_dist', ['vocal']), grit = three(x, s => { const m = mono(beats('vocal_dist', s, 12.6, 1.8)); return band(m, 4000, 14000) - band(m, 100, 1000); }), form = [likeness(x.dry, x.good), likeness(x.dry, x.much)]; report('vocal_dist', { grit, form });
  expect(grit[1]).toBeGreaterThan(grit[0] + 5); expect(grit[2]).toBeGreaterThan(grit[1] + 8);
}, T);
it('speaker: 低い音と高い音が消えて中音だけになる。やりすぎると声が途切れて聞き取れない', () => {
  common('speaker'); const x = takes('speaker', ['vocal']), hi = three(x, s => band(mono(s), 5000, 15000) - band(mono(s), 500, 3000)), low = three(x, s => band(mono(s), 60, 280) - band(mono(s), 500, 3000)), words = [likeness(x.dry, x.good), likeness(x.dry, x.much)]; report('speaker', { hi, low, words });
  expect(hi[1]).toBeLessThan(hi[0] - 15); expect(low[1]).toBeLessThan(low[0] - 6); expect(words[1]).toBeLessThan(words[0] - .1);
}, T);
