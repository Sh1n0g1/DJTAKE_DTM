const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const DOREMI: Record<string, string> = { C: 'ド', D: 'レ', E: 'ミ', F: 'ファ', G: 'ソ', A: 'ラ', B: 'シ' };
export interface NoteNaming { doremi: boolean; flat: boolean }
export function noteName(midi: number, n: NoteNaming = { doremi: false, flat: false }) {
  const m = Math.round(midi), s = (n.flat ? FLAT : SHARP)[((m % 12) + 12) % 12];
  return (n.doremi ? DOREMI[s[0]] + s.slice(1).replace('b', '♭').replace('#', '♯') : s) + (Math.floor(m / 12) - 1);
}
export const freqToMidi = (f: number, ref = 440) => 69 + 12 * Math.log2(f / ref);
export const midiToFreq = (m: number, ref = 440) => ref * 2 ** ((m - 69) / 12);
export const isBlack = (m: number) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
export const dbToGain = (db: number) => (db <= -96 ? 0 : 10 ** (db / 20));
export const gainToDb = (g: number) => (g > 1e-10 ? 20 * Math.log10(g) : -Infinity);
