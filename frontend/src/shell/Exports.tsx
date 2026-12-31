import { useEffect, useRef, useState } from 'react';
import { api, download } from '../api/client.ts';
import { Dialog } from '../components/controls.tsx';
import { Loading } from '../components/Spinner.tsx';
import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
import { fail, setUI, useUI } from '../stores/ui.ts';
import { length, pair, size, when, type Exported, type Item } from './exports.ts';

const PAGE = 100;
/** 前に書き出したファイルの一覧。もう一度ダウンロードするか、サーバーから消す。 */
export function Exports() {
  const t = useT(), lang = useUI(s => s.lang), pid = useProject(s => s.id), [only, setOnly] = useState(false), [rows, set] = useState<Exported[] | null>(null), [total, setTotal] = useState(0), [ask, setAsk] = useState(''), [busy, setBusy] = useState(false), turn = useRef(0);
  const load = async (from: Exported[]) => {
    const n = ++turn.current; setBusy(true);
    try { const r = await api.get<{ total: number; exports: Exported[] }>(`/exports?limit=${PAGE}&offset=${from.length}${only && pid ? `&project_id=${pid}` : ''}`); if (n !== turn.current) return; const had = new Set(from.map(x => x.id)); set([...from, ...r.exports.filter(x => !had.has(x.id))]); setTotal(r.total); }
    catch (e) { if (n === turn.current) { fail(e); set(from); } } finally { if (n === turn.current) setBusy(false); }
  };
  useEffect(() => { set(null); setAsk(''); void load([]); return () => { turn.current++; }; }, [only]);
  const remove = async (x: Item) => {
    setBusy(true); setAsk('');
    for (const e of [x, x.rights]) if (e) try { await api.del(`/exports/${e.id}`); set(a => a && a.filter(y => y.id !== e.id)); setTotal(n => n - 1); } catch (err) { fail(err); break; }
    setBusy(false);
  };
  const items = rows && pair(rows);
  return <Dialog title={t('書き出したファイル')} onClose={() => setUI({ dialog: null })} width={640} footer={<button className="btn" onClick={() => setUI({ dialog: null })}>{t('閉じる')}</button>}>
    <div className="flex items-center gap-2"><label className="flex gap-2 flex-1"><input type="checkbox" checked={only} disabled={busy} onChange={e => setOnly(e.target.checked)} />{t('この曲だけ')}</label><span className="text-dim">{t('日時は {z} の時刻です', { z: Intl.DateTimeFormat().resolvedOptions().timeZone })}</span></div>
    <div className="flex flex-col max-h-[60vh] overflow-auto" role="list">
      {!items && <p className="p-2 text-dim"><Loading text={t('読み込み中…')} /></p>}{items && !items.length && total === 0 && <p className="p-2 text-dim">{t('書き出したファイルはまだありません')}</p>}
      {items?.map(x => <div key={x.id} role="listitem" className="flex items-center gap-2 px-2 py-1.5 border-b border-line hover:bg-bar">
        <div className="flex-1 min-w-0 leading-5"><p className="truncate" title={x.filename}>{x.filename}</p>
          <p className="text-dim truncate"><time className="num" dateTime={new Date(x.created_at * 1000).toISOString()}>{when(x.created_at, lang)}</time>{x.duration_sec != null && <> / <span className="num">{length(x.duration_sec)}</span></>} / {x.size == null ? <span className="text-warn">{t('ファイルが残っていません')}</span> : <span className="num">{size(x.size)}</span>} / {x.project_name ?? t(x.project_id ? '削除した曲' : '曲に属さないファイル')}</p></div>
        {ask === x.id ? <><button className="btn" onClick={() => setAsk('')}>{t('やめる')}</button><button className="btn danger" autoFocus onClick={() => void remove(x)}>{t('本当に削除')}</button></>
          : <>{x.rights?.size != null && <button className="btn" title={x.rights.filename} onClick={() => download(x.rights!.url, x.rights!.filename)}>{t('権利情報')}</button>}
            <button className="btn primary" disabled={x.size == null} aria-label={t('{n}をダウンロード', { n: x.filename })} onClick={() => download(x.url, x.filename)}>{t('ダウンロード')}</button>
            <button className="text-dim hover:text-rec px-1 disabled:opacity-30" disabled={busy} aria-label={t('{n}を削除', { n: x.filename })} onClick={() => setAsk(x.id)}>✕</button></>}</div>)}
      {rows && rows.length < total && <button className="btn self-center my-2" disabled={busy} onClick={() => void load(rows)}>{t('さらに表示')}</button>}
    </div></Dialog>;
}
