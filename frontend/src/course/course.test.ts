import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { const m = new Map<string, string>(); (globalThis as any).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }; Object.assign(globalThis, { window: globalThis, addEventListener: () => {} });
  m.set('waveforge-course', JSON.stringify({ active: '03', runs: { '02': { lesson: '02', phase: 4, projectId: 'p2' }, '03': { lesson: '03', version: 1, projectId: 'p3', phase: 3, refs: {}, heard: { '3:own': 2 }, predict: 1, marks: { half: 'self' }, choice: null, tried: [], vars: {}, base: {}, slots: {}, carry: {}, notes: [], inherited: [], origin: 'song' } }, results: { '02': { version: 1, status: 'self', choice: 'more', tried: [], at: 1 } }, opts: { octave: true } })); });
import type { Note, Project } from '@engine';
import { layerOf, TASK, tile, toggleBass, toggleStep, variants } from './acts.ts';
import { buildAudition, compensate, instrumentOf, MASTER, mix } from './audition.ts';
import { CHECKS, gaps, steps, type Ctx } from './checks.ts';
import { BAR, COURSE, PAD } from './data.ts';
import { advise } from './hints.ts';
import { LESSONS, lessonOf, POINTS } from './lessons.ts';
import { notesOf } from './score.ts';
import * as C from './store.ts';
import { accidental, bassOf, beatOf, chordOf, diatonic, inversion, move, nameOf, nearest, tapAt } from './theory.ts';
import { voicing } from './tools.tsx';

/** コマンドを当てる最小の文書(ノートの追加・削除・変更だけ)。本物の適用はサーバー側のテストで確かめる */
export function project(layer: Record<string, Note[] | null>, bars = 8, bpm = 96): Ctx {
  const refs: Record<string, string> = { master: 'm' }, d: any = { tracks: { m: { type: 'master', name: 'Master' } }, clips: {}, samplers: {}, tempo_map: [{ tick: 0, bpm }] };
  for (const [k, ns] of Object.entries(layer)) { refs[k] = 't-' + k; refs[k + '_clip'] = 'c-' + k; d.tracks['t-' + k] = { type: 'instrument', name: k, color: '#fff', effects: {}, sends: {}, automation: {}, output: 'm', ...instrumentOf(k, {}) }; d.clips['c-' + k] = { type: 'midi', track_id: 't-' + k, name: k, start: 0, length: bars * BAR, notes: Object.fromEntries((ns ?? []).map((n, i) => ['n' + i, n])), cc: {}, muted: false }; }
  return { doc: d as Project, refs, vars: {} };
}
let seq = 0;
export function run(c: Ctx, cmds: any[]): Ctx { const d: any = structuredClone(c.doc); for (const { type, parameters: p } of cmds) { const ns = d.clips[p.clip_id]?.notes; if (type === 'delete_notes') for (const i of p.note_ids) delete ns[i]; else if (type === 'add_notes') for (const n of p.notes) ns['x' + seq++] = n; else if (type === 'update_notes') for (const { id, ...o } of p.notes) Object.assign(ns[id], o); else if (type === 'set_tempo') d.tempo_map[0].bpm = p.bpm; else if (type === 'set_instrument_params') Object.assign(d.tracks[p.track_id].instrument.params, p.params); else throw new Error(type); } return { ...c, doc: d }; }
const P = (k: string) => COURSE.parts[k].notes;
/** その回の初期状態 */
const init = (id: string) => { const l = COURSE.lessons[id]; return project(Object.fromEntries(Object.entries(l.tracks).map(([k, p]) => [k, p ? P(p) : null])), l.bars, l.bpm ?? 96); };

describe('拍の変換', () => {
  it('960 ticksで1拍、4拍で1小節', () => { expect(BAR).toBe(960 * 4); expect(beatOf(0)).toEqual({ bar: 1, beat: 1, step: 0, off: false }); expect(beatOf(BAR + 480)).toMatchObject({ bar: 2, beat: 1, step: 1, off: true }); expect(beatOf(BAR - 1)).toMatchObject({ bar: 1, beat: 4, step: 7 }); });
  it('タップのずれを、テンポに合わせてミリ秒で返す', () => { expect(tapAt(960, 96)).toMatchObject({ beat: 2, ms: 0 }); expect(tapAt(960 + 96, 96).ms).toBeCloseTo(62.5); expect(tapAt(960 - 96, 60).ms).toBeCloseTo(-100); expect(tapAt(BAR - 100, 96)).toMatchObject({ beat: 1, index: 4 }); });
});
describe('コードと音名', () => {
  it('根音と最低音を分ける', () => { const f = chordOf([60, 65, 69])!; expect(f).toMatchObject({ name: 'F/C', root: 5, low: 60 }); expect(nameOf(f.root)).toBe('ファ'); expect(chordOf([65, 69, 72])).toMatchObject({ name: 'F', root: 5 }); expect(chordOf([60, 63, 67])?.name).toBe('Cm'); expect(chordOf([60, 61, 62])).toBeNull(); expect(chordOf([])).toBeNull(); });
  it('転回形', () => { expect([[60, 64, 67], [64, 67, 72], [55, 60, 64]].map(inversion)).toEqual([0, 1, 2]); expect(inversion([1, 2])).toBe(-1); expect(voicing('F', 2, [60, 64, 67])).toEqual([60, 65, 69]); expect(voicing('F', 0, [60, 64, 67])).toEqual([65, 69, 72]); expect(voicing('G', 1, [60, 65, 69])).toEqual([59, 62, 67]); });
  it('近い置き方は、基本形のままより動かない', () => { expect(nearest([60, 64, 67], 'F')).toEqual([60, 65, 69]); expect(move([60, 64, 67], [60, 65, 69])).toBe(3); expect(move([60, 64, 67], [65, 69, 72])).toBe(15); });
  it('音名の切り替えと譜面の位置', () => { expect(nameOf(61, { doremi: false, octave: true })).toBe('C♯4'); expect(nameOf(63)).toBe('ミ♭'); expect(diatonic(60)).toBe(28); expect(diatonic(66)).toBe(31); expect(accidental(66)).toBe('sharp'); expect(accidental(63)).toBe('flat'); expect([0, 5, 7, 9].map(bassOf)).toEqual([36, 41, 43, 33]); });
});
describe('教材データ', () => {
  it('8小節の3声部が、底本で読んだ長さと位置で並ぶ', () => {
    const lows = [60, 60, 59, 60, 60, 60, 59, 59]; expect(COURSE.score).toHaveLength(8 * 16); for (let b = 0; b < 8; b++) { const at = (v: string) => COURSE.score.filter(n => n.voice === v && n.start >= b * BAR && n.start < (b + 1) * BAR).map(n => [n.start - b * BAR, n.duration]); expect(at('bass')).toEqual([[0, 1920], [1920, 1920]]); expect(at('tenor')).toEqual([[240, 1680], [2160, 1680]]); expect(at('upper').map(x => x[0])).toEqual([480, 720, 960, 1200, 1440, 1680, 2400, 2640, 2880, 3120, 3360, 3600]); expect(COURSE.harmony[b].low).toBe(lows[b]);
      const bar = COURSE.score.filter(n => n.start >= b * BAR && n.start < (b + 1) * BAR); expect(Math.min(...bar.map(n => n.pitch))).toBe(lows[b]); expect(new Set(bar.map(n => n.pitch % 12))).toEqual(new Set(COURSE.harmony[b].tones)); } });
  it('本文が指す版・課題・お手本が全て存在する', () => {
    expect(LESSONS.filter(l => !l.free)).toHaveLength(12); for (const l of LESSONS) { const L = COURSE.lessons[l.id], ids = [...L.takes.map(t => t.id), 'own']; expect(L, l.id).toBeTruthy(); for (const t of [...l.listen.takes, ...l.again.takes]) expect(ids, l.id).toContain(t); expect(l.explain.length && l.answer.length && l.learned.length && l.keep.options.length).toBeGreaterThan(0); expect(l.minutes).toBeGreaterThanOrEqual(5); expect(l.minutes).toBeLessThanOrEqual(10); for (const c of l.predict.choices) expect(c.why.length).toBeGreaterThan(5); for (const t of l.change.tasks) { expect(t.hint.length).toBeGreaterThan(5); expect(CHECKS[t.check[0]], t.id).toBeTruthy(); if (t.model) expect(TASK[t.model[0]], t.id).toBeTruthy(); } for (const t of L.takes) for (const p of t.parts) expect(COURSE.parts[p], p).toBeTruthy(); }
    for (const t of COURSE.lessons['12'].takes) expect(POINTS[t.id]).toBeTruthy(); });
  it('最初の試聴は、同じピアノに足していくだけ', () => { const t = Object.fromEntries(COURSE.lessons['12'].takes.map(x => [x.id, x.parts])); expect(new Set(Object.values(t).map(p => p.find(x => COURSE.parts[x].track === 'piano'))).size).toBe(1); expect(t.piano).toHaveLength(1); expect(t.drums).toHaveLength(2); expect(t.bass).toHaveLength(3); expect(t.rock).toHaveLength(4); });
});
describe('判定とお手本', () => {
  it('始めは未達成で、お手本を順に入れると全て達成する', () => {
    for (const l of LESSONS) { let c = init(l.id); for (const t of l.change.tasks) { if (!t.model) continue; if (!(l.id === '12')) expect(CHECKS[t.check[0]](c, t.check[1] ?? {}).ok, `${l.id}/${t.id} の始め`).toBe(false); c = run(c, TASK[t.model[0]](c, t.model[1]).cmds); expect(CHECKS[t.check[0]](c, t.check[1] ?? {}), `${l.id}/${t.id}`).toMatchObject({ ok: true }); } } });
  it('ドラムのマスを置く・強さを変える・消す', () => { let c = init('02'); const hit = (v = 110) => { c = run(c, toggleStep(c.doc, c.refs, PAD.kick, 4, [0], v, 8).cmds); return notesOf(c.doc, c.refs.drums); }; expect(hit()).toMatchObject([{ pitch: 36, start: 1920, velocity: 110 }]); expect(hit(46)).toMatchObject([{ velocity: 46 }]); expect(hit(46)).toEqual([]); });
  it('違う所を言葉で返す', () => { const c = init('02'), r = CHECKS.drum(run(c, toggleStep(c.doc, c.refs, PAD.kick, 1, [0], 110, 8).cmds), { pitch: 36, at: [0, 4] }); expect(r.ok).toBe(false); expect(r.msg).toContain('1裏'); expect(r.msg).toContain('1・3'); });
  it('ベースは4小節まとめて、コードごとの根音になる。前の音は重ならない', () => { let c = init('07'); c = run(c, toggleBass(c, 'bass', 0, [0, 1, 2, 3], 'root', 0).cmds); expect(notesOf(c.doc, c.refs.bass).map(n => n.pitch)).toEqual([36, 41, 43, 36]); expect(CHECKS.roots(c, {}).ok).toBe(true); c = run(c, toggleBass(c, 'bass', 4, [3], 'fifth', 0).cmds); expect(CHECKS.color(c, {}).ok).toBe(true); const l = notesOf(c.doc, c.refs.bass).filter(n => n.start >= 3 * BAR); expect(l.map(n => [n.pitch, n.duration])).toEqual([[36, 1920], [43, 1920]]); });
  it('バッハの2・3小節目では、根音と最低音が違う', () => { let c = init('09'); c = run(c, toggleBass(c, 'bass', 0, [0, 1, 2, 3], 'root', 1440).cmds); const r = CHECKS.lows(c, {}); expect(r).toMatchObject({ ok: false }); expect(r.msg).toContain('2小節目'); c = init('09'); c = run(c, toggleBass(c, 'bass', 0, [0, 1, 2, 3], 'low', 1440).cmds); expect(CHECKS.lows(c, {}).ok).toBe(true); expect(notesOf(c.doc, c.refs.bass).map(n => n.pitch % 12)).toEqual([0, 0, 11, 0]); });
  it('音を消した途中の状態を、休符ができたことにしない', () => { let c = init('08'); c = run(c, toggleBass(c, 'bass', 4, [0, 1, 2, 3], 'root', 1440).cmds); expect(CHECKS.rest(c, {}).ok).toBe(false); c = run(c, toggleBass(c, 'bass', 5, [0, 1, 2, 3], 'root', 1440).cmds); expect(CHECKS.reply(c, {}).ok).toBe(true); expect(CHECKS.rest(c, {}).ok).toBe(false); });
  it('休みの場所', () => { expect(gaps([{ pitch: 36, start: 0, duration: 480, velocity: 1 }, { pitch: 36, start: 1920, duration: 1920, velocity: 1 }], 1)).toEqual([[480, 1920]]); expect(gaps([{ pitch: 36, start: 0, duration: BAR, velocity: 1 }], 1)).toEqual([]); });
  it('盛り上げ方の2版は、元の演奏を変えずに作る', () => { const c = init('11'), l = layerOf(c.doc, c.refs), keep = structuredClone(l), more = variants.more(l), drop = variants.drop(l); expect(l).toEqual(keep); expect(more.drums.length).toBeGreaterThan(l.drums.length); expect(more.riff.length).toBeGreaterThan(0); expect(drop.drums.length).toBeLessThan(l.drums.length); expect(steps(drop.drums, PAD.snare, 3)).not.toContain(2); expect(drop.piano).toEqual(l.piano); });
});
describe('ヒント', () => {
  it('一つの観察と一つの変更。ずっと伸びたベースなら、2小節目のキックの前に休みを入れる', () => { const long: Note[] = tile([{ pitch: 36, start: 0, duration: BAR, velocity: 100 }], 8), c = project({ piano: P('bach'), drums: P('drums8'), bass: long }), a = advise(c, 8); expect(a.see).toContain('8小節ずっと伸びています'); expect(a.try).toContain('2小節目'); const after = run(c, a.act!().cmds); expect(gaps(notesOf(after.doc, after.refs.bass), 8)).toHaveLength(1); expect(gaps(notesOf(after.doc, after.refs.bass), 8)[0][0]).toBeGreaterThan(BAR); });
  it('空のドラムには最初の一音を勧め、どの回でも何か返す', () => { expect(advise(init('02'), 1).try).toContain('1拍目'); for (const l of LESSONS) { const a = advise(init(l.id), Math.min(8, COURSE.lessons[l.id].bars)); expect(a.see && a.try).toBeTruthy(); } });
});
describe('試聴用の文書', () => {
  const c = init('12'), own = { doc: c.doc, refs: c.refs, name: '自分の演奏' }, o = { takes: COURSE.lessons['12'].takes, own, bars: 8, bpm: 96, loop: true, real: {}, up: false }, a = buildAudition(o), heard = (d: Project) => Object.entries(d.tracks).filter(([i, t]) => !t.mute && i !== MASTER).map(([i]) => i).sort();
  it('版ごとに、意図したパートだけが鳴る', () => { const d = (x: string, y: string) => heard(mix(a, x)).filter(i => !heard(mix(a, y)).includes(i)); expect(heard(mix(a, 'piano'))).toEqual(['s:bach']); expect(d('drums', 'piano')).toEqual(['s:drums8']); expect(d('bass', 'drums')).toHaveLength(1); expect(heard(mix(a, 'rock'))).toHaveLength(4); expect(heard(mix(a, 'own')).every(i => i.startsWith('own:'))).toBe(true); });
  it('切り替えは同じクリップを使い回し、編集中の文書には触れない', () => { const before = JSON.stringify(c.doc), x = mix(a, 'piano'), y = mix(a, 'rock', -3, { drums: true }); expect(x.clips).toBe(y.clips); expect(y.tracks[MASTER].volume_db).toBe(-3); expect(heard(y)).not.toContain('s:drums_dev'); expect(heard(mix(a, 'rock', 0, {}, { bass: true }))).toHaveLength(1); expect(JSON.stringify(c.doc)).toBe(before); });
  it('1オクターブ上の試聴は、ベースだけを写しの中で上げる', () => { const u = buildAudition({ ...o, up: true }), p = (d: Project, i: string) => (Object.values(d.clips).find(x => x.track_id === i) as any).notes.n0.pitch; const b = a.takes.find(t => t.id === 'bass')!.tracks.find(t => t.ref === 'bass')!.id; expect(p(u.doc, b)).toBe(p(a.doc, b) + 12); expect(p(u.doc, 's:bach')).toBe(p(a.doc, 's:bach')); });
  it('割れない範囲で小さい版を上げ、一番大きい版は超えない。測れない版は触らない', () => { const L = (lufs: number, peak: number) => ({ lufs, peak }); expect(compensate({ a: L(-20, -8), b: L(-17.5, -4) })).toEqual({ a: 2.5, b: 0 }); expect(compensate({ kick: L(-26, -13), hat: L(-41, -17) })).toEqual({ kick: -3, hat: 12 }); expect(compensate({ a: L(-20, -1), b: L(-15, -1), c: L(NaN, 0) })).toEqual({ a: 0, b: -5, c: 0 }); });
});
describe('進み具合', () => {
  it('保存した段階・予想・印が、読み込み直しても戻る', () => { const r = C.run()!; expect(r).toMatchObject({ lesson: '03', phase: 3, predict: 1, marks: { half: 'self' }, origin: 'song' }); expect(C.useCourse.getState()).toMatchObject({ open: null, opts: { doremi: true, octave: true, real: {} } }); expect(C.sources('07')).toEqual({ '02': 'p2', '03': 'p3' }); });
  it('聴いていない版・選んでいない問いが残っていれば進めない', () => { const r = C.run()!; expect(C.remaining(r, 3)).toContain('8ビート'); expect(C.remaining({ ...r, heard: { '3:own': 2, '3:beat': 2 } }, 3)).toBe(''); expect(C.remaining({ ...r, predict: null }, 1)).toBeTruthy(); expect(C.remaining(r, 2)).toBe(''); expect(C.remaining(r, 4)).toBeTruthy(); expect(lessonOf('11').change.tasks.find(t => t.optional)?.id).toBe('riff'); });
  it('更新は保存され、完了は選択と試した変更だけを記録する', () => { C.update({ phase: 4, choice: 'half', tried: ['ドラムを置く'] }); expect(JSON.parse(localStorage.getItem(C.KEY)!).runs['03'].phase).toBe(4); C.useCourse.setState({ page: 'lesson' }); C.next(); expect(C.useCourse.getState().results['03']).toMatchObject({ status: 'self', choice: 'half', tried: ['ドラムを置く'] }); expect(C.useCourse.getState().results['03']).not.toHaveProperty('score'); });
});
