import { describe, expect, it } from 'vitest';
import { Engine, builtinDefinitions, hannSpectrumDb, midiToFreq, packAssetKey, packs, requiredAssets, requiredDefinitions, resolvePatch, type Asset, type PackDef, type Project, type Track } from '../src/index.ts';

const SR = 48000;
const track = (o: Partial<Track>): Track => ({ type: 'instrument', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: '', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
const inst = (id: string, params: any = {}, o: any = {}): any => ({ type: 'pack', instrument_id: id, version: '1', params, seed: 1, dry: false, pads: {}, pad_outputs: {}, ...o });
const doc = (tracks: any, clips: any = {}): Project => ({ id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: false, start: 0, end: 3840 }, markers: {}, tracks: { M: track({ type: 'master' }), ...tracks }, clips, samplers: {} });
const midi = (notes: [number, number, number, number][]): any => ({ type: 'midi', track_id: 'S', name: '', start: 0, length: 7680, cc: {}, muted: false, notes: Object.fromEntries(notes.map(([pitch, start, duration, velocity], i) => ['n' + i, { pitch, start, duration, velocity }])) });
function run(e: Engine, n: number, B = 128) { const L = new Float32Array(n), R = new Float32Array(n), a = new Float32Array(B), b = new Float32Array(B); for (let i = 0; i < n; i += B) { const k = Math.min(B, n - i); e.process(a, b, k); L.set(a.subarray(0, k), i); R.set(b.subarray(0, k), i); } return [L, R]; }
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length), peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const live = (id: string, params: any = {}, o: any = {}) => { const e = new Engine(SR); e.setProject(doc({ S: track({ instrument: inst(id, params, o) }) })); return e; };
const play = (id: string, pitch: number, vel: number, params: any = {}, sec = 0.6, o: any = {}) => { const e = live(id, params, o); e.noteOn('S', pitch, vel); return run(e, sec * SR); };
/** 指定周波数帯のうち最も強い成分(dBFS) */
const level = (x: Float32Array, f: number, n = 16384) => { const o = new Float32Array(n / 2); hannSpectrumDb(x.subarray(0, n), o); const k = Math.round(f * n / SR); return Math.max(...o.subarray(k - 2, k + 3)); };
const synths = Object.values(packs).filter(d => d.kind === 'synth');

describe('電子音源16種', () => {
  it('16種あり、各4マクロを持つ', () => { expect(builtinDefinitions().size).toBe(16); for (const d of Object.values(packs)) expect(d.macros.length).toBe(4); });
  it('全音色・全音域・全強弱で、無音・非有限・クリップがない', () => {
    for (const d of synths) for (const [n, v] of [[36, 100], [60, 40], [60, 127], [84, 127], [108, 127]]) {
      const [L, R] = play(d.id, n, v, {}, 0.8), p = Math.max(peak(L), peak(R)), at = `${d.id} n${n} v${v} peak ${p}`;
      expect(L.every(Number.isFinite) && R.every(Number.isFinite), at).toBe(true); expect(p, at).toBeGreaterThan(0.01); expect(p, at).toBeLessThan(0.98);
      expect(Math.abs(L.reduce((a, b) => a + b, 0) / L.length), at + ' DC').toBeLessThan(0.02);
    }
  });
  it('音色間の音量差が12dB以内', () => {
    const v = synths.map(d => [d.id, 20 * Math.log10(Math.max(...[0, 1, 2, 3, 4, 5].map(k => rms(play(d.id, d.id.includes('sub') || d.id.includes('bass') ? 36 : 72, 90, {}, 0.6)[0].subarray(k * 4800, (k + 1) * 4800)))))] as [string, number]);
    console.log(v.map(([a, b]) => `${a} ${b.toFixed(1)}`).join(' | ')); const x = v.map(a => a[1]); expect(Math.max(...x) - Math.min(...x)).toBeLessThan(12);
  });
  it('全パッドが鳴り、すべて別の音になる', () => {
    const sig = packs['drums.pop'].pads!.map(p => { const [L] = play('drums.pop', p.note, 127, {}, 0.9), k = peak(L); expect(L.every(Number.isFinite), p.id).toBe(true); expect(k, p.id).toBeGreaterThan(0.03); expect(k, p.id).toBeLessThan(0.98); return rms(L).toFixed(6); });
    expect(new Set(sig).size).toBe(12);
  });
  it('全パラメータの両端で発散しない', () => {
    for (const d of builtinDefinitions().values()) for (const [k, q] of Object.entries(d.params)) for (const v of q.type === 'float' ? [q.min!, q.max!] : q.type === 'bool' ? [true, false] : q.options!) {
      const [L] = play(d.id, d.pads ? 38 : 60, 100, { [k]: v }, 0.12); expect(L.every(Number.isFinite) && peak(L) < 8, `${d.id}.${k}=${v} ${peak(L)}`).toBe(true);
    }
  }, 60000);
  it('4マクロを動かすと実際に音が変わる', () => {
    for (const d of builtinDefinitions().values()) for (const m of d.macros) {
      const q = d.params[m], hi = Math.abs(q.max! - +q.default) > Math.abs(q.min! - +q.default) ? q.max! : q.min!, seq = (params: any) => { const e = live(d.id, params); e.play(0); const n = d.pads ? 38 : 60; e.noteOn('S', n, 100); const a = run(e, 12000); e.noteOn('S', n + (d.pads ? 0 : 5), 100); const b = run(e, 12000); e.noteOff('S', n + 5); e.noteOff('S', n); return [...a[0], ...run(e, 6000)[0], ...b[0]]; };
      const a = seq({}), b = seq({ [m]: hi }); expect(Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length), `${d.id}.${m}`).toBeGreaterThan(1e-4);
    }
  }, 60000);
});

describe('仕様どおりの音作り', () => {
  it('Piko Piko: 25%は4倍音、50%は2倍音、12.5%は8倍音が消える', () => {
    const f = midiToFreq(60), h = (pw: number, n: number) => { const x = play('chip.pico', 60, 100, { pulse_width: pw, sustain: 1, brightness: 1 }, 0.5)[0].subarray(4000); return level(x, f * n) - level(x, f); };
    expect(h(.25, 4)).toBeLessThan(-50); expect(h(.25, 2)).toBeGreaterThan(-12); expect(h(.5, 2)).toBeLessThan(-50); expect(h(.125, 8)).toBeLessThan(-50); expect(h(.125, 4)).toBeGreaterThan(-20);
  });
  it('高音域でも折り返しノイズが-60dB未満', () => {
    const x = play('chip.pico', 103, 127, { sustain: 1, brightness: 1 }, 0.6)[0].subarray(6000), n = 16384, o = new Float32Array(n / 2), f = midiToFreq(103); hannSpectrumDb(x.subarray(0, n), o);
    let worst = -200; const top = Math.max(...o); for (let k = 20; k < n / 2; k++) { const r = k * SR / n / f; if (Math.abs(r - Math.round(r)) * f > 25) worst = Math.max(worst, o[k]); } expect(worst - top).toBeLessThan(-60);
  });
  it('Bubble Pop: +12半音から基準音へ下がる', () => {
    const x = play('chip.bubble', 60, 100, { roundness: 0, sustain: 1 }, 0.4)[0], fz = (a: number, b: number) => { let c = 0; for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) c++; return c * SR / (b - a); };
    expect(fz(0, 480)).toBeGreaterThan(350); expect(fz(4800, 14400)).toBeCloseTo(261.6, -1);
  });
  it('Sugar Bell: 変調指数が180msで下がり倍音が減る', () => { const x = play('kawaii.bell', 60, 100, { reverb_send: 0 }, 0.8)[0], f = midiToFreq(60), d = (o: number) => level(x.subarray(o), f * 4, 4096) - level(x.subarray(o), f, 4096); expect(d(0) - d(16000)).toBeGreaterThan(12); });
  it('Jelly Pluck: 強く弾くほど明るい', () => { const c = (v: number) => { const x = play('kawaii.pluck', 48, v, { reverb_send: 0, delay_send: 0 }, 0.4)[0], f = midiToFreq(48); return level(x.subarray(3000), f * 19, 4096) - level(x.subarray(3000), f, 4096); }; expect(c(127) - c(40)).toBeGreaterThan(4); });
  it('Supersaw: モノ合成しても音量低下が4dB未満', () => { for (const w of [.9, 1]) { const [L, R] = play('future.saw', 60, 100, { width: w, reverb_send: 0 }, 1), m = L.map((v, i) => (v + R[i]) / 2); expect(20 * Math.log10(rms(m) / Math.sqrt((rms(L) ** 2 + rms(R) ** 2) / 2))).toBeGreaterThan(-4); } });
  it('Crunch Bass: 芯の低域は中央で、歪みを上げても基音が残る', () => { const f = midiToFreq(33), g = (d: number) => { const [L, R] = play('hyper.bass', 33, 100, { drive_db: d }, 0.6); expect(level(L.map((v, i) => v - R[i]), f)).toBeLessThan(-60); return level(L.subarray(4000), f); }; expect(Math.abs(g(48) - g(0))).toBeLessThan(2); });
  it('テンポ同期ダッキングは再生中だけ効き、dryで外れる', () => {
    const go = (o: any, on = true) => { const e = live('future.saw', { ducking: 1, attack_ms: 0 }, o); if (on) e.play(0); e.noteOn('S', 60, 100); const x = run(e, 48000)[0]; return rms(x.subarray(24100, 26000)) / rms(x.subarray(44000, 47000)); };
    expect(go({})).toBeLessThan(0.3); expect(go({}, false)).toBeGreaterThan(0.6); expect(go({ dry: true })).toBeGreaterThan(0.6);
  });
  it('シード: 同じなら同一、違えば別の結果', () => { const a = play('hyper.glitch', 60, 100, {}, .3, { seed: 5 })[0]; expect(play('hyper.glitch', 60, 100, {}, .3, { seed: 5 })[0]).toEqual(a); expect(play('hyper.glitch', 60, 100, {}, .3, { seed: 6 })[0]).not.toEqual(a); });
  it('音色切替でクリックしない', () => { const e = live('future.sub'); e.noteOn('S', 40, 127); run(e, 9600); e.patch([[['tracks', 'S', 'instrument'], null, inst('chip.pico')]]); const [x] = run(e, 4800); let d = 0; for (let i = 1; i < x.length; i++) d = Math.max(d, Math.abs(x[i] - x[i - 1])); expect(d).toBeLessThan(0.05); });
});

describe('再生と書き出し・パッド', () => {
  it('2回再生しても、ブロック境界が同じなら完全一致する', () => {
    const d = doc({ S: track({ instrument: inst('future.pad') }), T: track({ instrument: inst('drums.pop') }) }, { a: midi([[60, 100, 900, 90], [64, 700, 500, 100]]), b: { ...midi([[36, 0, 100, 100], [39, 960, 100, 100], [42, 1440, 100, 100]]), track_id: 'T' } });
    const e = new Engine(SR); e.setProject(d); e.play(0); const a = run(e, 48000)[0]; e.stop(); run(e, 9600); e.panic(); e.play(0); const b = run(e, 48000)[0]; expect(rms(a)).toBeGreaterThan(0.01);
    const f = new Engine(SR); f.setProject(d); f.play(0); expect(run(f, 48000)[0]).toEqual(a); expect(Math.max(...a.map((v, i) => Math.abs(v - b[i])))).toBeLessThan(1e-4);
  });
  it('クローズドハットがオープンハットを止める', () => {
    const go = (close: boolean) => { const e = live('drums.pop', { reverb_send: 0 }); e.noteOn('S', 46, 127); run(e, 2400); if (close) e.noteOn('S', 42, 1); run(e, 5000); return rms(run(e, 4800)[0]); }; expect(go(true)).toBeLessThan(go(false) * 0.1);
  });
  const smp = (f: number, a = .5, n = SR): Asset => ({ sampleRate: SR, channels: [Float32Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / SR))], length: n });
  it('パッドを素材に差し替え、個別出力へ送れる', () => {
    const e = new Engine(SR); e.addAsset('med', smp(1000)); const i = inst('drums.pop', { reverb_send: 0 }, { pads: { kick: { media_id: 'med', start: 0, end: 24000 } }, pad_outputs: { kick: 'G' } });
    const d = doc({ S: track({ instrument: i, volume_db: -96 }), G: track({ type: 'group' }) }); e.setProject(d); expect(requiredAssets(d)).toContain('med');
    e.noteOn('S', 36, 127); const [L] = run(e, 24000); expect(level(L, 1000)).toBeGreaterThan(-10); e.noteOn('S', 38, 127); run(e, 24000); expect(rms(run(e, 1000)[0])).toBeLessThan(1e-3);
  });
  const z = (o: any) => ({ key_low: 0, key_high: 127, vel_low: 1, vel_high: 127, root: 69, tune: 0, gain: 0, pan: 0, key_track: true, rand_low: 0, rand_high: 1, seq: 1, seq_len: 1, start: 0, end: 0, loop: false, loop_start: 0, loop_end: 0, veltrack: 100, release_ms: 600, cutoff: 0, resonance: .7, ...o });
  const piano: PackDef = { ...packs['piano.upright_kw'], zones: [z({ file: 'lo', vel_high: 80, loop: true, loop_start: 24000, loop_end: 24000 + 48000 / 440 * 20 }), z({ file: 'hi', vel_low: 81 })] };
  const pno = () => { const e = live('piano.upright_kw'); const miss: string[] = []; e.onMissing = k => miss.push(k); e.setDefinition('piano.upright_kw', piano); e.addAsset(packAssetKey(piano.id, 'lo'), smp(440)); e.addAsset(packAssetKey(piano.id, 'hi'), smp(441 * 2)); return { e, miss }; };
  it('録音音源: 強弱で別の録音・ループ・離鍵減衰', () => {
    let { e } = pno(); e.noteOn('S', 69, 60); let x = run(e, 96000)[0]; expect(level(x, 440)).toBeGreaterThan(level(x, 882) + 40); expect(rms(x.subarray(90000))).toBeGreaterThan(0.02); e.noteOff('S', 69); run(e, 4800); expect(rms(run(e, 4800)[0])).toBeGreaterThan(1e-4); run(e, 48000); expect(rms(run(e, 4800)[0])).toBeLessThan(1e-5);
    e = pno().e; e.noteOn('S', 69, 120); x = run(e, 24000)[0]; expect(level(x, 882)).toBeGreaterThan(level(x, 440) + 40);
  });
  it('ループの継ぎ目を重ねる: 途切れず、音量も保つ', () => {
    // 似ていない2つの音(660Hzと440Hz)をつなぐ、いちばん厳しい場合
    const n = SR * 2, x = Float32Array.from({ length: n }, (_, i) => .5 * Math.sin(2 * Math.PI * (i < SR ? 660 * i : 660 * SR + 440 * (i - SR)) / SR + Math.PI / 2)), at = 24000, end = 90013;
    const go = (o: any) => { const e = live('piano.upright_kw'); e.setDefinition('piano.upright_kw', { ...piano, zones: [z({ file: 'lo', loop: true, loop_start: at, loop_end: end, ...o })] }); e.addAsset(packAssetKey(piano.id, 'lo'), { sampleRate: SR, channels: [x], length: n }); e.noteOn('S', 69, 127); return run(e, SR * 5)[0]; };
    const bend = (y: Float32Array) => { let m = 0; for (let i = 48500; i < y.length - 1; i++) m = Math.max(m, Math.abs(y[i + 1] - 2 * y[i] + y[i - 1])); return m / peak(y); };
    const a = go({}), b = go({ loop_xfade: 4800, loop_corr: 0 }); expect(bend(a)).toBeGreaterThan(.03); expect(bend(b)).toBeLessThan(.012);
    const mid = rms(b.subarray(end - 2700, end - 2100)), body = rms(b.subarray(60000, 80000)); expect(Math.abs(20 * Math.log10(mid / body))).toBeLessThan(1); expect(rms(b.subarray(SR * 4))).toBeGreaterThan(body * .9);
  });
  it('エクスプレッションで音量が、ベンドで伸ばしている音の高さが動く', () => {
    const { e } = pno(); e.noteOn('S', 69, 60); run(e, 9600); const a = rms(run(e, 9600)[0]); e.liveCC('S', '11', 32); const x = run(e, 9600)[0], b = rms(x.subarray(4800)); expect(b / a).toBeCloseTo(32 / 127, 2);
    let jump = 0; for (let i = 1; i < x.length; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1])); expect(jump).toBeLessThan(a * 2 ** .5 * 2 * Math.PI * 440 / SR * 1.3); // 切り替わりで段が付かない
    e.liveCC('S', '11', 127); e.liveCC('S', 'bend', 12); run(e, 4800); const y = run(e, 24000)[0]; expect(level(y, 880)).toBeGreaterThan(level(y, 440) + 40);
    e.panic(); e.noteOn('S', 69, 60); run(e, 9600); expect(rms(run(e, 9600)[0])).toBeCloseTo(a, 3);
  });
  it('ペダルを踏む間は離鍵しても伸びる', () => { const { e } = pno(); e.liveCC('S', '64', 127); e.noteOn('S', 69, 60); run(e, 4800); e.noteOff('S', 69); run(e, 48000); expect(rms(run(e, 4800)[0])).toBeGreaterThan(0.02); e.liveCC('S', '64', 0); run(e, 48000); expect(rms(run(e, 4800)[0])).toBeLessThan(1e-4); });
  it('同音連打で前の音が残り続けない', () => { const { e } = pno(); for (let i = 0; i < 8; i++) { e.noteOn('S', 69, 60); run(e, 2400); } expect((e as any).ch.get('S').inst.samples.length).toBeLessThan(6); });
  it('未導入の定義と使用ゾーンの素材だけを要求する', () => {
    const d = doc({ S: track({ instrument: inst('piano.upright_kw') }) }, { a: midi([[69, 0, 100, 100]]) }); expect(requiredDefinitions(d)).toEqual(['piano.upright_kw']);
    const e = new Engine(SR), q: string[] = []; e.onMissingDefinition = i => q.push(i); e.setProject(d); expect(q).toEqual(['piano.upright_kw']);
    expect(requiredAssets(d, new Map([[piano.id, piano]]))).toEqual(['pack:piano.upright_kw/hi']);
  });
  it('乱数とラウンドロビンで別の録音に切り替わる', () => {
    const def: PackDef = { ...packs['drums.muldjord'], zones: [0, 1, 2, 3].map(i => z({ file: 'k' + i, pad: 'kick_l', rand_low: i / 4, rand_high: (i + 1) / 4, key_track: false, veltrack: 0 })) };
    for (const variation of ['random', 'round_robin']) { const e = live(def.id, { variation }), used: string[] = []; e.onMissing = k => used.push(k); e.setDefinition(def.id, def); for (let i = 0; i < 24; i++) e.noteOn('S', 36, 100); expect(new Set(used).size).toBe(4); }
  });
  it('resolvePatchは既定値で元のpatchと同じ音量になる', () => { for (const d of builtinDefinitions().values()) if (d.patch.v?.gain) expect(resolvePatch(d, {}).v.gain).toBe(d.patch.v.gain); });
});

describe('発音の通知(チュートリアルの判定用)', () => {
  const song = (on: boolean) => { const ev: any[] = [], d = doc({ S: track({ instrument: inst('chip.pico') }), T: track({ instrument: inst('chip.pico') }) }, { c: { ...midi([[72, 0, 240, 100]]), length: 3840 }, d: { ...midi([[60, 960, 240, 90]]), length: 3840, track_id: 'T' } }); d.loop.enabled = true; const e = new Engine(SR); e.setProject(d); if (on) e.watch = x => ev.push(x); e.play(0); const out = run(e, SR * 3); return { ev, out }; };
  it('ノートIDと周回数を伝え、別トラックと区別できる', () => {
    const { ev } = song(true), n = ev.filter(x => x.t === 'note'); expect(n.filter(x => x.track === 'S').map(x => [x.note, x.pass])).toEqual([['n0', 0], ['n0', 1]]); expect(n.filter(x => x.track === 'T').length).toBe(2); expect(ev.filter(x => x.t === 'loop').map(x => x.pass)).toEqual([1]);
  });
  it('通知の有無で音は変わらない', () => { expect(song(true).out).toEqual(song(false).out); });
  it('閉じたハットが、鳴っている開いたハットを止めた時だけ通知する', () => {
    const e = live('drums.pop'), ev: any[] = []; e.watch = x => ev.push(x); e.noteOn('S', 42, 100); run(e, 2400); expect(ev.filter(x => x.t === 'choke')).toEqual([]);
    e.noteOn('S', 46, 100); run(e, 2400); e.noteOn('S', 42, 100); expect(ev.filter(x => x.t === 'choke')).toEqual([{ t: 'choke', pad: 'hat_open', by: 'hat_closed', track: 'S' }]); expect(ev.filter(x => x.t === 'voice').map(x => x.pad)).toEqual(['hat_closed', 'hat_open', 'hat_closed']);
  });
});
