/** シェル全体で使う操作。メニュー・ショートカット・右クリックから共通で呼ぶ。 */
import { barPosition, clipEndTick, divisionTicks, projectEndTick, type Clip, type Project } from '@engine';
import { api } from '../api/client.ts';
import type { Media } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { t } from '../i18n.ts';
import { cmd, doc, exec, parentOf, tempo, trackTree, useProject, type Command } from '../stores/project.ts';
import { run, setUI, toast, ui } from '../stores/ui.ts';
import { moveCommands, type Drop } from './groups.ts';
import { recorder } from './recorder.ts';
export { moveCommands, type Drop };

export const MIDI_TYPES = ['midi', 'instrument', 'sampler'];
export const accepts = (type: string, clip: string) => clip === 'audio' ? type === 'audio' : MIDI_TYPES.includes(type);
export const gridTicks = () => divisionTicks(ui().grid) || 960;
export const snapTick = (v: number, off = false) => { const g = gridTicks(); return Math.max(0, ui().snap && !off ? Math.round(v / g) * g : Math.round(v)); };
export const barTicks = (at = 0) => { const p = barPosition(doc().time_signatures, at); return p.num * 3840 / p.den; };
export const selectedClips = () => { const c = doc()?.clips ?? {}; return ui().clipIds.filter(i => c[i]); };

/** 歌声の素材ID → 素材の先頭から、元のMIDIクリップの頭までのフレーム数。素材の頭には短い余白があり、クリップの端ではなくこの位置を拍に合わせる */
export const leads = new Map<string, number>();
const leadOf = (c: Clip) => c.type === 'audio' && !c.reverse ? leads.get(c.media_id) : undefined;
/** 拍に合わせる位置。歌声は元のクリップの頭、それ以外はクリップの左端 */
export function headTick(c: Clip, tm = tempo()) { const l = leadOf(c); return l == null || c.type !== 'audio' ? c.start : Math.max(0, Math.round(tm.toTick(Math.max(0, tm.toSec(c.start) + (l - c.offset) * c.stretch / 48000)))); }
/** ずらした後の位置。歌声の余白が曲の頭より前に出る時は、その分を切る */
export function shifted(c: Clip, d: number, tm = tempo()): { start: number; offset?: number; length?: number } {
  const s = Math.round(c.start + d); if (s >= 0 || c.type !== 'audio' || leadOf(c) == null) return { start: Math.max(0, s) };
  const cut = Math.min(c.length - 16, Math.round(tm.toSec(-s) * 48000 / c.stretch)); return { start: 0, offset: c.offset + cut, length: c.length - cut };
}

let clipboard: { clips: Clip[]; start: number } | null = null;
export const hasClipboard = () => !!clipboard;
export function copy() {
  const d = doc(), ids = selectedClips(); if (!ids.length) return false;
  const clips = ids.map(i => structuredClone(d.clips[i])); clipboard = { clips, start: headTick(clips.reduce((a, c) => c.start < a.start ? c : a)) }; toast(t('{n}個のクリップをコピーしました', { n: clips.length })); return true;
}
/** コピーした時点の内容から、クリップを作り直すコマンド列を組み立てる */
export function pasteCommands(clips: Clip[], shift: number, trackOf: (c: Clip) => string, base = 0): Command[] {
  const out: Command[] = [];
  for (const c of clips) {
    const track_id = trackOf(c), to = shifted(c, shift), start = to.start, ref = `$${base + out.length}.clip_id`;
    if (c.type === 'audio') {
      out.push(cmd('create_audio_clip', { track_id, media_id: c.media_id, start, offset: to.offset ?? c.offset, length: to.length ?? c.length, name: c.name, gain_db: c.gain_db, timebase: c.timebase, muted: c.muted }));
      out.push(cmd('update_clip', { clip_id: ref, fade_in: c.fade_in, fade_out: c.fade_out, reverse: c.reverse, stretch: c.stretch, pitch: c.pitch, ...(c.color ? { color: c.color } : {}) }));
    } else {
      out.push(cmd('create_midi_clip', { track_id, start, length: c.length, name: c.name, notes: Object.values(c.notes) }));
      if (c.muted || c.color) out.push(cmd('update_clip', { clip_id: ref, muted: c.muted, ...(c.color ? { color: c.color } : {}) }));
      for (const [controller, points] of Object.entries(c.cc)) out.push(cmd('set_cc', { clip_id: ref, controller, points }));
    }
    for (const e of Object.values(c.effects ?? {}).sort((a, b) => a.order - b.order)) { const sc = String(e.params.sidechain ?? ''); out.push(cmd('add_effect', { clip_id: ref, type: e.type, mix: e.mix, bypass: e.bypass, params: sc && !doc().tracks[sc] ? { ...e.params, sidechain: '' } : e.params })); }
  }
  return out;
}
export async function paste(at = audio.tick()) {
  if (!clipboard) return; const d = doc(), sel = ui().trackId, one = new Set(clipboard.clips.map(c => c.track_id)).size === 1;
  const ok = clipboard.clips.every(c => (one && sel && accepts(d.tracks[sel]?.type, c.type)) || d.tracks[c.track_id]);
  if (!ok) return toast(t('貼り付け先のトラックを選択してください'), 'error');
  const r = await exec(pasteCommands(clipboard.clips, snapTick(at) - clipboard.start, c => one && sel && accepts(d.tracks[sel]?.type, c.type) ? sel : c.track_id), t('貼り付け'));
  if (r) setUI({ clipIds: r.results.map(x => x?.clip_id).filter((x, i, a) => x && a.indexOf(x) === i) });
}
export async function removeSelection() {
  const ids = selectedClips(), r = ui().range;
  if (ids.length) { if (await exec(cmd('delete_clips', { clip_ids: ids }), t('クリップを削除'))) setUI({ clipIds: [] }); }
  else if (r?.trackIds.length) { if (await exec(cmd('silence_range', { track_ids: r.trackIds, start: r.start, end: r.end }), t('範囲を無音化'))) setUI({ range: null }); }
  else await deleteTracks(selectedTracks());
}
export async function cut() { if (copy()) await removeSelection(); }
export async function duplicate() {
  const ids = selectedClips(), r = ui().range, tr = ui().trackId;
  if (ids.length) { const x = await exec(cmd('duplicate_clips', { clip_ids: ids }), t('クリップを複製')); if (x) setUI({ clipIds: x.results[0].clip_ids }); }
  else if (r) await exec(cmd('duplicate_region', { start: r.start, end: r.end, track_ids: r.trackIds }), t('範囲を複製'));
  else if (tr && doc().tracks[tr]?.type !== 'master') await exec(cmd('duplicate_track', { track_id: tr }), t('トラックを複製'));
}
export const selectAll = () => setUI({ clipIds: Object.keys(doc().clips), range: null });
export async function splitAt(tick: number, ids?: string[]) {
  const d = doc(), tm = tempo(), sel = ids ?? selectedClips(), pool = sel.length ? sel : Object.keys(d.clips).filter(i => !ui().trackId || d.clips[i].track_id === ui().trackId);
  const hit = pool.filter(i => d.clips[i].start < tick && clipEndTick(d.clips[i], tm) > tick);
  if (!hit.length) return toast(t('その位置に分割できるクリップがありません'));
  await exec(hit.map(clip_id => cmd('split_clip', { clip_id, ticks: [Math.round(tick)] })), t('クリップを分割'));
}
export async function join() { const ids = selectedClips(); if (ids.length > 1) { const r = await exec(cmd('join_clips', { clip_ids: ids }), t('クリップを結合')); if (r) setUI({ clipIds: [r.results[0].clip_id] }); } }
export async function crossfade() { const [a, b] = selectedClips(); if (a && b) await exec(cmd('crossfade_clips', { clip_a: a, clip_b: b }), t('クロスフェード')); }
export const updateClips = (p: Record<string, unknown>, label: string, only?: 'audio' | 'midi') => { const d = doc(), ids = selectedClips().filter(i => !only || d.clips[i].type === only); return ids.length ? exec(ids.map(clip_id => cmd('update_clip', { clip_id, ...p })), label) : Promise.resolve(null); };

export async function addTrack(type: string, extra: Record<string, unknown> = {}) { const r = await exec(cmd('create_track', { type, ...extra }), t('トラックを追加')); if (r) setUI({ trackId: r.results[0].track_id, clipIds: [], range: null }); return r?.results[0].track_id as string | undefined; }
/** 選んでいるトラック。表示する順 */
export const selectedTracks = () => { const d = doc(), { trackId, trackIds } = ui(); return !d || !trackId || !d.tracks[trackId] ? [] : trackIds.includes(trackId) ? trackTree(d).map(n => n.id).filter(i => trackIds.includes(i)) : [trackId]; };
export async function deleteTracks(ids: string[]) { const a = ids.filter(i => doc().tracks[i] && doc().tracks[i].type !== 'master'); if (a.length < 2) { if (a[0]) await deleteTrack(a[0]); return; } if (await exec(a.map(i => cmd('delete_track', { track_id: i })), t('トラックを削除'))) setUI({ trackId: null, trackIds: [], clipIds: [] }); }
const nameOf = (i: string) => doc().tracks[i]?.name ?? '';
/** 折りたたみの状態は見た目だけなので、曲ではなくブラウザに覚える */
export const foldKey = (id: string) => `${useProject.getState().id}:${id}`;
export const toggleFold = (id: string) => { const k = foldKey(id), f = ui().folded; setUI({ folded: f.includes(k) ? f.filter(x => x !== k) : [...f, k] }); };
export function groupTracks(ids = selectedTracks()) {
  const d = doc(), a = ids.filter(i => d.tracks[i] && d.tracks[i].type !== 'master'); if (!a.length) return toast(t('グループにするトラックを選んでください。Ctrl+クリックやShift+クリックで複数選べます'));
  prompt(t('グループ名'), `${t('グループ')} ${Object.values(d.tracks).filter(x => x.type === 'group').length + 1}`, name => void exec(cmd('group_tracks', { track_ids: a, ...(name.trim() ? { name: name.trim() } : {}) }), t('トラックをグループにする')).then(r => { if (!r) return; const x = r.results[0]; setUI({ trackId: x.track_id, trackIds: [], clipIds: [], range: null }); if (x.rerouted.length) toast(t('元の出力先を通らなくなったため、音が変わることがあります: {n}', { n: x.rerouted.map(nameOf).join(', ') })); }));
}
export async function ungroup(id = ui().trackId) { const g = id && doc().tracks[id]; if (!g || g.type !== 'group') return toast(t('解除するグループを選んでください')); const r = await exec(cmd('ungroup_tracks', { track_id: id }), t('グループを解除')); if (!r) return; setUI({ trackId: r.results[0].track_ids[0] ?? null, trackIds: r.results[0].track_ids }); if (r.results[0].lost.length) toast(t('グループに付いていた音量やエフェクトも無くなりました。Ctrl+Zで戻せます')); }
export async function moveTracks(ids: string[], to: string, where: Drop) {
  const d = doc(), a = moveCommands(d, ids, to, where); if (!a?.length) return; const moved = a.filter(c => c.type === 'update_track').map(c => (c.parameters as any).track_id as string), g = where === 'into' ? to : parentOf(d, to);
  if (await exec(a, t(moved.length ? g ? 'グループに入れる' : 'グループから外す' : 'トラックを並べ替え')) && moved.length) toast(t(g ? '「{n}」を「{g}」に入れました。音もこのグループを通ります' : '「{n}」をグループから外しました', { n: moved.map(nameOf).join(', '), g: g ? nameOf(g) : '' }));
}
export async function deleteTrack(id: string) { if (doc().tracks[id]?.type === 'master') return; if (await exec(cmd('delete_track', { track_id: id }), t('トラックを削除')) && ui().trackId === id) setUI({ trackId: null, clipIds: [] }); }
export const toggle = (k: 'mute' | 'solo' | 'record_arm' | 'monitor', id = ui().trackId) => { const x = id && doc().tracks[id]; if (x && !(x.type === 'master' && k !== 'mute')) void exec(cmd('update_track', { track_id: id, [k]: !x[k] })); };

/** 素材をオーディオトラックに置く。トラック指定が無ければ作る。 */
export async function placeMedia(m: { id: string; name: string; start?: number; end?: number }, start = snapTick(audio.tick()), trackId?: string | null) {
  const d = doc(), clip = { media_id: m.id, name: m.name, start, ...(m.start != null || m.end ? { offset: m.start ?? 0 } : {}), ...(m.end ? { length: m.end - (m.start ?? 0) } : {}) };
  const r = trackId && d.tracks[trackId]?.type === 'audio' ? await exec(cmd('create_audio_clip', { track_id: trackId, ...clip }), t('素材を配置'))
    : await exec([cmd('create_track', { type: 'audio', name: m.name.slice(0, 100) }), cmd('create_audio_clip', { track_id: '$0.track_id', ...clip })], t('素材をトラックに配置'));
  if (r) { const id = r.results.at(-1).clip_id; setUI({ clipIds: [id], trackId: doc().clips[id]?.track_id ?? null, editMediaId: null }); }
}
export async function makeSampler(m: { id: string; name: string; start?: number; end?: number }) {
  toast(t('音程を解析してサンプラーを作成しています…'));
  const r = await exec(cmd('create_sampler', { name: m.name.slice(0, 100), create_track: true, zones: [{ media_id: m.id, start: m.start ?? 0, end: m.end ?? 0 }] }), t('サンプラーを作成')); if (!r) return;
  const x = r.results[0], det = x.detected?.[0]; setUI({ trackId: x.track_id, samplerId: x.sampler_id, zoneId: x.zone_ids[0], clipIds: [], lowerTab: 'sampler', showLower: true, showKeyboard: true });
  toast(det?.midi_note != null ? t('ルート音 {n} ({c} cents) に設定しました。鍵盤で演奏できます', { n: det.note, c: det.cents.toFixed(1) }) : t('音程を判定できなかったため、ルート音はC4です。サンプラー画面で変更できます'), det?.midi_note != null ? 'ok' : 'info');
}
export async function openSlicer(id: string) { toast(t('音声を解析しています…')); const s = await run(api.post(`/media/${id}/auto-slice`, {})); if (s) setUI({ slicerSession: s.id }); }
export async function deleteMedia(m: Media) { if (await run(api.del(`/media/${m.id}`).then(() => true))) { useProject.setState(s => ({ mediaTick: s.mediaTick + 1 })); toast(t('「{n}」を削除しました', { n: m.name })); } }

export const toStart = () => { audio.seek(0); setUI({ scrollTick: 0 }); };
export const step = (dir: 1 | -1) => { const b = barTicks(audio.tick()), p = audio.tick() / b; audio.seek((dir > 0 ? Math.floor(p + 1.001) : Math.ceil(p - 1.001)) * b); };
export const playStop = () => { if (recorder.state !== 'idle') void recorder.stop(); else audio.toggle(); };
export const stopAll = () => { if (recorder.state !== 'idle') return void recorder.stop(); if (audio.playing) audio.stop(); else audio.seek(0); audio.stopPreview(); };
export const zoom = (k: number, x = 200) => { const u = ui(), px = Math.min(2, Math.max(.0005, u.pxPerTick * k)); setUI({ pxPerTick: px, scrollTick: Math.max(0, u.scrollTick + x / u.pxPerTick - x / px) }); };
export const zoomFit = (w: number) => setUI({ pxPerTick: Math.min(.5, Math.max(.0005, w / Math.max(3840 * 4, projectEndTick(doc()) * 1.05))), scrollTick: 0 });
export const loopSelection = () => { const d = doc(), tm = tempo(), r = ui().range, ids = selectedClips(); const s = r?.start ?? Math.min(...ids.map(i => d.clips[i].start)), e = r?.end ?? Math.max(...ids.map(i => clipEndTick(d.clips[i], tm))); if (Number.isFinite(s) && e > s) void exec(cmd('set_loop', { enabled: true, start: s, end: e }), t('選択範囲をループ')); else toast(t('範囲またはクリップを選択してください')); };
export const prompt = (title: string, value: string, onOk: (v: string) => void) => setUI({ dialog: { type: 'prompt', title, value, onOk } });
export const formatBar = (p: Project, tick: number) => { const b = barPosition(p.time_signatures, tick); return `${String(b.bar).padStart(3, '0')}.${b.beat}.${String(b.tick).padStart(3, '0')}`; };
export const formatTime = (s: number) => { const ms = Math.floor(s * 1000 + 1e-6); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
