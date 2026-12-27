import { expect, it } from 'vitest';
import { makeEta } from './eta.ts';
it('残り時間: 一定の速さなら実際の残りと合い、最初は見積もらない', () => {
  const eta = makeEta(); expect(eta(0, 0)).toBeNull(); let r: number | null = null;
  for (let t = 800; t <= 50000; t += 400) { r = eta(Math.floor(t / 2000) * .02, t); if (t > 6000) expect(Math.abs(r! - (100 - t / 1000))).toBeLessThanOrEqual(2); }
});
it('残り時間: 途中で遅くなれば伸び、進捗が止まっても負にならない', () => {
  const eta = makeEta(); let t = 0, p = 0; for (; p < .5; p += .01) eta(p, t += 500); const fast = eta(p, t)!; for (; p < .7; p += .01) eta(p, t += 2000); expect(eta(p, t)!).toBeGreaterThan(fast * 1.5); expect(eta(p, t + 1e6)).toBe(0);
});
