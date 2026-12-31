import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
/** 読み込み中を示す、回る輪。意味は隣の文字で伝えるので、読み上げからは外す。動きを減らす設定では、回さずに明滅させる (index.css) */
export const Spinner = ({ size = 14, className = '' }: { size?: number; className?: string }) => <span aria-hidden="true" data-testid="spinner" className={'spinner ' + className} style={{ width: size, height: size, borderWidth: Math.max(2, Math.round(size / 9)) }} />;
/** 輪と文字を横に並べる */
export const Loading = ({ text, size }: { text: string; size?: number }) => <span role="status" className="inline-flex items-center gap-2"><Spinner size={size} />{text}</span>;
/** 別の曲を開いている間、画面の中央に出す。すぐ開ける時はちらつかないよう、少し待ってから現れる。操作はさえぎらない */
export function Opening() {
  const t = useT(), on = useProject(s => s.opening); if (!on) return null;
  return <div className="late fixed inset-0 z-[90] grid place-items-center pointer-events-none"><div role="status" className="flex flex-col items-center gap-3 rounded-lg bg-panel border border-grid px-8 py-6 shadow-xl text-[13px]"><Spinner size={40} />{t('曲を読み込んでいます…')}</div></div>;
}
