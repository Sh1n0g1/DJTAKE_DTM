/** 曲の保存内容を変えずに、少しだけ違う文書を鳴らす窓口(聴き比べ、つまみの先聴き、録音中に前のテイクを伏せる)。同時に使えるのは1つ。
 * 編集は audio.audition() が鳴らす文書にだけ当たるので、曲が編集されたら作り直して渡す。 */
import type { Project } from '@engine';
import { doc, onDoc, useProject } from '../stores/project.ts';
import { audio } from './engine.ts';

type Make = (d: Project) => Project;
let make: Make | null = null, lost: (() => void) | undefined, mine: Project | null = null, id: string | null = null;
const put = (fresh: boolean) => { const d = doc(); if (!d || !make) return; const x = make(d); mine = fresh ? { ...x, clips: { ...x.clips } } : x; audio.audition(mine); };
/** nullで元の曲に戻る。onLost は、他の使い方に譲った時や別の曲を開いた時に呼ばれる */
export function hear(f: Make | null, onLost?: () => void) {
  const old = lost; lost = undefined;
  if (old && old !== onLost) old();
  make = f; lost = f ? onLost : undefined; if (f) { id = useProject.getState().id; put(false); return; }
  if (mine && audio.heard === mine) audio.audition(null); mine = null;
}
export const hearing = () => !!make && audio.heard === mine;
onDoc(() => { if (!make) return; if (useProject.getState().id !== id || audio.heard !== mine) hear(null); else put(true); });
