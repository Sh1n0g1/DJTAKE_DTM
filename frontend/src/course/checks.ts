/** 再現課題の判定。音名・拍の位置・長さなど、その課題の対象だけを見る。自由課題には使わない(好みは採点しない)。 */
import type { Note, Project } from '@engine';
import { BAR, COURSE, PAD, STEP } from './data.ts';
import { inBar, notesOf } from './score.ts';
import { bassOf, chordOf, move, pc, rootName } from './theory.ts';
export interface Ctx { doc: Project; refs: Record<string, string>; vars: Record<string, any> }
export interface Result { ok: boolean; msg: string }
export type Check = (c: Ctx, a: any) => Result;
const yes = (msg = 'できました'): Result => ({ ok: true, msg }), no = (msg: string): Result => ({ ok: false, msg });
const of = (c: Ctx, ref: string) => notesOf(c.doc, c.refs[ref]), bars = (n: number) => Array.from({ length: n }, (_, i) => i);
/** ある音が鳴るマス(8分音符、小節の頭=0)。マスに乗らない音は小数になる */
export const steps = (ns: Note[], pitch: number, bar = 0) => inBar(ns, bar).filter(n => n.pitch === pitch).map(n => (n.start - bar * BAR) / STEP).sort((a, b) => a - b);
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
export const STEPS = ['1', '1裏', '2', '2裏', '3', '3裏', '4', '4裏'];
const say = (a: number[]) => a.length ? a.map(i => STEPS[i] ?? '半端な位置').join('・') : 'なし', PNAME: Record<number, string> = { [PAD.kick]: 'キック', [PAD.snare]: 'スネア', [PAD.hat]: '閉じたハット' };
/** コード練習の、小節ごとの和音(低い順の音高) */
export const chordsIn = (ns: Note[], n = 4) => bars(n).map(b => inBar(ns, b).map(x => x.pitch).sort((a, b) => a - b));
/** ベースが従うコードの根音と最低音。バッハは教材の分析、練習はコードのトラックから */
export function base(c: Ctx, bar: number): { root: number; low: number; tones: number[] } | null { if (c.refs.piano || c.refs.bell) return COURSE.harmony[bar] ?? null; const h = chordOf(inBar(of(c, 'chords'), bar).map(n => n.pitch)); return h ? { root: h.root, low: h.low, tones: h.tones } : null; }
const JP = ['ド', 'ド♯', 'レ', 'ミ♭', 'ミ', 'ファ', 'ファ♯', 'ソ', 'ソ♯', 'ラ', 'シ♭', 'シ'];

export const CHECKS: Record<string, Check> = {
  taps: ({ vars }, a) => a.slow ? (vars.tapSlow ? yes(`${vars.tapSlow} BPMでも、4つの拍に合いました`) : no('テンポを下げてから、1・2・3・4に合わせて4回続けてタップしましょう')) : vars.tapOk ? yes('1から4まで、続けて拍に合いました') : no('再生しながら、1・2・3・4に合わせて4回続けてタップしましょう'),
  drum: (c, a: { pitch: number; at: number[] }) => { const s = steps(of(c, 'drums'), a.pitch); return same(s, a.at) ? yes() : no(`${PNAME[a.pitch]}は、いま ${say(s)}。目標は ${say(a.at)} です`); },
  half: c => { const d = of(c, 'drums'), s = steps(d, PAD.snare); return !same(s, [4]) ? no(`スネアは、いま ${say(s)}。3拍目だけにしましょう`) : !steps(d, PAD.kick).length ? no('キックが無くなっています。キックはそのまま残しましょう') : !steps(d, PAD.hat).length ? no('ハットが無くなっています。ハットはそのまま残しましょう') : yes('スネアが3拍目だけになりました。BPMは変わっていません'); },
  minor: c => { const s = [...new Set(of(c, 'chords').map(n => pc(n.pitch)))].sort((a, b) => a - b); return same(s, [0, 3, 7]) ? yes('ド・ミ♭・ソ。Cmになりました') : no(s.includes(0) && s.includes(7) ? 'ドとソはそのままで、真ん中のミを半音下げましょう' : 'ドとソは動かしません。ミだけを半音下げましょう'); },
  prog: (c, a: { want: string[] }) => { const got = chordsIn(of(c, 'chords')).map(chordOf); for (const [i, w] of a.want.entries()) { const g = got[i]; if (!g || rootName(g) !== w) return no(`${i + 1}小節目は、いま ${g ? rootName(g) : '空'}。${w} を置きましょう`); } return yes(`${a.want.join(' → ')} がそろいました`); },
  near: c => { const [a, b] = chordsIn(of(c, 'chords')), h = chordOf(b ?? []); if (!a?.length || !h) return no('2小節目のコードが見つかりません。Fを置きましょう'); if (rootName(h) !== 'F') return no('2小節目はFのまま、置き方だけを変えましょう'); const keep = a.filter(p => b.includes(p)), m = move(a, b); return keep.length && m <= 3 ? yes(`ドを残して、合計${m}半音の移動でつながりました。根音はファのままです`) : no(`いまは合計${m}半音動いています。同じドを残せる置き方を選びましょう`); },
  roots: c => { const ns = of(c, 'bass'); for (const b of bars(4)) { const h = base(c, b); if (!h) return no(`${b + 1}小節目のコードが分かりません。コードのトラックを確かめましょう`); const f = inBar(ns, b).find(n => n.start === b * BAR); if (!f) return no(`${b + 1}小節目の頭(1)に、${JP[h.root]}を入れましょう`); if (pc(f.pitch) !== h.root) return no(`${b + 1}小節目の頭は、いま ${JP[pc(f.pitch)]}。根音の${JP[h.root]}にしましょう`); if (f.pitch >= 48) return no(`${b + 1}小節目の${JP[h.root]}は、もっと低い音域に置きましょう`); } return yes('4小節とも、頭にコードの根音が入りました'); },
  color: c => { const h = base(c, 3), ns = inBar(of(c, 'bass'), 3); if (!h) return no('4小節目のコードが分かりません'); const root = bassOf(h.root), hit = ns.find(n => n.start > 3 * BAR && (n.pitch === root + 7 || n.pitch === root + 12)); return hit ? yes(hit.pitch === root + 7 ? '4小節目に5度の音が加わりました' : '4小節目に1オクターブ上の音が加わりました') : no('4小節目の3拍目あたりに、5度かオクターブを1つ加えましょう'); },
  reply: c => { const ns = of(c, 'bass'); for (const b of bars(4)) { const s = inBar(ns, b).map(n => (n.start - b * BAR) / STEP); if (!s.includes(0)) return no(`${b + 1}小節目の頭の音は、そのまま残しましょう`); if (s.includes(4)) return no(`${b + 1}小節目の2回目は、まだ3拍目(キックと同時)にあります。3拍目の裏へ動かしましょう`); if (!s.includes(5)) return no(`${b + 1}小節目の3拍目の裏(3裏)に、2回目の音を入れましょう`); } return yes('2回目のベースが、キックの後から返すようになりました'); },
  rest: c => { const ns = of(c, 'bass'); if (!ns.length) return no('ベースの音がありません'); const gap = gaps(ns, 4, 1200).find(([a]) => inBar(ns, Math.floor(a / BAR)).length > 1); return gap ? yes(`${Math.floor(gap[0] / BAR) + 1}小節目に、${+((gap[1] - gap[0]) / 960).toFixed(2)}拍の休みができました`) : no([0, 1, 2, 3].some(b => inBar(ns, b).length < 2) ? '1小節に2回のベースは残したまま、音の長さだけを短くしましょう' : gaps(ns, 4).length ? '少しだけ隙間があります。音を「短い」にして、1拍より長い休みを作りましょう' : 'ベースがずっと鳴っています。「いまある音の長さ」を「短い」にして、音の無い場所を作りましょう'); },
  lows: c => { const ns = of(c, 'bass'); for (const b of bars(4)) { const f = inBar(ns, b).find(n => n.start === b * BAR), w = pc(COURSE.harmony[b].low); if (!f) return no(`${b + 1}小節目の頭に、ピアノの一番低い音と同じ音を入れましょう`); if (pc(f.pitch) !== w) return no(`${b + 1}小節目は、いま ${JP[pc(f.pitch)]}。ピアノの一番低い音(▲の印)をもう一度見てみましょう`); } return yes('ド → ド → シ → ド。実際の最低音を追えました'); },
  drums8: c => { const ns = of(c, 'drums'); for (const b of bars(8)) { if (!steps(ns, PAD.kick, b).length) return no(`${b + 1}小節目にキックがありません`); if (!steps(ns, PAD.snare, b).length) return no(`${b + 1}小節目にスネアがありません`); } return yes('8小節すべてに、キックとスネアが入りました'); },
  bass8: c => { const ns = of(c, 'bass'); for (const b of bars(8)) { const h = COURSE.harmony[b], x = inBar(ns, b); if (!x.length) return no(`${b + 1}小節目にベースがありません`); const bad = x.find(n => !h.tones.includes(pc(n.pitch))); if (bad) return no(`${b + 1}小節目の${JP[pc(bad.pitch)]}は、このコード(${h.name})に無い音です。「最低音」か「根音」を選ぶと合います`); } return yes('8小節すべてに、コードに合うベースが入りました'); },
  fill: c => { const ns = of(c, 'drums'), a = 3 * BAR + 2880, last = ns.filter(n => n.start >= a && n.start < 4 * BAR), toms = last.filter(n => ([PAD.tomH, PAD.tomM, PAD.tomL] as number[]).includes(n.pitch)); if (toms.length < 2) return no('4小節目の最後の1拍(4と4裏)に、タムを2つ以上入れましょう'); const rest = last.filter(n => ([PAD.hat, PAD.snare] as number[]).includes(n.pitch)); if (rest.length) return no('最後の1拍のハットとスネアは消して、タムだけに置き換えましょう'); const early = ns.some(n => n.start >= 3 * BAR && n.start < a && ([PAD.tomH, PAD.tomM, PAD.tomL] as number[]).includes(n.pitch)); return early ? no('タムは最後の1拍だけにして、その前はいつものリズムを残しましょう') : yes('最後の1拍がフィルになりました'); },
  accent: c => steps(of(c, 'drums'), PAD.crash, 4).includes(0) ? yes('5小節目の頭にクラッシュが入りました') : no('5小節目の頭(1)に、クラッシュを入れましょう'),
  riffAny: c => of(c, 'riff').some(n => n.start >= 4 * BAR) ? yes('後半にリフが入りました') : no('入れなくても先へ進めます。入れる時は、5小節目より後に短く置きましょう'),
  full: c => { const d = CHECKS.drums8(c, {}); if (!d.ok) return d; for (const b of bars(8)) if (!inBar(of(c, 'bass'), b).length) return no(`${b + 1}小節目にベースがありません`); return yes('8小節とも、ドラムとベースがそろっています'); },
  comment: ({ vars }) => (vars.comment ?? '').trim().length >= 3 ? yes('説明を残しました') : no('お手本から変えた所を、一言書きましょう'),
  saved: ({ vars }) => vars.saved ? yes(`「${vars.saved.name}」として保存しました`) : no('「自分の曲として保存」を押しましょう'),
  wav: ({ vars }) => vars.wav ? yes(`${vars.wav.filename} を書き出しました(${vars.wav.sec.toFixed(1)}秒)`) : no('「WAVを書き出す」を押しましょう'),
  duck: c => { const v = Number(param(c, 'saw', 'ducking')); return v >= .3 ? yes(`ダッキング量 ${v.toFixed(2)}`) : no(`いまの量は ${v.toFixed(2)}。0.3以上に上げて、キックのたびに和音が引っ込むのを聴きましょう`); },
  blip: c => of(c, 'glitch').length ? yes('合いの手が入りました') : no('ピアノの隙間に、グリッチの合いの手を入れましょう'),
  drive: ({ vars, ...c }) => { void vars; const v = Number(param(c, 'crunch', 'drive_db')); return Math.abs(v - 10) >= 4 ? yes(`歪み ${v.toFixed(0)} dB`) : no(`いまの歪みは ${v.toFixed(0)} dB。つまみを大きく動かして比べましょう`); },
};
export const param = (c: Pick<Ctx, 'doc' | 'refs'>, ref: string, k: string) => { const i = c.doc.tracks[c.refs[ref]]?.instrument; return i?.type === 'pack' ? i.params[k] ?? 0 : 0; };
/** 単音のパートで、音の無い所(8分音符の半分以上)。[開始, 終わり]のtick */
export function gaps(ns: Note[], n: number, least = 240): [number, number][] { const s = [...ns].sort((a, b) => a.start - b.start), out: [number, number][] = []; let at = 0; for (const x of [...s, { start: n * BAR, duration: 0 }]) { if (x.start - at >= least) out.push([at, x.start]); at = Math.max(at, x.start + x.duration); } return out; }
