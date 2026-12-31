import { expect, it } from 'vitest';
import { barTick, clock, firstSpan, lastBar, lyricBody, spanTicks, styleOf } from './VideoExport.tsx';
const doc = (o: object = {}) => ({ tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], clips: { c: { type: 'midi', start: 0, length: 3840 * 10, muted: false } }, ...o }) as any;
it('小節の範囲は、終わりの小節の最後まで', () => {
  const d = doc(); expect(lastBar(d)).toBe(10); expect(spanTicks(d, 'bars', { bar0: 5, bar1: 8, sec0: 0, sec1: 0 })).toEqual({ start: 3840 * 4, end: 3840 * 8 }); expect(firstSpan(d)).toEqual({ bar0: 1, bar1: 8, sec0: 0, sec1: 20 });
});
it('途中で拍子やテンポが変わっても合う', () => {
  const d = doc({ time_signatures: [{ tick: 0, num: 4, den: 4 }, { tick: 7680, num: 3, den: 4 }], tempo_map: [{ tick: 0, bpm: 120 }, { tick: 3840, bpm: 60 }] });
  expect([1, 2, 3, 4, 5].map(b => barTick(d, b))).toEqual([0, 3840, 7680, 10560, 13440]); expect(spanTicks(d, 'seconds', { bar0: 1, bar1: 1, sec0: 1, sec1: 4 })).toEqual({ start: 1920, end: 5760 });
});
it('エコライザーは、選ばなければ縦が円、横が棒', () => { expect(styleOf({ orientation: 'portrait', style: null })).toBe('circle'); expect(styleOf({ orientation: 'landscape', style: null })).toBe('bars'); expect(styleOf({ orientation: 'portrait', style: 'bars' })).toBe('bars'); expect(styleOf({ orientation: 'landscape', style: 'clips' })).toBe('clips'); });
it('表示と歌詞の指定', () => { expect(clock(65.04)).toBe('1:05.0'); expect(lyricBody('off')).toEqual({ lyrics: false }); expect(lyricBody('trk')).toEqual({ lyrics: true, lyrics_track_id: 'trk' }); });
