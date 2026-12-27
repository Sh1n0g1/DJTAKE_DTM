import { packs, spec, type PackInstrument, type ParamDef, type ParamValue } from '@engine';
import { useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import type { Slice, SliceSession } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { Num, Param } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec, onServer, useProject } from '../stores/project.ts';
import { run, setUI, useUI } from '../stores/ui.ts';
import { press, release } from './play.ts';
import { dropZone, MEDIA, MediaPick, ParamGroup, PresetBar, readDrop, recentSessions, roundParam, SLICE, type MediaDrop } from './shared.tsx';

const G: [string, (k: string) => boolean][] = [['オシレーター', k => /^(osc|unison|detune|spread|sub_|noise_|fm_)/.test(k)], ['音量', k => /^(attack|decay|sustain|release|gain|velocity|drive|burst)/.test(k)], ['フィルター', k => /^(filter|cutoff|resonance|fenv|keytrack)/.test(k)], ['ピッチ', k => /^(penv|fixed|mono|portamento)/.test(k)], ['LFO', k => k.startsWith('lfo')]];
export function SynthPanel({ id }: { id: string }) {
  const t = useT(), tr = useProject(s => s.doc!.tracks[id]), i = tr.instrument!; if (i.type === 'pack') return null;
  if (i.type === 'drumkit') return <div className="p-2 flex flex-col gap-2"><span className="lbl">{t('内蔵ドラムキット。音ごとに合成しています。パラメータはありません。')}</span><button className="btn self-start" onClick={() => setUI({ rightTab: 'instruments', showRight: true })}>{t('音源ブラウザを開く')}</button></div>;
  const defs = spec.synth.params, set = (k: string, v: ParamValue) => void exec(cmd('update_track', { track_id: id, instrument_params: { [k]: v } }), `${tr.name}: ${defs[k].label_ja}`);
  return <div className="p-2 overflow-auto flex-1 flex flex-col gap-2"><PresetBar kind="synth" builtin={Object.keys(spec.synth.presets)} current={i.preset} snapshot={() => i.params} onLoad={p => void exec(cmd('update_track', { track_id: id, instrument: { type: 'synth', preset: p.name, params: p.data ?? {} } }), `プリセット: ${p.name}`)} />
    <div className="flex flex-wrap gap-x-5 gap-y-2">{G.map(([n, f]) => <div key={n} className="max-w-[460px]"><ParamGroup title={t(n)} defs={defs} keys={Object.keys(defs).filter(f)} values={i.params} onChange={set} onLive={(k, v) => audio.live(id, 'inst:' + k, v)} /></div>)}</div></div>;
}

function Slices({ onPick }: { onPick: (s: Slice) => void }) {
  const t = useT(), open = useUI(s => s.slicerSession), recent = recentSessions(), [sid, set] = useState(recent[0]?.id ?? ''), [s, setS] = useState<SliceSession | null>(null);
  useEffect(() => { setS(null); if (sid) api.get(`/slice-sessions/${sid}`).then(setS).catch(() => {}); }, [sid, open]);
  if (!recent.length) return <p className="lbl">{t('素材を自動スライスすると、ここからパッドへドラッグできます')}</p>;
  return <div className="flex flex-col gap-1 min-h-0"><div className="flex gap-1"><select aria-label={t('スライス元')} className="flex-1 min-w-0" value={sid} onChange={e => set(e.target.value)}>{recent.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select><button className="btn" onClick={() => setUI({ slicerSession: sid })}>{t('編集')}</button></div>
    <div className="flex flex-wrap gap-1 overflow-auto content-start">{s?.slices.filter(x => x.enabled).map(x => <button key={x.id} draggable className="btn !h-5 text-[11px] cursor-grab" title={t('クリックで試聴、ダブルクリックで選択中のパッドへ、ドラッグで任意のパッドへ')} onDragStart={e => e.dataTransfer.setData(SLICE, JSON.stringify({ slice_id: x.id, name: x.name }))} onClick={() => run(audio.preview(x.source_media_id, x.start_frame, x.end_frame, { reverse: x.reverse, gainDb: x.gain_db }))} onDoubleClick={() => onPick(x)}>{x.index + 1} {x.note ?? ''}</button>)}</div></div>;
}
export function PackPanel({ id }: { id: string }) {
  const t = useT(), lang = useUI(s => s.lang), doc = useProject(s => s.doc!), tr = doc.tracks[id], i = tr.instrument as PackInstrument, def = packs[i.instrument_id], [pad, setPad] = useState<string | null>(null), [st, setSt] = useState<{ status: string; message: string | null } | null>(null), [ver, bump] = useState(0);
  useEffect(() => { setPad(null); setSt(null); api.get(`/instruments/${encodeURIComponent(i.instrument_id)}`).then(setSt).catch(() => {}); }, [i.instrument_id, ver]);
  useEffect(() => onServer(m => { if (m.type === 'instruments' && m.instrument_id === i.instrument_id) bump(v => v + 1); }), [i.instrument_id]);
  if (!def) return <p className="p-3 text-warn">{t('この音源は見つかりません')}: {i.instrument_id}</p>;
  const set = (k: string, v: ParamValue) => void exec(cmd('set_instrument_params', { track_id: id, params: { [k]: roundParam(k, v) } }), `${tr.name}: ${def.params[k].label_ja}`), live = (k: string, v: number) => audio.live(id, 'inst:' + k, v);
  const replace = (p: string, x: Record<string, unknown>) => void exec(cmd('replace_pad_sample', { track_id: id, pad_id: p, ...x }), x.reset ? 'パッドを元に戻す' : 'パッドの音を差し替え');
  const drop = (p: string) => dropZone([MEDIA, SLICE], e => { const s = readDrop<{ slice_id: string }>(e, SLICE), m = readDrop<MediaDrop>(e, MEDIA); if (s) replace(p, { slice_id: s.slice_id }); else if (m) replace(p, { media_id: m.id, start: m.start ?? 0, end: m.end ?? 0 }); });
  const buses = Object.entries(doc.tracks).filter(([, x]) => x.type === 'group' || x.type === 'fx'), P = (k: string) => <div key={k} data-tour={'param:' + k} className="flex flex-col items-center gap-1"><Param def={def.params[k] as ParamDef} value={i.params[k] ?? def.params[k].default} onChange={v => set(k, v)} onLive={v => live(k, v)} />{def.params[k].steps && <div className="flex gap-0.5">{def.params[k].steps!.map(s => <button key={s} className={`btn !h-4 !px-1 text-[10px] ${Math.abs(Number(i.params[k]) - s) < 1e-4 ? 'on' : ''}`} onClick={() => set(k, s)}>{s * 100}%</button>)}</div>}</div>;
  return <div className="flex-1 min-h-0 flex flex-col">
    <div className="flex items-center gap-2 px-2 h-8 shrink-0 border-b border-line overflow-x-auto"><b className="whitespace-nowrap">{lang === 'ja' ? def.name_ja : def.name}</b><span className="lbl num">v{i.version}</span>
      <PresetBar key={def.id} kind={'pack:' + def.id} current={null} snapshot={() => ({ params: i.params, seed: i.seed, dry: i.dry, pads: i.pads })} onLoad={p => void exec(cmd('load_instrument', { track_id: id, instrument_id: 'user:' + p.id }), `プリセット: ${p.name}`)} />
      <button className="btn" onClick={() => void exec(cmd('set_instrument_params', { track_id: id, params: Object.fromEntries(Object.entries(def.params).map(([k, d]) => [k, d.default])) }), '音源を初期値に戻す')}>{t('初期値')}</button>
      <label className="flex items-center gap-1 whitespace-nowrap" title={t('内蔵の残響・ディレイ・ダッキングを外す')}><input type="checkbox" checked={i.dry} onChange={e => void exec(cmd('set_instrument_params', { track_id: id, dry: e.target.checked }), 'ドライ切り替え')} />{t('ドライ')}</label>
      <label className="flex items-center gap-1 whitespace-nowrap" title={t('同じ値なら同じ揺らぎになります')}>{t('シード')}<Num className="w-20" label={t('シード')} value={i.seed} min={0} max={2147483647} digits={0} onChange={v => void exec(cmd('set_instrument_params', { track_id: id, seed: Math.round(v) }), 'シード変更')} /></label></div>
    {st && st.status !== 'ready' && <div className="px-2 py-1 text-warn flex gap-2 items-center"><span className="flex-1">{st.message}</span><button className="btn" onClick={() => setUI({ rightTab: 'instruments', showRight: true })}>{t('音源ブラウザを開く')}</button></div>}
    <div className="flex-1 min-h-0 flex gap-3 p-2 overflow-auto"><div className="flex flex-col gap-2 min-w-[250px]"><div className="flex gap-2 p-1.5 rounded bg-app self-start">{def.macros.map(P)}</div><div className="flex flex-wrap gap-1.5 max-w-[640px]">{Object.keys(def.params).filter(k => !def.macros.includes(k)).map(P)}</div></div>
      {def.pads && <div className="flex-1 min-w-[430px] flex gap-2"><div className="flex-1 grid gap-1 content-start" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(118px,1fr))' }}>{def.pads.map(p => { const r = i.pads[p.id]; return <div key={p.id} {...drop(p.id)} className={`rounded border p-1 flex flex-col gap-1 ${pad === p.id ? 'border-accent' : 'border-grid'} ${r ? 'bg-[#66205F]' : 'bg-bar'}`} data-testid={'pad-' + p.id}>
        <button className="text-left truncate h-5" title={r?.name ?? p.name} onPointerDown={e => { if (e.button) return; setPad(p.id); const s = 'pad:' + p.id; press(s, p.note); addEventListener('pointerup', () => release(s), { once: true }); }}>{lang === 'ja' ? p.name_ja : p.name}{r && <span className="text-accent"> · {r.name || t('差し替え済み')}</span>}</button>
        <div className="flex gap-1"><select aria-label={`${p.name} ${t('出力先')}`} title={buses.length ? t('出力先') : t('グループまたはFXトラックを作ると選べます')} disabled={!buses.length && !i.pad_outputs[p.id]} className="!h-5 min-w-0 flex-1 text-[11px]" value={i.pad_outputs[p.id] ?? ''} onChange={e => void exec(cmd('set_pad_output', { track_id: id, pad_id: p.id, output: e.target.value }), 'パッドの出力先')}><option value="">{t('トラック')}</option>{buses.map(([k, x]) => <option key={k} value={k}>{x.name}</option>)}</select>{r && <button className="btn !h-5 !px-1" title={t('元の音に戻す')} onClick={() => replace(p.id, { reset: true })}>↺</button>}</div></div>; })}</div>
        <div className="w-60 shrink-0 flex flex-col gap-2" data-tour="pad:replace"><span className="lbl">{pad ? t('差し替え先: {n}', { n: def.pads.find(p => p.id === pad)?.name_ja ?? '' }) : t('パッドを選ぶか、素材をパッドへドロップすると差し替わります')}</span><MediaPick label={t('差し替え')} onPick={m => pad ? replace(pad, { media_id: m.id }) : undefined} /><Slices onPick={s => pad && replace(pad, { slice_id: s.id })} /></div></div>}</div></div>;
}
