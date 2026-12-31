import { useT } from '../i18n.ts';
import { isPhone, openPlayer } from './device.ts';
import './en.ts';
/** スマホで編集画面を開いた時だけ、いちばん上に出す案内 */
export function PhoneBar() {
  const t = useT(); if (!isPhone) return null;
  return <div className="flex items-center gap-4 px-3 py-2 bg-bar shrink-0 text-[20px]"><button className="btn primary shrink-0 !h-11 !px-4" onClick={openPlayer}>{t('再生画面に戻る')}</button><p>{t('編集画面はPC向けです。PCのブラウザで開いてください。')}</p></div>;
}
