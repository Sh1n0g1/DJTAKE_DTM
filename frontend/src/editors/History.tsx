import { useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import { useT } from '../i18n.ts';
import { redo, undo, useProject } from '../stores/project.ts';
import { fail, toast } from '../stores/ui.ts';
import './en.ts';
import { Loading } from '../components/Spinner.tsx';

interface Row { id: string; revision: number; actor: 'human' | 'ai' | 'api'; kind: string; label: string; undone: boolean; timestamp: number; commands: { type: string }[]; command_count: number; change_count: number }
interface Snap { id: string; name: string; revision: number; created_at: number }
const ACTOR = { human: '手動', ai: 'AI', api: '外部API' } as const, COL = { human: '#B8A6BC', ai: '#A98BEA', api: '#5CC8B2' } as const;
const val = (v: any): string => v?.$absent ? '—' : typeof v === 'object' && v ? v.name ?? (Array.isArray(v) ? `[${v.length}]` : JSON.stringify(v).slice(0, 90)) : typeof v === 'number' ? String(+v.toFixed(4)) : String(v);
const when = (t: number | string) => new Date(typeof t === 'number' && t < 1e12 ? t * 1000 : t).toLocaleTimeString('ja-JP');

export function History() {
  const T = useT(), pid = useProject(s => s.id)!, tick = useProject(s => s.historyTick), doc = useProject(s => s.doc)!, [actor, setActor] = useState(''), [rows, setRows] = useState<Row[]>([]), [more, setMore] = useState(false), [sel, setSel] = useState<string | null>(null), [det, setDet] = useState<any>(null), [snaps, setSnaps] = useState<Snap[]>([]), [name, setName] = useState('');
  const get = (before?: number) => api.get<{ history: Row[] }>(`/projects/${pid}/history?limit=100${actor ? `&actor=${actor}` : ''}${before ? `&before=${before}` : ''}`);
  const loadSnaps = () => api.get(`/projects/${pid}/snapshots`).then(r => setSnaps(r.snapshots)).catch(fail);
  useEffect(() => { let on = true; get().then(r => { if (on) { setRows(r.history); setMore(r.history.length === 100); } }).catch(fail); return () => { on = false; }; }, [pid, tick, actor]);
  useEffect(() => { void loadSnaps(); }, [pid]);
  useEffect(() => { let on = true; setDet(null); if (sel) api.get(`/projects/${pid}/history/${sel}`).then(d => on && setDet(d)).catch(fail); return () => { on = false; }; }, [sel]);
  const label = (path: string[]) => { const [k, id, ...r] = path, o = (doc as any)[k]?.[id]; return id ? [o?.name ?? id, ...r].join(' › ') : k; };
  return <div className="flex-1 min-h-0 flex">
    <div className="flex-1 min-w-0 flex flex-col"><div className="flex items-center gap-1 p-1"><button className="btn" onClick={undo}>{T('元に戻す')}</button><button className="btn" onClick={redo}>{T('やり直し')}</button><span className="flex-1" /><select aria-label={T('操作した人')} value={actor} onChange={e => setActor(e.target.value)}><option value="">{T('すべての操作')}</option>{Object.entries(ACTOR).map(([k, n]) => <option key={k} value={k}>{T(n)}</option>)}</select></div>
      <div className="flex-1 overflow-y-auto" role="listbox" aria-label={T('履歴')}>{rows.map(r => <button key={r.id} role="option" data-tour={'tx:' + r.id} aria-selected={sel === r.id} className={`w-full h-6 px-2 flex items-center gap-2 text-left ${sel === r.id ? 'bg-sel' : 'hover:bg-bar'} ${r.undone ? 'opacity-50' : ''}`} onClick={() => setSel(sel === r.id ? null : r.id)}><span className="num text-dim w-8">{r.revision}</span><span className="w-14 text-[11px]" style={{ color: COL[r.actor] }}>{T(ACTOR[r.actor] ?? r.actor)}</span><span className={`flex-1 truncate ${r.undone ? 'line-through' : ''}`}>{r.label}</span><span className="lbl">{T('{n}件の変更', { n: r.change_count })}</span><span className="num text-dim">{when(r.timestamp)}</span></button>)}
        {!rows.length && <p className="p-4 text-dim">{actor === 'ai' ? T('AIによる操作はまだありません') : T('操作の履歴はまだありません')}</p>}{more && <button className="btn m-2" onClick={() => get(rows[rows.length - 1].revision).then(r => { setRows([...rows, ...r.history]); setMore(r.history.length === 100); }).catch(fail)}>{T('さらに読み込む')}</button>}</div></div>
    <div className="w-[36%] shrink-0 border-l border-line overflow-auto p-2 select-text" data-selectable>{!sel ? <p className="text-dim">{T('履歴を選ぶと変更内容を表示します')}</p> : !det ? <p className="text-dim"><Loading text={T('読み込み中…')} /></p> : <><p className="mb-1">{det.label}</p><p className="lbl mb-2">{det.commands.map((c: any) => c.command_type).join(', ')}</p><table className="w-full"><tbody>{det.changes.slice(0, 300).map(([p, a, b]: any, i: number) => <tr key={i} className="border-t border-grid align-top"><td className="py-0.5 pr-2 text-dim break-all">{label(p)}</td><td className="num text-rec break-all pr-2">{val(a)}</td><td className="num text-play break-all">{val(b)}</td></tr>)}</tbody></table>{det.changes.length > 300 && <p className="lbl mt-1">{T('ほか{n}件', { n: det.changes.length - 300 })}</p>}</>}</div>
    <div className="w-[230px] shrink-0 border-l border-line p-2 flex flex-col gap-1.5 overflow-auto"><b className="font-semibold">{T('スナップショット')}</b>
      <form className="flex gap-1" onSubmit={e => { e.preventDefault(); void api.post(`/projects/${pid}/snapshots`, { name: name.trim() }).then(() => { setName(''); toast(T('スナップショットを作成しました'), 'ok'); void loadSnaps(); }).catch(fail); }}><input className="flex-1 min-w-0" aria-label={T('スナップショット名')} placeholder={T('名前')} value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.stopPropagation()} /><button className="btn" disabled={!name.trim()}>{T('作成')}</button></form>
      {snaps.map(s => <div key={s.id} className="flex items-center gap-1"><span className="flex-1 truncate" title={`rev ${s.revision} / ${when(s.created_at)}`}>{s.name}</span><button className="btn" title={T('この時点に戻す(元に戻すで取り消せます)')} onClick={() => void api.post(`/projects/${pid}/snapshots/${s.id}/restore`).then(() => toast(T('復元しました: {n}', { n: s.name }), 'ok')).catch(fail)}>{T('復元')}</button></div>)}{!snaps.length && <p className="text-dim">{T('まだありません')}</p>}</div>
  </div>;
}
