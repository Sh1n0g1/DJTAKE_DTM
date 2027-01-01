/** トランスゲートの編集画面。ステップごとの音量を描き、実際のゲートと同じ計算で音量の動きを重ねて見せる。 */
import { formatPattern, gatePreview, gateStep, isStepped, patternLevels, spec, steppedAt, automationAt, withDefaults, type AutoPoint, type Effect, type ParamDef, type Params, type ParamValue } from '@engine';
import { useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { audio } from '../audio/engine.ts';
import { Canvas, drag } from '../components/canvas.tsx';
import { Knob, openMenu, Param } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec, redo, tempo, undo, useProject } from '../stores/project.ts';
import './en.ts';

const ROW = 52, PAD = 3, COLS = 16, PCT = ['gate_length', 'depth', 'swing'], DOTS = 24;
export const PATTERNS: [string, string][] = [['Basic', '1111111111111111'], ['Alternating', '1010101010101010'], ['Trance', '1101101111011010'], ['Future Bass', '1110100111001010'], ['HyperPop', '1011001011101011'], ['Glitch', '1001011100101101']];
const SHAPES: Record<string, string> = { hard: 'シャープ', soft: 'なめらか', linear: '直線', exponential: '指数', pump: 'ポンプ' };
const BASES = ['1/1', '1/2', '1/4', '1/8', '1/16', '1/32', '1/64'], KINDS: [string, string][] = [['', '標準'], ['t', '3連'], ['.', '付点']];
/** コピーしたパターン。別のトランスゲートにも貼れる */
const useCopied = create<{ v: { pattern: string; steps: string } | null }>(() => ({ v: null }));
const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 100) / 100));
/** 0〜1の値を%で見せる */
const percent = (d: ParamDef): ParamDef => ({ ...d, min: d.min! * 100, max: d.max! * 100, default: Number(d.default) * 100, unit: '%' });
const MIX: ParamDef = { type: 'float', label: 'Mix', label_ja: 'Mix', default: 1, min: 0, max: 1 };
/** オートメーションがあれば、その位置で効いている値に置き換える */
export function paramsAt(p: Params, effects: Record<string, Effect>, auto: Record<string, AutoPoint[]> | undefined, id: string, tick: number): Params {
  const out = { ...p }, pre = `fx:${id}:`, defs = spec.effects.trance_gate.params;
  for (const k in auto) { if (!k.startsWith(pre) || !auto[k].length) continue; const q = k.slice(pre.length), d = defs[q]; if (!d) continue; out[q] = isStepped(effects, k) ? d.options![steppedAt(auto[k], tick)] : automationAt(auto[k], tick); }
  return out;
}

export function TranceGateEditor({ trackId, id, e }: { trackId: string; id: string; e: Effect }) {
  const t = useT(), defs = spec.effects.trance_gate.params, track = useProject(s => s.doc!.tracks[trackId]), auto = track?.automation, copied = useCopied(s => s.v);
  const [live, setLive] = useState<Params | null>(null), [cur, setCur] = useState(0), [tip, setTip] = useState<number | null>(null), ref = useRef<HTMLCanvasElement>(null), busy = useRef(false), line = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0), turn = useRef(0);
  const p = { ...withDefaults(defs, e.params), ...live }, lv = patternLevels(p), N = lv.length, cols = Math.min(COLS, N), rows = Math.ceil(N / COLS), at = Math.min(cur, N - 1), tm = tempo(), bpm = tm.bpmAt(audio.tick()), key = JSON.stringify(p);
  const env = useMemo(() => gatePreview(p, bpm, N * DOTS), [key, bpm]);
  /** 保存の返事を待つ間も、画面は先に進める。続けて押した分は順に保存する(同じ項目を同時に送ると、競合として断られるため) */
  const up = (params: Params, label: string) => {
    const me = ++turn.current; waiting.current++; setLive(l => ({ ...l, ...params }));
    line.current = line.current.then(() => exec(cmd('update_effect', { effect_id: id, params }), `${t('トランスゲート')}: ${label}`)).finally(() => { waiting.current--; if (me === turn.current) setLive(null); });
  };
  /** 確定前の値を鳴らして見せる。元の値に戻して離した時は、何も保存されないので、ここで片付ける */
  const hear = (q: Params) => { const me = ++turn.current; setLive(l => ({ ...l, ...q })); addEventListener('pointerup', () => setTimeout(() => { if (me === turn.current && !waiting.current) setLive(null); }), { once: true }); for (const k in q) audio.live(trackId, `fx:${id}:${k}`, q[k] as number | string); };
  const write = (v: number[], label: string) => { const s = formatPattern(v); if (!waiting.current && s === formatPattern(patternLevels(withDefaults(defs, e.params)))) { audio.live(trackId, `fx:${id}:pattern`, s); setLive(null); return; } up({ pattern: s }, label); };
  const cell = (ev: { clientX: number; clientY: number }) => { const r = ref.current!.getBoundingClientRect(), c = Math.min(cols - 1, Math.max(0, Math.floor((ev.clientX - r.left) / r.width * cols))), y = Math.min(rows - 1, Math.max(0, Math.floor((ev.clientY - r.top) / ROW))); return Math.min(N - 1, y * COLS + c); };
  function down(ev: React.PointerEvent) {
    if (ev.button) return; const i = cell(ev), v = [...lv], v0 = v[i], flip = v0 > 0 ? 0 : 1; let mode = '', last = i; busy.current = true; setCur(i); ref.current!.focus({ preventScroll: true });
    drag(ev, (dx, dy, m) => {
      if (!mode) { if (Math.hypot(dx, dy) < 4) return; mode = Math.abs(dy) > Math.abs(dx) ? 'level' : 'paint'; }
      if (mode === 'level') { v[i] = clamp(v0 - dy / (ROW - PAD * 2)); setTip(v[i]); }
      else { const j = cell(m), a = Math.floor(j / COLS) === Math.floor(last / COLS) ? last : j; for (let k = Math.min(a, j); k <= Math.max(a, j); k++) v[k] = flip; v[i] = flip; last = j; setCur(j); }
      hear({ pattern: formatPattern(v) });
    }, () => { busy.current = false; setTip(null); if (!mode) v[i] = flip; write(v, t('ステップを編集')); });
  }
  function keys(ev: React.KeyboardEvent) {
    const move = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[ev.key], lift = ({ ArrowUp: .05, ArrowDown: -.05 } as Record<string, number>)[ev.key], v = [...lv];
    if (move) setCur((at + move + N) % N); else if (lift) { v[at] = clamp(v[at] + lift); write(v, t('ステップを編集')); } else if (ev.key === 'Enter') { v[at] = v[at] > 0 ? 0 : 1; write(v, t('ステップを編集')); } else if (ev.key === 'Delete' || ev.key === 'Backspace') { v[at] = 0; write(v, t('ステップを編集')); } else return;
    ev.preventDefault(); ev.stopPropagation();
  }
  const now = () => { if (!audio.playing || audio.counting) return -1; const k = audio.tick(); return gateStep(track ? paramsAt(p, track.effects, auto, id, k) : p, k, tempo().toSec(k)); };
  const draw = (g: CanvasRenderingContext2D, w: number) => {
    const cw = w / cols, H = ROW - PAD * 2, on = now(), focus = document.activeElement === ref.current;
    for (let i = 0; i < N; i++) {
      const c = i % COLS, x = c * cw, y = Math.floor(i / COLS) * ROW, h = Math.max(lv[i] > 0 ? 2 : 0, lv[i] * H);
      g.fillStyle = Math.floor(c / 4) % 2 ? '#2B162B' : '#221223'; g.fillRect(x, y, cw, ROW - 1); g.fillStyle = e.bypass ? '#50324F' : '#B000A4'; g.fillRect(x + 1, y + PAD + H - h, Math.max(1, cw - 2), h);
      if (!lv[i]) { g.fillStyle = '#50324F'; g.fillRect(x + cw / 2 - 2, y + PAD + H - 3, 4, 2); }
      if (c && c % 4 === 0) { g.fillStyle = '#B8A6BC'; g.fillRect(Math.round(x), y, 1, ROW - 1); }
      if (i === on) { g.fillStyle = 'rgba(102,187,106,.3)'; g.fillRect(x, y, cw, ROW - 1); g.fillStyle = '#66BB6A'; g.fillRect(x, y, cw, 3); }
      if (focus && i === at) { g.strokeStyle = '#EBF0F2'; g.lineWidth = 1; g.strokeRect(x + .5, y + .5, cw - 1, ROW - 2); }
    }
    g.strokeStyle = e.bypass ? '#725773' : '#00FFE1'; g.lineWidth = 1.25;
    for (let r = 0; r < rows; r++) { g.beginPath(); for (let k = 0; k < cols * DOTS; k++) { const x = (k + .5) / DOTS * cw, y = r * ROW + PAD + (1 - env[r * COLS * DOTS + k]) * H; if (k) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); }
  };
  const wrap = (k: string, el: React.ReactNode) => <div key={k} className={auto?.[`fx:${id}:${k}`]?.length ? 'outline outline-1 outline-warn rounded-[3px]' : ''} title={auto?.[`fx:${id}:${k}`]?.length ? t('オートメーションあり: 再生中はカーブの値が優先されます') : undefined}>{el}</div>;
  const knob = (k: string) => { const pct = PCT.includes(k), f = pct ? 100 : 1, fix = (v: number) => k === 'offset' ? Math.round(v) : v / f; return wrap(k, <Knob def={pct ? percent(defs[k]) : defs[k]} value={Number(p[k]) * f} onLive={v => hear({ [k]: fix(v) })} onChange={v => up({ [k]: Math.min(defs[k].max!, Math.max(defs[k].min!, fix(v))) }, t(defs[k].label_ja))} />); };
  const set = (k: string, v: ParamValue) => up({ [k]: v }, t(defs[k].label_ja)), rate = String(p.rate), kind = /[.t]$/.test(rate) ? rate.slice(-1) : '', base = kind ? rate.slice(0, -1) : rate;
  const B = ({ n, title, off, f }: { n: string; title?: string; off?: boolean; f: () => void }) => <button className="btn !h-5 !px-1.5" title={title} aria-label={n.length > 1 ? n : title} disabled={off} onClick={f}>{n}</button>;
  const mixAuto = `fx:${id}:mix`;
  return <div className="flex flex-col gap-1.5" data-testid="trance-gate">
    <div className="flex items-center gap-1"><button className="btn !h-5" onClick={ev => openMenu(ev, PATTERNS.map(([n, s]) => ({ label: n, onClick: () => up({ pattern: formatPattern([...s].map(Number)), steps: '16' }, `${t('パターン')} ${n}`) })))}>{t('パターン')} ▾</button>
      <select className="!h-5 flex-1 min-w-0" aria-label={t('ステップ数')} value={String(p.steps)} onChange={ev => set('steps', ev.target.value)}>{defs.steps.options!.map(o => <option key={o} value={o}>{o} {t('ステップ')}</option>)}</select></div>
    <div style={{ height: rows * ROW }} className="bg-app rounded-[3px] overflow-hidden"><Canvas canvasRef={ref} className="touch-none cursor-pointer" data-testid="gate-steps" tabIndex={0} role="slider" aria-label={t('ステップの音量。左右キーで選び、上下キーで音量、Enterでオン・オフ')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(lv[at] * 100)} aria-valuetext={`${t('ステップ')} ${at + 1}: ${Math.round(lv[at] * 100)}%`}
      onPointerDown={down} onKeyDown={keys} onFocus={() => setCur(c => c)} onContextMenu={ev => { ev.preventDefault(); ev.stopPropagation(); if (busy.current) return; const i = cell(ev), v = [...lv]; v[i] = 0; setCur(i); write(v, t('ステップを無効にする')); }}
      keyOf={() => `${now()}|${document.activeElement === ref.current}`} draw={draw} /></div>
    <span className="lbl num">{at + 1}: {Math.round((tip ?? lv[at]) * 100)}%</span>
    <p className="lbl !whitespace-normal leading-4">{t('クリックでオン・オフ、上下ドラッグで音量、左右ドラッグで続けて描く、右クリックで消す。水色の線は実際の音量の動きです。')}</p>
    <div className="flex flex-wrap gap-1" role="group" aria-label={t('パターンの編集')}>
      <B n={t('全オン')} f={() => write(lv.map(() => 1), t('全オン'))} /><B n={t('全オフ')} f={() => write(lv.map(() => 0), t('全オフ'))} /><B n={t('反転')} f={() => write(lv.map(x => 1 - x), t('反転'))} />
      <B n={t('ランダム')} f={() => { const v = lv.map(() => (Math.random() < .6 ? 1 : 0)); if (!v.includes(1)) v[0] = 1; write(v, t('ランダム')); }} />
      <B n="←" title={t('左へずらす')} f={() => write([...lv.slice(1), lv[0]], t('左へずらす'))} /><B n="→" title={t('右へずらす')} f={() => write([lv[N - 1], ...lv.slice(0, -1)], t('右へずらす'))} />
      <B n={t('コピー')} f={() => useCopied.setState({ v: { pattern: formatPattern(lv), steps: String(p.steps) } })} /><B n={t('貼り付け')} off={!copied} title={copied ? undefined : t('先にパターンをコピーしてください')} f={() => up({ ...copied! }, t('貼り付け'))} />
      <B n={t('リセット')} title={t('パターン・ステップ数・開始位置を初期値に戻す')} f={() => up({ pattern: defs.pattern.default, steps: defs.steps.default, offset: defs.offset.default }, t('リセット'))} />
      <B n="↶" title={t('元に戻す')} f={() => void undo()} /><B n="↷" title={t('やり直し')} f={() => void redo()} /></div>
    <div className="flex flex-wrap items-end gap-1.5 border-t border-grid pt-1.5">
      <Param def={defs.sync} value={p.sync} onChange={v => set('sync', v)} />
      {p.sync ? wrap('rate', <div className="flex flex-col gap-1.5"><span className="lbl">{t('レート')}: {rate.replace('t', 'T')}</span><div className="flex flex-wrap gap-0.5"><select className="!w-[66px]" aria-label={t('レート')} value={base} onChange={ev => set('rate', ev.target.value + kind)}>{BASES.map(b => <option key={b} value={b}>{b}</option>)}</select>{KINDS.map(([k, n]) => <button key={k} className={'btn !px-1.5 ' + (k === kind ? 'on' : '')} aria-pressed={k === kind} onClick={() => set('rate', base + k)}>{t(n)}</button>)}</div></div>) : knob('frequency')}
      <Param def={defs.shape} value={p.shape} onChange={v => set('shape', v)} names={o => t(SHAPES[o] ?? o)} /></div>
    <div className="flex flex-wrap gap-x-1 gap-y-1.5">{['gate_length', 'depth', 'attack', 'release', 'swing', 'offset'].map(knob)}
      <div className={auto?.[mixAuto]?.length ? 'outline outline-1 outline-warn rounded-[3px]' : ''}><Knob def={percent(MIX)} value={e.mix * 100} onLive={v => audio.live(trackId, mixAuto, v / 100)} onChange={v => void exec(cmd('update_effect', { effect_id: id, mix: Math.min(1, Math.max(0, v / 100)) }), 'Wet/Dry')} /></div></div>
  </div>;
}
