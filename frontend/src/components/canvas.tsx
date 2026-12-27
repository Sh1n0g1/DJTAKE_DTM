import { useEffect, useRef, type CanvasHTMLAttributes } from 'react';
/** 高DPI対応のCanvas。draw は毎フレーム呼ばれ、戻り値のキーが前回と同じなら描画を省く。 */
export function Canvas({ draw, keyOf, className, canvasRef, ...p }: { draw: (g: CanvasRenderingContext2D, w: number, h: number) => void; keyOf?: () => unknown; canvasRef?: React.RefObject<HTMLCanvasElement | null> } & CanvasHTMLAttributes<HTMLCanvasElement>) {
  const own = useRef<HTMLCanvasElement>(null), ref = canvasRef ?? own, fn = useRef(draw), kf = useRef(keyOf), dirty = useRef(true); fn.current = draw; kf.current = keyOf; dirty.current = true;
  useEffect(() => {
    let id = 0, last: unknown = {}, lw = 0, lh = 0;
    const loop = () => {
      const c = ref.current;
      if (c && c.offsetParent !== null) {
        const w = c.clientWidth, h = c.clientHeight, d = devicePixelRatio || 1, k = kf.current?.();
        if (w && h && (dirty.current || !kf.current || k !== last || w !== lw || h !== lh)) {
          if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
          const g = c.getContext('2d')!; g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); dirty.current = false; last = k; lw = w; lh = h; fn.current(g, w, h);
        }
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop); return () => cancelAnimationFrame(id);
  }, []);
  return <canvas ref={ref} className={'block w-full h-full ' + (className ?? '')} {...p} />;
}
/** ポインタドラッグ。moveに開始点からの差分を渡す。 */
export function drag(e: React.PointerEvent | PointerEvent, move: (dx: number, dy: number, ev: PointerEvent) => void, end?: (dx: number, dy: number, ev: PointerEvent) => void) {
  const x = e.clientX, y = e.clientY;
  const m = (v: PointerEvent) => move(v.clientX - x, v.clientY - y, v), u = (v: PointerEvent) => { removeEventListener('pointermove', m); removeEventListener('pointerup', u); removeEventListener('pointercancel', u); end?.(v.clientX - x, v.clientY - y, v); };
  addEventListener('pointermove', m); addEventListener('pointerup', u); addEventListener('pointercancel', u);
}
/** wheelをpassive:falseで受ける */
export function useWheel(ref: React.RefObject<HTMLElement | null>, f: (e: WheelEvent) => void) { const r = useRef(f); r.current = f; useEffect(() => { const el = ref.current; if (!el) return; const h = (e: WheelEvent) => { e.preventDefault(); r.current(e); }; el.addEventListener('wheel', h, { passive: false }); return () => el.removeEventListener('wheel', h); }, []); }
