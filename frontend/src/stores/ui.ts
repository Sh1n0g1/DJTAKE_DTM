import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type LowerTab = 'mixer' | 'audio' | 'piano' | 'sampler' | 'spectrum' | 'spectrogram' | 'vocal' | 'history';
export type RightTab = 'media' | 'instruments' | 'chat';
export interface Toast { id: number; text: string; kind: 'info' | 'error' | 'ok' }
interface UI {
  lang: 'ja' | 'en'; doremi: boolean; flat: boolean; reference: number;
  leftW: number; rightW: number; lowerH: number; lyricsW: number; trackW: number; showLeft: boolean; showRight: boolean; showLower: boolean; showKeyboard: boolean; showLyrics: boolean; floatLower: boolean;
  lowerTab: LowerTab; rightTab: RightTab;
  /** タイムライン: 1tickあたりのpx、左端tick、縦スクロールpx */
  pxPerTick: number; scrollTick: number; scrollY: number; snap: boolean; grid: string; follow: boolean; tool: 'select' | 'split' | 'range'; showAutomation: Record<string, string>;
  trackId: string | null; /** 複数選択。trackIdを含む時だけ有効 */ trackIds: string[]; /** 折りたたんだグループ(プロジェクトID:トラックID) */ folded: string[]; clipIds: string[]; noteIds: string[]; range: { start: number; end: number; trackIds: string[] } | null; editMediaId: string | null; samplerId: string | null; zoneId: string | null;
  slicerSession: string | null; dialog: null | { type: string; [k: string]: any };
  metronome: boolean; countIn: number; inputDevice: string; recChannels: 1 | 2; recOffsetMs: number; /** 録音に入る前のゲイン(dB) */ inputGainDb: number; /** ボーカルの画面。かんたん / くわしい */ vocalView: 'simple' | 'full'; copyrightHolder: string;
  toasts: Toast[]; set: (p: Partial<UI> | ((s: UI) => Partial<UI>)) => void;
}
export const useUI = create<UI>()(persist((set) => ({
  lang: 'ja', doremi: false, flat: false, reference: 440,
  leftW: 220, rightW: 290, lowerH: 270, lyricsW: 300, trackW: 220, showLeft: true, showRight: true, showLower: true, showKeyboard: true, showLyrics: true, floatLower: false,
  lowerTab: 'mixer', rightTab: 'media',
  pxPerTick: 0.03, scrollTick: 0, scrollY: 0, snap: true, grid: '1/4', follow: true, tool: 'select', showAutomation: {},
  trackId: null, trackIds: [], folded: [], clipIds: [], noteIds: [], range: null, editMediaId: null, samplerId: null, zoneId: null,
  slicerSession: null, dialog: null, metronome: false, countIn: 1, inputDevice: '', recChannels: 1, recOffsetMs: 0, inputGainDb: 0, vocalView: 'simple', copyrightHolder: 'DJTAKE17', toasts: [], set,
}), { name: 'waveforge-ui', /* 歌詞一覧がタブだった頃の保存を読み替える */ merge: (p, c) => { const o = p as any; return { ...c, ...o, ...(o?.lowerTab === 'lyrics' && { lowerTab: 'piano' }), /* 初期値が空だった頃の保存 */ ...(!o?.copyrightHolder && { copyrightHolder: c.copyrightHolder }) }; }, partialize: s => { const { toasts, dialog, clipIds, noteIds, range, slicerSession, set, trackId, trackIds, editMediaId, samplerId, zoneId, scrollTick, scrollY, showAutomation, tool, ...keep } = s; return keep; } }));
export const ui = () => useUI.getState();
export const setUI = (p: Partial<UI>) => useUI.getState().set(p);
let n = 1;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = n++; useUI.getState().set(s => ({ toasts: [...s.toasts.slice(-4), { id, text, kind }] }));
  setTimeout(() => useUI.getState().set(s => ({ toasts: s.toasts.filter(x => x.id !== id) })), kind === 'error' ? 8000 : 3500);
}
export const fail = (e: unknown) => { const x = e as any, d = x?.details; toast((x?.message ?? String(e)) + (Array.isArray(d) && d[0]?.message ? ` (${d.map((v: any) => `${v.field}: ${v.message}`).join(', ')})` : ''), 'error'); };
/** 失敗をトーストで知らせる実行ラッパ */
export const run = <T>(p: Promise<T>): Promise<T | undefined> => p.catch(e => { fail(e); return undefined; });
