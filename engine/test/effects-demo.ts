/** エフェクト講座の曲(shared/effects.json)を鳴らして測る道具。検査は effects-demo*.test.ts */
import fs from 'node:fs';
import raw from '../../shared/effects.json';
import { Engine, LoudnessMeter, hannSpectrumDb, spec, type Asset, type AutoPoint, type Note, type Params, type Project, type Track } from '../src/index.ts';
import { decodeFlac } from './flac.ts';

export const SR = 48000, BAR = 3840, S16 = 240;
export interface Setting { params: Params; mix?: number }
/** 歌の素材を置いたクリップ。位置はtick、長さは素材のフレーム */
export interface VoiceClip { media: string; start: number; offset: number; length: number; gain_db: number; fade_in: number; fade_out: number }
export interface Demo { title: string; genre: string; bpm: number; bars: number; on: string; split?: number; home?: 'clip'; good: Setting; much: Setting; tracks: Record<string, { name: string; color: string; volume: number; pan?: number; instrument: any; notes: Note[]; cc?: Record<string, AutoPoint[]>; clips?: VoiceClip[]; pre?: { type: string; params: Params }[] }> }
export const DEMOS = (raw as unknown as { demos: Record<string, Demo> }).demos;
export type Stereo = [Float32Array, Float32Array];
/** 同梱の歌。画面ではサーバーから届くものと同じ録音 */
export const flac = (media: string) => decodeFlac(fs.readFileSync(new URL(`../../backend/app/voice/${media}.flac`, import.meta.url)));
const voices = new Map<string, Asset>();
export function voice(media: string): Asset { let a = voices.get(media); if (!a) { const f = flac(media), g = 2 ** (f.bits - 1), channels = f.channels.map(c => Float32Array.from(c, v => v / g)); voices.set(media, a = { sampleRate: f.sampleRate, channels, length: channels[0].length }); } return a; }

/** 教材の1曲をプロジェクトにする。onlyを渡すと、そのトラックだけを残す */
export function build(type: string, set: Setting | null, only?: string[]): Project {
  const d = DEMOS[type], len = d.bars * BAR, fx: any = set ? { x: { type, order: 0, bypass: false, mix: set.mix ?? 1, params: set.params } } : {};
  const track = (o: Partial<Track>): Track => ({ type: 'instrument', name: '', color: '', order: 0, height: 60, volume_db: 0, pan: 0, mute: false, solo: false, record_arm: false, monitor: false, input: 'stereo', output: 'M', instrument: null, sampler_id: null, midi_out: null, effects: {}, sends: {}, automation: {}, ...o });
  const tracks: Record<string, Track> = { M: track({ type: 'master', output: '' }) }, clips: any = {}, mix = d.on === 'mix';
  if (mix) tracks.fx = track({ type: 'group', effects: fx });
  for (const [ref, t] of Object.entries(d.tracks)) {
    const used = Object.keys(set?.params ?? {}).some(k => spec.effects[type].params[k]?.type === 'track' && set!.params[k] === ref), off = !!only && !only.includes(ref); if (off && !used) continue; // 音程を取る相手は、鳴らさずに残す
    if (t.clips) { // 歌。下ごしらえ(pre)の後ろに、教えるエフェクトを挿す。home=clip は、前半のクリップだけに挿す
      const pre = Object.fromEntries((t.pre ?? []).map((e, k) => ['pre' + k, { type: e.type, order: k, bypass: false, mix: 1, params: e.params }])), chain = set ? { ...pre, x: { ...fx.x, order: 9 } } : pre, half = d.bars * BAR / 2, one = d.home === 'clip';
      tracks[ref] = track({ type: 'audio', volume_db: t.volume, pan: t.pan ?? 0, effects: one ? {} : chain });
      t.clips.forEach((c, k) => { for (const q of one ? split(type, c, half) : [c]) clips[`${ref}${k}${q.start < half ? 'a' : 'b'}`] = { type: 'audio', track_id: ref, name: '', media_id: q.media, start: q.start, offset: q.offset, length: q.length, gain_db: q.gain_db, fade_in: q.fade_in, fade_out: q.fade_out, reverse: false, stretch: 1, pitch: 0, timebase: 'position', muted: false, effects: one ? (q.start < half ? chain : pre) : {} }; });
      continue;
    }
    const i = t.instrument, instrument = i.type === 'pack' ? { type: 'pack', instrument_id: i.id, version: '1', params: i.params ?? {}, seed: 1, dry: false, pads: {}, pad_outputs: {} } : { type: 'synth', preset: i.preset, params: { ...(i.preset ? spec.synth.presets[i.preset] : {}), ...i.params } };
    tracks[ref] = track({ mute: off, instrument: instrument as any, volume_db: t.volume, pan: t.pan ?? 0, output: mix ? 'fx' : 'M', effects: d.on === ref ? fx : {} });
    const cut = d.on === 'clips' ? d.split! * BAR : len;
    for (const [k, a, b] of [['a', 0, cut], ['b', cut, len]] as [string, number, number][]) if (b > a) clips[ref + k] = {
      type: 'midi', track_id: ref, name: '', start: a, length: b - a, muted: false, effects: d.on === 'clips' && k === 'a' ? fx : {},
      notes: Object.fromEntries(t.notes.filter(n => n.start >= a && n.start < b).map((n, j) => ['n' + j, { ...n, start: n.start - a }])),
      cc: Object.fromEntries(Object.entries(t.cc ?? {}).map(([c, p]) => [c, p.filter(q => q.tick >= a && q.tick <= b).map(q => ({ ...q, tick: q.tick - a }))])),
    };
  }
  return { id: 'p', name: '', sample_rate: SR, ppq: 960, key: 'C', scale: 'major', tempo_map: [{ tick: 0, bpm: d.bpm }], time_signatures: [{ tick: 0, num: 4, den: 4 }], loop: { enabled: true, start: 0, end: len }, markers: {}, tracks, clips, samplers: {} };
}
/** 歌のクリップを、at(tick)で2つに切る */
function split(type: string, c: VoiceClip, at: number): VoiceClip[] { const n = frames(type, at) - frames(type, c.start); return n <= 0 || n >= c.length ? [c] : [{ ...c, length: n, fade_out: 0 }, { ...c, start: at, offset: c.offset + n, length: c.length - n, fade_in: 0 }]; }
export const frames = (type: string, ticks: number) => Math.round(ticks / 960 * 60 / DEMOS[type].bpm * SR);
/** 先頭から laps 周ぶん。エフェクトの遅延は取り除き、設定が違っても位置を揃える */
export function render(type: string, set: Setting | null, only?: string[], laps = 1): Stereo {
  const e = new Engine(SR), n = frames(type, DEMOS[type].bars * BAR) * laps; for (const t of Object.values(DEMOS[type].tracks)) for (const c of t.clips ?? []) e.addAsset(c.media, voice(c.media)); e.setProject(build(type, set, only)); e.play(0);
  const lat = e.latency, L = new Float32Array(n + lat), R = new Float32Array(n + lat), a = new Float32Array(128), b = new Float32Array(128);
  for (let i = 0; i < n + lat; i += 128) { const k = Math.min(128, n + lat - i); e.process(a, b, k); L.set(a.subarray(0, k), i); R.set(b.subarray(0, k), i); }
  return [L.subarray(lat), R.subarray(lat)];
}
export const db = (x: number) => 20 * Math.log10(x + 1e-9);
export const peak = (x: Stereo) => { let m = 0; for (const c of x) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (!(v <= m)) m = v; } return m; };
export const rms = (x: Float32Array) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length); };
export const lufs = ([L, R]: Stereo) => { const m = new LoudnessMeter(SR); m.push(L, R, L.length); return m.read().integrated; };
export const cut = ([L, R]: Stereo, a: number, b: number): Stereo => [L.subarray(a, b), R.subarray(a, b)];
export const mono = ([L, R]: Stereo) => L.map((v, i) => (v + R[i]) / 2);
export const side = ([L, R]: Stereo) => L.map((v, i) => (v - R[i]) / 2);
export const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
export const spread = (x: number[]) => { const m = mean(x); return Math.sqrt(mean(x.map(v => (v - m) ** 2))); };
/** lo〜hi Hz のエネルギー(dB)。窓を半分ずつずらした平均。from〜は窓1つぶんからでよい */
export function band(x: Float32Array, lo: number, hi: number, n = 8192) {
  const o = new Float32Array(n / 2); let s = 0, k = 0;
  for (let p = 0; p + n <= x.length; p += n / 2, k++) { hannSpectrumDb(x.subarray(p, p + n), o); for (let i = Math.max(1, Math.ceil(lo * n / SR)); i < n / 2 && i * SR / n < hi; i++) s += 10 ** (o[i] / 10); }
  return 10 * Math.log10(s / Math.max(1, k) + 1e-12);
}
/** YINの要領で求めた音程(MIDI番号)。はっきりしない時は null */
export function pitch(x: Float32Array, lo = 100, hi = 700): number | null {
  const a = Math.floor(SR / hi), b = Math.ceil(SR / lo), W = x.length - b - 1, d = new Float64Array(b + 2); let run = 0;
  for (let t = 1; t <= b + 1; t++) { let s = 0; for (let i = 0; i < W; i += 2) { const v = x[i] - x[i + t]; s += v * v; } run += s; d[t] = run > 0 ? s * t / run : 1; }
  for (let t = a; t <= b; t++) if (d[t] < .15) { while (t < b && d[t + 1] < d[t]) t++; const u = d[t - 1], v = d[t], w = d[t + 1], q = u - 2 * v + w; return 69 + 12 * Math.log2(SR / (t + (q > 0 ? (u - w) / (2 * q) : 0)) / 440); }
  return null;
}
export interface Take { dry: Stereo; good: Stereo; much: Stereo }
export const takes = (type: string, only?: string[]): Take => ({ dry: render(type, null, only), good: render(type, DEMOS[type].good, only), much: render(type, DEMOS[type].much, only) });
/** 小節と16分の位置で区間を切り出す */
export const at = (type: string, x: Stereo, bar: number, step: number, len: number): Stereo => { const a = frames(type, bar * BAR + step * S16); return cut(x, a, a + frames(type, len * S16)); };
/** 同じ時刻に始まる音をまとめ、鳴り始めからの大きさ(dB)を返す */
export const levels = (type: string, ref: string, x: Stereo) => { const m = mono(x); return [...new Set(DEMOS[type].tracks[ref].notes.map(n => n.start))].map(s => { const a = frames(type, s); return db(rms(m.subarray(a, a + frames(type, S16)))); }); };
/** 原音に対する周波数ごとの増減が、時間とともにどれだけ動くか(dB)。speed は約0.1秒あたりの動き */
export function motion(dry: Stereo, wet: Stereo) {
  const n = 4096, o = new Float32Array(n / 2), edge = Array.from({ length: 13 }, (_, i) => Math.round(300 * 2 ** (i / 3) * n / SR)), rows: number[][] = [];
  const bands = (x: Float32Array) => { hannSpectrumDb(x, o); return edge.slice(1).map((b, i) => { let s = 0; for (let k = edge[i]; k < b; k++) s += 10 ** (o[k] / 10); return 10 * Math.log10(s + 1e-12); }); };
  for (let p = 0; p + n <= dry[0].length; p += n) { const a = bands(dry[0].subarray(p, p + n)), b = bands(wet[0].subarray(p, p + n)); rows.push(a.map((v, i) => (v < -75 ? NaN : b[i] - v))); }
  const ok = (x: number[]) => x.filter(Number.isFinite), per = edge.slice(1).map((_, i) => rows.map(r => r[i]));
  return { depth: mean(per.map(x => spread(ok(x)))), speed: mean(per.map(x => mean(ok(x.slice(1).map((v, i) => Math.abs(v - x[i])))))) };
}
export const three = (x: Take, f: (s: Stereo) => number) => [f(x.dry), f(x.good), f(x.much)];
/** a拍目からn拍ぶんを切り出す */
export const beats = (type: string, x: Stereo, a: number, n: number): Stereo => { const i = frames(type, a * 960); return cut(x, i, i + frames(type, n * 960)); };
/** 言葉の形がどれだけ残っているか: 4つの帯域の強弱の動き(約20msごと)が、元の声とどれだけ揃うか。1=同じ形、0=無関係。from〜to は拍 */
export function likeness(dry: Stereo, wet: Stereo, from = 0, to = 16) {
  const n = 1024, o = new Float32Array(n / 2), edge = [250, 700, 1500, 3000, 7000].map(f => Math.round(f * n / SR)), size = dry[0].length / 16, a = Math.round(from * size), b = Math.round(to * size);
  const rows = (s: Stereo) => { const m = mono(s), r: number[][] = [[], [], [], []]; for (let p = a; p + n <= b; p += n) { hannSpectrumDb(m.subarray(p, p + n), o); for (let i = 0; i < 4; i++) { let e = 0; for (let k = edge[i]; k < edge[i + 1]; k++) e += 10 ** (o[k] / 10); r[i].push(10 * Math.log10(e + 1e-7)); } } return r; };
  const x = rows(dry), y = rows(wet); return mean(x.map((p, i) => { const q = y[i], u = mean(p), v = mean(q); return mean(p.map((z, k) => (z - u) * (q[k] - v))) / (spread(p) * spread(q) + 1e-9); }));
}
export const report = (type: string, o: Record<string, number | number[]>) => console.log(type.padEnd(11), Object.entries(o).map(([k, v]) => `${k} ${[v].flat().map(x => x.toFixed(2)).join('→')}`).join(' | '));
