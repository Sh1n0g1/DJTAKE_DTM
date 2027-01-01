/** パネルが開いているかの判定と、閉じている時の開き方。案内は開く場所の要素IDを指す。 */
import { t } from '../i18n.ts';
import { setUI, ui } from '../stores/ui.ts';
import { openVocal, useVocal, type Panel } from '../vocal/store.ts';

const LOWER: Record<string, string> = { mixer: 'ミキサー', audio: 'オーディオエディタ', piano: 'ピアノロール', sampler: 'サンプラー', spectrum: 'スペクトラム', spectrogram: 'スペクトログラム', vocal: 'ボーカル', history: '履歴' }, RIGHT: Record<string, string> = { media: 'メディア', instruments: '音源', chat: 'AIチャット' };
/** ボーカルの画面の中の、くわしい表示のパネル */
const VOCAL: Record<Panel, string> = { record: '録音', tune: '音程の補正', pitch: '音程エディタ', character: '声のキャラ', harmony: 'ハモリ', effects: 'エフェクト', presets: 'プリセット' };
type View = Pick<ReturnType<typeof ui>, 'showLeft' | 'showRight' | 'showLower' | 'showKeyboard' | 'lowerTab' | 'rightTab' | 'slicerSession' | 'dialog'> & { vocalView?: 'simple' | 'full' };
export function isOpen(id: string, u: View = ui()): boolean {
  const [k, n] = id.split(':');
  if (k === 'vocal') return u.showLower && u.lowerTab === 'vocal' && u.vocalView === 'full' && useVocal.getState().panel === n;
  return k === 'lower' ? u.showLower && u.lowerTab === n : k === 'right' ? u.showRight && u.rightTab === n : k === 'left' ? u.showLeft : k === 'keyboard' ? u.showKeyboard : k === 'slicer' ? !!u.slicerSession : k === 'dialog' ? u.dialog?.type === n : true;
}
export interface Way { target: string[]; text: string; /** 代わりにボタンで開ける時の処理 */ open?: () => void }
/** 閉じているパネルの開き方。手前を塞いでいる画面があれば、まずそれを閉じる。何もいらなければnull */
export function wayTo(id: string | undefined, u: View = ui()): Way | null {
  const [k, n] = (id ?? '').split(':');
  if (u.dialog && k !== 'dialog') return { target: ['dialog:' + u.dialog.type], text: t('手前の画面が開いています。続けるには閉じましょう。'), open: () => setUI({ dialog: null }) };
  if (u.slicerSession && k !== 'slicer' && k !== 'dialog') return { target: ['slicer'], text: t('自動スライスの画面が開いています。続けるには右上の「閉じる」を押しましょう。'), open: () => setUI({ slicerSession: null }) };
  if (!id || isOpen(id, u)) return null; const menu = (m: string, item: string, open: () => void): Way => ({ target: ['menu:studio'], text: t('{m}が閉じています。上の「スタジオ」メニューから「{i}」を選んで開きましょう。', { m: t(m), i: t(item) }), open });
  if (k === 'lower') return u.showLower ? { target: [id], text: t('下の「{n}」のタブを開きましょう。', { n: t(LOWER[n]) }), open: () => setUI({ lowerTab: n as any }) } : menu('下のパネル', n === 'mixer' || n === 'sampler' ? LOWER[n] : '下部パネル', () => setUI({ showLower: true, lowerTab: n as any }));
  if (k === 'vocal') { const door = wayTo('lower:vocal', u), open = () => openVocal(n as Panel); return door ? { ...door, open } : u.vocalView !== 'full' ? { target: ['vocal-view'], text: t('ボーカルの画面の左上の「くわしい」を押しましょう。'), open } : { target: ['vocal-panel-' + n], text: t('ボーカルの画面の「{n}」を開きましょう。', { n: t(VOCAL[n as Panel]) }), open }; }
  if (k === 'right') return u.showRight ? { target: [id], text: t('右の「{n}」のタブを開きましょう。', { n: t(RIGHT[n]) }), open: () => setUI({ rightTab: n as any }) } : menu('右のパネル', 'メディア / 音源 / AI', () => setUI({ showRight: true, rightTab: n as any }));
  if (k === 'left') return menu('左のInspector(インスペクター)', 'Inspector', () => setUI({ showLeft: true }));
  if (k === 'keyboard') return menu('下の鍵盤', '仮想鍵盤', () => setUI({ showKeyboard: true }));
  if (id === 'dialog:export') return { target: ['menu:file'], text: t('「ファイル」メニューから「書き出し…」を開きましょう。'), open: () => setUI({ dialog: { type: 'export' }, slicerSession: null }) };
  if (id === 'dialog:video') return { target: ['media:{video}'], text: t('動画の画面が閉じています。下のボタンで開きましょう。') };
  if (k === 'slicer') return { target: ['media:{five}', 'right:media'], text: t('自動スライスの画面が閉じています。下のボタンで、続きから開きましょう。') };
  return { target: [], text: t('この手順で使う画面が閉じています。') };
}
/** タブを開くこと自体が手順の時、タブの並ぶパネルごと閉じていれば、パネルの開き方だけを案内する(タブは本人が開く) */
export function doorTo(target: string | undefined, u: View = ui()): Way | null {
  const k = target?.split(':')[0], w = k === 'lower' && !u.showLower || k === 'right' && !u.showRight ? wayTo(target, u) : null;
  return w && { ...w, open: () => setUI(k === 'lower' ? { showLower: true } : { showRight: true }) };
}
