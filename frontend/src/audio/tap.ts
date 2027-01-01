/** ワークレットの中で、声の「加工前の音」から音程と大きさを測る。鳴る音には触れない。 */
import { assetKey, dbToGain, type AudioClip, type Engine, type Project } from '../../../engine/src/index.ts';
import { PitchTracker } from '../../../engine/src/effects.ts';

export interface TapInfo { /** 声の高さ。無声・無音・自信なしは0 */ hz: number; clarity: number; /** 最大の振れ幅(0〜1) */ peak: number; /** このトラックに挿したエフェクトの遅延(サンプル)。分からなければnull */ fx: number | null; /** 曲全体の遅延(サンプル)。モニターの音もここまで遅れる */ total: number }
interface Part { key: string; from: number; to: number; p0: number; len: number; rev: boolean; gain: number }
/** 声として扱う範囲。これより外は、雑音の周期を拾っただけのことが多い */
export const F_MIN = 65, F_MAX = 1100, MIN_CLARITY = .75, MIN_PEAK = .004;

/** トラックに置いてあるオーディオクリップを、今の位置で元の素材から読む(エフェクトも音量も通さない) */
export class DryReader {
  private doc: Project | null = null; private track = ''; private parts: Part[] = [];
  read(e: Pick<Engine, 'doc' | 'tempo' | 'pos' | 'assets' | 'sr'>, track: string, out: Float32Array, n: number) {
    out.fill(0, 0, n); if (!e.doc) return;
    if (e.doc !== this.doc || track !== this.track) {
      this.doc = e.doc; this.track = track;
      this.parts = Object.values(e.doc.clips).filter((c): c is AudioClip => c.type === 'audio' && c.track_id === track && !c.muted).map(c => { const from = Math.round(e.tempo.toSec(c.start) * e.sr), len = c.length * c.stretch; return { key: assetKey(c.media_id, c.stretch, c.pitch), from, to: from + Math.round(len), p0: c.offset * c.stretch, len, rev: c.reverse, gain: dbToGain(c.gain_db) }; });
    }
    for (const c of this.parts) {
      if (c.from >= e.pos + n || c.to <= e.pos) continue; const a = e.assets.get(c.key); if (!a) continue; const l = a.channels[0], r = a.channels[1] ?? l;
      for (let i = Math.max(0, c.from - e.pos), z = Math.min(n, c.to - e.pos); i < z; i++) { const t = e.pos + i - c.from, j = Math.floor(c.rev ? c.p0 + c.len - 1 - t : c.p0 + t); if (j >= 0 && j < a.length) out[i] += (l[j] + r[j]) * .5 * c.gain; }
    }
  }
}
export class Tap {
  track = ''; source: 'input' | 'track' = 'track'; private pt: PitchTracker; private dry = new DryReader(); private x = new Float32Array(128); private peak = 0;
  constructor(sr: number, private srate = sr) { this.pt = new PitchTracker(sr); }
  push(e: Engine, input: Float32Array | undefined, n: number) {
    let x = this.x; if (x.length < n) x = this.x = new Float32Array(n);
    if (this.source === 'input') { if (input) x.set(input.subarray(0, n)); else x.fill(0, 0, n); } else if (e.playing && e.countIn <= 0) this.dry.read(e, this.track, x, n); else x.fill(0, 0, n);
    for (let i = 0; i < n; i++) { const a = Math.abs(x[i]); if (a > this.peak) this.peak = a; this.pt.push(x[i], F_MIN, F_MAX); }
  }
  /** 前に読んでからの値 */
  read(e: Engine): TapInfo {
    const p = this.peak, ok = this.pt.period > 0 && this.pt.clarity >= MIN_CLARITY && p >= MIN_PEAK; this.peak = 0;
    const ch = (e as any).ch?.get?.(this.track), fx = ch?.fx?.reduce((s: number, f: any) => s + (Number(f.u?.latency) || 0), 0);
    return { hz: ok ? this.srate / this.pt.period : 0, clarity: this.pt.clarity, peak: p, fx: typeof fx === 'number' ? fx : null, total: e.latency };
  }
}
