import { isBlack, noteName } from '@engine';
import { useEffect, useMemo, useRef, useState } from 'react';
import { audio } from '../audio/engine.ts';
import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
import { useUI } from '../stores/ui.ts';
import './en.ts';
import { padsOf } from './pads.ts';
import { allNotesOff, playable, press, release, setTyping, setVelocity, shiftOctave, usePlay } from './play.ts';
import { KEY_OFFSET, PAD_KEYS } from './util.ts';
import { HelpButton } from '../tutorial/HelpButton.tsx';
import { Spinner } from '../components/Spinner.tsx';

const capOf = (code: string) => ({ Comma: ',', Period: '.', Slash: '/', Semicolon: ';' } as Record<string, string>)[code] ?? code.replace(/^(Key|Digit)/, '');
const editing = (e: KeyboardEvent) => { const t = e.target as HTMLElement; return t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button)$/.test((t as HTMLInputElement).type)); };

/** PCキーボード演奏。スライサーやダイアログを開いている間は効かない */
function useTyping(notes: number[] | null) {
  const ref = useRef(notes); ref.current = notes;
  useEffect(() => {
    const dn = (e: KeyboardEvent) => {
      const s = usePlay.getState(), u = useUI.getState(); if (!s.typing || u.slicerSession || u.dialog || e.ctrlKey || e.metaKey || e.altKey || editing(e)) return;
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') { if (!e.repeat) { allNotesOff('pc'); shiftOctave(e.code === 'BracketLeft' ? -1 : 1); } e.preventDefault(); return; }
      const p = ref.current, n = p ? p[PAD_KEYS.indexOf(e.code)] : KEY_OFFSET[e.code] === undefined ? undefined : (s.octave + 1) * 12 + KEY_OFFSET[e.code];
      if (n === undefined || e.shiftKey) return; e.preventDefault(); if (!e.repeat) press('pc:' + e.code, n);
    };
    const up = (e: KeyboardEvent) => release('pc:' + e.code), off = () => allNotesOff(), vis = () => { if (document.hidden) allNotesOff(); };
    addEventListener('keydown', dn); addEventListener('keyup', up); addEventListener('blur', off); document.addEventListener('visibilitychange', vis);
    return () => { removeEventListener('keydown', dn); removeEventListener('keyup', up); removeEventListener('blur', off); document.removeEventListener('visibilitychange', vis); off(); };
  }, []);
}
/** 押したまま滑らせると音が移る */
function glide(e: React.PointerEvent) {
  if (e.button) return; const src = `ptr:${e.pointerId}`; let last = -1;
  const at = (v: { clientX: number; clientY: number }) => {
    const el = (document.elementFromPoint(v.clientX, v.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-key]'), n = el ? +el.dataset.key! : -1; if (n === last) return; last = n;
    if (n < 0) return release(src); const r = el!.getBoundingClientRect(); press(src, n, el!.dataset.flat ? undefined : usePlay.getState().velocity * Math.min(1, .45 + .7 * (v.clientY - r.top) / r.height)); // 鍵盤の下を押すほど強い
  };
  const mv = (v: PointerEvent) => { if (v.pointerId === e.pointerId) at(v); }, up = (v: PointerEvent) => { if (v.pointerId !== e.pointerId) return; release(src); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
  (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up); at(e);
}
export function Keyboard() {
  const t = useT(), { down, octave, velocity, typing } = usePlay(), doc = useProject(s => s.doc)!, { trackId, zoneId, doremi, flat, lang } = useUI();
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(900), [busy, setBusy] = useState(audio.loading);
  useEffect(() => { const o = new ResizeObserver(e => setW(e[0].contentRect.width)); o.observe(box.current!); const f = audio.on('assets', () => setBusy(audio.loading)); return () => { o.disconnect(); f(); }; }, []);
  const tr = trackId ? doc.tracks[trackId] : undefined, ok = !!playable(), pads = useMemo(() => padsOf(doc, trackId, lang === 'ja'), [doc, trackId, lang]);
  useTyping(pads?.map(p => p.note) ?? null);
  const s = tr?.type === 'sampler' && tr.sampler_id ? doc.samplers[tr.sampler_id] : null, zones = useMemo(() => s ? Object.entries(s.zones) : [], [s]);
  const roots = new Set(zones.filter(([i]) => i === zoneId || !zones.some(z => z[0] === zoneId)).map(([, z]) => z.root_note));
  const covered = (n: number) => !zones.length || zones.some(([, z]) => n >= z.key_low && n <= z.key_high);
  const octs = Math.max(2, Math.min(9, Math.floor(w / (7 * 23)))), from = Math.max(0, Math.min((octave + 1 - Math.floor((octs - 2) / 2)) * 12, 132 - octs * 12)), keys = Array.from({ length: octs * 12 }, (_, i) => from + i).filter(n => n < 128), whites = keys.filter(n => !isBlack(n)), kw = 100 / whites.length;
  const caps = new Map(typing ? Object.entries(KEY_OFFSET).map(([c, o]) => [(octave + 1) * 12 + o, capOf(c)]) : []), name = (n: number) => noteName(n, { doremi, flat });
  return <div className="shrink-0 h-[68px] bg-bar border-t border-line flex" data-testid="keyboard" onContextMenu={e => e.preventDefault()}>
    <div className="w-[252px] shrink-0 px-2 py-1 flex flex-col justify-between">
      <div className="flex items-center gap-1"><button className={'btn ' + (typing ? 'on' : '')} data-tour="kb:typing" aria-pressed={typing} title={t('PCキーボードで演奏する(Z〜/ と Q〜P、[ ] でオクターブ移動)')} onClick={() => setTyping(!typing)}>{t('演奏')} {typing ? 'ON' : 'OFF'}</button>
        {!pads && <><button className="btn" aria-label={t('オクターブを下げる')} onClick={() => shiftOctave(-1)}>−</button><span className="num w-7 text-center" data-testid="octave">C{octave}</span><button className="btn" aria-label={t('オクターブを上げる')} onClick={() => shiftOctave(1)}>＋</button></>}
        <button className="btn ml-auto" title={t('すべての音を止める')} onClick={() => { allNotesOff(); audio.panic(); }}>{t('消音')}</button><HelpButton panel="keyboard" /></div>
      <label className="flex items-center gap-2"><span className="lbl">{t('強さ')}</span><input type="range" min={1} max={127} value={velocity} data-tour="kb:velocity" aria-label={t('ベロシティ')} className="flex-1 min-w-0" onChange={e => setVelocity(+e.target.value)} /><span className="num w-6 text-right">{velocity}</span></label>
      {ok && !!busy && <Spinner size={12} />}<span className="lbl truncate">{!ok ? t('音源トラックを選ぶと演奏できます') : busy ? t('読み込み中… {n}', { n: busy }) : tr!.name}</span></div>
    <div ref={box} className={'flex-1 min-w-0 relative touch-none ' + (ok ? '' : 'opacity-40')} onPointerDown={glide}>
      {pads ? <div className="h-full p-1 grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(1, pads.length > 10 ? Math.ceil(pads.length / 2) : pads.length)},minmax(0,1fr))` }}>{pads.map((p, i) => <div key={p.id} data-key={p.note} data-flat="1" className={`rounded-[3px] border px-1 flex items-center justify-center gap-1 overflow-hidden cursor-pointer ${down[p.note] ? 'bg-accent text-app border-accent' : 'bg-panel border-grid'}`}>{typing && PAD_KEYS[i] && <span className="num text-[10px] opacity-70">{capOf(PAD_KEYS[i])}</span>}<span className="truncate">{p.name}</span></div>)}</div>
        : <>{whites.map((n, i) => <div key={n} data-key={n} title={name(n)} className="absolute top-0 bottom-0 border-r border-[#A387A4] flex flex-col justify-end items-center text-[9px] leading-tight text-[#3F223F] rounded-b-[2px] cursor-pointer" style={{ left: `${i * kw}%`, width: `${kw}%`, background: down[n] ? '#00FFE1' : roots.has(n) ? '#F0C876' : covered(n) ? '#EBF0F2' : '#BCA7BD' }}><b className="font-semibold">{caps.get(n)}</b><span>{n % 12 === 0 || doremi ? name(n) : ' '}</span></div>)}
          {keys.filter(isBlack).map(n => <div key={n} data-key={n} title={name(n)} className="absolute top-0 h-[60%] rounded-b-[2px] border border-[#1C0F1C] text-center text-[9px] pt-5 text-dim cursor-pointer" style={{ left: `${(whites.indexOf(n - 1) + 1) * kw - kw * .3}%`, width: `${kw * .6}%`, background: down[n] ? '#B000A4' : roots.has(n) ? '#A67C25' : covered(n) ? '#2A172A' : '#5D475D' }}>{caps.get(n)}</div>)}</>}
    </div></div>;
}
