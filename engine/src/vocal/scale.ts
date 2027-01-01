import type { FxContext } from '../fxbase.ts';
import { spec } from '../spec.ts';

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** キーとスケールから、使ってよい音を求める。project は曲の設定に従う */
export class ScaleMap {
  private pcs: number[] = []; private seven: number[] = []; private sig = ''; private p: any = {}; private pk = ''; private ps = '';
  set(p: any) { this.p = p; this.sig = ''; }
  /** 曲の設定が変わった時だけ作り直す */
  update(c: FxContext) { const k = c.key ?? 'C', s = c.scale ?? 'chromatic'; if (this.sig && k === this.pk && s === this.ps) return; this.pk = k; this.ps = s; this.sig = '1'; this.build(); }
  private build() {
    const { p } = this, key = p.key === 'project' ? this.pk : p.key, scale = p.scale === 'project' ? this.ps : p.scale, root = Math.max(0, spec.keys.indexOf(key));
    const abs = (list: number[]) => list.map(x => (x + root) % 12).sort((a, b) => a - b);
    if (scale === 'custom') this.pcs = spec.keys.map((_, i) => i).filter(i => p[`note_${i}`] !== false);
    else this.pcs = abs(spec.scales[scale] ?? spec.scales.chromatic);
    if (!this.pcs.length) this.pcs = abs(spec.scales.chromatic);
    // 5音の音階は、元になる7音で度数を数える
    const wide = scale === 'major_pentatonic' ? 'major' : scale === 'minor_pentatonic' ? 'minor' : '';
    this.seven = wide ? abs(spec.scales[wide]) : this.pcs.length === 7 ? this.pcs : [];
  }
  /** 一番近い音。境目で行き来しないよう、直前の音(prev)を少し優先する */
  nearest(m: number, prev = -1, list = this.pcs) {
    let best = Math.round(m), bd = 99;
    for (let c = Math.floor(m) - 11; c <= m + 12; c++) if (list.includes(mod(c, 12))) { const d = Math.abs(c - m) - (c === prev ? 0.15 : 0); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  /** noteから音階の中でsteps段動いた時の半音数。7音で数えられない音階では、長3度と完全5度 */
  interval(note: number, steps: number) {
    const s = this.seven; if (!s.length) return Math.sign(steps) * (Math.abs(steps) === 2 ? 4 : 7);
    const n = this.nearest(note, -1, s), i = s.indexOf(mod(n, 12)) + steps, o = Math.floor(i / 7);
    return s[mod(i, 7)] + 12 * o - mod(n, 12);
  }
}

/** ctx.notes を、エフェクト自身の遅延ぶん後から読めるように覚えておく */
export class NoteHistory {
  private at = new Float64Array(64); private cnt = new Uint8Array(64); private v = new Int16Array(64 * 16); private k = 0;
  /** count は notes の数。返り値の位置から get で読む */
  count = 0; private o = 0;
  push(t: number, notes?: number[]) {
    const n = Math.min(16, notes?.length ?? 0), i = this.k & 63; let same = this.k > 0 && this.cnt[i] === n;
    for (let j = 0; same && j < n; j++) same = this.v[i * 16 + j] === notes![j];
    if (same || (!this.k && !n)) return;
    const q = ++this.k & 63; this.at[q] = t; this.cnt[q] = n; for (let j = 0; j < n; j++) this.v[q * 16 + j] = notes![j];
  }
  seek(t: number) { let k = this.k; while (k > 0 && this.k - k < 63 && this.at[k & 63] > t) k--; this.o = (k & 63) * 16; this.count = k > 0 && this.at[k & 63] <= t ? this.cnt[k & 63] : 0; return this.count; }
  get(j: number) { return this.v[this.o + j]; }
}
