/** お手本の適用と、画面の道具が行う編集。どれも1回の「元に戻す」で戻る。 */
import type { Note, Project } from '@engine';
import { cmd, type Command } from '../stores/project.ts';
import { base, type Ctx } from './checks.ts';
import { BAR, COURSE, PAD, STEP, type Layer } from './data.ts';
import { edit, inBar, notesOf, placed, replace } from './score.ts';
import { bassOf, chordOf, nearest, riffOf, rootName } from './theory.ts';
export interface Act { cmds: Command[]; label: string }
export type Refs = Record<string, string>;
const DRUMS = 120;
/** 1つのマスを押した時。pitchの音が鳴っていれば消し、無ければ置く。barsに同じ形を入れる */
export function toggleStep(d: Project, refs: Refs, pitch: number, step: number, bars: number[], velocity: number, div: number): Act {
  const ns = placed(d, refs.drums), at = (b: number) => b * BAR + step * (BAR / div), hit = (b: number) => ns.filter(n => n.pitch === pitch && Math.abs(n.start - at(b)) < BAR / div / 2), on = hit(bars[0]).length > 0, soft = on && hit(bars[0])[0].velocity !== velocity;
  const add = on && !soft ? [] : bars.map(b => ({ pitch, start: at(b), duration: pitch === PAD.crash ? 900 : pitch === PAD.open ? 300 : DRUMS, velocity }));
  return { cmds: edit(d, refs, 'drums', bars.flatMap(hit), add), label: on ? soft ? 'ドラムの強さ' : 'ドラムを消す' : 'ドラムを置く' };
}
export type Pick = 'root' | 'fifth' | 'octave' | 'low';
export const pitchFor = (c: Ctx, ref: string, bar: number, k: Pick) => { const h = base(c, bar); if (!h) return null; const r = (ref === 'riff' ? riffOf : bassOf)(k === 'low' ? h.low : h.root); return r + (k === 'fifth' ? 7 : k === 'octave' ? 12 : 0); };
/** ベース・リフのマス。同じ高さの音があれば消し、違えば置き換える。長さは次の音で切る */
export function toggleBass(c: Ctx, ref: string, step: number, bars: number[], k: Pick, len: number): Act {
  const ns = placed(c.doc, c.refs[ref]), power = ref === 'riff', rm: typeof ns = [], add: Note[] = []; let del: boolean | null = null;
  for (const b of bars) {
    const p = pitchFor(c, ref, b, k), at = b * BAR + step * STEP, hit = ns.filter(n => Math.abs(n.start - at) < STEP / 2); if (p === null) continue; del ??= hit.some(n => n.pitch === p); rm.push(...hit); if (del) continue;
    // 前の音が伸びていれば、新しい音の手前で切る(単音の楽器なので、重なりを残さない)
    for (const n of ns) if (n.start < at - STEP / 2 && n.start + n.duration > at && n.start >= b * BAR) { rm.push(n); add.push({ pitch: n.pitch, start: n.start, duration: at - n.start, velocity: n.velocity }); }
    const next = Math.min((b + 1) * BAR, ...ns.filter(n => n.start > at + STEP / 2).map(n => n.start)); for (const q of power ? [p, p + 7] : [p]) add.push({ pitch: q, start: at, duration: Math.max(60, Math.min(len || BAR, next - at)), velocity: power ? 92 : 100 });
  }
  return { cmds: edit(c.doc, c.refs, ref, [...new Set(rm)], add), label: del ? '音を消す' : '音を置く' };
}
/** 選んだ小節の音の長さだけを変える。0は「次の音まで」 */
export function setLength(d: Project, refs: Refs, ref: string, bars: number[], len: number): Act {
  const ns = placed(d, refs[ref]), upd = ns.filter(n => bars.includes(Math.floor(n.start / BAR))).map(n => { const end = Math.min((Math.floor(n.start / BAR) + 1) * BAR, ...ns.filter(x => x.start > n.start).map(x => x.start)); return { n, duration: Math.max(60, Math.min(len || BAR, end - n.start)) }; }).filter(x => x.duration !== x.n.duration), by = new Map<string, any[]>();
  for (const x of upd) by.set(x.n.clip, [...(by.get(x.n.clip) ?? []), { id: x.n.id, duration: x.duration }]); return { cmds: [...by].map(([clip_id, notes]) => cmd('update_notes', { clip_id, notes })), label: '音の長さ' };
}
export const setChord = (d: Project, refs: Refs, bar: number, pitches: number[]): Act => ({ cmds: replace(d, refs, 'chords', bar, bar + 1, pitches.map(p => ({ pitch: p, start: bar * BAR, duration: BAR - 120, velocity: 84 }))), label: pitches.length ? 'コードを置く' : 'コードを消す' });
/** 見本のパートを、小節の範囲だけ写す */
export const model = (d: Project, refs: Refs, ref: string, part: string, a: number, b: number): Act => ({ cmds: replace(d, refs, ref, a, b, COURSE.parts[part].notes), label: 'お手本を適用' });
export const setLayer = (d: Project, refs: Refs, l: Layer, label: string): Act => ({ cmds: Object.entries(l).flatMap(([ref, ns]) => refs[ref] && d.tracks[refs[ref]] ? replace(d, refs, ref, 0, 8, ns) : []), label });
export const layerOf = (d: Project, refs: Refs): Layer => Object.fromEntries(Object.entries(refs).filter(([, i]) => d.tracks[i] && d.tracks[i].type !== 'master').map(([k, i]) => [k, notesOf(d, i)]));
export const tile = (one: Note[], n: number) => Array.from({ length: n }, (_, b) => one.map(x => ({ ...x, start: x.start + b * BAR }))).flat();

// ---- 第11回: 2通りの盛り上げ方。いまの演奏を元に作り、選ぶまで練習プロジェクトは変えない ----
export const variants: Record<'more' | 'drop', (l: Layer) => Layer> = {
  /** パートを増やす: 5小節目から手拍子を重ね、リフが無ければ足す */
  more: l => ({ ...l, drums: [...(l.drums ?? []), ...[4, 5, 6, 7].flatMap(b => [960, 2880].map(s => ({ pitch: 39, start: b * BAR + s, duration: 120, velocity: 92 }))).filter(n => !(l.drums ?? []).some(x => x.pitch === 39 && x.start === n.start))], riff: l.riff?.length ? l.riff : COURSE.parts.riff.notes }),
  /** 直前に一度音を減らす: 4小節目の3拍目まで、ハットとベースの2音目以降を休む */
  drop: l => ({ ...l, drums: (l.drums ?? []).filter(n => !(n.start >= 3 * BAR && n.start < 3 * BAR + 2880 && n.pitch !== PAD.kick)), bass: (l.bass ?? []).flatMap(n => n.start >= 3 * BAR && n.start < 4 * BAR ? n.start === 3 * BAR ? [{ ...n, duration: Math.min(n.duration, 960) }] : [] : [n]) }),
};
/** 自作の終止部(9小節目)。原曲の続きではなく、講座用に付けた終わり */
export const cadence = (d: Project, refs: Refs): Command[] => Object.entries(COURSE.cadence).filter(([r]) => d.tracks[refs[r]]).map(([r, ns]) => cmd('create_midi_clip', { track_id: refs[r], start: 8 * BAR, length: BAR, name: '終止部(講座用アレンジ)', notes: ns }));
export const cadenceClips = (d: Project) => Object.keys(d.clips).filter(i => d.clips[i].name === '終止部(講座用アレンジ)');
export const TASK: Record<string, (c: Ctx, a: any) => Act> = {
  drum: (c, a: { pitch: number; at: number[] }) => ({ cmds: edit(c.doc, c.refs, 'drums', inBar(placed(c.doc, c.refs.drums), 0).filter(n => n.pitch === a.pitch), a.at.map(s => ({ pitch: a.pitch, start: s * STEP, duration: DRUMS, velocity: a.pitch === PAD.hat ? 84 : 106 }))), label: 'お手本を適用' }),
  part: (c, a: { ref: string; part: string; from: number; to: number }) => model(c.doc, c.refs, a.ref, a.part, a.from, a.to),
  /** コードに合わせた根音。前回選んだ4小節目のコードにも合う */
  bass: (c, a: { shape: [number, number, number][]; last?: [number, number, number][] }) => ({ cmds: replace(c.doc, c.refs, 'bass', 0, 4, [0, 1, 2, 3].flatMap(b => { const h = base(c, b); return h ? (b === 3 && a.last || a.shape).map(([s, d, o]) => ({ pitch: bassOf(h.root) + o, start: b * BAR + s, duration: d, velocity: 100 })) : []; })), label: 'お手本を適用' }),
  chords: (c, a: { names: string[]; how: 'basic' | 'near'; from?: number }) => ({ cmds: a.names.flatMap((n, i) => setChord(c.doc, c.refs, (a.from ?? 0) + i, COURSE.chords[n][a.how]).cmds), label: 'お手本を適用' }),
  /** 1小節目の形から、近い置き方で順につなぐ */
  nearAll: c => { const h = [0, 1, 2, 3].map(b => chordOf(inBar(notesOf(c.doc, c.refs.chords), b).map(n => n.pitch))), first = inBar(notesOf(c.doc, c.refs.chords), 0).map(n => n.pitch); let prev = first; return { cmds: h.flatMap((x, b) => { if (!b || !x || !COURSE.chords[rootName(x)]) return []; prev = nearest(prev, rootName(x)); return setChord(c.doc, c.refs, b, prev).cmds; }), label: '近い形でつなぐ' }; },
  tempo: (_, bpm: number) => ({ cmds: [cmd('set_tempo', { bpm })], label: 'テンポ' }),
  minor: c => setChord(c.doc, c.refs, 0, [60, 63, 67]),
  param: (c, a: { ref: string; key: string; value: number }) => ({ cmds: [cmd('set_instrument_params', { track_id: c.refs[a.ref], params: { [a.key]: a.value } })], label: 'お手本を適用' }),
};
