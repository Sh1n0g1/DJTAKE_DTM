import { describe, expect, it } from 'vitest';
import { Engine, LoudnessMeter, TempoMap, applyPatch, assetKey, barPosition, divisionTicks, noteName, parseWav, spec, wavHeader, type Asset, type Project, type Track } from '../src/index.ts';
import { FxUnit } from '../src/effects.ts';

const SR = 48000;
const sine = (f: number, sec: number, a = 0.5) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => a * Math.sin(2 * Math.PI * f * i / SR));
const asset = (x: Float32Array): Asset => ({ sampleRate: SR, channels: [x], length: x.length });
const track = (o: Partial<Track>): Track => ({ type: 'audio', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
const project = (o: Partial<Project> = {}): Project => ({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: false, start: 0, end: 3840 }, markers: {}, tracks: { M: track({ type: 'master', output: '' }) }, clips: {}, samplers: {}, ...o });
const clip = (o: any = {}): any => ({ type: 'audio', track_id: 'A', name: '', media_id: 'm', start: 0, offset: 0, length: SR, gain_db: 0, fade_in: 0, fade_out: 0, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, ...o });
function run(e: Engine, n: number, block = 128) {
  const L = new Float32Array(n), R = new Float32Array(n), a = new Float32Array(block), b = new Float32Array(block);
  for (let i = 0; i < n; i += block) { const k = Math.min(block, n - i); e.process(a, b, k); L.set(a.subarray(0, k), i); R.set(b.subarray(0, k), i); }
  return [L, R];
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** 補間付きゼロクロス計数による周波数測定 */
function freq(x: Float32Array) {
  let first = -1, last = -1, n = 0;
  for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) { const t = i - x[i] / (x[i] - x[i - 1]); if (first < 0) first = t; else n++; last = t; }
  return n * SR / (last - first);
}
function fx(type: string, params: any, x: Float32Array, playing = true) {
  const u = new FxUnit(type, SR); u.setParams(params); const L = x.slice(), R = x.slice();
  for (let i = 0; i < L.length; i += 128) { const n = Math.min(128, L.length - i); u.process(L.subarray(i, i + n), R.subarray(i, i + n), n, { bpm: 120, tick: i / SR * 1920, ticksPerSample: 1920 / SR, playing }); }
  return L;
}

describe('時間', () => {
  it('テンポ変更をまたいで往復変換できる', () => {
    const t = new TempoMap([{ tick: 0, bpm: 120 }, { tick: 3840, bpm: 60 }]);
    expect(t.toSec(3840)).toBeCloseTo(2); expect(t.toSec(4800)).toBeCloseTo(3);
    for (const x of [0, 100, 3840, 9999]) expect(t.toTick(t.toSec(x))).toBeCloseTo(x);
  });
  it('拍子変更と付点/3連', () => {
    expect(barPosition([{ tick: 0, num: 4, den: 4 }, { tick: 3840, num: 3, den: 4 }], 3840 + 2880)).toMatchObject({ bar: 3, beat: 1, tick: 0 });
    expect(divisionTicks('1/8.')).toBe(720); expect(divisionTicks('1/8t')).toBe(320);
  });
  it('音名', () => { expect(noteName(60)).toBe('C4'); expect(noteName(69)).toBe('A4'); expect(noteName(70, { doremi: true, flat: true })).toBe('シ♭4'); });
});

describe('patch', () => it('元を変えずに適用し、逆適用で戻る', () => {
  const a = { x: { y: 1, z: 2 }, k: 3 }, ops: any = [[['x', 'y'], 1, 5], [['x', 'n'], { $absent: true }, 7], [['x', 'z'], 2, { $absent: true }]];
  const b = applyPatch(a, ops); expect(b).toEqual({ x: { y: 5, n: 7 }, k: 3 }); expect(a.x.y).toBe(1);
  expect(applyPatch(b, ops.map(([p, o, n]: any) => [p, n, o]))).toEqual(a);
}));

describe('ミキサーとクリップ', () => {
  const make = (t: Partial<Track> = {}, c: any = {}) => {
    const e = new Engine(SR); e.addAsset('m', asset(sine(440, 1)));
    e.setProject(project({ tracks: { M: track({ type: 'master', output: '' }), A: track(t) }, clips: { c: clip(c) } })); e.play(0); return e;
  };
  it('クリップがサンプル精度で元のまま再生される', () => {
    const [L] = run(make({}, { start: 480 }), SR); const s = sine(440, 1), at = SR / 4; let err = 0;
    for (let i = 0; i < SR - at; i++) err = Math.max(err, Math.abs(L[at + i] - s[i]));
    expect(err).toBeLessThan(1e-6); expect(Math.max(...L.subarray(0, at).map(Math.abs))).toBe(0);
  });
  it('-6.02dBで振幅が半分', () => expect(rms(run(make({ volume_db: -6.0206 }), SR)[0]) / rms(run(make(), SR)[0])).toBeCloseTo(0.5, 4));
  it('ミュート/パン/リバース', () => {
    expect(rms(run(make({ mute: true }), 4800)[0])).toBe(0);
    const [l, r] = run(make({ pan: -1 }), 4800); expect(rms(l)).toBeGreaterThan(0.3); expect(rms(r)).toBe(0);
    expect(run(make({}, { reverse: true }), 100)[0][0]).toBeCloseTo(sine(440, 1)[SR - 1], 5);
  });
  it('ブロック長が違っても出力が一致する(再生=書き出し)', () => {
    const d = project({ tracks: { M: track({ type: 'master', output: '' }), S: track({ type: 'instrument', instrument: { type: 'synth', params: spec.synth.presets['Kawaii Supersaw'] } }) }, clips: { c: { type: 'midi', track_id: 'S', name: '', start: 0, length: 3840, cc: {}, muted: false, notes: { a: { pitch: 60, start: 333, duration: 500, velocity: 100 }, b: { pitch: 67, start: 700, duration: 900, velocity: 90 } } } } });
    const go = (b: number) => { const e = new Engine(SR); e.setProject(d); e.play(0); return run(e, 48000, b)[0]; };
    const a = go(128), b = go(128); expect(rms(a)).toBeGreaterThan(0.005); expect(a).toEqual(b);
  });
  it('ループの継ぎ目がサンプル精度', () => {
    const e = make({}, { length: 24000 }); e.patch([[['loop'], null, { enabled: true, start: 0, end: 960 }]]);
    const [L] = run(e, 48000); for (let i = 0; i < 24000; i += 97) expect(L[24000 + i]).toBeCloseTo(L[i], 6);
  });
  it('遅延補正でオートチューン側の経路と揃う', () => {
    const e = new Engine(SR), imp = new Float32Array(4800); imp[1000] = 1; e.addAsset('m', asset(imp));
    const lim = { type: 'limiter', order: 0, bypass: false, mix: 1, params: { ceiling: 0 } };
    e.setProject(project({ tracks: { M: track({ type: 'master', output: '' }), A: track({ effects: { f: lim } }), B: track({}) }, clips: { a: clip({ length: 4800 }), b: clip({ track_id: 'B', length: 4800 }) } })); e.play(0);
    const [L] = run(e, 4800), i = L.indexOf(Math.max(...L)); expect(i).toBe(1000 + e.latency); expect(L[i]).toBeCloseTo(2, 3);
  });
  it('センド/グループ/ソロ', () => {
    const e = new Engine(SR); e.addAsset('m', asset(sine(440, 1)));
    const T = { M: track({ type: 'master', output: '' }), G: track({ type: 'group' }), A: track({ output: 'G', sends: { s: { target: 'F', level_db: 0, pre: false } } }), F: track({ type: 'fx' }), B: track({}) };
    e.setProject(project({ tracks: T, clips: { a: clip() } })); e.play(0); expect(rms(run(e, 9600)[0].subarray(4800))).toBeCloseTo(0.7071, 2);
    e.patch([[['tracks', 'B', 'solo'], false, true]]); e.play(0); run(e, 4800); expect(rms(run(e, 4800)[0])).toBeLessThan(1e-6);
    e.patch([[['tracks', 'B', 'solo'], true, false], [['tracks', 'G', 'solo'], false, true]]); e.play(0); run(e, 4800); expect(rms(run(e, 4800)[0])).toBeGreaterThan(0.5);
  });
  it('音量オートメーション', () => {
    const e = make({ automation: { volume: [{ tick: 0, value: -60 }, { tick: 960, value: 0 }] } }), [L] = run(e, 48000);
    expect(rms(L.subarray(0, 2400))).toBeLessThan(0.002); expect(rms(L.subarray(30000, 40000))).toBeCloseTo(0.3535, 2);
  });
});

describe('サンプラー', () => {
  const play = (pitch: number, mode = 'classic', zone: any = {}, ms = 0.4) => {
    const e = new Engine(SR); e.addAsset('m', asset(sine(440, 1))); e.addAsset(assetKey('m', 1, 12), asset(sine(880, 1)));
    const z = { media_id: 'm', start: 0, end: 0, loop_start: 0, loop_end: 0, loop_mode: 'off', loop_crossfade: 0, root_note: 69, coarse_tune: 0, fine_tune: 0, gain: 0, pan: 0, key_low: 0, key_high: 127, vel_low: 1, vel_high: 127, reverse: false, one_shot: false, key_track: true, ...zone };
    e.setProject(project({ tracks: { M: track({ type: 'master', output: '' }), S: track({ type: 'sampler', sampler_id: 's' }) }, samplers: { s: { name: '', params: { mode }, zones: { z } } } }));
    e.noteOn('S', pitch, 127); return run(e, ms * SR)[0].subarray(2000);
  };
  it('1オクターブ上/下で周波数が2倍/半分', () => { expect(freq(play(69))).toBeCloseTo(440, 1); expect(freq(play(81))).toBeCloseTo(880, 1); expect(freq(play(57))).toBeCloseTo(220, 1); });
  it('fine_tuneでセント差を補正', () => expect(freq(play(69, 'classic', { fine_tune: -50 }))).toBeCloseTo(440 * 2 ** (-50 / 1200), 1));
  it('pitch_shiftモードは事前レンダリング素材を使い長さを保つ', () => { const x = play(81, 'pitch_shift', {}, 0.95); expect(freq(x)).toBeCloseTo(880, 1); expect(rms(x.subarray(-2000))).toBeGreaterThan(0.2); });
  it('ループで素材長を超えて鳴る', () => expect(rms(play(69, 'classic', { loop_mode: 'forward', loop_start: 12000, loop_end: 24000, loop_crossfade: 10 }, 2).subarray(-4800))).toBeGreaterThan(0.2));
});

describe('エフェクト', () => {
  it('全エフェクトが有限値を返し、Wet=0なら原音(遅延のみ)', () => {
    const x = sine(220, 0.6);
    for (const t of Object.keys(spec.effects)) {
      const y = fx(t, {}, x); expect(y.every(Number.isFinite), t).toBe(true); expect(rms(y), t).toBeGreaterThan(1e-4);
      const u = new FxUnit(t, SR); u.setParams({}); u.bypass = true; (u as any).m = 0; const L = x.slice(0, 128), R = L.slice(); u.process(L, R, 128, { bpm: 120, tick: 0, ticksPerSample: 0.04, playing: true });
      if (!u.latency) expect(L, t).toEqual(x.slice(0, 128));
    }
  });
  it('オートチューンが最近のスケール音へ合わせる', () => {
    for (const [f, want, p] of [[448, 440, {}], [112, 110, {}], [870, 880, {}], [300, 293.665, { transpose: 0 }], [225, 220, {}], [430, 440, { key: 'A', scale: 'major_pentatonic' }], [220, 440, { transpose: 12 }]] as [number, number, any][]) {
      const got = freq(fx('autotune', p, sine(f, 1)).subarray(12000)); expect(Math.abs(1200 * Math.log2(got / want)), `${f}→${got}`).toBeLessThan(6);
    }
  });
  it('リミッターがシーリングを超えない', () => expect(Math.max(...fx('limiter', { gain: 24, ceiling: -1 }, sine(100, 0.5)).map(Math.abs))).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6));
  it('コンプレッサーの静特性(-10dB入力, -20dB閾値, 4:1 → -17.5dB)', () => {
    const y = fx('compressor', { threshold: -20, ratio: 4, knee: 0, attack: 0.1, release: 2000 }, sine(1000, 1, 10 ** (-10 / 20))); expect(20 * Math.log10(Math.max(...y.subarray(30000)))).toBeCloseTo(-17.5, 0);
  });
  it('ハードクリップで波形が割れる', () => { const y = fx('distortion', { drive: 40, output: 0, tone: 20000 }, sine(100, 0.2)); expect(rms(y.subarray(4800))).toBeGreaterThan(0.9); });
  it('EQとフィルター', () => {
    expect(rms(fx('eq', { mid2_freq: 1000, mid2_gain: 12 }, sine(1000, 1, 0.1)).subarray(9600)) / rms(sine(1000, 1, 0.1))).toBeCloseTo(3.98, 1);
    expect(rms(fx('lowpass', { freq: 1000 }, sine(1000, 1)).subarray(9600)) / rms(sine(1000, 1))).toBeCloseTo(0.707, 2);
  });
  it('ポンプは拍頭で下がり拍末で戻る', () => { const y = fx('pump', {}, new Float32Array(48000).fill(1)); expect(y[24000 + 400]).toBeLessThan(0.3); expect(y[23500]).toBeGreaterThan(0.95); });
  it('ミュートしたキックでサイドチェーンが効く', () => {
    const go = (on: boolean) => {
      const e = new Engine(SR); e.addAsset('m', asset(sine(440, 1))); e.addAsset('k', asset(sine(50, 1, 0.9)));
      const comp = { type: 'compressor', order: 0, bypass: false, mix: 1, params: { threshold: -30, ratio: 20, sidechain: on ? 'K' : '' } };
      e.setProject(project({ tracks: { M: track({ type: 'master', output: '' }), A: track({ volume_db: -20, effects: { c: comp } }), K: track({ mute: true }) }, clips: { a: clip({ gain_db: -30 }), k: clip({ track_id: 'K', media_id: 'k' }) } })); e.play(0); return rms(run(e, 24000)[0].subarray(12000));
    };
    expect(go(true) / go(false)).toBeLessThan(0.1);
  });
});

describe('計測と音源', () => {
  it('997Hz 0dBFSモノ片chで -3.01 LUFS', () => { const m = new LoudnessMeter(SR); m.push(sine(997, 5, 1), new Float32Array(5 * SR), 5 * SR); expect(m.read().integrated).toBeCloseTo(-3.01, 1); });
  it('True Peakがサンプル間ピークを捉える', () => { const x = Float32Array.from({ length: SR }, (_, i) => Math.sin(Math.PI / 2 * i + Math.PI / 4)), m = new LoudnessMeter(SR); m.push(x, x, SR); expect(m.read().truePeak).toBeGreaterThan(-0.4); expect(m.read().truePeak).toBeLessThan(0.4); });
  it('全シンセプリセットが発音し、減衰する', () => {
    for (const [n, params] of Object.entries(spec.synth.presets)) {
      const e = new Engine(SR); e.setProject(project({ tracks: { M: track({ type: 'master', output: '' }), S: track({ type: 'instrument', instrument: { type: 'synth', params } }) } }));
      e.noteOn('S', 60, 100); const [L] = run(e, 24000), pk = Math.max(...L.map(Math.abs)); expect(pk, n).toBeGreaterThan(0.05); expect(pk, n).toBeLessThan(1.5);
      e.noteOff('S', 60); run(e, 48000 * 3); expect(rms(run(e, 4800)[0]), n).toBeLessThan(1e-4);
    }
  });
  it('サイン波シンセの音程', () => { const e = new Engine(SR); e.setProject(project({ tracks: { M: track({ type: 'master', output: '' }), S: track({ type: 'instrument', instrument: { type: 'synth', params: { osc1_wave: 'sine', filter_type: 'off' } } }) } })); e.noteOn('S', 69, 100); expect(freq(run(e, SR)[0])).toBeCloseTo(440, 1); });
  it('float WAVの往復', () => { const x = sine(440, 0.01), b = new Uint8Array(44 + x.length * 4); b.set(wavHeader(x.length, 1, SR)); b.set(new Uint8Array(x.buffer), 44); expect(parseWav(b.buffer).channels[0]).toEqual(x); });
});

describe('ピッチベンド', () => {
  const N = SR / 2; // 1拍
  const midi = (start: number, notes: number[], cc: any = {}, length = 960) => ({ type: 'midi', track_id: 'S', name: '', start, length, muted: false, cc, notes: Object.fromEntries(notes.map((s, i) => ['n' + i, { pitch: 69, start: s, duration: 960, velocity: 100 }])) });
  const doc = (clips: any) => project({ tracks: { M: track({ type: 'master', output: '' }), S: track({ type: 'instrument', instrument: { type: 'synth', params: { osc1_wave: 'sine', filter_type: 'off', amp_release: 5 } } as any }) }, clips });
  const make = (clips: any) => { const e = new Engine(SR); e.setProject(doc(clips)); return e; };
  const hz = (x: Float32Array, beat: number) => freq(x.subarray(beat * N + 6000, beat * N + 18000));
  const up = { bend: [{ tick: 0, value: 12 }] };
  it('クリップが終わると、0に戻していなくても次の音は元の音程', () => {
    const e = make({ a: midi(0, [0], up), b: midi(960, [0]) }); e.play(0); const [L] = run(e, 2 * N);
    expect(hz(L, 0)).toBeCloseTo(880, 0); expect(hz(L, 1)).toBeCloseTo(440, 0);
  });
  it('同じクリップの中では次の音にも効き続ける', () => { const e = make({ a: midi(0, [0, 960], up, 1920) }); e.play(0); expect(hz(run(e, 2 * N)[0], 1)).toBeCloseTo(880, 0); });
  it('続くクリップのベンドは先頭から効く', () => { const e = make({ b: midi(960, [0], { bend: [{ tick: 0, value: -12 }] }), a: midi(0, [0], up) }); e.play(0); expect(hz(run(e, 2 * N)[0], 1)).toBeCloseTo(220, 0); });
  it('再生し直し・停止後の試し弾き・削除後に残らない', () => {
    const a = midi(0, [0]), b = midi(960, [0], up), e = make({ a, b }); e.play(0); run(e, 2 * N - 4800); e.play(0); expect(hz(run(e, N)[0], 0)).toBeCloseTo(440, 0);
    run(e, N - 4800); e.stop(); run(e, SR); e.noteOn('S', 69, 100); expect(hz(run(e, N)[0], 0)).toBeCloseTo(440, 0); e.noteOff('S', 69);
    e.play(N); run(e, 4800); e.setProject(doc({ a, b: midi(960, [0]) })); e.play(N); expect(hz(run(e, N)[0], 0)).toBeCloseTo(440, 0);
  });
  it('途中から再生してもベンドが効く', () => { const e = make({ a: midi(0, [0, 960], up, 1920) }); e.play(N); expect(hz(run(e, N)[0], 0)).toBeCloseTo(880, 0); });
  it('外部鍵盤のベンドは再生開始で消えない', () => { const e = make({ a: midi(0, [0]) }); e.liveCC('S', 'bend', 12); e.play(0); expect(hz(run(e, N)[0], 0)).toBeCloseTo(880, 0); });
});

describe('クリップのエフェクト', () => {
  const E = (type: string, params: any = {}, o: any = {}): any => ({ type, order: 0, bypass: false, mix: 1, params, ...o });
  const M = track({ type: 'master', output: '' });
  const play = (tracks: any, clips: any, n: number, assets: Record<string, Float32Array> = {}, from = 0) => { const e = new Engine(SR); for (const k in assets) e.addAsset(assetKey(k, 1, 0), asset(assets[k])); e.setProject(project({ tracks: { M, ...tracks }, clips })); e.play(from); return { e, x: run(e, n)[0] }; };
  const cut = { x: E('lowpass', { freq: 200 }) };
  it('挿したクリップだけにかかり、隣のクリップは変わらない', () => {
    const m = { m: sine(4000, 0.5) }, T = { A: track({}) }, a = clip({ length: SR / 2 }), b = clip({ length: SR / 2, start: 960 });
    const dry = play(T, { a, b }, SR, m).x, wet = play(T, { a: { ...a, effects: cut }, b }, SR, m).x;
    expect(rms(wet.subarray(2000, 22000))).toBeLessThan(rms(dry.subarray(2000, 22000)) * 0.05);
    let d = 0; for (let i = SR / 2 + 2400; i < SR; i++) d = Math.max(d, Math.abs(wet[i] - dry[i])); expect(d).toBeLessThan(1e-3);
  });
  it('バイパスしたエフェクトは音を変えず、トラックのミュートとソロにも従う', () => {
    const m = { m: sine(300, 1) }, a = clip({ effects: { x: E('chorus', { }, { bypass: true }) } }), dry = play({ A: track({}) }, { a: clip() }, SR, m).x;
    const x = play({ A: track({}) }, { a }, SR, m).x; let d = 0; x.forEach((v, i) => { d = Math.max(d, Math.abs(v - dry[i])); }); expect(d).toBeLessThan(1e-5);
    expect(rms(play({ A: track({ mute: true }) }, { a }, SR / 2, m).x)).toBe(0); expect(rms(play({ A: track({}), B: track({ solo: true }) }, { a }, SR / 2, m).x)).toBe(0); expect(rms(play({ A: track({ solo: true }) }, { a }, SR / 2, m).x)).toBeGreaterThan(0.1);
  });
  it('遅延のあるエフェクトを挿しても、同じトラックの他のクリップと揃う', () => {
    const imp = new Float32Array(SR / 2); imp[1000] = 0.5; const a = clip({ length: SR / 2, effects: { x: E('limiter', { ceiling: 0 }) } }), b = clip({ length: SR / 2 });
    const { e, x } = play({ A: track({}) }, { a, b }, SR / 2, { m: imp }), hot = [...x.keys()].filter(i => Math.abs(x[i]) > 0.05);
    expect(hot).toEqual([1000 + e.latency]); expect(e.latency).toBeGreaterThan(0); expect(x[hot[0]]).toBeCloseTo(1, 2);
  });
  it('MIDIクリップでも、そのクリップの音だけにかかる。編集の途中でも切り替わる', () => {
    const n = (o = {}): any => ({ type: 'midi', track_id: 'A', name: '', start: 0, length: 960, notes: { n: { pitch: 84, start: 0, duration: 900, velocity: 100 } }, cc: {}, muted: false, ...o }), T = { A: track({ type: 'instrument', instrument: { type: 'synth', params: {} } as any }) };
    const dry = play(T, { a: n(), b: n({ start: 960 }) }, SR).x, clips = { a: n({ effects: { x: E('lowpass', { freq: 60 }) } }), b: n({ start: 960 }) }, wet = play(T, clips, SR).x;
    expect(rms(wet.subarray(0, 22000))).toBeLessThan(rms(dry.subarray(0, 22000)) * 0.3); expect(rms(wet.subarray(SR / 2))).toBeGreaterThan(rms(dry.subarray(SR / 2)) * 0.8);
    const e = new Engine(SR); e.setProject(project({ tracks: { M, ...T } as any, clips: { a: n() } as any })); e.play(0); expect(Object.keys(e.readMeters()).sort()).toEqual(['A', 'M']);
    e.patch([[['clips', 'a', 'effects'], { $absent: true }, clips.a.effects]]); expect(rms(run(e, 22000)[0])).toBeLessThan(rms(dry.subarray(0, 22000)) * 0.3); expect(Object.keys(e.readMeters()).sort()).toEqual(['A', 'M']);
    e.patch([[['clips', 'a', 'effects'], clips.a.effects, { $absent: true }]]); e.play(0); expect(rms(run(e, 22000)[0])).toBeGreaterThan(rms(dry.subarray(0, 22000)) * 0.8);
  });
  it('余韻はクリップの後ろへ伸び、長い無音の後に処理を休んでも次の再生は同じ', () => {
    const m = { m: sine(300, 0.25) }, a = clip({ length: SR / 4, effects: { x: E('delay', { sync: '1/4', feedback: 0.3 }) } });
    const { e, x } = play({ A: track({}) }, { a }, SR * 2, m); expect(rms(x.subarray(SR / 2, SR * 0.7))).toBeGreaterThan(0.05);
    run(e, SR * 20); e.play(0); const y = run(e, SR * 2)[0]; let d = 0; y.forEach((v, i) => { d = Math.max(d, Math.abs(v - x[i])); }); expect(d).toBeLessThan(1e-3);
  });
});
describe('テープストップ', () => {
  const E = (params: any): any => ({ x: { type: 'tape_stop', order: 0, bypass: false, mix: 1, params } }), M = track({ type: 'master', output: '' });
  const go = (o: any, clips: any, n: number, from = 0) => { const e = new Engine(SR); e.addAsset(assetKey('m', 1, 0), asset(sine(800, 2))); e.setProject(project({ tracks: { M, A: track(o) }, clips })); e.play(from); return run(e, n)[0]; };
  it('クリップの終わりの1拍で音程が下がり、終わりで止まる。その前は変わらない', () => {
    const dry = go({}, { a: clip() }, SR * 1.5), x = go({}, { a: clip({ effects: E({ length: '1/4' }) }) }, SR * 1.5);
    for (let i = 0; i < SR / 2; i += 7) expect(x[i]).toBeCloseTo(dry[i], 5);
    expect(freq(x.subarray(SR * 0.6, SR * 0.65))).toBeCloseTo(800 * 0.75, -1.5); expect(freq(x.subarray(SR * 0.85, SR * 0.9))).toBeLessThan(260); expect(rms(x.subarray(SR))).toBe(0);
    let j = 0; for (let i = 1; i < SR; i++) j = Math.max(j, Math.abs(x[i] - x[i - 1])); expect(j).toBeLessThan(0.06); // 元の正弦波の傾き以内=プチ音が無い
  });
  it('途中から再生しても、同じ位置で同じ音になる', () => { const c = { a: clip({ effects: E({ length: '1/8' }) }) }, x = go({}, c, SR), y = go({}, c, SR / 2, SR / 2); for (let i = 0; i < SR / 2; i += 11) expect(Math.abs(y[i] - x[i + SR / 2])).toBeLessThan(1e-3); expect(freq(y.subarray(18000, 20000))).toBeLessThan(700); });
  it('トラックでは、オートメーションで止めて戻せる', () => {
    const a = clip({ length: SR * 2 }), x = go({ effects: E({ length: '1/8' }), automation: { 'fx:x:stop': [{ tick: 959, value: 0 }, { tick: 960, value: 1 }, { tick: 1919, value: 1 }, { tick: 1920, value: 0 }] } }, { a }, SR * 1.5);
    expect(freq(x.subarray(1000, 20000))).toBeCloseTo(800, 0); expect(freq(x.subarray(27000, 30000))).toBeLessThan(700); expect(rms(x.subarray(SR * 0.8, SR * 0.98))).toBe(0); expect(freq(x.subarray(SR + 3000, SR * 1.4))).toBeCloseTo(800, 0);
    let j = 0; for (let i = 1; i < x.length; i++) j = Math.max(j, Math.abs(x[i] - x[i - 1])); expect(j).toBeLessThan(0.06);
  });
});
describe('クリップのエフェクトの境目', () => {
  const E = (type: string, params: any = {}, o: any = {}): any => ({ x: { type, order: 0, bypass: false, mix: 1, params, ...o } }), M = track({ type: 'master', output: '' }), off = E('eq', {}, { bypass: true });
  const mk = (tracks: any, clips: any, assets: Record<string, Float32Array> = {}, o: any = {}) => { const e = new Engine(SR); for (const k in assets) e.addAsset(assetKey(k, 1, 0), asset(assets[k])); e.setProject(project({ tracks: { M, ...tracks }, clips, ...o })); return e; };
  const jump = (x: Float32Array) => { let j = 0; for (let i = 1; i < x.length; i++) j = Math.max(j, Math.abs(x[i] - x[i - 1])); return j; };
  const midi = (o: any = {}): any => ({ type: 'midi', track_id: 'A', name: '', start: 0, length: 1920, notes: { n: { pitch: 60, start: 0, duration: 1900, velocity: 100 } }, cc: {}, muted: false, ...o }), S = (params: any = {}) => track({ type: 'instrument', instrument: { type: 'synth', params: { sustain: 1, ...params } } as any });
  it('ミュート・ソロの外でも、サイドチェーンの合図は届く', () => {
    const T = (k: any, a: any) => ({ K: track(k), A: track({ ...a, effects: { c: { type: 'compressor', order: 0, bypass: false, mix: 1, params: { sidechain: 'K', threshold: -50, ratio: 30, attack: 0.1 } } } }) }), m = { k: sine(60, 1, 0.9), m: sine(400, 1) };
    for (const t of [T({ mute: true }, {}), T({}, { solo: true })]) { const go = (fx: any) => { const e = mk(t, { k: clip({ track_id: 'K', media_id: 'k', ...fx }), a: clip() }, m); e.play(0); return rms(run(e, SR)[0].subarray(4800)); }; expect(go({ effects: off })).toBeCloseTo(go({}), 3); }
  });
  it('止まった後に再生を止めても、余韻は戻ってこない', () => {
    const e = mk({ A: S({ release: 2000 }) }, { a: midi({ effects: E('tape_stop') }) }); e.play(0); run(e, SR); e.stop(); expect(rms(run(e, SR / 2)[0])).toBeLessThan(1e-4);
    const f = mk({ A: S({ release: 2000 }) }, { a: midi({ effects: E('tape_stop') }) }); f.play(0); run(f, SR * 0.7); f.stop(); const y = run(f, SR / 2)[0]; expect(rms(y.subarray(1000))).toBeLessThan(1e-4);
    f.play(0); expect(rms(run(f, SR * 0.4)[0])).toBeGreaterThan(0.05);
  });
  it.each([[120, 60], [60, 120], [120, 100]])('減速の途中でテンポが%i→%iに変わっても、途切れない', (a, b) => {
    const f = mk({ A: track({}) }, { a: clip({ length: SR * 2, effects: E('tape_stop', { length: '1/2' }) }) }, { m: sine(200, 3) }, { tempo_map: [{ tick: 0, bpm: a }, { tick: Math.round(1.6 * a / 60 * 960), bpm: b }] }); f.play(0); const x = run(f, SR * 2.2)[0];
    expect(jump(x)).toBeLessThan(0.02); expect(rms(x.subarray(SR * 1.6, SR * 1.65))).toBeGreaterThan(0.1); expect(rms(x.subarray(SR * 2))).toBe(0);
  });
  it('他のクリップのCCは、エフェクトの有無に関係なく後ろへ続く', () => {
    const cs = (x: any, y: any) => ({ a: midi({ length: 960, cc: { 11: [{ tick: 0, value: 20 }] }, ...x }), b: midi({ start: 960, length: 960, ...y }) }), go = (x: any, y: any) => { const e = mk({ A: S() }, cs(x, y)); e.play(0); return rms(run(e, SR)[0].subarray(SR * 0.6)); };
    const want = go({}, {}); expect(go({}, { effects: off })).toBeCloseTo(want, 3); expect(go({ effects: off }, {})).toBeCloseTo(want, 3);
  });
  it('再生中に最後のエフェクトを外しても、鳴っている音は終わりまで続く', () => {
    const e = mk({ A: S() }, { a: midi({ effects: off }) }); e.play(0); run(e, SR / 4); e.patch([[['clips', 'a', 'effects'], off, { $absent: true }]]); const x = run(e, SR)[0]; expect(rms(x.subarray(SR * 0.3, SR * 0.6))).toBeGreaterThan(0.05); expect(rms(x.subarray(SR * 0.95))).toBeLessThan(0.02);
    e.play(0); const y = run(e, SR)[0], f = mk({ A: S() }, { a: midi() }); f.play(0); expect(rms(y)).toBeCloseTo(rms(run(f, SR)[0]), 2);
  });
  it('離れたクリップのエフェクトは、近づくまで作らない', () => {
    const cs = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['c' + i, clip({ start: i * 38400, length: SR / 2, effects: E('delay') })])), e = mk({ A: track({}) }, cs, { m: sine(300, 1) }), awake = () => [...(e as any).ch.values()].filter((c: any) => c.lane && c.fx.some((f: any) => f.u.fx)).length;
    expect(awake()).toBe(0); e.play(0); run(e, SR); expect(awake()).toBe(1); expect(rms(run(e, SR)[0])).toBeGreaterThan(1e-4);
  });
});
