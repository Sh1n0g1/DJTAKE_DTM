/** 講座の教材データ。中身は shared/gen_course.py で直す */
import type { Note, Params } from '@engine';
import raw from '../../../shared/course.json';
export interface Harmony { name: string; root: number; tones: number[]; low: number }
export interface Part { track: string; notes: Note[]; params?: Params }
export interface InstDef { name: string; id: string; volume: number; color: string; params: Params }
export interface TakeDef { id: string; name: string; parts: string[] }
export interface LessonData { title: string; bars: number; bpm?: number; tracks: Record<string, string | null>; takes: TakeDef[] }
export interface CourseData {
  version: number; bpm: number; source: Record<string, any>; score: (Note & { voice: 'bass' | 'tenor' | 'upper' })[]; harmony: Harmony[];
  chords: Record<string, { root: number; tones: number[]; basic: number[]; near: number[]; role: string }>;
  instruments: Record<string, InstDef>; real: Record<string, { id: string; name: string; volume: number }>; parts: Record<string, Part>; cadence: Record<string, Note[]>; lessons: Record<string, LessonData>;
}
export const COURSE = raw as unknown as CourseData;
export const BAR = 3840, STEP = 480;
export const PAD = { kick: 36, snare: 38, hat: 42, open: 46, tomH: 50, tomM: 48, tomL: 45, crash: 57 } as const;
/** トラック(参照名)ごとのノート */
export type Layer = Record<string, Note[]>;
