import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { Loading } from '../components/Spinner.tsx';
import { useT } from '../i18n.ts';
import { fail } from '../stores/ui.ts';

interface Row { model: string; name: string; requests: number; input: number; output: number; cache_read: number; cache_write: number; usd: number | null }
interface Data { month: string; this_month: Row[]; total: Row[] }
export const dollars = (n: number) => n > 0 && n < .0001 ? '<$0.0001' : `$${n.toFixed(n < 1 ? 4 : 2)}`;
const COLS = ['requests', 'input', 'cache_write', 'cache_read', 'output'] as const, HEAD = ['依頼', '入力', 'キャッシュ書込', 'キャッシュ読込', '出力'];

/** AIチャットで使ったトークン数と料金の目安。モデルごと */
export function Usage({ focus }: { focus: boolean }) {
  const t = useT(), [d, set] = useState<Data | null>(null), [all, setAll] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => { api.get<Data>('/me/ai-usage').then(set).catch(fail); }, []); useEffect(() => { if (d && focus) box.current?.scrollIntoView({ block: 'center' }); }, [d, focus]);
  if (!d) return <p className="text-dim"><Loading text={t('読み込んでいます…')} /></p>;
  const rows = all ? d.total : d.this_month, sum = rows.some(r => r.usd == null) ? null : rows.reduce((a, r) => a + r.usd!, 0), money = (n: number | null) => n == null ? t('不明') : dollars(n);
  return <div ref={box} className="flex flex-col gap-2"><div className="flex gap-1" role="group" aria-label={t('集計する期間')}>{[false, true].map(x => <button key={String(x)} className={`btn ${x === all ? 'primary' : ''}`} aria-pressed={x === all} onClick={() => setAll(x)}>{t(x ? '累計' : '今月')}</button>)}</div>
    {!rows.length ? <p className="text-dim">{t('まだ使っていません。')}</p> : <div className="overflow-x-auto"><table className="w-full border-collapse whitespace-nowrap [&_td]:py-1 [&_td]:pl-2 [&_th]:pl-2 [&_th]:py-1 [&_tr>*:first-child]:pl-0"><thead><tr className="text-dim border-b border-grid"><th className="text-left font-normal">{t('モデル')}</th>{HEAD.map(h => <th key={h} className="text-right font-normal">{t(h)}</th>)}<th className="text-right font-normal">{t('料金の目安')}</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.model}><td>{r.name}</td>{COLS.map(c => <td key={c} className="num text-right">{r[c].toLocaleString()}</td>)}<td className="num text-right">{money(r.usd)}</td></tr>)}</tbody>
      {rows.length > 1 && <tfoot><tr className="border-t border-grid"><td>{t('合計')}</td>{COLS.map(c => <td key={c} className="num text-right">{rows.reduce((a, r) => a + r[c], 0).toLocaleString()}</td>)}<td className="num text-right">{money(sum)}</td></tr></tfoot>}</table></div>}
    <p className="text-dim">{t('単位はトークン。このアプリのAIチャットの分だけで、Claude CodeなどからMCPで使った分は含みません。料金は公開価格からの目安です。')} <a className="text-accent underline" href="https://platform.claude.com/usage" target="_blank" rel="noreferrer">{t('実際の請求を見る')}</a></p></div>;
}
