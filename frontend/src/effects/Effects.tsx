/** エフェクト講座の画面。一覧と、エフェクトごとの1ページ。 */
import { spec } from '@engine';
import { useEffect, useRef, type ReactNode } from 'react';
import { audio } from '../audio/engine.ts';
import { Param } from '../components/controls.tsx';
import { useAt, useFrame } from '../course/views.tsx';
import { fxLabel } from '../editors/EffectRack.tsx';
import { useT } from '../i18n.ts';
import { useUI } from '../stores/ui.ts';
import { BAR, DEMOS, voicesOf } from './data.ts';
import { full, homeOf, mainOf, type Take } from './demo.ts';
import './en.ts';
import { GROUPS, LESSONS, type Lesson } from './lessons.ts';
import { BANDS, COLS, F0, F1, type Look } from './look.worker.ts';
import { FIT, PLACES, WHERE, type Place } from './places.ts';
import * as E from './store.ts';

const NAME: Record<Take, string> = { dry: 'なし', good: 'ちょうどよい', much: '効きすぎ', mine: '自分の設定' };
const MIX = { type: 'float', label: 'Mix', label_ja: 'Mix', default: 1, min: 0, max: 1, unit: '' } as const;
const Box = ({ n, title, done, id, children }: { n: number; title: string; done?: boolean; id: string; children: ReactNode }) => <section data-testid={'fx-' + id} className="rounded border border-grid bg-line p-3 flex flex-col gap-2"><h2 className="text-[15px] font-bold flex items-center gap-2"><span className="num w-6 h-6 rounded-full grid place-items-center bg-bar text-[12px]">{n}</span>{title}{done && <span className="text-play text-[12px]">✓ {useT()('できました')}</span>}</h2>{children}</section>;

export function Effects() {
  const open = E.useFx(s => s.open), type = E.useFx(s => s.type), where = E.useFx(s => s.where), root = useRef<HTMLDivElement>(null);
  // 開いている間は、DAWのショートカットやPC鍵盤の演奏へキーを渡さない
  useEffect(() => {
    if (!open) return; root.current?.focus();
    const f = (e: KeyboardEvent) => {
      if (e.key === 'F5' || e.key === 'F12') return; e.stopPropagation(); if (e.isComposing || (e.target as HTMLElement).closest?.('input,textarea,select')) return;
      if (e.key === ' ' && E.useFx.getState().type) { e.preventDefault(); if ((document.activeElement as HTMLElement)?.tagName === 'BUTTON') root.current?.focus(); if (!e.repeat) E.toggle(); }
    }, up = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === ' ' && !(e.target as HTMLElement).closest?.('input,textarea,select')) e.preventDefault(); };
    document.body.addEventListener('keydown', f); document.body.addEventListener('keyup', up); return () => { document.body.removeEventListener('keydown', f); document.body.removeEventListener('keyup', up); };
  }, [open]);
  if (!open) return null; const l = LESSONS.find(x => x.type === type);
  return <div ref={root} tabIndex={-1} role="dialog" aria-modal aria-label="エフェクト講座" data-testid="effects" className="fixed inset-0 z-[45] bg-panel flex flex-col outline-none leading-5 text-[13px]">{where ? <WherePage /> : l ? <Page key={l.type} l={l} /> : <Home />}</div>;
}

/** 音の通り道。atは、いまエフェクトを挿している場所 */
function Flow({ at }: { at?: Place }) {
  const t = useT(), N: [Place | null, string, string][] = [['clip', 'クリップ', '1か所だけ'], ['track', 'トラック', '1つの楽器'], [null, 'グループ', '何本かまとめて'], ['mix', '曲全体(マスター)', '全部の楽器']];
  return <span className="flex items-center gap-1.5 flex-wrap" role="img" aria-label={t('音の通り道: クリップ、トラック、グループ、曲全体の順')}>{N.map(([k, n, s], i) => <span key={n} className="flex items-center gap-1.5">{i > 0 && <span className="text-dim">→</span>}<span className={'rounded border px-2 py-1 leading-4 ' + (k && at === k ? 'bg-sel border-accent text-white' : 'border-grid bg-app')}><b className="block text-[12px]">{k && at === k ? '● ' : ''}{t(n)}</b><span className={'text-[11px] ' + (k && at === k ? '' : 'text-dim')}>{t(s)}</span></span></span>)}</span>;
}
const PlacePick = () => { const t = useT(), place = E.useFx(s => s.place), take = E.useFx(s => s.take); return <div role="radiogroup" aria-label={t('挿す場所')} className="flex gap-1 flex-wrap">{PLACES.map(p => { const on = place === p.id && take !== 'dry'; return <button key={p.id} role="radio" aria-checked={on} data-testid={'fx-place-' + p.id} className={'btn !h-9 !px-3 text-[13px] ' + (on ? 'on' : '')} onClick={() => E.setPlace(p.id)}>{on ? '● ' : '○ '}{t(p.name)}</button>; })}</div>; };
/** いま挿している場所を、曲の中身で言い表す */
const spot = (type: string, p: Place) => { const d = DEMOS[type], n = d.tracks[mainOf(d)].name; return p === 'mix' ? '全部のトラック' : p === 'track' ? `「${n}」のトラック` : d.tracks[mainOf(d)].clips ? `「${n}」の前半${d.bars / 2}小節のクリップ${d.tracks[mainOf(d)].clips!.filter(c => c.start < d.bars * BAR / 2).length}つ` : d.split ? `前半${d.split}小節の全クリップ` : `「${n}」の前半${d.bars / 2}小節のクリップ1つ`; };

/** 「どこに挿す？」の回 */
function WherePage() {
  const t = useT(), s = E.useFx(), on = useAt(() => audio.playing), d = DEMOS[E.WHERE_FX], cur = PLACES.find(p => p.id === s.place)!, dry = s.take === 'dry';
  return <><header className="flex items-center gap-2 px-4 h-10 bg-bar shrink-0"><button className="btn" onClick={() => E.show(null)}>← {t('一覧')}</button><b className="text-[14px]">{t('どこに挿す？')}</b><button className="btn ml-auto" onClick={E.close}>{t('閉じる')}</button></header>
    <div className="shrink-0 border-b border-line px-4 py-2 flex items-center gap-2 flex-wrap"><button className="btn primary !h-9 !px-4 text-[14px]" data-testid="fx-play" aria-pressed={on} onClick={E.toggle}>{on ? '■ ' + t('停止') : '▶ ' + t('再生')}</button><button role="radio" aria-checked={dry} data-testid="fx-take-dry" className={'btn !h-9 !px-3 text-[13px] ' + (dry ? 'on' : '')} onClick={() => E.choose('dry')}>{dry ? '● ' : '○ '}{t('なし')}</button><PlacePick /></div>
    <div className="flex-1 overflow-auto"><div className="max-w-[980px] mx-auto p-4 flex flex-col gap-3"><div><h1 className="text-[22px] font-bold leading-8">{t('同じエフェクトでも、挿す場所で効く範囲が変わる')}</h1><p className="mt-1 text-[14px] leading-6">{t('音は、クリップから出て、トラック、グループ、曲全体(マスター)の順に通ります。前の方に挿すほど、狭い範囲だけに効きます。照明にたとえると、クリップは一瞬のスポットライト、トラックは一人の役者を照らす明かり、曲全体は会場の明かりです。')}</p></div>
      <Box n={1} id="where" title={t('場所を替えて聴く')}><p className="lbl">{t('曲')}: {d.title}　{t('エフェクト')}: {fxLabel(E.WHERE_FX)}({t('高い音を減らして、こもらせます')})</p><Flow at={dry ? undefined : s.place} />
        <p className="rounded bg-sel/20 border border-accent px-3 py-2 text-[14px]" data-testid="fx-point"><b>{t('聴くポイント')}</b>　{dry ? t('まずは、こもっていない元の音を覚えておきましょう。') : s.place === 'clip' ? t('{s}だけがこもり、後半は元の明るさに戻ります。', { s: spot(E.WHERE_FX, 'clip') }) : s.place === 'track' ? t('{s}が、最初から最後までこもります。他の楽器は変わりません。', { s: spot(E.WHERE_FX, 'track') }) : t('ドラムも含めて、全部の楽器がまとめてこもります。')}</p><Picture type={E.WHERE_FX} /></Box>
      <Box n={2} id="choose" title={t('選び方と、挿し方')}><div className="grid md:grid-cols-3 gap-2">{PLACES.map(p => <div key={p.id} className={'rounded border p-2.5 flex flex-col gap-1.5 bg-app ' + (cur.id === p.id && !dry ? 'border-accent' : 'border-grid')}><b className="text-[14px]">{t(p.name)}</b><span className="text-accent text-[12px]">{p.scope}</span><p>{p.about}</p><p className="lbl !whitespace-normal leading-4 mt-auto">{p.how}</p></div>)}</div>
        <p>{t('トラックの次に、いくつかのトラックをまとめる「グループ」があります。ドラム一式や、重ねた歌をまとめて整える時に使います。')}</p><p>{t('リバーブとディレイには、もう一つの方法があります。「FXトラック」に1つだけ挿し、各トラックから「センド」で音を少しずつ送ると、全部の楽器が同じ部屋で鳴っているようにまとまります。')}</p></Box>
      <Box n={3} id="order" title={t('迷った時の順番')}><ol className="list-decimal pl-5"><li>{t('まずトラックに挿して、楽器の音を作る')}</li><li>{t('一瞬だけ変えたい所は、クリップに挿す')}</li><li>{t('最後に曲全体へ、少しだけかけて仕上げる')}</li></ol><button className="btn primary self-end" onClick={() => E.show(LESSONS[0].type)}>{t('次')}: {fxLabel(LESSONS[0].type)} →</button></Box>
    </div></div></>;
}

function Home() {
  const t = useT(), done = E.useFx(s => s.done), lang = useUI(u => u.lang), n = LESSONS.filter(l => E.complete(done[l.type])).length;
  return <><header className="flex items-center gap-2 px-4 h-10 bg-bar shrink-0"><b className="text-[14px]">{t('エフェクト講座')}</b><span className="text-dim hidden md:inline">{t('{a}個のうち{b}個が完了', { a: LESSONS.length, b: n })}</span><button className="btn ml-auto" onClick={E.close}>{t('閉じる')}</button></header>
    <div className="flex-1 overflow-auto"><div className="max-w-[1240px] mx-auto p-4 flex flex-col gap-4">
      <div><h1 className="text-[22px] font-bold leading-8">{t('エフェクトは、音に何をしている？')}</h1><p>{t('エフェクトごとに、違いが分かりやすい曲を用意しました。「なし」と「あり」を切り替えて聴き、つまみを動かして確かめます。1つ3分ほどで、どれからでも始められます。')}</p>{lang === 'en' && <p className="lbl">{t('講座の本文は日本語です。')}</p>}</div>
      <button data-testid="fx-card-where" className="text-left rounded border border-accent bg-line hover:bg-bar p-3 flex flex-col gap-2" onClick={() => E.show('where')}><b className="text-[15px]">{t('まずはここから: どこに挿す？')}</b><span>{t('同じエフェクトでも、クリップ・トラック・曲全体のどこに挿すかで、効く範囲が変わります。同じ曲で聴き比べます。')}</span><Flow /></button>
      {GROUPS.map(g => <section key={g.id} className="flex flex-col gap-2"><h2 className="text-[16px] font-bold">{t(g.name)} <span className="lbl">{t(g.about)}</span></h2><ul className="grid sm:grid-cols-2 xl:grid-cols-4 gap-2">{LESSONS.filter(l => l.group === g.id).map(l => { const d = done[l.type], c = E.complete(d); return <li key={l.type}><button data-testid={'fx-card-' + l.type} className="w-full h-full text-left rounded border border-grid bg-line hover:border-accent p-2.5 flex flex-col gap-1" onClick={() => E.show(l.type)}><span className="flex w-full gap-2"><b className="flex-1 text-[14px]">{fxLabel(l.type)}</b><span className={'text-[11px] whitespace-nowrap ' + (c ? 'text-play' : d ? 'text-accent' : 'text-dim')}>{c ? '✓ ' + t('完了') : d ? '… ' + t('途中まで') : ''}</span></span><span>{l.role}</span><span className="lbl mt-auto">{t('曲')}: {DEMOS[l.type].title}({DEMOS[l.type].genre})</span></button></li>; })}</ul></section>)}
    </div></div></>;
}

/** 実測した波形と周波数。灰色=なし、シアン=いま聴いている版 */
function Picture({ type }: { type: string }) {
  const t = useT(), looks = E.useFx(s => s.looks), take = E.useFx(s => s.take), ear = E.useFx(s => s.ear), place = E.useFx(s => s.place), a = looks.dry, b = take === 'dry' ? undefined : looks[take], line = useRef<SVGLineElement>(null), d = DEMOS[type], len = d.bars * BAR;
  useFrame(k => { const x = String(Math.min(1, k / len) * COLS); line.current?.setAttribute('x1', x); line.current?.setAttribute('x2', x); });
  if (ear) return <p className="rounded bg-app border border-grid h-[150px] grid place-items-center text-dim">{t('聴き当ての間は、図を隠しています')}</p>;
  const H = 110, all = Object.values(looks).filter(Boolean) as Look[], m = Math.max(.05, ...all.flatMap(x => [...x.hi, ...x.lo.map(v => -v)])), y = (v: number) => H / 2 - v / m * (H / 2 - 3), wave = (x: Look) => `M${x.hi.map((v, i) => `${i} ${y(v).toFixed(1)}`).join('L')}L${x.lo.map((v, i) => `${i} ${y(v).toFixed(1)}`).reverse().join('L')}Z`;
  const top = Math.max(-60, ...all.flatMap(x => x.bands)), sy = (v: number) => H - Math.max(0, 1 - (top - v) / 60) * (H - 14), curve = (x: Look) => `M${x.bands.map((v, i) => `${(i + .5) / BANDS * COLS} ${sy(v).toFixed(1)}`).join('L')}`, fx = (f: number) => Math.log(f / F0) / Math.log(F1 / F0) * COLS;
  const stat = (name: string, f: (x: Look) => string) => <span><span className="lbl">{t(name)}</span> <span className="num">{a ? f(a) : '…'}{b && ` → ${f(b)}`}</span></span>, db = (v: number) => Number.isFinite(v) && v > -70 ? v.toFixed(1) : '-∞';
  return <div className="flex flex-col gap-1.5" data-testid="fx-picture" data-ready={!!(a && looks.mine) || undefined}><div className="grid md:grid-cols-2 gap-2">
    <figure><figcaption className="lbl">{t('波形(左から右へ時間が進む)')}</figcaption><svg viewBox={`0 0 ${COLS} ${H}`} preserveAspectRatio="none" className="w-full h-[130px] bg-app rounded border border-grid" role="img" aria-label={t('波形')}>{Array.from({ length: d.bars - 1 }, (_, i) => <line key={i} x1={(i + 1) / d.bars * COLS} x2={(i + 1) / d.bars * COLS} y1={0} y2={H} stroke="#50324F" vectorEffect="non-scaling-stroke" />)}{a && <path d={wave(a)} fill="#B8A6BC" fillOpacity={b ? .4 : .8} />}{b && <path d={wave(b)} fill="#00FFE1" fillOpacity=".6" />}<line ref={line} y1={0} y2={H} stroke="#66BB6A" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg></figure>
    <figure><figcaption className="lbl">{t('音の高さごとの強さ(左が低音、右が高音)')}</figcaption><svg viewBox={`0 0 ${COLS} ${H}`} preserveAspectRatio="none" className="w-full h-[130px] bg-app rounded border border-grid" role="img" aria-label={t('音の高さごとの強さ')}>{[100, 1000, 10000].map(f => <line key={f} x1={fx(f)} x2={fx(f)} y1={0} y2={H} stroke="#50324F" vectorEffect="non-scaling-stroke" />)}{a && <path d={curve(a)} fill="none" stroke="#B8A6BC" strokeDasharray={b ? '4 3' : undefined} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}{b && <path d={curve(b)} fill="none" stroke="#00FFE1" strokeWidth="2" vectorEffect="non-scaling-stroke" />}</svg><div className="relative h-4 lbl">{([[100, '100Hz'], [1000, '1kHz'], [10000, '10kHz']] as const).map(([f, s]) => <span key={f} className="absolute -translate-x-1/2" style={{ left: `${fx(f) / COLS * 100}%` }}>{s}</span>)}</div></figure></div>
    <p className="flex gap-x-4 gap-y-1 flex-wrap text-[12px]"><span><span className="text-dim">■</span> {t('なし')}</span>{b && <span><span className="text-accent">■</span> {t(NAME[take])}</span>}{stat('平均の大きさ', x => db(x.lufs) + ' LUFS')}{stat('一番大きい所', x => db(x.peak) + ' dB')}{stat('左右の広がり', x => Math.round(x.side * 100) + '%')}</p>
    <p className="lbl">{t(place !== 'mix' && !(d.split && place === 'clip') ? '図は、エフェクトを挿した音だけを実際に鳴らして測ったものです。' : '図は、曲全体を実際に鳴らして測ったものです。')}</p></div>;
}

/** 歌の素材の出典(CC BY 4.0)。歌を使うページでは、いつも出しておく */
function VoiceCredit() {
  const t = useT(), c = E.useFx(s => s.credit), v = E.useFx(s => s.voice);
  if (v === 'failed') return <p role="alert" className="border-l-2 border-rec pl-2">{t('歌の素材を読み込めませんでした。通信を確かめて、もう一度読み込んでください。')} <button className="btn ml-1" data-testid="fx-voice-retry" onClick={() => void E.retryVoice()}>{t('もう一度読み込む')}</button></p>;
  if (!c) return <p role="status" className="lbl">{t('歌の素材を読み込んでいます…')}</p>;
  const link = 'text-accent underline';
  return <p className="lbl !whitespace-normal leading-4" data-testid="fx-credit">{t('歌の素材')}: <a className={link} href={c.url} target="_blank" rel="noreferrer">{c.title}</a> / {c.author} / <a className={link} href={c.license_url} target="_blank" rel="noreferrer">{c.license}</a> / {t('変更点')}: {c.changes}</p>;
}

function Page({ l }: { l: Lesson }) {
  const t = useT(), s = E.useFx(), on = useAt(() => audio.playing), d = DEMOS[l.type], at = LESSONS.indexOf(l), prev = LESSONS[at - 1], next = LESSONS[at + 1], defs = spec.effects[l.type].params, p = full(l.type, s.mine.params), done = s.done[l.type] ?? {}, box = useRef<HTMLDivElement>(null), e = s.ear;
  useEffect(() => { box.current?.scrollTo(0, 0); }, []);
  const one = s.place !== 'mix' && !(d.split && s.place === 'clip') && Object.keys(d.tracks).length > 1, fit = WHERE[l.type], wait = E.waiting(s);
  return <><header className="flex items-center gap-2 px-4 h-10 bg-bar shrink-0"><button className="btn" onClick={() => E.show(null)}>← {t('一覧')}</button><b className="text-[14px] truncate">{fxLabel(l.type)}</b><span className="lbl hidden sm:inline">{at + 1} / {LESSONS.length}</span><span className="ml-auto flex gap-1"><button className="btn" disabled={!prev} onClick={() => E.show(prev.type)}>{t('前へ')}</button><button className="btn" disabled={!next} onClick={() => E.show(next.type)}>{t('次へ')}</button><button className="btn" onClick={E.close}>{t('閉じる')}</button></span></header>
    <div className="shrink-0 border-b border-line px-4 py-2 flex items-center gap-2 flex-wrap bg-panel"><button className="btn primary !h-9 !px-4 text-[14px]" data-testid="fx-play" disabled={wait} title={wait ? t('歌の素材を読み込むまで再生できません') : undefined} aria-pressed={on} onClick={E.toggle}>{on ? '■ ' + t('停止') : '▶ ' + t('再生')}</button>
      {e ? <span className="text-warn">{t('聴き当て中です。どちらが鳴っているか、下で答えてください')}</span> : <div role="radiogroup" aria-label={t('聴く版')} className="flex gap-1 flex-wrap">{(['dry', 'good', 'much', 'mine'] as Take[]).map(k => <button key={k} role="radio" aria-checked={s.take === k} data-testid={'fx-take-' + k} className={'btn !h-9 !px-3 text-[13px] ' + (s.take === k ? 'on' : '')} onClick={() => E.choose(k)}>{s.take === k ? '● ' : '○ '}{t(NAME[k])}</button>)}</div>}
      {one && <label className="flex gap-1 items-center"><input type="checkbox" checked={s.solo} onChange={x => E.setSolo(x.target.checked)} />{t('「{n}」だけ聴く', { n: d.tracks[mainOf(d)].name })}</label>}
      <span className="lbl">{l.raw ? t('この回は、音量の違いも聴けるように、そろえていません') : t('大きさの違いに惑わされないよう、音量をそろえて鳴らします')}</span></div>
    <div ref={box} className="flex-1 overflow-auto"><div className="max-w-[980px] mx-auto p-4 flex flex-col gap-3">
      <div><h1 className="text-[22px] font-bold leading-8" data-testid="fx-role">{l.role}</h1>{l.explain.map((x, i) => <p key={i} className="mt-1 text-[14px] leading-6">{x}</p>)}</div>
      <Box n={1} id="listen" title={t('聴き比べる')}><p className="lbl">{t('曲')}: {d.title}({d.genre}、{d.bpm} BPM)　{t('挿した場所')}: {spot(l.type, s.place)}</p>{voicesOf(d).length > 0 && <VoiceCredit />}{!e && <p className="rounded bg-sel/20 border border-accent px-3 py-2 text-[14px]" data-testid="fx-point"><b>{t('聴くポイント')}</b>　{s.take === 'mine' ? t('つまみを動かした時に、どこが変わるかを聴きましょう。') : l.listen[s.take]}</p>}<Picture type={l.type} /></Box>
      <Box n={2} id="task" title={t('つまみを動かす')} done={done.task}><p><b>{t('やってみよう')}</b>　{l.task.text}</p>
        <div className="flex gap-4 flex-wrap">{l.knobs.map(k => <div key={k.key} className="flex gap-2 items-center max-w-[300px]" data-testid={'fx-knob-' + k.key}><Param def={k.key === 'mix' ? MIX as any : defs[k.key]} value={k.key === 'mix' ? s.mine.mix ?? 1 : p[k.key]} onLive={v => E.setParam(k.key, v, true)} onChange={v => E.setParam(k.key, v)} /><span className="text-[12px] leading-4 text-dim">{k.what}</span></div>)}</div>
        <p className="lbl">{t('つまみは上下にドラッグします。下の数字を押すと、値を直接入力できます。')} <button className="btn ml-1" onClick={E.resetMine}>{t('ちょうどよい設定に戻す')}</button></p>{done.task && <p className="border-l-2 border-play pl-2" data-testid="fx-result">{l.task.result}</p>}</Box>
      <Box n={3} id="place" title={t('どこに挿す？')}><p>{t('ボタンを押すと、挿す場所を替えて聴けます。この曲は、最初は「{n}」に挿しています。', { n: t(PLACES.find(x => x.id === homeOf(d))!.name) })}</p><PlacePick /><Flow at={s.take === 'dry' ? undefined : s.place} />
        <ul className="flex flex-col gap-1.5">{PLACES.map(x => <li key={x.id} className={'rounded border px-2.5 py-1.5 grid grid-cols-[72px_120px_1fr] gap-2 items-baseline bg-app ' + (s.place === x.id && s.take !== 'dry' ? 'border-accent' : 'border-grid')}><b>{t(x.name)}</b><span className={'text-[12px] ' + ['text-dim', 'text-ink', 'text-play'][fit[x.id][0]]}>{['△', '○', '◎'][fit[x.id][0]]} {t(FIT[fit[x.id][0]])}</span><span>{fit[x.id][1]}</span></li>)}</ul></Box>
      <Box n={4} id="ear" title={t('耳で当てる')} done={done.ear}>{!e ? <div className="flex gap-2 items-center flex-wrap"><button className="btn primary" data-testid="fx-ear-start" disabled={wait} onClick={E.startEar}>{t('始める')}</button><span>{t('「なし」か「ちょうどよい」のどちらかが鳴ります。3問続けて当てましょう。')}</span></div>
        : <><p>{t('{n}問目', { n: e.round })}: {t('いま鳴っているのは？')}</p><div className="flex gap-2">{([[false, 'エフェクトなし'], [true, 'エフェクトあり']] as const).map(([v, n]) => <button key={n} data-testid={'fx-ear-' + (v ? 'on' : 'off')} disabled={e.said !== null} className={'btn !h-9 !px-4 ' + (e.said === v ? 'on' : '')} onClick={() => E.answer(v)}>{t(n)}</button>)}</div>
          {e.said !== null && <div className="flex gap-2 items-center flex-wrap" role="status"><span className={e.said === e.x ? 'text-play' : 'text-warn'}>{e.said === e.x ? '✓ ' + t('当たりです。') : '△ ' + t('いま鳴っているのは「{n}」です。', { n: t(e.x ? 'エフェクトあり' : 'エフェクトなし') })}</span>{e.said !== e.x && <span>{e.x ? l.listen.good : l.listen.dry}</span>}<button className="btn" data-testid="fx-ear-next" onClick={E.nextEar}>{e.round === E.ROUNDS ? t('終わる({a}問中{b}問)', { a: E.ROUNDS, b: e.right }) : t('次の問題')}</button></div>}</>}</Box>
      <Box n={5} id="quiz" title={t('確かめる')} done={done.quiz}><p>{l.quiz.q}</p><div className="flex flex-col gap-1 items-start">{l.quiz.choices.map((c, i) => <button key={i} data-testid={'fx-quiz-' + i} aria-pressed={s.pick === i} className={'btn !h-auto min-h-8 !px-3 !py-1 text-left !whitespace-normal ' + (s.pick === i ? 'on' : '')} onClick={() => E.pick(i)}>{c.t}</button>)}</div>{s.pick !== null && <p role="status" className={'border-l-2 pl-2 ' + (s.pick === l.quiz.answer ? 'border-play' : 'border-warn')}>{s.pick === l.quiz.answer ? '✓ ' : '△ '}{l.quiz.choices[s.pick].why}</p>}</Box>
      <Box n={6} id="use" title={t('自分の曲で使う')}><ul className="list-disc pl-5">{l.use.map(x => <li key={x}>{x}</li>)}</ul><p className="border-l-2 border-warn pl-2"><b>{t('よくある失敗')}</b>　{l.care}</p>
        <div className="flex gap-2 items-center flex-wrap"><button className="btn" data-testid="fx-studio" disabled={s.busy || wait} onClick={() => void E.toStudio()}>{t('この曲をスタジオで開く')}</button><span className="lbl">{t('いまの場所に「自分の設定」で挿した、新しいプロジェクトを作ります。開いていた曲は変わりません。')}</span>{next && <button className="btn primary ml-auto" onClick={() => E.show(next.type)}>{t('次')}: {fxLabel(next.type)} →</button>}</div></Box>
    </div></div></>;
}
