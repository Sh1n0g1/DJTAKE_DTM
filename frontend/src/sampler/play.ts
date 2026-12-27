/** 鍵盤・PCキー・MIDI機器の発音をまとめる。同じ音を複数の入力が押していても、最後に離したときだけ止める。 */
import { create } from 'zustand';
import { audio } from '../audio/engine.ts';
import { useProject } from '../stores/project.ts';
import { fail, ui } from '../stores/ui.ts';

const stored = (k: string, d: string) => localStorage.getItem(k) ?? d;
interface Play { down: Record<number, number>; octave: number; velocity: number; typing: boolean }
export const usePlay = create<Play>(() => ({ down: {}, octave: 4, velocity: +stored('wf-velocity', '100'), typing: stored('wf-typing', '0') === '1' }));
const flag = (v: boolean) => { (window as any).__wfTyping = v; };
flag(usePlay.getState().typing);
export const setTyping = (v: boolean) => { usePlay.setState({ typing: v }); localStorage.setItem('wf-typing', v ? '1' : '0'); flag(v); if (!v) allNotesOff('pc'); };
export const setVelocity = (v: number) => { usePlay.setState({ velocity: v }); localStorage.setItem('wf-velocity', String(v)); };
export const shiftOctave = (d: number) => usePlay.setState(s => ({ octave: Math.min(7, Math.max(0, s.octave + d)) }));

/** 発音できる選択トラック。無ければnull */
export function playable(): string | null {
  const d = useProject.getState().doc, i = ui().trackId, t = i ? d?.tracks[i] : null; if (!t) return null;
  const x = t.type === 'midi' ? (t.midi_out ? d!.tracks[t.midi_out] : null) : t;
  return x && ((x.type === 'instrument' && x.instrument) || (x.type === 'sampler' && x.sampler_id)) ? i : null;
}
const held = new Map<string, { track: string; pitch: number }>(); // "入力元:キー" → 鳴らした音
const mark = (p: number, d: number) => usePlay.setState(s => { const down = { ...s.down }, n = (down[p] ?? 0) + d; if (n > 0) down[p] = n; else delete down[p]; return { down }; });
export function press(source: string, pitch: number, velocity = usePlay.getState().velocity) {
  const track = playable(); if (!track || pitch < 0 || pitch > 127) return false;
  if (held.has(source)) release(source);
  held.set(source, { track, pitch }); mark(pitch, 1);
  const go = () => { if (held.get(source)?.pitch === pitch) audio.noteOn(track, pitch, Math.min(127, Math.max(1, Math.round(velocity)))); };
  if (audio.enabled) go(); else audio.enable().then(go, fail); // 最初の1音も落とさない
  return true;
}
export function release(source: string) {
  const h = held.get(source); if (!h) return; held.delete(source); mark(h.pitch, -1);
  if (![...held.values()].some(x => x.track === h.track && x.pitch === h.pitch)) audio.noteOff(h.track, h.pitch);
}
export function allNotesOff(prefix = '') { for (const k of [...held.keys()]) if (k.startsWith(prefix)) release(k); }
