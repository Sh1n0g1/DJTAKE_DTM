/** 下のタブ「ボーカル」の外枠。かんたん表示と、7つのパネルのくわしい表示。 */
import { useEffect } from 'react';
import { stopCompare, newVocalTrack, setMode, setVocal, useTarget, useVocal, type Panel, type Target } from './store.ts';
import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
import { setUI, useUI } from '../stores/ui.ts';
import { ChainPanel } from './ChainPanel.tsx';
import { CharacterPanel, TunePanel } from './CharacterPanel.tsx';
import './en.ts';
import { HarmonyPanel } from './HarmonyPanel.tsx';
import { KnobRow } from './KnobRow.tsx';
import { LiveBar } from './LiveBar.tsx';
import { PitchEditor } from './PitchEditor.tsx';
import { CompareBar, PresetList, PresetPanel } from './PresetPanel.tsx';
import { Box, Monitor, RecButton, RecordPanel } from './RecordPanel.tsx';
import { SendPanel } from './SendPanel.tsx';

const PANELS: [Panel, string][] = [['record', '録音'], ['tune', '音程の補正'], ['pitch', '音程エディタ'], ['character', '声のキャラ'], ['harmony', 'ハモリ'], ['effects', 'エフェクト'], ['presets', 'プリセット']];
/** 通常モードとボーカルモードの切り替え。Inspector とこの画面の両方で使う */
export function ModeSwitch({ id }: { id: string }) {
  const t = useT(), on = useProject(s => !!s.doc?.tracks[id]?.vocal?.enabled);
  return <div className="flex gap-1 flex-1" role="radiogroup" aria-label={t('トラックのモード')} data-tour="vocal-mode">{([[false, '通常'], [true, 'ボーカル']] as const).map(([v, n]) => <button key={n} role="radio" aria-checked={on === v} className={'btn flex-1 !px-1 ' + (on === v ? 'on' : '')} title={v ? t('歌の録音と加工の画面を使います。音は変わりません') : t('普通のオーディオトラックに戻します。挿したエフェクトは残ります')} onClick={() => on !== v ? void setMode(id, v) : v && setUI({ lowerTab: 'vocal', showLower: true })}>{t(n)}</button>)}</div>;
}
export function VocalEditor() {
  const t = useT(), d = useProject(s => s.doc)!, id = useUI(s => s.trackId), x = useTarget(), k = id ? d.tracks[id] : null;
  useEffect(() => () => stopCompare(), []);
  if (x && k?.vocal?.enabled) return <Editor x={x} />;
  const ready = Object.entries(d.tracks).filter(([i, q]) => i !== id && q.vocal?.enabled);
  return <div className="flex-1 min-h-0 overflow-auto p-3 flex flex-col items-center justify-center gap-2 text-center" data-testid="vocal-empty">
    <p className="max-w-[520px] leading-5">{x ? t('「{n}」は通常のオーディオトラックです。ボーカルモードにすると、歌の録音と、声の加工の画面が使えます。音はまだ変わりません。', { n: k!.name }) : k ? t('「{n}」はオーディオトラックではないので、ボーカルモードにできません。ボーカル用のトラックを作りましょう。', { n: k.name }) : t('歌を録って、音程を直し、声を加工する画面です。ボーカル用のトラックを作るか、オーディオトラックを選びましょう。')}</p>
    <div className="flex flex-wrap gap-1 justify-center">{x && <button className="btn primary" data-tour="vocal-mode" onClick={() => void setMode(x.trackId, true)}>{t('ボーカルモードにする')}</button>}<button className={'btn ' + (x ? '' : 'primary')} data-tour="vocal-new" onClick={() => void newVocalTrack()}>＋ {t('ボーカル用のトラックを作る')}</button>{ready.map(([i, q]) => <button key={i} className="btn" onClick={() => setUI({ trackId: i, trackIds: [], clipIds: [] })}>{t('「{n}」を開く', { n: q.name })}</button>)}</div></div>;
}
function Editor({ x }: { x: Target }) {
  const t = useT(), view = useUI(s => s.vocalView), panel = useVocal(s => s.panel), scope = useVocal(s => s.scope), full = view === 'full', clip = useProject(s => x.clipId ? s.doc?.clips[x.clipId] : null), on = scope === 'clip' && !!x.clipId, pitch = full && panel === 'pitch';
  const Scope = <div className="flex items-center gap-1" role="radiogroup" aria-label={t('加工をかける相手')} data-tour="vocal-scope"><button role="radio" aria-checked={!on} className={'btn ' + (on ? '' : 'on')} onClick={() => { stopCompare(); setVocal({ scope: 'track' }); }}>{t('トラック全体')}</button><button role="radio" aria-checked={on} disabled={!x.clipId} className={'btn max-w-[180px] ' + (on ? 'on' : '')} title={x.clipId ? t('選んだクリップだけに加工をかけます') : t('このトラックのオーディオクリップを選ぶと使えます')} onClick={() => { stopCompare(); setVocal({ scope: 'clip' }); }}><span className="truncate">{clip ? t('クリップ「{n}」だけ', { n: clip.name }) : t('選んだクリップだけ')}</span></button></div>;
  return <div className="flex-1 min-h-0 flex flex-col" data-testid="vocal-editor">
    <div className="flex items-center gap-2 p-1 bg-panel border-b border-line overflow-x-auto shrink-0"><div className="flex gap-1 shrink-0" role="radiogroup" aria-label={t('表示')} data-tour="vocal-view">{([['simple', 'かんたん'], ['full', 'くわしい']] as const).map(([k, n]) => <button key={k} role="radio" aria-checked={view === k} className={'btn ' + (view === k ? 'on' : '')} onClick={() => setUI({ vocalView: k })}>{t(n)}</button>)}</div><RecButton x={x} />{Scope}</div>
    {full && <div role="tablist" aria-label={t('ボーカルのパネル')} className="flex bg-bar/50 overflow-x-auto shrink-0">{PANELS.map(([k, n]) => <button key={k} role="tab" aria-selected={panel === k} data-tour={'vocal-panel-' + k} className={'tab shrink-0 ' + (panel === k ? 'on' : '')} onClick={() => setVocal({ panel: k })}>{t(n)}</button>)}</div>}
    {pitch ? x.clipId ? <PitchEditor clipId={x.clipId} /> : <PickClip x={x} /> : <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
      <LiveBar x={x} /><div className="p-1.5 flex flex-col gap-2"><CompareBar x={x} />
        {!full ? <><Box title={t('声のつまみ')} tour="vocal-knobs"><KnobRow x={x} /></Box><Box title={t('プリセット')} note={t('押すと、その声になります。▶なら、曲を変えずに聴けます。')}><PresetList x={x} compact /></Box><Monitor x={x} /><SendPanel x={x} /></>
          : panel === 'record' ? <RecordPanel x={x} /> : panel === 'tune' ? <TunePanel x={x} /> : panel === 'character' ? <CharacterPanel x={x} /> : panel === 'harmony' ? <HarmonyPanel x={x} /> : panel === 'effects' ? <><ChainPanel x={x} /><SendPanel x={x} /></> : <PresetPanel x={x} />}
      </div></div>}
  </div>;
}
function PickClip({ x }: { x: Target }) {
  const t = useT(), d = useProject(s => s.doc)!, own = Object.entries(d.clips).filter(([, c]) => c.type === 'audio' && c.track_id === x.trackId).sort((a, b) => a[1].start - b[1].start);
  return <div className="flex-1 min-h-0 overflow-auto p-3 flex flex-col items-center justify-center gap-2"><p>{own.length ? t('音程を直すクリップを選びましょう。') : t('先に歌を録音するか、オーディオクリップを置きましょう')}</p><div className="flex flex-wrap gap-1 justify-center">{own.slice(0, 40).map(([i, c]) => <button key={i} className="btn" onClick={() => setUI({ clipIds: [i] })}>{c.name}{c.muted ? ` (${t('ミュート')})` : ''}</button>)}</div></div>;
}
