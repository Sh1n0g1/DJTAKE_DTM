import { isBlack, noteName } from '@engine';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import type { PitchResult } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { drawPeaks, getPeaks, onPeaks } from '../audio/peaks.ts';
import { Canvas, drag, useWheel } from '../components/canvas.tsx';
import { closeMenu, Num, openMenu, SEP, type MenuItem } from '../components/controls.tsx';
import { t, useT } from '../i18n.ts';
import { cmd, exec, tempo, useProject, type Command } from '../stores/project.ts';
import { fail, setUI, toast, ui, useUI } from '../stores/ui.ts';
import './en.ts';
import { fmtTime, nearestZero, niceStep, toDisplay, toSource, trimMap } from './scale.ts';
import { playRange, previewDisplay, rangeBody, sourceRange, useEdit, useTarget, type Target } from './target.ts';

const SR = 48000, REASON: Record<string, string> = { too_short: '範囲が短すぎます', silence: '無音です', no_stable_pitch: '安定した音程がありません(打撃音・ノイズなど)', unstable_pitch: '音程が安定していません' };
/** クリップ先頭からの表示フレーム → プロジェクトのtick */
const clipTick = (x: Target, f: number) => tempo().toTick(tempo().toSec(x.clip!.start) + f / SR);

async function zero(x: Target, f: number) {
  const s = Math.round(toSource(x.map, f)), a = Math.max(0, s - 1000), b = Math.min(x.media.frames, s + 1000); if (b - a < 4) return f;
  const r = await api.get(`/media/${x.media.id}/waveform?start=${a}&end=${b}&points=${b - a}`); return Math.min(x.len, Math.max(0, Math.round(toDisplay(x.map, a + nearestZero(r.channels[0].min, s - a)))));
}

export function PitchPanel({ r, busy, onRef }: { r: PitchResult | null; busy: boolean; onRef: () => void }) {
  const T = useT(), nn = { doremi: useUI(s => s.doremi), flat: useUI(s => s.flat) }, reference = useUI(s => s.reference), ok = r?.status === 'ok', c = r?.cents ?? 0;
  return <div className="flex flex-col gap-1.5">
    <div className="flex items-end gap-2 min-h-9"><span className={`num leading-none ${ok ? 'text-[30px]' : 'text-[18px] text-dim'}`} data-testid="pitch-note">{busy ? T('解析中…') : ok ? noteName(r!.midi_note!, nn) : r ? T('判定不能') : '—'}</span>{ok && <span className="num">{r!.frequency_hz!.toFixed(2)} Hz<br />{c >= 0 ? '+' : ''}{c.toFixed(1)} cent</span>}</div>
    {r && !ok && <p className="text-dim">{T(REASON[r.reason ?? ''] ?? '音程を特定できません')}</p>}
    <svg viewBox="0 0 200 30" className="w-full" role="img" aria-label={ok ? `${c.toFixed(1)} cent` : T('チューナー')}><rect x="0" y="12" width="200" height="4" rx="2" fill="#221223" /><rect x="90" y="12" width="20" height="4" fill="#66BB6A" opacity=".6" />{[-50, -25, 0, 25, 50].map(v => <g key={v}><line x1={100 + v * 1.9} x2={100 + v * 1.9} y1="8" y2="20" stroke="#604961" /><text x={100 + v * 1.9} y="29" fontSize="8" fill="#B8A6BC" textAnchor={v === -50 ? 'start' : v === 50 ? 'end' : 'middle'}>{v}</text></g>)}{ok && <line x1={100 + c * 1.9} x2={100 + c * 1.9} y1="3" y2="22" stroke={Math.abs(c) < 5 ? '#66BB6A' : '#E8B04B'} strokeWidth="2.5" />}</svg>
    {r && <div className="grid grid-cols-2 gap-x-2 lbl"><span>{T('信頼度')}</span><span className="num text-ink">{(r.voiced_probability * 100).toFixed(0)}%</span><span>{T('有声区間')}</span><span className="num text-ink">{(r.voiced_ratio * 100).toFixed(0)}%</span>{ok && <><span>MIDI</span><span className="num text-ink">{r.midi_note}</span></>}</div>}
    {r?.warnings.map(w => <p key={w} className="text-warn">{T(w)}</p>)}
    {!!r?.stable_segments.length && <div><p className="lbl mb-0.5">{T('安定している区間')}</p><div className="max-h-24 overflow-auto">{r.stable_segments.map((s, i) => <button key={i} className="w-full flex justify-between px-1 h-5 hover:bg-bar num" onClick={() => useEdit.setState({ sel: [Math.round(s.start_sec * SR), Math.round(s.end_sec * SR)] })}><span>{noteName(s.midi_note, nn)}</span><span className="text-dim">{s.cents >= 0 ? '+' : ''}{s.cents.toFixed(0)}c</span><span className="text-dim">{s.start_sec.toFixed(2)}–{s.end_sec.toFixed(2)}s</span></button>)}</div></div>}
    <div className="flex items-center gap-1"><span className="lbl flex-1">{T('基準ピッチ A4')}</span><Num className="w-20" label="A4 Hz" value={reference} min={400} max={480} step={1} digits={1} unit="Hz" onChange={v => { setUI({ reference: v }); setTimeout(onRef); }} /></div>
    <div className="flex gap-1"><button className={'btn flex-1 ' + (nn.doremi ? 'on' : '')} aria-pressed={nn.doremi} onClick={() => setUI({ doremi: !nn.doremi })}>{T('ドレミ')}</button><button className={'btn flex-1 ' + (nn.flat ? 'on' : '')} aria-pressed={nn.flat} onClick={() => setUI({ flat: !nn.flat })}>{nn.flat ? '♭' : '♯'}</button></div>
  </div>;
}

type Detail = { key: string; a: number; b: number; ch: { min: number[]; max: number[] }[] };
export function AudioEditor() {
  const T = useT(), x = useTarget();
  if (!x) return <div className="flex-1 grid place-items-center text-dim">{T('オーディオクリップ、またはメディアの素材を選ぶと編集できます')}</div>;
  return <Editor key={x.key} x={x} />;
}
function Editor({ x }: { x: Target }) {
  const T = useT(), { sel, cursor, view } = useEdit(), rev = useProject(s => s.revision), flags = useUI(), doc = useProject(s => s.doc)!, cv = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  const [zc, setZc] = useState(false), [auto, setAuto] = useState(false), [loop, setLoop] = useState(false), [curve, setCurve] = useState(true), [res, setRes] = useState<PitchResult | null>(null), [busy, setBusy] = useState(false), [detail, setDetail] = useState<Detail | null>(null), [fade, setFade] = useState<{ i: number; o: number } | null>(null), [peaksN, bump] = useState(0), [opening, setOpening] = useState(false);
  const V: [number, number] = view ?? [0, x.len], c = x.clip, setSel = (s: [number, number] | null) => useEdit.setState({ sel: s }), job = useRef(0);
  const setView = (a: number, b: number) => { const n = Math.min(x.len, Math.max(64, b - a)); a = Math.min(x.len - n, Math.max(0, a)); useEdit.setState({ view: [a, a + n] }); };
  const zoom = (k: number, at = (V[0] + V[1]) / 2) => setView(at - (at - V[0]) * k, at + (V[1] - at) * k);
  useEffect(() => onPeaks(() => bump(n => n + 1)), []);
  useEffect(() => { setRes(null); }, [rev]);
  const W = () => cv.current?.clientWidth || 1, pxToF = (px: number) => V[0] + px / W() * (V[1] - V[0]);
  useWheel(box, e => { const r = cv.current!.getBoundingClientRect(); if (e.ctrlKey) zoom(e.deltaY > 0 ? 1.25 : .8, pxToF(e.clientX - r.left)); else { const d = (V[1] - V[0]) * ((e.deltaX || e.deltaY) / 1000); setView(V[0] + d, V[1] + d); } });
  // ピークの分解能(256フレーム)より拡大したときは、見えている範囲の実サンプルを取得する
  const spp = (V[1] - V[0]) / x.map.stretch / W();
  useEffect(() => {
    if (spp >= 256) { setDetail(null); return; } let on = true;
    const h = setTimeout(() => { const [a, b] = sourceRange(x, V[0], V[1]); api.get(`/media/${x.media.id}/waveform?start=${a}&end=${b}&points=${Math.min(8000, Math.ceil(W() * 1.5))}`).then(r => on && setDetail({ key: x.key, a: r.start_frame, b: r.end_frame, ch: r.channels })).catch(fail); }, 80);
    return () => { on = false; clearTimeout(h); };
  }, [V[0], V[1], x.map.offset, x.map.stretch, x.map.reverse, x.media.id]);

  const analyze = async (s = sel) => {
    const [a, b] = s ?? [0, x.len], n = ++job.current; setBusy(true);
    try { const r = await api.post<PitchResult>('/analysis/pitch', { ...rangeBody(x, a, b), reference_frequency: ui().reference, include_curve: true }); if (n === job.current) setRes(r); } catch (e) { if (n === job.current) { setRes(null); fail(e); } } finally { if (n === job.current) setBusy(false); }
  };
  const finishSel = async (a: number, b: number) => { try { if (zc) [a, b] = await Promise.all([zero(x, a), zero(x, b)]); } catch (e) { fail(e); } if (b - a < 16) return; setSel([a, b]); if (auto && b - a <= SR * 15) void analyze([a, b]); };
  const run = (cs: Command | Command[], label: string) => exec(cs, label), up = (p: object, label: string) => c && run(cmd('update_clip', { clip_id: x.id, ...p }), label);
  const range = sel ?? [0, x.len] as [number, number];
  const split = () => { if (!c) return; const at = (sel ? [...sel] : [cursor]).filter(f => f > 0 && f < x.len).map(f => clipTick(x, f)); if (!at.length) return toast(T('分割する位置をクリックしてください')); void run(cmd('split_clip', { clip_id: x.id, ticks: at }), '分割'); };
  const trim = () => { if (!c || !sel) return; void up({ ...trimMap(x.map, sel[0], sel[1]), start: Math.round(clipTick(x, sel[0])), fade_in: 0, fade_out: 0 }, 'トリム')?.then(r => r && useEdit.setState({ sel: null, view: null, cursor: 0 })); };
  const silence = () => c && sel && run(cmd('silence_range', { track_ids: [c.track_id], start: clipTick(x, sel[0]), end: clipTick(x, sel[1]) }), '無音にする').then(r => r && setSel(null));
  const sampler = async () => {
    const [start, end] = sourceRange(x, ...range), r = await run(cmd('create_sampler', { name: x.name.slice(0, 90), create_track: true, zones: [{ media_id: x.media.id, start, end, params: { reverse: x.map.reverse, gain: Math.min(24, Math.max(-48, c?.gain_db ?? 0)) } }] }), 'サンプラーを作成'); if (!r) return;
    const o = r.results[0], d = o.detected?.[0]; setUI({ samplerId: o.sampler_id, trackId: o.track_id, zoneId: o.zone_ids[0], lowerTab: 'sampler' }); toast(d?.midi_note != null ? T('サンプラーを作成しました(ルート {n})', { n: d.note }) : T('サンプラーを作成しました。音程は判定不能のためルートはC4です'), 'ok');
    if (c && (c.stretch !== 1 || c.pitch)) toast(T('クリップのストレッチとピッチは引き継がれません'));
  };
  const slicer = async () => { setOpening(true); try { const [a, b] = sourceRange(x, ...range), s = await api.post(`/media/${x.media.id}/auto-slice`, { start_frame: a, end_frame: b }); setUI({ slicerSession: s.id }); } catch (e) { fail(e); } finally { setOpening(false); } };
  const saveRange = async () => { const [a, b] = sourceRange(x, ...range); try { const m = await api.post(`/media/${x.media.id}/slice`, { start_frame: a, end_frame: b, name: `${x.name.slice(0, 90)} ${fmtTime(a / SR)}` }); toast(T('素材として保存しました: {n}', { n: m.name }), 'ok'); } catch (e) { fail(e); } };
  const place = () => { const st = ui(), tr = st.trackId ? doc.tracks[st.trackId] : null, [offset, end] = sourceRange(x, ...range), p = { media_id: x.media.id, offset, length: end - offset, start: Math.round(audio.tick()) }; void (tr?.type === 'audio' ? run(cmd('create_audio_clip', { ...p, track_id: st.trackId }), '素材を配置') : run([cmd('create_track', { type: 'audio', name: x.name.slice(0, 90) }), cmd('create_audio_clip', { ...p, track_id: '$0.track_id' })], '素材を配置')); };
  const two = useUI(s => s.clipIds).filter(i => doc.clips[i]?.type === 'audio'), pair = two.length === 2 && doc.clips[two[0]].track_id === doc.clips[two[1]].track_id;
  const play = () => audio.previewPos >= 0 ? audio.stopPreview() : void playRange(x, sel ? sel[0] : cursor, sel ? sel[1] : x.len, loop);
  const menu = (): MenuItem[] => [{ label: T('範囲を試聴'), onClick: play }, { label: T('音程を解析'), onClick: () => void analyze() }, SEP, { label: T('分割'), onClick: split, disabled: !c }, { label: T('範囲でトリム'), onClick: trim, disabled: !c || !sel }, { label: T('範囲を無音にする'), onClick: silence as () => void, disabled: !c || !sel }, SEP, { label: T('範囲からサンプラーを作成'), onClick: () => void sampler() }, { label: T('スライサーで開く'), onClick: () => void slicer() }, { label: T('範囲を素材として保存'), onClick: () => void saveRange() }, SEP, { label: T('全体を表示'), onClick: () => useEdit.setState({ view: null }) }, { label: T('範囲に合わせて拡大'), disabled: !sel, onClick: () => sel && setView(...sel) }];

  const FI = fade?.i ?? c?.fade_in ?? 0, FO = fade?.o ?? c?.fade_out ?? 0, nn = { doremi: flags.doremi, flat: flags.flat };
  const down = (e: React.PointerEvent) => {
    if (e.button) return; box.current!.focus(); const r = cv.current!.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, f0 = Math.min(x.len, Math.max(0, pxToF(px))), X = (f: number) => (f - V[0]) / (V[1] - V[0]) * r.width;
    if (c && py < 32 && py > 16) for (const k of ['i', 'o'] as const) if (Math.abs(px - X(k === 'i' ? FI : x.len - FO)) < 8) {
      let n = { i: FI, o: FO }; drag(e, (dx) => { const d = dx / r.width * (V[1] - V[0]); n = k === 'i' ? { i: Math.round(Math.min(x.len - FO, Math.max(0, FI + d))), o: FO } : { i: FI, o: Math.round(Math.min(x.len - FI, Math.max(0, FO - d))) }; setFade(n); }, () => { void up(k === 'i' ? { fade_in: n.i } : { fade_out: n.o }, k === 'i' ? 'フェードイン' : 'フェードアウト')?.then(() => setFade(null)); }); return;
    }
    let base = f0; if (sel) { const near = sel.findIndex(q => Math.abs(X(q) - px) < 5); if (near >= 0) base = sel[1 - near]; else if (e.shiftKey) base = Math.abs(f0 - sel[0]) < Math.abs(f0 - sel[1]) ? sel[1] : sel[0]; }
    let last: [number, number] | null = null;
    drag(e, (dx) => { if (Math.abs(dx) < 3 && !last) return; const f = Math.min(x.len, Math.max(0, pxToF(px + dx))); last = [Math.round(Math.min(base, f)), Math.round(Math.max(base, f))]; setSel(last); }, () => { if (last) void finishSel(...last); else useEdit.setState({ cursor: Math.round(f0), sel: null }); });
  };
  const key = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,select')) return; const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'a') setSel([0, x.len]); else if (e.key === 'Delete' && c) { if (sel) void silence(); else void run(cmd('delete_clips', { clip_ids: [x.id] }), 'クリップを削除'); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const d = (V[1] - V[0]) * .1 * (e.key === 'ArrowLeft' ? -1 : 1); setView(V[0] + d, V[1] + d); } else if (k === 'p') play(); else if (e.key === 'Escape') { closeMenu(); audio.stopPreview(); setSel(null); } else return;
    e.preventDefault(); e.stopPropagation();
  };
  const head = () => { const p = previewDisplay(x); if (p >= 0) return p; if (!c || !audio.playing) return -1; const f = audio.frames() - tempo().toSec(c.start) * SR; return f >= 0 && f <= x.len ? f : -1; };
  const draw = (g: CanvasRenderingContext2D, w: number, h: number) => {
    const X = (f: number) => (f - V[0]) / (V[1] - V[0]) * w, showCurve = curve && res?.curve?.some(q => q.m != null), split = !!showCurve, wt = 16, wh = split ? Math.round((h - wt) * .5) : h - wt; g.font = '10px sans-serif';
    const step = niceStep((V[1] - V[0]) / SR / (w / 80)); g.strokeStyle = '#391F3A'; g.fillStyle = '#B8A6BC'; g.beginPath(); for (let s = Math.ceil(V[0] / SR / step) * step; s * SR < V[1]; s += step) { const q = Math.round(X(s * SR)) + .5; g.moveTo(q, 10); g.lineTo(q, h); g.fillText(fmtTime(s), q + 3, 10); } g.stroke();
    const p = getPeaks(x.media.id), chs = Math.min(2, x.media.channels), gain = 10 ** ((c?.gain_db ?? 0) / 20); g.fillStyle = c?.muted ? '#725773' : '#7FF5E6';
    g.save(); g.beginPath(); g.rect(0, wt, w, wh); g.clip();
    if (detail?.key === x.key && spp < 256) {
      const n = detail.ch[0].min.length, F = (i: number) => X(toDisplay(x.map, detail.a + (detail.b - detail.a) * i / n)), lines = (detail.b - detail.a) / n < 2, H = wh / detail.ch.length; g.strokeStyle = '#7FF5E6'; g.beginPath();
      detail.ch.forEach((q, k) => { const mid = wt + H * (k + .5), a = H / 2 - 1; for (let i = 0; i < n; i++) { const u = F(i + (lines ? 0 : .5)), hi = mid - Math.min(1, q.max[i] * gain) * a, lo = mid - Math.max(-1, q.min[i] * gain) * a; if (lines) i ? g.lineTo(u, hi) : g.moveTo(u, hi); else { g.moveTo(u, hi); g.lineTo(u, Math.max(lo, hi + 1)); } } }); g.stroke();
    } else if (p) drawPeaks(g, p, x.map.offset, x.map.offset + x.map.length, X(0), wt, X(x.len) - X(0), wh, { gain, reverse: x.map.reverse, split: true, clipX0: 0, clipX1: w }); else g.fillText(T('波形を読み込み中…'), 8, wt + 16);
    g.strokeStyle = '#50324F'; g.beginPath(); for (let i = 0; i < chs; i++) { const q = Math.round(wt + wh / chs * (i + .5)) + .5; g.moveTo(0, q); g.lineTo(w, q); } g.stroke(); g.restore();
    if (c) { g.strokeStyle = g.fillStyle = '#E8B04B'; g.beginPath(); for (let i = 0; i <= 24; i++) { const q = i / 24, u = X(FI * q), v = wt + wh * (1 - Math.sin(q * Math.PI / 2)); i ? g.lineTo(u, v) : g.moveTo(u, v); } for (let i = 0; i <= 24; i++) { const q = i / 24, u = X(x.len - FO + FO * q), v = wt + wh * (1 - Math.cos(q * Math.PI / 2)); i ? g.lineTo(u, v) : g.moveTo(u, v); } g.stroke(); for (const u of [X(FI), X(x.len - FO)]) g.fillRect(u - 4, wt, 8, 8); }
    if (split) {
      const vs = res!.curve!.filter(q => q.m != null && q.v), ms = (vs.length ? vs : res!.curve!.filter(q => q.m != null)).map(q => q.m!).sort((a, b) => a - b), lo = Math.floor(ms[Math.floor(ms.length * .02)]) - 2, hi = Math.ceil(ms[Math.floor((ms.length - 1) * .98)]) + 2, y0 = wt + wh, rh = (h - y0) / (hi - lo + 1), Y = (m: number) => h - (m - lo + .5) * rh;
      for (let m = lo; m <= hi; m++) { g.fillStyle = isBlack(m) ? '#251426' : '#331C34'; g.fillRect(0, Y(m) - rh / 2, w, rh); if (rh > 9 || m % 12 === 0) { g.fillStyle = '#B8A6BC'; g.fillText(noteName(m, nn), 3, Y(m) + 3.5); } }
      for (const s of res!.stable_segments) { g.fillStyle = 'rgba(102,187,106,.22)'; g.fillRect(X(s.start_sec * SR), Y(s.midi_note) - rh / 2, Math.max(1, X(s.end_sec * SR) - X(s.start_sec * SR)), rh); }
      g.save(); g.beginPath(); g.rect(0, y0, w, h - y0); g.clip(); g.strokeStyle = '#E57AA8'; g.lineWidth = 1.5; g.beginPath(); let on = false; for (const q of res!.curve!) { if (q.m == null || !q.v) { on = false; continue; } on ? g.lineTo(X(q.t * SR), Y(q.m)) : g.moveTo(X(q.t * SR), Y(q.m)); on = true; } g.stroke(); g.lineWidth = 1; g.restore();
    }
    if (sel) { g.fillStyle = 'rgba(0,255,225,.2)'; g.fillRect(X(sel[0]), wt, X(sel[1]) - X(sel[0]), h); g.fillStyle = '#00FFE1'; for (const s of sel) g.fillRect(X(s) - .5, wt, 1, h); }
    g.fillStyle = '#B8A6BC'; g.fillRect(X(cursor), wt, 1, h); const ph = head(); if (ph >= 0) { g.fillStyle = '#66BB6A'; g.fillRect(X(ph), 0, 1.5, h); }
  };
  const S = ({ l, on, dis, ttl, tour }: { tour?: string; l: string; on: () => void; dis?: boolean; ttl?: string }) => <button className="btn" data-tour={tour} disabled={dis} title={ttl} onClick={on}>{T(l)}</button>, needSel = T('先に波形をドラッグして範囲を選んでください'), needClip = T('素材そのものは変更しません。トラックに配置したクリップで編集できます');
  return <div ref={box} tabIndex={0} data-keys="own" className="flex-1 min-h-0 flex !outline-none" onKeyDown={key}>
    <div className="flex-1 min-w-0 flex flex-col">
      <div className="flex flex-wrap items-center gap-1 p-1"><b className="font-semibold truncate max-w-[180px]" title={x.name}>{x.name}</b><span className="lbl mr-1">{x.kind === 'clip' ? T('クリップ') : T('素材')}</span>
        <button className="btn" onClick={play} title="P">▶ {T('試聴')}</button><button className={'btn ' + (loop ? 'on' : '')} aria-pressed={loop} title={T('試聴を繰り返す')} onClick={() => setLoop(!loop)}>⟳</button>
        <S l="分割" on={split} dis={!c} ttl={c ? undefined : needClip} /><S tour="audio:trim" l="トリム" on={trim} dis={!c || !sel} ttl={!c ? needClip : sel ? undefined : needSel} /><S l="無音" on={silence as () => void} dis={!c || !sel} ttl={!c ? needClip : sel ? T('同じトラックの範囲内を切り取ります') : needSel} />
        <button className={'btn ' + (zc ? 'on' : '')} aria-pressed={zc} title={T('範囲の端を波形が0を横切る位置に合わせ、クリックノイズを防ぎます')} onClick={() => setZc(!zc)}>{T('ゼロクロス')}</button>
        {pair && <S l="クロスフェード" on={() => void run(cmd('crossfade_clips', { clip_a: two[0], clip_b: two[1] }), 'クロスフェード')} />}{pair && <S l="結合" on={() => void run(cmd('join_clips', { clip_ids: two }), '結合').then(r => r && setUI({ clipIds: [r.results[0].clip_id] }))} />}
        <span className="flex-1" /><S l="サンプラー作成" on={() => void sampler()} /><button className="btn" disabled={opening} onClick={() => void slicer()}>{opening ? T('解析中…') : T('スライサーで開く')}</button><button className="btn" onClick={e => openMenu(e, [{ label: T('範囲を素材として保存'), onClick: () => void saveRange() }, { label: T('再生位置に配置'), onClick: place }])}>⋯</button></div>
      {c && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 pb-1">
        {([['ゲイン', c.gain_db, 'gain_db', -96, 36, .5, 'dB', 1], ['ピッチ', c.pitch, 'pitch', -60, 60, 1, T('半音'), 2]] as const).map(([l, v, k, mn, mx, st, u, d]) => <label key={k} className="flex items-center gap-1"><span className="lbl">{T(l)}</span><Num label={T(l)} className="w-[86px] whitespace-nowrap" value={v} min={mn} max={mx} step={st} digits={d} unit={u} onChange={n => void up({ [k]: n }, l)} /></label>)}
        <label className="flex items-center gap-1"><span className="lbl">{T('長さ')}</span><Num label={T('ストレッチ')} className="w-[72px]" value={c.stretch * 100} min={10} max={1000} step={1} digits={1} unit="%" onChange={n => void up({ stretch: n / 100 }, 'タイムストレッチ')} /></label>
        {(['fade_in', 'fade_out'] as const).map(k => <label key={k} data-tour={'audio:' + k} className="flex items-center gap-1"><span className="lbl">{T(k === 'fade_in' ? 'フェードイン' : 'フェードアウト')}</span><Num label={T(k === 'fade_in' ? 'フェードイン' : 'フェードアウト')} className="w-[72px]" value={(k === 'fade_in' ? FI : FO) / 48} min={0} max={x.len / 48} step={10} digits={0} unit="ms" onChange={n => void up({ [k]: Math.round(n * 48) }, k === 'fade_in' ? 'フェードイン' : 'フェードアウト')} /></label>)}
        <button className={'btn ' + (c.reverse ? 'on' : '')} aria-pressed={c.reverse} onClick={() => void up({ reverse: !c.reverse }, 'リバース')}>{T('リバース')}</button><button className="btn" onClick={() => void run(cmd('normalize_clips', { clip_ids: [x.id] }), 'ノーマライズ')} title={T('ピークが-1dBFSになるようゲインを調整します')}>{T('ノーマライズ')}</button></div>}
      <div className="flex-1 min-h-0 bg-app"><Canvas canvasRef={cv} className="cursor-text touch-none" data-tour="audio:wave" aria-label={T('波形')} draw={draw} keyOf={() => `${head()}|${peaksN}`} onPointerDown={down} onContextMenu={e => openMenu(e, menu())} onDoubleClick={() => setSel([0, x.len])} /></div>
      <div className="h-6 flex items-center gap-2 px-1 num text-[11px]"><span>{sel ? `${fmtTime(sel[0] / SR)} – ${fmtTime(sel[1] / SR)} (${((sel[1] - sel[0]) / SR).toFixed(3)}s)` : fmtTime(cursor / SR)}</span><span className="text-dim">{(x.media.source_sample_rate / 1000).toFixed(1)}kHz / {x.media.channels}ch / {fmtTime(x.len / SR)}</span>
        <input type="range" aria-label={T('横スクロール')} className="flex-1" min={0} max={Math.max(1, x.len - (V[1] - V[0]))} value={V[0]} disabled={V[1] - V[0] >= x.len} onChange={e => setView(+e.target.value, +e.target.value + V[1] - V[0])} /><button className="btn !h-5" aria-label={T('縮小')} onClick={() => zoom(1.6)}>−</button><button className="btn !h-5" aria-label={T('拡大')} onClick={() => zoom(.625)}>＋</button><button className="btn !h-5" onClick={() => useEdit.setState({ view: null })}>{T('全体')}</button><button className="btn !h-5" disabled={!sel} onClick={() => sel && setView(...sel)}>{T('範囲')}</button></div>
    </div>
    <aside className="w-[216px] shrink-0 border-l border-line p-2 flex flex-col gap-2 overflow-y-auto"><button className="btn primary" data-tour="audio:pitch" disabled={busy} onClick={() => void analyze()}>{sel ? T('範囲の音程を解析') : T('全体の音程を解析')}</button><PitchPanel r={res} busy={busy} onRef={() => { if (res) void analyze(); }} />
      <label className="flex items-center gap-1.5" title={T('15秒以下の範囲が対象です')}><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />{T('範囲を選んだら自動で解析')}</label><label className="flex items-center gap-1.5"><input type="checkbox" checked={curve} onChange={e => setCurve(e.target.checked)} />{T('ピッチカーブを表示')}</label></aside>
  </div>;
}
