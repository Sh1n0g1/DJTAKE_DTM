/** エフェクト講座の教材データ。曲は shared/gen_effects.py、本文は lessons.ts で直す */
import type { AutoPoint, Note, Params } from '@engine';
import raw from '../../../shared/effects.json';

export interface Setting { params: Params; mix?: number }
export interface DemoTrack {
  name: string; color: string; volume: number; pan?: number;
  /** pack=内蔵の電子音源(id)、synth=シンセ(presetの上にparamsを重ねる) */
  instrument: { type: 'pack'; id: string; params?: Params } | { type: 'synth'; preset?: string; params?: Params };
  notes: Note[]; /** 'bend' は半音(-12〜12)。位置は曲の頭からのtick */ cc?: Record<string, AutoPoint[]>;
}
export interface Demo {
  title: string; genre: string; bpm: number; bars: number; tracks: Record<string, DemoTrack>;
  /** 挿す場所。トラックの参照名、'mix'=全トラックをまとめたグループ、'clips'=split より前のクリップ全部 */
  on: string; /** on='clips' の時だけ。クリップを2つに分ける小節 */ split?: number;
  /** ちょうどよい設定と、効きすぎの設定。paramsは既定値との差だけを書く。sidechain はトラックの参照名 */
  good: Setting; much: Setting;
}
export const DEMOS = (raw as unknown as { version: number; demos: Record<string, Demo> }).demos;
export const BAR = 3840;
