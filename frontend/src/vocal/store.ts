/** ボーカルの画面の状態と操作。編集は必ず exec() を通し、聴き比べは audio/hear.ts で曲を変えずに鳴らす。 */
import type { AudioClip, Project } from '@engine';
import { create } from 'zustand';
import { api, waitJob } from '../api/client.ts';
import type { Media, SliceSession } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { hear, hearing } from '../audio/hear.ts';
import { t } from '../i18n.ts';
import { autoSlice } from '../sampler/InstrumentBrowser.tsx';
import { barTicks, makeSampler } from '../shell/actions.ts';
import { recorder } from '../shell/recorder.ts';
import { cmd, doc, exec, tempo, useProject } from '../stores/project.ts';
import { fail, setUI, toast, ui, useUI } from '../stores/ui.ts';
import { findFx, KNOBS, knobSets, knobValue, TEMP, withChain, withKnob, type ChainItem, type Effects } from './knobs.ts';
import type { MicReport } from './live.ts';

export type Panel = 'record' | 'tune' | 'pitch' | 'character' | 'harmony' | 'effects' | 'presets';
export interface Preset { id: string; name: string; name_ja: string; description_ja: string; builtin: boolean; chain: ChainItem[] }
/** 適用の前(a)と後(b)の聴き比べ。applied=trueなら、曲にはbが入っている */
export interface Compare { at: string; name: string; id: string; a: Effects; b: Effects; side: 'a' | 'b'; applied: boolean }
export interface Punch { start: number; end: number }
export type Source = 'dry' | 'tuned' | 'processed';
interface State {
  panel: Panel; /** 加工をかける相手 */ scope: 'track' | 'clip'; presets: Preset[] | null; presetError: string | null; compare: Compare | null; fxOpen: string | null;
  /** 録り直す範囲(tick) */ punch: Punch | null; punchOn: boolean; /** 何小節前から鳴らすか */ pre: number; /** 前のテイクに重ねて録る */ takes: boolean;
  check: null | 'quiet' | 'voice' | MicReport; source: Source; rangeOnly: boolean; sending: { what: string; progress: number } | null;
}
export const useVocal = create<State>(() => ({ panel: 'record', scope: 'track', presets: null, presetError: null, compare: null, fxOpen: null, punch: null, punchOn: false, pre: 1, takes: true, check: null, source: 'processed', rangeOnly: false, sending: null }));
const S = useVocal.getState, set = (p: Partial<State>) => useVocal.setState(p);
export const setVocal = set;

// ---- 加工をかける相手 ----
/** at はエンジンのチャンネル名(トラックのID、またはclip:<ID>) */
export interface Target { at: string; ref: { track_id: string } | { clip_id: string }; trackId: string; clipId: string | null; effects: Effects }
const NONE: Effects = {};
export function targetIn(d: Project | null, trackId: string | null, clipIds: string[], scope: State['scope']): Target | null {
  const k = trackId && d?.tracks[trackId]; if (!d || !trackId || !k || k.type !== 'audio') return null;
  const c = clipIds.find(i => d.clips[i]?.type === 'audio' && d.clips[i].track_id === trackId) ?? null;
  return c && scope === 'clip' ? { at: 'clip:' + c, ref: { clip_id: c }, trackId, clipId: c, effects: d.clips[c].effects ?? NONE } : { at: trackId, ref: { track_id: trackId }, trackId, clipId: c, effects: k.effects };
}
export function useTarget() { const d = useProject(s => s.doc), track = useUI(s => s.trackId), clips = useUI(s => s.clipIds), scope = useVocal(s => s.scope); return targetIn(d, track, clips, scope); }
export const setEffects = (d: Project, at: string, effects: Effects): Project => { if (!at.startsWith('clip:')) return d.tracks[at] ? { ...d, tracks: { ...d.tracks, [at]: { ...d.tracks[at], effects } } } : d; const i = at.slice(5), c = d.clips[i]; return c ? { ...d, clips: { ...d.clips, [i]: { ...c, effects } } } : d; };

// ---- トラック ----
export const openVocal = (panel?: Panel) => { setUI({ lowerTab: 'vocal', showLower: true, ...(panel ? { vocalView: 'full' as const } : {}) }); if (panel) set({ panel }); };
export async function setMode(track_id: string, enabled: boolean) { if (await exec(cmd('set_vocal_mode', { track_id, enabled }), t(enabled ? 'ボーカルモードにする' : '通常モードにする')) && enabled) openVocal(); }
export async function newVocalTrack() { const r = await exec([cmd('create_track', { type: 'audio', name: t('ボーカル') }), cmd('set_vocal_mode', { track_id: '$0.track_id', enabled: true })], t('ボーカル用のトラックを追加')); if (r) { setUI({ trackId: r.results[0].track_id, trackIds: [], clipIds: [], range: null }); openVocal(); } }

// ---- つまみ ----
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
/** 動かしている間の音。エフェクトがあれば値だけを送り、無ければ挿した形の文書を仮に鳴らす。保存はしない */
export function liveKnob(x: Target, name: string, v: number) {
  const f = findFx(x.effects, KNOBS[name].type);
  if (f && !f[1].bypass) { if (S().compare) stopCompare(); const sets = knobSets(name, v); for (const k in sets) audio.live(x.at, `fx:${f[0]}:${k}`, sets[k]); return; }
  if (same(v, knobValue(x.effects, name))) return hear(null); // 元の位置に戻した時は、確定が来ない
  const key = `${x.at}|${name}`; trying.v = v; if (hearing() && trying.key === key) { const sets = knobSets(name, v), id = f ? f[0] : TEMP + KNOBS[name].type; for (const k in sets) audio.live(x.at, `fx:${id}:${k}`, sets[k]); return; } // 2回目からは値だけ送る
  hear(d => { const y = targetOf(d, x.at); return y ? setEffects(d, x.at, withKnob(y, name, trying.v)) : d; }); trying.key = key;
}
/** 仮に挿して鳴らしている、つまみと値 */
const trying = { key: '', v: 0 };
const targetOf = (d: Project, at: string): Effects | null => at.startsWith('clip:') ? d.clips[at.slice(5)] ? d.clips[at.slice(5)].effects ?? NONE : null : d.tracks[at]?.effects ?? null;
export async function setKnob(x: Target, name: string, value: number) {
  const f = findFx(x.effects, KNOBS[name].type), r = await exec(cmd('set_vocal_knob', { ...x.ref, knob: name, value }), t('つまみ: {n}', { n: t(KNOBS[name].label_ja) })); hear(null);
  if (!r && f) for (const k of Object.keys(knobSets(name, 0))) { const e = f[1], v = k === 'mix' ? e.mix : e.params[k]; if (typeof v === 'number') audio.live(x.at, `fx:${f[0]}:${k}`, v); } // 保存できなければ音も戻す
}

// ---- プリセット ----
let asked = 0;
export async function loadPresets() { const n = ++asked; try { const r = await api.get<{ presets: Preset[] }>('/vocal/presets'); if (n === asked) set({ presets: r.presets, presetError: null }); } catch (e: any) { if (n === asked) set({ presetError: e.message ?? String(e) }); } }
const sound = () => { const c = S().compare; if (!c) return; const e = c.side === 'a' ? c.a : c.b; if (c.applied === (c.side === 'b')) quiet(() => hear(null)); else hear(d => setEffects(d, c.at, e), () => { if (!swapping) set({ compare: null }); }); };
let swapping = false; const quiet = (f: () => void) => { swapping = true; try { f(); } finally { swapping = false; } };
export function stopCompare() { if (!S().compare) return; set({ compare: null }); hear(null); }
export function side(s: 'a' | 'b') { const c = S().compare; if (!c || c.side === s) return; set({ compare: { ...c, side: s } }); quiet(sound); }
/** 曲を変えずに、当てた時の音を聴く */
export function tryPreset(x: Target, p: Preset) { const c = S().compare, a = c && !c.applied && c.at === x.at ? c.a : x.effects; set({ compare: { at: x.at, name: p.id, id: p.id, a, b: withChain(a, p.chain), side: 'b', applied: false } }); quiet(sound); if (!audio.playing && recorder.state === 'idle') toast(t('再生すると、プリセットの音で聴けます。曲はまだ変わっていません')); }
export async function applyPreset(x: Target, p: Preset) {
  const c = S().compare, a = c && !c.applied && c.at === x.at ? c.a : x.effects, name = ui().lang === 'ja' ? p.name_ja : p.name;
  const r = await exec(cmd('apply_vocal_preset', { ...x.ref, preset: p.id }), t('ボーカルのプリセット: {n}', { n: name })); if (!r) return;
  const b = targetOf(doc(), x.at) ?? x.effects; quiet(() => hear(null)); set({ compare: { at: x.at, name: p.id, id: p.id, a, b, side: 'b', applied: true } });
  if (r.results[0]?.removed_automation) toast(t('置き換えたエフェクトのオートメーションも消えました。Ctrl+Zで戻せます'));
}
useProject.subscribe((s, p) => { if (s.id !== p.id) set({ compare: null, punch: null, punchOn: false, fxOpen: null }); });
// 適用を元に戻した時や、相手が消えた時は、比べるものが無いので閉じる
useProject.subscribe((s, p) => { const c = S().compare; if (!c || s.doc === p.doc || !s.doc) return; const e = targetOf(s.doc, c.at); if (!e || c.applied && e !== c.b && JSON.stringify(e) === JSON.stringify(c.a)) stopCompare(); });
useUI.subscribe((s, p) => { if (s.trackId !== p.trackId && S().compare && S().compare!.at !== s.trackId) stopCompare(); });

// ---- 録音 ----
export async function monitorMode(track: string, m: 'off' | 'wet' | 'dry') {
  const k = doc().tracks[track]; if (!k) return;
  if (m !== 'off' && !audio.inputOpen) try { await audio.openInput(); } catch (e) { return fail(micError(e)); }
  audio.setDryMonitor(m === 'dry'); if (k.monitor !== (m === 'wet')) await exec(cmd('update_track', { track_id: track, monitor: m === 'wet' }), t('モニター'));
}
export const micError = (e: any) => e?.name === 'NotAllowedError' ? new Error(t('マイクの使用が許可されていません。ブラウザのサイト設定で許可してください')) : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? new Error(t('入力デバイスが見つかりません')) : e;
export function record(track: string) {
  if (recorder.state !== 'idle') return void recorder.stop(); const s = S(), tm = tempo(); if (s.compare) stopCompare();
  const p = s.punchOn && s.punch;
  void recorder.start({ tracks: [track], takes: s.takes, punch: p ? { start: tm.toSec(p.start), end: tm.toSec(p.end), pre: tm.toSec(p.start) - tm.toSec(Math.max(0, p.start - s.pre * barTicks(p.start))) } : null });
}

// ---- 送り先 ----
export type SendTo = 'slicer' | 'sampler' | 'chops' | 'instrument';
/** いまのクリップを素材にして、スライサーやサンプラーに渡す */
export async function send(clipId: string, to: SendTo) {
  if (S().sending) return; const c = doc().clips[clipId] as AudioClip | undefined, r = ui().range, s = S(); if (!c) return; const pid = useProject.getState().id!;
  if (s.rangeOnly && !r) return toast(t('先に、タイムラインで範囲を選択してください'), 'error');
  const step = (what: string, progress = 0) => set({ sending: { what, progress } });
  try {
    step(t('歌声を素材にしています…'));
    const job = await api.post(`/clips/${clipId}/vocal/render`, { source: s.source, ...(s.rangeOnly && r ? { start_tick: Math.round(r.start), end_tick: Math.round(r.end) } : {}) }), out = await waitJob(job.id, p => step(t('歌声を素材にしています…'), p)), m = { id: out.media_id as string, name: out.name as string }; useProject.setState(x => ({ mediaTick: x.mediaTick + 1 }));
    if (useProject.getState().id !== pid) return toast(t('別の曲を開いたため、素材だけを作りました。メディアから使えます'));
    if (to === 'slicer') { step(t('音声を解析しています…')); await autoSlice(m as Media); return; }
    if (to === 'sampler') { step(t('サンプラーを作っています…')); await makeSampler(m); return; }
    step(t('声を切り分けています…')); const ses = await api.post<SliceSession>(`/media/${m.id}/auto-slice`, { preset: 'Vocal Chop' }), on = ses.slices.filter(x => x.enabled);
    if (!on.length) return toast(t('声の区切りが見つかりませんでした。「自動スライスへ」で、しきい値を下げて試しましょう'), 'error');
    let mapping: Record<string, unknown> = { mode: 'chromatic', start_note: 36 };
    if (to === 'instrument') { const v = on.filter(x => x.root_note !== null).sort((a, b) => b.duration_ms - a.duration_ms)[0]; if (!v) return toast(t('音程のはっきりした声が見つからず、楽器にできませんでした。伸ばした声を範囲で選んで試しましょう'), 'error'); mapping = { mode: 'instrument', root_slice_id: v.id }; }
    const q = await api.post(`/slice-sessions/${ses.id}/auto-map`, { project_id: pid, create_track: true, mapping });
    setUI({ trackId: q.track_id, trackIds: [], clipIds: [], samplerId: q.sampler_id, zoneId: null, lowerTab: 'sampler', showLower: true, showKeyboard: true });
    toast(to === 'chops' ? t('{n}個のチョップを鍵盤に並べました', { n: on.length }) : t('声の楽器を作りました。鍵盤で弾けます'), 'ok'); if (q.warnings?.length) toast(q.warnings[0]);
  } catch (e) { fail(e); } finally { set({ sending: null }); }
}
