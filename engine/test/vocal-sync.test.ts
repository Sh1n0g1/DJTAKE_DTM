import { describe, expect, it } from 'vitest';
import { Engine, type Project } from '../src/index.ts';

const SR = 48000;
const tr = (o: any): any => ({ type: 'audio', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
const fx = (type: string, order: number, params = {}) => ({ type, bypass: false, mix: 1, order, params });
/** 一定の値の素材を鳴らし、門の形だけを見る */
function play(o: any, loop = false, sec = 4, block = 128) {
  const e = new Engine(SR), x = new Float32Array(SR * 6).fill(0.5); e.addAsset('m', { sampleRate: SR, channels: [x], length: x.length });
  const clip = { type: 'audio', track_id: 'A', name: '', media_id: 'm', start: 0, offset: 0, length: x.length, gain_db: 0, fade_in: 0, fade_out: 0, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, effects: {} };
  e.setProject({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: loop, start: 0, end: 2500 }, markers: {}, tracks: { M: tr({ type: 'master', output: '' }), A: tr(o) }, clips: { c: clip }, samplers: {} } as any as Project);
  e.play(0); const L = new Float32Array(SR * sec), a = new Float32Array(block), b = new Float32Array(block);
  for (let i = 0; i < L.length; i += block) { const k = Math.min(block, L.length - i); e.process(a, b, k); L.set(a.subarray(0, k), i); }
  return { L, lat: e.latency };
}
const worst = (a: Float32Array, b: Float32Array, lat: number) => { let m = 0; for (let i = 4000; i < a.length - lat - 200; i++) m = Math.max(m, Math.abs(a[i] - b[i + lat])); return m; };

describe('遅延のあるエフェクトの後ろ', () => {
  // vocal_tune を Mix 0 で挿すと、音は変わらず遅れだけが付く
  const lag = { ...fx('vocal_tune', 0, { quality: 'high' }), mix: 0 };
  for (const [type, p] of [['rhythm_gate', { pattern: 'dotted' }], ['pump', {}]] as const) for (const loop of [false, true])
    it(`${type} の刻みが、音と一緒に遅れる${loop ? '(ループの折り返しも)' : ''}`, () => {
      const a = play({ effects: { g: fx(type, 1, p) } }, loop), b = play({ effects: { t: lag, g: fx(type, 1, p) } }, loop);
      expect(a.lat).toBe(0); expect(b.lat).toBeGreaterThan(2000); expect(worst(a.L, b.L, b.lat)).toBeLessThan(2e-3);
    });
  it('音量とエフェクトのオートメーションも、音と一緒に遅れる', () => {
    const pts = (a: number, b: number) => [{ tick: 0, value: a }, { tick: 1920, value: a }, { tick: 3840, value: b }, { tick: 5760, value: a }];
    const o = { automation: { volume: pts(0, -24), 'fx:g:depth': pts(1, 0) } }, g = fx('rhythm_gate', 1);
    const a = play({ ...o, effects: { g } }), b = play({ ...o, effects: { t: lag, g } }); expect(worst(a.L, b.L, b.lat)).toBeLessThan(0.02);
  });
});
