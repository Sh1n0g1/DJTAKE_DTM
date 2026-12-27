import { useEffect } from 'react';
import { create } from 'zustand';
import { audio } from '../audio/engine.ts';
import { allNotesOff, playable, press, release } from './play.ts';

interface MidiState { status: 'off' | 'pending' | 'on' | 'denied' | 'unsupported'; inputs: { id: string; name: string }[]; /** ''=すべての機器 */ selected: string; enable: () => Promise<void>; select: (id: string) => void }
let access: MIDIAccess | null = null;
/** 受信した1メッセージを発音に変える */
export function onMidi(id: string, data: ArrayLike<number>) {
  const kind = data[0] & 0xf0, ch = data[0] & 15, a = data[1], b = data[2], src = `midi:${id}:${ch}:${a}`;
  if (kind === 0x90 && b > 0) press(src, a, b); else if (kind === 0x80 || kind === 0x90) release(src);
  else if (kind === 0xb0 || kind === 0xe0) {
    const t = playable(); if (!t) return;
    if (kind === 0xe0) audio.cc(t, 'bend', ((b << 7 | a) - 8192) / 8192 * BEND);
    else if (a === 123 || a === 120) { audio.cc(t, '64', 0); allNotesOff('midi:'); } else if (a === 1 || a === 11 || a === 64 || a === 74) audio.cc(t, String(a), b);
  }
}
/** エンジンのbendは半音単位。一般的な±2半音にする */
const BEND = 2;
function refresh() {
  if (!access) return; const s = useMidiStore.getState(), list = [...access.inputs.values()].filter(i => i.state !== 'disconnected');
  for (const i of access.inputs.values()) i.onmidimessage = !s.selected || s.selected === i.id ? e => e.data && onMidi(i.id, e.data) : null;
  useMidiStore.setState({ inputs: list.map(i => ({ id: i.id, name: i.name || i.id })) });
}
export const useMidiStore = create<MidiState>(set => ({
  status: 'off', inputs: [], selected: localStorage.getItem('wf-midi-in') ?? '',
  enable: async () => {
    if (access) return refresh();
    if (!navigator.requestMIDIAccess) return set({ status: 'unsupported' });
    set({ status: 'pending' });
    try { access = await navigator.requestMIDIAccess(); access.onstatechange = () => { allNotesOff('midi:'); refresh(); }; set({ status: 'on' }); refresh(); } catch { set({ status: 'denied' }); }
  },
  select: id => { localStorage.setItem('wf-midi-in', id); allNotesOff('midi:'); set({ selected: id }); refresh(); },
}));
/** ブラウザの許可を求めるので、ユーザーの操作からだけ呼ぶ */
export const enableMidi = () => useMidiStore.getState().enable();
export function useMidi() { useEffect(() => () => allNotesOff('midi:'), []); }
