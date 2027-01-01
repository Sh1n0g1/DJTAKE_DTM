import { useT } from '../i18n.ts';
import { FxSection } from './FxSection.tsx';
import { KnobRow } from './KnobRow.tsx';
import type { Target } from './store.ts';

const COLS = 'grid gap-2 grid-cols-[repeat(auto-fit,minmax(260px,1fr))] items-start';
/** 音程補正 */
export function TunePanel({ x }: { x: Target }) {
  const t = useT();
  return <div className={COLS}><FxSection x={x} type="vocal_tune" tour="vocal-tune" title={t('音程の補正')} note={t('歌の音程を、選んだキーとスケールの音に寄せます。速度を0に近づけるほど、機械的な声になります。1音ずつ直したい時は「音程エディタ」を使います。')} quick={[
    ['自然に', { mode: 'natural', speed: 80, amount: .6, humanize: .8, vibrato: 1 }], ['しっかり', { mode: 'natural', speed: 30, amount: .9, humanize: .4, vibrato: 1 }], ['ケロケロ', { mode: 'hard', speed: 0, amount: 1, humanize: 0, vibrato: 0 }], ['1つの高さ', { mode: 'robot', speed: 0, amount: 1, humanize: 0, vibrato: 0 }]]} /></div>;
}
export function CharacterPanel({ x }: { x: Target }) {
  const t = useT();
  return <div className={COLS}>
    <FxSection x={x} type="voice" tour="vocal-character" title={t('声の高さと声質')} note={t('ピッチは歌の高さ、フォルマントは声の太さや年齢の印象です。フォルマントだけを動かすと、歌の高さは変わりません。')} quick={[
      ['元の声', { pitch: 0, fine: 0, formant: 0, formant_preserve: true }], ['かわいい', { pitch: 0, fine: 0, formant: 3, formant_preserve: true }], ['アニメ声', { pitch: 4, fine: 0, formant: 3, formant_preserve: true }], ['低く太い', { pitch: -5, fine: 0, formant: -4, formant_preserve: true }], ['早回し', { pitch: 12, fine: 0, formant: 0, formant_preserve: false }], ['怪物', { pitch: -12, fine: 0, formant: -8, formant_preserve: true }]]}><KnobRow x={x} names={['cute', 'deep']} /></FxSection>
    <FxSection x={x} type="vocoder" tour="vocal-vocoder" title={t('ロボットの声(ボコーダー)')} note={t('シンセの音を、声の形でしゃべらせます。「音程」をMIDIにすると、鍵盤やMIDIトラックの音で歌います。')}><KnobRow x={x} names={['robot']} /></FxSection>
    <FxSection x={x} type="vocal_dist" tour="vocal-distortion" title={t('声の歪み')} note={t('声をざらつかせたり、割れた音にしたりします。')}><KnobRow x={x} names={['distortion']} /></FxSection>
  </div>;
}
