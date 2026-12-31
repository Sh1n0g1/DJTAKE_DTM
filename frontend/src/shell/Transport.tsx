import { barPosition } from '@engine';
import { useEffect, useReducer, useRef } from 'react';
import { audio } from '../audio/engine.ts';
import { Canvas } from '../components/canvas.tsx';
import { Num } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec, masterId, tempo, useProject } from '../stores/project.ts';
import { setUI, useUI } from '../stores/ui.ts';
import { formatBar, formatTime, playStop, step, stopAll, toStart } from './actions.ts';
import { recorder, useRec } from './recorder.ts';
import { Spinner } from '../components/Spinner.tsx';

export const useAudioState = () => { const [, f] = useReducer((x: number) => x + 1, 0); useEffect(() => { const a = audio.on('state', f), b = audio.on('assets', f); return () => { a(); b(); }; }, []); };
const Ico = ({ d, fill = true }: { d: string; fill?: boolean }) => <svg width="14" height="14" viewBox="0 0 16 16" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.6"><path d={d} /></svg>;
export const meterX = (g: number) => Math.min(1, Math.max(0, (20 * Math.log10(Math.max(g, 1e-6)) + 60) / 66));

/** トランスポートのボタン */
const B = (p: { n: string; tour?: string; on?: boolean; k?: string; f: () => void; d: string; line?: boolean; c?: string; dis?: boolean }) => { const t = useT(); return <button className={`btn !px-2 !h-7 ${p.on ? 'on' : ''} ${p.c ?? ''}`} disabled={p.dis} data-tour={p.tour && 'tp:' + p.tour} aria-label={t(p.n)} aria-pressed={p.on} title={t(p.n) + (p.k ? ` (${p.k})` : '')} onClick={p.f}><Ico d={p.d} fill={!p.line} /></button>; }
export function Transport() {
  const t = useT(), doc = useProject(s => s.doc)!, rec = useRec(s => s.state), pend = useRec(s => s.pending), online = useProject(s => s.connected), { metronome, countIn } = useUI(); useAudioState();
  const bar = useRef<HTMLSpanElement>(null), time = useRef<HTMLSpanElement>(null), bpm = doc.tempo_map[0].bpm, sig = doc.time_signatures[0], mid = masterId(doc), on = audio.playing;
  useEffect(() => { let id = 0, last = -1; const f = () => { const k = audio.tick(); if (k !== last && bar.current && time.current) { last = k; bar.current.textContent = audio.counting ? '−' : formatBar(useProject.getState().doc!, k); time.current.textContent = formatTime(tempo().toSec(k)); } id = requestAnimationFrame(f); }; id = requestAnimationFrame(f); return () => cancelAnimationFrame(id); }, []);
  return <div className="h-10 shrink-0 bg-bar border-y border-line flex items-center gap-3 px-2 overflow-x-auto overflow-y-hidden">
    <div className="flex gap-0.5">
      <B n="先頭に戻る" k="Enter" f={toStart} d="M3 3h2v10H3zM13 3v10L6 8z" /><B n="1小節戻る" f={() => step(-1)} d="M8 3v10L1 8zM15 3v10L8 8z" />
      <B n="再生" tour="play" k="Space" on={on && rec === 'idle'} c={on ? '!text-play' : ''} f={() => { if (!on) playStop(); }} d="M4 2.5v11l9-5.5z" /><B n="一時停止" f={() => { if (on) playStop(); }} dis={!on} d="M4 3h3v10H4zM9 3h3v10H9z" />
      <B n="停止" tour="stop" f={stopAll} d="M3.5 3.5h9v9h-9z" /><B n="1小節進む" f={() => step(1)} d="M1 3v10l7-5zM8 3v10l7-5z" />
      <B tour="record" n={rec === 'idle' ? '録音' : '録音を停止'} k="R" on={rec !== 'idle'} c="!text-rec" dis={rec === 'saving' || rec === 'starting' && !on} f={() => void (rec === 'idle' ? recorder.start() : recorder.stop())} d="M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3z" />
      <B n="ループ" tour="loop" on={doc.loop.enabled} line f={() => { const l = doc.loop; void exec(cmd('set_loop', l.end > l.start ? { enabled: !l.enabled } : { enabled: true, start: 0, end: 3840 * 4 })); }} d="M5 4h6a3 3 0 0 1 0 8H5a3 3 0 0 1 0-8M9 2l2 2-2 2" />
      <B n="メトロノーム" on={metronome} line f={() => { setUI({ metronome: !metronome }); audio.metronome(!metronome); }} d="M6 2h4l3 12H3zM8 11l5-7" />
      <select className="!h-7" title={t('録音前のカウントイン')} aria-label={t('カウントイン')} value={countIn} onChange={e => setUI({ countIn: +e.target.value })}>{[0, 1, 2].map(n => <option key={n} value={n}>{n ? t('{n}小節', { n }) : t('即時')}</option>)}</select>
    </div>
    <div className="num bg-app rounded px-3 h-7 flex items-center gap-4 text-[15px]" data-testid="position"><span ref={bar} className="w-[92px]" title={t('小節.拍.Tick')} /><span ref={time} className="w-[112px] text-dim text-[13px]" title={t('時:分:秒.ミリ秒')} /></div>
    <Num label="BPM" className="w-[92px]" value={bpm} min={3} max={400} digits={3} unit="BPM" onChange={v => void exec(cmd('set_tempo', { bpm: v }), 'BPM')} />
    <span className="flex items-center gap-1"><Num label={t('拍子(分子)')} className="w-8" digits={0} min={1} max={32} value={sig.num} onChange={v => void exec(cmd('set_time_signature', { numerator: Math.round(v), denominator: sig.den }))} />/<select aria-label={t('拍子(分母)')} value={sig.den} onChange={e => void exec(cmd('set_time_signature', { numerator: sig.num, denominator: +e.target.value }))}>{[1, 2, 4, 8, 16, 32].map(n => <option key={n}>{n}</option>)}</select></span>
    <span className="num text-dim whitespace-nowrap">{barPosition(doc.time_signatures, 0).num && `${doc.key} ${doc.scale}`}</span>
    <div className="flex-1" />
    {audio.loading > 0 && <span className="text-dim whitespace-nowrap inline-flex items-center gap-1.5"><Spinner size={12} />{t('素材を読み込み中 {n}', { n: audio.loading })}</span>}
    {rec === 'saving' && <span className="text-warn whitespace-nowrap">{t('録音を保存中…')}{pend > 0 && ` (${pend})`}</span>}
    {!online && <span className="text-rec whitespace-nowrap">{t('サーバーと切断。再接続中…')}</span>}
    {!audio.enabled && <button className="btn !text-warn" onClick={() => void audio.enable()}>{t('音声を有効にする')}</button>}
    <div className="w-[150px] h-6 shrink-0" data-tour="tp:meter" title={t('マスターレベル(-60〜+6 dBFS)。赤はクリップ、クリックで解除')} onClick={() => { audio.clipped.delete(mid); audio.peakHold[mid] = 0; }}><Canvas data-testid="master-meter" keyOf={() => `${audio.meters[mid]?.join()}|${audio.clipped.has(mid)}`} draw={(g, w, h) => {
      const m = audio.meters[mid] ?? [0, 0, 0, 0], W = w - 8, z = meterX(1);
      for (let c = 0; c < 2; c++) { const y = 3 + c * (h - 6) / 2, hh = (h - 6) / 2 - 1; g.fillStyle = '#1A0D1B'; g.fillRect(0, y, W, hh); const p = meterX(m[c]); g.fillStyle = '#66BB6A'; g.fillRect(0, y, W * Math.min(p, meterX(.5)), hh); if (p > meterX(.5)) { g.fillStyle = '#E8B04B'; g.fillRect(W * meterX(.5), y, W * (Math.min(p, z) - meterX(.5)), hh); } if (p > z) { g.fillStyle = '#EF5350'; g.fillRect(W * z, y, W * (p - z), hh); } g.fillStyle = 'rgba(235,240,242,.55)'; g.fillRect(W * meterX(m[2 + c]) - 1, y, 2, hh); }
      g.fillStyle = audio.clipped.has(mid) ? '#EF5350' : '#50324F'; g.fillRect(w - 6, 3, 6, h - 6);
    }} /></div>
  </div>;
}
