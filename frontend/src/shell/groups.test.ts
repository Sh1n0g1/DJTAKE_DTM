import type { Project } from '@engine';
import { expect, test } from 'vitest';
import { trackTree } from '../stores/project.ts';
import { moveCommands, type Drop } from './groups.ts';
/** 'A>G' は、AがGへ出力する */
const make = (s: string) => ({ tracks: { ...Object.fromEntries(s.split(' ').map((x, order) => { const [i, output = ''] = x.split('>'); return [i, { type: /^[GH]/.test(i) ? 'group' : i[0] === 'F' ? 'fx' : 'audio', name: i, order, output }]; })), M: { type: 'master', name: 'Master', order: 10000, output: '' } } }) as unknown as Project;
const show = (d: Project) => trackTree(d).map(n => '-'.repeat(n.up.length) + n.id + (n.size ? n.size : '')).join(' ');
/** コマンドを、サーバーと同じ規則で当てる */
function move(d: Project, ids: string[], to: string, where: Drop) { const a = moveCommands(d, ids, to, where); if (!a) return null; const e = structuredClone(d), T = e.tracks as any; for (const { type, parameters: p } of a) if (type === 'update_track') T[p.track_id].output = p.output; else { const o = Object.keys(T).filter(i => T[i].type !== 'master' && i !== p.track_id).sort((x, y) => T[x].order - T[y].order); o.splice(p.index, 0, p.track_id); o.forEach((i, n) => { T[i].order = n; }); } return show(e); }
test('離れていても、グループの下に子を並べる。FXへ出すトラックは子にしない', () => { expect(show(make('A G B>G F C>F H>G D>H E'))).toBe('A G3 -B -H1 --D F C E M'); expect(show(make('A>G B G'))).toBe('B G1 -A M'); expect(trackTree(null)).toEqual([]); });
const d = make('A B G C>G D>G E F X>F');
test('グループの中・前・後ろへ動かす', () => {
  expect(show(d)).toBe('A B G2 -C -D E F X M');
  expect(move(d, ['A'], 'G', 'into')).toBe('B G3 -C -D -A E F X M'); expect(move(d, ['A'], 'D', 'before')).toBe('B G3 -C -A -D E F X M'); expect(move(d, ['E'], 'G', 'before')).toBe('A B E G2 -C -D F X M');
  expect(move(d, ['C'], 'A', 'before')).toBe('C A B G1 -D E F X M'); expect(move(d, ['C'], 'G', 'after')).toBe('A B G1 -D C E F X M'); expect(move(d, ['D'], 'C', 'before')).toBe('A B G2 -D -C E F X M');
  expect(move(d, ['A'], 'M', 'before')).toBe('B G2 -C -D E F X A M'); expect(move(d, ['E', 'A'], 'C', 'after')).toBe('B G4 -C -A -E -D F X M'); });
test('グループは中身ごと動き、自分の中へは入らない', () => { expect(move(d, ['G', 'C'], 'E', 'after')).toBe('A B E G2 -C -D F X M'); for (const to of ['G', 'C']) expect(moveCommands(d, ['G'], to, 'after')).toBeNull(); expect(moveCommands(d, ['M'], 'A', 'before')).toBeNull(); });
test('並べ替えだけなら出力先は変えない。外す時は、グループの出力先を引き継ぐ', () => {
  expect(moveCommands(d, ['X'], 'A', 'before')).toEqual([{ type: 'reorder_track', parameters: { track_id: 'X', index: 0 } }]); expect(moveCommands(d, ['A'], 'B', 'before')).toEqual([]);
  expect(moveCommands(make('F G>F A>G'), ['A'], 'G', 'after')).toEqual([{ type: 'update_track', parameters: { track_id: 'A', output: 'F' } }]);
});
