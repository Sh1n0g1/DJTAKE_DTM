import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api/client.ts';
import { Dialog } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { fail, setUI, toast } from '../stores/ui.ts';
import { useSession, type User } from './session.ts';
import './en.ts';
import { Loading } from '../components/Spinner.tsx';
import { dollars, Usage } from './Usage.tsx';

interface Me extends User { mode: 'local' | 'public'; storage: { used: number; limit: number | null }; ai_key: string | null; ai_shared: { used: number; limit: number } | null; tokens: { id: string; name: string; created_at: number; used_at: number | null }[] }
interface Row extends User { disabled: boolean; created_at: number; projects: number; storage: number }
const mb = (n: number) => n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${Math.round(n / (1 << 20))} MB`, day = (s: number) => new Date(s * 1000).toLocaleDateString();
const Sec = ({ title, children }: { title: string; children: ReactNode }) => <section aria-label={title} className="flex flex-col gap-2 leading-5 pb-3 border-b border-grid last:border-0"><h3 className="font-semibold text-[13px]">{title}</h3>{children}</section>;
export const addCommand = (token = '<token>') => `claude mcp add --transport http waveforge ${location.origin}/mcp --header "Authorization: Bearer ${token}"`;

export function Account({ d }: { d: any }) {
  const t = useT(), [me, set] = useState<Me | null>(null), [key, setKey] = useState(''), [name, setName] = useState(''), [made, setMade] = useState(''), [bye, setBye] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const load = () => api.get<Me>('/me').then(set), close = () => setUI({ dialog: null }); useEffect(() => { load().catch(fail); }, []);
  const act = async (f: () => Promise<unknown>, ok?: string) => { setBusy(true); try { await f(); await load(); if (ok) toast(ok, 'ok'); } catch (e) { fail(e); } finally { setBusy(false); } };
  const keyed = () => useSession.setState(s => ({ keys: s.keys + 1 })), pub = me?.mode === 'public', copy = (s: string) => void navigator.clipboard.writeText(s).then(() => toast(t('コピーしました'), 'ok'), fail);
  const out = (all: boolean) => void (async () => { try { if (all) await api.post('/me/logout-all'); await fetch('/api/v1/auth/logout', { method: 'POST' }); location.replace('/'); } catch (e) { fail(e); } })();
  if (!me) return <Dialog title={t('アカウントとAPIキー')} onClose={close} width={560}><p className="text-dim"><Loading text={t('読み込んでいます…')} /></p></Dialog>;
  return <Dialog title={t('アカウントとAPIキー')} onClose={close} width={560} footer={<button className="btn" onClick={close}>{t('閉じる')}</button>}>
    {pub && <Sec title={t('ログイン中')}><p className="select-text">{me.name} <span className="text-dim">{me.email}</span>{me.admin && ` (${t('管理者')})`}</p><div className="flex gap-2"><button className="btn" onClick={() => out(false)}>{t('ログアウト')}</button><button className="btn" onClick={() => out(true)}>{t('すべての端末からログアウト')}</button></div></Sec>}
    <Sec title={t('AnthropicのAPIキー')}>
      <p>{t('AIチャットで使います。利用料金は、このキーの持ち主にAnthropicから請求されます。')} <a className="text-accent underline" href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">{t('キーを発行する')}</a></p>
      {me.ai_key ? <div className="flex items-center gap-2"><span className="num flex-1">sk-ant-…{me.ai_key}</span><button className="btn danger" disabled={busy} onClick={() => void act(() => api.del('/me/ai-key').then(keyed), t('APIキーを消しました'))}>{t('キーを消す')}</button></div>
        : <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void act(() => api.put('/me/ai-key', { key }).then(() => { setKey(''); keyed(); }), t('APIキーを登録しました')); }}><input autoFocus={d.focus === 'key'} type="password" autoComplete="off" aria-label={t('AnthropicのAPIキー')} placeholder="sk-ant-…" className="flex-1" value={key} onChange={e => setKey(e.target.value)} /><button className="btn primary" disabled={busy || !key.trim()}>{t('確認して登録')}</button></form>}
      {me.ai_shared && <p data-testid="ai-shared">{t('登録しなくても、Haiku 5.5は無料で使えます。登録すると、Sonnet 5.6とOpus 5.6も選べます。')} <span className="text-dim">{t('今月の無料分: {u} / {l}', { u: dollars(me.ai_shared.used), l: dollars(me.ai_shared.limit) })}</span></p>}
      <p className="text-dim">{t('キーは暗号化してサーバーに保存し、画面には末尾の4文字だけを表示します。')}{!pub && ` ${t('登録しない間は、.env のキーを使います。')}`}</p></Sec>
    <Sec title={t('AIチャットの使用量')}><Usage focus={d.focus === 'usage'} /></Sec>
    {pub && <Sec title={t('MCP・REST用のトークン')}><p>{t('Claude Codeなどから、あなたの曲を操作するための鍵です。持っている人は、あなたの曲と素材を読み書きできます。')}</p>
      {me.tokens.map(x => <div key={x.id} className="flex items-center gap-2"><span className="flex-1 truncate">{x.name} <span className="text-dim">{t('作成')} {day(x.created_at)} / {x.used_at ? `${t('最後に使用')} ${day(x.used_at)}` : t('未使用')}</span></span><button className="btn danger" disabled={busy} onClick={() => void act(() => api.del(`/me/tokens/${x.id}`), t('取り消しました'))}>{t('取り消す')}</button></div>)}
      {made && <div className="border border-accent rounded p-2 flex flex-col gap-2" data-testid="new-token"><b>{t('いまだけ表示します。閉じる前にコピーしてください。')}</b><pre className="num bg-app p-2 rounded select-text whitespace-pre-wrap break-all" data-selectable>{addCommand(made)}</pre><div className="flex gap-2"><button className="btn primary" onClick={() => copy(addCommand(made))}>{t('登録コマンドをコピー')}</button><button className="btn" onClick={() => copy(made)}>{t('トークンだけコピー')}</button></div></div>}
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void act(() => api.post('/me/tokens', { name }).then(r => { setMade(r.token); setName(''); })); }}><input className="flex-1" maxLength={80} aria-label={t('トークンの名前')} placeholder={t('名前(例: 自宅のClaude Code)')} value={name} onChange={e => setName(e.target.value)} /><button className="btn" disabled={busy}>{t('トークンを作る')}</button></form></Sec>}
    <Sec title={t('使っている容量')}><p>{mb(me.storage.used)}{me.storage.limit != null && ` / ${mb(me.storage.limit)}`}</p>{me.storage.limit != null && <progress className="w-full h-2" max={me.storage.limit} value={me.storage.used} />}
      <div><button className="btn" disabled={busy} onClick={() => setUI({ dialog: { type: 'confirm', title: t('サーバーに残っている書き出しを消す'), text: t('これまでに書き出した音声と試聴用のファイルを、サーバーから消します。ダウンロード済みのファイルと、曲そのものは消えません。'), onOk: () => api.del('/exports').then(r => toast(t('{n}個のファイルを消しました', { n: r.deleted }), 'ok')).catch(fail) } })}>{t('サーバーに残っている書き出しを消す…')}</button></div></Sec>
    {me.admin && pub && <><Waiting copy={copy} /><Users /></>}
    {pub && !me.admin && <Sec title={t('退会')}>{bye === null ? <div><button className="btn danger" onClick={() => setBye('')}>{t('退会する…')}</button></div> : <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void (async () => { setBusy(true); try { await api.del('/me', { email: bye }); localStorage.clear(); location.replace('/'); } catch (x) { fail(x); setBusy(false); } })(); }}>
      <p>{t('曲、素材、書き出し、AIとの会話、トークン、APIキーをすべて消します。元に戻せません。続けるには、メールアドレスを入力してください。')}</p><div className="flex gap-2"><input className="flex-1" aria-label={t('メールアドレス')} placeholder={me.email} value={bye} onChange={e => setBye(e.target.value)} /><button type="button" className="btn" onClick={() => setBye(null)}>{t('キャンセル')}</button><button className="btn danger" disabled={busy || bye.trim().toLowerCase() !== me.email}>{t('すべて消して退会')}</button></div></form>}</Sec>}
  </Dialog>;
}
function Users() {
  const t = useT(), [us, set] = useState<Row[] | null>(null), load = () => void api.get('/admin/users').then(r => set(r.users)).catch(fail); useEffect(load, []);
  return <Sec title={t('利用者の管理')}>{us?.map(u => <div key={u.id} className="flex items-center gap-2"><span className={'flex-1 min-w-0 select-text ' + (u.disabled ? 'text-dim' : '')}><span className="block truncate">{u.name} {u.admin && `(${t('管理者')})`}{u.disabled && `(${t('停止中')})`}</span><span className="block truncate text-dim">{u.email} / {t('{n}曲', { n: u.projects })} / {mb(u.storage)}</span></span>{!u.admin && <button className={'btn ' + (u.disabled ? '' : 'danger')} onClick={() => void api.patch(`/admin/users/${u.id}`, { disabled: !u.disabled }).then(load).catch(fail)}>{t(u.disabled ? '再開する' : '停止する')}</button>}</div>)}<p className="text-dim">{t('停止すると、その人はすぐに使えなくなります。データは残ります。')}</p></Sec>;
}
function Waiting({ copy }: { copy: (s: string) => void }) {
  const t = useT(), [ws, set] = useState<{ id: string; email: string; created_at: number }[] | null>(null), load = () => void api.get('/admin/waitlist').then(r => set(r.waitlist)).catch(fail); useEffect(load, []);
  return <Sec title={t('待機リスト')}>{ws && !ws.length && <p className="text-dim">{t('待っている人はいません。')}</p>}
    {!!ws?.length && <><div className="max-h-40 overflow-auto flex flex-col gap-1">{ws.map(w => <div key={w.id} className="flex items-center gap-2"><span className="flex-1 min-w-0 truncate select-text">{w.email} <span className="text-dim">{day(w.created_at)}</span></span><button className="btn danger" onClick={() => { if (confirm(t('{e} を待機リストから消します。元に戻せません。', { e: w.email }))) void api.del(`/admin/waitlist/${w.id}`).then(load).catch(fail); }}>{t('消す')}</button></div>)}</div>
      <div><button className="btn" onClick={() => copy(ws.map(w => w.email).join('\n'))}>{t('全員のアドレスをコピー')} ({ws.length})</button></div>
      <p className="text-dim">{t('案内のメールは自動では送られません。アドレスをコピーして、登録パスワードと一緒に送ってください。登録が済むと、一覧から消えます。')}</p></>}</Sec>;
}
