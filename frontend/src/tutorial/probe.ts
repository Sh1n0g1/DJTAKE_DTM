/** この手順を始めてから起きた発音・試聴・再生の記録。達成判定はこれと文書だけを見る。 */
import type { WatchEvent } from '@engine';
import type { Signals } from '../stores/signals.ts';

export interface Live { track: string; pitch: number; vel: number; at: number; peak: number }
export interface Probe {
  live: Live[]; seq: { track: string; note: string; pass: number }[]; seqPeak: Record<string, number>; voices: Extract<WatchEvent, { t: 'voice' }>[]; chokes: Extract<WatchEvent, { t: 'choke' }>[]; previews: { key: string; start: number; end: number }[];
  /** 再生中に通った場所(240tick刻み)と、その間の各トラックの最大ピーク */
  cover: Set<number>; peak: Record<string, number>; /** 拍ごとの、左右の最大ピーク。キーは「トラック:先頭からの拍」 */ level: Record<string, [number, number]>; pass: number; api: Signals['api'][]; signals: Partial<Signals>;
  /** 聴き比べ: A=調整後、B=加工前。二乗和とサンプル数 */
  ab: { mode: 'A' | 'B'; A: [number, number]; B: [number, number] };
}
export const newProbe = (): Probe => ({ live: [], seq: [], seqPeak: {}, voices: [], chokes: [], previews: [], cover: new Set(), peak: {}, level: {}, pass: 0, api: [], signals: {}, ab: { mode: 'A', A: [0, 0], B: [0, 0] } });
export const AUDIBLE = 0.001; // -60dBFS
const cap = <T>(a: T[], x: T, n = 400) => { a.push(x); if (a.length > n) a.shift(); };

export function onWatch(p: Probe, e: WatchEvent) {
  if (e.t === 'note') cap(p.seq, { track: e.track, note: e.note, pass: e.pass }, 4000); else if (e.t === 'loop') p.pass = e.pass; else if (e.t === 'voice') cap(p.voices, e); else if (e.t === 'choke') cap(p.chokes, e); else cap(p.previews, { key: e.key, start: e.start, end: e.end });
}
export function onMeters(p: Probe, m: Record<string, number[]>, now: number, playing: boolean, tick: number, abTrack?: string) {
  for (const l of p.live) if (now - l.at < 900) l.peak = Math.max(l.peak, m[l.track]?.[0] ?? 0, m[l.track]?.[1] ?? 0);
  if (!playing) return; p.cover.add(Math.floor(tick / 240));
  for (const k in m) { const v = Math.max(m[k][0], m[k][1]); p.peak[k] = Math.max(p.peak[k] ?? 0, v); const q = `${k}:${p.pass}`; p.seqPeak[q] = Math.max(p.seqPeak[q] ?? 0, v); const b = `${k}:${Math.floor(tick / 960)}`, o = p.level[b] ?? [0, 0]; p.level[b] = [Math.max(o[0], m[k][0]), Math.max(o[1], m[k][1])]; }
  if (abTrack && m[abTrack]) { const x = p.ab[p.ab.mode]; x[0] += (m[abTrack][2] ** 2 + m[abTrack][3] ** 2) / 2; x[1]++; }
}
export const covered = (p: Probe, a: number, b: number) => { const i = Math.floor(a / 240), j = Math.ceil(b / 240); let n = 0; for (let k = i; k < j; k++) if (p.cover.has(k)) n++; return j > i ? n / (j - i) : 0; };
