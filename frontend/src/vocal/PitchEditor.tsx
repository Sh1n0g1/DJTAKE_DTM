import { divisionTicks, noteName, spec, type AudioClip, type VocalNote } from '@engine';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, waitJob } from '../api/client.ts';
import { audio } from '../audio/engine.ts';
import { getPeaks, onPeaks } from '../audio/peaks.ts';
import { Canvas, drag, useWheel } from '../components/canvas.tsx';
import { closeMenu, Num, openMenu, SEP } from '../components/controls.tsx';
import { Spinner } from '../components/Spinner.tsx';
import { useT } from '../i18n.ts';
import { cmd, doc, exec, tempo, useProject, type Command, type ExecResult } from '../stores/project.ts';
import { fail, setUI, toast, ui, useUI } from '../stores/ui.ts';
import './enPitch.ts';
import { paintKeys, paintRoll, pitchAt, X, Y, KEYS, RULER, STRIP, type View } from './pitch/draw.ts';
import { at0, at1, center, drawCurve, edited, frameTick, hasCurve, joinable, magnet, patch, pitchBy, pitchTo, real, rows, settle, snapPitch, splitAt, SR, tickFrame, timeBy, toMidi, unwarp, type Change, type Row, type SnapMode, type VoiceAnalysis } from './pitch/model.ts';
import { keyReason, reasonText } from './pitch/reason.ts';

interface Loaded { media: string; analysis: VoiceAnalysis | null; reason: string | null }
/** ボーカル音程エディタ。文書に無い音符は解析から補って見せ、触った音符だけを保存する(規則は pitch/model.ts の rows / patch) */
export function PitchEditor({ clipId }: { clipId: string }) {
  const T = useT(), c = useProject(s => s.doc?.clips[clipId]), media = c?.type === 'audio' ? c.media_id : null;
  const [got, setGot] = useState<Loaded | null>(null), [err, setErr] = useState<string | null>(null), [job, setJob] = useState<number | null>(null), live = useRef({ clipId, media }); live.current = { clipId, media };
  const same = (m: string | null) => live.current.clipId === clipId && live.current.media === m;
  const load = async () => { if (!media) return; try { const r = await api.get(`/clips/${clipId}/vocal/pitch`); if (same(media)) { setGot({ media, analysis: r.analysis, reason: r.reason ?? null }); setErr(null); } } catch (e: any) { if (same(media)) setErr(e.message ?? String(e)); } };
  useEffect(() => { setGot(null); setErr(null); setJob(null); void load(); return () => { live.current = { clipId: '', media: null }; }; }, [clipId, media]);
  const analyze = async () => { setJob(0); setErr(null); try { const j = await api.post(`/clips/${clipId}/vocal/analyze`); if (j.id && j.status !== 'done') await waitJob(j.id, p => { if (same(media)) setJob(p); }); if (same(media)) await load(); } catch (e: any) { if (same(media)) setErr(e.message ?? String(e)); } finally { if (same(media)) setJob(null); } };
  if (!c || c.type !== 'audio') return <div className="flex-1 grid place-content-center text-dim" data-tour="vocal-pitch">{T('オーディオクリップを選ぶと、歌の音程を編集できます')}</div>;
  const an = got?.media === media ? got.analysis : null, why = err ?? reasonText(an ? an.reason : got?.reason ?? null);
  if (an && (an.notes.length || Object.keys(c.vocal?.notes ?? {}).length)) return <Roll key={clipId + media} id={clipId} c={c} an={an} />;
  return <div className="flex-1 min-h-0 overflow-auto grid place-content-center justify-items-center gap-2 p-2 text-center" data-tour="vocal-pitch" data-testid="pitch-empty">
    {job !== null ? <p role="status" className="flex items-center gap-2"><Spinner />{T('歌の音程を解析しています… {n}%', { n: Math.round(job * 100) })}</p> : !got && !err ? <Spinner /> : <>
      <p className="max-w-[520px]">{an ? T('音程のある歌声が見つかりませんでした') : T('歌の音程を調べて、1音ずつ直せるようにします。元の録音は変わりません')}</p>
      {why && <p className="max-w-[520px] text-warn" role="alert">⚠ {T(why)}</p>}
      {(!an || err) && <button className="btn primary" data-tour="vocal-analyze" onClick={() => void analyze()}>{err ? T('もう一度解析する') : T('解析する')}</button>}</>}
  </div>;
}

type Tool = 'select' | 'pen' | 'cut';
interface Ghost { changes: Record<string, Change>; notes: Map<string, VocalNote> }
function Roll({ id, c, an }: { id: string; c: AudioClip; an: VoiceAnalysis }) {
  const T = useT(), d = useProject(s => s.doc)!, doremi = useUI(s => s.doremi), flat = useUI(s => s.flat), snap = useUI(s => s.snap), gridName = useUI(s => s.grid), nn = { doremi, flat };
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState<Set<string>>(new Set()), [tool, setTool] = useState<Tool>('select'), [byScale, setByScale] = useState(false), [auto, setAuto] = useState(false), [frames, setFrames] = useState(c.offset + c.length), before = useRef<{ mine: string; old: { enabled: boolean; start: number; end: number } } | null>(null);
  const midi = useMemo(() => toMidi(an.f0), [an]), saved = c.vocal?.notes, inClip = (r: Row) => r.n.start < c.offset + c.length && r.n.end > c.offset, list = useMemo(() => rows(an, saved ?? {}, midi).filter(inClip), [an, saved, midi, c.offset, c.length]), listRef = useRef(list); listRef.current = list;
  const picked = list.filter(r => sel.has(r.id)), ids = new Set(picked.map(r => r.id)), root = spec.keys.indexOf(d.key), sc = spec.scales[d.scale] ?? [], grid = divisionTicks(gridName) || 240, bypass = !!c.vocal?.bypass, tm = tempo(), clipRef = useRef(c); clipRef.current = c;
  useEffect(() => { let on = true; api.get(`/media/${c.media_id}`).then(m => { if (on) setFrames(m.frames); }).catch(fail); return () => { on = false; }; }, [c.media_id]);

  // ---- 画面だけの状態。Reactの再描画を起こさず、revを進めてCanvasだけを描き直す ----
  const view = useRef<View>({ x: c.start, ppt: .06, top: 72, rh: 12 }), fitted = useRef(false), rev = useRef(0), ghost = useRef<Ghost | null>(null), marq = useRef<[number, number, number, number] | null>(null), stroke = useRef<[number, number][] | null>(null), tip = useRef<{ x: number; y: number; text: string } | null>(null), busyDrag = useRef(false);
  const redraw = () => { rev.current++; };
  useEffect(() => onPeaks(redraw), []);
  const raw = (r: Row) => ghost.current?.notes.get(r.id) ?? r.n, moved = useRef<{ list: Row[]; g: Ghost | null; m: Map<string, VocalNote> } | null>(null);
  /** 見せる形。くっついた隣が一緒に動くぶんも含む */
  const shown = (r: Row) => { let k = moved.current; if (!k || k.list !== listRef.current || k.g !== ghost.current) moved.current = k = { list: listRef.current, g: ghost.current, m: settle(listRef.current, raw) }; return k.m.get(r.id) ?? raw(r); }, W = () => cv.current?.clientWidth || 600, H = () => cv.current?.clientHeight || 160;
  const endTick = () => frameTick(clipRef.current, tempo(), clipRef.current.reverse ? clipRef.current.offset : clipRef.current.offset + clipRef.current.length);
  const setView = (n: View) => { const s = clipRef.current.start, vis = W() / n.ppt, rowsH = (H() - RULER - STRIP) / n.rh; view.current = { ...n, x: Math.max(Math.max(0, s - vis * .1), Math.min(n.x, Math.max(s, endTick() - vis * .5))), top: Math.min(127, Math.max(Math.min(127, rowsH - 1), n.top)) }; redraw(); };
  const fit = () => { const mid = list.map(r => center(r.n) + c.pitch).sort((a, b) => a - b)[list.length >> 1], ps = list.flatMap(r => [r.n.source + c.pitch, center(r.n) + c.pitch]), hi = ps.length ? Math.max(...ps) + 2.5 : 76, lo = ps.length ? Math.min(...ps) - 2 : 55, rh = Math.min(22, Math.max(5, (H() - RULER - STRIP) / (hi - lo + 1))); setView({ x: c.start, ppt: Math.min(.6, Math.max(.0005, (W() - 8) / Math.max(1, endTick() - c.start))), top: mid !== undefined && rh * (hi - lo + 1) > H() - RULER - STRIP ? mid + (H() - RULER - STRIP) / rh / 2 : hi, rh }); };
  const zoom = (k: number, px = W() / 2) => { const v = view.current, ppt = Math.min(2, Math.max(.0005, v.ppt * k)); setView({ ...v, ppt, x: v.x + px / v.ppt - px / ppt }); };
  const tall = (k: number, py = H() / 2) => { const v = view.current, rh = Math.min(40, Math.max(4, v.rh * k)), q = (py - RULER); setView({ ...v, rh, top: v.top - q / v.rh + q / rh }); };
  useWheel(box, e => { if (!cv.current?.contains(e.target as Node)) { const el = (e.target as HTMLElement).closest('[data-bar]'); if (el) el.scrollLeft += e.deltaY; return; } const r = cv.current.getBoundingClientRect(), v = view.current; if (e.ctrlKey && e.shiftKey || e.altKey) tall(e.deltaY < 0 ? 1.15 : .87, e.clientY - r.top); else if (e.ctrlKey) zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left); else if (e.shiftKey || e.deltaX) setView({ ...v, x: v.x + (e.deltaX || e.deltaY) / v.ppt * .8 }); else setView({ ...v, top: v.top - e.deltaY / v.rh * .5 }); });
  useEffect(() => { const i = setInterval(() => { if (!audio.playing || !ui().follow || busyDrag.current) return; const p = audio.tick(), v = view.current; if (p < clipRef.current.start || p > endTick()) return; if (p < v.x || p > v.x + W() / v.ppt * .95) setView({ ...v, x: p }); }, 100); return () => clearInterval(i); }, []);

  // ---- 保存。1回の操作 = 1回のexec = 1 Undo ----
  const raise = (changes: Record<string, Change>) => { const by = new Map(listRef.current.map(r => [r.id, r])), notes = new Map(ghost.current?.notes), all = { ...ghost.current?.changes }; for (const i in changes) { const r = by.get(i); if (!r) continue; all[i] = { ...all[i], ...changes[i] }; notes.set(i, { ...r.n, ...all[i] }); } ghost.current = { changes: all, notes }; redraw(); };
  const drop = () => { ghost.current = null; tip.current = null; redraw(); };
  const save = async (changes: Record<string, Change>, label: string, more: Command[] = []) => {
    const notes = patch(listRef.current, changes), n = Object.keys(notes).length; if (n < Object.keys(changes).length) toast(T('ほかの操作で変わった音符は、そのままにしました'));
    const cs = [...(n ? [cmd('edit_vocal_pitch', { clip_id: id, notes })] : []), ...more]; return cs.length ? exec(cs, label) : null;
  };
  const commit = async (label: string) => { const g = ghost.current; if (!g) return; tip.current = null; await save(real(listRef.current, g.changes), label); if (ghost.current === g) drop(); };
  // 矢印キーの連打は、手が止まってから1回にまとめて保存する
  const later = useRef<{ t: ReturnType<typeof setTimeout>; label: string } | null>(null), commitRef = useRef(commit); commitRef.current = commit;
  const flush = async () => { const l = later.current; if (!l) return; clearTimeout(l.t); later.current = null; await commitRef.current(l.label); };
  const nudge = (f: (n: VocalNote) => Change, label: string, all?: Record<string, Change>) => { if (!picked.length) return; if (later.current && later.current.label !== label) void flush(); raise(all ?? Object.fromEntries(picked.map(r => [r.id, f(shown(r))]))); if (later.current) clearTimeout(later.current.t); later.current = { label, t: setTimeout(() => void flush(), 400) }; };
  useEffect(() => () => { void flush(); }, []);
  /** 選んだ音符を変える(ボタンや数値から) */
  const each = (f: (n: VocalNote) => Change, label: string, rs = picked) => { void flush(); if (rs.length) { raise(Object.fromEntries(rs.map(r => [r.id, f(shown(r))]))); void commit(label); } };
  const time = (part: 'move' | 'end', d: number, label: string) => { void flush(); raise(timeBy(list, shown, ids, part, d, frames)); void commit(label); };
  /** 分割・結合の後は、IDが変わるので範囲で選び直す */
  const reselect = (a: number, b: number) => { const q = doc().clips[id]; if (q?.type === 'audio') setSel(new Set(rows(an, q.vocal?.notes ?? {}, midi).filter(inClip).filter(r => r.n.start >= a - 1 && r.n.end <= b + 1).map(r => r.id))); };
  const split = async (r: Row, frame: number) => { await flush(); const at = splitAt(shown(r), frame); if (at === null) return toast(T('音符の端に近すぎて分割できません')); if (await save(r.saved ? {} : { [r.id]: {} }, '音符を分割', [cmd('split_vocal_note', { clip_id: id, note_id: r.id, at })])) reselect(r.n.start, r.n.end); };
  const splitHere = () => { const r = picked[0]; if (!r) return; const f = tickFrame(c, tm, audio.tick()), n = shown(r); void split(r, f > at0(n) && f < at1(n) ? f : (at0(n) + at1(n)) / 2); };
  const canJoin = joinable(list, ids), join = async () => { if (!canJoin) return; await flush(); if (await save(Object.fromEntries(picked.filter(r => !r.saved).map(r => [r.id, {}])), '音符を結合', [cmd('join_vocal_notes', { clip_id: id, note_ids: picked.map(r => r.id) })])) reselect(picked[0].n.start, Math.max(...picked.map(r => r.n.end))); };
  const dirty = picked.filter(r => r.saved), reset = async (rs = dirty) => { await flush(); if (rs.length) await exec(cmd('edit_vocal_pitch', { clip_id: id, notes: Object.fromEntries(rs.map(r => [r.id, null])) }), '音符を元に戻す').then(() => { if (rs.length) reselect(Math.min(...rs.map(r => r.n.start)), Math.max(...rs.map(r => r.n.end))); }); };
  const toScale = (rs = picked) => each(n => pitchTo(n, snapPitch(center(n) + c.pitch, 'scale', root, sc) - c.pitch), 'スケールに合わせる', rs), ab = async () => { await flush(); await exec(cmd('edit_vocal_pitch', { clip_id: id, bypass: !bypass }), bypass ? '音程の編集を有効にする' : '音程の編集をバイパス'); };

  // ---- 選択範囲のループ再生。曲のループを使い、やめると元の設定に戻す ----
  const range = () => { const fs = picked.flatMap(r => [frameTick(c, tm, at0(shown(r))), frameTick(c, tm, at1(shown(r)))]); return { start: Math.max(0, Math.floor(Math.min(...fs))), end: Math.ceil(Math.max(...fs)) }; };
  const looping = !!before.current && d.loop.enabled && before.current.mine === `${d.loop.start}-${d.loop.end}`;
  const loop = async () => { await flush(); if (looping) { const o = before.current!.old; before.current = null; audio.stop(); await exec(cmd('set_loop', { ...o }), 'ループを元に戻す'); return; } if (!picked.length) return; const q = range(), old = before.current?.old ?? { ...d.loop }; before.current = { mine: `${q.start}-${q.end}`, old }; if (await exec(cmd('set_loop', { enabled: true, ...q }), '選んだ音符をループ')) await audio.play(q.start); else before.current = null; };

  // ---- ポインタ ----
  const pos = (e: { clientX: number; clientY: number }) => { const r = cv.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; }, tickAt = (px: number) => view.current.x + px / view.current.ppt, frameAt = (px: number) => tickFrame(c, tm, tickAt(px));
  const span = (r: Row) => { const n = shown(r), a = X(view.current, frameTick(c, tm, at0(n))), b = X(view.current, frameTick(c, tm, at1(n))); return [Math.min(a, b), Math.max(a, b)] as const; };
  const hit = (px: number, py: number) => { const half = Math.max(6, view.current.rh * .55); let best: Row | null = null, dist = Infinity; for (const r of list) { const [a, b] = span(r); if (px < a - 2 || px > Math.max(b, a + 4) + 2) continue; const q = Math.abs(Y(view.current, center(shown(r)) + c.pitch) - py) - (sel.has(r.id) ? 1 : 0); if (q <= half && q < dist) { best = r; dist = q; } } return best; };
  const edge = (r: Row, px: number): 'move' | 'start' | 'end' => { const [a, b] = span(r), g = Math.min(8, (b - a) / 4); return px - a < g ? c.reverse ? 'end' : 'start' : b - px < g ? c.reverse ? 'start' : 'end' : 'move'; };
  const label = (n: VocalNote) => { const p = center(n) + c.pitch, q = Math.round(p), k = Math.round((p - q) * 100); return `${noteName(q, nn)}${k ? ` ${k > 0 ? '+' : ''}${k} cent` : ''}`; };
  const down = (e: React.PointerEvent) => {
    if (e.button) return; void flush(); box.current!.focus(); const [px, py] = pos(e); busyDrag.current = true; const over = (f?: () => void) => () => { busyDrag.current = false; f?.(); };
    if (py < RULER) { const f = (q: number) => audio.seek(Math.max(0, magnet(tickAt(q), snap ? grid : 0, 6 / view.current.ppt))); f(px); drag(e, dx => f(px + dx), over()); return; }
    if (tool === 'pen') return pen(e, px, py, over);
    const h = hit(px, py);
    if (h && tool === 'cut') { over()(); void split(h, frameAt(px)); return; }
    if (!h) { const base = e.shiftKey ? sel : new Set<string>(); let moved = false; drag(e, (dx, dy) => { if (!moved && Math.hypot(dx, dy) < 3) return; moved = true; marq.current = [Math.min(px, px + dx), Math.min(py, py + dy), Math.max(px, px + dx), Math.max(py, py + dy)]; redraw(); }, over(() => { const m = marq.current; marq.current = null; redraw(); if (!m) { if (!e.shiftKey) setSel(new Set()); return; } setSel(new Set([...base, ...list.filter(r => { const [a, b] = span(r), y = Y(view.current, center(shown(r)) + c.pitch), k = view.current.rh / 2; return a < m[2] && b > m[0] && y - k < m[3] && y + k > m[1]; }).map(r => r.id)])); })); return; }
    if (e.shiftKey) { const s = new Set(sel); s.has(h.id) ? s.delete(h.id) : s.add(h.id); setSel(s); over()(); return; }
    const rs = sel.has(h.id) ? picked : [h]; if (!sel.has(h.id)) setSel(new Set([h.id]));
    const part = edge(h, px), base = new Map(list.map(r => [r.id, shown(r)])), start = new Map(rs.map(r => [r.id, shown(r)])), n0 = start.get(h.id)!, sign = c.reverse ? -1 : 1; let mode: 'pitch' | 'time' | null = part === 'move' ? null : 'time', last = '';
    drag(e, (dx, dy, ev) => {
      if (!mode) { if (Math.hypot(dx, dy) < 4) return; mode = Math.abs(dy) >= Math.abs(dx) ? 'pitch' : 'time'; } else if (!last && Math.hypot(dx, dy) < 3) return; // 最初に動かした向きだけを変え、音程と位置が同時にずれないようにする
      let text = ''; const out: Record<string, Change> = {};
      if (mode === 'pitch') { const p0 = center(n0) + c.pitch, raw = p0 - dy / view.current.rh, m: SnapMode = ev.altKey ? 'free' : byScale ? 'scale' : 'semi', q = snapPitch(raw, m, root, sc) - p0; for (const [i, n] of start) out[i] = m === 'scale' ? pitchTo(n, snapPitch(center(n) + c.pitch + q, 'scale', root, sc) - c.pitch) : pitchBy(n, q); const z = { ...n0, ...out[h.id] }, k = center(z) - n0.source; text = `${label(z)} (${k >= 0 ? '+' : ''}${k.toFixed(2)})`; }
      else {
        const f0 = part === 'end' ? at1(n0) : at0(n0), lead = part === 'move' && c.reverse ? at1(n0) : f0, t0 = frameTick(c, tm, lead), t1 = magnet(t0 + dx / view.current.ppt, snap && !ev.altKey ? grid : 0, 6 / view.current.ppt), k = tickFrame(c, tm, t1) - lead; Object.assign(out, timeBy(list, r => start.get(r.id) ?? base.get(r.id)!, new Set(start.keys()), part, k, frames));
        const z = { ...n0, ...out[h.id] }, moved = (part === 'end' ? at1(z) - at1(n0) : at0(z) - at0(n0)) * sign * c.stretch / SR * 1000; text = `${moved >= 0 ? '+' : ''}${moved.toFixed(0)} ms / ${T('長さ')} ${((at1(z) - at0(z)) * c.stretch / SR).toFixed(2)} s`;
      }
      last = text; raise(out); tip.current = { x: px + dx, y: py + dy, text };
    }, over(() => { if (last) void commit(mode === 'pitch' ? '歌の音程を変更' : part === 'move' ? '発音位置を変更' : '音符の長さを変更'); }));
  };
  /** 手描き。通った音符ごとに線を作り、描いていない所は今の線を残す */
  const pen = (e: React.PointerEvent, px: number, py: number, over: (f?: () => void) => () => void) => {
    const pts: [number, number][] = [], put = (x: number, y: number, alt: boolean) => { let p = pitchAt(view.current, y); if (alt) p = Math.round(p); const q: [number, number] = [x, Y(view.current, p)], l = pts[pts.length - 1]; if (l) { const n = Math.ceil(Math.abs(x - l[0]) / 2); for (let i = 1; i < n; i++) pts.push([l[0] + (x - l[0]) * i / n, l[1] + (q[1] - l[1]) * i / n]); } pts.push(q); stroke.current = pts; redraw(); }; put(px, py, e.altKey);
    drag(e, (dx, dy, ev) => put(px + dx, py + dy, ev.altKey), over(() => {
      stroke.current = null; const out: Record<string, Change> = {};
      for (const r of list) { const n = shown(r), [a, b] = span(r), s = pts.filter(p => p[0] >= a && p[0] <= b).map(([x, y]): [number, number] => [unwarp(n, frameAt(x)), pitchAt(view.current, y) - c.pitch]); if (s.length < 2) continue; const curve = drawCurve(n, s, midi, an.hop, r.vibrato?.rate_hz); if (curve) out[r.id] = { curve }; }
      const k = Object.keys(out); if (!k.length) { redraw(); toast(T('音符の上を横になぞると、音程の線を描けます')); return; } raise(out); setSel(new Set(k)); void commit('音程の線を描く');
    }));
  };
  const hover = (e: React.PointerEvent) => { if (e.buttons) return; const [px, py] = pos(e), h = py > RULER ? hit(px, py) : null; cv.current!.style.cursor = py < RULER ? 'pointer' : tool === 'pen' ? 'crosshair' : !h ? 'default' : tool === 'cut' ? 'col-resize' : edge(h, px) === 'move' ? 'grab' : 'ew-resize'; };
  const step = (k: 1 | -1) => { const i = k > 0 ? list.findIndex(r => r.id === picked.at(-1)?.id) + 1 : picked.length ? list.indexOf(picked[0]) - 1 : list.length - 1, r = list[Math.min(list.length - 1, Math.max(0, i))]; if (!r) return; setSel(new Set([r.id])); const v = view.current, x = X(v, frameTick(c, tm, c.reverse ? at1(r.n) : at0(r.n))), y = Y(v, center(r.n) + c.pitch); if (x < 0 || x > W() - 40 || y < RULER || y > H() - STRIP) setView({ ...v, x: x < 0 || x > W() - 40 ? v.x + (x - W() * .3) / v.ppt : v.x, top: y < RULER || y > H() - STRIP ? center(r.n) + c.pitch + (H() - RULER) / v.rh / 2 : v.top }); };
  const key = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement; if (el.closest('input,select,textarea')) return; const k = e.key.toLowerCase(), C = e.ctrlKey || e.metaKey, typing = !!(window as any).__wfTyping, dir = k === 'arrowup' || k === 'arrowright' ? 1 : -1;
    if (C && k === 'z' && !e.shiftKey && later.current) { clearTimeout(later.current.t); later.current = null; drop(); } // まだ保存していない矢印の移動は、画面だけ戻せばよい
    else if (C && k === 'a') setSel(new Set(list.map(r => r.id))); else if (C && (k === 'arrowleft' || k === 'arrowright')) { void flush(); step(dir * (c.reverse ? -1 : 1) as 1 | -1); } else if (C) { void flush(); return; }
    else if (k === 'arrowup' || k === 'arrowdown') { if (!picked.length) return step(1); const s = e.shiftKey ? .01 : e.altKey ? .1 : 1; nudge(n => byScale && s === 1 ? pitchTo(n, nextIn(center(n) + c.pitch, dir) - c.pitch) : pitchBy(n, dir * s), '歌の音程を変更'); }
    else if (k === 'arrowleft' || k === 'arrowright') { if (!picked.length) return step(dir as 1 | -1); const q = dir * (c.reverse ? -1 : 1) * (e.shiftKey ? 1 : 10) * SR / 1000 / c.stretch; nudge(() => ({}), e.altKey ? '音符の長さを変更' : '発音位置を変更', timeBy(list, shown, ids, e.altKey ? c.reverse ? 'start' : 'end' : 'move', q, frames)); }
    else if (k === 'escape') { closeMenu(); if (tool !== 'select') setTool('select'); else setSel(new Set()); } else if (k === 'delete' || k === 'backspace') void reset(); else if (typing || e.altKey) return;
    else if (k === 'b') setTool(tool === 'pen' ? 'select' : 'pen'); else if (k === 'x') splitHere(); else if (k === 'j') void join(); else if (k === 'q') toScale(); else if (k === 'l') void loop(); else if (k === 'a') void ab(); else if (k === '+' || k === ';' || k === '=') zoom(1.3); else if (k === '-') zoom(1 / 1.3); else if (k === '0') fit(); else return;
    e.preventDefault(); e.stopPropagation();
  };
  const nextIn = (p: number, dir: number) => { for (let q = dir > 0 ? Math.floor(p + .5) + 1 : Math.ceil(p - .5) - 1, i = 0; i < 12; i++, q += dir) if (!sc.length || sc.includes(((q - root) % 12 + 12) % 12)) return q; return p + dir; };
  const menu = (e: React.MouseEvent) => { const [px, py] = pos(e), h = py > RULER ? hit(px, py) : null, f = frameAt(px), rs = h && !sel.has(h.id) ? [h] : picked; if (h && !sel.has(h.id)) setSel(new Set([h.id])); openMenu(e, [{ label: T('ここで分割'), shortcut: 'X', disabled: !h, onClick: () => h && void split(h, f) }, { label: T('結合'), shortcut: 'J', disabled: !(h && sel.has(h.id) && canJoin), onClick: () => void join() }, SEP, { label: T('スケールに合わせる'), shortcut: 'Q', disabled: !rs.length, onClick: () => toScale(rs) }, { label: T('描いた線を消す'), disabled: !rs.some(r => hasCurve(r.n)), onClick: () => each(() => ({ curve: [] }), '描いた線を消す', rs.filter(r => hasCurve(r.n))) }, { label: T('元に戻す(選んだ音符)'), shortcut: 'Delete', disabled: !rs.some(r => r.saved), onClick: () => void reset(rs.filter(r => r.saved)) }, SEP, { label: T('すべて選択'), shortcut: 'Ctrl+A', onClick: () => setSel(new Set(list.map(r => r.id))) }, { label: T('全体を表示'), shortcut: '0', onClick: fit }]); };

  const one = picked[0] && shown(picked[0]), cv1 = !!one && hasCurve(one), none = !picked.length, shift = one?.shift ?? 0, semi = Math.round(shift), cents = Math.round((shift - semi) * 100), tempoTicks = useMemo(() => d.tempo_map.map(p => p.tick), [d.tempo_map]), hint = none ? T('先に音符を選んでください') : cv1 ? T('手描きの線がある音符では使えません。右クリックで線を消せます') : '', ms = (f: number) => f * c.stretch / SR * 1000, un = (v: number) => v / 1000 * SR / c.stretch;
  const words = { u: T('子音'), b: T('息'), s: T('無音') }, vib = picked[0]?.vibrato, rg = an.range, ky = an.key;
  const N = (name: string, value: number, f: (v: number) => void, o: { min: number; max: number; step?: number; unit?: string; off?: boolean; tip?: string }) => <label className="flex items-center gap-1" title={o.off ? hint : o.tip}><span className="lbl">{name}</span><Num label={name} className="w-[58px]" disabled={o.off} value={value} min={o.min} max={o.max} step={o.step ?? 1} digits={0} unit={o.unit} onChange={f} /></label>;
  return <div ref={box} tabIndex={0} data-keys="own" data-tour="vocal-pitch" data-testid="pitch-editor" className="flex-1 min-h-0 min-w-0 flex flex-col overflow-y-auto !outline-none" onKeyDown={key} onBlur={() => void flush()}>
    <div className="flex flex-wrap items-center gap-1 px-1 pt-1 shrink-0">
      <span className="flex" role="group" aria-label={T('道具')}>{([['select', '選択', 'ドラッグで音程と位置、端のドラッグで長さを変えます。Altで吸い付きを切ります'], ['pen', '線を描く', '音符の上をなぞって、音程の線を描きます (B)。Altで半音に吸い付きます'], ['cut', '分割', '音符をクリックした所で分けます (X は再生位置で分割)']] as const).map(([k, n, h]) => <button key={k} className={'btn ' + (tool === k ? 'on' : '')} aria-pressed={tool === k} title={T(h)} data-tour={'vocal-pitch-' + k} onClick={() => setTool(k)}>{T(n)}</button>)}</span>
      <button className="btn" disabled={!canJoin} title={canJoin ? 'J' : T('隣り合う音符を2つ以上選んでください')} onClick={() => void join()}>{T('結合')}</button>
      <button className={'btn ' + (byScale ? 'on' : '')} aria-pressed={byScale} title={T('音程を動かす時、{k} {s} の音に吸い付きます', { k: d.key, s: d.scale })} onClick={() => setByScale(!byScale)}>{T('スケールに吸着')}</button>
      <button className="btn" disabled={none} title={none ? hint : 'Q'} onClick={() => toScale()}>{T('スケールに合わせる')}</button>
      <button className={'btn ' + (auto ? 'on' : '')} aria-expanded={auto} data-tour="vocal-autotune" onClick={() => setAuto(!auto)}>{T('自動補正')}…</button>
      <button className={'btn ' + (snap ? 'on' : '')} aria-pressed={snap} title={T('位置を動かす時、近くの拍に吸い付きます')} onClick={() => setUI({ snap: !snap })}>{T('拍に吸着')}</button>
      <button className={'btn ' + (looping ? 'on' : '')} aria-pressed={looping} disabled={none && !looping} title={none && !looping ? hint : T('選んだ音符を繰り返し再生します (L)。もう一度押すと、元のループの設定に戻します')} data-tour="vocal-loop" onClick={() => void loop()}>{looping ? '■' : '▶'} {T('ループ')}</button>
      <button className={'btn ' + (bypass ? '' : 'on')} aria-pressed={!bypass} title={T('編集前(A)と編集後(B)を切り替えて聴き比べます (A)')} data-tour="vocal-ab" onClick={() => void ab()}>{bypass ? T('A: 編集前') : T('B: 編集後')}</button>
      <button className="btn" aria-label={T('縮小')} title="-" onClick={() => zoom(1 / 1.3)}>−</button><button className="btn" aria-label={T('拡大')} title="+" onClick={() => zoom(1.3)}>＋</button><button className="btn" title="0" onClick={fit}>{T('全体')}</button>
      <span className="flex-1" /><span className="lbl" data-testid="pitch-info" title={!ky && an.reason ? T(...keyReason(an.reason)) : undefined}>{rg && `${T('音域')} ${noteName(rg.low, nn)}〜${noteName(rg.high, nn)}`}{ky ? ` / ${T('推定キー')} ${ky.key} ${ky.scale} (${Math.round(ky.confidence * 100)}%)` : ` / ${T('推定キー')} ${T('不明')}`}</span>
    </div>
    {auto && <AutoTune clip={id} picked={picked} list={list} save={save} flush={flush} reselect={reselect} />}
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 p-1 shrink-0" data-testid="pitch-note">
      <span className="lbl min-w-[92px] whitespace-nowrap" role="status">{none ? T('{n}音', { n: list.length }) : `${T('{n}音を選択', { n: picked.length })}: ${label(one!)}`}</span>
      {N(T('半音'), semi, v => each(n => hasCurve(n) ? {} : { shift: v + cents / 100 }, '歌の音程を変更', picked.filter(r => !hasCurve(r.n))), { min: -24, max: 24, off: none || cv1 })}
      {N('cent', cents, v => each(() => ({ shift: Math.min(24, Math.max(-24, semi + v / 100)) }), '歌の音程を変更', picked.filter(r => !hasCurve(r.n))), { min: -100, max: 100, off: none || cv1 })}
      {N(T('ビブラート'), (one?.vibrato ?? 1) * 100, v => each(() => ({ vibrato: v / 100 }), 'ビブラートの量'), { min: 0, max: 200, step: 5, unit: '%', off: none || cv1, tip: T('100%で元のまま、0%で揺れをなくします') })}
      {N(T('ずれ補正'), (one?.drift ?? 0) * 100, v => each(() => ({ drift: v / 100 }), '音程のずれを補正'), { min: 0, max: 100, step: 5, unit: '%', off: none || cv1, tip: T('ゆっくり上がり下がりする音程のずれを、まっすぐにします') })}
      {N(T('声質'), one?.formant ?? 0, v => each(() => ({ formant: v }), '声質を変更'), { min: -12, max: 12, off: none, tip: T('音程を変えずに、声の太さを変えます。上げると細く、下げると太くなります') })}
      {N(T('位置'), one ? ms(at0(one) - one.start) : 0, v => time('move', one!.start + un(v) - at0(one!), '発音位置を変更'), { min: -60000, max: 60000, step: 10, unit: 'ms', off: none, tip: c.reverse ? T('逆再生のクリップでは、向きが逆になります') : T('元の位置からのずれ') })}
      {N(T('長さ'), one ? ms(at1(one) - at0(one)) : 0, v => time('end', at0(one!) + un(v) - at1(one!), '音符の長さを変更'), { min: 50, max: 60000, step: 10, unit: 'ms', off: none })}
      <button className="btn" disabled={!dirty.length} title={dirty.length ? 'Delete' : none ? hint : T('まだ編集していません')} onClick={() => void reset()}>{T('音符を元に戻す')}</button>
      {!none && <span className="lbl">{vib ? T('元のビブラート {r} Hz / ±{d} cent', { r: vib.rate_hz.toFixed(1), d: Math.round(vib.depth_cents) }) : T('ビブラートなし')}</span>}
    </div>
    <div className="flex-1 min-h-[110px] flex"><div className="shrink-0" style={{ width: KEYS }}><Canvas aria-label={T('鍵盤')} keyOf={() => rev.current} draw={(g, w, h) => paintKeys(g, w, h, view.current, nn)} /></div>
      <div className="flex-1 min-w-0"><Canvas canvasRef={cv} className="touch-none" data-tour="vocal-pitch-note" data-testid="pitch-canvas" aria-label={T('歌の音程。Ctrl+左右で音符を選び、上下で半音、Shift+上下で1cent動かします')}
        keyOf={() => `${rev.current}|${Math.round((audio.tick() - view.current.x) * view.current.ppt)}`} onPointerDown={down} onPointerMove={hover} onContextMenu={menu}
        draw={(g, w, h) => { if (!fitted.current) { fitted.current = true; fit(); } paintRoll(g, w, h, { v: view.current, clip: c, tm, tempoTicks, sigs: d.time_signatures, grid, root, sc, nn, an, midi, rows: list, shown, sel, peaks: getPeaks(c.media_id), bypass, marq: marq.current, stroke: stroke.current, tip: tip.current, play: audio.tick(), words }); }} /></div></div>
  </div>;
}

/** 選んだ音符(無ければ全部)を、音階に寄せる */
function AutoTune({ clip, picked, list, save, flush, reselect }: { clip: string; picked: Row[]; list: Row[]; save: (c: Record<string, Change>, label: string, more: Command[]) => Promise<ExecResult | null>; flush: () => Promise<void>; reselect: (a: number, b: number) => void }) {
  const T = useT(), d = useProject(s => s.doc)!, [amount, setAmount] = useState(100), [vibrato, setVibrato] = useState(100), [drift, setDrift] = useState(50), [k, setK] = useState(''), [s, setS] = useState(''), [busy, setBusy] = useState(false), rs = picked.length ? picked : list;
  // まだ文書に無い音符は、同じ操作の中で先に保存してIDを決める
  const go = async () => { setBusy(true); try { await flush(); const done = await save(Object.fromEntries(rs.filter(r => !r.saved).map(r => [r.id, {}])), '選んだ音符を自動補正', [cmd('auto_tune_clip', { clip_id: clip, note_ids: rs.map(r => r.id), ...(k ? { key: k } : {}), ...(s ? { scale: s } : {}), amount: amount / 100, vibrato: vibrato / 100, drift: drift / 100 })]), skip = done?.results.at(-1)?.skipped?.length; if (skip) toast(T('自信の低い{n}音は、そのままにしました', { n: skip })); if (done && picked.length) reselect(rs[0].n.start, Math.max(...rs.map(r => r.n.end))); } finally { setBusy(false); } };
  const F = (n: string, v: number, f: (v: number) => void, max: number, tip: string) => <label className="flex items-center gap-1" title={T(tip)}><span className="lbl">{T(n)}</span><Num label={`${T('自動補正')}: ${T(n)}`} className="w-[58px]" value={v} min={0} max={max} step={5} digits={0} unit="%" onChange={f} /></label>;
  return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 pt-1 shrink-0" data-testid="autotune">{F('補正の量', amount, setAmount, 100, '100%で、音階の音にぴったり合わせます')}{F('ビブラート', vibrato, setVibrato, 200, '100%で元のまま、0%で揺れをなくします')}{F('ずれ補正', drift, setDrift, 100, 'ゆっくり上がり下がりする音程のずれを、まっすぐにします')}
    <select aria-label={T('補正のキー')} value={k} onChange={e => setK(e.target.value)}><option value="">{T('曲のキー')} ({d.key})</option>{spec.keys.map(x => <option key={x}>{x}</option>)}</select><select aria-label={T('補正のスケール')} value={s} onChange={e => setS(e.target.value)}><option value="">{T('曲のスケール')} ({d.scale})</option>{Object.keys(spec.scales).map(x => <option key={x}>{x}</option>)}</select>
    <button className="btn primary" disabled={busy || !rs.length} data-tour="vocal-autotune-run" onClick={() => void go()}>{picked.length ? T('選んだ{n}音を補正する', { n: rs.length }) : T('全部の{n}音を補正する', { n: rs.length })}</button></div>;
}
