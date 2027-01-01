import { midiToFreq, TempoMap, type VocalNote } from '@engine';
import { describe, expect, it } from 'vitest';
import { at0, at1, center, chunks, corrected, curveAt, drawCurve, edited, frameTick, joinable, magnet, patch, pitchBy, pitchTo, real, rowId, rows, settle, snapPitch, spans, splitAt, SR, thin, tickFrame, timeBy, toMidi, unwarp, warp, type Place, type VoiceAnalysis } from './model.ts';

const flat = new TempoMap([{ tick: 0, bpm: 120 }]), moving = new TempoMap([{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }, { tick: 3840, bpm: 180 }]);
const place = (p: Partial<Place> = {}): Place => ({ start: 960, offset: 0, length: SR * 8, stretch: 1, reverse: false, ...p });
const midi0 = new Float32Array(), HOP = 480, note = (p: Partial<VocalNote> = {}): VocalNote => ({ start: 0, end: SR, source: 60, ...p });
/** 1秒ぶんの、揺れ(cent)とずれ(半音)のある音程 */
const sing = (cents = 0, drift = 0, base = 60) => Float32Array.from({ length: 100 }, (_, i) => base + drift * (i / 100 - .5) + cents / 100 * Math.sin(2 * Math.PI * 5 * i / 100));
const analysis = (notes: [number, number, number][], midi = sing()): VoiceAnalysis => ({ version: 1, sample_rate: SR, hop: HOP, f0: [...midi].map(m => midiToFreq(m)), confidence: [], kind: '', notes: notes.map(([start, end, source]) => ({ start, end, source, confidence: 1, vibrato: null, drift_cents: 0 })), range: null, key: null, reason: null });

describe('位置の変換', () => {
  it('テンポ・offset・stretch・reverseのどの組み合わせでも往復する', () => {
    for (const tm of [flat, moving]) for (const offset of [0, 12345]) for (const stretch of [.5, 1, 1.7]) for (const reverse of [false, true]) { const c = place({ offset, stretch, reverse }); for (const f of [offset, offset + 1000, offset + SR * 3.3, offset + c.length]) expect(tickFrame(c, tm, frameTick(c, tm, f))).toBeCloseTo(f, 4); }
  });
  it('120 BPMでは1秒が1920tick。offsetの位置がクリップの頭、stretchで伸びる', () => {
    expect(frameTick(place(), flat, SR)).toBeCloseTo(960 + 1920); expect(frameTick(place({ offset: SR }), flat, SR)).toBeCloseTo(960); expect(frameTick(place({ stretch: 2 }), flat, SR)).toBeCloseTo(960 + 3840);
  });
  it('reverseでは素材の終わりがクリップの頭に来て、後ろの素材ほど左に出る', () => { const c = place({ offset: SR, length: SR * 2, reverse: true }); expect(frameTick(c, flat, SR * 3)).toBeCloseTo(960); expect(frameTick(c, flat, SR)).toBeCloseTo(960 + 3840); });
  it('途中でテンポが変わる曲', () => { const c = place({ start: 0 }); expect(frameTick(c, moving, SR)).toBeCloseTo(1920); expect(frameTick(c, moving, SR * 2)).toBeCloseTo(2880); expect(frameTick(c, moving, SR * 3)).toBeCloseTo(3840); expect(frameTick(c, moving, SR * 4)).toBeCloseTo(3840 + 2880); });
  it('波形の区切りはテンポの変わり目で切れ、隙間も重なりも無い', () => {
    const c = place({ start: 0 }), k = chunks(c, moving, [0, 1920, 3840], 500, 6000); expect(k.map(x => [x.a, x.b])).toEqual([[500, 1920], [1920, 3840], [3840, 6000]]); expect(k[1].f0).toBeCloseTo(k[0].f1); expect(k[1].f1 - k[1].f0).toBeCloseTo(SR * 2);
    const r = chunks(place({ start: 0, reverse: true }), moving, [0, 1920, 3840], 0, 3840); expect(r[0].f1).toBeCloseTo(SR * 8); expect(r[0].f0).toBeCloseTo(r[1].f1); expect(chunks(c, moving, [], -500, -10)).toEqual([]);
  });
});
describe('吸い付き', () => {
  it('半音・自由・スケール', () => { expect(snapPitch(60.4, 'semi', 0, [])).toBe(60); expect(snapPitch(60.456, 'free', 0, [])).toBe(60.46); const major = [0, 2, 4, 5, 7, 9, 11]; expect(snapPitch(61.2, 'scale', 0, major)).toBe(62); expect(snapPitch(60.9, 'scale', 0, major)).toBe(60); expect(snapPitch(66.4, 'scale', 7, major)).toBe(66); expect(snapPitch(60.4, 'scale', 0, [])).toBe(60); });
  it('位置は近い時だけ拍に付く', () => { expect(magnet(950, 960, 20)).toBe(960); expect(magnet(900, 960, 20)).toBe(900); expect(magnet(950, 0, 20)).toBe(950); });
});
describe('文書の音符と解析の音符', () => {
  const an = analysis([[0, 48000, 60], [48000, 96000, 62]]), midi = toMidi(an.f0);
  it('触った音符だけが文書にあり、残りは解析から出る。IDは解析の位置から決まる', () => { const id = rowId(0), l = rows(an, { [id]: note({ shift: 1 }) }, midi); expect(l.map(r => [r.id, r.saved])).toEqual([[id, true], [rowId(48000), false]]); expect(rows(an, {}, midi).map(r => r.id)).toEqual(l.map(r => r.id)); });
  it('IDの付け方はサーバーと同じ。文書のIDとは重ならない', () => { expect(rowId(48000)).toBe('n48000'); const l = rows(an, { n20000: note({ end: 20000 }) }, midi); expect(new Set(l.map(r => r.id)).size).toBe(3); });
  it('分割した片方を消すと、その部分だけが解析の音符に戻る', () => { const l = rows(an, { x: note({ start: 0, end: 20000 }) }, midi); expect(l.map(r => [r.n.start, r.n.end, r.saved])).toEqual([[0, 20000, true], [20000, 48000, false], [48000, 96000, false]]); expect(l[1].n.source).toBeCloseTo(60, 3); });
  it('結合した音符の下に、元の音符は出ない。わずかな隙間も出ない', () => { expect(rows(an, { j: note({ end: 96000 }) }, midi)).toHaveLength(1); expect(rows(an, { j: note({ start: 100, end: 95900 }) }, midi)).toHaveLength(1); });
  it('保存は、無い音符には位置と元の音程を付け、ある音符は変えた分だけ、消えた音符は送らない', () => { const l = rows(an, { x: note() }, midi), v = rowId(48000); expect(patch(l, { x: { shift: 2 }, [v]: { shift: 1 }, gone: { shift: 1 } })).toEqual({ x: { shift: 2 }, [v]: { start: 48000, end: 96000, source: 62, shift: 1 } }); });
  it('解析が無くても、文書の音符は出る', () => expect(rows(null, { x: note() }, new Float32Array())).toHaveLength(1));
});
describe('操作', () => {
  it('音程。範囲を守り、手描きの線は線ごと動く', () => { expect(pitchBy(note({ shift: .5 }), 1)).toEqual({ shift: 1.5 }); expect(pitchBy(note(), 99)).toEqual({ shift: 24 }); expect(pitchTo(note({ source: 60.3 }), 62)).toEqual({ shift: 1.7 }); const c = note({ curve: [[0, 60], [SR, 61]] }); expect(pitchBy(c, 2)).toEqual({ curve: [[0, 62], [SR, 63]] }); expect(center(c)).toBe(60.5); });
it('位置と長さ。素材の外へは出ず、短くなりすぎない', () => { const l = rows(null, { n: note({ start: 1000, end: 49000 }) }, midi0), f = (p: 'move' | 'start' | 'end', d: number) => timeBy(l, r => r.n, new Set(['n']), p, d, SR * 2).n; expect(f('move', 500)).toEqual({ to_start: 1500, to_end: 49500 }); expect(f('move', -9999)).toEqual({ to_start: 0, to_end: 48000 }); expect(f('end', -99999)).toEqual({ to_start: 1000, to_end: 3400 }); expect(f('start', 99999)).toEqual({ to_start: 46600, to_end: 49000 }); });
  it('隣を縮めすぎない所で止まり、くっついた隣は境目が一緒に動く', () => {
    const l = rows(null, { a: note({ end: 20000 }), b: note({ start: 20000, end: 40000 }), c: note({ start: 60000, end: 80000 }) }, midi0), f = (d: number, ids = ['b']) => timeBy(l, r => r.n, new Set(ids), 'move', d, SR * 3);
    expect(f(99999).b).toEqual({ to_start: 57120, to_end: 77120 }); expect(f(-99999).b).toEqual({ to_start: 2400, to_end: 22400 }); expect(Object.keys(f(500, ['a', 'b', 'c']))).toHaveLength(3); expect(f(99999, ['b', 'c']).b.to_start).toBe(20000 + SR * 3 - 80000);
    const m = settle(l, r => r.id === 'b' ? { ...r.n, ...f(1000).b } : r.n); expect(m.get('a')).toMatchObject({ to_start: 0, to_end: 21000 }); expect(m.has('b')).toBe(false); expect(m.has('c')).toBe(false); expect(settle(l, r => r.n).size).toBe(0);
  });
  it('分割は、動かした後の見た目の位置から元の位置を求める', () => { const n = note({ to_start: 10000, to_end: 10000 + SR * 2 }); expect(splitAt(n, 10000 + SR)).toBe(SR / 2); expect(splitAt(n, 10010)).toBeNull(); expect(unwarp(n, warp(n, 12345))).toBeCloseTo(12345); });
  it('結合は、隣り合う2つ以上だけ', () => { const l = rows(analysis([[0, 9000, 60], [9000, 18000, 61], [18000, 27000, 62]]), {}, new Float32Array()), i = l.map(r => r.id); expect(joinable(l, new Set([i[0], i[1]]))).toBe(true); expect(joinable(l, new Set([i[0], i[2]]))).toBe(false); expect(joinable(l, new Set([i[0]]))).toBe(false); });
  it('変わらない項目は送らない', () => { const l = rows(null, { a: note({ shift: 1 }), b: note({ start: SR, end: SR * 2 }) }, midi0); expect(real(l, { a: { shift: 1 }, b: { shift: 0, vibrato: 1, curve: [], to_start: SR, to_end: SR * 2 } })).toEqual({}); expect(real(l, { a: { shift: 0, drift: 0 } })).toEqual({ a: { shift: 0 } }); });
  it('変えていない音符を編集済みにしない', () => { expect(edited(note({ shift: 0, vibrato: 1, drift: 0, to_start: 0, to_end: SR, curve: [] }))).toBe(false); expect(edited(note({ vibrato: .5 }))).toBe(true); });
});
describe('補正後の線', () => {
  const swing = (y: Float32Array) => { const m = [...y].slice(25, 75); return Math.max(...m) - Math.min(...m); };
  it('何も変えなければ元の線と同じ', () => { const m = sing(40, 1), l = corrected(note(), m, HOP); l.y.forEach((y, i) => expect(y).toBeCloseTo(m[i], 4)); expect(l.x[10]).toBe(4800); });
  it('ビブラート0で揺れが消え、2で倍になる', () => { const m = sing(50); expect(swing(corrected(note({ vibrato: 0 }), m, HOP).y)).toBeLessThan(.12); expect(swing(corrected(note({ vibrato: 2 }), m, HOP).y)).toBeGreaterThan(1.8); });
  it('ずれ補正1で中心に揃い、ビブラートは残る', () => { const m = sing(30, 2), y = corrected(note({ drift: 1 }), m, HOP).y; expect(Math.abs(y[30] - y[70])).toBeLessThan(.15); expect(swing(y)).toBeGreaterThan(.4); });
  it('無声の所は途切れ、位置を動かすと線も動く', () => { const m = sing(); m[50] = NaN; const l = corrected(note({ shift: 3, to_start: SR, to_end: SR * 3 }), m, HOP); expect(l.y[50]).toBeNaN(); expect(l.y[10]).toBeCloseTo(63); expect(l.x[0]).toBe(SR); expect(l.x[50]).toBe(SR * 2); });
  it('手描きの線は、ほかの設定より優先する', () => { const l = corrected(note({ shift: 5, curve: [[0, 60], [SR, 70]] }), sing(), HOP); expect(l.y[0]).toBe(60); expect(l.y[50]).toBeCloseTo(65); expect(curveAt([[10, 1], [20, 2]], 99)).toBe(2); });
  it('描いた所だけが変わり、残りは今の線のまま', () => { const m = sing(), c = drawCurve(note({ shift: 2 }), [[24000, 65], [28800, 65], [99999, 70]], m, HOP)!; expect(curveAt(c, 4800)).toBeCloseTo(62, 1); expect(curveAt(c, 26000)).toBeCloseTo(65); expect(curveAt(c, 43200)).toBeCloseTo(62, 1); expect(drawCurve(note(), [[99999, 60]], m, HOP)).toBeNull(); });
  it('線の点を減らしても、形はほぼ同じ', () => { const c = Array.from({ length: 500 }, (_, i): [number, number] => [i * 480, 60 + Math.sin(i / 40)]), t = thin(c); expect(t.length).toBeLessThan(120); for (const [f, p] of c) expect(Math.abs(curveAt(t, f) - p)).toBeLessThan(.021); });
});
it('子音・息・無音の範囲', () => expect(spans('vvuubbsv', 0, 99)).toEqual([{ k: 'u', a: 2, b: 4 }, { k: 'b', a: 4, b: 6 }, { k: 's', a: 6, b: 7 }]));
