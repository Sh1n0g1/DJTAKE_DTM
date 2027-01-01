/** 1種類のエフェクトだけを取り出した欄。無ければ、標準の場所に足すボタンを出す。 */
import { spec, type Params } from '@engine';
import type { ReactNode } from 'react';
import { EffectEditor, fxLabel } from '../editors/EffectRack.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec } from '../stores/project.ts';
import { findFx } from './knobs.ts';
import { Box } from './RecordPanel.tsx';
import type { Target } from './store.ts';

export const addFx = (x: Target, type: string, params: Params = {}) => exec(cmd('set_vocal_effect', { ...x.ref, type, params, bypass: false }), `${fxLabel(type)}を追加`);
export function FxSection({ x, type, title, note, quick, children, tour }: { x: Target; type: string; title: string; note: string; /** 押すだけの設定。[名前, 引数] */ quick?: [string, Params][]; children?: ReactNode; tour?: string }) {
  const t = useT(), f = findFx(x.effects, type), more = Object.values(x.effects).filter(e => e.type === type).length;
  return <Box title={title} note={note} tour={tour}>
    {quick && <div className="flex flex-wrap gap-1">{quick.map(([n, p]) => { const on = !!f && !f[1].bypass && Object.entries(p).every(([k, v]) => (f[1].params[k] ?? spec.effects[type].params[k].default) === v); return <button key={n} className={'btn ' + (on ? 'on' : '')} aria-pressed={on} onClick={() => void addFx(x, type, p)}>{t(n)}</button>; })}</div>}
    {children}
    {f ? <><div className="flex items-center gap-1"><button className={'btn ' + (f[1].bypass ? '' : 'on')} aria-pressed={!f[1].bypass} onClick={() => void exec(cmd('update_effect', { effect_id: f[0], bypass: !f[1].bypass }), 'エフェクトのバイパス')}>{f[1].bypass ? t('オフ(バイパス中)') : t('オン')}</button>{more > 1 && <span className="lbl">{t('同じ種類が{n}個あります。ここでは1つ目を直します', { n: more })}</span>}</div><EffectEditor trackId={x.at} id={f[0]} e={f[1]} /></>
      : <button className="btn self-start" onClick={() => void addFx(x, type)}>＋ {t('{n}を挿す', { n: fxLabel(type) })}</button>}
  </Box>;
}
