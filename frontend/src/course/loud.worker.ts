import { Engine, parseWav, type Asset, type Project } from '@engine';
/** 再生と同じエンジンで1回通して鳴らし、統合ラウドネスと最大の振れ幅を返す */
export function measure(doc: Project, defs: [string, any][], assets: Map<string, Asset>, sr = 48000): { lufs: number; peak: number } {
  const e = new Engine(sr); for (const [i, d] of defs) e.definitions.set(i, d); e.assets = assets; e.setProject(doc); e.play(0); const L = new Float32Array(128), R = new Float32Array(128), end = e.tempo.toSec(doc.loop.end) * sr; let m = 0; while (e.pos < end) { e.process(L, R, 128); for (let i = 0; i < 128; i++) m = Math.max(m, Math.abs(L[i]), Math.abs(R[i])); } return { lufs: e.loud.read().integrated, peak: 20 * Math.log10(m || 1e-10) };
}
const scope = globalThis as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (m: unknown) => void }, cache = new Map<string, Asset>();
if (typeof WorkerGlobalScope !== 'undefined') scope.onmessage = async ({ data: m }) => { try { for (const [k, url] of m.assets as [string, string][]) if (!cache.has(k)) cache.set(k, parseWav(await (await fetch(url)).arrayBuffer())); scope.postMessage({ id: m.id, loud: measure(m.doc, m.defs, cache) }); } catch { scope.postMessage({ id: m.id, loud: { lufs: NaN, peak: 0 } }); } };
declare const WorkerGlobalScope: unknown;
