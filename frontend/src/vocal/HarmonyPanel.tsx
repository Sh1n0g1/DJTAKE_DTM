import type { Params } from '@engine';
import { useState } from 'react';
import { useT } from '../i18n.ts';
import { cmd, exec, useProject } from '../stores/project.ts';
import { setUI, toast } from '../stores/ui.ts';
import { addFx, FxSection } from './FxSection.tsx';
import { addDouble, addVoice, findFx, voicesOf, type Interval } from './knobs.ts';
import { Box } from './RecordPanel.tsx';
import type { Target } from './store.ts';

const QUICK: [Interval, string][] = [['third_up', '3度上'], ['third_down', '3度下'], ['fifth_up', '5度上'], ['fifth_down', '5度下'], ['octave_up', 'オクターブ上'], ['octave_down', 'オクターブ下'], ['unison', '同じ高さ'], ['midi', 'MIDIの音']];
export function HarmonyPanel({ x }: { x: Target }) {
  const t = useT(), f = findFx(x.effects, 'harmony'), d = useProject(s => s.doc)!, [busy, setBusy] = useState(false), full = !!f && !addVoice(f[1].params, 'unison'), voices = f ? voicesOf(f[1].params) : [], clips = Object.values(d.clips).filter(c => c.track_id === x.trackId && c.type === 'audio' && !c.muted).length, only = x.at.startsWith('clip:') ? { clip_ids: [x.clipId!] } : {};
  const twin = addDouble(f?.[1].params ?? {}, !f);
  const add = (i: Interval) => { const p = addVoice(f?.[1].params ?? {}, i, !f); if (p) void addFx(x, 'harmony', p); };
  const make = async (c: ReturnType<typeof cmd>[], label: string) => { if (busy) return; setBusy(true); try { const r = await exec(c, label); if (!r) return; const q = r.results[0]; setUI({ trackId: x.trackId, trackIds: [], clipIds: [] }); toast(t('{n}本のトラックを作りました。音量やパンを別々に変えられます', { n: q.track_ids.length }), 'ok'); } finally { setBusy(false); } };
  const noMidi = voices.some(v => v.interval === 'midi' && !v.midi_track_id), why = !clips ? t('先に歌を録音するか、オーディオクリップを置きましょう') : !voices.length ? t('先に、上のボタンで声を足しましょう') : noMidi ? t('「音程を取るトラック」を選びましょう') : undefined;
  return <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(260px,1fr))] items-start">
    <FxSection x={x} type="harmony" tour="vocal-harmony" title={t('ハモリとダブリング')} note={t('1つの声から、最大4つの声を作ります。3度や5度は、曲のキーとスケールに合う高さになります。')}>
      <div className="flex flex-wrap gap-1" role="group" aria-label={t('声を足す')}>{QUICK.map(([i, n]) => <button key={i} className="btn" disabled={full} title={full ? t('4つの声を全部使っています。どれかをオフにしましょう') : t('声を1つ足します')} data-tour={'vocal-harmony-' + i} onClick={() => add(i)}>＋ {t(n)}</button>)}
        <button className="btn" data-tour="vocal-double" disabled={!twin} title={twin ? t('同じ高さの声を、左右に少しずらして重ねます') : t('空いている声が2つ必要です。どれかをオフにしましょう')} onClick={() => twin && void addFx(x, 'harmony', twin as Params)}>{t('ダブリング')}</button></div>
    </FxSection>
    <Box title={t('別のトラックにする')} tour="vocal-harmony-tracks" note={t('声ごとに独立したオーディオトラックを作ります。1本ずつ音量や加工を変えたい時に使います。')}>
      <button className="btn" disabled={busy || !!why} title={why} onClick={() => void make([cmd('create_harmony', { track_id: x.trackId, voices, group: voices.length > 1, ...only }), ...(f ? [cmd('update_effect', { effect_id: f[0], bypass: true })] : [])], t('ハモリを別のトラックにする'))}>{t('いまのハモリを別のトラックにする')}</button>
      {why && <p className="lbl !whitespace-normal leading-4">{why}</p>}{f && !why && <p className="lbl !whitespace-normal leading-4">{t('二重に鳴らないよう、このトラックのハモリはバイパスにします。')}</p>}
      <button className="btn" disabled={busy || !clips} title={clips ? undefined : t('先に歌を録音するか、オーディオクリップを置きましょう')} onClick={() => void make([cmd('create_double', { track_id: x.trackId, ...only })], t('ダブリングを別のトラックで作る'))}>{t('左右のダブリングをトラックで作る')}</button>
    </Box>
  </div>;
}
