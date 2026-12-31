/** AudioWorkletとの窓口。高頻度の値(位置・メーター)はReactを通さず、このオブジェクトから直接読む。 */
import { TempoMap, builtinDefinitions, hannSpectrumDb, packAssets, parseWav, requiredAssets, type Meters, type Project, type WatchEvent } from '@engine';
import { API, api, raw } from '../api/client.ts';
import { doc, onDoc, onServer, sendWs, tempo } from '../stores/project.ts';
import { toast, ui } from '../stores/ui.ts';
import workletUrl from './worklet.ts?worker&url';

export interface NoteEvent { on: boolean; track: string; pitch: number; vel: number; pos: number; playing: boolean }
type Events = { state: void; note: NoteEvent; assets: void; recData: { data: Float32Array; pos: number }; recStart: { pos: number; tick: number }; recEnd: void; watch: WatchEvent; meters: Meters; live: { track: string; param: string } };
const SR = 48000;
export const assetUrl = (key: string) => {
  if (key.startsWith('pack:')) { const [i, f] = key.slice(5).split(/\/(.*)/s); return `${API}/instruments/${encodeURIComponent(i)}/samples/${encodeURIComponent(f)}`; }
  const [id, s, p] = key.split('|'); return `${API}/media/${id}/audio${s ? `?stretch=${s}&pitch=${p}` : ''}`;
};

class AudioClient {
  ctx: AudioContext | null = null; node: AudioWorkletNode | null = null; private analyser: AnalyserNode | null = null; private src: MediaStreamAudioSourceNode | null = null;
  playing = false; counting = false; loading = 0; meters: Meters = {}; peakHold: Record<string, number> = {}; clipped = new Set<string>(); previewPos = -1; inputLevel = 0;
  loud = { momentary: -Infinity, short: -Infinity, integrated: -Infinity, truePeak: -Infinity };
  private pos = 0; private at = 0; private have = new Map<string, Promise<void>>(); private defs = new Set<string>(); private defMap = builtinDefinitions(); private ls = new Map<string, Set<(v: any) => void>>(); private starting: Promise<void> | null = null;
  on<K extends keyof Events>(k: K, f: (v: Events[K]) => void) { let s = this.ls.get(k); if (!s) this.ls.set(k, s = new Set()); s.add(f); return () => { s.delete(f); }; }
  private emit<K extends keyof Events>(k: K, v?: Events[K]) { this.ls.get(k)?.forEach(f => f(v)); }
  get enabled() { return this.ctx?.state === 'running'; }

  /** ユーザー操作の中で呼ぶ(自動再生制限のため) */
  enable(): Promise<void> {
    if (this.enabled) return Promise.resolve();
    return this.starting ??= (async () => {
      if (!this.ctx) {
        const c = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' }); await c.audioWorklet.addModule(workletUrl);
        const n = new AudioWorkletNode(c, 'waveforge', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        const a = c.createAnalyser(); a.fftSize = 32768; n.connect(a); a.connect(c.destination);
        this.ctx = c; this.node = n; this.analyser = a; n.port.onmessage = e => this.message(e.data); n.onprocessorerror = () => toast('オーディオエンジンが停止しました。ページを再読み込みしてください', 'error');
        c.onstatechange = () => this.emit('state');
        if (this.heard) { this.post({ t: 'doc', doc: this.heard }); this.loadAll(); }
        this.post({ t: 'metronome', on: ui().metronome }); this.post({ t: 'watch', on: this.watching });
      }
      await this.ctx.resume(); this.report(); this.emit('state');
    })().finally(() => { this.starting = null; });
  }
  private post(m: any, tr: Transferable[] = []) { this.node?.port.postMessage(m, tr); }
  private message(m: any) {
    if (m.t === 'pos') {
      const was = this.playing, wc = this.counting; this.pos = m.pos; this.at = m.time; this.playing = m.playing; this.counting = m.countIn > 0; this.previewPos = m.preview; this.meters = m.meters; if (m.loud) this.loud = m.loud; if (this.watching) this.emit('meters', m.meters);
      for (const k in m.meters) { const p = Math.max(m.meters[k][0], m.meters[k][1]); this.peakHold[k] = Math.max(p, (this.peakHold[k] ?? 0)); if (p > 1) this.clipped.add(k); }
      if (was !== m.playing || wc !== this.counting) { this.emit('state'); this.report(); }
    } else if (m.t === 'missing') void this.load(m.key); else if (m.t === 'missingDef') void this.loadDef(m.id);
    else if (m.t === 'watch') this.emit('watch', m.ev);
    else if (m.t === 'note') this.emit('note', m); else if (m.t === 'rec') this.emit('recData', m); else if (m.t === 'recStart') this.emit('recStart', m); else if (m.t === 'recEnd') this.emit('recEnd');
  }
  report() { sendWs({ type: 'state', audio_enabled: this.enabled, playing: this.playing, position_ticks: Math.round(this.tick()) }); }

  /** 耳に届いている位置(フレーム)。ワークレットの報告をAudioContextの時刻で補間する。 */
  frames() {
    if (!this.playing || this.counting || !this.ctx) return this.pos;
    let f = this.pos + (this.ctx.currentTime - this.at - (this.ctx.outputLatency || 0)) * SR; const l = this.heard?.loop, tm = this.tm;
    if (l?.enabled) { const a = tm.toSec(l.start) * SR; if (f < a && this.pos >= a && this.pos - a < SR * .5) f = Math.max(0, tm.toSec(l.end) * SR - (a - f)); }
    return Math.max(0, f);
  }
  tick() { return this.heard ? this.tm.toTick(this.frames() / SR) : 0; }
  // ---- 試聴用の文書(音楽制作講座)。編集中の曲には触れずに、エンジンが鳴らす文書だけを差し替える ----
  private aud: Project | null = null; private audTm: TempoMap | null = null;
  /** いま鳴らしている文書 */
  get heard(): Project | null { return this.aud ?? doc() ?? null; }
  private get tm() { return this.audTm ?? tempo(); }
  /** 音源の定義(音量の測定用) */
  get definitions() { return this.defMap; }
  /** 再生位置(拍)を保ったまま、鳴らす文書を差し替える。nullで編集中の曲に戻る。ノートとテンポが同じなら、ミュート・音量・エフェクトの差だけを送る */
  audition(d: Project | null) {
    const was = this.aud, now = d ?? doc(); if (was === d) return; const at = this.tick(), old = JSON.stringify((was ?? doc())?.tempo_map); this.aud = d; this.audTm = d ? new TempoMap(d.tempo_map) : null; if (!now) return;
    if (was && d && was.clips === d.clips && was.loop === d.loop && old === JSON.stringify(d.tempo_map) && Object.keys(was.tracks).join() === Object.keys(d.tracks).join()) {
      const ops = Object.keys(d.tracks).flatMap(i => (['mute', 'volume_db', 'effects'] as const).filter(k => was.tracks[i][k] !== d.tracks[i][k]).map(k => [['tracks', i, k], was.tracks[i][k], d.tracks[i][k]])); if (ops.length) this.post({ t: 'patch', ops }); return;
    }
    this.post({ t: 'doc', doc: now }); this.loadAll(); if (old !== JSON.stringify(now.tempo_map)) this.seek(at);
  }
  async play(tick?: number, countIn = 0) { await this.enable(); await this.ready(4000); this.post({ t: 'play', pos: tick === undefined ? undefined : Math.round(this.tm.toSec(tick) * SR), countIn }); }
  stop() { this.post({ t: 'stop' }); }
  toggle() { return this.playing ? this.stop() : void this.play(); }
  seek(tick: number) { const p = Math.max(0, Math.round(this.tm.toSec(Math.max(0, tick)) * SR)); this.pos = p; this.at = this.ctx?.currentTime ?? 0; this.post({ t: 'seek', pos: p }); this.report(); }
  private watching = false;
  /** 発音・ループ・試聴の通知を受け取る(チュートリアルの達成判定用) */
  watch(on: boolean) { this.watching = on; this.post({ t: 'watch', on }); }
  metronome(on: boolean) { this.post({ t: 'metronome', on }); }
  private got = new Set<string>(); private waiting = new Map<string, object>(); // 送り終えた素材 / 録音の読み込みを待っている音
  /** 実録音源の録音は、初めて弾く時に読み込む。待つ必要がある時だけPromiseを返す */
  private prepare(track: string, pitch: number): Promise<unknown> | null {
    const d = this.heard, t = d?.tracks[track], i = (t?.type === 'midi' && t.midi_out ? d!.tracks[t.midi_out] : t)?.instrument; if (!this.enabled || i?.type !== 'pack') return null;
    const need = () => { const def = this.defMap.get(i.instrument_id); return def ? packAssets(def, [pitch]).filter(k => !this.got.has(k)) : null; }, k = need(); if (k && !k.length) return null;
    return (async () => { if (!k) { void this.loadDef(i.instrument_id); for (let n = 0; n < 200 && !this.defMap.has(i.instrument_id); n++) await new Promise(r => setTimeout(r, 25)); } await Promise.all((need() ?? []).map(x => this.load(x))); })();
  }
  noteOn(track: string, pitch: number, vel = 100) {
    void this.enable(); const on = () => this.post({ t: 'on', track, pitch, vel }), w = this.prepare(track, pitch), id = `${track}:${pitch}`; if (!w) return on();
    const me = {}; this.waiting.set(id, me); void w.then(() => { if (this.waiting.get(id) === me) { this.waiting.delete(id); on(); } }); // 待つ間に離した音は鳴らさない
  }
  noteOff(track: string, pitch: number) { this.waiting.delete(`${track}:${pitch}`); this.post({ t: 'off', track, pitch }); }
  /** 外部MIDIのCC。cc: '64' / '1' / '11' / '74' / 'bend'(半音) */
  cc(track: string, cc: string, value: number) { this.post({ t: 'cc', track, cc, value }); }
  panic() { this.waiting.clear(); this.post({ t: 'panic' }); }
  /** ドラッグ中の値。確定時は exec() で保存する。param: volume / pan / send:<id> / fx:<id>:<param> / inst:<param> */
  live(track: string, param: string, value: number) { this.post({ t: 'live', track, param, value }); this.emit('live', { track, param }); }
  /** 素材の試聴(フレーム範囲)。keyは素材IDまたはassetKeyの値。 */
  async preview(key: string, start = 0, end = 0, o: { loop?: boolean; reverse?: boolean; gainDb?: number } = {}) { await this.enable(); await this.load(key); this.post({ t: 'preview', key, start, end, loop: !!o.loop, rev: !!o.reverse, gain: o.gainDb ?? 0 }); }
  stopPreview() { this.post({ t: 'stopPreview' }); }

  load(key: string): Promise<void> {
    let p = this.have.get(key); if (p) return p;
    this.loading++; this.emit('assets');
    p = raw('GET', assetUrl(key)).then(r => r.arrayBuffer()).then(b => { const a = parseWav(b); this.post({ t: 'asset', key, asset: a }, a.channels.map(c => c.buffer as ArrayBuffer)); this.got.add(key); })
      .catch(e => { this.have.delete(key); toast(`素材を読み込めません: ${e.message}`, 'error'); }).finally(() => { this.loading--; this.emit('assets'); });
    this.have.set(key, p); return p;
  }
  private async loadDef(id: string) { if (this.defs.has(id)) return; this.defs.add(id); this.loading++; this.emit('assets'); try { const def = await api.get(`/instruments/${encodeURIComponent(id)}/definition`); this.defMap.set(id, def); this.post({ t: 'def', id, def }); this.loadAll(); } catch (e: any) { this.defs.delete(id); toast(`音源 ${id}: ${e.message}`, 'error'); } finally { this.loading--; this.emit('assets'); } }
  loadAll() { if (this.ctx && this.heard) for (const k of requiredAssets(this.heard, this.defMap)) void this.load(k); }
  /** 読み込み中の素材を(上限つきで)待つ */
  async ready(ms = 10000) { const t = performance.now(); this.loadAll(); while (this.loading && performance.now() - t < ms) await new Promise(r => setTimeout(r, 30)); }

  /** マスター出力のスペクトル(Hann窓, dBFS)。outの長さ=fftSize/2 */
  spectrum(fftSize: number, out: Float32Array) { if (!this.analyser) return false; const x = new Float32Array(32768); this.analyser.getFloatTimeDomainData(x); hannSpectrumDb(x.subarray(32768 - fftSize), out); return true; }

  // ---- 入力 ----
  inputInfo: { label: string; settings: MediaTrackSettings } | null = null; private inA: AnalyserNode | null = null;
  async openInput(deviceId = ui().inputDevice, channels = ui().recChannels) {
    await this.enable(); this.closeInput();
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, channelCount: { ideal: channels }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: { ideal: SR } } });
    const tr = s.getAudioTracks()[0]; this.inputInfo = { label: tr.label, settings: tr.getSettings() };
    this.src = this.ctx!.createMediaStreamSource(s); this.src.connect(this.node!); this.inA = this.ctx!.createAnalyser(); this.inA.fftSize = 1024; this.src.connect(this.inA); this.emit('state');
  }
  closeInput() { this.src?.mediaStream.getTracks().forEach(t => t.stop()); this.src?.disconnect(); this.src = null; this.inA = null; this.inputInfo = null; this.emit('state'); }
  get inputOpen() { return !!this.src; }
  inputPeak() { if (!this.inA) return 0; const x = new Float32Array(1024); this.inA.getFloatTimeDomainData(x); let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; }
  /** 入力と出力の遅延の合計(秒)。録音クリップの位置補正に使う。 */
  get latencySec() { const c = this.ctx; return c ? (c.baseLatency || 0) + (c.outputLatency || 0) + ((this.inputInfo?.settings as any)?.latency ?? 0) + ui().recOffsetMs / 1000 : 0; }
  record(on: boolean, channels = 1) { this.post({ t: 'rec', on, channels }); }

  constructor() {
    onDoc(e => { if (this.aud) return; /* 試聴中は、講座が作り直した文書を送る */ if (e.type === 'doc') { this.post({ t: 'doc', doc: e.doc }); } else this.post({ t: 'patch', ops: e.ops }); this.loadAll(); });
    onServer(m => {
      if (m.type === 'hello') this.report();
      if (m.type === 'instruments') { this.defs.delete(m.instrument_id); void this.loadDef(m.instrument_id); return; } // 導入が終わった音源を読み直す
      if (m.type !== 'transport') return;
      if (!this.enabled) { toast('外部から再生操作を受け取りました。画面を一度クリックして音声を有効にしてください'); return; }
      if (m.action === 'play') void this.play(m.position_ticks ?? undefined); else if (m.action === 'stop') this.stop(); else this.seek(m.position_ticks ?? 0);
    });
    setInterval(() => { if (this.playing) this.report(); }, 1000);
  }
}
export const audio = new AudioClient();
