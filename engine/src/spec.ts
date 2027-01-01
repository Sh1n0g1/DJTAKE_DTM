import raw from '../../shared/spec.json';
import type { ParamValue, Params } from './types.ts';
export interface ParamDef { type: 'float' | 'enum' | 'bool' | 'track' | /** ステップごとの音量。書式は trancegate.ts の parsePattern */ 'pattern'; label: string; label_ja: string; default: ParamValue; min?: number; max?: number; unit?: string; log?: boolean; options?: string[]; /** clip / track のどちらかに挿した時だけ使う項目 */ only?: 'clip' | 'track'; /** 選択肢(またはオン・オフ)をオートメーションで切り替えられる。点の値は選択肢の番号で、点の間はつながない */ step?: boolean }
export type Defs = Record<string, ParamDef>;
export interface VocalKnob { label: string; label_ja: string; type: string; param: string; from: number; to: number; also: { param: string; from: number; to: number }[] }
export interface VocalPreset { name: string; name_ja: string; description_ja: string; chain: { type: string; mix: number; params: Params }[] }
export interface Spec {
  ppq: number; engine_sample_rate: number; sync: string[]; keys: string[]; scales: Record<string, number[]>;
  effects: Record<string, { label: string; label_ja: string; params: Defs; presets: Record<string, Params>; /** vocal=ボーカル用。画面ではまとめて出す */ group?: 'vocal' }>;
  vocal: { chain: string[]; knobs: Record<string, VocalKnob>; knob_base: Record<string, Params>; presets: Record<string, VocalPreset> };
  synth: { params: Defs; presets: Record<string, Params> }; drumkit: Record<string, string>; sampler: { params: Defs; zone: Defs };
  slicer: { params: Defs; presets: Record<string, Params> };
}
export const spec = raw as unknown as Spec;
/** 点の間をつながずに切り替えるオートメーションか。fx:<id>:enabled は全エフェクト共通のオン・オフ */
export function isStepped(effects: Record<string, { type: string }>, key: string): boolean { const [a, id, p] = key.split(':'); return a === 'fx' && !!effects[id] && (p === 'enabled' || !!spec.effects[effects[id].type]?.params[p]?.step); }
export function withDefaults(defs: Defs, p: Params = {}): Params {
  const o: Params = {};
  for (const k in defs) o[k] = p[k] ?? defs[k].default;
  return o;
}
