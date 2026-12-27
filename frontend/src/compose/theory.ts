/** コードの判別と置き方。根音は構成音で決まり、一番低い音とは限らない */
import type { Note } from '@engine';
import { BAR, type Harmony } from '../course/data.ts';
import { move, nameOf, pc } from '../course/theory.ts';
import { COMPOSE } from './data.ts';
const KIND: [string, number[]][] = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['dim', [0, 3, 6]]], ABC = { doremi: false, octave: false };
/** 三和音の名前(転回形は C/E のように最低音を添える)。三和音でなければ null */
export function chordOf(ps: number[]): Harmony | null {
  const s = new Set(ps.map(pc)); if (s.size !== 3) return null; const low = Math.min(...ps);
  for (const root of s) for (const [k, iv] of KIND) { const tones = iv.map(i => pc(root + i)); if (tones.every(t => s.has(t))) return { name: nameOf(root, ABC) + k + (pc(low) === root ? '' : '/' + nameOf(low, ABC)), root, tones, low }; }
  return null;
}
/** その小節のコード。途中で足した音で名前が決まらない時は、小節の頭に鳴る音で見る */
export function harmonyIn(ns: Note[], bar: number): Harmony | null { const x = ns.filter(n => n.start >= bar * BAR && n.start < (bar + 1) * BAR); return chordOf(x.map(n => n.pitch)) ?? chordOf(x.filter(n => n.start - bar * BAR < 120).map(n => n.pitch)); }
/** コードの構成音を、inv番目の音を一番下にして積む。prevがあれば、一番近い高さを選ぶ */
export function voicing(tones: number[], inv: number, prev: number[]): number[] {
  const all: number[][] = []; for (let lo = 48; lo <= 76; lo++) if (pc(lo) === tones[inv]) { const v = [lo]; for (let k = 1; k < tones.length; k++) { let p = v[k - 1] + 1; while (pc(p) !== tones[(inv + k) % tones.length]) p++; v.push(p); } all.push(v); }
  return all.sort((a, b) => move(prev, a) - move(prev, b))[0];
}
export const nearest = (tones: number[], prev: number[]) => tones.map((_, i) => voicing(tones, i, prev)).sort((a, b) => move(prev, a) - move(prev, b))[0];
export const inversionOf = (ps: number[]) => { const h = chordOf(ps); return h ? h.tones.indexOf(pc(h.low)) : -1; };
/** 白鍵で1段動かす。黒鍵からは隣の白鍵へ */
export const WHITE = [0, 2, 4, 5, 7, 9, 11];
export const step = (p: number, by: 1 | -1) => { let q = p + by; while (!WHITE.includes(pc(q))) q += by; return q; };
/** 一番近い構成音(同じ近さなら下) */
export const toTone = (p: number, tones: number[]) => { for (let d = 0; d < 12; d++) for (const q of [p - d, p + d]) if (tones.includes(pc(q))) return q; return p; };
export const degreeOf = (h: Harmony | null) => h && Object.values(COMPOSE.chords).find(c => c.root === h.root && c.tones.every(t => h.tones.includes(t)))?.degree;
