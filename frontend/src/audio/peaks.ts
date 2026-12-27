/** 波形ピークの多段ピラミッド。1度取得したら使い回す。 */
import { raw } from '../api/client.ts';
export interface Peaks { channels: number; frames: number; levels: { spp: number; data: Int16Array }[] }
const cache = new Map<string, Peaks | null>(), waiting = new Set<() => void>();
export const onPeaks = (f: () => void) => { waiting.add(f); return () => { waiting.delete(f); }; };
export function getPeaks(id: string): Peaks | null {
  const c = cache.get(id); if (c !== undefined) return c;
  cache.set(id, null);
  raw('GET', `/media/${id}/peaks`).then(async r => {
    const ch = +r.headers.get('X-Channels')!, frames = +r.headers.get('X-Frames')!; let data = new Int16Array(await r.arrayBuffer()), spp = 256; const levels = [{ spp, data }];
    while (data.length / ch / 2 > 512) {
      const n = Math.ceil(data.length / ch / 2 / 4), d = new Int16Array(n * ch * 2), m = data.length / ch / 2;
      for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { let lo = 32767, hi = -32768; for (let k = i * 4; k < Math.min(m, i * 4 + 4); k++) { lo = Math.min(lo, data[(k * ch + c) * 2]); hi = Math.max(hi, data[(k * ch + c) * 2 + 1]); } d[(i * ch + c) * 2] = lo; d[(i * ch + c) * 2 + 1] = hi; }
      data = d; spp *= 4; levels.push({ spp, data });
    }
    cache.set(id, { channels: ch, frames, levels }); waiting.forEach(f => f());
  }).catch(() => cache.delete(id));
  return null;
}
/** 素材の [from, to) フレームを x..x+w に描く。mapは再生順→素材フレームの向き(reverse)に使う。 */
export function drawPeaks(g: CanvasRenderingContext2D, p: Peaks, from: number, to: number, x: number, y: number, w: number, h: number, o: { gain?: number; reverse?: boolean; split?: boolean; clipX0?: number; clipX1?: number } = {}) {
  const fpp = (to - from) / w; let lv = p.levels[0]; for (const l of p.levels) if (l.spp <= Math.max(256, fpp)) lv = l;
  const n = lv.data.length / p.channels / 2, chs = o.split && p.channels > 1 ? p.channels : 1, hh = h / chs, k = (o.gain ?? 1) / 32767, x0 = Math.max(0, Math.floor((o.clipX0 ?? x) - x)), x1 = Math.min(w, Math.ceil((o.clipX1 ?? x + w) - x));
  g.beginPath();
  for (let c = 0; c < chs; c++) {
    const mid = y + hh * (c + .5), a = hh / 2 - 1;
    for (let i = x0; i < x1; i++) {
      const f0 = o.reverse ? to - (i + 1) * fpp : from + i * fpp, b0 = Math.max(0, Math.floor(f0 / lv.spp)), b1 = Math.min(n, Math.max(b0 + 1, Math.ceil((f0 + fpp) / lv.spp)));
      if (b0 >= n) continue; let lo = 1, hi = -1;
      for (let b = b0; b < b1; b++) for (let q = chs > 1 ? c : 0; q < (chs > 1 ? c + 1 : p.channels); q++) { lo = Math.min(lo, lv.data[(b * p.channels + q) * 2] * k); hi = Math.max(hi, lv.data[(b * p.channels + q) * 2 + 1] * k); }
      const t = mid - Math.min(1, hi) * a, u = mid - Math.max(-1, lo) * a; g.rect(x + i, t, 1, Math.max(1, u - t));
    }
  }
  g.fill();
}
