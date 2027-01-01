/** かんたん表示のつまみと、ボーカル系の並びの計算。backend/app/services/vocal_mode.py と同じ規則(先に鳴らして聴くために使う。保存はCommandが行う) */
import { spec, type Effect, type ID, type ParamValue, type Params } from '@engine';

export type Effects = Record<ID, Effect>;
export interface ChainItem { type: string; mix: number; params: Params }
export const KNOBS = spec.vocal.knobs, CHAIN = spec.vocal.chain;
const clamp = (v: number) => Math.min(1, Math.max(0, v)), round = (v: number) => Math.round(v * 1e6) / 1e6;
export const ordered = (e: Effects) => Object.entries(e).sort((a, b) => a[1].order - b[1].order);
/** その種類のエフェクト。複数あれば、効いている最初のもの */
export function findFx(e: Effects, type: string): [ID, Effect] | null { const l = ordered(e).filter(([, x]) => x.type === type); return l.find(([, x]) => !x.bypass) ?? l[0] ?? null; }
const read = (e: Effect, param: string) => param === 'mix' ? e.mix : Number(e.params[param] ?? spec.effects[e.type].params[param].default);
/** いまの設定から、つまみの位置(0〜1)を求める。エフェクトが無い・バイパス中は0 */
export function knobValue(e: Effects, name: string): number { const k = KNOBS[name], f = findFx(e, k.type); return !f || f[1].bypass ? 0 : clamp(round((read(f[1], k.param) - k.from) / (k.to - k.from))); }
/** つまみの位置から、動かす引数の値を求める。mix はエフェクトのWet/Dry */
export const knobSets = (name: string, v: number): Record<string, number> => { const k = KNOBS[name]; return Object.fromEntries([k, ...k.also].map(q => [q.param, round(q.from + (q.to - q.from) * v)])); };
/** 標準の並びでの、挿す場所。ボーカル用でないエフェクトの順は変えない */
export function slot(e: Effects, type: string): number { const at = ordered(e).map(([, x]) => CHAIN.indexOf(x.type)), k = CHAIN.indexOf(type), i = at.findIndex(v => v > k); if (i >= 0) return i; const j = at.findLastIndex(v => v >= 0); return j < 0 ? at.length : j + 1; }
const renumber = (l: [ID, Effect][]): Effects => Object.fromEntries(l.map(([i, x], order) => [i, x.order === order ? x : { ...x, order }]));
/** 先に聴くために仮に挿したエフェクトのID */
export const TEMP = 'fx_try_';
/** つまみを動かした後のエフェクトの並び(set_vocal_knob と同じ結果) */
export function withKnob(e: Effects, name: string, v: number): Effects {
  const k = KNOBS[name], f = findFx(e, k.type); if (v === 0 && knobValue(e, name) === 0) return e;
  const { mix, ...params } = knobSets(name, v) as Record<string, number>;
  if (f) return { ...e, [f[0]]: { ...f[1], bypass: false, mix: mix ?? f[1].mix, params: { ...f[1].params, ...params } } };
  const l = ordered(e); l.splice(slot(e, k.type), 0, [TEMP + k.type, { type: k.type, order: 0, bypass: false, mix: mix ?? 1, params: { ...spec.vocal.knob_base[k.type], ...params } }]); return renumber(l);
}
/** プリセットを当てた後の並び(apply_vocal_preset と同じ結果)。ボーカル用でないエフェクトは残す */
export function withChain(e: Effects, chain: ChainItem[]): Effects {
  const l = ordered(e), at = Math.max(0, l.findIndex(([, x]) => CHAIN.includes(x.type))), rest = l.filter(([, x]) => !CHAIN.includes(x.type));
  rest.splice(Math.min(at, rest.length), 0, ...chain.map((c, i): [ID, Effect] => [TEMP + i, { type: c.type, order: 0, bypass: false, mix: c.mix ?? 1, params: { ...c.params } }])); return renumber(rest);
}
/** 標準の順に並べ直したIDの列。ボーカル用でないエフェクトは、いま手前にあるものの後ろに付いていく */
export function sortedIds(e: Effects): ID[] { let last = -1; return ordered(e).map(([id, x], i) => { const k = CHAIN.indexOf(x.type); if (k >= 0) last = k; return { id, k: last, i }; }).sort((a, b) => a.k - b.k || a.i - b.i).map(x => x.id); }

// ---- ハモリの声 ----
export type Interval = 'unison' | 'octave_up' | 'octave_down' | 'third_up' | 'third_down' | 'fifth_up' | 'fifth_down' | 'custom' | 'midi';
/** 空いている声に1つ足す時の引数。4声とも使っていればnull。noneは、エフェクトをこれから挿す時 */
export function addVoice(p: Params, interval: Interval, none = false): Record<string, ParamValue> | null {
  const d = spec.effects.harmony.params, on = (n: number) => !none && !!(p[`v${n}_on`] ?? d[`v${n}_on`].default), n = [1, 2, 3, 4].find(i => !on(i)); if (!n) return null;
  return { [`v${n}_on`]: true, [`v${n}_interval`]: interval };
}
/** 空いている2つの声で、左右のダブリングを足す時の引数。空きが足りなければnull */
export function addDouble(p: Params, none = false): Record<string, ParamValue> | null {
  const d = spec.effects.harmony.params, b = spec.vocal.knob_base.harmony as Params, free = [1, 2, 3, 4].filter(n => none || !(p[`v${n}_on`] ?? d[`v${n}_on`].default)); if (free.length < 2) return null;
  return Object.fromEntries(free.slice(0, 2).flatMap((n, i) => Object.keys(d).filter(k => k.startsWith('v1_')).map(k => { const q = `v${i + 1}_${k.slice(3)}`; return [`v${n}_${k.slice(3)}`, k === 'v1_on' ? true : b[q] ?? d[q].default]; })));
}
/** ハモリの設定を、create_harmony の声の並びに直す */
export function voicesOf(p: Params): Record<string, ParamValue>[] {
  const d = spec.effects.harmony.params, g = (k: string) => p[k] ?? d[k].default;
  return [1, 2, 3, 4].filter(n => g(`v${n}_on`)).map(n => ({ interval: g(`v${n}_interval`), pitch: g(`v${n}_pitch`), formant: g(`v${n}_formant`), level_db: g(`v${n}_level`), pan: Math.max(-1, Math.min(1, Number(g(`v${n}_pan`)) * Math.min(1, Number(g('width'))))), delay_ms: g(`v${n}_delay`), detune: g(`v${n}_detune`), humanize: g(`v${n}_humanize`), ...(g(`v${n}_interval`) === 'midi' ? { midi_track_id: g('midi') } : {}) }));
}
