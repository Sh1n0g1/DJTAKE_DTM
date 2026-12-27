import { expect, test } from 'vitest';
import { cutTakes } from './takes.ts';
const L = { start: 2, end: 4 }, S = 48000;
test('ループなしは遅延分だけ前を捨てる', () => expect(cutTakes(5 * S, 1, null, .01)).toEqual([{ at: 1, offset: 480, length: 5 * S - 480 }]));
test('ループ前から録ると、最初のテイクだけ長い', () => expect(cutTakes(6 * S, 1, L, 0)).toEqual([{ at: 1, offset: 0, length: 3 * S }, { at: 2, offset: 3 * S, length: 2 * S }, { at: 2, offset: 5 * S, length: S }]));
test('ループ終端より後から録ると分割しない', () => expect(cutTakes(S, 5, L, 0)).toHaveLength(1));
test('短すぎる端数は捨てる', () => expect(cutTakes(2 * S + 100, 2, L, 0)).toHaveLength(1));
