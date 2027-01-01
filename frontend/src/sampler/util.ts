/** 画面に依存しない計算。sampler.test.ts で確認する。 */
import type { Slice } from '../api/types.ts';

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** "C4" "F#3" "Eb2" "60" をMIDI番号に。C4=60。読めなければnull */
export function parseNote(s: string): number | null {
  s = s.trim(); if (/^\d+$/.test(s)) return +s <= 127 ? +s : null;
  const m = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/.exec(s); if (!m) return null;
  const n = STEP[m[1].toUpperCase()] + ('#♯'.includes(m[2]) && m[2] ? 1 : m[2] ? -1 : 0) + (+m[3] + 1) * 12; return n >= 0 && n <= 127 ? n : null;
}
/** PCキー(e.code) → 基準オクターブのドからの半音 */
export const KEY_OFFSET: Record<string, number> = Object.fromEntries([
  ...['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash'].map((k, i) => [k, i]),
  ...['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP'].map((k, i) => [k, i + 12]),
]);
/** パッド音源のとき: 左下から4×4 */
export const PAD_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];

type S = Pick<Slice, 'id' | 'start_frame' | 'end_frame' | 'root_note' | 'enabled' | 'locked'>;
export type Mapping = { mode: 'chromatic' | 'pitch' | 'instrument' | 'drum'; start_note: number; duplicates: 'round_robin' | 'velocity' | 'random' | 'manual'; root_slice_id?: string; selection?: Record<string, string> };
/** 鍵盤への割り当ての見込み(サーバーの build_zones と同じ規則)。キー → スライスID */
export function planMapping(slices: S[], m: Mapping): Map<number, string[]> {
  const out = new Map<number, string[]>(), on = slices.filter(s => s.enabled).sort((a, b) => a.start_frame - b.start_frame); if (!on.length) return out;
  if (m.mode === 'instrument') { const s = slices.find(x => x.id === m.root_slice_id) ?? on.find(x => x.root_note !== null) ?? on[0]; for (let k = 0; k < 128; k++) out.set(k, [s.id]); return out; }
  if (m.mode === 'pitch') {
    for (const s of on) if (s.root_note !== null) out.set(s.root_note, [...(out.get(s.root_note) ?? []), s.id]);
    if (m.duplicates === 'manual') for (const [k, v] of out) { const len = (i: string) => { const s = on.find(x => x.id === i)!; return s.end_frame - s.start_frame; }; out.set(k, [m.selection?.[k] ?? v.reduce((a, b) => len(b) > len(a) ? b : a)]); }
    return out;
  }
  on.slice(0, 128 - m.start_note).forEach((s, i) => out.set(m.start_note + i, [s.id])); return out;
}

export interface Edge { id: string; edge: 'start' | 'end'; /** 同じ位置を共有する隣のスライス */ mate?: string }
export const edgeFrame = (slices: S[], e: Edge) => { const s = slices.find(x => x.id === e.id); return s ? (e.edge === 'start' ? s.start_frame : s.end_frame) : 0; };
/** tolフレーム以内で最も近い境界。隣と接していれば共有の境界として返す */
export function hitEdge(slices: S[], frame: number, tol: number): Edge | null {
  let best: Edge | null = null, d = tol;
  for (const s of slices) for (const edge of ['start', 'end'] as const) { const x = Math.abs((edge === 'start' ? s.start_frame : s.end_frame) - frame); if (x < d || (x === d && !best)) { d = x; best = { id: s.id, edge }; } }
  if (best) { const f = edgeFrame(slices, best), b = best; best = { ...b, mate: slices.find(s => s.id !== b.id && (b.edge === 'start' ? s.end_frame : s.start_frame) === f)?.id }; }
  return best;
}
/** 境界をframeに動かしたときの更新内容。隣や自分の反対側を越えない */
export function moveEdge(slices: S[], e: Edge, frame: number, total: number, solo = false) {
  const min = 48, s = slices.find(x => x.id === e.id)!, o = solo ? undefined : slices.find(x => x.id === e.mate), rest = slices.filter(x => x !== s && x !== o);
  let lo = 0, hi = total;
  if (e.edge === 'start') { hi = s.end_frame - min; lo = o ? o.start_frame + min : Math.max(0, ...rest.filter(x => x.end_frame <= s.start_frame).map(x => x.end_frame)); if (solo && e.mate) lo = s.start_frame; }
  else { lo = s.start_frame + min; hi = o ? o.end_frame - min : Math.min(total, ...rest.filter(x => x.start_frame >= s.end_frame).map(x => x.start_frame)); if (solo && e.mate) hi = s.end_frame; }
  const f = Math.round(Math.min(hi, Math.max(lo, frame)));
  return [e.edge === 'start' ? { id: s.id, start_frame: f } : { id: s.id, end_frame: f }, ...(o ? [e.edge === 'start' ? { id: o.id, end_frame: f } : { id: o.id, start_frame: f }] : [])] as { id: string; start_frame?: number; end_frame?: number }[];
}
/** Deleteで境界を消したときに結合する組。ファイル端の境界ならnull */
export function mergeAt(slices: S[], e: Edge): [string, string] | null {
  const a = [...slices].sort((x, y) => x.start_frame - y.start_frame), i = a.findIndex(s => s.id === e.id), j = e.edge === 'start' ? i - 1 : i + 1; return a[i] && a[j] ? [a[i].id, a[j].id] : null;
}
/** 無音部分に新しい区間を足すときの範囲(最長0.5秒、次のスライスの手前まで) */
export function gapRegion(slices: S[], frame: number, total: number): [number, number] | null {
  if (slices.some(s => frame >= s.start_frame && frame < s.end_frame)) return null;
  const end = Math.min(total, frame + 24000, ...slices.filter(s => s.start_frame > frame).map(s => s.start_frame)); return end - frame >= 480 ? [Math.round(frame), Math.round(end)] : null;
}

const LEVEL = ['threshold_db', 'release_threshold_db'], ONSET = ['sensitivity', 'min_onset_interval_ms', 'backtrack'], PITCH = ['pitch_change_cents', 'pitch_hold_ms'];
const SIZE = ['min_duration_ms', 'max_duration_ms', 'short_policy', 'pre_roll_ms', 'post_roll_ms'], ENV = ['rms_window_ms', 'hop_length_ms'];
const MODE: Record<string, string[]> = {
  silence: [...LEVEL, 'min_silence_ms', ...SIZE, ...ENV], transient: [...ONSET, 'release_threshold_db', 'min_silence_ms', ...SIZE, ...ENV], peak: ['threshold_db', 'peak_valley_db', 'min_onset_interval_ms', 'release_threshold_db', 'min_silence_ms', ...SIZE, ...ENV],
  pitch: [...PITCH, 'release_threshold_db', 'min_silence_ms', ...SIZE, ...ENV],
  phrase: [...LEVEL, 'min_silence_ms', ...SIZE, ...ENV], syllable: [...LEVEL, 'min_silence_ms', 'sensitivity', 'min_onset_interval_ms', ...SIZE, ...ENV], grid: ['bpm', 'beats_per_bar', 'grid', 'grid_offset_ms', 'threshold_db'], hybrid: [...LEVEL, 'min_silence_ms', ...ONSET, 'hybrid_pitch', ...PITCH, ...SIZE, ...ENV], manual: [],
};
/** 選んだ分割方式で実際に効くパラメータだけを並べる */
export const paramsFor = (mode: string) => [...(MODE[mode] ?? []), ...(mode === 'manual' ? [] : ['zero_crossing', 'remove_silence']), 'fade_in_ms', 'fade_out_ms', 'normalize', 'normalize_target_db', 'pitch_detection'];

export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, '0')}`;
/** 目盛りの間隔(秒)。約80px以上空くように選ぶ */
export const tickStep = (secPerPx: number) => [.001, .002, .005, .01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 30, 60, 300, 600].find(s => s / secPerPx >= 80) ?? 1800;
