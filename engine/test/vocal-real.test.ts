/** 本物の歌声(同梱の練習素材、VocalSet 1.2 / CC BY 4.0)での解析。歌は「Row, Row, Row Your Boat」 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyzeVoice } from '../src/index.ts';
import { decodeFlac } from './flac.ts';

const load = (w: string) => { const f = decodeFlac(new Uint8Array(readFileSync(new URL(`../../backend/app/voice/voice_${w}.flac`, import.meta.url)))), channels = f.channels.map(c => Float32Array.from(c, v => v / 2 ** (f.bits - 1))); return { sampleRate: f.sampleRate, channels, length: channels[0].length }; };
describe('本物の歌の解析', () => {
  for (const [w, low] of [['female', 60], ['male', 48]] as const) it(`${w}: 歌った音だけを、正しい高さで見つける(息の雑音を音符にしない)`, () => {
    const a = analyzeVoice(load(w)), n = a.notes.map(x => Math.round(x.source)); console.log(w, a.notes.map(x => x.source).join(' '), a.key);
    expect(n).toEqual([0, 2, 4, 4, 2, 4, 5, 7].map(k => low + k)); expect(a.range!.high).toBeLessThan(low + 8); expect(a.key).toMatchObject({ key: 'C', scale: 'major' });
    for (const x of a.notes) expect(Math.abs(x.source - Math.round(x.source))).toBeLessThan(0.45);
  });
});
