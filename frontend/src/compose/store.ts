/** 作曲講座の進み具合と練習プロジェクト。編集は put() → 下書き → exec() の1本、元の演奏を変えるのは keepDraft() だけ。 */
import { create } from 'zustand';
import { api, download, waitJob } from '../api/client.ts';
import { audio } from '../audio/engine.ts';
import { mix, type Audition } from '../course/audition.ts';
import { BAR } from '../course/data.ts';
import { loudness } from '../course/loud.ts';
import * as Course from '../course/store.ts';
import { t as L } from '../i18n.ts';
import { recorder } from '../shell/recorder.ts';
import { cmd, doc, exec, openProject, useProject, type Command } from '../stores/project.ts';
import { fail, setUI, toast } from '../stores/ui.ts';
import * as T from '../tutorial/store.ts';
import { build, partNotes, type Vol } from './audition.ts';
import { BARS, COMPOSE, NAMES, REFS, type Ref } from './data.ts';
import { discard, drafts, keep, kept, work, writeDraft, type Parts, type Refs } from './draft.ts';
import { lessonOf, LESSONS, type Facts, type Result, type Task } from './lessons.ts';
import { makeWork, MOVES, type MoveId, type Work } from './moves.ts';

export const VERSION = 1, KEY = 'waveforge-compose', HEARD = 1.5;
export interface Song { id: string; name: string; at: number; look: Record<string, string> }
export interface Run { projectId: string; refs: Refs; lesson: string; route: string; marks: Record<string, true>; vars: Record<string, any>; vol: Vol; origin: string | null }
interface Saved { version: number; active: boolean; run: Run | null; songs: Song[]; opts: { doremi: boolean; octave: boolean; ghost: boolean } }
interface State extends Saved {
  open: null | 'full' | 'mini'; page: 'home' | 'lesson'; busy: string | null; pane: 'basics' | 'try'; take: string; speed: number; loop: boolean; up: boolean; wide: boolean; mute: Record<string, boolean>; solo: Record<string, boolean>; gains: Record<string, number>; aud: Audition | null;
  part: Ref; bar: number; /** 押したコード。鍵盤とロールの選んだ小節に出す */ chord: string | null; /** 鍵盤で順に入力する位置。nullは入力しない */ cursor: number | null; /** 直前に「残す」を押した */ said: boolean;
  /** 今の下書きになってから聴いた時間(秒) */ heard: Record<string, number>;
}
const empty = (): Saved => ({ version: VERSION, active: false, run: null, songs: [], opts: { doremi: true, octave: false, ghost: true } });
const read = (): Saved => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? '{}'), e = empty(); return { ...e, ...s, run: s.version === VERSION ? s.run ?? null : null, version: VERSION, opts: { ...e.opts, ...s.opts } }; } catch { return empty(); } };
export const useCompose = create<State>(() => ({ ...read(), open: null, page: 'home', busy: null, pane: 'try', take: 'own', speed: 1, loop: true, up: false, wide: false, mute: {}, solo: {}, gains: {}, aud: null, part: 'melody', bar: 0, chord: null, cursor: null, said: false, heard: {} }));
const S = useCompose.getState, set = (p: Partial<State>) => useCompose.setState(p);
export const patch = set;
const save = (p: Partial<State>) => { set(p); const { version, active, run, songs, opts } = S(); localStorage.setItem(KEY, JSON.stringify({ version, active, run, songs, opts })); };
export const run = () => S().run;
const update = (p: Partial<Run>) => { const r = run(); if (r) save({ run: { ...r, ...p } }); };
export const setVar = (k: string, v: unknown) => { const r = run(); if (r) update({ vars: { ...r.vars, [k]: v } }); latch(); };
export const here = () => { const r = run(); return !!r && S().page === 'lesson' && useProject.getState().id === r.projectId && !!doc(); };
export const lost = () => { const r = run()!, d = doc(); return REFS.filter(k => !d.tracks[r.refs[k]]); };
const usable = () => here() && !lost().length;
async function begin(busy: string, f: () => Promise<unknown>) { if (S().busy) return; set({ busy }); try { await f(); } catch (e) { fail(e); } finally { set({ busy: null }); } }

// ---- 下書き ----
export const changes = (): Parts => usable() ? drafts(doc(), run()!.refs) : {};
/** 残していない変更があるか(ノートか音量) */
export const dirty = () => { const r = run(); return !!r && (Object.keys(changes()).length > 0 || Object.keys(r.vol).length > 0); };
export const now = (): Work => { const r = run()!, d = doc(); return makeWork(Object.fromEntries(REFS.map(k => [k, work(d, r.refs, k)])) as Record<Ref, any>, S().bar); };
export const facts = (): Facts => { const r = run()!; return { work: now(), kept: Object.fromEntries(REFS.map(k => [k, kept(doc(), r.refs, k)])), vars: r.vars }; };
/** 素早く続けて押しても取りこぼさないよう、1つずつ、最新の内容に対して行う */
let queue: Promise<unknown> = Promise.resolve();
const line = <X>(f: () => Promise<X>): Promise<X | void> => { const p = queue.then(f).catch(fail) as Promise<X | void>; queue = p; return p; };
export const put = (f: (w: Work) => Parts | null, label: string) => line(async () => {
  if (!usable()) return; const r = run()!, x = f(now()); if (!x) { toast(L('いまの演奏には、当てはまる所がありません')); return; } const d = doc(), cs = Object.entries(x).flatMap(([k, ns]) => writeDraft(d, r.refs, k as Ref, ns!)); if (!cs.length) { toast(L('もう、その形になっています')); return; }
  await exec(cs, `作曲講座: ${label}`); set({ said: false }); listen();
});
/** 編集した版を聴ける状態にする */
const listen = () => { const s = S(), to = dirty() ? 'after' : 'own'; if (s.take !== to && s.aud?.takes.some(x => x.id === to)) { set({ take: to }); apply(); } };
export const tryMove = (id: MoveId) => { const m = MOVES[id]; return put(m.run, m.label); };
/** 音量も下書きにする。残すまで曲の音量は変わらない */
export const setVol = (k: Ref, db: number) => { const r = run()!, v = { ...r.vol, [k]: db }; if (Math.abs(db - doc().tracks[r.refs[k]].volume_db) < .05) delete v[k]; update({ vol: v }); fresh(); rebuild(); listen(); };
export const keepDraft = () => line(async () => {
  if (!usable() || !dirty()) return; const r = run()!, d = doc(), cs: Command[] = [...keep(d, r.refs), ...Object.entries(r.vol).map(([k, v]) => cmd('set_track_volume', { track_id: r.refs[k], volume_db: v }))], ok = await exec(cs, '作曲講座: この版を残す'); if (!ok) return;
  update({ vol: {} }); set({ take: 'own' }); rebuild(); latch(); set({ said: true });
});
export const dropDraft = () => line(async () => { if (!usable() || !dirty()) return; const cs = discard(doc(), run()!.refs); if (cs.length && !await exec(cs, '作曲講座: 変更を取り消す')) return; update({ vol: {} }); set({ take: 'own' }); rebuild(); });
export const setTempo = (bpm: number) => line(async () => { if (usable()) await exec(cmd('set_tempo', { bpm }), '作曲講座: BPM'); });

// ---- 試聴 ----
export const bars = () => S().wide ? BARS : COMPOSE.lessons[run()!.lesson].bars;
let print = '';
/** 下書きが変わったら、聴いた時間を数え直す */
const signature = () => { const r = run()!; return JSON.stringify([changes(), r.vol]); };
const fresh = () => { const k = signature(); if (k !== print) { print = k; set({ heard: Object.fromEntries(Object.entries(S().heard).filter(([i]) => i !== 'after' && (i !== 'own' || dirty()))) }); } };
export function rebuild() {
  const s = S(); if (s.open !== 'full' || !usable()) return; fresh(); const r = run()!, aud = build({ doc: doc(), refs: r.refs, lesson: r.lesson, bars: bars(), speed: s.speed, loop: s.loop, up: s.up, ghost: s.opts.ghost, vol: r.vol }), had = !!s.aud?.takes.some(x => x.id === 'after'), has = aud.takes.some(x => x.id === 'after');
  set({ aud, take: has && !had && s.take === 'own' ? 'after' : aud.takes.some(x => x.id === s.take) ? s.take : 'own' }); apply(); measure();
}
const apply = () => { const s = S(); if (s.aud && s.open === 'full') audio.audition(mix(s.aud, s.take, s.gains[s.take] ?? 0, s.mute, s.solo)); };
let ticket = 0, timer = 0;
function measure() { clearTimeout(timer); const my = ++ticket; timer = window.setTimeout(() => { const a = S().aud; if (a) void loudness(a, {}).then(g => { if (my === ticket && S().aud === a) { set({ gains: g }); apply(); } }).catch(() => { /* 測れない時は補正しない */ }); }, 500); }
export const choose = (take: string) => { set({ take }); apply(); };
export const toggleMix = (k: 'mute' | 'solo', ref: string) => { set({ [k]: { ...S()[k], [ref]: !S()[k][ref] } }); apply(); };
export const setPlay = (p: Partial<Pick<State, 'speed' | 'loop' | 'up' | 'wide'>>) => { set(p); if (S().bar >= bars()) set({ bar: 0 }); rebuild(); };
export const setOpts = (p: Partial<Saved['opts']>) => { save({ opts: { ...S().opts, ...p } }); rebuild(); };
const len = () => S().aud?.doc.loop.end ?? BAR;
export const play = async (from?: number) => { const at = audio.tick(); await audio.play(from ?? (at >= len() - 1 ? 0 : at)); };
export const toggle = () => audio.playing ? audio.stop() : void play().catch(fail);
/** その場で短く鳴らす。再生中は、曲の中で聴けるので鳴らさない */
export function ring(part: Ref, pitches: number[]) { if (audio.playing || !pitches.length || !here()) return; const s = S(); if (!['own', 'after'].includes(s.take)) choose(dirty() ? 'after' : 'own'); const id = voice(part); void audio.enable().then(() => { for (const p of pitches) audio.noteOn(id, p, 92); setTimeout(() => { for (const p of pitches) audio.noteOff(id, p); }, 650); }).catch(fail); }
export const voice = (part: Ref) => S().take === 'after' ? 'after:' + part : 'own:' + run()!.refs[part];
/** いま表示している版 */
export const shown = () => S().aud?.takes.find(x => x.id === S().take);
export const chordNotes = () => partNotes(shown(), 'chords');
useProject.subscribe((s, p) => { if (s.doc !== p.doc && S().open === 'full' && here()) { rebuild(); latch(); } });
let last = 0;
setInterval(() => { const t = performance.now(), dt = Math.min(1, (t - last) / 1000); last = t; const s = S(); if (s.open !== 'full' || s.page !== 'lesson' || !audio.playing || !run()) return; if (!s.loop && audio.tick() > len() + BAR / 2) audio.stop(); if ((s.heard[s.take] ?? 0) < 3) { set({ heard: { ...s.heard, [s.take]: (s.heard[s.take] ?? 0) + dt } }); latch(); } }, 200);

// ---- 課題 ----
const heard = (k: string) => (S().heard[k] ?? 0) >= HEARD;
export const markOf = (lesson: string, id: string) => !!run()?.marks[`${lesson}.${id}`];
export function check(t: Task): Result {
  const done = markOf(run()!.lesson, t.id);
  if (t.kind === 'check') return t.check(facts());
  if (t.kind === 'hear') { const a = t.takes.filter(x => !heard(x)), n = COMPOSE.lessons[run()!.lesson].takes; return a.length ? { ok: false, msg: `まだ聴いていない見本: ${a.map(i => n.find(x => x.id === i)!.name).join('、')}` } : { ok: true, msg: '聴き比べました' }; }
  if (t.kind === 'compare') {
    const ch = [...Object.keys(changes()), ...Object.keys(run()!.vol)] as Ref[], mine = ch.filter(k => t.parts.includes(k)); if (!mine.length || run()!.vars.last === signature()) return { ok: false, msg: done ? '比べました' : `${t.parts.map(k => NAMES[k]).join('・')}のどこか一つを変えましょう` };
    const need = [...(mine.some(k => kept(doc(), run()!.refs, k).length) ? [['own', '変更前']] : []), ['after', '変更後']].filter(([k]) => !heard(k)); return need.length ? { ok: false, msg: `変わりました。「${need.map(x => x[1]).join('」と「')}」を聴きましょう` } : { ok: true, msg: '変えて、聴き比べました。好きな方を選びましょう' };
  }
  return { ok: done, msg: done ? '終わりました' : t.kind === 'quiz' ? '一つ選びましょう' : '終わったら印を付けましょう' };
}
/** できた課題に印を付ける。自由課題は、違う変更ごとに上から1つずつ */
export function latch() {
  if (S().open !== 'full' || !usable()) return; const l = lessonOf(run()!.lesson), m = { ...run()!.marks }; let n = 0, free = false, vars = run()!.vars;
  for (const t of l.tasks) { if (m[`${l.id}.${t.id}`] || t.kind === 'quiz' || t.kind === 'self' || t.kind === 'compare' && free) continue; if (check(t).ok) { m[`${l.id}.${t.id}`] = true; n++; if (t.kind === 'compare') { free = true; vars = { ...vars, last: signature() }; } } }
  if (n) update({ marks: m, vars });
}
export const mark = (id: string) => update({ marks: { ...run()!.marks, [`${run()!.lesson}.${id}`]: true } });
export const progress = (id: string) => { const l = lessonOf(id), n = l.tasks.filter(t => markOf(id, t.id)).length; return { n, of: l.tasks.length }; };
export const rang = (c: string) => { const a: string[] = run()!.vars.rung ?? []; set({ chord: c }); if (!a.includes(c)) setVar('rung', [...a, c]); };

// ---- 開始・中断・再開 ----
const quit = () => { audio.stop(); audio.stopPreview(); };
const enter = (lesson: string) => { const d = COMPOSE.lessons[lesson]; update({ lesson }); set({ page: 'lesson', part: d.part, bar: 0, chord: null, cursor: null, said: false, wide: false, speed: 1, loop: true, mute: {}, solo: {}, heard: {}, aud: null, take: dirty() ? 'after' : 'own' }); rebuild(); latch(); };
export const openCompose = () => begin('作曲講座を準備しています', async () => { if (recorder.state !== 'idle') await recorder.stop(); if (T.run()) await T.leave(true); if (Course.run()) await Course.close(); Course.useCourse.setState({ open: null }); quit(); setUI({ dialog: null, slicerSession: null }); const r = run(); set({ open: 'full', page: 'home' }); if (S().active && r && useProject.getState().id === r.projectId) enter(r.lesson); });
/** 回を開く。練習プロジェクトは全10回で1つを使い、作ったものを次の回に持ち越す */
export const start = (lesson: string, route = '') => begin('練習プロジェクトを準備しています', async () => {
  quit(); const r = run(), cur = useProject.getState(), origin = cur.practice ? r?.origin ?? null : cur.id;
  if (r && await Course.exists(r.projectId)) { if (cur.id !== r.projectId) await openProject(r.projectId); save({ active: true, run: { ...r, origin, route: route || r.route } }); }
  else { const x = await api.post('/tutorial/compose', { version: VERSION }); await openProject(x.id); save({ active: true, run: { projectId: x.id, refs: x.refs, lesson, route, marks: {}, vars: {}, vol: {}, origin } }); }
  set({ pane: lessonOf(lesson).tasks.some(t => markOf(lesson, t.id)) ? 'try' : 'basics' }); audio.seek(0); enter(lesson);
});
export const go = (lesson: string) => { audio.stop(); audio.seek(0); set({ pane: 'basics' }); enter(lesson); };
export const toHome = () => { quit(); audio.audition(null); set({ page: 'home', aud: null }); };
async function leave() { quit(); audio.audition(null); set({ open: null, aud: null }); const r = run(); if (r && useProject.getState().id === r.projectId) await Course.home(r.origin); save({ active: false }); audio.seek(0); }
export const close = () => begin('元の曲に戻っています', async () => { const was = !!run(); await queue; await leave(); if (was) toast(L('続きは「学ぶ」→「作曲講座…」から再開できます'), 'ok'); });
/** 実際のDAWの画面で開く。残していない変更がある間は、どちらの版か分からなくなるので開かない */
export const toDaw = (chat = false) => { if (dirty()) return; quit(); const r = run()!, p = S().part, c = r.refs[p + '_clip']; audio.audition(null); set({ open: 'mini', aud: null }); setUI({ trackId: r.refs[p], ...(doc().clips[c] ? { clipIds: [c] } : {}), lowerTab: 'piano', showLower: true, showLeft: true, ...(chat ? { rightTab: 'chat' as const, showRight: true } : {}) }); };
export const fromDaw = () => begin('講座に戻っています', async () => { quit(); const r = run()!; if (useProject.getState().id !== r.projectId) await openProject(r.projectId); set({ open: 'full', pane: 'try' }); enter(r.lesson); });
/** 別の講座やチュートリアルへ移る前に、元の曲へ戻す */
export const quitCompose = async () => { if (S().open) await leave(); };
export async function composeOnBoot(): Promise<boolean> {
  const s = S(), r = s.run; if (!s.active || !r) return false; const l = localStorage.getItem('waveforge-last'); if (!await Course.exists(r.projectId)) { if (r.origin && l === r.projectId) localStorage.setItem('waveforge-last', r.origin); save({ active: false, run: null }); return false; }
  if (l && l !== r.projectId) { save({ active: false }); return false; } await openProject(r.projectId); set({ open: 'full' }); enter(r.lesson); return true;
}
/** 練習を消して、空の4トラックから始められるようにする。保存した曲と記録は残る */
export const restart = () => begin('新しい曲を準備しています', async () => { const r = run(); if (r) { await leave(); await api.del(`/projects/${r.projectId}`).catch(() => {}); } save({ run: null, active: false }); set({ open: 'full', page: 'home' }); });

// ---- 仕上げ ----
export const saveSong = (name: string) => begin('曲として保存しています', async () => { if (dirty()) return; const r = run()!, x = await api.post(`/projects/${r.projectId}/duplicate`, { name: name.trim() || '自分の8小節' }); save({ songs: [...S().songs, { id: x.id, name: x.name, at: Date.now(), look: r.vars.look ?? {} }] }); setVar('saved', { id: x.id, name: x.name }); toast(L('「{n}」として保存しました。「ファイル」→「プロジェクトを開く…」から開けます', { n: x.name }), 'ok'); });
export const saveWav = (tail: boolean) => begin('WAVを書き出しています', async () => { if (dirty()) return; const j = await api.post(`/projects/${run()!.projectId}/render`, { format: 'wav24', range: 'custom', start_tick: 0, end_tick: BARS * BAR, include_tail: tail }), x = await waitJob(j.id), body = BARS * 4 * 60 / doc().tempo_map[0].bpm; const filename = `${(run()!.vars.saved?.name ?? '自分の8小節').replace(/[\\/:*?"<>|]/g, '_')}.wav`; setVar('wav', { url: x.url, filename, body, sec: x.duration_sec ?? body }); download(x.url, filename); });
/** 振り返りの記録。保存済みの曲にも付ける */
export const setLook = (k: string, v: string) => { const look = { ...run()!.vars.look, [k]: v }, id = run()!.vars.saved?.id; if (id) save({ songs: S().songs.map(x => x.id === id ? { ...x, look } : x) }); setVar('look', look); };
export const openSong = (id: string) => begin('曲を開いています', async () => { if (!await Course.exists(id)) { toast(L('この曲は見つかりません。削除された可能性があります'), 'error'); return; } quit(); audio.audition(null); set({ open: null, aud: null }); save({ active: false }); await openProject(id); });
export const totals = () => LESSONS.filter(l => { const p = progress(l.id); return p.n === p.of; }).length;
