import { spec, withDefaults } from '@engine';
import { type ReactNode } from 'react';
import { audio } from '../audio/engine.ts';
import { Num } from '../components/controls.tsx';
import { t as L, useT } from '../i18n.ts';
import { formatBar } from '../shell/actions.ts';
import { useInputs } from '../shell/Inspector.tsx';
import { recorder, useRec } from '../shell/recorder.ts';
import { useAudioState } from '../shell/Transport.tsx';
import { cmd, exec, useProject } from '../stores/project.ts';
import { fail, setUI, useUI } from '../stores/ui.ts';
import { ordered } from './knobs.ts';
import { judge, type Sample } from './live.ts';
import { Delays } from './LiveBar.tsx';
import { micError, monitorMode, record, setVocal, useVocal, type Target } from './store.ts';
import { TakeLanes } from './TakeLanes.tsx';

export const Box = ({ title, children, tour, note }: { title: string; children: ReactNode; tour?: string; note?: string }) => <section className="rounded bg-app/50 p-2 flex flex-col gap-1.5 min-w-0" data-tour={tour}><h3 className="font-semibold">{title}</h3>{note && <p className="lbl !whitespace-normal leading-4">{note}</p>}{children}</section>;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/** 直近の音を、msの間くり返し測る */
async function sample(ms: number): Promise<Sample[]> { const out: Sample[] = [], t = performance.now(); while (performance.now() - t < ms) { await wait(20); const x = audio.inputWave(); if (!x) throw new Error(L('途中でマイクが閉じられました。もう一度試しましょう')); let p = 0, s = 0; for (const v of x) { p = Math.max(p, Math.abs(v)); s += v * v; } out.push({ peak: p, rms: Math.sqrt(s / x.length), raw: audio.inputPeak(true) }); } return out; }
async function micCheck() {
  if (recorder.state !== 'idle') return; const was = audio.inputOpen;
  try { if (audio.playing) audio.stop(); if (!was) await audio.openInput(); setVocal({ check: 'quiet' }); await wait(300); const q = await sample(1500); setVocal({ check: 'voice' }); const v = await sample(3500); setVocal({ check: judge(q, v) }); } catch (e) { setVocal({ check: null }); fail(micError(e)); } finally { if (!was && recorder.state === 'idle') audio.closeInput(); }
}
/** 録音のボタン。かんたん表示とくわしい表示の両方で使う */
export function RecButton({ x }: { x: Target }) {
  const t = useT(), rec = useRec(s => s.state), pend = useRec(s => s.pending), check = useVocal(s => s.check), punch = useVocal(s => s.punchOn && !!s.punch), on = rec === 'recording' || rec === 'starting', busy = check === 'quiet' || check === 'voice';
  return <button className={'btn !h-7 !px-3 shrink-0 ' + (on ? 'on' : 'primary')} data-tour="vocal-rec" data-testid="vocal-rec" aria-pressed={on} disabled={rec === 'saving' || busy} title={busy ? t('マイクチェックが終わると録音できます') : t('加工前の声を録ります。加工は、録った後でいつでも変えられます')} onClick={() => record(x.trackId)}><span className={on ? '' : 'text-ink'}>{on ? '■' : '●'}</span>{rec === 'saving' ? `${t('録音を保存中…')}${pend ? ` (${pend})` : ''}` : on ? t('録音を止める') : punch ? t('範囲を録り直す') : t('録音する')}</button>;
}
export function Monitor({ x }: { x: Target }) {
  const t = useT(), wet = useProject(s => !!s.doc?.tracks[x.trackId]?.monitor); useAudioState(); const m = audio.dryMonitor ? 'dry' : wet ? 'wet' : 'off';
  return <div className="flex flex-col gap-1" data-tour="vocal-monitor"><div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={t('自分の声を聴く')}><span className="lbl">{t('自分の声を聴く')}</span>{([['off', '切'], ['wet', '加工した声'], ['dry', '加工前の声']] as const).map(([k, n]) => <button key={k} role="radio" aria-checked={m === k} className={'btn ' + (m === k ? 'on' : '')} onClick={() => void monitorMode(x.trackId, k)}>{t(n)}</button>)}</div>
    {m !== 'off' && <p className="text-warn leading-4" role="status">⚠ {t('ヘッドホンを使いましょう。スピーカーで鳴らすと、音が回ってマイクに入り、大きな音で鳴り続けることがあります。')}</p>}</div>;
}
const QUALITY = ['vocal_tune', 'voice', 'harmony'];
export function RecordPanel({ x }: { x: Target }) {
  const t = useT(), d = useProject(s => s.doc)!, inputs = useInputs(), { inputDevice, recChannels, countIn, inputGainDb, range, recOffsetMs } = useUI(), v = useVocal(), rec = useRec(s => s.state), idle = rec === 'idle'; useAudioState();
  const reopen = (dev?: string, ch?: 1 | 2) => { if (audio.inputOpen) void audio.openInput(dev, ch).catch(e => fail(micError(e))); }, clip = x.clipId ? d.clips[x.clipId] : null, info = audio.inputInfo, set = info?.settings;
  const slow = ordered(d.tracks[x.trackId].effects).filter(([, e]) => !e.bypass && QUALITY.includes(e.type) && withDefaults(spec.effects[e.type].params, e.params).quality !== 'low_latency'), processed = set && (['echoCancellation', 'noiseSuppression', 'autoGainControl'] as const).some(k => set[k]);
  const mark = (k: 'start' | 'end') => { const at = Math.round(audio.tick()), p = v.punch ?? { start: at, end: at }, n = { ...p, [k]: at }; if (n.end <= n.start) { if (k === 'start') n.end = n.start + 3840; else n.start = Math.max(0, n.end - 3840); } setVocal({ punch: n, punchOn: true }); };
  const usePunch = (r: { start: number; end: number }) => setVocal({ punch: { start: Math.round(r.start), end: Math.round(r.end) }, punchOn: true });
  return <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(240px,1fr))] items-start">
    <Box title={t('マイク')} tour="vocal-mic">
      <label className="flex flex-col gap-0.5"><span className="lbl">{t('入力デバイス')}</span><select disabled={!idle} value={inputDevice} onChange={e => { setUI({ inputDevice: e.target.value }); reopen(e.target.value); }}><option value="">{t('既定のデバイス')}</option>{inputs.filter(i => i.deviceId).map(i => <option key={i.deviceId} value={i.deviceId}>{i.label || t('(許可後に名前を表示)')}</option>)}</select></label>
      <div className="flex flex-wrap gap-2 items-end"><label className="flex flex-col gap-0.5"><span className="lbl">{t('チャンネル')}</span><select disabled={!idle} value={recChannels} onChange={e => { const n = +e.target.value as 1 | 2; setUI({ recChannels: n }); reopen(undefined, n); }}><option value={1}>{t('モノラル')}</option><option value={2}>{t('ステレオ')}</option></select></label>
        <button className="btn" disabled={!idle} onClick={() => audio.inputOpen ? audio.closeInput() : void audio.openInput().catch(e => fail(micError(e)))}>{audio.inputOpen ? t('マイクを閉じる') : t('マイクを開く')}</button></div>
      <div className="flex items-center gap-2" data-tour="vocal-gain"><span className="lbl shrink-0">{t('入力ゲイン')}</span><input type="range" className="flex-1 min-w-0" min={-24} max={24} step={.5} value={inputGainDb} aria-label={t('入力ゲイン')} onChange={e => { const g = +e.target.value; setUI({ inputGainDb: g }); audio.setInputGain(g); }} onDoubleClick={() => { setUI({ inputGainDb: 0 }); audio.setInputGain(0); }} /><Num className="w-16" label={t('入力ゲインの値')} value={inputGainDb} min={-24} max={24} digits={1} step={.5} unit="dB" onChange={g => { setUI({ inputGainDb: g }); audio.setInputGain(g); }} /></div>
      <p className="lbl !whitespace-normal leading-4">{t('録音に入る前の音量です。マイクの入口で割れた音は、ここを下げても直りません。')}</p>
      {processed && <p className="text-warn leading-4">⚠ {t('ブラウザかOSの音声処理(雑音の除去など)が切れていません。歌声の質が下がることがあります。')}</p>}
      <button className="btn" data-tour="vocal-check" disabled={!idle || v.check === 'quiet' || v.check === 'voice'} onClick={() => void micCheck()}>{t('マイクチェック(約5秒)')}</button>
      <div aria-live="polite" className="flex flex-col gap-1">{v.check === 'quiet' ? <p className="text-accent">{t('① 1.5秒、静かにしてください…')}</p> : v.check === 'voice' ? <p className="text-accent">{t('② 本番と同じ大きさで歌ってください…')}</p> : v.check && <>{v.check.lines.map((l, i) => <p key={i} className={'leading-4 ' + (l.kind === 'ok' ? 'text-play' : l.kind === 'warn' ? 'text-warn' : 'text-rec')}>{l.kind === 'ok' ? '✓' : l.kind === 'warn' ? '⚠' : '✕'} {t(l.text)}</p>)}<p className="num text-[11px] text-dim">{t('最大 {p} dB / 声 {v} dB / 雑音 {n} dB', { p: v.check.peak_db.toFixed(1), v: v.check.voice_db.toFixed(1), n: v.check.noise_db.toFixed(1) })}</p></>}</div>
    </Box>
    <Box title={t('録音')} note={t('伴奏は、いまの曲がそのまま鳴ります。保存されるのは、いつも加工前の声です。')}>
      <div className="flex flex-wrap gap-2 items-center"><label className="flex items-center gap-1"><span className="lbl">{t('カウントイン')}</span><select disabled={!idle} aria-label={t('録音前の小節数')} value={countIn} onChange={e => setUI({ countIn: +e.target.value })}>{[0, 1, 2].map(n => <option key={n} value={n}>{n ? t('{n}小節', { n }) : t('即時')}</option>)}</select></label></div>
      <label className="flex gap-1.5 items-center" data-tour="vocal-take-mode"><input type="checkbox" disabled={!idle} checked={v.takes} onChange={() => setVocal({ takes: !v.takes })} />{t('重ねて録る(前のテイクは伏せて、残しておく)')}</label>
      <Monitor x={x} />
      {audio.dryMonitor ? null : slow.length > 0 && d.tracks[x.trackId].monitor && <div className="flex flex-col gap-1 items-start"><p className="lbl !whitespace-normal leading-4">{t('声の返しが遅い時は、音程系のエフェクトを低遅延にしましょう。音の質は少し下がります。')}</p><button className="btn" onClick={() => void exec(slow.map(([id]) => cmd('update_effect', { effect_id: id, params: { quality: 'low_latency' } })), t('低遅延にする'))}>{t('低遅延にする')}</button></div>}
    </Box>
    <Box title={t('範囲だけ録り直す(パンチイン)')} tour="vocal-punch" note={t('決めた範囲だけをクリップにします。少し前から鳴るので、歌いながら入れます。')}>
      <label className="flex gap-1.5 items-center"><input type="checkbox" disabled={!idle || !v.punch} checked={v.punchOn && !!v.punch} onChange={() => setVocal({ punchOn: !v.punchOn })} />{v.punch ? <span className="num">{formatBar(d, v.punch.start)} 〜 {formatBar(d, v.punch.end)}</span> : <span className="lbl">{t('まだ範囲がありません。下のボタンで決めましょう')}</span>}</label>
      <div className="flex flex-wrap gap-1"><button className="btn" disabled={!idle || !range} title={range ? undefined : t('タイムラインで範囲を選択すると使えます')} onClick={() => range && usePunch(range)}>{t('選択範囲を使う')}</button><button className="btn" disabled={!idle || d.loop.end <= d.loop.start} title={d.loop.end > d.loop.start ? undefined : t('ループの範囲を決めると使えます')} onClick={() => usePunch(d.loop)}>{t('ループの範囲を使う')}</button><button className="btn" disabled={!idle} onClick={() => mark('start')}>{t('再生位置から')}</button><button className="btn" disabled={!idle} onClick={() => mark('end')}>{t('再生位置まで')}</button></div>
      <label className="flex items-center gap-1"><span className="lbl">{t('何小節前から鳴らすか')}</span><select disabled={!idle} value={v.pre} onChange={e => setVocal({ pre: +e.target.value })}>{[0, 1, 2, 4].map(n => <option key={n}>{n}</option>)}</select></label>
    </Box>
    <Box title={t('テイク')}><TakeLanes trackId={x.trackId} />{clip?.type === 'audio' && clip.muted && <p className="lbl !whitespace-normal">{t('選択中のクリップはミュートされています')}</p>}</Box>
    <Box title={t('遅延')} note={t('マイクに入ってから、自分の声が聞こえるまでの遅れです。録音の位置は、自動で前に詰めます。')}><Delays /><div className="flex flex-wrap items-center gap-2"><span className="lbl">{t('録音の位置の補正 {n} ms(うち手動 {m} ms)', { n: (audio.latencySec * 1000).toFixed(1), m: recOffsetMs })}</span><button className="btn" onClick={() => setUI({ dialog: { type: 'settings' } })}>{t('ずれを手動で直す…')}</button></div></Box>
  </div>;
}
