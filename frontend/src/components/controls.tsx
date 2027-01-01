import type { ParamDef, ParamValue } from '@engine';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { useT } from '../i18n.ts';
import { orderedTracks, useProject } from '../stores/project.ts';
import { useUI } from '../stores/ui.ts';
import { drag } from './canvas.tsx';

export const fmt = (v: number, unit = '') => { const a = Math.abs(v), s = a >= 1000 && unit === 'Hz' ? (v / 1000).toFixed(a >= 10000 ? 1 : 2) + 'k' : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2); return unit ? `${s} ${unit}` : s; };
export const toNorm = (d: ParamDef, v: number) => d.log && d.min! > 0 ? Math.log(v / d.min!) / Math.log(d.max! / d.min!) : (v - d.min!) / (d.max! - d.min!);
export const fromNorm = (d: ParamDef, n: number) => { n = Math.min(1, Math.max(0, n)); return d.log && d.min! > 0 ? d.min! * (d.max! / d.min!) ** n : d.min! + n * (d.max! - d.min!); };

/** 数値入力。Enter/フォーカス移動で確定、Escで取消、上下キーで増減。 */
export function Num({ value, onChange, min = -Infinity, max = Infinity, step = 1, digits = 2, unit, className = '', label, ...r }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; digits?: number; unit?: string; className?: string; label?: string; disabled?: boolean; 'data-testid'?: string }) {
  const [t, set] = useState<string | null>(null), show = +value.toFixed(digits) + '', esc = useRef(false);
  const go = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  const commit = () => { if (t !== null && !esc.current) { const v = parseFloat(t); if (Number.isFinite(v) && v !== +show) go(v); } esc.current = false; set(null); };
  return <span className={'inline-flex items-center gap-1 ' + className}><input {...r} aria-label={label} inputMode="decimal" className="num w-full min-w-0 text-right" value={t ?? show} onFocus={e => { set(show); e.target.select(); }} onChange={e => set(e.target.value)} onBlur={commit}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { esc.current = true; e.currentTarget.blur(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = (parseFloat(t ?? show) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1); go(v); set(+v.toFixed(digits) + ''); } }} />{unit && <span className="lbl">{unit}</span>}</span>;
}
/** 名前などの文字入力 */
export function Text({ value, onChange, className = '', label }: { value: string; onChange: (v: string) => void; className?: string; label?: string }) {
  const [t, set] = useState<string | null>(null);
  return <input aria-label={label} className={className} value={t ?? value} onFocus={() => set(value)} onChange={e => set(e.target.value)} onBlur={() => { if (t !== null && t.trim() && t !== value) onChange(t.trim()); set(null); }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') set(null); }} />;
}
/** つまみ。上下ドラッグ、Shiftで微調整、ダブルクリックで初期値、下の数値はクリックで直接入力。onLiveはドラッグ中、onChangeは確定時。 */
export function Knob({ def, value, onChange, onLive, size = 30, label }: { def: ParamDef; value: number; onChange: (v: number) => void; onLive?: (v: number) => void; size?: number; label?: string }) {
  const lang = useUI(s => s.lang), [d, set] = useState<number | null>(null), [ed, setEd] = useState(false), v = d ?? value, n = toNorm(def, v), a = (-135 + 270 * n) * Math.PI / 180, c = size / 2, r = c - 3, zero = def.min! < 0 && !def.log ? toNorm(def, 0) : 0, z = (-135 + 270 * zero) * Math.PI / 180;
  const pt = (t: number, q = r) => `${c + Math.sin(t) * q} ${c - Math.cos(t) * q}`, arc = (f: number, t: number) => { if (f > t) [f, t] = [t, f]; return `M ${pt(f)} A ${r} ${r} 0 ${t - f > Math.PI ? 1 : 0} 1 ${pt(t)}`; }, name = label ?? (lang === 'ja' ? def.label_ja : def.label);
  const step = (k: number) => onChange(fromNorm(def, n + k));
  return <div className="flex flex-col items-center gap-0.5 w-[58px]" title={`${name}: ${fmt(v, def.unit)}`}>
    <span className="lbl truncate w-full text-center">{name}</span>
    <svg width={size} height={size} role="slider" tabIndex={0} aria-label={name} aria-valuemin={def.min} aria-valuemax={def.max} aria-valuenow={v} className="cursor-ns-resize touch-none"
      onKeyDown={e => { const k = ({ ArrowUp: .02, ArrowRight: .02, ArrowDown: -.02, ArrowLeft: -.02 } as any)[e.key]; if (k) { e.preventDefault(); e.stopPropagation(); step(e.shiftKey ? k / 5 : k); } }}
      onDoubleClick={() => onChange(def.default as number)} onWheel={e => step(e.deltaY < 0 ? .02 : -.02)}
      onPointerDown={e => { if (e.button) return; let last = value, base = n, y0 = 0; drag(e, (_, dy, ev) => { base -= (dy - y0) / (ev.shiftKey ? 900 : 160); y0 = dy; last = fromNorm(def, base); base = Math.min(1, Math.max(0, base)); set(last); onLive?.(last); }, () => { set(null); if (last !== value) onChange(last); }); }}>
      <path d={arc(-2.356, 2.356)} stroke="#50324F" strokeWidth="3" fill="none" /><path d={arc(z, a)} stroke="#00FFE1" strokeWidth="3" fill="none" /><line x1={c} y1={c} x2={c + Math.sin(a) * r * .8} y2={c - Math.cos(a) * r * .8} stroke="#EBF0F2" strokeWidth="1.5" />
    </svg>
    {ed ? <input autoFocus className="num w-full text-center !h-4 !px-0 text-[10px]" defaultValue={+v.toFixed(3)} onBlur={e => { const x = parseFloat(e.target.value); setEd(false); if (Number.isFinite(x)) onChange(Math.min(def.max!, Math.max(def.min!, x))); }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEd(false); }} />
      : <button className="num text-[10px] h-4 text-ink hover:text-accent" onClick={() => setEd(true)}>{fmt(v, def.unit)}</button>}
  </div>;
}
/** ParamDefの型に応じた入力部品 */
export function Param({ def, value, onChange, onLive, names }: { def: ParamDef; value: ParamValue; onChange: (v: ParamValue) => void; onLive?: (v: number) => void; /** 選択肢の見せ方 */ names?: (o: string) => string }) {
  const lang = useUI(s => s.lang), doc = useProject(s => s.doc), name = lang === 'ja' ? def.label_ja : def.label;
  if (def.type === 'float') return <Knob def={def} value={Number(value)} onChange={onChange} onLive={onLive} />;
  if (def.type === 'bool') return <label className="flex flex-col items-center gap-1.5 w-[58px]"><span className="lbl truncate w-full text-center" title={name}>{name}</span><button className={'btn !h-5 ' + (value ? 'on' : '')} aria-pressed={!!value} aria-label={name} onClick={() => onChange(!value)}>{value ? 'ON' : 'OFF'}</button></label>;
  return <label className="flex flex-col gap-1.5 w-[92px]"><span className="lbl truncate">{name}</span><select value={String(value ?? '')} onChange={e => onChange(e.target.value)}>
    {def.type === 'track' ? <><option value="">—</option>{orderedTracks(doc).filter(([, x]) => x.type !== 'master').map(([i, x]) => <option key={i} value={i}>{x.name}</option>)}</> : def.options!.map(o => <option key={o} value={o}>{names ? names(o) : o}</option>)}</select></label>;
}
export interface MenuItem { label: string; onClick?: () => void; disabled?: boolean; title?: string; shortcut?: string; checked?: boolean; danger?: boolean; sep?: boolean; sub?: MenuItem[] }
export const SEP: MenuItem = { label: '', sep: true };
const useMenu = create<{ m: { x: number; y: number; items: MenuItem[] } | null }>(() => ({ m: null }));
/** 右クリックメニューを開く。onContextMenu={e => openMenu(e, items)} */
export function openMenu(e: { preventDefault?: () => void; clientX: number; clientY: number }, items: MenuItem[]) { e.preventDefault?.(); useMenu.setState({ m: { x: e.clientX, y: e.clientY, items } }); }
export const closeMenu = () => useMenu.setState({ m: null });
/** 子メニュー。画面からはみ出す時は、左や上へずらす */
function Sub({ children }: { children: ReactNode }) { const r = useRef<HTMLDivElement>(null), [p, set] = useState({ left: false, up: 0 }); useLayoutEffect(() => { const b = r.current!.getBoundingClientRect(); set({ left: b.right > innerWidth && b.left > b.width, up: Math.min(Math.max(0, b.bottom - innerHeight + 4), Math.max(0, b.top)) }); }, []); return <div ref={r} className={`absolute z-10 ${p.left ? 'right-full' : 'left-full'}`} style={{ top: -p.up }}>{children}</div>; }
export function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const [open, set] = useState(-1);
  return <div role="menu" className="bg-panel border border-grid rounded shadow-xl py-1 min-w-[190px] max-h-[80vh] overflow-visible">{items.map((i, k) => i.sep ? <div key={k} className="h-px bg-grid my-1" /> : <div key={k} className="relative" onMouseEnter={() => set(i.sub ? k : -1)}>
    <button role="menuitem" title={i.title} disabled={i.disabled} className={`w-full text-left px-3 h-6 flex items-center gap-2 enabled:hover:bg-sel ${i.danger ? 'text-rec' : ''}`} onClick={() => { if (i.sub) return set(k); onDone(); i.onClick?.(); }}><span className="w-3">{i.checked ? '✓' : ''}</span><span className="flex-1 whitespace-nowrap">{i.label}</span><span className="text-dim text-[11px] pl-4">{i.sub ? '▸' : i.shortcut}</span></button>
    {i.sub && open === k && <Sub><MenuList items={i.sub} onDone={onDone} /></Sub>}</div>)}</div>;
}
export function ContextMenuHost() {
  const m = useMenu(s => s.m), ref = useRef<HTMLDivElement>(null), [p, set] = useState({ x: 0, y: 0 });
  useEffect(() => { if (!m || !ref.current) return; const r = ref.current.getBoundingClientRect(); set({ x: Math.max(0, Math.min(m.x, innerWidth - r.width - 4)), y: Math.max(0, Math.min(m.y, innerHeight - r.height - 4)) }); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }; addEventListener('keydown', k, true); return () => removeEventListener('keydown', k, true); }, [m]);
  return m && <div className="fixed inset-0 z-[90]" onPointerDown={e => e.target === e.currentTarget && closeMenu()} onContextMenu={e => { e.preventDefault(); closeMenu(); }}><div ref={ref} className="absolute" style={{ left: p.x, top: p.y }}><MenuList items={m.items} onDone={closeMenu} /></div></div>;
}
export function Dialog({ title, onClose, children, width = 460, footer, tour }: { tour?: string; title: string; onClose: () => void; children: ReactNode; width?: number; footer?: ReactNode }) {
  const t = useT();
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }; addEventListener('keydown', k, true); return () => removeEventListener('keydown', k, true); }, []);
  return <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center" onKeyDown={e => e.stopPropagation()}><div role="dialog" aria-modal aria-label={title} data-tour={tour && 'dialog:' + tour} className="bg-panel border border-grid rounded shadow-2xl flex flex-col max-h-[92vh] max-w-[96vw]" style={{ width }}>
    <div className="h-8 px-3 flex items-center bg-bar rounded-t"><b className="flex-1 font-semibold">{title}</b><button className="text-dim hover:text-ink px-1" aria-label={t('閉じる')} onClick={onClose}>✕</button></div><div className="p-3 overflow-auto flex flex-col gap-3">{children}</div>{footer && <div className="p-2 border-t border-grid flex justify-end gap-2">{footer}</div>}</div></div>;
}
/** パネル境界のドラッグ */
export function Splitter({ dir, onDrag }: { dir: 'x' | 'y'; onDrag: (d: number) => void }) { return <div className={`shrink-0 bg-app hover:bg-accent touch-none ${dir === 'x' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'}`} onPointerDown={e => { let p = 0; drag(e, (dx, dy) => { const v = dir === 'x' ? dx : dy; onDrag(v - p); p = v; }); }} />; }
export function Toasts() { const ts = useUI(s => s.toasts); return <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[100] flex flex-col gap-1 items-center pointer-events-none" aria-live="polite">{ts.map(x => <div key={x.id} className={`px-3 py-1.5 rounded border bg-panel shadow-lg max-w-[70vw] ${x.kind === 'error' ? 'border-rec' : x.kind === 'ok' ? 'border-play' : 'border-grid'}`}>{x.text}</div>)}</div>; }
