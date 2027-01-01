/** 音程エディタの計算。画面にも通信にも触れない純粋な関数だけを置く。
 *  位置は3種類ある: 素材のフレーム(元の素材、stretch=1。clip.vocalと解析はこれ)、曲のtick、画面のpx。素材⇔tickは必ず frameTick / tickFrame を通す。 */
import { freqToMidi, type AudioClip, type TempoMap, type VocalNote } from '@engine';
// indexは解析を公開していないので、直接読む。音を作る時と同じ「ならし方」で線を描くため
import { smooth, type VoiceAnalysis, type VoiceNote } from '../../../../engine/src/vocal/analyze.ts';
import { snapToScale, toDisplay, toSource } from '../../editors/scale.ts';
export type { VoiceAnalysis };

export const SR = 48000, /** 音符の最短(50ms)。エンジンの下限は10ms */ MIN_LEN = 2400, /** これより狭い隙間は、くっついた音符とみなす(engineのrender.tsと同じ10ms) */ NEAR = 480, MAX_CURVE = 2000, MAX_SHIFT = 24;
/** 画面の1音。saved=false は解析しただけで、まだ文書に無い */
export interface Row { id: string; n: VocalNote; saved: boolean; vibrato: VoiceNote['vibrato'] }
export type Change = Partial<VocalNote>;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ---- 位置 ----
export type Place = Pick<AudioClip, 'start' | 'offset' | 'length' | 'stretch' | 'reverse'>;
/** 素材のフレーム → 曲のtick(小数) */
export const frameTick = (c: Place, tm: TempoMap, f: number) => tm.toTick(tm.toSec(c.start) + toDisplay(c, f) / SR);
/** 曲のtick → 素材のフレーム(小数) */
export const tickFrame = (c: Place, tm: TempoMap, tick: number) => toSource(c, (tm.toSec(tick) - tm.toSec(c.start)) * SR);
/** 波形を描く区切り。1つの区切りの中ではテンポが一定なので、横に引き伸ばすだけで描ける */
export function chunks(c: Place, tm: TempoMap, tempoTicks: number[], from: number, to: number): { a: number; b: number; f0: number; f1: number }[] {
  const s = Math.max(from, c.start), e = Math.min(to, frameTick(c, tm, c.reverse ? c.offset : c.offset + c.length)); if (e <= s) return [];
  const cut = [s, ...tempoTicks.filter(t => t > s && t < e).sort((x, y) => x - y), e];
  return cut.slice(1).map((b, i) => { const a = cut[i], p = tickFrame(c, tm, a), q = tickFrame(c, tm, b); return { a, b, f0: Math.min(p, q), f1: Math.max(p, q) }; });
}
/** 近い時だけグリッドに吸い付く */
export function magnet(tick: number, grid: number, reach: number) { if (!grid) return tick; const g = Math.round(tick / grid) * grid; return Math.abs(g - tick) <= reach ? g : tick; }

// ---- 音符 ----
export const at0 = (n: VocalNote) => n.to_start ?? n.start, at1 = (n: VocalNote) => n.to_end ?? n.end;
/** 元の位置 → 発音位置・長さを変えた後の位置(どちらも素材のフレーム) */
export const warp = (n: VocalNote, f: number) => at0(n) + (f - n.start) * (at1(n) - at0(n)) / Math.max(1, n.end - n.start);
export const unwarp = (n: VocalNote, f: number) => n.start + (f - at0(n)) * (n.end - n.start) / Math.max(1, at1(n) - at0(n));
const mid = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
export const hasCurve = (n: VocalNote) => !!n.curve?.length;
/** 編集後の中心の音程 */
export const center = (n: VocalNote) => hasCurve(n) ? mid(n.curve!.map(p => p[1])) : n.source + (n.shift ?? 0);
export const edited = (n: VocalNote) => hasCurve(n) || !!n.shift || (n.vibrato ?? 1) !== 1 || !!n.drift || !!n.formant || at0(n) !== n.start || at1(n) !== n.end;

/** 解析の音程をMIDI番号にする。無い所はNaN */
export function toMidi(f0: (number | null)[]) { const o = new Float32Array(f0.length); for (let i = 0; i < o.length; i++) { const f = f0[i]; o[i] = f && f > 0 ? freqToMidi(f) : NaN; } return o; }
/** 解析しただけの音符のID。サーバー(vocal_mode.py)と同じ付け方。開始位置から決まるので、保存の前後やUndoの後も同じ音符を指す */
export const rowId = (start: number) => `n${start}`;
/** 文書の音符と解析の音符を1列にする。文書には触った音符だけがあり、残りは解析から補う。
 *  重なる所は文書を優先し、解析の音符は残った部分だけを出す。だから、消す(null)と解析の音符に戻る */
export function rows(an: VoiceAnalysis | null, saved: Record<string, VocalNote>, midi: Float32Array): Row[] {
  const own = Object.entries(saved).sort((a, b) => a[1].start - b[1].start || (a[0] < b[0] ? -1 : 1)), out: Row[] = [];
  for (const [id, n] of own) { let best: VoiceNote | null = null, len = 0; for (const a of an?.notes ?? []) { const l = Math.min(a.end, n.end) - Math.max(a.start, n.start); if (l > len) { best = a; len = l; } } out.push({ id, n, saved: true, vibrato: best?.vibrato ?? null }); }
  for (const a of an?.notes ?? []) {
    let from = a.start; const parts: [number, number][] = [];
    for (const [, n] of own) { if (n.end <= from) continue; if (n.start >= a.end) break; if (n.start > from) parts.push([from, n.start]); from = Math.max(from, n.end); }
    if (from < a.end) parts.push([from, a.end]);
    for (const [s, e] of parts) { const whole = s === a.start && e === a.end; if (!whole && e - s < MIN_LEN) continue; const v: number[] = []; if (!whole) for (let i = Math.ceil(s / an!.hop); i * an!.hop < e; i++) if (midi[i] === midi[i]) v.push(midi[i]); let id = rowId(s); while (id in saved) id += 'x'; out.push({ id, n: { start: s, end: e, source: v.length > 2 ? mid(v) : a.source }, saved: false, vibrato: a.vibrato }); }
  }
  return out.sort((a, b) => a.n.start - b.n.start);
}
/** 保存する形。文書にある音符は変えた項目だけ、まだ無い音符は位置と元の音程も付ける。今の画面に無い音符は落とす */
export function patch(list: Row[], changes: Record<string, Change>): Record<string, Change> {
  const by = new Map(list.map(r => [r.id, r])), out: Record<string, Change> = {};
  for (const id in changes) { const r = by.get(id); if (r) out[id] = r.saved ? changes[id] : { start: r.n.start, end: r.n.end, source: r.n.source, ...changes[id] }; }
  return out;
}

const BASE: Record<string, (n: VocalNote) => unknown> = { shift: () => 0, vibrato: () => 1, drift: () => 0, formant: () => 0, to_start: n => n.start, to_end: n => n.end, curve: () => [] };
/** 実際に変わる項目だけを残す。何も変わらない操作で、履歴(Undo)を増やさないため */
export function real(list: Row[], changes: Record<string, Change>): Record<string, Change> {
  const by = new Map(list.map(r => [r.id, r.n])), out: Record<string, Change> = {};
  for (const id in changes) { const n = by.get(id); if (!n) { out[id] = changes[id]; continue; } const e = Object.entries(changes[id]).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((n as any)[k] ?? BASE[k]?.(n))); if (e.length) out[id] = Object.fromEntries(e); }
  return out;
}

// ---- 操作 ----
export type SnapMode = 'free' | 'semi' | 'scale';
export const snapPitch = (p: number, mode: SnapMode, root: number, sc: number[]) => mode === 'free' ? Math.round(p * 100) / 100 : mode === 'scale' ? nearestIn(p, root, sc) : Math.round(p);
function nearestIn(p: number, root: number, sc: number[]) { const a = snapToScale(Math.floor(p), root, sc), b = snapToScale(Math.ceil(p), root, sc); let best = Math.abs(a - p) <= Math.abs(b - p) ? a : b; for (let k = Math.floor(p) - 6; k <= p + 7; k++) if (snapToScale(k, root, sc) === k && Math.abs(k - p) < Math.abs(best - p)) best = k; return best; }
const cent = (v: number) => Math.round(v * 100) / 100;
/** 音程をd半音だけ動かす。手描きの線がある音符は、線ごと動かす */
export function pitchBy(n: VocalNote, d: number): Change { if (hasCurve(n)) return { curve: n.curve!.map(([f, p]) => [f, cent(clamp(p + d, 0, 127))]) }; return { shift: cent(clamp((n.shift ?? 0) + d, -MAX_SHIFT, MAX_SHIFT)) }; }
export const pitchTo = (n: VocalNote, target: number) => pitchBy(n, target - center(n));
/** 発音位置(move)と長さ(start / end)を、選んだ音符まとめて変える。dは素材のフレーム。
 *  隣にぶつかると隣が縮む(settle)ので、隣が短くなりすぎない所まで */
export function timeBy(list: Row[], notes: (r: Row) => VocalNote, ids: Set<string>, part: 'move' | 'start' | 'end', d: number, frames: number): Record<string, Change> {
  const out: Record<string, Change> = {}, one: { id: string; a: number; b: number; lo: number; hi: number }[] = []; let k = Math.round(d);
  list.forEach((r, i) => {
    if (!ids.has(r.id)) return; const n = notes(r), p = list[i - 1], q = list[i + 1], pn = p && notes(p), qn = q && notes(q), free = (x?: Row) => !x || part === 'move' && ids.has(x.id);
    one.push({ id: r.id, a: at0(n), b: at1(n), lo: free(p) ? 0 : at0(pn) + Math.min(MIN_LEN, pn.end - pn.start) + (n.start - pn.end < NEAR ? 0 : NEAR), hi: free(q) ? frames : at1(qn) - Math.min(MIN_LEN, qn.end - qn.start) - (qn.start - n.end < NEAR ? 0 : NEAR) });
  });
  if (part === 'move') { for (const o of one) k = k < 0 ? Math.min(0, Math.max(k, o.lo - o.a)) : Math.max(0, Math.min(k, o.hi - o.b)); for (const o of one) out[o.id] = { to_start: o.a + k, to_end: o.b + k }; }
  else for (const o of one) { const len = Math.min(MIN_LEN, o.b - o.a); out[o.id] = part === 'start' ? { to_start: clamp(o.a + k, Math.min(o.a, o.lo), o.b - len), to_end: o.b } : { to_start: o.a, to_end: clamp(o.b + k, o.a + len, Math.max(o.b, o.hi)) }; }
  return out;
}
/** くっついた隣の音符の、一緒に動いた後の位置(engineのtimingと同じ考え方)。文書には無い動きなので、見せる時だけに使う */
export function settle(list: Row[], notes: (r: Row) => VocalNote): Map<string, VocalNote> {
  const v = list.map(r => { const n = notes(r); return { r, n, ts: at0(n), te: at1(n) }; }), out = new Map<string, VocalNote>();
  for (let i = 0; i + 1 < v.length; i++) {
    const a = v[i], b = v[i + 1], ea = a.te !== a.n.end, sb = b.ts !== b.n.start; if (!ea && !sb) continue;
    if (b.n.start - a.n.end < NEAR) { if (!sb) b.ts = a.te; else if (!ea) a.te = b.ts; else if (b.ts < a.te) a.te = b.ts = Math.round((a.te + b.ts) / 2); }
    else if (b.ts - a.te < NEAR) { if (!sb) b.ts = a.te + NEAR; else if (!ea) a.te = b.ts - NEAR; else { const c = Math.round((a.te + b.ts) / 2); a.te = c - NEAR / 2; b.ts = c + NEAR / 2; } }
  }
  for (const x of v) if (x.ts !== at0(x.n) || x.te !== at1(x.n)) out.set(x.r.id, { ...x.n, to_start: x.ts, to_end: Math.max(x.ts + 1, x.te) });
  return out;
}
/** 画面の位置(変更後のフレーム)で分割する時の、元の素材の位置。端に近すぎればnull */
export function splitAt(n: VocalNote, shown: number): number | null { const f = Math.round(unwarp(n, shown)); return f - n.start < MIN_LEN || n.end - f < MIN_LEN ? null : f; }
/** 結合できるか。間に選んでいない音符がある時は結合しない */
export function joinable(list: Row[], ids: Set<string>) { const k = list.flatMap((r, i) => ids.has(r.id) ? [i] : []); return k.length > 1 && k[k.length - 1] - k[0] === k.length - 1; }

// ---- 音程の線 ----
export interface Line { /** 変更後の位置(素材のフレーム) */ x: Float64Array; /** 音程(MIDI)。無声はNaN */ y: Float32Array }
/** 元の音程を「中心+ゆっくりしたずれ+ビブラート」に分け、量を変えて足し直す。式は engine/src/vocal/render.ts の contour と同じ。
 *  隣とのつなぎ目の約20msの混ぜ方だけは写していない。rateは元のビブラートの速さ(Hz) */
export function corrected(n: VocalNote, midi: Float32Array, hop: number, rate = 5.5): Line {
  const a = Math.max(0, Math.ceil(n.start / hop)), b = Math.min(midi.length, Math.ceil(n.end / hop)), len = Math.max(0, b - a), x = new Float64Array(len), y = new Float32Array(len).fill(NaN);
  const vib = n.vibrato ?? 1, drift = n.drift ?? 0, shift = n.shift ?? 0, cv = hasCurve(n) ? n.curve! : null; for (let i = 0; i < len; i++) x[i] = warp(n, (a + i) * hop);
  for (let t = 0; t < len;) {
    if (midi[a + t] !== midi[a + t]) { t++; continue; } let e = t; while (e < len && midi[a + e] === midi[a + e]) e++;
    const m = midi.subarray(a + t, a + e), slow = !cv && (vib !== 1 || drift) ? smooth(m, SR / hop / rate) : m;
    for (let i = 0; i < m.length; i++) { const near = Math.min(1, (Math.min(i, m.length - 1 - i) + 1) / 5); y[t + i] = cv ? curveAt(cv, (a + t + i) * hop) : m[i] + shift + near * ((vib - 1) * (m[i] - slow[i]) - drift * (slow[i] - n.source)); }
    t = e;
  }
  return { x, y };
}
/** 手描きの線の、ある位置の音程。端の外は端の値 */
export function curveAt(c: [number, number][], f: number) {
  if (f <= c[0][0]) return c[0][1]; const z = c[c.length - 1]; if (f >= z[0]) return z[1];
  let lo = 0, hi = c.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m][0] <= f) lo = m; else hi = m; } const [p, q] = [c[lo], c[hi]]; return p[1] + (q[1] - p[1]) * (f - p[0]) / Math.max(1e-9, q[0] - p[0]);
}
/** 折れ線の点を減らす。tol(半音)より大きくは変わらない */
export function thin(c: [number, number][], tol = .02): [number, number][] {
  if (c.length < 3) return c; const keep = new Uint8Array(c.length), st: [number, number][] = [[0, c.length - 1]]; keep[0] = keep[c.length - 1] = 1;
  while (st.length) { const [a, b] = st.pop()!; let far = tol, k = -1; for (let i = a + 1; i < b; i++) { const d = Math.abs(c[i][1] - curveAt([c[a], c[b]], c[i][0])); if (d > far) { far = d; k = i; } } if (k > 0) { keep[k] = 1; st.push([a, k], [k, b]); } }
  return c.filter((_, i) => keep[i]);
}
/** 描いた線を音符に写す。描いていない所は、今の補正後の線をそのまま残す。strokeは[元の素材のフレーム, 音程] */
export function drawCurve(n: VocalNote, stroke: [number, number][], midi: Float32Array, hop: number, rate?: number): [number, number][] | null {
  const pts = new Map<number, number>(); for (const [f, p] of stroke) if (f >= n.start && f <= n.end) pts.set(Math.round(f), cent(clamp(p, 0, 127))); if (!pts.size) return null;
  const s = [...pts].sort((a, b) => a[0] - b[0]) as [number, number][], a = s[0][0], b = s[s.length - 1][0]; let base: [number, number][] = [];
  if (hasCurve(n)) base = n.curve!; else { const l = corrected(n, midi, hop, rate), i0 = Math.max(0, Math.ceil(n.start / hop)); l.y.forEach((y, i) => { if (y === y) base.push([(i0 + i) * hop, cent(y)]); }); }
  const all = [...base.filter(p => p[0] < a), ...s, ...base.filter(p => p[0] > b)]; let tol = .02, o = thin(all, tol); while (o.length > MAX_CURVE) o = thin(all, tol *= 2); return o;
}
/** 枠の種類が続く範囲(v以外)。[from, to) は枠の番号 */
export function spans(kind: string, from: number, to: number): { k: string; a: number; b: number }[] { const o: { k: string; a: number; b: number }[] = []; for (let i = Math.max(0, from); i < Math.min(kind.length, to);) { const k = kind[i]; let j = i + 1; while (j < Math.min(kind.length, to) && kind[j] === k) j++; if (k !== 'v') o.push({ k, a: i, b: j }); i = j; } return o; }
