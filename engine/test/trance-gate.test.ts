/** トランスゲート。一定の値の素材を鳴らして、音量の動きそのものを測る */
import { describe, expect, it } from 'vitest';
import { Engine, TempoMap, formatPattern, gatePreview, gateStep, parsePattern, patternLevels, spec, steppedAt, withDefaults, type Project } from '../src/index.ts';

const SR = 48000, BAR = 3840, ON16 = '1111111111111111';
const tr = (o: any): any => ({ type: 'audio', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
const gate = (params: any = {}, o: any = {}) => ({ type: 'trance_gate', bypass: false, mix: 1, order: 1, params, ...o });
interface Opt { automation?: any; tempo?: any[]; loop?: [number, number]; pre?: any; sec?: number; wave?: (i: number) => number; clipFx?: boolean }
function make(g: any, o: Opt = {}) {
  const e = new Engine(SR), n = Math.ceil(SR * (o.sec ?? 9)), x = Float32Array.from({ length: n }, (_, i) => (o.wave ? o.wave(i) : 0.5)), y = x.map(v => v / 2); e.addAsset('m', { sampleRate: SR, channels: [x, y], length: n });
  const fx = { ...(o.pre ? { t: o.pre } : {}), g };
  e.setProject({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: o.tempo ?? [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: !!o.loop, start: o.loop?.[0] ?? 0, end: o.loop?.[1] ?? BAR }, markers: {},
    tracks: { M: tr({ type: 'master', output: '' }), A: tr({ effects: o.clipFx ? {} : fx, automation: o.automation ?? {} }) }, samplers: {},
    clips: { c: { type: 'audio', track_id: 'A', name: '', media_id: 'm', start: 0, offset: 0, length: n, gain_db: 0, fade_in: 0, fade_out: 0, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, ...(o.clipFx ? { effects: fx } : {}) } } } as any as Project);
  return { e, x };
}
function run(e: Engine, n: number, block = 128) { const L = new Float32Array(n), R = new Float32Array(n), a = new Float32Array(block), b = new Float32Array(block); for (let i = 0; i < n; i += block) { const k = Math.min(block, n - i); e.process(a, b, k); L.set(a.subarray(0, k), i); R.set(b.subarray(0, k), i); } return [L, R]; }
function play(g: any, o: Opt = {}, sec = 2, from = 0, block = 128) { const { e } = make(g, o); e.play(from); return run(e, Math.round(sec * SR), block); }
const max = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0), min = (x: Float32Array) => x.reduce((m, v) => Math.min(m, v), 9), gap = (a: Float32Array, b: Float32Array) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
const steep = (x: Float32Array) => { let m = 0; for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };
/** 閉じた所から音が出始めるサンプル番号 */
const opens = (x: Float32Array) => { const o: number[] = []; for (let i = 0; i < x.length; i++) if (x[i] !== 0 && (i === 0 || x[i - 1] === 0)) o.push(i); return o; };

describe('トランスゲート: 仕様の確認項目', () => {
  it('BPM120・1/16・50%で、62.5msの発音と62.5msの消音をくり返す', () => {
    const [L, R] = play(gate()); for (let k = 0; k < 16; k++) { const a = k * 6000; expect(max(L.subarray(a + 3000, a + 6000)), `${k}`).toBe(0); expect(min(L.subarray(a + 96, a + 3000 - 240))).toBeCloseTo(.5, 6); expect(L[a]).toBeGreaterThan(0); expect(L[a + 2999]).toBeGreaterThan(0); }
    expect(gap(R, L.map(v => v / 2))).toBeLessThan(1e-7); // 左右は同じ門を通る
  });
  it('レートごとの長さ。三連符と付点も', () => { for (const [rate, n] of [['1/4', 24000], ['1/8', 12000], ['1/16', 6000], ['1/32', 3000], ['1/64', 1500], ['1/16t', 4000], ['1/16.', 9000]] as const) { const o = opens(play(gate({ rate }))[0]); expect(o.length, rate).toBe(Math.ceil(96000 / n)); o.forEach((v, i) => expect(v, rate).toBe(i * n)); } });
  it('デプス0%、Mix 0%、全ステップオンで100%なら、元の音のまま', () => {
    const wave = (i: number) => Math.sin(i * .05) * .5, src = Float32Array.from({ length: 96000 }, (_, i) => wave(i)); for (const g of [gate({ depth: 0 }), gate({}, { mix: 0 }), ...['hard', 'soft', 'linear', 'exponential'].map(shape => gate({ gate_length: 1, shape }))]) expect(gap(play(g, { wave })[0], src)).toBeLessThan(1e-6); });
  it('全ステップオフなら完全に無音。デプスで残る量が決まる', () => { for (const shape of ['hard', 'soft', 'linear', 'exponential', 'pump']) expect(max(play(gate({ pattern: '0', shape }))[0]), shape).toBe(0); expect(play(gate({ pattern: '0', depth: .6 }))[0][5000]).toBeCloseTo(.2, 6); });
  it('ステップの音量とパターン、開始位置', () => {
    const at = (p: any) => { const L = play(gate(p))[0]; return Array.from({ length: 8 }, (_, k) => +(L[k * 6000 + 1500] * 2).toFixed(3)); };
    expect(at({ pattern: '1,0.5,0,0.25', steps: '4' })).toEqual([1, .5, 0, .25, 1, .5, 0, .25]); expect(at({ pattern: '1,0.5,0,0.25', steps: '4', offset: 1 })).toEqual([.5, 0, .25, 1, .5, 0, .25, 1]); expect(at({ pattern: '1100', steps: '8' })).toEqual([1, 1, 0, 0, 1, 1, 0, 0]);
  });
  it('長さ100%では、音量が同じ隣どうしはつながり、違う時は途切れずに移る', () => {
    const L = play(gate({ gate_length: 1, pattern: '1,1,0.5,0', steps: '4', attack: 5, release: 10 }))[0]; expect(min(L.subarray(300, 11500))).toBeCloseTo(.5, 6); expect(min(L.subarray(11500, 17000))).toBeCloseTo(.25, 3); expect(max(L.subarray(18000, 24000))).toBe(0); expect(steep(L.subarray(1))).toBeLessThan(.01);
  });
  it('テンポが変わっても拍に合う。ブロックの途中で変わってもずれない', () => {
    const tempo = [{ tick: 0, bpm: 120 }, { tick: 1000, bpm: 173 }, { tick: 2500, bpm: 90 }], tm = new TempoMap(tempo), o = opens(play(gate(), { tempo }, 3)[0]); o.forEach((v, k) => expect(Math.abs(v - tm.toSec(k * 240) * SR), `${k}`).toBeLessThanOrEqual(1)); expect(o.length).toBeGreaterThan(18);
  });
  it('途中から再生しても、再生中に飛んでも、通しの再生と同じ', () => {
    const p = { pattern: '1101101111011010', swing: .3 }, all = play(gate(p), {}, 4)[0]; for (const from of [6000, 20011, 50001]) expect(gap(play(gate(p), {}, 1, from)[0], all.slice(from, from + SR)), `${from}`).toBeLessThan(1e-6);
    const { e } = make(gate(p)); e.play(0); run(e, 30000); e.seek(70123); const L = run(e, 20000)[0]; expect(gap(L.subarray(200), all.slice(70323, 90123))).toBeLessThan(1e-6);
  });
  it('ループしても、毎回同じ場所で開く', () => { const L = play(gate({ rate: '1/16t', steps: '4', pattern: '1,0,1,1' }), { loop: [0, 1920] }, 5)[0]; const a = L.subarray(0, 48000); for (const k of [1, 2, 3, 4]) expect(gap(L.subarray(k * 48000 + 200, (k + 1) * 48000), a.subarray(200)), `${k}`).toBeLessThan(1e-6); });
  it('1時間後でもずれない', () => { const at = 3600 * SR, { e } = make(gate()); e.playing = true; const c = (e as any).ch.get('A'), L = new Float32Array(128); let first = -1; e.play(at - 1000); for (let i = 0; i < 20; i++) { L.fill(.5); const pos = at - 1000 + i * 128, k = pos / SR * 1920; (e as any).pos = pos; (e as any).runFx(c.fx[0], L, L.slice(), 128, { bpm: 120, tick: k, ticksPerSample: 1920 / SR, playing: true }); const j = L.findIndex(v => v !== 0); if (first < 0 && j >= 0) first = pos + j; } expect(first).toBe(at); });
  it('どの形でも、0msの指定でもクリックが出ない', () => {
    for (const shape of spec.effects.trance_gate.params.shape.options!) for (const rate of ['1/8', '1/64']) for (const gate_length of [.5, 1]) { const L = play(gate({ shape, rate, gate_length, attack: 0, release: 0, pattern: '1,0,0.5,1', steps: '4' }))[0]; expect(steep(L.subarray(1)) / .5, `${shape} ${rate} ${gate_length}`).toBeLessThan(.14); }
    expect(max(play(gate({ gate_length: .01, rate: '1/64', attack: 100, release: 200 }))[0])).toBeGreaterThan(.3); // 発音区間に収まるよう縮む
  });
  it('再生中に設定を変えても、音量が急に跳ばない', () => {
    const { e } = make(gate({ gate_length: 1, attack: 20 }), { sec: 9 }); e.play(0); const out: Float32Array[] = []; for (const [k, v] of [['depth', 1], ['gate_length', .3], ['pattern', '0'], ['pattern', '1'], ['swing', .6], ['depth', .2], ['attack', 90], ['release', 150], ['gate_length', 1]] as const) { out.push(run(e, 4700)[0]); e.setLive('A', 'fx:g:' + k, v); } out.push(run(e, 4700)[0]);
    const x = new Float32Array(out.length * 4700); out.forEach((v, i) => x.set(v, i * 4700)); expect(steep(x.subarray(1)) / .5).toBeLessThan(.03);
  });
  it('ブロックの大きさが違っても同じ音になる(再生=書き出し)', () => {
    const o: Opt = { automation: { 'fx:g:rate': [{ tick: 0, value: 7 }, { tick: 1000, value: 13 }, { tick: 2011, value: 19 }] } }, p = { pattern: '1,0.5,0', swing: .2 }; expect(gap(play(gate(p), o, 2)[0], play(gate(p), o, 2, 0, 100)[0])).toBeLessThan(2e-4);
    const idle = make(gate(p)).e; run(idle, 5000); idle.play(0); expect(gap(run(idle, 96000)[0], play(gate(p))[0])).toBe(0); // 画面では、止まっている間もエンジンが回っている
  });
});

describe('トランスゲート: オートメーションと周辺', () => {
  const R = spec.effects.trance_gate.params.rate.options!, r = (s: string) => R.indexOf(s);
  it('ビルドアップ: レートは選択肢のまま切り替わり、最後にオフになる', () => {
    const pts = [[0, '1/4'], [1, '1/8'], [2, '1/16'], [3, '1/32'], [3.5, '1/64']] as const, o = { automation: { 'fx:g:rate': pts.map(([b, v]) => ({ tick: b * BAR, value: r(v) })), 'fx:g:enabled': [{ tick: 0, value: 1 }, { tick: 4 * BAR, value: 0 }] }, sec: 12 }, L = play(gate({ rate: '1/2' }), o, 9)[0], a = opens(L.subarray(0, 8 * SR));
    const want: number[] = []; for (const [f, t, n] of [[0, 2, 24000], [2, 4, 12000], [4, 6, 6000], [6, 7, 3000], [7, 8, 1500]]) for (let i = f * SR; i < t * SR; i += n) want.push(i); expect(a).toEqual(want); expect(min(L.subarray(8 * SR + 3000))).toBeCloseTo(.5, 4);
  });
  it('遅延のあるエフェクトの後ろでも、切り替えが音と一緒に遅れる', () => {
    const pre = { type: 'vocal_tune', bypass: false, mix: 0, order: 0, params: { quality: 'high' } }, o = { automation: { 'fx:g:rate': [{ tick: 0, value: r('1/8') }, { tick: 1921, value: r('1/32') }] } }, a = play(gate(), o, 3)[0], m = make(gate(), { ...o, pre }).e; m.play(0); const b = run(m, 3 * SR)[0], lat = m.latency; expect(lat).toBeGreaterThan(1000); expect(gap(a.slice(5000, 2 * SR), b.slice(5000 + lat, 2 * SR + lat))).toBeLessThan(2e-3);
  });
  it('数値の項目は、今まで通り間がつながる', () => { const L = play(gate({ gate_length: 1, pattern: '0' }), { automation: { 'fx:g:depth': [{ tick: 0, value: 0 }, { tick: BAR, value: 1 }] } })[0]; expect(L[48000]).toBeCloseTo(.25, 2); expect(L[24000]).toBeCloseTo(.375, 2); });
  it('ほかのエフェクトも、enabled で段階的にオン・オフできる', () => { const L = play({ type: 'width', bypass: false, mix: 1, order: 1, params: { width: 0 } }, { automation: { 'fx:g:enabled': [{ tick: 0, value: 0 }, { tick: 1920, value: 1 }] } })[0]; expect(L[47000]).toBeCloseTo(.5, 5); expect(L[60000]).toBeCloseTo(.375, 4); });
  it('同期を切ると、テンポに関係なくHzで刻む', () => { for (const bpm of [90, 120]) { const o = opens(play(gate({ sync: false, frequency: 8 }), { tempo: [{ tick: 0, bpm }] })[0]); expect(o).toHaveLength(16); o.forEach((v, i) => expect(Math.abs(v - i * 6000)).toBeLessThanOrEqual(1)); } });
  it('スウィングは偶数番目のステップを遅らせる', () => { const o = opens(play(gate({ swing: .5 }))[0]); expect(o.slice(0, 4)).toEqual([0, 9000, 12000, 21000]); });
  it('ポンプは、頭でへこんで戻る', () => { const L = play(gate(spec.effects.trance_gate.presets['Sidechain Pump']))[0]; for (const k of [0, 1, 2, 3]) { expect(min(L.subarray(k * 24000, k * 24000 + 300))).toBeLessThan(.07); expect(L[k * 24000 + 20000]).toBeCloseTo(.5, 5); } });
  it('クリップに挿しても同じ', () => expect(gap(play(gate(), { clipFx: true })[0], play(gate())[0])).toBeLessThan(1e-7));
  it('止まっている間は素通しする', () => { const { e } = make(gate({ pattern: '0' })); const inp = new Float32Array(128).fill(.5); const doc = structuredClone(e.doc!); doc.tracks.A.monitor = true; e.setProject(doc); const a = new Float32Array(128), b = new Float32Array(128); for (let i = 0; i < 20; i++) e.process(a, b, 128, inp, inp); expect(a[100]).toBeCloseTo(.5, 6); });
  it('パターンの読み書きと、画面の補助', () => {
    expect(parsePattern('1101 1')).toEqual([1, 1, 0, 1, 1]); expect(parsePattern('1,0.5,0')).toEqual([1, .5, 0]); expect(parsePattern('')).toEqual([1]); expect(formatPattern([1, .333, 0])).toBe('1,0.33,0'); expect(patternLevels({ pattern: '10', steps: '8' })).toEqual([1, 0, 1, 0, 1, 0, 1, 0]);
    const p = withDefaults(spec.effects.trance_gate.params, { offset: 2, pattern: '1,0,1,1', steps: '4' }), v = gatePreview(p, 120, 400); expect([v[25], v[75], v[125], v[150 + 25], v[225]]).toEqual([1, 0, 0, 0, 1]); expect(gateStep(p, 0, 0)).toBe(2); expect(gateStep(p, 480, 0)).toBe(0); expect(steppedAt([{ tick: 0, value: 1 }, { tick: 10, value: 3 }], 9.9)).toBe(1);
  });
  it('プリセットは10種で、表の値と同じ', () => {
    const P: any = spec.effects.trance_gate.presets, want: Record<string, any[]> = { 'Classic Trance': ['1/16', .5, 1, 2, 5], 'Vocal Chop': ['1/8', .6, 1, 3, 10], 'Kawaii Chop': ['1/16', .4, 1, 2, 8], 'HyperPop Cut': ['1/32', .35, 1, 1, 2], 'Future Bass': ['1/8', .75, .85, 10, 25], 'Machine Gun': ['1/32', .5, 1, 1, 1], 'Soft Pulse': ['1/8', .7, .6, 20, 40], 'Sidechain Pump': ['1/4', 1, .9, 0, 150], 'Glitch Gate': ['1/32', .3, 1, 1, 3], 'Triplet Gate': ['1/16t', .5, 1, 2, 5] };
    expect(Object.keys(P).sort()).toEqual(Object.keys(want).sort()); for (const k in want) expect([P[k].rate, P[k].gate_length, P[k].depth, P[k].attack, P[k].release], k).toEqual(want[k]); void ON16;
  });
});
