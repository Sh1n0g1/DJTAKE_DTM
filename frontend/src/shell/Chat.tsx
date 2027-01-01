import { useEffect, useRef, useState } from 'react';
import { useSession } from '../account/session.ts';
import { api, ApiError, waitJob } from '../api/client.ts';
import { useT } from '../i18n.ts';
import { onServer, useProject } from '../stores/project.ts';
import { fail, toast, useUI } from '../stores/ui.ts';
import { formatBar } from './actions.ts';
import { ModelPicker } from './ModelPicker.tsx';
import { Markdown } from './Markdown.tsx';

interface Msg { id: string; role: string; text: string; data: any; created_at: number }
/** 考えている間に順に替える絵文字 */
const FACES = ['🧠', '💭', '🎵'];
/** 絵文字のボタン。押すと、AIの考えの要約を開く */
function Thinking({ text, live, open, toggle }: { text: string; live?: boolean; open: boolean; toggle: () => void }) {
  const t = useT(), [n, set] = useState(0), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!live || matchMedia('(prefers-reduced-motion: reduce)').matches) return; const i = setInterval(() => set(x => x + 1), 900); return () => clearInterval(i); }, [live]);
  useEffect(() => { if (live && open && box.current) box.current.scrollTop = box.current.scrollHeight; }, [live, open, text]);
  const label = t(open ? '思考を閉じる' : '思考を見る');
  return <div className="flex flex-col items-start gap-1">{live && <span role="status" className="sr-only">{t('考えています…')}</span>}
    <button className={`h-6 min-w-6 px-1 rounded hover:bg-bar ${live ? 'text-lg leading-6' : 'text-sm leading-6'}`} data-testid={live ? 'thinking-live' : 'thinking'} aria-expanded={open} aria-label={label} title={live ? `${t('考えています…')} ${label}` : label} onClick={toggle}>{live ? FACES[n % FACES.length] : '💭'}</button>
    {open && <div ref={box} className="self-stretch border border-grid rounded p-2 mb-1 max-h-60 overflow-auto text-dim">{text ? <Markdown text={text} /> : <p className="leading-5">{t('まだ思考は届いていません。届くと、ここに出ます。')}</p>}</div>}</div>;
}
const ST: Record<string, string> = { pending: '承認待ち', applied: '適用済み', rejected: '却下', undone: '取り消し済み', running: '作成中' };
export function Chat() {
  const keys = useSession(s => s.keys), t = useT(), doc = useProject(s => s.doc)!, pid = useProject(s => s.id)!, tick = useProject(s => s.chatTick), { trackId, clipIds, range } = useUI(), [ms, set] = useState<Msg[]>([]), [text, setText] = useState(''), [busy, setBusy] = useState(false), [cfg, setCfg] = useState<any>(null), log = useRef<HTMLDivElement>(null), draft = useRef(''), [live, setLive] = useState(''), [opened, setOpened] = useState<Record<string, boolean>>({}), flip = (id: string) => setOpened(o => ({ ...o, [id]: !o[id] }));
  useEffect(() => onServer(m => { if (m.type === 'chat_thinking') setLive(x => x ? `${x}\n\n${m.text}` : m.text); }), []);
  useEffect(() => { let on = true; api.get(`/projects/${pid}/chat`).then(r => on && set(r.messages)).catch(fail); return () => { on = false; }; }, [pid, tick]);
  useEffect(() => { api.get('/ai/config').then(setCfg).catch(fail); }, [keys]); useEffect(() => { /* scrollIntoView は外側の画面まで動かすので使わない */ if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [ms.length, busy]);
  const clip = clipIds.find(i => doc.clips[i]);
  async function send() { const s = text.trim(); if (!s || busy) return; draft.current = s; setBusy(true); setText(''); setLive(''); setOpened(o => ({ ...o, live: false })); try { const r = await api.post(`/projects/${pid}/chat`, { text: s, context: { ...(trackId && doc.tracks[trackId] ? { track_id: trackId } : {}), ...(clip ? { clip_id: clip } : {}), ...(range ? { range: { start: range.start, end: range.end, track_ids: range.trackIds } } : {}) } }); const id = r.messages?.at(-1)?.id; if (id) setOpened(o => ({ ...o, [id]: !!o.live })); /* 開いて見ていたら、返事が来ても開いたままにする */ } catch (e) { setText(draft.current); fail(e); } finally { setBusy(false); useProject.setState(x => ({ chatTick: x.chatTick + 1 })); } }
  const act = async (m: Msg, a: string) => { try { await api.post(`/projects/${pid}/chat/${m.id}/${a}`); } catch (e) { e instanceof ApiError && e.status === 409 ? toast(e.message, 'error') : fail(e); } finally { useProject.setState(x => ({ chatTick: x.chatTick + 1 })); } };
  return <>
    <div className="px-2 py-1 border-b border-line flex items-center gap-2"><span className="flex-1 truncate text-dim">{!cfg ? '' : !cfg.configured ? t('AI未設定') : cfg.models?.length ? '' : cfg.model}</span>{!!cfg?.models?.length && <button className="text-dim hover:text-ink" onClick={() => useUI.getState().set({ dialog: { type: 'account', focus: 'usage' } })}>{t('使用量')}</button>}<button className="text-dim hover:text-ink" onClick={() => useUI.getState().set({ lowerTab: 'history', showLower: true })}>{t('操作履歴')}</button><button className="text-dim hover:text-ink disabled:opacity-40" disabled={!ms.length} onClick={() => useUI.getState().set({ dialog: { type: 'confirm', title: t('チャット履歴を消去'), text: t('会話の記録を消去します。プロジェクトの編集内容は残ります。'), onOk: () => api.del(`/projects/${pid}/chat`).then(() => set([])).catch(fail) } })}>{t('消去')}</button></div>
    <div ref={log} className="relative flex-1 min-h-0 overflow-auto p-2 flex flex-col gap-2 select-text" data-testid="chat-log" data-selectable>
      {cfg && !cfg.configured && <div className="border border-grid rounded p-2 leading-5"><p>{t('このチャットを使うには、AnthropicのAPIキーが必要です。')}</p><button className="btn primary my-1" onClick={() => useUI.getState().set({ dialog: { type: 'account', focus: 'key' } })}>{t('APIキーを登録')}</button><p className="text-dim mt-1">{t('Claude CodeなどからMCPで操作する場合、キーは不要です。')} <button className="text-accent" onClick={() => useUI.getState().set({ dialog: { type: 'mcp' } })}>{t('接続方法')}</button></p></div>}
      {cfg?.configured && !ms.length && <p className="text-dim leading-5">{t('例: 「選択中のコードにアルペジオを重ねて」「ドロップのキックに合わせて他のトラックをダッキングして」')}</p>}
      {ms.map(m => <div key={m.id} className={m.role === 'user' ? 'self-end bg-bar rounded px-2 py-1.5 max-w-[90%]' : m.role === 'error' ? 'border border-rec rounded px-2 py-1.5' : ''}>{m.data?.thinking && <Thinking text={m.data.thinking} open={!!opened[m.id]} toggle={() => flip(m.id)} />}{m.role === 'assistant' ? <Markdown text={m.text} /> : <p className="whitespace-pre-wrap leading-5 break-words">{m.text}</p>}{m.data?.proposal && <Proposal p={m.data.proposal} act={a => act(m, a)} />}</div>)}
      {busy && <Thinking live text={live} open={!!opened.live} toggle={() => flip('live')} />}
    </div>
    <div className="p-2 border-t border-line flex flex-col gap-1.5"><div className="lbl truncate">{t('文脈')}: {trackId && doc.tracks[trackId] ? doc.tracks[trackId].name : t('プロジェクト全体')}{clip && ` / ${doc.clips[clip].name}`}{range && ` / ${formatBar(doc, range.start)}–${formatBar(doc, range.end)}`}</div>
      <textarea rows={3} className="w-full py-1 resize-none" aria-label={t('AIへの指示')} disabled={!cfg?.configured} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} placeholder={t('Enterで送信、Shift+Enterで改行')} /><div className="flex items-start gap-2">{cfg?.configured && <ModelPicker cfg={cfg} busy={busy} onPick={model => setCfg({ ...cfg, model })} />}<button className="btn primary ml-auto shrink-0" disabled={!cfg?.configured || busy || !text.trim()} onClick={() => void send()}>{t('送信')}</button></div></div></>;
}
function Proposal({ p, act }: { p: any; act: (a: string) => Promise<void> }) {
  const t = useT(), [busy, set] = useState(false), n = p.preview?.change_count ?? p.preview?.changes?.length ?? 0, go = async (a: string) => { set(true); await act(a); set(false); }, count: Record<string, number> = {}; for (const c of p.commands) count[c.type] = (count[c.type] ?? 0) + 1;
  const v = p.vocal, run = p.status === 'running', doc = useProject(s => s.doc)!, [prog, setProg] = useState(0);
  useEffect(() => { if (!run || !p.job_id) return; let on = true; setProg(0); const end = () => { if (on) useProject.setState(x => ({ chatTick: x.chatTick + 1 })); }; waitJob(p.job_id, x => on && setProg(x)).then(end, end); return () => { on = false; }; }, [run, p.job_id]);
  return <div className="mt-1.5 border border-grid rounded p-2 flex flex-col gap-1.5"><div className="flex justify-between"><b className="font-semibold">{t(v ? '歌声の案' : '編集案')}</b><span className={p.status === 'applied' ? 'text-play' : 'text-dim'}>{t(ST[p.status] ?? p.status)}</span></div>
    {v && <div className="leading-5"><div>{t('声')}: {v.voice}</div><ul>{v.clips.map((c: any) => <li key={c.clip_id} className="flex justify-between gap-2"><span className="truncate">{c.name}</span><span className="num text-dim shrink-0">{formatBar(doc, c.start)} / {t('{n}音', { n: c.notes })}</span></li>)}</ul>{v.mute_source && <div className="text-dim">{t('元のトラックはミュートします')}</div>}{p.status === 'applied' && p.result && <div>{t('公開する時の表記')}: {p.result.credit ?? t('規約の文面で確認してください')}</div>}</div>}
    {run && <div role="status" className="flex items-center gap-2"><span className="flex-1">{t('歌声を作っています… {n}%', { n: Math.round(prog * 100) })}</span>{p.job_id && <button className="btn" onClick={() => void api.post(`/jobs/${p.job_id}/cancel`).catch(fail)}>{t('中止')}</button>}</div>}{p.error && <p className="text-rec">{p.error}</p>}
    {!v && <><ul className="leading-5">{Object.entries(count).map(([k, v]) => <li key={k} className="flex justify-between"><span className="num">{k}</span><span className="num text-dim">×{v}</span></li>)}</ul>
    <details><summary className="cursor-pointer text-dim">{t('変更箇所 {n}件の詳細', { n })}</summary><pre className="num text-[10px] max-h-52 overflow-auto whitespace-pre-wrap break-all mt-1">{JSON.stringify(p.commands, null, 1).slice(0, 12000)}</pre></details></>}{p.preview?.error && <p className="text-rec">{p.preview.error}</p>}
    <div className="flex gap-1">{p.status === 'pending' && <><button className="btn primary" disabled={busy} onClick={() => go('apply')}>{t('適用')}</button><button className="btn" disabled={busy} onClick={() => go('reject')}>{t('却下')}</button></>}{p.status === 'applied' && <button className="btn" disabled={busy} onClick={() => go('undo')}>{t('変更を取り消す')}</button>}{p.status === 'undone' && <button className="btn" disabled={busy} onClick={() => go('apply')}>{t('もう一度適用')}</button>}{p.status === 'applied' && <button className="btn" disabled={busy} onClick={() => go('rerun')}>{t('再実行')}</button>}</div></div>;
}
