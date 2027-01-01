import { expect } from 'vitest';
import { DEMOS, lufs, peak, render, report, rms, takes, type Stereo } from './effects-demo.ts';

/** 小さな所だけを変えるもの。ゲートは休みの雑音、ブレス除去は合間の息だけなので、曲全体との差は小さい。その所の差は、それぞれの検査で測る */
const SMALL: Record<string, [number, number]> = { gate: [.02, .1], breath: [.02, .02] };
const off = (a: Stereo, b: Stereo) => rms(a[0].map((v, i) => v - b[0][i])) / rms(a[0]);
/** 全曲に共通の検査: 鳴る、割れない、小さすぎない、3つの設定がはっきり違う。響きが残るものは2周目も見る */
export function common(type: string, laps = 1) {
  const x = takes(type), t = [x.dry, x.good, x.much], p = t.map(peak), l = t.map(lufs), d = [off(x.dry, x.good), off(x.good, x.much)];
  if (laps > 1) p.push(...[DEMOS[type].good, DEMOS[type].much].map(s => peak(render(type, s, undefined, laps))));
  report(type, { peak: p, lufs: l, diff: d });
  for (const v of p) { expect(v).toBeLessThanOrEqual(1); expect(v).toBeGreaterThan(.05); } // NaNはどちらも満たさない
  expect(p[0]).toBeLessThan(.95); expect(l[0]).toBeGreaterThan(-24); expect(l[0]).toBeLessThan(-13);
  const [a, b] = SMALL[type] ?? [.1, .1]; expect(d[0]).toBeGreaterThan(a); expect(d[1]).toBeGreaterThan(b);
  return x;
}
