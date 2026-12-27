import type { Track, ParamDef } from '@engine';
import { useEffect, useRef, useState } from 'react';
import { audio } from '../audio/engine.ts';
import { Canvas, drag } from '../components/canvas.tsx';
import { fmt, Knob, Num, openMenu, Text } from '../components/controls.tsx';
import { t, useT } from '../i18n.ts';
import { cmd, exec, masterId, orderedTracks, trackTree, useProject } from '../stores/project.ts';
import { setUI, useUI } from '../stores/ui.ts';
import { addFxMenu, EffectRack, EqCurve, fxLabel, fxMenu, sortedFx } from './EffectRack.tsx';
import './en.ts';
import { dbToPos, fmtDb, fmtPk, posToDb } from './scale.ts';

const TICKS = [12, 6, 0, -5, -10, -20, -30, -40, -60];
/** 実信号のメーター。棒=ピーク、濃い棒=RMS、線=ピークホールド。フェーダーと同じ目盛り。 */
export function Meter({ id, stereo = true }: { id: string; stereo?: boolean }) {
  const s = useRef({ p: [0, 0], h: [0, 0], at: [0, 0], t: 0 });
  return <Canvas draw={(g, w, h) => {
    const q = s.current, now = performance.now(), dt = Math.min(.2, (now - q.t) / 1000), m = audio.enabled ? audio.meters[id] : undefined, n = stereo ? 2 : 1, bw = (w - (n - 1)) / n; q.t = now;
    for (let c = 0; c < n; c++) {
      const pk = m ? stereo ? m[c] : Math.max(m[0], m[1]) : 0, rms = m ? stereo ? m[2 + c] : Math.max(m[2], m[3]) : 0; q.p[c] = Math.max(pk, q.p[c] * 10 ** (-24 * dt / 20)); if (pk >= q.h[c]) { q.h[c] = pk; q.at[c] = now; } else if (now - q.at[c] > 1500) q.h[c] *= 10 ** (-24 * dt / 20);
      const y = (v: number) => h * (1 - dbToPos(20 * Math.log10(v + 1e-9))), x = c * (bw + 1), z = h * (1 - dbToPos(0)), wy = h * (1 - dbToPos(-10));
      g.fillStyle = '#1A0D1B'; g.fillRect(x, 0, bw, h); const top = y(q.p[c]);
      for (const [a, b, col] of [[wy, h, '#66BB6A'], [z, wy, '#E8B04B'], [0, z, '#EF5350']] as const) if (top < b) { g.fillStyle = col; g.globalAlpha = .45; g.fillRect(x, Math.max(a, top), bw, b - Math.max(a, top)); g.globalAlpha = 1; const r = y(rms); if (r < b) g.fillRect(x, Math.max(a, r), bw, b - Math.max(a, r)); }
      if (q.h[c] > 1e-4) { g.fillStyle = q.h[c] > 1 ? '#EF5350' : '#EBF0F2'; g.fillRect(x, Math.min(h - 1, y(q.h[c])), bw, 1); }
    }
  }} />;
}
/** ピークの最大値とクリップ表示。クリックでリセット。 */
function PeakRead({ id }: { id: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { const f = () => { const b = ref.current; if (!b) return; b.textContent = fmtPk(audio.peakHold[id] ?? 0); b.style.background = audio.clipped.has(id) ? '#EF5350' : ''; }; f(); const i = setInterval(f, 120); return () => clearInterval(i); }, [id]);
  return <button ref={ref} className="num text-[10px] h-4 w-full rounded-[2px] bg-app" title={t('最大ピーク(dBFS)。赤は0dBFS超え。クリックでリセット')} onClick={() => { audio.clipped.delete(id); audio.peakHold[id] = 0; }} />;
}
function Fader({ id, tr }: { id: string; tr: Track }) {
  const [d, set] = useState<number | null>(null), v = d ?? tr.volume_db, ref = useRef<HTMLDivElement>(null);
  const save = (x: number) => { x = Math.round(Math.min(12, Math.max(-96, x)) * 10) / 10; set(x); void exec(cmd('set_track_volume', { track_id: id, volume_db: x }), `${tr.name}: 音量`).then(() => set(null)); };
  return <div className="flex flex-col gap-0.5 flex-1 min-h-[104px]" data-tour={'mix:volume:' + id}><div className="flex-1 flex gap-1 min-h-0">
    <div ref={ref} role="slider" tabIndex={0} data-keys="own" aria-orientation="vertical" aria-label={`${tr.name} ${t('音量')}`} aria-valuemin={-96} aria-valuemax={12} aria-valuenow={v} aria-valuetext={`${fmtDb(v)} dB`} className="relative flex-1 cursor-ns-resize touch-none" title={t('ドラッグで音量。Shiftで微調整、ダブルクリックで0dB')}
      onDoubleClick={() => save(0)} onKeyDown={e => { const k = ({ ArrowUp: .5, ArrowDown: -.5, PageUp: 3, PageDown: -3 } as any)[e.key]; if (k) { e.preventDefault(); save(v + k); } }}
      onPointerDown={e => { if (e.button) return; let pos = dbToPos(tr.volume_db), y0 = 0, last = tr.volume_db; const h = ref.current!.clientHeight; drag(e, (_, dy, ev) => { pos = Math.min(1, Math.max(0, pos - (dy - y0) / h / (ev.shiftKey ? 6 : 1))); y0 = dy; last = posToDb(pos); set(last); audio.live(id, 'volume', last); }, () => { if (last !== tr.volume_db) save(last); else set(null); }); }}>
      {TICKS.map(k => <span key={k} className="absolute left-0 right-0 flex items-center gap-0.5 text-[8px] leading-none text-dim pointer-events-none" style={{ top: `${(1 - dbToPos(k)) * 100}%`, transform: 'translateY(-50%)' }}><span className="w-4 text-right num">{Math.abs(k)}</span><i className={`h-px flex-1 ${k === 0 ? 'bg-dim' : 'bg-grid'}`} /></span>)}
      <span className="absolute left-[calc(50%+7px)] top-0 bottom-0 w-[3px] bg-app rounded pointer-events-none" />
      <span className="absolute left-5 right-0 h-3.5 -mt-[7px] rounded-[2px] bg-[#715671] border border-[#947295] pointer-events-none grid place-items-center" style={{ top: `${(1 - dbToPos(v)) * 100}%` }}><i className="w-full h-px bg-ink" /></span></div>
    <div className={tr.type === 'master' ? 'w-5' : 'w-3'}><Meter id={id} /></div></div>
    <div className="flex items-center gap-1"><Num label={`${tr.name} ${t('音量')} dB`} value={v} min={-96} max={12} step={.5} digits={1} className="flex-1 [&_input]:!h-[18px] [&_input]:!px-0.5" onChange={save} />{tr.automation.volume && <span className="text-warn" title={t('オートメーションあり: 再生中はカーブの値が優先されます')}>A</span>}</div></div>;
}
const panText = (v: number) => Math.abs(v) < .005 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100);
export function Pan({ id, tr }: { id: string; tr: Track }) {
  const [d, set] = useState<number | null>(null), v = d ?? tr.pan, save = (x: number) => { x = Math.round(Math.min(1, Math.max(-1, x)) * 100) / 100; set(x); void exec(cmd('set_track_pan', { track_id: id, pan: x }), `${tr.name}: パン`).then(() => set(null)); };
  return <div role="slider" tabIndex={0} data-keys="own" aria-label={`${tr.name} ${t('パン')}`} aria-valuemin={-1} aria-valuemax={1} aria-valuenow={v} title={t('左右ドラッグでパン。ダブルクリックで中央')} className="relative h-4 bg-app rounded-[2px] cursor-ew-resize touch-none shrink-0 overflow-hidden" onDoubleClick={() => save(0)} onKeyDown={e => { const k = ({ ArrowRight: .05, ArrowLeft: -.05 } as any)[e.key]; if (k) { e.preventDefault(); save(v + k); } }}
    onPointerDown={e => { if (e.button) return; const w = e.currentTarget.clientWidth; let last = tr.pan; drag(e, dx => { last = Math.min(1, Math.max(-1, tr.pan + dx / w * 2)); set(last); audio.live(id, 'pan', last); }, () => { if (last !== tr.pan) save(last); else set(null); }); }}>
    <i className="absolute top-0 bottom-0 bg-sel" style={{ left: `${50 + Math.min(0, v) * 50}%`, width: `${Math.abs(v) * 50}%` }} /><i className="absolute left-1/2 top-0 bottom-0 w-px bg-dim" /><span className="absolute inset-0 grid place-items-center text-[10px] num pointer-events-none">{panText(v)}</span></div>;
}
export function Sends({ id, tr }: { id: string; tr: Track }) {
  const T = useT(), doc = useProject(s => s.doc)!, targets = orderedTracks(doc).filter(([k, x]) => k !== id && (x.type === 'fx' || x.type === 'group')), DEF: ParamDef = { type: 'float', label: 'Send', label_ja: 'センド', default: -12, min: -60, max: 12, unit: 'dB' };
  return <div className="flex flex-col gap-1" data-tour={'mix:sends:' + id}><div className="flex flex-wrap gap-1">{Object.entries(tr.sends).map(([sid, s]) => <div key={sid} className="flex flex-col items-center gap-0.5 border border-grid rounded-[3px] p-1"><Knob def={DEF} label={doc.tracks[s.target]?.name ?? '?'} value={Math.max(-60, s.level_db)} onLive={v => audio.live(id, `send:${sid}`, v <= -60 ? -96 : v)} onChange={v => void exec(cmd('update_send', { track_id: id, send_id: sid, level_db: v <= -60 ? -96 : v }), 'センド量')} />
    <div className="flex gap-0.5"><button className={'btn !h-4 !px-1 text-[10px] ' + (s.pre ? 'on' : '')} aria-pressed={s.pre} title={T('オン: フェーダー前から送る')} onClick={() => void exec(cmd('update_send', { track_id: id, send_id: sid, pre: !s.pre }), 'センドのプリ/ポスト')}>Pre</button><button className="btn !h-4 !px-1 text-[10px] danger" aria-label={T('センドを削除')} onClick={() => void exec(cmd('remove_send', { track_id: id, send_id: sid }), 'センドを削除')}>✕</button></div></div>)}</div>
    {tr.type !== 'master' && <button className="btn" disabled={!targets.length} title={targets.length ? undefined : T('先にFXトラックまたはグループトラックを追加してください')} onClick={e => openMenu(e, targets.map(([k, x]) => ({ label: x.name, onClick: () => void exec(cmd('add_send', { track_id: id, target: k }), `センドを追加: ${x.name}`) })))}>＋ {T('センド')}</button>}</div>;
}
export function OutputSelect({ id, tr, className = '' }: { id: string; tr: Track; className?: string }) {
  const T = useT(), doc = useProject(s => s.doc)!;
  return <select aria-label={`${tr.name} ${T('出力先')}`} className={className} value={tr.output} onChange={e => void exec(cmd('update_track', { track_id: id, output: e.target.value }), '出力先を変更')}><option value="">Master</option>{orderedTracks(doc).filter(([k, x]) => k !== id && (x.type === 'group' || x.type === 'fx')).map(([k, x]) => <option key={k} value={k}>{x.name}</option>)}</select>;
}
const INPUTS = [['stereo', 'ステレオ'], ['left', '左'], ['right', '右'], ['mono', 'モノ']] as const;

type Racks = { io: boolean; ins: boolean; eq: boolean; snd: boolean };
function Strip({ id, tr, racks, sel, onFx }: { id: string; tr: Track; racks: Racks; sel: boolean; onFx: (id: string) => void }) {
  const T = useT(), master = tr.type === 'master', fxs = sortedFx(tr.effects), doc = useProject(s => s.doc)!, eq = fxs.find(([, e]) => e.type === 'eq'), up = (p: object, l: string) => void exec(cmd('update_track', { track_id: id, ...p }), `${tr.name}: ${l}`);
  // 部品ではなく関数として呼ぶ。部品にすると、押した瞬間の列の選択でボタンが作り直され、クリックが失われる
  const B = ({ k, l, name, col, on = true }: { k: 'mute' | 'solo' | 'record_arm' | 'monitor'; l: string; name: string; col: string; on?: boolean }) => <button className="h-5 flex-1 rounded-[2px] border border-grid text-[11px]" disabled={!on} data-tour={`mix:${k}:${id}`} aria-pressed={tr[k]} aria-label={`${tr.name} ${T(name)}`} title={on ? T(name) : T('このトラックでは使えません')} style={tr[k] ? { background: col, color: '#1A0D1B', borderColor: col } : undefined} onClick={() => up({ [k]: !tr[k] }, name)}>{l}</button>;
  const small = '!h-[18px] !px-0.5 text-[10px] w-full';
  return <div className={`${master ? 'w-[104px]' : 'w-[88px]'} shrink-0 flex flex-col gap-1 p-1 border-r border-line overflow-hidden ${sel ? 'bg-[#3C213D]' : ''}`} onPointerDown={() => setUI({ trackId: id })} data-testid={`strip-${id}`}>
    <div className="flex-1 min-h-[18px] overflow-y-auto overflow-x-hidden flex flex-col gap-1">
    {racks.io && !master && <div className="flex flex-col gap-0.5 shrink-0"><select aria-label={`${tr.name} ${T('入力')}`} title={T('入力')} className={small} disabled={tr.type !== 'audio'} value={tr.input} onChange={e => up({ input: e.target.value }, '入力')}>{tr.type === 'audio' ? INPUTS.map(([v, n]) => <option key={v} value={v}>{T(n)}</option>) : <option value={tr.input}>—</option>}</select><OutputSelect id={id} tr={tr} className={small} /></div>}
    {racks.ins && <div className="flex flex-col gap-px shrink-0">{fxs.map(([k, e], i) => <button key={k} className={`h-[18px] px-1 text-left text-[10px] truncate rounded-[2px] shrink-0 ${e.bypass ? 'bg-app text-dim line-through' : 'bg-sel/60'}`} title={fxLabel(e.type)} onClick={() => onFx(k)} onContextMenu={ev => openMenu(ev, fxMenu(k, e, i, fxs.length))}>{fxLabel(e.type)}</button>)}<button className="h-[18px] text-[10px] text-dim bg-app rounded-[2px] hover:text-ink shrink-0" aria-label={`${tr.name} ${T('エフェクトを追加')}`} onClick={e => openMenu(e, addFxMenu(id))}>＋ {T('インサート')}</button></div>}
    {racks.eq && (eq ? <button className="shrink-0 block w-full" title="EQ" onClick={() => onFx(eq[0])}><EqCurve trackId={id} id={eq[0]} e={eq[1]} height={30} interactive={false} /></button> : <button className="h-[18px] text-[10px] text-dim bg-app rounded-[2px] shrink-0" onClick={() => void exec(cmd('add_effect', { track_id: id, type: 'eq' }), 'EQを追加').then(r => r && onFx(r.results[0].effect_id))}>＋ EQ</button>)}
    {racks.snd && !master && Object.entries(tr.sends).map(([k, s]) => <div key={k} className="h-[18px] px-1 flex items-center gap-1 text-[10px] bg-app rounded-[2px] shrink-0"><span className="truncate flex-1">{doc.tracks[s.target]?.name}</span><span className="num text-dim">{fmtDb(s.level_db)}</span></div>)}
    </div>
    {!master && <div data-tour={'mix:pan:' + id}><Pan id={id} tr={tr} /></div>}
    <div className="flex gap-0.5 shrink-0">{B({ k: 'mute', l: 'M', name: 'ミュート', col: '#E8B04B' })}{!master && <>{B({ k: 'solo', l: 'S', name: 'ソロ', col: '#00FFE1' })}{B({ k: 'record_arm', l: 'R', name: '録音待機', col: '#EF5350', on: !['group', 'fx'].includes(tr.type) })}{B({ k: 'monitor', l: 'I', name: 'モニター', col: '#66BB6A', on: tr.type === 'audio' })}</>}</div>
    <PeakRead id={id} /><Fader id={id} tr={tr} />
    <div className="flex items-center gap-1 shrink-0" style={{ borderTop: `3px solid ${tr.color}` }}>{master ? <b className="truncate pt-0.5">Master</b> : <Text label={T('トラック名')} className="w-full !h-5 !px-0.5 !bg-transparent !border-transparent text-center" value={tr.name} onChange={name => up({ name }, '名前')} />}</div>
  </div>;
}
function Loudness({ id, onFx }: { id: string; onFx: (id: string) => void }) {
  const T = useT(), [, tick] = useState(0), tr = useProject(s => s.doc!.tracks[id]), lim = sortedFx(tr.effects).find(([, e]) => e.type === 'limiter'), db = useRef(new Float32Array(2048)), sm = useRef(new Float32Array(2048).fill(-120));
  useEffect(() => { const i = setInterval(() => tick(n => n + 1), 250); return () => clearInterval(i); }, []);
  const l = audio.loud, n = (v: number) => v > -70 ? v.toFixed(1) : '—', row = (k: string, v: number, unit: string, bad = false) => <div className="flex justify-between gap-1"><span className="lbl">{k}</span><span className={'num ' + (bad ? 'text-rec' : '')}>{n(v)} <span className="lbl">{unit}</span></span></div>;
  return <div className="w-[142px] shrink-0 p-1.5 flex flex-col gap-0.5 border-r border-line overflow-y-auto"><b className="font-semibold">{T('ラウドネス')}</b>
    {row('Integrated', l.integrated, 'LUFS')}{row('Short-term', l.short, 'LUFS')}{row('Momentary', l.momentary, 'LUFS')}{row('True Peak', l.truePeak, 'dBTP', l.truePeak > 0)}
    <button className="mt-1 h-14 shrink-0 bg-app rounded-[3px] overflow-hidden" title={T('スペクトラムを開く')} onClick={() => setUI({ lowerTab: 'spectrum' })}><Canvas draw={(g, w, h) => { if (!audio.enabled || !audio.spectrum(4096, db.current)) return; g.strokeStyle = '#00FFE1'; g.beginPath(); for (let x = 0; x < w; x++) { const a = Math.max(1, Math.floor(20 * 1000 ** (x / w) / 48000 * 4096)), b = Math.max(a + 1, Math.floor(20 * 1000 ** ((x + 1) / w) / 48000 * 4096)); let m = -120; for (let i = a; i < b && i < 2048; i++) m = Math.max(m, db.current[i]); sm.current[x] += (m - sm.current[x]) * .3; const y = -sm.current[x] / 100 * h; x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }} /></button>
    {lim ? <button className="btn mt-1" onClick={() => onFx(lim[0])}>{T('リミッターを開く')}</button> : <button className="btn mt-1" onClick={() => void exec(cmd('add_effect', { track_id: id, type: 'limiter' }), 'Masterにリミッターを追加').then(r => r && onFx(r.results[0].effect_id))}>＋ {T('リミッター')}</button>}</div>;
}

export function Mixer() {
  const T = useT(), doc = useProject(s => s.doc)!, trackId = useUI(s => s.trackId), [racks, setRacks] = useState<Racks>({ io: false, ins: true, eq: false, snd: true }), [open, setOpen] = useState<string | null>(null), [panel, setPanel] = useState(true), mid = masterId(doc);
  const list = trackTree(doc).filter(n => n.t.type !== 'master'), cur = trackId && doc.tracks[trackId] ? trackId : mid, tr = doc.tracks[cur], show = (track: string, id: string) => { setUI({ trackId: track }); setOpen(id); setPanel(true); };
  return <div className="flex-1 min-h-0 flex">
    <div className="w-9 shrink-0 flex flex-col gap-1 p-1 border-r border-line">{([['io', 'I/O', '入出力'], ['ins', 'Ins', 'インサート'], ['eq', 'EQ', 'EQ'], ['snd', 'Snd', 'センド']] as const).map(([k, l, n]) => <button key={k} className={'btn !px-0 text-[10px] ' + (racks[k] ? 'on' : '')} aria-pressed={racks[k]} title={`${T(n)} ${T('の表示')}`} onClick={() => setRacks({ ...racks, [k]: !racks[k] })}>{l}</button>)}<button className={'btn !px-0 text-[10px] mt-auto ' + (panel ? 'on' : '')} aria-pressed={panel} title={T('選択チャンネルの詳細')} onClick={() => setPanel(!panel)}>{T('詳細')}</button></div>
    <div className="flex-1 min-w-0 flex overflow-x-auto">{list.map(({ id: k, t: x, up }) => { const g = x.type === 'group' ? k : up.at(-1); return <div key={k} className="flex shrink-0 border-t-[3px]" style={{ borderColor: g ? doc.tracks[g].color : 'transparent' }} title={up.length ? `${T('グループ')}: ${up.map(i => doc.tracks[i].name).join(' › ')}` : undefined}><Strip id={k} tr={x} racks={racks} sel={cur === k} onFx={e => show(k, e)} /></div>; })}{!list.length && <p className="p-4 text-dim">{T('トラックを追加するとここに並びます')}</p>}</div>
    <div className="flex border-l-2 border-line"><Strip id={mid} tr={doc.tracks[mid]} racks={racks} sel={cur === mid} onFx={e => show(mid, e)} /><Loudness id={mid} onFx={e => show(mid, e)} /></div>
    {panel && <aside className="w-[286px] shrink-0 overflow-y-auto p-1.5 flex flex-col gap-2"><div className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-[2px]" style={{ background: tr.color }} /><b className="truncate font-semibold">{tr.name}</b></div><EffectRack trackId={cur} open={open && tr.effects[open] ? open : null} onOpen={setOpen} />{tr.type !== 'master' && <Sends id={cur} tr={tr} />}</aside>}
  </div>;
}
