import { describe, expect, it } from 'vitest';
import { spec } from '@engine';
import { gapRegion, hitEdge, KEY_OFFSET, mergeAt, moveEdge, paramsFor, parseNote, planMapping, type Mapping } from './util.ts';

const S = (id: string, a: number, b: number, root: number | null = null, enabled = true) => ({ id, start_frame: a, end_frame: b, root_note: root, enabled, locked: false });
const M = (m: Partial<Mapping>): Mapping => ({ mode: 'chromatic', start_note: 36, duplicates: 'round_robin', ...m });
const list = [S('a', 1000, 5000, 60), S('b', 5000, 9000, 60), S('c', 20000, 30000, 64), S('d', 40000, 41000, null), S('e', 50000, 60000, 67, false)];

describe('音名', () => { it('番号に変換する', () => { expect(['C4', 'f#3', 'Eb2', 'B♭-1', '60', 'H2', '200', 'G9', 'A9'].map(parseNote)).toEqual([60, 54, 39, 10, 60, null, null, 127, null]); }); it('PCキーが1オクターブ上へつながる', () => { expect([KEY_OFFSET.KeyZ, KEY_OFFSET.Comma, KEY_OFFSET.KeyQ, KEY_OFFSET.KeyI]).toEqual([0, 12, 12, 24]); }); });
describe('割り当て', () => {
  it('半音ずつ、無効なものを飛ばす', () => expect([...planMapping(list, M({}))]).toEqual([[36, ['a']], [37, ['b']], [38, ['c']], [39, ['d']]]));
  it('鍵盤の上限を越えない', () => expect(planMapping(list, M({ mode: 'drum', start_note: 126 })).size).toBe(2));
  it('音程順、重複と手動選択', () => { expect(planMapping(list, M({ mode: 'pitch' })).get(60)).toEqual(['a', 'b']); expect(planMapping(list, M({ mode: 'pitch', duplicates: 'manual', selection: { 60: 'b' } })).get(60)).toEqual(['b']); expect(planMapping(list, M({ mode: 'pitch' })).size).toBe(2); });
  it('1つを全鍵盤に', () => { const m = planMapping(list, M({ mode: 'instrument', root_slice_id: 'c' })); expect(m.size).toBe(128); expect(m.get(0)).toEqual(['c']); });
});
describe('境界', () => {
  it('接した境界は両側を一緒に動かす', () => { const e = hitEdge(list, 5010, 50)!; expect(e.mate).toBeTruthy(); const u = moveEdge(list, e, 6000, 99999); expect(u).toHaveLength(2); expect(u.flatMap(x => [x.start_frame, x.end_frame]).filter(Boolean)).toEqual([6000, 6000]); });
  it('隣を越えない', () => { expect(moveEdge(list, { id: 'c', edge: 'start' }, 0, 99999)).toEqual([{ id: 'c', start_frame: 9000 }]); expect(moveEdge(list, { id: 'c', edge: 'end' }, 99999, 99999)).toEqual([{ id: 'c', end_frame: 40000 }]); });
  it('片側だけ動かすときは隙間を作る向きだけ', () => { const u = moveEdge(list, { id: 'a', edge: 'end', mate: 'b' }, 8000, 99999, true); expect(u).toEqual([{ id: 'a', end_frame: 5000 }]); });
  it('遠い位置では当たらない', () => expect(hitEdge(list, 15000, 100)).toBeNull());
  it('境界の削除は隣との結合', () => { expect(mergeAt(list, { id: 'b', edge: 'start' })).toEqual(['b', 'a']); expect(mergeAt(list, { id: 'a', edge: 'start' })).toBeNull(); });
  it('隙間への追加は次の手前まで', () => { expect(gapRegion(list, 15000, 99999)).toEqual([15000, 20000]); expect(gapRegion(list, 2000, 99999)).toBeNull(); });
});
it('分割方式ごとのパラメータは全て定義にある', () => { const all = new Set<string>(); for (const m of spec.slicer.params.mode.options!) for (const k of paramsFor(m)) { expect(spec.slicer.params[k], k).toBeTruthy(); all.add(k); } expect(Object.keys(spec.slicer.params).filter(k => !all.has(k)).sort()).toEqual(['auto_mapping', 'mode']); });
