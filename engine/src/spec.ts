import raw from '../../shared/spec.json';
import type { ParamValue, Params } from './types.ts';
export interface ParamDef { type: 'float' | 'enum' | 'bool' | 'track'; label: string; label_ja: string; default: ParamValue; min?: number; max?: number; unit?: string; log?: boolean; options?: string[]; /** clip / track のどちらかに挿した時だけ使う項目 */ only?: 'clip' | 'track' }
export type Defs = Record<string, ParamDef>;
export interface Spec {
  ppq: number; engine_sample_rate: number; sync: string[]; keys: string[]; scales: Record<string, number[]>;
  effects: Record<string, { label: string; label_ja: string; params: Defs; presets: Record<string, Params> }>;
  synth: { params: Defs; presets: Record<string, Params> }; drumkit: Record<string, string>; sampler: { params: Defs; zone: Defs };
  slicer: { params: Defs; presets: Record<string, Params> };
}
export const spec = raw as unknown as Spec;
export function withDefaults(defs: Defs, p: Params = {}): Params {
  const o: Params = {};
  for (const k in defs) o[k] = p[k] ?? defs[k].default;
  return o;
}
