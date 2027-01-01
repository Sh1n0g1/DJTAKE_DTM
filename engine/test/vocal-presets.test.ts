import { describe, expect, it, vi } from 'vitest';
import { Engine } from '../src/index.ts';
import { spec } from '../src/spec.ts';

vi.setConfig({ testTimeout: 60000 });
const SR = 48000, V = (spec as any).vocal.presets as Record<string, { chain: { type: string; mix: number; params: any }[] }>;
const tr = (o: any): any => ({ type: 'audio', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
/** 倍音を持ち、0.5秒ごとに音程が変わる声の代わり */
const src = (() => { const x = new Float32Array(SR * 3), F = [262, 294, 330, 349, 392, 330]; let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / SR, k = t % 0.5; ph += F[Math.floor(t * 2)] * (1 + 0.004 * Math.sin(t * 34)) / SR; let v = 0; for (let h = 1; h < 14; h++) { const f = h * 300; v += Math.sin(2 * Math.PI * ph * h) / h * (1 + 2 * Math.exp(-(((f - 900) / 500) ** 2))); } x[i] = v * 0.11 * Math.min(1, k * 40, (0.45 - k) * 20 > 0 ? (0.45 - k) * 20 : 0); } return x; })();
function play(chain: typeof V[string]['chain']) {
  const e = new Engine(SR), effects: any = {}; chain.forEach((c, i) => { effects['f' + i] = { ...c, bypass: false, order: i }; }); e.addAsset('m', { sampleRate: SR, channels: [src], length: src.length });
  const clip = { type: 'audio', track_id: 'A', name: '', media_id: 'm', start: 0, offset: 0, length: src.length, gain_db: 0, fade_in: 0, fade_out: 0, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, effects: {} };
  e.setProject({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: false, start: 0, end: 3840 }, markers: {}, tracks: { M: tr({ type: 'master', output: '' }), A: tr({ effects }) }, clips: { c: clip }, samplers: {} } as any);
  e.play(0); const a = new Float32Array(128), b = new Float32Array(128); let bad = 0; for (let i = 0; i < src.length; i += 128) { e.process(a, b, 128); for (const v of a) if (!Number.isFinite(v)) bad++; } return { ...e.loud.read(), bad };
}
describe('ボーカルのプリセット', () => {
  const dry = play([]);
  for (const [n, v] of Object.entries(V)) it(`${n}: 割れず、音量が急に変わらない`, () => {
    const r = play(v.chain), d = r.integrated - dry.integrated; console.log(n, d.toFixed(1), 'dB', r.truePeak.toFixed(1), 'dBTP');
    expect(r.bad).toBe(0); expect(r.truePeak).toBeLessThan(0); expect(d).toBeGreaterThan(-9); expect(d).toBeLessThan(6);
  });
});
