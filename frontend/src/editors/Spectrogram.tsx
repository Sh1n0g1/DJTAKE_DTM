import { freqToMidi, isBlack, midiToFreq, noteName } from '@engine';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { audio } from '../audio/engine.ts';
import { drawPeaks, getPeaks, onPeaks } from '../audio/peaks.ts';
import { Canvas, drag, useWheel } from '../components/canvas.tsx';
import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
import { fail, useUI } from '../stores/ui.ts';
import './en.ts';
import { fmtTime, niceStep } from './scale.ts';
import { FFT } from './Spectrum.tsx';
import { playRange, previewDisplay, rangeBody, useEdit, useTarget, type Target } from './target.ts';

const SR = 48000, KEYS = 40, WAVE = 34;
// 暗→明で単調に明るくなる配色(0..255)
const STOPS = [[16, 18, 24], [45, 40, 95], [120, 50, 130], [205, 80, 105], [245, 160, 80], [252, 245, 190]];
export const colorAt = (v: number) => { const p = Math.min(4.9999, v / 255 * 5), i = Math.floor(p), k = p - i; return STOPS[i].map((c, j) => Math.round(c + (STOPS[i + 1][j] - c) * k)); };
const LUT = Array.from({ length: 256 }, (_, i) => colorAt(i));
interface Img { cv: HTMLCanvasElement; raw: Uint8Array; w: number; h: number; a: number; b: number; lo: number; hi: number; log: boolean; min: number; max: number }

export function Spectrogram() { const T = useT(), x = useTarget(); return x ? <View key={x.key} x={x} /> : <div className="flex-1 grid place-items-center text-dim">{T('オーディオクリップ、またはメディアの素材を選ぶと解析できます')}</div>; }
function View({ x }: { x: Target }) {
  const T = useT(), nn = { doremi: useUI(s => s.doremi), flat: useUI(s => s.flat) }, reference = useUI(s => s.reference), rev = useProject(s => s.doc!.clips[x.id]), { view, sel } = useEdit(), V = view ?? [0, x.len] as [number, number], [size, setSize] = useState(4096), [log, setLog] = useState(true), [hz, setHz] = useState<[number, number]>([40, 16000]), [img, setImg] = useState<Img | null>(null), [busy, setBusy] = useState(false), [pk, bump] = useState(0), ref = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), mouse = useRef<[number, number] | null>(null), job = useRef(0);
  const setView = (a: number, b: number) => { const n = Math.min(x.len, Math.max(1024, b - a)); a = Math.min(x.len - n, Math.max(0, a)); useEdit.setState({ view: [a, a + n] }); };
  useEffect(() => onPeaks(() => bump(n => n + 1)), []);
  useEffect(() => {
    const n = ++job.current, h = setTimeout(async () => {
      const c = ref.current; if (!c) return; setBusy(true);
      try {
        const r = await api.post('/analysis/spectrogram', { ...rangeBody(x, V[0], V[1]), fft_size: size, width: Math.min(1600, Math.max(64, c.clientWidth - KEYS)), height: Math.min(512, Math.max(64, c.clientHeight - WAVE)), scale: log ? 'log' : 'linear', min_hz: hz[0], max_hz: hz[1] }); if (n !== job.current) return;
        const raw = Uint8Array.from(atob(r.data), q => q.charCodeAt(0)), cv = document.createElement('canvas'); cv.width = r.width; cv.height = r.height; const g = cv.getContext('2d')!, d = g.createImageData(r.width, r.height); for (let i = 0; i < raw.length; i++) { const q = LUT[raw[i]]; d.data.set([q[0], q[1], q[2], 255], i * 4); } g.putImageData(d, 0, 0);
        setImg({ cv, raw, w: r.width, h: r.height, a: r.start_sec * SR, b: r.end_sec * SR, lo: r.min_hz, hi: r.max_hz, log, min: r.min_db, max: r.max_db });
      } catch (e) { if (n === job.current) fail(e); } finally { if (n === job.current) setBusy(false); }
    }, 200); return () => clearTimeout(h);
  }, [V[0], V[1], size, log, hz[0], hz[1], rev, x.media.id]);
  const W = () => (ref.current?.clientWidth ?? 100) - KEYS;
  useWheel(box, e => { const u = e.clientX - ref.current!.getBoundingClientRect().left - KEYS, at = V[0] + u / W() * (V[1] - V[0]); if (e.ctrlKey) { const k = e.deltaY > 0 ? 1.25 : .8; setView(at - (at - V[0]) * k, at + (V[1] - at) * k); } else { const d = (V[1] - V[0]) * (e.deltaX || e.deltaY) / 1000; setView(V[0] + d, V[1] + d); } });
  const draw = (g: CanvasRenderingContext2D, w: number, h: number) => {
    const H = h - WAVE, iw = w - KEYS, X = (f: number) => KEYS + (f - V[0]) / (V[1] - V[0]) * iw, lo = hz[0], hi = hz[1], Y = (f: number) => WAVE + H * (1 - (log ? Math.log(f / lo) / Math.log(hi / lo) : (f - lo) / (hi - lo))), F = (y: number) => { const q = 1 - (y - WAVE) / H; return log ? lo * (hi / lo) ** q : lo + (hi - lo) * q; };
    g.save(); g.beginPath(); g.rect(KEYS, 0, iw, h); g.clip(); if (img && img.log === log && img.lo === lo && img.hi === hi) { g.imageSmoothingEnabled = false; g.drawImage(img.cv, X(img.a), WAVE, X(img.b) - X(img.a), H); }
    const p = getPeaks(x.media.id); g.fillStyle = '#7FF5E6'; if (p) drawPeaks(g, p, x.map.offset, x.map.offset + x.map.length, X(0), 0, X(x.len) - X(0), WAVE - 2, { gain: 10 ** ((x.clip?.gain_db ?? 0) / 20), reverse: x.map.reverse, clipX0: KEYS, clipX1: w });
    if (sel) { g.fillStyle = 'rgba(0,255,225,.18)'; g.fillRect(X(sel[0]), 0, X(sel[1]) - X(sel[0]), h); } g.font = '10px sans-serif'; g.fillStyle = '#EBF0F2'; const step = niceStep((V[1] - V[0]) / SR / (iw / 90)); for (let s = Math.ceil(V[0] / SR / step) * step; s * SR < V[1]; s += step) { g.globalAlpha = .5; g.fillRect(X(s * SR), h - 5, 1, 5); g.globalAlpha = 1; g.fillText(fmtTime(s), X(s * SR) + 3, h - 2); }
    const q = previewDisplay(x); if (q >= 0) { g.fillStyle = '#66BB6A'; g.fillRect(X(q), 0, 1.5, h); } g.restore();
    g.fillStyle = '#2B162B'; g.fillRect(0, 0, KEYS, h);
    if (log) { const ma = Math.ceil(freqToMidi(lo, reference)), mb = Math.floor(freqToMidi(hi, reference)); for (let m = ma; m <= mb; m++) { const a = Math.max(WAVE, Y(Math.min(hi, midiToFreq(m + .5, reference)))), b = Math.min(h, Y(Math.max(lo, midiToFreq(m - .5, reference)))); g.fillStyle = isBlack(m) ? '#221223' : '#D6C9D6'; g.fillRect(24, a, KEYS - 25, Math.max(.5, b - a - .4)); if (m % 12 === 0) { g.fillStyle = '#B8A6BC'; g.fillText(noteName(m, nn), 1, (a + b) / 2 + 3); } } }
    else { g.fillStyle = '#B8A6BC'; const st = niceStep((hi - lo) / 8); for (let f = Math.ceil(lo / st) * st; f < hi; f += st) g.fillText(f >= 1000 ? f / 1000 + 'k' : f + '', 2, Y(f) + 3); }
    const m = mouse.current; if (m && m[0] > KEYS && m[1] > WAVE) { const f = F(m[1]), ts = V[0] + (m[0] - KEYS) / iw * (V[1] - V[0]); let d = ''; if (img && ts >= img.a && ts < img.b) { const c = Math.floor((ts - img.a) / (img.b - img.a) * img.w), r = Math.min(img.h - 1, Math.floor((m[1] - WAVE) / H * img.h)); const v = img.raw[r * img.w + c]; d = v ? (img.min + v / 255 * (img.max - img.min)).toFixed(0) + ' dBFS' : `<${img.min} dBFS`; } const txt = `${fmtTime(ts / SR)}  ${f.toFixed(f < 1000 ? 1 : 0)} Hz  ${noteName(freqToMidi(f, reference), nn)}  ${d}`, tw = g.measureText(txt).width + 10, u = Math.min(w - tw, m[0] + 10), v = Math.max(WAVE, m[1] - 20); g.fillStyle = 'rgba(235,240,242,.4)'; g.fillRect(KEYS, m[1], iw, 1); g.fillRect(m[0], WAVE, 1, H); g.fillStyle = '#3D2340'; g.fillRect(u, v, tw, 16); g.fillStyle = '#EBF0F2'; g.fillText(txt, u + 5, v + 11); }
  };
  return <div ref={box} className="flex-1 min-h-0 flex flex-col"><div className="flex flex-wrap items-center gap-1 p-1"><b className="font-semibold truncate max-w-[200px]">{x.name}</b><label className="flex items-center gap-1"><span className="lbl">FFT</span><select value={size} onChange={e => setSize(+e.target.value)}>{FFT.map(f => <option key={f}>{f}</option>)}</select></label><button className="btn" onClick={() => setLog(!log)}>{log ? T('対数') : T('リニア')}</button><select aria-label={T('周波数の範囲')} value={hz.join()} onChange={e => setHz(e.target.value.split(',').map(Number) as [number, number])}><option value="40,16000">40 Hz – 16 kHz</option><option value="20,22000">20 Hz – 22 kHz</option><option value="60,2000">60 Hz – 2 kHz</option><option value="1000,20000">1 – 20 kHz</option></select><button className="btn" onClick={() => audio.previewPos >= 0 ? audio.stopPreview() : void playRange(x, ...(sel ?? V))}>▶ {T('試聴')}</button><button className="btn" onClick={() => useEdit.setState({ view: null })}>{T('全体')}</button><button className="btn" disabled={!sel} onClick={() => sel && setView(...sel)}>{T('範囲')}</button>{busy && <span className="text-dim">{T('解析中…')}</span>}</div>
    <div className="flex-1 min-h-0 bg-app"><Canvas canvasRef={ref} className="cursor-crosshair touch-none" aria-label={T('スペクトログラム')} draw={draw} keyOf={() => `${mouse.current}|${audio.previewPos}|${pk}`} onPointerMove={e => { mouse.current = [e.nativeEvent.offsetX, e.nativeEvent.offsetY]; }} onPointerLeave={() => { mouse.current = null; }}
      onPointerDown={e => { if (e.button) return; const u = e.nativeEvent.offsetX - KEYS, f = (p: number) => Math.round(Math.min(x.len, Math.max(0, V[0] + p / W() * (V[1] - V[0])))); if (u < 0) return; drag(e, dx => { if (Math.abs(dx) > 2) useEdit.setState({ sel: [f(Math.min(u, u + dx)), f(Math.max(u, u + dx))] }); }, dx => { if (Math.abs(dx) <= 2) useEdit.setState({ sel: null, cursor: f(u) }); }); }} /></div></div>;
}
