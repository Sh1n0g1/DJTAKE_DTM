import { noteName, spec, type Params, type ParamValue, type Zone } from '@engine';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import type { PitchResult } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { drawPeaks, getPeaks, onPeaks } from '../audio/peaks.ts';
import { Canvas, drag, useWheel } from '../components/canvas.tsx';
import { Num, Text } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec, useProject } from '../stores/project.ts';
import { run, setUI, useUI } from '../stores/ui.ts';
import './en.ts';
import { PackPanel, SynthPanel } from './PackPanel.tsx';
import { createSampler, dropZone, MEDIA, MediaPick, ParamGroup, PresetBar, readDrop, tellPitch, type MediaDrop } from './shared.tsx';
import { mmss, parseNote, tickStep } from './util.ts';

type Mark = 'start' | 'end' | 'loop_start' | 'loop_end';
function ZoneWave({ z, commit }: { z: Zone; commit: (p: Partial<Record<Mark, number>>) => void }) {
  const t = useT(), ref = useRef<HTMLCanvasElement>(null), pk = getPeaks(z.media_id), total = pk?.frames ?? z.end, [, force] = useState(0), [ov, setOv] = useState<Partial<Record<Mark, number>>>({}), [view, setView] = useState<[number, number]>([0, 0]), loop = z.loop_mode !== 'off', cur = { ...z, ...ov };
  useEffect(() => onPeaks(() => force(n => n + 1)), []);
  const fit = () => { const m = Math.max(480, (z.end - z.start) * .08); setView([Math.max(0, z.start - m), Math.min(total, z.end + m)]); };
  useEffect(fit, [z.media_id, total]);
  const [a, b] = view[1] > view[0] ? view : [0, total], fpp = () => (b - a) / (ref.current?.clientWidth || 1), xOf = (f: number) => (f - a) / fpp();
  useWheel(ref, e => { const r = ref.current!.getBoundingClientRect(), f = a + (e.clientX - r.left) * fpp(); if (e.ctrlKey || e.metaKey || !e.shiftKey) { const k = e.deltaY < 0 ? .8 : 1.25, w = Math.min(total, Math.max(200, (b - a) * k)), s = Math.min(Math.max(0, f - (f - a) * w / (b - a)), total - w); setView([s, s + w]); } else { const d = Math.min(Math.max(-a, (e.deltaY || e.deltaX) * fpp()), total - b); setView([a + d, b + d]); } });
  const hit = (e: React.PointerEvent): Mark | null => { const r = ref.current!.getBoundingClientRect(), x = e.clientX - r.left, low = e.clientY - r.top > r.height / 2; let best: Mark | null = null, d = 7; for (const m of (loop ? ['start', 'end', 'loop_start', 'loop_end'] : ['start', 'end']) as Mark[]) { const q = Math.abs(xOf(cur[m]) - x) + (m.startsWith('loop') === low ? 0 : 3); if (q < d) { d = q; best = m; } } return best; };
  const down = (e: React.PointerEvent) => {
    if (e.button) return; const m = hit(e);
    if (!m) { const f = a + (e.clientX - ref.current!.getBoundingClientRect().left) * fpp(); if (f < z.end) void run(audio.preview(z.media_id, Math.round(Math.max(z.start, f)), z.end, { gainDb: z.gain })); return; }
    const p0 = cur[m], k = fpp(); let v = p0; const lim = m === 'start' ? [0, z.end - 48] : m === 'end' ? [z.start + 48, total] : m === 'loop_start' ? [z.start, z.loop_end - 16] : [z.loop_start + 16, z.end];
    drag(e, dx => { v = Math.round(Math.min(lim[1], Math.max(lim[0], p0 + dx * k))); setOv({ [m]: v }); }, () => { setOv({}); if (v !== p0) commit({ [m]: v }); });
  };
  return <Canvas canvasRef={ref} className="bg-app rounded cursor-crosshair touch-none" title={t('端をドラッグで範囲、クリックで試聴、ホイールで拡大、Shift+ホイールで移動')} data-testid="zone-wave" onPointerDown={down} onDoubleClick={fit} keyOf={() => audio.previewPos}
    draw={(g, w, h) => {
      const X = (f: number) => (f - a) / (b - a) * w; g.fillStyle = '#391F3A'; g.fillRect(X(cur.start), 0, X(cur.end) - X(cur.start), h);
      if (loop) { g.fillStyle = 'rgba(102,187,106,.16)'; g.fillRect(X(cur.loop_start), h / 2, X(cur.loop_end) - X(cur.loop_start), h / 2); }
      if (pk) { g.fillStyle = '#00FFE1'; drawPeaks(g, pk, a, b, 0, 0, w, h - 12, { split: true }); } else { g.fillStyle = '#B8A6BC'; g.fillText(t('波形を読み込んでいます…'), 8, 16); }
      g.fillStyle = 'rgba(26,13,27,.62)'; g.fillRect(0, 0, X(cur.start), h); g.fillRect(X(cur.end), 0, w, h);
      g.font = '10px Consolas'; g.fillStyle = '#B8A6BC'; const st = tickStep((b - a) / 48000 / w); for (let s = Math.ceil(a / 48000 / st) * st; s < b / 48000; s += st) { g.fillRect(X(s * 48000), h - 12, 1, 4); g.fillText(mmss(s), X(s * 48000) + 3, h - 2); }
      const L = (f: number, c: string, n: string, low: boolean) => { g.fillStyle = c; g.fillRect(X(f) - .5, 0, 1.5, h); g.fillRect(X(f) - 7, low ? h - 24 : 0, 14, 12); g.fillStyle = '#1A0D1B'; g.textAlign = 'center'; g.fillText(n, X(f), (low ? h - 24 : 0) + 9); g.textAlign = 'left'; };
      if (loop) { L(cur.loop_start, '#66BB6A', '[', true); L(cur.loop_end, '#66BB6A', ']', true); } L(cur.start, '#E8B04B', 'S', false); L(cur.end, '#E8B04B', 'E', false);
      if (audio.previewPos >= 0) { g.fillStyle = '#fff'; g.fillRect(X(audio.previewPos), 0, 1, h); }
    }} />;
}
/** 音名でも番号でも入力できる欄 */
export function NoteInput({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const { doremi, flat } = useUI(), v = Math.round(value);
  return <label className="flex flex-col gap-0.5 w-[62px]"><span className="lbl truncate">{label}</span><span className="flex items-center gap-0.5"><Text label={label} className="w-10 num text-center !px-0.5" value={noteName(v, { doremi: false, flat })} onChange={s => { const n = parseNote(s); if (n !== null) onChange(n); }} /><span className="flex flex-col"><button className="h-3 leading-3 text-dim hover:text-ink" aria-label={label + ' +1'} onClick={() => onChange(Math.min(127, v + 1))}>▴</button><button className="h-3 leading-3 text-dim hover:text-ink" aria-label={label + ' -1'} onClick={() => onChange(Math.max(0, v - 1))}>▾</button></span></span>{doremi && <span className="text-[10px] text-dim">{noteName(v, { doremi, flat })}</span>}</label>;
}
function KeyMap({ zones, sel, onSel }: { zones: [string, Zone][]; sel: string | null; onSel: (i: string) => void }) {
  const t = useT();
  return <svg viewBox="0 0 128 32" preserveAspectRatio="none" className="w-full h-14 bg-app rounded shrink-0" role="img" aria-label={t('キーとベロシティの割り当て')}>{Array.from({ length: 11 }, (_, i) => <line key={i} x1={i * 12} x2={i * 12} y1={0} y2={32} stroke="#50324F" strokeWidth=".15" />)}
    {[...zones].sort(([a], [b]) => +(a === sel) - +(b === sel)).map(([i, z]) => <rect key={i} x={z.key_low} width={z.key_high - z.key_low + 1} y={32 - z.vel_high / 4} height={(z.vel_high - z.vel_low + 1) / 4} fill={i === sel ? '#00FFE1' : '#33495B'} fillOpacity={i === sel ? .75 : .45} stroke="#1A0D1B" strokeWidth=".15" className="cursor-pointer" onClick={() => onSel(i)}><title>{`${z.name ?? ''} ${noteName(z.key_low)}–${noteName(z.key_high)} / ${z.vel_low}–${z.vel_high}`}</title></rect>)}
    {zones.map(([i, z]) => <rect key={'r' + i} x={z.root_note} width="1" y="30" height="2" fill="#E8B04B" pointerEvents="none" />)}</svg>;
}
function Tune({ z, apply }: { z: Zone; apply: (p: Params) => void }) {
  const t = useT(), [r, set] = useState<PitchResult | null>(null), [busy, setBusy] = useState(false); useEffect(() => set(null), [z.media_id, z.start, z.end]);
  const go = async () => { setBusy(true); set(await run(api.post<PitchResult>('/analysis/pitch', { media_id: z.media_id, start_sec: z.start / 48000, end_sec: Math.min(z.end, z.start + 480000) / 48000, reference_frequency: useUI.getState().reference, include_curve: false })) ?? null); setBusy(false); };
  const use = (n: number, c: number) => { apply({ root_note: n, fine_tune: +(-c).toFixed(2) }); set(null); };
  return <div className="flex flex-col gap-1" data-tour="zone:tune"><button className="btn self-start" disabled={busy} onClick={go}>{busy ? t('解析中…') : t('音程を解析')}</button>{r && <div className="rounded bg-app p-1.5 flex flex-col gap-1" data-selectable>
    {r.status === 'ok' ? <div className="flex items-center gap-2"><b className="text-[15px]">{r.note}</b><span className="num">{r.frequency_hz!.toFixed(2)} Hz / {r.cents! > 0 ? '+' : ''}{r.cents!.toFixed(1)} cent</span><span className="lbl">{t('確度')} {(r.voiced_probability * 100).toFixed(0)}%</span><button className="btn primary" onClick={() => use(r.midi_note!, r.cents!)}>{t('適用')}</button></div> : <span className="text-warn">{t('音程を判定できません')}{r.reason ? `: ${r.reason}` : ''}。{t('ルート音を手動で指定してください')}</span>}
    {r.warnings.map(w => <span key={w} className="text-warn">{w}</span>)}{r.stable_segments.length > 1 && <div className="flex flex-wrap gap-1"><span className="lbl">{t('安定した区間')}</span>{r.stable_segments.slice(0, 6).map(s => <button key={s.start_sec} className="btn !h-5 num" title={`${s.start_sec.toFixed(2)}–${s.end_sec.toFixed(2)}s`} onClick={() => use(s.midi_note, s.cents)}>{s.note}</button>)}</div>}</div>}</div>;
}
const SP: [string, string[]][] = [['モード', ['mode', 'zone_select', 'drum_mode', 'mono', 'polyphony', 'portamento']], ['音量', ['attack', 'decay', 'sustain', 'release', 'velocity_sens', 'gain', 'pan']], ['フィルターと調律', ['lowpass', 'highpass', 'resonance', 'coarse_tune', 'fine_tune']]];
function Sampler({ id, sid }: { id: string; sid: string }) {
  const t = useT(), s = useProject(x => x.doc!.samplers[sid]), sel = useUI(x => x.zoneId), zones = Object.entries(s.zones), zid = sel && s.zones[sel] ? sel : zones[0]?.[0] ?? null, z = zid ? s.zones[zid] : null, zd = spec.sampler.zone;
  useEffect(() => { if (useUI.getState().samplerId !== sid || useUI.getState().zoneId !== zid) setUI({ samplerId: sid, zoneId: zid }); }, [sid, zid]);
  const zone = (p: Record<string, unknown>, label = 'ゾーンを編集') => void exec(cmd('update_zone', { sampler_id: sid, zone_id: zid, ...p }), label), zp = (k: string, v: ParamValue) => zone({ params: { [k]: v } }, `ゾーン: ${zd[k].label_ja}`);
  const add = async (m: MediaDrop) => { const r = await exec(cmd('add_zones', { sampler_id: sid, zones: [{ media_id: m.id, name: m.name, start: m.start ?? 0, end: m.end ?? 0 }] }), 'ゾーンを追加'); if (r) { setUI({ zoneId: r.results[0].zone_ids[0] }); tellPitch(r.results[0].detected?.[0]); } };
  const load = async (p: { name: string; data?: any }) => { const old = Object.entries(useProject.getState().doc!.tracks).some(([k, x]) => k !== id && x.sampler_id === sid) ? [] : [cmd('delete_sampler', { sampler_id: sid })]; await exec([cmd('create_sampler', { name: p.name, zones: p.data.zones, params: p.data.params }), cmd('update_track', { track_id: id, sampler_id: '$0.sampler_id' }), ...old], `プリセット: ${p.name}`); };
  const snap = () => ({ params: s.params, zones: zones.map(([, q]) => { const { media_id, start, end, loop_start, loop_end, root_note, name, ...params } = q; return { media_id, start, end, loop_start, loop_end, root_note, name, params }; }) });
  return <div className="flex-1 min-h-0 flex" {...dropZone([MEDIA], e => { const m = readDrop<MediaDrop>(e, MEDIA); if (m) void add(m); })}>
    <div className="w-[190px] shrink-0 border-r border-line p-1.5 flex flex-col gap-1.5 min-h-0"><Text label={t('サンプラー名')} value={s.name} onChange={v => void exec(cmd('update_sampler', { sampler_id: sid, name: v }), 'サンプラー名')} />
      <div className="flex-1 min-h-0 overflow-auto" role="listbox" aria-label={t('ゾーン')}>{zones.map(([i, q], n) => <div key={i} role="option" aria-selected={i === zid} className={`h-6 px-1.5 flex items-center gap-1 rounded-[3px] cursor-pointer ${i === zid ? 'bg-sel' : 'hover:bg-bar'}`} onClick={() => setUI({ zoneId: i })}><span className="lbl num w-4">{n + 1}</span><span className="flex-1 truncate">{q.name}</span><span className="num text-[10px] text-dim">{noteName(q.root_note)}</span></div>)}{!zones.length && <p className="lbl p-1">{t('素材をここへドロップすると音が割り当てられます')}</p>}</div>
      <button className="btn danger" disabled={!zid} onClick={() => void exec(cmd('remove_zone', { sampler_id: sid, zone_id: zid }), 'ゾーンを削除')}>{t('ゾーンを削除')}</button></div>
    <div className="flex-1 min-w-0 overflow-auto p-1.5 flex flex-col gap-1.5"><div className="flex items-center gap-2 flex-wrap"><PresetBar kind="sampler" current={s.name} snapshot={snap} onLoad={load} /><MediaPick label={t('ゾーンを追加')} onPick={add} /></div>
      {z && <><div className="h-[110px] shrink-0"><ZoneWave key={zid} z={z} commit={p => zone(p, 'サンプル範囲')} /></div>
        <div className="flex gap-3 flex-wrap items-start"><div className="flex gap-1 items-center"><button className="btn" onClick={() => run(audio.preview(z.media_id, z.start, z.end, { reverse: z.reverse, gainDb: z.gain }))}>▶ {t('原音')}</button><button className="btn" onClick={() => audio.stopPreview()}>■</button></div>
          {(['start', 'end', ...(z.loop_mode !== 'off' ? ['loop_start', 'loop_end'] : [])] as Mark[]).map(m => <label key={m} className="flex flex-col gap-0.5"><span className="lbl">{t({ start: '開始', end: '終了', loop_start: 'ループ始', loop_end: 'ループ終' }[m])}</span><Num className="w-20" label={m} value={z[m]} min={0} digits={0} step={48} onChange={v => zone({ [m]: Math.round(v) }, 'サンプル範囲')} /></label>)}
          <Tune z={z} apply={p => zone({ params: p }, 'ルート音を自動設定')} /></div>
        <div className="flex flex-wrap gap-1.5 items-start"><div data-tour="zone:root"><NoteInput label={t('ルート音')} value={z.root_note} onChange={n => zp('root_note', n)} /></div><NoteInput label={t('最低音')} value={z.key_low} onChange={n => zp('key_low', Math.min(n, z.key_high))} /><NoteInput label={t('最高音')} value={z.key_high} onChange={n => zp('key_high', Math.max(n, z.key_low))} />
          {(['vel_low', 'vel_high'] as const).map(k => <label key={k} className="flex flex-col gap-0.5 w-14"><span className="lbl truncate">{t(k === 'vel_low' ? '強さ 下限' : '強さ 上限')}</span><Num label={k} value={z[k]} min={k === 'vel_low' ? 1 : z.vel_low} max={k === 'vel_low' ? z.vel_high : 127} digits={0} onChange={v => zp(k, Math.round(v))} /></label>)}
          <ParamGroup defs={zd} keys={['coarse_tune', 'fine_tune', 'formant', 'gain', 'drive', 'pan', 'fade_in', 'fade_out', 'loop_mode', 'loop_crossfade', 'reverse', 'one_shot', 'key_track']} values={z as unknown as Params} onChange={zp} /></div>
        <KeyMap zones={zones} sel={zid} onSel={i => setUI({ zoneId: i })} /></>}
      <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-1.5">{SP.map(([n, k]) => <ParamGroup key={n} title={t(n)} defs={spec.sampler.params} keys={k} values={s.params} onLive={(p, v) => audio.live(id, 'inst:' + p, v)} onChange={(p, v) => void exec(cmd('update_sampler', { sampler_id: sid, params: { [p]: v } }), `${s.name}: ${spec.sampler.params[p].label_ja}`)} />)}</div>
      {s.params.mode === 'pitch_shift' && <p className="lbl">{t('長さを保つモードでは、初めて弾く音程の変換に少し時間がかかります。変換が済むまでは近い音程で鳴ります。')}</p>}</div></div>;
}
export function SamplerPanel() {
  const t = useT(), id = useUI(s => s.trackId), doc = useProject(s => s.doc)!, sel = id ? doc.tracks[id] : undefined, tid = sel?.type === 'midi' && sel.midi_out ? sel.midi_out : id, tr = tid ? doc.tracks[tid] : undefined;
  if (tid && tr?.type === 'sampler' && tr.sampler_id && doc.samplers[tr.sampler_id]) return <Sampler key={tr.sampler_id} id={tid} sid={tr.sampler_id} />;
  if (tid && tr?.type === 'instrument' && tr.instrument) return tr.instrument.type === 'pack' ? <PackPanel key={tid} id={tid} /> : <SynthPanel key={tid} id={tid} />;
  return <div className="flex-1 grid place-items-center" {...dropZone([MEDIA], e => { const m = readDrop<MediaDrop>(e, MEDIA); if (m) void createSampler(m); })}><div className="flex flex-col gap-3 items-center max-w-[460px] text-center"><p>{t('素材をここへドロップするか、一覧から選ぶと、鍵盤で弾けるサンプラーになります。音程は自動で検出します。')}</p><MediaPick label={t('素材からサンプラーを作成')} onPick={m => void createSampler({ id: m.id, name: m.name })} /><button className="btn" onClick={() => setUI({ rightTab: 'instruments', showRight: true })}>{t('内蔵音源から選ぶ')}</button></div></div>;
}
