import { noteName, spec } from '@engine';
import { useCallback, useEffect, useState } from 'react';
import { api, waitJob } from '../api/client.ts';
import type { InstrumentInfo, Job, Media } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { openMenu } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec, onServer, useProject } from '../stores/project.ts';
import { fail, run, setUI, toast, ui, useUI } from '../stores/ui.ts';
import './en.ts';
import { createSampler, INST, MEDIA, playUrl, rememberSession, stopUrl, useMedia } from './shared.tsx';
import { Loading } from '../components/Spinner.tsx';

const CATS: [string, string][] = [['', 'すべて'], ['acoustic', 'ピアノ'], ['guitar', 'ギター・ベース'], ['organ', 'オルガン'], ['strings', 'ストリングス'], ['wind', '管楽器'], ['mallet', 'ハープ・木琴・ベル'], ['drums', 'ドラム'], ['chiptune', 'チップチューン'], ['future', 'Kawaii Future Bass'], ['hyperpop', 'Hyperpop'], ['synth', '基本シンセ'], ['user', '自作'], ['fav', 'お気に入り']];
type Row = Omit<InstrumentInfo, 'license'> & { license: { name: string; url: string | null; author: string; attribution_required: boolean } | null; base_instrument_id?: string };
const target = () => { const i = ui().trackId, t = i ? useProject.getState().doc?.tracks[i] : null; return t?.type === 'instrument' ? i : null; };
/** 音源をトラックに読み込む。trackIdがnullなら新しいトラックを作る。アレンジ画面へのドロップでも使える */
export async function loadInstrument(id: string, name: string, trackId: string | null = null) {
  const syn = id.startsWith('synth:') ? (id === 'synth:kit' ? { type: 'drumkit' } : { type: 'synth', preset: id.slice(6) }) : null;
  const r = await exec(syn ? (trackId ? cmd('update_track', { track_id: trackId, instrument: syn }) : cmd('create_track', { type: 'instrument', name, instrument: syn })) : cmd('load_instrument', { instrument_id: id, ...(trackId ? { track_id: trackId } : {}) }), `音源: ${name}`); if (!r) return;
  const x = r.results[0]; setUI({ trackId: trackId ?? x.track_id, lowerTab: 'sampler', showLower: true }); if (x?.warning) toast(x.warning, 'error'); return trackId ?? (x.track_id as string);
}
/** 素材を自動スライスして編集画面を開く */
export async function autoSlice(m: Pick<Media, 'id'>, body: Record<string, unknown> = {}) { const s = await run(api.post(`/media/${m.id}/auto-slice`, body)); if (s) { rememberSession(s); setUI({ slicerSession: s.id }); } }

function Detail({ r, dry, reload }: { r: Row; dry: boolean; reload: () => void }) {
  const t = useT(), [d, set] = useState<any>(null), [prog, setProg] = useState<number | null>(null), [arc, setArc] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { let on = true; set(null); if (!r.id.startsWith('synth:')) api.get(`/instruments/${encodeURIComponent(r.id)}`).then(x => on && set(x)).catch(() => {}); return () => { on = false; }; }, [r.id, r.status]);
  const hear = async (strength: number) => { setBusy(true); try { await playUrl((await api.post(`/instruments/${encodeURIComponent(r.id)}/preview`, { strength, dry, duration_ms: r.category === 'future' ? 900 : r.kind === 'sampled' && r.playable === 'keys' ? 1200 : 500 })).url); } catch (e) { fail(e); } setBusy(false); };
  const install = async (archive?: string) => { setProg(0); try { const j = await api.post<Job>(`/instruments/${encodeURIComponent(r.base_instrument_id ?? r.id)}/install`, archive ? { archive } : {}); await waitJob(j.id, setProg); toast(t('音源を導入しました'), 'ok'); } catch (e) { fail(e); } setProg(null); reload(); };
  const L = r.license, m = d?.manifest;
  return <div className="shrink-0 border-t border-line bg-bar p-2 flex flex-col gap-1.5 max-h-[46%] overflow-auto" data-testid="instrument-detail"><div className="flex items-baseline gap-2"><b className="truncate">{r.name_ja}</b><span className="lbl truncate">{r.name}</span></div>
    {!r.id.startsWith('synth:') && <div className="flex gap-1 items-center"><span className="lbl">{t('試聴')}</span>{([['弱', .25], ['中', .6], ['強', 1]] as const).map(([n, v]) => <button key={n} className="btn" disabled={busy || r.status !== 'ready'} onClick={() => hear(v)}>{t(n)}</button>)}<button className="btn" aria-label={t('停止')} onClick={stopUrl}>■</button></div>}
    <div className="flex flex-wrap gap-1"><button className="btn primary" onClick={() => void loadInstrument(r.id, r.name_ja)}>{t('新しいトラックで使う')}</button><button className="btn" disabled={!target()} title={target() ? '' : t('インストゥルメントトラックを選ぶと使えます')} onClick={() => void loadInstrument(r.id, r.name_ja, target())}>{t('選択トラックに読み込む')}</button></div>
    {r.status !== 'ready' && <div className="flex flex-col gap-1.5"><p className="text-warn select-text">{r.message}</p>{prog !== null || r.status === 'installing' ? <div className="flex items-center gap-2"><div className="h-1.5 flex-1 bg-app rounded"><div className="h-full bg-accent rounded" style={{ width: `${(prog ?? 0) * 100}%` }} /></div><span className="num">{prog === null ? t('導入中') : `${Math.round(prog * 100)}%`}</span></div>
      : <><button className="btn self-start" onClick={() => install()}>{r.status === 'error' ? t('もう一度導入する') : t('公式配布元から導入')}{m?.size ? ` (${(m.size / 1048576).toFixed(0)} MiB)` : ''}</button><div className="flex gap-1"><input className="flex-1 min-w-0" placeholder={m?.filename ?? 'archive'} title={t('data/import に置いた配布アーカイブのファイル名')} value={arc} onKeyDown={e => e.stopPropagation()} onChange={e => setArc(e.target.value)} /><button className="btn" disabled={!arc.trim()} onClick={() => install(arc.trim())}>{t('手元のファイルから')}</button></div></>}</div>}
    {d?.range && <p className="lbl">{t('音が出る範囲')}: {noteName(d.range[0])}〜{noteName(d.range[1])}</p>}
    {L && <p className="lbl select-text">{t('ライセンス')}: {L.name}{L.author ? ` / ${L.author}` : ''}{L.attribution_required ? ` (${t('公開時に作者表示が必要')})` : ''}{L.url && <> <a className="text-accent" href={L.url} target="_blank" rel="noreferrer">{t('全文')}</a></>}</p>}
    {m && <details className="lbl select-text"><summary>{t('配布情報')}</summary>{Object.entries(m).map(([k, v]) => <div key={k} className="break-all">{k}: {typeof v === 'object' ? JSON.stringify(v) : String(v)}</div>)}</details>}
    {r.playable === 'pads' && <p className="lbl">{t('読み込んだあと、下のサンプラー画面でパッドごとに自作の音へ差し替えられます')}</p>}</div>;
}
export function InstrumentBrowser() {
  const t = useT(), lang = useUI(s => s.lang), [cat, setCat] = useState(''), [q, setQ] = useState(''), [list, setList] = useState<Row[] | null>(null), [sel, setSel] = useState<string | null>(null), [dry, setDry] = useState(false), [v, bump] = useState(0), media = useMedia();
  const reload = useCallback(() => bump(n => n + 1), []);
  useEffect(() => onServer(m => { if (m.type === 'instruments') reload(); }), []);
  useEffect(() => { let on = true; const h = setTimeout(() => { const p = new URLSearchParams(); if (cat && cat !== 'fav' && cat !== 'synth') p.set('category', cat); if (q.trim()) p.set('query', q.trim()); api.get('/instruments?' + p).then(r => on && setList(r.instruments)).catch(e => { if (on) { setList([]); fail(e); } }); }, q ? 150 : 0); return () => { on = false; clearTimeout(h); }; }, [cat, q, v]);
  const base = { tags: ['synth'], kind: 'synth', version: '1', status: 'ready', message: null, favorite: false, license: null, category: 'synth' } as const;
  const syn = (cat === '' || cat === 'synth' ? [...Object.keys(spec.synth.presets).map(n => ({ ...base, id: 'synth:' + n, name: n, name_ja: n, playable: 'keys' })), { ...base, id: 'synth:kit', name: 'Drum Kit', name_ja: '内蔵ドラムキット', playable: 'pads' }] : []) as unknown as Row[];
  const rows = [...(cat === 'synth' ? [] : list ?? []).filter(r => cat !== 'fav' || r.favorite), ...syn.filter(r => (r.name + r.name_ja).toLowerCase().includes(q.trim().toLowerCase()))], cur = rows.find(r => r.id === sel);
  const fav = async (r: Row) => { await run(r.favorite ? api.del(`/instruments/${encodeURIComponent(r.id)}/favorite`) : api.put(`/instruments/${encodeURIComponent(r.id)}/favorite`)); reload(); };
  return <div className="flex-1 min-h-0 flex flex-col" data-testid="instrument-browser"><div className="p-1.5 flex flex-col gap-1.5 shrink-0"><input type="search" data-tour="inst:search" aria-label={t('音源を検索')} placeholder={t('検索(ピコピコ、キラキラ、ふわふわ…)')} value={q} onKeyDown={e => e.stopPropagation()} onChange={e => setQ(e.target.value)} />
    <div className="flex gap-1"><select className="flex-1 min-w-0" aria-label={t('カテゴリ')} value={cat} onChange={e => setCat(e.target.value)}>{CATS.map(([k, n]) => <option key={k} value={k}>{t(n)}</option>)}</select><label className="flex items-center gap-1 whitespace-nowrap" title={t('試聴のとき内蔵の残響などを外して比べる')}><input type="checkbox" checked={dry} onChange={e => setDry(e.target.checked)} />{t('ドライ')}</label></div></div>
    <div className="flex-1 min-h-0 overflow-auto" role="listbox" aria-label={t('音源')}>{!list && <p className="lbl p-2"><Loading text={t('読み込み中…')} /></p>}{list && !rows.length && cat !== 'user' && <p className="lbl p-2">{t('条件に合う音源がありません')}</p>}
      {rows.map(r => <div key={r.id} role="option" tabIndex={0} aria-selected={r.id === sel} draggable data-testid={'inst-' + r.id} className={`h-7 px-2 flex items-center gap-1.5 cursor-pointer ${r.id === sel ? 'bg-sel' : 'hover:bg-bar'}`} onClick={() => setSel(r.id)} onDoubleClick={() => void loadInstrument(r.id, r.name_ja, target())} onDragStart={e => e.dataTransfer.setData(INST, JSON.stringify({ id: r.id, name: r.name_ja }))} onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); void loadInstrument(r.id, r.name_ja, target()); } }}
        onContextMenu={e => { setSel(r.id); openMenu(e, [{ label: t('新しいトラックで使う'), onClick: () => void loadInstrument(r.id, r.name_ja) }, { label: t('選択トラックに読み込む'), disabled: !target(), onClick: () => void loadInstrument(r.id, r.name_ja, target()) }, ...(r.id.startsWith('user:') ? [{ label: t('プリセットを削除'), danger: true, onClick: () => void run(api.del('/presets/' + r.id.slice(5))).then(reload) }] : [])]); }}>
        {r.id.startsWith('synth:') ? <span className="w-4" /> : <button className={'w-4 ' + (r.favorite ? 'text-warn' : 'text-dim')} aria-label={t('お気に入り')} aria-pressed={r.favorite} onClick={e => { e.stopPropagation(); void fav(r); }}>{r.favorite ? '★' : '☆'}</button>}<span className="truncate flex-1">{lang === 'ja' ? r.name_ja : r.name}</span><span className={'text-[10px] ' + (r.status === 'ready' ? 'text-dim' : 'text-warn')}>{r.status === 'ready' ? (r.playable === 'pads' ? t('パッド') : '') : t({ not_installed: '未導入', installing: '導入中', error: 'エラー' }[r.status])}</span></div>)}
      {cat === 'user' && <><p className="lbl px-2 pt-2">{t('自作素材(パッドやサンプラーへドラッグ)')}</p>{media.filter(m => m.name.toLowerCase().includes(q.trim().toLowerCase())).map(m => <div key={m.id} draggable onDragStart={e => e.dataTransfer.setData(MEDIA, JSON.stringify({ id: m.id, name: m.name }))} className="h-7 px-2 flex items-center gap-1 hover:bg-bar cursor-grab"><button aria-label={t('試聴')} className="w-4 text-accent" onClick={() => run(audio.preview(m.id))}>▶</button><span className="truncate flex-1">{m.name}</span><button className="btn !h-5 !px-1" onClick={() => void createSampler({ id: m.id, name: m.name })}>{t('鍵盤で弾く')}</button><button className="btn !h-5 !px-1" onClick={() => void autoSlice(m)}>{t('スライス')}</button></div>)}{!media.length && <p className="lbl px-2">{t('素材がありません(右のメディアから読み込めます)')}</p>}</>}</div>
    {cur && <Detail key={cur.id} r={cur} dry={dry} reload={reload} />}</div>;
}
