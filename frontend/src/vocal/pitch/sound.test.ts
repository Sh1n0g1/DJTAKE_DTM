/** 画面の「補正後の線」が、エンジンが実際に作る音の音程と合うか */
import { type VocalNote } from '@engine';
import { expect, it } from 'vitest';
import { analyzeVoice } from '../../../../engine/src/vocal/analyze.ts';
import { renderVocal } from '../../../../engine/src/vocal/render.ts';
import { corrected, rows, settle, SR, toMidi } from './model.ts';

/** 声帯のパルスに3つの共鳴を付けた、合成の声。220Hz前後で2音、5.5Hzのビブラートつき */
function voice() {
  const N = SR * 2.4, x = new Float32Array(N); let ph = 0; const F = [[700, 90], [1200, 110], [2600, 160]].map(([f, b]) => { const r = Math.exp(-Math.PI * b / SR); return { a: 2 * r * Math.cos(2 * Math.PI * f / SR), b: -r * r, y1: 0, y2: 0 }; });
  for (let i = 0; i < N; i++) { const t = i / SR, on = t > .1 && t < 1.1 || t > 1.3 && t < 2.3, f = (t < 1.2 ? 220 : 261.63) * 2 ** (.4 / 12 * Math.sin(2 * Math.PI * 5.5 * t)); ph += f / SR; let v = 0; if (ph >= 1) { ph -= 1; if (on) v = 1; } let s = 0; for (const q of F) { const y = v + q.a * q.y1 + q.b * q.y2; q.y2 = q.y1; q.y1 = y; s += y; } x[i] = s * .05; }
  return { sampleRate: SR, channels: [x], length: N };
}
it('線と音の差は、ほとんどの所で25cent以内', { timeout: 60000 }, () => {
  const asset = voice(), an = analyzeVoice(asset), midi = toMidi(an.f0), list = rows(an, {}, midi); expect(list.length).toBe(2);
  const check = (change: Partial<VocalNote>) => {
    const notes = { [list[0].id]: { ...list[0].n, ...change } }, all = rows(an, notes, midi), z = settle(all, r => r.n), out = analyzeVoice(renderVocal(asset, { notes })), got = toMidi(out.f0), l = corrected(z.get(all[0].id) ?? all[0].n, midi, an.hop, all[0].vibrato?.rate_hz), d: number[] = [];
    l.y.forEach((y, i) => { if (y !== y || i < 6 || i > l.y.length - 7) return; const g = got[Math.round(l.x[i] / an.hop)]; if (g === g) d.push(Math.abs(g - y)); }); d.sort((a, b) => a - b); expect(d.length).toBeGreaterThan(60); return d[Math.floor(d.length * .9)];
  };
  expect(check({ shift: 2 })).toBeLessThan(.25); expect(check({ vibrato: 0 })).toBeLessThan(.25); expect(check({ vibrato: 2, shift: -1 })).toBeLessThan(.3); const n = list[0].n; expect(check({ curve: [[n.start, 58], [n.end, 62]] })).toBeLessThan(.25); expect(check({ shift: 1, to_start: n.start + 4800, to_end: n.end + 4800 })).toBeLessThan(.25);
});
