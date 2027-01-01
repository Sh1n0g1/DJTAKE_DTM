/** 再生と同じエンジンで1回通して鳴らし、大きさ・波形・周波数・左右の広がりを実測する。 */
import { Engine, type Asset, type Project } from '@engine';
export interface Look { lufs: number; peak: number; /** 左右の差の割合(0=モノラル) */ side: number; /** 波形の上下端 */ hi: number[]; lo: number[]; /** 40Hz〜16kHzを対数で分けた平均の強さ(dB) */ bands: number[] }
export const COLS = 480, BANDS = 72, F0 = 40, F1 = 16000;
const N = 4096;
function fft(re: Float64Array, im: Float64Array) {
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let s = 2; s <= N; s <<= 1) for (let k = 0, h = s >> 1; k < h; k++) { const c = Math.cos(2 * Math.PI * k / s), d = -Math.sin(2 * Math.PI * k / s); for (let i = k; i < N; i += s) { const j = i + h, x = re[j] * c - im[j] * d, y = re[j] * d + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; } }
}
export function look(doc: Project, sr = 48000, assets: Map<string, Asset> = new Map()): Look {
  const e = new Engine(sr); for (const [k, a] of assets) e.addAsset(k, a); e.setProject({ ...doc, loop: { ...doc.loop, enabled: false } }); const len = Math.round(e.tempo.toSec(doc.loop.end) * sr), skip = e.latency; e.play(0);
  const L = new Float32Array(len + skip + 128), R = new Float32Array(L.length); for (let i = 0; i + 128 <= L.length; i += 128) e.process(L.subarray(i, i + 128), R.subarray(i, i + 128), 128);
  const hi = Array(COLS).fill(0), lo = Array(COLS).fill(0); let peak = 0, mid = 0, side = 0;
  for (let i = 0; i < len; i++) { const l = L[i + skip], r = R[i + skip], m = (l + r) / 2, s = (l - r) / 2, c = Math.floor(i / len * COLS); hi[c] = Math.max(hi[c], l, r); lo[c] = Math.min(lo[c], l, r); peak = Math.max(peak, Math.abs(l), Math.abs(r)); mid += m * m; side += s * s; }
  const pw = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N); let w = 0;
  for (let o = skip; o + N <= len + skip; o += N, w++) { for (let i = 0; i < N; i++) { re[i] = (L[o + i] + R[o + i]) / 2 * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; } fft(re, im); for (let i = 0; i < N / 2; i++) pw[i] += re[i] * re[i] + im[i] * im[i]; }
  const at = (k: number) => F0 * (F1 / F0) ** (k / BANDS) / sr * N, bands = Array.from({ length: BANDS }, (_, k) => { const a = Math.floor(at(k)), b = Math.max(a + 1, Math.ceil(at(k + 1))); let s = 0; for (let i = a; i < b; i++) s += pw[i]; return 10 * Math.log10(s / Math.max(1, w) / (N * N / 16) + 1e-10); });
  return { lufs: e.loud.read().integrated, peak: 20 * Math.log10(peak || 1e-10), side: side / (mid + side || 1), hi, lo, bands };
}
/** 先に受け取っておいた歌の素材 */
const given = new Map<string, Asset>();
declare const WorkerGlobalScope: unknown;
const scope = globalThis as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (m: unknown) => void };
if (typeof WorkerGlobalScope !== 'undefined') scope.onmessage = ({ data: m }) => { if (m.asset) { given.set(m.key, m.asset); return; } try { scope.postMessage({ id: m.id, look: look(m.doc, 48000, given) }); } catch { scope.postMessage({ id: m.id, look: null }); } };
