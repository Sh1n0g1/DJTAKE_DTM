/** 同梱の歌(FLAC)を試験で読むための、小さな復号器。中身が正しいかは、ファイルに書かれたMD5で確かめる(effects-voice.test.ts) */
export function decodeFlac(u: Uint8Array): { sampleRate: number; bits: number; md5: string; channels: Int32Array[] } {
  let p = 0; // ビット単位の位置
  const bit = () => (u[p >> 3] >> (7 - (p++ & 7))) & 1;
  const get = (n: number) => { let v = 0; while (n > 0) { const k = Math.min(n, 8 - (p & 7)); v = v * 2 ** k + ((u[p >> 3] >> (8 - (p & 7) - k)) & ((1 << k) - 1)); p += k; n -= k; } return v; };
  const signed = (n: number) => { const v = get(n); return n && v >= 2 ** (n - 1) ? v - 2 ** n : v; }, unary = () => { let n = 0; while (!bit()) n++; return n; };
  if (get(32) !== 0x664c6143) throw new Error('FLACではありません');
  let sampleRate = 0, ch = 0, bits = 0, total = 0, md5 = '';
  for (let last = 0; !last;) {
    last = bit(); const type = get(7), len = get(24), end = p + len * 8;
    if (type === 0) { get(32); get(48); sampleRate = get(20); ch = get(3) + 1; bits = get(5) + 1; total = get(36); for (let i = 0; i < 16; i++) md5 += get(8).toString(16).padStart(2, '0'); }
    p = end;
  }
  const out = Array.from({ length: ch }, () => new Int32Array(total));
  const residual = (x: Int32Array, order: number, n: number) => {
    const wide = get(2) ? 5 : 4, parts = get(4), size = n >> parts; let i = order;
    for (let k = 0; k < 1 << parts; k++) { const r = get(wide), stop = size * (k + 1); if (r === 2 ** wide - 1) { const b = get(5); for (; i < stop; i++) x[i] = signed(b); } else for (; i < stop; i++) { const v = unary() * 2 ** r + get(r); x[i] = v % 2 ? -(v + 1) / 2 : v / 2; } }
  };
  const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];
  const sub = (x: Int32Array, n: number, b: number) => {
    get(1); const t = get(6), waste = bit() ? unary() + 1 : 0; b -= waste;
    if (t === 0) x.fill(signed(b), 0, n); else if (t === 1) for (let i = 0; i < n; i++) x[i] = signed(b);
    else {
      const lpc = t >= 32, order = lpc ? t - 31 : t - 8; for (let i = 0; i < order; i++) x[i] = signed(b);
      let c = FIXED[lpc ? 0 : order], shift = 0; if (lpc) { const q = get(4) + 1; shift = signed(5); c = Array.from({ length: order }, () => signed(q)); }
      residual(x, order, n); for (let i = order; i < n; i++) { let s = 0; for (let j = 0; j < order; j++) s += c[j] * x[i - 1 - j]; x[i] += Math.floor(s / 2 ** shift); }
    }
    if (waste) for (let i = 0; i < n; i++) x[i] *= 2 ** waste;
  };
  for (let at = 0; at < total;) {
    if (get(14) !== 0x3ffe) throw new Error('フレームの頭がありません'); get(2); const bs = get(4), sr = get(4), as = get(4); get(4);
    let first = get(8); for (; first & 0x40 && first & 0x80; first = (first << 1) & 0xff) get(8); // 番号は読み飛ばす
    const n = bs === 1 ? 192 : bs < 6 ? 576 << (bs - 2) : bs === 6 ? get(8) + 1 : bs === 7 ? get(16) + 1 : 256 << (bs - 8); if (sr === 12) get(8); else if (sr > 12) get(16); get(8);
    const x = out.map(() => new Int32Array(n)); x.forEach((c, i) => sub(c, n, bits + ((as === 8 && i === 1) || (as === 9 && i === 0) || (as === 10 && i === 1) ? 1 : 0)));
    if (as === 8) for (let i = 0; i < n; i++) x[1][i] = x[0][i] - x[1][i]; else if (as === 9) for (let i = 0; i < n; i++) x[0][i] += x[1][i];
    else if (as === 10) for (let i = 0; i < n; i++) { const s = x[1][i], m = x[0][i] * 2 + (s & 1); x[0][i] = (m + s) >> 1; x[1][i] = (m - s) >> 1; }
    out.forEach((c, i) => c.set(x[i].subarray(0, total - at), at)); at += n; p = (p + 7) & ~7; get(16);
  }
  return { sampleRate, bits, md5, channels: out };
}
