/** エフェクト講座の曲で、教えたい変化が本当に音に出ているかを測る(声で遊ぶもの) */
import { expect, it } from 'vitest';
import { DEMOS, beats, db, likeness, mean, mono, pitch, report, rms, side, takes, three, type Stereo } from './effects-demo.ts';
import { common } from './effects-demo-common.ts';

const T = 60000;
const cos = (a: Float32Array, b: Float32Array) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return s / Math.sqrt(x * y + 1e-12); };
/** a拍目からの違いの割合 */
const differs = (type: string, a: Stereo, b: Stereo, at: number, len: number) => { const p = beats(type, a, at, len)[0], q = beats(type, b, at, len)[0]; return rms(p.map((v, i) => v - q[i])) / rms(p); };
it('reverse: 直前の音が逆向きで重なる。やりすぎると言葉が消える', () => {
  common('reverse'); const x = takes('reverse', ['vocal']), back = (s: Stereo, n: number) => mean(Array.from({ length: Math.floor(16 / n) - 1 }, (_, k) => { const a = mono(beats('reverse', x.dry, k * n, n)).reverse(), b = mono(beats('reverse', s, (k + 1) * n, n)); let best = 0; const m = Math.min(a.length, b.length) - 960; for (let d = -4; d <= 4; d++) best = Math.max(best, cos(a.subarray(480 + d, 480 + d + m), b.subarray(480, 480 + m))); return best; }));
  const eighth = three(x, s => back(s, .5)), whole = three(x, s => back(s, 4)), words = [likeness(x.dry, x.good), likeness(x.dry, x.much)]; report('reverse', { eighth, whole, words });
  expect(eighth[1]).toBeGreaterThan(eighth[0] + .3); expect(whole[2]).toBeGreaterThan(.9); expect(words[1]).toBeLessThan(words[0] - .2);
}, T);
it('stutter: 2小節目の終わりだけ、同じ断片がくり返す。やりすぎると言葉がなくなる', () => {
  common('stutter'); const x = takes('stutter', ['vocal']), q = .25, same = three(x, s => mean([0, 1, 2, 3, 4, 5].map(k => cos(mono(beats('stutter', s, 6 + q * (k + 1), q * .8)), mono(beats('stutter', s, 6 + q * (k + 2), q * .8)))))), before = [differs('stutter', x.dry, x.good, 0, 5.9), differs('stutter', x.dry, x.much, 0, 3.9)], after = [differs('stutter', x.dry, x.good, 8.1, 7), differs('stutter', x.dry, x.much, 8.1, 7)], bar = [likeness(x.dry, x.good, 4, 8), likeness(x.dry, x.much, 4, 8)]; report('stutter', { same, before, after, bar });
  expect(same[1]).toBeGreaterThan(.95); expect(same[0]).toBeLessThan(.8); for (const d of [...before, ...after]) expect(d).toBeLessThan(1e-3); expect(bar[1]).toBeLessThan(bar[0] - .1);
}, T);
it('glitch: ところどころだけ壊れる。やりすぎると全部が壊れる', () => {
  common('glitch', 2); const x = takes('glitch', ['vocal']), hit = [x.good, x.much].map(s => mean(Array.from({ length: 60 }, (_, k) => differs('glitch', x.dry, s, k * .25, .25) > .2 ? 1 : 0))); report('glitch', { hit });
  expect(hit[0]).toBeGreaterThan(.1); expect(hit[0]).toBeLessThan(.5); expect(hit[1]).toBeGreaterThan(.85);
}, T);
it('pitch_bend: 2小節目の終わりで音程が落ちる。後半は元のまま。やりすぎると前半が全部くずれる', () => {
  common('pitch_bend'); const x = takes('pitch_bend', ['vocal']), at = (s: Stereo, b: number) => pitch(mono(beats('pitch_bend', s, b, .1)), 60, 700) ?? NaN, end = three(x, s => at(s, 7.3)), early = three(x, s => at(s, 3)), before = differs('pitch_bend', x.dry, x.good, 0, 5.9), after = [x.good, x.much].map(s => differs('pitch_bend', x.dry, s, 8.1, 7)); report('pitch_bend', { end, early, before, after });
  expect(end[1]).toBeLessThan(end[0] - 2); expect(early[2]).toBeLessThan(early[0] - 3); for (const d of [before, ...after]) expect(d).toBeLessThan(1e-3);
}, T);
it('granular: 声の粒が左右に散る。やりすぎると言葉が消える', () => {
  common('granular', 2); const x = takes('granular', ['vocal']), wide = three(x, s => db(rms(side(s)) / rms(mono(s)))), words = [likeness(x.dry, x.good), likeness(x.dry, x.much)]; report('granular', { wide, words });
  expect(wide[0]).toBeLessThan(-60); expect(wide[1]).toBeGreaterThan(-20); expect(words[0]).toBeGreaterThan(.6); expect(words[1]).toBeLessThan(words[0] - .2);
}, T);
it('rhythm_gate: 伸ばした声が拍に合わせて切れる。やりすぎると音がほとんど残らない', () => {
  common('rhythm_gate'); const x = takes('rhythm_gate', ['vocal']), long = Array.from({ length: 8 }, (_, k) => 12.5 + k * .25), lev = (s: Stereo, o: number[], n: number) => mean(o.map(b => db(rms(beats('rhythm_gate', s, b, n)[0]))));
  // gallop は 1拍を4つに分けた2つ目を休む
  const cutb = three(x, s => lev(s, [12.27, 13.27, 14.27], .2) - lev(s, [12.52, 13.52, 14.52], .1)), left = three(x, s => lev(s, long, .25)); report('rhythm_gate', { cut: cutb, left }); expect(DEMOS.rhythm_gate.good.params.pattern).toBe('gallop');
  expect(Math.abs(cutb[0])).toBeLessThan(3); expect(cutb[1]).toBeLessThan(-10); expect(left[2]).toBeLessThan(left[1] - 3);
}, T);
