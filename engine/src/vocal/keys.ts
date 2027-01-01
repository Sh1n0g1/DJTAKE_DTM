/** 声を編集した素材のキー。`<元のキー>~<編集の印>` と、ゾーンの声質の `<元のキー>~f<半音>` */
import { assetKey } from '../instruments.ts';
import type { Asset, AudioClip, Project, VocalEdit, Zone } from '../types.ts';
import type { Progress } from './analyze.ts';
import { hash, isEdited, renderFormant, renderVocal } from './render.ts';

/** 元の素材から作るもの */
export interface Derived { key: string; /** 元の素材のキー */ base: string; edit?: VocalEdit; stretch?: number; formant?: number }
const seen = new WeakMap<VocalEdit, string>(), LIST: number[] = [];
/** 編集の印。IDと項目の順序には依らない。文書は書き換えずに差し替わるので、同じ物は数え直さない */
function mark(e: VocalEdit): string {
  let h = seen.get(e); if (h !== undefined) return h;
  const notes = Object.values(e.notes).sort((a, b) => a.start - b.start || a.end - b.end); LIST.length = 0;
  if (!e.bypass && notes.some(isEdited)) for (const n of notes) { LIST.push(n.start, n.end, n.source, n.shift ?? 0, n.to_start ?? n.start, n.to_end ?? n.end, n.vibrato ?? 1, n.drift ?? 0, n.formant ?? 0, n.curve?.length ?? 0); for (const [f, p] of n.curve ?? []) LIST.push(f, p); }
  h = LIST.length ? 'v' + hash(LIST) : ''; LIST.length = 0; seen.set(e, h); return h;
}
export const isDerived = (key: string) => key.includes('~');
/** 編集前の素材のキー */
export const baseKey = (key: string) => key.split('~')[0];
/** クリップが鳴らす素材。編集が無い・止めている・何も変えていない時は元のキー */
export function vocalKey(c: Pick<AudioClip, 'media_id' | 'stretch' | 'pitch' | 'vocal'>): string {
  const k = assetKey(c.media_id, c.stretch, c.pitch), h = c.vocal ? mark(c.vocal) : ''; return h ? `${k}~${h}` : k;
}
export function zoneKey(z: Pick<Zone, 'media_id' | 'formant'>, base = z.media_id): string { const f = Number((z.formant ?? 0).toFixed(3)); return f ? `${base}~f${f}` : base; }

/** ゾーンの声質はキーだけで決まる。クリップの編集は、文書の中から同じキーのものを探す */
export function derivedOf(key: string, p?: Project | null): Derived | null {
  const [base, m] = key.split('~'); if (!m) return null;
  if (m[0] === 'f') { const formant = Number(m.slice(1)); return Number.isFinite(formant) ? { key, base, formant } : null; }
  for (const c of Object.values(p?.clips ?? {})) if (c.type === 'audio' && c.vocal && vocalKey(c) === key) {
    // クリップの移調は素材に焼き込み済みなので、絶対の音程で書かれた項目だけを合わせる
    const q = c.pitch, notes = q ? Object.fromEntries(Object.entries(c.vocal.notes).map(([i, n]) => [i, { ...n, source: n.source + q, ...(n.curve ? { curve: n.curve.map(([f, v]) => [f, v + q] as [number, number]) } : {}) }])) : c.vocal.notes;
    return { key, base, edit: { notes }, stretch: c.stretch };
  }
  return null;
}
export const renderDerived = (a: Asset, d: Derived, progress?: Progress): Asset => (d.edit ? renderVocal(a, d.edit, d.stretch, progress) : renderFormant(a, d.formant ?? 0, progress));
