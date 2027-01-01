/** 録音。音声は1秒ごとにサーバーへ送り、届くまでIndexedDBにも残す。MIDIは発音イベントから作る。 */
import { clipEndTick, PPQ } from '@engine';
import { create } from 'zustand';
import { api, raw } from '../api/client.ts';
import type { Media } from '../api/types.ts';
import { audio } from '../audio/engine.ts';
import { t } from '../i18n.ts';
import { cmd, doc, exec, tempo, useProject, type Command } from '../stores/project.ts';
import { fail, setUI, toast, ui } from '../stores/ui.ts';
import { hear } from '../audio/hear.ts';
import { cutPunch, cutTakes, keepTake, muffled } from './takes.ts';

const SR = 48000;
// ---- 未送信チャンクの退避先 ----
let dbp: Promise<IDBDatabase> | null = null;
const db = () => dbp ??= new Promise((ok, ng) => { const r = indexedDB.open('waveforge-rec', 1); r.onupgradeneeded = () => r.result.createObjectStore('chunks'); r.onsuccess = () => ok(r.result); r.onerror = () => { dbp = null; ng(r.error); }; });
const tx = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => { const d = await db(); return new Promise((ok, ng) => { const r = f(d.transaction('chunks', mode).objectStore('chunks')); r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); }); };
const keyOf = (id: string, n: number) => `${id}/${String(n).padStart(6, '0')}`;
/** 前回届かなかったチャンクを再送する */
export async function flushPending(id: string) { for (const k of await tx('readonly', s => s.getAllKeys()) as string[]) if (k.startsWith(id + '/')) { await raw('PUT', `/recordings/${id}/chunks/${+k.split('/')[1]}`, await tx('readonly', s => s.get(k))); await tx('readwrite', s => s.delete(k)); } }
export async function dropPending(id: string) { for (const k of await tx('readonly', s => s.getAllKeys()) as string[]) if (k.startsWith(id + '/')) await tx('readwrite', s => s.delete(k)); }

interface RecUI { state: 'idle' | 'starting' | 'recording' | 'saving'; startTick: number; trackIds: string[]; frames: number; pending: number; version: number }
export const useRec = create<RecUI>(() => ({ state: 'idle', startTick: 0, trackIds: [], frames: 0, pending: 0, version: 0 }));
export interface RecOptions {
  /** 録るトラック。省略時は録音待機か選択中のトラック */ tracks?: string[];
  /** 範囲(秒)だけをクリップにする。preは何秒前から鳴らすか */ punch?: { start: number; end: number; pre: number } | null;
  /** 重なる前のテイクを、録音中は鳴らさず、終わったら新しいテイクに切り替える(前のものはミュートで残る) */ takes?: boolean;
}
/** 割れたとみなす振れ幅 */
const OVER = .999;
class Recorder {
  get state() { return useRec.getState().state; }
  /** 録音中の波形表示用。512フレームごとの最大値 */
  peaks: number[] = [];
  /** この画面で録音した素材のID(古い順) */
  made: string[] = [];
  private id = ''; private n = 0; private ch = 1; private buf: Float32Array[] = []; private size = 0; private total = 0; private queue: Promise<void> = Promise.resolve(); private lost = false;
  private opt: RecOptions = {}; private lat = 0; private over = 0;
  private held = new Map<string, { track: string; pitch: number; vel: number; pos: number }>(); private notes: { track: string; pitch: number; velocity: number; start: number; end: number }[] = []; private startPos = 0; private ended: (() => void) | null = null; private pk = 0; private pc = 0;
  constructor() {
    audio.on('recStart', e => { this.startPos = e.pos; useRec.setState({ state: 'recording', startTick: e.tick }); });
    audio.on('recData', e => this.data(e.data)); audio.on('recEnd', () => this.ended?.());
    audio.on('note', e => {
      if (this.state !== 'recording' && this.state !== 'starting') return; const k = e.track + ':' + e.pitch, h = this.held.get(k);
      const close = (p: number) => { if (h) { this.notes.push({ track: h.track, pitch: h.pitch, velocity: h.vel, start: h.pos, end: p > h.pos ? p : this.loopEnd() ?? h.pos + 4800 }); this.held.delete(k); } };
      if (e.on) { close(e.pos); if (e.playing && useRec.getState().trackIds.includes(e.track)) this.held.set(k, { track: e.track, pitch: e.pitch, vel: e.vel, pos: e.pos }); } else close(e.pos);
    });
    audio.on('state', () => { if (this.state === 'recording' && !audio.playing) void this.stop(); });
    addEventListener('beforeunload', e => { if (this.state !== 'idle') e.preventDefault(); });
  }
  private loopEnd() { const l = doc().loop; return l.enabled && this.startPos < tempo().toSec(l.end) * SR ? Math.round(tempo().toSec(l.end) * SR) : null; }
  async start(opt: RecOptions = {}) {
    if (this.state !== 'idle') return; const d = doc(); this.opt = opt; this.over = 0; let ids = opt.tracks?.filter(i => d.tracks[i]) ?? Object.keys(d.tracks).filter(i => d.tracks[i].record_arm && ['audio', 'midi', 'instrument', 'sampler'].includes(d.tracks[i].type));
    const sel = ui().trackId; if (!ids.length && sel && ['audio', 'midi', 'instrument', 'sampler'].includes(d.tracks[sel]?.type)) ids = [sel];
    if (!ids.length) return toast(t('録音するトラックを選択するか、録音待機(R)をオンにしてください'), 'error');
    useRec.setState({ state: 'starting', trackIds: ids, frames: 0, pending: 0, startTick: audio.tick() }); this.peaks = []; this.notes = []; this.held.clear(); this.buf = []; this.size = this.total = this.n = 0; this.id = ''; this.lost = false; this.queue = Promise.resolve(); this.pk = this.pc = 0;
    try {
      if (audio.playing) audio.stop();
      if (ids.some(i => d.tracks[i].type === 'audio')) {
        this.ch = ui().recChannels; if (!audio.inputOpen) await audio.openInput();
        this.id = (await api.post('/recordings', { name: `${t('録音')} ${new Date().toLocaleString('sv').replaceAll(':', '-')}`, channels: this.ch, info: { device: audio.inputInfo?.label, settings: audio.inputInfo?.settings, latency_sec: audio.latencySec } })).id;
      } else this.ch = 1;
      const p = opt.punch, tm = tempo(), at = p ? Math.max(0, p.start - p.pre) : tm.toSec(audio.tick()); this.lat = audio.latencySec;
      await audio.enable(); if (p || opt.takes) this.hush(ids, at);
      audio.record(true, this.ch); await audio.play(Math.round(p ? tm.toTick(at) : audio.tick()), p && at < p.start - .05 ? 0 : ui().countIn);
    } catch (e: any) { audio.record(false); if (opt.punch || opt.takes) hear(null); useRec.setState({ state: 'idle' }); fail(e?.name === 'NotAllowedError' ? new Error(t('マイクの使用が許可されていません。ブラウザのサイト設定で許可してください')) : e?.name === 'NotFoundError' ? new Error(t('入力デバイスが見つかりません')) : e); }
  }
  /** 録音中だけ、録り直す範囲の前のテイクを伏せる。パンチインの間はループもしない */
  private hush(ids: string[], at: number) {
    const p = this.opt.punch; hear(d => { const l = d.loop, tm = tempo(), looped = !p && l.enabled && at < tm.toSec(l.end), x = muffled(d, ids, p ? p.start : looped ? Math.min(at, tm.toSec(l.start)) : at, p ? p.end : looped ? tm.toSec(l.end) : Infinity, tm); return p ? { ...x, loop: { ...l, enabled: false } } : x; });
  }
  private data(x: Float32Array) {
    this.total += x.length / this.ch; for (let i = 0; i < x.length; i += this.ch) { this.pk = Math.max(this.pk, Math.abs(x[i])); if (Math.abs(x[i]) >= OVER) this.over++; if (++this.pc === 512) { this.peaks.push(this.pk); this.pk = this.pc = 0; } }
    useRec.setState({ frames: this.total });
    const p = this.opt.punch; if (p && this.state === 'recording' && this.total >= (p.end - this.startPos / SR + this.lat + .05) * SR) setTimeout(() => void this.stop()); // 範囲の終わりまで録れた
    if (!this.id) return; this.buf.push(x); this.size += x.length; if (this.size >= SR * this.ch) this.send();
  }
  private send() {
    if (!this.size) return; const b = new Float32Array(this.size); let o = 0; for (const x of this.buf) { b.set(x, o); o += x.length; } this.buf = []; this.size = 0;
    const id = this.id, n = this.n++, key = keyOf(id, n), saved = tx('readwrite', s => s.put(b.buffer, key)).catch(() => { /* IndexedDBが使えなくても送信は続ける */ }); useRec.setState(s => ({ pending: s.pending + 1 }));
    this.queue = this.queue.then(async () => {
      await saved;
      for (let k = 0; k < 6; k++) try { await raw('PUT', `/recordings/${id}/chunks/${n}`, b.buffer); await tx('readwrite', s => s.delete(key)).catch(() => {}); useRec.setState(s => ({ pending: s.pending - 1 })); return; } catch { await new Promise(r => setTimeout(r, 500 * 2 ** k)); }
      this.lost = true;
    });
  }
  async stop() {
    if (this.state !== 'recording' && this.state !== 'starting') return; useRec.setState({ state: 'saving' });
    const { punch, takes } = this.opt, lat = audio.latencySec, d = doc(), tm = tempo(), pos = audio.frames(), ended = new Promise<void>(r => { this.ended = r; setTimeout(r, 1000); }); audio.stop(); await ended; this.ended = null; if (punch || takes) hear(null); this.send(); await this.queue;
    const cmds: Command[] = [], ids = useRec.getState().trackIds, l = !punch && d.loop.enabled && this.startPos / SR < tm.toSec(d.loop.end) ? { start: tm.toSec(d.loop.start), end: tm.toSec(d.loop.end) } : null;
    try {
      if (this.id && this.lost) { toast(t('通信が切れたため録音を確定できませんでした。データは残っています。接続後にファイル > 録音の復旧から保存できます'), 'error'); }
      else if (this.id && punch && !cutPunch(this.total, this.startPos / SR, punch, lat).length) { await api.del(`/recordings/${this.id}`); toast(t('録り直す範囲に入る前に止めたので、クリップは作りませんでした'), 'info'); }
      else if (this.id && this.total > SR * .05) {
        const m: Media = await api.post(`/recordings/${this.id}/finish`), ts = punch ? cutPunch(m.frames, this.startPos / SR, punch, lat) : cutTakes(m.frames, this.startPos / SR, l, lat), keep = takes ? keepTake(ts) : ts.length - 1; this.made.push(m.id); useProject.setState(s => ({ mediaTick: s.mediaTick + 1 }));
        for (const track_id of ids.filter(i => d.tracks[i].type === 'audio')) {
          const base = cmds.length, now = doc(); ts.forEach((k, i) => cmds.push(cmd('create_audio_clip', { track_id, media_id: m.id, name: ts.length > 1 ? `${m.name} T${i + 1}` : m.name, start: Math.round(tm.toTick(k.at)), offset: k.offset, length: k.length, muted: i !== keep })));
          if (punch) cmds.push(cmd('update_clip', { clip_id: `$${base}.clip_id`, fade_in: 240, fade_out: 240 })); // つなぎ目のプツッという音を防ぐ
          const k = ts[keep], a = k && Math.round(tm.toTick(k.at)), b = k && Math.round(tm.toTick(k.at + k.length / SR));
          if ((punch || takes) && k && Object.values(now.clips).some(c => c.type === 'audio' && c.track_id === track_id && c.start < b && clipEndTick(c, tm) > a)) cmds.push(cmd('comp_takes', { track_id, start: a, end: b, clip_id: `$${base + keep}.clip_id` }));
        }
        if (this.over > 2) toast(t('音が大きすぎて割れた所があります。マイクから離れるか、入力ゲインを下げて録り直しましょう'), 'error');
      } else if (this.id) await api.del(`/recordings/${this.id}`);
      for (const h of this.held.values()) this.notes.push({ track: h.track, pitch: h.pitch, velocity: h.vel, start: h.pos, end: Math.max(pos, h.pos + 480) });
      for (const track_id of ids) {
        const ns = this.notes.filter(n => n.track === track_id).map(n => { const a = tm.toTick(n.start / SR); return { pitch: n.pitch, velocity: n.velocity, start: Math.round(a), duration: Math.max(1, Math.round(tm.toTick(n.end / SR) - a)) }; }); if (!ns.length) continue;
        const s0 = Math.min(...ns.map(n => n.start)), host = Object.entries(d.clips).find(([, c]) => c.type === 'midi' && c.track_id === track_id && c.start <= s0 && clipEndTick(c, tm) > s0);
        if (host) cmds.push(cmd('add_notes', { clip_id: host[0], notes: ns.map(n => ({ ...n, start: n.start - host[1].start })) })); // 既存クリップの上に重ねる
        else { const bar = PPQ * 4, a = Math.floor(s0 / bar) * bar, b = Math.ceil(Math.max(...ns.map(n => n.start + n.duration)) / bar) * bar; cmds.push(cmd('create_midi_clip', { track_id, start: a, length: b - a, name: t('MIDI録音'), notes: ns.map(n => ({ ...n, start: n.start - a })) })); }
      }
      if (cmds.length) { const r = await exec(cmds, t('録音')); if (r) setUI({ clipIds: r.results.map(x => x?.clip_id).filter(Boolean) }); }
    } catch (e) { fail(e); } finally { this.opt = {}; this.held.clear(); this.peaks = []; useRec.setState({ state: 'idle', frames: 0, pending: 0 }); }
  }
}
export const recorder = new Recorder();
