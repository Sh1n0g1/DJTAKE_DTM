/** 試聴用の文書を作る。全ての版を1つの文書に並べ、聴く版以外をミュートする。切り替えても再生位置は動かず、編集中の曲には何も書かない。 */
import { packs, type MidiClip, type Note, type Project, type Track } from '@engine';
import { BAR, COURSE, type CourseData, type Layer, type TakeDef } from './data.ts';
import { notesOf } from './score.ts';

export interface AudTrack { id: string; ref: string; name: string; color: string }
export interface Take { id: string; name: string; tracks: AudTrack[]; notes: Layer }
export interface Audition { doc: Project; takes: Take[] }
export type Real = Record<string, boolean>;
/** 見本のノートと音源。省略時は音楽制作講座のもの */
export type Data = Pick<CourseData, 'parts' | 'instruments' | 'real'>;
export const MASTER = 'M', defaults = (id: string, p: Record<string, any> = {}) => ({ ...Object.fromEntries(Object.entries(packs[id]?.params ?? {}).map(([k, d]) => [k, d.default])), ...p });
const track = (o: Partial<Track>): Track => ({ type: 'instrument', name: '', color: '#B8A6BC', order: 0, height: 60, volume_db: 0, pan: 0, mute: true, solo: false, record_arm: false, monitor: false, input: 'stereo', output: MASTER, instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
const clip = (track_id: string, notes: Note[], length: number): MidiClip => ({ type: 'midi', track_id, name: '', start: 0, length, notes: Object.fromEntries(notes.map((n, i) => ['n' + i, n])), cc: {}, muted: false });
export const instrumentOf = (ref: string, real: Real, params: Record<string, any> = {}, data: Data = COURSE): Pick<Track, 'instrument' | 'volume_db'> => { const i = data.instruments[ref], r = real[ref] ? data.real[ref] : null, id = r?.id ?? i.id; return { volume_db: (r ?? i).volume, instrument: { type: 'pack', instrument_id: id, version: packs[id].version, params: defaults(id, r ? {} : { ...i.params, ...params }), seed: 1, dry: false, pads: {}, pad_outputs: {} } }; };
/** 低音の聞こえにくい端末のために、ベースだけ1オクターブ上げる */
const LOW = new Set(['bass', 'crunch']);
const lift = (ref: string, ns: Note[], up: boolean) => up && LOW.has(ref) ? ns.map(n => ({ ...n, pitch: n.pitch + 12 })) : ns;

export interface Options { takes: TakeDef[]; own?: { doc: Project; refs: Record<string, string>; name: string } | null; layers?: { id: string; name: string; notes: Layer }[]; bars: number; bpm: number; loop: boolean; real: Real; up: boolean; data?: Data; /** 音の無いパートのトラックも作る(鍵盤の試し弾き用) */ empty?: boolean }
export function buildAudition(o: Options): Audition {
  const tracks: Record<string, Track> = { [MASTER]: track({ type: 'master', name: 'Master', output: '', mute: false }) }, clips: Project['clips'] = {}, takes: Take[] = [], len = o.bars * BAR, data = o.data ?? COURSE;
  for (const d of o.takes) {
    const ts: AudTrack[] = [], notes: Layer = {};
    for (const p of d.parts) {
      const part = data.parts[p], i = data.instruments[part.track], id = 's:' + p; ts.push({ id, ref: part.track, name: i.name, color: i.color }); notes[part.track] = part.notes; if (tracks[id]) continue;
      tracks[id] = track({ name: i.name, color: i.color, ...instrumentOf(part.track, o.real, part.params, data) }); clips['c' + id] = clip(id, lift(part.track, part.notes, o.up), len);
    }
    takes.push({ id: d.id, name: d.name, tracks: ts, notes });
  }
  if (o.own) {
    const { doc, refs, name } = o.own, inv = Object.fromEntries(Object.entries(refs).map(([k, v]) => [v, k])), solo = Object.values(doc.tracks).some(t => t.solo), ts: AudTrack[] = [], notes: Layer = {};
    // IDの付け替え。文書の中の参照(出力先、センド、サイドチェーン、クリップ)を全て同じ規則で写す
    const ids = new Set(Object.keys(doc.tracks)), re = (v: any): any => typeof v === 'string' ? ids.has(v) ? 'own:' + v : v : Array.isArray(v) ? v.map(re) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, re(x)])) : v;
    for (const [i, t] of Object.entries(doc.tracks)) {
      const id = 'own:' + i, master = t.type === 'master', ref = inv[i] ?? i; tracks[id] = { ...re(t), solo: false, monitor: false, mute: true, ...(master ? { type: 'group', output: MASTER } : t.output && ids.has(t.output) ? {} : { output: MASTER }) };
      const off = t.mute || solo && !t.solo && !master && !['group', 'fx'].includes(t.type); if (!off) ts.push({ id, ref: master ? '' : ref, name: t.name, color: t.color }); if (!master && !off) notes[ref] = notesOf(doc, i);
    }
    for (const [i, c] of Object.entries(doc.clips)) { const ref = inv[c.track_id]; clips['own:' + i] = { ...c, track_id: 'own:' + c.track_id, ...(c.type === 'midi' && o.up && LOW.has(ref) ? { notes: Object.fromEntries(Object.entries(c.notes).map(([k, n]) => [k, { ...n, pitch: Math.min(127, n.pitch + 12) }])) } : {}) } as any; }
    takes.push({ id: 'own', name, tracks: ts, notes });
    for (const l of o.layers ?? []) {
      const lt: AudTrack[] = [], ln: Layer = {};
      for (const [ref, ns] of Object.entries(l.notes)) { const src = doc.tracks[refs[ref]]; if (!src || !ns.length && !o.empty) continue; const id = `${l.id}:${ref}`; tracks[id] = { ...tracks['own:' + refs[ref]], mute: true }; clips['c' + id] = clip(id, lift(ref, ns, o.up), len); lt.push({ id, ref, name: src.name, color: src.color }); ln[ref] = ns; }
      const m = Object.entries(doc.tracks).find(([, t]) => t.type === 'master'); if (m) lt.push({ id: 'own:' + m[0], ref: '', name: '', color: '' }); takes.push({ id: l.id, name: l.name, tracks: lt, notes: ln });
    }
  }
  return { takes, doc: { id: 'audition', name: '', sample_rate: 48000, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: o.bpm }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: o.loop, start: 0, end: len }, markers: {}, tracks, clips, samplers: o.own?.doc.samplers ?? {} } };
}
/** 聴く版だけを鳴らす。clipsは同じ物を使い回すので、エンジンにはミュートと音量の差だけが届く */
export function mix(a: Audition, take: string, gainDb = 0, mute: Record<string, boolean> = {}, solo: Record<string, boolean> = {}): Project {
  const t = a.takes.find(x => x.id === take), on = new Set(t?.tracks.filter(x => !x.ref || (Object.values(solo).some(Boolean) ? solo[x.ref] : !mute[x.ref])).map(x => x.id) ?? []);
  return { ...a.doc, tracks: Object.fromEntries(Object.entries(a.doc.tracks).map(([i, x]) => [i, i === MASTER ? { ...x, volume_db: gainDb } : { ...x, mute: !on.has(i) }])) };
}
/** 鳴らないトラックを除いた文書。測定と検証を速くする */
export function audible(m: Project): Project { const tracks = Object.fromEntries(Object.entries(m.tracks).filter(([i, x]) => i === MASTER || !x.mute)); return { ...m, tracks, clips: Object.fromEntries(Object.entries(m.clips).filter(([, c]) => tracks[c.track_id])), loop: { ...m.loop, enabled: false } }; }
export interface Loud { lufs: number; /** 最大の振れ幅(dBFS) */ peak: number }
/** 各版の大きさをそろえる補正量。目標は、どの版も割れずに(-1 dBFSまで、上げるのは12 dBまで)届く大きさで、一番大きい版を超えない。測れない版は補正しない */
export function compensate(l: Record<string, Loud>): Record<string, number> { const v = Object.values(l).filter(x => Number.isFinite(x.lufs)), to = Math.min(...v.map(x => x.lufs + Math.max(0, Math.min(12, -1 - x.peak))), Math.max(...v.map(x => x.lufs))); return Object.fromEntries(Object.entries(l).map(([k, x]) => [k, Number.isFinite(x.lufs) ? Math.max(-12, Math.floor((to - x.lufs) * 10) / 10) : 0])); }
