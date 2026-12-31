import { api } from '../api/client.ts';
import { useT } from '../i18n.ts';
import { fail, useUI } from '../stores/ui.ts';

interface Model { id: string; name: string; input: number | null; output: number | null; long_over: number | null; locked?: boolean }
const TAG: Record<string, string> = { 'claude-haiku-5-5': '最安', 'claude-sonnet-5-6': '標準', 'claude-opus-5-6': '高性能' }, usd = (n: number) => n < 1 ? n.toFixed(2) : String(n);

/** AIチャットのモデル選び。選択はアカウントに保存し、次の依頼から変わる */
export function ModelPicker({ cfg, busy, onPick }: { cfg: { model: string; models?: Model[]; shared?: boolean }; busy: boolean; onPick: (id: string) => void }) {
  const t = useT(), ms = cfg.models ?? [], m = ms.find(x => x.id === cfg.model); if (!ms.length) return null;
  const pick = (id: string) => { const old = cfg.model; onPick(id); api.put('/me/ai-model', { model: id }).catch(e => { onPick(old); fail(e); }); };
  return <div className="flex flex-col gap-1 min-w-0"><select aria-label={t('モデル')} className="self-start max-w-full" disabled={busy} value={cfg.model} onChange={e => pick(e.target.value)}>{ms.map(x => <option key={x.id} value={x.id} disabled={x.locked}>{x.name}{x.locked ? ` (${t('自分のキーが必要')})` : TAG[x.id] ? ` (${t(TAG[x.id])})` : ''}</option>)}</select>
    {cfg.shared ? <span className="lbl leading-4" data-testid="model-shared">{t('APIキーなしで使えます(月の上限あり)')} <button className="text-accent" onClick={() => useUI.getState().set({ dialog: { type: 'account', focus: 'key' } })}>{t('他のモデルを使う')}</button></span> : m?.input != null && m.output != null ? <span className="lbl leading-4" data-testid="model-price">{t('入力 ${i} / 出力 ${o}(100万トークン)', { i: usd(m.input), o: usd(m.output) })}{m.long_over && <><br />{t('1回の入力が{n}万トークンを超えると高くなります', { n: m.long_over / 1e4, k: m.long_over / 1e3 })}</>}</span> : null}</div>;
}
