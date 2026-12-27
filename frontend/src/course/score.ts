/** 練習プロジェクトのノートを、曲の先頭からの位置で読み書きする */
import type { MidiClip, Note, Project } from '@engine';
import { cmd, type Command } from '../stores/project.ts';
import { BAR } from './data.ts';
export interface Placed extends Note { id: string; clip: string }
export const placed = (d: Project, track: string | undefined): Placed[] => !track ? [] : Object.entries(d.clips).flatMap(([ci, c]) => c.type === 'midi' && c.track_id === track && !c.muted ? Object.entries(c.notes).filter(([, n]) => n.start < c.length).map(([id, n]) => ({ ...n, id, clip: ci, start: n.start + c.start, duration: Math.min(n.duration, c.length - n.start) })) : []).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
export const notesOf = (d: Project, track: string | undefined): Note[] => placed(d, track).map(({ pitch, start, duration, velocity }) => ({ pitch, start, duration, velocity }));
export const inBar = <T extends Note>(ns: T[], b: number, to = b + 1) => ns.filter(n => n.start >= b * BAR && n.start < to * BAR);
export const endBar = (d: Project, least: number) => Math.max(least, ...Object.values(d.clips).map(c => c.type === 'midi' && Object.keys(c.notes).length ? Math.ceil((c.start + Math.max(...Object.values(c.notes).map(n => n.start)) + 1) / BAR) : 0));
/** ノートの差し替えを、1回のUndoで戻せるコマンドの列にする。入れ先は練習用のクリップ、無ければ作る */
export function edit(d: Project, refs: Record<string, string>, ref: string, remove: Placed[], add: Note[]): Command[] {
  const out: Command[] = [], by = new Map<string, string[]>(); for (const n of remove) by.set(n.clip, [...(by.get(n.clip) ?? []), n.id]); for (const [c, ids] of by) out.push(cmd('delete_notes', { clip_id: c, note_ids: ids })); if (!add.length) return out;
  const t = refs[ref], ok = (i?: string) => { const c = i ? d.clips[i] : undefined; return c?.type === 'midi' && c.track_id === t && c.start === 0 && !c.muted ? i : undefined; }, to = ok(refs[ref + '_clip']) ?? Object.keys(d.clips).find(ok), len = (to ? (d.clips[to] as MidiClip).length : 0);
  if (!to || Math.max(...add.map(n => n.start)) >= len) out.push(cmd('create_midi_clip', { track_id: t, start: 0, length: Math.max(...add.map(n => Math.ceil((n.start + n.duration) / BAR))) * BAR, name: d.tracks[t]?.name, notes: add })); else out.push(cmd('add_notes', { clip_id: to, notes: add, extend: false }));
  return out;
}
/** 小節の範囲[a,b)を、渡したノートに置き換える */
export const replace = (d: Project, refs: Record<string, string>, ref: string, a: number, b: number, ns: Note[]) => edit(d, refs, ref, inBar(placed(d, refs[ref]), a, b), inBar(ns, a, b));
