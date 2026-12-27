import { useT } from '../i18n.ts';
import './en.ts';
import { openLessons } from './store.ts';
/** 各パネルの「？」。関係するレッスンを上に並べて開く */
export function HelpButton({ panel }: { panel: string }) { const t = useT(); return <button className="btn !h-5 !px-1.5 ml-auto self-center mr-1 shrink-0" data-tour={'help:' + panel} aria-label={t('この画面のチュートリアル')} title={t('この画面のチュートリアル')} onClick={() => openLessons('panel:' + panel)}>？</button>; }
