import { useEffect, useMemo, useRef, useState } from 'react';
import { Login } from '../account/Login.tsx';
import { isPublic, useSession } from '../account/session.ts';
import { API, api, ensureSession, waitJob } from '../api/client.ts';
import { sections } from '../editors/lyrics.ts';
import { useT } from '../i18n.ts';
import { makeEta } from '../shell/eta.ts';
import { openProject, tempo, useProject } from '../stores/project.ts';
import { Spinner } from '../components/Spinner.tsx';
import { openEditor } from './device.ts';
import './en.ts';

/** スマホの再生専用画面。その場で音を合成すると重い曲で途切れるため、サーバーが engine/ で書き出したMP3を鳴らす (POST /projects/{id}/listen) */
interface Song { url: string; revision: number; duration_sec: number; missing_assets: string[] }
/** 案内を閉じたことを、このブラウザで覚える */
const NOTE = 'waveforge-phone-note';
const BARS = 28, LOW = 45, HIGH = 16000, clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 鳴っている音の、周波数ごとの大きさ。levelsは0〜1を書き込む */
function useSpectrum(el: React.RefObject<HTMLAudioElement | null>) {
  const g = useRef<{ ctx: AudioContext; an: AnalyserNode; buf: Uint8Array<ArrayBuffer> } | null>(null);
  useEffect(() => () => { void g.current?.ctx.close(); g.current = null; }, []);
  return {
    /** 再生ボタンを押した中で呼ぶ(iPhoneは、操作の外で始めた音を止める) */
    wake: () => {
      if (!g.current && el.current) {
        const s = (navigator as any).audioSession; if (s) s.type = 'playback'; // iPhoneの消音スイッチが入っていても鳴らす
        const ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 4096; an.minDecibels = -80; an.maxDecibels = -18; an.smoothingTimeConstant = .75;
        ctx.createMediaElementSource(el.current).connect(an); an.connect(ctx.destination); g.current = { ctx, an, buf: new Uint8Array(an.frequencyBinCount) };
      }
      return g.current?.ctx.resume();
    },
    read: (levels: Float32Array) => {
      const x = g.current; if (!x) return; x.an.getByteFrequencyData(x.buf); const hz = x.ctx.sampleRate / x.an.fftSize;
      for (let i = 0; i < BARS; i++) { const a = LOW * (HIGH / LOW) ** (i / BARS) / hz, b = LOW * (HIGH / LOW) ** ((i + 1) / BARS) / hz; let v = 0; for (let k = Math.floor(a); k < Math.max(Math.floor(a) + 1, b); k++) v = Math.max(v, x.buf[k] ?? 0); levels[i] = v / 255; }
    },
  };
}
function paint(c: HTMLCanvasElement, levels: Float32Array) {
  const d = devicePixelRatio || 1, w = c.clientWidth * d, h = c.clientHeight * d; if (!w || !h) return; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d')!, step = w / BARS, seg = 6 * d, gap = 2 * d, n = Math.max(1, Math.floor(h / (seg + gap))); g.clearRect(0, 0, w, h);
  for (let i = 0; i < BARS; i++) { const on = Math.round(levels[i] * n); for (let k = 0; k < n; k++) { g.fillStyle = k >= on ? '#3D2340' : k > n * .72 ? '#FF00CC' : k > n * .45 ? '#8B5CF6' : '#00FFE1'; g.fillRect(i * step + gap / 2, h - (k + 1) * (seg + gap) + gap, step - gap, seg); } }
}

export default function Player() {
  const t = useT(), login = useSession(s => s.info?.mode === 'public' && !s.info.user), id = useProject(s => s.id), doc = useProject(s => s.doc), revision = useProject(s => s.revision), opening = useProject(s => s.opening);
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null), [err, setErr] = useState(''), [again, retry] = useState(0), [note, setNote] = useState(() => !localStorage.getItem(NOTE));
  const [song, setSong] = useState<Song | null>(null), [ready, setReady] = useState({ p: 0, eta: null as number | null }), [playing, setPlaying] = useState(false), [wait, setWait] = useState(false), [at, setAt] = useState(0), [line, setLine] = useState('');
  const el = useRef<HTMLAudioElement>(null), canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), levels = useRef(new Float32Array(BARS)), sp = useSpectrum(el), words = useMemo(() => doc ? sections(doc) : [], [doc]);

  const boot = async () => {
    setErr(''); await ensureSession(); const all = (await api.get('/projects')).projects.filter((p: any) => !p.practice); setList(all);
    const last = localStorage.getItem('waveforge-last'), p = all.find((x: any) => x.id === last) ?? all[0]; if (p) await openProject(p.id);
  };
  useEffect(() => { boot().catch(e => setErr(e.message)); }, []);
  // 曲を選んだら、聴ける形にしておく。編集のたびに作り直さないよう、revisionは見ない
  useEffect(() => {
    if (!id) return; let dead = false, job: string | null = null; const eta = makeEta(); setSong(null); setErr(''); setAt(0); setLine(''); setPlaying(false); setWait(false); setReady({ p: 0, eta: null });
    (async () => {
      const j = await api.post(`/projects/${id}/listen`); if (j.status !== 'done') { job = j.id; if (dead) return void api.del(`/jobs/${j.id}`).catch(() => {}); }
      const r = j.status === 'done' ? j.result : await waitJob(j.id, p => { if (!dead) setReady({ p, eta: eta(p, performance.now()) }); }); job = null; if (!dead) setSong(r);
    })().catch(e => { job = null; if (!dead) setErr(e.message); });
    return () => { dead = true; if (job) void api.del(`/jobs/${job}`).catch(() => {}); };
  }, [id, again]);

  const where = (sec: number) => { const k = tempo().toTick(sec), s = words.find(x => k >= x.start && k < x.end), i = s ? s.lines.findLastIndex(l => l.tick <= k) : -1; return s && i >= 0 ? `${s.id}/${i}` : ''; };
  useEffect(() => {
    let raf = 0; const tick = () => {
      const c = canvas.current, a = el.current, l = levels.current; if (playing && a) { sp.read(l); setAt(Math.floor(a.currentTime * 4) / 4); setLine(where(a.currentTime)); } else for (let i = 0; i < BARS; i++) l[i] *= .88;
      if (c) paint(c, l); if (playing || l.some(v => v > .01)) raf = requestAnimationFrame(tick);
    };
    tick(); return () => cancelAnimationFrame(raf);
  }, [playing, words, song]);
  useEffect(() => { const b = box.current, l = b?.querySelector('[aria-current=true]'); if (!b || !l) return; const r = l.getBoundingClientRect(), q = b.getBoundingClientRect(); b.scrollTo({ top: b.scrollTop + r.top - q.top - (b.clientHeight - r.height) / 2, behavior: still() ? 'auto' : 'smooth' }); }, [line]);
  useEffect(() => { if (doc && 'mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: doc.name, artist: 'DJTK17-DTM', artwork: [{ src: '/logo.png' }] }); }, [doc?.name]);

  if (login) return <Login />;
  const toggle = () => { const a = el.current; if (!a || !song) return; if (!a.paused) return a.pause(); void sp.wake(); a.play().catch(e => { if (e.name !== 'AbortError') setErr(t('音を読み込めませんでした。もう一度お試しください。')); }); };
  const seek = (s: number) => { if (el.current && song) { el.current.currentTime = s; setAt(s); setLine(where(s)); } };
  const leave = () => void fetch(API + '/auth/logout', { method: 'POST' }).finally(() => location.replace('/'));
  /** 曲を開く・音を作る・通信を待つ間は、再生ボタンのまわりで輪を回す */
  const busy = !err && (opening || !song && !(list && !list.length) || wait);
  const out = isPublic() && <button className="text-dim underline text-[13px] h-10" onClick={leave}>{t('ログアウト')}</button>;
  return <div className="h-dvh overflow-y-auto flex flex-col gap-3 p-4 text-[15px] leading-6">
    {note ? <section className="relative bg-bar border border-grid rounded-lg p-3 flex flex-col gap-1.5 shrink-0"><h1 className="font-semibold text-[16px] pr-10">{t('PCのブラウザで開いてください')}</h1>
      <button aria-label={t('案内を閉じる')} className="absolute top-0 right-0 w-11 h-11 grid place-items-center text-dim" onClick={() => { localStorage.setItem(NOTE, '1'); setNote(false); }}><svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg></button>
      <p className="text-dim text-[13px] leading-5">{t('スマホでは再生だけができます。曲の編集は、PC版のGoogle ChromeまたはMicrosoft Edgeをご利用ください。')}</p>
      <div className="flex items-center gap-4"><button className="btn !h-10 text-[14px] flex-1" onClick={openEditor}>{t('編集画面を開く')}</button>{out}</div></section>
      : <div className="flex justify-end gap-5 shrink-0 -my-2"><button className="text-dim underline text-[13px] h-10" onClick={openEditor}>{t('編集画面を開く')}</button>{out}</div>}
    {list && !list.length ? <p className="flex-1 grid place-items-center text-center text-dim">{t('まだ曲がありません。PCのブラウザで曲を作ると、ここで聴けます。')}</p> : <>
      <select aria-label={t('曲を選ぶ')} className="!h-12 !text-[17px] font-semibold shrink-0 w-full" value={id ?? ''} disabled={!list} onChange={e => void openProject(e.target.value).catch(x => setErr(x.message))}>{list?.map(p => <option key={p.id} value={p.id}>{p.id === id && doc ? doc.name : p.name}</option>)}</select>
      <canvas ref={canvas} role="img" aria-label={t('音の高さごとの大きさ')} className={'w-full shrink-0 ' + (words.length ? 'h-24' : 'h-44')} />
      {!!words.length && <div ref={box} role="region" aria-label={t('歌詞')} tabIndex={0} className="flex-1 min-h-20 overflow-y-auto bg-panel rounded-lg p-3 text-[18px] leading-8">{words.map(s => <section key={s.id} className="mb-4"><h2 className="text-dim text-[12px] leading-5">{s.name}</h2>
        {s.lines.map((l, i) => { const on = line === `${s.id}/${i}`; return <button key={i} aria-current={on} className={'block w-full text-left break-words rounded px-2 ' + (on ? 'text-accent font-bold bg-bar' : '')} onClick={() => seek(tempo().toSec(l.tick))}>{l.text}</button>; })}</section>)}</div>}
      {!words.length && <div className="flex-1" />}
      <section className="shrink-0 flex flex-col gap-1">
        {err ? <><p role="alert" className="text-rec">{err}</p><button className="btn !h-11" onClick={() => id ? retry(n => n + 1) : void boot().catch(e => setErr(e.message))}>{t('もう一度試す')}</button></>
          : !song && <div role="status"><p>{id ? `${t('再生の準備をしています')} ${Math.round(ready.p * 100)}%` : t('読み込んでいます…')}{ready.eta !== null && <span className="text-dim"> {t('残り約{n}秒', { n: ready.eta })}</span>}</p>{id && <><div className="h-1.5 bg-line rounded my-2"><div className="h-full bg-accent rounded" style={{ width: `${ready.p * 100}%` }} /></div><p className="text-dim text-[13px]">{t('曲を編集した後は、最初の1回だけ時間がかかります。')}</p></>}</div>}
        {song && revision > song.revision && <button className="btn !h-11" onClick={() => { el.current?.pause(); retry(n => n + 1); }}>{t('PCで曲が変わりました。新しい音にする')}</button>}
        {!!song?.missing_assets.length && <p className="text-warn text-[13px]">{t('見つからない素材があるため、一部の音が鳴りません。')}</p>}
        <input type="range" aria-label={t('再生位置')} aria-valuetext={clock(at)} className="w-full !h-8" min={0} max={song?.duration_sec ?? 1} step={.1} value={at} disabled={!song} onChange={e => seek(+e.target.value)} />
        <div className="grid grid-cols-[1fr_auto_1fr] items-center py-2"><span className="num text-dim">{clock(at)}</span>
          <div className="relative"><button aria-label={playing ? t('一時停止') : t('再生')} disabled={!song || opening} onClick={toggle} className="w-16 h-16 rounded-full grid place-items-center bg-[#FF00CC] text-[#09080F]"><svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor" aria-hidden="true">{playing ? <path d="M6 4h4v16H6zM14 4h4v16h-4z" /> : <path d="M8 4.5v15l12-7.5z" />}</svg></button>{busy && <Spinner size={80} className="absolute -inset-2 pointer-events-none" />}</div>
          <span className="num text-dim text-right">{song ? clock(song.duration_sec) : ''}</span></div></section></>}
    <audio ref={el} src={song ? song.url + '?inline=true' : undefined} preload="auto" onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); setWait(false); }} onWaiting={() => setWait(true)} onPlaying={() => setWait(false)} onSeeked={() => setWait(false)} onEnded={() => { setPlaying(false); seek(0); }} onError={() => song && setErr(t('音を読み込めませんでした。もう一度お試しください。'))} />
  </div>;
}
