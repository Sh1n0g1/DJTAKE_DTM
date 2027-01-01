import { spec, withDefaults, type Effect, type ParamDef, type ParamValue } from '@engine';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { audio } from '../audio/engine.ts';
import { Canvas, drag } from '../components/canvas.tsx';
import { fmt, Knob, openMenu, Param, SEP, type MenuItem } from '../components/controls.tsx';
import { t, useT } from '../i18n.ts';
import { cmd, exec, useProject } from '../stores/project.ts';
import { fail, toast, useUI } from '../stores/ui.ts';
import './en.ts';
import { GROUPED, groupsOf, NOTE_KEYS, optionName, OPTIONS } from '../vocal/names.ts';
import '../vocal/en.ts';
import { TranceGateEditor } from './TranceGate.tsx';
import { EQ_TYPES, fx, responseDb, xf } from './eq.ts';

const NONE: Record<string, Effect> = {};
const MIX = { type: 'float', label: 'Mix', label_ja: 'Mix', default: 1, min: 0, max: 1, unit: '' } as const;
export const fxLabel = (type: string) => { const e = spec.effects[type]; return e ? useUI.getState().lang === 'ja' ? e.label_ja : e.label : type; };
export const sortedFx = (e: Record<string, Effect>) => Object.entries(e).sort((a, b) => a[1].order - b[1].order);
/** 挿す先。トラックのID、またはクリップなら clip:<ID> (エンジンのチャンネル名と同じ) */
export const clipFx = (clipId: string) => 'clip:' + clipId;
const clipOf = (at: string) => at.startsWith('clip:') ? at.slice(5) : null;
const addItem = (type: string, at: string[]): MenuItem => ({ label: fxLabel(type), onClick: () => void exec(at.map(a => cmd('add_effect', { ...(clipOf(a) ? { clip_id: clipOf(a) } : { track_id: a }), type })), `${fxLabel(type)}を追加`) });
/** ボーカル用は数が多いので、一番上の「ボーカル」にまとめる */
export const addFxMenu = (...at: string[]): MenuItem[] => { const all = Object.keys(spec.effects), vox = all.filter(k => spec.effects[k].group === 'vocal'); return [{ label: t('ボーカル'), sub: vox.map(k => addItem(k, at)) }, SEP, ...all.filter(k => !vox.includes(k)).map(k => addItem(k, at))]; };
export function fxMenu(id: string, e: Effect, index: number, count: number): MenuItem[] {
  const up = (p: object, label: string) => () => void exec(cmd('update_effect', { effect_id: id, ...p }), label);
  return [{ label: t('バイパス'), checked: e.bypass, onClick: up({ bypass: !e.bypass }, 'エフェクトのバイパス') }, { label: t('上へ'), disabled: index === 0, onClick: up({ index: index - 1 }, 'エフェクトの並べ替え') }, { label: t('下へ'), disabled: index >= count - 1, onClick: up({ index: index + 1 }, 'エフェクトの並べ替え') }, SEP, { label: t('削除'), danger: true, onClick: () => void exec(cmd('remove_effect', { effect_id: id }), 'エフェクトを削除') }];
}

const BANDS: [string, string, string | null, string | null, string][] = [['low', 'low_freq', 'low_gain', null, '#E8B04B'], ['mid1', 'mid1_freq', 'mid1_gain', 'mid1_q', '#5CC8B2'], ['mid2', 'mid2_freq', 'mid2_gain', 'mid2_q', '#7C9EF2'], ['high', 'high_freq', 'high_gain', null, '#E57AA8'], ['hp', 'hp_freq', null, null, '#B8A6BC'], ['lp', 'lp_freq', null, null, '#B8A6BC']];
/** EQカーブ。点をドラッグで周波数とゲイン、ホイールでQを変更する。 */
export function EqCurve({ trackId, id, e, height = 120, interactive = true }: { trackId: string; id: string; e: Effect; height?: number; interactive?: boolean }) {
  const [live, setLive] = useState<Record<string, number> | null>(null), ref = useRef<HTMLCanvasElement>(null), wheel = useRef<ReturnType<typeof setTimeout>>(undefined);
  const p = { ...withDefaults(spec.effects[e.type].params, e.params), ...live } as any, R = e.type === 'eq' ? 24 : 36, y = (db: number, h: number) => h / 2 - db / R * h / 2;
  const nodes = e.type === 'eq' ? BANDS.filter(b => b[0] === 'hp' ? p.hp_on : b[0] === 'lp' ? p.lp_on : true) : [['f', 'freq', null, 'q', '#00FFE1'] as (typeof BANDS)[number]];
  const hit = (cx: number, cy: number) => { const c = ref.current!, r = c.getBoundingClientRect(); let best: (typeof BANDS)[number] | null = null, d = 14; for (const b of nodes) { const q = Math.hypot(fx(p[b[1]], r.width) - (cx - r.left), y(b[2] ? p[b[2]] : 0, r.height) - (cy - r.top)); if (q < d) { d = q; best = b; } } return best; };
  const save = (params: Record<string, number>) => exec(cmd('update_effect', { effect_id: id, params }), 'EQを調整').then(() => setLive(null));
  return <div style={{ height }} className="bg-app rounded-[3px] overflow-hidden"><Canvas canvasRef={ref} className={interactive ? 'touch-none cursor-crosshair' : ''} aria-label="EQ"
    onWheel={ev => { if (!interactive) return; const b = hit(ev.clientX, ev.clientY); if (!b?.[3]) return; const v = Math.min(18, Math.max(.1, p[b[3]] * (ev.deltaY < 0 ? 1.12 : 1 / 1.12))), n = { ...live, [b[3]]: v }; setLive(n); audio.live(trackId, `fx:${id}:${b[3]}`, v); clearTimeout(wheel.current); wheel.current = setTimeout(() => void save(n), 350); }}
    onPointerDown={ev => {
      if (!interactive || ev.button) return; const b = hit(ev.clientX, ev.clientY); if (!b) return; const r = ref.current!.getBoundingClientRect(), x0 = fx(p[b[1]], r.width), g0 = b[2] ? p[b[2]] : 0; let n: Record<string, number> = {};
      drag(ev, (dx, dy) => { n = { [b[1]]: Math.min(20000, Math.max(20, xf(x0 + dx, r.width))) }; if (b[2]) n[b[2]] = Math.min(24, Math.max(-24, g0 - dy / r.height * 2 * R)); setLive(n); for (const k in n) audio.live(trackId, `fx:${id}:${k}`, n[k]); }, () => { if (Object.keys(n).length) void save(n); });
    }}
    draw={(g, w, h) => {
      g.strokeStyle = '#391F3A'; g.lineWidth = 1; g.beginPath(); for (const f of [100, 1000, 10000]) { const x = Math.round(fx(f, w)) + .5; g.moveTo(x, 0); g.lineTo(x, h); } for (const d of [-12, 0, 12]) { const v = Math.round(y(d, h)) + .5; g.moveTo(0, v); g.lineTo(w, v); } g.stroke();
      if (interactive) { g.fillStyle = '#B8A6BC'; g.font = '9px sans-serif'; for (const [f, s] of [[100, '100'], [1000, '1k'], [10000, '10k']] as const) g.fillText(s, fx(f, w) + 2, h - 2); g.fillText('+12', 2, y(12, h) - 2); g.fillText('-12', 2, y(-12, h) - 2); }
      const fs = Float64Array.from({ length: Math.ceil(w) + 1 }, (_, i) => xf(i, w)), r = responseDb(e.type, p, fs, e.mix); g.strokeStyle = e.bypass ? '#725773' : '#00FFE1'; g.lineWidth = interactive ? 1.5 : 1; g.beginPath(); r.forEach((d, i) => { const v = y(Math.max(-R * 1.2, d), h); i ? g.lineTo(i, v) : g.moveTo(i, v); }); g.stroke();
      if (interactive) for (const b of nodes) { g.fillStyle = b[4]; g.beginPath(); g.arc(fx(p[b[1]], w), y(b[2] ? p[b[2]] : 0, h), 4.5, 0, 7); g.fill(); }
    }} /></div>;
}

function PresetBar({ id, e }: { id: string; e: Effect }) {
  const T = useT(), kind = `effect:${e.type}`, [mine, setMine] = useState<{ id: string; name: string; data: any }[]>([]), [naming, setNaming] = useState(false), defs = spec.effects[e.type].params;
  const load = () => api.get(`/presets?kind=${encodeURIComponent(kind)}`).then(r => setMine(r.presets)).catch(fail);
  useEffect(() => { void load(); }, [kind]);
  const apply = (name: string, params: Record<string, ParamValue>, mix?: number) => {
    const all = withDefaults(defs, params); for (const k in defs) if (defs[k].type === 'track') delete all[k]; // サイドチェーン先はプロジェクトごとに違うので触らない
    void exec(cmd('update_effect', { effect_id: id, params: all, ...(mix === undefined ? {} : { mix }) }), `プリセット: ${name}`);
  };
  const save = async (name: string) => { setNaming(false); if (!name.trim()) return; const params = withDefaults(defs, e.params); for (const k in defs) if (defs[k].type === 'track') delete params[k]; try { await api.post('/presets', { kind, name: name.trim(), data: { params, mix: e.mix } }); toast(t('プリセットを保存しました'), 'ok'); void load(); } catch (x) { fail(x); } };
  const items = (): MenuItem[] => [{ label: T('初期値'), onClick: () => apply('初期値', {}) }, ...Object.entries(spec.effects[e.type].presets).map(([n, p]) => ({ label: n, onClick: () => apply(n, p) })), ...(mine.length ? [SEP] : []), ...mine.map(m => ({ label: m.name, sub: [{ label: T('適用'), onClick: () => apply(m.name, m.data.params ?? {}, m.data.mix) }, { label: T('削除'), danger: true, onClick: () => void api.del(`/presets/${m.id}`).then(load).catch(fail) }] }))];
  return <div className="flex gap-1">{naming ? <input autoFocus className="flex-1 min-w-0" placeholder={T('プリセット名')} aria-label={T('プリセット名')} onBlur={() => setNaming(false)} onKeyDown={ev => { ev.stopPropagation(); if (ev.key === 'Enter') void save(ev.currentTarget.value); if (ev.key === 'Escape') setNaming(false); }} />
    : <><button className="btn flex-1" onClick={ev => openMenu(ev, items())}>{T('プリセット')} ▾</button><button className="btn" onClick={() => setNaming(true)}>{T('保存')}</button></>}</div>;
}

/** 「自分で選ぶ」の音階。鍵盤の形で、使う音を選ぶ */
function ScaleKeys({ p, set }: { p: Record<string, ParamValue>; set: (k: string, v: ParamValue) => void }) {
  const T = useT(), none = NOTE_KEYS.every(k => p[k] === false);
  return <div className="flex flex-col gap-0.5"><span className="lbl">{T('使う音')}</span><div className="flex gap-px" role="group" aria-label={T('使う音')}>{NOTE_KEYS.map((k, i) => { const on = p[k] !== false, black = spec.keys[i].length > 1; return <button key={k} aria-pressed={on} aria-label={spec.keys[i]} title={`${spec.keys[i]}: ${on ? T('使う') : T('使わない')}`} className={`w-[22px] flex flex-col justify-end items-center text-[10px] rounded-b-[2px] border ${black ? 'h-7' : 'h-10'} ${on ? 'bg-accent text-app border-accent' : black ? 'bg-app text-dim border-grid' : 'bg-bar text-dim border-grid'}`} onClick={() => set(k, !on)}><span>{on ? '●' : ''}</span>{spec.keys[i]}</button>; })}</div>{none && <span className="text-warn">{T('1つも選んでいない時は、全部の音を使います')}</span>}</div>;
}
export function EffectEditor({ trackId, id, e }: { trackId: string; id: string; e: Effect }) {
  const defs = spec.effects[e.type].params, p = withDefaults(defs, e.params), auto = useProject(s => s.doc!.tracks[trackId]?.automation);
  const set = (k: string, v: ParamValue) => void exec(cmd('update_effect', { effect_id: id, params: { [k]: v } }), `${fxLabel(e.type)}: ${useUI.getState().lang === 'ja' ? defs[k].label_ja : defs[k].label}`);
  const vocal = spec.effects[e.type].group === 'vocal', automated = Object.keys(defs).filter(k => auto?.[`fx:${id}:${k}`]?.length), groups = GROUPED.includes(e.type) ? groupsOf(e.type, e.params, automated) : [{ keys: Object.keys(defs).filter(k => !defs[k].only || defs[k].only === (clipOf(trackId) ? 'clip' : 'track')) } as ReturnType<typeof groupsOf>[number]];
  const cell = (k: string, d: ParamDef, voice?: number) => <div key={k} className={auto?.[`fx:${id}:${k}`] ? 'outline outline-1 outline-warn rounded-[3px]' : ''} title={auto?.[`fx:${id}:${k}`] ? t('オートメーションあり: 再生中はカーブの値が優先されます') : undefined}><Param def={voice ? { ...d, label: d.label.replace(/^(Voice |V)\d+ /, ''), label_ja: d.label_ja.replace(/^声\d+ /, '') } : d} value={p[k]} onChange={v => set(k, v)} onLive={v => audio.live(trackId, `fx:${id}:${k}`, v)} names={vocal ? o => OPTIONS[o] ? t(optionName(k, o)) : o : undefined} /></div>;
  const mix = <Knob def={MIX} value={e.mix} onChange={v => void exec(cmd('update_effect', { effect_id: id, mix: v }), 'Wet/Dry')} onLive={v => audio.live(trackId, `fx:${id}:mix`, v)} />;
  return <div className="p-1.5 flex flex-col gap-1.5 bg-app/40">
    <PresetBar id={id} e={e} />
    {EQ_TYPES.includes(e.type) && <EqCurve trackId={trackId} id={id} e={e} />}
    {e.type === 'trance_gate' ? <TranceGateEditor trackId={trackId} id={id} e={e} /> : groups.map((g, i) => { const n = g.voice, on = n !== undefined && !!p[`v${n}_on`]; return <div key={i} role={n ? 'group' : undefined} aria-label={n ? `${t('声')}${n}` : undefined} className={n ? 'border-t border-grid pt-1 flex flex-col gap-1' : 'flex flex-col gap-1.5'}>
      {n && <button className={'btn !h-5 self-start ' + (on ? 'on' : '')} aria-pressed={on} onClick={() => set(`v${n}_on`, !on)}>{t('声')}{n}: {on ? t('オン') : t('オフ')}</button>}
      {g.keys.length > 0 && <div className="flex flex-wrap gap-x-1 gap-y-1.5">{g.keys.map(k => cell(k, defs[k], n))}{!n && mix}</div>}
      {g.notes && <ScaleKeys p={p} set={set} />}</div>; })}
  </div>;
}

/** トラック・クリップのインサート一覧。ヘッダーをドラッグして並べ替え、クリックで全パラメータを開く。 */
export function EffectRack({ trackId, open: ext, onOpen }: { trackId: string; open?: string | null; onOpen?: (id: string | null) => void }) {
  const T = useT(), effects = useProject(s => clipOf(trackId) ? s.doc?.clips[clipOf(trackId)!] && (s.doc.clips[clipOf(trackId)!].effects ?? NONE) : s.doc?.tracks[trackId]?.effects), [own, setOwn] = useState<string | null>(null), [over, setOver] = useState(-1), from = useRef<string | null>(null);
  if (!effects) return null;
  const list = sortedFx(effects), open = ext !== undefined ? ext : own, setOpen = onOpen ?? setOwn;
  return <div className="flex flex-col gap-1">
    {list.map(([id, e], i) => <div key={id} className={`border rounded-[3px] overflow-hidden shrink-0 ${over === i ? 'border-accent' : 'border-grid'}`} onDragOver={ev => { if (from.current) { ev.preventDefault(); setOver(i); } }} onDrop={ev => { ev.preventDefault(); const f = from.current; setOver(-1); if (f && f !== id) void exec(cmd('update_effect', { effect_id: f, index: i }), 'エフェクトの並べ替え'); }}>
      <div draggable className="h-6 flex items-center gap-1 px-1 bg-bar cursor-grab" onDragStart={ev => { from.current = id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', id); }} onDragEnd={() => { from.current = null; setOver(-1); }} onContextMenu={ev => openMenu(ev, fxMenu(id, e, i, list.length))}>
        <button className={`w-4 h-4 rounded-full border shrink-0 ${e.bypass ? 'border-dim' : 'bg-accent border-accent'}`} aria-label={T('エフェクトのオン・オフ')} aria-pressed={!e.bypass} title={e.bypass ? T('バイパス中') : T('有効')} onClick={() => void exec(cmd('update_effect', { effect_id: id, bypass: !e.bypass }), 'エフェクトのバイパス')} />
        <button className={`flex-1 min-w-0 truncate text-left h-6 ${e.bypass ? 'text-dim' : ''}`} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>{fxLabel(e.type)}</button>
        {e.mix < 1 && <span className="lbl num">{fmt(e.mix * 100)}%</span>}
        <button className="text-dim hover:text-ink px-1" aria-label={T('エフェクトのメニュー')} onClick={ev => openMenu(ev, fxMenu(id, e, i, list.length))}>⋯</button></div>
      {open === id && <EffectEditor trackId={trackId} id={id} e={e} />}</div>)}
    <button className="btn" onClick={ev => openMenu(ev, addFxMenu(trackId))}>＋ {T('エフェクト')}</button>
  </div>;
}
