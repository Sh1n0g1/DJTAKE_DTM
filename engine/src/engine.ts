import { DelayLine, hermite } from './dsp.ts';
import { FxUnit, type FxContext } from './effects.ts';
import { DrumKit, SamplerInst, Synth, assetKey, type Instrument } from './instruments.ts';
import { LoudnessMeter } from './loudness.ts';
import { dbToGain } from './music.ts';
import { PackInst, builtinDefinitions, requiredPackAssets, type PackDef } from './pack.ts';
import { applyPatch } from './patch.ts';
import { isStepped } from './spec.ts';
import { TempoMap, barPosition } from './time.ts';
import { baseKey, vocalKey, zoneKey } from './vocal/keys.ts';
import type { Asset, AudioClip, AutoPoint, Clip, ID, MidiClip, ParamValue, PatchOp, Project, Track, Zone } from './types.ts';

const BLOCK = 128;
interface Ev { start: number; end: number; pitch: number; vel: number; id: number; note: string }
/** 発音の観察用の通知。音には影響しない。passはループを折り返した回数 */
export type WatchEvent = { t: 'note'; track: ID; note: string; pitch: number; vel: number; pass: number } | { t: 'loop'; pass: number } | { t: 'voice'; track: ID; pitch: number; vel: number; pad: string; source: string; layer: number } | { t: 'choke'; track: ID; pad: string; by: string } | { t: 'preview'; key: string; start: number; end: number };
interface Ctl { frame: number; cc: string; value: number }
/** 曲のCCを使わない時の値 */
const CC_REST: Record<string, number> = { bend: 0, '1': 0, '11': 127, '74': 64 };
interface CClip { id: ID; c: AudioClip; start: number; end: number; key: string; /** いま鳴らしている素材。編集の計算が終わるまでは、前の音か元の音 */ cur?: Asset }
interface Edge { dst: Ch; send: string | null; pad?: string; L?: Float32Array; R?: Float32Array; pre: boolean; g: number; dl?: DelayLine; dr?: DelayLine; delay: number }
interface Ch {
  id: ID; t: Track; L: Float32Array; R: Float32Array; tapL: Float32Array; tapR: Float32Array;
  fx: { id: string; u: FxUnit; sc: Ch | null; /** midi の引数で選んだトラック */ ref?: ID; /** ここに届く音の遅れ */ up?: number; notes?: number[]; /** 段階的に切り替えるオートメーション。サンプル単位で効かせる */ steps?: { key: string; pts: { at: number; value: number }[] }[] }[]; inst: Instrument | null; instKey: string;
  ev: Ev[]; ni: number; active: Ev[]; ctl: Ctl[]; ci: number; /** ベンドが効くフレーム範囲 */ bends: [number, number][]; /** 曲のCCで値を変えたもの */ used: Set<string>; clips: CClip[];
  edges: Edge[]; outLat: number; vol: number; pan: number; gl: number; gr: number; audible: boolean;
  pkL: number; pkR: number; sqL: number; sqR: number; sn: number; live: number; live_sends?: Record<string, number>; fade?: { inst: Instrument; left: number };
  /** エフェクト付きクリップ専用のチャンネル。src=クリップのあるトラック、to=音を渡すトラック、span=鳴る範囲、quiet=無音が続いたサンプル数 */
  lane?: { clip: ID; src: ID; to: ID; span: [number, number]; quiet: number; /** 休む前に無音を待つサンプル数 */ hold: number; /** 終わりから数えた拍の長さ */ back: (ticks: number) => number; /** エフェクトを外した時に鳴っていた音を、終わりまで鳴らすだけの名残 */ ghost?: boolean };
  /** クリップのエフェクトの遅延に、トラック自身の音を揃える */ own?: { d: number; l: DelayLine; r: DelayLine };
}
/** 書き出しでも再生でも、クリップに挿したエフェクトがあれば専用のチャンネルを通す */
const hasFx = (c?: Clip) => !!c?.effects && Object.keys(c.effects).length > 0;
export type Meters = Record<ID, [number, number, number, number]>;
let evId = 1;

/** 再生と書き出しの両方で使う、唯一のオーディオグラフ。 */
export class Engine {
  doc: Project | null = null; playing = false; pos = 0; metronome = false; loopOn = true;
  /** 音源パックの定義。電子音源は最初から入っている */
  definitions: Map<string, PackDef> = builtinDefinitions(); onMissingDefinition: (id: string) => void = () => {};
  private pedal = new Map<ID, Set<number>>(); private fl = new Float32Array(BLOCK); private fr = new Float32Array(BLOCK);
  assets = new Map<string, Asset>(); onMissing: (key: string) => void = () => {};
  loud: LoudnessMeter; tempo = new TempoMap([]); countIn = 0;
  /** エフェクトが音程を取るトラックの音。top=そこまでの一番遅い終わり */
  private refs = new Map<ID, { start: number; end: number; pitch: number; top: number }[]>(); private held = new Map<ID, Set<number>>();
  /** 最後に位置が跳んでからの長さと、跳ぶ前の位置(ループの折り返しだけ。-1=つながりが無い)、止まってからの長さ */ private since = 0; private wrap = -1; private idle = 0;
  private ch = new Map<ID, Ch>(); private order: Ch[] = []; private master: Ch | null = null;
  private clickPh = 0; private clickEnv = 0; private clickF = 1000; private countPos = 0;
  private preview: { a: Asset; pos: number; end: number; start: number; loop: boolean; rev: boolean; g: number } | null = null;
  private asked = new Set<string>(); private liveNotes = new Map<string, { inst: Instrument; id: number }>();
  latency = 0; watch: ((e: WatchEvent) => void) | null = null; private pass = 0;
  constructor(public sr: number) { this.loud = new LoudnessMeter(sr); }

  // ---- 文書の反映 ----
  setDefinition(id: string, d: PackDef) {
    this.definitions.set(id, d); this.asked.delete('def:' + id);
    for (const c of this.ch.values()) if (c.instKey === 'pack:' + id || c.instKey === 'wait:' + id) c.instKey = 'stale';
    if (this.doc) this.graph();
  }
  setProject(doc: Project) {
    this.doc = doc; this.tempo = new TempoMap(doc.tempo_map);
    this.graph(); for (const c of this.ch.values()) this.compile(c); this.guides();
  }
  patch(ops: PatchOp[]) {
    if (!this.doc) return;
    const old = this.doc, doc = this.doc = applyPatch(old, ops), dirty = new Set<ID>();
    let graph = false, all = false;
    for (const [p] of ops) {
      if (!p.length || p[0] === 'tempo_map') all = true;
      else if (p[0] === 'tracks') { graph = true; if (p.length < 4 || p[2] === 'automation') dirty.add(p[1]); }
      else if (p[0] === 'clips') { for (const d of [old, doc]) { if (hasFx(d.clips[p[1]])) graph = true; const t = d.clips[p[1]]?.track_id; if (t) { dirty.add(t); const m = d.tracks[t]?.midi_out; if (m) dirty.add(m); } } }
      else if (p[0] === 'samplers') { graph = true; }
    }
    if (all) return this.setProject(doc);
    if (graph) this.graph();
    for (const id of [...dirty]) { const m = doc.tracks[id]?.midi_out ?? old.tracks[id]?.midi_out; if (m) dirty.add(m); }
    for (const c of this.ch.values()) if (dirty.has(c.id) || (c.lane && (dirty.has(c.lane.src) || dirty.has(c.lane.to)))) this.compile(c);
    if (graph || dirty.size) this.guides();
  }
  private frame(tick: number) { return Math.round(this.tempo.toSec(tick) * this.sr); }

  /** エフェクト付きクリップを、元のトラックへ流れ込む小さなトラックに見立てる。MIDIは音源も専用に持つ */
  private lanes(): Record<ID, { t: Track; clip: ID; src: ID; to: ID }> {
    const out: Record<ID, { t: Track; clip: ID; src: ID; to: ID }> = {}, T = this.doc!.tracks;
    for (const [id, c] of Object.entries(this.doc!.clips)) {
      if (!hasFx(c) || c.muted) continue;
      const src = T[c.track_id], to = src?.type === 'midi' ? src.midi_out ?? '' : c.track_id, t = T[to]; if (!t) continue;
      const midi = c.type === 'midi';
      out['clip:' + id] = { clip: id, src: c.track_id, to, t: { ...t, type: midi ? t.type : 'audio', instrument: midi ? t.instrument : null, sampler_id: midi ? t.sampler_id : null, effects: c.effects!, sends: {}, volume_db: 0, pan: 0, mute: false, solo: false, monitor: false, midi_out: null, output: to,
        automation: midi ? Object.fromEntries(Object.entries(t.automation).filter(([k]) => k.startsWith('inst:'))) : {} } };
    }
    return out;
  }
  private graph() {
    const doc = this.doc!, lanes = this.lanes(), T: Record<ID, Track> = { ...doc.tracks }, ghosts = new Set<ID>();
    for (const [id, c] of this.ch) if (c.lane && !lanes[id] && this.playing && c.active.length && T[c.lane.to]) { lanes[id] = { clip: c.lane.clip, src: c.lane.src, to: c.lane.to, t: { ...c.t, effects: {} } }; ghosts.add(id); }
    for (const id in lanes) T[id] = lanes[id].t;
    for (const id of this.ch.keys()) if (!T[id]) this.ch.delete(id);
    for (const id in T) {
      let c = this.ch.get(id);
      const b = () => new Float32Array(BLOCK);
      if (!c) this.ch.set(id, c = { id, t: T[id], L: b(), R: b(), tapL: b(), tapR: b(), fx: [], inst: null, instKey: '', ev: [], ni: 0, active: [], ctl: [], ci: 0, bends: [], used: new Set(), clips: [], edges: [], outLat: 0, vol: 0, pan: 0, gl: -1, gr: -1, audible: true, pkL: 0, pkR: 0, sqL: 0, sqR: 0, sn: 0, live: 0 });
      const t = c.t = T[id], ln = lanes[id];
      if (ln) c.lane = { clip: ln.clip, src: ln.src, to: ln.to, span: c.lane?.span ?? [0, 0], quiet: c.lane?.quiet ?? Infinity, hold: this.sr * (ln.t.type === 'audio' && !Object.values(ln.t.effects).some(e => e.type === 'delay') ? 1.5 : 8.5), back: c.lane?.back ?? (() => 0), ghost: ghosts.has(id) }; // 8.5秒は、ディレイの最長(8秒)を待つため
      c.vol = t.volume_db; c.pan = t.pan; c.live_sends = undefined;
      // エフェクトの実体はIDで使い回し、残響などの内部状態を保つ
      const prev = new Map(c.fx.map(f => [f.id, f]));
      c.fx = Object.entries(t.effects).sort((a, b) => a[1].order - b[1].order).map(([fid, e]) => {
        const f = prev.get(fid)?.u.type === e.type ? prev.get(fid)! : { id: fid, u: new FxUnit(e.type, this.sr, !!ln), sc: null };
        f.u.bypass = e.bypass; f.u.mix = e.mix; f.u.setParams(e.params); return f;
      });
      this.instrument(c);
    }
    for (const c of this.ch.values()) for (const f of c.fx) f.sc = this.ch.get(String(c.t.effects[f.id].params.sidechain ?? '')) ?? null;
    for (const c of this.ch.values()) for (const f of c.fx) { f.ref = String(c.t.effects[f.id].params.midi || '') || undefined; f.notes = f.ref ? f.notes ?? [] : undefined; }
    this.master = [...this.ch.values()].find(c => c.t.type === 'master') ?? null;
    const edges = new Map<Ch, Edge[]>();
    for (const c of this.ch.values()) {
      const list: Edge[] = [], add = (id: ID | null, send: string | null, pre: boolean) => {
        const dst = id ? this.ch.get(id) : undefined;
        if (dst && dst !== c) list.push({ dst, send, pre, g: 0, delay: 0 });
      };
      if (c !== this.master && c.t.type !== 'midi') {
        add(this.ch.has(c.t.output) ? c.t.output : this.master?.id ?? null, null, false);
        for (const [sid, s] of Object.entries(c.t.sends)) add(s.target, sid, s.pre);
        // パッド別出力。インサートの前から直接、送り先のチャンネルへ渡す
        if (c.inst instanceof PackInst && c.t.instrument?.type === 'pack') for (const [pad, id] of Object.entries(c.t.instrument.pad_outputs ?? {})) { const k = list.length; add(id, null, false); if (list.length > k) list[k].pad = pad; }
      }
      edges.set(c, list);
    }
    // トポロジカル順。循環する辺は捨てる(バックエンドでも拒否している)。
    const seen = new Map<Ch, number>(), out: Ch[] = [];
    const visit = (c: Ch) => {
      seen.set(c, 1);
      edges.set(c, edges.get(c)!.filter(e => { if (seen.get(e.dst) === 1) return false; if (!seen.has(e.dst)) visit(e.dst); return true; }));
      for (const o of this.ch.values()) for (const f of o.fx) if (f.sc === c) { if (seen.get(o) === 1) f.sc = null; else if (!seen.has(o)) visit(o); }
      seen.set(c, 2); out.push(c);
    };
    for (const c of this.ch.values()) if (!seen.has(c)) visit(c);
    this.order = out.reverse();
    // 遅延補正: 各合流点で最も遅い経路に揃える
    const inLat = new Map<Ch, number>();
    for (const c of this.order) {
      c.outLat = (inLat.get(c) ?? 0) + c.fx.reduce((s, f) => { f.up = (inLat.get(c) ?? 0) + s; return s + f.u.latency; }, 0);
      for (const e of edges.get(c)!) inLat.set(e.dst, Math.max(inLat.get(e.dst) ?? 0, e.pad ? 0 : c.outLat));
    }
    const fed = new Set(Object.values(lanes).map(l => l.to));
    for (const c of this.order) {
      const lat = fed.has(c.id) ? inLat.get(c) ?? 0 : 0;
      if (!lat) c.own = undefined; else if (c.own?.d !== lat) c.own = { d: lat, l: new DelayLine(lat + 2), r: new DelayLine(lat + 2) };
      const next = edges.get(c)!;
      for (const e of next) {
        const o = c.edges.find(x => x.dst === e.dst && x.send === e.send && x.pad === e.pad), d = inLat.get(e.dst)! - (e.pad ? 0 : c.outLat);
        if (e.pad) { e.L = o?.L ?? new Float32Array(BLOCK); e.R = o?.R ?? new Float32Array(BLOCK); }
        e.delay = d; e.g = o?.g ?? 0;
        if (d > 0) { if (o?.delay === d) { e.dl = o.dl; e.dr = o.dr; } else { e.dl = new DelayLine(d + 2); e.dr = new DelayLine(d + 2); } }
      }
      c.edges = next;
      if (c.inst instanceof PackInst) c.inst.padOut = new Map(next.filter(e => e.pad).map(e => [e.pad!, [e.L!, e.R!]]));
    }
    this.latency = this.master?.outLat ?? 0;
    const solo = Object.values(T).some(t => t.solo);
    for (const c of this.ch.values()) {
      let ok = !solo || ['group', 'fx', 'master'].includes(c.t.type);
      for (let t: Track | undefined = c.t, g = 0; !ok && t && g < 32; g++) { ok = t.solo; t = t.output ? T[t.output] : undefined; if (t?.type === 'master') break; }
      c.audible = !!c.lane || (ok && !c.t.mute); // クリップの分は、流れ込む先のトラックが止める。サイドチェーンにはミュート中も届く
    }
  }
  private instrument(c: Ch) {
    const t = c.t;
    let key = '';
    if (t.type === 'sampler' && t.sampler_id && this.doc!.samplers[t.sampler_id]) key = 's:' + t.sampler_id;
    else if (t.type === 'instrument' && t.instrument?.type === 'pack') {
      const id = t.instrument.instrument_id; key = (this.definitions.has(id) ? 'pack:' : 'wait:') + id;
      if (key[0] === 'w' && !this.asked.has('def:' + id)) { this.asked.add('def:' + id); this.onMissingDefinition(id); }
    } else if (t.type === 'instrument') key = t.instrument?.type === 'drumkit' ? 'kit' : 'synth';
    if (key !== c.instKey) {
      // 音色を切り替えるとき、前の音は15msで絞ってクリックを防ぐ
      if (c.inst) { c.inst.allOff(); c.fade = { inst: c.inst, left: Math.round(this.sr * 0.015) }; }
      c.active = [];
      c.inst = !key || key.startsWith('wait:') ? null : key.startsWith('pack:') ? new PackInst(this.sr, this.definitions.get(key.slice(5))!, this.assets, k => this.miss(k)) : key === 'kit' ? new DrumKit(this.sr) : key === 'synth' ? new Synth(this.sr) : new SamplerInst(this.sr, this.doc!.samplers[t.sampler_id!], this.assets, k => this.miss(k));
      c.instKey = key;
    }
    if (c.inst instanceof PackInst && t.instrument?.type === 'pack') { c.inst.configure(t.instrument); c.inst.watch = e => this.watch?.({ ...e, track: c.lane?.to ?? c.id }); }
    if (c.inst instanceof Synth) c.inst.setParams(t.instrument?.params ?? {});
    if (c.inst instanceof SamplerInst) c.inst.setSampler(this.doc!.samplers[t.sampler_id!]);
  }
  private miss(key: string) { if (!this.asked.has(key)) { this.asked.add(key); this.onMissing(key); } }

  /** クリップの音を、鳴る範囲(フレーム)にして返す。ペダルが踏まれている間は離鍵を遅らせる */
  private *spans(cl: MidiClip) {
    const endT = cl.start + cl.length, ped = cl.cc['64'];
    for (const [note, n] of Object.entries(cl.notes)) {
      if (n.start < 0 || n.start >= cl.length) continue;
      let e = n.start + n.duration;
      if (ped?.length) {
        let down = false, up = Infinity;
        for (const p of ped) { if (p.tick <= e) down = p.value >= 64; else if (p.value < 64) { up = p.tick; break; } }
        if (down) e = up;
      }
      const s = this.frame(cl.start + n.start);
      yield { note, n, start: s, end: Math.max(s + 1, this.frame(Math.min(endT, cl.start + e))) };
    }
  }
  /** エフェクトが音程を取るトラックの音を並べる。そのトラックをミュートしていても使う(ガイドは普通、鳴らさない) */
  private guides() {
    this.refs.clear(); const doc = this.doc!;
    for (const c of this.ch.values()) for (const f of c.fx) { const pre = `fx:${f.id}:`, ks = Object.keys(c.t.automation).filter(k => k.startsWith(pre) && c.t.automation[k].length && isStepped(c.t.effects, k)); f.steps = ks.length ? ks.map(k => ({ key: k.slice(pre.length), pts: c.t.automation[k].map(p => ({ at: this.frame(p.tick), value: p.value })) })) : undefined; }
    for (const c of this.ch.values()) for (const f of c.fx) {
      if (!f.ref || this.refs.has(f.ref)) continue; const list: { start: number; end: number; pitch: number; top: number }[] = []; this.refs.set(f.ref, list);
      for (const cl of Object.values(doc.clips)) { if (cl.type !== 'midi' || cl.muted) continue; const s = doc.tracks[cl.track_id]; if (cl.track_id === f.ref || (s?.type === 'midi' && s.midi_out === f.ref && !s.mute)) for (const x of this.spans(cl)) list.push({ start: x.start, end: x.end, pitch: x.n.pitch, top: 0 }); }
      list.sort((a, b) => a.start - b.start || a.pitch - b.pitch); let top = 0; for (const x of list) x.top = top = Math.max(top, x.end);
    }
  }
  /** upサンプル前に届いた音の時刻に鳴っていた音を out に入れ、次に変わるまでのサンプル数を返す */
  private sounding(ref: ID, up: number, off: number, run: boolean, out: number[]) {
    out.length = 0; let next = Infinity, p = -1; const put = (v: number) => { let i = out.length; while (i > 0 && out[i - 1] > v) i--; if (out[i - 1] !== v) out.splice(i, 0, v); };
    if (this.playing && this.countIn <= 0 ? run : this.pos > 0) {
      const back = up - (run ? this.since : this.since + this.idle) - off; // 正なら、跳ぶ前の音がまだ届いている
      if (back > 0) { next = back; p = this.wrap >= 0 ? this.wrap - back : -1; } else { p = this.pos + off - up + (run ? 0 : this.idle); if (!run) { if (p >= this.pos) p = -1; else next = this.pos - p; } }
    }
    const list = this.refs.get(ref);
    if (p >= 0 && list?.length) {
      let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].start <= p) lo = m + 1; else hi = m; }
      if (lo < list.length) next = Math.min(next, list[lo].start - p);
      for (let i = lo - 1; i >= 0 && list[i].top > p; i--) if (list[i].end > p) { put(list[i].pitch); next = Math.min(next, list[i].end - p); }
    }
    for (const [id, set] of this.held) if (id === ref || this.doc?.tracks[id]?.midi_out === ref) for (const v of set) put(v);
    return next;
  }
  /** upサンプル前の再生位置(tick)。遅れて届いた音に、拍とオートメーションの位置を合わせる。ループで折り返した直後は、折り返す前の位置を返す */
  private late(up: number, off = 0) { return this.tempo.toTick(this.lateFrame(up, off) / this.sr); }
  private lateFrame(up: number, off = 0) { const back = up - this.since - off; return back > 0 && this.wrap >= 0 ? this.wrap - back : this.pos + off - up; }
  /** 上流で遅れて届いた音の位置を渡す。音程を他のトラックから取る時は音の変わり目で、遅れて届くループの折り返しではその場所で、ブロックを割る */
  private runFx(f: Ch['fx'][number], L: Float32Array, R: Float32Array, n: number, ctx: FxContext) {
    const up = f.up ?? 0, shift = up > 0 && ctx.playing;
    const exact = ctx.playing && (!!f.steps || f.u.type === 'trance_gate'); // 切り替えの点とテンポの変わり目でも、ブロックを割る
    if (!f.ref && !shift && !exact) return f.u.process(L, R, n, ctx, f.sc?.tapL, f.sc?.tapR);
    const turn = shift && this.wrap >= 0 ? up - this.since : 0;
    for (let o = 0; o < n;) {
      let k = n - o; if (turn > o) k = Math.min(k, turn - o);
      if (f.ref) k = Math.min(k, Math.max(1, Math.ceil(this.sounding(f.ref, up, o, ctx.playing, f.notes!))));
      const c = { ...ctx, tick: ctx.tick + o * ctx.ticksPerSample, notes: f.ref ? f.notes : undefined, clip: ctx.clip && { ...ctx.clip, left: ctx.clip.left - o } };
      if (shift) { c.tick = this.late(up, o); c.bpm = this.tempo.bpmAt(c.tick); c.ticksPerSample = c.bpm / 60 * 960 / this.sr; }
      if (exact) {
        const at = this.lateFrame(up, o); c.frame = at; c.tick = this.tempo.toTick(at / this.sr); c.bpm = this.tempo.bpmAt(c.tick); c.ticksPerSample = c.bpm / 60 * 960 / this.sr;
        const turnAt = this.tempo.nextChange(c.tick); if (turnAt < Infinity) k = Math.min(k, Math.max(1, Math.ceil(this.tempo.toSec(turnAt) * this.sr - at)));
        for (const s of f.steps ?? []) { let i = 0; while (i < s.pts.length && s.pts[i].at <= at) i++; f.u.setParam(s.key, s.pts[Math.max(0, i - 1)].value); if (i < s.pts.length) k = Math.min(k, Math.max(1, s.pts[i].at - at)); }
      }
      if (k === n) f.u.process(L, R, n, c, f.sc?.tapL, f.sc?.tapR); else f.u.process(L.subarray(o, o + k), R.subarray(o, o + k), k, c, f.sc?.tapL.subarray(o, o + k), f.sc?.tapR.subarray(o, o + k));
      o += k;
    }
  }

  private compile(c: Ch) {
    const doc = this.doc!, only = c.lane?.clip, to = c.lane?.to ?? c.id, was = new Map(c.clips.map(k => [k.id, k])); c.ev = []; c.ctl = []; c.bends = []; c.clips = [];
    if (c.lane?.ghost) { this.cursor(c); return; }
    for (const [id, cl] of Object.entries(doc.clips)) {
      if (cl.muted) continue; const mine = only ? id === only : !hasFx(cl); // 自分の担当でないクリップからは、後ろへ続くCCだけを受け取る
      const src = doc.tracks[cl.track_id];
      if (cl.type === 'audio') {
        if (!mine || cl.track_id !== to) continue;
        const start = this.frame(cl.start);
        const o = was.get(id), key = vocalKey(cl); c.clips.push({ id, cur: o && baseKey(o.key) === baseKey(key) ? o.cur : undefined, c: cl, start, end: start + Math.round(cl.length * cl.stretch * this.sr / 48000), key });
        if (c.lane) this.range(c.lane, start, c.clips[0].end);
      } else {
        if (!(cl.track_id === to || (src?.type === 'midi' && src.midi_out === to && !src.mute))) continue;
        if (c.lane && mine) this.range(c.lane, this.frame(cl.start), this.frame(cl.start + cl.length));
        const endT = cl.start + cl.length;
        if (mine) for (const { note, n, start, end } of this.spans(cl)) c.ev.push({ start, end, pitch: n.pitch, vel: n.velocity, id: evId++, note });
        for (const cc in cl.cc) if (cc !== '64' && (mine || cc !== 'bend')) {
          const pts = cl.cc[cc], bend = cc === 'bend', stop = bend ? this.frame(endT) : Infinity, add = (frame: number, value: number) => { if (frame < stop) c.ctl.push({ frame, cc, value }); };
          if (bend && pts.length) c.bends.push([this.frame(cl.start + pts[0].tick), stop]);
          pts.forEach((p, i) => {
            add(this.frame(cl.start + p.tick), p.value);
            const q = pts[i + 1]; // 点の間は約5msごとに直線補間
            if (q && q.value !== p.value) { const a = this.frame(cl.start + p.tick), b = this.frame(cl.start + q.tick), k = Math.min(400, Math.floor((b - a) / (this.sr * 0.005))); for (let j = 1; j < k; j++) add(a + Math.round((b - a) * j / k), p.value + (q.value - p.value) * j / k); }
          });
        }
      }
    }
    c.ev.sort((a, b) => a.start - b.start || a.pitch - b.pitch); c.ctl.sort((a, b) => a.frame - b.frame);
    this.cursor(c); if (this.playing) this.restoreCC(c);
  }
  private range(l: NonNullable<Ch['lane']>, a: number, b: number) { const t = this.tempo.toTick(b / this.sr); l.span = [a, b]; l.back = k => b - this.frame(Math.max(0, t - k)); }
  private cursor(c: Ch) {
    const find = (n: number, f: (i: number) => number) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (f(m) < this.pos) lo = m + 1; else hi = m; } return lo; };
    c.ni = find(c.ev.length, i => c.ev[i].start); c.ci = find(c.ctl.length, i => c.ctl[i].frame);
  }

  // ---- トランスポート ----
  play(posFrames = this.pos, countInBars = 0) {
    this.stopNotes(); this.pos = Math.max(0, Math.round(posFrames)); this.playing = true; this.pass = 0; this.since = 0; this.wrap = -1; this.idle = 0; this.loud.reset();
    for (const c of this.order) { if (c.inst instanceof SamplerInst) c.inst.resetSelection(); if (c.inst instanceof PackInst) c.inst.reset(); }
    this.chase();
    const b = barPosition(this.doc?.time_signatures ?? [], this.tempo.toTick(this.pos / this.sr));
    this.countIn = Math.round(countInBars * b.num * 4 / b.den * 60 / this.tempo.bpmAt(b.barStart) * this.sr); this.countPos = 0;
  }
  stop() { this.playing = false; this.countIn = 0; this.idle = 0; this.stopNotes(); }
  seek(f: number) { this.stopNotes(); this.pos = Math.max(0, Math.round(f)); this.since = 0; this.wrap = -1; if (this.playing) this.chase(); }
  private stopNotes() { for (const c of this.order) { for (const e of c.active) c.inst?.noteOff(e.id); c.active = []; if (!c.live) c.inst?.allOff(); } }
  private setCC(c: Ch, cc: string, v: number) { c.used.add(cc); c.inst?.setCC(cc, v); }
  /** 今の位置でのCCの値にそろえる。曲が触っていないCC(外部鍵盤など)は変えない */
  private restoreCC(c: Ch) {
    const now = new Map<string, number>(); for (let i = 0; i < c.ci; i++) now.set(c.ctl[i].cc, c.ctl[i].value);
    for (const cc of new Set([...c.used, ...now.keys()])) {
      if (cc === 'bend' && !this.bent(c, this.pos)) continue; // 次の音の直前に unbend が戻す
      const v = now.get(cc); if (v !== undefined) this.setCC(c, cc, v); else { c.inst?.setCC(cc, CC_REST[cc] ?? 0); c.used.delete(cc); }
    }
  }
  private bent(c: Ch, f: number) { return c.bends.some(([a, b]) => a <= f && f < b); }
  /** ベンドはそれを描いたクリップの中だけで効く。終わりですぐ戻すと余韻の音程が跳ぶので、外で次の音が鳴る時に戻す */
  private unbend(c: Ch, f: number) { if (c.used.has('bend') && !(this.playing && this.bent(c, f))) { c.used.delete('bend'); c.inst?.setCC('bend', 0); } }
  private chase() {
    for (const c of this.order) {
      this.cursor(c);
      this.restoreCC(c);
      if (c.inst?.chase) for (let i = c.ni - 1; i >= 0; i--) { const e = c.ev[i]; if (e.end > this.pos) this.on(c, e); }
    }
  }
  private on(c: Ch, e: Ev) { this.watch?.({ t: 'note', track: c.lane?.to ?? c.id, note: e.note, pitch: e.pitch, vel: e.vel, pass: this.pass }); this.unbend(c, Math.max(e.start, this.pos)); c.inst!.noteOn(e.id, e.pitch, e.vel, e.start); c.active.push(e); }

  // ---- ライブ操作 ----
  noteOn(track: ID, pitch: number, vel: number) {
    const c = this.ch.get(track), d = c?.t.type === 'midi' && c.t.midi_out ? this.ch.get(c.t.midi_out) : c;
    if (!d?.inst) { this.hold(track, pitch); return; }
    { const h = this.pedal.get(track); this.pedal.delete(track); this.noteOff(track, pitch); if (h) { h.delete(pitch); this.pedal.set(track, h); } }
    this.hold(track, pitch); const id = evId++; d.live++; this.unbend(d, this.pos); d.inst.noteOn(id, pitch, vel, id); this.liveNotes.set(track + ':' + pitch, { inst: d.inst, id });
  }
  private hold(track: ID, pitch: number) { let s = this.held.get(track); if (!s) this.held.set(track, s = new Set()); s.add(pitch); }
  /** 外部MIDI鍵盤などのライブCC。64(ペダル)は離鍵を保留する */
  liveCC(track: ID, cc: string, v: number) {
    const c = this.ch.get(track), d = c?.t.type === 'midi' && c.t.midi_out ? this.ch.get(c.t.midi_out) : c;
    if (cc !== '64') { d?.inst?.setCC(cc, v); return; }
    if (v >= 64) { if (!this.pedal.has(track)) this.pedal.set(track, new Set()); return; }
    const held = this.pedal.get(track); this.pedal.delete(track); held?.forEach(p => this.noteOff(track, p));
  }
  noteOff(track: ID, pitch: number) {
    if (this.pedal.has(track)) { this.pedal.get(track)!.add(pitch); return; }
    this.held.get(track)?.delete(pitch);
    const k = track + ':' + pitch, n = this.liveNotes.get(k); if (!n) return;
    n.inst.noteOff(n.id); this.liveNotes.delete(k);
    for (const c of this.order) if (c.inst === n.inst) c.live = Math.max(0, c.live - 1);
  }
  panic() { this.liveNotes.clear(); this.held.clear(); this.pedal.clear(); for (const c of this.order) { c.inst?.kill(); c.active = []; c.live = 0; } this.preview = null; }
  /** ドラッグ中のフェーダーなど、確定前の値を直接鳴らす */
  setLive(track: ID, param: string, v: ParamValue) { for (const c of this.ch.values()) if (c.id === track || (c.lane?.to === track && param.startsWith('inst:'))) this.param(c, param, v); }
  startPreview(key: string, start = 0, end = 0, loop = false, rev = false, gainDb = 0) {
    const a = this.assets.get(key); if (!a) return false;
    this.preview = { a, start, end: end > start ? Math.min(end, a.length) : a.length, pos: 0, loop, rev, g: dbToGain(gainDb) }; this.watch?.({ t: 'preview', key, start, end: this.preview.end }); return true;
  }
  stopPreview() { this.preview = null; }
  get previewPos() { const p = this.preview; return p ? (p.rev ? p.end - p.pos : p.start + p.pos) : -1; }
  addAsset(key: string, a: Asset) { this.assets.set(key, a); this.asked.delete(key); }
  /** 使わなくなった素材(編集前の計算結果)を捨てる */
  dropAsset(key: string) { this.assets.delete(key); this.asked.delete(key); }

  /** その設定が効く場所まで、音が何サンプル遅れて届くか */
  private lag(c: Ch, k: string) { return k.startsWith('inst:') ? 0 : k.startsWith('fx:') ? c.fx.find(f => f.id === k.split(':')[1])?.up ?? 0 : c.outLat; }
  private param(c: Ch, k: string, x: ParamValue) {
    if (k.startsWith('fx:')) { const [, id, p] = k.split(':'); c.fx.find(f => f.id === id)?.u.setParam(p, x); return; }
    const v = Number(x); if (k === 'volume') c.vol = v; else if (k === 'pan') c.pan = v;
    else if (k.startsWith('send:')) c.live_sends = { ...c.live_sends, [k.slice(5)]: v };
    else if (k.startsWith('inst:')) c.inst?.setParam(k.slice(5), v);
  }

  // ---- 信号処理 ----
  process(L: Float32Array, R: Float32Array, n: number, inL?: Float32Array, inR?: Float32Array) {
    let o = 0;
    while (o < n) {
      let k = Math.min(BLOCK, n - o);
      const lp = this.doc?.loop, le = lp?.enabled && this.loopOn ? this.frame(lp.end) : Infinity;
      if (this.countIn > 0) k = Math.min(k, this.countIn);
      else if (this.playing && this.pos < le) k = Math.min(k, le - this.pos);
      this.block(L, R, o, k, inL, inR);
      o += k;
      if (this.countIn > 0) { this.countIn -= k; this.countPos += k; }
      else if (!this.playing) this.idle += k;
      else { this.pos += k; this.since += k; if (this.pos === le) { this.wrap = le; this.since = 0; this.stopNotes(); this.pos = this.frame(lp!.start); this.watch?.({ t: 'loop', pass: ++this.pass }); this.chase(); } }
    }
  }
  private block(oL: Float32Array, oR: Float32Array, off: number, n: number, inL?: Float32Array, inR?: Float32Array) {
    const run = this.playing && this.countIn <= 0, a = this.pos, b = a + n, tick = this.tempo.toTick(a / this.sr), bpm = this.tempo.bpmAt(tick);
    const ctx: FxContext = { bpm, tick, ticksPerSample: bpm / 60 * 960 / this.sr, playing: run, key: this.doc?.key, scale: this.doc?.scale };
    for (const c of this.order) { c.L.fill(0, 0, n); c.R.fill(0, 0, n); }
    for (const c of this.order) {
      const L = c.L, R = c.R, au = c.t.automation, ln = c.lane;
      if (ln) { // 鳴り終わって余韻も消えたクリップは、エフェクトの中身を捨てて休む。始まる1秒前に用意する
        if ((run && ln.span[0] < b && ln.span[1] > a) || c.active.length) ln.quiet = 0;
        else if (ln.quiet > ln.hold) { const soon = run && ln.span[0] >= b && ln.span[0] - a < this.sr; for (const f of c.fx) if (soon) f.u.wake(); else f.u.sleep(); continue; }
      }
      if (c.own) { c.tapL.set(L); c.tapR.set(R); L.fill(0, 0, n); R.fill(0, 0, n); } // 届いた音をよけておき、自分の音だけを遅らせて足す
      if (run) for (const k in au) if (au[k].length && !isStepped(c.t.effects, k)) { const up = this.lag(c, k); this.param(c, k, automationAt(au[k], up ? this.late(up) : tick)); }
      if (run) for (const cl of c.clips) if (cl.start < b && cl.end > a) this.renderClip(cl, L, R, a, n);
      if (c.t.monitor && inL && c.t.type === 'audio') {
        const r = inR ?? inL, m = c.t.input;
        for (let i = 0; i < n; i++) {
          const x = inL[off + i], y = r[off + i];
          if (m === 'left') { L[i] += x; R[i] += x; } else if (m === 'right') { L[i] += y; R[i] += y; } else if (m === 'mono') { L[i] += (x + y) / 2; R[i] += (x + y) / 2; } else { L[i] += x; R[i] += y; }
        }
      }
      for (const e of c.edges) if (e.pad) { e.L!.fill(0, 0, n); e.R!.fill(0, 0, n); }
      if (c.inst) {
        let p = 0;
        if (run) for (;;) { // イベント位置でブロックを割り、サンプル精度で発音する
          let t = b;
          if (c.ni < c.ev.length) t = Math.min(t, c.ev[c.ni].start);
          if (c.ci < c.ctl.length) t = Math.min(t, c.ctl[c.ci].frame);
          for (const e of c.active) if (e.end < t) t = e.end;
          if (t >= b) break;
          const q = Math.max(p, t - a);
          c.inst.render(L, R, p, q, ctx); p = q;
          if (c.active.length) c.active = c.active.filter(e => { if (e.end <= t) { c.inst!.noteOff(e.id); return false; } return true; });
          while (c.ci < c.ctl.length && c.ctl[c.ci].frame <= t) { this.setCC(c, c.ctl[c.ci].cc, c.ctl[c.ci].value); c.ci++; }
          while (c.ni < c.ev.length && c.ev[c.ni].start <= t) this.on(c, c.ev[c.ni++]);
        }
        c.inst.render(L, R, p, n, ctx);
      }
      if (c.fade) {
        const f = c.fade, T = this.sr * 0.015; this.fl.fill(0, 0, n); this.fr.fill(0, 0, n); f.inst.render(this.fl, this.fr, 0, n, ctx);
        for (let i = 0; i < n; i++) { const g = Math.max(0, f.left - i) / T; L[i] += this.fl[i] * g; R[i] += this.fr[i] * g; }
        if ((f.left -= n) <= 0) c.fade = undefined;
      }
      if (c.own) for (let i = 0; i < n; i++) { const o = c.own; o.l.write(L[i]); o.r.write(R[i]); L[i] = o.l.read(o.d + 1) + c.tapL[i]; R[i] = o.r.read(o.d + 1) + c.tapR[i]; }
      if (ln) {
        let left = ln.span[1] - a; const len = ln.span[1] - ln.span[0];
        for (const f of c.fx) { this.runFx(f, L, R, n, { ...ctx, clip: { left, len, back: ln.back } }); left += f.u.latency; }
        let q = true; for (let i = 0; i < n && q; i++) q = Math.abs(L[i]) < 1e-6 && Math.abs(R[i]) < 1e-6;
        ln.quiet = q ? ln.quiet + n : 0;
      } else for (const f of c.fx) this.runFx(f, L, R, n, ctx);
      c.tapL.set(L.subarray(0, n)); c.tapR.set(R.subarray(0, n));
      // フェーダー。前ブロックの値から直線でつなぎ、ジッパーノイズを防ぐ
      const v = c.audible ? dbToGain(c.vol) : 0, gl = v * Math.min(1, 1 - c.pan), gr = v * Math.min(1, 1 + c.pan);
      if (c.gl < 0) { c.gl = gl; c.gr = gr; }
      const dl = (gl - c.gl) / n, dr = (gr - c.gr) / n;
      let x = c.gl, y = c.gr, pl = c.pkL, pr = c.pkR, sl = 0, sr = 0;
      for (let i = 0; i < n; i++) {
        x += dl; y += dr; const l = (L[i] *= x), r = (R[i] *= y), al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
        if (al > pl) pl = al; if (ar > pr) pr = ar; sl += l * l; sr += r * r;
      }
      c.gl = gl; c.gr = gr; c.pkL = pl; c.pkR = pr; c.sqL += sl; c.sqR += sr; c.sn += n;
      for (const e of c.edges) {
        const sL = e.pad ? e.L! : e.pre ? c.tapL : L, sR = e.pad ? e.R! : e.pre ? c.tapR : R, D = e.dst;
        const g = e.pad ? ((ln ? this.ch.get(ln.to)! : c).audible ? 1 : 0) : !e.send ? 1 : e.pre && !c.audible ? 0 : dbToGain(c.live_sends?.[e.send] ?? c.t.sends[e.send]?.level_db ?? -96), dg = (g - e.g) / n;
        const ramp = !!e.send || !!e.pad; let z = ramp ? e.g : 1; const inc = ramp ? dg : 0;
        for (let i = 0; i < n; i++) {
          z += inc; let l = sL[i] * z, r = sR[i] * z;
          if (e.dl) { e.dl.write(l); e.dr!.write(r); l = e.dl.read(e.delay + 1); r = e.dr!.read(e.delay + 1); }
          D.L[i] += l; D.R[i] += r;
        }
        e.g = g;
      }
    }
    const m = this.master;
    if (m) { this.loud.push(m.L, m.R, n); oL.set(m.L.subarray(0, n), off); oR.set(m.R.subarray(0, n), off); }
    else { oL.fill(0, off, off + n); oR.fill(0, off, off + n); }
    if (this.preview) this.renderPreview(oL, oR, off, n);
    if ((this.metronome && this.playing) || this.countIn > 0 || this.clickEnv > 1e-4) this.click(oL, oR, off, n);
  }
  private renderClip(k: CClip, L: Float32Array, R: Float32Array, a: number, n: number) {
    let as = this.assets.get(k.key);
    if (!as) { this.miss(k.key); const b = baseKey(k.key); if (b === k.key) return; as = k.cur ?? this.assets.get(b); if (!as) { this.miss(b); return; } }
    if (k.cur && k.cur !== as) { this.mixClip(k, k.cur, L, R, a, n, 1, 0); this.mixClip(k, as, L, R, a, n, 0, 1); } else this.mixClip(k, as, L, R, a, n, 1, 1); // 差し替わる時は1ブロックで混ぜる
    k.cur = as;
  }
  private mixClip(k: CClip, as: Asset, L: Float32Array, R: Float32Array, a: number, n: number, g0: number, g1: number) {
    const c = k.c, l = as.channels[0], r = as.channels[1] ?? l, step = 48000 / this.sr, g = dbToGain(c.gain_db);
    const p0 = c.offset * c.stretch, len = c.length * c.stretch, fi = c.fade_in, fo = c.fade_out, N = as.length;
    for (let i = Math.max(0, k.start - a), e = Math.min(n, k.end - a); i < e; i++) {
      const t = (a + i - k.start) * step, x = c.reverse ? p0 + len - 1 - t : p0 + t, j = Math.floor(x), f = x - j;
      if (j < 0 || j >= N) continue;
      let v = g0 === g1 ? g : g * (g0 + (g1 - g0) * (i + 1) / n);
      if (t < fi) v *= Math.sin(t / fi * Math.PI / 2);
      if (len - t < fo) v *= Math.sin(Math.max(0, len - t) / fo * Math.PI / 2);
      if (f < 1e-6) { L[i] += l[j] * v; R[i] += r[j] * v; }
      else { L[i] += hermite(l[j - 1] ?? 0, l[j], l[j + 1] ?? 0, l[j + 2] ?? 0, f) * v; R[i] += hermite(r[j - 1] ?? 0, r[j], r[j + 1] ?? 0, r[j + 2] ?? 0, f) * v; }
    }
  }
  private renderPreview(L: Float32Array, R: Float32Array, off: number, n: number) {
    const p = this.preview!, l = p.a.channels[0], r = p.a.channels[1] ?? l, len = p.end - p.start, step = 48000 / this.sr;
    for (let i = 0; i < n; i++) {
      if (p.pos >= len) { if (p.loop) p.pos = 0; else { this.preview = null; return; } }
      const e = Math.min(1, p.pos / 64, (len - p.pos) / 64) * p.g, x = Math.floor(p.rev ? p.end - 1 - p.pos : p.start + p.pos);
      L[off + i] += l[x] * e; R[off + i] += r[x] * e; p.pos += step;
    }
  }
  private click(L: Float32Array, R: Float32Array, off: number, n: number) {
    let at = -1;
    if (this.countIn > 0) {
      const b = barPosition(this.doc!.time_signatures, this.tempo.toTick(this.pos / this.sr)), len = Math.round(60 / this.tempo.bpmAt(b.barStart) * 4 / b.den * this.sr);
      const k = Math.ceil(this.countPos / len); if (k * len < this.countPos + n) { at = k * len - this.countPos; this.clickF = k % b.num ? 1000 : 1500; }
    } else if (this.metronome && this.playing) {
      const t = this.tempo.toTick(this.pos / this.sr), b = barPosition(this.doc!.time_signatures, t), len = 3840 / b.den;
      for (const k of [b.beat - 1, b.beat]) { const f = this.frame(b.barStart + k * len); if (f >= this.pos && f < this.pos + n) { at = f - this.pos; this.clickF = k % b.num ? 1000 : 1500; } }
    }
    const d = Math.exp(-1 / (0.012 * this.sr));
    for (let i = 0; i < n; i++) {
      if (i === at) { this.clickEnv = 0.35; this.clickPh = 0; }
      const s = Math.sin(this.clickPh) * this.clickEnv; this.clickPh += 2 * Math.PI * this.clickF / this.sr; this.clickEnv *= d;
      L[off + i] += s; R[off + i] += s;
    }
  }
  readMeters(): Meters {
    const m: Meters = {};
    for (const c of this.order) { if (c.lane) continue; const k = Math.max(1, c.sn); m[c.id] = [c.pkL, c.pkR, Math.sqrt(c.sqL / k), Math.sqrt(c.sqR / k)]; c.pkL = c.pkR = c.sqL = c.sqR = c.sn = 0; }
    return m;
  }
}
export function automationAt(pts: AutoPoint[], tick: number) {
  if (tick <= pts[0].tick) return pts[0].value;
  let lo = 0, hi = pts.length - 1;
  if (tick >= pts[hi].tick) return pts[hi].value;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].tick <= tick) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi];
  return a.value + (b.value - a.value) * (tick - a.tick) / Math.max(1, b.tick - a.tick);
}

/** 点の間をつながない読み方。最初の点より前は、その点の値 */
export function steppedAt(pts: AutoPoint[], tick: number) { let v = pts[0].value; for (const p of pts) { if (p.tick > tick) break; v = p.value; } return v; }

/** 再生に必要な素材キーの一覧 */
export function requiredAssets(p: Project, defs: Map<string, PackDef> = builtinDefinitions()): string[] {
  const s = new Set<string>(requiredPackAssets(p, defs)), both = (z: Zone, k: string) => { s.add(k); s.add(zoneKey(z, k)); };
  for (const c of Object.values(p.clips)) if (c.type === 'audio' && !c.muted) { s.add(assetKey(c.media_id, c.stretch, c.pitch)); s.add(vocalKey(c)); }
  for (const [tid, t] of Object.entries(p.tracks)) {
    const sm = t.type === 'sampler' && t.sampler_id ? p.samplers[t.sampler_id] : null; if (!sm) continue;
    for (const z of Object.values(sm.zones)) {
      if (sm.params.mode !== 'pitch_shift') { both(z, z.media_id); continue; }
      const tune = z.coarse_tune + z.fine_tune / 100 + Number(sm.params.coarse_tune ?? 0) + Number(sm.params.fine_tune ?? 0) / 100;
      const add = (k: number) => both(z, assetKey(z.media_id, 1, Math.round((z.key_track && !sm.params.drum_mode ? k - z.root_note : 0) + tune)));
      add(z.root_note);
      for (const c of Object.values(p.clips)) if (c.type === 'midi' && (c.track_id === tid || p.tracks[c.track_id]?.midi_out === tid)) for (const n of Object.values(c.notes)) if (n.pitch >= z.key_low && n.pitch <= z.key_high) add(n.pitch);
    }
  }
  return [...s];
}
