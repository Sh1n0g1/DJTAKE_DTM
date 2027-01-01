import { describe, expect, it } from 'vitest';
import raw from '../../../shared/spec.json';
import { DEMOS } from './data.ts';
import { homeOf } from './demo.ts';
import { GROUPS, LESSONS } from './lessons.ts';

interface Def { type: string; min?: number; max?: number; default: unknown; options?: string[]; only?: 'clip' | 'track' }
const FX = raw.effects as unknown as Record<string, { params: Record<string, Def> }>;
/** お手本の曲で挿す場所 */
const place = (type: string) => homeOf(DEMOS[type]) === 'clip' ? 'clip' : 'track';
it('クリップに挿しておく曲は、終わりに合わせて動く3つだけ', () => expect(Object.keys(FX).filter(t => place(t) === 'clip').sort()).toEqual(['pitch_bend', 'stutter', 'tape_stop']));
const usable = (type: string, key: string) => { const d = FX[type].params[key]; return !!d && (!d.only || d.only === place(type)); };

describe('エフェクト講座の本文', () => {
  it('全エフェクトが1回ずつ、分類の順に並ぶ', () => {
    expect(LESSONS.map(l => l.type).sort()).toEqual(Object.keys(FX).sort());
    const at = LESSONS.map(l => GROUPS.findIndex(g => g.id === l.group));
    expect(at).not.toContain(-1); expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(new Set(at).size).toBe(GROUPS.length);
  });
  it.each(LESSONS.map(l => [l.type, l] as const))('%s', (type, l) => {
    expect([...l.role].length).toBeLessThanOrEqual(25);
    expect(l.explain.length).toBeGreaterThanOrEqual(2); expect(l.explain.length).toBeLessThanOrEqual(3);
    expect(l.use.length).toBeGreaterThanOrEqual(2); expect(l.use.length).toBeLessThanOrEqual(3);
    // つまみ: 定義にあり、挿す場所で画面に出るもの
    const keys = l.knobs.map(k => k.key);
    expect(keys.length).toBeGreaterThanOrEqual(2); expect(keys.length).toBeLessThanOrEqual(4); expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter(k => !usable(type, k))).toEqual([]);
    // 課題: 触れるつまみで、届く範囲にあり、初期値のままでは達成にならない
    const { key, min, max, is } = l.task, d = FX[type].params[key];
    expect(keys).toContain(key);
    if (d.type === 'float') {
      expect(is).toBeUndefined(); expect(min ?? max).toBeDefined();
      const lo = min ?? d.min!, hi = max ?? d.max!;
      expect(lo).toBeGreaterThanOrEqual(d.min!); expect(hi).toBeLessThanOrEqual(d.max!); expect(lo).toBeLessThan(hi);
      expect((d.default as number) >= lo && (d.default as number) <= hi).toBe(false);
    } else {
      expect(min).toBeUndefined(); expect(max).toBeUndefined();
      if (d.type === 'enum') expect(d.options).toContain(is); else expect(typeof is).toBe('boolean');
      expect(is).not.toBe(d.default);
    }
    // クイズ: 3択で、答えが選択肢の中にある
    expect(l.quiz.choices).toHaveLength(3); expect(new Set(l.quiz.choices.map(c => c.t)).size).toBe(3);
    expect(l.quiz.choices[l.quiz.answer]).toBeDefined();
    expect(l.quiz.choices.map(c => c.why.startsWith('その通り'))).toEqual([0, 1, 2].map(i => i === l.quiz.answer));
    const texts = [l.role, ...l.explain, ...Object.values(l.listen), ...l.knobs.map(k => k.what), l.task.text, l.task.result, l.quiz.q, ...l.quiz.choices.flatMap(c => [c.t, c.why]), ...l.use, l.care];
    expect(texts.filter(x => !x.trim())).toEqual([]);
  });
  it('クイズの答えの位置が偏らない', () => { for (const i of [0, 1, 2]) expect(LESSONS.filter(l => l.quiz.answer === i).length).toBeGreaterThanOrEqual(5); });
});
