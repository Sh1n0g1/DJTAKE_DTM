/** 音声テスト: 全ての回の全ての版 */
import { describe, expect, it } from 'vitest';
import { audible, mix } from './audition.ts';
import { COURSE } from './data.ts';
import { aud, db, diff, render, sec } from './testing.ts';
describe('各試聴版の音', () => {
  it.each(Object.keys(COURSE.lessons))('第%s回: 全ての版が無音でなく、互いに違い、割れない', id => {
    const a = aud(id), len = Math.min(sec(COURSE.lessons[id].bars, COURSE.lessons[id].bpm), sec(4, COURSE.lessons[id].bpm)) , full = COURSE.lessons[id].bars === 8 && ['11', '12', 'hp'].includes(id) ? sec(6, COURSE.lessons[id].bpm) : len, out = a.takes.map(t => ({ id: t.id, x: render(audible(mix(a, t.id)), full) }));
    for (const o of out) { expect(db(o.x.L), `${id}/${o.id}`).toBeGreaterThan(-50); expect(o.x.L.every(Number.isFinite)).toBe(true); expect(o.x.L.reduce((m, v) => Math.max(m, Math.abs(v)), 0), `${id}/${o.id} のピーク`).toBeLessThanOrEqual(1); } for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(diff(out[i].x.L, out[j].x.L, 0, full), `${id}: ${out[i].id} と ${out[j].id}`).toBeGreaterThan(-66);
  }, 40000);
});
