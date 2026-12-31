/** 講座の曲を、エンジンが鳴らせる文書(試聴用)と、スタジオで開くためのコマンド列に直す。 */
import { type AutoPoint, divisionTicks, packs, spec, withDefaults, type Clip, type Effect, type Instrument, type Note, type Params, type Project, type Track } from '@engine';
import type { Command } from '../stores/project.ts';
import { BAR, DEMOS, type Demo, type DemoTrack, type Setting } from './data.ts';
import type { Place } from './places.ts';

export const FX = 'fx', BUS = 'bus', MASTER = 'M';
export type Take = 'dry' | 'good' | 'much' | 'mine';
/** その設定での全パラメータ(既定値を補ったもの) */
export const full = (type: string, p: Params = {}): Params => withDefaults(spec.effects[type].params, p);
export const settingOf = (type: string, take: Take, mine: Setting): Setting => take === 'much' ? DEMOS[type].much : take === 'mine' ? mine : DEMOS[type].good;
const instrument = (i: DemoTrack['instrument']): Instrument => i.type === 'synth' ? { type: 'synth', preset: i.preset, params: { ...(i.preset ? spec.synth.presets[i.preset] : {}), ...i.params } }
  : { type: 'pack', instrument_id: i.id, version: packs[i.id].version, params: { ...Object.fromEntries(Object.entries(packs[i.id].params).map(([k, d]) => [k, d.default])), ...i.params }, seed: 1, dry: false, pads: {}, pad_outputs: {} };
const track = (o: Partial<Track>): Track => ({ type: 'instrument', name: '', color: '#B8A6BC', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: MASTER, instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
/** クリップの範囲。split があれば前後の2つに分ける */
export const spans = (d: Demo): [number, number][] => d.split ? [[0, d.split * BAR], [d.split * BAR, d.bars * BAR]] : [[0, d.bars * BAR]];
const within = (t: DemoTrack, a: number, b: number) => ({ notes: t.notes.filter(n => n.start >= a && n.start < b).map((n): Note => ({ ...n, start: n.start - a })), cc: Object.fromEntries(Object.entries(t.cc ?? {}).map(([k, v]) => [k, v.filter(p => p.tick >= a && p.tick < b).map(p => ({ ...p, tick: p.tick - a }))])) });
/** その曲で、元々エフェクトを挿している場所 */
export const homeOf = (d: Demo): Place => d.on === 'mix' ? 'mix' : d.on === 'clips' ? 'clip' : 'track';
/** 1つのトラックに挿して聴く時の相手。決まっていなければ、ドラム以外の最初のトラック */
export const mainOf = (d: Demo) => d.tracks[d.on] ? d.on : Object.keys(d.tracks).find(k => { const i = d.tracks[k].instrument; return !(i.type === 'pack' && i.id === 'drums.pop'); })!;
/** 場所ごとの、エフェクトが挿さるクリップ。それ以外の曲では、前半のクリップ1つだけに挿して後半と比べる */
const halves = (d: Demo, r: string, place: Place): [number, number][] => d.split || place !== 'clip' || r !== mainOf(d) ? spans(d) : [[0, d.bars * BAR / 2], [d.bars * BAR / 2, d.bars * BAR]];
const bases = new Map<string, { clips: Project['clips']; loop: Project['loop'] }>();
/** ノートは曲と場所ごとに使い回し、切り替えた時にエンジンへ設定の差だけが届くようにする */
function base(type: string, place: Place) {
  const d = DEMOS[type], cut = place === 'clip' && !d.split, key = type + (cut ? ':cut' : ''); let b = bases.get(key); if (b) return b; const clips: Record<string, Clip> = {};
  for (const [r, t] of Object.entries(d.tracks)) halves(d, r, place).forEach(([a, z], i) => { clips[r + i] = { type: 'midi', track_id: r, name: t.name, start: a, length: z - a, notes: Object.fromEntries(within(t, a, z).notes.map((n, k) => ['n' + k, n])), cc: within(t, a, z).cc, muted: false }; });
  bases.set(key, b = { clips, loop: { enabled: true, start: 0, end: d.bars * BAR } }); return b;
}
const fxClips = (d: Demo) => d.split ? Object.keys(d.tracks) : [mainOf(d)];
/** テープストップをトラックや全体に挿す時の「停止」の点。クリップの時と同じ場所で止める */
const stopPoints = (d: Demo, p: Params) => { const z = (d.split ?? d.bars) * BAR, a = z - divisionTicks(String(p.length)); return [{ tick: 0, value: 0 }, { tick: a - 1, value: 0 }, { tick: a, value: 1 }, { tick: z - 1, value: 1 }, { tick: z, value: 0 }]; };
/** 聴く版の文書。solo=エフェクトを挿した音だけを鳴らす。place=挿す場所(省略時はその曲の元の場所) */
export function build(type: string, take: Take, mine: Setting, gainDb = 0, solo = false, place: Place = homeOf(DEMOS[type])): Project {
  const d = DEMOS[type], s = settingOf(type, take, mine), b = base(type, place), params = full(type, s.params), fx: Record<string, Effect> = { [FX]: { type, order: 0, bypass: take === 'dry', mix: s.mix ?? 1, params } };
  const main = mainOf(d), only = solo && place !== 'mix' && !(d.split && place === 'clip') ? main : null, tracks: Record<string, Track> = { [MASTER]: track({ type: 'master', name: 'Master', output: '', volume_db: gainDb }) };
  const automation: Record<string, AutoPoint[]> = type === 'tape_stop' && place !== 'clip' ? { [`fx:${FX}:stop`]: stopPoints(d, params) } : {}, on = (yes: boolean): Partial<Track> => yes ? { effects: fx, automation } : {};
  // 全体に挿す時に、サイドチェーンの相手まで同じグループを通すと循環するので、その時だけ合図を外す
  if (place === 'mix') for (const k in params) if (spec.effects[type].params[k].type === 'track') params[k] = '';
  tracks[BUS] = track({ type: 'group', name: 'ミックス', ...on(place === 'mix') });
  for (const [r, t] of Object.entries(d.tracks)) tracks[r] = track({ name: t.name, color: t.color, volume_db: t.volume, pan: t.pan ?? 0, instrument: instrument(t.instrument), output: BUS, mute: !!only && only !== r, ...on(place === 'track' && r === main) });
  const own = new Set(fxClips(d).map(r => r + '0')), clips = place === 'clip' ? Object.fromEntries(Object.entries(b.clips).map(([k, c]) => [k, own.has(k) ? { ...c, effects: fx } : c])) : b.clips;
  return { id: 'effects', name: '', sample_rate: 48000, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: d.bpm }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: b.loop, markers: {}, tracks, clips, samplers: {} };
}
/** スタジオで開く時の編集。普通の曲と同じコマンドだけで作る */
export function commands(type: string, s: Setting, place: Place = homeOf(DEMOS[type])): Command[] {
  const d = DEMOS[type], out: Command[] = [], ref: Record<string, string> = {}, add = (t: string, parameters: Record<string, unknown>) => { out.push({ type: t, parameters } as Command); return `$${out.length - 1}`; };
  const defs = spec.effects[type].params, params = Object.fromEntries(Object.entries(full(type, s.params)).filter(([k]) => defs[k].type !== 'track')), firsts: Record<string, string> = {}, main = mainOf(d);
  for (const [r, t] of Object.entries(d.tracks)) {
    const i = t.instrument; ref[r] = (i.type === 'pack' ? add('load_instrument', { instrument_id: i.id, name: t.name, params: i.params ?? {} }) : add('create_track', { type: 'instrument', name: t.name, instrument: { type: 'synth', preset: i.preset, params: i.params ?? {} } })) + '.track_id';
    add('update_track', { track_id: ref[r], color: t.color }); add('set_track_volume', { track_id: ref[r], volume_db: t.volume }); if (t.pan) add('set_track_pan', { track_id: ref[r], pan: t.pan });
    for (const [a, z] of halves(d, r, place)) { const w = within(t, a, z), c = add('create_midi_clip', { track_id: ref[r], start: a, length: z - a, name: t.name, notes: w.notes }) + '.clip_id'; if (a === 0) firsts[r] = c; for (const [controller, points] of Object.entries(w.cc)) if (points.length) add('set_cc', { clip_id: c, controller, points }); }
  }
  if (place !== 'mix') for (const k in defs) if (defs[k].type === 'track' && s.params[k]) params[k] = ref[String(s.params[k])];
  const at = place === 'clip' ? fxClips(d).map(r => ({ clip_id: firsts[r] })) : [{ track_id: place === 'mix' ? add('group_tracks', { track_ids: Object.values(ref), name: 'ミックス' }) + '.track_id' : ref[main] }];
  for (const x of at) { const e = add('add_effect', { ...x, type, params, mix: s.mix ?? 1, ...(place === 'clip' ? {} : { id: 'fx_course' }) }); if (type === 'tape_stop' && 'track_id' in x) add('set_automation', { track_id: x.track_id, param: 'fx:fx_course:stop', points: stopPoints(d, params) }); void e; }
  add('set_loop', { start: 0, end: d.bars * BAR, enabled: true }); return out;
}
