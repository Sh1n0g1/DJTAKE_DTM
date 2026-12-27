/** エディタ共通の純粋関数 */
import { gainToDb } from '@engine';

// フェーダーとメーターに共通の目盛り(dB → 0..1)
const T: [number, number][] = [[-96, 0], [-60, .05], [-40, .15], [-20, .4], [-10, .58], [0, .8], [12, 1]];
export function dbToPos(db: number) { if (!(db > -96)) return 0; for (let i = 1; i < T.length; i++) if (db <= T[i][0]) { const [a, p] = T[i - 1], [b, q] = T[i]; return p + (db - a) / (b - a) * (q - p); } return 1; }
export function posToDb(x: number) { if (x <= 0) return -96; for (let i = 1; i < T.length; i++) if (x <= T[i][1]) { const [a, p] = T[i - 1], [b, q] = T[i]; return a + (x - p) / (q - p) * (b - a); } return 12; }
export const fmtDb = (v: number) => v <= -96 ? '-∞' : (v > 0 ? '+' : '') + v.toFixed(1);
export const fmtPk = (g: number) => { const d = gainToDb(g); return d < -90 ? '-∞' : d.toFixed(1); };

/** グリッド吸着(絶対tick基準)。gridが0なら丸めるだけ。 */
export const snapTick = (t: number, grid: number, origin = 0) => grid ? Math.round((t + origin) / grid) * grid - origin : Math.round(t);
export const floorTick = (t: number, grid: number, origin = 0) => grid ? Math.floor((t + origin) / grid) * grid - origin : Math.floor(t);

export const inScale = (pitch: number, root: number, sc: number[]) => sc.includes(((pitch - root) % 12 + 12) % 12);
export function snapToScale(pitch: number, root: number, sc: number[]) { if (!sc.length) return pitch; for (let d = 0; d < 12; d++) { if (pitch - d >= 0 && inScale(pitch - d, root, sc)) return pitch - d; if (pitch + d <= 127 && inScale(pitch + d, root, sc)) return pitch + d; } return pitch; }
export const CHORDS: Record<string, number[]> = { '単音': [0], 'メジャー': [0, 4, 7], 'マイナー': [0, 3, 7], 'maj7': [0, 4, 7, 11], 'm7': [0, 3, 7, 10], '7': [0, 4, 7, 10], 'maj9': [0, 4, 7, 11, 14], 'm9': [0, 3, 7, 10, 14], 'add9': [0, 4, 7, 14], 'sus4': [0, 5, 7], 'dim': [0, 3, 6], 'aug': [0, 4, 8] };
/** スケールに沿った和音。countは音の数(3=三和音, 4=七の和音)。 */
export function diatonic(pitch: number, root: number, sc: number[], count: number) { const out = [pitch]; let p = pitch, steps = 0; while (out.length < count && p < 127) { p++; if (inScale(p, root, sc) && ++steps % 2 === 0) out.push(p); } return out; }
export const chordNotes = (kind: string, pitch: number, root: number, sc: number[]) => (kind === 'スケール3和音' ? diatonic(pitch, root, sc, 3) : kind === 'スケール4和音' ? diatonic(pitch, root, sc, 4) : (CHORDS[kind] ?? [0]).map(i => pitch + i)).filter(p => p <= 127);

export interface ClipMap { offset: number; length: number; stretch: number; reverse: boolean }
/** 表示位置(クリップ先頭からの48kHzフレーム) ⇔ 素材フレーム */
export const toSource = (c: ClipMap, d: number) => c.offset + (c.reverse ? c.length - d / c.stretch : d / c.stretch);
export const toDisplay = (c: ClipMap, s: number) => (c.reverse ? c.offset + c.length - s : s - c.offset) * c.stretch;
/** 表示範囲だけを残すトリム後の offset/length */
export function trimMap(c: ClipMap, a: number, b: number) { const n = Math.max(1, Math.round((b - a) / c.stretch)), s = Math.round(Math.min(toSource(c, a), toSource(c, b))); return { offset: Math.max(0, s), length: n }; }
/** startから最も近い符号反転の位置(フレーム)。見つからなければ元の位置。 */
export function nearestZero(x: ArrayLike<number>, at: number) { for (let d = 0; d < x.length; d++) for (const i of [at - d, at + d]) if (i > 0 && i < x.length && (x[i] === 0 || x[i - 1] * x[i] < 0)) return i; return at; }
export const fmtTime = (s: number) => { const n = Math.max(0, s), m = Math.floor(n / 60); return `${m}:${(n - m * 60).toFixed(3).padStart(6, '0')}`; };
export function niceStep(raw: number) { const e = 10 ** Math.floor(Math.log10(raw)), m = raw / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e; }
