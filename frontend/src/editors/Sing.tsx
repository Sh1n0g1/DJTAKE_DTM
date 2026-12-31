import { useEffect, useMemo, useRef, useState } from 'react';
import { api, raw, waitJob } from '../api/client.ts';
import { useT } from '../i18n.ts';
import { Markdown } from '../shell/Markdown.tsx';
import { useProject } from '../stores/project.ts';
import { fail } from '../stores/ui.ts';
import { Loading } from '../components/Spinner.tsx';
interface Voice { style_id: number; singer: string; style: string }
interface Config { available: boolean; reason: string | null; default_style_id: number; singers: Voice[] }
const KEY = 'waveforge-voice', COMMAND = 'docker compose --profile vocal up -d voicevox';
interface Kind { id: string; name: string; range: string }
const label = (v: Voice) => v.style === 'ノーマル' ? v.singer : `${v.singer} (${v.style})`;
/** 試聴。同時に鳴るのは1つだけ。初めて聴く声は、エンジンが作るまで数秒かかる */
function useSample() {
  const [now, setNow] = useState<{ key: string; wait: boolean } | null>(null), el = useRef<HTMLAudioElement | null>(null), want = useRef('');
  const stop = () => { want.current = ''; el.current?.pause(); if (el.current) URL.revokeObjectURL(el.current.src); el.current = null; setNow(null); };
  const play = async (id: number, kind: string) => {
    const key = `${id}/${kind}`, same = want.current === key; stop(); if (same) return; want.current = key; setNow({ key, wait: true });
    try { const b = await (await raw('GET', `/vocal/samples/${key}`)).blob(); if (want.current !== key) return; const a = el.current = new Audio(URL.createObjectURL(b)); a.onended = stop; await a.play(); if (want.current === key) setNow({ key, wait: false }); }
    catch (e) { if (want.current === key) { stop(); fail(e); } }
  };
  useEffect(() => stop, []); return { now, play };
}
/** 歌詞を歌わせて、オーディオトラックに置く (backend: services/vocal.py) */
export function Sing({ clip, total }: { clip: string; total: number }) {
  const T = useT(), pid = useProject(s => s.id)!, [cfg, setCfg] = useState<Config | null>(null), [id, setId] = useState<number | null>(null), [mute, setMute] = useState(true), [prog, setProg] = useState<number | null>(null), [res, setRes] = useState<any>(null), [terms, setTerms] = useState<{ policy: string; credit: string | null } | null>(null), [open, setOpen] = useState(false), [list, setList] = useState(false), [kinds, setKinds] = useState<Kind[]>([]), { now, play } = useSample(), row = useRef<HTMLDivElement>(null);
  const check = () => { setCfg(null); api.get('/vocal').then((c: Config) => { setCfg(c); const saved = Number(localStorage.getItem(KEY)); setId(c.singers.some(s => s.style_id === saved) ? saved : c.default_style_id); }).catch(e => { setCfg({ available: false, reason: null, default_style_id: 0, singers: [] }); fail(e); }); };
  useEffect(check, []); useEffect(() => { setTerms(null); if (!open || !id) return; let on = true; api.get(`/vocal/singers/${id}`).then(r => on && setTerms(r)).catch(fail); return () => { on = false; }; }, [open, id]);
  const groups = useMemo(() => { const m = new Map<string, Voice[]>(); for (const s of cfg?.singers ?? []) m.set(s.singer, [...m.get(s.singer) ?? [], s]); return [...m]; }, [cfg]);
  useEffect(() => { void api.get('/vocal/samples').then(r => setKinds(r.kinds)).catch(() => {}); }, []); useEffect(() => { if (list) row.current?.scrollIntoView({ block: 'nearest' }); }, [list]);
  const pick = (v: number) => { setId(v); localStorage.setItem(KEY, String(v)); };
  const tests = (v: Voice) => kinds.map(k => { const key = `${v.style_id}/${k.id}`, on = now?.key === key; return <button key={k.id} className={`btn ${on ? 'on' : ''}`} aria-pressed={on} aria-label={T('{v}の試聴: {k}', { v: label(v), k: T(k.name) })} title={`${T(k.name)} ${k.range}`} onClick={() => void play(v.style_id, k.id)}>{on ? now!.wait ? '…' : '■' : '▶'} {T(k.name)}</button>; });
  const go = async () => { setRes(null); setProg(0); try { const j = await api.post(`/projects/${pid}/vocal`, { clip_id: clip, style_id: id, mute_source: mute }); setRes(await waitJob(j.id, setProg)); } catch (e) { fail(e); } finally { setProg(null); } };
  if (!cfg) return <p className="lbl">{T('歌声エンジンを確認しています…')}</p>;
  if (!cfg.available) return <div className="flex flex-wrap items-center gap-1" data-testid="sing-off"><button className="btn primary" disabled>{T('歌声を作る')}</button><span className="lbl">{T('歌声エンジンが動いていません。次のコマンドで起動できます(初回は約2.1GBのダウンロード)')}</span><code className="num select-text bg-line px-1" data-selectable>{COMMAND}</code><button className="btn" onClick={check}>{T('もう一度確認')}</button></div>;
  return <div className="flex flex-col gap-1" data-testid="sing"><div className="flex flex-wrap items-center gap-1"><select aria-label={T('歌声')} value={id ?? ''} disabled={prog !== null} onChange={e => pick(+e.target.value)}>{groups.map(([n, vs]) => <optgroup key={n} label={n}>{vs.map(v => <option key={v.style_id} value={v.style_id}>{label(v)}</option>)}</optgroup>)}</select><button className="btn" aria-expanded={list} onClick={() => setList(!list)}>{T('声を聴き比べる')}</button>
    <button className="btn primary" disabled={prog !== null || !total} onClick={() => void go()}>{prog === null ? T('歌声を作る') : T('歌声を作っています… {n}%', { n: Math.round(prog * 100) })}</button><label className="flex items-center gap-1"><input type="checkbox" checked={mute} onChange={e => setMute(e.target.checked)} />{T('元のトラックをミュート')}</label><button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{T('規約とクレジット')}</button>
    {res && <span role="status" data-testid="sing-done"><span className="text-play">✓ {T(res.replaced ? '前の歌声を置き換えました' : '歌声を曲に入れました')}</span>{!!res.filled && ` / ${T('歌詞のない音符 {n}個は「ら」で歌いました', { n: res.filled })}`}{!!res.dropped && ` / ${T('重なった音 {n}個は歌っていません', { n: res.dropped })}`} / {T('公開する時の表記')}: <span className="select-text" data-selectable>{res.credit ?? T('規約の文面で確認してください')}</span></span>}</div>
    {list && <div className="border border-grid rounded p-1 max-h-[min(12rem,12vh)] overflow-auto" data-testid="sing-voices"><p className="lbl">{T('どの声も同じ音で歌います。初めて聴く声は、作るのに数秒かかります')}</p>{cfg.singers.map(v => <div key={v.style_id} ref={v.style_id === id ? row : undefined} className="flex flex-wrap items-center gap-1 py-0.5" data-voice={v.style_id}><span className={`w-48 truncate ${v.style_id === id ? 'text-play' : ''}`} title={label(v)}>{label(v)}</span>{tests(v)}<button className="btn" disabled={v.style_id === id || prog !== null} aria-label={T('{v}を選ぶ', { v: label(v) })} onClick={() => pick(v.style_id)}>{v.style_id === id ? T('選択中') : T('選ぶ')}</button></div>)}</div>}
    {open && <div className="border border-grid rounded p-2 max-h-28 overflow-auto select-text" data-selectable data-testid="sing-terms">{terms ? <Markdown text={terms.policy} /> : <Loading text={T('読み込んでいます…')} />}</div>}</div>;
}
