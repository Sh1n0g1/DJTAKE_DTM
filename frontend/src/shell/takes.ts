const SR = 48000;
/** 連続した録音をループごとのテイクに切る。戻り値は素材フレーム。 */
export function cutTakes(total: number, startSec: number, loop: { start: number; end: number } | null, latency: number) {
  const out: { at: number; offset: number; length: number }[] = [], lat = Math.round(latency * SR);
  if (!loop || startSec >= loop.end - 1e-6) { if (total > lat) out.push({ at: startSec, offset: lat, length: total - lat }); return out; }
  let off = lat, at = startSec;
  while (off < total) { const n = Math.min(Math.round((loop.end - at) * SR), total - off); if (n > 480) out.push({ at, offset: off, length: n }); off += Math.max(1, n); at = loop.start; }
  return out;
}
