/** エフェクト講座の曲で、教えたい変化が本当に音に出ているかを測る(声を整えるもの)。声を変える・声で遊ぶものは effects-voice2.test.ts。歌は同梱の録音をそのまま鳴らす */
import crypto from 'node:crypto';
import { expect, it } from 'vitest';
import raw from '../../shared/effects.json';
import { DEMOS, SR, beats, band, db, flac, lufs, mean, mono, pitch, report, rms, spread, takes, three, type Stereo } from './effects-demo.ts';
import { common } from './effects-demo-common.ts';

const T = 60000;
it('同梱の歌を正しく読めて、曲の素材と長さが合う', () => {
  const used = new Set(Object.values(DEMOS).flatMap(d => Object.values(d.tracks).flatMap(t => t.clips ?? [])).map(c => c.media)); expect([...used].sort()).toEqual(['voice_female', 'voice_male']); expect(raw.version).toBe(1);
  for (const v of used) {
    const f = flac(v), x = f.channels[0], b = Buffer.alloc(x.length * 2); x.forEach((s, i) => b.writeInt16LE(s, i * 2)); expect([f.sampleRate, f.bits, f.channels.length]).toEqual([SR, 16, 1]); expect(crypto.createHash('md5').update(b).digest('hex')).toBe(f.md5);
    for (const d of Object.values(DEMOS)) for (const t of Object.values(d.tracks)) for (const c of t.clips ?? []) if (c.media === v) expect(c.offset + c.length).toBeLessThanOrEqual(x.length);
  }
});
it('vocal_tune: 低めに外れた3音が合う。やりすぎると揺れまで消える', () => {
  common('vocal_tune'); const x = takes('vocal_tune', ['vocal']), SPOTS = [[.8, 1.8], [2.4, 3.8], [4.2, 5.2]], read = (s: Stereo, [a, b]: number[]) => Array.from({ length: 24 }, (_, i) => pitch(mono(beats('vocal_tune', s, a + (b - a) * i / 24, .11)), 90, 400)).filter((p): p is number => p !== null).sort((p, q) => p - q);
  const err = (s: Stereo) => SPOTS.map(q => { const p = read(s, q); expect(p.length).toBeGreaterThan(20); return (p[p.length >> 1] - 48) * 100; }); // 真ん中の値
  const cents = [x.dry, x.good, x.much].map(err), flat = three(x, s => mean([...SPOTS, [12.6, 14.4]].map(q => mean(read(s, q).map(p => (Math.abs(p - Math.round(p)) < .03 ? 1 : 0)))))); report('vocal_tune', { dry: cents[0], good: cents[1], much: cents[2], flat }); // flat=目盛りの真上に張り付いている時間の割合
  for (const c of cents[0]) expect(c).toBeLessThan(-15); for (const c of cents[1]) expect(Math.abs(c)).toBeLessThan(10); for (const c of cents[2]) expect(Math.abs(c)).toBeLessThan(10); expect(flat[1]).toBeLessThan(.5); expect(flat[2]).toBeGreaterThan(.8);
}, T);
it('deesser: 「s」だけが下がる。やりすぎると母音の明るさまで消える', () => {
  common('deesser'); const x = takes('deesser', ['vocal']), s = three(x, v => band(mono(beats('deesser', v, 11.78, .26)), 5000, 14000, 2048)), vowel = three(x, v => band(mono(beats('deesser', v, 12.6, 2)), 5000, 14000)); report('deesser', { s, vowel });
  expect(s[1]).toBeLessThan(s[0] - 6); expect(Math.abs(vowel[1] - vowel[0])).toBeLessThan(2); expect(vowel[2]).toBeLessThan(vowel[1] - 5);
}, T);
it('breath: 合間の息が下がり、歌は残る。やりすぎると子音まで削れる', () => {
  common('breath'); const x = takes('breath', ['vocal']), rest = three(x, v => mean([[7.68, .16], [15.45, .4]].map(([a, n]) => db(rms(beats('breath', v, a, n)[0]))))), sung = three(x, v => mean([[0.2, 5.5], [8.3, 3], [12.2, 2.6]].map(([a, n]) => db(rms(beats('breath', v, a, n)[0])))));
  const tail = three(x, v => mean([[11.98, .12]].map(([a, n]) => db(rms(beats('breath', v, a, n)[0]))))); report('breath', { rest, sung, tail });
  expect(rest[0]).toBeGreaterThan(-45); expect(rest[1]).toBeLessThan(rest[0] - 10); expect(Math.abs(sung[1] - sung[0])).toBeLessThan(.2); expect(Math.abs(tail[1] - tail[0])).toBeLessThan(1); expect(tail[2]).toBeLessThan(tail[1] - 3);
}, T);
it('plosive: 出だしの低い「ボフッ」が下がり、声は残る。やりすぎると声の太さが減る', () => {
  common('plosive'); const x = takes('plosive', ['vocal']), pop = three(x, v => mean([[2, .3], [4, .3], [6, .2]].map(([a, n]) => band(mono(beats('plosive', v, a, n)), 20, 150, 4096)))), body = three(x, v => mean([2, 4, 6].map(a => band(mono(beats('plosive', v, a, .2)), 150, 600, 4096)))); report('plosive', { pop, body });
  expect(pop[1]).toBeLessThan(pop[0] - 6); expect(Math.abs(body[1] - body[0])).toBeLessThan(1); expect(body[2]).toBeLessThan(body[1] - 2);
}, T);
it('leveler: 言葉ごとの大きさの差が縮む。やりすぎると合間の雑音まで持ち上がる', () => {
  common('leveler'); const x = takes('leveler', ['vocal']), words = three(x, v => spread([[.3, 3.4], [4.3, 1.4], [6.3, 1], [8.4, 1.4], [10.4, 1], [12.4, 2.2]].map(([a, n]) => db(rms(beats('leveler', v, a, n)[0]))))), floor = three(x, v => db(rms(beats('leveler', v, 15.3, .5)[0])) - lufs(v)); report('leveler', { words, floor });
  expect(words[0]).toBeGreaterThan(4); expect(words[1]).toBeLessThan(words[0] * .5); expect(floor[2]).toBeGreaterThan(floor[1] + 3);
}, T);
