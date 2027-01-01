/** エフェクト講座の教材データ。曲は shared/gen_effects.py、本文は lessons.ts で直す */
import type { AutoPoint, Note, Params } from '@engine';
import raw from '../../../shared/effects.json';

export interface Setting { params: Params; mix?: number }
/** 歌の素材を置いたクリップ。start はtick、offset・length・フェードは素材のフレーム。media は GET /tutorial/materials の名前 */
export interface VoiceClip { media: string; start: number; offset: number; length: number; gain_db: number; fade_in: number; fade_out: number }
export interface DemoTrack {
  name: string; color: string; volume: number; pan?: number;
  /** pack=内蔵の電子音源(id)、synth=シンセ(presetの上にparamsを重ねる) */
  instrument?: { type: 'pack'; id: string; params?: Params } | { type: 'synth'; preset?: string; params?: Params };
  notes: Note[]; /** 'bend' は半音(-12〜12)。位置は曲の頭からのtick */ cc?: Record<string, AutoPoint[]>;
  /** 歌のトラックだけが持つ(instrument は無く、notes は空) */ clips?: VoiceClip[];
  /** 教えるエフェクトの手前にいつも挿しておく下ごしらえ。「なし」の時にもかかる */ pre?: { type: string; params: Params }[];
}
export interface Demo {
  title: string; genre: string; bpm: number; bars: number; tracks: Record<string, DemoTrack>;
  /** 挿す場所。トラックの参照名、'mix'=全トラックをまとめたグループ、'clips'=split より前のクリップ全部 */
  on: string; /** on='clips' の時だけ。クリップを2つに分ける小節 */ split?: number; /** 前半のクリップだけに挿しておく曲 */ home?: 'clip';
  /** ちょうどよい設定と、効きすぎの設定。paramsは既定値との差だけを書く。sidechain はトラックの参照名 */
  good: Setting; much: Setting;
}
export const DEMOS = (raw as unknown as { version: number; demos: Record<string, Demo> }).demos;
export const BAR = 3840;
/** その曲で使う歌の素材の名前。使わない曲では空 */
export const voicesOf = (d: Demo) => [...new Set(Object.values(d.tracks).flatMap(t => (t.clips ?? []).map(c => c.media)))];
