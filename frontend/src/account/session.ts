import { create } from 'zustand';
export interface User { id: string; name: string; email: string; admin: boolean }
/** mode=local は、自分のPCだけで使うログイン無しの動き。public はサーバーで公開した時 */
export interface Session { mode: 'local' | 'public'; user: User | null; signup?: { email: string; name: string } | null; max_upload_mb: number; /** 歌声を使える人 (公開モードだけ) */ vocal?: 'admin' | 'all' | 'off' }
export const useSession = create<{ info: Session | null; /** APIキーを変えた回数。AIの画面が設定を読み直す合図 */ keys: number }>(() => ({ info: null, keys: 0 }));
export const isPublic = () => useSession.getState().info?.mode === 'public';
const USER = 'waveforge-user';
/** 同じブラウザで別の人がログインしたら、前の人の記録(最後に開いた曲、進み具合など)を消してから読み込み直す */
export function accept(info: Session) {
  if (info.mode === 'public' && info.user) {
    const old = localStorage.getItem(USER);
    if (old && old !== info.user.id) { for (const k of Object.keys(localStorage)) if (/^(waveforge|wf)-/.test(k)) localStorage.removeItem(k); localStorage.setItem(USER, info.user.id); location.reload(); return; }
    localStorage.setItem(USER, info.user.id);
  }
  useSession.setState({ info });
}
