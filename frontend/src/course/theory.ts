/** 音名、コード、転回形。画面と判定の両方で使う */
import type { Note } from '@engine';
import { BAR, COURSE, type Harmony } from './data.ts';
export const pc = (p: number) => ((p % 12) + 12) % 12;
const ABC = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'], DRM = ['ド', 'ド♯', 'レ', 'ミ♭', 'ミ', 'ファ', 'ファ♯', 'ソ', 'ソ♯', 'ラ', 'シ♭', 'シ'];
export interface Naming { doremi: boolean; octave: boolean }
export const nameOf = (p: number, n: Naming = { doremi: true, octave: false }) => (n.doremi ? DRM : ABC)[pc(p)] + (n.octave ? Math.floor(p / 12) - 1 : '');
/** 楽譜の段。C4=28。黒鍵は、この教材で使う綴りに合わせる */
export const diatonic = (p: number) => Math.floor(p / 12 - 1) * 7 + [0, 0, 1, 2, 2, 3, 3, 4, 4, 5, 6, 6][pc(p)];
export const accidental = (p: number): 'sharp' | 'flat' | null => [1, 6, 8].includes(pc(p)) ? 'sharp' : [3, 10].includes(pc(p)) ? 'flat' : null;
/** ベースで使う音域(A1〜G2)に置いた根音 */
export const bassOf = (root: number) => pc(root) <= 7 ? 36 + pc(root) : 24 + pc(root);
export const riffOf = (root: number) => pc(root) <= 4 ? 48 + pc(root) : 36 + pc(root);

const KNOWN: [string, number, number[]][] = [...Object.entries(COURSE.chords).map(([k, c]) => [k, c.root, c.tones] as [string, number, number[]]), ['Cm', 0, [0, 3, 7]]];
/** 鳴っている音の組から、この講座で扱うコードを見分ける。根音は構成音で決まり、一番低い音とは限らない */
export function chordOf(pitches: number[]): Harmony | null {
  if (!pitches.length) return null; const s = new Set(pitches.map(pc)), k = KNOWN.find(([, , t]) => t.length === s.size && t.every(x => s.has(x))), low = Math.min(...pitches);
  return k ? { name: k[0] + (pc(low) === k[1] ? '' : '/' + ABC[pc(low)]), root: k[1], tones: k[2], low } : null;
}
export const rootName = (h: Harmony) => h.name.split('/')[0];
/** 0=基本形、1=第1転回形、2=第2転回形。一番低い音が構成音の何番目かで決まる */
export const inversion = (pitches: number[]) => { const h = chordOf(pitches); return h ? h.tones.indexOf(pc(Math.min(...pitches))) : -1; };
export const INV = ['基本形', '第1転回形', '第2転回形'];
/** コードの全ての置き方(範囲内)のうち、前のコードから指の移動が一番少ないもの */
export function nearest(prev: number[], name: string): number[] {
  const t = COURSE.chords[name].tones, all: number[][] = [];
  for (let lo = 53; lo <= 72; lo++) if (t.includes(pc(lo))) { const i = t.indexOf(pc(lo)), v = [lo]; for (let k = 1; k < t.length; k++) { let p = v[k - 1] + 1; while (pc(p) !== t[(i + k) % t.length]) p++; v.push(p); } all.push(v); }
  return all.sort((a, b) => move(prev, a) - move(prev, b))[0];
}
/** 和音どうしの移動量(半音)。低い順に対応させる */
export const move = (a: number[], b: number[]) => { const x = [...a].sort((p, q) => p - q), y = [...b].sort((p, q) => p - q); return y.reduce((s, v, i) => s + Math.abs(v - x[Math.min(i, x.length - 1)]), 0); };
/** 前回のtick以降で止まる位置。拍番号(1〜4)と裏かどうか */
export const beatOf = (tick: number) => { const t = Math.max(0, tick), b = t % BAR; return { bar: Math.floor(t / BAR) + 1, beat: Math.floor(b / 960) + 1, step: Math.floor(b / 480), off: b % 960 >= 480 }; };
/** タップが一番近い拍と、ずれ(ms) */
export function tapAt(tick: number, bpm: number) { const n = Math.round(tick / 960); return { beat: ((n % 4) + 4) % 4 + 1, index: n, ms: (tick - n * 960) / 960 * 60000 / bpm }; }
export const sounding = <T extends Note>(ns: T[], tick: number) => ns.filter(n => n.start <= tick && tick < n.start + n.duration);
/** 小節の和声。バッハは教材の分析、コード練習はその小節に置かれた音から決める */
export function harmonyAt(ns: Record<string, Note[]>, bar: number): Harmony | null {
  if (ns.piano || ns.bell) return COURSE.harmony[bar] ?? (bar === 8 ? { name: 'C', root: 0, tones: [0, 4, 7], low: 48 } : null);
  return chordOf((ns.chords ?? []).filter(n => n.start >= bar * BAR && n.start < (bar + 1) * BAR).map(n => n.pitch));
}
