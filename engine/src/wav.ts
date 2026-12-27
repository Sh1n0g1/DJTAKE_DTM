import type { Asset } from './types.ts';
/** 内部PCM(WAV: 16/24bit PCM, 32bit float)を読む */
export function parseWav(buf: ArrayBuffer): Asset {
  const v = new DataView(buf); let p = 12, fmt = 1, ch = 1, sr = 48000, bits = 16;
  if (v.getUint32(0) !== 0x52494646) throw new Error('WAVではありません');
  while (p + 8 <= v.byteLength) {
    const id = v.getUint32(p), size = v.getUint32(p + 4, true), d = p + 8;
    if (id === 0x666d7420) { fmt = v.getUint16(d, true); ch = v.getUint16(d + 2, true); sr = v.getUint32(d + 4, true); bits = v.getUint16(d + 14, true); if (fmt === 0xfffe) fmt = v.getUint16(d + 24, true); }
    else if (id === 0x64617461) {
      const n = Math.floor(Math.min(size, v.byteLength - d) / (ch * bits / 8)), out = Array.from({ length: ch }, () => new Float32Array(n));
      if (fmt === 3 && d % 4 === 0) { const f = new Float32Array(buf, d, n * ch); for (let c = 0; c < ch; c++) { const o = out[c]; for (let i = 0; i < n; i++) o[i] = f[i * ch + c]; } }
      else for (let i = 0, q = d; i < n; i++) for (let c = 0; c < ch; c++, q += bits / 8)
        out[c][i] = fmt === 3 ? v.getFloat32(q, true) : bits === 16 ? v.getInt16(q, true) / 32768 : ((v.getUint8(q) | (v.getUint8(q + 1) << 8) | (v.getInt8(q + 2) << 16)) / 8388608);
      return { sampleRate: sr, channels: out, length: n };
    }
    p = d + size + (size & 1);
  }
  throw new Error('WAVにdataチャンクがありません');
}
export function wavHeader(frames: number, ch: number, sr: number) {
  const b = new ArrayBuffer(44), v = new DataView(b), n = frames * ch * 4;
  v.setUint32(0, 0x52494646); v.setUint32(4, 36 + n, true); v.setUint32(8, 0x57415645); v.setUint32(12, 0x666d7420); v.setUint32(16, 16, true);
  v.setUint16(20, 3, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 4, true); v.setUint16(32, ch * 4, true); v.setUint16(34, 32, true); v.setUint32(36, 0x64617461); v.setUint32(40, n, true);
  return new Uint8Array(b);
}
