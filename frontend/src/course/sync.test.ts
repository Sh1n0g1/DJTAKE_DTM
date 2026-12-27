/** 音声テスト: トラックの差、切り替えの同期、音量補正 */
import { describe, expect, it } from 'vitest';
import { audible, compensate, MASTER, mix, type Audition } from './audition.ts';
import { BAR } from './data.ts';
import { measure } from './loud.worker.ts';
import { aud, db, diff, render, sec } from './testing.ts';
describe('版の差と切り替え', () => {
  const a: Audition = aud('12'), T = sec(3);
  it('足した楽器だけが増える(＋ドラム − ピアノ = ドラムのソロ)', () => { const p = render(mix(a, 'piano'), T), d = render(mix(a, 'drums'), T), s = render(mix(a, 'drums', 0, {}, { drums: true }), T), z = d.L.map((v, i) => v - p.L[i]); expect(db(s.L)).toBeGreaterThan(-40); expect(diff(z, s.L, 0, T)).toBeLessThan(db(s.L) - 40); }, 30000);
  it('鳴らしたまま切り替えても、位置は動かず、最初からその版を聴いた時と同じ音に合流する', () => { const at = sec(1) + .37, sw = render(mix(a, 'piano'), T, mix(a, 'bass'), at), b = render(mix(a, 'bass'), T), p = render(mix(a, 'piano'), T); expect(sw.pos).toBe(b.pos); expect(diff(sw.L, p.L, 0, at - .01)).toBeLessThan(-100); expect(diff(sw.L, b.L, sec(2), T)).toBeLessThan(db(b.L) - 40); }, 30000);
  it('止めた楽器の音は、切り替え後に残らない', () => { const sw = render(mix(a, 'bass'), T, mix(a, 'piano'), sec(1)), p = render(mix(a, 'piano'), T); expect(diff(sw.L, p.L, sec(1) + 1, T)).toBeLessThan(db(p.L) - 40); }, 30000);
  it.each(['12', '02'])('第%s回: 補正後の版どうしの大きさは、0.5 LU以内にそろい、割れない', id => { const a = aud(id), all = (g?: Record<string, number>) => Object.fromEntries(a.takes.map(t => [t.id, measure(audible(mix(a, t.id, g?.[t.id] ?? 0)), [], new Map())])), l = all(), g = compensate(l), after = Object.values(all(g)), v = Object.values(l).map(x => x.lufs), w = after.map(x => x.lufs); expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(.5); expect(Math.max(...w) - Math.min(...w)).toBeLessThan(.5); expect(Math.max(...w)).toBeLessThan(Math.max(...v) + .1); expect(Math.max(...after.map(x => x.peak))).toBeLessThan(-.5); }, 40000);
  it('試聴の長さは8小節で、繰り返しの終わりは小節の頭', () => { expect(a.doc.loop).toMatchObject({ start: 0, end: 8 * BAR }); expect(a.doc.tracks[MASTER].volume_db).toBe(0); });
});
