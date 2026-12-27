import { spec, type ParamDef, type Project } from '@engine';
import { api } from '../api/client.ts';
import { t } from '../i18n.ts';
import { ui } from '../stores/ui.ts';

const packs = new Map<string, Record<string, ParamDef>>(), asked = new Set<string>();
/** 音源パックのパラメータ定義。初回は取得を始めて空を返す(次の描画で反映) */
export function packParams(id: string) { if (!packs.has(id) && !asked.has(id)) { asked.add(id); api.get(`/instruments/${encodeURIComponent(id)}`).then(r => packs.set(id, r.params)).catch(() => asked.delete(id)); } return packs.get(id) ?? {}; }
function instDefs(p: Project, id: string): Record<string, ParamDef> { const k = p.tracks[id]; return k.type === 'sampler' ? spec.sampler.params : k.instrument?.type === 'synth' ? spec.synth.params : k.instrument?.type === 'pack' ? packParams(k.instrument.instrument_id) : {}; }
export function autoOptions(p: Project, id: string): { key: string; label: string; range: [number, number] }[] {
  const k = p.tracks[id], ja = ui().lang === 'ja', out: { key: string; label: string; range: [number, number] }[] = [{ key: 'volume', label: t('音量'), range: [-60, 12] }, { key: 'pan', label: t('パン'), range: [-1, 1] }], add = (key: string, pre: string, d: ParamDef) => { if (d.type === 'float') out.push({ key, label: pre + (ja ? d.label_ja : d.label), range: [d.min!, d.max!] }); };
  for (const [i, s] of Object.entries(k.sends)) out.push({ key: `send:${i}`, label: `${t('センド')}: ${p.tracks[s.target]?.name ?? ''}`, range: [-60, 12] });
  for (const [i, e] of Object.entries(k.effects).sort((a, b) => a[1].order - b[1].order)) { const s = spec.effects[e.type], n = ja ? s.label_ja : s.label; out.push({ key: `fx:${i}:mix`, label: `${n}: Mix`, range: [0, 1] }); for (const q in s.params) add(`fx:${i}:${q}`, `${n}: `, s.params[q]); }
  for (const [q, d] of Object.entries(instDefs(p, id))) add(`inst:${q}`, `${t('音源')}: `, d);
  return out;
}
export const autoRange = (p: Project, id: string, key: string): [number, number] => autoOptions(p, id).find(o => o.key === key)?.range ?? [0, 1];
