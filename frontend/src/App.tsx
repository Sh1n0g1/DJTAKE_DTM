import { useEffect, useState } from 'react';
import { Login } from './account/Login.tsx';
import { useSession } from './account/session.ts';
import { api, ensureSession } from './api/client.ts';
import { audio } from './audio/engine.ts';
import { ContextMenuHost, Splitter, Toasts } from './components/controls.tsx';
import { Opening, Spinner } from './components/Spinner.tsx';
import { AudioEditor } from './editors/AudioEditor.tsx';
import { History } from './editors/History.tsx';
import { Lyrics } from './editors/Lyrics.tsx';
import { Mixer } from './editors/Mixer.tsx';
import { PianoRoll } from './editors/PianoRoll.tsx';
import { Spectrogram } from './editors/Spectrogram.tsx';
import { Spectrum } from './editors/Spectrum.tsx';
import { Compose } from './compose/Compose.tsx';
import { composeOnBoot } from './compose/store.ts';
import { Course } from './course/Course.tsx';
import { courseOnBoot } from './course/store.ts';
import { Effects } from './effects/Effects.tsx';
import { useT } from './i18n.ts';
import { InstrumentBrowser } from './sampler/InstrumentBrowser.tsx';
import { Keyboard } from './sampler/Keyboard.tsx';
import { useMidi } from './sampler/midi.ts';
import { SamplerPanel } from './sampler/SamplerPanel.tsx';
import { Slicer } from './sampler/Slicer.tsx';
import { Arrangement } from './shell/Arrangement.tsx';
import { Chat } from './shell/Chat.tsx';
import { Dialogs } from './shell/Dialogs.tsx';
import { Inspector } from './shell/Inspector.tsx';
import { MediaBrowser } from './shell/MediaBrowser.tsx';
import { MenuBar } from './shell/MenuBar.tsx';
import { useShortcuts } from './shell/shortcuts.ts';
import { Transport } from './shell/Transport.tsx';
import { Guide } from './tutorial/Guide.tsx';
import { HelpButton } from './tutorial/HelpButton.tsx';
import { resumeOnBoot } from './tutorial/store.ts';
import { LessonList, Welcome } from './tutorial/Welcome.tsx';
import { PhoneBar } from './phone/PhoneBar.tsx';
import { VocalEditor } from './vocal/VocalEditor.tsx';
import { newProject, openProject, useProject } from './stores/project.ts';
import { setUI, ui, useUI, type LowerTab, type RightTab } from './stores/ui.ts';

const LOWER: [LowerTab, string][] = [['mixer', 'ミキサー'], ['audio', 'オーディオエディタ'], ['piano', 'ピアノロール'], ['sampler', 'サンプラー'], ['spectrum', 'スペクトラム'], ['spectrogram', 'スペクトログラム'], ['vocal', 'ボーカル'], ['history', '履歴']];
const RIGHT: [RightTab, string][] = [['media', 'メディア'], ['instruments', '音源'], ['chat', 'AIチャット']];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

async function boot() {
  await ensureSession(); const u = useSession.getState().info?.user;
  if (u && u.id !== 'usr_local' && ui().copyrightHolder === 'DJTAKE17') setUI({ copyrightHolder: u.name }); // 著作権者の初期値は、管理者以外は本人の名前
  if (await composeOnBoot() || await courseOnBoot() || await resumeOnBoot()) return;
  const last = localStorage.getItem('waveforge-last');
  if (last) try { await openProject(last); return; } catch { /* 削除済みなら一覧から選び直す */ }
  const list = await api.get('/projects'); const first = (list.projects ?? list.items ?? list).filter((p: any) => !p.practice)[0];
  if (first) await openProject(first.id); else await newProject({ name: '新規プロジェクト' });
}
export function App() {
  const t = useT(), ready = useProject(s => !!s.doc), [err, setErr] = useState<string | null>(null);
  const s = useUI(), login = useSession(x => x.info?.mode === 'public' && !x.info.user);
  useShortcuts(); useMidi();
  const start = () => { setErr(null); boot().catch(e => setErr(e.message)); };
  useEffect(() => { start(); const f = () => { void audio.enable().catch(() => {}); }; addEventListener('pointerdown', f, { once: true }); addEventListener('keydown', f, { once: true }); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f); }; }, []);
  if (login) return <Login />;
  if (!ready) return <div className="h-full grid place-items-center">{err ? <div className="flex flex-col gap-3 items-center"><p>{t('サーバーに接続できません')}: {err}</p><button className="btn" onClick={start}>{t('再接続')}</button></div> : <div role="status" className="flex flex-col gap-3 items-center text-dim"><Spinner size={40} />{t('プロジェクトを読み込んでいます…')}</div>}</div>;
  const Lower = { mixer: Mixer, audio: AudioEditor, piano: PianoRoll, sampler: SamplerPanel, spectrum: Spectrum, spectrogram: Spectrogram, vocal: VocalEditor, history: History }[s.lowerTab];
  const Right = { media: MediaBrowser, instruments: InstrumentBrowser, chat: Chat }[s.rightTab];
  return <div className="h-full flex flex-col" onContextMenu={e => { if (!(e.target as HTMLElement).closest('input,textarea,[data-selectable]')) e.preventDefault(); }}>
    <PhoneBar /><MenuBar /><Transport />
    <div className="flex-1 min-h-0 flex">
      {s.showLeft && <><aside className="bg-panel overflow-auto shrink-0" style={{ width: s.leftW }}><Inspector /></aside><Splitter dir="x" onDrag={d => setUI({ leftW: clamp(ui().leftW + d, 170, 420) })} /></>}
      <main className="flex-1 min-w-0 flex flex-col"><Arrangement /></main>
      {s.showRight && <><Splitter dir="x" onDrag={d => setUI({ rightW: clamp(ui().rightW - d, 220, 640) })} /><aside className="bg-panel shrink-0 flex flex-col min-h-0" style={{ width: s.rightW }}>
        <div role="tablist" className="flex bg-bar shrink-0">{RIGHT.map(([k, n]) => <button key={k} role="tab" data-tour={'right:' + k} aria-selected={s.rightTab === k} className={'tab ' + (s.rightTab === k ? 'on' : '')} onClick={() => setUI({ rightTab: k })}>{t(n)}</button>)}<HelpButton panel={'right:' + s.rightTab} /></div><div className="flex-1 min-h-0 flex flex-col"><Right /></div></aside></>}
    </div>
    {s.showLower && <><Splitter dir="y" onDrag={d => setUI({ lowerH: clamp(ui().lowerH - d, 120, innerHeight - 220) })} /><div className="shrink-0 flex min-h-0" style={{ height: Math.min(s.lowerH, innerHeight - 220) }}><section className="bg-panel flex-1 min-w-0 flex flex-col min-h-0">
      <div role="tablist" className="flex bg-bar shrink-0 overflow-x-auto">{LOWER.map(([k, n]) => <button key={k} role="tab" data-tour={'lower:' + k} aria-selected={s.lowerTab === k} className={'tab ' + (s.lowerTab === k ? 'on' : '')} onClick={() => setUI({ lowerTab: k })}>{t(n)}</button>)}{!s.showLyrics && <button className="btn !h-5 ml-auto self-center shrink-0" onClick={() => setUI({ showLyrics: true })}>{t('歌詞一覧を表示')}</button>}<HelpButton panel={'lower:' + s.lowerTab} /></div><div className="flex-1 min-h-0 min-w-0 flex flex-col"><Lower /></div></section>
      {s.showLyrics && <><Splitter dir="x" onDrag={d => setUI({ lyricsW: clamp(ui().lyricsW - d, 180, 700) })} /><aside className="bg-panel shrink-0 flex flex-col min-h-0" style={{ width: s.lyricsW, maxWidth: '45%' }}><Lyrics /></aside></>}</div></>}
    {s.showKeyboard && <Keyboard />}
    <Course /><Compose /><Effects /><Guide /><Slicer /><Dialogs /><LessonList /><Welcome /><ContextMenuHost /><Opening /><Toasts />
  </div>;
}
