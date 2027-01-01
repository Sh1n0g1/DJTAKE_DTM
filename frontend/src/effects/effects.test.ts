/** 講座の仕組み: 文書の組み立て、課題の判定、スタジオで開くコマンド */
import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { const m = new Map<string, string>(); (globalThis as any).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }; Object.assign(globalThis, { window: globalThis, addEventListener: () => {} }); });
import { spec, TempoMap, type Asset, type AudioClip, type Project } from '@engine';
import { BAR, DEMOS, voicesOf } from './data.ts';
import { build, commands, full, FX, homeOf, mainOf, register } from './demo.ts';
import { LESSONS } from './lessons.ts';
import { look } from './look.worker.ts';
import { PLACES, WHERE } from './places.ts';
import { hit, waiting, WHERE_FX, WHERE_SET } from './store.ts';

register({ voice_female: 'med_f', voice_male: 'med_m' });

const none = { params: {} };
describe('エフェクト講座', () => {
  it('全てのエフェクトに、本文と曲がある', () => { expect(LESSONS.map(l => l.type).sort()).toEqual(Object.keys(spec.effects).sort()); expect(Object.keys(DEMOS).sort()).toEqual(Object.keys(spec.effects).sort()); });
  it.each(LESSONS.map(l => l.type))('%s: 始めの設定では課題が未達成で、達成できる値がある', type => {
    const l = LESSONS.find(x => x.type === type)!, good = DEMOS[type].good; expect(hit(l, good)).toBe(false);
    const d = l.task.key === 'mix' ? { min: 0, max: 1 } : spec.effects[type].params[l.task.key], v = l.task.is ?? Math.max(l.task.min ?? -Infinity, d.min!) , w = l.task.is ?? Math.min(l.task.max ?? Infinity, d.max!);
    for (const x of [v, w]) expect(hit(l, l.task.key === 'mix' ? { ...good, mix: Number(x) } : { ...good, params: { ...good.params, [l.task.key]: x } })).toBe(true);
  });
  it.each(LESSONS.map(l => l.type))('%s: 挿す場所を替えても演奏は同じで、エフェクトは選んだ場所だけに付く', type => {
    const d = DEMOS[type], n = Object.keys(d.tracks).length, played = (p: Project) => Object.values(p.clips).flatMap(c => c.type === 'midi' ? Object.values(c.notes).map(x => [c.track_id, x.pitch, x.start + c.start].join()) : []).sort();
    const main = d.tracks[mainOf(d)], count = main.clips ? main.clips.filter(c => c.start < d.bars * BAR / 2).length : 1; // 歌は、前半にあるクリップの全部
    const all = PLACES.map(({ id }) => [id, build(type, 'dry', d.good, 0, false, id), build(type, 'much', d.good, 0, false, id)] as const);
    for (const [id, a, b] of all) {
      expect(a.loop).toBe(b.loop); if (id !== 'clip') expect(a.clips).toBe(b.clips); expect(played(a)).toEqual(played(all[1][1])); expect(a.loop.end).toBe(d.bars * BAR);
      const ts = Object.entries(b.tracks).filter(([, x]) => x.effects[FX]).map(([k]) => k), cs = Object.values(b.clips).filter(c => c.effects?.[FX]); expect(ts).toEqual(id === 'mix' ? ['bus'] : id === 'track' ? [mainOf(d)] : []); expect(cs).toHaveLength(id !== 'clip' ? 0 : d.split ? n : count); expect(cs.every(c => main.clips ? c.track_id === mainOf(d) && c.start < d.bars * BAR / 2 : c.start === 0)).toBe(true);
      expect([...Object.values(a.tracks), ...Object.values(a.clips)].flatMap(x => Object.values(x.effects ?? {})).every(e => e.type !== type || e.bypass)).toBe(true);
      for (const c of Object.values(a.clips)) if (c.type === 'midi') for (const x of Object.values(c.notes)) expect(x.start >= 0 && x.start < c.length).toBe(true);
    }
  });
  it.each(LESSONS.map(l => l.type))('%s: 3つの場所の解説があり、おすすめが1つ以上ある。元の場所は「あまり使わない」ではない', type => { const w = WHERE[type]; for (const p of PLACES) expect(w[p.id][1].length).toBeGreaterThan(8); expect(PLACES.some(p => w[p.id][0] === 2)).toBe(true); expect(w[homeOf(DEMOS[type])][0]).toBeGreaterThan(0); });
  it.each(LESSONS.map(l => l.type))('%s: スタジオで開くコマンドは、参照が前の結果だけを指す', type => {
    for (const { id } of PLACES) { const cs = commands(type, DEMOS[type].good, id); cs.forEach((c, i) => { for (const m of JSON.stringify(c.parameters).matchAll(/"\$(\d+)\.(\w+)"/g)) expect(Number(m[1])).toBeLessThan(i); });
      const added = cs.filter(c => c.type === 'add_effect'), pre = DEMOS[type].tracks[mainOf(DEMOS[type])].pre ?? [], e = added.filter(c => c.parameters.type === type), other = added.filter(c => c.parameters.type !== type).map(c => c.parameters.type as string); expect(new Set(other)).toEqual(new Set(pre.map(x => x.type))); expect(e.length).toBeGreaterThan(0); for (const x of e) { expect(x.parameters.type).toBe(type); expect(id === 'clip' ? x.parameters.clip_id : x.parameters.track_id).toBeTruthy(); expect(Object.keys(x.parameters.params as object).every(k => k in spec.effects[type].params)).toBe(true); } }
  });
  const V = LESSONS.map(l => l.type).filter(t => voicesOf(DEMOS[t]).length);
  it('歌を使う曲は16種で、素材が届くまで鳴らさない', () => { expect(V.length).toBe(16); for (const { type } of LESSONS) for (const voice of ['none', 'loading', 'failed', 'ready'] as const) expect(waiting({ type, voice })).toBe(V.includes(type) && voice !== 'ready'); });
  it.each(V)('%s: 歌のクリップは、2つに切っても素材のフレームがすき間なく続き、下ごしらえは「なし」でもかかる', type => {
    const d = DEMOS[type], main = mainOf(d), tm = new TempoMap([{ tick: 0, bpm: d.bpm }]), at = (c: AudioClip) => Math.round(tm.toSec(c.start) * 48000), cover = (p: Project) => { const s = new Map<number, number>(); for (const c of Object.values(p.clips)) if (c.type === 'audio') { expect(c.media_id).toMatch(/^med_/); for (let i = 0; i < c.length; i += 1) { const k = at(c) + i; s.set(k, (s.get(k) ?? 0) + c.offset + i); } } return s; };
    const whole = cover(build(type, 'dry', d.good, 0, false, 'track')), halves = cover(build(type, 'dry', d.good, 0, false, 'clip')); expect(halves.size).toBe(whole.size); let bad = 0; for (const [k, v] of whole) if (halves.get(k) !== v) bad++; expect(bad).toBe(0);
    const pre = (d.tracks[main].pre ?? []).map(e => e.type);
    for (const { id } of PLACES) { const p = build(type, 'dry', d.good, 0, false, id), live = (x: { effects?: Record<string, { type: string; bypass: boolean }> }) => Object.values(x.effects ?? {}).filter(e => !e.bypass).map(e => e.type); for (const x of id === 'clip' ? Object.values(p.clips).filter(c => c.track_id === main) : [p.tracks[main]]) expect(live(x)).toEqual(pre); }
  });
  it('歌の曲のコマンドは、素材のIDと切り出しを渡し、音程を取るトラックは作ったトラックを指す', () => {
    for (const type of V) for (const { id } of PLACES) { const cs = commands(type, DEMOS[type].good, id), a = cs.filter(c => c.type === 'create_audio_clip'); expect(a.length).toBeGreaterThan(0); for (const c of a) { expect(c.parameters.media_id).toMatch(/^med_/); expect(Number.isInteger(c.parameters.offset) && Number.isInteger(c.parameters.length) && Number.isInteger(c.parameters.start)).toBe(true); } }
    for (const { id } of PLACES) { const e = commands('vocoder', DEMOS.vocoder.good, id).find(c => c.type === 'add_effect' && c.parameters.type === 'vocoder')!, k = Number(/^\$(\d+)\.track_id$/.exec((e.parameters.params as any).midi)![1]); expect(commands('vocoder', DEMOS.vocoder.good, id)[k].parameters.name).toBe(DEMOS.vocoder.tracks.chords.name); expect(build('vocoder', 'good', none, 0, false, id).tracks.chords).toBeTruthy(); }
  });
  it('歌の素材を渡すと測れて、終わりで効くエフェクトは、どこに挿しても2小節目の終わりだけを変える', () => {
    const x = Float32Array.from({ length: 403201 }, (_, i) => Math.sin(i / 48000 * 2 * Math.PI * (300 + i / 4000)) * (.3 + .2 * Math.sin(i / 3000))), assets = new Map<string, Asset>([['med_f', { sampleRate: 48000, channels: [x], length: x.length }]]);
    expect(look(build('voice', 'dry', none, 0, true)).peak).toBeLessThan(-100); expect(look(build('voice', 'dry', none, 0, true), 48000, assets).peak).toBeGreaterThan(-20);
    // 2小節目の終わりの前と、3小節目から後は、「なし」と同じ波形。波形は480列なので、2小節目の終わりは240列目
    for (const type of ['stutter', 'pitch_bend']) for (const { id } of PLACES) { const [a, b] = (['dry', 'good'] as const).map(t => look(build(type, t, none, 0, true, id), 48000, assets)), gap = a.hi.map((v, i) => Math.max(Math.abs(v - b.hi[i]), Math.abs(a.lo[i] - b.lo[i]))); expect(Math.max(...gap.slice(0, 178)), type + id).toBeLessThan(1e-6); expect(Math.max(...gap.slice(182, 240)), type + id).toBeGreaterThan(.01); expect(Math.max(...gap.slice(246)), type + id).toBeLessThan(1e-6); }
  }, 60000);
  it('どこに挿す？: クリップは前半だけ、トラックはその楽器だけ、全体は全部がこもる', () => {
    const hi = (p: Project) => { const x = look(p); return x.bands.slice(50).reduce((s, v) => s + 10 ** (v / 10), 0); }, go = (place: any, take: any = 'mine', solo = false) => hi(build(WHERE_FX, take, WHERE_SET, 0, solo, place)); const dry = go('track', 'dry'), v = ['clip', 'track', 'mix'].map(p => go(p));
    expect(v[2]).toBeLessThan(v[1]); expect(v[1]).toBeLessThan(dry); const s = ['clip', 'track'].map(p => go(p, 'mine', true)), sd = go('track', 'dry', true); expect(s[0] / sd).toBeGreaterThan(.2); expect(s[0] / sd).toBeLessThan(.8); expect(s[1] / sd).toBeLessThan(.1);
  }, 30000);
  it('テープストップは、どこに挿しても同じ場所で止まる', () => { for (const { id } of PLACES) { const x = look(build('tape_stop', 'good', none, 0, true, id)), c = Math.floor(DEMOS.tape_stop.split! / DEMOS.tape_stop.bars * 480); expect(Math.max(...x.hi.slice(c - 2, c)), id).toBeLessThan(Math.max(...x.hi) * .1); expect(Math.max(...x.hi.slice(c, c + 60)), id).toBeGreaterThan(Math.max(...x.hi) * .3); } }, 30000);
  it('測定は、正弦波の高さと大きさを正しく返す', () => {
    const p = build('eq', 'dry', none); const doc = { ...p, tracks: { M: p.tracks.M, a: { ...Object.values(p.tracks)[2], pan: 0, volume_db: 0, mute: false, effects: {}, output: 'M', instrument: { type: 'synth', params: { ...Object.fromEntries(Object.entries(spec.synth.params).map(([k, d]) => [k, d.default])), osc1_wave: 'sine', attack: 0, sustain: 1 } } as any } }, clips: { c: { type: 'midi', track_id: 'a', name: '', start: 0, length: p.loop.end, notes: { n: { pitch: 69, start: 0, duration: p.loop.end, velocity: 127 } }, cc: {}, muted: false } as any } };
    const x = look(doc), k = x.bands.indexOf(Math.max(...x.bands)), f = 40 * 400 ** ((k + .5) / 72); expect(f).toBeGreaterThan(405); expect(f).toBeLessThan(480); expect(x.side).toBeLessThan(1e-6); expect(x.hi).toHaveLength(480);
  });
  it('既定値を補っても、設定した値は変わらない', () => { for (const t in DEMOS) for (const [k, v] of Object.entries(DEMOS[t].good.params)) expect(full(t, DEMOS[t].good.params)[k]).toBe(v); });
});
