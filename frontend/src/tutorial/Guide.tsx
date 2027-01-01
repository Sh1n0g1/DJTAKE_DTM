/** 画面の上に重ねる案内。対象の枠と矢印は操作を通し、カードは対象に重ならない所へ置く。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { drag } from '../components/canvas.tsx';
import { isPublic } from '../account/session.ts';
import { useT } from '../i18n.ts';
import { useProject } from '../stores/project.ts';
import { run as attempt, setUI, ui, useUI } from '../stores/ui.ts';
import { rmsDb, AB_N } from './checks.ts';
import './en.ts';
import { lessonOf, promptFor } from './lessons.ts';
import { doorTo, wayTo } from './panels.ts';
import { arrow, dock, narrow, place, type Rect } from './place.ts';
import { useVocal } from '../vocal/store.ts';
import * as T from './store.ts';
import type { Run, Step } from './types.ts';

const esc = (s: string) => s.replace(/["\\]/g, '\\$&');
const findEl = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${esc(id)}"],[data-testid="${esc(id)}"]`)].find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
/** 見えている部分だけの四角。スクロールで隠れた所は含めない */
function rectOf(e: HTMLElement): Rect | null {
  const r = e.getBoundingClientRect(); let a = Math.max(0, r.left), b = Math.max(0, r.top), c = Math.min(innerWidth, r.right), d = Math.min(innerHeight, r.bottom);
  for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const q = p.getBoundingClientRect(); a = Math.max(a, q.left); b = Math.max(b, q.top); c = Math.min(c, q.right); d = Math.min(d, q.bottom); } if (s.position === 'fixed') break; }
  return c - a > 2 && d - b > 2 ? { x: Math.round(a), y: Math.round(b), w: Math.round(c - a), h: Math.round(d - b) } : null;
}
interface Spot { target: Rect | null; avoid: Rect[]; w: number; h: number; menu: boolean }
function useSpot(ids: string[], avoid: string[], key: string): Spot {
  const [s, set] = useState<Spot>({ target: null, avoid: [], w: innerWidth, h: innerHeight, menu: false }), seen = useRef('');
  useLayoutEffect(() => {
    const f = () => {
      const at = ids.findIndex(findEl), el = at < 0 ? undefined : findEl(ids[at]), k = key + at; /* 一覧が後から読み込まれて対象が変わった時も、見える所まで動かす */ if (el && seen.current !== k) { seen.current = k; const v = rectOf(el), q = el.getBoundingClientRect(); if (!v || q.bottom > innerHeight || q.height < 120 && v.h < q.height - 3) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      const n: Spot = { target: el ? rectOf(el) : null, avoid: avoid.map(findEl).flatMap(e => { const r = e && rectOf(e); return r ? [r] : []; }), w: innerWidth, h: innerHeight, menu: !!document.querySelector('[role=menu]') }; set(o => JSON.stringify(o) === JSON.stringify(n) ? o : n);
    };
    f(); const i = setInterval(f, 120); addEventListener('resize', f); return () => { clearInterval(i); removeEventListener('resize', f); };
  }, [ids.join('|'), avoid.join('|'), key]);
  return s;
}

export function Guide() {
  const s = T.useTutorial(), pid = useProject(p => p.id), r = s.active ? s.runs[s.active] : null; useKeys(!!r && !!s.phase && !s.view, !!r && pid !== r.projectId && !s.demoing);
  if (!r || !s.phase || s.view) return null;
  return <>{s.phase === 'play' && (s.demoing || pid === r.projectId) ? <Playing key={r.lesson} r={r} /> : <Side r={r} away={pid !== r.projectId && !s.demoing} />}{s.demoing?.status === 'run' && <div className="fixed inset-0 z-[55] cursor-wait" data-testid="demo-shield" />}</>;
}
/** Escで中断、F6で案内と操作する場所を行き来する */
function useKeys(on: boolean, away: boolean) {
  const live = useRef(on), out = useRef(away); live.current = on; out.current = away;
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (!live.current || e.isComposing) return; const el = e.target as HTMLElement, card = el.closest?.('[data-guide]');
      if (e.key === 'F6') { e.preventDefault(); if (card) { const d = document.querySelector<HTMLElement>('[data-guide]')?.dataset.target, t = d ? findEl(d) : null, q = t?.matches('button,input,select,[tabindex]') ? t : t?.querySelector<HTMLElement>('button,input,select,[tabindex]') ?? t?.closest<HTMLElement>('[tabindex]'); q?.focus(); } else document.querySelector<HTMLElement>('[data-guide] [data-main]')?.focus(); return; }
      if (e.key !== 'Escape' || document.querySelector('[role=menu]') || ui().dialog) return; // メニューとダイアログを先に閉じる
      if (!card && (out.current || ui().slicerSession || el.closest?.('input,textarea,select,[data-keys=own]'))) return;
      e.preventDefault(); e.stopImmediatePropagation(); void T.leave();
    };
    addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true);
  }, []);
}

function Playing({ r }: { r: Run }) {
  useVocal(v => v.panel); /* ボーカルの中のパネルを替えた時も、開き方の案内を見直す */
  const t = useT(), s = T.useTutorial(), u = useUI(), step = T.stepOf(r), steps = T.stepsOf(r), n = steps.findIndex(x => x.id === step.id), way = s.demoing ? null : wayTo(step.panel, { ...u, ...(step.target.some(x => x.startsWith('dialog:' + u.dialog?.type)) ? { dialog: null } : {}) }) ?? doorTo(step.target[0], u);
  const ids = (way?.target ?? step.target).map(x => T.fill(x, r)), [fold, setFold] = useState<boolean | null>(null), [moved, setMoved] = useState<{ x: number; y: number } | null>(null), [why, setWhy] = useState(false), [hint, setHint] = useState(false), [more, setMore] = useState(false), ref = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 348, h: 260 });
  const spot = useSpot(ids, (step.avoid ?? []).filter(x => !way || x.startsWith('tp:')).map(x => T.fill(x, r)), step.id + !!way), small = narrow(spot.w, spot.h), folded = !s.demoing && (fold ?? small);
  useEffect(() => { setWhy(false); setHint(false); setMore(false); setMoved(null); if (small) setFold(null); /* 狭い画面では、手順ごとにたたんだ形から始める */ }, [step.id]);
  useLayoutEffect(() => { const o = new ResizeObserver(() => { const e = ref.current; if (e) setSize({ w: e.offsetWidth, h: e.offsetHeight }); }); o.observe(ref.current!); return () => o.disconnect(); }, []);
  const pos = small ? { x: 0, y: dock(s.demoing ? null : spot.target, spot.avoid, size.h, { w: spot.w, h: spot.h }), covered: 0 } : moved ? { ...moved, covered: 0 } : place(s.demoing ? null : spot.target, spot.avoid, size, { w: spot.w, h: spot.h }), box = { ...pos, ...size }, a = spot.target && !s.demoing && !small ? arrow(box, spot.target) : null, ok = T.passed(), z = spot.menu ? 30 : 60, g = spot.target, target = ids.find(findEl);
  const head = <div className="flex items-center gap-1.5 h-7 px-2 bg-sel rounded-t text-white shrink-0" style={{ cursor: small ? undefined : 'move', touchAction: 'none' }} onPointerDown={e => { if (small || (e.target as HTMLElement).closest('button')) return; const b = { x: box.x, y: box.y }; drag(e, (dx, dy) => setMoved({ x: Math.min(spot.w - 80, Math.max(0, b.x + dx)), y: Math.min(spot.h - 30, Math.max(0, b.y + dy)) })); }}>
    <b className="truncate flex-1">{r.lesson} {t(lessonOf(r.lesson).title)}</b><span className="num whitespace-nowrap" data-testid="guide-step" data-step={step.id}>{n + 1} / {steps.length}</span><button className="px-1" aria-expanded={!folded} aria-label={t(folded ? '案内を広げる' : '案内をたたむ')} onClick={() => setFold(!folded)}>{folded ? '▴' : '▾'}</button><button className="px-1" aria-label={t('中断')} title={t('中断(Esc)。続きは後から再開できます')} onClick={() => void T.leave()}>✕</button></div>;
  return <>
    {g && !s.demoing && <div className="fixed pointer-events-none rounded border-2 border-warn" style={{ zIndex: z - 1, left: g.x - 3, top: g.y - 3, width: g.w + 6, height: g.h + 6, boxShadow: '0 0 0 2px rgba(26,13,27,.85), 0 0 14px 3px rgba(232,176,75,.55)' }} data-testid="guide-frame"><span className="absolute left-1 whitespace-nowrap bg-warn text-app font-semibold px-1 rounded-sm text-[11px] leading-4" style={g.y > 22 ? { top: -19 } : { bottom: -19 }}>{t('ここ')}</span></div>}
    {a && <svg className="fixed inset-0 w-full h-full pointer-events-none" style={{ zIndex: z - 1 }} aria-hidden><defs><marker id="tour-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#E8B04B" /></marker></defs><path d={`M${a[0]} ${a[1]}L${a[2]} ${a[3]}`} stroke="#1A0D1B" strokeWidth="6" opacity=".7" /><path d={`M${a[0]} ${a[1]}L${a[2]} ${a[3]}`} stroke="#E8B04B" strokeWidth="3" markerEnd="url(#tour-arrow)" /></svg>}
    <div ref={ref} data-guide data-target={target} data-testid="guide" role="region" aria-label={t('チュートリアル')} className={`fixed bg-panel border border-accent shadow-2xl flex flex-col ${small ? 'w-full rounded-t' : step.panel === 'slicer' && !way ? 'w-[460px] rounded' : 'w-[348px] rounded'}`} style={{ zIndex: z, left: pos.x, top: pos.y, maxHeight: small ? '46vh' : '88vh' }} onKeyDown={e => e.key !== 'Escape' && e.key !== 'F6' && !((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) && e.stopPropagation()} onClick={e => { if (e.detail) (document.activeElement as HTMLElement | null)?.blur(); /* マウスで押した後は、スペースキーなどを画面の操作に戻す */ }}>{head}
      {folded && <Credit r={r} short />}{folded ? <div className={`flex gap-2 items-center p-2 ${small ? '' : 'flex-wrap'}`}><p className={small ? 'flex-1 min-w-0 line-clamp-2 leading-[1.4]' : 'flex-1 truncate'} title={way?.text ?? step.text}>{way?.text ?? step.text}</p>{way?.open && <button className="btn shrink-0" onClick={way.open}>{t(u.dialog || u.slicerSession ? '閉じる' : 'ここから開く')}</button>}{!way && !s.missing && step.buttons?.filter(b => b.primary).map(b => <button key={b.fn} className="btn primary shrink-0" disabled={!!s.busy} onClick={() => void T.press(b)}>{b.label}</button>)}{s.result.fix && <button className="btn primary shrink-0" title={s.result.msg} disabled={!!s.busy} onClick={() => void T.press(s.result.fix!)}>{s.result.fix.label}</button>}{step.ab && <Ab names={step.ab.names} />}{step.confirm && <label className="flex gap-1 items-center shrink-0"><input type="checkbox" checked={s.confirmed} disabled={!s.result.ok} onChange={e => T.confirmHeard(e.target.checked)} />{step.confirm}</label>}<Next ok={ok} s={step} last={n === steps.length - 1} /></div>
        : s.demoing ? <DemoBox step={step} /> : <div className="p-2.5 flex flex-col gap-2 overflow-auto leading-[1.55]" data-selectable>
          {s.notice && <p className="text-warn">{t(s.notice)}</p>}
          {way ? <div className="rounded border border-warn p-2 flex flex-col gap-1.5" data-testid="guide-way"><p>{way.text}</p>{way.open && <button className="btn self-start" onClick={way.open}>{t(u.dialog || u.slicerSession ? '閉じる' : 'ここから開く')}</button>}{!way.open && step.panel === 'slicer' && <button className="btn self-start" onClick={() => void T.press({ fn: 'openSlicer' })}>{t('スライサーを開く')}</button>}{!way.open && step.panel === 'dialog:video' && <button className="btn self-start" onClick={() => void T.press({ fn: 'openVideo' })}>{t('動画の画面を開く')}</button>}</div> : null}
          <p className="font-semibold text-[13px]" data-testid="guide-text">{step.text}</p><p><span className="text-dim">{t('どう変わる')}: </span>{step.effect}</p>
          {step.info === 'mcp' && <Mcp />}{step.info === 'prompt' && <p className="bg-app rounded p-2 select-text text-[11px]" data-testid="guide-prompt">{promptFor(r.projectId)}</p>}
          {step.ab && <Ab names={step.ab.names} />}
          {step.buttons && !s.missing && <div className="flex flex-wrap gap-1.5">{step.buttons.map(b => <button key={b.fn} data-main={b.primary || undefined} className={'btn ' + (b.primary ? 'primary' : '')} disabled={!!s.busy} onClick={() => void T.press(b)}>{b.label}</button>)}</div>}
          {hint && <p className="border-l-2 border-warn pl-2" data-testid="guide-hint"><b>{t('ヒント')}: </b>{(step.hint ?? t('光っている枠の中を操作しましょう。')).replace('{range}', range())}<br /><span className="lbl">{t('F6キーで、この案内と操作する場所を行き来できます。')}</span></p>}{why && <p className="border-l-2 border-accent pl-2" data-testid="guide-why"><b>{t('なぜ？')} </b>{step.why}</p>}
          {!step.go && <p role="status" aria-live="polite" data-testid="guide-status" className={s.result.ok || r.marks[step.id] ? 'text-play' : s.missing ? 'text-warn' : 'text-dim'}>{s.result.ok ? `✓ ${s.result.msg ?? t('できました')}` : r.marks[step.id] ? `✓ ${t({ self: '前に終えた手順です', demo: '見学した手順です', skip: 'スキップした手順です', na: '実施していない手順です' }[r.marks[step.id]])}` : `○ ${s.result.msg ?? t('操作を待っています')}`}</p>}
          {s.result.fix && <button className="btn primary self-start" data-testid="guide-fix" disabled={!!s.busy} onClick={() => void T.press(s.result.fix!)}>{s.result.fix.label}</button>}
          {s.missing && <button className="btn primary self-start" onClick={() => void T.restore()}>{t('直前の状態に戻す')}</button>}
          {step.confirm && <label className="flex gap-2 items-center"><input type="checkbox" checked={s.confirmed} disabled={!s.result.ok} onChange={e => T.confirmHeard(e.target.checked)} />{step.confirm}</label>}
          <div className="flex flex-wrap gap-1.5 items-center"><button className="btn" disabled={n <= 0 || !!s.busy} onClick={() => void T.back()}>{t('戻る')}</button><button className={'btn ' + (hint ? 'on' : '')} aria-pressed={hint} onClick={() => setHint(!hint)}>{t('ヒント')}</button>{step.why && <button className={'btn ' + (why ? 'on' : '')} aria-pressed={why} onClick={() => setWhy(!why)}>{t('なぜ？')}</button>}<button className="btn" disabled={!!step.noDemo || !step.act || !!s.busy || s.missing} title={step.noDemo ?? t('練習用の複製で実演し、終わったら元に戻します')} onClick={() => void T.demo()}>{t('お手本')}</button><span className="flex-1" /><Next ok={ok} s={step} last={n === steps.length - 1} /></div>
          {step.noDemo && hint && <p className="lbl">{t('お手本')}: {step.noDemo}</p>}
          <div className="flex flex-wrap gap-x-3 gap-y-1 lbl items-center"><button className="underline hover:text-ink" onClick={() => T.openLessons('sound')}>{t('音が出ない')}</button><button className="underline hover:text-ink" disabled={!!s.busy} onClick={() => void T.skip()}>{t('スキップ')}</button><button className="underline hover:text-ink" onClick={() => void T.leave()}>{t('中断')}</button><button className="underline hover:text-ink" aria-expanded={more} onClick={() => setMore(!more)}>{t('やり直す…')}</button></div>
          {more && <div className="flex flex-wrap gap-1.5"><button className="btn" onClick={() => void T.restore()}>{t('この手順の始めに戻す')}</button><button className="btn danger" onClick={() => T.restart()}>{t('このレッスンをやり直す')}</button></div>}
          <Credit r={r} />{s.busy && <p className="text-dim" role="status">{t(s.busy)}…</p>}</div>}{s.demoing && !folded && <div className="px-2.5 pb-2"><Credit r={r} /></div>}</div></>;
}
const range = () => { const r = T.getMaterials()?.five.threshold_range; return r ? `${r[0]} 〜 ${r[1]}` : '(測定できませんでした)'; };
function Next({ ok, s, last }: { ok: boolean; s: Step; last: boolean }) { const t = useT(), busy = T.useTutorial(x => !!x.busy); return <button data-main className={'btn primary ' + (ok && !busy ? '' : 'opacity-40')} aria-disabled={!ok || busy} data-testid="guide-next" title={ok ? '' : t('操作ができると進めます。飛ばす時は「スキップ」を使います')} onClick={() => ok && void T.next()}>{s.go ?? t(last ? '完了' : '次へ')}</button>; }
function DemoBox({ step }: { step: Step }) {
  const t = useT(), d = T.useTutorial(s => s.demoing)!;
  return <div className="p-2.5 flex flex-col gap-2 leading-[1.55]" data-testid="guide-demo"><b className="text-warn">{t('お手本')}: {t(d.status === 'run' ? '練習用の複製で実演しています' : d.status === 'done' ? '実演が終わりました' : '実演できませんでした')}</b><p>{step.text}</p>{d.error && <p className="text-rec">{d.error}</p>}<p className="lbl">{t('あなたの練習プロジェクトは変わっていません。')}</p>
    <div className="flex flex-wrap gap-1.5">{d.status === 'run' ? <button className="btn" onClick={() => void T.endDemo()}>{t('お手本をやめる')}</button> : <><button data-main className="btn primary" onClick={() => void T.endDemo()}>{t('元に戻って自分でやる')}</button>{d.status === 'done' && <button className="btn" onClick={() => void T.endDemo(true)}>{t('見学として次へ')}</button>}</>}</div></div>;
}
/** 練習用の歌の出典(CC BY 4.0)。歌を使うレッスンでは、案内をたたんでいる間も終わった後も出しておく */
function Credit({ r, short }: { r: Run; short?: boolean }) {
  const t = useT(), voice = lessonOf(r.lesson).voice, c = voice && T.getMaterials()?.[voice]?.credit; if (!c) return null; const link = 'text-accent underline';
  return <p className={'lbl !whitespace-normal leading-4' + (short ? ' px-2 pt-1' : '')} data-testid="guide-credit">{t('練習用の歌')}: <a className={link} href={c.url} target="_blank" rel="noreferrer">{c.title}</a> / {c.author} / <a className={link} href={c.license_url} target="_blank" rel="noreferrer">{c.license}</a>{!short && <> / {t('変更点')}: {c.changes}</>}</p>;
}
function Ab({ names = ['調整後', '加工前'] }: { names?: [string, string] }) {
  const t = useT(), m = T.useTutorial(s => s.ab), [, re] = useState(0); useEffect(() => { const i = setInterval(() => re(v => v + 1), 250); return () => clearInterval(i); }, []); const p = T.abLevels(), L = (x: [number, number]) => x[1] > AB_N ? `${rmsDb(x).toFixed(1)} dB` : `${Math.round(x[1] / AB_N * 100)}%`;
  return <div role="radiogroup" aria-label={t('聴き比べ')} className="flex gap-1.5">{([['A', names[0]], ['B', names[1]]] as const).map(([k, n]) => <button key={k} role="radio" aria-checked={m === k} data-testid={'ab-' + k} className={'btn flex-1 ' + (m === k ? 'on' : '')} onClick={() => T.setAb(k)}>{m === k ? '● ' : ''}{t(n)} <span className="num">{L(p[k])}</span></button>)}</div>;
}
function Mcp() {
  if (isPublic()) return <McpPublic />;
  return <McpLocal />;
}
function McpPublic() { const t = useT(); return <div className="flex flex-col gap-1" data-testid="guide-mcp"><span className="lbl">{t('1. アカウントの画面でトークンを作り、2. 表示された登録コマンドを自分のPCで実行します。')}</span><button className="btn self-start" onClick={() => setUI({ dialog: { type: 'account' } })}>{t('トークンを作る…')}</button></div>; }
function McpLocal() {
  const t = useT(), json = '{ "mcpServers": { "waveforge": { "command": "docker", "args": ["compose", "exec", "-T", "mcp", "python", "server.py", "--stdio"] } } }', add = 'claude mcp add waveforge -- docker compose exec -T mcp python server.py --stdio';
  return <div className="flex flex-col gap-1" data-testid="guide-mcp"><span className="lbl">{t('同梱の .mcp.json の内容(DJTK17-DTMのフォルダで起動した時に使われます)')}</span><pre className="num bg-app p-1.5 rounded select-text whitespace-pre-wrap text-[10px]">{json}</pre><span className="lbl">{t('自分で登録する場合(DJTK17-DTMのフォルダで実行します)')}</span><pre className="num bg-app p-1.5 rounded select-text whitespace-pre-wrap text-[10px]">{add}</pre><button className="btn self-start" onClick={() => void attempt(navigator.clipboard.writeText(add))}>{t('登録コマンドをコピー')}</button></div>;
}
/** 再開待ち・完了・別の曲を開いている時のカード(右下) */
function Side({ r, away }: { r: Run; away: boolean }) {
  const t = useT(), s = T.useTutorial(), l = lessonOf(r.lesson), done = s.phase === 'done' && !away, o = s.results[r.lesson], nx = lessonOf(l.next), step = T.stepsOf(r).findIndex(x => x.id === r.step);
  return <div data-guide data-testid={done ? 'guide-done' : away ? 'guide-away' : 'guide-resume'} role="region" aria-label={t('チュートリアル')} className="fixed z-[60] right-3 bottom-3 w-[360px] max-w-[96vw] max-h-[90vh] overflow-auto bg-panel border border-accent rounded shadow-2xl p-3 flex flex-col gap-2 leading-[1.55]">
    <b className="text-[14px]">{r.lesson} {t(l.title)}{done && ` — ${t('完了')}`}</b>
    {done ? <><p className={o?.status === 'self' ? 'text-play' : 'text-warn'} data-testid="done-status">{o?.status === 'self' ? `✓ ${t('すべて自分の操作で完了しました')}` : `△ ${t('最後まで進みました(見学・スキップ・未実施を含みます)')}`}</p>{!!o?.notes.length && <ul className="list-disc pl-5 text-dim">{o.notes.map(x => <li key={x}>{x}</li>)}</ul>}
        <div><b>{t(o?.status === 'self' ? 'できるようになったこと' : 'このレッスンの内容')}</b><ul className="list-disc pl-5">{l.learned.map(x => <li key={x}>{x}</li>)}</ul></div>
        <button data-main className="btn primary" disabled={!!s.busy} onClick={() => void T.start(nx.id)}>{t('次のおすすめ')}: {nx.id} {t(nx.title)}</button><div className="flex flex-wrap gap-1.5"><button className="btn" disabled={!!s.busy} onClick={() => void T.keepAsOwn()}>{t('自分の曲として複製')}</button><button className="btn" onClick={() => T.openLessons()}>{t('レッスン一覧')}</button><button className="btn" onClick={() => T.restart()}>{t('このレッスンをやり直す')}</button><button className="btn" onClick={() => void T.leave()}>{t('終了して元の曲へ')}</button></div></>
      : <><p>{away ? t('別の曲を開いています。練習の内容はそのまま残っています。') : t('途中まで進んだ練習があります。')} <span className="num">({step + 1} / {T.stepsOf(r).length})</span></p><div className="flex flex-wrap gap-1.5"><button data-main className="btn primary" disabled={!!s.busy} onClick={() => void (away ? T.returnTo() : T.resumeNow())}>{t(away ? '練習に戻る' : '続きから再開')}</button><button className="btn" onClick={() => T.restart()}>{t('このレッスンをやり直す')}</button><button className="btn" onClick={() => void T.leave()}>{t(away ? '練習を閉じる' : '中断して元の曲へ')}</button></div></>}
    <Credit r={r} />{s.busy && <p className="text-dim" role="status">{t(s.busy)}…</p>}</div>;
}
