/** 声の編集を音にする・解析するWorker。元の素材を少しだけ手元に残し、次の編集では変わった音符だけを作り直す */
import { analyzeVoice, parseWav, renderDerived, type Asset, type Derived } from '@engine';
type Job = { id: number; url: string } & ({ t: 'render'; d: Derived } | { t: 'analyze' });
const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<Job>) => void) | null; postMessage: (m: unknown, tr?: Transferable[]) => void };
const kept = new Map<string, Promise<Asset>>(), KEEP = 48000 * 60 * 12; // 残すのは、合わせて12分(モノラル換算、約140MB)まで
async function source(url: string): Promise<Asset> {
  let p = kept.get(url); kept.delete(url); p ??= fetch(url).then(async r => { if (!r.ok) throw new Error(`元の素材を読めません (${r.status})`); return parseWav(await r.arrayBuffer()); }); kept.set(url, p);
  try { await p; } catch (e) { kept.delete(url); throw e; }
  let n = 0; for (const [k, q] of [...kept].reverse()) { const a = await q.catch(() => null); n += a ? a.length * a.channels.length : 0; if (n > KEEP && k !== url) kept.delete(k); }
  return p;
}
scope.onmessage = async ({ data: m }) => {
  try {
    const a = await source(m.url); let last = 0; const progress = (p: number) => { if (p - last >= 0.05) { last = p; scope.postMessage({ id: m.id, progress: p }); } };
    if (m.t === 'analyze') { scope.postMessage({ id: m.id, result: analyzeVoice(a, progress) }); return; }
    const r = renderDerived(a, m.d, progress), out: Asset = r === a ? { ...a, channels: a.channels.map(c => c.slice()) } : r; // 元の素材は渡さずに残す
    scope.postMessage({ id: m.id, result: out }, out.channels.map(c => c.buffer as ArrayBuffer));
  } catch (e: any) { scope.postMessage({ id: m.id, error: e?.message ?? String(e) }); }
};
