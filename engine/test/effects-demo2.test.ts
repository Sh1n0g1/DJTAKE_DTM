/** エフェクト講座の曲で、教えたい変化が本当に音に出ているかを測る(後半: 広さ・ゆれ・歪み・音程と時間) */
import { expect, it } from 'vitest';
import { BAR, DEMOS, SR, at, band, db, frames, mean, mono, motion, peak, pitch, report, rms, side, takes, type Stereo, type Take } from './effects-demo.ts';
import { common } from './effects-demo-common.ts';

const three = (x: Take, f: (s: Stereo) => number) => [f(x.dry), f(x.good), f(x.much)];
const wide = (s: Stereo) => db(rms(side(s)) / rms(mono(s)));
const T = 60000;
it('reverb: 休みに余韻が残る。やりすぎると次の音に重なるほど残る', () => {
  common('reverb', 2); const x = takes('reverb', ['bell']), rest = three(x, s => mean([0, 1, 2, 3].map(b => db(rms(at('reverb', s, b, 10, 5)[0]))))); report('reverb', { rest });
  expect(rest[1]).toBeGreaterThan(rest[0] + 15); expect(rest[1]).toBeGreaterThan(-60); expect(rest[2]).toBeGreaterThan(rest[1] + 8);
}, T);
it('delay: 休みにこだまが返る。やりすぎると消えずにたまる', () => {
  common('delay', 2); const x = takes('delay', ['pluck']), early = three(x, s => mean([0, 1, 2, 3].map(b => db(rms(at('delay', s, b, 7, 4)[0]))))), late = three(x, s => mean([0, 1, 2, 3].map(b => db(rms(at('delay', s, b, 13, 2.9)[0]))))); report('delay', { early, late });
  expect(early[1]).toBeGreaterThan(early[0] + 20); expect(early[1]).toBeGreaterThan(-45); expect(late[2]).toBeGreaterThan(late[1] + 8);
}, T);
it('width: 左右の成分が増え、低音は真ん中に残る', () => {
  common('width'); const x = takes('width', ['pad']), w = three(x, wide), low = three(x, s => band(side(s), 30, 100) - band(mono(s), 30, 100)); report('width', { side: w, low });
  expect(w[1]).toBeGreaterThan(w[0] + 3); expect(w[2]).toBeGreaterThan(w[1] + 1.5); expect(low[2]).toBeGreaterThan(low[1] + 3);
}, T);
it('chorus: 真ん中だけの音が左右に広がる。やりすぎると音程がゆれる', () => {
  common('chorus'); const x = takes('chorus', ['keys']), w = three(x, wide);
  // 原音の倍音が無い所に漏れたエネルギー = 音程のゆれ
  const blur = three(x, s => { const m = mono(s); return band(m, 368, 382, 16384) - band(m, 250, 700, 16384); }); report('chorus', { side: w, blur });
  expect(w[0]).toBeLessThan(-60); expect(w[1]).toBeGreaterThan(-15); expect(blur[2]).toBeGreaterThan(blur[1] + 6);
}, T);
for (const [type, ref] of [['flanger', 'riff'], ['phaser', 'keys']]) it(`${type}: 音色が時間とともにうねる。やりすぎると大きく速くうねる`, () => {
  common(type, 2); const x = takes(type, [ref]), m = [motion(x.dry, x.good), motion(x.dry, x.much)]; report(type, { depth: m.map(v => v.depth), speed: m.map(v => v.speed) });
  expect(m[0].depth).toBeGreaterThan(3); expect(m[1].speed).toBeGreaterThan(m[0].speed * 1.5);
}, T);
it('distortion: 倍音が増えてリフが前に出る', () => {
  common('distortion'); const x = takes('distortion', ['bass']), h = three(x, s => band(mono(s), 700, 12000) - band(mono(s), 40, 700)); report('distortion', { harmonics: h });
  expect(h[1]).toBeGreaterThan(h[0] + 12); expect(h[2]).toBeGreaterThan(h[1] + 3);
}, T);
it('saturation: 小さなスピーカーでも聞こえる帯域に倍音ができる', () => {
  common('saturation'); const x = takes('saturation', ['sub']), h = three(x, s => band(mono(s), 120, 2000) - band(mono(s), 25, 75)); report('saturation', { harmonics: h });
  expect(h[1]).toBeGreaterThan(h[0] + 12); expect(h[2]).toBeGreaterThan(h[1] + 3);
}, T);
it('bitcrusher: 段の数が減り、無かった高音のざらつきが出る', () => {
  common('bitcrusher'); const x = takes('bitcrusher', ['lead']), steps = three(x, s => new Set(Array.from(s[0], v => Math.round(v * 1e4))).size), error = (s: Stereo) => rms(s[0].map((v, i) => v - x.dry[0][i])) / rms(x.dry[0]), grit = three(x, s => band(mono(s), 5000, 16000) - band(mono(s), 200, 3000)); report('bitcrusher', { steps, grit, error: [error(x.good), error(x.much)] });
  expect(steps[0]).toBeGreaterThan(500); expect(steps[1]).toBeLessThanOrEqual(129); expect(steps[2]).toBeLessThanOrEqual(17); expect(grit[1]).toBeGreaterThan(grit[0] + 10); expect(error(x.much)).toBeGreaterThan(error(x.good) * 2);
}, T);
it('autotune: 音程のずれが縮む。やりすぎるとすべり込みまで階段になる', () => {
  common('autotune'); const x = takes('autotune', ['vocal']), n = DEMOS.autotune.tracks.vocal.notes;
  const err = (s: Stereo) => n.map(q => { const m = mono(s), a = frames('autotune', q.start + q.duration * .5), p = pitch(m.subarray(a, a + 2400)); return p === null ? 999 : Math.abs(p - q.pitch) * 100; });
  const e = three(x, s => mean(err(s))), worst = three(x, s => Math.max(...err(s)));
  // 半音の目盛りに乗っている時間の割合
  const onGrid = three(x, s => { const m = mono(s); let hit = 0, all = 0; for (const q of n) for (let t = q.start + 60; t < q.start + q.duration - 200; t += 40) { const a = frames('autotune', t), p = pitch(m.subarray(a, a + 1600)); if (p === null) continue; all++; if (Math.abs(p - Math.round(p)) < .15) hit++; } return hit / all; });
  report('autotune', { cents: e, worst, onGrid });
  expect(e[0]).toBeGreaterThan(30); expect(worst[1]).toBeLessThan(15); expect(worst[2]).toBeLessThan(12); expect(onGrid[2]).toBeGreaterThan(onGrid[1] + .08); expect(onGrid[1]).toBeGreaterThan(onGrid[0] + .3);
}, T);
it('tape_stop: 4小節目の終わりで音程が落ちて止まり、5小節目からは元のまま', () => {
  const x = common('tape_stop'), end = frames('tape_stop', 4 * BAR), stop = three(x, s => db(peak([s[0].subarray(end - SR * .005, end), s[1].subarray(end - SR * .005, end)])));
  const gap = (s: Stereo, a: number, b: number) => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(s[0][i] - x.dry[0][i])); return m; };
  const v = takes('tape_stop', ['lead']), p = [v.dry, v.good].map(s => pitch(mono(at('tape_stop', s, 3, 12.5, .3)), 200, 1500) ?? NaN), before = [gap(x.good, 0, frames('tape_stop', 3.4 * BAR)), gap(x.much, 0, frames('tape_stop', 2 * BAR))], after = [x.good, x.much].map(s => gap(s, end + SR * .4, s[0].length)); report('tape_stop', { stop, pitch: p, before, after });
  expect(stop[0]).toBeGreaterThan(-25); expect(stop[1]).toBeLessThan(-45); expect(stop[2]).toBeLessThan(-45); expect(p[1]).toBeLessThan(p[0] - 10);
  for (const d of [...before, ...after]) expect(d).toBeLessThan(1e-3);
  expect(db(rms(at('tape_stop', x.good, 4, 0, 2)[0]))).toBeGreaterThan(-25);
}, T);
