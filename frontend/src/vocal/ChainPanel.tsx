import { EffectRack } from '../editors/EffectRack.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec } from '../stores/project.ts';
import { ordered, sortedIds } from './knobs.ts';
import { SaveChain } from './PresetPanel.tsx';
import { Box } from './RecordPanel.tsx';
import { setVocal, useVocal, type Target } from './store.ts';

export function ChainPanel({ x }: { x: Target }) {
  const t = useT(), open = useVocal(s => s.fxOpen), ids = sortedIds(x.effects), now = ordered(x.effects).map(([i]) => i), sorted = ids.join() === now.join();
  return <div className="flex flex-col gap-2 max-w-[760px]"><Box title={t('エフェクトの並び')} tour="vocal-chain" note={t('声は、上から順に通ります。見出しをドラッグすると順番が、丸いボタンでオン・オフが変わります。')}>
    <div className="flex flex-wrap gap-1"><button className="btn" data-tour="vocal-chain-sort" disabled={sorted} title={sorted ? t('もう標準の順です') : t('ノイズ取り → 音程 → 音量 → 歪み → 広がり → 響き、の順にします')} onClick={() => void exec(ids.map((effect_id, index) => cmd('update_effect', { effect_id, index })), t('標準の順に並べる'))}>{t('標準の順に並べる')}</button></div>
    <EffectRack trackId={x.at} open={open} onOpen={fxOpen => setVocal({ fxOpen })} />
    <SaveChain x={x} /></Box></div>;
}
