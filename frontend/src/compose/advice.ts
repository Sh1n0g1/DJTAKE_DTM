/** いまの入力への助言。置かれた音だけを読み、一つの観察と、一つの実験だけを返す。好みは採点せず、コードに無い音も直さない。外部には何も送らない。 */
import { BAR, PAD } from '../course/data.ts';
import { inBar } from '../course/score.ts';
import { move as distance, nameOf, pc } from '../course/theory.ts';
import type { Ref } from './data.ts';
import { muddy, outside, pitchesIn, type MoveId, type Work } from './moves.ts';
export interface Advice { see: string; try: string; move?: MoveId }
const FIRST: Record<Ref, Advice> = {
  chords: { see: 'コードはまだ空です。', try: '1小節目にコード Cを置いて、次に行きたい響きを探してみませんか。', move: 'setC' }, melody: { see: 'メロディーはまだ空です。', try: '机を叩いたリズムを、同じ高さの音で3つだけ置いてみませんか。' },
  drums: { see: 'ドラムはまだ空です。', try: '1拍目と3拍目にキックを置いて、歩く速さを感じてみませんか。' }, bass: { see: 'ベースはまだ空です。', try: '各小節の頭に、コードの根音を一つだけ置くとどう聴こえますか。', move: 'roots' } };
export function advise(w: Work, part: Ref, bars: number): Advice {
  const ns = w.notes[part].filter(n => n.start < bars * BAR), all = Array.from({ length: bars }, (_, i) => i); if (!ns.length) return FIRST[part];
  if (part === 'chords') {
    const e = all.find(b => !inBar(ns, b).length); if (e !== undefined) return { see: `${e + 1}小節目のコードが空いています。`, try: '休みのままにするか、前の小節と音を共有するコードを置くか、聴き比べてみませんか。' };
    const j = all.slice(1).map(b => ({ b, d: distance(pitchesIn(ns, b - 1), pitchesIn(ns, b)) })).sort((a, b) => b.d - a.d)[0]; if (j && j.d >= 12) return { see: `${j.b}小節目から${j.b + 1}小節目で、音が合計${j.d}半音動いています。`, try: '共通の音を同じ高さに残した形と、いまの形を比べてみませんか。', move: 'join' };
    return { see: 'コードは近い高さでつながっています。', try: '最後のコードだけを変えると、続きの感じはどう変わりますか。' };
  }
  if (part === 'melody') {
    const x = outside(w); if (x && x.start < bars * BAR) { const b = Math.floor(x.start / BAR); return { see: `${b + 1}小節目の${nameOf(x.pitch)}は、コード ${w.harmony(b)!.name.split('/')[0]}に無い音で、${+(x.duration / 960).toFixed(2)}拍伸びています。`, try: 'ねらい通りなら、そのままで大丈夫です。次の音を隣のコードの音にすると、どう聴こえますか。', move: 'resolve' }; }
    const full = all.find(b => { const s = [...inBar(ns, b)].sort((a, c) => a.start - c.start); return s.length > 2 && s.every((n, i) => (s[i + 1]?.start ?? (b + 1) * BAR) - n.start - n.duration < 120); }); if (full !== undefined) return { see: `${full + 1}小節目は、音がすき間なく続いています。`, try: '一つ減らして、息を吸う所を作るとどうなりますか。', move: 'flatRest' };
    if (new Set(ns.map(n => n.pitch)).size === 1) return { see: 'メロディーは、全部同じ高さです。', try: '最後の一つだけ高さを変えて、終わりの感じを比べてみませんか。' };
    return { see: `メロディーは${ns.length}個の音でできています。`, try: '最後の音だけ長さを変えて、終わりの感じを比べてみませんか。', move: 'short' };
  }
  if (part === 'drums') {
    const h = ns.filter(n => n.pitch === PAD.hat); if (h.length >= 4 && new Set(h.map(n => n.velocity)).size === 1) return { see: `閉じたハットの強さが、${h.length}個とも同じです。`, try: '裏のハットだけを弱くすると、進み方はどう変わりますか。', move: 'soft' };
    const k = all.find(b => !inBar(ns, b).some(n => n.pitch === PAD.kick)); if (k !== undefined) return { see: `${k + 1}小節目にはキックがありません。`, try: 'ねらい通りなら、そのままで大丈夫です。頭に一つ置いた版と比べてみませんか。' };
    return { see: 'キックとハットの形ができています。', try: '4小節目の最後の1拍だけを変えて、区切りの感じ方を比べてみませんか。', ...(bars >= 4 ? { move: 'fill' as MoveId } : {}) };
  }
  const m = muddy(w).filter(n => n.start < bars * BAR); if (m.length) return { see: `キックの直前まで伸びているベースが${m.length}か所あります。`, try: '直前で切った版と、いまの版を比べてみませんか。', move: 'clear' };
  const r = all.every(b => { const h = w.harmony(b); return !h || inBar(ns, b).every(n => pc(n.pitch) === h.root); }); return r ? { see: 'ベースは、全て根音です。', try: 'どこか一か所だけ、5度上の音にするとどう動いて聴こえますか。', move: 'fifth' } : { see: `ベースは${ns.length}個の音でできています。`, try: '高さはそのままで、最後の音だけ短くするとどうなりますか。', move: 'cut' };
}
