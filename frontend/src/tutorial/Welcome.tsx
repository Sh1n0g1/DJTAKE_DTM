/** 初回の案内、レッスン一覧、「音が出ない」の診断。 */
import { packs, type Project, type Track } from '@engine';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { audio } from '../audio/engine.ts';
import { Dialog } from '../components/controls.tsx';
import { useT } from '../i18n.ts';
import { masterId, useProject } from '../stores/project.ts';
import { run, useUI } from '../stores/ui.ts';
import './en.ts';
import { LESSONS } from './lessons.ts';
import { AUDIBLE } from './probe.ts';
import * as T from './store.ts';
import type { Lesson } from './types.ts';

export function Welcome() {
  const t = useT(), s = T.useTutorial(); if (s.seen || s.active || s.view) return null;
  const B = ({ n, d, on, main }: { n: string; d: string; on: () => void; main?: boolean }) => <button autoFocus={main} className={`text-left rounded border p-3 hover:border-accent ${main ? 'bg-sel/30 border-accent' : 'bg-bar border-grid'}`} disabled={!!s.busy} onClick={on}><b className="text-[14px]">{t(n)}</b><br /><span className="text-dim">{t(d)}</span></button>;
  return <Dialog title={t('DJTK17-DTMへようこそ')} onClose={T.closeWelcome} width={460}><div className="flex flex-col gap-2 leading-5" data-testid="welcome">
    <B main n="まず音を鳴らす(約3分)" d="ピコピコ音を選んで、自分で置いた音を繰り返し鳴らします。何も用意しなくて大丈夫です。" on={() => void T.start('01')} /><B n="録音した音で遊ぶ" d="マイクで録音して、前後を切ります。マイクが無くても練習素材で進められます。" on={() => void T.start('02')} /><B n="自由に始める" d="案内を閉じて、すぐに曲を作り始めます。" on={T.closeWelcome} />
    <p className="lbl">{t('練習は専用のプロジェクトで行うので、作業中の曲は変わりません。後からは「ヘルプ」→「チュートリアル…」で開けます。')}</p>{s.busy && <p role="status">{t(s.busy)}…</p>}</div></Dialog>;
}
export function LessonList() {
  const t = useT(), s = T.useTutorial(), lang = useUI(u => u.lang), [ask, setAsk] = useState(false); useEffect(() => setAsk(false), [s.view]); if (!s.view) return null; if (s.view === 'sound') return <SoundCheck />;
  const p = s.view.startsWith('panel:') ? s.view.slice(6) : '', hit = (l: Lesson) => !!p && (l.panels.includes(p) || p === 'lower:audio' && l.id === '05' || p === 'right:instruments' && l.id === '07'), rows = [...LESSONS.filter(hit), ...LESSONS.filter(l => !hit(l))];
  const state = (l: Lesson) => { const o = s.results[l.id], r = s.runs[l.id]; return o ? (o.status === 'self' ? ['✓ ' + t('自分で完了'), 'text-play'] : ['△ ' + t('完了(見学・スキップなどを含む)'), 'text-warn']) : r ? ['… ' + t('途中まで'), 'text-accent'] : ['○ ' + t('まだ'), 'text-dim']; };
  return <Dialog title={t('チュートリアル')} onClose={T.closeView} width={620} footer={ask ? <><span className="flex-1 leading-4">{t('練習の記録と練習プロジェクトを消します。自分の曲と素材は残ります。')}</span><button className="btn" onClick={() => setAsk(false)}>{t('キャンセル')}</button><button className="btn danger" onClick={() => { T.closeView(); void T.resetAll(); }}>{t('消す')}</button></> : <><button className="btn mr-auto" onClick={() => T.openLessons('sound')}>{t('音が出ない')}</button><button className="btn" onClick={() => setAsk(true)}>{t('進捗のリセット…')}</button><button className="btn" onClick={T.closeView}>{t('閉じる')}</button></>}>
    {lang === 'en' && <p className="lbl">{t('レッスンの本文は日本語です。')}</p>}
    <div className="flex flex-col gap-1" data-testid="lesson-list">{rows.map(l => { const [n, c] = state(l), r = s.runs[l.id], cur = s.active === l.id; return <div key={l.id} data-testid={'lesson-' + l.id} className={`flex items-center gap-2 rounded border px-2 py-1.5 ${hit(l) ? 'border-accent bg-sel/15' : 'border-grid'}`}><span className="num text-dim w-5">{l.id}</span><div className="flex-1 min-w-0 leading-[1.45]"><b>{t(l.title)}</b> <span className="lbl">{t('約{n}分', { n: l.minutes })}</span>{hit(l) && <span className="lbl text-accent"> · {t('この画面のレッスン')}</span>}<p className="text-dim">{t(l.summary)}</p>{!!l.needs.length && <p className="lbl">{t('あると良いもの')}: {l.needs.map(x => t(x)).join('、')}</p>}</div>
      <span className={`text-[11px] text-right w-[86px] shrink-0 leading-tight ${c}`}>{n}</span>{cur && s.phase !== 'resume' ? <button className="btn primary" onClick={T.closeView}>{t('続ける')}</button> : <button className="btn primary" disabled={!!s.busy} onClick={() => void T.start(l.id)}>{t(r ? (s.results[l.id] ? '見直す' : '再開') : '始める')}</button>}{r && <button className="btn" disabled={!!s.busy} title={t('練習プロジェクトを作り直します')} onClick={() => void T.start(l.id, true)}>{t('やり直す')}</button>}</div>; })}</div>{s.busy && <p role="status">{t(s.busy)}…</p>}</Dialog>;
}

type Check = { ok: boolean | null; name: string; text: string; fix?: { label: string; on: () => void } };
/** 音が通る順に、トラックから出力先のグループをたどる(マスターは含めない) */
const route = (d: Project, id: string, mid: string) => { const out: Track[] = []; for (let i = id; i && i !== mid && d.tracks[i] && out.length < 32; i = d.tracks[i].output) out.push(d.tracks[i]); return out; };
/** 音が出るまでの道筋を、入口から順に確かめる。最初に引っかかった所が原因の候補になる */
export function diagnose(d: Project, track: string | null, a: { enabled: boolean; loading: number; peak: Record<string, number> }, notReady: string | null): Check[] {
  const tr = track ? d.tracks[track] : null, mid = masterId(d), solo = Object.entries(d.tracks).filter(([, x]) => x.solo), way = track ? route(d, track, mid) : [], m = way.find(x => x.mute), mut = m ? `「${m.name}」` : d.tracks[mid]?.mute ? 'マスター' : null, out = tr && solo.length && !['group', 'fx', 'master'].includes(tr.type) && !way.some(x => x.solo) ? solo.map(([, x]) => x.name).join('、') : null, pt = track ? a.peak[track] ?? 0 : 0, pm = a.peak[mid] ?? 0;
  return [
    { ok: a.enabled, name: '音声エンジン', text: a.enabled ? '動いています。' : 'まだ動いていません。ブラウザは、クリックするまで音を止めています。' },
    { ok: notReady ? false : a.loading ? null : true, name: '素材の読み込み', text: notReady ? `「${notReady}」が導入されていません。右の「音源」から導入できます。` : a.loading ? `読み込んでいます(残り${a.loading})。` : '終わっています。' },
    { ok: !mut && !out, name: 'ミュートとソロ', text: mut ? `${mut}がミュートされています。この画面を閉じて、そのトラックの「M」を押すと解除できます。` : out ? `「${out}」がソロになっているため、ほかの音が消えています。この画面を閉じて、そのトラックの「S」を押すと解除できます。` : '音を止めているものはありません。' },
    { ok: !tr ? null : pt > AUDIBLE ? true : null, name: 'トラックのメーター', text: !tr ? 'トラックが選ばれていません。この画面を閉じて、左のトラック名を押して選びましょう。' : pt > AUDIBLE ? `「${tr.name}」から音が出ました。` : `「${tr.name}」から音が出ていません。下のボタンで鳴らしてみましょう。${tr.volume_db < -50 ? '音量がとても小さくなっています。' : ''}` },
    { ok: pm > AUDIBLE ? true : null, name: 'マスターのメーター', text: pm > AUDIBLE ? 'DJTK17-DTMからは音が出ました。聞こえない時は、パソコンの出力先(スピーカーやイヤホン)と音量、ブラウザのタブの消音を確かめてください。' : pt > AUDIBLE ? 'トラックの音が届いていません。マスターの音量と、トラックの出力先を確かめましょう。' : 'まだ音が届いていません。' },
  ];
}
function SoundCheck() {
  const t = useT(), d = useProject(s => s.doc)!, sel = useUI(s => s.trackId), playable = (i: string | null) => !!i && !!d.tracks[i]?.instrument, track = sel ?? Object.keys(d.tracks).find(i => playable(i)) ?? null, [, re] = useState(0), hold = useRef<Record<string, number>>({}), [bad, setBad] = useState<string | null>(null), pk = d.tracks[track ?? '']?.instrument, pid = pk?.type === 'pack' ? pk.instrument_id : null;
  // 案内を読んでいる間に消えないよう、開いてからの最大値を残す。曲が変わったら測り直す
  useEffect(() => { hold.current = {}; }, [d, track]); useEffect(() => { const f = (m: Record<string, number[]>) => { for (const k in m) hold.current[k] = Math.max(hold.current[k] ?? 0, m[k][0], m[k][1]); }, i = setInterval(() => { if (audio.enabled) f(audio.meters); re(x => x + 1); }, 100), off = audio.on('meters', f); return () => { clearInterval(i); off(); }; }, []);
  useEffect(() => { let on = true; setBad(null); if (pid) api.get(`/instruments/${encodeURIComponent(pid)}`).then(x => on && setBad(x.status === 'ready' ? null : x.name_ja ?? pid)).catch(() => {}); return () => { on = false; }; }, [pid]);
  const list = diagnose(d, track, { enabled: audio.enabled, loading: audio.loading, peak: hold.current }, bad), first = list.findIndex(x => x.ok === false);
  const tk = d.tracks[track ?? ''], zones = Object.values(d.samplers[tk?.sampler_id ?? '']?.zones ?? {}), clip = tk?.type === 'audio' ? Object.values(d.clips).filter(c => c.track_id === track && !c.muted).sort((a, b) => a.start - b.start)[0] : undefined, can = playable(track) || !!zones.length || !!clip, [busy, setBusy] = useState(false);
  // 音源は1音、オーディオトラックは最初のクリップの頭を鳴らす。再生中はそのまま聴けるので何もしない
  const hear = () => T.tryOut(async () => { if (!track) return; setBusy(true); try { await audio.enable(); await audio.ready(4000); const rest = (ms: number) => new Promise(r => setTimeout(r, ms)); if (clip) { if (audio.playing) return; const at = audio.tick(); await audio.play(clip.start); await rest(1500); audio.stop(); audio.seek(at); } else { const p = zones.length ? Math.max(zones[0].key_low, Math.min(zones[0].key_high, zones[0].root_note)) : pid && packs[pid]?.pads?.[0]?.note || 72; audio.noteOn(track, p, 90); await rest(400); audio.noteOff(track, p); await rest(200); } } finally { setBusy(false); } });
  return <Dialog title={t('音が出ない時の確認')} onClose={T.closeView} width={500} footer={<><button className="btn primary mr-auto" disabled={!can || busy} title={t(can ? '選んでいるトラックの音源を短く鳴らします' : '音源かクリップのあるトラックを選ぶと使えます')} onClick={() => void run(hear())}>{t('試しに鳴らす')}</button><button className="btn" onClick={T.closeView}>{t('閉じる')}</button></>}>
    <ol className="flex flex-col gap-2 leading-5" data-testid="sound-check">{list.map((x, i) => <li key={x.name} className={`flex gap-2 rounded border p-2 ${i === first ? 'border-warn' : 'border-grid'}`}><b className={`w-16 shrink-0 whitespace-nowrap ${x.ok ? 'text-play' : x.ok === false ? 'text-warn' : 'text-dim'}`}>{x.ok ? '✓ OK' : x.ok === false ? '✕ ' + t('原因') : '○ ' + t('未確認')}</b><div className="flex-1"><b>{i + 1}. {x.name}</b><p>{x.text}</p>{i === 0 && !x.ok && <button className="btn mt-1" onClick={() => void run(audio.enable())}>{t('音声を有効にする')}</button>}</div></li>)}</ol></Dialog>;
}
