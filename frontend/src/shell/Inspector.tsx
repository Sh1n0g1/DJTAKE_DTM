import { clipEndTick, type AudioClip } from '@engine';
import { useEffect, useState, type ReactNode } from 'react';
import { audio } from '../audio/engine.ts';
import { Knob, Num, Text } from '../components/controls.tsx';
import { clipFx, EffectRack } from '../editors/EffectRack.tsx';
import { useT } from '../i18n.ts';
import { cmd, exec, orderedTracks, tempo, useProject } from '../stores/project.ts';
import { run, setUI, useUI } from '../stores/ui.ts';
import * as A from './actions.ts';
import { monitor } from './Arrangement.tsx';
import { autoOptions } from './automation.ts';
import { useAudioState } from './Transport.tsx';
import { HelpButton } from '../tutorial/HelpButton.tsx';
import { ModeSwitch } from '../vocal/VocalEditor.tsx';

const Sec = ({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) => <details open={open} className="border-b border-line"><summary className="px-2 h-6 flex items-center cursor-pointer text-dim hover:text-ink">{title}</summary><div className="px-2 pb-2 flex flex-col gap-1.5">{children}</div></details>;
const Row = ({ l, children }: { l: string; children: ReactNode }) => <label className="grid grid-cols-[72px_1fr] items-center gap-1"><span className="lbl truncate" title={l}>{l}</span>{children}</label>;
const VOL = { type: 'float', label: 'Volume', label_ja: '音量', default: 0, min: -60, max: 12, unit: 'dB' } as const, PAN = { type: 'float', label: 'Pan', label_ja: 'パン', default: 0, min: -1, max: 1, unit: '' } as const;

export function useInputs() { const [d, set] = useState<MediaDeviceInfo[]>([]); const load = () => navigator.mediaDevices?.enumerateDevices().then(x => set(x.filter(i => i.kind === 'audioinput'))); useEffect(() => { void load(); const f = () => void load(); navigator.mediaDevices?.addEventListener('devicechange', f); const o = audio.on('state', f); return () => { navigator.mediaDevices?.removeEventListener('devicechange', f); o(); }; }, []); return d; }
export function Inspector() {
  const t = useT(), doc = useProject(s => s.doc)!, id = useUI(s => s.trackId), clips = useUI(s => s.clipIds).filter(i => doc.clips[i]), k = id ? doc.tracks[id] : null, inputs = useInputs(), { inputDevice, recChannels, showAutomation } = useUI(); useAudioState();
  if (!k || !id) return <p className="p-3 text-dim leading-5">{t('トラックを選択すると設定が表示されます。')}</p>;
  const upd = (p: Record<string, unknown>, l?: string) => void exec(cmd('update_track', { track_id: id, ...p }), l), master = k.type === 'master', rec = !master && k.type !== 'group' && k.type !== 'fx', T = (n: string, on: boolean, f: () => void) => <button className={'btn flex-1 !px-1 ' + (on ? 'on' : '')} aria-pressed={on} onClick={f}>{t(n)}</button>;
  const targets = orderedTracks(doc).filter(([i, x]) => i !== id && (x.type === 'group' || x.type === 'fx')), c = clips.length ? doc.clips[clips[0]] : null;
  return <div className="relative"><div className="absolute right-0 top-0.5"><HelpButton panel="left" /></div>
    <Sec title={t('トラック')}>
      <div className="flex gap-1"><input type="color" key={id + k.color} className="!w-7 !h-6 !p-0.5 shrink-0" aria-label={t('トラックカラー')} defaultValue={k.color} onBlur={e => e.target.value !== k.color.toLowerCase() && upd({ color: e.target.value }, t('トラックカラー'))} /><Text label={t('トラック名')} className="flex-1 min-w-0" value={k.name} onChange={v => upd({ name: v }, t('トラック名'))} /></div>
      <div className="flex justify-center gap-3"><Knob def={VOL as any} value={Math.max(-60, k.volume_db)} onLive={v => audio.live(id, 'volume', v)} onChange={v => void exec(cmd('set_track_volume', { track_id: id, volume_db: v <= -60 ? -96 : v }), t('音量'))} /><Knob def={PAN as any} value={k.pan} onLive={v => audio.live(id, 'pan', v)} onChange={v => void exec(cmd('set_track_pan', { track_id: id, pan: v }), t('パン'))} /></div>
      <div className="flex gap-1">{T('ミュート', k.mute, () => A.toggle('mute', id))}{!master && T('ソロ', k.solo, () => A.toggle('solo', id))}</div>
      {rec && <div className="flex gap-1" data-tour="insp:arm">{T('録音待機', k.record_arm, () => A.toggle('record_arm', id))}{k.type === 'audio' && T('モニター', k.monitor, () => void monitor(id, k.monitor))}</div>}
      {k.type === 'audio' && <div className="grid grid-cols-[72px_1fr] items-center gap-1"><span className="lbl">{t('モード')}</span><ModeSwitch id={id} /></div>}
      {k.type === 'audio' && <><Row l={t('入力デバイス')}><select className="min-w-0" data-tour="insp:input" value={inputDevice} onChange={e => { setUI({ inputDevice: e.target.value }); if (audio.inputOpen) void run(audio.openInput(e.target.value)); }}><option value="">{t('既定のデバイス')}</option>{inputs.filter(d => d.deviceId).map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || t('(許可後に名前を表示)')}</option>)}</select></Row>
        <Row l={t('録音')}><select value={recChannels} onChange={e => { setUI({ recChannels: +e.target.value as 1 | 2 }); if (audio.inputOpen) void run(audio.openInput(undefined, +e.target.value as 1 | 2)); }}><option value={1}>{t('モノラル')}</option><option value={2}>{t('ステレオ')}</option></select></Row><Row l={t('モニター入力')}><select value={k.input} onChange={e => upd({ input: e.target.value })}>{[['stereo', 'ステレオ'], ['left', '左'], ['right', '右'], ['mono', 'モノラル']].map(([v, n]) => <option key={v} value={v}>{t(n)}</option>)}</select></Row></>}
      {k.type === 'midi' ? <Row l={t('MIDI送り先')}><select value={k.midi_out ?? ''} onChange={e => upd({ midi_out: e.target.value })}><option value="">{t('なし(無音)')}</option>{orderedTracks(doc).filter(([, x]) => x.type === 'instrument' || x.type === 'sampler').map(([i, x]) => <option key={i} value={i}>{x.name}</option>)}</select></Row>
        : !master && <Row l={t('出力先')}><select value={doc.tracks[k.output]?.type === 'master' ? '' : k.output} onChange={e => upd({ output: e.target.value }, t('出力先'))}><option value="">Master</option>{targets.map(([i, x]) => <option key={i} value={i}>{x.name}</option>)}</select></Row>}
      {k.type === 'sampler' && <Row l={t('サンプラー')}><select value={k.sampler_id ?? ''} onChange={e => upd({ sampler_id: e.target.value })}><option value="" disabled>—</option>{Object.entries(doc.samplers).map(([i, s]) => <option key={i} value={i}>{s.name}</option>)}</select></Row>}
      {(k.type === 'instrument' || k.type === 'sampler') && <button className="btn" onClick={() => setUI({ lowerTab: 'sampler', showLower: true })}>{t('音源を編集')}</button>}
    </Sec>
    {c && <Sec title={clips.length > 1 ? t('クリップ({n}個)', { n: clips.length }) : t('クリップ')}>
      {clips.length === 1 && <Text label={t('クリップ名')} value={c.name} onChange={v => void exec(cmd('update_clip', { clip_id: clips[0], name: v }))} />}
      {clips.length === 1 && <Row l={t('開始')}><Num value={c.start / 960 + 1} digits={3} min={1} unit={t('拍')} onChange={v => void exec(cmd('update_clip', { clip_id: clips[0], start: Math.round((v - 1) * 960) }))} /></Row>}
      {clips.length === 1 && <Row l={t('長さ')}><span className="num text-right">{(tempo().toSec(clipEndTick(c, tempo())) - tempo().toSec(c.start)).toFixed(3)} s</span></Row>}
      {c.type === 'audio' && <ClipAudio c={c} t={t} />}
    </Sec>}
    {c && clips.length === 1 && <div data-tour="insp:clipfx"><Sec title={t('クリップのエフェクト')}><p className="lbl !whitespace-normal leading-4">{t('このクリップだけにかかります。トラックのエフェクトより先に通ります。')}</p><EffectRack key={clips[0]} trackId={clipFx(clips[0])} /></Sec></div>}
    {k.type !== 'midi' && <Sec title={t('インサート / EQ')}><EffectRack trackId={id} /></Sec>}
    {!master && k.type !== 'midi' && <Sec title={t('センド')} open={Object.keys(k.sends).length > 0}>{Object.entries(k.sends).map(([s, x]) => <div key={s} className="flex items-center gap-1"><span className="flex-1 truncate">{doc.tracks[x.target]?.name}</span><Num className="w-16" label={t('センド量')} value={x.level_db} min={-96} max={12} digits={1} onChange={v => void exec(cmd('update_send', { track_id: id, send_id: s, level_db: v }), t('センド'))} /><button className={'btn !px-1 ' + (x.pre ? 'on' : '')} title={t('プリフェーダー')} onClick={() => void exec(cmd('update_send', { track_id: id, send_id: s, pre: !x.pre }))}>PRE</button><button className="btn !px-1" aria-label={t('センドを削除')} onClick={() => void exec(cmd('remove_send', { track_id: id, send_id: s }))}>✕</button></div>)}
      <select aria-label={t('センドを追加')} value="" onChange={e => { const v = e.target.value; void (v === '+' ? exec([cmd('create_track', { type: 'fx', name: 'Reverb' }), cmd('add_effect', { track_id: '$0.track_id', type: 'reverb', mix: 1 }), cmd('add_send', { track_id: id, target: '$0.track_id' })], t('リバーブのFXトラックを追加')) : exec(cmd('add_send', { track_id: id, target: v }), t('センドを追加'))); }}><option value="">＋ {t('センドを追加')}</option>{targets.map(([i, x]) => <option key={i} value={i}>{x.name}</option>)}<option value="+">{t('新しいリバーブFXトラック')}</option></select></Sec>}
    <Sec title={t('オートメーション')} open={!!showAutomation[id]}><select aria-label={t('オートメーション対象')} value={showAutomation[id] ?? ''} onChange={e => setUI({ showAutomation: { ...showAutomation, [id]: e.target.value } })}><option value="">{t('表示しない')}</option>{autoOptions(doc, id).map(o => <option key={o.key} value={o.key}>{o.label}{k.automation[o.key]?.length ? ' ●' : ''}</option>)}</select></Sec>
  </div>;
}
function ClipAudio({ c, t }: { c: AudioClip; t: (s: string) => string }) {
  const u = (p: Record<string, unknown>, l: string) => void A.updateClips(p, t(l), 'audio'), ms = (f: number) => f / 48;
  return <><Row l={t('ゲイン')}><Num value={c.gain_db} min={-96} max={36} unit="dB" onChange={v => u({ gain_db: v }, 'クリップゲイン')} /></Row><Row l={t('ピッチ')}><Num value={c.pitch} min={-60} max={60} unit={t('半音')} onChange={v => u({ pitch: v }, 'ピッチシフト')} /></Row><Row l={t('長さ倍率')}><Num value={c.stretch} min={.1} max={10} step={.05} digits={4} unit="x" onChange={v => u({ stretch: v }, 'タイムストレッチ')} /></Row>
    <Row l={t('フェードイン')}><Num value={ms(c.fade_in)} min={0} digits={1} step={5} unit="ms" onChange={v => u({ fade_in: Math.round(v * 48) }, 'フェード')} /></Row><Row l={t('フェードアウト')}><Num value={ms(c.fade_out)} min={0} digits={1} step={5} unit="ms" onChange={v => u({ fade_out: Math.round(v * 48) }, 'フェード')} /></Row>
    <Row l={t('テンポ変更時')}><select value={c.timebase} onChange={e => u({ timebase: e.target.value }, 'テンポ追従')}><option value="position">{t('小節位置')}</option><option value="linear">{t('時間固定')}</option><option value="stretch">{t('拍に伸縮')}</option></select></Row><label className="flex gap-1.5 items-center"><input type="checkbox" checked={c.reverse} onChange={() => u({ reverse: !c.reverse }, 'リバース')} />{t('リバース')}</label></>;
}
