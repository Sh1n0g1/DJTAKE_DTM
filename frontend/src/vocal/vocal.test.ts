import { Engine, spec, TempoMap, type AudioClip, type Effect, type Project, type Track } from '@engine';
import { describe, expect, it } from 'vitest';
import { Tap } from '../audio/tap.ts';
import { compParts, cutPunch, cutTakes, keepTake, muffled, takeLanes } from '../shell/takes.ts';
import { addDouble, addVoice, CHAIN, findFx, KNOBS, knobSets, knobValue, ordered, slot, sortedIds, TEMP, voicesOf, withChain, withKnob, type Effects } from './knobs.ts';
import { aim, centsOff, judge, notesAt, scaleName } from './live.ts';
import { groupsOf, NOTE_KEYS } from './names.ts';

const S = 48000, fx = (type: string, order: number, o: Partial<Effect> = {}): Effect => ({ type, order, bypass: false, mix: 1, params: {}, ...o });
const types = (e: Effects) => ordered(e).map(([, x]) => x.type);
describe('つまみ', () => {
  it('どのつまみも、値→引数→値で元に戻る', () => { for (const n of Object.keys(KNOBS)) for (const v of [.1, .25, .5, .8, 1]) expect(knobValue(withKnob({}, n, v), n), `${n} ${v}`).toBeCloseTo(v, 5); });
  it('決めた例(Pythonと同じ計算)', () => {
    expect(knobSets('tune', .5)).toEqual({ amount: .5, speed: 60, humanize: .4 }); expect(knobSets('distortion', .5)).toEqual({ drive: 15, mix: .45 }); expect(knobSets('deep', .5)).toEqual({ formant: -3 }); expect(knobSets('reverb', .5)).toEqual({ mix: .3 });
    expect(knobValue({ a: fx('vocal_tune', 0) }, 'tune')).toBeCloseTo(Number(spec.effects.vocal_tune.params.amount.default)); expect(knobValue({ a: fx('voice', 0, { params: { formant: 12 } }) }, 'cute')).toBe(1);
  });
  it('エフェクトが無い・バイパス中は0。動かすとバイパスを外す', () => { expect(knobValue({}, 'reverb')).toBe(0); const e = { a: fx('reverb', 0, { mix: .3, bypass: true }) }; expect(knobValue(e, 'reverb')).toBe(0); expect(withKnob(e, 'reverb', 1).a).toMatchObject({ bypass: false, mix: .6 }); });
  it('0なら足さない。cuteの0は、deepの値を消さない', () => { const none = {}; expect(withKnob(none, 'robot', 0)).toBe(none); const e = { a: fx('voice', 0, { params: { formant: -3 } }) }; expect(withKnob(e, 'cute', 0)).toBe(e); expect(knobValue(e, 'deep')).toBe(.5); expect(knobValue(e, 'cute')).toBe(0); });
  it('新しく足す時は、標準の順の場所に knob_base の設定で入る', () => {
    const e = { g: fx('gate', 0), r: fx('reverb', 1), z: fx('ott', 2) }, n = withKnob(e, 'width', .5); expect(types(n)).toEqual(['gate', 'harmony', 'reverb', 'ott']); expect(n[TEMP + 'harmony']).toMatchObject({ mix: .5, params: spec.vocal.knob_base.harmony }); expect(e.r.order).toBe(1);
    expect(slot({ a: fx('ott', 0), b: fx('gate', 1), c: fx('phaser', 2) }, 'reverb')).toBe(2); expect(slot({ a: fx('ott', 0) }, 'gate')).toBe(1);
  });
  it('同じ種類が複数ある時は、効いている最初のものを使う', () => { expect(findFx({ a: fx('voice', 0, { bypass: true }), b: fx('voice', 1) }, 'voice')![0]).toBe('b'); expect(findFx({ a: fx('voice', 0, { bypass: true }) }, 'voice')![0]).toBe('a'); });
});
describe('並び', () => {
  it('プリセットは、ボーカル用だけを置き換える', () => { const n = withChain({ o: fx('ott', 0), g: fx('gate', 1), p: fx('phaser', 2), r: fx('reverb', 3) }, spec.vocal.presets.clean_vocal.chain); expect(types(n)).toEqual(['ott', 'highpass', 'leveler', 'compressor', 'limiter', 'phaser']); expect(ordered(n).map(([, x]) => x.order)).toEqual([0, 1, 2, 3, 4, 5]); });
  it('標準の順に並べ替えても、ボーカル用でないものは手前のものに付いていく', () => { expect(sortedIds({ a: fx('ott', 0), b: fx('reverb', 1), c: fx('phaser', 2), d: fx('gate', 3) })).toEqual(['a', 'd', 'b', 'c']); });
  it('内蔵の18種は、標準の並びにある種類だけでできている', () => { expect(Object.keys(spec.vocal.presets)).toHaveLength(18); for (const p of Object.values(spec.vocal.presets)) for (const c of p.chain) expect(CHAIN).toContain(c.type); });
});
describe('ハモリ', () => {
  it('空いている声に足し、4つ使うと足せない', () => { expect(addVoice({}, 'fifth_up', true)).toEqual({ v1_on: true, v1_interval: 'fifth_up' }); expect(addVoice({}, 'fifth_up')).toEqual({ v2_on: true, v2_interval: 'fifth_up' }); expect(addVoice({ v2_on: true, v3_on: true, v4_on: true }, 'unison')).toBeNull(); });
  it('ダブリングは空いている2声に入れ、先に足したハモリを残す', () => { const p = addDouble({ v1_interval: 'third_up' })!; expect(p).toMatchObject({ v2_on: true, v2_interval: 'unison', v2_pan: -1, v3_on: true, v3_pan: 1, v3_delay: 23 }); expect(Object.keys(p).some(k => k.startsWith('v1_'))).toBe(false); expect(addDouble({}, true)).toMatchObject({ v1_on: true, v1_pan: -1, v2_on: true, v2_pan: 1 }); expect(addDouble({ v2_on: true, v3_on: true })).toBeNull(); });
  it('オンの声だけを、別トラックの指定に直す', () => { expect(voicesOf({ v1_on: false, v2_on: true, v2_interval: 'midi', midi: 'trk' })).toMatchObject([{ interval: 'midi', midi_track_id: 'trk', level_db: -8 }]); expect(voicesOf({})[0]).not.toHaveProperty('midi_track_id'); });
});
describe('項目の出し方', () => {
  const keys = (type: string, p: any, s: string[] = []) => groupsOf(type, p, s).flatMap(g => g.keys);
  it('12音の選択は custom の時だけ。ばらばらの項目では出さない', () => { expect(groupsOf('vocal_tune', {})[0].notes).toBe(false); const g = groupsOf('vocal_tune', { scale: 'custom' }); expect(g[0].notes).toBe(true); expect(g[0].keys.some(k => NOTE_KEYS.includes(k))).toBe(false); expect(g[0].keys).not.toContain('key'); });
  it('トラックの選択は、MIDIを使う時だけ', () => { expect(keys('vocal_tune', {})).not.toContain('midi'); expect(keys('vocal_tune', { mode: 'midi' })).toContain('midi'); expect(keys('harmony', { v1_interval: 'midi' })).toContain('midi'); expect(keys('harmony', { v2_interval: 'midi' })).not.toContain('midi'); expect(keys('vocoder', { source: 'midi' })).toContain('midi'); });
  it('オフの声の項目は隠す。オートメーションがある項目は隠さない', () => { expect(keys('harmony', {})).not.toContain('v3_pitch'); expect(keys('harmony', {}, ['v3_pitch'])).toContain('v3_pitch'); });
});

const track = (o: Partial<Track> = {}): Track => ({ type: 'audio', name: '', color: '#fff', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
const clip = (start: number, sec: number, o: Partial<AudioClip> = {}): AudioClip => ({ type: 'audio', track_id: 'v', name: 'c', media_id: 'm', start, offset: 0, length: sec * S, gain_db: 0, fade_in: 100, fade_out: 100, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, ...o });
// 120 BPM: 1拍=0.5秒=960tick
const song = (clips: Project['clips'], tracks: Record<string, Track> = {}): Project => ({ id: 'p', name: '', sample_rate: S, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: false, start: 0, end: 0 }, markers: {}, tracks: { M: track({ type: 'master', output: '' }), v: track(), ...tracks }, clips, samplers: {} }), tm = new TempoMap([{ tick: 0, bpm: 120 }]);
describe('目標の音程', () => {
  const tune = (p: any = {}) => ({ t: fx('vocal_tune', 0, { params: p }) }), d = song({});
  it('曲のキーとスケールの、一番近い音', () => { expect(aim(d, tune(), 440, 0).midi).toBe(69); expect(aim(d, tune(), 466.16, 0).midi! % 12).not.toBe(10); expect(aim({ ...d, key: 'F' }, tune(), 466.16, 0).midi).toBe(70); });
  it('自分で選んだ音、固定の音、微調整', () => { const only = Object.fromEntries(NOTE_KEYS.map((k, i) => [k, i === 0])); expect(aim(d, tune({ scale: 'custom', ...only }), 440, 0).midi).toBe(72); expect(aim(d, tune({ mode: 'robot', robot_note: 50, offset: 50 }), 440, 0).midi).toBe(50.5); });
  it('無音・補正なし・MIDIの音が無い時は、理由を付けてnull', () => { expect(aim(d, tune(), 0, 0)).toEqual({ midi: null, why: 'silent' }); expect(aim(d, {}, 440, 0)).toEqual({ midi: null, why: 'off' }); expect(aim(d, { t: { ...tune().t, bypass: true } }, 440, 0).why).toBe('off'); expect(aim(d, tune({ mode: 'midi', midi: 'k' }), 440, 0)).toEqual({ midi: null, why: 'no_note' }); });
  it('MIDIの時は、鳴っている音のうち近い方', () => { const m = song({ k: { type: 'midi', track_id: 'k', name: '', start: 960, length: 3840, notes: { a: { pitch: 60, start: 0, duration: 960, velocity: 100 }, b: { pitch: 67, start: 0, duration: 960, velocity: 100 } }, cc: {}, muted: false } }, { k: track({ type: 'midi' }) }); expect(notesAt(m, 'k', 1000)).toEqual([60, 67]); expect(notesAt(m, 'k', 900)).toEqual([]); expect(aim(m, tune({ mode: 'midi', midi: 'k' }), 440, 1000).midi).toBe(67); });
  it('ずれと表示', () => { expect(centsOff(440, 69)).toBe(0); expect(centsOff(440 * 2 ** (.3 / 12), null)).toBe(30); expect(centsOff(440, 70)).toBe(-100); expect(scaleName(d, null)).toEqual({ key: 'C', scale: 'major' }); expect(scaleName(d, { key: 'A', scale: 'custom' })).toEqual({ key: '', scale: 'custom' }); });
});
describe('マイクチェック', () => {
  const f = (peak: number, rms: number, raw = peak) => Array(20).fill({ peak, rms, raw }), kinds = (r: ReturnType<typeof judge>) => r.lines.map(l => l.kind);
  it('ちょうどよい', () => expect(judge(f(.001, .0005), f(.4, .1)).ok).toBe(true));
  it('届いていない・割れ・小さい・雑音', () => { expect(kinds(judge(f(0, 0), f(0, 0)))).toEqual(['bad']); expect(judge(f(.001, .0005), f(.5, .2, 1)).lines[0].text).toContain('入口'); expect(judge(f(.001, .0005), f(1, .3, .6)).lines[0].text).toContain('入力ゲイン'); expect(kinds(judge(f(.0001, .00005), f(.03, .01)))).toEqual(['warn', 'ok']); expect(kinds(judge(f(.1, .05), f(.4, .1)))).toEqual(['ok', 'bad']); });
});

describe('録音の切り出し', () => {
  it('パンチ: 前から録って、範囲だけを取り出す', () => { expect(cutPunch(10 * S, 1, { start: 3, end: 5 }, .01)).toEqual([{ at: 3, offset: 2 * S + 480, length: 2 * S }]); });
  it('パンチ: 途中で止めた・届いていない・曲の頭で前が無い', () => { expect(cutPunch(3 * S, 1, { start: 3, end: 5 }, 0)).toEqual([{ at: 3, offset: 2 * S, length: S }]); expect(cutPunch(S, 1, { start: 3, end: 5 }, 0)).toEqual([]); expect(cutPunch(3 * S, 0, { start: 0, end: 2 }, .1)).toEqual([{ at: 0, offset: 4800, length: 2 * S }]); });
  it('最後の切れ端は選ばない', () => { const L = { start: 0, end: 2 }; expect(keepTake(cutTakes(4.3 * S, 0, L, 0))).toBe(1); expect(keepTake(cutTakes(5.5 * S, 0, L, 0))).toBe(2); expect(keepTake([{ length: 5 }])).toBe(0); });
  it('録音中は、範囲の中だけ前のテイクを伏せる', () => {
    const d = song({ a: clip(0, 4), b: clip(0, 4, { track_id: 'x' }), r: clip(0, 4, { reverse: true, offset: 1000 }) }), m = muffled(d, ['v'], 1, 3, tm); expect(m.clips.b).toBe(d.clips.b); expect(m.clips.a).toMatchObject({ start: 0, offset: 0, length: S, fade_out: 0, fade_in: 100 }); expect(m.clips['a~']).toMatchObject({ start: 5760, offset: 3 * S, length: S, fade_in: 0 });
    expect(m.clips.r).toMatchObject({ start: 0, offset: 1000 + 3 * S, length: S }); expect(m.clips['r~']).toMatchObject({ offset: 1000, length: S }); expect(Object.keys(muffled(d, ['v'], 0, Infinity, tm).clips)).toEqual(['b']); expect((d.clips.a as AudioClip).length).toBe(4 * S);
  });
  it('伸縮したクリップも、位置を合わせて切る', () => { expect(muffled(song({ a: clip(0, 2, { stretch: 2 }) }), ['v'], 1, 9, tm).clips.a).toMatchObject({ length: S / 2, offset: 0 }); });
});
describe('テイクの段', () => {
  it('重なるクリップだけを段にし、同じテイクから切ったものは1段にまとめる', () => {
    const d = song({ a: clip(0, 1), a2: clip(1920, 1, { offset: S }), b: clip(0, 2, { offset: 5 * S, muted: true }), z: clip(9600, 1, { media_id: 'q' }) }), l = takeLanes(d, 'v', tm); expect(l.map(x => x.clips.map(c => c.id))).toEqual([['a', 'a2'], ['b']]);
    expect(compParts(l[0], 960, 2880)).toEqual([{ clip_id: 'a', start: 960, end: 1920 }, { clip_id: 'a2', start: 1920, end: 2880 }]); expect(compParts(l[1], 5000, 6000)).toEqual([]);
  });
  it('重なりが無ければ空。逆再生のテイクも、切った後で1段のまま', () => { expect(takeLanes(song({ a: clip(0, 1), b: clip(1920, 1) }), 'v', tm)).toEqual([]); expect(takeLanes(song({ a: clip(0, 1, { reverse: true, offset: S }), a2: clip(1920, 1, { reverse: true }), b: clip(0, 2, { media_id: 'n' }) }), 'v', tm).map(l => l.clips.length)).toEqual([2, 1]); });
});
describe('音程の検出(ワークレットの中)', () => {
  const run = (d: Project, source: 'input' | 'track', input?: (i: number) => number, sec = .4) => {
    const e = new Engine(S), x = Float32Array.from({ length: 2 * S }, (_, i) => .4 * Math.sin(2 * Math.PI * 220 * i / S)); e.assets.set('m', { sampleRate: S, channels: [x], length: x.length }); e.setProject(d); e.play(0);
    const tap = new Tap(S), L = new Float32Array(128), R = new Float32Array(128), I = new Float32Array(128); tap.track = 'v'; tap.source = source; for (let n = 0; n < sec * S; n += 128) { for (let i = 0; i < 128; i++) I[i] = input?.(n + i) ?? 0; tap.push(e, input ? I : undefined, 128); e.process(L, R, 128, I, I); } return tap.read(e);
  };
  it('トラックの加工前の音から測る(音量0・エフェクトの影響を受けない)', () => { const r = run(song({ a: clip(0, 2) }, { v: track({ volume_db: -96, effects: { t: fx('voice', 0, { params: { pitch: 7, quality: 'low_latency' } }) } }) }), 'track'); expect(r.hz).toBeGreaterThan(218); expect(r.hz).toBeLessThan(222); expect(r.fx).toBe(960); expect(r.total).toBe(960); });
  it('入力から測る。無音は0', () => { const r = run(song({}), 'input', i => .3 * Math.sin(2 * Math.PI * 330 * i / S)); expect(r.hz).toBeGreaterThan(327); expect(r.hz).toBeLessThan(333); expect(r.peak).toBeCloseTo(.3, 1); expect(r.fx).toBe(0); expect(run(song({}), 'input').hz).toBe(0); expect(run(song({ a: clip(0, 2, { muted: true }) }), 'track').hz).toBe(0); });
});
