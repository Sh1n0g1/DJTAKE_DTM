/** エフェクト講座の曲で、教えたい変化が本当に音に出ているかを測る(前半: 明るさ・大きさ)。後半は effects-demo2.test.ts */
import { expect, it } from 'vitest';
import { DEMOS, at, band, db, levels, lufs, mean, mono, peak, report, rms, spread, takes, type Take } from './effects-demo.ts';
import { spec } from '../src/index.ts';
import { common } from './effects-demo-common.ts';

const three = (x: Take, f: (s: Take['dry']) => number) => [f(x.dry), f(x.good), f(x.much)];
const T = 60000;
it('全てのエフェクトに曲がある', () => { expect(Object.keys(DEMOS).sort()).toEqual(Object.keys(spec.effects).sort()); expect(Object.keys(DEMOS).length).toBe(36); });
it('eq: こもりが減り、空気感が増える。やりすぎると低音が消える', () => {
  common('eq'); const x = takes('eq', ['keys']), mud = three(x, s => band(mono(s), 200, 450)), air = three(x, s => band(mono(s), 5000, 12000)), low = three(x, s => band(mono(s), 80, 500)); report('eq', { mud, air, low });
  expect(mud[1]).toBeLessThan(mud[0] - 5); expect(air[1]).toBeGreaterThan(air[0] + 5); expect(low[2]).toBeLessThan(low[1] - 8);
}, T);
it('highpass: パッドの低音が消えてベースが見える。中音は残る。やりすぎると細くなる', () => {
  common('highpass'); const x = takes('highpass', ['pad']), low = three(x, s => band(mono(s), 30, 160)), mid = three(x, s => band(mono(s), 600, 2000)), bass = band(mono(takes('highpass', ['bass']).dry), 30, 160); report('highpass', { low, mid, bass });
  expect(low[0]).toBeGreaterThan(bass - 3); expect(low[1]).toBeLessThan(bass - 12); expect(Math.abs(mid[1] - mid[0])).toBeLessThan(1.5); expect(mid[2]).toBeLessThan(mid[1] - 10);
}, T);
it('lowpass: 高音が消え、中低音は残る。やりすぎると音程もわからない', () => {
  common('lowpass'); const x = takes('lowpass', ['chords']), hi = three(x, s => band(mono(s), 3000, 15000)), mid = three(x, s => band(mono(s), 200, 700)); report('lowpass', { hi, mid });
  expect(hi[1]).toBeLessThan(hi[0] - 15); expect(Math.abs(mid[1] - mid[0])).toBeLessThan(4); expect(mid[2]).toBeLessThan(mid[1] - 12);
}, T);
it('compressor: 音ごとの大きさのばらつきが縮む', () => {
  common('compressor'); const x = takes('compressor', ['bass']), sd = three(x, s => spread(levels('compressor', 'bass', s))), lo = three(x, s => Math.min(...levels('compressor', 'bass', s)) - Math.max(...levels('compressor', 'bass', s))); report('compressor', { sd, range: lo });
  expect(sd[0]).toBeGreaterThan(4); expect(sd[1]).toBeLessThan(sd[0] * .5); expect(sd[2]).toBeLessThan(sd[1] * .8);
}, T);
it('limiter: 天井を超えずに大きくなる。やりすぎると山が全部つぶれる', () => {
  const x = common('limiter'), l = three(x, lufs), crest = three(x, s => db(peak(s) / rms(s[0]))); report('limiter', { lufs: l, crest });
  for (const s of [x.good, x.much]) expect(peak(s)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
  expect(l[1]).toBeGreaterThan(l[0] + 5); expect(crest[1]).toBeLessThan(crest[0] - 3); expect(crest[2]).toBeLessThan(crest[1] - 4);
}, T);
it('gate: 休みの雑音が消え、演奏は残る。やりすぎると演奏まで欠ける', () => {
  common('gate'); const x = takes('gate', ['guitar']), rest = three(x, s => mean([0, 1, 2, 3].map(b => db(rms(at('gate', s, b, 10, 1.8)[0]))))), hit = three(x, s => mean([0, 1, 2, 3].map(b => db(rms(at('gate', s, b, 0, 1.5)[0])))));
  const quiet = three(x, s => db(rms(at('gate', s, 0, 12, 1)[0]))); report('gate', { rest, hit, quiet });
  expect(rest[0]).toBeGreaterThan(-55); expect(rest[1]).toBeLessThan(rest[0] - 25); expect(Math.abs(hit[1] - hit[0])).toBeLessThan(1); expect(hit[2]).toBeLessThan(hit[1] - 3);
}, T);
it('ott: 強弱の差が縮み、高音が前に出る', () => {
  common('ott'); const x = takes('ott', ['saw']), sd = three(x, s => spread(levels('ott', 'saw', s))), hi = three(x, s => band(mono(s), 2500, 16000) - band(mono(s), 120, 2500)); report('ott', { sd, hi, lufs: three(x, lufs) });
  expect(sd[1]).toBeLessThan(sd[0] * .7); expect(sd[2]).toBeLessThan(sd[1] * .8); expect(hi[1]).toBeGreaterThan(hi[0] + 2); expect(hi[2]).toBeGreaterThan(hi[1] + 3);
}, T);
it('trance_gate: 休みのステップで無音になり、鳴るステップでは元の音が残る', () => {
  common('trance_gate'); const x = takes('trance_gate', ['saw']), lev = (s: ReturnType<typeof at>, o: number[]) => mean(o.map(k => db(rms(at('trance_gate', s, 1 + (k >> 4), (k & 15) + .1, .3)[0])))), on = three(x, s => lev(s, [0, 3, 8, 14, 16, 19])), off = three(x, s => lev(s, [2, 5, 10, 13, 15, 18])); report('trance_gate', { on, off });
  expect(off[1]).toBeLessThan(-60); expect(off[0]).toBeGreaterThan(-40); expect(Math.abs(on[1] - on[0])).toBeLessThan(2);
});
it('pump: キックの所でへこみ、裏で戻る', () => {
  common('pump'); const x = takes('pump', ['saw']), dip = three(x, s => mean(Array.from({ length: 15 }, (_, i) => db(rms(at('pump', s, 0, (i + 1) * 4 + 2.8, .8)[0])) - db(rms(at('pump', s, 0, (i + 1) * 4 + .2, .4)[0]))))); report('pump', { dip });
  expect(Math.abs(dip[0])).toBeLessThan(2); expect(dip[1]).toBeGreaterThan(8); expect(dip[2]).toBeGreaterThan(dip[1] + 8);
}, T);
