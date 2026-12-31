/** エフェクト講座の状態。試聴は audio.audition() だけを通し、開いている曲には何も書かない。 */
import type { ParamValue } from '@engine';
import { create } from 'zustand';
import { api } from '../api/client.ts';
import { audio } from '../audio/engine.ts';
import { quitCompose } from '../compose/store.ts';
import { compensate } from '../course/audition.ts';
import * as Course from '../course/store.ts';
import { t as L } from '../i18n.ts';
import { recorder } from '../shell/recorder.ts';
import { openProject } from '../stores/project.ts';
import { fail, setUI, toast } from '../stores/ui.ts';
import * as T from '../tutorial/store.ts';
import { DEMOS, type Setting } from './data.ts';
import { build, commands, full, homeOf, type Take } from './demo.ts';
import type { Look } from './look.worker.ts';
import LookWorker from './look.worker.ts?worker';
import { LESSONS, type Lesson } from './lessons.ts';
import type { Place } from './places.ts';

const KEY = 'waveforge-effects';
export const TAKES: Take[] = ['dry', 'good', 'much'], ROUNDS = 3;
export interface Done { task?: true; ear?: true; quiz?: true }
/** 聴き当て。xは「あり」が鳴っているか */
export interface Ear { x: boolean; round: number; right: number; /** 直前の答え。nullはまだ */ said: boolean | null }
interface State { open: boolean; type: string | null; /** 「どこに挿す？」の回 */ where: boolean; place: Place; busy: boolean; take: Take; mine: Setting; solo: boolean; looks: Partial<Record<Take, Look>>; gains: Partial<Record<Take, number>>; ear: Ear | null; pick: number | null; done: Record<string, Done> }
const read = (): Record<string, Done> => { try { const d = JSON.parse(localStorage.getItem(KEY) ?? '{}').done; return d && typeof d === 'object' ? d : {}; } catch { return {}; } };
export const useFx = create<State>(() => ({ open: false, type: null, where: false, place: 'track', busy: false, take: 'dry', mine: { params: {} }, solo: false, looks: {}, gains: {}, ear: null, pick: null, done: read() }));
const S = useFx.getState, set = (p: Partial<State>) => useFx.setState(p);
/** 「どこに挿す？」で使う曲と設定。場所の違いが一番はっきり分かる、こもる音で比べる */
export const WHERE_FX = 'lowpass', WHERE_SET: Setting = { params: { freq: 350, slope: '24' } };
export const lesson = (): Lesson | undefined => LESSONS.find(l => l.type === S().type);
const mark = (k: keyof Done) => { const s = S(), type = s.type!; if (s.done[type]?.[k]) return; const done = { ...s.done, [type]: { ...s.done[type], [k]: true as const } }; set({ done }); localStorage.setItem(KEY, JSON.stringify({ done })); };
export const complete = (d?: Done) => !!(d?.task && d.ear && d.quiz);

// ---- 試聴 ----
const current = (): Take => { const s = S(); return s.ear ? s.ear.x ? 'good' : 'dry' : s.take; };
function apply() { const s = S(); if (s.open && s.type) { const k = current(); audio.audition(build(s.type, k, s.mine, s.gains[k] ?? 0, s.solo, s.place)); } }
let worker: Worker | null = null, id = 0, timer = 0; const wait = new Map<number, (l: Look | null) => void>(), seen = new Map<string, Look | null>();
async function measure(doc: ReturnType<typeof build>): Promise<Look | null> {
  const key = JSON.stringify([doc.tracks, Object.entries(doc.clips).map(([k, c]) => [k, c.effects]), doc.tempo_map]) + S().type; if (seen.has(key)) return seen.get(key)!;
  if (!worker) { worker = new LookWorker(); worker.onmessage = e => { wait.get(e.data.id)?.(e.data.look); wait.delete(e.data.id); }; worker.onerror = () => { for (const f of wait.values()) f(null); wait.clear(); }; }
  const n = ++id, v = await new Promise<Look | null>(ok => { wait.set(n, ok); worker!.postMessage({ id: n, doc }); }); if (seen.size > 120) seen.clear(); seen.set(key, v); return v;
}
/** 図は挿した音だけ、音量補正は曲全体を測る。操作が止まってから測る */
let ticket = 0;
function refresh(delay = 0) {
  clearTimeout(timer); const my = ++ticket, type = S().type!, place = S().place, raw = lesson()?.raw;
  timer = window.setTimeout(async () => {
    const mine = S().mine, looks: State['looks'] = {}, loud: Record<string, Look> = {};
    for (const k of [...TAKES, 'mine'] as Take[]) { const a = await measure(build(type, k, mine, 0, true, place)), b = await measure(build(type, k, mine, 0, false, place)); if (my !== ticket) return; if (a) looks[k] = a; if (b) loud[k] = b; set({ looks: { ...S().looks, ...looks } }); }
    // 動かすたびに全体の音量が揺れないよう、最初の3つだけで基準を決め、自分の設定はそこに合わせる
    if (!raw) { const three = compensate(Object.fromEntries(TAKES.filter(k => loud[k]).map(k => [k, loud[k]]))), to = loud.good ? loud.good.lufs + (three.good ?? 0) : NaN, own = loud.mine ? Math.max(-24, Math.min(12, to - loud.mine.lufs, -loud.mine.peak - .5)) : 0; set({ gains: { ...three, mine: Number.isFinite(own) ? own : 0 } }); apply(); }
  }, delay);
}
export const choose = (take: Take) => { set({ take, ear: null }); apply(); };
/** 挿す場所を替える。鳴らしたまま切り替わる */
export const setPlace = (place: Place) => { set({ place, looks: {}, ...(S().take === 'dry' ? { take: S().where ? 'mine' as const : 'good' as const } : {}), ear: null }); apply(); refresh(); };
export const setSolo = (solo: boolean) => { set({ solo }); apply(); };
export const setParam = (k: string, v: ParamValue, live = false) => { const s = S(), mine = k === 'mix' ? { ...s.mine, mix: Number(v) } : { ...s.mine, params: { ...s.mine.params, [k]: v } }; set({ mine, take: 'mine', ear: null }); apply(); if (live) return; refresh(300); if (hit(lesson()!, mine)) mark('task'); };
export const hit = (l: Lesson, s: Setting) => { const v = l.task.key === 'mix' ? s.mix ?? 1 : full(l.type, s.params)[l.task.key], t = l.task; return t.is !== undefined ? v === t.is : Number(v) >= (t.min ?? -Infinity) && Number(v) <= (t.max ?? Infinity); };
export const resetMine = () => { set({ mine: structuredClone(DEMOS[S().type!].good) }); apply(); refresh(); };
export const play = () => audio.play().catch(fail);
export const toggle = () => audio.playing ? audio.stop() : void play();

// ---- 聴き当て・クイズ ----
const flip = () => Math.random() < .5;
export const startEar = () => { set({ ear: { x: flip(), round: 1, right: 0, said: null } }); apply(); if (!audio.playing) void play(); };
export function answer(x: boolean) { const e = S().ear; if (!e || e.said !== null) return; const right = e.right + (x === e.x ? 1 : 0); set({ ear: { ...e, said: x, right } }); if (e.round === ROUNDS && right === ROUNDS) mark('ear'); }
export function nextEar() { const e = S().ear; if (!e) return; if (e.round === ROUNDS) return choose('good'); set({ ear: { x: flip(), round: e.round + 1, right: e.right, said: null } }); apply(); }
export const pick = (i: number) => { set({ pick: i }); if (i === lesson()!.quiz.answer) mark('quiz'); };

// ---- 開く・閉じる ----
export async function openEffects(type: string | null = null) {
  if (recorder.state !== 'idle') await recorder.stop(); if (T.run()) await T.leave(true); await quitCompose(); if (Course.useCourse.getState().open) await Course.close();
  audio.stop(); audio.stopPreview(); setUI({ dialog: null, slicerSession: null }); set({ open: true }); show(type);
}
export function show(to: string | null) {
  const where = to === 'where', type = where ? WHERE_FX : to;
  audio.stop(); clearTimeout(timer); ticket++; set({ type, where, place: type && !where ? homeOf(DEMOS[type]) : 'clip', take: 'dry', solo: false, looks: {}, gains: {}, ear: null, pick: null, mine: where ? structuredClone(WHERE_SET) : type ? structuredClone(DEMOS[type].good) : { params: {} } });
  if (type) { apply(); audio.seek(0); refresh(); } else audio.audition(null);
}
export function close() { audio.stop(); clearTimeout(timer); ticket++; set({ open: false, type: null, where: false, ear: null }); audio.audition(null); audio.seek(0); }
/** この曲を新しいプロジェクトにして、普通の画面で開く。いまの設定で挿した状態になる */
export async function toStudio() {
  const s = S(), type = s.type!, d = DEMOS[type]; if (s.busy) return; set({ busy: true }); let made: string | null = null;
  try {
    const p = await api.post('/projects', { name: `エフェクト講座 ${d.title}`, bpm: d.bpm }); made = p.id; await api.post(`/projects/${p.id}/commands`, { commands: commands(type, s.mine, s.place), label: 'エフェクト講座の曲を読み込み' });
    close(); await openProject(p.id); toast(L('「{n}」を開きました。自由に編集できます', { n: p.name ?? d.title }), 'ok');
  } catch (e) { fail(e); if (made && S().open) await api.del(`/projects/${made}`).catch(() => {}); } finally { set({ busy: false }); }
}
