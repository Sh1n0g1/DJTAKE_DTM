/** ピアノロールと鍵盤。根音・最低音・コード外の音を、色と文字(根・低・外)の両方で示す。選んだ小節だけに構成音を出す。 */
import { isBlack, type Note } from '@engine';
import { useEffect, useRef, useState } from 'react';
import { audio } from '../audio/engine.ts';
import type { Take } from '../course/audition.ts';
import { BAR, PAD, type Harmony } from '../course/data.ts';
import { beatOf, nameOf, pc, sounding, type Naming } from '../course/theory.ts';
import { useAt, useFrame } from '../course/views.tsx';
import { useT } from '../i18n.ts';
import { isGhost, partNotes } from './audition.ts';
import { COMPOSE } from './data.ts';
import * as C from './store.ts';
import { chordOf, degreeOf, harmonyIn } from './theory.ts';

export const useNames = (): Naming => { const o = C.useCompose(s => s.opts); return { doremi: o.doremi, octave: o.octave }; };
export const COLOR = { root: '#00FFE1', low: '#66BB6A', out: '#E8B04B' };
const SPEAK = { 根: '根音', 低: '最低音', 外: 'コードに無い音' } as Record<string, string>;
const pitched = (t?: Take) => t ? t.tracks.filter(x => x.ref && !['drums', 'ghost:drums'].includes(x.ref) && t.notes[x.ref]?.length) : [];
/** 選んだ小節に出すコード。表で押したコードを優先する */
export function useChord(take?: Take): { h: Harmony | null; pressed: boolean; ghost: boolean } { const { bar, chord } = C.useCompose(), c = chord ? COMPOSE.chords[chord] : null; return c ? { h: chordOf(c.basic), pressed: true, ghost: false } : { h: harmonyIn(partNotes(take, 'chords'), bar), pressed: false, ghost: !take?.notes.chords?.length }; }

export function Now({ take, bars }: { take?: Take; bars: number }) {
  const t = useT(), n = useNames(), s = useAt(beatOf), bar = C.useCompose(x => x.bar), { h, pressed, ghost } = useChord(take);
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-h-6" data-testid="compose-now"><span className="num whitespace-nowrap">{t('{b}小節目', { b: Math.min(s.bar, bars) })}</span><span className="flex gap-1" aria-label={t('いま{n}拍目', { n: s.beat })}>{[1, 2, 3, 4].map(i => <span key={i} className={`num w-6 h-6 grid place-items-center border ${i === 1 ? 'rounded-[3px]' : 'rounded-full'} ${s.beat === i ? 'bg-warn text-app border-warn font-bold' : 'border-grid text-dim'}`}>{i}</span>)}</span>
    <span className="whitespace-nowrap" data-testid="compose-chord">{pressed ? t('表のコード') : t('選んだ{b}小節目', { b: bar + 1 })}: {h ? <><b className="text-[14px]">{t('コード')} {h.name}</b>{degreeOf(h) && <span className="lbl"> ({degreeOf(h)})</span>}{ghost && <span className="text-warn"> {t('仮の伴奏')}</span>}</> : <span className="text-dim">{t('三和音ではないか、まだ空です')}</span>}</span>
    {h && <span className="whitespace-nowrap">{h.tones.map(p => <span key={p} className="mr-2">{nameOf(p, { ...n, octave: false })}{p === h.root && <b style={{ color: COLOR.root }}>({t('根音')})</b>}</span>)}{!pressed && <><span style={{ color: COLOR.low }}>{t('最低音')}</span> <b>{nameOf(h.low, n)}</b></>}</span>}</div>;
}

const LANES: [number[], string][] = [[[PAD.crash], 'クラッシュ'], [[PAD.tomH, PAD.tomM, PAD.tomL], 'タム'], [[PAD.open], '開ハット'], [[PAD.hat], 'ハット'], [[PAD.snare], 'スネア'], [[PAD.kick], 'キック']];
export function Roll({ take, bars, height = 190 }: { take?: Take; bars: number; height?: number }) {
  const t = useT(), nm = useNames(), bar = C.useCompose(s => s.bar), { h } = useChord(take), box = useRef<HTMLDivElement>(null), line = useRef<SVGLineElement>(null), [W, setW] = useState(600);
  useEffect(() => { const o = new ResizeObserver(e => setW(Math.max(200, e[0].contentRect.width))); o.observe(box.current!); return () => o.disconnect(); }, []);
  const L = 46, len = bars * BAR, x = (k: number) => L + k / len * (W - L - 4), ps = pitched(take), all = ps.flatMap(p => take!.notes[p.ref]), dg = !take?.notes.drums?.length, dr = partNotes(take, 'drums'), lanes = LANES.filter(([p]) => dr.some(n => p.includes(n.pitch))), dh = lanes.length * 11, top = 13;
  const lo = Math.min(59, ...all.map(n => n.pitch - 1)), hi = Math.max(77, ...all.map(n => n.pitch + 1)), H = height, ph = (H - dh - top - 5) / (hi - lo + 1), y = (p: number) => top + (hi - p) * ph;
  const on = new Set(useAt(k => audio.playing ? ps.flatMap(p => sounding(take!.notes[p.ref], k).map(n => `${p.ref}:${n.pitch}:${n.start}`)) : []));
  useFrame(k => { const e = line.current; if (e) { const v = String(x(Math.min(k, len))); e.setAttribute('x1', v); e.setAttribute('x2', v); } });
  const inSel = (n: Note) => n.start < (bar + 1) * BAR && n.start + n.duration > bar * BAR, low = Math.min(...all.filter(inSel).map(n => n.pitch)), rows = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  return <div ref={box} className="bg-app rounded border border-grid" data-testid="compose-roll"><svg width={W} height={H} role="img" aria-label={t('ピアノロール。横が時間、縦が音の高さ')} className="block cursor-pointer" onPointerDown={e => { const r = e.currentTarget.getBoundingClientRect(), k = Math.max(0, Math.min(len - 1, (e.clientX - r.left - L) / (W - L - 4) * len)); C.patch({ bar: Math.floor(k / BAR), chord: null }); audio.seek(k); }}>
    <rect x={x(bar * BAR)} y={0} width={x(BAR) - x(0)} height={H} fill="#fff" fillOpacity={.035} />
    {h && rows.filter(p => h.tones.includes(pc(p))).map(p => <rect key={p} data-band={bar} x={x(bar * BAR)} y={y(p)} width={x(BAR) - x(0)} height={Math.max(2, ph)} fill={pc(p) === h.root ? COLOR.root : '#fff'} fillOpacity={pc(p) === h.root ? .2 : .1} />)}
    {Array.from({ length: bars * 4 + 1 }, (_, i) => <line key={i} x1={x(i * 960)} x2={x(i * 960)} y1={top} y2={H} stroke={i % 4 ? '#321B33' : '#604961'} />)}{Array.from({ length: bars }, (_, b) => <text key={b} x={x(b * BAR) + 3} y={10} fontSize="10" fontWeight={b === bar ? 700 : 400} fill={b === bar ? '#EBF0F2' : '#B8A6BC'}>{b + 1}</text>)}
    {rows.filter(p => !isBlack(p) && (ph >= 9 || pc(p) === 0 || ph >= 5 && pc(p) === 7)).map(p => <text key={p} x={2} y={y(p) + ph / 2 + 3} fontSize={9} fill="#B8A6BC">{nameOf(p, { ...nm, octave: nm.octave || pc(p) === 0 })}</text>)}
    {ps.map(p => take!.notes[p.ref].filter(n => n.start < len).map((n, i) => { const g = isGhost(p.ref), sel = inSel(n), tag = !sel || !h ? '' : (pc(n.pitch) === h.root ? '根' : h.tones.includes(pc(n.pitch)) ? '' : '外') + (n.pitch === low ? '低' : ''), hot = on.has(`${p.ref}:${n.pitch}:${n.start}`), w = Math.max(3, x(Math.min(len, n.start + n.duration)) - x(n.start) - 1), col = tag.includes('外') ? COLOR.out : tag.includes('根') ? COLOR.root : tag.includes('低') ? COLOR.low : p.color;
      return <g key={p.ref + i} data-ghost={g || undefined}><rect x={x(n.start)} y={y(n.pitch)} width={w} height={Math.max(3, ph - 1)} rx={1.5} fill={p.color} fillOpacity={g ? .08 : .3 + n.velocity / 220} stroke={hot ? '#fff' : col} strokeWidth={hot ? 2 : 1} strokeDasharray={g ? '3 2' : undefined}><title>{`${p.name} ${nameOf(n.pitch, { ...nm, octave: true })}${[...tag].map(c => ' ' + SPEAK[c]).join('')}`}</title></rect>{tag && w > 11 * tag.length + 4 && <g className="pointer-events-none"><rect x={x(n.start) + 1} y={y(n.pitch) + ph / 2 - 6} width={10 * tag.length + 3} height={11} rx={2} fill="#1A0D1B" /><text x={x(n.start) + 2.5} y={y(n.pitch) + ph / 2 + 3} fontSize="10" fontWeight="700" fill={col}>{tag}</text></g>}</g>; }))}
    {lanes.map(([p, name], i) => { const yy = H - dh + i * 11; return <g key={name}><rect x={L} y={yy} width={W - L - 4} height={10} fill="#221223" /><text x={2} y={yy + 8} fontSize="8" fill="#B8A6BC">{t(name)}</text>{dr.filter(n => n.start < len && p.includes(n.pitch)).map((n, j) => <rect key={j} x={x(n.start)} y={yy + (n.velocity < 60 ? 3 : 1)} width={5} height={n.velocity < 60 ? 4 : 8} rx={1} fill={dg ? 'none' : '#E8B04B'} stroke="#E8B04B" strokeWidth={dg ? .8 : 0} />)}</g>; })}
    <line ref={line} x1={L} x2={L} y1={0} y2={H} stroke="#fff" strokeWidth={1.5} /></svg></div>;
}

/** 鍵盤。marks=候補の表示(ベース)、onPress=順に入力する時 */
export function Keys({ take, marks = {}, from = 33, to = 84, onPress }: { take?: Take; marks?: Record<number, string>; from?: number; to?: number; onPress?: (p: number) => void }) {
  const t = useT(), nm = useNames(), part = C.useCompose(s => s.part), chord = C.useCompose(s => s.chord), { h } = useChord(take), down = useRef<{ p: number; id: string } | null>(null), [held, setHeld] = useState(-1);
  const live = useAt(k => audio.playing ? [...new Set(pitched(take).flatMap(p => sounding(take!.notes[p.ref], k).map(n => n.pitch)))] : []), on = new Set(live), low = live.length ? Math.min(...live) : -1, basic = chord ? COMPOSE.chords[chord].basic : [];
  const up = () => { const d = down.current; if (d) audio.noteOff(d.id, d.p); down.current = null; setHeld(-1); }, press = (p: number) => { up(); const r = part === 'drums' ? 'melody' : part; if (!['own', 'after'].includes(C.useCompose.getState().take)) C.choose(C.dirty() ? 'after' : 'own'); const id = C.voice(r); down.current = { p, id }; setHeld(p); void audio.enable().then(() => { if (down.current?.p === p) audio.noteOn(id, p, 95); }); onPress?.(p); };
  const keys = Array.from({ length: to - from + 1 }, (_, i) => from + i), white = keys.filter(k => !isBlack(k)), kw = 100 / white.length;
  const face = (p: number, b: boolean) => { const tone = !!h?.tones.includes(pc(p)), lit = on.has(p) || held === p || basic.includes(p), tags = [marks[p], tone && pc(p) === h!.root ? '根' : '', p === low ? '低' : '', on.has(p) && h && !tone && !chord ? '外' : ''].filter(Boolean).join('·'), col = tags.includes('外') ? COLOR.out : tags.includes('低') ? COLOR.low : tone ? COLOR.root : '';
    return <button key={p} tabIndex={-1} data-pitch={p} data-on={lit || undefined} data-tone={tone || undefined} aria-label={`${t('単音')} ${nameOf(p, { doremi: nm.doremi, octave: true })}${tags ? ` (${[...tags].map(c => SPEAK[c]).filter(Boolean).join('、')})` : ''}`} onPointerDown={() => press(p)} onPointerUp={up} onPointerLeave={() => held === p && up()} className={`absolute top-0 flex flex-col justify-end items-center text-[9px] leading-[10px] pb-0.5 overflow-hidden ${b ? 'z-10 h-[58%] border border-[#1C0F1C] rounded-b-[2px] text-ink' : 'bottom-0 border-r border-[#A387A4] text-app'}`} style={{ left: b ? `${(white.indexOf(p - 1) + 1) * kw - kw * .32}%` : `${white.indexOf(p) * kw}%`, width: `${b ? kw * .64 : kw}%`, background: lit ? '#FF9AF6' : b ? '#2B162B' : '#EBF0F2', color: lit ? '#1A0D1B' : undefined, boxShadow: tone || marks[p] ? `inset 0 -5px 0 ${col || '#00A896'}` : undefined }}><b>{tags}</b>{(!b || lit) && (pc(p) === 0 || tone || lit) && <span className="mb-1">{nameOf(p, { ...nm, octave: nm.octave || pc(p) === 0 })}</span>}</button>; };
  return <div className="relative h-[84px] shrink-0 rounded overflow-hidden border border-grid touch-none" role="group" aria-label={t('鍵盤。押すと音が出ます')} data-testid="compose-keys">{white.map(p => face(p, false))}{keys.filter(isBlack).map(p => face(p, true))}</div>;
}
export const Legend = () => { const t = useT(); return <p className="lbl leading-4"><b style={{ color: COLOR.root }}>根</b> {t('根音')}　<b style={{ color: COLOR.low }}>低</b> {t('一番低い音')}　<b style={{ color: COLOR.out }}>外</b> {t('コードに無い音(間違いではありません)')}　<span className="border border-dashed border-dim px-1">{t('点線')}</span> {t('仮の伴奏。曲には入りません')}</p>; };
