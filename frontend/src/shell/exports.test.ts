import { expect, test } from 'vitest';
import { length, pair, size, when, type Exported } from './exports.ts';
const row = (id: string, filename: string, created_at: number, kind: string | null = null, project_id = 'p'): Exported => ({ id, filename, created_at, kind, project_id, url: '', size: 1, duration_sec: null, project_name: null });
test('権利情報は、一緒に書き出した行にまとめる', () => {
  const r = pair([row('t2', '曲_copyrights.txt', 4, 'copyrights'), row('b', '曲.mp4', 3), row('t1', '曲_copyrights.txt', 2, 'copyrights'), row('x', '曲.mp3', 1.5, null, 'q'), row('a', '曲.mp3', 1)]);
  expect(r.map(x => [x.id, x.rights?.id])).toEqual([['b', 't2'], ['x', undefined], ['a', 't1']]);
  expect(pair([row('t', '曲_copyrights.txt', 2, 'copyrights')]).map(x => x.id)).toEqual(['t']);   // 本体が無くても、行は消えない
});
test('日時は時間帯に合わせる', () => {
  const s = Date.UTC(2026, 11, 31, 15, 5) / 1000; expect(when(s, 'ja', 'Asia/Tokyo')).toMatch(/2027.01.01.*00:05/); expect(when(s, 'ja', 'America/New_York')).toMatch(/2026.12.31.*10:05/);
});
test('大きさと長さ', () => { expect([size(10), size(5 << 20), size(3 * 2 ** 30), length(59.7), length(125)]).toEqual(['1 KB', '5.0 MB', '3.0 GB', '1:00', '2:05']); });
