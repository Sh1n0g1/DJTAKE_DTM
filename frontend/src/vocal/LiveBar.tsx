/** 声の今の状態。毎フレームの値はReactを通さず、Canvasと文字の要素に直接書く。 */
import { freqToMidi, noteName } from '@engine';
import { useEffect, useRef } from 'react';
import { audio } from '../audio/engine.ts';
import { Canvas } from '../components/canvas.tsx';
import { useT } from '../i18n.ts';
import { useRec } from '../shell/recorder.ts';
import { meterX, useAudioState } from '../shell/Transport.tsx';
import { doc } from '../stores/project.ts';
import { ui } from '../stores/ui.ts';
import { aim, centsOff, scaleName } from './live.ts';
import { findFx } from './knobs.ts';
import { OPTIONS } from './names.ts';
import type { Target } from './store.ts';

/** 画面が見えている間、msごとに呼ぶ。再描画は起こさない */
export function useFrame(f: () => void, ms = 60) { const r = useRef(f); r.current = f; useEffect(() => { let id = 0, last = 0; const go = (t: number) => { if (t - last >= ms) { last = t; r.current(); } id = requestAnimationFrame(go); }; id = requestAnimationFrame(go); return () => cancelAnimationFrame(id); }, [ms]); }
const put = (e: HTMLElement | null, s: string) => { if (e && e.textContent !== s) e.textContent = s; };
const SPAN = 150;
/** 直近の音程と目標。画面を開き直しても続きから描けるよう、部品の外に置く */
const past = { m: new Float32Array(SPAN).fill(NaN), to: new Float32Array(SPAN).fill(NaN), i: 0, n: 0 };

function Meter({ get, clip, onReset, label, tour }: { get: () => [number, number]; clip: () => boolean; onReset: () => void; label: string; tour?: string }) {
  const t = useT(), lamp = useRef<HTMLButtonElement>(null); useFrame(() => { const b = lamp.current; if (!b) return; const on = clip(); put(b, on ? t('割れ') : 'OK'); b.style.color = on ? '#EF5350' : ''; b.setAttribute('aria-label', `${label}: ${on ? t('音が割れました。押すと消えます') : t('割れていません')}`); }, 120);
  return <div className="flex items-center gap-1 h-4" data-tour={tour}><span className="lbl w-7 shrink-0">{label}</span><span className="flex-1 h-2.5 min-w-[60px]"><Canvas keyOf={() => get().join()} draw={(g, w, h) => {
    const m = get(), z = meterX(1), y = meterX(.5); g.fillStyle = '#1A0D1B'; g.fillRect(0, 0, w, h);
    for (let c = 0; c < 2; c++) { const p = meterX(m[c]), a = c * h / 2, k = h / 2 - .5; g.fillStyle = '#66BB6A'; g.fillRect(0, a, w * Math.min(p, y), k); if (p > y) { g.fillStyle = '#E8B04B'; g.fillRect(w * y, a, w * (Math.min(p, z) - y), k); } if (p > z) { g.fillStyle = '#EF5350'; g.fillRect(w * z, a, w * (p - z), k); } }
  }} /></span><button ref={lamp} className="num text-[10px] w-7 text-dim shrink-0" onClick={onReset} title={t('音割れの表示。押すと消えます')}>OK</button></div>;
}
let inClip = false;
export function LiveBar({ x }: { x: Target }) {
  const t = useT(), rec = useRec(s => s.state), id = x.trackId, open = audio.inputOpen; useAudioState();
  const monitor = doc().tracks[id]?.monitor, src = open && (rec !== 'idle' || monitor || audio.dryMonitor || !audio.playing) ? 'input' : 'track';
  useEffect(() => { audio.tap({ track: id, source: src }); }, [id, src]); useEffect(() => () => audio.tap(null), []);
  const name = useRef<HTMLSpanElement>(null), hz = useRef<HTMLSpanElement>(null), to = useRef<HTMLSpanElement>(null), off = useRef<HTMLSpanElement>(null), late = useRef<HTMLSpanElement>(null), prev = useRef<number | null>(null), X = useRef(x); X.current = x;
  const tune = findFx(x.effects, 'vocal_tune')?.[1] ?? null, sc = scaleName(doc(), tune?.params ?? null);
  useFrame(() => {
    if (open && audio.inputPeak(true) >= .99) inClip = true; if (open && audio.inputPeak() >= .99) inClip = true;
    const f = audio.tapped?.hz ?? 0, n = { doremi: ui().doremi, flat: ui().flat }, a = aim(doc(), X.current.effects, f, audio.tick(), prev.current); prev.current = a.midi;
    past.m[past.i] = f > 0 ? freqToMidi(f) : NaN; past.to[past.i] = a.midi ?? NaN; past.i = (past.i + 1) % SPAN; past.n++;
    put(name.current, f > 0 ? noteName(freqToMidi(f), n) : '—'); put(hz.current, f > 0 ? `${f.toFixed(1)} Hz` : '— Hz'); put(to.current, a.midi === null ? '—' : noteName(a.midi, n));
    const c = f > 0 ? centsOff(f, a.midi) : null; put(off.current, c === null ? '— cent' : `${c > 0 ? '+' : ''}${c} cent`); if (off.current) off.current.style.color = c === null ? '' : Math.abs(c) <= 15 ? '#66BB6A' : Math.abs(c) <= 35 ? '#E8B04B' : '#EF5350';
    const d = audio.delays, all = [d.input, d.base, d.output, audio.dryMonitor ? 0 : d.total], sum = all.reduce((p: number, v) => p + (v ?? 0), 0); put(late.current, audio.enabled ? `${(sum * 1000).toFixed(0)} ms${all.includes(null) ? ` + ${t('不明')}` : ''}` : '—');
  });
  return <div className="grid gap-x-3 gap-y-1 p-1.5 bg-app/40 border-b border-line grid-cols-[repeat(auto-fit,minmax(150px,1fr))] shrink-0" data-tour="vocal-level" data-testid="vocal-live">
    <div className="flex flex-col gap-0.5 min-w-0">
      <div className="h-8 bg-app rounded-[2px] relative" title={t('入力の波形')}><Canvas aria-label={t('入力の波形')} keyOf={() => open ? Math.floor(performance.now() / 40) : 0} draw={(g, w, h) => { const v = open ? audio.inputWave() : null; g.strokeStyle = v ? '#00FFE1' : '#50324F'; g.beginPath(); if (!v) { g.moveTo(0, h / 2); g.lineTo(w, h / 2); } else for (let i = 0; i < w; i++) { const y = h / 2 - Math.max(-1, Math.min(1, v[Math.floor(i / w * v.length)])) * (h / 2 - 1); i ? g.lineTo(i, y) : g.moveTo(i, y); } g.stroke(); }} />{!open && <span className="lbl absolute inset-0 grid place-items-center">{t('マイクはオフです')}</span>}</div>
      <Meter label={t('入力')} get={() => { const p = open ? audio.inputPeak() : 0; return [p, p]; }} clip={() => inClip} onReset={() => { inClip = false; }} />
      <Meter label={t('出力')} get={() => { const m = audio.meters[id]; return m ? [m[0], m[1]] : [0, 0]; }} clip={() => audio.clipped.has(id)} onReset={() => { audio.clipped.delete(id); audio.peakHold[id] = 0; }} />
    </div>
    <div className="grid grid-cols-[auto_1fr] gap-x-2 items-baseline content-start min-w-0" data-tour="vocal-pitch-now">
      <span className="lbl">{t('いまの音程')}</span><span className="flex items-baseline gap-2 min-w-0 whitespace-nowrap"><span ref={name} className="num text-[18px] leading-5 font-semibold w-11" data-testid="vocal-note">—</span><span ref={hz} className="num text-dim text-[11px]">— Hz</span></span>
      <span className="lbl">{t('目標')}</span><span className="flex items-baseline gap-2 whitespace-nowrap"><span ref={to} className="num w-11" data-testid="vocal-aim" title={t('ボーカル音程補正が目指す音。補正が無い時と、声が無い時は「—」')}>—</span><span ref={off} className="num text-[11px]" title={t('目標とのずれ。目標が無い時は、一番近い半音とのずれ')}>— cent</span></span>
      <span className="lbl">{t('キー')}</span><span className="truncate">{[sc.key, t(OPTIONS[sc.scale] ?? sc.scale)].filter(Boolean).join(' ')}{!tune && <span className="lbl"> ({t('補正なし')})</span>}</span>
      <span className="lbl">{t('遅延')}</span><span ref={late} className="num text-[11px] truncate" title={t('マイクに入ってから、加工した声が聞こえるまで。内訳は「録音」のパネルにあります')}>—</span>
    </div>
    <div className="h-[72px] bg-app rounded-[2px] relative min-w-0"><Canvas aria-label={t('音程の動き')} keyOf={() => past.n} draw={(g, w, h) => {
      const v = [...past.m, ...past.to].filter(Number.isFinite); let lo = v.length ? Math.min(...v) - 1.5 : 57, hi = v.length ? Math.max(...v) + 1.5 : 69; if (hi - lo < 7) { const c = (lo + hi) / 2; lo = c - 3.5; hi = c + 3.5; } const y = (m: number) => h - (m - lo) / (hi - lo) * h;
      g.font = '9px sans-serif'; g.lineWidth = 1; for (let m = Math.ceil(lo); m <= hi; m++) { g.strokeStyle = m % 12 ? '#221223' : '#50324F'; g.beginPath(); g.moveTo(0, y(m)); g.lineTo(w, y(m)); g.stroke(); if (m % 12 === 0 || hi - lo < 9 && m % 2 === 0) { g.fillStyle = '#B8A6BC'; g.fillText(noteName(m), 2, y(m) - 1); } }
      const line = (a: Float32Array, c: string, dash: number[], wd: number) => { g.strokeStyle = c; g.lineWidth = wd; g.setLineDash(dash); g.beginPath(); let up = true; for (let i = 0; i < SPAN; i++) { const m = a[(past.i + i) % SPAN]; if (!Number.isFinite(m)) { up = true; continue; } const px = i / (SPAN - 1) * w; if (up) g.moveTo(px, y(m)); else g.lineTo(px, y(m)); up = false; } g.stroke(); g.setLineDash([]); };
      line(past.to, '#EBF0F2', [4, 3], 1); line(past.m, '#00FFE1', [], 1.75);
    }} /><span className="absolute right-1 top-0 text-[10px]"><span className="text-accent">━ {t('声')}</span> <span>┅ {t('目標')}</span></span></div>
  </div>;
}
/** モニターの遅延の内訳 */
export function Delays() {
  const t = useT(), box = useRef<HTMLDListElement>(null); useAudioState();
  useFrame(() => { const el = box.current; if (!el) return; const d = audio.delays, dry = audio.dryMonitor, ms = (v: number | null) => v === null ? t('不明') : `${(v * 1000).toFixed(1)} ms`, fx = dry ? 0 : d.fx, rest = dry ? 0 : d.total === null || d.fx === null ? null : Math.max(0, d.total - d.fx); [d.input, d.base, d.output, fx, rest].forEach((v, i) => put(el.querySelector(`[data-v="${i}"]`), audio.enabled ? ms(v) : '—')); }, 400);
  return <div className="flex flex-col gap-1" data-tour="vocal-latency"><dl ref={box} className="grid grid-cols-[1fr_auto] gap-x-3">{[['入力(マイク)', 'マイクを開くと分かります。ブラウザが教えない機器では「不明」です'], ['ブラウザの処理', ''], ['出力(スピーカー・ヘッドホン)', '音を鳴らし始めるまで、または教えないブラウザでは「不明」です'], ['エフェクト', '加工前の声で聴く時は0です'], ['ほかのトラックとの位置合わせ', '一番遅いトラックに、全ての音をそろえるための遅れ']].map(([n, tip], i) => <div key={i} className="contents" title={tip && t(tip)}><dt className="lbl">{t(n)}</dt><dd data-v={i} className="num text-right">—</dd></div>)}</dl></div>;
}
