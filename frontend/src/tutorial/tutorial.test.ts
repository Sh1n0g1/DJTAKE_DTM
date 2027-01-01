import { beforeEach, describe, expect, it, vi } from 'vitest';
// store.ts と play.ts は読み込んだ時に記憶領域を見る。画面の代わりはこれだけで足りる
vi.hoisted(() => { const m = new Map<string, string>(); (globalThis as any).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }; Object.assign(globalThis, { window: globalThis, addEventListener: () => {} }); });
import { Engine, type Project } from '@engine';
import PROMPT from '../../../PROMPT.md?raw';
import PROMPT2 from '../../../PROMPT_formant.md?raw';
import PY from '../../../backend/app/services/tutorial.py?raw';
import { setUI, ui } from '../stores/ui.ts';
import { ACTS } from './acts.ts';
import ACTS_SRC from './acts.ts?raw';
import { AB_N, CHECKS, slicing, verifyWav } from './checks.ts';
import CHECKS_SRC from './checks.ts?raw';
import { LESSONS, lessonOf, promptFor } from './lessons.ts';
import { isOpen, wayTo } from './panels.ts';
import { arrow, dock, narrow, overlap, place, type Rect } from './place.ts';
import { covered, newProbe, onMeters, onWatch } from './probe.ts';
import { applies, BUTTONS, fill, lost, notesOf } from './store.ts';
import STORE_SRC from './store.ts?raw';
import type { Ctx, Materials, Run, Step } from './types.ts';
import { diagnose } from './Welcome.tsx';

const each = (f: (s: Step, at: string, l: (typeof LESSONS)[number]) => void) => { for (const l of LESSONS) for (const s of l.steps) f(s, `${l.id}/${s.id}`, l); };
/** 練習プロジェクトの作り方(Python)から、そのレッスンで決まる参照名を読む */
const refsOf = (id: string): Set<string> => {
  const a = PY.indexOf(`if lesson == "${id}": return`), b = PY.indexOf('\n    if lesson ==', a + 1), t = PY.slice(a, b < 0 ? PY.indexOf('raise not_found', a) : b), out = new Set(['master']); expect(a, id).toBeGreaterThan(0);
  for (const m of t.matchAll(/"(\w+)": "(?:track|clip|sampler)_id"/g)) out.add(m[1]); for (const m of t.matchAll(/\b(?:audio|place)\("(\w+)"/g)) out.add(m[1]);
  for (const m of t.matchAll(/\*inst\("(\w+)", "[\w.]+", "[^"]+", -?\d+(,)?/g)) { out.add(m[1]); if (m[2]) out.add(m[1] + '_clip'); } if (/\*sing\(/.test(t)) out.add('track'); if (/ song\(/.test(t)) out.add('voice'); if (id === '04') { out.add('session'); expect(STORE_SRC).toContain("lesson === '04' ? { five: "); out.add('five'); } return out;
};
/** 練習用の歌の代わり */
const SONG: Materials = { voice_female: { name: '練習素材 歌(女声)', media_id: 'mv', frames: 403201, bpm: 115.8, key: 'C', scale: 'major', first_beat: 5313, bars: 4, voice: [6224, 387840], credit: { title: 'VocalSet 1.2', author: 'A', license: 'CC BY 4.0', license_url: 'l', url: 'u', changes: 'c' } } };
/** 途中で決まる名前(判定とお手本が set で残すもの) */
const VARS = new Set([...[CHECKS_SRC, ACTS_SRC].flatMap(t => [...t.matchAll(/c\.set\('(\w+)'/g)].map(m => m[1])), ...[...STORE_SRC.matchAll(/setVar\('(\w+)'/g)].map(m => m[1]), 'tx', ...LESSONS.flatMap(l => l.steps.flatMap(s => s.check.args?.as ?? []))]);

describe('レッスンの定義', () => {
  it('18レッスンがあり、IDと手順のIDが重ならず、次のおすすめが実在する', () => {
    expect(LESSONS.map(l => l.id)).toEqual(Array.from({ length: 18 }, (_, i) => String(i + 1).padStart(2, '0')));
    for (const l of LESSONS) { expect(new Set(l.steps.map(s => s.id)).size, l.id).toBe(l.steps.length); expect(lessonOf(l.next), l.id).toBeTruthy(); expect(l.next).not.toBe(l.id); expect(l.learned.length, l.id).toBeGreaterThan(1); expect(l.version).toBeGreaterThan(0); }
  });
  it('題名と時間が仕様の一覧と同じ(12は、仕様の後に足したレッスン)', () => { expect(LESSONS.slice(11, 12).map(l => [l.id, l.title, l.minutes])).toEqual([['12', 'オートメーションで音を動かす', 6]]); for (const l of LESSONS.slice(0, 11)) { const m = PROMPT.match(new RegExp(`^\\| ${l.id} \\| (.+?)・(\\d+)分 \\|`, 'm')); expect(m && [m[1], +m[2]], l.id).toEqual([l.title, l.minutes]); } });
  it('判定・お手本・ボタンの名前が登録されている', () => each((s, at) => { expect(CHECKS[s.check.fn], at).toBeTypeOf('function'); if (s.keep) expect(CHECKS[s.keep.fn], at).toBeTypeOf('function'); if (s.act) expect(ACTS[s.act.fn], at).toBeTypeOf('function'); for (const b of s.buttons ?? []) { expect(BUTTONS[b.fn], at).toBeTypeOf('function'); expect(b.label, at).toBeTruthy(); } }));
  it('お手本か、お手本が無い理由のどちらかがある', () => each((s, at) => { expect(!!s.act || !!s.noDemo, at).toBe(true); }));
  it('本文・どう変わる・なぜが全手順にあり、本文は一文か二文の短さ', () => each((s, at) => { for (const k of ['text', 'effect', 'why'] as const) expect(s[k]?.trim().length ?? 0, `${at}.${k}`).toBeGreaterThan(5); expect(s.target.length, at).toBeGreaterThan(0); expect(s.text.length, at).toBeLessThanOrEqual(110); }));
  it('本文に画面座標が無い', () => each((s, at) => { for (const x of [s.text, s.effect, s.why, s.hint, ...s.target, ...(s.avoid ?? [])]) if (x) expect(x, at).not.toMatch(/\d\s*(px|ピクセル)|[xyXY]\s*[=:]\s*\d|座標|[((]\s*\d+\s*,\s*\d+\s*[))]/); }));
  it('whenで分かれる条件は、手前の手順のskipSetで決まる', () => each((s, at, l) => {
    if (!s.when) return; const k = s.when.replace('!', ''), i = l.steps.indexOf(s); expect(l.steps.slice(0, i).some(x => x.skipSet && k in x.skipSet && x.skipSet[k] === false), at).toBe(true);
    expect([applies(s, {}), applies(s, { [k]: true }), applies(s, { [k]: false })], at).toEqual(s.when[0] === '!' ? [false, false, true] : [true, true, false]);
  }));
  it('skipSetで決めた条件は、その後の手順の分岐に使われる', () => each((s, at, l) => { for (const k of Object.keys(s.skipSet ?? {})) expect(l.steps.some(x => x.when?.replace('!', '') === k), `${at} ${k}`).toBe(true); }));
  it('対象と判定が使う名前は、練習プロジェクトの参照か途中で決まる値', () => {
    expect([...refsOf('09')].sort()).toEqual(['chords', 'chords_clip', 'drums', 'drums_clip', 'master', 'reverb', 'vocal', 'vocal_clip']);
    for (const l of LESSONS) { const ok = refsOf(l.id), has = (n: string | undefined, at: string) => { if (n) expect(ok.has(n) || VARS.has(n), `${at} の ${n}`).toBe(true); }; has(l.init.track, l.id); has(l.init.clip, l.id);
      for (const s of l.steps) { const at = `${l.id}/${s.id}`; for (const x of [...s.target, ...(s.avoid ?? [])]) for (const m of x.matchAll(/\{(\w+)\}/g)) has(m[1], at); has(s.pick?.track, at); has(s.pick?.clip, at); has(s.ab?.track, at); for (const c of [s.check, s.keep, s.act]) for (const k of ['track', 'clip', 'sampler', 'to', 'var']) if (typeof c?.args?.[k] === 'string') has(c.args[k], at); } }
  });
  it('AIへの指示文が仕様の原文と一致する', () => { const q = PROMPT.split('\n').find((x: string) => x.startsWith('> 練習プロジェクト「{project_id}」'))!.slice(2).trim(); expect(promptFor('prj_abc')).toBe(q.replace('{project_id}', 'prj_abc')); });
});

// ---- 判定に渡す状態 ----
const P0 = { five: { name: 'five', media_id: 'm5', frames: 200000, sounds: [0, 1, 2, 3, 4].map(i => ({ n: i + 1, start: 10000 + i * 30000, end: 26000 + i * 30000, peak_dbfs: -10 })), noise: [28000, 31000] as [number, number] }, tone: { name: 'tone', media_id: 'mt', frames: 48000 }, silence: { name: 'silence', media_id: 'ms', frames: 48000 }, hit: { name: 'hit', media_id: 'mh', frames: 4800 } };
const track = (o: any = {}) => ({ name: '練習トラック', type: 'instrument', volume_db: -9, pan: 0, mute: false, solo: false, record_arm: false, instrument: null, sampler_id: null, sends: {}, ...o });
const pack = (id: string, params: any = {}, pads: any = undefined) => ({ type: 'pack', instrument_id: id, params, pads });
const project = (): any => ({ tempo_map: [{ tick: 0, bpm: 120 }], loop: { enabled: false, start: 0, end: 3840 }, tracks: { T: track(), O: track({ name: '別のトラック' }), M: track({ name: 'マスター', type: 'master' }) }, clips: { C: { type: 'midi', track_id: 'T', start: 0, notes: {} }, D: { type: 'midi', track_id: 'O', start: 0, notes: {} } }, samplers: {} });
type Env = Ctx & { doc: any; base: { doc: any; slices: any }; ui: any };
const ctx = (f?: (c: Env) => void): Env => {
  const d = project(), c: any = { doc: d, refs: { track: 'T', clip: 'C', master: 'M' }, vars: {}, base: { doc: structuredClone(d), slices: null }, materials: P0, p: newProbe(), slice: null, mapMode: null, micCheck: null, seen: () => false, recMade: [], ui: { trackId: null, clipIds: [], dialog: null, slicerSession: null, showAutomation: {} }, audio: { enabled: false, playing: false, inputOpen: false, inputLabel: '' }, rec: 'idle', panel: () => false }; c.set = (k: string, v: unknown) => { c.vars[k] = v; }; f?.(c); return c;
};
const run = (fn: string, c: Ctx, a: any = {}) => CHECKS[fn](c, a), live = (track: string, pitch: number, peak = .3) => ({ track, pitch, vel: 90, at: 0, peak });
const api = (path: string, body: any, result: any) => ({ method: 'POST', path, body, result });

describe('達成判定', () => {
  it('何も操作していない時は、どの判定も合格せず、例外も出さない(止まっている・解除済みが条件のものを除く)', () => each((s, at) => { if (['stopped', 'clearSolo'].includes(s.check.fn)) return; expect(run(s.check.fn, ctx(), s.check.args).ok, at).toBe(false); }));
  it('音源: 指定のトラックに入った時だけ合格し、別のトラックなら教える', () => {
    const a = { track: 'track', id: 'chip.pico' }; expect(run('instrument', ctx(c => { c.doc.tracks.T.instrument = pack('chip.pico'); }), a).ok).toBe(true); expect(run('instrument', ctx(c => { c.doc.tracks.T.instrument = pack('kawaii.bell'); }), a).ok).toBe(false);
    const o = run('instrument', ctx(c => { c.doc.tracks.O.instrument = pack('chip.pico'); }), a); expect(o.ok).toBe(false); expect(o.msg).toContain('別のトラック');
  });
  it('発音: 音が出た時だけ合格し、別のトラックやメーターが動かない発音では合格しない', () => { const a = { track: 'track' }; expect(run('heard', ctx(c => { c.p.live.push(live('T', 72)); }), a).ok).toBe(true); expect(run('heard', ctx(c => { c.p.live.push(live('O', 72)); }), a).msg).toContain('別のトラック'); expect(run('heard', ctx(c => { c.p.live.push(live('T', 72, 0)); }), a)).toMatchObject({ ok: false, msg: expect.stringContaining('メーター') }); });
  it('ノート: 最初の小節に置いた新しい音だけを数え、IDを残す', () => {
    const a = { clip: 'clip' }, c = ctx(c => { c.doc.clips.C.notes = { n1: { pitch: 72, start: 480 } }; }); expect(run('noteAdded', c, a).ok).toBe(true); expect(c.vars.notes).toEqual(['n1']);
    expect(run('noteAdded', ctx(c => { c.doc.clips.C.notes = { n1: { pitch: 72, start: 3840 } }; }), a).ok).toBe(false); expect(run('noteAdded', ctx(c => { c.doc.clips.D.notes = { n1: { pitch: 72, start: 0 } }; }), a).msg).toContain('別のクリップ');
    expect(run('noteAdded', ctx(c => { c.doc.clips.C.notes = { n1: { start: 0 } }; c.base.doc.clips.C.notes = { n1: { start: 960 } }; }), a).ok).toBe(false); expect(run('noteAdded', ctx(c => { delete c.doc.clips.C; }), a).ok).toBe(false);
  });
  it('ループ: 自分の音が2周目に、音として鳴った時だけ合格', () => {
    const a = { track: 'track', clip: 'clip' }, mk = (note: string, pass: number, peak: number, track = 'T') => ctx(c => { c.doc.loop.enabled = true; c.doc.clips.C.notes = { n1: { start: 0 } }; c.p.seq.push({ track, note, pass }); c.p.seqPeak[`${track}:${pass}`] = peak; });
    expect(run('secondPass', mk('n1', 1, .2), a).ok).toBe(true); for (const c of [mk('n1', 0, .2), mk('zz', 1, .2), mk('n1', 1, 0), mk('n1', 1, .2, 'O')]) expect(run('secondPass', c, a).ok).toBe(false);
  });
  it('録音と編集: 前後の両方を切り、同じ素材を使っている時だけ合格', () => {
    const k = (offset: number, length: number, media_id = 'x') => ({ type: 'audio', track_id: 'T', media_id, offset, length, start: 0, stretch: 1, fade_in: 0 }), mk = (n: any) => ctx(c => { c.vars.clip = 'A'; c.base.doc.clips.A = k(0, 96000); if (n) c.doc.clips.A = n; });
    expect(run('trimmed', mk(k(9600, 72000))).ok).toBe(true); expect(run('trimmed', mk(k(9600, 86400))).msg).toContain('後ろ側'); expect(run('trimmed', mk(k(0, 72000))).msg).toContain('前側'); expect(run('trimmed', mk(k(9600, 72000, 'y'))).ok).toBe(false); expect(run('trimmed', mk(null)).ok).toBe(false);
    for (const [v, ok] of [[960, true], [0, false], [96000, false]] as const) expect(run('faded', mk({ ...k(0, 96000), fade_in: v }), { key: 'fade_in' }).ok).toBe(ok);
    const rec = ctx(c => { c.doc.clips.A = k(0, 96000); c.recMade.push('x'); }); expect(run('recorded', rec, { track: 'track' }).ok).toBe(true); rec.rec = 'recording'; expect(run('recorded', rec, { track: 'track' }).ok).toBe(false); expect(run('recorded', ctx(c => { c.doc.clips.A = { ...k(0, 96000), track_id: 'O' }; c.recMade.push('x'); }), { track: 'track' }).ok).toBe(false); expect(run('recorded', ctx(c => { c.doc.clips.A = k(0, 96000); }), { track: 'track' }).ok, '並べただけの素材').toBe(false);
  });
  it('再生: 途中までや、音が出ていない再生では合格しない', () => {
    const mk = (n: number, peak = .3) => ctx(c => { c.vars.clip = 'A'; c.doc.clips.A = { type: 'audio', track_id: 'T', media_id: 'x', offset: 0, length: 48000, start: 0, stretch: 1 }; for (let i = 0; i < n; i++) c.p.cover.add(i); c.p.peak.T = peak; });
    expect(run('clipPlayed', mk(8), { track: 'track' }).ok).toBe(true); expect(run('clipPlayed', mk(4), { track: 'track' })).toEqual({ ok: false, msg: '50% 再生しました' }); expect(run('clipPlayed', mk(8, 0), { track: 'track' }).ok).toBe(false);
  });
  it('動画: 選んだ範囲と保存されたフレームが同じ時だけ合格', () => {
    const mk = (s: any, frames: number, media = 'V') => ctx(c => { c.vars.video = 'V'; c.p.api.push(api(`/media/${media}/slice`, { start_frame: 12000, end_frame: 36000 }, { id: 'S', source: s, frames })); }), c = mk({ start_frame: 12000, end_frame: 36000 }, 24000); expect(run('videoSaved', c).ok).toBe(true); expect(c.vars.sample).toBe('S');
    expect(run('videoSaved', mk({ start_frame: 12000, end_frame: 36000 }, 23999)).ok).toBe(false); expect(run('videoSaved', mk({ start_frame: 12001, end_frame: 36000 }, 24000)).ok).toBe(false); expect(run('videoSaved', mk({ start_frame: 12000, end_frame: 36000 }, 24000, 'X')).ok).toBe(false);
    const im = (stream: number) => ctx(c => { c.p.api.push(api('/media/import', {}, { id: 'V', name: 'practice-video', has_video: true, stream })); }); expect(run('videoImported', im(0)).ok).toBe(true); expect(run('videoImported', im(1)).ok).toBe(false);
  });
  it('試聴: 対象の素材を鳴らした時だけ合格', () => { const mk = (key: string) => ctx(c => { c.vars.back = 'B'; c.p.previews.push({ key, start: 0, end: 0 }); }); expect(run('previewed', mk('B'), { var: 'back' }).ok).toBe(true); expect(run('previewed', mk('X'), { var: 'back' }).ok).toBe(false); expect(run('previewed', ctx(c => { c.p.previews.push({ key: undefined as any, start: 0, end: 0 }); }), { var: 'back' }).ok).toBe(false); });

  const S = P0.five.sounds, cut = (l: [number, number][]) => l.map(([start_frame, end_frame], i) => ({ id: 's' + i, index: i, start_frame, end_frame, enabled: true })), five = S.map(s => [s.start, s.end] as [number, number]);
  const sl = (l: [number, number][], o: any = {}) => ctx(c => { c.slice = { media_id: 'm5', slices: cut(l), params: {}, ...o } as any; c.base.slices = []; });
  it('自動分割: 雑音・過分割・連結・取りこぼしを見分ける', () => {
    expect(slicing(cut(five), S, P0.five.noise)).toEqual({ count: 5, found: 5, split: -1, noise: 0, joined: false }); const split = [[S[0].start, S[0].start + 7000], [S[0].start + 9000, S[0].end], ...five.slice(1)] as [number, number][], noisy = [...five, [28000, 31000]] as [number, number][], joined = [[S[0].start, S[1].end], ...five.slice(2)] as [number, number][];
    expect(slicing(cut(split), S).split).toBe(0); expect(slicing(cut(noisy), S, P0.five.noise).noise).toBe(1); expect(slicing(cut(joined), S).joined).toBe(true);
    const g = (l: [number, number][], goal: string) => run('slices', sl(l), { goal }); expect(g(five, 'five').ok).toBe(true); expect(g(noisy, 'all').ok).toBe(true); expect(g(noisy, 'clean').msg).toContain('雑音'); expect(g(split, 'clean').ok).toBe(true); expect(g(split, 'five').msg).toContain('1番の音'); expect(g(joined, 'five').ok).toBe(false); expect(g(five.slice(1), 'all').msg).toContain('4/5');
    expect(run('slices', sl(five, { media_id: 'other' }), { goal: 'all' }).ok).toBe(false);
  });
  it('境界: 前へ動かし、その範囲を試聴した時だけ合格', () => {
    const mk = (d: number, heard?: number, key = 'm5') => { const c = sl(five.map(([a, b], i) => i === 3 ? [a + 960 - d, b] : [a, b])); c.vars.cuts = Object.fromEntries(five.map(([a], i) => ['s' + i, a + (i === 3 ? 960 : 0)])); if (heard !== undefined) c.p.previews.push({ key, start: heard, end: 0 }); return c; }, a = S[3].start; // 4番だけ、検出された頭が960フレーム欠けている
    expect(run('edgeMoved', mk(960, a)).ok).toBe(true); expect(run('edgeMoved', mk(960)).msg).toContain('試聴'); for (const c of [mk(960, a + 960), mk(-960, a + 1920), mk(0, a + 960), mk(960, a, 'mt')]) expect(run('edgeMoved', c).ok).toBe(false);
  });
  it('パッド: 5つの音が別々のパッドにあり、2種類以上を鳴らした時だけ合格', () => {
    const mk = (keys: number[], media = 'm5') => ctx(c => { c.doc.samplers.S1 = { params: { drum_mode: true }, zones: Object.fromEntries(keys.map((k, i) => ['z' + i, { media_id: media, start: S[i].start, end: S[i].end, key_low: k, key_high: k }])) }; c.doc.tracks.P = track({ sampler_id: 'S1' }); }), ok = mk([36, 37, 38, 39, 40]);
    expect(run('padsMapped', ok).ok).toBe(true); expect(ok.vars.pads).toBe('P'); expect(run('padsMapped', mk([36, 37, 38, 39])).msg).toContain('4/5'); expect(run('padsMapped', mk([36, 36, 38, 39, 40])).ok).toBe(false); expect(run('padsMapped', mk([36, 37, 38, 39, 40], 'x')).ok).toBe(false);
    ok.p.live.push(live('P', 36), live('P', 36)); expect(run('padsPlayed', ok, { n: 2 }).ok).toBe(false); ok.p.live.push(live('P', 60), live('O', 37), live('P', 38, 0)); expect(run('padsPlayed', ok, { n: 2 }).ok).toBe(false); ok.p.live.push(live('P', 39)); expect(run('padsPlayed', ok, { n: 2 }).ok).toBe(true);
  });
  it('04の後半: 分割が5つでなくなったら理由と直すボタンを出し、余分なパッドを作った後でも作り直せば合格', () => {
    const [a, b] = five[2], mid = (a + b) / 2 | 0, six = [...five.slice(0, 2), [a, mid - 200], [mid + 200, b], ...five.slice(3)] as [number, number][];
    for (const f of ['edgeMoved', 'mapMode', 'padsMapped']) { const c = sl(six); c.mapMode = 'drum'; const x = run(f, c, { mode: 'drum' }); expect(x.ok, f).toBe(false); expect(x.msg, f).toContain('3番の音が途中で分かれています'); expect(BUTTONS[x.fix!.fn], f).toBeTypeOf('function'); }
    const c = sl(five), smp = (n: number) => ({ params: { drum_mode: true }, zones: Object.fromEntries([...S, { start: 0, end: 100 }].slice(0, n).map((q, i) => ['z' + i, { media_id: 'm5', start: q.start, end: q.end, key_low: 36 + i, key_high: 36 + i }])) }); c.mapMode = 'drum'; expect(run('mapMode', c, { mode: 'drum' }).ok).toBe(true); expect(run('padsMapped', c).fix).toBeUndefined();
    c.doc.samplers.S1 = smp(6); c.doc.tracks.P1 = track({ sampler_id: 'S1' }); expect(run('padsMapped', c).msg).toContain('余分'); c.doc.samplers.S2 = smp(5); c.doc.tracks.P2 = track({ sampler_id: 'S2' }); expect(run('padsMapped', c).ok).toBe(true); expect(c.vars.pads).toBe('P2');
  });
  it('音程: 案内した素材の結果だけを使い、A4と判定不能を分ける', () => {
    const mk = (m: string, r: any) => ctx(c => { c.p.api.push(api('/analysis/pitch', { media_id: m }, r)); }), a4 = { status: 'ok', midi_note: 69, note: 'A4', frequency_hz: 440, cents: 0 }, none = { status: 'unpitched', midi_note: null }, ok = { media: ['tone'], expect: 'ok', note: 69 }, no = { media: ['silence', 'hit'], expect: 'none' };
    expect(run('pitch', mk('mt', a4), ok).ok).toBe(true); expect(run('pitch', mk('zz', a4), ok).msg).toContain('別の素材'); expect(run('pitch', mk('mt', { ...a4, midi_note: 70 }), ok).ok).toBe(false); expect(run('pitch', mk('ms', none), no).ok).toBe(true); expect(run('pitch', mk('mt', none), no).ok).toBe(false);
  });
  it('1オクターブ: 基準と1オクターブ上の両方を、対象のトラックで鳴らす', () => { const mk = (...p: [string, number][]) => ctx(c => { c.refs.sampler = 'S1'; c.doc.samplers.S1 = { zones: { z: { root_note: 69 } } }; for (const [t, n] of p) c.p.live.push(live(t, n)); }), a = { track: 'track', sampler: 'sampler' }; expect(run('octave', mk(['T', 69], ['T', 81]), a).ok).toBe(true); for (const c of [mk(['T', 69]), mk(['T', 81]), mk(['T', 69], ['O', 81]), mk(['T', 69], ['T', 80])]) expect(run('octave', c, a).ok).toBe(false); });
  it('ピアノとドラム: 電子音の強弱、逆順のハット、別のパッドでは合格しない', () => {
    const v = (o: any) => ctx(c => { c.p.voices.push({ t: 'voice', track: 'T', pad: null, source: 'p_f.flac', layer: 2, ...o } as any); }), a = { track: 'track', which: 'strong' }; expect(run('layer', v({}), a).ok).toBe(true); for (const o of [{ layer: 1 }, { source: 'synth' }, { source: 'media:x' }, { track: 'O' }]) expect(run('layer', v(o), a).ok).toBe(false);
    const h = (o: any) => ctx(c => { c.p.chokes.push({ t: 'choke', track: 'T', pad: 'hat_open', by: 'hat_closed', ...o } as any); }), b = { track: 'track', pad: 'hat_open', by: 'hat_closed' }; expect(run('choked', h({}), b).ok).toBe(true); expect(run('choked', h({ by: 'hat_open' }), b).ok).toBe(false); expect(run('choked', h({ track: 'O' }), b).ok).toBe(false);
    const r = ctx(c => { c.base.doc.tracks.T.instrument = pack('drums.pop'); c.doc.tracks.T.instrument = pack('drums.pop', {}, { snare: { media_id: 'mh' } }); }); expect(run('padReplaced', r, { track: 'track' }).ok).toBe(true); r.p.voices.push({ t: 'voice', track: 'T', pad: 'kick', source: 'kick', layer: 1 } as any); expect(run('replacedPlayed', r, { track: 'track' }).msg).toContain('別のパッド'); r.p.voices.push({ t: 'voice', track: 'T', pad: 'snare', source: 'media:mh', layer: 1 } as any); expect(run('replacedPlayed', r, { track: 'track' }).ok).toBe(true);
  });
  it('音作り: 必要な幅と向きに動かした時だけ合格', () => { const mk = (v: number, t = 'T') => ctx(c => { for (const i of ['T', 'O']) c.base.doc.tracks[i].instrument = pack('future.saw', { ducking: .2 }), c.doc.tracks[i].instrument = pack('future.saw', { ducking: i === t ? v : .2 }); }), a = { track: 'track', key: 'ducking', min: .2, dir: 1 }; expect(run('param', mk(.6), a).ok).toBe(true); expect(run('param', mk(.3), a).msg).toContain('もう少し'); expect(run('param', mk(0), a).msg).toContain('反対'); expect(run('param', mk(.6, 'O'), a).ok).toBe(false); });
  it('聴き比べ: 両方を必要な長さ聴き、音量差が範囲に入った時だけ合格', () => { const mk = (a: number, an: number, b: number, bn: number) => ctx(c => { c.p.ab.A = [a * a * an, an]; c.p.ab.B = [b * b * bn, bn]; }), n = AB_N + 1; expect(run('compared', mk(.1, n, .1, n)).ok).toBe(true); expect(run('compared', mk(.1, n, .1, 3)).ok).toBe(false); expect(run('matched', mk(.1, n, .11, n), { db: 2 }).ok).toBe(true); expect(run('matched', mk(.2, n, .1, n), { db: 2 }).msg).toContain('下げ'); expect(run('matched', mk(.1, n, .2, n), { db: 2 }).msg).toContain('上げ'); });
  it('ミックス: ソロは再生まで、全体の確認はソロを外して最後まで', () => {
    const s = (t: string, peak: number) => ctx(c => { c.doc.tracks[t].solo = true; c.p.peak[t] = peak; c.p.cover.add(0).add(1); }); expect(run('soloed', s('T', .3), { track: 'track' }).ok).toBe(true); expect(run('soloed', s('T', 0), { track: 'track' }).msg).toContain('再生'); expect(run('soloed', s('O', .3), { track: 'track' }).msg).toContain('別のトラック'); expect(run('clearSolo', s('O', 0)).ok).toBe(false); expect(run('clearSolo', ctx()).ok).toBe(true);
    const mx = (n: number, pk: number, f?: (c: Env) => void) => ctx(c => { for (let i = 0; i < n; i++) c.p.cover.add(i); c.p.peak.M = pk; f?.(c); }), a = { bars: 2 }; expect(run('mixChecked', mx(32, .5), a).msg).toContain('クリップなし'); expect(run('mixChecked', mx(32, 1.2), a).msg).toContain('クリップあり'); expect(run('mixChecked', mx(16, .5), a).ok).toBe(false); expect(run('mixChecked', mx(32, 0), a).ok).toBe(false); expect(run('mixChecked', mx(32, .5, c => { c.doc.tracks.O.solo = true; }), a).ok).toBe(false);
    const v = (d: number, t = 'T') => ctx(c => { c.doc.tracks[t].volume_db += d; }), b = { track: 'track', key: 'volume', min: 1, dir: 1 }; expect(run('mix', v(4), b).ok).toBe(true); for (const c of [v(.5), v(-4), v(4, 'O')]) expect(run('mix', c, b).ok).toBe(false);
  });
  // ---- 12 ----
  type P = [number, number][]; const pts = (p: P) => p.map(([tick, value]) => ({ tick, value })), a12 = { track: 'track' };
  /** now・old は「トラック → 対象 → 点」。欄は、判定する対象で開いておく */
  const au = (key: string, now: P, old: P = [], o: Record<string, Record<string, P>> = {}, lane = key) => ctx(c => { c.ui.showAutomation = { T: lane }; c.doc.tracks.T.automation = { [key]: pts(now) }; c.base.doc.tracks.T.automation = old.length ? { [key]: pts(old) } : {}; for (const [t, x] of Object.entries(o)) c.doc.tracks[t].automation = { ...c.doc.tracks[t].automation, ...Object.fromEntries(Object.entries(x).map(([k, p]) => [k, pts(p)])) }; });
  it('オートメーションの欄: 案内したトラックで、案内した対象を開いた時だけ合格', () => {
    const mk = (s: Record<string, string>) => ctx(c => { c.ui.showAutomation = s; }), a = { track: 'track', key: 'pan' }; expect(run('lane', mk({ T: 'pan' }), a).ok).toBe(true); expect(run('lane', mk({ T: 'volume' }), a).msg).toContain('「パン」に変え'); expect(run('lane', mk({ O: 'pan' }), a).msg).toContain('別のトラック'); expect(run('lane', mk({ T: '' }), a)).toEqual({ ok: false, msg: undefined });
  });
  it('点とフェードイン: 場所・高さ・なめらかさがそろった時だけ合格し、違いを言葉で返す', () => {
    const p = (x: P) => run('autoPoint', au('volume', x), a12), f = (x: P) => run('fadeIn', au('volume', x), a12);
    expect(p([[7680, -12]]).ok).toBe(true); expect(p([[3840, -12]]).msg).toContain('3小節目'); expect(p([[7680, -40]]).msg).toContain('低すぎ'); expect(p([[7680, 6]]).msg).toContain('高すぎ');
    expect(f([[0, -60], [7680, -12]]).ok).toBe(true); expect(f([[7680, -12]])).toEqual({ ok: false, msg: undefined }); expect(f([]).msg).toContain('前の手順'); expect(f([[0, -20], [7680, -12]]).msg).toContain('左端'); expect(f([[0, -60], [7680, -40]]).msg).toContain('小さすぎ'); expect(f([[0, -60], [7680, 3]]).msg).toContain('大きすぎ'); for (const x of [[[0, -60], [960, -12], [7680, -12]], [[0, -60], [6720, -60], [7680, -12]]] as P[]) expect(f(x).msg).toContain('2つの点だけ');
    expect(run('autoPoint', au('volume', [], [], { O: { volume: [[7680, -12]] } }), a12).msg).toContain('別のトラック'); expect(run('autoPoint', au('volume', [], [], { T: { pan: [[7680, 0]] } }), a12).msg).toContain('「パン」に点が'); expect(run('autoPoint', au('volume', [], [], {}, ''), a12).msg).toContain('欄が閉じています'); expect(run('autoPoint', au('volume', [], [], {}, 'pan'), a12).msg).toContain('「音量」にしましょう');
  });
  it('点を動かす・消す: 増やしただけや、何もしていない時は合格にしない', () => {
    const old: P = [[0, -.9], [7680, .9]], m = (x: P) => run('autoMoved', au('pan', x, old), a12), r = (x: P) => run('autoRemoved', au('pan', x, old), a12);
    expect(m([[0, -.9], [3840, .8]]).ok).toBe(true); expect(m(old).ok).toBe(false); expect(m([[0, -.9], [3840, .8], [7680, .9]]).msg).toContain('増えました'); expect(m([[0, -.9], [5760, .9]]).msg).toContain('もう少し'); expect(m([[0, -.9]]).msg).toContain('消えました'); expect(run('autoMoved', au('pan', [[0, -.9], [3840, .8]], [[0, -.9], [3840, .8]]), a12).ok, '初めから2小節目にある').toBe(false);
    expect(r([[0, -.9]]).ok).toBe(true); expect(r([]).msg).toContain('全部消えました'); expect(r(old).ok).toBe(false); expect(r([...old, [9600, 0]]).msg).toContain('増えました');
  });
  /** 練習の曲と同じ音源と音符を実際のエンジンで鳴らし、画面と同じ約21msごとのメーターを記録する */
  const sound = (automation: Record<string, P>, instrument: string) => {
    const params = {}, tk = (o: any) => ({ type: 'instrument', name: '', color: '', order: 0, height: 64, volume_db: -12, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
    const chord = instrument === 'future.saw', notes = Object.fromEntries((chord ? Array.from({ length: 8 }, (_, i) => [60, 64, 67, 71].map(p => [p, i * 1920, 1800])).flat() : Array.from({ length: 32 }, (_, i) => [[72, 76, 79, 84, 79, 76, 74, 79][i % 8], i * 480, 200])).map(([pitch, start, duration], i) => ['n' + i, { pitch, start, duration, velocity: 90 }]));
    const d = { id: 'p', name: '', sample_rate: 48000, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: 120 }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: true, start: 0, end: 15360 }, markers: {}, samplers: {}, tracks: { M: tk({ type: 'master', volume_db: 0 }), T: tk({ instrument: { type: 'pack', instrument_id: instrument, params }, automation: Object.fromEntries(Object.entries(automation).map(([k, p]) => [k, pts(p)])) }) }, clips: { C: { type: 'midi', track_id: 'T', name: '', start: 0, length: 15360, notes, cc: {}, muted: false } } } as unknown as Project;
    const e = new Engine(48000), L = new Float32Array(1024), R = new Float32Array(1024), c = ctx(c => { c.doc.tracks.T.automation = d.tracks.T.automation; c.ui.showAutomation = { T: Object.keys(automation)[0] ?? 'volume' }; }); e.setProject(d); e.play(0);
    for (let i = 0; i * 1024 < 48000 * 8.4; i++) { e.process(L, R, 1024); onMeters(c.p, e.readMeters() as any, i * 21, true, i * 1024 / 25 % 15360); } return c;
  };
  it('聴いた記録: 線のとおりに音が変わった時だけ合格(実際のエンジンで鳴らす)', () => {
    const fade: P = [[0, -60], [7680, -12]], pan: P = [[0, -.9], [7680, .9]], a = sound({ volume: fade }, 'future.saw'), b = sound({ pan }, 'chip.pico'); expect(run('fadeHeard', a, a12)).toMatchObject({ ok: true, msg: expect.stringContaining('3小節目で大きく') }); expect(run('sweep', b, a12)).toMatchObject({ ok: true, msg: expect.stringContaining('左から右へ') });
    // 合格になる一番ゆるい線でも、音の違いが判定に届く
    expect(run('fadeHeard', sound({ volume: [[0, -36], [7680, -12]] }, 'future.saw'), a12).ok).toBe(true); expect(run('sweep', sound({ pan: [[0, -.5], [7680, .5]] }, 'chip.pico'), a12).ok).toBe(true);
    const flat = sound({}, 'future.saw'); expect(flat.p.level['T:1'][0] / flat.p.level['T:8'][0]).toBeGreaterThan(.6); flat.doc.tracks.T.automation = { volume: pts(fade) }; expect(run('fadeHeard', flat, a12).ok, '線の無い音').toBe(false);
    expect(run('fadeHeard', au('volume', fade), a12)).toEqual({ ok: false, msg: undefined }); expect(run('sweep', au('pan', pan), a12).msg).toContain('再生して'); delete a.p.level['T:1']; expect(run('fadeHeard', a, a12).msg).toContain('先頭から');
  }, 60000);
  it('AI: 両方の値が戻り、履歴も取り消し済みの時だけ合格', () => { const mk = (decay: number, vol: number, un: boolean) => ctx(c => { c.doc.tracks.T.instrument = pack('chip.pico', { decay_ms: decay }); c.doc.tracks.T.volume_db = vol; c.vars = { before: { decay: 200, volume: -8 }, txUndone: un }; c.set = () => {}; }), a = { track: 'track' }; expect(run('undone', mk(200, -8, true), a).ok).toBe(true); for (const c of [mk(200, -8, false), mk(140, -8, true), mk(200, -10, true)]) expect(run('undone', c, a).ok).toBe(false); });
  it('書き出し: 範囲・形式・細かさがそろい、画面が開いている時だけ合格', () => { const good = { range: 'loop', format: 'wav24', sample_rate: 48000, stems: false, include_tail: true }, mk = (o: any, dialog: any = { type: 'export' }) => ctx(c => { c.ui.dialog = dialog; c.p.signals.exportOptions = { ...good, ...o }; }), a = { range: 'loop' }; expect(run('exportOptions', mk({}), a).ok).toBe(true); for (const o of [{ range: 'all' }, { format: 'wav16' }, { sample_rate: 44100 }, { stems: true }]) expect(run('exportOptions', mk(o), a).ok).toBe(false); expect(run('exportOptions', mk({}, null), a).ok).toBe(false);
    const re = (frames: number) => ctx(c => { c.vars.wav = { ok: true, frames: 100, url: '/x' }; c.vars.same = { id: 'B', ok: true }; c.p.api.push(api('/media/import', {}, { id: 'B', frames })); }); expect(run('reimported', re(100)).ok).toBe(true); expect(run('reimported', re(99)).ok).toBe(false); });
});

describe('進行の補助', () => {
  const r = (o: Partial<Run> = {}) => ({ lesson: '01', refs: { track: 'trk_1', clip: 'clip_1' }, vars: {}, marks: {}, ...o }) as Run, load = lessonOf('01').steps[1];
  it('消えたトラックやクリップに気づく', () => { const d = (t: any, c: any): any => ({ tracks: t, clips: c, samplers: {} }); expect(lost(r(), load, d({ trk_1: {} }, { clip_1: {} }))).toBe(false); expect(lost(r(), load, d({}, {}))).toBe(true); });
  it('名前を実際のIDに置き換える', () => { expect(fill('mix:solo:{track}', r())).toBe('mix:solo:trk_1'); expect(fill('media:{video}', r({ vars: { video: 'm1' } }))).toBe('media:m1'); });
  it('見学・スキップ・未実施は、結果の一言に残る', () => {
    const all = (m: any) => Object.fromEntries(lessonOf('01').steps.map(s => [s.id, m])); expect(notesOf(r({ marks: all('self') }))).toEqual([]); expect(notesOf(r({ marks: { ...all('self'), load: 'skip' } }))).toEqual([expect.stringContaining('スキップしました')]); expect(notesOf(r({ marks: { ...all('self'), load: 'demo' } }))[0]).toContain('見学しました');
    const l = lessonOf('02'), marks = Object.fromEntries(l.steps.map(s => [s.id, 'self'])) as Run['marks']; expect(notesOf(r({ lesson: '02', marks, vars: { mic: false } }))).toEqual([expect.stringContaining('録音は未実施')]); expect(notesOf(r({ lesson: '02', marks, vars: { mic: true } }))).toEqual([]);
  });
});

describe('WAVの検証', () => {
  const wav = (o: any = {}) => {
    const { bits = 24, rate = 48000, ch = 2, n = 48000, amp = .5, format = 1, junk = 0 } = o, B = bits / 8, size = n * ch * B, b = new ArrayBuffer(44 + junk + size), v = new DataView(b), w = (i: number, s: string) => [...s].forEach((c, k) => v.setUint8(i + k, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + junk + size, true); w(8, 'WAVE'); let p = 12; if (junk) { w(12, 'JUNK'); v.setUint32(16, junk - 8 - (o.odd ?? 0), true); p += junk; } w(p, 'fmt '); v.setUint32(p + 4, 16, true); v.setUint16(p + 8, format, true); v.setUint16(p + 10, ch, true); v.setUint32(p + 12, rate, true); v.setUint32(p + 16, rate * ch * B, true); v.setUint16(p + 20, ch * B, true); v.setUint16(p + 22, bits, true); w(p + 24, 'data'); v.setUint32(p + 28, size, true);
    for (let i = 0; i < n * ch; i++) { const x = amp * Math.sin(i / 9), q = p + 32 + i * B; if (bits === 24) { const s = Math.round(x * 8388607); v.setUint8(q, s & 255); v.setUint8(q + 1, s >> 8 & 255); v.setInt8(q + 2, s >> 16); } else if (bits === 16) v.setInt16(q, Math.round(x * 32767), true); else v.setFloat32(q, x, true); } return b;
  }, want = { bits: 24, rate: 48000, frames: 48000 };
  it('48kHz・24bitの音を合格にし、長さと最大音量を返す', () => { expect(verifyWav(wav(), want)).toEqual({ ok: true, frames: 48000, text: '48000 Hz / 24 bit PCM / 1.00 秒 / 最大 -6.0 dBFS' }); expect(verifyWav(wav({ junk: 28 }), want).ok).toBe(true); expect(verifyWav(wav({ junk: 30, odd: 1 }), want).ok).toBe(true); });
  it('16bit・別の細かさ・無音・短いものを不合格にし、理由を言う', () => { for (const [o, t] of [[{ bits: 16 }, '16bit'], [{ bits: 32, format: 3 }, 'PCM以外'], [{ rate: 44100 }, '44100 Hz'], [{ amp: 0 }, '無音'], [{ n: 24000 }, '短く']] as const) { const x = verifyWav(wav(o), want); expect(x.ok, t).toBe(false); expect(x.text).toContain(t); } });
  it('途中で切れたもの、壊れたもの、WAVでないものを、例外を出さず不合格にする', () => {
    const g = wav(); expect(verifyWav(g.slice(0, 100000), want).text).toContain('短く'); for (const b of [new ArrayBuffer(0), new ArrayBuffer(100), new TextEncoder().encode('RIFFxxxxWAVE' + 'x'.repeat(60)).buffer as ArrayBuffer, g.slice(0, 44)]) expect(verifyWav(b, want).ok).toBe(false);
    const cut = wav({ junk: 28 }).slice(0, 50); expect(verifyWav(cut, want).ok).toBe(false); const zero = g.slice(0); new DataView(zero).setUint16(22, 0, true); expect(verifyWav(zero, want).ok).toBe(false); for (const x of [cut, zero]) expect(verifyWav(x, want).text).toContain('読み取れません'); const nob = g.slice(0); new DataView(nob).setUint16(34, 0, true); expect(verifyWav(nob, want).ok).toBe(false);
  });
});

describe('発音の記録', () => {
  it('発音・周回・試聴を分けて残し、多すぎる分は捨てる', () => { const p = newProbe(); onWatch(p, { t: 'loop', pass: 1 } as any); onWatch(p, { t: 'note', track: 'T', note: 'n', pass: 1 } as any); onWatch(p, { t: 'preview', key: 'm', start: 1, end: 2 } as any); expect([p.pass, p.seq, p.previews]).toEqual([1, [{ track: 'T', note: 'n', pass: 1 }], [{ key: 'm', start: 1, end: 2 }]]); for (let i = 0; i < 450; i++) onWatch(p, { t: 'voice', track: 'T' } as any); expect(p.voices.length).toBe(400); });
  it('メーターは鳴らした直後の発音だけに付き、止まっている間は通った場所に数えない', () => {
    const p = newProbe(); p.live.push({ ...live('T', 60, 0), at: 0 }, { ...live('O', 60, 0), at: 0 }); onMeters(p, { T: [.1, .4, 0, 0] }, 100, false, 480); expect([p.live[0].peak, p.live[1].peak, p.cover.size, p.peak.T]).toEqual([.4, 0, 0, undefined]); onMeters(p, { T: [.9, .9, 0, 0] }, 1000, false, 480); expect(p.live[0].peak).toBe(.4);
    onMeters(p, { T: [.2, .1, .3, .3] }, 1100, true, 480, 'T'); expect([[...p.cover], p.peak.T, p.seqPeak['T:0'], p.ab.A[1], p.ab.B[1]]).toEqual([[2], .2, .2, 1, 0]); expect(p.level['T:0']).toEqual([.2, .1]); expect(p.ab.A[0]).toBeCloseTo(.09); p.ab.mode = 'B'; onMeters(p, { T: [.2, .1, .3, .3] }, 1100, true, 720, 'T'); expect(p.ab.B[1]).toBe(1);
  });
  it('通った割合', () => { const p = newProbe(); [0, 1, 2].forEach(i => p.cover.add(i)); expect(covered(p, 0, 960)).toBe(.75); expect(covered(p, 0, 0)).toBe(0); expect(covered(p, 960, 1920)).toBe(0); });
});

describe('パネルの開き方', () => {
  const open = { showLeft: true, showRight: true, showLower: true, showKeyboard: true, lowerTab: 'mixer', rightTab: 'media', slicerSession: null, dialog: null } as const, u = (o: any = {}) => ({ ...open, ...o }) as Parameters<typeof isOpen>[1];
  beforeEach(() => setUI(open as any));
  it('開いていれば案内しない', () => { for (const i of [undefined, 'lower:mixer', 'right:media', 'left', 'keyboard']) expect(wayTo(i, u())).toBeNull(); expect(wayTo('slicer', u({ slicerSession: 's' }))).toBeNull(); expect(wayTo('dialog:export', u({ dialog: { type: 'export' } }))).toBeNull(); });
  it('閉じている時は、別のタブと閉じたパネルで指す所を変える', () => { expect(wayTo('lower:piano', u())).toMatchObject({ target: ['lower:piano'], text: expect.stringContaining('ピアノロール') }); expect(wayTo('lower:piano', u({ showLower: false }))!.target).toEqual(['menu:studio']); expect(wayTo('right:instruments', u({ showRight: false }))!.target).toEqual(['menu:studio']); expect(wayTo('dialog:export', u())!.target).toEqual(['menu:file']); });
  it('手前を塞ぐ画面を先に閉じる', () => { expect(wayTo('lower:piano', u({ dialog: { type: 'export' }, slicerSession: 's' }))!.target).toEqual(['dialog:export']); expect(wayTo('keyboard', u({ slicerSession: 's' }))!.target).toEqual(['slicer']); expect(wayTo(undefined, u({ dialog: { type: 'about' } }))).not.toBeNull(); });
  it('全手順のパネルに開き方があり、ボタンで実際に開く', () => each((s, at) => { if (!s.panel) return; setUI({ showLeft: false, showRight: false, showLower: false, showKeyboard: false, slicerSession: null, dialog: null }); const w = wayTo(s.panel)!; expect(w, at).not.toBeNull(); expect(w.text.length, at).toBeGreaterThan(5); if (w.open) { w.open(); expect(isOpen(s.panel, ui()), at).toBe(true); expect(wayTo(s.panel), at).toBeNull(); } }));
});

describe('案内カードの置き場所', () => {
  const views = [{ w: 1366, h: 768 }, { w: 1920, h: 1080 }], cards = [{ w: 348, h: 200 }, { w: 348, h: 330 }, { w: 348, h: 480 }], box = (p: { x: number; y: number }, c: { w: number; h: number }): Rect => ({ ...p, ...c });
  it('重ならない場所がある限り、対象と重ならず、画面からはみ出さない', () => {
    for (const v of views) for (const c of cards) for (let x = 0; x < v.w; x += 97) for (let y = 0; y < v.h; y += 71) for (const [w, h] of [[24, 24], [300, 60], [700, 260], [v.w, 200]]) {
      const t = { x, y, w: Math.min(w, v.w - x), h: Math.min(h, v.h - y) }, p = place(t, [], c, v), r = box(p, c), room = t.x >= c.w + 8 || v.w - t.x - t.w >= c.w + 8 || t.y >= c.h + 8 || v.h - t.y - t.h >= c.h + 8; if (room) { expect(p.covered).toBe(0); expect(overlap(r, t)).toBe(0); } expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= v.w && r.y + r.h <= v.h).toBe(true);
    }
  });
  it('操作に使う場所も避け、両方は無理なら対象を優先する', () => { const v = views[0], c = cards[0], t = { x: 600, y: 400, w: 100, h: 30 }, a = { x: 500, y: 100, w: 400, h: 280 }, p = box(place(t, [a], c, v), c); expect(overlap(p, t)).toBe(0); expect(overlap(p, a)).toBe(0); const q = box(place(t, [{ x: 0, y: 0, ...v }], c, v), c); expect(overlap(q, t)).toBe(0); });
  it('横に長い対象でも、外側の枠に触れない', () => { const t = { x: 444, y: 204, w: 618, h: 56 }, side = { x: 230, y: 210, w: 208, h: 24 }; for (const v of views) for (const c of [{ w: 348, h: 232 }, ...cards]) { const p = place(t, [side], c, v); expect(p.covered).toBe(0); expect(overlap(box(p, c), { x: t.x - 3, y: t.y - 3, w: t.w + 6, h: t.h + 6 })).toBe(0); } });
  it('画面いっぱいの対象では、重なりを角の一つに抑える。対象が無ければ右下', () => { const v = views[0], c = cards[0]; expect(place({ x: 0, y: 0, ...v }, [], c, v).covered).toBe(c.w * c.h); expect(place({ x: 0, y: 100, w: v.w, h: v.h - 100 }, [], c, v).covered).toBe(c.w * (c.h - 92)); expect(place(null, [], c, v)).toEqual({ x: v.w - c.w - 8, y: v.h - c.h - 8, covered: 0 }); });
  it('狭い画面の境目', () => { expect([narrow(900, 700), narrow(1200, 600), narrow(1366, 768), narrow(1000, 640)]).toEqual([true, true, false, false]); });
  it('狭い画面では下端に置き、対象が下にある時は対象の上へ逃がす', () => { const v = { w: 900, h: 700 }; expect(dock(null, [], 80, v)).toBe(620); expect(dock({ x: 10, y: 10, w: 100, h: 30 }, [], 80, v)).toBe(620); expect(dock({ x: 0, y: 580, w: 900, h: 120 }, [], 80, v)).toBe(474); expect(dock({ x: 0, y: 40, w: 900, h: 660 }, [], 80, v)).toBe(0); });
  it('矢印は両方の縁を結び、近い時と重なる時は引かない', () => { const c = { x: 0, y: 0, w: 100, h: 100 }; expect(arrow(c, { x: 300, y: 0, w: 100, h: 100 })).toEqual([100, 50, 300, 50]); expect(arrow(c, { x: 0, y: 200, w: 100, h: 40 })).toEqual([50, 100, 50, 200]); expect(arrow(c, { x: 110, y: 0, w: 100, h: 100 })).toBeNull(); expect(arrow(c, { x: 50, y: 50, w: 100, h: 100 })).toBeNull(); });
});

describe('音が出ない時の診断', () => {
  const on = { enabled: true, loading: 0, peak: { T: .2, M: .2 } }, bad = (l: ReturnType<typeof diagnose>) => l.findIndex(x => x.ok === false);
  it('問題が無ければ全てOK', () => { expect(diagnose(project(), 'T', on, null).map(x => x.ok)).toEqual([true, true, true, true, true]); });
  it('入口から順に、最初の原因を指す', () => {
    const d = project(); expect(bad(diagnose(d, 'T', { ...on, enabled: false }, '生ピアノ'))).toBe(0); const n = diagnose(d, 'T', on, '生ピアノ'); expect(bad(n)).toBe(1); expect(n[1].text).toContain('生ピアノ'); expect(diagnose(d, 'T', { ...on, loading: 3 }, null)[1]).toMatchObject({ ok: null, text: expect.stringContaining('3') });
    d.tracks.T.mute = true; expect(diagnose(d, 'T', on, null)[2]).toMatchObject({ ok: false, text: expect.stringContaining('練習トラック') }); d.tracks.T.mute = false; d.tracks.M.mute = true; expect(diagnose(d, 'T', on, null)[2].text).toContain('マスター'); d.tracks.M.mute = false; d.tracks.O.solo = true; expect(diagnose(d, 'T', on, null)[2].text).toContain('別のトラック'); d.tracks.T.solo = true; expect(diagnose(d, 'T', on, null)[2].ok).toBe(true);
  });
  it('鳴っていないだけの時は原因と決めつけず、届く所までを分けて示す', () => { const d = project(), x = diagnose(d, 'T', { ...on, peak: {} }, null); expect(x.slice(3).map(q => q.ok)).toEqual([null, null]); expect(diagnose(d, 'T', { ...on, peak: { T: .2 } }, null)[4].text).toContain('届いていません'); expect(diagnose(d, 'T', on, null)[4].text).toContain('出力先'); expect(diagnose(d, null, on, null)[3].text).toContain('選ばれていません'); });
});

it('狭い画面: 避けたい物に少しかかるだけなら、再生ボタンのある上端へは移らない', () => {
  const v = { w: 900, h: 700 }, s = { x: 57, y: 450, w: 24, h: 26 }; expect(dock(s, [{ x: 40, y: 388, w: 80, h: 246 }], 70, v)).toBe(630); expect(dock({ x: 0, y: 60, w: 900, h: 640 }, [], 70, v)).toBe(0);
});

describe('歌のレッスン(13〜18)', () => {
  const V = LESSONS.filter(l => l.voice), fx = (type: string, params: any = {}, o: any = {}) => ({ type, order: 0, bypass: false, mix: 1, params, ...o });
  /** 歌のクリップ(1秒=8マス)を置いた状態。heardなら最後まで聴いた */
  const vc = (effects: any, heard = false, more?: (c: any) => void) => ctx((c: any) => { c.refs.voice = 'A'; c.doc.key = 'F#'; c.doc.scale = 'major'; c.doc.tracks.T.effects = effects; c.doc.clips.A = { type: 'audio', track_id: 'T', media_id: 'mv', offset: 0, length: 48000, start: 0, stretch: 1 }; if (heard) { for (let i = 0; i < 8; i++) c.p.cover.add(i); c.p.peak.T = .3; } more?.(c); });
  it('題名と順番が仕様(PROMPT_formant 31.1)と同じ', () => { expect(V.map(l => l.id)).toEqual(['13', '14', '15', '16', '17', '18']); const at = V.map(l => PROMPT2.indexOf(l.title)); expect(at.every(i => i > 0), at.join()).toBe(true); expect([...at].sort((a, b) => a - b)).toEqual(at); });
  it('マイクが無くても最後まで進め、録音は未実施として残る', () => { for (const id of ['13', '18']) { const l = lessonOf(id), v = { mic: false }, s = l.steps.filter(x => applies(x, v)); expect(s.map(x => x.id)).toContain('take'); expect(s.some(x => ['recording', 'recorded', 'micLevel'].includes(x.check.fn))).toBe(false); expect(notesOf({ lesson: id, vars: v, marks: Object.fromEntries(l.steps.map(x => [x.id, 'self'])) } as any).join()).toContain('録音は未実施'); } });
  it('マイクを使うレッスンは、声の返しが切であることと、イヤホンの注意を書いている', () => { for (const id of ['13', '18']) { const s = lessonOf(id).steps.find(x => x.id === 'mic')!; expect(s.why).toContain('「切」'); expect(s.why).toContain('イヤホン'); } });
  it('エフェクト: 値・オフ・かかり具合・聴いたかを、それぞれ見る', () => {
    const a = { track: 'track', type: 'voice', is: { pitch: 0 }, min: { formant: 2 }, heard: .25 }, ok = { f: fx('voice', { formant: 3 }) }; expect(run('fx', vc(ok, true), a).ok).toBe(true); expect(run('fx', vc(ok), a)).toMatchObject({ ok: false, msg: expect.stringContaining('再生して') }); expect(run('fx', vc({}, true), a).ok).toBe(false);
    expect(run('fx', vc({ f: fx('voice', { formant: 3 }, { bypass: true }) }, true), a).msg).toContain('オフ'); expect(run('fx', vc({ f: fx('voice', { formant: 1 }) }, true), a).msg).toContain('フォルマント'); expect(run('fx', vc({ f: fx('voice', { formant: 3, pitch: 5 }) }, true), a).msg).toContain('ピッチ'); expect(run('fx', vc(ok, true, c => { c.p.peak.T = 0; }), a).ok).toBe(false);
    expect(run('fx', vc({ f: fx('vocoder', {}, { mix: .3 }) }, true), { track: 'track', type: 'vocoder', mix: .6 }).msg).toContain('30%'); expect(run('fx', vc({}, true, c => { c.doc.clips.A.effects = ok; }), a).msg).toContain('クリップだけ');
    const l = { track: 'track', type: 'limiter', last: true }, lim = fx('limiter', {}, { order: 0 }), comp = fx('compressor', {}, { order: 1 }); expect(run('fx', vc({ a: lim, b: comp }), l).msg).toContain('コンプレッサー'); expect(run('fx', vc({ a: { ...lim, order: 2 }, b: comp }), l).ok).toBe(true);
  });
  it('キー: 「曲の設定」のままなら曲のキーで見る', () => { const a = { track: 'track', key: 'C', scale: 'major' }; expect(run('tuneKey', vc({ f: fx('vocal_tune') }), a).msg).toContain('F#'); expect(run('tuneKey', vc({ f: fx('vocal_tune', { key: 'C' }) }), a).ok).toBe(true); expect(run('tuneKey', vc({ f: fx('vocal_tune', { key: 'C', scale: 'minor' }) }), a).msg).toContain('スケール'); expect(run('tuneKey', vc({ f: fx('vocal_tune') }, false, c => { c.doc.key = 'C'; }), a).ok).toBe(true); });
  it('ハモリとダブリング: 求めた声が全部あり、左右に1本ずつある時だけ合格', () => {
    const h = (p: any) => vc({ f: fx('harmony', p) }, true), a = { track: 'track', voices: ['third_up', 'octave_down'], heard: .25 }; expect(run('harmony', h({ v1_interval: 'third_up' }), a).msg).toContain('オクターブ下'); expect(run('harmony', h({ v1_interval: 'third_up', v2_on: true, v2_interval: 'octave_down' }), a).ok).toBe(true);
    const d = (l: number, r: number, peak = .2) => vc({}, true, c => { for (const [k, pan] of [['L', l], ['R', r]] as const) { c.doc.tracks[k] = { ...track({ name: k, type: 'audio', pan }) }; c.doc.clips['c' + k] = { ...c.doc.clips.A, track_id: k }; c.p.peak[k] = peak; } }), x = d(-1, 1); expect(run('doubled', x, { track: 'track', heard: .25 }).ok).toBe(true); expect(x.vars.doubles).toEqual(['L', 'R']); expect(run('doubled', d(1, 1), { track: 'track' }).ok).toBe(false); expect(run('doubled', d(-1, 1, 0), { track: 'track', heard: .25 }).msg).toContain('音が出ていません');
  });
  it('マイクチェック: 大きさが合い、雑音に埋もれていない時だけ合格', () => { const m = (...k: string[]) => ctx((c: any) => { c.micCheck = { ok: false, noise_db: -60, voice_db: -20, peak_db: -9, lines: k.map(kind => ({ kind, text: 'わけ' })) }; }); expect(run('micLevel', m('ok', 'ok')).ok).toBe(true); expect(run('micLevel', m('ok', 'warn')).ok).toBe(true); expect(run('micLevel', m('warn', 'ok')).msg).toContain('わけ'); expect(run('micLevel', m('ok', 'bad')).ok).toBe(false); expect(run('micLevel', ctx((c: any) => { c.micCheck = 'voice'; })).ok).toBe(false); });
  it('歌の再生: 割合・伴奏・上限を超えた音を見る', () => { const a = { track: 'track', min: .5 }; expect(run('songHeard', vc({}, true), a).ok).toBe(true); expect(run('songHeard', vc({}, true, c => { c.p.cover = new Set([0, 1]); }), a).msg).toContain('25%'); expect(run('songHeard', vc({}, true), { ...a, with: ['other'] }).ok).toBe(false); expect(run('songHeard', vc({}, true, c => { c.p.peak.M = 1.5; }), { ...a, safe: true }).msg).toContain('割れて'); });
  it('チョップ: この歌から作った素材だけを数え、低い鍵盤・少ない数・裏拍の不足を教える', () => {
    const made = (preset: string | null, n = 4) => ctx((c: any) => { c.vars.clip = 'A'; c.ui.slicerSession = 's'; c.slice = { id: 's', media_id: 'mr', count: n, preset, slices: Array.from({ length: n }, () => ({ enabled: true })) }; c.p.api.push(api('/clips/A/vocal/render', {}, { id: 'j' }), api('/jobs/j', undefined, { id: 'j', status: 'done', result: { media_id: 'mr' } })); }), x = made(null);
    expect(run('voiceSliced', x).ok).toBe(true); expect(x.vars).toMatchObject({ voiceMedia: 'mr', session: 's' }); const other = made(null); (other as any).slice.media_id = 'zz'; expect(run('voiceSliced', other).msg).toContain('別の素材'); const c4 = { preset: 'Vocal Syllables', n: 3 }; expect(run('chopped', x, c4).ok).toBe(false); for (const [n, ok] of [[4, true], [2, false]] as const) { const y = made('Vocal Syllables', n); run('voiceSliced', y); expect(run('chopped', y, c4).ok).toBe(ok); }
    const keys = (from: number, n = 4, notes: any = {}) => ctx((c: any) => { c.vars.voiceMedia = 'mr'; c.doc.samplers.S = { params: {}, zones: Object.fromEntries(Array.from({ length: n }, (_, i) => ['z' + i, { media_id: 'mr', key_low: from + i, key_high: from + i }])) }; c.doc.tracks.K = track({ type: 'sampler', sampler_id: 'S' }); c.doc.clips.N = { type: 'midi', track_id: 'K', start: 0, notes }; }), a = { n: 3, from: 60 };
    const k = keys(60); expect(run('chopsMapped', k, a).ok).toBe(true); expect(k.vars.chops).toBe('K'); expect(run('chopsMapped', keys(36), a).msg).toContain('C4'); expect(run('chopsMapped', keys(60, 2), a).ok).toBe(false);
    for (const p of [60, 61, 90]) k.p.live.push(live('K', p)); expect(run('chopsPlayed', k, { n: 3 }).ok).toBe(false); k.p.live.push(live('K', 62)); expect(run('chopsPlayed', k, { n: 3 }).ok).toBe(true);
    const roll = (l: [number, number][]) => { const c = keys(60, 4, Object.fromEntries(l.map(([pitch, start], i) => ['n' + i, { pitch, start, duration: 200 }]))); run('chopsMapped', c, a); run('chopClip', c); return c; }, on: [number, number][] = [[60, 0], [61, 960], [62, 1920], [60, 2880]]; expect(run('chopNotes', roll(on), { n: 4 }).ok).toBe(true); expect(run('chopNotes', roll(on.map(([, s]) => [90, s])), { n: 4 }).ok).toBe(false); expect(run('chopNotes', roll([...on, [60, 240], [60, 720]]), { n: 6, offbeat: 2 }).msg).toContain('0個'); expect(run('chopNotes', roll([...on, [60, 480], [61, 1440]]), { n: 6, offbeat: 2 }).ok).toBe(true);
  });
  it('お手本の値は、その手順の判定に合格する(聴く部分を除く)', () => { for (const l of V) for (const s of l.steps) { if (s.act?.fn !== 'vfx' || !['fx', 'tuneKey'].includes(s.check.fn) || s.act.args!.knob) continue; const { heard: _h, ...a } = s.check.args!, prev = l.steps.slice(0, l.steps.indexOf(s)).filter(x => x.act?.args?.type === s.act!.args!.type).map(x => x.act!.args!.params ?? {}); expect(run(s.check.fn, vc({ f: fx(s.act.args!.type, Object.assign({}, ...prev, s.act.args!.params)) }), a), `${l.id}/${s.id}`).toMatchObject({ ok: true }); } });
});
