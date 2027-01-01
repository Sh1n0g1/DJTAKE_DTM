/** お手本と「スキップ」で使う操作。画面と同じコマンドを同じ経路(exec)で実行する。demoの時だけ音を鳴らし、ゆっくり見せる。 */
import { packAssets, packs, type PackDef } from '@engine';
import { api, waitJob } from '../api/client.ts';
import type { Media, SliceSession } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { cmd, doc, exec, tempo, useProject } from '../stores/project.ts';
import { pickMapMode } from '../stores/signals.ts';
import { setUI, ui } from '../stores/ui.ts';
import { slicing, verifyWav } from './checks.ts';
/** 1拍目が小節の頭に来るように、歌を置く */
const placeSong = (track: string, m: Material) => cmd('create_audio_clip', { track_id: track, media_id: m.media_id, start: 0, offset: m.first_beat ?? 0, length: Math.min(m.frames, (m.voice?.[1] ?? m.frames) + 4800) - (m.first_beat ?? 0), name: '練習用の歌' });
import { openVocal, setVocal } from '../vocal/store.ts';
import type { Material, Args, Materials, Refs } from './types.ts';

export interface Act { demo: boolean; refs: Refs; vars: Record<string, any>; materials: Materials; pid: string; set: (k: string, v: unknown) => void; wait: (ms: number) => Promise<void> }
const id = (c: Act, k: string): string => c.refs[k] ?? c.vars[k];
const need = <T,>(x: T | null | undefined): T => { if (!x) throw new Error('操作を実行できませんでした'); return x; };
const pack = (t: string) => { const i = doc().tracks[t]?.instrument; return i?.type === 'pack' ? i : null; };
/** チョップの入った鍵盤(低い順) */
const keysOf = (c: Act) => Object.values(doc().samplers[doc().tracks[id(c, 'chops')]?.sampler_id ?? '']?.zones ?? {}).map(z => z.key_low).sort((x, y) => x - y);
const ear = async (c: Act, media: string, a = 0, b = 0) => { if (!c.demo) return; await audio.preview(media, a, b); await c.wait(b > a ? (b - a) / 48 + 200 : 1600); };
const until = async (f: () => boolean, ms = 5000) => { const t = performance.now(); while (!f() && performance.now() - t < ms) await new Promise(r => setTimeout(r, 40)); };
/** 実録音源は、曲に音符がある鍵の録音しか先に読み込まれず、鍵盤で弾くと最初の1打が鳴らない。弾く前に読み込んでおく */
export async function preload(track: string, notes: number[]) {
  const i = pack(track); if (!i || packs[i.instrument_id]?.kind !== 'sampled') return; await audio.enable();
  const d = await api.get<PackDef>(`/instruments/${encodeURIComponent(i.instrument_id)}/definition`); await Promise.all(packAssets(d, notes).map(k => audio.load(k)));
}
export const sessionOf = async (media: string, params: Record<string, unknown>) => (await api.post(`/media/${media}/auto-slice`, params)).id as string;
/** 動画をサーバーから受け取り、画面の読み込みと同じファイルとして扱う */
export const videoFile = async () => new File([await (await fetch('/api/v1/tutorial/video')).blob()], 'practice-video.webm', { type: 'video/webm' });
/** 書き出して、中身を検証する。ループ範囲は2小節 */
export async function checkWav(url: string, filename: string) {
  const l = doc().loop, frames = Math.round((l.end - l.start) / 960 * 60 / doc().tempo_map[0].bpm * 48000), b = await (await fetch(url)).arrayBuffer(); return { ...verifyWav(b, { bits: 24, rate: 48000, frames }), url, filename };
}
const tuneTo = (session: string, params: Record<string, unknown>) => api.post(`/slice-sessions/${session}/reanalyze`, { params }), tune = (c: Act, body: Record<string, unknown>) => tuneTo(id(c, 'session'), body);

/** 5つの音の分割が崩れていたら直す。手で動かした境界を残すため、まず結合と削除で直し、足りない音がある時だけ検出し直す */
export async function toFive(session: string, m: Materials[string]) {
  const p = `/slice-sessions/${session}`, look = (s: SliceSession) => slicing(s.slices, m.sounds!, m.noise), five = (s: SliceSession) => { const k = look(s); return k.count === 5 && k.found === 5 && k.split < 0 && !k.joined; };
  let s = await api.get<SliceSession>(p); if (five(s)) return;
  const [lo, hi] = m.threshold_range ?? [-45, -35], v = Math.round((lo + hi) / 2), again = async () => { await tuneTo(session, { threshold_db: v, release_threshold_db: v, min_silence_ms: 100 }); s = await api.patch<SliceSession>(p, { op: 'reset' }); };
  if (look(s).found < 5 || look(s).joined) await again();
  const on = (q: { start: number; end: number }) => s.slices.filter(x => x.enabled && Math.min(x.end_frame, q.end) - Math.max(x.start_frame, q.start) > 480);
  for (const q of m.sounds!) { const l = on(q); if (l.length > 1) s = await api.patch<SliceSession>(p, { op: 'merge', ids: l.map(x => x.id) }); }
  const extra = s.slices.filter(x => x.enabled && !m.sounds!.some(q => on(q).includes(x))); if (extra.length) s = await api.patch<SliceSession>(p, { op: 'remove', ids: extra.map(x => x.id) });
  if (!five(s)) await again(); if (!five(s)) throw new Error('分割を5つに直せませんでした。「やり直す…」から、このレッスンをやり直してください');
}
export const ACTS: Record<string, (c: Act, a: Args) => Promise<void>> = {
  enable: () => audio.enable(),
  panel: async (_, a) => { setUI(a.ui); },
  instrument: async (c, a) => { setUI({ rightTab: 'instruments', showRight: true }); await c.wait(500); need(await exec(cmd('load_instrument', { instrument_id: a.id, ...(a.track ? { track_id: id(c, a.track) } : {}) }), 'お手本: 音源を読み込む').then(r => { if (r && a.as) c.set(a.as, r.results[0].track_id); return r; })); setUI({ trackId: a.track ? id(c, a.track) : c.vars[a.as], lowerTab: 'sampler', showLower: true }); },
  /** 鍵盤・パッドを順に鳴らす */
  keys: async (c, a) => { if (!c.demo) return; const t = id(c, a.track); setUI({ trackId: t }); await audio.enable(); await preload(t, a.notes.map((n: number[]) => n[0])); await audio.ready(4000); for (const [p, v, ms] of a.notes as [number, number, number][]) { audio.noteOn(t, p, v); await c.wait(ms); audio.noteOff(t, p); } await c.wait(500); },
  padKeys: async (c, a) => { if (!c.demo) return; const t = id(c, 'pads'), s = doc().samplers[doc().tracks[t]?.sampler_id ?? '']; if (!s) return; setUI({ trackId: t }); await audio.ready(4000); for (const z of Object.values(s.zones).sort((x, y) => x.key_low - y.key_low).slice(0, a.n)) { audio.noteOn(t, z.key_low, 100); await c.wait(420); audio.noteOff(t, z.key_low); } await c.wait(300); },
  notes: async (c, a) => { setUI({ clipIds: [id(c, a.clip)], lowerTab: 'piano', showLower: true }); await c.wait(500); c.set('notes', need(await exec(cmd('add_notes', { clip_id: id(c, a.clip), notes: a.notes }), 'お手本: 音を置く')).results[0]?.note_ids ?? []); },
  loop: async () => { need(await exec(cmd('set_loop', { enabled: true }), 'お手本: ループ')); },
  /** 再生して聴かせ、止める */
  play: async (c, a) => { if (!c.demo) return; await audio.play(0); await until(() => audio.playing); await c.wait(a.ms); audio.stop(); await c.wait(200); },
  stop: async () => { audio.stop(); },
  track: async (c, a) => { need(await exec(cmd('update_track', { track_id: id(c, a.track), ...a.set }), 'お手本')); await c.wait(300); },
  solo: async (c, a) => { need(await exec(cmd('update_track', { track_id: id(c, a.track), [a.key]: true }), 'お手本')); await ACTS.play(c, { ms: 2500 }); },
  clear: async c => { const l = Object.entries(doc().tracks).filter(([, t]) => t.solo || t.mute); if (l.length) need(await exec(l.map(([track_id]) => cmd('update_track', { track_id, solo: false, mute: false })), 'ソロとミュートを解除')); await c.wait(600); },
  send: async (c, a) => { const t = id(c, a.track), has = Object.entries(doc().tracks[t].sends).find(([, s]) => s.target === id(c, a.to)); need(await exec(has ? cmd('update_send', { track_id: t, send_id: has[0], level_db: -10 }) : cmd('add_send', { track_id: t, target: id(c, a.to), level_db: -10 }), 'お手本: リバーブへ送る')); await ACTS.play(c, { ms: 3000 }); },

  // ---- 02・03 ----
  noMic: async c => { c.set('mic', false); },
  placeTake: async c => { const m = c.materials.take, t = id(c, 'track'); const old = Object.entries(doc().clips).filter(([, k]) => k.type === 'audio' && k.track_id === t).map(([i]) => i); /* 途中でやめた録音などと重ねない */ const r = need(await exec([...(old.length ? [cmd('delete_clips', { clip_ids: old })] : []), cmd('create_audio_clip', { track_id: t, media_id: m.media_id, start: 0, name: '練習用の声の代わり' })], '練習素材を置く')), i = r.results.at(-1).clip_id; c.set('clip', i); setUI({ trackId: t, clipIds: [i], lowerTab: 'audio', showLower: true }); },
  trim: async c => { const i = c.vars.clip, k = doc().clips[i]; if (k?.type !== 'audio') throw new Error('クリップがありません'); const m = Object.values(c.materials).find(x => x.media_id === k.media_id), a = m?.voice ? m.voice[0] - k.offset : k.length * .15, b = m?.voice ? k.offset + k.length - m.voice[1] : k.length * .15; need(await exec(cmd('update_clip', { clip_id: i, start: Math.round(tempo().toTick(tempo().toSec(k.start) + a / 48000)), offset: Math.round(k.offset + a), length: Math.round(k.length - a - b) }), 'お手本: 前後を切る')); },
  fade: async (c, a) => { need(await exec(cmd('update_clip', { clip_id: c.vars.clip, [a.key]: a.frames }), 'お手本: フェード')); await c.wait(400); },
  videoLoad: async () => { setUI({ dialog: { type: 'import', files: [await videoFile()], mode: 'library' } }); },
  videoImport: async c => { const f = new FormData(); f.append('file', await videoFile()); const p = await api.upload('/media/probe', f), g = new FormData(); g.append('upload_id', p.upload_id); g.append('stream', '0'); const m = await api.upload<Media>('/media/import', g); c.set('video', m.id); useProject.setState(s => ({ mediaTick: s.mediaTick + 1 })); setUI({ dialog: null }); },
  videoOpen: async (c, a) => { const media = await api.get<Media>(`/media/${c.vars.video}`); const own = !c.demo && c.vars.range?.media === media.id ? c.vars.range : null, range = a.range && (own ? [own.start, own.end] : a.range); if (range && !own) c.set('range', { media: media.id, start: range[0], end: range[1] });
    setUI({ dialog: null }); await new Promise(r => setTimeout(r, 100)); setUI({ dialog: { type: 'video', media, ...(range ? { range } : {}) } }); if (a.play && c.demo) { await c.wait(700); document.querySelector<HTMLElement>('[data-tour="video:play"]')?.click(); await c.wait(1800); } },
  videoSave: async c => { const s = c.materials.five.sounds![0], r = c.vars.range?.media === c.vars.video ? c.vars.range : { start: s.start / 48000, end: s.end / 48000 }, x = await api.post<Media>(`/media/${c.vars.video}/slice`, { start_frame: Math.round(r.start * 48000), end_frame: Math.round(r.end * 48000), name: '切り出した音' }); c.set('sample', x.id); useProject.setState(q => ({ mediaTick: q.mediaTick + 1 })); setUI({ dialog: null, rightTab: 'media', showRight: true }); },
  hear: async (c, a) => ear(c, c.vars[a.var] ?? c.materials[a.material]?.media_id),

  // ---- 13〜18 ボーカル ----
  vocalMode: async (c, a) => { const t = id(c, a.track); setUI({ trackId: t }); await c.wait(500); need(await exec(cmd('set_vocal_mode', { track_id: t, enabled: true }), 'お手本: ボーカルモード')); openVocal('record'); await c.wait(900); },
  placeVoice: async c => { const t = id(c, 'track'), old = Object.entries(doc().clips).filter(([, k]) => k.type === 'audio' && k.track_id === t).map(([i]) => i), r = need(await exec([...(old.length ? [cmd('delete_clips', { clip_ids: old })] : []), placeSong(t, c.materials.voice_female)], '練習用の歌を置く')), i = r.results.at(-1).clip_id; c.set('clip', i); setUI({ trackId: t, clipIds: [i] }); },
  curve: async (c, a) => { const i = id(c, a.clip); setUI({ clipIds: [i] }); openVocal('pitch'); const j = await api.post(`/clips/${i}/vocal/analyze`); if (j.id && j.status !== 'done') await waitJob(j.id); setVocal({ panel: 'record' }); await new Promise(r => setTimeout(r, 60)); openVocal('pitch'); await until(() => !!document.querySelector('[data-testid="pitch-editor"]')); await c.wait(1500);
    if (a.note) { document.querySelector('[data-testid="pitch-editor"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true })); await c.wait(1500); } },
  /** エフェクトを挿して値を決める。画面のボタンやつまみと同じコマンド */
  vfx: async (c, a) => { const t = id(c, a.track); setUI({ trackId: t }); openVocal(a.panel); await c.wait(600); need(await exec(a.knob ? cmd('set_vocal_knob', { track_id: t, knob: a.knob, value: a.value }) : cmd('set_vocal_effect', { track_id: t, type: a.type, params: a.params ?? {}, bypass: false }), 'お手本: 声の加工')); await c.wait(600); if (a.ms) await ACTS.play(c, { ms: a.ms }); },
  double: async (c, a) => { const t = id(c, a.track); setUI({ trackId: t }); openVocal('harmony'); await c.wait(600); c.set('doubles', need(await exec(cmd('create_double', { track_id: t }), 'お手本: ダブリング')).results[0].track_ids); await ACTS.play(c, { ms: 4000 }); },
  voiceSlice: async c => { const j = await api.post(`/clips/${c.vars.clip}/vocal/render`, { source: 'processed' }), m = (await waitJob(j.id)).media_id as string; c.set('voiceMedia', m); useProject.setState(s => ({ mediaTick: s.mediaTick + 1 })); const s = await sessionOf(m, { preset: 'Vocal Syllables' }); c.set('session', s); setUI({ slicerSession: s }); },
  chop: async c => { const s = need(c.vars.session); await api.post(`/slice-sessions/${s}/reanalyze`, { preset: 'Vocal Syllables' }); setUI({ slicerSession: s }); },
  chopMap: async c => { const r = await api.post(`/slice-sessions/${need(c.vars.session)}/auto-map`, { project_id: c.pid, create_track: true, mapping: { mode: 'chromatic', start_note: 60 } }); await until(() => useProject.getState().revision >= r.revision); c.set('chops', r.track_id); setUI({ slicerSession: null, trackId: r.track_id, trackIds: [], clipIds: [], samplerId: r.sampler_id, zoneId: null, lowerTab: 'sampler', showLower: true, showKeyboard: true }); await c.wait(500); },
  chopKeys: async (c, a) => ACTS.keys(c, { track: 'chops', notes: keysOf(c).slice(0, a.n).map(p => [p, 100, 420]) }),
  chopClip: async c => { const t = id(c, 'chops'); setUI({ trackId: t, clipIds: [], lowerTab: 'piano', showLower: true }); await c.wait(600); const i = need(await exec(cmd('create_midi_clip', { track_id: t, start: 0, length: 3840 * 4 }), 'お手本: MIDIクリップ')).results[0].clip_id; c.set('chopClip', i); setUI({ clipIds: [i] }); await c.wait(600); },
  /** チョップのある鍵盤だけを使って並べる。notes は [何番目のチョップか, 位置, 長さ] */
  phrase: async (c, a) => { const i = id(c, 'chopClip'), k = keysOf(c); if (!k.length) throw new Error('チョップがありません。前の手順に戻りましょう'); setUI({ clipIds: [i], lowerTab: 'piano', showLower: true }); await c.wait(500); need(await exec(cmd('add_notes', { clip_id: i, notes: a.notes.map(([n, start, duration]: number[]) => ({ pitch: k[n % k.length], start, duration, velocity: 100 })) }), 'お手本: チョップを並べる')); await c.wait(600); },

  // ---- 04 ----
  openSlicer: async c => { setUI({ slicerSession: id(c, 'session') }); },
  level: async (c, a) => { const [lo, hi] = c.materials.five.threshold_range ?? [-45, -35], v = a.noise ? -62 : Math.round((lo + hi) / 2); setUI({ slicerSession: id(c, 'session') }); await c.wait(600); await tune(c, { threshold_db: v, release_threshold_db: v }); await c.wait(900); },
  silence: async c => { setUI({ slicerSession: id(c, 'session') }); await c.wait(600); await tune(c, { min_silence_ms: 100 }); await c.wait(900); },
  edge: async c => {
    const sid = id(c, 'session'), s = await api.get(`/slice-sessions/${sid}`), q = c.materials.five.sounds!, x = s.slices.find((y: any) => y.end_frame > q[3].start && y.start_frame < q[3].end) ?? s.slices[0]; if (!x) return; setUI({ slicerSession: sid });
    await ear(c, x.source_media_id, x.start_frame, x.end_frame); const start = Math.max(0, x.start_frame - 1440); await api.patch(`/slice-sessions/${sid}`, { op: 'update', slices: [{ id: x.id, start_frame: start }] }); await ear(c, x.source_media_id, start, x.end_frame);
  },
  mapMode: async c => { setUI({ slicerSession: id(c, 'session') }); await c.wait(600); pickMapMode(id(c, 'session'), 'drum'); await c.wait(900); },
  padMap: async c => { await toFive(id(c, 'session'), c.materials.five); const r = await api.post(`/slice-sessions/${id(c, 'session')}/auto-map`, { project_id: c.pid, mapping: { mode: 'drum', start_note: 36 } }); await until(() => useProject.getState().revision >= r.revision); c.set('pads', r.track_id); setUI({ slicerSession: null, trackId: r.track_id, samplerId: r.sampler_id, zoneId: null, lowerTab: 'sampler', showLower: true, showKeyboard: true }); await c.wait(500); },

  // ---- 05・06 ----
  pitch: async (c, a) => { setUI({ clipIds: [id(c, a.clip)], lowerTab: 'audio', showLower: true }); await until(() => !document.querySelector<HTMLButtonElement>('[data-tour="audio:pitch"]')?.disabled && !!document.querySelector('[data-tour="audio:pitch"]')); await c.wait(500); document.querySelector<HTMLElement>('[data-tour="audio:pitch"]')?.click(); await c.wait(2500); },
  root: async (c, a) => { const s = id(c, a.sampler), z = Object.keys(doc().samplers[s]?.zones ?? {})[0]; need(await exec(cmd('update_zone', { sampler_id: s, zone_id: z, params: { root_note: a.note } }), 'お手本: ルート音')); },
  padReplace: async (c, a) => { need(await exec(cmd('replace_pad_sample', { track_id: id(c, a.track), pad_id: a.pad, media_id: c.materials[a.material].media_id }), 'お手本: パッドの差し替え')); c.set('pad', a.pad); },

  // ---- 07・08 ----
  param: async (c, a) => { const t = id(c, a.track), p = need(pack(t)); setUI({ trackId: t, lowerTab: 'sampler', showLower: true }); await c.wait(400); const v = a.to ?? Number(p.params[a.key]) + a.by; need(await exec(cmd('set_instrument_params', { track_id: t, params: { [a.key]: v } }), 'お手本: 音作り')); if (a.ms) await ACTS.play(c, { ms: a.ms }); },

  // ---- 10 ----
  /** AIへの指示文と同じ編集を、同じコマンドで1つの取り消し単位として実行する */
  aiDemo: async c => { const t = id(c, 'piko'), p = need(pack(t)), pid = c.pid; await api.post(`/projects/${pid}/snapshots`, { name: '操作のデモの前' }); need(await exec([cmd('set_instrument_params', { track_id: t, params: { decay_ms: Math.round(Number(p.params.decay_ms) * .7) } }), cmd('set_track_volume', { track_id: t, volume_db: doc().tracks[t].volume_db - 2 })], '操作のデモ: 音を短く、2 dB下げる')); setUI({ lowerTab: 'history', showLower: true }); },
  undoTx: async c => { await api.post(`/projects/${c.pid}/undo`); await c.wait(300); },

  // ---- 11 ----
  dialog: async (_, a) => { setUI({ dialog: { type: a.type } }); },
  export: async c => { const j = await api.post(`/projects/${c.pid}/render`, { format: 'wav24', sample_rate: 48000, range: 'loop', include_tail: true }), r = await waitJob(j.id); c.set('wav', await checkWav(r.url, r.filename)); setUI({ dialog: null }); },
  reimport: async c => { const w = c.vars.wav; if (!w?.url) return; const f = new FormData(); f.append('file', new File([await (await fetch(w.url)).blob()], w.filename, { type: 'audio/wav' })); const p = await api.upload('/media/probe', f), g = new FormData(); g.append('upload_id', p.upload_id); g.append('stream', '0'); const m = await api.upload<Media>('/media/import', g); c.set('back', m.id); useProject.setState(s => ({ mediaTick: s.mediaTick + 1 })); setUI({ rightTab: 'media', showRight: true }); },

  // ---- 12 ----
  lane: async (c, a) => { const t = id(c, a.track); setUI({ trackId: t, showAutomation: { ...ui().showAutomation, [t]: a.key } }); await c.wait(900); },
  /** 点を [位置, 値] の並びで置き直す */
  auto: async (c, a) => { need(await exec(cmd('set_automation', { track_id: id(c, a.track), param: a.key, points: a.points.map(([tick, value]: number[]) => ({ tick, value })) }), 'お手本: オートメーション')); await c.wait(900); if (a.ms) await ACTS.play(c, { ms: a.ms }); },
};
