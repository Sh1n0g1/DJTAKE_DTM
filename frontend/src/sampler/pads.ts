import { packs, spec, type Project } from '@engine';
export interface Pad { id: string; name: string; note: number }
/** パッドとして並べて見せる音源なら、その一覧。鍵盤で弾く音源ならnull */
export function padsOf(d: Project, trackId: string | null, ja = true): Pad[] | null {
  const t = trackId ? d.tracks[trackId] : null, x = t?.type === 'midi' && t.midi_out ? d.tracks[t.midi_out] : t; if (!x) return null;
  const i = x.instrument;
  if (x.type === 'instrument' && i?.type === 'pack') { const p = packs[i.instrument_id]; return p?.playable === 'pads' ? (p.pads ?? []).map(q => ({ id: q.id, note: q.note, name: i.pads[q.id]?.name || (ja ? q.name_ja : q.name) })) : null; }
  if (x.type === 'instrument' && i?.type === 'drumkit') return Object.entries(spec.drumkit).map(([n, name]) => ({ id: n, note: +n, name }));
  const s = x.type === 'sampler' && x.sampler_id ? d.samplers[x.sampler_id] : null;
  if (s?.params.drum_mode) return Object.entries(s.zones).sort((a, b) => a[1].key_low - b[1].key_low).map(([id, z]) => ({ id, note: z.key_low, name: z.name ?? id }));
  return null;
}
