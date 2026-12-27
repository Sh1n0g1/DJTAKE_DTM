import { noteName } from '@engine';
import { useEffect, useRef, useState } from 'react';
import type { Slice, SliceSession } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { drawPeaks, getPeaks, onPeaks } from '../audio/peaks.ts';
import { Canvas, drag, useWheel } from '../components/canvas.tsx';
import { useT } from '../i18n.ts';
import { useMarks } from '../stores/signals.ts';
import { useUI } from '../stores/ui.ts';
import { edgeFrame, gapRegion, hitEdge, mmss, moveEdge, tickStep, type Edge } from './util.ts';

const BOT = -90, AXIS = 14; // エンベロープは0〜-90dBFSを高さいっぱいに表示する
export interface WaveProps {
  s: SliceSession; params: Record<string, any>; env: SliceSession['envelope'] | null; sel: Set<string>; edge: Edge | null; view: [number, number]; setView: (v: [number, number]) => void; levels: boolean;
  onSelect: (id: string | null, e: { ctrl: boolean; shift: boolean }) => void; onEdge: (e: Edge | null) => void; onPlay: (s: Slice) => void; onSeek: (f: number) => void;
  onMove: (u: { id: string; start_frame?: number; end_frame?: number }[]) => void; onSplit: (id: string, f: number) => void; onAdd: (a: number, b: number) => void; onLevel: (k: 'threshold_db' | 'release_threshold_db', v: number) => void; onMenu: (e: React.MouseEvent, id: string | null, f: number) => void;
}
export function SlicerWave(p: WaveProps) {
  const marks = useMarks();
  const t = useT(), { doremi, flat } = useUI(), ref = useRef<HTMLCanvasElement>(null), [, force] = useState(0), [ov, setOv] = useState<{ id: string; start_frame?: number; end_frame?: number }[] | null>(null), [band, setBand] = useState<[number, number] | null>(null), [cursor, setCursor] = useState('default');
  const total = p.s.media.frames, [a, b] = p.view, pk = getPeaks(p.s.media_id), fpp = () => (b - a) / (ref.current?.clientWidth || 1), H = () => (ref.current?.clientHeight || 100) - AXIS;
  useEffect(() => onPeaks(() => force(n => n + 1)), []);
  const yDb = (db: number, h: number) => (0 - Math.max(BOT, db)) / (0 - BOT) * h, dbY = (y: number, h: number) => Math.min(0, Math.max(BOT, y / h * BOT));
  const slices = ov ? p.s.slices.map(s => ({ ...s, ...ov.find(o => o.id === s.id) })) : p.s.slices;
  const pos = (e: { clientX: number; clientY: number }) => { const r = ref.current!.getBoundingClientRect(); return { f: Math.round(Math.min(total, Math.max(0, a + (e.clientX - r.left) * fpp()))), y: e.clientY - r.top, right: r.right - e.clientX < 74 }; };
  const at = (f: number) => p.s.slices.find(s => f >= s.start_frame && f < s.end_frame), line = (y: number) => !p.levels ? null : (['threshold_db', 'release_threshold_db'] as const).find(k => Math.abs(yDb(p.params[k], H()) - y) < 5) ?? null;
  const what = (e: { clientX: number; clientY: number }) => { const q = pos(e), l = line(q.y), g = hitEdge(p.s.slices, q.f, 6 * fpp()); return { ...q, line: l && (q.right || !g) ? l : null, edge: l && q.right ? null : g }; };
  useWheel(ref, e => { const { f } = pos(e); if (!e.shiftKey && Math.abs(e.deltaX) < Math.abs(e.deltaY)) { const w = Math.min(total, Math.max(240, (b - a) * (e.deltaY < 0 ? .8 : 1.25))), s = Math.min(Math.max(0, f - (f - a) * w / (b - a)), total - w); p.setView([s, s + w]); } else { const d = Math.min(Math.max(-a, (e.deltaX || e.deltaY) * fpp()), total - b); p.setView([a + d, b + d]); } });
  const down = (e: React.PointerEvent) => {
    if (e.button) return; const w = what(e), k = fpp();
    if (w.line) { const l = w.line, h = H(), r = ref.current!.getBoundingClientRect(); drag(e, (_x, _y, v) => p.onLevel(l, +dbY(v.clientY - r.top, h).toFixed(1))); return; }
    if (w.edge) { const g = w.edge, f0 = edgeFrame(p.s.slices, g); p.onEdge(g); let u: ReturnType<typeof moveEdge> | null = null; drag(e, (dx, _y, v) => { if (!u && Math.abs(dx) < 2) return; u = moveEdge(p.s.slices, g, f0 + dx * k, total, v.altKey); setOv(u); }, () => { setOv(null); if (u) p.onMove(u); }); return; }
    const s = at(w.f); p.onEdge(null);
    if (s) { p.onSelect(s.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }); if (!e.ctrlKey && !e.shiftKey && e.detail < 2) p.onPlay(s); return; }
    let z: [number, number] | null = null; drag(e, dx => { if (Math.abs(dx) > 4) setBand(z = [Math.min(w.f, w.f + dx * k), Math.max(w.f, w.f + dx * k)].map(x => Math.round(Math.min(total, Math.max(0, x)))) as [number, number]); }, () => { setBand(null); if (z) p.onAdd(...z); else { p.onSelect(null, { ctrl: false, shift: false }); p.onSeek(w.f); } });
  };
  const dbl = (e: React.MouseEvent) => { const w = what(e); if (w.line || w.edge) return; const s = at(w.f); if (s) p.onSplit(s.id, w.f); else { const g = gapRegion(p.s.slices, w.f, total); if (g) p.onAdd(...g); } };
  return <Canvas canvasRef={ref} data-testid="slicer-wave" className="bg-app touch-none" style={{ cursor }} title="" aria-label={t('分割する波形')} onPointerDown={down} onDoubleClick={dbl} onPointerMove={e => { if (e.buttons) return; const w = what(e); setCursor(w.line ? 'ns-resize' : w.edge ? 'ew-resize' : at(w.f) ? 'pointer' : 'crosshair'); }} onContextMenu={e => { const w = pos(e); p.onMenu(e, at(w.f)?.id ?? null, w.f); }} keyOf={() => audio.previewPos}
    draw={(g, w, hh) => {
      const h = hh - AXIS, X = (f: number) => (f - a) / (b - a) * w; g.fillStyle = '#1A0E1B'; g.fillRect(0, 0, w, h);
      const vis = slices.filter(s => s.end_frame > a && s.start_frame < b);
      for (const s of vis) { const x = X(s.start_frame), q = X(s.end_frame) - x; g.fillStyle = p.sel.has(s.id) ? '#7A1F78' : s.index % 2 ? '#24303A' : '#331C35'; if (!s.enabled) g.fillStyle = p.sel.has(s.id) ? '#482A49' : '#251425'; g.fillRect(x, 0, q, h); }
      if (pk) { g.fillStyle = '#6B516C'; drawPeaks(g, pk, a, b, 0, 0, w, h);
        for (const s of vis) if (s.enabled) { const x = Math.max(0, X(s.start_frame)), q = Math.min(w, X(s.end_frame)); g.save(); g.beginPath(); g.rect(x, 0, q - x, h); g.clip(); g.fillStyle = s.index % 2 ? '#F07BE6' : '#00FFE1'; drawPeaks(g, pk, a, b, 0, 0, w, h, { clipX0: x, clipX1: q }); g.restore(); }
      } else { g.fillStyle = '#B8A6BC'; g.fillText(t('波形を読み込んでいます…'), 8, h / 2); }
      if (p.env) { const { hop_frames: hop, db } = p.env, i0 = Math.max(0, Math.floor(a / hop)), i1 = Math.min(db.length, Math.ceil(b / hop) + 1), st = Math.max(1, Math.floor((i1 - i0) / w)); g.beginPath(); for (let i = i0; i < i1; i += st) { let m = BOT; for (let k = i; k < Math.min(i1, i + st); k++) m = Math.max(m, db[k]); g.lineTo(X(i * hop), yDb(m, h)); } g.strokeStyle = 'rgba(232,176,75,.85)'; g.lineWidth = 1; g.stroke(); }
      if (marks.media === p.s.media_id) for (const m of marks.items) { const x = X(m.start), q = Math.max(2, X(m.end) - x); g.fillStyle = m.color; g.globalAlpha = .28; g.fillRect(x, 0, q, h); g.globalAlpha = 1; g.strokeStyle = m.color; g.lineWidth = 1.5; g.strokeRect(x, 1, q, h - 2); g.lineWidth = 1; g.font = 'bold 11px sans-serif'; const tw = g.measureText(m.label).width + 8, lx = Math.min(w - tw, Math.max(0, x + q / 2 - tw / 2)); g.fillRect(lx, h - 34, tw, 16); g.fillStyle = '#1A0E1B'; g.fillText(m.label, lx + 4, h - 22); }
      g.font = '10px Consolas'; let lastX = -99;
      for (const s of vis) { const x = X(s.start_frame), q = X(s.end_frame), on = (z: 'start' | 'end') => p.edge && (p.edge.id === s.id && p.edge.edge === z || p.edge.mate === s.id && p.edge.edge !== z); for (const [z, u] of [['start', x], ['end', q]] as const) { g.fillStyle = on(z) ? '#fff' : s.locked ? '#E8B04B' : '#B8A6BC'; g.fillRect(u - .5, 0, on(z) ? 2 : 1, h); }
        if (x > lastX || p.sel.has(s.id)) { const n = `${s.index + 1}${s.root_note !== null ? ' ' + noteName(s.root_note, { doremi, flat }) : ''}${s.locked ? ' 🔒' : ''}`, tw = g.measureText(n).width; if (q - x > 9) { g.fillStyle = 'rgba(26,13,27,.8)'; g.fillRect(x + 2, 2, tw + 6, 13); g.fillStyle = p.sel.has(s.id) ? '#fff' : '#EBF0F2'; g.fillText(n, x + 5, 12); lastX = x + tw + 8; } } }
      if (band) { g.fillStyle = 'rgba(0,255,225,.3)'; g.fillRect(X(band[0]), 0, X(band[1]) - X(band[0]), h); }
      if (p.levels) for (const [k, c, n] of [['threshold_db', '#EF5350', t('開始')], ['release_threshold_db', '#D07BD0', t('終了')]] as const) { const y = yDb(p.params[k], h); g.strokeStyle = c; g.setLineDash(k === 'threshold_db' ? [] : [5, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.setLineDash([]); const s = `${n} ${p.params[k]}dB`, tw = g.measureText(s).width + 8, ty = Math.min(h - 13, Math.max(0, k === 'threshold_db' ? y - 13 : y)); g.fillStyle = c; g.fillRect(w - tw, ty, tw, 13); g.fillStyle = '#1A0D1B'; g.fillText(s, w - tw + 4, ty + 10); }
      g.fillStyle = '#3D2340'; g.fillRect(0, h, w, AXIS); g.fillStyle = '#B8A6BC'; const st = tickStep((b - a) / 48000 / w); for (let s = Math.ceil(a / 48000 / st) * st; s < b / 48000; s += st) { g.fillRect(X(s * 48000), h, 1, 4); g.fillText(mmss(s), X(s * 48000) + 3, h + 11); }
      if (audio.previewPos >= 0) { g.fillStyle = '#fff'; g.fillRect(X(audio.previewPos), 0, 1.5, h); }
    }} />;
}
/** 全体に対する表示位置。つまみのドラッグで移動する */
export function ViewBar({ view: [a, b], total, setView }: { view: [number, number]; total: number; setView: (v: [number, number]) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref} className="h-2.5 bg-app shrink-0 relative border-t border-line"><div className="absolute inset-y-0 bg-grid hover:bg-[#725673] rounded cursor-grab touch-none" style={{ left: `${a / total * 100}%`, width: `max(12px,${(b - a) / total * 100}%)` }} onPointerDown={e => { const k = total / ref.current!.clientWidth; drag(e, dx => { const s = Math.min(Math.max(0, a + dx * k), total - (b - a)); setView([s, s + b - a]); }); }} /></div>;
}
