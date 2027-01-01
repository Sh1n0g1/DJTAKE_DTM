import type { ParamDef } from '@engine';
import { Knob } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { KNOBS, knobValue } from './knobs.ts';
import { liveKnob, setKnob, type Target } from './store.ts';

const TIP: Record<string, string> = {
  tune: '音程を、曲のスケールにぴったり寄せます。上げるほど機械的になります', robot: 'シンセの音でしゃべる、ロボットの声を混ぜます', cute: '声を細く、明るくします。歌の高さは変わりません', deep: '声を太く、低くします。歌の高さは変わりません',
  distortion: '声をざらつかせ、割れた音にします', width: '左右に少しずらした声を重ねて広げます', reverb: '部屋やホールの響きを足します', delay: 'やまびこのように、声をくり返します',
};
/** 0〜100%のつまみ。動かしている間は曲を変えずに鳴らし、離した時に保存する */
export function KnobRow({ x, names = Object.keys(KNOBS) }: { x: Target; names?: string[] }) {
  const t = useT();
  return <div className="flex flex-wrap gap-x-1 gap-y-1.5">{names.map(n => { const k = KNOBS[n], v = knobValue(x.effects, n), def: ParamDef = { type: 'float', label: k.label, label_ja: k.label_ja, default: 0, min: 0, max: 100, unit: '%' }; return <div key={n} data-tour={'vocal-knob-' + n} title={t(TIP[n] ?? '')}><Knob def={def} size={44} value={v * 100} onLive={q => liveKnob(x, n, q / 100)} onChange={q => void setKnob(x, n, Math.round(q * 100) / 10000)} /></div>; })}</div>;
}
