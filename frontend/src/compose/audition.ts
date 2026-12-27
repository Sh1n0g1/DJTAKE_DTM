/** 試聴用の文書。残した演奏・下書き・見本を同じ位置に並べ、聴く版以外をミュートする。まだ無いパートには仮の伴奏を足すが、曲には書かない。 */
import type { Project } from '@engine';
import { buildAudition, instrumentOf, type Audition, type Take } from '../course/audition.ts';
import { BAR, type Layer } from '../course/data.ts';
import { notesOf } from '../course/score.ts';
import { COMPOSE, NAMES, REFS, type Ref } from './data.ts';
import { clamp, drafts, type Refs } from './draft.ts';
export const GHOST = 'ghost:', isGhost = (ref: string) => ref.startsWith(GHOST), partOf = (ref: string) => ref.replace(GHOST, '') as Ref;
export type Vol = Partial<Record<Ref, number>>;
export interface Options { doc: Project; refs: Refs; lesson: string; bars: number; speed: number; loop: boolean; up: boolean; ghost: boolean; vol: Vol }
/** own=残した演奏(変更前)、after=下書き(変更後)、そのほかは見本 */
export function build(o: Options): Audition {
  const { doc, refs } = o, L = COMPOSE.lessons[o.lesson], len = o.bars * BAR, dr = drafts(doc, refs), changed = Object.keys(dr).length + Object.keys(o.vol).length > 0;
  const others = Object.fromEntries(Object.entries(doc.tracks).filter(([i, t]) => ['midi', 'instrument', 'sampler'].includes(t.type) && !Object.values(refs).includes(i)).map(([i]) => [i, i])), all = { ...others, ...Object.fromEntries(REFS.map(r => [r, refs[r]])) };
  const after: Layer = Object.fromEntries(Object.entries(all).filter(([, i]) => doc.tracks[i] && !doc.tracks[i].mute).map(([r, i]) => [r, dr[r as Ref] ?? notesOf(doc, i)]));
  const cut = (l: Layer): Layer => Object.fromEntries(Object.entries(l).map(([r, ns]) => [r, clamp(ns).filter(n => n.start < len).map(n => ({ ...n, duration: Math.min(n.duration, len - n.start) }))]));
  const a = buildAudition({ takes: L.takes, own: { doc, refs: all, name: changed ? '変更前' : 'いまの曲' }, layers: changed ? [{ id: 'after', name: '変更後', notes: cut(after) }] : [], bars: o.bars, bpm: doc.tempo_map[0].bpm * o.speed, loop: o.loop, real: {}, up: o.up, data: COMPOSE, empty: true });
  // 聴く範囲の外の音は、ループを切っても鳴らさない
  for (const [i, c] of Object.entries(a.doc.clips)) if (c.start >= len || c.muted) delete a.doc.clips[i]; else if (c.type === 'midi' && c.start + c.length > len) a.doc.clips[i] = { ...c, length: len - c.start };
  for (const t of a.takes) if (t.id !== 'after') t.notes = cut(t.notes);
  for (const [r, v] of Object.entries(o.vol)) if (a.doc.tracks['after:' + r]) a.doc.tracks['after:' + r] = { ...a.doc.tracks['after:' + r], volume_db: v! };
  if (o.ghost) for (const r of L.ghosts) {
    const users = a.takes.filter(t => ['own', 'after'].includes(t.id) && !t.notes[r]?.length); if (!users.length) continue;
    const id = GHOST + r, d = COMPOSE.instruments[r], ns = cut({ x: COMPOSE.parts['g_' + r].notes }).x, base = Object.values(a.doc.tracks).find(t => t.type === 'instrument')!, up = o.up && r === 'bass' ? 12 : 0;
    a.doc.tracks[id] = { ...base, name: '仮の' + NAMES[r], color: d.color, ...instrumentOf(r, {}, {}, COMPOSE), output: 'M', mute: true, solo: false, pan: 0, effects: {}, sends: {}, automation: {} };
    a.doc.clips['c' + id] = { type: 'midi', track_id: id, name: '', start: 0, length: len, notes: Object.fromEntries(ns.map((n, i) => ['n' + i, { ...n, pitch: n.pitch + up }])), cc: {}, muted: false };
    for (const t of users) { t.tracks = [...t.tracks, { id, ref: id, name: '仮の' + NAMES[r], color: d.color }]; t.notes = { ...t.notes, [id]: ns }; }
  }
  return a;
}
/** その版の、パートの音(自分の音が無ければ仮の伴奏) */
export const partNotes = (t: Take | undefined, r: Ref) => (t?.notes[r]?.length ? t.notes[r] : t?.notes[GHOST + r]) ?? [];
