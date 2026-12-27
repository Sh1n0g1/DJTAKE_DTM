/** 演奏へのヒント。いま置かれている音(イベント)だけを読み、一つの観察と、次に試す一つの変更を返す。音は聴いていない。外部には何も送らない。 */
import { BAR, COURSE, PAD, STEP } from './data.ts';
import { gaps, steps, type Ctx } from './checks.ts';
import { cmd } from '../stores/project.ts';
import { edit, inBar, notesOf, placed } from './score.ts';
import { toggleStep, type Act } from './acts.ts';
import { pc } from './theory.ts';
export interface Advice { see: string; try: string; act?: () => Act }
export const BASIS = '置かれた音の位置・長さ・強さだけを見ています。音は聴いていません。';
export function advise(c: Ctx, bars: number): Advice {
  const { doc: d, refs } = c, has = (r: string) => !!refs[r] && !!d.tracks[refs[r]], dr = has('drums') ? notesOf(d, refs.drums) : [], bs = has('bass') ? placed(d, refs.bass) : [], rf = has('riff') ? notesOf(d, refs.riff) : [], all = Array.from({ length: bars }, (_, i) => i);
  if (has('drums') && !dr.length) return { see: 'ドラムにはまだ音がありません。', try: 'まず1拍目に、キックを一つ置いてみましょう。', act: () => toggleStep(d, refs, PAD.kick, 0, [0], 110, 8) };
  const nk = has('drums') && all.find(b => !steps(dr, PAD.kick, b).length); if (typeof nk === 'number') return { see: `${nk + 1}小節目にキックがありません。`, try: `${nk + 1}小節目の頭にキックを置いて、「1」がどこか分かりやすくなるか聴いてみましょう。`, act: () => toggleStep(d, refs, PAD.kick, 0, [nk], 110, 8) };
  if (has('bass') && !bs.length) return { see: 'ベースにはまだ音がありません。', try: '1小節目の頭に、コードの根音を一つ置いてみましょう。' };
  if (bs.length) {
    const nb = all.find(b => !inBar(bs, b).length && !bs.some(n => n.start < b * BAR && n.start + n.duration > b * BAR)); if (nb !== undefined) return { see: `ベースは${nb + 1}小節目で休んでいます。`, try: `休みがねらい通りなら、そのままで大丈夫です。違う時は、${nb + 1}小節目の頭に一音だけ足して比べましょう。` };
    if (!gaps(bs, bars).length) {
      const b = Math.min(1, bars - 1), ks = steps(dr, PAD.kick, b).filter(s => s > 0), k = ks[0] ?? 4, to = b * BAR + k * STEP, x = bs.filter(n => n.start < to && n.start + n.duration >= to - 240).at(-1);
      return { see: `ベースが${bars}小節ずっと伸びています。`, try: `まず${b + 1}小節目だけ、次のキックの直前に休みを入れてみましょう。`, ...(x && to - 240 > x.start ? { act: () => ({ cmds: [cmd('update_notes', { clip_id: x.clip, notes: [{ id: x.id, duration: to - 240 - x.start }] })], label: 'ヒントの変更: ベースに休みを入れる' }) } : {}) };
    }
    if (refs.piano) { const bad = bs.find(n => n.start < 8 * BAR && !COURSE.harmony[Math.floor(n.start / BAR)].tones.includes(pc(n.pitch))); if (bad) return { see: `${Math.floor(bad.start / BAR) + 1}小節目のベースに、コードに無い音があります。`, try: 'わざとならそのままで大丈夫です。にごって聴こえる時は、その音だけ「最低音」に置き換えて比べましょう。' }; }
    const high = bs.find(n => n.pitch >= 55); if (high) return { see: `ベースの一番高い音が、ピアノの低い声部の近くまで来ています(${Math.floor(high.start / BAR) + 1}小節目)。`, try: 'その音だけ1オクターブ下げて、ピアノが聴き取りやすくなるか比べましょう。', act: () => ({ cmds: [cmd('update_notes', { clip_id: high.clip, notes: [{ id: high.id, pitch: high.pitch - 12 }] })], label: 'ヒントの変更: ベースを1オクターブ下げる' }) };
  }
  if (rf.length) { const on = rf.reduce((s, n) => s + n.duration, 0) / 2 / (4 * BAR); if (on > .45) return { see: `リフが、後半の約${Math.round(on * 100)}%で鳴っています。`, try: 'ピアノが埋もれて聴こえたら、リフの長さを「短い」にして隙間を作ってみましょう。' }; }
  const hats = dr.filter(n => n.pitch === PAD.hat), v = new Set(hats.map(n => n.velocity)); if (hats.length >= 8 && v.size === 1) return { see: `閉じたハットの強さが、${hats.length}個とも同じです。`, try: '裏拍のハットだけを弱くして、前へ進む感じが変わるか比べてみましょう。', act: () => ({ cmds: Object.entries(placed(d, refs.drums).filter(n => n.pitch === PAD.hat && n.start % 960 >= 240).reduce((o, n) => ({ ...o, [n.clip]: [...(o[n.clip] ?? []), { id: n.id, velocity: 46 }] }), {} as Record<string, any[]>)).map(([clip_id, notes]) => cmd('update_notes', { clip_id, notes })), label: 'ヒントの変更: 裏のハットを弱く' }) };
  if (bars === 8 && dr.length && [4, 5, 6, 7].every(b => JSON.stringify(inBar(dr, b).map(n => [n.pitch, n.start % BAR])) === JSON.stringify(inBar(dr, 0).map(n => [n.pitch, n.start % BAR])))) return { see: 'ドラムは、前半と後半が同じ形です。', try: '5小節目の頭だけにクラッシュを一つ足して、区切りの感じ方を比べてみましょう。', act: () => toggleStep(d, refs, PAD.crash, 0, [4], 104, 8) };
  const cs = has('chords') ? notesOf(d, refs.chords) : []; if (has('chords')) { const e = all.find(b => !inBar(cs, b).length); if (e !== undefined) return { see: `${e + 1}小節目のコードが空いています。`, try: `${e + 1}小節目にCとAmを順に置いて、どちらへ進みたいか聴き比べましょう。` }; }
  return { see: '目立って空いている所や、伸びすぎている所はありません。', try: 'どれか一つのパートをミュートして聴き、減らしても成り立つか確かめてみましょう。' };
}
