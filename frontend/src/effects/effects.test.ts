/** 講座の仕組み: 文書の組み立て、課題の判定、スタジオで開くコマンド */
import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { const m = new Map<string, string>(); (globalThis as any).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }; Object.assign(globalThis, { window: globalThis, addEventListener: () => {} }); });
import { spec, type Project } from '@engine';
import { BAR, DEMOS } from './data.ts';
import { build, commands, full, FX, homeOf, mainOf } from './demo.ts';
import { LESSONS } from './lessons.ts';
import { look } from './look.worker.ts';
import { PLACES, WHERE } from './places.ts';
import { hit, WHERE_FX, WHERE_SET } from './store.ts';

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
    const all = PLACES.map(({ id }) => [id, build(type, 'dry', d.good, 0, false, id), build(type, 'much', d.good, 0, false, id)] as const);
    for (const [id, a, b] of all) {
      expect(a.loop).toBe(b.loop); if (id !== 'clip') expect(a.clips).toBe(b.clips); expect(played(a)).toEqual(played(all[1][1])); expect(a.loop.end).toBe(d.bars * BAR);
      const ts = Object.entries(b.tracks).filter(([, x]) => x.effects[FX]).map(([k]) => k), cs = Object.values(b.clips).filter(c => c.effects?.[FX]); expect(ts).toEqual(id === 'mix' ? ['bus'] : id === 'track' ? [mainOf(d)] : []); expect(cs).toHaveLength(id !== 'clip' ? 0 : d.split ? n : 1); expect(cs.every(c => c.start === 0)).toBe(true);
      expect([...Object.values(a.tracks), ...Object.values(a.clips)].flatMap(x => Object.values(x.effects ?? {})).every(e => e.bypass)).toBe(true);
      for (const c of Object.values(a.clips)) if (c.type === 'midi') for (const x of Object.values(c.notes)) expect(x.start >= 0 && x.start < c.length).toBe(true);
    }
  });
  it.each(LESSONS.map(l => l.type))('%s: 3つの場所の解説があり、おすすめが1つ以上ある。元の場所は「あまり使わない」ではない', type => { const w = WHERE[type]; for (const p of PLACES) expect(w[p.id][1].length).toBeGreaterThan(8); expect(PLACES.some(p => w[p.id][0] === 2)).toBe(true); expect(w[homeOf(DEMOS[type])][0]).toBeGreaterThan(0); });
  it.each(LESSONS.map(l => l.type))('%s: スタジオで開くコマンドは、参照が前の結果だけを指す', type => {
    for (const { id } of PLACES) { const cs = commands(type, DEMOS[type].good, id); cs.forEach((c, i) => { for (const m of JSON.stringify(c.parameters).matchAll(/"\$(\d+)\.(\w+)"/g)) expect(Number(m[1])).toBeLessThan(i); });
      const e = cs.filter(c => c.type === 'add_effect'); expect(e.length).toBeGreaterThan(0); for (const x of e) { expect(x.parameters.type).toBe(type); expect(id === 'clip' ? x.parameters.clip_id : x.parameters.track_id).toBeTruthy(); expect(Object.keys(x.parameters.params as object).every(k => k in spec.effects[type].params)).toBe(true); } }
  });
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
