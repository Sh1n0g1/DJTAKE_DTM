/** 作曲講座の見本データ。中身は shared/gen_compose.py で直す */
import raw from '../../../shared/compose.json';
import type { InstDef, Part, TakeDef } from '../course/data.ts';
export type Ref = 'chords' | 'melody' | 'drums' | 'bass';
export const REFS: Ref[] = ['chords', 'melody', 'drums', 'bass'], NAMES: Record<Ref, string> = { chords: 'コード', melody: 'メロディー', drums: 'ドラム', bass: 'ベース' };
export interface LessonData { title: string; bars: number; part: Ref; ghosts: Ref[]; takes: TakeDef[] }
export interface ComposeData { version: number; bpm: number; bars: number; chords: Record<string, { degree: string; root: number; tones: number[]; basic: number[] }>; instruments: Record<Ref, InstDef>; real: Record<string, { id: string; name: string; volume: number }>; parts: Record<string, Part>; lessons: Record<string, LessonData> }
export const COMPOSE = raw as unknown as ComposeData;
export const BARS = COMPOSE.bars;
