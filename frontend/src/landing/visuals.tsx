/** ログイン前のページの絵。どれも飾りか「イメージ」で、動きはCSSのtransformとopacityだけ (landing.css)。 */
import { useT } from '../i18n.ts';

/** Lucide (ISC License, CREDITS.md)。使う分だけ輪郭を写した */
const ICONS = {
  piano: 'M18.5 8c-1.4 0-2.6-.8-3.2-2A6.87 6.87 0 0 0 2 9v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-8.5C22 9.6 20.4 8 18.5 8M2 14h20M6 14v4M10 14v4M14 14v4M18 14v4',
  wave: 'M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3',
  mic: 'M12 19v3M19 10v2a7 7 0 0 1-14 0v-2M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z',
  sliders: 'M10 8h4M12 21v-9M12 8V3M17 16h4M19 12V3M19 21v-5M3 14h4M5 10V3M5 21v-7',
  cap: 'M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0zM22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5',
  file: 'M17.5 22h.5a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v3M14 2v4a2 2 0 0 0 2 2h4M2 19a2 2 0 1 1 4 0v1a2 2 0 1 1-4 0v-4a6 6 0 0 1 12 0v4a2 2 0 1 1-4 0v-1a2 2 0 1 1 4 0',
  chat: 'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2zM7 11h10M7 15h6M7 7h8',
  play: 'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z',
  down: 'm6 9 6 6 6-6',
  out: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  monitor: 'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8M12 17v4',
};
export type IconName = keyof typeof ICONS;
export const Icon = ({ n, size = 20, fill }: { n: IconName; size?: number; fill?: boolean }) => <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[n]} /></svg>;

/** 毎回同じ形になる、音らしいでこぼこ (0〜1) */
const amp = (i: number, n: number) => { const x = i / n; return Math.min(1, .12 + Math.abs(Math.sin(i * 1.7) * .5 + Math.sin(i * .53 + 1) * .35 + Math.sin(i * 3.1) * .25) * (.45 + .55 * Math.sin(Math.PI * x))); };

/** スペクトラム。棒ごとに速さと出だしをずらした、縦の伸び縮みだけ */
export const Spectrum = ({ n = 48, className = '' }: { n?: number; className?: string }) => <div className={'lp-spec ' + className} data-live aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} style={{ height: `${Math.round(amp(i, n) * 100)}%`, animationDuration: `${1.8 + (i * 7 % 11) * .17}s`, animationDelay: `${-(i * 5 % 13) * .31}s` }} />)}</div>;

/** 左右になめらかに流れる波形。同じ形を2つつなげて、半分だけ動かす */
export function Wave({ className = '' }: { className?: string }) {
  const n = 120, W = 1200, pts = (s: number) => Array.from({ length: n * 2 + 1 }, (_, i) => { const x = i / n; return `${(i / n * W).toFixed(1)} ${(60 + s * 52 * Math.sin(2 * Math.PI * x * 5) * (.35 + .65 * Math.abs(Math.sin(2 * Math.PI * x))) * Math.sin(2 * Math.PI * x * 13 + 1)).toFixed(1)}`; });
  return <div className={'lp-wave ' + className} data-live aria-hidden="true">{[1, -.6].map((s, k) => <svg key={k} viewBox={`0 0 ${W * 2} 120`} preserveAspectRatio="none"><path d={'M' + pts(s).join('L')} vectorEffect="non-scaling-stroke" /></svg>)}</div>;
}

/** 鍵盤。F△7 の4音が順に光る */
export function Keys() {
  const W = 14, black = new Set([0, 1, 3, 4, 5]), lit: Record<number, number> = { 3: 0, 5: 1, 7: 2, 9: 3 };
  return <svg className="lp-keys" viewBox="0 0 560 170" data-live aria-hidden="true">
    {Array.from({ length: W }, (_, i) => <g key={i}><rect x={i * 40 + 1.5} y="0" width="37" height="168" rx="5" className="w" />{i in lit && <rect x={i * 40 + 1.5} y="0" width="37" height="168" rx="5" className="on" style={{ animationDelay: `${lit[i] * .5}s` }} />}</g>)}
    {Array.from({ length: W - 1 }, (_, i) => black.has(i % 7) && <rect key={i} x={i * 40 + 28} y="0" width="24" height="102" rx="4" className="b" />)}
  </svg>;
}

/** コード進行 C–G–Am–F と、その上を通る再生ヘッド */
export function Chords() {
  const c: [string, number[]][] = [['C', [0, 4, 7]], ['G', [-1, 2, 7]], ['Am', [0, 4, 9]], ['F', [0, 5, 9]]];
  return <div className="lp-chords" data-live aria-hidden="true"><div className="names">{c.map(([n]) => <span key={n}>{n}</span>)}</div>
    <div className="grid">{c.flatMap(([, v], i) => v.map(p => <i key={`${i}:${p}`} style={{ left: `${i * 25 + .8}%`, bottom: `${(p + 2) / 13 * 100}%` }} />))}<b /></div></div>;
}

export const Files = ({ formats }: { formats: readonly string[] }) => <div className="lp-files" data-live aria-hidden="true"><Spectrum n={30} /><div>{formats.map(f => <span key={f}>.{f.toLowerCase()}</span>)}</div></div>;

/** AIチャットの流れ。画面写真ではないので「イメージ」と書く */
export function ChatImage() {
  const t = useT();
  return <figure className="lp-chat"><figcaption>{t('画面のイメージ')}</figcaption>
    <p className="me">{t('サビをもっと盛り上げたい')}</p><p>{t('サビにシンセのレイヤーを追加し、ドラムのパターンに変化をつけてみましょう。')}</p>
    <div aria-hidden="true"><span className="go">{t('適用')}</span><span>{t('変更内容を確認')}</span></div></figure>;
}
