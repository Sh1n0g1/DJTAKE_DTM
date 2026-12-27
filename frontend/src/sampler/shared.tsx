import type { Defs, Params, ParamValue } from '@engine';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import type { Media, SliceSession } from '../api/types.ts';
import { Param } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec, useProject } from '../stores/project.ts';
import { run, setUI, toast, ui } from '../stores/ui.ts';

const INT = new Set(['polyphony', 'unison', 'burst', 'root_note', 'key_low', 'key_high', 'vel_low', 'vel_high', 'fixed_pitch', 'beats_per_bar', 'osc1_semi', 'osc2_semi', 'coarse_tune']);
export const roundParam = (k: string, v: ParamValue) => typeof v === 'number' ? (INT.has(k) ? Math.round(v) : +v.toFixed(4)) : v;
export function ParamGroup({ title, defs, keys, values, onChange, onLive }: { title?: string; defs: Defs; keys: string[]; values: Params; onChange: (k: string, v: ParamValue) => void; onLive?: (k: string, v: number) => void }) {
  return <fieldset className="flex flex-wrap gap-x-1 gap-y-1.5 content-start items-start min-w-0">{title && <legend className="lbl font-semibold pb-1">{title}</legend>}
    {keys.map(k => <Param key={k} def={defs[k]} value={values[k] ?? defs[k].default} onChange={v => onChange(k, roundParam(k, v))} onLive={onLive && (v => onLive(k, v))} />)}</fieldset>;
}

export interface PresetRow { id: string; kind: string; name: string; data: any }
export function usePresets(kind: string) {
  const [list, set] = useState<PresetRow[]>([]), load = useCallback(() => api.get(`/presets?kind=${encodeURIComponent(kind)}`).then(r => set(r.presets)).catch(() => {}), [kind]);
  useEffect(() => { set([]); void load(); }, [load]); return { list, load };
}
/** 内蔵プリセットと保存したプリセットの選択・保存・削除 */
export function PresetBar({ kind, builtin = [], current, onLoad, snapshot, onSaved }: { kind: string; builtin?: string[]; current?: string | null; onLoad: (p: { name: string; data?: any; id?: string }) => void; snapshot: () => any; onSaved?: () => void }) {
  const t = useT(), { list, load } = usePresets(kind), [name, setName] = useState<string | null>(null), sel = list.find(p => p.name === current)?.id ?? (current && builtin.includes(current) ? 'b:' + current : '');
  const save = async () => { const n = name?.trim(); if (!n) return; if (list.some(p => p.name === n) || builtin.includes(n)) return toast(t('同じ名前のプリセットがあります'), 'error'); if (await run(api.post('/presets', { kind, name: n, data: snapshot() }))) { setName(null); toast(t('プリセットを保存しました'), 'ok'); await load(); onSaved?.(); } };
  return <div className="flex items-center gap-1" data-tour="preset"><select aria-label={t('プリセット')} className="w-[150px]" value={sel} onChange={e => { const v = e.target.value, u = list.find(p => p.id === v); if (u) onLoad(u); else if (v) onLoad({ name: v.slice(2) }); }}>
    <option value="">{t('プリセット…')}</option>{builtin.map(b => <option key={b} value={'b:' + b}>{b}</option>)}{list.length > 0 && <optgroup label={t('保存したもの')}>{list.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}</select>
    {name === null ? <button className="btn" onClick={() => setName('')}>{t('保存…')}</button> : <><input autoFocus className="w-28" placeholder={t('プリセット名')} value={name} maxLength={100} onChange={e => setName(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') void save(); if (e.key === 'Escape') setName(null); }} /><button className="btn primary" disabled={!name.trim()} onClick={save}>{t('保存')}</button><button className="btn" onClick={() => setName(null)}>{t('取消')}</button></>}
    {list.some(p => p.id === sel) && <button className="btn danger" title={t('選択中の保存プリセットを削除')} onClick={async () => { await run(api.del(`/presets/${sel}`)); await load(); onSaved?.(); }}>{t('削除')}</button>}</div>;
}

export interface MediaDrop { id: string; name?: string; start?: number; end?: number }
export const readDrop = <T,>(e: React.DragEvent, type: string): T | null => { const s = e.dataTransfer.getData(type); if (!s) return null; try { return JSON.parse(s); } catch { return null; } };
export const MEDIA = 'application/x-wf-media', SLICE = 'application/x-wf-slice', INST = 'application/x-wf-instrument';
/** 指定した種類だけ受け付けるドロップ先 */
export const dropZone = (types: string[], f: (e: React.DragEvent) => void) => ({ onDragOver: (e: React.DragEvent) => { if (types.some(x => e.dataTransfer.types.includes(x))) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }, onDrop: (e: React.DragEvent) => { if (types.some(x => e.dataTransfer.types.includes(x))) { e.preventDefault(); e.stopPropagation(); f(e); } } });

export function useMedia() {
  const tick = useProject(s => s.mediaTick), practice = useProject(s => !!s.practice), [list, set] = useState<Media[]>([]);
  useEffect(() => { let on = true; api.get('/media?limit=500&practice=' + practice).then(r => on && set(r.media)).catch(() => {}); return () => { on = false; }; }, [tick, practice]); return list;
}
export function MediaPick({ onPick, label }: { onPick: (m: Media) => void; label: string }) {
  const t = useT(), list = useMedia(), [id, set] = useState(''), m = list.find(x => x.id === id);
  return <div className="flex gap-1 items-center"><select aria-label={t('素材')} className="w-52 min-w-0" value={id} onChange={e => set(e.target.value)}><option value="">{list.length ? t('素材を選択…') : t('素材がありません(右のメディアから読み込めます)')}</option>{list.map(x => <option key={x.id} value={x.id}>{x.name} ({x.duration_sec.toFixed(1)}s)</option>)}</select><button className="btn primary shrink-0" disabled={!m} onClick={() => m && onPick(m)}>{label}</button></div>;
}
/** 素材からサンプラーを作る。選択中が空のサンプラートラックならそこへ、それ以外は新しいトラックへ */
export async function createSampler(m: MediaDrop) {
  const d = useProject.getState().doc!, i = ui().trackId, tr = i ? d.tracks[i] : null, into = tr?.type === 'sampler' && (!tr.sampler_id || !d.samplers[tr.sampler_id]) ? i : null;
  const r = await exec([cmd('create_sampler', { name: (m.name ?? 'Sampler').slice(0, 100), zones: [{ media_id: m.id, start: m.start ?? 0, end: m.end ?? 0 }], create_track: !into }), ...(into ? [cmd('update_track', { track_id: into, sampler_id: '$0.sampler_id' })] : [])], 'サンプラーを作成'); if (!r) return;
  setUI({ trackId: into ?? r.results[0].track_id, samplerId: r.results[0].sampler_id, zoneId: r.results[0].zone_ids[0], lowerTab: 'sampler', showLower: true }); tellPitch(r.results[0].detected?.[0]);
}
export const tellPitch = (d: any) => { if (d) toast(d.note ? `ルート音を ${d.note} (${d.cents > 0 ? '+' : ''}${(+d.cents).toFixed(0)} cent) に設定しました` : '音程を判定できませんでした。ルート音を手動で指定してください', d.note ? 'ok' : 'info'); };

/** 最近開いたスライスセッション。パッド差し替えの候補に使う */
export const recentSessions = (): { id: string; name: string }[] => { try { return JSON.parse(localStorage.getItem('wf-slices') ?? '[]'); } catch { return []; } };
export const rememberSession = (s: SliceSession) => localStorage.setItem('wf-slices', JSON.stringify([{ id: s.id, name: s.media.name }, ...recentSessions().filter(x => x.id !== s.id)].slice(0, 8)));

let el: HTMLAudioElement | null = null;
/** サーバーで作ったWAVの試聴。前の試聴は止める */
export function playUrl(url: string) { el?.pause(); el = new Audio(url + (url.includes('?') ? '&' : '?') + 'inline=true'); return el.play().then(() => el!); }
export const stopUrl = () => { el?.pause(); el = null; };
