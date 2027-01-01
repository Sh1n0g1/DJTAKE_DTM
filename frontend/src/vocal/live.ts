/** 画面に出す音程・目標・マイクチェックの計算。画面には依存しない(vocal.test.ts で確認する) */
import { freqToMidi, spec, withDefaults, type Params, type Project } from '@engine';
import { ScaleMap } from '../../../engine/src/vocal/scale.ts';
import { findFx, type Effects } from './knobs.ts';

const map = new ScaleMap();
/** 補正に使うキーとスケール。project は曲の設定に直して見せる */
export function scaleName(d: Pick<Project, 'key' | 'scale'>, p: Params | null): { key: string; scale: string } { const k = String(p?.key ?? 'project'), s = String(p?.scale ?? 'project'); return { key: s === 'custom' ? '' : k === 'project' ? d.key : k, scale: s === 'project' ? d.scale : s }; }
/** トラックでいま鳴っている音(低い順) */
export function notesAt(d: Project, track: string, tick: number): number[] { const o = new Set<number>(); for (const c of Object.values(d.clips)) if (c.type === 'midi' && c.track_id === track && !c.muted && tick >= c.start && tick < c.start + c.length) for (const n of Object.values(c.notes)) if (tick >= c.start + n.start && tick < c.start + n.start + n.duration) o.add(n.pitch); return [...o].sort((a, b) => a - b); }
export interface Aim { /** 目標の音程(MIDI、小数)。無ければnull */ midi: number | null; /** 目標が無い理由 */ why: 'silent' | 'off' | 'no_note' | null }
/** ボーカル音程補正が目指す音。エンジンと同じ音階の計算を使う。prevは直前の目標(境目で行き来しないため) */
export function aim(d: Project, e: Effects, hz: number, tick: number, prev: number | null = null): Aim {
  if (!(hz > 0)) return { midi: null, why: 'silent' }; const f = findFx(e, 'vocal_tune'); if (!f || f[1].bypass || f[1].mix <= 0) return { midi: null, why: 'off' };
  const p = withDefaults(spec.effects.vocal_tune.params, f[1].params), m = freqToMidi(hz), off = Number(p.offset) / 100;
  if (p.mode === 'robot') return { midi: Number(p.robot_note) + off, why: null };
  if (p.mode === 'midi') { const l = notesAt(d, String(p.midi), tick); return l.length ? { midi: l.reduce((a, b) => Math.abs(b - m) < Math.abs(a - m) ? b : a) + off, why: null } : { midi: null, why: 'no_note' }; }
  map.set(p); map.update({ bpm: 120, tick, ticksPerSample: 0, playing: true, key: d.key, scale: d.scale } as any); return { midi: map.nearest(m, prev === null ? -1 : Math.round(prev - off)) + off, why: null };
}
/** 目標とのずれ(cent)。目標が無ければ、一番近い半音から測る */
export const centsOff = (hz: number, to: number | null) => { const m = freqToMidi(hz); return Math.round((m - (to ?? Math.round(m))) * 100); };

// ---- マイクチェック ----
export interface Sample { peak: number; rms: number; /** 入力ゲインより前の最大 */ raw: number }
export interface MicReport { ok: boolean; noise_db: number; voice_db: number; peak_db: number; lines: { kind: 'ok' | 'warn' | 'bad'; text: string }[] }
const db = (v: number) => 20 * Math.log10(Math.max(v, 1e-6)), pct = (x: number[], q: number) => { const s = [...x].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0; };
/** 黙っている間と、歌っている間に測った音から、録音に向いた状態かを言葉で返す */
export function judge(quiet: Sample[], voice: Sample[]): MicReport {
  const noise = db(pct(quiet.map(s => s.rms), .5)), loud = db(pct(voice.map(s => s.rms), .8)), peak = Math.max(0, ...voice.map(s => s.peak)), raw = Math.max(0, ...voice.map(s => s.raw)), top = db(peak), lines: MicReport['lines'] = [];
  const add = (kind: 'ok' | 'warn' | 'bad', text: string) => lines.push({ kind, text });
  if (top < -60) add('bad', 'マイクの音がほとんど届いていません。マイクの選択、ミュート、OSの入力音量を確かめましょう');
  else {
    if (raw >= .99) add('bad', 'マイクの入口で音が割れています。少し離れるか、OSの入力音量を下げましょう');
    else if (peak >= .99) add('bad', '音が割れています。入力ゲインを下げましょう');
    else if (top > -3) add('warn', '音が大きめです。強く歌うと割れるので、入力ゲインを3〜6 dB下げましょう');
    else if (top < -24) add('warn', '音が小さめです。マイクに近づくか、入力ゲインを上げましょう');
    else add('ok', '音の大きさは、ちょうどよいです');
    const gap = loud - noise;
    if (gap < 12) add('bad', '声とまわりの雑音の差が、ほとんどありません。静かな場所で、マイクに近づいて試しましょう');
    else if (gap < 30) add('warn', '少し雑音が入っています。エアコンやPCのファンから離しましょう。プリセットのノイズゲートでも減らせます');
    else add('ok', '雑音は少なく、きれいに録れます');
  }
  return { ok: lines.every(l => l.kind === 'ok'), noise_db: noise, voice_db: loud, peak_db: top, lines };
}
