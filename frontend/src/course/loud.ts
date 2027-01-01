/** 版ごとのラウドネス(LUFS)をWorkerで測り、試聴用の補正量にする。同じ中身は測り直さない。 */
import { isDerived, requiredAssets } from '@engine';
import { assetUrl, audio } from '../audio/engine.ts';
import { audible, compensate, mix, type Audition, type Loud, type Real } from './audition.ts';
import LoudWorker from './loud.worker.ts?worker';
const seen = new Map<string, Loud>(); let w: Worker | null = null, id = 0; const wait = new Map<number, (v: Loud) => void>();
/** 1つの版の大きさを決めるものだけを取り出した印 */
const keyOf = (a: Audition, take: string) => { const t = a.takes.find(x => x.id === take)!; return JSON.stringify([a.doc.tempo_map, a.doc.loop.end, t.tracks.map(x => [a.doc.tracks[x.id], Object.values(a.doc.clips).filter(c => c.track_id === x.id)])]); };
export async function loudness(a: Audition, _real: Real): Promise<Record<string, number>> {
  if (!w) { w = new LoudWorker(); w.onmessage = e => { wait.get(e.data.id)?.(e.data.loud); wait.delete(e.data.id); }; w.onerror = () => { for (const f of wait.values()) f({ lufs: NaN, peak: 0 }); wait.clear(); }; }
  const out: Record<string, Loud> = {};
  for (const t of a.takes) {
    const k = keyOf(a, t.id); let v = seen.get(k);
    if (v === undefined) { const doc = audible(mix(a, t.id)), on = doc.tracks; const defs = [...audio.definitions].filter(([i]) => Object.values(on).some(x => x.instrument?.type === 'pack' && x.instrument.instrument_id === i)), n = ++id; v = await new Promise<Loud>(ok => { wait.set(n, ok); w!.postMessage({ id: n, doc, defs, assets: requiredAssets(doc, audio.definitions).filter(x => !isDerived(x)).map(x => [x, assetUrl(x)]) }); }); if (seen.size > 80) seen.clear(); seen.set(k, v); }
    out[t.id] = v;
  }
  return compensate(out);
}
