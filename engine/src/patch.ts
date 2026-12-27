import type { PatchOp } from './types.ts';
const absent = (v: unknown) => typeof v === 'object' && v !== null && '$absent' in v;

/** patchを適用した新しいオブジェクトを返す(変更経路だけコピーする)。 */
export function applyPatch<T>(doc: T, ops: PatchOp[]): T {
  let root: any = doc;
  const fresh = new Set<object>();
  const own = (o: any) => {
    if (fresh.has(o)) return o;
    const c = Array.isArray(o) ? o.slice() : { ...o };
    fresh.add(c);
    return c;
  };
  for (const [path, , value] of ops) {
    if (!path.length) { root = value; continue; }
    root = own(root);
    let cur = root;
    for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]] = own(cur[path[i]] ?? {});
    const k = path[path.length - 1];
    if (absent(value)) delete cur[k]; else cur[k] = value;
  }
  return root;
}
