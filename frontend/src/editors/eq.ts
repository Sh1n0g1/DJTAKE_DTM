/** エンジンと同じBiquad係数からEQ/フィルタの周波数応答を求める。 */
import { spec, withDefaults, type Params } from '@engine';
import { Biquad } from '../../../engine/src/dsp.ts';

type Kind = Parameters<Biquad['set']>[0];
/** [種類, 周波数, Q, ゲイン] の列。エンジンの EQ / Filter と同じ並び。 */
export function stages(type: string, raw: Params): [Kind, number, number, number][] {
  const p = withDefaults(spec.effects[type].params, raw) as any;
  if (type === 'highpass' || type === 'lowpass') { const k: Kind = type === 'highpass' ? 'hp' : 'lp'; return [[k, p.freq, p.q, 0], ...(p.slope === '24' ? [[k, p.freq, .707, 0] as [Kind, number, number, number]] : [])]; }
  return [...(p.hp_on ? [['hp', p.hp_freq, .707, 0]] : []), ['ls', p.low_freq, .707, p.low_gain], ['peak', p.mid1_freq, p.mid1_q, p.mid1_gain], ['peak', p.mid2_freq, p.mid2_q, p.mid2_gain], ['hs', p.high_freq, .707, p.high_gain], ...(p.lp_on ? [['lp', p.lp_freq, .707, 0]] : [])] as [Kind, number, number, number][];
}
/** 各周波数での振幅(dB)。mixは原音との並列合成として位相込みで計算する。 */
export function responseDb(type: string, params: Params, freqs: ArrayLike<number>, mix = 1, sr = 48000): Float64Array {
  const st = stages(type, params).map(([k, f, q, g]) => { const b = new Biquad(); b.set(k, f, q, g, sr); return b; }), out = new Float64Array(freqs.length);
  for (let i = 0; i < out.length; i++) {
    const w = 2 * Math.PI * Math.min(freqs[i], sr / 2) / sr, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w); let re = 1, im = 0;
    for (const b of st) {
      const nr = b.b0 + b.b1 * c1 + b.b2 * c2, ni = -(b.b1 * s1 + b.b2 * s2), dr = 1 + b.a1 * c1 + b.a2 * c2, di = -(b.a1 * s1 + b.a2 * s2), d = dr * dr + di * di, hr = (nr * dr + ni * di) / d, hi = (ni * dr - nr * di) / d;
      [re, im] = [re * hr - im * hi, re * hi + im * hr];
    }
    out[i] = 20 * Math.log10(Math.hypot(1 - mix + mix * re, mix * im) + 1e-9);
  }
  return out;
}
export const EQ_TYPES = ['eq', 'highpass', 'lowpass'];
export const fx = (hz: number, w: number, lo = 20, hi = 20000) => Math.log(hz / lo) / Math.log(hi / lo) * w;
export const xf = (x: number, w: number, lo = 20, hi = 20000) => lo * (hi / lo) ** (x / w);
