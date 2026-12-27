/** 練習で使う道具。どれも acts.ts の操作を呼ぶだけで、編集は act() → exec() の1本に通す。 */
import { packs, type Note } from '@engine';
import { useState, type ReactNode } from 'react';
import { audio } from '../audio/engine.ts';
import { Knob, Num } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { cmd, useProject } from '../stores/project.ts';
import { fail } from '../stores/ui.ts';
import { pitchFor, setChord, setLength, TASK, tile, toggleBass, toggleStep, type Pick } from './acts.ts';
import { base, chordsIn, param, steps, STEPS } from './checks.ts';
import { BAR, COURSE, PAD, STEP } from './data.ts';
import type { Lesson } from './lessons.ts';
import { inBar, notesOf, placed, replace } from './score.ts';
import * as C from './store.ts';
import { chordOf, INV, inversion, move, nameOf, pc, rootName, tapAt } from './theory.ts';
import { useAt, useNaming } from './views.tsx';

/** 押した形をその場で短く鳴らす。再生中は、曲の中で聴けるので鳴らさない */
export function ring(ref: string, pitches: number[]) { const r = C.run(); if (!r || audio.playing || !pitches.length) return; C.toOwn(); const id = 'own:' + r.refs[ref]; void audio.enable().then(() => { for (const p of pitches) audio.noteOn(id, p, 88); setTimeout(() => { for (const p of pitches) audio.noteOff(id, p); }, 700); }).catch(fail); }
const Seg = <T extends string | number>({ label, items, value, on }: { label: string; items: [T, string][]; value: T | null; on: (v: T) => void }) => { const t = useT(); return <div className="flex items-center gap-1 flex-wrap" role="group" aria-label={t(label)}><span className="lbl mr-1">{t(label)}</span>{items.map(([k, n]) => <button key={k} className={'btn ' + (value === k ? 'on' : '')} aria-pressed={value === k} onClick={() => on(k)}>{t(n)}</button>)}</div>; };
/** 小節を選ぶ。まとめて選ぶと、同じ操作を全部の小節に行う */
export function Bars({ n, sel, set, mark, one }: { one?: boolean; n: number; sel: number[]; set: (b: number[]) => void; mark?: (b: number) => ReactNode }) {
  const t = useT(), now = useAt(k => audio.playing ? Math.floor(k / BAR) : -1), all = sel.length === n; if (n === 1) return null;
  return <div className="flex items-stretch gap-1 flex-wrap" role="group" aria-label={t('編集する小節')}>{Array.from({ length: n }, (_, b) => <button key={b} className={`btn !h-auto min-h-6 min-w-9 ${sel.includes(b) ? 'on' : ''} ${now === b ? '!border-warn' : ''}`} aria-pressed={sel.includes(b)} aria-label={t('{b}小節目', { b: b + 1 })} onClick={() => set([b])}><span className="num">{b + 1}</span>{mark?.(b)}</button>)}{!one && <button className={'btn !h-auto min-h-6 ' + (all ? 'on' : '')} aria-pressed={all} onClick={() => set(all ? [0] : Array.from({ length: n }, (_, i) => i))}>{t('{n}小節まとめて', { n })}</button>}</div>;
}
const useDoc = () => useProject(s => s.doc)!;

// ---- 01 タップ ----
let taps: { i: number; ok: boolean }[] = [];
const WINDOW = 130;
/** 拍に合わせたタップ。1から4まで続けて合うと、その速さで「できた」と記録する */
export function tap(): { beat: number; ms: number; run: number } | null {
  const a = C.useCourse.getState().aud; if (!audio.playing || !a) return null; const bpm = a.doc.tempo_map[0].bpm, x = tapAt(audio.tick(), bpm), n = Math.round(a.doc.loop.end / 960), i = x.index % n, ok = Math.abs(x.ms) <= WINDOW, p = taps.at(-1);
  if (!ok) taps = []; else if (p && i === (p.i + 1) % n) taps.push({ i, ok }); else taps = [{ i, ok }];
  let run = 0; const k = taps.map(q => q.i % 4 + 1); if (k.length >= 4 && k.slice(-4).join() === '1,2,3,4') { run = 4; C.setVar('tapOk', true); if (bpm <= 85) C.setVar('tapSlow', Math.round(bpm)); C.latch(); } else run = k.lastIndexOf(1) < 0 ? 0 : k.length - k.lastIndexOf(1);
  return { beat: x.beat, ms: x.ms, run };
}
export const tapped = new Set<(r: ReturnType<typeof tap>) => void>();
export const hitTap = () => { const r = tap(); tapped.forEach(f => f(r)); };
function TapPad() {
  const t = useT(), d = useDoc(), [r, set] = useState<ReturnType<typeof tap>>(null), [no, setNo] = useState(false), beat = useAt(k => audio.playing ? Math.floor(k / 960) % 4 + 1 : 0); useState(() => { taps = []; });
  const f = (x: ReturnType<typeof tap>) => { setNo(!x); set(x); }; tapped.clear(); tapped.add(f);
  return <div className="flex gap-4 items-center flex-wrap"><button className="w-44 h-28 rounded-lg bg-sel border-2 border-accent text-[18px] font-bold active:scale-95" data-testid="course-tap" onPointerDown={e => { e.preventDefault(); hitTap(); }} onKeyDown={e => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); hitTap(); } }}>{t('タップ')}<br /><span className="num text-[24px]">{beat || '–'}</span></button>
    <div className="flex flex-col gap-2 min-w-52"><p role="status" className="min-h-10 text-[13px]" data-testid="course-tap-result">{no ? t('まず再生を押しましょう。音に合わせてタップします。') : !r ? t('Tキーでもタップできます。') : <><b>{t('{n}拍目', { n: r.beat })}</b> {Math.abs(r.ms) > WINDOW ? t(r.ms < 0 ? '早すぎました' : '遅すぎました') : t(Math.abs(r.ms) < 45 ? 'ぴったり' : r.ms < 0 ? '少し早い' : '少し遅い')}<br /><span className="lbl">{t('1から続けて {n} / 4', { n: r.run })}</span></>}</p>
      <label className="flex items-center gap-2">{t('曲のテンポ')}<Num value={d.tempo_map[0].bpm} min={40} max={160} digits={0} unit="BPM" label={t('曲のテンポ')} data-testid="course-bpm" onChange={bpm => void C.act(TASK.tempo(C.ctx(), bpm))} /></label><div className="flex gap-1">{[60, 70, 96].map(b => <button key={b} className={'btn ' + (d.tempo_map[0].bpm === b ? 'on' : '')} onClick={() => void C.act(TASK.tempo(C.ctx(), b))}>{b} BPM</button>)}</div></div></div>;
}

// ---- ドラムのマス ----
const ROWS: [number, string][] = [[PAD.crash, 'クラッシュ'], [PAD.tomH, '高いタム'], [PAD.tomM, '中のタム'], [PAD.tomL, '低いタム'], [PAD.open, '開いたハット'], [PAD.hat, '閉じたハット'], [PAD.snare, 'スネア'], [PAD.kick, 'キック']];
export const vel = (p: number, soft: boolean) => soft ? 46 : p === PAD.hat ? 84 : p === PAD.kick ? 110 : 104;
/** 丸=鳴らす(小さい丸は弱い)、点=休み。readOnlyは見本の表示 */
export function Grid({ notes, bar, div = 8, more, on }: { notes: Note[]; bar: number; div?: number; more?: boolean; on?: (pitch: number, step: number) => void }) {
  const t = useT(), now = useAt(k => audio.playing && Math.floor(k / BAR) === bar ? Math.floor(k % BAR / (BAR / div)) : -1), rows = more ? ROWS : ROWS.slice(-3), u = BAR / div, name = (i: number) => div === 8 ? STEPS[i] : i % 4 === 0 ? String(i / 4 + 1) : i % 4 === 2 ? '裏' : '', full = (i: number) => div === 8 ? STEPS[i] : `${Math.floor(i / 4) + 1}拍目の${i % 4 + 1}つ目`;
  return <div className="grid gap-[3px]" style={{ gridTemplateColumns: `84px repeat(${div}, minmax(0, 1fr))` }} role="grid" aria-label={t('ドラムのマス')} data-testid="course-grid"><span />{Array.from({ length: div }, (_, i) => <span key={i} className={`text-center num ${now === i ? 'text-warn font-bold' : i % (div / 4) ? 'text-dim' : ''}`}>{now === i ? '▼' : ''}{t(name(i))}</span>)}
    {rows.map(([p, n]) => [<span key={p} className="self-center truncate">{t(n)}</span>, ...Array.from({ length: div }, (_, i) => { const x = notes.find(q => q.pitch === p && Math.abs(q.start - bar * BAR - i * u) < u / 2), s = x ? x.velocity < 60 ? '弱く鳴らす' : '鳴らす' : '休み'; return <button key={p + '-' + i} disabled={!on} data-pad={p} data-step={i} aria-pressed={!!x} aria-label={`${t(n)} ${full(i)} ${t(s)}`} className={`${more ? 'h-6' : 'h-9'} rounded-[3px] border !opacity-100 ${x ? 'bg-warn/25 border-warn' : i % (div / 4) ? 'bg-app border-grid' : 'bg-line border-grid'} ${now === i ? 'outline outline-1 outline-white' : ''}`} onClick={() => on?.(p, i)}>{x ? <span className="inline-block rounded-full bg-warn align-middle" style={{ width: x.velocity < 60 ? 7 : 13, height: x.velocity < 60 ? 7 : 13 }} /> : <span className="text-dim">・</span>}</button>; })])}</div>;
}
function DrumTool({ n, late, sel, set }: { n: number; late: boolean; sel: number[]; set: (b: number[]) => void }) {
  const t = useT(), d = useDoc(), r = C.useCourse(() => C.run())!, [soft, setSoft] = useState(false), [div, setDiv] = useState(8), ns = notesOf(d, r.refs.drums), g = r.carry.groove;
  const press = (p: number, s: number) => { const off = steps(ns, p, sel[0]).includes(s * 8 / div); if (!off && !audio.playing) { const id = 'own:' + r.refs.drums; void audio.enable().then(() => audio.noteOn(id, p, vel(p, soft))).catch(fail); setTimeout(() => audio.noteOff(id, p), 300); } void C.act(toggleStep(d, r.refs, p, s, sel, vel(p, soft), div)); };
  return <div className="flex flex-col gap-2"><Bars n={n} sel={sel} set={set} /><Grid notes={ns} bar={sel[0]} div={div} more={late} on={press} />
    <div className="flex gap-x-4 gap-y-1 flex-wrap"><Seg label="置く音の強さ" items={[['n', '強い'], ['s', '弱い']]} value={soft ? 's' : 'n'} on={v => setSoft(v === 's')} />{late && <Seg label="マスの細かさ" items={[[8, '8'], [16, '16']]} value={div} on={setDiv} />}{!!g?.length && <button className="btn" onClick={() => void C.act({ cmds: replace(d, r.refs, 'drums', 0, n, tile(g, n)), label: '自分のリズムを並べる' })}>{t('自分のリズムを並べる')}</button>}</div>
    <p className="lbl">{t(soft ? '「弱い」のまま鳴っているマスを押すと、強さだけが変わります。同じ強さのマスを押すと消えます。' : 'マスを押すと置き、もう一度押すと消えます。')}</p></div>;
}

// ---- 04 三和音 ----
function TriadTool() {
  const t = useT(), d = useDoc(), r = C.useCourse(() => C.run())!, nm = useNaming(), ns = inBar(placed(d, r.refs.chords), 0).sort((a, b) => a.pitch - b.pitch), h = chordOf(ns.map(n => n.pitch));
  const go = (i: number, by: number) => { const n = ns[i], p = n.pitch + by; void C.act({ cmds: [cmd('update_notes', { clip_id: n.clip, notes: [{ id: n.id, pitch: p }] })], label: `${nameOf(n.pitch)}を${nameOf(p)}へ` }); ring('chords', ns.map((x, j) => j === i ? p : x.pitch)); };
  return <div className="flex gap-3 items-center flex-wrap" data-testid="course-triad">{ns.map((n, i) => <div key={n.id} className="flex flex-col items-center gap-1 rounded border border-grid bg-line p-2 w-24"><span className="lbl">{t(['下の音', '真ん中', '上の音'][i] ?? '')}</span><button className="btn w-full" aria-label={t('{n}を半音上げる', { n: nameOf(n.pitch, nm) })} disabled={n.pitch >= 84 || ns.some(x => x.pitch === n.pitch + 1)} onClick={() => go(i, 1)}>▲ {t('半音')}</button><b className="text-[18px]">{nameOf(n.pitch, nm)}</b><button className="btn w-full" aria-label={t('{n}を半音下げる', { n: nameOf(n.pitch, nm) })} disabled={n.pitch <= 48 || ns.some(x => x.pitch === n.pitch - 1)} onClick={() => go(i, -1)}>▼ {t('半音')}</button></div>)}
    <div className="flex flex-col gap-1.5"><p>{t('いまの響き')} <b className="text-[16px]" data-testid="course-chord">{h?.name ?? t('この講座で名前を扱わない響き')}</b></p><div className="flex gap-1"><button className="btn" onClick={() => ring('chords', ns.map(n => n.pitch))}>{t('同時に鳴らす')}</button><button className="btn" onClick={() => ns.forEach((n, i) => setTimeout(() => ring('chords', [n.pitch]), i * 450))}>{t('1音ずつ鳴らす')}</button></div></div></div>;
}

// ---- 05 コード進行、06 転回形 ----
function useChords() { const d = useDoc(), r = C.useCourse(() => C.run())!; return { d, r, got: chordsIn(notesOf(d, r.refs.chords)) }; }
const chordMark = (got: number[][]) => (b: number) => <b className="ml-1">{(h => h ? h.name : got[b].length ? '?' : '–')(chordOf(got[b]))}</b>;
function ChordTool({ sel, set }: { sel: number[]; set: (b: number[]) => void }) {
  const t = useT(), { d, r, got } = useChords(), b = sel[0];
  return <div className="flex flex-col gap-2"><Bars one n={4} sel={sel} set={set} mark={chordMark(got)} /><p>{t('{b}小節目に置くコード', { b: b + 1 })}</p><div className="grid grid-cols-2 xl:grid-cols-4 gap-2">{Object.entries(COURSE.chords).map(([n, c]) => <button key={n} data-testid={'course-chord-' + n} className={`text-left rounded border p-2 hover:border-accent ${got[b].length && rootName(chordOf(got[b]) ?? { name: '' } as any) === n ? 'border-accent bg-sel/25' : 'border-grid bg-line'}`} onClick={() => { ring('chords', c.basic); void C.act(setChord(d, r.refs, b, c.basic), `${b + 1}小節目を${n}に`); if (b < 3) set([b + 1]); }}><b className="text-[16px]">{n}</b> <span>{c.basic.map(p => nameOf(p)).join('・')}</span><br /><span className="lbl">{t(c.role)}</span></button>)}</div>
    <button className="btn self-start" disabled={!got[b].length} onClick={() => void C.act(setChord(d, r.refs, b, []))}>{t('この小節を空にする')}</button></div>;
}
/** 同じコードの置き方。前の小節から近い高さを選ぶ */
export function voicing(name: string, inv: number, prev: number[]): number[] {
  const tones = COURSE.chords[name].tones; if (!inv) return COURSE.chords[name].basic; const all: number[][] = [];
  for (let lo = 53; lo <= 72; lo++) if (pc(lo) === tones[inv]) { const v = [lo]; for (let k = 1; k < 3; k++) { let p = v[k - 1] + 1; while (pc(p) !== tones[(inv + k) % 3]) p++; v.push(p); } all.push(v); } return all.sort((a, b) => move(prev, a) - move(prev, b))[0];
}
function VoicingTool({ sel, set }: { sel: number[]; set: (b: number[]) => void }) {
  const t = useT(), { d, r, got } = useChords(), nm = useNaming(), b = sel[0], h = chordOf(got[b]), n = h ? rootName(h) : '', prev = b ? got[b - 1] : got[b], known = !!COURSE.chords[n], common = b && h ? [...new Set(prev.filter(p => got[b].includes(p)))] : [];
  return <div className="flex flex-col gap-2"><Bars one n={4} sel={sel} set={set} mark={chordMark(got)} />{!known ? <p className="text-warn">{t('この小節にはC・F・G・Amのどれかを置くと、置き方を選べます。')}</p> : <><div className="flex gap-2 flex-wrap">{INV.map((x, i) => { const v = voicing(n, i, prev), on = inversion(got[b]) === i; return <button key={x} aria-pressed={on} className={`text-left rounded border p-2 hover:border-accent ${on ? 'border-accent bg-sel/25' : 'border-grid bg-line'}`} onClick={() => { ring('chords', v); void C.act(setChord(d, r.refs, b, v), `${b + 1}小節目を${x}に`); }}><b>{t(x)}</b><br /><span className="text-play">▲</span>{v.map(p => nameOf(p, nm)).join('・')}</button>; })}</div>
    <p role="status">{h && <>{h.name}: {t('根音')} <b>{nameOf(h.root)}</b>、<span className="text-play">▲</span>{t('実際の最低音')} <b>{nameOf(h.low, nm)}</b>。{b > 0 && prev.length > 0 && t('前のコードから合計{n}半音の移動。', { n: move(prev, got[b]) })}{common.length > 0 && t('残した音: {n}', { n: common.map(p => nameOf(p, nm)).join('・') })}</>}</p></>}</div>;
}

// ---- 07〜 ベースとリフ ----
const LENS: [number, string][] = [[240, 'とても短い'], [480, '短い'], [1440, '長め'], [0, '次の音まで']];
function BassTool({ of, n, low, sel, set }: { of: 'bass' | 'riff'; n: number; low: boolean; sel: number[]; set: (b: number[]) => void }) {
  const t = useT(), d = useDoc(), r = C.useCourse(() => C.run())!, nm = useNaming(), riff = of === 'riff', [pick, setPick] = useState<Pick>(low && !riff ? 'low' : 'root'), [len, setLen] = useState(riff ? 480 : 1440), c = C.ctx(), ns = notesOf(d, r.refs[of]), b = sel[0], now = useAt(k => audio.playing && Math.floor(k / BAR) === b ? Math.floor(k % BAR / STEP) : -1), h = base(c, b), p = pitchFor(c, of, b, pick);
  const kinds: [Pick, string][] = riff ? [['root', '根音＋5度'], ['octave', '1オクターブ上']] : [['root', '根音'], ['fifth', '5度'], ['octave', 'オクターブ'], ...(low ? [['low', '最低音'] as [Pick, string]] : [])];
  return <div className="flex flex-col gap-2"><Bars n={n} sel={sel} set={set} /><Seg label="置く音" items={kinds} value={pick} on={setPick} />
    <div className="grid grid-cols-8 gap-[3px]" role="grid" aria-label={t(riff ? 'リフのマス' : 'ベースのマス')} data-testid={'course-' + of}>{STEPS.map((s, i) => <span key={s} className={`text-center num ${now === i ? 'text-warn font-bold' : i % 2 ? 'text-dim' : ''}`}>{now === i ? '▼' : ''}{s}</span>)}{STEPS.map((s, i) => { const at = b * BAR + i * STEP, x = ns.find(q => Math.abs(q.start - at) < STEP / 2), hold = !x && ns.some(q => q.start < at && q.start + q.duration > at + 60), name = x ? nameOf(x.pitch, nm) : hold ? '伸ばす' : '休み'; return <button key={s} data-step={i} aria-pressed={!!x} disabled={p === null} aria-label={`${s} ${t(name)}`} className={`h-10 rounded-[3px] border ${x ? 'bg-accent/25 border-accent font-bold' : hold ? 'bg-accent/10 border-grid text-dim' : 'bg-line border-grid text-dim'}`} onClick={() => { const off = x?.pitch === p; if (!off && p !== null) ring(of, riff ? [p, p + 7] : [p]); void C.act(toggleBass(c, of, i, sel, pick, len)); }}>{x ? name : hold ? '―' : '・'}</button>; })}</div>
    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap"><Seg label="いまある音の長さ" items={LENS} value={len} on={v => { setLen(v); void C.act(setLength(d, r.refs, of, sel, v)); }} /></div>
    <p className="lbl" role="status">{p === null || !h ? t('この小節のコードが分からないため、音を選べません。先にコードを確かめましょう。') : <>{t('{b}小節目', { b: b + 1 })}: {t('根音')} {nameOf(h.root)}、{t('実際の最低音')} {nameOf(h.low)}。{t('いま置く音は {n}', { n: nameOf(p, { ...nm, octave: true }) })}</>}</p></div>;
}

// ---- 修了後 ----
const setParam = (ref: string, key: string, v: number) => C.act({ cmds: [cmd('set_instrument_params', { track_id: C.run()!.refs[ref], params: { [key]: v } })], label: key === 'ducking' ? `ダッキング量 ${v.toFixed(2)}` : `歪み ${v.toFixed(0)} dB` });
function ParamKnob({ of, k, label }: { of: string; k: string; label: string }) { const t = useT(), d = useDoc(), r = C.useCourse(() => C.run())!, i = d.tracks[r.refs[of]]?.instrument, def = i?.type === 'pack' ? packs[i.instrument_id]?.params?.[k] : null; return def ? <div className="flex items-center gap-3" data-testid={'course-param-' + k}><Knob def={def} value={Number(param({ doc: d, refs: r.refs }, of, k))} onChange={v => void setParam(of, k, v)} size={48} label={t(label)} /><b>{t(label)}</b></div> : <p className="text-warn">{t('この音源には、このつまみがありません。')}</p>; }
function HyperTool() { const t = useT(), d = useDoc(), r = C.useCourse(() => C.run())!, on = notesOf(d, r.refs.glitch).length > 0; return <div className="flex gap-6 items-center flex-wrap"><button className="btn" aria-pressed={on} onClick={() => void C.act({ cmds: replace(d, r.refs, 'glitch', 0, 8, on ? [] : COURSE.parts.h_glitch.notes), label: on ? '合いの手を外す' : '合いの手を入れる' })}>{t(on ? '合いの手を外す' : '合いの手を入れる')}</button><ParamKnob of="crunch" k="drive_db" label="歪み" /></div>; }

function Arrange({ lesson, sel, set }: { lesson: Lesson; sel: number[]; set: (b: number[]) => void }) {
  const t = useT(), r = C.useCourse(() => C.run())!, [tab, setTab] = useState<'drums' | 'bass' | 'riff'>('drums'), late = lesson.id !== '10';
  return <div className="flex flex-col gap-2"><div role="tablist" className="flex border-b border-grid">{([['drums', 'ドラム'], ['bass', 'ベース'], ...(r.refs.riff ? [['riff', 'リフ']] : [])] as [typeof tab, string][]).map(([k, n]) => <button key={k} role="tab" aria-selected={tab === k} className={'tab ' + (tab === k ? 'on' : '')} onClick={() => setTab(k)}>{t(n)}</button>)}</div>{tab === 'drums' ? <DrumTool n={8} late={late} sel={sel} set={set} /> : <BassTool key={tab} of={tab} n={8} low sel={sel} set={set} />}</div>;
}
/** 第11回: 2通りの盛り上げ方を作って残す */
export function Slots() { const t = useT(), r = C.useCourse(() => C.run())!; return <div className="flex gap-2 flex-wrap">{([['more', '「パートを増やす」版を作る'], ['drop', '「直前に減らす」版を作る']] as const).map(([k, n]) => <button key={k} className="btn" onClick={() => C.makeSlot(k)}>{r.slots[k] ? '✓ ' : ''}{t(n)}</button>)}</div>; }
/** 第12回: 説明、終止部、保存、書き出し */
export function Finish() {
  const t = useT(), d = useDoc(), r = C.useCourse(() => C.run())!, busy = C.useCourse(s => s.busy), [text, setText] = useState<string>(r.vars.comment ?? ''), [name, setName] = useState('バッハのロックアレンジ'), end = C.hasEnding(d);
  return <div className="flex flex-col gap-2 rounded border border-grid p-2"><label className="flex flex-col gap-1">{t('お手本から変えた所を、一言で')}<textarea rows={2} maxLength={200} value={text} data-testid="course-comment" onChange={e => setText(e.target.value)} onBlur={() => { C.setVar('comment', text); C.latch(); }} /></label>
    <Seg label="曲の終わり" items={[['loop', 'ループ用(8小節)'], ['end', '終止部を付ける(9小節)']]} value={end ? 'end' : 'loop'} on={v => void C.setEnding(v === 'end')} /><p className="lbl">{t('終止部は、この講座のために作った終わり方です。原曲の続きではありません。')}</p>
    <div className="flex gap-1 flex-wrap"><input aria-label={t('保存する曲の名前')} className="flex-1 min-w-40" value={name} maxLength={80} onChange={e => setName(e.target.value)} /><button className="btn primary" disabled={!!busy} onClick={() => void C.saveOwn(name)}>{t('自分の曲として保存')}</button><button className="btn primary" disabled={!!busy} onClick={() => void C.exportWav()}>{t('WAVを書き出す')}</button></div>
    {r.vars.wav && <p className="lbl select-text">{t('書き出したファイル')}: <a className="text-accent underline" href={r.vars.wav.url} download={r.vars.wav.filename}>{r.vars.wav.filename}</a></p>}</div>;
}
export function Editor({ lesson }: { lesson: Lesson }) {
  const r = C.useCourse(() => C.run())!, n = Math.min(8, COURSE.lessons[lesson.id].bars), [sel, set] = useState<number[]>([lesson.editor === 'voicing' ? 1 : 0]), p = { sel, set };
  switch (lesson.editor) { case 'tap': return <TapPad />; case 'grid': return <DrumTool n={n} late={false} {...p} />; case 'keys': return <TriadTool />; case 'chords': return <ChordTool {...p} />; case 'voicing': return <VoicingTool {...p} />; case 'bass': return <BassTool of="bass" n={n} low={!!r.refs.piano} {...p} />; case 'arrange': return <Arrange lesson={lesson} {...p} />; case 'duck': return <ParamKnob of="saw" k="ducking" label="ダッキング量" />; default: return <HyperTool />; }
}
