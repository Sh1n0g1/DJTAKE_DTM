/** 案内カードの置き場所を決める純関数。対象と重ならないことを最優先し、次に近さで選ぶ。 */
export interface Rect { x: number; y: number; w: number; h: number }
export const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
export const narrow = (w: number, h: number) => w < 1000 || h < 640;
/** GY: 上下は、枠の外に付く「ここ」の札まで空ける */
const GAP = 14, GY = 26, M = 8, /** 対象の外側に描く枠の分 */ EDGE = 4, mid = (r: Rect) => [r.x + r.w / 2, r.y + r.h / 2];
/** target: 指している対象、avoid: 操作に使うので隠したくない場所 */
export function place(target: Rect | null, avoid: Rect[], card: { w: number; h: number }, view: { w: number; h: number }): { x: number; y: number; covered: number } {
  const X = Math.max(M, view.w - card.w - M), Y = Math.max(M, view.h - card.h - M), cx = (v: number) => Math.min(X, Math.max(M, v)), cy = (v: number) => Math.min(Y, Math.max(M, v)), c: [number, number][] = [];
  if (!target) return { x: X, y: Y, covered: 0 };
  const xs = new Set([M, X, X / 2]), ys = new Set([M, Y, Y / 2]); for (const r of [target, ...avoid]) { for (const v of [r.x - card.w - GAP, r.x + r.w + GAP, r.x, r.x + r.w / 2 - card.w / 2, r.x + r.w - card.w]) xs.add(cx(v)); for (const v of [r.y - card.h - GY, r.y + r.h + GY, r.y, r.y + r.h / 2 - card.h / 2, r.y + r.h - card.h]) ys.add(cy(v)); }
  for (const x of xs) for (const y of ys) c.push([x, y]);
  let best = { x: X, y: Y, covered: Infinity }, score = Infinity; const [tx, ty] = mid(target), frame = { x: target.x - EDGE, y: target.y - EDGE, w: target.w + EDGE * 2, h: target.h + EDGE * 2 };
  for (const [x, y] of c) { const r = { x, y, w: card.w, h: card.h }, t = overlap(r, target), a = avoid.reduce((s, q) => s + overlap(r, q), 0), [mx, my] = mid(r), v = t * 1e4 + (overlap(r, frame) - t + a) * 1e2 + Math.hypot(mx - tx, my - ty); if (v < score) { score = v; best = { x: Math.round(x), y: Math.round(y), covered: t }; } }
  return best;
}
/** 狭い画面で、横幅いっぱいのカードを置く高さ。普段は下端、対象が下にある時は対象のすぐ上、それも無理なら上端 */
export function dock(target: Rect | null, avoid: Rect[], h: number, view: { w: number; h: number }): number {
  const B = Math.max(0, view.h - h); if (!target) return B; const cost = (y: number) => { const r = { x: 0, y, w: view.w, h }; return overlap(r, target) * 1e2 + avoid.reduce((s, q) => s + overlap(r, q), 0) * 20 + (y < 70 ? view.w * h / 2 : 0); }; // 上端にはメニューと再生ボタンがある。対象に重なる時だけ使う
  return Math.round([B, Math.min(B, Math.max(0, target.y - h - GY)), 0].reduce((a, b) => cost(b) < cost(a) ? b : a));
}
/** カードの縁から対象の縁へ引く矢印。近すぎる時は引かない */
export function arrow(card: Rect, t: Rect): [number, number, number, number] | null {
  const [cx, cy] = mid(card), [tx, ty] = mid(t), hit = (r: Rect, fx: number, fy: number, gx: number, gy: number): [number, number] => { const dx = gx - fx, dy = gy - fy, k = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity, 1); return [fx + dx * k, fy + dy * k]; };
  const [ax, ay] = hit(card, cx, cy, tx, ty), [bx, by] = hit(t, tx, ty, cx, cy); return overlap(card, t) || Math.hypot(bx - ax, by - ay) < 16 ? null : [ax, ay, bx, by];
}
