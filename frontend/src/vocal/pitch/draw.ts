/** 音程エディタの絵。見えている分だけを描く。色は DESIGN.md のもの */
import { bars, isBlack, noteName, type AudioClip, type NoteNaming, type TempoMap, type TimeSig, type VocalNote } from '@engine';
import { drawPeaks, type Peaks } from '../../audio/peaks.ts';
import { inScale } from '../../editors/scale.ts';
import { at0, at1, center, chunks, corrected, edited, frameTick, spans, tickFrame, type Line, type Row, type VoiceAnalysis } from './model.ts';

export const RULER = 18, STRIP = 13, KEYS = 44;
/** x=左端のtick(曲の位置)、ppt=1tickのpx、top=一番上の行の音程、rh=半音の高さ(px) */
export interface View { x: number; ppt: number; top: number; rh: number }
export interface Scene {
  v: View; clip: AudioClip; tm: TempoMap; tempoTicks: number[]; sigs: TimeSig[]; grid: number; root: number; sc: number[]; nn: NoteNaming;
  an: VoiceAnalysis; midi: Float32Array; rows: Row[]; shown: (r: Row) => VocalNote; sel: Set<string>; peaks: Peaks | null; bypass: boolean;
  marq: [number, number, number, number] | null; stroke: [number, number][] | null; tip: { x: number; y: number; text: string } | null; play: number; words: { u: string; b: string; s: string };
}
export const X = (v: View, tick: number) => (tick - v.x) * v.ppt;
/** 音程(聞こえる高さ、小数) → その音の行の中央のy */
export const Y = (v: View, p: number) => RULER + (v.top - p + .5) * v.rh;
export const pitchAt = (v: View, y: number) => v.top + .5 - (y - RULER) / v.rh;
const cache = new WeakMap<VocalNote, { midi: Float32Array; hop: number; line: Line }>();
const lineOf = (n: VocalNote, midi: Float32Array, hop: number, rate?: number) => { let c = cache.get(n); if (!c || c.midi !== midi || c.hop !== hop) cache.set(n, c = { midi, hop, line: corrected(n, midi, hop, rate) }); return c.line; };

function vlines(g: CanvasRenderingContext2D, s: Scene, w: number, y: number, h: number, label: boolean) {
  const { v } = s, a = v.x, b = a + w / v.ppt; let step = s.grid || 240; while (step * v.ppt < 7) step *= 2;
  for (const [k, col] of [[step, '#371E38'], [960, '#50324F']] as const) { if (k * v.ppt < 6) continue; g.strokeStyle = col; g.beginPath(); for (let q = Math.ceil(a / k) * k; q < b; q += k) { const x = Math.round(X(v, q)) + .5; g.moveTo(x, y); g.lineTo(x, h); } g.stroke(); }
  g.strokeStyle = '#715671'; g.fillStyle = '#B8A6BC'; g.beginPath(); let last = -99;
  for (const p of bars(s.sigs, Math.max(0, a), b)) { const x = Math.round(X(v, p.barStart)) + .5; if (x - last < 5) continue; g.moveTo(x, label ? 0 : y); g.lineTo(x, h); if (label && x - last > 24) { g.fillText(p.bar + '', x + 3, 12); last = x; } } g.stroke();
}
export function paintKeys(g: CanvasRenderingContext2D, w: number, h: number, v: View, nn: NoteNaming) {
  g.font = '10px sans-serif'; const every = v.rh >= 11 ? 1 : 12;
  for (let p = Math.min(127, Math.ceil(v.top + 1)); p >= 0 && Y(v, p) - v.rh / 2 < h; p--) { const y = Y(v, p) - v.rh / 2, b = isBlack(p); g.fillStyle = b ? '#221223' : '#D6C9D6'; g.fillRect(0, y, b ? w * .62 : w, v.rh - .5); if (p % every === 0) { g.fillStyle = b ? '#B8A6BC' : '#221223'; g.fillText(noteName(p, nn), 4, y + v.rh / 2 + 3.5, w - 6); } }
  g.fillStyle = '#3D2340'; g.fillRect(0, 0, w, RULER); g.fillRect(0, h - STRIP, w, STRIP);
}
export function paintRoll(g: CanvasRenderingContext2D, w: number, h: number, s: Scene) {
  const { v, clip: c, tm, an, midi } = s, bottom = h - STRIP, hop = an.hop, up = c.pitch, XF = (f: number) => X(v, frameTick(c, tm, f));
  g.font = '10px sans-serif';
  for (let p = Math.min(127, Math.ceil(v.top + 1)); p >= 0 && Y(v, p) - v.rh / 2 < bottom; p--) { const y = Y(v, p) - v.rh / 2; g.fillStyle = s.sc.length && s.sc.length < 12 ? inScale(p, s.root, s.sc) ? ((p - s.root) % 12 + 12) % 12 === 0 ? '#402444' : '#321B33' : '#211221' : isBlack(p) ? '#251426' : '#2B162B'; g.fillRect(0, y, w, v.rh); g.fillStyle = p % 12 === 0 ? '#604961' : '#221223'; if (v.rh >= 5 || p % 12 === 0) g.fillRect(0, y + v.rh - 1, w, 1); }
  vlines(g, s, w, RULER, bottom, false);
  // クリップの外は暗くする
  const x0 = X(v, c.start), x1 = XF(c.reverse ? c.offset : c.offset + c.length); g.fillStyle = 'rgba(12,6,13,.55)'; if (x0 > 0) g.fillRect(0, RULER, Math.min(w, x0), h); if (x1 < w) g.fillRect(Math.max(0, x1), RULER, w, h);
  g.save(); g.beginPath(); g.rect(Math.max(0, x0), RULER, Math.max(0, Math.min(w, x1) - Math.max(0, x0)), h - RULER); g.clip();
  // 波形(元の位置)
  if (s.peaks) { g.fillStyle = 'rgba(184,166,188,.16)'; for (const k of chunks(c, tm, s.tempoTicks, v.x, v.x + w / v.ppt)) { const a = X(v, k.a), b = X(v, k.b); if (b - a >= 1) drawPeaks(g, s.peaks, k.f0, k.f1, a, RULER, b - a, bottom - RULER, { reverse: c.reverse, clipX0: 0, clipX1: w }); } }
  const e0 = tickFrame(c, tm, v.x), e1 = tickFrame(c, tm, v.x + w / v.ppt), lo = Math.max(c.offset, Math.min(e0, e1)), hi = Math.min(c.offset + c.length, Math.max(e0, e1)), stride = Math.max(1, Math.floor((hi - lo) / hop / Math.max(1, w) / 2));
  // 音符の枠
  const vis = s.rows.filter(r => { const n = s.shown(r); return Math.max(at1(n), n.end) >= lo && Math.min(at0(n), n.start) <= hi; });
  for (const r of vis) {
    const n = s.shown(r), a = XF(at0(n)), b = XF(at1(n)), x = Math.min(a, b), ww = Math.max(3, Math.abs(b - a) - 1), y = Y(v, center(n) + up), bh = Math.max(7, Math.min(20, v.rh * .9)), on = s.sel.has(r.id), ch = edited(n);
    if (ch && !s.bypass) { const p = XF(n.start), q = XF(n.end), oy = Y(v, n.source + up); g.strokeStyle = '#B8A6BC'; g.setLineDash([2, 3]); g.strokeRect(Math.round(Math.min(p, q)) + .5, Math.round(oy - bh / 2) + .5, Math.max(2, Math.abs(q - p) - 1), Math.round(bh)); g.setLineDash([]); }
    g.fillStyle = on ? 'rgba(176,0,164,.75)' : ch ? 'rgba(113,86,113,.85)' : 'rgba(80,50,79,.45)'; g.fillRect(x, y - bh / 2, ww, bh); g.strokeStyle = on ? '#EBF0F2' : ch ? '#EBF0F2' : '#715671'; g.lineWidth = on ? 2 : 1; g.strokeRect(x + .5, Math.round(y - bh / 2) + .5, ww - 1, Math.round(bh) - 1); g.lineWidth = 1;
    if (ch) { g.fillStyle = '#EBF0F2'; g.fillRect(x, y - bh / 2, Math.min(3, ww), bh); }
    if (ww > 30) { g.fillStyle = '#EBF0F2'; g.fillText(noteName(center(n) + up, s.nn) + (r.vibrato ? ' 〜' : ''), x + 6, y - bh / 2 - 3, ww); }
  }
  // 元の線(細い)と補正後の線(太い)
  const path = (at: (i: number) => number, val: (i: number) => number, from: number, to: number, st: number) => { let pen = false; for (let i = from; i < to; i += st) { const p = val(i); if (p !== p) { pen = false; continue; } for (let k = i - st + 1; pen && k < i; k++) { const q = val(k); if (q !== q) pen = false; } const x = XF(at(i)), y = Y(v, p + up); pen ? g.lineTo(x, y) : g.moveTo(x, y); if (!pen) g.lineTo(x + .5, y); pen = true; } };
  g.strokeStyle = s.bypass ? '#00FFE1' : '#B8A6BC'; g.lineWidth = s.bypass ? 2 : 1; g.beginPath(); path(i => i * hop, i => midi[i], Math.floor(Math.max(0, lo) / hop / stride) * stride, Math.min(midi.length, Math.ceil(hi / hop) + 1), stride); g.stroke();
  g.strokeStyle = s.bypass ? '#B8A6BC' : '#00FFE1'; g.lineWidth = s.bypass ? 1 : 2; if (s.bypass) g.setLineDash([3, 3]); g.beginPath();
  for (const r of vis) { const n = s.shown(r); if (s.bypass && !edited(n)) continue; const l = lineOf(n, midi, hop, r.vibrato?.rate_hz); path(i => l.x[i], i => l.y[i], 0, l.x.length, stride); } g.stroke(); g.setLineDash([]); g.lineWidth = 1;
  if (s.stroke?.length) { g.strokeStyle = '#EBF0F2'; g.lineWidth = 2; g.beginPath(); s.stroke.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); g.lineWidth = 1; }
  // 下の帯: 子音=斜線、息=点、無音=横線。幅があれば文字も出す
  g.fillStyle = '#221223'; g.fillRect(0, bottom, w, STRIP); const fpp = (hi - lo) / hop / Math.max(1, w);
  for (const k of spans(an.kind, Math.floor(lo / hop), Math.ceil(hi / hop))) {
    if (k.b - k.a < fpp * 1.5) continue; const p = XF(k.a * hop), q = XF(k.b * hop), a = Math.max(-20, Math.min(p, q)), b = Math.min(w + 20, Math.max(p, q)), y = bottom + 1, hh = STRIP - 2;
    g.strokeStyle = g.fillStyle = '#B8A6BC'; g.save(); g.beginPath(); g.rect(a, y, Math.max(1, b - a - 1), hh); g.clip(); const word = s.words[k.k as 'u'], tw = word ? g.measureText(word).width + 6 : 0, text = b - a > tw + 4 ? tw : 0;
    if (k.k === 'u') { g.fillStyle = '#50324F'; g.fillRect(a, y, b - a, hh); g.beginPath(); for (let x = a + text - hh; x < b; x += 5) { g.moveTo(x, y + hh); g.lineTo(x + hh, y); } g.stroke(); } else if (k.k === 'b') for (let x = a + text + 2; x < b; x += 5) { g.fillRect(x, y + 2, 1.5, 1.5); g.fillRect(x + 2, y + 7, 1.5, 1.5); } else g.fillRect(a + text, y + hh / 2, b - a - text, 1);
    if (text) { g.fillStyle = k.k === 'u' ? '#50324F' : '#221223'; g.fillRect(a, y, text, hh); g.fillStyle = '#EBF0F2'; g.fillText(word, a + 3, y + 9); } g.restore();
  }
  g.restore();
  if (s.marq) { const [a, b, p, q] = s.marq; g.fillStyle = 'rgba(0,255,225,.18)'; g.strokeStyle = '#00FFE1'; g.fillRect(a, b, p - a, q - b); g.strokeRect(a + .5, b + .5, p - a, q - b); }
  g.fillStyle = '#3D2340'; g.fillRect(0, 0, w, RULER); g.save(); g.beginPath(); g.rect(0, 0, w, RULER); g.clip(); vlines(g, s, w, RULER, RULER, true); g.restore();
  const x = X(v, s.play); if (x >= 0 && x <= w) { g.fillStyle = '#66BB6A'; g.fillRect(x, 0, 1.5, h); g.beginPath(); g.moveTo(x - 4, 0); g.lineTo(x + 5.5, 0); g.lineTo(x + .75, 6); g.fill(); }
  if (s.tip) { const tw = g.measureText(s.tip.text).width + 10, a = Math.min(Math.max(2, s.tip.x + 12), Math.max(2, w - tw - 2)), b = Math.max(RULER + 2, s.tip.y - 26); g.fillStyle = '#1A0D1B'; g.fillRect(a, b, tw, 17); g.strokeStyle = '#50324F'; g.strokeRect(a + .5, b + .5, tw, 17); g.fillStyle = '#EBF0F2'; g.fillText(s.tip.text, a + 5, b + 12); }
}
