import { useUI } from './stores/ui.ts';
/** 日本語をキーにする。英訳は en に足すだけでよく、無ければ日本語のまま表示する。 */
const en: Record<string, string> = {};
export const addTranslations = (t: Record<string, string>) => Object.assign(en, t);
export const t = (ja: string, vars?: Record<string, string | number>) => {
  let s = useUI.getState().lang === 'en' ? en[ja] ?? ja : ja;
  if (vars) for (const k in vars) s = s.replaceAll(`{${k}}`, String(vars[k]));
  return s;
};
/** 言語切り替えで再描画したいコンポーネントで使う */
export const useT = () => { useUI(s => s.lang); return t; };
