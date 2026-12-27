/**
 * 下書き。「この版を残す」まで元の演奏を変えないよう、編集した版は同じトラックの、ミュートしたクリップに書く。
 * 下書きのクリップがある = 残していない変更がある。どの操作も Command の列で、1回の「元に戻す」で戻る。
 */
import type { MidiClip, Note, Project } from '@engine';
import { BAR } from '../course/data.ts';
import { edit, notesOf, placed, type Placed } from '../course/score.ts';
import { cmd, type Command } from '../stores/project.ts';
import { BARS, REFS, type Ref } from './data.ts';
export const DRAFT = '下書き', LEN = BARS * BAR;
export type Refs = Record<string, string>;
export type Parts = Partial<Record<Ref, Note[]>>;
export const draftId = (d: Project, refs: Refs, r: Ref) => Object.keys(d.clips).find(i => { const c = d.clips[i]; return c.type === 'midi' && c.track_id === refs[r] && c.muted && c.name === DRAFT; });
const bare = ({ pitch, start, duration, velocity, lyric }: Note): Note => ({ pitch, start, duration, velocity, ...(lyric ? { lyric } : {}) }), key = (n: Note) => `${n.start}:${n.pitch}:${n.duration}:${n.velocity}:${n.lyric ?? ''}`;
export const sorted = (ns: Note[]) => ns.map(bare).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
export const same = (a: Note[], b: Note[]) => a.length === b.length && sorted(a).map(key).join() === sorted(b).map(key).join();
export const kept = (d: Project, refs: Refs, r: Ref) => notesOf(d, refs[r]).filter(n => n.start < LEN);
export const drafted = (d: Project, refs: Refs, r: Ref): Note[] | null => { const i = draftId(d, refs, r); return i ? sorted(Object.values((d.clips[i] as MidiClip).notes)) : null; };
/** いま編集している版。下書きがあれば下書き、無ければ残した演奏 */
export const work = (d: Project, refs: Refs, r: Ref) => drafted(d, refs, r) ?? kept(d, refs, r);
export const drafts = (d: Project, refs: Refs): Parts => Object.fromEntries(REFS.flatMap(r => { const x = drafted(d, refs, r); return x ? [[r, x]] : []; }));
/** 消す音と足す音だけに分ける。変わらない音のIDは残る */
function diff<T extends Note>(old: T[], next: Note[]): { rm: T[]; add: Note[] } { const left = new Map<string, number>(); for (const n of next) left.set(key(n), (left.get(key(n)) ?? 0) + 1); const rm = old.filter(n => { const c = left.get(key(n)) ?? 0; if (c) left.set(key(n), c - 1); return !c; }); return { rm, add: sorted(next).filter(n => { const c = left.get(key(n)) ?? 0; if (c) left.set(key(n), c - 1); return !!c; }) }; }
/** 範囲の外へはみ出す音を切る */
export const clamp = (ns: Note[]) => sorted(ns.filter(n => n.start >= 0 && n.start < LEN).map(n => ({ ...n, duration: Math.max(60, Math.min(n.duration, LEN - n.start)) })));
export function writeDraft(d: Project, refs: Refs, r: Ref, notes: Note[]): Command[] {
  const next = clamp(notes), id = draftId(d, refs, r), eq = same(next, kept(d, refs, r));
  if (!id) { if (eq) return []; const clip = `clp_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`; return [cmd('create_midi_clip', { id: clip, track_id: refs[r], start: 0, length: LEN, name: DRAFT, notes: next }), cmd('update_clip', { clip_id: clip, muted: true })]; }
  if (eq) return [cmd('delete_clips', { clip_ids: [id] })]; // 元の演奏と同じに戻ったら、下書きは要らない
  const { rm, add } = diff(Object.entries((d.clips[id] as MidiClip).notes).map(([k, n]) => ({ ...n, id: k })), next);
  return [...(rm.length ? [cmd('delete_notes', { clip_id: id, note_ids: rm.map(n => n.id) })] : []), ...(add.length ? [cmd('add_notes', { clip_id: id, notes: add, extend: false })] : [])];
}
/** 下書きを元の演奏に置き換える */
export const keep = (d: Project, refs: Refs): Command[] => REFS.flatMap(r => { const id = draftId(d, refs, r), x = drafted(d, refs, r); if (!id || !x) return []; const { rm, add } = diff<Placed>(placed(d, refs[r]).filter(n => n.start < LEN), x); return [...edit(d, refs, r, rm, add), cmd('delete_clips', { clip_ids: [id] })]; });
/** 下書きだけを捨てる。元の演奏には触れない */
export const discard = (d: Project, refs: Refs): Command[] => { const ids = REFS.flatMap(r => draftId(d, refs, r) ?? []); return ids.length ? [cmd('delete_clips', { clip_ids: ids })] : []; };
