/** 画面の中だけで起きる出来事を、他の部品へ知らせる小さな窓口。操作の経路や結果には影響しない。 */
import { create } from 'zustand';
export interface Signals {
  /** サーバーが受け付けた変更(GET以外)と、その応答 */
  api: { method: string; path: string; body: any; result: any };
  exportOptions: { format: string; sample_rate: number; range: string; stems: boolean; include_tail: boolean };
  videoRange: { media: string; start: number; end: number };
  videoPlay: { media: string; start: number; end: number };
  /** スライスの「仕上がり」の試聴。範囲は鳴らした時点のもの */
  slicePlay: { media: string; start: number; end: number };
}
const ls = new Map<string, Set<(v: any) => void>>();
export const onSignal = <K extends keyof Signals>(k: K, f: (v: Signals[K]) => void) => { let s = ls.get(k); if (!s) ls.set(k, s = new Set()); s.add(f); return () => { s.delete(f); }; };
export const signal = <K extends keyof Signals>(k: K, v: Signals[K]) => ls.get(k)?.forEach(f => f(v));

export interface Mark { start: number; end: number; label: string; color: string }
/** スライサーで選んだ「鍵盤への割り当て」(セッションID → 方式)。検出の設定ではないので、サーバーの再検出は起こさない */
const MAP = 'wf-map-mode', mapSaved = (): Record<string, string> => { try { return JSON.parse(sessionStorage.getItem(MAP) ?? '{}'); } catch { return {}; } };
export const useMapMode = create<Record<string, string>>(mapSaved);
export const pickMapMode = (session: string, mode: string) => { useMapMode.setState({ [session]: mode }); sessionStorage.setItem(MAP, JSON.stringify(useMapMode.getState())); };
/** 波形の上に示す注目範囲(フレーム)。スライサーが描く */
export const useMarks = create<{ media: string | null; items: Mark[] }>(() => ({ media: null, items: [] }));
