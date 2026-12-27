import { describe, expect, it } from 'vitest';
import { hannSpectrumDb } from '@engine';
import { FxUnit } from '../../../engine/src/effects.ts';
import { responseDb } from './eq.ts';
import { hasKanji, morae, overlaps, sections, sheet, sung, targets } from './lyrics.ts';
import { chordNotes, dbToPos, floorTick, nearestZero, posToDb, snapTick, snapToScale, toDisplay, toSource, trimMap } from './scale.ts';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
describe('EQ応答', () => {
  it('中心周波数で設定どおりのゲインになり、フラットなら0dB', () => {
    expect(responseDb('eq', { mid1_freq: 1000, mid1_gain: 9, mid1_q: 2 }, [1000])[0]).toBeCloseTo(9, 1);
    responseDb('eq', {}, [20, 1000, 20000]).forEach(d => expect(Math.abs(d)).toBeLessThan(1e-6));
    expect(responseDb('lowpass', { freq: 1000, q: .707, slope: '12' }, [1000])[0]).toBeCloseTo(-3.01, 1);
    expect(responseDb('eq', { mid1_freq: 1000, mid1_gain: 9 }, [1000], 0)[0]).toBeCloseTo(0, 6);
  });
  it('エンジンの実際のインパルス応答と一致する', () => {
    for (const [type, p, mix] of [['eq', { hp_on: true, hp_freq: 80, low_gain: 6, mid2_freq: 3000, mid2_gain: -12, mid2_q: 4, high_gain: 5 }, 1], ['highpass', { freq: 500, q: 2, slope: '24' }, .6]] as const) {
      const fx = new FxUnit(type, 48000), n = 16384, L = new Float32Array(n), R = new Float32Array(n); fx.setParams(p as any); fx.mix = mix;
      const ctx = { bpm: 120, tick: 0, playing: false } as any, a = new Float32Array(128), b = new Float32Array(128); for (let i = 0; i < 100; i++) { a.fill(0); b.fill(0); fx.process(a, b, 128, ctx); }
      for (let i = 0; i < n; i += 128) { a.fill(0); b.fill(0); if (!i) a[0] = b[0] = 1; fx.process(a, b, 128, ctx); L.set(a, i); }
      const fs = [100, 500, 1000, 3000, 9000], want = responseDb(type, p as any, fs, mix);
      fs.forEach((f, k) => { let re = 0, im = 0; const w = 2 * Math.PI * f / 48000; for (let i = 0; i < n; i++) { re += L[i] * Math.cos(w * i); im -= L[i] * Math.sin(w * i); } expect(20 * Math.log10(Math.hypot(re, im))).toBeCloseTo(want[k], 1); });
    }
  });
});
describe('座標とグリッド', () => {
  it('フェーダーの目盛りは往復で一致する', () => { for (const d of [-90, -50, -30, -12.3, -5, 0, 6, 12]) expect(posToDb(dbToPos(d))).toBeCloseTo(d, 6); expect(dbToPos(-Infinity)).toBe(0); });
  it('グリッドは絶対位置を基準に吸着する', () => { expect(snapTick(250, 240, 100)).toBe(140); expect(floorTick(500, 240, 100)).toBe(380); expect(snapTick(3.6, 0)).toBe(4); });
  it('スケールへの吸着と和音', () => { expect(snapToScale(61, 0, MAJOR)).toBe(60); expect(snapToScale(64, 0, MAJOR)).toBe(64); expect(chordNotes('スケール3和音', 62, 0, MAJOR)).toEqual([62, 65, 69]); expect(chordNotes('スケール4和音', 60, 0, MAJOR)).toEqual([60, 64, 67, 71]); expect(chordNotes('メジャー', 125, 0, MAJOR)).toEqual([125]); });
  it('リバースとストレッチを含めて素材位置に戻せる', () => {
    for (const reverse of [false, true]) { const c = { offset: 1000, length: 4000, stretch: 2, reverse }; for (const d of [0, 1234, 8000]) expect(toDisplay(c, toSource(c, d))).toBeCloseTo(d); }
    expect(trimMap({ offset: 1000, length: 4000, stretch: 2, reverse: false }, 2000, 4000)).toEqual({ offset: 2000, length: 1000 }); expect(trimMap({ offset: 1000, length: 4000, stretch: 2, reverse: true }, 2000, 4000)).toEqual({ offset: 3000, length: 1000 });
  });
  it('最も近いゼロクロスを探す', () => { const x = Float32Array.from({ length: 200 }, (_, i) => Math.sin((i - 50.5) / 20)); expect(nearestZero(x, 60)).toBe(51); expect(nearestZero([1, 1, 1], 1)).toBe(1); });
  it('フルスケールのサイン波は0dBFSになる', () => { const n = 4096, x = Float32Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * 100 * i / n)), o = new Float32Array(n / 2); hannSpectrumDb(x, o); expect(o[100]).toBeCloseTo(0, 1); });
});
describe('歌詞', () => {
  const N = (pitch: number, start: number, duration = 100) => ({ pitch, start, duration, velocity: 100 });
  it('1音ずつに分ける', () => {
    expect(morae('きゃっと うたー、\nファーン!')).toEqual(['きゃ', 'っ', 'と', 'う', 'た', 'ー', 'ファ', 'ー', 'ン']); expect(morae("ｶﾞ Don't stop 夜空")).toEqual(['ガ', "Don't", 'stop', '夜', '空']); expect(morae(' 、')).toEqual([]); expect([hasKanji('夜空'), hasKanji('よぞら')]).toEqual([true, false]);
  });
  it('和音は一番高い音だけに、選んだ範囲へ順に入れる', () => {
    const ns = { a: N(60, 0), b: N(67, 0), c: N(62, 200), d: N(64, 400) }; expect(sung(ns)).toEqual(['b', 'c', 'd']); expect(targets(ns, new Set())).toEqual(['b', 'c', 'd']); expect(targets(ns, new Set(['c']))).toEqual(['c', 'd']); expect(targets(ns, new Set(['d', 'a']))).toEqual(['a', 'd']); expect(overlaps(ns)).toBe(1); expect(overlaps({ a: N(60, 0, 300), b: N(62, 100, 50), c: N(64, 200) })).toBe(2);
  });
});
describe('歌詞一覧', () => {
  it('歌詞のあるクリップを曲の順に並べ、2小節ごとに改行する', () => {
    const N = (start: number, lyric?: string, pitch = 60) => ({ pitch, start, duration: 450, velocity: 100, ...(lyric ? { lyric } : {}) }), clip = (name: string, start: number, ns: any[]) => ({ type: 'midi', track_id: 't', name, start, length: 15360, cc: {}, muted: false, notes: Object.fromEntries(ns.map((n, i) => [i, n])) });
    const doc: any = { time_signatures: [{ tick: 0, num: 4, den: 4 }], clips: { b: clip('Hook 2 Final', 30720, [N(0, 'にゃ')]), a: clip('Verse', 15360, [N(480, 'さ'), N(0, 'あ'), N(0, '低', 40), N(1920, 'ひ'), N(2400), N(7680, 'love'), N(8160, 'you'), N(15360, '外')]), x: clip('歌なし', 0, [N(0)]) } }, s = sections(doc);
    expect(sheet(s)).toBe('[Verse]\nあさ ひ・\nlove you\n\n[Hook 2 Final]\nにゃ\n'); expect(s[0].lines.map(l => [l.tick, l.bar])).toEqual([[15360, 5], [23040, 7]]);
  });
});
