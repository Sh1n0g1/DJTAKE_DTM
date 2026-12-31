import { barPosition, bars, projectEndTick, TempoMap, type Project } from '@engine';
import { useEffect, useMemo, useRef, useState } from 'react';
import { raw } from '../api/client.ts';
import { Num } from '../components/controls.tsx';
import { Spinner } from '../components/Spinner.tsx';
import { sections } from '../editors/lyrics.ts';
import { useT } from '../i18n.ts';
import { orderedTracks } from '../stores/project.ts';
import { toast } from '../stores/ui.ts';

export interface Span { bar0: number; bar1: number; sec0: number; sec1: number }
/** 曲の小節の数。最後の音が入っている小節まで */
export const lastBar = (d: Project) => barPosition(d.time_signatures, Math.max(0, projectEndTick(d) - 1)).bar;
export const firstSpan = (d: Project): Span => { const tm = new TempoMap(d.tempo_map), n = lastBar(d); return { bar0: 1, bar1: Math.min(n, 8), sec0: 0, sec1: Math.min(30, Math.max(1, Math.floor(tm.toSec(projectEndTick(d))))) }; };
/** 小節の頭のtick。最後の小節より後ろは、最後の小節の終わり */
export function barTick(d: Project, bar: number): number {
  let at = 0; for (const b of bars(d.time_signatures, 0, Infinity)) { at = b.barStart; if (b.bar >= bar) break; } return at;
}
/** 範囲の指定をtickにする。小節は「bar1の終わりまで」 */
export function spanTicks(d: Project, kind: 'bars' | 'seconds', s: Span): { start: number; end: number } {
  if (kind === 'bars') return { start: barTick(d, s.bar0), end: barTick(d, s.bar1 + 1) };
  const tm = new TempoMap(d.tempo_map); return { start: tm.toTick(s.sec0), end: tm.toTick(s.sec1) };
}
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;

/** 「小節で指定」「秒で指定」の入力欄 */
export function SpanFields({ d, kind, v, set }: { d: Project; kind: 'bars' | 'seconds'; v: Span; set: (x: Partial<Span>) => void }) {
  const t = useT(), n = lastBar(d), tm = new TempoMap(d.tempo_map), r = spanTicks(d, kind, v), a = tm.toSec(r.start), b = tm.toSec(r.end), end = Math.ceil(tm.toSec(projectEndTick(d)) * 10) / 10;
  return <div className="pl-[138px] flex flex-col gap-1" data-testid="span"><div className="flex items-center gap-1.5">{kind === 'bars'
    ? <><Num className="w-16" label={t('開始の小節')} digits={0} min={1} max={n} value={v.bar0} onChange={x => { const k = Math.round(x); set({ bar0: k, bar1: Math.max(k, v.bar1) }); }} />{t('小節目から')}<Num className="w-16" label={t('終わりの小節')} digits={0} min={1} max={n} value={v.bar1} onChange={x => { const k = Math.round(x); set({ bar1: k, bar0: Math.min(k, v.bar0) }); }} />{t('小節目の終わりまで')}</>
    : <><Num className="w-20" label={t('開始の秒')} digits={1} min={0} max={Math.max(0, end - .5)} value={v.sec0} onChange={x => set({ sec0: x, sec1: Math.max(x + .5, v.sec1) })} />{t('秒から')}<Num className="w-20" label={t('終わりの秒')} digits={1} min={.5} max={end} value={v.sec1} onChange={x => set({ sec1: x, sec0: Math.max(0, Math.min(x - .5, v.sec0)) })} />{t('秒まで')}</>}</div>
    <p className="num text-dim">{clock(a)} 〜 {clock(b)} ({t('長さ {n}秒', { n: (b - a).toFixed(1) })})</p></div>;
}

export interface VideoOpts { orientation: 'landscape' | 'portrait'; /** nullなら向きに合わせる(縦は円、横は棒)。選び直したら、向きを変えても保つ */ style: 'bars' | 'circle' | 'clips' | null; title: string; author: string; lyrics: string; /** 正方形にしたJPEG(data URL)。空なら無し */ artwork: string }
export const styleOf = (v: Pick<VideoOpts, 'orientation' | 'style'>) => v.style ?? (v.orientation === 'portrait' ? 'circle' : 'bars');
/** 画像の中央を正方形に切り抜き、1080×1080までに縮める */
export async function squareArt(f: Blob): Promise<string> {
  const b = await createImageBitmap(f), s = Math.min(b.width, b.height), n = Math.min(1080, s), c = document.createElement('canvas'); if (s < 64) throw new Error('small'); c.width = c.height = n; const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.fillStyle = '#0D0614'; g.fillRect(0, 0, n, n); g.drawImage(b, (b.width - s) / 2, (b.height - s) / 2, s, s, 0, 0, n, n); b.close(); return c.toDataURL('image/jpeg', .92);
}
/** 'auto'=自動、'off'=出さない、それ以外はトラックのID */
export const lyricBody = (v: string) => v === 'off' ? { lyrics: false } : v === 'auto' ? { lyrics: true } : { lyrics: true, lyrics_track_id: v };
const F = ({ l, children }: { l: string; children: React.ReactNode }) => <label className="grid grid-cols-[130px_1fr] items-center gap-2"><span className="text-dim">{l}</span>{children}</label>;
export function VideoFields({ d, v, set }: { d: Project; v: VideoOpts; set: (x: Partial<VideoOpts>) => void }) {
  const file = useRef<HTMLInputElement>(null), load = (f?: File) => { if (f) void squareArt(f).then(artwork => set({ artwork }), () => toast(t('画像を読めません。一辺が64ピクセル以上の、JPEG・PNG・WebPの画像を選んでください'), 'error')); };
  const t = useT(), tracks = useMemo(() => { const has = new Set(sections(d).map(s => s.track)); return orderedTracks(d).filter(([i]) => has.has(i)); }, [d]);
  const pick = <K extends 'orientation' | 'style'>(k: K, name: string, now: VideoOpts[K], list: [NonNullable<VideoOpts[K]>, string][]) => <div className="grid grid-cols-[130px_1fr] items-center gap-2"><span className="text-dim">{name}</span><div role="radiogroup" aria-label={name} className="flex gap-1">{list.map(([x, n]) => <button key={x} role="radio" aria-checked={now === x} className={'btn flex-1 ' + (now === x ? 'on' : '')} onClick={() => set({ [k]: x } as Partial<VideoOpts>)}>{n}</button>)}</div></div>;
  return <>
    {pick('orientation', t('向き'), v.orientation, [['landscape', t('横動画 (1920×1080)')], ['portrait', t('縦動画 (1080×1920)')]])}
    {pick('style', t('中央の絵'), styleOf(v), [['circle', t('サークル')], ['bars', t('バー')], ['clips', t('クリップ')]])}
    <p className="pl-[138px] text-dim leading-4">{styleOf(v) === 'clips' ? t('鳴っているクリップの波形と音符が流れます。複数ある時は、縦に詰めて並べます。') : t('曲の音に合わせて動くエコライザーです。')}</p>
    <F l={t('タイトル')}><input value={v.title} maxLength={200} placeholder={t('空なら出しません')} onChange={e => set({ title: e.target.value })} /></F>
    <F l={t('作者')}><input value={v.author} maxLength={200} placeholder={t('空なら出しません')} onChange={e => set({ author: e.target.value })} /></F>
    <div className="grid grid-cols-[130px_1fr] items-center gap-2" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); e.stopPropagation(); load(e.dataTransfer.files[0]); }}><span className="text-dim">{t('アートワーク')}</span><div className="flex items-center gap-2">{v.artwork && <img src={v.artwork} alt="" className="w-10 h-10 rounded" />}<button className="btn" onClick={() => file.current!.click()}>{v.artwork ? t('画像を替える…') : t('画像を選ぶ…')}</button>{v.artwork && <button className="btn" onClick={() => set({ artwork: '' })}>{t('外す')}</button>}<input ref={file} type="file" hidden data-testid="artwork" accept="image/jpeg,image/png,image/webp" onChange={e => { load(e.target.files?.[0]); e.target.value = ''; }} /></div>
      <p className="col-start-2 text-dim leading-4">{t('サムネ用。動画の最初の約1秒に、タイトル・作者と一緒に出します。正方形でなければ中央を使います。')}</p></div>
    <F l={t('歌詞')}><select value={tracks.length ? v.lyrics : 'off'} disabled={!tracks.length} onChange={e => set({ lyrics: e.target.value })}>{tracks.length > 0 && <option value="auto">{t('下に出す')}</option>}{tracks.length > 1 && tracks.map(([i, x]) => <option key={i} value={i}>{t('「{n}」の歌詞を出す', { n: x.name })}</option>)}<option value="off">{tracks.length ? t('出さない') : t('この曲には歌詞がありません')}</option></select></F>
  </>;
}
/** 出来上がりの見本。入力が止まってから作り直す */
export function VideoPreview({ id, rev, video, art }: { id: string; rev: number; video: object; art: string }) {
  const [main, setMain] = useState(false), cover = !!art && !main, body = JSON.stringify({ ...video, cover }); useEffect(() => setMain(false), [art]);
  const t = useT(), [img, setImg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(true);
  useEffect(() => {
    const c = new AbortController(); setBusy(true);
    const h = setTimeout(() => void raw('POST', `/projects/${id}/video-still`, JSON.parse(body), { signal: c.signal }).then(r => r.blob()).then(b => { if (!c.signal.aborted) { setImg(URL.createObjectURL(b)); setErr(''); setBusy(false); } }).catch(e => { if (!c.signal.aborted) { setErr(e.message); setBusy(false); } }), 350);
    return () => { clearTimeout(h); c.abort(); };
  }, [id, rev, body]);
  useEffect(() => () => { if (img) URL.revokeObjectURL(img); }, [img]);
  return <figure className="flex flex-col gap-1 w-[320px] shrink-0">{art && <div role="radiogroup" aria-label={t('見本に出す場面')} className="flex gap-1">{([[false, t('最初の画面')], [true, t('その後')]] as const).map(([x, n]) => <button key={n} role="radio" aria-checked={main === x} className={'btn flex-1 ' + (main === x ? 'on' : '')} onClick={() => setMain(x)}>{n}</button>)}</div>}<div className="relative bg-app rounded grid place-items-center h-[400px] overflow-hidden">{img && !err && <img src={img} alt={t('動画の見本')} className={'max-w-full max-h-[400px] ' + (busy ? 'opacity-50' : '')} />}{err && <p className="text-rec p-3">{err}</p>}{busy && <span className="absolute inset-0 grid place-items-center"><Spinner size={18} /></span>}</div>
    <figcaption className="text-dim leading-4">{(video as { style?: string }).style === 'clips' ? t('配置の見本です。書き出した動画では、クリップが曲に合わせて流れます。') : t('文字の配置の見本です。書き出した動画では、エコライザーが曲に合わせて動きます。')}</figcaption></figure>;
}
