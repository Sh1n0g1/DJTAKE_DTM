/** 音声テストの道具。再生と同じエンジンで鳴らして、波形で比べる */
import { Engine, type Project } from '@engine';
import { expect } from 'vitest';
import { buildAudition } from './audition.ts';
import { COURSE } from './data.ts';
export const SR = 48000, sec = (bars: number, bpm = 96) => bars * 4 * 60 / bpm, aud = (id: string, bars = COURSE.lessons[id].bars) => buildAudition({ takes: COURSE.lessons[id].takes, bars, bpm: COURSE.lessons[id].bpm ?? 96, loop: false, real: {}, up: false });
/** atSecでdocをbに切り替える(画面と同じく、ミュートと音量の差だけを送る) */
export function render(a: Project, to: number, b?: Project, at = 0) { const e = new Engine(SR), n = Math.floor(to * SR / 128) * 128, L = new Float32Array(n), R = new Float32Array(n), l = new Float32Array(128), r = new Float32Array(128); e.setProject(a); e.play(0); let done = !b; for (let i = 0; i < n; i += 128) { if (!done && i >= at * SR) { done = true; e.patch(Object.keys(b!.tracks).flatMap(k => (['mute', 'volume_db'] as const).filter(x => a.tracks[k][x] !== b!.tracks[k][x]).map(x => [['tracks', k, x], a.tracks[k][x], b!.tracks[k][x]])) as any); expect(e.pos).toBe(i); } e.process(l, r, 128); L.set(l, i); R.set(r, i); } return { L, R, pos: e.pos }; }
export const db = (x: Float32Array, a = 0, b = x.length / SR) => { let s = 0; const i0 = Math.floor(a * SR), i1 = Math.min(x.length, Math.floor(b * SR)); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (i1 - i0) + 1e-20); }, diff = (x: Float32Array, y: Float32Array, a: number, b: number) => { const z = new Float32Array(x.length); for (let i = 0; i < x.length; i++) z[i] = x[i] - y[i]; return db(z, a, b); };
