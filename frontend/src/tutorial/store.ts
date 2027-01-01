/** チュートリアルの進み具合と、練習プロジェクトの切り替え。編集そのものは行わず、画面の操作の結果を見て判定する。 */
import type { Project } from '@engine';
import { create } from 'zustand';
import { api, raw } from '../api/client.ts';
import type { SliceSession } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { setVelocity, usePlay } from '../sampler/play.ts';
import { t as L } from '../i18n.ts';
import { recorder } from '../shell/recorder.ts';
import { doc, exec, newProject, onServer, openProject, trackTree, useProject } from '../stores/project.ts';
import { onSignal, useMapMode, useMarks, type Signals } from '../stores/signals.ts';
import { fail, setUI, toast, ui, useUI } from '../stores/ui.ts';
import { hear } from '../audio/hear.ts';
import { findFx } from '../vocal/knobs.ts';
import { setVocal, useVocal } from '../vocal/store.ts';
import { ACTS, checkWav, preload, toFive, type Act } from './acts.ts';
import { CHECKS } from './checks.ts';
import { lessonOf, promptFor } from './lessons.ts';
import { isOpen } from './panels.ts';
import { newProbe, onMeters, onWatch } from './probe.ts';
import type { Call, Ctx, Mark, Materials, Outcome, Refs, Result, Run, Step } from './types.ts';

const KEY = 'waveforge-tutorial';
export interface Saved { seen: boolean; active: string | null; runs: Record<string, Run>; results: Record<string, Outcome>; demo: string | null; /** お手本の前の画面の配置。途中で閉じられた時も戻せるように残す */ look: Record<string, unknown> | null }
const empty = (): Saved => ({ seen: false, active: null, runs: {}, results: {}, demo: null, look: null });
const read = (): Saved => { try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return empty(); } };
export interface Demo { step: string; projectId: string; status: 'run' | 'done' | 'error'; error?: string }
interface State extends Saved {
  /** null=レッスンの外、resume=再開を待っている、play=手順の途中、done=完了の画面 */
  phase: null | 'resume' | 'play' | 'done';
  /** 一覧や診断を開いているか。'panel:<id>' はそのパネルに関係するレッスンを上に出す */
  view: string | null; demoing: Demo | null; busy: string | null; result: Result; missing: boolean; confirmed: boolean; ab: 'A' | 'B'; notice: string | null;
}
export const useTutorial = create<State>(() => ({ ...read(), phase: null, view: null, demoing: null, busy: null, result: { ok: false }, missing: false, confirmed: false, ab: 'A', notice: null }));
const S = useTutorial.getState, set = (p: Partial<State>) => useTutorial.setState(p);
const persist = () => { const { seen, active, runs, results, demo, look } = S(); localStorage.setItem(KEY, JSON.stringify({ seen, active, runs, results, demo, look })); };
const save = (p: Partial<State>) => { set(p); persist(); };
export const run = (): Run | null => { const s = S(); return s.active ? s.runs[s.active] ?? null : null; };
const update = (p: Partial<Run>) => { const r = run(); if (r) save({ runs: { ...S().runs, [r.lesson]: { ...r, ...p } } }); };
export const setVar = (k: string, v: unknown) => { const r = run(); if (r && JSON.stringify(r.vars[k]) !== JSON.stringify(v)) update({ vars: { ...r.vars, [k]: v } }); };

// ---- 手順の並び ----
export const applies = (s: Step, vars: Record<string, any>) => !s.when || (s.when[0] === '!' ? vars[s.when.slice(1)] === false : vars[s.when] !== false);
export const stepsOf = (r: Run) => lessonOf(r.lesson).steps.filter(s => applies(s, r.vars));
export const stepOf = (r: Run) => lessonOf(r.lesson).steps.find(s => s.id === r.step)!;
/** 自分で行わなかった手順を、結果に残す言葉にする */
export function notesOf(r: Run): string[] {
  const out = new Set<string>();
  for (const s of lessonOf(r.lesson).steps) { const m = r.marks[s.id]; if (!applies(s, r.vars)) continue; if (m === 'self') { if (s.when?.[0] === '!' && s.note) out.add(s.note); } else out.add(s.note ?? `「${short(s.text)}」は${m === 'demo' ? '見学しました' : m === 'skip' ? 'スキップしました' : '実施していません'}`); }
  return [...out];
}
const short = (t: string) => { const s = t.split('。')[0]; return s.length > 28 ? s.slice(0, 27) + '…' : s; };
/** {名前} を実際のIDに置き換える */
export const fill = (t: string, r: Run) => t.replace(/\{(\w+)\}/g, (_, k) => r.refs[k] ?? r.vars[k] ?? '');

// ---- 判定 ----
let probe = newProbe(), materials: Materials | null = null, slice: SliceSession | null = null, skipAb = 0, swap: { refs: Refs; vars: Record<string, any> } | null = null;
export const getMaterials = () => materials;
const loadMaterials = async () => materials ??= (await api.get('/tutorial/materials')).materials as Materials;
/** 判定してよい状態か(練習プロジェクトを開いていて、お手本の最中ではない) */
export const here = () => { const r = run(); return !!r && !S().demoing && useProject.getState().id === r.projectId; };
/** 要素が画面に出ているか(案内の枠と同じ探し方) */
const seenEl = (id: string, on = false) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${id}"],[data-testid="${id}"]`)].some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !(on && (e as HTMLButtonElement).disabled); });
const context = (r: Run, d: Project): Ctx => ({ micCheck: useVocal.getState().check, seen: seenEl, doc: d, refs: r.refs, vars: r.vars, base: r.base, materials: materials!, p: probe, slice, mapMode: useMapMode.getState()[r.refs.session ?? r.vars.session] ?? slice?.params.auto_mapping ?? null, ui: ui(), audio: { enabled: audio.enabled, playing: audio.playing, inputOpen: audio.inputOpen, inputLabel: audio.inputInfo?.label ?? '' }, rec: recorder.state, recMade: recorder.made, panel: isOpen, set: setVar });
/** 手順が使うトラックやクリップのうち、消えているもの */
export function lost(r: Run, s: Step, d: Project): boolean {
  const names = new Set([...Object.values(s.pick ?? {}), ...Object.values(s.check.args ?? {}).filter((v): v is string => typeof v === 'string'), ...s.target.flatMap(t => [...t.matchAll(/\{(\w+)\}/g)].map(m => m[1]))]);
  for (const n of names) { const i = r.refs[n] ?? r.vars[n]; if (typeof i === 'string' && /^(trk|clp|clip|smp|sampler|track)_/.test(i) && !d.tracks[i] && !d.clips[i] && !d.samplers[i]) return true; }
  return false;
}
/** この手順に入ってから、条件がまだ成り立っていない時があったか。見学やスキップで用意された状態を、自分の操作と数えないために使う */
let unmet = false;
function evaluate() {
  if (S().phase !== 'play' || S().busy || !materials || !here()) return; const r = run()!, s = stepOf(r), d = doc(); if (!d) return; const missing = lost(r, s, d);
  const x = missing ? { ok: false, msg: L('この手順で使うトラックかクリップが見つかりません。') } : CHECKS[s.check.fn](context(r, d), s.check.args ?? {}), o = S(); if (!x.ok) unmet = true;
  if (x.ok !== o.result.ok || x.msg !== o.result.msg || missing !== o.missing) set({ result: x, missing });
  if (r.lesson === '10') void findTx();
}
setInterval(evaluate, 150);
/** 「試しに鳴らす」の音は、手順の達成には数えない */
let trying = false;
export const tryOut = async (f: () => Promise<void>) => { trying = true; try { await f(); } finally { setTimeout(() => { trying = false; }, 300); } };
audio.on('watch', e => { if (here() && !trying) onWatch(probe, e); });
audio.on('note', e => { if (here() && !trying && e.on) { probe.live.push({ track: e.track, pitch: e.pitch, vel: e.vel, at: performance.now(), peak: 0 }); if (probe.live.length > 400) probe.live.shift(); } });
audio.on('meters', m => { if (!here() || trying) return; const s = stepOf(run()!), t = s.ab && performance.now() > skipAb ? run()!.refs[s.ab.track] : undefined; onMeters(probe, m, performance.now(), audio.playing && !audio.counting, audio.tick(), t); });
onSignal('api', x => { if (!here()) return; probe.api.push(x); if (probe.api.length > 100) probe.api.shift(); void exported(x); });
for (const k of ['exportOptions', 'videoRange', 'videoPlay'] as const) onSignal(k, v => { if (here()) (probe.signals as any)[k] = v; });
onSignal('slicePlay', v => { if (here()) probe.previews.push({ key: v.media, start: v.start, end: v.end }); });

// ---- 自動スライスの状態 ----
let sliceTimer = 0;
/** 見るセッション。レッスン04は用意したもの、歌のチョップでは、いま開いているものか前に作ったもの */
const sessionId = (): string | undefined => { const r = run(); return r?.refs.session ?? (r && chopping(r) ? ui().slicerSession ?? r.vars.session : undefined); };
const chopping = (r: Run) => lessonOf(r.lesson).steps.some(s => s.check.fn === 'voiceSliced');
/** 練習用のセッションを取り直す。検出された直後の開始位置(cuts)も覚えて、手で動かした分を後で見分ける */
async function getSlice() {
  const i = sessionId(); if (!i || !here()) return; try { const s = await api.get<SliceSession>(`/slice-sessions/${i}`); if (here() && sessionId() === i) seen(s); } catch { /* 消えたセッションは無視する */ }
}
function seen(s: SliceSession) {
  if (slice?.id === s.id && s.revision < slice.revision) return; slice = s; if (run()!.lesson !== '04') return; const old: Record<string, number> = run()!.vars.cuts ?? {}, add = s.slices.filter(x => !(x.id in old));
  if (add.length) setVar('cuts', Object.fromEntries([...Object.entries(old), ...add.map(x => [x.id, x.start_frame] as const)].slice(-120)));
}
const loadSlice = () => { clearTimeout(sliceTimer); sliceTimer = window.setTimeout(() => void getSlice(), 120); };
/** 自動スライスの設定と境界を、手順を始めた時のものに戻す */
async function restoreSlice(r: Run) {
  const b = r.base, p = `/slice-sessions/${r.refs.session}`; if (!r.refs.session || !b.slices || !b.params) return; const own = Object.fromEntries(Object.entries(b.params).filter(([, v]) => v !== null));
  await api.post(p + '/reanalyze', { params: own }); const s = await api.patch<SliceSession>(p, { op: 'reset' }), w = b.slices; seen(s); if (s.count === w.length) { const u = s.slices.flatMap((x, i) => x.start_frame === w[i][1] && x.end_frame === w[i][2] ? [] : [{ id: x.id, start_frame: w[i][1], end_frame: w[i][2] }]); if (u.length) await api.patch(p, { op: 'update', slices: u }); return; }
  if (s.count) await api.patch(p, { op: 'remove', ids: s.slices.map(x => x.id) }); for (const [, a, e] of w) await api.patch(p, { op: 'add', start_frame: a, end_frame: e });
}
const cuts = (): [string, number, number][] | null => slice?.slices.map(s => [s.id, s.start_frame, s.end_frame] as [string, number, number]) ?? null;
useProject.subscribe((s, p) => { if (s.doc !== p.doc && here()) { if (['09', '12'].includes(run()!.lesson) || lessonOf(run()!.lesson).voice) { probe.cover.clear(); probe.peak = {}; probe.level = {}; } probe.ab.A = [0, 0]; if (rest(s.doc) !== rest(p.doc)) probe.ab.B = [0, 0]; if (S().ab === 'B') setAb('A'); } });
/** 聴き比べで切り替える値を除いた文書。ここが変わると「加工前」の音も変わるので、測り直す */
const rest = (d: Project | null) => { const a = stepOf(run()!).ab, t = a && run()!.refs[a.track]; return a && d ? JSON.stringify(d, function (k, v) { return a.keys.includes(k) && this === d.tracks[t!]?.instrument?.params || a.fx && k === 'effects' && this === d.tracks[t!] ? undefined : v; }) : ''; };
/** つまみを動かしている間の音は測定に混ぜない。「加工前」を聴いている時に動かしたら「調整後」に戻す */
audio.on('live', e => { const a = here() ? stepOf(run()!).ab : null; if (switching || !a || e.track !== run()!.refs[a.track]) return; probe.ab.A = [0, 0]; if (!a.keys.some(k => e.param === 'inst:' + k)) probe.ab.B = [0, 0]; if (S().ab === 'B') setAb('A'); });
onServer(m => { if (m.type === 'slices' && run()) loadSlice(); if (m.type === 'instruments' && run()?.lesson === '06') void ready(); });
async function ready() { const i = 'piano.upright_kw'; try { const x = await api.get(`/instruments/${i}`); if (run()?.lesson === '06') setVar('ready:' + i, x.status === 'ready'); } catch { /* 状態が分からない時は未導入のまま */ } }

/** 書き出しの依頼(ジョブID→範囲)。長さだけでは、余韻つきのループと曲全体を見分けられないため、頼んだ範囲も確かめる */
const asked = new Map<string, string>();
const rangeError = (path: string, b: any) => { const l = doc().loop; return path.endsWith('/export-stems') ? 'トラックごとに書き出されています。「トラックごとに書き出す」をオフにして、もう一度書き出しましょう' : b.range === 'loop' || b.range === 'custom' && b.start_tick === l.start && b.end_tick === l.end ? '' : `${b.range === 'project' ? 'プロジェクト全体' : '別の範囲'}が書き出されています。範囲を「ループ範囲」にして、もう一度書き出しましょう`; };
/** 書き出したWAVを取り寄せて中身を読む。一度合格したファイルは、後の違う書き出しでは置き換えない */
async function exported(x: Signals['api']) {
  if (run()?.lesson !== '11') return; if (/\/(render|export-stems)$/.test(x.path) && x.path.includes(run()!.projectId)) { asked.set(x.result.id, rangeError(x.path, x.body)); return; } if (x.path === '/media/import') return sameWav(x.result.id);
  if (!x.path.startsWith('/jobs/') || x.result?.status !== 'done' || !x.result.result?.url || run()!.vars.wav?.url === x.result.result.url) return;
  const { url, filename } = x.result.result, bad = asked.get(x.result.id) ?? '書き出した範囲を確かめられません。もう一度書き出しましょう', put = (w: any) => { if (w.ok || !run()?.vars.wav?.ok) setVar('wav', w); };
  try { put(bad ? { ok: false, text: bad, url, filename } : await checkWav(url, filename)); } catch (e: any) { put({ ok: false, text: `書き出したファイルを読めません: ${e.message}` }); }
}
/** 読み込んだファイルが、書き出したWAVと1バイトも違わないか */
async function sameWav(id: string) {
  const w = run()!.vars.wav; if (!w?.url) return;
  try { const [a, b] = await Promise.all([raw('GET', w.url), raw('GET', `/media/${id}/original`)].map(async r => new Uint8Array(await (await r).arrayBuffer()))); setVar('same', { id, ok: a.length === b.length && a.every((v, i) => v === b[i]) }); } catch { setVar('same', { id, ok: false }); }
}

// ---- AIの編集を探す ----
let txBusy = false, txSeen = '';
/** 履歴から、音を短くして2 dB下げた1つのトランザクションを見つける。AI接続時はactorがaiのものだけを見る。当てはまらない編集があれば、理由を txNote に残す */
async function findTx() {
  const r = run()!, k = `${r.projectId}:${useProject.getState().revision}:${r.vars.ai}:${r.vars.tx ?? ''}`; if (txBusy || txSeen === k) return; txBusy = true; txSeen = k;
  try {
    const all: any[] = (await (await raw('GET', `/projects/${r.projectId}/history?limit=200`)).json()).history, ai = r.vars.ai !== false;
    if (r.vars.tx) { setVar('txUndone', !!all.find(x => x.id === r.vars.tx)?.undone); return; }
    // 控えに戻した時は、それより前の編集を数えない
    const back = all.findIndex(x => x.kind === 'restore'), list = (back < 0 ? all : all.slice(0, back)).filter(x => x.kind === 'edit' && !x.undone), mine = ai ? list.filter(x => x.actor === 'ai') : list; let short = false, vol = false;
    for (const h of mine) {
      const t = await (await raw('GET', `/projects/${r.projectId}/history/${h.id}`)).json(), f = (end: string) => t.changes.find((c: any) => c[0][0] === 'tracks' && c[0][1] === r.refs.piko && c[0].at(-1) === end), a = f('decay_ms'), b = f('volume_db');
      if (a && b && a[2] < a[1] && Math.abs(b[2] - b[1] + 2) < .06) { const v = run(); if (v?.projectId === r.projectId) update({ vars: { ...v.vars, tx: h.id, txUndone: false, txNote: undefined, txLabel: `音の長さ ${a[1]} → ${a[2]} ms、音量 ${b[1]} → ${b[2]} dB`, before: { decay: a[1], volume: b[1] } } }); return; }
      if (a && b) { if (run()?.projectId === r.projectId) setVar('txNote', 'AIの編集が届きましたが、指示と値が違います。「音を短く、音量を2 dB下げて」と、もう一度頼みましょう。'); return; }
      short ||= !!a; vol ||= !!b;
    }
    if (run()?.projectId === r.projectId) setVar('txNote', !ai ? undefined : short && vol ? 'AIの編集が、2回に分かれて届きました。1回で取り消せるように「一括で」と頼み直しましょう。' : short || vol ? `AIの編集が届きましたが、${short ? '「音の長さ」だけで、音量' : '音量だけで、「音の長さ」'}が変わっていません。両方を「一括で」と頼み直しましょう。` : mine.length ? 'AIの編集が届きましたが、Piko Pikoの「音の長さ」と音量は変わっていません。対象のトラックを伝えて、もう一度頼みましょう。' : list.length ? '画面などからの操作は見つかりましたが、AIの編集ではありません。Claude Codeから指示を送りましょう。' : undefined);
  } catch { setTimeout(() => { txSeen = ''; }, 2000); /* 少し待って調べ直す */ } finally { txBusy = false; }
}

// ---- 手順の出入り ----
/** オートメーションの欄を開き、そのトラックと曲の先頭が見える所まで動かす */
const laneView = (d: Project, id: string, lane: string) => { let y = 0; for (const r of trackTree(d)) { if (r.id === id) break; y += r.t.height; } return { showAutomation: lane ? { [id]: lane } : {}, scrollTick: 0, scrollY: y }; };
const pick = (r: Run, s: Step) => { const p: NonNullable<Step['pick']> = { ...lessonOf(r.lesson).init, ...s.pick }, d = doc(), t = p.track && (r.refs[p.track] ?? r.vars[p.track]), c = p.clip && (r.refs[p.clip] ?? r.vars[p.clip]); setUI({ ...(t && d.tracks[t] ? { trackId: t, samplerId: d.tracks[t].sampler_id ?? null, zoneId: null, ...(p.lane !== undefined ? laneView(d, t, p.lane) : {}) } : {}), ...(c && d.clips[c] ? { clipIds: [c] } : {}), editMediaId: null }); };
const marks = (s: Step | null) => { const m = materials?.five, a = s?.mark && m?.[s.mark]; useMarks.setState(a ? { media: m!.media_id, items: [{ start: a[0], end: a[1], label: s!.mark === 'rest' ? '60 msの休み' : '小さな雑音', color: s!.mark === 'rest' ? '#E57AA8' : '#E8B04B' }] } : { media: null, items: [] }); };
/** keepBase: 同じ手順を続きから行う時は、始めた時の状態と比べ続ける */
async function enter(id: string, keepBase = false) {
  if (run()!.lesson === '04' || chopping(run()!)) await getSlice(); if (lessonOf(run()!.lesson).voice) setVocal({ scope: 'track', ...(stepOf({ ...run()!, step: id }).check.fn === 'micLevel' ? { check: null } : {}) }); /* 加工は、いつもトラック全体にかける。前のマイクチェックの結果は使わない */ const r = run()!, { exportOptions } = probe.signals; probe = newProbe(); unmet = false; if (exportOptions) probe.signals.exportOptions = exportOptions; /* 開いたままの書き出し画面の設定は、次の手順でも見る */ setAb('A'); if (r.lesson === '06') void ready();
  const vars = { ...r.vars }, mk = { ...r.marks }; if (id === 'copy') delete vars.copied; if (r.lesson === '10' && (id === 'edit' || id === 'demo')) { for (const k of ['tx', 'txUndone', 'txLabel', 'before']) delete vars[k]; delete mk[id]; } // 履歴から探し直す
  set({ result: { ok: false }, confirmed: false, missing: false, notice: null }); update({ step: id, vars, marks: mk, ...(keepBase ? {} : { base: { doc: doc(), slices: r.lesson === '04' ? cuts() : null, ...(r.lesson === '04' && slice ? { params: slice.params } : {}) } }) }); const s = stepOf(run()!); pick(run()!, s); marks(s);
  if (s.check.fn === 'layer') void preload(run()!.refs[s.check.args!.track], Array.from({ length: 36 }, (_, i) => 48 + i)).catch(fail); // C3〜B5
  if (!r.snaps[id] && !lost(run()!, s, doc())) try { // 壊れた状態は控えに残さない
    const x = await api.post(`/projects/${r.projectId}/snapshots`, { name: 'tutorial:' + id }); const n = run(); if (n?.projectId === r.projectId) update({ snaps: { ...n.snaps, [id]: x.id } }); } catch (e) { fail(e); }
}
async function advance(m: Mark) {
  const r = run()!; if ((m === 'skip' || m === 'demo') && r.marks[r.step] === 'self') m = 'self'; // 前に自分で終えた手順は、見直しで飛ばしても自力のまま
  if (audio.playing && stepOf(r).ab) audio.stop(); update({ marks: { ...r.marks, [r.step]: m } }); const n = run()!, all = lessonOf(n.lesson).steps, i = all.findIndex(s => s.id === n.step), nx = all.slice(i + 1).find(s => applies(s, n.vars));
  if (nx) return enter(nx.id); audio.stop(); audio.closeInput(); marks(null); setAb('A'); const notes = notesOf(n);
  save({ phase: 'done', results: { ...S().results, [n.lesson]: { version: n.version, status: notes.length ? 'assisted' : 'self', notes, at: Date.now() } } });
}
export const passed = () => { const s = S(), r = run(); return !!r && (!!stepOf(r).go || !!r.marks[r.step] || s.result.ok && (!stepOf(r).confirm || s.confirmed)); };
export const next = () => guard('次の手順を準備しています', async () => { const r = run()!; if (stepOf(r).go) { await audio.enable(); if (!audio.enabled) throw new Error('音声を有効にできませんでした。もう一度押してください'); return advance('self'); } if (passed()) await advance(S().result.ok && !(stepOf(r).confirm && !S().confirmed) && (unmet || !r.marks[r.step]) ? 'self' : r.marks[r.step]); });
export const back = () => guard('前の手順を準備しています', async () => { const r = run()!, a = stepsOf(r), i = a.findIndex(s => s.id === r.step); if (i > 0) await enter(a[i - 1].id); });
/** この手順の始めの状態に戻す。控えが無ければ、残っている一番近い手順まで戻る。それより後の手順は、内容が無くなるのでやり直しになる */
export const restore = () => guard('直前の状態に戻しています', async () => {
  const r = run()!, a = stepsOf(r), to = a.slice(0, a.findIndex(s => s.id === r.step) + 1).reverse().find(s => r.snaps[s.id])?.id; if (!to) throw new Error(L('この手順のチェックポイントがありません。「このレッスンをやり直す」を使ってください'));
  audio.stop(); await api.post(`/projects/${r.projectId}/snapshots/${r.snaps[to]}/restore`); await restoreSlice({ ...r, step: to }); await openProject(r.projectId);
  const all = lessonOf(r.lesson).steps, gone = new Set(all.slice(all.findIndex(s => s.id === to)).map(s => s.id)), keep = <V,>(o: Record<string, V>) => Object.fromEntries(Object.entries(o).filter(([k]) => !gone.has(k))) as Record<string, V>;
  update({ marks: keep(r.marks), snaps: { ...keep(r.snaps), [to]: r.snaps[to] } }); await enter(to); toast(L('この手順の始めの状態に戻しました'), 'ok');
});
export const skip = () => guard('続きに必要な状態を用意しています', async () => {
  const s = stepOf(run()!); if (recorder.state !== 'idle') await recorder.stop(); if (s.skipSet) { for (const [k, v] of Object.entries(s.skipSet)) setVar(k, v); return advance('na'); }
  if (s.act && !S().result.ok) await ACTS[s.act.fn](actor(false, run()!.projectId), s.act.args ?? {}); await advance('skip');
});
async function guard(busy: string, f: () => Promise<unknown>) { if (S().busy || !run()) return; set({ busy }); try { await f(); } catch (e) { fail(e); } finally { set({ busy: null }); } }
export const confirmHeard = (v: boolean) => set({ confirmed: v });

// ---- お手本 ----
let token = 0, acting: Promise<unknown> = Promise.resolve(); const stops = new Set<() => void>();
/** 実演を止める。待ち時間はその場で終わらせる。後片付けの前に acting を待つと、残りの操作が練習プロジェクトに届かない */
const halt = () => { token++; for (const f of [...stops]) f(); };
const actor = (demo: boolean, pid: string): Act => { const my = token; return { demo, pid, refs: swap?.refs ?? run()!.refs, get vars() { return swap?.vars ?? run()!.vars; }, materials: materials!, set: (k, v) => { if (swap) swap.vars[k] = v; else setVar(k, v); }, wait: ms => demo ? new Promise((ok, ng) => { const end = () => { clearTimeout(i); stops.delete(end); my === token ? ok() : ng(new Error('stopped')); }, i = setTimeout(end, my === token ? ms : 0); stops.add(end); }) : Promise.resolve() }; };
const remap = (v: any, ids: Record<string, string>): any => typeof v === 'string' ? ids[v] ?? v : Array.isArray(v) ? v.map(x => remap(x, ids)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x, ids)])) : v;
/** 練習プロジェクトの複製を開いて実演する。元のプロジェクトには触れない */
export async function demo() {
  const r = run(); if (!r || S().busy || S().demoing || stepOf(r).noDemo || !stepOf(r).act) return; const s = stepOf(r), my = ++token; set({ busy: 'お手本を準備しています' });
  try {
    audio.stop(); audio.stopPreview(); await audio.enable(); const x = await api.post(`/projects/${r.projectId}/duplicate`, { demo: true }), refs = { ...remap(r.refs, x.ids), ...x.refs }; save({ demo: x.id, look: layout() });
    if (r.refs.session) { await getSlice(); if (!slice) throw new Error('練習用のスライスが見つかりません。「このレッスンをやり直す」を使ってください'); const p = Object.fromEntries(Object.entries(slice.params).filter(([, v]) => v !== null)); refs.session = (await api.post(`/media/${slice.media_id}/auto-slice`, p)).id; }
    swap = { refs, vars: remap(r.vars, x.ids) }; set({ demoing: { step: s.id, projectId: x.id, status: 'run' }, busy: null }); setUI({ dialog: null, slicerSession: null }); const c = actor(true, x.id), show = async () => { await openProject(x.id); pick({ ...r, refs, vars: c.vars }, s); await c.wait(600); await ACTS[s.act!.fn](c, s.act!.args ?? {}); };
    acting = show(); await acting; if (my === token) set({ demoing: { ...S().demoing!, status: 'done' } });
  } catch (e: any) { if (my !== token) return; set({ busy: null }); if (S().demoing) set({ demoing: { ...S().demoing!, status: 'error', error: e.message } }); else fail(e); }
}
/** 複製を消し、元の練習プロジェクトへ戻る。watchedなら見学として次へ進む */
export async function endDemo(watched = false) {
  const d = S().demoing, r = run(); if (!d || !r || S().busy) return; halt(); audio.stop(); audio.stopPreview(); set({ busy: '元の状態に戻しています' });
  try { await acting.catch(() => {}); audio.stop(); audio.stopPreview(); setUI({ dialog: null, slicerSession: null }); await openProject(r.projectId); swap = null; set({ demoing: null }); if (S().look) relook(S().look!); save({ demo: null, look: null }); await api.del(`/projects/${d.projectId}`).catch(() => {}); pick(r, stepOf(r)); if (r.refs.session && r.lesson === '04' && stepOf(r).panel === 'slicer') setUI({ slicerSession: slice?.id ?? r.refs.session }); }
  catch (e) { fail(e); } finally { set({ busy: null }); }
  if (watched) await guard('続きに必要な状態を用意しています', async () => { const s = stepOf(run()!); if (s.act && !passed()) await ACTS[s.act.fn](actor(false, r.projectId), s.act.args ?? {}); await advance('demo'); });
}

// ---- 聴き比べ ----
let switching = false, dry = false;
/** エフェクトの聴き比べの、Bの曲。保存はせず、鳴らすだけ */
const plain = (r: Run, ab: NonNullable<Step['ab']>) => (d: Project): Project => {
  const id = r.refs[ab.track], k = d.tracks[id], fx = ab.fx!; if (!k) return d; const f = fx === 'off' ? null : findFx(k.effects, fx.type), quiet: string[] = ab.mute ? r.vars[ab.mute] ?? [] : [];
  const effects = fx === 'off' ? Object.fromEntries(Object.entries(k.effects).map(([i, e]) => [i, { ...e, bypass: true }])) : f ? { ...k.effects, [f[0]]: { ...f[1], params: { ...f[1].params, ...fx.params } } } : k.effects;
  return { ...d, tracks: { ...d.tracks, ...Object.fromEntries(quiet.filter(i => d.tracks[i]).map(i => [i, { ...d.tracks[i], mute: true }])), [id]: { ...k, effects } } };
};
export function setAb(m: 'A' | 'B') {
  const r = run(); switching = true; if (dry) { dry = false; hear(null); } if (m === 'B' && r && here() && doc() && stepOf(r).ab?.fx) { dry = true; hear(plain(r, stepOf(r).ab!), () => { dry = false; if (!switching) setAb('A'); }); }
  if (r && here() && doc()) { const s = stepOf(r), t = s.ab && r.refs[s.ab.track], i = t ? doc().tracks[t]?.instrument : null; if (s.ab && t && i?.type === 'pack') for (const k of s.ab.keys) audio.live(t, 'inst:' + k, Number(m === 'A' ? i.params[k] : s.ab.bypass?.[k] ?? r.vars.orig?.[t]?.[k] ?? i.params[k])); }
  switching = false; probe.ab.mode = m; skipAb = performance.now() + 500; if (S().ab !== m) set({ ab: m });
}
export const abLevels = () => probe.ab;

// ---- 開始・中断・完了 ----
const LAYOUT = ['showLeft', 'showRight', 'showLower', 'showKeyboard', 'showLyrics', 'lowerTab', 'rightTab', 'metronome', 'countIn', 'grid', 'vocalView'] as const;
const layout = () => ({ ...Object.fromEntries(LAYOUT.map(k => [k, ui()[k]])), velocity: usePlay.getState().velocity });
const relook = (l: Record<string, unknown>) => { const { velocity, ...x } = l as any; setUI({ showLyrics: true, ...x }); audio.metronome(!!x.metronome); if (velocity) setVelocity(velocity); };
const tidy = () => { halt(); if (dry) setAb('A'); audio.stop(); audio.stopPreview(); audio.watch(false); audio.closeInput(); marks(null); setUI({ dialog: null, slicerSession: null }); };
async function activate(r: Run, phase: State['phase']) {
  await loadMaterials(); if (useProject.getState().id !== r.projectId) await openProject(r.projectId); slice = null; probe = newProbe(); audio.watch(true); save({ active: r.lesson, seen: true, runs: { ...S().runs, [r.lesson]: r } }); set({ phase, view: null });
}
/** レッスンを始める。途中のものがあれば続きから、freshなら作り直す */
export const start = (lesson: string, fresh = false) => begin('練習プロジェクトを準備しています', async () => {
  const cur = run(), old = S().runs[lesson], def = lessonOf(lesson), pid = useProject.getState().id, d0 = S().demoing, inside = !!cur && (pid === cur.projectId || !!d0);
  if (recorder.state !== 'idle') await recorder.stop(); const origin = inside ? cur!.origin : useProject.getState().practice ? null : pid, lay = cur ? cur.layout : layout(); tidy(); if (d0) await acting.catch(() => {}); swap = null; set({ demoing: null });
  const drop = async () => { if (d0) { save({ demo: null, look: null }); await api.del(`/projects/${d0.projectId}`).catch(() => {}); } };
  await loadMaterials(); if (old && !fresh && old.version === def.version && await exists(old.projectId)) { await activate({ ...old, origin, layout: lay }, 'play'); await drop(); return resume(); }
  if (def.voice && !materials![def.voice]?.credit) throw new Error(L('歌の素材か、その出典がサーバーにありません')); // 出典を出せない歌は使わない
  const x = await api.post('/tutorial/projects', { lesson, version: def.version }); materials = x.materials; await openProject(x.id); const refs: Refs = x.refs;
  if (def.voice) { setVocal({ scope: 'track', source: 'processed', rangeOnly: false, punchOn: false, check: null }); audio.setDryMonitor(false); } // 自分の声の返しは、いつも切から始める
  const d = doc();
  const orig = Object.fromEntries(Object.entries(d.tracks).flatMap(([i, t]) => t.instrument?.type === 'pack' ? [[i, t.instrument.params]] : []));
  setUI({ showLeft: true, showRight: true, showLower: true, showKeyboard: true, showLyrics: false, lowerTab: lesson === '10' ? 'sampler' : 'mixer', rightTab: 'media', metronome: false, countIn: 1, ...(def.voice ? { vocalView: 'full' as const, grid: '1/8' } : {}) }); audio.metronome(false);
  await activate({ lesson, version: def.version, projectId: x.id, refs, step: def.steps[0].id, vars: { orig, ...(lesson === '04' ? { five: materials!.five.media_id } : {}) }, marks: {}, snaps: {}, base: { doc: d, slices: null }, origin, layout: lay, startedAt: Date.now() }, 'play'); audio.seek(0); await enter(def.steps[0].id); await drop();
  if (old) await api.del(`/projects/${old.projectId}`).catch(() => {});
});
async function begin(busy: string, f: () => Promise<unknown>) { if (S().busy) return; set({ busy }); try { await f(); } catch (e) { fail(e); } finally { set({ busy: null }); } }
const exists = async (id: string) => { try { await raw('GET', `/projects/${id}`); return true; } catch { return false; } };
/** 続きから。前に終えた手順の条件が崩れていれば、その手順へ戻す */
async function resume() {
  const r = run()!, d = doc(), a = stepsOf(r), i = a.findIndex(s => s.id === r.step), bad = a.slice(0, Math.max(0, i)).filter(s => s.keep && r.marks[s.id] && !CHECKS[s.keep.fn](context(r, d), s.keep.args ?? {}).ok), broken = bad[0], to = broken ?? a[i] ?? a[0];
  // 終えた後は何度でも最初から見直せる
  if (r.marks[r.step] && i === a.length - 1 && !broken) { await enter(a[0].id); set({ phase: 'play' }); return; }
  if (broken) { const m = { ...run()!.marks }; for (const s of bad) delete m[s.id]; update({ marks: m }); } const s0 = stepOf({ ...r, step: to.id }); await enter(to.id, !broken && to.id === r.step); set({ phase: 'play', notice: broken ? '前に終えた所が変わっていたので、その手順から続けます。' : null }); if (s0.panel === 'slicer' && r.refs.session) setUI({ slicerSession: r.refs.session });
}
/** 「続きから再開」。ここでのクリックで音声も有効になる */
export const resumeNow = () => guard('続きを準備しています', async () => { await audio.enable(); audio.watch(true); await resume(); });
export const restart = () => { const r = run(); if (r) void start(r.lesson, true); };
/** 練習を閉じて、元の曲へ戻る。続きは残る */
export const leave = (quiet = false) => begin('元の曲に戻っています', async () => {
  const r = run(), d = S().demoing; if (!r) return; if (recorder.state !== 'idle') await recorder.stop(); halt(); if (d) await acting.catch(() => {}); tidy(); swap = null; const away = !d && useProject.getState().id !== r.projectId; set({ demoing: null });
  if (!away) { let ok = false; if (r.origin) try { await openProject(r.origin); ok = true; } catch { /* 元の曲が削除されていた */ } if (!ok) { if (r.origin) toast(L('元の曲が見つからないため、別の曲を開きます')); const p = (await api.get('/projects')).projects.find((x: any) => !x.practice); if (p) await openProject(p.id); else await newProject({ name: '新規プロジェクト' }); } }
  relook(r.layout); if (d) await api.del(`/projects/${d.projectId}`).catch(() => {});
  const done = S().phase === 'done'; save({ active: null, demo: null, look: null }); set({ phase: null }); if (!quiet && !done) toast(L('中断しました。続きは「ヘルプ」→「チュートリアル…」から再開できます'), 'ok');
});
/** 別の曲を開いた時に、練習へ戻る */
export const returnTo = () => guard('練習に戻っています', async () => { const r = run()!, done = S().phase === 'done'; audio.stop(); await activate(r, done ? 'done' : 'play'); if (!done) await resume(); });
/** 練習した曲を、普通のプロジェクトとして残す */
export const keepAsOwn = () => begin('自分の曲として複製しています', async () => {
  const r = run(); if (!r) return; tidy(); const x = await api.post(`/projects/${r.projectId}/duplicate`, { name: doc().name.replace(/^練習 \d+ /, '') }); await openProject(x.id); relook(r.layout); save({ active: null }); set({ phase: null }); toast(L('「{n}」として複製しました。元の曲は「ファイル」→「プロジェクトを開く…」から開けます', { n: x.name }), 'ok');
});
/** 進み具合と練習プロジェクトをすべて消す。自分の曲と素材には触れない */
export const resetAll = async () => {
  if (run()) await leave(true); await begin('練習の記録を消しています', async () => { const cur = useProject.getState().id; for (const x of Object.values(S().runs)) if (x.projectId !== cur) await api.del(`/projects/${x.projectId}`).catch(() => {}); set({ ...empty(), seen: true }); persist(); toast(L('練習の記録と練習プロジェクトを消しました'), 'ok'); });
};
export const closeWelcome = () => save({ seen: true });
export const openLessons = (view = 'lessons') => set({ view });
export const closeView = () => set({ view: null });

/** 起動時。練習の途中だったら、その状態を開いて再開を待つ(音は鳴らさない) */
export async function resumeOnBoot(): Promise<boolean> {
  const r = run(); if (S().demo) { const i = S().demo!; if (S().look) relook(S().look!); save({ demo: null, look: null }); await api.del(`/projects/${i}`).catch(() => {}); if (localStorage.getItem('waveforge-last') === i) localStorage.removeItem('waveforge-last'); }
  if (!r) return false; if (r.version !== lessonOf(r.lesson)?.version || !await exists(r.projectId)) { if (r.origin) localStorage.setItem('waveforge-last', r.origin); save({ active: null }); return false; }
  const end = stepsOf(r).at(-1)!.id, phase = r.step === end && r.marks[end] && S().results[r.lesson] ? 'done' : 'resume', last = localStorage.getItem('waveforge-last');
  if (last && last !== r.projectId && await exists(last)) { await openProject(last); set({ phase }); return true; } // 別の曲へ移っていた時は、その曲のまま「練習に戻る」を出す
  await activate(r, phase); return true;
}
/** レッスン04では、「5つの音」をどこから開いても練習用のスライスを使う。別の素材はそのまま開く */
useUI.subscribe((u, p) => {
  const r = run(), s = u.slicerSession; if (r && s && s !== p.slicerSession && r.lesson !== '04' && here() && chopping(r)) return loadSlice(); if (s === p.slicerSession || !s || !r || r.lesson !== '04' || S().phase !== 'play' || !here()) return; if (s === r.refs.session) return loadSlice();
  void api.get<SliceSession>(`/slice-sessions/${s}`).then(x => { if (x.media_id === materials?.five.media_id && ui().slicerSession === s && here() && run()!.refs.session === r.refs.session) setUI({ slicerSession: r.refs.session }); }).catch(() => {});
});

// ---- カードのボタン ----
const importFile = (f: File) => setUI({ dialog: { type: 'import', files: [f] } });
const copy = async (text: string) => { await navigator.clipboard.writeText(text); };
export const BUTTONS: Record<string, (c: Call) => Promise<void>> = {
  micOpen: async () => { setVar('micError', undefined); try { await audio.openInput(); setVar('mic', true); } catch (e: any) { setVar('micError', e?.name === 'NotAllowedError' ? 'マイクが許可されませんでした。「練習素材で続ける」を選べます。許可し直すには、ブラウザのサイト設定を開きます。' : e?.name === 'NotFoundError' ? 'マイクが見つかりません。「練習素材で続ける」を選べます。' : `マイクを開けません: ${e.message}`); } },
  micSkip: async () => { audio.closeInput(); setVar('mic', false); },
  placeTake: async () => ACTS.placeTake(actor(false, run()!.projectId), {}),
  placeVoice: async () => ACTS.placeVoice(actor(false, run()!.projectId), {}),
  phrase: async b => ACTS.phrase(actor(false, run()!.projectId), b.args!),
  trim: async () => ACTS.trim(actor(false, run()!.projectId), {}),
  autoSet: async b => ACTS.auto(actor(false, run()!.projectId), b.args!),
  videoLoad: async () => { if (ui().dialog) setUI({ dialog: null }); await ACTS.videoLoad(actor(false, run()!.projectId), {}); },
  openVideo: async () => { const v = run()!.vars, media = await api.get(`/media/${v.video}`); setUI({ slicerSession: null, dialog: { type: 'video', media, ...(v.range?.media === v.video ? { range: [v.range.start, v.range.end] } : {}) } }); },
  five: async () => { await toFive(run()!.refs.session, materials!.five); await getSlice(); },
  openSlicer: async () => { const r = run()!, s = r.refs.session ?? r.vars.session; if (!s) throw new Error(L('まだ自動スライスをしていません。前の手順に戻りましょう')); setUI({ slicerSession: s }); },
  mcpTest: async () => { setVar('mcpError', undefined); setVar('ai', undefined); try { const x = await api.post('/tutorial/mcp-test'); if (x.ok) { setVar('mcpTools', x.tools); setVar('ai', true); } else setVar('mcpError', x.message); } catch (e: any) { setVar('mcpError', `接続テストを実行できません: ${e.message}`); } },
  aiOff: async () => { setVar('ai', false); },
  copyId: async () => { await copy(run()!.projectId); toast('練習プロジェクトIDをコピーしました', 'ok'); },
  copyPrompt: async () => { await copy(promptFor(run()!.projectId)); setVar('copied', true); },
  aiDemo: async () => { if (!run()!.vars.tx) await ACTS.aiDemo(actor(false, run()!.projectId), {}); },
  wavLoad: async () => { const w = run()!.vars.wav; if (!w?.url) throw new Error('先に書き出しを行いましょう'); importFile(new File([await (await fetch(w.url)).blob()], w.filename, { type: 'audio/wav' })); },
};
export const press = (b: Call) => begin('処理しています', () => BUTTONS[b.fn](b));
