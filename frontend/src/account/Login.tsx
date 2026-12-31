import { lazy, Suspense, useState, type ReactNode } from 'react';
import { API } from '../api/client.ts';
import { useT } from '../i18n.ts';
import { useSession } from './session.ts';
import './en.ts';

const Landing = lazy(() => import('../landing/Landing.tsx'));   // ログイン後は使わないので、画像やフォントごと別にする
const WHY: Record<string, string> = { cancelled: 'ログインを取りやめました。', failed: 'ログインを確認できませんでした。もう一度お試しください。', disabled: 'このアカウントは停止されています。運営者に連絡してください。' };
const Links = () => { const t = useT(); return <p className="text-dim flex gap-4 justify-center"><a className="underline" href="/terms" target="_blank" rel="noreferrer">{t('利用規約')}</a><a className="underline" href="/privacy" target="_blank" rel="noreferrer">{t('プライバシーポリシー')}</a></p>; };
const Frame = ({ children }: { children: ReactNode }) => <div className="h-full overflow-auto grid place-items-center p-4"><main className="w-[360px] max-w-full bg-panel border border-grid rounded p-6 flex flex-col gap-4 leading-5 select-text"><div className="flex items-center gap-3"><img src="/logo.png" alt="" width={48} height={48} className="rounded-[6px]" /><h1 className="text-[18px] font-semibold">DJTK17-DTM</h1></div>{children}</main></div>;

export function Login() {
  const t = useT(), s = useSession(x => x.info), why = new URLSearchParams(location.search).get('auth') ?? '';
  if (s?.signup) return <Signup email={s.signup.email} name={s.signup.name} />;
  return <Suspense fallback={<div className="h-full bg-[#09080F]" />}><Landing alert={WHY[why] && t(WHY[why])} /></Suspense>;
}
/** 登録パスワードを持たずにログインした人が、Googleのメールアドレスのまま待機リストに入る */
function Wait({ email }: { email: string }) {
  const t = useT(), [st, set] = useState<'' | 'busy' | 'done'>(''), [err, setErr] = useState('');
  async function join() {
    set('busy'); setErr('');
    const r = await fetch(API + '/auth/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) }).catch(() => null);
    if (r?.ok) return set('done');
    setErr((await r?.json().catch(() => null))?.error?.message ?? t('待機リストに登録できませんでした。時間をおいてお試しください。')); set('');
  }
  return <section className="border-t border-grid pt-4 flex flex-col gap-2"><h2 className="text-[14px] font-semibold">{t('登録パスワードをお持ちでない方へ')}</h2>
    {st === 'done' ? <p role="status">{t('待機リストに登録しました。ご利用いただけるようになりましたら、運営者からメールでご案内します。')}</p> : <>
      <p className="text-dim">{t('{e} を待機リストに登録すると、ご利用いただけるようになった際に、運営者からメールでご案内します。登録すると、プライバシーポリシーに同意したものとみなします。', { e: email })}</p>
      {err && <p role="alert" className="text-rec">{err}</p>}
      <button className="btn primary !h-9 text-[13px]" disabled={st === 'busy'} onClick={() => void join()}>{t('待機リストに登録')}</button></>}</section>;
}
function Signup({ email, name: first }: { email: string; name: string }) {
  const t = useT(), [name, setName] = useState(first), [pw, setPw] = useState(''), [agree, setAgree] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr('');
    try { const r = await fetch(API + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password: pw, agree }) }); if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? `HTTP ${r.status}`); location.replace('/'); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  }
  const leave = () => void fetch(API + '/auth/logout', { method: 'POST' }).finally(() => location.replace('/'));
  return <Frame><h2 className="text-[14px] font-semibold">{t('新しく登録する')}</h2><p className="text-dim">{t('Googleアカウント')}: {email}</p>
    <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void go(); }}>
      <label className="flex flex-col gap-1">{t('表示名(書き出す曲の著作権者名にも使います)')}<input className="!h-8" value={name} maxLength={80} required onChange={e => setName(e.target.value)} /></label>
      <label className="flex flex-col gap-1">{t('登録パスワード')}<input className="!h-8" type="password" autoComplete="off" autoFocus value={pw} required onChange={e => setPw(e.target.value)} /><span className="text-dim">{t('運営者から受け取ったものです。Googleのパスワードは入力しないでください。')}</span></label>
      <Links /><label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={agree} onChange={e => setAgree(e.target.checked)} />{t('利用規約とプライバシーポリシーに同意します')}</label>
      {err && <p role="alert" className="text-rec">{err}</p>}
      <button className="btn primary !h-9 text-[13px]" disabled={busy || !agree || !pw || !name.trim()}>{t('登録する')}</button></form>
    <Wait email={email} />
    <button className="text-dim underline self-center" onClick={leave}>{t('別のGoogleアカウントを使う')}</button></Frame>;
}
