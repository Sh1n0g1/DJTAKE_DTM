/** 「試す操作」。いま編集中の版を受け取り、変えるパートのノートだけを返す。当てはまる所が無ければ null。書き込みは store.put() が下書きに行う。 */
import type { Note } from '@engine';
import { BAR, PAD, STEP, type Harmony } from '../course/data.ts';
import { inBar } from '../course/score.ts';
import { bassOf, pc } from '../course/theory.ts';
import { COMPOSE, REFS, type Ref } from './data.ts';
import { LEN, same, type Parts } from './draft.ts';
import { chordOf, harmonyIn, nearest, step, toTone } from './theory.ts';
export interface Work { notes: Record<Ref, Note[]>; /** 編集中の小節 */ bar: number; /** 小節のコード。自分のコードが無い時は、仮の伴奏のコード */ harmony: (bar: number) => Harmony | null }
export interface Move { label: string; run: (w: Work) => Parts | null }
export const makeWork = (notes: Record<Ref, Note[]>, bar = 0, ghost: Note[] = COMPOSE.parts.g_chords.notes): Work => ({ notes, bar, harmony: b => harmonyIn(notes.chords.length ? notes.chords : ghost, b) });
const N = (pitch: number, start: number, duration: number, velocity = 100): Note => ({ pitch, start, duration, velocity }), DR = 120;
export const swap = (ns: Note[], a: number, b: number, add: Note[]) => [...ns.filter(n => n.start < a * BAR || n.start >= b * BAR), ...add];
export const copyBars = (ns: Note[], from: number, n: number, to: number) => swap(ns, to, to + n, inBar(ns, from, from + n).map(x => ({ ...x, start: x.start + (to - from) * BAR })));
const lastOf = (ns: Note[], a: number, b = a + 1) => inBar(ns, a, b).sort((x, y) => x.start - y.start).at(-1);
const alter = (ns: Note[], x: Note, p: Partial<Note>) => ns.map(n => n === x ? { ...n, ...p } : n);
/** 単音のパートに1音入れる。同じ位置の音は置き換え、伸びている前の音は手前で切り、次の音にかからない長さにする */
export function putOne(ns: Note[], n: Note, end = LEN): Note[] {
  const rest = ns.filter(x => Math.abs(x.start - n.start) >= 60).map(x => x.start < n.start && x.start + x.duration > n.start ? { ...x, duration: n.start - x.start } : x), next = Math.min(end, ...rest.filter(x => x.start > n.start).map(x => x.start));
  return [...rest, { ...n, duration: Math.max(60, Math.min(n.duration, next - n.start)) }];
}
export const chordAt = (ns: Note[], bar: number, ps: number[]) => swap(ns, bar, bar + 1, ps.map(p => N(p, bar * BAR, BAR - 120, 84)));
export const pitchesIn = (ns: Note[], bar: number) => [...new Set(inBar(ns, bar).map(n => n.pitch))].sort((a, b) => a - b);
const place = (names: string[]) => (w: Work): Parts => ({ chords: names.reduce((ns, c, b) => chordAt(ns, b, COMPOSE.chords[c].basic), w.notes.chords) });
const has = (ns: Note[], b: number) => inBar(ns, b).length > 0, mel = (w: Work, f: (ns: Note[]) => Note[] | null): Parts | null => { const x = f(w.notes.melody); return x && !same(x, w.notes.melody) ? { melody: x } : null; };
const phrase = (w: Work, ...ns: [number, number, number][]) => ({ melody: swap(w.notes.melody, 0, 1, ns.map(([p, s, d]) => N(p, s, d))) });
/** コードに無いのに半拍より長い音 */
export const outside = (w: Work, ref: Ref = 'melody') => w.notes[ref].find(n => { const h = w.harmony(Math.floor(n.start / BAR)); return !!h && n.duration >= STEP && !h.tones.includes(pc(n.pitch)); });
/** キックの直前まで伸びているベース */
export const muddy = (w: Work) => { const ks = w.notes.drums.filter(n => n.pitch === PAD.kick).map(n => n.start); return w.notes.bass.filter(n => ks.some(k => n.start < k && n.start + n.duration > k - 60)); };
/** コードの移り変わりの合計(半音)と、つなぎ直した形 */
const joined = (w: Work): Note[] | null => { let prev: number[] | null = null, out = w.notes.chords; for (let b = 0; b < 8; b++) { const ps = pitchesIn(out, b), h = chordOf(ps); if (!h) { prev = ps.length ? ps : prev; continue; } if (prev) { const v = nearest(h.tones, prev); if (v.join() !== ps.join()) out = chordAt(out, b, v); prev = v; } else prev = ps; } return same(out, w.notes.chords) ? null : out; };

// ---- ドラム。1つの楽器だけを入れ替える ----
const hits = (p: number, at: number[], v: number) => (b: number) => at.map(s => N(p, b * BAR + s * STEP, DR, v));
const lane = (ns: Note[], p: number, bars: number[], f: (b: number) => Note[]) => [...ns.filter(n => n.pitch !== p || !bars.includes(Math.floor(n.start / BAR))), ...bars.flatMap(f)];
const KICK = [0, 4], SNARE = [2, 6], ALL8 = [0, 1, 2, 3, 4, 5, 6, 7], B4 = [0, 1, 2, 3];
const beat = (ns: Note[], bars: number[], k = KICK, s = SNARE) => lane(lane(lane(ns, PAD.kick, bars, hits(PAD.kick, k, 110)), PAD.snare, bars, hits(PAD.snare, s, 104)), PAD.hat, bars, hits(PAD.hat, ALL8, 84));
const fillAt = (ns: Note[], b: number, from: number) => { const a = b * BAR + from, n = (BAR - from) / 240, T = [PAD.tomH, PAD.tomH, PAD.tomM, PAD.tomL].slice(-n); return [...ns.filter(x => x.start < b * BAR + 2880 || x.start >= (b + 1) * BAR), ...(from > 2880 ? [N(PAD.hat, b * BAR + 2880, DR, 84)] : []), ...T.map((p, i) => N(p, a + i * 240, 200, [100, 92, 104, 110][4 - n + i]))]; };
const toms = new Set<number>([PAD.tomH, PAD.tomM, PAD.tomL]);
export const isFill = (ns: Note[], b: number) => inBar(ns, b).filter(n => toms.has(n.pitch) && n.start >= b * BAR + 2880).length >= 2;
// ---- ベース ----
const root = (w: Work, b: number) => { const h = w.harmony(b); return h ? bassOf(h.root) : null; };
const line = (w: Work, bars: number[], form: [number, number][]): Parts | null => { const add = bars.flatMap(b => { const r = root(w, b); return r === null ? [] : form.map(([s, d]) => N(r, b * BAR + s, d)); }); return add.length ? { bass: bars.reduce((ns, b) => swap(ns, b, b + 1, add.filter(n => Math.floor(n.start / BAR) === b)), w.notes.bass) } : null; };

const M = <T extends Record<string, Move>>(x: T) => x;
export const MOVES = M({
  same4: { label: '同じ高さで4拍を置く', run: w => phrase(w, ...B4.map(i => [72, i * 960, 480] as [number, number, number])) },
  drop2: { label: '2拍目だけ消す', run: w => mel(w, ns => ns.filter(n => Math.abs(n.start - 960) > 60)) },
  high2: { label: '2拍目だけ高くする', run: w => mel(w, ns => { const f = inBar(ns, 0)[0]; return f ? putOne(ns, N(step(step(f.pitch, 1), 1), 960, 480)) : null; }) },
  setC: { label: '1小節目にCを置く', run: w => ({ chords: chordAt(w.notes.chords, 0, [60, 64, 67]) }) },
  setCm: { label: 'ミだけを半音下げる', run: w => { const x = inBar(w.notes.chords, 0).find(n => pc(n.pitch) === 4); return x ? { chords: alter(w.notes.chords, x, { pitch: x.pitch - 1 }) } : null; } },
  setAm: { label: '1小節目をAmにする', run: w => ({ chords: chordAt(w.notes.chords, 0, [57, 60, 64]) }) },
  progHome: { label: 'C → F → G → C を置く', run: place(['C', 'F', 'G', 'C']) },
  progOn: { label: 'C → F → G → Am を置く', run: place(['C', 'F', 'G', 'Am']) },
  progDm: { label: 'C → Dm → G → C を置く', run: place(['C', 'Dm', 'G', 'C']) },
  join: { label: '共通の音を残して、近くへ動かす', run: w => { const x = joined(w); return x && { chords: x }; } },
  motif: { label: '練習用のリズムを置く', run: w => phrase(w, [72, 0, 420], [72, 480, 420], [72, 1440, 420], [72, 1920, 900]) },
  rest: { label: '一つ消して、息を吸う隙間を作る', run: w => mel(w, ns => { for (let b = 1; b >= 0; b--) { const x = inBar(ns, b); if (x.length > 2) return ns.filter(n => n !== x[x.length - 2]); } return null; }) },
  long: { label: '最後の音を伸ばす', run: w => mel(w, ns => { const b = has(ns, 1) ? 1 : 0, x = lastOf(ns, b); return x ? alter(ns, x, { duration: (b + 1) * BAR - x.start - 60 }) : null; }) },
  short: { label: '最後の音を短くする', run: w => mel(w, ns => { const x = lastOf(ns, has(ns, 1) ? 1 : 0); return x ? alter(ns, x, { duration: 200 }) : null; }) },
  echo: { label: '2小節目へ複製して、最後だけ高さを変える', run: w => mel(w, ns => { if (!has(ns, 0)) return null; const c = copyBars(ns, 0, 1, 1), x = lastOf(c, 1)!; return alter(c, x, { pitch: step(step(x.pitch, 1), 1) }); }) },
  holdE: { label: '1小節目でミを伸ばす', run: w => phrase(w, [76, 0, 3600]) }, holdF: { label: '1小節目でファを伸ばす', run: w => phrase(w, [77, 0, 3600]) },
  passing: { label: 'ド・レ・ミとつなぐ', run: w => phrase(w, [72, 0, 960], [74, 960, 480], [76, 1440, 2160]) },
  tone: { label: '編集中の小節の一番長い音を、近いコードの音にする', run: w => mel(w, ns => { const x = [...inBar(ns, w.bar)].sort((a, b) => b.duration - a.duration)[0], h = w.harmony(w.bar); return x && h ? alter(ns, x, { pitch: toTone(x.pitch, h.tones) }) : null; }) },
  answer: { label: '1〜2小節目を3〜4小節目へ複製する', run: w => mel(w, ns => has(ns, 0) || has(ns, 1) ? copyBars(ns, 0, 2, 2) : null) },
  endPitch: { label: '返事の、最後の音だけ変える', run: w => mel(w, ns => { const x = lastOf(ns, 2, 4); return x ? alter(ns, x, { pitch: step(step(x.pitch, -1), -1) }) : null; }) },
  endRhythm: { label: '返事の、リズムだけ変える', run: w => mel(w, ns => { const x = inBar(ns, 2, 4).filter(n => n.duration >= 960).at(-1) ?? lastOf(ns, 2, 4); if (!x) return null; if (x.duration < 480) return ns.filter(n => n !== x); const half = Math.floor(x.duration / 2 / 240) * 240 || 240; return [...ns.filter(n => n !== x), { ...x, duration: half - 60 }, { ...x, start: x.start + half, duration: x.duration - half }]; }) },
  top: { label: '返事の、一番高い音だけ変える', run: w => mel(w, ns => { const x = [...inBar(ns, 2, 4)].sort((a, b) => b.pitch - a.pitch)[0]; return x ? alter(ns, x, { pitch: step(step(x.pitch, 1), 1) }) : null; }) },
  leap: { label: '返事を大きく跳ばして、反対へ一つ戻す', run: w => mel(w, ns => { const x = inBar(ns, 2, 4); if (x.length < 3) return null; const [a, b, c] = x.slice(0, 3); return ns.map(n => n === b ? { ...n, pitch: Math.min(96, a.pitch + 12) } : n === c ? { ...n, pitch: step(Math.min(96, a.pitch + 12), -1) } : n); }) },
  beat: { label: '基本の8ビートにする', run: w => ({ drums: beat(w.notes.drums, B4) }) },
  four: { label: 'キックだけを毎拍にする', run: w => ({ drums: lane(w.notes.drums, PAD.kick, B4, hits(PAD.kick, [0, 2, 4, 6], 110)) }) },
  half: { label: 'スネアだけを3拍目にする', run: w => ({ drums: lane(w.notes.drums, PAD.snare, B4, hits(PAD.snare, [4], 104)) }) },
  soft: { label: '裏のハットだけ弱くする', run: w => { const ns = w.notes.drums, x = ns.map(n => n.pitch === PAD.hat && n.start % 960 >= 240 ? { ...n, velocity: 46 } : n); return same(x, ns) ? null : { drums: x }; } },
  fill: { label: '4小節目の最後の1拍をタムにする', run: w => has(w.notes.drums, 3) ? { drums: fillAt(w.notes.drums, 3, 2880) } : null },
  fillShort: { label: 'フィルを半拍短くする', run: w => { const b = [3, 7].find(b => isFill(w.notes.drums, b)); return b === undefined ? null : { drums: fillAt(w.notes.drums, b, 3360) }; } },
  roots: { label: '各小節の頭に根音を置く', run: w => line(w, B4, [[0, 3600]]) },
  withKick: { label: 'キックと同時に弾き直す', run: w => line(w, B4, [[0, 1800], [1920, 1800]]) },
  offbeat: { label: '2回目の音だけを裏へ移す', run: w => { const x = B4.reduce((ns, b) => { const s = inBar(ns, b).sort((p, q) => p.start - q.start)[1]; if (!s || s.start % 960) return ns; const r = ns.filter(n => n !== s); return putOne(r, { ...s, start: s.start + STEP, duration: Math.min(s.duration, (b + 1) * BAR - s.start - STEP) }); }, w.notes.bass); return same(x, w.notes.bass) ? null : { bass: x }; } },
  fifth: { label: '編集中の小節の最後の音を5度上にする', run: w => { const x = lastOf(w.notes.bass, w.bar), h = w.harmony(w.bar); return x && h ? { bass: alter(w.notes.bass, x, { pitch: bassOf(h.root) + pc(h.tones[2] - h.root) }) } : null; } },
  cut: { label: '次の小節の直前で短く切る', run: w => { const x = w.notes.bass.map(n => { const e = (Math.floor(n.start / BAR) + 1) * BAR; return n.start + n.duration > e - 480 && n.start < e - 720 ? { ...n, duration: e - 480 - n.start } : n; }); return same(x, w.notes.bass) ? null : { bass: x }; } },
  double: { label: '4トラックを5〜8小節へ複製する', run: w => { const o = REFS.filter(r => inBar(w.notes[r], 0, 4).length).map(r => [r, copyBars(w.notes[r], 0, 4, 4)] as const).filter(([r, x]) => !same(x, w.notes[r])); return o.length ? Object.fromEntries(o) : null; } },
  thin: { label: '前半のハットを減らす', run: w => { const x = w.notes.drums.filter(n => n.pitch !== PAD.hat || n.start >= 4 * BAR || n.start % 1920 < 60); return same(x, w.notes.drums) ? null : { drums: x }; } },
  reply8: { label: '7〜8小節目のメロディーの終わりを変える', run: w => mel(w, ns => { const x = lastOf(ns, 6, 8); return x ? alter(ns, x, { pitch: step(step(x.pitch, -1), -1) }) : null; }) },
  endC: { label: '最後をCにして伸ばす', run: w => ({ chords: swap(w.notes.chords, 7, 8, nearest([0, 4, 7], pitchesIn(w.notes.chords, 6).length ? pitchesIn(w.notes.chords, 6) : [60, 64, 67]).map(p => N(p, 7 * BAR, BAR, 84))), ...(has(w.notes.bass, 7) ? { bass: swap(w.notes.bass, 7, 8, [N(36, 7 * BAR, BAR)]) } : {}) }) },
  endG: { label: '最後をGで止めて、先頭へ戻る', run: w => ({ chords: chordAt(w.notes.chords, 7, nearest([7, 11, 2], pitchesIn(w.notes.chords, 6).length ? pitchesIn(w.notes.chords, 6) : [60, 65, 69])), ...(has(w.notes.bass, 7) ? { bass: swap(w.notes.bass, 7, 8, [N(43, 7 * BAR, BAR - 480)]) } : {}) }) },
  down: { label: 'コードを1オクターブ下げる', run: w => w.notes.chords.length && w.notes.chords.every(n => n.pitch >= 48) ? { chords: w.notes.chords.map(n => ({ ...n, pitch: n.pitch - 12 })) } : null },
  fewer: { label: 'コードの真ん中の音を減らす', run: w => { const x = w.notes.chords.filter(n => { const p = pitchesIn(w.notes.chords, Math.floor(n.start / BAR)); return p.length < 3 || n.pitch !== p[1]; }); return same(x, w.notes.chords) ? null : { chords: x }; } },
  // ---- ヒント集 ----
  flatRest: { label: '高さをそろえて、休符を一つ増やす', run: w => mel(w, ns => { const b = [w.bar, 0, 1, 2, 3, 4, 5, 6, 7].find(b => inBar(ns, b).length > 1); if (b === undefined) return null; const x = inBar(ns, b); return ns.filter(n => n !== x[x.length - 2]).map(n => Math.floor(n.start / BAR) === b ? { ...n, pitch: x[0].pitch } : n); }) },
  resolve: { label: '外れて聴こえる音を、隣のコードの音へ進める', run: w => mel(w, ns => { const x = outside(w); if (!x) return null; const h = w.harmony(Math.floor(x.start / BAR))!, half = Math.max(240, Math.floor(x.duration / 2 / 240) * 240); return x.duration <= 240 ? null : [...ns.filter(n => n !== x), { ...x, duration: half }, { ...x, start: x.start + half, duration: x.duration - half, pitch: toTone(x.pitch, h.tones) }]; }) },
  clear: { label: 'キックの直前でベースを切る', run: w => { const bad = new Set(muddy(w)), ks = w.notes.drums.filter(n => n.pitch === PAD.kick).map(n => n.start); return bad.size ? { bass: w.notes.bass.map(n => bad.has(n) ? { ...n, duration: Math.max(120, Math.min(...ks.filter(k => k > n.start)) - 120 - n.start) } : n) } : null; } },
  breath: { label: '5小節目の直前の半拍、伴奏を休ませる', run: w => { const at = 4 * BAR, o: Parts = {}; for (const r of ['chords', 'bass', 'drums'] as Ref[]) { const x = w.notes[r].flatMap(n => n.start >= at - STEP && n.start < at ? [] : n.start < at && n.start + n.duration > at - STEP ? [{ ...n, duration: at - STEP - n.start }] : [n]); if (!same(x, w.notes[r])) o[r] = x; } return Object.keys(o).length ? o : null; } },
});
export type MoveId = keyof typeof MOVES;
