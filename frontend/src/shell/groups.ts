import type { Project } from '@engine';
import { cmd, parentOf, trackTree, type Command } from '../stores/project.ts';
export type Drop = 'before' | 'after' | 'into';
/** トラックを別の行の前後か、グループの中へ移すコマンド。親が変わる時だけ出力先も変える。動かせない時はnull */
export function moveCommands(d: Project, ids: string[], to: string, where: Drop): Command[] | null {
  const tree = trackTree(d), up = new Map(tree.map(n => [n.id, n.up])), sel = tree.map(n => n.id).filter(i => ids.includes(i) && d.tracks[i].type !== 'master' && !up.get(i)!.some(p => ids.includes(p))); if (!sel.length || sel.includes(to) || up.get(to)!.some(p => sel.includes(p))) return null;
  const into = where === 'into' ? to : parentOf(d, to), out: Command[] = []; let cur = Object.entries(d.tracks).filter(([, x]) => x.type !== 'master').sort((a, b) => a[1].order - b[1].order).map(x => x[0]), prev: string | undefined = where === 'after' ? to : where === 'into' ? cur.filter(i => !sel.includes(i) && parentOf(d, i) === to).at(-1) ?? to : undefined;
  if (d.tracks[to].type === 'master') prev = cur.filter(i => !sel.includes(i)).at(-1);
  for (const i of sel) {
    const was = parentOf(d, i); if (was !== into) out.push(cmd('update_track', { track_id: i, output: into ?? d.tracks[up.get(i)![0]].output }));
    const old = cur.indexOf(i); cur = cur.filter(x => x !== i); const at = prev ? cur.indexOf(prev) + 1 : Math.max(0, cur.indexOf(to)); cur.splice(at, 0, i); if (at !== old) out.push(cmd('reorder_track', { track_id: i, index: at })); prev = i;
  }
  return out;
}
