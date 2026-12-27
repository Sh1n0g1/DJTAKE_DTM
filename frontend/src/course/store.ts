/** 音楽制作講座の進み具合と、練習プロジェクトの切り替え。編集は exec() だけを通し、試聴は audio.audition() だけを通す。 */
import type { Project } from '@engine';
import { create } from 'zustand';
import { api, raw, waitJob, download } from '../api/client.ts';
import { audio } from '../audio/engine.ts';
import { t as L } from '../i18n.ts';
import { recorder } from '../shell/recorder.ts';
import { cmd, doc, exec, newProject, openProject, useProject, type Command } from '../stores/project.ts';
import { fail, setUI, toast } from '../stores/ui.ts';
import * as T from '../tutorial/store.ts';
import { cadence, cadenceClips, layerOf, setLayer, TASK, variants, type Act } from './acts.ts';
import { buildAudition, mix, type Audition } from './audition.ts';
import { CHECKS, type Ctx, type Result } from './checks.ts';
import { BAR, COURSE, type Layer } from './data.ts';
import { loudness } from './loud.ts';
import { lessonOf, LESSONS, type Task } from './lessons.ts';
import { endBar } from './score.ts';

export const VERSION = 1, KEY = 'waveforge-course';
export type Mark = 'self' | 'model' | 'skip';
export interface Run {
  lesson: string; version: number; projectId: string; refs: Record<string, string>; phase: number; done: boolean;
  /** 聴いた時間(秒)。キーは「段階:版」 */
  heard: Record<string, number>; predict: number | null; marks: Record<string, Mark>; choice: string | null; tried: string[]; vars: Record<string, any>;
  base: Layer; slots: Record<string, Layer>; carry: Layer; notes: string[]; inherited: string[]; origin: string | null; startedAt: number;
}
export interface Outcome { version: number; status: 'self' | 'assisted'; choice: string | null; tried: string[]; at: number }
interface Saved { active: string | null; runs: Record<string, Run>; results: Record<string, Outcome>; opts: { real: Record<string, boolean>; doremi: boolean; octave: boolean } }
interface State extends Saved {
  /** full=講座の画面、mini=DAWを操作中、null=閉じている */
  open: null | 'full' | 'mini'; page: 'home' | 'lesson'; busy: string | null; take: string; speed: number; loop: boolean; up: boolean; mute: Record<string, boolean>; solo: Record<string, boolean>; gains: Record<string, number>; aud: Audition | null; latest: { doc: Project; refs: Record<string, string>; lesson: string } | null;
}
const empty = (): Saved => ({ active: null, runs: {}, results: {}, opts: { real: {}, doremi: true, octave: false } });
const read = (): Saved => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return { ...empty(), ...s, opts: { ...empty().opts, ...s.opts } }; } catch { return empty(); } };
export const useCourse = create<State>(() => ({ ...read(), open: null, page: 'home', busy: null, take: 'piano', speed: 1, loop: true, up: false, mute: {}, solo: {}, gains: {}, aud: null, latest: null }));
const S = useCourse.getState, set = (p: Partial<State>) => useCourse.setState(p);
const save = (p: Partial<State>) => { set(p); const { active, runs, results, opts } = S(); localStorage.setItem(KEY, JSON.stringify({ active, runs, results, opts })); };
export const run = (): Run | null => { const s = S(); return s.active ? s.runs[s.active] ?? null : null; };
export const update = (p: Partial<Run>) => { const r = run(); if (r) save({ runs: { ...S().runs, [r.lesson]: { ...r, ...p } } }); };
export const setVar = (k: string, v: unknown) => { const r = run(); if (r) update({ vars: { ...r.vars, [k]: v } }); };
/** 講座の練習プロジェクトを開いているか */
export const here = () => { const r = run(); return !!r && S().page === 'lesson' && useProject.getState().id === r.projectId && !!doc(); };
export const ctx = (): Ctx => { const r = run()!; return { doc: doc(), refs: r.refs, vars: r.vars }; };
/** 練習に必要なトラックのうち、DAWの操作で消えたもの */
export const lost = (r: Run, d: Project) => Object.keys(COURSE.lessons[r.lesson].tracks).filter(k => !d.tracks[r.refs[k]]);
async function begin(busy: string, f: () => Promise<unknown>) { if (S().busy) return; set({ busy }); try { await f(); } catch (e) { fail(e); } finally { set({ busy: null }); } }

// ---- 試聴 ----
const HOME = '12';
/** いま鳴らす文書を作り直す。再生中でも位置は動かない */
export function rebuild() {
  const s = S(); if (s.open !== 'full') return; const r = run(), inLesson = s.page === 'lesson', L0 = COURSE.lessons[inLesson && r ? r.lesson : HOME];
  if (inLesson && !here()) return; const own = inLesson ? { doc: doc(), refs: r!.refs, name: Number(r!.lesson) >= 9 ? '自分の演奏' : '自分の版' } : s.latest ? { doc: s.latest.doc, refs: s.latest.refs, name: '自分の演奏' } : null;
  const layers = inLesson ? [...(Object.values(r!.base).some(x => x.length) ? [{ id: 'before', name: '始めの状態', notes: r!.base }] : []), ...Object.entries(r!.slots).map(([id, notes]) => ({ id: 'slot-' + id, name: id === 'more' ? '増やす版' : '減らす版', notes }))] : [];
  const bpm = (inLesson ? own!.doc.tempo_map[0].bpm : COURSE.bpm) * s.speed, bars = own && inLesson ? endBar(own.doc, L0.bars) : L0.bars;
  const aud = buildAudition({ takes: L0.takes, own, layers, bars, bpm, loop: s.loop, real: s.opts.real, up: s.up }), take = aud.takes.some(x => x.id === s.take) ? s.take : aud.takes[0].id; set({ aud, take }); apply(); measure();
}
const apply = () => { const s = S(); if (s.aud && s.open === 'full') audio.audition(mix(s.aud, s.take, s.gains[s.take] ?? 0, s.mute, s.solo)); };
/** 版ごとの大きさを裏で測り、割れない範囲でそろえる。編集値には書かない */
let ticket = 0, timer = 0;
function measure() { clearTimeout(timer); const my = ++ticket; timer = window.setTimeout(() => { const a = S().aud; if (a) void loudness(a, S().opts.real).then(g => { if (my === ticket && S().aud === a) { set({ gains: g }); apply(); } }).catch(() => { /* 測れない時は補正しない */ }); }, 500); }
export const choose = (take: string) => { set({ take }); apply(); };
export const toggleMix = (k: 'mute' | 'solo', ref: string) => { set({ [k]: { ...S()[k], [ref]: !S()[k][ref] } }); apply(); };
export const setPlay = (p: Partial<Pick<State, 'speed' | 'loop' | 'up'>>) => { set(p); rebuild(); };
export const setOpts = (p: Partial<Saved['opts']>) => { save({ opts: { ...S().opts, ...p } }); rebuild(); };
const len = () => S().aud?.doc.loop.end ?? BAR;
export const play = async (from?: number) => { const at = audio.tick(); await audio.play(from ?? (at >= len() - 1 ? 0 : at)); };
export const toggle = () => audio.playing ? audio.stop() : void play().catch(fail);
useProject.subscribe((s, p) => { if (s.doc !== p.doc && S().open === 'full') rebuild(); });
/** 聴いた時間を数え、ループを切った時は余韻の後で止める */
let last = 0;
setInterval(() => { const now = performance.now(), dt = Math.min(1, (now - last) / 1000); last = now; const s = S(), r = run(); if (s.open !== 'full' || !audio.playing) return; if (!s.loop && audio.tick() > len() + BAR / 2) audio.stop(); if (s.page !== 'lesson' || !r) return; const k = `${r.phase}:${s.take}`, h = r.heard[k] ?? 0; if (h < 3) update({ heard: { ...r.heard, [k]: h + dt } }); }, 200);
export const HEARD = 1.5;
export const heard = (r: Run, phase: number, take: string) => (r.heard[`${phase}:${take}`] ?? 0) >= HEARD;

// ---- 進み方 ----
export const check = (t: Task): Result => CHECKS[t.check[0]](ctx(), t.check[1] ?? {});
/** その段階を終えるために残っていること。空なら次へ進める */
export function remaining(r: Run, phase: number): string {
  const l = lessonOf(r.lesson), names = COURSE.lessons[r.lesson].takes, nm = (i: string) => i === 'own' ? '自分の版' : names.find(x => x.id === i)?.name ?? i;
  if (phase === 0 || phase === 3) { const a = (phase ? l.again : l.listen).takes.filter(i => !heard(r, phase, i)); return a.length ? `まだ聴いていない版: ${a.map(nm).join('、')}` : ''; }
  if (phase === 1) return r.predict === null ? '予想を一つ選びましょう' : '';
  if (phase === 2) { const a = l.change.tasks.filter(t => !t.optional && !r.marks[t.id]); return a.length ? `残りの課題: ${a.length}つ` : ''; }
  return r.choice === null ? '選択を一つ残しましょう' : '';
}
/** 条件を満たした課題に印を付ける。一度できた課題は、後で形を変えても消えない */
export function latch() { const r = run(); if (!r || !here() || r.phase !== 2 || lost(r, doc()).length) return; const m = { ...r.marks }; let n = 0; for (const t of lessonOf(r.lesson).change.tasks) if (!m[t.id] && check(t).ok) { m[t.id] = applied.has(t.id) ? 'model' : 'self'; n++; } if (n) update({ marks: m }); }
const applied = new Set<string>();
const enter = (phase: number) => { const l = lessonOf(run()!.lesson); update({ phase }); set({ mute: {}, solo: {}, take: phase === 0 ? l.listen.takes[0] : phase === 3 ? l.again.takes[0] : phase === 1 ? S().take : 'own', ...(run()!.lesson === '05' && (phase === 0 || phase === 3) ? { loop: false } : phase === 2 ? { loop: true } : {}) }); rebuild(); latch(); };
export const go = (phase: number) => { const r = run(); if (r) enter(Math.max(0, Math.min(4, phase))); };
export function next(skip = false) {
  const r = run(); if (!r || !skip && remaining(r, r.phase)) return; if (skip) { const m = { ...r.marks, ['phase' + r.phase]: 'skip' as Mark }; update({ marks: m }); } if (r.phase < 4) return enter(r.phase + 1);
  audio.stop(); const n = run()!, status = Object.values(n.marks).every(m => m === 'self') ? 'self' : 'assisted'; update({ done: true }); save({ results: { ...S().results, [n.lesson]: { version: n.version, status, choice: n.choice, tried: n.tried, at: Date.now() } } });
}

// ---- 編集(どれも1回のUndoで戻る) ----
/** 触っている音が聴こえるよう、自分の版に切り替える */
export const toOwn = () => { if (S().take !== 'own' && S().aud?.takes.some(x => x.id === 'own')) choose('own'); };
export async function act(a: Act | null, tried?: string) { if (!a || !a.cmds.length || !here()) return; toOwn(); const pid = run()!.projectId, r = await exec(a.cmds as Command[], `講座: ${a.label}`); if (r && run()?.projectId === pid) { const x = tried ?? a.label, t = run()!.tried; if (t.at(-1) !== x) update({ tried: [...t.filter(y => y !== x), x].slice(-12) }); latch(); } }
export async function applyModel(t: Task) { if (!t.model) return; applied.add(t.id); await act(TASK[t.model[0]](ctx(), t.model[1]), 'お手本を適用'); const r = run(); if (r?.marks[t.id] === 'self') update({ marks: { ...r.marks, [t.id]: 'model' } }); applied.delete(t.id); set({ take: 'own' }); apply(); }
export async function option(id: string, a?: [string, any]) {
  const r = run()!; if (a?.[0] === 'slot') { if (!r.slots[a[1]]) { toast(L('先に「この版を作る」を押して、聴いてから選びましょう')); return; } await act(setLayer(doc(), r.refs, r.slots[a[1]], '選んだ版にする')); } else if (a) await act(TASK[a[0]](ctx(), a[1]), '選んだ形にする');
  update({ choice: id }); set({ take: 'own' }); apply();
}
/** 2通りの盛り上げ方を、いまの演奏から作って残す。練習プロジェクトは変えない */
export function makeSlot(k: 'more' | 'drop') { const r = run()!; update({ slots: { ...r.slots, [k]: variants[k](layerOf(doc(), r.refs)) } }); rebuild(); choose('slot-' + k); }
export const setEnding = (on: boolean) => { const r = run()!, d = doc(), ids = cadenceClips(d); return act(on ? ids.length ? null : { cmds: cadence(d, r.refs), label: '終止部を付ける' } : ids.length ? { cmds: [cmd('delete_clips', { clip_ids: ids })], label: '終止部を外す' } : null); };
export const hasEnding = (d: Project) => cadenceClips(d).length > 0;
/** 普通のプロジェクトとして残す。練習はそのまま続けられる */
export const saveOwn = (name: string) => begin('自分の曲として保存しています', async () => { const x = await api.post(`/projects/${run()!.projectId}/duplicate`, { name: name.trim() || 'バッハのロックアレンジ' }); setVar('saved', { id: x.id, name: x.name }); latch(); toast(L('「{n}」として保存しました。「ファイル」→「プロジェクトを開く…」から開けます', { n: x.name }), 'ok'); });
export const exportWav = () => begin('WAVを書き出しています', async () => {
  const r = run()!, bars = hasEnding(doc()) ? 9 : 8, j = await api.post(`/projects/${r.projectId}/render`, { format: 'wav24', range: 'custom', start_tick: 0, end_tick: bars * BAR, include_tail: bars === 9 }), x = await waitJob(j.id); const sec = (bars * 4 * 60) / doc().tempo_map[0].bpm;
  setVar('wav', { url: x.url, filename: x.filename, bars, sec: x.duration_sec ?? sec }); latch(); download(x.url, x.filename);
});

// ---- 開始・中断・再開 ----
export const exists = async (id: string) => { try { await raw('GET', `/projects/${id}`); return true; } catch { return false; } };
export const ORDER = LESSONS.filter(l => !l.free).map(l => l.id);
/** 前の回のうち、編集が残っているもの(引き継ぎの元) */
export const sources = (lesson: string) => Object.fromEntries(ORDER.filter(k => k < lesson && S().runs[k] && S().runs[k].phase >= 2).map(k => [k, S().runs[k].projectId]));
const quit = () => { audio.stop(); audio.stopPreview(); };
export async function home(origin: string | null) { if (origin && await exists(origin)) return openProject(origin); const p = (await api.get('/projects')).projects.find((x: any) => !x.practice); if (p) await openProject(p.id); else await newProject({ name: '新規プロジェクト' }); }
/** 最初の画面の「自分の演奏」。一番新しい編曲(第12→10回)を読むだけで、開きはしない */
async function loadLatest() { for (const k of ['12', '11', '10']) { const r = S().runs[k]; if (!r || r.phase < 2) continue; try { const x = await api.get(`/projects/${r.projectId}`); set({ latest: { doc: x.document, refs: r.refs, lesson: k } }); return; } catch { /* 消えていたら一つ前の回を見る */ } } set({ latest: null }); }
export const openCourse = () => begin('講座を準備しています', async () => {
  if (recorder.state !== 'idle') await recorder.stop(); if (T.run()) await T.leave(true); quit(); setUI({ dialog: null, slicerSession: null }); await loadLatest(); const r = run();
  if (r && await exists(r.projectId)) { if (useProject.getState().id !== r.projectId) await openProject(r.projectId); set({ open: 'full', page: 'lesson' }); go(r.phase); return; }
  save({ active: null }); set({ open: 'full', page: 'home', take: 'piano', speed: 1, loop: true, up: false, mute: {}, solo: {} }); rebuild(); audio.seek(0);
});
/** 一覧へ。練習は残したまま、元の曲に戻しておく */
export const toHome = () => begin('一覧に戻っています', async () => { quit(); const r = run(); if (r && useProject.getState().id === r.projectId) await home(r.origin); save({ active: null }); await loadLatest(); set({ page: 'home', take: 'piano', speed: 1, loop: true, up: false, mute: {}, solo: {} }); rebuild(); audio.seek(0); });
export const start = (lesson: string, how: 'resume' | 'carry' | 'fresh') => begin('練習プロジェクトを準備しています', async () => {
  const old = S().runs[lesson], cur = run(), here0 = useProject.getState(), origin = cur?.origin ?? (here0.practice ? null : here0.id); if (T.run()) await T.leave(true); quit();
  if (how === 'resume' && old && old.version === VERSION && await exists(old.projectId)) { await openProject(old.projectId); save({ active: lesson, runs: { ...S().runs, [lesson]: { ...old, origin, ...(old.done ? { done: false, phase: 0 } : {}) } } }); }
  else {
    const carry: Record<string, string> = {}; if (how !== 'fresh') for (const [k, i] of Object.entries(sources(lesson))) if (await exists(i)) carry[k] = i;
    const x = await api.post('/tutorial/course', { lesson, version: VERSION, carry, real: S().opts.real }); await openProject(x.id);
    save({ active: lesson, runs: { ...S().runs, [lesson]: { lesson, version: VERSION, projectId: x.id, refs: x.refs, phase: 0, done: false, heard: {}, predict: null, marks: {}, choice: null, tried: [], vars: {}, base: layerOf(doc(), x.refs), slots: {}, carry: x.carry, notes: x.notes, inherited: x.inherited, origin, startedAt: Date.now() } } });
    if (old) await api.del(`/projects/${old.projectId}`).catch(() => {});
  }
  setUI({ trackId: Object.values(run()!.refs)[0] }); set({ open: 'full', page: 'lesson', speed: 1, loop: true, up: false }); audio.seek(0); enter(run()!.phase);
});
/** 講座を閉じて、元の曲へ戻る。続きは残る */
export const close = () => begin('元の曲に戻っています', async () => { quit(); const r = run(), was = S().page; set({ open: null }); audio.audition(null); if (r && useProject.getState().id === r.projectId) await home(r.origin); save({ active: null }); audio.seek(0); if (was === 'lesson') toast(L('続きは「学ぶ」→「音楽制作講座…」から再開できます'), 'ok'); });
/** 練習プロジェクトを、普通のDAWの画面で開く */
export const toDaw = () => { quit(); const r = run()!; audio.audition(null); set({ open: 'mini' }); const k = Object.keys(COURSE.lessons[r.lesson].tracks).at(-1)!, clip = r.refs[k + '_clip']; setUI({ trackId: r.refs[k], ...(doc().clips[clip] ? { clipIds: [clip] } : {}), lowerTab: 'piano', showLower: true, showLeft: true }); };
export const fromDaw = () => begin('講座に戻っています', async () => { quit(); const r = run()!; if (useProject.getState().id !== r.projectId) await openProject(r.projectId); set({ open: 'full', page: 'lesson' }); go(r.phase); });
/** 見本を普通のプロジェクトとして複製して開く。見本そのものは変わらない */
export const copySample = () => begin('見本を複製しています', async () => { quit(); const x = await api.post('/tutorial/course/sample', { real: S().opts.real }); set({ open: null }); audio.audition(null); save({ active: null }); await openProject(x.id); toast(L('「{n}」を開きました。自由に編集できます', { n: x.name }), 'ok'); });
/** 進み具合と練習プロジェクトを消す。自分の曲、保存した曲、書き出しは残る */
export const reset = () => begin('講座の記録を消しています', async () => { const cur = useProject.getState().id; for (const r of Object.values(S().runs)) if (r.projectId !== cur) await api.del(`/projects/${r.projectId}`).catch(() => {}); save({ ...empty(), opts: S().opts }); set({ latest: null }); rebuild(); toast(L('講座の記録と練習プロジェクトを消しました'), 'ok'); });
/** 起動時。講座の途中だったら、その段階から開く(音は鳴らさない) */
export async function courseOnBoot(): Promise<boolean> { const r = run(); if (!r) return false; if (r.version !== VERSION || !await exists(r.projectId)) { if (r.origin) localStorage.setItem('waveforge-last', r.origin); save({ active: null }); return false; } const l = localStorage.getItem('waveforge-last'); if (l && l !== r.projectId && await exists(l)) { save({ active: null }); return false; } await openProject(r.projectId); set({ open: 'full', page: 'lesson' }); go(r.phase); return true; }
